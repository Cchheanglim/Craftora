import { expect, test } from "bun:test";

// engine.ts is meant for the desktop window.
(globalThis as { window?: unknown }).window ??= {};
const { besideOf } = await import("../src/lib/engine");

test("files moved together are looked for beside the one the person found", () => {
  expect(besideOf("E:\\Moved\\rain.mp4", "D:\\Old place\\clouds 1.2.mp4")).toBe("E:\\Moved\\clouds 1.2.mp4");
  expect(besideOf("E:\\rain.mp4", "D:/Old/wind.mp3")).toBe("E:\\wind.mp3");
});
