import type { LookStep } from "./project/effects";
import type { Clip } from "./project/model";
import type { TextMotion } from "./project/textMotion";
export type OutputKind = "video" | "audio";
export type VideoContainer = "mp4" | "mkv" | "gif";
export type AudioContainer = "mp3" | "wav" | "flac";
export type ImageContainer = "png" | "jpg" | "webp" | "bmp" | "tiff" | "gif";
export type CutMode = "fast" | "precise";

/** One downloadable stream that yt-dlp reported for a source. */
export interface StreamOption {
  /** yt-dlp format selector (or `local:video` / `local:audio` for files on this PC). */
  id: string;
  kind: OutputKind;
  label: string;
  detail: string;
  sizeMb: number;
}

/** A fetched link or an opened file: what can be previewed and placed on the timeline. */
export interface MediaSource {
  /** The link, or the absolute path for files on this PC. */
  url: string;
  /**
   * A file on this PC downloaded from a link (or recorded from one): that link. Where it came from, kept apart from where
   * it is (`url`), so the website's captions still work (model.ts `withOrigin`).
   */
  link?: string;
  title: string;
  uploader: string;
  /** Length in seconds. */
  duration: number;
  /** A file on this PC; handled by FFmpeg alone, no network. */
  local?: boolean;
  /** A directly playable file used for the in-app preview; empty when there is none. */
  previewUrl: string;
  /** False when the preview is a silent video-only stream. Absent means it has sound. */
  previewHasAudio?: boolean;
  /** Separate sound stream to play in sync with a video-only preview (common on YouTube). */
  previewAudioUrl?: string;
  /** `previewUrl` is a stream playlist (HLS): played by the WebView itself or, through the relay, by hls.js. */
  previewHls?: boolean;
  /**
   * Files on this PC the preview player can't open as they are (AC-3 sound, AVI, HEVC…):
   * which preview copy is still being made. Absent once the preview is ready.
   */
  previewProxy?: "audio" | "video" | "";
  /** A still picture (PNG, JPEG…): no sound, shown for as long as its clip lasts. */
  image?: boolean;
  /** Animated GIF: its loop length in seconds; repeats from its first frame for as long as its clip lasts. */
  animated?: number;
  /** Files on this PC: an HDR video (PQ or HLG), which the export can keep HDR. */
  hdr?: boolean;
  /** A small picture: the site's picture for a link, or a JPEG data URL of a file's first frame. */
  thumbnail?: string;
  /** Links: the site's other pictures for the video, best first, tried when `thumbnail` won't load. */
  thumbnails?: string[];
  /** A streamed link's `thumbnail` is a frame of the video (its site's picture can be the site's logo). */
  thumbnailFrame?: boolean;
  /** Links: the preview streams' ids in the disk cache (src-tauri/src/media_cache.rs). */
  previewCacheIds?: string[];
  /** ~240 loudness bars (0–100) across the audio, for the radio wave under the video and on clips. */
  peaks?: number[];
  /** Bars per second in `peaks`: 10 for waves read the current way (older ones are redone). */
  peaksRate?: number;
  /** Links: a light stream of the sound to draw the wave from (`linkPeaks`). */
  peaksUrl?: string;
  /** Links: a lighter video (up to 480p) the list picture plays while hovered, through the cache. */
  hoverUrl?: string;
  /** Chapters from yt-dlp (e.g. YouTube chapters), in media seconds. */
  chapters?: { title: string; start: number; end: number }[];
  /** Links: the captions that come with the video, read with `loadCaptions`. */
  captions?: { url: string; label: string };
  /** Links: every caption track the website has in English or Khmer, for "Captions from the website". */
  captionTracks?: SiteCaption[];
  streams: StreamOption[];
  /** Live now: no length yet. Recorded while it plays (src-tauri/src/live.rs); `duration` grows. */
  live?: boolean;
  /** Download the whole video before exporting (its site's bot check blocks FFmpeg); it still previews. */
  downloadFirst?: boolean;
}

/** One of the website's caption tracks ("Captions from the website"); `language` names its tab ("Khmer"). */
export interface SiteCaption {
  url: string;
  label: string;
  language?: string;
}

/** The output frame for timeline renders. */
export interface Frame {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface ExportSettings {
  output: OutputKind;
  /** Image projects: the picture's file type (PNG when absent); a PNG see-through where no layer covers it; JPG quality
   * 1–100; the size, times the image's (1 when absent). */
  imageContainer?: ImageContainer;
  transparent?: boolean;
  imageQuality?: number;
  imageScale?: number;
  /** Image projects: shrink to this width in px instead (an export preset's site size); never makes the picture bigger. */
  imageWidth?: number;
  /** Image projects: Enhance colours (the quick colour fix on the whole picture) and AI sharpen (upscale.rs). */
  imageEnhance?: boolean;
  imageAi?: boolean;
  videoContainer: VideoContainer;
  /** GIF exports: width in pixels (480, 720 or 1080; 720 when absent) and frame rate (10, 15 or 24; 15 when absent). */
  gifWidth?: number;
  gifFps?: number;
  audioContainer: AudioContainer;
  /** Only used for a single untouched clip; everything else is re-encoded. */
  cutMode: CutMode;
  frameId: string;
  /** Timeline renders: "fast" uses the graphics card when there is one; "best" is slower and smaller. */
  quality: RenderQuality;
  /** Timeline renders with an HDR video, MP4 or MKV: keep it HDR (10-bit HEVC) instead of normal colours. */
  hdr?: boolean;
  /** Timeline renders: AI enhance for every video and photo that hasn't its own, made while exporting. */
  enhance?: { size: 1 | 2; level: 1 | 2 | 3 };
  /** The file name the user typed, without extension; empty or absent for the automatic one. */
  name?: string;
}

export type RenderQuality = "fast" | "best";

export type JobStatus = "waiting" | "downloading" | "encoding" | "paused" | "finished" | "failed";

/** A single untouched cut (mirrors `JobSpec` in src-tauri/src/jobs.rs). */
export interface JobSpec {
  id: string;
  /** The folder picked for this export in the Export window; the usual save folder when absent. */
  dir?: string;
  url: string;
  /** yt-dlp format selector. */
  format: string;
  output: OutputKind;
  container: VideoContainer | AudioContainer;
  start: number;
  end: number;
  duration: number;
  cutMode: CutMode;
  fileName: string;
  /** url is a file opened from this PC. */
  local: boolean;
}

/** A whole timeline (mirrors `RenderSpec` in src-tauri/src/project.rs). */
export interface RenderSpec {
  id: string;
  /** The folder picked for this export in the Export window; the usual save folder when absent. */
  dir?: string;
  /** Video files: the cover picture (a JPEG data URL), built in as the file's cover. */
  cover?: string;
  /** `steady`: Stabilize's level; the export uses the file's steadied copy (local.rs `steadied`). `enhance`: AI enhance's
   * size and level; it uses the enhanced copy (enhance.rs). */
  media: { id: string; local: boolean; image: boolean; animated?: number; src: string; format: string; steady?: number; enhance?: [number, number] }[];
  clips: RenderClip[];
  width: number;
  height: number;
  fps: number;
  output: OutputKind | "image";
  container: VideoContainer | AudioContainer | ImageContainer;
  fileName: string;
  quality: RenderQuality;
  /** Images: the colour under every layer (#rrggbb); black when absent. A PNG's see-through background; JPG quality. */
  background?: string;
  transparent?: boolean;
  imageQuality?: number;
  gifWidth?: number;
  gifFps?: number;
  /** Keep HDR videos HDR: 10-bit PQ HEVC (project.rs `hdr_out`). */
  hdr?: boolean;
}

export type TransitionKind =
  | "crossfade"
  | "dip"
  | "flash"
  | "fade-white"
  | "dissolve"
  | "blur"
  | "squeeze"
  | "slide"
  | "slide-right"
  | "slide-up"
  | "slide-down"
  | "cover-left"
  | "cover-right"
  | "reveal-left"
  | "reveal-right"
  | "zoom"
  | "zoom-in-blur"
  | "wipe"
  | "wipe-left"
  | "wipe-up"
  | "wipe-down"
  | "wipe-diag"
  | "smooth-left"
  | "smooth-right"
  | "circle"
  | "circle-close"
  | "radial"
  | "wind"
  | "spin";

export interface RenderClip {
  /** Image editor text in a box: its width as a share of the image's (model.ts `Clip.wrap`). */
  wrap?: number;
  /** Image editor text's paragraph (model.ts `Clip.align`, `Clip.leading`). */
  align?: "left" | "right";
  leading?: number;
  /** "effect": a filter or effect block, which changes the pictures under it while it lasts. "shape": a drawn shape. */
  role: "video" | "audio" | "text" | "effect" | "shape";
  /** Drawing order for pictures and text: higher is on top. */
  layer: number;
  mediaId?: string;
  start: number;
  in: number;
  out: number;
  speed: number;
  volume: number;
  mirror: boolean;
  reverse: boolean;
  /** Pictures: degrees turned clockwise (0, 90, 180 or 270). */
  rotate: number;
  /** Slowed down with in-between frames made (FFmpeg motion interpolation). */
  smooth: boolean;
  /** Filter blocks: the colour steps, in order (effects.ts `LookStep`); empty otherwise. */
  look: LookStep[];
  /** Remove a colour, before the colour steps: effects.ts `keyLine` ([r, g, b, edge, width]); none keeps every colour. */
  key?: [number, number, number, number, number];
  /** Effect blocks: effects.ts `PICTURE_EFFECTS` id; empty otherwise. */
  effect: string;
  /** Strength as a multiple of how it was made (0–2) and Speed (0.5–3×): effects.ts `effectStrength`, `effectSpeed`. */
  effectStrength: number;
  effectSpeed: number;
  /** Cover the frame instead of fitting inside it. */
  fill: boolean;
  /** Video/picture: stretched box height / width in frame pixels; the picture's own shape when absent. */
  aspect?: number;
  fadeIn: number;
  fadeOut: number;
  soundFadeIn: number;
  soundFadeOut: number;
  /** Voice changer: lib/voiceFx.ts `VoiceId` ("" for the clip's own voice) and extra semitones. */
  voice: string;
  pitch: number;
  /** Reduce noise (project.rs `denoise_filter`). */
  denoise: boolean;
  /** Speed curve: model.ts `Clip.curve` points ([share of the clip, speed]); a steady `speed` when empty. */
  curve: [number, number][];
  /** Lower while someone talks: model.ts `duckKeys` points ([seconds into the clip, gain]); none when off. */
  duck: [number, number][];
  /** Fractions cut off each side: left, top, right, bottom. */
  crop: [number, number, number, number];
  /** Seconds this clip overlaps the clip before it on its track (0 = straight cut), and how. */
  transitionIn: number;
  transitionInKind: TransitionKind;
  /** The same for the clip after it, which overlaps this clip's end. */
  transitionOut: number;
  transitionOutKind: TransitionKind;
  /** How loud the sound stays in the middle of each transition, 0–1 (model.ts `transitionGain`). */
  transitionInVolume: number;
  transitionOutVolume: number;
  /** Video: scale where 1 fills the frame as far as the shape allows. Text: height / frame height. */
  size: number;
  x: number;
  y: number;
  text: string;
  color: string;
  /** model.ts `TextFont`; Segoe UI when absent. */
  font?: string;
  /** "outline" or "box"; a soft shadow when absent. */
  edge?: string;
  /** Text style presets (model.ts `Clip`): the edge's colour and strength. */
  edgeColor?: string;
  edgeSize?: number;
  /** Image editor text only (textPicture.ts draws it; project.rs never sees these): model.ts `Clip`. */
  edgeBlur?: number;
  glow?: number;
  glowColor?: string;
  spacing?: number;
  bend?: number;
  /** Pictures and text: an Image editor layer's opacity (shapes draw theirs into `picture`). */
  opacity?: number;
  /** Video editor: turned this many degrees about its box's centre (videos and pictures: on top of `rotate`'s quarter turns). */
  angle?: number;
  /** Keyframes (keyframes.ts `keyPoints`): [seconds from the clip's start, value]; `size` as a share of the clip's
   *  largest size, which it's drawn at. */
  keys?: Partial<Record<import("./project/keyframes").KeyProp, [number, number][]>>;
  /** A keyframed shape or text drawn centred at its largest size, upright (`startRender`): that box, pixels. */
  reference?: [number, number];
  /** Text FFmpeg draws: how far its first baseline is under its box's top, in letter heights (`startRender` measures it). */
  rise?: number;
  /** Text animations (textMotion.ts), drawn by project.rs as the preview draws them. */
  motion?: TextMotion;
  /** Captions with the word being said lit up (`motion.lit`), measured by `startRender` (textPicture.ts `litRuns`). */
  lit?: import("./lib/textPicture").LitRuns;
  /** Video editor videos and pictures: the mask (maskShapes.ts `MaskParams`); its keyframes are in `keys` (maskX…). */
  shapeMask?: import("./project/maskShapes").MaskParams;
  /** Video editor videos and pictures: how they mix with what's under them (model.ts `VIDEO_BLENDS`); normal when absent. */
  blend?: string;
  /** Video editor videos and pictures: what fills the frame behind it (project.rs `Behind`). */
  behind?: import("./project/model").Behind;
  /** A keyframed text's typewriter steps (`motion.typing`, one each): drawn like `picture`, with their own box. */
  steps?: { picture?: string; reference: [number, number] }[];
  /** Shapes: how to draw it (shapes.ts `shapeSvg`); `startRender` turns it into `picture`. */
  shape?: Partial<Pick<Clip, "shape" | "color" | "size" | "aspect" | "x" | "y" | "rotate" | "mirror" | "opacity" | "outline" | "points">>;
  /** Shapes: the whole frame as a PNG data URL with the shape drawn on it, laid over the video. */
  picture?: string;
}

export interface Job {
  id: string;
  title: string;
  /** One-line description: length, format, what's in it. */
  summary: string;
  kind: OutputKind;
  status: JobStatus;
  /** 0–100, or null while the total is unknown. */
  progress: number | null;
  /** Exports: how long the finished file plays. */
  seconds?: number;
  /** Whether this job re-encodes after downloading (demo simulation only). */
  needsEncode: boolean;
  /** Estimated before the job runs, exact once it has finished. */
  sizeMb: number;
  fileName: string;
  command: string;
  /** A single cut the real engines run. */
  spec?: JobSpec;
  /** A timeline the real engines render. Absent (with `spec`) for simulated demo jobs. */
  render?: RenderSpec;
  /** The Image editor's picture as it was queued, drawn by the page (lib/compose.ts) when the job starts: saved as it is, not rendered. */
  picture?: () => Promise<Blob>;
  /** A whole link downloaded so it can be edited like a file on this PC ("Download first"). */
  prefetch?: { mediaId: string; url: string; format: string; title: string; audioOnly: boolean; forExport?: boolean; folder?: string; dir?: string };
  /** The downloads (queue job ids) an export from links waits for; it then renders their files. */
  after?: string[];
  /** How many downloads it waited for when queued, and (shown only, `shownAs`) how many of them are done. */
  sources?: number;
  sourcesReady?: number;
  /** Downloads: the name the user gave it; the file takes it when the download finishes. */
  rename?: string;
  /** A live link being recorded into this media item; Stop keeps the recording. */
  record?: { mediaId: string; live: boolean; url: string; title: string; format?: string };
  /** "processing" while yt-dlp merges or converts after downloading. */
  phase?: "downloading" | "offline" | "processing" | "cutting" | "smoothing" | "reversing" | "steadying" | "enhancing" | "encoding" | "recording" | "sharpening";
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  etaSeconds?: number;
  outputPath?: string;
  /** The project's picture when it was queued, shown in the export lists. */
  thumbnail?: string;
  finishedAt?: number;
  error?: string;
  /** Hidden by the user from Exports' main list and Home's recent exports; the file stays. */
  hidden?: boolean;
}

/** A line of captions, in media seconds (`Caption` in captions.rs). */
export interface Caption {
  start: number;
  end: number;
  text: string;
  /** Who says it, for captions made from the sound: 1 for the first voice heard, 2 for the next… (speakers.rs). */
  speaker?: number;
  /** This line's own look (Captions tab, "This line"), over the captions' look. */
  look?: CaptionLook;
  /** When each of its words (split at spaces) starts, in media seconds: whisper's own word times (speech.rs). None for
   * a website's or a file's captions, lyrics and older projects; also ignored once an edit changes how many words it has. */
  words?: number[];
}

/** How a caption looks, as a text clip's look. */
export type CaptionLook = Pick<Clip, "font" | "color" | "edge" | "edgeColor" | "edgeSize">;
