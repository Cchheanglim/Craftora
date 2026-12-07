import { expect, test } from "bun:test";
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
