import { store, stored } from "./stored";

/**
 * The look (Settings → Look): a colour (Dark, the default, or Light; owner 2026-12-17 took out Craftora red) and whether panels are see-through
 * glass (styles/themes.css), and whether it follows Windows' light and dark. Remembered on this PC.
 */
export type Colour = "dark" | "light";
export interface Theme {
  colour: Colour;
  glass: boolean;
  /** Light while Windows is light, `colour` (a dark one) while it's dark. */
  followWindows: boolean;
}

const COLOUR_KEY = "craftora.colour";
const GLASS_KEY = "craftora.glass";
const FOLLOW_KEY = "craftora.followWindows";
/** Windows' own light or dark (Settings > Personalization > Colors), live. */
export const windowsLight = matchMedia("(prefers-color-scheme: light)");
/** Before Colour + Glass: "classic", "dark" (dark glass) or "light" (light glass). */
const OLD_KEY = "craftora.theme";

export function savedTheme(): Theme {
  try {
    const colour = stored(COLOUR_KEY);
    // "red" and "lively" were the two dark ones before 2026-12-17: both are Dark now.
    if (colour) return { colour: colour === "light" ? "light" : "dark", glass: stored(GLASS_KEY) === "1", followWindows: stored(FOLLOW_KEY) === "1" };
    const old = stored(OLD_KEY);
    if (old === "dark") return { colour: "dark", glass: true, followWindows: false };
    if (old === "light") return { colour: "light", glass: true, followWindows: false };
  } catch {
    /* the default look */
  }
  return { colour: "dark", glass: false, followWindows: false };
}

/** Puts `theme` on the page; with `smooth`, colours and corners ease over instead of jumping. */
export function applyTheme(theme: Theme, smooth = false) {
  const root = document.documentElement;
  if (smooth) {
    root.classList.add("is-retheming");
    window.setTimeout(() => root.classList.remove("is-retheming"), 700);
  }
  const colour = theme.followWindows && windowsLight.matches ? "light" : theme.colour;
  if (colour === "dark") delete root.dataset.colour;
  else root.dataset.colour = colour;
  // data-theme is the glass (themes.css): light glass with Light, dark glass with Dark.
  if (theme.glass) root.dataset.theme = colour === "light" ? "light" : "dark";
  else delete root.dataset.theme;
}

export function saveTheme(theme: Theme) {
  try {
    store(COLOUR_KEY, theme.colour);
    store(GLASS_KEY, theme.glass ? "1" : "0");
    store(FOLLOW_KEY, theme.followWindows ? "1" : null);
  } catch {
    /* the look still changes for this session */
  }
}
