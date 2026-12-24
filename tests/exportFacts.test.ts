import { expect, test } from "bun:test";
import { applyEdit, type EditAction } from "../src/project/actions";
import { exportFacts } from "../src/project/exportFacts";
import { planExport } from "../src/project/exportPlan";
import { SPOKEN, emptyProject, mediaFromSource, type Project } from "../src/project/model";
import { inPlayOrder, videosFolder } from "../src/project/exportPlan";
import type { ExportSettings, MediaSource } from "../src/types";

const settings = { output: "video", videoContainer: "mp4", audioContainer: "mp3", frameId: "1080p", quality: "fast", cutMode: "fast" } as ExportSettings;
const source = { local: true, url: "C:/made-up/clouds.mp4", title: "Clouds", duration: 60, streams: [{ id: "v", kind: "video", label: "1080p" }, { id: "a", kind: "audio", label: "Sound" }] } as unknown as MediaSource;
const edit = (p: Project, ...edits: EditAction[]) => edits.reduce(applyEdit, p);
const lines = [1, 5, 9].map((start) => ({ start, end: start + 2, text: `Line ${start}` }));

function clouds(captions?: Project["media"][number]["captions"], from: Partial<MediaSource> = {}): Project {
  const item = { ...mediaFromSource({ ...source, ...from }), captions };
  return edit(emptyProject(), { type: "importMedia", item }, { type: "addClip", clipId: "c", mediaId: item.id });
}
const row = (p: Project, term: string, on = true, s = settings) => exportFacts(p, s, on).find(([name]) => name === term)?.[1];

test("the box names the captions: which, from where, how many, and whether they're in the file", () => {
  const site = clouds({ label: "English", lines, url: "https://example.com/en.vtt" });
  expect(row(site, "Captions")).toBe("English, from the website: 3 lines, drawn into the picture. Turn CC off on the preview to leave them out.");
  // Two videos, captions from the same kind of place: said once.
  const twice = { ...site, media: [...site.media, { ...site.media[0], id: "again" }], clips: [...site.clips, { ...site.clips[0], id: "again", mediaId: "again", start: 60 }] };
  expect(row(twice, "Captions")).toStartWith("English, from the website: 6 lines");
  expect(row(site, "Captions", false)).toBe("Not in it: CC is off on the preview. There are 3 lines (English, from the website).");
  // Read by itself when the link was fetched (no url kept), and still known once it's downloaded.
  expect(row(clouds({ label: "Khmer", lines }, { captionTracks: [{ url: "https://example.com/km.vtt", label: "Khmer" }] }), "Captions")).toStartWith("Khmer, from the website: 3 lines");
  expect(row(clouds({ label: SPOKEN, lines, partial: true }), "Captions")).toBe("Made from its sound: 3 lines, drawn into the picture. Turn CC off on the preview to leave them out. They're still being made: only the lines so far will be in it.");
  expect(row(clouds({ label: "clouds.srt", lines }), "Captions")).toStartWith("From clouds.srt: 3 lines");
  expect(row(clouds(), "Captions")).toBe("None");
  expect(row(site, "Captions", true, { ...settings, output: "audio" })).toStartWith("Not in it: a sound file");
  // On the timeline they're counted as captions, not as texts, here and in the queue.
  const onTrack = edit(site, { type: "addCaptions", mediaId: site.media[0].id, trackId: "t" });
  expect(row(onTrack, "Captions")).toBe("3 lines on the Captions track (English, from the website), drawn into the picture. Hide that track to leave them out.");
  expect(row(onTrack, "Made of")).toBe("1 video (clouds.mp4)");
  const plan = planExport(onTrack, settings);
  expect(plan.kind !== "empty" && plan.summary).toEndWith("1 clip · 3 caption lines");
});

test("the box lists the sound, filters, effects, edits and what's left out", () => {
  const plain = clouds();
  expect(exportFacts(plain, settings, true).map(([term]) => term)).toEqual(["Length", "Made of", "Captions", "Sound"]);
  expect(row(plain, "Sound")).toBe("Stereo, 192 kb/s");
  expect(row(plain, "Sound", true, { ...settings, videoContainer: "gif" })).toBe("None: a GIF has no sound.");
  expect(row(plain, "Sound", true, { ...settings, output: "audio" })).toBe("Stereo MP3, 320 kb/s");
  const edited = edit(plain, { type: "setSpeed", clipId: "c", speed: 2 }, { type: "updateClip", clipId: "c", patch: { effect: "film-burn", look: "noir", volume: 0.5, mirror: true } });
  expect(row(edited, "Effects")).toBe("Film burn");
  expect(row(edited, "Filters")).toBe("Noir");
  expect(row(edited, "Edits")).toBe("speed, turned or mirrored");
  expect(row(edited, "Sound")).toBe("Stereo, 192 kb/s, volume changed");
  const muted = { ...plain, tracks: plain.tracks.map((t) => ({ ...t, muted: true })) };
  expect(row(muted, "Sound")).toBe("None");
  expect(row(muted, "Left out")).toBe("sound of 1 muted track");
});

test("an export's website videos arrive in a folder beside it, in the order they play", () => {
  expect([videosFolder("Clouds_edit.mp4"), videosFolder("Day 1.5 at sea.mp4")]).toEqual(["Clouds_edit videos", "Day 1.5 at sea videos"]);
  const link = (id: string) => ({ ...mediaFromSource({ ...source, local: false, url: `https://example.com/${id}` } as MediaSource), id });
  const items = ["rain", "clouds", "wind"].map(link);
  const p = edit(emptyProject(), ...items.map((item): EditAction => ({ type: "importMedia", item })), ...["wind", "rain", "clouds", "wind"].map((mediaId, i): EditAction => ({ type: "addClip", clipId: `c${i}`, mediaId })));
  expect(inPlayOrder(items, p.clips).map((m) => m.id)).toEqual(["wind", "rain", "clouds"]);
});

test("an export is named after its project, or its file in any script, and the name stays short", () => {
  const nameOf = (p: Project) => {
    const plan = planExport(p, settings);
    return plan.kind !== "empty" && plan.fileName;
  };
  const twoClips = (p: Project) => edit(p, { type: "addClip", clipId: "again", mediaId: p.media[0].id });
  expect(nameOf(clouds())).toBe("clouds_0000-0100.mp4");
  expect(nameOf(clouds(undefined, { url: "C:/made-up/ពពក និងភ្លៀង.mp4" }))).toBe("ពពកនិងភ្លៀង_0000-0100.mp4");
  expect(nameOf({ ...twoClips(clouds()), name: "Trip 1.5 to the sea, part 2" })).toBe("Trip15totheseapart2_edit.mp4");
  // Words are only told apart by spaces: a script without them can be one very long word. No letter is cut in two.
  const long = nameOf({ ...clouds(), name: "ភ្លៀ".repeat(40) }) as string;
  expect(long.length).toBeLessThan(80);
  expect(long.split("_")[0]).toBe("ភ្លៀ".repeat(Math.floor(60 / "ភ្លៀ".length)));
});

test("a file an MP4 can't hold as it is gets made again; MKV copies it, and sound alone is always made", () => {
  const kind = (detail: string, more: Partial<ExportSettings> = {}) => planExport(clouds(undefined, { streams: [{ id: "local:video", kind: "video", label: "1080p", detail, sizeMb: 1 }] }), { ...settings, ...more }).kind;
  for (const detail of ["H.264 + AAC", "HEVC · no sound", "VP9 + Opus", "AV1 + EAC3", ""]) expect([detail, kind(detail)]).toEqual([detail, "simple"]);
  for (const detail of ["VP8 + Vorbis", "WMV2 + WMAV2", "H.264 + PCM_U8", "PRORES · no sound"]) {
    expect([detail, kind(detail)]).toEqual([detail, "render"]);
    expect(kind(detail, { videoContainer: "mkv" })).toBe("simple");
  }
  expect(kind("H.264 + AAC", { output: "audio" })).toBe("render");
});
