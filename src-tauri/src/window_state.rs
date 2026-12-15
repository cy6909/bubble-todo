use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bubble_todo_core::{Database, UpdateSettingsInput, WindowBounds};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::logging::log_line;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowKind {
    Main,
    Colleagues,
}

impl WindowKind {
    pub fn from_label(label: &str) -> Self {
        if label == "colleagues" {
            Self::Colleagues
        } else {
            Self::Main
        }
    }
}

/// Coalesces rapid OS WM_MOVE / WM_SIZE events so dragging or resizing a window writes
/// to SQLite at most once after movement settles (prevents synchronous UI stalls & WAL bloat).
pub struct BoundsDebouncer {
    pending_main: Mutex<Option<WindowBounds>>,
    pending_colleagues: Mutex<Option<WindowBounds>>,
    seq_main: AtomicU64,
    seq_colleagues: AtomicU64,
}

impl BoundsDebouncer {
    pub fn new() -> Self {
        Self {
            pending_main: Mutex::new(None),
            pending_colleagues: Mutex::new(None),
            seq_main: AtomicU64::new(0),
            seq_colleagues: AtomicU64::new(0),
        }
    }

    pub fn schedule(self: &Arc<Self>, window: &WebviewWindow, db: Arc<Database>) {
        let kind = WindowKind::from_label(window.label());
        let Some(bounds) = read_sane_bounds(window) else {
            return;
        };
        let (pending, seq) = match kind {
            WindowKind::Main => (&self.pending_main, &self.seq_main),
            WindowKind::Colleagues => (&self.pending_colleagues, &self.seq_colleagues),
        };
        if let Ok(mut guard) = pending.lock() {
            *guard = Some(bounds);
        }
        let ticket = seq.fetch_add(1, Ordering::SeqCst) + 1;
        let me = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let cur_seq = match kind {
                WindowKind::Main => me.seq_main.load(Ordering::SeqCst),
                WindowKind::Colleagues => me.seq_colleagues.load(Ordering::SeqCst),
            };
            if cur_seq != ticket {
                return;
            }
            me.flush_kind(&db, kind);
        });
    }

    pub fn flush_kind(&self, db: &Database, kind: WindowKind) {
        let pending = match kind {
            WindowKind::Main => &self.pending_main,
            WindowKind::Colleagues => &self.pending_colleagues,
        };
        let maybe_bounds = pending.lock().ok().and_then(|mut g| g.take());
        if let Some(bounds) = maybe_bounds {
            let input = match kind {
                WindowKind::Main => UpdateSettingsInput {
                    window_bounds: Some(bounds),
                    ..Default::default()
                },
                WindowKind::Colleagues => UpdateSettingsInput {
                    colleagues_window_bounds: Some(bounds),
                    ..Default::default()
                },
            };
            if let Err(e) = db.update_settings(input) {
                log_line("WARN", &format!("Failed persisting {:?} bounds: {}", kind, e));
            }
        }
    }

    pub fn flush_now(&self, db: &Database) {
        self.flush_kind(db, WindowKind::Main);
        self.flush_kind(db, WindowKind::Colleagues);
    }
}

fn read_sane_bounds(window: &WebviewWindow) -> Option<WindowBounds> {
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    if size.width < 320 || size.height < 320 {
        return None;
    }
    // Avoid saving minimized Windows sentinel coordinates (-32000, -32000)
    if pos.x < -10000 || pos.y < -10000 {
        return None;
    }
    Some(WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

pub fn restore_window_bounds(window: &WebviewWindow, db: &Database) {
    if let Ok(settings) = db.get_settings() {
        let _ = window.set_always_on_top(settings.always_on_top);
        if let Some(bounds) = settings.window_bounds {
            let width = bounds.width.clamp(340, 3840);
            let height = bounds.height.clamp(360, 2160);
            let x = bounds.x.clamp(-200, 3400);
            let y = bounds.y.clamp(-50, 1800);
            let _ = window.set_size(PhysicalSize::new(width, height));
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
}

/// Restore saved bounds for the detached colleagues sticky-note window,
/// or smartly position it side-by-side next to the main window on first open.
pub fn restore_colleagues_window_bounds(app: &AppHandle, window: &WebviewWindow, db: &Database) {
    if let Ok(settings) = db.get_settings() {
        let _ = window.set_always_on_top(settings.always_on_top);
        if let Some(bounds) = settings.colleagues_window_bounds {
            let width = bounds.width.clamp(340, 3840);
            let height = bounds.height.clamp(360, 2160);
            let x = bounds.x.clamp(-200, 3400);
            let y = bounds.y.clamp(-50, 1800);
            let _ = window.set_size(PhysicalSize::new(width, height));
            let _ = window.set_position(PhysicalPosition::new(x, y));
            return;
        }
    }

    // First-time smart side-by-side placement relative to the main window
    if let Some(main_win) = app.get_webview_window("main") {
        if let (Ok(pos), Ok(size)) = (main_win.outer_position(), main_win.outer_size()) {
            let target_w: u32 = 560;
            let target_h: u32 = size.height.clamp(480, 900);
            let screen_w = main_win
                .current_monitor()
                .ok()
                .flatten()
                .map(|m| m.size().width as i32)
                .unwrap_or(1920);
            let right_x = pos.x + size.width as i32 + 16;
            let next_x = if right_x + target_w as i32 <= screen_w - 20 {
                right_x
            } else {
                (pos.x - target_w as i32 - 16).max(24)
            };
            let next_y = pos.y.max(24);
            let _ = window.set_size(PhysicalSize::new(target_w, target_h));
            let _ = window.set_position(PhysicalPosition::new(next_x, next_y));
        }
    }
}

pub fn persist_window_bounds(window: &WebviewWindow, db: &Database) {
    let Some(bounds) = read_sane_bounds(window) else {
        return;
    };
    let input = match WindowKind::from_label(window.label()) {
        WindowKind::Main => UpdateSettingsInput {
            window_bounds: Some(bounds),
            ..Default::default()
        },
        WindowKind::Colleagues => UpdateSettingsInput {
            colleagues_window_bounds: Some(bounds),
            ..Default::default()
        },
    };
    let _ = db.update_settings(input);
}

/// Toggle native Windows WebView2 Low Memory Target Level & trim Rust working set during Ambient/Tray states.
#[cfg(target_os = "windows")]
pub fn apply_windows_low_memory(window: &WebviewWindow, low: bool) {
    let _ = window.with_webview(move |webview| {
        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;

            unsafe {
                if let Ok(core) = webview.controller().CoreWebView2() {
                    if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                        let level = if low {
                            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                        } else {
                            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                        };
                        let _ = core19.SetMemoryUsageTargetLevel(level);
                    }
                }
            }
        }));
        if res.is_err() {
            log_line("WARN", "Recovered from panic inside WebView2 SetMemoryUsageTargetLevel");
        }
    });
    if low {
        unsafe {
            use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
            use windows::Win32::System::Threading::GetCurrentProcess;
            let _ = EmptyWorkingSet(GetCurrentProcess());
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply_windows_low_memory(_window: &WebviewWindow, _low: bool) {}
