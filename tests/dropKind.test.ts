import { expect, test } from "bun:test";
import { isCaptionFile, isLutFile } from "../src/lib/dropKind";

test("dropped LUT and caption files are told apart by name, whatever its case", () => {
  expect(isLutFile("C:/looks/Warm.CUBE")).toBe(true);
  expect(isLutFile("C:/looks/cube.png")).toBe(false);
  for (const name of ["a.srt", "b.VTT", "c.lrc"]) expect(isCaptionFile(name)).toBe(true);
  expect(isCaptionFile("C:/srt/clip.mp4")).toBe(false);
});
