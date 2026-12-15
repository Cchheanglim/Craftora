import { expect, test } from "bun:test";
import { LAYOUTS, cellBoxes, cellCrop, layoutsFor, panCrop, scatter } from "../src/lib/collage";

test("collage layouts: 2 to 9 photos, ids once, the cells add up to the count", () => {
  expect(new Set(LAYOUTS.map((l) => l.id)).size).toBe(LAYOUTS.length);
  for (let n = 2; n <= 9; n++) expect(layoutsFor(n).length).toBeGreaterThan(1);
  for (const l of LAYOUTS) expect(l.rows.reduce((a, b) => a + b, 0)).toBe(l.count);
  expect(layoutsFor(12)).toEqual(layoutsFor(9));
});

test("cells fill the picture with the same gap between them and round them", () => {
  const two = cellBoxes(LAYOUTS.find((l) => l.id === "r2")!, 1000, 500, 20);
  expect(two).toEqual([
    { left: 20, top: 20, width: 470, height: 460 },
    { left: 510, top: 20, width: 470, height: 460 },
  ]);
  // One on top (half as tall again), two below; by columns, the one on the left.
  const rows = cellBoxes(LAYOUTS.find((l) => l.id === "r12")!, 1000, 1000, 0);
  expect(rows.map((b) => [b.left, b.top, b.width, b.height])).toEqual([[0, 0, 1000, 600], [0, 600, 500, 400], [500, 600, 500, 400]]);
  const cols = cellBoxes(LAYOUTS.find((l) => l.id === "c12")!, 1000, 1000, 0);
  expect(cols.map((b) => [b.left, b.top, b.width, b.height])).toEqual([[0, 0, 600, 1000], [600, 0, 400, 500], [600, 500, 400, 500]]);
});

test("a photo fills its cell: cut on the long side, centred, keeping where it was moved to", () => {
  // A 2:1 photo in a square cell: half its width shows.
  expect(cellCrop(2, 1)).toEqual({ left: 0.25, right: 0.25, top: 0, bottom: 0 });
  // A square photo in a 2:1 cell: half its height shows.
  expect(cellCrop(1, 2)).toEqual({ left: 0, right: 0, top: 0.25, bottom: 0.25 });
  // Moved all the way left before: stays there.
  expect(cellCrop(2, 1, { left: 0, right: 0.3, top: 0, bottom: 0 })).toEqual({ left: 0, right: 0.5, top: 0, bottom: 0 });
  // Dragged right by a quarter of what shows: the window moves left, never past the photo's edge.
  expect(panCrop({ left: 0.25, right: 0.25, top: 0, bottom: 0 }, 0.25, 0)).toEqual({ left: 0.125, right: 0.375, top: 0, bottom: 0 });
  expect(panCrop({ left: 0.25, right: 0.25, top: 0, bottom: 0 }, 5, 3)).toEqual({ left: 0, right: 0.5, top: 0, bottom: 0 });
});

test("scattered photos: on the picture, turned a little, the same every time", () => {
  for (let i = 0; i < 6; i++) {
    const { box, angle } = scatter(i, 6, 1.5, 1200, 800);
    expect(Math.abs(angle)).toBeLessThanOrEqual(12);
    // On the picture, a margin round it.
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.left + box.width).toBeLessThanOrEqual(1200);
    expect(box.top + box.height).toBeLessThanOrEqual(800);
    expect(box.width / box.height).toBeCloseTo(1.5);
    expect(scatter(i, 6, 1.5, 1200, 800)).toEqual({ box, angle });
  }
});

test("laying out a collage puts each photo exactly in its cell; Scattered turns them with a border; under two it ends", async () => {
  const { applyEdit } = await import("../src/project/actions");
  const { emptyProject } = await import("../src/project/model");
  const { layerBox } = await import("../src/project/layerBox");
  const { layCollage, SCATTERED } = await import("../src/lib/collage");
  let p = { ...emptyProject(), image: { width: 1000, height: 1000, background: "#ffffff" } };
  for (const id of ["a", "b"]) {
    const item = { id: `m${id}`, name: `${id}.png`, source: { url: `${id}.png`, title: id, image: true, local: true, previewUrl: "" } } as never;
    p = applyEdit(p, { type: "importMedia", item });
    p = applyEdit(p, { type: "addClip", clipId: id, mediaId: `m${id}`, at: 0 });
  }
  const aspects = { a: 2, b: 0.5 };
  const laid = layCollage(p, { layout: "r2", spacing: 0.02, corner: 0, cells: ["a", "b"] }, aspects);
  const cells = cellBoxes(LAYOUTS.find((l) => l.id === "r2")!, 1000, 1000, 20);
  for (const [i, id] of ["a", "b"].entries()) {
    const c = laid.clips.find((x) => x.id === id)!;
    const box = layerBox(c, aspects[id as "a" | "b"], 1000, 1000);
    for (const k of ["left", "top", "width", "height"] as const) expect(box[k]).toBeCloseTo(cells[i][k], 1);
  }
  expect(laid.collage).toEqual({ layout: "r2", spacing: 0.02, corner: 0, cells: ["a", "b"] });
  const scattered = layCollage(laid, { ...laid.collage!, layout: SCATTERED }, aspects, laid.collage);
  const a = scattered.clips.find((x) => x.id === "a")!;
  expect(a.style?.stroke?.color).toBe("#ffffff");
  expect(a.crop).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  // Back to a grid: the border goes again.
  expect(layCollage(scattered, laid.collage!, aspects, scattered.collage).clips.find((x) => x.id === "a")!.style).toBeUndefined();
  // A photo gone: one left, no collage.
  expect(layCollage(applyEdit(laid, { type: "deleteClip", clipId: "b" }), laid.collage!, aspects).collage).toBeUndefined();
});
