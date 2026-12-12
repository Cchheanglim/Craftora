//! Settings > Privacy > Cache: the room taken by what Craftora makes again when needed, and clearing it now. Preview
//! copies of files (local.rs) and link previews (media_cache.rs) stay while what's open uses them; the websites' cache
//! of the sign-in window is cleared by WebView2 itself (its files are in use while Craftora runs).

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheSize {
    /// Preview copies and link previews.
    previews: u64,
    /// What websites keep (pictures, scripts), in the sign-in window and Craftora's own page.
    websites: u64,
}

#[tauri::command]
pub async fn cache_size(app: AppHandle) -> Result<CacheSize, String> {
    tauri::async_runtime::spawn_blocking(move || measure(&app)).await.map_err(|e| e.to_string())
}

/// Clears the cache; answers what's left.
#[tauri::command]
pub async fn clear_cache(app: AppHandle) -> Result<CacheSize, String> {
    #[cfg(windows)]
    clear_websites(&app).await;
    tauri::async_runtime::spawn_blocking(move || {
        crate::media_cache::clean(&app);
        for dir in copy_dirs(&app) {
            for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let path = entry.path();
                // Handed to the page since Craftora started. A copy being made now is open, so it can't be deleted.
                if !app.asset_protocol_scope().is_allowed(&path) {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
        measure(&app)
    })
    .await
    .map_err(|e| e.to_string())
}

fn copy_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let Ok(cache) = app.path().app_cache_dir() else { return Vec::new() };
    crate::local::COPIES.iter().map(|dir| cache.join(dir)).collect()
}

fn measure(app: &AppHandle) -> CacheSize {
    let streams = app.path().app_cache_dir().map(|dir| dir.join("streams"));
    let previews = copy_dirs(app).iter().chain(streams.iter()).map(|dir| size(dir)).sum();
    // WebView2's folder: Craftora's own, or the one WEBVIEW2_USER_DATA_FOLDER names.
    let data = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from).or_else(|| app.path().app_local_data_dir().ok());
    let websites = data.map_or(0, |data| ["Cache", "Code Cache"].iter().map(|dir| size(&data.join("EBWebView").join("Default").join(dir))).sum());
    CacheSize { previews, websites }
}

/// Every file's bytes under `dir`.
fn size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => size(&entry.path()),
            _ => entry.metadata().map_or(0, |m| m.len()),
        })
        .sum()
}

/// WebView2's disk cache, for every window (they share one profile); logins and saved settings stay.
#[cfg(windows)]
async fn clear_websites(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main") else { return };
    let (done, finished) = std::sync::mpsc::channel::<()>();
    let _ = main.with_webview(move |webview| {
        use webview2_com::ClearBrowsingDataCompletedHandler;
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Profile2, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE};
        use windows_core::Interface;
        let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |_| {
            let _ = done.send(());
            Ok(())
        }));
        // SAFETY: `with_webview` runs on the window's own thread, where WebView2 also calls the handler. If the call
        // fails the handler is dropped with `done`, and the wait below ends at once.
        let _ = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_13>())
                .and_then(|core| core.Profile())
                .and_then(|profile| profile.cast::<ICoreWebView2Profile2>())
                .and_then(|profile| profile.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, &handler))
        };
    });
    let _ = tauri::async_runtime::spawn_blocking(move || finished.recv_timeout(std::time::Duration::from_secs(30))).await;
}
