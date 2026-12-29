//! AI enhance: a video's or photo's blur, grain and blocky spots cleaned and its detail redrawn, at the same size or
//! twice it. Real-ESRGAN's small network for pictures and video (realesr-general-x4v3, BSD-3-Clause, Xintao Wang et
//! al.) ships in `enhance/`, made into ONNX by scripts/enhance-model.py: 8-bit RGB rows in and out, and how much of the
//! redrawn picture to lay over the plain one (`strength`). It runs on the graphics card through DirectML, in pieces that
//! fit it, else on the processor.
//!
//! A video becomes an enhanced copy in Craftora's cache (`enhanced`), which the preview plays and the export draws from.
//! It takes many times the video's length, so it's made second by second: what's done is kept when it's stopped, when
//! Craftora closes, and when the clip gets longer.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver};
use std::sync::Mutex;
use std::time::Instant;

use ort::ep::{directml::PerformancePreference, DirectML, CPU};
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::engine::FFMPEG;
use crate::local::{allow_preview, base64_encode, film_of, normalize, Film, OpenedFiles};

/// The most pixels of a picture given to the network at once: about 0.3 s on a small card, so the rest of the PC still
/// gets its turns. Less when the card runs out of memory, 0 (until `unload`) once only the processor is left.
const PIECE: usize = 1_100_000;
static ROOM: AtomicUsize = AtomicUsize::new(PIECE);
/// Pixels two pieces share; the seam is in their middle (the network is unsure near a piece's edge).
const SHARED: usize = 32;
/// About 8900 × 8900: the largest picture Craftora saves.
const MAX_OUT_PIXELS: usize = 80_000_000;
/// The cache folder of enhanced copies.
pub(crate) const ENHANCED: &str = "enhanced";

/// How much of the redrawn picture each level lays over the plain one: 1 light, 2 medium, 3 strong.
fn strength(level: u8) -> f32 {
    match level {
        1 => 0.45,
        3 => 1.0,
        _ => 0.75,
    }
}

struct Loaded {
    session: Session,
    /// What it was made for: a fixed piece size is much faster.
    made_for: (usize, usize, usize),
    gpu: bool,
}
static LOADED: Mutex<Option<Loaded>> = Mutex::new(None);

fn load(app: &AppHandle, factor: usize, w: usize, h: usize, gpu: bool) -> Result<Loaded, String> {
    let file = format!("enhance-{factor}x{}.onnx", if gpu { "" } else { "-cpu" });
    let model = app.path().resource_dir().map_err(|e| e.to_string())?.join("enhance").join(file);
    if !model.is_file() {
        return Err("AI enhance isn't installed with this copy of Craftora.".into());
    }
    let env = crate::cutout::ORT_ENV.get().ok_or("Couldn't load AI enhance: ONNX Runtime isn't loaded.")?;
    let made = || -> ort::Result<Session> {
        let builder = Session::builder(env)?;
        let builder = if gpu {
            builder.with_execution_providers([DirectML::default().with_performance_preference(PerformancePreference::HighPerformance).build().error_on_failure()])?
        } else {
            // Half the processor: it can take hours, and the PC is still being used.
            builder.with_execution_providers([CPU::default().build()])?.with_intra_threads(std::thread::available_parallelism().map_or(2, |n| n.get() / 2).max(1))?
        };
        builder.with_dimension_override("w", w as i64)?.with_dimension_override("h", h as i64)?.commit_from_file(&model)
    };
    Ok(Loaded { session: made().map_err(|e| format!("Couldn't load AI enhance: {e}"))?, made_for: (factor, w, h), gpu })
}

/// A side of `length` pixels in `n` pieces of one size: that size, and each piece's start with the part kept of it.
fn split(length: usize, n: usize) -> (usize, Vec<(usize, usize, usize)>) {
    let size = (length + (n - 1) * SHARED).div_ceil(n).min(length);
    let start = |i: usize| if n == 1 { 0 } else { i * (length - size) / (n - 1) };
    let seam = |i: usize| if i == 0 { 0 } else if i == n { length } else { (start(i) + start(i - 1) + size) / 2 };
    (size, (0..n).map(|i| (start(i), seam(i), seam(i + 1))).collect())
}

/// How many pieces across and down keep each within `room` pixels.
fn pieces(w: usize, h: usize, room: usize) -> (usize, usize) {
    let (mut across, mut down) = (1, 1);
    while split(w, across).0 * split(h, down).0 > room {
        if split(w, across).0 >= split(h, down).0 { across += 1 } else { down += 1 }
    }
    (across, down)
}

/// `rgb` (`w` × `h`) through the network. `seen` gets the share done after each piece and stops it by answering false.
fn redraw(app: &AppHandle, rgb: &[u8], (w, h): (usize, usize), factor: usize, strength: f32, mut seen: impl FnMut(f64) -> bool) -> Result<Vec<u8>, String> {
    // Before any tensor: ort's first call would otherwise load Windows' own older onnxruntime.dll by name.
    crate::cutout::ensure_ort_loaded(app)?;
    let mut out = vec![0u8; w * h * factor * factor * 3];
    'again: loop {
        let room = ROOM.load(Ordering::Relaxed);
        let (across, down) = pieces(w, h, if room > 0 { room } else { PIECE });
        let ((pw, columns), (ph, rows)) = (split(w, across), split(h, down));
        for (n, (&(x, left, right), &(y, top, bottom))) in rows.iter().flat_map(|row| columns.iter().map(move |column| (column, row))).enumerate() {
            let mut guard = LOADED.lock().map_err(|_| "Couldn't load AI enhance: try again.".to_string())?;
            let fits = guard.as_ref().is_some_and(|l| l.made_for == (factor, pw, ph) && l.gpu == (room > 0));
            if !fits {
                // The old one goes first: a small card can't hold both.
                *guard = None;
                match load(app, factor, pw, ph, room > 0) {
                    Ok(loaded) => *guard = Some(loaded),
                    Err(e) if room > 0 => {
                        crate::diag::note(format!("enhance: no graphics card for it ({e}), using the processor"));
                        ROOM.store(0, Ordering::Relaxed);
                        continue 'again;
                    }
                    Err(e) => return Err(e),
                }
            }
            let mut input = Vec::with_capacity(pw * ph * 3);
            (y..y + ph).for_each(|line| input.extend_from_slice(&rgb[(line * w + x) * 3..(line * w + x + pw) * 3]));
            let picture = Tensor::from_array(([1, ph, pw, 3], input)).map_err(|e| format!("Couldn't prepare the picture: {e}"))?;
            let much = Tensor::from_array(([1usize], vec![strength])).map_err(|e| format!("Couldn't prepare the picture: {e}"))?;
            let session = &mut guard.as_mut().expect("just loaded").session;
            let failed = match session.run(ort::inputs!["image" => &picture, "strength" => &much]) {
                Ok(outputs) => {
                    let (_, result) = outputs[0].try_extract_tensor::<u8>().map_err(|e| format!("Couldn't read the enhanced picture: {e}"))?;
                    if result.len() != pw * ph * factor * factor * 3 {
                        return Err("Couldn't read the enhanced picture: unexpected size.".into());
                    }
                    let (across, wide) = (pw * factor * 3, w * factor * 3);
                    for line in top * factor..bottom * factor {
                        let from = (line - y * factor) * across + (left - x) * factor * 3;
                        let length = (right - left) * factor * 3;
                        let to = line * wide + left * factor * 3;
                        out[to..to + length].copy_from_slice(&result[from..from + length]);
                    }
                    None
                }
                Err(e) => Some(e.to_string()),
            };
            if let Some(e) = failed {
                if room == 0 {
                    return Err(format!("Couldn't enhance the picture: {e}"));
                }
                // Out of graphics memory, most likely: smaller pieces, then the processor.
                let less = if room > PIECE / 4 { room / 2 } else { 0 };
                crate::diag::note(format!("enhance: the graphics card gave up on {pw}x{ph} ({e}); now {less}"));
                ROOM.store(less, Ordering::Relaxed);
                *guard = None;
                continue 'again;
            }
            drop(guard);
            if !seen((n + 1) as f64 / (across * down) as f64) {
                return Err("Cancelled".into());
            }
        }
        return Ok(out);
    }
}

/// Lets go of the network and its graphics memory. The next one tries the graphics card again: it may only have been
/// busy (a game), and the processor is some 40 times slower.
fn unload() {
    let _ = ROOM.compare_exchange(0, PIECE, Ordering::Relaxed, Ordering::Relaxed);
    if let Ok(mut loaded) = LOADED.lock() {
        *loaded = None;
    }
}

// --- Videos ---

/// Set by `enhance_stop`: what the editor asked for ends (an export's own ends with its job).
static STOP: AtomicBool = AtomicBool::new(false);
/// One at a time: they'd share one graphics card.
static BUSY: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());

/// A video cut into seconds: its copies hold whole ones, numbered from the file's start.
struct Seconds {
    /// Frames in each.
    frames: u64,
    fps: f64,
    /// Every frame of the video.
    total: u64,
}

impl Seconds {
    fn of(film: &Film) -> Seconds {
        Seconds { frames: (film.fps.round() as u64).max(1), fps: film.fps, total: ((film.length * film.fps).round() as u64).max(1) }
    }
    fn count(&self) -> u64 {
        self.total.div_ceil(self.frames)
    }
    /// The seconds holding `start..end`.
    fn holding(&self, start: f64, end: f64) -> (u64, u64) {
        // A hair inside: a clip's end is often a rounded number just past the second it means.
        let first = (((start + 1e-3) * self.fps / self.frames as f64).floor().max(0.0) as u64).min(self.count() - 1);
        let last = (((end - 1e-3) * self.fps / self.frames as f64).ceil().max(0.0) as u64).clamp(first + 1, self.count());
        (first, last)
    }
    fn frames_in(&self, first: u64, last: u64) -> u64 {
        (last * self.frames).min(self.total) - first * self.frames
    }
    /// When a second starts, in seconds (the last one's end: the video's).
    fn at(&self, second: u64) -> f64 {
        (second * self.frames).min(self.total) as f64 / self.fps
    }
}

/// The made copies `{name}-{first}-{last}.mp4` in `dir`.
fn copies(dir: &Path, name: &str) -> Vec<(u64, u64)> {
    let part = |file: String| {
        let (first, last) = file.strip_prefix(name)?.strip_prefix('-')?.strip_suffix(".mp4")?.split_once('-')?;
        Some((first.parse().ok()?, last.parse().ok()?))
    };
    std::fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|entry| part(entry.file_name().into_string().ok()?)).collect()
}

/// The narrowest of `copies` holding `first..last`, so the preview and the export pick the same one.
fn covering(copies: &[(u64, u64)], (first, last): (u64, u64)) -> Option<(u64, u64)> {
    copies.iter().copied().filter(|&(a, b)| a <= first && last <= b).min_by_key(|&(a, b)| (b - a, a))
}

/// Where each part of a new copy comes from.
#[derive(Debug, PartialEq, Clone, Copy)]
enum Piece {
    /// A second made on its own.
    Second(u64),
    /// Seconds `.2` to `.3` of the copy holding `.0` to `.1`.
    Copy(u64, u64, u64, u64),
}

/// `first..last` put together from what's `made` and the `copies` there are; the seconds nothing has yet are missing.
fn patchwork((first, last): (u64, u64), made: impl Fn(u64) -> bool, copies: &[(u64, u64)]) -> (Vec<Piece>, Vec<u64>) {
    let (mut from, mut missing, mut at) = (Vec::new(), Vec::new(), first);
    while at < last {
        // The copy that reaches furthest from here.
        if let Some(&(a, b)) = copies.iter().filter(|&&(a, b)| a <= at && at < b).max_by_key(|&&(_, b)| b) {
            from.push(Piece::Copy(a, b, at, b.min(last)));
            at = b.min(last);
            continue;
        }
        if !made(at) {
            missing.push(at);
        }
        from.push(Piece::Second(at));
        at += 1;
    }
    (from, missing)
}

fn ffmpeg(app: &AppHandle, args: &[&str]) -> Result<std::process::Command, String> {
    let mut command: std::process::Command = crate::engine::command(app, FFMPEG)?.args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).into();
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    Ok(command)
}

fn started(mut command: std::process::Command) -> Result<Child, String> {
    command.spawn().map_err(|e| format!("Couldn't start FFmpeg: {e}"))
}

/// Writes seconds of frames as they come, each second a small file of its own starting on a whole frame, so they join
/// without being made again. A second cut short (it was stopped) leaves nothing.
fn write_seconds(app: &AppHandle, frames: Receiver<Vec<u8>>, seconds: &[(PathBuf, u64)], (w, h): (usize, usize), rate: &str) -> Result<(), String> {
    let (size, threads) = (format!("{w}x{h}"), crate::encoders::quick_threads());
    for (file, count) in seconds {
        let part = file.with_extension("part");
        let (every, out) = (count.max(&1).to_string(), part.to_string_lossy().into_owned());
        #[rustfmt::skip]
        let mut command = ffmpeg(app, &[
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-video_size", &size, "-framerate", rate, "-i", "pipe:0",
            "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-bf", "0", "-g", &every, "-threads:v", &threads,
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-f", "mp4", &out,
        ])?;
        command.stdin(Stdio::piped());
        let mut child = started(command)?;
        let _tied = crate::engine::tie(child.id());
        let mut pipe = child.stdin.take().ok_or("Couldn't start FFmpeg.")?;
        let mut whole = true;
        for _ in 0..*count {
            let Ok(frame) = frames.recv() else {
                whole = false;
                break;
            };
            if pipe.write_all(&frame).is_err() {
                whole = false;
                break;
            }
        }
        drop(pipe);
        let saved = child.wait().is_ok_and(|status| status.success());
        if !(whole && saved) {
            let _ = std::fs::remove_file(&part);
            // Stopped: the frames ended early, and nobody waits for this answer.
            return Err("Couldn't save the enhanced video. Is the disk full?".into());
        }
        std::fs::rename(&part, file).map_err(|e| format!("Couldn't save the enhanced video: {e}"))?;
    }
    Ok(())
}

/// Makes `run` (seconds in a row) of the film, each into the file `file_of` names.
fn make_run(app: &AppHandle, film: &Film, seconds: &Seconds, run: &[u64], factor: usize, strength: f32, file_of: &dyn Fn(u64) -> PathBuf, seen: &mut dyn FnMut() -> bool) -> Result<(), String> {
    let (first, last) = (run[0], run[run.len() - 1] + 1);
    let count = seconds.frames_in(first, last);
    let (w, h) = (film.width, film.height);
    // A quarter of a frame early: the frame that belongs there is the first one, whichever way its time is rounded.
    let from = format!("{:.6}", (seconds.at(first) - 0.25 / seconds.fps).max(0.0));
    let matrix = if film.assumed_hd { ":in_color_matrix=bt709" } else { "" };
    // Its last frame stands for any the file turns out not to have.
    let filter = format!("{}fps={}:start_time=0,scale={w}:{h}:flags=bicubic{matrix},format=rgb24,setsar=1,tpad=stop=-1:stop_mode=clone", film.tone, film.rate);
    let (input, frames) = (film.path.to_string_lossy().into_owned(), count.to_string());
    let mut command = ffmpeg(app, &["-ss", &from, "-i", &input, "-map", "0:v:0", "-vf", &filter, "-frames:v", &frames, "-f", "rawvideo", "pipe:1"])?;
    command.stdout(Stdio::piped());
    let mut reader = started(command)?;
    let _tied = crate::engine::tie(reader.id());
    let mut pipe = reader.stdout.take().ok_or("Couldn't start FFmpeg.")?;
    let files: Vec<(PathBuf, u64)> = run.iter().map(|&s| (file_of(s), seconds.frames_in(s, s + 1))).collect();
    let made = std::thread::scope(|scope| {
        // Reading and saving run beside the network, a few frames ahead and behind, so it never waits for them.
        let (read, frames) = sync_channel::<Vec<u8>>(2);
        let (done, ready) = sync_channel::<Vec<u8>>(2);
        scope.spawn(move || {
            for _ in 0..count {
                let mut frame = vec![0u8; w * h * 3];
                if pipe.read_exact(&mut frame).is_err() || read.send(frame).is_err() {
                    break;
                }
            }
        });
        let saving = scope.spawn(|| write_seconds(app, ready, &files, (w * factor, h * factor), &film.rate));
        let mut made = Ok(());
        for _ in 0..count {
            let step = frames.recv().map_err(|_| "Couldn't read the video.".to_string()).and_then(|frame| redraw(app, &frame, (w, h), factor, strength, |_| true));
            match step {
                Ok(frame) => {
                    // The saving stopped by itself: it says why below.
                    if done.send(frame).is_err() {
                        break;
                    }
                    if !seen() {
                        made = Err("Cancelled".to_string());
                        break;
                    }
                }
                Err(e) => {
                    made = Err(e);
                    break;
                }
            }
        }
        // Both ends let go, so neither thread waits for the other.
        drop((done, frames));
        let saved = saving.join().unwrap_or_else(|_| Err("Couldn't save the enhanced video.".into()));
        made.and(saved)
    });
    let _ = reader.kill();
    let _ = reader.wait();
    made
}

/// The pieces joined as they are, with the file's own sound beside them.
fn join(app: &AppHandle, film: &Film, seconds: &Seconds, (first, last): (u64, u64), from: &[Piece], names: (&dyn Fn(u64) -> PathBuf, &dyn Fn(u64, u64) -> PathBuf), out: &Path) -> Result<(), String> {
    let quoted = |path: PathBuf| path.to_string_lossy().replace('\\', "/").replace('\'', r"'\''");
    let mut list = String::from("ffconcat version 1.0\n");
    for piece in from {
        match *piece {
            Piece::Second(s) => list += &format!("file '{}'\n", quoted(names.0(s))),
            Piece::Copy(a, b, start, end) => {
                let within = |s: u64| seconds.at(s) - seconds.at(a);
                // Half a frame early, so the first and last frames are never a matter of rounding.
                let half = 0.5 / seconds.fps;
                list += &format!("file '{}'\ninpoint {:.6}\noutpoint {:.6}\n", quoted(names.1(a, b)), (within(start) - half).max(0.0), within(end) - half);
            }
        }
    }
    let (list_file, part) = (out.with_extension("txt"), out.with_extension("part"));
    std::fs::write(&list_file, list).map_err(|e| format!("Couldn't save the enhanced video: {e}"))?;
    let (list_text, input, part_text) = (list_file.to_string_lossy().into_owned(), film.path.to_string_lossy().into_owned(), part.to_string_lossy().into_owned());
    let (ss, t) = (format!("{:.6}", seconds.at(first)), format!("{:.6}", seconds.at(last) - seconds.at(first)));
    // Every frame at its own time, counted from the start: each part cut out of a copy is half a frame off.
    let (num, den) = film.rate.split_once('/').unwrap_or((&film.rate, "1"));
    let times = format!("setts=ts=N*{den}/{num}/TB:duration={den}/{num}/TB");
    #[rustfmt::skip]
    let command = ffmpeg(app, &[
        "-f", "concat", "-safe", "0", "-i", &list_text, "-ss", &ss, "-t", &t, "-i", &input, "-map", "0:v:0", "-map", "1:a:0?",
        "-c:v", "copy", "-bsf:v", &times, "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-f", "mp4", &part_text,
    ])?;
    let mut child = started(command)?;
    let _tied = crate::engine::tie(child.id());
    let joined = child.wait().is_ok_and(|status| status.success());
    let _ = std::fs::remove_file(&list_file);
    if !joined {
        let _ = std::fs::remove_file(&part);
        return Err("Couldn't save the enhanced video. Is the disk full?".into());
    }
    std::fs::rename(&part, out).map_err(|e| format!("Couldn't save the enhanced video: {e}"))
}

/// Everything about a clip's enhanced copy that doesn't need making it.
struct Place {
    film: Film,
    seconds: Seconds,
    name: String,
    wanted: (u64, u64),
}

async fn place(app: &AppHandle, path: &Path, factor: u8, level: u8, (start, end): (f64, f64)) -> Result<Place, String> {
    let film = film_of(app, path).await?;
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let mut hasher = DefaultHasher::new();
    (path, modified, factor, level, &film.tone, "general-x4v3").hash(&mut hasher);
    let seconds = Seconds::of(&film);
    let wanted = seconds.holding(start.clamp(0.0, film.length), end.clamp(0.0, film.length));
    Ok(Place { film, seconds, name: format!("{:016x}", hasher.finish()), wanted })
}

impl Place {
    /// The copy in `dir` that holds the clip's part, with where in the file it starts and ends.
    fn found(&self, dir: &Path) -> Option<(PathBuf, f64, f64)> {
        let (a, b) = covering(&copies(dir, &self.name), self.wanted)?;
        let copy = dir.join(format!("{}-{a}-{b}.mp4", self.name));
        // Used today: the start-up cleaning (local.rs) goes by it, and Windows doesn't note when a file was read.
        let _ = std::fs::File::options().append(true).open(&copy).and_then(|f| f.set_modified(std::time::SystemTime::now()));
        Some((copy, self.seconds.at(a), self.seconds.at(b)))
    }
}

fn cache(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join(ENHANCED))
}

/// The enhanced copy holding `start..end` of a file, if it has been made: its path and the part of the file it holds.
pub(crate) async fn made(app: &AppHandle, path: &Path, factor: u8, level: u8, part: (f64, f64)) -> Result<Option<(PathBuf, f64, f64)>, String> {
    Ok(place(app, path, factor, level, part).await?.found(&cache(app)?))
}

/// AI enhance: `start..end` of the file at `path` (the part a clip uses, in whole seconds) enhanced into a copy, or the
/// one made before; returns it with the part of the file it holds. `dir`: where it goes instead of the cache (an
/// export's download, gone after it). `progress` gets the percent and the seconds left (0: not known yet); under an
/// export's `job` it stops when the export is cancelled, else at `enhance_stop`. An HDR video's copy is in ordinary colours, as Stabilize's.
pub(crate) async fn enhanced(
    app: &AppHandle,
    job: Option<&str>,
    dir: Option<&Path>,
    path: &Path,
    (factor, level): (u8, u8),
    part: (f64, f64),
    progress: impl Fn(f64, f64) + Send + 'static,
) -> Result<(PathBuf, f64, f64), String> {
    if !matches!(factor, 1 | 2) {
        return Err("Couldn't enhance the video: unknown size.".into());
    }
    let dir = dir.map_or_else(|| cache(app), |d| Ok(d.to_path_buf()))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't enhance the video: {e}"))?;
    let place = place(app, path, factor, level, part).await?;
    if let Some(copy) = place.found(&dir) {
        return Ok(copy);
    }
    let cancelled = |app: &AppHandle, job: Option<&str>| job.map_or(STOP.load(Ordering::Relaxed), |id| app.state::<crate::jobs::Jobs>().is_cancelled(id));
    // Another one is being made: after it (it may be the very same).
    let _busy = loop {
        if let Ok(guard) = BUSY.try_lock() {
            break guard;
        }
        if cancelled(app, job) {
            return Err("Cancelled".into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    };
    if let Some(copy) = place.found(&dir) {
        return Ok(copy);
    }
    let (app, job) = (app.clone(), job.map(str::to_string));
    let work = move || {
        let Place { film, seconds, name, wanted } = &place;
        let second = |s: u64| dir.join(format!("{name}.{s}.mp4"));
        let copy = |a: u64, b: u64| dir.join(format!("{name}-{a}-{b}.mp4"));
        let (from, missing) = patchwork(*wanted, |s| second(s).is_file(), &copies(&dir, name));
        let total: u64 = missing.iter().map(|&s| seconds.frames_in(s, s + 1)).sum();
        // What was made before counts as done, so going on after a stop goes on from that percent.
        let all = seconds.frames_in(wanted.0, wanted.1);
        // Counted from two seconds in: loading it and the card waking up (`enhance_try`) would make the wait look far longer.
        let (begun, mut done, mut warm) = (Instant::now(), 0u64, None);
        let mut seen = || {
            done += 1;
            if warm.is_none() && begun.elapsed().as_secs() >= 2 {
                warm = Some((Instant::now(), done));
            }
            let left = warm.filter(|w| done > w.1).map_or(0.0, |(since, at)| since.elapsed().as_secs_f64() / (done - at) as f64 * (total - done) as f64);
            progress(100.0 * (all - total + done) as f64 / all as f64, left);
            !cancelled(&app, job.as_deref())
        };
        // Seconds in a row are read in one go.
        for run in missing.chunk_by(|a, b| a + 1 == *b) {
            make_run(&app, film, seconds, run, factor as usize, strength(level), &second, &mut seen)?;
        }
        let out = copy(wanted.0, wanted.1);
        join(&app, film, seconds, *wanted, &from, (&second, &copy), &out)?;
        for piece in &from {
            if let Piece::Second(s) = piece {
                let _ = std::fs::remove_file(second(*s));
            }
        }
        Ok((out, seconds.at(wanted.0), seconds.at(wanted.1)))
    };
    let made = tauri::async_runtime::spawn_blocking(work).await.map_err(|e| format!("Couldn't enhance the video: {e}"))?;
    unload();
    made
}

// --- What the editor asks for ---

/// A copy for the preview: its path and the part of the file it holds.
#[derive(Serialize)]
pub struct EnhancedCopy {
    path: String,
    from: f64,
    to: f64,
}

fn hand_over(app: &AppHandle, opened: &OpenedFiles, (path, from, to): (PathBuf, f64, f64)) -> Result<EnhancedCopy, String> {
    let path = normalize(&path)?;
    allow_preview(app, &path)?;
    opened.allow(path.clone());
    Ok(EnhancedCopy { path: path.to_string_lossy().into_owned(), from, to })
}

fn opened_file(opened: &OpenedFiles, path: &str) -> Result<PathBuf, String> {
    let file = normalize(Path::new(path))?;
    if opened.contains(&file) { Ok(file) } else { Err("Open the file first.".into()) }
}

/// The enhanced copy for a clip using `start..end` of an opened video, if it has been made.
#[tauri::command]
pub async fn enhanced_copy(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, factor: u8, level: u8, start: f64, end: f64) -> Result<Option<EnhancedCopy>, String> {
    let file = opened_file(&opened, &path)?;
    made(&app, &file, factor, level, (start, end)).await?.map(|copy| hand_over(&app, &opened, copy)).transpose()
}

/// Makes that copy, with `enhance-progress` events named `id`.
#[tauri::command]
pub async fn enhance_video(app: AppHandle, opened: State<'_, OpenedFiles>, id: String, path: String, factor: u8, level: u8, start: f64, end: f64) -> Result<EnhancedCopy, String> {
    let file = opened_file(&opened, &path)?;
    if !(start.is_finite() && end.is_finite() && start < end) {
        return Err("Nothing to enhance.".into());
    }
    STOP.store(false, Ordering::Relaxed);
    let told = app.clone();
    let copy = enhanced(&app, None, None, &file, (factor, level), (start, end), move |percent, left| {
        let _ = told.emit("enhance-progress", serde_json::json!({ "id": id, "percent": percent, "left": left }));
    })
    .await?;
    hand_over(&app, &opened, copy)
}

#[tauri::command]
pub fn enhance_stop() {
    STOP.store(true, Ordering::Relaxed);
}

/// One picture before and after, at full strength (the page lays them over each other for the lighter ones).
#[derive(Serialize)]
pub struct Trial {
    before: String,
    after: String,
    width: usize,
    height: usize,
    /// How long one frame of a video takes on this PC (0 for a photo), and whether the graphics card did it.
    seconds: f64,
    gpu: bool,
    /// The video's frames a second (0 for a photo).
    fps: f64,
}

/// The largest photo tried whole; of a bigger one its middle is.
const TRY_WIDTH: u32 = 2400;
const TRY_HEIGHT: u32 = 1800;

fn jpeg(rgb: &[u8], w: usize, h: usize) -> Result<String, String> {
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 95).encode(rgb, w as u32, h as u32, image::ExtendedColorType::Rgb8).map_err(|e| format!("Couldn't show the picture: {e}"))?;
    Ok(format!("data:image/jpeg;base64,{}", base64_encode(&out)))
}

/// Tries AI enhance on one picture: an opened video's at `at` seconds, or a photo.
#[tauri::command]
pub async fn enhance_try(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, at: Option<f64>, factor: u8) -> Result<Trial, String> {
    if !matches!(factor, 1 | 2) {
        return Err("Couldn't enhance it: unknown size.".into());
    }
    let file = opened_file(&opened, &path)?;
    let film = if at.is_some() { Some(film_of(&app, &file).await?) } else { None };
    let factor = factor as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let (rgb, w, h) = match &film {
            Some(film) => {
                let matrix = if film.assumed_hd { ":in_color_matrix=bt709" } else { "" };
                let filter = format!("{}scale={}:{}:flags=bicubic{matrix},format=rgb24", film.tone, film.width, film.height);
                // Never past the last frame.
                let ss = format!("{:.3}", at.unwrap_or(0.0).clamp(0.0, (film.length - 1.5 / film.fps).max(0.0)));
                let mut command = ffmpeg(&app, &["-ss", &ss, "-i", &file.to_string_lossy(), "-map", "0:v:0", "-vf", &filter, "-frames:v", "1", "-f", "rawvideo", "pipe:1"])?;
                let output = command.stdout(Stdio::piped()).output().map_err(|e| format!("Couldn't start FFmpeg: {e}"))?;
                if output.stdout.len() != film.width * film.height * 3 {
                    return Err("Couldn't read a frame of this video.".to_string());
                }
                (output.stdout, film.width, film.height)
            }
            None => {
                let photo = crate::cutout::read_picture(&file)?;
                let (w, h) = (photo.width().min(TRY_WIDTH), photo.height().min(TRY_HEIGHT));
                let part = photo.crop_imm((photo.width() - w) / 2, (photo.height() - h) / 2, w, h).to_rgb8();
                (part.into_raw(), w as usize, h as usize)
            }
        };
        let mut after = redraw(&app, &rgb, (w, h), factor, 1.0, |_| true)?;
        // The first go also loads it, and a graphics card takes about a second to wake up (ten times slower until then):
        // the quickest of the goes after it is what a long clip gets.
        let (begun, mut seconds) = (Instant::now(), f64::INFINITY);
        while film.is_some() && (seconds.is_infinite() || begun.elapsed().as_secs_f64() < 1.2) {
            let go = Instant::now();
            after = redraw(&app, &rgb, (w, h), factor, 1.0, |_| true)?;
            seconds = seconds.min(go.elapsed().as_secs_f64());
        }
        let gpu = ROOM.load(Ordering::Relaxed) > 0;
        unload();
        Ok(Trial {
            before: jpeg(&rgb, w, h)?,
            after: jpeg(&after, w * factor, h * factor)?,
            width: w * factor,
            height: h * factor,
            seconds: if film.is_some() { seconds } else { 0.0 },
            gpu,
            fps: film.map_or(0.0, |f| f.fps),
        })
    })
    .await
    .map_err(|e| format!("Couldn't enhance it: {e}"))?
}

/// The photo at `path` enhanced, its see-through parts kept, as a picture in memory.
pub(crate) fn enhanced_picture(app: &AppHandle, path: &Path, factor: usize, level: u8, seen: impl FnMut(f64) -> bool) -> Result<Vec<u8>, String> {
    let photo = crate::cutout::read_picture(path)?.into_rgba8();
    let (w, h) = (photo.width() as usize, photo.height() as usize);
    if w * h * factor * factor > MAX_OUT_PIXELS {
        return Err(if factor > 1 { "The photo is too big to make twice as big: pick Same size.".into() } else { "The photo is too big to enhance.".to_string() });
    }
    let rgb: Vec<u8> = photo.pixels().flat_map(|p| [p[0], p[1], p[2]]).collect();
    let new = redraw(app, &rgb, (w, h), factor, strength(level), seen);
    unload();
    let new = new?;
    let (ow, oh) = ((w * factor) as u32, (h * factor) as u32);
    let mut png = Vec::new();
    let failed = |e: image::ImageError| format!("Couldn't save the enhanced photo: {e}");
    if photo.pixels().all(|p| p[3] == 255) {
        image::RgbImage::from_raw(ow, oh, new).ok_or("Couldn't read the enhanced picture.")?.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).map_err(failed)?;
    } else {
        let alpha = image::GrayImage::from_raw(w as u32, h as u32, photo.pixels().map(|p| p[3]).collect()).ok_or("Couldn't read the picture.")?;
        let alpha = image::imageops::resize(&alpha, ow, oh, image::imageops::FilterType::CatmullRom);
        let both = new.as_chunks::<3>().0.iter().zip(alpha.as_raw()).flat_map(|(c, &a)| [c[0], c[1], c[2], a]).collect();
        image::RgbaImage::from_raw(ow, oh, both).ok_or("Couldn't read the enhanced picture.")?.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).map_err(failed)?;
    }
    Ok(png)
}

/// AI enhance for a photo: a new picture beside Craftora's cut-outs, with `enhance-progress` events named `id`.
#[tauri::command]
pub async fn enhance_photo(app: AppHandle, opened: State<'_, OpenedFiles>, id: String, path: String, factor: u8, level: u8) -> Result<String, String> {
    if !matches!(factor, 1 | 2) {
        return Err("Couldn't enhance the photo: unknown size.".into());
    }
    let file = opened_file(&opened, &path)?;
    STOP.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let begun = Instant::now();
        let png = enhanced_picture(&app, &file, factor as usize, level, |share| {
            let left = begun.elapsed().as_secs_f64() / share * (1.0 - share);
            let _ = app.emit("enhance-progress", serde_json::json!({ "id": id, "percent": share * 100.0, "left": left }));
            !STOP.load(Ordering::Relaxed)
        })?;
        crate::cutout::save_png_bytes(&app, &png)
    })
    .await
    .map_err(|e| format!("Couldn't enhance the photo: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_cover_a_picture_once_and_fit_the_card() {
        for (w, h, room) in [(1280, 720, PIECE), (1920, 1080, PIECE), (3840, 2160, PIECE), (1080, 1920, PIECE / 4), (7000, 5, PIECE), (1, 1, PIECE)] {
            let (across, down) = pieces(w, h, room);
            for (length, n) in [(w, across), (h, down)] {
                let (size, parts) = split(length, n);
                let mut at = 0;
                for &(start, from, to) in &parts {
                    assert_eq!(from, at, "{w}x{h}: nothing twice, nothing left out");
                    assert!(start <= from && to <= start + size && start + size <= length);
                    // Away from the piece's edges, but at the picture's own.
                    assert!(from == 0 || from - start >= SHARED / 2 - 1);
                    assert!(to == length || start + size - to >= SHARED / 2 - 1);
                    at = to;
                }
                assert_eq!(at, length);
            }
            assert!(split(w, across).0 * split(h, down).0 <= room);
        }
        assert_eq!(pieces(1280, 720, PIECE), (1, 1));
    }

    #[test]
    fn whole_seconds_hold_the_clip() {
        let film = Seconds { frames: 30, fps: 30000.0 / 1001.0, total: 300 };
        assert_eq!(film.count(), 10);
        assert_eq!(film.holding(0.0, 10.01), (0, 10));
        assert_eq!(film.holding(2.5, 3.2), (2, 4));
        // Just past a second, by rounding: not another one for it.
        assert_eq!(film.holding(film.at(3) - 0.0004, film.at(5) + 0.0004), (3, 5));
        assert!((film.at(10) - 10.01).abs() < 1e-9);
        let short = Seconds { frames: 25, fps: 25.0, total: 30 };
        assert_eq!((short.count(), short.frames_in(1, 2), short.frames_in(0, 2)), (2, 5, 30));
        assert_eq!(short.holding(1.2, 1.2), (1, 2));
    }

    #[test]
    fn a_longer_clip_only_makes_what_is_missing() {
        // The copy of 4..8 and a second that was finished before a stop.
        let (from, missing) = patchwork((2, 10), |s| s == 9, &[(4, 8)]);
        assert_eq!(missing, [2, 3, 8]);
        assert_eq!(from, [Piece::Second(2), Piece::Second(3), Piece::Copy(4, 8, 4, 8), Piece::Second(8), Piece::Second(9)]);
        // Two copies side by side are only joined.
        assert_eq!(patchwork((1, 6), |_| false, &[(0, 3), (3, 9)]), (vec![Piece::Copy(0, 3, 1, 3), Piece::Copy(3, 9, 3, 6)], vec![]));
        assert_eq!(covering(&[(0, 9), (2, 6), (3, 5)], (3, 6)), Some((2, 6)));
        assert_eq!(covering(&[(0, 3), (3, 9)], (2, 4)), None);
    }
}
