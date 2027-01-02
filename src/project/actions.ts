/**
 * Every edit to a project is one of these named, serializable actions, applied by
 * `applyEdit`. The UI dispatches them; the AI assistant dispatches the same ones, and
 * Undo/Redo covers both.
 */
import { strengthMax } from "./effects";
import { keyedClip, shiftKeys, splitKeys } from "./keyframes";
import {
  layersOf,
  DEFAULT_IMAGE_LENGTH,
  DEFAULT_TEXT_LENGTH,
  MAX_CROP,
  MIN_CLIP,
  MAX_IMAGE_SIDE,
  NO_CROP,
  POSITIONS,
  mainTrack,
  showsPicture,
  averageSpeed,
  topSpeed,
  CURVE_SPEEDS,
  clipEnd,
  clipLength,
  curvePart,
  playedAt,
  isStill,
  captionLines,
  unmarked,
  transitionLength,
  meets,
  previousOnTrack,
  trackOrder,
  CAPTIONS,
  speakerColour,
  coloursUnder,
  spokenText,
  timelineTimeAt,
  mediaTimeAt,
  wordsIn,
  wordsTimed,
  clipToMark,
  HALF_FRAME,
  type CaptionLayout,
  type Clip,
  type LayerGroup,
  type MediaItem,
  type Project,
  type Track,
  type TranscriptWord,
  type Transition,
  type Collage,
} from "./model";
import { STRAIGHTEN_MAX, boxOf, cropOf } from "./crop";
import { cleanFx } from "./layerFx";
import type { Adjustment } from "./adjustments";
import { newShapeClip, type ShapeId } from "./shapes";
import type { Caption, CaptionLook } from "../types";

/** A new text's letter height, as a share of the frame's. */
export const TEXT_SIZE = 0.08;

export type ClipPatch = Partial<
  Pick<
    Clip,
    | "volume"
    | "keys"
    | "frame"
    | "unmutedVolume"
    | "voice"
    | "pitch"
    | "denoise"
    | "duck"
    | "steady"
    | "enhanced"
    | "curve"
    | "mirror"
    | "reverse"
    | "rotate"
    | "angle"
    | "smooth"
    | "look"
    | "lookAmount"
    | "adjust"
    | "chroma"
    | "effectStrength"
    | "effectSpeed"
    | "effect"
    | "shape"
    | "opacity"
    | "blend"
    | "clipped"
    | "aspectLock"
    | "fillOpacity"
    | "adjustment"
    | "maskDensity"
    | "maskFeather"
    | "style"
    | "name"
    | "outline"
    | "points"
    | "aspect"
    | "size"
    | "fill"
    | "x"
    | "y"
    | "pastX"
    | "pastY"
    | "text"
    | "color"
    | "font"
    | "edge"
    | "edgeColor"
    | "edgeSize"
    | "edgeBlur"
    | "glow"
    | "glowColor"
    | "spacing"
    | "bend"
    | "wrap"
    | "align"
    | "leading"
    | "anim"
    | "fadeIn"
    | "fadeOut"
    | "soundFadeIn"
    | "soundFadeOut"
    | "crop"
    | "behind"
    | "cell"
    | "straighten"
    | "fx"
    | "faces"
    | "parts"
    | "maskShape"
    | "maskX"
    | "maskY"
    | "maskW"
    | "maskH"
    | "maskAngle"
    | "maskSoft"
    | "maskRound"
    | "maskInvert"
    | "beats"
  >
>;

/** The tool a painted step was made with, for its History name (brush, eraser, bucket and gradient: none). */
export type PaintedBy = "remove" | "heal" | "healbrush" | "clone" | "blur" | "sharpen" | "smudge" | "skin" | "whiten" | "brighten" | "tint" | "liquify" | "enhance";

export type EditAction =
  | { type: "importMedia"; item: MediaItem }
  | { type: "removeMedia"; mediaId: string }
  | { type: "setMediaFormat"; mediaId: string; videoFormat?: string; audioFormat?: string }
  /** Remove background: a photo shows its cut-out (`source`), or its original again (no `source`). */
  | { type: "cutOut"; mediaId: string; source?: MediaItem["source"]; /** Only this layer changes: when others share its photo, it gets a photo entry of its own (`mediaId`). */ own?: { clipId: string; mediaId: string } }
  /**
   * Image editor: layer `clipId`'s photo painted on (brush, eraser, bucket, gradient); the cut-out's `original` stays.
   * When other layers share its photo, it gets a photo entry of its own, `newMediaId`. `place`: painted past its edges, where
   * the grown photo goes (lib/paint.ts `withRoom`).
   */
  | { type: "paint"; clipId: string; source: MediaItem["source"]; newMediaId: string; by?: PaintedBy; place?: Partial<Clip> }
  /** Image editor: layer `clipId`'s mask added or replaced (a greyscale PNG data URL), or deleted (null, which also clears `maskOff`). */
  | { type: "setMask"; clipId: string; mask: string | null }
  | { type: "setCollage"; collage: Collage | undefined }
  /** Image editor: layer `clipId`'s mask kept but not used (`off`), or used again. */
  | { type: "maskOff"; clipId: string; off: boolean }
  /**
   * Image editor: layer `clipId`'s mask applied: a photo gets the already-masked picture `source` (as `paint` does, a
   * photo entry of its own `newMediaId` when shared) and loses the mask; without `source` (text, shapes) nothing changes.
   */
  | { type: "applyMask"; clipId: string; source?: MediaItem["source"]; newMediaId?: string }
  /**
   * Without a track: videos and pictures go to the main track, sound to a free track below it. On
   * a magnetic track `at` picks the slot; elsewhere it's the start time (playhead).
   */
  | { type: "addClip"; clipId: string; mediaId: string; trackId?: string; at?: number; /** A picture's length (seconds); 5 s (a GIF's own) when missing. */ length?: number; /** Only this part of a video or sound (its own seconds); all of it when missing. */ part?: [number, number]; /** On a free track over the main one, never into its row. */ above?: boolean; over?: string }
  | { type: "addText"; clipId: string; at: number; text?: string; over?: string }
  /** The project's cover picture (a JPEG data URL), or none. */
  | { type: "setCover"; cover: string | null }
  /** The project's own name; empty goes back to its first file's name. */
  | { type: "renameProject"; name: string }
  /** A copied clip, pasted at `at` on its own track (or a free one there). */
  | { type: "pasteClip"; clip: Clip; newClipId: string; at: number; over?: string }
  /** Copied clips, as far apart as they were, the first at `at`. `newClipIds`: one for each. */
  | { type: "pasteClips"; clips: Clip[]; newClipIds: string[]; at: number; over?: string }
  /** Several clips at once: `clipId` goes to `start` on `trackId`, the others along with it. */
  | { type: "moveClips"; clipIds: string[]; clipId: string; start: number; trackId?: string }
  /** Every one of these that plays at `at`, cut there. `newClipIds`: one for each. */
  | { type: "splitClips"; clipIds: string[]; newClipIds: string[]; at: number }
  /** Picked and moved as one from now on (`group` absent: each on its own again). */
  | { type: "groupClips"; clipIds: string[]; group?: string }
  /** Another file in a clip's place, from that file's start, as long as the clip was (or the file is). */
  | { type: "replaceClipMedia"; clipId: string; mediaId: string }
  /** A filter (`look`) or effect block on track `trackId` (or another one free at `at`). */
  | { type: "addBlock"; clipId: string; at: number; length: number; trackId?: string; look?: Clip["look"]; effect?: Clip["effect"]; adjust?: Clip["adjust"] }
  /** A shape clip (`shapes.ts`) on track `trackId` (or another one free at `at`). */
  | { type: "addShape"; clipId: string; shape: ShapeId; at: number; length?: number; trackId?: string; over?: string }
  /** Image editor: an adjustment layer named `name`, just above the layer of clip `above` (else on top). */
  | { type: "addAdjustment"; clipId: string; adjustment: Adjustment; name: string; above?: string }
  /** The media's captions as text clips on a new "Captions" track, lined up with each of its clips. */
  | { type: "addCaptions"; mediaId: string; trackId: string }
  /** Moves or resizes every caption at once: the ones shown from the media and every clip on a "Captions" track. */
  | { type: "layoutCaptions"; patch: Partial<CaptionLayout> }
  /**
   * Changes caption text, `find` → `replace`: in every caption of every media, whatever the case
   * (and on "Captions" tracks); with `line`, only in that media's caption playing at `line.at`.
   */
  | { type: "editCaptions"; find: string; replace: string; line?: { mediaId: string; at: number } }
  /** One caption line's own look (the line saying media second `at`), over the captions' look; null takes it off. */
  | { type: "styleCaption"; mediaId: string; at: number; look: CaptionLook | null }
  /** On a magnetic track, `start` picks the slot: the clip goes where its left edge lands. */
  | { type: "moveClip"; clipId: string; start: number; trackId?: string }
  /** Moves one edge of a clip to a timeline time. `settle`: what it then runs into makes room (not while it's still being dragged). */
  | { type: "trimClip"; clipId: string; edge: "start" | "end"; time: number; settle?: boolean }
  /** Holds a clip's frame at `at` for `length` seconds: `mediaId` is the still of it; `newClipIds`: the clip's second part and the still. */
  | { type: "freezeClip"; clipId: string; at: number; length: number; mediaId: string; newClipIds: [string, string] }
  | { type: "splitClip"; clipId: string; newClipId: string; at: number }
  | { type: "duplicateClip"; clipId: string; newClipId: string }
  /** Removes these media-time ranges from a clip. `exact`: just these (words from the transcript), not padded silences of 0.25 s or more. */
  | { type: "cutSilences"; clipId: string; ranges: [number, number][]; exact?: boolean }
  | { type: "splitByChapters"; clipId: string }
  /** A marker at `at` (timeline seconds) on `clipId` or on the timeline (`clipToMark`); where there is one, it's taken off. */
  | { type: "toggleMark"; at: number; clipId?: string }
  /** Every marker off that clip, beats too; without a clip, off the timeline. */
  | { type: "clearMarks"; clipId?: string }
  | { type: "deleteClip"; clipId: string; /** What comes after it on its track moves back by its length (magnetic tracks always close up). */ closeGap?: boolean }
  | { type: "updateClip"; clipId: string; patch: ClipPatch }
  /** 0.25–4; the clip gets shorter or longer on the timeline. */
  | { type: "setSpeed"; clipId: string; speed: number }
  /** Magnetic tracks: how the clip takes over from the one before it; null for a straight cut. */
  | { type: "setTransition"; clipId: string; transition: Transition | null }
  /** A new empty track at the top. */
  | { type: "addTrack"; trackId: string; /** Under every other track instead of on top. */ below?: boolean }
  /** Removes a track and every clip on it. */
  | { type: "removeTrack"; trackId: string }
  /** Image editor: a layer up or down (a track to its new place, counted from the top). */
  /** `group`: the layer group it joins there (null: none); when absent, the one around where it lands, or its own while
   * it stays at that group's edge. */
  | { type: "moveTrack"; trackId: string; to: number; group?: string | null }
  /** Image editor: these layers into a new group, side by side where the top one was. */
  | { type: "groupLayers"; trackIds: string[]; groupId: string; name: string }
  | { type: "ungroup"; groupId: string }
  | { type: "updateGroup"; groupId: string; patch: Partial<Omit<LayerGroup, "id">> }
  /** Several tracks at once, one undo step (a group's eye and lock). */
  | { type: "updateTracks"; trackIds: string[]; patch: Partial<Pick<Track, "locked" | "hidden">> }
  /** Image editor: the picture's size (pixels) or background colour (#rrggbb). */
  /** `name`: the History panel's name for it when the patch doesn't tell (Image size). */
  | { type: "setImage"; patch: Partial<NonNullable<Project["image"]>>; name?: string }
  /** Magnet on: the track's clips close up and stay back to back. */
  | { type: "setMagnetic"; trackId: string; magnetic: boolean }
  /** Silences or restores a track's clips in both the preview and the export. */
  | { type: "setTrackMuted"; trackId: string; muted: boolean }
  /** Locks, hides or resizes a track (the header's buttons and its … menu). */
  | { type: "updateTrack"; trackId: string; patch: Partial<Pick<Track, "locked" | "hidden" | "height" | "wave">> }
  /** Tidies up after a drag: no overlapping clips on a track, magnetic tracks packed. */
  | { type: "settle" };

const round = (t: number) => Math.round(t * 1000) / 1000;
/** Rounded down, so something placed at the playhead is already showing there. */
const floorMs = (t: number) => Math.floor(t * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function newClip(fields: Pick<Clip, "id" | "trackId" | "start" | "in" | "out"> & Partial<Clip>): Clip {
  return {
    speed: 1,
    volume: 1,
    mirror: false,
    reverse: false,
    fadeIn: 0,
    fadeOut: 0,
    crop: NO_CROP,
    // Videos fill the frame (as far as their shape allows) until resized.
    size: 1,
    x: 0.5,
    y: 0.5,
    ...fields,
  };
}

/** Fades can't be longer than the clip. */
function fitFades(c: Clip): Clip {
  const length = clipLength(c);
  const fadeIn = Math.min(c.fadeIn, length);
  const soundFadeIn = c.soundFadeIn !== undefined ? Math.min(c.soundFadeIn, length) : undefined;
  const soundFadeOut = c.soundFadeOut !== undefined ? Math.min(c.soundFadeOut, length - (soundFadeIn ?? 0)) : undefined;
  return { ...c, fadeIn, fadeOut: Math.min(c.fadeOut, length - fadeIn), soundFadeIn, soundFadeOut };
}

const isMagnetic = (p: Project, trackId: string) => Boolean(p.tracks.find((t) => t.id === trackId)?.magnetic);

/** Lays `order` back to back from 0, each clip overlapping the previous by its transition. */
function pack(order: Clip[]): { clip: Clip; start: number }[] {
  let end = 0;
  return order.map((clip, i) => {
    const start = Math.max(0, end - transitionLength(order[i - 1], clip));
    end = start + clipLength(clip);
    return { clip, start };
  });
}

/** A track's clips other than `except`, in order, laid back to back from 0. */
export function packedTrack(p: Project, trackId: string, except?: string): { clip: Clip; start: number }[] {
  return pack(p.clips.filter((c) => c.trackId === trackId && c.id !== except).sort((a, b) => a.start - b.start));
}

/**
 * The order index a clip dropped on a magnetic track at `start` takes: it goes before the
 * first other clip whose middle is to the right of its left edge.
 */
export function slotOn(p: Project, trackId: string, clipId: string, start: number): number {
  const others = packedTrack(p, trackId, clipId);
  const index = others.findIndex(({ clip, start: s }) => start < s + clipLength(clip) / 2);
  return index === -1 ? others.length : index;
}

/** Magnetic tracks have no gaps: their clips play back to back in their current order. */
function packMagnetic(p: Project): Project {
  const starts = new Map<string, number>();
  for (const track of p.tracks.filter((t) => t.magnetic)) {
    for (const { clip, start } of packedTrack(p, track.id)) starts.set(clip.id, round(start));
  }
  return { ...p, clips: p.clips.map((c) => (starts.has(c.id) ? { ...c, start: starts.get(c.id)! } : c)) };
}

/** Puts `clips` side by side into a magnetic track from `slot` on and packs that track. */
function insertAt(p: Project, trackId: string, clips: Clip[], slot: number): Project {
  const ids = new Set(clips.map((c) => c.id));
  const order = packedTrack(p, trackId).flatMap(({ clip: c }) => (ids.has(c.id) ? [] : [c]));
  order.splice(Math.min(slot, order.length), 0, ...clips.map((c) => ({ ...c, trackId })));
  const placed = new Map<string, Clip>();
  for (const { clip: c, start } of pack(order)) placed.set(c.id, { ...c, start: round(start) });
  const rest = p.clips.filter((c) => !placed.has(c.id));
  return packMagnetic({ ...p, clips: [...rest, ...placed.values()] });
}

// Under 2 ms is no overlap: starts are rounded down to whole ms, and a clip at 3 times the speed ends between two.
const overlaps = (a: Clip, b: Clip) => a.id !== b.id && a.start < clipEnd(b) - 2e-3 && b.start < clipEnd(a) - 2e-3;

/** Adds an empty track, at the top or (`below`) at the bottom. */
function withTrack(p: Project, below = false, id = `track-${crypto.randomUUID().slice(0, 8)}`): { project: Project; trackId: string } {
  const used = new Set(p.tracks.map((t) => t.name));
  let n = p.tracks.length + 1;
  while (used.has(`Track ${n}`)) n++;
  const track: Track = { id, name: `Track ${n}` };
  return { project: { ...p, tracks: below ? [...p.tracks, track] : [track, ...p.tracks] }, trackId: id };
}

/** A sound file's clip: no picture, so its tracks go below the main track rather than over it. */
const soundOnly = (p: Project, c: Clip) => Boolean(c.mediaId) && !showsPicture(p, c);

/**
 * A track without the magnet where `probe` (or every one of them) fits without overlapping: `preferred` if it's free
 * there, else the nearest one above the main track (below it for sound), else a new one. An image's new layer goes on
 * top: the track a deleted one left can be under others.
 */
function freeTrack(p: Project, probe: Clip | Clip[], preferred?: string, sound = [probe].flat().every((c) => soundOnly(p, c))): { project: Project; trackId: string } {
  const probes = [probe].flat();
  const main = mainTrack(p);
  const at = main ? p.tracks.indexOf(main) : p.tracks.length;
  const side = p.image && p.clips.length ? [] : sound ? p.tracks.slice(at + 1) : p.tracks.slice(0, at).reverse();
  const candidates = [...p.tracks.filter((t) => t.id === preferred), ...side].filter((t) => !t.magnetic && !t.locked);
  for (const track of candidates) {
    const busy = p.clips.some((c) => c.trackId === track.id && probes.some((x) => overlaps(x, c)));
    if (!busy) return { project: p, trackId: track.id };
  }
  return withTrack(p, sound);
}

/** The track a sound take from `start` to `end` lands on (as `addClip` places it); null: a new track below the others. */
export function voiceTrack(p: Project, start: number, end: number): string | null {
  const probe = newClip({ id: "", trackId: "", start: floorMs(Math.max(0, start)), in: 0, out: Math.max(MIN_CLIP, end - start) });
  const placed = freeTrack(p, probe, undefined, true);
  return placed.project === p ? placed.trackId : null;
}

/** Places a new clip on `track` (or a free track). Only videos, pictures and sound join a magnetic track's row. */
function place(p: Project, track: Track | undefined, clip: Clip, at: number | undefined): Project {
  if (track?.magnetic && clip.mediaId) {
    const slot = at === undefined ? Infinity : slotOn(p, track.id, clip.id, at);
    return insertAt(p, track.id, [clip], slot);
  }
  // Without a time, after the last clip on the track; on a busy spot, another track.
  const end = track ? Math.max(0, ...p.clips.filter((c) => c.trackId === track.id).map(clipEnd)) : 0;
  const probe = { ...clip, start: floorMs(Math.max(0, at ?? end)) };
  const placed = freeTrack(p, probe, track?.id);
  return { ...placed.project, clips: [...placed.project.clips, { ...probe, trackId: placed.trackId }] };
}

/** Puts `clips` (in time order) side by side on a magnetic track, where one dropped at `at` goes. */
function insertAll(p: Project, trackId: string, clips: Clip[], at: number): Project {
  return insertAt(p, trackId, clips, slotOn(p, trackId, "", at));
}

const byStart = (a: Clip, b: Clip) => a.start - b.start;

/** `moveClips`: they stay as far apart as they were, on other tracks too; only a magnetic track puts its own side by side. */
function moveClips(p: Project, clipIds: string[], lead: Clip, start: number, trackId: string): Project {
  const ids = new Set(clipIds);
  const moving = p.clips.filter((c) => ids.has(c.id)).sort(byStart);
  const rest = p.clips.filter((c) => !ids.has(c.id));
  const row = (id: string) => p.tracks.findIndex((t) => t.id === id);
  // As many tracks up or down as the one in hand; past the last track or onto a locked one, they all keep theirs.
  let rows = row(trackId) - row(lead.trackId);
  const to = (c: Clip): Track | undefined => p.tracks[row(c.trackId) + rows];
  if (moving.some((c) => !to(c) || to(c)!.locked)) rows = 0;
  // A transition stays while the clip before it comes along (or it's still in the same magnetic row).
  const moved = (c: Clip): Clip => ({ ...c, trackId: to(c)!.id, transition: ids.has(previousOnTrack(p, c)?.id ?? "") || (to(c)!.magnetic && !rows) ? c.transition : undefined });

  let by = start - lead.start;
  let next: Project = { ...p, clips: rest };
  for (const track of p.tracks.filter((t) => t.magnetic)) {
    const own = moving.filter((c) => to(c) === track).map(moved);
    if (own.length) next = insertAll(next, track.id, own, own[0].start + by);
  }
  // The one in hand landed in a magnetic row: the others move by as much as it really did.
  const landed = next.clips.find((c) => c.id === lead.id);
  if (landed) by = landed.start - lead.start;

  const free = moving.filter((c) => !to(c)!.magnetic).map(moved);
  if (free.length) by = Math.max(by, -free[0].start);
  const firsts = free.filter((c, i) => free.findIndex((x) => x.trackId === c.trackId) === i);
  // A clip that's still playing where they'd start: they all wait for its end.
  const wait = () => Math.max(0, ...firsts.flatMap((c) => rest.filter((o) => o.trackId === c.trackId && o.start < c.start + by - 1e-6).map((o) => clipEnd(o) - c.start - by)));
  for (let s = wait(); s > 1e-6; s = wait()) by += s;
  const placed = free.map((c) => ({ ...c, start: round(c.start + by) }));
  // Clips they land on go behind them, in their order.
  const pushed = new Map<string, number>();
  for (const { trackId: on } of firsts) {
    const own = placed.filter((c) => c.trackId === on);
    let end = Math.max(...own.map(clipEnd));
    for (const o of rest.filter((c) => c.trackId === on && own.some((x) => overlaps(x, c))).sort(byStart)) {
      pushed.set(o.id, round(end));
      end += clipLength(o);
    }
  }
  return settle({ ...next, clips: [...next.clips.map((c) => (pushed.has(c.id) ? { ...c, start: pushed.get(c.id)! } : c)), ...placed] });
}

/** `pasteClips`: each on its own track if they all fit there, else on a free one. */
function pasteClips(p: Project, clips: Clip[], newIds: string[], at: number): Project {
  const copies = clips
    .map((c, i): Clip => {
      const before = clips.filter((x) => x.trackId === c.trackId && x.start < c.start).sort(byStart).pop();
      // The copies of a group are a group of their own.
      const group = c.group && `group-${newIds[clips.findIndex((x) => x.group === c.group)]}`;
      return { ...c, id: newIds[i], group, transition: meets(before, c) ? c.transition : undefined };
    })
    .filter((c) => !c.mediaId || p.media.some((m) => m.id === c.mediaId))
    .sort(byStart);
  if (!copies.length) return p;
  let by = at - copies[0].start;
  let next = p;
  const packed = p.tracks.filter((t) => t.magnetic && !t.locked);
  const inRow = (c: Clip) => Boolean(c.mediaId) && packed.some((t) => t.id === c.trackId);
  for (const track of packed) {
    const own = copies.filter((c) => c.trackId === track.id && inRow(c));
    if (!own.length) continue;
    next = insertAll(next, track.id, own, own[0].start + by);
    by = next.clips.find((c) => c.id === own[0].id)!.start - own[0].start;
  }
  const free = copies.filter((c) => !inRow(c));
  by = Math.max(by, -Math.min(...free.map((c) => c.start), Infinity));
  for (const from of new Set(free.map((c) => c.trackId))) {
    const own = free.filter((c) => c.trackId === from).map((c) => ({ ...c, start: floorMs(c.start + by) }));
    const spot = freeTrack(next, own, from);
    next = { ...spot.project, clips: [...spot.project.clips, ...own.map((c) => ({ ...c, trackId: spot.trackId }))] };
  }
  return next;
}

/** After a clip changed length or moved: no overlaps on free tracks, magnetic tracks packed. */
function settle(p: Project): Project {
  let clips = [...p.clips];
  for (const track of p.tracks.filter((t) => !t.magnetic)) {
    const onTrack = clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
    let end = 0;
    // Where the clip before ended before it moved here.
    let wasEnd = 0;
    let prev: Clip | undefined;
    for (const c of onTrack) {
      // A clip that touched the one before still does when that one moved for a transition: the row after a cut moves
      // along with it, as on a magnetic track. Clips set apart, or left apart by a trim, stay where they are.
      const at = prev && Math.abs(c.start - wasEnd) <= 0.05 ? c.start + end - wasEnd : c.start;
      // A transition overlaps the clip before when the two meet; set apart, it waits.
      const overlap = prev && at <= end + 0.05 ? transitionLength(prev, c) : 0;
      const start = round(overlap > 0 ? end - overlap : Math.max(at, end));
      if (start !== c.start) clips = clips.map((x) => (x.id === c.id ? { ...x, start } : x));
      wasEnd = c.start + clipLength(c);
      end = start + clipLength(c);
      prev = { ...c, start };
    }
  }
  return packMagnetic({ ...p, clips });
}

/**
 * Captions on the timeline stay with the words they show when an edit moves those (`was` to `now`), whatever the edit: each
 * goes with the clip most of it is over, for as long as what's left of its words takes; with none left, it goes too.
 */
function captionsAlong(was: Project, now: Project, action: EditAction): Project {
  const tracks = new Set(was.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  const before = new Map(was.clips.map((c) => [c.id, c]));
  const after = new Map(now.clips.map((c) => [c.id, c]));
  const same = (c: Clip, b = before.get(c.id)) => b && b.start === c.start && b.in === c.in && b.out === c.out && b.speed === c.speed && b.reverse === c.reverse && b.curve === c.curve;
  if (!tracks.size || (now.clips.length === was.clips.length && now.clips.every((c) => same(c)))) return now;
  // What the edit names: a caption moved or trimmed by hand goes where it's put.
  const named = new Set("clipIds" in action ? action.clipIds : "clipId" in action && action.clipId ? [action.clipId] : []);
  // New clips, and ones showing another part of their media: the pieces of a cut, or the neighbour a moved cut hands words to.
  const grown = now.clips.filter((c) => before.get(c.id)?.in !== c.in || before.get(c.id)?.out !== c.out);
  const shared = (a: Clip, b?: Clip) => (b ? Math.min(a.out, b.out) - Math.max(a.in, b.in) : 0);
  const [byHand, closes] = [["moveClip", "moveClips"].includes(action.type), action.type === "deleteClip" && action.closeGap];
  // Each clip with captions of its own, what's left of it (itself, and the parts of it others show now), and what its captions do.
  const said = was.clips.flatMap((clip) => {
    const lines = was.media.find((m) => m.id === clip.mediaId)?.captions?.lines;
    if (!lines) return [];
    const kept = after.get(clip.id);
    const parts = grown.filter((c) => c !== kept && c.mediaId === clip.mediaId && c.trackId === (kept ?? clip).trackId && shared(c, clip) > 1e-3 && shared(c, kept) < 1e-3);
    const left = [kept?.mediaId === clip.mediaId ? kept! : [], parts].flat().sort(byStart);
    const free = !isMagnetic(was, clip.trackId) && !isMagnetic(now, (kept ?? clip).trackId);
    const unmoved = (x: Clip) => [Math.max(x.in, clip.in), Math.min(x.out, clip.out)].every((m) => Math.abs(timelineTimeAt(x, m) - timelineTimeAt(clip, m)) < 2e-3);
    // Taken away, they go when the gap closes over them, and stay where it's left open (or the whole track went).
    const goes = !kept && (closes || isMagnetic(now, clip.trackId));
    // They stay, too, for a clip dragged without the magnet, one trimmed while what's left of it hasn't moved, and another
    // file in its place (it says something else).
    const stay = !goes && (!left.length || (free && named.has(clip.id) && (byHand || (action.type === "trimClip" && left.every(unmoved)))));
    return [{ clip, end: clipEnd(clip), lines, left, goes, stay }];
  });
  type Said = (typeof said)[number];
  const inside = ({ clip, end }: Said, t: number) => clamp(t, clip.start, end);
  // Turned round, a clip's last word comes first.
  const way = ({ clip, left }: Said) => (left[0].reverse === clip.reverse ? 1 : -1);
  /** Where what a clip showed at `t` shows now; cut out, where the part before it ends. */
  const at = (s: Said, t: number) => {
    const begun = s.left.filter((x) => timelineTimeAt(s.clip, s.clip.reverse ? x.out : x.in) <= inside(s, t) + 1e-3);
    return Math.max(s.left[0].start, ...begun.map((x) => timelineTimeAt(x, mediaTimeAt(s.clip, inside(s, t)))));
  };
  /** How far past its clip a caption reaches at `t`: 0 once the clip beside it, with the rest of its words, isn't there any more. */
  const past = (own: Said, t: number) => {
    const edge = inside(own, t);
    const beside = t === edge ? undefined : said.find((s) => s !== own && s.clip.trackId === own.clip.trackId && s.clip.start < Math.max(t, edge) && s.end > Math.min(t, edge));
    if (!beside || beside.stay) return t - edge;
    const there = inside(beside, edge);
    return !beside.goes && Math.abs(at(beside, there) - at(own, edge) - there + edge) < 5e-3 ? t - edge : 0;
  };
  // Clips that say something else now, or say it faster or slower.
  const altered = said.filter(({ clip }) => {
    const c = after.get(clip.id);
    return !c || c.in !== clip.in || c.out !== clip.out || c.speed !== clip.speed || c.curve !== clip.curve;
  });
  const readable = new Map<Caption[], Caption[]>();
  /**
   * A caption cut into, or over two clips, as one made afresh now: just when and what is left of its line. A retyped one
   * keeps its text. None when it was moved, or its line shows in more or fewer places now (a frozen frame inside it).
   */
  const afresh = (c: Clip, { clip, lines }: Said) => {
    if (!readable.has(lines)) readable.set(lines, captionLines(lines));
    const middle = mediaTimeAt(clip, clamp((c.start + clipEnd(c)) / 2, clip.start, clipEnd(clip)));
    for (const line of readable.get(lines)!.filter((l) => l.start <= middle && l.end >= middle)) {
      const [old, left] = [was, now].map((p) => shownLines([line], p.clips.filter((x) => x.mediaId === clip.mediaId).sort(byStart)));
      const k = old.findIndex((o) => Math.abs(o.start - c.start) < 0.02 && Math.abs(o.end - clipEnd(c)) < 0.02);
      if (k < 0 || left.length !== old.length) continue;
      const { start, end } = left[k];
      const [had, has] = [old[k], left[k]].map((part) => saidIn(line, part));
      if (had.text === has.text && Math.abs(start - c.start) < 2e-3 && Math.abs(end - clipEnd(c)) < 2e-3) return;
      const time = { start: round(start), out: round(end - start) };
      if (!c.text?.endsWith(had.text)) return time;
      const front = c.text.slice(0, c.text.length - had.text.length);
      const starts = [...(front.match(/\S+/g) ?? []).map(() => has.starts[0]), ...has.starts];
      return { ...time, text: front + has.text, wordTimes: c.wordTimes && starts.map((t) => round(t - start)) };
    }
  };
  // Said at once (in a crossfade), captions stay over each other: only one the edit names pushes others along (`settle`).
  const pushing = new Set(was.clips.filter((c) => named.has(c.id)).map((c) => c.trackId));
  const clips = now.clips.flatMap((settled) => {
    const c = before.get(settled.id);
    if (!c || c.mediaId || !tracks.has(c.trackId) || named.has(c.id)) return [settled];
    const moved = pushing.has(c.trackId) || settled.start === c.start ? settled : { ...settled, start: c.start };
    const end = clipEnd(c);
    // Most of it, not its middle: that may be over a frozen frame's still.
    const over = said.filter((s) => s.clip.start < end && s.end > c.start).map((s) => ({ s, long: Math.min(end, s.end) - Math.max(c.start, s.clip.start) }));
    const most = Math.max(1e-3, ...over.map((o) => o.long));
    const under = over.filter((o) => o.long > most - 1e-3).map((o) => o.s);
    // Two at once (a voice-over on a video, a crossfade): the one with a line starting closest to it.
    const off = ({ clip, lines }: Said) =>
      Math.min(...lines.filter((l) => l.end > clip.in && l.start < clip.out).map((l) => Math.abs(Math.min(timelineTimeAt(clip, l.start), timelineTimeAt(clip, l.end)) - c.start)));
    const own = under.length > 1 ? under.reduce((a, b) => (off(b) < off(a) ? b : a)) : under[0];
    if (!own || own.stay) return [moved];
    const { clip, left } = own;
    const mediaAt = (t: number) => mediaTimeAt(clip, inside(own, t));
    // How far into what's left `t` is: a cut or a frozen frame between two parts takes no time.
    const played = (t: number) => way(own) * left.reduce((sum, x) => sum + timelineTimeAt(x, mediaAt(t)) - x.start, 0) + past(own, t);
    const [from, to] = [mediaAt(c.start), mediaAt(end)].sort((a, b) => a - b);
    const shown = left.reduce((sum, x) => sum + Math.max(0, Math.min(x.out, to) - Math.max(x.in, from)), 0);
    const cut = own.goes || shown < to - from - 2e-3;
    const partly = cut || altered.some((s) => s !== own && s.clip.start < end && s.end > c.start);
    const anew = partly && (own.goes || way(own) > 0) ? afresh(c, own) : undefined;
    // Under the shortest clip's worth of it left by a cut is only a flash.
    if (cut && (anew ? anew.out < MIN_CLIP : own.goes || shown < MIN_CLIP * averageSpeed(clip))) return [];
    if (anew && own.goes) return [{ ...moved, ...anew }];
    const first = way(own) > 0 ? c.start : end;
    const start = Math.max(0, at(own, first) + way(own) * past(own, first));
    const length = played(end) - played(c.start);
    if (!anew && Math.abs(start - c.start) < 2e-3 && Math.abs(length - clipLength(c)) < 2e-3) return [moved];
    return [{ ...moved, start: round(start), out: round(length), wordTimes: way(own) > 0 ? c.wordTimes?.map((w) => round(played(c.start + w) - played(c.start))) : c.wordTimes, ...anew }];
  });
  return { ...now, clips };
}

/**
 * The clip on the same track that carries on `clip`'s media right at its `edge` at another speed: a
 * piece a time effect cut out, or the rest of the clip next to one. Their edges move together.
 */
function continuation(p: Project, clip: Clip, edge: "start" | "end"): Clip | undefined {
  if (!clip.mediaId || clip.reverse) return undefined;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  return p.clips.find(
    (c) =>
      c.trackId === clip.trackId &&
      c.mediaId === clip.mediaId &&
      !c.reverse &&
      !c.curve &&
      !clip.curve &&
      c.speed !== clip.speed &&
      (edge === "end" ? near(c.start, clipEnd(clip)) && near(c.in, clip.out) : near(clipEnd(c), clip.start) && near(c.out, clip.in)),
  );
}

/** Moves the cut between two pieces of one media (`left` then `right`) to timeline time `time`; each keeps its other edge in the media. */
function rollCut(p: Project, left: Clip, right: Clip, time: number): Project {
  const cut = round(clamp(left.in + (time - left.start) * left.speed, left.in + MIN_CLIP * left.speed, right.out - MIN_CLIP * right.speed));
  const l = fitFades({ ...left, out: cut });
  const r = fitFades({ ...right, in: cut, start: round(clipEnd(l)) });
  return { ...p, clips: p.clips.map((c) => (c.id === l.id ? l : c.id === r.id ? r : c)) };
}

/** A piece cut from `clip` (`segIn`–`segOut` of its media) keeps its own stretch of the clip's speed curve. */
const piecePart = (clip: Clip, segIn: number, segOut: number) => {
  if (!clip.curve) return {};
  const d = clip.out - clip.in;
  const [a, b] = clip.reverse ? [clip.out - segOut, clip.out - segIn] : [segIn - clip.in, segOut - clip.in];
  return { curve: curvePart(clip.curve, a / d, b / d) };
};

function trim(clip: Clip, edge: "start" | "end", time: number, sourceLength: number | null): Clip {
  // A speed curve stays stretched over the clip: the edge goes by its average speed.
  const speed = averageSpeed(clip);
  if (sourceLength === null) {
    // Text and still images: no media length behind them, so only the minimum length limits them.
    if (edge === "start") {
      const t = clamp(time, 0, clipEnd(clip) - MIN_CLIP);
      return { ...clip, start: round(t), in: 0, out: round(clipEnd(clip) - t) };
    }
    return { ...clip, in: 0, out: round(Math.max(MIN_CLIP, time - clip.start)) };
  }
  // Forward clips use the media from `in` to `out`; reversed ones from `out` back to `in`,
  // so the timeline's left edge is `in` for one and `out` for the other.
  if (edge === "start") {
    const room = clip.reverse ? sourceLength - clip.out : clip.in;
    const t = clamp(time, clip.start - room / speed, clipEnd(clip) - MIN_CLIP);
    const shift = (t - clip.start) * speed;
    return clip.reverse
      ? { ...clip, start: round(t), out: round(clip.out - shift) }
      : { ...clip, start: round(t), in: round(clip.in + shift) };
  }
  const used = Math.max(MIN_CLIP, time - clip.start) * speed;
  return clip.reverse
    ? { ...clip, in: round(Math.max(0, clip.out - used)) }
    : { ...clip, out: round(Math.min(sourceLength, clip.in + used)) };
}

export function applyEdit(p: Project, action: EditAction): Project {
  const next = edit(p, action);
  if (!next.image) return captionsAlong(p, next, action);
  const layers = asLayers(next);
  if (!("over" in action) || !action.over) return layers;
  return putAbove(layers, "newClipIds" in action ? action.newClipIds : "newClipId" in action ? [action.newClipId] : [action.clipId], action.over);
}

/** A caption's words shown as they're said (`CaptionLayout.reveal`), over its whole `length`; none for the whole line. */
const sayingAnim = (reveal: CaptionLayout["reveal"], length: number): Clip["anim"] => (reveal ? { in: { kind: reveal, length } } : undefined);

/** When a caption's words start (`Clip.wordTimes`), `by` seconds later; those before its start are already said. */
const shiftWords = (times: number[] | undefined, by: number) => times?.map((t) => round(t + by));

/** A caption line as a clip shows it, in timeline seconds; `words` (and when each is said) where the clip has only a part. */
interface ShownLine {
  line: number;
  clip: Clip;
  start: number;
  end: number;
  words?: (TranscriptWord & { said: number })[];
}

/** What `clips` (in time order) show of `lines`. */
function shownLines(lines: Caption[], clips: Clip[]): ShownLine[] {
  const shown: ShownLine[] = [];
  const seen = new Set<string>();
  const last = new Map<number, ShownLine>();
  for (const clip of clips) {
    lines.forEach((line, i) => {
      const from = Math.max(line.start, clip.in);
      const to = Math.min(line.end, clip.out);
      if (to - from < 0.05) return;
      const [start, end] = [timelineTimeAt(clip, from), timelineTimeAt(clip, to)].sort((a, b) => a - b);
      const words = from > line.start || to < line.end ? wordsIn(line, clip).map((w) => ({ ...w, said: timelineTimeAt(clip, Math.max(from, w.start)) })) : undefined;
      // The same video on a picture track and a sound track says it once.
      const key = `${round(start)}|${i}|${words?.length}`;
      if (words?.length === 0 || seen.has(key)) return;
      seen.add(key);
      const before = last.get(i);
      if (words && before?.words && !clip.reverse && Math.abs(before.end - start) < 0.05) {
        // Right after the part before (a word or a pause was cut out): one caption goes on, its words don't start over.
        const held = before.words[before.words.length - 1].at;
        before.words.push(...words.filter((w) => w.at > held));
        before.end = end;
        return;
      }
      const part = { line: i, clip, start, end, words };
      shown.push(part);
      if (!clip.reverse) last.set(i, part);
    });
  }
  return shown;
}

/** The text of the words left of a line (a space where some between them went), and when each starts, split at spaces. */
function wording(line: Caption, words: NonNullable<ShownLine["words"]>) {
  let text = "";
  const starts: number[] = [];
  words.forEach((w, k) => {
    const was = words[k - 1];
    if (was && /\s/.test(line.text.slice(was.at + was.text.length, w.at))) text += " ";
    if (/\S/.test(w.text) && /^$|\s$/.test(text)) starts.push(w.said);
    text += w.text;
  });
  return { text: text.trim().replace(/\s+/g, " "), starts };
}

/** What a caption shows of its `line`: its text, and when each word starts on the timeline. */
const saidIn = (line: Caption, { clip, words }: ShownLine) =>
  words ? wording(line, words) : { text: line.text, starts: (line.words ?? []).map((t) => timelineTimeAt(clip, Math.max(line.start, t))) };

/** `now` (the clip `was` at another speed) with its keyframes on the same moments of the picture as before. */
function retimed(was: Clip, now: Clip): Clip {
  if (!was.keys) return now;
  const [length, slower] = [clipLength(was), averageSpeed(was) / averageSpeed(now)];
  // Keys trimmed off (kept for when it's made longer again) have no moment to go by: they move in step.
  const at = (t: number) => (t < 0 || t > length ? t * slower : timelineTimeAt(now, mediaTimeAt(was, was.start + t)) - now.start);
  return { ...now, keys: Object.fromEntries(Object.entries(was.keys).map(([prop, list]) => [prop, list?.map((k) => ({ ...k, t: at(k.t) }))])) };
}

/** Groups that still have layers (none left: the list goes when empty). */
function withoutEmptyGroups(p: Project): Project {
  const groups = p.groups?.filter((g) => p.tracks.some((t) => t.group === g.id));
  return { ...p, groups: groups?.length ? groups : undefined };
}

/**
 * An image's rule (Image editor): every picture, text or shape is a layer, i.e. alone on its track, from the start. A
 * second clip on a track gets a track of its own just above it.
 */
export function asLayers(p: Project): Project {
  if (p.clips.every((c) => c.start === 0 && p.clips.filter((o) => o.trackId === c.trackId).length === 1)) return p;
  const tracks: Track[] = [];
  const clips: Clip[] = [];
  for (const track of p.tracks) {
    const [first, ...extra] = p.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
    for (const c of extra.reverse()) {
      const id = `track-${crypto.randomUUID().slice(0, 8)}`;
      // A copy stays in its layer's group, just above it.
      tracks.push({ id, name: "Layer", group: track.group });
      clips.push({ ...c, trackId: id, start: 0 });
    }
    tracks.push(track);
    if (first) clips.push({ ...first, start: 0 });
  }
  return { ...p, tracks, clips };
}

/**
 * Image editor: a new layer goes just above the picked one (`over`), as in photo editors: over what's clipped to it (which
 * would be cut to the new layer's shape) and in its group.
 */
function putAbove(p: Project, clipIds: string[], over: string): Project {
  const layers = layersOf(p);
  let at = layers.findIndex((l) => l.clip.id === over);
  const moved = new Set(p.clips.filter((c) => clipIds.includes(c.id)).map((c) => c.trackId));
  if (at < 0 || clipIds.includes(over)) return p;
  while (at > 0 && layers[at - 1].clip.clipped && !moved.has(layers[at - 1].track.id)) at--;
  const { id, group } = layers[at].track;
  const rest = p.tracks.filter((t) => !moved.has(t.id));
  rest.splice(rest.findIndex((t) => t.id === id), 0, ...p.tracks.filter((t) => moved.has(t.id)).map((t) => ({ ...t, group })));
  return { ...p, tracks: rest };
}

function edit(p: Project, action: EditAction): Project {
  switch (action.type) {
    case "importMedia":
      return { ...p, media: [...p.media, action.item] };

    case "cutOut":
    case "paint": {
      const change = (m: MediaItem): MediaItem =>
        action.type === "paint"
          ? { ...m, source: action.source }
          : action.source
            ? { ...m, source: action.source, original: m.original ?? m.source }
            : m.original
              ? { ...m, source: m.original, original: undefined }
              : m;
      // A paint finds the layer's photo as it is when it lands (an earlier stroke may have given it its own).
      const mediaId = action.type === "paint" ? p.clips.find((c) => c.id === action.clipId)?.mediaId : action.mediaId;
      const own = action.type === "paint" ? { clipId: action.clipId, mediaId: action.newMediaId } : action.own;
      const photo = p.media.find((m) => m.id === mediaId);
      if (!photo) return p;
      if (action.type === "paint" && action.place) p = { ...p, clips: p.clips.map((c) => (c.id === action.clipId ? { ...c, ...action.place } : c)) };
      if (own && p.clips.some((c) => (c.mediaId === mediaId && c.id !== own.clipId) || (c.behind?.kind === "picture" && c.behind.mediaId === mediaId))) {
        return {
          ...p,
          media: [...p.media, { ...change(photo), id: own.mediaId }],
          clips: p.clips.map((c) => (c.id === own.clipId ? { ...c, mediaId: own.mediaId } : c)),
        };
      }
      return { ...p, media: p.media.map((m) => (m.id !== mediaId ? m : change(m))) };
    }

    case "setCollage":
      return { ...p, collage: action.collage };


    case "setMask":
    case "maskOff":
      return {
        ...p,
        clips: p.clips.map((c) =>
          c.id !== action.clipId
            ? c
            : action.type === "maskOff"
              ? { ...c, maskOff: action.off || undefined }
              : action.mask
                ? { ...c, mask: action.mask }
                : { ...c, mask: undefined, maskOff: undefined },
        ),
      };

    case "applyMask": {
      if (!action.source) return p;
      const painted = edit(p, { type: "paint", clipId: action.clipId, source: action.source, newMediaId: action.newMediaId ?? crypto.randomUUID() });
      return edit(painted, { type: "setMask", clipId: action.clipId, mask: null });
    }

    case "removeMedia":
      return packMagnetic({
        ...p,
        media: p.media.filter((m) => m.id !== action.mediaId),
        clips: p.clips.filter((c) => c.mediaId !== action.mediaId),
      });

    case "setMediaFormat":
      return {
        ...p,
        media: p.media.map((m) =>
          m.id === action.mediaId
            ? { ...m, videoFormat: action.videoFormat ?? m.videoFormat, audioFormat: action.audioFormat ?? m.audioFormat }
            : m,
        ),
      };

    case "addClip": {
      const media = p.media.find((m) => m.id === action.mediaId);
      if (!media) return p;
      const track = p.tracks.find((t) => t.id === action.trackId) ?? (media.hasVideo && !action.above && !(p.image && p.clips.length) ? mainTrack(p) : undefined);
      const length = media.source.image ? (action.length ?? media.source.animated ?? DEFAULT_IMAGE_LENGTH) : media.source.duration;
      const [from, to] = action.part && !media.source.image ? [clamp(action.part[0], 0, length), clamp(action.part[1], 0, length)] : [0, length];
      const clip = newClip({ id: action.clipId, trackId: track?.id ?? "", mediaId: media.id, start: 0, in: from, out: Math.max(to, from + MIN_CLIP) });
      return place(p, track, clip, action.at);
    }

    case "setCover":
      return { ...p, cover: action.cover ?? undefined };

    case "renameProject":
      return { ...p, name: action.name.trim() || undefined };

    case "pasteClip": {
      // Its media must still be in this project.
      if (action.clip.mediaId && !p.media.some((m) => m.id === action.clip.mediaId)) return p;
      const copy: Clip = { ...action.clip, id: action.newClipId, transition: undefined, group: undefined };
      const own = p.tracks.find((t) => t.id === action.clip.trackId && !t.locked);
      return place(p, own, copy, action.at);
    }

    case "pasteClips":
      return pasteClips(p, action.clips, action.newClipIds, action.at);

    case "moveClips": {
      const lead = p.clips.find((c) => c.id === action.clipId);
      const track = p.tracks.find((t) => t.id === action.trackId)?.id ?? lead?.trackId;
      return lead && track && action.clipIds.includes(lead.id) ? moveClips(p, action.clipIds, lead, action.start, track) : p;
    }

    case "splitClips": {
      const cut = action.clipIds.reduce((q, clipId, i) => edit(q, { type: "splitClip", clipId, newClipId: action.newClipIds[i], at: action.at }), p);
      // What's after the cut in a group is a group of its own, so the two sides can be moved apart.
      const after = new Map<string, string>();
      for (const [i, id] of action.clipIds.entries()) {
        const group = p.clips.find((c) => c.id === id)?.group;
        if (group && !after.has(group) && cut.clips.some((c) => c.id === action.newClipIds[i])) after.set(group, `group-${action.newClipIds[i]}`);
      }
      return { ...cut, clips: cut.clips.map((c) => (c.group && after.has(c.group) && c.start >= action.at - HALF_FRAME ? { ...c, group: after.get(c.group) } : c)) };
    }

    case "groupClips":
      return { ...p, clips: p.clips.map((c) => (action.clipIds.includes(c.id) ? { ...c, group: action.group } : c)) };

    case "replaceClipMedia": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      const media = p.media.find((m) => m.id === action.mediaId);
      if (!clip?.mediaId || !media) return p;
      // The same stretch of the new file: as much media as the clip used (a still used its length).
      const used = isStill(p, clip) ? clipLength(clip) : clip.out - clip.in;
      const replaced: Clip = media.source.image
        ? { ...clip, mediaId: media.id, in: 0, out: round(clipLength(clip)), speed: 1, reverse: false, beats: undefined, marks: undefined }
        : { ...clip, mediaId: media.id, in: 0, out: round(Math.min(media.source.duration, used)), beats: undefined, marks: undefined };
      const next = { ...p, clips: p.clips.map((c) => (c.id === clip.id ? fitFades(replaced) : c)) };
      return isMagnetic(p, clip.trackId) ? packMagnetic(next) : next;
    }

    case "addBlock": {
      // A filter, an effect or an Adjust layer: exactly one.
      if ([action.look, action.effect, action.adjust].filter(Boolean).length !== 1) return p;
      const clip = newClip({ id: action.clipId, trackId: "", start: 0, in: 0, out: round(Math.max(MIN_CLIP, action.length)), look: action.look, effect: action.effect, adjust: action.adjust });
      return place(p, p.tracks.find((t) => t.id === action.trackId), clip, action.at);
    }

    case "addShape": {
      const length = round(Math.max(MIN_CLIP, action.length ?? DEFAULT_TEXT_LENGTH));
      const clip = newShapeClip(action.clipId, action.shape, 0, length);
      return place(p, p.tracks.find((t) => t.id === action.trackId), clip, action.at);
    }

    case "addAdjustment": {
      // Over the whole picture (a full-size box, so its mask covers the picture), on a layer of its own.
      const clip = newClip({ id: action.clipId, trackId: "", start: 0, in: 0, out: DEFAULT_TEXT_LENGTH, adjustment: action.adjustment, name: action.name });
      const placed = place(p, undefined, clip, 0);
      const trackId = placed.clips.find((c) => c.id === action.clipId)!.trackId;
      const target = placed.clips.find((c) => c.id === action.above)?.trackId;
      const to = placed.tracks.filter((t) => t.id !== trackId).findIndex((t) => t.id === target);
      return applyEdit(placed, { type: "moveTrack", trackId, to: Math.max(0, to) });
    }

    case "addText": {
      const bottom = POSITIONS.bottom;
      const clip = newClip({
        id: action.clipId,
        trackId: "",
        start: 0,
        in: 0,
        out: DEFAULT_TEXT_LENGTH,
        text: action.text ?? "Your text",
        color: "#ffffff",
        size: TEXT_SIZE,
        x: bottom.x,
        y: bottom.y,
      });
      return place(p, undefined, clip, action.at);
    }

    case "addCaptions": {
      const captions = p.media.find((m) => m.id === action.mediaId)?.captions;
      const lines = captionLines(captions?.lines ?? []);
      const clips = p.clips.filter((c) => c.mediaId === action.mediaId).sort(byStart);
      if (lines.length === 0 || clips.length === 0 || p.tracks.some((t) => t.id === action.trackId)) return p;
      const layout = p.captionLayout ?? CAPTIONS;
      const added = shownLines(lines, clips).map((part, k) => {
        const { line: i, clip, start, end } = part;
        const line = lines[i];
        // A reversed clip shows its lines last first, each still reading forwards.
        const before = clip.reverse ? lines[i + 1] : lines[i - 1];
        const { text, starts } = saidIn(line, part);
        const shown = spokenText(text, layout, captions?.speakers, line.speaker, before?.speaker);
        // A speaker's name (or dash) in front comes with the first word.
        const inFront = shown.slice(0, shown.length - text.length).match(/\S+/g) ?? [];
        return newClip({
          id: `${action.trackId}-${k}`,
          trackId: action.trackId,
          start: round(start),
          in: 0,
          out: round(end - start),
          text: shown,
          color: line.look?.color ?? speakerColour(layout, line.speaker, captions?.colours),
          speaker: line.speaker,
          font: line.look && "font" in line.look ? line.look.font : layout.font,
          edge: line.look && "edge" in line.look ? line.look.edge : layout.edge,
          edgeColor: line.look && "edgeColor" in line.look ? line.look.edgeColor : layout.edgeColor,
          edgeSize: line.look && "edgeSize" in line.look ? line.look.edgeSize : layout.edgeSize,
          size: layout.size,
          x: layout.x,
          y: layout.y,
          // When each word starts (whisper's times), for captions shown as they're said.
          wordTimes: !clip.reverse && wordsTimed(line) ? [...inFront.map(() => starts[0]), ...starts].map((t) => round(t - start)) : undefined,
          lit: layout.lit,
          anim: sayingAnim(layout.reveal, end - start),
        });
      });
      if (added.length === 0) return p;
      const { project } = withTrack(p, false, action.trackId);
      const tracks = project.tracks.map((t) => (t.id === action.trackId ? { ...t, name: "Captions" } : t));
      return { ...project, tracks, clips: [...project.clips, ...added] };
    }

    case "moveClip": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip) return p;
      const track = p.tracks.find((t) => t.id === (action.trackId ?? clip.trackId)) ?? p.tracks.find((t) => t.id === clip.trackId);
      if (!track) return p;
      // A transition belongs to the clip's place on its track; a new place starts without one.
      const moved = track.id === clip.trackId ? clip : { ...clip, transition: undefined };
      if (track.magnetic) return insertAt(p, track.id, [moved], slotOn(p, track.id, clip.id, action.start));
      const free = { ...moved, trackId: track.id, start: round(Math.max(0, action.start)), transition: undefined };
      // A clip it lands on makes room, or it goes after that one; a magnetic track it came off closes up.
      return settle({ ...p, clips: p.clips.map((c) => (c.id === clip.id ? free : c)) });
    }

    case "trimClip": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip) return p;
      const media = p.media.find((m) => m.id === clip.mediaId);
      // Next to a piece a time effect cut out, the edge moves the cut (the piece takes in more or
      // less of the clip) instead of leaving a gap or showing a part twice.
      const after = action.edge === "end" ? continuation(p, clip, "end") : undefined;
      const before = action.edge === "start" ? continuation(p, clip, "start") : undefined;
      // Text and images have no media length to respect: any length goes.
      const next = after
        ? rollCut(p, clip, after, action.time)
        : before
          ? rollCut(p, before, clip, action.time)
          : {
              ...p,
              clips: p.clips.map((c) => {
                if (c.id !== clip.id) return c;
                const cut = fitFades(trim(clip, action.edge, action.time, isStill(p, clip) ? null : (media?.source.duration ?? null)));
                // Keyframes and a caption's words stay on their moments: a later start moves them back by as much.
                const by = clip.start - cut.start;
                return by ? { ...cut, keys: shiftKeys(clip.keys, by), wordTimes: shiftWords(clip.wordTimes, by) } : cut;
              }),
            };
      if (action.settle) return settle(next);
      return isMagnetic(p, clip.trackId) ? packMagnetic(next) : next;
    }

    case "freezeClip": {
      const { at, length, mediaId, newClipIds: [rest, stillId] } = action;
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip) return p;
      const cut = edit(p, { type: "splitClip", clipId: clip.id, newClipId: rest, at });
      // What comes after on its track moves along, all at once, so transitions stay (a magnetic one makes room itself).
      const after = p.clips.filter((c) => c.trackId === clip.trackId && c.start > clip.start).map((c) => c.id);
      const room = isMagnetic(p, clip.trackId) ? cut : edit(cut, { type: "moveClips", clipIds: [rest, ...after], clipId: rest, start: at + length, trackId: clip.trackId });
      // The still looks as the clip does then.
      const still: Clip = {
        ...keyedClip(clip, at - clip.start),
        ...{ mediaId, in: 0, out: length, speed: 1, reverse: false, fadeIn: 0, fadeOut: 0 },
        ...{ curve: undefined, keys: undefined, anim: undefined, beats: undefined, marks: undefined, steady: undefined, enhanced: undefined, smooth: undefined },
      };
      return settle(edit(room, { type: "pasteClip", clip: still, newClipId: stillId, at }));
    }

    case "splitClip": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip || action.at <= clip.start + MIN_CLIP || action.at >= clipEnd(clip) - MIN_CLIP) return p;
      const firstLength = action.at - clip.start;
      const used = playedAt(clip, firstLength);
      // A speed curve: each part keeps its own stretch of it.
      const share = used / (clip.out - clip.in);
      const curves = clip.curve ? [{ curve: curvePart(clip.curve, 0, share) }, { curve: curvePart(clip.curve, share, 1) }] : [{}, {}];
      let first: Clip;
      let second: Clip;
      if (isStill(p, clip)) {
        // Text and images keep 0-based in/out.
        first = { ...clip, out: round(firstLength) };
        second = { ...clip, id: action.newClipId, start: round(action.at), in: 0, out: round(clipEnd(clip) - action.at) };
      } else if (clip.reverse) {
        const cut = round(clip.out - used);
        first = { ...clip, in: cut, ...curves[0] };
        second = { ...clip, id: action.newClipId, start: round(action.at), out: cut, ...curves[1] };
      } else {
        const cut = round(clip.in + used);
        first = { ...clip, out: cut, ...curves[0] };
        second = { ...clip, id: action.newClipId, start: round(action.at), in: cut, ...curves[1] };
      }
      const [firstKeys, secondKeys] = splitKeys(clip, firstLength);
      if (clip.keys) [first, second] = [{ ...first, keys: firstKeys }, { ...second, keys: secondKeys }];
      // The fade in (and a text's in-animation) stays with the first part, the fade out with the second. A caption's
      // words go on being said in both.
      const saying = ["words", "word", "lit"].includes(clip.anim?.in?.kind ?? "");
      first = fitFades({ ...first, fadeOut: 0, soundFadeOut: 0, anim: clip.anim && { ...clip.anim, out: undefined } });
      second = fitFades({ ...second, fadeIn: 0, soundFadeIn: 0, transition: undefined, anim: saying ? clip.anim : clip.anim && { ...clip.anim, in: undefined }, wordTimes: shiftWords(clip.wordTimes, -firstLength) });
      // Cut inside the transition into the next clip: that one starts from this one's end again, or it would come before
      // the second part.
      const next = trackOrder(p, clip.trackId).find((c) => c.start > clip.start && c.start <= action.at);
      return settle({ ...p, clips: p.clips.flatMap((c) => (c.id === clip.id ? [first, second] : c === next ? [{ ...c, start: round(clipEnd(clip)) }] : [c])) });
    }

    case "duplicateClip": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      const track = clip ? p.tracks.find((t) => t.id === clip.trackId) : undefined;
      if (!clip || !track) return p;
      const copy: Clip = { ...clip, id: action.newClipId, transition: undefined };
      if (track.magnetic) {
        const index = packedTrack(p, track.id).findIndex(({ clip: c }) => c.id === clip.id);
        return insertAt(p, track.id, [copy], index === -1 ? Infinity : index + 1);
      }
      // Just ahead of the next clip, which may start right there (or before, by a transition), so that one goes after it.
      const next = trackOrder(p, track.id).find((c) => c.start > clip.start);
      const placed = { ...copy, start: round(Math.min(clipEnd(clip), (next?.start ?? Infinity) - 0.001)) };
      return settle({ ...p, clips: p.clips.flatMap((c) => (c.id === clip.id ? [c, placed] : [c])) });
    }

    case "cutSilences": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip || isStill(p, clip) || action.ranges.length === 0) return p;
      // At its fastest, so no piece (from a fast stretch of a curve too) lasts less than MIN_CLIP.
      const minMedia = MIN_CLIP * topSpeed(clip);
      const [pad, shortest] = action.exact ? [0, 0.03] : [0.04, 0.25];
      const sorted = action.ranges
        .map(([s, e]): [number, number] => [Math.max(clip.in, s + pad), Math.min(clip.out, e - pad)])
        .filter(([s, e]) => e - s >= shortest)
        .sort((a, b) => a[0] - b[0]);
      if (sorted.length === 0) return p;
      const kept: [number, number][] = [];
      let cursor = clip.in;
      for (const [s, e] of sorted) {
        if (s > cursor && s - cursor >= minMedia) kept.push([round(cursor), round(s)]);
        cursor = Math.max(cursor, e);
      }
      if (clip.out - cursor >= minMedia) kept.push([round(cursor), round(clip.out)]);
      if (kept.length === 0 || (kept.length === 1 && kept[0][0] === clip.in && kept[0][1] === clip.out)) return p;
      const ordered = clip.reverse ? [...kept].reverse() : kept;
      let t = clip.start;
      const pieces: Clip[] = ordered.map(([segIn, segOut], i) => {
        const piece = fitFades({
          ...clip,
          id: i === 0 ? clip.id : `${clip.id}-cut-${i}-${Math.round(segIn * 100)}`,
          start: round(t),
          in: segIn,
          out: segOut,
          ...piecePart(clip, segIn, segOut),
          // Keys stay on the moments of the clip they were set at: back by where this piece began in it.
          ...(clip.keys && { keys: shiftKeys(clip.keys, -round(timelineTimeAt(clip, clip.reverse ? segOut : segIn) - clip.start)) }),
          fadeIn: i === 0 ? clip.fadeIn : 0,
          fadeOut: i === ordered.length - 1 ? clip.fadeOut : 0,
          soundFadeIn: i === 0 ? clip.soundFadeIn : 0,
          soundFadeOut: i === ordered.length - 1 ? clip.soundFadeOut : 0,
          transition: i === 0 ? clip.transition : undefined,
          anim: clip.anim && { ...clip.anim, ...(i > 0 && { in: undefined }), ...(i < ordered.length - 1 && { out: undefined }) },
        });
        t += clipLength(piece);
        return piece;
      });
      return settle({ ...p, clips: p.clips.flatMap((c) => (c.id === clip.id ? pieces : [c])) });
    }

    case "splitByChapters": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      const media = clip ? p.media.find((m) => m.id === clip.mediaId) : undefined;
      if (!clip || !media?.source.chapters?.length || isStill(p, clip)) return p;
      // At its fastest, so no piece (from a fast stretch of a curve too) lasts less than MIN_CLIP.
      const minMedia = MIN_CLIP * topSpeed(clip);
      const cuts = [...new Set(media.source.chapters.map((ch) => round(ch.start)))]
        .filter((t) => t > clip.in + minMedia && t < clip.out - minMedia)
        .sort((a, b) => a - b);
      if (cuts.length === 0) return p;
      const points = [clip.in, ...cuts, clip.out];
      const ranges = points.slice(0, -1).map((s, i): [number, number] => [s, points[i + 1]]);
      const ordered = clip.reverse ? [...ranges].reverse() : ranges;
      let t = clip.start;
      const pieces: Clip[] = ordered.map(([segIn, segOut], i) => {
        const piece = fitFades({
          ...clip,
          id: i === 0 ? clip.id : `${clip.id}-ch-${i}`,
          start: round(t),
          in: segIn,
          out: segOut,
          ...piecePart(clip, segIn, segOut),
          // Keys stay on the moments of the clip they were set at: back by where this piece began in it.
          ...(clip.keys && { keys: shiftKeys(clip.keys, -round(timelineTimeAt(clip, clip.reverse ? segOut : segIn) - clip.start)) }),
          fadeIn: i === 0 ? clip.fadeIn : 0,
          fadeOut: i === ordered.length - 1 ? clip.fadeOut : 0,
          soundFadeIn: i === 0 ? clip.soundFadeIn : 0,
          soundFadeOut: i === ordered.length - 1 ? clip.soundFadeOut : 0,
          transition: i === 0 ? clip.transition : undefined,
          anim: clip.anim && { ...clip.anim, ...(i > 0 && { in: undefined }), ...(i < ordered.length - 1 && { out: undefined }) },
        });
        t += clipLength(piece);
        return piece;
      });
      return settle({ ...p, clips: p.clips.flatMap((c) => (c.id === clip.id ? pieces : [c])) });
    }

    case "deleteClip": {
      const gone = p.clips.find((c) => c.id === action.clipId);
      const clips = p.clips.filter((c) => c.id !== action.clipId);
      if (!gone || !action.closeGap || isMagnetic(p, gone.trackId)) return packMagnetic({ ...p, clips });
      const back = clipLength(gone);
      // Settled, so a clip that ran into the deleted one by a transition now runs into the one before it.
      return settle({ ...p, clips: clips.map((c) => (c.trackId === gone.trackId && c.start > gone.start ? { ...c, start: round(Math.max(0, c.start - back)) } : c)) });
    }

    case "toggleMark": {
      const clip = clipToMark(p, action.clipId, action.at);
      // Kept in the clip's own media time, so its markers move, stretch and are cut with it.
      const here = (m: number) => (!clip || (m >= clip.in && m <= clip.out)) && Math.abs((clip ? timelineTimeAt(clip, m) : m) - action.at) < HALF_FRAME;
      const all = [...(clip?.beats ?? []), ...((clip ?? p).marks ?? [])];
      const without = (list?: number[]) => list?.filter((m) => !here(m));
      const marks = all.some(here) ? without((clip ?? p).marks) : [...((clip ?? p).marks ?? []), round(clip ? mediaTimeAt(clip, action.at) : action.at)].sort((a, b) => a - b);
      if (!clip) return { ...p, marks };
      return { ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, beats: without(c.beats), marks } : c)) };
    }

    case "clearMarks":
      if (!action.clipId) return { ...p, marks: undefined };
      return { ...p, clips: p.clips.map((c) => (c.id === action.clipId ? { ...c, beats: undefined, marks: undefined } : c)) };

    case "updateClip": {
      const patch = { ...action.patch };
      if (patch.crop) {
        const c = patch.crop;
        // Inside the picture, keeping at least 5% of it each way (a side pushed past the other gives way).
        patch.crop = cropOf(boxOf({ left: clamp(c.left, 0, MAX_CROP), top: clamp(c.top, 0, MAX_CROP), right: clamp(c.right, 0, MAX_CROP), bottom: clamp(c.bottom, 0, MAX_CROP) }));
      }
      if (patch.straighten !== undefined) patch.straighten = clamp(patch.straighten, -STRAIGHTEN_MAX, STRAIGHTEN_MAX) || undefined;
      if ("fx" in patch) patch.fx = cleanFx(patch.fx);
      // An Image editor layer may sit partly or wholly past the picture's edges, as in photo editors; a video stays in.
      const [lo, hi] = p.image ? [-5, 6] : [0, 1];
      if (patch.x !== undefined) patch.x = clamp(patch.x, lo, hi);
      if (patch.y !== undefined) patch.y = clamp(patch.y, lo, hi);
      if (p.image) {
        // A place set by its share alone (Align, Center in frame) is exactly there.
        if (patch.x !== undefined) patch.pastX = patch.pastX && clamp(patch.pastX, -5, 5);
        if (patch.y !== undefined) patch.pastY = patch.pastY && clamp(patch.pastY, -5, 5);
      }
      if (patch.lookAmount !== undefined) patch.lookAmount = clamp(patch.lookAmount, 0, 1);
      if (patch.effectStrength !== undefined) patch.effectStrength = clamp(patch.effectStrength, 0, strengthMax("effect" in patch ? patch.effect : p.clips.find((c) => c.id === action.clipId)?.effect));
      if (patch.effectSpeed !== undefined) patch.effectSpeed = clamp(patch.effectSpeed, 0.5, 3);
      if (patch.adjust) patch.adjust = Object.fromEntries(Object.entries(patch.adjust).map(([k, v]) => [k, Math.round(clamp(v ?? 0, -100, 100))]));
      if (patch.opacity !== undefined) patch.opacity = clamp(patch.opacity, 0, 1);
      if (patch.fillOpacity !== undefined) patch.fillOpacity = clamp(patch.fillOpacity, 0, 1);
      if (patch.outline !== undefined) patch.outline = Math.max(0, patch.outline);
      // Three columns on a tall 9:16 frame are boxes 5.3 times as high as wide (project.rs checks the same).
      if (patch.aspect !== undefined) patch.aspect = clamp(patch.aspect, 0.05, 8);
      if (patch.curve) {
        // A speed curve runs from the clip's start (0) to its end (1), each point after the one before, 0.1–10×.
        const sorted = [...patch.curve].sort((a, b) => a[0] - b[0]).slice(0, 16);
        const points = sorted.map(([u, s], i): [number, number] => [i === 0 ? 0 : i === sorted.length - 1 ? 1 : clamp(u, 0, 1), clamp(s, ...CURVE_SPEEDS)]);
        const rising = points.filter(([u], i) => i === 0 || u > points[i - 1][0]);
        patch.curve = rising.length >= 2 ? rising : undefined;
      }
      const updated = { ...p, clips: p.clips.map((c) => (c.id === action.clipId ? fitFades("curve" in patch && !patch.keys ? retimed(c, { ...c, ...patch }) : { ...c, ...patch }) : c)) };
      // A new curve changes the clip's length: the clips after it move up or along.
      return "curve" in patch ? settle(updated) : updated;
    }

    case "setSpeed": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip || isStill(p, clip)) return p;
      const speed = clamp(action.speed, 0.25, 4);
      return settle({ ...p, clips: p.clips.map((c) => (c.id === clip.id ? fitFades(retimed(c, { ...c, speed, curve: undefined })) : c)) });
    }

    case "setTransition": {
      const clip = p.clips.find((c) => c.id === action.clipId);
      if (!clip) return p;
      const t = action.transition;
      const transition = t ? { kind: t.kind, duration: clamp(t.duration, 0.1, 5), ...(t.volume !== undefined && { volume: clamp(t.volume, 0, 1) }) } : undefined;
      // On any track: a magnetic one packs, a free one moves only this clip to overlap the one it meets.
      return settle({ ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, transition } : c)) });
    }

    case "addTrack":
      if (p.tracks.some((t) => t.id === action.trackId)) return p;
      return withTrack(p, Boolean(action.below), action.trackId).project;

    case "setImage": {
      if (!p.image) return p;
      const { width, height, background, guides } = { ...p.image, ...action.patch };
      const side = (v: number) => clamp(Math.round(v) || 16, 16, MAX_IMAGE_SIDE);
      const lines = guides && { x: guides.x.filter(Number.isFinite), y: guides.y.filter(Number.isFinite) };
      return {
        ...p,
        image: {
          width: side(width),
          height: side(height),
          // "" = see-through (a checkerboard on screen, nothing under the layers in a PNG).
          background: background === "" || /^#[0-9a-f]{6}$/i.test(background) ? background : p.image.background,
          ...(lines && (lines.x.length || lines.y.length) && { guides: lines }),
        },
      };
    }

    case "moveTrack": {
      const track = p.tracks.find((t) => t.id === action.trackId);
      if (!track) return p;
      const tracks = p.tracks.filter((t) => t !== track);
      const to = clamp(Math.round(action.to), 0, tracks.length);
      // Between two layers of one group: in it (its layers stay together); at its own group's edge: still in it.
      const [above, below] = [tracks[to - 1]?.group, tracks[to]?.group];
      const group = action.group !== undefined ? action.group : above && above === below ? above : track.group && (above === track.group || below === track.group) ? track.group : null;
      tracks.splice(to, 0, { ...track, group: group ?? undefined });
      return withoutEmptyGroups({ ...p, tracks });
    }

    case "groupLayers": {
      const members = p.tracks.filter((t) => action.trackIds.includes(t.id));
      if (members.length === 0) return p;
      const at = p.tracks.indexOf(members[0]);
      const rest = p.tracks.filter((t) => !members.includes(t));
      // Where the top one was: after the others that were above it.
      let before = p.tracks.slice(0, at).filter((t) => !members.includes(t)).length;
      // Not inside another group (groups don't nest): just below it.
      while (rest[before - 1]?.group && rest[before - 1].group === rest[before]?.group) before++;
      rest.splice(before, 0, ...members.map((t) => ({ ...t, group: action.groupId })));
      return withoutEmptyGroups({ ...p, tracks: rest, groups: [...(p.groups ?? []), { id: action.groupId, name: action.name }] });
    }

    case "ungroup":
      return withoutEmptyGroups({ ...p, tracks: p.tracks.map((t) => (t.group === action.groupId ? { ...t, group: undefined } : t)) });

    case "updateGroup":
      return { ...p, groups: p.groups?.map((g) => (g.id === action.groupId ? { ...g, ...action.patch } : g)) };

    case "updateTracks":
      return { ...p, tracks: p.tracks.map((t) => (action.trackIds.includes(t.id) ? { ...t, ...action.patch } : t)) };

    case "removeTrack":
      if (!p.tracks.some((t) => t.id === action.trackId)) return p;
      return {
        ...p,
        tracks: p.tracks.filter((t) => t.id !== action.trackId),
        clips: p.clips.filter((c) => c.trackId !== action.trackId),
      };

    case "setMagnetic": {
      const track = p.tracks.find((t) => t.id === action.trackId);
      if (!track || Boolean(track.magnetic) === action.magnetic) return p;
      const tracks = p.tracks.map((t) => (t.id === track.id ? { ...t, magnetic: action.magnetic } : t));
      // Off a magnet, clips keep their places, transitions too (free tracks have them as well).
      return packMagnetic({ ...p, tracks });
    }

    case "updateTrack":
      return { ...p, tracks: p.tracks.map((t) => (t.id === action.trackId ? { ...t, ...action.patch } : t)) };

    case "setTrackMuted":
      if (!p.tracks.some((t) => t.id === action.trackId)) return p;
      return { ...p, tracks: p.tracks.map((t) => (t.id === action.trackId ? { ...t, muted: action.muted || undefined } : t)) };

    case "layoutCaptions": {
      const layout = { ...(p.captionLayout ?? CAPTIONS), ...action.patch };
      const captions = new Set(p.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
      // Only what changed: a caption keeps the rest of its own look. How speakers show isn't a clip's; a speaker's colour
      // follows the captions' own.
      const { speakers: _, reveal, ...look } = action.patch;
      const recolour = "color" in action.patch || "speakers" in action.patch;
      const changed = (c: Clip): Clip => ({
        ...c,
        ...look,
        color: recolour ? speakerColour(layout, c.speaker, c.speaker ? coloursUnder(p, c) : undefined) : c.color,
        anim: "reveal" in action.patch ? sayingAnim(reveal, clipLength(c)) : c.anim,
      });
      return { ...p, captionLayout: layout, clips: p.clips.map((c) => (captions.has(c.trackId) && !c.shape ? changed(c) : c)) };
    }

    case "styleCaption": {
      const media = p.media.map((m) => {
        if (m.id !== action.mediaId || !m.captions) return m;
        const lines = m.captions.lines.map((c) => {
          if (action.at < c.start || action.at >= c.end) return c;
          const { look: _, ...rest } = c;
          return action.look ? { ...c, look: { ...c.look, ...action.look } } : rest;
        });
        return { ...m, captions: { ...m.captions, lines } };
      });
      return { ...p, media };
    }

    case "editCaptions": {
      const { find, replace, line } = action;
      if (!find) return p;
      const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), line ? "" : "gi");
      // A function, so a "$" typed in the new text stays as typed.
      const change = (text: string) => text.replace(pattern, () => replace);
      const media = p.media.map((m) => {
        if (!m.captions || (line && m.id !== line.mediaId)) return m;
        // One line is edited as shown: without speaker marks, which the shown text doesn't have.
        const lines = m.captions.lines.map((c) => (!line ? { ...c, text: change(c.text) } : line.at >= c.start && line.at < c.end ? { ...c, text: change(unmarked(c.text)) } : c));
        return { ...m, captions: { ...m.captions, lines } };
      });
      const captions = new Set(p.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
      // One line's captions on the timeline: those over the moments it's said.
      const said = line && p.clips.filter((v) => v.mediaId === line.mediaId && line.at >= v.in && line.at < v.out).map((v) => timelineTimeAt(v, line.at));
      const shows = (c: Clip) => captions.has(c.trackId) && (!said || said.some((t) => t >= c.start && t < clipEnd(c)));
      return { ...p, media, clips: p.clips.map((c) => (c.text && shows(c) ? { ...c, text: change(c.text) } : c)) };
    }

    case "settle":
      return settle(p);
  }
}

/** Every caption as the export draws it, in timeline seconds and order: what an .srt file holds. */
export function timelineCaptions(p: Project): { start: number; end: number; text: string }[] {
  const shown = withShownCaptions(p);
  const tracks = new Set(shown.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  return shown.clips
    .filter((c) => tracks.has(c.trackId) && c.text?.trim())
    .map((c) => ({ start: c.start, end: clipEnd(c), text: c.text ?? "" }))
    .sort((a, b) => a.start - b.start);
}

/** Track ids of captions that are shown but not on the timeline (see `withShownCaptions`). */
export const SHOWN_CAPTIONS = "shown-captions-";

/**
 * The project with the captions of its media added as text, as the preview shows them with
 * captions on, so the export has them too. Nothing changes once captions are on the timeline
 * ("Add captions"): those are edited there instead.
 */
export function withShownCaptions(p: Project): Project {
  if (p.tracks.some((t) => t.name === "Captions")) return p;
  return p.media
    .filter((m) => m.captions)
    .reduce((project, m) => applyEdit(project, { type: "addCaptions", mediaId: m.id, trackId: `${SHOWN_CAPTIONS}${m.id}` }), p);
}
