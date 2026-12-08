import { expect, test } from "bun:test";
import type { Clip } from "../src/project/model";
import { NO_CROP } from "../src/project/model";
import { arrangeMoves, cropInPlace, layerBox, placeAt } from "../src/project/layerBox";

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

test("a typed size past what the export takes is held at the largest it allows", () => {
  expect(placeAt(pic(), 1, 1080, 1080, { left: 0, top: 0, width: 3000, height: 0 }).size).toBe(1);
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
