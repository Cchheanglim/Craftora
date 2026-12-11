import { expect, test } from "bun:test";
import { blendIn, heal } from "../src/lib/heal";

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

test("a thin line running through the hole is carried on through it, not healed away", () => {
  // A dark 3 px wire with a gentle slope across a sky gradient; a round hole on it.
  const wire = (x: number, y: number) => Math.abs(y - (46 + x * 0.08)) <= 1.5;
  const { rgba, hole, truth } = picture(120, 120, (x, y) => (wire(x, y) ? [30, 30, 30] : [60 + y * 0.8, 110 + y * 0.6, 220]), [-1, -1, -1, -1]);
  for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) if (Math.hypot(x - 60, y - 52) <= 20) (hole[y * 120 + x] = 1), rgba.set([255, 0, 255, 255], (y * 120 + x) * 4);
  const out = heal(rgba, 120, 120, hole);
  let red = 0;
  let n = 0;
  for (let i = 0; i < hole.length; i++) if (hole[i] && wire(i % 120, Math.floor(i / 120))) (red += out[i * 4]), n++;
  // The wire is 30; the sky round it about 100.
  expect(red / n).toBeLessThan(55);
  expect(error(out, truth, hole)).toBeLessThan(6);
});

test("a busy texture stays busy in the hole (no smooth smear)", () => {
  let s = 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const [W, H] = [200, 160];
  const blocks = Array.from({ length: 67 * 54 }, () => rnd());
  const { rgba, hole } = picture(W, H, (x, y) => {
    const v = blocks[Math.floor(y / 3) * 67 + Math.floor(x / 3)];
    return v > 0.93 ? [250, 220, 60] : [40 + v * 60, 100 + v * 90, 30 + v * 30];
  }, [75, 124, 55, 104]);
  const out = heal(rgba, W, H, hole);
  const spread = (inside: boolean) => {
    let [sum, sq, n] = [0, 0, 0];
    for (let i = 0; i < W * H; i++) if (Boolean(hole[i]) === inside) (sum += out[i * 4 + 1]), (sq += out[i * 4 + 1] ** 2), n++;
    return Math.sqrt(sq / n - (sum / n) ** 2);
  };
  expect(spread(true) / spread(false)).toBeGreaterThan(0.7);
});

test("a big hole in grass gets grass blades and some flowers back (it used to come out a smooth smear)", () => {
  let s = 11;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const [W, H] = [300, 300];
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) rgba.set([70, 130, 40, 255], i * 4);
  const put = (x: number, y: number, c: number[]) => x >= 0 && y >= 0 && x < W && y < H && rgba.set([...c, 255], (y * W + x) * 4);
  for (let k = 0; k < 4200; k++) {
    const [x, y, len] = [Math.floor(rnd() * W), Math.floor(rnd() * H), 4 + Math.floor(rnd() * 10)];
    const c = [[40, 90, 25], [110, 170, 60], [30, 70, 20], [150, 200, 80]][k % 4];
    for (let j = 0; j < len; j++) put(x + Math.round(j * (rnd() - 0.5) * 0.3), y - j, c);
  }
  for (let k = 0; k < 230; k++) {
    const [x, y] = [Math.floor(rnd() * W), Math.floor(rnd() * H)];
    const c = [[250, 80, 120], [250, 220, 60], [255, 255, 255], [180, 110, 250]][k % 4];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx * dx + dy * dy <= 5) put(x + dx, y + dy, c);
  }
  const hole = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.hypot(x - 150, y - 150) <= 50) (hole[y * W + x] = 1), rgba.set([255, 0, 255, 255], (y * W + x) * 4);
  const out = heal(rgba, W, H, hole);
  const stats = (inside: boolean) => {
    let [sum, sq, n, flowers] = [0, 0, 0, 0];
    for (let i = 0; i < W * H; i++) {
      if (Boolean(hole[i]) !== inside) continue;
      (sum += out[i * 4 + 1]), (sq += out[i * 4 + 1] ** 2), n++;
      if (out[i * 4] > 170) flowers++;
    }
    return { spread: Math.sqrt(sq / n - (sum / n) ** 2), flowers: flowers / n };
  };
  const [inside, outside] = [stats(true), stats(false)];
  expect(inside.spread / outside.spread).toBeGreaterThan(0.8);
  expect(inside.flowers / outside.flowers).toBeGreaterThan(0.25);
});

test("the Healing brush's blend keeps the copy's texture but takes the light and colour of where it's painted", () => {
  const [W, H] = [80, 60];
  // Where it's painted: a smooth brown; the copy: bright blue stripes.
  const dest = new Uint8ClampedArray(W * H * 4);
  const patch = new Uint8ClampedArray(W * H * 4);
  const mask = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      dest.set([120 + x * 0.5, 80, 50, 255], i);
      patch.set(x % 6 < 3 ? [40, 140, 230, 255] : [60, 170, 250, 255], i);
      if (Math.hypot(x - 40, y - 30) < 15) mask[i + 3] = 255;
    }
  }
  const out = blendIn(dest, patch, mask, W, H);
  // Inside: brown on average (not blue), and the stripes still there (neighbouring columns differ).
  const at = (x: number, y: number) => out.slice((y * W + x) * 4, (y * W + x) * 4 + 3);
  const [r, , b] = at(40, 30);
  expect(r).toBeGreaterThan(b);
  expect(Math.abs(at(39, 30)[1] - at(42, 30)[1])).toBeGreaterThan(15);
  // Outside the painted part nothing is blended.
  expect([...at(5, 5)]).toEqual([...patch.slice((5 * W + 5) * 4, (5 * W + 5) * 4 + 3)]);
});
