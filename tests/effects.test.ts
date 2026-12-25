import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { applyEdit, type EditAction } from "../src/project/actions";
import { adjustSteps, autoAdjust, blockLabel, blocksStyle, BURN_SIZE, clarityDefs, colourSteps, dropEdits, ENHANCE, filmBurn, keyedAlpha, keyLine, lastLut, lensMap, lookFilter, lookLabel, lookSteps, PICTURE_EFFECTS, splitDefs, stepDefs, stepsFilter, tearDefs, toneCurve, trailKept, warmthMatrix } from "../src/project/effects";
import { clipEnd, emptyProject, isBlock, mediaFromSource, trackLabel, type Clip, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

const video: MediaSource = {
  url: "C:\\\\match.mp4",
  title: "match",
  uploader: "",
  duration: 10,
  local: true,
  previewUrl: "",
  streams: [{ id: "local:video", kind: "video", label: "", detail: "", sizeMb: 1 }],
};

/** A project with one 10 s video clip "c" at the start (on the main track). */
function withClip(): Project {
  const media = mediaFromSource(video);
  const p = applyEdit(emptyProject(), { type: "importMedia", item: media });
  return applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
}

const run = (p: Project, edits: EditAction[]) => edits.reduce(applyEdit, p);
const mainTrack = (p: Project) => p.clips.find((c) => c.id === "c")!.trackId;

test("a filter is the same CSS filter steps the export gets", () => {
  expect(lookFilter("noir")).toBe("grayscale(1) contrast(1.5) brightness(0.9)");
  expect(lookFilter("alien")).toBe("hue-rotate(180deg)");
  expect(lookFilter(undefined)).toBeUndefined();
  expect(lookSteps("not-a-look")).toEqual([]);
  // Strength scales each step between no change (0) and the full look (1).
  expect(lookSteps("noir", 0)).toEqual([
    ["grayscale", 0],
    ["contrast", 1],
    ["brightness", 1],
  ]);
  expect(lookSteps("warm", 0)).toEqual([
    ["sepia", 0],
    ["saturate", 1],
  ]);
  expect(lookSteps("noir", 0.5)).toEqual([
    ["grayscale", 0.5],
    ["contrast", 1.25],
    ["brightness", 0.95],
  ]);
  expect(lookSteps("noir", 1)).toEqual([
    ["grayscale", 1],
    ["contrast", 1.5],
    ["brightness", 0.9],
  ]);
});

test("Adjust adds colour steps after the filter, Warmth through its SVG filter, and clamps its sliders", () => {
  expect(adjustSteps(undefined)).toEqual([]);
  expect(adjustSteps({ brightness: 0, warmth: 0 })).toEqual([]);
  expect(adjustSteps({ brightness: 40, contrast: -50, saturation: 100, warmth: -30 })).toEqual([
    ["brightness", 1.2],
    ["contrast", 0.75],
    ["saturate", 2],
    ["warmth", -0.3],
  ]);
  expect(stepsFilter([...lookSteps("bw"), ...adjustSteps({ warmth: 25 })])).toBe("grayscale(1) url(#warmth-25)");
  expect(warmthMatrix(0.5)).toBe("1.1 0 0 0 0 0 1 0 0 0 0 0 0.9 0 0 0 0 0 1 0");
  // On a picture clip it reaches the export; the slider can't go past ±100.
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: mediaFromSource(video) });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: p.media[0].id, at: 0 });
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { adjust: { warmth: 250.4 } } });
  expect(p.clips[0].adjust).toEqual({ warmth: 100 });
  expect(blocksStyle(p.clips, 0, 1280).filter).toBe("url(#warmth-100)");
});

test("Exposure, Highlights, Shadows and Sharpen are SVG steps in a set order; Sharpen only sharpens", () => {
  expect(adjustSteps({ sharpen: 40, shadows: 20, contrast: 10, exposure: -50, highlights: -100, warmth: 5 })).toEqual([
    ["exposure", -0.5],
    ["contrast", 1.05],
    ["highlights", -1],
    ["shadows", 0.2],
    ["warmth", 0.05],
    ["sharpen", 0.4],
  ]);
  expect(adjustSteps({ sharpen: -30 })).toEqual([]);
  expect(stepsFilter(adjustSteps({ exposure: 50, sharpen: 100 }))).toBe("url(#exposure-50) url(#sharpen-100)");
});

test("the tone curves keep black and white, never fold back, and Exposure down undoes Exposure up", () => {
  for (const op of ["exposure", "highlights", "shadows"] as const) {
    for (const v of [-1, -0.5, 0.5, 1]) {
      expect(toneCurve(op, v, 0)).toBe(0);
      expect(toneCurve(op, v, 1)).toBeCloseTo(1, 12);
      for (let i = 1; i <= 100; i++) expect(toneCurve(op, v, i / 100)).toBeGreaterThanOrEqual(toneCurve(op, v, (i - 1) / 100));
    }
  }
  expect(toneCurve("exposure", 1, 0.5)).toBeGreaterThan(0.7);
  expect(toneCurve("exposure", -0.6, toneCurve("exposure", 0.6, 0.3))).toBeCloseTo(0.3, 12);
  // Shadows move the dark tones most, Highlights the bright ones.
  expect(toneCurve("shadows", 1, 0.25) - 0.25).toBeGreaterThan(toneCurve("shadows", 1, 0.75) - 0.75);
  expect(toneCurve("highlights", 1, 0.75) - 0.75).toBeGreaterThan(toneCurve("highlights", 1, 0.25) - 0.25);
});

test("a filter or effect dropped on a video goes inside it; off any clip it's a 5 s block of its own", () => {
  let p = withClip();
  const done = dropEdits(p, { kind: "filter", id: "bw" }, mainTrack(p), 2, ["f", "x"])!;
  p = run(p, done.edits);
  // Inside the clip, for its whole length: no block, the clip selected.
  const video = () => p.clips.find((c) => c.id === "c")!;
  expect(done.select).toBe("c");
  expect(p.clips.length).toBe(1);
  expect([video().start, video().out, video().look, video().lookAmount]).toEqual([0, 10, "bw", 1]);
  // An effect on it too; a second effect replaces the first, its Strength and Speed back to their defaults.
  p = run(p, dropEdits(p, { kind: "effect", id: "shake" }, mainTrack(p), 3, ["e", "y"])!.edits);
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { effectStrength: 90, effectSpeed: 2 } });
  p = run(p, dropEdits(p, { kind: "effect", id: "punch" }, mainTrack(p), 3, ["e", "y"])!.edits);
  expect([video().look, video().effect, video().effectStrength, video().effectSpeed, p.clips.length]).toEqual(["bw", "punch", undefined, undefined, 1]);
  // Off any clip: a block of its own.
  const done2 = dropEdits(p, { kind: "effect", id: "blur" }, undefined, 20, ["k", "v"])!;
  p = run(p, done2.edits);
  const blur = p.clips.find((c) => c.id === "k")!;
  expect([blur.start, clipEnd(blur), isBlock(blur)]).toEqual([20, 25, true]);
});

test("slow motion dropped on a piece of a split clip slows that piece, and its edges move the cut", () => {
  let p = withClip();
  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "end", at: 5 });
  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "middle", at: 2 });
  const done = dropEdits(p, { kind: "time", id: "slow" }, mainTrack(p), 3, ["x", "y"])!;
  p = run(p, done.edits);
  const pieces = () => [...p.clips].sort((a, b) => a.start - b.start).map((c) => [c.id, c.start, c.in, c.out, c.speed]);
  expect(done.select).toBe("middle");
  expect(pieces()).toEqual([
    ["c", 0, 0, 2, 1],
    ["middle", 2, 2, 5, 0.5],
    ["end", 8, 5, 10, 1],
  ]);
  // Dragging the slow part's end to 10 s takes in media up to 6 s: the rest starts there.
  p = applyEdit(p, { type: "trimClip", clipId: "middle", edge: "end", time: 10 });
  expect(pieces()).toEqual([
    ["c", 0, 0, 2, 1],
    ["middle", 2, 2, 6, 0.5],
    ["end", 10, 6, 10, 1],
  ]);
  // And its start, back to 1 s: the part before gives up media 1–2 s.
  p = applyEdit(p, { type: "trimClip", clipId: "middle", edge: "start", time: 1 });
  expect(pieces()[0]).toEqual(["c", 0, 0, 1, 1]);
  expect(pieces()[1].slice(0, 4)).toEqual(["middle", 1, 1, 6]);
});

test("an Adjust layer is a 5 s block of its own, even dropped on a clip, and only reaches the export once it changes something", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  let p = withClip();
  p = run(p, dropEdits(p, { kind: "adjust", id: "layer" }, mainTrack(p), 2, ["L", "x"])!.edits);
  const layer = () => p.clips.find((c) => c.id === "L")!;
  expect([layer().start, clipEnd(layer()), isBlock(layer()), blockLabel(layer())]).toEqual([2, 7, true, "Adjust layer"]);
  // Not inside the clip: on a free track of its own.
  expect(layer().trackId).not.toBe(mainTrack(p));
  expect(p.clips.find((c) => c.id === "c")!.adjust).toBeUndefined();
  const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" } as const;
  const roles = () => {
    const plan = planExport(p, settings);
    return plan.kind === "render" ? plan.spec.clips.map((c) => [c.role, c.look]) : plan.kind;
  };
  expect(roles()).toEqual([["video", []]]);
  p = applyEdit(p, { type: "updateClip", clipId: "L", patch: { adjust: { warmth: 50 } } });
  expect(roles()).toEqual([["video", []], ["effect", [["warmth", 0.5]]]]);
  expect(blocksStyle([layer()], 3, 1000).filter).toBe("url(#warmth-50)");
  // Reset keeps it a layer.
  p = applyEdit(p, { type: "updateClip", clipId: "L", patch: { adjust: {} } });
  expect(isBlock(layer())).toBe(true);
});

test("effects keep going for the whole block, follow Strength and Speed, and the new ones draw what the export does", () => {
  const block = (effect: Clip["effect"], patch: Partial<Clip> = {}) => ({ ...withClip().clips[0], mediaId: undefined, start: 0, in: 0, out: 5, effect, ...patch }) as Clip;
  const scale = (b: Clip, t: number) => Number(/scale\(([\d.]+)\)/.exec(blocksStyle([b], t, 1000).transform ?? "")?.[1] ?? 1);
  // Shake no longer dies away: as strong near the end as at the start.
  expect(scale(block("shake"), 4.9)).toBe(1.06);
  expect(scale(block("shake", { effectStrength: 100 }), 4.9)).toBe(1.12);
  // Zoom punch hits again every second (every half second at speed 2).
  expect(scale(block("punch"), 3.1)).toBe(1.2);
  expect(scale(block("punch", { effectSpeed: 2 }), 3.6)).toBe(1.2);
  expect(scale(block("zoom-in", { effectStrength: 100 }), 5)).toBe(1.6);
  // Strobe: a full flash at each beat, gone soon after.
  expect(blocksStyle([block("strobe")], 1, 1000).layers).toEqual([{ color: "#fff", opacity: 0.6 }]);
  expect(blocksStyle([block("strobe")], 1.4, 1000).layers[0].opacity).toBe(0);
  // Vignette: FFmpeg's cos⁴ falloff at its default angle (π/5): clear in the middle, 57% black at the corners (1 - cos(π/5)⁴).
  const vignette = blocksStyle([block("vignette")], 1, 1000).layers[0].color;
  expect(vignette.startsWith("radial-gradient(circle farthest-corner at 50% 50%, rgba(0,0,0,0) 0%")).toBe(true);
  expect(vignette.endsWith("rgba(0,0,0,0.5716) 100%)")).toBe(true);
  expect(blocksStyle([block("rgb-split", { effectStrength: 80 })], 1, 1000).filter).toBe("url(#rgb-80)");
  expect(blocksStyle([block("grain")], 1, 1000).layers[0]).toMatchObject({ opacity: 0.35, blend: "overlay" });
});

test("a transition goes on the join nearest to where it was dropped", () => {
  let p = withClip();
  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "b", at: 6 });
  expect(dropEdits(p, { kind: "transition", id: "dip" }, mainTrack(p), 0.5, ["x", "y"])?.select).toBe("b");
  p = run(p, dropEdits(p, { kind: "transition", id: "dip" }, mainTrack(p), 5.6, ["x", "y"])!.edits);
  expect(p.clips.find((c) => c.id === "b")?.transition).toEqual({ kind: "dip", duration: 1 });
  // Nothing under it and no join: nowhere to go.
  expect(dropEdits(withClip(), { kind: "transition", id: "crossfade" }, undefined, 12, ["x", "y"])).toBeNull();
});

test("an effect dropped in the empty space around the tracks gets a track of its own at the top", () => {
  let p = withClip();
  // After the video (no picture there to go inside).
  const done = dropEdits(p, { kind: "effect", id: "shake" }, null, 12, ["x", "y"])!;
  p = run(p, done.edits);
  expect(p.tracks.map((t) => t.id)[0]).toBe("y");
  expect(p.clips.find((c) => c.id === "x")).toMatchObject({ trackId: "y", effect: "shake", start: 12 });
  // Every dragged effect lasts 5 s, Shake too (it used to be 1 s).
  expect(clipEnd(p.clips.find((c) => c.id === "x")!)).toBe(17);
  // The video keeps its own picture: nothing went inside it.
  expect(p.clips.find((c) => c.id === "c")?.effect).toBeUndefined();
});

test("a transition on a clip with no cut cuts it there", () => {
  let p = withClip();
  const done = dropEdits(p, { kind: "transition", id: "dip" }, undefined, 4, ["x", "y"])!;
  expect(done.select).toBe("x");
  p = run(p, done.edits);
  expect(p.clips.length).toBe(2);
  expect(p.clips.find((c) => c.id === "x")?.transition).toEqual({ kind: "dip", duration: 1 });
  // At its very start: no cut, nowhere to go.
  expect(dropEdits(withClip(), { kind: "transition", id: "dip" }, undefined, 0.2, ["x", "y"])).toBeNull();
});

test("a second transition in a clip whose cut already has one cuts it there, keeping the first", () => {
  let p = withClip();
  p = run(p, dropEdits(p, { kind: "transition", id: "dip" }, undefined, 3, ["x", "y"])!.edits);
  const later = p.clips.find((c) => c.id === "x")!;
  // Well inside the piece after the dip: a new flash there, the dip untouched.
  const done = dropEdits(p, { kind: "transition", id: "flash" }, later.trackId, later.start + 4, ["f", "g"])!;
  expect(done.edits[0]).toMatchObject({ type: "splitClip", clipId: "x" });
  p = run(p, done.edits);
  expect(p.clips.find((c) => c.id === "x")?.transition?.kind).toBe("dip");
  expect(p.clips.find((c) => c.id === "f")?.transition?.kind).toBe("flash");
  // Dropped on the dip's cut: that one changes.
  const swap = dropEdits(p, { kind: "transition", id: "wipe" }, later.trackId, later.start + 0.5, ["h", "i"])!;
  expect(swap.edits).toEqual([{ type: "setTransition", clipId: "x", transition: { kind: "wipe", duration: 1 } }]);
});

test("a transition in the middle of a clip with a cut goes on that cut and doesn't cut it", () => {
  let p = withClip();
  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "b", at: 4 });
  p = applyEdit(p, { type: "splitClip", clipId: "b", newClipId: "d", at: 7 });
  // In the middle of the first clip: into the clip after it.
  expect(dropEdits(p, { kind: "transition", id: "dip" }, mainTrack(p), 1.5, ["x", "y"])?.select).toBe("b");
  // In the middle of the last one: from the clip before it, not the nearer edge of anything else.
  const done = dropEdits(p, { kind: "transition", id: "dip" }, mainTrack(p), 9, ["x", "y"])!;
  expect(done.edits.some((e) => e.type === "splitClip")).toBe(false);
  p = run(p, done.edits);
  expect(p.clips.find((c) => c.id === "d")?.transition).toEqual({ kind: "dip", duration: 1 });
  expect(p.clips.length).toBe(3);
});

test("a transition goes between a video and a shape right after it (no split needed)", () => {
  let p = withClip();
  p = applyEdit(p, { type: "addShape", clipId: "s", shape: "rect", at: 10, length: 5, trackId: mainTrack(p) });
  expect(p.clips.find((c) => c.id === "s")).toMatchObject({ trackId: mainTrack(p), start: 10 });
  // Over the middle of the shape: on its cut with the video.
  const done = dropEdits(p, { kind: "transition", id: "crossfade" }, mainTrack(p), 12.5, ["x", "y"])!;
  expect(done.select).toBe("s");
  p = run(p, done.edits);
  expect(p.clips.find((c) => c.id === "s")?.transition).toEqual({ kind: "crossfade", duration: 1 });
});

test("a fade dropped on a clip fades its start or end; off any clip it does nothing", () => {
  let p = withClip();
  const doneIn = dropEdits(p, { kind: "fade", id: "in" }, mainTrack(p), 2, ["x", "y"])!;
  p = run(p, doneIn.edits);
  expect(doneIn.select).toBe("c");
  expect(p.clips.length).toBe(1);
  expect(p.clips[0]).toMatchObject({ id: "c", fadeIn: 1, fadeOut: 0 });
  p = run(p, dropEdits(p, { kind: "fade", id: "out" }, mainTrack(p), 2, ["x", "y"])!.edits);
  expect(p.clips.length).toBe(1);
  expect(p.clips[0]).toMatchObject({ id: "c", fadeIn: 1, fadeOut: 1 });
  expect(dropEdits(p, { kind: "fade", id: "in" }, mainTrack(p), 20, ["x", "y"])).toBeNull();
});

test("an effect dropped on an empty track above a video, or clicked, goes inside the video", () => {
  let p = withClip();
  p = applyEdit(p, { type: "addTrack", trackId: "above" });
  const done = dropEdits(p, { kind: "effect", id: "punch" }, "above", 3, ["x", "y"])!;
  expect(done.edits).toEqual([{ type: "updateClip", clipId: "c", patch: { effect: "punch", effectStrength: undefined, effectSpeed: undefined } }]);
  // Clicked (no track), and dropped around the tracks: the same.
  expect(dropEdits(p, { kind: "filter", id: "noir" }, undefined, 3, ["x", "y"])!.select).toBe("c");
  expect(dropEdits(p, { kind: "filter", id: "noir" }, null, 3, ["x", "y"])!.select).toBe("c");
});

test("the preview draws blocks the way the export does", () => {
  let p = withClip();
  // Blocks after the video (over it they would go inside it).
  const T = 12;
  p = run(p, dropEdits(p, { kind: "filter", id: "sepia" }, undefined, T, ["f", "x"])!.edits);
  p = run(p, dropEdits(p, { kind: "effect", id: "fade-in" }, undefined, T, ["a", "x"])!.edits);
  p = run(p, dropEdits(p, { kind: "effect", id: "mirror" }, undefined, T, ["m", "x"])!.edits);
  const blocks = ["f", "a", "m"].map((id) => p.clips.find((c) => c.id === id)!);
  const style = blocksStyle(blocks, T + 2.5, 1000);
  expect(style.filter).toBe("sepia(1)");
  expect(style.mirror).toBe(true);
  // Halfway through a 5 s fade from black: half black.
  expect(style.layers).toEqual([{ color: "#000", opacity: 0.5 }]);

  // Zoom punch peaks at u = 0.1 s (scale 1.2); cinema bars on 16:9 cover ~12.8% top and bottom mid-block.
  p = run(p, dropEdits(p, { kind: "effect", id: "punch" }, undefined, T, ["p", "x"])!.edits);
  p = run(p, dropEdits(p, { kind: "effect", id: "bars" }, undefined, T, ["b", "x"])!.edits);
  const punch = p.clips.find((c) => c.id === "p")!;
  const bars = p.clips.find((c) => c.id === "b")!;
  expect(blocksStyle([punch], T + 0.1, 1920, 1080).transform).toBe("translate(0%, 0%) scale(1.2)");
  expect(blocksStyle([bars], T + 1.5, 1920, 1080).bars).toBeCloseTo(0.128, 3);
});

test("tracks are called Track 1, Track 2… from the top", () => {
  const p = withClip();
  expect(p.tracks.map((t) => trackLabel(p, t))).toEqual(p.tracks.map((_, i) => `Track ${i + 1}`));
});

test("a pasted clip lands at the playhead, and a replaced one keeps its place", () => {
  let p = withClip();
  const clip = p.clips.find((c) => c.id === "c")!;
  p = applyEdit(p, { type: "pasteClip", clip, newClipId: "copy", at: 3 });
  const copy = p.clips.find((c) => c.id === "copy")!;
  // Like dropped media, the copy goes in at the playhead; the clip is there, so on a track above.
  expect([copy.start, copy.in, copy.out]).toEqual([3, 0, 10]);
  expect(copy.trackId).not.toBe(clip.trackId);
  expect(p.clips.find((c) => c.id === "c")!.start).toBe(0);
  // A clip whose media was removed can't be pasted.
  expect(applyEdit(p, { type: "pasteClip", clip: { ...clip, mediaId: "gone" }, newClipId: "x", at: 0 })).toBe(p);

  const longer = mediaFromSource({ ...video, url: "C:\\long.mp4", duration: 60 });
  const shorter = mediaFromSource({ ...video, url: "C:\\short.mp4", duration: 4 });
  p = run(p, [
    { type: "importMedia", item: longer },
    { type: "importMedia", item: shorter },
    { type: "replaceClipMedia", clipId: "c", mediaId: longer.id },
  ]);
  expect(p.clips.find((c) => c.id === "c")).toMatchObject({ mediaId: longer.id, start: 0, in: 0, out: 10 });
  // A shorter file gives what it has.
  p = applyEdit(p, { type: "replaceClipMedia", clipId: "c", mediaId: shorter.id });
  expect(p.clips.find((c) => c.id === "c")).toMatchObject({ mediaId: shorter.id, in: 0, out: 4 });
});

test("removing a colour takes the green screen away and keeps skin, white and other colours", () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const line = keyLine({ color: "#00b140", strength: 50, softness: 20 })!;
  const alpha = (hex: string) => keyedAlpha(line, ...rgb(hex));
  expect(alpha("#00b140")).toBe(0);
  // A darker and a lighter part of the same screen go too.
  expect(alpha("#0a8a35")).toBe(0);
  expect(alpha("#4fd77a")).toBeLessThan(0.2);
  for (const kept of ["#e0ac69", "#ffffff", "#000000", "#808080", "#d81e3a", "#2b4a9b"]) expect(alpha(kept)).toBe(1);
  // Grey has no hue to remove.
  expect(keyLine({ color: "#808080", strength: 50, softness: 20 })).toBeNull();
  expect(keyLine({ color: "green", strength: 50, softness: 20 })).toBeNull();
});

test("Enhance adds its steps before the Adjust sliders", () => {
  expect(adjustSteps({ enhance: 1, brightness: 20 })).toEqual([...ENHANCE, ["brightness", 1.1]]);
  expect(adjustSteps({ enhance: 0 })).toEqual([]);
});

test("every filter and Image editor preset stays within what the export draws (project.rs look_filter)", async () => {
  const { LOOKS, PRESET_TABS } = await import("../src/project/effects");
  const range: Record<string, [number, number]> = {
    grayscale: [0, 1], sepia: [0, 1], invert: [0, 1], posterize: [0, 1], sharpen: [0, 1],
    saturate: [0, 2], brightness: [0, 2], contrast: [0, 3], "hue-rotate": [-180, 180],
    warmth: [-1, 1], exposure: [-1, 1], highlights: [-1, 1], shadows: [-1, 1],
  };
  for (const look of LOOKS)
    for (const amount of [1, 0.5, 0])
      for (const [op, v] of lookSteps(look.id, amount)) {
        const [lo, hi] = range[op];
        expect(v >= lo && v <= hi, `${look.id} ${op} ${v}`).toBe(true);
      }
  // Every preset tile names a look that exists.
  for (const tab of PRESET_TABS) for (const id of tab.looks) expect(LOOKS.some((l) => l.id === id)).toBe(true);
});

test("Whites and Blacks move white and black themselves, never folding a tone back", () => {
  for (const op of ["whites", "blacks"] as const) {
    for (const v of [-1, -0.5, 0.5, 1]) {
      let last = -1;
      for (let i = 0; i <= 32; i++) {
        const y = toneCurve(op, v, i / 32);
        expect(y).toBeGreaterThanOrEqual(last);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        last = y;
      }
    }
  }
  // Whites leaves black alone and pulls white down; Blacks leaves white alone and lifts black.
  expect(toneCurve("whites", -1, 0)).toBe(0);
  expect(toneCurve("whites", -1, 1)).toBeCloseTo(0.7, 6);
  expect(toneCurve("blacks", 1, 1)).toBe(1);
  expect(toneCurve("blacks", 1, 0)).toBeCloseTo(0.3, 6);
});

test("the Image editor's Hue and Tint become a hue turn and the tint filter", () => {
  expect(adjustSteps({ hue: 50 })).toEqual([["hue-rotate", 90]]);
  expect(stepsFilter(adjustSteps({ tint: -40, whites: 20 }))).toBe("url(#whites-20) url(#tint--40)");
});

test("Auto stretches a flat photo to black and white and leaves a full-range one alone", () => {
  // Greys from 0.2 to 0.8, dull: Blacks and Whites take its ends to black and white, a little colour.
  const flat = autoAdjust({ dark: 0.2, bright: 0.8, mean: 0.5, colour: 0.1 });
  expect(flat.saturation).toBe(15);
  expect(toneCurve("blacks", flat.blacks! / 100, 0.2)).toBeLessThan(0.03);
  expect(toneCurve("whites", flat.whites! / 100, 0.8)).toBeGreaterThan(0.97);
  expect(flat.exposure).toBeUndefined();
  // A dark photo is brightened; a full-range, colourful one needs nothing.
  expect(autoAdjust({ dark: 0, bright: 1, mean: 0.25, colour: 0.4 }).exposure).toBeGreaterThan(0);
  expect(autoAdjust({ dark: 0.01, bright: 0.99, mean: 0.5, colour: 0.3 })).toEqual({});
});

test("vibrance and clarity: steps, their filters, clarity's blur sized to the layer", () => {
  // Clarity with the tones (before the colours), Vibrance after Saturation.
  expect(adjustSteps({ vibrance: 40, clarity: -20, saturation: 10 })).toEqual([["clarity", -0.2], ["saturate", 1.1], ["vibrance", 0.4]]);
  // The blur is 2% of the layer's width: the screen's box and the saved picture's each get their own filter.
  expect(stepsFilter(adjustSteps({ clarity: 50 }), 800)).toBe("url(#clarity-50-16.0)");
  expect(stepsFilter(adjustSteps({ clarity: 50 }), 3200)).toBe("url(#clarity-50-64.0)");
  expect(blocksStyle([{ adjust: { clarity: 50 } } as never], 0, 400).filter).toBe("url(#clarity-50-8.0)");
  const defs = clarityDefs("url(#clarity-50-16.0) url(#vibrance-20) url(#clarity-50-16.0) url(#clarity--30-4.5)");
  expect(defs.match(/<filter /g)).toHaveLength(2);
  expect(defs).toContain('id="clarity-50-16.0"');
  expect(defs).toContain('stdDeviation="16.0"');
  expect(defs).toContain('k2="1.3" k3="-0.3"');
  expect(defs).toContain('k2="0.82" k3="0.18"');
  expect(clarityDefs(undefined)).toBe("");
  // Vibrance: drawn by the page's Adjust filters, a saturated copy weighed in.
  const vib = stepDefs(adjustSteps({ vibrance: 40 }));
  expect(vib).toContain('id="vibrance-40"');
  expect(vib).toContain('type="saturate" values="1.4"');
});

test("a LUT is a filter: named by itself, a step for the export, left out of the page's CSS", () => {
  const look = "lut:0123456789abcdef:Made up: warm" as const;
  expect([lookLabel(look), lookLabel("bw"), lookLabel(undefined)]).toEqual(["Made up: warm", "Black & white", undefined]);
  const steps = colourSteps({ look, lookAmount: 0.4, adjust: { contrast: 20 } });
  expect(steps).toEqual([[look, 0.4], ["contrast", 1.1]]);
  expect(stepsFilter(steps)).toBe("contrast(1.1)");
  expect(stepsFilter(lookSteps(look))).toBeUndefined();
  expect([lastLut(steps), lastLut([["sepia", 1]])]).toEqual([0, -1]);
});

test("Film burn, Broken signal and Motion blur: their numbers, and every effect offered is one the export draws", () => {
  const block = (effect: Clip["effect"], patch: Partial<Clip> = {}) => ({ ...withClip().clips[0], mediaId: undefined, start: 0, in: 0, out: 5, effect, ...patch }) as Clip;
  // Film burn: light only (black adds nothing), reddest first, none at Strength 0.
  const burn = filmBurn(1.6, 1, 1);
  expect(burn.length).toBe(BURN_SIZE[0] * BURN_SIZE[1] * 4);
  expect(Math.max(...burn.filter((_, i) => i % 4 === 0))).toBeGreaterThan(200);
  for (let i = 0; i < burn.length; i += 4) expect(burn[i] >= burn[i + 1] && burn[i + 1] >= burn[i + 2]).toBe(true);
  expect(filmBurn(1.6, 0, 1).every((v, i) => v === (i % 4 === 3 ? 255 : 0))).toBe(true);
  expect(blocksStyle([block("film-burn", { effectSpeed: 2 })], 1.5, 1000).layers).toEqual([{ color: "none", opacity: 1, blend: "screen", burn: [1.5, 1, 2] }]);
  // Broken signal: torn from the start, new strips 12 times a second, resting now and then.
  const torn = (t: number) => blocksStyle([block("tear")], t, 1000).filter;
  expect([torn(0), torn(0.08), torn(0.09)]).toEqual(["url(#tear-0-50)", "url(#tear-0-50)", "url(#tear-1-50)"]);
  const rests = Array.from({ length: 60 }, (_, n) => torn(n / 12)).filter((f) => !f).length;
  expect(rests).toBeGreaterThan(8);
  expect(rests).toBeLessThan(35);
  expect(tearDefs(torn(0)).match(/<feOffset in="p"/g)?.length).toBe(5);
  expect(tearDefs(undefined)).toBe("");
  // Kaleidoscope: one colour in each copy. Lens distort: bent by a map made for the picture's shape.
  const drawn = (effect: Clip["effect"], width: number, height: number) => splitDefs(blocksStyle([block(effect)], 1, width, height).filter);
  expect(drawn("kaleidoscope", 1000, 500).match(/<feOffset [^/]*/g)).toEqual(['<feOffset dx="-0.035" dy="-0.035" result="r1"', '<feOffset dx="0" dy="0.035" result="g1"', '<feOffset dx="0.035" dy="-0.035" result="b1"']);
  expect(drawn("lens-distort", 1000, 500)).toContain('id="lens-50-200"');
  // Red (across) and green (down) of the map at the middle, the right edge's middle and the bottom right corner.
  const map = (shape: number) => Uint8Array.from(atob(lensMap(shape).split(",")[1]), (c) => c.charCodeAt(0));
  const at = (shape: number, x: number, y: number) => [...map(shape).slice(54 + 3 * ((63 - y) * 64 + x) + 1, 54 + 3 * ((63 - y) * 64 + x) + 3)].reverse();
  expect(at(2, 32, 32)).toEqual([128, 128]);
  expect(at(2, 63, 32)[0]).toBeGreaterThan(190);
  expect(at(2, 63, 63)[1]).toBeGreaterThan(at(2, 63, 32)[1]);
  expect(at(2, 0, 0).every((v, i) => Math.abs(v + at(2, 63, 63)[i] - 255) <= 1)).toBe(true);
  // Motion blur: as much kept from frame to frame as the export's `trail`, nothing at Strength 0.
  expect(trailKept(1)).toBeCloseTo(0.7143, 4);
  expect(trailKept(0)).toBe(0);
  const rust = readFileSync("src-tauri/src/project.rs", "utf8");
  for (const e of PICTURE_EFFECTS) if (e.category !== "still") expect(rust).toContain(`        "${e.id}" => `);
});
