import { expect, test } from "bun:test";
import { addKeys, easeKeys, keyedClip, keyedPatch, keyMoments, keyPoints, keyValue, muteClip, removeKeys, splitKeys, type Key } from "../src/project/keyframes";
import { applyEdit } from "../src/project/actions";
import { emptyProject, mediaFromSource, mediaTimeAt, type Clip, type Project } from "../src/project/model";

const keys = (...pairs: [number, number, Key["ease"]?][]): Key[] => pairs.map(([t, v, ease]) => ({ t, v, ...(ease && { ease }) }));

test("a key's value: held before the first and after the last; smooth, linear, in, out and hold between", () => {
  const k = keys([1, 0], [3, 10]);
  expect([keyValue(k, 0, 5), keyValue(k, 4, 5), keyValue(undefined, 2, 5)]).toEqual([0, 10, 5]);
  expect(keyValue(k, 2, 0)).toBeCloseTo(5); // smooth is half way at the middle
  expect(keyValue(keys([1, 0], [3, 10]), 1.5, 0)).toBeLessThan(2.5); // and slow at the start
  expect(keyValue(keys([1, 0, "linear"], [3, 10]), 1.5, 0)).toBeCloseTo(2.5);
  expect(keyValue(keys([1, 0, "in"], [3, 10]), 2, 0)).toBeCloseTo(1.25);
  expect(keyValue(keys([1, 0, "out"], [3, 10]), 2, 0)).toBeCloseTo(8.75);
  expect(keyValue(keys([1, 0, "hold"], [3, 10]), 2.99, 0)).toBe(0);
});

const clip = (more: Partial<Clip> = {}): Clip => ({ ...(emptyProject().clips[0] ?? {}), id: "c", trackId: "t", start: 2, in: 0, out: 10, speed: 1, volume: 1, x: 0.5, y: 0.5, size: 1, mirror: false, reverse: false, ...more }) as Clip;

test("a smooth move goes on through the keys on its way, and rests only at its ends and where it turns back", () => {
  const speed = (k: Key[], t: number) => (keyValue(k, t + 0.001, 0) - keyValue(k, t - 0.001, 0)) / 0.002;
  const on = keys([0, 0], [1, 2], [3, 10]);
  expect(speed(on, 1)).toBeGreaterThan(2);
  expect([keyValue(on, 1, 0), speed(on, 0.002), speed(on, 2.998)].map((v) => Math.round(v * 10) / 10)).toEqual([2, 0, 0]);
  // No jolt at the key, and never past a key's value or back.
  expect(speed(on, 0.999)).toBeCloseTo(speed(on, 1.001), 1);
  for (let t = 0.02; t <= 3; t += 0.02) expect(keyValue(on, t, 0)).toBeGreaterThanOrEqual(keyValue(on, t - 0.02, 0));
  for (const k of [keys([0, 0], [1, 5], [2, 1]), keys([0, 0, "linear"], [1, 5], [2, 9]), keys([0, 0], [1, 5, "hold"], [2, 9])]) expect(Math.abs(keyValue(k, 1.001, 0) - 5)).toBeLessThan(0.001);
});

test("adding, changing, easing and removing keys; a changed property with keys gets a key, the rest change as usual", () => {
  let c = clip();
  c = { ...c, keys: addKeys(c, ["x", "y"], 0) };
  c = { ...c, keys: addKeys(c, ["x", "y"], 4, { x: 0.9 }) };
  expect(keyedClip(c, 4).x).toBe(0.9);
  expect(keyMoments(c)).toEqual([0, 4]);
  // Dragging at 2 s sets a key there; size has no keys, so it changes for the whole clip.
  const patch = keyedPatch(c, { x: 0.2, size: 0.5 }, 2);
  expect([patch.x, patch.size, patch.keys?.x?.map((k) => [k.t, k.v])]).toEqual([undefined, 0.5, [[0, 0.5], [2, 0.2], [4, 0.9]]]);
  c = { ...c, keys: easeKeys(c, 0, "linear") };
  expect(c.keys?.x?.[0].ease).toBe("linear");
  c = { ...c, keys: removeKeys(c, ["x", "y"], 4) };
  expect(keyMoments(c)).toEqual([0]);
  expect(removeKeys(c, ["x", "y"], 0)).toBeUndefined();
});

test("a cut in the middle of a move doesn't change it, in the preview or the export; a property at rest gets a key there", () => {
  // `size` there with no keys: as a blur that follows something leaves them (followPath.ts `coverUp`).
  const c = clip({ keys: { x: keys([0, 0], [4, 1]), y: keys([0, 0.2], [1, 0.4]), size: undefined } });
  const [a, b] = splitKeys(c, 1.6);
  for (const u of [0.3, 1.1, 1.59, 1.61, 2, 3.2, 5]) {
    const [part, t] = u < 1.6 ? [a!, u] : [b!, u - 1.6];
    expect(keyValue(part.x, t, 0)).toBeCloseTo(keyValue(c.keys!.x, u, 0), 3);
    expect(keyValue(part.y, t, 0)).toBeCloseTo(keyValue(c.keys!.y, u, 0), 3);
  }
  expect(keyPoints(b!.x!).map(([t, v]) => [t + 1.6, v])).toEqual(keyPoints(c.keys!.x!).map(([t, v]) => [expect.closeTo(t, 3), expect.closeTo(v, 5)]));
  expect(b!.y!.map((k) => k.t)).toEqual([-1.6, -0.6, 0]);
  // Only the keys inside a part show as diamonds.
  expect(keyMoments({ ...c, out: 1.6, keys: a })).toEqual([0, 1, 1.6]);
  expect(keyMoments({ ...c, in: 1.6, keys: b })).toEqual([0, 2.4]);
});

test("export points: eased stretches sampled, linear ones straight, a hold steps at the next key", () => {
  expect(keyPoints(keys([0, 0, "linear"], [2, 1]))).toEqual([[0, 0], [2, 1]]);
  const smooth = keyPoints(keys([0, 0], [2, 1]))!;
  expect([smooth.length, smooth[0], smooth[15], smooth[30], smooth[60]]).toEqual([61, [0, 0], [0.5, 0.1563], [1, 0.5], [2, 1]]);
  expect(keyPoints(keys([0, 0], [20, 1]))).toHaveLength(61);
  expect(keyPoints(keys([0, 0, "hold"], [2, 1]))).toEqual([[0, 0], [1.9999, 0], [2, 1]]);
});

test("the timeline keeps keys on their moments when a clip is split or its start trimmed", () => {
  let p: Project = emptyProject();
  p = applyEdit(p, { type: "addText", clipId: "a", at: 0, text: "Hi" });
  const length = p.clips[0].out - p.clips[0].in;
  p = applyEdit(p, { type: "updateClip", clipId: "a", patch: { keys: { opacity: keys([0, 0], [length, 1]) } } });
  const half = keyValue(p.clips[0].keys!.opacity, length / 2, 1);
  const split = applyEdit(p, { type: "splitClip", clipId: "a", newClipId: "b", at: length / 2 });
  const second = split.clips.find((c) => c.id === "b")!;
  expect(keyValue(second.keys!.opacity, 0, 1)).toBeCloseTo(half);
  const trimmed = applyEdit(p, { type: "trimClip", clipId: "a", edge: "start", time: 1 });
  const t = trimmed.clips[0];
  expect(t.start).toBe(1);
  expect(keyValue(t.keys!.opacity, 0, 1)).toBeCloseTo(keyValue(p.clips[0].keys!.opacity, 1, 1));
});

test("a new speed keeps keyframes on the same moments of the picture", () => {
  const video = mediaFromSource({ url: "C:\\made-up.mp4", title: "made-up", uploader: "", duration: 10, local: true, previewUrl: "", streams: [{ id: "v", kind: "video", label: "", detail: "", sizeMb: 1 }] });
  const c = clip({ mediaId: video.id, keys: { x: [{ t: 0, v: 0 }, { t: 4, v: 0.2, ease: "hold" }, { t: 6, v: 1 }, { t: 12, v: 0.5 }] } });
  const p = { ...emptyProject(), media: [video], tracks: [{ ...emptyProject().tracks[0], id: "t" }], clips: [c] };
  const shown = (q: typeof p) => q.clips[0].keys!.x!.slice(0, 3).map((k) => mediaTimeAt(q.clips[0], q.clips[0].start + k.t));
  const fast = applyEdit(p, { type: "setSpeed", clipId: "c", speed: 2 }) as typeof p;
  // The last key is trimmed off (past the clip's end): it moves in step, for when the clip is made longer again.
  expect(fast.clips[0].keys!.x).toEqual([{ t: 0, v: 0 }, { t: 2, v: 0.2, ease: "hold" }, { t: 3, v: 1 }, { t: 6, v: 0.5 }]);
  const curved = applyEdit(fast, { type: "updateClip", clipId: "c", patch: { curve: [[0, 0.5], [0.5, 3], [1, 0.5]] } }) as typeof p;
  shown(curved).forEach((m, i) => expect(m).toBeCloseTo([0, 4, 6][i], 3));
  const back = applyEdit(curved, { type: "setSpeed", clipId: "c", speed: 1 }) as typeof p;
  back.clips[0].keys!.x!.forEach((k, i) => expect(k.t).toBeCloseTo([0, 4, 6, 12][i], 3));
});

test("volume keyframes on a clip turned down to 0 are heard in the export; Mute clip silences them and brings them back", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const media = mediaFromSource({ url: "C:\\v.mp4", title: "v", uploader: "", duration: 10, local: true, previewUrl: "", streams: [{ id: "local:video", kind: "video", label: "", detail: "", sizeMb: 1 }] });
  let p: Project = applyEdit(emptyProject(), { type: "importMedia", item: media });
  p = applyEdit(p, { type: "addClip", clipId: "c", mediaId: media.id, at: 0 });
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { volume: 0, keys: { volume: keys([0, 0], [2, 1]) } } });
  const heard = (q: Project) => {
    const plan = planExport(q, { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "precise", quality: "high", aspect: "16:9", resolution: 1080, fps: 30 });
    return [keyedClip(q.clips[0], 3).volume, plan.kind === "render" && plan.spec.clips[0].volume];
  };
  expect(heard(p)).toEqual([1, 1]);
  const mute = (q: Project) => applyEdit(q, { type: "updateClip", clipId: "c", patch: muteClip(q.clips[0]) });
  p = applyEdit(p, { type: "updateClip", clipId: "c", patch: { volume: 0.8 } });
  expect(heard(mute(p))).toEqual([0, 0]);
  expect(heard(mute(mute(p)))).toEqual([1, 1]);
  expect(mute(mute(p)).clips[0]).toMatchObject({ volume: 0.8, keys: { volume: keys([0, 0], [2, 1]) } });
});

test("a growing title is sent at the most it gets, its lines broken where they fit then", async () => {
  const { planExport } = await import("../src/project/exportPlan");
  const { textLines } = await import("../src/project/model");
  const text = "A quiet morning by the lake with a cup of tea";
  const title = { ...clip({ text, size: 0.3, keys: { size: keys([0, 0.04], [4, 0.16]) } }), trackId: "track-1", crop: { left: 0, top: 0, right: 0, bottom: 0 } } as Clip;
  const plan = planExport({ ...emptyProject(), clips: [title] }, { output: "video", videoContainer: "mp4", audioContainer: "mp3", cutMode: "precise", frameId: "1080p", quality: "best" });
  const sent = plan.kind === "render" ? plan.spec.clips[0] : undefined;
  expect([sent?.size, sent?.text]).toEqual([0.16, textLines(text, 0.16, { width: 1920, height: 1080 })]);
  expect(sent?.keys?.size?.at(-1)).toEqual([4, 1]);
});
