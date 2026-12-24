import { expect, test } from "bun:test";
import { apply, dabsAlong, floodMask, invert, multiply, photoToImage, roomFor, scaleOf, strokeSaves, tipStops, withRoom } from "../src/lib/paint";

const NO_CROP = { left: 0, top: 0, right: 0, bottom: 0 };
const layer = (patch: object = {}) => ({ size: 1, x: 0.5, y: 0.5, crop: NO_CROP, mirror: false, ...patch });
const near = ([x, y]: number[], [ex, ey]: number[]) => {
  expect(x).toBeCloseTo(ex, 6);
  expect(y).toBeCloseTo(ey, 6);
};
// A 200 × 100 photo filling a 400 × 200 picture.
const photo = { width: 200, height: 100 };
const [W, H] = [400, 200];

test("an untouched photo the picture's shape fills it", () => {
  const m = photoToImage(layer(), photo, W, H);
  near(apply(m, [0, 0]), [0, 0]);
  near(apply(m, [200, 100]), [400, 200]);
  expect(scaleOf(m)).toBeCloseTo(2, 6);
});

test("mirror, quarter turn and angle move the photo's corner where the preview draws it", () => {
  near(apply(photoToImage(layer({ mirror: true }), photo, W, H), [0, 0]), [400, 0]);
  // A square photo in a square picture: its top left goes to the top right when turned a quarter, either way.
  const sq = { width: 100, height: 100 };
  near(apply(photoToImage(layer({ rotate: 90 }), sq, 300, 300), [0, 0]), [300, 0]);
  near(apply(photoToImage(layer({ angle: 90 }), sq, 300, 300), [0, 0]), [300, 0]);
  near(apply(photoToImage(layer({ angle: 180 }), sq, 300, 300), [0, 0]), [300, 300]);
  // The Mirror effect flips the crop window too.
  near(apply(photoToImage(layer(), photo, W, H, true), [0, 0]), [400, 0]);
});

test("a crop keeps the window's part of the photo in the box", () => {
  // The right half of the photo, a 100 × 100 square, fits the 400 × 200 picture as 200 × 200 in the middle.
  const m = photoToImage(layer({ crop: { ...NO_CROP, left: 0.5 } }), photo, W, H);
  near(apply(m, [100, 0]), [100, 0]);
  near(apply(m, [200, 100]), [300, 200]);
});

test("straighten turns the photo about its middle and grows it to fill the box", () => {
  const sq = { width: 100, height: 100 };
  // Square, 45 degrees: grown by the diagonal, so a side's middle lands on the box's corner.
  const m = photoToImage(layer({ straighten: 45 }), sq, 300, 300);
  near(apply(m, [50, 50]), [150, 150]);
  near(apply(m, [50, 0]), [300, 0]);
  expect(scaleOf(m)).toBeCloseTo(3 * Math.SQRT2, 6);
  // Mirrored afterwards, as the preview draws it: the same side's middle on the other corner.
  near(apply(photoToImage(layer({ straighten: 45, mirror: true }), sq, 300, 300), [50, 0]), [0, 0]);
});

test("picture pixel → photo pixel undoes every step", () => {
  for (const rotate of [0, 90, 180, 270])
    for (const mirror of [false, true]) {
      const m = photoToImage(layer({ rotate, mirror, angle: 33, size: 0.6, x: 0.2, y: 0.9, crop: { left: 0.1, top: 0.2, right: 0, bottom: 0.15 } }), photo, W, H, true);
      const back = invert(m);
      for (const p of [[0, 0], [37, 81], [200, 100]]) near(apply(back, apply(m, p)), p);
      near(apply(multiply(m, back), [5, 7]), [5, 7]);
    }
});

test("dabs fall every spacing along the stroke, the rest carried to the next piece", () => {
  const a = dabsAlong([0, 0], [25, 0], 10, 0);
  expect(a.dabs).toEqual([[10, 0], [20, 0]]);
  expect(a.carry).toBeCloseTo(5, 9);
  const b = dabsAlong([25, 0], [35, 0], 10, a.carry);
  expect(b.dabs).toEqual([[30, 0]]);
  expect(b.carry).toBeCloseTo(5, 9);
  // A short move adds no dab and keeps counting.
  expect(dabsAlong([0, 0], [3, 0], 10, 2)).toEqual({ dabs: [], carry: 5 });
});

test("a tip fades from its hardness to nothing at its edge", () => {
  const stops = tipStops(0.8);
  expect(stops[0]).toEqual([0.8, 1]);
  expect(stops[stops.length - 1]).toEqual([1, 0]);
  expect(tipStops(1)[0][0]).toBeLessThan(1);
});

test("the paint bucket fills the joined area within the tolerance, or every match", () => {
  // 5 × 3: a white field split by a black wall at x = 2, one grey (near white) pixel at the right.
  const [w, h] = [5, 3];
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x: number, y: number, v: number) => data.set([v, v, v, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) set(2, y, 0);
  set(4, 1, 240);
  const filled = (m: Uint8Array) => Array.from(m).join("");
  expect(filled(floodMask(data, w, h, 0, 0, 0, true))).toBe("110001100011000");
  expect(filled(floodMask(data, w, h, 0, 0, 0, false))).toBe("110111101011011");
  expect(filled(floodMask(data, w, h, 0, 0, 20, false))).toBe("110111101111011");
  // Outside the layer: nothing.
  expect(floodMask(data, w, h, -1, 0, 0, true).some(Boolean)).toBe(false);
  // See-through pixels all match each other whatever colour they hold.
  const clear = new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 0]);
  expect(filled(floodMask(clear, 2, 1, 0, 0, 0, true))).toBe("11");
});

test("painting past a layer's edges makes it bigger with every pixel staying where it was", () => {
  expect(roomFor(layer(), photo, W, H)).toBeNull();
  // Moved, small, turned, mirrored, stretched, filling the picture.
  for (const patch of [{ pastX: 0.2, pastY: -0.1 }, { size: 0.3, x: 0.1 }, { size: 0.5, rotate: 90 }, { size: 0.6, angle: 25, x: 0 }, { size: 0.4, mirror: true, x: 0.9 }, { size: 0.5, aspect: 1.3 }, { size: 0.5, rotate: 270, aspect: 0.4, mirror: true }, { fill: true, pastX: -0.4 }]) {
    const clip = layer(patch);
    const room = roomFor(clip, photo, W, H)!;
    const was = photoToImage(clip, photo, W, H);
    // The whole picture is in it.
    for (const corner of [[0, 0], [W, 0], [0, H], [W, H]] as const) {
      const [x, y] = apply(invert(was), corner);
      expect(x >= room.x0 - 0.02 && x <= room.x1 + 0.02 && y >= room.y0 - 0.02 && y <= room.y1 + 0.02).toBe(true);
    }
    // All of that room, or only a piece on two sides.
    for (const r of [room, { ...room, x0: 0, y0: Math.min(0, room.y0 + 5), x1: photo.width + 7 }]) {
      const now = photoToImage({ ...clip, ...withRoom(clip, r, W, H) }, { width: r.x1 - r.x0, height: r.y1 - r.y0 }, W, H);
      for (const p of [[0, 0], [200, 100], [37, 81]] as const) near(apply(now, [p[0] - r.x0, p[1] - r.y0]), apply(was, p));
    }
  }
  // A photo far finer than the picture keeps its edges: its canvas would be huge.
  expect(roomFor(layer({ size: 0.1 }), { width: 6000, height: 3000 }, W, H)).toBeNull();
});

test("strokes save in the order painted, and an undo waits for them but never hangs", async () => {
  const saves = strokeSaves(50);
  const log: string[] = [];
  // Nothing being saved: at once.
  saves.step(() => log.push("undo"));
  expect(log).toEqual(["undo"]);
  await saves.landed();
  const slow = (name: string, ms: number) => () => new Promise<void>((done) => setTimeout(() => (log.push(name), done()), ms));
  void saves.add(slow("first", 20));
  void saves.add(slow("second", 1));
  saves.step(() => log.push("undo"));
  expect([saves.busy(), saves.stepping()]).toEqual([true, true]);
  await saves.done();
  expect(log).toEqual(["undo", "first", "second", "undo"]);
  await Promise.resolve();
  expect([saves.busy(), saves.stepping()]).toEqual([false, false]);
  // One fails, one never ends: the undo still comes.
  void saves.add(() => Promise.reject(new Error("disk full")));
  void saves.add(() => new Promise(() => {}));
  saves.step(() => log.push("after"));
  await saves.done();
  expect(log[4]).toBe("after");
});
