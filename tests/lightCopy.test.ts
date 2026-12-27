import { expect, test } from "bun:test";
import type { MediaSource } from "../src/types";

(globalThis as { window?: object }).window ??= {};
const { isHeavy } = await import("../src/lib/lightCopy");

const video = (label: string, kind = "video") => ({ streams: [{ kind, label }] }) as unknown as Pick<MediaSource, "streams">;

test("only a video with more lines than the limit gets a small copy", () => {
  expect(isHeavy(video("2160p"), 1080)).toBe(true);
  expect(isHeavy(video("1080p"), 1080)).toBe(false);
  // A slow PC gets copies of 1080p videos too.
  expect(isHeavy(video("1080p"), 720)).toBe(true);
  // A sound, or a video whose size isn't known.
  expect(isHeavy(video("320 kbps", "audio"), 1080)).toBe(false);
  expect(isHeavy(video("Video"), 1080)).toBe(false);
});
