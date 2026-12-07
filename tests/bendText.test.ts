import { describe, expect, test } from "bun:test";
import { bentPieces } from "../src/lib/textPicture";
import { stepName } from "../src/project/stepName";

// Every letter 10 px wide; "AV" kerned 3 px tighter.
const measure = (run: string) => [...run].length * 10 - (run.includes("AV") ? 3 : 0);
// Baseline in the middle of the line box: a single line's circle is the middle's own.
const bend = (lines: string[], amount: number) => bentPieces(lines, measure, 20, 10, amount);

describe("bent text", () => {
  test("an arch is symmetric, its ends lower and leaning out", () => {
    const { pieces, width } = bend(["ABCD"], 0.5);
    expect(pieces.map((p) => p.text)).toEqual(["A", "B", "C", "D"]);
    const [first, last] = [pieces[0], pieces[3]];
    expect(first.x + last.x).toBeCloseTo(width);
    expect(first.y).toBeCloseTo(last.y);
    expect(first.angle).toBeCloseTo(-last.angle);
    expect(first.angle).toBeLessThan(0);
    expect(first.y).toBeGreaterThan(pieces[1].y);
  });

  test("a negative bend hangs down: ends higher, leaning in", () => {
    const { pieces } = bend(["ABCD"], -0.5);
    expect(pieces[0].y).toBeLessThan(pieces[1].y);
    expect(pieces[0].angle).toBeGreaterThan(0);
  });

  test("a full bend makes the line a whole circle", () => {
    // The first letter's middle is 15 of the line's 40 px left of its middle: 3/8 of the way round.
    expect(bend(["ABCD"], 1).pieces[0].angle).toBeCloseTo((-3 / 4) * Math.PI);
  });

  test("letters keep their kerning", () => {
    const { pieces } = bend(["AVA"], 0.0001);
    expect(pieces[1].x - pieces[0].x).toBeCloseTo(7, 2);
    expect(pieces[2].x - pieces[1].x).toBeCloseTo(10, 2);
  });

  test("every piece lies in the box", () => {
    const { pieces, width, height } = bend(["HELLO", "WORLD!"], 0.8);
    for (const p of pieces) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(width);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(height);
    }
  });

  test("Khmer letters stay whole; joined scripts go a word at a time, right to left", () => {
    expect(bend(["ស្រុក"], 0.3).pieces.map((p) => p.text)).toEqual(["ស្រុ", "ក"]);
    const arabic = bend(["مرحبا بالعالم"], 0.3).pieces;
    expect(arabic.map((p) => p.text)).toEqual(["مرحبا", " ", "بالعالم"]);
    expect(arabic[0].x).toBeGreaterThan(arabic[2].x);
  });

  test("no text, no pieces", () => {
    expect(bend([""], 0.5)).toEqual({ pieces: [], width: 0, height: 20 });
  });

  test("its History step", () => {
    expect(stepName({ type: "updateClip", clipId: "t", patch: { bend: 0.4 } })).toBe("Warp text");
  });
});
