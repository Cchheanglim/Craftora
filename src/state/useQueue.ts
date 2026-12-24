import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { Job } from "../types";
import { cancelJob, discardDownload, downloadMedia, onJobEvent, pauseJob, saveImage, startJob, startRender, takeBackground, type JobEvent } from "../lib/engine";
import { loadPausedDownloads, savePausedDownloads } from "../lib/storage";

/** How many jobs may download or encode at the same time, unless Settings says otherwise. */
export const MAX_RUNNING = 2;
/**
 * An export's own video downloads (one per link it uses) running at once: they show as the export's one row, so they
 * don't wait in line for the slots above one by one.
 */
export const EXPORT_SOURCES = 3;

/** A download only an export needs, which that export is waiting for. */
const exportSource = (j: Job, jobs: Job[]) => Boolean(j.prefetch?.forExport) && jobs.some((e) => e.after?.includes(j.id));

type Action =
  | { type: "add"; job: Job }
  | { type: "started"; id: string }
  | { type: "engine"; event: JobEvent }
  | { type: "failed"; id: string; message: string }
  | { type: "retry"; id: string }
  | { type: "remove"; id: string }
  | { type: "edit"; id: string; patch: Pick<Job, "rename" | "outputPath"> }
  | { type: "downloaded"; id: string; mediaId: string; path: string; from?: string }
  | { type: "pause"; id: string }
  | { type: "resume"; id: string }
  | { type: "pauseAll" }
  | { type: "resumeAll" }
  | { type: "clearFinished" }
  | { type: "tick"; now: number };

export const isRunning = (j: Job) => j.status === "downloading" || j.status === "encoding";
/** Downloads of a whole link go on where they stopped (jobs.rs and live.rs keep their parts); exports and cuts start again. */
export const resumable = (j: Job) =>
  Boolean(j.prefetch || (j.record && !j.record.live) || (j.spec && !j.spec.local && j.spec.start <= 0.05 && j.spec.end >= j.spec.duration - 0.05));
const update = (jobs: Job[], id: string, patch: Partial<Job>) =>
  jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));

/**
 * An export's own video download ("Video for your export") has no row while its export is queued: the export's row
 * shows it. (Exports aren't kept after a restart; the download is, and then shows by itself.)
 */
export const folded = (j: Job, jobs: Job[]) =>
  Boolean(j.prefetch?.forExport) &&
  jobs.some((e) => e.after?.includes(j.id) || (j.status === "finished" && e.render?.media.some((m) => m.id === j.prefetch!.mediaId)));

/**
 * An export waiting for its videos shows those downloads as its first step: Downloading, then Encoding. With several,
 * all of them together: how many are ready, the bytes and speed of all, the time left of the slowest.
 */
export function shownAs(job: Job, jobs: Job[]): Job {
  const videos = jobs.filter((j) => job.after?.includes(j.id) && j.status !== "finished" && j.status !== "failed");
  if (!videos.length || (job.status !== "waiting" && job.status !== "paused")) return job;
  const lead = videos.find((v) => isRunning(v) && v.phase !== "offline") ?? videos.find(isRunning) ?? videos[0];
  // Pause all pauses the export too: it shows paused, with the downloads' progress so far.
  const status = job.status === "paused" ? "paused" : lead.status;
  const total = Math.max(job.sources ?? 1, videos.length);
  if (total === 1) {
    const { phase, progress, downloadedBytes, totalBytes, speedBps, etaSeconds } = lead;
    return { ...job, status, phase, progress, downloadedBytes, totalBytes, speedBps, etaSeconds };
  }
  const sum = (value: (v: Job) => number | null | undefined) => videos.reduce((s, v) => s + (value(v) ?? 0), 0);
  const ready = total - videos.length;
  // Bytes only once every one knows its size (a waiting one doesn't yet).
  const sized = videos.every((v) => v.totalBytes);
  return {
    ...job,
    status,
    phase: lead.phase,
    progress: (ready * 100 + sum((v) => v.progress)) / total,
    downloadedBytes: sized ? sum((v) => v.downloadedBytes) : undefined,
    totalBytes: sized ? sum((v) => v.totalBytes) : undefined,
    speedBps: sum((v) => v.speedBps) || undefined,
    etaSeconds: Math.max(0, ...videos.map((v) => v.etaSeconds ?? 0)) || undefined,
    sources: total,
    sourcesReady: ready,
  };
}

export function reducer(jobs: Job[], action: Action): Job[] {
  switch (action.type) {
    case "add":
      return [action.job, ...jobs];
    case "started":
      // An edited video's links are downloaded before it starts: it only encodes.
      return jobs.map((j) =>
        j.id === action.id ? { ...j, ...(j.render ? { status: "encoding", phase: "encoding" } : { status: "downloading", phase: "downloading" }), progress: null, error: undefined } : j,
      );
    case "engine":
      return applyEngineEvent(jobs, action.event);
    case "failed":
      return update(jobs, action.id, { status: "failed", error: action.message });
    case "retry": {
      // An export tries its failed video download again too (it goes on where it stopped).
      const after = jobs.find((j) => j.id === action.id)?.after ?? [];
      return jobs.map((j) =>
        j.id === action.id || (after.includes(j.id) && j.status === "failed") ? { ...j, status: "waiting", progress: 0, error: undefined } : j,
      );
    }
    case "remove":
      return jobs.filter((j) => j.id !== action.id);
    case "edit":
      return update(jobs, action.id, action.patch);
    case "downloaded": {
      // Exports waiting for this download render its file instead of the link; so does the same link added again (in
      // the same quality), which shares the download. So does every export of the unfinished copy (`from`).
      const got = jobs.find((j) => j.id === action.id)?.prefetch;
      const takes = (m: { id: string; local: boolean; src: string; format: string }) =>
        m.id === action.mediaId || Boolean(got && !m.local && m.src === got.url && m.format === got.format);
      const growing = (src?: string) => action.from !== undefined && src === action.from;
      return jobs.map((j) =>
        j.after?.includes(action.id) || growing(j.spec?.url) || j.render?.media.some((m) => growing(m.src))
          ? {
              ...j,
              after: j.after?.filter((id) => id !== action.id),
              render: j.render && { ...j.render, media: j.render.media.map((m) => (takes(m) || growing(m.src) ? { ...m, src: action.path, local: true } : m)) },
              spec: j.spec && { ...j.spec, url: action.path },
            }
          : j,
      );
    }
    case "pause":
      return jobs.map((j) => (j.id === action.id && isRunning(j) ? { ...j, status: "paused" } : j));
    case "resume":
      return jobs.map((j) => (j.id === action.id && j.status === "paused" ? { ...j, status: "waiting" } : j));
    case "pauseAll":
      // A live recording isn't paused: it has Stop instead.
      return jobs.map((j) => ((isRunning(j) && !j.record?.live) || j.status === "waiting" ? { ...j, status: "paused" } : j));
    case "resumeAll":
      return jobs.map((j) => (j.status === "paused" ? { ...j, status: "waiting" } : j));
    case "clearFinished":
      return jobs.filter((j) => j.status !== "finished");
    case "tick":
      return simulateTick(jobs, action.now);
  }
}

function applyEngineEvent(jobs: Job[], event: JobEvent): Job[] {
  switch (event.kind) {
    case "progress":
      // No connection (jobs.rs `download`): it keeps what it has and goes on by itself.
      if (event.phase === "offline") return update(jobs, event.id, { status: "downloading", phase: "offline", speedBps: undefined, etaSeconds: undefined });
      return update(jobs, event.id, {
        status: event.phase === "downloading" || event.phase === "recording" ? "downloading" : "encoding",
        phase: event.phase,
        progress: event.percent,
        downloadedBytes: event.downloadedBytes ?? undefined,
        totalBytes: event.totalBytes ?? undefined,
        speedBps: event.speedBps ?? undefined,
        etaSeconds: event.etaSeconds ?? undefined,
      });
    case "done":
      return update(jobs, event.id, {
        status: "finished",
        progress: 100,
        outputPath: event.path,
        sizeMb: event.sizeBytes / 1_000_000,
        finishedAt: Date.now(),
      });
    case "failed":
      return update(jobs, event.id, { status: "failed", error: event.message });
    case "cancelled":
      return jobs.filter((j) => j.id !== event.id);
    case "paused":
      return update(jobs, event.id, { status: "paused", speedBps: undefined, etaSeconds: undefined });
  }
}

/**
 * Demo mode only (plain browser tab): advances simulated jobs and starts waiting
 * ones, oldest first, while a slot is free.
 */
function simulateTick(jobs: Job[], now: number): Job[] {
  let running = jobs.filter(isRunning).length;
  const next = jobs.map((j): Job => {
    const progress = j.progress ?? 0;
    if (j.status === "downloading") {
      const p = Math.min(100, progress + 6);
      if (p < 100) return { ...j, progress: p };
      return j.needsEncode
        ? { ...j, status: "encoding", phase: "encoding", progress: 0 }
        : { ...j, status: "finished", progress: 100, finishedAt: now };
    }
    if (j.status === "encoding") {
      const p = Math.min(100, progress + 9);
      return p < 100 ? { ...j, progress: p } : { ...j, status: "finished", progress: 100, finishedAt: now };
    }
    return j;
  });
  for (let i = next.length - 1; i >= 0 && running < MAX_RUNNING; i--) {
    if (next[i].status === "waiting") {
      next[i] = { ...next[i], status: "downloading", phase: "downloading" };
      running++;
    }
  }
  return next;
}

/**
 * The export queue. With `real`, jobs run through the Rust engine; otherwise they are
 * simulated so the UI can be explored in a browser.
 */
export function useQueue(initial: Job[], real: boolean, maxRunning = MAX_RUNNING) {
  // Real mode also brings back downloads paused before Craftora was last closed.
  const [jobs, dispatch] = useReducer(reducer, real ? [...loadPausedDownloads(), ...initial] : initial);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  // Downloads paused, waiting, or stopped by closing Craftora come back next time; stopped ones go on by themselves.
  const kept = real
    ? JSON.stringify(
        jobs
          .filter((j) => resumable(j) && (j.status === "paused" || j.status === "waiting" || isRunning(j)))
          .map((j) => ({ ...j, status: j.status === "paused" ? "paused" : "waiting", speedBps: undefined, etaSeconds: undefined })),
      )
    : "";
  useEffect(() => {
    if (real) savePausedDownloads(JSON.parse(kept));
  }, [real, kept]);

  // Real mode: follow the engine's progress events. Then, before anything starts, take back how downloads handed to
  // the tray ended while the window was closed (background.rs): finished ones don't download again, ones still
  // running are joined when started (jobs.rs `spawn_job`).
  const [ready, setReady] = useState(!real);
  const [openOn, setOpenOn] = useState<string | null>(null);
  useEffect(() => {
    if (!real) return;
    let live = true;
    const unlisten = onJobEvent((event) => dispatch({ type: "engine", event }));
    void unlisten
      .then(() => takeBackground())
      .then(({ events, openOn }) => {
        if (!live) return;
        for (const event of events) dispatch({ type: "engine", event });
        if (openOn) setOpenOn(openOn);
      })
      .catch(() => {})
      .finally(() => live && setReady(true));
    return () => {
      live = false;
      void unlisten.then((stop) => stop());
    };
  }, [real]);

  // Real mode: start waiting jobs, oldest first, while a slot is free.
  useEffect(() => {
    if (!real || !ready) return;
    // A live recording runs for hours: it doesn't take a download slot. An export's own downloads have slots of their own.
    let free = maxRunning - jobs.filter((j) => isRunning(j) && !j.record && !exportSource(j, jobs)).length;
    let sourcesFree = EXPORT_SOURCES - jobs.filter((j) => isRunning(j) && exportSource(j, jobs)).length;
    for (const job of [...jobs].reverse()) {
      if (free <= 0 && sourcesFree <= 0) break;
      if (job.status !== "waiting" || !(job.spec || job.render || job.prefetch)) continue;
      const source = exportSource(job, jobs);
      if ((source ? sourcesFree : free) <= 0) continue;
      if (job.after?.length) {
        // A download it waits for was cancelled or failed: its own error says why.
        const lost = job.after.find((id) => !jobs.some((j) => j.id === id && j.status !== "failed"));
        if (lost)
          dispatch({
            type: "failed",
            id: job.id,
            message: jobs.find((j) => j.id === lost)?.error ?? "The video it needs didn't download. Download it again, then add the export to the queue again.",
          });
        continue;
      }
      if (source) sourcesFree--;
      else free--;
      dispatch({ type: "started", id: job.id });
      const run = job.prefetch
        ? downloadMedia({ id: job.id, ...job.prefetch })
        : job.picture
          ? job.picture().then((blob) => saveImage(job.id, job.fileName, blob, job.render?.dir))
          : job.render
            ? startRender(job.render)
            : startJob(job.spec!);
      run.catch((err: Error) => dispatch({ type: "failed", id: job.id, message: err.message }));
    }
  }, [jobs, real, ready, maxRunning]);

  // Demo mode: simulated progress.
  const simulating = !real && jobs.some((j) => isRunning(j) || j.status === "waiting");
  useEffect(() => {
    if (!simulating) return;
    const timer = window.setInterval(() => dispatch({ type: "tick", now: Date.now() }), 1000);
    return () => window.clearInterval(timer);
  }, [simulating]);

  const cancel = useCallback(
    (id: string) => {
      const all = jobsRef.current;
      const job = all.find((j) => j.id === id);
      // An export's own video download goes with it, unless another export waits for it too.
      const own = all.filter((v) => v.prefetch?.forExport && job?.after?.includes(v.id) && !all.some((e) => e.id !== id && e.after?.includes(v.id)));
      for (const target of [id, ...own.map((v) => v.id)]) {
        const j = all.find((x) => x.id === target);
        if (real) void cancelJob(target);
        // A download that isn't running may still have saved parts: they're removed here.
        if (real && j && resumable(j) && !isRunning(j)) void discardDownload(target).catch(() => {});
        dispatch({ type: "remove", id: target });
      }
    },
    [real],
  );
  const pause = useCallback(
    (id: string) => {
      // Real downloads stop now and say "paused" when they have (a `paused` engine event).
      if (real) void pauseJob(id);
      else dispatch({ type: "pause", id });
    },
    [real],
  );
  const pauseAll = useCallback(() => {
    if (real) for (const j of jobsRef.current) if (isRunning(j) && !j.record?.live) void pauseJob(j.id);
    dispatch({ type: "pauseAll" });
  }, [real]);

  return {
    jobs,
    /** The page a notification clicked while the window was closed asks for (background.rs `open_main`). */
    openOn,
    /** Everything but live recordings. Downloads go on from where they were (`resumable`); exports start again. */
    canPauseJob: useCallback((job: Job) => !job.record?.live, []),
    add: useCallback((job: Job) => dispatch({ type: "add", job }), []),
    started: useCallback((id: string) => dispatch({ type: "started", id }), []),
    failed: useCallback((id: string, message: string) => dispatch({ type: "failed", id, message }), []),
    cancel,
    retry: useCallback((id: string) => dispatch({ type: "retry", id }), []),
    remove: useCallback((id: string) => dispatch({ type: "remove", id }), []),
    /** A download's chosen name, or where its file is now. */
    edit: useCallback((id: string, patch: Pick<Job, "rename" | "outputPath">) => dispatch({ type: "edit", id, patch }), []),
    /** A download for editing or a recording finished as `path` (`from`: its unfinished copy): exports waiting for it can start. */
    downloaded: useCallback((id: string, mediaId: string, path: string, from?: string) => dispatch({ type: "downloaded", id, mediaId, path, from }), []),
    pause,
    resume: useCallback((id: string) => dispatch({ type: "resume", id }), []),
    pauseAll,
    resumeAll: useCallback(() => dispatch({ type: "resumeAll" }), []),
    clearFinished: useCallback(() => dispatch({ type: "clearFinished" }), []),
  };
}

export type Queue = ReturnType<typeof useQueue>;
