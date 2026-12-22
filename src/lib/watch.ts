import { layerBox } from "../project/layerBox";
import type { Clip } from "../project/model";
import { middleOf, middleOfFaces, type Sample, type Seen } from "../project/reframe";
import { smallFrames } from "./engine";
import { findFaces, findPerson } from "./face";

/** Pictures a second (frames.rs), and the seconds read at a time: small enough to stop soon and show how far it is. */
const RATE = 4;
const PART = 10;

/** A face's box in the picture's pixels. */
interface Face {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Finds the faces in one picture after another of the same shot. Looked at whole, only a face about 30% of the picture's
 * height is found; in overlapping squares one of 15-20% is, and in squares about half as big one of 10% (measured).
 */
class FaceSearch {
  /** The square the last small face was in: looked at first. */
  private home?: { x: number; y: number; side: number };
  private readonly piece = document.createElement("canvas");

  private async look(picture: HTMLCanvasElement, x: number, y: number, w: number, h: number): Promise<Face[]> {
    [this.piece.width, this.piece.height] = [Math.round(w), Math.round(h)];
    this.piece.getContext("2d")!.drawImage(picture, x, y, w, h, 0, 0, this.piece.width, this.piece.height);
    return (await findFaces(this.piece)).map((points) => {
      const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
      return { left: x + Math.min(...xs), top: y + Math.min(...ys), right: x + Math.max(...xs), bottom: y + Math.max(...ys) };
    });
  }

  /** The faces, biggest first; `thorough` looks for small ones too (some 20 looks). */
  async find(picture: HTMLCanvasElement, thorough: boolean): Promise<Face[]> {
    const { width, height } = picture;
    const short = Math.min(width, height);
    const starts = (long: number, side: number) => {
      const n = long <= side ? 1 : Math.ceil((long / side - 1) / 0.55) + 1;
      return Array.from({ length: n }, (_, i) => (n === 1 ? 0 : (i * (long - side)) / (n - 1)));
    };
    const kept = (faces: Face[], side?: number) => {
      faces.sort((a, b) => b.right - b.left - (a.right - a.left));
      const [f] = faces;
      this.home = side ? { x: (f.left + f.right) / 2, y: (f.top + f.bottom) / 2, side } : undefined;
      return faces;
    };
    if (this.home) {
      const { x, y, side } = this.home;
      const faces = await this.look(picture, Math.min(width - side, Math.max(0, x - side / 2)), Math.min(height - side, Math.max(0, y - side / 2)), side, side);
      if (faces.length) return kept(faces, side);
    }
    const faces = await this.look(picture, 0, 0, width, height);
    if (faces.length) return kept(faces);
    for (const side of thorough ? [short, short * 0.55] : [short]) {
      for (const y of starts(height, side)) for (const x of starts(width, side)) faces.push(...(await this.look(picture, x, y, side, side)));
      if (faces.length) return kept(faces, side);
    }
    return faces;
  }
}

/**
 * Looks through a clip's video for whom to keep in a frame `stage` wide per height (Auto reframe): faces first, then a
 * person's shape, then whatever moves. Null when the frame already shows the whole picture; undefined when stopped
 * (`going` turned false).
 */
export async function watchClip(path: string, clip: Clip, stage: number, onPercent: (percent: number) => void, going: () => boolean): Promise<Seen | null | undefined> {
  const samples: Sample[] = [];
  const cuts: number[] = [];
  let shape: { axis: "x" | "y"; view: number } | undefined;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  // What's known of the shot so far.
  let faces = new FaceSearch();
  let last: number | null = null;
  let before: Uint8ClampedArray | undefined;
  /** When to look hard next (small faces, a person's shape: some 0.4 s), and how long to wait after finding nobody. */
  let hardAt = -1;
  let wait = 1;

  // One picture earlier than needed, so a cut right where two parts meet is seen.
  const startOf = (from: number) => Math.max(0, from - 1 / RATE);
  const read = (from: number) => smallFrames(path, startOf(from), Math.min(clip.out, from + PART));
  let coming = read(clip.in);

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
      if (cuts.some((c) => c <= t && c > t - 1 / RATE)) {
        faces = new FaceSearch();
        [last, before, hardAt, wait] = [null, undefined, -1, 1];
      }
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
      const hard = t >= hardAt;
      const spans = (await faces.find(canvas, hard)).map((f): [number, number] => (axis === "x" ? [f.left / long, f.right / long] : [f.top / long, f.bottom / long]));
      let who: Sample["who"] = middleOfFaces(spans, last, view);
      if (who === null && hard) {
        const person = await findPerson(canvas);
        const sums = totals((p) => (person[p] > 0.5 ? 1 : 0));
        // Under 1% of the picture is a guess, not a person.
        if (sums.reduce((a, b) => a + b, 0) > person.length * 0.01) who = middleOf(sums, view);
        // Nobody: looked for less and less often, so a video with no people in it doesn't take minutes.
        wait = who === null ? Math.min(4, wait * 2) : 1;
        hardAt = t + wait - 0.01;
      } else if (who === null) who = undefined;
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
