import { expect, test } from "bun:test";
import { heal } from "../src/lib/heal";

/** A `w` × `h` picture from `colour(x, y)`, and a hole: the box x0..x1, y0..y1. */
function picture(w: number, h: number, colour: (x: number, y: number) => [number, number, number], box: [number, number, number, number]) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      rgba.set([...colour(x, y), 255], i * 4);
      if (x >= box[0] && x <= box[1] && y >= box[2] && y <= box[3]) hole[i] = 1;
    }
  }
  const truth = new Uint8ClampedArray(rgba);
  // What's in the hole is gone: a bright spot there.
  for (let i = 0; i < w * h; i++) if (hole[i]) rgba.set([255, 0, 255, 255], i * 4);
  return { rgba, hole, truth };
}

/** The average difference per channel inside the hole. */
function error(a: Uint8ClampedArray, b: Uint8ClampedArray, hole: Uint8Array) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < hole.length; i++) if (hole[i]) for (let c = 0; c < 3; c++) (sum += Math.abs(a[i * 4 + c] - b[i * 4 + c])), n++;
  return sum / n;
}

test("healing fills a hole in a smooth gradient with the gradient, and leaves the rest alone", () => {
  const { rgba, hole, truth } = picture(80, 60, (x, y) => [x * 3, y * 4, 128], [30, 45, 20, 34]);
  const out = heal(rgba, 80, 60, hole);
  expect(error(out, truth, hole)).toBeLessThan(8);
  for (let i = 0; i < hole.length; i++) if (!hole[i]) expect(out[i * 4]).toBe(rgba[i * 4]);
});

test("healing carries a pattern through the hole (stripes come out as stripes, not a smear)", () => {
  const { rgba, hole, truth } = picture(96, 72, (x) => (Math.floor(x / 6) % 2 ? [230, 200, 40] : [30, 60, 160]), [40, 58, 26, 44]);
  const out = heal(rgba, 96, 72, hole);
  // A smear would sit near the average of the two colours everywhere: off by ~100 per channel.
  expect(error(out, truth, hole)).toBeLessThan(25);
  // Same seed, same result.
  expect(heal(rgba, 96, 72, hole)).toEqual(out);
});

test("no hole: the picture comes back as it was", () => {
  const { rgba } = picture(20, 20, () => [10, 20, 30], [-1, -1, -1, -1]);
  expect(heal(rgba, 20, 20, new Uint8Array(400))).toEqual(rgba);
});
