/**
 * Turns the project and export settings into either a fast single cut (`JobSpec`) or a
 * full timeline render (`RenderSpec`), with the size estimate, summary and the command
 * preview the Export panel shows.
 */
import { behindOf, behindPicture } from "./behind";
import { isKeyed, keyPoints, largestSize } from "./keyframes";
import { maskParams } from "./maskShapes";
import type { ExportSettings, Frame, JobSpec, RenderClip, RenderSpec } from "../types";
import { layerText } from "../lib/textPicture";
import { formatClock, formatTimecode } from "../lib/timecode";
import { adjustSteps, effectSpeed, effectStrength, keyLine, lookSteps } from "./effects";
import { pointsAt, textMotion } from "./textMotion";
import { clipMotion } from "./clipMotion";
import { MAX_IMAGE_SIDE, duckKeys, isBlock, clipLength, isCropped, meets, projectDuration, showsPicture, trackOrder, trackSilent, textLines, transitionLength, type Clip, type MediaItem, type Project } from "./model";

export const FRAMES: Frame[] = [
  { id: "1080p", label: "16:9 · 1920 × 1080", width: 1920, height: 1080 },
  { id: "720p", label: "16:9 · 1280 × 720", width: 1280, height: 720 },
  { id: "vertical", label: "9:16 · 1080 × 1920 (Shorts, Reels)", width: 1080, height: 1920 },
  { id: "square", label: "1:1 · 1080 × 1080", width: 1080, height: 1080 },
  { id: "4x3", label: "4:3 · 1440 × 1080", width: 1440, height: 1080 },
];
export const FPS = 30;

export const frameOf = (settings: ExportSettings) => FRAMES.find((f) => f.id === settings.frameId) ?? FRAMES[0];

export type ExportPlan =
  | {
      kind: "simple";
      /** Spec without its job id; the queue adds it. */
      spec: Omit<JobSpec, "id">;
      sizeMb: number;
      fileName: string;
      summary: string;
      /** The picture (or sound) quality of the file, e.g. "1080p · 24 fps". */
      quality: string;
      command: string;
      title: string;
    }
  | {
      kind: "render";
      spec: Omit<RenderSpec, "id">;
      /** An HDR video is used and the file can stay HDR (MP4 or MKV): the Export panel offers it. */
      canHdr: boolean;
      sizeMb: number;
      fileName: string;
      summary: string;
      /** The picture (or sound) quality of the file, e.g. "1080p · 24 fps". */
      quality: string;
      command: string;
      title: string;
    }
  | { kind: "empty"; reason: string };

/** The start of an export's name: the project's name when it was given one, else the first words of `title`. */
function slug(project: Project, title: string): string {
  // Letters of every script, with the marks some are written with.
  const words = (project.name ?? title.replace(/\(.*?\)|\.[a-z0-9]{2,4}$/gi, "")).match(/[\p{L}\p{M}\p{N}]+/gu) ?? ["clip"];
  let start = "";
  // Never cut inside a letter: jobs.rs `safe_stem` keeps 80 characters, the end of the name (_edit) among them.
  for (const { segment } of new Intl.Segmenter().segment((project.name ? words : words.slice(0, 4)).join(""))) {
    if (start.length + segment.length > 60) break;
    start += segment;
  }
  return start;
}

const compact = (seconds: number) => formatTimecode(seconds).slice(0, 8).replace(/:/g, "").replace(/^00/, "");

/** One full-size video clip with nothing changed: eligible for the fast, lossless path. */
function singleUntouched(project: Project): { clip: Clip; media: MediaItem } | null {
  // A cover is built in while rendering.
  if (project.clips.length !== 1 || project.cover) return null;
  const [clip] = project.clips;
  const media = project.media.find((m) => m.id === clip.mediaId);
  const track = project.tracks.find((t) => t.id === clip.trackId);
  const onVideoTrack = Boolean(track && !track.muted && !track.hidden);
  const untouched =
    clip.volume === 1 &&
    !clip.mirror &&
    !clip.rotate &&
    !clip.smooth &&
    !clip.reverse &&
    clip.speed === 1 &&
    !clip.curve &&
    !clip.fadeIn &&
    !clip.fadeOut &&
    !clip.soundFadeIn &&
    !clip.soundFadeOut &&
    !clip.voice &&
    !clip.pitch &&
    !clip.denoise &&
    !clip.steady &&
    !clip.enhanced &&
    !isCropped(clip.crop) &&
    // A filter, effect, Adjust (Enhance too) or removed colour inside it has to be drawn.
    !clip.look &&
    !clip.effect &&
    adjustSteps(clip.adjust).length === 0 &&
    !clip.chroma &&
    !clip.fill &&
    !clip.aspect &&
    clip.size >= 0.999 &&
    // Keyframes, a free turn or see-through are drawn too.
    !isKeyed(clip, ["x", "y", "size", "angle", "opacity", "volume"]) &&
    !clip.angle &&
    !clip.maskShape &&
    !behindOf(project, clip) &&
    !(clip.blend && clip.blend !== "normal") &&
    (clip.opacity ?? 1) >= 0.999 &&
    clip.start < 0.001;
  return media?.hasVideo && !media.source.image && untouched && onVideoTrack ? { clip, media } : null;
}

/** What an MP4 can hold as it is, as local.rs names it ("H.264 + AAC", "VP9 · no sound"); the rest is made again. */
const FITS_MP4 = /^(H\.264|HEVC|VP9|AV1|MPEG4|MPEG[12]VIDEO|MJPEG|PNG|FFV1)( · no sound| \+ (AAC|MP[23]|Opus|Vorbis|E?AC3|DTS|FLAC|ALAC|PCM_S(16|24)[LB]E))$/;

/** Whether the Fast/Precise choice applies (only the single-cut path can skip re-encoding). */
export function cutModeApplies(project: Project, settings: ExportSettings): boolean {
  const single = singleUntouched(project);
  // A GIF is always made from a render.
  if (!single || project.image || (settings.output === "video" && (settings.videoContainer === "gif" || settings.enhance))) return false;
  const { local, streams } = single.media.source;
  if (!local) return true;
  const inside = streams.find((s) => s.id === "local:video")?.detail;
  return settings.output === "video" && (settings.videoContainer !== "mp4" || !inside || FITS_MP4.test(inside));
}

/**
 * An image's saved size: 0.5×, 1× or 2× its own (4× only with AI sharpen, else 2×), or shrunk to a preset's width (never
 * bigger); never past the export's largest side. Every layer is placed in shares of the frame, so it just scales.
 */
export function stillSize(settings: ExportSettings, image: { width: number; height: number }) {
  const asked = settings.imageWidth ? Math.min(1, settings.imageWidth / (image.width || 1)) : settings.imageScale === 4 && !settings.imageAi ? 2 : (settings.imageScale ?? 1);
  const k = Math.min(asked, MAX_IMAGE_SIDE / (Math.max(image.width, image.height) || 1));
  return { width: Math.round(image.width * k), height: Math.round(image.height * k), capped: k < asked };
}

/** The folder beside an export's file that its website videos arrive in, one by one, when there are several. */
export const videosFolder = (fileName: string) => `${fileName.replace(/\.[^.]+$/, "")} videos`;

/** `items` in the order they first play. */
export function inPlayOrder(items: MediaItem[], clips: Clip[]): MediaItem[] {
  const first = new Map(items.map((m) => [m.id, Math.min(...clips.filter((c) => c.mediaId === m.id).map((c) => c.start))]));
  return [...items].sort((a, b) => first.get(a.id)! - first.get(b.id)!);
}

export function planExport(project: Project, settings: ExportSettings): ExportPlan {
  // An image: every layer at once, nothing moving (the Image editor has no time).
  const still = project.image;
  if (still) project = { ...project, clips: project.clips.map((c) => ({ ...c, start: 0, fadeIn: 0, fadeOut: 0, anim: undefined, transition: undefined })) };
  const isVideo = !still && settings.output === "video";
  const container = still ? (settings.imageContainer ?? "png") : isVideo ? settings.videoContainer : settings.audioContainer;
  const duration = projectDuration(project);
  if (project.clips.length === 0) return { kind: "empty", reason: project.image ? "Add a picture, text or shape first." : "Add something to the timeline first." };
  // Its site only lets the download in (bot check, or a link that expires): export the downloaded copy.
  const waiting = project.media.find((m) => m.source.downloadFirst && !m.source.local && project.clips.some((c) => c.mediaId === m.id));
  if (waiting) return { kind: "empty", reason: `Export unlocks when “${waiting.name}” finishes downloading (see the Queue).` };

  const single = singleUntouched(project);
  // A file on this PC is cut by copying (keyframes only): Precise renders it instead, frame-accurate.
  if (single && cutModeApplies(project, settings) && !(single.media.source.local && settings.cutMode === "precise")) {
    const { clip, media } = single;
    const src = media.source;
    const length = clipLength(clip);
    const fileName = `${settings.name?.trim() || `${slug(project, media.name)}_${compact(clip.in)}-${compact(clip.out)}`}.${container}`;
    const format = src.local ? "local" : isVideo ? media.videoFormat : media.audioFormat;
    // A file from this PC lists its sizes as "local:video" and "local:audio".
    const stream = src.streams.find((s) => s.id === (src.local ? `local:${isVideo ? "video" : "audio"}` : format));
    const whole = clip.in <= 0.05 && clip.out >= src.duration - 0.05;
    const command = src.local
      ? `ffmpeg${whole ? "" : ` -ss ${clip.in.toFixed(3)} -t ${length.toFixed(3)}`} -i "${src.url}" -c copy "${fileName}"`
      : [
          "yt-dlp",
          `-f "${format}"`,
          whole ? "" : `--download-sections "*${clip.in.toFixed(2)}-${clip.out.toFixed(2)}"`,
          !whole && settings.cutMode === "precise" ? "--force-keyframes-at-cuts" : "",
          isVideo ? `--merge-output-format ${container} --remux-video ${container}` : `-x --audio-format ${container}`,
          `-o "${fileName}"`,
          `"${src.url}"`,
        ]
          .filter(Boolean)
          .join(" ");
    return {
      kind: "simple",
      spec: {
        url: src.url,
        format,
        output: settings.output,
        // Never an image here (`cutModeApplies`).
        container: container as JobSpec["container"],
        start: clip.in,
        end: clip.out,
        duration: src.duration,
        cutMode: settings.cutMode,
        fileName,
        local: Boolean(src.local),
      },
      sizeMb: stream && src.duration > 0 ? (stream.sizeMb * length) / src.duration : 0,
      fileName,
      title: media.name,
      quality: src.local ? "As the file is" : (stream?.label ?? "Best available"),
      summary: [
        `${formatClock(clip.in)} → ${formatClock(clip.out)}`,
        container.toUpperCase(),
        settings.cutMode === "fast" ? "Fast cut" : "Precise cut",
        isVideo ? "" : "Audio only",
      ]
        .filter(Boolean)
        .join(" · "),
      command,
    };
  }

  // Everything else: one render of the whole timeline.
  const frame = still ? stillSize(settings, still) : frameOf(settings);
  const used = project.media.filter((m) => project.clips.some((c) => c.mediaId === m.id));
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  // An Adjust layer with every slider at 0 changes nothing (and the export refuses a block with nothing to draw).
  const idle = (c: Clip) => isBlock(c) && !c.look && !c.effect && adjustSteps(c.adjust).length === 0;
  // Stabilize and AI enhance: the clip draws from a copy of its part of the file, a media entry of its own (project.rs
  // makes or reuses it; clips far apart in a long file get copies of their own parts).
  const copies = new Map<string, { of: string; steady?: number; enhance?: [number, number] }>();
  const copyOf = (c: Clip) => {
    const m = project.media.find((x) => x.id === c.mediaId);
    if (!m?.hasVideo || !isVideo || hidden.has(c.trackId)) return undefined;
    const file = m.source.local && !m.source.image;
    const steady = file ? c.steady : undefined;
    // An animated GIF loops in whatever draws it: left as it is.
    const choice = (file ? c.enhanced : undefined) ?? (m.source.animated ? undefined : settings.enhance);
    if (!steady && !choice) return undefined;
    const id = `${m.id}${choice ? `~enhanced${choice.size}${choice.level}` : ""}${steady ? `~steady${steady}` : ""}${m.source.image ? "" : `~${c.in}-${c.out}`}`;
    copies.set(id, { of: m.id, steady, enhance: choice && [choice.size, choice.level] });
    return id;
  };
  const clips: RenderClip[] = project.clips.filter((c) => (!hidden.has(c.trackId) || c.mediaId) && !idle(c)).map((c) => {
    const trackIndex = project.tracks.findIndex((t) => t.id === c.trackId);
    const track = project.tracks[trackIndex];
    const order = track ? trackOrder(project, track.id) : [];
    const i = order.findIndex((o) => o.id === c.id);
    const next = i >= 0 ? order[i + 1] : undefined;
    const role: RenderClip["role"] = isBlock(c) ? "effect" : c.shape ? "shape" : !c.mediaId ? "text" : track?.hidden ? "audio" : "video";
    // Keyframes (video editor): drawn at the clip's largest size, sizes sent as shares of it; opacity and volume keys are
    // the values themselves (the clip's own then counts as 1).
    const keys = !still && c.keys ? c.keys : undefined;
    const largest = largestSize(c);
    const keyed = keys && {
      ...Object.fromEntries(Object.entries(keys).map(([prop, list]) => [prop, keyPoints(list)])),
      ...(keys.size && { size: keyPoints(keys.size.map((k) => ({ ...k, v: k.v / largest }))) }),
    };
    return {
      role,
      keys: keyed,
      // A free angle: videos and pictures keep theirs in `angle`, text and shapes in `rotate` (a shape's is drawn into its
      // picture unless keyframes turn it).
      angle: still ? undefined : (c.mediaId ? c.angle : c.shape && !keys ? undefined : c.rotate) || undefined,
      // Lower tracks first; on a track, later clips over earlier ones (for transitions).
      layer: (project.tracks.length - trackIndex) * 10_000 + Math.max(0, i),
      mediaId: copyOf(c) ?? c.mediaId,
      start: c.start,
      in: c.in,
      out: c.out,
      speed: c.mediaId ? c.speed : 1,
      curve: c.mediaId && c.curve ? c.curve : [],
      volume: trackSilent(track) ? 0 : keys?.volume?.length ? 1 : c.volume,
      mirror: c.mirror,
      reverse: c.reverse,
      // A shape's angle is drawn into its picture (`shape`), not turned by FFmpeg.
      rotate: c.shape ? 0 : (c.rotate ?? 0),
      smooth: Boolean(c.smooth && c.speed < 1 && !c.curve),
      // An effect block takes no colour steps (the export refuses both on one block).
      look: !c.mediaId && c.effect ? [] : [...lookSteps(c.look, c.lookAmount), ...adjustSteps(c.adjust)],
      key: c.chroma && showsPicture(project, c) ? (keyLine(c.chroma) ?? undefined) : undefined,
      effect: c.effect ?? "",
      effectStrength: effectStrength(c),
      effectSpeed: effectSpeed(c),
      fadeIn: c.fadeIn,
      fadeOut: c.fadeOut,
      soundFadeIn: c.soundFadeIn ?? 0,
      soundFadeOut: c.soundFadeOut ?? 0,
      voice: c.voice ?? "",
      pitch: c.pitch ?? 0,
      denoise: Boolean(c.denoise),
      duck: duckKeys(project, c),
      crop: [c.crop.left, c.crop.top, c.crop.right, c.crop.bottom],
      transitionIn: i > 0 && meets(order[i - 1], c) ? transitionLength(order[i - 1], c) : 0,
      transitionInKind: c.transition?.kind ?? "crossfade",
      transitionOut: next && meets(c, next) ? transitionLength(c, next) : 0,
      transitionOutKind: next?.transition?.kind ?? "crossfade",
      transitionInVolume: c.transition?.volume ?? 1,
      transitionOutVolume: next?.transition?.volume ?? 1,
      // A shape's size is drawn into its picture; it may be wider than the frame, which the export's check refuses.
      size: c.shape ? 1 : largest,
      fill: Boolean(c.fill),
      aspect: c.shape ? undefined : c.aspect,
      opacity: keys?.opacity ? 1 : c.opacity,
      x: c.x,
      y: c.y,
      text: layerText({ ...c, size: largest }, frame.width, frame.height),
      motion: role === "text" ? textMotion(c, textLines(c.text ?? "", largest, frame, c.font)) : role === "video" ? clipMotion(c) : undefined,
      // Videos and pictures in the video editor: their mask (Video → Mask), worked out by project.rs as maskShapes.ts does.
      shapeMask: !still && role === "video" ? maskParams(c) : undefined,
      // And how they mix with what's under them (Video → Edit → Blend).
      blend: !still && role === "video" && c.blend && c.blend !== "normal" ? c.blend : undefined,
      behind: role === "video" ? behindOf(project, c) : undefined,
      shape: c.shape ? { shape: c.shape, color: c.color, size: largest, aspect: c.aspect, x: c.x, y: c.y, rotate: c.rotate, mirror: c.mirror, opacity: keys?.opacity ? 1 : c.opacity, outline: c.outline, points: c.points } : undefined,
      color: c.color ?? "#ffffff",
      font: c.font,
      edge: c.edge,
      edgeColor: c.edgeColor,
      edgeSize: c.edgeSize,
      ...(role === "text" && c.glow && { glow: c.glow, glowColor: c.glowColor }),
      ...(still && role === "text" && { edgeBlur: c.edgeBlur, spacing: c.spacing, bend: c.bend, wrap: c.wrap, align: c.align, leading: c.leading }),
    };
  });
  // The pictures behind clips too, on the timeline or not.
  const behind = project.media.filter((m) => !used.includes(m) && project.clips.some((c) => !hidden.has(c.trackId) && behindPicture(project, c) === m));
  const plain = [...used, ...behind].map((m) => {
    // Sound-only use of a link downloads just the audio stream.
    const pictureNeeded = m.hasVideo && project.clips.some((c) => c.mediaId === m.id && !hidden.has(c.trackId));
    return {
      id: m.id,
      local: Boolean(m.source.local),
      image: Boolean(m.source.image),
      animated: m.source.animated,
      src: m.source.url,
      format: m.source.local ? "" : pictureNeeded ? m.videoFormat : m.audioFormat,
    };
  });
  const media = [...plain, ...[...copies].map(([id, { of, ...how }]) => ({ ...plain.find((m) => m.id === of)!, id, ...how }))];

  const title = used[0]?.name ?? "Project";
  // A blank picture is an image of its own, not an edit of something.
  const fileName = `${settings.name?.trim() || (still && !used.length && !project.name ? "Image" : `${slug(project, title)}_edit`)}.${container}`;
  // Rough: ~8 Mbit/s for 1080p video plus 192 kbit/s sound.
  const pixels = (frame.width * frame.height) / (1920 * 1080);
  const gif = isVideo && container === "gif" ? { width: Math.min(settings.gifWidth ?? 720, frame.width), fps: settings.gifFps ?? 15 } : null;
  // Rough: a GIF takes about 0.35 bytes a pixel each frame.
  const canHdr = isVideo && !gif && used.some((m) => m.source.hdr);
  const gifMb = gif ? (gif.width * Math.round((gif.width * frame.height) / frame.width) * gif.fps * duration * 0.35) / 1e6 : 0;
  // A picture per 1080p of pixels: BMP and TIFF keep 3 bytes a pixel unsqueezed.
  const sizeMb = still ? pixels * (({ png: 3, bmp: 6.2, tiff: 6.2, gif: 1 } as Record<string, number>)[container] ?? 0.6) : gif ? gifMb : isVideo ? duration * (1 + 0.024) * Math.max(0.4, pixels) : duration * (container === "wav" ? 0.18 : container === "flac" ? 0.17 : 0.04);

  const captionTracks = new Set(project.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  const counts = {
    clips: project.clips.filter((c) => c.mediaId).length,
    texts: project.clips.filter((c) => !c.mediaId && !isBlock(c)).length,
    captions: project.clips.filter((c) => captionTracks.has(c.trackId)).length,
  };
  const summary = [
    formatClock(duration),
    container.toUpperCase(),
    gif ? `${gif.width} px wide, ${gif.fps} fps, no sound` : isVideo || still ? `${frame.width}×${frame.height}` : "Audio only",
    `${counts.clips} clip${counts.clips === 1 ? "" : "s"}`,
    counts.texts > counts.captions ? `${counts.texts - counts.captions} text` : "",
    counts.captions ? `${counts.captions} caption line${counts.captions === 1 ? "" : "s"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const downloads = media
    .filter((m) => !m.local)
    .map((m) => `yt-dlp -f "${m.format}" --download-sections "*…" --force-keyframes-at-cuts "${m.src}"`);
  const graph = [
    [...copies.values()].some((c) => c.steady) && "vidstabtransform",
    project.clips.some((c) => c.mirror) && "hflip",
    project.clips.some(isBlock) && "filters and effects",
    project.clips.some((c) => c.reverse) && "reverse",
    project.clips.some((c) => isCropped(c.crop)) && "crop",
    project.clips.some((c) => c.mediaId && c.aspect) && "scale",
    project.clips.some((c) => c.speed !== 1 || c.curve) && "setpts, atempo",
    project.clips.some((c) => c.fadeIn || c.fadeOut)
      ? "fade, afade"
      : project.clips.some((c) => c.soundFadeIn || c.soundFadeOut) && "afade",
    clips.some((c) => c.transitionIn > 0) && "transitions",
    "overlay",
    counts.texts && "drawtext",
    "amix",
  ].filter(Boolean);
  const command = [
    ...downloads,
    `ffmpeg ${media.map((m) => `-ss … -t … -i "${m.local ? m.src : "<downloaded>"}"`).join(" ")} -filter_complex "${graph.join(", ")}…"${
      gif
        ? ` -c:v libx264 -r ${gif.fps}`
        : isVideo
          ? canHdr && settings.hdr
            ? ` -c:v <graphics card or libx265, 10-bit HDR10> -r ${FPS}`
            : settings.quality === "fast"
              ? ` -c:v <graphics card or libx264 veryfast> -r ${FPS}`
              : ` -c:v libx264 -preset slow -crf 18 -r ${FPS}`
          : ""
    } "${gif ? "video.mkv" : fileName}"`,
    gif ? `ffmpeg -i "video.mkv" -vf palettegen "colours.png"` : "",
    gif ? `ffmpeg -i "video.mkv" -i "colours.png" -lavfi paletteuse… -loop 0 "${fileName}"` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    kind: "render",
    spec: {
      media,
      clips,
      width: frame.width,
      height: frame.height,
      fps: FPS,
      output: still ? "image" : settings.output,
      container,
      fileName,
      quality: settings.quality,
      background: still?.background,
      transparent: still && container !== "jpg" && container !== "bmp" && settings.transparent ? true : undefined,
      imageQuality: still && (container === "jpg" || container === "webp") ? settings.imageQuality : undefined,
      // A GIF has no cover; one inside its in-between video could be taken for the picture.
      cover: isVideo && !gif ? project.cover : undefined,
      gifWidth: gif ? settings.gifWidth ?? 720 : undefined,
      gifFps: gif?.fps,
      hdr: canHdr && settings.hdr ? true : undefined,
    },
    canHdr,
    sizeMb,
    fileName,
    title,
    summary,
    quality: gif
      ? `${gif.width} px wide · ${gif.fps} fps · loops forever`
      : isVideo
        ? `${frame.width} × ${frame.height} · ${FPS} fps${canHdr && settings.hdr ? " · HDR" : ""}`
        : [container.toUpperCase(), still && settings.imageEnhance && "Enhanced colours", still && settings.imageAi && "AI sharpen"].filter(Boolean).join(" · "),
    command,
  };
}

/**
 * `spec` cut down to what shows at `time`, for a snapshot of it (project.rs `snapshot`), and the moment to draw: a
 * thousandth of a second in, as the filters' times are thousandths and a clip that starts right there has to have started.
 */
export function specAt(spec: RenderSpec, time: number): { spec: RenderSpec; at: number } {
  const end = (c: RenderClip) => c.start + clipLength({ ...c, curve: c.curve.length ? c.curve : undefined });
  const at = Math.max(0, Math.min(time, Math.max(0, ...spec.clips.map(end)) - 0.002)) + 0.001;
  return { spec: { ...spec, clips: spec.clips.filter((c) => c.role !== "audio" && c.start <= at && at < end(c)) }, at };
}

/** A stretch of a file on this PC that `measure_video` encodes, and how many seconds of the video it stands for. */
export interface SizeSample {
  src: string;
  at: number;
  image: boolean;
  fill: boolean;
  seconds: number;
}

/** Samples at most (each about a second to encode at Best). */
const SIZE_SAMPLES = 6;

/**
 * The Export window's samples for a video's size. Only what shows counts: from the top layer down, a clip at full size
 * (not see-through or cropped) or with something behind it hides everything under it; a smaller one (picture in picture) counts for its share of
 * the frame. Each sample is a second of a file on this PC from a part of its clip that shows, standing for its share of
 * that clip's showing seconds; clips that show most get samples first (up to 3 each). `other`: showing seconds of clips
 * not sampled (links, past the limit), which take the samples' average. Gaps are black: next to nothing.
 */
export function sizeSamples(spec: Omit<RenderSpec, "id">): { samples: SizeSample[]; other: number } {
  const len = (c: RenderClip) => Math.max(0, (c.out - c.in) / (c.speed || 1));
  const pictures = spec.clips.filter((c) => c.role === "video" && c.mediaId && len(c) > 0);
  // Turned, or sized by keyframes below full size: never hides what's under it.
  const covers = (c: RenderClip) =>
    c.size >= 0.999 && (c.opacity ?? 1) >= 0.999 && c.crop.every((v) => v < 0.001) && !c.angle && !c.keys?.angle && !c.keys?.opacity && !c.keys?.size?.some(([, v]) => v < 0.999);
  // A box with its own shape (stretched, or in a split screen) at size 1: how much of the frame it covers.
  const boxed = (c: RenderClip) => {
    const across = c.aspect ? (spec.height / spec.width) / c.aspect : 1;
    return Math.min(across, 1 / across);
  };
  // Its share of the frame over timeline seconds a–b: its size squared, keyframed sizes averaged over 8 moments.
  const share = (c: RenderClip, a: number, b: number) =>
    Array.from({ length: 8 }, (_, k) => Math.min(1, boxed(c) * (c.size * pointsAt(c.keys?.size, a + ((b - a) * (k + 0.5)) / 8 - c.start, 1)) ** 2)).reduce((x, y) => x + y) / 8;
  const times = [...new Set(pictures.flatMap((c) => [c.start, c.start + len(c)]))].sort((a, b) => a - b);
  // Each clip's showing stretches: [timeline start, seconds, share of the frame].
  const shown = new Map<RenderClip, [number, number, number][]>();
  for (let i = 0; i + 1 < times.length; i++) {
    const [a, b] = [times[i], times[i + 1]];
    const mid = (a + b) / 2;
    const on = pictures.filter((c) => c.start <= mid && mid < c.start + len(c)).sort((x, y) => y.layer - x.layer);
    for (const c of on) {
      shown.set(c, [...(shown.get(c) ?? []), [a, b - a, covers(c) ? 1 : share(c, a, b)]]);
      if (covers(c) || c.behind) break;
    }
  }
  const seconds = (c: RenderClip) => (shown.get(c) ?? []).reduce((sum, [, d, share]) => sum + d * share, 0);
  const fileOf = (c: RenderClip) => spec.media.find((m) => m.id === c.mediaId && m.local);
  const showing = (c: RenderClip) => (shown.get(c) ?? []).reduce((sum, [, d]) => sum + d, 0);
  const local = [...shown.keys()].filter((c) => fileOf(c) && seconds(c) > 0).sort((a, b) => seconds(b) - seconds(a));
  const count = new Map(local.slice(0, SIZE_SAMPLES).map((c) => [c, 1]));
  for (let left = SIZE_SAMPLES - count.size, round = 1; left > 0 && round < 3; round++) {
    for (const c of local.slice(0, count.size)) {
      if (left > 0 && !fileOf(c)!.image && showing(c) > 2 * (round + 1)) {
        count.set(c, round + 1);
        left--;
      }
    }
  }
  const samples = [...count].flatMap(([c, n]) => {
    const file = fileOf(c)!;
    const parts = shown.get(c)!;
    return Array.from({ length: n }, (_, k): SizeSample => {
      // The timeline moment (k + ½) / n of the way through the clip's showing time, then the file's time there.
      let left = (showing(c) * (k + 0.5)) / n;
      const [start, d] = parts.find(([, d]) => (left -= d) < 0) ?? parts[parts.length - 1];
      const at = c.in + (start + d + Math.min(0, left) - c.start) * (c.speed || 1);
      return { src: file.src, at: Math.max(c.in, Math.min(at - 0.5, c.out - 1)), image: file.image, fill: c.fill, seconds: seconds(c) / n };
    });
  });
  const other = [...shown.keys()].filter((c) => !count.has(c)).reduce((sum, c) => sum + seconds(c), 0);
  return { samples, other };
}

/**
 * A video's size in MB: each sample's bytes a second (null: it couldn't be read) times the seconds it stands for, the
 * rest at their average, once the extra the encoder spends on the file's first frames (the samples' average), plus the sound (AAC at 192 kb/s: 24,000 bytes a second, measured 24,026) and the file's index
 * (about 16 bytes for each picture frame and each of the sound's ~47 frames a second; measured 18 KB for 15 s at 30
 * fps). Null when nothing was measured.
 */
export function videoSizeMb(
  samples: SizeSample[],
  found: ({ rate: number; start: number } | null)[],
  other: number,
  soundSeconds: number,
  seconds: number,
  fps: number,
): number | null {
  let bytes = 0;
  let measured = 0;
  let start = 0;
  samples.forEach((s, i) => {
    const m = found[i];
    if (!m) return;
    bytes += m.rate * s.seconds;
    measured += s.seconds;
    start += m.start;
  });
  if (!measured) return null;
  const missed = samples.reduce((sum, s, i) => sum + (found[i] ? 0 : s.seconds), other);
  const index = 16 * (seconds * fps + soundSeconds * 47);
  return (bytes + (bytes / measured) * missed + start / found.filter(Boolean).length + soundSeconds * 24_000 + index) / 1e6;
}

export function formatSize(mb: number): string {
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  // A small picture is a few KB, not "0.0 MB".
  if (mb < 1) return `${Math.max(1, Math.round(mb * 1000))} KB`;
  return `${mb.toFixed(1)} MB`;
}
