// Spot healing's and the Remove brush's fill off the page's thread (heal.ts `healLater`).
import { fullSize, heal, type HealJob } from "./heal";

self.onmessage = (e: MessageEvent<HealJob & { id: number }>) => {
  const { id, ...job } = e.data;
  try {
    const out = "answer" in job ? fullSize(job.rgba, job.w, job.h, job.answer) : heal(job.rgba, job.w, job.h, job.hole);
    self.postMessage({ id, rgba: out }, { transfer: [out.buffer] });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
