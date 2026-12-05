import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { newImageProject, type Project } from "../src/project/model";
import { gridLines, nearestSnap, rulerStep, snapTargets } from "../src/lib/guides";

test("ruler numbers are 1, 2 or 5 × a power of ten, far enough apart on screen", () => {
  for (const scale of [0.05, 0.1, 0.37, 0.61, 1, 1.375, 2.75, 8, 32]) {
    const { major, minor } = rulerStep(scale);
    expect(major * scale).toBeGreaterThanOrEqual(56 - 1e-6);
    // Not more than one step bigger than needed.
    expect(major * scale).toBeLessThan(56 * 2.5 + 1e-6);
    expect(Number(String(major).replace(/0+$/, "").replace(".", "").replace(/^0+/, ""))).toBeOneOf([1, 2, 5]);
    expect(major / minor).toBeOneOf([10, 5, 2, 1]);
    if (major / minor > 1) expect(minor * scale).toBeGreaterThanOrEqual(5 - 1e-6);
  }
  // Fit on a 1600 px picture shown 980 px wide: numbers every 100 px, small ticks every 10.
  expect(rulerStep(980 / 1600)).toEqual({ major: 100, minor: 10 });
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
