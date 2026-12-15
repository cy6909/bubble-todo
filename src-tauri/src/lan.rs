use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket as StdUdpSocket};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use bubble_todo_core::{
    Assignee, CreateTaskInput, Database, Pool, TaskWithScore, UpdateTaskInput,
};
use chrono::Local;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use socket2::{Domain, Protocol, Socket, Type};
use tauri::{AppHandle, Emitter};
use tokio::net::UdpSocket;
use tower_http::cors::CorsLayer;

use crate::logging::log_line;

const PAIR_HEADER: &str = "x-bubble-pair-code";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredPeer {
    pub node_id: String,
    pub display_name: String,
    pub host: String,
    pub lan_port: u16,
    pub require_code: bool,
    pub allow_write: bool,
    pub version: String,
    pub last_seen_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanStatusInfo {
    pub local_ip: String,
    pub lan_port: u16,
    pub discovery_port: u16,
    pub enabled: bool,
    pub node_id: String,
    pub display_name: String,
    pub pair_code: String,
    pub allow_write: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanPeerHandshake {
    pub app: String,
    pub version: String,
    pub node_id: String,
    pub display_name: String,
    pub lan_port: u16,
    pub enabled: bool,
    pub require_code: bool,
    pub allow_write: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerBoardResponse {
    pub node_id: String,
    pub display_name: String,
    pub allow_write: bool,
    pub version: String,
    pub pools: Vec<Pool>,
    pub tasks: Vec<TaskWithScore>,
    pub assignees: Vec<Assignee>,
}

#[derive(Debug, Serialize, Deserialize)]
struct UdpPacket {
    #[serde(rename = "type")]
    kind: String, // "beacon" | "discover"
    app: String,
    version: String,
    node_id: String,
    display_name: String,
    lan_port: u16,
    require_code: bool,
    allow_write: bool,
}

#[derive(Clone)]
pub struct LanRuntime {
    pub db: Arc<Database>,
    pub app: AppHandle,
    pub lan_port: u16,
    pub discovery_port: u16,
    pub discovered: Arc<Mutex<HashMap<String, DiscoveredPeer>>>,
    pub http: Client,
}

impl LanRuntime {
    pub fn new(db: Arc<Database>, app: AppHandle, lan_port: u16, discovery_port: u16) -> Self {
        let http = Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_millis(1200))
            .timeout(Duration::from_millis(3000))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            db,
            app,
            lan_port,
            discovery_port,
            discovered: Arc::new(Mutex::new(HashMap::new())),
            http,
        }
    }

    pub fn get_status(&self) -> LanStatusInfo {
        let lan = self.db.get_settings().map(|s| s.lan).unwrap_or_default();
        LanStatusInfo {
            local_ip: detect_local_ipv4(),
            lan_port: self.lan_port,
            discovery_port: self.discovery_port,
            enabled: lan.enabled,
            node_id: lan.node_id,
            display_name: lan.display_name,
            pair_code: lan.pair_code,
            allow_write: lan.allow_write,
        }
    }

    /// Broadcast a lightweight discovery probe so LAN teammates respond within ~200ms,
    /// and return currently active peers (pruning stale ones unseen for > 25s).
    pub fn list_and_probe_peers(&self) -> Vec<DiscoveredPeer> {
        self.send_udp_probe();
        let now_ms = Local::now().timestamp_millis();
        let my_node_id = self
            .db
            .get_settings()
            .map(|s| s.lan.node_id)
            .unwrap_or_default();
        let Ok(mut map) = self.discovered.lock() else {
            return Vec::new();
        };
        map.retain(|k, p| k != &my_node_id && now_ms - p.last_seen_ms <= 25_000);
        let mut out: Vec<DiscoveredPeer> = map.values().cloned().collect();
        out.sort_by(|a, b| a.display_name.cmp(&b.display_name).then(a.host.cmp(&b.host)));
        out
    }

    fn send_udp_probe(&self) {
        let lan = self.db.get_settings().map(|s| s.lan).unwrap_or_default();
        let pkt = UdpPacket {
            kind: "discover".to_string(),
            app: "bubble-todo".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            node_id: lan.node_id,
            display_name: lan.display_name,
            lan_port: self.lan_port,
            require_code: !lan.pair_code.is_empty(),
            allow_write: lan.allow_write,
        };
        let Ok(bytes) = serde_json::to_vec(&pkt) else {
            return;
        };
        if let Ok(sock) = StdUdpSocket::bind("0.0.0.0:0") {
            let _ = sock.set_broadcast(true);
            let target = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), self.discovery_port);
            let _ = sock.send_to(&bytes, target);
            // Also send to loopback so two local test instances discover each other cleanly
            let local_target = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), self.discovery_port);
            let _ = sock.send_to(&bytes, local_target);
        }
    }

    pub async fn probe_peer(&self, host: &str, port: u16) -> Result<LanPeerHandshake, String> {
        let url = format!("http://{}:{}/api/lan/info", normalize_host(host), port);
        let resp = self
            .http
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("无法连接到 {}:{}（请确认对方已启动且防火墙放行）: {}", host, port, e))?;
        if !resp.status().is_success() {
            return Err(format!("对方服务返回状态码 {}", resp.status()));
        }
        resp.json::<LanPeerHandshake>()
            .await
            .map_err(|e| format!("解析对方节点信息失败: {}", e))
    }

    pub async fn fetch_peer_board(
        &self,
        host: &str,
        port: u16,
        pair_code: &str,
    ) -> Result<PeerBoardResponse, String> {
        let url = format!("http://{}:{}/api/lan/board", normalize_host(host), port);
        let mut req = self.http.get(&url);
        if !pair_code.trim().is_empty() {
            req = req.header(PAIR_HEADER, pair_code.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("无法连接同事 {}:{} — {}", host, port, e))?;
        parse_peer_response(resp).await
    }

    pub async fn create_peer_task(
        &self,
        host: &str,
        port: u16,
        pair_code: &str,
        input: &CreateTaskInput,
    ) -> Result<TaskWithScore, String> {
        let url = format!("http://{}:{}/api/lan/tasks", normalize_host(host), port);
        let mut req = self.http.post(&url).json(input);
        if !pair_code.trim().is_empty() {
            req = req.header(PAIR_HEADER, pair_code.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("向同事创建任务失败: {}", e))?;
        parse_peer_response(resp).await
    }

    pub async fn update_peer_task(
        &self,
        host: &str,
        port: u16,
        pair_code: &str,
        input: &UpdateTaskInput,
    ) -> Result<TaskWithScore, String> {
        let url = format!(
            "http://{}:{}/api/lan/tasks/{}",
            normalize_host(host),
            port,
            input.id
        );
        let mut req = self.http.patch(&url).json(input);
        if !pair_code.trim().is_empty() {
            req = req.header(PAIR_HEADER, pair_code.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("更新同事任务失败: {}", e))?;
        parse_peer_response(resp).await
    }

    pub async fn complete_peer_task(
        &self,
        host: &str,
        port: u16,
        pair_code: &str,
        task_id: &str,
        completed: bool,
    ) -> Result<TaskWithScore, String> {
        let url = format!(
            "http://{}:{}/api/lan/tasks/{}/complete",
            normalize_host(host),
            port,
            task_id
        );
        let mut req = self.http.post(&url).json(&json!({ "completed": completed }));
        if !pair_code.trim().is_empty() {
            req = req.header(PAIR_HEADER, pair_code.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("切换同事任务完成状态失败: {}", e))?;
        parse_peer_response(resp).await
    }

    pub async fn delete_peer_task(
        &self,
        host: &str,
        port: u16,
        pair_code: &str,
        task_id: &str,
    ) -> Result<(), String> {
        let url = format!(
            "http://{}:{}/api/lan/tasks/{}",
            normalize_host(host),
            port,
            task_id
        );
        let mut req = self.http.delete(&url);
        if !pair_code.trim().is_empty() {
            req = req.header(PAIR_HEADER, pair_code.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("删除同事任务失败: {}", e))?;
        let _: Value = parse_peer_response(resp).await?;
        Ok(())
    }
}

fn normalize_host(raw: &str) -> String {
    raw.trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/')
        .to_string()
}

async fn parse_peer_response<T: serde::de::DeserializeOwned>(
    resp: reqwest::Response,
) -> Result<T, String> {
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(msg) = v.get("error").and_then(|e| e.as_str()) {
                return Err(msg.to_string());
            }
        }
        return Err(format!("对方服务返回错误 ({}): {}", status.as_u16(), text));
    }
    serde_json::from_str::<T>(&text).map_err(|e| format!("解析同事返回数据失败: {}", e))
}

/// Detect primary local LAN IPv4 without sending any packets (works on offline LAN too).
pub fn detect_local_ipv4() -> String {
    for probe in ["192.168.1.1:80", "10.0.0.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = StdUdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    if let IpAddr::V4(ip) = addr.ip() {
                        if !ip.is_loopback() && !ip.is_unspecified() {
                            return ip.to_string();
                        }
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

// ==================== DEDICATED LAN HTTP SERVER (0.0.0.0:{lan_port}) ====================

fn check_lan_access(
    rt: &LanRuntime,
    headers: &HeaderMap,
    need_write: bool,
) -> Result<bubble_todo_core::LanSettings, (StatusCode, Json<Value>)> {
    let lan = rt
        .db
        .get_settings()
        .map(|s| s.lan)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e.to_string() }))))?;

    if !lan.enabled {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "对方尚未开启局域网共享" })),
        ));
    }
    if !lan.pair_code.is_empty() {
        let supplied = headers
            .get(PAIR_HEADER)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim())
            .unwrap_or("");
        if supplied != lan.pair_code {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "局域网配对码不正确，请向对方确认 6 位配对码" })),
            ));
        }
    }
    if need_write && !lan.allow_write {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "对方当前设为「仅允许查看（只读）」，暂不支持远程修改" })),
        ));
    }
    Ok(lan)
}

async fn lan_info(State(rt): State<LanRuntime>) -> impl IntoResponse {
    let lan = rt.db.get_settings().map(|s| s.lan).unwrap_or_default();
    Json(LanPeerHandshake {
        app: "bubble-todo".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        node_id: lan.node_id,
        display_name: lan.display_name,
        lan_port: rt.lan_port,
        enabled: lan.enabled,
        require_code: !lan.pair_code.is_empty(),
        allow_write: lan.allow_write,
    })
}

async fn lan_board(State(rt): State<LanRuntime>, headers: HeaderMap) -> impl IntoResponse {
    let lan = match check_lan_access(&rt, &headers, false) {
        Ok(l) => l,
        Err(resp) => return resp.into_response(),
    };
    match rt.db.get_board_state(Local::now()) {
        Ok(board) => (
            StatusCode::OK,
            Json(json!(PeerBoardResponse {
                node_id: lan.node_id,
                display_name: lan.display_name,
                allow_write: lan.allow_write,
                version: env!("CARGO_PKG_VERSION").to_string(),
                pools: board.pools,
                tasks: board.tasks,
                assignees: board.assignees,
            })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn lan_create_task(
    State(rt): State<LanRuntime>,
    headers: HeaderMap,
    Json(input): Json<CreateTaskInput>,
) -> impl IntoResponse {
    if let Err(resp) = check_lan_access(&rt, &headers, true) {
        return resp.into_response();
    }
    match rt.db.create_task(input, Local::now()) {
        Ok(task) => {
            let _ = rt
                .app
                .emit("board-updated", json!({ "reason": "lan_peer_create_task" }));
            (StatusCode::CREATED, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn lan_update_task(
    State(rt): State<LanRuntime>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(mut input): Json<UpdateTaskInput>,
) -> impl IntoResponse {
    if let Err(resp) = check_lan_access(&rt, &headers, true) {
        return resp.into_response();
    }
    input.id = id;
    match rt.db.update_task(input, Local::now()) {
        Ok(task) => {
            let _ = rt
                .app
                .emit("board-updated", json!({ "reason": "lan_peer_update_task" }));
            (StatusCode::OK, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

#[derive(Deserialize)]
struct LanCompleteBody {
    #[serde(default = "default_true")]
    completed: bool,
}
fn default_true() -> bool {
    true
}

async fn lan_complete_task(
    State(rt): State<LanRuntime>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<LanCompleteBody>,
) -> impl IntoResponse {
    if let Err(resp) = check_lan_access(&rt, &headers, true) {
        return resp.into_response();
    }
    match rt.db.complete_task(&id, body.completed, Local::now()) {
        Ok(task) => {
            let _ = rt
                .app
                .emit("board-updated", json!({ "reason": "lan_peer_complete_task" }));
            (StatusCode::OK, Json(json!(task))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

async fn lan_delete_task(
    State(rt): State<LanRuntime>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Err(resp) = check_lan_access(&rt, &headers, true) {
        return resp.into_response();
    }
    match rt.db.delete_task(&id) {
        Ok(()) => {
            let _ = rt
                .app
                .emit("board-updated", json!({ "reason": "lan_peer_delete_task" }));
            (StatusCode::OK, Json(json!({ "deleted_id": id }))).into_response()
        }
        Err(e) => (StatusCode::NOT_FOUND, Json(json!({ "error": e.to_string() }))).into_response(),
    }
}

pub async fn start_lan_http_server(rt: LanRuntime) {
    let addr = format!("0.0.0.0:{}", rt.lan_port);
    let router = Router::new()
        .route("/api/lan/info", get(lan_info))
        .route("/api/lan/board", get(lan_board))
        .route("/api/lan/tasks", post(lan_create_task))
        .route("/api/lan/tasks/:id", patch(lan_update_task).delete(lan_delete_task))
        .route("/api/lan/tasks/:id/complete", post(lan_complete_task))
        .layer(CorsLayer::permissive())
        .with_state(rt);

    match tokio::net::TcpListener::bind(&addr).await {
        Ok(listener) => {
            log_line("INFO", &format!("LAN peer sync HTTP server listening on http://{}", addr));
            if let Err(e) = axum::serve(listener, router).await {
                log_line("WARN", &format!("LAN HTTP server stopped: {}", e));
            }
        }
        Err(e) => {
            log_line(
                "WARN",
                &format!("Could not bind LAN HTTP server on {}: {}", addr, e),
            );
        }
    }
}

// ==================== UDP LAN DISCOVERY SERVICE ====================

fn bind_reusable_udp(port: u16) -> std::io::Result<UdpSocket> {
    let sock = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    sock.set_reuse_address(true)?;
    sock.set_broadcast(true)?;
    sock.set_nonblocking(true)?;
    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), port);
    sock.bind(&addr.into())?;
    let std_sock: StdUdpSocket = sock.into();
    UdpSocket::from_std(std_sock)
}

pub async fn start_lan_udp_discovery(rt: LanRuntime) {
    let sock = match bind_reusable_udp(rt.discovery_port) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            log_line(
                "WARN",
                &format!(
                    "UDP LAN discovery socket bind failed on port {} (manual IP connect still works): {}",
                    rt.discovery_port, e
                ),
            );
            return;
        }
    };

    log_line(
        "INFO",
        &format!("UDP LAN discovery listening on 0.0.0.0:{}", rt.discovery_port),
    );

    // Periodic lightweight beacon task (every 5s only when lan.enabled == true)
    let rt_beacon = rt.clone();
    let sock_beacon = Arc::clone(&sock);
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            let Ok(settings) = rt_beacon.db.get_settings() else {
                continue;
            };
            if !settings.lan.enabled {
                continue;
            }
            let pkt = UdpPacket {
                kind: "beacon".to_string(),
                app: "bubble-todo".to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                node_id: settings.lan.node_id,
                display_name: settings.lan.display_name,
                lan_port: rt_beacon.lan_port,
                require_code: !settings.lan.pair_code.is_empty(),
                allow_write: settings.lan.allow_write,
            };
            if let Ok(bytes) = serde_json::to_vec(&pkt) {
                let target = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), rt_beacon.discovery_port);
                let _ = sock_beacon.send_to(&bytes, target).await;
            }
        }
    });

    // Receiver loop
    let mut buf = [0u8; 2048];
    loop {
        let Ok((len, src)) = sock.recv_from(&mut buf).await else {
            tokio::time::sleep(Duration::from_millis(200)).await;
            continue;
        };
        let Ok(pkt) = serde_json::from_slice::<UdpPacket>(&buf[..len]) else {
            continue;
        };
        if pkt.app != "bubble-todo" || pkt.node_id.is_empty() {
            continue;
        }
        let Ok(my_lan) = rt.db.get_settings().map(|s| s.lan) else {
            continue;
        };
        if pkt.node_id == my_lan.node_id {
            continue;
        }

        // Record peer regardless of whether it was a beacon or discover packet
        let now_ms = Local::now().timestamp_millis();
        if let Ok(mut map) = rt.discovered.lock() {
            map.insert(
                pkt.node_id.clone(),
                DiscoveredPeer {
                    node_id: pkt.node_id.clone(),
                    display_name: pkt.display_name.clone(),
                    host: src.ip().to_string(),
                    lan_port: pkt.lan_port,
                    require_code: pkt.require_code,
                    allow_write: pkt.allow_write,
                    version: pkt.version.clone(),
                    last_seen_ms: now_ms,
                },
            );
            // Bound map size defensively
            if map.len() > 128 {
                map.retain(|_, p| now_ms - p.last_seen_ms <= 25_000);
            }
        }

        // If peer asked to discover, reply immediately with our beacon when sharing is enabled
        if pkt.kind == "discover" && my_lan.enabled {
            let reply = UdpPacket {
                kind: "beacon".to_string(),
                app: "bubble-todo".to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                node_id: my_lan.node_id,
                display_name: my_lan.display_name,
                lan_port: rt.lan_port,
                require_code: !my_lan.pair_code.is_empty(),
                allow_write: my_lan.allow_write,
            };
            if let Ok(bytes) = serde_json::to_vec(&reply) {
                let _ = sock.send_to(&bytes, src).await;
            }
        }
    }
}
