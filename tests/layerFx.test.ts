import { expect, test } from "bun:test";
import { medianCut, photoColours } from "../src/lib/artFx";
import { cleanFx, fxFilter, fxRuns, hasPoint, isArt, isDrawn, lightPieces, newLayerFx, sizeLabel } from "../src/project/layerFx";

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

test("blurs: sized to the layer, motion along its angle, tilt-shift and lens keep a sharp part", () => {
  const pieces: string[] = [];
  const light = (p: string) => (pieces.push(p), "data:image/webp;base64,AAAA");
  // Gaussian: 3% of the width at full Amount.
  const g = fxFilter([{ ...newLayerFx("blur", "b"), amount: 1 }], 1000, 500, light)!;
  expect(g.markup).toContain('stdDeviation="30"');
  // Motion: 25 copies along 12% of the width, at the angle (90 degrees: straight down).
  const m = fxFilter([{ ...newLayerFx("motion", "m"), amount: 1, angle: 90 }], 1000, 500, light)!;
  expect(m.markup.match(/<feOffset /g)).toHaveLength(25);
  expect(m.markup).toContain('dx="0" dy="-60"');
  // Tilt-shift: its band piece at the angle, centred on the dot.
  fxFilter([{ ...newLayerFx("tiltshift", "t"), angle: 15.4 }], 1000, 500, light);
  expect(pieces.at(-1)).toMatch(/^band:15:0\.0\d+$/);
  // Lens: bokeh from 19 spots, and the round focus only with an In focus size.
  const lens = fxFilter([newLayerFx("lens", "l")], 1000, 500, light)!;
  expect(lens.markup.match(/<feOffset /g)).toHaveLength(19);
  expect(pieces.at(-1)).toBe("spot");
  pieces.length = 0;
  fxFilter([{ ...newLayerFx("lens", "l"), size: 0 }], 1000, 500, light);
  expect(pieces).toEqual([]);
  // Kept clean: an angle only where it means something, and in range.
  expect(cleanFx([{ id: "m", kind: "motion", amount: 0.5, size: 0, angle: 400 }, { id: "g", kind: "blur", amount: 0.5, size: 0, angle: 30 }])).toEqual([
    { id: "m", kind: "motion", amount: 0.5, size: 0, angle: 180 },
    { id: "g", kind: "blur", amount: 0.5, size: 0 },
  ]);
});

test("radial and zoom blur are drawn between the SVG filter's runs, which leave them out", () => {
  const light = () => "data:image/webp;base64,AAAA";
  const [grain, radial, rays, zoom] = [newLayerFx("grain", "g"), newLayerFx("radial", "r"), newLayerFx("rays", "y"), newLayerFx("zoom", "z")];
  expect(fxRuns([grain, { ...rays, off: true }, radial, rays, zoom]).map((r) => r.map((f) => f.id))).toEqual([["g"], ["r"], ["y"], ["z"]]);
  expect(fxRuns([grain, rays, { ...zoom, amount: 0 }]).map((r) => r.map((f) => f.id))).toEqual([["g", "y"]]);
  expect(fxFilter([radial, zoom], 100, 100, light)).toBeUndefined();
  expect(fxFilter([grain, radial], 100, 100, light)!.markup).not.toContain("radial");
  // A dot for the middle, and Focus.
  expect(cleanFx([{ id: "r", kind: "radial", amount: 0.3, size: 0.2, x: 5, angle: 10 }])).toEqual([{ id: "r", kind: "radial", amount: 0.3, size: 0.2, x: 2, y: 0.5 }]);
});

test("the artistic effects are drawn, have no dot, and Sketch keeps its Colour", () => {
  const light = () => "data:image/webp;base64,AAAA";
  for (const kind of ["sketch", "charcoal", "pastel", "cartoon", "oil", "watercolour", "comic", "popart", "glass", "mosaic"] as const) {
    expect(isArt(kind)).toBe(true);
    expect(isDrawn(kind)).toBe(true);
    expect(hasPoint(kind)).toBe(false);
    expect(fxFilter([newLayerFx(kind, "a")], 100, 100, light)).toBeUndefined();
  }
  expect(isArt("radial")).toBe(false);
  expect([sizeLabel("oil"), sizeLabel("sketch"), sizeLabel("comic"), sizeLabel("popart")]).toEqual(["Brush", "Lines", "Dots", undefined]);
  // Grain before and after an oil paint: two SVG runs round the drawn one.
  expect(fxRuns([newLayerFx("grain", "g"), newLayerFx("oil", "o"), newLayerFx("rays", "r")]).map((r) => r.map((f) => f.kind))).toEqual([["grain"], ["oil"], ["rays"]]);
  expect(cleanFx([{ id: "s", kind: "sketch", amount: 1, size: 0.3, tint: 4 }, { id: "c", kind: "cartoon", amount: 1, size: 0.3, tint: 0.5 }])).toEqual([
    { id: "s", kind: "sketch", amount: 1, size: 0.3, tint: 1 },
    { id: "c", kind: "cartoon", amount: 1, size: 0.3 },
  ]);
});

test("charcoal keeps its Colour, stained glass its line colour, mosaic its tiles", () => {
  expect(newLayerFx("mosaic", "m").tiles).toBe("square");
  expect(cleanFx([
    { id: "c", kind: "charcoal", amount: 1, size: 0.3, tint: -1 },
    { id: "g", kind: "glass", amount: 1, size: 0.3, colour: "#B8913A" },
    { id: "b", kind: "glass", amount: 1, size: 0.3, colour: "gold" },
    { id: "m", kind: "mosaic", amount: 1, size: 0.3, tiles: "stones", colour: "#ffffff" },
    { id: "n", kind: "mosaic", amount: 1, size: 0.3, tiles: "hexagons" },
  ])).toEqual([
    { id: "c", kind: "charcoal", amount: 1, size: 0.3, tint: 0 },
    { id: "g", kind: "glass", amount: 1, size: 0.3, colour: "#b8913a" },
    { id: "b", kind: "glass", amount: 1, size: 0.3 },
    { id: "m", kind: "mosaic", amount: 1, size: 0.3, tiles: "stones" },
    { id: "n", kind: "mosaic", amount: 1, size: 0.3, tiles: "square" },
  ]);
  expect([sizeLabel("charcoal"), sizeLabel("pastel"), sizeLabel("glass"), sizeLabel("mosaic")]).toEqual(["Size", "Size", "Size", "Size"]);
});

test("the second art batch is drawn; pixel art keeps its colour set and count, neon and woodcut their Colour", () => {
  for (const kind of ["crosshatch", "inkwash", "woodcut", "pointillism", "neon", "lowpoly", "pixel", "stitch"] as const) {
    expect(isArt(kind)).toBe(true);
    expect(fxFilter([newLayerFx(kind, "a")], 100, 100, () => "")).toBeUndefined();
  }
  expect(cleanFx([
    { id: "p", kind: "pixel", amount: 1, size: 0.3, palette: "8bit", colours: 40 },
    { id: "q", kind: "pixel", amount: 1, size: 0.3, palette: "console", colours: 7.6 },
    { id: "r", kind: "pixel", amount: 1, size: 0.3 },
    { id: "n", kind: "neon", amount: 1, size: 0.3, tint: 0.4, colour: "#00FFAA" },
    { id: "w", kind: "woodcut", amount: 1, size: 0.3, tint: 2, palette: "bw" },
  ])).toEqual([
    { id: "p", kind: "pixel", amount: 1, size: 0.3, palette: "8bit", colours: 32 },
    { id: "q", kind: "pixel", amount: 1, size: 0.3, palette: "photo", colours: 8 },
    { id: "r", kind: "pixel", amount: 1, size: 0.3, palette: "photo", colours: 16 },
    { id: "n", kind: "neon", amount: 1, size: 0.3, colour: "#00ffaa", tint: 0.4 },
    { id: "w", kind: "woodcut", amount: 1, size: 0.3, tint: 1 },
  ]);
});

test("median cut: the photo's own colours, never more than it has", () => {
  const px = (...cs: number[][]) => new Uint8ClampedArray(cs.flatMap((c) => [...c, 255]));
  const four = px([0, 0, 0], [0, 0, 0], [255, 0, 0], [255, 0, 0], [0, 255, 0], [0, 255, 0], [0, 0, 255], [0, 0, 255]);
  expect(medianCut(four, 4).sort()).toEqual([[0, 0, 0], [0, 0, 255], [0, 255, 0], [255, 0, 0]].sort());
  // Asked for 16 of a picture with 4 colours: 4.
  expect(medianCut(four, 16)).toHaveLength(4);
  // Two greys each side of the middle: each half's mean.
  expect(medianCut(px([10, 10, 10], [30, 30, 30], [200, 200, 200], [240, 240, 240]), 2).sort()).toEqual([[20, 20, 20], [220, 220, 220]].sort());
});

test("the photo's colours stay the same for the same picture at another size, and change with the picture", () => {
  // 16 x 10 of four colour bands; a copy a few levels off (as another size reads it), and one with a band repainted.
  const band = (shift: number, fourth: number[]) =>
    new Uint8ClampedArray(Array.from({ length: 160 }, (_, i) => [[200, 40, 40], [40, 200, 40], [40, 40, 200], fourth][Math.floor((i % 16) / 4)].map((v) => v + (i % 3) * shift).concat(255)).flat());
  const first = photoColours(band(0, [230, 230, 230]), 16, 4);
  expect(photoColours(band(2, [230, 230, 230]), 16, 4)).toBe(first);
  expect(photoColours(band(0, [230, 230, 230]), 16, 8)).not.toBe(first);
  const repainted = photoColours(band(0, [20, 20, 20]), 16, 4);
  expect(repainted).not.toBe(first);
  expect(repainted).toContainEqual([20, 20, 20]);
});
