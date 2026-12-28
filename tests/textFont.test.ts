import { expect, test } from "bun:test";
import { exportFont, fades, needsPage } from "../src/lib/textPicture";
import { pcFont, pcFontId, textFontFace } from "../src/project/model";

test("a PC font's id keeps its family and face weight, and the page draws that face", () => {
  const id = pcFontId({ family: "Cambria", weight: 700 });
  expect(id).toBe("pc:700:Cambria");
  expect(pcFont(id)).toEqual({ family: "Cambria", weight: 700 });
  expect(pcFont("pc:600:Odd: Name")).toEqual({ family: "Odd: Name", weight: 600 });
  expect([pcFont("arial"), pcFont(undefined), pcFont("pc:bold:Arial")]).toEqual([undefined, undefined, undefined]);
  expect(textFontFace("pc:600:Segoe UI Semibold")).toEqual({ family: '"Segoe UI Semibold", "Segoe UI", sans-serif', weight: 600 });
  // Quotes and backslashes in a name can't break the font line.
  expect(textFontFace('pc:400:A "B" \\C')?.family).toBe('"A \\"B\\" \\\\C", "Segoe UI", sans-serif');
  expect(textFontFace("impact")?.weight).toBe(400);
  expect(textFontFace(undefined)).toBeUndefined();
});

test("a text goes to the page's fonts only when no Windows font has all its letters", () => {
  expect(["Hello 2026 ©", "សួស្តី Hello", "♪ Hello", "你好 Hello", "안녕 Hello", "日本語です"].filter((t) => needsPage(t))).toEqual([]);
  expect(["Wow 😀", "I ❤️ it", "សួស្តី ♪", "សួស្តី 你好", "안녕 你好"].filter((t) => !needsPage(t))).toEqual([]);
  // A picked font draws the Latin words beside letters it hasn't got; one of the PC's may have them all.
  expect(["សួស្តី Hello", "សួស្តី 2026", "Step 1 → 2"].filter((t) => !needsPage(t, "impact"))).toEqual([]);
  expect([needsPage("Hello", "impact"), needsPage("សួស្តី", "impact"), needsPage("សួស្តី Hello", "pc:700:Khmer UI")]).toEqual([false, false, false]);
  // Khmer after Latin words on its line comes apart in FFmpeg; before them, or on a line of its own, it doesn't.
  expect(["Hello សួស្តី", "One\nHello សួស្តី", "Hello\nសួស្តី", "2026 សួស្តី"].map((t) => needsPage(t))).toEqual([true, true, false, false]);
  // One of the user's own may lack them: all of it came out in Khmer UI Bold.
  expect([needsPage("សួស្តី Hello", "pc:400:Made-up Hand"), needsPage("សួស្តី", "pc:400:Made-up Hand"), needsPage("Hello", "pc:400:Made-up Hand")]).toEqual([true, true, false]);
});

test("a text that fades, by itself or in its animation, is told from one that's solid all along", () => {
  const still = { fadeIn: 0, fadeOut: 0 };
  expect([fades({ ...still, fadeIn: 0.3 }), fades({ ...still, fadeOut: 1 }), fades({ ...still, motion: { alpha: [[0, 0], [0.5, 1]] } })]).toEqual([true, true, true]);
  expect([fades(still), fades({ ...still, motion: { dx: [[0, 0.1], [0.5, 0]] } })]).toEqual([false, false]);
});

test("a lit caption is measured in the font the export takes for letters the picked one lacks", () => {
  const font = (text: string, picked?: "impact" | "pc:700:DengXian") => exportFont({ text, font: picked });
  expect([font("Hello"), font("Hello", "impact")]).toEqual([undefined, "impact"]);
  expect([font("សួស្តី", "impact"), font("♪ Hello")]).toEqual(["pc:700:Khmer UI", "arial"]);
  expect([font("Hello 你好", "impact"), font("♪ 你好"), font("Wow！")]).toEqual(Array(3).fill("pc:700:Microsoft YaHei"));
  expect([font("日本語です"), font("Hello 안녕 世界")]).toEqual(["pc:700:Yu Gothic", "pc:700:Malgun Gothic"]);
  // A PC font is picked for its letters.
  expect([font("你好", "pc:700:DengXian"), font("សួស្តី", "pc:700:DengXian")]).toEqual(["pc:700:DengXian", "pc:700:DengXian"]);
});
