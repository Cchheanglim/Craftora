import type { LayerFx } from "../project/layerFx";
import { iris, outline, type FaceOutline, type FacePoints } from "./face";

/**
 * The Image editor's automatic portrait effects (layerFx.ts group "portrait"), drawn on a photo's crop window by
 * compose.ts `drawnFx` from the faces found in it (`Clip.faces`, placed into the window): each changes only its part of
 * every face, at full strength here (the effect's Amount mixes it in).
 */

/** Faces as kept on a layer: each face's points flat (x0, y0, x1, y1…) in shares of the photo's own picture. */
export const keptFaces = (faces: FacePoints[], w: number, h: number) => faces.map((f) => f.flatMap(([x, y]) => [Math.round((x / w) * 1e4) / 1e4, Math.round((y / h) * 1e4) / 1e4]));

/** The bounds of `points`, grown by `pad` px and kept on a `w` × `h` picture, in whole pixels. */
function bounds(points: FacePoints, pad: number, w: number, h: number) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const left = Math.max(0, Math.floor(Math.min(...xs) - pad));
  const top = Math.max(0, Math.floor(Math.min(...ys) - pad));
  return { left, top, width: Math.min(w, Math.ceil(Math.max(...xs) + pad)) - left, height: Math.min(h, Math.ceil(Math.max(...ys) + pad)) - top };
}

const sheet = (w: number, h: number) => {
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, w), Math.max(1, h)];
  return [c, c.getContext("2d", { willReadFrequently: true })!] as const;
};

/** Fills outline `name` of `face` on `g` (moved by -left, -top), and strokes it `grow` px wide so it reaches past its edge. */
function region(g: CanvasRenderingContext2D, face: FacePoints, name: FaceOutline, left: number, top: number, grow = 0) {
  g.beginPath();
  outline(face, name).forEach(([x, y], i) => (i ? g.lineTo(x - left, y - top) : g.moveTo(x - left, y - top)));
  g.closePath();
  g.fill();
  if (grow > 0) {
    g.lineWidth = grow;
    g.lineJoin = "round";
    g.stroke();
  }
}

/**
 * Each pixel of `px` moved toward `smooth` (a blurred copy) only as far as it's like it, where `mask` lets it (all of it
 * without one): a speck or a pore is, an edge or a wrinkle's shadow isn't.
 */
function likeSmooth(px: Uint8ClampedArray, smooth: Uint8ClampedArray, mask?: Uint8ClampedArray) {
  // How unlike the blurred copy a pixel may be (in 0-255 brightness) and still be smoothed: about a pore's or a speck's.
  const sigma = 22;
  for (let i = 0; i < px.length; i += 4) {
    const m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    const d = (Math.abs(px[i] - smooth[i]) * 0.3 + Math.abs(px[i + 1] - smooth[i + 1]) * 0.59 + Math.abs(px[i + 2] - smooth[i + 2]) * 0.11) / sigma;
    // A trace of the fine texture stays, so skin doesn't look like plastic.
    const k = m * Math.exp(-d * d) * 0.85;
    px[i] += (smooth[i] - px[i]) * k;
    px[i + 1] += (smooth[i + 1] - px[i + 1]) * k;
    px[i + 2] += (smooth[i + 2] - px[i + 2]) * k;
  }
}

/** The Smooth skin brush's dab: `c` (what's under the tip, and past it as far as the blur reaches) smoothed in place. */
export function smoothDab(c: HTMLCanvasElement, blur: number) {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const [soft, sg] = sheet(c.width, c.height);
  sg.filter = `blur(${blur}px)`;
  sg.drawImage(c, 0, 0);
  const shown = g.getImageData(0, 0, c.width, c.height);
  likeSmooth(shown.data, sg.getImageData(0, 0, c.width, c.height).data);
  g.putImageData(shown, 0, 0);
  [soft.width, soft.height] = [0, 0];
}

/**
 * Smooth skin: inside the face's outline, leaving the eyes, brows and lips out (soft edges), each pixel moves toward a
 * blurred copy only as far as it's like it (a speck or a pore does, an edge of the nose or a wrinkle's shadow stays),
 * so the skin softens without the face going flat.
 */
function smoothSkin(g: CanvasRenderingContext2D, input: HTMLCanvasElement, face: FacePoints) {
  const { width: W, height: H } = input;
  const span = bounds(outline(face, "oval"), 0, W, H);
  const size = Math.max(span.width, span.height);
  const box = bounds(outline(face, "oval"), size * 0.05, W, H);
  if (box.width < 8 || box.height < 8) return;
  // Where: white skin, black features, softened.
  const [hard, hg] = sheet(box.width, box.height);
  hg.fillStyle = hg.strokeStyle = "#fff";
  region(hg, face, "oval", box.left, box.top);
  hg.fillStyle = hg.strokeStyle = "#000";
  for (const part of ["leftEye", "rightEye"] as const) region(hg, face, part, box.left, box.top, size * 0.05);
  for (const part of ["leftBrow", "rightBrow"] as const) region(hg, face, part, box.left, box.top, size * 0.03);
  region(hg, face, "lips", box.left, box.top, size * 0.025);
  const [soft, sg] = sheet(box.width, box.height);
  sg.filter = `blur(${Math.max(1, size * 0.02)}px)`;
  sg.drawImage(hard, 0, 0);
  const mask = sg.getImageData(0, 0, box.width, box.height).data;
  // The blurred copy, from a little past the box so its edge isn't darkened.
  const r = Math.max(1, size * 0.012);
  const pad = Math.ceil(r * 3);
  const [blur, bg] = sheet(box.width, box.height);
  bg.filter = `blur(${r}px)`;
  bg.drawImage(input, box.left - pad, box.top - pad, box.width + 2 * pad, box.height + 2 * pad, -pad, -pad, box.width + 2 * pad, box.height + 2 * pad);
  const smooth = bg.getImageData(0, 0, box.width, box.height).data;
  const shown = g.getImageData(box.left, box.top, box.width, box.height);
  likeSmooth(shown.data, smooth, mask);
  g.putImageData(shown, box.left, box.top);
  for (const c of [hard, soft, blur]) [c.width, c.height] = [0, 0];
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Whiter teeth: the light pixels (teeth, not the mouth's dark inside or the tongue) lose most of their yellow and lighten. */
function whitenPixels(px: Uint8ClampedArray, mask?: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    const m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const w = m * smoothstep(0.28, 0.55, (Math.max(r, g, b) + Math.min(r, g, b)) / 510);
    if (w <= 0) continue;
    const grey = r * 0.3 + g * 0.59 + b * 0.11;
    // 70% less colour, a touch of blue against yellow, then a fifth of the way to white.
    const tone = (v: number, extra: number) => {
      const c = grey + (v - grey) * 0.3 + extra;
      return c + (255 - c) * 0.2;
    };
    px[i] += (tone(r, 0) - r) * w;
    px[i + 1] += (tone(g, 0) - g) * w;
    px[i + 2] += (tone(b, 6) - b) * w;
  }
}

/** Brighter eyes: lighter and a little crisper, the whites' red veins fading. */
function brightenPixels(px: Uint8ClampedArray, mask?: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    const m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    let [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const grey = r * 0.3 + g * 0.59 + b * 0.11;
    // Red in the light parts (the whites) halves.
    if (grey > 100) r -= Math.max(0, r - (g + b) / 2) * 0.5 * smoothstep(100, 160, grey);
    const lift = (v: number) => Math.min(255, 128 + (v + (255 - v) * 0.18 - 128) * 1.08);
    [r, g, b] = [lift(r), lift(g), lift(b)];
    px[i] += (r - px[i]) * m;
    px[i + 1] += (g - px[i + 1]) * m;
    px[i + 2] += (b - px[i + 2]) * m;
  }
}

/** The brushes' dabs: `c` (what's under the tip) changed in place as the matching slider changes a face. */
export function pixelDab(c: HTMLCanvasElement, kind: "whiten" | "brighten") {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const shown = g.getImageData(0, 0, c.width, c.height);
  (kind === "whiten" ? whitenPixels : brightenPixels)(shown.data);
  g.putImageData(shown, 0, 0);
}

/** A soft mask of `parts` of `face` over `box` (white inside), grown by `grow` px and softened by `soft` px. */
function partsMask(face: FacePoints, parts: readonly FaceOutline[], box: { left: number; top: number; width: number; height: number }, grow: number, soft: number) {
  const [hard, hg] = sheet(box.width, box.height);
  hg.fillStyle = hg.strokeStyle = "#fff";
  for (const part of parts) region(hg, face, part, box.left, box.top, grow);
  const [blurred, bg] = sheet(box.width, box.height);
  bg.filter = `blur(${Math.max(0.5, soft)}px)`;
  bg.drawImage(hard, 0, 0);
  const data = bg.getImageData(0, 0, box.width, box.height).data;
  for (const c of [hard, blurred]) [c.width, c.height] = [0, 0];
  return data;
}

/** The face's width in px (its outline's), the scale of every part's size. */
const faceSize = (face: FacePoints, W: number, H: number) => {
  const span = bounds(outline(face, "oval"), 0, W, H);
  return Math.max(span.width, span.height);
};

/** Whiten teeth or brighten eyes on one face: `pixels` inside the mouth's or the eyes' outline. */
function insideParts(g: CanvasRenderingContext2D, face: FacePoints, parts: readonly FaceOutline[], pixels: (px: Uint8ClampedArray, mask: Uint8ClampedArray) => void) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const box = bounds(parts.flatMap((p) => outline(face, p)), size * 0.03, W, H);
  if (box.width < 2 || box.height < 2) return;
  const mask = partsMask(face, parts, box, 0, size * 0.006);
  const shown = g.getImageData(box.left, box.top, box.width, box.height);
  pixels(shown.data, mask);
  g.putImageData(shown, box.left, box.top);
}

/** Eye colour: the iris (inside the lids, the pupil left dark) takes `colour`'s hue and strength, keeping its light and shade. */
function irisColour(g: CanvasRenderingContext2D, face: FacePoints, colour: string) {
  const { width: W, height: H } = g.canvas;
  for (const side of ["left", "right"] as const) {
    const ring = iris(face, side);
    if (ring.r < 1) continue;
    const box = bounds([[ring.x - ring.r, ring.y - ring.r], [ring.x + ring.r, ring.y + ring.r]], 2, W, H);
    const [tint, tg] = sheet(box.width, box.height);
    // The iris as a ring: none at the pupil, full from its edge, fading at the iris's own edge.
    const [cx, cy] = [ring.x - box.left, ring.y - box.top];
    const shade = tg.createRadialGradient(cx, cy, 0, cx, cy, ring.r);
    shade.addColorStop(0, "rgba(0,0,0,0)");
    shade.addColorStop(0.3, "rgba(0,0,0,0)");
    shade.addColorStop(0.45, "#000");
    shade.addColorStop(0.85, "#000");
    shade.addColorStop(1, "rgba(0,0,0,0)");
    tg.fillStyle = shade;
    tg.fillRect(0, 0, box.width, box.height);
    // Only where the lids leave it open.
    tg.globalCompositeOperation = "destination-in";
    tg.fillStyle = "#000";
    region(tg, face, side === "left" ? "leftEye" : "rightEye", box.left, box.top);
    tg.globalCompositeOperation = "source-in";
    tg.fillStyle = colour;
    tg.fillRect(0, 0, box.width, box.height);
    g.save();
    g.globalCompositeOperation = "color";
    g.drawImage(tint, box.left, box.top);
    g.restore();
    [tint.width, tint.height] = [0, 0];
  }
}

/** The Colour brush's dab: `c` (what's under the tip) in `colour`'s hue and strength, keeping its light and shade. */
export function colourDab(c: HTMLCanvasElement, colour: string) {
  const g = c.getContext("2d")!;
  g.save();
  g.globalCompositeOperation = "color";
  g.fillStyle = colour;
  g.fillRect(0, 0, c.width, c.height);
  g.restore();
}

/** Eye colour's starting colour: a clear blue. */
export const IRIS_COLOUR = "#3d7fc4";

/** Portrait effect `f` at full strength on `input` (a copy), for every face in `faces` (`input`'s own pixels). */
export function portraitLook(input: HTMLCanvasElement, f: LayerFx, faces: FacePoints[]): HTMLCanvasElement {
  const [out, g] = sheet(input.width, input.height);
  g.drawImage(input, 0, 0);
  for (const face of faces) {
    if (f.kind === "smoothskin") smoothSkin(g, input, face);
    else if (f.kind === "teeth") insideParts(g, face, ["mouth"], whitenPixels);
    else if (f.kind === "eyes") insideParts(g, face, ["leftEye", "rightEye"], brightenPixels);
    else if (f.kind === "iris") irisColour(g, face, f.colour ?? IRIS_COLOUR);
  }
  return out;
}
