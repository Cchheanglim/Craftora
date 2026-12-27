import { invoke } from "@tauri-apps/api/core";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
// The engine's own files, shipped with the app (by default it would fetch them from a website).
import wasmLoaderPath from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url";
import wasmBinaryPath from "../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url";

/**
 * Finding faces for the Image editor's portrait tools: Google's MediaPipe Face Landmarker (shipped in `models`, run on
 * this PC in the page) gives each face's 478 points; the outlines below are lists of those points in order.
 */

/** One face found: its 478 points (Face Mesh V2 order; 468 on are the irises), [x, y] in the picture's pixels. */
export type FacePoints = [number, number][];

/** Outlines as point numbers in order round them (MediaPipe's Face Mesh map). "Left" and "right" are the person's own. */
export const FACE_OUTLINES = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  mouth: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
  leftEye: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  rightEye: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  leftBrow: [276, 283, 282, 295, 285, 336, 296, 334, 293, 300],
  rightBrow: [46, 53, 52, 65, 55, 107, 66, 105, 63, 70],
  leftIris: [474, 475, 476, 477],
  rightIris: [469, 470, 471, 472],
} as const;
export type FaceOutline = keyof typeof FACE_OUTLINES;

/** The points of outline `name` on face `face`. */
export const outline = (face: FacePoints, name: FaceOutline) => FACE_OUTLINES[name].map((i) => face[i]);

/** An iris: its middle (point 468 or 473) and radius (half the widest of its four edge points apart). */
export function iris(face: FacePoints, side: "left" | "right"): { x: number; y: number; r: number } {
  const [cx, cy] = face[side === "left" ? 473 : 468];
  const ring = outline(face, side === "left" ? "leftIris" : "rightIris");
  const r = Math.max(...ring.map(([x, y]) => Math.hypot(x - cx, y - cy)));
  return { x: cx, y: cy, r };
}

/** Where the engine reports how it's used, every minute. Craftora sends nothing about you, so it's refused here, and after one refusal the engine stops. */
const USAGE_REPORTS = "https://odml.pa.googleapis.com/";
let quiet = false;
function engine() {
  if (!quiet) {
    quiet = true;
    const send = window.fetch;
    window.fetch = (to, init) => (typeof to === "string" && to.startsWith(USAGE_REPORTS) ? Promise.reject(new TypeError("Not sent")) : send(to, init));
  }
  return import("@mediapipe/tasks-vision");
}

let finder: Promise<FaceLandmarker> | undefined;
function faceFinder() {
  finder ??= (async () => {
    const [{ FaceLandmarker }, model] = await Promise.all([engine(), invoke<ArrayBuffer>("portrait_model", { which: "face" })]);
    return FaceLandmarker.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, { baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate: "CPU" }, runningMode: "IMAGE", numFaces: 6 });
  })();
  finder.catch(() => (finder = undefined));
  return finder;
}

/** The faces in `picture` (biggest first), each as its points in the picture's own pixels. */
export async function findFaces(picture: HTMLCanvasElement | HTMLImageElement): Promise<FacePoints[]> {
  const [w, h] = picture instanceof HTMLImageElement ? [picture.naturalWidth, picture.naturalHeight] : [picture.width, picture.height];
  const found = (await faceFinder()).detect(picture).faceLandmarks.map((points) => points.map((p): [number, number] => [p.x * w, p.y * h]));
  const size = (f: FacePoints) => {
    const xs = f.map((p) => p[0]);
    return Math.max(...xs) - Math.min(...xs);
  };
  return found.sort((a, b) => size(b) - size(a));
}

/** How sure it is that each pixel of `picture` is a person (0-1, row by row), for one too far away for `findFaces`. */
export async function findPerson(picture: HTMLCanvasElement): Promise<Float32Array> {
  const result = (await partsFinder()).segment(picture);
  try {
    // The first mask is the background's.
    const background = result.confidenceMasks?.[0];
    if (!background) throw new Error("The person finder gave no answer.");
    return background.getAsFloat32Array().map((v) => 1 - v);
  } finally {
    result.close();
  }
}

let parter: Promise<import("@mediapipe/tasks-vision").ImageSegmenter> | undefined;
function partsFinder() {
  parter ??= (async () => {
    const [{ ImageSegmenter }, model] = await Promise.all([engine(), invoke<ArrayBuffer>("portrait_model", { which: "parts" })]);
    return ImageSegmenter.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, { baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate: "CPU" }, runningMode: "IMAGE", outputConfidenceMasks: true, outputCategoryMask: false });
  })();
  parter.catch(() => (parter = undefined));
  return parter;
}

/**
 * Where the person's parts are in `picture` (Google's multiclass selfie model): a picture at most `long` px on its long
 * side, red = hair, green = face skin, blue = body skin (each 0-255 by how sure it is), as a PNG data URL.
 */
export async function findParts(picture: HTMLCanvasElement | HTMLImageElement, long = 256): Promise<string> {
  const finder = await partsFinder();
  const labels = finder.getLabels().map((l) => l.toLowerCase());
  // Its classes: background, hair, body-skin, face-skin, clothes, others (by name when the model names them).
  const index = (name: string, fallback: number) => (labels.indexOf(name) >= 0 ? labels.indexOf(name) : fallback);
  const result = finder.segment(picture);
  try {
    const masks = result.confidenceMasks ?? [];
    const [hair, face, body] = [masks[index("hair", 1)], masks[index("face-skin", 3)], masks[index("body-skin", 2)]];
    if (!hair || !face || !body) throw new Error("The parts finder gave no answer.");
    const [w, h] = [hair.width, hair.height];
    const [a, b, c] = [hair.getAsFloat32Array(), face.getAsFloat32Array(), body.getAsFloat32Array()];
    const pixels = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      pixels.data[i * 4] = a[i] * 255;
      pixels.data[i * 4 + 1] = b[i] * 255;
      pixels.data[i * 4 + 2] = c[i] * 255;
      pixels.data[i * 4 + 3] = 255;
    }
    const full = document.createElement("canvas");
    [full.width, full.height] = [w, h];
    full.getContext("2d")!.putImageData(pixels, 0, 0);
    const k = Math.min(1, long / Math.max(w, h));
    const out = document.createElement("canvas");
    [out.width, out.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    out.getContext("2d")!.drawImage(full, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  } finally {
    result.close();
  }
}
