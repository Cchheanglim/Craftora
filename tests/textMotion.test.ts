import { expect, test } from "bun:test";
import type { Clip, TextAnim } from "../src/project/model";
import { TEXT_IN, TEXT_LOOP, TEXT_OUT, motionAt, pointsAt, textMotion } from "../src/project/textMotion";

const text = (anim: TextAnim | undefined, length = 4): Clip =>
  ({ id: "t", trackId: "x", start: 10, in: 0, out: length, speed: 1, volume: 1, mirror: false, reverse: false, fadeIn: 0, fadeOut: 0, crop: { left: 0, top: 0, right: 0, bottom: 0 }, size: 0.1, x: 0.5, y: 0.5, text: "Hi", anim }) as Clip;
const increasing = (points?: [number, number][]) => (points ?? []).every((p, i, all) => i === 0 || p[0] > all[i - 1][0]);

test("no animation draws the text as it is", () => {
  expect(textMotion(text(undefined), "Hi")).toBeUndefined();
  expect(motionAt(undefined, 1, "Hi")).toEqual({ alpha: 1, scale: 1, dx: 0, dy: 0, turn: 0, text: "Hi" });
});

test("points hold outside and join with straight lines", () => {
  const p: [number, number][] = [[1, 0], [2, 1]];
  expect([pointsAt(p, 0, 9), pointsAt(p, 1.5, 9), pointsAt(p, 3, 9), pointsAt(undefined, 1, 9)]).toEqual([0, 0.5, 1, 9]);
});

test("pop grows from nothing past its size and settles; shrink ends at nothing", () => {
  const m = textMotion(text({ in: { kind: "pop", length: 0.5 }, out: { kind: "shrink", length: 0.5 } }), "Hi")!;
  expect(pointsAt(m.scale, 0, 1)).toBe(0);
  expect(Math.max(...m.scale!.map(([, v]) => v))).toBeGreaterThan(1.05);
  expect(pointsAt(m.scale, 2, 1)).toBe(1);
  expect(pointsAt(m.scale, 4, 1)).toBe(0);
  expect(pointsAt(m.alpha, 2, 1)).toBe(1);
  expect(increasing(m.scale) && increasing(m.alpha)).toBe(true);
});

test("in and out share a short clip without overlapping", () => {
  const m = textMotion(text({ in: { kind: "fade", length: 2 }, out: { kind: "fade", length: 2 } }, 1), "Hi")!;
  expect(increasing(m.alpha)).toBe(true);
  expect(m.alpha!.at(-1)![0]).toBeLessThanOrEqual(1);
  expect(pointsAt(m.alpha, 0.5, 1)).toBeCloseTo(1);
});

test("slide up starts lower and lands; the loop repeats", () => {
  const m = textMotion(text({ in: { kind: "slide-up", length: 0.5 }, loop: { kind: "pulse", period: 1 } }), "Hi")!;
  expect(pointsAt(m.dy, 0, 0)).toBeCloseTo(0.1);
  expect(pointsAt(m.dy, 0.5, 0)).toBe(0);
  expect(motionAt(m, 1.25, "Hi").scale).toBeCloseTo(motionAt(m, 3.25, "Hi").scale);
  expect(motionAt(m, 1.25, "Hi").scale).toBeGreaterThan(1.05);
});

test("typewriter types the drawn lines in place, then shows the whole text", () => {
  const shown = "Hello there\nWorld";
  const m = textMotion(text({ in: { kind: "typewriter", length: 1 } }), shown)!;
  expect(m.typing!.length).toBe(17);
  // Lines still to come keep their place, so nothing jumps when they start.
  for (const { text: typed } of m.typing!) expect(typed.split("\n").length).toBe(2);
  expect(motionAt(m, 0.5, shown).text).toMatch(/^Hello th/);
  expect(motionAt(m, 1, shown).text).toBe(shown);
  // A long text takes a few letters a step.
  expect(textMotion(text({ in: { kind: "typewriter", length: 1 } }), "x".repeat(500))!.typing!.length).toBe(40);
});

test("captions as they're said: the words so far, or one at a time, from each word's start", () => {
  const line = "We flew\nthe kite";
  const said = { ...text({ in: { kind: "words", length: 4 } }), text: line, wordTimes: [0.2, 1, 1, 3] };
  const words = textMotion(said, line)!;
  // Two words starting together are one step; the steps keep line breaks so the words stay put.
  expect(words.typing).toEqual([
    { text: "\n ", until: 0.2 },
    { text: "We\n ", until: 1 },
    { text: "We flew\nthe", until: 3 },
  ]);
  expect([0.1, 0.5, 2, 3.5].map((u) => motionAt(words, u, line).text)).toEqual(["\n ", "We\n ", "We flew\nthe", line]);
  const one = textMotion({ ...said, anim: { in: { kind: "word", length: 4 } } }, line)!;
  expect([0.5, 2, 3.5].map((u) => motionAt(one, u, line).text)).toEqual(["We", "the", "kite"]);
  // Every step ends after the one before, at most 0.01 s past the clip (project.rs `valid`).
  expect(one.typing!.every((s, i, all) => s.until <= 4.01 && (i === 0 || s.until > all[i - 1].until))).toBe(true);
  // Times that don't fit the words (a name in front): by where each word sits in the line.
  const even = textMotion({ ...said, wordTimes: [0, 1] }, line)!;
  expect(even.typing!.map((s) => s.until)).toEqual([0, 0.75, 2, 3]);
});

test("a caption that lights up: the whole line stays, one word lit from its start until the next one's", () => {
  const line = "We flew\nthe kite";
  const said = { ...text({ in: { kind: "lit", length: 4 } }), text: line, wordTimes: [0.2, 1, 1, 3] };
  const lit = (clip: Clip, u: number, shown = clip.text!) => {
    const { text: whole, lit: word } = motionAt(textMotion(clip, shown), u, shown);
    expect(whole).toBe(shown);
    return word && shown.slice(word.start, word.end);
  };
  // Nothing before the first word; of two starting together, the later one; the last until the end.
  expect([0.1, 0.5, 2, 3.5].map((u) => lit(said, u))).toEqual([undefined, "We", "the", "kite"]);
  // Without times of its own, by where each word sits: a long word stays lit for longer.
  const words = textMotion({ ...said, text: "a wonderful day", wordTimes: undefined }, "a wonderful day")!.lit!.words;
  expect(words.map((w) => w.from)).toEqual([0, 0.5333, 3.2]);
  expect(words.every((w, i) => w.until === (words[i + 1]?.from ?? 4))).toBe(true);
  // It grows and settles only when asked to.
  expect(motionAt(textMotion(said, line), 0.28, line).lit!.scale).toBe(1);
  const popped = textMotion({ ...said, lit: { pop: true } }, line);
  expect([0.2, 0.28, 0.9].map((u) => motionAt(popped, u, line).lit!.scale)).toEqual([1, 1.1, 1.05]);
});

test("Khmer, written without spaces, lights up word by word and in order", () => {
  const line = "ខ្ញុំស្រឡាញ់អ្នក ណាស់";
  const { words } = textMotion({ ...text({ in: { kind: "lit", length: 4 } }), text: line, wordTimes: [0, 3] }, line)!.lit!;
  expect(words.length).toBeGreaterThan(2);
  expect(words.map((w) => line.slice(w.start, w.end)).join("")).toBe(line.replace(" ", ""));
  expect(words.every((w, i) => w.until > w.from && w.until === (words[i + 1]?.from ?? 4))).toBe(true);
  expect(words[words.length - 1].from).toBeGreaterThanOrEqual(3);
});

/** project.rs `Motion::valid`: what the export takes over `span` seconds. */
const LIMITS = { alpha: [0, 1], scale: [0, 3], dx: [-2, 2], dy: [-2, 2], turn: [-1080, 1080] } as const;
const KEYS = Object.keys(LIMITS) as (keyof typeof LIMITS)[];
type Moves = { [K in keyof typeof LIMITS]?: [number, number][] };
const exportable = (moves: Moves, span: number) =>
  KEYS.every((k) => {
    const p = moves[k] ?? [];
    return p.length <= 64 && p.every(([t, v], i) => t >= 0 && t <= span + 0.01 && v >= LIMITS[k][0] && v <= LIMITS[k][1] && (i === 0 || t - p[i - 1][0] > 0.00005));
  });
/** Its first (0) or last (-1) points leave the text as set (a full turn is no turn). */
const rests = (moves: Moves, end: 0 | -1) => KEYS.every((k) => Math.abs((moves[k]?.at(end)![1] ?? 0) % 360 - (moves[k] && (k === "alpha" || k === "scale") ? 1 : 0)) < 0.0001);

test("every in ends at rest, every out starts there, and the export takes any two together", () => {
  for (const length of [0.2, 4, 600]) {
    for (const enter of TEXT_IN) {
      const m = textMotion(text({ in: enter }, length), "Hi")!;
      expect([enter.kind, length, rests(m, -1)]).toEqual([enter.kind, length, true]);
      // Unseen at its first moment.
      if (enter.kind !== "typewriter") expect(motionAt(m, 0, "Hi").alpha).toBe(0);
      for (const leave of TEXT_OUT) expect([enter.kind, leave.kind, length, exportable(textMotion(text({ in: enter, out: leave }, length), "Hi")!, length)]).toEqual([enter.kind, leave.kind, length, true]);
    }
    for (const leave of TEXT_OUT) {
      const m = textMotion(text({ out: leave }, length), "Hi")!;
      expect([leave.kind, length, rests(m, 0), motionAt(m, length, "Hi").alpha]).toEqual([leave.kind, length, true, 0]);
    }
  }
});

test("every loop starts and ends at rest, so its cycles join up, and the export takes it", () => {
  for (const { kind, period } of TEXT_LOOP)
    for (const seconds of [0.1, period, 10]) {
      const loop = textMotion(text({ loop: { kind, period: seconds } }), "Hi")!.loop!;
      expect([kind, seconds, exportable(loop, seconds), rests(loop, 0), rests(loop, -1)]).toEqual([kind, seconds, true, true, true]);
      expect(KEYS.some((k) => new Set(loop[k]?.map(([, v]) => v)).size > 1)).toBe(true);
    }
});

test("a long in and a short out on a clip cut short still give points in order", () => {
  const m = textMotion(text({ in: { kind: "slide-up", length: 3 }, out: { kind: "slide-up", length: 0.1 } }, 0.2), "Hi")!;
  expect(exportable(m, 0.2)).toBe(true);
});
