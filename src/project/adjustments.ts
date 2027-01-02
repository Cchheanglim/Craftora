/**
 * Image editor adjustment layers, as in a photo editor: a layer with no pixels of its own that changes the colours of
 * every layer under it, through its own mask and opacity. Each kind is a colour-only SVG filter (a lookup table per
 * channel or a colour matrix, nothing with a radius), so the preview (Preview.tsx: `backdrop-filter` on the layer) and
 * the saved picture (compose.ts: a canvas `filter` over what's drawn so far) give the same pixels at any zoom.
 */

export type AdjustmentKind = "brightness" | "levels" | "curves" | "hue" | "balance" | "bw" | "invert" | "posterize" | "threshold" | "gradient";
export type Channel = "rgb" | "r" | "g" | "b";
export type Tone = "shadows" | "midtones" | "highlights";
/** Levels of one channel: input black, grey (gamma 0.1–9.99), input white, output black, output white (0–255). */
export type LevelsSet = [number, number, number, number, number];
/** A curve's points: [input, output], 0–255, inputs rising. */
export type CurvePoints = [number, number][];

export interface Adjustment {
  kind: AdjustmentKind;
  /** Brightness/Contrast: −100..100 each. */
  brightness?: number;
  contrast?: number;
  /** Levels per channel ("rgb" works on all three, after each channel's own). */
  levels?: Partial<Record<Channel, LevelsSet>>;
  /** Curves per channel ("rgb" after each channel's own); a straight line when absent. */
  curves?: Partial<Record<Channel, CurvePoints>>;
  /** Hue/Saturation: hue −180..180 (0..360 when colourizing), saturation −100..100 (0..100), lightness −100..100. */
  hue?: number;
  saturation?: number;
  lightness?: number;
  colorize?: boolean;
  /** Colour balance per tone: cyan–red, magenta–green, yellow–blue, −100..100. */
  balance?: Partial<Record<Tone, [number, number, number]>>;
  /** Black & white: how much red, green and blue make the grey (%, −200..300), and a tint colour when tinted. */
  mix?: [number, number, number];
  tint?: string;
  /** Posterize: levels per channel, 2–255. */
  steps?: number;
  /** Threshold: from this brightness up is white, 1–255. */
  threshold?: number;
  /** Gradient map: what the darks and the lights become (#rrggbb); `reverse` swaps them. */
  colours?: [string, string];
  reverse?: boolean;
}

/** Every kind, in the photo editor's menu order, with the settings a new one starts with. */
export const ADJUSTMENT_KINDS: readonly { kind: AdjustmentKind; label: string; start: Adjustment }[] = [
  { kind: "brightness", label: "Brightness/Contrast", start: { kind: "brightness", brightness: 0, contrast: 0 } },
  { kind: "levels", label: "Levels", start: { kind: "levels" } },
  { kind: "curves", label: "Curves", start: { kind: "curves" } },
  { kind: "hue", label: "Hue/Saturation", start: { kind: "hue", hue: 0, saturation: 0, lightness: 0 } },
  { kind: "balance", label: "Colour balance", start: { kind: "balance" } },
  { kind: "bw", label: "Black & white", start: { kind: "bw", mix: [40, 40, 20] } },
  { kind: "invert", label: "Invert", start: { kind: "invert" } },
  { kind: "posterize", label: "Posterise", start: { kind: "posterize", steps: 4 } },
  { kind: "threshold", label: "Threshold", start: { kind: "threshold", threshold: 128 } },
  { kind: "gradient", label: "Gradient map", start: { kind: "gradient", colours: ["#000000", "#ffffff"] } },
];

export const adjustmentLabel = (kind: AdjustmentKind) => ADJUSTMENT_KINDS.find((k) => k.kind === kind)?.label ?? "Adjustment";

export const LEVELS_START: LevelsSet = [0, 1, 255, 0, 255];
export const CURVE_START: CurvePoints = [
  [0, 0],
  [255, 255],
];
/** Rec. 601 brightness, as photo editors weigh red, green and blue for greys and histograms. */
export const LUMA: [number, number, number] = [0.299, 0.587, 0.114];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const identity = () => Array.from({ length: 256 }, (_, v) => v);

/** Levels as a 256-entry table (0–255 in, 0–255 out). */
export function levelsTable([black, gamma, white, outBlack, outWhite]: LevelsSet): number[] {
  const span = Math.max(1, white - black);
  return Array.from({ length: 256 }, (_, v) => outBlack + (outWhite - outBlack) * Math.pow(clamp((v - black) / span, 0, 1), 1 / clamp(gamma, 0.1, 9.99)));
}

/**
 * A curve through `points` as a 256-entry table: smooth between points without overshooting them (monotone cubic,
 * Fritsch–Carlson), flat before the first point and after the last, as photo editors draw it.
 */
export function curveTable(points: CurvePoints): number[] {
  const pts = [...points].sort((a, b) => a[0] - b[0]).filter((p, i, all) => i === 0 || p[0] > all[i - 1][0]);
  if (pts.length === 0) return identity();
  if (pts.length === 1) return Array(256).fill(clamp(pts[0][1], 0, 255));
  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  const m = [d[0], ...d.slice(1).map((v, i) => (v * d[i] <= 0 ? 0 : (v + d[i]) / 2)), d[n - 2]];
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      m[i] = (3 * a * d[i]) / Math.sqrt(s);
      m[i + 1] = (3 * b * d[i]) / Math.sqrt(s);
    }
  }
  return Array.from({ length: 256 }, (_, x) => {
    if (x <= xs[0]) return clamp(ys[0], 0, 255);
    if (x >= xs[n - 1]) return clamp(ys[n - 1], 0, 255);
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const y = (2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i] + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1];
    return clamp(y, 0, 255);
  });
}

/**
 * Colour balance as each channel's table: the cyan–red, magenta–green and yellow–blue shifts (in 0–255 steps), each
 * weighted by how dark, middling or bright the channel's value is: shadows full at black and fading smoothly to nothing
 * by two thirds up, highlights the mirror of that, midtones peaking at two thirds strength in the middle. Brightness
 * isn't held (no "preserve luminosity" yet).
 */
export function balanceTables(balance: Adjustment["balance"] = {}): [number[], number[], number[]] {
  const shadows = (v: number) => {
    const s = clamp((170 - v) / 170, 0, 1);
    return s * s * (3 - 2 * s);
  };
  const midtones = (v: number) => 0.667 * (1 - ((v - 127.5) / 127.5) ** 2);
  const weight: Record<Tone, (v: number) => number> = { shadows, midtones, highlights: (v) => shadows(255 - v) };
  return [0, 1, 2].map((c) =>
    Array.from({ length: 256 }, (_, v) => clamp(v + (Object.keys(weight) as Tone[]).reduce((sum, tone) => sum + (balance[tone]?.[c] ?? 0) * weight[tone](v), 0), 0, 255)),
  ) as [number[], number[], number[]];
}

const hexRgb = (hex: string): [number, number, number] => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? "000000";
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

/** HSL (hue in degrees, saturation and lightness 0–1) to 0–255 RGB. */
function hslRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))) as [number, number, number];
}

/** Each channel's table from a grey (0–255) to the colour `hue`/`saturation` at that grey's lightness (Colorize, tint). */
function colourizeTables(hue: number, saturation: number, lightness = 0): [number[], number[], number[]] {
  const rgb = Array.from({ length: 256 }, (_, g) => {
    const l = g / 255;
    return hslRgb(((hue % 360) + 360) % 360, clamp(saturation, 0, 1), clamp(lightness >= 0 ? l + (1 - l) * lightness : l * (1 + lightness), 0, 1));
  });
  return [0, 1, 2].map((c) => rgb.map((p) => p[c])) as [number[], number[], number[]];
}

/** One `feComponentTransfer` step: a table per channel (`tables[c]`, 256 entries 0–255), alpha untouched. */
function tableStep(tables: [number[], number[], number[]]): string {
  const values = (t: number[]) => t.map((v) => (clamp(v, 0, 255) / 255).toFixed(4)).join(" ");
  return `<feComponentTransfer><feFuncR type="table" tableValues="${values(tables[0])}"/><feFuncG type="table" tableValues="${values(tables[1])}"/><feFuncB type="table" tableValues="${values(tables[2])}"/></feComponentTransfer>`;
}

/** A `feColorMatrix` step from a 3×3 RGB matrix (rows: what red, green and blue come out as). */
function matrixStep(m: number[][]): string {
  const rows = m.map((row) => [...row.map((v) => v.toFixed(5)), "0", "0"].join(" "));
  return `<feColorMatrix type="matrix" values="${[...rows, "0 0 0 1 0"].join(" ")}"/>`;
}

/** A grey from `weights` (fractions of red, green and blue) in every channel. */
const greyStep = (weights: [number, number, number]) => matrixStep([weights, weights, weights]);

/** Saturation times `s` (1 = as is, 0 = grey), keeping brightness: the standard saturation matrix. */
function saturateMatrix(s: number): number[][] {
  const [r, g, b] = [0.213, 0.715, 0.072];
  return [
    [r + (1 - r) * s, g - g * s, b - b * s],
    [r - r * s, g + (1 - g) * s, b - b * s],
    [r - r * s, g - g * s, b + (1 - b) * s],
  ];
}

/** Hue turned by `deg`, keeping brightness: the standard hue-rotate matrix (as CSS and SVG `hueRotate`). */
function hueMatrix(deg: number): number[][] {
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [
    [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072],
  ];
}

/** The three channels' tables of `levels` or `curves`: each channel's own, then the "rgb" one over it. */
function channelTables<T>(sets: Partial<Record<Channel, T>> | undefined, table: (set: T) => number[]): [number[], number[], number[]] {
  const all = sets?.rgb ? table(sets.rgb) : identity();
  return (["r", "g", "b"] as const).map((c) => {
    const own = sets?.[c] ? table(sets[c]!) : identity();
    return own.map((v) => all[Math.round(clamp(v, 0, 255))]);
  }) as [number[], number[], number[]];
}

/** The filter's steps for `adj`, or "" when it changes nothing. */
export function adjustmentSteps(adj: Adjustment): string {
  switch (adj.kind) {
    case "brightness": {
      const b = clamp(adj.brightness ?? 0, -100, 100) / 100;
      const c = clamp(adj.contrast ?? 0, -100, 100) / 100;
      if (!b && !c) return "";
      // Brightness bends the middle and keeps black and white; contrast spreads the values from the middle grey.
      const gamma = Math.pow(2, -b);
      const spread = c >= 0 ? 1 / (1 - 0.75 * c) : 1 + c;
      const t = Array.from({ length: 256 }, (_, v) => 127.5 + (255 * Math.pow(v / 255, gamma) - 127.5) * spread);
      return tableStep([t, t, t]);
    }
    case "levels":
      return adj.levels && Object.values(adj.levels).some(Boolean) ? tableStep(channelTables(adj.levels, levelsTable)) : "";
    case "curves":
      return adj.curves && Object.values(adj.curves).some(Boolean) ? tableStep(channelTables(adj.curves, curveTable)) : "";
    case "hue": {
      const l = clamp(adj.lightness ?? 0, -100, 100) / 100;
      if (adj.colorize) return greyStep(LUMA) + tableStep(colourizeTables(adj.hue ?? 0, clamp(adj.saturation ?? 25, 0, 100) / 100, l));
      const steps = [];
      if (adj.hue) steps.push(matrixStep(hueMatrix(clamp(adj.hue, -180, 180))));
      if (adj.saturation) steps.push(matrixStep(saturateMatrix(1 + clamp(adj.saturation, -100, 100) / 100)));
      if (l) {
        const t = Array.from({ length: 256 }, (_, v) => (l >= 0 ? v + (255 - v) * l : v * (1 + l)));
        steps.push(tableStep([t, t, t]));
      }
      return steps.join("");
    }
    case "balance":
      return adj.balance && Object.values(adj.balance).some((shift) => shift?.some(Boolean)) ? tableStep(balanceTables(adj.balance)) : "";
    case "bw": {
      const [r, g, b] = (adj.mix ?? [40, 40, 20]).map((v) => clamp(v, -200, 300) / 100);
      const grey = greyStep([r, g, b]);
      if (!adj.tint) return grey;
      // The tint's hue and colourfulness at each grey's own lightness (black and white stay black and white).
      const [tr, tg, tb] = hexRgb(adj.tint).map((v) => v / 255);
      const max = Math.max(tr, tg, tb);
      const min = Math.min(tr, tg, tb);
      const l = (max + min) / 2;
      const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
      const h = max === min ? 0 : max === tr ? 60 * (((tg - tb) / (max - min) + 6) % 6) : max === tg ? 60 * ((tb - tr) / (max - min) + 2) : 60 * ((tr - tg) / (max - min) + 4);
      return grey + tableStep(colourizeTables(h, s));
    }
    case "invert":
      return tableStep([0, 1, 2].map(() => Array.from({ length: 256 }, (_, v) => 255 - v)) as [number[], number[], number[]]);
    case "posterize": {
      const n = clamp(Math.round(adj.steps ?? 4), 2, 255);
      // The n-th share of the range shows the n-th of `n` even values (as the export's posterize step).
      const t = Array.from({ length: 256 }, (_, v) => (Math.min(n - 1, Math.floor((v / 256) * n)) * 255) / (n - 1));
      return tableStep([t, t, t]);
    }
    case "threshold": {
      const level = clamp(Math.round(adj.threshold ?? 128), 1, 255);
      const t = Array.from({ length: 256 }, (_, v) => (v >= level ? 255 : 0));
      return greyStep(LUMA) + tableStep([t, t, t]);
    }
    case "gradient": {
      const [dark, light] = (adj.colours ?? ["#000000", "#ffffff"]).map(hexRgb);
      const [from, to] = adj.reverse ? [light, dark] : [dark, light];
      const ramp = (c: number) => Array.from({ length: 256 }, (_, v) => from[c] + ((to[c] - from[c]) * v) / 255);
      return greyStep(LUMA) + tableStep([ramp(0), ramp(1), ramp(2)]);
    }
  }
}

/** `text` for inside the quotes of SVG markup: a project can come from someone else (pack.rs), with anything as a layer's id. */
export const attribute = (text: string) => String(text).replace(/["&<]/g, "");

/**
 * The SVG `<filter>` markup for `adj` with this `id`: in sRGB like every other filter here; passes through when idle.
 * With `blend` the result is mixed back over what came in, in that mode: the screen's `backdrop-filter` sheet can't
 * blend with `mix-blend-mode` (that only blends the sheet's own empty content), so the blend lives in the filter.
 */
export function adjustmentFilter(id: string, adj: Adjustment, blend?: string): string {
  const mix = blend && blend !== "normal" ? `<feBlend in2="SourceGraphic" mode="${attribute(blend)}"/>` : "";
  return `<filter id="${attribute(id)}" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">${adjustmentSteps(adj) || "<feOffset/>"}${mix}</filter>`;
}

/** A brightness histogram (256 counts) of RGBA pixels, see-through pixels left out. */
export function histogram(rgba: Uint8ClampedArray, channel: Channel = "rgb"): number[] {
  const counts = new Array<number>(256).fill(0);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 8) continue;
    const v = channel === "r" ? rgba[i] : channel === "g" ? rgba[i + 1] : channel === "b" ? rgba[i + 2] : LUMA[0] * rgba[i] + LUMA[1] * rgba[i + 1] + LUMA[2] * rgba[i + 2];
    counts[Math.round(v)]++;
  }
  return counts;
}

/** Auto levels: the darkest and brightest values after leaving out the outer `clip` share (0.1%) at each end. */
export function autoRange(counts: number[], clipShare = 0.001): [number, number] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return [0, 255];
  const edge = (from: number, step: number) => {
    let seen = 0;
    for (let v = from; v >= 0 && v < 256; v += step) if ((seen += counts[v]) > total * clipShare) return v;
    return from;
  };
  const [black, white] = [edge(0, 1), edge(255, -1)];
  return white - black >= 2 ? [black, white] : [0, 255];
}
