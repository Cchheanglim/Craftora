/**
 * Animations as numbers (a text's here, a video's or picture's in clipMotion.ts): the preview (Preview.tsx) and the
 * export (project.rs `Motion`) draw the same points, joined by straight lines, so both show the same thing at every moment.
 */
import { clipLength, type CaptionLit, type Clip, type TextAnim, type TextIn, type TextLoop, type TextOut } from "./model";

/** The Text tab's choices, with the length (seconds) or loop time a new pick starts with. */
export const TEXT_IN: { kind: TextIn; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "pop", label: "Pop", length: 0.5 },
  { kind: "slide-up", label: "Slide up", length: 0.5 },
  { kind: "slide-down", label: "Slide down", length: 0.5 },
  { kind: "slide-left", label: "Slide left", length: 0.5 },
  { kind: "slide-right", label: "Slide right", length: 0.5 },
  { kind: "zoom-in", label: "Zoom in", length: 0.5 },
  { kind: "zoom-out", label: "Zoom out", length: 0.5 },
  { kind: "spin-in", label: "Spin in", length: 0.7 },
  { kind: "drop", label: "Drop", length: 0.8 },
  { kind: "swing-in", label: "Swing in", length: 0.9 },
  { kind: "typewriter", label: "Typewriter", length: 1.5 },
];
export const TEXT_OUT: { kind: TextOut; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "shrink", label: "Shrink", length: 0.5 },
  { kind: "slide-up", label: "Slide up", length: 0.5 },
  { kind: "slide-down", label: "Slide down", length: 0.5 },
  { kind: "slide-left", label: "Slide left", length: 0.5 },
  { kind: "slide-right", label: "Slide right", length: 0.5 },
  { kind: "grow", label: "Grow", length: 0.5 },
  { kind: "spin-out", label: "Spin out", length: 0.7 },
  { kind: "drop-out", label: "Drop out", length: 0.6 },
];
export const TEXT_LOOP: { kind: TextLoop; label: string; period: number }[] = [
  { kind: "bounce", label: "Bounce", period: 1 },
  { kind: "pulse", label: "Pulse", period: 1 },
  { kind: "shake", label: "Shake", period: 0.5 },
  { kind: "wiggle", label: "Wiggle", period: 1 },
  { kind: "swing", label: "Swing", period: 2 },
  { kind: "float", label: "Float", period: 3 },
  { kind: "spin", label: "Spin", period: 3 },
  { kind: "blink", label: "Blink", period: 1 },
  { kind: "heartbeat", label: "Heartbeat", period: 1.2 },
];

/** [seconds, value] points: straight lines between them, the first and last values held outside them. */
export type Points = [number, number][];

/** Seconds are from the clip's start. */
export interface TextMotion {
  /** Opacity 0–1 (times the clip's fades). */
  alpha?: Points;
  /** Size × this, about the text's middle. */
  scale?: Points;
  /** Moved right by this share of the frame's width (left when negative). */
  dx?: Points;
  /** Moved down by this share of the frame's height (up when negative). */
  dy?: Points;
  /** Turned clockwise by this many degrees about its middle, on top of its own angle. */
  turn?: Points;
  /** One cycle over `period` seconds, repeated from the clip's start: `scale` and `alpha` multiply, the others add. */
  loop?: { period: number; alpha?: Points; scale?: Points; dx?: Points; dy?: Points; turn?: Points };
  /** Typewriter: the text shown until each `until`; the whole text after the last. */
  typing?: { text: string; until: number }[];
  /** Captions: the whole line, with each word lit up while it's said. */
  lit?: CaptionLit & { words: LitWord[] };
}

/** A word of the text shown (its letters `start` to `end`), lit from `from` until `until`. */
export interface LitWord {
  start: number;
  end: number;
  from: number;
  until: number;
}

/** A lit word's size ×, by seconds since it lit up (`CaptionLit.pop`): small enough to stay off its neighbours. */
export const LIT_GROWN = 1.05;
export const LIT_POP: Points = [[0, 1], [0.08, 1.1], [0.2, LIT_GROWN]];

/** Whether it turns: a text that does is drawn as a picture for the export (engine.ts `posed`), as FFmpeg's text can't. */
export const turns = (motion: TextMotion | undefined) => Boolean(motion?.turn || motion?.loop?.turn);

const SAMPLES = 12;
/** Typewriter steps at most: a long text shows a few letters a step instead of one export layer per letter. */
const MAX_STEPS = 40;
const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const easeOut = (p: number) => 1 - (1 - p) ** 3;
/** Grows past its size a little and settles back: 0 at the start, 1 at the end. */
const overshoot = (p: number) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;
/** Falls from 1 to 0, then bounces twice, lower each time. */
const fall = (p: number) => {
  const [middle, half, high] = p < 5 / 12 ? [0, 5 / 12, 1] : p < 9 / 12 ? [7 / 12, 2 / 12, 0.16] : [10 / 12, 1 / 12, 0.04];
  return Math.max(0, high * (1 - ((p - middle) / half) ** 2));
};
/** The move sideways that makes a turn of `degrees` hang from a point above the text, not spin on its middle. */
const hung = (degrees: number) => -0.1 * Math.sin((degrees * Math.PI) / 180);
const swingIn = (p: number) => -35 * Math.cos(2.5 * Math.PI * p) * (1 - p) ** 2;
const swing = (p: number) => 8 * Math.sin(2 * Math.PI * p);
const seen = (p: number) => clamp(p * 2, 0, 1);
/** The export can't shrink the outline with the letters: they fade while small. */
const small = (p: number) => clamp(p / 0.4, 0, 1);

/**
 * What a kind does at 0–1 of its time (`TextMotion`'s units). An in ends at rest, an out starts there, a loop ends as it
 * began. Sharp turns sit on twelfths, where `curve` has its points (`SAMPLES`).
 */
type Moves = Partial<Record<"alpha" | "scale" | "dx" | "dy" | "turn", (p: number) => number>>;
const IN: Record<TextIn, Moves> = {
  fade: { alpha: (p) => p },
  pop: { alpha: small, scale: overshoot },
  "slide-up": { alpha: seen, dy: (p) => 0.1 * (1 - easeOut(p)) },
  "slide-down": { alpha: seen, dy: (p) => -0.1 * (1 - easeOut(p)) },
  "slide-left": { alpha: seen, dx: (p) => 0.1 * (1 - easeOut(p)) },
  "slide-right": { alpha: seen, dx: (p) => -0.1 * (1 - easeOut(p)) },
  "zoom-in": { alpha: small, scale: (p) => 0.3 + 0.7 * easeOut(p) },
  "zoom-out": { alpha: seen, scale: (p) => 1.8 - 0.8 * easeOut(p) },
  "spin-in": { alpha: small, scale: (p) => 0.3 + 0.7 * easeOut(p), turn: (p) => -360 * (1 - easeOut(p)) },
  drop: { alpha: (p) => clamp(p * 4, 0, 1), dy: (p) => -0.4 * fall(p) },
  "swing-in": { alpha: seen, dx: (p) => hung(swingIn(p)), turn: swingIn },
  // Their words come in steps (`typing`).
  typewriter: {},
  words: {},
  word: {},
  lit: {},
};
const OUT: Record<TextOut, Moves> = {
  fade: { alpha: (q) => 1 - q },
  shrink: { alpha: (q) => small(1 - q), scale: (q) => 1 - q * q },
  "slide-up": { alpha: (q) => seen(1 - q), dy: (q) => -0.1 * q ** 3 },
  "slide-down": { alpha: (q) => seen(1 - q), dy: (q) => 0.1 * q ** 3 },
  "slide-left": { alpha: (q) => seen(1 - q), dx: (q) => -0.1 * q ** 3 },
  "slide-right": { alpha: (q) => seen(1 - q), dx: (q) => 0.1 * q ** 3 },
  grow: { alpha: (q) => seen(1 - q), scale: (q) => 1 + 0.8 * q ** 3 },
  "spin-out": { alpha: (q) => small(1 - q), scale: (q) => 1 - 0.7 * q ** 3, turn: (q) => 360 * q ** 3 },
  // A small hop, then down.
  "drop-out": { alpha: (q) => small(1 - q), dy: (q) => q * (0.9 * q - 0.2) },
};
const LOOP: Record<TextLoop, Moves> = {
  bounce: { dy: (p) => -0.04 * Math.sin(Math.PI * p) },
  pulse: { scale: (p) => 1 + 0.08 * Math.sin(2 * Math.PI * p) },
  shake: { dx: (p) => 0.008 * Math.sin(6 * Math.PI * p), dy: (p) => 0.005 * Math.sin(4 * Math.PI * p) },
  // Rocks twice, then rests.
  wiggle: { turn: (p) => (p < 2 / 3 ? 6 * Math.sin(6 * Math.PI * p) : 0) },
  swing: { dx: (p) => hung(swing(p)), turn: swing },
  float: { dx: (p) => 0.006 * Math.sin(4 * Math.PI * p), dy: (p) => -0.015 * Math.sin(2 * Math.PI * p) },
  spin: { turn: (p) => 360 * p },
  blink: { alpha: (p) => (p < 0.55 || p === 1 ? 1 : 0) },
  // Two beats, the second weaker, then rests.
  heartbeat: { scale: (p) => 1 + (p < 1 / 6 ? 0.18 : p < 1 / 3 ? 0.1 : 0) * Math.abs(Math.sin(6 * Math.PI * p)) },
};

/** `f` of 0–1 as points over `from`..`from + length`. */
export const curve = (from: number, length: number, f: (p: number) => number, samples = SAMPLES): Points =>
  Array.from({ length: samples + 1 }, (_, i): [number, number] => [round4(from + (length * i) / samples), round4(f(i / samples))]);

/** In's points then out's, each time later than the one before (project.rs checks that). */
export function join(...parts: (Points | undefined)[]): Points | undefined {
  const points: Points = [];
  for (const p of parts.flatMap((p) => p ?? [])) if (!points.length || p[0] > points[points.length - 1][0]) points.push(p);
  return points.length ? points : undefined;
}

/** Seconds the in and the out animations take (0 without): they share the clip when they'd overlap. */
export function animSpans(clip: Clip): { in: number; out: number } {
  const { in: enter, out: leave } = clip.anim ?? {};
  const fit = Math.min(1, clipLength(clip) / ((enter?.length ?? 0) + (leave?.length ?? 0) || 1));
  return { in: enter ? Math.max(0.05, enter.length * fit) : 0, out: leave ? Math.max(0.05, leave.length * fit) : 0 };
}

/** A text clip's animation; `shown` is its text as drawn (model.ts `textLines`). Undefined when it has none. */
export function textMotion(clip: Clip, shown: string): TextMotion | undefined {
  const { in: enter, out: leave, loop } = (clip.anim ?? {}) as TextAnim;
  if (!enter && !leave && !loop) return undefined;
  const length = clipLength(clip);
  const { in: a, out: b } = animSpans(clip);
  const from = length - b;
  const drawn = (moves: Moves | undefined, key: keyof Moves, start: number, seconds: number) => moves?.[key] && curve(start, seconds, moves[key]);
  const both = (key: keyof Moves) => join(enter && drawn(IN[enter.kind], key, 0, a), leave && drawn(OUT[leave.kind], key, from, b));
  const motion: TextMotion = { alpha: both("alpha"), scale: both("scale"), dx: both("dx"), dy: both("dy"), turn: both("turn") };
  if (loop) {
    const period = clamp(loop.period, 0.1, 10);
    const cycle = (key: keyof Moves) => drawn(LOOP[loop.kind], key, 0, period);
    motion.loop = { period, alpha: cycle("alpha"), scale: cycle("scale"), dx: cycle("dx"), dy: cycle("dy"), turn: cycle("turn") };
  }
  if (enter?.kind === "typewriter") {
    const letters = [...LETTERS.segment(shown)].map((s) => s.segment);
    const steps = Math.min(MAX_STEPS, letters.length);
    const breaks = (text: string) => text.split("\n").length - 1;
    motion.typing = Array.from({ length: steps }, (_, k) => {
      const typed = letters.slice(0, Math.round((k * letters.length) / steps)).join("");
      // Lines still to come stay as empty lines, so the typed ones already sit where the whole text will.
      const text = typed + "\n".repeat(breaks(shown) - breaks(typed));
      return { text: text.endsWith("\n") ? `${text} ` : text, until: round4(((k + 1) * a) / steps) };
    });
  }
  if (enter?.kind === "words" || enter?.kind === "word") motion.typing = saidWords(shown, enter.kind, clip.wordTimes, length);
  if (enter?.kind === "lit") motion.lit = { ...clip.lit, words: litWords(shown, clip.wordTimes, length) };
  return motion;
}

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** Written without spaces between words (Khmer, Chinese, Japanese): their words are looked up instead. */
const UNSPACED = /[\u1780-\u17FF\u3040-\u30FF\u3400-\u9FFF]/;

/**
 * When each word shown (split at spaces) starts, seconds from the clip's start: `times`, or by where each sits in the line,
 * as the Transcript marks them (`wordsOf`), when they don't fit the words (a speaker's name in front, an edited line).
 */
function wordStarts(shown: string, times: number[] | undefined, length: number): number[] {
  const spoken = [...shown.matchAll(/\S+/g)];
  let last = 0;
  return spoken.map((w, k) => (last = clamp(times?.length === spoken.length ? times[k] : (length * w.index) / shown.length, last, length)));
}

/** The words shown and when each is lit: from when it starts until the next one does. */
function litWords(shown: string, times: number[] | undefined, length: number): LitWord[] {
  const spoken = [...shown.matchAll(/\S+/g)];
  const starts = wordStarts(shown, times, length);
  return spoken.flatMap(([word], k) => {
    const [from, until] = [starts[k], starts[k + 1] ?? length];
    // Signs stay with the word before them; a word found this way takes its share of the time by its letters.
    const cuts = UNSPACED.test(word) ? [...WORDS.segment(word)].filter((s, i) => i === 0 || s.isWordLike).map((s) => s.index) : [0];
    const at = (i: number) => round4(from + ((until - from) * i) / word.length);
    return cuts
      .map((cut, i) => ({ start: spoken[k].index + cut, end: spoken[k].index + (cuts[i + 1] ?? word.length), from: at(cut), until: at(cuts[i + 1] ?? word.length) }))
      .filter((w) => w.until > w.from);
  });
}

/**
 * Captions as they're said: before each word starts, the words so far ("words") or the one before ("word"); after the
 * last starts, the whole line, or that last word alone till the end. `times`: as `wordStarts` takes them.
 */
function saidWords(shown: string, kind: "words" | "word", times: number[] | undefined, length: number): TextMotion["typing"] {
  // Words at the even places, the spaces and line breaks between them at the odd ones.
  const parts = shown.split(/(\s+)/);
  const at = parts.flatMap((p, i) => (i % 2 === 0 && p ? [i] : []));
  if (at.length < 2) return undefined;
  const starts = wordStarts(shown, times, length);
  const breaks = (text: string) => text.split("\n").length - 1;
  const steps = at.map((_, k) => {
    const said = k === 0 ? "" : kind === "word" ? parts[at[k - 1]] : parts.slice(0, at[k - 1] + 1).join("");
    // The words so far sit where they will in the whole line (later lines kept as empty ones), as the typewriter's.
    const text = kind === "word" ? said : said + "\n".repeat(breaks(shown) - breaks(said));
    return { text: text.endsWith("\n") ? `${text} ` : text, until: round4(starts[k]) };
  });
  // The export lets the whole text show 0.01 s past the clip at most: past its end, so it never does.
  // Rounded down: up could pass that 0.01 s, and the export would refuse the text.
  if (kind === "word") steps.push({ text: parts[at[at.length - 1]], until: Math.floor((length + 0.01) * 10_000) / 10_000 });
  // Each step ends after the one before (project.rs checks): of two words starting together, the later step never shows.
  return steps.filter((step, k) => k === 0 || step.until > steps[k - 1].until);
}

/** `points`' value at `u` seconds, as project.rs `lerp` draws it; `rest` without points. */
export function pointsAt(points: Points | undefined, u: number, rest: number): number {
  if (!points?.length) return rest;
  const next = points.findIndex(([t]) => u < t);
  if (next === 0) return points[0][1];
  if (next < 0) return points[points.length - 1][1];
  const [[t0, v0], [t1, v1]] = [points[next - 1], points[next]];
  return v0 + ((v1 - v0) * (u - t0)) / (t1 - t0);
}

/** How a clip looks `u` seconds after its start: opacity, size ×, moves (shares of the frame), turn (degrees) and, for a
 * text, its words and the one lit up (its letters and size ×). */
export function motionAt(motion: TextMotion | undefined, u: number, shown: string) {
  const loop = motion?.loop;
  const cycle = loop ? ((u % loop.period) + loop.period) % loop.period : 0;
  const lit = motion?.lit?.words.find((w) => u >= w.from && u < w.until);
  return {
    alpha: pointsAt(motion?.alpha, u, 1) * pointsAt(loop?.alpha, cycle, 1),
    scale: pointsAt(motion?.scale, u, 1) * pointsAt(loop?.scale, cycle, 1),
    dx: pointsAt(motion?.dx, u, 0) + pointsAt(loop?.dx, cycle, 0),
    dy: pointsAt(motion?.dy, u, 0) + pointsAt(loop?.dy, cycle, 0),
    turn: pointsAt(motion?.turn, u, 0) + pointsAt(loop?.turn, cycle, 0),
    text: motion?.typing?.find((s) => u < s.until)?.text ?? shown,
    lit: lit && { ...lit, scale: motion?.lit?.pop ? pointsAt(LIT_POP, u - lit.from, 1) : 1 },
  };
}
