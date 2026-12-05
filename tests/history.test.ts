import { expect, test } from "bun:test";
import { newImageProject } from "../src/project/model";
import { reducer } from "../src/project/useProject";

// The History panel's list as useProject builds it: past names, now, then what can be redone.
const listed = (s: ReturnType<typeof reducer>) => [...(s.pastNames ?? []), s.name, ...(s.futureNames ?? [])];

test("each step is named by what made it, a drag by its first change, and names follow Undo and Redo", () => {
  let s = reducer({ project: newImageProject(1600, 900), past: [], future: [], name: "Open" }, { type: "edit", edit: { type: "addText", clipId: "t", at: 0, text: "Hi" }, transient: false });
  s = reducer(s, { type: "checkpoint" });
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { x: 0.2, y: 0.3 } }, transient: true });
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { size: 0.2 } }, transient: true });
  s = reducer(s, { type: "edit", edit: { type: "setImage", patch: { guides: { x: [400], y: [] } } }, transient: false });
  expect(listed(s)).toEqual(["Open", "New text layer", "Move", "Guides"]);
  s = reducer(reducer(s, { type: "undo" }), { type: "undo" });
  expect([s.name, s.past.length]).toEqual(["New text layer", 1]);
  expect(listed(s)).toEqual(["Open", "New text layer", "Move", "Guides"]);
  s = reducer(s, { type: "redo" });
  expect([s.name, listed(s)]).toEqual(["Move", ["Open", "New text layer", "Move", "Guides"]]);
  // A new change drops what could be redone.
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { clipped: true } }, transient: false });
  expect(listed(s)).toEqual(["Open", "New text layer", "Move", "Create clipping mask"]);
});
