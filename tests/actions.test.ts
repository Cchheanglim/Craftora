import { expect, test } from "bun:test";
import { applyEdit, voiceTrack } from "../src/project/actions";
import { captionLines, emptyProject, mainTrack, mediaFromSource, sameFormat, soundFadeAt, trackOrder, transitionGain, transitionMix, upgradeProject, type Project, type Transition } from "../src/project/model";
import type { MediaSource } from "../src/types";

const source = (kind: "video" | "audio" | "image"): MediaSource => ({
  url: `C:\\${kind}.file`,
  title: kind,
  uploader: "",
  duration: 10,
  local: true,
  previewUrl: "",
  image: kind === "image",
  streams: [{ id: `local:${kind}`, kind: kind === "audio" ? "audio" : "video", label: "", detail: "", sizeMb: 1 }],
});

/** A project with one clip of `kind` on the track it lands on, then moved to a new track "top". */
function moved(kind: "video" | "audio" | "image"): string | undefined {
  const media = mediaFromSource(source(kind));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addTrack", trackId: "top" });
  p = applyEdit(p, { type: "moveClip", clipId: "c", trackId: "top", start: 0 });
  return p.clips.find((c) => c.id === "c")?.trackId;
}

test("a file is called by its whole name, and a copy Craftora made of one by the name it came with", () => {
  expect(mediaFromSource({ ...source("image"), url: "C:\\photos\\lake.png", title: "lake" }).name).toBe("lake.png");
  expect(mediaFromSource({ ...source("image"), url: "C:\\data\\com.cchheanglim.craftora\\cutouts\\cutout-0a1b.png", title: "lake" }).name).toBe("lake");
});

test("the export quality survives a site listing it under another format", () => {
  const read = (ids: string[]): MediaSource => ({
    ...source("video"),
    streams: ids.map((id, i) => ({ id, kind: "video", label: ["1080p · 24 fps", "720p · 24 fps"][i], detail: "", sizeMb: 1 })),
  });
  const first = read(["137+bestaudio/137", "136+bestaudio/136"]);
  expect(sameFormat("137+bestaudio/137", first, read(["270+bestaudio/270", "232+bestaudio/232"]))).toBe("270+bestaudio/270");
  expect(sameFormat("136+bestaudio/136", first, read(["137+bestaudio/137", "136+bestaudio/136"]))).toBe("136+bestaudio/136");
  // That quality is gone, or the old id is known nowhere (saved before the fix): the usual 1080p.
  expect(sameFormat("136+bestaudio/136", first, read(["270+bestaudio/270"]))).toBe("270+bestaudio/270");
  expect(sameFormat("999+bestaudio/999", first, read(["270+bestaudio/270", "232+bestaudio/232"]))).toBe("270+bestaudio/270");
  // A sound-only link has no video format to keep.
  expect(sameFormat("", first, { ...first, streams: [] })).toBe("");
});

test("captions drop the >> that marks a new speaker", () => {
  const line = (text: string) => ({ start: 0, end: 1, text });
  const shown = captionLines([line(">> I don't understand, Mr. Krabs."), line("Me? >> Yes, you!"), line("Hi\n>>Bye"), line(">>")]);
  expect(shown.map((c) => c.text)).toEqual(["I don't understand, Mr. Krabs.", "Me? Yes, you!", "Hi\nBye"]);
  // Arrows inside words stay.
  expect(captionLines([line("a->b, c>>d")])[0].text).toBe("a->b, c>>d");
});

test("a wrong name is fixed in every caption, or in just the line retyped", () => {
  const media = { ...mediaFromSource(source("video")), captions: { label: "English", lines: [
    { start: 0, end: 2, text: ">> Mr. Crabs! Mr. crabs?" },
    { start: 2, end: 4, text: "Me? >> Yes, Mr. Crabs." },
  ] } };
  const p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  const texts = (q: Project) => q.media[0].captions!.lines.map((c) => c.text);
  // Every caption, whatever the case; a "$" in the new name stays as typed.
  expect(texts(applyEdit(p, { type: "editCaptions", find: "mr. crabs", replace: "Mr. Krab$" }))).toEqual([">> Mr. Krab$! Mr. Krab$?", "Me? >> Yes, Mr. Krab$."]);
  // One line, as the Transcript shows it (no speaker marks); the other line is untouched.
  const one = applyEdit(p, { type: "editCaptions", find: "Me? Yes, Mr. Crabs.", replace: "Me? Yes, SpongeBob.", line: { mediaId: media.id, at: 3 } });
  expect(texts(one)).toEqual([">> Mr. Crabs! Mr. crabs?", "Me? Yes, SpongeBob."]);
});

test("a new edit starts with one track, and any clip moves onto any track", () => {
  expect(emptyProject().tracks.length).toBe(1);
  expect(moved("video")).toBe("top");
  expect(moved("audio")).toBe("top");
  expect(moved("image")).toBe("top");
});

test("a video goes on the main track, sound on a track below it, text on one above it", () => {
  const video = mediaFromSource(source("video"));
  const music = mediaFromSource(source("audio"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: video });
  p = applyEdit(p, { type: "importMedia", item: music });
  p = applyEdit(p, { type: "addClip", clipId: "v", mediaId: video.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "m", mediaId: music.id, at: 0 });
  p = applyEdit(p, { type: "addText", clipId: "t", at: 0 });
  const row = (id: string) => p.tracks.findIndex((t) => t.id === p.clips.find((c) => c.id === id)?.trackId);
  expect(p.tracks[row("v")]).toBe(mainTrack(p));
  expect(row("m")).toBeGreaterThan(row("v"));
  expect(row("t")).toBeLessThan(row("v"));
});

test("tracks start without the magnet: a clip on the main track moves where it's dropped", () => {
  const video = mediaFromSource(source("video"));
  const music = mediaFromSource(source("audio"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: video });
  p = applyEdit(p, { type: "importMedia", item: music });
  // Music first: it goes on a track below, and the empty one above stays the main track.
  p = applyEdit(p, { type: "addClip", clipId: "m", mediaId: music.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "v", mediaId: video.id });
  const v = () => p.clips.find((c) => c.id === "v")!;
  expect(p.tracks.every((t) => !t.magnetic)).toBe(true);
  expect(v().trackId).toBe(mainTrack(p).id);
  expect(p.tracks.findIndex((t) => t.id === p.clips.find((c) => c.id === "m")?.trackId)).toBeGreaterThan(p.tracks.indexOf(mainTrack(p)));
  p = applyEdit(p, { type: "moveClip", clipId: "v", start: 3 });
  expect(v().start).toBe(3);
  expect(v().trackId).toBe(mainTrack(p).id);
});

test("a muted track is silent in the export; a hidden one keeps its sound", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const media = mediaFromSource(source("audio"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const trackId = p.clips[0].trackId;
  const settings = { output: "audio", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" } as const;
  const volumes = (q: Project) => {
    const plan = planExport(q, settings);
    return plan.kind === "render" && plan.spec.clips.map((c) => c.volume);
  };
  expect(volumes(applyEdit(p, { type: "updateTrack", trackId, patch: { hidden: true } }))).toEqual([1]);
  expect(volumes(applyEdit(p, { type: "setTrackMuted", trackId, muted: true }))).toEqual([0]);
  // A project saved when an audio track's eye turned it off: that track is now muted.
  const old = { ...p, tracks: [{ id: trackId, kind: "audio", name: "Audio 1", hidden: true }] } as unknown as Project;
  expect(upgradeProject(old).tracks[0]).toEqual({ id: trackId, name: "Audio 1", muted: true, hidden: undefined });
});

test("a picture that fills the frame is rendered, not copied as it is", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "vertical", quality: "fast" } as const;
  const copy = planExport(p, settings);
  expect(copy.kind).toBe("simple");
  // A file from this PC: the whole 1 MB file is copied.
  expect(copy.kind === "simple" && copy.sizeMb).toBe(1);
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { fill: true } });
  const plan = planExport(p, settings);
  expect(plan.kind).toBe("render");
  expect(plan.kind === "render" && plan.spec.clips[0].fill).toBe(true);

  // A filter, Enhance or a removed colour inside the clip is drawn too (they used to be copied away).
  const one = applyEdit(applyEdit(p, { type: "updateClip", clipId: "c", patch: { fill: false } }), { type: "updateClip", clipId: "c", patch: { look: "noir" } });
  expect(planExport(one, settings).kind).toBe("render");
  const enhanced = applyEdit(one, { type: "updateClip", clipId: "c", patch: { look: undefined, adjust: { enhance: 1 } } });
  expect(planExport(enhanced, settings).kind).toBe("render");
  const keyed = applyEdit(enhanced, { type: "updateClip", clipId: "c", patch: { adjust: {}, chroma: { color: "#00b140", strength: 50, softness: 20 } } });
  const keyedPlan = planExport(keyed, settings);
  expect(keyedPlan.kind === "render" && keyedPlan.spec.clips[0].key?.length).toBe(5);
  // Reduce noise changes the sound: rendered, and the export gets it.
  const cleaned = planExport(applyEdit(p, { type: "updateClip", clipId: "c", patch: { fill: false, denoise: true } }), settings);
  expect(cleaned.kind === "render" && cleaned.spec.clips[0].denoise).toBe(true);
  // Keyframes, a free turn or see-through are drawn too (a copy would drop them).
  const plain = applyEdit(p, { type: "updateClip", clipId: "c", patch: { fill: false } });
  expect(planExport(plain, settings).kind).toBe("simple");
  for (const patch of [{ keys: { size: [{ t: 0, v: 1 }, { t: 2, v: 0.5 }] } }, { angle: 10 }, { opacity: 0.5 }]) {
    expect(planExport(applyEdit(plain, { type: "updateClip", clipId: "c", patch }), settings).kind).toBe("render");
  }
});

test("duplicating a clip places the copy right after it on magnetic and free tracks", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c1", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "c2", mediaId: media.id, at: 10 });
  p = applyEdit(p, { type: "duplicateClip", clipId: "c1", newClipId: "copy" });
  expect(p.clips.find((c) => c.id === "copy")?.start).toBe(10);
  expect(p.clips.find((c) => c.id === "c2")?.start).toBe(20);

  p = applyEdit(p, { type: "addText", clipId: "t1", at: 2, text: "Hi" });
  p = applyEdit(p, { type: "duplicateClip", clipId: "t1", newClipId: "t2" });
  expect(p.clips.find((c) => c.id === "t2")?.start).toBe(5);
});

test("delete and close gap moves what comes after on that track back, keeping gaps and transitions", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  for (const [id, at] of [["a", 0], ["b", 10], ["c", 20], ["d", 33]] as const) p = applyEdit(p, { type: "addClip", clipId: id, mediaId: media.id, at });
  p = applyEdit(p, { type: "setTransition", clipId: "c", transition: { kind: "crossfade", duration: 1 } });
  p = applyEdit(p, { type: "addText", clipId: "t", at: 15, text: "Hi" });
  const start = (q: Project, id: string) => q.clips.find((c) => c.id === id)?.start;
  expect(start(p, "c")).toBe(19);
  // c ran into b by its 1 s transition: now into a. d keeps its 4 s gap; the text on its own track stays.
  const q = applyEdit(p, { type: "deleteClip", clipId: "b", closeGap: true });
  expect([start(q, "a"), start(q, "c"), start(q, "d"), start(q, "t")]).toEqual([0, 9, 23, 15]);
  expect(q.clips.find((c) => c.id === "c")?.transition?.kind).toBe("crossfade");
  // Plain Delete leaves the gap.
  expect(start(applyEdit(p, { type: "deleteClip", clipId: "b" }), "c")).toBe(19);
});

test("cutting silences, splitting by chapters, and muting a track update the timeline", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const media = mediaFromSource({
    ...source("video"),
    chapters: [
      { title: "Intro", start: 0, end: 4 },
      { title: "Main", start: 4, end: 10 },
    ],
  });
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c1", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "splitByChapters", clipId: "c1" });
  expect(p.clips.length).toBe(2);
  expect(p.clips[0].out).toBe(4);
  expect(p.clips[1].in).toBe(4);

  p = applyEdit(p, { type: "cutSilences", clipId: p.clips[1].id, ranges: [[5, 7]] });
  expect(p.clips.length).toBe(3);

  p = applyEdit(p, { type: "setTrackMuted", trackId: p.clips[0].trackId, muted: true });
  const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" } as const;
  const plan = planExport(p, settings);
  expect(plan.kind === "render" && plan.spec.clips.every((c) => c.volume === 0)).toBe(true);
});

test("an image clip can be extended to any duration on the timeline", () => {
  const media = mediaFromSource(source("image"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "img", mediaId: media.id, at: 0 });
  expect(p.clips[0].out).toBe(5);
  p = applyEdit(p, { type: "trimClip", clipId: "img", edge: "end", time: 25 });
  expect(p.clips[0].out).toBe(25);
});

test("a picture added with a length fits a gap of that length on its track (freeze frame)", () => {
  const video = mediaFromSource(source("video"));
  const still = mediaFromSource(source("image"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: video });
  p = applyEdit(p, { type: "importMedia", item: still });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: video.id, at: 0 });
  const track = p.clips[0].trackId;
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: video.id, trackId: track, at: 13 });
  // A 3 s gap from 10 s: a 3 s still goes in it, on the same track.
  p = applyEdit(p, { type: "addClip", clipId: "s", mediaId: still.id, trackId: track, at: 10, length: 3 });
  expect(p.clips.find((c) => c.id === "s")).toMatchObject({ trackId: track, start: 10, out: 3 });
});

test("a link that must download first can't export until it's on this PC", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const media = mediaFromSource({ ...source("video"), url: "https://shop.example/v.m3u8", local: false, downloadFirst: true });
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "landscape", quality: "fast" } as const;
  expect(planExport(p, settings).kind).toBe("empty");
  p = { ...p, media: p.media.map((m) => ({ ...m, source: { ...source("video"), duration: m.source.duration } })) };
  expect(planExport(p, settings).kind).not.toBe("empty");
});

test("the media library remembers files on this PC, newest first, and keeps starred ones", async () => {
  const { withImported } = await import("../src/project/model");
  const LIBRARY_LIMIT = 5;
  const video = mediaFromSource({ ...source("video"), url: String.raw`C:\clips\beach.mp4` });
  const link = mediaFromSource({ ...source("video"), url: "https://example.com/v", local: false });
  const once = withImported([], [video, link], LIBRARY_LIMIT, 1);
  expect(once.map((e) => [e.name, e.kind])).toEqual([["beach.mp4", "video"]]);
  expect(withImported(once, [video], LIBRARY_LIMIT, 2)).toBe(once); // nothing new: the same list
  const cutout = mediaFromSource({ ...source("image"), url: String.raw`C:\Users\a\AppData\Roaming\com.cchheanglim.craftora\cutouts\3f2a.png` });
  expect(withImported(once, [cutout], LIBRARY_LIMIT, 2)).toBe(once); // Craftora's own working files stay out
  const full = Array.from({ length: LIBRARY_LIMIT }, (_, i) => ({ path: `C:/old${i}.mp4`, name: `old${i}.mp4`, kind: "video" as const, duration: 1, addedAt: 0, saved: i === LIBRARY_LIMIT - 1 }));
  const after = withImported(full, [video], LIBRARY_LIMIT, 3);
  expect(after.length).toBe(LIBRARY_LIMIT);
  expect(after[0].name).toBe("beach.mp4");
  expect(after.some((e) => e.saved)).toBe(true); // the starred oldest one stays
  const gif = mediaFromSource({ ...source("image"), url: String.raw`C:\clips\wave.gif`, animated: 1.5 });
  const withGif = withImported([], [gif], LIBRARY_LIMIT, 1);
  expect(withGif[0]).toMatchObject({ name: "wave.gif", kind: "image", animated: 1.5 });
  expect(withImported([{ ...withGif[0], animated: undefined }], [gif], LIBRARY_LIMIT, 2)[0].animated).toBe(1.5);
});

test("captions go on a new Captions track, lined up with each clip after cuts and speed changes", () => {
  const lines = [
    { start: 1, end: 3, text: "hello" },
    { start: 6, end: 8, text: "goodbye" },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "English", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "d", at: 5 });
  p = applyEdit(p, { type: "setSpeed", clipId: "d", speed: 2 });
  p = applyEdit(p, { type: "addCaptions", mediaId: media.id, trackId: "cap" });
  expect(p.tracks.find((t) => t.id === "cap")?.name).toBe("Captions");
  const added = p.clips.filter((c) => c.trackId === "cap").map((c) => [c.text, c.start, c.out]);
  // "goodbye" (media 6-8) sits in clip d (media 5-10 from timeline 5, twice as fast): 5.5 for 1 s.
  expect(added).toEqual([
    ["hello", 1, 2],
    ["goodbye", 5.5, 1],
  ]);
});

test("speakers show as colours, a dash where the speaker changes, a name in front, or not at all", async () => {
  const { withShownCaptions } = await import("../src/project/actions");
  const lines = [
    { start: 1, end: 2, text: "Where were you?", speaker: 1 },
    { start: 2, end: 3, text: "At work.", speaker: 2 },
    { start: 3, end: 4, text: "Really?", speaker: 1 },
    { start: 4, end: 5, text: "Yes.", speaker: 2 },
    { start: 5, end: 6, text: "Fine.", speaker: 2 },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "Spoken", lines, speakers: ["Capri"] } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const shown = () => withShownCaptions(p).clips.filter((c) => c.text).map((c) => [c.text, c.color]);
  // Colours at first: speaker 1 keeps the captions' colour, speaker 2 gets the first of the others.
  expect(shown().slice(0, 2)).toEqual([["Where were you?", "#ffffff"], ["At work.", "#ffd400"]]);
  // A colour picked for a speaker.
  p = { ...p, media: p.media.map((m) => ({ ...m, captions: { ...m.captions!, colours: ["", "#5ce1ff"] } })) };
  expect(shown()[1]).toEqual(["At work.", "#5ce1ff"]);
  p = applyEdit(p, { type: "layoutCaptions", patch: { speakers: "dash" } });
  expect(shown().map((s) => s[0])).toEqual(["Where were you?", "- At work.", "- Really?", "- Yes.", "Fine."]);
  expect(new Set(shown().map((s) => s[1]))).toEqual(new Set(["#ffffff"]));
  // Names: an unnamed speaker is "Speaker 2".
  p = applyEdit(p, { type: "layoutCaptions", patch: { speakers: "names" } });
  expect(shown().slice(0, 2).map((s) => s[0])).toEqual(["Capri: Where were you?", "Speaker 2: At work."]);
  // Off: plain captions.
  p = applyEdit(p, { type: "layoutCaptions", patch: { speakers: "off" } });
  expect(shown()).toEqual(lines.map((l) => [l.text, "#ffffff"]));
  // On the timeline, a speaker's colour follows the captions' colour when it changes.
  p = applyEdit(p, { type: "layoutCaptions", patch: { speakers: "colours" } });
  p = applyEdit(p, { type: "addCaptions", mediaId: media.id, trackId: "cap" });
  p = applyEdit(p, { type: "layoutCaptions", patch: { color: "#ffd400" } });
  expect(p.clips.filter((c) => c.trackId === "cap").slice(0, 2).map((c) => c.color)).toEqual(["#ffd400", "#5ce1ff"]);
  expect(p.clips.find((c) => c.trackId === "cap")).not.toHaveProperty("speakers");
});

test("a voice's sounds show as captions", async () => {
  const { withShownCaptions } = await import("../src/project/actions");
  const lines = [
    { start: 1, end: 2, text: "Stop it!" },
    { start: 2, end: 3, text: "(giggles)" },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "Spoken", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const shown = () => withShownCaptions(p).clips.filter((c) => c.text).map((c) => c.text);
  expect(shown()).toEqual(["Stop it!", "(giggles)"]);
});

test("one caption line can have its own font and look, over the captions' look", async () => {
  const { withShownCaptions } = await import("../src/project/actions");
  const lines = [
    { start: 1, end: 2, text: "First" },
    { start: 2, end: 3, text: "Second" },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "Spoken", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "layoutCaptions", patch: { font: "bebas-neue", edge: "outline" } });
  // Any moment of the line picks it (a long line shows in pieces).
  p = applyEdit(p, { type: "styleCaption", mediaId: media.id, at: 2.5, look: { font: "anton", color: "#ffd400", edge: undefined } });
  const shown = () => withShownCaptions(p).clips.filter((c) => c.text).map((c) => [c.text, c.font, c.color, c.edge]);
  expect(shown()).toEqual([
    ["First", "bebas-neue", "#ffffff", "outline"],
    ["Second", "anton", "#ffd400", undefined],
  ]);
  // Back to the captions' look.
  p = applyEdit(p, { type: "styleCaption", mediaId: media.id, at: 2, look: null });
  expect(shown()[1]).toEqual(["Second", "bebas-neue", "#ffffff", "outline"]);
});

test("shown captions go into the export, at the chosen place, until they're on the timeline", async () => {
  const { withShownCaptions } = await import("../src/project/actions");
  const media = { ...mediaFromSource(source("video")), captions: { label: "English", lines: [{ start: 1, end: 3, text: "hello" }] } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const shown = withShownCaptions(p);
  expect(shown.clips.filter((c) => c.text === "hello").map((c) => c.y)).toEqual([0.9]);
  p = applyEdit(p, { type: "layoutCaptions", patch: { y: 0.08 } });
  p = applyEdit(p, { type: "layoutCaptions", patch: { x: 0.2, size: 0.1 } });
  expect(withShownCaptions(p).clips.find((c) => c.text === "hello")).toMatchObject({ x: 0.2, y: 0.08, size: 0.1 });
  // On the timeline: they move with the choice, and nothing is added twice.
  p = applyEdit(p, { type: "addCaptions", mediaId: media.id, trackId: "cap" });
  p = applyEdit(p, { type: "layoutCaptions", patch: { y: 0.5 } });
  expect(p.clips.find((c) => c.trackId === "cap")).toMatchObject({ x: 0.2, y: 0.5, size: 0.1 });
  expect(withShownCaptions(p)).toBe(p);
});

test("exported text wraps at whole words to fit the frame", async () => {
  const { wrapText } = await import("../src/project/model");
  expect(wrapText("Welcome to the shop. Today we are looking at a new camera.", 30)).toBe("Welcome to the shop. Today we\nare looking at a new camera.");
  expect(wrapText("short", 30)).toBe("short");
  expect(wrapText("one\ntwo", 30)).toBe("one\ntwo");
});

test("a wide library font wraps sooner, a narrow one later, Windows' fonts as before", async () => {
  const { textLines } = await import("../src/project/model");
  const frame = { width: 1920, height: 1080 };
  const text = "Welcome to the shop: today we are looking at a brand new camera for travel videos";
  const longest = (font?: string) => Math.max(...textLines(text, 0.08, frame, font).split("\n").map((l) => l.length));
  expect(textLines(text, 0.08, frame, "arial")).toBe(textLines(text, 0.08, frame));
  expect(longest("bowlby-one")).toBeLessThan(longest());
  expect(longest("bebas-neue")).toBeGreaterThan(longest());
});

test("long caption lines become two-line pieces at whole words, timed by length", async () => {
  const { readableCaptions, CAPTION_CHARS } = await import("../src/project/model");
  const english = "After the war the gods came down to the mountain and asked who would guard the gate, and the monkey king answered that he would do it alone if they let him keep his staff.";
  const khmer = "បន្ទាប់ពីវគ្គមុនមកទេវតាថៃដីងស៊ីហ្គឹងគឺបានចុះទៅកាន់ភ្នំហួរគហៅសូន្ធខុងឡើងមកកាន់ឋានសួរនិងទទួលតំណែងទេវតារួចគ្រាន់តែទៅដល់ភ្លាមអ៊ូខុងនឹងគឺបីសនឹងវ៉ៃគ្នាជាមួយនឹងសេនាការពារ";
  for (const text of [english, khmer]) {
    const pieces = readableCaptions([{ start: 10, end: 30, text }]);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.text.length).toBeLessThanOrEqual(CAPTION_CHARS);
    // Nothing lost, and the pieces fill the line's time without gaps.
    expect(pieces.map((p) => p.text).join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    expect(pieces[0].start).toBe(10);
    expect(pieces[pieces.length - 1].end).toBe(30);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].start).toBe(pieces[i - 1].end);
  }
  // Whole English words: no piece starts or ends inside one.
  for (const p of readableCaptions([{ start: 0, end: 9, text: english }])) expect(english.split(" ")).toEqual(expect.arrayContaining(p.text.split(" ")));
  // Short lines stay as they are.
  expect(readableCaptions([{ start: 1, end: 2, text: "Hello there" }])).toEqual([{ start: 1, end: 2, text: "Hello there" }]);
});

test("each wave bar shows the loudest moment in the stretch it stands for", async () => {
  const { peakBetween, clipPeaks } = await import("../src/project/model");
  // 10 bars a second over 2 seconds: quiet, with one loud moment at 1.5 s.
  const full = Array.from({ length: 20 }, (_, i) => (i === 15 ? 90 : 10));
  expect(peakBetween(full, 2, 0, 1)).toBe(10);
  expect(peakBetween(full, 2, 1, 2)).toBe(90);
  expect(peakBetween(full, 2, 2, 1)).toBe(90);
  const media = { ...mediaFromSource({ ...source("video"), duration: 2, peaks: full, peaksRate: 10 }) };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  // Two bars for the whole clip: the second holds the loud moment (one sample per bar would miss it).
  expect(clipPeaks(p.clips[0], p.media[0], 2)).toEqual([10, 90]);
});

test("the transcript follows the timeline, words are timed in their line, and picked words cut exactly", async () => {
  const { transcript, wordsOf, cutRanges, findSaid } = await import("../src/project/model");
  const lines = [
    { start: 0, end: 2, text: "Hello there" },
    { start: 4, end: 6, text: "Um the battery lasts" },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "English", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  // Starting the clip 1 s in (and moving it back to 0:00) moves every line 1 s earlier on the timeline.
  p = applyEdit(p, { type: "trimClip", clipId: "c", edge: "start", time: 1 });
  p = applyEdit(p, { type: "moveClip", clipId: "c", start: 0 });
  const said = transcript(p);
  expect(said.map((l) => [l.text, l.start])).toEqual([
    ["Hello there", 0],
    ["Um the battery lasts", 3],
  ]);
  const words = wordsOf(said[1]);
  expect(words.filter((w) => w.word).map((w) => w.text)).toEqual(["Um", "the", "battery", "lasts"]);
  const um = words[0];
  expect([um.start, um.end]).toEqual([4, 4.2]);
  // Search: whole words, any case and punctuation, phrases too; words cut from the timeline are left out.
  const both = [wordsOf({ ...said[0], text: "Um, the umbrella. UM" }), words];
  expect(findSaid(both, "um")).toEqual([[[0, 0]], [[0, 8]], [[1, 0]]]);
  expect(findSaid(both, "the battery")).toEqual([[[1, 2], [1, 4]]]);
  expect(findSaid(both, "um", (l, w) => !(l === 0 && w === 0))).toEqual([[[0, 8]], [[1, 0]]]);
  expect(findSaid(both, "  ")).toEqual([]);
  // Words with no space between them, found as they're typed; "apart" isn't "a part".
  const found = (text: string, query: string) => findSaid([wordsOf({ ...said[0], text })], query).map((m) => m.map(([, w]) => wordsOf({ ...said[0], text })[w].text));
  expect(found("A made-up, made up story", "made-up")).toEqual([["made", "up"]]);
  expect(found("A made-up, made up story", "made up")).toEqual([["made", "up"], ["made", "up"]]);
  expect(found("Take a part apart", "apart")).toEqual([["apart"]]);
  expect(found("ខ្ញុំញ៉ាំបាយ ខ្ញុំញ៉ាំបាយ", "ខ្ញុំញ៉ាំបាយ").length).toBe(2);
  // Khmer's vowels are marks: "ទឹក" (water) isn't "ទុក" (keep).
  expect(found("ទុក ទឹក", "ទឹក")).toEqual([["ទឹក"]]);
  // "Um" and the space after it join into one cut, which removes exactly that stretch.
  const ranges = cutRanges([
    { clipId: p.clips[0].id, start: um.start, end: um.end },
    { clipId: p.clips[0].id, start: words[1].start, end: words[2].start },
  ]).get(p.clips[0].id)!;
  expect(ranges).toEqual([[4, 4.3]]);
  p = applyEdit(p, { type: "cutSilences", clipId: p.clips[0].id, ranges, exact: true });
  const kept = p.clips.filter((c) => c.mediaId === media.id).map((c) => [c.in, c.out]);
  expect(kept).toEqual([
    [1, 4],
    [4.3, 10],
  ]);
});

test("whisper's own word times time the transcript's words, and the pieces of a long line", async () => {
  const { transcript, wordsOf, readableCaptions } = await import("../src/project/model");
  const lines = [{ start: 4, end: 6, text: "Um the battery lasts", words: [4.1, 4.6, 4.8, 5.5] }];
  const media = { ...mediaFromSource(source("video")), captions: { label: "Speech", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  const said = transcript(p);
  // Each word until the next starts (the space between takes none); the last until the line ends.
  const timed = (line: (typeof said)[number]) => wordsOf(line).filter((w) => w.word).map((w) => [w.text, w.start, w.end]);
  expect(timed(said[0])).toEqual([
    ["Um", 4.1, 4.6],
    ["the", 4.6, 4.8],
    ["battery", 4.8, 5.5],
    ["lasts", 5.5, 6],
  ]);
  // An edit that changes how many words there are: estimated by where they sit, as for a website's captions.
  expect(timed({ ...said[0], text: "Um the new battery lasts" })[0][1]).toBe(4);
  // A long line's pieces start at their own first words and keep their words' times.
  const text = "After the war the gods came down to the mountain and asked who would guard the gate, and the monkey king answered him";
  const words = text.split(" ").map((_, i) => 10 + i * 0.5);
  const pieces = readableCaptions([{ start: 10, end: 30, text, words }]);
  expect(pieces.length).toBe(2);
  const second = pieces[0].text.split(" ").length;
  expect([pieces[0].end, pieces[1].start, pieces[1].end]).toEqual([words[second], words[second], 30]);
  expect(pieces.flatMap((piece) => piece.words)).toEqual(words);
});

test("a reversed clip shows and says its captions last first, each reading forwards", async () => {
  const { transcript, wordsOf, timelineTimeAt } = await import("../src/project/model");
  const { withShownCaptions } = await import("../src/project/actions");
  const lines = [
    { start: 1, end: 3, text: "hello there" },
    { start: 6, end: 8, text: "goodbye" },
  ];
  const media = { ...mediaFromSource(source("video")), captions: { label: "English", lines } };
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { reverse: true } });
  // Media 0-10 played backwards from 0:00: "goodbye" (media 6-8) at 2-4, "hello there" (media 1-3) at 7-9.
  const shown = withShownCaptions(p).clips.filter((c) => c.text).map((c) => [c.text, c.start, c.out]);
  expect(shown.sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
    ["goodbye", 2, 2],
    ["hello there", 7, 2],
  ]);
  p = applyEdit(p, { type: "addCaptions", mediaId: media.id, trackId: "cap" });
  expect(p.clips.filter((c) => c.trackId === "cap").map((c) => [c.text, c.start])).toEqual([
    ["hello there", 7],
    ["goodbye", 2],
  ]);
  const said = transcript(p);
  expect(said.map((l) => [l.text, l.start, l.end])).toEqual([
    ["goodbye", 2, 4],
    ["hello there", 7, 9],
  ]);
  // Its words are said from the last: "there" before "hello".
  const [hello, , there] = wordsOf(said[1]);
  expect(timelineTimeAt(p.clips[0], there.end)).toBeLessThan(timelineTimeAt(p.clips[0], hello.end));
});

test("a flash whitens the outgoing clip, then brings the incoming one up from white", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  const track = mainTrack(p)!.id;
  p = applyEdit(p, { type: "setMagnetic", trackId: track, magnetic: true });
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind: "flash", duration: 1 } });
  const order = trackOrder(p, track);
  const [a, b] = ["a", "b"].map((id) => order.find((c) => c.id === id)!);
  const at = (share: number) => b.start + share;
  // A quarter in: the outgoing clip half white, the incoming one not shown yet.
  expect(transitionMix(order, a, at(0.25))).toMatchObject({ picture: 1, white: 0.5 });
  expect(transitionMix(order, b, at(0.25)).picture).toBe(0);
  // Three quarters in: the incoming clip shown, half white; the sound crossfades like every transition's.
  expect(transitionMix(order, b, at(0.75))).toMatchObject({ picture: 1, white: 0.5 });
  expect(transitionMix(order, b, at(0.75)).sound).toBeCloseTo(Math.sin((3 * Math.PI) / 8));
});

test("a transition's sound stays as loud through it, or dips in the middle to its Volume", () => {
  // Equal power: the two clips' loudness (squared gains) adds up to full all the way through.
  for (const p of [0, 0.25, 0.5, 0.75, 1]) expect(transitionGain(p, true) ** 2 + transitionGain(p, false) ** 2).toBeCloseTo(1);
  expect(transitionGain(0, false)).toBe(1);
  expect(transitionGain(1, true)).toBe(1);
  // Volume 0: both silent in the middle; full again at the ends.
  expect(transitionGain(0.5, true, 0)).toBeCloseTo(0);
  expect(transitionGain(0.5, false, 0.5) ** 2 + transitionGain(0.5, true, 0.5) ** 2).toBeCloseTo(0.25);
  expect(transitionGain(1, true, 0)).toBeCloseTo(1);
});

test("a slide moves the outgoing clip left while the incoming one comes in from the right", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  const track = mainTrack(p)!.id;
  p = applyEdit(p, { type: "setMagnetic", trackId: track, magnetic: true });
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind: "slide", duration: 1 } });
  const order = trackOrder(p, track);
  const [a, b] = ["a", "b"].map((id) => order.find((c) => c.id === id)!);
  const at = (share: number) => b.start + share;
  expect(transitionMix(order, a, 0)).toMatchObject({ shift: 0, lift: 0, zoom: 1, turn: 0, reveal: "" });
  const [out, into] = [a, b].map((c) => transitionMix(order, c, at(0.5)));
  expect(out).toMatchObject({ picture: 1 });
  expect(out.sound).toBeCloseTo(Math.SQRT1_2);
  expect(out.shift).toBeCloseTo(-0.5);
  expect(into).toMatchObject({ picture: 1 });
  expect(into.sound).toBeCloseTo(Math.SQRT1_2);
  expect(into.shift).toBeCloseTo(0.5);
});

test("a zoom scales the outgoing clip up while the incoming one fades in from 1.5× to 1×", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  const track = mainTrack(p)!.id;
  p = applyEdit(p, { type: "setMagnetic", trackId: track, magnetic: true });
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind: "zoom", duration: 1 } });
  const order = trackOrder(p, track);
  const [a, b] = ["a", "b"].map((id) => order.find((c) => c.id === id)!);
  const at = (share: number) => b.start + share;
  expect(transitionMix(order, a, at(0.5))).toMatchObject({ picture: 1, zoom: 1.25 });
  expect(transitionMix(order, a, at(0.5)).sound).toBeCloseTo(Math.SQRT1_2);
  expect(transitionMix(order, b, at(0.5))).toMatchObject({ picture: 0.5, zoom: 1.25 });
  expect(transitionMix(order, b, at(0.5)).sound).toBeCloseTo(Math.SQRT1_2);
});

test("a wipe reveals the incoming clip from left to right over the outgoing one", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  const track = mainTrack(p)!.id;
  p = applyEdit(p, { type: "setMagnetic", trackId: track, magnetic: true });
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind: "wipe", duration: 1 } });
  const order = trackOrder(p, track);
  const [a, b] = ["a", "b"].map((id) => order.find((c) => c.id === id)!);
  const at = (share: number) => b.start + share;
  expect(transitionMix(order, a, at(0.25))).toMatchObject({ picture: 1, reveal: "" });
  expect(transitionMix(order, a, at(0.25)).sound).toBeCloseTo(Math.cos(Math.PI / 8));
  expect(transitionMix(order, b, at(0.25))).toMatchObject({ picture: 1, reveal: "inset(0 75% 0 0)" });
  expect(transitionMix(order, b, at(0.25)).sound).toBeCloseTo(Math.sin(Math.PI / 8));
});

test("directional slides and wipes, circle, and spin mix incoming and outgoing clips", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "b", mediaId: media.id, at: 10 });
  const track = mainTrack(p)!.id;
  p = applyEdit(p, { type: "setMagnetic", trackId: track, magnetic: true });
  const half = (kind: Transition["kind"]) => {
    const q = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind, duration: 1 } });
    const order = trackOrder(q, track);
    const [a, b] = ["a", "b"].map((id) => order.find((c) => c.id === id)!);
    return [transitionMix(order, a, b.start + 0.5), transitionMix(order, b, b.start + 0.5)] as const;
  };
  const [srOut, srIn] = half("slide-right");
  expect(srIn.shift).toBeCloseTo(-0.5);
  expect(srOut.shift).toBeCloseTo(0.5);
  const [suOut, suIn] = half("slide-up");
  expect(suIn.lift).toBeCloseTo(0.5);
  expect(suOut.lift).toBeCloseTo(-0.5);
  const [sdOut, sdIn] = half("slide-down");
  expect(sdIn.lift).toBeCloseTo(-0.5);
  expect(sdOut.lift).toBeCloseTo(0.5);
  expect(half("wipe-left")[1].reveal).toBe("inset(0 0 0 50%)");
  expect(half("wipe-up")[1].reveal).toBe("inset(50% 0 0 0)");
  expect(half("wipe-down")[1].reveal).toBe("inset(0 0 50% 0)");
  expect(half("circle")[1].reveal.startsWith("circle(35.35")).toBe(true);
  // Soft edges as wide as the export's, and a blur that's a share of the frame's longer side.
  expect(half("smooth-left")[1].reveal).toStartWith("linear-gradient(to left, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.84375) 25%, rgba(0, 0, 0, 0.5) 50%");
  expect(half("radial")[1].reveal).toEndWith("rgba(0, 0, 0, 0) 180deg)");
  for (const m of half("zoom-in-blur")) expect(m.filter).toBe("blur(0.75cqmax)");
  expect(half("squeeze")[1].reveal).toBe("");
  const [spOut, spIn] = half("spin");
  expect(spIn.picture).toBe(0.5);
  expect(spIn.zoom).toBeCloseTo(1.25);
  expect(spIn.turn).toBeCloseTo(-45);
  expect(spOut.zoom).toBeCloseTo(1.25);
  expect(spOut.turn).toBeCloseTo(45);
});

test("sound fades ramp the sound, stay on the outer pieces when split, and fit when trimmed", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  expect(soundFadeAt(p.clips[0], 5)).toBe(1);

  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { soundFadeIn: 3, soundFadeOut: 2 } });
  const c = p.clips[0];
  expect([soundFadeAt(c, 1.5), soundFadeAt(c, 7), soundFadeAt(c, 9), soundFadeAt(c, 10)]).toEqual([0.5, 1, 0.5, 0]);

  p = applyEdit(p, { type: "splitClip", clipId: "c", newClipId: "d", at: 5 });
  expect(p.clips.map((x) => [x.soundFadeIn, x.soundFadeOut])).toEqual([
    [3, 0],
    [0, 2],
  ]);

  // Trimming the first piece down to 2 s clamps its 3 s sound fade in to 2 s.
  p = applyEdit(p, { type: "trimClip", clipId: "c", edge: "end", time: 2 });
  expect(p.clips.find((x) => x.id === "c")).toMatchObject({ soundFadeIn: 2, soundFadeOut: 0 });
});


test("a transition works on a track without the magnet: the clips after the join move along, clips set apart stay", () => {
  const media = mediaFromSource(source("video"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addTrack", trackId: "t2" });
  p = applyEdit(p, { type: "addClip", clipId: "a", mediaId: media.id, at: 20, trackId: "t2" });
  p = applyEdit(p, { type: "splitClip", clipId: "a", newClipId: "b", at: 25 });
  p = applyEdit(p, { type: "splitClip", clipId: "b", newClipId: "c", at: 28 });
  p = applyEdit(p, { type: "addClip", clipId: "far", mediaId: media.id, at: 60, trackId: "t2" });
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: { kind: "slide", duration: 1 } });
  const at = (id: string) => p.clips.find((c) => c.id === id)!.start;
  // No magnet switched on, nothing packed to 0:00: the clip after the join overlaps the one before by the transition,
  // and the piece touching it comes along (its cut stays a cut), while the clip set apart stays.
  expect(p.tracks.find((t) => t.id === "t2")?.magnetic).toBeFalsy();
  expect([at("a"), at("b"), at("c"), at("far")]).toEqual([20, 24, 27, 60]);
  // So a transition on the next cut still has its join.
  p = applyEdit(p, { type: "setTransition", clipId: "c", transition: { kind: "slide", duration: 1 } });
  expect([at("b"), at("c")]).toEqual([24, 26]);
  p = applyEdit(p, { type: "setTransition", clipId: "c", transition: null });
  const order = trackOrder(p, "t2");
  expect(transitionMix(order, order.find((c) => c.id === "b")!, 24.5).shift).toBeCloseTo(0.5);
  // A clip set apart from the one before has no join, so its transition waits.
  expect(transitionMix(order, order.find((c) => c.id === "far")!, 60.2).shift).toBe(0);
  // Taken off again, the clip goes back to the cut, and the one after it too.
  p = applyEdit(p, { type: "setTransition", clipId: "b", transition: null });
  expect([at("b"), at("c"), at("far")]).toEqual([25, 28, 60]);
});

test("a voice-over take goes on a free sound track below the main one, else on a new track", () => {
  const video = mediaFromSource(source("video"));
  const music = mediaFromSource(source("audio"));
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: video });
  p = applyEdit(p, { type: "importMedia", item: music });
  p = applyEdit(p, { type: "addClip", clipId: "v", mediaId: video.id, at: 0 });
  // Only the main track: the take needs a new one.
  expect(voiceTrack(p, 2, 5)).toBeNull();
  p = applyEdit(p, { type: "addClip", clipId: "m", mediaId: music.id, at: 0 });
  const below = p.clips.find((c) => c.id === "m")!.trackId;
  // The music (0 to 10 s) is in the way, then not (from 10 s on).
  expect(voiceTrack(p, 2, 5)).toBeNull();
  expect(voiceTrack(p, 10, 14)).toBe(below);
  // Where it lands is where the live clip was drawn.
  p = applyEdit(p, { type: "addClip", clipId: "take", mediaId: music.id, at: 10 });
  expect(p.clips.find((c) => c.id === "take")!.trackId).toBe(below);
});

test("a link's download keeps where it came from: the link, who posted it and the website's captions", async () => {
  const { withOrigin, withImported } = await import("../src/project/model");
  const tracks = [{ url: "https://example.com/subs.en.vtt", label: "English", language: "English" }] as MediaSource["captionTracks"];
  const link: MediaSource = { ...source("video"), url: "https://example.com/watch?v=1", local: false, uploader: "Some channel", captions: { url: "https://example.com/subs.en.vtt", label: "English" }, captionTracks: tracks };
  const file: MediaSource = { ...source("video"), url: String.raw`C:\Downloads\video.mp4` };
  const downloaded = withOrigin(file, link);
  expect(downloaded).toMatchObject({ url: String.raw`C:\Downloads\video.mp4`, local: true, link: "https://example.com/watch?v=1", uploader: "Some channel", captionTracks: tracks });
  // Opened again after a restart (or pointed to after a move): still that link's.
  expect(withOrigin({ ...file }, downloaded).link).toBe("https://example.com/watch?v=1");
  // A file from this PC stays one, and a link fetched again stays a link.
  expect(withOrigin(file, source("video")).link).toBeUndefined();
  expect(withOrigin(link, link)).toBe(link);
  // The Media library remembers the link, so the file added again from it (or from Downloads) keeps it.
  const entries = withImported([], [mediaFromSource(downloaded)], 5, 1);
  expect(entries[0]).toMatchObject({ path: String.raw`C:\Downloads\video.mp4`, link: "https://example.com/watch?v=1" });
  expect(withImported([{ ...entries[0], link: undefined }], [mediaFromSource(downloaded)], 5, 2)[0].link).toBe("https://example.com/watch?v=1");
});
