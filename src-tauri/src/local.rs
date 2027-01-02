//! "Open file": read a video or audio file on this PC with ffprobe, so it can be
//! trimmed and converted offline with FFmpeg alone.

use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::process::CommandEvent;

use crate::engine::{run_to_end, FFMPEG};
use crate::media::{codec_name, MediaSource, Stream};

pub const FFPROBE: &str = "ffprobe";

/// Files the user opened through the picker or by dropping them on the window.
/// Jobs may only read these, so the UI can't point FFmpeg at arbitrary paths.
#[derive(Default)]
pub struct OpenedFiles(Mutex<HashSet<PathBuf>>);

impl OpenedFiles {
    pub fn contains(&self, path: &Path) -> bool {
        self.0.lock().unwrap().contains(path)
    }
    pub fn allow(&self, path: PathBuf) {
        self.0.lock().unwrap().insert(path);
    }
}

#[derive(Deserialize)]
struct Probe {
    format: ProbeFormat,
    #[serde(default)]
    streams: Vec<ProbeStream>,
}

#[derive(Deserialize)]
struct ProbeFormat {
    duration: Option<String>,
    size: Option<String>,
    /// e.g. "mov,mp4,m4a,3gp,3g2,mj2" or "avi".
    format_name: Option<String>,
}

#[derive(Deserialize)]
struct ProbeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    avg_frame_rate: Option<String>,
    bit_rate: Option<String>,
    nb_frames: Option<String>,
    duration: Option<String>,
    disposition: Option<Disposition>,
    #[serde(default)]
    side_data_list: Vec<SideData>,
    sample_aspect_ratio: Option<String>,
    color_transfer: Option<String>,
    color_space: Option<String>,
    pix_fmt: Option<String>,
    color_range: Option<String>,
    channels: Option<u32>,
}

#[derive(Deserialize)]
struct Disposition {
    #[serde(default)]
    attached_pic: u8,
}

/// A phone video's "turn me" mark (a display matrix) carries the turn in degrees.
#[derive(Deserialize)]
struct SideData {
    rotation: Option<f64>,
}

/// Absolute path without Windows' `\\?\` verbatim prefix (which breaks preview URLs).
/// Used both when opening a file and when checking a job, so the two always match.
pub fn normalize(path: &Path) -> Result<PathBuf, String> {
    let full = path.canonicalize().map_err(|e| format!("Couldn't open the file: {e}"))?;
    let text = full.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => Ok(PathBuf::from(rest)),
        _ => Ok(full),
    }
}

async fn run_probe(app: &AppHandle, path: &Path) -> Result<Probe, String> {
    let path_text = path.to_string_lossy();
    let output = run_to_end(
        app,
        FFPROBE,
        &[
            "-v", "error",
            "-probesize", "5M",
            "-analyzeduration", "1M",
            "-print_format", "json",
            "-show_format",
            "-show_streams",
            &path_text,
        ],
    )
    .await?;
    if !output.status.success() {
        return Err("Craftora can't read this file. It may be damaged or not a video or audio file.".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|e| format!("Unexpected answer from ffprobe: {e}"))
}

impl ProbeStream {
    fn is_video(&self) -> bool {
        // Cover art in music files shows up as a video stream; it isn't video.
        self.codec_type.as_deref() == Some("video") && self.disposition.as_ref().is_none_or(|d| d.attached_pic == 0)
    }
    fn is_audio(&self) -> bool {
        self.codec_type.as_deref() == Some("audio")
    }
    /// HDR, as phones film it: PQ (HDR10) or HLG brightness.
    fn is_hdr(&self) -> bool {
        matches!(self.color_transfer.as_deref(), Some("smpte2084" | "arib-std-b67"))
    }
    /// How wide a pixel is for its height: 1 for almost every video. A hair off (1%: some downloads say 405:404) counts as
    /// square, as it always did here.
    fn pixel_shape(&self) -> f64 {
        let shape = self.sample_aspect_ratio.as_deref().and_then(|r| r.split_once(':')).and_then(|(a, b)| Some(a.parse::<f64>().ok()? / b.parse::<f64>().ok()?));
        shape.filter(|r| (0.1..=10.0).contains(r) && (r - 1.0).abs() > 0.01).unwrap_or(1.0)
    }
    /// `ProbeInfo.assumed_hd`.
    fn assumed_hd(&self) -> bool {
        matches!(self.color_space.as_deref(), None | Some("unknown")) && self.height.is_some_and(|h| h >= 720) && self.pix_fmt.as_deref().is_some_and(|p| p.starts_with("yuv"))
    }
    /// `ProbeInfo.sd`.
    fn is_sd(&self) -> bool {
        matches!(self.color_space.as_deref(), None | Some("unknown" | "smpte170m" | "bt470bg"))
            && !self.assumed_hd()
            && !self.is_hdr()
            && self.pix_fmt.as_deref().is_some_and(|p| p.starts_with("yuv420p") || p.starts_with("yuv422p"))
            && [self.width, self.height].iter().all(|side| side.is_some_and(|s| s % 2 == 0))
    }
}

/// FFmpeg filters that turn an HDR picture (PQ or HLG, BT.2020) into ordinary colours (SDR, BT.709): its usual white
/// (203 nits) stays white and only brighter highlights are eased in. Without them FFmpeg reads the numbers as SDR and
/// the picture comes out pale (a test pattern: 8 dB from the original, 21 dB with them).
pub const HDR_TO_SDR: &str = "zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.8:desat=0,zscale=t=bt709:m=bt709:r=tv";

/// For an HDR export: an HDR picture (PQ or HLG) as 10-bit PQ, BT.2020.
/// shortcut: a PQ video goes through this too (a round trip that changes nothing but takes time); skip it for PQ if 4K
/// HDR exports turn out too slow.
pub const HDR_TO_PQ: &str = "zscale=t=linear:npl=203,format=gbrpf32le,zscale=t=smpte2084:m=2020_ncl:r=tv:npl=203,format=yuv420p10le";

/// For an HDR export: an ordinary picture (read as BT.709, as players read our SDR exports) raised to PQ, BT.2020, its
/// white at 203 nits as HDR videos' usual white, its see-through kept. zscale loses the see-through of the lower part when
/// it writes 4:2:0 with alpha itself, so it writes 4:4:4.
pub const SDR_TO_PQ: &str = "format=yuva420p:color_spaces=bt709:color_ranges=tv,setparams=color_primaries=bt709:color_trc=bt709,zscale=t=linear:npl=203,format=gbrapf32le,zscale=p=2020:t=smpte2084:m=2020_ncl:r=tv:npl=203,format=yuva444p10le";

/// What the export step needs to know about an input file.
pub struct ProbeInfo {
    pub has_video: bool,
    pub has_audio: bool,
    /// Frames a second of the video, when known (Smooth slow-mo cuts its pieces on real frames).
    pub fps: Option<f64>,
    /// The video is stored on its side and marked to be turned when played (phones do this). FFmpeg turns it on the
    /// processor only, so such a video isn't exported on the graphics card (project.rs `gpu_picture`).
    pub turned: bool,
    /// A video whose pixels aren't square (a DVD's, some camcorders'): stored narrower or lower than it's shown. The export
    /// squares them first (project.rs `as_played`), on the processor.
    pub oblong: bool,
    /// An HDR video (`HDR_TO_SDR`): converted on the processor, so not exported on the graphics card either.
    pub hdr: bool,
    /// The video doesn't say how its colours are stored and is 720 or taller: the player reads those as HD colour
    /// (BT.709), FFmpeg as SD's, so the export labels them (project.rs `as_played`).
    pub assumed_hd: bool,
    /// A video with SD's colours (BT.601), of a kind `colorspace` takes (4:2:0 or 4:2:2, even sides): scaling turns those
    /// into HD's up to 3 levels too low, so the export does it before (project.rs `as_played`).
    pub sd: bool,
    /// The picture's size as it's shown (a video stored on its side turned, its pixels square), when known: where a keyframed clip's box
    /// sits in the export (project.rs `reference_box`).
    pub size: Option<(u32, u32)>,
    /// Its sound has one channel: the export copies it to both sides, as the preview plays it (FFmpeg's own
    /// stereo from mono is 3 dB quieter).
    pub mono: bool,
    /// A video that uses the full range of numbers for its colours (some phones film so).
    pub full: bool,
}

/// The file's (first) sound has one channel.
fn is_mono(probe: &Probe) -> bool {
    probe.streams.iter().find(|s| s.is_audio()).is_some_and(|a| a.channels == Some(1))
}

/// FFmpeg's own stereo from mono is 3 dB quieter than the player's: one channel is copied to both sides instead.
const BOTH_SIDES: &str = "pan=stereo|c0=c0|c1=c0";

/// `image`: a photo, which browsers show pixel for pixel whatever it says about their shape.
pub async fn probe(app: &AppHandle, path: &Path, image: bool) -> Result<ProbeInfo, String> {
    let probe = run_probe(app, path).await?;
    let video = probe.streams.iter().find(|s| s.is_video());
    Ok(ProbeInfo {
        has_video: video.is_some(),
        has_audio: probe.streams.iter().any(|s| s.is_audio()),
        fps: video.and_then(|v| v.avg_frame_rate.as_deref()).and_then(frame_rate),
        turned: video.is_some_and(|v| v.side_data_list.iter().any(|s| s.rotation.is_some_and(|r| r.rem_euclid(360.0) != 0.0))),
        oblong: !image && video.is_some_and(|v| v.pixel_shape() != 1.0),
        hdr: video.is_some_and(ProbeStream::is_hdr),
        assumed_hd: video.is_some_and(ProbeStream::assumed_hd),
        sd: !image && video.is_some_and(ProbeStream::is_sd),
        size: video.and_then(|v| {
            let (w, h) = (v.width?, v.height?);
            // The side that's short grows, as in the player.
            let shape = if image { 1.0 } else { v.pixel_shape() };
            let (w, h) = ((f64::from(w) * shape.max(1.0)).round() as u32, (f64::from(h) / shape.min(1.0)).round() as u32);
            let sideways = v.side_data_list.iter().any(|s| s.rotation.is_some_and(|r| (r.rem_euclid(180.0) - 90.0).abs() < 1.0));
            Some(if sideways { (h, w) } else { (w, h) })
        }),
        mono: is_mono(&probe),
        full: video.is_some_and(|v| v.pix_fmt.as_deref().is_some_and(|p| p.starts_with("yuvj") || (p.starts_with("yuv") && v.color_range.as_deref() == Some("pc")))),
    })
}

/// Containers and codecs the WebView2 player opens. Anything else gets a preview copy.
const PLAYABLE_FORMATS: [&str; 8] = ["mp4", "mov", "matroska", "webm", "ogg", "mp3", "wav", "flac"];
const PLAYABLE_VIDEO: [&str; 4] = ["h264", "vp8", "vp9", "av1"];
const PLAYABLE_AUDIO: [&str; 10] =
    ["aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_u8"];

/// What the preview player needs made before it can play a file.
#[derive(Clone, Copy, PartialEq)]
enum Proxy {
    None,
    /// The picture plays, but the sound (AC-3, DTS, …) doesn't: make an AAC copy of the sound.
    Audio,
    /// The file doesn't play at all (AVI, HEVC, …): make a small H.264 copy.
    Video,
}

impl Proxy {
    fn needed(probe: &Probe) -> Proxy {
        let format = probe.format.format_name.as_deref().unwrap_or("");
        let container_ok = format.split(',').any(|f| PLAYABLE_FORMATS.contains(&f));
        let codec_ok = |s: &ProbeStream, list: &[&str]| s.codec_name.as_deref().is_some_and(|c| list.contains(&c));
        let video = probe.streams.iter().find(|s| s.is_video());
        let audio = probe.streams.iter().find(|s| s.is_audio());
        match (video, audio) {
            (Some(v), _) if !container_ok || !codec_ok(v, &PLAYABLE_VIDEO) => Proxy::Video,
            (_, Some(a)) if !container_ok || !codec_ok(a, &PLAYABLE_AUDIO) => Proxy::Audio,
            _ => Proxy::None,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Proxy::None => "",
            Proxy::Audio => "audio",
            Proxy::Video => "video",
        }
    }
}

/// Where the preview copy of `path` lives. The name changes when the file does, and for HDR videos (`hdr`), whose
/// older copies were made pale.
fn proxy_path(app: &AppHandle, path: &Path, kind: Proxy, hdr: bool, mono: bool) -> Result<PathBuf, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Couldn't read the file: {e}"))?;
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    if hdr {
        HDR_TO_SDR.hash(&mut hasher);
    }
    // Copies made before mono sound went to both sides at full level are made again.
    if mono {
        BOTH_SIDES.hash(&mut hasher);
    }
    meta.len().hash(&mut hasher);
    meta.modified().ok().hash(&mut hasher);
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Couldn't find the cache folder: {e}"))?
        .join(PREVIEWS);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    Ok(dir.join(format!("{:016x}-{}.mp4", hasher.finish(), kind.name())))
}

/// Lets the preview player read `path` through the asset protocol.
pub(crate) fn allow_preview(app: &AppHandle, path: &Path) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| format!("Couldn't allow the preview to read the file: {e}"))
}

/// Paths the preview plays for an opened file; empty for a part still to be made.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PreviewFiles {
    video: String,
    audio: String,
}

fn preview_files(path: &Path, kind: Proxy, proxy: Option<&Path>, has_video: bool) -> PreviewFiles {
    let text = |p: &Path| p.to_string_lossy().into_owned();
    match (kind, proxy) {
        (Proxy::None, _) => PreviewFiles { video: text(path), audio: String::new() },
        (Proxy::Video, Some(p)) => PreviewFiles { video: text(p), audio: String::new() },
        (Proxy::Video, None) => PreviewFiles::default(),
        // The picture plays from the original (silently) next to the sound copy.
        (Proxy::Audio, p) => PreviewFiles {
            video: if has_video { text(path) } else { String::new() },
            audio: p.map(text).unwrap_or_default(),
        },
    }
}

/// Makes the preview copy for an opened file that needs one (see `open_local`'s
/// `previewProxy`). Takes a few seconds per minute of video; the result is cached.
#[tauri::command]
pub async fn make_preview(app: AppHandle, opened: State<'_, OpenedFiles>, path: String) -> Result<PreviewFiles, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file again; Craftora only works on files you've opened.".into());
    }
    let probe = run_probe(&app, &path).await?;
    let kind = Proxy::needed(&probe);
    let has_video = probe.streams.iter().any(|s| s.is_video());
    if kind == Proxy::None {
        return Ok(preview_files(&path, kind, None, has_video));
    }
    let out = small_copy(&app, &path, &probe, kind, None).await?;
    Ok(preview_files(&path, kind, Some(&out), has_video))
}

/// The preview copy `kind` of the file `path`, made if there's none; `threads`: on no more than so many.
async fn small_copy(app: &AppHandle, path: &Path, probe: &Probe, kind: Proxy, threads: Option<usize>) -> Result<PathBuf, String> {
    let hdr = probe.streams.iter().any(|s| s.is_video() && s.is_hdr());
    let mono = is_mono(probe);
    let out = proxy_path(app, path, kind, hdr, mono)?;
    if !out.is_file() {
        let tmp = out.with_extension("part");
        let input = path.to_string_lossy();
        let tmp_text = tmp.to_string_lossy();
        let threads = threads.map(|n| n.to_string());
        let few: Vec<&str> = threads.iter().flat_map(|n| ["-threads", n]).collect();
        let mut args = [&["-y", "-hide_banner", "-v", "error"], few.as_slice(), &["-i", &input], few.as_slice()].concat();
        // Made small first: turning 4K itself into ordinary colours takes four times as long. Only detail finer than the copy's own pixels differs.
        let vf = format!("{SMALL}{}", if hdr { format!(",{HDR_TO_SDR}") } else { String::new() });
        let stereo = if mono { ["-af", BOTH_SIDES] } else { ["-ac", "2"] };
        match kind {
            Proxy::Audio => args.extend(["-map", "0:a:0", "-vn", "-sn", "-dn", "-c:a", "aac", "-b:a", "160k", stereo[0], stereo[1]]),
            // Small, fast to make, and a keyframe every second so scrubbing stays quick.
            _ => args.extend([
                "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
                "-vf", &vf,
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p", "-g", "30",
                "-c:a", "aac", "-b:a", "160k", stereo[0], stereo[1],
            ]),
        }
        args.extend(["-movflags", "+faststart", "-f", "mp4", &tmp_text]);
        let output = run_to_end(app, FFMPEG, &args).await?;
        if !output.status.success() {
            let _ = std::fs::remove_file(&tmp);
            let stderr = String::from_utf8_lossy(&output.stderr);
            let detail = stderr.lines().last().unwrap_or("FFmpeg stopped unexpectedly.");
            return Err(format!("Couldn't make a preview copy: {detail}"));
        }
        std::fs::rename(&tmp, &out).map_err(|e| format!("Couldn't save the preview copy: {e}"))?;
    }
    allow_preview(app, &out)?;
    Ok(out)
}

/// 720 lines at most on its short side, so a tall phone video isn't left 405 wide.
const SMALL: &str = "scale='if(gt(ih,iw),trunc(min(720,iw)/2)*2,-2)':'if(gt(ih,iw),-2,trunc(min(720,ih)/2)*2)'";

/// One at a time: several at once stop a slow PC.
static MAKING_LIGHT: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());

/// The small copy the editor plays a heavy video from (lib/lightCopy.ts), with half the processor, so the editor keeps
/// moving meanwhile; none when the video's short side has no more than `over` lines.
#[tauri::command]
pub async fn light_copy(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, over: u32) -> Result<Option<String>, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file again; Craftora only works on files you've opened.".into());
    }
    let _one = MAKING_LIGHT.lock().await;
    let probe = run_probe(&app, &path).await?;
    if !probe.streams.iter().any(|s| s.is_video() && s.width.zip(s.height).is_some_and(|(w, h)| w.min(h) > over)) {
        return Ok(None);
    }
    let half = std::thread::available_parallelism().map_or(2, |n| n.get() / 2).max(1);
    let copy = small_copy(&app, &path, &probe, Proxy::Video, Some(half)).await?;
    Ok(Some(copy.to_string_lossy().into_owned()))
}

/// How long a still image may be shown: effectively unlimited (clips start at 5 seconds).
pub const IMAGE_DURATION: f64 = 24.0 * 3600.0;

/// A picture as a PNG at its full size, see-through areas kept, in Craftora's own folder; its path (the same for the same picture).
async fn png_of(app: &AppHandle, path: &str) -> Result<String, String> {
    let args = ["-v", "error", "-i", path, "-frames:v", "1", "-vf", "format=rgb24|rgba", "-c:v", "png", "-f", "image2pipe", "-"];
    let made = run_to_end(app, FFMPEG, &args).await?;
    if !made.status.success() || made.stdout.is_empty() {
        return Err("Craftora can't read this picture. It may be damaged.".into());
    }
    crate::cutout::save_png_bytes(app, &made.stdout)
}

/// The picture stream of a still image file (PNG, JPEG, WebP, BMP), if this is one. FFmpeg
/// reads these as a one-frame "video" with no length. Animated GIFs aren't included.
fn still_image<'a>(probe: &'a Probe, path: &Path) -> Option<&'a ProbeStream> {
    let format = probe.format.format_name.as_deref().unwrap_or("");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let by_format = format
        .split(',')
        .any(|f| f == "image2" || f == "mjpeg" || f == "gif" || f == "apng" || f.ends_with("_pipe"));
    let by_ext = ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "tif", "tiff", "avif", "ico"].contains(&ext.as_str());
    let picture = probe.streams.iter().find(|s| s.codec_type.as_deref() == Some("video"))?;
    ((by_format || by_ext) && !probe.streams.iter().any(|s| s.is_audio())).then_some(picture)
}

/// "30000/1001" → 29.97
fn frame_rate(text: &str) -> Option<f64> {
    let (num, den) = text.split_once('/')?;
    let (num, den): (f64, f64) = (num.parse().ok()?, den.parse().ok()?);
    (den > 0.0 && num > 0.0).then(|| num / den)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickLocal {
    pub path: String,
    pub title: String,
    pub size_mb: f64,
    pub kind: &'static str,
    pub ext: String,
}

/// Authorises a local file for the preview player and returns its basic file info immediately,
/// without waiting for ffprobe to start.
#[tauri::command]
pub fn allow_local(app: AppHandle, opened: State<'_, OpenedFiles>, path: String) -> Result<QuickLocal, String> {
    let raw = PathBuf::from(path);
    if !raw.is_file() {
        return Err("That file doesn't exist or isn't a file.".into());
    }
    let path = normalize(&raw)?;
    let meta = std::fs::metadata(&path).map_err(|e| format!("Couldn't read the file: {e}"))?;
    allow_preview(&app, &path)?;
    opened.allow(path.clone());
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let kind = if ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "tif", "tiff", "avif", "ico", "gif"].contains(&ext.as_str()) {
        "image"
    } else if ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "wma"].contains(&ext.as_str()) {
        "audio"
    } else {
        "video"
    };
    Ok(QuickLocal {
        path: path.to_string_lossy().into_owned(),
        title: path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Untitled".into()),
        size_mb: meta.len() as f64 / 1_000_000.0,
        kind,
        ext,
    })
}

/// Reads a local file with ffprobe and describes it for the editor.
#[tauri::command]
pub async fn open_local(app: AppHandle, opened: State<'_, OpenedFiles>, path: String) -> Result<MediaSource, String> {
    let path = PathBuf::from(path);
    let path = crate::live::saved_as(&path).unwrap_or(path);
    if !path.is_file() {
        return Err("That file doesn't exist or isn't a file.".into());
    }
    let path = normalize(&path)?;
    let path_text = path.to_string_lossy().into_owned();
    let probe = run_probe(&app, &path).await?;

    if let Some(image) = still_image(&probe, &path) {
        // A damaged picture still counts as one for ffprobe, 0 wide.
        if image.width == Some(0) {
            return Err("Craftora can't read this picture. It may be damaged.".into());
        }
        // The page can't draw a TIFF: from here on it's a PNG of it, in Craftora's own folder.
        let (shown, path_text) = if image.codec_name.as_deref() == Some("tiff") {
            let png = png_of(&app, &path_text).await?;
            (PathBuf::from(&png), png)
        } else {
            (path.clone(), path_text)
        };
        allow_preview(&app, &shown)?;
        opened.0.lock().unwrap().insert(shown);
        let size_mb = probe.format.size.as_deref().and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0) / 1_000_000.0;
        let label = match (image.width, image.height) {
            (Some(w), Some(h)) => format!("Image · {w}×{h}"),
            _ => "Image".into(),
        };
        let is_gif = probe.format.format_name.as_deref().is_some_and(|f| f.contains("gif"));
        let frames = image.nb_frames.as_deref().and_then(|n| n.parse::<u64>().ok());
        let gif_duration = probe
            .format
            .duration
            .as_deref()
            .or(image.duration.as_deref())
            .and_then(|d| d.parse::<f64>().ok())
            .filter(|&d| d > 0.0);
        let animated = (is_gif && frames.is_none_or(|n| n > 1)).then_some(gif_duration).flatten();
        return Ok(MediaSource {
            title: path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Untitled".into()),
            uploader: "On this PC".into(),
            duration: IMAGE_DURATION,
            local: true,
            preview_url: path_text.clone(),
            preview_has_audio: false,
            preview_audio_url: String::new(),
            preview_hls: false,
            preview_proxy: "",
            image: true,
            animated,
            thumbnail: String::new(),
            thumbnails: Vec::new(),
            chapters: Vec::new(),
            peaks_url: String::new(),
            hover_url: String::new(),
            captions: None,
            caption_tracks: Vec::new(),
            streams: vec![Stream { id: "local:image".into(), kind: "video", label, detail: codec_name(image.codec_name.as_deref()), size_mb }],
            live: false,
            download_first: false,
            hdr: false,
            url: path_text,
        });
    }

    let duration = probe
        .format
        .duration
        .as_deref()
        .and_then(|d| d.parse::<f64>().ok())
        .filter(|d| *d > 0.0)
        .ok_or("This file has no known length, so it can't be trimmed.")?;
    let total_mb = probe.format.size.as_deref().and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0) / 1_000_000.0;

    let video = probe.streams.iter().find(|s| s.is_video());
    let audio = probe.streams.iter().find(|s| s.is_audio());
    if video.is_none() && audio.is_none() {
        return Err("No video or audio was found in this file.".into());
    }

    let audio_codec = audio.map(|a| codec_name(a.codec_name.as_deref())).unwrap_or_default();
    let audio_kbps = audio
        .and_then(|a| a.bit_rate.as_deref())
        .and_then(|b| b.parse::<f64>().ok())
        .map(|b| b / 1000.0);

    let mut streams = Vec::new();
    if let Some(v) = video {
        let label = match (v.height, v.avg_frame_rate.as_deref().and_then(frame_rate)) {
            (Some(h), Some(fps)) => format!("{h}p · {} fps", fps.round()),
            (Some(h), None) => format!("{h}p"),
            _ => "Original video".into(),
        };
        let video_codec = codec_name(v.codec_name.as_deref());
        let detail = if audio.is_some() { format!("{video_codec} + {audio_codec}") } else { format!("{video_codec} · no sound") };
        streams.push(Stream { id: "local:video".into(), kind: "video", label, detail, size_mb: total_mb });
    }
    if audio.is_some() {
        let size_mb = audio_kbps.map(|k| k * 1000.0 / 8.0 * duration / 1_000_000.0).unwrap_or(total_mb);
        let detail = match audio_kbps {
            Some(k) => format!("{audio_codec} · {} kbps", k.round()),
            None => audio_codec,
        };
        streams.push(Stream { id: "local:audio".into(), kind: "audio", label: "Original audio".into(), detail, size_mb });
    }

    // Let the preview player read this one file through the asset protocol.
    allow_preview(&app, &path)?;
    opened.0.lock().unwrap().insert(path.clone());

    // Files the player can't open get a preview copy: reuse one made before, or tell the
    // UI to ask for one with `make_preview`.
    let kind = Proxy::needed(&probe);
    let cached = match kind {
        Proxy::None => None,
        _ => proxy_path(&app, &path, kind, probe.streams.iter().any(|s| s.is_video() && s.is_hdr()), is_mono(&probe)).ok().filter(|p| p.is_file()),
    };
    if let Some(p) = &cached {
        allow_preview(&app, p)?;
    }
    let files = preview_files(&path, kind, cached.as_deref(), video.is_some());

    Ok(MediaSource {
        title: path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Untitled".into()),
        uploader: "On this PC".into(),
        duration,
        local: true,
        // Paths here; the UI turns them into playable asset URLs.
        preview_url: files.video,
        preview_has_audio: audio.is_some(),
        preview_audio_url: files.audio,
        preview_hls: false,
        preview_proxy: if cached.is_some() { "" } else { kind.name() },
        image: false,
        animated: None,
        thumbnail: String::new(),
        thumbnails: Vec::new(),
        chapters: Vec::new(),
            peaks_url: String::new(),
            hover_url: String::new(),
            captions: None,
            caption_tracks: Vec::new(),
        streams,
        live: false,
        download_first: false,
        hdr: video.is_some_and(ProbeStream::is_hdr),
        url: path_text,
    })
}

/// Summarises signed 8-bit mono PCM samples into `bins` loudness bars (0–100).
pub(crate) fn peaks_from_pcm(bytes: &[u8], bins: usize) -> Vec<u8> {
    // 16-bit little-endian samples: quiet speech keeps its shape (8 bits left it a few steps tall).
    let samples: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|&s| i16::from_le_bytes(s).unsigned_abs()).collect();
    if samples.is_empty() || bins == 0 {
        return Vec::new();
    }
    let count = bins.min(samples.len());
    let raw: Vec<u16> = (0..count)
        .map(|i| {
            let a = i * samples.len() / count;
            let b = ((i + 1) * samples.len() / count).max(a + 1);
            samples[a..b].iter().copied().max().unwrap_or(0)
        })
        .collect();
    let peak = u32::from(*raw.iter().max().unwrap_or(&1)).max(1);
    raw.into_iter().map(|v| ((u32::from(v) * 100) / peak).min(100) as u8).collect()
}

/// Reads `silence_start` / `silence_end` lines from FFmpeg's `silencedetect` filter.
pub(crate) fn parse_silences(stderr: &str, offset: f64, max_end: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    let mut start: Option<f64> = None;
    for line in stderr.lines() {
        if let Some(rest) = line.split("silence_start: ").nth(1) {
            start = rest.split_whitespace().next().and_then(|s| s.parse::<f64>().ok()).map(|t| (offset + t).max(offset));
        } else if let Some(rest) = line.split("silence_end: ").nth(1)
            && let Some(s) = start.take()
            && let Some(e) = rest.split_whitespace().next().and_then(|v| v.parse::<f64>().ok()).map(|t| (offset + t).min(max_end))
            && e > s
        {
            out.push((s, e));
        }
    }
    if let Some(s) = start.filter(|s| max_end - *s >= 0.4) {
        out.push((s, max_end));
    }
    out
}

/// Encodes bytes as standard base64 for `data:image/jpeg;base64,…` thumbnails.
pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = *chunk.get(1).unwrap_or(&0) as usize;
        let b2 = *chunk.get(2).unwrap_or(&0) as usize;
        out.push(TABLE[b0 >> 2] as char);
        out.push(TABLE[((b0 & 0x03) << 4) | (b1 >> 4)] as char);
        out.push(if chunk.len() > 1 { TABLE[((b1 & 0x0f) << 2) | (b2 >> 6)] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[b2 & 0x3f] as char } else { '=' });
    }
    out
}

/// Decodes standard base64 (the page window's answers in page_fetch.rs); None if it isn't.
pub(crate) fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let value = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    };
    let digits: Vec<u8> = text.bytes().filter(|&c| c != b'=').collect();
    let mut out = Vec::with_capacity(digits.len() * 3 / 4);
    for chunk in digits.chunks(4) {
        if chunk.len() == 1 {
            return None;
        }
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= u32::from(value(c)?) << (18 - 6 * i);
        }
        out.extend_from_slice(&n.to_be_bytes()[1..chunk.len()]);
    }
    Some(out)
}

/// Extracts a JPEG preview frame from an opened local video or image as a `data:` URL.
#[tauri::command]
pub async fn local_thumbnail(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, image: bool) -> Result<String, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let input = path.to_string_lossy();
    let scale = if image { "scale='min(960,iw)':-2" } else { "scale='min(480,iw*sar)':-2:reset_sar=1" };
    let mut output = if !image {
        run_to_end(
            &app,
            FFMPEG,
            &[
                "-hide_banner", "-v", "error", "-ss", "0.5", "-i", &input,
                "-frames:v", "1", "-vf", scale, "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
            ],
        )
        .await?
    } else {
        run_to_end(
            &app,
            FFMPEG,
            &[
                "-hide_banner", "-v", "error", "-i", &input,
                "-frames:v", "1", "-vf", scale, "-q:v", "4", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
            ],
        )
        .await?
    };
    if !image && (!output.status.success() || output.stdout.is_empty()) {
        output = run_to_end(
            &app,
            FFMPEG,
            &[
                "-hide_banner", "-v", "error", "-i", &input,
                "-frames:v", "1", "-vf", scale, "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
            ],
        )
        .await?;
    }
    if !output.status.success() || output.stdout.is_empty() {
        return Err("Couldn't read a preview frame from this file.".into());
    }
    Ok(format!("data:image/jpeg;base64,{}", base64_encode(&output.stdout)))
}

/// Bars per second of sound in a wave: enough to see words and pauses when the timeline is zoomed in.
const PEAKS_PER_SECOND: usize = 10;
/// At most this many bars (5.5 hours of sound).
const MAX_PEAKS: usize = 200_000;

/// Reads loudness bars (0–100, `PEAKS_PER_SECOND` of them a second) across an opened file's audio.
#[tauri::command]
pub async fn audio_peaks(app: AppHandle, opened: State<'_, OpenedFiles>, path: String) -> Result<Vec<u8>, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    peaks_of(&app, &path.to_string_lossy(), None).await
}

/// The Voice tab's preview: a file's whole sound through a voice, made by FFmpeg exactly as the export makes it
/// (project.rs `voice_filter`), once, into Craftora's cache. The preview plays it in place of the clip's own sound,
/// which keeps it in step and sounding like the export (a live pitch shift in the page lagged and warbled).
#[tauri::command]
pub async fn voice_track(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, voice: String, pitch: f64, denoise: Option<bool>) -> Result<String, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let filter = crate::project::voice_filter(&voice, pitch, denoise.unwrap_or(false));
    let filter = filter.trim_start_matches(',');
    if filter.is_empty() {
        return Err("No voice to make.".into());
    }
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let mut hasher = DefaultHasher::new();
    (&path, modified, filter).hash(&mut hasher);
    let name = format!("{:016x}", hasher.finish());
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(VOICE_TRACKS);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the voice: {e}"))?;
    let out = dir.join(format!("{name}.m4a"));
    if !out.is_file() {
        let part = dir.join(format!("{name}.part.m4a"));
        let (input, part_text) = (path.to_string_lossy().into_owned(), part.to_string_lossy().into_owned());
        // The fast coder: the encoding took most of the time (a 10-minute file: 12 s, now 7 s).
        let args = ["-hide_banner", "-loglevel", "error", "-y", "-i", &input, "-vn", "-af", filter, "-c:a", "aac", "-aac_coder", "fast", "-b:a", "160k", &part_text];
        let output = run_to_end(&app, FFMPEG, &args).await?;
        if !output.status.success() {
            let _ = std::fs::remove_file(&part);
            return Err(format!("Couldn't make the voice: {}", String::from_utf8_lossy(&output.stderr).lines().last().unwrap_or("FFmpeg failed")));
        }
        std::fs::rename(&part, &out).map_err(|e| format!("Couldn't make the voice: {e}"))?;
    }
    let out = normalize(&out)?;
    allow_preview(&app, &out)?;
    opened.allow(out.clone());
    Ok(out.to_string_lossy().into_owned())
}

const VOICE_TRACKS: &str = "voices";
const REVERSED: &str = "reversed";
const STEADY: &str = "steady";
const PREVIEWS: &str = "previews";
/// The cache folders of copies made again when needed (cache.rs measures and clears them).
pub(crate) const COPIES: [&str; 5] = [VOICE_TRACKS, REVERSED, STEADY, PREVIEWS, crate::enhance::ENHANCED];

/// Voice, reversed, steadied and preview copies not used for a week (each is made again when needed), and enhanced ones
/// not used for two months (they can take hours). Called at start-up.
pub(crate) fn clean_voice_tracks(app: &AppHandle) {
    let Ok(cache) = app.path().app_cache_dir() else { return };
    let day = std::time::Duration::from_secs(24 * 3600);
    for dir in COPIES {
        let kept = day * if dir == crate::enhance::ENHANCED { 60 } else { 7 };
        let Ok(entries) = std::fs::read_dir(cache.join(dir)) else { continue };
        for entry in entries.flatten() {
            let old = entry.metadata().and_then(|m| m.accessed().or_else(|_| m.modified())).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > kept);
            if old {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Stabilize's levels (model.ts `Clip.steady`): how many frames either side the camera's path is smoothed over
/// (vidstab `smoothing`). Stronger takes out more shake and zooms in more to hide the moved edges.
fn steady_smoothing(level: u8) -> u32 {
    match level {
        1 => 10,
        3 => 40,
        _ => 20,
    }
}

/// Stabilize's first pass: finds the shake into the file `result`.
fn steady_find(result: &str) -> String {
    format!("vidstabdetect=shakiness=6:accuracy=15:result={result}")
}

/// Stabilize's second pass: each frame moved back along the smoothed path (`smoothing`), zoomed in just enough to hide
/// the edges and sharpened a little after the move; an HDR picture in ordinary colours first.
fn steady_move(trf: &str, smoothing: u32, hdr: bool) -> String {
    let tone = if hdr { format!("{HDR_TO_SDR},") } else { String::new() };
    format!("{tone}vidstabtransform=input={trf}:smoothing={smoothing}:interpol=bicubic,unsharp=5:5:0.8:3:3:0.4,format=yuv420p")
}

/// Steadied copies being made, so the preview and an export asking at once make each just once.
static STEADYING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
struct Steadying(PathBuf);
impl Drop for Steadying {
    fn drop(&mut self) {
        STEADYING.lock().unwrap().retain(|p| p != &self.0);
    }
}

/// Stabilize works on the part a clip uses and this much either side (vidstab smooths the camera's path over up to 40
/// frames either side, so the clip's ends steady like its middle), widened to whole `STEADY_STEP`s so small trims fit.
const STEADY_MARGIN: f64 = 2.0;
const STEADY_STEP: f64 = 5.0;

/// The part of a `length` s file to steady for a clip using `start..end`: `STEADY_MARGIN` either side widened to whole
/// `STEADY_STEP`s, or the whole file when it's short or the part is most of it.
fn steady_part(start: f64, end: f64, length: f64) -> (f64, f64) {
    let from = (((start - STEADY_MARGIN) / STEADY_STEP).floor() * STEADY_STEP).max(0.0);
    let to = (((end + STEADY_MARGIN) / STEADY_STEP).ceil() * STEADY_STEP).min(length);
    if length < 60.0 || to - from > length / 2.0 { (0.0, length) } else { (from, to) }
}

/// The narrowest made copy or shake file (`{name}-{from}-{to}{suffix}`) whose part of the file covers `start..end`: its
/// `{name}-{from}-{to}` and that part. The narrowest, so the preview and the export pick the same one (lib/steady.ts).
fn steady_covering(dir: &Path, name: &str, suffix: &str, start: f64, end: f64) -> Option<(String, f64, f64)> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let file = entry.file_name().into_string().ok()?;
            let (from, to) = file.strip_prefix(name)?.strip_prefix('-')?.strip_suffix(suffix)?.split_once('-')?;
            let (from, to) = (from.parse::<f64>().ok()?, to.parse::<f64>().ok()?);
            (from <= start + 1e-3 && to >= end - 1e-3).then(|| (format!("{name}-{from:.3}-{to:.3}"), from, to))
        })
        .min_by(|a, b| (a.2 - a.1).total_cmp(&(b.2 - b.1)))
}

/// Stabilize: `start..end` of `path` (the part a clip uses) with its camera shake taken out by FFmpeg's vidstab in two
/// passes (find the shake, then move each frame back and zoom in just enough to hide the edges), made once into
/// Craftora's cache: a copy of that part with `STEADY_MARGIN` either side, or of the whole file when it's short or the
/// part is most of it; a copy made before that covers the part is used as it is (after a split or a trim). Returns the
/// copy and the part of the file it holds (it starts at `from`). The preview plays it and the export draws from it in
/// place of the file, so both show the same picture. `progress` gets 0–100; under an export's `job` it stops when the
/// export is cancelled. An HDR video's copy is in ordinary colours (an HDR export draws a steadied clip as SDR raised to
/// PQ): vidstab works in 8 bits only (FFmpeg squeezes 10-bit frames down for it), and 8-bit HDR bands in skies and fades.
pub(crate) async fn steadied(
    app: &AppHandle,
    job: Option<&str>,
    path: &Path,
    level: u8,
    (start, end): (f64, f64),
    mut progress: impl FnMut(f64),
) -> Result<(PathBuf, f64, f64), String> {
    let probe = run_probe(app, path).await?;
    let Some(video) = probe.streams.iter().find(|s| s.is_video()) else { return Err("There's no picture to steady.".into()) };
    let hdr = video.is_hdr();
    let length = probe.format.duration.as_deref().and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0).max(0.1);
    let start = start.clamp(0.0, length);
    let end = end.clamp(start, length);
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let mut hasher = DefaultHasher::new();
    (path, modified, hdr.then_some(HDR_TO_SDR)).hash(&mut hasher);
    let name = format!("{:016x}", hasher.finish());
    let smoothing = steady_smoothing(level);
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(STEADY);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't steady the video: {e}"))?;
    // One at a time per file: the levels share shake files. A cancelled export stops waiting.
    let file = dir.join(&name);
    let _making = loop {
        {
            let mut making = STEADYING.lock().unwrap();
            if !making.contains(&file) {
                making.push(file.clone());
                break Steadying(file.clone());
            }
        }
        if job.is_some_and(|id| app.state::<crate::jobs::Jobs>().is_cancelled(id)) {
            return Err("Cancelled".into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    };
    let copy = format!("-{smoothing}.mp4");
    if let Some((base, from, to)) = steady_covering(&dir, &name, &copy, start, end) {
        return Ok((dir.join(base + &copy), from, to));
    }
    // The shake found is the same for every level: a copy at another level may have found it already.
    let (base, from, to) = steady_covering(&dir, &name, ".trf", start, end).unwrap_or_else(|| {
        let (from, to) = steady_part(start, end, length);
        (format!("{name}-{from:.3}-{to:.3}"), from, to)
    });
    let out = dir.join(format!("{base}{copy}"));
    let input = path.to_string_lossy().into_owned();
    // Both passes read exactly the same frames: the shake file counts them.
    let (ss, t) = (format!("{from:.3}"), format!("{:.3}", to - from));
    let part_of_file = if from > 0.0 || to < length { vec!["-ss", ss.as_str(), "-t", t.as_str()] } else { Vec::new() };
    let seconds = (to - from).max(0.1);
    // FFmpeg runs in the cache folder: the shake file's plain name needs no escaping in the filters.
    let trf = format!("{base}.trf");
    if !dir.join(&trf).is_file() {
        let part = format!("{base}.part.trf");
        let find = steady_find(&part);
        let mut args = vec!["-y", "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1"];
        args.extend(&part_of_file);
        args.extend(["-i", &input, "-an", "-vf", &find, "-f", "null", "-"]);
        ffmpeg_seen(app, job, &dir, &args, |s| progress((s / seconds * 50.0).clamp(0.0, 50.0))).await?;
        std::fs::rename(dir.join(&part), dir.join(&trf)).map_err(|e| format!("Couldn't steady the video: {e}"))?;
    }
    let part = format!("{base}-{smoothing}.part.mp4");
    let steady = steady_move(&trf, smoothing, hdr);
    let threads = crate::encoders::quick_threads();
    let mut args = vec!["-y", "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1"];
    args.extend(&part_of_file);
    #[rustfmt::skip]
    args.extend([
        "-i", &input, "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", &steady, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-threads:v", &threads, "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", &part,
    ]);
    let made = ffmpeg_seen(app, job, &dir, &args, |s| progress((50.0 + s / seconds * 50.0).clamp(50.0, 100.0))).await;
    if let Err(e) = made {
        let _ = std::fs::remove_file(dir.join(&part));
        return Err(e);
    }
    std::fs::rename(dir.join(&part), &out).map_err(|e| format!("Couldn't steady the video: {e}"))?;
    Ok((out, from, to))
}

/// FFmpeg with `-progress pipe:1` in `dir`, telling `seen` the seconds written so far; under an export's `job` it stops
/// when that job is cancelled.
async fn ffmpeg_seen(app: &AppHandle, job: Option<&str>, dir: &Path, args: &[&str], mut seen: impl FnMut(f64)) -> Result<(), String> {
    let jobs = app.state::<crate::jobs::Jobs>();
    let (mut rx, child) = crate::engine::command(app, FFMPEG)?.args(args).current_dir(dir).spawn().map_err(|e| format!("Couldn't start FFmpeg: {e}"))?;
    let pid = child.pid();
    let _tied = crate::engine::tie(pid);
    if let Some(id) = job {
        if let Some(child) = jobs.attach(id, child) {
            let _ = child.kill();
            return Err("Cancelled".into());
        }
    }
    let (mut error, mut code) = (String::new(), None);
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                text.lines().filter_map(|l| l.trim().strip_prefix("out_time_us=")?.parse::<f64>().ok()).for_each(|us| seen(us / 1e6));
            }
            CommandEvent::Stderr(bytes) => error = String::from_utf8_lossy(&bytes).trim().lines().last().unwrap_or_default().to_string(),
            CommandEvent::Terminated(payload) => code = payload.code,
            _ => {}
        }
    }
    if let Some(id) = job {
        jobs.detach(id, pid);
    }
    match code {
        Some(0) => Ok(()),
        _ if job.is_some_and(|id| jobs.is_cancelled(id)) => Err("Cancelled".into()),
        _ => Err(format!("Couldn't steady the video: {}", if error.is_empty() { "FFmpeg stopped." } else { &error })),
    }
}

/// A steadied copy for the preview (`steadied`): its path and the part of the file it holds.
#[derive(serde::Serialize)]
pub struct SteadyCopy {
    path: String,
    from: f64,
    to: f64,
}

/// The preview's Stabilize (lib/steady.ts): a steadied copy holding `start..end` of the opened file (`steadied`), with
/// `steady-progress` events as it's made.
#[tauri::command]
pub async fn steady_video(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, level: u8, start: f64, end: f64) -> Result<SteadyCopy, String> {
    let file = normalize(Path::new(&path))?;
    if !opened.contains(&file) {
        return Err("Open the file first.".into());
    }
    if !(start.is_finite() && end.is_finite() && start < end) {
        return Err("Nothing to steady.".into());
    }
    let (out, from, to) = steadied(&app, None, &file, level, (start, end), |percent| {
        let _ = app.emit("steady-progress", serde_json::json!({ "path": path, "level": level, "start": start, "end": end, "percent": percent }));
    })
    .await?;
    let out = normalize(&out)?;
    allow_preview(&app, &out)?;
    opened.allow(out.clone());
    Ok(SteadyCopy { path: out.to_string_lossy().into_owned(), from, to })
}

/// What AI enhance (enhance.rs) needs to know of a video to read its frames.
pub(crate) struct Film {
    pub(crate) path: PathBuf,
    /// As it's shown: turned upright, its pixels square, both sides even (H.264 needs that).
    pub(crate) width: usize,
    pub(crate) height: usize,
    /// Frames a second, as FFmpeg takes it and as a number.
    pub(crate) rate: String,
    pub(crate) fps: f64,
    pub(crate) length: f64,
    /// `ProbeInfo.assumed_hd`.
    pub(crate) assumed_hd: bool,
    /// An HDR video's filters into ordinary colours, first in the chain ("" for others).
    pub(crate) tone: String,
}

pub(crate) async fn film_of(app: &AppHandle, path: &Path) -> Result<Film, String> {
    let probe = run_probe(app, path).await?;
    let video = probe.streams.iter().find(|s| s.is_video()).ok_or("There's no picture to enhance.")?;
    let (width, height) = (video.width.unwrap_or(0) as f64, video.height.unwrap_or(0) as f64);
    let square = video.pixel_shape();
    let turned = video.side_data_list.iter().find_map(|d| d.rotation).is_some_and(|r| (r.abs() % 180.0 - 90.0).abs() < 1.0);
    let (width, height) = if turned { (height, width * square) } else { (width * square, height) };
    let even = |side: f64| (side / 2.0).round() as usize * 2;
    let (width, height) = (even(width), even(height));
    if width == 0 || height == 0 {
        return Err("Couldn't read this video's size.".into());
    }
    let rate = video.avg_frame_rate.clone().filter(|r| frame_rate(r).is_some_and(|fps| (1.0..=480.0).contains(&fps))).unwrap_or_else(|| "30/1".into());
    let seconds = |d: &Option<String>| d.as_deref().and_then(|d| d.parse::<f64>().ok()).filter(|d| *d > 0.0);
    let length = seconds(&video.duration).or(seconds(&probe.format.duration)).ok_or("Couldn't read how long this video is.")?;
    Ok(Film {
        path: path.to_path_buf(),
        width,
        height,
        fps: frame_rate(&rate).unwrap_or(30.0),
        rate,
        length,
        assumed_hd: video.assumed_hd(),
        tone: if video.is_hdr() { format!("{HDR_TO_SDR},format=yuv420p,") } else { String::new() },
    })
}

/// Seconds turned around at a time: FFmpeg's `reverse` holds every frame it turns around in memory (3 s of 720p at
/// 60 fps peaked at 470 MB; 5 s at 620 MB).
const REVERSE_PIECE: f64 = 3.0;

/// The pieces `start..end` is reversed in, from the end back, so joined in this order they play `end` back to
/// `start`. A last bit under half a second joins the piece before it (a piece too short for a frame would be empty).
fn reverse_pieces(start: f64, end: f64) -> Vec<(f64, f64)> {
    let n = ((end - start - 0.5) / REVERSE_PIECE).ceil().max(1.0) as usize;
    (0..n)
        .map(|i| (if i + 1 == n { start } else { end - (i + 1) as f64 * REVERSE_PIECE }, end - i as f64 * REVERSE_PIECE))
        .collect()
}

/// A reversed clip's preview: `start..end` of an opened file played backwards, its sound too (through the clip's voice,
/// after `areverse` as the export does), made once into Craftora's cache. The page can't play backwards (it stepped the
/// picture back by seeking, choppy and silent), so it plays this copy forwards instead.
#[tauri::command]
pub async fn reverse_preview(
    app: AppHandle,
    opened: State<'_, OpenedFiles>,
    path: String,
    start: f64,
    end: f64,
    voice: String,
    pitch: f64,
    denoise: Option<bool>,
) -> Result<String, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let probe = run_probe(&app, &path).await?;
    let has_video = probe.streams.iter().any(|s| s.is_video());
    let hdr = probe.streams.iter().any(|s| s.is_video() && s.is_hdr());
    let has_audio = probe.streams.iter().any(|s| s.is_audio());
    let mono = is_mono(&probe);
    let length = probe.format.duration.as_deref().and_then(|d| d.parse::<f64>().ok()).unwrap_or(f64::MAX);
    let (start, end) = (start.max(0.0), end.min(length));
    if !(end - start > 0.04) || !(has_video || has_audio) {
        return Err("Nothing to reverse.".into());
    }
    let voice = crate::project::voice_filter(&voice, pitch, denoise.unwrap_or(false));
    // Its own frame rate, unless that's an average of a recording that skips frames.
    let rate = probe.streams.iter().find(|s| s.is_video()).and_then(|v| v.avg_frame_rate.as_deref()).and_then(frame_rate).filter(|fps| *fps >= 23.0).map_or(30.0, |fps| fps.min(60.0));
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let mut hasher = DefaultHasher::new();
    (&path, modified, format!("{start:.3}-{end:.3}"), &voice, hdr.then_some(HDR_TO_SDR), format!("{rate:.3}")).hash(&mut hasher);
    // Copies made before mono sound went to both sides at full level are made again.
    if mono {
        BOTH_SIDES.hash(&mut hasher);
    }
    let name = format!("{:016x}", hasher.finish());
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(REVERSED);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the reversed preview: {e}"))?;
    let out = dir.join(format!("{name}.mp4"));
    if !out.is_file() {
        let pieces = reverse_pieces(start, end);
        let parts: Vec<PathBuf> = (0..pieces.len()).map(|i| dir.join(format!("{name}.part{i}.mkv"))).collect();
        let list = dir.join(format!("{name}.list.txt"));
        // shortcut: un-reversing or trimming the clip meanwhile doesn't stop this (the copy is kept for next time); stop
        // it if long reversed clips turn out to be edited often.
        let made = make_reversed(&app, &path, &pieces, &parts, &list, &out, has_video.then_some((hdr, rate)), has_audio.then_some(mono), &voice).await;
        for file in parts.iter().chain([&list]) {
            let _ = std::fs::remove_file(file);
        }
        made?;
    }
    let out = normalize(&out)?;
    allow_preview(&app, &out)?;
    opened.allow(out.clone());
    Ok(out.to_string_lossy().into_owned())
}

/// The filters that turn `seconds` of a picture around (`video`: HDR, frame rate). Evenly spaced first: `reverse` turns the
/// frames around, not how long each one shows, and a recording that skips frames played far too long.
fn reversed_picture(seconds: f64, (hdr, rate): (bool, f64)) -> String {
    format!(
        "trim=end={seconds:.3},fps={rate:.3}:start_time=0,tpad=stop=-1:stop_mode=clone,trim=end={seconds:.3},scale=-2:'trunc(min(720,ih)/2)*2',{}format=yuv420p,reverse",
        if hdr { format!("{HDR_TO_SDR},") } else { String::new() }
    )
}

/// Each piece cut and turned around into its part (sound as plain samples, so the joins have no gaps), then the parts
/// joined into `out` (a small H.264 copy like `make_preview`'s, sound in AAC).
#[allow(clippy::too_many_arguments)]
async fn make_reversed(
    app: &AppHandle,
    path: &Path,
    pieces: &[(f64, f64)],
    parts: &[PathBuf],
    list: &Path,
    out: &Path,
    // With a picture: whether it's HDR (`HDR_TO_SDR`), and its frame rate. With sound: whether it's mono.
    video: Option<(bool, f64)>,
    audio: Option<bool>,
    voice: &str,
) -> Result<(), String> {
    let failed = |output: &std::process::Output| {
        let stderr = String::from_utf8_lossy(&output.stderr);
        format!("Couldn't make the reversed preview: {}", stderr.lines().last().unwrap_or("FFmpeg stopped unexpectedly."))
    };
    let input = path.to_string_lossy();
    let mut joined = String::new();
    for (&(from, to), part) in pieces.iter().zip(parts) {
        let (ss, part_text) = (format!("{from:.3}"), part.to_string_lossy());
        // From the keyframe before, ended by the filters: the frame showing at `from` can be long before it (`clip_frames`).
        let mut args = vec!["-y", "-hide_banner", "-v", "error", "-noaccurate_seek", "-ss", &ss, "-i", &input, "-sn", "-dn"];
        let vf = reversed_picture(to - from, video.unwrap_or((false, 30.0)));
        let af = format!("atrim=0:{:.3},areverse{}", to - from, if audio == Some(true) { format!(",{BOTH_SIDES}") } else { String::new() });
        if video.is_some() {
            args.extend([
                "-map", "0:v:0",
                "-vf", &vf,
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p", "-g", "30",
            ]);
        }
        match audio {
            Some(true) => args.extend(["-map", "0:a:0", "-af", &af, "-c:a", "pcm_s16le"]),
            Some(false) => args.extend(["-map", "0:a:0", "-af", &af, "-c:a", "pcm_s16le", "-ac", "2"]),
            None => {}
        }
        args.extend(["-f", "matroska", &part_text]);
        let output = run_to_end(app, FFMPEG, &args).await?;
        if !output.status.success() {
            return Err(failed(&output));
        }
        // Next to the list, so the plain file name is enough (no quoting of the folder's path).
        joined.push_str(&format!("file '{}'\n", part.file_name().unwrap_or_default().to_string_lossy()));
    }
    std::fs::write(list, joined).map_err(|e| format!("Couldn't make the reversed preview: {e}"))?;
    let (list_text, tmp) = (list.to_string_lossy(), out.with_extension("part"));
    let tmp_text = tmp.to_string_lossy();
    let mut args = vec!["-y", "-hide_banner", "-v", "error", "-f", "concat", "-i", &list_text];
    if video.is_some() {
        args.extend(["-c:v", "copy"]);
    }
    let voice = voice.trim_start_matches(',');
    if audio.is_some() {
        if !voice.is_empty() {
            args.extend(["-af", voice]);
        }
        args.extend(["-c:a", "aac", "-b:a", "160k", "-ac", "2"]);
    }
    args.extend(["-movflags", "+faststart", "-f", "mp4", &tmp_text]);
    let output = run_to_end(app, FFMPEG, &args).await?;
    if !output.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(failed(&output));
    }
    std::fs::rename(&tmp, out).map_err(|e| format!("Couldn't save the reversed preview: {e}"))
}

/// The sound wave of a fetched link, from the light stream `MediaSource.peaks_url` names.
#[tauri::command]
pub async fn link_peaks(app: AppHandle, url: String) -> Result<Vec<u8>, String> {
    let (file, page) = crate::signin::split_referer(&url);
    if !(file.starts_with("https://") || file.starts_with("http://")) {
        return Err("Not a web address.".into());
    }
    let headers = page.map(crate::signin::page_headers);
    let peaks = peaks_of(&app, file, headers.as_deref()).await?;
    if peaks.is_empty() {
        return Err("Couldn't read the link's sound.".into());
    }
    Ok(peaks)
}

async fn peaks_of(app: &AppHandle, input: &str, headers: Option<&str>) -> Result<Vec<u8>, String> {
    let mut args = vec!["-hide_banner", "-v", "error"];
    if let Some(headers) = headers {
        args.extend(["-headers", headers]);
    }
    // How loud, 200 times a second: the sound made positive, then averaged. (Resampling the sound
    // itself to 100 Hz kept only rumble under 50 Hz, so voices drew a flat line.)
    args.extend(["-i", input, "-vn", "-ac", "1", "-af", "aresample=8000,aeval=abs(val(0)),aresample=200", "-f", "s16le", "pipe:1"]);
    let output = run_to_end(app, FFMPEG, &args).await?;
    // 200 two-byte values a second come out of the filter above.
    let bars = (output.stdout.len() / 2 / (200 / PEAKS_PER_SECOND)).clamp(1, MAX_PEAKS);
    Ok(peaks_from_pcm(&output.stdout, bars))
}

/// Finds silent stretches `[start, end]` (in media seconds) inside `[start, end]` of an opened file.
#[tauri::command]
pub async fn detect_silences(
    app: AppHandle,
    opened: State<'_, OpenedFiles>,
    path: String,
    start: f64,
    end: f64,
) -> Result<Vec<(f64, f64)>, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let s = start.max(0.0);
    let e = end.max(s + 0.2);
    let ss = format!("{s:.3}");
    let to = format!("{e:.3}");
    find_silences(&app, &["-ss", &ss, "-to", &to, "-i", &path.to_string_lossy()], s, e).await
}

/// The quiet stretches of 0.4 s or more in the sound `input` (FFmpeg's arguments for it) reads, `offset` seconds later.
pub(crate) async fn find_silences(app: &AppHandle, input: &[&str], offset: f64, max_end: f64) -> Result<Vec<(f64, f64)>, String> {
    let run = async |filter: &str| {
        let args = [&["-hide_banner", "-nostats"], input, &["-vn", "-af", filter, "-f", "null", "-"]].concat();
        run_to_end(app, FFMPEG, &args).await.map(|o| String::from_utf8_lossy(&o.stderr).into_owned())
    };
    let quiet = quiet_level(&run("astats=measure_perchannel=none:measure_overall=Peak_level+RMS_trough").await?);
    Ok(parse_silences(&run(&format!("aresample=first_pts=0,silencedetect=n={quiet:.1}dB:d=0.4")).await?, offset, max_end))
}

/// How loud quiet may be (dB), from FFmpeg's `astats` of the sound: -35, or 25 below the loudest moment of a quiet recording
/// (at -35 half the words went from one whose loudest was -30), but above its room's noise: sound peaks about 14 over its
/// average.
fn quiet_level(stats: &str) -> f64 {
    const USUAL: f64 = -35.0;
    let number = |name: &str| stats.lines().rev().find_map(|l| l.split_once(name)?.1.trim().parse::<f64>().ok()).filter(|n| n.is_finite());
    // Spelled so by FFmpeg.
    let room = number("RMS through dB:").map_or(f64::MIN, |rms| rms + 14.0);
    number("Peak level dB:").map_or(USUAL, |loudest| (loudest - 25.0).max(room).min(USUAL))
}

#[cfg(test)]
mod tests {
    use super::{base64_decode, base64_encode, parse_silences, peaks_from_pcm, ProbeStream, quiet_level, reverse_pieces, steady_covering, steady_find, steady_move, steady_part, steady_smoothing};

    #[test]
    fn reads_the_shape_of_a_videos_pixels() {
        let shape = |says: &str| serde_json::from_str::<ProbeStream>(&format!(r#"{{"sample_aspect_ratio":"{says}"}}"#)).unwrap().pixel_shape();
        assert_eq!((shape("64:45"), shape("8:9")), (64.0 / 45.0, 8.0 / 9.0));
        // Square, not said, or a hair off.
        assert_eq!(["1:1", "0:1", "N/A", "405:404"].map(shape), [1.0; 4]);
    }

    /// Stabilize's part of the file: the clip's part with 2 s either side in 5 s steps, kept inside the file; the whole
    /// file when it's short (most phone clips) or the part is over half of it.
    #[test]
    fn steadies_the_part_a_clip_uses() {
        assert_eq!(steady_part(5.0, 15.0, 40.0), (0.0, 40.0));
        assert_eq!(steady_part(60.012, 69.979, 150.0), (55.0, 75.0));
        assert_eq!(steady_part(140.0, 150.0, 150.0), (135.0, 150.0));
        assert_eq!(steady_part(0.5, 10.0, 150.0), (0.0, 15.0));
        assert_eq!(steady_part(10.0, 90.0, 150.0), (0.0, 150.0));
    }

    /// A copy made before is reused when its part covers the clip's (the narrowest such); other levels' copies, files
    /// still being made and the old whole-file names don't count.
    #[test]
    fn reuses_a_steadied_copy_that_covers_the_part() {
        let dir = std::env::temp_dir().join(format!("craftora-covering-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let n = "0123456789abcdef";
        for file in ["55.000-75.000-20.mp4", "50.000-100.000-20.mp4", "0.000-30.000-20.mp4", "60.000-70.000-40.mp4", "58.000-72.000-20.part.mp4", "55.000-75.000.trf", "58.000-72.000.part.trf", "20.mp4"] {
            std::fs::write(dir.join(format!("{n}-{file}")), b"").unwrap();
        }
        let found = |suffix: &str, start: f64, end: f64| steady_covering(&dir, n, suffix, start, end);
        assert_eq!(found("-20.mp4", 60.0, 70.0), Some((format!("{n}-55.000-75.000"), 55.0, 75.0)));
        assert_eq!(found("-20.mp4", 52.0, 70.0), Some((format!("{n}-50.000-100.000"), 50.0, 100.0)));
        assert_eq!(found("-20.mp4", 20.0, 40.0), None);
        assert_eq!(found("-40.mp4", 60.0, 70.0), Some((format!("{n}-60.000-70.000"), 60.0, 70.0)));
        assert_eq!(found("-40.mp4", 59.0, 70.0), None);
        assert_eq!(found("-10.mp4", 60.0, 70.0), None);
        assert_eq!(found(".trf", 60.0, 70.0), Some((format!("{n}-55.000-75.000"), 55.0, 75.0)));
        assert_eq!(steady_covering(&dir, "fedcba9876543210", "-20.mp4", 60.0, 70.0), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Stabilize as the app runs it (`steady_find`, then `steady_move`) on a still picture shaken on purpose: the steadied
    /// frames move far less from one to the next. `cargo test --lib steadies -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn steadies_a_shaken_picture() {
        let dir = std::env::temp_dir().join(format!("craftora-steady-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ffmpeg = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bin/ffmpeg/ffmpeg.exe");
        let run = |args: &[&str]| {
            let out = std::process::Command::new(&ffmpeg).args(args).current_dir(&dir).output().unwrap();
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            out.stdout
        };
        // One frame of a test pattern, seen through a 640x360 window that jumps a few pixels every frame (a hand-held camera).
        let shake = "trim=end_frame=1,loop=loop=89:size=1,setpts=N/30/TB,crop=640:360:'40+14*sin(n*1.3)+6*sin(n*3.1)':'30+10*cos(n*1.7)'";
        run(&["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=720x420:r=30:d=1", "-vf", shake, "-c:v", "libx264", "-crf", "10", "shaky.mp4"]);
        run(&["-y", "-v", "error", "-i", "shaky.mp4", "-vf", &steady_find("shake.trf"), "-f", "null", "-"]);
        run(&["-y", "-v", "error", "-i", "shaky.mp4", "-vf", &steady_move("shake.trf", steady_smoothing(2), false), "-c:v", "libx264", "-crf", "10", "steady.mp4"]);
        // How much each frame differs from the one before on average (grey levels), away from the ends.
        let motion = |file: &str| -> f64 {
            let grey = run(&["-v", "error", "-i", file, "-vf", "scale=320:180,format=gray", "-f", "rawvideo", "-"]);
            let frames: Vec<&[u8]> = grey.chunks_exact(320 * 180).collect();
            let middle = &frames[15..frames.len() - 15];
            middle.windows(2).map(|w| w[0].iter().zip(w[1]).map(|(a, b)| f64::from(a.abs_diff(*b))).sum::<f64>() / (320.0 * 180.0)).sum::<f64>() / (middle.len() - 1) as f64
        };
        let (shaky, steady) = (motion("shaky.mp4"), motion("steady.mp4"));
        println!("frame-to-frame difference {shaky:.2} -> {steady:.2}");
        // Measured 13.5 -> 4.9; what's left is mostly the test pattern's sharp edges landing between pixels.
        assert!(steady < shaky / 2.5, "{shaky:.2} -> {steady:.2}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reverses_in_pieces_from_the_end() {
        let rounded = |s: f64, e: f64| reverse_pieces(s, e).iter().map(|&(a, b)| ((a * 100.0).round() / 100.0, (b * 100.0).round() / 100.0)).collect::<Vec<_>>();
        assert_eq!(rounded(2.0, 9.3), vec![(6.3, 9.3), (3.3, 6.3), (2.0, 3.3)]);
        // A last bit under half a second goes with the piece before it.
        assert_eq!(rounded(0.0, 6.2), vec![(3.2, 6.2), (0.0, 3.2)]);
        assert_eq!(rounded(1.0, 1.2), vec![(1.0, 1.2)]);
        assert_eq!(rounded(0.0, 3.0), vec![(0.0, 3.0)]);
    }

    /// `cargo test --lib reversed_recording -- --ignored`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn a_reversed_recording_that_skips_frames_lasts_as_long_as_it_did() {
        // Ten frames a second, each a little brighter, none between 2 and 7 s.
        let recording = "color=black:s=64x36:r=10:d=8,format=yuv420p,geq=lum='40+2*N':cb=128:cr=128,select='not(between(t,2.05,6.95))'";
        let out = std::process::Command::new(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bin/ffmpeg/ffmpeg.exe"))
            .args(["-v", "error", "-f", "lavfi", "-i", recording, "-vf", &super::reversed_picture(8.0, (false, 30.0)), "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"])
            .output()
            .unwrap();
        let frames: Vec<u8> = out.stdout.chunks_exact(64 * 36 * 3 / 2).map(|f| f[1000]).collect();
        assert_eq!(frames.len(), 240, "{}", String::from_utf8_lossy(&out.stderr));
        // The last picture first, the one that held still in the middle, the first one last.
        for (at, brightness) in [(1, 40 + 2 * 79), (120, 40 + 2 * 20), (238, 40)] {
            assert!(frames[at].abs_diff(brightness) <= 2, "{at}: {}", frames[at]);
        }
    }

    /// `cargo test --lib a_small_copy -- --ignored`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn a_small_copy_is_720_lines_at_most_on_its_short_side() {
        for (size, small) in [("3840x2160", (1280, 720)), ("2160x3840", (720, 1280)), ("2160x2160", (720, 720)), ("641x361", (640, 360))] {
            let out = std::process::Command::new(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bin/ffmpeg/ffmpeg.exe"))
                .args(["-v", "error", "-f", "lavfi", "-i", &format!("color=s={size}:d=0.04:r=25"), "-vf", super::SMALL, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"])
                .output()
                .unwrap();
            assert_eq!(out.stdout.len(), small.0 * small.1, "{size}: {}", String::from_utf8_lossy(&out.stderr));
        }
    }

    #[test]
    fn encodes_bytes_to_base64() {
        assert_eq!(base64_encode(b"Craftora"), "Q3JhZnRvcmE=");
        assert_eq!(base64_encode(&[0xff, 0xd8, 0xff]), "/9j/");
    }

    #[test]
    fn decodes_base64_back() {
        for bytes in [&b""[..], b"C", b"Cr", b"Cra", b"Craftora", &[0xff, 0x00, 0x80, 0x7f]] {
            assert_eq!(base64_decode(&base64_encode(bytes)).as_deref(), Some(bytes));
        }
        assert_eq!(base64_decode("no!"), None);
    }

    #[test]
    fn summarises_pcm_into_normalised_peaks() {
        let pcm: Vec<u8> = [0i16, 1000, 2000, -4000, 8000, 0, 0, -16000].iter().flat_map(|s| s.to_le_bytes()).collect();
        assert_eq!(peaks_from_pcm(&pcm, 2), vec![25, 100]);
    }

    #[test]
    fn parses_ffmpeg_silencedetect_lines() {
        let log = "[silencedetect @ 00] silence_start: 1.25\n[silencedetect @ 00] silence_end: 2.75 | silence_duration: 1.50\n[silencedetect @ 00] silence_start: 4.00\n";
        assert_eq!(parse_silences(log, 10.0, 15.0), vec![(11.25, 12.75), (14.0, 15.0)]);
        // Quiet: -35 dB, less in a quiet recording, never under the noise of its room.
        let quiet = |loudest: &str, room: &str| quiet_level(&format!("[astats @ 1] Overall\n[astats @ 1] Peak level dB: {loudest}\n[astats @ 1] RMS through dB: {room}\n"));
        assert_eq!([quiet("-3.0", "-77.7"), quiet("-30.0", "-72.6"), quiet("-30.0", "-60.0"), quiet("-12.0", "-inf"), quiet("-inf", "-inf"), quiet_level("")], [-35.0, -55.0, -46.0, -37.0, -35.0, -35.0]);
    }
}
