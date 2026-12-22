import { expect, test } from "bun:test";
import { PICTURE_IN, PICTURE_LOOP, PICTURE_OUT, clipMotion } from "../src/project/clipMotion";
import { motionAt, type Points } from "../src/project/textMotion";
import type { Clip, PictureAnim } from "../src/project/model";

const clip = (anim: PictureAnim | undefined, length = 4) => ({ id: "v", in: 0, out: length, speed: 1, anim }) as unknown as Clip;
const look = (c: Clip, u: number) => {
  const { alpha, scale, dx, dy, turn } = motionAt(clipMotion(c), u, "");
  // A whole turn on looks the same.
  return [alpha, scale, dx, dy, Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
};
const REST = [1, 1, 0, 0, 0, 1];
const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 3));

test("a clip without an animation has no motion", () => {
  expect(clipMotion(clip(undefined))).toBeUndefined();
});

test("each one comes in to rest, goes out from it, and loops without a jump", () => {
  for (const { kind, length } of PICTURE_IN) {
    const c = clip({ in: { kind, length } });
    near(look(c, length), REST);
    near(look(c, 3.9), REST);
    expect(look(c, 0)).not.toEqual(REST);
  }
  for (const { kind, length } of PICTURE_OUT) {
    const c = clip({ out: { kind, length } });
    near(look(c, 0), REST);
    near(look(c, 4 - length), REST);
    // Gone at its end: see-through, or outside the frame.
    const [alpha, , dx, dy] = look(c, 4);
    expect(alpha === 0 || Math.abs(dx) >= 1 || Math.abs(dy) >= 1).toBe(true);
  }
  for (const { kind, period } of PICTURE_LOOP) {
    const c = clip({ loop: { kind, period } });
    near(look(c, period - 0.00001), look(c, period));
  }
});

test("the export takes every one, on clips of any length (project.rs `Motion::valid`)", () => {
  const range = { alpha: [0, 1], scale: [0, 3], dx: [-2, 2], dy: [-2, 2], turn: [-1080, 1080] } as const;
  for (const length of [0.2, 1, 600])
    for (const enter of PICTURE_IN)
      for (const leave of PICTURE_OUT)
        for (const loop of PICTURE_LOOP) {
          const m = clipMotion(clip({ in: enter, out: leave, loop }, length))!;
          for (const [part, span] of [[m, length], [m.loop!, m.loop!.period]] as const)
            for (const key of Object.keys(range) as (keyof typeof range)[]) {
              const points: Points = part[key] ?? [];
              expect(points.length).toBeLessThanOrEqual(64);
              expect(points.every(([t, v], i) => t >= 0 && t <= span + 0.01 && (i === 0 || t - points[i - 1][0] > 0.00005) && v >= range[key][0] && v <= range[key][1])).toBe(true);
            }
        }
});
