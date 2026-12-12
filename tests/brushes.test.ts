import { beforeEach, expect, test } from "bun:test";

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const { BRUSHES, keepMyBrushes, myBrushes, randomFrom, reachOf, spacingOf } = await import("../src/lib/brushes");
const { PAINT_START, ROUND, likeStart } = await import("../src/lib/paint");

beforeEach(() => kept.clear());

test("brush settings saved before the Brush picker get a round tip; newer tip fields get their defaults", () => {
  const old = likeStart(PAINT_START, { brush: { size: 120, hardness: 0.3, opacity: 0.5, flow: 1 } });
  expect(old.brush.size).toBe(120);
  expect(old.brush.preset).toBe("hard");
  expect(old.brush.tip).toEqual(ROUND);
  const partial = likeStart(PAINT_START, { eraser: { tip: { grain: 0.4, crisp: "yes", wet: 2 } } });
  expect(partial.eraser.tip.grain).toBe(0.4);
  // Wrong kinds fall back.
  expect(partial.eraser.tip.crisp).toBe(false);
  expect(partial.eraser.tip.spacing).toBe(ROUND.spacing);
  expect(partial.heal).toEqual(PAINT_START.heal);
});

test("every ready-made brush is complete, with its own id", () => {
  expect(new Set(BRUSHES.map((b) => b.id)).size).toBe(BRUSHES.length);
  for (const b of BRUSHES) expect(Object.keys(b.tip).sort()).toEqual(Object.keys(ROUND).sort());
  expect(BRUSHES.map((b) => b.name)).toContain("Watercolour");
});

test("saved brushes come back under My brushes; broken ones are left out", () => {
  const pencil = BRUSHES.find((b) => b.id === "pencil")!;
  keepMyBrushes([{ ...pencil, id: "mine-1", name: "My pencil", tip: { ...pencil.tip, angle: 30 } }]);
  kept.set("craftora.brushPresets", JSON.stringify([...JSON.parse(kept.get("craftora.brushPresets")!), { id: "x" }, null]));
  const mine = myBrushes();
  expect(mine.map((b) => [b.name, b.group, b.tip.angle, b.tip.crisp])).toEqual([["My pencil", "My brushes", 30, true]]);
});

test("the same seed draws the same sample stroke", () => {
  const [a, b] = [randomFrom(3), randomFrom(3)];
  const first = [a(), a(), a()];
  expect([b(), b(), b()]).toEqual(first);
  expect(first.every((v) => v >= 0 && v < 1)).toBe(true);
});

test("gaps and reach follow the tip", () => {
  const shape = (over: Partial<typeof ROUND>, width = 40) => ({ tip: null!, width, flow: 1, settings: { ...ROUND, ...over }, random: randomFrom(1) });
  expect(spacingOf(shape({}))).toBe(10);
  // At least a pixel apart (half for crisp pencils, so a 1 px line has no gaps).
  expect(spacingOf(shape({ spacing: 0.01 }, 20))).toBe(1);
  expect(spacingOf(shape({ spacing: 0.01, crisp: true }, 20))).toBe(0.5);
  expect(reachOf(shape({}))).toBe(21);
  expect(reachOf(shape({ scatter: 0.5, sizeJitter: 0.5 }))).toBe(30 + 20 + 1);
});

test("symmetry copies land where a mirror puts them, tips turning with them", async () => {
  const { apply, mirrorsOf } = await import("../src/lib/paint");
  const sym = { kind: "leftRight" as const, count: 6, x: 0.5, y: 0.5 };
  const round = (p: [number, number]) => p.map((v) => Math.round(v * 1000) / 1000);
  expect(mirrorsOf({ ...sym, kind: "off" }, 1000, 800)).toEqual([]);
  const [lr] = mirrorsOf(sym, 1000, 800);
  expect(round(apply(lr.at, [100, 50]))).toEqual([900, 50]);
  expect(lr.flip).toBe(true);
  // A middle moved to x = 0.25.
  expect(round(apply(mirrorsOf({ ...sym, x: 0.25 }, 1000, 800)[0].at, [100, 50]))).toEqual([400, 50]);
  expect(mirrorsOf({ ...sym, kind: "four" }, 1000, 800).map((m) => round(apply(m.at, [100, 50])))).toEqual([[900, 50], [100, 750], [900, 750]]);
  const four = mirrorsOf({ ...sym, kind: "round", count: 4 }, 1000, 800);
  expect(four.map((m) => m.turn)).toEqual([90, 180, 270]);
  // A quarter turn round the middle (500, 400): right of it goes below it.
  expect(round(apply(four[0].at, [600, 400]))).toEqual([500, 500]);
  expect(mirrorsOf({ ...sym, kind: "round", count: 40 }, 1000, 800)).toHaveLength(15);
});
