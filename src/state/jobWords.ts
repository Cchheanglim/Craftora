/** A running job in words, for its row in the Queue box, Exports and Downloads. (The tray's: background.rs.) */
import type { Job } from "../types";
import type { FolderNews } from "../lib/engine";
import { formatClock } from "../lib/timecode";
import { formatSize } from "../project/exportPlan";
import { resumable } from "./useQueue";

const mb = (bytes: number) => formatSize(bytes / 1_000_000);

/** What happened to a folder Craftora saves in, for the message on top (folders.rs `News`). */
export function folderText({ kind, was, now }: FolderNews, backup: string): string {
  if (kind === "moved") return `Your folder has a new name or place: ${now}. Craftora saves there from now on.`;
  if (kind === "remade") return `This folder was gone, so Craftora made it again: ${was}. If you moved it, pick where it is now.`;
  if (kind === "gone") return `Craftora can't find this folder: ${was}.${was === backup ? "" : ` Finished files go to your backup folder until it's back: ${backup}.`}`;
  return `Craftora couldn't save in ${was}, so your file is in ${now}.`;
}

/** What it's doing now. */
export function statusText(job: Job): string {
  switch (job.status) {
    case "downloading":
      if (job.phase === "offline") return "No connection · goes on by itself";
      // An export's videos, all downloading together (useQueue `shownAs`).
      if (job.sources && job.sourcesReady !== undefined) return `Downloading ${job.sources} videos · ${job.sourcesReady} ready`;
      return job.record?.live && job.downloadedBytes === undefined ? "Recording live" : "Downloading";
    case "encoding":
      if (job.phase === "smoothing") return "Making smooth slow-mo";
      if (job.phase === "reversing") return "Reversing the clip";
      if (job.phase === "steadying") return "Steadying the video";
      if (job.phase === "enhancing") return "Enhancing with AI";
      if (job.phase === "sharpening") return "Sharpening with AI";
      return job.phase === "processing" ? "Finishing" : job.phase === "cutting" ? "Cutting" : "Exporting";
    case "paused":
      // An export can't go on from the middle of a cut or an encode.
      // (Still downloading its video: that part goes on.)
      return !resumable(job) && !job.after?.length && (job.spec || job.render) ? "Paused · starts again when resumed" : "Paused";
    default:
      return job.after?.length ? `Waiting for its ${(job.sources ?? 1) > 1 ? "videos" : "video"} to download` : "Waiting";
  }
}

export function progressText(job: Job, now = Date.now()): string {
  if (job.status === "waiting" || job.progress === null) return "";
  const left = job.status === "downloading" ? job.etaSeconds : encodeLeft(job, now);
  return `${Math.round(job.progress)}%${left ? ` · ${formatClock(left)} left` : ""}`;
}

/**
 * The details under it. Downloading: how much of how much, the internet speed and, for an export's videos, what comes
 * after. Encoding: how far into the video it is and how fast it goes next to playing it.
 */
export function factsOf(job: Job, now = Date.now()): string[] {
  const facts: string[] = [];
  const downloading = job.status === "downloading";
  if ((downloading || job.status === "paused") && job.downloadedBytes !== undefined)
    facts.push(`${mb(job.downloadedBytes)}${job.totalBytes ? ` of ${mb(job.totalBytes)}` : ""}`);
  if (downloading && job.speedBps) facts.push(`${mb(job.speedBps)}/s`);
  if (downloading && job.phase === "offline" && job.sources && job.sourcesReady !== undefined) facts.push(`${job.sourcesReady} of ${job.sources} videos ready`);
  if (downloading && job.render && job.after?.length) facts.push(`next: making the ${job.kind === "audio" ? "sound" : "video"}`);
  if (job.status === "encoding" && job.phase === "encoding" && job.seconds && job.progress) {
    facts.push(`${formatClock((job.seconds * job.progress) / 100)} of ${formatClock(job.seconds)} made`);
    const left = encodeLeft(job, now);
    if (left) facts.push(`${((job.seconds * (100 - job.progress)) / 100 / left).toFixed(1)}× playing speed`);
  }
  return facts;
}

/** When each FFmpeg step was first seen running, and at what percent: its pace so far gives the time left. */
const firstSeen = new Map<string, { at: number; percent: number }>();
function encodeLeft(job: Job, now: number): number | undefined {
  // Timed from when it starts moving: FFmpeg can sit at 0% for a while as it starts.
  if (job.status !== "encoding" || !job.progress) return undefined;
  const key = `${job.id}:${job.phase}`;
  const seen = firstSeen.get(key);
  // A paused export starts over, so its percent goes back down: time it afresh.
  if (!seen || job.progress < seen.percent) {
    firstSeen.set(key, { at: now, percent: job.progress });
    return undefined;
  }
  const [done, seconds] = [job.progress - seen.percent, (now - seen.at) / 1000];
  return done >= 1 && seconds >= 3 ? (seconds / done) * (100 - job.progress) : undefined;
}
