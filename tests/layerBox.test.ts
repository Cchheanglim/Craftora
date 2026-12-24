import { expect, test } from "bun:test";
import type { Clip } from "../src/project/model";
import { NO_CROP } from "../src/project/model";
import { applyEdit } from "../src/project/actions";
import { shapeBox } from "../src/project/shapes";
import { MAX_STILL_PICTURE, arrangeMoves, canvasPatch, cropInPlace, croppedPicture, layerBox, movedBy, placeAt } from "../src/project/layerBox";

const pic = (more: Partial<Clip> = {}) => ({ size: 1, x: 0.5, y: 0.5, crop: NO_CROP, ...more }) as Clip;
const near = (a: Record<string, number>, b: Record<string, number>) => Object.keys(b).forEach((k) => expect(a[k]).toBeCloseTo(b[k], 6));

test("a size-1 picture fits a 1080×1080 image, centred", () => {
  // 16:9 photo: full width, 607.5 tall, centred.
  near({ ...layerBox(pic(), 16 / 9, 1080, 1080) }, { left: 0, top: 236.25, width: 1080, height: 607.5 });
  // Fill covers instead: full height, spilling sideways.
  near({ ...layerBox(pic({ fill: true }), 16 / 9, 1080, 1080) }, { top: 0, height: 1080, width: 1920, left: -420 });
});

test("a quarter turn and a crop change the shape", () => {
  near({ ...layerBox(pic({ rotate: 90 }), 16 / 9, 1080, 1080) }, { width: 607.5, height: 1080 });
  near({ ...layerBox(pic({ crop: { left: 0.25, right: 0.25, top: 0, bottom: 0 } }), 2, 1000, 1000) }, { width: 1000, height: 1000 });
});

test("placeAt puts a picture back where layerBox says, round trip", () => {
  for (const c of [pic({ size: 0.4, x: 0.2, y: 0.9 }), pic({ size: 0.9, x: 0.3, y: 0.1, fill: true }), pic({ size: 0.7, rotate: 270 })]) {
    const box = layerBox(c, 4 / 3, 1920, 1080);
    near(placeAt(c, 4 / 3, 1920, 1080, box) as Record<string, number>, { size: c.size, x: c.x, y: c.y });
  }
  // Typed pixels: 540 wide at left 100, top 50 on 1080×1080.
  const moved = { ...pic({ size: 0.4 }), ...placeAt(pic({ size: 0.4 }), 1, 1080, 1080, { left: 100, top: 50, width: 540, height: 0 }) } as Clip;
  near({ ...layerBox(moved, 1, 1080, 1080) }, { left: 100, top: 50, width: 540, height: 540 });
});

test("as wide as the image: x has no free space and stays as it was", () => {
  expect(placeAt(pic({ x: 0.3 }), 1, 1080, 1080, { left: 0, top: 0, width: 1080, height: 1080 }).x).toBe(0.3);
});

test("shapes take width and height separately", () => {
  const s = { ...pic({ size: 0.25, aspect: 1 }), shape: "rect" } as Clip;
  const at = placeAt(s, 1, 1000, 500, { left: 10, top: 20, width: 300, height: 150 });
  near({ ...layerBox({ ...s, ...at } as Clip, 1, 1000, 500) }, { left: 10, top: 20, width: 300, height: 150 });
});

test("a typed size past what's allowed is held at the largest", () => {
  // A photo may outgrow the picture (Image editor), up to MAX_STILL_PICTURE times fitting it.
  expect(placeAt(pic(), 1, 1080, 1080, { left: 0, top: 0, width: 3000, height: 0 }).size).toBeCloseTo(3000 / 1080, 9);
  expect(placeAt(pic(), 1, 1080, 1080, { left: 0, top: 0, width: 1e6, height: 0 }).size).toBe(MAX_STILL_PICTURE);
  const s = { ...pic({ size: 0.25, aspect: 1 }), shape: "rect" } as Clip;
  expect(placeAt(s, 1, 1000, 500, { left: 0, top: 0, width: 5000, height: 50000 })).toMatchObject({ size: 2, aspect: 5 });
});

test("cropInPlace keeps what's left where it was, through a quarter turn and an angle", () => {
  const half = { left: 0.5, top: 0, right: 0, bottom: 0 };
  const after = (c: Clip) => layerBox({ ...c, ...cropInPlace(c, 1, 1000, 1000, half) } as Clip, 1, 1000, 1000);
  // A square photo at half size in the middle (250..750): its right half stays at 500..750.
  near({ ...after(pic({ size: 0.5 })) }, { left: 500, top: 250, width: 250, height: 500 });
  // Turned 90° clockwise, the window's left is the box's top: the bottom half stays.
  near({ ...after(pic({ size: 0.5, rotate: 90 })) }, { left: 250, top: 500, width: 500, height: 250 });
  // Turned 180° by its angle: the left half on screen stays (its box centre moves left).
  near({ ...after(pic({ size: 0.5, angle: 180 })) }, { left: 250, top: 250, width: 250, height: 500 });
  // Stretched pictures only take the crop.
  expect(cropInPlace(pic({ aspect: 2 }), 1, 1000, 1000, half)).toEqual({ crop: half });
});

test("Align lines several layers up with their joint box; Distribute shares the gaps evenly", () => {
  // The three texts of the 12-08 check: 369×99 at (640, 400), (300, 700), (60, 120).
  const boxes = [
    { id: "a", left: 640, top: 400, width: 369, height: 99 },
    { id: "b", left: 300, top: 700, width: 369, height: 99 },
    { id: "c", left: 60, top: 120, width: 369, height: 99 },
  ];
  const left = arrangeMoves(boxes, "left");
  expect([left.get("a"), left.get("b"), left.get("c")]).toEqual([{ dx: -580, dy: 0 }, { dx: -240, dy: 0 }, { dx: 0, dy: 0 }]);
  expect(arrangeMoves(boxes, "bottom").get("c")).toEqual({ dx: 0, dy: 580 });
  // Joint 120..799, 297 of it taken: 191 between each; the outer two stay.
  const spread = arrangeMoves(boxes, "spread-y");
  expect([spread.get("c")?.dy, spread.get("a")?.dy, spread.get("b")?.dy]).toEqual([0, 10, 0]);
  // Distribute needs 3, Align 2.
  expect(arrangeMoves(boxes.slice(0, 2), "spread-x").size).toBe(0);
  expect(arrangeMoves(boxes.slice(0, 1), "left").size).toBe(0);
});

test("canvas size keeps every layer's pixel box, from the anchor", () => {
  // A 16:9 photo filling a 1600 x 900 picture; the picture cut to 900 x 900 from the middle: 350 px off each side.
  const photo = pic();
  const box = layerBox(photo, 16 / 9, 1600, 900);
  const cut = { ...photo, ...canvasPatch(photo, false, box, 16 / 9, 1600, 900, 900, 900, [-350, 0]) } as Clip;
  near({ ...layerBox(cut, 16 / 9, 900, 900) }, { left: -350, top: 0, width: 1600, height: 900 });
  // Room added on the right and below (anchor top left): it stays at the corner.
  const grown = { ...photo, ...canvasPatch(photo, false, box, 16 / 9, 1600, 900, 2000, 1500, [0, 0]) } as Clip;
  near({ ...layerBox(grown, 16 / 9, 2000, 1500) }, { left: 0, top: 0, width: 1600, height: 900 });
  // A shape, anchored bottom right: moved by the room added.
  const s = { ...pic({ size: 0.25, aspect: 1, x: 0.2, y: 0.3 }), shape: "rect" } as Clip;
  const sBox = layerBox(s, 1, 1600, 900);
  near({ ...layerBox({ ...s, ...canvasPatch(s, false, sBox, 1, 1600, 900, 1800, 1000, [200, 100]) } as Clip, 1, 1800, 1000) }, { left: sBox.left + 200, top: sBox.top + 100, width: sBox.width, height: sBox.height });
  // A text: letters keep their pixel height, a text box its pixel width, the place follows the anchor.
  const t = { ...pic({ size: 0.1, x: 0.25, y: 0.5 }), wrap: 0.5 } as Clip;
  const tBox = { left: 200, top: 400, width: 800, height: 100 };
  const tp = canvasPatch(t, true, tBox, 1, 1600, 900, 1200, 1800, [-200, 0]) as Record<string, number>;
  near(tp, { size: 0.05, wrap: (0.5 * 1600) / 1200 });
  near({ left: (1200 - 800) * tp.x, top: (1800 - 100) * tp.y }, { left: 200 - 200, top: 400 });
});

test("cropping the photo that is the picture shrinks the picture to it, and a wider crop brings it back", () => {
  const [W, H] = [1600, 900];
  const photo = pic();
  const crop = { left: 0.25, right: 0.35, top: 0.1, bottom: 0 };
  const cut = { ...photo, ...cropInPlace(photo, 16 / 9, W, H, crop) } as Clip;
  const to = croppedPicture(layerBox(photo, 16 / 9, W, H), layerBox(cut, 16 / 9, W, H), W, H)!;
  expect(to).toEqual({ left: 400, top: 90, width: 640, height: 810 });
  const placed = { ...cut, ...canvasPatch(cut, false, layerBox(cut, 16 / 9, W, H), 16 / 9, W, H, to.width, to.height, [-to.left, -to.top]) } as Clip;
  near({ ...layerBox(placed, 16 / 9, to.width, to.height) }, { left: 0, top: 0, width: 640, height: 810 });
  const whole = { ...placed, ...cropInPlace(placed, 16 / 9, 640, 810, NO_CROP) } as Clip;
  expect(croppedPicture(layerBox(placed, 16 / 9, 640, 810), layerBox(whole, 16 / 9, 640, 810), 640, 810)).toEqual({ left: -400, top: -90, width: W, height: H });
  // A smaller photo on the picture: the picture stays.
  const small = pic({ size: 0.5 });
  expect(croppedPicture(layerBox(small, 16 / 9, W, H), layerBox(small, 16 / 9, W, H), W, H)).toBeNull();
});

test("a layer as big as the picture moves, and so does one nearly as big or hanging far out", () => {
  // As big as it, a hair smaller, half as big, bigger; from the middle and from a corner; turned a quarter.
  for (const c of [pic(), pic({ size: 0.999 }), pic({ size: 0.5, x: 0, y: 1 }), pic({ size: 2.5 }), pic({ x: 0.2 }), pic({ rotate: 90 })])
    for (const [dx, dy] of [[70, -40], [-900, 1300], [0.5, 0]]) {
      const from = layerBox(c, 1, 1080, 1080);
      const moved = { ...c, ...movedBy(c, from, dx, dy, 1080, 1080) } as Clip;
      near({ ...layerBox(moved, 1, 1080, 1080) }, { left: from.left + dx, top: from.top + dy, width: from.width, height: from.height });
      // The share stays one of the free space: Size (which keeps it) can't throw the layer far away.
      expect(moved.x).toBeGreaterThanOrEqual(0);
      expect(moved.x).toBeLessThanOrEqual(1);
      // And back: nothing left over.
      const back = { ...moved, ...movedBy(moved, from, -dx, -dy, 1080, 1080) } as Clip;
      near({ ...layerBox(back, 1, 1080, 1080) }, { left: from.left, top: from.top });
    }
  const s = { ...pic({ size: 1, aspect: 1 }), shape: "rect" } as Clip;
  near({ ...shapeBox({ ...s, ...movedBy(s, { width: 1000, height: 1000 }, 30, 60, 1000, 1000) }, 1000, 1000) }, { left: 30, top: 60 });
});

test("a place set by its share alone (Align, Center in frame) is exactly there", () => {
  const clip = { ...pic({ pastX: 0.2, pastY: -0.3 }), id: "a", trackId: "t", start: 0, in: 0, out: 5, speed: 1 } as Clip;
  const p = { image: { width: 100, height: 100 }, tracks: [{ id: "t", name: "T" }], media: [], clips: [clip] } as unknown as Parameters<typeof applyEdit>[0];
  const after = applyEdit(p, { type: "updateClip", clipId: "a", patch: { x: 0 } }).clips[0];
  expect([after.x, after.pastX, after.pastY]).toEqual([0, undefined, -0.3]);
  expect(applyEdit(p, { type: "updateClip", clipId: "a", patch: { size: 0.5 } }).clips[0].pastX).toBe(0.2);
});
