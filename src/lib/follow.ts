import type { Box } from "../project/follow";
import type { Spotted } from "../project/followPath";
import { greyFrames } from "./engine";
import type { FollowJob } from "./follow.worker";

/** Pictures a second (frames.rs `GREY_RATE`), and the seconds followed at a time: soon stopped, and it shows how far it is. */
const RATE = 30;
const PART = 2;

/**
 * Follows what's in `box` (shares of the picture) `at` seconds into a video on this PC through `from` to `to`, both ways
 * from there. `onSeen` gets how far it is (0-1). Undefined when stopped (`going` turned false).
 */
export async function followThing(path: string, from: number, to: number, at: number, box: Box, onSeen: (share: number) => void, going: () => boolean): Promise<Spotted[] | undefined> {
  const worker = new Worker(new URL("./follow.worker.ts", import.meta.url), { type: "module" });
  let asked = 0;
  const ask = (job: Omit<FollowJob, "id">) =>
    new Promise<(Box | null)[]>((resolve, reject) => {
      const id = ++asked;
      worker.onmessage = (e: MessageEvent<{ id: number; boxes?: (Box | null)[]; error?: string }>) =>
        e.data.id === id && (e.data.boxes ? resolve(e.data.boxes) : reject(new Error(e.data.error ?? "Couldn't follow it.")));
      worker.onerror = () => reject(new Error("Couldn't follow it."));
      worker.postMessage({ id, ...job }, [job.pictures.buffer]);
    });
  const seen: Spotted[] = [];
  const share = (box: Box, k: number, l: number): Box => ({ x: box.x * k, y: box.y * l, w: box.w * k, h: box.h * l });
  let done = 0;
  try {
    for (const backwards of [false, true]) {
      const parts: [number, number][] = [];
      if (backwards) for (let t = at; t > from + 0.02; t -= PART) parts.push([Math.max(from, t - PART), t]);
      else for (let t = at; t < to - 0.02 || t === at; t += PART) parts.push([t, Math.max(t + 1 / RATE, Math.min(to, t + PART))]);
      const read = ([a, b]: [number, number]) => greyFrames(path, a, b);
      let coming = parts.length ? read(parts[0]) : undefined;
      for (let i = 0; i < parts.length; i++) {
        const [start, end] = parts[i];
        const bytes = await coming!;
        // The next part is read while this one is looked through; if that fails, it says so when its turn comes.
        if (i + 1 < parts.length) (coming = read(parts[i + 1])).catch(() => {});
        if (!going()) return undefined;
        const [width, height] = new Uint32Array(bytes, 0, 2);
        if (!width || !height) {
          if (i === 0 && !backwards) throw new Error("Couldn't read this video's pictures.");
          continue;
        }
        const pictures = new Uint8Array(bytes, 8);
        const count = Math.floor(pictures.length / (width * height));
        const boxes = await ask({ width, height, pictures: pictures.slice(), backwards, box: i === 0 ? share(box, width, height) : undefined });
        if (!going()) return undefined;
        // The start was already seen going forwards.
        boxes.forEach((b, n) => (backwards && i === 0 && n === 0) || seen.push({ t: start + (backwards ? count - 1 - n : n) / RATE, box: b && share(b, 1 / width, 1 / height) }));
        done += end - start;
        onSeen(Math.min(0.99, done / Math.max(0.1, to - from)));
      }
    }
  } finally {
    worker.terminate();
  }
  return seen.sort((a, b) => a.t - b.t);
}
