use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bubble_todo_core::{Database, UpdateSettingsInput, WindowBounds};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::logging::log_line;

/// Coalesces rapid OS WM_MOVE / WM_SIZE events so dragging or resizing the window writes
/// to SQLite at most once after movement settles (prevents synchronous UI stalls & WAL bloat).
pub struct BoundsDebouncer {
    pending: Mutex<Option<WindowBounds>>,
    seq: AtomicU64,
}

impl BoundsDebouncer {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            seq: AtomicU64::new(0),
        }
    }

    pub fn schedule(self: &Arc<Self>, window: &WebviewWindow, db: Arc<Database>) {
        let Some(bounds) = read_sane_bounds(window) else {
            return;
        };
        if let Ok(mut guard) = self.pending.lock() {
            *guard = Some(bounds);
        }
        let ticket = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        let me = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if me.seq.load(Ordering::SeqCst) != ticket {
                return;
            }
            me.flush_now(&db);
        });
    }

    pub fn flush_now(&self, db: &Database) {
        let maybe_bounds = self.pending.lock().ok().and_then(|mut g| g.take());
        if let Some(bounds) = maybe_bounds {
            if let Err(e) = db.update_settings(UpdateSettingsInput {
                window_bounds: Some(bounds),
                ..Default::default()
            }) {
                log_line("WARN", &format!("Failed persisting window bounds: {}", e));
            }
        }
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
            // Clamp to sane dimensions so window is never lost off-screen or collapsed
            let width = bounds.width.clamp(340, 3840);
            let height = bounds.height.clamp(360, 2160);
            let x = bounds.x.clamp(-200, 3400);
            let y = bounds.y.clamp(-50, 1800);
            let _ = window.set_size(PhysicalSize::new(width, height));
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
}

pub fn persist_window_bounds(window: &WebviewWindow, db: &Database) {
    let Some(bounds) = read_sane_bounds(window) else {
        return;
    };
    let _ = db.update_settings(UpdateSettingsInput {
        window_bounds: Some(bounds),
        ..Default::default()
    });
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
