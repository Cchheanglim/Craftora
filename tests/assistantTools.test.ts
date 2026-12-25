/** What the assistant's edits do to the timeline around them. */
import { expect, test } from "bun:test";
import { ShortIds, describe, runTool } from "../src/assistant/tools";
import { NO_CROP, clipEnd, emptyProject, mediaFromSource, type Clip, type Project, type Track } from "../src/project/model";

const video = mediaFromSource({
  ...{ url: "C:\\made-up.mp4", title: "made-up", uploader: "", duration: 60, local: true, previewUrl: "", image: false },
  streams: [{ id: "v", kind: "video", label: "", detail: "", sizeMb: 1 }],
});
const clip = (id: string, start: number, from: number, to: number): Clip => ({
  ...{ id, trackId: "t", mediaId: video.id, start, in: from, out: to, speed: 1, volume: 1, x: 0.5, y: 0.5, size: 1 },
  ...{ mirror: false, reverse: false, fadeIn: 0, fadeOut: 0, crop: NO_CROP },
});
/** Two clips back to back (c1 0-5, c2 5-10), and what's there after the tool `name`. */
function after(name: string, args: Record<string, unknown>, track: Partial<Track> = {}) {
  const project: Project = { ...emptyProject(), media: [video], tracks: [{ id: "t", name: "Track 1", magnetic: false, ...track }], clips: [clip("a", 0, 0, 5), clip("b", 5, 10, 15)] };
  const ids = new ShortIds();
  describe(project, 0, ids);
  const { project: next, result } = runTool(name, args, { project, ids, seek: () => {} });
  return { ok: result.ok, row: [...next.clips].sort((a, b) => a.start - b.start).map((c) => `${c.id} ${c.start}-${clipEnd(c)}`) };
}

test("a clip the assistant makes longer pushes the next one along", () => {
  expect(after("trim_clip", { clip_id: "c1", edge: "end", time: 8 }).row).toEqual(["a 0-8", "b 8-13"]);
});

test("the assistant leaves locked tracks alone", () => {
  const same = { ok: false, row: ["a 0-5", "b 5-10"] };
  expect(after("delete_clip", { clip_id: "c1" }, { locked: true })).toEqual(same);
  expect(after("add_clip", { media_id: "m1", track_id: "t1" }, { locked: true })).toEqual(same);
  expect(after("remove_track", { track_id: "t1" }, { locked: true })).toEqual(same);
});

test("a transition needs no magnet", () => {
  expect(after("set_transition", { clip_id: "c2", kind: "crossfade", duration: 1 }).row).toEqual(["a 0-5", "b 4-9"]);
});
