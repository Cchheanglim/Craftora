import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { cutModeApplies, planExport } from "../src/project/exportPlan";
import { emptyProject, mediaFromSource, type Project } from "../src/project/model";
import type { ExportSettings, MediaSource } from "../src/types";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { enhanceSeconds, enhanceWanted, holds, roughly, steadyWanted } = await import("../src/lib/enhance");

const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" } as ExportSettings;
const file = (patch: Partial<MediaSource> = {}) => mediaFromSource({ url: "C:\\old.mp4", title: "Old", uploader: "", duration: 10, local: true, previewUrl: "", streams: [{ id: "v", kind: "video", label: "1080p", detail: "", sizeMb: 1 }], ...patch });

function withClip(source: Partial<MediaSource> = {}): { p: Project; id: string } {
  const item = file(source);
  return { p: applyEdit(applyEdit(emptyProject(), { type: "importMedia", item }), { type: "addClip", clipId: "a", mediaId: item.id, at: 0 }), id: item.id };
}
const render = (p: Project, s = settings) => {
  const plan = planExport(p, s);
  if (plan.kind !== "render") throw new Error("not a render");
  return plan.spec;
};

test("an enhanced clip draws from its own copy, steadied after that", () => {
  const { p, id } = withClip();
  const enhanced = applyEdit(p, { type: "updateClip", clipId: "a", patch: { enhanced: { size: 2, level: 3 } } });
  expect(render(enhanced).clips[0].mediaId).toBe(`${id}~enhanced23~0-10`);
  expect(render(enhanced).media.find((m) => m.id === `${id}~enhanced23~0-10`)).toMatchObject({ src: "C:\\old.mp4", local: true, enhance: [2, 3] });
  const both = applyEdit(enhanced, { type: "updateClip", clipId: "a", patch: { steady: 1 } });
  expect(render(both).media.at(-1)).toMatchObject({ enhance: [2, 3], steady: 1 });
  // Sound only: no picture to make.
  expect(render(both, { ...settings, output: "audio" }).media.every((m) => !m.enhance && !m.steady)).toBe(true);
});

test("the Export switch enhances what hasn't its own, links and photos too", () => {
  const every = { ...settings, enhance: { size: 1, level: 2 } as const };
  const { p, id } = withClip();
  expect(cutModeApplies(p, settings)).toBe(true);
  expect(cutModeApplies(p, every)).toBe(false);
  expect(render(p, every).media.at(-1)).toMatchObject({ id: `${id}~enhanced12~0-10`, enhance: [1, 2] });
  const own = applyEdit(p, { type: "updateClip", clipId: "a", patch: { enhanced: { size: 2, level: 1 } } });
  expect(render(own, every).media.at(-1)!.enhance).toEqual([2, 1]);
  const link = withClip({ url: "https://example.com/v", local: undefined });
  expect(render(link.p, every).media.at(-1)).toMatchObject({ local: false, enhance: [1, 2] });
  const photo = withClip({ url: "C:\\p.png", image: true });
  expect(render(photo.p, every).media.at(-1)).toMatchObject({ id: `${photo.id}~enhanced12`, image: true, enhance: [1, 2] });
  const gif = withClip({ url: "C:\\g.gif", image: true, animated: 2 });
  expect(render(gif.p, every).media.every((m) => !m.enhance)).toBe(true);
});

test("Stabilize works on the enhanced copy, from where that starts", () => {
  const { p } = withClip();
  const clip = { ...p.clips[0], in: 4, out: 7, steady: 2, enhanced: { size: 1, level: 2 } as const };
  expect(steadyWanted(clip, p.media[0])).toMatchObject({ path: "C:\\old.mp4", start: 4, end: 7 });
  expect(steadyWanted(clip, p.media[0], { state: "ready", url: "u", path: "C:\\copy.mp4", from: 3, to: 8 })).toMatchObject({ path: "C:\\copy.mp4", start: 1, end: 4 });
  expect(enhanceWanted(clip, p.media[0])).toMatchObject({ size: 1, level: 2, start: 4, end: 7 });
  expect(enhanceWanted(clip, file({ image: true }))).toBeUndefined();
  expect([holds({ start: 4, end: 7 }, { from: 4, to: 7 }), holds({ start: 4, end: 7.5 }, { from: 4, to: 7 })]).toEqual([true, false]);
});

test("the wait is told in plain words, for whole seconds of video", () => {
  expect(enhanceSeconds({ seconds: 0.3, fps: 30 }, 2.5, 5.2)).toBeCloseTo(4 * 30 * 0.3);
  expect([3, 41, 60, 540, 3600, 5400, 26000].map(roughly)).toEqual(["about 5 seconds", "about 45 seconds", "about a minute", "about 9 minutes", "about an hour", "about 1½ hours", "about 7 hours"]);
});
