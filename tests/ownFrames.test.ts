import { expect, test } from "bun:test";
import { framePieces } from "../src/lib/frames";

const area = (pieces: number[][], w: number, h: number) => pieces.reduce((sum, p) => sum + p[w] * p[h], 0);

test("a frame of the picture's own shape is only scaled", () => {
  for (const [sx, sy, sw, sh, x, y, w, h] of framePieces(1500, 1000, 3000, 2000)) {
    expect([x, y, w, h].map((v) => Math.round(v))).toEqual([sx * 2, sy * 2, sw * 2, sh * 2].map((v) => Math.round(v)));
  }
});

test("on another shape the corners keep theirs and the whole picture is covered", () => {
  const pieces = framePieces(1500, 1000, 900, 1600);
  for (const i of [0, 2, 6, 8]) expect([pieces[i][6], pieces[i][7]].map(Math.round)).toEqual([300, 300]);
  expect(area(pieces, 2, 3)).toBeCloseTo(1500 * 1000);
  expect(area(pieces, 6, 7)).toBeCloseTo(900 * 1600);
});
