import { expect, test } from "bun:test";
import { defaultAxes } from "../src/lib/fonts";

/** A font file with just a table directory and, when given, an `fvar` table of these axes (tag, min, default, max). */
function font(axes?: [string, number, number, number][]): ArrayBuffer {
  const fvarAt = 12 + 16;
  const bytes = new ArrayBuffer(fvarAt + 16 + (axes?.length ?? 0) * 20);
  const v = new DataView(bytes);
  const tag = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  v.setUint32(0, 0x00010000);
  v.setUint16(4, 1);
  tag(12, axes ? "fvar" : "glyf");
  v.setUint32(12 + 8, fvarAt);
  if (axes) {
    v.setUint16(fvarAt + 4, 16); // axes right after the 16-byte header
    v.setUint16(fvarAt + 8, axes.length);
    v.setUint16(fvarAt + 10, 20);
    axes.forEach(([t, min, def, max], k) => {
      const at = fvarAt + 16 + k * 20;
      tag(at, t);
      [min, def, max].forEach((n, i) => v.setInt32(at + 4 + i * 4, n * 65536));
    });
  }
  return bytes;
}

test("a variable font is pinned at its own defaults; a fixed one is left alone", () => {
  expect(defaultAxes(font([["opsz", 14, 14, 32], ["wght", 100, 400, 900]]))).toBe('"opsz" 14, "wght" 400');
  expect(defaultAxes(font([["wght", 200, 800, 800], ["SOFT", 0, 0, 100]]))).toBe('"wght" 800, "SOFT" 0');
  expect(defaultAxes(font())).toBe("normal");
  // Cut short: no crash, the browser decides.
  expect(defaultAxes(font([["wght", 100, 400, 900]]).slice(0, 40))).toBe("normal");
});
