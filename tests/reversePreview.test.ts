import { expect, test } from "bun:test";
import { mediaTimeAt, type Clip } from "../src/project/model";

// engine.ts looks at `window` when it loads (desktop app or browser preview).
(globalThis as { window?: object }).window ??= {};
const { reversedCopyTime } = await import("../src/lib/reversePreview");

test("a reversed copy shows the same moment of the media as the clip", () => {
  // The copy holds in..out played backwards: its time u shows the media at out - u.
  const clip = { start: 10, in: 2, out: 13.3, speed: 1.5, reverse: true } as Clip;
  for (const t of [10, 11.2, 15, 17.5]) {
    expect(reversedCopyTime(clip, t)).toBeCloseTo(clip.out - mediaTimeAt(clip, t), 9);
  }
  expect(reversedCopyTime(clip, 10)).toBe(0);
});
