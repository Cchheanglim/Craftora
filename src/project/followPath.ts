import { BLUR_SHARE, PIXEL_SHARE } from "./effects";
import { keyedClip, type Key } from "./keyframes";
import { layerBox, type PixelBox } from "./layerBox";
import type { Box } from "./follow";
import { clipEnd, clipLength, timelineTimeAt, type Clip, type Project } from "./model";
import { fewest } from "./reframe";

/**
 * Following a moving thing (follow.ts), from where it was seen in a video's pictures to keyframes: a text, picture or
 * shape that stays by it, or a blurred spot that stays on it (a copy of the clip on the track above, blurred, that shows
 * only inside a mask). Ordinary keyframes, so they can be changed, and one undo takes them off.
 */

/** Where the thing was at `t` (the file's seconds), in shares of the file's own picture; null while it was hidden. */
export interface Spotted {
  t: number;
  box: Box | null;
}

/**
 * How long a tremble of the found place is evened out over, in seconds: a text's, where it would show, a cover's, which
 * had better stay on a thing that shakes, and the size's (which jumps more).
 */
const CALM = 0.045;
const CALM_COVER = 0.015;
const CALM_SIZE = 0.2;
/** Room round the thing under a blur, so its edges don't show; an oval cuts the corners, so it needs more. */
const ROOM = { circle: 1.35, rect: 1.2 };

/** Blur's reach and a square's side, in shares of the thing's shorter side: enough that nobody would know a face. */
const HIDES = { blur: 0.16, pixelate: 0.16 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 10_000) / 10_000;

/** A point of the file's picture as a point of the clip's box, both in shares: mirrored, cropped and turned as it's shown. */
export function inBox(clip: Clip, x: number, y: number): [number, number] {
  const { left, top, right, bottom } = clip.crop;
  let u = ((clip.mirror ? 1 - x : x) - left) / (1 - left - right);
  const v = (y - top) / (1 - top - bottom);
  // The Mirror effect turns over what's left after the crop.
  if (clip.effect === "mirror") u = 1 - u;
  return clip.rotate === 90 ? [1 - v, u] : clip.rotate === 180 ? [1 - u, 1 - v] : clip.rotate === 270 ? [v, 1 - u] : [u, v];
}

/** `inBox` the other way. */
export function inPicture(clip: Clip, x: number, y: number): [number, number] {
  const { left, top, right, bottom } = clip.crop;
  let [u, v] = clip.rotate === 90 ? [y, 1 - x] : clip.rotate === 180 ? [1 - x, 1 - y] : clip.rotate === 270 ? [1 - y, x] : [x, y];
  if (clip.effect === "mirror") u = 1 - u;
  u = left + u * (1 - left - right);
  return [clip.mirror ? 1 - u : u, top + v * (1 - top - bottom)];
}

/** A box of the file's picture in the clip's box, both in shares. */
function boxInBox(clip: Clip, box: Box): Box {
  const [x, y] = inBox(clip, box.x, box.y);
  const [w, h] = [box.w / (1 - clip.crop.left - clip.crop.right), box.h / (1 - clip.crop.top - clip.crop.bottom)];
  const sideways = clip.rotate === 90 || clip.rotate === 270;
  return { x, y, w: sideways ? h : w, h: sideways ? w : h };
}

/** A point of the clip's box (shares) on a `W` × `H` frame, in pixels, turned with the clip; and the other way. */
function toFrame(clip: Clip, area: PixelBox, x: number, y: number): [number, number] {
  const a = ((clip.angle ?? 0) * Math.PI) / 180;
  const [dx, dy] = [(x - 0.5) * area.width, (y - 0.5) * area.height];
  return [area.left + area.width / 2 + dx * Math.cos(a) - dy * Math.sin(a), area.top + area.height / 2 + dx * Math.sin(a) + dy * Math.cos(a)];
}
function fromFrame(clip: Clip, area: PixelBox, px: number, py: number): [number, number] {
  const a = ((clip.angle ?? 0) * Math.PI) / 180;
  const [dx, dy] = [px - area.left - area.width / 2, py - area.top - area.height / 2];
  return [0.5 + (dx * Math.cos(a) + dy * Math.sin(a)) / area.width, 0.5 + (-dx * Math.sin(a) + dy * Math.cos(a)) / area.height];
}

/**
 * A box drawn on the `W` × `H` frame `u` seconds into `clip`, as a box of its file's own picture (`picture` = width /
 * height), in shares; its middle must be on the clip, or null.
 */
export function drawnOn(clip: Clip, picture: number, W: number, H: number, u: number, box: Box): Box | null {
  const now = keyedClip(clip, u);
  const area = layerBox(now, picture, W, H);
  const [x, y] = fromFrame(now, area, box.x, box.y);
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  const [px, py] = inPicture(now, x, y);
  const sideways = now.rotate === 90 || now.rotate === 270;
  const [w, h] = [box.w / area.width, box.h / area.height];
  return { x: px, y: py, w: (sideways ? h : w) * (1 - now.crop.left - now.crop.right), h: (sideways ? w : h) * (1 - now.crop.top - now.crop.bottom) };
}

/** `[t, …values]` evened out over `calm` seconds each. */
function evened(points: number[][], calm: number[]): number[][] {
  return points.map((p, i) => [
    p[0],
    ...calm.map((s, v) => {
      let [sum, mass] = [0, 0];
      // The same reach both ways, so the ends aren't pulled inwards.
      for (let j = 0; i - j >= 0 && i + j < points.length && Math.max(points[i + j][0] - p[0], p[0] - points[i - j][0]) <= 3 * s; j++) {
        const k = Math.exp(-0.5 * ((points[i + j][0] - p[0]) / s) ** 2);
        for (const at of j ? [i - j, i + j] : [i]) [sum, mass] = [sum + k * points[at][v + 1], mass + k];
      }
      return sum / mass;
    }),
  ]);
}

/** Whether a box (shares of the picture) reaches the picture's edge: seen last like that, the thing left the picture. */
export const atEdge = ({ x, y, w, h }: Box) => x - w / 2 < 0.02 || x + w / 2 > 0.98 || y - h / 2 < 0.02 || y + h / 2 > 0.98;

/** `seen` with the thing carried on out of the picture where it left over an edge, and in again, so no blur waits there. */
function carriedOut(seen: Spotted[]): Spotted[] {
  const out = (box: Box): Box => {
    const sides = [box.x - box.w / 2, box.y - box.h / 2, 1 - box.x - box.w / 2, 1 - box.y - box.h / 2];
    const side = sides.indexOf(Math.min(...sides));
    return { ...box, ...(side % 2 ? { y: side === 1 ? -box.h : 1 + box.h } : { x: side === 0 ? -box.w : 1 + box.w }) };
  };
  return seen.map((s, i) => {
    if (s.box) return s;
    const [before, after] = [seen[i - 1]?.box, seen[i + 1]?.box];
    // Hidden for less than two pictures: a blink, not a leave.
    if (before && !after && atEdge(before)) return { t: s.t, box: out(before) };
    return after && !before && atEdge(after) ? { t: s.t, box: out(after) } : s;
  });
}

/** Where it was seen, in order, as [seconds into the clip, x, y, w, h]; `place` puts a box where the caller wants it. */
function wayOf(clip: Clip, seen: Spotted[], calm: number, place: (box: Box, u: number) => Box): number[][] {
  const way = seen
    .flatMap(({ t, box }) => {
      if (!box || t < clip.in - 0.02 || t > clip.out + 0.02) return [];
      const u = timelineTimeAt(clip, t) - clip.start;
      const { x, y, w, h } = place(box, u);
      return [[u, x, y, w, h]];
    })
    .sort((a, b) => a[0] - b[0])
    // Slowed or sped up, two pictures can fall on the same moment.
    .filter((p, i, all) => i === 0 || p[0] - all[i - 1][0] > 0.001);
  return evened(way, [calm, calm, CALM_SIZE, CALM_SIZE]);
}

const keysOf = (points: number[][], value: number): Key[] => points.map((p) => ({ t: Math.round(p[0] * 1000) / 1000, v: round(p[value]), ease: "linear" }));

/**
 * The project with a blurred spot on the thing: a copy of `clipId` on a track of its own right above it, silent, with `effect`,
 * showing only inside a mask that moves with it. Null when it was never seen.
 */
export function withCover(p: Project, clipId: string, seen: Spotted[], picture: number, effect: "blur" | "pixelate", ids: { clip: string; track: string }): Project | null {
  const clip = p.clips.find((c) => c.id === clipId);
  const at = clip ? p.tracks.findIndex((t) => t.id === clip.trackId) : -1;
  if (!clip || at < 0) return null;
  // Any frame does: the mask is measured in shares of the clip's own box.
  const area = layerBox(clip, picture, 1600, 900);
  const short = Math.min(area.width, area.height);
  const way = wayOf(clip, carriedOut(seen), CALM_COVER, (box) => {
    const b = boxInBox(clip, box);
    return { ...b, w: (b.w * area.width) / short, h: (b.h * area.height) / short };
  });
  if (!way.length) return null;
  // The thing's shorter side at its biggest, in shares of the clip's width (what the effects are measured in).
  const biggest = (Math.max(...way.map((p) => Math.min(p[3], p[4]))) * short) / area.width;
  const shape = way[0][3] > way[0][4] * 1.6 || way[0][4] > way[0][3] * 1.8 ? "rect" : "circle";
  for (const point of way) for (const i of [3, 4]) point[i] = clamp(point[i] * ROOM[shape], 0.02, 3);
  const places = fewest(way.map(([t, x, y]) => [t, x, y]), [0.0012, 0.0012]);
  const sizes = fewest(way.map(([t, , , w, h]) => [t, w, h]), [way[0][3] * 0.03, way[0][4] * 0.03]);
  const copy: Clip = {
    ...clip,
    id: ids.clip,
    trackId: ids.track,
    start: clip.start,
    volume: 0,
    transition: undefined,
    behind: undefined,
    cell: undefined,
    marks: undefined,
    beats: undefined,
    effect,
    effectStrength: Math.round(clamp((biggest * HIDES[effect]) / (effect === "blur" ? BLUR_SHARE : 2 * PIXEL_SHARE), 1, 8) * 50),
    maskShape: shape,
    maskX: round(way[0][1]),
    maskY: round(way[0][2]),
    maskW: round(way[0][3]),
    maskH: round(way[0][4]),
    maskAngle: undefined,
    maskSoft: undefined,
    maskRound: shape === "rect" ? 0.3 : undefined,
    maskInvert: undefined,
    keys: { ...clip.keys, volume: undefined, maskX: keysOf(places, 1), maskY: keysOf(places, 2), maskW: keysOf(sizes, 1), maskH: keysOf(sizes, 2), maskAngle: undefined, maskSoft: undefined },
  };
  // Beside the blurs of other clips when there's room: the track above then.
  const above = p.tracks[at - 1];
  if (above?.name === "Blur" && !above.hidden && !p.clips.some((c) => c.trackId === above.id && c.start < clipEnd(clip) && clipEnd(c) > clip.start)) {
    return { ...p, clips: [...p.clips, { ...copy, trackId: above.id }] };
  }
  const tracks = [...p.tracks];
  tracks.splice(at, 0, { id: ids.track, name: "Blur" });
  return { ...p, tracks, clips: [...p.clips, copy] };
}

/**
 * What makes `clip` stay by the thing seen in `source`, as far from it as it is `at` seconds on the timeline. `size` is
 * the clip's own width and height on the `W` × `H` frame then; `grow`: it gets bigger and smaller with the thing.
 */
export function stayBy(clip: Clip, source: Clip, seen: Spotted[], picture: number, W: number, H: number, at: number, size: { width: number; height: number }, grow: boolean): Partial<Clip> | null {
  const way = wayOf(source, seen, CALM, (box, u) => {
    const now = keyedClip(source, u);
    const area = layerBox(now, picture, W, H);
    const b = boxInBox(now, box);
    const [x, y] = toFrame(now, area, b.x, b.y);
    return { x, y, w: b.w * area.width, h: b.h * area.height };
  })
    .map(([u, ...rest]) => [u + source.start - clip.start, ...rest])
    .filter(([u]) => u >= -0.02 && u <= clipLength(clip) + 0.02);
  if (!way.length || at < clip.start || at > clipEnd(clip)) return null;
  const now = keyedClip(clip, at - clip.start);
  const here = way.reduce((a, b) => (Math.abs(b[0] - (at - clip.start)) < Math.abs(a[0] - (at - clip.start)) ? b : a));
  const middle = [(W - size.width) * now.x + size.width / 2, (H - size.height) * now.y + size.height / 2];
  const points = way.map(([u, x, y, w, h]) => {
    const k = grow ? clamp(Math.sqrt((w * h) / (here[3] * here[4])), 0.1, 10) : 1;
    const [wide, tall] = [size.width * k, size.height * k];
    const share = (middleAt: number, own: number, all: number) => (Math.abs(all - own) < 1 ? 0.5 : clamp((middleAt - own / 2) / (all - own), 0, 1));
    return [Math.max(0, u), share(x + (middle[0] - here[1]) * k, wide, W), share(y + (middle[1] - here[2]) * k, tall, H), clamp(now.size * k, 0.01, 1)];
  });
  const places = fewest(points, [0.0012, 0.0012]);
  const sizes = fewest(points.map((p) => [p[0], p[3]]), [now.size * 0.02]);
  return {
    x: round(places[0][1]),
    y: round(places[0][2]),
    ...(grow && { size: round(sizes[0][1]) }),
    keys: { ...clip.keys, x: keysOf(places, 1), y: keysOf(places, 2), ...(grow && { size: keysOf(sizes, 1) }) },
  };
}
