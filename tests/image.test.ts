import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { emptyProject, layersOf, mediaFromSource, newImageProject, upgradeProject, type Project } from "../src/project/model";
import { planExport } from "../src/project/exportPlan";
import { EXPORT_PRESETS, applyLook, lookOf, sameLook } from "../src/lib/exportPresets";
import type { ExportSettings, MediaSource } from "../src/types";

const picture: MediaSource = {
  url: "C:\\photo.png",
  title: "photo",
  uploader: "",
  duration: 10,
  local: true,
  previewUrl: "",
  image: true,
  streams: [{ id: "local:image", kind: "video", label: "", detail: "", sizeMb: 1 }],
};
const settings: ExportSettings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" };

function imageProject(): Project {
  const media = mediaFromSource(picture);
  let p: Project = { ...emptyProject(), image: { width: 1080, height: 1350, background: "#ffffff" } };
  p = applyEdit(p, { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "photo", mediaId: media.id, at: 4 });
  p = applyEdit(p, { type: "addText", clipId: "title", at: 7, text: "Sale" });
  return applyEdit(p, { type: "addText", clipId: "note", at: 0, text: "Today" });
}

test("every layer of an image sits alone on its track, from the start", () => {
  const p = imageProject();
  expect(p.clips.every((c) => c.start === 0)).toBe(true);
  expect(new Set(p.clips.map((c) => c.trackId)).size).toBe(3);
  // Moved onto another layer's track, it gets a track of its own again.
  const title = p.clips.find((c) => c.id === "title")!;
  const moved = applyEdit(p, { type: "moveClip", clipId: "note", trackId: title.trackId, start: 2 });
  expect(new Set(moved.clips.map((c) => c.trackId)).size).toBe(3);
  expect(moved.clips.every((c) => c.start === 0)).toBe(true);
});

test("a layer moves up and down", () => {
  const p = imageProject();
  const bottom = p.tracks.at(-1)!.id;
  expect(applyEdit(p, { type: "moveTrack", trackId: bottom, to: 0 }).tracks[0].id).toBe(bottom);
  expect(applyEdit(p, { type: "moveTrack", trackId: bottom, to: 99 }).tracks.at(-1)!.id).toBe(bottom);
});

test("an image exports as one still picture at its own size, without anything timed", () => {
  let p = imageProject();
  p = applyEdit(p, { type: "updateClip", clipId: "title", patch: { fadeIn: 1, anim: { in: { kind: "pop", length: 0.5 } } } });
  const plan = planExport(p, settings);
  if (plan.kind !== "render") throw new Error(plan.kind);
  expect([plan.spec.output, plan.spec.container, plan.spec.width, plan.spec.height, plan.spec.background]).toEqual(["image", "png", 1080, 1350, "#ffffff"]);
  expect(plan.spec.fileName.endsWith(".png")).toBe(true);
  expect(plan.spec.clips.every((c) => c.start === 0 && c.fadeIn === 0 && !c.motion)).toBe(true);
  expect(planExport(p, { ...settings, imageContainer: "jpg" }).kind === "render" && (planExport(p, { ...settings, imageContainer: "jpg" }) as { spec: { container: string } }).spec.container).toBe("jpg");
});

test("an image exports at 2×, see-through as a PNG only, with its JPG quality and layer opacity", () => {
  let p = applyEdit(imageProject(), { type: "updateClip", clipId: "photo", patch: { opacity: 0.5 } });
  p = applyEdit(p, { type: "updateClip", clipId: "title", patch: { name: "Headline" } });
  const spec = (s: Partial<ExportSettings>) => {
    const plan = planExport(p, { ...settings, ...s });
    if (plan.kind !== "render") throw new Error(plan.kind);
    return plan.spec;
  };
  const png = spec({ imageScale: 2, transparent: true });
  expect([png.width, png.height, png.transparent]).toEqual([2160, 2700, true]);
  expect(png.clips.find((c) => c.mediaId)?.opacity).toBe(0.5);
  expect(p.clips.find((c) => c.id === "title")?.name).toBe("Headline");
  const jpg = spec({ imageContainer: "jpg", transparent: true, imageQuality: 80 });
  expect([jpg.transparent, jpg.imageQuality]).toEqual([undefined, 80]);
  // Never past the export's largest side.
  expect(Math.max(spec({ imageScale: 99 }).width, spec({ imageScale: 99 }).height)).toBe(8192);
});

test("a video project is untouched by the image rules", () => {
  let p: Project = emptyProject();
  p = applyEdit(p, { type: "addText", clipId: "a", at: 5, text: "Hi" });
  expect(p.clips[0].start).toBe(5);
  expect(upgradeProject(JSON.parse(JSON.stringify(p))).image).toBeUndefined();
});

test("an image layer may go past the picture's edges, a video clip stays inside; WebP keeps see-through areas", () => {
  const p = applyEdit(imageProject(), { type: "updateClip", clipId: "photo", patch: { x: -1.5, y: 2.5 } });
  expect([p.clips.find((c) => c.id === "photo")?.x, p.clips.find((c) => c.id === "photo")?.y]).toEqual([-1.5, 2.5]);
  const video = { ...imageProject(), image: undefined };
  const kept = applyEdit(video, { type: "updateClip", clipId: "photo", patch: { x: -1.5, y: 2.5 } });
  expect([kept.clips.find((c) => c.id === "photo")?.x, kept.clips.find((c) => c.id === "photo")?.y]).toEqual([0, 1]);
  const plan = planExport(p, { ...settings, imageContainer: "webp", transparent: true, imageQuality: 70 });
  if (plan.kind !== "render") throw new Error(plan.kind);
  expect([plan.spec.container, plan.spec.transparent, plan.spec.imageQuality]).toEqual(["webp", true, 70]);
});

test("BMP, TIFF and GIF: named after their type, BMP alone loses see-through areas, none has a quality", () => {
  const p = imageProject();
  const made = (imageContainer: "bmp" | "tiff" | "gif") => {
    const plan = planExport(p, { ...settings, imageContainer, transparent: true, imageQuality: 70 });
    if (plan.kind !== "render") throw new Error(plan.kind);
    return [plan.fileName.split(".").pop(), plan.spec.transparent, plan.spec.imageQuality, plan.sizeMb > 0];
  };
  expect(made("bmp")).toEqual(["bmp", undefined, undefined, true]);
  expect(made("tiff")).toEqual(["tiff", true, undefined, true]);
  expect(made("gif")).toEqual(["gif", true, undefined, true]);
});

test("export presets: a site's width shrinks the picture, never grows it; a preset sets every field but an unused quality", () => {
  const p = imageProject(); // 1080 × 1350
  const preset = (id: string) => EXPORT_PRESETS.find((x) => x.id === id)!.look;
  const size = (s: Partial<ExportSettings>) => {
    const plan = planExport(p, { ...settings, ...s });
    if (plan.kind !== "render") throw new Error(plan.kind);
    return [plan.spec.container, plan.spec.width, plan.spec.height, plan.spec.imageQuality];
  };
  expect(size(applyLook(preset("pinterest")))).toEqual(["jpg", 1000, 1250, 90]);
  expect(size(applyLook(preset("facebook")))).toEqual(["jpg", 1080, 1350, 90]);
  expect(size({ ...applyLook(preset("website")), imageScale: 2, imageWidth: undefined })).toEqual(["webp", 2160, 2700, 80]);
  // Print (TIFF, no quality) after JPG 70: the slider stays at 70 for the next JPG; the window shows Print as picked.
  const now: ExportSettings = { ...settings, imageContainer: "jpg", imageQuality: 70, imageWidth: 1080, transparent: true };
  const printed = { ...now, ...applyLook(preset("print")) };
  expect([printed.imageContainer, printed.imageQuality, printed.imageWidth, printed.imageScale, printed.transparent]).toEqual(["tiff", 70, undefined, 1, false]);
  expect(sameLook(printed, preset("print"))).toBe(true);
  expect(EXPORT_PRESETS.filter((x) => sameLook(printed, x.look)).map((x) => x.id)).toEqual(["print"]);
  // Kept as the window shows it: JPG's quality, no see-through.
  expect(lookOf({ imageContainer: "jpg", transparent: true })).toEqual({ imageContainer: "jpg", imageQuality: 95, imageWidth: undefined, imageScale: 1, transparent: false });
});

test("painting a layer swaps its photo and keeps the cut-out's original; a shared photo gets its own copy", () => {
  let p = imageProject();
  const photoId = p.clips.find((c) => c.id === "photo")!.mediaId!;
  p = applyEdit(p, { type: "cutOut", mediaId: photoId, source: { ...picture, url: "C:/cut.png" } });
  p = applyEdit(p, { type: "pasteClip", clip: p.clips.find((c) => c.id === "photo")!, newClipId: "copy", at: 0 });
  p = applyEdit(p, { type: "paint", clipId: "photo", source: { ...picture, url: "C:/painted.png" }, newMediaId: "mine" });
  const mine = p.media.find((m) => m.id === "mine")!;
  expect(mine.source.url).toBe("C:/painted.png");
  expect(mine.original?.url).toBe(picture.url);
  expect(p.clips.find((c) => c.id === "photo")!.mediaId).toBe("mine");
  // The copy still shows the cut-out, unpainted.
  expect(p.media.find((m) => m.id === photoId)!.source.url).toBe("C:/cut.png");
  // A second stroke lands on the layer's own photo, without another copy.
  p = applyEdit(p, { type: "paint", clipId: "photo", source: { ...picture, url: "C:/again.png" }, newMediaId: "unused" });
  expect(p.media.find((m) => m.id === "mine")!.source.url).toBe("C:/again.png");
  expect(p.media.some((m) => m.id === "unused")).toBe(false);
});

test("a new layer goes on top, not where a deleted one was", () => {
  let p = newImageProject(400, 300);
  for (const clipId of ["a", "b", "c"]) p = applyEdit(p, { type: "addText", clipId, at: 0, text: clipId });
  p = applyEdit(p, { type: "deleteClip", clipId: "b" });
  const item = mediaFromSource(picture);
  p = applyEdit(applyEdit(p, { type: "importMedia", item }), { type: "addClip", clipId: "photo", mediaId: item.id, at: 0 });
  p = applyEdit(p, { type: "addText", clipId: "d", at: 0, text: "d" });
  expect(layersOf(p).map((l) => l.clip.id)).toEqual(["d", "photo", "c", "a"]);
});
