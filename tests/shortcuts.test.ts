import { expect, test } from "bun:test";
import { SHORTCUTS, clashes } from "../src/lib/shortcuts";

test("no two shortcuts share a key where they both work", () => {
  expect(clashes().map(([a, b, key]) => `${key}: ${a.label} / ${b.label}`)).toEqual([]);
});

test("a clash is found: the same key in one editor, or everywhere and in an editor", () => {
  const list = [
    { keys: ["Ctrl+Q"], label: "A", group: "g", scope: "image" as const },
    { keys: ["ctrl+q"], label: "B", group: "g", scope: "image" as const },
    { keys: ["Ctrl+W"], label: "C", group: "g", scope: "app" as const },
    { keys: ["Ctrl+W"], label: "D", group: "g", scope: "video" as const },
    { keys: ["Ctrl+W"], label: "E", group: "g", scope: "image" as const, when: "x" },
    { keys: ["F2"], label: "F", group: "g", scope: "video" as const },
    { keys: ["F2"], label: "G", group: "g", scope: "image" as const },
  ];
  expect(clashes(list).map(([a, b]) => a.label + b.label)).toEqual(["AB", "CD", "CE"]);
  expect(SHORTCUTS.length).toBeGreaterThan(60);
});
