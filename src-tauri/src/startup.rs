//! Start with Windows (Settings > General): Craftora starts when the user signs in, as just its tray icon, and a
//! click on it opens the window. An installed copy is in the registry's Run list with `--tray`; a Store copy has a
//! startup task in its package (msix/AppxManifest.xml), which Windows switches on and off and starts with no arguments.

use serde::Serialize;

/// The argument the Run list starts Craftora with.
const QUIET: &str = "--tray";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Startup {
    on: bool,
    /// Switched off in Windows' own settings, where only the user can switch it back on (Store copy).
    blocked: bool,
}

/// Craftora was started at sign-in: only the tray until it's opened.
pub fn at_sign_in() -> bool {
    #[cfg(windows)]
    let by_task = crate::notify::package_app_id().is_some() && {
        use windows::ApplicationModel::{Activation::ActivationKind, AppInstance};
        AppInstance::GetActivatedEventArgs().and_then(|args| args.Kind()).is_ok_and(|kind| kind == ActivationKind::StartupTask)
    };
    #[cfg(not(windows))]
    let by_task = false;
    by_task || std::env::args().any(|arg| arg == QUIET)
}

/// Whether Craftora starts with Windows, after switching it on or off when `on` is given.
#[tauri::command]
pub async fn start_with_windows(on: Option<bool>) -> Result<Startup, String> {
    #[cfg(windows)]
    {
        if crate::notify::package_app_id().is_some() {
            return task(on).map_err(|e| format!("Windows didn't change it: {}", e.message()));
        }
        run_list(on)
    }
    #[cfg(not(windows))]
    {
        let _ = on;
        Err("Only Craftora for Windows can start with it.".into())
    }
}

/// The Store copy's startup task. Switching it on asks nothing (a desktop app's), but after the user switched it off
/// in Windows' settings only they can switch it on again, there.
#[cfg(windows)]
fn task(on: Option<bool>) -> windows_core::Result<Startup> {
    use windows::ApplicationModel::{StartupTask, StartupTaskState};
    let task = StartupTask::GetAsync(&"CraftoraStartup".into())?.join()?;
    let state = match on {
        Some(true) => task.RequestEnableAsync()?.join()?,
        Some(false) => {
            task.Disable()?;
            task.State()?
        }
        None => task.State()?,
    };
    Ok(Startup {
        on: matches!(state, StartupTaskState::Enabled | StartupTaskState::EnabledByPolicy),
        blocked: matches!(state, StartupTaskState::DisabledByUser | StartupTaskState::DisabledByPolicy),
    })
}

/// The installed copy's line in HKCU's Run list. Task Manager's Startup tab switches a line off in StartupApproved
/// (first byte odd) without removing it, so that counts as off, and switching on here clears it.
#[cfg(windows)]
fn run_list(on: Option<bool>) -> Result<Startup, String> {
    use std::ptr::null_mut;
    use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_ANY, RRF_RT_REG_BINARY};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let run = wide(r"Software\Microsoft\Windows\CurrentVersion\Run");
    let approved = wide(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
    let name = wide("Craftora");
    // SAFETY: plain registry calls; every string is NUL-terminated UTF-16 and every buffer goes with its byte size.
    unsafe {
        match on {
            Some(true) => {
                let exe = std::env::current_exe().map_err(|e| format!("Couldn't find Craftora's program file: {e}"))?;
                let line = wide(&format!("\"{}\" {QUIET}", exe.display()));
                if RegSetKeyValueW(HKEY_CURRENT_USER, run.as_ptr(), name.as_ptr(), REG_SZ, line.as_ptr().cast(), (line.len() * 2) as u32) != 0 {
                    return Err("Windows didn't let Craftora add itself to the programs that start with it.".into());
                }
                RegDeleteKeyValueW(HKEY_CURRENT_USER, approved.as_ptr(), name.as_ptr());
            }
            Some(false) => {
                RegDeleteKeyValueW(HKEY_CURRENT_USER, run.as_ptr(), name.as_ptr());
                RegDeleteKeyValueW(HKEY_CURRENT_USER, approved.as_ptr(), name.as_ptr());
            }
            None => {}
        }
        let listed = RegGetValueW(HKEY_CURRENT_USER, run.as_ptr(), name.as_ptr(), RRF_RT_ANY, null_mut(), null_mut(), null_mut()) == 0;
        let mut flag = [0u8; 12];
        let mut size = flag.len() as u32;
        let switched_off = RegGetValueW(HKEY_CURRENT_USER, approved.as_ptr(), name.as_ptr(), RRF_RT_REG_BINARY, null_mut(), flag.as_mut_ptr().cast(), &mut size) == 0 && flag[0] & 1 == 1;
        Ok(Startup { on: listed && !switched_off, blocked: false })
    }
}
