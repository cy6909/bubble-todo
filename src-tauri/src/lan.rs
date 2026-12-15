use std::collections::{HashMap, HashSet};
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
pub struct LanIpCandidate {
    pub ip: String,
    pub adapter: String,
    pub broadcast: String,
    pub kind: String, // "lan" | "vpn" | "other"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanStatusInfo {
    pub local_ip: String,
    pub local_adapter: String,
    pub candidate_ips: Vec<LanIpCandidate>,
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
    #[serde(default)]
    advertised_host: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RawAdapterCandidate {
    ip: Ipv4Addr,
    prefix_len: u8,
    adapter: String,
    description: String,
    if_type: u32,
    is_up: bool,
    has_gateway: bool,
    metric: u32,
}

#[derive(Debug, Clone)]
struct RankedLanInterface {
    ip: Ipv4Addr,
    broadcast: Ipv4Addr,
    prefix_len: u8,
    adapter: String,
    kind: &'static str,
    score: i32,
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
        let interfaces = enumerate_ranked_lan_interfaces();
        let primary = interfaces.first();
        let local_ip = primary
            .map(|i| i.ip.to_string())
            .unwrap_or_else(|| detect_local_ipv4());
        let local_adapter = primary
            .map(|i| i.adapter.clone())
            .unwrap_or_else(|| "默认网卡".to_string());
        let candidate_ips = interfaces
            .into_iter()
            .map(|i| LanIpCandidate {
                ip: i.ip.to_string(),
                adapter: i.adapter,
                broadcast: i.broadcast.to_string(),
                kind: i.kind.to_string(),
            })
            .collect();

        LanStatusInfo {
            local_ip,
            local_adapter,
            candidate_ips,
            lan_port: self.lan_port,
            discovery_port: self.discovery_port,
            enabled: lan.enabled,
            node_id: lan.node_id,
            display_name: lan.display_name,
            pair_code: lan.pair_code,
            allow_write: lan.allow_write,
        }
    }

    /// Broadcast per-interface directed UDP discovery probes (bypassing TUN default-route hijacking)
    /// and return currently active discovered peers (pruning stale ones unseen for > 25s).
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
        let interfaces = enumerate_ranked_lan_interfaces();
        let discovery_port = self.discovery_port;
        let rt_clone = self.clone();

        for iface in &interfaces {
            let pkt = UdpPacket {
                kind: "discover".to_string(),
                app: "bubble-todo".to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                node_id: lan.node_id.clone(),
                display_name: lan.display_name.clone(),
                lan_port: self.lan_port,
                require_code: !lan.pair_code.is_empty(),
                allow_write: lan.allow_write,
                advertised_host: iface.ip.to_string(),
            };
            let Ok(bytes) = serde_json::to_vec(&pkt) else {
                continue;
            };
            // Bind directly to each physical/VPN adapter's IPv4 so Windows sends straight out
            // that NIC (bypassing TUN/Mihomo 0.0.0.0/0 & 255.255.255.255 routing overrides!).
            if let Ok(sock) = StdUdpSocket::bind(SocketAddr::new(IpAddr::V4(iface.ip), 0)) {
                let _ = sock.set_broadcast(true);
                let _ = sock.send_to(
                    &bytes,
                    SocketAddr::new(IpAddr::V4(iface.broadcast), discovery_port),
                );
                let _ = sock.send_to(
                    &bytes,
                    SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), discovery_port),
                );

                // Briefly listen for stateful firewall-friendly unicast replies on this ephemeral socket
                let _ = sock.set_read_timeout(Some(Duration::from_millis(320)));
                let rt_inner = rt_clone.clone();
                std::thread::spawn(move || {
                    let mut buf = [0u8; 2048];
                    let deadline = std::time::Instant::now() + Duration::from_millis(450);
                    while std::time::Instant::now() < deadline {
                        match sock.recv_from(&mut buf) {
                            Ok((len, src)) => {
                                if let Ok(reply_pkt) = serde_json::from_slice::<UdpPacket>(&buf[..len]) {
                                    rt_inner.record_discovered_packet(&reply_pkt, src);
                                }
                            }
                            Err(_) => break,
                        }
                    }
                });
            }
        }

        // Loopback probe so two local test instances on the same PC always discover cleanly
        let fallback_host = interfaces
            .first()
            .map(|i| i.ip.to_string())
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let lo_pkt = UdpPacket {
            kind: "discover".to_string(),
            app: "bubble-todo".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            node_id: lan.node_id,
            display_name: lan.display_name,
            lan_port: self.lan_port,
            require_code: !lan.pair_code.is_empty(),
            allow_write: lan.allow_write,
            advertised_host: fallback_host,
        };
        if let Ok(bytes) = serde_json::to_vec(&lo_pkt) {
            if let Ok(sock) = StdUdpSocket::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0)) {
                let _ = sock.send_to(
                    &bytes,
                    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), discovery_port),
                );
            }
        }
    }

    fn record_discovered_packet(&self, pkt: &UdpPacket, src: SocketAddr) {
        if pkt.app != "bubble-todo" || pkt.node_id.is_empty() {
            return;
        }
        let Ok(my_lan) = self.db.get_settings().map(|s| s.lan) else {
            return;
        };
        if pkt.node_id == my_lan.node_id {
            return;
        }

        let Some(host) = resolve_peer_host(&pkt.advertised_host, src.ip()) else {
            return;
        };

        let now_ms = Local::now().timestamp_millis();
        if let Ok(mut map) = self.discovered.lock() {
            map.insert(
                pkt.node_id.clone(),
                DiscoveredPeer {
                    node_id: pkt.node_id.clone(),
                    display_name: pkt.display_name.clone(),
                    host,
                    lan_port: pkt.lan_port,
                    require_code: pkt.require_code,
                    allow_write: pkt.allow_write,
                    version: pkt.version.clone(),
                    last_seen_ms: now_ms,
                },
            );
            if map.len() > 128 {
                map.retain(|_, p| now_ms - p.last_seen_ms <= 25_000);
            }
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

// ==================== TUN-RESILIENT ADAPTER & IP DETECTION ====================

fn is_fake_ip_or_tun_range(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    // 198.18.0.0/15 (RFC 2544) — used universally by Clash / Mihomo / v2rayN / Surge Fake-IP TUN!
    a == 198 && (b == 18 || b == 19)
}

fn is_unusable_ipv4(ip: Ipv4Addr) -> bool {
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_link_local() // 169.254.0.0/16 disconnected APIPA
        || ip.is_multicast()
        || ip.is_broadcast()
        || is_fake_ip_or_tun_range(ip)
}

fn is_tun_or_proxy_adapter(name: &str, desc: &str, if_type: u32) -> bool {
    // IF_TYPE_TUNNEL (131), IF_TYPE_PPP (23)
    if if_type == 131 || if_type == 23 {
        return true;
    }
    let hay = format!("{} {}", name.to_lowercase(), desc.to_lowercase());
    let signatures = [
        "mihomo",
        "clash",
        "wintun",
        "utun",
        "sing-box",
        "singbox",
        "v2ray",
        "nekoray",
        "nekobox",
        "hiddify",
        "shadowrocket",
        "surge",
        "tun2socks",
        "fakesip",
        "fake-ip",
    ];
    if signatures.iter().any(|sig| hay.contains(sig)) {
        return true;
    }
    // Separate token checks for short words like "tun" / "tap" so we don't falsely exclude e.g. "ethernet"
    hay.split(|c: char| !c.is_alphanumeric())
        .any(|tok| matches!(tok, "tun" | "tap" | "meta"))
}

fn is_host_virtual_switch(name: &str, desc: &str) -> bool {
    let hay = format!("{} {}", name.to_lowercase(), desc.to_lowercase());
    let switches = [
        "vethernet",
        "wsl",
        "hyper-v",
        "docker",
        "vmware",
        "virtualbox",
        "vbox",
        "host-only",
        "npcap",
        "loopback",
        "pseudo",
        "teredo",
        "isatap",
    ];
    switches.iter().any(|s| hay.contains(s))
}

fn is_mesh_vpn_adapter(name: &str, desc: &str, ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    // 100.64.0.0/10 (Tailscale / CGNAT)
    if a == 100 && (64..=127).contains(&b) {
        return true;
    }
    let hay = format!("{} {}", name.to_lowercase(), desc.to_lowercase());
    let vpns = [
        "zerotier",
        "tailscale",
        "wireguard",
        "openvpn",
        "sangfor",
        "easyconnect",
        "anyconnect",
        "cisco",
        "fortinet",
        "globalprotect",
    ];
    vpns.iter().any(|v| hay.contains(v))
}

fn ipv4_directed_broadcast(ip: Ipv4Addr, prefix_len: u8) -> Ipv4Addr {
    let plen = prefix_len.clamp(1, 31) as u32;
    let mask = u32::MAX.checked_shl(32 - plen).unwrap_or(0);
    Ipv4Addr::from(u32::from(ip) | !mask)
}

fn rank_candidates(raw: Vec<RawAdapterCandidate>) -> Vec<RankedLanInterface> {
    let mut ranked = Vec::new();
    let mut seen_ips = HashSet::new();

    for c in raw {
        if !c.is_up || is_unusable_ipv4(c.ip) {
            continue;
        }
        if is_tun_or_proxy_adapter(&c.adapter, &c.description, c.if_type) {
            continue;
        }
        if is_host_virtual_switch(&c.adapter, &c.description) {
            continue;
        }
        if !seen_ips.insert(c.ip) {
            continue;
        }

        let is_vpn = is_mesh_vpn_adapter(&c.adapter, &c.description, c.ip);
        let is_physical_ethernet = c.if_type == 6 && !is_vpn;
        let is_physical_wifi = c.if_type == 71 && !is_vpn;

        let [a, b, _, _] = c.ip.octets();
        let mut score: i32 = 0;

        if is_physical_ethernet {
            score += 320;
        } else if is_physical_wifi {
            score += 300;
        } else if is_vpn {
            score += 60;
        } else {
            score += 120;
        }

        if c.has_gateway {
            score += 40;
        }

        // Standard RFC1918 LAN preference: 192.168.x.x > 172.16-31.x.x > 10.x.x.x
        if a == 192 && b == 168 {
            score += 50;
        } else if a == 172 && (16..=31).contains(&b) {
            score += 35;
        } else if a == 10 {
            score += 25;
        }

        // Slight tie-breaker for lower Windows interface metric among physical NICs
        score -= (c.metric.min(1000) / 50) as i32;

        let kind = if is_physical_ethernet || is_physical_wifi {
            "lan"
        } else if is_vpn {
            "vpn"
        } else {
            "other"
        };

        ranked.push(RankedLanInterface {
            ip: c.ip,
            broadcast: ipv4_directed_broadcast(c.ip, c.prefix_len),
            prefix_len: c.prefix_len,
            adapter: if c.adapter.is_empty() {
                "网络适配器".to_string()
            } else {
                c.adapter
            },
            kind,
            score,
        });
    }

    ranked.sort_by(|a, b| b.score.cmp(&a.score).then(a.ip.cmp(&b.ip)));
    ranked
}

#[cfg(target_os = "windows")]
fn enumerate_raw_windows_adapters() -> Vec<RawAdapterCandidate> {
    use windows_core::PWSTR;
    use windows::Win32::Foundation::ERROR_BUFFER_OVERFLOW;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST,
        GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN};

    unsafe fn pwstr_to_string(ptr: PWSTR) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while *ptr.0.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr.0, len))
    }

    let flags = GAA_FLAG_SKIP_ANYCAST
        | GAA_FLAG_SKIP_MULTICAST
        | GAA_FLAG_SKIP_DNS_SERVER
        | GAA_FLAG_INCLUDE_GATEWAYS;

    let mut buf_len: u32 = 32 * 1024;
    let mut buf: Vec<u8> = vec![0u8; buf_len as usize];

    let mut rc = ERROR_BUFFER_OVERFLOW.0;
    for _ in 0..3 {
        if buf.len() < buf_len as usize {
            buf.resize(buf_len as usize, 0);
        }
        rc = unsafe {
            GetAdaptersAddresses(
                AF_INET.0 as u32,
                flags,
                None,
                Some(buf.as_mut_ptr() as *mut IP_ADAPTER_ADDRESSES_LH),
                &mut buf_len,
            )
        };
        if rc != ERROR_BUFFER_OVERFLOW.0 {
            break;
        }
    }
    if rc != 0 {
        log_line("WARN", &format!("GetAdaptersAddresses failed with error {}", rc));
        return Vec::new();
    }

    let mut out = Vec::new();
    unsafe {
        let mut cur = buf.as_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
        while !cur.is_null() {
            let ad = &*cur;
            let is_up = ad.OperStatus == IfOperStatusUp;
            let adapter = pwstr_to_string(ad.FriendlyName);
            let description = pwstr_to_string(ad.Description);
            let has_gateway = !ad.FirstGatewayAddress.is_null();

            let mut ua = ad.FirstUnicastAddress;
            while !ua.is_null() {
                let addr_item = &*ua;
                let sa = addr_item.Address.lpSockaddr;
                if !sa.is_null() && (*sa).sa_family == AF_INET {
                    let sin = &*(sa as *const SOCKADDR_IN);
                    let ip = Ipv4Addr::from(sin.sin_addr.S_un.S_addr.to_ne_bytes());
                    out.push(RawAdapterCandidate {
                        ip,
                        prefix_len: addr_item.OnLinkPrefixLength,
                        adapter: adapter.clone(),
                        description: description.clone(),
                        if_type: ad.IfType,
                        is_up,
                        has_gateway,
                        metric: ad.Ipv4Metric,
                    });
                }
                ua = addr_item.Next;
            }
            cur = ad.Next;
        }
    }
    out
}

#[cfg(not(target_os = "windows"))]
fn enumerate_raw_windows_adapters() -> Vec<RawAdapterCandidate> {
    Vec::new()
}

fn enumerate_ranked_lan_interfaces() -> Vec<RankedLanInterface> {
    let win_list = enumerate_raw_windows_adapters();
    let ranked = rank_candidates(win_list);
    if !ranked.is_empty() {
        return ranked;
    }

    // Fallback for non-Windows or constrained environments: filter probes to reject 198.18.0.0/15 & 169.254.0.0/16
    let mut fallback = Vec::new();
    for probe in ["192.168.1.1:80", "192.168.0.1:80", "172.16.0.1:80", "10.0.0.1:80", "8.8.8.8:80"] {
        if let Ok(sock) = StdUdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    if let IpAddr::V4(ip) = addr.ip() {
                        if !is_unusable_ipv4(ip) && !fallback.iter().any(|x: &RankedLanInterface| x.ip == ip) {
                            fallback.push(RankedLanInterface {
                                ip,
                                broadcast: ipv4_directed_broadcast(ip, 24),
                                prefix_len: 24,
                                adapter: "本地路由网卡".to_string(),
                                kind: "lan",
                                score: 100,
                            });
                        }
                    }
                }
            }
        }
    }
    fallback
}

/// Detect primary local LAN IPv4 without sending any packets (filters out TUN / Fake-IP / WSL / APIPA).
pub fn detect_local_ipv4() -> String {
    if let Some(best) = enumerate_ranked_lan_interfaces().first() {
        return best.ip.to_string();
    }
    "127.0.0.1".to_string()
}

/// Resolve the best reachable peer HTTP host from a UDP discovery packet:
/// - Rejects TUN fake-IPs (`198.18.0.0/15`), APIPA (`169.254.0.0/16`), and unspecified IPs.
/// - Preserves loopback (`127.0.0.1`) for local multi-instance development & E2E verification.
/// - Prefers validated `advertised_host` if `src_ip` is unusable or TUN-rewritten.
fn resolve_peer_host(advertised_host: &str, src_ip: IpAddr) -> Option<String> {
    let adv_ip = advertised_host
        .trim()
        .parse::<Ipv4Addr>()
        .ok()
        .filter(|ip| !is_unusable_ipv4(*ip));

    match src_ip {
        IpAddr::V4(v4) => {
            if v4.is_loopback() {
                return Some(v4.to_string());
            }
            if is_unusable_ipv4(v4) {
                return adv_ip.map(|ip| ip.to_string());
            }
            // Normal LAN packet: both src_ip and advertised_host are real; prefer advertised_host when same,
            // or src_ip directly if peer advertised a non-matching NIC.
            if let Some(a) = adv_ip {
                Some(a.to_string())
            } else {
                Some(v4.to_string())
            }
        }
        IpAddr::V6(_) => adv_ip.map(|ip| ip.to_string()),
    }
}

fn best_advertised_host_for_peer(peer_ip: IpAddr) -> String {
    let ifaces = enumerate_ranked_lan_interfaces();
    if let IpAddr::V4(p4) = peer_ip {
        if p4.is_loopback() {
            return "127.0.0.1".to_string();
        }
        // Prefer local interface sharing the same subnet prefix as the requester!
        for i in &ifaces {
            let mask = u32::MAX.checked_shl(32 - (i.prefix_len.clamp(1, 32) as u32)).unwrap_or(0);
            if (u32::from(i.ip) & mask) == (u32::from(p4) & mask) {
                return i.ip.to_string();
            }
        }
    }
    ifaces
        .first()
        .map(|i| i.ip.to_string())
        .unwrap_or_else(|| "127.0.0.1".to_string())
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

    // Periodic lightweight beacon task (every 5s only when lan.enabled == true).
    // Sends per-interface from each real NIC IP to its subnet directed broadcast (and limited broadcast),
    // so TUN adapters never swallow or mislabel beacons!
    let rt_beacon = rt.clone();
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
            let interfaces = enumerate_ranked_lan_interfaces();
            for iface in &interfaces {
                let pkt = UdpPacket {
                    kind: "beacon".to_string(),
                    app: "bubble-todo".to_string(),
                    version: env!("CARGO_PKG_VERSION").to_string(),
                    node_id: settings.lan.node_id.clone(),
                    display_name: settings.lan.display_name.clone(),
                    lan_port: rt_beacon.lan_port,
                    require_code: !settings.lan.pair_code.is_empty(),
                    allow_write: settings.lan.allow_write,
                    advertised_host: iface.ip.to_string(),
                };
                if let Ok(bytes) = serde_json::to_vec(&pkt) {
                    if let Ok(send_sock) =
                        StdUdpSocket::bind(SocketAddr::new(IpAddr::V4(iface.ip), 0))
                    {
                        let _ = send_sock.set_broadcast(true);
                        let _ = send_sock.send_to(
                            &bytes,
                            SocketAddr::new(IpAddr::V4(iface.broadcast), rt_beacon.discovery_port),
                        );
                        let _ = send_sock.send_to(
                            &bytes,
                            SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), rt_beacon.discovery_port),
                        );
                    }
                }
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

        rt.record_discovered_packet(&pkt, src);

        // If peer asked to discover, reply immediately with our beacon (matching the peer's subnet IP)
        if pkt.kind == "discover" && my_lan.enabled {
            let reply_host = best_advertised_host_for_peer(src.ip());
            let reply = UdpPacket {
                kind: "beacon".to_string(),
                app: "bubble-todo".to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
                node_id: my_lan.node_id,
                display_name: my_lan.display_name,
                lan_port: rt.lan_port,
                require_code: !my_lan.pair_code.is_empty(),
                allow_write: my_lan.allow_write,
                advertised_host: reply_host,
            };
            if let Ok(bytes) = serde_json::to_vec(&reply) {
                // Reply both to stateful ephemeral src port AND peer's discovery listener port
                let _ = sock.send_to(&bytes, src).await;
                if src.port() != rt.discovery_port {
                    let _ = sock
                        .send_to(&bytes, SocketAddr::new(src.ip(), rt.discovery_port))
                        .await;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tun_and_virtual_adapters_filtered_and_lan_prioritized() {
        let raw = vec![
            RawAdapterCandidate {
                ip: Ipv4Addr::new(198, 18, 0, 1),
                prefix_len: 30,
                adapter: "Mihomo".into(),
                description: "Mihomo Tunnel".into(),
                if_type: 53,
                is_up: true,
                has_gateway: true,
                metric: 0,
            },
            RawAdapterCandidate {
                ip: Ipv4Addr::new(169, 254, 202, 153),
                prefix_len: 16,
                adapter: "WLAN".into(),
                description: "Wi-Fi 6 AX201".into(),
                if_type: 71,
                is_up: false,
                has_gateway: false,
                metric: 25,
            },
            RawAdapterCandidate {
                ip: Ipv4Addr::new(172, 25, 224, 1),
                prefix_len: 20,
                adapter: "vEthernet (WSL (Hyper-V firewall))".into(),
                description: "Hyper-V Virtual Ethernet Adapter".into(),
                if_type: 6,
                is_up: true,
                has_gateway: false,
                metric: 5000,
            },
            RawAdapterCandidate {
                ip: Ipv4Addr::new(10, 89, 2, 123),
                prefix_len: 24,
                adapter: "ZeroTier One [1fd15e43f19852c6]".into(),
                description: "ZeroTier Virtual Port".into(),
                if_type: 6,
                is_up: true,
                has_gateway: false,
                metric: 35,
            },
            RawAdapterCandidate {
                ip: Ipv4Addr::new(192, 168, 102, 12),
                prefix_len: 23,
                adapter: "以太网".into(),
                description: "Intel(R) Ethernet Controller".into(),
                if_type: 6,
                is_up: true,
                has_gateway: true,
                metric: 35,
            },
        ];

        let ranked = rank_candidates(raw);
        assert_eq!(ranked.len(), 2);
        assert_eq!(ranked[0].ip, Ipv4Addr::new(192, 168, 102, 12));
        assert_eq!(ranked[0].broadcast, Ipv4Addr::new(192, 168, 103, 255));
        assert_eq!(ranked[0].kind, "lan");
        assert_eq!(ranked[1].ip, Ipv4Addr::new(10, 89, 2, 123));
        assert_eq!(ranked[1].kind, "vpn");
    }

    #[test]
    fn test_resolve_peer_host_blocks_tun_fake_ip() {
        assert_eq!(
            resolve_peer_host("192.168.102.35", IpAddr::V4(Ipv4Addr::new(198, 18, 0, 1))),
            Some("192.168.102.35".to_string())
        );
        assert_eq!(
            resolve_peer_host("", IpAddr::V4(Ipv4Addr::new(198, 18, 0, 1))),
            None
        );
        assert_eq!(
            resolve_peer_host("192.168.102.12", IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))),
            Some("127.0.0.1".to_string())
        );
    }
}
