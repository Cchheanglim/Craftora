import type { ExportSettings, ImageContainer } from "../types";
import type { Brand } from "../components/BrandIcon";
import { store, stored } from "./stored";

/** What an export preset sets: the file type, its quality, the size and see-through. Enhance and AI sharpen stay as they are. */
export type ExportLook = Pick<ExportSettings, "imageContainer" | "imageQuality" | "imageScale" | "imageWidth" | "transparent">;

export interface ExportPreset {
  id: string;
  name: string;
  look: ExportLook;
  brands?: Brand[];
}

/** Ready-made: the width each site shows a picture at (smaller pictures stay as they are). */
export const EXPORT_PRESETS: ExportPreset[] = [
  { id: "instagram", name: "Instagram", brands: ["instagram"], look: { imageContainer: "jpg", imageQuality: 90, imageWidth: 1080 } },
  { id: "facebook", name: "Facebook", brands: ["facebook"], look: { imageContainer: "jpg", imageQuality: 90, imageWidth: 2048 } },
  { id: "x", name: "X", brands: ["x"], look: { imageContainer: "jpg", imageQuality: 90, imageWidth: 1600 } },
  { id: "pinterest", name: "Pinterest", brands: ["pinterest"], look: { imageContainer: "jpg", imageQuality: 90, imageWidth: 1000 } },
  { id: "website", name: "Website", look: { imageContainer: "webp", imageQuality: 80, imageWidth: 1920 } },
  { id: "email", name: "Email", look: { imageContainer: "jpg", imageQuality: 80, imageWidth: 1200 } },
  { id: "print", name: "Print", look: { imageContainer: "tiff", imageScale: 1 } },
  { id: "sticker", name: "Logo or sticker", look: { imageContainer: "png", imageScale: 1, transparent: true } },
];

const KEY = "craftora.exportPresets";
const TYPES: ImageContainer[] = ["png", "jpg", "webp", "bmp", "tiff", "gif"];

/** The settings as a preset keeps them: every field, defaults filled in, the ones that can't apply left out. */
export function lookOf(settings: ExportLook): ExportLook {
  const type = settings.imageContainer ?? "png";
  return {
    imageContainer: type,
    imageQuality: type === "jpg" || type === "webp" ? (settings.imageQuality ?? 95) : undefined,
    imageWidth: settings.imageWidth || undefined,
    imageScale: settings.imageWidth ? undefined : (settings.imageScale ?? 1),
    transparent: type !== "jpg" && type !== "bmp" && Boolean(settings.transparent),
  };
}

/** Whether the export window is set as `preset` says. */
export function sameLook(settings: ExportLook, preset: ExportLook): boolean {
  return JSON.stringify(lookOf(settings)) === JSON.stringify(lookOf(preset));
}

/** The settings that put `preset` on: every field, so nothing of the last one stays. */
export function applyLook(preset: ExportLook): ExportLook {
  const { imageQuality, ...look } = lookOf(preset);
  // A type without a quality leaves the slider where it was; a width keeps 1× under it for when it's taken off.
  return { ...look, imageScale: look.imageScale ?? 1, ...(imageQuality !== undefined && { imageQuality }) };
}

/** The export presets saved on this PC, oldest first. */
export function savedExportPresets(): ExportPreset[] {
  try {
    const list: unknown = JSON.parse(stored(KEY) ?? "[]");
    return Array.isArray(list)
      ? list.filter((p): p is ExportPreset => Boolean(p && typeof p.id === "string" && typeof p.name === "string" && p.look && TYPES.includes(p.look.imageContainer)))
      : [];
  } catch {
    return [];
  }
}

export function keepExportPresets(list: ExportPreset[]) {
  try {
    store(KEY, JSON.stringify(list));
  } catch {
    /* not kept: they last until the app closes */
  }
}
