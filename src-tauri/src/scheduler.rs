use std::sync::Arc;
use std::time::Duration;

use bubble_todo_core::Database;
use chrono::Local;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use crate::logging::log_line;

/// Single unified background async scheduler (low-memory design):
/// Reuses ONE lightweight task for deadline notifications, bubble-score tick,
/// daily snapshot (including missed-day recovery + post-commit cleanup), and periodic WAL checkpoint.
pub async fn run_unified_scheduler(db: Arc<Database>, app: AppHandle) {
    let mut tick_count: u64 = 0;

    // Immediate startup pass: missed-day snapshot catch-up & pending reminders
    run_tick_guarded(&db, &app, 0);

    let mut interval = tokio::time::interval(Duration::from_secs(30));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    interval.tick().await; // consume immediate first tick

    loop {
        interval.tick().await;
        tick_count = tick_count.wrapping_add(1);
        run_tick_guarded(&db, &app, tick_count);
    }
}

fn run_tick_guarded(db: &Database, app: &AppHandle, tick_count: u64) {
    let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run_tick(db, app, tick_count);
    }));
    if res.is_err() {
        log_line(
            "ERROR",
            &format!("Recovered from panic in scheduler tick #{}", tick_count),
        );
    }
}

fn run_tick(db: &Database, app: &AppHandle, tick_count: u64) {
    let now = Local::now();

    // 1. Poll deadline reminders (deduplicated via reminder_logs UNIQUE(task_id, remind_stage))
    if let Ok(reminders) = db.poll_and_mark_reminders(now) {
        for r in reminders {
            let (title, body) = match r.stage.as_str() {
                "overdue" => (
                    format!("⚠️ 任务已逾期 [{}]", r.priority),
                    format!("「{}」已超过截止时间，请尽快处理", r.title),
                ),
                "due" => (
                    format!("⏰ 任务已到期 [{}]", r.priority),
                    format!("「{}」已到截止时间", r.title),
                ),
                _ => (
                    format!("🔔 任务即将到期 [{}]", r.priority),
                    format!("「{}」临近截止时间，已自动冒泡置顶", r.title),
                ),
            };
            let _ = app.notification().builder().title(title).body(body).show();
        }
    }

    // 2. Daily scheduled snapshot + missed-day catch-up + atomic done cleanup
    if let Ok(Some(snap)) = db.check_and_run_scheduled_snapshot(now) {
        tracing::info!(
            "Daily snapshot captured for {} (total={}, completed={}, cleaned={})",
            snap.snapshot.snapshot_date,
            snap.snapshot.total_count,
            snap.snapshot.completed_count,
            snap.cleaned_done_count
        );
        let _ = app.emit(
            "board-updated",
            serde_json::json!({
                "reason": "daily_snapshot",
                "snapshot_date": snap.snapshot.snapshot_date,
                "cleaned_done_count": snap.cleaned_done_count
            }),
        );
    }

    // 3. Emit lightweight bubble-score refresh tick every 60s (every 2 ticks)
    if tick_count > 0 && tick_count % 2 == 0 {
        let _ = app.emit("score-tick", serde_json::json!({ "ts": now.to_rfc3339() }));
    }

    // 4. Periodic passive WAL checkpoint every 5 minutes (every 10 ticks) to cap WAL size & memory
    if tick_count > 0 && tick_count % 10 == 0 {
        if let Err(e) = db.wal_checkpoint_passive() {
            tracing::warn!("WAL checkpoint warning: {}", e);
        }
    }
}
