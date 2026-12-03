import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TOOLS } from "../src/assistant/tools";
import { EFFECT_TABS, FILTER_TABS, LOOKS, PICTURE_EFFECTS } from "../src/project/effects";
import { TRANSITION_KINDS, TRANSITION_TABS } from "../src/project/model";
import { SHAPES, SHAPE_TABS } from "../src/project/shapes";

test("every filter, effect, transition and shape is in exactly one of its tool tab's own tabs", () => {
  const once = (all: string[], placed: string[]) => expect([...placed].sort()).toEqual([...all].sort());
  once(LOOKS.map((l) => l.id), FILTER_TABS.flatMap((t) => [...t.looks]));
  once(TRANSITION_KINDS.map((t) => t.kind), TRANSITION_TABS.flatMap((t) => t.kinds));
  once(SHAPES.map((s) => s.id), SHAPE_TABS.flatMap((t) => t.shapes));
  // The video editor's effects show by category (the old ones and the Image editor's still ones aren't offered there).
  const shown = PICTURE_EFFECTS.filter((e) => e.category !== "old" && e.category !== "still");
  expect(shown.every((e) => EFFECT_TABS.some((t) => t.id === e.category))).toBe(true);
});

const css = readFileSync(new URL("../src/components/FxPanel.css", import.meta.url), "utf8");

test("every picture effect has a unique id, a label, and a picker card entry", () => {
  expect(PICTURE_EFFECTS.length).toBeGreaterThanOrEqual(34);
  const ids = PICTURE_EFFECTS.map((e) => e.id);
  expect(new Set(ids).size).toBe(PICTURE_EFFECTS.length);
  const labels = PICTURE_EFFECTS.map((e) => e.label);
  expect(new Set(labels).size).toBe(PICTURE_EFFECTS.length);

  const effectDescription = JSON.stringify(TOOLS.find((t) => t.name === "update_clip"));
  for (const effect of PICTURE_EFFECTS) {
    expect(effect.id.trim().length).toBeGreaterThan(0);
    expect(effect.label.trim().length).toBeGreaterThan(0);
    expect(css).toContain(`.fx-tile.is-${effect.id}`);
    // Image-editor-only effects (Halftone) have no video export, so the assistant isn't offered them.
    if (effect.category !== "still") expect(effectDescription).toContain(effect.id);
  }
});

test("every transition kind has a unique id, a label, and a picker card entry", () => {
  expect(TRANSITION_KINDS.length).toBe(29);
  const ids = TRANSITION_KINDS.map((t) => t.kind);
  expect(new Set(ids).size).toBe(TRANSITION_KINDS.length);
  const labels = TRANSITION_KINDS.map((t) => t.label);
  expect(new Set(labels).size).toBe(TRANSITION_KINDS.length);

  const transitionTool = TOOLS.find((t) => t.name === "set_transition")!;
  const kindProp = (transitionTool.parameters.properties as { kind: { enum: string[]; description: string } }).kind;
  for (const transition of TRANSITION_KINDS) {
    expect(transition.kind.trim().length).toBeGreaterThan(0);
    expect(transition.label.trim().length).toBeGreaterThan(0);
    expect(css).toContain(`.fx-tile.is-${transition.kind}`);
    expect(kindProp.enum).toContain(transition.kind);
    expect(kindProp.description).toContain(transition.kind);
  }
});
