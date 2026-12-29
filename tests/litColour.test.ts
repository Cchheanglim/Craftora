import { expect, test } from "bun:test";
import { litColour } from "../src/project/model";

const YELLOW = "#ffd60a";

test("the word being said is yellow, or a colour that shows where yellow wouldn't", () => {
  expect(litColour({ color: "#ffffff" })).toBe(YELLOW);
  expect(litColour({ color: "#ffffff", edge: "box" })).toBe(YELLOW);
  // Yellow or orange letters.
  expect(litColour({ color: YELLOW, edge: "outline", edgeColor: "#000000" })).toBe("#ffffff");
  expect(litColour({ color: "#ff9a1f", edge: "outline", edgeColor: "#8a1200" })).toBe("#ffffff");
  // A white outline.
  expect(litColour({ color: "#111111", edge: "outline", edgeColor: "#ffffff" })).toBe("#d81e3a");
  expect(litColour({ color: "#ff6fae", edge: "outline", edgeColor: "#ffffff" })).toBe("#d81e3a");
  // Dark letters on a yellow or a white box.
  expect(litColour({ color: "#111111", edge: "box", edgeColor: YELLOW })).toBe("#d81e3a");
  expect(litColour({ color: "#111111", edge: "box", edgeColor: "#ffffff" })).toBe("#d81e3a");
});

test("a lit word's own box stands out from the caption's box, and a picked colour is kept", () => {
  expect(litColour({ color: "#111111", edge: "box", edgeColor: YELLOW }, { box: true })).toBe("#ffffff");
  expect(litColour({ color: YELLOW, edge: "box", edgeColor: "#111111" }, { box: true })).toBe(YELLOW);
  expect(litColour({ color: YELLOW }, { color: YELLOW })).toBe(YELLOW);
});
