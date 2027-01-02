//! Export jobs: shared plumbing (progress events, cancelling, yt-dlp downloads) and the
//! fast path for a single untouched cut. Whole timelines render in `project.rs`.

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};

use crate::engine::{ffmpeg_dir, last_error, FFMPEG, YT_DLP};
use crate::local::{normalize, OpenedFiles};

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Output {
    Video,
    Audio,
    /// One still picture (the Image editor); timeline renders only.
    Image,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Container {
    Mp4,
    Mkv,
    Gif,
    Mp3,
    Wav,
    Flac,
    Png,
    Jpg,
}

impl Container {
    pub(crate) fn ext(self) -> &'static str {
        match self {
            Container::Mp4 => "mp4",
            Container::Mkv => "mkv",
            Container::Gif => "gif",
            Container::Mp3 => "mp3",
            Container::Wav => "wav",
            Container::Flac => "flac",
            Container::Png => "png",
            Container::Jpg => "jpg",
        }
    }
    pub(crate) fn is_video(self) -> bool {
        matches!(self, Container::Mp4 | Container::Mkv | Container::Gif)
    }
    pub(crate) fn is_image(self) -> bool {
        matches!(self, Container::Png | Container::Jpg)
    }
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum CutMode {
    Fast,
    Precise,
}

/// A single untouched cut: one source, no edits. yt-dlp downloads just the section
/// (links), or FFmpeg copies it without re-encoding (files on this PC).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSpec {
    id: String,
    url: String,
    /// yt-dlp format selector, as returned by `fetch_media`.
    format: String,
    output: Output,
    container: Container,
    start: f64,
    end: f64,
    duration: f64,
    cut_mode: CutMode,
    file_name: String,
    /// `url` is a file on this PC (opened via `open_local`).
    #[serde(default)]
    local: bool,
    /// The folder picked for this export in the Export window; the usual save folder when absent.
    #[serde(default)]
    dir: Option<String>,
}

impl JobSpec {
    /// The whole link or file, not a part of it.
    fn whole(&self) -> bool {
        self.start <= 0.05 && self.end >= self.duration - 0.05
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub(crate) enum JobEvent {
    Progress {
        id: String,
        phase: &'static str,
        /// 0–100, or None while the total is unknown.
        percent: Option<f64>,
        downloaded_bytes: Option<f64>,
        total_bytes: Option<f64>,
        speed_bps: Option<f64>,
        eta_seconds: Option<f64>,
    },
    Done {
        id: String,
        path: String,
        size_bytes: u64,
    },
    Failed {
        id: String,
        message: String,
    },
    Cancelled {
        id: String,
    },
    /// A download stopped by `pause_job`: what it saved waits in its working folder.
    Paused {
        id: String,
    },
}

/// Jobs currently running, so they can be cancelled.
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Running>>);

#[derive(Default)]
struct Running {
    /// Usually one process; Smooth slow-mo runs several side by side (project.rs).
    children: Vec<CommandChild>,
    cancelled: bool,
    paused: bool,
}

impl Jobs {
    /// Starts tracking a job; false when a job with this id is already running.
    pub(crate) fn register(&self, id: &str) -> bool {
        let mut jobs = self.0.lock().unwrap();
        if jobs.contains_key(id) {
            return false;
        }
        jobs.insert(id.to_string(), Running::default());
        true
    }

    /// Keeps the running process so it can be killed. Returns the child back
    /// when the job was cancelled or paused before the process started.
    pub(crate) fn attach(&self, id: &str, child: CommandChild) -> Option<CommandChild> {
        let mut jobs = self.0.lock().unwrap();
        match jobs.get_mut(id) {
            Some(job) if !job.cancelled && !job.paused => {
                job.children.push(child);
                None
            }
            _ => Some(child),
        }
    }

    /// Forgets a finished process so its old PID is never killed later.
    pub(crate) fn detach(&self, id: &str, pid: u32) {
        if let Some(job) = self.0.lock().unwrap().get_mut(id) {
            job.children.retain(|c| c.pid() != pid);
        }
    }

    pub(crate) fn is_cancelled(&self, id: &str) -> bool {
        self.0.lock().unwrap().get(id).is_none_or(|j| j.cancelled)
    }

    fn cancel(&self, id: &str) -> bool {
        let children = {
            let mut jobs = self.0.lock().unwrap();
            let Some(job) = jobs.get_mut(id) else { return false };
            job.cancelled = true;
            std::mem::take(&mut job.children)
        };
        for child in children {
            kill_tree(child);
        }
        true
    }

    /// Asks a recording's FFmpeg to finish ("q"), so it closes its files and the job ends
    /// normally with what it saved. `cancel` instead throws the work away.
    pub(crate) fn stop(&self, id: &str) -> bool {
        let mut jobs = self.0.lock().unwrap();
        let Some(job) = jobs.get_mut(id) else { return false };
        // Every process is asked (not `any`, which would stop at the first).
        job.children.iter_mut().map(|child| child.write(b"q").is_ok()).collect::<Vec<_>>().contains(&true)
    }

    /// Stops a download but keeps what it saved, to continue later (`pause_job`).
    fn pause(&self, id: &str) -> bool {
        let children = {
            let mut jobs = self.0.lock().unwrap();
            let Some(job) = jobs.get_mut(id) else { return false };
            job.paused = true;
            std::mem::take(&mut job.children)
        };
        for child in children {
            kill_tree(child);
        }
        true
    }

    /// Whether any job but this one is running.
    pub(crate) fn others(&self, id: &str) -> bool {
        self.0.lock().unwrap().keys().any(|other| other != id)
    }

    /// Stops every running process of a job without cancelling or pausing the job itself.
    pub(crate) fn kill_children(&self, id: &str) {
        let children = self
            .0
            .lock()
            .unwrap()
            .get_mut(id)
            .map(|j| std::mem::take(&mut j.children))
            .unwrap_or_default();
        for child in children {
            kill_tree(child);
        }
    }

    pub(crate) fn is_paused(&self, id: &str) -> bool {
        self.0.lock().unwrap().get(id).is_some_and(|j| j.paused)
    }

    /// Forgets the job; returns whether it had been cancelled, and whether paused.
    pub(crate) fn finish(&self, id: &str) -> (bool, bool) {
        self.0.lock().unwrap().remove(id).map_or((false, false), |j| (j.cancelled, j.paused))
    }
}

/// Stops a process and everything it started: yt-dlp runs FFmpeg itself, and killing only
/// yt-dlp would leave FFmpeg writing (and locking) files.
fn kill_tree(child: CommandChild) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &child.pid().to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    let _ = child.kill();
}

/// Runs `work` in the background and reports how it ended as a `job-event`.
pub(crate) fn spawn_job(
    app: AppHandle,
    id: String,
    work: impl Future<Output = Result<PathBuf, String>> + Send + 'static,
) -> Result<(), String> {
    // Already running: a download the window handed over before it closed (background.rs) and asks for again now
    // it's open. Its progress and end arrive as usual; a second copy would download the same file twice.
    if !app.state::<Jobs>().register(&id) {
        return Ok(());
    }
    tauri::async_runtime::spawn(async move {
        let result = work.await;
        let (cancelled, paused) = app.state::<Jobs>().finish(&id);
        let event = match result {
            _ if cancelled => JobEvent::Cancelled { id },
            _ if paused => JobEvent::Paused { id },
            Ok(path) => {
                let size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                JobEvent::Done { id, path: path.to_string_lossy().into_owned(), size_bytes }
            }
            Err(message) => JobEvent::Failed { id, message },
        };
        let _ = app.emit("job-event", event);
    });
    Ok(())
}

/// Starts a single untouched cut; progress arrives as `job-event` events.
#[tauri::command]
pub async fn start_job(app: AppHandle, spec: JobSpec) -> Result<(), String> {
    if spec.end <= spec.start || spec.start < 0.0 {
        return Err("The clip range is empty.".into());
    }
    if (spec.output == Output::Video) != spec.container.is_video() || spec.output == Output::Image || spec.container.is_image() {
        return Err("That file type doesn't match the output.".into());
    }
    if spec.local {
        if spec.output != Output::Video || spec.cut_mode != CutMode::Fast {
            return Err("Files on this PC are re-encoded by the timeline renderer.".into());
        }
        let opened = app.state::<OpenedFiles>();
        if !normalize(Path::new(&spec.url)).is_ok_and(|p| opened.contains(&p)) {
            return Err("Open the file again; Craftora only works on files you've opened.".into());
        }
    } else if !is_web_link(&spec.url) {
        return Err("Only web links can be downloaded.".into());
    }
    if !spec.local {
        crate::background::track(&app, &spec.id, &spec.file_name, false);
    }
    let task_app = app.clone();
    spawn_job(app, spec.id.clone(), async move { run_simple(&task_app, &spec).await })
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, jobs: State<'_, Jobs>, id: String) -> bool {
    let running = jobs.cancel(&id);
    // One that runs says it's cancelled when it has stopped; a paused export has nothing left to say it.
    if !running {
        crate::background::untrack(&app, &id);
    }
    running
}

/// Pauses a job; starting a download of a whole link again with the same id continues it, even
/// after Craftora was closed.
#[tauri::command]
pub fn pause_job(jobs: State<'_, Jobs>, id: String) -> bool {
    jobs.pause(&id)
}

/// Throws away what a paused download (or a paused copy of a link, live.rs) saved (cancelling it from the queue).
#[tauri::command]
pub fn discard_download(app: AppHandle, id: String) -> Result<(), String> {
    crate::live::discard(&app, &id);
    crate::background::untrack(&app, &id);
    let work = work_root(&app)?.join(format!("{WORK_PREFIX}{}", safe_stem(&id)));
    match std::fs::remove_dir_all(&work) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't remove the paused download: {e}")),
        _ => Ok(()),
    }
}

pub(crate) fn is_web_link(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

/// The save folder the user chose, or `Videos\Craftora` (created on first use).
pub(crate) fn output_dir(app: &AppHandle) -> Result<PathBuf, String> {
    crate::store::chosen_output_dir(app).map_or_else(|| videos_dir(app), Ok)
}

/// Where a finished file goes when it can't be saved where it should: the backup folder from Settings, else `Videos\Craftora`.
pub(crate) fn backup_dir(app: &AppHandle) -> Result<PathBuf, String> {
    crate::store::chosen_backup_dir(app).map_or_else(|| videos_dir(app), Ok)
}

/// Makes a folder to save in, unless it's there. `create_dir_all` asks Windows to make it either way, and for that alone
/// Windows Security (Controlled folder access) warned at every start that Craftora was blocked from making changes.
fn make_dir(dir: &Path) -> Result<(), String> {
    if dir.is_dir() { Ok(()) } else { std::fs::create_dir_all(dir).map_err(|e| save_error(dir, &e)) }
}

/// `Videos\Craftora`.
fn videos_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .video_dir()
        .map_err(|e| format!("Couldn't find your Videos folder: {e}"))?
        .join("Craftora");
    make_dir(&dir)?;
    Ok(dir)
}

/// Where an export goes: the folder picked for it in the Export window (it must still be there: a USB drive may
/// be gone), else the usual save folder.
pub(crate) fn export_dir(app: &AppHandle, picked: Option<&str>) -> Result<PathBuf, String> {
    picked.map_or_else(|| output_dir(app), picked_dir)
}

fn picked_dir(dir: &str) -> Result<PathBuf, String> {
    crate::folders::ready(Path::new(dir)).ok_or_else(|| format!("The folder {dir} isn't there any more. Pick another one in the Export window."))
}

/// Why saving into `dir` failed. Windows Security's Controlled folder access answers "access
/// denied" in Videos, Documents… to apps it doesn't know, and says so only in a notification.
pub(crate) fn save_error(dir: &Path, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!(
            "Windows blocked Craftora from saving to {}. In Windows Security, open Virus & threat protection → \
             Ransomware protection → Allow an app through Controlled folder access and add Craftora, or choose \
             another save folder in Settings.",
            dir.display()
        )
    } else if e.kind() == std::io::ErrorKind::StorageFull {
        format!("There's no room left on the disk for {}. Delete some files from it, then try again.", dir.display())
    } else {
        format!("Couldn't save the file to {}: {e}", dir.display())
    }
}

const DISK_FULL: &str = "This PC's disk is full. Delete some files, then try again.";

/// Why Craftora couldn't save one of its own files (projects, settings, parts of a recording).
pub(crate) fn couldnt_save(e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::StorageFull { DISK_FULL.into() } else { format!("Couldn't save: {e}") }
}

/// A file stem from a title or a name the user typed, never empty. Spaces and accents stay; what
/// Windows refuses goes (`\ / : * ? " < > |`, control characters, trailing dots, names like CON), and
/// so does `%`, which yt-dlp's output template would read. A short extension (".mp4") is dropped.
pub(crate) fn safe_stem(name: &str) -> String {
    let stem = match name.rsplit_once('.') {
        Some((stem, ext)) if (1..=4).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric()) => stem,
        _ => name,
    };
    let clean: String = stem.chars().filter(|c| !c.is_control() && !r#"\/:*?"<>|%"#.contains(*c)).take(80).collect();
    let clean = clean.trim_matches([' ', '.']);
    let upper = clean.to_ascii_uppercase();
    let device = ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str())
        || (upper.len() == 4 && (upper.starts_with("COM") || upper.starts_with("LPT")) && upper.ends_with(|c: char| c.is_ascii_digit()));
    match clean {
        "" => "clip".into(),
        _ if device => format!("{clean}_"),
        _ => clean.to_string(),
    }
}

/// Where jobs work: Craftora's own app data, which Controlled folder access doesn't guard. So
/// FFmpeg and yt-dlp never write into Videos or Documents (Windows blocked each of them there);
/// only Craftora itself does, moving finished files in (`deliver`).
pub(crate) fn work_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| format!("Couldn't find Craftora's data folder: {e}"))?.join("work");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create a working folder: {e}"))?;
    Ok(dir)
}

/// A job's private working folder, `.craftora-<id>` in `work_root`. Removed when the job ends;
/// leftovers from a crash are removed at the next start (`clean_work_dirs`).
pub(crate) fn work_dir(app: &AppHandle, job_id: &str) -> Result<PathBuf, String> {
    let work = work_root(app)?.join(format!("{WORK_PREFIX}{}", safe_stem(job_id)));
    std::fs::create_dir_all(&work).map_err(|e| format!("Couldn't create a working folder: {e}"))?;
    Ok(work)
}

const WORK_PREFIX: &str = ".craftora-";
/// In a download's working folder until it finishes, fails or is cancelled: kept at startup
/// (`clean_work_dirs`), so a download paused, or stopped by closing Craftora, goes on next time.
const PAUSED_MARK: &str = "paused";

/// Moves a finished file from the working folder into `dir` as `stem.ext`, or
/// `stem (2).ext`… if that's taken. The name is claimed only now, when the file is complete,
/// so two exports never share a name and nothing already in the folder is ever replaced.
pub(crate) fn deliver(finished: &Path, dir: &Path, stem: &str, ext: &str) -> Result<PathBuf, String> {
    for n in 1..10_000 {
        let path = if n == 1 { dir.join(format!("{stem}.{ext}")) } else { dir.join(format!("{stem} ({n}).{ext}")) };
        // create_new fails if the name exists, so this claims it atomically.
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(placeholder) => {
                drop(placeholder);
                let moved = std::fs::rename(finished, &path).or_else(|_| std::fs::copy(finished, &path).map(|_| ()));
                return match moved {
                    Ok(()) => Ok(path),
                    Err(e) => {
                        let _ = std::fs::remove_file(&path);
                        Err(save_error(dir, &e))
                    }
                };
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(save_error(dir, &e)),
        }
    }
    Err("There are too many files with this name in the export folder.".into())
}

/// `deliver` at the end of a job, which may have run for hours: `dir` is followed if it was renamed and made again if it
/// was deleted, and the file goes in the backup folder when it can't be saved there at all.
pub(crate) fn deliver_late(app: &AppHandle, finished: &Path, dir: &Path, stem: &str, ext: &str) -> Result<PathBuf, String> {
    let saved = crate::folders::ready(dir).ok_or_else(|| format!("The folder {} isn't there any more.", dir.display())).and_then(|now| deliver(finished, &now, stem, ext));
    if saved.is_err()
        && let Some((path, backup)) = [backup_dir(app), videos_dir(app)].into_iter().flatten().filter(|d| d != dir).find_map(|d| Some((deliver(finished, &d, stem, ext).ok()?, d)))
    {
        crate::folders::saved_elsewhere(dir, &backup);
        return Ok(path);
    }
    saved
}

/// Marks a working folder to stay when Craftora starts again (`clean_work_dirs`).
pub(crate) fn keep_work(work: &Path) -> &Path {
    let _ = std::fs::write(work.join(PAUSED_MARK), b"");
    work
}

/// Ends the message of a finished file that couldn't be saved anywhere: its working folder stays (`clear_parts`).
const KEPT: &str = "The finished file is kept: pick another save folder, then press Retry.";

/// Removes working folders left behind when Craftora was closed during an export or a
/// download. Called at startup, when nothing can be running.
pub(crate) fn clean_work_dirs(app: &AppHandle) {
    // Before 0.4.1 jobs worked in the save folders; nothing resumes from there any more.
    let earlier = [output_dir(app), downloads_dir(app)].into_iter().flatten().map(|dir| (dir, false));
    for (dir, keep_paused) in earlier.chain(work_root(app).map(|dir| (dir, true))) {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let is_ours = entry.file_name().to_string_lossy().starts_with(WORK_PREFIX);
            let paused = keep_paused && entry.path().join(PAUSED_MARK).exists();
            if is_ours && entry.file_type().is_ok_and(|t| t.is_dir()) {
                if paused {
                    clean_answers(&entry.path());
                } else {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
    }
}

/// yt-dlp's answers in the working folder of a download that goes on later (`download_once` deletes its own, unless
/// Craftora was ended meanwhile): they can hold cookies, and the download reads its page again anyway.
fn clean_answers(work: &Path) {
    for entry in std::fs::read_dir(work).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().ends_with(ANSWER_FILE) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// The downloads folder the user chose, or `Downloads` in the save folder (`Videos\Craftora\Downloads`
/// by default): whole links downloaded to edit like files on this PC, and live recordings.
pub(crate) fn downloads_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(dir) = crate::store::chosen_downloads_dir(app) {
        return Ok(dir);
    }
    let out = output_dir(app)?;
    // A save folder that is itself called Downloads isn't given another one inside.
    let dir = if out.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Downloads")) { out } else { out.join("Downloads") };
    make_dir(&dir)?;
    Ok(dir)
}

/// Gives a finished download in the Downloads folder the name the user chose (never replacing
/// another file: "name (2)" if it's taken). Returns its new path.
#[tauri::command]
pub fn rename_download(app: AppHandle, path: String, name: String) -> Result<String, String> {
    let dir = std::fs::canonicalize(downloads_dir(&app)?).map_err(|e| e.to_string())?;
    let file = std::fs::canonicalize(&path).map_err(|_| "That download isn't there any more.".to_string())?;
    if file.parent() != Some(dir.as_path()) || !file.is_file() {
        return Err("Only files in the Downloads folder can be renamed here.".into());
    }
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_string();
    let stem = safe_stem(&format!("{name}.{ext}"));
    if file.file_stem().and_then(|s| s.to_str()) == Some(stem.as_str()) {
        return Ok(path);
    }
    // `deliver` claims a free name, then moves the file there.
    let renamed = deliver(&file, &dir, &stem, &ext)?;
    // Without the `\\?\` prefix canonicalize adds, so the path reads like the others.
    Ok(renamed.to_string_lossy().trim_start_matches(r"\\?\").to_string())
}

/// The Downloads folder and the finished downloads in it, newest first (the Downloads page).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Downloads {
    folder: String,
    files: Vec<DownloadedFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedFile {
    name: String,
    path: String,
    size_bytes: u64,
    /// Milliseconds since 1970.
    modified_ms: u64,
}

#[tauri::command]
pub fn list_downloads(app: AppHandle) -> Result<Downloads, String> {
    let dir = downloads_dir(&app)?;
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("Couldn't read {}: {e}", dir.display()))?;
    // Working folders of downloads in progress (and other hidden files) aren't finished downloads.
    let mut files: Vec<DownloadedFile> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()) && !e.file_name().to_string_lossy().starts_with('.') && !is_hidden(e))
        .filter_map(|e| {
            let meta = e.metadata().ok()?;
            let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
            Some(DownloadedFile {
                name: e.file_name().to_string_lossy().into_owned(),
                path: e.path().to_string_lossy().into_owned(),
                size_bytes: meta.len(),
                modified_ms: modified.as_millis() as u64,
            })
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.modified_ms));
    Ok(Downloads { folder: dir.to_string_lossy().into_owned(), files })
}

/// Files Windows marks hidden or system (desktop.ini, Thumbs.db), which it keeps in many folders.
#[cfg(windows)]
fn is_hidden(entry: &std::fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
    entry.metadata().is_ok_and(|m| m.file_attributes() & HIDDEN_OR_SYSTEM != 0)
}

#[cfg(not(windows))]
fn is_hidden(_: &std::fs::DirEntry) -> bool {
    false
}

/// A whole link to download before editing ("Download first").
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaDownload {
    id: String,
    url: String,
    /// yt-dlp format selector, as chosen for the picture (or the sound for audio-only links).
    format: String,
    title: String,
    #[serde(default)]
    audio_only: bool,
    /// Made only so an export can read the link: saved in Craftora's own folder, so the export
    /// folder gets just the edited video. The project still edits from it.
    #[serde(default)]
    for_export: bool,
    /// An export of several links: each video goes in a folder of this name where the export goes (`dir`, the folder
    /// picked in the Export window, else the usual one), where the user sees them arrive.
    folder: Option<String>,
    dir: Option<String>,
}

/// Where a download is saved. Its folder is made if it isn't there.
fn download_dir(app: &AppHandle, spec: &MediaDownload) -> Result<PathBuf, String> {
    match &spec.folder {
        Some(name) if spec.for_export => {
            let dir = export_dir(app, spec.dir.as_deref())?.join(safe_stem(name));
            make_dir(&dir)?;
            // Seen now, so it's followed if it's renamed before its video is in.
            crate::folders::ready(&dir);
            Ok(dir)
        }
        _ if spec.for_export => sources_dir(app),
        _ => downloads_dir(app),
    }
}

/// Where links downloaded only for an export are kept (`MediaDownload::for_export`).
/// `clean_sources` removes ones older than a day that no saved project or export uses.
fn sources_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| format!("Couldn't find Craftora's data folder: {e}"))?.join("sources");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create a folder for the video: {e}"))?;
    Ok(dir)
}

/// Deletes files in `sources` (links downloaded for an export) and `cutouts` (the Image editor's brush strokes and
/// cut-outs: each stroke saves a picture, kept while undo may need it) that are over 24 hours old and no longer used by
/// any saved project or export, nor kept by the user as a sticker or frame.
pub(crate) fn clean_sources(app: &AppHandle) {
    let dirs = [app.path().app_local_data_dir().map(|d| d.join("sources")), app.path().app_data_dir().map(|d| d.join("cutouts"))];
    for dir in dirs.into_iter().flatten() {
        clean_unused(app, &dir);
    }
}

fn clean_unused(app: &AppHandle, dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let Some(mut texts) = crate::store::project_texts(app) else { return };
    // The user's own stickers and frames are named only in the settings (`craftora.myStickers`, `craftora.myFrames`).
    match app.path().app_data_dir().map(|d| std::fs::read_to_string(d.join("settings.json"))) {
        Ok(Ok(settings)) => texts.push(settings),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {}
        _ => return,
    }
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > std::time::Duration::from_secs(24 * 3600));
        let name = entry.file_name();
        if entry.file_type().is_ok_and(|t| t.is_file()) && old && !still_used(&name.to_string_lossy(), &texts) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn still_used(name: &str, texts: &[String]) -> bool {
    let Ok(json) = serde_json::to_string(name) else { return true };
    let escaped = &json[1..json.len() - 1];
    escaped.is_empty() || texts.iter().any(|t| t.contains(escaped))
}

/// Downloads a whole link into the Downloads folder; the UI then opens it like a local file.
#[tauri::command]
pub async fn download_media(app: AppHandle, spec: MediaDownload) -> Result<(), String> {
    if !is_web_link(&spec.url) || spec.format.is_empty() {
        return Err("Only web links can be downloaded.".into());
    }
    crate::background::track(&app, &spec.id, &spec.title, false);
    let task_app = app.clone();
    spawn_job(app, spec.id.clone(), async move {
        let dir = download_dir(&task_app, &spec)?;
        // A paused download continues here: yt-dlp picks up the parts it already saved.
        let work = work_dir(&task_app, &spec.id)?;
        let _ = std::fs::write(work.join(PAUSED_MARK), b"");
        let request = Download {
            url: &spec.url,
            format: &spec.format,
            section: None,
            precise: false,
            // MP4 (or M4A) plays in the preview without a preview copy.
            target: if spec.audio_only { DownloadTarget::Audio("m4a") } else { DownloadTarget::Video("mp4") },
        };
        let mut downloaded = download(&task_app, &spec.id, &request, &work, "download").await;
        // After a restart Craftora no longer knows the site checks for bots: learn it again, once.
        if let Err(e) = &downloaded
            && crate::media::is_bot_check(e)
            && crate::signin::note_bot_check(&spec.url)
        {
            downloaded = download(&task_app, &spec.id, &request, &work, "download").await;
        }
        if let Ok(file) = &downloaded
            && let Err(e) = crate::scan::check_saved(&task_app, file).await
        {
            downloaded = Err(e);
        }
        if let Err(e) = &downloaded {
            crate::diag::note(format!("download {}: {e}", spec.url));
        }
        let result = match downloaded {
            Ok(file) => {
                let ext = file.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "mp4".into());
                deliver_late(&task_app, &file, &dir, &safe_stem(&format!("{}.{ext}", spec.title)), &ext).map_err(|e| format!("{e} {KEPT}"))
            }
            // Signed links (a pass in the address) stop working after a while.
            Err(e) if e.contains("401") || (e.contains("403") && e.contains(MISSING_PIECE)) => Err("This link has expired. Fetch its page again in Craftora to download it.".into()),
            Err(e) => Err(e),
        };
        if !task_app.state::<Jobs>().is_paused(&spec.id) {
            clear_parts(&work, &result);
        }
        if result.is_err() && spec.for_export && spec.folder.is_some() {
            // Cancelled or failed: the export's folder goes if nothing is in it (this never removes a full one).
            let _ = std::fs::remove_dir(&dir);
        }
        result
    })
}

/// Formats seconds for FFmpeg and yt-dlp arguments.
pub(crate) fn secs(t: f64) -> String {
    format!("{t:.3}")
}

async fn run_simple(app: &AppHandle, spec: &JobSpec) -> Result<PathBuf, String> {
    let dir = export_dir(app, spec.dir.as_deref())?;
    let work = work_dir(app, &spec.id)?;
    // A whole link goes on where it stopped, like `download_media`; FFmpeg cuts a part from the start again.
    let resumable = !spec.local && spec.whole();
    if resumable {
        let _ = std::fs::write(work.join(PAUSED_MARK), b"");
    }
    let result = run_simple_in(app, spec, &dir, &work).await;
    if !(resumable && app.state::<Jobs>().is_paused(&spec.id)) {
        clear_parts(&work, &result);
    }
    result
}

/// A download that ended: its working folder goes. After trouble at the website (a 503) what it saved stays for Retry
/// to go on from; without the mark, `clean_work_dirs` removes it when Craftora next starts. A finished file that couldn't
/// be saved is never deleted: Retry finds it there and only saves it.
fn clear_parts(work: &Path, result: &Result<PathBuf, String>) {
    match result {
        Err(e) if e.ends_with(KEPT) => {
            keep_work(work);
        }
        Err(e) if crate::media::is_network_hiccup(e) => {
            let _ = std::fs::remove_file(work.join(PAUSED_MARK));
        }
        _ => {
            let _ = std::fs::remove_dir_all(work);
        }
    }
}

async fn run_simple_in(app: &AppHandle, spec: &JobSpec, dir: &Path, work: &Path) -> Result<PathBuf, String> {
    let ext = spec.container.ext();
    let stem = safe_stem(&spec.file_name);
    let whole = spec.whole();

    if spec.local {
        // Stream copy: instant and lossless; the start lands on a keyframe.
        let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
        if !whole {
            args.extend(["-ss".into(), secs(spec.start), "-t".into(), secs(spec.end - spec.start)]);
        }
        args.extend(["-i".into(), spec.url.clone()]);
        args.extend(["-map", "0:v:0?", "-map", "0:a:0?", "-c", "copy", "-avoid_negative_ts", "make_zero"].map(String::from));
        if spec.container == Container::Mp4 {
            args.extend(["-movflags".into(), "+faststart".into()]);
        }
        let temp = work.join(format!("output.{ext}"));
        args.push(temp.to_string_lossy().into_owned());
        let clip = if whole { spec.duration } else { spec.end - spec.start };
        run_ffmpeg(app, &spec.id, args, clip, "cutting", None).await?;
        return deliver_late(app, &temp, dir, &stem, ext);
    }

    let request = Download {
        url: &spec.url,
        format: &spec.format,
        section: (!whole).then_some((spec.start, spec.end)),
        precise: spec.cut_mode == CutMode::Precise,
        target: match spec.output {
            Output::Video => DownloadTarget::Video(ext),
            // An image never gets here (`start_job` refuses it).
            Output::Audio | Output::Image => DownloadTarget::Audio(ext),
        },
    };
    let downloaded = download(app, &spec.id, &request, work, "download").await?;
    crate::scan::check_saved(app, &downloaded).await?;
    // yt-dlp picks the final extension (e.g. after merging or converting).
    let downloaded_ext = downloaded.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| ext.to_string());
    deliver_late(app, &downloaded, dir, &stem, &downloaded_ext).map_err(|e| format!("{e} {KEPT}"))
}

pub(crate) enum DownloadTarget<'a> {
    /// Merge picture and sound into this container.
    Video(&'a str),
    /// Extract the sound and convert it to this format.
    Audio(&'a str),
    /// Keep whatever the source provides (for further processing).
    Any,
}

pub(crate) struct Download<'a> {
    pub url: &'a str,
    pub format: &'a str,
    /// Only this part of the source, in seconds.
    pub section: Option<(f64, f64)>,
    /// Re-encode at the cut points so the section starts exactly where asked.
    pub precise: bool,
    pub target: DownloadTarget<'a>,
}

/// How yt-dlp ends when a piece of a stream won't come.
const MISSING_PIECE: &str = "unable to continue";

/// yt-dlp downloads (only the requested section of) a link into `dir/stem.<ext>`. Without a connection it waits, for as
/// long as it takes, and goes on from the parts in `dir`.
pub(crate) async fn download(app: &AppHandle, job_id: &str, request: &Download<'_>, dir: &Path, stem: &str) -> Result<PathBuf, String> {
    let jobs = app.state::<Jobs>();
    let mut skip_missing = false;
    loop {
        let downloaded = download_allowed(app, job_id, request, dir, stem, skip_missing).await;
        let Err(e) = &downloaded else { return downloaded };
        if crate::media::is_offline(e) {
            let _ = app.emit("job-event", progress_event(job_id, OFFLINE, None));
            for _ in 0..20 {
                if jobs.is_cancelled(job_id) || jobs.is_paused(job_id) {
                    return Err("Cancelled".into());
                }
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        } else if !skip_missing && e.contains("404") && e.contains(MISSING_PIECE) {
            // The site itself doesn't have this piece: the rest without it.
            // shortcut: from here on a dropped connection could leave out pieces too, as yt-dlp's switch covers both;
            // compare the length with the link's if such videos come out short.
            skip_missing = true;
        } else {
            return downloaded;
        }
    }
}

/// `progress_event`'s phase while a download can't reach its website.
const OFFLINE: &str = "offline";

async fn download_allowed(app: &AppHandle, job_id: &str, request: &Download<'_>, dir: &Path, stem: &str, skip_missing: bool) -> Result<PathBuf, String> {
    let downloaded = download_once(app, job_id, request, dir, stem, skip_missing).await;
    // Refused with the page alone (and not learned by the fetch or preview): once, with the page's Origin too.
    if let Err(e) = &downloaded
        && crate::media::is_refused(e)
        && let Some(page) = crate::signin::split_referer(request.url).1
        && crate::signin::note_needs_origin(page)
    {
        let again = download_once(app, job_id, request, dir, stem, skip_missing).await;
        if again.is_err() {
            crate::signin::forget_needs_origin(page);
        }
        return again;
    }
    downloaded
}

/// How the file with a fetch's answer ends, beside the download's parts.
const ANSWER_FILE: &str = ".info.json";

/// The fetch already read the link's page: its answer spares yt-dlp reading it again before every download. When that
/// fails (its addresses run out after a while), the page is read as for a link never fetched, going on from the same parts.
async fn download_once(app: &AppHandle, job_id: &str, request: &Download<'_>, dir: &Path, stem: &str, skip_missing: bool) -> Result<PathBuf, String> {
    if let Some(answer) = crate::media::kept_answer(request.url, true) {
        let file = dir.join(format!("{stem}{ANSWER_FILE}"));
        let written = std::fs::write(&file, answer);
        let downloaded = match written {
            Ok(()) => run_download(app, job_id, request, dir, stem, skip_missing, Some(&file)).await,
            Err(e) => Err(couldnt_save(&e)),
        };
        // It can hold cookies.
        let _ = std::fs::remove_file(&file);
        let jobs = app.state::<Jobs>();
        match &downloaded {
            Err(e) if !(jobs.is_cancelled(job_id) || jobs.is_paused(job_id) || crate::media::is_offline(e) || e == DISK_FULL) => {
                crate::diag::note(format!("download {} from its fetch: {e}; reading the page again", request.url));
                crate::media::forget_answers(Some(request.url));
            }
            _ => return downloaded,
        }
    }
    run_download(app, job_id, request, dir, stem, skip_missing, None).await
}

async fn run_download(app: &AppHandle, job_id: &str, request: &Download<'_>, dir: &Path, stem: &str, skip_missing: bool, answer: Option<&Path>) -> Result<PathBuf, String> {
    use crate::encoders::{for_render, Encoder, Quality};
    // An exact cut is encoded again.
    let encoder = if request.section.is_some() && request.precise && !matches!(request.target, DownloadTarget::Audio(_)) { Some(for_render(app, Quality::Fast).await) } else { None };
    let downloaded = run_yt_dlp(app, job_id, request, dir, stem, skip_missing, answer, encoder).await;
    match &downloaded {
        // The graphics card doesn't take every video (none over 4096 wide): on the processor then, as exports do.
        Err(e) if encoder.is_some_and(Encoder::is_hardware) && cut_failed(e) => {
            crate::diag::note(format!("exact cut on the graphics card failed, on the processor now: {e}"));
            run_yt_dlp(app, job_id, request, dir, stem, skip_missing, answer, Some(Encoder::Software)).await
        }
        _ => downloaded,
    }
}

/// Whether FFmpeg, which cuts and encodes a section for yt-dlp, is what failed.
fn cut_failed(error: &str) -> bool {
    error.contains("ffmpeg") && error.contains("exited with code")
}

#[allow(clippy::too_many_arguments)]
async fn run_yt_dlp(app: &AppHandle, job_id: &str, request: &Download<'_>, dir: &Path, stem: &str, skip_missing: bool, answer: Option<&Path>, encoder: Option<crate::encoders::Encoder>) -> Result<PathBuf, String> {
    let engines = ffmpeg_dir(app)?;
    let template = dir.join(format!("{stem}.%(ext)s"));

    let mut args: Vec<String> = vec![
        "--no-playlist".into(),
        "--no-warnings".into(),
        "--newline".into(),
        "--progress".into(),
        "--encoding".into(),
        "utf-8".into(),
        "--ffmpeg-location".into(),
        engines.to_string_lossy().into_owned(),
        "-f".into(),
        request.format.to_string(),
        "--progress-template".into(),
        "download:CRAFTORA|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.format_id)s".into(),
        "--progress-template".into(),
        "postprocess:CRAFTORA_JOIN|%(progress.status)s".into(),
        "--print".into(),
        "before_dl:CRAFTORA_PARTS|%(requested_formats.:.{format_id,filesize,filesize_approx,tbr,vcodec})j|%(duration)s".into(),
        "--print".into(),
        "after_move:CRAFTORA_FILE|%(filepath)s".into(),
        "-o".into(),
        template.to_string_lossy().into_owned(),
    ];
    if let Some((start, end)) = request.section {
        args.push("--download-sections".into());
        args.push(format!("*{start:.2}-{end:.2}"));
        if request.precise {
            args.push("--force-keyframes-at-cuts".into());
            // Exact cuts re-encode the section. FFmpeg's default (slow x264 on the processor) took
            // about 3x longer than the encoder exports use, the graphics card when there is one.
            if let Some(encoder) = encoder {
                args.extend(["--downloader-args".into(), format!("ffmpeg_o:{}", encoder.args(crate::encoders::Quality::Fast).join(" "))]);
            }
        }
        // yt-dlp hands sections to FFmpeg and reports nothing until the end, so the queue
        // sat at 0%. FFmpeg's own progress (out_time_us=…) is read below instead.
        // Some sites name their stream pieces like pictures (init.png, seg-v0.png), which FFmpeg
        // refuses ("Invalid data") unless told not to judge them by name. Playlist links only: the
        // option is unknown to every other input ("Option not found").
        let playlist = crate::signin::split_referer(request.url).0.split(['?', '#']).next().is_some_and(|path| path.ends_with(".m3u8"));
        let pieces = if playlist { " -extension_picky 0" } else { "" };
        args.extend(["--downloader-args".into(), format!("ffmpeg_i:-progress pipe:1 -nostats{pieces}")]);
    }
    if !skip_missing {
        // Its own way is to leave out pieces it couldn't get: a connection gone for a minute left holes in the video.
        args.push("--abort-on-unavailable-fragments".into());
    }
    let section_length = request.section.map(|(start, end)| (end - start).max(0.1));
    match request.target {
        DownloadTarget::Video(ext) => {
            args.extend(["--merge-output-format".into(), ext.into(), "--remux-video".into(), ext.into()]);
        }
        DownloadTarget::Audio(ext) => args.extend(["-x".into(), "--audio-format".into(), ext.into()]),
        DownloadTarget::Any => args.extend(["--merge-output-format".into(), "mkv".into()]),
    }
    if let Some(answer) = answer {
        // yt-dlp takes this instead of the link.
        args.extend(["--load-info-json".into(), answer.to_string_lossy().into_owned()]);
    }
    let (link, _cookie_file) = crate::signin::link_args(app, request.url).await;
    args.extend(link);

    let mut final_file: Option<PathBuf> = None;
    let mut parts = Parts::default();
    let mut joining = false;
    run_streaming(app, job_id, YT_DLP, args, None, |line| {
        if let Some(path) = line.strip_prefix("CRAFTORA_FILE|") {
            final_file = Some(PathBuf::from(path.trim()));
            return None;
        }
        if let Some(fields) = line.strip_prefix("CRAFTORA|") {
            return Some(parts.progress(job_id, fields));
        }
        if let Some(plan) = line.strip_prefix("CRAFTORA_PARTS|") {
            parts = Parts::planned(plan);
            return None;
        }
        // It tries 10 times by itself first, up to some minutes: "Got error: … Retrying (1/10)…".
        if line.starts_with("[download] Got error:") && crate::media::is_offline(line) {
            return Some(progress_event(job_id, OFFLINE, None));
        }
        if let (Some(length), Some(micros)) = (section_length, line.strip_prefix("out_time_us=")) {
            let seconds = micros.trim().parse::<f64>().ok()? / 1_000_000.0;
            return Some(progress_event(job_id, "downloading", Some((seconds / length * 100.0).clamp(0.0, NEARLY))));
        }
        // All in: picture and sound are put together, or converted.
        if !joining && line.starts_with("CRAFTORA_JOIN|started") {
            joining = true;
            return Some(progress_event(job_id, "processing", Some(NEARLY)));
        }
        None
    })
    .await?;

    final_file
        .filter(|p| p.exists())
        .ok_or_else(|| "yt-dlp finished but the file wasn't found.".into())
}

/// Runs FFmpeg with `-progress pipe:1`, reporting progress against `length` seconds of output.
pub(crate) async fn run_ffmpeg(
    app: &AppHandle,
    job_id: &str,
    args: Vec<String>,
    length: f64,
    phase: &'static str,
    cwd: Option<&Path>,
) -> Result<(), String> {
    let _ = app.emit("job-event", progress_event(job_id, phase, Some(0.0)));
    run_streaming(app, job_id, FFMPEG, args, cwd, |line| {
        // `-progress` prints key=value lines; out_time_us is the position written so far.
        let micros: f64 = line.strip_prefix("out_time_us=")?.trim().parse().ok()?;
        let percent = (micros / 1_000_000.0 / length.max(0.1) * 100.0).clamp(0.0, 100.0);
        Some(progress_event(job_id, phase, Some(percent)))
    })
    .await
}

pub(crate) fn progress_event(id: &str, phase: &'static str, percent: Option<f64>) -> JobEvent {
    JobEvent::Progress {
        id: id.to_string(),
        phase,
        percent,
        downloaded_bytes: None,
        total_bytes: None,
        speed_bps: None,
        eta_seconds: None,
    }
}

/// A download's percent until its file is saved: 100% means it's done.
const NEARLY: f64 = 99.0;

/// The files a link is downloaded as (many sites keep picture and sound apart, and yt-dlp gets one after the other),
/// counted as one download from 0 to 100%.
#[derive(Default)]
struct Parts {
    /// Each one's yt-dlp format id and size in bytes, guessed until its download starts.
    files: Vec<(String, f64)>,
    /// The highest shown so far: sizes are guesses for a while, and the count never goes back.
    percent: f64,
}

impl Parts {
    /// From yt-dlp's `[{format_id, filesize, …}, …]|duration`; empty when it's one file.
    fn planned(plan: &str) -> Self {
        let (list, duration) = plan.rsplit_once('|').unwrap_or((plan, ""));
        let list: Vec<serde_json::Value> = serde_json::from_str(list).unwrap_or_default();
        let duration = duration.trim().parse::<f64>().unwrap_or(0.0);
        let mut files: Vec<(String, f64)> = list
            .iter()
            .map(|f| {
                let number = |name: &str| f[name].as_f64();
                // Sound without a size: about 128 kbps.
                let rate = number("tbr").or((f["vcodec"] == "none").then_some(128.0)).unwrap_or(0.0);
                (f["format_id"].as_str().unwrap_or_default().to_string(), number("filesize").or(number("filesize_approx")).unwrap_or(rate * 125.0 * duration))
            })
            .collect();
        let largest = files.iter().map(|f| f.1).fold(0.0, f64::max);
        files.iter_mut().filter(|f| f.1 <= 0.0).for_each(|f| f.1 = largest / 10.0);
        Self { files, percent: 0.0 }
    }

    /// status|downloaded|total|total_estimate|speed|eta|format_id; yt-dlp writes "NA" for unknowns.
    fn progress(&mut self, id: &str, fields: &str) -> JobEvent {
        let fields: Vec<&str> = fields.split('|').map(str::trim).collect();
        let num = |i: usize| fields.get(i).and_then(|s| s.parse::<f64>().ok());
        let (mut downloaded, mut total) = (num(1), num(2).or(num(3)));
        if let Some(at) = self.files.iter().position(|f| fields.get(6) == Some(&f.0.as_str())) {
            if let Some(size) = total {
                self.files[at].1 = size;
            }
            let sum = |files: &[(String, f64)]| files.iter().map(|f| f.1).sum::<f64>();
            let before = sum(&self.files[..at]);
            let after = sum(&self.files[at + 1..]);
            (downloaded, total) = (downloaded.map(|d| before + d), total.map(|t| before + t + after));
        }
        let percent = match (downloaded, total) {
            (Some(d), Some(t)) if t > 0.0 => {
                self.percent = (d / t * 100.0).clamp(self.percent, NEARLY);
                Some(self.percent)
            }
            _ => None,
        };
        let speed = num(4);
        let left = match (downloaded, total, speed) {
            (Some(d), Some(t), Some(s)) if s > 0.0 => Some(((t - d) / s).max(0.0)),
            _ => num(5),
        };
        JobEvent::Progress { id: id.to_string(), phase: "downloading", percent, downloaded_bytes: downloaded, total_bytes: total, speed_bps: speed, eta_seconds: left }
    }
}

/// Runs a sidecar, feeding each output line to `on_line` and emitting the events it returns.
pub(crate) async fn run_streaming(
    app: &AppHandle,
    id: &str,
    program: &str,
    args: Vec<String>,
    cwd: Option<&Path>,
    mut on_line: impl FnMut(&str) -> Option<JobEvent>,
) -> Result<(), String> {
    let jobs = app.state::<Jobs>();
    if jobs.is_cancelled(id) {
        return Err("Cancelled".into());
    }
    let mut command = crate::engine::command(app, program)?.args(args);
    if let Some(dir) = cwd {
        command = command.current_dir(dir);
    }
    let (mut rx, child) = command.spawn().map_err(|e| format!("Couldn't start {program}: {e}"))?;
    let pid = child.pid();
    let _tied = crate::engine::tie(pid);
    if let Some(child) = jobs.attach(id, child) {
        let _ = child.kill();
        return Err("Cancelled".into());
    }

    let mut errors = String::new();
    let mut exit_code = None;
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
                    if line.starts_with("ERROR:") || line.contains("Error") {
                        errors.push_str(line);
                        errors.push('\n');
                    }
                    if let Some(event) = on_line(line) {
                        let _ = app.emit("job-event", event);
                    }
                }
            }
            CommandEvent::Terminated(payload) => exit_code = payload.code,
            CommandEvent::Error(message) => errors.push_str(&message),
            _ => {}
        }
    }
    jobs.detach(id, pid);

    match exit_code {
        Some(0) => Ok(()),
        _ if jobs.is_cancelled(id) => Err("Cancelled".into()),
        // FFmpeg's and yt-dlp's words for it.
        _ if errors.contains("No space left on device") => Err(DISK_FULL.into()),
        _ => Err(last_error(&errors)
            .or_else(|| errors.lines().last().map(str::to_string))
            .unwrap_or_else(|| format!("{program} stopped unexpectedly."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picked_folder_is_used_while_it_is_there() {
        let here = std::env::temp_dir();
        assert_eq!(picked_dir(&here.to_string_lossy()), Ok(here.clone()));
        // Can't be made again either: a file is in its way.
        let file = here.join("craftora-no-such-folder-4f1c");
        std::fs::write(&file, b"x").unwrap();
        let gone = file.join("in");
        let err = picked_dir(&gone.to_string_lossy()).unwrap_err();
        assert!(err.contains("isn't there any more"), "{err}");
        std::fs::remove_file(&file).unwrap();
    }

    #[test]
    fn a_paused_download_keeps_its_parts_but_no_answer() {
        let work = std::env::temp_dir().join(format!("craftora-answers-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        for name in [PAUSED_MARK, "download.mp4.part", "download.info.json"] {
            std::fs::write(work.join(name), b"made up").unwrap();
        }
        clean_answers(&work);
        assert!(work.join(PAUSED_MARK).exists() && work.join("download.mp4.part").exists() && !work.join("download.info.json").exists());
        std::fs::remove_dir_all(&work).unwrap();
    }

    #[test]
    fn only_a_failed_cut_is_made_again_on_the_processor() {
        // yt-dlp's words when NVIDIA's encoder was given an 8K video.
        assert!(cut_failed("ffmpeg exited with code 3752568763"));
        assert!(!cut_failed("Cancelled") && !cut_failed(DISK_FULL) && !cut_failed("Requested format is not available"));
    }

    #[test]
    fn picture_and_sound_count_as_one_download() {
        let mut parts = Parts::planned(r#"[{"format_id": "720", "tbr": 800.0, "vcodec": "avc1"}, {"format_id": "snd", "vcodec": "none"}]|100"#);
        let mut at = |fields: &str| match parts.progress("a", fields) {
            JobEvent::Progress { percent, downloaded_bytes, total_bytes, eta_seconds, .. } => (percent.unwrap().round(), downloaded_bytes.unwrap(), total_bytes.unwrap(), eta_seconds),
            _ => unreachable!(),
        };
        // 10 MB of picture, then about 1.6 MB of sound: the picture alone isn't 100%, and the sound goes on from there.
        assert_eq!(at("downloading|5000000|NA|10000000|1000000|NA|720"), (43.0, 5e6, 11.6e6, Some(6.6)));
        assert_eq!(at("finished|10000000|10000000|NA|1000000|NA|720"), (86.0, 1e7, 11.6e6, Some(1.6)));
        // Bigger than guessed: it waits instead of going back.
        assert_eq!(at("downloading|100000|NA|4000000|1000000|NA|snd").0, 86.0);
        assert_eq!(at("finished|4000000|4000000|NA|NA|NA|snd"), (99.0, 14e6, 14e6, None));
        // One file, as before.
        let mut one = Parts::planned("NA|NA");
        assert!(matches!(one.progress("a", "downloading|50|200|NA|NA|3|18"), JobEvent::Progress { percent: Some(p), eta_seconds: Some(3.0), .. } if p == 25.0));
    }

    #[test]
    fn a_full_disk_is_said_in_plain_words() {
        // Windows' own number for it.
        let full = std::io::Error::from_raw_os_error(112);
        for said in [couldnt_save(&full), save_error(Path::new("E:/Clips"), &full)] {
            assert!(said.contains("Delete some files") && !said.contains("os error"), "{said}");
        }
    }

    #[test]
    fn a_finished_file_that_cannot_be_saved_is_kept() {
        let work = std::env::temp_dir().join(format!("craftora-kept-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(work.join("download.mp4"), b"hours").unwrap();
        clear_parts(&work, &Err(format!("Couldn't save the file to E:/Clips. {KEPT}")));
        assert!(work.join("download.mp4").is_file() && work.join(PAUSED_MARK).is_file());
        clear_parts(&work, &Err("Cancelled".into()));
        assert!(!work.exists());
    }

    #[cfg(windows)]
    #[test]
    fn hidden_system_files_are_not_downloads() {
        let dir = std::env::temp_dir().join(format!("craftora-hidden-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("clip.mp4"), b"x").unwrap();
        std::fs::write(dir.join("desktop.ini"), b"x").unwrap();
        // Marked the way Windows marks its own desktop.ini.
        std::process::Command::new("attrib").args(["+h", "+s"]).arg(dir.join("desktop.ini")).status().unwrap();
        let shown: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().filter(|e| !is_hidden(e)).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        std::process::Command::new("attrib").args(["-h", "-s"]).arg(dir.join("desktop.ini")).status().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(shown, ["clip.mp4"]);
    }

    #[test]
    fn file_names_keep_spaces_but_not_what_windows_refuses() {
        assert_eq!(safe_stem("My shop video – part 2.mp4"), "My shop video – part 2");
        assert_eq!(safe_stem("a:b*c?\"d<e>f|g%h.mp4"), "abcdefgh");
        assert_eq!(safe_stem("  dots...  .mp4"), "dots");
        assert_eq!(safe_stem("con.mp4"), "con_");
        assert_eq!(safe_stem("../../evil.mp4"), "evil");
        assert_eq!(safe_stem("???.mp4"), "clip");
        // A title has no extension of its own: with the file's, a dot in it stays.
        assert_eq!(safe_stem("Lesson 1.2.mp4"), "Lesson 1.2");
    }

    #[test]
    fn a_blocked_save_folder_says_what_to_do() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert!(save_error(Path::new("C:/Videos"), &denied).contains("Controlled folder access"));
        let full = std::io::Error::other("disk full");
        assert!(save_error(Path::new("C:/Videos"), &full).ends_with("disk full"));
    }

    #[test]
    fn deliver_never_replaces_an_existing_export() {
        let dir = std::env::temp_dir().join(format!("craftora-deliver-{}", std::process::id()));
        let work = dir.join(".craftora-job");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(dir.join("clip.mp4"), b"earlier export").unwrap();

        for expected in ["clip (2).mp4", "clip (3).mp4"] {
            let finished = work.join("output.mp4");
            std::fs::write(&finished, b"new export").unwrap();
            let path = deliver(&finished, &dir, "clip", "mp4").unwrap();
            assert_eq!(path.file_name().unwrap(), expected);
            assert_eq!(std::fs::read(&path).unwrap(), b"new export");
            assert!(!finished.exists());
        }
        assert_eq!(std::fs::read(dir.join("clip.mp4")).unwrap(), b"earlier export");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn keeps_sources_named_in_projects_or_history() {
        let texts = [
            r#"{"media":[{"source":{"url":"C:\\Users\\me\\AppData\\Local\\com.cchheanglim.craftora\\sources\\song (2).mp4"}}]}"#.to_string(),
            r#"[{"title":"A \"quoted\" \\ clip.mp4"}]"#.to_string(),
        ];
        assert!(still_used("song (2).mp4", &texts));
        assert!(still_used(r#"A "quoted" \ clip.mp4"#, &texts));
        assert!(!still_used("old-export.mp4", &texts));
        // The user's own stickers, as settings.json has them: a list written as text inside the text.
        let settings = serde_json::json!({ "prefs": { "craftora.myStickers": r#"["C:\\data\\cutouts\\cutout-0a1b.png"]"# } }).to_string();
        assert!(still_used("cutout-0a1b.png", &[settings]));
    }
}
