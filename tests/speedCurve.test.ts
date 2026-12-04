import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { clipEnd, clipLength, clipPeaks, emptyProject, mediaFromSource, mediaTimeAt, speedAt, timelineTimeAt, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

const source: MediaSource = { url: "C:\\walk.mp4", title: "walk", uploader: "", duration: 10, local: true, previewUrl: "", streams: [{ id: "v", kind: "video", label: "", detail: "", sizeMb: 1 }] };

function project(curve?: [number, number][]): Project {
  const media = mediaFromSource(source);
  let p = applyEdit(emptyProject(), { type: "importMedia", item: media });
  // A magnetic track: the clips after one that gets longer or shorter move with its end.
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, magnetic: true })) };
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  // 3 s of the file (2–5 s), then the curve.
  p = applyEdit(p, { type: "trimClip", clipId: "a", edge: "end", time: 3 });
  p = applyEdit(p, { type: "trimClip", clipId: "a", edge: "start", time: 0 });
  p = { ...p, clips: p.clips.map((c) => (c.id === "a" ? { ...c, in: 2, out: 5 } : c)) };
  return curve ? applyEdit(p, { type: "updateClip", clipId: "a", patch: { curve } }) : p;
}
const clipOf = (p: Project, id = "a") => p.clips.find((c) => c.id === id)!;

test("a speed curve sets how long a clip lasts and where in its file it is", () => {
  const p = project([[0, 1], [0.5, 1], [1, 2]]);
  const a = clipOf(p);
  // 1.5 s at 1x, then 1x rising to 2x over 1.5 s of the file: 1.5 ln 2 (project.rs `curve_seconds`).
  expect(clipLength(a)).toBeCloseTo(1.5 * (1 + Math.log(2)), 9);
  expect(speedAt(a, 0.5)).toBe(1);
  expect(speedAt(a, clipEnd(a) - 1e-6)).toBeCloseTo(2, 4);
  for (const t of [0, 0.7, 1.5, 2.2, clipLength(a)]) expect(timelineTimeAt(a, mediaTimeAt(a, t))).toBeCloseTo(t, 9);
  // Its wave is drawn where it plays: a loud second of the file (3–4 s) sits after 1 s and the first 1.5 s at 1x.
  const loudAt = (from: number, to: number) => Array.from({ length: 100 }, (_, i) => (i / 10 >= from && i / 10 < to ? 90 : 5));
  const media = { ...p.media[0], source: { ...p.media[0].source, peaks: loudAt(3, 4), peaksRate: 10 } };
  const wave = clipPeaks(a, media, 50);
  const bar = (t: number) => wave[Math.floor((t / clipLength(a)) * 50)];
  expect([bar(0.5), bar(1.2), bar(1.8), bar(2.4)]).toEqual([5, 90, 90, 5]);
  // The next clip on the magnetic track moved up to the new end.
  expect(clipOf(p, "b").start).toBeCloseTo(clipEnd(a), 3);
});

test("cut pieces of a curved clip keep their own stretch of the curve, and the length", () => {
  const p = project([[0, 3], [0.42, 0.2], [0.58, 0.2], [1, 3]]);
  const whole = clipLength(clipOf(p));
  const cut = applyEdit(p, { type: "splitClip", clipId: "a", newClipId: "a2", at: 1 });
  const [first, second] = [clipOf(cut), clipOf(cut, "a2")];
  expect(first.curve?.[0]).toEqual([0, 3]);
  expect(clipLength(first)).toBeCloseTo(1, 3);
  expect(clipLength(first) + clipLength(second)).toBeCloseTo(whole, 3);
  // A steady speed again takes the curve away.
  expect(clipOf(applyEdit(p, { type: "setSpeed", clipId: "a", speed: 2 })).curve).toBeUndefined();
});

test("a curve is tidied: from 0 to 1, in order, 0.1–10x", () => {
  const p = project([[0.3, 50], [0.6, 0.01], [0.2, 1], [0.6, 2]]);
  expect(clipOf(p).curve).toEqual([[0, 1], [0.3, 10], [0.6, 0.1], [1, 2]]);
});
