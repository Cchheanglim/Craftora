import { expect, test } from "bun:test";
import { MASKS, maskAlpha, maskDistance, maskOutline, maskParams, type MaskKind, type MaskParams } from "../src/project/maskShapes";
import { addKeys, keyedClip, keyedPatch } from "../src/project/keyframes";
import type { Clip } from "../src/project/model";

const clip = (more: Partial<Clip> = {}): Clip => ({ id: "c", trackId: "t", mediaId: "m", start: 0, in: 0, out: 4, speed: 1, volume: 1, x: 0.5, y: 0.5, size: 1, mirror: false, reverse: false, fadeIn: 0, fadeOut: 0, crop: { left: 0, top: 0, right: 0, bottom: 0 }, ...more }) as Clip;
const mask = (kind: MaskKind, more: Partial<MaskParams> = {}): MaskParams => {
  const own = MASKS.find((m) => m.kind === kind)!;
  return { kind, x: 0.5, y: 0.5, w: own.w, h: own.h, angle: 0, soft: 0, round: 0, invert: false, ...more };
};

test("a clip's mask: none without a shape; the kind's own size in the middle by default", () => {
  expect(maskParams(clip())).toBeUndefined();
  expect(maskParams(clip({ maskShape: "rect" }))).toEqual({ kind: "rect", x: 0.5, y: 0.5, w: 0.8, h: 0.5, angle: 0, soft: 0, round: 0, invert: false });
  expect(maskParams(clip({ maskShape: "circle", maskX: 0.2, maskInvert: true }))?.x).toBe(0.2);
});

test("each shape is inside at its middle and outside far away; Split shows below its line", () => {
  for (const { kind, w, h } of MASKS) {
    if (kind === "split") continue;
    expect(maskDistance(kind, 0, 0, w, h, 0)).toBeLessThan(0);
    expect(maskDistance(kind, 3, 3, w, h, 0)).toBeGreaterThan(0);
  }
  expect(maskDistance("split", 0, 0.1, 1, 1, 0)).toBeLessThan(0);
  expect(maskDistance("split", 0, -0.1, 1, 1, 0)).toBeGreaterThan(0);
  // A circle's edge is its radius away; a rectangle's sides are half its size away.
  expect(maskDistance("circle", 0.3, 0, 0.6, 0.6, 0)).toBeCloseTo(0);
  expect(maskDistance("rect", 0.4, 0, 0.8, 0.5, 0)).toBeCloseTo(0);
  expect(maskDistance("rect", 0, 0.25, 0.8, 0.5, 0)).toBeCloseTo(0);
  // The heart's tip is at the bottom middle of its box, the star's top point at the top middle.
  expect(maskDistance("heart", 0, 0.29, 0.6, 0.6, 0)).toBeLessThan(0);
  expect(maskDistance("heart", 0, 0.31, 0.6, 0.6, 0)).toBeGreaterThan(0);
  expect(maskDistance("star", 0, -0.29, 0.6, 0.6, 0)).toBeLessThan(0);
  expect(maskDistance("star", 0, -0.31, 0.6, 0.6, 0)).toBeGreaterThan(0);
});

test("the picture shows inside, hides outside, half at the edge; inverted the other way; turned with the mask", () => {
  const W = 200;
  const H = 100;
  const circle = mask("circle", { w: 0.6, h: 0.6 });
  expect(maskAlpha(circle, 99.5, 49.5, W, H)).toBe(1);
  expect(maskAlpha(circle, 5, 5, W, H)).toBe(0);
  expect(maskAlpha({ ...circle, invert: true }, 5, 5, W, H)).toBe(1);
  // A soft edge: half way at the edge (radius 30 px from the middle).
  expect(maskAlpha({ ...circle, soft: 0.2 }, 129.5, 49.5, W, H)).toBeCloseTo(0.5);
  // A band across, turned a quarter: now it runs down the middle.
  const band = mask("band", { h: 0.2, angle: 90 });
  expect(maskAlpha(band, 99.5, 5, W, H)).toBe(1);
  expect(maskAlpha(band, 150, 49.5, W, H)).toBe(0);
});

test("the outline is a path for every shape", () => {
  for (const { kind, w, h } of MASKS) expect(maskOutline({ kind, w, h, round: 0.2 })).toMatch(/^M-?\d/);
});

test("mask keyframes: a change at the playhead keys it, and the clip shows the keyed mask", () => {
  const c = clip({ maskShape: "circle" });
  const keyed = { ...c, keys: addKeys(c, ["maskX", "maskW"], 0) };
  expect(keyed.keys?.maskW?.[0].v).toBe(0.6); // the kind's own width
  const moved = { ...keyed, ...keyedPatch(keyed, { maskX: 0.9 }, 2) };
  expect(moved.maskX).toBeUndefined();
  expect(keyedClip(moved, 2).maskX).toBeCloseTo(0.9);
  expect(keyedClip(moved, 1).maskX).toBeCloseTo(0.7);
});

/**
 * Pixels the export's geq must give too (project.rs `mask_draws_like_the_preview`, which renders them with FFmpeg): a
 * 160 × 90 box, the mask's value 0–255 at each listed pixel. Printed by `MASK_SAMPLES=1 bun test maskShapes`.
 */
export const SAMPLES: { mask: MaskParams; px: [number, number][] }[] = [
  { mask: mask("circle", { x: 0.45, y: 0.55, w: 0.7, h: 0.5, angle: 20, soft: 0.1 }), px: [[72, 49], [100, 49], [72, 70], [110, 30], [5, 5]] },
  { mask: mask("rect", { w: 0.9, h: 0.6, angle: -15, soft: 0.05, round: 0.4 }), px: [[80, 45], [120, 45], [80, 20], [40, 70], [150, 80]] },
  { mask: mask("split", { y: 0.4, angle: 30, soft: 0.08 }), px: [[80, 36], [80, 60], [20, 20], [140, 30]] },
  { mask: mask("band", { h: 0.3, angle: 70, soft: 0.02, invert: true }), px: [[80, 45], [60, 45], [100, 45], [80, 10]] },
  { mask: mask("heart", { w: 0.8, h: 0.7, soft: 0.03 }), px: [[80, 45], [80, 76], [60, 25], [80, 18], [110, 30], [5, 5]] },
  { mask: mask("star", { w: 0.8, h: 0.8, angle: 10, soft: 0.02 }), px: [[80, 45], [82, 12], [110, 40], [100, 70], [60, 30]] },
];

test("mask samples for the export's check", () => {
  const values = SAMPLES.map(({ mask, px }) => px.map(([x, y]) => Math.round(maskAlpha(mask, x, y, 160, 90) * 255)));
  if (process.env.MASK_SAMPLES) console.log(JSON.stringify(SAMPLES.map((s, i) => ({ ...s, values: values[i] }))));
  // Each sample set has an inside and an outside pixel, so the check sees both.
  for (const v of values) expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(200);
});
