import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { emptyProject, layersOf, type Project } from "../src/project/model";

const order = (p: Project) => layersOf(p).map((l) => l.clip.id);
const track = (p: Project, id: string) => layersOf(p).find((l) => l.clip.id === id)!.track;

// Top first: c, b, a.
function poster(): Project {
  let p: Project = { ...emptyProject(), image: { width: 1080, height: 1080, background: "#ffffff" } };
  for (const id of ["a", "b", "c"]) p = applyEdit(p, { type: "addText", clipId: id, at: 0 });
  return p;
}

test("a new layer goes just above the picked one, on top when none is picked", () => {
  const p = poster();
  expect(order(applyEdit(p, { type: "addText", clipId: "n", at: 0, over: "a" }))).toEqual(["c", "b", "n", "a"]);
  expect(order(applyEdit(p, { type: "addShape", clipId: "n", shape: "rectangle", at: 0 }))).toEqual(["n", "c", "b", "a"]);
  const copies = applyEdit(p, { type: "pasteClips", clips: [p.clips[0], p.clips[1]], newClipIds: ["x", "y"], at: 0, over: "b" });
  expect(order(copies).slice(0, 1)).toEqual(["c"]);
  expect(order(copies).slice(3)).toEqual(["b", "a"]);
});

test("it stays over what's clipped to the picked layer, and joins its group", () => {
  let p = applyEdit(poster(), { type: "updateClip", clipId: "b", patch: { clipped: true } });
  expect(order(applyEdit(p, { type: "addText", clipId: "n", at: 0, over: "a" }))).toEqual(["c", "n", "b", "a"]);
  let g = poster();
  g = applyEdit(g, { type: "groupLayers", trackIds: [track(g, "b").id, track(g, "a").id], groupId: "g", name: "Group 1" });
  const added = applyEdit(g, { type: "addText", clipId: "n", at: 0, over: "a" });
  expect(order(added)).toEqual(["c", "b", "n", "a"]);
  expect(track(added, "n").group).toBe("g");
});
