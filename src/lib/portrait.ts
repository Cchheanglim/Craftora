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
 * Smooth skin over all the skin the parts finder found (face, neck, arms: `parts`' green and blue), the eyes, brows and
 * lips of every face left out, at the biggest face's scale.
 */
function skinEverywhere(g: CanvasRenderingContext2D, input: HTMLCanvasElement, faces: FacePoints[], parts: HTMLCanvasElement) {
  const { width: W, height: H } = input;
  const size = Math.max(...faces.map((f) => faceSize(f, W, H)));
  const found = parts.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  const [hard, hg] = sheet(W, H);
  const skin = new ImageData(W, H);
  for (let i = 0; i < found.length; i += 4) {
    const v = Math.max(found[i + 1], found[i + 2]);
    skin.data[i] = skin.data[i + 1] = skin.data[i + 2] = v;
    skin.data[i + 3] = 255;
  }
  hg.putImageData(skin, 0, 0);
  hg.fillStyle = hg.strokeStyle = "#000";
  for (const face of faces) {
    const s = faceSize(face, W, H);
    for (const part of ["leftEye", "rightEye"] as const) region(hg, face, part, 0, 0, s * 0.05);
    for (const part of ["leftBrow", "rightBrow"] as const) region(hg, face, part, 0, 0, s * 0.03);
    region(hg, face, "lips", 0, 0, s * 0.025);
  }
  const [soft, sg] = sheet(W, H);
  sg.filter = `blur(${Math.max(1, size * 0.015)}px)`;
  sg.drawImage(hard, 0, 0);
  const mask = sg.getImageData(0, 0, W, H).data;
  const [blur, bg] = sheet(W, H);
  bg.filter = `blur(${Math.max(1, size * 0.012)}px)`;
  bg.drawImage(input, 0, 0);
  const shown = g.getImageData(0, 0, W, H);
  likeSmooth(shown.data, bg.getImageData(0, 0, W, H).data, mask);
  g.putImageData(shown, 0, 0);
  for (const c of [hard, soft, blur]) [c.width, c.height] = [0, 0];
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

/**
 * Whiter teeth: the light pixels that aren't red (teeth, not the mouth's dark inside, the tongue, the gums or the lips)
 * lose most of their yellow and lighten.
 */
function whitenPixels(px: Uint8ClampedArray, mask?: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    const m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const red = (r - (g + b) / 2) / 255;
    const w = m * smoothstep(0.28, 0.55, (Math.max(r, g, b) + Math.min(r, g, b)) / 510) * (1 - smoothstep(0.08, 0.16, red));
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

/** Brighter eyes: the whites lighter and less red, the iris a little lighter and crisper (lashes and lids stay). */
function brightenPixels(px: Uint8ClampedArray, mask?: Uint8ClampedArray) {
  for (let i = 0; i < px.length; i += 4) {
    let m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    let [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const grey = r * 0.3 + g * 0.59 + b * 0.11;
    // Mostly the light parts (the whites); the iris a little, the lashes not at all.
    m *= 0.15 + 0.85 * smoothstep(70, 150, grey);
    // Red in the whites halves.
    r -= Math.max(0, r - (g + b) / 2) * 0.5 * smoothstep(100, 160, grey);
    const lift = (v: number) => Math.min(255, 128 + (v + (255 - v) * 0.12 - 128) * 1.05);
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

/** A soft mask of `parts` of `face` over `box` (white inside), softened by `soft` px inward, so it never spills past them. */
function partsMask(face: FacePoints, parts: readonly FaceOutline[], box: { left: number; top: number; width: number; height: number }, soft: number) {
  const [hard, hg] = sheet(box.width, box.height);
  hg.fillStyle = "#fff";
  hg.strokeStyle = "#000";
  for (const part of parts) region(hg, face, part, box.left, box.top);
  // Pulled in from the outline, so the blur fades out inside it.
  hg.globalCompositeOperation = "source-atop";
  for (const part of parts) {
    hg.beginPath();
    outline(face, part).forEach(([x, y], i) => (i ? hg.lineTo(x - box.left, y - box.top) : hg.moveTo(x - box.left, y - box.top)));
    hg.closePath();
    hg.lineWidth = soft * 2;
    hg.stroke();
  }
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
  const mask = partsMask(face, parts, box, size * 0.004);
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
    // Most of the colour, so the iris keeps some of its own and its pattern shows.
    g.globalAlpha = 0.7;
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

/** `colour` laid on `g` where `mask` (white or opaque) shows: its hue and strength ("color") at `alpha`, and `deep` of it
 *  multiplied in so it reads as colour on the skin rather than a tint. */
function colourIn(g: CanvasRenderingContext2D, mask: HTMLCanvasElement, left: number, top: number, colour: string, alpha: number, deep: number) {
  const [tint, tg] = sheet(mask.width, mask.height);
  tg.drawImage(mask, 0, 0);
  tg.globalCompositeOperation = "source-in";
  tg.fillStyle = colour;
  tg.fillRect(0, 0, mask.width, mask.height);
  g.save();
  g.globalAlpha = alpha;
  g.globalCompositeOperation = "color";
  g.drawImage(tint, left, top);
  if (deep > 0) {
    g.globalAlpha = deep;
    g.globalCompositeOperation = "multiply";
    g.drawImage(tint, left, top);
  }
  g.restore();
  [tint.width, tint.height] = [0, 0];
}

/** A see-through canvas the size of `box` with `data`'s brightness as how opaque it is (a mask to colour through). */
function alphaOf(data: Uint8ClampedArray, w: number, h: number) {
  const [c, g] = sheet(w, h);
  const px = new ImageData(w, h);
  for (let i = 0; i < data.length; i += 4) px.data[i + 3] = data[i];
  g.putImageData(px, 0, 0);
  return c;
}

/** Lip colour: the lips (their outline less the mouth's opening), edges kept soft and inside. */
function lipColour(g: CanvasRenderingContext2D, face: FacePoints, colour: string) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const box = bounds(outline(face, "lips"), size * 0.02, W, H);
  if (box.width < 2 || box.height < 2) return;
  const lips = partsMask(face, ["lips"], box, size * 0.004);
  const mouth = partsMask(face, ["mouth"], box, 0.5);
  for (let i = 0; i < lips.length; i += 4) lips[i] = Math.max(0, lips[i] - mouth[i]);
  const mask = alphaOf(lips, box.width, box.height);
  colourIn(g, mask, box.left, box.top, colour, 0.75, 0.25);
  [mask.width, mask.height] = [0, 0];
}

/** Blush: a soft round of colour high on each cheek, between the eye's outer corner and the mouth's, a little outward. */
function blush(g: CanvasRenderingContext2D, face: FacePoints, colour: string) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const nose = face[1];
  for (const [eye, mouth] of [[33, 61], [263, 291]] as const) {
    let [x, y] = [face[eye][0] * 0.45 + face[mouth][0] * 0.55, face[eye][1] * 0.45 + face[mouth][1] * 0.55];
    const d = Math.hypot(x - nose[0], y - nose[1]) || 1;
    [x, y] = [x + ((x - nose[0]) / d) * size * 0.06, y + ((y - nose[1]) / d) * size * 0.06];
    const r = size * 0.13;
    const box = bounds([[x - r, y - r], [x + r, y + r]], 1, W, H);
    const [spot, sg] = sheet(box.width, box.height);
    const soft = sg.createRadialGradient(x - box.left, y - box.top, 0, x - box.left, y - box.top, r);
    soft.addColorStop(0, "#000");
    soft.addColorStop(1, "rgba(0,0,0,0)");
    sg.fillStyle = soft;
    sg.fillRect(0, 0, box.width, box.height);
    colourIn(g, spot, box.left, box.top, colour, 0.35, 0.3);
    [spot.width, spot.height] = [0, 0];
  }
}

/** Hair colour: the hair the parts finder found (`parts`' red) in `colour`'s hue, a little of it multiplied in for depth. */
function hairColour(g: CanvasRenderingContext2D, parts: HTMLCanvasElement, colour: string) {
  const { width: W, height: H } = g.canvas;
  const data = parts.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  const mask = alphaOf(data, W, H);
  colourIn(g, mask, 0, 0, colour, 0.85, 0.2);
  [mask.width, mask.height] = [0, 0];
}

/** Which way `face` sits in the drawing: `along` from its cheek at point 234 to the one at 454, `down` from its forehead to
 *  its chin (unit steps), so a mirrored, turned or tilted face is changed as an upright one is. */
function facing(face: FacePoints) {
  const step = (a: number, b: number): [number, number] => {
    const [x, y] = [face[b][0] - face[a][0], face[b][1] - face[a][1]];
    const d = Math.hypot(x, y) || 1;
    return [x / d, y / d];
  };
  return { along: step(234, 454), down: step(10, 152) };
}

/** A warp's pull: inside radius `r` of `x`, `y`, pixels move by `dx`, `dy` (or, with `grow`, away from the middle by that
 *  share of their distance; less toward the edge), as Liquify's Push, Grow and Shrink. */
interface Pull {
  x: number;
  y: number;
  r: number;
  dx?: number;
  dy?: number;
  grow?: number;
}

/**
 * `src` (`w` × `h` pixels) with `pulls` applied, into `dst`: each pixel takes the colour from where the pulls move it
 * from (blended between the four pixels round that spot), so it stays smooth.
 */
function warpPixels(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, pulls: Pull[]) {
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let [sx, sy] = [x, y];
      for (const p of pulls) {
        const t = Math.hypot(sx - p.x, sy - p.y) / p.r;
        if (t >= 1) continue;
        const f = (1 - t * t) ** 2;
        if (p.grow) [sx, sy] = [p.x + (sx - p.x) * (1 - p.grow * f), p.y + (sy - p.y) * (1 - p.grow * f)];
        else [sx, sy] = [sx - (p.dx ?? 0) * f, sy - (p.dy ?? 0) * f];
      }
      const i = (y * w + x) * 4;
      const [x0, y0] = [Math.max(0, Math.min(w - 1, Math.floor(sx))), Math.max(0, Math.min(h - 1, Math.floor(sy)))];
      const [x1, y1] = [Math.min(w - 1, x0 + 1), Math.min(h - 1, y0 + 1)];
      const [fx, fy] = [Math.max(0, Math.min(1, sx - x0)), Math.max(0, Math.min(1, sy - y0))];
      const [a, b, c, d] = [(y0 * w + x0) * 4, (y0 * w + x1) * 4, (y1 * w + x0) * 4, (y1 * w + x1) * 4];
      // Each by how solid it is: a see-through pixel's black doesn't darken the edge.
      const [wa, wb, wc, wd] = [(1 - fx) * (1 - fy) * src[a + 3], fx * (1 - fy) * src[b + 3], (1 - fx) * fy * src[c + 3], fx * fy * src[d + 3]];
      const alpha = wa + wb + wc + wd;
      if (alpha > 0) for (let k = 0; k < 3; k++) dst[i + k] = (src[a + k] * wa + src[b + k] * wb + src[c + k] * wc + src[d + k] * wd) / alpha;
      dst[i + 3] = alpha;
    }
}

/** `pulls` applied to `g`'s pixels inside `box` (the pulls in `g`'s own pixels). */
function warpIn(g: CanvasRenderingContext2D, box: { left: number; top: number; width: number; height: number }, pulls: Pull[]) {
  if (box.width < 2 || box.height < 2 || !pulls.length) return;
  const from = g.getImageData(box.left, box.top, box.width, box.height);
  const to = new ImageData(box.width, box.height);
  warpPixels(from.data, to.data, box.width, box.height, pulls.map((p) => ({ ...p, x: p.x - box.left, y: p.y - box.top })));
  g.putImageData(to, box.left, box.top);
}

/** Face shape at `amount` (0..1) for a `face` `size` px big: a slimmer jaw and cheeks, bigger eyes, or the mouth's corners
 *  lifted into a smile, as the pulls that do it. */
export function shapePulls(face: FacePoints, kind: "slim" | "bigeyes" | "smile", amount: number, size: number): Pull[] {
  const pulls: Pull[] = [];
  const { along, down } = facing(face);
  if (kind === "slim") {
    // The cheeks and the jaw down to the chin, each side toward the face's middle.
    for (const i of [234, 93, 132, 58, 172, 136, 150, 454, 323, 361, 288, 397, 365, 379]) {
      const [x, y] = face[i];
      const by = Math.sign((face[1][0] - x) * along[0] + (face[1][1] - y) * along[1]) * size * 0.022 * amount;
      pulls.push({ x, y, r: size * 0.16, dx: along[0] * by, dy: along[1] * by });
    }
  } else if (kind === "bigeyes") {
    for (const [iris, inner, outer] of [[468, 133, 33], [473, 362, 263]] as const) {
      const r = Math.hypot(face[inner][0] - face[outer][0], face[inner][1] - face[outer][1]) * 0.9;
      pulls.push({ x: face[iris][0], y: face[iris][1], r, grow: 0.22 * amount });
    }
  } else {
    // Each corner up and a little outward.
    for (const [corner, dir] of [[61, -1], [291, 1]] as const) {
      const [x, y] = face[corner];
      const [out, up] = [dir * size * 0.008 * amount, size * 0.022 * amount];
      pulls.push({ x, y, r: size * 0.1, dx: along[0] * out - down[0] * up, dy: along[1] * out - down[1] * up });
    }
  }
  return pulls;
}

/** `shapePulls` applied to `face`'s pixels on `g`. */
function reshape(g: CanvasRenderingContext2D, face: FacePoints, kind: "slim" | "bigeyes" | "smile", amount: number) {
  const { width: W, height: H } = g.canvas;
  const pulls = shapePulls(face, kind, amount, faceSize(face, W, H));
  const reach = Math.max(...pulls.map((p) => p.r));
  warpIn(g, bounds(pulls.map((p): [number, number] => [p.x, p.y]), reach, W, H), pulls);
}

/** The Liquify brush's dab: `c` (what's under the tip, `pad` past it) pushed by `dx`, `dy`, or grown or shrunk at `grow`. */
export function liquifyDab(c: HTMLCanvasElement, r: number, pull: { dx?: number; dy?: number; grow?: number }) {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  warpIn(g, { left: 0, top: 0, width: c.width, height: c.height }, [{ x: c.width / 2, y: c.height / 2, r, ...pull }]);
}

/** The skin of `face` as a soft mask over `box`: the parts finder's face skin when found, else its outline; eyes, brows
 *  and lips left out. */
function skinMask(face: FacePoints, box: { left: number; top: number; width: number; height: number }, size: number, parts?: HTMLCanvasElement) {
  const [hard, hg] = sheet(box.width, box.height);
  if (parts) {
    const found = parts.getContext("2d", { willReadFrequently: true })!.getImageData(box.left, box.top, box.width, box.height).data;
    const skin = new ImageData(box.width, box.height);
    for (let i = 0; i < found.length; i += 4) {
      skin.data[i] = skin.data[i + 1] = skin.data[i + 2] = found[i + 1];
      skin.data[i + 3] = 255;
    }
    hg.putImageData(skin, 0, 0);
  } else {
    hg.fillStyle = "#fff";
    region(hg, face, "oval", box.left, box.top);
  }
  hg.fillStyle = hg.strokeStyle = "#000";
  for (const part of ["leftEye", "rightEye"] as const) region(hg, face, part, box.left, box.top, size * 0.05);
  for (const part of ["leftBrow", "rightBrow"] as const) region(hg, face, part, box.left, box.top, size * 0.03);
  region(hg, face, "lips", box.left, box.top, size * 0.025);
  const [soft, sg] = sheet(box.width, box.height);
  sg.filter = `blur(${Math.max(1, size * 0.02)}px)`;
  sg.drawImage(hard, 0, 0);
  [hard.width, hard.height] = [0, 0];
  return soft;
}

/**
 * Remove shine: on the skin, the shiny spots (much lighter than the skin round them, and pale) go back toward the skin
 * round them; Even skin tone: the skin's colour (not its light and shade) evened toward its own colour nearby.
 */
function skinTone(g: CanvasRenderingContext2D, input: HTMLCanvasElement, face: FacePoints, kind: "shine" | "tone", parts?: HTMLCanvasElement) {
  const { width: W, height: H } = input;
  const size = faceSize(face, W, H);
  const box = bounds(outline(face, "oval"), size * 0.05, W, H);
  if (box.width < 8 || box.height < 8) return;
  const mask = skinMask(face, box, size, parts);
  const r = size * (kind === "shine" ? 0.03 : 0.05);
  const pad = Math.ceil(r * 2);
  const [near, ng] = sheet(box.width, box.height);
  ng.filter = `blur(${r}px)`;
  ng.drawImage(input, box.left - pad, box.top - pad, box.width + 2 * pad, box.height + 2 * pad, -pad, -pad, box.width + 2 * pad, box.height + 2 * pad);
  if (kind === "tone") {
    // The nearby colour laid on in "color" through the skin mask: the light and shade stay.
    ng.filter = "none";
    ng.globalCompositeOperation = "destination-in";
    ng.drawImage(alphaOf(mask.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, box.width, box.height).data, box.width, box.height), 0, 0);
    g.save();
    g.globalAlpha = 0.8;
    g.globalCompositeOperation = "color";
    g.drawImage(near, box.left, box.top);
    g.restore();
  } else {
    const m = mask.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, box.width, box.height).data;
    const around = ng.getImageData(0, 0, box.width, box.height).data;
    const shown = g.getImageData(box.left, box.top, box.width, box.height);
    const px = shown.data;
    for (let i = 0; i < px.length; i += 4) {
      if (m[i] <= 0) continue;
      const light = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
      const skin = around[i] * 0.3 + around[i + 1] * 0.59 + around[i + 2] * 0.11;
      const pale = 1 - (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2])) / 255;
      const k = (m[i] / 255) * smoothstep(8, 40, light - skin) * smoothstep(0.6, 0.85, pale) * 0.85;
      for (let c = 0; c < 3; c++) px[i + c] += (around[i + c] - px[i + c]) * k;
    }
    g.putImageData(shown, box.left, box.top);
  }
  for (const c of [mask, near]) [c.width, c.height] = [0, 0];
}

/** Lighter under-eyes: a soft oval just under each eye a little lighter and less purple. */
function underEyes(g: CanvasRenderingContext2D, face: FacePoints) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const { along, down } = facing(face);
  for (const [inner, outer, low] of [[133, 33, 145], [362, 263, 374]] as const) {
    const width = Math.hypot(face[inner][0] - face[outer][0], face[inner][1] - face[outer][1]);
    // Under the eye's middle, a little past its lower lid.
    const [mx, my] = [(face[inner][0] + face[outer][0]) / 2, (face[inner][1] + face[outer][1]) / 2];
    const under = (face[low][0] - mx) * down[0] + (face[low][1] - my) * down[1] + size * 0.045;
    const [x, y] = [mx + down[0] * under, my + down[1] * under];
    const [rx, ry] = [width * 0.6, size * 0.04];
    const box = bounds([[x, y]], Math.max(rx, ry) + 1, W, H);
    if (box.width < 2 || box.height < 2) continue;
    const [spot, sg] = sheet(box.width, box.height);
    sg.translate(x - box.left, y - box.top);
    sg.rotate(Math.atan2(along[1], along[0]));
    sg.scale(rx / ry, 1);
    const soft = sg.createRadialGradient(0, 0, 0, 0, 0, ry);
    soft.addColorStop(0, "#fff");
    soft.addColorStop(1, "rgba(255,255,255,0)");
    sg.fillStyle = soft;
    sg.fillRect(-ry * 2, -ry * 2, ry * 4, ry * 4);
    const mask = sg.getImageData(0, 0, box.width, box.height).data;
    const shown = g.getImageData(box.left, box.top, box.width, box.height);
    const px = shown.data;
    for (let i = 0; i < px.length; i += 4) {
      const m = mask[i + 3] / 255;
      if (m <= 0) continue;
      // A fifth of the way to white, with the blue (the dark circles' purple) eased a little more.
      px[i] += (255 - px[i]) * 0.2 * m;
      px[i + 1] += (255 - px[i + 1]) * 0.2 * m;
      px[i + 2] += ((255 - px[i + 2]) * 0.2 - px[i + 2] * 0.04) * m;
    }
    g.putImageData(shown, box.left, box.top);
    [spot.width, spot.height] = [0, 0];
  }
}

/** The upper lid's line of each eye, outer corner to inner (Face Mesh points). */
const LIDS = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133],
  [263, 466, 388, 387, 386, 385, 384, 398, 362],
] as const;

/** Darker brows: the brows deepened (multiplied with a warm grey), their own colour and hairs kept. */
function darkerBrows(g: CanvasRenderingContext2D, face: FacePoints) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const box = bounds([...outline(face, "leftBrow"), ...outline(face, "rightBrow")], size * 0.02, W, H);
  if (box.width < 2 || box.height < 2) return;
  const mask = alphaOf(partsMask(face, ["leftBrow", "rightBrow"], box, size * 0.004), box.width, box.height);
  const [tint, tg] = sheet(box.width, box.height);
  tg.drawImage(mask, 0, 0);
  tg.globalCompositeOperation = "source-in";
  tg.fillStyle = "#8a7d74";
  tg.fillRect(0, 0, box.width, box.height);
  g.save();
  g.globalCompositeOperation = "multiply";
  g.drawImage(tint, box.left, box.top);
  g.restore();
  for (const c of [mask, tint]) [c.width, c.height] = [0, 0];
}

/** Lashes (a soft dark line along each upper lid, as mascara thickens it) or Eyeliner (a crisp line in `colour` with a
 *  small wing past the outer corner). */
function lidLine(g: CanvasRenderingContext2D, face: FacePoints, kind: "lashes" | "liner", colour: string) {
  const { width: W, height: H } = g.canvas;
  const size = faceSize(face, W, H);
  const { down } = facing(face);
  g.save();
  g.lineCap = g.lineJoin = "round";
  g.strokeStyle = colour;
  if (kind === "lashes") {
    g.globalAlpha = 0.75;
    g.globalCompositeOperation = "multiply";
    g.filter = `blur(${Math.max(0.5, size * 0.002)}px)`;
    g.lineWidth = Math.max(1, size * 0.007);
  } else g.lineWidth = Math.max(1, size * 0.006);
  for (const lid of LIDS) {
    const pts = lid.map((i) => face[i]);
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (kind === "liner") {
      // The wing: on from the outer corner, the way the lid runs there, and up.
      const [[ox, oy], [nx, ny]] = [pts[0], pts[1]];
      const d = Math.hypot(ox - nx, oy - ny) || 1;
      g.moveTo(ox, oy);
      g.lineTo(ox + ((ox - nx) / d) * size * 0.035 - down[0] * size * 0.015, oy + ((oy - ny) / d) * size * 0.035 - down[1] * size * 0.015);
    }
    g.stroke();
  }
  g.restore();
}

/** Portrait effect `f` at full strength on `input` (a copy), for every face in `faces` (`input`'s own pixels); `parts`:
 *  where the person's hair and skin are, placed over `input` (lib/face.ts `findParts`), when found. */
export function portraitLook(input: HTMLCanvasElement, f: LayerFx, faces: FacePoints[], parts?: HTMLCanvasElement): HTMLCanvasElement {
  const [out, g] = sheet(input.width, input.height);
  g.drawImage(input, 0, 0);
  if (f.kind === "hair") {
    if (parts) hairColour(g, parts, f.colour ?? "#b5562b");
    return out;
  }
  if (f.kind === "smoothskin" && parts && faces.length && f.face === undefined) {
    skinEverywhere(g, input, faces, parts);
    return out;
  }
  for (const face of faces.filter((_, i) => f.face === undefined || f.face === i)) {
    if (f.kind === "smoothskin") smoothSkin(g, input, face);
    else if (f.kind === "lips") lipColour(g, face, f.colour ?? "#c2556b");
    else if (f.kind === "blush") blush(g, face, f.colour ?? "#e8879b");
    else if (f.kind === "shine" || f.kind === "tone") skinTone(g, input, face, f.kind, parts);
    else if (f.kind === "undereye") underEyes(g, face);
    else if (f.kind === "brows") darkerBrows(g, face);
    else if (f.kind === "lashes" || f.kind === "liner") lidLine(g, face, f.kind, f.kind === "lashes" ? "#1a1412" : (f.colour ?? "#141414"));
    // Shapes move pixels: their Amount is how far (compose.ts lays them on whole).
    else if (f.kind === "slim" || f.kind === "bigeyes" || f.kind === "smile") reshape(g, face, f.kind, f.amount);
    // A closed mouth shows no teeth (the lips fill its outline).
    else if (f.kind === "teeth") Math.hypot(face[13][0] - face[14][0], face[13][1] - face[14][1]) > faceSize(face, g.canvas.width, g.canvas.height) * 0.015 && insideParts(g, face, ["mouth"], whitenPixels);
    else if (f.kind === "eyes") insideParts(g, face, ["leftEye", "rightEye"], brightenPixels);
    else if (f.kind === "iris") irisColour(g, face, f.colour ?? IRIS_COLOUR);
  }
  return out;
}
