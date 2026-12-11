import type { Clip } from "../project/model";
import { store, stored } from "./stored";

/** What a saved text style keeps: the letters' look and paragraph, not the words, size or place. */
export const LOOK_KEYS = ["font", "color", "edge", "edgeColor", "edgeSize", "edgeBlur", "glow", "glowColor", "spacing", "align", "leading"] as const;
export type TextLook = Partial<Pick<Clip, (typeof LOOK_KEYS)[number]>>;
export interface SavedStyle {
  id: string;
  name: string;
  look: TextLook;
}

const KEY = "craftora.textStyles";

/** The text styles saved on this PC (Text tab > Save style), oldest first. */
export function savedStyles(): SavedStyle[] {
  try {
    const list: unknown = JSON.parse(stored(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((s): s is SavedStyle => Boolean(s && typeof s.id === "string" && typeof s.name === "string" && s.look)) : [];
  } catch {
    return [];
  }
}

export function keepStyles(list: SavedStyle[]) {
  try {
    store(KEY, JSON.stringify(list));
  } catch {
    /* not kept: they last until the app closes */
  }
}

/** A text's look, every key there (unset ones as undefined), so putting it on another text replaces that one's whole look. */
export const lookOf = (look: TextLook): TextLook => Object.fromEntries(LOOK_KEYS.map((k) => [k, look[k]])) as TextLook;
