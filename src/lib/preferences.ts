import { useSyncExternalStore } from "react";
import type { SpeechModelId } from "./engine";
import { store, stored } from "./stored";

/** Settings → Preferences: small on/off choices, remembered on this PC. */
export type Preference = "finishSound" | "importToTimeline" | "captionsOnGpu" | "lightPlayback" | "showCat" | "imageEnhance" | "imageAi" | "fxFromAnywhere" | "imageRulers" | "imageGuides" | "imageGuidesLocked" | "imageSnap" | "imageGrid" | "imageSmartGuides" | "imageAutoSelect" | "notifyWindows" | "exportOnGpu" | "startOnHome" | "lessMotion" | "timelineSnap" | "homePets" | "petsInBackground";

const DEFAULTS: Record<Preference, boolean> = {
  // Craftora's sound when a download or export finishes (off unless turned on: owner 2026-12-18).
  finishSound: false,
  // A Windows notification when a download or export finishes or fails while Craftora isn't in front.
  notifyWindows: true,
  // Files imported from this PC go straight onto the timeline (else they wait under In this project).
  importToTimeline: false,
  // The editor plays heavy videos from a small copy (lib/lightCopy.ts).
  lightPlayback: true,
  // whisper uses the graphics card when there is one (speech.rs); off: the processor only.
  captionsOnGpu: true,
  // Fast exports use the graphics card's encoder when there is one (encoders.rs reads it from settings.json); off: the processor.
  exportOnGpu: true,
  // Craftora's pixel cat in the GIFs tab (Mascot.tsx).
  showCat: true,
  // Export picture: Enhance colours and AI sharpen, the last choice kept.
  imageEnhance: false,
  imageAi: false,
  // The editor's GIFs and Sound FX tabs: off, only the Media library's GIFs and Sound FX tabs; on, any GIF or sound.
  fxFromAnywhere: false,
  // Image editor: View > Rulers (Ctrl+R).
  imageRulers: true,
  // View > Guides (Ctrl+;) and Lock guides (Ctrl+Alt+;).
  imageGuides: true,
  imageGuidesLocked: false,
  // View > Snap (Ctrl+Shift+;): dragged layers snap to the picture's edges and middle and to the guides.
  imageSnap: true,
  // View > Grid (Ctrl+').
  imageGrid: false,
  // View > Smart guides: dragged layers line up with the other layers too, a magenta line showing where.
  imageSmartGuides: true,
  // The Move tool's Auto-select: a click on the picture picks the layer under it (off: dragging moves the picked one).
  imageAutoSelect: true,  // Craftora opens on Home; off: straight into the last saved project (App's start).
  startOnHome: true,
  // Sliding and fading stops on top of Windows' own "animation effects" switch (base.css, `lessMotion()`).
  lessMotion: false,
  // Timeline clips, trims and the playhead jump to cuts, clip edges and the playhead when near (TimelineEditor `snap`).
  timelineSnap: true,
  // The pixel pets along the top bar (PetBar.tsx), and whether they go on while another program is in front.
  homePets: true,
  petsInBackground: true,
};

export function preference(name: Preference): boolean {
  try {
    const saved = stored(`craftora.${name}`);
    return saved === null ? DEFAULTS[name] : saved === "1";
  } catch {
    return DEFAULTS[name];
  }
}

/** Back to how Craftora comes (Settings → Reset to defaults). */
export function resetPreference(name: Preference) {
  setPreference(name, DEFAULTS[name]);
}

/** Keeps the choice and tells whoever shows it (App's Image editor View states hear a change made in Settings). */
export function setPreference(name: Preference, on: boolean) {
  try {
    store(`craftora.${name}`, on ? "1" : "0");
  } catch {
    /* not saved: the default stays */
  }
  if (name === "lessMotion") showMotion();
  window.dispatchEvent(new CustomEvent<{ name: Preference; on: boolean }>("craftora:preference", { detail: { name, on } }));
}

function onPreference(changed: () => void) {
  window.addEventListener("craftora:preference", changed);
  return () => window.removeEventListener("craftora:preference", changed);
}

/** `preference` for a component: it draws again when the choice changes, wherever that was. */
export const usePreference = (name: Preference): boolean => useSyncExternalStore(onPreference, () => preference(name));

/** Settings > Appearance "Less movement", or Windows' animation switch off: no sliding, fading or moving pictures. */
export const lessMotion = () => preference("lessMotion") || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Puts Settings' "Less movement" on the page (base.css `.less-motion`); at start and when it changes. */
export function showMotion() {
  document.documentElement.classList.toggle("less-motion", preference("lessMotion"));
}

/** Smallest first. */
export const SPEECH_MODELS: readonly SpeechModelId[] = ["base", "small", "medium", "turbo"];

/** The speech model picked for captions from the sound; null until one is picked (the first time asks). */
export function captionsModel(): SpeechModelId | null {
  try {
    const saved = stored("craftora.captionsModel");
    return SPEECH_MODELS.find((m) => m === saved) ?? null;
  } catch {
    return null;
  }
}

export function setCaptionsModel(model: SpeechModelId) {
  try {
    store("craftora.captionsModel", model);
  } catch {
    /* not saved: the next time asks again */
  }
}

/** What each speech model is like, for picking one (measured on 100 s of sound, speech.rs). */
export const SPEECH_MODEL_INFO: Record<SpeechModelId, { name: string; advice: string }> = {
  base: { name: "Base", advice: "Quick on any PC. Makes more mistakes with accents, noise and languages other than English." },
  small: { name: "Small", advice: "Better words, still quick with a graphics card. About 3 times slower than Base on the processor alone." },
  medium: { name: "Medium", advice: "Fewer mistakes again. Slow without a graphics card." },
  turbo: { name: "Large v3 Turbo", advice: "The best words, in the most languages. Needs a graphics card: on the processor alone it's very slow." },
};

/** Languages whisper can be told the sound is in (codes it takes); "auto" lets it find out. */
export const CAPTION_LANGUAGES: { code: string; name: string }[] = [
  { code: "auto", name: "Find the language" },
  { code: "en", name: "English" },
  { code: "km", name: "Khmer" },
  { code: "vi", name: "Vietnamese" },
  { code: "my", name: "Burmese" },
  { code: "zh", name: "Chinese" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
  { code: "id", name: "Indonesian" },
  { code: "ms", name: "Malay" },
  { code: "tl", name: "Filipino" },
  { code: "hi", name: "Hindi" },
  { code: "ar", name: "Arabic" },
  { code: "tr", name: "Turkish" },
  { code: "ru", name: "Russian" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "es", name: "Spanish" },
  { code: "pt", name: "Portuguese" },
  { code: "it", name: "Italian" },
];

/** The language captions from the sound are made in: a `CAPTION_LANGUAGES` code, "auto" at first. */
export function captionsLanguage(): string {
  try {
    const saved = stored("craftora.captionsLanguage");
    return CAPTION_LANGUAGES.some((l) => l.code === saved) ? (saved as string) : "auto";
  } catch {
    return "auto";
  }
}

export function setCaptionsLanguage(code: string) {
  try {
    store("craftora.captionsLanguage", code);
  } catch {
    /* not saved: "auto" stays */
  }
}
