use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use bubble_todo_core::{
    CreateAssigneeInput, CreatePoolInput, CreateTaskInput, Database, TaskFilter, UpdatePoolInput,
    UpdateSettingsInput, UpdateTaskInput,
};
use chrono::Local;
use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Emitter};
use tower_http::cors::CorsLayer;

use crate::lan::LanRuntime;

#[derive(Clone)]
struct HttpState {
    db: Arc<Database>,
    app: AppHandle,
    lan: LanRuntime,
}

impl HttpState {
    fn notify_ui(&self, reason: &str) {
        let _ = self
            .app
            .emit("board-updated", json!({ "reason": reason, "source": "http_api" }));
    }
}

pub async fn start_local_http_server(
    db: Arc<Database>,
    app: AppHandle,
    lan: LanRuntime,
    port: u16,
) {
    let state = HttpState { db, app, lan };
    let router = Router::new()
        .route("/api/health", get(health))
        .route("/api/window/wake", post(wake_window))
        .route("/api/windows/colleagues", get(colleagues_window_status).post(open_colleagues_window_http).delete(close_colleagues_window_http))
        .route("/api/board", get(get_board))
        .route("/api/tasks", get(list_tasks).post(create_task))
        .route(
            "/api/tasks/:id",
            patch(update_task).delete(delete_task),
        )
        .route("/api/tasks/:id/complete", post(complete_task))
        .route("/api/pools", get(list_pools).post(create_pool))
        .route("/api/pools/:id", patch(update_pool).delete(delete_pool))
        .route("/api/assignees", get(list_assignees).post(create_assignee))
        .route("/api/assignees/:id", axum::routing::delete(delete_assignee))
        .route("/api/settings", patch(update_settings))
        .route("/api/summary/daily", get(daily_summary))
        .route("/api/alerts/deadlines", get(deadline_alerts))
        .route("/api/snapshots", get(list_snapshots))
        .route("/api/snapshots/trigger", post(trigger_snapshot))
        .route("/api/lan-client/status", get(lan_client_status))
        .route("/api/lan-client/discover", get(lan_client_discover))
        .route("/api/lan-client/probe", post(lan_client_probe))
        .route("/api/lan-client/board", post(lan_client_board))
        .route("/api/lan-client/tasks/create", post(lan_client_create_task))
        .route("/api/lan-client/tasks/update", post(lan_client_update_task))
        .route("/api/lan-client/tasks/complete", post(lan_client_complete_task))
        .route("/api/lan-client/tasks/delete", post(lan_client_delete_task))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let addr = format!("127.0.0.1:{}", port);
    match tokio::net::TcpListener::bind(&addr).await {
        Ok(listener) => {
            tracing::info!("Local sync HTTP API listening on http://{}", addr);
            if let Err(e) = axum::serve(listener, router).await {
                tracing::error!("Local sync HTTP API error: {}", e);
            }
        }
        Err(e) => {
            tracing::warn!("Could not bind local sync HTTP API on {}: {}", addr, e);
        }
    }
}

async fn health(State(st): State<HttpState>) -> impl IntoResponse {
    let mode = st.db.journal_mode().unwrap_or_else(|_| "unknown".into());
    Json(json!({
        "status": "ok",
        "app": "bubble-todo",
        "version": env!("CARGO_PKG_VERSION"),
        "journal_mode": mode,
        "db_path": st.db.path.to_string_lossy()
    }))
}

async fn wake_window(State(st): State<HttpState>) -> impl IntoResponse {
    crate::wake_and_focus(&st.app);
    Json(json!({ "woken": true }))
}

async fn colleagues_window_status(State(st): State<HttpState>) -> impl IntoResponse {
    Json(json!({ "open": crate::is_colleagues_window_open(&st.app) }))
}

#[derive(Deserialize, Default)]
struct OpenColleaguesBody {
    initial_tab: Option<String>,
}

async fn open_colleagues_window_http(
    State(st): State<HttpState>,
    body: Option<Json<OpenColleaguesBody>>,
) -> impl IntoResponse {
    let tab = body.and_then(|b| b.0.initial_tab);
    match crate::open_or_focus_colleagues_window(&st.app, &st.db, tab.as_deref()) {
        Ok(()) => (StatusCode::OK, Json(json!({ "open": true }))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

async fn close_colleagues_window_http(State(st): State<HttpState>) -> impl IntoResponse {
    crate::close_colleagues_window(&st.app, &st.db);
    Json(json!({ "open": false }))
}

async fn get_board(State(st): State<HttpState>) -> impl IntoResponse {
    match st.db.get_board_state(Local::now()) {
        Ok(b) => (StatusCode::OK, Json(json!(b))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn list_tasks(
    State(st): State<HttpState>,
    Query(filter): Query<TaskFilter>,
) -> impl IntoResponse {
    match st.db.list_tasks(&filter, Local::now()) {
        Ok(tasks) => (StatusCode::OK, Json(json!(tasks))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn create_task(
    State(st): State<HttpState>,
    Json(input): Json<CreateTaskInput>,
) -> impl IntoResponse {
    match st.db.create_task(input, Local::now()) {
        Ok(task) => {
            st.notify_ui("mcp_create_task");
            (StatusCode::CREATED, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn update_task(
    State(st): State<HttpState>,
    Path(id): Path<String>,
    Json(mut input): Json<UpdateTaskInput>,
) -> impl IntoResponse {
    input.id = id;
    match st.db.update_task(input, Local::now()) {
        Ok(task) => {
            st.notify_ui("mcp_update_task");
            (StatusCode::OK, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize)]
struct CompleteBody {
    #[serde(default = "default_true")]
    completed: bool,
}
fn default_true() -> bool {
    true
}

async fn complete_task(
    State(st): State<HttpState>,
    Path(id): Path<String>,
    Json(body): Json<CompleteBody>,
) -> impl IntoResponse {
    match st.db.complete_task(&id, body.completed, Local::now()) {
        Ok(task) => {
            st.notify_ui("mcp_complete_task");
            (StatusCode::OK, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn delete_task(State(st): State<HttpState>, Path(id): Path<String>) -> impl IntoResponse {
    match st.db.delete_task(&id) {
        Ok(()) => {
            st.notify_ui("mcp_delete_task");
            (StatusCode::OK, Json(json!({ "deleted_id": id }))).into_response()
        }
        Err(e) => (StatusCode::NOT_FOUND, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn list_pools(State(st): State<HttpState>) -> impl IntoResponse {
    match st.db.list_pools() {
        Ok(pools) => (StatusCode::OK, Json(json!(pools))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn create_pool(
    State(st): State<HttpState>,
    Json(input): Json<CreatePoolInput>,
) -> impl IntoResponse {
    match st.db.create_pool(input) {
        Ok(pool) => {
            st.notify_ui("mcp_create_pool");
            (StatusCode::CREATED, Json(json!(pool))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn update_pool(
    State(st): State<HttpState>,
    Path(id): Path<String>,
    Json(mut input): Json<UpdatePoolInput>,
) -> impl IntoResponse {
    input.id = id;
    match st.db.update_pool(input) {
        Ok(pool) => {
            st.notify_ui("mcp_update_pool");
            (StatusCode::OK, Json(json!(pool))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn delete_pool(State(st): State<HttpState>, Path(id): Path<String>) -> impl IntoResponse {
    match st.db.delete_pool(&id) {
        Ok(()) => {
            st.notify_ui("mcp_delete_pool");
            (StatusCode::OK, Json(json!({ "deleted_id": id }))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn list_assignees(State(st): State<HttpState>) -> impl IntoResponse {
    match st.db.list_assignees() {
        Ok(list) => (StatusCode::OK, Json(json!(list))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn create_assignee(
    State(st): State<HttpState>,
    Json(input): Json<CreateAssigneeInput>,
) -> impl IntoResponse {
    match st.db.create_assignee(input) {
        Ok(a) => {
            st.notify_ui("http_create_assignee");
            (StatusCode::CREATED, Json(json!(a))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn delete_assignee(State(st): State<HttpState>, Path(id): Path<String>) -> impl IntoResponse {
    match st.db.delete_assignee(&id) {
        Ok(()) => {
            st.notify_ui("http_delete_assignee");
            (StatusCode::OK, Json(json!({ "deleted_id": id }))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize)]
struct PeerTarget {
    host: String,
    port: u16,
    #[serde(default)]
    pair_code: String,
}

#[derive(Deserialize)]
struct PeerCreateTaskReq {
    host: String,
    port: u16,
    #[serde(default)]
    pair_code: String,
    input: CreateTaskInput,
}

#[derive(Deserialize)]
struct PeerUpdateTaskReq {
    host: String,
    port: u16,
    #[serde(default)]
    pair_code: String,
    input: UpdateTaskInput,
}

#[derive(Deserialize)]
struct PeerCompleteTaskReq {
    host: String,
    port: u16,
    #[serde(default)]
    pair_code: String,
    task_id: String,
    completed: bool,
}

#[derive(Deserialize)]
struct PeerDeleteTaskReq {
    host: String,
    port: u16,
    #[serde(default)]
    pair_code: String,
    task_id: String,
}

async fn lan_client_status(State(st): State<HttpState>) -> impl IntoResponse {
    Json(st.lan.get_status())
}

async fn lan_client_discover(State(st): State<HttpState>) -> impl IntoResponse {
    Json(st.lan.list_and_probe_peers())
}

async fn lan_client_probe(
    State(st): State<HttpState>,
    Json(req): Json<PeerTarget>,
) -> impl IntoResponse {
    match st.lan.probe_peer(&req.host, req.port).await {
        Ok(info) => (StatusCode::OK, Json(json!(info))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lan_client_board(
    State(st): State<HttpState>,
    Json(req): Json<PeerTarget>,
) -> impl IntoResponse {
    match st.lan.fetch_peer_board(&req.host, req.port, &req.pair_code).await {
        Ok(b) => (StatusCode::OK, Json(json!(b))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lan_client_create_task(
    State(st): State<HttpState>,
    Json(req): Json<PeerCreateTaskReq>,
) -> impl IntoResponse {
    match st
        .lan
        .create_peer_task(&req.host, req.port, &req.pair_code, &req.input)
        .await
    {
        Ok(t) => (StatusCode::CREATED, Json(json!(t))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lan_client_update_task(
    State(st): State<HttpState>,
    Json(req): Json<PeerUpdateTaskReq>,
) -> impl IntoResponse {
    match st
        .lan
        .update_peer_task(&req.host, req.port, &req.pair_code, &req.input)
        .await
    {
        Ok(t) => (StatusCode::OK, Json(json!(t))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lan_client_complete_task(
    State(st): State<HttpState>,
    Json(req): Json<PeerCompleteTaskReq>,
) -> impl IntoResponse {
    match st
        .lan
        .complete_peer_task(&req.host, req.port, &req.pair_code, &req.task_id, req.completed)
        .await
    {
        Ok(t) => (StatusCode::OK, Json(json!(t))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn lan_client_delete_task(
    State(st): State<HttpState>,
    Json(req): Json<PeerDeleteTaskReq>,
) -> impl IntoResponse {
    match st
        .lan
        .delete_peer_task(&req.host, req.port, &req.pair_code, &req.task_id)
        .await
    {
        Ok(()) => (StatusCode::OK, Json(json!({ "deleted_id": req.task_id }))).into_response(),
        Err(e) => (StatusCode::BAD_GATEWAY, Json(json!({ "error": e }))).into_response(),
    }
}

async fn update_settings(
    State(st): State<HttpState>,
    Json(input): Json<UpdateSettingsInput>,
) -> impl IntoResponse {
    if let Some(target_auto_start) = input.auto_start {
        if let Err(e) = crate::autostart::set_autostart_enabled(target_auto_start) {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response();
        }
    }
    match st.db.update_settings(input) {
        Ok(settings) => {
            crate::sync_tray_menu(&st.app, &settings);
            st.notify_ui("http_update_settings");
            (StatusCode::OK, Json(json!(settings))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn daily_summary(State(st): State<HttpState>) -> impl IntoResponse {
    match st.db.get_daily_summary_context(Local::now()) {
        Ok(ctx) => (StatusCode::OK, Json(json!(ctx))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize)]
struct AlertQuery {
    within_hours: Option<f64>,
}

async fn deadline_alerts(
    State(st): State<HttpState>,
    Query(q): Query<AlertQuery>,
) -> impl IntoResponse {
    match st
        .db
        .get_deadline_alerts(Local::now(), q.within_hours.unwrap_or(24.0))
    {
        Ok(res) => (StatusCode::OK, Json(json!(res))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize)]
struct SnapshotListQuery {
    start_date: Option<String>,
    end_date: Option<String>,
    limit: Option<usize>,
}

async fn list_snapshots(
    State(st): State<HttpState>,
    Query(q): Query<SnapshotListQuery>,
) -> impl IntoResponse {
    match st
        .db
        .list_snapshots(q.start_date.as_deref(), q.end_date.as_deref(), q.limit.unwrap_or(14))
    {
        Ok(snaps) => (StatusCode::OK, Json(json!(snaps))).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize, Default)]
struct TriggerSnapshotBody {
    snapshot_date: Option<String>,
    clean_done: Option<bool>,
    force_overwrite: Option<bool>,
    ai_summary: Option<String>,
}

async fn trigger_snapshot(
    State(st): State<HttpState>,
    Json(body): Json<TriggerSnapshotBody>,
) -> impl IntoResponse {
    let now = Local::now();
    let settings = match st.db.get_settings() {
        Ok(s) => s,
        Err(e) => {
            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response();
        }
    };
    let date = body
        .snapshot_date
        .unwrap_or_else(|| now.format("%Y-%m-%d").to_string());
    let clean = body.clean_done.unwrap_or(settings.auto_clean_done);
    let force = body.force_overwrite.unwrap_or(true);

    match st
        .db
        .take_snapshot(&date, clean, settings.keep_recent_done_hours, force, now)
    {
        Ok(mut res) => {
            if let Some(summary) = body.ai_summary {
                if !summary.trim().is_empty() {
                    let _ = st.db.update_snapshot_ai_summary(&date, summary.trim());
                    res.snapshot.ai_summary = summary.trim().to_string();
                }
            }
            st.notify_ui("mcp_snapshot_triggered");
            (StatusCode::OK, Json(json!(res))).into_response()
        }
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}
