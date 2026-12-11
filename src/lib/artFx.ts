/**
 * The Image editor's artistic layer effects (layerFx.ts, group "art"): drawn by the graphics card (WebGL 2), the same
 * code for the screen (Preview `DrawnPicture`) and the saved picture (compose.ts `drawnFx`), every length a share of
 * the layer's width so a look is the same at any size. Each returns its look, solid; compose.ts mixes it in by Amount
 * and keeps the layer's own pixels.
 */
import type { LayerFx } from "../project/layerFx";

let gl: WebGL2RenderingContext | null = null;
const programs = new Map<string, WebGLProgram>();

function context(): WebGL2RenderingContext {
  if (gl && !gl.isContextLost()) return gl;
  programs.clear();
  gl = document.createElement("canvas").getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
  if (!gl) throw new Error("This effect needs the graphics card, which this PC isn't letting Craftora use.");
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  return gl;
}

const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

/** What every effect's shader starts with: its pictures, this pixel, and a few helpers. */
const HEAD = `#version 300 es
precision highp float;
uniform sampler2D u_img;
uniform vec2 u_size;
// The piece being drawn: its left and top in the drawing, and its height.
uniform vec3 u_piece;
out vec4 o;
// This pixel, in px from the drawing's top left.
vec2 here() { return vec2(u_piece.x + gl_FragCoord.x, u_piece.y + u_piece.z - gl_FragCoord.y); }
// A picture at p (px), averaged over about 2^lod px.
vec3 at(sampler2D t, vec2 p, float lod) { return textureLod(t, p / u_size, lod).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 q) {
  vec2 i = floor(q), f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Edge-keeping smoothing (Papari's generalised Kuwahara): 8 sectors of an ellipse round p, \`a\` px along \`dir\` and
// \`b\` across, each one's mean colour, weighted towards the evenest; samples taken from the picture averaged to their
// spacing, so any size looks alike.
vec3 kuwahara(sampler2D t, vec2 p, vec2 dir, float a, float b) {
  const int N = 6;
  float lod = max(0.0, log2(min(a, b) / float(N)));
  vec2 across = vec2(-dir.y, dir.x);
  vec3 m[8]; vec3 s[8]; float w[8];
  for (int k = 0; k < 8; k++) { m[k] = vec3(0); s[k] = vec3(0); w[k] = 0.0; }
  for (int j = -N; j <= N; j++) for (int i = -N; i <= N; i++) {
    vec2 v = vec2(float(i), float(j)) / float(N);
    float d2 = dot(v, v);
    if (d2 > 1.0) continue;
    vec3 c = at(t, p + dir * v.x * a + across * v.y * b, lod);
    float g = exp(-2.0 * d2);
    float a = atan(v.y, v.x);
    for (int k = 0; k < 8; k++) {
      float u = d2 < 1e-4 ? 1.0 : max(0.0, cos(a - float(k) * 0.7853982));
      float wk = g * u * u * u * u * u * u;
      m[k] += c * wk; s[k] += c * c * wk; w[k] += wk;
    }
  }
  vec3 sum = vec3(0); float total = 0.0;
  for (int k = 0; k < 8; k++) {
    vec3 mean = m[k] / w[k];
    vec3 v = abs(s[k] / w[k] - mean * mean);
    float sd = 255.0 * sqrt(v.r + v.g + v.b);
    float a = 1.0 / (1.0 + sd * sd * sd * sd);
    sum += mean * a; total += a;
  }
  return sum / total;
}
`;

/**
 * Oil paint (Kyprianidis' anisotropic Kuwahara): the way shapes run round each pixel (the smoothed structure tensor's
 * soft direction), the colours smoothed in an ellipse stretched along it, so strokes follow the forms; then bristle
 * streaks (noise smeared along the stroke) lit from the top left, like thick paint.
 */
const OIL = `uniform float u_r;
void main() {
  vec2 p = here();
  float r = u_r;
  float s = max(1.0, r * 0.25), lod = max(0.0, log2(s));
  float E = 0.0, F = 0.0, G = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 q = p + vec2(float(i), float(j)) * r * 0.4;
    float gx = luma(at(u_img, q + vec2(s, 0), lod)) - luma(at(u_img, q - vec2(s, 0), lod));
    float gy = luma(at(u_img, q + vec2(0, s), lod)) - luma(at(u_img, q - vec2(0, s), lod));
    float w = exp(-0.25 * float(i * i + j * j));
    E += w * gx * gx; F += w * gx * gy; G += w * gy * gy;
  }
  float d = sqrt((E - G) * (E - G) + 4.0 * F * F);
  float l1 = 0.5 * (E + G + d), l2 = 0.5 * (E + G - d);
  vec2 t = vec2(l1 - E, -F);
  t = dot(t, t) > 1e-14 ? normalize(t) : vec2(1.0, 0.0);
  float an = l1 + l2 > 1e-9 ? (l1 - l2) / (l1 + l2) : 0.0;
  vec3 c = kuwahara(u_img, p, t, r * (1.0 + an), r / (1.0 + an));
  // Bristles: noise in cells a quarter of the brush wide, averaged along the stroke; its slope across lights it.
  vec2 n = vec2(-t.y, t.x);
  float bristle = r * 0.22;
  float s0 = 0.0, s1 = 0.0, s2 = 0.0;
  for (int k = -6; k <= 6; k++) {
    vec2 q = (p + t * float(k) * r * 0.25) / bristle;
    s0 += noise(q); s1 += noise(q + n * 0.5); s2 += noise(q - n * 0.5);
  }
  float shade = (s1 - s2) / 13.0 * dot(n, normalize(vec2(-1.0, -1.0)));
  c = c * (0.94 + 0.12 * s0 / 13.0) + 0.35 * shade;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Watercolour: smoothed washes, wobbly edges where the paint ran, darker where it pooled, lighter overall, on rough paper. */
const WASH = `uniform float u_r;
void main() { o = vec4(kuwahara(u_img, here(), vec2(1.0, 0.0), u_r, u_r), 1.0); }`;
const PAPER = `uniform float u_r;
void main() {
  vec2 p = here();
  vec2 q = p / u_size.x;
  vec2 wobble = vec2(noise(q * 40.0), noise(q * 40.0 + 17.3)) - 0.5;
  vec2 pw = p + wobble * u_size.x * 0.008;
  float e = max(1.0, u_r * 0.5), lod = max(0.0, log2(e));
  float dx = luma(at(u_img, pw + vec2(e, 0), lod)) - luma(at(u_img, pw - vec2(e, 0), lod));
  float dy = luma(at(u_img, pw + vec2(0, e), lod)) - luma(at(u_img, pw - vec2(0, e), lod));
  float edge = clamp(2.0 * length(vec2(dx, dy)), 0.0, 1.0);
  // Soft washes that bled a little, lighter (the paper shows through), a thin darker rim where the paint dried.
  vec3 c = mix(at(u_img, pw, 0.5), at(u_img, pw, max(1.5, log2(u_r))), 0.35);
  c = mix(c, vec3(1.0), 0.2);
  c = pow(c, vec3(1.0 + 0.55 * edge));
  // Rough paper, the pigment settling in its dips.
  float grain = 0.6 * noise(q * 500.0) + 0.4 * noise(q * 120.0);
  c *= 0.95 + 0.07 * grain - 0.08 * (1.0 - grain) * (1.0 - luma(c));
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Sketch: the photo's brightness dodged by its own blurred negative (pencil lines), grey or in the photo's colours. */
const SKETCH = `uniform sampler2D u_blur;
uniform float u_tint;
void main() {
  vec2 p = here();
  vec3 c = at(u_img, p, 0.0);
  float b = at(u_blur, p, 0.0).r;
  float l = luma(c);
  float s = clamp(l / max(1.0 - b, 0.004), 0.0, 1.0);
  // Darker lines, and a little shading where the photo is dark.
  s = s * s * s * (0.72 + 0.28 * l);
  // Coloured pencil: paper with a light wash of the photo's colours, the lines drawn in a deeper shade of them.
  vec3 pencil = mix(mix(vec3(1.0), c, 0.3), c * 0.55, 1.0 - s);
  o = vec4(mix(vec3(s), pencil, u_tint), 1.0);
}`;

/** Cartoon: smoothed colours in a few flat steps of brightness, and ink lines where two blurs of it differ (XDoG). */
const CARTOON = `uniform sampler2D u_near;
uniform sampler2D u_far;
void main() {
  vec2 p = here();
  vec3 c = at(u_img, p, 0.0);
  float l = luma(c);
  float steps = 5.0;
  float f = l * steps;
  float q = (floor(f) + smoothstep(0.42, 0.58, fract(f))) / steps;
  vec3 flat_ = clamp(c * (q + 0.06) / max(l, 0.02), 0.0, 1.0);
  flat_ = clamp(mix(vec3(luma(flat_)), flat_, 1.25), 0.0, 1.0);
  float d = at(u_near, p, 0.0).r - 0.99 * at(u_far, p, 0.0).r;
  float line = smoothstep(-0.004, -0.02, d);
  o = vec4(flat_ * (1.0 - line), 1.0);
}`;

/** Comic print: four inks (cyan, magenta, yellow, black) as dots in screens at their print angles, on white paper. */
const COMIC = `uniform float u_s;
uniform sampler2D u_soft;
// Black only where it's dark (as printers do it), the three colours making the rest.
vec4 cmyk(vec3 c) {
  float k = max(0.0, (1.0 - max(c.r, max(c.g, c.b)) - 0.35) / 0.65);
  return k > 0.999 ? vec4(0, 0, 0, 1) : vec4(clamp((1.0 - c - k) / (1.0 - k), 0.0, 1.0), k);
}
// How much of this pixel the ink's dots cover: the nearest four cells (a big dot reaches past its own).
float cover(vec2 p, float angle, int ink) {
  mat2 r = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec2 q = r * p;
  vec2 base = floor(q / u_s - 0.5);
  float most = 0.0;
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = (base + vec2(i, j) + 0.5) * u_s;
    float amount = cmyk(at(u_soft, transpose(r) * c, 0.0))[ink];
    // A dot covering as much of its cell as there's ink, just filling it at full.
    float radius = u_s * sqrt(amount / 3.14159) * (1.0 + 0.25 * amount);
    most = max(most, clamp(radius - length(q - c) + 0.5, 0.0, 1.0));
  }
  return most;
}
void main() {
  vec2 p = here();
  vec3 c = vec3(1.0);
  c *= mix(vec3(1.0), vec3(0.0, 0.68, 0.94), cover(p, 0.2617994, 0));
  c *= mix(vec3(1.0), vec3(0.93, 0.0, 0.55), cover(p, 1.3089969, 1));
  c *= mix(vec3(1.0), vec3(1.0, 0.95, 0.0), cover(p, 0.0, 2));
  c *= mix(vec3(1.0), vec3(0.12), cover(p, 0.7853982, 3));
  o = vec4(c, 1.0);
}`;

/** See-through parts filled with the colours nearest them (a blur's colour, made solid), so no effect mixes in black. */
const PAD = `uniform sampler2D u_pad;
void main() {
  vec2 p = here();
  vec4 c = textureLod(u_img, p / u_size, 0.0);
  o = vec4(mix(at(u_pad, p, 0.0), c.rgb, c.a), 1.0);
}`;

/** Pop art: the photo four times in a 2 x 2 grid, each in three flat tones of its own loud colours. */
const POP = `const vec3 PAL[12] = vec3[12](
  vec3(0.106, 0.078, 0.392), vec3(1.0, 0.180, 0.533), vec3(1.0, 0.910, 0.102),
  vec3(0.239, 0.0, 0.4), vec3(1.0, 0.478, 0.0), vec3(0.137, 0.898, 1.0),
  vec3(0.69, 0.0, 0.125), vec3(0.0, 0.784, 0.325), vec3(1.0, 0.953, 0.69),
  vec3(0.0, 0.0, 0.0), vec3(0.0, 0.702, 1.0), vec3(1.0, 0.302, 0.824));
uniform float u_mean;
uniform sampler2D u_soft;
void main() {
  vec2 p = here();
  vec2 half_ = u_size * 0.5;
  vec2 cell = step(half_, p);
  vec2 local = (p - cell * half_) * 2.0;
  float mean = u_mean;
  float l = luma(at(u_soft, local, 1.0));
  int k = 3 * int(cell.x + 2.0 * cell.y);
  float aa = 0.012;
  vec3 c = mix(PAL[k], PAL[k + 1], smoothstep(mean - 0.12 - aa, mean - 0.12 + aa, l));
  c = mix(c, PAL[k + 2], smoothstep(mean + 0.12 - aa, mean + 0.12 + aa, l));
  o = vec4(c, 1.0);
}`;

function program(g: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const kept = programs.get(fragment);
  if (kept) return kept;
  const made = g.createProgram()!;
  for (const [type, source] of [
    [g.VERTEX_SHADER, VERTEX],
    [g.FRAGMENT_SHADER, HEAD + fragment],
  ] as const) {
    const shader = g.createShader(type)!;
    g.shaderSource(shader, source);
    g.compileShader(shader);
    if (!g.getShaderParameter(shader, g.COMPILE_STATUS)) throw new Error(`An effect couldn't be drawn: ${g.getShaderInfoLog(shader)}`);
    g.attachShader(made, shader);
  }
  g.bindAttribLocation(made, 0, "a");
  g.linkProgram(made);
  if (!g.getProgramParameter(made, g.LINK_STATUS)) throw new Error(`An effect couldn't be drawn: ${g.getProgramInfoLog(made)}`);
  programs.set(fragment, made);
  return made;
}

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  [c.width, c.height] = [width, height];
  return c;
}

/** `fragment` run over a drawing `img`'s size, with `more` pictures as samplers of their own: a new canvas. */
function run(fragment: string, img: HTMLCanvasElement, numbers: Record<string, number> = {}, more: Record<string, HTMLCanvasElement> = {}): HTMLCanvasElement {
  const g = context();
  const { width: w, height: h } = img;
  // Drawn in pieces: the browser shrinks a bigger WebGL drawing, and one big job can keep the graphics card busy long
  // enough for Windows to reset it.
  const PIECE = 2048;
  const [pw, ph] = [Math.min(w, PIECE), Math.min(h, PIECE)];
  [g.canvas.width, g.canvas.height] = [pw, ph];
  g.viewport(0, 0, pw, ph);
  const p = program(g, fragment);
  g.useProgram(p);
  const textures = Object.entries({ u_img: img, ...more }).map(([name, source], unit) => {
    const t = g.createTexture();
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(g.TEXTURE_2D, t);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
    g.generateMipmap(g.TEXTURE_2D);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.uniform1i(g.getUniformLocation(p, name), unit);
    return t;
  });
  g.uniform2f(g.getUniformLocation(p, "u_size"), w, h);
  for (const [name, value] of Object.entries(numbers)) g.uniform1f(g.getUniformLocation(p, name), value);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const out = canvas(w, h);
  const octx = out.getContext("2d")!;
  const piece = g.getUniformLocation(p, "u_piece");
  for (let y = 0; y < h; y += ph) {
    for (let x = 0; x < w; x += pw) {
      g.uniform3f(piece, x, y, ph);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      const [cw, ch] = [Math.min(pw, w - x), Math.min(ph, h - y)];
      octx.drawImage(g.canvas, 0, 0, cw, ch, x, y, cw, ch);
    }
  }
  for (const t of textures) g.deleteTexture(t);
  return out;
}

/** `img` through a canvas filter (CSS functions, in this drawing's own pixels): a new canvas. */
function filtered(img: HTMLCanvasElement, filter: string): HTMLCanvasElement {
  const out = canvas(img.width, img.height);
  const ctx = out.getContext("2d")!;
  ctx.filter = filter;
  ctx.drawImage(img, 0, 0);
  return out;
}

/** An artistic effect's look for `picture` (layerFx.ts `isArt`), solid, `picture`'s size. */
export function artPicture(picture: HTMLCanvasElement, f: LayerFx): HTMLCanvasElement {
  const g = context();
  const max = g.getParameter(g.MAX_TEXTURE_SIZE) as number;
  // shortcut: a layer bigger than the graphics card's biggest picture is drawn smaller and grown back (softer).
  if (Math.max(picture.width, picture.height) > max) {
    const k = max / Math.max(picture.width, picture.height);
    const small = canvas(Math.round(picture.width * k), Math.round(picture.height * k));
    small.getContext("2d")!.drawImage(picture, 0, 0, small.width, small.height);
    const done = artPicture(small, f);
    const big = canvas(picture.width, picture.height);
    big.getContext("2d")!.drawImage(done, 0, 0, big.width, big.height);
    return big;
  }
  const w = picture.width;
  const input = run(PAD, picture, {}, { u_pad: filtered(picture, `blur(${(0.02 * w).toFixed(2)}px)`) });
  const size = f.size;
  if (f.kind === "oil") {
    const r = (0.003 + 0.012 * size) * w;
    return run(OIL, input, { u_r: r });
  }
  if (f.kind === "watercolour") {
    const r = (0.003 + 0.01 * size) * w;
    return run(PAPER, run(WASH, input, { u_r: r }), { u_r: r });
  }
  if (f.kind === "sketch") {
    // At least a pixel, or a tile-sized drawing has no lines.
    const blur = filtered(input, `grayscale(1) invert(1) blur(${Math.max(1, (0.001 + 0.006 * size) * w).toFixed(2)}px)`);
    return run(SKETCH, input, { u_tint: f.tint ?? 0 }, { u_blur: blur });
  }
  if (f.kind === "cartoon") {
    const smooth = run(WASH, input, { u_r: 0.004 * w });
    const sigma = (0.0006 + 0.0025 * size) * w;
    const grey = filtered(smooth, "grayscale(1)");
    return run(CARTOON, smooth, {}, { u_near: filtered(grey, `blur(${sigma.toFixed(2)}px)`), u_far: filtered(grey, `blur(${(1.6 * sigma).toFixed(2)}px)`) });
  }
  // Comic print and pop art read a blurred copy (a cell's average colour; smooth tones), blurred by a share of the
  // width so every size reads the same.
  if (f.kind === "comic") {
    const s = Math.max(2, (0.003 + 0.017 * size) * w);
    return run(COMIC, input, { u_s: s }, { u_soft: filtered(input, `blur(${(0.4 * s).toFixed(2)}px)`) });
  }
  return run(POP, input, { u_mean: meanBrightness(input) }, { u_soft: filtered(input, `blur(${(0.004 * w).toFixed(2)}px)`) });
}

/** How bright `img` is on average, 0-1 (from a small copy, so any size gives the same). */
function meanBrightness(img: HTMLCanvasElement): number {
  const small = canvas(32, 32);
  const ctx = small.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, 32, 32);
  const px = ctx.getImageData(0, 0, 32, 32).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  return sum / (255 * 32 * 32);
}
