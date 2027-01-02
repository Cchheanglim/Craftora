//! "Fetch": ask yt-dlp what a link contains and turn it into what the editor needs.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::engine::{last_error, run_to_end, OBSERVER, YT_DLP};

/// The subset of `yt-dlp --dump-single-json` that Craftora uses.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub title: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Deserialize)]
struct RawThumbnail {
    url: Option<String>,
}

#[derive(Deserialize)]
struct RawChapter {
    title: Option<String>,
    #[serde(alias = "start_time")]
    start: Option<f64>,
    #[serde(alias = "end_time")]
    end: Option<f64>,
}

#[derive(Deserialize)]
struct Info {
    title: Option<String>,
    uploader: Option<String>,
    channel: Option<String>,
    duration: Option<f64>,
    is_live: Option<bool>,
    thumbnail: Option<String>,
    /// Every picture yt-dlp knows for the video, worst first (`thumbnail` is the last).
    #[serde(default)]
    thumbnails: Vec<RawThumbnail>,
    #[serde(default)]
    chapters: Option<Vec<RawChapter>>,
    #[serde(default)]
    formats: Vec<Format>,
    /// The uploader's captions and the site's automatic ones, by language.
    #[serde(default)]
    subtitles: BTreeMap<String, Vec<crate::captions::SubFormat>>,
    #[serde(default)]
    automatic_captions: BTreeMap<String, Vec<crate::captions::SubFormat>>,
    language: Option<String>,
}

/// An address a website gave for its video, if it's on the web. yt-dlp passes on whatever the page says, and FFmpeg opens
/// files too: on this PC (`file:`, `concat:`), or on another computer (`file://name/share`), where Windows then logs in.
fn web_address<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Option<String>, D::Error> {
    const WEB: [&str; 14] = ["http", "https", "rtmp", "rtmps", "rtmpe", "rtmpt", "rtmpte", "rtsp", "rtsps", "mms", "mmsh", "ws", "wss", "ftp"];
    let given = Option::<String>::deserialize(from)?;
    Ok(given.filter(|a| a.split_once("://").is_some_and(|(kind, _)| WEB.contains(&kind.to_ascii_lowercase().as_str()))))
}

#[derive(Deserialize, Clone)]
struct Format {
    format_id: String,
    ext: Option<String>,
    vcodec: Option<String>,
    acodec: Option<String>,
    height: Option<u32>,
    fps: Option<f64>,
    abr: Option<f64>,
    tbr: Option<f64>,
    filesize: Option<f64>,
    filesize_approx: Option<f64>,
    #[serde(default, deserialize_with = "web_address")]
    url: Option<String>,
    protocol: Option<String>,
    /// HLS formats: the master playlist that lists every quality and the sound.
    #[serde(default, deserialize_with = "web_address")]
    manifest_url: Option<String>,
    /// A sound track's language; `language_preference` 10 marks the original (not a dub).
    language: Option<String>,
    language_preference: Option<i32>,
    /// Headers the site's video servers want, such as the page as `Referer`.
    #[serde(default)]
    http_headers: BTreeMap<String, String>,
}

impl Format {
    // yt-dlp says "none" for an absent track; a missing field means "unknown", which
    // for direct file links usually means the file has both tracks.
    fn has_video(&self) -> bool {
        self.vcodec.as_deref() != Some("none")
    }
    fn has_audio(&self) -> bool {
        self.acodec.as_deref() != Some("none")
    }
    fn size_mb(&self, duration: f64) -> f64 {
        let bytes = self
            .filesize
            .or(self.filesize_approx)
            .or_else(|| self.tbr.map(|kbps| kbps * 1000.0 / 8.0 * duration))
            .unwrap_or(0.0);
        bytes / 1_000_000.0
    }
    fn is_hls(&self) -> bool {
        self.protocol.as_deref().is_some_and(|p| p.starts_with("m3u8"))
    }
    fn plays_in_webview(&self) -> bool {
        let direct = matches!(self.protocol.as_deref(), None | Some("https") | Some("http"));
        direct && matches!(self.ext.as_deref(), Some("mp4") | Some("webm") | Some("m4a")) && self.url.is_some()
    }
    fn ffmpeg_url(&self) -> Option<&str> {
        match self.protocol.as_deref() {
            Some("mhtml") => None,
            Some("http_dash_segments") => self.manifest_url.as_deref().or(self.url.as_deref()),
            _ => self.url.as_deref(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stream {
    /// A yt-dlp format selector (or `local:video` / `local:audio` for files on disk),
    /// passed back unchanged when a job starts.
    pub(crate) id: String,
    pub(crate) kind: &'static str,
    pub(crate) label: String,
    pub(crate) detail: String,
    pub(crate) size_mb: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSource {
    /// The web link, or the absolute path when `local` is true.
    pub(crate) url: String,
    pub(crate) title: String,
    pub(crate) uploader: String,
    pub(crate) duration: f64,
    /// A file on this PC, handled by FFmpeg alone (no network).
    pub(crate) local: bool,
    /// Directly playable file for the in-app preview; empty when none exists.
    pub(crate) preview_url: String,
    /// False when the only playable preview is a video-only stream (common on YouTube).
    pub(crate) preview_has_audio: bool,
    /// Separate sound stream played in sync with a video-only preview; empty when not needed.
    pub(crate) preview_audio_url: String,
    /// `preview_url` is a stream playlist (HLS): played by the WebView itself, or with hls.js through
    /// the relay in media_cache.rs when its server wants the page it came from.
    pub(crate) preview_hls: bool,
    /// Files on this PC: "audio" or "video" when a preview copy still has to be made
    /// (`make_preview`), empty otherwise.
    pub(crate) preview_proxy: &'static str,
    /// A still picture (PNG, JPEG…) rather than a video; it can be shown for any length.
    pub(crate) image: bool,
    /// Animated GIF: its loop length in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) animated: Option<f64>,
    /// Links: the site's picture for the video; empty when there is none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) thumbnail: String,
    /// Links: the site's other pictures for the video, best first, tried when `thumbnail` won't load.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) thumbnails: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) chapters: Vec<Chapter>,
    /// Links: a light stream of the sound to draw the wave from (`link_peaks`); empty when none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) peaks_url: String,
    /// Links: a lighter video file (up to `HOVER_HEIGHT`) the list picture plays while hovered; the
    /// preview's own can be 4K, far more than a thumbnail needs. Empty when there is none.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub(crate) hover_url: String,
    /// Links: the captions that come with the video (`load_captions` reads them).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) captions: Option<crate::captions::Track>,
    /// Links: every caption track the website has in English or Khmer, for "Captions from the website".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) caption_tracks: Vec<crate::captions::Track>,
    pub(crate) streams: Vec<Stream>,
    /// A stream that is live now: no length yet; the editor records it (live.rs).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) live: bool,
    /// Download the whole video before exporting: its site's bot check lets only yt-dlp (posing as
    /// a browser) and the page window in, not FFmpeg. The preview can still play meanwhile.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) download_first: bool,
    /// Files on this PC: an HDR video (PQ or HLG), which the export can keep HDR (project.rs `hdr`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) hdr: bool,
}

pub(crate) fn codec_name(codec: Option<&str>) -> String {
    let raw = codec.unwrap_or("");
    let family = raw.split('.').next().unwrap_or(raw);
    match family {
        "avc1" | "avc3" | "h264" => "H.264".into(),
        "hev1" | "hvc1" | "h265" | "hevc" => "HEVC".into(),
        "vp9" | "vp09" => "VP9".into(),
        "av01" => "AV1".into(),
        "mp4a" | "aac" => "AAC".into(),
        "opus" => "Opus".into(),
        "vorbis" => "Vorbis".into(),
        "mp3" => "MP3".into(),
        "" => String::new(),
        other => other.to_uppercase(),
    }
}

fn video_streams(formats: &[Format], duration: f64) -> Vec<Stream> {
    // Best format (highest bitrate) per resolution.
    let mut best: BTreeMap<u32, &Format> = BTreeMap::new();
    for f in formats.iter().filter(|f| f.has_video()) {
        let height = f.height.unwrap_or(0);
        let better = best
            .get(&height)
            .is_none_or(|cur| f.tbr.unwrap_or(0.0) > cur.tbr.unwrap_or(0.0));
        if better {
            best.insert(height, f);
        }
    }

    best.into_values()
        .rev()
        .take(6)
        .map(|f| {
            let progressive = f.has_audio();
            let label = match (f.height, f.fps) {
                (Some(h), Some(fps)) if fps > 0.0 => format!("{h}p · {} fps", fps.round()),
                (Some(h), _) => format!("{h}p"),
                (None, _) => "Original file".into(),
            };
            let video = codec_name(f.vcodec.as_deref());
            let detail = match (video.is_empty(), progressive) {
                (true, _) => f.ext.clone().unwrap_or_default().to_uppercase(),
                (false, true) => format!("{video} + {}", codec_name(f.acodec.as_deref())),
                (false, false) => format!("{video} + best audio"),
            };
            // Video-only formats get the best audio merged in.
            let id = if f.has_audio() {
                f.format_id.clone()
            } else {
                format!("{}+bestaudio/{}", f.format_id, f.format_id)
            };
            let audio_mb = if f.has_audio() { 0.0 } else { duration * 128_000.0 / 8.0 / 1_000_000.0 };
            Stream { id, kind: "video", label, detail, size_mb: f.size_mb(duration) + audio_mb }
        })
        .collect()
}

fn audio_streams(formats: &[Format], duration: f64) -> Vec<Stream> {
    let mut audio: Vec<&Format> = formats.iter().filter(|f| f.has_audio() && !f.has_video()).collect();
    audio.sort_by(|a, b| b.abr.unwrap_or(0.0).total_cmp(&a.abr.unwrap_or(0.0)));

    let mut streams: Vec<Stream> = audio
        .into_iter()
        .take(3)
        .map(|f| Stream {
            id: f.format_id.clone(),
            kind: "audio",
            label: f.abr.map(|k| format!("{} kbps", k.round())).unwrap_or_else(|| "Audio".into()),
            detail: codec_name(f.acodec.as_deref()),
            size_mb: f.size_mb(duration),
        })
        .collect();

    // Sources without a separate audio track: extract it from the video.
    if streams.is_empty() && formats.iter().any(|f| f.has_audio()) {
        streams.push(Stream {
            id: "bestaudio/best".into(),
            kind: "audio",
            label: "From the video".into(),
            detail: "Best available".into(),
            size_mb: duration * 192_000.0 / 8.0 / 1_000_000.0,
        });
    }
    streams
}

/// The height of the video a link's list picture plays while hovered (`MediaSource.hover_url`).
const HOVER_HEIGHT: u32 = 480;

/// Direct files the preview player can open, best first: the highest up to `max_height` (picked
/// in the preview; None: the best there is, 4K included), VP9 before H.264 at the same height
/// (YouTube's VP9 looks sharper at the same size, and its 1440p and 4K are VP9 only; WebView2
/// decodes both, on the graphics card). A video-only file plays next to a sound stream
/// (`preview_audio`): YouTube's only file with sound is 360p, which looked blurry.
fn preview_choices(formats: &[Format], max_height: Option<u32>) -> Vec<&Format> {
    // Video-only files need a sound stream beside them, else the preview would be silent.
    let separate_sound = !preview_audio(formats).is_empty();
    let mut choices: Vec<&Format> = formats
        .iter()
        // Not AV1: WebView2 plays it only with an extra Windows add-on.
        .filter(|f| f.has_video() && f.plays_in_webview() && codec_name(f.vcodec.as_deref()) != "AV1")
        .filter(|f| f.has_audio() || separate_sound)
        .collect();
    choices.sort_by_key(|f| {
        let h = i64::from(f.height.unwrap_or(480));
        let too_big = max_height.is_some_and(|max| h > i64::from(max));
        let codec = match codec_name(f.vcodec.as_deref()).as_str() {
            "VP9" => 0,
            "H.264" => 1,
            _ => 2,
        };
        // Within the limit the highest; over it (when nothing is smaller) the smallest.
        (too_big, if too_big { h } else { -h }, codec, !f.has_audio())
    });
    choices
}

/// The first of `choices` whose server hands out its file. YouTube sometimes refuses a file it has
/// just listed (403; measured: its 1080p VP9 for the TV player yt-dlp uses, 3 times in 5), and the
/// preview then showed only the blurry cover picture. Anything but a clear refusal (offline, slow)
/// counts as served, so a fetch never gets slower or fails over this; None when all were refused.
async fn first_served<'a>(choices: &[&'a Format], page: Option<&str>) -> Option<&'a Format> {
    for f in choices.iter().take(5) {
        let Some(url) = f.url.as_deref() else { continue };
        match served(url, page).await {
            Some(code) if crate::signin::is_refusal(code) => {
                // Refused with the page alone: once per site, with the page's Origin too.
                if let Some(page) = page.filter(|page| crate::signin::note_needs_origin(page)) {
                    if !served(url, Some(page)).await.is_some_and(crate::signin::is_refusal) {
                        crate::diag::note(format!("preview file {url} refused ({code}), served with the page's Origin"));
                        return Some(f);
                    }
                    crate::signin::forget_needs_origin(page);
                }
                crate::diag::note(format!("preview file {url} refused ({code}), trying the next"));
            }
            _ => return Some(f),
        }
    }
    None
}

/// The server's answer to a request for the first byte of `url`; None when it didn't answer.
async fn served(url: &str, page: Option<&str>) -> Option<u16> {
    let request = |r: reqwest::RequestBuilder| crate::media_cache::from_page(r.header("Range", "bytes=0-0").timeout(std::time::Duration::from_secs(5)), page);
    crate::media_cache::get(url, request).await.ok().map(|r| r.status().as_u16())
}

/// Reads `mediaPresentationDuration="PT1H2M3.5S"` from a DASH (.mpd) manifest.
pub(crate) fn parse_mpd_duration(xml: &str) -> Option<f64> {
    let after = xml.split("mediaPresentationDuration=\"").nth(1)?;
    let iso = after.split('"').next()?.strip_prefix("PT")?;
    let mut total = 0.0;
    let mut num = String::new();
    for ch in iso.chars() {
        if ch.is_ascii_digit() || ch == '.' {
            num.push(ch);
        } else {
            let v: f64 = num.parse().ok()?;
            num.clear();
            total += match ch {
                'H' => v * 3600.0,
                'M' => v * 60.0,
                'S' => v,
                _ => return None,
            };
        }
    }
    (total > 0.0).then_some(total)
}

/// A file's length in seconds, read by FFprobe from its header (or from a DASH manifest).
async fn probe_length(app: &AppHandle, file: &str, page: Option<&str>) -> Option<f64> {
    if let Some(length) = probe_length_once(app, file, page).await {
        return Some(length);
    }
    // Unread with the page alone: once per site, with the page's Origin too.
    let page = page.filter(|page| crate::signin::note_needs_origin(page))?;
    let length = probe_length_once(app, file, Some(page)).await;
    if length.is_none() {
        crate::signin::forget_needs_origin(page);
    }
    length
}

async fn probe_length_once(app: &AppHandle, file: &str, page: Option<&str>) -> Option<f64> {
    // A DASH manifest says its length: one small request, where FFprobe opening the stream took 9 s.
    if file.to_ascii_lowercase().contains(".mpd") {
        let read = async { parse_mpd_duration(&crate::media_cache::get(file, |r| crate::media_cache::from_page(r, page)).await.ok()?.text().await.ok()?) };
        if let Some(d) = read.await {
            return Some(d);
        }
    }
    // So does a stream's playlist, in one or two small requests; FFprobe also opens the video (1.5 s on Bluesky).
    if file.split(['?', '#']).next().is_some_and(|path| path.to_ascii_lowercase().ends_with(".m3u8"))
        && let Some(length) = playlist_length(file, page).await
    {
        return Some(length);
    }
    let headers = page.map(crate::signin::page_headers);
    let mut args = vec!["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1"];
    if let Some(headers) = &headers {
        args.extend(["-headers", headers]);
    }
    args.push(file);
    run_to_end(app, crate::local::FFPROBE, &args)
        .await
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok())
        .filter(|d: &f64| *d > 0.0)
}

/// The length of a stream from its playlist, or from the first quality a list of them names.
async fn playlist_length(file: &str, page: Option<&str>) -> Option<f64> {
    let read = async |url: &str| crate::media_cache::get(url, |r| crate::media_cache::from_page(r.timeout(Duration::from_secs(5)), page)).await.ok()?.error_for_status().ok()?.text().await.ok();
    let list = read(file).await?;
    match first_quality(&list) {
        Some(quality) => pieces_length(&read(reqwest::Url::parse(file).ok()?.join(quality).ok()?.as_str()).await?),
        None => pieces_length(&list),
    }
}

/// The address after the first `#EXT-X-STREAM-INF` of a list of qualities; None for one quality's own playlist.
fn first_quality(list: &str) -> Option<&str> {
    list.lines().map(str::trim).skip_while(|line| !line.starts_with("#EXT-X-STREAM-INF")).find(|line| !line.is_empty() && !line.starts_with('#'))
}

/// All pieces of a finished playlist together; None while it still grows (live).
fn pieces_length(list: &str) -> Option<f64> {
    if !list.contains("#EXT-X-ENDLIST") {
        return None;
    }
    let length: f64 = list.lines().filter_map(|line| line.trim().strip_prefix("#EXTINF:")?.split(',').next()?.trim().parse::<f64>().ok()).sum();
    (length > 0.0).then_some(length)
}

/// A link straight to a video or sound file: yt-dlp doesn't open the file, so it can't say how long it is.
fn is_media_file(link: &str) -> bool {
    let path = link.split(['?', '#']).next().unwrap_or(link).to_ascii_lowercase();
    [".mp4", ".webm", ".mov", ".m4v", ".mkv", ".mp3", ".m4a", ".wav", ".flac", ".ogg"].iter().any(|ext| path.ends_with(ext))
}

/// A stream playlist (HLS) for sites that only offer those: the master playlist when there is
/// one, so the player picks the quality and finds the sound, otherwise the smallest video.
fn hls_preview(formats: &[Format]) -> Option<String> {
    let mut hls: Vec<&Format> = formats.iter().filter(|f| f.is_hls() && f.has_video()).collect();
    hls.sort_by_key(|f| f.height.unwrap_or(480));
    let first = hls.first()?;
    first.manifest_url.clone().or_else(|| first.url.clone())
}

/// The sound stream to play next to a video-only preview: AAC (m4a) first, which every
/// WebView decodes, then the highest bitrate.
fn preview_audio(formats: &[Format]) -> String {
    preview_audio_choices(formats).first().and_then(|f| f.url.clone()).unwrap_or_default()
}

/// The sound-only files `preview_audio` can pick, best first.
fn preview_audio_choices(formats: &[Format]) -> Vec<&Format> {
    let mut candidates: Vec<&Format> = formats
        .iter()
        .filter(|f| f.has_audio() && !f.has_video() && f.plays_in_webview())
        .collect();
    candidates.sort_by(|a, b| {
        let aac = |f: &Format| f.ext.as_deref() == Some("m4a");
        aac(b).cmp(&aac(a)).then(b.abr.unwrap_or(0.0).total_cmp(&a.abr.unwrap_or(0.0)))
    });
    candidates
}

/// The lightest stream to draw a link's sound wave from: its smallest sound-only file, else a small
/// whole file (up to 150 MB). Empty when there is none (stream playlists aren't read).
fn wave_source(formats: &[Format], duration: f64) -> String {
    let direct = |f: &&Format| matches!(f.protocol.as_deref(), None | Some("https") | Some("http")) && f.url.is_some() && f.has_audio();
    let rate = |f: &Format| f.abr.or(f.tbr).unwrap_or(f64::MAX);
    let sound = formats.iter().filter(direct).filter(|f| !f.has_video()).min_by(|a, b| rate(a).total_cmp(&rate(b)));
    let small = || {
        formats
            .iter()
            .filter(direct)
            .filter(|f| f.size_mb(duration) > 0.0 && f.size_mb(duration) <= 150.0)
            .min_by(|a, b| a.size_mb(duration).total_cmp(&b.size_mb(duration)))
    };
    sound.or_else(small).and_then(|f| f.url.clone()).unwrap_or_default()
}

/// Pictures bigger than this aren't thumbnails.
const MAX_THUMBNAIL_BYTES: u64 = 8 * 1024 * 1024;
/// How many of a video's pictures are tried, best first.
const MAX_PICTURES: usize = 8;

/// The site's pictures for the video after `thumbnail` (yt-dlp's best), best first. Its best one
/// isn't there for every video on some sites (YouTube's largest), so the next ones are kept to try.
fn other_pictures(info: &Info) -> Vec<String> {
    let mut seen: Vec<&str> = info.thumbnail.as_deref().into_iter().collect();
    let mut others = Vec::new();
    for url in info.thumbnails.iter().rev().filter_map(|t| t.url.as_deref()) {
        if others.len() + 1 >= MAX_PICTURES {
            break;
        }
        if !seen.contains(&url) {
            seen.push(url);
            others.push(url.to_string());
        }
    }
    others
}

/// A video's picture, fetched once with the page it belongs to as Referer: some sites refuse
/// their pictures to other pages ("hotlink protection"). The UI keeps a small copy, so the site
/// isn't asked again each time the picture shows. `urls`: the video's pictures, best first; one
/// that isn't there moves on to the next.
#[tauri::command]
pub async fn fetch_thumbnail(urls: Vec<String>, link: String) -> Result<tauri::ipc::Response, String> {
    let (page, found_on) = crate::signin::split_referer(&link);
    let mut problem = "No picture to load.".to_string();
    for url in urls.iter().filter(|u| u.starts_with("https://") || u.starts_with("http://")).take(MAX_PICTURES) {
        match fetch_picture(url, found_on.unwrap_or(page)).await {
            Ok(bytes) => return Ok(tauri::ipc::Response::new(bytes)),
            Err(e) => problem = e,
        }
    }
    crate::diag::note(format!("picture of {link}: {problem}"));
    Err(problem)
}

async fn fetch_picture(url: &str, referer: &str) -> Result<Vec<u8>, String> {
    let send = || crate::media_cache::get(url, |r| r.header(reqwest::header::REFERER, referer));
    // A moment's network trouble (a dropped connection) gets one more try; an answer like 404 doesn't.
    let response = match send().await {
        Ok(response) => response,
        Err(_) => send().await.map_err(|e| format!("Couldn't load the picture: {e}"))?,
    };
    if !response.status().is_success() {
        return Err(format!("The picture's server answered {}.", response.status()));
    }
    if response.content_length().is_some_and(|n| n > MAX_THUMBNAIL_BYTES) {
        return Err("The picture is too big.".into());
    }
    let bytes = response.bytes().await.map_err(|e| format!("The picture stopped loading: {e}"))?;
    if bytes.len() as u64 > MAX_THUMBNAIL_BYTES {
        return Err("The picture is too big.".into());
    }
    Ok(bytes.to_vec())
}

/// What a link contains: yt-dlp first; when it can't read the link, or finds no video in it (a page
/// it reads as a list), Craftora's own fetch engine. When the engine finds nothing either, yt-dlp's
/// answer stands (the engine's message goes to "Copy report").
/// `engine` off: the sign-in window already found what the page plays, which beats the engine there.
async fn read_link(app: &AppHandle, url: &str, engine: bool) -> Result<Info, String> {
    let yt_dlp = read_link_yt_dlp(app, url).await;
    // A page the site says is gone (404, 410) is gone for the engine too: no seconds spent finding that out. Nor on X, where
    // only the page itself can help (`find_on_page`).
    let gone = yt_dlp.as_ref().is_err_and(|e| e.contains("HTTP Error 404") || e.contains("HTTP Error 410") || e.starts_with("[twitter]"));
    if !engine || gone || yt_dlp.as_ref().is_ok_and(|info| !info.formats.is_empty()) {
        return yt_dlp;
    }
    note_step(app, url, "Trying Craftora's fetch engine");
    read_link_engine(app, url).await.map_or(yt_dlp, Ok)
}

/// A link to the video file itself, pasted or found on a page: its server says so in one small request, where yt-dlp takes
/// 2 to 10 s to find the same. None for anything else.
async fn read_file_link(url: &str) -> Option<Info> {
    let (file, page) = crate::signin::split_referer(url);
    let path = file.split(['?', '#']).next()?.to_ascii_lowercase();
    if !(page.is_some() || is_media_file(file)) || path.ends_with(".m3u8") || path.ends_with(".mpd") || crate::signin::bot_checked(url) {
        return None;
    }
    let request = |r: reqwest::RequestBuilder| crate::media_cache::from_page(r.header("Range", "bytes=0-0").timeout(Duration::from_secs(5)), page);
    let answer = crate::media_cache::get(file, request).await.ok()?.error_for_status().ok()?;
    let header = |name: reqwest::header::HeaderName| answer.headers().get(name).and_then(|v| v.to_str().ok());
    // Where it really is, as yt-dlp says it: FFmpeg and the player don't get through every website's way there.
    let info = file_info(file, answer.url().as_str(), header(reqwest::header::CONTENT_TYPE)?, header(reqwest::header::CONTENT_RANGE))?;
    crate::diag::note(format!("{url} is a video file"));
    Some(info)
}

/// What yt-dlp would say of a video file (a download asks it for the same `format_id`), from the server's answer.
fn file_info(file: &str, found_at: &str, content_type: &str, range: Option<&str>) -> Option<Info> {
    let kind = ["mp4", "webm"].into_iter().find(|kind| content_type.split(';').next().is_some_and(|t| t.trim().eq_ignore_ascii_case(&format!("video/{kind}"))))?;
    let name = reqwest::Url::parse(file).ok()?.path_segments()?.next_back()?.to_string();
    let size = range.and_then(|r| r.rsplit('/').next()?.parse::<f64>().ok());
    serde_json::from_value(serde_json::json!({
        "title": name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem).replace("%20", " "),
        "formats": [{ "format_id": kind, "ext": kind, "url": found_at, "protocol": "https", "filesize": size }],
    }))
    .ok()
}

async fn read_link_engine(app: &AppHandle, url: &str) -> Option<Info> {
    let mut args: Vec<String> = ["--dump-single-json", "--no-playlist", "--no-warnings"].map(String::from).to_vec();
    let (link, _cookie_file) = crate::signin::link_args(app, url).await;
    args.extend(link);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let started = std::time::Instant::now();
    let output = match run_to_end(app, OBSERVER, &args).await {
        Ok(output) => output,
        Err(e) => {
            crate::diag::note(format!("fetch engine: {e}"));
            return None;
        }
    };
    if output.status.success()
        && let Ok(info) = serde_json::from_slice::<Info>(&output.stdout)
    {
        // Its name for a stream it saw in the page's scripts, often another post's (a photo on Threads gave a stranger's video):
        // the page itself says which one plays (signin.rs `find_on_page`).
        if info.title.as_deref() == Some("JS-Initialized Player Stream") {
            crate::diag::note(format!("fetch engine only guessed at {url}"));
            return None;
        }
        crate::diag::note(format!("fetch engine read {url} in {:.1}s", started.elapsed().as_secs_f64()));
        return Some(info);
    }
    let engine_error = last_error(&String::from_utf8_lossy(&output.stderr)).unwrap_or_else(|| "unexpected answer".into());
    crate::diag::note(format!("fetch engine read {url}: {engine_error}"));
    None
}

/// YouTube has a puzzle in JavaScript solved before it gives all its addresses. What it gives without is the same picture
/// and sound in half the time (3.2 s, not 6.0) and a fifth of the memory; only surround sound is missing.
const QUICKLY: [&str; 10] =
    ["--dump-single-json", "--no-quiet", "--no-playlist", "--no-warnings", "--encoding", "utf-8", "--extractor-args", "youtube:player_skip=js;skip=hls", "--batch-file", "-"];

/// A yt-dlp that has started and waits for its link: starting takes it a second, and several on a slow PC.
struct Waiting {
    child: std::process::Child,
    tied: crate::engine::Tied,
    proxy: Option<String>,
    /// Empty until the link comes: the user may log in somewhere meanwhile.
    cookies: Option<crate::signin::TempCookies>,
}
static WAITING: Mutex<Option<Waiting>> = Mutex::new(None);
/// How long one waits before it ends and gives its memory back.
const WAIT: Duration = Duration::from_secs(60);

fn start_waiting(app: &AppHandle) -> Result<Waiting, String> {
    let cookies = crate::signin::cookie_place(app);
    let mut command: std::process::Command = crate::engine::command(app, YT_DLP)?.args(QUICKLY).into();
    command.args(cookies.iter().flat_map(|file| ["--cookies".to_string(), file.path()]));
    command.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let child = command.spawn().map_err(|e| format!("Could not start {YT_DLP}: {e}"))?;
    Ok(Waiting { tied: crate::engine::tie(child.id()), child, proxy: crate::privacy::proxy(), cookies })
}

/// The user is at the link box: yt-dlp starts now, so the link they paste next is read a second sooner.
#[tauri::command]
pub async fn warm_fetch(app: AppHandle) {
    let mut waiting = WAITING.lock().unwrap();
    if waiting.is_some() {
        return;
    }
    let Ok(started) = start_waiting(&app) else { return };
    let id = started.child.id();
    *waiting = Some(started);
    std::thread::spawn(move || {
        std::thread::sleep(WAIT);
        let mut waiting = WAITING.lock().unwrap();
        if waiting.as_ref().is_some_and(|w| w.child.id() == id)
            && let Some(mut unused) = waiting.take()
        {
            let _ = unused.child.kill();
            let _ = unused.child.wait();
        }
    });
}

/// The one that's ready, unless the proxy changed since.
fn take_waiting() -> Option<Waiting> {
    WAITING.lock().unwrap().take().filter(|w| w.proxy == crate::privacy::proxy())
}

/// What a waiting yt-dlp says about `url`; with the user's logins as they are now, if `logins`.
async fn ask_waiting(app: &AppHandle, url: &str, waiting: Waiting, logins: bool) -> Result<std::process::Output, String> {
    // `cookies` is held until yt-dlp is done.
    let Waiting { mut child, tied, cookies, .. } = waiting;
    if let Some(file) = cookies.as_ref().filter(|_| logins) {
        file.fill(app).await;
    }
    // Dropped right after: the end of the list, and yt-dlp begins.
    let mut list = child.stdin.take().ok_or("yt-dlp isn't listening.")?;
    std::io::Write::write_all(&mut list, format!("{url}\n").as_bytes()).map_err(|e| format!("yt-dlp stopped: {e}"))?;
    drop(list);
    read_steps(app, url, child, tied, false).await
}

fn is_youtube(url: &str) -> bool {
    let host = reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
    host == "youtu.be" || host == "youtube.com" || host.ends_with(".youtube.com") && host != "music.youtube.com"
}

/// What yt-dlp says a link contains: YouTube's videos the quick way, if that has all it takes to edit one.
async fn read_link_yt_dlp(app: &AppHandle, url: &str) -> Result<Info, String> {
    // Logged in, YouTube gives nothing without its puzzle.
    if is_youtube(url)
        && !crate::signin::logged_in_to_youtube(app).await
        && let Some(info) = read_quickly(app, url).await
    {
        return Ok(info);
    }
    read_link_fully(app, url, false).await
}

async fn read_quickly(app: &AppHandle, url: &str) -> Option<Info> {
    let started = Instant::now();
    let waiting = take_waiting();
    let was_ready = waiting.is_some();
    let waiting = waiting.map_or_else(|| start_waiting(app), Ok).ok()?;
    let output = ask_waiting(app, url, waiting, false).await.ok().filter(|o| o.status.success())?;
    let info: Info = serde_json::from_slice(&output.stdout).ok()?;
    // A live video plays from what was left out here.
    let enough = info.is_live != Some(true) && info.formats.iter().any(|f| f.url.is_some() && f.has_audio()) && info.formats.iter().any(|f| f.url.is_some() && f.height.is_some());
    crate::diag::note(format!("yt-dlp read {url} quickly in {:.1}s{}{}", started.elapsed().as_secs_f64(), if was_ready { ", was ready" } else { "" }, if enough { "" } else { ", not enough" }));
    enough.then(|| {
        keep_answer(url, output.stdout, false);
        info
    })
}

/// Reads the rest of a link `read_quickly` read, behind the user's back: a download then has every format, and doesn't
/// wait for its page. One at a time, and giving way to the editor.
fn read_rest_later(app: &AppHandle, url: &str) {
    static READING: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
    if answer_is_whole(url) != Some(false) {
        return;
    }
    let (app, url) = (app.clone(), url.to_string());
    tauri::async_runtime::spawn(async move {
        let _one = READING.lock().await;
        if answer_is_whole(&url) == Some(false) {
            let _ = read_link_fully(&app, &url, true).await;
        }
    });
}

/// A site whose bot check turns yt-dlp away is tried once more with yt-dlp posing as a browser (and remembered, so
/// downloads from it do the same). `later`: nobody waits for it.
async fn read_link_fully(app: &AppHandle, url: &str, later: bool) -> Result<Info, String> {
    let mut retried = false;
    let mut hiccup = false;
    let mut with_origin = false;
    // The one that's ready reads any link that needs no arguments of its own. Not YouTube's: it leaves formats out there.
    let plain = !later && !is_youtube(url) && !url.contains(char::is_whitespace) && crate::signin::split_referer(url).1.is_none() && !crate::signin::bot_checked(url);
    let mut waiting = if plain { take_waiting() } else { None };
    loop {
        let started = std::time::Instant::now();
        let was_ready = waiting.is_some();
        let output = if let Some(waiting) = waiting.take() {
            crate::signin::note_used(app, url, false);
            ask_waiting(app, url, waiting, true).await?
        } else {
            // `--no-quiet`: yt-dlp's step lines ("Downloading webpage") come before the JSON, shown while the fetch runs.
            let mut args: Vec<String> = ["--dump-single-json", "--no-quiet", "--no-playlist", "--no-warnings", "--encoding", "utf-8"].map(String::from).to_vec();
            let (link, _cookie_file) = crate::signin::link_args(app, url).await;
            args.extend(link);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            run_with_steps(app, url, &args, later).await?
        };
        // Timed in "Copy report", so a slow fetch shows which step is slow.
        crate::diag::note(format!("yt-dlp read {url} in {:.1}s{}", started.elapsed().as_secs_f64(), if was_ready { ", was ready" } else { "" }));
        if output.status.success() {
            let info: Info = serde_json::from_slice(&output.stdout).map_err(|e| format!("Unexpected answer from yt-dlp: {e}"))?;
            // A live video's addresses only reach the moment it was asked.
            if !info.formats.is_empty() && info.is_live != Some(true) {
                keep_answer(url, output.stdout, true);
            }
            return Ok(info);
        }
        let error = last_error(&String::from_utf8_lossy(&output.stderr)).unwrap_or_else(|| "yt-dlp couldn't read this link.".into());
        crate::diag::note(format!("yt-dlp read {url}{}: {error}", if retried { " (as a browser)" } else { "" }));
        // The same site works one moment and not the next: a moment's network trouble gets one more try.
        if !hiccup && is_network_hiccup(&error) {
            hiccup = true;
            crate::diag::note("network trouble: trying once more");
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            continue;
        }
        // Refused with the page alone: once per site, with the page's Origin too (a page's player sends both).
        let page = crate::signin::split_referer(url).1;
        if let Some(page) = page.filter(|_| is_refused(&error)) {
            if !with_origin && crate::signin::note_needs_origin(page) {
                crate::diag::note("refused: trying again with the page's Origin");
                with_origin = true;
                continue;
            }
            if with_origin {
                crate::signin::forget_needs_origin(page);
            }
        }
        if retried || !is_bot_check(&error) || !crate::signin::note_bot_check(url) {
            return Err(error);
        }
        crate::diag::note("bot check: trying again as a browser");
        retried = true;
    }
}

/// yt-dlp's answers for the links read last, so downloading a link doesn't read its page all over again (YouTube: 10 s
/// and 390 MB each time). In memory only, as they can hold cookies.
static ANSWERS: Mutex<Vec<Answer>> = Mutex::new(Vec::new());

struct Answer {
    url: String,
    /// Not one of `read_quickly`'s, which leave formats out.
    whole: bool,
    read: Instant,
    json: Vec<u8>,
}

/// Websites' addresses run out, YouTube's after 6 hours; one that did so sooner costs a try (`jobs::download_once`).
const ANSWER_AGE: Duration = Duration::from_secs(30 * 60);
/// All answers together: about ten of YouTube's.
const ANSWERS_BYTES: usize = 6 * 1024 * 1024;

fn keep_answer(url: &str, mut json: Vec<u8>, whole: bool) {
    json.shrink_to_fit();
    let mut answers = ANSWERS.lock().unwrap();
    answers.retain(|a| a.read.elapsed() < ANSWER_AGE);
    // The link fetched again the quick way: the whole answer is still good.
    if !whole && answers.iter().any(|a| a.url == url && a.whole) {
        return;
    }
    answers.retain(|a| a.url != url);
    answers.push(Answer { url: url.to_string(), whole, read: Instant::now(), json });
    while answers.iter().map(|a| a.json.len()).sum::<usize>() > ANSWERS_BYTES {
        answers.remove(0);
    }
}

/// What yt-dlp said about `url` a moment ago, as it reads it back (`--load-info-json`); `whole`: only with every format.
pub(crate) fn kept_answer(url: &str, whole: bool) -> Option<Vec<u8>> {
    ANSWERS.lock().unwrap().iter().find(|a| a.url == url && (a.whole || !whole) && a.read.elapsed() < ANSWER_AGE).map(|a| a.json.clone())
}

/// Whether the answer kept for `url` has every format; None without one.
fn answer_is_whole(url: &str) -> Option<bool> {
    ANSWERS.lock().unwrap().iter().find(|a| a.url == url && a.read.elapsed() < ANSWER_AGE).map(|a| a.whole)
}

/// Forgets the answer for `url` (its addresses don't work any more), or every one (a log-out).
pub(crate) fn forget_answers(url: Option<&str>) {
    ANSWERS.lock().unwrap().retain(|a| url.is_some_and(|url| a.url != url));
}

/// What a fetch is doing, for the wait (`fetch-step`, with the link fetched).
#[derive(Clone, Serialize)]
struct FetchStep<'a> {
    url: &'a str,
    step: &'static str,
}

pub(crate) fn note_step(app: &AppHandle, url: &str, step: &'static str) {
    let _ = app.emit("fetch-step", FetchStep { url, step });
}

/// A yt-dlp step line in words for the wait; None for lines that aren't steps.
fn step_words(line: &str) -> Option<&'static str> {
    let line = line.to_ascii_lowercase();
    if !line.starts_with('[') || line.starts_with("[info]") {
        return None;
    }
    Some(if line.contains("solving js challenges") {
        "Solving the site's check"
    } else if line.contains("downloading player ") {
        "Getting the site's player"
    } else if line.contains("m3u8") || line.contains("mpd") || line.contains("manifest") {
        "Reading the video's streams"
    } else if line.contains("downloading webpage") || line.contains("extracting url") {
        "Reading the page"
    } else if line.contains("downloading") {
        "Asking the site for the video"
    } else {
        return None;
    })
}

/// `run_to_end` for yt-dlp, telling the wait each step it prints (stdout lines before its JSON line).
async fn run_with_steps(app: &AppHandle, url: &str, args: &[&str], later: bool) -> Result<std::process::Output, String> {
    let mut command: std::process::Command = crate::engine::command(app, YT_DLP)?.args(args).into();
    #[cfg(windows)]
    if later {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let child = command.spawn().map_err(|e| format!("Could not start {YT_DLP}: {e}"))?;
    let tied = crate::engine::tie(child.id());
    read_steps(app, url, child, tied, later).await
}

/// yt-dlp's answer, its steps shown meanwhile. `_tied` is held here, not in the reading thread: a caller that stops waiting
/// (Cancel) ends yt-dlp too.
async fn read_steps(app: &AppHandle, url: &str, mut child: std::process::Child, _tied: crate::engine::Tied, later: bool) -> Result<std::process::Output, String> {
    use std::io::{BufRead, Read};
    let (stdout, mut stderr) = (child.stdout.take(), child.stderr.take());
    let (app, url) = (app.clone(), url.to_string());
    let read = tauri::async_runtime::spawn_blocking(move || {
        // Its own thread, so a full error pipe never stalls yt-dlp while the steps are read.
        let errors = std::thread::spawn(move || {
            let mut text = Vec::new();
            stderr.as_mut().map(|e| e.read_to_end(&mut text));
            text
        });
        let mut json = Vec::new();
        let mut last = "";
        for line in stdout.map(|s| std::io::BufReader::new(s).split(b'\n')).into_iter().flatten().map_while(Result::ok) {
            if line.first() == Some(&b'{') {
                json = line;
            } else if let Some(step) = step_words(&String::from_utf8_lossy(&line)).filter(|step| !later && *step != last) {
                last = step;
                note_step(&app, &url, step);
            }
        }
        let status = child.wait()?;
        Ok::<_, std::io::Error>(std::process::Output { status, stdout: json, stderr: errors.join().unwrap_or_default() })
    });
    read.await.map_err(|e| e.to_string())?.map_err(|e| format!("Could not start {YT_DLP}: {e}"))
}

/// yt-dlp's words for trouble on the way to the site rather than with the link: a timeout, a
/// dropped connection, a server that failed for a moment. (Not 429 "too many requests": trying
/// again at once doesn't help there.)
pub(crate) fn is_network_hiccup(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    is_offline(error) || ["http error 500", "http error 502", "http error 503", "http error 504"].iter().any(|words| lower.contains(words))
}

/// yt-dlp's words for no answer at all: the connection is gone, or the site is.
pub(crate) fn is_offline(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    [
        "timed out", "connection reset", "connection was reset", "connection aborted", "remote end closed", "temporary failure in name resolution", "getaddrinfo failed",
        "incompleteread", "more expected", "unexpected_eof", "failed to establish a new connection", "failed to resolve", "could not resolve host", "failed to connect to", "couldn't connect to server",
        "network is unreachable", "unreachable network", "unreachable host", "[winerror 10053]", "[winerror 10054]",
    ]
    .iter()
    .any(|words| error.contains(words))
}

/// yt-dlp's words for a server that won't hand the video over (`signin::is_refusal`).
pub(crate) fn is_refused(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    ["http error 401", "http error 403", "http error 404", "http error 410"].iter().any(|words| error.contains(words))
}

/// yt-dlp's words for "a bot check turned me away", such as "Got HTTP Error 403 caused by
/// Cloudflare anti-bot challenge; try again with --extractor-args "generic:impersonate"".
pub(crate) fn is_bot_check(error: &str) -> bool {
    let error = error.to_ascii_lowercase();
    error.contains("anti-bot") || error.contains("impersonat")
}

/// The answer kept for `url`, if the website still hands out what it lists: one small request instead of reading the page.
async fn still_good(url: &str) -> Option<Info> {
    let info: Info = serde_json::from_slice(&kept_answer(url, false)?).ok()?;
    let page = crate::signin::split_referer(url).1.or_else(|| info.formats.iter().find_map(|f| f.http_headers.get("Referer").map(String::as_str)));
    let file = info.formats.iter().rev().find_map(|f| f.url.as_deref())?;
    served(file, page).await.is_some_and(|code| code < 400).then_some(info)
}

/// Runs `yt-dlp --dump-single-json` on a link and maps the result for the editor.
/// `again`: a project reads a link it has (opened, or another preview quality picked), so what was just read will do.
#[tauri::command]
pub async fn fetch_media(app: AppHandle, url: String, height: Option<u32>, engine: Option<bool>, again: Option<bool>) -> Result<MediaSource, String> {
    let url = url.trim().to_string();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("That doesn't look like a web link. Paste a link starting with https://".into());
    }

    // A file link's length is read while yt-dlp runs (about 1 s of a 3 s fetch), not after it.
    let early_length = {
        let (file, page) = crate::signin::split_referer(&url);
        let (app, file, page) = (app.clone(), file.to_string(), page.map(str::to_string));
        is_media_file(&file).then(|| tauri::async_runtime::spawn(async move { probe_length(&app, &file, page.as_deref()).await }))
    };
    let kept = if again == Some(true) { still_good(&url).await } else { None };
    let read = match kept {
        Some(info) => Ok(info),
        None => match read_file_link(&url).await {
            Some(info) => Ok(info),
            None => read_link(&app, &url, engine.unwrap_or(true)).await,
        },
    };
    let info = match read {
        Ok(info) => info,
        Err(e) => {
            early_length.inspect(|probe| probe.abort());
            return Err(e);
        }
    };
    // A project that opens its links again reads no more than it needs: a download of one reads its page itself.
    if again != Some(true) {
        read_rest_later(&app, &url);
    }
    // Behind a bot check only yt-dlp (posing as a browser) gets through: there's no length probe
    // or preview, so the video is downloaded first and edits as a file on this PC.
    let bot_checked = crate::signin::bot_checked(&url);

    if info.is_live == Some(true) {
        // Nothing to preview or trim until `record_live` has saved the first part.
        let thumbnails = other_pictures(&info);
        return Ok(MediaSource {
            url,
            title: info.title.unwrap_or_else(|| "Live stream".into()),
            uploader: info.uploader.or(info.channel).unwrap_or_default(),
            duration: 0.0,
            local: false,
            preview_url: String::new(),
            preview_has_audio: true,
            preview_audio_url: String::new(),
            preview_hls: false,
            preview_proxy: "",
            image: false,
            animated: None,
            thumbnail: info.thumbnail.unwrap_or_default(),
            thumbnails,
            chapters: Vec::new(),
            peaks_url: String::new(),
            hover_url: String::new(),
            captions: None,
            caption_tracks: Vec::new(),
            streams: vec![Stream { id: "live".into(), kind: "video", label: "Live".into(), detail: "Recording".into(), size_mb: 0.0 }],
            live: true,
            download_first: false,
            hdr: false,
        });
    }
    // The page the site's servers want: the one a found video came from, or the Referer yt-dlp says
    // they need. The length probe, the preview cache and the HLS relay send it (media_cache.rs).
    let site_page = info.formats.iter().find_map(|f| f.http_headers.get("Referer").cloned());
    let page = crate::signin::split_referer(&url).1.map(str::to_string).or(site_page);
    // A bot-checked video previews (and is measured) through the page window, so that window must
    // be open on its page; a link pasted straight into Craftora never opened it. It opens minimized.
    // shortcut: no wait for the page to load; the preview is asked for later, when it has.
    let page = page.or_else(|| bot_checked.then(|| crate::signin::split_referer(&url).0.to_string()));
    if let Some(page) = page.as_ref().filter(|_| bot_checked) {
        crate::signin::remember_page(page);
    }
    if let Some(page) = page.as_ref().filter(|_| bot_checked && app.get_webview_window(crate::signin::WINDOW).is_none())
        && crate::signin::open_sign_in(app.clone(), page.clone(), None).await.is_ok()
        && let Some(window) = app.get_webview_window(crate::signin::WINDOW)
    {
        let _ = window.minimize();
    }
    let early_length = match early_length {
        Some(probe) if !bot_checked && info.duration.filter(|d| *d > 0.0).is_none() => probe.await.ok().flatten(),
        Some(probe) => {
            probe.abort();
            None
        }
        None => None,
    };
    let length = async {
        match info.duration.filter(|d| *d > 0.0).or(early_length) {
            Some(d) => Some(d),
            // Plain video-file and DASH (.mpd) links: yt-dlp doesn't open the file, so it reports no length.
            // Behind a bot check FFprobe reads it through the page window (page_fetch.rs).
            None => match info.formats.iter().find_map(|f| f.url.as_deref().or(f.manifest_url.as_deref())) {
                Some(file) if bot_checked => match crate::page_fetch::relayed(&app, file) {
                    Ok(through_page) => probe_length(&app, &through_page, None).await,
                    Err(_) => None,
                },
                Some(file) => probe_length(&app, file, page.as_deref()).await,
                None => None,
            },
        }
    };

    // The preview quality picked by the preview (`height`), else the best the video has; the first
    // file the site really hands out. Behind a bot check only the page window gets through, so the
    // byte cache and the stream relay fetch through it, untried.
    let choices = preview_choices(&info.formats, height);
    let sounds = preview_audio_choices(&info.formats);
    note_step(&app, &url, "Checking the preview");
    // A picture file without sound (YouTube's) needs a sound file too: both checked at once, about 1 s less than in a row.
    let preview = async {
        if bot_checked {
            (choices.first().copied(), None)
        } else if choices.first().is_some_and(|f| !f.has_audio()) {
            let (chosen, sound) = tokio::join!(first_served(&choices, page.as_deref()), first_served(&sounds, page.as_deref()));
            (chosen, Some(sound))
        } else {
            (first_served(&choices, page.as_deref()).await, None)
        }
    };
    // The length too, for the websites that don't say it (Bluesky, Instagram, LinkedIn).
    let (duration, (chosen, sound_served)) = tokio::join!(length, preview);
    // No known length: 0 and no preview, so the editor downloads it first and reads the file's.
    let length_known = duration.is_some();
    let duration = duration.unwrap_or(0.0);

    let mut streams = video_streams(&info.formats, duration);
    streams.extend(audio_streams(&info.formats, duration));
    if streams.is_empty() {
        return Err("No downloadable video or audio was found at this link.".into());
    }
    let (preview_url, preview_has_audio, preview_hls) = match chosen {
        _ if !length_known => (String::new(), true, false),
        Some(f) => (f.url.clone().unwrap_or_default(), f.has_audio(), false),
        // Only stream playlists, which the WebView plays itself; the master one carries the sound.
        None => hls_preview(&info.formats).map_or((String::new(), false, false), |url| (url, true, true)),
    };
    let preview_audio_url = if preview_has_audio || preview_url.is_empty() {
        String::new()
    } else {
        let served = match sound_served {
            Some(served) => served,
            None if bot_checked => None,
            None => first_served(&sounds, page.as_deref()).await,
        };
        served.or(sounds.first().copied()).and_then(|f| f.url.clone()).unwrap_or_default()
    };
    let kinds: Vec<String> = info
        .formats
        .iter()
        .map(|f| format!("{}{}{}", f.protocol.as_deref().unwrap_or("?"), if f.has_video() { "+v" } else { "" }, if f.has_audio() { "+a" } else { "" }))
        .collect();
    crate::diag::note(format!(
        "fetched {url}: {} formats [{}], length {}, bot check {bot_checked}, preview {} {preview_url}",
        info.formats.len(),
        kinds.join(", "),
        if length_known { format!("{duration:.0}s") } else { "unknown".into() },
        if preview_url.is_empty() { "none" } else if preview_hls { "stream" } else { "file" },
    ));
    let with_page = |preview: String| match &page {
        Some(page) if !preview.is_empty() => format!("{preview}{}{page}", crate::signin::REFERER_MARK),
        _ => preview,
    };
    let (preview_url, preview_audio_url) = (with_page(preview_url), with_page(preview_audio_url));
    // Not behind a bot check: only the page window gets through there.
    let peaks_url = if bot_checked { String::new() } else { with_page(wave_source(&info.formats, duration)) };
    // shortcut: not checked with `first_served` (that would slow every fetch); a refused file just doesn't play on hover.
    let hover = if length_known { preview_choices(&info.formats, Some(HOVER_HEIGHT)).first().and_then(|f| f.url.clone()) } else { None };
    let hover_url = with_page(hover.unwrap_or_default());
    // A dubbed video's `language` is its first sound track's (a dub): the original track says what was said.
    let original = info.formats.iter().find(|f| f.language_preference.is_some_and(|p| p >= 10)).and_then(|f| f.language.as_deref());
    let captions = crate::captions::pick(&info.subtitles, &info.automatic_captions, original.or(info.language.as_deref()));
    // A stream's caption tracks have their names only in its master list (yt-dlp leaves them out).
    let manifest = info.formats.iter().find_map(|f| f.manifest_url.as_deref().filter(|_| f.protocol.as_deref() == Some("m3u8_native")));
    let nameless = info.subtitles.values().flatten().any(|s| s.nameless_stream_track());
    let names = match manifest {
        Some(manifest) if nameless => crate::captions::stream_names(manifest, page.as_deref()).await,
        _ => BTreeMap::new(),
    };
    let mut caption_tracks = crate::captions::site_tracks(&info.subtitles, &info.automatic_captions, &names);
    // Found in the sign-in window: caption files the page's player lists apart from the video.
    if let Some(found_on) = crate::signin::split_referer(&url).1 {
        crate::captions::add_page_tracks(&mut caption_tracks, &crate::signin::page_captions(found_on));
    }
    let thumbnails = other_pictures(&info);
    if preview_url.is_empty() && !bot_checked {
        let mut formats = info.formats;
        stamp_referer(&mut formats, page.as_deref());
        fetched_formats().lock().unwrap().insert(url.clone(), formats);
    }
    Ok(MediaSource {
        url,
        title: info.title.unwrap_or_else(|| "Untitled".into()),
        uploader: info.uploader.or(info.channel).unwrap_or_default(),
        duration,
        local: false,
        preview_url,
        preview_has_audio,
        preview_audio_url,
        preview_hls,
        preview_proxy: "",
        image: false,
        animated: None,
        thumbnail: info.thumbnail.unwrap_or_default(),
        thumbnails,
        chapters: info
            .chapters
            .unwrap_or_default()
            .into_iter()
            .filter_map(|c| {
                let (start, end) = (c.start?, c.end?);
                (end > start && start >= 0.0).then(|| Chapter {
                    title: c.title.unwrap_or_else(|| "Chapter".into()),
                    start,
                    end,
                })
            })
            .collect(),
        peaks_url,
        hover_url,
        captions,
        caption_tracks,
        streams,
        live: false,
        download_first: bot_checked,
        hdr: false,
    })
}

fn fetched_formats() -> &'static std::sync::Mutex<std::collections::HashMap<String, Vec<Format>>> {
    static FETCHED: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, Vec<Format>>>> = std::sync::OnceLock::new();
    FETCHED.get_or_init(Default::default)
}

fn stamp_referer(formats: &mut [Format], page: Option<&str>) {
    let page = page.map(str::to_string).or_else(|| formats.iter().find_map(|f| f.http_headers.get("Referer").cloned()));
    if let Some(page) = page {
        for f in formats {
            f.http_headers.entry("Referer".into()).or_insert_with(|| page.clone());
        }
    }
}

/// An FFmpeg input address and the headers its server wants.
pub(crate) type StreamInput = (String, BTreeMap<String, String>);

/// What FFmpeg reads to record a live link or make a preview for a link the WebView can't play:
/// the inputs (each with the headers its server wants) and whether `-c copy` can be used as-is.
pub(crate) async fn live_inputs(app: &AppHandle, url: &str, format: Option<&str>) -> Result<(Vec<StreamInput>, bool), String> {
    if let Some(format_id) = format.filter(|f| !f.is_empty() && *f != "live") {
        // Taken out first: the lock mustn't be held while `read_link` waits.
        let cached = fetched_formats().lock().unwrap().remove(url);
        let formats = match cached {
            Some(formats) => formats,
            None => {
                let mut info = read_link(app, url, true).await?;
                stamp_referer(&mut info.formats, crate::signin::split_referer(url).1);
                info.formats
            }
        };
        return pick_stream(&formats, format_id).ok_or_else(|| "No stream to record was found at this link.".into());
    }
    let info = read_link(app, url, true).await?;
    if info.is_live != Some(true) {
        return Err("This stream isn't live any more. Fetch the link again to edit the saved video.".into());
    }
    pick_live(&info.formats).map(|inputs| (inputs, true)).ok_or_else(|| "No stream to record was found at this link.".into())
}

fn pick_live(formats: &[Format]) -> Option<Vec<StreamInput>> {
    let input = |f: &Format| Some((f.url.clone()?, f.http_headers.clone()));
    let quality = |f: &&Format| (f.height.unwrap_or(0), f.tbr.unwrap_or(0.0) as u64);
    let usable = || formats.iter().filter(|f| f.url.is_some() && f.protocol.as_deref() != Some("mhtml"));
    if let Some(both) = usable().filter(|f| f.has_video() && f.has_audio()).max_by_key(quality) {
        return Some(vec![input(both)?]);
    }
    let video = usable().filter(|f| f.has_video()).max_by_key(quality);
    let audio = usable().filter(|f| f.has_audio()).max_by_key(|f| f.abr.or(f.tbr).unwrap_or(0.0) as u64);
    match (video, audio) {
        (Some(v), Some(a)) => Some(vec![input(v)?, input(a)?]),
        (Some(only), None) | (None, Some(only)) => Some(vec![input(only)?]),
        (None, None) => None,
    }
}

fn pick_stream(formats: &[Format], format_id: &str) -> Option<(Vec<StreamInput>, bool)> {
    let input = |f: &Format| Some((f.ffmpeg_url()?.to_string(), f.http_headers.clone()));
    let wanted = format_id.split('+').next().filter(|s| !s.is_empty());
    let usable = || formats.iter().filter(|f| f.ffmpeg_url().is_some());
    let video = wanted
        .and_then(|id| usable().find(|f| f.format_id == id && f.has_video()))
        .or_else(|| usable().filter(|f| f.has_video()).max_by_key(|f| (f.height.unwrap_or(0) <= 1080, f.height.unwrap_or(0), f.tbr.unwrap_or(0.0) as u64)))?;
    let audio = if video.has_audio() {
        None
    } else {
        usable()
            .filter(|f| f.has_audio() && !f.has_video())
            .max_by_key(|f| (codec_name(f.acodec.as_deref()) == "AAC", f.abr.or(f.tbr).unwrap_or(0.0) as u64))
            .or_else(|| usable().filter(|f| f.has_audio()).max_by_key(|f| f.abr.or(f.tbr).unwrap_or(0.0) as u64))
    };
    let inputs = match audio {
        Some(a) if a.ffmpeg_url() != video.ffmpeg_url() => vec![input(video)?, input(a)?],
        _ => vec![input(video)?],
    };
    let is_dash = video.protocol.as_deref() == Some("http_dash_segments");
    // A plain file often doesn't say what's in it (""): it's tried as it is, and if FFmpeg can't copy it the job
    // fails and App.tsx downloads the link instead.
    let copies = |codec: Option<&str>, wanted: &str| {
        let name = codec_name(codec);
        name.is_empty() || name == wanted
    };
    let v_h264 = if is_dash {
        formats.iter().filter(|f| f.has_video()).all(|f| codec_name(f.vcodec.as_deref()) == "H.264" && f.height.unwrap_or(0) <= 720)
    } else {
        copies(video.vcodec.as_deref(), "H.264")
    };
    let a_aac = if is_dash {
        formats.iter().filter(|f| f.has_audio()).all(|f| codec_name(f.acodec.as_deref()) == "AAC")
    } else if video.has_audio() {
        copies(video.acodec.as_deref(), "AAC")
    } else {
        audio.is_none_or(|a| copies(a.acodec.as_deref(), "AAC"))
    };
    Some((inputs, v_h264 && a_aac))
}

#[cfg(test)]
mod tests {
    use super::{first_served, is_bot_check, is_network_hiccup, is_offline, other_pictures, parse_mpd_duration, pick_stream, preview_choices, Format, Info, MAX_PICTURES};

    #[test]
    fn only_addresses_on_the_web_are_kept() {
        let urls = |url: &str| {
            let format: super::Format = serde_json::from_value(serde_json::json!({ "format_id": "0", "url": url, "manifest_url": url })).unwrap();
            (format.url.is_some(), format.manifest_url.is_some())
        };
        for url in ["https://v.example/a.mp4", "HTTP://v.example/a.mp4", "rtmp://v.example/live"] {
            assert_eq!(urls(url), (true, true), "{url}");
        }
        for url in ["file://made-up.example/share/a.mp4", "concat:C:/a.mp4", "//made-up.example/share/a.mp4", r"\\made-up.example\share\a.mp4", "subfile,,start,0,end,9,,:http://v.example/a", "C:/a.mp4", "-i"] {
            assert_eq!(urls(url), (false, false), "{url}");
        }
        assert!(serde_json::from_str::<super::Format>(r#"{"format_id":"0"}"#).unwrap().url.is_none());
    }

    #[test]
    fn keeps_the_other_pictures_best_first() {
        let info: Info = serde_json::from_str(r#"{"thumbnail":"c","thumbnails":[{"url":"a"},{"url":"b"},{"url":"c"},{"url":"b"},{}]}"#).unwrap();
        assert_eq!(other_pictures(&info), ["b", "a"]);
        let many: Vec<String> = (0..20).map(|n| format!(r#"{{"url":"p{n}"}}"#)).collect();
        let info: Info = serde_json::from_str(&format!(r#"{{"thumbnail":"p19","thumbnails":[{}]}}"#, many.join(","))).unwrap();
        assert_eq!(other_pictures(&info).len(), MAX_PICTURES - 1);
        assert_eq!(other_pictures(&info)[0], "p18");
    }

    /// The preview file picked first, and whether it has sound.
    fn preview(formats: &[Format], max_height: Option<u32>) -> (String, bool) {
        preview_choices(formats, max_height).first().map(|f| (f.url.clone().unwrap_or_default(), f.has_audio())).unwrap_or_default()
    }

    #[test]
    fn names_yt_dlp_steps() {
        assert_eq!(super::step_words("[youtube] abc: Downloading webpage"), Some("Reading the page"));
        assert_eq!(super::step_words("[youtube] abc: Downloading tv samsung player API JSON"), Some("Asking the site for the video"));
        assert_eq!(super::step_words("[youtube] abc: Downloading player b485e332-main"), Some("Getting the site's player"));
        assert_eq!(super::step_words("[youtube] [jsc:deno] Solving JS challenges using deno"), Some("Solving the site's check"));
        assert_eq!(super::step_words("[dailymotion] x7: Downloading m3u8 information with randomized headers"), Some("Reading the video's streams"));
        assert_eq!(super::step_words("[info] abc: Downloading 1 format(s): 400+251"), None);
        assert_eq!(super::step_words("{\"id\": \"abc\"}"), None);
    }

    #[test]
    fn knows_a_video_file_from_its_servers_answer() {
        let info = super::file_info("https://v.example/a/My%20clip.mp4?key=1", "https://cdn.example/1", "video/mp4; charset=x", Some("bytes 0-0/1234")).unwrap();
        assert_eq!((info.title.as_deref(), info.formats.len()), (Some("My clip"), 1));
        let f = &info.formats[0];
        assert_eq!((f.format_id.as_str(), f.url.as_deref(), f.filesize), ("mp4", Some("https://cdn.example/1"), Some(1234.0)));
        assert!(f.has_video() && f.has_audio(), "unknown until it's opened, as yt-dlp says it");
        assert!(super::file_info("https://v.example/a.mp4", "https://v.example/a.mp4", "text/html", None).is_none(), "a page that says it's gone");
        assert!(super::file_info("https://v.example/a.mp4", "https://v.example/a.mp4", "application/vnd.apple.mpegurl", None).is_none());
    }

    #[test]
    fn reads_a_streams_length_from_its_playlist() {
        use super::{first_quality, pieces_length};
        let all = "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI=\"a.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n\n360p/video.m3u8?x=1\n#EXT-X-STREAM-INF:BANDWIDTH=2\n720p/video.m3u8\n";
        assert_eq!((first_quality(all), pieces_length(all)), (Some("360p/video.m3u8?x=1"), None));
        let one = "#EXTM3U\r\n#EXT-X-TARGETDURATION:6\r\n#EXTINF:6.0,\r\n0.ts\r\n#EXTINF:1.5, last\r\n1.ts\r\n";
        assert_eq!((first_quality(one), pieces_length(one)), (None, None), "still growing");
        assert_eq!(pieces_length(&format!("{one}#EXT-X-ENDLIST\r\n")), Some(7.5));
        assert_eq!(pieces_length("#EXTM3U\n#EXT-X-ENDLIST"), None);
    }

    #[test]
    fn knows_youtube() {
        for url in ["https://www.youtube.com/watch?v=a", "https://youtu.be/a", "https://m.youtube.com/shorts/a"] {
            assert!(super::is_youtube(url), "{url}");
        }
        for url in ["https://music.youtube.com/watch?v=a", "https://notyoutube.com/a", "https://example.com/?u=youtube.com", "youtube"] {
            assert!(!super::is_youtube(url), "{url}");
        }
    }

    #[test]
    fn keeps_the_last_answers_only() {
        let kept = |url: &str| super::kept_answer(url, true).map(|json| json.len());
        super::keep_answer("https://a.example/1", vec![b'1'; 10], true);
        super::keep_answer("https://a.example/2", vec![b'2'; 20], true);
        super::keep_answer("https://a.example/1", vec![b'3'; 30], true);
        assert_eq!((kept("https://a.example/1"), kept("https://a.example/2"), kept("https://a.example/3")), (Some(30), Some(20), None));
        super::forget_answers(Some("https://a.example/1"));
        assert_eq!((kept("https://a.example/1"), kept("https://a.example/2")), (None, Some(20)));
        // Too much together: the oldest goes; more than all may take isn't kept.
        super::keep_answer("https://a.example/3", vec![b'4'; super::ANSWERS_BYTES - 10], true);
        assert_eq!((kept("https://a.example/2"), kept("https://a.example/3")), (None, Some(super::ANSWERS_BYTES - 10)));
        super::keep_answer("https://a.example/4", vec![b'5'; super::ANSWERS_BYTES + 1], true);
        assert_eq!((kept("https://a.example/3"), kept("https://a.example/4")), (None, None));
        // Run out (a PC on for less than half an hour can't look back that far).
        if let Some(read) = std::time::Instant::now().checked_sub(super::ANSWER_AGE) {
            super::ANSWERS.lock().unwrap().push(super::Answer { url: "https://a.example/5".into(), whole: true, read, json: vec![1] });
            assert_eq!(kept("https://a.example/5"), None);
        }
        // A quick answer isn't for downloads, and never takes a whole one's place.
        super::keep_answer("https://a.example/5", vec![b'6'; 5], false);
        assert_eq!((kept("https://a.example/5"), super::kept_answer("https://a.example/5", false).map(|j| j.len()), super::answer_is_whole("https://a.example/5")), (None, Some(5), Some(false)));
        super::keep_answer("https://a.example/5", vec![b'6'; 7], true);
        super::keep_answer("https://a.example/5", vec![b'6'; 5], false);
        assert_eq!((kept("https://a.example/5"), super::answer_is_whole("https://a.example/5")), (Some(7), Some(true)));
        super::keep_answer("https://a.example/6", vec![b'6'], true);
        super::forget_answers(None);
        assert_eq!(kept("https://a.example/6"), None);
    }

    #[test]
    fn knows_a_bot_check_answer() {
        assert!(is_bot_check(r#"[generic] Got HTTP Error 403 caused by Cloudflare anti-bot challenge; try again with --extractor-args "generic:impersonate""#));
        assert!(!is_bot_check("[generic] Unsupported URL: https://shop.example/"));
    }

    #[test]
    fn tries_again_only_after_network_trouble() {
        assert!(is_network_hiccup("[youtube] abc: Unable to download API page: <urlopen error [WinError 10054] Connection reset by peer>"));
        assert!(is_network_hiccup("[generic] Unable to download webpage: The read operation timed out"));
        assert!(is_network_hiccup("[vimeo] 123: Unable to download JSON metadata: HTTP Error 503: Service Unavailable"));
        assert!(!is_network_hiccup("[youtube] abc: Video unavailable. This video is private"));
        // No answer at all: a download waits for it. A server that answers with a failure doesn't count.
        assert!(is_offline("[download] Got error: HTTPConnection(host='shop.example', port=80): Failed to establish a new connection: [WinError 10061] No connection could be made because the target machine actively refused it. Giving up after 10 retries (fragment 2 not found, unable to continue)"));
        assert!(is_offline("[download] Got error: 1650000 bytes read, 9065205 more expected. Giving up after 10 retries"));
        assert!(!is_offline("HTTP Error 503: Service Unavailable") && !is_offline("HTTP Error 403: Forbidden"));
        assert!(!is_network_hiccup("HTTP Error 429: Too Many Requests"));
        assert!(!is_network_hiccup("[generic] Unsupported URL: https://shop.example/"));
    }

    #[test]
    fn reads_dash_mpd_duration() {
        let xml = r#"<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" mediaPresentationDuration="PT1H2M3.5S"></MPD>"#;
        assert_eq!(parse_mpd_duration(xml), Some(3723.5));
        assert_eq!(parse_mpd_duration(r#"<MPD mediaPresentationDuration="PT95.25S">"#), Some(95.25));
        assert_eq!(parse_mpd_duration("<MPD type=\"dynamic\">"), None);
    }

    #[test]
    fn accepts_null_chapters_from_yt_dlp() {
        let json = br#"{"title":"Test","duration":12.0,"chapters":null,"formats":[]}"#;
        let info: Info = serde_json::from_slice(json).unwrap();
        assert!(info.chapters.is_none());
    }

    #[test]
    fn preview_takes_the_highest_up_to_its_limit() {
        // Like YouTube: one small file with sound, bigger video-only ones, and sound on its own.
        let json = br#"{"title":"T","formats":[
            {"format_id":"18","ext":"mp4","vcodec":"avc1","acodec":"mp4a","height":360,"url":"https://v/360","protocol":"https"},
            {"format_id":"136","ext":"mp4","vcodec":"avc1","acodec":"none","height":720,"url":"https://v/720","protocol":"https"},
            {"format_id":"137","ext":"mp4","vcodec":"avc1","acodec":"none","height":1080,"url":"https://v/1080","protocol":"https"},
            {"format_id":"140","ext":"m4a","vcodec":"none","acodec":"mp4a","url":"https://a/140","protocol":"https"}]}"#;
        let info: Info = serde_json::from_slice(json).unwrap();
        assert_eq!(preview(&info.formats, Some(720)), ("https://v/720".into(), false));
        assert_eq!(preview(&info.formats, Some(1080)), ("https://v/1080".into(), false));
        assert_eq!(preview(&info.formats, None), ("https://v/1080".into(), false));
        // Below everything there is: the smallest.
        assert_eq!(preview(&info.formats, Some(144)), ("https://v/360".into(), true));
        // 4K comes as VP9 (and AV1, which WebView2 can't play); at 1080p VP9 wins too.
        let json = br#"{"title":"T","formats":[
            {"format_id":"137","ext":"mp4","vcodec":"avc1","acodec":"none","height":1080,"url":"https://v/1080","protocol":"https"},
            {"format_id":"248","ext":"webm","vcodec":"vp9","acodec":"none","height":1080,"url":"https://v/1080vp9","protocol":"https"},
            {"format_id":"313","ext":"webm","vcodec":"vp9","acodec":"none","height":2160,"url":"https://v/2160","protocol":"https"},
            {"format_id":"401","ext":"mp4","vcodec":"av01.0.12M.08","acodec":"none","height":2160,"url":"https://v/2160av1","protocol":"https"},
            {"format_id":"140","ext":"m4a","vcodec":"none","acodec":"mp4a","url":"https://a/140","protocol":"https"}]}"#;
        let big: Info = serde_json::from_slice(json).unwrap();
        assert_eq!(preview(&big.formats, None), ("https://v/2160".into(), false));
        assert_eq!(preview(&big.formats, Some(1080)), ("https://v/1080vp9".into(), false));
        // Without a sound stream to pair with, the file with sound wins, so the preview isn't silent.
        let silent: Vec<Format> = info.formats.into_iter().filter(|f| f.format_id != "140").collect();
        assert_eq!(preview(&silent, None), ("https://v/360".into(), true));
    }

    #[tokio::test]
    async fn a_refused_preview_file_gives_way_to_the_next() {
        use std::io::{Read, Write};
        // Like YouTube now and then: 403 for its best file, the next one served.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten().take(2) {
                let mut request = [0u8; 2048];
                let n = stream.read(&mut request).unwrap_or(0);
                let answer = if request[..n].starts_with(b"GET /best") {
                    "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"
                } else {
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-0/10\r\nContent-Length: 1\r\n\r\nx"
                };
                let _ = stream.write_all(answer.as_bytes());
            }
        });
        let json = format!(
            r#"{{"title":"T","formats":[
            {{"format_id":"137","ext":"mp4","vcodec":"avc1","acodec":"mp4a","height":1080,"url":"http://{at}/best","protocol":"http"}},
            {{"format_id":"22","ext":"mp4","vcodec":"avc1","acodec":"mp4a","height":720,"url":"http://{at}/next","protocol":"http"}}]}}"#
        );
        let info: Info = serde_json::from_str(&json).unwrap();
        let served = first_served(&preview_choices(&info.formats, None), None).await;
        assert_eq!(served.map(|f| f.format_id.as_str()), Some("22"));
    }

    #[test]
    fn picks_ffmpeg_inputs_and_copy_mode() {
        let json = br#"{"title":"T","formats":[
            {"format_id":"v1","ext":"mp4","vcodec":"avc1","acodec":"none","height":1080,"url":"https://v/h264","protocol":"https"},
            {"format_id":"v2","ext":"mp4","vcodec":"av01.0.08M","acodec":"none","height":1080,"url":"https://v/av1","protocol":"https"},
            {"format_id":"a1","ext":"webm","vcodec":"none","acodec":"opus","abr":160,"url":"https://a/opus","protocol":"https"},
            {"format_id":"a2","ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","abr":128,"url":"https://a/aac","protocol":"https"}]}"#;
        let info: Info = serde_json::from_slice(json).unwrap();
        let (inputs, copy) = pick_stream(&info.formats, "v1+bestaudio/v1").unwrap();
        assert_eq!(inputs.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["https://v/h264", "https://a/aac"]);
        assert!(copy);

        let (inputs, copy) = pick_stream(&info.formats, "v2+bestaudio/v2").unwrap();
        assert_eq!(inputs.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(), ["https://v/av1", "https://a/aac"]);
        assert!(!copy);

        let dash = br#"{"title":"D","formats":[
            {"format_id":"dv","ext":"mp4","vcodec":"av01","acodec":"none","height":1080,"url":"https://d/init.mp4","manifest_url":"https://d/m.mpd","protocol":"http_dash_segments"},
            {"format_id":"da","ext":"m4a","vcodec":"none","acodec":"mp4a","url":"https://d/a.m4a","manifest_url":"https://d/m.mpd","protocol":"http_dash_segments"}]}"#;
        let dash_info: Info = serde_json::from_slice(dash).unwrap();
        let (inputs, copy) = pick_stream(&dash_info.formats, "dv+bestaudio/dv").unwrap();
        assert_eq!(inputs.len(), 1);
        assert_eq!(inputs[0].0, "https://d/m.mpd");
        assert!(!copy);

        // A plain .mkv that doesn't say what's in it: tried as it is.
        let plain = br#"{"title":"P","formats":[{"format_id":"x-matroska","ext":"mkv","url":"https://p/v.mkv","protocol":"http"}]}"#;
        let plain_info: Info = serde_json::from_slice(plain).unwrap();
        let (inputs, copy) = pick_stream(&plain_info.formats, "x-matroska").unwrap();
        assert_eq!(inputs.len(), 1);
        assert!(copy);
    }
}
