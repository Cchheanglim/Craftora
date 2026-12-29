import { describe, expect, it } from "vitest";
import { gifFrameAt, leaveGif, loadGif } from "../src/lib/gif";

describe("gifFrameAt", () => {
  const times = [0, 0.1, 0.25];
  const length = 0.4;

  it("returns 0 at t = 0", () => {
    expect(gifFrameAt(times, length, 0)).toBe(0);
  });

  it("returns the active frame index mid-frame", () => {
    expect(gifFrameAt(times, length, 0.05)).toBe(0);
    expect(gifFrameAt(times, length, 0.18)).toBe(1);
    expect(gifFrameAt(times, length, 0.35)).toBe(2);
  });

  it("returns the new frame index exactly on a frame start", () => {
    expect(gifFrameAt(times, length, 0.1)).toBe(1);
    expect(gifFrameAt(times, length, 0.25)).toBe(2);
  });

  it("loops past the end of the GIF", () => {
    expect(gifFrameAt(times, length, 0.4)).toBe(0);
    expect(gifFrameAt(times, length, 0.45)).toBe(0);
    expect(gifFrameAt(times, length, 0.55)).toBe(1);
    expect(gifFrameAt(times, length, 1.05)).toBe(2);
  });

  it("returns 0 for negative times", () => {
    expect(gifFrameAt(times, length, -0.1)).toBe(0);
    expect(gifFrameAt(times, length, -5)).toBe(0);
  });
});

describe("loadGif", () => {
  it("lets go of the oldest GIFs no layer shows, never of one that's shown", async () => {
    const closed: string[] = [];
    const page = globalThis as Record<string, unknown>;
    const before = { fetch: page.fetch, ImageDecoder: page.ImageDecoder, createImageBitmap: page.createImageBitmap };
    page.fetch = async (url: string) => ({ ok: true, blob: async () => ({ arrayBuffer: async () => url }) });
    page.ImageDecoder = class {
      completed = Promise.resolve();
      tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 1 } };
      from: string;
      constructor({ data }: { data: string }) {
        this.from = data;
      }
      decode = async () => ({ image: { duration: 100_000, name: this.from, close() {} } });
      close() {}
    };
    // 40 MB each: one that isn't shown is kept, two are not.
    page.createImageBitmap = async ({ name }: { name: string }) => ({ width: 1000, height: 10_000, close: () => closed.push(name) });
    try {
      for (const url of ["shown", "shown", "old", "new"]) await loadGif(url);
      for (const url of ["shown", "old", "new"]) leaveGif(url, 0);
      await new Promise((r) => setTimeout(r, 20));
      expect(closed).toEqual(["old"]);
      await loadGif("old");
      expect(closed).toEqual(["old"]);
    } finally {
      Object.assign(page, before);
    }
  });
});
