import { test } from "bun:test";
import { heal } from "../src/lib/heal";
test("q", () => {
  // A dark wire (3 px, a gentle slope) across a sky gradient, a round hole on it.
  for (const [W, H, ox, oy] of [[160, 120, 0, 0], [120, 120, 20, -4], [200, 200, -20, -44], [240, 240, -40, -64]]) {
  const sky = (x: number, y: number) => [60 + (y + oy) * 0.8, 110 + (y + oy) * 0.6, 220];
  const onWire = (x: number, y: number) => Math.abs(y + oy - (50 + (x + ox) * 0.08)) <= 1.5;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const hole = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    rgba.set([...(onWire(x, y) ? [30, 30, 30] : sky(x, y)), 255], i * 4);
    if (Math.hypot(x + ox - 80, y + oy - 56) <= 20) hole[i] = 1;
  }
  const truth = new Uint8ClampedArray(rgba);
  for (let i = 0; i < W * H; i++) if (hole[i]) rgba.set([255, 0, 255, 255], i * 4);
  const out = heal(rgba, W, H, hole);
  let wireDark = 0, wireN = 0, err = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!hole[i]) continue;
    for (let c = 0; c < 3; c++) (err += Math.abs(out[i * 4 + c] - truth[i * 4 + c])), n++;
    if (onWire(x, y)) { wireDark += out[i * 4]; wireN++; }
  }
  console.log(W, "x", H, "wire mean red in hole", (wireDark / wireN).toFixed(0), "(30 = wire kept, ~110 = sky)", "err", (err / n).toFixed(1));
  }
});
