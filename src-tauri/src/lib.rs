mod commands;
mod http_api;
mod logging;
mod scheduler;
mod window_state;

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Arc;

use bubble_todo_core::{default_db_path, Database};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::commands::AppState;
use crate::logging::log_line;
use crate::window_state::{
    apply_windows_low_memory, persist_window_bounds, restore_window_bounds, BoundsDebouncer,
};

static LAST_WAKE_MS: AtomicI64 = AtomicI64::new(0);
static EXPLICIT_QUIT: AtomicBool = AtomicBool::new(false);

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
        let _ = app.emit("quick-wake", serde_json::json!({ "focus_input": true }));
    }
}

/// Ensure single desktop instance per API port on Windows:
/// - Returns `Ok(Some(handle))` when this process owns the mutex and should continue starting.
/// - Returns `Ok(None)` ONLY when another live instance already owns the mutex (after waking it).
/// - If `CreateMutexW` itself fails unexpectedly, fails open with a warning log instead of silent exit.
#[cfg(target_os = "windows")]
fn acquire_single_instance_or_wake(api_port: u16) -> Result<Option<windows::Win32::Foundation::HANDLE>, String> {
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
    let settings = db.get_settings().unwrap_or_default();

    let api_port = std::env::var("BUBBLE_TODO_API_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(settings.api_port);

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
    let bounds_for_exit = Arc::clone(&bounds_debouncer);
    let initial_shortcut = settings.global_shortcut.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState {
            db: Arc::clone(&db),
            api_port,
        })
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
            commands::get_settings,
            commands::update_settings,
            commands::set_always_on_top,
            commands::hide_to_tray,
            commands::set_low_memory_mode,
            commands::save_window_bounds,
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

                // Debounce bounds on move/resize, forward native OS focus changes, and hide to tray on close
                let db_win = Arc::clone(&db_for_setup);
                let debouncer_win = Arc::clone(&bounds_debouncer);
                let win_clone = win.clone();
                let handle_focus = handle.clone();
                win.on_window_event(move |event| match event {
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        debouncer_win.schedule(&win_clone, Arc::clone(&db_win));
                    }
                    WindowEvent::Focused(focused) => {
                        let _ = handle_focus.emit(
                            "window-focus-changed",
                            serde_json::json!({ "focused": focused }),
                        );
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        debouncer_win.flush_now(&db_win);
                        persist_window_bounds(&win_clone, &db_win);
                        api.prevent_close();
                        let _ = win_clone.hide();
                        apply_windows_low_memory(&win_clone, true);
                        log_line("INFO", "Window close intercepted; hidden to system tray.");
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

            // 3. System Tray for lightweight 7x24 resident control
            let show_item = MenuItemBuilder::with_id("show", "唤出多栏便签 (Alt+Space)").build(app)?;
            let snapshot_item = MenuItemBuilder::with_id("snapshot", "立即执行每日快照").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "退出 Bubble Todo").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&show_item, &snapshot_item, &quit_item])
                .build()?;

            let db_tray = Arc::clone(&db_for_setup);
            let debouncer_tray = Arc::clone(&bounds_debouncer);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("多栏便签 · 柔雾气泡")
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "show" => wake_and_focus(app),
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
                        EXPLICIT_QUIT.store(true, Ordering::SeqCst);
                        debouncer_tray.flush_now(&db_tray);
                        if let Some(win) = app.get_webview_window("main") {
                            persist_window_bounds(&win, &db_tray);
                        }
                        let _ = db_tray.wal_checkpoint_passive();
                        app.exit(0);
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

            // 5. Spawn local HTTP sync server on 127.0.0.1:{api_port} for real-time MCP synchronization
            let db_http = Arc::clone(&db_for_setup);
            let handle_http = handle.clone();
            tauri::async_runtime::spawn(async move {
                http_api::start_local_http_server(db_http, handle_http, api_port).await;
            });

            log_line("INFO", &format!("Bubble Todo setup complete (HTTP sync port={})", api_port));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Bubble Todo");

    app.run(move |_app_handle, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none() && !EXPLICIT_QUIT.load(Ordering::SeqCst) {
                log_line("WARN", "Prevented unexpected ExitRequested (keeping resident tray app alive).");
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
