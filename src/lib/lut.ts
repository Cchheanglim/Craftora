/**
 * LUTs in the preview (Filters > LUTs; src-tauri lut.rs keeps the files): a picture's colour steps up to its last LUT,
 * drawn on a canvas, as CSS has no filter for a 3D table. The table is read tetrahedrally, as the export's `lut3d`.
 */
import { isLut, stepsFilter, type LookStep, type LutLook } from "../project/effects";
import { context, program } from "./artFx";
import { lutTable } from "./engine";

const idOf = (look: LutLook) => look.split(":")[1];
const tables = new Map<string, Float32Array>();
const loading = new Map<string, Promise<void>>();
/** The tables on the graphics card, and the drawing they're for (it can be lost and made again). */
let onCard: { g: WebGL2RenderingContext; textures: Map<string, WebGLTexture> } | undefined;

/** Reads a LUT's table, once; fails when it isn't on this PC. */
export function loadLut(look: LutLook): Promise<void> {
  const id = idOf(look);
  let read = loading.get(id);
  if (!read) {
    read = lutTable(id).then((bytes) => void tables.set(id, new Float32Array(bytes)));
    loading.set(id, read);
    // Asked again the next time: its file may have been added since.
    read.catch(() => loading.delete(id));
  }
  return read;
}

export const lutsLoaded = (steps: LookStep[]) => steps.every(([op]) => !isLut(op) || tables.has(idOf(op)));

const LOOK = `
uniform highp sampler3D u_lut;
uniform float u_amount;
vec3 value(ivec3 p) { return texelFetch(u_lut, p, 0).rgb; }
void main() {
  vec4 src = texelFetch(u_img, ivec2(here()), 0);
  int last = textureSize(u_lut, 0).x - 1;
  vec3 p = src.rgb * float(last);
  ivec3 low = min(ivec3(p), last - 1);
  vec3 d = p - vec3(low);
  // From the corner below: a step along the colour furthest past it, then along the next one, then the last.
  vec3 g = step(d.yzx, d);
  vec3 l = 1.0 - g;
  float most = max(d.r, max(d.g, d.b));
  float least = min(d.r, min(d.g, d.b));
  float middle = d.r + d.g + d.b - most - least;
  vec3 c = (1.0 - most) * value(low) + (most - middle) * value(low + ivec3(min(g, l.zxy)))
    + (middle - least) * value(low + ivec3(max(g, l.zxy))) + least * value(low + 1);
  o = vec4(clamp(mix(src.rgb, c, u_amount), 0.0, 1.0), src.a);
}`;

/** `picture` through a LUT: the graphics card's own drawing, to be copied before the next one. */
function withLut(picture: HTMLCanvasElement, look: LutLook, amount: number): HTMLCanvasElement {
  const g = context();
  const out = g.canvas as HTMLCanvasElement;
  const { width: w, height: h } = picture;
  if (out.width !== w || out.height !== h) [out.width, out.height] = [w, h];
  g.viewport(0, 0, w, h);
  const p = program(g, LOOK);
  g.useProgram(p);
  if (onCard?.g !== g) onCard = { g, textures: new Map() };
  const { textures } = onCard;
  const texture = (key: string, kind: number, unit: number) => {
    const kept = textures.get(key);
    const t = kept ?? g.createTexture();
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(kind, t);
    if (!kept) {
      textures.set(key, t);
      g.texParameteri(kind, g.TEXTURE_MIN_FILTER, g.NEAREST);
      g.texParameteri(kind, g.TEXTURE_MAG_FILTER, g.NEAREST);
    }
    return !kept;
  };
  const id = idOf(look);
  if (texture(id, g.TEXTURE_3D, 1)) {
    const table = tables.get(id)!;
    const size = table[0];
    g.texImage3D(g.TEXTURE_3D, 0, g.RGB32F, size, size, size, 0, g.RGB, g.FLOAT, table.subarray(1));
  }
  texture("picture", g.TEXTURE_2D, 0);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, picture);
  g.uniform1i(g.getUniformLocation(p, "u_img"), 0);
  g.uniform1i(g.getUniformLocation(p, "u_lut"), 1);
  g.uniform3f(g.getUniformLocation(p, "u_piece"), 0, 0, h);
  g.uniform1f(g.getUniformLocation(p, "u_amount"), amount);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  return out;
}

/**
 * `source` with `steps` on it, filling `canvas`. `before`: a CSS filter that goes first. Every LUT in them is loaded
 * (`lutsLoaded`). Throws for a video of another site, which the page may show but not read.
 */
export function drawSteps(canvas: HTMLCanvasElement, source: CanvasImageSource, steps: LookStep[], before = "") {
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  ctx.globalCompositeOperation = "copy";
  const draw = (picture: CanvasImageSource, filter: string) => {
    ctx.filter = filter || "none";
    ctx.drawImage(picture, 0, 0, width, height);
  };
  let picture = source;
  let css: LookStep[] = [];
  for (const step of steps) {
    const [op, amount] = step;
    if (!isLut(op)) {
      css.push(step);
      continue;
    }
    draw(picture, [before, stepsFilter(css, width)].filter(Boolean).join(" "));
    [before, css] = ["", []];
    picture = withLut(canvas, op, amount);
  }
  draw(picture, [before, stepsFilter(css, width)].filter(Boolean).join(" "));
}

/**
 * Motion blur: `picture` mixed into what `canvas` shows, `share` of it (1 = all of it, nothing kept). What stands still
 * stays sharp, what moves leaves a trail. `seeThrough`: it has clear parts, so what's kept has to fade there too.
 */
export function mixIn(canvas: HTMLCanvasElement, picture: CanvasImageSource, share: number, seeThrough: boolean) {
  const ctx = canvas.getContext("2d")!;
  const { width, height } = canvas;
  ctx.globalCompositeOperation = share >= 1 ? "copy" : "source-over";
  if (share < 1 && seeThrough) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.globalAlpha = 1 - share;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "lighter";
  }
  ctx.globalAlpha = Math.min(1, share);
  ctx.drawImage(picture, 0, 0, width, height);
  ctx.globalAlpha = 1;
}
