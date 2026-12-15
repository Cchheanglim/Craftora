import { expect, test } from "bun:test";
import { cleanFx, isDrawn, isPortrait, sizeLabel } from "../src/project/layerFx";
import { applyEdit } from "../src/project/actions";
import { newImageProject } from "../src/project/model";
import { keptFaces } from "../src/lib/portrait";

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
