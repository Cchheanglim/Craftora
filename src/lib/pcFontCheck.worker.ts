import { cssFamily, type PcFont } from "../project/model";

// Which PC fonts the page really draws by name, at their face's weight (lib/fonts.ts `loadPcFonts`). A few DirectWrite
// families don't resolve in CSS: the screen would show Segoe UI while the video export draws the real font. Here, not
// on the page: the first measuring loads every font (about a second).
self.onmessage = (e: MessageEvent<PcFont[]>) => {
  const ctx = new OffscreenCanvas(1, 1).getContext("2d")!;
  const width = (font: string) => ((ctx.font = font), ctx.measureText("Hamburgefontsiv 0123 WMiil").width);
  // A family that doesn't resolve leaves the fallback measuring the same, whichever fallback it is.
  postMessage(e.data.map((f) => ["monospace", "serif"].some((other) => width(`${f.weight} 40px ${cssFamily(f.family)}, ${other}`) !== width(`${f.weight} 40px ${other}`))));
};
