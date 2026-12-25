import { expect, test } from "bun:test";
import { newImageProject, type Clip, type Project, type Track } from "../src/project/model";
import { applyEdit } from "../src/project/actions";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { coverLook, matchLook, mergePlan } = await import("../src/lib/merge");

/** Layers "a", "b", "c"… from the bottom up, changed by `patches`. */
function picture(patches: (Partial<Clip> & { track?: Partial<Track> })[]): Project {
  let p = newImageProject(400, 300);
  patches.forEach((patch, i) => {
    const clipId = "abcdef"[i];
    p = applyEdit(p, { type: "addText", clipId, at: 0, text: clipId });
    const { track, ...rest } = patch;
    const trackId = p.clips.find((c) => c.id === clipId)!.trackId;
    p = { ...p, clips: p.clips.map((c) => (c.id === clipId ? { ...c, ...rest } : c)), tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, ...track } : t)) };
  });
  return p;
}
const ids = (p: Project, picked: string[]) => mergePlan(p, picked)?.layers.map((l) => l.clip.id).join("");

test("any number of picked layers merge, and only those", () => {
  const p = picture([{}, { blend: "multiply" }, {}, {}]);
  expect(ids(p, ["a", "b", "d"])).toBe("dba");
});

test("layers of one blend mode stay in it; mixed ones become a Normal layer, which can show any colour", () => {
  const p = picture([{}, { blend: "multiply" }, { blend: "multiply" }, {}]);
  expect(mergePlan(p, ["b", "c"])!.blend).toBe("multiply");
  expect(mergePlan(p, ["b", "d"])!.blend).toBeUndefined();
  expect(mergePlan(p, ["a", "b"])!.blend).toBeUndefined();
});

test("hidden layers don't merge", () => {
  const p = picture([{ track: { hidden: true } }, {}, {}]);
  expect(mergePlan(p, ["a", "b"])).toBeNull();
  expect(ids(p, ["a", "b", "c"])).toBe("cb");
});

test("an adjustment layer doesn't take what's merged into it", () => {
  const p = picture([{}, { adjustment: { kind: "invert" } } as Partial<Clip>, {}]);
  expect(mergePlan(p, ["b", "c"])).toBeNull();
  expect(ids(p, ["a", "b"])).toBe("ba");
});

test("clipped layers stay in their base's shape", () => {
  // Into their base: it keeps its shape, so another one clipped above it stays.
  const p = picture([{}, { clipped: true }, { clipped: true }, {}]);
  expect(ids(p, ["a", "b"])).toBe("ba");
  expect(mergePlan(p, ["a", "b"])!.holds).toBe(true);
  // A half see-through base gets more solid with one in it: the others would show more than before, so they go along.
  expect(ids(picture([{ opacity: 0.5 }, { clipped: true }, { clipped: true }, {}]), ["a", "b"])).toBe("cba");
  // Two clipped to the same base: still clipped to it afterwards.
  expect(mergePlan(p, ["b", "c"])!.base?.id).toBe("a");
  // A base that goes takes the ones clipped to it along.
  const q = picture([{}, {}, { clipped: true }]);
  expect(ids(q, ["a", "b"])).toBe("cba");
  expect(mergePlan(q, ["a", "b"])!.base).toBeUndefined();
});

const multiply = Uint8Array.from({ length: 65536 }, (_, i) => Math.round(((i >> 8) * (i & 255)) / 255));

test("a layer merged into a Multiply one gets the colours that keep the look", () => {
  const own = new Uint8ClampedArray([10, 10, 10, 255]);
  const at = { cover: own.slice(), below: new Uint8ClampedArray([200, 100, 50, 255]), shown: new Uint8ClampedArray([8, 4, 2, 255]), want: new Uint8ClampedArray([100, 100, 25, 255]) };
  expect(matchLook(own, at, multiply)).toBe(true);
  for (let k = 0; k < 3; k++) expect(Math.abs(multiply[(at.below[k] << 8) | own[k]] - at.want[k])).toBeLessThan(2);
});

test("a colour the mode can't make becomes the nearest it can; one that's right stays", () => {
  const own = new Uint8ClampedArray([10, 10, 10, 255, 7, 8, 9, 255]);
  const below = new Uint8ClampedArray([100, 100, 100, 255, 100, 100, 100, 255]);
  const same = [3, 3, 4, 255];
  matchLook(own, { cover: own.slice(), below, shown: new Uint8ClampedArray([4, 4, 4, 255, ...same]), want: new Uint8ClampedArray([240, 240, 240, 255, ...same]) }, multiply);
  expect([0, 1, 2].map((k) => multiply[(100 << 8) | own[k]])).toEqual([100, 100, 100]);
  expect([...own.slice(4)]).toEqual([7, 8, 9, 255]);
});

/** `own` laid over `below` as a Normal layer. */
const over = (own: Uint8ClampedArray, below: number[]) => [0, 1, 2].map((k) => (own[k] * own[3] + (below[k] * (255 - own[3]) * below[3]) / 255) / 255);

test("a merged Normal layer is only as solid as its look needs", () => {
  const below = [200, 100, 50, 255];
  // A grey shade (Multiply, nothing plain there): black, half see-through, whatever is below it.
  const shade = new Uint8ClampedArray([0, 0, 0, 0]);
  coverLook(shade, { below: new Uint8ClampedArray(below), want: new Uint8ClampedArray([100, 50, 25, 255]) });
  expect(Math.abs(shade[3] - 128)).toBeLessThan(2);
  over(shade, below).forEach((v, k) => expect(Math.abs(v - below[k] / 2)).toBeLessThan(1.5));
  // Half plain already, then brightened: more solid, as half can't be that bright.
  const glow = new Uint8ClampedArray([255, 255, 255, 128]);
  coverLook(glow, { below: new Uint8ClampedArray([0, 0, 0, 255]), want: new Uint8ClampedArray([240, 200, 180, 255]) });
  over(glow, [0, 0, 0, 255]).forEach((v, k) => expect(Math.abs(v - [240, 200, 180][k])).toBeLessThan(1.5));
  // Right already: untouched.
  const same = new Uint8ClampedArray([10, 20, 30, 255]);
  expect(coverLook(same, { below: new Uint8ClampedArray(below), want: new Uint8ClampedArray([10, 20, 30, 255]) })).toBe(false);
});
