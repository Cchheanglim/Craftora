//! Recording a live stream while it plays, so it can be edited before it ends. FFmpeg saves it
//! as numbered parts plus a growing playlist (an HLS "event" playlist) in a folder in
//! Videos\Craftora\Downloads. The preview plays that playlist with hls.js through
//! `http://cmedia.localhost/rec/<id>/…` (media_cache.rs); exports read it like a file on this PC.
//! When the recording stops, or the stream ends, the parts become one MP4 and are deleted.
//! The folder isn't a `.craftora-` working folder, so a crash never throws a recording away: the next start finishes
//! it (`finish_leftovers`).

use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::engine::FFMPEG;
use crate::jobs::{couldnt_save, deliver_late, downloads_dir, is_web_link, progress_event, run_ffmpeg, run_streaming, safe_stem, spawn_job, work_root, Jobs};

const PLAYLIST: &str = "index.m3u8";
/// FFmpeg writes a new `PLAYLIST` here, then puts it in the old one's place.
const NEXT_PLAYLIST: &str = "index.m3u8.tmp";
/// `PLAYLIST` with its end marked: what exports read. An export reading `PLAYLIST` itself kept it open, so FFmpeg
/// couldn't put a new one in its place, and without the end mark it began near the end and then waited forever.
const SO_FAR: &str = "so-far.m3u8";
const END: &str = "#EXT-X-ENDLIST";
/// In the folder of a recording whose video is saved: that video's path.
const SAVED: &str = "saved";
const MARK: &str = " (live recording ";
/// How often a leftover recording that's still in use is looked at again, and how long its list must have been quiet.
const LATER: Duration = Duration::from_secs(60);

/// Recordings in progress: job id → the folder FFmpeg writes into.
#[derive(Default)]
pub struct Recordings(Mutex<HashMap<String, PathBuf>>);

#[derive(Deserialize)]
pub struct LiveRecording {
    id: String,
    url: String,
    title: String,
    #[serde(default)]
    format: Option<String>,
}

/// Starts recording a live link (or making an HLS preview for a link the WebView can't play) as
/// job `id`; returns the path of the list exports read (`SO_FAR`). The job ends (`job-event` "done", with the MP4)
/// when `stop_recording` is called or the video ends.
#[tauri::command]
pub async fn record_live(app: AppHandle, recordings: State<'_, Recordings>, spec: LiveRecording) -> Result<String, String> {
    if !is_web_link(&spec.url) {
        return Err("Only web links can be recorded.".into());
    }
    let (mut inputs, copy) = crate::media::live_inputs(&app, &spec.url, spec.format.as_deref()).await?;
    // The preview copy is also what the project edits and exports from: one that had to be converted would be
    // lower quality than the download, so such a link downloads first instead (App.tsx falls back to that).
    if !copy {
        return Err("This video can't be copied as it is for a preview; it downloads first instead.".into());
    }
    // Behind a bot check FFmpeg can't get in, so it reads the stream through the page window.
    let through_page = crate::signin::bot_checked(&spec.url);
    if through_page {
        for (url, headers) in &mut inputs {
            *url = crate::page_fetch::relayed(&app, url)?;
            headers.clear();
        }
    }
    let dir = downloads_dir(&app)?;
    let stem = safe_stem(&format!("{}.mp4", spec.title));
    // FFmpeg records in Craftora's own folder (`work_root`); the finished MP4 goes into Downloads.
    let folder = work_root(&app)?.join(format!("{stem}{}", folder_mark(&spec.id)));
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't create the recording folder: {e}"))?;
    recordings.0.lock().unwrap().insert(spec.id.clone(), folder.clone());

    // A paused copy (not a live recording, which can't be caught up) goes on after the parts it kept.
    let copied = std::fs::read_to_string(folder.join(PLAYLIST)).map(|t| playlist_seconds(&t)).unwrap_or(0.0);
    let resume_at = (spec.format.is_some() && copied > 0.0).then_some(copied);
    let args = record_args(&inputs, through_page, resume_at);
    let (task_app, id) = (app.clone(), spec.id.clone());
    let task_folder = folder.clone();
    let started = spawn_job(app.clone(), spec.id.clone(), async move {
        let _ = task_app.emit("job-event", progress_event(&id, "recording", None));
        // shortcut: no reconnect after a network drop; the parts saved so far are kept as the video.
        let recorded = run_streaming(&task_app, &id, FFMPEG, args, Some(&task_folder), |_| None).await;
        // Paused: the parts wait for `record_live` to go on, and the preview keeps playing them.
        if task_app.state::<Jobs>().is_paused(&id) {
            return Err("Paused".into());
        }
        let result = finish(&task_app, &id, &task_folder, &dir, &stem, recorded).await;
        task_app.state::<Recordings>().0.lock().unwrap().remove(&id);
        if result.is_ok() {
            tauri::async_runtime::spawn(async move {
                // An export may still be reading the parts.
                while task_app.state::<Jobs>().others(&id) {
                    tokio::time::sleep(LATER).await;
                }
                clear_parts(&task_folder);
            });
        }
        result
    });
    if let Err(e) = started {
        recordings.0.lock().unwrap().remove(&spec.id);
        return Err(e);
    }
    Ok(folder.join(SO_FAR).to_string_lossy().into_owned())
}

/// Ends a recording and keeps it (the queue's Stop). False when it isn't running.
#[tauri::command]
pub fn stop_recording(jobs: State<'_, Jobs>, id: String) -> bool {
    jobs.stop(&id)
}

/// The end of a recording folder's name; the job id tells a paused copy's folder apart.
fn folder_mark(id: &str) -> String {
    let short_id: String = safe_stem(id).chars().take(8).collect();
    format!("{MARK}{short_id})")
}

/// Throws away a paused copy's parts (cancelling it from the queue).
pub(crate) fn discard(app: &AppHandle, id: &str) {
    app.state::<Recordings>().0.lock().unwrap().remove(id);
    let mark = folder_mark(id);
    let Ok(entries) = work_root(app).and_then(|root| std::fs::read_dir(root).map_err(|e| e.to_string())) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().ends_with(&mark) && entry.file_type().is_ok_and(|t| t.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// `resume_at`: seconds already copied, continued after (a paused copy). The new parts are added to the
/// same playlist, so the preview, the exports and `finish` see one video.
fn record_args(inputs: &[(String, BTreeMap<String, String>)], through_page: bool, resume_at: Option<f64>) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-nostats", "-loglevel", "error"].map(String::from).to_vec();
    for (url, headers) in inputs {
        if through_page {
            // Relayed parts' addresses end in the relay's query, not ".ts".
            args.extend(["-allowed_extensions", "ALL", "-allowed_segment_extensions", "ALL", "-extension_picky", "0"].map(String::from));
        }
        // FFmpeg wants "Name: value\r\n" lines; a value with a line break would add a header.
        let lines: String = headers
            .iter()
            .filter(|(k, v)| !(k.contains(['\r', '\n']) || v.contains(['\r', '\n'])))
            .map(|(k, v)| format!("{k}: {v}\r\n"))
            .collect();
        if !lines.is_empty() {
            args.extend(["-headers".into(), lines]);
        }
        if let Some(seconds) = resume_at {
            // Every part starts on a key frame, so the next one is at `seconds`. FFmpeg seeks ~0.13 s early
            // when the video has B-frames, which landed a key frame back and repeated 2 s (measured);
            // 0.2 s past it reaches that key frame: the joined copy matched the source frame for frame.
            // shortcut: a separate sound input seeks to the same point (keeps sync) and so misses 0.2 s of sound
            // at each join; give it -ss `seconds` and -itsoffset -0.2 if that's ever heard.
            args.extend(["-ss".into(), format!("{:.3}", seconds + 0.2)]);
        }
        args.extend(["-i".into(), url.clone()]);
    }
    let audio_input = inputs.len() - 1;
    args.extend(["-map".into(), "0:v:0?".into(), "-map".into(), format!("{audio_input}:a:0?")]);
    // 4-second parts; the playlist keeps every part ("event"), and a part only appears in it
    // once it's complete (temp_file), so the preview and exports never read half a part.
    // append_list goes on numbering after the parts already listed, marking the join for players.
    let flags = if resume_at.is_some() { "temp_file+append_list" } else { "temp_file" };
    for arg in [
        "-c", "copy", "-f", "hls", "-hls_time", "4", "-hls_list_size", "0", "-hls_playlist_type", "event",
        "-hls_flags", flags, "-hls_segment_filename", "part%05d.ts", PLAYLIST,
    ] {
        args.push(arg.into());
    }
    args
}

/// Turns the saved parts into one MP4 in the Downloads folder. The parts stay (`clear_parts`).
async fn finish(app: &AppHandle, id: &str, folder: &Path, dir: &Path, stem: &str, recorded: Result<(), String>) -> Result<PathBuf, String> {
    let list = newest_list(folder);
    let seconds = playlist_seconds(&list);
    if app.state::<Jobs>().is_cancelled(id) || seconds <= 0.0 {
        let _ = std::fs::remove_dir_all(folder);
        return Err(recorded.err().unwrap_or_else(|| "The stream ended before anything was recorded.".into()));
    }
    let args = ["-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1", "-y", "-i", SO_FAR, "-c", "copy", "-movflags", "+faststart", "whole.mp4"]
        .map(String::from)
        .to_vec();
    let kept = |e: String| format!("Couldn't finish the recording. {e} What was recorded is kept: Craftora tries again the next time it opens.");
    write_so_far(folder, &list).map_err(|e| kept(couldnt_save(&e)))?;
    run_ffmpeg(app, id, args, seconds, "processing", Some(folder)).await.map_err(|e| {
        // Half a video, maybe on a full disk.
        let _ = std::fs::remove_file(folder.join("whole.mp4"));
        kept(e)
    })?;
    let saved = deliver_late(app, &folder.join("whole.mp4"), dir, stem, "mp4").map_err(kept)?;
    let _ = std::fs::write(folder.join(SAVED), saved.to_string_lossy().as_bytes());
    Ok(saved)
}

/// Brings `SO_FAR` up to date with the recorder's `list`.
fn write_so_far(folder: &Path, list: &str) -> std::io::Result<()> {
    // The preview and the page ask for the list at the same time (`serve`).
    static WRITING: Mutex<()> = Mutex::new(());
    let _one_at_a_time = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let list = list.trim_end();
    let text = if list.ends_with(END) { format!("{list}\n") } else { format!("{list}\n{END}\n") };
    let path = folder.join(SO_FAR);
    // The list only grows: an older one that comes in late must not go over a newer one.
    if std::fs::metadata(&path).is_ok_and(|m| m.len() >= text.len() as u64) {
        return Ok(());
    }
    // Written in place: a file an export has open can't be replaced.
    std::fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)?.write_all(text.as_bytes())
}

/// The recorder's list with every part it saved: the newest one may not have made it into the old one's place.
fn newest_list(folder: &Path) -> String {
    let read = |name: &str| std::fs::read_to_string(folder.join(name)).unwrap_or_default();
    let (list, next) = (read(PLAYLIST), read(NEXT_PLAYLIST));
    // Stopped by a crash, it can end in the middle of a line.
    if next.ends_with('\n') && playlist_seconds(&next) > playlist_seconds(&list) { next } else { list }
}

/// Deletes a saved recording's parts. `SAVED` stays, for projects that still point at them (`saved_as`).
fn clear_parts(folder: &Path) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten().filter(|e| e.file_name() != SAVED) {
        let _ = std::fs::remove_file(entry.path());
    }
}

/// The saved video of the recording `path` is in: a project saved while it was recording points at its parts.
pub(crate) fn saved_as(path: &Path) -> Option<PathBuf> {
    let folder = path.parent()?;
    folder.file_name()?.to_str()?.contains(MARK).then_some(())?;
    let video = PathBuf::from(std::fs::read_to_string(folder.join(SAVED)).ok()?);
    video.is_file().then_some(video)
}

/// The title of the recording in the working folder called `name`, when no download in `paused` (the page's saved list)
/// goes on with it.
fn leftover<'a>(name: &'a str, paused: &str) -> Option<&'a str> {
    let (title, id) = name.rsplit_once(MARK)?;
    let id = id.split(')').next().filter(|id| !id.is_empty())?;
    (!paused.contains(id)).then_some(title)
}

/// Another copy of Craftora may be recording into it. Windows doesn't rename a folder a program works in or reads from.
fn in_use(folder: &Path) -> bool {
    let changed = std::fs::metadata(folder.join(PLAYLIST)).and_then(|m| m.modified());
    let mut away = folder.as_os_str().to_owned();
    away.push("~");
    changed.is_ok_and(|t| t.elapsed().is_ok_and(|age| age < LATER)) || std::fs::rename(folder, &away).and_then(|()| std::fs::rename(&away, folder)).is_err()
}

/// Saves the recordings that closing Craftora or a crash cut short, and deletes the parts of the ones saved before.
/// Their parts go at the next start: a project opened meanwhile plays from them.
pub(crate) async fn finish_leftovers(app: AppHandle) {
    let (Some(paused), Ok(root)) = (crate::store::paused_downloads(&app), work_root(&app)) else { return };
    let mut folders: Vec<PathBuf> = std::fs::read_dir(root).into_iter().flatten().flatten().map(|e| e.path()).collect();
    loop {
        let mut busy = Vec::new();
        for folder in folders {
            let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let Some(title) = leftover(&name, &paused).filter(|_| folder.is_dir()) else { continue };
            if in_use(&folder) {
                busy.push(folder);
                continue;
            }
            if folder.join(SAVED).is_file() {
                clear_parts(&folder);
                continue;
            }
            // Nothing in its list: left as it is, never deleted.
            if playlist_seconds(&newest_list(&folder)) <= 0.0 || !app.state::<Jobs>().register(&name) {
                continue;
            }
            let result = match downloads_dir(&app) {
                Ok(dir) => finish(&app, &name, &folder, &dir, title, Ok(())).await,
                Err(e) => Err(e),
            };
            app.state::<Jobs>().finish(&name);
            match result {
                Ok(_) => {
                    let _ = crate::notify::notify(app.clone(), "Recording saved".into(), title.into(), "It was cut short when Craftora closed. Click to open Downloads.".into(), "downloads".into());
                }
                Err(e) => crate::diag::note(format!("a recording cut short: {e}")),
            }
        }
        if busy.is_empty() {
            return;
        }
        folders = busy;
        tokio::time::sleep(LATER).await;
    }
}

/// Seconds of video a playlist lists: the sum of its `#EXTINF:<seconds>,` lines.
fn playlist_seconds(text: &str) -> f64 {
    text.lines()
        .filter_map(|l| l.strip_prefix("#EXTINF:")?.split(',').next()?.trim().parse::<f64>().ok())
        .sum()
}

/// Answers `http://cmedia.localhost/rec/<id>/<file>` with the playlist or one of its parts.
pub(crate) fn serve(app: &AppHandle, rest: &str) -> Response<Vec<u8>> {
    let path = rest.split_once('/').and_then(|(id, file)| {
        // Only the plain names FFmpeg writes, so nothing outside the folder can be asked for.
        let plain = !file.starts_with('.') && file.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_');
        let folder = app.state::<Recordings>().0.lock().unwrap().get(id).cloned()?;
        plain.then(|| folder.join(file))
    });
    let Some((path, body)) = path.and_then(|p| std::fs::read(&p).ok().map(|b| (p, b))) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Vec::new())
            .unwrap_or_default();
    };
    if path.ends_with(PLAYLIST)
        && let Some(folder) = path.parent()
    {
        let _ = write_so_far(folder, &String::from_utf8_lossy(&body));
    }
    let kind = if path.extension().is_some_and(|e| e == "m3u8") { "application/vnd.apple.mpegurl" } else { "video/mp2t" };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CONTENT_TYPE, kind)
        // The playlist grows: always read it fresh.
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::{clear_parts, in_use, leftover, newest_list, playlist_seconds, record_args, saved_as, write_so_far, NEXT_PLAYLIST, PLAYLIST, SAVED, SO_FAR};
    use std::collections::BTreeMap;
    use std::path::PathBuf;

    /// A made-up recording's folder, in a folder of its own.
    fn folder(test: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("craftora-live-{test}-{}", std::process::id())).join("Made up (live recording 1a2b3c4d)");
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn list(parts: usize) -> String {
        "#EXTM3U\n".to_string() + &(0..parts).map(|n| format!("#EXTINF:4.000000,\npart{n:05}.ts\n")).collect::<String>()
    }

    #[test]
    fn exports_read_a_list_with_an_end_that_grows_while_they_read_it() {
        let folder = folder("list");
        let so_far = || std::fs::read_to_string(folder.join(SO_FAR)).unwrap();
        write_so_far(&folder, &list(2)).unwrap();
        // Opened as FFmpeg opens it: Windows lets nothing take its place then.
        let mut open = std::fs::OpenOptions::new();
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut open, 3);
        let reading = open.read(true).open(folder.join(SO_FAR)).unwrap();
        write_so_far(&folder, &list(3)).unwrap();
        assert_eq!(so_far(), list(3) + "#EXT-X-ENDLIST\n");
        // An older list coming in late, and the finished one, which has its end already.
        write_so_far(&folder, &list(1)).unwrap();
        write_so_far(&folder, &(list(3) + "#EXT-X-ENDLIST\n")).unwrap();
        assert_eq!(so_far(), list(3) + "#EXT-X-ENDLIST\n");
        drop(reading);
        std::fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_recording_cut_short_is_finished_from_its_newest_list() {
        let folder = folder("newest");
        std::fs::write(folder.join(PLAYLIST), list(2)).unwrap();
        assert_eq!(newest_list(&folder), list(2));
        std::fs::write(folder.join(NEXT_PLAYLIST), list(5)).unwrap();
        assert_eq!(newest_list(&folder), list(5));
        // Half written.
        std::fs::write(folder.join(NEXT_PLAYLIST), list(5).trim_end_matches("5.ts\n").trim_end()).unwrap();
        assert_eq!(newest_list(&folder), list(2));
        std::fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }

    #[test]
    fn only_recordings_nobody_uses_are_picked_up() {
        let paused = r#"[{"id":"9f8e7d6c-0000","record":{"live":false}}]"#;
        assert_eq!(leftover("Made up 1.2 (live recording 1a2b3c4d)", paused), Some("Made up 1.2"));
        // A paused copy of a link goes on by itself; exports' and downloads' working folders aren't recordings.
        assert_eq!(leftover("Made up (live recording 9f8e7d6c)", paused), None);
        assert_eq!(leftover(".craftora-1a2b3c4d", paused), None);

        let folder = folder("use");
        std::fs::write(folder.join(PLAYLIST), list(2)).unwrap();
        assert!(in_use(&folder), "its list changed just now");
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
        std::fs::File::options().write(true).open(folder.join(PLAYLIST)).unwrap().set_modified(old).unwrap();
        assert!(!in_use(&folder));
        #[cfg(windows)]
        {
            let reading = std::fs::File::open(folder.join(PLAYLIST)).unwrap();
            assert!(in_use(&folder), "something has it open");
            drop(reading);
        }
        assert!(folder.join(PLAYLIST).is_file());
        std::fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_project_finds_the_saved_video_of_its_recording() {
        let folder = folder("saved");
        std::fs::write(folder.join(SO_FAR), list(1)).unwrap();
        let in_project = folder.join(SO_FAR);
        assert_eq!(saved_as(&in_project), None);
        let video = folder.with_file_name("Made up.mp4");
        std::fs::write(&video, b"x").unwrap();
        std::fs::write(folder.join(SAVED), video.to_str().unwrap()).unwrap();
        clear_parts(&folder);
        assert!(!in_project.exists());
        assert_eq!(saved_as(&in_project), Some(video.clone()));
        // Only for recordings: a file called "saved" beside any other video says nothing.
        std::fs::write(folder.with_file_name(SAVED), video.to_str().unwrap()).unwrap();
        assert_eq!(saved_as(&video), None);
        std::fs::remove_dir_all(folder.parent().unwrap()).unwrap();
    }

    #[test]
    fn adds_up_playlist_parts() {
        let text = "#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT\n#EXTINF:4.000000,\npart00000.ts\n#EXTINF:3.5,\npart00001.ts\n";
        assert_eq!(playlist_seconds(text), 7.5);
        assert_eq!(playlist_seconds("#EXTM3U\n"), 0.0);
    }

    #[test]
    fn records_picture_and_sound_from_separate_inputs() {
        let headers = BTreeMap::from([("Referer".to_string(), "https://shop.example/".to_string()), ("Bad".to_string(), "a\r\nX: y".to_string())]);
        let inputs = [("https://v.example/v.m3u8".into(), headers), ("https://v.example/a.m3u8".into(), BTreeMap::new())];
        let args = record_args(&inputs, false, None);
        let joined = args.join(" ");
        assert!(joined.contains("-headers Referer: https://shop.example/\r\n -i https://v.example/v.m3u8 -i https://v.example/a.m3u8"));
        assert!(!joined.contains("X: y"));
        assert!(joined.contains("-map 0:v:0? -map 1:a:0? -c copy -f hls"));
        assert!(joined.contains("-hls_flags temp_file -"));
    }

    #[test]
    fn a_paused_copy_goes_on_after_its_parts() {
        let inputs = [("https://v.example/v.mkv".into(), BTreeMap::new()), ("https://v.example/a.m4a".into(), BTreeMap::new())];
        let joined = record_args(&inputs, false, Some(40.0)).join(" ");
        // Both inputs seek, just past the last part's end.
        assert!(joined.contains("-ss 40.200 -i https://v.example/v.mkv -ss 40.200 -i https://v.example/a.m4a"));
        assert!(joined.contains("-hls_flags temp_file+append_list"));
    }
}
