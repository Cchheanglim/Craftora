import { expect, test } from "bun:test";
import { newImageProject, type Clip, type Project, type Track } from "../src/project/model";
import { applyEdit } from "../src/project/actions";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { matchLook, mergePlan } = await import("../src/lib/merge");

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
  expect(mergePlan(p, ["b", "d"])!.blend).toBe("multiply");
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
