import { expect, test } from "bun:test";
import { keepsShape } from "../src/project/model";

test("W and H keep the shape for photos and text unless unlinked, and for shapes only when linked", () => {
  expect(keepsShape({})).toBe(true);
  expect(keepsShape({ shape: "rect" })).toBe(false);
  expect(keepsShape({ shape: "rect", aspectLock: true })).toBe(true);
  expect(keepsShape({ aspectLock: false })).toBe(false);
});
