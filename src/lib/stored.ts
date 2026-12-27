import { invoke } from "@tauri-apps/api/core";

/**
 * Craftora's remembered choices (`craftora.<name>` to text, as localStorage kept them): in the desktop app they live in
 * settings.json's `prefs` (store.rs), so they survive updates and a cleared WebView; read once before the first draw
 * (main.tsx `loadStored`). Every change is also written to localStorage, which the browser preview uses and an older
 * Craftora still reads.
 */

// Not engine.ts's: this is read by modules the tests load, where there's no window.
const inDesktopApp = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The layout of `prefs`; a newer one moves older choices over in `loadStored`. */
const VERSION = 1;
/** Data, not choices: kept by lib/storage.ts in localStorage. */
const DATA = new Set(["craftora.projects", "craftora.history", "craftora.fetchHistory", "craftora.pausedDownloads", "craftora.mediaLibrary", "craftora.libraryOrganize"]);

/** Null until loaded (or in the browser preview): localStorage answers. */
let prefs: Record<string, string> | null = null;
/** Saves land in order; changes close together (a slider dragged) are kept as one, a moment after the last. */
let saving = Promise.resolve();
let waiting = 0;

function fromPage(): Record<string, string> {
  const found: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const value = key === null ? null : localStorage.getItem(key);
      if (key?.startsWith("craftora.") && !DATA.has(key) && value !== null) found[key] = value;
    }
  } catch {
    /* none to move */
  }
  return found;
}

function save() {
  window.clearTimeout(waiting);
  waiting = window.setTimeout(() => void flushStored(), 400);
}

/** Whether a change is waiting to be kept (closing waits for it: `flushStored`). */
export const storedWaiting = () => waiting !== 0;

/** Keeps a waiting change now. */
export function flushStored(): Promise<void> {
  if (!waiting) return saving;
  window.clearTimeout(waiting);
  waiting = 0;
  const copy = { ...prefs };
  saving = saving.then(() => invoke<void>("save_prefs", { version: VERSION, prefs: copy })).catch((err) => console.error("Couldn't keep the settings", err));
  return saving;
}

/**
 * `value` as JSON for a file in Craftora's folder (store.rs). Half an emoji, left where a long text was cut, becomes "�":
 * store.rs can't read it, and the project couldn't be saved any more.
 */
export const jsonText = (value: unknown): string =>
  // JSON.stringify writes only a lone half as \ud83d; a backslash someone typed comes doubled, and is passed over.
  JSON.stringify(value).replace(/\\\\|\\ud[89a-f][0-9a-f]{2}/g, (found) => (found === "\\\\" ? found : "\ufffd"));

export async function loadStored(): Promise<void> {
  if (!inDesktopApp) return;
  try {
    const saved = await invoke<{ version: number; prefs: Record<string, unknown> }>("load_prefs");
    if (saved.version < 1) {
      // The first start that keeps them in the file: the choices made so far move in (and stay in the page too).
      prefs = fromPage();
      save();
      return;
    }
    prefs = Object.fromEntries(Object.entries(saved.prefs).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch (err) {
    // Unread: the page's own copy answers this time, and nothing overwrites the file.
    console.error("Couldn't read the settings", err);
  }
}

export function stored(key: string): string | null {
  if (prefs) return prefs[key] ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `value` under `key` (null forgets it). */
export function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* the file still has it */
  }
  if (!prefs) return;
  if (value === null) delete prefs[key];
  else prefs[key] = value;
  save();
}
