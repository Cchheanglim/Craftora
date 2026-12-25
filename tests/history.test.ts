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

test("a checkpoint nothing followed (a slider pressed, not moved) is no step: Undo goes past it", () => {
  let s = reducer({ project: newImageProject(1600, 900), past: [], future: [], name: "Open" }, { type: "edit", edit: { type: "addText", clipId: "t", at: 0, text: "Hi" }, transient: false });
  s = reducer(s, { type: "checkpoint" });
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { opacity: 0.5 } }, transient: true });
  s = reducer(reducer(s, { type: "checkpoint" }), { type: "checkpoint" });
  // Undo right after the blank checkpoints undoes the opacity change itself.
  const undone = reducer(s, { type: "undo" });
  expect([undone.name, undone.project.clips[0].opacity, undone.past.length]).toEqual(["New text layer", undefined, 1]);
  expect(listed(undone)).toEqual(["Open", "New text layer", "Opacity change"]);
  // The next change replaces the blank instead of stacking on it.
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { x: 0.1 } }, transient: false });
  expect(listed(s)).toEqual(["Open", "New text layer", "Opacity change", "Move"]);
});

test("a named change landing in the open step renames it (a collage drag that ended as a swap)", () => {
  let s = reducer({ project: newImageProject(1600, 900), past: [], future: [], name: "Open" }, { type: "edit", edit: { type: "addText", clipId: "t", at: 0, text: "Hi" }, transient: false });
  s = reducer(s, { type: "checkpoint" });
  s = reducer(s, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { x: 0.2 } }, transient: true });
  s = reducer(s, { type: "commit", project: { ...s.project }, transient: true, name: "Swap photos" });
  expect([listed(s), s.past.length]).toEqual([["Open", "New text layer", "Swap photos"], 2]);
  // Unnamed, it keeps the step's name.
  s = reducer(s, { type: "commit", project: { ...s.project }, transient: true });
  expect(s.name).toBe("Swap photos");
});

test("Esc during a drag leaves no step, unless something else became one meanwhile", () => {
  const start = reducer({ project: newImageProject(1600, 900), past: [], future: [], name: "Open" }, { type: "edit", edit: { type: "addText", clipId: "t", at: 0, text: "Hi" }, transient: false });
  const move = { type: "updateClip", clipId: "t", patch: { x: 0.2 } } as const;
  const dragged = reducer(reducer(start, { type: "checkpoint" }), { type: "edit", edit: move, transient: true });
  const dropped = reducer(dragged, { type: "drop", clips: start.project.clips });
  expect([dropped.project, dropped.name, dropped.past.length]).toEqual([start.project, start.name, start.past.length]);
  const painted = reducer(dragged, { type: "edit", edit: { type: "updateClip", clipId: "t", patch: { opacity: 0.5 } }, transient: false });
  expect(reducer(painted, { type: "drop", clips: start.project.clips })).toBe(painted);
  // What could be redone before the drag still can, unless the drag went through.
  const undone = reducer(painted, { type: "undo" });
  const again = reducer(reducer(undone, { type: "checkpoint" }), { type: "edit", edit: move, transient: true });
  expect(again.future).toEqual([]);
  const back = reducer(reducer(again, { type: "drop", clips: undone.project.clips }), { type: "redo" });
  expect([back.project, listed(back)]).toEqual([painted.project, listed(painted)]);
  // Pressed without moving: nothing is lost either.
  expect(reducer(reducer(undone, { type: "checkpoint" }), { type: "redo" }).project).toBe(painted.project);
});
