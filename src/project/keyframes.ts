import { clipLength, type Clip } from "./model";
import { MASKS } from "./maskShapes";

/**
 * Keyframes (video editor, owner 2026-12-17): a clip's place, size, angle, opacity and volume set at moments of it and
 * moving between them. Each property has its own keys; a key's `ease` shapes the way to the next one. Times are
 * seconds from the clip's start on the timeline, so keys stay put when the clip moves.
 */
/** The mask's (maskShapes.ts) are the clip fields of the same name. */
export type KeyProp = "x" | "y" | "size" | "angle" | "opacity" | "volume" | "unmutedVolume" | MaskProp;
export type MaskProp = "maskX" | "maskY" | "maskW" | "maskH" | "maskAngle" | "maskSoft";
export type Ease = "smooth" | "linear" | "in" | "out" | "hold";
export interface Key {
  t: number;
  v: number;
  /** The way to the next key; smooth (`slope`) when absent. */
  ease?: Ease;
}
export type Keys = Partial<Record<KeyProp, Key[]>>;

/** The groups the right panel and the toolbar set together: Position is x and y. */
export const KEY_GROUPS = {
  position: ["x", "y"],
  size: ["size"],
  angle: ["angle"],
  opacity: ["opacity"],
  volume: ["volume"],
  mask: ["maskX", "maskY", "maskW", "maskH", "maskAngle", "maskSoft"],
} as const satisfies Record<string, readonly KeyProp[]>;
export type KeyGroup = keyof typeof KEY_GROUPS;

export const EASES: { ease: Ease; label: string }[] = [
  { ease: "smooth", label: "Smooth" },
  { ease: "linear", label: "Linear" },
  { ease: "in", label: "Ease in" },
  { ease: "out", label: "Ease out" },
  { ease: "hold", label: "Hold" },
];

/** Two keys this close (half a frame at 30 fps) are the same moment. */
export const SAME_MOMENT = 1 / 60;

const isSmooth = (key: Key) => !key.ease || key.ease === "smooth";

/**
 * How fast the value goes (a second) as it passes key `i` between two smooth ways: a speed between theirs, never past
 * the next key's value. A move through several keys used to stop at every one. It rests at the first and last key, where
 * it turns back, and next to any other ease.
 */
function slope(keys: Key[], i: number): number {
  const [a, b, c] = [keys[i - 1], keys[i], keys[i + 1]];
  if (!a || !c || !isSmooth(a) || !isSmooth(b)) return 0;
  const [long, next] = [b.t - a.t, c.t - b.t];
  const [before, after] = [(b.v - a.v) / long, (c.v - b.v) / next];
  if (!(before * after > 0)) return 0;
  const [w1, w2] = [2 * next + long, next + 2 * long];
  return (w1 + w2) / (w1 / before + w2 / after);
}

/** The value a share `p` (0–1) of the way from key `i` to the next. */
function between(keys: Key[], i: number, p: number): number {
  const [a, b] = [keys[i], keys[i + 1]];
  if (!isSmooth(a)) return a.v + (b.v - a.v) * eased(a.ease, p);
  const curve = (b.t - a.t) * p * (1 - p) * (slope(keys, i) * (1 - p) - slope(keys, i + 1) * p);
  return a.v + (b.v - a.v) * p * p * (3 - 2 * p) + curve;
}

/** 0–1 of the way from one key to the next, as `ease` shapes it (smooth: `between`). */
function eased(ease: Ease | undefined, p: number): number {
  switch (ease) {
    case "in":
      return p * p * p;
    case "out":
      return 1 - (1 - p) ** 3;
    case "hold":
      return p < 1 ? 0 : 1;
    default:
      return p;
  }
}

/** The value `u` seconds into the clip: before the first key its value, after the last its value; `base` without keys. */
export function keyValue(keys: Key[] | undefined, u: number, base: number): number {
  if (!keys?.length) return base;
  const next = keys.findIndex((k) => u < k.t);
  if (next === 0) return keys[0].v;
  if (next < 0) return keys[keys.length - 1].v;
  return between(keys, next - 1, (u - keys[next - 1].t) / (keys[next].t - keys[next - 1].t));
}

/** Where a clip keeps its free angle: `angle` for videos and pictures (`rotate` is their quarter turns), `rotate` for
 *  text and shapes. */
export const angleField = (clip: Clip): "angle" | "rotate" => (clip.mediaId ? "angle" : "rotate");

/** The clip's field a property lives in. */
const fieldOf = (clip: Clip, prop: KeyProp) => (prop === "angle" ? angleField(clip) : prop);

/** Each property's value with no keys: the clip's own. */
export function baseValue(clip: Clip, prop: KeyProp): number {
  switch (prop) {
    case "x":
      return clip.x;
    case "y":
      return clip.y;
    case "size":
      return clip.size;
    case "angle":
      return clip[angleField(clip)] ?? 0;
    case "opacity":
      return clip.opacity ?? 1;
    case "volume":
      return clip.volume;
    case "unmutedVolume":
      return clip.unmutedVolume ?? 1;
    case "maskX":
    case "maskY":
      return clip[prop] ?? 0.5;
    case "maskW":
    case "maskH": {
      const own = MASKS.find((m) => m.kind === clip.maskShape);
      return clip[prop] ?? (prop === "maskW" ? own?.w : own?.h) ?? 1;
    }
    case "maskAngle":
    case "maskSoft":
      return clip[prop] ?? 0;
  }
}

/** The clip as it is `u` seconds into it: every property with keys at its value then (the clip itself without keys). */
export function keyedClip(clip: Clip, u: number): Clip {
  if (!clip.keys) return clip;
  const out: Clip = { ...clip };
  for (const prop of Object.keys(clip.keys) as KeyProp[]) {
    const keys = clip.keys[prop];
    if (keys?.length) out[fieldOf(clip, prop)] = keyValue(keys, u, baseValue(clip, prop));
  }
  return out;
}

/** As big as the clip gets. One whose size has keys is laid out and drawn at that and only scaled, in the preview and the
 *  export alike: a title's lines break where they fit then, not anew as it grows. */
export const largestSize = (clip: Clip) => (clip.keys?.size?.length ? Math.max(...clip.keys.size.map((k) => k.v)) : clip.size);

/** Whether the clip has keys for any of `props`. */
export const isKeyed = (clip: Clip, props: readonly KeyProp[]) => props.some((p) => Boolean(clip.keys?.[p]?.length));

/** The key of `prop` at `u` (within `SAME_MOMENT`), if there is one. */
export const keyAt = (clip: Clip, prop: KeyProp, u: number) => clip.keys?.[prop]?.find((k) => Math.abs(k.t - u) < SAME_MOMENT);

/** Every moment of the clip with a key, in order (the diamonds on the timeline); keys a cut or trim left outside it don't show. */
export function keyMoments(clip: Clip): number[] {
  const end = clipLength(clip) + SAME_MOMENT;
  const times = Object.values(clip.keys ?? {}).flatMap((keys) => keys?.map((k) => k.t) ?? []).filter((t) => t >= -SAME_MOMENT && t <= end).sort((a, b) => a - b);
  return times.filter((t, i) => i === 0 || t - times[i - 1] >= SAME_MOMENT);
}

/** `keys` with a key at `u` set to `v` (the one there replaced, keeping its ease), in time order. */
function withKey(keys: Key[] | undefined, u: number, v: number): Key[] {
  const t = Math.round(u * 1000) / 1000;
  const old = keys?.find((k) => Math.abs(k.t - t) < SAME_MOMENT);
  return [...(keys ?? []).filter((k) => k !== old), { ...old, t, v }].sort((a, b) => a.t - b.t);
}

/** Keys for `props` at `u` holding their values then (as the clip shows them, or `values`): a keyframe added. */
export function addKeys(clip: Clip, props: readonly KeyProp[], u: number, values: Partial<Record<KeyProp, number>> = {}): Keys {
  const shown = keyedClip(clip, u);
  const keys: Keys = { ...clip.keys };
  for (const prop of props) keys[prop] = withKey(keys[prop], u, values[prop] ?? baseValue(shown, prop));
  return keys;
}

/** The keys for `props` at `u` taken off (a property left with none goes back to its own value). */
export function removeKeys(clip: Clip, props: readonly KeyProp[], u: number): Keys | undefined {
  const keys: Keys = { ...clip.keys };
  for (const prop of props) {
    const left = keys[prop]?.filter((k) => Math.abs(k.t - u) >= SAME_MOMENT);
    if (left?.length) keys[prop] = left;
    else delete keys[prop];
  }
  return Object.keys(keys).length ? keys : undefined;
}

/** Every key at `u` given `ease` (the way to the next one). */
export function easeKeys(clip: Clip, u: number, ease: Ease): Keys | undefined {
  if (!clip.keys) return undefined;
  const keys: Keys = {};
  for (const [prop, list] of Object.entries(clip.keys) as [KeyProp, Key[]][]) {
    keys[prop] = list?.map((k) => (Math.abs(k.t - u) < SAME_MOMENT ? { ...k, ease: ease === "smooth" ? undefined : ease } : k));
  }
  return keys;
}

/**
 * A change to a clip (`patch`) made at `u` seconds into it: a property that has keys gets a key at `u` with the new
 * value instead of changing for the whole clip (like the popular editor); the rest change as usual.
 */
export function keyedPatch<P extends Partial<Clip>>(clip: Clip, patch: P, u: number): P {
  if (!clip.keys || u < -SAME_MOMENT) return patch;
  const next: Partial<Clip> = { ...patch };
  let keys: Keys | undefined;
  for (const prop of Object.keys(clip.keys) as KeyProp[]) {
    const field = fieldOf(clip, prop);
    const v = patch[field];
    if (typeof v !== "number" || !clip.keys[prop]?.length) continue;
    keys = { ...(keys ?? clip.keys), [prop]: withKey((keys ?? clip.keys)[prop], u, v) };
    delete next[field];
  }
  return (keys ? { ...next, keys } : next) as P;
}

/** Mute clip, or its sound back: as its volume, its volume keys wait as `unmutedVolume` (silent meanwhile, still cut and moved along). */
export function muteClip(clip: Clip): Pick<Clip, "volume" | "unmutedVolume" | "keys"> {
  const { volume, unmutedVolume, ...keys } = clip.keys ?? {};
  return clip.volume > 0
    ? { volume: 0, unmutedVolume: clip.volume, keys: clip.keys && { ...keys, unmutedVolume: volume } }
    : { volume: clip.unmutedVolume ?? 1, unmutedVolume: undefined, keys: clip.keys && { ...keys, volume: volume ?? unmutedVolume } };
}

/** Keys moved `by` seconds later (a clip's start trimmed by -`by`). A property may be there with no list (followPath.ts `coverUp`). */
export function shiftKeys(keys: Keys | undefined, by: number): Keys | undefined {
  if (!keys || !by) return keys;
  const out: Keys = {};
  for (const [prop, list] of Object.entries(keys) as [KeyProp, Key[] | undefined][]) out[prop] = list?.map((k) => ({ ...k, t: Math.round((k.t + by) * 1000) / 1000 }));
  return out;
}

/**
 * A clip's keys split at `at` seconds into it. Both parts keep them all (those outside a part only don't show): a key at
 * the cut would start the ease again there, and a part made longer again has the rest of its move. A property that rests
 * at the cut does get a key there, so changing one part later starts at the cut, not from a key out of sight.
 */
export function splitKeys(clip: Clip, at: number): [Keys | undefined, Keys | undefined] {
  if (!clip.keys) return [undefined, undefined];
  const rests = (Object.keys(clip.keys) as KeyProp[]).filter((prop) => {
    const list = clip.keys![prop];
    return list?.length && (at < list[0].t - SAME_MOMENT || at > list[list.length - 1].t + SAME_MOMENT);
  });
  const keys = addKeys(clip, rests, at);
  return [keys, shiftKeys(keys, -at)];
}

/**
 * Keys as points for the export: [seconds from the clip's start, value], straight lines between them (project.rs
 * `lerp`); an eased stretch gets one for each 30th of a second, up to 60 of them (12 for the whole of it, and a long
 * move changed speed in jerks); a hold steps at the next key.
 */
export function keyPoints(keys: Key[] | undefined): [number, number][] | undefined {
  if (!keys?.length) return undefined;
  const r = (n: number) => Math.round(n * 10_000) / 10_000;
  const points: [number, number][] = [[r(keys[0].t), r(keys[0].v)]];
  for (let i = 0; i + 1 < keys.length; i++) {
    const [a, b] = [keys[i], keys[i + 1]];
    const length = b.t - a.t;
    if (length <= 0) continue;
    if (a.ease === "hold") {
      points.push([r(b.t - 0.0001), r(a.v)], [r(b.t), r(b.v)]);
    } else if (a.ease === "linear") {
      points.push([r(b.t), r(b.v)]);
    } else {
      const steps = Math.min(60, Math.max(12, Math.ceil(length * 30)));
      for (let s = 1; s <= steps; s++) points.push([r(a.t + (length * s) / steps), r(between(keys, i, s / steps))]);
    }
  }
  return points.filter((p, i) => i === 0 || p[0] > points[i - 1][0]);
}
