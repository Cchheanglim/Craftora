import { expect, test } from "bun:test";
import { SHORTCUTS, clashes, comboOf } from "../src/lib/shortcuts";

test("no two shortcuts share a key where they both work", () => {
  expect(clashes().map(([a, b, key]) => `${key}: ${a.label} / ${b.label}`)).toEqual([]);
});

test("a clash is found: the same key in one editor, or everywhere and in an editor", () => {
  const list = [
    { id: "a", keys: ["Ctrl+Q"], label: "A", group: "g", scope: "image" as const },
    { id: "b", keys: ["ctrl+q"], label: "B", group: "g", scope: "image" as const },
    { id: "c", keys: ["Ctrl+W"], label: "C", group: "g", scope: "app" as const },
    { id: "d", keys: ["Ctrl+W"], label: "D", group: "g", scope: "video" as const },
    { id: "e", keys: ["Ctrl+W"], label: "E", group: "g", scope: "image" as const, when: "x" },
    { id: "f", keys: ["F2"], label: "F", group: "g", scope: "video" as const },
    { id: "g", keys: ["F2"], label: "G", group: "g", scope: "image" as const },
  ];
  expect(clashes(list).map(([a, b]) => a.label + b.label)).toEqual(["AB", "CD", "CE"]);
  expect(SHORTCUTS.length).toBeGreaterThan(60);
});

test("each shortcut has its own id", () => {
  expect(new Set(SHORTCUTS.map((k) => k.id)).size).toBe(SHORTCUTS.length);
});

test("a key press reads as the list writes keys, by the key's place for letters and punctuation", () => {
  const press = (key: string, code: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) =>
    comboOf({ key, code, ctrlKey: !!mods.ctrl, metaKey: false, altKey: !!mods.alt, shiftKey: !!mods.shift });
  expect(press("Z", "KeyZ", { ctrl: true, shift: true })).toBe("Ctrl+Shift+Z");
  expect(press(":", "Semicolon", { ctrl: true, shift: true })).toBe("Ctrl+Shift+;");
  expect(press("'", "Quote", { ctrl: true })).toBe("Ctrl+'");
  expect(press("ArrowLeft", "ArrowLeft", { shift: true })).toBe("Shift+Left");
  expect(press(" ", "Space")).toBe("Space");
  expect(press("F6", "F6", { shift: true })).toBe("Shift+F6");
  expect(press("Backspace", "Backspace", { alt: true })).toBe("Alt+Backspace");
  expect(press("Control", "ControlLeft", { ctrl: true })).toBeNull();
  // AZERTY: the key printed A sits where QWERTY has Q; a Russian layout types я on the Z key.
  expect(press("a", "KeyQ", { ctrl: true })).toBe("Ctrl+A");
  expect(press("я", "KeyZ", { ctrl: true })).toBe("Ctrl+Z");
  // Every key in the list is one a press can make (no typo like "Ctrl + Z").
  const made = new Set(["Ctrl++"]);
  for (const k of SHORTCUTS.flatMap((s) => s.keys)) if (!made.has(k)) expect(k).toMatch(/^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9;'[\]\-=]|F\d{1,2}|Space|Left|Right|Up|Down|Escape|Enter|Tab|Delete|Backspace|Home|End)$/);
});
