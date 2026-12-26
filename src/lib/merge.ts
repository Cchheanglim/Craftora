/**
 * Merging layers (Merge down, Merge layers, Merge visible): which layers go into one, and its pixels, worked out so the
 * picture looks the same with that one layer in their place.
 */
import { clipBase, isAdjustment, layersOf, type Clip, type Project } from "../project/model";
import { canvasBlend, composeCanvas, layerAlpha, photosOnce } from "./compose";

const blended = (c: Clip) => Boolean(c.blend && c.blend !== "normal");

/**
 * The layers `ids` as they can merge; null when that leaves fewer than two. `whole`: the merged layer has its own edge,
 * and the layers above that are clipped to the same one go along.
 */
export function mergePlan(p: Project, ids: readonly string[], whole = false) {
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
  // Not when it's half see-through: with the others in it, it's more solid.
  const solid = (lowest.clip.opacity ?? 1) * (lowest.clip.fillOpacity ?? 1) === 1;
  const sameShape = !whole && solid && picked.every((l) => l === lowest || baseOf(l) === lowest.clip.id);
  const top = shown.indexOf(picked[0]);
  // Otherwise a layer clipped to one that goes would lose its shape: it goes along.
  const base = clipBase(p, lowest.clip);
  const layers = shown.filter(
    (l, i) => going.has(l.clip.id) || (going.has(baseOf(l) ?? "") && !(sameShape && i < top)) || (whole && base && i < top && baseOf(l) === base.id),
  );
  return {
    /** Top first. */
    layers,
    /** The blend mode all of them have, kept. Different ones merge into a Normal layer: no other mode gives any colour. */
    blend: blended(lowest.clip) && layers.every((l) => !isAdjustment(l.clip) && l.clip.blend === lowest.clip.blend) ? lowest.clip.blend : undefined,
    /** The layer under them that all of them show only inside: the merged one does too. */
    base: !whole && base && layers.every((l) => baseOf(l) === base.id) ? base : undefined,
    /** Layers that stay show only inside the merged one: it covers all the lowest one did. */
    holds: sameShape && shown.some((l, i) => i < top && baseOf(l) === lowest.clip.id),
  };
}

const BAND = 256;
/** The long side of the picture a merge is tried on first. */
const SMALL = 1000;
type Plan = NonNullable<ReturnType<typeof mergePlan>>;
type Look = { below: Uint8ClampedArray; want: Uint8ClampedArray; shape?: Uint8ClampedArray };

/**
 * The layers of `plan` as one see-through picture, and the blend mode it goes in. With blend modes in it, its colours are
 * the ones that give what's on screen now when it's laid over the layers below. `plan` in what
 * it gives is the one it followed: another one where a soft edge can't be shared.
 */
export const mergedPicture = (p: Project, plan: Plan) => photosOnce(() => mergeOf(p, plan));

async function mergeOf(p: Project, plan: Plan): Promise<{ picture: HTMLCanvasElement; blend: Clip["blend"]; plan: Plan }> {
  const { width, height } = p.image!;
  const scale = SMALL / Math.max(width, height);
  // A soft edge that can't be shared mostly shows in a small picture already, found in no time.
  if (scale < 0.5 && (plan.holds || plan.base)) {
    const small = await laidPicture(p, plan, Math.round(width * scale), Math.round(height * scale));
    if (small) small.picture.width = 0;
    else plan = mergePlan(p, plan.layers.map((l) => l.clip.id), true)!;
  }
  const made = await laidPicture(p, plan, width, height);
  if (made) return { ...made, plan };
  // Inside one soft edge several layers cover more than any single one can: it gets an edge of its own.
  plan = mergePlan(p, plan.layers.map((l) => l.clip.id), true)!;
  return { ...(await laidPicture(p, plan, width, height))!, plan };
}

/** `mergedPicture` for just this plan, at this size: null where a soft edge can't be shared. */
async function laidPicture(p: Project, plan: Plan, width: number, height: number): Promise<{ picture: HTMLCanvasElement; blend: Clip["blend"] } | null> {
  const { background } = p.image!;
  const going = plan.layers.map((l) => l.clip);
  const ids = new Set(going.map((c) => c.id));
  // Clipped as a whole after the merge, so not each on its own as well.
  const free = plan.base ? { ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, clipped: undefined } : c)) } : p;
  const pause = () => new Promise((resolve) => setTimeout(resolve));
  const draw = async (clips: Clip[], from = free, transparent = true) => {
    const canvas = await composeCanvas(from, { width, height, transparent, only: new Set(clips.map((c) => c.id)) });
    // The drawing is really done at the first look at it: one picture at a time, the window answers in between.
    canvas.getContext("2d")!.getImageData(0, 0, 1, 1);
    await pause();
    return canvas;
  };
  const shown = layersOf(p).filter((l) => !l.track.hidden).map((l) => l.clip);
  const upTo = shown.slice(shown.indexOf(going[0]));
  const under = upTo.filter((c) => !ids.has(c.id));
  const plain = going.filter((c) => !isAdjustment(c) && !blended(c));
  // Nothing below for them to mix with, or no mixing (nor a layer that stays between them): as they are.
  const alone = !under.length && !background;
  const unmixed = plain.length === going.length && upTo.indexOf(going[going.length - 1]) < going.length;
  if (!plan.holds && !plan.base && (alone || unmixed)) return { picture: await draw(going), blend: plan.blend };
  const look = (canvas: HTMLCanvasElement, y: number) => canvas.getContext("2d")!.getImageData(0, y, width, Math.min(BAND, height - y));
  // The first look at a big picture takes a while: the window answers after each.
  const read = async (canvas: HTMLCanvasElement, y: number) => {
    const { data } = look(canvas, y);
    await pause();
    return data;
  };
  const bands = async (good: (y: number) => Promise<boolean>) => {
    for (let y = 0; y < height; y += BAND) if (!(await good(y))) return false;
    return true;
  };
  const shape = plan.base && (await layerAlpha(p, plan.base, width, height));
  if (shape && unmixed) {
    // One in the shape as a whole is the same as each in it on its own, but for where they overlap on a soft edge.
    const picture = await draw(going);
    let each: HTMLCanvasElement | undefined;
    const same =
      (await bands(async (y) => hardEdged(await read(shape, y), width))) ||
      ((each = await draw(going, p)),
      await bands(async (y) => {
        const own = await read(picture, y);
        return givesLook(own, { below: new Uint8ClampedArray(own.length), want: await read(each!, y), shape: await read(shape, y) }, width);
      }));
    for (const canvas of [shape, each]) if (canvas) canvas.width = 0;
    if (same) return { picture, blend: undefined };
    picture.width = 0;
    return null;
  }

  const below = await draw(under, p, false);
  const want = await draw(upTo, p, false);
  /** `change` made to `picture`'s pixels, a band at a time (whole big pictures' are hundreds of MB). */
  const fit = async (picture: HTMLCanvasElement, change: (own: Uint8ClampedArray, y: number) => Promise<boolean>, changed?: (y: number) => Promise<boolean>) => {
    const ctx = picture.getContext("2d")!;
    for (let y = 0; y < height; y += BAND) {
      await pause();
      const own = look(picture, y);
      if (!(await change(own.data, y))) continue;
      ctx.putImageData(own, 0, y);
      if (changed && !(await changed(y))) return false;
    }
    return true;
  };
  const done = (picture: HTMLCanvasElement, blend?: Clip["blend"]) => {
    for (const canvas of [below, want, shape]) if (canvas) canvas.width = 0;
    return { picture, blend };
  };
  // Its edge is the one the layers that stay are clipped to: the lowest one's, only the colours change.
  const start = plan.holds ? going.slice(-1) : null;

  if (plan.blend) {
    // In the mode they all have, where that can give the look: tried, and looked at.
    const picture = await draw(start ?? going);
    const blend = canvasBlend(plan.blend);
    const mixes = blendTable(blend);
    const [cover, cctx] = sheet(width, BAND);
    const [laid, lctx] = sheet(width, BAND);
    const lay = (y: number) => {
      for (const ctx of [cctx, lctx]) ctx.clearRect(0, 0, width, BAND);
      cctx.drawImage(picture, 0, -y);
      cctx.globalCompositeOperation = "destination-in";
      if (shape) cctx.drawImage(shape, 0, -y);
      cctx.globalCompositeOperation = "source-over";
      lctx.drawImage(below, 0, -y);
      lctx.globalCompositeOperation = blend;
      lctx.drawImage(cover, 0, 0);
      lctx.globalCompositeOperation = "source-over";
      return look(laid, 0).data;
    };
    let off = 0;
    const fits = await fit(
      picture,
      async (own, y) => matchLook(own, { cover: shape ? (lay(y), look(cover, 0).data) : own.slice(), below: await read(below, y), shown: lay(y), want: await read(want, y) }, mixes),
      async (y) => {
        const [now, was] = [lay(y), await read(want, y)];
        for (let i = 0; i < was.length; i += 4) {
          off += Math.max(2, Math.abs(now[i] - was[i]), Math.abs(now[i + 1] - was[i + 1]), Math.abs(now[i + 2] - was[i + 2]), Math.abs(now[i + 3] - was[i + 3])) - 2;
        }
        return off < (width * height) / 2000;
      },
    );
    cover.width = laid.width = 0;
    if (fits) return done(picture, plan.blend);
    picture.width = 0;
  }
  const picture = await draw(start ?? plain);
  let same = true;
  const fits = await fit(
    picture,
    async (own, y) => {
      const at = { below: await read(below, y), want: await read(want, y), shape: shape && (await read(shape, y)) };
      const changed = coverLook(own, at, plan.holds);
      same = !(plan.holds || plan.base) || givesLook(own, at, width);
      return changed || !same;
    },
    async () => same,
  );
  if (fits) return done(picture);
  done(picture).picture.width = 0;
  return null;
}

function sheet(width: number, height: number) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })!] as const;
}

/**
 * Changes a merged Normal layer's pixels `own` (RGBA, as every list here) where the picture with it over `below` isn't
 * what it was (`want`): to the colour that gives it, no more solid than that needs, so what's below still shows through a
 * shade or a glow. `shape`: only its alpha's share of the layer shows (it's clipped to that). `keep`: as solid as it is,
 * whatever that gives. False when nothing had to change.
 */
export function coverLook(own: Uint8ClampedArray, { below, want, shape }: Look, keep = false): boolean {
  let changed = false;
  const [own32, below32, want32] = [own, below, want].map((list) => new Uint32Array(list.buffer, list.byteOffset, list.length / 4));
  for (let i = 0; i < own.length; i += 4) {
    // Most of a picture: nothing of the layer there, or it covers all.
    const whole = own[i + 3] ? own[i + 3] === 255 && !shape && own32[i >> 2] : below32[i >> 2];
    if (whole === want32[i >> 2]) continue;
    const part = shape ? shape[i + 3] / 255 : 1;
    if (!part) continue;
    // No lists in here: 24 million of them took seconds.
    const u = below[i + 3] / 255;
    const w = want[i + 3] / 255;
    const a = (own[i + 3] / 255) * part;
    let differs = Math.abs(a + (1 - a) * u - w) * 255 > 1.5;
    // How solid it has to be: as the picture is there, and enough for a colour of 0 to 255 to make up the difference.
    let need = Math.max(a, u < 1 ? (w - u) / (1 - u) : 0);
    for (let k = i; k < i + 3; k++) {
      const from = below[k] * u;
      const to = want[k] * w;
      if (Math.abs(a * own[k] + (1 - a) * from - to) > 1.5) differs = true;
      need = Math.max(need, to > from ? (to - from) / (255 - from) : (from - to) / from || 0);
    }
    if (!differs) continue;
    if (keep) need = a;
    if (!need) continue;
    changed = true;
    own[i + 3] = Math.ceil(Math.min(1, need / part) * 255 - 1e-6);
    const is = (own[i + 3] / 255) * part;
    for (let k = i; k < i + 3; k++) own[k] = Math.round((want[k] * w - (1 - is) * below[k] * u) / is);
  }
  return changed;
}

/** Whether `off` holds nowhere on more than the thin rim of a hard edge, in rows of `width` pixels (`count` in all). */
function onlyRims(count: number, width: number, off: (i: number) => boolean): boolean {
  let across = 0;
  /** How many rows up to here are off, three pixels wide. */
  const down = new Uint8Array(count);
  for (let at = 0; at < count; at++) {
    if (at % width === 0) across = 0;
    across = off(at * 4) ? across + 1 : 0;
    if (across > 2) down[at] = (down[at - width] ?? 0) + 1;
    if (down[at] > 2) return false;
  }
  return true;
}

/** Whether a layer (`shape`: its pixels) has no soft edge. */
export const hardEdged = (shape: Uint8ClampedArray, width: number) => onlyRims(shape.length / 4, width, (i) => shape[i + 3] > 1 && shape[i + 3] < 254);

/** Whether a merged layer's pixels `own` (rows of `width`) give the look `want`, but for the thin rim of a hard edge. */
export function givesLook(own: Uint8ClampedArray, { below, want, shape }: Look, width: number): boolean {
  return onlyRims(own.length / 4, width, (i) => {
    const u = below[i + 3] / 255;
    const w = want[i + 3] / 255;
    const a = (own[i + 3] / 255) * (shape ? shape[i + 3] / 255 : 1);
    const differs = (k: number) => Math.abs(a * own[k] + (1 - a) * below[k] * u - want[k] * w) > 2;
    return Math.abs(a + (1 - a) * u - w) * 255 > 2 || differs(i) || differs(i + 1) || differs(i + 2);
  });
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
 * (`want`): to the colour that gives it over `below` in its own blend mode, where it covers by `cover`'s alpha. `mixes`:
 * `blendTable`'s. False when nothing had to change.
 */
export function matchLook(
  own: Uint8ClampedArray,
  { cover, below, shown, want }: Record<"cover" | "below" | "shown" | "want", Uint8ClampedArray>,
  mixes: Uint8Array | null,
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
    const was = want[i + 3] / 255;
    const is = shown[i + 3] / 255;
    const differs = (k: number) => Math.abs(want[i + k] * was - shown[i + k] * is) > 1.5;
    if (!differs(0) && !differs(1) && !differs(2)) continue;
    const under = below[i + 3] / 255;
    const a = cover[i + 3] / 255;
    if (!a) continue;
    changed = true;
    for (let k = 0; k < 3; k++) {
      if (mixes && !differs(k)) continue;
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
