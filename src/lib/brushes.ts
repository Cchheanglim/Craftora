import { store, stored } from "./stored";
import { ROUND, dabsAlong, rgbOf, tipStops, type TipSettings } from "./paint";
import { TEXTURES, randomFrom, texturePattern } from "./brushTextures";

/**
 * The Brush and Eraser's tip and how it's laid down (Image editor), and the ready-made brushes built from it: the Brush
 * picker by Size (BrushPicker.tsx) shows them, PaintSurface paints with them, and each tile's sample stroke is drawn
 * here with the same code.
 */
export const BRUSH_GROUPS = ["Basic", "Drawing", "Markers", "Dry and spray", "Paint", "My brushes"] as const;
export type BrushGroup = (typeof BRUSH_GROUPS)[number];

export interface BrushPreset {
  id: string;
  name: string;
  group: BrushGroup;
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  tip: TipSettings;
}

const tip = (over: Partial<TipSettings>): TipSettings => ({ ...ROUND, ...over });

export const BRUSHES: readonly BrushPreset[] = [
  { id: "soft", name: "Soft round", group: "Basic", size: 60, hardness: 0, opacity: 1, flow: 1, tip: tip({}) },
  { id: "hard", name: "Hard round", group: "Basic", size: 30, hardness: 0.8, opacity: 1, flow: 1, tip: tip({}) },
  { id: "pencil", name: "Pencil", group: "Drawing", size: 3, hardness: 1, opacity: 1, flow: 1, tip: tip({ spacing: 0.1, crisp: true, pressureSize: false, pressureOpacity: true }) },
  { id: "ink", name: "Ink pen", group: "Drawing", size: 8, hardness: 0.95, opacity: 1, flow: 1, tip: tip({ spacing: 0.06 }) },
  { id: "calligraphy", name: "Calligraphy", group: "Drawing", size: 26, hardness: 0.95, opacity: 1, flow: 1, tip: tip({ spacing: 0.04, angle: 45, roundness: 0.14 }) },
  { id: "marker", name: "Marker", group: "Markers", size: 26, hardness: 0.85, opacity: 0.8, flow: 1, tip: tip({ spacing: 0.06, angle: 30, roundness: 0.55 }) },
  { id: "highlighter", name: "Highlighter", group: "Markers", size: 30, hardness: 0.95, opacity: 0.7, flow: 1, tip: tip({ spacing: 0.05, angle: 90, roundness: 0.3, darken: true, pressureSize: false }) },
  { id: "charcoal", name: "Charcoal", group: "Dry and spray", size: 30, hardness: 0.55, opacity: 1, flow: 0.7, tip: tip({ spacing: 0.08, roundness: 0.6, sizeJitter: 0.15, angleJitter: 0.25, grain: 0.75, pressureOpacity: true }) },
  { id: "chalk", name: "Chalk", group: "Dry and spray", size: 36, hardness: 0.8, opacity: 1, flow: 0.9, tip: tip({ spacing: 0.1, roundness: 0.7, scatter: 0.06, angleJitter: 0.5, grain: 0.9 }) },
  { id: "spray", name: "Spray paint", group: "Dry and spray", size: 90, hardness: 0.6, opacity: 1, flow: 1, tip: tip({ spacing: 0.12, count: 28, dot: 0.035, pressureSize: false }) },
  { id: "airbrush", name: "Airbrush", group: "Dry and spray", size: 90, hardness: 0, opacity: 1, flow: 0.08, tip: tip({ spacing: 0.08, buildUp: true, pressureSize: false, pressureOpacity: true }) },
  { id: "watercolour", name: "Watercolour", group: "Paint", size: 60, hardness: 0.35, opacity: 0.6, flow: 0.45, tip: tip({ spacing: 0.1, wet: 0.7, sizeJitter: 0.1, grain: 0.25 }) },
  // A low flow: each bristle keeps its own shade instead of every one building up to solid.
  { id: "thick", name: "Thick paint", group: "Paint", size: 40, hardness: 0.9, opacity: 1, flow: 0.45, tip: tip({ spacing: 0.03, roundness: 0.85, bristles: 0.8 }) },
];

const MINE = "craftora.brushPresets";

/** The brushes saved on this PC (Save as my brush), oldest first; their group is "My brushes". */
export function myBrushes(): BrushPreset[] {
  try {
    const list: unknown = JSON.parse(stored(MINE) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((b): b is BrushPreset => Boolean(b && typeof b.id === "string" && typeof b.name === "string" && typeof b.size === "number" && b.tip && typeof b.tip === "object"))
      .map((b) => ({ ...b, group: "My brushes" as const, tip: { ...ROUND, ...b.tip } }));
  } catch {
    return [];
  }
}

export function keepMyBrushes(list: BrushPreset[]) {
  try {
    store(MINE, JSON.stringify(list));
  } catch {
    /* not kept: they last until the app closes */
  }
}

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return [c, c.getContext("2d")!] as const;
}

/**
 * One dab of a tip `width` px across in `colour`, upright: soft to `hardness`, or bristles. A crisp tip is drawn already
 * turned and flattened, in whole pixels (it's laid without a transform, so it stays sharp).
 */
export function tipCanvas(width: number, hardness: number, colour: string, t: TipSettings, seed = 1) {
  const size = Math.ceil(width) + 2;
  const [c, ctx] = canvas(size, size);
  const [r, g, b] = rgbOf(colour);
  const mid = size / 2;
  if (t.crisp) {
    const image = ctx.createImageData(size, size);
    const [cos, sin] = [Math.cos((t.angle * Math.PI) / 180), Math.sin((t.angle * Math.PI) / 180)];
    const [rx, ry] = [width / 2, Math.max(0.5, (width / 2) * t.roundness)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [dx, dy] = [x + 0.5 - mid, y + 0.5 - mid];
        const [u, v] = [dx * cos + dy * sin, -dx * sin + dy * cos];
        if ((u / rx) ** 2 + (v / ry) ** 2 > 1) continue;
        image.data.set([r, g, b, 255], (y * size + x) * 4);
      }
    }
    // A 1-2 px pencil still leaves its middle pixel.
    if (width < 2.5) image.data.set([r, g, b, 255], (Math.floor(mid) * size + Math.floor(mid)) * 4);
    ctx.putImageData(image, 0, 0);
    return c;
  }
  if (t.bristles > 0) {
    // Bristles: fine dots across the tip with room between them; laid close together, each draws its own streak.
    const rand = randomFrom(seed);
    const n = Math.round(10 + 40 * t.bristles);
    for (let i = 0; i < n; i++) {
      const [d, a] = [(width / 2) * 0.92 * Math.sqrt(rand()), rand() * 2 * Math.PI];
      ctx.fillStyle = `rgba(${r},${g},${b},${(0.4 + 0.6 * rand()).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mid + d * Math.cos(a), mid + d * Math.sin(a), Math.max(0.6, width * (0.025 + 0.035 * rand())), 0, 2 * Math.PI);
      ctx.fill();
    }
    return c;
  }
  if (hardness >= 0.99 || width < 3) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(mid, mid, width / 2, 0, 2 * Math.PI);
    ctx.fill();
    return c;
  }
  const fade = ctx.createRadialGradient(mid, mid, 0, mid, mid, width / 2);
  fade.addColorStop(0, `rgba(${r},${g},${b},1)`);
  for (const [at, alpha] of tipStops(hardness)) fade.addColorStop(at, `rgba(${r},${g},${b},${alpha})`);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  return c;
}

/** A tip ready to lay: its dab, a spray's dot, its width (px) and how it's laid. */
export interface Shape {
  tip: HTMLCanvasElement;
  dot?: HTMLCanvasElement;
  width: number;
  flow: number;
  settings: TipSettings;
  random: () => number;
}

export function shapeOf(width: number, hardness: number, flow: number, colour: string, settings: TipSettings, seed = 1): Shape {
  const dotted = settings.dot > 0;
  return {
    tip: tipCanvas(dotted ? 1 : width, hardness, colour, settings, seed),
    dot: dotted ? tipCanvas(Math.max(1, width * settings.dot), hardness, colour, { ...settings, crisp: false, bristles: 0, wet: 0 }, seed) : undefined,
    width,
    flow,
    settings,
    random: randomFrom(seed),
  };
}

/** The gap between dabs (px), for dabs `scale` of the tip's width (a pen pressed lightly: closer, or they'd bead). */
export const spacingOf = (shape: Shape, scale = 1) => Math.max(shape.settings.crisp ? 0.5 : 1, shape.width * shape.settings.spacing * scale);

/** How far from its middle one dab can reach (px): for the area a stroke changed. */
export const reachOf = (shape: Shape) => (shape.width / 2) * (1 + shape.settings.sizeJitter) + shape.settings.scatter * shape.width + 1;

/**
 * Lays one dab of `shape` at x, y on `ctx` (a spray: its dots), `pressure` 0..1 from a pen; a symmetry copy's tip is
 * `flip`ped and `turn`ed (degrees) with it.
 */
export function stamp(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, pressure = 1, flip = false, turn = 0) {
  const { settings: t, random, width, flow } = shape;
  const scaleBy = t.pressureSize ? 0.15 + 0.85 * pressure : 1;
  ctx.globalAlpha = flow * (t.pressureOpacity ? Math.max(0.05, pressure) : 1);
  for (let i = 0; i < t.count; i++) {
    let [px, py] = [x, y];
    if (t.scatter > 0) {
      const [d, a] = [t.scatter * width * Math.sqrt(random()), random() * 2 * Math.PI];
      [px, py] = [px + d * Math.cos(a), py + d * Math.sin(a)];
    }
    if (shape.dot) {
      // Anywhere inside the tip, evenly.
      const [d, a] = [(width / 2) * scaleBy * Math.sqrt(random()), random() * 2 * Math.PI];
      ctx.drawImage(shape.dot, px + d * Math.cos(a) - shape.dot.width / 2, py + d * Math.sin(a) - shape.dot.height / 2);
      continue;
    }
    if (t.crisp) {
      ctx.drawImage(shape.tip, Math.round(px - shape.tip.width / 2), Math.round(py - shape.tip.height / 2));
      continue;
    }
    const scale = scaleBy * (1 - t.sizeJitter * random());
    const angle = (((flip ? -t.angle : t.angle) + turn + t.angleJitter * 360 * (random() - 0.5)) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
    ctx.setTransform(cos, sin, -sin * t.roundness, cos * t.roundness, px, py);
    ctx.drawImage(shape.tip, -shape.tip.width / 2, -shape.tip.height / 2);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}

/**
 * Wet edges at `wet` (0..1) as a canvas filter over a whole stroke: its soft border keeps its paint while its middle,
 * where every dab overlapped, is let down to 1 - 0.6 x wet, so the paint looks pooled at the edges. Done on the stroke,
 * not each dab: overlapping dabs would fill a ringed dab's middle back in.
 */
export function wetFilter(wet: number) {
  const key = Math.round(wet * 20);
  const id = `paint-wet-${key}`;
  if (!document.getElementById(id)) {
    const k = key / 20;
    const table = Array.from({ length: 21 }, (_, i) => {
      const a = i / 20;
      const middle = Math.min(1, Math.max(0, (a - 0.5) / 0.5));
      return (Math.min(1, a * 1.6) * (1 - 0.6 * k * middle * middle * (3 - 2 * middle))).toFixed(3);
    }).join(" ");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.assign(svg.style, { position: "absolute", width: "0", height: "0" });
    svg.innerHTML = `<filter id="${id}" x="0" y="0" width="1" height="1"><feComponentTransfer><feFuncA type="table" tableValues="${table}" /></feComponentTransfer></filter>`;
    document.body.append(svg);
  }
  return `url(#${id})`;
}

const grains = new Map<number, CanvasPattern>();

/**
 * Paper grain at `strength` (0..1) as a repeating pattern for `destination-in`: alpha 1 on the paper's tops, down to
 * 1 - strength in its dips. Fixed to the layer (not the stroke), so strokes over each other share the same paper.
 */
export function grainOf(ctx: CanvasRenderingContext2D, strength: number) {
  const key = Math.round(strength * 20) / 20;
  const known = grains.get(key);
  if (known) return known;
  const n = 128;
  const [c, g] = canvas(n, n);
  const rand = randomFrom(7);
  // Two sizes of bumps (8 px and 2 px cells, smoothly joined and wrapping round), as rough paper has.
  const field = (cell: number) => {
    const m = n / cell;
    const v = Array.from({ length: m * m }, rand);
    return (x: number, y: number) => {
      const [gx, gy] = [x / cell, y / cell];
      const [x0, y0] = [Math.floor(gx), Math.floor(gy)];
      const [fx, fy] = [gx - x0, gy - y0].map((f) => f * f * (3 - 2 * f));
      const at = (i: number, j: number) => v[((j + m) % m) * m + ((i + m) % m)];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
      return top + (bottom - top) * fy;
    };
  };
  const [big, small] = [field(8), field(2)];
  const image = g.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const bump = 0.6 * big(x, y) + 0.4 * small(x, y);
      // Most of the paper is top; the dips are where the stroke skips.
      const top = Math.min(1, Math.max(0, (bump - 0.3) / 0.4));
      image.data.set([0, 0, 0, Math.round(255 * (1 - key * (1 - top)))], (y * n + x) * 4);
    }
  }
  g.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(c, "repeat")!;
  grains.set(key, pattern);
  return pattern;
}

/** The parts of a brush's settings a sample stroke needs (a preset or the Brush tool's own). */
export interface Sampled {
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  tip: TipSettings;
}

/**
 * A short S-shaped stroke of `brush` across `target` (its own pixel size) in `colour`, laid as PaintSurface lays one:
 * dabs at its flow into one stroke, the paper grain, then the stroke at its opacity. The tip is scaled to fit.
 */
export function drawSample(target: HTMLCanvasElement, brush: Sampled, colour: string) {
  const [w, h] = [target.width, target.height];
  const ctx = target.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  // Small tips stay small (a pencil reads as a pencil); big ones shrink to fit the tile.
  const width = Math.max(1.5, Math.min(brush.size, h * 0.45));
  const shape = shapeOf(width, brush.hardness, brush.flow, colour, brush.tip, 3);
  const [dabs, d] = canvas(w, h);
  const pad = width / 2 + 2;
  let last: [number, number] | null = null;
  let carry = 0;
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const p: [number, number] = [pad + f * (w - 2 * pad), h / 2 - Math.sin(f * 2 * Math.PI) * (h / 2 - pad) * 0.8];
    if (!last) stamp(d, shape, p[0], p[1]);
    else {
      const along = dabsAlong(last, p, spacingOf(shape), carry);
      for (const [x, y] of along.dabs) stamp(d, shape, x, y);
      carry = along.carry;
    }
    last = p;
  }
  // Wet edges, then the paper grain, as PaintSurface's redraw.
  const [done, g] = canvas(w, h);
  if (brush.tip.wet > 0) g.filter = wetFilter(brush.tip.wet);
  g.drawImage(dabs, 0, 0);
  g.filter = "none";
  if (brush.tip.grain > 0) {
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = grainOf(g, brush.tip.grain);
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "source-over";
  }
  const texture = TEXTURES.find((t) => t.id === brush.tip.texture);
  if (texture) {
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = texturePattern(g, texture.id, brush.tip.textureDepth, brush.tip.textureScale * Math.min(1, width / brush.size));
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "source-over";
  }
  ctx.globalAlpha = brush.opacity;
  ctx.drawImage(done, 0, 0);
  ctx.globalAlpha = 1;
}
