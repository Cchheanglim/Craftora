/**
 * Masks on video editor clips (Video → Mask; owner 2026-12-19): the picture shows only inside a shape (or outside it,
 * inverted), with a soft edge. Each shape is a signed distance (negative inside) in units of the clip box's shorter side,
 * measured from the mask's middle and turned with it. The preview draws it here (`maskAlpha` per pixel) and the export
 * works out the same sums with FFmpeg's geq (project.rs `mask_expr`), so both show the same mask.
 */
import type { Clip } from "./model";

export type MaskKind = "split" | "band" | "circle" | "rect" | "heart" | "star";

/** The Mask tab's shapes, in the popular editor's order, with the width and height a new one starts at. */
export const MASKS: { kind: MaskKind; label: string; w: number; h: number }[] = [
  { kind: "split", label: "Split", w: 1, h: 1 },
  { kind: "band", label: "Band", w: 1, h: 0.4 },
  { kind: "circle", label: "Circle", w: 0.6, h: 0.6 },
  { kind: "rect", label: "Rectangle", w: 0.8, h: 0.5 },
  { kind: "heart", label: "Heart", w: 0.6, h: 0.6 },
  { kind: "star", label: "Star", w: 0.6, h: 0.6 },
];

export interface MaskParams {
  kind: MaskKind;
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  soft: number;
  round: number;
  invert: boolean;
}

/** The clip's mask as it is (keyed values already applied, keyframes.ts `keyedClip`); undefined without one. */
export function maskParams(clip: Clip): MaskParams | undefined {
  const own = MASKS.find((m) => m.kind === clip.maskShape);
  if (!own) return undefined;
  return {
    kind: own.kind,
    x: clip.maskX ?? 0.5,
    y: clip.maskY ?? 0.5,
    w: clip.maskW ?? own.w,
    h: clip.maskH ?? own.h,
    angle: clip.maskAngle ?? 0,
    soft: clip.maskSoft ?? 0,
    round: clip.maskRound ?? 0,
    invert: Boolean(clip.maskInvert),
  };
}

// The heart and the star are drawn in their own units (iquilezles.org's distance sums), then fitted to `w` × `h`.
const HEART = { w: 1.2071, h: 1.1036 };
const STAR = { w: 1.902, h: 1.809, lift: 0.0955 };
const K1 = [0.809016994375, -0.587785252292] as const;
const STAR_BA = [0.5 * -K1[1], 0.5 * K1[0] - 1] as const;

/** How far (u, v) is from the shape's edge, negative inside; (u, v) from its middle, turned with it, v down. */
export function maskDistance(kind: MaskKind, u: number, v: number, w: number, h: number, round: number): number {
  const [a, b] = [Math.max(w, 1e-4) / 2, Math.max(h, 1e-4) / 2];
  switch (kind) {
    case "split":
      return -v;
    case "band":
      return Math.abs(v) - b;
    case "circle":
      return (Math.hypot(u / a, v / b) - 1) * Math.min(a, b);
    case "rect": {
      const r = Math.min(Math.max(round, 0), 1) * Math.min(a, b);
      const [qx, qy] = [Math.abs(u) - a + r, Math.abs(v) - b + r];
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    }
    case "heart": {
      const px = Math.abs((u / (2 * a)) * HEART.w);
      const py = (0.5 - v / (2 * b)) * HEART.h;
      const d =
        py + px > 1
          ? Math.hypot(px - 0.25, py - 0.75) - Math.SQRT2 / 4
          : Math.sqrt(Math.min(px * px + (py - 1) ** 2, (px - 0.5 * Math.max(px + py, 0)) ** 2 + (py - 0.5 * Math.max(px + py, 0)) ** 2)) * Math.sign(px - py);
      return d * Math.min((2 * a) / HEART.w, (2 * b) / HEART.h);
    }
    case "star": {
      let px = Math.abs((u / (2 * a)) * STAR.w);
      let py = (-v / (2 * b)) * STAR.h + STAR.lift;
      let k = 2 * Math.max(K1[0] * px + K1[1] * py, 0);
      [px, py] = [px - k * K1[0], py - k * K1[1]];
      k = 2 * Math.max(-K1[0] * px + K1[1] * py, 0);
      [px, py] = [px + k * K1[0], py - k * K1[1]];
      px = Math.abs(px);
      py -= 1;
      const along = Math.min(Math.max((px * STAR_BA[0] + py * STAR_BA[1]) / (STAR_BA[0] ** 2 + STAR_BA[1] ** 2), 0), 1);
      const d = Math.hypot(px - STAR_BA[0] * along, py - STAR_BA[1] * along) * Math.sign(py * STAR_BA[0] - px * STAR_BA[1]);
      return d * Math.min((2 * a) / STAR.w, (2 * b) / STAR.h);
    }
  }
}

/**
 * How much of the picture shows (0–1) at pixel (px, py) of a box `W` × `H` pixels (its middle at +0.5, as project.rs
 * reads FFmpeg's): the edge soft over `soft`, at least a pixel (so a sharp one isn't jagged), eased in and out.
 */
export function maskAlpha(p: MaskParams, px: number, py: number, W: number, H: number): number {
  const S = Math.min(W, H);
  const turn = (p.angle * Math.PI) / 180;
  const [dx, dy] = [px + 0.5 - p.x * W, py + 0.5 - p.y * H];
  const u = (dx * Math.cos(turn) + dy * Math.sin(turn)) / S;
  const v = (-dx * Math.sin(turn) + dy * Math.cos(turn)) / S;
  const f = Math.max(p.soft, 1 / S);
  const t = Math.min(Math.max(0.5 - maskDistance(p.kind, u, v, p.w, p.h, p.round) / f, 0), 1);
  const shown = t * t * (3 - 2 * t);
  return p.invert ? 1 - shown : shown;
}

/** The mask over a box `W` × `H` pixels as a picture (white, its see-through the mask) for CSS `mask-image`. */
export function maskPicture(p: MaskParams, W: number, H: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(W)), Math.max(1, Math.round(H))];
  const g = canvas.getContext("2d")!;
  const image = g.createImageData(canvas.width, canvas.height);
  const data = image.data;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(maskAlpha(p, x, y, canvas.width, canvas.height) * 255);
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** The shape's outline in its own units (its middle at 0, the box's shorter side 1), for the preview's frame round it. */
export function maskOutline(p: Pick<MaskParams, "kind" | "w" | "h" | "round">): string {
  const [a, b] = [p.w / 2, p.h / 2];
  const path = (points: [number, number][]) => `M${points.map(([x, y]) => `${x.toFixed(4)} ${y.toFixed(4)}`).join("L")}Z`;
  switch (p.kind) {
    case "split":
      return "M-50 0L50 0";
    case "band":
      return `M-50 ${-b}L50 ${-b}M-50 ${b}L50 ${b}`;
    case "circle":
      return path(Array.from({ length: 64 }, (_, k) => [a * Math.cos((k / 64) * 2 * Math.PI), b * Math.sin((k / 64) * 2 * Math.PI)]));
    case "rect": {
      const r = Math.min(Math.max(p.round, 0), 1) * Math.min(a, b);
      const corner = (cx: number, cy: number, from: number) =>
        Array.from({ length: 9 }, (_, k): [number, number] => [cx + r * Math.cos(from + (k / 8) * (Math.PI / 2)), cy + r * Math.sin(from + (k / 8) * (Math.PI / 2))]);
      return path([...corner(a - r, b - r, 0), ...corner(r - a, b - r, Math.PI / 2), ...corner(r - a, r - b, Math.PI), ...corner(a - r, r - b, 1.5 * Math.PI)]);
    }
    case "heart": {
      // The heart's own shape: from its tip up to (0.5, 0.5), round its lobe to the top middle, and the same on the left.
      const lobe = Array.from({ length: 25 }, (_, k): [number, number] => {
        const t = -Math.PI / 4 + (k / 24) * Math.PI;
        return [0.25 + (Math.SQRT2 / 4) * Math.cos(t), 0.75 + (Math.SQRT2 / 4) * Math.sin(t)];
      });
      const right: [number, number][] = [[0, 0], ...lobe];
      const own = [...right, ...right.slice(1).reverse().map(([x, y]): [number, number] => [-x, y])];
      return path(own.map(([x, y]) => [(x / HEART.w) * 2 * a, (0.5 - y / HEART.h) * 2 * b]));
    }
    case "star":
      return path(
        Array.from({ length: 10 }, (_, k) => {
          const r = k % 2 ? 0.5 : 1;
          const t = Math.PI / 2 + (k * Math.PI) / 5;
          return [((r * Math.cos(t)) / STAR.w) * 2 * a, (-(r * Math.sin(t) - STAR.lift) / STAR.h) * 2 * b];
        }),
      );
  }
}
