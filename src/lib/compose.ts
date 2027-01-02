/**
 * The Image editor's picture, drawn by the page as the preview shows it (Preview.tsx `PictureLayer`, `ShapeLayer`, the
 * text layer): one engine draws both, so the saved file is what's on screen. Rust only writes the bytes (`save_image`).
 * Every layer feature is drawn here and in the preview, nowhere else.
 */
import { invoke } from "@tauri-apps/api/core";
import { ENHANCE, adjustSteps, blocksStyle, clarityDefs, effectStrength, keyLine, stepDefs, stepsFilter, vignetteStops } from "../project/effects";
import { layerBox } from "../project/layerBox";
import { straightenZoom } from "../project/crop";
import { fxFilter, fxRuns, isArt, isDrawn, isPortrait, isWarp, type LayerFx } from "../project/layerFx";
import type { FacePoints } from "./face";
import { portraitLook } from "./portrait";
import { artPicture } from "./artFx";
import { lightPicture } from "./lightOverlay";
import { adjustmentFilter } from "../project/adjustments";
import { clipBase, clipEnd, isAdjustment, isShape, isText, showsPicture, trackOrder, type Clip, type Project } from "../project/model";
import { shapeBox, shapeSvg } from "../project/shapes";
import { allowLocal } from "./engine";
import { hasStyle, styleFilter } from "./layerStyle";
import { applyMaskTo, maskOn, usedMask, type MaskBox } from "./mask";
import { layerText, textCanvas, textLayout } from "./textPicture";

/** A layer's blend mode as a canvas draws it ("Add", CSS plus-lighter, is the canvas's "lighter"). */
export const canvasBlend = (blend: Clip["blend"]): GlobalCompositeOperation => (!blend || blend === "normal" ? "source-over" : blend === "plus-lighter" ? "lighter" : blend);

/** How to save: the picture's size, see-through or on its background colour, and the file type. */
export interface ComposeOptions {
  width: number;
  height: number;
  transparent?: boolean;
  type: "image/png" | "image/jpeg" | "image/webp";
  /** JPG and WebP: 1–100. */
  quality?: number;
  /** Enhance colours: the quick colour fix (Adjust's Enhance) on the whole picture. */
  enhance?: boolean;
  /** AI sharpen (upscale.rs): its progress shows on this queue job ("" for none). */
  sharpen?: { job: string };
}

/** A photo layer's parts picture (`Clip.parts`), when a portrait effect is on it that uses them. */
export const partsOf = (clip: Clip) => (clip.parts && clip.fx?.some((f) => isPortrait(f.kind)) ? load(clip.parts).catch(() => undefined) : Promise.resolve(undefined));

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("A picture in the image couldn't be read. Open it again, then save."));
    img.src = src;
  });
}

function sheet(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx] as const;
}

/** SVG filter markup put on the page for one drawing (remove it after); none for no markup. */
function addDefs(markup: string) {
  if (!markup) return undefined;
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  defs.setAttribute("width", "0");
  defs.setAttribute("height", "0");
  defs.style.position = "absolute";
  defs.innerHTML = markup;
  document.body.append(defs);
  return defs;
}

/** The SVG filters a CSS filter string points at (the preview's AdjustFilters, KeyFilters, warmth and RGB split). */
function checkFilters(filter: string) {
  for (const [, id] of filter.matchAll(/url\(#([^)]+)\)/g)) {
    if (!document.getElementById(id)) throw new Error("An adjustment on a picture couldn't be drawn. Try saving again.");
  }
}

/**
 * A photo opened in Craftora, read through Rust (cutout.rs `cutout_source`): drawn from its preview address it would
 * mark the canvas as another site's, which then can't be saved.
 */
export function photo(path: string): Promise<HTMLImageElement> {
  const opened = kept?.get(path) ?? openPhoto(path);
  kept?.set(path, opened);
  return opened;
}
let kept: Map<string, Promise<HTMLImageElement>> | undefined;
/** Does `work` with each photo it draws opened once: a merge draws the same big ones several times. */
export async function photosOnce<T>(work: () => Promise<T>): Promise<T> {
  kept = new Map();
  try {
    return await work();
  } finally {
    kept = undefined;
  }
}
async function openPhoto(path: string): Promise<HTMLImageElement> {
  // A project reopened after a restart hasn't let this file be read yet.
  await allowLocal(path);
  const src = URL.createObjectURL(new Blob([await invoke<ArrayBuffer>("cutout_source", { path })]));
  return load(src).finally(() => URL.revokeObjectURL(src));
}

/**
 * Draws a layer at `opacity` times its Fill, in its blend mode (the preview's `opacity` and `mix-blend-mode`: the
 * canvas takes the same mode names, "normal" being "source-over").
 */
function mixed(ctx: CanvasRenderingContext2D, tag: string, clip: Clip, opacity: number, draw: () => void, styleDrawn = false) {
  // A layer style's filter draws the Fill itself (it leaves the effects at full).
  const styled = hasStyle(clip.style);
  ctx.globalAlpha = opacity * (styled ? 1 : (clip.fillOpacity ?? 1));
  ctx.globalCompositeOperation = canvasBlend(clip.blend);
  ctx.filter = styled && !styleDrawn ? `url(#${tag}-style-${clip.id})` : "none";
  draw();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
}

/** Keeps only what the layer's mask shows of its own pixels on `ctx` (lib/mask.ts), when it has a mask in use. */
async function masked(ctx: CanvasRenderingContext2D, clip: Clip, box: MaskBox) {
  if (maskOn(clip)) applyMaskTo(ctx, await load(await usedMask(clip)), box);
}

/**
 * The photo in its crop window after its filters and effect stack (`.preview__clip-fx`'s pixels; the preview draws this
 * itself when the stack has a drawn effect), for a `bw` × `bh` box: the crop window (its sides swapped by a quarter
 * turn), and the look whose colour layers and bars go over the box.
 */
export function filteredPicture(clip: Clip, img: HTMLImageElement | HTMLCanvasElement, bw: number, bh: number, parts?: HTMLImageElement) {
  const rotate = clip.rotate ?? 0;
  const sideways = rotate === 90 || rotate === 270;
  // The crop box: the box itself, or turned a quarter inside it.
  const [iw, ih] = sideways ? [bh, bw] : [bw, bh];
  const { left, top, right, bottom } = clip.crop;
  const [keptW, keptH] = [1 - left - right, 1 - top - bottom];

  // The picture as the crop window shows it (`.preview__video`, mirrored by its own `scale: -1 1`).
  const [picture, pctx] = sheet(iw, ih);
  const [pw, ph] = [iw / keptW, ih / keptH];
  const [px, py] = [(-left / keptW) * iw, (-top / keptH) * ih];
  if (clip.mirror) {
    pctx.translate(px + pw / 2, 0);
    pctx.scale(-1, 1);
    pctx.translate(-(px + pw / 2), 0);
  }
  if (clip.straighten) {
    // Turned and grown about the frame's middle, before the mirror (as `.preview__video`'s rotate and scale).
    const k = straightenZoom(clip.straighten, pw / ph);
    pctx.translate(px + pw / 2, py + ph / 2);
    pctx.rotate((clip.straighten * Math.PI) / 180);
    pctx.scale(k, k);
    pctx.translate(-(px + pw / 2), -(py + ph / 2));
  }
  pctx.drawImage(img, px, py, pw, ph);
  // The faces found in the photo (portrait effects), placed as the picture is in the window.
  const placed = pctx.getTransform();
  const faces = (clip.faces ?? []).map((flat) => {
    const face: FacePoints = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const q = placed.transformPoint({ x: px + flat[i] * pw, y: py + flat[i + 1] * ph });
      face.push([q.x, q.y]);
    }
    return face;
  });
  // The person's parts (hair, skin) the same way, for the portrait effects.
  let partsIn: HTMLCanvasElement | undefined;
  if (parts) {
    const [pc, pg] = sheet(iw, ih);
    pg.setTransform(placed);
    pg.drawImage(parts, px, py, pw, ph);
    partsIn = pc;
  }

  // `.preview__clip-fx`: its filter, then its mirror (CSS filters before transforms).
  const own = clip.look || clip.effect || adjustSteps(clip.adjust).length ? blocksStyle([clip], 0, bw, bh) : undefined;
  const key = clip.chroma && keyLine(clip.chroma) ? `url(#key-${clip.id})` : undefined;
  // The effect stack after the rest, sized to this drawing (layerFx.ts): its first SVG run with the rest of the filter.
  const runs = fxRuns(clip.fx);
  const stack = runs[0] && !isDrawn(runs[0][0].kind) ? fxFilter(runs.shift(), iw, ih, lightPicture) : undefined;
  const filter = [key, own?.filter, stack && `url(#${stack.id})`].filter(Boolean).join(" ");
  let inner = picture;
  if (filter || own?.mirror) {
    // Clarity's blur and the effect stack are sized to the layer, so the saved picture has filters of its own for them.
    const sized = addDefs(clarityDefs(filter) + (stack?.markup ?? ""));
    try {
      checkFilters(filter);
      const [fx, fctx] = sheet(iw, ih);
      if (own?.mirror) {
        fctx.translate(iw, 0);
        fctx.scale(-1, 1);
      }
      fctx.filter = filter || "none";
      fctx.drawImage(picture, 0, 0);
      inner = fx;
    } finally {
      sized?.remove();
    }
  }
  // Then the stack's drawn effects, each one's following SVG run after it.
  for (const run of runs) {
    if (isDrawn(run[0].kind)) {
      inner = drawnFx(inner, run[0], faces, partsIn);
      continue;
    }
    const after = fxFilter(run, iw, ih, lightPicture)!;
    const defs = addDefs(after.markup);
    try {
      const [fx, fctx] = sheet(iw, ih);
      fctx.filter = `url(#${after.id})`;
      fctx.drawImage(inner, 0, 0);
      inner = fx;
    } finally {
      defs?.remove();
    }
  }
  return { inner, own };
}

/**
 * A drawn effect (layerFx.ts `isDrawn`) on `input`: an artistic one's look (lib/artFx.ts) mixed in by its Amount, or a
 * radial or zoom blur (`spinZoom`). Then made solid and kept on the layer's own pixels, as the SVG blurs are, so a
 * see-through edge stays as see-through.
 */
export function drawnFx(input: HTMLCanvasElement, f: LayerFx, faces: FacePoints[] = [], parts?: HTMLCanvasElement): HTMLCanvasElement {
  // A reshape moves the see-through edge too (a cut-out's jaw): neither laid over the original nor kept to its shape.
  if (isWarp(f.kind)) return portraitLook(input, f, faces, parts);
  if (isArt(f.kind) && f.amount >= 1) {
    // At full strength there's nothing to mix, and an artistic look is solid already.
    const art = artPicture(input, f);
    keepWhere(art.getContext("2d")!, input);
    return art;
  }
  const { width: w, height: h } = input;
  let look: HTMLCanvasElement;
  if (isArt(f.kind) || isPortrait(f.kind)) {
    const [mix, mctx] = sheet(w, h);
    mctx.drawImage(input, 0, 0);
    mctx.globalAlpha = f.amount;
    const art = isPortrait(f.kind) ? portraitLook(input, f, faces, parts) : artPicture(input, f);
    mctx.drawImage(art, 0, 0);
    [art.width, art.height] = [0, 0];
    look = mix;
  } else look = spinZoom(input, f);
  const [out, octx] = sheet(w, h);
  const defs = addDefs(`<filter id="drawn-solid" color-interpolation-filters="sRGB"><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1"/></filter>`)!;
  try {
    octx.filter = "url(#drawn-solid)";
    octx.drawImage(look, 0, 0);
    octx.filter = "none";
  } finally {
    defs.remove();
    [look.width, look.height] = [0, 0];
  }
  keepWhere(octx, input);
  return out;
}

/**
 * Radial (spin) or zoom blur: copies of `input` turned or grown about the dot, averaged. Each pass lays the picture so
 * far at half over itself moved by half the last move, so n passes make 2^n evenly spaced copies: as many as it takes
 * for the farthest pixel to move under one pixel from copy to copy. A copy laid over keeps what's under it where it
 * has no pixels, so the edges average only what's there. Focus keeps a round part sharp (as lens blur's).
 */
function spinZoom(input: HTMLCanvasElement, f: LayerFx): HTMLCanvasElement {
  const { width: w, height: h } = input;
  const [cx, cy] = [(f.x ?? 0.5) * w, (f.y ?? 0.5) * h];
  const reach = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - cx, y - cy)));
  const radial = f.kind === "radial";
  // The whole sweep: up to 30 degrees, or the last copy up to 50% bigger (by its log, so the steps grow evenly).
  const sweep = radial ? f.amount * (Math.PI / 6) : Math.log(1 + f.amount * 0.5);
  const passes = Math.min(14, Math.max(1, Math.ceil(Math.log2(sweep * reach))));
  const moved = (ctx: CanvasRenderingContext2D, by: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(cx, cy);
    if (radial) ctx.rotate(by);
    else ctx.scale(Math.exp(by), Math.exp(by));
    ctx.translate(-cx, -cy);
  };
  let [a, actx] = sheet(w, h);
  let [b, bctx] = sheet(w, h);
  actx.drawImage(input, 0, 0);
  // Radial: the copies either side of where it is (zoom grows outward from it).
  if (radial) {
    moved(actx, (-sweep / 2) * (1 - 2 ** -passes));
    actx.drawImage(input, 0, 0);
  }
  for (let i = 1; i <= passes; i++) {
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, w, h);
    bctx.drawImage(a, 0, 0);
    bctx.globalAlpha = 0.5;
    moved(bctx, sweep / 2 ** i);
    bctx.drawImage(a, 0, 0);
    bctx.globalAlpha = 1;
    [a, b, actx, bctx] = [b, a, bctx, actx];
  }
  actx.setTransform(1, 0, 0, 1, 0, 0);
  if (f.size > 0) {
    const [sharp, sctx] = sheet(w, h);
    sctx.drawImage(input, 0, 0);
    const spot = sctx.createRadialGradient(cx, cy, 0, cx, cy, f.size * 0.6 * Math.hypot(w, h));
    spot.addColorStop(0, "#fff");
    spot.addColorStop(0.55, "#fff");
    spot.addColorStop(1, "rgba(255, 255, 255, 0)");
    sctx.globalCompositeOperation = "destination-in";
    sctx.fillStyle = spot;
    sctx.fillRect(0, 0, w, h);
    actx.drawImage(sharp, 0, 0);
  }
  return a;
}

/** One photo layer as `PictureLayer` draws it: crop window, mirror, filter and effects, quarter turn, then its box. */
async function drawPicture(out: CanvasRenderingContext2D, tag: string, clip: Clip, path: string, W: number, H: number) {
  const [img, parts] = await Promise.all([photo(path), partsOf(clip)]);
  const box = layerBox(clip, img.naturalWidth / img.naturalHeight, W, H);
  const [bw, bh] = [Math.round(box.width), Math.round(box.height)];
  const rotate = clip.rotate ?? 0;
  const { inner, own } = filteredPicture(clip, img, bw, bh, parts);

  // `.preview__picture`: the crop box turned in it, then the effect's colour layers and cinema bars over the box.
  const [layer, lctx] = sheet(bw, bh);
  lctx.translate(bw / 2, bh / 2);
  lctx.rotate((rotate * Math.PI) / 180);
  lctx.drawImage(inner, -inner.width / 2, -inner.height / 2);
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  inner.width = 0;
  for (const fxLayer of own?.layers ?? []) {
    if (clip.effect !== "vignette") continue;
    // Vignette's radial-gradient(circle farthest-corner at 50% 50%, …).
    const gradient = lctx.createRadialGradient(bw / 2, bh / 2, 0, bw / 2, bh / 2, Math.hypot(bw / 2, bh / 2));
    for (const [at, colour] of vignetteStops(effectStrength(clip))) gradient.addColorStop(at, colour);
    lctx.globalAlpha = fxLayer.opacity;
    lctx.fillStyle = gradient;
    lctx.fillRect(0, 0, bw, bh);
    lctx.globalAlpha = 1;
  }
  if (own && own.bars > 0) {
    lctx.fillStyle = "#000";
    lctx.fillRect(0, 0, bw, own.bars * bh);
    lctx.fillRect(0, bh - own.bars * bh, bw, own.bars * bh);
  }
  // Its mask over the box, before its turn and style (the preview masks the box's pixels inside `.preview__picture`).
  await masked(lctx, clip, { left: 0, top: 0, width: bw, height: bh });
  const [x, y] = [Math.round(box.left), Math.round(box.top)];
  if (!clip.angle) {
    mixed(out, tag, clip, clip.opacity ?? 1, () => out.drawImage(layer, x, y));
    layer.width = 0;
    return;
  }
  // Turned about its middle after its style, as the preview's CSS `rotate` comes after its filter: the style drawn on the
  // upright layer with room round it (its filter knows the turn, so the shadow still falls the way the light says).
  // Rule: never draw with a canvas `filter` under a rotation (Chromium filters in the turned space: the stroke came out
  // distorted); text arrives already turned and is filtered with no transform, which is why it passes no turn.
  let turned = layer;
  let m = 0;
  if (hasStyle(clip.style)) {
    const s = clip.style!;
    m = Math.ceil(H * ((s.stroke?.size ?? 0) + (s.shadow ? s.shadow.distance + 1.5 * s.shadow.size : 0) + (s.glow ? 1.5 * s.glow.size : 0))) + 4;
    const [styled, sctx] = sheet(bw + 2 * m, bh + 2 * m);
    sctx.filter = `url(#${tag}-style-${clip.id})`;
    sctx.drawImage(layer, m, m);
    turned = styled;
  }
  mixed(
    out,
    tag,
    clip,
    clip.opacity ?? 1,
    () => {
      out.save();
      out.translate(x + bw / 2, y + bh / 2);
      out.rotate((clip.angle! * Math.PI) / 180);
      out.drawImage(turned, -bw / 2 - m, -bh / 2 - m);
      out.restore();
    },
    true,
  );
  layer.width = turned.width = 0;
}

/** Draws the picture: the background colour (unless see-through), then every layer from the bottom of the Layers list up. */
export async function composeImage(project: Project, options: ComposeOptions): Promise<Blob> {
  // A JPG can't be see-through: a see-through picture saves on white (a canvas left clear turns black).
  const onWhite = options.type === "image/jpeg" && project.image && !project.image.background;
  const source = onWhite ? { ...project, image: { ...project.image!, background: "#ffffff" } } : project;
  let canvas: HTMLCanvasElement;
  if (options.sharpen) {
    // The AI makes it 4× bigger: drawn smaller first, so 2× and 4× are the AI's own detail and 1× is its result shrunk back.
    const factor = sharpenFactor(options.width / (project.image?.width || options.width));
    const small = await composeCanvas(source, { ...options, width: Math.round(options.width / factor), height: Math.round(options.height / factor) });
    canvas = fitTo(await aiSharpen(options.enhance ? enhanceColours(small) : small, factor, options.sharpen.job), options.width, options.height);
  } else {
    const drawn = await composeCanvas(source, options);
    canvas = options.enhance ? enhanceColours(drawn) : drawn;
    if (canvas !== drawn) drawn.width = 0;
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, options.type, options.type === "image/png" ? undefined : (options.quality ?? 95) / 100));
  // Its pixels let go now, not when the page next cleans up: a full-size picture is ~24 MB, and Many pictures makes one
  // after another.
  canvas.width = 0;
  if (!blob) throw new Error("The picture couldn't be made. Try a smaller size.");
  return blob;
}

/** AI sharpen's size step for a picture saved at `scale` × its own size: 4 (4×), 2 (2×) or 1 (smaller sizes). */
export const sharpenFactor = (scale: number) => (scale >= 3 ? 4 : scale >= 1.5 ? 2 : 1);

/** Enhance colours (Adjust's Enhance on the whole picture, through the same filters): a new canvas. */
export function enhanceColours(picture: HTMLCanvasElement): HTMLCanvasElement {
  const defs = addDefs(stepDefs(ENHANCE))!;
  try {
    const [canvas, ctx] = sheet(picture.width, picture.height);
    ctx.filter = stepsFilter(ENHANCE)!;
    ctx.drawImage(picture, 0, 0);
    return canvas;
  } finally {
    defs.remove();
  }
}

/** AI sharpen's own AI, downloaded the first time (MB); its progress is `onSpeechProgress` "model" for `SHARPEN_ID`. */
export const SHARPEN_MB = 62;
export const SHARPEN_ID = "sharpen";

/**
 * AI sharpen (upscale.rs `upscale_picture`): the picture `factor` × bigger with its detail redrawn. `atOnce`: fails when its
 * AI isn't on this PC yet, rather than wait for the download (which starts).
 */
export async function aiSharpen(picture: HTMLCanvasElement, factor: number, job = "", atOnce = false): Promise<HTMLCanvasElement> {
  const { width: w, height: h } = picture;
  const pixels = picture.getContext("2d")!.getImageData(0, 0, w, h).data;
  const head = new TextEncoder().encode(JSON.stringify({ id: job, width: w, height: h, factor, at_once: atOnce }));
  // A little-endian length, the JSON, then the RGBA pixels.
  const body = new Uint8Array(4 + head.length + pixels.length);
  new DataView(body.buffer).setUint32(0, head.length, true);
  body.set(head, 4);
  body.set(pixels, 4 + head.length);
  const out = await invoke<ArrayBuffer>("upscale_picture", body);
  const [canvas, ctx] = sheet(w * factor, h * factor);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(out), w * factor, h * factor), 0, 0);
  return canvas;
}

/** `picture` at exactly `width` × `height` (the AI's result can be a pixel off after rounding). */
function fitTo(picture: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  if (picture.width === width && picture.height === height) return picture;
  const [canvas, ctx] = sheet(width, height);
  ctx.drawImage(picture, 0, 0, width, height);
  return canvas;
}

/**
 * The picture drawn on a canvas (`composeImage` before it's a file; the eyedropper reads it). `below`: only the layers
 * under that layer's clip (an adjustment layer's histogram). `only`: just these layers, still cut to the shape of the
 * ones they're clipped to.
 */
export async function composeCanvas(project: Project, options: Pick<ComposeOptions, "width" | "height" | "transparent"> & { below?: string; only?: ReadonlySet<string> }): Promise<HTMLCanvasElement> {
  const { width: W, height: H } = options;
  const [canvas, ctx] = sheet(W, H);
  if (!options.transparent && project.image?.background) {
    ctx.fillStyle = project.image.background;
    ctx.fillRect(0, 0, W, H);
  }
  // Layer styles and adjustment layers at this size, on the page while drawing (a canvas filter points at them like CSS
  // does), under names of this drawing's own: the histogram, the thumbnail and a save can be drawing at once.
  const tag = `compose-${crypto.randomUUID().slice(0, 8)}`;
  const styles = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  styles.setAttribute("width", "0");
  styles.setAttribute("height", "0");
  styles.style.position = "absolute";
  styles.innerHTML = project.clips
    .filter((c) => hasStyle(c.style))
    // A photo is drawn turned and its filter works in the turned drawing, as CSS does; text arrives already turned.
    .map((c) => styleFilter(`${tag}-style-${c.id}`, c.style!, H, c.fillOpacity ?? 1, { x: -W, y: -H, width: 3 * W, height: 3 * H }, c.mediaId ? (c.angle ?? 0) : 0))
    .concat(project.clips.filter(isAdjustment).map((c) => adjustmentFilter(`${tag}-adj-${c.id}`, c.adjustment)))
    .join("");
  document.body.append(styles);
  try {
    await drawLayers(project, ctx, tag, W, H, options.below, options.only);
  } finally {
    styles.remove();
  }
  return canvas;
}

let lastThumbnail: { project: Project; longSide: number; promise: Promise<string | undefined> } | undefined;

/** Small WebP preview of the composed picture (never upscaled; `undefined` when blank or unreadable). */
export async function composeThumbnail(project: Project, longSide = 480): Promise<string | undefined> {
  if (!project.image || project.clips.length === 0) return undefined;
  if (lastThumbnail?.project === project && lastThumbnail.longSide === longSide) return lastThumbnail.promise;
  const promise = (async () => {
    try {
      const max = Math.max(project.image!.width, project.image!.height);
      if (max <= 0) return undefined;
      const scale = Math.min(1, longSide / max);
      const width = Math.max(1, Math.round(project.image!.width * scale));
      const height = Math.max(1, Math.round(project.image!.height * scale));
      const canvas = await composeCanvas(project, { width, height });
      return canvas.toDataURL("image/webp", 0.8);
    } catch {
      return undefined;
    }
  })();
  lastThumbnail = { project, longSide, promise };
  return promise;
}

/** Every layer from the bottom of the Layers list up (to just under `below`'s layer, and just the `only` ones, when given). */
async function drawLayers(project: Project, ctx: CanvasRenderingContext2D, tag: string, W: number, H: number, below?: string, only?: ReadonlySet<string>) {
  // The Layers order, as the preview stacks them (z-index): bottom track first; on a track, later clips over earlier ones.
  const trackIndex = new Map(project.tracks.map((t, i) => [t.id, i]));
  const order = (c: Clip) => (project.tracks.length - (trackIndex.get(c.trackId) ?? 0)) * 10_000 + trackOrder(project, c.trackId).indexOf(c);
  const hidden = (c: Clip) => Boolean(project.tracks.find((t) => t.id === c.trackId)?.hidden);
  const shown = project.clips.filter((c) => (!only || only.has(c.id)) && !hidden(c) && c.start <= 0 && clipEnd(c) > 0);
  const byOrder = (a: Clip, b: Clip) => order(a) - order(b);

  // Each base's pixels, drawn once per drawing: the layers clipped to it show only there.
  const alphas = new Map<string, Promise<HTMLCanvasElement>>();
  const alphaOf = (base: Clip) => alphas.get(base.id) ?? alphas.set(base.id, layerAlpha(project, base, W, H)).get(base.id)!;

  for (const clip of shown.filter((c) => showsPicture(project, c) || isText(c) || isShape(c) || isAdjustment(c)).sort(byOrder)) {
    if (clip.id === below) return;
    const base = clipBase(project, clip);
    if (isAdjustment(clip)) {
      // Everything drawn so far through its filter, kept where its mask (and its base) shows, then laid back at its
      // opacity and blend (the preview's `backdrop-filter` on the layer).
      const box = { left: 0, top: 0, width: W, height: H };
      const [adjusted, actx] = sheet(W, H);
      actx.filter = `url(#${tag}-adj-${clip.id})`;
      actx.drawImage(ctx.canvas, 0, 0);
      actx.filter = "none";
      await masked(actx, clip, box);
      if (base) keepWhere(actx, await alphaOf(base));
      const opacity = (clip.opacity ?? 1) * (clip.fillOpacity ?? 1);
      if (clip.blend && clip.blend !== "normal") {
        mixed(ctx, tag, clip, clip.opacity ?? 1, () => ctx.drawImage(adjusted, 0, 0));
        adjusted.width = 0;
        continue;
      }
      // Normal: a blend from the old colours to the new by mask × opacity that keeps how see-through each pixel was
      // (laid over with source-over, a soft edge of a see-through picture would get more solid): the old taken away by
      // that share, the new added in its place.
      const [share, sctx] = sheet(W, H);
      sctx.fillStyle = "#fff";
      sctx.fillRect(0, 0, W, H);
      await masked(sctx, clip, box);
      if (base) keepWhere(sctx, await alphaOf(base));
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(share, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(adjusted, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      adjusted.width = share.width = 0;
      continue;
    }
    if (base) {
      // Clipped: drawn with its style on a sheet of its own, kept where its base has pixels, then laid on in its blend.
      const [own, octx] = sheet(W, H);
      await drawLayer(project, octx, tag, { ...clip, blend: undefined }, W, H);
      keepWhere(octx, await alphaOf(base));
      ctx.globalCompositeOperation = canvasBlend(clip.blend);
      ctx.drawImage(own, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      own.width = 0;
      continue;
    }
    await drawLayer(project, ctx, tag, clip, W, H);
  }
  // Let go now, not when the page next cleans up: a big picture's are ~100 MB each.
  for (const alpha of alphas.values()) (await alpha).width = 0;
}

/** Keeps `ctx`'s pixels only where `alpha` has them (a clipping mask). */
function keepWhere(ctx: CanvasRenderingContext2D, alpha: HTMLCanvasElement) {
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(alpha, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

/** A layer alone on a see-through sheet the picture's size: where the layers clipped to it show (the preview's too). */
export function layerAlpha(project: Project, base: Clip, W: number, H: number): Promise<HTMLCanvasElement> {
  return composeCanvas({ ...project, clips: [base] }, { width: W, height: H, transparent: true });
}

/** One photo, shape or text layer onto `ctx`, in its blend mode and with its style. */
async function drawLayer(project: Project, ctx: CanvasRenderingContext2D, tag: string, clip: Clip, W: number, H: number) {
  if (showsPicture(project, clip)) {
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!media?.source.local) throw new Error(`“${media?.name ?? "A photo"}” isn't a file on this PC, so it can't go into the picture.`);
    return drawPicture(ctx, tag, clip, media.source.url, W, H);
  }
  if (isShape(clip)) {
    const img = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(shapeSvg(clip, W, H))}`);
    if (!maskOn(clip)) return mixed(ctx, tag, clip, 1, () => ctx.drawImage(img, 0, 0, W, H));
    // Masked on a sheet of its own first, so its style follows the masked pixels.
    const [shape, sctx] = sheet(W, H);
    sctx.drawImage(img, 0, 0, W, H);
    await masked(sctx, clip, { ...shapeBox(clip, W, H), angle: clip.rotate ?? 0 });
    return mixed(ctx, tag, clip, 1, () => ctx.drawImage(shape, 0, 0));
  }
  const look = { ...clip, text: layerText(clip, W, H), color: clip.color ?? "#ffffff" };
  const text = textCanvas(look, W, H);
  if (maskOn(clip)) {
    // The preview masks the letters' own box (with what their edge and shadows reach inside it), turned with them.
    const { left, top, width, height } = textLayout(look, W, H);
    await masked(text.canvas.getContext("2d")!, clip, { left: left - text.x, top: top - text.y, width, height, angle: clip.rotate ?? 0 });
  }
  // The whole text fades as one, as CSS opacity does.
  mixed(ctx, tag, clip, clip.opacity ?? 1, () => ctx.drawImage(text.canvas, text.x, text.y));
}
