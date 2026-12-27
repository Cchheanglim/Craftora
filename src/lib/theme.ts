import { store, stored } from "./stored";

/**
 * Settings → Appearance: the look (how the app is laid out: styles/looks.css), a colour (Dark, the default, or Light;
 * owner 2026-12-17 took out Craftora red), whether panels are see-through glass (styles/themes.css), and whether it
 * follows Windows' light and dark. Remembered on this PC.
 */
export type Colour = "dark" | "light";
/** The first is the one Craftora comes with (owner 2026-12-27); Classic is how it looked before. */
export const LOOKS = ["blocks", "black", "grey", "left", "classic"] as const;
export type Look = (typeof LOOKS)[number];
export interface Theme {
  look: Look;
  colour: Colour;
  glass: boolean;
  /** Light while Windows is light, `colour` (a dark one) while it's dark. */
  followWindows: boolean;
}

const LOOK_KEY = "craftora.look";
const COLOUR_KEY = "craftora.colour";
const GLASS_KEY = "craftora.glass";
const FOLLOW_KEY = "craftora.followWindows";
/** Windows' own light or dark (Settings > Personalization > Colors), live. */
export const windowsLight = matchMedia("(prefers-color-scheme: light)");
/** Before Colour + Glass: "classic", "dark" (dark glass) or "light" (light glass). */
const OLD_KEY = "craftora.theme";

export function savedTheme(): Theme {
  let look: Look = LOOKS[0];
  try {
    look = LOOKS.find((id) => id === stored(LOOK_KEY)) ?? look;
    const colour = stored(COLOUR_KEY);
    // "red" and "lively" were the two dark ones before 2026-12-17: both are Dark now.
    if (colour) return { look, colour: colour === "light" ? "light" : "dark", glass: stored(GLASS_KEY) === "1", followWindows: stored(FOLLOW_KEY) === "1" };
    const old = stored(OLD_KEY);
    if (old === "dark") return { look, colour: "dark", glass: true, followWindows: false };
    if (old === "light") return { look, colour: "light", glass: true, followWindows: false };
  } catch {
    /* the default look */
  }
  return { look, colour: "dark", glass: false, followWindows: false };
}

/** Puts `theme` on the page; with `smooth`, colours and corners ease over instead of jumping. */
export function applyTheme(theme: Theme, smooth = false) {
  const root = document.documentElement;
  if (smooth) {
    root.classList.add("is-retheming");
    window.setTimeout(() => root.classList.remove("is-retheming"), 700);
  }
  if (theme.look === "classic") delete root.dataset.look;
  else root.dataset.look = theme.look;
  const colour = theme.followWindows && windowsLight.matches ? "light" : theme.colour;
  if (colour === "dark") delete root.dataset.colour;
  else root.dataset.colour = colour;
  // data-theme is the glass (themes.css): light glass with Light, dark glass with Dark.
  if (theme.glass) root.dataset.theme = colour === "light" ? "light" : "dark";
  else delete root.dataset.theme;
}

export function saveTheme(theme: Theme) {
  try {
    store(LOOK_KEY, theme.look);
    store(COLOUR_KEY, theme.colour);
    store(GLASS_KEY, theme.glass ? "1" : "0");
    store(FOLLOW_KEY, theme.followWindows ? "1" : null);
  } catch {
    /* the look still changes for this session */
  }
}
