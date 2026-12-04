import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { planExport } from "../src/project/exportPlan";
import { emptyProject, mediaFromSource, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

const video = (local: boolean): MediaSource => ({
  url: local ? "C:\\shaky.mp4" : "https://example.com/shaky",
  title: "shaky",
  uploader: "",
  duration: 10,
  local,
  previewUrl: "",
  streams: [{ id: "v", kind: "video", label: "1080p", detail: "", sizeMb: 1 }],
});
const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" } as const;

test("a steadied clip draws from its file's steadied copy, a media entry of its own", () => {
  const plan = (local: boolean, steady?: number, splitAt?: number) => {
    const media = mediaFromSource(video(local));
    let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
    p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
    p = applyEdit(p, { type: "updateClip", clipId: "a", patch: { steady } });
    if (splitAt) p = applyEdit(p, { type: "splitClip", clipId: "a", newClipId: "b", at: splitAt });
    return { id: media.id, plan: planExport(p, settings) };
  };
  // Untouched: copied as it is; steadied: rendered from a copy of the clip's part (Rust makes or reuses it).
  expect(plan(true).plan.kind).toBe("simple");
  const { id, plan: steadied } = plan(true, 3);
  if (steadied.kind !== "render") throw new Error(steadied.kind);
  expect(steadied.spec.clips[0].mediaId).toBe(`${id}~steady3~0-10`);
  expect(steadied.spec.media.find((m) => m.id === `${id}~steady3~0-10`)).toMatchObject({ src: "C:\\shaky.mp4", local: true, steady: 3 });
  // Each piece of a split clip asks for its own part.
  const split = plan(true, 1, 4);
  if (split.plan.kind !== "render") throw new Error(split.plan.kind);
  expect(split.plan.spec.clips.map((c) => c.mediaId).sort()).toEqual([`${split.id}~steady1~0-4`, `${split.id}~steady1~4-10`]);
  expect(split.plan.spec.media.filter((m) => m.steady).map((m) => m.steady)).toEqual([1, 1]);
  // A link isn't steadied (only a file on this PC can be).
  const link = plan(false, 2);
  expect(link.plan.kind === "render" && link.plan.spec.clips[0].mediaId).toBe(link.id);
});
