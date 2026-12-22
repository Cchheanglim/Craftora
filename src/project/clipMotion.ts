/**
 * How a video or picture comes in, goes out and moves while shown (Video → Animation), as the numbers textMotion.ts
 * explains: the preview and the export draw the same ones. A slide crosses the whole frame, from just outside it.
 */
import { clipLength, type Clip, type PictureAnim, type PictureIn, type PictureLoop, type PictureOut } from "./model";
import { animSpans, curve, join, type Points, type TextMotion } from "./textMotion";

/** The tab's choices, with the length (seconds) or loop time a new pick starts with. */
export const PICTURE_IN: { kind: PictureIn; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "zoom-in", label: "Zoom in", length: 0.6 },
  { kind: "zoom-out", label: "Zoom out", length: 0.6 },
  { kind: "pop", label: "Pop", length: 0.5 },
  { kind: "slide-up", label: "Slide up", length: 0.6 },
  { kind: "slide-down", label: "Slide down", length: 0.6 },
  { kind: "slide-left", label: "Slide left", length: 0.6 },
  { kind: "slide-right", label: "Slide right", length: 0.6 },
  { kind: "spin", label: "Spin", length: 0.7 },
  { kind: "swing", label: "Swing", length: 1 },
  { kind: "bounce", label: "Bounce", length: 1 },
];
export const PICTURE_OUT: { kind: PictureOut; label: string; length: number }[] = [
  { kind: "fade", label: "Fade", length: 0.5 },
  { kind: "zoom-in", label: "Zoom in", length: 0.6 },
  { kind: "zoom-out", label: "Zoom out", length: 0.6 },
  { kind: "slide-up", label: "Slide up", length: 0.6 },
  { kind: "slide-down", label: "Slide down", length: 0.6 },
  { kind: "slide-left", label: "Slide left", length: 0.6 },
  { kind: "slide-right", label: "Slide right", length: 0.6 },
  { kind: "spin", label: "Spin", length: 0.7 },
  { kind: "drop", label: "Fall", length: 0.7 },
];
export const PICTURE_LOOP: { kind: PictureLoop; label: string; period: number }[] = [
  { kind: "pulse", label: "Pulse", period: 1.2 },
  { kind: "bounce", label: "Bounce", period: 1 },
  { kind: "float", label: "Float", period: 3 },
  { kind: "swing", label: "Swing", period: 2 },
  { kind: "shake", label: "Shake", period: 0.4 },
  { kind: "spin", label: "Spin", period: 3 },
  { kind: "blink", label: "Blink", period: 1 },
];

type Move = Pick<TextMotion, "alpha" | "scale" | "dx" | "dy" | "turn">;
type Curve = (f: (p: number) => number, samples?: number) => Points;

const easeOut = (p: number) => 1 - (1 - p) ** 3;
const easeIn = (p: number) => p ** 3;
const quick = (p: number) => Math.min(1, p * 2.5);
const wave = (p: number, times = 1) => Math.sin(2 * Math.PI * times * p);
/** Falls to 1 and bounces there three times, lower each time. */
function bounced(p: number): number {
  const at = (from: number, floor: number) => 7.5625 * (p - from) ** 2 + floor;
  return p < 1 / 2.75 ? at(0, 0) : p < 2 / 2.75 ? at(1.5 / 2.75, 0.75) : p < 2.5 / 2.75 ? at(2.25 / 2.75, 0.9375) : at(2.625 / 2.75, 0.984375);
}

// Every one ends where the clip is set: opacity and size 1, no move, no turn.
const COMING: Record<PictureIn, (c: Curve) => Move> = {
  fade: (c) => ({ alpha: c((p) => p) }),
  "zoom-in": (c) => ({ alpha: c(quick), scale: c((p) => 0.5 + 0.5 * easeOut(p)) }),
  "zoom-out": (c) => ({ alpha: c(quick), scale: c((p) => 1.5 - 0.5 * easeOut(p)) }),
  // Grows past its size a little and settles back.
  pop: (c) => ({ alpha: c(quick), scale: c((p) => Math.max(0.01, 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2), 18) }),
  "slide-up": (c) => ({ dy: c((p) => 1 - easeOut(p), 18) }),
  "slide-down": (c) => ({ dy: c((p) => easeOut(p) - 1, 18) }),
  "slide-left": (c) => ({ dx: c((p) => 1 - easeOut(p), 18) }),
  "slide-right": (c) => ({ dx: c((p) => easeOut(p) - 1, 18) }),
  spin: (c) => ({ alpha: c(quick), scale: c((p) => 0.3 + 0.7 * easeOut(p)), turn: c((p) => -180 * (1 - easeOut(p)), 18) }),
  swing: (c) => ({ alpha: c((p) => Math.min(1, p * 5)), turn: c((p) => 16 * (1 - p) ** 2 * Math.cos(2 * Math.PI * 1.75 * p), 28) }),
  bounce: (c) => ({ dy: c((p) => bounced(p) - 1, 32) }),
};

// Every one starts where the clip is set.
const GOING: Record<PictureOut, (c: Curve) => Move> = {
  fade: (c) => ({ alpha: c((q) => 1 - q) }),
  "zoom-in": (c) => ({ alpha: c((q) => quick(1 - q)), scale: c((q) => 1 + 0.5 * easeIn(q)) }),
  "zoom-out": (c) => ({ alpha: c((q) => quick(1 - q)), scale: c((q) => 1 - 0.5 * easeIn(q)) }),
  "slide-up": (c) => ({ dy: c((q) => -easeIn(q), 18) }),
  "slide-down": (c) => ({ dy: c(easeIn, 18) }),
  "slide-left": (c) => ({ dx: c((q) => -easeIn(q), 18) }),
  "slide-right": (c) => ({ dx: c(easeIn, 18) }),
  spin: (c) => ({ alpha: c((q) => quick(1 - q)), scale: c((q) => 1 - 0.7 * easeIn(q)), turn: c((q) => 180 * easeIn(q), 18) }),
  // Tips over and drops out of the frame.
  drop: (c) => ({ dy: c((q) => 1.3 * easeIn(q), 18), turn: c((q) => 24 * q * q) }),
};

// Every one ends as it starts, or a whole turn on.
const LOOPING: Record<PictureLoop, (c: Curve) => Move> = {
  pulse: (c) => ({ scale: c((p) => 1 + 0.04 * (1 - Math.cos(2 * Math.PI * p)), 16) }),
  bounce: (c) => ({ dy: c((p) => -0.06 * Math.sin(Math.PI * p), 16) }),
  float: (c) => ({ dy: c((p) => 0.02 * wave(p), 24) }),
  swing: (c) => ({ turn: c((p) => 4 * wave(p), 24) }),
  // A little bigger, so the frame's edges stay covered while a full-size video shakes.
  shake: (c) => ({ scale: [[0, 1.05]], dx: c((p) => 0.012 * wave(p, 2), 20), dy: c((p) => 0.01 * wave(p, 3), 24) }),
  spin: (c) => ({ turn: c((p) => 360 * p, 1) }),
  blink: (c) => ({ alpha: c((p) => 0.6 + 0.4 * Math.cos(2 * Math.PI * p), 16) }),
};

/** A video's or picture's animation; undefined without one. */
export function clipMotion(clip: Clip): TextMotion | undefined {
  const { in: enter, out: leave, loop } = (clip.anim ?? {}) as PictureAnim;
  const spans = animSpans(clip);
  const over = (from: number, length: number): Curve => (f, samples) => curve(from, length, f, samples);
  const a = enter && COMING[enter.kind]?.(over(0, spans.in));
  const b = leave && GOING[leave.kind]?.(over(clipLength(clip) - spans.out, spans.out));
  const period = Math.min(10, Math.max(0.1, loop?.period ?? 1));
  const c = loop && LOOPING[loop.kind]?.(over(0, period));
  if (!a && !b && !c) return undefined;
  return {
    alpha: join(a?.alpha, b?.alpha),
    scale: join(a?.scale, b?.scale),
    dx: join(a?.dx, b?.dx),
    dy: join(a?.dy, b?.dy),
    turn: join(a?.turn, b?.turn),
    ...(c && { loop: { period, ...c } }),
  };
}
