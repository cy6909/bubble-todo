use std::sync::Arc;

use bubble_todo_core::{
    AppSettings, Assignee, BoardState, CreateAssigneeInput, CreatePoolInput, CreateTaskInput,
    DailySnapshot, DailySummaryContext, Database, DeadlineAlertsResult, Pool, SnapshotTriggerResult,
    TaskFilter, TaskWithScore, UpdatePoolInput, UpdateSettingsInput, UpdateTaskInput,
};
use chrono::{Duration, Local};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

use crate::lan::{DiscoveredPeer, LanPeerHandshake, LanRuntime, LanStatusInfo, PeerBoardResponse};
use crate::window_state::{apply_windows_low_memory, persist_window_bounds};

pub struct AppState {
    pub db: Arc<Database>,
    pub api_port: u16,
}

#[derive(Serialize)]
pub struct RuntimeInfo {
    pub version: String,
    pub db_path: String,
    pub api_url: String,
    pub mcp_http_default_url: String,
    pub journal_mode: String,
}

fn emit_board_updated(app: &AppHandle, reason: &str) {
    let _ = app.emit("board-updated", serde_json::json!({ "reason": reason }));
}

#[tauri::command]
pub fn get_board_state(state: State<'_, AppState>) -> Result<BoardState, String> {
    state
        .db
        .get_board_state(Local::now())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_tasks(
    state: State<'_, AppState>,
    filter: Option<TaskFilter>,
) -> Result<Vec<TaskWithScore>, String> {
    state
        .db
        .list_tasks(&filter.unwrap_or_default(), Local::now())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateTaskInput,
) -> Result<TaskWithScore, String> {
    let res = state
        .db
        .create_task(input, Local::now())
        .map_err(|e| e.to_string())?;
    emit_board_updated(&app, "task_created");
    Ok(res)
}

#[tauri::command]
pub fn update_task(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateTaskInput,
) -> Result<TaskWithScore, String> {
    let res = state
        .db
        .update_task(input, Local::now())
        .map_err(|e| e.to_string())?;
    emit_board_updated(&app, "task_updated");
    Ok(res)
}

#[tauri::command]
pub fn complete_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    completed: bool,
) -> Result<TaskWithScore, String> {
    let res = state
        .db
        .complete_task(&id, completed, Local::now())
        .map_err(|e| e.to_string())?;
    emit_board_updated(&app, "task_completed");
    Ok(res)
}

#[tauri::command]
pub fn delete_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.db.delete_task(&id).map_err(|e| e.to_string())?;
    emit_board_updated(&app, "task_deleted");
    Ok(())
}

#[tauri::command]
pub fn list_pools(state: State<'_, AppState>) -> Result<Vec<Pool>, String> {
    state.db.list_pools().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_pool(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreatePoolInput,
) -> Result<Pool, String> {
    let res = state.db.create_pool(input).map_err(|e| e.to_string())?;
    emit_board_updated(&app, "pool_created");
    Ok(res)
}

#[tauri::command]
pub fn update_pool(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdatePoolInput,
) -> Result<Pool, String> {
    let res = state.db.update_pool(input).map_err(|e| e.to_string())?;
    emit_board_updated(&app, "pool_updated");
    Ok(res)
}

#[tauri::command]
pub fn delete_pool(
    app: AppHandle,
    state: State<'_, AppState>,
    pool_id: String,
) -> Result<(), String> {
    state.db.delete_pool(&pool_id).map_err(|e| e.to_string())?;
    emit_board_updated(&app, "pool_deleted");
    Ok(())
}

#[tauri::command]
pub fn list_assignees(state: State<'_, AppState>) -> Result<Vec<Assignee>, String> {
    state.db.list_assignees().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_assignee(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateAssigneeInput,
) -> Result<Assignee, String> {
    let res = state.db.create_assignee(input).map_err(|e| e.to_string())?;
    emit_board_updated(&app, "assignee_created");
    Ok(res)
}

#[tauri::command]
pub fn delete_assignee(
    app: AppHandle,
    state: State<'_, AppState>,
    assignee_id: String,
) -> Result<(), String> {
    state
        .db
        .delete_assignee(&assignee_id)
        .map_err(|e| e.to_string())?;
    emit_board_updated(&app, "assignee_deleted");
    Ok(())
}

#[tauri::command]
pub fn get_lan_status(lan: State<'_, LanRuntime>) -> Result<LanStatusInfo, String> {
    Ok(lan.get_status())
}

#[tauri::command]
pub fn discover_lan_peers(lan: State<'_, LanRuntime>) -> Result<Vec<DiscoveredPeer>, String> {
    Ok(lan.list_and_probe_peers())
}

#[tauri::command]
pub async fn probe_lan_peer(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
) -> Result<LanPeerHandshake, String> {
    lan.probe_peer(&host, port).await
}

#[tauri::command]
pub async fn fetch_lan_peer_board(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
    pair_code: String,
) -> Result<PeerBoardResponse, String> {
    lan.fetch_peer_board(&host, port, &pair_code).await
}

#[tauri::command]
pub async fn create_lan_peer_task(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
    pair_code: String,
    input: CreateTaskInput,
) -> Result<TaskWithScore, String> {
    lan.create_peer_task(&host, port, &pair_code, &input).await
}

#[tauri::command]
pub async fn update_lan_peer_task(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
    pair_code: String,
    input: UpdateTaskInput,
) -> Result<TaskWithScore, String> {
    lan.update_peer_task(&host, port, &pair_code, &input).await
}

#[tauri::command]
pub async fn complete_lan_peer_task(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
    pair_code: String,
    task_id: String,
    completed: bool,
) -> Result<TaskWithScore, String> {
    lan.complete_peer_task(&host, port, &pair_code, &task_id, completed)
        .await
}

#[tauri::command]
pub async fn delete_lan_peer_task(
    lan: State<'_, LanRuntime>,
    host: String,
    port: u16,
    pair_code: String,
    task_id: String,
) -> Result<(), String> {
    lan.delete_peer_task(&host, port, &pair_code, &task_id).await
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    input: UpdateSettingsInput,
) -> Result<AppSettings, String> {
    let prev = state.db.get_settings().map_err(|e| e.to_string())?;

    // Apply OS autostart registry change first so DB never diverges from OS state on failure
    if let Some(target_auto_start) = input.auto_start {
        if target_auto_start != prev.auto_start || target_auto_start != crate::autostart::is_autostart_enabled() {
            crate::autostart::set_autostart_enabled(target_auto_start)?;
        }
    }

    let next = state.db.update_settings(input).map_err(|e| e.to_string())?;

    if prev.always_on_top != next.always_on_top {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_always_on_top(next.always_on_top);
        }
        if let Some(cwin) = app.get_webview_window("colleagues") {
            let _ = cwin.set_always_on_top(next.always_on_top);
        }
    }

    if prev.global_shortcut != next.global_shortcut {
        let _ = app.global_shortcut().unregister_all();
        let _ = crate::register_wake_shortcut(&app, &next.global_shortcut);
    }

    crate::sync_tray_menu(&app, &next);
    emit_board_updated(&app, "settings_updated");
    Ok(next)
}

#[tauri::command]
pub fn set_always_on_top(
    app: AppHandle,
    state: State<'_, AppState>,
    always_on_top: bool,
) -> Result<AppSettings, String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(always_on_top);
    }
    if let Some(cwin) = app.get_webview_window("colleagues") {
        let _ = cwin.set_always_on_top(always_on_top);
    }
    let next = state
        .db
        .update_settings(UpdateSettingsInput {
            always_on_top: Some(always_on_top),
            ..Default::default()
        })
        .map_err(|e| e.to_string())?;
    crate::sync_tray_menu(&app, &next);
    emit_board_updated(&app, "always_on_top_updated");
    Ok(next)
}

#[tauri::command]
pub fn hide_to_tray(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        persist_window_bounds(&win, &state.db);
        let _ = win.hide();
        apply_windows_low_memory(&win, true);
    }
    Ok(())
}

#[tauri::command]
pub fn exit_app(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    crate::perform_clean_exit(&app, &state.db);
    Ok(())
}

#[tauri::command]
pub fn set_low_memory_mode(window: tauri::WebviewWindow, low: bool) -> Result<(), String> {
    apply_windows_low_memory(&window, low);
    Ok(())
}

#[tauri::command]
pub fn save_window_bounds(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    persist_window_bounds(&window, &state.db);
    Ok(())
}

#[tauri::command]
pub async fn open_colleagues_window(
    app: AppHandle,
    state: State<'_, AppState>,
    initial_tab: Option<String>,
) -> Result<(), String> {
    crate::open_or_focus_colleagues_window(&app, &state.db, initial_tab.as_deref())
}

#[tauri::command]
pub async fn close_colleagues_window(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    crate::close_colleagues_window(&app, &state.db);
    Ok(())
}

#[tauri::command]
pub async fn toggle_colleagues_window(
    app: AppHandle,
    state: State<'_, AppState>,
    initial_tab: Option<String>,
) -> Result<bool, String> {
    if crate::is_colleagues_window_open(&app) {
        crate::close_colleagues_window(&app, &state.db);
        Ok(false)
    } else {
        crate::open_or_focus_colleagues_window(&app, &state.db, initial_tab.as_deref())?;
        Ok(true)
    }
}

#[tauri::command]
pub fn is_colleagues_window_open(app: AppHandle) -> Result<bool, String> {
    Ok(crate::is_colleagues_window_open(&app))
}

#[tauri::command]
pub fn get_daily_summary_context(state: State<'_, AppState>) -> Result<DailySummaryContext, String> {
    state
        .db
        .get_daily_summary_context(Local::now())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_deadline_alerts(
    state: State<'_, AppState>,
    within_hours: Option<f64>,
) -> Result<DeadlineAlertsResult, String> {
    state
        .db
        .get_deadline_alerts(Local::now(), within_hours.unwrap_or(24.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_snapshots(
    state: State<'_, AppState>,
    start_date: Option<String>,
    end_date: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<DailySnapshot>, String> {
    state
        .db
        .list_snapshots(
            start_date.as_deref(),
            end_date.as_deref(),
            limit.unwrap_or(14),
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn trigger_snapshot_now(
    app: AppHandle,
    state: State<'_, AppState>,
    clean_done: Option<bool>,
    snapshot_date: Option<String>,
    force_overwrite: Option<bool>,
    ai_summary: Option<String>,
) -> Result<SnapshotTriggerResult, String> {
    let now = Local::now();
    let settings = state.db.get_settings().map_err(|e| e.to_string())?;
    let date = snapshot_date.unwrap_or_else(|| now.format("%Y-%m-%d").to_string());
    let clean = clean_done.unwrap_or(settings.auto_clean_done);
    let force = force_overwrite.unwrap_or(true);

    let mut res = state
        .db
        .take_snapshot(&date, clean, settings.keep_recent_done_hours, force, now)
        .map_err(|e| e.to_string())?;

    if let Some(summary) = ai_summary {
        if !summary.trim().is_empty() {
            let _ = state.db.update_snapshot_ai_summary(&date, summary.trim());
            res.snapshot.ai_summary = summary.trim().to_string();
        }
    }

    emit_board_updated(&app, "snapshot_triggered");
    Ok(res)
}

#[tauri::command]
pub fn update_snapshot_ai_summary(
    state: State<'_, AppState>,
    snapshot_date: String,
    ai_summary: String,
) -> Result<(), String> {
    state
        .db
        .update_snapshot_ai_summary(&snapshot_date, &ai_summary)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_runtime_info(state: State<'_, AppState>) -> Result<RuntimeInfo, String> {
    let journal_mode = state
        .db
        .journal_mode()
        .unwrap_or_else(|_| "unknown".to_string());
    Ok(RuntimeInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        db_path: state.db.path.to_string_lossy().to_string(),
        api_url: format!("http://127.0.0.1:{}", state.api_port),
        mcp_http_default_url: "http://127.0.0.1:17891/mcp".to_string(),
        journal_mode,
    })
}

#[tauri::command]
pub fn seed_demo_tasks(app: AppHandle, state: State<'_, AppState>) -> Result<usize, String> {
    let now = Local::now();
    let demos = [
        (
            "评审 Q2 产品迭代方案",
            "- 核对核心功能排期与里程碑\n- 确认跨团队接口联调时间",
            "P0",
            "high",
            vec!["工作"],
            Some(now + Duration::minutes(90)),
            false,
        ),
        (
            "更新对外发布说明与变更日志",
            "补充快捷键操作指南与 MCP 接入配置示例",
            "P1",
            "medium",
            vec!["工作"],
            Some(now + Duration::hours(4)),
            false,
        ),
        (
            "整理下周项目周报与风险清单",
            "汇总本周关键交付物与待协调事项",
            "P2",
            "low",
            vec!["工作"],
            Some(now + Duration::hours(24)),
            false,
        ),
        (
            "同步团队文档与任务排期",
            "已完成本周里程碑状态更新",
            "P2",
            "low",
            vec!["工作"],
            None,
            true,
        ),
        (
            "排查 API 网关偶发超时与压测分析",
            "- 检查上游连接池空闲超时与重试策略\n- 对比高并发下的 P99 延迟抖动",
            "P0",
            "high",
            vec!["研发排障"],
            Some(now + Duration::hours(2)),
            false,
        ),
        (
            "优化后台异步任务内存占用",
            "复查缓存淘汰策略与定期回收逻辑",
            "P1",
            "medium",
            vec!["研发排障"],
            Some(now + Duration::hours(5)),
            false,
        ),
        (
            "归档性能压测报告与火焰图",
            "已整理并保存至测试归档目录",
            "P2",
            "low",
            vec!["研发排障"],
            None,
            true,
        ),
        (
            "整理书桌与年度阅读清单",
            "- 清理桌面线缆与常用工具\n- 挑选本月精读书目",
            "P0",
            "high",
            vec!["个人"],
            Some(now + Duration::hours(5)),
            false,
        ),
        (
            "准备周末短途出行与采购清单",
            "确认行程时间与随身物品清单",
            "P2",
            "medium",
            vec!["个人"],
            Some(now + Duration::hours(28)),
            false,
        ),
        (
            "傍晚 5 公里轻松跑打卡",
            "已完成拉伸与配速记录",
            "P3",
            "low",
            vec!["个人"],
            None,
            true,
        ),
    ];

    let mut count = 0usize;
    for (title, desc, prio, urg, tags, dl, done) in demos {
        let created = state
            .db
            .create_task(
                CreateTaskInput {
                    title: title.to_string(),
                    description: Some(desc.to_string()),
                    priority: Some(prio.to_string()),
                    urgency: Some(urg.to_string()),
                    tags: Some(tags.into_iter().map(String::from).collect()),
                    deadline_at: dl.map(|d| d.to_rfc3339()),
                    ..Default::default()
                },
                now,
            )
            .map_err(|e| e.to_string())?;
        if done {
            let _ = state.db.complete_task(&created.task.id, true, now);
        }
        count += 1;
    }

    emit_board_updated(&app, "demo_seeded");
    Ok(count)
}
