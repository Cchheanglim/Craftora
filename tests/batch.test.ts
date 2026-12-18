import { expect, test } from "bun:test";
import { BATCH_DEFAULTS, batchName, batchProject, batchSize, batchType, type BatchSettings } from "../src/lib/batch";
import { layersOf, MAX_IMAGE_SIDE } from "../src/project/model";
import type { MediaSource } from "../src/types";

const picture = (name: string): MediaSource => ({
  url: `C:/made-up/${name}`,
  title: name,
  uploader: "On this PC",
  duration: 86400,
  local: true,
  previewUrl: `http://asset.localhost/${name}`,
  image: true,
  streams: [{ id: "local:image", kind: "video", label: "Image", detail: "PNG", sizeMb: 1 }],
});
const settings = (more: Partial<BatchSettings>): BatchSettings => ({ ...BATCH_DEFAULTS, ...more });

test("many pictures: each keeps its type unless one is picked; one Craftora can't save becomes PNG", () => {
  expect(batchType("C:/a/Photo.JPEG", settings({}))).toBe("jpg");
  expect(batchType("scan.tif", settings({}))).toBe("tiff");
  expect(batchType("phone.heic", settings({}))).toBe("png");
  expect(batchType("phone.heic", settings({ type: "webp" }))).toBe("webp");
});

test("many pictures: sizes shrink to a longest side (never grow), a share, and never past the largest side", () => {
  expect(batchSize(4000, 3000, settings({ size: "side", side: 1920 }))).toEqual({ width: 1920, height: 1440 });
  expect(batchSize(800, 600, settings({ size: "side", side: 1920 }))).toEqual({ width: 800, height: 600 });
  expect(batchSize(4000, 3000, settings({ size: "percent", percent: 25 }))).toEqual({ width: 1000, height: 750 });
  expect(Math.max(...Object.values(batchSize(MAX_IMAGE_SIDE * 2, 100, settings({}))))).toBe(MAX_IMAGE_SIDE);
});

test("many pictures: own names, or a new name numbered with as many digits as the last needs", () => {
  expect(batchName("C:\\Trips\\IMG_0042.jpg", 0, 5, settings({}))).toBe("IMG_0042");
  expect(batchName("a.jpg", 0, 5, settings({ rename: true, base: "Trip " }))).toBe("Trip 001");
  expect(batchName("a.jpg", 4, 5, settings({ rename: true, base: "Trip" }))).toBe("Trip 005");
  expect(batchName("a.jpg", 0, 2000, settings({ rename: true, base: "", start: 1 }))).toBe("Picture 0001");
});

test("many pictures: the photo at the bottom with its look, copied adjustment layers over it, the watermark on top", () => {
  const plain = batchProject(picture("p.png"), 400, 300, settings({}));
  expect(layersOf(plain).length).toBe(1);
  expect(plain.image).toEqual({ width: 400, height: 300, background: "" });

  const looked = batchProject(picture("p.png"), 400, 300, settings({ look: "look", lookId: "bw", watermark: "text", markText: " © Me ", markPlace: "top-left" }));
  // Top first, as Layers lists them.
  const [mark, photo] = layersOf(looked).map((l) => l.clip);
  expect(photo.look).toBe("bw");
  expect(mark.text).toBe("© Me");
  expect([mark.x, mark.y, mark.opacity]).toEqual([0.04, 0.06, BATCH_DEFAULTS.markOpacity]);

  const adjustment = { kind: "levels", black: 10, white: 240, gamma: 1 } as never;
  const copied = { photo: { look: "sepia" as const }, adjustments: [{ id: "a", adjustment, name: "Levels 1", opacity: 0.5 } as never] };
  const logo = { ...picture("logo.png") };
  const copiedProject = batchProject(picture("p.png"), 400, 300, settings({ look: "copy", watermark: "logo", logo }), copied);
  const layers = layersOf(copiedProject).map((l) => l.clip);
  expect(layers.length).toBe(3);
  expect(layers[0].mediaId && copiedProject.media.find((m) => m.id === layers[0].mediaId)?.source.url).toBe(logo.url);
  expect([layers[1].adjustment, layers[1].opacity, layers[1].mask]).toEqual([adjustment, 0.5, undefined]);
  expect(layers[2].look).toBe("sepia");
});
