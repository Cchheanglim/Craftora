import { expect, test } from "bun:test";
import { cleanFx, isDrawn, isPortrait, sizeLabel } from "../src/project/layerFx";
import { applyEdit } from "../src/project/actions";
import { newImageProject } from "../src/project/model";
import { keptFaces, shapePulls } from "../src/lib/portrait";

test("faces are kept as shares of the photo, rounded", () => {
  expect(keptFaces([[[512, 256], [0, 1024], [100.123456, 33.3333]]], 1024, 1024)).toEqual([[0.5, 0.25, 0, 1, 0.0978, 0.0326]]);
});

test("portrait effects are drawn on a canvas, have only an Amount, and keep it in range", () => {
  expect([isPortrait("smoothskin"), isDrawn("smoothskin"), sizeLabel("smoothskin"), isPortrait("oil")]).toEqual([true, true, undefined, false]);
  expect(cleanFx([{ id: "a", kind: "smoothskin", amount: 2, size: 0.4 }])).toEqual([{ id: "a", kind: "smoothskin", amount: 1, size: 0.4 }]);
});

test("a layer keeps the faces found in it", () => {
  let p = applyEdit(newImageProject(1000, 1000), { type: "addText", clipId: "t", at: 0, text: "x" });
  p = applyEdit(p, { type: "updateClip", clipId: "t", patch: { faces: [[0.1, 0.2]] } });
  expect(p.clips[0].faces).toEqual([[0.1, 0.2]]);
});

test("a portrait effect may be for one face, warps count their Amount as how far, and colours are kept", async () => {
  const { isWarp, hasFaceColour, needsParts } = await import("../src/project/layerFx");
  expect(cleanFx([{ id: "a", kind: "lips", amount: 0.5, size: 0, face: 1, colour: "#B8222D" }])).toEqual([{ id: "a", kind: "lips", amount: 0.5, size: 0, face: 1, colour: "#b8222d" }]);
  // Not a whole number, or on an effect that isn't a portrait one: dropped.
  expect(cleanFx([{ id: "b", kind: "smoothskin", amount: 0.5, size: 0, face: 1.5 }, { id: "c", kind: "grain", amount: 0.5, size: 0.3, face: 0 }])).toEqual([
    { id: "b", kind: "smoothskin", amount: 0.5, size: 0 },
    { id: "c", kind: "grain", amount: 0.5, size: 0.3 },
  ]);
  expect([isWarp("slim"), isWarp("lips"), hasFaceColour("liner"), hasFaceColour("teeth"), needsParts("hair"), needsParts("lips")]).toEqual([true, false, true, false, true, false]);
});

test("a mirrored or turned face is reshaped as the upright one is", () => {
  const upright = Array.from({ length: 478 }, (_, i): [number, number] => [100 + 60 * Math.cos(i), 100 + 80 * Math.sin(i)]);
  [upright[10], upright[152], upright[234], upright[454], upright[1]] = [[100, 20], [100, 180], [40, 100], [160, 100], [100, 110]];
  [upright[61], upright[291]] = [[75, 140], [125, 140]];
  for (const kind of ["slim", "smile"] as const) {
    const pulls = shapePulls(upright, kind, 1, 160);
    const same = (moved: typeof pulls, change: (x: number, y: number) => [number, number]) =>
      moved.forEach((m, i) => change(pulls[i].dx!, pulls[i].dy!).forEach((v, k) => expect([m.dx!, m.dy!][k]).toBeCloseTo(v, 6)));
    same(shapePulls(upright.map(([x, y]) => [200 - x, y]), kind, 1, 160), (x, y) => [-x, y]);
    same(shapePulls(upright.map(([x, y]) => [200 - y, x]), kind, 1, 160), (x, y) => [-y, x]);
  }
  // Upright: the corners go up and outward.
  expect(shapePulls(upright, "smile", 1, 160).map((p) => [Math.sign(p.dx!), Math.sign(p.dy!)])).toEqual([[-1, -1], [1, -1]]);
});
