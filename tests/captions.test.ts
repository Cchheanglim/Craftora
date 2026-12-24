import { expect, test } from "bun:test";
import { applyEdit, timelineCaptions, withShownCaptions, type EditAction } from "../src/project/actions";
import { cutRanges, emptyProject, findSaid, mediaFromSource, transcript, wordsOf, wrapText, type Project } from "../src/project/model";
import { textMotion } from "../src/project/textMotion";
import type { Caption } from "../src/types";

/** A video of 20 s that says `lines`, on the timeline as clip "v". */
function talk(lines: Caption[]): Project {
  const source = { url: "C:\\talk.mp4", title: "talk", uploader: "", duration: 20, local: true, previewUrl: "", streams: [{ id: "local:video", kind: "video" as const, label: "", detail: "", sizeMb: 1 }] };
  const media = { ...mediaFromSource(source), id: "m", captions: { label: "English", lines } };
  return edit(emptyProject(), { type: "importMedia", item: media }, { type: "addClip", clipId: "v", mediaId: "m", at: 0 });
}
const edit = (p: Project, ...edits: EditAction[]) => edits.reduce(applyEdit, p);
const shown = (p: Project) => timelineCaptions(p).map((c) => `${c.start}-${c.end} ${c.text}`);
/** When each caption's words light up on the timeline. */
const lights = (p: Project) =>
  withShownCaptions(p)
    .clips.filter((c) => c.text)
    .map((c) => textMotion(c, c.text!)?.lit?.words.map((w) => `${c.text!.slice(w.start, w.end)} ${(c.start + w.from).toFixed(1)}`));
/** `word` cut out as the Transcript tab does. */
function cutWord(p: Project, word: string): Project {
  const lines = transcript(p);
  const words = lines.map(wordsOf);
  const picked = findSaid(words, word).flat().map(([l, w]) => {
    const [cut, after] = [words[l][w], words[l][w + 1]];
    return { clipId: lines[l].clipId, start: cut.start, end: after && !after.word ? after.end : cut.end };
  });
  return edit(p, ...[...cutRanges(picked)].map(([clipId, ranges]): EditAction => ({ type: "cutSilences", clipId, ranges, exact: true })));
}

const heard: Caption = { start: 0, end: 4, text: "So um hello there my friend", words: [0.1, 0.6, 1.4, 1.9, 2.4, 3] };
const next: Caption = { start: 4, end: 8, text: "We walk home", words: [4, 5, 6] };
const site: Caption = { start: 0, end: 5, text: "Hello there, my good friend" };

test("a caption loses the words cut out of the video, and stays one caption", () => {
  const p = edit(talk([heard, next]), { type: "layoutCaptions", patch: { reveal: "lit" } });
  const cut = cutWord(p, "um");
  expect(shown(cut)).toEqual(["0-3.2 So hello there my friend", "3.2-7.2 We walk home"]);
  expect(lights(cut)[0]).toEqual(["So 0.1", "hello 0.6", "there 1.1", "my 1.6", "friend 2.2"]);
  // Only split, nothing is lost; trimmed, it shows what's still said.
  expect(shown(edit(p, { type: "splitClip", clipId: "v", at: 2, newClipId: "w" }))[0]).toBe("0-4 So um hello there my friend");
  expect(shown(edit(p, { type: "trimClip", clipId: "v", edge: "start", time: 2.4 }))[0]).toBe("2.4-4 my friend");
  // No space is put where there was none.
  expect(shown(cutWord(talk([{ start: 0, end: 4, text: "ខ្ញុំទៅផ្សារជាមួយមិត្តភក្តិ" }]), "ផ្សារ"))[0]).toEndWith(" ខ្ញុំទៅជាមួយមិត្តភក្តិ");
});

test("a pause cut out takes no words along, whose times are only guessed", () => {
  const cut = edit(talk([site]), { type: "cutSilences", clipId: "v", ranges: [[2.4, 4.9]] });
  expect(shown(cut)).toEqual(["0-2.58 Hello there, my good friend"]);
  expect(shown(cutWord(talk([site]), "good"))[0]).toEndWith(" Hello there, my friend");
});

test("the same video on two tracks shows each caption once", () => {
  const p = talk([heard, next]);
  const both = edit({ ...p, tracks: [...p.tracks, { ...p.tracks[0], id: "sound" }], clips: [...p.clips, { ...p.clips[0], id: "s", trackId: "sound" }] }, { type: "splitClip", clipId: "v", at: 2, newClipId: "v2" }, { type: "splitClip", clipId: "s", at: 2, newClipId: "s2" });
  expect(shown(both)).toEqual(["0-4 So um hello there my friend", "4-8 We walk home"]);
});

test("a speaker's name, a trim and a split leave the words lit when they're said", () => {
  const p = edit(talk([{ ...next, start: 0, end: 4, words: [0.2, 1, 2], speaker: 1 }]), { type: "layoutCaptions", patch: { reveal: "lit", speakers: "names" } });
  const said = ["We 0.2", "walk 1.0", "home 2.0"];
  expect(lights(p)[0]).toEqual(said);
  const onTimeline = edit(p, { type: "addCaptions", mediaId: "m", trackId: "cap" });
  expect(lights(edit(onTimeline, { type: "trimClip", clipId: "cap-0", edge: "start", time: 0.5 }))[0]).toEqual(["We 0.5", "walk 1.0", "home 2.0"]);
  const [first, second] = lights(edit(onTimeline, { type: "splitClip", clipId: "cap-0", at: 1.5, newClipId: "b" }));
  expect([first, second]).toEqual([["We 0.2", "walk 1.0"], ["walk 1.5", "home 2.0"]]);
});

test("a change to all captions leaves the rest of one caption's own look, and the colours picked for speakers", () => {
  const p = talk([{ ...heard, speaker: 1 }, { ...next, speaker: 2 }]);
  const media = p.media.map((m) => ({ ...m, captions: { ...m.captions!, colours: ["", "#00ff88"] } }));
  const own = edit({ ...p, media }, { type: "addCaptions", mediaId: "m", trackId: "cap" }, { type: "updateClip", clipId: "cap-0", patch: { color: "#ff00ff", font: "impact", x: 0.2 } });
  const looks = (q: Project) => q.clips.filter((c) => c.text).map((c) => [c.color, c.font, c.x, c.size]);
  expect(looks(edit(own, { type: "layoutCaptions", patch: { size: 0.07 } }))).toEqual([["#ff00ff", "impact", 0.2, 0.07], ["#00ff88", undefined, 0.5, 0.07]]);
  expect(looks(edit(own, { type: "layoutCaptions", patch: { color: "#eeeeee" } })).map((l) => l[0])).toEqual(["#eeeeee", "#00ff88"]);
});

test("a line retyped in the Transcript changes on the timeline too, there only", () => {
  const p = edit(talk([heard, { ...heard, start: 4, end: 8, words: undefined }]), { type: "addCaptions", mediaId: "m", trackId: "cap" });
  const typed = edit(p, { type: "editCaptions", find: heard.text, replace: "So hello, my friend", line: { mediaId: "m", at: 2 } });
  expect(shown(typed)).toEqual(["0-4 So hello, my friend", "4-8 So um hello there my friend"]);
});

test("a line never starts with a mark, and a word too long for one still breaks", () => {
  expect(wrapText("He paid twenty, she said (twice).", 14)).toBe("He paid\ntwenty, she\nsaid (twice).");
  expect(wrapText("ខ្ញុំទៅផ្សារជាមួយមិត្តភក្តិ!", 11).split("\n").at(-1)).toBe("មិត្តភក្តិ!");
  const long = wrapText("see abcdefghijklmnopqrstuvwxyz, ok", 10).split("\n");
  expect(Math.max(...long.map((l) => l.length))).toBeLessThanOrEqual(10);
  expect(long.join("").replace(/ /g, "")).toBe("seeabcdefghijklmnopqrstuvwxyz,ok");
});
