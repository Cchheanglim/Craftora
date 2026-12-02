import { expect, test } from "bun:test";
import { emptyProject, mediaFromSource } from "../src/project/model";
import { applyEdit } from "../src/project/actions";
import { planExport } from "../src/project/exportPlan";
import type { ExportSettings, MediaSource } from "../src/types";

const source = (hdr: boolean): MediaSource => ({
  url: hdr ? "C:\\phone.mp4" : "C:\\plain.mp4",
  title: "clip",
  uploader: "",
  duration: 10,
  local: true,
  previewUrl: "",
  image: false,
  hdr: hdr || undefined,
  streams: [{ id: "local:video", kind: "video", label: "1080p", detail: "", sizeMb: 5 }],
});

const twoClips = (hdr: boolean) => {
  const media = mediaFromSource(source(hdr));
  let p = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c1", mediaId: media.id, at: 0 });
  return applyEdit(p, { type: "addClip", clipId: "c2", mediaId: media.id, at: 10 });
};

test("HDR is offered only with an HDR video and kept only when chosen, in MP4 or MKV", () => {
  const base: ExportSettings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" };
  const off = planExport(twoClips(true), base);
  if (off.kind !== "render") throw new Error(off.kind);
  expect(off.canHdr).toBe(true);
  expect(off.spec.hdr).toBeUndefined();

  const on = planExport(twoClips(true), { ...base, hdr: true });
  if (on.kind !== "render") throw new Error(on.kind);
  expect(on.spec.hdr).toBe(true);
  expect(on.quality).toContain("HDR");

  const gif = planExport(twoClips(true), { ...base, videoContainer: "gif", hdr: true });
  if (gif.kind !== "render") throw new Error(gif.kind);
  expect([gif.canHdr, gif.spec.hdr]).toEqual([false, undefined]);

  const plain = planExport(twoClips(false), { ...base, hdr: true });
  if (plain.kind !== "render") throw new Error(plain.kind);
  expect([plain.canHdr, plain.spec.hdr]).toEqual([false, undefined]);
});

test("Precise on one untouched file from this PC renders it (a copy starts on a keyframe)", () => {
  const media = mediaFromSource(source(true));
  const one = applyEdit(applyEdit(emptyProject(), { type: "importMedia", item: media }), { type: "addClip", clipId: "c1", mediaId: media.id, at: 0 });
  const base: ExportSettings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" };
  expect(planExport(one, base).kind).toBe("simple");
  const precise = planExport(one, { ...base, cutMode: "precise", hdr: true });
  if (precise.kind !== "render") throw new Error(precise.kind);
  expect(precise.spec.hdr).toBe(true);
  expect(precise.command).toContain("HDR10");
});
