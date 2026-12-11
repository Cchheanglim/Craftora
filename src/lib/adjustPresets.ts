import type { Adjust } from "../project/effects";
import { store, stored } from "./stored";

/** An Adjust preset saved on this PC (Adjust tab > Save): the sliders' values, Enhance left out. */
export interface SavedPreset {
  id: string;
  name: string;
  adjust: Adjust;
}

const KEY = "craftora.adjustPresets";

/** The Adjust presets saved on this PC, oldest first. */
export function savedPresets(): SavedPreset[] {
  try {
    const list: unknown = JSON.parse(stored(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is SavedPreset => Boolean(p && typeof p.id === "string" && typeof p.name === "string" && p.adjust && typeof p.adjust === "object")) : [];
  } catch {
    return [];
  }
}

export function keepPresets(list: SavedPreset[]) {
  try {
    store(KEY, JSON.stringify(list));
  } catch {
    /* not kept: they last until the app closes */
  }
}
