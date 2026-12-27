import { expect, test } from "bun:test";
import { jsonText } from "../src/lib/stored";

test("half an emoji doesn't stop a project from being saved", () => {
  // The text box keeps 500 characters; an emoji is two.
  const text = `${"a".repeat(499)}😀`.slice(0, 500);
  expect(JSON.stringify({ text })).toContain("\\ud83d");
  expect(JSON.parse(jsonText({ text })).text).toBe(`${"a".repeat(499)}\ufffd`);
  // Whole emoji, Khmer and typed backslashes stay as they are.
  const same = { a: "😀 សួស្តី", b: "C:\\ud83d\\x", c: "\\\\ud83d", d: 'say "hi"\n' };
  expect(jsonText(same)).toBe(JSON.stringify(same));
});
