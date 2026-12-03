/**
 * Reversed clips in the preview. The page's players can't play backwards (stepping back by seeking was choppy and
 * silent), so for a file on this PC FFmpeg makes the part the clip uses played backwards, sound too, once (local.rs
 * `reverse_preview`), and the preview plays that forwards in its place.
 */
import { useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorText, playableFile } from "./engine";
import type { VoiceId } from "./voiceFx";
import { mediaTimeAt, type Clip } from "../project/model";

/** Where a reversed copy is at timeline time `t`: it starts at the clip's `out` and runs forwards from the clip's start. */
export const reversedCopyTime = (c: Clip, t: number) => c.out - mediaTimeAt(c, t);

/** A reversed copy: its address, or why it couldn't be made; absent while it's being made. */
export interface ReversedCopy {
  url?: string;
  error?: string;
}
interface Wanted {
  id: string;
  path: string;
  start: number;
  end: number;
  voice?: VoiceId;
  pitch?: number;
  denoise?: boolean;
}
const copies = new Map<string, ReversedCopy>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
const copyKey = (w: Wanted) => [w.path, w.start.toFixed(3), w.end.toFixed(3), w.voice ?? "", w.pitch ?? 0, Boolean(w.denoise)].join("\n");

function ask(w: Wanted) {
  const key = copyKey(w);
  if (asked.has(key)) return;
  asked.add(key);
  const done = (copy: ReversedCopy) => {
    copies.set(key, copy);
    listeners.forEach((l) => l());
  };
  invoke<string>("reverse_preview", { path: w.path, start: w.start, end: w.end, voice: w.voice ?? "", pitch: w.pitch ?? 0, denoise: Boolean(w.denoise) })
    .then(playableFile)
    .then(
      (url) => done({ url }),
      (err) => {
        // Asked again next time (the file may be back, or the problem gone).
        asked.delete(key);
        done({ error: errorText(err) });
      },
    );
}

/**
 * Each reversed clip's copy (`items`: reversed clips of files on this PC, `start`..`end` the part of the file they use).
 * A new part is asked for once trimming has rested a moment, so dragging a clip's edge doesn't make one for every step.
 */
export function useReversedCopies(items: Wanted[]): Map<string, ReversedCopy | undefined> {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(changed);
    return () => {
      listeners.delete(changed);
    };
  }, []);
  const wanted = items.map(copyKey);
  const signature = wanted.join("\t");
  useEffect(() => {
    if (!items.length) return;
    const timer = window.setTimeout(() => items.forEach(ask), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return new Map(items.map((i, n) => [i.id, copies.get(wanted[n])]));
}
