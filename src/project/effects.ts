/**
 * Filters, effects and transitions (the right panel's tabs), dragged onto the timeline:
 * - Filters (colour looks) and picture effects are blocks on a track: for their time they change
 *   every picture under them (not text). The preview and the export draw the same maths. Dropped
 *   on a clip, a block covers that clip (a piece of a split clip covers just that piece).
 * - Time effects (slow motion, speed up, reverse) change the clip (or piece) they're dropped on.
 * - Transitions go on the join between two clips.
 */
import { MIN_CLIP, TRANSITION_KINDS, clipEnd, isBlock, meets, clipLength, isStill, mainTrack, showsPicture, trackOrder, type ChromaKey, type Clip, type Project, type Transition } from "./model";
import type { ClipPatch, EditAction } from "./actions";
import type { ShapeId } from "./shapes";
import type { CSSProperties } from "react";

/**
 * One colour step of a filter: a CSS filter function and its amount (degrees for hue-rotate). The
 * preview applies the steps in order; the export draws the same maths (project.rs `look_filter`). A LUT is a step too.
 */
export type LookStep = readonly [
  "grayscale" | "sepia" | "saturate" | "hue-rotate" | "brightness" | "contrast" | "invert" | "warmth" | "tint" | ToneOp | "posterize" | "sharpen" | "vibrance" | "clarity" | LutLook,
  number,
];

/** A LUT as a filter, `lut:<id>:<name>`: src-tauri lut.rs keeps its table, lib/lut.ts draws it in the preview. */
export type LutLook = `lut:${string}`;
export const isLut = (look?: string): look is LutLook => Boolean(look?.startsWith("lut:"));
/** Where the last LUT is among colour steps; -1 for none. */
export const lastLut = (steps: LookStep[]) => steps.reduce((at, [op], i) => (isLut(op) ? i : at), -1);

export const LOOKS = [
  { id: "bw", label: "Black & white", steps: [["grayscale", 1]] },
  { id: "noir", label: "Noir", steps: [["grayscale", 1], ["contrast", 1.5], ["brightness", 0.9]] },
  { id: "sepia", label: "Sepia", steps: [["sepia", 1]] },
  { id: "vintage", label: "Vintage", steps: [["sepia", 0.5], ["contrast", 0.85], ["brightness", 1.1], ["saturate", 0.8]] },
  { id: "warm", label: "Warm", steps: [["sepia", 0.3], ["saturate", 1.4]] },
  { id: "vivid", label: "Vivid", steps: [["saturate", 1.7], ["contrast", 1.1]] },
  { id: "pop", label: "Pop", steps: [["saturate", 2], ["contrast", 1.25]] },
  { id: "faded", label: "Faded", steps: [["contrast", 0.75], ["brightness", 1.1], ["saturate", 0.7]] },
  { id: "dreamy", label: "Dreamy", steps: [["brightness", 1.15], ["saturate", 1.3], ["contrast", 0.9]] },
  { id: "punchy", label: "High contrast", steps: [["contrast", 1.5]] },
  { id: "bright", label: "Bright", steps: [["brightness", 1.25]] },
  { id: "moody", label: "Moody", steps: [["brightness", 0.8], ["contrast", 1.2], ["saturate", 0.8]] },
  { id: "alien", label: "Alien colours", steps: [["hue-rotate", 180]] },
  { id: "invert", label: "Invert", steps: [["invert", 1]] },
  // The Image editor's Effects presets (`PRESET_TABS`): steps the preview, the saved picture and the export all draw.
  { id: "natural", label: "Natural", preset: true, steps: [["saturate", 1.15], ["contrast", 1.05], ["shadows", 0.15]] },
  { id: "clear", label: "Clear", preset: true, steps: [["shadows", 0.25], ["highlights", -0.15], ["sharpen", 0.25]] },
  { id: "soft", label: "Soft", preset: true, steps: [["contrast", 0.88], ["brightness", 1.06], ["saturate", 0.9]] },
  { id: "warm-light", label: "Warm light", preset: true, steps: [["warmth", 0.5], ["brightness", 1.05]] },
  { id: "cool", label: "Cool", preset: true, steps: [["warmth", -0.5], ["saturate", 0.95]] },
  { id: "rich", label: "Rich", preset: true, steps: [["saturate", 1.45], ["contrast", 1.12], ["shadows", 0.1]] },
  { id: "matte", label: "Matte", preset: true, steps: [["contrast", 0.8], ["shadows", 0.3], ["saturate", 0.85]] },
  { id: "sunny", label: "Sunny", preset: true, steps: [["exposure", 0.15], ["warmth", 0.35], ["saturate", 1.2]] },
  { id: "hdr", label: "HDR", preset: true, steps: [["shadows", 0.5], ["highlights", -0.4], ["contrast", 1.15], ["saturate", 1.25], ["sharpen", 0.45]] },
  { id: "hdr-strong", label: "HDR strong", preset: true, steps: [["shadows", 0.8], ["highlights", -0.6], ["contrast", 1.3], ["saturate", 1.4], ["sharpen", 0.7]] },
  { id: "sharp", label: "Sharpen", preset: true, steps: [["sharpen", 0.8]] },
  { id: "film", label: "Film", preset: true, steps: [["contrast", 0.9], ["shadows", 0.2], ["warmth", 0.25], ["saturate", 0.85]] },
  { id: "film-cool", label: "Film cool", preset: true, steps: [["contrast", 0.92], ["shadows", 0.2], ["warmth", -0.3], ["saturate", 0.8]] },
  { id: "film-faded", label: "Faded film", preset: true, steps: [["contrast", 0.72], ["shadows", 0.35], ["brightness", 1.05], ["saturate", 0.7], ["sepia", 0.15]] },
  { id: "dramatic", label: "Dramatic", preset: true, steps: [["contrast", 1.4], ["highlights", -0.3], ["saturate", 0.9], ["sharpen", 0.3]] },
  { id: "poster", label: "Poster", preset: true, steps: [["posterize", 0.6], ["saturate", 1.3]] },
  { id: "bw-high", label: "B&W high contrast", preset: true, steps: [["grayscale", 1], ["contrast", 1.6]] },
  { id: "bw-low", label: "B&W low contrast", preset: true, steps: [["grayscale", 1], ["contrast", 0.75], ["brightness", 1.08]] },
  { id: "bw-hdr", label: "B&W HDR", preset: true, steps: [["grayscale", 1], ["shadows", 0.6], ["highlights", -0.5], ["contrast", 1.2], ["sharpen", 0.5]] },
  { id: "silver", label: "Silver", preset: true, steps: [["grayscale", 1], ["brightness", 1.1], ["contrast", 0.9], ["sharpen", 0.2]] },
] as const satisfies readonly { id: string; label: string; preset?: boolean; steps: readonly LookStep[] }[];
export type LookId = (typeof LOOKS)[number]["id"] | LutLook;
/** A filter's name; undefined for none. */
export const lookLabel = (id?: string): string | undefined => (isLut(id) ? id.split(":").slice(2).join(":") : LOOKS.find((l) => l.id === id)?.label);

/** The Image editor's Effects tab: one-click looks in three tabs (Fx also has the still picture effects). */
export const PRESET_TABS = [
  { id: "simple", label: "Simple", looks: ["natural", "clear", "soft", "warm-light", "cool", "rich", "matte", "sunny"] },
  { id: "fx", label: "Fx", looks: ["hdr", "hdr-strong", "sharp", "film", "film-cool", "film-faded", "dramatic", "poster"] },
  { id: "bw", label: "B&W", looks: ["bw", "bw-high", "bw-low", "bw-hdr", "silver", "noir", "sepia"] },
] as const satisfies readonly { id: string; label: string; looks: readonly LookId[] }[];
export type PresetTab = (typeof PRESET_TABS)[number]["id"];

/** The Filters tab's own tabs, every filter in one (the Image editor's Filters leave out its Effects presets). */
export const FILTER_TABS = [
  { id: "simple", label: "Simple", looks: ["natural", "clear", "soft", "warm-light", "cool", "rich", "matte", "sunny", "warm", "vivid", "pop", "bright", "dreamy"] },
  { id: "fx", label: "Fx", looks: ["hdr", "hdr-strong", "sharp", "film", "film-cool", "film-faded", "vintage", "faded", "dramatic", "moody", "punchy", "poster", "alien", "invert"] },
  { id: "bw", label: "B&W", looks: ["bw", "bw-high", "bw-low", "bw-hdr", "silver", "noir", "sepia"] },
] as const satisfies readonly { id: string; label: string; looks: readonly LookId[] }[];

/** The video editor's Effects tab: its own tabs, by `PICTURE_EFFECTS` category (Speed = `TIME_EFFECTS`). */
export const EFFECT_TABS = [
  { id: "camera", label: "Camera" },
  { id: "style", label: "Style" },
  { id: "retro", label: "Retro" },
  { id: "speed", label: "Speed" },
] as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x);

/** A filter's steps, scaled by `amount` (0 = no change, 1 = full), for the export; none for no filter. */
export function lookSteps(id?: string, amount = 1): LookStep[] {
  const k = clamp(amount, 0, 1);
  if (isLut(id)) return [[id, round4(k)]];
  return (LOOKS.find((l) => l.id === id)?.steps ?? []).map(([op, a]) => [
    op,
    round4(op === "saturate" || op === "brightness" || op === "contrast" ? 1 + (a - 1) * k : a * k),
  ]);
}

/** Edit → Adjust: sliders from `adjustMin` to 100, 0 = unchanged. */
export const ADJUSTMENTS = [
  { id: "brightness", label: "Brightness" },
  { id: "contrast", label: "Contrast" },
  { id: "saturation", label: "Saturation" },
  { id: "exposure", label: "Exposure" },
  { id: "highlights", label: "Highlights" },
  { id: "shadows", label: "Shadows" },
  { id: "warmth", label: "Warmth" },
  { id: "posterize", label: "Posterize" },
  { id: "sharpen", label: "Sharpen" },
  // The Image editor's own (`still`): its picture is drawn in the page; the video export has no filters for them yet.
  { id: "whites", label: "Whites", still: true },
  { id: "blacks", label: "Blacks", still: true },
  { id: "hue", label: "Hue", still: true },
  { id: "tint", label: "Tint", still: true },
  { id: "vibrance", label: "Vibrance", still: true },
  { id: "clarity", label: "Clarity", still: true },
] as const;
/**
 * The Image editor's Adjust presets: slider settings to start from (Lightroom's and Picsart's presets), each replacing
 * the sliders (Enhance stays as it is).
 */
export const ADJUST_PRESETS: { id: string; label: string; adjust: Adjust }[] = [
  { id: "bright", label: "Bright", adjust: { exposure: 15, shadows: 30, highlights: -15, vibrance: 20 } },
  { id: "moody", label: "Moody", adjust: { exposure: -10, contrast: 20, blacks: -25, saturation: -25, clarity: 15, warmth: -10 } },
  { id: "warm", label: "Warm", adjust: { warmth: 40, tint: 5, vibrance: 15 } },
  { id: "cool", label: "Cool", adjust: { warmth: -40, vibrance: 10 } },
  { id: "punchy", label: "Punchy", adjust: { contrast: 25, blacks: -15, vibrance: 40, clarity: 30 } },
  { id: "faded", label: "Faded", adjust: { contrast: -25, whites: -10, blacks: 40, saturation: -20 } },
  { id: "soft", label: "Soft", adjust: { contrast: -10, highlights: -20, clarity: -40 } },
  { id: "crisp", label: "Crisp", adjust: { contrast: 10, clarity: 40, sharpen: 30 } },
];

/** The Adjust sliders the video editor shows (the export draws them too). */
export const VIDEO_ADJUSTMENTS = ADJUSTMENTS.filter((a) => !("still" in a));
/** `enhance`: 1 = Enhance is on (a checkbox, not a slider). */
export type Adjust = Partial<Record<(typeof ADJUSTMENTS)[number]["id"] | "enhance", number>>;

/**
 * Edit → Adjust → Enhance: a clearer, more vivid picture in one click: darks lifted, brights held back, then a little
 * more contrast, colour and sharpness. Steps the export already draws (project.rs `look_filter`).
 */
export const ENHANCE: LookStep[] = [["shadows", 0.3], ["highlights", -0.2], ["contrast", 1.08], ["saturate", 1.2], ["sharpen", 0.3]];

/**
 * The SVG filters colour steps point at (`stepsFilter`'s `url(#op-value)`): tone curves, posterize and sharpen. Markup
 * for an `<svg>` on the page; the preview (Preview.tsx AdjustFilters) and the export's Enhance colours (compose.ts) both
 * draw from it.
 */
export function stepDefs(steps: LookStep[]): string {
  const used = new Map<string, LookStep>();
  for (const step of steps) {
    if (["exposure", "highlights", "shadows", "whites", "blacks", "posterize", "sharpen", "vibrance"].includes(step[0])) used.set(`${step[0]}-${Math.round(step[1] * 100)}`, step);
  }
  return [...used]
    .map(([id, [op, v]]) => {
      if (op === "vibrance") return vibranceDef(id, v);
      if (op === "sharpen") {
        const a = sharpenWeight(v);
        return `<filter id="${id}" color-interpolation-filters="sRGB"><feConvolveMatrix order="3" kernelMatrix="0 ${-a} 0 ${-a} ${1 + 4 * a} ${-a} 0 ${-a} 0" divisor="1" preserveAlpha="true" edgeMode="duplicate"/></filter>`;
      }
      // Posterize: flat steps (the n-th share of the range shows the n-th of `levels` even values).
      const levels = posterLevels(v);
      const type = op === "posterize" ? "discrete" : "table";
      const table =
        op === "posterize"
          ? Array.from({ length: levels }, (_, i) => (i / (levels - 1)).toFixed(4)).join(" ")
          : Array.from({ length: 33 }, (_, i) => toneCurve(op as ToneOp, v, i / 32).toFixed(4)).join(" ");
      const fn = (c: string) => `<feFunc${c} type="${type}" tableValues="${table}"/>`;
      return `<filter id="${id}" color-interpolation-filters="sRGB"><feComponentTransfer>${fn("R")}${fn("G")}${fn("B")}</feComponentTransfer></filter>`;
    })
    .join("");
}

/** Where an Adjust slider starts: Sharpen only sharpens. */
export const adjustMin = (id: keyof Adjust) => (id === "sharpen" || id === "posterize" ? 0 : -100);

/**
 * Posterize at `v` (0 to 1): how many flat steps each of red, green and blue keeps, from 8 down to 2 (a poster's few
 * colours). project.rs `look_filter` uses the same.
 */
export const posterLevels = (v: number) => Math.round(8 - 6 * clamp(v, 0, 1));

/** A clip's adjustments as colour steps (Enhance first), drawn after its filter; none for all at 0. */
export function adjustSteps(adjust?: Adjust): LookStep[] {
  const v = (id: keyof Adjust) => Math.round(clamp(adjust?.[id] ?? 0, adjustMin(id), 100)) / 100;
  const steps: LookStep[] = adjust?.enhance ? [...ENHANCE] : [];
  if (v("exposure")) steps.push(["exposure", v("exposure")]);
  if (v("brightness")) steps.push(["brightness", round4(1 + v("brightness") / 2)]);
  if (v("contrast")) steps.push(["contrast", round4(1 + v("contrast") / 2)]);
  if (v("highlights")) steps.push(["highlights", v("highlights")]);
  if (v("shadows")) steps.push(["shadows", v("shadows")]);
  if (v("clarity")) steps.push(["clarity", v("clarity")]);
  if (v("saturation")) steps.push(["saturate", round4(1 + v("saturation"))]);
  if (v("vibrance")) steps.push(["vibrance", v("vibrance")]);
  if (v("warmth")) steps.push(["warmth", v("warmth")]);
  if (v("whites")) steps.push(["whites", v("whites")]);
  if (v("blacks")) steps.push(["blacks", v("blacks")]);
  if (v("tint")) steps.push(["tint", v("tint")]);
  if (v("hue")) steps.push(["hue-rotate", Math.round(v("hue") * 180)]);
  if (v("posterize")) steps.push(["posterize", v("posterize")]);
  if (v("sharpen")) steps.push(["sharpen", v("sharpen")]);
  return steps;
}

/** A clip's own colour steps in the order they're drawn: its filter, then its adjustments. */
export const colourSteps = (c: Pick<Clip, "look" | "lookAmount" | "adjust">): LookStep[] => [...lookSteps(c.look, c.lookAmount), ...adjustSteps(c.adjust)];

/** A photo's tones, for Auto: its darkest and brightest (the 0.5% and 99.5% points), average brightness and colour, 0–1. */
export interface Tones {
  dark: number;
  bright: number;
  mean: number;
  colour: number;
}

/**
 * Adjust → Auto, as Photoshop's Auto Tone: Blacks and Whites so the photo's darkest and brightest reach black and white
 * (their `toneCurve`s solved for it), Exposure towards a middle average, a little Saturation for a dull photo. Only those
 * sliders, rounded; a photo that already uses the whole range stays as it is.
 */
export function autoAdjust({ dark, bright, mean, colour }: Tones): Adjust {
  const slider = (v: number) => Math.round(clamp(v, -1, 1) * 100);
  const auto: Adjust = {};
  // Blacks moves black by 0.3·v·(1 − x)² at x; brought to 0 at the darkest.
  if (dark > 0.02) auto.blacks = slider(-dark / (0.3 * (1 - dark) ** 2));
  // Whites by 0.3·v·x²: brought to 1 at the brightest.
  if (bright < 0.98) auto.whites = slider((1 - bright) / (0.3 * bright * bright));
  // Exposure's gain g = 2^(1.5 v) takes the average to g·m / (1 + (g − 1)·m); aimed at 0.45 to 0.55, from the nearer end.
  const target = clamp(mean, 0.45, 0.55);
  if (Math.abs(target - mean) > 0.02 && mean > 0 && mean < 1) auto.exposure = slider(Math.log2((target * (1 - mean)) / (mean * (1 - target))) / 1.5);
  if (colour < 0.2) auto.saturation = 15;
  for (const k of Object.keys(auto) as (keyof Adjust)[]) if (!auto[k]) delete auto[k];
  return auto;
}

/** Adjust's tone curves, the same on red, green and blue. */
export type ToneOp = "exposure" | "highlights" | "shadows" | "whites" | "blacks";

/**
 * A tone curve at `v` (-1 to 1) for a value `x` (0 to 1); black and white stay put and it never folds back
 * (project.rs `look_filter` draws the same maths with lutrgb):
 * - Exposure: gain 2^(1.5 v) on the darks that eases off towards white, so brighter never burns the highlights out.
 * - Highlights: moves the bright tones (most at two thirds up); Shadows: the dark ones (most at a third).
 * - Whites: moves white itself (up to 0.3; raised, the brightest clip to white), the brights most, black not at all;
 *   Blacks: black itself the same way, the darks most. Kept within 0–1.
 */
export function toneCurve(op: ToneOp, v: number, x: number): number {
  if (op === "exposure") {
    const g = 2 ** (1.5 * v);
    return (g * x) / (1 + (g - 1) * x);
  }
  if (op === "whites") return clamp(x + 0.3 * v * x * x, 0, 1);
  if (op === "blacks") return clamp(x + 0.3 * v * (1 - x) ** 2, 0, 1);
  return op === "highlights" ? x + v * x * x * (1 - x) : x + v * x * (1 - x) ** 2;
}

/** Sharpen at `v` (0 to 1): the 3×3 kernel's weight on each of the four neighbours, taken away (the middle gets 1 + 4×). */
export const sharpenWeight = (v: number) => 0.5 * v;

/**
 * Remove a colour (chroma key) as one straight line on the picture's red, green and blue, so the preview (an SVG colour
 * matrix, Preview.tsx `KeyFilters`) and the export (project.rs `key_filter`) take away the same pixels. A pixel's lean
 * towards the key colour's hue, p = r·R + g·G + b·B, is put in its alpha as 0.5 + p; then
 * alpha = (edge − that) / width, kept within 0–1: the key colour goes, colours leaning less its way fade back in.
 * Returns [r, g, b, edge, width]; null for a colour with no hue to remove (grey, black, white).
 */
export function keyLine({ color, strength, softness }: ChromaKey): [number, number, number, number, number] | null {
  const n = parseInt(color.replace("#", ""), 16);
  if (!/^#?[0-9a-f]{6}$/i.test(color) || !Number.isFinite(n)) return null;
  const [R, G, B] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => c / 255);
  // Its hue as BT.601 colour differences (blue − brightness, red − brightness).
  const u = -0.1687 * R - 0.3313 * G + 0.5 * B;
  const v = 0.5 * R - 0.4187 * G - 0.0813 * B;
  const lean = Math.hypot(u, v);
  if (lean < 0.05) return null;
  const [du, dv] = [u / lean, v / lean];
  const s = clamp(strength, 0, 100) / 100;
  const soft = clamp(softness, 0, 100) / 100;
  return [
    round4(-0.1687 * du + 0.5 * dv),
    round4(-0.3313 * du - 0.4187 * dv),
    round4(0.5 * du - 0.0813 * dv),
    // Stronger: colours leaning less far the key's way go too. Softer: a wider fade back in.
    round4(0.5 + lean * (1 - 0.85 * s)),
    round4(Math.max(0.01, lean * (0.05 + 0.5 * soft))),
  ];
}

/** A pixel's alpha (0–1) after `keyLine`'s key, for red, green and blue from 0 to 1 (the maths both sides draw). */
export function keyedAlpha([r, g, b, edge, width]: [number, number, number, number, number], R: number, G: number, B: number): number {
  return clamp((edge - clamp(0.5 + r * R + g * G + b * B, 0, 1)) / width, 0, 1);
}

/** How much Warmth 100 changes red and blue (project.rs `look_filter` uses the same). */
const WARMTH = 0.2;

/** Warmth's colour matrix (red up and blue down, or the other way), as SVG's feColorMatrix takes it. */
export function warmthMatrix(w: number): string {
  return `${round4(1 + WARMTH * w)} 0 0 0 0 0 1 0 0 0 0 0 ${round4(1 - WARMTH * w)} 0 0 0 0 0 1 0`;
}

/** How much Tint 100 takes from green (towards magenta; -100 adds it, towards green). */
const TINT = 0.2;

/** Tint's colour matrix, as SVG's feColorMatrix takes it. */
export function tintMatrix(t: number): string {
  return `1 0 0 0 0 0 ${round4(1 - TINT * t)} 0 0 0 0 0 1 0 0 0 0 0 1 0`;
}

/** Adjust's steps that CSS has no function for: the preview draws them as SVG filters with ids `<op>-<slider value>`. */
export const SVG_STEPS = ["warmth", "tint", "exposure", "highlights", "shadows", "whites", "blacks", "posterize", "sharpen", "vibrance"] as const;
const isSvgStep = (op: LookStep[0]): op is (typeof SVG_STEPS)[number] => (SVG_STEPS as readonly string[]).includes(op);

/**
 * Colour steps as CSS, for the preview; undefined for none. Warmth, the tone curves and Sharpen point at the SVG
 * filter the preview draws for their value (Preview.tsx `WARMTH_FILTERS`, `AdjustFilters`); Clarity at one sized to the
 * layer, `width` px wide (`clarityDefs`). LUTs are left out: CSS can't draw them (lib/lut.ts does).
 */
export function stepsFilter(steps: LookStep[], width = 0): string | undefined {
  const css = ([op, a]: LookStep) =>
    op === "clarity"
      ? `url(#clarity-${Math.round(a * 100)}-${Math.max(0.5, CLARITY_SHARE * width).toFixed(1)})`
      : isSvgStep(op)
        ? `url(#${op}-${Math.round(a * 100)})`
        : `${op}(${op === "hue-rotate" ? `${a}deg` : a})`;
  return steps.filter(([op]) => !isLut(op)).map(css).join(" ") || undefined;
}

/**
 * Vibrance (Image editor): more colour where there's little, the already colourful left nearly as it was. Each pixel's
 * colour (how far red, green and blue sit from its grey) weighs a saturated copy against the original: out = c + v·w·(c
 * − grey), w = 1 − 0.8 × the colour. Per pixel only, so the screen and the saved picture match at any size.
 */
function vibranceDef(id: string, v: number): string {
  // Each channel's distance from the pixel's grey (saturate's weights), as 0.5 + d / 2, then |d| by a V-shaped table.
  const [r, g, b] = [0.213, 0.715, 0.072];
  const row = (i: number) => [r, g, b].map((k, j) => round4(0.5 * ((i === j ? 1 : 0) - k))).join(" ") + " 0 0.5";
  const abs = (c: string) => `<feFunc${c} type="table" tableValues="1 0 1"/>`;
  return (
    `<filter id="${id}" color-interpolation-filters="sRGB">` +
    `<feColorMatrix in="SourceGraphic" values="${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0" result="d"/>` +
    `<feComponentTransfer in="d" result="abs">${abs("R")}${abs("G")}${abs("B")}</feComponentTransfer>` +
    // The weight in the alpha: 1 for grey, near 0 for a full colour.
    `<feColorMatrix in="abs" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -0.8 -0.8 -0.8 0 1" result="w"/>` +
    `<feColorMatrix in="SourceGraphic" type="saturate" values="${round4(Math.max(0, 1 + v))}" result="sat"/>` +
    `<feComposite in="sat" in2="w" operator="in" result="part"/>` +
    `<feComposite in="part" in2="SourceGraphic" operator="over"/>` +
    `</filter>`
  );
}

/** Clarity's blur, as a share of the layer's width: local contrast at about the size of a face in a portrait. */
const CLARITY_SHARE = 0.02;

/**
 * The Clarity filters a CSS filter string points at (`clarity-<value>-<blur px>`): the picture against a blurred copy
 * of itself (more of the difference for +, less for −), the blur's edges kept from fading. The preview's layer and the
 * saved picture each draw their own, sized to the layer there.
 */
export function clarityDefs(filter?: string): string {
  return [...new Set(filter?.match(/clarity-(-?\d+)-([\d.]+)/g) ?? [])]
    .map((id) => {
      const [, value, blur] = id.match(/clarity-(-?\d+)-([\d.]+)/)!;
      const a = round4((0.6 * Number(value)) / 100);
      return (
        `<filter id="${id}" color-interpolation-filters="sRGB">` +
        `<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="b0"/>` +
        // Unpremultiplied and made solid: at the layer's edges the blur averages only what's there.
        `<feColorMatrix in="b0" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1" result="b"/>` +
        `<feComposite in="SourceGraphic" in2="b" operator="arithmetic" k2="${round4(1 + a)}" k3="${-a}" result="c"/>` +
        `<feComposite in="c" in2="SourceGraphic" operator="in"/>` +
        `</filter>`
      );
    })
    .join("");
}

/** A filter's CSS, for the preview; undefined for none. */
export function lookFilter(id?: string, amount = 1): string | undefined {
  return stepsFilter(lookSteps(id, amount));
}

/** Picture effects: blocks like filters (project.rs `effect_filter` draws them in the export). */
export const PICTURE_EFFECTS = [
  // "old": kept so old projects' blocks keep their labels and keep working, not shown in the panel.
  { id: "fade-in", label: "Fade in", category: "old" },
  { id: "fade-out", label: "Fade out", category: "old" },
  { id: "flash", label: "Flash", category: "old" },
  { id: "blur", label: "Blur", category: "style" },
  { id: "mirror", label: "Mirror", category: "style" },
  { id: "zoom-in", label: "Zoom in", category: "camera" },
  { id: "zoom-out", label: "Zoom out", category: "camera" },
  { id: "punch", label: "Zoom punch", category: "camera" },
  { id: "shake", label: "Shake", category: "camera" },
  { id: "zoom-blur", label: "Zoom blur", category: "camera" },
  { id: "heartbeat", label: "Heartbeat", category: "camera" },
  { id: "swing", label: "Swing", category: "camera" },
  { id: "spin-in", label: "Spin in", category: "camera" },
  { id: "slide-in", label: "Slide in", category: "camera" },
  { id: "bounce", label: "Bounce", category: "camera" },
  { id: "lens-distort", label: "Lens distort", category: "camera" },
  { id: "motion-blur", label: "Motion blur", category: "camera" },
  { id: "bars", label: "Cinema bars", category: "style" },
  { id: "vignette", label: "Vignette", category: "style" },
  { id: "strobe", label: "Strobe", category: "style" },
  { id: "rgb-split", label: "RGB split", category: "retro" },
  { id: "grain", label: "Film grain", category: "retro" },
  { id: "pixelate", label: "Pixelate", category: "style" },
  { id: "kaleidoscope", label: "Kaleidoscope", category: "style" },
  { id: "glitch", label: "Glitch", category: "retro" },
  { id: "tear", label: "Broken signal", category: "retro" },
  { id: "vhs", label: "VHS", category: "retro" },
  { id: "light-leak", label: "Light leak", category: "retro" },
  { id: "film-burn", label: "Film burn", category: "retro" },
  { id: "rainbow", label: "Rainbow", category: "style" },
  { id: "old-film", label: "Old film", category: "retro" },
  { id: "bokeh", label: "Bokeh glow", category: "style" },
  { id: "neon", label: "Neon edges", category: "style" },
  { id: "bw-flash", label: "Black & white flash", category: "style" },
  { id: "blink", label: "Blink", category: "style" },
  { id: "soft-glow", label: "Soft glow", category: "style" },
  { id: "duotone", label: "Duotone", category: "style" },
  // Pictures only (the Image editor draws it; the video export has no halftone).
  { id: "halftone", label: "Halftone", category: "still" },
] as const satisfies readonly { id: string; label: string; category: "camera" | "style" | "retro" | "old" | "still" }[];
export type PictureEffectId = (typeof PICTURE_EFFECTS)[number]["id"];

/** Which effects have Edit's Strength (0–100, 50 as made) and Speed (0.5–3×) sliders. */
export const EFFECT_SETTINGS: Partial<Record<PictureEffectId, readonly ("strength" | "speed")[]>> = {
  blur: ["strength"],
  "zoom-in": ["strength"],
  "zoom-out": ["strength"],
  punch: ["strength", "speed"],
  shake: ["strength", "speed"],
  "zoom-blur": ["strength"],
  heartbeat: ["strength", "speed"],
  swing: ["strength", "speed"],
  "spin-in": ["strength", "speed"],
  "slide-in": ["strength", "speed"],
  bounce: ["strength", "speed"],
  "lens-distort": ["strength"],
  "motion-blur": ["strength"],
  vignette: ["strength"],
  strobe: ["strength", "speed"],
  "rgb-split": ["strength"],
  grain: ["strength"],
  pixelate: ["strength"],
  kaleidoscope: ["strength", "speed"],
  glitch: ["strength", "speed"],
  tear: ["strength", "speed"],
  vhs: ["strength"],
  "light-leak": ["strength", "speed"],
  "film-burn": ["strength", "speed"],
  rainbow: ["speed"],
  "old-film": ["strength", "speed"],
  bokeh: ["strength", "speed"],
  neon: ["strength"],
  "bw-flash": ["strength", "speed"],
  blink: ["strength", "speed"],
  "soft-glow": ["strength"],
  duotone: ["strength"],
  halftone: ["strength"],
};

/** Duotone's colour matrix at strength `s` (0–2): blends the picture into a magenta-and-teal duotone (project.rs `effect_filter`). */
export function duotoneMatrix(s: number): string {
  const k = clamp(0.75 * s, 0, 1);
  return `${round4(1 - 0.65 * k)} ${round4(0.85 * k)} ${round4(0.15 * k)} 0 0 ${round4(0.1 * k)} ${round4(1 - 0.55 * k)} ${round4(0.35 * k)} 0 0 ${round4(0.45 * k)} ${round4(0.25 * k)} ${round4(1 - 0.3 * k)} 0 0 0 0 0 1 0`;
}

/** How far an effect's Strength goes: Blur and Squares far enough to hide a face that fills the picture. */
export const strengthMax = (effect: Clip["effect"]) => (effect === "blur" || effect === "pixelate" ? 400 : 100);
/** An effect's strength as a multiple of how it was made (0–2, those two 0–8; 1 at 50) and its speed (0.5–3×). */
export const effectStrength = (c: Pick<Clip, "effect" | "effectStrength">) => clamp(c.effectStrength ?? 50, 0, strengthMax(c.effect)) / 50;
export const effectSpeed = (c: Pick<Clip, "effectSpeed">) => clamp(c.effectSpeed ?? 1, 0.5, 3);

/** RGB split: red moved left and blue right by this share of the width at strength 1 (project.rs `rgbashift`). */
export const RGB_SHARE = 0.008;

/** Motion blur at strength `s`: how much of a frame is still there at the next one, 30 a second (project.rs `trail`). */
export const trailKept = (s: number) => {
  const kept = 1 - 1 / (1 + 2.5 * s);
  return kept < 0.02 ? 0 : kept;
};

/** Broken signal's strips: how high each one is and how far it's pulled at most, as shares of the picture (project.rs `STRIPS`). */
const STRIPS = [[0.05, 0.1], [0.025, 0.22], [0.09, 0.06], [0.035, 0.16], [0.015, 0.3]];

/** Broken signal `u` seconds in: its filter's name (`tearDefs` draws it), or none while it rests (project.rs `effect_filter`). */
function tearFilter(u: number, s: number, v: number): string | undefined {
  const n = Math.floor(u * 12 * v + 0.001);
  return tearRandom(Math.floor(n / 4), 6) < 0.65 ? `url(#tear-${n}-${Math.round(s * 50)})` : undefined;
}

/** A number from 0 to 1 that looks random and is the same for the same `n` and `k`, here and in the export. */
const tearRandom = (n: number, k: number) => Math.abs(Math.sin(n * 12.9898 + k * 78.233) * 43758.5453) % 1;

/** One colour of the picture on its own. */
const [RED, GREEN, BLUE] = ["1 0 0 0 0 0 0 0 0 0 0 0 0 0 0", "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0", "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0"].map((rows) => `${rows} 0 0 0 1 0`);

/** One colour moved, over itself where it was: the edge it leaves isn't without it (the export smears it). */
const moved = (from: string, colour: string, [dx, dy]: [number, number], name: string) =>
  dx || dy
    ? `<feColorMatrix in="${from}" values="${colour}" result="${name}0"/><feOffset dx="${round4(dx)}" dy="${round4(dy)}" result="${name}1"/>` +
      `<feMerge result="${name}"><feMergeNode in="${name}0"/><feMergeNode in="${name}1"/></feMerge>`
    : `<feColorMatrix in="${from}" values="${colour}" result="${name}"/>`;

/** `from` with its red, green and blue moved apart by shares of the picture's size (project.rs `rgbashift`), as `p`. */
const apart = (from: string, red: [number, number], green: [number, number], blue: [number, number]) =>
  moved(from, RED, red, "r") +
  moved(from, GREEN, green, "g") +
  moved(from, BLUE, blue, "b") +
  `<feComposite in="r" in2="g" operator="arithmetic" k2="1" k3="1" result="rg"/>` +
  `<feComposite in="rg" in2="b" operator="arithmetic" k2="1" k3="1" result="p"/>`;

/** An SVG filter kept to the picture's own box, its numbers shares of it. */
const boxFilter = (id: string, steps: string) => `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB" primitiveUnits="objectBoundingBox">${steps}</filter>`;

/** The Broken signal filters a CSS filter string points at: an RGB split, then strips of it pulled sideways. */
export function tearDefs(filter?: string): string {
  return (filter?.match(/tear-\d+-\d+/g) ?? [])
    .map((id) => {
      const [n, strength] = id.split("-").slice(1).map(Number);
      const s = strength / 50;
      return boxFilter(
        id,
        apart("SourceGraphic", [-RGB_SHARE * s, 0], [0, 0], [RGB_SHARE * s, 0]) +
        STRIPS.map(([high, reach], k) => {
          const y = (1 - high) * tearRandom(n, k + 1);
          return `<feOffset in="p" dx="${round4(2 * reach * s * (tearRandom(n, k + 21) - 0.5))}" x="0" y="${round4(y)}" width="1" height="${high}" result="s${k}"/>`;
        }).join("") +
        `<feMerge><feMergeNode in="p"/>${STRIPS.map((_, k) => `<feMergeNode in="s${k}"/>`).join("")}</feMerge>`,
      );
    })
    .join("");
}

/** The Kaleidoscope and Lens distort filters a CSS filter string points at (project.rs `effect_filter`, the same sums). */
export function splitDefs(filter?: string): string {
  return (filter?.match(/kaleido-\d+|lens-\d+-\d+/g) ?? [])
    .map((id) => {
      const [strength, shape] = id.split("-").slice(1).map(Number);
      const s = strength / 50;
      const d = 0.035 * s;
      if (!shape) return boxFilter(id, apart("SourceGraphic", [-d, -d], [0, d], [d, -d]));
      const [x, y] = [0.6 * RGB_SHARE * s, (0.6 * RGB_SHARE * s * shape) / 100];
      return boxFilter(
        id,
        `<feImage href="${lensMap(shape / 100)}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map"/>` +
          `<feDisplacementMap in="SourceGraphic" in2="map" scale="${round4(lensReach(shape / 100) * s)}" xChannelSelector="R" yChannelSelector="G" result="bent"/>` +
          apart("bent", [-x, -y], [0, 0], [x, y]),
      );
    })
    .join("");
}

/** The farthest Lens distort pulls a spot at strength 1, in picture widths; `shape`: width / height. */
const lensReach = (shape: number) => 0.2 * Math.max(1, 1 / shape);
const lensMaps = new Map<number, string>();

/**
 * How far Lens distort pulls each spot of a picture of this shape, as a small BMP for feDisplacementMap: red across, green
 * down, 0.5 not at all. r × (1 + 0.15 r² + 0.05 r⁴), r = 1 at the corners, as FFmpeg's lenscorrection bends it.
 */
export function lensMap(shape: number): string {
  const known = lensMaps.get(shape);
  if (known) return known;
  const N = 64;
  const bmp = new DataView(new ArrayBuffer(54 + 3 * N * N));
  bmp.setUint16(0, 0x424d);
  for (const [at, v] of [[2, bmp.byteLength], [10, 54], [14, 40], [18, N], [22, N], [26, 1 + (24 << 16)]]) bmp.setUint32(at, v, true);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      // Rows go from the bottom up; both ways in picture widths.
      const [x, y] = [(i + 0.5) / N - 0.5, (0.5 - (j + 0.5) / N) / shape];
      const r2 = (4 * (x * x + y * y)) / (1 + 1 / shape ** 2);
      const pull = (0.15 * r2 + 0.05 * r2 * r2) / lensReach(shape);
      const at = 54 + 3 * (j * N + i);
      bmp.setUint8(at + 1, Math.round(255 * (0.5 + y * pull)));
      bmp.setUint8(at + 2, Math.round(255 * (0.5 + x * pull)));
    }
  }
  const url = `data:image/bmp;base64,${btoa(String.fromCharCode(...new Uint8Array(bmp.buffer)))}`;
  lensMaps.set(shape, url);
  return url;
}

/** Film burn's picture: soft light needs no more pixels (project.rs `light`). */
export const BURN_SIZE = [64, 36] as const;

/**
 * Film burn `u` seconds in, as a small picture to stretch over the whole one, mixed as Screen: three soft patches of heat
 * that drift in from the sides and from below, flaring at their own pace, with a flicker; red first, then orange, then
 * yellow-white where it's hottest (project.rs `effect_filter`, the same sums).
 */
export function filmBurn(u: number, s: number, v: number): Uint8ClampedArray<ArrayBuffer> {
  const [W, H] = BURN_SIZE;
  const turn = (f: number, p: number) => Math.sin(2 * Math.PI * f * v * u + p);
  const wave = (f: number, p: number) => 0.5 + 0.5 * turn(f, p);
  const flicker = s * (0.9 + 0.1 * turn(11, 0) * turn(7.3, 1));
  // How strong each patch is now, its middle and its size, as shares of the picture.
  const patches = [
    [1.5 * wave(0.31, -0.4) ** 2, -0.1 + 0.55 * wave(0.23, -1), 0.35 + 0.2 * turn(0.17, 0), 0.38, 0.75],
    [1.3 * wave(0.27, 1.9) ** 3, 1.08 - 0.4 * wave(0.19, 0.4), 0.7 - 0.25 * turn(0.13, 1), 0.3, 0.6],
    [0.9 * wave(0.41, 3.4) ** 4, 0.5 + 0.5 * turn(0.11, 2), 1.1, 0.5, 0.35],
  ];
  const picture = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let heat = 0;
      for (const [k, x, y, rx, ry] of patches) heat += k * Math.exp(-((((i + 0.5) / W - x) / rx) ** 2 + (((j + 0.5) / H - y) / ry) ** 2));
      heat *= flicker;
      picture.set([255 * (1 - Math.exp(-2.6 * heat)), 255 * (1 - Math.exp(-1.5 * heat)) ** 2.2, 255 * (1 - Math.exp(-0.9 * heat)) ** 4.5, 255], (j * W + i) * 4);
    }
  }
  return picture;
}

/** Vignette: FFmpeg's lens falloff, cos(angle × distance / half-diagonal)⁴, as a black see-through gradient over the picture. */
export function vignetteGradient(s: number): string {
  return `radial-gradient(circle farthest-corner at 50% 50%, ${vignetteStops(s).map(([at, colour]) => `${colour} ${at * 100}%`).join(", ")})`;
}

/** Vignette's gradient stops (0–1 of the way out to the farthest corner, colour), for the preview and the Image editor's picture. */
export function vignetteStops(s: number): [number, string][] {
  const angle = Math.min(Math.PI / 2, (Math.PI / 5) * s);
  return Array.from({ length: 11 }, (_, i) => [i / 10, `rgba(0,0,0,${round4(1 - Math.cos((angle * i) / 10) ** 4)})`]);
}

/** Film grain's texture for the preview (the export draws FFmpeg's own noise): grey fractal noise, tiled; mid grey on average, so it doesn't brighten. */
const GRAIN = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="${"0.36 0 0 0 0.32 ".repeat(3)}0 0 0 0 1"/></filter><rect width="160" height="160" filter="url(#n)"/></svg>`,
)}")`;

/** Blur's strength: its standard deviation as a share of the frame width (CSS blur and FFmpeg gblur both use one). */
export const BLUR_SHARE = 0.006;

/** Pixelate's block radius at strength 1 as a share of the frame width (Preview.tsx `WARMTH_FILTERS`, project.rs `effect_filter`). */
export const PIXEL_SHARE = 0.005;
/** The biggest block radius the preview draws, in its own pixels. */
export const PIXEL_MAX = 80;

/** Halftone's dot cell (2r + 1 px) radius `r` at strength 1, as a share of the picture width (Preview.tsx `WARMTH_FILTERS`). */
export const HALFTONE_SHARE = 0.005;
/** The biggest halftone radius there's a filter for. */
export const HALFTONE_MAX = 40;

/** A time effect's change: a new speed, other settings, or both. */
export type TimeChange = { speed?: number; patch?: ClipPatch };

/** Time effects: they change the clip they're dropped on. */
export const TIME_EFFECTS: { id: string; label: string; change: TimeChange }[] = [
  { id: "slow", label: "Slow motion", change: { speed: 0.5, patch: { smooth: false } } },
  // Half speed with in-between frames made by FFmpeg's motion interpolation in the export.
  { id: "smooth", label: "Smooth slow-mo", change: { speed: 0.5, patch: { smooth: true } } },
  { id: "fast", label: "Speed up", change: { speed: 2 } },
  { id: "reverse", label: "Reverse", change: { patch: { reverse: true } } },
];

/** What the panels offer, as dragged or clicked. */
export type FxItem =
  | { kind: "filter"; id: LookId }
  | { kind: "adjust"; id: "layer" }
  | { kind: "effect"; id: PictureEffectId }
  | { kind: "fade"; id: "in" | "out" }
  | { kind: "time"; id: string }
  | { kind: "transition"; id: Transition["kind"] }
  | { kind: "shape"; id: ShapeId };

/** A new filter, effect, Adjust layer or shape block lasts this long (Zoom punch hits in its first half second); drag its edges to change it. */
export const BLOCK_LENGTH = 5;

/** A transition this close to a join (seconds) goes on that join; further into a clip, on that clip's own cut. */
const JOIN_REACH = 0.5;

/** A filter or effect block's name on the timeline and in Edit. */
export function blockLabel(c: Clip): string {
  return lookLabel(c.look) ?? PICTURE_EFFECTS.find((e) => e.id === c.effect)?.label ?? (c.adjust ? "Adjust layer" : "Effect");
}

/**
 * The edits a dragged (or clicked) item makes when it lands at `time` on track `trackId`, and the
 * clip to select afterwards. On a clip there, a filter or effect covers that clip and a time effect
 * changes it; off any clip, a filter or effect is a short block at `time`. With no track (clicked
 * with nothing selected), time effects and transitions use the main track; with `null` (dropped in the empty space
 * around the tracks), a filter, effect or shape gets a new track of its own at the top. Null when there's nothing there
 * for it to go on. `newIds`: ids for any clips it makes.
 */
export function dropEdits(
  p: Project,
  item: FxItem,
  trackId: string | undefined | null,
  time: number,
  newIds: [string, string],
): { edits: EditAction[]; select?: string } | null {
  if (trackId === null && item.kind !== "filter" && item.kind !== "effect" && item.kind !== "adjust" && item.kind !== "shape") trackId = undefined;
  // Its own track: made first, then the block goes on it.
  const ownTrack: EditAction[] = trackId === null ? [{ type: "addTrack", trackId: newIds[1] }] : [];
  if (trackId === null) trackId = newIds[1];
  const dropped = p.tracks.find((t) => t.id === trackId);
  const mediaOn = (id?: string) => (id ? trackOrder(p, id).filter((c) => c.mediaId) : []);
  const clipAt = (clips: Clip[]) => clips.find((c) => time >= c.start && time < clipEnd(c));
  if (item.kind === "adjust") {
    // Always a layer of its own (its sliders are in Edit): on a clip's spot it goes on a free track above (actions.ts `place`).
    return { edits: [...ownTrack, { type: "addBlock", clipId: newIds[0], at: time, length: BLOCK_LENGTH, trackId: ownTrack.length ? trackId : dropped?.id, adjust: {} }], select: newIds[0] };
  }
  if (item.kind === "filter" || item.kind === "effect") {
    const block = item.kind === "filter" ? { look: item.id } : { effect: item.id };
    // Over a video or picture: inside that clip, for its whole length (one filter and one effect each; a new one
    // replaces it, its settings back to their defaults). Dropped on an empty track or clicked, it's the picture at
    // that time on the nearest track to it (the main track when clicked), so it never needs a track of its own.
    const near = p.tracks.findIndex((t) => t.id === (dropped ?? mainTrack(p))?.id);
    const away = (c: Clip) => Math.abs(p.tracks.findIndex((t) => t.id === c.trackId) - near);
    const clip = clipAt(mediaOn(dropped?.id).filter((c) => showsPicture(p, c))) ??
      p.clips.filter((c) => c.mediaId && showsPicture(p, c) && time >= c.start && time < clipEnd(c)).sort((a, b) => away(a) - away(b))[0];
    if (clip) {
      const patch = item.kind === "filter" ? { look: item.id, lookAmount: 1 } : { effect: item.id, effectStrength: undefined, effectSpeed: undefined };
      return { edits: [{ type: "updateClip", clipId: clip.id, patch }], select: clip.id };
    }
    // Where no picture is: a block of its own, to stretch over several clips.
    return { edits: [...ownTrack, { type: "addBlock", clipId: newIds[0], at: time, length: BLOCK_LENGTH, trackId: ownTrack.length ? trackId : dropped?.id, ...block }], select: newIds[0] };
  }
  if (item.kind === "shape") {
    return { edits: [...ownTrack, { type: "addShape", clipId: newIds[0], shape: item.id, at: time, length: BLOCK_LENGTH, trackId: ownTrack.length ? trackId : dropped?.id }], select: newIds[0] };
  }
  const track = dropped ?? mainTrack(p);
  if (!track || track.locked) return null;
  const order = mediaOn(track.id);
  if (item.kind === "fade") {
    const clip = clipAt(order.filter((c) => showsPicture(p, c)));
    if (!clip) return null;
    const fade = Math.min(1, clipLength(clip) / 2);
    return { edits: [{ type: "updateClip", clipId: clip.id, patch: item.id === "in" ? { fadeIn: fade } : { fadeOut: fade } }], select: clip.id };
  }
  if (item.kind === "time") {
    // A still picture has no speed or direction.
    const clip = clipAt(order.filter((c) => !isStill(p, c)));
    const effect = TIME_EFFECTS.find((e) => e.id === item.id);
    if (!clip || !effect) return null;
    const { edits, target } = effectEdits(clip, effect.change, undefined, newIds);
    return { edits, select: target };
  }
  const kind = TRANSITION_KINDS.find((t) => t.kind === item.id)?.kind ?? "crossfade";
  const edits: EditAction[] = [];
  // Any clip but a filter/effect block can take one: a video into a shape or text works like the preview and export.
  const pieces = trackOrder(p, track.id).filter((c) => !isBlock(c));
  // Over the middle of a clip: on that clip's own cut from the clip before it, else into the clip after it, while that
  // cut has no transition yet. Otherwise (one long video, or both cuts taken) the clip is cut right there, so a new
  // transition never replaces one already there; dropping on a cut does that.
  const under = pieces.filter((c) => time >= c.start && time < clipEnd(c));
  const nearJoin = pieces.some((c) => Math.abs(time - c.start) <= JOIN_REACH || Math.abs(time - clipEnd(c)) <= JOIN_REACH);
  // One clip only: inside a transition two clips overlap, and that one is changed on its join instead.
  const inside = under.length === 1 && !nearJoin ? under[0] : undefined;
  if (inside) {
    const i = pieces.indexOf(inside);
    const next = pieces[i + 1];
    const join = meets(pieces[i - 1], inside) && !inside.transition ? inside : next && meets(inside, next) && !next.transition ? next : undefined;
    if (!join) {
      edits.push({ type: "splitClip", clipId: inside.id, newClipId: newIds[0], at: time });
      edits.push({ type: "setTransition", clipId: newIds[0], transition: { kind, duration: 1 } });
      return { edits, select: newIds[0] };
    }
    edits.push({ type: "setTransition", clipId: join.id, transition: { kind, duration: 1 } });
    return { edits, select: join.id };
  }
  // Near a join (or between clips): on the join nearest to where it was dropped (clips set apart have none).
  const joins = pieces.filter((c, i) => i > 0 && meets(pieces[i - 1], c));
  if (joins.length === 0) return null;
  const clip = joins.reduce((best, c) => (Math.abs(c.start - time) < Math.abs(best.start - time) ? c : best));
  edits.push({ type: "setTransition", clipId: clip.id, transition: { kind, duration: 1 } });
  return { edits, select: clip.id };
}

/**
 * The edits that put a time effect on `clip`, or only on its part from `part[0]` to `part[1]`
 * (timeline seconds): the clip is cut there and the effect goes on the middle piece, `target`.
 * `newIds`: ids for the pieces cut off.
 */
export function effectEdits(
  clip: Clip,
  change: TimeChange,
  part: [number, number] | undefined,
  newIds: [string, string],
): { edits: EditAction[]; target: string } {
  const edits: EditAction[] = [];
  let target = clip.id;
  if (part) {
    const [from, to] = part;
    // The end first, so the clip's own id keeps the start and the middle piece gets a new one.
    if (to < clipEnd(clip) - MIN_CLIP) edits.push({ type: "splitClip", clipId: clip.id, newClipId: newIds[0], at: to });
    if (from > clip.start + MIN_CLIP) {
      target = newIds[1];
      edits.push({ type: "splitClip", clipId: clip.id, newClipId: target, at: from });
    }
  }
  if (change.speed !== undefined) edits.push({ type: "setSpeed", clipId: target, speed: change.speed });
  if (change.patch) edits.push({ type: "updateClip", clipId: target, patch: change.patch });
  return { edits, target };
}

/** Something drawn over the picture: a CSS background, or Film burn's light now (`filmBurn`: seconds in, strength, speed). */
export type FxLayer = { color: string; opacity: number; blend?: CSSProperties["mixBlendMode"]; burn?: [number, number, number] };

/**
 * How the preview draws the blocks showing at `time` (lowest track first): a CSS filter, transform
 * and flip for the pictures, cinema bars, and colour layers over them for fades and flashes.
 * `width`, `height`: the preview's size in pixels, so blur and cinema bars match the export's.
 */
export function blocksStyle(
  blocks: Clip[],
  time: number,
  width: number,
  height = (width * 9) / 16,
): { filter?: string; mirror: boolean; transform?: string; bars: number; layers: FxLayer[] } {
  const filters: string[] = [];
  const transforms: string[] = [];
  const layers: FxLayer[] = [];
  let mirror = false;
  let bars = 0;
  for (const b of blocks) {
    const look = stepsFilter(colourSteps(b), width);
    if (look) filters.push(look);
    const u = Math.max(0, time - b.start);
    const d = Math.max(0.001, clipEnd(b) - b.start);
    // How far through the block: 0 at its start, 1 at its end.
    const through = clamp(u / d, 0, 1);
    const s = effectStrength(b);
    const v = effectSpeed(b);
    if (b.effect === "blur") filters.push(`blur(${(BLUR_SHARE * width * s).toFixed(2)}px)`);
    else if (b.effect === "mirror") mirror = !mirror;
    else if (b.effect === "fade-in") layers.push({ color: "#000", opacity: 1 - through });
    else if (b.effect === "fade-out") layers.push({ color: "#000", opacity: through });
    else if (b.effect === "flash") layers.push({ color: "#fff", opacity: 1 - through });
    else if (b.effect === "zoom-in") transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.3 * s * ease(through))})`);
    else if (b.effect === "zoom-out") transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.3 * s - 0.3 * s * ease(through))})`);
    else if (b.effect === "punch") {
      // A hit every 1/speed seconds for the whole block (quicker hits when they come faster than 0.5 s apart).
      const period = 1 / v;
      const f = Math.min(1, period / 0.5);
      const w = u % period;
      const k = w < 0.1 * f ? ease(clamp(w / (0.1 * f), 0, 1)) : 1 - ease(clamp((w - 0.1 * f) / (0.4 * f), 0, 1));
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.2 * s * k)})`);
    } else if (b.effect === "shake") {
      // Steady for the whole block; Speed makes it faster, Strength wider (with the zoom that hides the edges).
      const x = (2 * s * (Math.sin(2 * Math.PI * 7.3 * v * u) + 0.5 * Math.sin(2 * Math.PI * 13.1 * v * u))) / 1.5;
      const y = (2 * s * (Math.sin(2 * Math.PI * 9.1 * v * u + 1) + 0.5 * Math.sin(2 * Math.PI * 5.7 * v * u + 2))) / 1.5;
      transforms.unshift(`translate(${round4(x)}%, ${round4(y)}%) scale(${round4(1 + 0.06 * s)})`);
    } else if (b.effect === "vignette") layers.push({ color: vignetteGradient(s), opacity: 1 });
    else if (b.effect === "strobe") {
      // A white flash every 0.5/speed seconds, gone by 60% of the way to the next.
      const period = 0.5 / v;
      layers.push({ color: "#fff", opacity: round4(Math.min(1, 0.6 * s) * Math.max(0, 1 - (u % period) / (0.6 * period)) ** 2) });
    } else if (b.effect === "rgb-split") filters.push(`url(#rgb-${Math.round(s * 50)})`);
    else if (b.effect === "grain") {
      // A new spot in the texture every frame, so it crawls like film.
      const n = Math.floor(u * 30);
      layers.push({ color: `${GRAIN} ${(n * 73) % 160}px ${(n * 151) % 160}px / 160px 160px`, opacity: round4(Math.min(1, 0.35 * s)), blend: "overlay" });
    } else if (b.effect === "bars") {
      // On for the whole block, no slide: the export's drawbox has no clock to animate them with.
      bars = Math.max(bars, width > height ? Math.max(0, (1 - width / height / 2.39) / 2) : 0.1);
    } else if (b.effect === "zoom-blur") {
      filters.push(`blur(${(0.6 * BLUR_SHARE * width * s).toFixed(2)}px)`);
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.3 * s * ease(through))})`);
    } else if (b.effect === "heartbeat") {
      // Two quick beats ("lub-dub") and a rest every 1/speed seconds.
      const p = (u * v) % 1;
      const beat = p < 0.2 ? Math.sin((Math.PI * p) / 0.2) : p >= 0.25 && p < 0.45 ? 0.7 * Math.sin((Math.PI * (p - 0.25)) / 0.2) : 0;
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.18 * s * beat)})`);
    } else if (b.effect === "swing") {
      const a = 4 * s * Math.sin(2 * Math.PI * 0.6 * v * u);
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.12 * s)}) rotate(${round4(a)}deg)`);
    } else if (b.effect === "spin-in") {
      const span = Math.min(d, 0.6 / v);
      const left = 1 - ease(clamp(u / span, 0, 1));
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.35 * s * left)}) rotate(${round4(-90 * s * left)}deg)`);
    } else if (b.effect === "slide-in") {
      const span = Math.min(d, 0.6 / v);
      const left = 1 - ease(clamp(u / span, 0, 1));
      transforms.unshift(`translate(${round4(-12 * s * left)}%, 0%) scale(${round4(1 + 0.24 * s * left)})`);
    } else if (b.effect === "bounce") {
      const y = -6 * s * (0.5 - 0.5 * Math.cos(2 * Math.PI * 1.5 * v * u));
      transforms.unshift(`translate(0%, ${round4(y)}%) scale(${round4(1 + 0.12 * s)})`);
    } else if (b.effect === "lens-distort") {
      filters.push(`url(#lens-${Math.round(s * 50)}-${Math.round((100 * width) / height)})`);
      // Just enough to hide what's bent in past the corners (project.rs `effect_filter`).
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.22 * s - 0.04 * s * s)})`);
      layers.push({ color: vignetteGradient(0.55 * s), opacity: 1 });
    } else if (b.effect === "pixelate") {
      const r = clamp(Math.round(PIXEL_SHARE * width * s), 0, PIXEL_MAX);
      if (r > 0) filters.push(`url(#pixelate-${r})`);
    } else if (b.effect === "halftone") {
      filters.push(`url(#halftone-${clamp(Math.round(HALFTONE_SHARE * width * s), 1, HALFTONE_MAX)})`);
    } else if (b.effect === "kaleidoscope") {
      const a = 12 * s * Math.sin(2 * Math.PI * 0.4 * v * u);
      transforms.unshift(`translate(0%, 0%) scale(${round4(1 + 0.2 * s)}) rotate(${round4(a)}deg)`);
      filters.push(`url(#kaleido-${Math.round(s * 50)}) hue-rotate(${round4((180 * v * u) % 360)}deg) saturate(${round4(1 + 0.35 * s)})`);
    } else if (b.effect === "glitch") {
      const wave = Math.sin(2 * Math.PI * 3.7 * v * u) * Math.sin(2 * Math.PI * 8.3 * v * u);
      const burst = Math.abs(wave) > 0.45 ? Math.sign(wave) : 0;
      const x = 3.5 * s * burst;
      const y = 0.8 * s * Math.sin(2 * Math.PI * 13.1 * v * u) * Math.abs(burst);
      transforms.unshift(`translate(${round4(x)}%, ${round4(y)}%) scale(${round4(1 + 0.08 * s)})`);
      filters.push(`url(#rgb-${Math.round(clamp(s * (0.4 + 0.6 * Math.abs(burst)), 0, 2) * 50)})`);
    } else if (b.effect === "vhs") {
      filters.push(`url(#rgb-${Math.round(0.75 * s * 50)}) contrast(${round4(1 - 0.1 * s)}) saturate(${round4(1 - 0.15 * s)})`);
      const n = Math.floor(u * 30);
      layers.push({ color: `${GRAIN} ${(n * 73) % 160}px ${(n * 151) % 160}px / 160px 160px`, opacity: round4(Math.min(1, 0.22 * s)), blend: "overlay" });
    } else if (b.effect === "light-leak") {
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * 0.4 * v * u);
      const p = Math.min(1, 0.35 * s) * (0.4 + 0.6 * w);
      filters.push(`url(#warmth-${Math.round(clamp(0.8 * s, 0, 1) * 100)}) contrast(${round4(1 - 0.2 * p)}) brightness(${round4(1 + 0.32 * p)}) saturate(${round4(1 + 0.2 * p)})`);
      layers.push({
        color: "radial-gradient(circle at 18% 22%, rgba(255,160,60,0.85) 0%, rgba(255,90,30,0.35) 50%, transparent 78%)",
        opacity: round4(p),
        blend: "screen",
      });
    } else if (b.effect === "film-burn") {
      layers.push({ color: "none", opacity: 1, blend: "screen", burn: [u, s, v] });
    } else if (b.effect === "tear") {
      const torn = tearFilter(u, s, v);
      if (torn) filters.push(torn);
    } else if (b.effect === "rainbow") {
      filters.push(`hue-rotate(${round4((360 * v * u) % 360)}deg)`);
    } else if (b.effect === "old-film") {
      const flicker = 1 - 0.12 * s * (0.5 + 0.5 * Math.sin(2 * Math.PI * 6 * v * u) * Math.cos(2 * Math.PI * 9.5 * v * u));
      filters.push(`sepia(${round4(Math.min(1, 0.65 * s))}) contrast(${round4(1 + 0.15 * s)}) brightness(${round4(flicker)})`);
      layers.push({ color: vignetteGradient(0.8 * s), opacity: 1 });
      const n = Math.floor(u * 30);
      layers.push({ color: `${GRAIN} ${(n * 73) % 160}px ${(n * 151) % 160}px / 160px 160px`, opacity: round4(Math.min(1, 0.25 * s)), blend: "overlay" });
    } else if (b.effect === "bokeh") {
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * 0.5 * v * u);
      const p = 0.25 * s * (0.5 + 0.5 * w);
      filters.push(
        `url(#warmth-${Math.round(clamp(0.5 * s, 0, 1) * 100)}) brightness(${round4(1 + p)}) saturate(${round4(1 + 0.2 * s)}) blur(${(0.35 * BLUR_SHARE * width * s).toFixed(2)}px)`,
      );
    } else if (b.effect === "neon") {
      filters.push(`url(#neon-${Math.round(s * 50)}) saturate(${round4(Math.min(2, 1 + 0.8 * s))})`);
    } else if (b.effect === "bw-flash") {
      const p = Math.min(1, s) * (0.5 + 0.5 * Math.cos(2 * Math.PI * v * u));
      filters.push(`grayscale(${round4(p)}) contrast(${round4(1 + 0.35 * p)})`);
    } else if (b.effect === "blink") {
      const period = 0.5 / v;
      layers.push({ color: "#000", opacity: round4(Math.min(1, 0.85 * s) * Math.max(0, 1 - (u % period) / (0.5 * period)) ** 2) });
    } else if (b.effect === "soft-glow") {
      filters.push(`brightness(${round4(1 + 0.12 * s)}) contrast(${round4(1 - 0.08 * s)}) saturate(${round4(1 + 0.15 * s)}) blur(${(0.25 * BLUR_SHARE * width * s).toFixed(2)}px)`);
    } else if (b.effect === "duotone") {
      filters.push(`url(#duotone-${Math.round(s * 50)})`);
    }
  }
  return {
    filter: filters.length ? filters.join(" ") : undefined,
    mirror,
    transform: transforms.length ? transforms.join(" ") : undefined,
    bars,
    layers,
  };
}
