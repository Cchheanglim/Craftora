import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { newImageProject, type Project } from "../src/project/model";
import { gridLines, nearestSnap, rulerTicks, snapTargets } from "../src/lib/guides";

test("zooming in lets the rulers' numbers come in between the ones there, and nothing jumps", () => {
  let before = rulerTicks(0.005);
  for (let scale = 0.005; scale < 80; scale *= 1.01) {
    const sets = rulerTicks(scale);
    // One set is always fully numbered, and each holds the one before it.
    expect(sets[0].number).toBe(1);
    sets.slice(1).forEach((s, i) => expect(sets[i].every % s.every).toBe(0));
    for (const s of sets) {
      // Numbers only where they have room.
      if (s.number > 0) expect(s.every * scale).toBeGreaterThan(30);
      // A 1% zoom changes a set's look by a little only; one that's new starts from nothing.
      const was = before.find((b) => b.every === s.every) ?? (s.every < before[0].every ? { tick: 0, number: 0, length: 0.25 } : s);
      for (const part of ["tick", "number", "length"] as const) expect(Math.abs(s[part] - was[part])).toBeLessThan(0.05);
    }
    before = sets;
  }
  // Close up, every single pixel has its number.
  expect(rulerTicks(50).at(-1)).toEqual({ every: 1, length: 1, tick: 1, number: 1 });
});

test("guides stay through other picture changes, go when emptied, and come back when reopened", () => {
  let p: Project = newImageProject(1600, 900);
  p = applyEdit(p, { type: "setImage", patch: { guides: { x: [400, 800], y: [450] } } });
  p = applyEdit(p, { type: "setImage", patch: { width: 1200, background: "#000000" } });
  expect(p.image).toEqual({ width: 1200, height: 900, background: "#000000", guides: { x: [400, 800], y: [450] } });
  expect(JSON.parse(JSON.stringify(p)).image.guides).toEqual({ x: [400, 800], y: [450] });
  expect(applyEdit(p, { type: "setImage", patch: { guides: { x: [], y: [] } } }).image?.guides).toBeUndefined();
});

test("a dragged layer snaps with its edges or middle on a line, and to the picture's edges and middle", () => {
  // The picture shown 800 px wide, the box 200 px wide (600 px free); a guide 200 px in.
  const snaps = snapTargets(600, 200, [200]);
  expect(snaps.map((s) => s.at)).toEqual([0, 300, 600, 200, 100, 0]);
  expect(snaps.map((s) => s.line)).toEqual([0, 400, 800, 200, 200, 200]);
  // Its middle 4 px past the guide: the middle-on-guide snap (at 100), not its start 96 px away.
  expect(nearestSnap(104, snaps, 6)).toEqual({ at: 100, line: 200 });
  expect(nearestSnap(150, snaps, 6)).toBeUndefined();
});

test("the grid's snapping lines run every 25 px from 0 to the picture's edge", () => {
  expect(gridLines(100)).toEqual([0, 25, 50, 75, 100]);
  expect(gridLines(1080).at(-1)).toBe(1075);
});
