/**
 * Stabilize in the preview. The page can't steady a picture as it plays, so for a file on this PC FFmpeg makes the
 * whole file steadied, once (local.rs `steady_video`), and the preview plays that in its place. The export uses the
 * same copy (project.rs), so both show the same picture.
 */
import { useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorText, inDesktopApp, playableFile } from "./engine";

/** A steadied copy: its address and path once made, how far along before, or why it couldn't be made. */
export interface SteadyCopy {
  url?: string;
  path?: string;
  percent?: number;
  error?: string;
}
interface Wanted {
  id: string;
  path: string;
  level: number;
}
const copies = new Map<string, SteadyCopy>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const copyKey = (path: string, level: number) => `${path}\n${level}`;
const changed = () => listeners.forEach((l) => l());

if (inDesktopApp)
  void listen<{ path: string; level: number; percent: number }>("steady-progress", ({ payload: { path, level, percent } }) => {
    const key = copyKey(path, level);
    if (copies.get(key)?.url) return;
    copies.set(key, { percent });
    changed();
  });

function ask(w: Wanted) {
  const key = copyKey(w.path, w.level);
  if (asked.has(key)) return;
  asked.add(key);
  copies.set(key, { percent: 0 });
  invoke<string>("steady_video", { path: w.path, level: w.level })
    .then(async (path) => ({ path, url: await playableFile(path) }))
    .then(
      (copy) => copies.set(key, copy),
      (err) => {
        // Asked again next time (the file may be back, or the problem gone).
        asked.delete(key);
        copies.set(key, { error: errorText(err) });
      },
    )
    .finally(changed);
}

/** Each steadied clip's copy (`items`: steadied clips of files on this PC). */
export function useSteadyCopies(items: Wanted[]): Map<string, SteadyCopy | undefined> {
  const [, render] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(render);
    return () => {
      listeners.delete(render);
    };
  }, []);
  const wanted = items.map((i) => copyKey(i.path, i.level));
  const signature = wanted.join("\t");
  useEffect(() => {
    items.forEach(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return new Map(items.map((i, n) => [i.id, copies.get(wanted[n])]));
}
