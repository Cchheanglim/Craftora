import { expect, test } from "bun:test";
import { ADJUSTMENT_KINDS, adjustmentFilter, adjustmentSteps, autoRange, balanceTables, curveTable, CURVE_START, histogram, levelsTable, LEVELS_START } from "../src/project/adjustments";
import { applyEdit } from "../src/project/actions";
import { styleFilter } from "../src/lib/layerStyle";
import { isAdjustment, isText, layersOf, newImageProject, upgradeProject } from "../src/project/model";

test("levels: black and white points stretch the range, grey bends the middle", () => {
  expect(levelsTable(LEVELS_START)).toEqual(Array.from({ length: 256 }, (_, v) => v));
  const t = levelsTable([30, 1, 225, 0, 255]);
  expect([t[0], t[30], t[225], t[255]]).toEqual([0, 0, 255, 255]);
  expect(t[128]).toBeCloseTo(((128 - 30) / 195) * 255, 6);
  // Grey above 1 lightens the middle; output levels squeeze the result.
  expect(levelsTable([0, 2, 255, 0, 255])[64]).toBeGreaterThan(64);
  expect(levelsTable([0, 1, 255, 20, 200])[0]).toBe(20);
  expect(levelsTable([0, 1, 255, 20, 200])[255]).toBe(200);
});

test("curves: through every point, never past them, flat outside the end points", () => {
  curveTable(CURVE_START).forEach((v, i) => expect(v).toBeCloseTo(i, 9));
  const s = curveTable([[0, 0], [64, 46], [190, 214], [255, 255]]);
  [[0, 0], [64, 46], [190, 214], [255, 255]].forEach(([x, y]) => expect(s[x]).toBeCloseTo(y, 9));
  // Rising points give a rising curve (no dips or overshoot between them).
  for (let v = 1; v < 256; v++) expect(s[v]).toBeGreaterThanOrEqual(s[v - 1]);
  const lifted = curveTable([[40, 30], [200, 220]]);
  expect(lifted[0]).toBe(30);
  expect(lifted[255]).toBe(220);
});

test("each kind's filter: nothing when idle, exact tables when set", () => {
  for (const { start } of ADJUSTMENT_KINDS) {
    const steps = adjustmentSteps(start);
    // A new layer changes nothing until it's set, except the kinds that always do something.
    expect(steps === "").toBe(!["bw", "invert", "posterize", "threshold", "gradient"].includes(start.kind));
    expect(adjustmentFilter("a", start)).toContain('color-interpolation-filters="sRGB"');
    expect(adjustmentFilter("a", start)).not.toContain("feBlend");
  }
  // The screen's blend mode lives in the filter (backdrop-filter can't take mix-blend-mode).
  expect(adjustmentFilter("a", { kind: "invert" }, "luminosity")).toMatch(/<\/feComponentTransfer><feBlend in2="SourceGraphic" mode="luminosity"\/><\/filter>$/);
  expect(adjustmentFilter("a", { kind: "invert" }, "normal")).not.toContain("feBlend");
  expect(adjustmentSteps({ kind: "invert" })).toContain('tableValues="1.0000 0.9961');
  // Posterize 2: the darker half black, the brighter half white.
  const poster = adjustmentSteps({ kind: "posterize", steps: 2 });
  const values = /feFuncR type="table" tableValues="([^"]+)"/.exec(poster)![1].split(" ").map(Number);
  expect([values[127], values[128]]).toEqual([0, 1]);
  // Threshold 128: grey first, then black below 128 and white from it.
  const threshold = adjustmentSteps({ kind: "threshold", threshold: 128 });
  expect(threshold).toContain("feColorMatrix");
  const tv = /feFuncR type="table" tableValues="([^"]+)"/.exec(threshold)![1].split(" ").map(Number);
  expect([tv[127], tv[128]]).toEqual([0, 1]);
  // Hue/Saturation as matrices; Colorize as a grey and a colour table.
  expect(adjustmentSteps({ kind: "hue", hue: 30 })).toContain("feColorMatrix");
  expect(adjustmentSteps({ kind: "hue", hue: 200, saturation: 50, colorize: true })).toContain("feComponentTransfer");
  // A gradient map from red to blue: the darkest grey is red, the brightest blue.
  const map = adjustmentSteps({ kind: "gradient", colours: ["#ff0000", "#0000ff"] });
  const red = /feFuncR type="table" tableValues="([^"]+)"/.exec(map)![1].split(" ").map(Number);
  expect([red[0], red[255]]).toEqual([1, 0]);
});

test("colour balance: a red shift in the shadows warms the darks, barely touches the brights", () => {
  const [r, g] = balanceTables({ shadows: [60, 0, 0] });
  expect(r[30] - 30).toBeGreaterThan(20);
  expect(r[250] - 250).toBeLessThan(2);
  expect(g[30]).toBe(30);
});

test("histogram and auto range", () => {
  const px = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 10, 10, 10, 0]);
  const counts = histogram(px);
  expect(counts[0]).toBe(1);
  expect(counts[255]).toBe(1);
  // The see-through pixel isn't counted.
  expect(counts[10]).toBe(0);
  const spread = new Array(256).fill(0);
  for (let v = 20; v <= 230; v++) spread[v] = 100;
  expect(autoRange(spread)).toEqual([20, 230]);
});

test("a new adjustment layer goes just above the picked layer and isn't text", () => {
  let p = newImageProject(400, 300);
  p = applyEdit(p, { type: "addText", clipId: "bottom", at: 0 });
  p = applyEdit(p, { type: "addText", clipId: "top", at: 0 });
  const order = (q: typeof p) => layersOf(q).map((l) => l.clip.id);
  expect(order(p)[0]).toBe("top");
  p = applyEdit(p, { type: "addAdjustment", clipId: "curves", adjustment: { kind: "curves" }, name: "Curves 1", above: "bottom" });
  expect(order(p)).toEqual(["top", "curves", "bottom"]);
  const layer = p.clips.find((c) => c.id === "curves")!;
  expect(isAdjustment(layer)).toBe(true);
  expect(isText(layer)).toBe(false);
  expect([layer.size, layer.x, layer.y, layer.name]).toEqual([1, 0.5, 0.5, "Curves 1"]);
  // Without a picked layer: on top. Its settings change like any layer's.
  p = applyEdit(p, { type: "addAdjustment", clipId: "levels", adjustment: { kind: "levels" }, name: "Levels 1" });
  expect(order(p)[0]).toBe("levels");
  p = applyEdit(p, { type: "updateClip", clipId: "levels", patch: { adjustment: { kind: "levels", levels: { rgb: [10, 1, 240, 0, 255] } } } });
  expect(p.clips.find((c) => c.id === "levels")!.adjustment?.levels?.rgb).toEqual([10, 1, 240, 0, 255]);
});

test("an adjustment layer comes back the same after saving and reopening", () => {
  let p = newImageProject(400, 300);
  p = applyEdit(p, { type: "addAdjustment", clipId: "c", adjustment: { kind: "curves", curves: { rgb: [[0, 0], [64, 46], [190, 214], [255, 255]], r: [[0, 10], [255, 255]] } }, name: "Curves 1" });
  p = applyEdit(p, { type: "setMask", clipId: "c", mask: "data:image/png;base64,AAAA" });
  const reopened = upgradeProject(JSON.parse(JSON.stringify(p)));
  const layer = reopened.clips.find((c) => c.id === "c")!;
  expect(layer.adjustment).toEqual(p.clips.find((c) => c.id === "c")!.adjustment);
  expect(isAdjustment(layer)).toBe(true);
  expect(layer.mask).toBe("data:image/png;base64,AAAA");
});

test("a layer's id and blend mode can't add anything to the page", () => {
  const evil = `x"><image href="x" onerror="run()"/><filter id="y`;
  for (const markup of [adjustmentFilter(evil, { kind: "invert" }, evil), styleFilter(evil, { stroke: { size: 0.01, color: evil } } as never, 100)]) {
    expect(markup).not.toContain("<image");
    expect(markup.match(/<filter /g)).toHaveLength(1);
  }
  // A real one stays as it is: the layer points at it by name.
  expect(adjustmentFilter("adj-1b2c-3", { kind: "invert" })).toContain('<filter id="adj-1b2c-3"');
});
