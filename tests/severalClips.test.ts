import { expect, test } from "bun:test";
import { applyEdit, type EditAction } from "../src/project/actions";
import { clipEnd, emptyProject, mediaFromSource, withGroups, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

const source: MediaSource = {
  url: "C:\\sea.mp4",
  title: "sea",
  uploader: "",
  duration: 60,
  local: true,
  previewUrl: "",
  image: false,
  streams: [{ id: "local:video", kind: "video", label: "", detail: "", sizeMb: 1 }],
};
const media = mediaFromSource(source);
const edit = (p: Project, ...edits: EditAction[]) => edits.reduce(applyEdit, p);

/** Tracks "top" and "low"; clips as [id, track, start, length]. */
function made(clips: [string, string, number, number][], magnetic = false): Project {
  let p: Project = { ...emptyProject(), tracks: [{ id: "top", name: "Top" }, { id: "low", name: "Low" }] };
  p = edit(p, { type: "importMedia", item: media });
  for (const [clipId, trackId, at, length] of clips) {
    p = edit(p, { type: "addClip", clipId, mediaId: media.id, trackId, at }, { type: "trimClip", clipId, edge: "end", time: at + length });
  }
  return magnetic ? edit(p, { type: "setMagnetic", trackId: "low", magnetic: true }) : p;
}
/** "a@low 0-2" for each clip, in time order. */
const places = (p: Project) => [...p.clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)).map((c) => `${c.id}@${c.trackId} ${+c.start.toFixed(2)}-${+clipEnd(c).toFixed(2)}`);

test("several clips move together and keep their distance", () => {
  const p = made([["a", "low", 0, 2], ["b", "low", 3, 2], ["t", "top", 1, 1], ["z", "low", 20, 2]]);
  const move = (start: number): EditAction => ({ type: "moveClips", clipIds: ["a", "b", "t"], clipId: "b", start });
  expect(places(edit(p, move(8)))).toEqual(["a@low 5-7", "t@top 6-7", "b@low 8-10", "z@low 20-22"]);
  // Not before the start: the first of them stops at 0 and the others with it.
  expect(places(edit(p, move(0)))).toEqual(["a@low 0-2", "t@top 1-2", "b@low 3-5", "z@low 20-22"]);
});

test("a clip in the way: they wait for one that plays already, and go before one that starts under them", () => {
  const p = made([["a", "low", 0, 2], ["b", "low", 2, 2], ["t", "top", 0, 1], ["x", "low", 10, 5], ["y", "low", 15, 2]]);
  const move = (start: number): EditAction => ({ type: "moveClips", clipIds: ["a", "b", "t"], clipId: "a", start });
  // x plays at 12: they all start at its end, and y makes room.
  expect(places(edit(p, move(12)))).toEqual(["x@low 10-15", "a@low 15-17", "t@top 15-16", "b@low 17-19", "y@low 19-21"]);
  expect(places(edit(p, move(8)))).toEqual(["a@low 8-10", "t@top 8-9", "b@low 10-12", "x@low 12-17", "y@low 17-19"]);
});

test("to other tracks: as many rows as the one in hand, or none when that runs out of tracks", () => {
  const p = made([["a", "low", 0, 2], ["b", "low", 2, 2], ["t", "top", 0, 1]]);
  expect(places(edit(p, { type: "moveClips", clipIds: ["a", "b"], clipId: "a", start: 4, trackId: "top" }))).toEqual(["t@top 0-1", "a@top 4-6", "b@top 6-8"]);
  expect(places(edit(p, { type: "moveClips", clipIds: ["a", "t"], clipId: "a", start: 5, trackId: "top" }))).toEqual(["b@low 2-4", "a@low 5-7", "t@top 5-6"]);
});

test("on a magnetic track they go side by side, and what's on other tracks follows", () => {
  const p = made([["a", "low", 0, 2], ["b", "low", 2, 3], ["c", "low", 5, 4], ["t", "top", 1, 1]], true);
  expect(places(edit(p, { type: "moveClips", clipIds: ["a", "b", "t"], clipId: "a", start: 5 }))).toEqual(["c@low 0-4", "a@low 4-6", "t@top 5-6", "b@low 6-9"]);
});

test("pasting several: as far apart as they were, on one free track when theirs is taken, as a group of their own", () => {
  let p = made([["a", "low", 0, 2], ["b", "low", 3, 2], ["t", "top", 1, 1]]);
  p = edit(p, { type: "groupClips", clipIds: ["a", "b", "t"], group: "g" });
  const paste = (at: number) => edit(p, { type: "pasteClips", clips: p.clips, newClipIds: p.clips.map((c) => `${c.id}2`), at });
  expect(places(paste(10)).slice(3)).toEqual(["a2@low 10-12", "t2@top 11-12", "b2@low 13-15"]);
  const near = paste(4).clips.filter((c) => c.id.endsWith("2"));
  const [a2, b2, t2] = ["a2", "b2", "t2"].map((id) => near.find((c) => c.id === id)!);
  expect([a2.start, t2.start, b2.start]).toEqual([4, 5, 7]);
  // 4 is taken on their track: both of its clips are on another one, together.
  expect(a2.trackId).toBe(b2.trackId);
  expect(a2.trackId).not.toBe("low");
  expect(new Set(near.map((c) => c.group)).size).toBe(1);
  expect(a2.group).not.toBe("g");
});

test("a group is picked as one, except on a locked track; a cut makes two groups", () => {
  let p = made([["a", "low", 0, 4], ["b", "low", 5, 2], ["t", "top", 0, 4]]);
  p = edit(p, { type: "groupClips", clipIds: ["a", "b", "t"], group: "g" });
  expect(withGroups(p, ["t"]).sort()).toEqual(["a", "b", "t"]);
  expect(withGroups({ ...p, tracks: p.tracks.map((t) => ({ ...t, locked: t.id === "top" })) }, ["a"]).sort()).toEqual(["a", "b"]);
  const cut = edit(p, { type: "splitClips", clipIds: ["a", "b", "t"], newClipIds: ["a2", "b2", "t2"], at: 2 });
  expect(withGroups(cut, ["a"]).sort()).toEqual(["a", "t"]);
  expect(withGroups(cut, ["a2"]).sort()).toEqual(["a2", "b", "t2"]);
  expect(withGroups(edit(p, { type: "groupClips", clipIds: ["a", "b", "t"] }), ["a"])).toEqual(["a"]);
});
