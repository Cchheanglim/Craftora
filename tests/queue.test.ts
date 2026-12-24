import { expect, test } from "bun:test";
import type { Job, RenderSpec } from "../src/types";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { folded, reducer, resumable, shownAs } = await import("../src/state/useQueue");
const { factsOf, progressText, statusText } = await import("../src/state/jobWords");

const job = (id: string, extra: Partial<Job>): Job => ({
  id,
  title: id,
  summary: "",
  kind: "video",
  status: "waiting",
  progress: 0,
  needsEncode: true,
  sizeMb: 0,
  fileName: `${id}.mp4`,
  command: "",
  ...extra,
});

const render = {
  id: "export",
  media: [
    { id: "a", local: false, image: false, src: "https://example.com/a", format: "137+140" },
    { id: "b", local: false, image: false, src: "https://example.com/b", format: "137+140" },
  ],
} as RenderSpec;

test("an export renders a finished download's file and waits for the rest", () => {
  const jobs = [job("export", { render, after: ["dl-a", "dl-b"] }), job("other", {})];
  const [exported, other] = reducer(jobs, { type: "downloaded", id: "dl-a", mediaId: "a", path: "D:\\Downloads\\a.mp4" });
  expect(exported.after).toEqual(["dl-b"]);
  expect(exported.render!.media[0]).toMatchObject({ src: "D:\\Downloads\\a.mp4", local: true });
  expect(exported.render!.media[1]).toMatchObject({ src: "https://example.com/b", local: false });
  expect(other).toBe(jobs[1]);
});

test("exports of a video still being copied or recorded take the finished file, whether they waited for it or not", () => {
  const from = "D:\\Downloads\\Made up (live recording 1a2b3c4d)\\so-far.m3u8";
  const path = "D:\\Downloads\\Made up.mp4";
  const growing = { ...render, media: [{ id: "a", local: true, image: false, src: from }, render.media[1]] } as RenderSpec;
  const cut = { id: "s", url: from, output: "video", container: "mp4", start: 0, end: 60, local: true } as Job["spec"];
  const jobs = [job("edited", { render: growing }), job("cut", { spec: cut, after: ["copy"] }), job("failed", { status: "failed", spec: cut }), job("other", { render })];
  const [edited, waited, failed, other] = reducer(jobs, { type: "downloaded", id: "copy", mediaId: "a", path, from });
  expect(edited.render!.media.map((m) => m.src)).toEqual([path, "https://example.com/b"]);
  expect(waited).toMatchObject({ after: [], spec: { url: path, local: true } });
  // Tried again, it reads the file too: its folder goes once nothing uses it.
  expect(failed.spec!.url).toBe(path);
  expect(other).toBe(jobs[3]);
});

test("downloads of a whole link go on where they stopped; cuts, files and exports start again", () => {
  const spec = { id: "s", url: "https://example.com/v", format: "b", output: "video", container: "mp4", start: 0, end: 60, duration: 60, cutMode: "fast", fileName: "v", local: false } as Job["spec"];
  expect(resumable(job("dl", { prefetch: { mediaId: "a", url: "https://example.com/a", format: "b", title: "a", audioOnly: false } }))).toBe(true);
  expect(resumable(job("copy", { record: { mediaId: "a", live: false, url: "https://example.com/a", title: "a" } }))).toBe(true);
  expect(resumable(job("live", { record: { mediaId: "a", live: true, url: "https://example.com/a", title: "a" } }))).toBe(false);
  expect(resumable(job("whole", { spec }))).toBe(true);
  expect(resumable(job("cut", { spec: { ...spec!, start: 10 } }))).toBe(false);
  expect(resumable(job("file", { spec: { ...spec!, local: true } }))).toBe(false);
  expect(resumable(job("export", { render }))).toBe(false);
});

test("pauseAll pauses a running copy but leaves a live recording running", () => {
  const copy = job("copy", { status: "downloading", record: { mediaId: "a", live: false, url: "https://example.com/a", title: "a" } });
  const live = job("live", { status: "downloading", record: { mediaId: "b", live: true, url: "https://example.com/b", title: "b" } });
  const [pausedCopy, runningLive] = reducer([copy, live], { type: "pauseAll" });
  expect(pausedCopy.status).toBe("paused");
  expect(runningLive.status).toBe("downloading");
});

test("an export's own video download shows in the export's row, then goes when the export does", () => {
  const video = job("dl", {
    status: "downloading",
    progress: 40,
    downloadedBytes: 40e6,
    totalBytes: 100e6,
    prefetch: { mediaId: "a", url: "https://example.com/a", format: "b", title: "a", audioOnly: false, forExport: true },
  });
  const exported = job("export", { render, after: ["dl"], sizeMb: 700 });
  const jobs = [exported, video];
  expect(folded(video, jobs)).toBe(true);
  expect(folded(exported, jobs)).toBe(false);
  expect(shownAs(exported, jobs)).toMatchObject({ id: "export", status: "downloading", progress: 40, totalBytes: 100e6, sizeMb: 700 });
  // Pause all pauses the export too: still the download's progress, not 0%.
  expect(shownAs({ ...exported, status: "paused" }, [exported, { ...video, status: "paused" }])).toMatchObject({ status: "paused", progress: 40 });
  // Once downloaded, the export shows its own encoding and the finished download stays out of sight.
  const done = { ...video, status: "finished" as const };
  const encoding = { ...exported, status: "encoding" as const, after: [] };
  expect(folded(done, [encoding, done])).toBe(true);
  expect(shownAs(encoding, [encoding, done]).status).toBe("encoding");
  // After a restart (exports aren't kept) the download shows by itself, finished too.
  expect(folded(done, [done])).toBe(false);
  // A download the user asked for (not just for an export) keeps its own row.
  const own = { ...video, prefetch: { ...video.prefetch!, forExport: false } };
  expect(folded(own, [exported, own])).toBe(false);
});

test("retrying an export retries its failed video download too", () => {
  const jobs = [job("export", { status: "failed", render, after: ["dl"], error: "x" }), job("dl", { status: "failed", error: "x" }), job("other", { status: "failed" })];
  const [exported, video, other] = reducer(jobs, { type: "retry", id: "export" });
  expect(exported.status).toBe("waiting");
  expect(video).toMatchObject({ status: "waiting", error: undefined });
  expect(other.status).toBe("failed");
});

test("an export waiting for several videos shows them all together: how many are ready, their bytes and speed", () => {
  const dl = (id: string, extra: Partial<Job>) => job(id, { prefetch: { mediaId: id, url: `https://example.com/${id}`, format: "b", title: id, audioOnly: false, forExport: true }, ...extra });
  const a = dl("a", { status: "downloading", progress: 50, downloadedBytes: 50e6, totalBytes: 100e6, speedBps: 4e6, etaSeconds: 12 });
  const b = dl("b", { status: "downloading", progress: 25, downloadedBytes: 25e6, totalBytes: 100e6, speedBps: 2e6, etaSeconds: 40 });
  const c = dl("c", { status: "finished", progress: 100 });
  const exported = job("export", { render, after: ["a", "b", "c"], sources: 3 });
  const shown = shownAs(exported, [exported, a, b, c]);
  expect(shown).toMatchObject({ status: "downloading", sources: 3, sourcesReady: 1, downloadedBytes: 75e6, totalBytes: 200e6, speedBps: 6e6, etaSeconds: 40 });
  expect(shown.progress).toBeCloseTo((100 + 50 + 25) / 3);
  // One not started yet: no total bytes, still counted.
  const waiting = shownAs(exported, [exported, a, dl("b", { status: "waiting", progress: 0 }), c]);
  expect(waiting).toMatchObject({ status: "downloading", sourcesReady: 1, totalBytes: undefined });
});

test("the same link added twice shares one download: both render its file", () => {
  const twice = { ...render, media: [render.media[0], { ...render.media[0], id: "a2" }, render.media[1]] } as RenderSpec;
  const dl = job("dl-a", { status: "finished", prefetch: { mediaId: "a", url: "https://example.com/a", format: "137+140", title: "a", audioOnly: false, forExport: true } });
  const [exported] = reducer([job("export", { render: twice, after: ["dl-a", "dl-b"] }), dl], { type: "downloaded", id: "dl-a", mediaId: "a", path: "D:\Downloads\a.mp4" });
  expect(exported.render!.media.map((m) => m.local)).toEqual([true, true, false]);
  expect(exported.after).toEqual(["dl-b"]);
});

test("a row says how much is done, how fast, how long is left and what's next", () => {
  const download = job("d", { status: "downloading", phase: "downloading", progress: 38, downloadedBytes: 3.5e9, totalBytes: 9.2e9, speedBps: 12.4e6, etaSeconds: 460 });
  expect([statusText(download), progressText(download), ...factsOf(download)]).toEqual(["Downloading", "38% · 07:40 left", "3.5 GB of 9.2 GB", "12 MB/s"]);
  expect(factsOf({ ...download, render, after: ["v"] }).at(-1)).toBe("next: making the video");
  // The site doesn't say how big it is; paused, there's no speed.
  expect(factsOf({ ...download, totalBytes: undefined, speedBps: 850e3 })).toEqual(["3.5 GB", "850 KB/s"]);
  expect(factsOf({ ...download, status: "paused", speedBps: undefined })).toEqual(["3.5 GB of 9.2 GB"]);
  // An export: its pace is known after a few seconds. 10% of a minute's video every 3 s is twice as fast as it plays.
  const encode = (progress: number) => job("e", { status: "encoding", phase: "encoding", progress, seconds: 60 });
  expect(factsOf(encode(10), 1000)).toEqual(["00:06 of 01:00 made"]);
  expect(factsOf(encode(30), 7000)).toEqual(["00:18 of 01:00 made", "2.0× playing speed"]);
  expect(progressText(encode(30), 7000)).toBe("30% · 00:21 left");
  expect(factsOf(job("w", {}))).toEqual([]);
});

test("a download without a connection keeps what it has and says so", () => {
  const event = { kind: "progress" as const, id: "v", phase: "offline" as const, percent: null };
  const [cut] = reducer([job("v", { status: "downloading", phase: "downloading", progress: 38, downloadedBytes: 3.5e9, totalBytes: 9.2e9, speedBps: 12e6, etaSeconds: 460 })], { type: "engine", event });
  expect([statusText(cut), progressText(cut), ...factsOf(cut)]).toEqual(["No connection · goes on by itself", "38%", "3.5 GB of 9.2 GB"]);
  // An export's videos: only when none of those downloading gets through.
  const videos = [job("a", { status: "finished" }), cut, job("w", { status: "downloading", phase: "downloading", progress: 10 })];
  const exported = job("export", { render, after: ["a", "v", "w"], sources: 3 });
  expect(statusText(shownAs(exported, [exported, ...videos]))).toBe("Downloading 3 videos · 1 ready");
  const all = [exported, videos[0], cut, { ...videos[2], phase: "offline" as const }];
  expect([statusText(shownAs(exported, all)), ...factsOf(shownAs(exported, all))]).toEqual(["No connection · goes on by itself", "1 of 3 videos ready", "next: making the video"]);
});
