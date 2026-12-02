import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { emptyProject, type Project } from "../src/project/model";

// Four text layers, top first: d, c, b, a (each new layer goes on top).
function poster(): Project {
  let p: Project = { ...emptyProject(), image: { width: 1080, height: 1350, background: "#ffffff" } };
  for (const id of ["a", "b", "c", "d"]) p = applyEdit(p, { type: "addText", clipId: id, at: 0, text: id });
  return p;
}
const order = (p: Project) => p.tracks.map((t) => p.clips.find((c) => c.trackId === t.id)?.id ?? "-");
const trackOf = (p: Project, id: string) => p.clips.find((c) => c.id === id)!.trackId;
const groupOf = (p: Project, id: string) => p.tracks.find((t) => t.id === trackOf(p, id))?.group;

test("grouping puts the layers side by side where the top one was; ungrouping keeps their places", () => {
  const p = poster();
  expect(order(p).filter((x) => x !== "-")).toEqual(["d", "c", "b", "a"]);
  const g = applyEdit(p, { type: "groupLayers", trackIds: [trackOf(p, "d"), trackOf(p, "b")], groupId: "g1", name: "Group 1" });
  const named = order(g).filter((x) => x !== "-");
  expect(named).toEqual(["d", "b", "c", "a"]);
  expect([groupOf(g, "d"), groupOf(g, "b"), groupOf(g, "c")]).toEqual(["g1", "g1", undefined]);
  expect(g.groups).toEqual([{ id: "g1", name: "Group 1" }]);

  const back = applyEdit(g, { type: "ungroup", groupId: "g1" });
  expect(order(back).filter((x) => x !== "-")).toEqual(named);
  expect(back.groups).toBeUndefined();
});

test("a layer moved between a group's layers joins it, and leaves it past the group's edge", () => {
  let p = poster();
  p = applyEdit(p, { type: "groupLayers", trackIds: [trackOf(p, "d"), trackOf(p, "c")], groupId: "g1", name: "Group 1" });
  // a (bottom) moved to between d and c.
  const at = p.tracks.findIndex((t) => t.id === trackOf(p, "c"));
  const joined = applyEdit(p, { type: "moveTrack", trackId: trackOf(p, "a"), to: at });
  expect(groupOf(joined, "a")).toBe("g1");
  // d (top of the group) moved up one, past the group's edge: out of it.
  const top = joined.tracks.findIndex((t) => t.id === trackOf(joined, "d"));
  const out = applyEdit(joined, { type: "moveTrack", trackId: trackOf(joined, "d"), to: Math.max(0, top - 1) });
  // Still at the group's edge: stays in it (nothing above it to leave past).
  expect(groupOf(out, "d")).toBe(top === 0 ? "g1" : undefined);
  // The panel says where it goes.
  const told = applyEdit(joined, { type: "moveTrack", trackId: trackOf(joined, "b"), to: 0, group: "g1" });
  expect(groupOf(told, "b")).toBe("g1");
});

test("a group's last layer gone, the group goes; a copy stays in its group; groups don't nest", () => {
  let p = poster();
  p = applyEdit(p, { type: "groupLayers", trackIds: [trackOf(p, "c"), trackOf(p, "b")], groupId: "g1", name: "Group 1" });
  const copy = applyEdit(p, { type: "duplicateClip", clipId: "c", newClipId: "c2" });
  expect(groupOf(copy, "c2")).toBe("g1");
  // d and a grouped: they land below g1, not inside it.
  const two = applyEdit(p, { type: "groupLayers", trackIds: [trackOf(p, "d"), trackOf(p, "a")], groupId: "g2", name: "Group 2" });
  const groups = two.tracks.map((t) => t.group ?? "-").filter((x, i, all) => x !== all[i - 1]);
  expect(groups.filter((x) => x !== "-").length).toBe(new Set(groups.filter((x) => x !== "-")).size);
  const hidden = applyEdit(p, { type: "updateTracks", trackIds: p.tracks.filter((t) => t.group === "g1").map((t) => t.id), patch: { hidden: true } });
  expect(hidden.tracks.filter((t) => t.hidden).length).toBe(2);
  const gone = applyEdit(applyEdit(p, { type: "moveTrack", trackId: trackOf(p, "c"), to: 0, group: null }), { type: "moveTrack", trackId: trackOf(p, "b"), to: 0, group: null });
  expect(gone.groups).toBeUndefined();
});
