mod autostart;
mod commands;
mod http_api;
mod lan;
mod logging;
mod scheduler;
mod window_state;

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use bubble_todo_core::{default_db_path, AppSettings, Database, UpdateSettingsInput};
use tauri::{
    menu::{
        CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, PredefinedMenuItem,
        SubmenuBuilder,
    },
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::commands::AppState;
use crate::logging::log_line;
use crate::window_state::{
    apply_windows_low_memory, persist_window_bounds, restore_colleagues_window_bounds,
    restore_window_bounds, BoundsDebouncer, WindowKind,
};

static LAST_WAKE_MS: AtomicI64 = AtomicI64::new(0);
static EXPLICIT_QUIT: AtomicBool = AtomicBool::new(false);

/// Managed tray check-item handles so tray menu checkmarks stay in sync with in-app Settings.
pub struct TrayMenuState {
    colleagues_open: CheckMenuItem<Wry>,
    always_on_top: CheckMenuItem<Wry>,
    auto_start: CheckMenuItem<Wry>,
    pulse_enabled: CheckMenuItem<Wry>,
    theme_pastel: CheckMenuItem<Wry>,
    theme_dusk: CheckMenuItem<Wry>,
    close_ask: CheckMenuItem<Wry>,
    close_tray: CheckMenuItem<Wry>,
    close_quit: CheckMenuItem<Wry>,
}

pub fn sync_tray_menu(app: &AppHandle, settings: &AppSettings) {
    if let Some(state) = app.try_state::<TrayMenuState>() {
        let _ = state.colleagues_open.set_checked(is_colleagues_window_open(app) || settings.colleagues_window_open);
        let _ = state.always_on_top.set_checked(settings.always_on_top);
        let _ = state.auto_start.set_checked(settings.auto_start);
        let _ = state.pulse_enabled.set_checked(settings.reminder_pulse.enabled);
        let is_pastel = settings.theme_style != "warm-dusk";
        let _ = state.theme_pastel.set_checked(is_pastel);
        let _ = state.theme_dusk.set_checked(!is_pastel);
        let _ = state.close_ask.set_checked(settings.close_action == "ask");
        let _ = state.close_tray.set_checked(settings.close_action == "tray");
        let _ = state.close_quit.set_checked(settings.close_action == "quit");
    }
}

pub fn is_colleagues_window_open(app: &AppHandle) -> bool {
    app.get_webview_window("colleagues").is_some()
}

pub fn open_or_focus_colleagues_window(
    app: &AppHandle,
    db: &Arc<Database>,
    initial_tab: Option<&str>,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("colleagues") {
        apply_windows_low_memory(&win, false);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(tab) = initial_tab {
            let _ = app.emit_to(
                "colleagues",
                "select-colleagues-tab",
                serde_json::json!({ "tab": tab }),
            );
        }
        return Ok(());
    }

    let url_path = match initial_tab {
        Some(tab) if !tab.trim().is_empty() && tab != "colleagues" => {
            format!("index.html?window=colleagues&tab={}", tab.trim())
        }
        _ => "index.html?window=colleagues".to_string(),
    };

    let mut builder = tauri::WebviewWindowBuilder::new(
        app,
        "colleagues",
        tauri::WebviewUrl::App(url_path.into()),
    )
    .title("同事便签 · Bubble Todo")
    .inner_size(560.0, 620.0)
    .min_inner_size(340.0, 360.0)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(db.get_settings().map(|s| s.always_on_top).unwrap_or(true));

    // Windows WebView2 requires identical AdditionalBrowserArguments for all windows sharing
    // the same EBWebView user-data directory; otherwise creation fails with HRESULT 0x8007139F.
    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    let win = builder
        .build()
        .map_err(|e| format!("无法创建独立同事便签窗口：{}", e))?;

    restore_colleagues_window_bounds(app, &win, db);

    let db_win = Arc::clone(db);
    let win_clone = win.clone();
    let handle_win = app.clone();
    let debouncer_opt = app.try_state::<Arc<BoundsDebouncer>>().map(|s| Arc::clone(&s));

    win.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if let Some(ref deb) = debouncer_opt {
                deb.schedule(&win_clone, Arc::clone(&db_win));
            }
        }
        WindowEvent::Focused(focused) => {
            let _ = handle_win.emit_to(
                "colleagues",
                "window-focus-changed",
                serde_json::json!({ "focused": focused }),
            );
        }
        WindowEvent::CloseRequested { .. } => {
            if let Some(ref deb) = debouncer_opt {
                deb.flush_kind(&db_win, WindowKind::Colleagues);
            }
            persist_window_bounds(&win_clone, &db_win);
            if !EXPLICIT_QUIT.load(Ordering::SeqCst) {
                if let Ok(updated) = db_win.update_settings(UpdateSettingsInput {
                    colleagues_window_open: Some(false),
                    ..Default::default()
                }) {
                    sync_tray_menu(&handle_win, &updated);
                    let _ = handle_win.emit(
                        "board-updated",
                        serde_json::json!({ "reason": "colleagues_window_closed" }),
                    );
                }
            }
        }
        WindowEvent::Destroyed => {
            if let Ok(s) = db_win.get_settings() {
                sync_tray_menu(&handle_win, &s);
            }
        }
        _ => {}
    });

    if let Ok(updated) = db.update_settings(UpdateSettingsInput {
        colleagues_window_open: Some(true),
        ..Default::default()
    }) {
        sync_tray_menu(app, &updated);
        let _ = app.emit(
            "board-updated",
            serde_json::json!({ "reason": "colleagues_window_opened" }),
        );
    }
    log_line("INFO", "Opened detached colleagues sticky-note window.");
    Ok(())
}

pub fn close_colleagues_window(app: &AppHandle, db: &Database) {
    if let Some(win) = app.get_webview_window("colleagues") {
        if let Some(deb) = app.try_state::<Arc<BoundsDebouncer>>() {
            deb.flush_kind(db, WindowKind::Colleagues);
        }
        persist_window_bounds(&win, db);
        let _ = win.close();
    }
    if let Ok(updated) = db.update_settings(UpdateSettingsInput {
        colleagues_window_open: Some(false),
        ..Default::default()
    }) {
        sync_tray_menu(app, &updated);
        let _ = app.emit(
            "board-updated",
            serde_json::json!({ "reason": "colleagues_window_closed" }),
        );
    }
}

pub fn perform_clean_exit(app: &AppHandle, db: &Database) {
    log_line("INFO", "Performing clean exit of Bubble Todo.");
    EXPLICIT_QUIT.store(true, Ordering::SeqCst);
    if let Some(debouncer) = app.try_state::<Arc<BoundsDebouncer>>() {
        debouncer.flush_now(db);
    }
    if let Some(win) = app.get_webview_window("main") {
        persist_window_bounds(&win, db);
    }
    if let Some(cwin) = app.get_webview_window("colleagues") {
        persist_window_bounds(&cwin, db);
    }
    let _ = db.wal_checkpoint_passive();
    app.exit(0);
}

pub fn wake_and_focus(app: &AppHandle) {
    let now_ms = chrono::Local::now().timestamp_millis();
    let prev = LAST_WAKE_MS.swap(now_ms, Ordering::SeqCst);
    if now_ms - prev < 180 {
        return;
    }
    if let Some(win) = app.get_webview_window("main") {
        apply_windows_low_memory(&win, false);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit_to("main", "quick-wake", serde_json::json!({ "focus_input": true }));
    }
}

/// Ensure single desktop instance per API port on Windows:
/// - Returns `Ok(Some(handle))` when this process owns the mutex and should continue starting.
/// - Returns `Ok(None)` ONLY when another live instance already owns the mutex (after waking it).
/// - If `CreateMutexW` itself fails unexpectedly, fails open with a warning log instead of silent exit.
#[cfg(target_os = "windows")]
fn acquire_single_instance_or_wake(
    api_port: u16,
) -> Result<Option<windows::Win32::Foundation::HANDLE>, String> {
    use std::io::Write;
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;

    let name: Vec<u16> = format!("Local\\BubbleTodoSingleInstance_{}\0", api_port)
        .encode_utf16()
        .collect();
    unsafe {
        match CreateMutexW(None, false, PCWSTR(name.as_ptr())) {
            Ok(handle) => {
                if GetLastError() == ERROR_ALREADY_EXISTS {
                    let _ = CloseHandle(handle);
                    if let Ok(addr) = format!("127.0.0.1:{}", api_port).parse::<SocketAddr>() {
                        if let Ok(mut stream) =
                            TcpStream::connect_timeout(&addr, Duration::from_millis(400))
                        {
                            let _ = stream.write_all(
                                format!(
                                    "POST /api/window/wake HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                                    api_port
                                )
                                .as_bytes(),
                            );
                        }
                    }
                    return Ok(None);
                }
                Ok(Some(handle))
            }
            Err(e) => Err(format!("CreateMutexW failed: {}", e)),
        }
    }
}

pub fn register_wake_shortcut(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(shortcut, move |_app, _sc, event| {
            if event.state == ShortcutState::Pressed {
                wake_and_focus(&handle);
            }
        })
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let db_path = default_db_path();
    logging::init_file_logging(&db_path);

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "bubble_todo_lib=info,warn".into()),
        )
        .init();

    log_line(
        "INFO",
        &format!(
            "Starting Bubble Todo v{} (pid={}, db={})",
            env!("CARGO_PKG_VERSION"),
            std::process::id(),
            db_path.display()
        ),
    );

    let db = match Database::open(&db_path) {
        Ok(d) => Arc::new(d),
        Err(e) => {
            log_line("ERROR", &format!("Failed to initialize SQLite database: {}", e));
            panic!("Failed to initialize SQLite database: {}", e);
        }
    };

    // Reconcile persisted auto_start setting with real OS Registry state on Windows
    let mut settings = db.get_settings().unwrap_or_default();
    #[cfg(target_os = "windows")]
    {
        let os_autostart = autostart::is_autostart_enabled();
        if settings.auto_start != os_autostart {
            if let Ok(synced) = db.update_settings(UpdateSettingsInput {
                auto_start: Some(os_autostart),
                ..Default::default()
            }) {
                settings = synced;
            }
        }
    }

    let api_port = std::env::var("BUBBLE_TODO_API_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(settings.api_port);

    let lan_port = std::env::var("BUBBLE_TODO_LAN_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(settings.lan.lan_port);

    let discovery_port = std::env::var("BUBBLE_TODO_DISCOVERY_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(settings.lan.discovery_port);

    // Single-instance guard on Windows: reuse existing running window instead of spawning a second one
    #[cfg(target_os = "windows")]
    let _single_instance_guard = match acquire_single_instance_or_wake(api_port) {
        Ok(Some(h)) => Some(h),
        Ok(None) => {
            log_line(
                "INFO",
                &format!(
                    "Existing Bubble Todo instance woken on port {}; exiting duplicate process.",
                    api_port
                ),
            );
            return;
        }
        Err(e) => {
            log_line(
                "WARN",
                &format!("Single-instance guard unavailable ({}); continuing startup.", e),
            );
            None
        }
    };

    let db_for_setup = Arc::clone(&db);
    let db_for_exit = Arc::clone(&db);
    let bounds_debouncer = Arc::new(BoundsDebouncer::new());
    let bounds_for_state = Arc::clone(&bounds_debouncer);
    let bounds_for_exit = Arc::clone(&bounds_debouncer);
    let initial_settings = settings.clone();
    let initial_shortcut = settings.global_shortcut.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState {
            db: Arc::clone(&db),
            api_port,
        })
        .manage(bounds_for_state)
        .invoke_handler(tauri::generate_handler![
            commands::get_board_state,
            commands::list_tasks,
            commands::create_task,
            commands::update_task,
            commands::complete_task,
            commands::delete_task,
            commands::list_pools,
            commands::create_pool,
            commands::update_pool,
            commands::delete_pool,
            commands::list_assignees,
            commands::create_assignee,
            commands::delete_assignee,
            commands::get_lan_status,
            commands::discover_lan_peers,
            commands::probe_lan_peer,
            commands::fetch_lan_peer_board,
            commands::create_lan_peer_task,
            commands::update_lan_peer_task,
            commands::complete_lan_peer_task,
            commands::delete_lan_peer_task,
            commands::get_settings,
            commands::update_settings,
            commands::set_always_on_top,
            commands::hide_to_tray,
            commands::exit_app,
            commands::set_low_memory_mode,
            commands::save_window_bounds,
            commands::open_colleagues_window,
            commands::close_colleagues_window,
            commands::toggle_colleagues_window,
            commands::is_colleagues_window_open,
            commands::get_daily_summary_context,
            commands::get_deadline_alerts,
            commands::list_snapshots,
            commands::trigger_snapshot_now,
            commands::update_snapshot_ai_summary,
            commands::get_runtime_info,
            commands::seed_demo_tasks,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            // 1. Restore saved window bounds & always_on_top
            if let Some(win) = app.get_webview_window("main") {
                restore_window_bounds(&win, &db_for_setup);

                // Debounce bounds on move/resize, forward native OS focus changes, and respect close_action
                let db_win = Arc::clone(&db_for_setup);
                let debouncer_win = Arc::clone(&bounds_debouncer);
                let win_clone = win.clone();
                let handle_win = handle.clone();
                win.on_window_event(move |event| match event {
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        debouncer_win.schedule(&win_clone, Arc::clone(&db_win));
                    }
                    WindowEvent::Focused(focused) => {
                        let _ = handle_win.emit_to(
                            "main",
                            "window-focus-changed",
                            serde_json::json!({ "focused": focused }),
                        );
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        let action = db_win
                            .get_settings()
                            .map(|s| s.close_action)
                            .unwrap_or_else(|_| "ask".to_string());
                        match action.as_str() {
                            "quit" => {
                                perform_clean_exit(&handle_win, &db_win);
                            }
                            "tray" => {
                                debouncer_win.flush_now(&db_win);
                                persist_window_bounds(&win_clone, &db_win);
                                api.prevent_close();
                                let _ = win_clone.hide();
                                apply_windows_low_memory(&win_clone, true);
                                log_line("INFO", "Window close intercepted (close_action=tray); hidden to system tray.");
                            }
                            _ => {
                                // "ask": prevent immediate close, ensure visible & prompt user inside app
                                api.prevent_close();
                                apply_windows_low_memory(&win_clone, false);
                                let _ = win_clone.unminimize();
                                let _ = win_clone.show();
                                let _ = win_clone.set_focus();
                                let _ = handle_win.emit("request-close-dialog", serde_json::json!({}));
                            }
                        }
                    }
                    WindowEvent::Destroyed => {
                        log_line("WARN", "Main window received WindowEvent::Destroyed");
                    }
                    _ => {}
                });
            }

            // 2. Register global hotkey (default Alt+Space)
            if let Err(e) = register_wake_shortcut(&handle, &initial_shortcut) {
                log_line(
                    "WARN",
                    &format!("Failed to register global shortcut '{}': {}", initial_shortcut, e),
                );
            }

            // 3. Rich Native System Tray Menu with quick basic settings + autostart + close action
            let show_item = MenuItemBuilder::with_id("show", "唤出多栏便签 (Alt+Space)").build(app)?;
            let colleagues_item = CheckMenuItemBuilder::with_id("toggle_colleagues", "独立「同事便签」副窗口")
                .checked(initial_settings.colleagues_window_open)
                .build(app)?;
            let ambient_item = MenuItemBuilder::with_id("ambient", "进入静默隐藏态").build(app)?;
            let sep1 = PredefinedMenuItem::separator(app)?;

            let pin_item = CheckMenuItemBuilder::with_id("toggle_pin", "窗口置顶")
                .checked(initial_settings.always_on_top)
                .build(app)?;
            let autostart_item = CheckMenuItemBuilder::with_id("toggle_autostart", "开机自启动")
                .checked(initial_settings.auto_start)
                .build(app)?;
            let pulse_item = CheckMenuItemBuilder::with_id("toggle_pulse", "倒计时微光提醒")
                .checked(initial_settings.reminder_pulse.enabled)
                .build(app)?;

            let is_pastel = initial_settings.theme_style != "warm-dusk";
            let theme_pastel = CheckMenuItemBuilder::with_id("theme_pastel", "柔雾粉彩气泡（浅色）")
                .checked(is_pastel)
                .build(app)?;
            let theme_dusk = CheckMenuItemBuilder::with_id("theme_dusk", "暮色暖暗夜光（深色）")
                .checked(!is_pastel)
                .build(app)?;
            let theme_submenu = SubmenuBuilder::new(app, "切换外观主题")
                .items(&[&theme_pastel, &theme_dusk])
                .build()?;

            let close_ask = CheckMenuItemBuilder::with_id("close_ask", "每次询问")
                .checked(initial_settings.close_action == "ask")
                .build(app)?;
            let close_tray = CheckMenuItemBuilder::with_id("close_tray", "缩小到系统托盘")
                .checked(initial_settings.close_action == "tray")
                .build(app)?;
            let close_quit = CheckMenuItemBuilder::with_id("close_quit", "直接关闭退出")
                .checked(initial_settings.close_action == "quit")
                .build(app)?;
            let close_submenu = SubmenuBuilder::new(app, "关闭窗口时行为")
                .items(&[&close_ask, &close_tray, &close_quit])
                .build()?;

            let sep2 = PredefinedMenuItem::separator(app)?;
            let settings_item = MenuItemBuilder::with_id("open_settings", "打开系统设置...").build(app)?;
            let snapshot_item = MenuItemBuilder::with_id("snapshot", "立即执行每日快照").build(app)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "退出 Bubble Todo").build(app)?;

            let menu = MenuBuilder::new(app)
                .items(&[
                    &show_item,
                    &colleagues_item,
                    &ambient_item,
                    &sep1,
                    &pin_item,
                    &autostart_item,
                    &pulse_item,
                    &theme_submenu,
                    &close_submenu,
                    &sep2,
                    &settings_item,
                    &snapshot_item,
                    &sep3,
                    &quit_item,
                ])
                .build()?;

            app.manage(TrayMenuState {
                colleagues_open: colleagues_item,
                always_on_top: pin_item,
                auto_start: autostart_item,
                pulse_enabled: pulse_item,
                theme_pastel,
                theme_dusk,
                close_ask,
                close_tray,
                close_quit,
            });

            let db_tray = Arc::clone(&db_for_setup);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Bubble Todo · 多栏便签")
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "show" => wake_and_focus(app),
                    "toggle_colleagues" => {
                        let app_c = app.clone();
                        let db_c = Arc::clone(&db_tray);
                        tauri::async_runtime::spawn(async move {
                            if is_colleagues_window_open(&app_c) {
                                close_colleagues_window(&app_c, &db_c);
                            } else if let Err(e) = open_or_focus_colleagues_window(&app_c, &db_c, None) {
                                log_line("WARN", &format!("Tray failed opening colleagues window: {}", e));
                            }
                        });
                    }
                    "ambient" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                        }
                        let _ = app.emit("enter-ambient", serde_json::json!({}));
                    }
                    "toggle_pin" => {
                        if let Ok(cur) = db_tray.get_settings() {
                            let next_val = !cur.always_on_top;
                            if let Some(win) = app.get_webview_window("main") {
                                let _ = win.set_always_on_top(next_val);
                            }
                            if let Some(cwin) = app.get_webview_window("colleagues") {
                                let _ = cwin.set_always_on_top(next_val);
                            }
                            if let Ok(updated) = db_tray.update_settings(UpdateSettingsInput {
                                always_on_top: Some(next_val),
                                ..Default::default()
                            }) {
                                sync_tray_menu(app, &updated);
                                let _ = app.emit("board-updated", serde_json::json!({ "reason": "tray_pin" }));
                            }
                        }
                    }
                    "toggle_autostart" => {
                        if let Ok(cur) = db_tray.get_settings() {
                            let next_val = !cur.auto_start;
                            match autostart::set_autostart_enabled(next_val) {
                                Ok(()) => {
                                    if let Ok(updated) = db_tray.update_settings(UpdateSettingsInput {
                                        auto_start: Some(next_val),
                                        ..Default::default()
                                    }) {
                                        sync_tray_menu(app, &updated);
                                        let _ = app.emit(
                                            "board-updated",
                                            serde_json::json!({ "reason": "tray_autostart" }),
                                        );
                                        log_line(
                                            "INFO",
                                            &format!("Tray toggled auto_start={}", next_val),
                                        );
                                    }
                                }
                                Err(e) => {
                                    log_line("ERROR", &format!("Failed toggling autostart: {}", e));
                                    sync_tray_menu(app, &cur);
                                }
                            }
                        }
                    }
                    "toggle_pulse" => {
                        if let Ok(cur) = db_tray.get_settings() {
                            let mut rp = cur.reminder_pulse.clone();
                            rp.enabled = !rp.enabled;
                            if let Ok(updated) = db_tray.update_settings(UpdateSettingsInput {
                                reminder_pulse: Some(rp),
                                ..Default::default()
                            }) {
                                sync_tray_menu(app, &updated);
                                let _ = app.emit("board-updated", serde_json::json!({ "reason": "tray_pulse" }));
                            }
                        }
                    }
                    "theme_pastel" | "theme_dusk" => {
                        let style = if event.id().as_ref() == "theme_dusk" {
                            "warm-dusk"
                        } else {
                            "pastel-bubble"
                        };
                        if let Ok(updated) = db_tray.update_settings(UpdateSettingsInput {
                            theme_style: Some(style.to_string()),
                            ..Default::default()
                        }) {
                            sync_tray_menu(app, &updated);
                            let _ = app.emit("board-updated", serde_json::json!({ "reason": "tray_theme" }));
                        }
                    }
                    "close_ask" | "close_tray" | "close_quit" => {
                        let mode = match event.id().as_ref() {
                            "close_tray" => "tray",
                            "close_quit" => "quit",
                            _ => "ask",
                        };
                        if let Ok(updated) = db_tray.update_settings(UpdateSettingsInput {
                            close_action: Some(mode.to_string()),
                            ..Default::default()
                        }) {
                            sync_tray_menu(app, &updated);
                            let _ = app.emit("board-updated", serde_json::json!({ "reason": "tray_close_action" }));
                        }
                    }
                    "open_settings" => {
                        wake_and_focus(app);
                        let _ = app.emit_to("main", "open-settings", serde_json::json!({}));
                    }
                    "snapshot" => {
                        let now = chrono::Local::now();
                        let date = now.format("%Y-%m-%d").to_string();
                        if let Ok(s) = db_tray.get_settings() {
                            if db_tray
                                .take_snapshot(&date, s.auto_clean_done, s.keep_recent_done_hours, true, now)
                                .is_ok()
                            {
                                let _ = app.emit(
                                    "board-updated",
                                    serde_json::json!({ "reason": "tray_snapshot" }),
                                );
                            }
                        }
                    }
                    "quit" => {
                        log_line("INFO", "User clicked Quit in system tray.");
                        perform_clean_exit(app, &db_tray);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        wake_and_focus(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            match tray_builder.build(app) {
                Ok(tray) => {
                    app.manage(tray);
                }
                Err(e) => {
                    log_line("WARN", &format!("Failed creating system tray icon: {}", e));
                }
            }

            // 4. Spawn unified background scheduler (single task)
            let db_sched = Arc::clone(&db_for_setup);
            let handle_sched = handle.clone();
            tauri::async_runtime::spawn(async move {
                scheduler::run_unified_scheduler(db_sched, handle_sched).await;
            });

            // 5. Initialize LAN peer runtime (HTTP peer sync on 0.0.0.0:{lan_port} + UDP discovery on {discovery_port})
            let lan_rt = lan::LanRuntime::new(
                Arc::clone(&db_for_setup),
                handle.clone(),
                lan_port,
                discovery_port,
            );
            app.manage(lan_rt.clone());

            let lan_http = lan_rt.clone();
            tauri::async_runtime::spawn(async move {
                lan::start_lan_http_server(lan_http).await;
            });

            let lan_udp = lan_rt.clone();
            tauri::async_runtime::spawn(async move {
                lan::start_lan_udp_discovery(lan_udp).await;
            });

            // 6. Spawn local HTTP sync server on 127.0.0.1:{api_port} for real-time MCP synchronization
            let db_http = Arc::clone(&db_for_setup);
            let handle_http = handle.clone();
            let lan_for_local_http = lan_rt.clone();
            tauri::async_runtime::spawn(async move {
                http_api::start_local_http_server(db_http, handle_http, lan_for_local_http, api_port)
                    .await;
            });

            // 7. Restore detached colleagues sticky-note window if it was open before last exit
            if initial_settings.colleagues_window_open {
                let handle_col = handle.clone();
                let db_col = Arc::clone(&db_for_setup);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                    if let Err(e) = open_or_focus_colleagues_window(&handle_col, &db_col, None) {
                        log_line("WARN", &format!("Failed restoring colleagues window on startup: {}", e));
                    }
                });
            }

            log_line(
                "INFO",
                &format!(
                    "Bubble Todo v{} setup complete (local_api={}, lan_http={}, lan_udp={})",
                    env!("CARGO_PKG_VERSION"),
                    api_port,
                    lan_port,
                    discovery_port
                ),
            );
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Bubble Todo");

    app.run(move |_app_handle, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none() && !EXPLICIT_QUIT.load(Ordering::SeqCst) {
                log_line(
                    "WARN",
                    "Prevented unexpected ExitRequested (keeping resident tray app alive).",
                );
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
            bounds_for_exit.flush_now(&db_for_exit);
            let _ = db_for_exit.wal_checkpoint_passive();
            log_line("INFO", "Bubble Todo exited cleanly.");
        }
        _ => {}
    });
}
