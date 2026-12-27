import { useMemo, useRef, useSyncExternalStore } from "react";
import type { MediaSource } from "../types";
import { inDesktopApp, lightCopy } from "./engine";
import { preference } from "./preferences";

/**
 * Small copies the editor plays in place of heavy videos (local.rs `light_copy`): a jump in a 4K one took 840 ms, in its
 * copy 14. Only the player and the timeline's little pictures use them: whatever is saved or cut from a video (frames,
 * covers, exports) comes from the file itself, so they aren't in the project either.
 */

/** A slow PC, by what the page can tell: it gets copies of 1080p videos too. */
const slowPc = navigator.hardwareConcurrency <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
const HEAVY = slowPc ? 720 : 1080;

/** By the file's path: its copy's address; null while it's being made. */
let copies: ReadonlyMap<string, string | null> = new Map();
const watchers = new Set<() => void>();
const keep = (path: string, url: string | null) => {
  copies = new Map(copies).set(path, url);
  watchers.forEach((changed) => changed());
};
const watch = (changed: () => void) => (watchers.add(changed), () => void watchers.delete(changed));

/** Makes the copy of a heavy video in the background; the video plays from its file until then. */
export async function makeLightCopy(source: MediaSource): Promise<void> {
  if (!inDesktopApp || !source.local || source.image || source.previewProxy || copies.has(source.url) || !preference("lightPlayback")) return;
  if (!isHeavy(source, HEAVY)) return;
  keep(source.url, null);
  // Without one (no room for it, or a tall video that's 1080p after all), its own file.
  keep(source.url, (await lightCopy(source.url, HEAVY).catch(() => null)) ?? source.previewUrl);
}

/** Whether a video may have more than `lines` lines. */
export const isHeavy = (source: Pick<MediaSource, "streams">, lines: number) => source.streams.some((s) => s.kind === "video" && parseInt(s.label, 10) > lines);

/**
 * What the editor plays a source from (`urlOf`), and whether its copy is still being made (`making`). `hold`: nothing
 * changes while a video plays, or the picture would blink.
 */
export function useLightCopies(hold = false) {
  const now = useSyncExternalStore(watch, () => copies);
  const shown = useRef(now);
  if (!hold) shown.current = now;
  const all = shown.current;
  return useMemo(() => ({ urlOf: (source: MediaSource) => all.get(source.url) ?? source.previewUrl, making: (source: MediaSource) => all.get(source.url) === null }), [all]);
}
