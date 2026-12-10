use bubble_todo_core::{Database, UpdateSettingsInput, WindowBounds};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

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
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    if size.width < 320 || size.height < 320 {
        return;
    }
    // Avoid saving minimized Windows sentinel coordinates (-32000, -32000)
    if pos.x < -10000 || pos.y < -10000 {
        return;
    }
    let bounds = WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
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
