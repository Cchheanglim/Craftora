// Spot healing's and the Remove brush's fill off the page's thread (heal.ts `healLater`).
import { heal, withDetail, type HealJob } from "./heal";

self.onmessage = (e: MessageEvent<HealJob & { id: number }>) => {
  const { id, rgba, w, h, hole, small, filled, side } = e.data;
  try {
    const out = small && filled && side ? withDetail(rgba, w, h, small, filled, side, hole) : heal(rgba, w, h, hole);
    self.postMessage({ id, rgba: out }, { transfer: [out.buffer] });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
