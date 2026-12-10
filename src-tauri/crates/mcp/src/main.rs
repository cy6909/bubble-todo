mod protocol;
mod tools;

use std::sync::Arc;

use axum::{
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use bubble_todo_core::{default_db_path, Database};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tower_http::cors::CorsLayer;
use uuid::Uuid;

use crate::protocol::handle_jsonrpc;
use crate::tools::ToolBackend;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();

    let mut http_addr: Option<String> = None;
    let mut db_path_override: Option<String> = None;
    let mut api_url = std::env::var("BUBBLE_TODO_API_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:17890".to_string());

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--http" => {
                if let Some(addr) = args.get(i + 1) {
                    if !addr.starts_with("--") {
                        http_addr = Some(addr.clone());
                        i += 2;
                        continue;
                    }
                }
                http_addr = Some("127.0.0.1:17891".to_string());
                i += 1;
            }
            "--db" => {
                if let Some(p) = args.get(i + 1) {
                    db_path_override = Some(p.clone());
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "--api-url" => {
                if let Some(u) = args.get(i + 1) {
                    api_url = u.clone();
                    i += 2;
                    continue;
                }
                i += 1;
            }
            "--help" | "-h" => {
                eprintln!(
                    "bubble-todo-mcp {}\n\nUsage:\n  bubble-todo-mcp                         Run MCP over stdio (default)\n  bubble-todo-mcp --http [127.0.0.1:17891] Run MCP over Streamable HTTP (/mcp)\n  --db <path>                             Override SQLite DB path\n  --api-url <url>                         Override desktop live sync URL (default http://127.0.0.1:17890)",
                    env!("CARGO_PKG_VERSION")
                );
                return;
            }
            _ => i += 1,
        }
    }

    let db_path = db_path_override
        .map(std::path::PathBuf::from)
        .unwrap_or_else(default_db_path);
    let db = match Database::open(&db_path) {
        Ok(d) => Arc::new(d),
        Err(e) => {
            eprintln!("Failed to open SQLite database at {:?}: {}", db_path, e);
            std::process::exit(1);
        }
    };

    let backend = Arc::new(ToolBackend::new(db, api_url));

    if let Some(addr) = http_addr {
        run_streamable_http(backend, &addr).await;
    } else {
        run_stdio(backend).await;
    }
}

async fn run_stdio(backend: Arc<ToolBackend>) {
    let stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let mut lines = BufReader::new(stdin).lines();

    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed: Result<Value, _> = serde_json::from_str(trimmed);
        let response = match parsed {
            Ok(Value::Array(batch)) => {
                let mut outs = Vec::new();
                for item in batch {
                    if let Some(r) = handle_jsonrpc(&backend, item).await {
                        outs.push(r);
                    }
                }
                if outs.is_empty() {
                    None
                } else {
                    Some(Value::Array(outs))
                }
            }
            Ok(single) => handle_jsonrpc(&backend, single).await,
            Err(e) => Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": {
                    "code": -32700,
                    "message": format!("Parse error: {}", e)
                }
            })),
        };

        if let Some(resp) = response {
            if let Ok(mut encoded) = serde_json::to_string(&resp) {
                encoded.push('\n');
                if stdout.write_all(encoded.as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdout.flush().await;
            }
        }
    }
}

async fn run_streamable_http(backend: Arc<ToolBackend>, addr: &str) {
    let app = Router::new()
        .route("/health", get(health_handler))
        .route(
            "/mcp",
            post(mcp_post_handler)
                .get(mcp_get_handler)
                .delete(mcp_delete_handler),
        )
        .layer(CorsLayer::permissive())
        .with_state(backend);

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Failed to bind Streamable HTTP MCP server on {}: {}", addr, e);
            std::process::exit(1);
        }
    };
    eprintln!(
        "bubble-todo-mcp Streamable HTTP listening on http://{}/mcp",
        addr
    );
    if let Err(e) = axum::serve(listener, app).await {
        eprintln!("HTTP server error: {}", e);
        std::process::exit(1);
    }
}

async fn health_handler() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "server": "bubble-todo-mcp",
        "transport": "streamable-http",
        "version": env!("CARGO_PKG_VERSION")
    }))
}

async fn mcp_get_handler() -> impl IntoResponse {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        Json(json!({
            "error": "Use POST /mcp for MCP JSON-RPC requests"
        })),
    )
}

async fn mcp_delete_handler() -> impl IntoResponse {
    (StatusCode::OK, Json(json!({ "closed": true })))
}

async fn mcp_post_handler(
    State(backend): State<Arc<ToolBackend>>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> impl IntoResponse {
    let session_id = headers
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let mut resp_headers = HeaderMap::new();
    if let Ok(val) = HeaderValue::from_str(&session_id) {
        resp_headers.insert("mcp-session-id", val);
    }

    let response = match payload {
        Value::Array(batch) => {
            let mut outs = Vec::new();
            for item in batch {
                if let Some(r) = handle_jsonrpc(&backend, item).await {
                    outs.push(r);
                }
            }
            if outs.is_empty() {
                None
            } else {
                Some(Value::Array(outs))
            }
        }
        single => handle_jsonrpc(&backend, single).await,
    };

    match response {
        Some(body) => (StatusCode::OK, resp_headers, Json(body)).into_response(),
        None => (StatusCode::ACCEPTED, resp_headers).into_response(),
    }
}
