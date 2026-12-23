import { expect, test } from "bun:test";
import { fullSize } from "../src/lib/heal";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { boxOf, fillInside, lookRound, smallHole } = await import("../src/lib/erase");

test("the Remove brush looks at a square with room round the thing, inside the layer", () => {
  expect(lookRound([1000, 1000, 1400, 2000], 4000, 3000)).toEqual({ x: 350, y: 650, width: 1700, height: 1700 });
  // Small things still get 512 pixels to go by; in a corner the square moves in, and it's never bigger than the layer.
  expect(lookRound([0, 0, 50, 50], 4000, 3000)).toEqual({ x: 0, y: 0, width: 512, height: 512 });
  expect(lookRound([10, 10, 700, 290], 800, 300)).toEqual({ x: 0, y: 0, width: 800, height: 300 });
});

test("a line drawn round something takes what's inside it, a line across the picture doesn't", () => {
  const [w, h] = [20, 20];
  const paint = (on: (x: number, y: number) => boolean) => Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 && on((i >> 2) % w, Math.floor((i >> 2) / w)) ? 255 : 0));
  const covered = (rgba: Uint8ClampedArray) => rgba.filter((v, i) => i % 4 === 3 && v === 255).length;
  const ring = paint((x, y) => Math.max(Math.abs(x - 10), Math.abs(y - 10)) === 5);
  fillInside(ring, w, h);
  expect(covered(ring)).toBe(11 * 11);
  const wire = paint((_, y) => y === 9);
  fillInside(wire, w, h);
  expect(covered(wire)).toBe(w);
});

test("the small picture is missing wherever any hole or see-through part is under it", () => {
  const small = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  small[15 * 4 + 3] = 0;
  const hole = new Uint8Array(16 * 16);
  hole[5 * 16 + 7] = 1;
  expect([...smallHole(small, hole, 16, 16, 4)].flatMap((v, i) => (v ? [i] : []))).toEqual([1, 2, 5, 6, 15]);
});

test("the part to sharpen is the hole with known pixels round it, inside the picture", () => {
  const hole = new Uint8Array(64 * 64);
  hole[30 * 64 + 5] = hole[40 * 64 + 20] = 1;
  expect(boxOf(hole, 64)).toEqual([0, 14, 37, 43]);
});

/** A 128 × 128 photo with a 40 × 40 hole, and the eraser's plain grey 32 × 32 answer for it. */
function holed(photo: (x: number, y: number) => number) {
  const [side, w] = [32, 128];
  const rgba = Uint8ClampedArray.from({ length: w * w * 4 }, (_, i) => (i % 4 === 3 ? 255 : photo((i >> 2) % w, Math.floor((i >> 2) / w))));
  const filled = Uint8ClampedArray.from({ length: side * side * 4 }, (_, i) => (i % 4 === 3 ? 255 : 120));
  const hole = Uint8Array.from({ length: side * side }, (_, i) => (Math.abs((i % side) - 15.5) < 5 && Math.abs(Math.floor(i / side) - 15.5) < 5 ? 1 : 0));
  /** How far the middle of the hole swings round its grey. */
  const swing = (out: Uint8ClampedArray) => {
    const inside = Array.from({ length: 30 * 30 }, (_, i) => out[((49 + Math.floor(i / 30)) * w + 49 + (i % 30)) * 4] - 120);
    return Math.sqrt(inside.reduce((n, v) => n + v * v, 0) / inside.length);
  };
  return { rgba, w, answer: { filled, side, hole }, swing };
}

test("a filled part gets grain like the photo's, and the rest stays as it was", () => {
  let seed = 7;
  const noise = () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 34.6; // even, 10 on average
  const { rgba, w, answer, swing } = holed(() => 120 + noise());
  const out = fullSize(rgba, w, w, answer);
  expect(swing(out)).toBeGreaterThan(7);
  expect(swing(out)).toBeLessThan(15);
  for (let i = 0; i < w * 40 * 4; i++) if (out[i] !== rgba[i]) throw new Error("changed outside the hole");
  // A clean photo gets none.
  const clean = holed(() => 120);
  expect(clean.swing(fullSize(clean.rgba, clean.w, clean.w, clean.answer))).toBe(0);
});

test("a filled part is only made as sharp as the photo round it", () => {
  const stripes = (strength: number) => (x: number) => 120 + (x % 4 < 2 ? strength : -strength);
  const crisp = { px: Uint8ClampedArray.from({ length: 128 * 128 * 4 }, (_, i) => (i % 4 === 3 ? 255 : stripes(40)((i >> 2) % 128))), box: [0, 0, 32, 32] as [number, number, number, number] };
  const of = (strength: number) => {
    const { rgba, w, answer, swing } = holed(stripes(strength));
    return swing(fullSize(rgba, w, w, { ...answer, crisp }));
  };
  expect(of(0)).toBe(0);
  expect(of(20)).toBeCloseTo(20, 0);
  expect(of(40)).toBeCloseTo(40, 0);
});
