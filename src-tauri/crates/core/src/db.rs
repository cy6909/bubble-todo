use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, Duration, Local, NaiveTime};
use rusqlite::{params, Connection, OptionalExtension};
use thiserror::Error;
use uuid::Uuid;

use crate::models::*;
use crate::pooling::resolve_pool_id;
use crate::scoring::{
    normalize_priority, normalize_status, normalize_urgency, parse_deadline, score_task,
    sort_scored_tasks,
};

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("SQLite error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Not found: {0}")]
    NotFound(String),
    #[error("Validation error: {0}")]
    Validation(String),
    #[error("Lock poisoned")]
    LockPoisoned,
}

pub type CoreResult<T> = Result<T, CoreError>;

/// Resolve the shared default SQLite database path used by both the desktop app and the MCP server.
pub fn default_db_path() -> PathBuf {
    if let Ok(p) = std::env::var("BUBBLE_TODO_DB_PATH") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local_app_data)
                .join("bubble-todo")
                .join("bubble-todo.db");
        }
    }
    if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg).join("bubble-todo").join("bubble-todo.db");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("bubble-todo")
            .join("bubble-todo.db");
    }
    PathBuf::from("bubble-todo.db")
}

pub struct Database {
    pub(crate) conn: Mutex<Connection>,
    pub path: PathBuf,
}

impl Database {
    pub fn open<P: AsRef<Path>>(path: P) -> CoreResult<Self> {
        let path_buf = path.as_ref().to_path_buf();
        if let Some(parent) = path_buf.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(&path_buf)?;
        Self::configure_and_migrate(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: path_buf,
        })
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        let conn = Connection::open_in_memory()?;
        Self::configure_and_migrate(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: PathBuf::from(":memory:"),
        })
    }

    fn configure_and_migrate(conn: &Connection) -> CoreResult<()> {
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -2000;
            PRAGMA journal_size_limit = 1048576;

            CREATE TABLE IF NOT EXISTS pools (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#64748b',
                match_tags_json TEXT NOT NULL DEFAULT '[]',
                match_keywords_json TEXT NOT NULL DEFAULT '[]',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'todo',
                priority TEXT NOT NULL DEFAULT 'P2',
                urgency TEXT NOT NULL DEFAULT 'medium',
                tags_json TEXT NOT NULL DEFAULT '[]',
                pool_id TEXT REFERENCES pools(id) ON DELETE SET NULL,
                manual_pool INTEGER NOT NULL DEFAULT 0,
                deadline_at TEXT,
                remind_before_minutes INTEGER DEFAULT 30,
                completed_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS daily_snapshots (
                id TEXT PRIMARY KEY,
                snapshot_date TEXT NOT NULL UNIQUE,
                total_count INTEGER NOT NULL,
                completed_count INTEGER NOT NULL,
                overdue_count INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                ai_summary TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS reminder_logs (
                id TEXT PRIMARY KEY,
                task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                remind_stage TEXT NOT NULL,
                notified_at TEXT NOT NULL,
                UNIQUE(task_id, remind_stage)
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS assignees (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                color TEXT NOT NULL DEFAULT '#6CA6DF',
                is_self INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
            CREATE INDEX IF NOT EXISTS idx_tasks_pool ON tasks(pool_id);
            CREATE INDEX IF NOT EXISTS idx_tasks_deadline ON tasks(deadline_at);
            "#,
        )?;

        // Idempotent schema migration: add `assignee` column to existing databases without data loss
        let has_assignee_col: bool = {
            let mut stmt = conn.prepare("PRAGMA table_info(tasks)")?;
            let cols = stmt.query_map([], |row| row.get::<_, String>(1))?;
            let mut found = false;
            for c in cols {
                if c?.eq_ignore_ascii_case("assignee") {
                    found = true;
                    break;
                }
            }
            found
        };
        if !has_assignee_col {
            conn.execute(
                "ALTER TABLE tasks ADD COLUMN assignee TEXT NOT NULL DEFAULT '自己'",
                [],
            )?;
        }
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee)",
            [],
        )?;

        // Ensure default self assignee record always exists
        let now_seed = Local::now().to_rfc3339();
        conn.execute(
            "INSERT OR IGNORE INTO assignees (id, name, color, is_self, created_at)
             VALUES ('self', ?1, '#E88B73', 1, ?2)",
            params![DEFAULT_ASSIGNEE, &now_seed],
        )?;

        // Ensure persistent LAN identity (node_id + initial 6-digit pair_code) is initialized once
        let has_lan: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'lan'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if has_lan.is_none() {
            let uid = Uuid::new_v4();
            let raw_bytes = uid.as_bytes();
            let num = u32::from_le_bytes([raw_bytes[0], raw_bytes[1], raw_bytes[2], raw_bytes[3]])
                % 1_000_000;
            let default_name = std::env::var("USERNAME")
                .or_else(|_| std::env::var("USER"))
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "我".to_string());
            let initial_lan = LanSettings {
                enabled: true,
                node_id: uid.to_string(),
                display_name: default_name,
                lan_port: 17892,
                discovery_port: 17893,
                pair_code: format!("{:06}", num),
                allow_write: false,
                peers: Vec::new(),
            };
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('lan', ?1)",
                params![serde_json::to_string(&initial_lan)?],
            )?;
        }

        // Seed default pools once on first initialization
        let initialized: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'initialized_pools'",
                [],
                |row| row.get(0),
            )
            .optional()?;

        if initialized.is_none() {
            let count: i64 = conn.query_row("SELECT COUNT(*) FROM pools", [], |r| r.get(0))?;
            if count == 0 {
                let now = Local::now().to_rfc3339();
                let defaults = [
                    (
                        "work",
                        "工作",
                        "#E88B73",
                        r#"["工作","work","项目","会议","客户"]"#,
                        r#"["文档","评审","周报","汇报","需求","对齐","项目","上线","合同","方案"]"#,
                        0,
                    ),
                    (
                        "dev",
                        "研发排障",
                        "#6CA6DF",
                        r#"["研发","研发排障","排障","bug","dev","ops","后端","前端"]"#,
                        r#"["超时","日志","压测","内存","报错","崩溃","排查","调试","部署","接口","性能","构建","bug"]"#,
                        1,
                    ),
                    (
                        "personal",
                        "个人",
                        "#67B894",
                        r#"["个人","生活","健康","家庭","学习"]"#,
                        r#"["买","跑步","健身","礼物","纪念日","旅行","体检","看书","休息","快递","打卡"]"#,
                        2,
                    ),
                    (
                        "inbox",
                        "Inbox",
                        "#9B8EC7",
                        r#"["inbox","收集箱","待分类"]"#,
                        r#"[]"#,
                        3,
                    ),
                ];
                for (id, name, color, tags, kws, order) in defaults {
                    conn.execute(
                        "INSERT OR IGNORE INTO pools (id, name, color, match_tags_json, match_keywords_json, sort_order, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![id, name, color, tags, kws, order, &now],
                    )?;
                }
            }
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('initialized_pools', 'true')",
                [],
            )?;
        }

        // One-time idempotent migration for v0.5.0+:
        // Since the snapshot feature is replaced by the persistent Date Tab (keeping all completed tasks),
        // restore any previously snapshot-cleaned tasks from `daily_snapshots` back into `tasks` so no history is lost.
        Self::migrate_restore_snapshot_tasks_conn(&conn)?;

        Ok(())
    }

    fn migrate_restore_snapshot_tasks_conn(conn: &Connection) -> CoreResult<()> {
        let already: Option<String> = conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'migrated_restore_snapshots_v050'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if already.is_some() {
            return Ok(());
        }

        let payloads: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT payload_json FROM daily_snapshots ORDER BY snapshot_date ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.filter_map(|r| r.ok()).collect()
        };

        for raw in payloads {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let Some(arr) = v.get("tasks").and_then(|t| t.as_array()) else {
                continue;
            };
            for item in arr {
                let Ok(t) = serde_json::from_value::<Task>(item.clone()) else {
                    continue;
                };
                let assignee = if t.assignee.trim().is_empty() {
                    DEFAULT_ASSIGNEE.to_string()
                } else {
                    t.assignee.clone()
                };
                let _ = Self::ensure_assignee_conn(conn, Some(&assignee));
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO tasks (
                        id, title, description, status, priority, urgency, tags_json, pool_id,
                        manual_pool, deadline_at, remind_before_minutes, completed_at, created_at, updated_at, assignee
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                    params![
                        t.id,
                        t.title,
                        t.description,
                        t.status,
                        t.priority,
                        t.urgency,
                        serde_json::to_string(&t.tags).unwrap_or_else(|_| "[]".into()),
                        t.pool_id,
                        if t.manual_pool { 1 } else { 0 },
                        t.deadline_at,
                        t.remind_before_minutes,
                        t.completed_at,
                        t.created_at,
                        t.updated_at,
                        assignee
                    ],
                );
            }
        }

        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('migrated_restore_snapshots_v050', 'true')",
            [],
        )?;
        Ok(())
    }

    /// WAL checkpoint (TRUNCATE when idle) to keep WAL file tiny during 7x24 resident operation.
    pub fn wal_checkpoint_passive(&self) -> CoreResult<(i32, i32, i32)> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let res = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE);", [], |row| {
            Ok((row.get::<_, i32>(0)?, row.get::<_, i32>(1)?, row.get::<_, i32>(2)?))
        })?;
        Ok(res)
    }

    pub fn journal_mode(&self) -> CoreResult<String> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let mode: String = conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))?;
        Ok(mode)
    }

    // ==================== POOLS ====================

    pub fn list_pools(&self) -> CoreResult<Vec<Pool>> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        Self::list_pools_conn(&conn)
    }

    pub(crate) fn list_pools_conn(conn: &Connection) -> CoreResult<Vec<Pool>> {
        let mut stmt = conn.prepare(
            "SELECT id, name, color, match_tags_json, match_keywords_json, sort_order, created_at
             FROM pools ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let tags_str: String = row.get(3)?;
            let kws_str: String = row.get(4)?;
            Ok(Pool {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                match_tags: serde_json::from_str(&tags_str).unwrap_or_default(),
                match_keywords: serde_json::from_str(&kws_str).unwrap_or_default(),
                sort_order: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        let mut pools = Vec::new();
        for r in rows {
            pools.push(r?);
        }
        Ok(pools)
    }

    pub fn create_pool(&self, input: CreatePoolInput) -> CoreResult<Pool> {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(CoreError::Validation("Pool name cannot be empty".into()));
        }
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let id = input
            .id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("pool_{}", &Uuid::new_v4().to_string()[..8]));
        let color = input.color.unwrap_or_else(|| "#64748b".to_string());
        let match_tags = input.match_tags.unwrap_or_default();
        let match_keywords = input.match_keywords.unwrap_or_default();
        let sort_order = match input.sort_order {
            Some(o) => o,
            None => {
                let max_order: i32 = conn
                    .query_row("SELECT COALESCE(MAX(sort_order), -1) FROM pools", [], |r| r.get(0))
                    .unwrap_or(-1);
                max_order + 1
            }
        };
        let created_at = Local::now().to_rfc3339();
        conn.execute(
            "INSERT INTO pools (id, name, color, match_tags_json, match_keywords_json, sort_order, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                &id,
                &name,
                &color,
                serde_json::to_string(&match_tags)?,
                serde_json::to_string(&match_keywords)?,
                sort_order,
                &created_at
            ],
        )?;
        Ok(Pool {
            id,
            name,
            color,
            match_tags,
            match_keywords,
            sort_order,
            created_at,
        })
    }

    pub fn update_pool(&self, input: UpdatePoolInput) -> CoreResult<Pool> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let existing = Self::list_pools_conn(&conn)?
            .into_iter()
            .find(|p| p.id == input.id)
            .ok_or_else(|| CoreError::NotFound(format!("Pool '{}'", input.id)))?;

        let name = input
            .name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(existing.name);
        let color = input.color.unwrap_or(existing.color);
        let match_tags = input.match_tags.unwrap_or(existing.match_tags);
        let match_keywords = input.match_keywords.unwrap_or(existing.match_keywords);
        let sort_order = input.sort_order.unwrap_or(existing.sort_order);

        conn.execute(
            "UPDATE pools SET name = ?1, color = ?2, match_tags_json = ?3, match_keywords_json = ?4, sort_order = ?5
             WHERE id = ?6",
            params![
                &name,
                &color,
                serde_json::to_string(&match_tags)?,
                serde_json::to_string(&match_keywords)?,
                sort_order,
                &existing.id
            ],
        )?;
        Ok(Pool {
            id: existing.id,
            name,
            color,
            match_tags,
            match_keywords,
            sort_order,
            created_at: existing.created_at,
        })
    }

    pub fn delete_pool(&self, pool_id: &str) -> CoreResult<()> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let pools = Self::list_pools_conn(&conn)?;
        if pools.len() <= 1 {
            return Err(CoreError::Validation(
                "At least one pool must remain".into(),
            ));
        }
        let fallback_id = pools
            .iter()
            .find(|p| p.id != pool_id && p.id.eq_ignore_ascii_case("inbox"))
            .or_else(|| pools.iter().find(|p| p.id != pool_id))
            .map(|p| p.id.clone());

        if let Some(fb) = fallback_id {
            conn.execute(
                "UPDATE tasks SET pool_id = ?1, manual_pool = 0 WHERE pool_id = ?2",
                params![fb, pool_id],
            )?;
        }
        let affected = conn.execute("DELETE FROM pools WHERE id = ?1", params![pool_id])?;
        if affected == 0 {
            return Err(CoreError::NotFound(format!("Pool '{}'", pool_id)));
        }
        Ok(())
    }

    // ==================== ASSIGNEES ====================

    pub(crate) fn list_assignees_conn(conn: &Connection) -> CoreResult<Vec<Assignee>> {
        let mut stmt = conn.prepare(
            "SELECT id, name, color, is_self, created_at
             FROM assignees
             ORDER BY is_self DESC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            let is_self_int: i64 = row.get(3)?;
            Ok(Assignee {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                is_self: is_self_int != 0,
                created_at: row.get(4)?,
            })
        })?;
        let mut list = Vec::new();
        for r in rows {
            list.push(r?);
        }
        Ok(list)
    }

    pub fn list_assignees(&self) -> CoreResult<Vec<Assignee>> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        Self::list_assignees_conn(&conn)
    }

    /// Resolve a requested assignee name: defaults to "自己", matches existing case-insensitively,
    /// or automatically creates a new assignee record when not yet present.
    pub(crate) fn ensure_assignee_conn(conn: &Connection, raw: Option<&str>) -> CoreResult<String> {
        let cleaned = raw
            .map(|s| s.trim().trim_start_matches('&').trim())
            .unwrap_or("");
        if cleaned.is_empty() || cleaned == DEFAULT_ASSIGNEE || cleaned.eq_ignore_ascii_case("self") || cleaned == "我" {
            return Ok(DEFAULT_ASSIGNEE.to_string());
        }

        let existing = Self::list_assignees_conn(conn)?;
        if let Some(found) = existing
            .iter()
            .find(|a| a.name.to_lowercase() == cleaned.to_lowercase())
        {
            return Ok(found.name.clone());
        }

        let palette = [
            "#6CA6DF", "#67B894", "#9B8EC7", "#E39D45", "#D67FA8", "#5FB3B3", "#E88B73", "#8BA4C7",
        ];
        let color = palette[existing.len() % palette.len()].to_string();
        let id = format!("person_{}", &Uuid::new_v4().to_string()[..8]);
        let created_at = Local::now().to_rfc3339();
        conn.execute(
            "INSERT OR IGNORE INTO assignees (id, name, color, is_self, created_at)
             VALUES (?1, ?2, ?3, 0, ?4)",
            params![&id, cleaned, &color, &created_at],
        )?;
        Ok(cleaned.to_string())
    }

    pub fn create_assignee(&self, input: CreateAssigneeInput) -> CoreResult<Assignee> {
        let cleaned = input.name.trim().trim_start_matches('&').trim().to_string();
        if cleaned.is_empty() {
            return Err(CoreError::Validation("Assignee name cannot be empty".into()));
        }
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let existing = Self::list_assignees_conn(&conn)?;
        if let Some(found) = existing
            .iter()
            .find(|a| a.name.to_lowercase() == cleaned.to_lowercase())
        {
            return Ok(found.clone());
        }
        let palette = [
            "#6CA6DF", "#67B894", "#9B8EC7", "#E39D45", "#D67FA8", "#5FB3B3", "#E88B73", "#8BA4C7",
        ];
        let color = input
            .color
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| palette[existing.len() % palette.len()].to_string());
        let id = format!("person_{}", &Uuid::new_v4().to_string()[..8]);
        let created_at = Local::now().to_rfc3339();
        conn.execute(
            "INSERT INTO assignees (id, name, color, is_self, created_at)
             VALUES (?1, ?2, ?3, 0, ?4)",
            params![&id, &cleaned, &color, &created_at],
        )?;
        Ok(Assignee {
            id,
            name: cleaned,
            color,
            is_self: false,
            created_at,
        })
    }

    pub fn delete_assignee(&self, assignee_id: &str) -> CoreResult<()> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let existing = Self::list_assignees_conn(&conn)?
            .into_iter()
            .find(|a| a.id == assignee_id)
            .ok_or_else(|| CoreError::NotFound(format!("Assignee '{}'", assignee_id)))?;
        if existing.is_self {
            return Err(CoreError::Validation(
                "Cannot delete default self assignee".into(),
            ));
        }
        conn.execute(
            "UPDATE tasks SET assignee = ?1 WHERE assignee = ?2",
            params![DEFAULT_ASSIGNEE, &existing.name],
        )?;
        conn.execute("DELETE FROM assignees WHERE id = ?1", params![assignee_id])?;
        Ok(())
    }

    // ==================== TASKS ====================

    fn row_to_task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
        let tags_str: String = row.get(6)?;
        let manual_int: i64 = row.get(8)?;
        let raw_assignee: String = row.get::<_, Option<String>>(14)?.unwrap_or_default();
        let assignee = if raw_assignee.trim().is_empty() {
            DEFAULT_ASSIGNEE.to_string()
        } else {
            raw_assignee
        };
        Ok(Task {
            id: row.get(0)?,
            title: row.get(1)?,
            description: row.get(2)?,
            status: row.get(3)?,
            priority: row.get(4)?,
            urgency: row.get(5)?,
            tags: serde_json::from_str(&tags_str).unwrap_or_default(),
            assignee,
            pool_id: row.get(7)?,
            manual_pool: manual_int != 0,
            deadline_at: row.get(9)?,
            remind_before_minutes: row.get::<_, Option<i32>>(10)?.unwrap_or(30),
            completed_at: row.get(11)?,
            created_at: row.get(12)?,
            updated_at: row.get(13)?,
        })
    }

    pub(crate) fn list_raw_tasks_conn(conn: &Connection) -> CoreResult<Vec<Task>> {
        let mut stmt = conn.prepare(
            "SELECT id, title, description, status, priority, urgency, tags_json, pool_id,
                    manual_pool, deadline_at, remind_before_minutes, completed_at, created_at, updated_at, assignee
             FROM tasks",
        )?;
        let rows = stmt.query_map([], Self::row_to_task)?;
        let mut tasks = Vec::new();
        for r in rows {
            tasks.push(r?);
        }
        Ok(tasks)
    }

    pub fn list_tasks(&self, filter: &TaskFilter, now: DateTime<Local>) -> CoreResult<Vec<TaskWithScore>> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let raw = Self::list_raw_tasks_conn(&conn)?;
        let mut scored: Vec<TaskWithScore> = raw
            .into_iter()
            .map(|t| score_task(t, now))
            .filter(|ts| {
                if let Some(ref st) = filter.status {
                    if st != "all" && ts.task.status != *st {
                        return false;
                    }
                }
                if let Some(ref pid) = filter.pool_id {
                    if ts.task.pool_id.as_deref() != Some(pid.as_str()) {
                        return false;
                    }
                }
                if let Some(ref prio) = filter.priority {
                    if !ts.task.priority.eq_ignore_ascii_case(prio) {
                        return false;
                    }
                }
                if let Some(ref urg) = filter.urgency {
                    if !ts.task.urgency.eq_ignore_ascii_case(urg) {
                        return false;
                    }
                }
                if let Some(ref tag) = filter.tag {
                    let needle = tag.trim().trim_start_matches('#').to_lowercase();
                    if !ts
                        .task
                        .tags
                        .iter()
                        .any(|t| t.trim().trim_start_matches('#').to_lowercase() == needle)
                    {
                        return false;
                    }
                }
                if let Some(ref owner) = filter.assignee {
                    let needle = owner.trim().trim_start_matches('&').to_lowercase();
                    if !needle.is_empty() && ts.task.assignee.to_lowercase() != needle {
                        return false;
                    }
                }
                if filter.overdue_only == Some(true) && !ts.is_overdue {
                    return false;
                }
                if let Some(ref target_date) = filter.date {
                    let d = target_date.trim();
                    if !d.is_empty() {
                        let matches_local_date = |iso_opt: Option<&str>| -> bool {
                            let Some(raw_iso) = iso_opt else {
                                return false;
                            };
                            if let Some(dt) = crate::scoring::parse_deadline(raw_iso) {
                                return dt.with_timezone(&Local).format("%Y-%m-%d").to_string() == d;
                            }
                            raw_iso.starts_with(d)
                        };
                        let matched = matches_local_date(ts.task.deadline_at.as_deref())
                            || matches_local_date(ts.task.completed_at.as_deref())
                            || matches_local_date(Some(ts.task.created_at.as_str()));
                        if !matched {
                            return false;
                        }
                    }
                }
                if let Some(ref q) = filter.query {
                    let q_lc = q.trim().to_lowercase();
                    if !q_lc.is_empty() {
                        let hit = ts.task.title.to_lowercase().contains(&q_lc)
                            || ts.task.description.to_lowercase().contains(&q_lc)
                            || ts.task.assignee.to_lowercase().contains(&q_lc)
                            || ts.task.tags.iter().any(|t| t.to_lowercase().contains(&q_lc));
                        if !hit {
                            return false;
                        }
                    }
                }
                true
            })
            .collect();
        sort_scored_tasks(&mut scored);
        Ok(scored)
    }

    pub fn get_task(&self, id: &str, now: DateTime<Local>) -> CoreResult<TaskWithScore> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let task = Self::get_task_conn(&conn, id)?;
        Ok(score_task(task, now))
    }

    fn get_task_conn(conn: &Connection, id: &str) -> CoreResult<Task> {
        conn.query_row(
            "SELECT id, title, description, status, priority, urgency, tags_json, pool_id,
                    manual_pool, deadline_at, remind_before_minutes, completed_at, created_at, updated_at, assignee
             FROM tasks WHERE id = ?1",
            params![id],
            Self::row_to_task,
        )
        .optional()?
        .ok_or_else(|| CoreError::NotFound(format!("Task '{}'", id)))
    }

    pub fn create_task(&self, input: CreateTaskInput, now: DateTime<Local>) -> CoreResult<TaskWithScore> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err(CoreError::Validation("Task title cannot be empty".into()));
        }
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let mut pools = Self::list_pools_conn(&conn)?;

        let tags: Vec<String> = input
            .tags
            .unwrap_or_default()
            .into_iter()
            .map(|t| t.trim().trim_start_matches('#').to_string())
            .filter(|t| !t.is_empty())
            .collect();

        let manual_pool = input.manual_pool.unwrap_or(false);

        // Issue 7: If user supplied explicit `#category` tag(s) that do NOT match any existing pool NAME/ID,
        // and `auto_create_pool` is enabled (and no explicit pool_id was provided), create a new category pool
        // instead of silently routing into an existing pool by hidden match_tags or keyword!
        let mut effective_requested_pool = input.pool_id.clone();
        if input.auto_create_pool == Some(true)
            && effective_requested_pool.is_none()
            && !tags.is_empty()
        {
            let matched_existing = tags.iter().find_map(|tag| {
                let t_lc = tag.to_lowercase();
                pools
                    .iter()
                    .find(|p| p.id.to_lowercase() == t_lc || p.name.to_lowercase() == t_lc)
                    .map(|p| p.id.clone())
            });

            if let Some(existing_id) = matched_existing {
                effective_requested_pool = Some(existing_id);
            } else {
                let new_name = tags[0].clone();
                let palette = [
                    "#E88B73", "#6CA6DF", "#67B894", "#9B8EC7", "#E39D45", "#D67FA8", "#5FB3B3",
                    "#C98A6B",
                ];
                let color = palette[pools.len() % palette.len()].to_string();
                let new_id = format!("pool_{}", &Uuid::new_v4().to_string()[..8]);
                let max_order = pools.iter().map(|p| p.sort_order).max().unwrap_or(-1);
                // Place new category before Inbox if Inbox is last, otherwise append
                let inbox_order = pools
                    .iter()
                    .find(|p| p.id.eq_ignore_ascii_case("inbox"))
                    .map(|p| p.sort_order);
                let sort_order = if let Some(io) = inbox_order {
                    conn.execute(
                        "UPDATE pools SET sort_order = sort_order + 1 WHERE sort_order >= ?1",
                        params![io],
                    )?;
                    io
                } else {
                    max_order + 1
                };
                let match_tags = vec![new_name.clone()];
                let created_at = now.to_rfc3339();
                conn.execute(
                    "INSERT INTO pools (id, name, color, match_tags_json, match_keywords_json, sort_order, created_at)
                     VALUES (?1, ?2, ?3, ?4, '[]', ?5, ?6)",
                    params![
                        &new_id,
                        &new_name,
                        &color,
                        serde_json::to_string(&match_tags)?,
                        sort_order,
                        &created_at
                    ],
                )?;
                pools = Self::list_pools_conn(&conn)?;
                effective_requested_pool = Some(new_id);
            }
        }

        let pool_id = resolve_pool_id(
            &pools,
            &title,
            &tags,
            effective_requested_pool.as_deref(),
            manual_pool,
            None,
        );

        let id = Uuid::new_v4().to_string();
        let priority = normalize_priority(input.priority.as_deref());
        let urgency = normalize_urgency(input.urgency.as_deref());
        let description = input.description.unwrap_or_default();
        let deadline_at = input.deadline_at.and_then(|s| {
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                parse_deadline(&trimmed)
                    .map(|dt| dt.to_rfc3339())
                    .or(Some(trimmed))
            }
        });
        let assignee = Self::ensure_assignee_conn(&conn, input.assignee.as_deref())?;
        let remind_before_minutes = input.remind_before_minutes.unwrap_or(30).max(0);
        let now_str = now.to_rfc3339();

        conn.execute(
            "INSERT INTO tasks (id, title, description, status, priority, urgency, tags_json, pool_id,
                                manual_pool, deadline_at, remind_before_minutes, completed_at, created_at, updated_at, assignee)
             VALUES (?1, ?2, ?3, 'todo', ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12, ?13)",
            params![
                &id,
                &title,
                &description,
                &priority,
                &urgency,
                serde_json::to_string(&tags)?,
                &pool_id,
                if manual_pool { 1 } else { 0 },
                &deadline_at,
                remind_before_minutes,
                &now_str,
                &now_str,
                &assignee
            ],
        )?;

        let task = Task {
            id,
            title,
            description,
            status: "todo".to_string(),
            priority,
            urgency,
            tags,
            assignee,
            pool_id,
            manual_pool,
            deadline_at,
            remind_before_minutes,
            completed_at: None,
            created_at: now_str.clone(),
            updated_at: now_str,
        };
        Ok(score_task(task, now))
    }

    pub fn update_task(&self, input: UpdateTaskInput, now: DateTime<Local>) -> CoreResult<TaskWithScore> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let existing = Self::get_task_conn(&conn, &input.id)?;
        let pools = Self::list_pools_conn(&conn)?;

        let title = match input.title {
            Some(t) if !t.trim().is_empty() => t.trim().to_string(),
            _ => existing.title.clone(),
        };
        let description = input.description.unwrap_or_else(|| existing.description.clone());
        let status = match input.status {
            Some(ref s) => normalize_status(Some(s)),
            None => existing.status.clone(),
        };
        let priority = match input.priority {
            Some(ref p) => normalize_priority(Some(p)),
            None => existing.priority.clone(),
        };
        let urgency = match input.urgency {
            Some(ref u) => normalize_urgency(Some(u)),
            None => existing.urgency.clone(),
        };
        let tags = match input.tags {
            Some(ts) => ts
                .into_iter()
                .map(|t| t.trim().trim_start_matches('#').to_string())
                .filter(|t| !t.is_empty())
                .collect(),
            None => existing.tags.clone(),
        };

        // Determine manual_pool & pool_id
        let manual_pool = match input.manual_pool {
            Some(m) => m,
            None => {
                if input.pool_id.is_some() && input.pool_id != existing.pool_id {
                    true // Explicitly moving pool locks manual_pool = 1
                } else {
                    existing.manual_pool
                }
            }
        };

        let pool_id = if manual_pool {
            resolve_pool_id(
                &pools,
                &title,
                &tags,
                input.pool_id.as_deref(),
                true,
                existing.pool_id.as_deref(),
            )
        } else {
            // Re-run auto-pooling if tags/title changed or manual_pool unlocked
            resolve_pool_id(
                &pools,
                &title,
                &tags,
                input.pool_id.as_deref(),
                false,
                existing.pool_id.as_deref(),
            )
        };

        let deadline_at = match input.deadline_at {
            Some(Some(raw)) => {
                let trimmed = raw.trim().to_string();
                if trimmed.is_empty() {
                    None
                } else {
                    parse_deadline(&trimmed)
                        .map(|dt| dt.to_rfc3339())
                        .or(Some(trimmed))
                }
            }
            Some(None) => None,
            None => existing.deadline_at.clone(),
        };

        // If deadline changed, clear old reminder_logs so future reminders can fire cleanly
        if deadline_at != existing.deadline_at {
            conn.execute(
                "DELETE FROM reminder_logs WHERE task_id = ?1",
                params![&existing.id],
            )?;
        }

        let assignee = match input.assignee {
            Some(ref a) => Self::ensure_assignee_conn(&conn, Some(a.as_str()))?,
            None => existing.assignee.clone(),
        };

        let remind_before_minutes = input
            .remind_before_minutes
            .unwrap_or(existing.remind_before_minutes)
            .max(0);

        let now_str = now.to_rfc3339();
        let completed_at = if status == "done" {
            existing.completed_at.clone().or_else(|| Some(now_str.clone()))
        } else {
            None
        };

        conn.execute(
            "UPDATE tasks
             SET title = ?1, description = ?2, status = ?3, priority = ?4, urgency = ?5,
                 tags_json = ?6, pool_id = ?7, manual_pool = ?8, deadline_at = ?9,
                 remind_before_minutes = ?10, completed_at = ?11, updated_at = ?12, assignee = ?13
             WHERE id = ?14",
            params![
                &title,
                &description,
                &status,
                &priority,
                &urgency,
                serde_json::to_string(&tags)?,
                &pool_id,
                if manual_pool { 1 } else { 0 },
                &deadline_at,
                remind_before_minutes,
                &completed_at,
                &now_str,
                &assignee,
                &existing.id
            ],
        )?;

        let task = Task {
            id: existing.id,
            title,
            description,
            status,
            priority,
            urgency,
            tags,
            assignee,
            pool_id,
            manual_pool,
            deadline_at,
            remind_before_minutes,
            completed_at,
            created_at: existing.created_at,
            updated_at: now_str,
        };
        Ok(score_task(task, now))
    }

    pub fn complete_task(
        &self,
        id: &str,
        completed: bool,
        now: DateTime<Local>,
    ) -> CoreResult<TaskWithScore> {
        self.update_task(
            UpdateTaskInput {
                id: id.to_string(),
                status: Some(if completed { "done" } else { "todo" }.to_string()),
                ..Default::default()
            },
            now,
        )
    }

    pub fn delete_task(&self, id: &str) -> CoreResult<()> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let affected = conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
        if affected == 0 {
            return Err(CoreError::NotFound(format!("Task '{}'", id)));
        }
        Ok(())
    }

    // ==================== SETTINGS ====================

    pub fn get_settings(&self) -> CoreResult<AppSettings> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        Self::get_settings_conn(&conn)
    }

    pub(crate) fn get_settings_conn(conn: &Connection) -> CoreResult<AppSettings> {
        let mut settings = AppSettings::default();
        let mut stmt = conn.prepare("SELECT key, value_json FROM app_settings")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for r in rows {
            let (key, val) = r?;
            match key.as_str() {
                "idle_hide_seconds" => {
                    if let Ok(v) = serde_json::from_str::<u32>(&val) {
                        settings.idle_hide_seconds = v.clamp(3, 60);
                    }
                }
                "deep_hide_seconds" => {
                    if let Ok(v) = serde_json::from_str::<u32>(&val) {
                        settings.deep_hide_seconds = v.clamp(3, 120);
                    }
                }
                "deep_hide_opacity" => {
                    if let Ok(v) = serde_json::from_str::<f64>(&val) {
                        settings.deep_hide_opacity = v.clamp(0.10, 0.55);
                    }
                }
                "base_opacity" => {
                    if let Ok(v) = serde_json::from_str::<f64>(&val) {
                        settings.base_opacity = v.clamp(0.30, 1.0);
                    }
                }
                "ambient_card_width" => {
                    if let Ok(v) = serde_json::from_str::<u32>(&val) {
                        settings.ambient_card_width = v.clamp(160, 460);
                    }
                }
                "snapshot_time" => {
                    if let Ok(v) = serde_json::from_str::<String>(&val) {
                        if NaiveTime::parse_from_str(&v, "%H:%M").is_ok() {
                            settings.snapshot_time = v;
                        }
                    }
                }
                "auto_clean_done" => {
                    if let Ok(v) = serde_json::from_str::<bool>(&val) {
                        settings.auto_clean_done = v;
                    }
                }
                "keep_recent_done_hours" => {
                    if let Ok(v) = serde_json::from_str::<u32>(&val) {
                        settings.keep_recent_done_hours = v.min(72);
                    }
                }
                "theme_style" => {
                    if let Ok(v) = serde_json::from_str::<String>(&val) {
                        if v == "pastel-bubble" || v == "warm-dusk" {
                            settings.theme_style = v;
                        }
                    }
                }
                "always_on_top" => {
                    if let Ok(v) = serde_json::from_str::<bool>(&val) {
                        settings.always_on_top = v;
                    }
                }
                "global_shortcut" => {
                    if let Ok(v) = serde_json::from_str::<String>(&val) {
                        if !v.trim().is_empty() {
                            settings.global_shortcut = v;
                        }
                    }
                }
                "min_column_width" => {
                    if let Ok(v) = serde_json::from_str::<u32>(&val) {
                        settings.min_column_width = v.clamp(180, 420);
                    }
                }
                "api_port" => {
                    if let Ok(v) = serde_json::from_str::<u16>(&val) {
                        if v >= 1024 {
                            settings.api_port = v;
                        }
                    }
                }
                "close_action" => {
                    if let Ok(v) = serde_json::from_str::<String>(&val) {
                        if v == "ask" || v == "tray" || v == "quit" {
                            settings.close_action = v;
                        }
                    }
                }
                "auto_start" => {
                    if let Ok(v) = serde_json::from_str::<bool>(&val) {
                        settings.auto_start = v;
                    }
                }
                "assignee_display_mode" => {
                    if let Ok(v) = serde_json::from_str::<String>(&val) {
                        if v == "alias" || v == "both" || v == "original" {
                            settings.assignee_display_mode = v;
                        }
                    }
                }
                "assignee_aliases" => {
                    if let Ok(v) = serde_json::from_str::<std::collections::BTreeMap<String, String>>(&val) {
                        settings.assignee_aliases = v;
                    }
                }
                "lan" => {
                    if let Ok(mut v) = serde_json::from_str::<LanSettings>(&val) {
                        if v.lan_port < 1024 {
                            v.lan_port = 17892;
                        }
                        if v.discovery_port < 1024 {
                            v.discovery_port = 17893;
                        }
                        for p in &mut v.peers {
                            if p.assignee_display_mode != "alias"
                                && p.assignee_display_mode != "both"
                                && p.assignee_display_mode != "original"
                            {
                                p.assignee_display_mode = "alias".to_string();
                            }
                        }
                        settings.lan = v;
                    }
                }
                "window_bounds" => {
                    if let Ok(v) = serde_json::from_str::<WindowBounds>(&val) {
                        settings.window_bounds = Some(v);
                    }
                }
                "colleagues_window_bounds" => {
                    if let Ok(v) = serde_json::from_str::<WindowBounds>(&val) {
                        settings.colleagues_window_bounds = Some(v);
                    }
                }
                "colleagues_window_open" => {
                    if let Ok(v) = serde_json::from_str::<bool>(&val) {
                        settings.colleagues_window_open = v;
                    }
                }
                "reminder_pulse" => {
                    if let Ok(mut v) = serde_json::from_str::<ReminderPulseConfig>(&val) {
                        if v.effect_style != "orbit" && v.effect_style != "breathe" {
                            v.effect_style = "orbit".to_string();
                        }
                        v.start_minutes_p0 = v.start_minutes_p0.clamp(1, 240);
                        v.start_minutes_p1 = v.start_minutes_p1.clamp(1, 240);
                        v.start_minutes_p2 = v.start_minutes_p2.clamp(1, 240);
                        v.start_minutes_p3 = v.start_minutes_p3.clamp(1, 240);
                        v.early_interval_sec = v.early_interval_sec.clamp(10, 3600);
                        v.stage1_minutes = v.stage1_minutes.clamp(1, 120);
                        v.stage1_interval_sec = v.stage1_interval_sec.clamp(5, 1800);
                        v.stage2_minutes = v.stage2_minutes.clamp(1, 60);
                        v.stage2_interval_sec = v.stage2_interval_sec.clamp(5, 600);
                        v.stage3_minutes = v.stage3_minutes.clamp(1, 30);
                        v.stage3_interval_sec = v.stage3_interval_sec.clamp(3, 300);
                        v.overdue_interval_sec = v.overdue_interval_sec.clamp(5, 1800);
                        settings.reminder_pulse = v;
                    }
                }
                _ => {}
            }
        }
        Ok(settings)
    }

    pub fn update_settings(&self, input: UpdateSettingsInput) -> CoreResult<AppSettings> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let upsert = |k: &str, v: String| -> CoreResult<()> {
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
                params![k, v],
            )?;
            Ok(())
        };

        if let Some(v) = input.idle_hide_seconds {
            upsert("idle_hide_seconds", serde_json::to_string(&v.clamp(3, 60))?)?;
        }
        if let Some(v) = input.deep_hide_seconds {
            upsert("deep_hide_seconds", serde_json::to_string(&v.clamp(3, 120))?)?;
        }
        if let Some(v) = input.deep_hide_opacity {
            upsert("deep_hide_opacity", serde_json::to_string(&v.clamp(0.10, 0.55))?)?;
        }
        if let Some(v) = input.base_opacity {
            upsert("base_opacity", serde_json::to_string(&v.clamp(0.30, 1.0))?)?;
        }
        if let Some(v) = input.ambient_card_width {
            upsert("ambient_card_width", serde_json::to_string(&v.clamp(160, 460))?)?;
        }
        if let Some(ref v) = input.snapshot_time {
            if NaiveTime::parse_from_str(v.trim(), "%H:%M").is_err() {
                return Err(CoreError::Validation(
                    "snapshot_time must be in HH:MM format".into(),
                ));
            }
            upsert("snapshot_time", serde_json::to_string(v.trim())?)?;
        }
        if let Some(v) = input.auto_clean_done {
            upsert("auto_clean_done", serde_json::to_string(&v)?)?;
        }
        if let Some(v) = input.keep_recent_done_hours {
            upsert("keep_recent_done_hours", serde_json::to_string(&v.min(72))?)?;
        }
        if let Some(ref v) = input.theme_style {
            if v != "pastel-bubble" && v != "warm-dusk" {
                return Err(CoreError::Validation(
                    "theme_style must be 'pastel-bubble' or 'warm-dusk'".into(),
                ));
            }
            upsert("theme_style", serde_json::to_string(v)?)?;
        }
        if let Some(v) = input.always_on_top {
            upsert("always_on_top", serde_json::to_string(&v)?)?;
        }
        if let Some(ref v) = input.global_shortcut {
            if !v.trim().is_empty() {
                upsert("global_shortcut", serde_json::to_string(v.trim())?)?;
            }
        }
        if let Some(v) = input.min_column_width {
            upsert("min_column_width", serde_json::to_string(&v.clamp(180, 420))?)?;
        }
        if let Some(ref v) = input.close_action {
            let norm = match v.trim() {
                "ask" | "tray" | "quit" => v.trim(),
                _ => {
                    return Err(CoreError::Validation(
                        "close_action must be 'ask', 'tray', or 'quit'".into(),
                    ))
                }
            };
            upsert("close_action", serde_json::to_string(norm)?)?;
        }
        if let Some(v) = input.auto_start {
            upsert("auto_start", serde_json::to_string(&v)?)?;
        }
        if let Some(ref mode) = input.assignee_display_mode {
            let norm = match mode.trim() {
                "alias" | "both" | "original" => mode.trim(),
                _ => "alias",
            };
            upsert("assignee_display_mode", serde_json::to_string(norm)?)?;
        }
        if let Some(ref aliases) = input.assignee_aliases {
            upsert("assignee_aliases", serde_json::to_string(aliases)?)?;
        }
        if let Some(mut lan) = input.lan {
            let cur = Self::get_settings_conn(&conn)?.lan;
            if lan.node_id.trim().is_empty() {
                lan.node_id = if cur.node_id.is_empty() {
                    Uuid::new_v4().to_string()
                } else {
                    cur.node_id
                };
            }
            if lan.display_name.trim().is_empty() {
                lan.display_name = "我".to_string();
            } else {
                lan.display_name = lan.display_name.trim().to_string();
            }
            if lan.lan_port < 1024 {
                lan.lan_port = 17892;
            }
            if lan.discovery_port < 1024 {
                lan.discovery_port = 17893;
            }
            lan.pair_code = lan.pair_code.trim().to_string();
            for p in &mut lan.peers {
                if p.id.trim().is_empty() {
                    p.id = format!("peer_{}", &Uuid::new_v4().to_string()[..8]);
                }
                p.name = p.name.trim().to_string();
                p.host = p.host.trim().to_string();
                if p.port < 1024 {
                    p.port = 17892;
                }
                if p.assignee_display_mode != "alias"
                    && p.assignee_display_mode != "both"
                    && p.assignee_display_mode != "original"
                {
                    p.assignee_display_mode = "alias".to_string();
                }
            }
            upsert("lan", serde_json::to_string(&lan)?)?;
        }
        if let Some(ref wb) = input.window_bounds {
            upsert("window_bounds", serde_json::to_string(wb)?)?;
        }
        if let Some(ref cwb) = input.colleagues_window_bounds {
            upsert("colleagues_window_bounds", serde_json::to_string(cwb)?)?;
        }
        if let Some(open) = input.colleagues_window_open {
            upsert("colleagues_window_open", serde_json::to_string(&open)?)?;
        }
        if let Some(mut rp) = input.reminder_pulse {
            if rp.effect_style != "orbit" && rp.effect_style != "breathe" {
                rp.effect_style = "orbit".to_string();
            }
            rp.start_minutes_p0 = rp.start_minutes_p0.clamp(1, 240);
            rp.start_minutes_p1 = rp.start_minutes_p1.clamp(1, 240);
            rp.start_minutes_p2 = rp.start_minutes_p2.clamp(1, 240);
            rp.start_minutes_p3 = rp.start_minutes_p3.clamp(1, 240);
            rp.early_interval_sec = rp.early_interval_sec.clamp(10, 3600);
            rp.stage1_minutes = rp.stage1_minutes.clamp(1, 120);
            rp.stage1_interval_sec = rp.stage1_interval_sec.clamp(5, 1800);
            rp.stage2_minutes = rp.stage2_minutes.clamp(1, 60);
            rp.stage2_interval_sec = rp.stage2_interval_sec.clamp(5, 600);
            rp.stage3_minutes = rp.stage3_minutes.clamp(1, 30);
            rp.stage3_interval_sec = rp.stage3_interval_sec.clamp(3, 300);
            rp.overdue_interval_sec = rp.overdue_interval_sec.clamp(5, 1800);
            upsert("reminder_pulse", serde_json::to_string(&rp)?)?;
        }

        Self::get_settings_conn(&conn)
    }

    pub fn get_board_state(&self, now: DateTime<Local>) -> CoreResult<BoardState> {
        let pools = self.list_pools()?;
        let tasks = self.list_tasks(&TaskFilter::default(), now)?;
        let assignees = self.list_assignees()?;
        let settings = self.get_settings()?;
        Ok(BoardState {
            pools,
            tasks,
            assignees,
            settings,
        })
    }

    // ==================== REMINDERS ====================

    /// Find tasks requiring 'before', 'due', or 'overdue' notifications not yet recorded in `reminder_logs`,
    /// and atomically record them to prevent duplicate notifications.
    pub fn poll_and_mark_reminders(&self, now: DateTime<Local>) -> CoreResult<Vec<PendingReminder>> {
        let conn = self.conn.lock().map_err(|_| CoreError::LockPoisoned)?;
        let tasks = Self::list_raw_tasks_conn(&conn)?;
        let mut pending = Vec::new();
        let now_str = now.to_rfc3339();

        for task in tasks {
            if task.status != "todo" {
                continue;
            }
            let Some(ref dl_str) = task.deadline_at else {
                continue;
            };
            let Some(dl) = parse_deadline(dl_str) else {
                continue;
            };
            let mins_left = (dl - now).num_minutes();
            let before_win = task.remind_before_minutes as i64;

            let stage = if mins_left <= -5 {
                Some("overdue")
            } else if mins_left <= 0 {
                Some("due")
            } else if before_win > 0 && mins_left <= before_win {
                Some("before")
            } else {
                None
            };

            if let Some(st) = stage {
                let inserted = conn.execute(
                    "INSERT OR IGNORE INTO reminder_logs (id, task_id, remind_stage, notified_at)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![Uuid::new_v4().to_string(), &task.id, st, &now_str],
                )?;
                if inserted > 0 {
                    pending.push(PendingReminder {
                        task_id: task.id,
                        title: task.title,
                        priority: task.priority,
                        deadline_at: dl_str.clone(),
                        stage: st.to_string(),
                    });
                }
            }
        }
        Ok(pending)
    }

    // ==================== AI CONTEXT & ALERTS ====================

    pub fn get_daily_summary_context(&self, now: DateTime<Local>) -> CoreResult<DailySummaryContext> {
        let today = now.format("%Y-%m-%d").to_string();
        let pools = self.list_pools()?;
        let all = self.list_tasks(&TaskFilter::default(), now)?;

        let mut completed_today = Vec::new();
        let mut created_today = Vec::new();
        let mut due_today = Vec::new();
        let mut overdue = Vec::new();
        let mut high_priority_stalled = Vec::new();
        let stale_cutoff = now - Duration::hours(48);

        for t in &all {
            if let Some(ref comp) = t.task.completed_at {
                if comp.starts_with(&today) {
                    completed_today.push(t.clone());
                }
            }
            if t.task.created_at.starts_with(&today) {
                created_today.push(t.clone());
            }
            if t.task.status == "todo" {
                if let Some(ref dl) = t.task.deadline_at {
                    if dl.starts_with(&today) {
                        due_today.push(t.clone());
                    }
                }
                if t.is_overdue {
                    overdue.push(t.clone());
                }
                if (t.task.priority == "P0" || t.task.priority == "P1")
                    && parse_deadline(&t.task.updated_at)
                        .map(|u| u < stale_cutoff)
                        .unwrap_or(false)
                {
                    high_priority_stalled.push(t.clone());
                }
            }
        }

        let pool_stats = pools
            .iter()
            .map(|p| {
                let todo_count = all
                    .iter()
                    .filter(|t| t.task.pool_id.as_deref() == Some(p.id.as_str()) && t.task.status == "todo")
                    .count();
                let done_count = all
                    .iter()
                    .filter(|t| t.task.pool_id.as_deref() == Some(p.id.as_str()) && t.task.status == "done")
                    .count();
                let overdue_count = all
                    .iter()
                    .filter(|t| t.task.pool_id.as_deref() == Some(p.id.as_str()) && t.is_overdue)
                    .count();
                PoolSummaryStat {
                    pool_id: p.id.clone(),
                    pool_name: p.name.clone(),
                    todo_count,
                    done_count,
                    overdue_count,
                }
            })
            .collect();

        Ok(DailySummaryContext {
            date: today,
            generated_at: now.to_rfc3339(),
            total_active: all.iter().filter(|t| t.task.status == "todo").count(),
            completed_today,
            created_today,
            due_today,
            overdue,
            high_priority_stalled,
            pool_stats,
        })
    }

    pub fn get_deadline_alerts(&self, now: DateTime<Local>, within_hours: f64) -> CoreResult<DeadlineAlertsResult> {
        let within_secs = (within_hours.max(0.5) * 3600.0) as i64;
        let all = self.list_tasks(
            &TaskFilter {
                status: Some("todo".to_string()),
                ..Default::default()
            },
            now,
        )?;

        let mut alerts = Vec::new();
        let mut overdue_count = 0usize;
        let mut upcoming_count = 0usize;

        for t in all {
            if let Some(secs) = t.seconds_until_deadline {
                if secs <= within_secs {
                    let stage = if secs <= 0 {
                        overdue_count += 1;
                        "overdue"
                    } else if secs <= 2 * 3600 {
                        upcoming_count += 1;
                        "imminent"
                    } else {
                        upcoming_count += 1;
                        "upcoming"
                    };
                    alerts.push(DeadlineAlert {
                        task: t,
                        stage: stage.to_string(),
                        minutes_delta: secs / 60,
                    });
                }
            }
        }

        alerts.sort_by_key(|a| a.minutes_delta);

        Ok(DeadlineAlertsResult {
            generated_at: now.to_rfc3339(),
            within_hours,
            overdue_count,
            upcoming_count,
            alerts,
        })
    }
}
