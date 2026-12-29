import { expect, test } from "bun:test";
import { photoToImage, type Affine } from "../src/lib/paint";
import { NO_CROP, type Clip } from "../src/project/model";
import { newShapeClip, shapeSvg } from "../src/project/shapes";
import { turned } from "../src/project/layerBox";

const [W, H] = [1000, 800];
const natural = { width: 800, height: 600 };
const at = (m: Affine, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const photo = (own: Partial<Clip>): Clip => ({ ...newShapeClip("p", "rect"), shape: undefined, mediaId: "m", size: 0.6, aspect: undefined, x: 0.5, y: 0.5, crop: NO_CROP, ...own });
const crop = { left: 0.3, top: 0.1, right: 0.05, bottom: 0 };

test("a flip shows the mirror image of what was there: cropped, turned a quarter, straightened, mirrored already", () => {
  for (const rotate of [0, 90, 180, 270])
    for (const own of [{}, { crop }, { crop, mirror: true, straighten: 7 }])
      for (const how of ["mirror", "flipv"] as const) {
        const before = photo({ rotate, ...own });
        const [a, b] = [photoToImage(before, natural, W, H), photoToImage({ ...before, ...turned(before, how) }, natural, W, H)];
        for (const [x, y] of [[0, 0], [800, 0], [123, 456]]) {
          const [sx, sy] = at(a, x, y);
          const [tx, ty] = at(b, x, y);
          // The layer is in the picture's middle, so its mirror image is the picture's.
          expect(tx).toBeCloseTo(how === "mirror" ? W - sx : sx, 6);
          expect(ty).toBeCloseTo(how === "mirror" ? sy : H - sy, 6);
        }
      }
});

test("four quarter turns and two flips bring a layer back", () => {
  const start = photo({ crop, rotate: 90 });
  const twice = (how: "mirror" | "flipv") => ({ ...start, ...turned(start, how), ...turned({ ...start, ...turned(start, how) }, how) });
  expect([twice("mirror"), twice("flipv")]).toEqual([start, start]);
  let clip = start;
  for (let i = 0; i < 4; i++) clip = { ...clip, ...turned(clip, "turn") };
  expect(clip).toEqual(start);
});

test("a shape turns and flips from any angle, its angle kept within the slider's -180 to 180", () => {
  const arrow = { ...newShapeClip("s", "rect"), rotate: 120 };
  expect(turned(arrow, "turn").rotate).toBe(-150);
  expect(turned(arrow, "mirror")).toMatchObject({ rotate: -120, mirror: true });
  expect(turned(arrow, "flipv")).toMatchObject({ rotate: 60, mirror: true });
  expect(shapeSvg({ ...arrow, mirror: true }, W, H)).toContain("scale(-1 1)");
  expect(shapeSvg(arrow, W, H)).not.toContain("scale(-1 1)");
});
