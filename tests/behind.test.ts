import { expect, test } from "bun:test";
import { applyEdit, type EditAction } from "../src/project/actions";
import { behindAll, behindHeight, behindOf } from "../src/project/behind";
import { exportFacts } from "../src/project/exportFacts";
import { planExport, sizeSamples } from "../src/project/exportPlan";
import { emptyProject, mediaFromSource, type Behind, type Project } from "../src/project/model";
import type { ExportSettings, MediaSource } from "../src/types";

const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", frameId: "vertical", quality: "fast", cutMode: "fast" } as ExportSettings;
const video = mediaFromSource({ local: true, url: "C:/made-up/clouds.mp4", title: "Clouds", duration: 10, streams: [{ id: "v", kind: "video", label: "1080p" }] } as unknown as MediaSource);
const picture = mediaFromSource({ local: true, url: "C:/made-up/paper.png", title: "Paper", duration: 0, image: true, streams: [{ id: "v", kind: "video", label: "Picture" }] } as unknown as MediaSource);
const edit = (p: Project, ...edits: EditAction[]) => edits.reduce(applyEdit, p);
const two = edit(emptyProject(), { type: "importMedia", item: video }, { type: "importMedia", item: picture }, { type: "addClip", clipId: "a", mediaId: video.id }, { type: "addClip", clipId: "b", mediaId: video.id });
const put = (behind: Behind) => edit(two, { type: "updateClip", clipId: "a", patch: { behind } });
const paper = put({ kind: "picture", mediaId: picture.id });
const specOf = (p: Project) => {
  const plan = planExport(p, settings);
  if (plan.kind !== "render") throw new Error(`a ${plan.kind}, not a render`);
  return plan.spec;
};

test("the export gets what's behind each clip, and the picture's file though it isn't on the timeline", () => {
  expect(specOf(put({ kind: "blur", amount: 40 })).clips.map((c) => c.behind)).toEqual([{ kind: "blur", amount: 40 }, undefined]);
  expect(specOf(two).media.map((m) => m.id)).toEqual([video.id]);
  expect(specOf(paper).media.map((m) => m.id)).toEqual([video.id, picture.id]);
  expect(exportFacts(paper, settings, false)).toContainEqual(["Behind the video", "a picture (paper.png)"]);
  // The size asked for: a track under a filled frame doesn't show, so it isn't counted.
  const spec = specOf(paper);
  const small = { ...spec.clips[0], size: 0.5, layer: 1 };
  const counted = (behind?: Behind) => sizeSamples({ ...spec, clips: [{ ...small, behind }, { ...small, size: 1, layer: 0 }] }).samples.reduce((sum, x) => sum + x.seconds, 0);
  expect(counted()).toBeCloseTo(4 * counted(small.behind) + counted(small.behind));
});

test("one untouched clip is still copied, but not with something behind it", () => {
  const one = edit(emptyProject(), { type: "importMedia", item: video }, { type: "addClip", clipId: "a", mediaId: video.id });
  const kind = (p: Project) => planExport(p, { ...settings, frameId: "source" }).kind;
  expect(kind(one)).toBe("simple");
  expect(kind(edit(one, { type: "updateClip", clipId: "a", patch: { behind: { kind: "color", color: "#3366cc" } } }))).toBe("render");
});

test("use on all videos: the others get the same in one go, and nothing once they all have it", () => {
  const all = behindAll(paper, "a");
  expect(all.clips.map((c) => c.behind)).toEqual([paper.clips[0].behind, paper.clips[0].behind]);
  expect(behindAll(all, "a")).toBe(all);
  // From a clip with nothing: off everywhere.
  expect(behindAll(paper, "b").clips.map((c) => c.behind)).toEqual([undefined, undefined]);
  // Not in a split screen, whose boxes are all round it.
  const split = { ...paper, clips: paper.clips.map((c) => (c.id === "b" ? { ...c, cell: { id: "s" } as (typeof c)["cell"] } : c)) };
  expect(behindAll(split, "a")).toBe(split);
  expect(behindOf({ ...split, clips: [] }, { ...split.clips[1], behind: { kind: "blur", amount: 50 } })).toBeUndefined();
});

test("its picture taken out of the project: nothing behind it", () => {
  const gone = edit(paper, { type: "removeMedia", mediaId: picture.id });
  expect(behindOf(gone, gone.clips[0])).toBeUndefined();
  expect(specOf(gone).clips[0].behind).toBeUndefined();
});

test("a photo whose background is removed keeps its whole self behind another clip", () => {
  const both = edit(paper, { type: "addClip", clipId: "c", mediaId: picture.id });
  const cut = edit(both, { type: "cutOut", mediaId: picture.id, source: { ...picture.source, url: "C:/made-up/cut.png" }, own: { clipId: "c", mediaId: "cut" } });
  expect(cut.clips.find((c) => c.id === "c")?.mediaId).toBe("cut");
  expect(cut.media.find((m) => m.id === picture.id)?.source.url).toBe("C:/made-up/paper.png");
});

// project.rs `behind_height` gives the same (its test: 1080 × 1920 → 426).
test("the small blurred picture's height", () => {
  expect([[1080, 1920], [1920, 1080], [1080, 1080], [4096, 16]].map(([width, height]) => behindHeight({ width, height }))).toEqual([426, 136, 240, 2]);
});
