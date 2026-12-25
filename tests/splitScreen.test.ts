import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { cellCrop, layoutsFor } from "../src/lib/collage";
import { layerBox } from "../src/project/layerBox";
import { SPLIT_LAYOUTS, addToBox, laySplit, showingAt, splitAt, overEdges, splitBoxes, swapBoxes, takeOut, usedBoxes, withLayout } from "../src/lib/splitScreen";
import { clipEnd, type Clip, type MediaItem, type Project } from "../src/project/model";

const video = (id: string, duration: number) => ({ id, name: id, hasVideo: true, hasAudio: true, source: { url: `C:/made-up/${id}.mp4`, duration, local: true } }) as unknown as MediaItem;
const picture = { id: "photo", name: "photo", hasVideo: true, hasAudio: false, source: { url: "C:/made-up/photo.png", duration: 0, image: true, local: true } } as unknown as MediaItem;
/** Files' own shapes: a wide one, a phone one and a square one. */
const SHAPES = { wide: 16 / 9, tall: 9 / 16, photo: 1 };
const [W, H] = [1920, 1080];

/** "wide" (10 s) then another clip of it on the main, magnetic row. */
const base = (): Project => {
  const empty = { tracks: [{ id: "main", name: "Track 1", magnetic: true }], media: [video("wide", 10), video("tall", 30), picture], clips: [] } as unknown as Project;
  const one = applyEdit(empty, { type: "addClip", clipId: "a", mediaId: "wide" });
  return applyEdit(one, { type: "addClip", clipId: "after", mediaId: "wide" });
};
const lay = (p: Project, id = "s") => laySplit(p, id, W, H, SHAPES);
const clipOf = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;
/** A clip's box on the frame, as the preview and the export draw it. */
const boxOf = (p: Project, id: string) => layerBox(clipOf(p, id), SHAPES[clipOf(p, id).mediaId as keyof typeof SHAPES], W, H);
/** The width / height of what the crop leaves of the file, turned as the clip is. */
const kept = (c: Clip) => {
  const shape = (SHAPES[c.mediaId as keyof typeof SHAPES] * (1 - c.crop.left - c.crop.right)) / (1 - c.crop.top - c.crop.bottom);
  return c.rotate === 90 || c.rotate === 270 ? 1 / shape : shape;
};

test("every layout covers the frame: no gap between the boxes, and none past its edges", () => {
  for (const { id, count } of SPLIT_LAYOUTS)
    for (const [w, h] of [[1920, 1080], [1080, 1920], [1080, 1080]]) {
      const boxes = splitBoxes(id, w, h, 0);
      expect(boxes.length).toBe(count);
      for (const b of boxes) {
        expect(Math.min(b.left, b.top)).toBeGreaterThanOrEqual(0);
        expect(Math.max(b.left + b.width - w, b.top + b.height - h)).toBeLessThan(1e-6);
      }
      for (let x = 0.5; x < 60; x++)
        for (let y = 0.5; y < 60; y++) {
          const [px, py] = [(x * w) / 60, (y * h) / 60];
          expect(boxes.some((b) => px >= b.left && px <= b.left + b.width && py >= b.top && py <= b.top + b.height)).toBe(true);
        }
    }
});

test("a layout puts the video under the playhead in its first box; a second one joins beside it, on its own track", () => {
  const start = base();
  const split = lay(withLayout(start, 3, "r2", "s"));
  expect(boxOf(split, "a").left).toBeCloseTo(0);
  expect(boxOf(split, "a").width).toBeCloseTo(W / 2 + 0.002 * W);
  expect(boxOf(split, "a").height).toBeCloseTo(H);
  // The next clip on the row isn't in it.
  expect(clipOf(split, "after")).toEqual(clipOf(start, "after"));

  const both = lay(addToBox(split, 3, 1, "tall", "b"));
  const b = clipOf(both, "b");
  expect(b.trackId).not.toBe("main");
  // As long as the split screen, though its file is longer; the row under it hasn't moved.
  expect([b.start, clipEnd(b)]).toEqual([0, 10]);
  expect(clipOf(both, "after").start).toBe(10);
  expect(boxOf(both, "b").left + boxOf(both, "b").width).toBeCloseTo(W);
  // Neither picture is stretched: what the crop keeps has its box's shape.
  for (const id of ["a", "b"]) expect(kept(clipOf(both, id))).toBeCloseTo(boxOf(both, id).width / boxOf(both, id).height, 3);
  expect(splitAt(both, 3)?.clips.map((c) => c.id)).toEqual(["a", "b"]);
  expect(splitAt(both, 12)).toBeUndefined();
});

test("a photo added to a box lasts as long as the split screen", () => {
  const p = addToBox(withLayout(base(), 3, "r2", "s"), 3, 1, "photo", "still");
  expect(clipEnd(clipOf(p, "still"))).toBe(10);
});

test("a turned video still fills its box unstretched", () => {
  const turned = applyEdit(base(), { type: "updateClip", clipId: "a", patch: { rotate: 90 } });
  const p = lay(withLayout(turned, 3, "r2", "s"));
  expect(boxOf(p, "a").width).toBeCloseTo(W / 2 + 0.002 * W);
  expect(kept(clipOf(p, "a"))).toBeCloseTo(boxOf(p, "a").width / boxOf(p, "a").height, 3);
});

test("swapping, fewer boxes, cutting and taking out", () => {
  const both = lay(addToBox(withLayout(base(), 3, "r3", "s"), 3, 2, "tall", "b"));
  expect(usedBoxes(both, "s")).toEqual([0, 2]);
  const swapped = lay(swapBoxes(both, "s", 0, 2));
  expect(boxOf(swapped, "b").left).toBeCloseTo(0);
  // Three boxes down to two: the video in the third moves up into the second.
  const two = lay(withLayout(both, 3, "r2", "s"));
  expect(clipOf(two, "b").cell?.box).toBe(1);
  // Both halves of a cut clip stay in the box and move together.
  const cut = applyEdit(two, { type: "splitClip", clipId: "a", newClipId: "a2", at: 5 });
  const after = lay(swapBoxes(cut, "s", 0, 1));
  expect(boxOf(after, "a").left).toBeCloseTo(boxOf(after, "a2").left);
  expect(boxOf(after, "a").left).toBeGreaterThan(W / 3);
  // Taken out: the whole frame again, uncropped.
  const out = clipOf(takeOut(two, (c) => c.id === "a"), "a");
  expect([out.cell, out.aspect, out.size, out.crop.left]).toEqual([undefined, undefined, 1, 0]);
});

test("zoom keeps the shape and the place in the box; keyframes for the place go, the others stay", () => {
  const near = cellCrop(16 / 9, 1, { left: 0, right: 0.4, top: 0, bottom: 0 }, 2);
  expect(near.left).toBe(0);
  expect(((16 / 9) * (1 - near.left - near.right)) / (1 - near.top - near.bottom)).toBeCloseTo(1, 5);
  expect(1 - near.top - near.bottom).toBeCloseTo(0.5);
  const keyed = applyEdit(base(), { type: "updateClip", clipId: "a", patch: { keys: { x: [{ t: 0, v: 0 }], volume: [{ t: 0, v: 1 }] } } });
  expect(Object.keys(clipOf(lay(withLayout(keyed, 3, "r2", "s")), "a").keys ?? {})).toEqual(["volume"]);
});

test("a hidden track's video isn't put in a box, and extra videos on top stay as they are", () => {
  let p = base();
  for (const id of ["b", "c"]) p = applyEdit(p, { type: "addClip", clipId: id, mediaId: "tall", at: 0, above: true });
  expect(showingAt(p, 3).map((c) => c.id)).toEqual(["a", "b", "c"]);
  expect(clipOf(withLayout(p, 3, layoutsFor(2)[0].id, "s"), "c").cell).toBeUndefined();
  const hidden = { ...p, tracks: p.tracks.map((t) => (t.id === clipOf(p, "b").trackId ? { ...t, hidden: true } : t)) };
  expect(showingAt(hidden, 3).map((c) => c.id)).toEqual(["a", "c"]);
});

test("a video whose shape isn't known yet is placed as 16:9 for now, and done again once it is", () => {
  const p = addToBox(withLayout(base(), 3, "r2", "s"), 3, 1, "tall", "b");
  const first = laySplit(p, "s", W, H, { wide: SHAPES.wide }, true);
  expect(boxOf(first, "b").height).toBeCloseTo(H);
  expect([clipOf(first, "a").cell?.fits, clipOf(first, "b").cell?.fits]).toEqual(["1778 wide 0", undefined]);
  // Not guessing, an unknown one is left alone: the same clip, so nothing goes round in circles.
  expect(clipOf(laySplit(first, "s", W, H, {}), "b")).toBe(clipOf(first, "b"));
  expect(kept(clipOf(lay(first), "b"))).toBeCloseTo(boxOf(lay(first), "b").width / H, 3);
});

test("every box of every layout is one the export takes, whatever the frame, the video and the zoom", () => {
  for (const { id, count } of SPLIT_LAYOUTS)
    for (const [w, h] of [[1920, 1080], [1280, 720], [1080, 1920], [1080, 1080], [1440, 1080]])
      for (const shape of [16 / 9, 9 / 16, 1, 2.39])
        for (const [gap, zoom] of [[0, 1], [0.03, 3]])
          for (let box = 0; box < count; box++) {
            const one = applyEdit(withLayout(base(), 3, id, "s"), { type: "updateClip", clipId: "a", patch: { cell: { id: "s", layout: id, box, gap, zoom } } });
            const c = clipOf(laySplit(one, "s", w, h, { wide: shape }), "a");
            // project.rs `render` refuses anything outside these.
            expect(c.size).toBeGreaterThanOrEqual(0.01);
            expect(c.size).toBeLessThanOrEqual(1);
            expect(Math.max(c.crop.left + c.crop.right, c.crop.top + c.crop.bottom)).toBeLessThanOrEqual(0.95);
            expect((shape * (1 - c.crop.left - c.crop.right)) / (1 - c.crop.top - c.crop.bottom) / (1 / c.aspect!)).toBeCloseTo(1, 2);
          }
});

test("the preview's boxes reach half a pixel past each side, on top of an animation's scale", () => {
  expect(overEdges(100, 200)).toBe("1.01 1.005");
  expect(overEdges(100, 200, 2)).toBe("2.02 2.01");
});
