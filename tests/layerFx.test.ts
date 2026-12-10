import { expect, test } from "bun:test";
import { cleanFx, fxFilter, lightPieces, newLayerFx } from "../src/project/layerFx";

test("a stack is kept clean: known kinds, numbers in range, ids once, none when empty", () => {
  expect(cleanFx([])).toBeUndefined();
  expect(cleanFx("nope")).toBeUndefined();
  const kept = cleanFx([
    { id: "a", kind: "grain", amount: 3, size: -1 },
    { id: "a", kind: "paper", amount: 0.5, size: 0.5 },
    { id: "b", kind: "sparkles", amount: 0.5, size: 0.5 },
    { id: "c", kind: "flare", amount: 0.5, size: 0.5, x: 9, off: true },
  ]);
  expect(kept).toEqual([
    { id: "a", kind: "grain", amount: 1, size: 0 },
    { id: "c", kind: "flare", amount: 0.5, size: 0.5, x: 2, y: 0.5, off: true },
  ]);
});

test("the stack's filter: in order, sized to the drawing, only what's on, on the layer's own pixels", () => {
  const light = () => "data:image/jpeg;base64,AAAA";
  expect(fxFilter(undefined, 100, 100, light)).toBeUndefined();
  expect(fxFilter([{ ...newLayerFx("grain", "g"), off: true }], 100, 100, light)).toBeUndefined();
  const stack = [newLayerFx("grain", "g"), newLayerFx("rays", "r")];
  const screen = fxFilter(stack, 800, 500, light)!;
  const file = fxFilter(stack, 1600, 1000, light)!;
  // Each size has its own filter; grain keeps its cycles across the layer (twice the pixels, half the frequency).
  expect(screen.id).not.toBe(file.id);
  const freq = (m: string) => Number(m.match(/baseFrequency="([\d.]+)"/)![1]);
  expect(freq(screen.markup) / freq(file.markup)).toBeCloseTo(2, 3);
  // Grain first, then the rays' picture over the whole layer with Screen, then cut to the layer.
  expect(screen.markup.indexOf("feTurbulence")).toBeLessThan(screen.markup.indexOf("feImage"));
  // The rays' picture centred on the light, reaching 0.5 + Size of the diagonal each way (Size 0.6: 1.1).
  const reach = 1.1 * Math.hypot(1600, 1000);
  expect(file.markup).toContain(`x="${Math.round((0.2 * 1600 - reach) * 1000) / 1000}"`);
  expect(file.markup).toContain(`width="${Math.round(2 * reach * 1000) / 1000}"`);
  expect(file.markup).toContain('mode="screen"');
  expect(file.markup).toMatch(/<feComposite in="f1" in2="SourceGraphic" operator="in"\/><\/filter>$/);
});

test("a flare's pieces: its light where it is, the ghosts on the line through the middle", () => {
  const flare = { ...newLayerFx("flare", "f"), x: 0.25, y: 0.25, size: 0.5 };
  const pieces = lightPieces(flare, 2);
  const centre = (p: (typeof pieces)[number]) => [p.x + p.w / 2, p.y + p.h / 2];
  const [glow, streak] = pieces;
  expect(centre(glow)).toEqual([0.25, 0.25]);
  expect(centre(streak)[0]).toBeCloseTo(0.25, 9);
  expect(streak.w * 2).toBeGreaterThan(streak.h * 10);
  // A ghost at half way (t = 0.5 would be the middle); the one at 0.6 is just past it, on the far side.
  const ghost = centre(pieces[3]);
  expect(ghost[0]).toBeCloseTo(0.25 + (0.5 - 0.25) * 1.2, 9);
  expect(ghost[1]).toBeCloseTo(0.25 + (0.5 - 0.25) * 1.2, 9);
});
