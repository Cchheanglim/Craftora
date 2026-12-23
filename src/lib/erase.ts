/**
 * The Remove brush: something big (a person, a boat) painted over, or drawn round, is gone, and what could be behind it is
 * made up by an AI eraser on this PC (erase.rs; a 208 MB download, asked for first). It works on a 512 × 512 picture, so the
 * part round the hole is shrunk for it, and its answer gets the photo's own detail back at full size (heal.ts `withDetail`).
 */
import { invoke } from "@tauri-apps/api/core";
import { healLater } from "./heal";

/** The side of the only picture the eraser takes. */
const SIDE = 512;
/** Its size as a download. */
export const ERASER_MB = 208;
/** What `speech-progress` and `cancelCaptions` call its download. */
export const ERASER_ID = "eraser";

export const eraserReady = () => invoke<boolean>("eraser_ready");
/** Downloads it: progress is `onSpeechProgress` "model" for `ERASER_ID`. */
export const getEraser = () => invoke<void>("get_eraser");
export const deleteEraser = () => invoke<void>("delete_eraser");

/** What the eraser looks at to fill `box` (x0, y0, x1, y1) of a `w` × `h` layer: a square round it with room to see what's
 *  there, moved inside the layer (narrower only where the layer is). */
export function lookRound([x0, y0, x1, y1]: [number, number, number, number], w: number, h: number) {
  const side = Math.round(Math.max(SIDE, 1.7 * Math.max(x1 - x0, y1 - y0)));
  const along = (from: number, to: number, length: number) => {
    const size = Math.min(side, length);
    return [Math.min(length - size, Math.max(0, Math.round((from + to - size) / 2))), size];
  };
  const [[x, width], [y, height]] = [along(x0, x1, w), along(y0, y1, h)];
  return { x, y, width, height };
}

/** A line drawn round something covers what's inside it too: `rgba`'s alpha goes to full wherever the picture's edge can't
 *  be reached without crossing the stroke. */
export function fillInside(rgba: Uint8ClampedArray, w: number, h: number) {
  const outside = new Uint8Array(w * h);
  const next = new Int32Array(w * h);
  let n = 0;
  const reach = (i: number) => {
    if (outside[i] || rgba[i * 4 + 3] >= 128) return;
    outside[i] = 1;
    next[n++] = i;
  };
  for (let x = 0; x < w; x++) reach(x), reach((h - 1) * w + x);
  for (let y = 0; y < h; y++) reach(y * w), reach(y * w + w - 1);
  while (n) {
    const i = next[--n];
    const x = i % w;
    if (x) reach(i - 1);
    if (x < w - 1) reach(i + 1);
    if (i >= w) reach(i - w);
    if (i < w * (h - 1)) reach(i + w);
  }
  for (let i = 0; i < w * h; i++) if (!outside[i]) rgba[i * 4 + 3] = 255;
}

/** The small picture's missing pixels: those with any of `hole` under them, or more see-through than not. */
export function smallHole(small: Uint8ClampedArray, hole: Uint8Array, w: number, h: number, side = SIDE): Uint8Array {
  const out = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const o = y * side + x;
      let missing = small[o * 4 + 3] < 128;
      for (let sy = Math.floor((y * h) / side); sy < ((y + 1) * h) / side && !missing; sy++)
        for (let sx = Math.floor((x * w) / side); sx < ((x + 1) * w) / side; sx++) if (hole[sy * w + sx]) missing = true;
      out[o] = missing ? 1 : 0;
    }
  }
  return out;
}

/** `picture` with the pixels `hole` marks made up from the rest. */
export async function erase(picture: ImageData, hole: Uint8Array): Promise<Uint8ClampedArray> {
  const { width: w, height: h, data: rgba } = picture;
  const [whole, shrunk] = [new OffscreenCanvas(w, h), new OffscreenCanvas(SIDE, SIDE)];
  whole.getContext("2d")!.putImageData(picture, 0, 0);
  const ctx = shrunk.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(whole, 0, 0, SIDE, SIDE);
  const small = ctx.getImageData(0, 0, SIDE, SIDE).data;
  const missing = smallHole(small, hole, w, h);
  // See-through = missing, solid = known.
  for (let i = 0; i < missing.length; i++) small[i * 4 + 3] = missing[i] ? 0 : 255;
  const filled = new Uint8ClampedArray(await invoke<ArrayBuffer>("erase_fill", new Uint8Array(small)));
  return healLater({ rgba, w, h, hole: missing, small, filled, side: SIDE });
}
