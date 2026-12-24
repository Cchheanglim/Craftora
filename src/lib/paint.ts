import type { Clip } from "../project/model";
import { layerBox, placeAt } from "../project/layerBox";
import { straightenZoom } from "../project/crop";

/**
 * The Image editor's painting tools: Brush (B), Eraser (E), Spot healing brush, Healing brush and Remove brush (J /
 * Shift+J), Clone stamp (S), Blur, Sharpen and Smudge (R), Paint bucket and Gradient (G / Shift+G), Eyedropper (I).
 */
export type PaintTool = "brush" | "eraser" | "remove" | "heal" | "healbrush" | "clone" | "blur" | "sharpen" | "smudge" | "skin" | "whiten" | "brighten" | "tint" | "liquify" | "bucket" | "gradient" | "eyedropper";
export const PAINT_TOOLS: readonly string[] = ["brush", "eraser", "remove", "heal", "healbrush", "clone", "blur", "sharpen", "smudge", "skin", "whiten", "brighten", "tint", "liquify", "bucket", "gradient", "eyedropper"] satisfies PaintTool[];
export type StrokeTool = "brush" | "eraser" | "remove" | "heal" | "healbrush" | "clone" | "blur" | "sharpen" | "smudge" | "skin" | "whiten" | "brighten" | "tint" | "liquify";
/** Painted in strokes with a round tip. */
export const strokes = (tool: PaintTool): tool is StrokeTool => tool !== "bucket" && tool !== "gradient" && tool !== "eyedropper";
/** Make up what they paint over from what's round it (Spot healing, and the Remove brush for big things). */
export const mends = (tool: PaintTool): tool is "heal" | "remove" => tool === "heal" || tool === "remove";
/** Copies from a spot Alt-clicked first (Clone stamp, Healing brush). */
export const copies = (tool: PaintTool): tool is "healbrush" | "clone" => tool === "healbrush" || tool === "clone";
/** Change the pixels under each dab from what's there (Blur, Sharpen, Smudge), so each dab sees the ones before it. */
export const RETOUCH_TOOLS = ["blur", "sharpen", "smudge"] as const;
/** The Portrait tool's brushes: they work as the retouch brushes do, kept out of R's Blur / Sharpen / Smudge turn. */
export const PORTRAIT_BRUSHES = ["skin", "whiten", "brighten", "tint", "liquify"] as const;
export type RetouchTool = (typeof RETOUCH_TOOLS)[number] | (typeof PORTRAIT_BRUSHES)[number];
export const retouches = (tool: PaintTool): tool is RetouchTool => (RETOUCH_TOOLS as readonly string[]).includes(tool) || (PORTRAIT_BRUSHES as readonly string[]).includes(tool);

/** Brush and Eraser: `size` is the tip's width in the picture's pixels; the rest go 0..1. */
export interface BrushSettings {
  size: number;
  /** 1 = a hard edge, 0 = soft all the way from the middle. */
  hardness: number;
  /** The most one stroke covers, however often it goes over a spot. */
  opacity: number;
  /** How much each dab adds (going over a spot again in the same stroke builds up to `opacity`). */
  flow: number;
}

/** The Brush and Eraser's own: the ready-made brush last picked (lib/brushes.ts) and the tip as it is now. */
export interface TipBrush extends BrushSettings {
  preset: string;
  tip: TipSettings;
}

/**
 * The Brush and Eraser's tip and how it's laid down (lib/brushes.ts lays it; its ready-made brushes are made of it).
 */
export interface TipSettings {
  /** The gap between dabs, as a part of the tip's width (0.25: four dabs per width). */
  spacing: number;
  /** Degrees the tip is turned. */
  angle: number;
  /** 1: round; less: flatter (0.1 is a thin flat tip). */
  roundness: number;
  /** How far dabs are thrown off the line, in tip widths. */
  scatter: number;
  /** Dabs laid at each step: several, with scatter or dots, make a spray. */
  count: number;
  /** 0: each dab is the whole tip; more: a dot this part of the tip's width, sprayed anywhere inside it. */
  dot: number;
  /** How much each dab's size and angle change at random (0..1). */
  sizeJitter: number;
  angleJitter: number;
  /** Paper grain (0..1): the stroke misses the paper's dips, like charcoal on rough paper. */
  grain: number;
  /** Paint pooling at the edges (0..1): a lighter middle and a darker rim, like watercolour. */
  wet: number;
  /** Bristle streaks (0..1), like a real paintbrush. */
  bristles: number;
  /** Whole pixels, no softening at all (Pencil, pixel art). */
  crisp: boolean;
  /** Keeps adding paint while the pointer holds still (Airbrush). */
  buildUp: boolean;
  /** Darkens what's under it and never covers it (Highlighter over text). */
  darken: boolean;
  /** A pen's pressure changes the size, the opacity (a mouse always paints at full). */
  pressureSize: boolean;
  pressureOpacity: boolean;
  /** Brush only: a mixer brush (Photoshop's), picking up the colours under it and mixing them into its own. */
  mixer: boolean;
  /** Mixer's Wet (0..1): how much of the picture it picks up and carries along (0: none, only its own colour). */
  pickup: number;
  /** Mixer's Load (0..1): how much of its own colour it holds; less runs dry sooner. */
  load: number;
  /** Mixer's Mix (0..1): how much of what it picked up goes into the colour it lays. */
  mix: number;
  /** Mixer: picks up from every layer shown, not just the one painted on. */
  mixAll: boolean;
  /** A texture inside the stroke (lib/brushTextures.ts `TEXTURES` id; "" for none), fixed to the layer like the grain. */
  texture: string;
  /** Its size (1: a 256 px square) and how much its dips stay bare (0..1). */
  textureScale: number;
  textureDepth: number;
  /** Brush only: paints a pattern (lib/brushTextures.ts `PATTERNS` id; "" for none) in the front and back colours, fixed
   *  to the layer; `patternScale` its size (1: 32 px a repeat). */
  pattern: string;
  patternScale: number;
  /** A stamp brush's shape (lib/stamps.ts `STAMPS` id; "" for a round tip), in its own colours unless `myColour`. */
  stamp: string;
  myColour: boolean;
  /** A tip made from a picture (lib/brushes.ts `pictureTipCode`; "" for none): dark paints, light doesn't. */
  picture: string;
}

/** The Mixer's ready-made settings (Photoshop's names). */
export const MIXES: readonly { id: string; label: string; pickup: number; load: number; mix: number }[] = [
  { id: "dry", label: "Dry", pickup: 0, load: 0.5, mix: 0 },
  { id: "moist", label: "Moist", pickup: 0.15, load: 0.3, mix: 0.35 },
  { id: "wet", label: "Wet", pickup: 0.5, load: 0.5, mix: 0.5 },
  { id: "verywet", label: "Very wet", pickup: 0.9, load: 0.5, mix: 0.8 },
];

/** A plain round tip, as every brush was before the Brush picker. */
export const ROUND: TipSettings = {
  spacing: 0.25,
  angle: 0,
  roundness: 1,
  scatter: 0,
  count: 1,
  dot: 0,
  sizeJitter: 0,
  angleJitter: 0,
  grain: 0,
  wet: 0,
  bristles: 0,
  crisp: false,
  buildUp: false,
  darken: false,
  pressureSize: true,
  pressureOpacity: false,
  mixer: false,
  pickup: 0.5,
  load: 0.5,
  mix: 0.5,
  mixAll: false,
  texture: "",
  textureScale: 1,
  textureDepth: 0.6,
  pattern: "",
  patternScale: 1,
  stamp: "",
  myColour: false,
  picture: "",
};


export interface HealSettings extends BrushSettings {
  /** Heal what all the visible layers show, onto the picked layer (or a new one), leaving the photo as it was. */
  allLayers: boolean;
}

export interface CloneSettings extends HealSettings {
  /** The spot copied from moves with the strokes and keeps its distance between them; off: each stroke starts again
   *  from the Alt-clicked spot. */
  aligned: boolean;
}

/** How Blur, Sharpen and Smudge lay their change over the pixels (canvas globalCompositeOperation names). */
export const RETOUCH_MODES = [
  ["source-over", "Normal"],
  ["darken", "Darken"],
  ["lighten", "Lighten"],
  ["hue", "Hue"],
  ["saturation", "Saturation"],
  ["color", "Colour"],
  ["luminosity", "Luminosity"],
] as const;
export type RetouchMode = (typeof RETOUCH_MODES)[number][0];

export interface RetouchSettings extends HealSettings {
  /** How much each dab blurs, sharpens or drags the pixels (0..1). */
  strength: number;
  mode: RetouchMode;
  /** Smudge: each stroke starts with the foreground colour instead of what's under its first dab. */
  finger: boolean;
  /** Liquify: push the pixels along the stroke, or grow or shrink what's under the brush. */
  warp?: "push" | "grow" | "shrink";
}

export interface BucketSettings {
  /** How different a colour may be from the clicked one and still fill (0..255, per channel). */
  tolerance: number;
  /** Only the area joined to the clicked pixel; off = every matching pixel of the layer. */
  contiguous: boolean;
  opacity: number;
}

export interface GradientSettings {
  kind: "linear" | "radial";
  /** Foreground to background colour, or foreground to see-through. */
  to: "background" | "clear";
  opacity: number;
}

/** Painting in mirror (Brush and Eraser): the kind, how many times round, and the middle as a part of the picture. */
export interface SymmetrySettings {
  kind: "off" | "leftRight" | "topBottom" | "four" | "round";
  /** Round: how many times a stroke shows round the middle (2..16). */
  count: number;
  x: number;
  y: number;
}

export const SYMMETRY_KINDS: [SymmetrySettings["kind"], string][] = [
  ["off", "Off"],
  ["leftRight", "Left-right"],
  ["topBottom", "Top-bottom"],
  ["four", "Four ways"],
  ["round", "Round"],
];

/** A mirror copy of a stroke: where its points go (picture px), and how a tip's angle goes with it (flipped, turned). */
export interface Mirror {
  at: Affine;
  flip: boolean;
  turn: number;
}

/** The copies a stroke gets with `symmetry` on a W x H picture, the stroke itself left out. */
export function mirrorsOf(symmetry: SymmetrySettings, W: number, H: number): Mirror[] {
  const [cx, cy] = [symmetry.x * W, symmetry.y * H];
  const across: Mirror = { at: [-1, 0, 0, 1, 2 * cx, 0], flip: true, turn: 0 };
  const down: Mirror = { at: [1, 0, 0, -1, 0, 2 * cy], flip: true, turn: 0 };
  switch (symmetry.kind) {
    case "leftRight":
      return [across];
    case "topBottom":
      return [down];
    case "four":
      return [across, down, { at: [-1, 0, 0, -1, 2 * cx, 2 * cy], flip: false, turn: 180 }];
    case "round": {
      const n = Math.min(16, Math.max(2, Math.round(symmetry.count)));
      return Array.from({ length: n - 1 }, (_, i) => {
        const turn = (360 * (i + 1)) / n;
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        return { at: [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy] as Affine, flip: false, turn };
      });
    }
    default:
      return [];
  }
}

export interface PaintSettings {
  brush: TipBrush;
  eraser: TipBrush;
  /** Remove brush: the same, for big things (lib/erase.ts). */
  remove: HealSettings;
  /** Spot healing: its size and hardness (the edge it blends over); it always heals fully. */
  heal: HealSettings;
  /** Healing brush: the copy's light and colour are matched to where it's painted (always fully). */
  healbrush: CloneSettings;
  clone: CloneSettings;
  blur: RetouchSettings;
  sharpen: RetouchSettings;
  smudge: RetouchSettings;
  /** Portrait's brushes: Smooth skin, Whiten teeth, Brighten eyes, Colour (the front colour, keeping light and shade). */
  skin: RetouchSettings;
  whiten: RetouchSettings;
  brighten: RetouchSettings;
  tint: RetouchSettings;
  liquify: RetouchSettings;
  bucket: BucketSettings;
  gradient: GradientSettings;
  /** Shared by the Brush and Eraser. */
  symmetry: SymmetrySettings;
  /** Brush and Eraser: holding still at a stroke's end tidies it into a straight line or an ellipse. */
  tidy: boolean;
}

export const PAINT_START: PaintSettings = {
  brush: { size: 30, hardness: 0.8, opacity: 1, flow: 1, preset: "hard", tip: ROUND },
  eraser: { size: 50, hardness: 0.8, opacity: 1, flow: 1, preset: "hard", tip: ROUND },
  remove: { size: 80, hardness: 0.8, opacity: 1, flow: 1, allLayers: false },
  heal: { size: 40, hardness: 0.6, opacity: 1, flow: 1, allLayers: false },
  healbrush: { size: 60, hardness: 0.6, opacity: 1, flow: 1, allLayers: false, aligned: true },
  clone: { size: 60, hardness: 0.6, opacity: 1, flow: 1, allLayers: false, aligned: true },
  blur: { size: 60, hardness: 0, opacity: 1, flow: 1, allLayers: false, strength: 0.5, mode: "source-over", finger: false },
  sharpen: { size: 60, hardness: 0, opacity: 1, flow: 1, allLayers: false, strength: 0.5, mode: "source-over", finger: false },
  smudge: { size: 40, hardness: 0, opacity: 1, flow: 1, allLayers: false, strength: 0.5, mode: "source-over", finger: false },
  skin: { size: 80, hardness: 0, opacity: 1, flow: 1, allLayers: false, strength: 0.5, mode: "source-over", finger: false },
  whiten: { size: 30, hardness: 0.3, opacity: 1, flow: 1, allLayers: false, strength: 0.4, mode: "source-over", finger: false },
  brighten: { size: 30, hardness: 0.3, opacity: 1, flow: 1, allLayers: false, strength: 0.4, mode: "source-over", finger: false },
  tint: { size: 40, hardness: 0.2, opacity: 1, flow: 1, allLayers: false, strength: 0.3, mode: "source-over", finger: false },
  liquify: { size: 120, hardness: 0, opacity: 1, flow: 1, allLayers: false, strength: 0.5, mode: "source-over", finger: false, warp: "push" },
  bucket: { tolerance: 32, contiguous: true, opacity: 1 },
  gradient: { kind: "linear", to: "background", opacity: 1 },
  symmetry: { kind: "off", count: 6, x: 0.5, y: 0.5 },
  tidy: true,
};
/** The brush tip's least and greatest width (picture pixels). */
/** `saved` where its fields match `start`'s kinds, `start` elsewhere, objects inside too (a newer field gets its default). */
export function likeStart<T>(start: T, saved: unknown): T {
  if (!start || typeof start !== "object") return typeof saved === typeof start ? (saved as T) : start;
  const from = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(Object.entries(start).map(([key, value]) => [key, likeStart(value, from[key])])) as T;
}

export const BRUSH_MIN = 1;
export const BRUSH_MAX = 1000;

/** Foreground and background colours (#rrggbb): brush, bucket and gradient paint with them. */
export interface PaintColours {
  fg: string;
  bg: string;
}
export const COLOURS_START: PaintColours = { fg: "#000000", bg: "#ffffff" };

/** A 2D affine map, as DOMMatrix's a..f: (x, y) → (a·x + c·y + e, b·x + d·y + f). */
export type Affine = readonly [number, number, number, number, number, number];
type Point = readonly [number, number];

/** `m` after `n`: apply `n` first, then `m` (DOMMatrix `m.multiply(n)`). */
export function multiply(m: Affine, n: Affine): Affine {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
const chain = (...ms: Affine[]) => ms.reduce(multiply);
const translate = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];
const scale = (sx: number, sy: number): Affine => [sx, 0, 0, sy, 0, 0];
/** Turned clockwise on screen (y down), as canvas `rotate` and CSS `rotate` turn. */
const rotate = (deg: number): Affine => {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
};
/** Mirrored left-right about the line x = `cx`. */
const mirrorX = (cx: number): Affine => [-1, 0, 0, 1, 2 * cx, 0];

export function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

export function apply(m: Affine, [x, y]: Point): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/**
 * A straight line's end with the angle magnet: within `pull` degrees of a `step` (0, 15, 30, 45, 90...) the line turns
 * onto it, keeping its length; anywhere else it stays as drawn. Its angle in whole degrees, 0 pointing right and going
 * round anticlockwise as on a protractor (picture y grows down).
 */
export function snapLine(from: Point, to: Point, step = 15, pull = 3): { to: [number, number]; angle: number } {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy);
  if (!length) return { to: [to[0], to[1]], angle: 0 };
  let angle = (Math.atan2(-dy, dx) * 180) / Math.PI;
  const near = Math.round(angle / step) * step;
  if (Math.abs(angle - near) > pull) return { to: [to[0], to[1]], angle: (Math.round(angle) + 360) % 360 };
  angle = near;
  const r = (angle * Math.PI) / 180;
  return { to: [from[0] + length * Math.cos(r), from[1] - length * Math.sin(r)], angle: (Math.round(angle) + 360) % 360 };
}

/** A held stroke tidied (`tidyShape`): a straight line, or an ellipse (radii, turned `angle` radians; a circle if round). */
export type Tidied = { kind: "line"; from: [number, number]; to: [number, number] } | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; angle: number };

/** `n` points evenly spaced along a drawn path, by its length: its slow parts (many points) count no more than quick ones. */
function resample(points: readonly Point[], n: number): [number, number][] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = lengths[lengths.length - 1];
  const out: [number, number][] = [];
  for (let k = 0, i = 1; k < n; k++) {
    const at = (total * k) / (n - 1);
    while (i < points.length - 1 && lengths[i] < at) i++;
    const f = lengths[i] === lengths[i - 1] ? 0 : (at - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    out.push([points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f]);
  }
  return out;
}

/**
 * What a held stroke was meant to be: back near its start after going round (path over 1.6 times its box's diagonal,
 * ending within 35% of it) an ellipse fitted to it, turned as drawn and made a circle when nearly round; anything else a
 * straight line from its start to its end, with the angle magnet. Null for a stroke too short to read.
 */
export function tidyShape(points: readonly Point[]): Tidied | null {
  if (points.length < 2) return null;
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (length < 8 || diagonal < 4) return null;
  const [first, last] = [points[0], points[points.length - 1]];
  const gap = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (!(length > 1.6 * diagonal && gap < 0.35 * diagonal)) return { kind: "line", from: [first[0], first[1]], to: snapLine(first, last).to };
  // The ellipse along the stroke's two main directions (its points' spread), as wide as the stroke reaches each way.
  const even = resample(points, 72);
  const [mx, my] = [even.reduce((a, p) => a + p[0], 0) / even.length, even.reduce((a, p) => a + p[1], 0) / even.length];
  let [sxx, syy, sxy] = [0, 0, 0];
  for (const [x, y] of even) [sxx, syy, sxy] = [sxx + (x - mx) ** 2, syy + (y - my) ** 2, sxy + (x - mx) * (y - my)];
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const us = even.map(([x, y]) => (x - mx) * c + (y - my) * s);
  const vs = even.map(([x, y]) => -(x - mx) * s + (y - my) * c);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const [rx, ry] = [(u1 - u0) / 2, (v1 - v0) / 2];
  const [uc, vc] = [(u0 + u1) / 2, (v0 + v1) / 2];
  const [cx, cy] = [mx + uc * c - vc * s, my + uc * s + vc * c];
  if (Math.min(rx, ry) / Math.max(rx, ry) > 0.85) {
    const r = (rx + ry) / 2;
    return { kind: "ellipse", cx, cy, rx: r, ry: r, angle: 0 };
  }
  return { kind: "ellipse", cx, cy, rx, ry, angle };
}

/** An ellipse as a closed path a brush can follow: a point every `step` px or so round it, back to the first. */
export function ellipsePath(e: { cx: number; cy: number; rx: number; ry: number; angle: number }, step = 3): [number, number][] {
  const n = Math.max(24, Math.ceil((2 * Math.PI * Math.max(e.rx, e.ry)) / step));
  const [c, s] = [Math.cos(e.angle), Math.sin(e.angle)];
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / n;
    const [u, v] = [e.rx * Math.cos(t), e.ry * Math.sin(t)];
    return [e.cx + u * c - v * s, e.cy + u * s + v * c] as [number, number];
  });
}

/** How many of the picture's pixels one pixel of the mapped thing covers (the map's scale, same both ways). */
export const scaleOf = (m: Affine) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

type Placed = Pick<Clip, "size" | "x" | "y" | "pastX" | "pastY" | "crop" | "straighten" | "rotate" | "fill" | "shape" | "aspect" | "mirror" | "angle">;

/**
 * A photo layer's own pixel → the picture's pixel (`W` × `H`), as compose.ts `drawPicture` draws it and the preview
 * shows it: the crop window, the layer's mirror, the Mirror effect (`effectMirror`), the quarter turn, the box, then
 * `angle` about the box's middle. `natural` = the photo file's size.
 */
export function photoToImage(clip: Placed, natural: { width: number; height: number }, W: number, H: number, effectMirror = false): Affine {
  const box = layerBox(clip, natural.width / natural.height, W, H);
  const [bw, bh] = [box.width, box.height];
  const turn = clip.rotate ?? 0;
  const [iw, ih] = turn === 90 || turn === 270 ? [bh, bw] : [bw, bh];
  const { left, top, right, bottom } = clip.crop;
  const [pw, ph] = [iw / (1 - left - right), ih / (1 - top - bottom)];
  const [px, py] = [(-left / (1 - left - right)) * iw, (-top / (1 - top - bottom)) * ih];
  // The photo in its crop window (iw × ih), mirrored as a whole picture, then the window mirrored by the effect.
  let m = chain(translate(px, py), scale(pw / natural.width, ph / natural.height));
  if (clip.straighten) {
    const k = straightenZoom(clip.straighten, pw / ph);
    m = chain(translate(px + pw / 2, py + ph / 2), rotate(clip.straighten), scale(k, k), translate(-px - pw / 2, -py - ph / 2), m);
  }
  if (clip.mirror) m = multiply(mirrorX(px + pw / 2), m);
  if (effectMirror) m = multiply(mirrorX(iw / 2), m);
  // The window turned a quarter in the box, then the box placed and turned about its middle.
  m = chain(translate(bw / 2, bh / 2), rotate(turn), translate(-iw / 2, -ih / 2), m);
  return chain(translate(box.left + bw / 2, box.top + bh / 2), rotate(clip.angle ?? 0), translate(-bw / 2, -bh / 2), m);
}

/** A layer's own pixels (`width` × `height`), and the edges it grows to so paint can land past them, from its old corner. */
export interface Room {
  width: number;
  height: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// shortcut: a photo much finer than the picture would need a huge canvas for every stroke, so past this many pixels its
// edges still cut the paint; grow it only where the stroke goes if that gets in the way.
const MAX_ROOM = 24_000_000;

/** The room a photo layer needs for paint to land anywhere on the picture; null when it covers it, or would get too big. */
export function roomFor(clip: Placed, natural: { width: number; height: number }, W: number, H: number): Room | null {
  const { width, height } = natural;
  const toLayer = invert(photoToImage(clip, natural, W, H));
  const corners = ([[0, 0], [W, 0], [0, H], [W, H]] as const).map((p) => apply(toLayer, p));
  const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
  // Not for a hair's breadth (rounding).
  const [x0, y0] = [Math.min(0, Math.floor(Math.min(...xs) + 0.01)), Math.min(0, Math.floor(Math.min(...ys) + 0.01))];
  const [x1, y1] = [Math.max(width, Math.ceil(Math.max(...xs) - 0.01)), Math.max(height, Math.ceil(Math.max(...ys) - 0.01))];
  const more = x0 < 0 || y0 < 0 || x1 > width || y1 > height;
  return more && clip.size <= 8 && (x1 - x0) * (y1 - y0) <= MAX_ROOM ? { width, height, x0, y0, x1, y1 } : null;
}

/** The clip fields that keep an uncropped photo layer's pixels where they are once its photo has `room` round them. */
export function withRoom(clip: Placed, room: Room, W: number, H: number): Partial<Clip> {
  const [w, h] = [room.x1 - room.x0, room.y1 - room.y0];
  const box = layerBox(clip, room.width / room.height, W, H);
  const sideways = clip.rotate === 90 || clip.rotate === 270;
  const width = box.width * (sideways ? h / room.height : w / room.width);
  const height = box.height * (sideways ? w / room.width : h / room.height);
  const [cx, cy] = apply(photoToImage(clip, room, W, H), [(room.x0 + room.x1) / 2, (room.y0 + room.y1) / 2]);
  const stretched = clip.aspect && { aspect: height / width };
  return { ...stretched, ...placeAt({ ...clip, ...stretched }, w / h, W, H, { left: cx - width / 2, top: cy - height / 2, width, height }) };
}

/**
 * Brush dabs from `from` to `to`, one every `spacing` px. `carry` = how far the pointer went since the last dab (0 right
 * after one); returns the dabs and the new carry for the next piece of the stroke.
 */
export function dabsAlong(from: Point, to: Point, spacing: number, carry: number): { dabs: [number, number][]; carry: number } {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const dabs: [number, number][] = [];
  let at = spacing - carry;
  for (; at <= length; at += spacing) {
    const t = at / length;
    dabs.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]);
  }
  return { dabs, carry: carry + length - dabs.length * spacing };
}


/**
 * Where a tip of `hardness` is solid (alpha 1) and where it fades to nothing: gradient stops from the middle (0) to the
 * edge (1). A hard tip is solid to its edge; a soft one eases out from `hardness` of the way.
 */
export function tipStops(hardness: number): [number, number][] {
  const h = Math.min(0.99, Math.max(0, hardness));
  return [0, 0.25, 0.5, 0.75, 1].map((k) => [h + (1 - h) * k, 1 - k * k * (3 - 2 * k)]);
}

/** "#rrggbb" → [r, g, b]. */
export const rgbOf = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const hexOf = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/**
 * The paint bucket: which pixels of an RGBA image (`w` × `h`) a click at (`x`, `y`) fills, 1 per filled pixel. A pixel
 * fills when every channel is within `tolerance` of the clicked one (any two see-through pixels match); `contiguous`
 * keeps it to the area joined to the click (4 neighbours, a scanline fill: no recursion, any size).
 */
export function floodMask(data: Uint8ClampedArray, w: number, h: number, x: number, y: number, tolerance: number, contiguous: boolean): Uint8Array {
  const mask = new Uint8Array(w * h);
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return mask;
  const s = (y * w + x) * 4;
  const [r, g, b, a] = [data[s], data[s + 1], data[s + 2], data[s + 3]];
  const like = (i: number) => {
    const o = i * 4;
    if (a === 0 && data[o + 3] === 0) return true;
    return Math.abs(data[o] - r) <= tolerance && Math.abs(data[o + 1] - g) <= tolerance && Math.abs(data[o + 2] - b) <= tolerance && Math.abs(data[o + 3] - a) <= tolerance;
  };
  if (!contiguous) {
    for (let i = 0; i < w * h; i++) if (like(i)) mask[i] = 1;
    return mask;
  }
  const stack = [x, y];
  while (stack.length) {
    const sy = stack.pop()!;
    const sx = stack.pop()!;
    const row = sy * w;
    if (mask[row + sx] || !like(row + sx)) continue;
    let l = sx;
    let r2 = sx;
    while (l > 0 && !mask[row + l - 1] && like(row + l - 1)) l--;
    while (r2 < w - 1 && !mask[row + r2 + 1] && like(row + r2 + 1)) r2++;
    mask.fill(1, row + l, row + r2 + 1);
    // One seed per run of matching pixels above and below the filled span.
    for (const ny of [sy - 1, sy + 1]) {
      if (ny < 0 || ny >= h) continue;
      const nrow = ny * w;
      let open = false;
      for (let nx = l; nx <= r2; nx++) {
        const fits = !mask[nrow + nx] && like(nrow + nx);
        if (fits && !open) stack.push(nx, ny);
        open = fits;
      }
    }
  }
  return mask;
}

/**
 * Strokes being saved, one after another as they were painted, and what must not overtake them: undo, export, merge,
 * closing. Each save shows its own error; one that failed, or took longer than `slowest` ms, holds nothing up.
 */
export function strokeSaves(slowest = 60_000) {
  let last = Promise.resolve();
  let left = 0;
  let steps = 0;
  const add = (run: () => unknown) => {
    const go = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([run(), new Promise((resolve) => (timer = setTimeout(resolve, slowest)))]);
      } catch {
        // Shown by whoever made the save.
      } finally {
        clearTimeout(timer);
        left--;
      }
    };
    last = left++ ? last.then(go) : go();
    return last;
  };
  const saves = {
    add,
    /** The layer being read for a stroke just pressed: not in the line yet. */
    opening: undefined as Promise<unknown> | undefined,
    /** Everything in the line so far is saved. */
    landed: () => last,
    /** The same, with the stroke that's still reading its layer. */
    done: async () => {
      await saves.opening;
      await last;
    },
    /** Undo, a merge, a fill: runs after the strokes before it (at once when there are none). */
    step: (run: () => unknown): void => {
      if (saves.opening) return void saves.opening.then(() => saves.step(run));
      steps++;
      void add(run).then(() => steps--);
    },
    /** A step waits or runs: a new stroke starts from what it leaves. */
    stepping: () => steps > 0,
    busy: () => left > 0 || Boolean(saves.opening),
  };
  return saves;
}
export type StrokeSaves = ReturnType<typeof strokeSaves>;
