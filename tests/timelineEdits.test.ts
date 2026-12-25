/** What cutting, trimming, freezing and duplicating do to everything around the clip. */
import { expect, test } from "bun:test";
import { applyEdit, type EditAction } from "../src/project/actions";
import { NO_CROP, clipEnd, emptyProject, mediaFromSource, type Clip, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

const source = (image = false): MediaSource => ({
  url: image ? "C:\\made-up.png" : "C:\\made-up.mp4",
  title: "made-up",
  uploader: "",
  duration: 30,
  local: true,
  previewUrl: "",
  image,
  streams: [{ id: "v", kind: "video", label: "", detail: "", sizeMb: 1 }],
});
const lines = [1, 7, 14].map((start, i) => ({ start, end: start + 1, text: ["one", "two", "three"][i] }));
const video = { ...mediaFromSource(source()), captions: { label: "English", lines } };
const photo = mediaFromSource(source(true));
const cross = { kind: "crossfade", duration: 1 } as const;

const clip = (id: string, start: number, from: number, to: number, more: Partial<Clip> = {}): Clip => ({
  ...{ id, trackId: "t", mediaId: video.id, start, in: from, out: to, speed: 1, volume: 1, x: 0.5, y: 0.5, size: 1 },
  ...{ mirror: false, reverse: false, fadeIn: 0, fadeOut: 0, crop: NO_CROP },
  ...more,
});
const made = (clips: Clip[], magnetic = false): Project => ({ ...emptyProject(), media: [video, photo], tracks: [{ id: "t", name: "Track 1", magnetic }], clips });
const edit = (p: Project, ...edits: EditAction[]) => edits.reduce(applyEdit, p);
/** "a 0-5" for each clip on the track (captions by their text), in time order. */
const row = (p: Project, trackId = "t") =>
  p.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start)
    .map((c) => `${c.text ?? c.id} ${+c.start.toFixed(2)}-${+clipEnd(c).toFixed(2)}`);

const captioned = (p: Project) => edit(p, { type: "addCaptions", mediaId: video.id, trackId: "cap" });
/** The captions after `action`. */
const captions = (p: Project, action: EditAction) => row(edit(p, action), "cap");

test("captions stay with their words when a cut moves them, and only then", () => {
  // A silence before "two" and the whole of "three" cut out.
  const whole = captioned(made([clip("a", 0, 0, 20)]));
  const cut = edit(whole, { type: "cutSilences", clipId: "a", ranges: [[3, 6], [13.5, 16]], exact: true });
  expect(row(cut, "cap")).toEqual(["one 1-2", "two 4-5"]);
  // A caption half cut away keeps the rest of its time.
  expect(row(edit(whole, { type: "cutSilences", clipId: "a", ranges: [[7.5, 10]], exact: true }), "cap")).toEqual(["one 1-2", "two 7-7.5", "three 11.5-12.5"]);

  const behind = (magnetic: boolean) => captioned(made([clip("x", 0, 20, 25), clip("a", 5, 0, 20)], magnetic));
  const back = ["one 1-2", "two 7-8", "three 14-15"];
  expect(row(edit(behind(false), { type: "deleteClip", clipId: "x", closeGap: true }), "cap")).toEqual(back);
  expect(row(edit(behind(true), { type: "deleteClip", clipId: "x" }), "cap")).toEqual(back);
  expect(row(edit(behind(true), { type: "trimClip", clipId: "x", edge: "end", time: 2 }), "cap")).toEqual(["one 3-4", "two 9-10", "three 16-17"]);
  // Nothing under them moved: they stay.
  expect(row(edit(behind(false), { type: "deleteClip", clipId: "x" }), "cap")).toEqual(["one 6-7", "two 12-13", "three 19-20"]);
});

test("a word cut out goes from its caption, and captions close together or over each other stay where they are", () => {
  const said = [
    { start: 1, end: 3, text: "we um walk home", words: [1, 1.5, 2, 2.5] },
    { start: 3.04, end: 5, text: "all the way", words: [3.04, 3.5, 4] },
    { start: 5.04, end: 6, text: "slowly" },
  ];
  const talk = { ...video, captions: { label: "English", lines: said } };
  const p = captioned({ ...made([clip("a", 0, 0, 10)]), media: [talk, photo] });
  // A film frame apart: a cut that moves nothing leaves the gaps.
  expect(captions(p, { type: "splitClip", clipId: "a", at: 8, newClipId: "b" })).toEqual(["we um walk home 1-3", "all the way 3.04-5", "slowly 5.04-6"]);
  const cut = edit(p, { type: "cutSilences", clipId: "a", ranges: [[1.5, 2]], exact: true });
  expect(row(cut, "cap")).toEqual(["we walk home 1-2.5", "all the way 2.54-4.5", "slowly 4.54-5.5"]);
  expect(cut.clips.find((c) => c.text === "we walk home")!.wordTimes).toEqual([0, 0.5, 1]);
  // Retyped, it keeps its words.
  const retyped = edit(p, { type: "updateClip", clipId: "cap-0", patch: { text: "We walk home." } }, { type: "cutSilences", clipId: "a", ranges: [[1.5, 2]], exact: true });
  expect(row(retyped, "cap")[0]).toBe("We walk home. 1-2.5");
  // Over two clips, one of them trimmed: what that one said goes.
  const over = edit({ ...p, tracks: p.tracks.map((t) => (t.id === "t" ? { ...t, magnetic: true } : t)) }, { type: "splitClip", clipId: "a", at: 3.5, newClipId: "b" });
  expect(captions(over, { type: "trimClip", clipId: "a", edge: "end", time: 3 }).slice(0, 2)).toEqual(["we um walk home 1-3", "the way 3-4.5"]);
  // Said at once in a crossfade.
  const both = captioned({ ...made([clip("a", 0, 0, 3), clip("b", 2, 3, 10, { transition: cross })]), media: [talk, photo] });
  expect(row(both, "cap")).toEqual(["we um walk home 1-3", "all the way 2.04-4", "slowly 4.04-5"]);
  expect(captions(both, { type: "splitClip", clipId: "b", at: 6, newClipId: "c" })).toEqual(row(both, "cap"));
});

test("captions wait for a frozen frame; one over the cut stays with the part it starts in", () => {
  for (const magnetic of [false, true]) {
    const p = captioned(made([clip("a", 0, 0, 20)], magnetic));
    const frozen = (at: number) => captions(p, { type: "freezeClip", clipId: "a", at, length: 3, mediaId: photo.id, newClipIds: ["rest", "still"] });
    expect(frozen(4)).toEqual(["one 1-2", "two 10-11", "three 17-18"]);
    expect(frozen(7.5)).toEqual(["one 1-2", "two 7-8", "three 17-18"]);
  }
});

test("captions take as long as their words do at the clip's speed", () => {
  const p = captioned(made([clip("a", 0, 0, 20), clip("b", 20, 0, 5)]));
  const start = ["one 1-2", "two 7-8", "three 14-15", "one 21-22"];
  expect(row(p, "cap")).toEqual(start);
  const fast = edit(p, { type: "setSpeed", clipId: "a", speed: 2 });
  expect(row(fast, "cap").slice(0, 3)).toEqual(["one 0.5-1", "two 3.5-4", "three 7-7.5"]);
  expect(captions(fast, { type: "setSpeed", clipId: "a", speed: 1 }).slice(0, 3)).toEqual(start.slice(0, 3));
  // Slower, it pushes the next clip along, and that one's captions with it.
  expect(captions(p, { type: "setSpeed", clipId: "a", speed: 0.5 })).toEqual(["one 2-4", "two 14-16", "three 28-30", "one 41-42"]);
  expect(captions(p, { type: "updateClip", clipId: "a", patch: { reverse: true } })).toEqual(["three 5-6", "two 12-13", "one 18-19", "one 21-22"]);
  // A speed curve: where captions made afresh go.
  const curved = edit(p, { type: "updateClip", clipId: "a", patch: { curve: [[0, 0.5], [0.5, 2], [1, 1]] } });
  const afresh = captioned({ ...curved, tracks: curved.tracks.filter((t) => t.id !== "cap"), clips: curved.clips.filter((c) => c.trackId !== "cap") });
  expect(row(curved, "cap")).not.toEqual(start);
  expect(row(curved, "cap")).toEqual(row(afresh, "cap"));
});

test("with the magnet, captions follow clips that make room or change places", () => {
  const p = captioned(made([clip("x", 0, 20, 25), clip("a", 5, 0, 20)], true));
  const later = (by: number) => [`one ${6 + by}-${7 + by}`, `two ${12 + by}-${13 + by}`, `three ${19 + by}-${20 + by}`];
  expect(captions(p, { type: "addClip", clipId: "new", mediaId: photo.id, trackId: "t", at: 0, length: 3 })).toEqual(later(3));
  expect(captions(p, { type: "duplicateClip", clipId: "x", newClipId: "x2" })).toEqual(later(5));
  expect(captions(p, { type: "moveClip", clipId: "a", start: 0, trackId: "t" })).toEqual(later(-5));
  expect(captions(p, { type: "moveClips", clipIds: ["a"], clipId: "a", start: 0, trackId: "t" })).toEqual(later(-5));
});

test("a caption said during a crossfade goes with the clip that says it", () => {
  const talk = { ...video, captions: { label: "English", lines: [{ start: 9, end: 9.9, text: "last" }, { start: 10.1, end: 10.9, text: "first" }] } };
  const p = captioned({ ...made([clip("a", 0, 0, 10), clip("b", 9, 10, 20, { transition: cross })]), media: [talk, photo] });
  expect(row(p, "cap")).toEqual(["last 9-9.9", "first 9.1-9.9"]);
  const turned = edit(p, { type: "updateClip", clipId: "a", patch: { reverse: true } });
  expect(row(turned, "cap")).toEqual(["last 0.1-1", "first 9.1-9.9"]);
});

test("captions stay where they are when a clip is dragged without the magnet, or when they're moved themselves", () => {
  const p = captioned(made([clip("a", 0, 0, 20), clip("x", 30, 20, 25)]));
  const start = ["one 1-2", "two 7-8", "three 14-15"];
  expect(captions(p, { type: "moveClip", clipId: "a", start: 5, trackId: "t" })).toEqual(start);
  expect(captions(p, { type: "moveClips", clipIds: ["a", "x"], clipId: "a", start: 5, trackId: "t" })).toEqual(start);
  expect(captions(p, { type: "trimClip", clipId: "a", edge: "start", time: 0.5, settle: true })).toEqual(start);
  const two = p.clips.find((c) => c.text === "two")!;
  expect(captions(p, { type: "moveClip", clipId: two.id, start: 10, trackId: "cap" })).toEqual(["one 1-2", "two 10-11", "three 14-15"]);
  // A clip the dragged one pushes along takes its own with it.
  const pushed = edit(captioned(made([clip("a", 2, 0, 20), clip("x", 30, 20, 25)])), { type: "moveClip", clipId: "x", start: 0, trackId: "t" });
  expect(row(pushed)).toEqual(["x 0-5", "a 5-25"]);
  expect(row(pushed, "cap")).toEqual(["one 6-7", "two 12-13", "three 19-20"]);
});

test("a frozen frame looks like the clip did then, and the clips after it keep their transitions", () => {
  const keys = { x: [{ t: 0, v: 0, ease: "linear" as const }, { t: 4, v: 1 }] };
  for (const magnetic of [false, true]) {
    const a = clip("a", 0, 0, 5, { size: 0.5, look: "noir", fadeIn: 1, keys });
    const p = made([a, clip("b", 4, 5, 10, { transition: cross }), clip("c", 8, 10, 15, { transition: cross })], magnetic);
    const next = edit(p, { type: "freezeClip", clipId: "a", at: 2, length: 3, mediaId: photo.id, newClipIds: ["rest", "still"] });
    expect(row(next)).toEqual(["a 0-2", "still 2-5", "rest 5-8", "b 7-12", "c 11-16"]);
    expect(next.clips.filter((c) => c.transition).map((c) => c.id).sort()).toEqual(["b", "c"]);
    expect(next.clips.find((c) => c.id === "still")).toMatchObject({ mediaId: photo.id, x: 0.5, size: 0.5, look: "noir", fadeIn: 0, keys: undefined });
  }
});

test("a longer picture pushes the next clip along at once", () => {
  const p = made([clip("p1", 0, 0, 5, { mediaId: photo.id }), clip("p2", 5, 0, 5, { mediaId: photo.id })]);
  expect(row(edit(p, { type: "trimClip", clipId: "p1", edge: "end", time: 8, settle: true }))).toEqual(["p1 0-8", "p2 8-13"]);
});

test("of the pieces a cut makes, the first comes in and the last goes out with the clip's animation", () => {
  const p = made([clip("a", 0, 0, 20, { anim: { in: "fade", inLength: 0.5, out: "fade", outLength: 0.5 } })]);
  const cut = edit(p, { type: "cutSilences", clipId: "a", ranges: [[3, 6], [9, 13]], exact: true });
  expect(cut.clips.map((c) => [c.anim?.in, c.anim?.out])).toEqual([["fade", undefined], [undefined, undefined], [undefined, "fade"]]);
});

test("a copy, and the second part of a cut inside a transition, come right after their clip", () => {
  expect(row(edit(made([clip("b", 5, 0, 5), clip("a", 0, 0, 5)]), { type: "duplicateClip", clipId: "a", newClipId: "a2" }))).toEqual(["a 0-5", "a2 5-10", "b 10-15"]);
  const p = made([clip("a", 0, 0, 10), clip("b", 9, 10, 20, { transition: cross })]);
  expect(row(edit(p, { type: "duplicateClip", clipId: "a", newClipId: "a2" }))).toEqual(["a 0-10", "a2 10-20", "b 19-29"]);
  // The transition takes at most half of the 0.5 s left.
  expect(row(edit(p, { type: "splitClip", clipId: "a", newClipId: "a2", at: 9.5 }))).toEqual(["a 0-9.5", "a2 9.5-10", "b 9.75-19.75"]);
});

test("a clip put right at another's end stays on its track, also when that end isn't on a whole millisecond", () => {
  const p = made([clip("a", 0, 0, 10, { speed: 3 })]);
  const next = edit(p, { type: "addClip", clipId: "new", mediaId: video.id, trackId: "t", at: clipEnd(p.clips[0]) });
  expect(row(next)).toEqual(["a 0-3.33", "new 3.33-33.33"]);
});
