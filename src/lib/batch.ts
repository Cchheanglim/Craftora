/**
 * Many pictures (owner 2026-12-16 and 12-18): one run saves every picture added with the same settings, each step on or
 * off: its size and file type, new names, a watermark, a look or fix (or the open picture's edits), and its background
 * cut out. Every picture becomes a one-photo Image editor picture here and is drawn by lib/compose.ts as Export picture
 * draws one, into a new file: the originals are never changed.
 */
import { applyEdit } from "../project/actions";
import type { LookId } from "../project/effects";
import { MAX_IMAGE_SIDE, POSITIONS, mediaFromSource, newImageProject, type Clip, type Position, type Project } from "../project/model";
import type { ImageContainer, MediaSource } from "../types";

export type BatchType = "same" | ImageContainer;

export interface BatchSettings {
  /** As it is, its longest side made `side` pixels (never bigger), or `percent` of it. */
  size: "keep" | "side" | "percent";
  side: number;
  percent: number;
  /** "same": each picture's own type (one Craftora can't save becomes PNG). */
  type: BatchType;
  /** JPG and WebP, 1–100. */
  quality: number;
  /** New names: `base` and a number counting from `start` ("Trip 001"); off, each keeps its own name. */
  rename: boolean;
  base: string;
  start: number;
  watermark: "off" | "text" | "logo";
  markText: string;
  /** The logo: a picture on this PC, opened. */
  logo?: MediaSource;
  markPlace: Position;
  /** Text: its letters' height, a share of the picture's height; a logo: its size, a share of the picture. */
  markSize: number;
  markOpacity: number;
  /** A look from Filters, Enhance's colour fix, or the edits of the photo open in the Image editor. */
  look: "none" | "look" | "auto" | "copy";
  lookId: LookId;
  cutOut: boolean;
}

export const BATCH_DEFAULTS: BatchSettings = {
  size: "keep",
  side: 1920,
  percent: 50,
  type: "same",
  quality: 90,
  rename: false,
  base: "Picture",
  start: 1,
  watermark: "off",
  markText: "© Your name",
  markPlace: "bottom-right",
  markSize: 0.05,
  markOpacity: 0.8,
  look: "none",
  lookId: "natural",
  cutOut: false,
};

/** The photo's own edits and the adjustment layers of the picture open in the Image editor ("copy"). */
export interface CopiedEdits {
  photo: Partial<Clip>;
  adjustments: Clip[];
}

/** The fields of a photo layer that are its edits (look, Adjust, filters, effect, layer style), as Copy effects takes them. */
export function editsOf(clip: Clip): Partial<Clip> {
  const { look, lookAmount, adjust, effect, effectStrength, effectSpeed, fx, style } = clip;
  return { look, lookAmount, adjust, effect, effectStrength, effectSpeed, fx, style };
}

const SAVED: readonly ImageContainer[] = ["png", "jpg", "webp", "bmp", "tiff", "gif"];

/** The type a picture is saved as. */
export function batchType(file: string, s: Pick<BatchSettings, "type">): ImageContainer {
  if (s.type !== "same") return s.type;
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  const named = ext === "jpeg" || ext === "jfif" ? "jpg" : ext === "tif" ? "tiff" : ext;
  return SAVED.find((t) => t === named) ?? "png";
}

/** The saved picture's size in pixels: never past the Image editor's largest side, never 0. */
export function batchSize(width: number, height: number, s: Pick<BatchSettings, "size" | "side" | "percent">): { width: number; height: number } {
  const longest = Math.max(width, height) || 1;
  // A side still being typed counts as at least 16 px.
  const asked = s.size === "side" ? Math.min(1, Math.max(16, s.side) / longest) : s.size === "percent" ? s.percent / 100 : 1;
  const k = Math.min(asked, MAX_IMAGE_SIDE / longest);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** The saved file's name, without its type: its own, or the new name with its number (as many digits as the last one needs, at least 3). */
export function batchName(file: string, index: number, total: number, s: Pick<BatchSettings, "rename" | "base" | "start">): string {
  const own = (file.split(/[\\/]/).pop() ?? file).replace(/\.[^.]+$/, "");
  if (!s.rename) return own;
  const digits = Math.max(3, String(s.start + total - 1).length);
  return `${s.base.trim() || "Picture"} ${String(s.start + index).padStart(digits, "0")}`;
}

/** Whether the type keeps see-through areas (a cut-out's): JPG and BMP put them on white. */
export const seeThrough = (type: ImageContainer) => type !== "jpg" && type !== "bmp";

/**
 * One picture as an Image editor picture `width` × `height`: the photo (or its cut-out) at the bottom, with the run's
 * look or copied edits, the copied adjustment layers over it and the watermark on top. See-through behind (a cut-out
 * stays see-through where the type allows).
 */
export function batchProject(photo: MediaSource, width: number, height: number, s: BatchSettings, copied?: CopiedEdits): Project {
  const item = mediaFromSource(photo);
  const photoId = crypto.randomUUID();
  let p = applyEdit(newImageProject(width, height, ""), { type: "importMedia", item });
  p = applyEdit(p, { type: "addClip", clipId: photoId, mediaId: item.id, at: 0 });
  const edits = s.look === "look" ? { look: s.lookId, lookAmount: undefined } : s.look === "copy" && copied ? copied.photo : undefined;
  if (edits) p = applyEdit(p, { type: "updateClip", clipId: photoId, patch: edits });
  if (s.look === "copy" && copied) {
    let under = photoId;
    for (const a of copied.adjustments) {
      if (!a.adjustment) continue;
      const clipId = crypto.randomUUID();
      p = applyEdit(p, { type: "addAdjustment", clipId, adjustment: a.adjustment, name: a.name ?? "Adjustment", above: under });
      // Over the whole picture: its mask was drawn for the open picture.
      p = applyEdit(p, { type: "updateClip", clipId, patch: { opacity: a.opacity, blend: a.blend } });
      under = clipId;
    }
  }
  const place = POSITIONS[s.markPlace];
  if (s.watermark === "text" && s.markText.trim()) {
    const clipId = crypto.randomUUID();
    p = applyEdit(p, { type: "addText", clipId, at: 0, text: s.markText.trim() });
    p = applyEdit(p, { type: "updateClip", clipId, patch: { x: place.x, y: place.y, size: s.markSize, opacity: s.markOpacity, color: "#ffffff" } });
  }
  if (s.watermark === "logo" && s.logo) {
    const logo = mediaFromSource(s.logo);
    const clipId = crypto.randomUUID();
    p = applyEdit(p, { type: "importMedia", item: logo });
    p = applyEdit(p, { type: "addTrack", trackId: crypto.randomUUID() });
    p = applyEdit(p, { type: "addClip", clipId, mediaId: logo.id, trackId: p.tracks[0].id, at: 0 });
    p = applyEdit(p, { type: "updateClip", clipId, patch: { x: place.x, y: place.y, size: s.markSize, opacity: s.markOpacity } });
  }
  return p;
}
