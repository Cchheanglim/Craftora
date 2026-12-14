import { expect, test } from "bun:test";
import { STICKERS, STICKER_GROUPS } from "../src/lib/stickers";

test("stickers: each once, in a known group; badges have words, doodles take the front colour", () => {
  expect(new Set(STICKERS.map((s) => s.id)).size).toBe(STICKERS.length);
  for (const s of STICKERS) {
    expect(STICKER_GROUPS).toContain(s.group);
    expect(s.aspect).toBeGreaterThan(0.2);
    expect(s.aspect).toBeLessThan(2);
    expect(Boolean(s.text)).toBe(s.group === "Badges and labels");
    expect(Boolean(s.inked)).toBe(s.group === "Doodles and arrows");
    if (s.text) {
      expect(s.text.words.trim().length).toBeGreaterThan(0);
      expect(s.text.colour).toMatch(/^#[0-9a-f]{6}$/);
      expect(s.text.size).toBeGreaterThan(0);
    }
  }
  // Every group has something in it.
  for (const g of STICKER_GROUPS) expect(STICKERS.some((s) => s.group === g)).toBe(true);
});
