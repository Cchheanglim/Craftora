/**
 * What Craftora remembers between runs: projects, finished exports and the save folder.
 * The desktop app keeps them as files in its data folder (src-tauri/src/store.rs); the
 * browser preview uses localStorage instead.
 */
import { invoke } from "@tauri-apps/api/core";
import type { Job } from "../types";
import { isWorkingFile, type Project } from "../project/model";
import { errorText, inDesktopApp } from "./engine";
import { jsonText, store, stored } from "./stored";
import { EMPTY_ORGANIZE, type Organize } from "./libraryOrganize";

/** What the project list shows. */
export interface ProjectEntry {
  id: string;
  name: string;
  /** Milliseconds since 1970. */
  savedAt: number;
  duration: number;
  clips: number;
  /** The first picture in the project (see `MediaSource.thumbnail`). */
  thumbnail?: string;
  /** Made in the Image editor (opens there, and shows as an image in Projects). */
  image?: boolean;
  /** Its file couldn't be read (store.rs): shown so it can be deleted, never opened on its own. */
  broken?: boolean;
}

export interface SavedProject extends ProjectEntry {
  version: 1;
  project: Project;
}

export const DEFAULT_OUTPUT_DIR = "Videos\\Craftora";
const BROWSER_PROJECTS = "craftora.projects";
const BROWSER_HISTORY = "craftora.history";
const FETCH_HISTORY = "craftora.fetchHistory";
const PAUSED_DOWNLOADS = "craftora.pausedDownloads";

const message = errorText;

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw new Error(message(err));
  }
}

function browserRead<T>(key: string, fallback: T): T {
  try {
    const text = lists?.[key] ?? localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

function browserWrite(key: string, value: unknown) {
  const text = jsonText(value);
  try {
    localStorage.setItem(key, text);
  } catch {
    /* storage full or blocked: the browser preview just forgets (the desktop app's file still has it) */
  }
  if (lists && LISTS.includes(key)) {
    lists[key] = text;
    writeList(key, text);
  }
}

/**
 * The lists below (fetch history, Media library and its folders, paused downloads) live in files in the desktop app
 * (store.rs `LISTS`), so a cleared WebView doesn't lose them: read once before the first draw (main.tsx `loadLists`),
 * written at each change. localStorage keeps a copy too, which the browser preview uses and an older Craftora reads.
 */
const LISTS = [FETCH_HISTORY, PAUSED_DOWNLOADS, "craftora.mediaLibrary", "craftora.libraryOrganize"];
/** Null until loaded (or in the browser preview, or when the files couldn't be read): localStorage answers. */
let lists: Record<string, string> | null = null;
/** Each list's newest text not written yet; one write at a time, a list changed meanwhile is written again after. */
const unwritten = new Map<string, string>();
let writing: Promise<void> | null = null;

function writeList(key: string, contents: string) {
  unwritten.set(key, contents);
  writing ??= (async () => {
    // A list set again while it's written goes back to the end of the map, so this loop reaches it.
    for (const [key, contents] of unwritten) {
      unwritten.delete(key);
      await invoke("save_list", { key, contents }).catch((err) => console.error("Couldn't keep a list", key, err));
    }
    writing = null;
  })();
}

/** Whether a list is being written (closing waits for it: `listsWritten`). */
export const listsWriting = () => writing !== null;
export const listsWritten = () => writing ?? Promise.resolve();

export async function loadLists(): Promise<void> {
  if (!inDesktopApp) return;
  try {
    const saved = await invoke<Record<string, string>>("load_lists");
    // The first start with the files: the lists kept so far move in (and stay in the page too).
    for (const key of LISTS) {
      const text = key in saved ? null : localStorage.getItem(key);
      if (text) {
        saved[key] = text;
        writeList(key, text);
      }
    }
    lists = saved;
  } catch (err) {
    // Unread: the page's own copy answers this time, and nothing overwrites the files.
    console.error("Couldn't read Craftora's lists", err);
  }
}

export async function listProjects(): Promise<ProjectEntry[]> {
  if (inDesktopApp) return call<ProjectEntry[]>("list_projects");
  const all = browserRead<Record<string, SavedProject>>(BROWSER_PROJECTS, {});
  return Object.values(all)
    .map(({ id, name, savedAt, duration, clips, thumbnail }) => ({ id, name, savedAt, duration, clips, thumbnail }))
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadProject(id: string): Promise<SavedProject> {
  if (inDesktopApp) {
    const text = await call<string>("load_project", { id });
    try {
      return JSON.parse(text) as SavedProject;
    } catch {
      throw new Error("its file is damaged, so Craftora can't read it. The file stays in Craftora's folder (Settings > About) until you delete the project.");
    }
  }
  const saved = browserRead<Record<string, SavedProject>>(BROWSER_PROJECTS, {})[id];
  if (!saved) throw new Error("That project isn't there any more.");
  return saved;
}

export async function saveProject(saved: SavedProject): Promise<void> {
  if (inDesktopApp) return call("save_project", { id: saved.id, contents: jsonText(saved) });
  browserWrite(BROWSER_PROJECTS, { ...browserRead<Record<string, SavedProject>>(BROWSER_PROJECTS, {}), [saved.id]: saved });
}

/** Packs saved project `id` with its files into `dest` (pack.rs); `missing`: files no longer on this PC, left out. */
export const packProject = (id: string, dest: string) => call<{ files: number; missing: number; bytes: number }>("pack_project", { id, dest });

/** Opens the pack at `path` as saved project `id`, its files put in the save folder's Unpacked projects (pack.rs). */
export const unpackProject = (path: string, id: string) => call<{ id: string; name: string; folder: string; files: number }>("unpack_project", { path, id });

export async function deleteProject(id: string): Promise<void> {
  if (inDesktopApp) return call("delete_project", { id });
  const all = browserRead<Record<string, SavedProject>>(BROWSER_PROJECTS, {});
  delete all[id];
  browserWrite(BROWSER_PROJECTS, all);
}

/** The exports list is there but couldn't be read this time (another program had it): nothing is saved over it. */
let historyUnread = false;

/** Finished exports, newest first. */
export async function loadHistory(): Promise<Job[]> {
  if (!inDesktopApp) return browserRead<Job[]>(BROWSER_HISTORY, []);
  try {
    const jobs = JSON.parse(await call<string>("load_history"));
    return Array.isArray(jobs) ? (jobs as Job[]) : [];
  } catch (err) {
    historyUnread = true;
    console.error("Couldn't read the exports list", err);
    return [];
  }
}

export async function saveHistory(jobs: Job[]): Promise<void> {
  if (historyUnread) return;
  if (inDesktopApp) return call("save_history", { contents: jsonText(jobs) });
  browserWrite(BROWSER_HISTORY, jobs);
}

/** A link fetched before, listed in the sidebar so it can be fetched again. */
export interface FetchEntry {
  url: string;
  title: string;
  thumbnail?: string;
  /** Milliseconds since 1970. */
  fetchedAt: number;
}

export const loadFetchHistory = (): FetchEntry[] => browserRead<FetchEntry[]>(FETCH_HISTORY, []);
export const saveFetchHistory = (entries: FetchEntry[]) => browserWrite(FETCH_HISTORY, entries);

/** A file once imported into a project, remembered for the Media library page. */
export interface LibraryEntry {
  path: string;
  name: string;
  kind: "video" | "audio" | "image";
  /** Seconds; 0 for pictures. */
  duration: number;
  /** An animated GIF: its loop length in seconds. */
  animated?: number;
  /** In the Sound FX tab (meme sounds and effects), not the Audio one. */
  sfx?: boolean;
  /** A small JPEG data URL, when one was made. */
  thumbnail?: string;
  /** Downloaded from this link: added again (here or from Downloads), the file keeps it (`MediaSource.link`). */
  link?: string;
  addedAt: number;
  /** Starred: shown under "Saved", and never dropped to make room. */
  saved?: boolean;
}
const MEDIA_LIBRARY = "craftora.mediaLibrary";
/** About 15 kB each with a picture, so the list stays far below what the window's storage holds. */
export const LIBRARY_LIMIT = 300;
/** The list as last read or saved, the one App holds too: its text, as big again, isn't kept beside it. */
let library: LibraryEntry[] | undefined;
export function loadMediaLibrary(): LibraryEntry[] {
  library ??= browserRead<LibraryEntry[]>(MEDIA_LIBRARY, []).filter((e) => !isWorkingFile(e.path));
  delete lists?.[MEDIA_LIBRARY];
  return library;
}
export function saveMediaLibrary(entries: LibraryEntry[]) {
  library = entries;
  browserWrite(MEDIA_LIBRARY, entries);
  delete lists?.[MEDIA_LIBRARY];
}

const LIBRARY_ORGANIZE = "craftora.libraryOrganize";
export const loadOrganize = (): Organize => {
  const saved = browserRead<Partial<Organize>>(LIBRARY_ORGANIZE, EMPTY_ORGANIZE);
  return saved && typeof saved === "object" ? { ...EMPTY_ORGANIZE, ...saved } : EMPTY_ORGANIZE;
};
export const saveOrganize = (o: Organize) => browserWrite(LIBRARY_ORGANIZE, o);


/** Downloads not finished when Craftora closed, so they wait in the queue next time (their parts stay on disk). */
export const loadPausedDownloads = (): Job[] => browserRead<Job[]>(PAUSED_DOWNLOADS, []);
export const savePausedDownloads = (jobs: Job[]) => browserWrite(PAUSED_DOWNLOADS, jobs);

export async function getOutputDir(): Promise<string> {
  return inDesktopApp ? call<string>("get_output_dir") : DEFAULT_OUTPUT_DIR;
}

const EXPORT_FOLDERS = "craftora.exportFolders";

/** Folders picked in the Export window, newest first (5 at most). */
export function recentFolders(): string[] {
  try {
    const list: unknown = JSON.parse(stored(EXPORT_FOLDERS) ?? "[]");
    return Array.isArray(list) ? list.filter((d): d is string => typeof d === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

/** `dir` to the front of the recent folders (Windows folder names: case doesn't matter). */
export function keepRecentFolder(dir: string): string[] {
  const list = [dir, ...recentFolders().filter((d) => d.toLowerCase() !== dir.toLowerCase())].slice(0, 5);
  store(EXPORT_FOLDERS, JSON.stringify(list));
  return list;
}

/** `null` goes back to the default folder. Returns where exports go now. */
export async function setOutputDir(path: string | null): Promise<string> {
  return inDesktopApp ? call<string>("set_output_dir", { path }) : DEFAULT_OUTPUT_DIR;
}

export async function getDownloadsDir(): Promise<string> {
  return inDesktopApp ? call<string>("get_downloads_dir") : `${DEFAULT_OUTPUT_DIR}\\Downloads`;
}

/** Where finished files go when the save folder can't be used. */
export async function getBackupDir(): Promise<string> {
  return inDesktopApp ? call<string>("get_backup_dir") : DEFAULT_OUTPUT_DIR;
}

export const setBackupDir = (path: string): Promise<string> => call<string>("set_backup_dir", { path });

/** `null` goes back to Downloads in the export folder. Returns where downloads go now. */
export async function setDownloadsDir(path: string | null): Promise<string> {
  return inDesktopApp ? call<string>("set_downloads_dir", { path }) : `${DEFAULT_OUTPUT_DIR}\\Downloads`;
}
