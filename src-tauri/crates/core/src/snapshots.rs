use chrono::{DateTime, Duration, Local, NaiveTime};
use rusqlite::{params, OptionalExtension};
use serde_json::json;
use uuid::Uuid;

use crate::db::{CoreError, CoreResult, Database};
use crate::models::{DailySnapshot, SnapshotTriggerResult};
use crate::scoring::{parse_deadline, score_task, sort_scored_tasks};

impl Database {
    /// Atomically capture a full daily snapshot inside a single SQLite transaction,
    /// and ONLY AFTER snapshot persistence succeeds, optionally clean completed tasks from `tasks`.
    pub fn take_snapshot(
        &self,
        snapshot_date: &str,
        clean_done: bool,
        keep_recent_done_hours: u32,
        force_overwrite: bool,
        now: DateTime<Local>,
    ) -> CoreResult<SnapshotTriggerResult> {
        let mut conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;

        // Check idempotency if not force_overwrite
        if !force_overwrite {
            let existing: Option<DailySnapshot> = tx
                .query_row(
                    "SELECT id, snapshot_date, total_count, completed_count, overdue_count, payload_json, ai_summary, created_at
                     FROM daily_snapshots WHERE snapshot_date = ?1",
                    params![snapshot_date],
                    |row| {
                        Ok(DailySnapshot {
                            id: row.get(0)?,
                            snapshot_date: row.get(1)?,
                            total_count: row.get(2)?,
                            completed_count: row.get(3)?,
                            overdue_count: row.get(4)?,
                            payload_json: row.get(5)?,
                            ai_summary: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                            created_at: row.get(7)?,
                        })
                    },
                )
                .optional()?;

            if let Some(snap) = existing {
                tx.commit()?;
                return Ok(SnapshotTriggerResult {
                    snapshot: snap,
                    created: false,
                    cleaned_done_count: 0,
                });
            }
        }

        let pools = Self::list_pools_conn(&tx)?;
        let raw_tasks = Self::list_raw_tasks_conn(&tx)?;
        let mut scored: Vec<_> = raw_tasks.into_iter().map(|t| score_task(t, now)).collect();
        sort_scored_tasks(&mut scored);

        let total_count = scored.len() as i64;
        let completed_count = scored.iter().filter(|t| t.task.status == "done").count() as i64;
        let overdue_count = scored.iter().filter(|t| t.is_overdue).count() as i64;

        let by_pool: Vec<_> = pools
            .iter()
            .map(|p| {
                let todo = scored
                    .iter()
                    .filter(|t| t.task.pool_id.as_deref() == Some(p.id.as_str()) && t.task.status == "todo")
                    .count();
                let done = scored
                    .iter()
                    .filter(|t| t.task.pool_id.as_deref() == Some(p.id.as_str()) && t.task.status == "done")
                    .count();
                json!({
                    "pool_id": p.id,
                    "pool_name": p.name,
                    "todo_count": todo,
                    "done_count": done,
                })
            })
            .collect();

        let payload = json!({
            "snapshot_date": snapshot_date,
            "captured_at": now.to_rfc3339(),
            "stats": {
                "total_count": total_count,
                "completed_count": completed_count,
                "todo_count": total_count - completed_count,
                "overdue_count": overdue_count,
                "by_pool": by_pool,
            },
            "pools": pools,
            "tasks": scored,
        });
        let payload_json = serde_json::to_string(&payload)?;
        let created_at = now.to_rfc3339();

        // Preserve any existing ai_summary if overwriting
        let existing_meta: Option<(String, String)> = tx
            .query_row(
                "SELECT id, COALESCE(ai_summary, '') FROM daily_snapshots WHERE snapshot_date = ?1",
                params![snapshot_date],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        let (id, ai_summary) = existing_meta.unwrap_or_else(|| (Uuid::new_v4().to_string(), String::new()));

        tx.execute(
            "INSERT INTO daily_snapshots (id, snapshot_date, total_count, completed_count, overdue_count, payload_json, ai_summary, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(snapshot_date) DO UPDATE SET
                total_count = excluded.total_count,
                completed_count = excluded.completed_count,
                overdue_count = excluded.overdue_count,
                payload_json = excluded.payload_json,
                created_at = excluded.created_at",
            params![
                &id,
                snapshot_date,
                total_count,
                completed_count,
                overdue_count,
                &payload_json,
                &ai_summary,
                &created_at
            ],
        )?;

        // Clean completed tasks ONLY AFTER snapshot write inside the SAME atomic transaction!
        let mut cleaned_done_count = 0usize;
        if clean_done {
            let cutoff = if keep_recent_done_hours > 0 {
                Some(now - Duration::hours(keep_recent_done_hours as i64))
            } else {
                None
            };

            let done_ids: Vec<String> = scored
                .iter()
                .filter(|t| t.task.status == "done")
                .filter(|t| match cutoff {
                    None => true,
                    Some(c) => t
                        .task
                        .completed_at
                        .as_deref()
                        .and_then(parse_deadline)
                        .map(|comp| comp <= c)
                        .unwrap_or(true),
                })
                .map(|t| t.task.id.clone())
                .collect();

            for tid in done_ids {
                cleaned_done_count += tx.execute("DELETE FROM tasks WHERE id = ?1 AND status = 'done'", params![tid])?;
            }
        }

        tx.commit()?;

        Ok(SnapshotTriggerResult {
            snapshot: DailySnapshot {
                id,
                snapshot_date: snapshot_date.to_string(),
                total_count,
                completed_count,
                overdue_count,
                payload_json,
                ai_summary,
                created_at,
            },
            created: true,
            cleaned_done_count,
        })
    }

    /// Check missed-day catch-up (yesterday) and today's scheduled snapshot time.
    pub fn check_and_run_scheduled_snapshot(
        &self,
        now: DateTime<Local>,
    ) -> CoreResult<Option<SnapshotTriggerResult>> {
        let settings = self.get_settings()?;
        let today_str = now.format("%Y-%m-%d").to_string();
        let yesterday_str = (now - Duration::days(1)).format("%Y-%m-%d").to_string();

        // 1. Missed-day catch-up for yesterday (e.g., computer was powered off at 23:55)
        let (has_yesterday, has_activity_before_today) = {
            let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM daily_snapshots WHERE snapshot_date = ?1)",
                params![&yesterday_str],
                |r| r.get(0),
            )?;
            let prior_tasks: i64 = conn.query_row(
                "SELECT COUNT(*) FROM tasks WHERE substr(created_at, 1, 10) < ?1",
                params![&today_str],
                |r| r.get(0),
            )?;
            (exists, prior_tasks > 0)
        };

        if !has_yesterday && has_activity_before_today {
            let res = self.take_snapshot(
                &yesterday_str,
                settings.auto_clean_done,
                settings.keep_recent_done_hours,
                false,
                now,
            )?;
            if res.created {
                return Ok(Some(res));
            }
        }

        // 2. Today's scheduled snapshot time (default 23:55)
        let target_time = NaiveTime::parse_from_str(&settings.snapshot_time, "%H:%M")
            .unwrap_or_else(|_| NaiveTime::from_hms_opt(23, 55, 0).unwrap());

        if now.time() >= target_time {
            let has_today: bool = {
                let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM daily_snapshots WHERE snapshot_date = ?1)",
                    params![&today_str],
                    |r| r.get(0),
                )?
            };
            if !has_today {
                let res = self.take_snapshot(
                    &today_str,
                    settings.auto_clean_done,
                    settings.keep_recent_done_hours,
                    false,
                    now,
                )?;
                if res.created {
                    return Ok(Some(res));
                }
            }
        }

        Ok(None)
    }

    pub fn list_snapshots(
        &self,
        start_date: Option<&str>,
        end_date: Option<&str>,
        limit: usize,
    ) -> CoreResult<Vec<DailySnapshot>> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let limit_i64 = limit.clamp(1, 365) as i64;

        let mut stmt = conn.prepare(
            "SELECT id, snapshot_date, total_count, completed_count, overdue_count, payload_json, ai_summary, created_at
             FROM daily_snapshots
             WHERE (?1 IS NULL OR snapshot_date >= ?1)
               AND (?2 IS NULL OR snapshot_date <= ?2)
             ORDER BY snapshot_date DESC
             LIMIT ?3",
        )?;

        let rows = stmt.query_map(params![start_date, end_date, limit_i64], |row| {
            Ok(DailySnapshot {
                id: row.get(0)?,
                snapshot_date: row.get(1)?,
                total_count: row.get(2)?,
                completed_count: row.get(3)?,
                overdue_count: row.get(4)?,
                payload_json: row.get(5)?,
                ai_summary: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
                created_at: row.get(7)?,
            })
        })?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn update_snapshot_ai_summary(&self, snapshot_date: &str, ai_summary: &str) -> CoreResult<()> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let affected = conn.execute(
            "UPDATE daily_snapshots SET ai_summary = ?1 WHERE snapshot_date = ?2",
            params![ai_summary, snapshot_date],
        )?;
        if affected == 0 {
            return Err(CoreError::NotFound(format!("Snapshot '{}'", snapshot_date)));
        }
        Ok(())
    }
}
