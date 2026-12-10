use serde_json::{json, Value};

use crate::tools::ToolBackend;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";

/// Handle a single JSON-RPC 2.0 MCP message.
/// Returns `None` for notifications (messages without an `id`).
pub async fn handle_jsonrpc(backend: &ToolBackend, msg: Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifications do not receive JSON-RPC responses
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }

    let req_id = id.unwrap();

    match method {
        "initialize" => {
            let client_ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(MCP_PROTOCOL_VERSION);
            let negotiated = if client_ver.starts_with("2024-") || client_ver.starts_with("2025-") {
                client_ver
            } else {
                MCP_PROTOCOL_VERSION
            };
            Some(json!({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": {
                            "listChanged": false
                        }
                    },
                    "serverInfo": {
                        "name": "bubble-todo-mcp",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": "Bubble Todo MCP Server: manage floating multi-column desktop todos, auto-pooling rules, daily summary context, deadline alerts, and historical daily snapshots."
                }
            }))
        }
        "ping" => Some(json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {}
        })),
        "tools/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": ToolBackend::tool_definitions()
            }
        })),
        "tools/call" => {
            let tool_name = params
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            match backend.call_tool(tool_name, arguments).await {
                Ok(data) => {
                    let text = serde_json::to_string_pretty(&data).unwrap_or_else(|_| "{}".into());
                    Some(json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [
                                {
                                    "type": "text",
                                    "text": text
                                }
                            ],
                            "structuredContent": data,
                            "isError": false
                        }
                    }))
                }
                Err(err) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": format!("Error: {}", err)
                            }
                        ],
                        "isError": true
                    }
                })),
            }
        }
        other => Some(json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {}", other)
            }
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bubble_todo_core::Database;
    use std::sync::Arc;

    #[tokio::test]
    async fn test_mcp_all_9_tools_sqlite_fallback() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        // Point to an unused local port so backend exercises SQLite fallback cleanly
        let backend = ToolBackend::new(db, "http://127.0.0.1:19999".to_string());

        // 1. initialize
        let init = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}),
        )
        .await
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "bubble-todo-mcp");

        // 2. tools/list -> must expose all 9 required tools
        let list = handle_jsonrpc(&backend, json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}))
            .await
            .unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 9);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        for expected in [
            "list_tasks",
            "create_task",
            "update_task",
            "complete_task",
            "get_daily_summary_context",
            "get_deadline_alerts",
            "get_daily_snapshots",
            "trigger_snapshot_now",
            "manage_pools",
        ] {
            assert!(names.contains(&expected), "Missing MCP tool: {}", expected);
        }

        // 3. create_task + auto-pool
        let created = handle_jsonrpc(
            &backend,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "create_task",
                    "arguments": {
                        "title": "排查网关超时",
                        "priority": "P0",
                        "urgency": "high",
                        "tags": ["工作"],
                        "deadline_at": chrono::Local::now().to_rfc3339()
                    }
                }
            }),
        )
        .await
        .unwrap();
        assert_eq!(created["result"]["isError"], false);
        let task_id = created["result"]["structuredContent"]["task"]["id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            created["result"]["structuredContent"]["task"]["pool_id"],
            "work"
        );

        // 4. update_task
        let updated = handle_jsonrpc(
            &backend,
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "update_task",
                    "arguments": {
                        "id": task_id,
                        "description": "检查上游连接池与超时重试配置"
                    }
                }
            }),
        )
        .await
        .unwrap();
        assert_eq!(updated["result"]["isError"], false);

        // 5. get_deadline_alerts & get_daily_summary_context
        let alerts = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_deadline_alerts","arguments":{"within_hours":24}}}),
        )
        .await
        .unwrap();
        assert_eq!(alerts["result"]["structuredContent"]["alerts"]["overdue_count"], 1);

        let summary = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_daily_summary_context","arguments":{}}}),
        )
        .await
        .unwrap();
        assert_eq!(summary["result"]["structuredContent"]["summary"]["total_active"], 1);

        // 6. complete_task + trigger_snapshot_now (clean_done = true) + get_daily_snapshots
        let done = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"complete_task","arguments":{"id":task_id,"completed":true}}}),
        )
        .await
        .unwrap();
        assert_eq!(done["result"]["structuredContent"]["task"]["status"], "done");

        let snap = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"trigger_snapshot_now","arguments":{"clean_done":true,"ai_summary":"今日高优任务已全部清零"}}}),
        )
        .await
        .unwrap();
        assert_eq!(snap["result"]["structuredContent"]["result"]["cleaned_done_count"], 1);

        let snaps = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_daily_snapshots","arguments":{"limit":5}}}),
        )
        .await
        .unwrap();
        assert_eq!(snaps["result"]["structuredContent"]["snapshots"].as_array().unwrap().len(), 1);

        // 7. list_tasks should now be empty after atomic snapshot cleanup
        let listed = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"list_tasks","arguments":{}}}),
        )
        .await
        .unwrap();
        assert_eq!(listed["result"]["structuredContent"]["tasks"].as_array().unwrap().len(), 0);

        // 8. manage_pools (create + list + delete)
        let pool_c = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"manage_pools","arguments":{"action":"create","name":"学习","match_tags":["学习"]}}}),
        )
        .await
        .unwrap();
        let pid = pool_c["result"]["structuredContent"]["pool"]["id"].as_str().unwrap().to_string();

        let pool_d = handle_jsonrpc(
            &backend,
            json!({"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"manage_pools","arguments":{"action":"delete","id":pid}}}),
        )
        .await
        .unwrap();
        assert_eq!(pool_d["result"]["isError"], false);
    }
}
