/** What an export will hold, for the "Add to queue?" box: a line for each thing, nothing left for the user to guess. */
import type { ExportSettings } from "../types";
import { formatClock } from "../lib/timecode";
import { SHOWN_CAPTIONS, withShownCaptions } from "./actions";
import { behindOf, behindPicture } from "./behind";
import { PICTURE_EFFECTS, adjustSteps, lookLabel } from "./effects";
import { SPOKEN, TRANSITION_KINDS, isBlock, isCropped, isShape, isText, projectDuration, showsPicture, trackSilent, type Clip, type MediaItem, type Project } from "./model";

const number = (n: number) => n.toLocaleString("en-US");
const many = (n: number, one: string, more = `${one}s`) => `${number(n)} ${n === 1 ? one : more}`;
const unique = (names: (string | undefined)[]) => [...new Set(names.filter((n): n is string => Boolean(n)))];

/** Which captions a video has: "English, from the website", "made from its sound" or "from subs.srt". */
export function captionsFrom(m: MediaItem): string {
  const { label = "", url } = m.captions ?? {};
  if (label === SPOKEN) return "made from its sound";
  const site = url || m.source.captions?.label === label || m.source.captionTracks?.some((t) => t.label === label);
  return site ? `${label}, from the website` : `from ${label}`;
}

/** The Captions line. `captionsOn`: CC on the preview, which puts a video's own captions in the export. */
function captions(p: Project, video: boolean, captionsOn: boolean): string {
  const own = p.media.filter((m) => m.captions?.lines.length && p.clips.some((c) => c.mediaId === m.id));
  const names = [...new Set(own.map(captionsFrom))].join("; ");
  const track = p.tracks.filter((t) => t.name === "Captions");
  if (!video) return track.length || own.length ? "Not in it: a sound file has no picture to draw them on." : "None";
  const drawn = (tracks: { id: string; hidden?: boolean }[], from: Project) => from.clips.filter((c) => tracks.some((t) => t.id === c.trackId && !t.hidden)).length;
  if (track.length) {
    const n = drawn(track, p);
    if (!n) return "Not in it: the Captions track is hidden or empty.";
    return `${many(n, "line")} on the Captions track${names && ` (${names})`}, drawn into the picture. Hide that track to leave them out.`;
  }
  if (!own.length) return "None";
  const shown = withShownCaptions(p);
  const n = drawn(shown.tracks.filter((t) => t.id.startsWith(SHOWN_CAPTIONS)), shown);
  if (!captionsOn) return `Not in it: CC is off on the preview. There are ${many(n, "line")} (${names}).`;
  const unfinished = own.some((m) => m.captions?.partial) ? " They're still being made: only the lines so far will be in it." : "";
  return `${names[0].toUpperCase()}${names.slice(1)}: ${many(n, "line")}, drawn into the picture. Turn CC off on the preview to leave them out.${unfinished}`;
}

/** What the timeline is made of: "1 video (Clouds), 2 photos, 3 texts". */
function made(p: Project, clips: Clip[]): string {
  const media = p.media.filter((m) => clips.some((c) => c.mediaId === m.id));
  const kinds = { video: [] as MediaItem[], GIF: [] as MediaItem[], photo: [] as MediaItem[], sound: [] as MediaItem[] };
  for (const m of media) kinds[m.source.animated ? "GIF" : m.source.image ? "photo" : m.hasVideo ? "video" : "sound"].push(m);
  const pieces = clips.filter((c) => c.mediaId).length;
  const captionTracks = new Set(p.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  const texts = clips.filter((c) => isText(c) && !captionTracks.has(c.trackId)).length;
  const shapes = clips.filter(isShape).length;
  return [
    ...Object.entries(kinds).map(([kind, items]) => items.length > 0 && `${many(items.length, kind)}${items.length === 1 ? ` (${items[0].name})` : ""}`),
    texts > 0 && many(texts, "text"),
    shapes > 0 && many(shapes, "shape"),
  ].filter(Boolean).join(", ") + (pieces > media.length ? `, in ${many(pieces, "clip")}` : "");
}

/** Every line of the box about what's in the file, by name. The rest (size, folder, how it's made) is the panel's. */
export function exportFacts(p: Project, settings: ExportSettings, captionsOn: boolean): [string, string][] {
  const video = settings.output === "video";
  const gif = video && settings.videoContainer === "gif";
  const trackOf = (c: Clip) => p.tracks.find((t) => t.id === c.trackId);
  const pictures = video ? p.clips.filter((c) => !trackOf(c)?.hidden && (!c.mediaId || showsPicture(p, c))) : [];
  const sounds = gif ? [] : p.clips.filter((c) => p.media.find((m) => m.id === c.mediaId)?.hasAudio && !trackSilent(trackOf(c)) && (c.volume > 0 || c.keys?.volume?.length));
  const inIt = p.clips.filter((c) => pictures.includes(c) || sounds.includes(c));
  const some = (clips: Clip[], is: (c: Clip) => unknown, name: string) => (clips.some(is) ? name : undefined);

  const soundKind = video ? "Stereo, 192 kb/s" : settings.audioContainer === "mp3" ? "Stereo MP3, 320 kb/s" : `Stereo ${settings.audioContainer.toUpperCase()}, no quality lost`;
  const soundEdits = unique([
    some(sounds, (c) => c.volume !== 1 || c.keys?.volume?.length, "volume changed"),
    some(sounds, (c) => c.soundFadeIn || c.soundFadeOut || c.fadeIn || c.fadeOut, "fades"),
    some(sounds, (c) => c.denoise, "noise removed"),
    some(sounds, (c) => c.voice, "voice changed"),
    some(sounds, (c) => c.pitch, "pitch changed"),
    some(sounds, (c) => c.duck, "music lowered under speech"),
  ]);
  const looks = unique(pictures.map((c) => lookLabel(c.look)));
  const effects = unique(pictures.map((c) => PICTURE_EFFECTS.find((e) => e.id === c.effect)?.label));
  const behind = unique(pictures.map((c) => ({ blur: "its own picture, blurred", color: "one colour", picture: `a picture (${behindPicture(p, c)?.name})`, none: undefined })[behindOf(p, c)?.kind ?? "none"]));
  const transitions = inIt.filter((c) => c.transition);
  const edits = unique([
    some(inIt, (c) => c.speed !== 1 || c.curve, "speed"),
    some(inIt, (c) => c.reverse, "reversed"),
    some(pictures, (c) => c.cell, "split screen"),
    some(pictures, (c) => isCropped(c.crop), "crop"),
    some(pictures, (c) => c.mirror || c.rotate || c.angle, "turned or mirrored"),
    some(pictures, (c) => !isBlock(c) && c.adjust && adjustSteps(c.adjust).length, "colours adjusted"),
    some(pictures, (c) => isBlock(c) && c.adjust, "Adjust layer"),
    some(pictures, (c) => c.maskShape, "mask"),
    some(pictures, (c) => c.chroma, "colour removed"),
    some(pictures, (c) => c.blend && c.blend !== "normal", "blend"),
    some(pictures, (c) => c.steady, "steadied"),
    some(pictures, (c) => c.enhanced || (settings.enhance && c.mediaId), "AI enhance"),
    some(pictures, (c) => c.smooth, "smooth slow motion"),
    some(pictures, (c) => c.mediaId && (c.fadeIn || c.fadeOut), "fades"),
    some(pictures, (c) => c.anim, "animations"),
    some(pictures, (c) => c.keys && Object.values(c.keys).some((k) => k?.length), "keyframes"),
  ]);
  const hidden = video ? p.tracks.filter((t) => t.hidden && p.clips.some((c) => c.trackId === t.id)).length : 0;
  const muted = gif ? 0 : p.tracks.filter((t) => trackSilent(t) && p.clips.some((c) => c.trackId === t.id && p.media.find((m) => m.id === c.mediaId)?.hasAudio)).length;
  const leftOut = [hidden > 0 && many(hidden, "hidden track"), muted > 0 && `sound of ${many(muted, "muted track")}`].filter(Boolean).join(", ");

  const rows: [string, string | undefined | false][] = [
    ["Length", formatClock(projectDuration(p))],
    ["Made of", made(p, inIt)],
    ["Captions", captions(p, video, captionsOn)],
    ["Sound", video && (gif ? "None: a GIF has no sound." : sounds.length ? [soundKind, ...soundEdits].join(", ") : "None")],
    ["Sound", !video && [soundKind, ...soundEdits].join(", ")],
    ["Filters", looks.join(", ")],
    ["Effects", effects.join(", ")],
    ["Transitions", transitions.length > 0 && `${number(transitions.length)} (${unique(transitions.map((c) => TRANSITION_KINDS.find((t) => t.kind === c.transition!.kind)?.label)).join(", ")})`],
    ["Edits", edits.join(", ")],
    ["Behind the video", behind.join(", ")],
    ["Cover", video && !gif && p.cover && "Your cover picture"],
    ["Left out", leftOut],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}
