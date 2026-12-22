import { expect, test } from "bun:test";
import type { Clip, TextAnim } from "../src/project/model";
import { motionAt, pointsAt, textMotion } from "../src/project/textMotion";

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
  // Times that don't fit the words (a name in front): spread evenly.
  const even = textMotion({ ...said, wordTimes: [0, 1] }, line)!;
  expect(even.typing!.map((s) => s.until)).toEqual([0, 1, 2, 3]);
});
