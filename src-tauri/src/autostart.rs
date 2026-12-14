//! Native Windows per-user Run-key autostart manager (HKCU\Software\Microsoft\Windows\CurrentVersion\Run).
//! Zero external crate dependencies; directly uses the `windows` crate already linked by Tauri.

#[cfg(target_os = "windows")]
mod imp {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE,
        REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "BubbleTodo";

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn is_autostart_enabled() -> bool {
        let subkey = to_wide(RUN_SUBKEY);
        let value_name = to_wide(VALUE_NAME);
        let mut hkey = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey.as_ptr()),
                Some(0),
                KEY_QUERY_VALUE,
                &mut hkey,
            )
            .is_err()
            {
                return false;
            }
            let mut value_type = REG_VALUE_TYPE::default();
            let mut size = 0u32;
            let exists = RegQueryValueExW(
                hkey,
                PCWSTR(value_name.as_ptr()),
                None,
                Some(&mut value_type),
                None,
                Some(&mut size),
            )
            .is_ok()
                && size > 2;
            let _ = RegCloseKey(hkey);
            exists
        }
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
        let subkey = to_wide(RUN_SUBKEY);
        let value_name = to_wide(VALUE_NAME);

        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Failed resolving current executable path: {}", e))?;
            let command = format!("\"{}\"", exe.to_string_lossy());
            let wide_cmd = to_wide(&command);
            let bytes = unsafe {
                std::slice::from_raw_parts(
                    wide_cmd.as_ptr() as *const u8,
                    wide_cmd.len() * std::mem::size_of::<u16>(),
                )
            };

            let mut hkey = HKEY::default();
            unsafe {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    PCWSTR(subkey.as_ptr()),
                    Some(0),
                    PCWSTR::null(),
                    REG_OPTION_NON_VOLATILE,
                    KEY_SET_VALUE,
                    None,
                    &mut hkey,
                    None,
                )
                .ok()
                .map_err(|e| format!("Failed opening Windows Run registry key: {}", e))?;

                let set_res = RegSetValueExW(
                    hkey,
                    PCWSTR(value_name.as_ptr()),
                    Some(0),
                    REG_SZ,
                    Some(bytes),
                )
                .ok()
                .map_err(|e| format!("Failed writing autostart registry value: {}", e));

                let _ = RegCloseKey(hkey);
                set_res
            }
        } else {
            let mut hkey = HKEY::default();
            unsafe {
                let open_err = RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    PCWSTR(subkey.as_ptr()),
                    Some(0),
                    KEY_SET_VALUE,
                    &mut hkey,
                );
                if open_err == ERROR_FILE_NOT_FOUND {
                    return Ok(());
                }
                open_err
                    .ok()
                    .map_err(|e| format!("Failed opening Windows Run registry key: {}", e))?;

                let del_err = RegDeleteValueW(hkey, PCWSTR(value_name.as_ptr()));
                let _ = RegCloseKey(hkey);
                if del_err == ERROR_FILE_NOT_FOUND {
                    return Ok(());
                }
                del_err
                    .ok()
                    .map_err(|e| format!("Failed removing autostart registry value: {}", e))
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    pub fn is_autostart_enabled() -> bool {
        false
    }
    pub fn set_autostart_enabled(_enabled: bool) -> Result<(), String> {
        Ok(())
    }
}

pub use imp::{is_autostart_enabled, set_autostart_enabled};
