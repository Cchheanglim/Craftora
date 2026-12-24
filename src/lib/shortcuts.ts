import { store, stored } from "./stored";

/**
 * Every keyboard shortcut, in one list: Settings → Shortcuts shows and changes it, a test checks it has no clashes.
 * App.tsx's key handler asks `pressed(e, id)`, so a changed key works wherever the old one did; the `fixed` ones are
 * handled inside their own part (the search box, the Image editor's zoom) and keep their keys.
 */

/** Where a shortcut works: everywhere, or only in one editor. */
export type ShortcutScope = "app" | "video" | "image";

export interface Shortcut {
  id: string;
  /** Its keys as shown, such as "Ctrl+Shift+N"; more than one when either works. */
  keys: string[];
  label: string;
  group: string;
  scope: ShortcutScope;
  /** The same keys do something else here; this says when this one happens (not a clash). */
  when?: string;
  /** Handled inside its own part of Craftora: shown, not changeable. */
  fixed?: boolean;
}

const s = (id: string, group: string, scope: ShortcutScope, keys: string | string[], label: string, when?: string, fixed?: boolean): Shortcut => ({
  id,
  keys: Array.isArray(keys) ? keys : [keys],
  label,
  group,
  scope,
  when,
  fixed,
});

export const SHORTCUTS: Shortcut[] = [
  s("undo", "Everywhere", "app", "Ctrl+Z", "Undo"),
  s("redo", "Everywhere", "app", ["Ctrl+Y", "Ctrl+Shift+Z"], "Redo"),
  s("search", "Everywhere", "app", "Ctrl+K", "Search actions", undefined, true),
  s("fullscreen", "Everywhere", "app", "F11", "Full screen"),

  s("play", "Video editor", "video", "Space", "Play or pause"),
  s("split", "Video editor", "video", "S", "Split at the playhead"),
  s("addText", "Video editor", "video", "T", "Add text"),
  s("mark", "Video editor", "video", "M", "Add or remove a marker at the playhead"),
  s("trimStart", "Video editor", "video", "I", "Trim the clip's start to the playhead"),
  s("trimEnd", "Video editor", "video", "O", "Trim the clip's end to the playhead"),
  s("deleteClip", "Video editor", "video", ["Delete", "Backspace"], "Delete the picked clips"),
  s("copyClip", "Video editor", "video", "Ctrl+C", "Copy the picked clips"),
  s("cutClip", "Video editor", "video", "Ctrl+X", "Cut the picked clips"),
  s("pasteClip", "Video editor", "video", "Ctrl+V", "Paste"),
  s("duplicateClip", "Video editor", "video", "Ctrl+D", "Duplicate the picked clips"),
  s("pickAll", "Video editor", "video", "Ctrl+A", "Pick every clip"),
  s("groupClips", "Video editor", "video", "Ctrl+G", "Group the picked clips"),
  s("ungroupClips", "Video editor", "video", "Ctrl+Shift+G", "Ungroup the picked clips"),
  s("seekStep", "Video editor", "video", ["Left", "Right"], "Back or forward 5 seconds"),
  s("seekFrame", "Video editor", "video", ["Shift+Left", "Shift+Right"], "Back or forward one frame"),
  s("volume", "Video editor", "video", ["Up", "Down"], "Volume up or down"),
  s("seekEnds", "Video editor", "video", ["Home", "End"], "Go to the start or the end"),
  s("fitTimeline", "Video editor", "video", "Shift+Z", "Fit the whole timeline in view"),
  s("queue", "Video editor", "video", "Ctrl+Enter", "Add to the export queue"),
  s("previewFull", "Video editor", "video", "F", "Full-screen preview"),
  s("importFiles", "Video editor", "video", "Ctrl+O", "Import files"),
  s("leftPanel", "Video editor", "video", "Ctrl+B", "Show or hide the left panel"),
  s("rightPanel", "Video editor", "video", "Ctrl+Alt+B", "Show or hide the right panel"),
  s("unpick", "Video editor", "video", "Escape", "Unpick the clips", undefined, true),

  s("tool.move", "Image editor tools", "image", "V", "Move"),
  s("tool.hand", "Image editor tools", "image", "H", "Hand"),
  s("tool.marquee", "Image editor tools", "image", "M", "Rectangle select"),
  s("tool.ellipse", "Image editor tools", "image", "Shift+M", "Ellipse select"),
  s("tool.lasso", "Image editor tools", "image", "L", "Lasso"),
  s("tool.polygon", "Image editor tools", "image", "Shift+L", "Polygon lasso"),
  s("tool.wand", "Image editor tools", "image", "W", "Magic wand"),
  s("tool.text", "Image editor tools", "image", "T", "Text"),
  s("tool.shapes", "Image editor tools", "image", "U", "Shapes"),
  s("tool.brush", "Image editor tools", "image", "B", "Brush"),
  s("tool.eraser", "Image editor tools", "image", "E", "Eraser"),
  s("tool.heal", "Image editor tools", "image", "J", "Spot healing brush"),
  s("tool.healbrush", "Image editor tools", "image", "Shift+J", "Healing brush"),
  s("tool.clone", "Image editor tools", "image", "S", "Clone stamp"),
  s("tool.retouch", "Image editor tools", "image", "R", "Blur, Sharpen or Smudge (the one used last)"),
  s("tool.retouchNext", "Image editor tools", "image", "Shift+R", "The next of Blur, Sharpen and Smudge"),
  s("tool.bucket", "Image editor tools", "image", "G", "Paint bucket"),
  s("tool.gradient", "Image editor tools", "image", "Shift+G", "Gradient"),
  s("tool.eyedropper", "Image editor tools", "image", "I", "Eyedropper"),
  s("tool.crop", "Image editor tools", "image", "C", "Crop"),
  s("brushSize", "Image editor tools", "image", ["[", "]"], "Brush smaller or bigger"),
  s("swapColours", "Image editor tools", "image", "X", "Swap the foreground and background colours"),
  s("defaultColours", "Image editor tools", "image", "D", "Black and white colours"),

  s("newImage", "Image editor", "image", "Ctrl+N", "New image"),
  s("openPhoto", "Image editor", "image", "Ctrl+O", "Open a photo"),
  s("newLayer", "Image editor", "image", "Ctrl+Shift+N", "New empty layer"),
  s("viaCopy", "Image editor", "image", "Ctrl+J", "New layer via copy", "with a selection"),
  s("duplicateLayer", "Image editor", "image", "Ctrl+J", "Duplicate layer", "without a selection"),
  s("viaCut", "Image editor", "image", "Ctrl+Shift+J", "New layer via cut"),
  s("mergeDown", "Image editor", "image", "Ctrl+E", "Merge down"),
  s("mergeVisible", "Image editor", "image", "Ctrl+Shift+E", "Merge visible layers"),
  s("group", "Image editor", "image", "Ctrl+G", "Group layers"),
  s("ungroup", "Image editor", "image", "Ctrl+Shift+G", "Ungroup layers"),
  s("clippingMask", "Image editor", "image", "Ctrl+Alt+G", "Create or release a clipping mask"),
  s("layerOrder", "Image editor", "image", ["Ctrl+]", "Ctrl+["], "Move the layer up or down"),
  s("imageSize", "Image editor", "image", "Ctrl+Alt+I", "Image size"),
  s("canvasSize", "Image editor", "image", "Ctrl+Alt+C", "Canvas size"),
  s("invertMask", "Image editor", "image", "Ctrl+I", "Invert the layer mask"),
  s("selectAll", "Image editor", "image", "Ctrl+A", "Select all"),
  s("deselect", "Image editor", "image", "Ctrl+D", "Deselect"),
  s("reselect", "Image editor", "image", "Ctrl+Shift+D", "Reselect"),
  s("invertSelection", "Image editor", "image", "Ctrl+Shift+I", "Invert the selection"),
  s("feather", "Image editor", "image", "Shift+F6", "Feather the selection"),
  s("clearSelection", "Image editor", "image", ["Delete", "Backspace"], "Clear the selection's pixels", "with a selection"),
  s("deleteLayer", "Image editor", "image", ["Delete", "Backspace"], "Delete the layer", "without a selection"),
  s("fillForeground", "Image editor", "image", "Alt+Backspace", "Fill with the foreground colour"),
  s("fillBackground", "Image editor", "image", "Ctrl+Backspace", "Fill with the background colour"),
  s("rulers", "Image editor", "image", "Ctrl+R", "Rulers"),
  s("grid", "Image editor", "image", "Ctrl+'", "Grid"),
  s("guides", "Image editor", "image", "Ctrl+;", "Guides"),
  s("lockGuides", "Image editor", "image", "Ctrl+Alt+;", "Lock guides"),
  s("snap", "Image editor", "image", "Ctrl+Shift+;", "Snap"),
  s("zoom", "Image editor", "image", ["Ctrl++", "Ctrl+-"], "Zoom in or out", undefined, true),
  s("zoomFit", "Image editor", "image", "Ctrl+0", "Zoom to fit", undefined, true),
  s("panels", "Image editor", "image", "Tab", "Show or hide the panels", undefined, true),
  s("copyLayer", "Image editor", "image", "Ctrl+C", "Copy the layer, or its selected part"),
  s("cutLayer", "Image editor", "image", "Ctrl+X", "Cut the layer, or its selected part"),
  s("pasteLayer", "Image editor", "image", "Ctrl+V", "Paste"),
];

/**
 * Pairs of shortcuts whose keys collide: the same key in the same place, or one that works everywhere and one in an
 * editor. Two that say `when` they act (Ctrl+J with or without a selection) take turns, so they don't count.
 */
export function clashes(list: readonly Shortcut[] = SHORTCUTS): [Shortcut, Shortcut, string][] {
  const found: [Shortcut, Shortcut, string][] = [];
  const overlap = (a: ShortcutScope, b: ShortcutScope) => a === b || a === "app" || b === "app";
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (!overlap(a.scope, b.scope) || (a.when && b.when)) continue;
      const key = a.keys.find((k) => b.keys.some((other) => other.toLowerCase() === k.toLowerCase()));
      if (key) found.push([a, b, key]);
    }
  return found;
}

/** Keys changed in Settings → Shortcuts, by id; each the same length as the shortcut's own `keys`. */
const CHANGED = "craftora.shortcuts";
let read: { text: string | null; keys: Record<string, string[]> } = { text: null, keys: {} };

function changed(): Record<string, string[]> {
  const text = stored(CHANGED);
  if (text !== read.text) {
    let keys: Record<string, string[]> = {};
    try {
      const saved: unknown = JSON.parse(text ?? "{}");
      if (saved && typeof saved === "object") keys = saved as Record<string, string[]>;
    } catch {
      /* the defaults */
    }
    read = { text, keys };
  }
  return read.keys;
}

/** The shortcut's keys now: changed ones, or its own. */
export function keysOf(id: string): string[] {
  const own = SHORTCUTS.find((k) => k.id === id)?.keys ?? [];
  const mine = changed()[id];
  return Array.isArray(mine) && mine.length === own.length && mine.every((k) => typeof k === "string") ? mine : own;
}

/** The whole list with the changed keys. */
export const shortcutsNow = (): Shortcut[] => SHORTCUTS.map((k) => ({ ...k, keys: keysOf(k.id) }));

/** Changes the shortcut's keys (null: back to its own). */
export function setKeys(id: string, keys: string[] | null) {
  const next = { ...changed() };
  if (keys) next[id] = keys;
  else delete next[id];
  store(CHANGED, Object.keys(next).length ? JSON.stringify(next) : null);
}

/** Every shortcut back to its own keys. */
export const resetKeys = () => store(CHANGED, null);

const NAMED: Record<string, string> = {
  " ": "Space",
  arrowleft: "Left",
  arrowright: "Right",
  arrowup: "Up",
  arrowdown: "Down",
  escape: "Escape",
  enter: "Enter",
  tab: "Tab",
  delete: "Delete",
  backspace: "Backspace",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
};
// Digits and punctuation by the key's place, so Shift+; is ";" with Shift (its `key` is ":").
const CODES: Record<string, string> = { Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Backquote: "`" };

/** A key press as the list writes it, such as "Ctrl+Shift+;" (null for a modifier on its own). */
export function comboOf(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | null {
  const key = e.key?.toLowerCase();
  if (!key || ["control", "shift", "alt", "meta", "os"].includes(key)) return null;
  // Letters as the keyboard types them (an AZERTY A is A), or by place where it types another alphabet's letter.
  const name = /^[a-z]$/.test(key)
    ? key.toUpperCase()
    : /^Key[A-Z]$/.test(e.code) && !/^[\x20-\x7e]$/.test(key)
      ? e.code.slice(3)
      : /^Digit\d$/.test(e.code)
        ? e.code.slice(5)
        : (CODES[e.code] ?? NAMED[key] ?? (/^f\d{1,2}$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : null));
  if (!name) return null;
  return [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", name].filter(Boolean).join("+");
}

/** Which of the shortcut's keys `e` is (0 for the first; Left/Right: back or forward), or -1. */
export function pressedIndex(e: KeyboardEvent, id: string): number {
  const combo = comboOf(e)?.toLowerCase();
  return combo ? keysOf(id).findIndex((k) => k.toLowerCase() === combo) : -1;
}

export const pressed = (e: KeyboardEvent, id: string) => pressedIndex(e, id) >= 0;

/**
 * A key as a menu or tool tip writes it ("Ctrl E", "Ctrl+Shift+N"), as it is now: the changed key of the shortcut that
 * comes with it. shortcut: the first shortcut with that key wins (Ctrl+V is the video and the Image editor's Paste);
 * give menus ids when two of them change differently.
 */
export function shownKeys(keys: string, scope?: ShortcutScope): string {
  const own = keys.trim().replace(/ +/g, "+").toLowerCase();
  // In one editor, its own shortcuts first (T is the video editor's Add text and the Image editor's Text tool).
  const order = scope ? [...SHORTCUTS.filter((k) => k.scope === scope), ...SHORTCUTS.filter((k) => k.scope !== scope)] : SHORTCUTS;
  for (const k of order) {
    const at = k.keys.findIndex((key) => key.toLowerCase() === own);
    if (at >= 0) return keysOf(k.id)[at];
  }
  return keys;
}

/** Keys Windows or the window keep for themselves: never given to a shortcut. */
export const RESERVED = new Set(["Alt+F4", "F5", "Ctrl+F5", "Ctrl+Shift+R", "Escape", "Tab", "Alt+Tab", "Ctrl+Alt+Delete"]);

/**
 * Why `keys` can't be slot `at` of shortcut `id` (null: it can): kept by Windows, or already another shortcut's where
 * both work.
 */
export function refusal(id: string, at: number, keys: string): string | null {
  if (RESERVED.has(keys)) return `${keys} is kept by Windows or Craftora's window.`;
  const list = shortcutsNow().map((k) => (k.id === id ? { ...k, keys: k.keys.map((old, i) => (i === at ? keys : old)) } : k));
  const clash = clashes(list).find(([a, b]) => a.id === id || b.id === id);
  if (!clash) return null;
  const other = clash[0].id === id ? clash[1] : clash[0];
  return `${keys} is already ${other.label} (${other.group}).`;
}
