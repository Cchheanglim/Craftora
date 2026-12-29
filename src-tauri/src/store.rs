//! What Craftora keeps between runs, as JSON files in the app's data folder
//! (`%APPDATA%\com.cchheanglim.craftora`): one file per project, the export history, and
//! settings such as the save folder.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// Larger than any real project (one layer's mask can be 20 MB: 4096 px a side, painted with a textured brush); stops a
/// runaway write from filling the disk.
pub(crate) const MAX_FILE_BYTES: usize = 200_000_000;

pub(crate) fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("Couldn't find the app data folder: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn projects_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.join("projects");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// Project ids become file names, so only letters, digits and `-` are allowed.
pub(crate) fn project_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let valid = (1..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !valid {
        return Err("Invalid project id.".into());
    }
    Ok(projects_dir(app)?.join(format!("{id}.json")))
}

/// Does `act` again for up to half a second while another program has the file: virus scanners and backups hold a new
/// file for a moment.
fn while_busy<T>(act: impl Fn() -> std::io::Result<T>) -> std::io::Result<T> {
    for _ in 0..10 {
        match act() {
            // Windows' "access denied", "used by another process" and "locked".
            Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 33)) => std::thread::sleep(std::time::Duration::from_millis(50)),
            done => return done,
        }
    }
    act()
}

/// Writes through a temporary file, so a crash mid-save never leaves half a file.
pub(crate) fn write_json(path: &Path, contents: &str) -> Result<(), String> {
    if contents.len() > MAX_FILE_BYTES {
        return Err("That's too much to save.".into());
    }
    serde_json::from_str::<serde_json::Value>(contents).map_err(|e| format!("Not valid JSON: {e}"))?;
    let tmp = path.with_extension("tmp");
    let write = || {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(contents.as_bytes())?;
        // On the disk before it takes the old file's place, or a power cut could leave an empty one there.
        file.sync_all()?;
        std::fs::rename(&tmp, path)
    };
    while_busy(write).map_err(|e| {
        // Half a file on a full disk only takes more of it.
        let _ = std::fs::remove_file(&tmp);
        crate::jobs::couldnt_save(&e)
    })
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    match while_busy(|| std::fs::read_to_string(path)) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// The part of a saved project file the project list needs (the UI writes these fields).
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    /// Milliseconds since 1970.
    #[serde(default)]
    saved_at: f64,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    clips: u32,
    /// A small picture of the project's first video (a link's picture or a JPEG data URL).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    thumbnail: Option<String>,
    /// Made in the Image editor.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    image: bool,
    /// The file couldn't be read: listed (dated by the file) so it can be seen and deleted instead of vanishing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    broken: bool,
}

/// Saved projects, most recently saved first.
#[tauri::command]
pub fn list_projects(app: AppHandle) -> Result<Vec<ProjectEntry>, String> {
    project_entries(&projects_dir(&app)?)
}

fn project_entries(dir: &Path) -> Result<Vec<ProjectEntry>, String> {
    let entries = std::fs::read_dir(dir).map_err(|e| format!("Couldn't list projects: {e}"))?;
    let mut projects: Vec<ProjectEntry> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .filter_map(|path| {
            let read = read_text(&path).ok().flatten().and_then(|text| serde_json::from_str::<ProjectEntry>(&text).ok());
            let entry = read.unwrap_or_else(|| {
                let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
                let ms = modified.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_millis() as f64);
                ProjectEntry { name: "Damaged project".into(), saved_at: ms, broken: true, ..ProjectEntry::default() }
            });
            Some(ProjectEntry { id: path.file_stem()?.to_string_lossy().into_owned(), ..entry })
        })
        .collect();
    projects.sort_by(|a, b| b.saved_at.total_cmp(&a.saved_at));
    Ok(projects)
}

/// Settings > About: opens the folder with the projects, settings and lists, e.g. to back them up.
#[tauri::command]
pub fn open_data_folder(app: AppHandle) -> Result<(), String> {
    let dir = data_dir(&app)?;
    tauri_plugin_opener::OpenerExt::opener(&app)
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| format!("Couldn't open the folder: {e}"))
}

#[tauri::command]
pub fn load_project(app: AppHandle, id: String) -> Result<String, String> {
    read_text(&project_path(&app, &id)?)?.ok_or_else(|| "That project isn't there any more.".into())
}

#[tauri::command]
pub fn save_project(app: AppHandle, id: String, contents: String) -> Result<(), String> {
    write_json(&project_path(&app, &id)?, &contents)
}

#[tauri::command]
pub fn delete_project(app: AppHandle, id: String) -> Result<(), String> {
    match std::fs::remove_file(project_path(&app, &id)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete the project: {e}")),
        _ => Ok(()),
    }
}

/// Finished exports, as the UI wrote them; `[]` before the first one.
#[tauri::command]
pub fn load_history(app: AppHandle) -> Result<String, String> {
    Ok(list_at(&data_dir(&app)?.join("history.json"))?.unwrap_or_else(|| "[]".into()))
}

#[tauri::command]
pub fn save_history(app: AppHandle, contents: String) -> Result<(), String> {
    write_json(&data_dir(&app)?.join("history.json"), &contents)
}

/// The page's lists (lib/storage.ts `LISTS`), each in its own file here so a cleared WebView doesn't lose them: the
/// names the page may use, and their files.
const LISTS: [(&str, &str); 4] = [
    ("craftora.mediaLibrary", "media-library.json"),
    ("craftora.libraryOrganize", "library-folders.json"),
    ("craftora.fetchHistory", "fetch-history.json"),
    ("craftora.pausedDownloads", "paused-downloads.json"),
];

/// Every list saved so far, its JSON text by name.
#[tauri::command]
pub fn load_lists(app: AppHandle) -> Result<std::collections::BTreeMap<String, String>, String> {
    let dir = data_dir(&app)?;
    let mut lists = std::collections::BTreeMap::new();
    for (key, file) in LISTS {
        if let Some(text) = list_at(&dir.join(file))? {
            lists.insert(key.to_string(), text);
        }
    }
    Ok(lists)
}

#[tauri::command]
pub fn save_list(app: AppHandle, key: String, contents: String) -> Result<(), String> {
    let (_, file) = LISTS.iter().find(|(name, _)| *name == key).ok_or("Craftora doesn't keep that list.")?;
    write_json(&data_dir(&app)?.join(file), &contents)
}

/// The page's paused downloads as last saved; `None` when there's no telling.
pub(crate) fn paused_downloads(app: &AppHandle) -> Option<String> {
    read_text(&data_dir(app).ok()?.join("paused-downloads.json")).ok()?
}

/// A list's text; one that isn't JSON, or not even text, is set aside (the page's own copy answers instead, or it starts
/// empty). An error when the file can't be read now: it may be fine, so nothing may be saved over it.
fn list_at(path: &Path) -> Result<Option<String>, String> {
    let bytes = match while_busy(|| std::fs::read(path)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Couldn't read {}: {e}", path.display())),
    };
    let text = String::from_utf8(bytes).ok().filter(|t| serde_json::from_str::<serde_json::Value>(t).is_ok());
    if text.is_none() {
        set_aside(path);
    }
    Ok(text)
}

/// Renames a file that can't be read to `<name>.broken-<ms>.json`, so the next save doesn't write over it.
fn set_aside(path: &Path) {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let _ = std::fs::rename(path, path.with_extension(format!("broken-{ms}.json")));
}

/// Every saved project file, `history.json` and what the user keeps in the Media library, to check which files in
/// `sources` are still used; `None` if any of it couldn't be read, so nothing is deleted on a guess.
pub(crate) fn project_texts(app: &AppHandle) -> Option<Vec<String>> {
    projects_dir(app).ok()?;
    texts_in(&data_dir(app).ok()?)
}

fn texts_in(dir: &Path) -> Option<Vec<String>> {
    let mut texts = Vec::new();
    for entry in std::fs::read_dir(dir.join("projects")).ok()? {
        let entry = entry.ok()?;
        if entry.file_type().ok()?.is_file() {
            texts.push(std::fs::read_to_string(entry.path()).ok()?);
        }
    }
    // library-folders.json: the files in collections and folders.
    for file in ["history.json", "library-folders.json"] {
        texts.extend(read_text(&dir.join(file)).ok()?);
    }
    // The rest of the library only says what was used once: those files may go.
    if let Some(library) = read_text(&dir.join("media-library.json")).ok()? {
        let entries: Vec<serde_json::Value> = serde_json::from_str(&library).ok()?;
        texts.extend(entries.iter().filter(|e| e["saved"] == true).map(|e| e.to_string()));
    }
    Some(texts)
}

#[derive(Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Settings {
    /// Where exports are saved; the default is Videos\Craftora.
    #[serde(default)]
    output_dir: Option<String>,
    /// Where downloads and live recordings are saved; the default is Downloads in the export folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    downloads_dir: Option<String>,
    /// Where finished files go when those can't be saved in; the default is Videos\Craftora.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    backup_dir: Option<String>,
    /// The numbers Windows knows these folders by (folders.rs), to find them again after they're renamed.
    #[serde(default, skip_serializing_if = "std::collections::HashMap::is_empty")]
    folder_numbers: std::collections::HashMap<String, u64>,
    /// The proxy Craftora's connections go through (privacy.rs); none for a direct connection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    proxy: Option<String>,
    /// Ads and trackers blocked (privacy.rs `block_ads`); only `false` is stored, on otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    block_ads: Option<bool>,
    /// The page's own choices (src/lib/stored.ts: `craftora.<name>` to text) and the version of their layout, 0 before
    /// they were first kept here.
    #[serde(default, skip_serializing_if = "is_zero")]
    prefs_version: u32,
    #[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
    prefs: serde_json::Map<String, serde_json::Value>,
    /// Where the main window was when Craftora last closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    window: Option<Place>,
}

/// The main window's place in pixels: its outer box when not maximized (Windows' "normal position", kept even while
/// it's maximized or minimized), and whether it was maximized.
#[derive(Deserialize, Serialize, Default, Clone, Copy, PartialEq, Debug)]
pub(crate) struct Place {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// The window's last place this run (it closes to the tray and opens again), else the one in settings.json.
static PLACE: std::sync::Mutex<Option<Place>> = std::sync::Mutex::new(None);

/// The interface size picked in Settings (the page keeps it with its choices), else the default.
pub(crate) fn interface_size(app: &AppHandle) -> u32 {
    read_settings(app).prefs.get("craftora.interfaceSize").and_then(|v| v.as_str()?.parse().ok()).unwrap_or(crate::DEFAULT_SIZE)
}

/// Settings > Files > Make videos with (lib/preferences.ts `exportOnGpu`): the graphics card unless switched to the processor.
pub(crate) fn export_on_gpu(app: &AppHandle) -> bool {
    read_settings(app).prefs.get("craftora.exportOnGpu").and_then(|v| v.as_str()) != Some("0")
}

/// Keeps the main window's place as it closes (lib.rs), for the next time it opens.
pub(crate) fn keep_place(app: &AppHandle, place: Place) {
    *PLACE.lock().unwrap_or_else(|e| e.into_inner()) = Some(place);
    let _ = change_settings(app, |settings| settings.window = Some(place));
}

/// Where the main window should open: where it was last, if that's still on a screen (`screens`: corner x, y and size
/// of each one's work area); None opens it as tauri.conf.json says.
pub(crate) fn place(app: &AppHandle, screens: &[(i32, i32, u32, u32)]) -> Option<Place> {
    let mut place = PLACE.lock().unwrap_or_else(|e| e.into_inner());
    if place.is_none() {
        *place = read_settings(app).window;
    }
    place.and_then(|p| on_screen(p, screens))
}

/// `place` with its title bar's middle on one of `screens`, no larger than that screen; None when it's on none.
fn on_screen(place: Place, screens: &[(i32, i32, u32, u32)]) -> Option<Place> {
    if place.width == 0 || place.height == 0 {
        return None;
    }
    let (x, y) = (place.x as i64 + place.width as i64 / 2, place.y as i64 + 16);
    let &(_, _, w, h) = screens.iter().find(|&&(sx, sy, w, h)| (sx as i64..sx as i64 + w as i64).contains(&x) && (sy as i64..sy as i64 + h as i64).contains(&y))?;
    Some(Place { width: place.width.min(w), height: place.height.min(h), ..place })
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

fn write_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    write_json(&data_dir(app)?.join("settings.json"), &text)
}

fn read_settings(app: &AppHandle) -> Settings {
    data_dir(app).and_then(|dir| settings_at(&dir.join("settings.json"))).unwrap_or_default()
}

/// The settings in `path`; a damaged one is set aside as `settings.broken-<ms>.json`, so the next change doesn't write
/// the defaults over it. An error when it can't be read now (`list_at`).
fn settings_at(path: &Path) -> Result<Settings, String> {
    let Some(text) = list_at(path)? else { return Ok(Settings::default()) };
    Ok(serde_json::from_str(&text).unwrap_or_else(|_| {
        set_aside(path);
        Settings::default()
    }))
}

/// One change of settings.json at a time: the page's choices and the folder, proxy and ad commands each read, change
/// and write the whole file.
static SETTINGS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn change_settings(app: &AppHandle, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
    let _one_at_a_time = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut settings = settings_at(&data_dir(app)?.join("settings.json"))?;
    change(&mut settings);
    write_settings(app, &settings)
}

#[derive(Serialize)]
pub struct Prefs {
    version: u32,
    prefs: serde_json::Map<String, serde_json::Value>,
}

/// The page's choices and their layout's version (0: never kept here yet, the page moves its own copy in).
#[tauri::command]
pub fn load_prefs(app: AppHandle) -> Result<Prefs, String> {
    let settings = settings_at(&data_dir(&app)?.join("settings.json"))?;
    Ok(Prefs { version: settings.prefs_version, prefs: settings.prefs })
}

/// Keeps the page's choices, all of them, in place of the ones before.
#[tauri::command]
pub fn save_prefs(app: AppHandle, version: u32, prefs: serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
    change_settings(&app, |settings| {
        settings.prefs_version = version;
        settings.prefs = prefs;
    })
}

/// When each website was last used (ms since 1970), shown in Settings → Links. Its own file, so
/// page loads in the sign-in window never rewrite settings.json.
pub(crate) type SitesUsed = std::collections::BTreeMap<String, i64>;
static SITES_USED: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn sites_used(app: &AppHandle) -> SitesUsed {
    data_dir(app)
        .ok()
        .and_then(|dir| std::fs::read_to_string(dir.join("sites-used.json")).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Changes the record one caller at a time, so two pages loading at once don't lose a time.
pub(crate) fn change_sites_used(app: &AppHandle, change: impl FnOnce(&mut SitesUsed)) {
    let _one_at_a_time = SITES_USED.lock().unwrap_or_else(|e| e.into_inner());
    let before = sites_used(app);
    let mut used = before.clone();
    change(&mut used);
    if used != before
        && let (Ok(dir), Ok(text)) = (data_dir(app), serde_json::to_string(&used))
    {
        let _ = write_json(&dir.join("sites-used.json"), &text);
    }
}

/// The save folder the user chose, wherever it is now, or their backup folder when it can't be used (its drive isn't
/// there); None without either.
pub(crate) fn chosen_output_dir(app: &AppHandle) -> Option<PathBuf> {
    let settings = read_settings(app);
    settings.output_dir.as_deref()?;
    chosen(&settings, settings.output_dir.as_deref()).or_else(|| chosen(&settings, settings.backup_dir.as_deref()))
}

/// The downloads folder the user chose, the same way.
pub(crate) fn chosen_downloads_dir(app: &AppHandle) -> Option<PathBuf> {
    let settings = read_settings(app);
    settings.downloads_dir.as_deref()?;
    chosen(&settings, settings.downloads_dir.as_deref()).or_else(|| chosen(&settings, settings.backup_dir.as_deref()))
}

/// The backup folder the user chose, if it can be used.
pub(crate) fn chosen_backup_dir(app: &AppHandle) -> Option<PathBuf> {
    let settings = read_settings(app);
    chosen(&settings, settings.backup_dir.as_deref())
}

fn chosen(settings: &Settings, dir: Option<&str>) -> Option<PathBuf> {
    let dir = dir?;
    if let Some(&number) = settings.folder_numbers.get(dir) {
        crate::folders::know(Path::new(dir), number);
    }
    crate::folders::ready(Path::new(dir))
}

/// Looks whether the save folders, and `dirs` (picked for one export or download), are still there, and says what
/// changed since the last look. The settings follow a renamed folder.
#[tauri::command]
pub fn check_folders(app: AppHandle, dirs: Vec<String>) -> Result<Vec<crate::folders::News>, String> {
    let settings = read_settings(&app);
    let mut numbers = std::collections::HashMap::new();
    let mut follow = |dir: &Option<String>| {
        let now = chosen(&settings, dir.as_deref())?.to_string_lossy().into_owned();
        let _ = crate::folders::ready(Path::new(&now));
        numbers.extend(crate::folders::number_of(Path::new(&now)).map(|n| (now.clone(), n)));
        Some(now)
    };
    // One that can't be used now stays chosen: its drive may come back.
    let output_dir = follow(&settings.output_dir).or(settings.output_dir.clone());
    let downloads_dir = follow(&settings.downloads_dir).or(settings.downloads_dir.clone());
    let backup_dir = follow(&settings.backup_dir).or(settings.backup_dir.clone());
    for dir in [&output_dir, &downloads_dir, &backup_dir].into_iter().flatten() {
        if let (false, Some(&n)) = (numbers.contains_key(dir), settings.folder_numbers.get(dir)) {
            numbers.insert(dir.clone(), n);
        }
    }
    if output_dir != settings.output_dir || downloads_dir != settings.downloads_dir || backup_dir != settings.backup_dir || numbers != settings.folder_numbers {
        change_settings(&app, |settings| {
            (settings.output_dir, settings.downloads_dir, settings.backup_dir, settings.folder_numbers) = (output_dir, downloads_dir, backup_dir, numbers);
        })?;
    }
    for dir in &dirs {
        crate::folders::ready(Path::new(dir));
    }
    Ok(crate::folders::take_news())
}

/// Whether ads and trackers are blocked (Settings → Privacy); on unless turned off.
#[tauri::command]
pub fn get_ad_block(app: AppHandle) -> bool {
    read_settings(&app).block_ads != Some(false)
}

/// Turns blocking ads and trackers on or off, saved and used from the next page on.
#[tauri::command]
pub fn set_ad_block(app: AppHandle, on: bool) -> Result<(), String> {
    change_settings(&app, |settings| settings.block_ads = (!on).then_some(false))?;
    crate::privacy::block_ads(&app, on);
    Ok(())
}

/// The proxy now, and the one Craftora's window started with.
#[tauri::command]
pub fn get_proxy() -> crate::privacy::ProxyState {
    crate::privacy::state()
}

/// Sets the proxy (empty or `None` for a direct connection), checked, saved and used from now on.
#[tauri::command]
pub fn set_proxy(app: AppHandle, proxy: Option<String>) -> Result<crate::privacy::ProxyState, String> {
    let proxy = proxy.filter(|p| !p.trim().is_empty()).map(|p| crate::privacy::checked(&p)).transpose()?;
    change_settings(&app, |settings| settings.proxy = proxy.clone())?;
    crate::privacy::set(proxy);
    Ok(crate::privacy::state())
}

/// Where exports go now.
#[tauri::command]
pub fn get_output_dir(app: AppHandle) -> Result<String, String> {
    crate::jobs::output_dir(&app).map(|dir| dir.to_string_lossy().into_owned())
}

/// Sets the save folder (`None` goes back to Videos\Craftora) and returns where exports go now.
#[tauri::command]
pub fn set_output_dir(app: AppHandle, path: Option<String>) -> Result<String, String> {
    if path.as_ref().is_some_and(|dir| !Path::new(dir).is_dir()) {
        return Err("That folder doesn't exist.".into());
    }
    change_settings(&app, |settings| settings.output_dir = path)?;
    get_output_dir(app)
}

/// Many pictures: a folder of its own inside the save folder for a run's pictures ("Many pictures 2026-12-18"), made if
/// it isn't there yet. Its path.
#[tauri::command]
pub fn make_save_subfolder(app: AppHandle, name: String) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 80 || !name.chars().all(|c| c.is_alphanumeric() || " -_()".contains(c)) {
        return Err("That folder name can't be used.".into());
    }
    let dir = crate::jobs::output_dir(&app)?.join(name);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Where downloads and live recordings go now.
#[tauri::command]
pub fn get_downloads_dir(app: AppHandle) -> Result<String, String> {
    crate::jobs::downloads_dir(&app).map(|dir| dir.to_string_lossy().into_owned())
}

/// Sets the downloads folder (`None` goes back to Downloads in the export folder) and returns where downloads go now.
#[tauri::command]
pub fn set_downloads_dir(app: AppHandle, path: Option<String>) -> Result<String, String> {
    if path.as_ref().is_some_and(|dir| !Path::new(dir).is_dir()) {
        return Err("That folder doesn't exist.".into());
    }
    change_settings(&app, |settings| settings.downloads_dir = path)?;
    get_downloads_dir(app)
}

/// Where finished files go when the save folder can't be used.
#[tauri::command]
pub fn get_backup_dir(app: AppHandle) -> Result<String, String> {
    crate::jobs::backup_dir(&app).map(|dir| dir.to_string_lossy().into_owned())
}

/// Sets the backup folder and returns it. It has to be another one than the save folder to be any help.
#[tauri::command]
pub fn set_backup_dir(app: AppHandle, path: String) -> Result<String, String> {
    if !Path::new(&path).is_dir() {
        return Err("That folder doesn't exist.".into());
    }
    if crate::jobs::output_dir(&app).is_ok_and(|dir| dir == Path::new(&path)) {
        return Err("That's your save folder already. Pick another one, best on another drive.".into());
    }
    change_settings(&app, |settings| settings.backup_dir = Some(path))?;
    get_backup_dir(app)
}

/// Exports and downloads are only ever these kinds of file: Play and Delete refuse anything else.
fn is_media(file: &Path) -> bool {
    file.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "mp4" | "mkv" | "webm" | "mov" | "mp3" | "m4a" | "wav" | "flac" | "opus" | "png" | "jpg" | "webp" | "bmp" | "tiff" | "gif"))
}

/// Opens an exported media file in the PC's default player.
#[tauri::command]
pub fn open_file(app: AppHandle, path: String) -> Result<(), String> {
    let file = Path::new(&path);
    if !is_media(file) || !file.is_file() {
        return Err("That exported file isn't there any more.".into());
    }
    tauri_plugin_opener::OpenerExt::opener(&app)
        .open_path(&path, None::<&str>)
        .map_err(|e| format!("Couldn't open the file: {e}"))
}

/// Moves an exported or downloaded media file to the Recycle Bin, so a wrong click can be undone there. A file
/// that's already gone counts as done.
#[tauri::command]
pub async fn delete_file(path: String) -> Result<(), String> {
    let file = PathBuf::from(&path);
    if !file.exists() {
        return Ok(());
    }
    if !is_media(&file) || !file.is_file() {
        return Err("Only videos, sounds and pictures can be deleted here.".into());
    }
    // The path reaches PowerShell through the environment, never inside the script text.
    let mut command = std::process::Command::new("powershell");
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:CRAFTORA_RECYCLE, 'OnlyErrorDialogs', 'SendToRecycleBin')",
        ])
        .env("CRAFTORA_RECYCLE", &file);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    tauri::async_runtime::spawn_blocking(move || command.output())
        .await
        .map_err(|e| format!("Couldn't delete the file: {e}"))?
        .map_err(|e| format!("Couldn't delete the file: {e}"))?;
    if file.exists() {
        return Err("Couldn't delete the file. Close it in any player that has it open, then try again.".into());
    }
    Ok(())
}

/// Of `paths`, the files deleted outside Craftora (in File Explorer): gone from a folder that is
/// still there. A file on an unplugged drive (its folder is gone too) doesn't count as deleted.
#[tauri::command]
pub fn deleted_files(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| !Path::new(p).exists() && Path::new(p).parent().is_some_and(Path::is_dir)).collect()
}

/// Saves a PNG the page made (Freeze's frame) into the export folder and opens it for the editor.
#[tauri::command]
pub fn save_snapshot(app: AppHandle, bytes: Vec<u8>, title: String) -> Result<String, String> {
    if bytes.len() < 8 || bytes.len() > MAX_FILE_BYTES || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Couldn't save the snapshot.".into());
    }
    let tmp = crate::jobs::output_dir(&app)?.join(format!(".craftora-snap-{}.png", std::process::id()));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("Couldn't save the snapshot: {e}"))?;
    keep_snapshot(&app, &tmp, &title).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Moves a finished snapshot into the export folder and opens it for the editor; its path.
pub(crate) fn keep_snapshot(app: &AppHandle, png: &Path, title: &str) -> Result<String, String> {
    let dir = crate::jobs::output_dir(app)?;
    let saved = crate::jobs::deliver(png, &dir, &format!("{}_snapshot", crate::jobs::safe_stem(&format!("{title}.png"))), "png")?;
    let normalized = crate::local::normalize(&saved)?;
    crate::local::allow_preview(app, &normalized)?;
    app.state::<crate::local::OpenedFiles>().allow(normalized.clone());
    Ok(normalized.to_string_lossy().into_owned())
}

/// The biggest picture the Image editor saves: a PNG of 2× an A4 print is well under it.
const MAX_IMAGE_BYTES: usize = 400_000_000;

/// What `save_image` is saving: the queue job it reports to, the name, the file type, and the folder picked for it
/// in the Export window (the usual save folder when absent).
#[derive(Deserialize)]
struct ImageHead {
    id: String,
    name: String,
    ext: String,
    #[serde(default)]
    dir: Option<String>,
}

/// The first bytes of each file type the Image editor saves. The page can't write BMP, TIFF or GIF: it sends a PNG
/// and `converted` makes the file.
fn image_kind(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        "png" | "bmp" | "tiff" | "gif" => bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
        "jpg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "webp" => bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP",
        _ => false,
    }
}

/// Saves the Image editor's picture, drawn by the page (lib/compose.ts), into the export folder as a queue job
/// (`job-event` done or failed, so it shows in Exports like any export). The raw request body is a little-endian u32
/// length, that many bytes of JSON (`ImageHead`), then the file.
#[tauri::command]
pub fn save_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("Couldn't save the picture.".into());
    };
    let size = body.get(..4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).unwrap_or(usize::MAX);
    let (Some(head), Some(file)) = (body.get(4..4usize.saturating_add(size)), body.get(4usize.saturating_add(size)..)) else {
        return Err("Couldn't save the picture.".into());
    };
    let head: ImageHead = serde_json::from_slice(head).map_err(|_| "Couldn't save the picture.".to_string())?;
    if file.len() > MAX_IMAGE_BYTES || !image_kind(&head.ext, file) {
        return Err("Couldn't save the picture.".into());
    }
    let dir = crate::jobs::export_dir(&app, head.dir.as_deref())?;
    let file = file.to_vec();
    let ImageHead { id, name, ext, .. } = head;
    let tmp = dir.join(format!(".craftora-image-{id}.{ext}"));
    crate::jobs::spawn_job(app, id, async move {
        // Seconds for a big GIF: off the shared async threads.
        let kind = ext.clone();
        let file = tauri::async_runtime::spawn_blocking(move || converted(file, &kind)).await.map_err(|e| e.to_string())??;
        std::fs::write(&tmp, &file).map_err(|e| format!("Couldn't save the picture: {e}"))?;
        crate::jobs::deliver(&tmp, &dir, &crate::jobs::safe_stem(&name), &ext).inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })
    })
}

/// The page's PNG as the file type asked for (PNG, JPG and WebP come from the page as they are). BMP drops the
/// see-through areas (most programs ignore them there); a picture with none is saved without them in TIFF and GIF too.
fn converted(png: Vec<u8>, ext: &str) -> Result<Vec<u8>, String> {
    use image::ImageFormat;
    let format = match ext {
        "bmp" => ImageFormat::Bmp,
        "tiff" => ImageFormat::Tiff,
        "gif" => ImageFormat::Gif,
        _ => return Ok(png),
    };
    let failed = |e: image::ImageError| format!("Couldn't make the {} file: {e}", ext.to_uppercase());
    let picture = image::load_from_memory_with_format(&png, ImageFormat::Png).map_err(failed)?;
    let rgba = picture.to_rgba8();
    let clear = rgba.pixels().any(|p| p.0[3] < 255);
    let picture = match format {
        ImageFormat::Gif => image::DynamicImage::ImageRgba8(dithered(rgba)),
        _ if clear && format != ImageFormat::Bmp => image::DynamicImage::ImageRgba8(rgba),
        _ => image::DynamicImage::ImageRgb8(picture.to_rgb8()),
    };
    let mut out = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut out, format).map_err(failed)?;
    Ok(out.into_inner())
}

/// GIF's 256 colours picked from the picture, the rounding error spread in fine dots (Floyd-Steinberg) so shading
/// doesn't turn into patches. GIF has no half see-through: under half becomes clear, the rest solid. Never more than
/// 256 colours in all, so the GIF writer keeps them as they are instead of picking its own.
fn dithered(mut rgba: image::RgbaImage) -> image::RgbaImage {
    let clear: Vec<bool> = rgba.pixels().map(|p| p.0[3] < 128).collect();
    let solid: Vec<u8> = rgba.pixels().zip(&clear).filter(|(_, c)| !**c).flat_map(|(p, _)| [p.0[0], p.0[1], p.0[2], 255]).collect();
    let all_clear = solid.is_empty();
    // One place left for the clear colour when there is one.
    let colours = color_quant::NeuQuant::new(10, if clear.contains(&true) { 255 } else { 256 }, if all_clear { &[0, 0, 0, 255] } else { &solid });
    // Clear pixels take a colour of the set, so they pass on no error of their own.
    let filler = colours.lookup(0).unwrap_or([0, 0, 0, 255]);
    for (p, &c) in rgba.pixels_mut().zip(&clear) {
        p.0 = if c { [filler[0], filler[1], filler[2], 255] } else { [p.0[0], p.0[1], p.0[2], 255] };
    }
    // Floyd-Steinberg reaches a pixel to the right and one below: a 1 px wide or tall picture just takes the nearest.
    if rgba.width() > 1 && rgba.height() > 1 {
        image::imageops::dither(&mut rgba, &colours);
    } else {
        rgba.pixels_mut().for_each(|p| colours.map_pixel(&mut p.0));
    }
    for (p, &c) in rgba.pixels_mut().zip(&clear) {
        p.0[3] = if c { 0 } else { 255 };
    }
    rgba
}

/// The longest voice-over take accepted: about 5 hours at the recorder's 128 kbit/s.
const MAX_VOICE_BYTES: usize = 300_000_000;

/// Saves a voice-over take into the export folder as an .m4a and opens it for the editor. The take is the window's
/// recorder output (WebM/Opus) sent as the raw request body; that WebM has no length written in it, so FFmpeg makes a
/// plain AAC file that every player (and the editor) reads.
#[tauri::command]
pub async fn save_voice(
    app: AppHandle,
    opened: tauri::State<'_, crate::local::OpenedFiles>,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(take) = request.body() else {
        return Err("Couldn't save the recording.".into());
    };
    // WebM starts with the EBML header.
    if take.len() > MAX_VOICE_BYTES || !take.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Err("Couldn't save the recording.".into());
    }
    let dir = crate::jobs::output_dir(&app)?;
    let id = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    // FFmpeg works in Craftora's own folder (Controlled folder access blocks it in Videos); Craftora moves the take in.
    let work = crate::jobs::work_root(&app)?;
    let raw = work.join(format!(".craftora-voice-{id}.webm"));
    let made = work.join(format!(".craftora-voice-{id}.m4a"));
    std::fs::write(&raw, take).map_err(|e| format!("Couldn't save the recording: {e}"))?;
    let (input, output) = (raw.to_string_lossy().into_owned(), made.to_string_lossy().into_owned());
    let args = ["-hide_banner", "-loglevel", "error", "-y", "-i", &input, "-vn", "-c:a", "aac", "-b:a", "192k", &output];
    let result = crate::engine::run_to_end(&app, crate::engine::FFMPEG, &args).await;
    let _ = std::fs::remove_file(&raw);
    if !result.is_ok_and(|out| out.status.success()) {
        let _ = std::fs::remove_file(&made);
        return Err("Couldn't save the recording.".into());
    }
    let saved = crate::jobs::deliver(&made, &dir, "Voice-over", "m4a");
    // Gone already when it was moved; left behind when it was copied to another drive.
    let _ = std::fs::remove_file(&made);
    let saved = saved?;
    let normalized = crate::local::normalize(&saved)?;
    crate::local::allow_preview(&app, &normalized)?;
    opened.allow(normalized.clone());
    Ok(normalized.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{Place, converted, deleted_files, image_kind, is_media, list_at, on_screen, project_entries, settings_at, texts_in, write_json};

    #[test]
    fn plays_and_deletes_every_kind_of_file_it_exports() {
        for name in ["a.mp4", "a.mkv", "a.gif", "a.mp3", "a.wav", "a.flac", "a.png", "a.JPG", "a.webp", "a.bmp", "a.tiff"] {
            assert!(is_media(std::path::Path::new(name)), "{name}");
        }
        assert!(!is_media(std::path::Path::new("a.exe")));
    }

    #[test]
    fn a_damaged_history_is_set_aside_not_written_over() {
        let dir = std::env::temp_dir().join(format!("craftora-history-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("history.json");
        assert_eq!(list_at(&path), Ok(None));
        for damaged in [&b"[{\"id\":"[..], &b"\xff\xfe"[..]] {
            std::fs::write(&path, damaged).unwrap();
            assert_eq!(list_at(&path), Ok(None));
            write_json(&path, "[1]").unwrap();
            let kept: Vec<Vec<u8>> = std::fs::read_dir(&dir).unwrap().flatten().filter(|e| e.file_name() != "history.json").map(|e| std::fs::read(e.path()).unwrap()).collect();
            assert!(kept.iter().any(|k| k == damaged), "{kept:?}");
        }
        assert_eq!(list_at(&path).unwrap().as_deref(), Some("[1]"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn makes_bmp_tiff_and_gif_from_the_pages_png() {
        let png = |clear: bool| {
            let mut picture = image::RgbaImage::from_pixel(4, 3, image::Rgba([200, 40, 30, 255]));
            if clear {
                picture.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
            }
            let mut out = std::io::Cursor::new(Vec::new());
            picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
            out.into_inner()
        };
        for (ext, format) in [("bmp", image::ImageFormat::Bmp), ("tiff", image::ImageFormat::Tiff), ("gif", image::ImageFormat::Gif)] {
            assert!(image_kind(ext, &png(true)), "{ext} accepts the page's PNG");
            let made = converted(png(true), ext).unwrap();
            assert_eq!(image::guess_format(&made).unwrap(), format);
            let back = image::load_from_memory(&made).unwrap().to_rgba8();
            assert_eq!(back.dimensions(), (4, 3));
            let [r, g, b, _] = back.get_pixel(2, 1).0;
            assert!(r.abs_diff(200) < 8 && g.abs_diff(40) < 8 && b.abs_diff(30) < 8, "{ext} keeps the colour");
            // BMP has no see-through; TIFF and GIF keep the clear corner, and an opaque picture stays opaque.
            assert_eq!(back.get_pixel(0, 0).0[3], if ext == "bmp" { 255 } else { 0 }, "{ext} corner");
            let solid = image::load_from_memory(&converted(png(false), ext).unwrap()).unwrap();
            assert!(!solid.color().has_alpha() || solid.to_rgba8().pixels().all(|p| p.0[3] == 255), "{ext} solid");
        }
        assert!(!image_kind("gif", b"GIF89a not from the page"));
    }

    #[test]
    fn a_gif_dithers_shading_into_its_256_colours() {
        let png = |w: u32, h: u32| {
            // Far more than 256 colours, a see-through strip on the left.
            let picture = image::RgbaImage::from_fn(w, h, |x, y| image::Rgba([(x * 255 / w) as u8, (y * 255 / h) as u8, 120, if x < 10 { 0 } else { 255 }]));
            let mut out = std::io::Cursor::new(Vec::new());
            picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
            (picture, out.into_inner())
        };
        let (before, made) = png(300, 200);
        let gif = converted(made, "gif").unwrap();
        let after = image::load_from_memory(&gif).unwrap().to_rgba8();
        assert!((0..10).all(|x| after.get_pixel(x, 50).0[3] == 0), "the strip stays clear");
        // Dots, not patches: each 10 x 10 block mixes several colours of the set and keeps its average colour.
        let block = |x0: u32, y0: u32| (0..10).flat_map(move |y| (0..10).map(move |x| (x0 + x, y0 + y)));
        let mean = |p: &image::RgbaImage, x0: u32, y0: u32, c: usize| block(x0, y0).map(|(x, y)| p.get_pixel(x, y).0[c] as f64).sum::<f64>() / 100.0;
        for (x, y) in [(40, 20), (150, 100), (280, 180)] {
            let mixed: std::collections::HashSet<[u8; 4]> = block(x, y).map(|(x, y)| after.get_pixel(x, y).0).collect();
            assert!(mixed.len() > 1, "block {x},{y} is one flat patch");
            for c in 0..3 {
                assert!((mean(&before, x, y, c) - mean(&after, x, y, c)).abs() < 6.0, "block {x},{y} channel {c}");
            }
        }
        // A 1 px wide picture has no neighbour to spread to.
        assert!(converted(png(1, 400).1, "gif").is_ok());
    }

    #[test]
    fn a_damaged_project_is_listed_not_hidden() {
        let dir = std::env::temp_dir().join(format!("craftora-projects-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("good.json"), r#"{"name": "Trip", "savedAt": 5, "clips": 2}"#).unwrap();
        std::fs::write(dir.join("bad.json"), "{ cut off").unwrap();
        std::fs::write(dir.join("half.tmp"), "{").unwrap();
        let list = project_entries(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let summary: Vec<_> = list.iter().map(|p| (p.id.as_str(), p.name.as_str(), p.broken)).collect();
        // The damaged one is dated by its file (now), so it comes first; a half-written save isn't a project.
        assert_eq!(summary, [("bad", "Damaged project", true), ("good", "Trip", false)]);
        assert!(list[0].saved_at > 1e12);
    }

    #[test]
    fn a_window_place_opens_only_on_a_screen_still_there() {
        let screens = [(0, 0, 1920, 1080), (1920, 0, 1366, 768)];
        let place = |x, y, width, height| Place { x, y, width, height, maximized: false };
        assert_eq!(on_screen(place(100, 50, 1440, 900), &screens), Some(place(100, 50, 1440, 900)));
        // On the second screen, larger than it: shrunk to fit.
        assert_eq!(on_screen(place(2000, 10, 1600, 900), &screens), Some(place(2000, 10, 1366, 768)));
        // Its screen unplugged, or only a sliver left on one: opened as at first.
        assert_eq!(on_screen(place(4000, 10, 1200, 800), &screens), None);
        assert_eq!(on_screen(place(-1300, 10, 1400, 800), &screens), None);
        // Never seen un-maximized.
        assert_eq!(on_screen(Place { maximized: true, ..Place::default() }, &screens), None);
    }

    #[test]
    fn a_broken_list_is_kept_aside_not_lost() {
        let dir = std::env::temp_dir().join(format!("craftora-list-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("media-library.json");
        assert_eq!(list_at(&path), Ok(None));
        std::fs::write(&path, r#"[{"path": "a.mp4"}]"#).unwrap();
        assert_eq!(list_at(&path).unwrap().as_deref(), Some(r#"[{"path": "a.mp4"}]"#));
        std::fs::write(&path, "[{ cut off").unwrap();
        let broken = list_at(&path);
        let aside: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(broken, Ok(None));
        assert!(aside.len() == 1 && aside[0].starts_with("media-library.broken-"), "{aside:?}");
    }

    #[test]
    fn a_broken_settings_file_is_kept_aside_not_lost() {
        let dir = std::env::temp_dir().join(format!("craftora-settings-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"prefsVersion": 1, "prefs": {"craftora.colour": "light"}, "proxy": "http://a:1"}"#).unwrap();
        let read = settings_at(&path).unwrap();
        assert_eq!((read.prefs_version, read.prefs["craftora.colour"].as_str(), read.proxy.as_deref()), (1, Some("light"), Some("http://a:1")));
        // Cut off, empty, and not even text (that one was written over with the defaults).
        for damaged in [&b"{ not json"[..], &b""[..], &b"{\"proxy\":\"\xff\xfe"[..]] {
            std::fs::write(&path, damaged).unwrap();
            let broken = settings_at(&path).unwrap();
            assert!(broken.prefs.is_empty() && broken.prefs_version == 0);
            let aside: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| (e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).unwrap())).collect();
            assert!(aside.iter().all(|(name, _)| name.starts_with("settings.broken-")) && aside.iter().any(|(_, kept)| kept == damaged), "{aside:?}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn settings_from_0_7_1_are_kept() {
        let dir = std::env::temp_dir().join(format!("craftora-old-settings-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        std::fs::write(&path, r#"{"outputDir": "D:\\Out", "downloadsDir": "D:\\Down", "proxy": "http://a:1", "blockAds": false}"#).unwrap();
        let read = settings_at(&path).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!((read.output_dir.as_deref(), read.downloads_dir.as_deref()), (Some("D:\\Out"), Some("D:\\Down")));
        assert_eq!((read.proxy.as_deref(), read.block_ads, read.prefs_version), (Some("http://a:1"), Some(false), 0));
    }

    /// Another program holding the file: a moment is waited out; longer is an error, and the file stays as it was.
    #[cfg(windows)]
    #[test]
    fn a_file_in_use_is_waited_for_and_never_lost() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("craftora-busy-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        write_json(&path, r#"{"proxy": "http://a:1"}"#).unwrap();
        let hold = || std::fs::OpenOptions::new().read(true).share_mode(0).open(&path).unwrap();
        let held = hold();
        assert!(settings_at(&path).is_err() && list_at(&path).is_err());
        assert!(write_json(&path, "{}").is_err() && !dir.join("settings.tmp").exists());
        drop(held);
        assert_eq!(settings_at(&path).unwrap().proxy.as_deref(), Some("http://a:1"));
        let held = hold();
        let scan = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            drop(held);
        });
        write_json(&path, r#"{"proxy": "http://b:2"}"#).unwrap();
        scan.join().unwrap();
        assert_eq!(settings_at(&path).unwrap().proxy.as_deref(), Some("http://b:2"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn files_kept_in_the_media_library_count_as_used() {
        let dir = std::env::temp_dir().join(format!("craftora-texts-test-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("projects")).unwrap();
        assert_eq!(texts_in(&dir), Some(vec![]));
        std::fs::write(dir.join("projects").join("a.json"), "in-project.mp4").unwrap();
        std::fs::write(dir.join("library-folders.json"), r#"{"collections": [{"paths": ["C:\\sources\\collected.mp4"]}]}"#).unwrap();
        std::fs::write(dir.join("media-library.json"), r#"[{"path": "C:\\sources\\starred.mp4", "saved": true}, {"path": "C:\\sources\\used-once.mp4"}]"#).unwrap();
        let texts = texts_in(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let used = |name: &str| texts.iter().any(|t| t.contains(name));
        assert!(used("in-project.mp4") && used("collected.mp4") && used("starred.mp4") && !used("used-once.mp4"));
    }

    #[test]
    fn counts_only_files_gone_from_a_folder_still_there() {
        let dir = std::env::temp_dir().join(format!("craftora-deleted-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let kept = dir.join("kept.mp4");
        std::fs::write(&kept, b"x").unwrap();
        let gone = dir.join("gone.mp4");
        let unplugged = dir.join("no-such-drive").join("clip.mp4");
        let paths = [&kept, &gone, &unplugged].map(|p| p.to_string_lossy().into_owned());
        let deleted = deleted_files(paths.to_vec());
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(deleted, [paths[1].clone()]);
    }
}
