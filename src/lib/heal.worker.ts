// Spot healing's fill off the page's thread (heal.ts `healLater`).
import { heal } from "./heal";

self.onmessage = (e: MessageEvent<{ id: number; rgba: Uint8ClampedArray; w: number; h: number; hole: Uint8Array }>) => {
  const { id, rgba, w, h, hole } = e.data;
  try {
    const out = heal(rgba, w, h, hole);
    self.postMessage({ id, rgba: out }, { transfer: [out.buffer] });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
