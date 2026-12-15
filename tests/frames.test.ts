import { expect, test } from "bun:test";

(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { FRAMES, FRAME_GROUPS, frameRoom } = await import("../src/lib/frames");

test("frames: each once, in a known group, every group used; room in whole pixels from the shorter side", () => {
  expect(new Set(FRAMES.map((f) => f.id)).size).toBe(FRAMES.length);
  for (const f of FRAMES) {
    expect(FRAME_GROUPS).toContain(f.group);
    for (const r of f.room) expect(r > 0 && r < 0.3).toBe(true);
  }
  for (const g of FRAME_GROUPS) expect(FRAMES.some((f) => f.group === g)).toBe(true);
  const polaroid = FRAMES.find((f) => f.id === "polaroid")!;
  // 1600 x 1000: shares of 1000; a Polaroid's wide bottom.
  expect(frameRoom(polaroid, 1600, 1000)).toEqual([50, 50, 50, 200]);
  expect(frameRoom(polaroid, 1000, 1600)).toEqual([50, 50, 50, 200]);
  // A tiny picture still gets at least a pixel each side.
  expect(frameRoom(FRAMES.find((f) => f.id === "line")!, 20, 20)).toEqual([1, 1, 1, 1]);
});
