import { expect, test } from "bun:test";
import { fillInside, lookRound, smallHole } from "../src/lib/erase";
import { withDetail } from "../src/lib/heal";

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
  expect([...smallHole(small, hole, 16, 16, 4)].flatMap((v, i) => (v ? [i] : []))).toEqual([5, 15]);
});

test("a filled part gets the photo's own grain back, and the rest stays as it was", () => {
  const [side, k] = [32, 4];
  const w = side * k;
  // Grey with a fine checker that shrinking averages away.
  const rgba = Uint8ClampedArray.from({ length: w * w * 4 }, (_, i) => (i % 4 === 3 ? 255 : ((i >> 2) % w) % 2 === Math.floor((i >> 2) / w) % 2 ? 150 : 90));
  const small = Uint8ClampedArray.from({ length: side * side * 4 }, (_, i) => (i % 4 === 3 ? 255 : 120));
  const hole = Uint8Array.from({ length: side * side }, (_, i) => (Math.abs((i % side) - 16) < 5 && Math.abs(Math.floor(i / side) - 16) < 5 ? 1 : 0));
  const out = withDetail(rgba, w, w, small, small.slice(), side, hole);
  const middle = (w / 2) * w + w / 2;
  expect([out[middle * 4], out[(middle + 1) * 4]].sort((a, b) => a - b)).toEqual([90, 150]);
  for (let i = 0; i < w * 40 * 4; i++) if (out[i] !== rgba[i]) throw new Error("changed outside the hole");
});
