import { expect, test } from "bun:test";
import { isLutFile } from "../src/lib/engine";
import { freeGroupName, putInGroup, readGroups } from "../src/lib/groups";

const groups = [
  { name: "Cats", paths: ["a", "b"] },
  { name: "Arrows", paths: ["c"] },
];

test("something is in one group at most, and a new group is made when it's needed", () => {
  expect(putInGroup(groups, ["a", "d"], "Arrows")).toEqual([
    { name: "Cats", paths: ["b"] },
    { name: "Arrows", paths: ["c", "a", "d"] },
  ]);
  expect(putInGroup(groups, ["b"], "New")[2]).toEqual({ name: "New", paths: ["b"] });
  expect(putInGroup(groups, ["c"])[1]).toEqual({ name: "Arrows", paths: [] });
  // Into the group it's in already: once.
  expect(putInGroup(groups, ["a"], "Cats")[0].paths).toEqual(["b", "a"]);
});

test("two groups never have the same name", () => {
  expect(freeGroupName(groups, "  Dogs ")).toBe("Dogs");
  expect(freeGroupName(groups, "cats")).toBe("cats 2");
  expect(freeGroupName(groups, "All")).toBe("All 2");
  expect(freeGroupName(groups, "  ")).toBe("");
});

test("saved groups come back, and a damaged list is no list", () => {
  expect(readGroups(JSON.stringify(groups))).toEqual(groups);
  expect(readGroups('[{"name":"Cats","paths":["a",1]},null,{"name":2},"x"]')).toEqual([{ name: "Cats", paths: ["a"] }]);
  for (const bad of [null, undefined, "", "{", '{"name":"Cats"}']) expect(readGroups(bad)).toEqual([]);
});

test("a dropped .cube file is told apart as a LUT, whatever its case", () => {
  expect(isLutFile("C:/looks/Warm.CUBE")).toBe(true);
  expect(isLutFile("C:/looks/cube.png")).toBe(false);
});
