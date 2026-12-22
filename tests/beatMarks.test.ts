import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { clipMarks, emptyProject, mediaFromSource, type Clip, type Project } from "../src/project/model";

function song(): Project {
  const item = mediaFromSource({ url: "C:\\made-up.mp3", title: "made-up", uploader: "", duration: 20, local: true, previewUrl: "", streams: [{ id: "a", kind: "audio", label: "", detail: "", sizeMb: 1 }] });
  const p = applyEdit(applyEdit(emptyProject(), { type: "importMedia", item }), { type: "addClip", clipId: "song", mediaId: item.id, at: 0 });
  return applyEdit(p, { type: "updateClip", clipId: "song", patch: { beats: [1, 2, 3, 4, 5, 6] } });
}
const clip = (p: Project, id = "song") => p.clips.find((c) => c.id === id) as Clip;

test("beats stay on the sound when the clip is moved, sped up, turned round or split", () => {
  let p = applyEdit(song(), { type: "moveClip", clipId: "song", start: 10, trackId: clip(song()).trackId });
  const at = clip(p).start;
  expect(clipMarks(clip(p))).toEqual([1, 2, 3, 4, 5, 6].map((t) => at + t));
  expect(clipMarks({ ...clip(p), speed: 2 })).toEqual([0.5, 1, 1.5, 2, 2.5, 3].map((t) => at + t));
  expect(clipMarks({ ...clip(p), reverse: true })).toEqual([14, 15, 16, 17, 18, 19].map((t) => at + t));
  p = applyEdit(p, { type: "splitClip", clipId: "song", newClipId: "rest", at: at + 3.5 });
  expect([clipMarks(clip(p)), clipMarks(clip(p, "rest"))]).toEqual([[1, 2, 3].map((t) => at + t), [4, 5, 6].map((t) => at + t)]);
});

test("a marker goes on the picked clip, or on the timeline off it, and the same spot takes it off", () => {
  let p = applyEdit(song(), { type: "toggleMark", at: 2.5, clipId: "song" });
  expect([clip(p).marks, p.marks]).toEqual([[2.5], undefined]);
  // Past the clip's end, or with nothing picked: on the timeline.
  p = applyEdit(applyEdit(p, { type: "toggleMark", at: 30, clipId: "song" }), { type: "toggleMark", at: 7 });
  expect(p.marks).toEqual([7, 30]);
  // On a beat: the beat goes, the rest stays.
  p = applyEdit(p, { type: "toggleMark", at: 3.005, clipId: "song" });
  expect([clip(p).beats, clip(p).marks]).toEqual([[1, 2, 4, 5, 6], [2.5]]);
  p = applyEdit(applyEdit(p, { type: "toggleMark", at: 7 }), { type: "clearMarks", clipId: "song" });
  expect([clip(p).beats, clip(p).marks, p.marks]).toEqual([undefined, undefined, [30]]);
  expect(applyEdit(p, { type: "clearMarks" }).marks).toBeUndefined();
});
