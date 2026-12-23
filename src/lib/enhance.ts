/**
 * AI enhance (enhance.rs): blur, grain and blocky spots cleaned and the detail redrawn. A video gets an enhanced copy of
 * the part its clip uses, which the preview plays in its place and the export draws from. It takes many times the
 * video's length, so a copy is only made when asked for (`makeEnhanced`), one at a time, and one made before is found
 * again (`useEnhancedCopies`). A photo is swapped for its enhanced picture (`enhancePhoto`).
 */
import { useEffect, useReducer } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Clip, MediaItem } from "../project/model";
import { errorText, inDesktopApp, playableFile } from "./engine";

export type EnhanceChoice = NonNullable<Clip["enhanced"]>;
export const ENHANCE_LEVELS = ["Light", "Medium", "Strong"] as const;
/** How much of the redrawn picture each level lays over the plain one (enhance.rs `strength`). */
export const ENHANCE_STRENGTH = { 1: 0.45, 2: 0.75, 3: 1 } as const;

/** An enhanced copy: its address and path once made, with the part of the file it holds (it starts at `from`); before
 * that how far along it is and the seconds left, that it waits for another, isn't made, or why it couldn't be. */
export interface EnhancedCopy {
  state: "looking" | "missing" | "waiting" | "making" | "ready" | "failed";
  url?: string;
  path?: string;
  from?: number;
  to?: number;
  percent?: number;
  left?: number;
  error?: string;
}
export interface EnhanceWanted extends EnhanceChoice {
  id: string;
  path: string;
  /** The part of the file the clip uses. */
  start: number;
  end: number;
}

const copies = new Map<string, EnhancedCopy>();
const listeners = new Set<() => void>();
const keyOf = (w: Omit<EnhanceWanted, "id">) => [w.path, w.size, w.level, w.start.toFixed(3), w.end.toFixed(3)].join("\n");
const put = (key: string, copy: EnhancedCopy) => {
  copies.set(key, copy);
  listeners.forEach((l) => l());
};

type Ready = Required<Pick<EnhancedCopy, "url" | "path" | "from" | "to">>;
/** Copies found or made: one that holds a clip's part plays at once while it's trimmed or split. */
const known: (Pick<EnhanceWanted, "path" | "size" | "level"> & { copy: Ready })[] = [];
export const holds = (part: { start: number; end: number }, copy: { from: number; to: number }) => copy.from <= part.start + 1e-3 && part.end <= copy.to + 1e-3;
const covering = (w: EnhanceWanted) =>
  known.filter((k) => k.path === w.path && k.size === w.size && k.level === w.level && holds(w, k.copy)).sort((a, b) => a.copy.to - a.copy.from - (b.copy.to - b.copy.from))[0]?.copy;

/** Rust's answer, ready to play. */
async function ready(w: EnhanceWanted, made: { path: string; from: number; to: number }) {
  const copy: Ready = { ...made, url: await playableFile(made.path) };
  if (!known.some((k) => k.copy.path === copy.path)) known.push({ path: w.path, size: w.size, level: w.level, copy });
  put(keyOf(w), { state: "ready", ...copy });
}
const args = (w: EnhanceWanted) => ({ path: w.path, factor: w.size, level: w.level, start: w.start, end: w.end });

/** Finds a copy made before (in another session, or for another clip). */
function look(w: EnhanceWanted) {
  const key = keyOf(w);
  if (copies.has(key)) return;
  put(key, { state: "looking" });
  invoke<{ path: string; from: number; to: number } | null>("enhanced_copy", args(w)).then(
    (made) => (made ? ready(w, made) : put(key, { state: "missing" })),
    (err) => put(key, { state: "failed", error: errorText(err) }),
  );
}

let queue: EnhanceWanted[] = [];
let making: string | null = null;

/** Makes a clip's copy, after those asked for before it. */
export function makeEnhanced(w: EnhanceWanted) {
  const key = keyOf(w);
  if (making === key || queue.some((q) => keyOf(q) === key)) return;
  queue.push(w);
  put(key, { state: "waiting" });
  void next();
}
async function next() {
  const w = making === null ? queue.shift() : undefined;
  if (!w) return;
  const key = (making = keyOf(w));
  put(key, { state: "making" });
  try {
    await ready(w, await invoke<{ path: string; from: number; to: number }>("enhance_video", { id: key, ...args(w) }));
  } catch (err) {
    // Stopped: what's done is kept, so it goes on from there when asked again.
    put(key, errorText(err) === "Cancelled" ? { state: "missing" } : { state: "failed", error: errorText(err) });
  }
  making = null;
  void next();
}
export function stopEnhanced(w: EnhanceWanted) {
  const key = keyOf(w);
  if (making === key) return void invoke("enhance_stop");
  queue = queue.filter((q) => keyOf(q) !== key);
  put(key, { state: "missing" });
}

if (inDesktopApp)
  void listen<{ id: string; percent: number; left: number }>("enhance-progress", ({ payload: { id, percent, left } }) => {
    if (copies.get(id)?.state === "making") put(id, { state: "making", percent, left });
  });

/** What a clip needs enhanced: a video file on this PC with AI enhance on. */
export const enhanceWanted = (clip: Clip, media?: MediaItem): EnhanceWanted | undefined =>
  clip.enhanced && media?.source.local && media.hasVideo && !media.source.image ? { id: clip.id, path: media.source.url, ...clip.enhanced, start: clip.in, end: clip.out } : undefined;

/** Each clip's enhanced copy, by clip. One not made yet is only looked for (`makeEnhanced` starts it). */
export function useEnhancedCopies(items: EnhanceWanted[]): Map<string, EnhancedCopy | undefined> {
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
    // Once trimming has rested a moment.
    const timer = window.setTimeout(() => items.forEach(look), 200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  return new Map(
    items.map((w) => {
      const own = copies.get(keyOf(w));
      const other = own?.url || own?.state === "making" || own?.state === "waiting" ? undefined : covering(w);
      return [w.id, other ? { state: "ready", ...other } : own];
    }),
  );
}

/** What Stabilize steadies for a clip: its enhanced copy once made, else its file. `from`: where in the file that starts. */
export function steadyWanted(clip: Clip, media: MediaItem | undefined, enhanced?: EnhancedCopy) {
  if (!clip.steady || !media?.source.local || !media.hasVideo || media.source.image) return undefined;
  const from = enhanced?.path ? enhanced.from! : 0;
  return { id: clip.id, path: enhanced?.path ?? media.source.url, level: clip.steady, start: clip.in - from, end: clip.out - from };
}

/** One picture tried at full strength: before and after as data URLs, and what one frame of a video takes on this PC. */
export interface EnhanceTrial {
  before: string;
  after: string;
  width: number;
  height: number;
  seconds: number;
  gpu: boolean;
  fps: number;
}
export const tryEnhance = (path: string, at: number | null, size: EnhanceChoice["size"]) => invoke<EnhanceTrial>("enhance_try", { path, at, factor: size });

/** How long a video's part takes, in seconds: every frame of it, in whole seconds of video (enhance.rs). */
export const enhanceSeconds = (trial: Pick<EnhanceTrial, "seconds" | "fps">, start: number, end: number) => (Math.ceil(end - 1e-3) - Math.floor(start + 1e-3)) * trial.fps * trial.seconds;

/** "about 9 minutes": as finely as a guess can be. */
export function roughly(seconds: number): string {
  if (seconds < 55) return `about ${Math.max(5, Math.ceil(seconds / 5) * 5)} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
  const hours = Math.round(seconds / 1800) / 2;
  return hours === 1 ? "about an hour" : `about ${String(hours).replace(".5", "½").replace(/^0/, "")} hours`;
}

/** A photo's enhanced picture, saved on this PC: its path. */
export async function enhancePhoto(path: string, { size, level }: EnhanceChoice, onPercent: (percent: number) => void): Promise<string> {
  const id = crypto.randomUUID();
  const stop = await listen<{ id: string; percent: number }>("enhance-progress", ({ payload }) => payload.id === id && onPercent(payload.percent));
  try {
    return await invoke<string>("enhance_photo", { id, path, factor: size, level });
  } finally {
    stop();
  }
}
export const stopPhoto = () => invoke("enhance_stop");
