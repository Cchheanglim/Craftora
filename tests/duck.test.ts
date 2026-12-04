import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { DUCK_DEFAULT, clipPeaks, duckGain, duckKeys, emptyProject, mediaFromSource, peaksSpan, type Project } from "../src/project/model";
import type { MediaSource } from "../src/types";

/** 10 s of sound whose wave (10 bars a second) is loud in the given [from, to) seconds. */
const sound = (kind: "video" | "audio", loud: [number, number][]): MediaSource => ({
  url: `C:\\${kind}.file`,
  title: kind,
  uploader: "",
  duration: 10,
  local: true,
  previewUrl: "",
  streams: [{ id: `local:${kind}`, kind, label: "", detail: "", sizeMb: 1 }],
  peaks: Array.from({ length: 100 }, (_, i) => (loud.some(([a, b]) => i / 10 >= a && i / 10 < b) ? 90 : 5)),
  peaksRate: 10,
});

function project(loud: [number, number][]): Project {
  const talk = mediaFromSource(sound("video", loud));
  const music = mediaFromSource(sound("audio", [[0, 10]]));
  let p = applyEdit(emptyProject(), { type: "importMedia", item: talk });
  p = applyEdit(p, { type: "importMedia", item: music });
  p = applyEdit(p, { type: "addClip", clipId: "talk", mediaId: talk.id, at: 0 });
  p = applyEdit(p, { type: "addClip", clipId: "music", mediaId: music.id, at: 0 });
  return applyEdit(p, { type: "updateClip", clipId: "music", patch: { duck: DUCK_DEFAULT } });
}

test("lower while someone talks follows the talk on the other clips' sound waves", async () => {
  // Talk 2–4 s, words 6–6.4 and 6.9–7.3 s (one stretch: under a second apart), a knock at 9 s.
  const p = project([[2, 4], [6, 6.4], [6.9, 7.3], [9, 9.1]]);
  const music = p.clips.find((c) => c.id === "music")!;
  const keys = duckKeys(p, music);
  expect(keys.map(([t, g]) => [Number(t.toFixed(2)), g])).toEqual([
    [1.75, 1],
    [2, 0.25],
    [4.3, 0.25],
    [4.9, 1],
    [5.75, 1],
    [6, 0.25],
    [7.6, 0.25],
    [8.2, 1],
  ]);
  const at = (t: number) => duckGain(keys, t);
  expect([at(1), at(3), at(4.6), at(6.6), at(9.05)].map((g) => Number(g.toFixed(3)))).toEqual([1, 0.25, 0.625, 0.25, 1]);
  // The talking clip isn't lowered; the export gets the same points.
  expect(duckKeys(p, p.clips.find((c) => c.id === "talk")!)).toEqual([]);
  const { planExport } = await import("../src/project/exportPlan");
  const plan = planExport(p, { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "fast", frameId: "1080p", quality: "fast" });
  expect(plan.kind === "render" && plan.spec.clips.find((c) => c.mediaId === music.mediaId)?.duck).toEqual(keys);
  // The timeline draws the dips: the music's wave is a quarter as tall where someone talks (its own sound is even).
  const wave = clipPeaks(music, p.media.find((m) => m.id === music.mediaId), 100, false, keys);
  expect([wave[10], wave[30], wave[50]]).toEqual([90, 23, 90]);
  // Muting the talk's track, or lowering it too, leaves nothing to lower under.
  expect(duckKeys(applyEdit(p, { type: "updateClip", clipId: "talk", patch: { duck: 0.5 } }), music)).toEqual([]);
  expect(duckKeys(applyEdit(p, { type: "updateClip", clipId: "talk", patch: { volume: 0 } }), music)).toEqual([]);
});

test("a sound wave covers the sound's own length, which can end before the picture", () => {
  const talk = mediaFromSource({ ...sound("video", [[2, 4]]), duration: 12 });
  // 100 bars at 10 a second: 10 s of sound in a 12 s video.
  expect(peaksSpan(talk)).toBe(10);
  expect(peaksSpan({ ...talk, source: { ...talk.source, peaksRate: undefined } })).toBe(12);
});
