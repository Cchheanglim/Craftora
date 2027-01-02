/**
 * The Remove brush: something big (a person, a boat) painted over, or drawn round, is gone, and what could be behind it is
 * made up by an AI eraser on this PC (erase.rs; a 208 MB download, asked for first). It works on a 512 × 512 picture, so the
 * part round the hole is shrunk for it, and its answer is brought back to full size as sharp and grainy as the photo
 * (`aiSharpen`, then heal.ts `fullSize`).
 */
import { invoke } from "@tauri-apps/api/core";
import { aiSharpen } from "./compose";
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

/** The small picture's missing pixels: those with any of `hole` under them or half a pixel away (shrinking mixes some of
 *  that in), or more see-through than not. */
export function smallHole(small: Uint8ClampedArray, hole: Uint8Array, w: number, h: number, side = SIDE): Uint8Array {
  const out = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const o = y * side + x;
      let missing = small[o * 4 + 3] < 128;
      for (let sy = Math.max(0, Math.floor(((y - 0.5) * h) / side)); sy < Math.min(h, ((y + 1.5) * h) / side) && !missing; sy++)
        for (let sx = Math.max(0, Math.floor(((x - 0.5) * w) / side)); sx < Math.min(w, ((x + 1.5) * w) / side); sx++) if (hole[sy * w + sx]) missing = true;
      out[o] = missing ? 1 : 0;
    }
  }
  return out;
}

/** The missing part of a small picture with 16 known pixels round it: x, y, width, height. */
export function boxOf(hole: Uint8Array, side = SIDE): [number, number, number, number] {
  let [x0, y0, x1, y1] = [side, side, 0, 0];
  hole.forEach((v, i) => {
    if (!v) return;
    const [x, y] = [i % side, Math.floor(i / side)];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
  });
  [x0, y0, x1, y1] = [Math.max(0, x0 - 16), Math.max(0, y0 - 16), Math.min(side, x1 + 16), Math.min(side, y1 + 16)];
  return [x0, y0, x1 - x0, y1 - y0];
}

/** `picture` with the pixels `hole` marks made up from the rest. */
export async function erase(picture: ImageData, hole: Uint8Array): Promise<Uint8ClampedArray> {
  const { width: w, height: h, data: rgba } = picture;
  let shrunk = new OffscreenCanvas(w, h);
  shrunk.getContext("2d")!.putImageData(picture, 0, 0);
  // Halved until it fits: one big step skips pixels, and the eraser takes the speckles that leaves for the photo's look.
  while (shrunk.width !== SIDE || shrunk.height !== SIDE) {
    const less = (length: number) => (length > SIDE ? Math.max(SIDE, Math.ceil(length / 2)) : SIDE);
    const next = new OffscreenCanvas(less(shrunk.width), less(shrunk.height));
    next.getContext("2d")!.drawImage(shrunk, 0, 0, next.width, next.height);
    shrunk = next;
  }
  const small = shrunk.getContext("2d")!.getImageData(0, 0, SIDE, SIDE).data;
  const missing = smallHole(small, hole, w, h);
  // See-through = missing, solid = known.
  for (let i = 0; i < missing.length; i++) small[i * 4 + 3] = missing[i] ? 0 : 255;
  const filled = new Uint8ClampedArray(await invoke<ArrayBuffer>("erase_fill", new Uint8Array(small)));
  const box = boxOf(missing);
  let crisp;
  if (Math.max(w, h) > SIDE) {
    const part = document.createElement("canvas");
    [part.width, part.height] = [box[2], box[3]];
    const pctx = part.getContext("2d")!;
    pctx.putImageData(new ImageData(filled, SIDE, SIDE), -box[0], -box[1]);
    // Without it the fill is only softer.
    const big = await aiSharpen(part, 4, "", true).catch(() => null);
    if (big) crisp = { px: big.getContext("2d")!.getImageData(0, 0, big.width, big.height).data, box };
  }
  return healLater({ rgba, w, h, answer: { filled, side: SIDE, hole: missing, crisp } });
}
