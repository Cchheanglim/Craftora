//! A disk cache in front of a link's preview streams, so scrubbing through any part already
//! fetched is instant. The preview plays `http://cmedia.localhost/<id>` (a private Tauri
//! protocol, no network port): each byte range the player asks for is served from the
//! cache file when it's there, or fetched from the internet, saved and served. "Download
//! first" also fills the cache from start to end in the background (`prefetch_media`).

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State, Url};

/// Bytes fetched per request while playing: small, so a jump starts playing quickly.
const PLAY_CHUNK: u64 = 1024 * 1024;
/// Bytes fetched per request while filling the cache in the background.
const FILL_CHUNK: u64 = 4 * 1024 * 1024;
/// The most served from the cache in one answer (the player asks again for more).
const MAX_ANSWER: u64 = 8 * 1024 * 1024;
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

#[derive(Default)]
pub struct MediaCache(Mutex<HashMap<String, Arc<Entry>>>);

struct Entry {
    url: String,
    path: PathBuf,
    state: Mutex<Cached>,
}

#[derive(Default)]
struct Cached {
    /// The whole stream's size, once a response has told us.
    total: Option<u64>,
    content_type: Option<String>,
    /// Byte ranges already on disk, `[start, end)`, sorted and merged.
    ranges: Vec<(u64, u64)>,
    filling: bool,
}

impl Cached {
    /// Where the cached run starting at `at` ends, if `at` is cached.
    fn covered_until(&self, at: u64) -> Option<u64> {
        self.ranges.iter().find(|(s, e)| *s <= at && at < *e).map(|(_, e)| *e)
    }

    fn add(&mut self, start: u64, end: u64) {
        self.ranges.push((start, end));
        self.ranges.sort_unstable();
        let mut merged: Vec<(u64, u64)> = Vec::with_capacity(self.ranges.len());
        for (s, e) in self.ranges.drain(..) {
            match merged.last_mut() {
                Some(last) if s <= last.1 => last.1 = last.1.max(e),
                _ => merged.push((s, e)),
            }
        }
        self.ranges = merged;
    }

    fn cached_bytes(&self) -> u64 {
        self.ranges.iter().map(|(s, e)| e - s).sum()
    }
}

/// One client for every request: it keeps connections open, so each piece of a preview doesn't
/// pay for a new connection and TLS handshake (a new client per piece made scrubbing slow). Made
/// again when the proxy changes (privacy.rs).
pub(crate) fn client() -> reqwest::Client {
    static CLIENT: Mutex<Option<(Option<String>, reqwest::Client)>> = Mutex::new(None);
    let proxy = crate::privacy::proxy();
    let mut kept = CLIENT.lock().unwrap();
    if let Some((made_for, client)) = kept.as_ref()
        && *made_for == proxy
    {
        return client.clone();
    }
    let client = crate::privacy::client_builder()
        .user_agent(USER_AGENT)
        // "User-Agent", not "user-agent", like browsers: see `get`.
        .http1_title_case_headers()
        // `get` follows them, so each server gets its own `Host`.
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap_or_default();
    *kept = Some((proxy, client.clone()));
    client
}

/// The page the video was found on as Referer, with its Origin where the site wants it (`signin::origin_for`).
pub(crate) fn from_page(request: reqwest::RequestBuilder, page: Option<&str>) -> reqwest::RequestBuilder {
    let Some(page) = page else { return request };
    let request = request.header(header::REFERER, page);
    match crate::signin::origin_for(page) {
        Some(origin) => request.header(header::ORIGIN, origin),
        None => request,
    }
}

/// A GET sent as a browser sends it: `Host` first, then what `request` adds (Range, Referer…), names in
/// Title-Case. Some Cloudflare rules block anything else (media.settlar.io for anipm.pk, 2026-11-25: 403
/// "you have been blocked" with `Host` last, where reqwest puts it, or with lowercase names).
/// Redirects are followed here: reqwest would keep the first server's `Host` for the next one.
pub(crate) async fn get(url: &str, request: impl Fn(reqwest::RequestBuilder) -> reqwest::RequestBuilder) -> reqwest::Result<reqwest::Response> {
    let client = client();
    let Ok(mut url) = Url::parse(url) else {
        // reqwest's own error for an address it can't use.
        return request(client.get(url)).send().await;
    };
    let mut hops = 0;
    loop {
        let mut builder = client.get(url.clone());
        if let Some(host) = url.host_str() {
            builder = builder.header(header::HOST, url.port().map_or_else(|| host.to_string(), |port| format!("{host}:{port}")));
        }
        let response = request(builder).send().await?;
        let next = response
            .status()
            .is_redirection()
            .then(|| response.headers().get(header::LOCATION)?.to_str().ok().and_then(|to| url.join(to).ok()))
            .flatten()
            .filter(|next| hops < 10 && matches!(next.scheme(), "http" | "https"));
        match next {
            Some(next) => {
                url = next;
                hops += 1;
            }
            None => return Ok(response),
        }
    }
}

/// Positioned file I/O, so playing and filling never move each other's file cursor.
fn write_at(path: &PathBuf, offset: u64, data: &[u8]) -> std::io::Result<()> {
    let file = OpenOptions::new().create(true).truncate(false).write(true).open(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        let mut written = 0;
        while written < data.len() {
            written += file.seek_write(&data[written..], offset + written as u64)?;
        }
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::FileExt;
        file.write_all_at(data, offset)?;
    }
    Ok(())
}

fn read_at(path: &PathBuf, offset: u64, len: u64) -> std::io::Result<Vec<u8>> {
    let file = File::open(path)?;
    let mut data = vec![0u8; len as usize];
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileExt;
        let mut read = 0;
        while read < data.len() {
            let n = file.seek_read(&mut data[read..], offset + read as u64)?;
            if n == 0 {
                break;
            }
            read += n;
        }
        data.truncate(read);
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::FileExt;
        file.read_exact_at(&mut data, offset)?;
    }
    Ok(data)
}

/// Fetches `[start, start + len)` from the internet into the cache; returns the bytes.
/// Cloudflare's bot check answering instead of the site: 403 or 503 with `cf-mitigated: challenge`.
fn turned_away(response: &reqwest::Response) -> bool {
    matches!(response.status().as_u16(), 403 | 503) && response.headers().get("cf-mitigated").is_some_and(|v| v == "challenge")
}

#[cfg(not(test))]
async fn page_piece(url: String, range: String) -> Result<crate::page_fetch::Fetched, String> {
    let app = APP.get().cloned().ok_or("Craftora isn't ready yet.")?;
    tauri::async_runtime::spawn_blocking(move || crate::page_fetch::page_fetch(&app, &url, Some(&range)))
        .await
        .map_err(|e| e.to_string())?
}

/// Unit tests leave the page window out: linking any of the app's window code makes Windows refuse
/// to start the test program (it lacks the app's Common Controls manifest).
#[cfg(test)]
async fn page_piece(_: String, _: String) -> Result<crate::page_fetch::Fetched, String> {
    Err("No page window in tests.".into())
}

/// The app, for `page_piece`; kept here rather than in each cache entry (see the note above).
static APP: OnceLock<AppHandle> = OnceLock::new();

async fn fetch(entry: &Entry, start: u64, len: u64) -> Result<Vec<u8>, String> {
    let end = start + len - 1;
    // Videos found by playing a page are refused without that page as the Referer.
    let (url, page) = crate::signin::split_referer(&entry.url);
    // "bytes 0-1048575/123456789": the total is after the slash.
    let total_of = |range: &str| range.rsplit('/').next().and_then(|t| t.parse::<u64>().ok());
    let (total, content_type, bytes) = match () {
        // A site whose bot check turns Craftora away: the page window, which passed it, fetches.
        _ if crate::signin::bot_checked(url) => {
            let fetched = page_piece(url.to_string(), format!("bytes={start}-{end}")).await?;
            if fetched.status != 206 {
                return Err(format!("The video's server answered {} instead of part of the file.", fetched.status));
            }
            (fetched.range.as_deref().and_then(total_of), Some(fetched.kind), fetched.body)
        }
        _ => {
            let response = get(url, |request| from_page(request.header(header::RANGE, format!("bytes={start}-{end}")), page))
                .await
                .map_err(|e| format!("Couldn't reach the video: {e}"))?;
            if turned_away(&response) && crate::signin::note_bot_check(url) {
                return Box::pin(fetch(entry, start, len)).await;
            }
            // Refused with the page alone: once per site, with the page's Origin too.
            if let Some(page) = page.filter(|page| crate::signin::is_refusal(response.status().as_u16()) && crate::signin::note_needs_origin(page)) {
                let again = Box::pin(fetch(entry, start, len)).await;
                if again.is_err() {
                    crate::signin::forget_needs_origin(page);
                }
                return again;
            }
            if response.status() != StatusCode::PARTIAL_CONTENT {
                return Err(format!("The video's server answered {} instead of part of the file.", response.status()));
            }
            let total = response.headers().get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok()).and_then(total_of);
            let content_type = response.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(str::to_string);
            let bytes = response.bytes().await.map_err(|e| format!("The video stopped downloading: {e}"))?.to_vec();
            (total, content_type, bytes)
        }
    };
    write_at(&entry.path, start, &bytes).map_err(|e| format!("Couldn't save to the cache: {e}"))?;
    let mut state = entry.state.lock().unwrap();
    if total.is_some() {
        state.total = total;
    }
    if state.content_type.is_none() {
        state.content_type = content_type;
    }
    if !bytes.is_empty() {
        state.add(start, start + bytes.len() as u64);
    }
    Ok(bytes)
}

fn entry(app: &AppHandle, id: &str) -> Option<Arc<Entry>> {
    app.state::<MediaCache>().0.lock().unwrap().get(id).cloned()
}

/// Puts a link's preview stream behind the cache; returns the id the preview plays.
/// Deletes the cache files no link uses now. One from an earlier run has no record of what's in it, so `cache_media`
/// would start it again anyway; nothing else removed them (1.5 GB had piled up on one PC). Called at start-up.
pub(crate) fn clean(app: &AppHandle) {
    let Ok(files) = app.path().app_cache_dir().map(|dir| dir.join("streams")).and_then(|dir| std::fs::read_dir(dir).map_err(Into::into)) else {
        return;
    };
    // Held while deleting, so a link opened meanwhile keeps its new file.
    let cache = app.state::<MediaCache>();
    let entries = cache.0.lock().unwrap();
    for file in files.flatten() {
        let path = file.path();
        if !path.file_stem().is_some_and(|id| entries.contains_key(&*id.to_string_lossy())) {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[tauri::command]
pub fn cache_media(app: AppHandle, cache: State<'_, MediaCache>, url: String) -> Result<String, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be cached.".into());
    }
    let mut hasher = DefaultHasher::new();
    url.hash(&mut hasher);
    let id = format!("{:016x}", hasher.finish());
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("streams");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the cache folder: {e}"))?;
    let _ = APP.set(app.clone());
    let mut entries = cache.0.lock().unwrap();
    entries.entry(id.clone()).or_insert_with(|| {
        let path = dir.join(format!("{id}.bin"));
        // A cache file from an earlier run has no record of what's in it: start clean.
        let _ = std::fs::remove_file(&path);
        Arc::new(Entry { url, path, state: Mutex::new(Cached::default()) })
    });
    Ok(id)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FillProgress {
    id: String,
    /// 0–100.
    percent: f64,
}

/// Fills the whole cache from start to end in the background ("Download first").
#[tauri::command]
pub fn prefetch_media(app: AppHandle, id: String) -> Result<(), String> {
    let entry = entry(&app, &id).ok_or("That video isn't cached.")?;
    {
        let mut state = entry.state.lock().unwrap();
        if state.filling {
            return Ok(());
        }
        state.filling = true;
    }
    tauri::async_runtime::spawn(async move {
        let mut at = 0u64;
        let mut failures = 0;
        loop {
            let (total, covered) = {
                let state = entry.state.lock().unwrap();
                (state.total, state.covered_until(at))
            };
            if let Some(end) = covered {
                at = end;
            }
            if total.is_some_and(|t| at >= t) {
                break;
            }
            if covered.is_some() {
                continue;
            }
            let len = total.map_or(FILL_CHUNK, |t| FILL_CHUNK.min(t - at));
            match fetch(&entry, at, len).await {
                Ok(bytes) if !bytes.is_empty() => {
                    failures = 0;
                    at += bytes.len() as u64;
                }
                _ => {
                    failures += 1;
                    if failures > 5 {
                        break;
                    }
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
            }
            let state = entry.state.lock().unwrap();
            if let Some(total) = state.total {
                let percent = (state.cached_bytes() as f64 / total as f64 * 100.0).min(100.0);
                let _ = app.emit("media-cache", FillProgress { id: id.clone(), percent });
            }
        }
        entry.state.lock().unwrap().filling = false;
    });
    Ok(())
}

fn reply(status: StatusCode, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .unwrap_or_default()
}

/// Where stream playlists are relayed (Windows' address for the `cmedia` scheme).
const RELAY: &str = "http://cmedia.localhost/hls";

/// Answers the preview's request for `http://cmedia.localhost/<id>` with part of the stream,
/// for `…/hls?u=<address>` with a relayed piece of a stream playlist, or for `…/rec/<id>/<file>`
/// with part of a live recording (live.rs).
pub async fn serve(app: &AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.uri().path() == "/hls" {
        return relay_hls(app, &request).await;
    }
    if let Some(rest) = request.uri().path().strip_prefix("/rec/") {
        return crate::live::serve(app, rest);
    }
    if request.uri().path() == "/file" {
        return serve_file(app, &request).await;
    }
    let id = request.uri().path().trim_start_matches('/').to_string();
    let Some(entry) = entry(app, &id) else {
        return reply(StatusCode::NOT_FOUND, b"Not cached".to_vec());
    };
    // "bytes=START-" or "bytes=START-END"; no range means from the start.
    let (start, wanted_end) = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("bytes="))
        .and_then(|v| {
            let (s, e) = v.split_once('-')?;
            Some((s.parse::<u64>().ok()?, e.parse::<u64>().ok()))
        })
        .unwrap_or((0, None));
    answer(&entry, start, wanted_end).await
}

/// A file on this PC (`/file?p=<path>`) for the preview, at most `PLAY_CHUNK` per answer: the player
/// asks for the rest piece by piece. Tauri's own asset protocol reads a whole file into memory when
/// a request has no byte range, and a 4 GB video crashed the app. Only files allowed for preview.
async fn serve_file(app: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = Url::parse(&format!("http://cmedia.localhost/file?{}", request.uri().query().unwrap_or_default()))
        .ok()
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "p").map(|(_, v)| PathBuf::from(v.into_owned())));
    let Some(path) = path.filter(|p| app.asset_protocol_scope().is_allowed(p)) else {
        return reply(StatusCode::FORBIDDEN, b"Not a file Craftora opened".to_vec());
    };
    let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
    let read = tauri::async_runtime::spawn_blocking(move || file_piece(&path, range.as_deref())).await;
    match read {
        Ok(Ok(answer)) => answer,
        _ => reply(StatusCode::NOT_FOUND, b"Couldn't read the file".to_vec()),
    }
}

/// Small files (a picture) without a range come whole; anything else as one piece of a range.
const WHOLE_FILE: u64 = 64 * 1024 * 1024;

fn file_piece(path: &std::path::Path, range: Option<&str>) -> std::io::Result<Response<Vec<u8>>> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let kind = match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    };
    let answer = Response::builder()
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, kind);
    // "bytes=START-" or "bytes=START-END".
    let asked = range.and_then(|v| v.strip_prefix("bytes=")).and_then(|v| {
        let (s, e) = v.split_once('-')?;
        Some((s.parse::<u64>().ok()?, e.parse::<u64>().ok()))
    });
    if asked.is_none() && len <= WHOLE_FILE {
        let mut body = Vec::with_capacity(len as usize);
        file.read_to_end(&mut body)?;
        return Ok(answer.status(StatusCode::OK).header(header::CONTENT_LENGTH, len.to_string()).body(body).unwrap_or_default());
    }
    let (start, wanted_end) = asked.unwrap_or((0, None));
    if start >= len {
        return Ok(answer
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{len}"))
            .body(Vec::new())
            .unwrap_or_default());
    }
    let end = wanted_end.unwrap_or(len - 1).min(len - 1).min(start + PLAY_CHUNK - 1);
    let mut body = vec![0; (end - start + 1) as usize];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut body)?;
    Ok(answer
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
        .header(header::CONTENT_LENGTH, body.len().to_string())
        .body(body)
        .unwrap_or_default())
}

/// Fetches a playlist, segment or key of a stream playlist for the preview. Done here rather than
/// by the WebView so the request carries the page the video was found on (servers refuse it
/// otherwise); playlists come back with every address pointing here again.
async fn relay_hls(app: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let query = request.uri().query().unwrap_or_default();
    let target = Url::parse(&format!("{RELAY}?{query}"))
        .ok()
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned()))
        .filter(|t| t.starts_with("https://") || t.starts_with("http://"));
    let Some(target) = target else {
        return reply(StatusCode::BAD_REQUEST, b"Not a stream address".to_vec());
    };
    let (url, page) = crate::signin::split_referer(&target);
    // A site whose bot check turns Craftora away: the page window, which passed it, fetches instead.
    if crate::signin::bot_checked(url) {
        let (app, address) = (app.clone(), url.to_string());
        let range = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
        let fetched = tauri::async_runtime::spawn_blocking(move || crate::page_fetch::page_fetch(&app, &address, range.as_deref())).await;
        let fetched = match fetched {
            Ok(Ok(fetched)) => fetched,
            Ok(Err(e)) => {
                crate::diag::note(format!("preview relay (page window) {url}: {e}"));
                return reply(StatusCode::BAD_GATEWAY, b"Couldn't reach the stream through the page window".to_vec());
            }
            Err(e) => return reply(StatusCode::BAD_GATEWAY, e.to_string().into_bytes()),
        };
        if fetched.status >= 400 {
            crate::diag::note(format!("preview relay (page window) {url}: answered {}", fetched.status));
        }
        let mut answer = Response::builder().status(fetched.status).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
        if fetched.body.starts_with(b"#EXTM3U") {
            let base = Url::parse(url).expect("checked above");
            let playlist = relay_playlist(&String::from_utf8_lossy(&fetched.body), &base, page, RELAY);
            return answer.header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl").body(playlist.into_bytes()).unwrap_or_default();
        }
        if let Some(piece) = fetched.range {
            answer = answer.header(header::CONTENT_RANGE, piece);
        }
        return answer.header(header::CONTENT_TYPE, fetched.kind).body(fetched.body).unwrap_or_default();
    }
    let range = request.headers().get(header::RANGE);
    let outgoing = get(url, |outgoing| {
        let outgoing = from_page(outgoing, page);
        match range {
            Some(range) => outgoing.header(header::RANGE, range.clone()),
            None => outgoing,
        }
    });
    let Ok(response) = outgoing.await else {
        return reply(StatusCode::BAD_GATEWAY, b"Couldn't reach the stream".to_vec());
    };
    // Its own bot check (the video may live on another address than its page): through the page.
    if turned_away(&response) && crate::signin::note_bot_check(url) {
        crate::diag::note(format!("preview relay {url}: bot check, switching to the page window"));
        return Box::pin(relay_hls(app, request)).await;
    }
    // Refused with the page alone: once per site, with the page's Origin too.
    if let Some(page) = page.filter(|page| crate::signin::is_refusal(response.status().as_u16()) && crate::signin::note_needs_origin(page)) {
        crate::diag::note(format!("preview relay {url}: refused ({}), trying with the page's Origin", response.status()));
        let again = Box::pin(relay_hls(app, request)).await;
        if crate::signin::is_refusal(again.status().as_u16()) {
            crate::signin::forget_needs_origin(page);
        }
        return again;
    }
    if response.status().as_u16() >= 400 {
        crate::diag::note(format!("preview relay {url}: answered {}", response.status()));
    }
    let status = response.status();
    let base = response.url().clone();
    let content_type = response.headers().get(header::CONTENT_TYPE).cloned();
    let content_range = response.headers().get(header::CONTENT_RANGE).cloned();
    let Ok(body) = response.bytes().await else {
        return reply(StatusCode::BAD_GATEWAY, b"The stream stopped".to_vec());
    };
    let mut answer = Response::builder().status(status).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    if body.starts_with(b"#EXTM3U") {
        let playlist = relay_playlist(&String::from_utf8_lossy(&body), &base, page, RELAY);
        return answer.header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl").body(playlist.into_bytes()).unwrap_or_default();
    }
    if let Some(value) = content_type {
        answer = answer.header(header::CONTENT_TYPE, value);
    }
    if let Some(value) = content_range {
        answer = answer.header(header::CONTENT_RANGE, value);
    }
    answer.body(body.to_vec()).unwrap_or_default()
}

/// Points every address in a playlist (variants, segments, `URI="…"` keys and maps) back at the
/// relay, resolved against the playlist's own address and carrying the page it came from.
/// Points every address in a stream playlist at `relay` (as `?u=<address>`), made absolute.
pub(crate) fn relay_playlist(text: &str, base: &Url, page: Option<&str>, relay: &str) -> String {
    let point = |address: &str| -> String {
        let Ok(absolute) = base.join(address.trim()) else {
            return address.to_string();
        };
        let target = match page {
            Some(page) => format!("{absolute}{}{page}", crate::signin::REFERER_MARK),
            None => absolute.to_string(),
        };
        Url::parse_with_params(relay, &[("u", target)]).map_or_else(|_| address.to_string(), |u| u.to_string())
    };
    text.lines()
        .map(|line| {
            if line.trim().is_empty() {
                String::new()
            } else if !line.starts_with('#') {
                point(line)
            } else if let Some(start) = line.find("URI=\"") {
                let rest = &line[start + 5..];
                match rest.find('"') {
                    Some(end) => format!("{}URI=\"{}\"{}", &line[..start], point(&rest[..end]), &rest[end + 1..]),
                    None => line.to_string(),
                }
            } else {
                line.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Part of the stream from `start` (to `wanted_end` at most): from disk when cached.
async fn answer(entry: &Entry, start: u64, wanted_end: Option<u64>) -> Response<Vec<u8>> {
    let (total, covered) = {
        let state = entry.state.lock().unwrap();
        (state.total, state.covered_until(start))
    };
    if total.is_some_and(|t| start >= t) {
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{}", total.unwrap_or(0)))
            .body(Vec::new())
            .unwrap_or_default();
    }

    let body = match covered {
        // Already on disk: answer from the cache, as much as is there (up to a limit).
        Some(run_end) => {
            let mut end = run_end.min(start + MAX_ANSWER);
            if let Some(w) = wanted_end {
                end = end.min(w + 1);
            }
            read_at(&entry.path, start, end - start)
        }
        // Not yet: fetch a small piece, keep it, and answer with it.
        None => {
            let mut len = PLAY_CHUNK;
            if let Some(w) = wanted_end {
                len = len.min(w + 1 - start);
            }
            if let Some(t) = total {
                len = len.min(t - start);
            }
            match fetch(entry, start, len.max(1)).await {
                Ok(bytes) => Ok(bytes),
                Err(message) => {
                    crate::diag::note(format!("preview file {}: {message}", entry.url));
                    return reply(StatusCode::BAD_GATEWAY, message.into_bytes());
                }
            }
        }
    };
    let body = match body {
        Ok(b) if !b.is_empty() => b,
        _ => return reply(StatusCode::INTERNAL_SERVER_ERROR, b"Couldn't read the cache".to_vec()),
    };

    let state = entry.state.lock().unwrap();
    let total = state.total.map_or("*".to_string(), |t| t.to_string());
    let end = start + body.len() as u64 - 1;
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, state.content_type.clone().unwrap_or_else(|| "video/mp4".into()))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
        .header(header::CONTENT_LENGTH, body.len().to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn local_files_come_in_pieces_never_whole_when_big() {
        let path = std::env::temp_dir().join(format!("craftora-piece-{}.mp4", std::process::id()));
        std::fs::write(&path, vec![7u8; (PLAY_CHUNK * 3) as usize]).unwrap();
        // A range is capped at one piece.
        let r = file_piece(&path, Some("bytes=0-")).unwrap();
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.body().len() as u64, PLAY_CHUNK);
        assert_eq!(r.headers()[header::CONTENT_RANGE], format!("bytes 0-{}/{}", PLAY_CHUNK - 1, PLAY_CHUNK * 3));
        // The last bytes, and past the end.
        assert_eq!(file_piece(&path, Some("bytes=3145720-")).unwrap().body().len(), 8);
        assert_eq!(file_piece(&path, Some("bytes=99999999-")).unwrap().status(), StatusCode::RANGE_NOT_SATISFIABLE);
        // Small and no range: the whole file (a picture).
        let r = file_piece(&path, None).unwrap();
        assert_eq!((r.status(), r.body().len() as u64), (StatusCode::OK, PLAY_CHUNK * 3));
        std::fs::remove_file(&path).unwrap();
    }

    use super::{file_piece, relay_playlist, Cached, PLAY_CHUNK, RELAY};
    use tauri::http::{header, StatusCode};
    use tauri::Url;

    #[test]
    fn relays_every_playlist_address() {
        let base = Url::parse("https://cdn.example/v/master.m3u8").unwrap();
        let text = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x1\nlow/index.m3u8\nhttps://other.example/seg1.ts\n";
        let out = relay_playlist(text, &base, Some("https://site.example/watch"), RELAY);
        let lines: Vec<&str> = out.lines().collect();
        let relayed = |address: &str| {
            let target = format!("{address}{}https://site.example/watch", crate::signin::REFERER_MARK);
            Url::parse_with_params(RELAY, &[("u", target)]).unwrap().to_string()
        };
        assert_eq!(lines[0], "#EXTM3U");
        assert_eq!(lines[1], format!("#EXT-X-KEY:METHOD=AES-128,URI=\"{}\",IV=0x1", relayed("https://cdn.example/v/key.bin")));
        assert_eq!(lines[2], relayed("https://cdn.example/v/low/index.m3u8"));
        assert_eq!(lines[3], relayed("https://other.example/seg1.ts"));
    }

    /// One answer from a server on this PC, handing back the request it got.
    fn serve_once(answer: String) -> (u16, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (sent, got) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let n = stream.read(&mut request).unwrap();
            sent.send(String::from_utf8_lossy(&request[..n]).into_owned()).unwrap();
            stream.write_all(answer.as_bytes()).unwrap();
        });
        (port, got)
    }

    #[tokio::test]
    async fn host_goes_first_and_follows_each_redirect() {
        let (second, second_got) = serve_once("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".into());
        let (first, first_got) = serve_once(format!("HTTP/1.1 302 Found\r\nLocation: http://localhost:{second}/v\r\nContent-Length: 0\r\n\r\n"));
        let response = super::get(&format!("http://127.0.0.1:{first}/start"), |r| r.header(header::REFERER, "https://site.example/watch")).await.unwrap();
        assert_eq!((response.status().as_u16(), response.url().as_str()), (200, format!("http://localhost:{second}/v").as_str()));
        let first_got = first_got.recv().unwrap();
        assert!(first_got.starts_with(&format!("GET /start HTTP/1.1\r\nHost: 127.0.0.1:{first}\r\nReferer: https://site.example/watch\r\n")), "{first_got}");
        // The second server gets its own Host, not the first one's.
        let second_got = second_got.recv().unwrap();
        assert!(second_got.starts_with(&format!("GET /v HTTP/1.1\r\nHost: localhost:{second}\r\n")), "{second_got}");
        assert!(second_got.contains("\r\nUser-Agent: ") && !second_got.contains(&format!("127.0.0.1:{first}")), "{second_got}");
    }

    /// Against a real server: `cargo test --lib -- --ignored live_cache`.
    #[tokio::test]
    #[ignore]
    async fn live_cache_serves_fetched_parts_from_disk() {
        let path = std::env::temp_dir().join("craftora-cache-test.bin");
        let _ = std::fs::remove_file(&path);
        let entry = super::Entry {
            url: "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4".into(),
            path: path.clone(),
            state: std::sync::Mutex::new(Cached::default()),
        };
        let timed = |label: &'static str| {
            let t = std::time::Instant::now();
            move |r: &tauri::http::Response<Vec<u8>>| {
                println!("{label}: {} {} bytes, {:?}", r.status(), r.body().len(), t.elapsed());
            }
        };
        let r = super::answer(&entry, 30_000_000, None).await;
        timed("jump to 30 MB, from the internet")(&r);
        assert_eq!(r.status(), 206);
        let fetched = r.body().clone();
        let done = timed("same spot again, from disk");
        let r = super::answer(&entry, 30_000_000, None).await;
        done(&r);
        assert_eq!(r.body(), &fetched);
        assert!(entry.state.lock().unwrap().total.unwrap() > 60_000_000);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn ranges_merge_and_report_coverage() {
        let mut c = Cached::default();
        c.add(10, 20);
        c.add(0, 5);
        c.add(5, 10);
        c.add(30, 40);
        assert_eq!(c.ranges, vec![(0, 20), (30, 40)]);
        assert_eq!(c.covered_until(7), Some(20));
        assert_eq!(c.covered_until(25), None);
        assert_eq!(c.cached_bytes(), 30);
    }
}
