/**
 * Bridge to the Rust backend (src-tauri/src). Only meaningful inside the desktop app;
 * in a plain browser tab `inDesktopApp` is false and the UI runs its demo mode.
 */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { Caption, JobSpec, MediaSource, RenderClip, RenderSpec } from "../types";
import { shapeBox, shapePng, wholeShape } from "../project/shapes";
import { captureThumbnail } from "./thumbnail";
import { loadFont } from "./fonts";
import { fades, litRuns, needsPage, textLayout, textPng } from "./textPicture";
import { turns } from "../project/textMotion";

/** What happened to a save folder (folders.rs): renamed or moved, made again, its drive gone, or a file saved elsewhere. */
export interface FolderNews {
  kind: "moved" | "remade" | "gone" | "elsewhere";
  was: string;
  now: string | null;
}

/** Looks whether the save folders and `dirs` are still there; what changed since the last look. */
export const checkFolders = (dirs: string[]): Promise<FolderNews[]> => invoke("check_folders", { dirs });

export const inDesktopApp = "__TAURI_INTERNALS__" in window;

export interface EngineStatus {
  ytDlp: string | null;
  ffmpeg: string | null;
}

export type JobEvent =
  | {
      kind: "progress";
      id: string;
      phase: "downloading" | "offline" | "processing" | "cutting" | "smoothing" | "reversing" | "steadying" | "enhancing" | "encoding" | "recording" | "sharpening";
      percent: number | null;
      downloadedBytes: number | null;
      totalBytes: number | null;
      speedBps: number | null;
      etaSeconds: number | null;
    }
  | { kind: "done"; id: string; path: string; sizeBytes: number }
  | { kind: "failed"; id: string; message: string }
  | { kind: "cancelled"; id: string }
  | { kind: "paused"; id: string };

/**
 * An error as a sentence to show. Rust commands reject with a plain message string; a JavaScript
 * slip (TypeError…) is a bug in Craftora, and its programmer text means nothing to the user.
 */
export function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error && !["TypeError", "ReferenceError", "RangeError", "SyntaxError"].includes(err.name)) return err.message;
  console.error(err);
  return "Something went wrong inside Craftora. Try again, or restart Craftora if it keeps happening.";
}
const message = errorText;

/**
 * Why a link couldn't be read, in plain words, and what its own page can do about it: `login` when the website asks for
 * one, `page` when the video may still be found while the page plays. `look`: Craftora looks there by itself first.
 */
export function linkProblem(err: unknown): { text: string; help?: "login" | "page"; look?: boolean } {
  const raw = errorText(err);
  // Said of posts without a video, and by X of videos it hides.
  if (/\bno video (could be|formats) found|\bno video in this\b/i.test(raw))
    return { text: "No video found at this link. If its page has one, open the page, play the video, then click Fetch this video.", help: "page", look: true };
  // Douyin's words for everybody: its share page has the video (signin.rs).
  if (/unsupported url|fresh cookies/i.test(raw))
    return { text: "Craftora found no video here by itself. Open the page, play the video, then click Fetch this video.", help: "page", look: true };
  // yt-dlp's "[site] id: " before it and its advice for the command line after it are no use here.
  const text = raw.replace(/^\[[\w:.+-]+\] (\S+: )?/, "").replace(/\s*Use --cookies[\s\S]*/, "");
  // yt-dlp asks for a login as "Sign in to confirm…", "log in", "Use --cookies…".
  const login = /sign in|log ?in|cookies|private|members/i.test(raw);
  // X flags ordinary posts as sensitive too, and then gives nothing without an account.
  if (login && raw.startsWith("[twitter]")) return { text: "X hides this post until you log in. Log in once, and Craftora can fetch posts like it.", help: "login", look: true };
  return login ? { text: text && !/authentication/i.test(text) ? text : "This website wants you to log in first.", help: "login" } : { text };
}

/** Whether a link's website is one yt-dlp doesn't read, so its page is looked at right away (`findOnPage`). */
export function pageFirst(link: string): boolean {
  try {
    return /(^|\.)(threads\.(com|net)|kuaishou\.com|(ies)?douyin\.com)$/i.test(new URL(link).hostname);
  } catch {
    return false;
  }
}

/** Who posted what, from the title of a post's page on X ("Zod on X: “words https://t.co/…” / X"), named as its link is. */
export function postTitle(title: string): { title: string; uploader: string } | undefined {
  const [, who, words] = /^(?:\(\d+\+?\) )?(.+?) on X: "([\s\S]*)" \/ X\s*$/.exec(title) ?? [];
  if (!who) return undefined;
  const said = words.replace(/\s*https:\/\/t\.co\/\S+/g, "").replace(/\s+/g, " ").trim();
  return { title: said ? `${who} - ${said}` : who, uploader: who };
}

export const engineStatus = () => invoke<EngineStatus>("engine_status");

/** The user is at the link box: what reads links starts now and waits a minute for one (media.rs). */
export const warmFetch = () => void (inDesktopApp && invoke("warm_fetch").catch(() => {}));

/** Updates the bundled yt-dlp; resolves with its answer ("Updated yt-dlp to …" or "up to date"). */
export const updateYtDlp = () => invoke<string>("update_yt_dlp");


/** Opens a website or a video's page in a Craftora window, to log in and pick a video there. */
export const openSignIn = (site: string, hidden = false) => invoke<void>("open_sign_in", { site, hidden });
/** Closes the window `openSignIn(…, true)` loaded behind the scenes, if nobody opened it. */
export const closeSignInPreload = () => invoke<void>("close_sign_in_preload");
export const signOutEverywhere = () => invoke<void>("sign_out_everywhere");
/** A website Craftora keeps a login for, such as "youtube.com", and when it was last used (ms), if known. */
export interface SignedInSite {
  site: string;
  used: number | null;
  /** Surely logged in there (the big websites only, signin.rs `LOGIN_COOKIES`); the others may just have been visited. */
  loggedIn: boolean;
  /** When it forgets the user by itself (ms); null: when Craftora closes. */
  until: number | null;
}
export const signedInSites = () => invoke<SignedInSite[]>("signed_in_sites");
export const signOutOf = (site: string) => invoke<void>("sign_out_of", { site });
/** A short message shown on top of the page in the sign-in window. */
export const tellSignIn = (message: string) => invoke<void>("tell_sign_in", { message });
/** What "Fetch this video" saw in the sign-in window (`FoundPage` in src-tauri/src/signin.rs). */
export interface FoundPage {
  page: string;
  title: string;
  /** The page's own preview picture, or "". */
  image: string;
  /** Video files and embedded players the page plays, best guesses first, each carrying the page. */
  media: string[];
  /**
   * How videos were seen playing: "file", "player" (the site's own stream player) or "webrtc" (a
   * direct live connection, with nothing to fetch), each maybe followed by " in a frame from <host>".
   */
  playing?: string[];
}

/** What `link`'s page plays, looked at without showing it (signin.rs); null when it plays nothing. */
export const findOnPage = (link: string) => invoke<FoundPage | null>("find_on_page", { link });

export const onFetchPage = (handler: (found: FoundPage) => void): Promise<UnlistenFn> =>
  listen<FoundPage>("fetch-page", (e) => handler(e.payload));

/**
 * A video's picture as a small copy kept with the media: fetched once by Rust with the page it
 * belongs to (some sites refuse their pictures to other pages), so the site isn't asked again
 * each time it shows. `urls`: its pictures, best first, each tried until one loads. Falls back to
 * the first picture's address.
 */
export async function keptThumbnail(urls: string[], link: string): Promise<string> {
  const url = urls[0] ?? "";
  try {
    const bytes = await invoke<ArrayBuffer>("fetch_thumbnail", { urls, link });
    const local = URL.createObjectURL(new Blob([bytes]));
    try {
      return (await captureThumbnail(local, true)) ?? url;
    } finally {
      URL.revokeObjectURL(local);
    }
  } catch {
    return url;
  }
}

/** What VirusTotal's security vendors say about a website (`SiteReport` in virustotal.rs). */
export interface SiteReport {
  site: string;
  malicious: number;
  suspicious: number;
  /** 0 when VirusTotal has no report on the site yet. */
  total: number;
  /** The vendors that flag the site, and what they call it ("phishing", "malware"…). */
  flaggedBy: { vendor: string; verdict: string }[];
  /** What kind of site it is ("video sharing"…). */
  categories: string[];
  /** VirusTotal's community score: below 0 means people found it harmful. */
  reputation: number;
  votesSafe: number;
  votesDangerous: number;
  /** Seconds since 1970, or null if never scanned. */
  scannedAt: number | null;
  /** The full report on VirusTotal's website. */
  reportUrl: string;
}
/** Whether links can be checked ("Is this link safe?"): a VirusTotal key is there, and whether it's the user's own. */
export interface SiteChecks {
  available: boolean;
  ownKey: boolean;
}
export const siteCheckAvailable = () => invoke<SiteChecks>("site_check_available");
/** Saves the user's VirusTotal key once VirusTotal accepts it; null forgets it. */
export const setSiteCheckKey = (key: string | null) => invoke("set_site_check_key", { key });
export const checkSite = (link: string) => invoke<SiteReport>("check_site", { link });

/** Carries the page a link's servers want (`REFERER_MARK` in src-tauri/src/signin.rs). */
const PAGE_MARK = "#craftora-referer=";
/** Craftora's own media addresses (the `cmedia` scheme): cached previews, files on this PC, the relay, recordings. */
export const CRAFTORA_MEDIA = "http://cmedia.localhost/";
/** The HLS relay in src-tauri/src/media_cache.rs (Windows' address for the `cmedia` scheme). */
export const HLS_RELAY = "http://cmedia.localhost/hls";
/** Where the preview plays live recordings in progress (src-tauri/src/live.rs). */
export const RECORDINGS = "http://cmedia.localhost/rec/";
export const recordingUrl = (jobId: string) => `${RECORDINGS}${jobId}/index.m3u8`;

/** Starts recording a live link (or making an HLS preview for a link) as job `id`; resolves with the growing playlist's path. */
export const recordLive = (spec: { id: string; url: string; title: string; format?: string }) =>
  invoke<string>("record_live", { spec }).catch((err) => Promise.reject(new Error(message(err))));
/** Ends a recording and keeps it: the job finishes with the whole video as an MP4. */
export const stopRecording = (id: string) => invoke<boolean>("stop_recording", { id });
/** Where the file at `old` would be in the folder `path` is in. */
export const besideOf = (path: string, old: string) => path.replace(/[^\\/]*$/, "") + (old.split(/[\\/]/).pop() ?? "");
/** Lets the preview and exports read a file on this PC without probing it. */
export const allowLocal = (path: string) => invoke("allow_local", { path });

/**
 * Reads a link. Its preview plays the best quality the video has, or the highest up to `height`.
 * `engine`: whether Craftora's own fetch engine tries when yt-dlp can't read the link.
 * `again`: the project has this link already, so what was read a moment ago will do.
 */
export async function fetchMedia(url: string, height?: number, engine = true, again = false): Promise<MediaSource> {
  try {
    const source = await invoke<MediaSource>("fetch_media", { url, height: height ?? null, engine, again });
    // The preview plays through the disk cache, so parts already fetched scrub instantly.
    const ids: string[] = [];
    const cached = async (remote?: string) => {
      if (!remote) return remote ?? "";
      const id = await invoke<string>("cache_media", { url: remote });
      ids.push(id);
      return convertFileSrc(id, "cmedia");
    };
    // Stream playlists can't go through the byte cache. The WebView plays them itself, except
    // when their server wants the page they came from: then hls.js plays them through the relay.
    const previewUrl = !source.previewHls
      ? await cached(source.previewUrl)
      : source.previewUrl.includes(PAGE_MARK)
        ? `${HLS_RELAY}?u=${encodeURIComponent(source.previewUrl)}`
        : source.previewUrl;
    const previewAudioUrl = await cached(source.previewAudioUrl);
    // Through the cache too (sites that want their page), but not in `ids`: it isn't filled ahead like the preview.
    const hoverUrl = source.hoverUrl ? convertFileSrc(await invoke<string>("cache_media", { url: source.hoverUrl }), "cmedia") : undefined;
    // The site's picture is kept (keptThumbnail) by the editor after the video shows up: not waited for here.
    return { ...source, thumbnail: source.thumbnail || undefined, previewUrl, previewAudioUrl, hoverUrl, previewCacheIds: ids };
  } catch (err) {
    throw new Error(message(err));
  }
}

// shortcut: kept for the session though a site's stream address can expire after hours; hovering then just shows the picture.
const hovers = new Map<string, Promise<string | undefined>>();

/**
 * A light stream of a link's video for its list picture to play while hovered (as the editor's
 * media list does), read once per link: yt-dlp takes a few seconds (a stream plays through hls.js, `Thumb`).
 * Undefined for sound, pictures and live videos.
 */
export function hoverVideo(link: string): Promise<string | undefined> {
  let found = hovers.get(link);
  if (!found) {
    found = fetchMedia(link).then(
      (s) => (s.live || s.image || !s.streams.some((x) => x.kind === "video") ? undefined : s.hoverUrl || s.previewUrl || undefined),
      () => {
        hovers.delete(link); // tried again on the next hover
        return undefined;
      },
    );
    hovers.set(link, found);
  }
  return found;
}

/** Asks where to save, then writes captions (timeline seconds) as an .srt file; false when the dialog was closed. */
export async function saveSrt(lines: Caption[], name: string): Promise<boolean> {
  const path = await save({ title: "Save captions", defaultPath: `${name}.srt`, filters: [{ name: "Captions", extensions: ["srt"] }] });
  if (!path) return false;
  await invoke("save_srt", { path, lines });
  return true;
}

/** Asks for a caption file (.srt, .vtt or .lrc) and reads its timed lines; null when the dialog was closed. */
export async function openCaptionsFile(dropped?: string): Promise<{ name: string; lines: Caption[] } | null> {
  const path = dropped ?? (await open({ multiple: false, directory: false, title: "Open captions", filters: [{ name: "Captions", extensions: ["srt", "vtt", "lrc"] }] }));
  if (typeof path !== "string") return null;
  const lines = await invoke<Caption[]>("open_captions", { path });
  const name = (path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "") || "Captions";
  return { name, lines };
}

/** Fills a link's preview cache from start to end in the background ("Download first"). */
export const prefetchPreview = (id: string) => invoke("prefetch_media", { id });

/** How much of each cached preview stream is on disk, 0–100. */
export const onPreviewCache = (handler: (id: string, percent: number) => void): Promise<UnlistenFn> =>
  listen<{ id: string; percent: number }>("media-cache", (e) => handler(e.payload.id, e.payload.percent));

/** File types offered in the Open dialog; FFmpeg reads many more if dropped. */
const SOUND_EXTENSIONS = ["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus", "wma"];
const MEDIA_EXTENSIONS = ["mp4", "mkv", "webm", "mov", "avi", "m4v", "wmv", "flv", "ts", ...SOUND_EXTENSIONS];
/** A sound file by its name (what the Sound FX tab takes). */
export const isSoundFile = (path: string) => SOUND_EXTENSIONS.includes(path.split(".").pop()?.toLowerCase() ?? "");
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif", "avif", "tif", "tiff", "ico"];

/**
 * The preview plays files from disk through Craftora's own `cmedia` server, piece by piece (Tauri's
 * asset protocol read a whole file into memory for some requests, which crashed on a 4 GB video).
 */
const assetUrl = (path: string) => (path ? `${convertFileSrc("file", "cmedia")}?p=${encodeURIComponent(path)}` : "");

/** An address the WebView can play a file on this PC from, once Craftora lets the preview read it. */
export const playableFile = (path: string) => allowLocal(path).then(() => assetUrl(path));

interface QuickLocal {
  path: string;
  title: string;
  sizeMb: number;
  kind: "video" | "audio" | "image";
  ext: string;
}

function browserProbe(url: string, kind: "video" | "audio"): Promise<{ duration: number; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    const done = (val: { duration: number; width: number; height: number } | null) => {
      window.clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      resolve(val);
    };
    const timer = window.setTimeout(() => done(null), 1500);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const duration = el.duration;
      if (!Number.isFinite(duration) || duration <= 0) return done(null);
      const width = kind === "video" ? (el as HTMLVideoElement).videoWidth : 0;
      const height = kind === "video" ? (el as HTMLVideoElement).videoHeight : 0;
      done({ duration, width, height });
    };
    el.onerror = () => done(null);
    el.src = url;
  });
}

/** Reads a file on this PC with ffprobe (used when the WebView can't open the container directly). */
export async function probeLocal(path: string): Promise<MediaSource> {
  try {
    const source = await invoke<MediaSource>("open_local", { path });
    const previewUrl = assetUrl(source.previewUrl);
    return {
      ...source,
      previewUrl,
      previewAudioUrl: assetUrl(source.previewAudioUrl ?? ""),
      // A sound file has no frame to show: no picture rather than a broken one.
      thumbnail: source.thumbnail || (source.image ? previewUrl : previewUrl && source.streams.some((s) => s.kind === "video") ? `${previewUrl}#t=0.5` : ""),
    };
  } catch (err) {
    throw new Error(message(err));
  }
}

/** Opens a file on this PC immediately using the WebView's own media reader, falling back to ffprobe when needed. */
export async function openLocal(path: string): Promise<MediaSource> {
  try {
    const quick = await invoke<QuickLocal>("allow_local", { path });
    const previewUrl = assetUrl(quick.path);
    const detail = quick.ext.toUpperCase() || "Local";
    if (quick.kind === "image") {
      // Animated GIFs need ffprobe (`open_local`) for their loop length so they land in My GIFs; a TIFF becomes a PNG there.
      if (["gif", "tif", "tiff"].includes(quick.ext)) return await probeLocal(quick.path);
      return {
        url: quick.path,
        title: quick.title,
        uploader: "On this PC",
        duration: 86400,
        local: true,
        previewUrl,
        previewHasAudio: false,
        previewAudioUrl: "",
        previewHls: false,
        previewProxy: "",
        image: true,
        thumbnail: previewUrl,
        chapters: [],
        streams: [{ id: "local:image", kind: "video", label: "Image", detail, sizeMb: quick.sizeMb }],
      };
    }
    const fast = await browserProbe(previewUrl, quick.kind);
    if (fast && (quick.kind === "audio" || fast.height > 0)) {
      const streams: MediaSource["streams"] = [];
      if (fast.height > 0) {
        streams.push({ id: "local:video", kind: "video", label: `${fast.height}p`, detail, sizeMb: quick.sizeMb });
      }
      streams.push({ id: "local:audio", kind: "audio", label: "Original audio", detail, sizeMb: quick.sizeMb });
      return {
        url: quick.path,
        title: quick.title,
        uploader: "On this PC",
        duration: fast.duration,
        local: true,
        previewUrl,
        previewHasAudio: true,
        previewAudioUrl: "",
        previewHls: false,
        previewProxy: "",
        image: false,
        thumbnail: fast.height > 0 ? `${previewUrl}#t=0.5` : "",
        chapters: [],
        streams,
      };
    }
    return await probeLocal(quick.path);
  } catch (err) {
    throw new Error(message(err));
  }
}

/** `openLocal` for files being brought in: a damaged picture is refused, not added as an empty clip. Not when a project
 * opens: it would read every picture in it. */
export async function openPicked(path: string): Promise<MediaSource> {
  const source = await openLocal(path);
  if (!source.image) return source;
  const drawn = await new Promise<boolean>((done) => {
    const img = new Image();
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = source.previewUrl;
  });
  if (!drawn) await probeLocal(path);
  return source;
}

/**
 * Makes the preview copy a file needs (its `previewProxy`) and returns the source with
 * playable preview links. Can take a while for long videos; the copy is kept for next time.
 */
export async function makePreview(source: MediaSource): Promise<MediaSource> {
  try {
    const files = await invoke<{ video: string; audio: string }>("make_preview", { path: source.url });
    return { ...source, previewUrl: assetUrl(files.video), previewAudioUrl: assetUrl(files.audio), previewProxy: "" };
  } catch (err) {
    throw new Error(message(err));
  }
}

/** The address of a small copy of the video at `path`, made now if there's none; null when its short side has no more than `over` lines. */
export async function lightCopy(path: string, over: number): Promise<string | null> {
  const copy = await invoke<string | null>("light_copy", { path, over });
  return copy && assetUrl(copy);
}

/** Shows the Windows Open dialog; empty when the user cancels. `pictures`: the Image editor, pictures only. */
export async function pickMediaFiles(pictures = false): Promise<string[]> {
  const picked = await open({
    multiple: true,
    directory: false,
    title: pictures ? "Import pictures" : "Import video, audio or image files",
    filters: pictures
      ? [{ name: "Images", extensions: IMAGE_EXTENSIONS }]
      : [
          { name: "Video, audio and images", extensions: [...MEDIA_EXTENSIONS, ...IMAGE_EXTENSIONS] },
          { name: "Images", extensions: IMAGE_EXTENSIONS },
        ],
  });
  return Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
}

/** Shows the Windows Open dialog for GIF files; empty when the user cancels. */
export async function pickGifFiles(): Promise<string[]> {
  const picked = await open({
    multiple: true,
    directory: false,
    title: "Import GIFs",
    filters: [{ name: "GIFs", extensions: ["gif"] }],
  });
  return Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
}

const FONT_EXTENSIONS = ["ttf", "otf"];
export const isFontFile = (path: string) => FONT_EXTENSIONS.includes(path.split(".").pop()?.toLowerCase() ?? "");
export const isImageFile = (path: string) => IMAGE_EXTENSIONS.includes(path.split(".").pop()?.toLowerCase() ?? "");

export async function pickFonts(): Promise<string[]> {
  const picked = await open({ multiple: true, directory: false, title: "Add fonts", filters: [{ name: "Fonts", extensions: FONT_EXTENSIONS }] });
  return Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
}

export async function pickLuts(): Promise<string[]> {
  const picked = await open({ multiple: true, directory: false, title: "Add LUTs", filters: [{ name: "LUTs", extensions: ["cube"] }] });
  return Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
}

export async function pickSoundFiles(): Promise<string[]> {
  const picked = await open({ multiple: true, directory: false, title: "Import sounds", filters: [{ name: "Sounds", extensions: SOUND_EXTENSIONS }] });
  return Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
}

/** Asks for a picture file (a video's new list picture); null when the user cancels. */
export async function pickPicture(): Promise<string | null> {
  const picked = await open({ multiple: false, directory: false, title: "Choose a picture", filters: [{ name: "Images", extensions: IMAGE_EXTENSIONS }] });
  return typeof picked === "string" ? picked : null;
}

export async function pickMediaFile(): Promise<string | null> {
  const picked = await open({
    multiple: false,
    directory: false,
    title: "Find the file",
    filters: [{ name: "Video, audio and images", extensions: [...MEDIA_EXTENSIONS, ...IMAGE_EXTENSIONS] }],
  });
  return typeof picked === "string" ? picked : null;
}

/** A packed project (pack.rs): one `.craftora` file with the project and every file of this PC it uses. */
const PACKS = [{ name: "Craftora project", extensions: ["craftora"] }];

/** Asks where to save a packed project; null when the user cancels. */
export async function pickPackPlace(name: string): Promise<string | null> {
  return (await save({ title: "Pack this project", defaultPath: `${name}.craftora`, filters: PACKS })) ?? null;
}

/** Asks for a packed project to open; null when the user cancels. */
export async function pickPack(): Promise<string | null> {
  const picked = await open({ multiple: false, directory: false, title: "Open a packed project", filters: PACKS });
  return typeof picked === "string" ? picked : null;
}

/** `sounds`: sounds dragged in from a browser, already saved (they go to Sound FX). */
export type DropState = "over" | "left" | { dropped: string[] } | { sounds: string[] };

/** Shows the folder picker; null when the user cancels. */
export async function pickFolder(title: string): Promise<string | null> {
  const picked = await open({ multiple: false, directory: true, title });
  return typeof picked === "string" ? picked : null;
}

type DropEvent =
  | { kind: "enter" | "over" | "leave" }
  | { kind: "drop"; paths: string[] }
  | { kind: "sound"; paths: string[] }
  | { kind: "error"; message: string };

/** Files dragged onto the window. */
export const onFileDrop = (
  handler: (state: DropState) => void,
  onError?: (message: string) => void,
): Promise<UnlistenFn> =>
  listen<DropEvent>("craftora-drop", (event) => {
    const payload = event.payload;
    if (payload.kind === "enter" || payload.kind === "over") handler("over");
    else if (payload.kind === "leave") handler("left");
    else if (payload.kind === "drop") handler({ dropped: payload.paths });
    else if (payload.kind === "sound") handler({ sounds: payload.paths });
    else if (payload.kind === "error") {
      handler("left");
      onError?.(payload.message);
    }
  });

/** Downloads a GIF (or Giphy page/media link) into the app's gifs folder and returns its saved path. */
export async function saveGifFrom(source: string): Promise<string> {
  if (!inDesktopApp) throw new Error("Downloading GIFs needs the desktop app.");
  try {
    return await invoke<string>("save_gif_from", { source });
  } catch (err) {
    throw new Error(message(err));
  }
}

/** Sound FX: downloads a direct link to a sound file into the app's sounds folder and returns its saved path. */
export async function saveSoundFrom(source: string): Promise<string> {
  if (!inDesktopApp) throw new Error("Downloading sounds needs the desktop app.");
  try {
    return await invoke<string>("save_sound_from", { source });
  } catch (err) {
    throw new Error(message(err));
  }
}

export async function startJob(spec: JobSpec): Promise<void> {
  try {
    await invoke("start_job", { spec });
  } catch (err) {
    throw new Error(message(err));
  }
}

/** Renders a whole timeline in one FFmpeg pass. */
export async function startRender(spec: RenderSpec): Promise<void> {
  try {
    await invoke("start_render", { spec: await drawnByPage(spec) });
  } catch (err) {
    throw new Error(message(err));
  }
}

/** The timeline's picture at `at` seconds, drawn as the export draws it, saved as a PNG in the export folder; its path. */
export async function snapshot(spec: RenderSpec, at: number, title: string): Promise<string> {
  try {
    return await invoke<string>("snapshot", { spec: await drawnByPage(spec), at, title });
  } catch (err) {
    throw new Error(message(err));
  }
}

/** `spec` with what the page draws for it: shapes, and keyframed text. */
async function drawnByPage(spec: RenderSpec): Promise<RenderSpec> {
  // A text's library font must be on this PC: the export draws with its file (fonts.rs), an image's text with the page's.
  await Promise.all(spec.clips.map((c) => loadFont(c.font))).catch(() => {
    throw new Error("Couldn't download a font this video's text uses. Check the internet connection, then export again.");
  });
  // Shapes are drawn here, at the export's size, with the preview's own drawing (shapes.ts), so both look the same; so is
  // an image's text (textPicture.ts), laid over it like a shape.
  // Keyframed (or turned) text and shapes in a video: drawn once centred at their largest size, upright, then
  // moved, sized, turned and faded by project.rs (`pose`), which needs the drawn box's size. A text keeps its own
  // animation (`motion`), which `pose` adds; each typewriter step is drawn the same way, with its own box.
  const video = spec.output !== "image";
  // What FFmpeg draws, but not quite as the preview: a see-through text (it fades the letters and their edge apart, so an
  // outline showed through), a picked font's words beside another script's, and a box round a text that grows or shrinks.
  const seeThrough = (c: RenderClip) => (c.opacity ?? 1) < 1;
  const growingBox = (c: RenderClip) => c.edge === "box" && Boolean(c.motion?.scale || c.motion?.loop?.scale);
  const alone = (c: RenderClip) => needsPage(c.text ?? "");
  const offHere = (c: RenderClip) => c.role === "text" && !alone(c) && (seeThrough(c) || growingBox(c) || needsPage(c.text ?? "", c.font));
  // shortcut: drawn here only when the video has few of them, as each is an input more for the export: a long video's
  // captions stay FFmpeg's. Mix them in there as one if many are met.
  const few = spec.clips.filter(offHere).length <= 60;
  // One that fades is see-through while it does; counted by themselves, so many of them don't take the others' place.
  // shortcut: a few titles only, 10 seconds of them in all: a second of drawn text takes the export about a quarter of a
  // second more (40 one-second ones: 17 s, not 7). Mix them in as one in FFmpeg to have them all.
  const fading = (c: RenderClip) => c.role === "text" && !alone(c) && fades(c);
  const faders = spec.clips.filter(fading);
  const fewFading = faders.length <= 10 && faders.reduce((sum, c) => sum + c.out - c.in, 0) <= 10;
  /** A text drawn here: with letters FFmpeg's fonts lack, or that takes more than one of them, or one of a few `offHere` or
   * `fading`. */
  const paged = (c: RenderClip) => c.role === "text" && (alone(c) || (few && offHere(c)) || (fewFading && fading(c)));
  // An animation places a video, picture or shape by itself too; a text only when it turns or is `paged`.
  const posed = (c: RenderClip) => video && (turns(c.motion) || (c.motion && paged(c)) || (c.role === "shape" && Boolean(c.motion)) || Boolean(c.keys && (["x", "y", "size", "angle", "opacity"] as const).some((p) => c.keys![p]?.length)) || Math.abs(c.angle ?? 0) > 0.01);
  // `box`: the box the preview places (a text's line box, taller than its letters; a shape's, which its drawing may not fill).
  const referenced = (c: RenderClip, picture: string | undefined, box?: [number, number]) =>
    picture && box ? { ...c, role: "shape" as const, size: 1, rotate: 0, picture, reference: box } : { ...c, picture };
  const textBox = (c: RenderClip): [number, number] | undefined => {
    const { width, height } = textLayout({ ...c, x: 0.5, y: 0.5 }, spec.width, spec.height);
    return width > 0 && height > 0 ? [width, height] : undefined;
  };
  const rise = (c: RenderClip) => {
    const { baseline, size } = textLayout({ ...c, x: 0.5, y: 0.5 }, spec.width, spec.height);
    return baseline / size;
  };
  const drawCentred = (c: Parameters<typeof textPng>[0]) => textPng({ ...c, x: 0.5, y: 0.5, rotate: 0 }, spec.width, spec.height);
  const blank = () => Object.assign(document.createElement("canvas"), { width: spec.width, height: spec.height }).toDataURL("image/png");
  const posedText = async (c: RenderClip) => {
    const whole = referenced(c, drawCentred(c), textBox(c));
    const box = whole.reference;
    // A lit caption: a picture for each word's turn, and one for before the first. The last word's stays till the end.
    // shortcut: over 64 words (project.rs takes no more steps) it shows unlit; group words into steps if that's ever met.
    const lit = c.motion?.lit;
    if (box && lit?.words.length && lit.words.length <= 64) {
      const at = (word?: (typeof lit.words)[number]) => drawCentred(word ? { ...c, word: { ...lit, ...word } } : c);
      return {
        ...whole,
        picture: at(lit.words[lit.words.length - 1]),
        motion: { ...c.motion, typing: lit.words.map((w) => ({ text: c.text, until: w.from })) },
        steps: lit.words.map((_, i) => ({ picture: at(lit.words[i - 1]), reference: box })),
      };
    }
    if (!box || !c.motion?.typing?.length) return whole;
    return { ...whole, steps: c.motion.typing.map((s) => ({ picture: s.text ? drawCentred({ ...c, text: s.text }) : blank(), reference: (s.text && textBox({ ...c, text: s.text })) || box })) };
  };
  // Drawn as large as it fits the picture whole; its size keys make up for the rest.
  const posedShape = async (c: RenderClip, shape: NonNullable<RenderClip["shape"]>) => {
    const whole = wholeShape({ ...shape, x: 0.5, y: 0.5, rotate: 0 }, spec.width, spec.height);
    const { width, height } = shapeBox(whole, spec.width, spec.height);
    const grow = (shape.size ?? 1) / (whole.size ?? 1);
    const size = grow > 1 ? (c.keys?.size ?? [[0, 1]]).map(([t, v]): [number, number] => [t, v * grow]) : c.keys?.size;
    return referenced({ ...c, keys: { ...c.keys, size } }, await shapePng(whole, spec.width, spec.height), [width, height]);
  };
  const clips = await Promise.all(
    spec.clips.map(async (c) =>
      c.role === "shape" && c.shape
        ? posed(c)
          ? posedShape(c, c.shape)
          : { ...c, picture: await shapePng(c.shape, spec.width, spec.height) }
        : c.role === "text" && posed(c)
          ? posedText(c)
          : c.role === "text" && (!video || paged(c))
            ? { ...c, role: "shape" as const, size: 1, rotate: 0, motion: undefined, picture: textPng(c, spec.width, spec.height) }
            : c.role === "text" && c.motion?.lit
              ? { ...c, lit: litRuns(c, c.motion.lit, c.out - c.in, spec.width, spec.height) }
              : c.role === "text"
                ? { ...c, rise: rise(c) }
                : c,
    ),
  );
  if (clips.some((c) => c.role === "shape" && (!c.picture || c.steps?.some((s) => !s.picture)))) throw new Error("A shape or text couldn't be drawn for the export.");
  return { ...spec, clips };
}

/** Saves the Image editor's picture (drawn by lib/compose.ts) into `dir` (the usual export folder when absent) as job
 *  `id`; `done` arrives as a job event. */
export async function saveImage(id: string, fileName: string, picture: Blob, dir?: string): Promise<void> {
  try {
    const head = new TextEncoder().encode(JSON.stringify({ id, name: fileName, ext: fileName.split(".").pop() ?? "png", dir }));
    const file = new Uint8Array(await picture.arrayBuffer());
    // A little-endian length, the JSON, then the file (store.rs `save_image`).
    const body = new Uint8Array(4 + head.length + file.length);
    new DataView(body.buffer).setUint32(0, head.length, true);
    body.set(head, 4);
    body.set(file, 4 + head.length);
    await invoke("save_image", body);
  } catch (err) {
    throw new Error(message(err));
  }
}

/** `saveImage` and its outcome: the saved file's path, or why it couldn't be saved (Many pictures). */
export async function saveImageNow(fileName: string, picture: Blob, dir?: string): Promise<string> {
  const id = crypto.randomUUID();
  let settle: { done: (path: string) => void; failed: (err: Error) => void } | undefined;
  const outcome = new Promise<string>((done, failed) => (settle = { done, failed: (err) => failed(err) }));
  const stop = await onJobEvent((e) => {
    if (e.id !== id) return;
    if (e.kind === "done") settle?.done(e.path);
    if (e.kind === "failed") settle?.failed(new Error(e.message));
  });
  try {
    await saveImage(id, fileName, picture, dir);
    return await outcome;
  } finally {
    stop();
  }
}

/** Many pictures: a folder of its own in the save folder (made if it isn't there); its path. */
export const makeSaveSubfolder = (name: string) => invoke<string>("make_save_subfolder", { name });

export const cancelJob = (id: string) => invoke<boolean>("cancel_job", { id });

/** What the export's encoder makes of each sample (project.rs `measure_video`): bytes a second once settled, and the
 *  extra bytes a file's first frames cost; null: unreadable. */
export interface Measured {
  rate: number;
  start: number;
}
/** Measures `samples` as the export would encode them. */
export async function measureVideo(args: {
  samples: { src: string; at: number; image: boolean; fill: boolean }[];
  width: number;
  height: number;
  fps: number;
  quality: "fast" | "best";
  hdr: boolean;
}): Promise<(Measured | null)[]> {
  try {
    return await invoke<(Measured | null)[]>("measure_video", args);
  } catch (err) {
    throw new Error(message(err));
  }
}

/** Downloads a whole link into the Downloads folder (with `forExport` Craftora's own, or `folder` where the export goes); progress arrives as job events. */
export async function downloadMedia(spec: { id: string; url: string; format: string; title: string; audioOnly: boolean; forExport?: boolean; folder?: string; dir?: string }): Promise<void> {
  try {
    await invoke("download_media", { spec });
  } catch (err) {
    throw new Error(message(err));
  }
}

/** What encodes "Fast" exports on this PC, e.g. "your NVIDIA graphics card". */
export const exportEncoder = () => invoke<string>("export_encoder");

/** Pauses a "download for editing", keeping what it saved; starting it again continues it. */
export const pauseJob = (id: string) => invoke<boolean>("pause_job", { id });
/** Throws away what a paused download saved. */
export const discardDownload = (id: string) => invoke<void>("discard_download", { id });

export interface DownloadedFile {
  name: string;
  path: string;
  sizeBytes: number;
  /** Milliseconds since 1970. */
  modifiedMs: number;
}
/** The Downloads folder and the finished downloads in it, newest first. */
export const listDownloads = () => invoke<{ folder: string; files: DownloadedFile[] }>("list_downloads");

/** Adds a step the editor saw to that report. */
export const noteDiagnostic = (text: string) => void invoke("note_diagnostic", { text }).catch(() => {});

export const onJobEvent = (handler: (event: JobEvent) => void): Promise<UnlistenFn> =>
  listen<JobEvent>("job-event", (e) => handler(e.payload));

/** A download the window hands to the tray when it closes (background.rs): one of `media` (downloadMedia) or `job` (startJob). */
export interface HandedDownload {
  id: string;
  title: string;
  status: "running" | "waiting" | "paused";
  media?: Parameters<typeof downloadMedia>[0];
  job?: JobSpec;
}
/** Before the window closes with downloads going: they carry on from the tray. */
export const handOver = (downloads: HandedDownload[]) => invoke<void>("hand_over", { downloads });
/** At start: how downloads handed to the tray ended meanwhile (as job events), and the page a notification asked for. */
export const takeBackground = () => invoke<{ events: JobEvent[]; openOn?: string | null }>("take_background");
/** Quits Craftora (the tray's Quit Craftora, after asking). */
export const quitApp = () => invoke<void>("quit_app");

export const revealFile = (path: string) => revealItemInDir(path);
export const openFile = (path: string) => invoke<void>("open_file", { path });
/** Settings > About: the folder with the projects, settings and lists. */
export const openDataFolder = () => invoke<void>("open_data_folder");
/** Settings > About: what fetching and playing did lately, web addresses hidden (diag.rs). */
export const problemReport = () => invoke<string>("diagnostics");
/** Renames a finished download in the Downloads folder; resolves its new path. */
export const renameDownload = (path: string, name: string) => invoke<string>("rename_download", { path, name });
/** The proxy Craftora's connections use now, and the one its window started with (null: direct). */
export interface ProxyState {
  proxy: string | null;
  window: string | null;
}
export const getProxy = () => invoke<ProxyState>("get_proxy");
/** Start with Windows (Settings → General): `blocked` = switched off in Windows' own settings, only switchable on there. */
export interface Startup {
  on: boolean;
  blocked: boolean;
}
/** Whether Craftora starts with Windows (in the tray), after switching it on or off when `on` is given. */
export const startWithWindows = (on?: boolean) => invoke<Startup>("start_with_windows", { on: on ?? null });
/** Settings → Privacy → Cache, in bytes: preview copies and link previews, and what websites keep. */
export interface CacheSize {
  previews: number;
  websites: number;
}
export const cacheSize = () => invoke<CacheSize>("cache_size");
/** Clears the cache (what's open keeps its previews); answers what's left. */
export const clearCache = () => invoke<CacheSize>("clear_cache");
/** Whether ads and trackers are blocked in Craftora's windows (Settings → Privacy). */
export const getAdBlock = () => invoke<boolean>("get_ad_block");
export const setAdBlock = (on: boolean) => invoke<void>("set_ad_block", { on });
/** Shows the interface at `size` percent of the standard look (Settings keeps the choice). */
export const setInterfaceSize = (size: number) => invoke<void>("set_interface_size", { size });
/** The interface sizes whose smallest window fits the screen Craftora is on. */
export const interfaceSizes = () => invoke<number[]>("interface_sizes");
/** Saves and uses a proxy ("http://host:port"), or none with null; rejects addresses that won't work. */
export const setProxy = (proxy: string | null) => invoke<ProxyState>("set_proxy", { proxy });
/** The internet address websites see now (asks Cloudflare). */
export const checkAddress = () => invoke<string>("check_address");
/** Moves an exported file to the Recycle Bin. */
export const deleteFile = (path: string) => invoke<void>("delete_file", { path });
/** Of `paths`, the files deleted outside Craftora (not ones on an unplugged drive). */
export const deletedFiles = (paths: string[]) => invoke<string[]>("deleted_files", { paths });
export const localThumbnail = (path: string, image = false) => invoke<string>("local_thumbnail", { path, image });

const fileThumbnails = new Map<string, Promise<string | undefined>>();
let thumbnailTurn: Promise<unknown> = Promise.resolve();
/**
 * A small picture (JPEG data URL) of a file on this PC that isn't open in the editor (Downloads,
 * Media library): made once per file, one file at a time, undefined when it can't be.
 */
export function fileThumbnail(path: string, image = false): Promise<string | undefined> {
  let made = fileThumbnails.get(path);
  if (!made) {
    made = thumbnailTurn.then(() => allowLocal(path).then(() => localThumbnail(path, image))).catch(() => undefined);
    thumbnailTurn = made;
    fileThumbnails.set(path, made);
  }
  return made;
}
export const audioPeaks = (path: string) => invoke<number[]>("audio_peaks", { path });
/** A fetched link's sound wave, from `MediaSource.peaksUrl`. */
export const linkPeaks = (url: string) => invoke<number[]>("link_peaks", { url });
/** A fetched video's captions (`MediaSource.captions.url`) as timed lines. */
export const loadCaptions = (url: string, link: string) => invoke<Caption[]>("load_captions", { url, link });
/** Captions made from what's said (whisper.cpp, on this PC); `source` is a file path or a link. `model` is a
 *  `SpeechModelId` (none: the recommended one), `language` a code like "en" or "km" (none: whisper finds it). `song`:
 *  the music is taken out first, so the singing is heard. */
export const makeCaptions = (id: string, source: string, local: boolean, gpu: boolean, model?: SpeechModelId, language?: string, song?: boolean) =>
  invoke<Caption[]>("make_captions", { id, source, local, gpu, model, language, song });
/** Stops `makeCaptions` (or `downloadSpeechModel`) for `id` (it then fails with "Cancelled"). */
export const cancelCaptions = (id: string) => invoke<void>("cancel_captions", { id });
/** Smallest first: Base 148 MB, Small 190 MB, Medium 539 MB, Large v3 Turbo 574 MB. */
export type SpeechModelId = "base" | "small" | "medium" | "turbo";
export interface SpeechModels {
  models: { id: SpeechModelId; bytes: number; installed: boolean }[];
  /** From the graphics: a card of its own (and `gpu`) Turbo, built-in graphics Small, none Base. */
  recommended: SpeechModelId;
}
export const speechModels = (gpu: boolean) => invoke<SpeechModels>("speech_models", { gpu });
/** Downloads a model ahead of making captions: progress is `onSpeechProgress` "model" for `id`. */
export const downloadSpeechModel = (id: string, model: SpeechModelId) => invoke<void>("download_speech_model", { id, model });
export const deleteSpeechModel = (model: SpeechModelId) => invoke<void>("delete_speech_model", { model });
export interface SpeechProgress {
  id: string;
  /** "model": downloading the speech model (first time only); "sound": getting a link's sound. */
  /** "sounds": listening again for laughs and sighs (after Turbo or Base). "voice": taking a song's music out. */
  stage: "model" | "sound" | "voice" | "listening" | "sounds";
  percent: number;
}
/** Captions for each finished piece of the sound (about 5 minutes), before the whole video is done. */
export const onSpeechLines = (handler: (id: string, lines: Caption[]) => void): Promise<UnlistenFn> =>
  listen<{ id: string; lines: Caption[] }>("speech-lines", (e) => handler(e.payload.id, e.payload.lines));
export const onSpeechProgress = (handler: (progress: SpeechProgress) => void): Promise<UnlistenFn> =>
  listen<SpeechProgress>("speech-progress", (e) => handler(e.payload));
export const detectSilences = (path: string, start: number, end: number) => invoke<[number, number][]>("detect_silences", { path, start, end });
/** The beats of a file's sound between `start` and `end` (its own seconds), and which of the first four starts a bar. */
export const findBeats = (path: string, start: number, end: number) => invoke<{ times: number[]; first: number }>("find_beats", { path, start, end });
/** A LUT added to Filters > LUTs (lut.rs). */
export interface Lut {
  id: string;
  name: string;
}
export const listLuts = () => invoke<Lut[]>("list_luts");
export const addLut = (path: string) => invoke<Lut>("add_lut", { path });
export const removeLut = (id: string) => invoke<void>("remove_lut", { id });
/** Its table as 32-bit numbers: the steps a side, then red, green and blue for each, red changing fastest. */
export const lutTable = (id: string) => invoke<ArrayBuffer>("lut_table", { id });
/** Every picture of a part of an opened video, small and grey (frames.rs says how they're packed): at most 10 s a call. */
export const greyFrames = (path: string, start: number, end: number) => invoke<ArrayBuffer>("grey_frames", { path, start, end });
/** Small pictures of a video, 4 a second, and its cuts: at most 30 s a call. */
export const smallFrames = (path: string, start: number, end: number) => invoke<ArrayBuffer>("small_frames", { path, start, end });
export const saveSnapshot = (bytes: number[], title: string) => invoke<string>("save_snapshot", { bytes, title });
/** Saves a voice-over take (the recorder's WebM, sent as raw bytes) as an .m4a in the export folder; its path. */
export const saveVoice = (take: Uint8Array) => invoke<string>("save_voice", take);

// Who wants the window full screen: the whole app (F11) and the preview each ask on their own, so the preview leaving
// full screen doesn't take the app out of it.
const fullscreenFor = new Set<"app" | "preview">();

/** Makes the app window fill the screen (desktop app only) while the app or the preview asks for it. Windows' own full
 * screen: no title bar or taskbar, and the window's size and place come back after. */
export async function setWindowFullscreen(on: boolean, by: "app" | "preview"): Promise<void> {
  if (on) fullscreenFor.add(by);
  else fullscreenFor.delete(by);
  if (!inDesktopApp) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setFullscreen(fullscreenFor.size > 0);
}
