/**
 * Turns the project and export settings into either a fast single cut (`JobSpec`) or a
 * full timeline render (`RenderSpec`), with the size estimate, summary and the command
 * preview the Export panel shows.
 */
import type { ExportSettings, Frame, JobSpec, RenderClip, RenderSpec } from "../types";
import { layerText } from "../lib/textPicture";
import { formatClock, formatTimecode } from "../lib/timecode";
import { adjustSteps, effectSpeed, effectStrength, keyLine, lookSteps } from "./effects";
import { textMotion } from "./textMotion";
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

function slug(title: string): string {
  const words = title.replace(/\(.*?\)|\.[a-z0-9]{2,4}$/gi, "").match(/[A-Za-z0-9]+/g) ?? ["clip"];
  return words.slice(0, 4).join("");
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
    !isCropped(clip.crop) &&
    // A filter, effect, Adjust (Enhance too) or removed colour inside it has to be drawn.
    !clip.look &&
    !clip.effect &&
    adjustSteps(clip.adjust).length === 0 &&
    !clip.chroma &&
    !clip.fill &&
    !clip.aspect &&
    clip.size >= 0.999 &&
    clip.start < 0.001;
  return media?.hasVideo && !media.source.image && untouched && onVideoTrack ? { clip, media } : null;
}

/** Whether the Fast/Precise choice applies (only the single-cut path can skip re-encoding). */
export function cutModeApplies(project: Project, settings: ExportSettings): boolean {
  const single = singleUntouched(project);
  // A GIF is always made from a render.
  if (!single || project.image || (settings.output === "video" && settings.videoContainer === "gif")) return false;
  return single.media.source.local ? settings.output === "video" : true;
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

export function planExport(project: Project, settings: ExportSettings): ExportPlan {
  // An image: every layer at once, nothing moving (the Image editor has no time).
  const still = project.image;
  if (still) project = { ...project, clips: project.clips.map((c) => ({ ...c, start: 0, fadeIn: 0, fadeOut: 0, anim: undefined, transition: undefined })) };
  const isVideo = !still && settings.output === "video";
  const container = still ? (settings.imageContainer ?? "png") : isVideo ? settings.videoContainer : settings.audioContainer;
  const duration = projectDuration(project);
  if (project.clips.length === 0) return { kind: "empty", reason: "Add something to the timeline first." };
  // Its site only lets the download in (bot check, or a link that expires): export the downloaded copy.
  const waiting = project.media.find((m) => m.source.downloadFirst && !m.source.local && project.clips.some((c) => c.mediaId === m.id));
  if (waiting) return { kind: "empty", reason: `Export unlocks when “${waiting.name}” finishes downloading (see the Queue).` };

  const single = singleUntouched(project);
  // A file on this PC is cut by copying (keyframes only): Precise renders it instead, frame-accurate.
  if (single && cutModeApplies(project, settings) && !(single.media.source.local && settings.cutMode === "precise")) {
    const { clip, media } = single;
    const src = media.source;
    const length = clipLength(clip);
    const fileName = `${settings.name?.trim() || `${slug(media.name)}_${compact(clip.in)}-${compact(clip.out)}`}.${container}`;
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
  // Stabilize: the clip draws from a steadied copy of its part of the file, a media entry of its own (project.rs
  // makes or reuses it; clips far apart in a long file get copies of their own parts).
  const steadyOf = (c: Clip) => {
    const m = project.media.find((x) => x.id === c.mediaId);
    return c.steady && m?.source.local && m.hasVideo && !m.source.image ? `${m.id}~steady${c.steady}~${c.in}-${c.out}` : undefined;
  };
  const clips: RenderClip[] = project.clips.filter((c) => (!hidden.has(c.trackId) || c.mediaId) && !idle(c)).map((c) => {
    const trackIndex = project.tracks.findIndex((t) => t.id === c.trackId);
    const track = project.tracks[trackIndex];
    const order = track ? trackOrder(project, track.id) : [];
    const i = order.findIndex((o) => o.id === c.id);
    const next = i >= 0 ? order[i + 1] : undefined;
    const role: RenderClip["role"] = isBlock(c) ? "effect" : c.shape ? "shape" : !c.mediaId ? "text" : track?.hidden ? "audio" : "video";
    return {
      role,
      // Lower tracks first; on a track, later clips over earlier ones (for transitions).
      layer: (project.tracks.length - trackIndex) * 10_000 + Math.max(0, i),
      mediaId: steadyOf(c) ?? c.mediaId,
      start: c.start,
      in: c.in,
      out: c.out,
      speed: c.mediaId ? c.speed : 1,
      curve: c.mediaId && c.curve ? c.curve : [],
      volume: trackSilent(track) ? 0 : c.volume,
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
      size: c.shape ? 1 : c.size,
      fill: Boolean(c.fill),
      aspect: c.shape ? undefined : c.aspect,
      opacity: c.shape ? undefined : c.opacity,
      x: c.x,
      y: c.y,
      text: layerText(c, frame.width, frame.height),
      motion: role === "text" ? textMotion(c, textLines(c.text ?? "", c.size, frame, c.font)) : undefined,
      shape: c.shape ? { shape: c.shape, color: c.color, size: c.size, aspect: c.aspect, x: c.x, y: c.y, rotate: c.rotate, opacity: c.opacity, outline: c.outline, points: c.points } : undefined,
      color: c.color ?? "#ffffff",
      font: c.font,
      edge: c.edge,
      edgeColor: c.edgeColor,
      edgeSize: c.edgeSize,
      ...(role === "text" && c.glow && { glow: c.glow, glowColor: c.glowColor }),
      ...(still && role === "text" && { edgeBlur: c.edgeBlur, spacing: c.spacing, bend: c.bend, wrap: c.wrap, align: c.align, leading: c.leading }),
    };
  });
  const plain = used.map((m) => {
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
  const steadied = [...new Set(project.clips.map(steadyOf).filter((id) => id !== undefined))].map((id) => {
    const [mediaId, level] = id.split("~steady");
    return { ...plain.find((m) => m.id === mediaId)!, id, steady: parseInt(level) };
  });
  const media = [...plain, ...steadied];

  const title = used[0]?.name ?? "Project";
  // A blank picture is an image of its own, not an edit of something.
  const fileName = `${settings.name?.trim() || (still && !used.length ? "Image" : `${slug(title)}_edit`)}.${container}`;
  // Rough: ~8 Mbit/s for 1080p video plus 192 kbit/s sound.
  const pixels = (frame.width * frame.height) / (1920 * 1080);
  const gif = isVideo && container === "gif" ? { width: Math.min(settings.gifWidth ?? 720, frame.width), fps: settings.gifFps ?? 15 } : null;
  // Rough: a GIF takes about 0.35 bytes a pixel each frame.
  const canHdr = isVideo && !gif && used.some((m) => m.source.hdr);
  const gifMb = gif ? (gif.width * Math.round((gif.width * frame.height) / frame.width) * gif.fps * duration * 0.35) / 1e6 : 0;
  // A picture per 1080p of pixels: BMP and TIFF keep 3 bytes a pixel unsqueezed.
  const sizeMb = still ? pixels * (({ png: 3, bmp: 6.2, tiff: 6.2, gif: 1 } as Record<string, number>)[container] ?? 0.6) : gif ? gifMb : isVideo ? duration * (1 + 0.024) * Math.max(0.4, pixels) : duration * (container === "wav" ? 0.18 : container === "flac" ? 0.1 : 0.04);

  const counts = {
    clips: project.clips.filter((c) => c.mediaId).length,
    texts: project.clips.filter((c) => !c.mediaId && !isBlock(c)).length,
  };
  const summary = [
    formatClock(duration),
    container.toUpperCase(),
    gif ? `${gif.width} px wide, ${gif.fps} fps, no sound` : isVideo || still ? `${frame.width}×${frame.height}` : "Audio only",
    `${counts.clips} clip${counts.clips === 1 ? "" : "s"}`,
    counts.texts ? `${counts.texts} text` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const downloads = media
    .filter((m) => !m.local)
    .map((m) => `yt-dlp -f "${m.format}" --download-sections "*…" --force-keyframes-at-cuts "${m.src}"`);
  const graph = [
    steadied.length > 0 && "vidstabtransform",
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
      isVideo
        ? canHdr && settings.hdr
          ? ` -c:v <graphics card or libx265, 10-bit HDR10> -r ${FPS}`
          : settings.quality === "fast"
            ? ` -c:v <graphics card or libx264 veryfast> -r ${FPS}`
            : ` -c:v libx264 -preset slow -crf 18 -r ${FPS}`
        : ""
    } "${gif ? "video.mkv" : fileName}"`,
    gif ? `ffmpeg -i "video.mkv" -vf "fps=${gif.fps},scale=${gif.width}:-2:flags=lanczos,palettegen…,paletteuse…" -loop 0 -an "${fileName}"` : "",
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
 * The Export window's samples for a video's size: one-second stretches of the clips' files, longest clips first and
 * spread along them, each standing for its share of its clip. `other`: seconds of clips not sampled (links, past the
 * limit), which take the samples' average. `covered`: seconds with any picture (gaps are black, next to nothing).
 */
export function sizeSamples(spec: Omit<RenderSpec, "id">): { samples: SizeSample[]; other: number; covered: number } {
  const len = (c: RenderClip) => Math.max(0, (c.out - c.in) / (c.speed || 1));
  const pictures = spec.clips.filter((c) => c.role === "video" && c.mediaId && len(c) > 0);
  const spans = pictures.map((c) => [c.start, c.start + len(c)] as const).sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let end = -Infinity;
  for (const [a, b] of spans) {
    covered += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  const fileOf = (c: RenderClip) => spec.media.find((m) => m.id === c.mediaId && m.local);
  const local = pictures.filter((c) => fileOf(c)).sort((a, b) => len(b) - len(a));
  // One each for the longest clips, then more along the longest (up to 3 a clip; a still picture needs one).
  const count = new Map(local.slice(0, SIZE_SAMPLES).map((c) => [c, 1]));
  for (let left = SIZE_SAMPLES - count.size, round = 1; left > 0 && round < 3; round++) {
    for (const c of local.slice(0, count.size)) {
      if (left > 0 && !fileOf(c)!.image && len(c) > 2 * (round + 1)) {
        count.set(c, round + 1);
        left--;
      }
    }
  }
  const samples = [...count].flatMap(([c, n]) => {
    const file = fileOf(c)!;
    return Array.from({ length: n }, (_, k): SizeSample => ({
      src: file.src,
      at: Math.max(c.in, Math.min(c.in + ((c.out - c.in) * (k + 0.5)) / n - 0.5, c.out - 1)),
      image: file.image,
      fill: c.fill,
      seconds: len(c) / n,
    }));
  });
  const other = pictures.filter((c) => !count.has(c)).reduce((sum, c) => sum + len(c), 0);
  return { samples, other, covered };
}

/**
 * A video's size in MB from its samples' bytes a second (null: that sample couldn't be read), weighted by the seconds
 * each stands for, over the seconds with pictures, plus the sound (AAC at 192 kb/s). Null when nothing was measured.
 */
export function videoSizeMb(samples: SizeSample[], rates: (number | null)[], other: number, covered: number, soundSeconds: number): number | null {
  let bytes = 0;
  let seconds = 0;
  samples.forEach((s, i) => {
    const rate = rates[i];
    if (rate == null) return;
    bytes += rate * s.seconds;
    seconds += s.seconds;
  });
  if (!seconds) return null;
  const missed = samples.reduce((sum, s, i) => sum + (rates[i] == null ? s.seconds : 0), other);
  const perSecond = bytes / seconds;
  // Clips that overlap (picture in picture) are one picture: the sampled mix over the seconds that show something.
  const picture = perSecond * Math.min(covered, seconds + missed);
  return (picture + soundSeconds * 24_000) / 1e6;
}

export function formatSize(mb: number): string {
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  // A small picture is a few KB, not "0.0 MB".
  if (mb < 1) return `${Math.max(1, Math.round(mb * 1000))} KB`;
  return `${mb.toFixed(1)} MB`;
}
