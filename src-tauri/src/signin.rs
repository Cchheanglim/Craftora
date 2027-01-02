//! Signing in to websites, for links that need a login (age-restricted, private, members-only).
//! Logins are made in Craftora's own sign-in window, which shares the app's WebView2 cookie
//! store, and reach yt-dlp as a temporary cookie file. (Borrowing a browser's logins needed that
//! browser closed, and a user-picked cookie file confused people; both were removed.)

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::webview::Cookie;
use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

pub(crate) const WINDOW: &str = "sign-in";
const FETCH_ITEM: &str = "fetch-page";

/// A video file found by playing a page in the sign-in window carries that page after this mark,
/// because servers that check where requests come from (the Referer) refuse it otherwise. The
/// mark rides along in the link through projects, exports and downloads; yt-dlp never sees it.
pub(crate) const REFERER_MARK: &str = "#craftora-referer=";

/// Runs in every page and every embedded frame of the sign-in window from the moment it opens
/// (on Windows every frame gets it), so no stream is missed. It notes each stream playlist and
/// video file loaded (playlists whose address doesn't say so by their type or first line,
/// `#EXTM3U`), and each video that starts playing and how: a file, the site's own stream player,
/// or a direct live connection (WebRTC), which has no address to fetch. The browser's own list keeps only the first 250 things a page loads (a shop's pictures can fill
/// it) and never shows what a player in an embedded frame does, so frames pass all this to the page.
/// Each thing is noted with when it loaded, and the page with when the video playing now started
/// loading: a player's "next episode" plays on the same page, after the earlier episode's streams.
const WATCH_MEDIA: &str = r#"(() => {
  if (window.__craftoraMedia) return;
  const seen = (window.__craftoraMedia = []);
  const loadedAt = (window.__craftoraLoadedAt = new Map());
  const playing = (window.__craftoraPlaying = []);
  const tell = (data) => { if (window.top !== window) try { window.top.postMessage(data, "*"); } catch {} };
  const MEDIA_URL = /\.(m3u8|mpd|mp4|webm|m4v|mov)(\?|$)/i;
  const MEDIA_FILE = /\.(mp4|webm|m4v|mov)(\?|$)/i;
  const PLAYLIST_TYPE = /mpegurl|dash\+xml/i;
  const isPlaylist = (type, start) => PLAYLIST_TYPE.test(type) || /^\s*(#EXTM3U|(<\?xml[^>]*>\s*)?<MPD)/.test(start);
  const keep = (u, sure) => {
    if (typeof u !== "string" || !/^https?:/.test(u) || !(sure || MEDIA_URL.test(u)) || seen.includes(u)) return;
    // Full: a long video's files make room (not one playing here), so the next episode's stream is still noted.
    if (seen.length >= 100) {
      const old = seen.findIndex((s) => MEDIA_FILE.test(s) && ![...document.querySelectorAll("video, audio")].some((v) => v.currentSrc === s));
      if (old < 0) return;
      loadedAt.delete(seen.splice(old, 1)[0]);
    }
    seen.push(u);
    loadedAt.set(u, Date.now());
    tell({ craftoraMedia: u });
  };
  const note = (what) => {
    if (playing.includes(what) || playing.length >= 10) return;
    playing.push(what);
    tell({ craftoraPlaying: what });
  };
  const started = (at) => {
    window.__craftoraStarted = at;
    tell({ craftoraStarted: at });
  };
  // Caption files the page's player lists or loads (.vtt, .srt), for "Captions from the website".
  const captions = (window.__craftoraCaptions = []);
  const CAPTION_FILE = /\.(vtt|srt)(\?|$)/i;
  const caption = (c) => {
    if (!c || typeof c.url !== "string" || !/^https?:/.test(c.url) || captions.length >= 50) return;
    const same = captions.find((x) => x.url === c.url);
    if (same) { if (!same.label && c.label) Object.assign(same, c); return; }
    captions.push(c);
    tell({ craftoraCaption: c });
  };
  // "….km.srt", "…/en.vtt": the language from the file's name.
  const langOf = (u) => (/[./_-]([a-z]{2,3})(-[a-z]+)?\.(vtt|srt)(\?|$)/i.exec(u) || [])[1] || "";
  // A player's list of caption files ([{ src, label, land }]): each entry naming a .vtt or .srt.
  const captionList = (data, depth) => {
    if (depth > 3 || !data || typeof data !== "object") return;
    for (const item of Array.isArray(data) ? data.slice(0, 100) : Object.values(data).slice(0, 100)) {
      if (!item || typeof item !== "object") continue;
      const file = Object.values(item).find((v) => typeof v === "string" && CAPTION_FILE.test(v));
      if (!file) { captionList(item, depth + 1); continue; }
      try {
        const url = new URL(file, location.href).href;
        caption({ url, label: String(item.label || item.name || item.title || ""), lang: String(item.land || item.lang || item.language || item.srclang || item.code || langOf(url)) });
      } catch {}
    }
  };
  const jsonList = (type, text) => {
    if (/json/i.test(type) && text.length < 1000000) try { captionList(JSON.parse(text), 0); } catch {}
  };
  const loadedCaption = (u) => CAPTION_FILE.test(u) && caption({ url: u, label: "", lang: langOf(u) });
  window.addEventListener("message", (e) => {
    keep(e.data?.craftoraMedia, true);
    caption(e.data?.craftoraCaption);
    if (typeof e.data?.craftoraPlaying === "string") note(e.data.craftoraPlaying);
    if (typeof e.data?.craftoraStarted === "number") started(e.data.craftoraStarted);
  });
  // On the window: a frame's first page keeps the window of the blank page this script ran in, not its document.
  window.addEventListener("loadstart", (e) => { e.target.__craftoraLoadStart = Date.now(); }, true);
  window.addEventListener("playing", (e) => {
    const v = e.target;
    const how = v.srcObject ? "webrtc" : /^blob:/.test(v.currentSrc) ? "player" : "file";
    note(how + (window.top === window ? "" : " in a frame from " + location.hostname));
    // Not short ones: an ad or a preview playing doesn't move on from the episode.
    if (v instanceof HTMLVideoElement && !(v.duration < 60)) started(v.__craftoraLoadStart || Date.now());
  }, true);
  const fetch0 = window.fetch;
  if (fetch0) window.fetch = function (...args) {
    const answer = fetch0.apply(this, args);
    answer.then((r) => {
      const type = r.headers.get("content-type") || "";
      if (PLAYLIST_TYPE.test(type)) keep(r.url, true);
      else if (/json/i.test(type)) r.clone().text().then((t) => jsonList(type, t), () => {});
      else if (!MEDIA_URL.test(r.url) && /^(text\/plain|application\/octet-stream|)(;|$)/i.test(type))
        r.clone().text().then((t) => isPlaylist(type, t.slice(0, 80)) && keep(r.url, true), () => {});
    }, () => {});
    return answer;
  };
  const send0 = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        const start = this.responseType === "" || this.responseType === "text" ? this.responseText.slice(0, 80) : "";
        const type = this.getResponseHeader("content-type") || "";
        if (isPlaylist(type, start)) keep(this.responseURL, true);
        if (this.responseType === "json") captionList(this.response, 0);
        else if (start) jsonList(type, this.responseText);
      } catch {}
    });
    return send0.apply(this, args);
  };
  try { performance.setResourceTimingBufferSize(100000); } catch {}
  try { new PerformanceObserver((list) => list.getEntries().forEach((e) => { keep(e.name); loadedCaption(e.name); })).observe({ type: "resource", buffered: true }); } catch {}
})()"#;

/// Run in the sign-in window by "Fetch this video": what the page plays, best guesses first.
/// Video elements' files, then streaming manifests and video files the page (or a frame in it)
/// loaded, then embedded players (their pages are often ones yt-dlp knows). What the video playing
/// now loaded comes before what earlier ones did (the episode before a "next episode"). `playing`
/// says how videos were seen playing, for the message when nothing can be fetched.
const FIND_MEDIA: &str = r#"(() => {
  const media = [];
  const add = (u) => { if (u && /^https?:/.test(u) && !media.includes(u)) media.push(u); };
  document.querySelectorAll("video, audio, video source, audio source").forEach((e) => add(e.currentSrc || e.src));
  const watched = window.__craftoraMedia || [];
  const loadedAt = new Map(window.__craftoraLoadedAt || []);
  performance.getEntriesByType("resource").forEach((e) => loadedAt.has(e.name) || loadedAt.set(e.name, performance.timeOrigin + e.startTime));
  const loaded = [...watched, ...performance.getEntriesByType("resource").map((e) => e.name)];
  // A player asks for its stream just before or after it starts loading the video.
  const now = (window.__craftoraStarted || 0) - 3000;
  const pick = (list) => {
    const streams = list.filter((u) => /\.(m3u8|mpd)(\?|$)/i.test(u) || (watched.includes(u) && !/\.(mp4|webm|m4v|mov)(\?|$)/i.test(u)));
    // One quality's playlist (often without sound) is in a folder under the whole list's, and may have loaded before it.
    const folder = (u) => u.split(/[?#]/)[0].replace(/[^/]*$/, "");
    const part = (u) => streams.some((s) => folder(u) !== folder(s) && folder(u).startsWith(folder(s)));
    [...streams.filter((u) => !part(u)), ...streams.filter(part)].forEach(add);
    list.filter((u) => /\.(mp4|webm|m4v|mov)(\?|$)/i.test(u)).forEach(add);
  };
  pick(loaded.filter((u) => loadedAt.get(u) >= now));
  pick(loaded.filter((u) => !(loadedAt.get(u) >= now)));
  document.querySelectorAll("iframe[src]").forEach((e) => add(e.src));
  const meta = (name) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.content;
  // Pages often give it relative to themselves ("/meta.png").
  const full = (u) => { try { return new URL(u, location.href).href; } catch { return ""; } };
  const image = full(meta("og:image") || meta("twitter:image") || document.querySelector("video[poster]")?.poster || "");
  const playing = [...(window.__craftoraPlaying || [])];
  if ([...document.querySelectorAll("video")].some((v) => v.srcObject)) playing.push("webrtc");
  const captions = [...(window.__craftoraCaptions || [])];
  document.querySelectorAll("track[src]").forEach((t) => /^https?:/.test(t.src) && !captions.some((c) => c.url === t.src) && captions.push({ url: t.src, label: t.label, lang: t.srclang }));
  // A series page's title can be just the show ("Made-up Show · example.com"): the episode playing, from what the page shows
  // (the player's media info, a heading, the item marked current), goes in before the site's name.
  const EPISODE = /\b(ep(isode)?\.?\s*\d+|s\d+\s*:?\s*e\d+)\b/i;
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim();
  let title = clean(document.title);
  if (!EPISODE.test(title)) {
    const shown = [navigator.mediaSession?.metadata?.title, ...[...document.querySelectorAll("h1, h2, h3, [aria-current]:not([aria-current=false])")].map((e) => e.textContent)];
    const episode = shown.map(clean).find((t) => t.length <= 60 && EPISODE.test(t));
    const parts = title.split(/ ([·|–—-]) (?!.* [·|–—-] )/);
    const letters = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
    const site = parts.length === 3 && letters(parts[2]) && letters(location.hostname).includes(letters(parts[2]));
    if (episode) title = site ? `${parts[0]} · ${episode} ${parts[1]} ${parts[2]}` : title ? `${title} · ${episode}` : episode;
  }
  return { title, image: /^https?:/.test(image) ? image : "", media: media.slice(0, 5), playing, captions, agent: navigator.userAgent };
})()"#;

/// Run in a page loaded behind the scenes (`find_on_page`), before `FIND_MEDIA`'s own answer: `{}` while there's nothing yet,
/// `over` once the page has been done for a while without a video.
const LOOK: &str = r#"(() => {
  // An earlier link's page, or the empty one before a slow website answers.
  if (window.__craftoraOld || location.protocol === "about:") return {};
  // A post's page: the replies under it have videos too, so only the post this address names counts.
  const id = (location.pathname.match(/\/\d+/g) || []).sort((a, b) => b.length - a.length)[0];
  const post = id && [...document.querySelectorAll("article")].find((a) => a.querySelector(`a[href*="${id}"]`));
  const video = (post || document).querySelector("video");
  // X's warning over a post it flagged: the user asked for this very one, so its Show is pressed for them.
  // shortcut: X in English only; add a language's word when someone logged in with another one needs it.
  if (post && !video) [...post.querySelectorAll("button, [role=button]")].find((b) => /^(show|view)$/i.test(b.textContent.trim()))?.click();
  const there = video || (!post && (window.__craftoraMedia || []).length);
  const state = document.readyState + Boolean(there);
  if (window.__craftoraState !== state) [window.__craftoraState, window.__craftoraSince] = [state, Date.now()];
  // A video comes some time after its page, and its address after that: longer on a slow PC or connection, where the page
  // took long too.
  const wait = Math.max(3000, 2.5 * (performance.getEntriesByType("navigation")[0]?.loadEventEnd || 0));
  const quiet = Date.now() - window.__craftoraSince;
  if (!there) return { over: document.readyState === "complete" && quiet > wait };
  const found = FIND_MEDIA;
  // The video's picture and its streams share a number there.
  const name = (video?.poster.match(/\d{8,}/) || [])[0];
  const mine = name ? found.media.filter((u) => u.includes(name)) : [];
  if (mine.length) found.media = mine;
  // Embedded pages (a log-in, an ad) aren't the video: it may still be loading.
  const frames = [...document.querySelectorAll("iframe[src]")].map((e) => e.src);
  found.media = found.media.filter((u) => !frames.includes(u));
  if (!found.media.length) return { over: quiet > 2 * wait };
  return found;
})()"#;

/// What "Fetch this video" sends to the main window.
#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct FoundPage {
    /// `LOOK`: the page has no video; not sent on.
    #[serde(default, skip_serializing)]
    over: bool,
    #[serde(default)]
    page: String,
    #[serde(default)]
    title: String,
    /// The page's own preview picture (og:image, or the player's poster).
    #[serde(default)]
    image: String,
    #[serde(default)]
    media: Vec<String>,
    /// How videos were seen playing: "file", "player" (the site's stream player) or "webrtc" (no
    /// address), each maybe followed by " in a frame from <host>".
    #[serde(default)]
    playing: Vec<String>,
    /// The window's browser name, kept for posing as it (`BROWSER_AGENT`); not sent on.
    #[serde(default, skip_serializing)]
    agent: String,
    /// Caption files the page's player listed or loaded (`page_captions`); not sent on.
    #[serde(default, skip_serializing)]
    captions: Vec<crate::captions::FoundCaption>,
}

/// yt-dlp arguments that reach a link: the user's logins, the page it was found on (when it was
/// found in the sign-in window), then the link itself. Keep the file until yt-dlp ends.
pub(crate) async fn link_args(app: &AppHandle, link: &str) -> (Vec<String>, Option<TempCookies>) {
    note_used(app, link, false);
    let (mut args, file) = cookie_args(app).await;
    let (url, referer) = split_referer(link);
    if let Some(page) = referer {
        args.extend(["--referer".into(), page.into()]);
        if let Some(origin) = origin_for(page) {
            args.extend(["--add-header".into(), format!("Origin:{origin}")]);
        }
    }
    if bot_checked(url) {
        // Look like the browser that passed the site's check: its kind of connection, and its
        // name, which the check's cookie (in the cookie file) belongs to.
        args.extend(["--impersonate".into(), "chrome".into()]);
        let agent = BROWSER_AGENT.lock().unwrap().clone();
        if !agent.is_empty() {
            args.extend(["--user-agent".into(), agent]);
        }
    }
    args.extend(["--".into(), url.into()]);
    (args, file)
}

/// Sites whose bot check (Cloudflare's) turned yt-dlp away; yt-dlp then poses as a browser there.
static CHALLENGED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// The sign-in window's browser name (User-Agent), seen by "Fetch this video".
static BROWSER_AGENT: Mutex<String> = Mutex::new(String::new());
/// The page the sign-in window last fetched from, to open it again if it was closed (page_fetch.rs).
static LAST_PAGE: Mutex<String> = Mutex::new(String::new());
/// The link the sign-in window is loading behind the scenes, while the app offers to open it.
static PRELOADED: Mutex<String> = Mutex::new(String::new());

pub(crate) fn remember_page(page: &str) {
    *LAST_PAGE.lock().unwrap() = page.to_string();
}

/// Caption files found on the pages "Fetch this video" sent, newest last: `fetch_media` offers them with the video.
static PAGE_CAPTIONS: Mutex<Vec<(String, Vec<crate::captions::FoundCaption>)>> = Mutex::new(Vec::new());

fn remember_captions(page: &str, captions: Vec<crate::captions::FoundCaption>) {
    let mut pages = PAGE_CAPTIONS.lock().unwrap();
    pages.retain(|(p, _)| p != page);
    if !captions.is_empty() {
        pages.push((page.to_string(), captions));
    }
    // A few pages are plenty: the fetch follows the click right away.
    if pages.len() > 10 {
        pages.remove(0);
    }
}

/// The caption files found on `page` by "Fetch this video" (`remember_captions`).
pub(crate) fn page_captions(page: &str) -> Vec<crate::captions::FoundCaption> {
    PAGE_CAPTIONS.lock().unwrap().iter().find(|(p, _)| p == page).map(|(_, c)| c.clone()).unwrap_or_default()
}

pub(crate) fn last_page() -> Option<String> {
    Some(LAST_PAGE.lock().unwrap().clone()).filter(|p| !p.is_empty())
}

/// Notes that `link`'s website was used now: a page opened in the sign-in window (`visit`), or a
/// fetch, which only updates websites already visited there, so no list of every fetched site builds up.
pub(crate) fn note_used(app: &AppHandle, link: &str, visit: bool) {
    let Some(site) = host_of(link).filter(|host| !is_local(host)).map(|host| site_of(&host)) else {
        return;
    };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    crate::store::change_sites_used(app, |used| {
        if visit || used.contains_key(&site) {
            used.insert(site, now);
        }
    });
}

fn host_of(link: &str) -> Option<String> {
    Url::parse(split_referer(link).0).ok()?.host_str().map(str::to_string)
}

/// Remembers that `link`'s site turned yt-dlp away with a bot check. True the first time, so the
/// caller tries again as a browser.
pub(crate) fn note_bot_check(link: &str) -> bool {
    host_of(link).is_some_and(|host| CHALLENGED.lock().unwrap().insert(host))
}

/// Whether `link`'s site checks for bots: then only yt-dlp (posing as a browser) gets through.
pub(crate) fn bot_checked(link: &str) -> bool {
    host_of(link).is_some_and(|host| CHALLENGED.lock().unwrap().contains(&host))
}

/// The page's origin ("https://site.example"), sent as `Origin` with the page as `Referer`: a page's
/// player asks for its video from script, so the browser sends both, and some video servers refuse
/// requests without the Origin (one answered 404 with only the Referer, 2026-11-17).
pub(crate) fn origin_of(page: &str) -> Option<String> {
    let origin = Url::parse(page).ok()?.origin();
    origin.is_tuple().then(|| origin.ascii_serialization())
}

/// Sites whose video servers refused the page as Referer alone and took it with the page's Origin too.
static NEEDS_ORIGIN: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// The page's Origin, only for a site that asked for it (`note_needs_origin`). Others get the Referer
/// alone, as up to 0.6.0: some servers refuse an Origin they don't expect.
pub(crate) fn origin_for(page: &str) -> Option<String> {
    host_of(page).filter(|host| NEEDS_ORIGIN.lock().unwrap().contains(host)).and_then(|_| origin_of(page))
}

/// Remembers that `page`'s site refused a request without its Origin. True the first time, so the
/// caller tries again with it.
pub(crate) fn note_needs_origin(page: &str) -> bool {
    host_of(page).is_some_and(|host| NEEDS_ORIGIN.lock().unwrap().insert(host))
}

/// The try with the Origin was refused too: the Origin wasn't the trouble, so the site goes back to the Referer alone.
pub(crate) fn forget_needs_origin(page: &str) {
    if let Some(host) = host_of(page) {
        NEEDS_ORIGIN.lock().unwrap().remove(&host);
    }
}

/// The answers of a server that won't hand a file over (worth a try with the Origin).
pub(crate) fn is_refusal(status: u16) -> bool {
    matches!(status, 401 | 403 | 404 | 410)
}

/// The page's headers for FFmpeg and FFprobe (`-headers`), without line breaks from the address:
/// they would let it add headers of its own.
pub(crate) fn page_headers(page: &str) -> String {
    let page = page.replace(['\r', '\n'], "");
    match origin_for(&page) {
        Some(origin) => format!("Referer: {page}\r\nOrigin: {origin}\r\n"),
        None => format!("Referer: {page}\r\n"),
    }
}

pub(crate) fn split_referer(link: &str) -> (&str, Option<&str>) {
    match link.split_once(REFERER_MARK) {
        Some((url, page)) => (url, Some(page)),
        None => (link, None),
    }
}

/// How a cookie file's name starts (`cookie_args`).
const COOKIE_FILE: &str = "sign-ins-";

/// A cookie file that only exists while yt-dlp runs: it holds logins, so it doesn't linger.
pub(crate) struct TempCookies(PathBuf);

impl TempCookies {
    pub(crate) fn path(&self) -> String {
        self.0.to_string_lossy().into_owned()
    }

    /// Writes the user's sign-ins to it; false when there are none.
    pub(crate) async fn fill(&self, app: &AppHandle) -> bool {
        let cookies = web_cookies(app).await;
        !cookies.is_empty() && std::fs::write(&self.0, netscape(&cookies)).is_ok()
    }
}

impl Drop for TempCookies {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Deletes the cookie files of a Craftora that was ended while yt-dlp ran: then nothing else does, and they hold logins.
/// At startup, before the first fetch.
pub(crate) fn clean_cookie_files(app: &AppHandle) {
    if let Ok(dir) = app.path().app_cache_dir() {
        clean_cookies_in(&dir);
    }
}

fn clean_cookies_in(dir: &std::path::Path) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        if name.to_str().is_some_and(|n| n.starts_with(COOKIE_FILE) && n.ends_with(".txt")) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn is_local(domain: &str) -> bool {
    let domain = domain.trim_start_matches('.');
    domain == "localhost" || domain.ends_with(".localhost")
}

/// Website cookies in the app's cookie store (left by the sign-in window), not the app's own.
async fn web_cookies(app: &AppHandle) -> Vec<Cookie<'static>> {
    let Some(main) = app.get_webview_window("main") else {
        return Vec::new();
    };
    // Reading cookies waits on the UI thread, so it must happen off it (see `Webview::cookies`).
    tauri::async_runtime::spawn_blocking(move || main.cookies().unwrap_or_default())
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|c| c.domain().is_some_and(|d| !is_local(d)))
        .collect()
}

/// Whether the user has logged in to YouTube here (the cookie yt-dlp tells it by, too).
pub(crate) async fn logged_in_to_youtube(app: &AppHandle) -> bool {
    web_cookies(app).await.iter().any(|c| c.domain().is_some_and(|d| site_of(d) == "youtube.com") && c.name().ends_with("SAPISID"))
}

/// The Netscape cookie file format that yt-dlp reads.
fn netscape(cookies: &[Cookie]) -> String {
    let mut text = String::from("# Netscape HTTP Cookie File\n");
    for c in cookies {
        // The cookie library drops the leading dot, so every cookie is written as covering the
        // site's subdomains; a host-only one also reaching subdomains is harmless for yt-dlp.
        let domain = c.domain().unwrap_or_default().trim_start_matches('.');
        let secure = if c.secure() == Some(true) { "TRUE" } else { "FALSE" };
        // 0 marks a session cookie.
        let expires = c.expires_datetime().map_or(0, |t| t.unix_timestamp());
        let path = c.path().unwrap_or("/");
        text += &format!(".{domain}\tTRUE\t{path}\t{secure}\t{expires}\t{}\t{}\n", c.name(), c.value());
    }
    text
}

/// yt-dlp arguments for the user's sign-ins, plus the temporary file to keep until yt-dlp ends.
async fn cookie_args(app: &AppHandle) -> (Vec<String>, Option<TempCookies>) {
    match cookie_place(app) {
        Some(file) if file.fill(app).await => (vec!["--cookies".into(), file.path()], Some(file)),
        _ => (Vec::new(), None),
    }
}

/// Where a cookie file goes, not written yet (yt-dlp takes one that isn't there as empty).
pub(crate) fn cookie_place(app: &AppHandle) -> Option<TempCookies> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = app.path().app_cache_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(TempCookies(dir.join(format!("{COOKIE_FILE}{}.txt", NEXT.fetch_add(1, Ordering::Relaxed)))))
}

/// Opens a website (or a video's own page) in a Craftora window, where the user logs in and
/// browses. Its menu bar's "Fetch this video" sends `fetch-page` with the page being shown and
/// the media it plays, so the main window fetches it with the login.
#[tauri::command]
pub async fn open_sign_in(app: AppHandle, site: String, hidden: Option<bool>) -> Result<(), String> {
    let hidden = hidden.unwrap_or(false);
    let site = site.trim();
    let link = if site.starts_with("https://") || site.starts_with("http://") { site.to_string() } else { format!("https://{site}") };
    let url: Url = link.parse().map_err(|_| "That doesn't look like a website address.".to_string())?;
    if let Some(window) = app.get_webview_window(WINDOW) {
        if hidden {
            // Never take a page the user is looking at away from them.
            if window.is_visible().unwrap_or(true) {
                return Ok(());
            }
            *PRELOADED.lock().unwrap() = link;
            return window.navigate(url).map_err(|e| e.to_string());
        }
        // Loaded behind the scenes for this link: shown as it is, already drawn.
        if std::mem::take(&mut *PRELOADED.lock().unwrap()) != link {
            window.navigate(url).map_err(|e| e.to_string())?;
        }
        set_muted(&window, false);
        let _ = window.unminimize();
        window.show().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    let fetch = MenuItem::with_id(&app, FETCH_ITEM, "Fetch this video", true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(&app, &[&fetch]).map_err(|e| e.to_string())?;
    let window = WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::External(url))
        .title("Craftora · log in if needed, play the video, then click Fetch this video")
        .inner_size(900.0, 760.0)
        .visible(!hidden)
        .initialization_script_for_all_frames(WATCH_MEDIA)
        // Websites here can't reach Craftora's commands (no capability names this window), but a
        // bad site or ad could still push malware: so no pop-ups (but real sign-in ones), no
        // downloads (Craftora fetches the video itself), and no links that start other programs
        // on the PC (ms-msdt:, search-ms: and the like).
        .on_navigation(|url| matches!(url.scheme(), "http" | "https" | "about" | "data" | "blob"))
        .on_new_window(|url, _| if is_sign_in_popup(&url) { NewWindowResponse::Allow } else { NewWindowResponse::Deny })
        .on_download(|_, _| false)
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                note_used(window.app_handle(), page.url().as_str(), true);
            }
        })
        .menu(menu)
        .on_menu_event(|window, event| {
            if event.id() != FETCH_ITEM {
                return;
            }
            let app = window.app_handle().clone();
            let Some(browser) = app.get_webview_window(WINDOW) else {
                return;
            };
            // The page shown now, even after in-page navigation (YouTube changes videos without loading a page).
            let page = browser.url().map(|u| u.to_string()).unwrap_or_default();
            remember_page(&page);
            read_page(&browser, page, FIND_MEDIA, move |found| {
                let _ = app.emit("fetch-page", found);
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.set_focus();
                }
            });
        })
        .build()
        .map_err(|e| format!("Couldn't open the sign-in window: {e}"))?;
    block_other_programs(&window);
    if hidden {
        // A page loading behind the scenes mustn't play sound (an ad, a trailer) nobody can see.
        set_muted(&window, true);
        *PRELOADED.lock().unwrap() = link;
    }
    Ok(())
}

/// What `page`, shown in the sign-in window, plays (`script`: `FIND_MEDIA`, or `LOOK` round it), handed to `then`.
fn read_page(browser: &tauri::WebviewWindow, page: String, script: &str, then: impl Fn(FoundPage) + Send + 'static) {
    let _ = browser.eval_with_callback(script, move |json| {
        let mut found: FoundPage = serde_json::from_str(&json).unwrap_or_default();
        if !found.agent.is_empty() {
            *BROWSER_AGENT.lock().unwrap() = std::mem::take(&mut found.agent);
        }
        found.media = found.media.iter().map(|m| format!("{m}{REFERER_MARK}{page}")).collect();
        remember_captions(&page, std::mem::take(&mut found.captions));
        found.page = page.clone();
        then(found);
    });
}

/// Douyin's own pages don't load outside China and yt-dlp can't read them any more, but the page behind its Share button
/// gives a phone the video. None for a video that's gone.
async fn shared_on_douyin(link: &str) -> Option<FoundPage> {
    const PHONE: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    let client = crate::privacy::client_builder().user_agent(PHONE).timeout(Duration::from_secs(15)).build().ok()?;
    let id = match douyin_id(link) {
        Some(id) => id,
        // A short link (v.douyin.com/…) leads to one with the video's number.
        None => douyin_id(client.get(link).send().await.ok()?.url().as_str())?,
    };
    let page = client.get(format!("https://www.iesdouyin.com/share/video/{id}/")).send().await.ok()?.text().await.ok()?;
    let found = douyin_video(&page, link);
    crate::diag::note(format!("{link}: its share page has {} video", if found.is_some() { "the" } else { "no" }));
    found
}

/// The video's number in a Douyin link: its longest run of digits.
fn douyin_id(link: &str) -> Option<String> {
    link.split(|c: char| !c.is_ascii_digit()).filter(|run| run.len() >= 15).max_by_key(|run| run.len()).map(str::to_string)
}

/// The video in a share page's own data.
fn douyin_video(page: &str, link: &str) -> Option<FoundPage> {
    let data = page.split_once("window._ROUTER_DATA")?.1.split_once('=')?.1;
    // The first value only: the script goes on after it.
    let data = serde_json::Deserializer::from_str(data).into_iter::<serde_json::Value>().next()?.ok()?;
    let item = data["loaderData"].as_object()?.values().find_map(|part| part["videoInfoRes"]["item_list"].get(0))?;
    let first = |list: &serde_json::Value| list["url_list"][0].as_str().filter(|url| url.starts_with("https://")).map(str::to_string);
    let words = [item["author"]["nickname"].as_str(), item["desc"].as_str()].into_iter().flatten().map(str::trim).filter(|w| !w.is_empty());
    Some(FoundPage {
        page: link.to_string(),
        title: words.collect::<Vec<_>>().join(" - "),
        image: first(&item["video"]["cover"]).unwrap_or_default(),
        media: vec![format!("{}{REFERER_MARK}https://www.douyin.com/", first(&item["video"]["play_addr"])?)],
        ..FoundPage::default()
    })
}

/// "Fetch this video" without the window: `link`'s page is loaded behind the scenes, muted and with the user's logins, and what
/// it plays is taken. None when it plays nothing, or while the user has the sign-in window open themselves.
#[tauri::command]
pub async fn find_on_page(app: AppHandle, link: String) -> Result<Option<FoundPage>, String> {
    let link = link.trim().to_string();
    crate::media::note_step(&app, &link, "Looking for the video on its page");
    if host_of(&link).is_some_and(|host| matches!(site_of(&host).as_str(), "douyin.com" | "iesdouyin.com")) {
        return Ok(shared_on_douyin(&link).await);
    }
    // An earlier link's page may still be there for a moment.
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.eval("window.__craftoraOld = true");
    }
    open_sign_in(app.clone(), link.clone(), Some(true)).await?;
    let script = LOOK.replace("FIND_MEDIA", FIND_MEDIA);
    let (tell, mut told) = tauri::async_runtime::channel(4);
    let started = Instant::now();
    let mut seen: Option<(Instant, Vec<String>)> = None;
    while started.elapsed() < Duration::from_secs(30) {
        tokio::time::sleep(Duration::from_millis(150)).await;
        // Closed or shown to the user meanwhile: theirs.
        let Some(window) = app.get_webview_window(WINDOW).filter(|w| !w.is_visible().unwrap_or(true) && *PRELOADED.lock().unwrap() == link) else {
            return Ok(None);
        };
        let page = window.url().map(|u| u.to_string()).unwrap_or_default();
        let tell = tell.clone();
        read_page(&window, page, &script, move |found| {
            let _ = tell.try_send(found);
        });
        let Ok(Some(found)) = tokio::time::timeout(Duration::from_secs(2), told.recv()).await else { continue };
        if found.over {
            break;
        }
        if found.media.is_empty() {
            continue;
        }
        // Its whole list of qualities may come a moment after the first: taken once nothing new comes, or after a second.
        let (first, last) = seen.take().unwrap_or((Instant::now(), Vec::new()));
        let settled = last == found.media || first.elapsed() > Duration::from_secs(1);
        seen = Some((first, found.media.clone()));
        if settled {
            crate::diag::note(format!("found on {link}'s page in {:.1}s", started.elapsed().as_secs_f64()));
            close_sign_in_preload(app);
            return Ok(Some(found));
        }
    }
    crate::diag::note(format!("nothing found on {link}'s page in {:.1}s", started.elapsed().as_secs_f64()));
    Ok(None)
}

/// Closes the sign-in window loaded behind the scenes (`open_sign_in` with `hidden`) when its button
/// goes away unclicked. A window the user has seen stays open.
#[tauri::command]
pub fn close_sign_in_preload(app: AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW)
        && !window.is_visible().unwrap_or(true)
    {
        PRELOADED.lock().unwrap().clear();
        let _ = window.close();
    }
}

fn set_muted(window: &tauri::WebviewWindow, muted: bool) {
    #[cfg(windows)]
    let _ = window.with_webview(move |webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
        use windows_core::Interface;
        // SAFETY: `with_webview` runs on the window's own thread.
        let _ = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_8>())
                .and_then(|core| core.SetIsMuted(muted))
        };
    });
    #[cfg(not(windows))]
    let _ = (window, muted);
}

/// No page in the sign-in window can start another program on the PC (zoommtg:, ms-msdt:, an
/// app store link…), not even from an ad's frame, which `on_navigation` never sees. WebView2 would
/// otherwise ask "Open …?", and one click on it starts the program.
fn block_other_programs(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    let _ = window.with_webview(|webview| {
        use webview2_com::LaunchingExternalUriSchemeEventHandler;
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_18;
        use windows_core::Interface;
        let refuse = LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| match args {
            // SAFETY: WebView2 hands the event's own arguments to its handler.
            Some(args) => unsafe { args.SetCancel(true) },
            None => Ok(()),
        }));
        let mut token = 0;
        // SAFETY: `with_webview` runs on the window's own thread.
        let _ = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_18>())
                .and_then(|core| core.add_LaunchingExternalUriScheme(&refuse, &mut token))
        };
    });
    #[cfg(not(windows))]
    let _ = window;
}

/// Pop-ups the sign-in window lets open: logging in with another account. Any other pop-up is an
/// ad, or worse.
// shortcut: the big sign-in providers only; add one if a site's "Log in with …" button does nothing.
fn is_sign_in_popup(url: &Url) -> bool {
    const PROVIDERS: [&str; 12] = [
        "accounts.google.com",
        "appleid.apple.com",
        "login.microsoftonline.com",
        "login.live.com",
        "www.facebook.com",
        "m.facebook.com",
        "api.twitter.com",
        "x.com",
        "twitter.com",
        "discord.com",
        "github.com",
        "id.twitch.tv",
    ];
    url.scheme() == "https" && url.host_str().is_some_and(|host| PROVIDERS.contains(&host))
}

/// Shows a short message on top of the page in the sign-in window, such as "Sent to Craftora".
#[tauri::command]
pub async fn tell_sign_in(app: AppHandle, message: String) -> Result<(), String> {
    let Some(window) = app.get_webview_window(WINDOW) else {
        return Ok(());
    };
    let text = serde_json::to_string(&message).map_err(|e| e.to_string())?;
    let js = format!(
        r#"(() => {{
  document.getElementById("craftora-note")?.remove();
  const note = document.createElement("div");
  note.id = "craftora-note";
  note.textContent = {text};
  note.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;background:#18181a;color:#f5f5f7;border:1px solid #fa2d48;border-radius:6px;font:600 14px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5)";
  document.documentElement.appendChild(note);
  setTimeout(() => note.remove(), 12000);
}})()"#
    );
    window.eval(js).map_err(|e| e.to_string())
}

/// The website a cookie domain belongs to: "accounts.google.com" -> "google.com".
// shortcut: keeps the last two labels, so "bbc.co.uk" shows as "co.uk"; use a public-suffix list if that matters.
fn site_of(domain: &str) -> String {
    let domain = domain.trim_start_matches('.').to_ascii_lowercase();
    if domain.parse::<std::net::IpAddr>().is_ok() {
        return domain;
    }
    let labels: Vec<&str> = domain.rsplitn(3, '.').collect();
    match labels.as_slice() {
        [tld, name, ..] => format!("{name}.{tld}"),
        _ => domain,
    }
}

/// The cookie that each of these websites gives only to someone who has logged in.
// shortcut: big video sites; any other is listed without the word "Logged in". Add one when its cookie is known.
const LOGIN_COOKIES: [(&str, &str); 14] = [
    ("x.com", "auth_token"),
    ("twitter.com", "auth_token"),
    ("youtube.com", "SAPISID"),
    ("google.com", "SAPISID"),
    ("instagram.com", "sessionid"),
    ("facebook.com", "c_user"),
    ("tiktok.com", "sessionid"),
    ("reddit.com", "reddit_session"),
    ("twitch.tv", "auth-token"),
    ("bilibili.com", "SESSDATA"),
    ("linkedin.com", "li_at"),
    ("threads.com", "sessionid"),
    ("threads.net", "sessionid"),
    ("douyin.com", "sessionid"),
];

fn is_login(cookie: &Cookie) -> bool {
    let site = site_of(cookie.domain().unwrap_or_default());
    !cookie.value().is_empty() && LOGIN_COOKIES.contains(&(&site, cookie.name()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedInSite {
    site: String,
    /// When it was last used (ms since 1970); none if not since Craftora started noting it.
    used: Option<i64>,
    logged_in: bool,
    /// When the website forgets the user by itself (ms since 1970): its log-in cookie's end, or its last one's. None: when
    /// Craftora closes.
    until: Option<i64>,
}

/// Each website in `cookies`: whether the user is logged in there, and until when it knows them.
fn remembered(cookies: &[Cookie]) -> BTreeMap<String, (bool, Option<i64>)> {
    let mut sites: BTreeMap<String, (bool, Option<i64>)> = BTreeMap::new();
    for cookie in cookies {
        let now = (is_login(cookie), cookie.expires_datetime().map(|t| t.unix_timestamp() * 1000));
        // The log-in's own cookie counts before any other, then the one that lasts longest.
        sites.entry(site_of(cookie.domain().unwrap_or_default())).and_modify(|best| *best = (*best).max(now)).or_insert(now);
    }
    sites
}

/// Websites Craftora keeps cookies for, from its sign-in window, sorted.
#[tauri::command]
pub async fn signed_in_sites(app: AppHandle) -> Result<Vec<SignedInSite>, String> {
    let used = crate::store::sites_used(&app);
    Ok(remembered(&web_cookies(&app).await).into_iter().map(|(site, (logged_in, until))| SignedInSite { used: used.get(&site).copied(), site, logged_in, until }).collect())
}

/// Websites that share one login: Google signs YouTube back in from its google.com cookies.
// shortcut: only Google's pair is known; add a group when another site turns out to do the same.
const SAME_LOGIN: &[&[&str]] = &[&["google.com", "youtube.com"]];

/// `site` and the websites that share its login.
fn same_login(site: &str) -> Vec<&str> {
    SAME_LOGIN.iter().find(|group| group.contains(&site)).map_or_else(|| vec![site], |group| group.to_vec())
}

/// Forgets the login for one website (as `signed_in_sites` names it), and for those sharing it.
#[tauri::command]
pub async fn sign_out_of(app: AppHandle, site: String) -> Result<(), String> {
    forget_cookies(&app, Some(&site)).await?;
    crate::store::change_sites_used(&app, |used| {
        for s in same_login(&site) {
            used.remove(s);
        }
    });
    Ok(())
}

/// Forgets every website login made in Craftora's sign-in window.
#[tauri::command]
pub async fn sign_out_everywhere(app: AppHandle) -> Result<(), String> {
    forget_cookies(&app, None).await?;
    crate::store::change_sites_used(&app, |used| used.clear());
    Ok(())
}

/// Deletes the sign-in window's cookies for `site`, or for every website.
async fn forget_cookies(app: &AppHandle, site: Option<&str>) -> Result<(), String> {
    crate::media::forget_answers(None);
    let Some(main) = app.get_webview_window("main") else {
        return Ok(());
    };
    // Through the browser's own DevTools commands, not `delete_cookie` or WebView2's cookie manager:
    // those can't reach "partitioned" cookies (most of YouTube's), and the cookie library drops a
    // site-wide cookie's leading dot, so they deleted nothing there. Tested in the owner's app.
    let site = site.map(str::to_string);
    let (done, finished) = std::sync::mpsc::channel::<Result<(), String>>();
    main.with_webview(move |webview| {
        use std::{cell::Cell, rc::Rc};
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler as Handler;
        use windows_core::HSTRING;
        // SAFETY: WebView2 calls on the window's own thread, where `with_webview` and the handlers run.
        let started = unsafe {
            webview.controller().CoreWebView2().and_then(|core| {
                let deleter = core.clone();
                let done_all = done.clone();
                let listed = Handler::create(Box::new(move |result, json: String| {
                    if let Err(e) = result {
                        let _ = done_all.send(Err(format!("Couldn't read the cookies: {e}")));
                        return Ok(());
                    }
                    let targets = cookies_to_delete(&json, site.as_deref());
                    let left = Rc::new(Cell::new(targets.len()));
                    for params in targets {
                        let (count, done) = (left.clone(), done_all.clone());
                        let deleted = Handler::create(Box::new(move |_, _| {
                            count.set(count.get() - 1);
                            if count.get() == 0 {
                                let _ = done.send(Ok(()));
                            }
                            Ok(())
                        }));
                        if deleter.CallDevToolsProtocolMethod(&HSTRING::from("Network.deleteCookies"), &HSTRING::from(params.to_string()), &deleted).is_err() {
                            left.set(left.get() - 1);
                        }
                    }
                    // Nothing to delete, or no call went out.
                    if left.get() == 0 {
                        let _ = done_all.send(Ok(()));
                    }
                    Ok(())
                }));
                core.CallDevToolsProtocolMethod(&HSTRING::from("Network.getAllCookies"), &HSTRING::from("{}"), &listed)
            })
        };
        if let Err(e) = started {
            let _ = done.send(Err(format!("Couldn't delete the cookies: {e}")));
        }
    })
    .map_err(|e| e.to_string())?;
    // Wait so the list shown next no longer has the website.
    tauri::async_runtime::spawn_blocking(move || finished.recv_timeout(std::time::Duration::from_secs(10)).unwrap_or(Ok(())))
        .await
        .map_err(|e| e.to_string())?
}

/// `Network.deleteCookies` parameters for each cookie in a `Network.getAllCookies` answer that
/// belongs to `site` (and the websites sharing its login), or to any website. Exact domain, path
/// and partition, so each call removes that one cookie.
fn cookies_to_delete(json: &str, site: Option<&str>) -> Vec<serde_json::Value> {
    let answer: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    let sites = site.map(same_login);
    answer["cookies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| {
            let domain = c["domain"].as_str().unwrap_or_default();
            !is_local(domain) && sites.as_ref().is_none_or(|sites| sites.contains(&site_of(domain).as_str()))
        })
        .map(|c| {
            let mut params = serde_json::json!({ "name": c["name"], "domain": c["domain"], "path": c["path"] });
            if !c["partitionKey"].is_null() {
                params["partitionKey"] = c["partitionKey"].clone();
            }
            params
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lets_only_sign_in_pop_ups_open() {
        let popup = |u: &str| is_sign_in_popup(&u.parse().unwrap());
        assert!(popup("https://accounts.google.com/o/oauth2/auth?x=1"));
        assert!(!popup("http://accounts.google.com/"), "not over https");
        assert!(!popup("https://accounts.google.com.evil.example/"), "a look-alike host");
        assert!(!popup("https://ads.example.com/popunder"));
        assert!(!popup("about:blank"));
    }

    #[test]
    fn tells_a_login_from_a_visit() {
        let login = |domain: &str, name: &str, value: &str| is_login(&Cookie::build((name.to_string(), value.to_string())).domain(domain.to_string()).build());
        assert!(login(".x.com", "auth_token", "made-up"));
        assert!(login("www.youtube.com", "SAPISID", "made-up"));
        assert!(!login(".x.com", "guest_id", "made-up"), "anyone who visited has this one");
        assert!(!login(".x.com", "auth_token", ""), "emptied by a log-out");
        assert!(!login(".shop.example", "auth_token", "made-up"), "a site whose cookies aren't known");
        let cookie = |domain: &'static str, name: &'static str, ends: i64| Cookie::build((name, "made-up")).domain(domain).expires(tauri::webview::cookie::time::OffsetDateTime::from_unix_timestamp(ends).unwrap()).build();
        let sites = remembered(&[cookie(".x.com", "guest_id", 900), cookie(".x.com", "auth_token", 500), cookie("x.com", "lang", 950), cookie(".shop.example", "a", 7), cookie(".shop.example", "b", 9)]);
        assert_eq!(sites["x.com"], (true, Some(500_000)), "the log-in's own end");
        assert_eq!(sites["shop.example"], (false, Some(9_000)));
    }

    #[test]
    fn reads_douyins_share_page() {
        assert_eq!(douyin_id("https://www.douyin.com/video/1234567890123456789?a=12").as_deref(), Some("1234567890123456789"));
        assert_eq!(douyin_id("https://www.douyin.com/jingxuan?modal_id=1234567890123456789").as_deref(), Some("1234567890123456789"));
        assert_eq!(douyin_id("https://v.douyin.com/aBc123/"), None);
        let page = |list: &str| format!(r#"<script>window._ROUTER_DATA = {{"loaderData":{{"layout":null,"video_(id)/page":{{"videoInfoRes":{{"item_list":{list}}}}}}}}};(function(){{}})()</script>"#);
        let item = r#"[{"desc":" a made-up clip ","author":{"nickname":"Made Up"},"video":{"play_addr":{"url_list":["https://v.example/play?id=1"]},"cover":{"url_list":["https://p.example/c.jpg"]}}}]"#;
        let found = douyin_video(&page(item), "https://www.douyin.com/video/1").unwrap();
        assert_eq!((found.title.as_str(), found.image.as_str()), ("Made Up - a made-up clip", "https://p.example/c.jpg"));
        assert_eq!(found.media, ["https://v.example/play?id=1#craftora-referer=https://www.douyin.com/"]);
        assert!(douyin_video(&page("[]"), "").is_none(), "a deleted one");
        assert!(douyin_video("<html>", "").is_none());
    }

    #[test]
    fn deletes_each_cookie_of_the_site_with_its_partition() {
        let json = r#"{"cookies":[
            {"name":"PREF","domain":".youtube.com","path":"/"},
            {"name":"YNID","domain":".youtube.com","path":"/","partitionKey":{"topLevelSite":"https://youtube.com","hasCrossSiteAncestor":false}},
            {"name":"SID","domain":".google.com","path":"/"},
            {"name":"keep","domain":"example.com","path":"/"},
            {"name":"app","domain":"localhost","path":"/"}]}"#;
        let names = |site| cookies_to_delete(json, site).iter().map(|p| p["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(names(Some("youtube.com")), ["PREF", "YNID", "SID"]);
        assert_eq!(names(None), ["PREF", "YNID", "SID", "keep"]);
        let partitioned = &cookies_to_delete(json, Some("youtube.com"))[1];
        assert_eq!(partitioned["domain"], ".youtube.com");
        assert_eq!(partitioned["partitionKey"]["topLevelSite"], "https://youtube.com");
        assert!(cookies_to_delete(json, Some("youtube.com"))[0].get("partitionKey").is_none());
    }

    #[test]
    fn google_and_youtube_sign_out_together() {
        assert_eq!(same_login("youtube.com"), ["google.com", "youtube.com"]);
        assert_eq!(same_login("google.com"), ["google.com", "youtube.com"]);
        assert_eq!(same_login("example.com"), ["example.com"]);
    }

    #[test]
    fn names_the_website() {
        assert_eq!(site_of(".accounts.google.com"), "google.com");
        assert_eq!(site_of("www.YouTube.com"), "youtube.com");
        assert_eq!(site_of("example.com"), "example.com");
        assert_eq!(site_of("192.168.1.5"), "192.168.1.5");
    }

    #[test]
    fn writes_netscape_lines() {
        let cookie = Cookie::build(("SID", "abc")).domain(".youtube.com").path("/").secure(true).build();
        let host_only = Cookie::build(("PREF", "x")).domain("www.youtube.com").build();
        assert_eq!(
            netscape(&[cookie, host_only]),
            "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc\n.www.youtube.com\tTRUE\t/\tFALSE\t0\tPREF\tx\n"
        );
        assert!(is_local("cmedia.localhost") && is_local("localhost") && !is_local(".youtube.com"));
    }

    #[test]
    fn cookie_files_left_behind_are_deleted() {
        let dir = std::env::temp_dir().join(format!("craftora-cookies-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["sign-ins-0.txt", "sign-ins-12.txt", "settings.txt"] {
            std::fs::write(dir.join(name), b"made up").unwrap();
        }
        clean_cookies_in(&dir);
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left, ["settings.txt"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn splits_the_page_off_found_media() {
        let link = format!("https://cdn.example/v/index.m3u8?t=1{REFERER_MARK}https://site.example/watch?id=9#top");
        assert_eq!(split_referer(&link), ("https://cdn.example/v/index.m3u8?t=1", Some("https://site.example/watch?id=9#top")));
        assert_eq!(split_referer("https://youtu.be/x"), ("https://youtu.be/x", None));
        assert_eq!(origin_of("https://site.example/watch/1/2").as_deref(), Some("https://site.example"));
        assert_eq!(origin_of("not a page"), None);
        assert_eq!(page_headers("https://site.example/p\r\nX: y"), "Referer: https://site.example/pX: y\r\n");
    }

    #[test]
    fn origin_only_after_a_refusal() {
        let page = "https://needs-origin.example/watch/1";
        assert_eq!(origin_for(page), None);
        assert!(note_needs_origin(page) && !note_needs_origin(page));
        assert_eq!(origin_for(page).as_deref(), Some("https://needs-origin.example"));
        assert_eq!(page_headers(page), "Referer: https://needs-origin.example/watch/1\r\nOrigin: https://needs-origin.example\r\n");
        assert_eq!(origin_for("https://other.example/"), None);
        forget_needs_origin(page);
        assert_eq!(origin_for(page), None);
    }
}
