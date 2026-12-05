import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { newImageProject, type Project } from "../src/project/model";
import { rulerStep } from "../src/lib/guides";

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
