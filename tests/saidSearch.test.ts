import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { emptyProject, mediaFromSource, type Project } from "../src/project/model";
import { saidSources, searchSaid } from "../src/lib/saidSearch";
import type { MediaSource } from "../src/types";

const file = (url: string, title: string): MediaSource => ({
  url,
  title,
  uploader: "",
  duration: 60,
  local: true,
  previewUrl: "",
  streams: [{ id: "local:video", kind: "video", label: "1080p", detail: "", sizeMb: 5 }],
});

function projectWith(url: string, title: string, lines: string[]): Project {
  const media = { ...mediaFromSource(file(url, title)), captions: { label: "Made", lines: lines.map((text, i) => ({ start: i * 4, end: i * 4 + 3, text })) } };
  return applyEdit(emptyProject(), { type: "importMedia", item: media });
}

test("finds a word said in any project's files, each file once, ignoring case and accents", () => {
  const a = projectWith("C:\\trip.mp4", "trip", ["We walked to the café", "Then the rain came"]);
  // The same file in another project, with fewer lines: the fuller captions win.
  const b = projectWith("C:\\trip.mp4", "trip", ["We walked to the café"]);
  const c = projectWith("C:\\talk.mp4", "talk", ["Rain   or shine, we film", "Nothing here"]);
  const sources = saidSources([a, b, c]);
  expect(sources.map((s) => [s.name, s.lines.length])).toEqual([
    ["trip.mp4", 2],
    ["talk.mp4", 2],
  ]);
  expect(searchSaid(sources, "CAFE").map((h) => [h.source.name, h.start])).toEqual([["trip.mp4", 0]]);
  expect(searchSaid(sources, "rain or").map((h) => h.source.name)).toEqual(["talk.mp4"]);
  expect(searchSaid(sources, "rain").length).toBe(2);
  expect(searchSaid(sources, "r")).toEqual([]);
  expect(searchSaid(sources, "rain", 1).length).toBe(1);
});
