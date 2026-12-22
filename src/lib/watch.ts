import { layerBox } from "../project/layerBox";
import type { Clip } from "../project/model";
import { middleOf, middleOfFaces, type Sample, type Seen } from "../project/reframe";
import { smallFrames } from "./engine";
import { findFaces, findPerson, type FacePoints } from "./face";

/** Pictures a second (frames.rs), and the seconds read at a time: small enough to stop soon and show how far it is. */
const RATE = 4;
const PART = 10;

/**
 * Looks through a clip's video for whom to keep in a frame `stage` wide per height (Auto reframe): faces first, then a
 * person's shape, then whatever moves. Null when the frame already shows the whole picture; undefined when stopped
 * (`going` turned false).
 */
export async function watchClip(path: string, clip: Clip, stage: number, onPercent: (percent: number) => void, going: () => boolean): Promise<Seen | null | undefined> {
  const samples: Sample[] = [];
  const cuts: number[] = [];
  let shape: { axis: "x" | "y"; view: number } | undefined;
  let last: number | null = null;
  let before: Uint8ClampedArray | undefined;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

  // One picture earlier than needed, so a cut right where two parts meet is seen.
  const startOf = (from: number) => Math.max(0, from - 1 / RATE);
  const read = (from: number) => smallFrames(path, startOf(from), Math.min(clip.out, from + PART));
  let coming = read(clip.in);
  let lookedForPerson = -1;

  for (let from = clip.in; from < clip.out; from += PART) {
    const start = startOf(from);
    const bytes = await coming;
    // The next part is read while this one is looked through; if that fails, it says so when its turn comes.
    if (from + PART < clip.out) (coming = read(from + PART)).catch(() => {});
    const [width, height, count] = new Uint32Array(bytes, 0, 3);
    if (!width || !height) continue;
    const found = [...new Float32Array(bytes, 12, count)];
    cuts.push(...found.filter((c) => !cuts.some((k) => Math.abs(k - c) < 0.01)));
    const size = width * height * 4;
    const pictures = Math.floor((bytes.byteLength - 12 - 4 * count) / size);

    if (!shape) {
      const box = layerBox({ ...clip, fill: true, size: 1 }, width / height, stage, 1);
      const axis = box.width / stage > box.height ? "x" : "y";
      const view = axis === "x" ? stage / box.width : 1 / box.height;
      if (view > 0.98) return null;
      shape = { axis, view };
    }
    const { axis, view } = shape;

    for (let i = 0; i < pictures; i++) {
      const t = start + i / RATE;
      if (samples.length && t <= samples[samples.length - 1].t + 0.01) continue;
      // The picture as the clip shows it: mirrored, cropped (so the crop's sides swap here), then turned.
      const whole = await createImageBitmap(new ImageData(new Uint8ClampedArray(bytes, 12 + 4 * count + i * size, size), width, height));
      const { left, top, right, bottom } = clip.crop;
      const [w, h] = [width * (1 - left - right), height * (1 - top - bottom)];
      const turn = clip.rotate ?? 0;
      const sideways = turn === 90 || turn === 270;
      [canvas.width, canvas.height] = [Math.max(1, Math.round(sideways ? h : w)), Math.max(1, Math.round(sideways ? w : h))];
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((turn * Math.PI) / 180);
      if (clip.mirror !== (clip.effect === "mirror")) ctx.scale(-1, 1);
      ctx.drawImage(whole, (clip.mirror ? right : left) * width, top * height, w, h, -w / 2, -h / 2, w, h);
      whole.close();

      const long = axis === "x" ? canvas.width : canvas.height;
      /** One total per column (or row) of a value per pixel. */
      const totals = (value: (pixel: number) => number) => {
        const sums = new Float32Array(long);
        for (let p = 0; p < canvas.width * canvas.height; p++) sums[axis === "x" ? p % canvas.width : Math.floor(p / canvas.width)] += value(p);
        return sums;
      };
      const span = (face: FacePoints): [number, number] => {
        const along = face.map((p) => p[axis === "x" ? 0 : 1] / long);
        return [Math.min(...along), Math.max(...along)];
      };
      if (cuts.some((c) => c <= t && c > t - 1 / RATE)) [last, before, lookedForPerson] = [null, undefined, -1];
      let who = middleOfFaces((await findFaces(canvas)).map(span), last, view);
      // Ten times slower than looking for faces: once a second is enough for someone far away or turned round.
      if (who === null && (lookedForPerson < 0 || t - lookedForPerson > 0.99)) {
        lookedForPerson = t;
        const person = await findPerson(canvas);
        const sums = totals((p) => (person[p] > 0.5 ? 1 : 0));
        // Under 1% of the picture is a guess, not a person.
        if (sums.reduce((a, b) => a + b, 0) > person.length * 0.01) who = middleOf(sums, view);
      }
      last = who ?? last;
      const now = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const old = before;
      // Small differences are the video's own noise.
      const change = (p: number) => {
        const d = Math.abs(now[p * 4] - old![p * 4]) + Math.abs(now[p * 4 + 1] - old![p * 4 + 1]) + Math.abs(now[p * 4 + 2] - old![p * 4 + 2]);
        return d > 48 ? d : 0;
      };
      samples.push({ t, who, moved: old?.length === now.length ? middleOf(totals(change), view) : null });
      before = now;
      // Looking holds the page up for a moment: let it draw and take clicks in between.
      await new Promise((r) => setTimeout(r));
      if (!going()) return undefined;
      onPercent(Math.min(99, Math.max(0, Math.round(((t - clip.in) / (clip.out - clip.in)) * 100))));
    }
  }
  if (!shape) throw new Error("Couldn't read this video's pictures.");
  return { ...shape, samples, cuts };
}
