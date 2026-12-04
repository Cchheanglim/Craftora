/**
 * Stabilize in the preview. The page can't steady a picture as it plays, so for a file on this PC FFmpeg makes a
 * steadied copy of the part the clip uses, once (local.rs `steady_video`; the whole file when that's most of it), and
 * the preview plays that in its place. The export uses the same copy (project.rs), so both show the same picture.
 */
import { useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, inDesktopApp, playableFile } from "./engine";

/** A steadied copy: its address and path once made, with the part of the file it holds (`from`..`to`: the copy starts
 * at `from`), how far along before, or why it couldn't be made. */
export interface SteadyCopy {
  url?: string;
  path?: string;
  from?: number;
  to?: number;
  percent?: number;
  error?: string;
}
interface Wanted {
  id: string;
  path: string;
  level: number;
  /** The part of the file the clip uses. */
  start: number;
  end: number;
}
const copies = new Map<string, SteadyCopy>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const copyKey = (path: string, level: number, start: number, end: number) => [path, level, start.toFixed(3), end.toFixed(3)].join("\n");
const keyOf = (w: Wanted) => copyKey(w.path, w.level, w.start, w.end);
const changed = () => listeners.forEach((l) => l());
/** Copies made, by file and level: the narrowest that holds a clip's part plays at once (after a split, a trim
 * inwards) until Rust names the one the export will use (also the narrowest, from every copy on disk). */
const made: { path: string; level: number; copy: Required<Pick<SteadyCopy, "url" | "path" | "from" | "to">> }[] = [];
const covering = (w: Wanted) =>
  made
    .filter((m) => m.path === w.path && m.level === w.level && m.copy.from <= w.start + 1e-3 && w.end <= m.copy.to + 1e-3)
    .sort((a, b) => a.copy.to - a.copy.from - (b.copy.to - b.copy.from))[0]?.copy;

if (inDesktopApp)
  void listen<{ path: string; level: number; start: number; end: number; percent: number }>("steady-progress", ({ payload: p }) => {
    const key = copyKey(p.path, p.level, p.start, p.end);
    if (copies.get(key)?.url) return;
    copies.set(key, { percent: p.percent });
    changed();
  });

function ask(w: Wanted) {
  const key = keyOf(w);
  if (asked.has(key)) return;
  asked.add(key);
  copies.set(key, { percent: 0 });
  invoke<{ path: string; from: number; to: number }>("steady_video", { path: w.path, level: w.level, start: w.start, end: w.end })
    .then(async (c) => ({ ...c, url: await playableFile(c.path) }))
    .then(
      (copy) => {
        copies.set(key, copy);
        made.push({ path: w.path, level: w.level, copy });
      },
      (err) => {
        // Asked again next time (the file may be back, or the problem gone).
        asked.delete(key);
        copies.set(key, { error: errorText(err) });
      },
    )
    .finally(changed);
}

/**
 * Each steadied clip's copy (`items`: steadied clips of files on this PC). A new part is asked for once trimming has
 * rested a moment, so dragging a clip's edge doesn't start a copy for every step.
 */
export function useSteadyCopies(items: Wanted[]): Map<string, SteadyCopy | undefined> {
  const [, render] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(render);
    return () => {
      listeners.delete(render);
    };
  }, []);
  const signature = items.map(keyOf).join("\t");
  useEffect(() => {
    if (!items.length) return;
    const timer = window.setTimeout(() => items.forEach(ask), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return new Map(
    items.map((i) => {
      const own = copies.get(keyOf(i));
      return [i.id, own?.url ? own : (covering(i) ?? own)];
    }),
  );
}
