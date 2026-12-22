import { expect, test } from "bun:test";
import { sizeSamples, specAt, videoSizeMb } from "../src/project/exportPlan";
import type { RenderClip, RenderSpec } from "../src/types";

/** A clip with just what the size samples read. */
const clip = (mediaId: string, start: number, seconds: number, layer: number, more: Partial<RenderClip> = {}) =>
  ({ role: "video", mediaId, start, in: 0, out: seconds, speed: 1, layer, size: 1, crop: [0, 0, 0, 0], fill: false, ...more }) as RenderClip;
const spec = (clips: RenderClip[], media: RenderSpec["media"]) => ({ clips, media }) as unknown as Omit<RenderSpec, "id">;
const file = (id: string, local = true) => ({ id, local, image: false, src: `C:/made-up/${id}.mp4`, format: "" });

test("export size: a full-size clip on top hides the one under it; only what shows is sampled", () => {
  // A 15 s clip over a 10 s one, both full size: only the top one shows.
  const { samples, other } = sizeSamples(spec([clip("under", 0, 10, 10), clip("top", 0, 15, 20)], [file("under"), file("top")]));
  expect(samples.every((s) => s.src.includes("top"))).toBe(true);
  expect(samples.reduce((sum, s) => sum + s.seconds, 0)).toBeCloseTo(15);
  expect(other).toBe(0);
  // Samples sit inside the clip's file and are spread along it.
  expect(samples.every((s) => s.at >= 0 && s.at <= 14)).toBe(true);
  expect(new Set(samples.map((s) => s.at)).size).toBe(samples.length);
});

test("export size: a picture-in-picture clip counts for its share of the frame; a link takes the average", () => {
  const pip = clip("pip", 0, 8, 20, { size: 0.5 });
  const { samples, other } = sizeSamples(spec([clip("main", 0, 8, 10), pip, clip("link", 8, 4, 10)], [file("main"), file("pip"), file("link", false)]));
  const secondsOf = (id: string) => samples.filter((s) => s.src.includes(id)).reduce((sum, s) => sum + s.seconds, 0);
  expect(secondsOf("main")).toBeCloseTo(8);
  expect(secondsOf("pip")).toBeCloseTo(8 * 0.25);
  expect(other).toBeCloseTo(4);
});

test("export size: a clip shrunk by keyframes counts for its size over time and no longer hides the one under it", () => {
  // Full size for 2 s, then half (a quarter of the frame) for 2 s: (2 × 1 + 2 × 0.25) seconds of a full frame.
  const keyed = clip("top", 0, 4, 20, { keys: { size: [[0, 1], [2, 1], [2.0001, 0.5]] } });
  const { samples } = sizeSamples(spec([clip("under", 0, 4, 10), keyed], [file("under"), file("top")]));
  const secondsOf = (id: string) => samples.filter((s) => s.src.includes(id)).reduce((sum, s) => sum + s.seconds, 0);
  expect(secondsOf("top")).toBeCloseTo(2 + 2 * 0.25, 1);
  expect(secondsOf("under")).toBeCloseTo(4);
});

test("export size: bytes a second times seconds, the start once, the rest at the average, sound and the file's index", () => {
  const samples = sizeSamples(spec([clip("a", 0, 10, 10)], [file("a")])).samples;
  const found = samples.map(() => ({ rate: 100_000, start: 50_000 }));
  // 10 s at 100 KB/s, 50 KB once, 2 s more at the average, 12 s of sound, index for 12 s at 30 fps.
  const mb = videoSizeMb(samples, found, 2, 12, 12, 30)!;
  expect(mb).toBeCloseTo((1_000_000 + 50_000 + 200_000 + 12 * 24_000 + 16 * (12 * 30 + 12 * 47)) / 1e6, 6);
  expect(videoSizeMb(samples, samples.map(() => null), 0, 0, 10, 30)).toBeNull();
});

test("export size: a split screen's halves count for half the frame each", () => {
  const half = (id: string, layer: number) => clip(id, 0, 8, layer, { aspect: 1080 / 960, crop: [0.25, 0, 0.25, 0] });
  const { samples } = sizeSamples({ ...spec([half("left", 10), half("right", 20)], [file("left"), file("right")]), width: 1920, height: 1080 });
  expect(samples.reduce((sum, s) => sum + s.seconds, 0)).toBeCloseTo(8);
});

test("a snapshot's spec holds only what shows at that moment, without sound", () => {
  const all = spec([clip("first", 0, 4, 10, { curve: [] }), clip("second", 4, 4, 10, { curve: [] }), clip("song", 0, 8, 0, { role: "audio", curve: [] })], []) as RenderSpec;
  const shown = (time: number) => specAt(all, time).spec.clips.map((c) => c.mediaId);
  expect(shown(2)).toEqual(["first"]);
  // Right on the cut, the clip that starts there; at the very end, the last one still.
  expect(shown(4)).toEqual(["second"]);
  expect(shown(8)).toEqual(["second"]);
  expect(specAt(all, 2).at).toBeCloseTo(2.001);
});
