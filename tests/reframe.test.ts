import { expect, test } from "bun:test";
import { keyValue } from "../src/project/keyframes";
import { followKeys, middleOf, middleOfFaces, reframed, type Sample } from "../src/project/reframe";
import type { Clip } from "../src/project/model";

const VIEW = 0.316; // A 16:9 video filling a 9:16 frame.
/** A person at `where(t)` in each of 4 pictures a second. */
const walk = (seconds: number, where: (t: number) => number | null): Sample[] => Array.from({ length: seconds * 4 }, (_, i) => ({ t: i / 4, who: where(i / 4), moved: null }));
/** Where in the frame (0-1) a point of the picture shows with the place at `x`. */
const inFrame = (at: number, x: number) => (at - x * (1 - VIEW)) / VIEW;

test("a person who hardly moves gets one place and no camera move", () => {
  const keys = followKeys(walk(8, (t) => 0.7 + 0.03 * Math.sin(t)), [], 8, VIEW);
  expect(keys.length).toBe(1);
  expect(inFrame(0.7, keys[0].v)).toBeCloseTo(0.5, 1);
  // Someone at the very edge: the picture never leaves the frame's side empty.
  expect(followKeys(walk(4, () => 0.02), [], 4, VIEW)[0].v).toBe(0);
});

test("a person walking across stays in the frame, smoothly, with few keys", () => {
  const person = (t: number) => (t < 2 ? 0.2 : t > 8 ? 0.8 : 0.2 + (0.6 * (t - 2)) / 6);
  // One picture in the middle where something else was taken for the person.
  const keys = followKeys(walk(10, (t) => (t === 5 ? 0.05 : person(t))), [], 10, VIEW);
  expect(keys.length).toBeLessThan(14);
  let before = keyValue(keys, 0, 0);
  for (let t = 0; t <= 10; t += 0.05) {
    const x = keyValue(keys, t, 0);
    expect(Math.abs(inFrame(person(t), x) - 0.5)).toBeLessThan(0.25);
    expect(Math.abs(x - before)).toBeLessThan(0.02);
    before = x;
  }
});

test("the frame jumps on a cut, never before or after it", () => {
  const keys = followKeys(walk(6, (t) => (t < 3.2 ? 0.2 : 0.8)), [3.2], 6, VIEW);
  expect(keys.map((k) => k.ease)).toEqual(["hold", "hold"]);
  for (const [t, at] of [[0, 0.2], [3.2 - 1 / 30, 0.2], [3.2, 0.8], [5.9, 0.8]]) expect(inFrame(at, keyValue(keys, t, 0))).toBeCloseTo(0.5, 1);
  // Two shots with the person in the same place: no key at all for the second.
  expect(followKeys(walk(6, () => 0.6), [3.2], 6, VIEW).length).toBe(1);
});

test("with nobody there it goes to what moves, and to the middle when nothing does", () => {
  const ball = walk(4, () => null).map((s) => ({ ...s, moved: 0.75 }));
  expect(inFrame(0.75, followKeys(ball, [], 4, VIEW)[0].v)).toBeCloseTo(0.5, 1);
  expect(followKeys(walk(4, () => null), [], 4, VIEW)[0].v).toBeCloseTo(0.5, 2);
  // The heaviest stretch, not the middle of two things far apart.
  const columns = Array.from({ length: 100 }, (_, i) => (i >= 10 && i < 20 ? 1 : i >= 80 && i < 95 ? 1 : 0));
  expect(middleOf(columns, VIEW)).toBeCloseTo(0.875, 2);
  expect(middleOf(new Array(100).fill(0), VIEW)).toBeNull();
});

test("two people who fit are both kept; otherwise the one followed so far", () => {
  expect(middleOfFaces([[0.4, 0.5], [0.52, 0.6]], null, VIEW)).toBeCloseTo(0.5, 5);
  expect(middleOfFaces([[0.7, 0.8], [0.1, 0.19]], 0.15, VIEW)).toBeCloseTo(0.145, 5);
  // Much smaller than the one in front: someone in the background.
  expect(middleOfFaces([[0.7, 0.8], [0.1, 0.13]], 0.12, VIEW)).toBeCloseTo(0.75, 5);
  expect(middleOfFaces([], 0.5, VIEW)).toBeNull();
});

test("a sped up or reversed clip is followed in its own time, and other keyframes stay", () => {
  const clip = { start: 5, in: 2, out: 8, speed: 2, volume: 1, x: 0.5, y: 0.5, size: 0.6, keys: { volume: [{ t: 0, v: 1 }], x: [{ t: 0, v: 0.1 }] } } as Clip;
  const seen = { axis: "x" as const, view: VIEW, cuts: [5], samples: walk(10, (t) => (t < 5 ? 0.2 : 0.8)) };
  const patch = reframed(clip, seen);
  expect([patch.fill, patch.size, patch.keys?.volume?.length]).toEqual([true, 1, 1]);
  // The cut at 5 s of the file is 1.5 s into a clip that starts at 2 s and plays twice as fast.
  expect(patch.keys!.x!.map((k) => k.t)).toEqual([0, 1.492]);
  // Backwards: the later shot first, and the picture right on the cut is that shot's.
  const back = reframed({ ...clip, reverse: true }, { ...seen, samples: seen.samples.filter((s) => s.t === 4.75 || s.t >= 5) }).keys!.x!;
  expect(back.map((k) => [k.t, k.v < 0.5])).toEqual([[0, false], [1.492, true]]);
  // One place all along: no keys, so it can be dragged as usual.
  expect(reframed({ ...clip, keys: undefined }, { ...seen, cuts: [], samples: walk(10, () => 0.5) })).toMatchObject({ x: 0.5, keys: undefined });
});
