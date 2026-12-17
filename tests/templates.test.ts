import { expect, test } from "bun:test";
import { applyEdit } from "../src/project/actions";
import { layerBox } from "../src/project/layerBox";
import { TEXT_FONTS, layersOf } from "../src/project/model";
import { SHAPES } from "../src/project/shapes";
import { TEMPLATES, TEMPLATE_KINDS, recolour, spotBox, templateProject, type Template } from "../src/lib/templates";

const HEX = /^#[0-9a-f]{6}$/;

test("templates: about six of each kind, ids once, 4 or 5 colour sets, fonts and shapes that exist", () => {
  expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
  for (const kind of TEMPLATE_KINDS) expect(TEMPLATES.filter((t) => t.kind === kind).length).toBe(6);
  for (const t of TEMPLATES) {
    expect(t.palettes.length).toBeGreaterThanOrEqual(4);
    expect(t.palettes.length).toBeLessThanOrEqual(5);
    for (const p of t.palettes) for (const role of ["bg", "ink", "accent", "on", "soft"] as const) expect(p[role]).toMatch(HEX);
    for (const item of t.items) {
      if ("text" in item) {
        if (item.font) expect(TEXT_FONTS.some((f) => f.id === item.font)).toBe(true);
        // Inside the picture across.
        expect(item.at[0]).toBeGreaterThanOrEqual(0);
        expect(item.at[0] + item.at[2]).toBeLessThanOrEqual(1.0001);
      }
      if ("shape" in item) expect(SHAPES.some((s) => s.id === item.shape)).toBe(true);
    }
  }
});

/** Made-up media for each photo spot, its own shape `aspect`. */
const photosFor = (t: Template, aspect = 1.5) =>
  t.items.filter((i) => "photo" in i).map((_, k) => ({ item: { id: `m${k}`, name: "Sample photo", source: { url: `s${k}.png`, title: "s", image: true, local: true, previewUrl: "" } } as never, aspect }));

test("a template becomes layers in their boxes: photos fill their spots, text and shapes take their colours", () => {
  for (const t of TEMPLATES) {
    const photos = photosFor(t);
    const p = templateProject(t, 1, photos);
    const pal = t.palettes[1];
    expect(p.image).toEqual({ width: t.width, height: t.height, background: pal.bg });
    expect(p.clips.length).toBe(t.items.length);
    expect(p.template?.palette).toBe(1);
    // Layers top first: the template's items from the last.
    const layers = layersOf(p).map((l) => l.clip).reverse();
    let k = 0;
    for (const [i, item] of t.items.entries()) {
      const clip = layers[i];
      if ("photo" in item) {
        const spot = spotBox(item.box, t.width, t.height);
        const box = layerBox(clip, photos[k++].aspect, t.width, t.height);
        for (const side of ["left", "top", "width", "height"] as const) expect(box[side]).toBeCloseTo(spot[side], 0);
      } else if ("shape" in item) {
        expect(clip.shape).toBe(item.shape);
        expect(clip.color).toBe(pal[item.fill]);
        expect(p.template?.roles[clip.id]).toBe(item.fill);
        const box = layerBox(clip, 1, t.width, t.height);
        // A bar: a line through its middle, as thick as the bar (the app keeps a shape's sides within 1:20).
        if (item.shape === "line") expect([box.top + box.height / 2, clip.outline]).toEqual([expect.closeTo((item.box[1] + item.box[3] / 2) * t.height, 0), item.box[3]]);
        else {
          expect(box.left).toBeCloseTo(item.box[0] * t.width, 0);
          expect(box.top).toBeCloseTo(item.box[1] * t.height, 0);
          expect(box.height).toBeCloseTo(item.box[3] * t.height, 0);
        }
      } else {
        expect([clip.text, clip.color, clip.wrap, clip.edgeSize]).toEqual([item.text, pal[item.colour], item.at[2], 0]);
        // Its box's left edge where the template puts it.
        expect((1 - item.at[2]) * clip.x).toBeCloseTo(item.at[0], 5);
      }
    }
  }
});

test("a colour set recolours the background and every layer with a role; one deleted is left out", () => {
  const t = TEMPLATES.find((x) => x.id === "big-sale")!;
  const p = templateProject(t, 0, photosFor(t));
  const text = p.clips.find((c) => c.text === "30% off\nevery\nserum")!;
  const circle = p.clips.find((c) => c.shape === "rect")!;
  const gone = applyEdit(p, { type: "deleteClip", clipId: circle.id });
  const next = recolour(gone, 3);
  expect(next.image?.background).toBe(t.palettes[3].bg);
  expect(next.clips.find((c) => c.id === text.id)!.color).toBe(t.palettes[3].ink);
  expect(next.clips.some((c) => c.id === circle.id)).toBe(false);
  expect(next.template?.palette).toBe(3);
  // A colour set it doesn't have: nothing changes.
  expect(recolour(p, 9)).toBe(p);
});
