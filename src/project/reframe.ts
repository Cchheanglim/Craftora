import { SAME_MOMENT, type Key, type Keys } from "./keyframes";
import { clipLength, timelineTimeAt, type Clip } from "./model";

/**
 * Auto reframe: a wide video filling a tall frame (or the other way round) shows only part of itself. These turn what
 * was seen in its pictures (lib/watch.ts) into keyframes that keep the person, or what moves, in that part.
 */

/**
 * One picture looked at: `t` in the file's seconds; where the person and the movement are along the cut-off side (0-1).
 * `who` is null with nobody there, undefined when only a quick look found nobody.
 */
export interface Sample {
  t: number;
  who?: number | null;
  moved: number | null;
}

/** What was seen of a clip: `view` is the share of the picture's `axis` side the frame shows; `cuts` in the file's seconds. */
export interface Seen {
  axis: "x" | "y";
  view: number;
  samples: Sample[];
  cuts: number[];
}

/** Where along the frame the person goes: the middle across, a little above it from top to bottom (room under a face). */
const AIM = { x: 0.5, y: 0.42 };
/** A person moving less than this share of the frame needs no camera move. */
const STILL = 0.4;
/** The camera's own time step, and how long it takes to ease into a move, in seconds. */
const STEP = 0.1;
const EASE = 0.35;
/** A cut's key goes in just before the cut's own picture, so rounding never shows the new shot in the old place. */
const EARLY = 0.008;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The middle of the heaviest stretch `view` long in `weights` (one number per column or row), 0-1; null when all are 0. */
export function middleOf(weights: ArrayLike<number>, view: number): number | null {
  const n = weights.length;
  const wide = clamp(Math.round(view * n), 1, n);
  let sum = 0;
  let best = 0;
  let from = 0;
  for (let i = 0; i < n; i++) {
    sum += weights[i] - (i >= wide ? weights[i - wide] : 0);
    if (sum > best + 1e-6) [best, from] = [sum, Math.max(0, i - wide + 1)];
  }
  if (best <= 0) return null;
  let [mass, at] = [0, 0];
  for (let i = from; i < Math.min(n, from + wide); i++) [mass, at] = [mass + weights[i], at + weights[i] * (i + 0.5)];
  return at / mass / n;
}

/**
 * Who to follow among `faces` ([from, to] along the side, 0-1, biggest first): the one followed so far (`last`) unless
 * another is much bigger, with everyone nearly as big who fits in the frame beside them. Their middle.
 */
export function middleOfFaces(faces: [number, number][], last: number | null, view: number): number | null {
  if (!faces.length) return null;
  const size = (f: [number, number]) => f[1] - f[0];
  const mid = (f: [number, number]) => (f[0] + f[1]) / 2;
  const main = last === null ? faces[0] : faces.filter((f) => size(f) >= size(faces[0]) * 0.6).sort((a, b) => Math.abs(mid(a) - last) - Math.abs(mid(b) - last))[0];
  let all = main;
  for (const f of faces) {
    const both: [number, number] = [Math.min(all[0], f[0]), Math.max(all[1], f[1])];
    if (size(f) >= size(main) * 0.5 && size(both) <= view * 0.85) all = both;
  }
  return mid(all);
}

/** The camera's way through one shot, [seconds, place] with straight lines between: one point when it can stay put. */
function shotPath(seen: { t: number; at: number }[], from: number, to: number, view: number): [number, number][] {
  if (!seen.length) return [[from, 0.5]];
  // The middle one of those within half a second: one picture where something else was taken for the person doesn't count.
  const calm = seen.map((s, i) => {
    const near = seen.slice(Math.max(0, i - 2), i + 3).filter((n) => Math.abs(n.t - s.t) < 0.6).map((n) => n.at).sort((a, b) => a - b);
    return { t: s.t, at: near[near.length >> 1] };
  });
  const [lo, hi] = [Math.min(...calm.map((c) => c.at)), Math.max(...calm.map((c) => c.at))];
  if (hi - lo <= view * STILL) return [[from, (lo + hi) / 2]];

  // The camera waits until the person nears the side, follows, and eases in and out of each move.
  const count = Math.max(2, Math.round((to - from) / STEP) + 1);
  const times = Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));
  let next = 0;
  let at = calm[0].at;
  const lazy = times.map((t) => {
    while (next < calm.length && calm[next].t < t) next++;
    const [a, b] = [calm[Math.max(0, next - 1)], calm[Math.min(calm.length - 1, next)]];
    const person = b.t > a.t ? a.at + (b.at - a.at) * clamp((t - a.t) / (b.t - a.t), 0, 1) : a.at;
    return (at = clamp(at, person - view * 0.06, person + view * 0.06));
  });
  const reach = Math.ceil((EASE * 2.5) / STEP);
  const smooth = times.map((_, i) => {
    let [sum, mass] = [0, 0];
    for (let j = -reach; j <= reach; j++) {
      const w = Math.exp(-0.5 * ((j * STEP) / EASE) ** 2);
      [sum, mass] = [sum + w * lazy[clamp(i + j, 0, count - 1)], mass + w];
    }
    return sum / mass;
  });
  return fewest(times.map((t, i) => [t, smooth[i]]), [view * 0.03]) as [number, number][];
}

/**
 * As few of `points` ([time, value, value…], in order) as keep every value within `near` of its own when joined by
 * straight lines (Douglas-Peucker).
 */
export function fewest(points: number[][], near: number[]): number[][] {
  const keep = new Set([0, points.length - 1]);
  const parts: [number, number][] = [[0, points.length - 1]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    const [a, b] = part;
    let [far, worst] = [0, 1];
    for (let i = a + 1; i < b; i++) {
      const along = (points[i][0] - points[a][0]) / (points[b][0] - points[a][0]);
      for (let v = 0; v < near.length; v++) {
        const off = Math.abs(points[i][v + 1] - (points[a][v + 1] + (points[b][v + 1] - points[a][v + 1]) * along)) / near[v];
        if (off > worst) [far, worst] = [i, off];
      }
    }
    if (far) {
      keep.add(far);
      parts.push([a, far], [far, b]);
    }
  }
  return [...keep].sort((a, b) => a - b).map((i) => points[i]);
}

/**
 * Keys for a clip's place along the cut-off side, times in seconds from the clip's start (`samples` and `cuts` too): the
 * camera stays put while the person does, follows when they move, and jumps on a cut.
 */
export function followKeys(samples: Sample[], cuts: number[], length: number, view: number, aim = 0.5): Key[] {
  const edges = [0, ...cuts.filter((c) => c > 0.05 && c < length - 0.05), length];
  const keys: Key[] = [];
  edges.slice(0, -1).forEach((from, i) => {
    const to = edges[i + 1];
    const inside = samples.filter((s) => s.t >= from && s.t < to);
    // A shot too short to have been looked at stays where the last one was.
    if (!inside.length) return;
    const pick = (what: "who" | "moved") => inside.flatMap(({ t, [what]: at }) => (typeof at === "number" ? [{ t, at }] : []));
    const who = pick("who");
    // Someone in one good look out of five is worth following; less is a poster or a mistake.
    const path = shotPath(who.length && who.length * 5 >= inside.filter((s) => s.who !== undefined).length ? who : pick("moved"), from, to, view);
    // `x` and `y` are shares of what's cut off: 0 shows the left (top) end, 1 the right (bottom).
    const shot = path.map(([t, at], n): Key => {
      const last = n === path.length - 1;
      const time = from > 0 && n === 0 ? t - EARLY : last && n > 0 && to < length ? t - EARLY - 2 * SAME_MOMENT : t;
      return { t: Math.round(time * 1000) / 1000, v: Math.round(clamp((at - aim * view) / (1 - view), 0, 1) * 10000) / 10000, ease: last ? "hold" : "linear" };
    });
    // Two still shots in nearly the same place: no twitch at the cut between them.
    const before = keys[keys.length - 1];
    if (shot.length === 1 && before && Math.abs(before.v - shot[0].v) < 0.03) return;
    keys.push(...shot);
  });
  return keys;
}

/** The change that reframes `clip` as `seen`: filling the frame, its place keyed (or just set, when it never moves). */
export function reframed(clip: Clip, seen: Seen): Partial<Clip> {
  const into = (t: number) => timelineTimeAt(clip, t) - clip.start;
  const played = (t: number) => t >= clip.in && t <= clip.out;
  // A hair later: a picture right on a cut belongs to the shot that starts there, played backwards too.
  const samples = seen.samples.filter((s) => played(s.t)).map((s) => ({ ...s, t: into(s.t + 0.001) })).sort((a, b) => a.t - b.t);
  const cuts = seen.cuts.filter(played).map(into).sort((a, b) => a - b);
  const found = followKeys(samples, cuts, clipLength(clip), seen.view, AIM[seen.axis]);
  const keys: Keys = { ...clip.keys };
  for (const prop of ["x", "y", "size", "angle"] as const) delete keys[prop];
  if (found.length > 1) keys[seen.axis] = found;
  return { fill: true, size: 1, angle: undefined, x: 0.5, y: 0.5, [seen.axis]: found[0]?.v ?? 0.5, keys: Object.keys(keys).length ? keys : undefined };
}
