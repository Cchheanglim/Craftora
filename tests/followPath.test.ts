import { expect, test } from "bun:test";
import { Follower, type Grey } from "../src/project/follow";
import { drawnOn, inBox, inPicture, stayBy, withCover, type Spotted } from "../src/project/followPath";
import { PIXEL_SHARE, effectStrength } from "../src/project/effects";
import { keyedClip } from "../src/project/keyframes";
import { NO_CROP, clipLength, type Clip, type Project } from "../src/project/model";

const clip = (more: Partial<Clip>) => ({ id: "v", trackId: "t", mediaId: "m", start: 2, in: 1, out: 5, speed: 1, volume: 1, x: 0.5, y: 0.5, size: 1, crop: NO_CROP, mirror: false, fadeIn: 0, fadeOut: 0, ...more }) as Clip;
const W = 1920;
const H = 1080;

/** A bumpy picture with a chequered card on it at (x, y), `s` pixels wide. */
function scene(x: number, y: number, s: number, hidden = false): Grey {
  const [width, height] = [240, 136];
  const data = new Uint8Array(width * height);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const [u, v] = [(i - x) / s + 0.5, (j - y) / s + 0.5];
      const on = !hidden && u > 0 && v > 0 && u < 1 && v < 1;
      data[j * width + i] = on ? 128 + 60 * Math.sin(u * 14 + 3 * v * v) + 55 * Math.cos(v * 11 - 4 * u) : 120 + 25 * Math.sin(i / 9) * Math.cos(j / 7) + 15 * Math.sin((i + 2 * j) / 13);
    }
  return { width, height, data };
}

test("a thing that moves and grows is followed, noticed when it's gone and found again", () => {
  const at = (i: number) => [60 + i * 2, 60 + 14 * Math.sin(i / 8), 40 * (1 + i / 120)] as const;
  const follower = new Follower(scene(...at(0)), { x: 60, y: 60, w: 40, h: 40 });
  for (let i = 1; i <= 50; i++) {
    const [x, y, s] = at(i);
    const box = follower.next(scene(x, y, s, i > 30 && i < 38));
    if (i > 30 && i < 38) expect(box).toBeNull();
    else {
      expect(Math.hypot(box!.x - x, box!.y - y)).toBeLessThan(1);
      expect(Math.abs(box!.w / s - 1)).toBeLessThan(0.06);
    }
  }
});

test("back between two that look alike, it doesn't guess which", () => {
  const pair = (hidden: boolean) => {
    const [a, b] = [scene(100, 60, 40, hidden), scene(145, 60, 40, hidden)];
    return { ...a, data: Uint8Array.from(a.data, (v, i) => (i % a.width < 122 ? v : b.data[i])) };
  };
  const follower = new Follower(scene(120, 60, 40), { x: 120, y: 60, w: 40, h: 40 });
  expect(follower.next(scene(120, 60, 40))).not.toBeNull();
  for (let i = 0; i < 40; i++) expect(follower.next(pair(true))).toBeNull();
  expect(follower.next(pair(false))).toBeNull();
  expect(follower.next(scene(125, 60, 40))!.x).toBeCloseTo(125, 0);
});

test("a point of the file goes to the clip's box and back, however it's mirrored, cropped and turned", () => {
  for (const rotate of [undefined, 90, 180, 270] as const)
    for (const mirror of [false, true])
      for (const effect of [undefined, "mirror"] as const) {
        const c = clip({ rotate, mirror, effect, crop: { left: 0.1, top: 0.2, right: 0.3, bottom: 0.05 } });
        const [x, y] = inPicture(c, ...inBox(c, 0.4, 0.6));
        expect([x, y].map((v) => v.toFixed(6))).toEqual(["0.400000", "0.600000"]);
      }
  // Turned a quarter clockwise, the picture's top left corner is at the top right.
  expect(inBox(clip({ rotate: 90 }), 0, 0)).toEqual([1, 0]);
  expect(inBox(clip({ mirror: true }), 0.2, 0.3)[0]).toBeCloseTo(0.8);
});

const seen: Spotted[] = Array.from({ length: 121 }, (_, i) => ({ t: 1 + i / 30, box: i > 50 && i < 60 ? null : { x: 0.3 + 0.3 * Math.sin(i / 25), y: 0.5 + i / 800, w: 0.1, h: 0.2 } }));
const where = (u: number) => ({ x: 0.3 + 0.3 * Math.sin((u * 30) / 25), y: 0.5 + (u * 30) / 800 });

test("a cover is a silent copy above the clip whose mask stays on the thing, hidden stretches bridged", () => {
  const p = { tracks: [{ id: "top", name: "Track 2" }, { id: "t", name: "Track 1" }], clips: [clip({ transition: { kind: "fade", length: 1 } as unknown as Clip["transition"] })], media: [] } as unknown as Project;
  const q = withCover(p, "v", seen, 16 / 9, "pixelate", { clip: "c", track: "n" })!;
  expect(q.tracks.map((t) => t.id)).toEqual(["top", "n", "t"]);
  const cover = q.clips.find((c) => c.id === "c")!;
  expect([cover.volume, cover.effect, cover.maskShape, cover.transition, cover.start, clipLength(cover)]).toEqual([0, "pixelate", "circle", undefined, 2, 4]);
  for (let u = 0; u <= 4; u += 0.1) {
    const now = keyedClip(cover, u);
    expect(Math.abs(now.maskX! - where(u).x)).toBeLessThan(0.006);
    expect(Math.abs(now.maskY! - where(u).y)).toBeLessThan(0.006);
  }
  expect(effectStrength(cover) * PIXEL_SHARE * 2 * W).toBeCloseTo(0.16 * 0.1 * W, -1);
  // Shares of the shorter side: 0.1 of 16:9's width, with room round it.
  expect(cover.maskW!).toBeCloseTo(0.1 * (16 / 9) * 1.35, 2);
  expect(cover.keys!.maskX!.length).toBeLessThan(40);
  // Another clip's goes beside it; one more on the same clip gets its own track.
  const two = withCover({ ...q, clips: [...q.clips, clip({ id: "w", start: 6 })] }, "w", seen, 16 / 9, "blur", { clip: "d", track: "m" })!;
  expect([two.tracks.length, two.clips.at(-1)!.trackId]).toEqual([3, "n"]);
  expect(withCover(q, "v", seen, 16 / 9, "blur", { clip: "d", track: "m" })!.tracks.map((t) => t.id)).toEqual(["top", "n", "m", "t"]);
  expect(withCover(p, "v", [{ t: 2, box: null }], 16 / 9, "blur", { clip: "c", track: "n" })).toBeNull();
});

test("a text stays as far from the thing as it was put, on a clip that's smaller, turned and slowed down", () => {
  const source = clip({ size: 0.5, x: 0.2, y: 0.4, angle: 30, speed: 0.5 });
  const text = clip({ id: "x", mediaId: undefined, text: "Hi", start: 4, in: 0, out: 3, size: 0.06, x: 0.4, y: 0.3 });
  const size = { width: 200, height: 80 };
  const patch = stayBy(text, source, seen, 16 / 9, W, H, 5, size, false)!;
  const moved = { ...text, ...patch };
  const middle = (at: number) => { const c = keyedClip(moved, at - 4); return [(W - 200) * c.x + 100, (H - 80) * c.y + 40]; };
  // The thing on the frame: the source is 960 × 540 in it, turned by 30 degrees, playing at half speed from 1 s on.
  const thing = (at: number) => {
    const { x, y } = where((at - 2) * 0.5);
    const [dx, dy] = [(x - 0.5) * 960, (y - 0.5) * 540];
    const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    return [(W - 960) * 0.2 + 480 + dx * c - dy * s, (H - 540) * 0.4 + 270 + dx * s + dy * c];
  };
  expect(middle(5)[0]).toBeCloseTo((W - 200) * 0.4 + 100, -1);
  for (const at of [4, 4.5, 5.5, 6, 6.9]) for (const i of [0, 1]) expect(Math.abs(middle(at)[i] - middle(5)[i] - (thing(at)[i] - thing(5)[i]))).toBeLessThan(5);
  expect(patch.size).toBeUndefined();
  expect(stayBy(text, source, seen, 16 / 9, W, H, 5, size, true)!.keys!.size).toBeDefined();
});

test("a box drawn on the frame is a box of the file's picture", () => {
  const box = drawnOn(clip({ size: 0.5, x: 0, y: 0 }), 16 / 9, W, H, 0, { x: 480, y: 270, w: 96, h: 54 })!;
  expect([box.x, box.y, box.w, box.h].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.5, 0.5, 0.1, 0.1]);
  expect(drawnOn(clip({ size: 0.5, x: 0, y: 0 }), 16 / 9, W, H, 0, { x: 1500, y: 270, w: 96, h: 54 })).toBeNull();
});
