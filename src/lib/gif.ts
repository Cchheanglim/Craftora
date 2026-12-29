export interface DecodedGif {
  frames: ImageBitmap[];
  times: number[];
  length: number;
}

interface Kept {
  job: Promise<DecodedGif>;
  /** Layers showing it now. */
  layers: number;
  /** What its frames take in memory; 0 until they're read. */
  bytes: number;
}
/** The last one asked for at the end. */
const cache = new Map<string, Kept>();
/** GIFs no layer shows are kept up to this many bytes (a small one takes 50 MB), for when the playhead passes them again. */
const SPARE = 64 * 2 ** 20;

/** Frame index shown at `t` seconds into an animated GIF clip, looping by `length`. */
export function gifFrameAt(times: number[], length: number, t: number): number {
  if (t <= 0 || length <= 0 || times.length <= 1) return 0;
  const mod = t % length;
  const at = mod + 1e-9 >= length ? 0 : mod;
  for (let i = times.length - 1; i >= 0; i--) {
    if (at + 1e-9 >= times[i]) return i;
  }
  return 0;
}

/** Decodes every frame of a GIF once with `ImageDecoder`, for a layer that shows it until `leaveGif`. */
export function loadGif(url: string): Promise<DecodedGif> {
  const kept: Kept = cache.get(url) ?? { job: decodeGif(url), layers: 0, bytes: 0 };
  if (!cache.delete(url)) {
    kept.job.then(
      ({ frames }) => (kept.bytes = frames.reduce((sum, f) => sum + f.width * f.height * 4, 0)),
      () => cache.delete(url),
    );
  }
  cache.set(url, kept);
  kept.layers++;
  return kept.job;
}

let trimming: ReturnType<typeof setTimeout> | undefined;
/** The layer is gone or shows another GIF. A moment later, so nothing still draws the frames let go of. */
export function leaveGif(url: string, wait = 5000) {
  const left = cache.get(url);
  if (left) left.layers--;
  clearTimeout(trimming);
  trimming = setTimeout(() => {
    let spare = 0;
    for (const [url, { job, layers, bytes }] of [...cache].reverse()) {
      if (layers || (spare += bytes) <= SPARE) continue;
      cache.delete(url);
      void job.then(({ frames }) => frames.forEach((f) => f.close()));
    }
  }, wait);
}

async function decodeGif(url: string): Promise<DecodedGif> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GIF ${res.status}`);
  const blob = await res.blob();
  const data = await blob.arrayBuffer();
  const decoder = new ImageDecoder({ data, type: "image/gif" });
  try {
    await decoder.completed;
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 1;
    const frames: ImageBitmap[] = [];
    const times: number[] = [];
    let length = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      try {
        times.push(length);
        length += (image.duration || 100_000) / 1_000_000;
        frames.push(await createImageBitmap(image));
      } finally {
        image.close();
      }
    }
    return { frames, times, length };
  } finally {
    decoder.close();
  }
}
