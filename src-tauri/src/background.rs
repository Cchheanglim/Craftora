//! Downloads that go on after the window is closed. Closing Craftora while downloads run hands them over here
//! (`hand_over`): the window closes (freeing its few hundred MB) and Craftora stays in the tray, running them two at
//! a time like the queue does, pausing and resuming them from the tray's menu, and saying when they end. Opening
//! Craftora again (tray, notification, Start menu) makes a new window, which takes back how each one ended
//! (`take_background`): the queue (useQueue.ts) carries on from there, and a download still running is joined,
//! never started twice (jobs.rs `spawn_job`).

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Listener, Manager, Wry};

/// Downloads running at once, as the queue's `MAX_RUNNING`.
const MAX_RUNNING: usize = 2;
/// How each handed-over download ended, kept on disk too: quitting from the tray before the window is opened again
/// must not make the next start download a finished file again.
const ENDED_FILE: &str = "background-downloads.json";

/// A download from the queue, as the window handed it over.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Handed {
    id: String,
    title: String,
    /// "running", "waiting" or "paused".
    status: String,
    /// What `jobs::download_media` takes (a download for editing)…
    media: Option<Value>,
    /// …or `jobs::start_job` (a link saved to the Downloads folder).
    job: Option<Value>,
}

#[derive(Default)]
struct Background {
    /// The window is closed and these downloads run from here.
    on: bool,
    downloads: Vec<Handed>,
    /// How downloads ended while the window was closed, as the job events the queue takes (by id).
    ended: BTreeMap<String, Value>,
    /// Ended while the window was closed, for "All downloads finished".
    finished: usize,
    /// The page the new window opens on (a notification's).
    open_on: Option<String>,
}

static STATE: Mutex<Option<Background>> = Mutex::new(None);

/// Downloads and exports running now, window open or not, each with its line in the tray's menu ("Title · 45%").
#[derive(Default)]
struct Downloading {
    id: String,
    title: String,
    /// Whole percent shown, so the line changes only when the number does.
    percent: Option<u32>,
    /// Paused (Pause all, or its own pause): still listed, saying so, until it goes on or is removed.
    paused: bool,
    /// Its website can't be reached: it goes on by itself when it can (jobs.rs `download`).
    offline: bool,
    /// An export being made, not a download.
    export: bool,
    /// Bytes so far and in all, bytes a second, seconds left: None for what isn't known.
    bytes: Option<f64>,
    total: Option<f64>,
    speed: Option<f64>,
    left: Option<f64>,
    /// The step it's on, when that started moving and at what percent: its pace gives the time left where the
    /// downloader or FFmpeg doesn't say.
    since: Option<(String, Instant, f64)>,
    /// When its numbers were last shown: they're new many times a second.
    shown: Option<Instant>,
}

/// A download's sub-menu, its details, and the two items that turn on and off as it pauses and goes on.
#[derive(Clone)]
struct Line {
    menu: Submenu<Wry>,
    facts: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    resume: MenuItem<Wry>,
}

static DOWNLOADING: Mutex<Vec<Downloading>> = Mutex::new(Vec::new());
/// Their lines in the menu, by id. Not in `Downloading`: a test that has menu parts in it can't start (they need the
/// app's manifest).
static LINES: Mutex<BTreeMap<String, Line>> = Mutex::new(BTreeMap::new());

/// A download (jobs.rs) or export (project.rs) starting or going on after a pause: it has a line in the tray's menu
/// until it ends.
pub fn track(app: &AppHandle, id: &str, title: &str, export: bool) {
    if change(app, id, |d| d.paused = false) {
        return;
    }
    DOWNLOADING.lock().unwrap().push(Downloading { id: id.to_string(), title: title.to_string(), export, ..Default::default() });
    rebuild_menu(app);
}

/// A paused download or export removed from the queue (jobs.rs `discard_download`, `cancel_job`): its line goes.
pub fn untrack(app: &AppHandle, id: &str) {
    let removed = {
        let mut list = DOWNLOADING.lock().unwrap();
        let before = list.len();
        list.retain(|d| d.id != id);
        list.len() != before
    };
    if removed {
        rebuild_menu(app);
    }
}

/// Changes a download's line; false when it has none. The menu is changed outside the lock: menu changes run on
/// the window's thread, which may be waiting for it.
fn change(app: &AppHandle, id: &str, f: impl FnOnce(&mut Downloading)) -> bool {
    let changed = {
        let mut list = DOWNLOADING.lock().unwrap();
        list.iter_mut().find(|d| d.id == id).map(|d| {
            let before = (d.percent, d.paused, d.offline);
            f(d);
            let changed = (d.percent, d.paused, d.offline) != before || d.shown.is_none_or(|at| at.elapsed() >= Duration::from_secs(1));
            if changed {
                d.shown = Some(Instant::now());
            }
            (changed, d.paused != before.1, line(d), facts(d))
        })
    };
    let Some((changed, pause_changed, text, facts)) = changed else { return false };
    let item = LINES.lock().unwrap().get(id).filter(|_| changed).cloned();
    if let Some(item) = item {
        let _ = item.menu.set_text(text);
        let _ = item.facts.set_text(facts);
        if pause_changed {
            let paused = DOWNLOADING.lock().unwrap().iter().any(|d| d.id == id && d.paused);
            let _ = item.pause.set_enabled(!paused);
            let _ = item.resume.set_enabled(paused);
        }
    }
    if changed {
        update_tray(app);
    }
    true
}

/// "3.5 GB", "12 MB", "850 KB", as exportPlan.ts `formatSize`.
fn size(bytes: f64) -> String {
    let mb = bytes / 1e6;
    match mb {
        _ if mb >= 1000.0 => format!("{:.1} GB", mb / 1000.0),
        _ if mb >= 10.0 => format!("{mb:.0} MB"),
        _ if mb >= 1.0 => format!("{mb:.1} MB"),
        _ => format!("{:.0} KB", (mb * 1000.0).max(1.0)),
    }
}

/// "05:12", "1:05:12", as timecode.ts `formatClock`.
fn clock(seconds: f64) -> String {
    let s = seconds.max(0.0) as u64;
    let (h, m, s) = (s / 3600, s % 3600 / 60, s % 60);
    if h > 0 { format!("{h}:{m:02}:{s:02}") } else { format!("{m:02}:{s:02}") }
}

/// "3.5 GB of 9.2 GB · 12 MB/s · 05:12 left": what's known of it, the first line of its sub-menu.
fn facts(d: &Downloading) -> String {
    let going = |v: Option<f64>| v.filter(|&v| v > 0.0 && !d.paused);
    let known = [
        d.bytes.map(|b| d.total.map_or_else(|| size(b), |t| format!("{} of {}", size(b), size(t)))),
        going(d.speed).map(|s| format!("{}/s", size(s))),
        going(d.left).map(|s| format!("{} left", clock(s))),
    ];
    let known: Vec<String> = known.into_iter().flatten().collect();
    match (known.is_empty(), d.paused, d.export) {
        (false, ..) if !d.offline => known.join(" · "),
        (_, false, _) if d.offline => known.into_iter().chain(["goes on by itself".into()]).collect::<Vec<_>>().join(" · "),
        (_, true, _) => "Paused".into(),
        (_, _, true) => "Making the file".into(),
        _ => "Starting".into(),
    }
}

/// Seconds left at the pace of its step so far (jobWords.ts `encodeLeft`), once it can be told.
fn pace(since: &mut Option<(String, Instant, f64)>, phase: &str, percent: f64) -> Option<f64> {
    match since {
        Some((step, at, from)) if step == phase && percent >= *from => {
            let (done, seconds) = (percent - *from, at.elapsed().as_secs_f64());
            (done >= 1.0 && seconds >= 3.0).then(|| seconds / done * (100.0 - percent))
        }
        _ => {
            *since = (percent > 0.0).then(|| (phase.to_string(), Instant::now(), percent));
            None
        }
    }
}

/// "VisionQuest (2026) Episode 8 · 45% · 12 MB/s", short enough for a menu.
fn line(d: &Downloading) -> String {
    let title: String = if d.title.chars().count() > 42 { d.title.chars().take(40).collect::<String>() + "…" } else { d.title.clone() };
    match (d.paused, d.percent) {
        (true, Some(p)) => format!("{title} · paused at {p}%"),
        (true, None) => format!("{title} · paused"),
        (false, _) if d.offline => format!("{title} · no connection"),
        (false, Some(p)) if d.export => format!("{title} · exporting {p}%"),
        (false, p) => {
            let speed = d.speed.filter(|&s| s > 0.0).map(|s| format!(" · {}/s", size(s))).unwrap_or_default();
            // Some sites don't say how big the file is: how much there is of it so far, then.
            let done = p.map(|p| format!("{p}%")).or(d.bytes.map(size)).unwrap_or_else(|| "starting".into());
            format!("{title} · {done}{speed}")
        }
    }
}

/// Progress and ends of downloads, for their lines in the tray's menu.
fn follow(app: &AppHandle, event: &Value) {
    let Some(id) = event["id"].as_str() else { return };
    match event["kind"].as_str() {
        Some("progress") => {
            let number = |name: &str| event[name].as_f64();
            let percent = number("percent").map(|p| p.clamp(0.0, 100.0));
            let offline = event["phase"] == "offline";
            change(app, id, |d| {
                (d.offline, d.paused) = (offline, false);
                // What it has so far stays.
                if offline {
                    (d.speed, d.left) = (None, None);
                    return;
                }
                d.percent = percent.map(|p| p as u32);
                (d.bytes, d.total, d.speed) = (number("downloadedBytes"), number("totalBytes"), number("speedBps"));
                let paced = percent.and_then(|p| pace(&mut d.since, event["phase"].as_str().unwrap_or_default(), p));
                d.left = number("etaSeconds").or(paced);
            });
        }
        Some("paused") => {
            change(app, id, |d| (d.paused, d.offline) = (true, false));
        }
        Some("done" | "failed" | "cancelled") => {
            let removed = {
                let mut list = DOWNLOADING.lock().unwrap();
                let before = list.len();
                list.retain(|d| d.id != id);
                list.len() != before
            };
            if removed {
                rebuild_menu(app);
            }
        }
        _ => {}
    }
}

fn with<T>(f: impl FnOnce(&mut Background) -> T) -> T {
    f(STATE.lock().unwrap().get_or_insert_with(Background::default))
}

/// The window is closed and downloads run from the tray.
pub fn active() -> bool {
    with(|b| b.on)
}

/// Called by the window just before it closes with downloads running or waiting.
#[tauri::command]
pub fn hand_over(app: AppHandle, downloads: Vec<Handed>) {
    with(|b| {
        b.on = true;
        b.downloads = downloads;
        b.finished = 0;
    });
    // Exports don't go on without the window: a paused one is gone with it.
    DOWNLOADING.lock().unwrap().retain(|d| !d.export);
    rebuild_menu(&app);
    fill(&app);
}

/// What the new window takes back: how handed-over downloads ended (as job events) and the page to open.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakenBack {
    events: Vec<Value>,
    open_on: Option<String>,
}

#[tauri::command]
pub fn take_background(app: AppHandle) -> TakenBack {
    let saved = saved_ended(&app);
    let taken = with(|b| {
        b.on = false;
        b.downloads.clear();
        let mut events: Vec<Value> = saved.into_values().collect();
        events.extend(std::mem::take(&mut b.ended).into_values());
        TakenBack { events, open_on: b.open_on.take() }
    });
    if let Some(file) = ended_file(&app) {
        let _ = std::fs::remove_file(file);
    }
    taken
}

/// Starts waiting downloads while fewer than `MAX_RUNNING` run.
fn fill(app: &AppHandle) {
    let start: Vec<Handed> = with(|b| {
        if !b.on {
            return Vec::new();
        }
        let running = b.downloads.iter().filter(|d| d.status == "running").count();
        let next: Vec<usize> = (0..b.downloads.len()).filter(|&i| b.downloads[i].status == "waiting").take(MAX_RUNNING.saturating_sub(running)).collect();
        next.into_iter()
            .map(|i| {
                b.downloads[i].status = "running".into();
                b.downloads[i].clone()
            })
            .collect()
    });
    for download in start {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let started = match (download.media.clone(), download.job.clone()) {
                (Some(spec), _) => match serde_json::from_value(spec) {
                    Ok(spec) => crate::jobs::download_media(app.clone(), spec).await,
                    Err(e) => Err(e.to_string()),
                },
                (None, Some(spec)) => match serde_json::from_value(spec) {
                    Ok(spec) => crate::jobs::start_job(app.clone(), spec).await,
                    Err(e) => Err(e.to_string()),
                },
                (None, None) => Err("Nothing to download.".into()),
            };
            if let Err(message) = started {
                ended(&app, &download.id, serde_json::json!({ "kind": "failed", "id": download.id, "message": message }));
            }
        });
    }
    update_tray(app);
}

/// A job event while the window is closed: notes how a handed-over download ended, says so, starts the next.
fn on_job_event(app: &AppHandle, event: Value) {
    let Some(id) = event["id"].as_str().map(str::to_string) else { return };
    if !active() || !with(|b| b.downloads.iter().any(|d| d.id == id)) {
        return;
    }
    match event["kind"].as_str() {
        Some("done" | "failed" | "paused" | "cancelled") => ended(app, &id, event),
        _ => {}
    }
}

fn ended(app: &AppHandle, id: &str, event: Value) {
    let kind = event["kind"].as_str().unwrap_or_default().to_string();
    let (title, all_done) = with(|b| {
        let title = b.downloads.iter().find(|d| d.id == id).map(|d| d.title.clone()).unwrap_or_default();
        if let Some(d) = b.downloads.iter_mut().find(|d| d.id == id) {
            d.status = if kind == "paused" { "paused".into() } else { "ended".into() };
        }
        if kind == "done" || kind == "failed" {
            b.finished += 1;
        }
        b.ended.insert(id.to_string(), event.clone());
        let all_done = b.downloads.iter().all(|d| d.status == "ended") && b.finished >= 2;
        (title, all_done)
    });
    save_ended(app);
    // Paused or cancelled ones say nothing: that was asked for. "Interrupted" downloads end as failed.
    match kind.as_str() {
        "done" => tell(app, "Download finished", &title, "Click to open Downloads."),
        "failed" => {
            let why = event["message"].as_str().unwrap_or("It stopped");
            tell(app, "Download failed", &title, &format!("{}. Click to open Downloads.", why.trim_end_matches('.')));
        }
        _ => {}
    }
    if all_done {
        let count = with(|b| b.finished);
        tell(app, "All downloads finished", &format!("{count} downloads"), "Click to open Downloads.");
    }
    fill(app);
}

fn tell(app: &AppHandle, title: &str, line: &str, detail: &str) {
    let _ = crate::notify::notify(app.clone(), title.into(), line.into(), detail.into(), "downloads".into());
}

fn ended_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join(ENDED_FILE))
}

fn save_ended(app: &AppHandle) {
    let ended = with(|b| serde_json::to_string(&b.ended).unwrap_or_default());
    if let Some(file) = ended_file(app) {
        let _ = std::fs::write(file, ended);
    }
}

fn saved_ended(app: &AppHandle) -> BTreeMap<String, Value> {
    ended_file(app).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// One download's Pause, Resume or Cancel download (its sub-menu in the tray). With the window open, its queue does
/// it (App.tsx `tray-job`), as the Downloads page's buttons do.
fn one(app: &AppHandle, action: &str, id: &str) {
    if !active() {
        let _ = app.emit("tray-job", serde_json::json!({ "action": action, "id": id }));
        return;
    }
    let status = with(|b| b.downloads.iter().find(|d| d.id == id).map(|d| d.status.clone())).unwrap_or_default();
    match (action, status.as_str()) {
        // It says `paused` or `cancelled` when it has stopped (`on_job_event`).
        ("pause", "running") => {
            crate::jobs::pause_job(app.state(), id.to_string());
        }
        ("resume", "paused") => {
            with(|b| {
                if let Some(d) = b.downloads.iter_mut().find(|d| d.id == id) {
                    d.status = "waiting".into();
                }
                b.ended.remove(id);
            });
            save_ended(app);
            fill(app);
        }
        ("cancel", "running") => {
            crate::jobs::cancel_job(app.clone(), app.state(), id.to_string());
        }
        // Paused: what it saved goes, and the window learns it's gone.
        ("cancel", _) => {
            let _ = crate::jobs::discard_download(app.clone(), id.to_string());
            ended(app, id, serde_json::json!({ "kind": "cancelled", "id": id }));
        }
        _ => {}
    }
}

/// The tray's Pause all / Resume all. With the window open, its queue does it (App.tsx `tray-queue`).
fn pause_all(app: &AppHandle) {
    let running: Vec<String> = with(|b| {
        for d in b.downloads.iter_mut().filter(|d| d.status == "waiting") {
            d.status = "paused".into();
        }
        b.downloads.iter().filter(|d| d.status == "running").map(|d| d.id.clone()).collect()
    });
    // Each says `paused` when it has stopped (`on_job_event`).
    for id in running {
        crate::jobs::pause_job(app.state(), id);
    }
    update_tray(app);
}

fn resume_all(app: &AppHandle) {
    with(|b| {
        for d in b.downloads.iter_mut().filter(|d| d.status == "paused") {
            d.status = "waiting".into();
            b.ended.remove(&d.id);
        }
    });
    save_ended(app);
    fill(app);
}

/// Brings Craftora's window back, making it again when it was closed; `page` is the sidebar page to show.
pub fn open_main(app: &AppHandle, page: Option<&str>) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        if let Some(page) = page {
            let _ = app.emit("notification-clicked", page);
        }
        return;
    }
    with(|b| b.open_on = page.map(str::to_string));
    crate::open_window(app);
}

/// The tray's menu: a line per download or export (pointing at it shows how far and how fast it is, and offers Pause,
/// Resume, Cancel download, Show in Downloads), then Craftora's own items.
fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::new(app)?;
    // Made outside the lock (see `change`), then kept with their downloads.
    let lines: Vec<(String, String, String, bool, bool)> =
        DOWNLOADING.lock().unwrap().iter().map(|d| (d.id.clone(), line(d), facts(d), d.paused, d.export)).collect();
    let mut made = BTreeMap::new();
    for (id, text, details, paused, export) in &lines {
        // Only to be read, so it's off.
        let facts = MenuItem::with_id(app, format!("facts:{id}"), details, false, None::<&str>)?;
        let pause = MenuItem::with_id(app, format!("pause:{id}"), "Pause", !paused, None::<&str>)?;
        let resume = MenuItem::with_id(app, format!("resume:{id}"), "Resume", *paused, None::<&str>)?;
        let (cancel, page, show) = if *export { ("Cancel export", "export", "Show in Exports") } else { ("Cancel download", "download", "Show in Downloads") };
        let cancel = MenuItem::with_id(app, format!("cancel:{id}"), cancel, true, None::<&str>)?;
        let show = MenuItem::with_id(app, format!("{page}:{id}"), show, true, None::<&str>)?;
        let line = || PredefinedMenuItem::separator(app);
        let sub = Submenu::with_items(app, text, true, &[&facts, &line()?, &pause, &resume, &cancel, &line()?, &show])?;
        menu.append(&sub)?;
        made.insert(id.clone(), Line { menu: sub, facts, pause, resume });
    }
    *LINES.lock().unwrap() = made;
    if !lines.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append_items(&[
        &item("open", "Open Craftora")?,
        &item("downloads", "Downloads")?,
        &PredefinedMenuItem::separator(app)?,
        &item("pause", "Pause all")?,
        &item("resume", "Resume all")?,
        &PredefinedMenuItem::separator(app)?,
        &item("quit", "Quit Craftora")?,
    ])?;
    Ok(menu)
}

/// Downloads started or ended: the tray's menu lists the ones running now.
fn rebuild_menu(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("craftora") else { return };
    if let Ok(menu) = menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    update_tray(app);
}

/// The tray icon, there from the start: click it to bring Craftora forward, right-click for its menu.
pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    let mut tray = TrayIconBuilder::with_id("craftora").tooltip("Craftora").menu(&menu(app)?).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "open" => open_main(app, None),
        "downloads" => open_main(app, Some("downloads")),
        "pause" if active() => pause_all(app),
        "resume" if active() => resume_all(app),
        // The window's queue pauses and resumes its own downloads.
        "pause" => {
            let _ = app.emit("tray-queue", "pauseAll");
        }
        "resume" => {
            let _ = app.emit("tray-queue", "resumeAll");
        }
        "quit" => quit(app),
        id if id.starts_with("download:") => open_main(app, Some("downloads")),
        id if id.starts_with("export:") => open_main(app, Some("library")),
        // A download's own Pause, Resume or Cancel download ("pause:<id>"…).
        id => {
            if let Some((action, download)) = id.split_once(':').filter(|(a, _)| ["pause", "resume", "cancel"].contains(a)) {
                one(app, action, download);
            }
        }
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            open_main(tray.app_handle(), None);
        }
    })
    .build(app)?;
    let handle = app.clone();
    app.listen_any("job-event", move |event| {
        if let Ok(value) = serde_json::from_str::<Value>(event.payload()) {
            follow(&handle, &value);
            on_job_event(&handle, value);
        }
    });
    Ok(())
}

/// Quit Craftora (tray). With the window open, it asks first when an export or captions would stop (App.tsx
/// `tray-quit`); from the tray alone, downloads stop where they are and go on by themselves next time.
fn quit(app: &AppHandle) {
    if app.get_webview_window("main").is_some() {
        let _ = app.emit("tray-quit", ());
    } else {
        app.exit(0);
    }
}

/// Quits Craftora: every window closes, and every program it started ends with it (engine.rs `tie`).
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// The tray's tooltip: how many downloads and exports run, then the only one's details, or the speed of all.
/// (Windows shows at most 127 letters of it, so no names.)
fn tip(list: &[Downloading]) -> String {
    let count = |paused: bool| {
        let many = |export: bool, what: &str| match list.iter().filter(|d| d.paused == paused && d.export == export).count() {
            0 => None,
            1 => Some(format!("1 {what}")),
            n => Some(format!("{n} {what}s")),
        };
        [many(false, "download"), many(true, "export")].into_iter().flatten().collect::<Vec<_>>().join(" and ")
    };
    let head = match (count(false), count(true)) {
        (r, p) if r.is_empty() && p.is_empty() => return "Craftora".into(),
        (r, p) if p.is_empty() => format!("Craftora · {r} running"),
        (r, p) if r.is_empty() => format!("Craftora · {p} paused"),
        (r, p) => format!("Craftora · {r} running, {p} paused"),
    };
    let running: Vec<&Downloading> = list.iter().filter(|d| !d.paused).collect();
    let more = match running[..] {
        [] => String::new(),
        [d] => d.percent.map(|p| format!("{p}% · ")).unwrap_or_default() + &facts(d),
        _ => Some(running.iter().filter_map(|d| d.speed).sum::<f64>()).filter(|&s| s > 0.0).map(|s| format!("{}/s in all", size(s))).unwrap_or_default(),
    };
    if more.is_empty() { head } else { format!("{head}\n{more}") }
}

fn update_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("craftora") else { return };
    // Out of the lock first (see `change`).
    let text = tip(&DOWNLOADING.lock().unwrap());
    let _ = tray.set_tooltip(Some(text));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tray_says_how_far_and_how_fast() {
        let title = "Clouds over the bay".to_string();
        let mut d = Downloading { title, percent: Some(56), bytes: Some(5.2e9), total: Some(9.2e9), speed: Some(12.4e6), left: Some(312.0), ..Default::default() };
        assert_eq!(line(&d), "Clouds over the bay · 56% · 12 MB/s");
        assert_eq!(facts(&d), "5.2 GB of 9.2 GB · 12 MB/s · 05:12 left");
        let one = tip(std::slice::from_ref(&d));
        assert_eq!(one, "Craftora · 1 download running\n56% · 5.2 GB of 9.2 GB · 12 MB/s · 05:12 left");
        assert!(one.encode_utf16().count() < 128);
        // The site doesn't say how big it is.
        let unsized_ = Downloading { title: "Rain".into(), bytes: Some(850e3), speed: Some(1.25e6), ..Default::default() };
        assert_eq!((line(&unsized_), facts(&unsized_)), ("Rain · 850 KB · 1.2 MB/s".into(), "850 KB · 1.2 MB/s".into()));
        let export = Downloading { title: "Rain_edit.mp4".into(), export: true, percent: Some(8), left: Some(3912.0), ..Default::default() };
        assert_eq!((line(&export), facts(&export)), ("Rain_edit.mp4 · exporting 8%".into(), "1:05:12 left".into()));
        assert_eq!(facts(&Downloading { export: true, ..Default::default() }), "Making the file");
        let cut_off = Downloading { title: "Rain".into(), percent: Some(56), bytes: Some(5.2e9), total: Some(9.2e9), offline: true, ..Default::default() };
        assert_eq!((line(&cut_off), facts(&cut_off)), ("Rain · no connection".into(), "5.2 GB of 9.2 GB · goes on by itself".into()));
        d.paused = true;
        assert_eq!((line(&d), facts(&d)), ("Clouds over the bay · paused at 56%".into(), "5.2 GB of 9.2 GB".into()));
        assert_eq!(tip(&[d, unsized_, export]), "Craftora · 1 download and 1 export running, 1 download paused\n1.2 MB/s in all");
        assert_eq!(tip(&[]), "Craftora");
    }

    #[test]
    fn the_time_left_comes_from_the_pace() {
        let ago = |s| Instant::now().checked_sub(Duration::from_secs(s)).unwrap();
        let mut since = None;
        assert_eq!(pace(&mut since, "encoding", 0.0), None);
        assert!(since.is_none(), "not moving yet");
        assert_eq!(pace(&mut since, "encoding", 10.0), None);
        since = Some(("encoding".into(), ago(20), 10.0));
        let left = pace(&mut since, "encoding", 30.0).unwrap();
        assert!((left - 70.0).abs() < 1.0, "{left}");
        // Another step, or started over: timed afresh.
        assert_eq!(pace(&mut since, "smoothing", 40.0), None);
        assert_eq!(pace(&mut since, "smoothing", 5.0), None);
        assert_eq!(since.unwrap().2, 5.0);
    }
}
