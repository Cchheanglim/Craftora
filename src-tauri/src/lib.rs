mod agents;
mod assistant;
mod background;
mod beats;
mod cache;
mod captions;
mod diag;
mod drop;
mod encoders;
mod engine;
mod enhance;
mod erase;
mod folders;
mod cutout;
mod fonts;
mod frames;
mod jobs;
mod live;
mod local;
mod lut;
mod media_cache;
mod media;
mod notify;
mod pack;
mod page_fetch;
mod privacy;
mod project;
mod scan;
mod signin;
mod speakers;
mod speech;
mod startup;
mod store;
mod upscale;
mod virustotal;
mod vocals;

use std::sync::atomic::{AtomicU32, Ordering};

/// WebView2's memory target: low gives back its caches (for a window nobody sees), normal is for use.
#[cfg(windows)]
fn memory_target(window: &tauri::WebviewWindow, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;
    let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
    let _ = window.with_webview(move |webview| {
        // SAFETY: `with_webview` runs on the window's own thread.
        let _ = unsafe { webview.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_19>()).and_then(|core| core.SetMemoryUsageTargetLevel(level)) };
    });
}

/// Makes the main window from tauri.conf.json (`create: false`: made here, at start and again after closing to the
/// tray), where it was when Craftora last closed if that's still on a screen.
pub(crate) fn open_window(app: &tauri::AppHandle) {
    let Some(mut config) = app.config().app.windows.first().cloned() else { return };
    let monitors = app.available_monitors().unwrap_or_default();
    // Windows' normal position counts from the main screen's work area (not its corner when the taskbar is on top).
    let origin = monitors.iter().find(|m| m.position().x == 0 && m.position().y == 0).map_or((0, 0), |m| (m.work_area().position.x, m.work_area().position.y));
    let screens: Vec<_> = monitors.iter().map(|m| m.work_area()).map(|a| (a.position.x - origin.0, a.position.y - origin.1, a.size.width, a.size.height)).collect();
    let place = store::place(app, &screens);
    if place.is_some() {
        // Hidden until it's in place, so it doesn't open maximized and then jump.
        (config.visible, config.maximized) = (false, false);
    }
    let main = match tauri::WebviewWindowBuilder::from_config(app, &config).and_then(|builder| builder.build()) {
        Ok(main) => main,
        Err(e) => return diag::note(format!("couldn't open the window: {e}")),
    };
    if let Some(place) = place {
        #[cfg(windows)]
        put_place(&main, place);
        if place.maximized {
            let _ = main.maximize();
        }
        let _ = main.show();
    }
    prepare_main(app, &main);
}

/// The main window's place as Windows keeps it: its normal box even while maximized or minimized. Read as it closes;
/// following each move instead got the maximized box, as Windows reports the move before the maximize.
#[cfg(windows)]
fn window_place(window: &tauri::WebviewWindow) -> Option<store::Place> {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{GetWindowPlacement, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED}};
    let mut placement = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    // SAFETY: a live window, and a placement as long as it says.
    unsafe { GetWindowPlacement(HWND(window.hwnd().ok()?.0), &mut placement) }.ok()?;
    let r = placement.rcNormalPosition;
    let shown = placement.showCmd as i32;
    let maximized = shown == SW_SHOWMAXIMIZED.0 || (shown == SW_SHOWMINIMIZED.0 && placement.flags.contains(WPF_RESTORETOMAXIMIZED));
    Some(store::Place { x: r.left, y: r.top, width: (r.right - r.left).max(0) as u32, height: (r.bottom - r.top).max(0) as u32, maximized })
}

/// Puts the hidden main window's normal box where `place` says.
#[cfg(windows)]
fn put_place(window: &tauri::WebviewWindow, place: store::Place) {
    use windows::Win32::{Foundation::{HWND, RECT}, UI::WindowsAndMessaging::{SetWindowPlacement, SW_HIDE, WINDOWPLACEMENT}};
    let Ok(hwnd) = window.hwnd() else { return };
    let rect = RECT { left: place.x, top: place.y, right: place.x + place.width as i32, bottom: place.y + place.height as i32 };
    let placement = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, showCmd: SW_HIDE.0 as u32, rcNormalPosition: rect, ..Default::default() };
    // SAFETY: a live window, and a placement as long as it says.
    let _ = unsafe { SetWindowPlacement(HWND(hwnd.0), &placement) };
}

/// Keeps the main window's place as it closes (the X, closing to the tray, or Quit).
fn keep_place(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Some(place) = window_place(window) {
        store::keep_place(tauri::Manager::app_handle(window), place);
    }
}

/// Settings → Appearance → Interface size, in percent of the standard look.
const SIZES: [u32; 4] = [90, 100, 110, 125];
/// What it is until one is picked (Settings.tsx has the same).
pub(crate) const DEFAULT_SIZE: u32 = 90;
/// The page's box in the smallest window at the standard look, in its own pixels. A larger size gets less of it in that
/// window, 880 x 509 at 125% (App.css `min-width`): the pages still fit there.
const FLOOR: (f64, f64) = (1100.0, 636.0);
/// The size whose smallest window is wanted, and the one set on the window (0: none yet).
static MIN_WANTED: AtomicU32 = AtomicU32::new(100);
static MIN_SET: AtomicU32 = AtomicU32::new(0);

/// The standard look draws everything a little larger than the page's own 100%: text, pictures and controls alike.
fn zoom_for(size: u32) -> f64 {
    1.1 * size as f64 / 100.0
}

/// The smallest window at `size` percent: a smaller look allows a smaller window, a larger one doesn't ask for more.
fn smallest_window(size: u32) -> (f64, f64) {
    let zoom = zoom_for(size.min(100));
    (FLOOR.0 * zoom, FLOOR.1 * zoom)
}

/// Draws the page at `size` percent. The window itself stays as it is (owner: picking a size must not maximize it).
fn show_size(window: &tauri::WebviewWindow, size: u32) {
    let size = if SIZES.contains(&size) { size } else { DEFAULT_SIZE };
    let _ = window.set_zoom(zoom_for(size));
    MIN_WANTED.store(size.min(100), Ordering::Relaxed);
    set_smallest(window);
}

/// Sets how small the window can be dragged, once that changes nothing on screen (tried again after every resize):
/// setting it un-maximizes a maximized window, left at its full size partly off the screen, and grows a smaller one.
fn set_smallest(window: &tauri::WebviewWindow) {
    let size = MIN_WANTED.load(Ordering::Relaxed);
    if MIN_SET.load(Ordering::Relaxed) == size {
        return;
    }
    let (Ok(false), Ok(false), Ok(inner), Ok(scale)) = (window.is_maximized(), window.is_minimized(), window.inner_size(), window.scale_factor()) else { return };
    let (now, (width, height)) = (inner.to_logical::<f64>(scale), smallest_window(size));
    if now.width >= width && now.height >= height {
        MIN_SET.store(size, Ordering::Relaxed);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(width, height)));
    }
}

/// Shows the interface size picked in Settings (the page keeps the choice).
#[tauri::command]
fn set_interface_size(window: tauri::WebviewWindow, size: u32) {
    show_size(&window, size);
}

/// The interface sizes whose smallest window fits the screen Craftora is on.
#[tauri::command]
fn interface_sizes(window: tauri::WebviewWindow) -> Vec<u32> {
    let Some(monitor) = window.current_monitor().ok().flatten() else { return SIZES.to_vec() };
    let area = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
    // Windows 11's borders and title bar around the page.
    SIZES
        .into_iter()
        .filter(|&size| {
            let (width, height) = smallest_window(size);
            width + 16.0 <= area.width && height + 39.0 <= area.height
        })
        .collect()
}

/// The main window's setup, at start and when it's made again after closing to the tray (background.rs).
pub(crate) fn prepare_main(app: &tauri::AppHandle, main: &tauri::WebviewWindow) {
    MIN_SET.store(0, Ordering::Relaxed);
    show_size(main, store::interface_size(app));
    // No "Saved info" list under the link box and other fields (the sign-in window keeps it). A touchpad
    // pinch reaches the page (as Ctrl + wheel) only with pinch zoom on: the page keeps the window from
    // zooming (main.tsx) and zooms the timeline with it instead.
    #[cfg(windows)]
    drop::register(main);
    #[cfg(windows)]
    let _ = main.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Settings4, ICoreWebView2Settings5};
        use windows_core::Interface;
        // SAFETY: `with_webview` runs on the window's own thread.
        let _ = unsafe {
            webview.controller().CoreWebView2().and_then(|core| core.Settings()).and_then(|s| {
                let fields = s.cast::<ICoreWebView2Settings4>()?;
                fields.SetIsGeneralAutofillEnabled(false)?;
                fields.SetIsPasswordAutosaveEnabled(false)?;
                s.cast::<ICoreWebView2Settings5>()?.SetIsPinchZoomEnabled(true)
            })
        };
    });
    // Before any website is opened, so the sign-in window has it from its first page.
    privacy::block_ads(app, store::get_ad_block(app.clone()));
    let window = main.clone();
    main.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { .. } => keep_place(&window),
        tauri::WindowEvent::Resized(_) => set_smallest(&window),
        _ => {}
    });
    // Minimized, WebView2 lets go of what it can (about 40 MB of picture memory); shown again, back to normal.
    #[cfg(windows)]
    {
        let window = main.clone();
        main.on_window_event(move |event| {
            if let tauri::WindowEvent::Resized(_) = event {
                memory_target(&window, window.is_minimized().unwrap_or(false));
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before any window: WebView2 only takes a proxy when it starts.
    privacy::prepare();
    let builder = tauri::Builder::default();
    // Release builds run once: opening Craftora again brings back the one running (maybe only in the tray), so no
    // second copy resumes the same downloads. Not dev builds, so `tauri dev` runs beside an installed Craftora.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| background::open_main(app, None)));
    builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(jobs::Jobs::default())
        .manage(local::OpenedFiles::default())
        .manage(media_cache::MediaCache::default())
        .manage(live::Recordings::default())
        // The voice-over recorder: the microphone without a question window, for Craftora's own window only (never
        // the sign-in window's websites).
        .on_permission_request(|webview, kind| match kind {
            tauri::webview::PermissionKind::Microphone if webview.label() == "main" => tauri::webview::PermissionResponse::Allow,
            _ => tauri::webview::PermissionResponse::Default,
        })
        // Link previews play through a disk cache, so scrubbing what's fetched is instant.
        .register_asynchronous_uri_scheme_protocol("cmedia", |ctx, request, responder| {
            // Only Craftora's own window. Every window gets every custom scheme, and a website in
            // the sign-in window could otherwise use the HLS relay (which fetches any address) to
            // read the user's local network and localhost services.
            if ctx.webview_label() != "main" {
                let refused = tauri::http::Response::builder().status(403).body(Vec::new()).unwrap_or_default();
                responder.respond(refused);
                return;
            }
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(media_cache::serve(&app, request).await);
            });
        })
        .setup(|app| {
            fonts::init(app.handle());
            signin::clean_cookie_files(app.handle());
            if let Some(model) = tauri::Manager::path(app).resource_dir().ok().map(|dir| dir.join("models").join("rnnoise.rnnn")).filter(|m| m.is_file()) {
                let _ = project::NOISE_MODEL.set(model);
            }
            // Exports and captions interrupted by closing the app leave working folders behind, link previews their cache.
            let handle = app.handle().clone();
            let started = std::time::SystemTime::now();
            std::thread::spawn(move || {
                jobs::clean_work_dirs(&handle);
                jobs::clean_sources(&handle);
                local::clean_voice_tracks(&handle);
                speech::clean_work_dirs(&handle, started);
                media_cache::clean(&handle);
            });
            tauri::async_runtime::spawn(live::finish_leftovers(app.handle().clone()));
            // Find the fastest encoder soon, so the first export doesn't wait for it: up to three FFmpegs, which would
            // slow the window's opening down on a small PC.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                encoders::hardware(&handle).await;
            });
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                engine::warm_up(&handle).await;
            });
            // Started at sign-in (Settings > General > Start with Windows): just the tray until it's clicked.
            if !startup::at_sign_in() {
                open_window(app.handle());
            }
            background::tray(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine::engine_status,
            engine::update_yt_dlp,
            media::fetch_media,
            media::warm_fetch,
            diag::diagnostics,
            diag::note_diagnostic,
            live::record_live,
            live::stop_recording,
            local::allow_local,
            local::open_local,
            local::make_preview,
            local::light_copy,
            local::local_thumbnail,
            local::audio_peaks,
            local::voice_track,
            local::reverse_preview,
            local::steady_video,
            enhance::enhance_try,
            enhance::enhanced_copy,
            enhance::enhance_video,
            enhance::enhance_photo,
            enhance::enhance_stop,
            local::link_peaks,
            local::detect_silences,
            beats::find_beats,
            frames::small_frames,
            frames::grey_frames,
            lut::add_lut,
            lut::list_luts,
            lut::lut_table,
            lut::remove_lut,
            jobs::start_job,
            project::start_render,
            project::snapshot,
            project::measure_video,
            jobs::cancel_job,
            jobs::pause_job,
            jobs::discard_download,
            jobs::list_downloads,
            jobs::download_media,
            media_cache::cache_media,
            media_cache::prefetch_media,
            store::list_projects,
            store::load_project,
            store::save_project,
            store::delete_project,
            pack::pack_project,
            pack::unpack_project,
            store::load_history,
            store::save_history,
            store::get_output_dir,
            store::set_output_dir,
            store::check_folders,
            store::get_backup_dir,
            store::set_backup_dir,
            store::make_save_subfolder,
            store::get_downloads_dir,
            store::set_downloads_dir,
            store::open_file,
            store::open_data_folder,
            store::delete_file,
            store::deleted_files,
            store::get_proxy,
            store::set_proxy,
            store::get_ad_block,
            store::set_ad_block,
            set_interface_size,
            interface_sizes,
            startup::start_with_windows,
            cache::cache_size,
            cache::clear_cache,
            store::load_prefs,
            store::save_prefs,
            store::load_lists,
            store::save_list,
            privacy::check_address,
            jobs::rename_download,
            captions::load_captions,
            captions::save_srt,
            captions::open_captions,
            notify::notify,
            speech::make_captions,
            fonts::font_file,
            fonts::pc_fonts,
            fonts::add_font,
            fonts::own_font,
            fonts::remove_font,
            cutout::cutout_model,
            cutout::portrait_model,
            cutout::save_cutout,
            cutout::cutout_source,
            cutout::cutout_run,
            erase::eraser_ready,
            erase::get_eraser,
            erase::delete_eraser,
            erase::erase_fill,
            upscale::upscale_picture,
            speech::cancel_captions,
            speech::speech_models,
            speech::download_speech_model,
            speech::delete_speech_model,
            store::save_snapshot,
            store::save_image,
            store::save_voice,
            virustotal::site_check_available,
            virustotal::set_site_check_key,
            virustotal::check_site,
            media::fetch_thumbnail,
            signin::open_sign_in,
            signin::close_sign_in_preload,
            signin::find_on_page,
            signin::sign_out_everywhere,
            signin::signed_in_sites,
            signin::sign_out_of,
            signin::tell_sign_in,
            assistant::assistant_has_key,
            assistant::assistant_set_key,
            encoders::export_encoder,
            assistant::assistant_models,
            assistant::assistant_generate,
            agents::agents_scan,
            agents::start_local_ai,
            agents::agent_run,
            agents::agent_models,
            agents::local_models,
            agents::local_generate,
            drop::save_gif_from,
            drop::save_sound_from,
            background::hand_over,
            background::take_background,
            background::quit_app,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Quit from the tray closes the window without asking it first.
            if let tauri::RunEvent::ExitRequested { .. } = event
                && let Some(main) = tauri::Manager::get_webview_window(app, "main")
            {
                keep_place(&main);
            }
            match event {
                // The window closed. With downloads handed over (background.rs) Craftora stays in the tray, and the
                // sign-in window goes too (its pages hold memory); otherwise Craftora quits. Before, a sign-in window
                // (even the hidden one loading a page) kept Craftora running with no window to close.
                tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main" => {
                    if !background::active() {
                        app.exit(0);
                    } else if let Some(signin) = tauri::Manager::get_webview_window(app, signin::WINDOW) {
                        let _ = signin.destroy();
                    }
                }
                // The last window closing doesn't end Craftora while downloads run from the tray.
                tauri::RunEvent::ExitRequested { code: None, api, .. } if background::active() => api.prevent_exit(),
                _ => {}
            }
        });
}
