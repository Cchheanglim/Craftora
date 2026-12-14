import { beforeEach, expect, test } from "bun:test";

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const { BRUSHES, keepMyBrushes, myBrushes, reachOf, spacingOf } = await import("../src/lib/brushes");
const { randomFrom } = await import("../src/lib/brushTextures");
const { MIXES, PAINT_START, ROUND, likeStart } = await import("../src/lib/paint");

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

test("the Mixer is off until picked; its ready-made settings differ and Dry picks up nothing", () => {
  expect(ROUND.mixer).toBe(false);
  expect(likeStart(PAINT_START, { brush: { tip: { mixer: true, pickup: 0.9, load: "lots" } } }).brush.tip).toMatchObject({ mixer: true, pickup: 0.9, load: ROUND.load, mixAll: false });
  expect(new Set(MIXES.map((m) => `${m.pickup} ${m.load} ${m.mix}`)).size).toBe(MIXES.length);
  for (const m of MIXES) for (const v of [m.pickup, m.load, m.mix]) expect(v >= 0 && v <= 1 && Math.round(v * 100) / 100 === v).toBe(true);
  expect(MIXES.find((m) => m.id === "dry")!.pickup).toBe(0);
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

test("the angle magnet pulls a straight line onto round angles only when close", async () => {
  const { snapLine } = await import("../src/lib/paint");
  const r = (p: [number, number]) => p.map((v) => Math.round(v * 100) / 100);
  // 2 degrees off flat: pulled flat, same length.
  const flat = snapLine([0, 0], [100, -Math.tan((2 * Math.PI) / 180) * 100]);
  expect(flat.angle).toBe(0);
  expect(r(flat.to)).toEqual([r([Math.hypot(100, Math.tan((2 * Math.PI) / 180) * 100), 0])[0], 0]);
  // 47 degrees (up and right; picture y grows down): pulled to 45.
  const a47 = (47 * Math.PI) / 180;
  expect(snapLine([0, 0], [Math.cos(a47) * 50, -Math.sin(a47) * 50]).angle).toBe(45);
  // 52 degrees: free, left as drawn.
  const a52 = (52 * Math.PI) / 180;
  const free = snapLine([10, 10], [10 + Math.cos(a52) * 50, 10 - Math.sin(a52) * 50]);
  expect(free.angle).toBe(52);
  expect(r(free.to)).toEqual(r([10 + Math.cos(a52) * 50, 10 - Math.sin(a52) * 50]));
  // Straight down is 270; a zero-length line stays put.
  expect(snapLine([0, 0], [1, 100]).angle).toBe(270);
  expect(snapLine([5, 5], [5, 5])).toEqual({ to: [5, 5], angle: 0 });
});

test("a held stroke reads as a straight line, a circle or a turned oval", async () => {
  const { ellipsePath, tidyShape } = await import("../src/lib/paint");
  const wobble = (i: number) => Math.sin(i * 1.7) * 3;
  // A wobbly line from (10, 20) to (300, 22): straight, the magnet making it level.
  const line = tidyShape(Array.from({ length: 40 }, (_, i) => [10 + i * 7.44, 20 + wobble(i) + i * 0.05] as const));
  expect(line?.kind).toBe("line");
  if (line?.kind === "line") expect(line.to[1]).toBeCloseTo(20, 5);
  // A rough circle (radius 100 +- 6) round (400, 300), not quite closed: a circle near radius 100.
  const circle = tidyShape(Array.from({ length: 90 }, (_, i) => {
    const t = (i / 90) * 2 * Math.PI * 0.95;
    const r = 100 + wobble(i) * 2;
    return [400 + r * Math.cos(t), 300 + r * Math.sin(t)] as const;
  }));
  expect(circle?.kind).toBe("ellipse");
  if (circle?.kind === "ellipse") {
    expect(circle.rx).toBe(circle.ry);
    expect(Math.abs(circle.rx - 100)).toBeLessThan(10);
    expect(Math.hypot(circle.cx - 400, circle.cy - 300)).toBeLessThan(10);
  }
  // An oval 160 x 60 turned 30 degrees: kept an oval, turned the same way.
  const turn = Math.PI / 6;
  const oval = tidyShape(Array.from({ length: 80 }, (_, i) => {
    const t = (i / 80) * 2 * Math.PI * 0.97;
    const [u, v] = [160 * Math.cos(t), 60 * Math.sin(t)];
    return [500 + u * Math.cos(turn) - v * Math.sin(turn), 400 + u * Math.sin(turn) + v * Math.cos(turn)] as const;
  }));
  expect(oval?.kind).toBe("ellipse");
  if (oval?.kind === "ellipse") {
    const along = Math.abs(Math.cos(oval.angle - turn));
    expect(oval.rx > oval.ry ? along : Math.abs(Math.sin(oval.angle - turn))).toBeGreaterThan(0.98);
    expect(Math.max(oval.rx, oval.ry)).toBeCloseTo(160, -1);
  }
  // Too small to read.
  expect(tidyShape([[0, 0], [2, 1]])).toBeNull();
  // The ellipse as a closed path: it ends where it starts.
  const path = ellipsePath({ cx: 0, cy: 0, rx: 50, ry: 20, angle: 0 });
  expect(path[0][0]).toBeCloseTo(path[path.length - 1][0], 6);
  expect(path.length).toBeGreaterThan(24);
});
