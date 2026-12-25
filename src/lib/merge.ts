/**
 * Merging layers (Merge down, Merge layers, Merge visible): which layers go into one, and its pixels, worked out so the
 * picture looks the same with that one layer in their place.
 */
import { clipBase, isAdjustment, layersOf, type Clip, type Project } from "../project/model";
import { canvasBlend, composeCanvas, layerAlpha } from "./compose";

/** The layers `ids` as they can merge; null when that leaves fewer than two. */
export function mergePlan(p: Project, ids: readonly string[]) {
  // Hidden layers stay where they are, still hidden.
  const shown = layersOf(p).filter((l) => !l.track.hidden);
  const baseOf = (l: { clip: Clip }) => clipBase(p, l.clip)?.id;
  const picked = shown.filter((l) => ids.includes(l.clip.id));
  // An adjustment layer under the others changes the layers below, which don't merge: it stays too.
  while (picked.length && isAdjustment(picked[picked.length - 1].clip)) picked.pop();
  if (picked.length < 2) return null;
  const going = new Set(picked.map((l) => l.clip.id));
  const lowest = picked[picked.length - 1];
  // All of it inside the lowest one's shape: the merged layer has that shape, so the layers clipped to it above stay.
  const sameShape = picked.every((l) => l === lowest || baseOf(l) === lowest.clip.id);
  const top = shown.indexOf(picked[0]);
  // Otherwise a layer clipped to one that goes would lose its shape: it goes along.
  const layers = shown.filter((l, i) => going.has(l.clip.id) || (going.has(baseOf(l) ?? "") && !(sameShape && i < top)));
  const base = clipBase(p, lowest.clip);
  return {
    /** Top first. */
    layers,
    /** The lowest layer's, kept. */
    blend: lowest.clip.blend,
    /** The layer under them that all of them show only inside: the merged one does too. */
    base: base && layers.every((l) => baseOf(l) === base.id) ? base : undefined,
  };
}

const BAND = 256;

/**
 * The layers of `plan` as one see-through picture. With blend modes in it, its colours are the ones that give what's on
 * screen now when it's laid over the layers below in its own blend mode; where that mode can't (nothing is lighter than
 * what's below in Multiply), the nearest it can give.
 */
export async function mergedPicture(p: Project, plan: NonNullable<ReturnType<typeof mergePlan>>): Promise<HTMLCanvasElement> {
  const { width, height } = p.image!;
  const only = new Set(plan.layers.map((l) => l.clip.id));
  // Clipped as a whole after the merge, so not each on its own as well.
  const free = plan.base ? { ...p, clips: p.clips.map((c) => (only.has(c.id) ? { ...c, clipped: undefined } : c)) } : p;
  const merged = await composeCanvas(free, { width, height, transparent: true, only });
  const shown = layersOf(p).filter((l) => !l.track.hidden);
  const under = new Set(shown.slice(shown.findIndex((l) => l.clip.id === plan.layers[0].clip.id)).flatMap((l) => (only.has(l.clip.id) ? [] : [l.clip.id])));
  // Adjustment layers with only the background colour under them change that too: it goes in with them.
  const solid = !under.size && Boolean(p.image!.background) && plan.layers.some((l) => isAdjustment(l.clip));
  if (!solid && plan.layers.every((l) => !l.clip.blend || l.clip.blend === "normal")) return merged;

  const below = await composeCanvas(p, { width, height, only: under });
  const want = await composeCanvas(p, { width, height, only, onto: below });
  const shape = plan.base && (await layerAlpha(p, plan.base, width, height));
  const blend = canvasBlend(plan.blend);
  const mixes = blendTable(blend);
  // In bands: whole pictures' pixels at once are hundreds of MB on a big one.
  const [cover, cctx] = sheet(width, BAND);
  const [laid, lctx] = sheet(width, BAND);
  const mctx = merged.getContext("2d")!;
  for (let y = 0; y < height; y += BAND) {
    const h = Math.min(BAND, height - y);
    for (const ctx of [cctx, lctx]) ctx.clearRect(0, 0, width, BAND);
    cctx.drawImage(merged, 0, -y);
    const own = cctx.getImageData(0, 0, width, h);
    if (!solid && !own.data.some((v, i) => i % 4 === 3 && v)) continue;
    // The window answers in between.
    await new Promise((resolve) => setTimeout(resolve));
    if (shape) {
      cctx.globalCompositeOperation = "destination-in";
      cctx.drawImage(shape, 0, -y);
      cctx.globalCompositeOperation = "source-over";
    }
    lctx.drawImage(below, 0, -y);
    lctx.globalCompositeOperation = blend;
    lctx.drawImage(cover, 0, 0);
    lctx.globalCompositeOperation = "source-over";
    const read = (canvas: HTMLCanvasElement, top: number) => canvas.getContext("2d")!.getImageData(0, top, width, h).data;
    if (matchLook(own.data, { cover: read(cover, 0), below: read(below, y), shown: read(laid, 0), want: read(want, y) }, mixes, solid)) mctx.putImageData(own, 0, y);
  }
  for (const canvas of [below, want, shape]) if (canvas) canvas.width = 0;
  return merged;
}

function sheet(width: number, height: number) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })!] as const;
}

/**
 * What blend mode `blend` makes of every grey below (`b`) and grey laid on it (`c`), at `b << 8 | c`, as this canvas
 * draws it. None for Normal and for the modes that mix the channels (Hue, Color…): laying a colour they can give gives it.
 */
function blendTable(blend: GlobalCompositeOperation) {
  if (["source-over", "hue", "saturation", "color", "luminosity"].includes(blend)) return null;
  const greys = (grey: (x: number, y: number) => number) => {
    const [canvas, ctx] = sheet(256, 256);
    const img = ctx.createImageData(256, 256);
    for (let i = 0; i < 65536; i++) img.data.set([grey(i & 255, i >> 8), grey(i & 255, i >> 8), grey(i & 255, i >> 8), 255], i * 4);
    ctx.putImageData(img, 0, 0);
    return [canvas, ctx] as const;
  };
  const [, ctx] = greys((_, y) => y);
  ctx.globalCompositeOperation = blend;
  ctx.drawImage(greys((x) => x)[0], 0, 0);
  const { data } = ctx.getImageData(0, 0, 256, 256);
  return Uint8Array.from({ length: 65536 }, (_, i) => data[i * 4]);
}

/**
 * Changes a merged layer's pixels `own` (RGBA, as every list here) where the picture with it (`shown`) isn't what it was
 * (`want`): to the colour that gives it over `below` where it covers by `cover`'s alpha. `mixes`: `blendTable`'s.
 * `solid`: it may also cover what it left see-through. False when nothing had to change.
 */
export function matchLook(
  own: Uint8ClampedArray,
  { cover, below, shown, want }: Record<"cover" | "below" | "shown" | "want", Uint8ClampedArray>,
  mixes: Uint8Array | null,
  solid = false,
): boolean {
  /** The colour that, laid on `b`, comes nearest to `to`, where what's below is `alpha` solid. */
  const nearest = (b: number, to: number, alpha: number) => {
    let [best, off] = [0, Infinity];
    for (let c = 0; c < 256; c++) {
      const d = Math.abs((1 - alpha) * c + alpha * mixes![(b << 8) | c] - to);
      if (d < off) [best, off] = [c, d];
    }
    return best;
  };
  const solved = new Int16Array(mixes ? 65536 : 0).fill(-1);
  let changed = false;
  for (let i = 0; i < own.length; i += 4) {
    const [was, is, under] = [want[i + 3] / 255, shown[i + 3] / 255, below[i + 3] / 255];
    const differs = (k: number) => Math.abs(want[i + k] * was - shown[i + k] * is) > 1.5;
    if (!differs(0) && !differs(1) && !differs(2)) continue;
    let a = cover[i + 3] / 255;
    const filled = solid && a < 1;
    if (filled) own[i + 3] = 255 * (a = 1);
    if (!a) continue;
    changed = true;
    for (let k = 0; k < 3; k++) {
      if (mixes && !filled && !differs(k)) continue;
      const b = below[i + k];
      const to = Math.round(Math.min(255, Math.max(0, (want[i + k] * was - (1 - a) * under * b) / a)));
      if (!mixes) own[i + k] = to;
      else if (under < 1) own[i + k] = nearest(b, to, under);
      else {
        const at = (b << 8) | to;
        if (solved[at] < 0) solved[at] = nearest(b, to, 1);
        own[i + k] = solved[at];
      }
    }
  }
  return changed;
}
