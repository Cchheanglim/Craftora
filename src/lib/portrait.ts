import type { LayerFx } from "../project/layerFx";
import { outline, type FaceOutline, type FacePoints } from "./face";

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

/** Portrait effect `f` at full strength on `input` (a copy), for every face in `faces` (`input`'s own pixels). */
export function portraitLook(input: HTMLCanvasElement, f: LayerFx, faces: FacePoints[]): HTMLCanvasElement {
  const [out, g] = sheet(input.width, input.height);
  g.drawImage(input, 0, 0);
  for (const face of faces) if (f.kind === "smoothskin") smoothSkin(g, input, face);
  return out;
}
