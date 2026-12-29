/**
 * Image editor layer masks (`Clip.mask`): a greyscale picture over the layer's own box, white shows, black hides. The
 * preview masks with CSS (`maskStyle`), the saved picture with a canvas (`applyMaskTo`), so the file is the screen.
 */
import type { CSSProperties } from "react";
import { layerBox } from "../project/layerBox";
import { isShape, isText, type Clip } from "../project/model";
import { shapeBox } from "../project/shapes";
import { hexOf, invert, multiply, photoToImage, rgbOf, type Affine, type PaintColours } from "./paint";
import { layerText, textLayout } from "./textPicture";

/** The largest side a mask is made at. */
const MAX_MASK_SIDE = 4096;

/** A mask's pixel size for a `width` × `height` box, capped at `MAX_MASK_SIDE`. */
export function maskSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, MAX_MASK_SIDE / Math.max(1e-6, width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

function maskCanvas(width: number, height: number) {
  const size = maskSize(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  return [canvas, canvas.getContext("2d")!] as const;
}

/** A new mask for a layer `width` × `height` image pixels big, all shown (white) or all hidden (black). */
export function blankMask(width: number, height: number, fill: "white" | "black"): string {
  const [canvas, ctx] = maskCanvas(width, height);
  ctx.fillStyle = fill === "white" ? "#ffffff" : "#000000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/**
 * A layer's mask cut to a shape (the crop window's Shape): `path` in a 100 × 100 box stretched over the whole layer, white
 * inside and black outside, on `under` (the mask it had, kept inside the shape) or all white.
 */
export async function shapeMask(path: string, width: number, height: number, under?: string): Promise<string> {
  const [canvas, ctx] = maskCanvas(width, height);
  const load = async (src: string) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  };
  if (under) ctx.drawImage(await load(under), 0, 0, canvas.width, canvas.height);
  else {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#000"/><path d="${path}" fill="#fff" fill-rule="evenodd"/></svg>`;
  // Multiplied: what the old mask hid stays hidden, and everything outside the shape goes.
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`), 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** The layer's mask is used: it has one and it isn't switched off. */
export const maskOn = (clip: Pick<Clip, "mask" | "maskOff">): clip is Pick<Clip, "maskOff"> & { mask: string } => Boolean(clip.mask && !clip.maskOff);

type MaskSettings = Pick<Clip, "mask" | "maskDensity" | "maskFeather">;
const usedKey = (c: MaskSettings) => `${c.maskDensity ?? 1}|${c.maskFeather ?? 0}|${c.mask}`;
/** Masks made with their settings, the newest last (a few kept: each is a picture). */
const used = new Map<string, { url?: string; promise: Promise<string> }>();
const madeListeners = new Set<() => void>();

/** Calls `listener` each time a mask with settings is ready (the preview draws it then); returns the unsubscribe. */
export function onMaskMade(listener: () => void): () => void {
  madeListeners.add(listener);
  return () => void madeListeners.delete(listener);
}

/**
 * The mask as it's used: the painted mask with its Feather (blurred by that share of its width, its edges carried on
 * past the border so they don't darken) and its Density (black lifted toward white), made once per mask and settings
 * on a canvas, so the preview, the saved picture and Apply all use the same pixels. The painted mask when neither is set.
 */
export function usedMask(clip: MaskSettings & { mask: string }): Promise<string> {
  const density = clamp01(clip.maskDensity ?? 1);
  const feather = Math.max(0, clip.maskFeather ?? 0);
  if (density >= 1 && feather <= 0) return Promise.resolve(clip.mask);
  const key = usedKey(clip);
  const known = used.get(key);
  if (known) return known.promise;
  const entry: { url?: string; promise: Promise<string> } = {
    promise: new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Couldn't read the layer mask."));
      img.src = clip.mask;
    }).then((img) => {
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const r = feather * w;
      if (r > 0) {
        const pad = Math.ceil(3 * r);
        const big = document.createElement("canvas");
        big.width = w + 2 * pad;
        big.height = h + 2 * pad;
        const b = big.getContext("2d")!;
        b.drawImage(img, pad, pad);
        // The edge rows and columns stretched outward, corners from the corner pixels.
        b.drawImage(img, 0, 0, w, 1, pad, 0, w, pad);
        b.drawImage(img, 0, h - 1, w, 1, pad, pad + h, w, pad);
        b.drawImage(img, 0, 0, 1, h, 0, pad, pad, h);
        b.drawImage(img, w - 1, 0, 1, h, pad + w, pad, pad, h);
        for (const [sx, sy, dx, dy] of [[0, 0, 0, 0], [w - 1, 0, pad + w, 0], [0, h - 1, 0, pad + h], [w - 1, h - 1, pad + w, pad + h]]) b.drawImage(img, sx, sy, 1, 1, dx, dy, pad, pad);
        ctx.filter = `blur(${r}px)`;
        ctx.drawImage(big, -pad, -pad);
        ctx.filter = "none";
      } else {
        ctx.drawImage(img, 0, 0);
      }
      if (density < 1) {
        const data = ctx.getImageData(0, 0, w, h);
        const px = data.data;
        for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = 255 - density * (255 - px[i + c]);
        ctx.putImageData(data, 0, 0);
      }
      entry.url = canvas.toDataURL("image/png");
      madeListeners.forEach((l) => l());
      return entry.url;
    }),
  };
  entry.promise.catch(() => used.delete(key));
  used.set(key, entry);
  // shortcut: keeps the 24 newest; a document with more feathered masks than that remakes them as it's drawn.
  if (used.size > 24) used.delete(used.keys().next().value!);
  return entry.promise;
}

/** `usedMask` for drawing right now: the made one when ready, else the painted mask (and it's being made). */
export function usedMaskNow(clip: MaskSettings & { mask: string }): string {
  if ((clip.maskDensity ?? 1) >= 1 && !(clip.maskFeather ?? 0)) return clip.mask;
  const known = used.get(usedKey(clip));
  if (known?.url) return known.url;
  void usedMask(clip).catch(() => {});
  return clip.mask;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The mask's pixels turned to their opposite (Invert): what it showed it hides. */
export async function invertedMask(mask: string): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const m = new Image();
    m.onload = () => resolve(m);
    m.onerror = () => reject(new Error("Couldn't read the layer mask."));
    m.src = mask;
  });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < data.data.length; i += 4) for (let c = 0; c < 3; c++) data.data[i + c] = 255 - data.data[i + c];
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * The layer's mask as CSS on the element holding its pixels; nothing when it has none or it's switched off. `place`: for
 * an element covering the whole `width` × `height` frame (a shape's picture), the layer's box in it and its turn.
 */
export function maskStyle(clip: Pick<Clip, "mask" | "maskOff" | "maskDensity" | "maskFeather">, place?: { width: number; height: number; box: MaskBox }): CSSProperties {
  if (!maskOn(clip)) return {};
  const mask = usedMaskNow(clip);
  let image = `url("${mask}")`;
  if (place) {
    const { width, height, box } = place;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="${mask}" x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" preserveAspectRatio="none" transform="rotate(${box.angle ?? 0} ${box.left + box.width / 2} ${box.top + box.height / 2})"/></svg>`;
    image = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }
  return {
    maskImage: image,
    maskMode: "luminance",
    maskSize: "100% 100%",
    maskRepeat: "no-repeat",
    WebkitMaskImage: image,
    WebkitMaskSize: "100% 100%",
    WebkitMaskRepeat: "no-repeat",
  };
}

/** Where a mask lies on a canvas: the layer's box (before its turn) and its turn about the box centre, in degrees. */
export interface MaskBox {
  left: number;
  top: number;
  width: number;
  height: number;
  angle?: number;
}

/**
 * Keeps only what the mask shows of what's already on `ctx` (one layer's own pixels): the mask's brightness becomes
 * alpha (as CSS `mask-mode: luminance`), stretched over `box`; everything outside the box goes, as CSS hides it.
 */
export function applyMaskTo(ctx: CanvasRenderingContext2D, mask: CanvasImageSource & { width: number; height: number }, box: MaskBox) {
  const alpha = document.createElement("canvas");
  alpha.width = mask.width;
  alpha.height = mask.height;
  const actx = alpha.getContext("2d")!;
  actx.drawImage(mask, 0, 0);
  const data = actx.getImageData(0, 0, alpha.width, alpha.height);
  lumaToAlpha(data.data);
  actx.putImageData(data, 0, 0);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.globalCompositeOperation = "destination-in";
  ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
  ctx.rotate(((box.angle ?? 0) * Math.PI) / 180);
  ctx.drawImage(alpha, -box.width / 2, -box.height / 2, box.width, box.height);
  ctx.restore();
}

/** RGBA pixels in place: alpha = luminance × alpha (CSS mask luminance weights), colour white. */
export function lumaToAlpha(px: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    px[i + 3] = Math.round(((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) * px[i + 3]) / 255);
    px[i] = px[i + 1] = px[i + 2] = 255;
  }
}

/** RGBA pixels in place: opaque greyscale from the alpha channel (alpha 255 = white, 0 = black). */
export function alphaToGrey(px: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    px[i] = px[i + 1] = px[i + 2] = px[i + 3];
    px[i + 3] = 255;
  }
}

/** A cut-out photo's alpha channel turned into a greyscale layer mask sized to `clip`'s mask box on `W` × `H`. */
export function cutoutMask(clip: Clip, cutout: HTMLImageElement, W: number, H: number): string {
  const nw = Math.max(1, cutout.naturalWidth || cutout.width);
  const nh = Math.max(1, cutout.naturalHeight || cutout.height);
  const box = layerBox(clip, nw / nh, W, H);
  const [canvas, ctx] = maskCanvas(box.width, box.height);
  const toMask = photoToMask(clip, { width: nw, height: nh }, W, H, canvas);
  ctx.setTransform(toMask[0], toMask[1], toMask[2], toMask[3], toMask[4], toMask[5]);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(cutout, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  alphaToGrey(data.data);
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}

type PlacedPhoto = Parameters<typeof photoToImage>[0];

/** Photo pixel → mask pixel for a photo layer (`clip`) whose mask image is `mask` (`width` × `height`). */
export function photoToMask(
  clip: PlacedPhoto,
  natural: { width: number; height: number },
  W: number,
  H: number,
  mask: { width: number; height: number },
): Affine {
  const box = layerBox(clip, natural.width / natural.height, W, H);
  return multiply(maskAffine({ ...box, angle: 0 }, mask), photoToImage({ ...clip, angle: 0 }, natural, W, H, false));
}

/**
 * Pure affine remapping between `before`'s mask and `after`'s mask so every mask pixel stays on the same photo pixel
 * after changing `mirror`, `rotate` or `crop`. `oldMask` defaults to `before`'s box size (with the 4096 cap).
 */
export function remapMaskAffine(
  before: PlacedPhoto,
  after: PlacedPhoto,
  natural: { width: number; height: number },
  W: number,
  H: number,
  oldMask?: { width: number; height: number },
): { size: { width: number; height: number }; newToOld: Affine; oldToNew: Affine } {
  const aspect = natural.width / natural.height;
  const oldBox = layerBox(before, aspect, W, H);
  const newBox = layerBox(after, aspect, W, H);
  const oldSize = oldMask ?? maskSize(oldBox.width, oldBox.height);
  const size = maskSize(newBox.width, newBox.height);
  const toOld = photoToMask(before, natural, W, H, oldSize);
  const toNew = photoToMask(after, natural, W, H, size);
  return {
    size,
    newToOld: multiply(toOld, invert(toNew)),
    oldToNew: multiply(toNew, invert(toOld)),
  };
}

/**
 * Redraws `mask` (`before`'s layer mask) so it stays on the same photo pixels after `mirror` / `rotate` / `crop`
 * changes to `after`. Photo areas that the old mask didn't cover (e.g. revealed by a wider crop) become white (shown).
 */
export async function remapMask(
  before: PlacedPhoto,
  after: PlacedPhoto,
  mask: string,
  natural: { width: number; height: number },
  W: number,
  H: number,
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const m = new Image();
    m.onload = () => resolve(m);
    m.onerror = () => reject(new Error("Couldn't read the layer mask."));
    m.src = mask;
  });
  const nw = Math.max(1, natural.width);
  const nh = Math.max(1, natural.height);
  const oldSize = { width: Math.max(1, img.naturalWidth || img.width), height: Math.max(1, img.naturalHeight || img.height) };
  const { size, oldToNew } = remapMaskAffine(before, after, { width: nw, height: nh }, W, H, oldSize);
  const [canvas, ctx] = maskCanvas(size.width, size.height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(oldToNew[0], oldToNew[1], oldToNew[2], oldToNew[3], oldToNew[4], oldToNew[5]);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/** A shape's mask for the shape flipped: the box it lies on is turned with the shape, so it's only mirrored. */
export async function mirroredMask(mask: string): Promise<string> {
  const img = new Image();
  img.src = mask;
  await img.decode();
  const [canvas, ctx] = maskCanvas(img.naturalWidth, img.naturalHeight);
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Rec. 709 luminance (0..255), matching `lumaToAlpha`. */
export const lumaOf = (r: number, g: number, b: number) => Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));

/** A `#rrggbb` colour as its Rec. 709 grey `#vvvvvv` (black stays black, white stays white). */
export function greyHex(hex: string): string {
  const [r, g, b] = rgbOf(hex);
  const v = lumaOf(r, g, b);
  return hexOf(v, v, v);
}

/** Both paint swatches converted to their Rec. 709 greys. */
export const greysOf = (colours: PaintColours): PaintColours => ({ fg: greyHex(colours.fg), bg: greyHex(colours.bg) });

/** The layer's mask box and turn (deg) on a `W` × `H` image: shapes, text, or photos (`photoAspect` = natural w/h). */
export function clipMaskBox(clip: Clip, W: number, H: number, photoAspect = W / H): MaskBox {
  if (isShape(clip)) return { ...shapeBox(clip, W, H), angle: clip.rotate ?? 0 };
  if (isText(clip)) {
    const look = { ...clip, text: layerText(clip, W, H), color: clip.color ?? "#ffffff" };
    const { left, top, width, height } = textLayout(look, W, H);
    return { left, top, width, height, angle: clip.rotate ?? 0 };
  }
  return { ...layerBox(clip, photoAspect, W, H), angle: clip.angle ?? 0 };
}

/** Picture pixel → mask pixel: inverts placing the `mask` (`width` × `height`) over `box` and turning by `box.angle`. */
export function maskAffine(box: MaskBox, mask: { width: number; height: number }): Affine {
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  const r = ((box.angle ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(r), Math.sin(r)];
  const sx = mask.width / Math.max(1e-6, box.width);
  const sy = mask.height / Math.max(1e-6, box.height);
  return [
    cos * sx,
    -sin * sy,
    sin * sx,
    cos * sy,
    (-cx * cos - cy * sin + box.width / 2) * sx,
    (cx * sin - cy * cos + box.height / 2) * sy,
  ];
}
