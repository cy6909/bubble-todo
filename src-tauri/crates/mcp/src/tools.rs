use std::sync::Arc;
use std::time::Duration;

use bubble_todo_core::{
    CreatePoolInput, CreateTaskInput, Database, TaskFilter, UpdatePoolInput, UpdateTaskInput,
};
use chrono::Local;
use reqwest::Client;
use serde_json::{json, Value};

pub struct ToolBackend {
    pub db: Arc<Database>,
    pub desktop_api_url: String,
    pub http: Client,
}

impl ToolBackend {
    pub fn new(db: Arc<Database>, desktop_api_url: String) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_millis(1200))
            .connect_timeout(Duration::from_millis(350))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            db,
            desktop_api_url: desktop_api_url.trim_end_matches('/').to_string(),
            http,
        }
    }

    async fn try_desktop_get(&self, path: &str) -> Option<Value> {
        let url = format!("{}{}", self.desktop_api_url, path);
        let resp = self.http.get(&url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        resp.json::<Value>().await.ok()
    }

    async fn try_desktop_post(&self, path: &str, body: &Value) -> Option<Result<Value, String>> {
        let url = format!("{}{}", self.desktop_api_url, path);
        let resp = self.http.post(&url).json(body).send().await.ok()?;
        let status = resp.status();
        let val = resp.json::<Value>().await.ok()?;
        if status.is_success() {
            Some(Ok(val))
        } else {
            let msg = val
                .get("error")
                .and_then(|e| e.as_str())
                .unwrap_or("Desktop API returned error")
                .to_string();
            Some(Err(msg))
        }
    }

    async fn try_desktop_patch(&self, path: &str, body: &Value) -> Option<Result<Value, String>> {
        let url = format!("{}{}", self.desktop_api_url, path);
        let resp = self.http.patch(&url).json(body).send().await.ok()?;
        let status = resp.status();
        let val = resp.json::<Value>().await.ok()?;
        if status.is_success() {
            Some(Ok(val))
        } else {
            let msg = val
                .get("error")
                .and_then(|e| e.as_str())
                .unwrap_or("Desktop API returned error")
                .to_string();
            Some(Err(msg))
        }
    }

    async fn try_desktop_delete(&self, path: &str) -> Option<Result<Value, String>> {
        let url = format!("{}{}", self.desktop_api_url, path);
        let resp = self.http.delete(&url).send().await.ok()?;
        let status = resp.status();
        let val = resp.json::<Value>().await.unwrap_or_else(|_| json!({"ok": true}));
        if status.is_success() {
            Some(Ok(val))
        } else {
            let msg = val
                .get("error")
                .and_then(|e| e.as_str())
                .unwrap_or("Desktop API returned error")
                .to_string();
            Some(Err(msg))
        }
    }

    pub fn tool_definitions() -> Value {
        json!([
            {
                "name": "list_tasks",
                "description": "查询当前活跃/已完成待办，按 Bubble Score 冒泡权重降序返回（已完成沉底）。支持按 status、pool_id、tag、assignee、date、priority、urgency、overdue_only、query 过滤。",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "status": { "type": "string", "enum": ["todo", "done", "all"], "description": "过滤状态，默认返回全部" },
                        "pool_id": { "type": "string", "description": "按分类池 ID 过滤（如 work / dev / personal / inbox）" },
                        "tag": { "type": "string", "description": "按标签过滤（无需带 #）" },
                        "assignee": { "type": "string", "description": "按负责人姓名过滤（默认「自己」，无需带 &）" },
                        "date": { "type": "string", "description": "按本地日期 YYYY-MM-DD 过滤（匹配截止、完成或创建日期，包含当天已完成待办）" },
                        "priority": { "type": "string", "enum": ["P0", "P1", "P2", "P3"] },
                        "urgency": { "type": "string", "enum": ["high", "medium", "low"] },
                        "overdue_only": { "type": "boolean", "description": "是否仅返回已逾期任务" },
                        "query": { "type": "string", "description": "标题/备注/标签关键词搜索" }
                    }
                }
            },
            {
                "name": "create_task",
                "description": "创建一条新待办并自动分池入栏，触发桌面端实时冒泡上浮。",
                "inputSchema": {
                    "type": "object",
                    "required": ["title"],
                    "properties": {
                        "title": { "type": "string", "description": "待办标题" },
                        "description": { "type": "string", "description": "Markdown 备注说明" },
                        "priority": { "type": "string", "enum": ["P0", "P1", "P2", "P3"], "default": "P2" },
                        "urgency": { "type": "string", "enum": ["high", "medium", "low"], "default": "medium" },
                        "tags": { "type": "array", "items": { "type": "string" }, "description": "标签列表，用于自动分池" },
                        "assignee": { "type": "string", "description": "负责人姓名（默认「自己」，不存在时自动新增）" },
                        "pool_id": { "type": "string", "description": "可选：指定分类池 ID 或名称" },
                        "manual_pool": { "type": "boolean", "description": "是否锁定手动分池，不再被自动规则覆盖" },
                        "deadline_at": { "type": "string", "description": "截止时间，ISO-8601 格式（精确到秒，如 2026-12-09T18:30:00+08:00 或 2026-12-09 18:30:00）" },
                        "remind_before_minutes": { "type": "integer", "default": 30, "description": "提前多少分钟提醒" }
                    }
                }
            },
            {
                "name": "update_task",
                "description": "局部修改待办属性、Markdown 备注、截止时间或所属池，触发桌面端实时重排。",
                "inputSchema": {
                    "type": "object",
                    "required": ["id"],
                    "properties": {
                        "id": { "type": "string", "description": "任务 ID" },
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "status": { "type": "string", "enum": ["todo", "done"] },
                        "priority": { "type": "string", "enum": ["P0", "P1", "P2", "P3"] },
                        "urgency": { "type": "string", "enum": ["high", "medium", "low"] },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "assignee": { "type": "string", "description": "更新负责人姓名（不存在时自动新增）" },
                        "pool_id": { "type": "string" },
                        "manual_pool": { "type": "boolean" },
                        "deadline_at": { "type": ["string", "null"], "description": "新的截止时间；传 null 或空字符串可清除截止时间" },
                        "remind_before_minutes": { "type": "integer" }
                    }
                }
            },
            {
                "name": "complete_task",
                "description": "标记待办完成（变淡沉底）或撤销完成（重新冒泡恢复）。",
                "inputSchema": {
                    "type": "object",
                    "required": ["id"],
                    "properties": {
                        "id": { "type": "string", "description": "任务 ID" },
                        "completed": { "type": "boolean", "default": true, "description": "true 为标记完成，false 为撤销完成" }
                    }
                }
            },
            {
                "name": "get_daily_summary_context",
                "description": "获取当日小结上下文，包括今日完成、今日新增、今日到期、已逾期、高优停滞任务及各池统计。",
                "inputSchema": {
                    "type": "object",
                    "properties": {}
                }
            },
            {
                "name": "get_deadline_alerts",
                "description": "获取临期与逾期告警清单，按紧迫程度升序返回未来 N 小时内到期及已逾期事项。",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "within_hours": { "type": "number", "default": 24, "description": "向前预览未来多少小时内到期的任务，默认 24" }
                    }
                }
            },
            {
                "name": "manage_pools",
                "description": "查询、新增、更新或删除横向分池及其自动路由规则（match_tags / match_keywords / sort_order）。",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "action": { "type": "string", "enum": ["list", "create", "update", "delete"], "default": "list" },
                        "id": { "type": "string", "description": "池子 ID（update/delete 必填，create 可选）" },
                        "name": { "type": "string", "description": "池子显示名称" },
                        "color": { "type": "string", "description": "池子主题色 Hex，如 #E88B73" },
                        "match_tags": { "type": "array", "items": { "type": "string" }, "description": "自动匹配标签列表" },
                        "match_keywords": { "type": "array", "items": { "type": "string" }, "description": "自动匹配关键词列表" },
                        "sort_order": { "type": "integer", "description": "横向排序顺序（越小越靠左）" }
                    }
                }
            }
        ])
    }

    pub async fn call_tool(&self, name: &str, args: Value) -> Result<Value, String> {
        let now = Local::now();
        match name {
            "list_tasks" => {
                let mut qs = Vec::new();
                for k in ["status", "pool_id", "tag", "assignee", "date", "priority", "urgency", "query"] {
                    if let Some(v) = args.get(k).and_then(|x| x.as_str()) {
                        qs.push(format!("{}={}", k, urlencoding_simple(v)));
                    }
                }
                if args.get("overdue_only").and_then(|x| x.as_bool()) == Some(true) {
                    qs.push("overdue_only=true".to_string());
                }
                let path = if qs.is_empty() {
                    "/api/tasks".to_string()
                } else {
                    format!("/api/tasks?{}", qs.join("&"))
                };
                if let Some(val) = self.try_desktop_get(&path).await {
                    return Ok(json!({ "source": "desktop_live", "tasks": val }));
                }
                let filter: TaskFilter = serde_json::from_value(args).unwrap_or_default();
                let tasks = self.db.list_tasks(&filter, now).map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "tasks": tasks }))
            }
            "create_task" => {
                if let Some(res) = self.try_desktop_post("/api/tasks", &args).await {
                    return res.map(|v| json!({ "source": "desktop_live", "task": v }));
                }
                let input: CreateTaskInput =
                    serde_json::from_value(args).map_err(|e| format!("Invalid create_task args: {}", e))?;
                let task = self.db.create_task(input, now).map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "task": task }))
            }
            "update_task" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "Missing required field 'id'".to_string())?
                    .to_string();
                if let Some(res) = self
                    .try_desktop_patch(&format!("/api/tasks/{}", urlencoding_simple(&id)), &args)
                    .await
                {
                    return res.map(|v| json!({ "source": "desktop_live", "task": v }));
                }
                let input: UpdateTaskInput =
                    serde_json::from_value(args).map_err(|e| format!("Invalid update_task args: {}", e))?;
                let task = self.db.update_task(input, now).map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "task": task }))
            }
            "complete_task" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "Missing required field 'id'".to_string())?
                    .to_string();
                let completed = args.get("completed").and_then(|v| v.as_bool()).unwrap_or(true);
                let body = json!({ "completed": completed });
                if let Some(res) = self
                    .try_desktop_post(&format!("/api/tasks/{}/complete", urlencoding_simple(&id)), &body)
                    .await
                {
                    return res.map(|v| json!({ "source": "desktop_live", "task": v }));
                }
                let task = self
                    .db
                    .complete_task(&id, completed, now)
                    .map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "task": task }))
            }
            "get_daily_summary_context" => {
                if let Some(val) = self.try_desktop_get("/api/summary/daily").await {
                    return Ok(json!({ "source": "desktop_live", "summary": val }));
                }
                let ctx = self
                    .db
                    .get_daily_summary_context(now)
                    .map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "summary": ctx }))
            }
            "get_deadline_alerts" => {
                let within_hours = args
                    .get("within_hours")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(24.0);
                if let Some(val) = self
                    .try_desktop_get(&format!("/api/alerts/deadlines?within_hours={}", within_hours))
                    .await
                {
                    return Ok(json!({ "source": "desktop_live", "alerts": val }));
                }
                let res = self
                    .db
                    .get_deadline_alerts(now, within_hours)
                    .map_err(|e| e.to_string())?;
                Ok(json!({ "source": "sqlite_fallback", "alerts": res }))
            }
            "manage_pools" => {
                let action = args
                    .get("action")
                    .and_then(|v| v.as_str())
                    .unwrap_or("list");
                match action {
                    "list" => {
                        if let Some(val) = self.try_desktop_get("/api/pools").await {
                            return Ok(json!({ "source": "desktop_live", "pools": val }));
                        }
                        let pools = self.db.list_pools().map_err(|e| e.to_string())?;
                        Ok(json!({ "source": "sqlite_fallback", "pools": pools }))
                    }
                    "create" => {
                        if let Some(res) = self.try_desktop_post("/api/pools", &args).await {
                            return res.map(|v| json!({ "source": "desktop_live", "pool": v }));
                        }
                        let input: CreatePoolInput = serde_json::from_value(args)
                            .map_err(|e| format!("Invalid create pool args: {}", e))?;
                        let pool = self.db.create_pool(input).map_err(|e| e.to_string())?;
                        Ok(json!({ "source": "sqlite_fallback", "pool": pool }))
                    }
                    "update" => {
                        let id = args
                            .get("id")
                            .and_then(|v| v.as_str())
                            .ok_or_else(|| "Missing required field 'id' for pool update".to_string())?
                            .to_string();
                        if let Some(res) = self
                            .try_desktop_patch(&format!("/api/pools/{}", urlencoding_simple(&id)), &args)
                            .await
                        {
                            return res.map(|v| json!({ "source": "desktop_live", "pool": v }));
                        }
                        let input: UpdatePoolInput = serde_json::from_value(args)
                            .map_err(|e| format!("Invalid update pool args: {}", e))?;
                        let pool = self.db.update_pool(input).map_err(|e| e.to_string())?;
                        Ok(json!({ "source": "sqlite_fallback", "pool": pool }))
                    }
                    "delete" => {
                        let id = args
                            .get("id")
                            .and_then(|v| v.as_str())
                            .ok_or_else(|| "Missing required field 'id' for pool delete".to_string())?;
                        if let Some(res) = self
                            .try_desktop_delete(&format!("/api/pools/{}", urlencoding_simple(id)))
                            .await
                        {
                            return res.map(|v| json!({ "source": "desktop_live", "deleted": v }));
                        }
                        self.db.delete_pool(id).map_err(|e| e.to_string())?;
                        Ok(json!({ "source": "sqlite_fallback", "deleted_id": id }))
                    }
                    other => Err(format!("Unknown manage_pools action '{}'", other)),
                }
            }
            _ => Err(format!("Unknown tool '{}'", name)),
        }
    }
}

fn urlencoding_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}
