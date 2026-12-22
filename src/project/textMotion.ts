/**
 * Animations as numbers (a text's here, a video's or picture's in clipMotion.ts): the preview (Preview.tsx) and the export (project.rs `Motion`) draw the same points, joined
 * by straight lines, so both show the same thing at every moment.
 */
import { clipLength, type Clip, type TextIn, type TextLoop, type TextOut } from "./model";

/** The Text tab's choices, with the length (seconds) or loop time a new pick starts with. */
export const TEXT_IN: { kind: TextIn; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "pop", label: "Pop", length: 0.5 },
  { kind: "slide-up", label: "Slide up", length: 0.5 },
  { kind: "typewriter", label: "Typewriter", length: 1.5 },
];
export const TEXT_OUT: { kind: TextOut; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "shrink", label: "Shrink", length: 0.5 },
];
export const TEXT_LOOP: { kind: TextLoop; label: string; period: number }[] = [
  { kind: "bounce", label: "Bounce", period: 1 },
  { kind: "pulse", label: "Pulse", period: 1 },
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
}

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

/** `f` of 0–1 as points over `from`..`from + length`. */
export const curve = (from: number, length: number, f: (p: number) => number): Points =>
  Array.from({ length: SAMPLES + 1 }, (_, i): [number, number] => [round4(from + (length * i) / SAMPLES), round4(f(i / SAMPLES))]);

/** In's points then out's, each time later than the one before (project.rs checks that). */
export function join(...parts: (Points | undefined)[]): Points | undefined {
  const points = parts.flatMap((p) => p ?? []).filter((p, i, all) => i === 0 || p[0] > all[i - 1][0]);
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
  const { in: enter, out: leave, loop } = clip.anim ?? {};
  if (!enter && !leave && !loop) return undefined;
  const length = clipLength(clip);
  const { in: a, out: b } = animSpans(clip);
  const from = length - b;
  const inAlpha = enter && { fade: curve(0, a, (p) => p), pop: curve(0, a, (p) => clamp(p / 0.4, 0, 1)), "slide-up": curve(0, a, (p) => clamp(p * 2, 0, 1)), typewriter: undefined, words: undefined, word: undefined }[enter.kind];
  // The export can't shrink the outline with the letters: they fade while small.
  const outAlpha = leave && (leave.kind === "fade" ? curve(from, b, (q) => 1 - q) : curve(from, b, (q) => clamp((1 - q) / 0.4, 0, 1)));
  const motion: TextMotion = {
    alpha: join(inAlpha, outAlpha),
    scale: join(enter?.kind === "pop" ? curve(0, a, overshoot) : undefined, leave?.kind === "shrink" ? curve(from, b, (q) => 1 - q * q) : undefined),
    dy: enter?.kind === "slide-up" ? curve(0, a, (p) => 0.1 * (1 - easeOut(p))) : undefined,
  };
  if (loop) {
    const period = clamp(loop.period, 0.1, 10);
    motion.loop =
      loop.kind === "pulse" ? { period, scale: curve(0, period, (p) => 1 + 0.08 * Math.sin(2 * Math.PI * p)) } : { period, dy: curve(0, period, (p) => -0.04 * Math.sin(Math.PI * p)) };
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
  return motion;
}

/**
 * Captions as they're said: before each word starts, the words so far ("words") or the one before ("word"); after the
 * last starts, the whole line, or that last word alone till the end. `times`: when each word starts (seconds from the
 * clip's start), evenly spread when they don't fit the words shown (a speaker's name in front, an edited line).
 */
function saidWords(shown: string, kind: "words" | "word", times: number[] | undefined, length: number): TextMotion["typing"] {
  // Words at the even places, the spaces and line breaks between them at the odd ones.
  const parts = shown.split(/(\s+)/);
  const at = parts.flatMap((p, i) => (i % 2 === 0 && p ? [i] : []));
  if (at.length < 2) return undefined;
  const starts = times?.length === at.length ? times : at.map((_, k) => (k * length) / at.length);
  const breaks = (text: string) => text.split("\n").length - 1;
  const steps = at.map((_, k) => {
    const said = k === 0 ? "" : kind === "word" ? parts[at[k - 1]] : parts.slice(0, at[k - 1] + 1).join("");
    // The words so far sit where they will in the whole line (later lines kept as empty ones), as the typewriter's.
    const text = kind === "word" ? said : said + "\n".repeat(breaks(shown) - breaks(said));
    return { text: text.endsWith("\n") ? `${text} ` : text, until: round4(clamp(starts[k], 0, length)) };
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

/** How a clip looks `u` seconds after its start: opacity, size ×, moves (shares of the frame), turn (degrees) and, for a text, its words. */
export function motionAt(motion: TextMotion | undefined, u: number, shown: string) {
  const loop = motion?.loop;
  const cycle = loop ? ((u % loop.period) + loop.period) % loop.period : 0;
  return {
    alpha: pointsAt(motion?.alpha, u, 1) * pointsAt(loop?.alpha, cycle, 1),
    scale: pointsAt(motion?.scale, u, 1) * pointsAt(loop?.scale, cycle, 1),
    dx: pointsAt(motion?.dx, u, 0) + pointsAt(loop?.dx, cycle, 0),
    dy: pointsAt(motion?.dy, u, 0) + pointsAt(loop?.dy, cycle, 0),
    turn: pointsAt(motion?.turn, u, 0) + pointsAt(loop?.turn, cycle, 0),
    text: motion?.typing?.find((s) => u < s.until)?.text ?? shown,
  };
}
