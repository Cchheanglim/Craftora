import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { clipBase, emptyProject, type Project } from "../src/project/model";

// Four text layers, top first: d, c, b, a (each new layer goes on top).
function poster(): Project {
  let p: Project = { ...emptyProject(), image: { width: 1080, height: 1350, background: "#ffffff" } };
  for (const id of ["a", "b", "c", "d"]) p = applyEdit(p, { type: "addText", clipId: id, at: 0, text: id });
  return p;
}
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;
const clipped = (p: Project, ...ids: string[]) => ids.reduce((q, id) => applyEdit(q, { type: "updateClip", clipId: id, patch: { clipped: true } }), p);
const baseOf = (p: Project, id: string) => clipBase(p, clip(p, id))?.id;

test("a clipped layer shows through the nearest layer under it that isn't clipped", () => {
  const p = clipped(poster(), "d", "c");
  expect([baseOf(p, "d"), baseOf(p, "c"), baseOf(p, "b"), baseOf(p, "a")]).toEqual(["b", "b", undefined, undefined]);
  // Released: a plain layer again.
  const back = applyEdit(p, { type: "updateClip", clipId: "c", patch: { clipped: undefined } });
  expect([baseOf(back, "d"), baseOf(back, "c")]).toEqual(["c", undefined]);
  // Saved and opened again.
  const reopened: Project = JSON.parse(JSON.stringify(p));
  expect([baseOf(reopened, "d"), baseOf(reopened, "c")]).toEqual(["b", "b"]);
});

test("no base at the bottom, across a group's edge or onto an adjustment layer", () => {
  const trackOf = (p: Project, id: string) => clip(p, id).trackId;
  expect(baseOf(clipped(poster(), "a"), "a")).toBeUndefined();
  let g = poster();
  g = applyEdit(g, { type: "groupLayers", trackIds: [trackOf(g, "d")], groupId: "g1", name: "Group 1" });
  expect(baseOf(clipped(g, "d"), "d")).toBeUndefined();
  // Invert just above b: c is clipped straight onto it.
  const adj = clipped(applyEdit(poster(), { type: "addAdjustment", clipId: "adj", adjustment: { kind: "invert" }, name: "Invert 1", above: "b" }), "c");
  expect(baseOf(adj, "c")).toBeUndefined();
  // The adjustment layer itself clipped onto b: it changes b only.
  expect(baseOf(clipped(adj, "adj"), "adj")).toBe("b");
});
