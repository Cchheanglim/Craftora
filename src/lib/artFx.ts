/**
 * The Image editor's artistic layer effects (layerFx.ts, group "art"): drawn by the graphics card (WebGL 2), the same
 * code for the screen (Preview `DrawnPicture`) and the saved picture (compose.ts `drawnFx`), every length a share of
 * the layer's width so a look is the same at any size. Each returns its look, solid; compose.ts mixes it in by Amount
 * and keeps the layer's own pixels.
 */
import { GLASS_LINES, NEON_COLOUR, type LayerFx, type PixelPalette } from "../project/layerFx";

let gl: WebGL2RenderingContext | null = null;
const programs = new Map<string, WebGLProgram>();
/** The canvases made while `artPicture` draws a look (emptied when it's done). */
let scratch: HTMLCanvasElement[] | undefined;

export function context(): WebGL2RenderingContext {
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
// The way shapes run round p (the smoothed structure tensor's soft direction, xy) and how clearly (z, 0 to 1), looked at
// over about r px.
vec3 flow(sampler2D t, vec2 p, float r) {
  float s = max(1.0, r * 0.25), lod = max(0.0, log2(s));
  float E = 0.0, F = 0.0, G = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 q = p + vec2(float(i), float(j)) * r * 0.4;
    float gx = luma(at(t, q + vec2(s, 0), lod)) - luma(at(t, q - vec2(s, 0), lod));
    float gy = luma(at(t, q + vec2(0, s), lod)) - luma(at(t, q - vec2(0, s), lod));
    float w = exp(-0.25 * float(i * i + j * j));
    E += w * gx * gx; F += w * gx * gy; G += w * gy * gy;
  }
  float d = sqrt((E - G) * (E - G) + 4.0 * F * F);
  float l1 = 0.5 * (E + G + d), l2 = 0.5 * (E + G - d);
  vec2 dir = vec2(l1 - E, -F);
  dir = dot(dir, dir) > 1e-14 ? normalize(dir) : vec2(1.0, 0.0);
  return vec3(dir, l1 + l2 > 1e-9 ? (l1 - l2) / (l1 + l2) : 0.0);
}
vec2 hash2(vec2 q) { return vec2(hash(q), hash(q + vec2(19.19, 7.31))); }
// Uneven cells about s px across (a seed in each square of a grid, moved up to \`jitter\` of a square): the middle of
// the cell p is in (xy, px) and how far p is from that cell's edge (z, px); \`id\` names the cell (the same at any size).
vec3 cells(vec2 p, float s, float jitter, out vec2 id) {
  vec2 g = floor(p / s), f = p / s - g;
  vec2 best = vec2(0), near = vec2(0);
  float d1 = 1e9;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = vec2(float(i), float(j));
    vec2 r = c + 0.5 + jitter * (hash2(g + c) - 0.5) - f;
    if (dot(r, r) < d1) { d1 = dot(r, r); best = r; near = c; }
  }
  float edge = 1e9;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 c = near + vec2(float(i), float(j));
    vec2 r = c + 0.5 + jitter * (hash2(g + c) - 0.5) - f;
    vec2 d = r - best;
    if (dot(d, d) > 1e-6) edge = min(edge, dot(0.5 * (best + r), normalize(d)));
  }
  id = g + near;
  return vec3(p + best * s, edge * s);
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
  vec3 f = flow(u_img, p, r);
  vec2 t = f.xy;
  float an = f.z;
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

/** The least solid pixel of each 16 x 16 block (`seeThrough`). */
const LEAST = `void main() {
  ivec2 from = ivec2(gl_FragCoord.xy) * 16, last = textureSize(u_img, 0) - 1;
  float a = 1.0;
  for (int j = 0; j < 16; j++) for (int i = 0; i < 16; i++) a = min(a, texelFetch(u_img, min(from + ivec2(i, j), last), 0).a);
  o = vec4(a);
}`;

/** Pop art: the photo four times in a 2 x 2 grid, each in three flat tones of its own loud colours. */
const POP = `const vec3 PAL[12] = vec3[12](
  vec3(0.106, 0.078, 0.392), vec3(1.0, 0.180, 0.533), vec3(1.0, 0.910, 0.102),
  vec3(0.239, 0.0, 0.4), vec3(1.0, 0.478, 0.0), vec3(0.137, 0.898, 1.0),
  vec3(0.69, 0.0, 0.125), vec3(0.0, 0.784, 0.325), vec3(1.0, 0.953, 0.69),
  vec3(0.0, 0.0, 0.0), vec3(0.0, 0.702, 1.0), vec3(1.0, 0.302, 0.824));
uniform float u_mean;
void main() {
  vec2 p = here();
  vec2 half_ = u_size * 0.5;
  vec2 cell = step(half_, p);
  vec2 local = (p - cell * half_) * 2.0;
  float mean = u_mean;
  float l = luma(at(u_img, local, 1.0));
  int k = 3 * int(cell.x + 2.0 * cell.y);
  float aa = 0.012;
  vec3 c = mix(PAL[k], PAL[k + 1], smoothstep(mean - 0.12 - aa, mean - 0.12 + aa, l));
  c = mix(c, PAL[k + 2], smoothstep(mean + 0.12 - aa, mean + 0.12 + aa, l));
  o = vec4(c, 1.0);
}`;

/**
 * Charcoal: soft diagonal strokes building up the dark parts, darker lines along the shapes' edges (two blurs of it
 * differ), caught on the paper's rough tooth; black, or in the photo's colours by Colour.
 */
const CHARCOAL = `uniform sampler2D u_near;
uniform sampler2D u_far;
uniform float u_r;
uniform float u_tint;
void main() {
  vec2 p = here();
  vec3 c = at(u_img, p, 0.0);
  float l = at(u_near, p, 0.0).r;
  // Strokes: noise stretched along the stroke, two passes at slightly different slants.
  mat2 a = mat2(0.7071, -0.7071, 0.7071, 0.7071), b = mat2(0.8660, -0.5, 0.5, 0.8660);
  vec2 q1 = a * p, q2 = b * p;
  float stroke = 0.6 * noise(vec2(q1.x / (u_r * 0.09), q1.y / (u_r * 1.2))) + 0.4 * noise(vec2(q2.x / (u_r * 0.05), q2.y / (u_r * 0.7)) + 31.7);
  float dark = smoothstep(0.12, 0.92, 1.0 - l);
  float edge = smoothstep(0.006, 0.07, at(u_far, p, 0.0).r - l);
  float press = clamp(dark * (0.75 + 0.6 * (stroke - 0.5)) + 0.6 * edge, 0.0, 1.0);
  // The paper's tooth: charcoal sits on the bumps first and fills the dips only where pressed hard.
  float fine = min(600.0, u_size.x / 1.2);
  float tooth = 0.65 * noise(p / u_size.x * fine) + 0.35 * noise(p / u_size.x * fine * 0.3 + 7.1);
  float ink = clamp(0.45 * press + 0.65 * smoothstep(tooth - 0.3, tooth + 0.1, press) * press, 0.0, 1.0);
  vec3 paper = vec3(0.95, 0.94, 0.91);
  vec3 grey = mix(paper, vec3(0.08, 0.08, 0.09), ink);
  vec3 deep = clamp(mix(vec3(luma(c)), c, 1.3), 0.0, 1.0) * 0.42;
  vec3 coloured = mix(mix(paper, c, 0.18), deep, ink);
  o = vec4(mix(grey, coloured, u_tint), 1.0);
}`;

/**
 * The way shapes run round each pixel, for strokes to follow: (cos 2a, sin 2a) x how clearly, as 0-1 (a doubled angle,
 * so a blur of it averages directions that point opposite ways).
 */
const FLOWMAP = `uniform float u_r;
void main() {
  vec3 f = flow(u_img, here(), u_r);
  o = vec4(0.5 + 0.5 * f.z * vec2(f.x * f.x - f.y * f.y, 2.0 * f.x * f.y), 0.5, 1.0);
}`;

/**
 * Soft chalk pastel: a light first layer rubbed into the paper, then two layers of short strokes, each one shade of the
 * photo where it starts, laid along the shapes (diagonal where nothing's clear), the chalk dragging in lines and
 * skipping over the paper's tooth.
 */
const PASTEL = `uniform sampler2D u_soft;
uniform sampler2D u_flow;
uniform float u_r;
vec2 strokeDir(vec2 c, float h) {
  vec2 v = at(u_flow, c, 0.0).xy * 2.0 - 1.0 + vec2(0.0, -0.12);
  float a = 0.5 * atan(v.y, v.x) + (h - 0.5) * 0.5;
  return vec2(cos(a), sin(a));
}
void main() {
  vec2 p = here();
  float g = u_r / 1.6;
  float fine = min(700.0, u_size.x / 1.5);
  float tooth = 0.6 * noise(p / u_size.x * fine) + 0.4 * noise(p / u_size.x * fine * 0.35 + 3.3);
  vec3 paper = vec3(0.96, 0.94, 0.9);
  vec3 c = mix(paper, mix(at(u_soft, p, 0.0), paper, 0.15), 0.55 + 0.4 * tooth);
  for (int layer = 0; layer < 2; layer++) {
    vec2 shift = float(layer) * vec2(0.5, 0.37) * g;
    vec2 base = floor((p - shift) / g);
    float top = -1.0, press = 0.0;
    vec3 col = vec3(0.0);
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      vec2 id = cell + float(layer) * 131.0;
      vec2 mid = shift + (cell + 0.5 + 0.8 * (hash2(id) - 0.5)) * g;
      vec2 t = strokeDir(mid, hash(id + 3.1));
      vec2 d = p - mid;
      float u = dot(d, t), v = dot(d, vec2(-t.y, t.x));
      float len = g * (0.75 + 0.4 * hash(id + 5.3)), wid = g * (0.17 + 0.08 * hash(id + 7.7));
      // Squarish ends, rounded sides.
      float k = sqrt(pow(abs(u) / len, 4.0) + (v / wid) * (v / wid));
      float order = hash(id + 9.9);
      if (k < 1.0 && order > top) {
        top = order;
        float streak = noise(vec2(u / (g * 0.9), v / (g * 0.035)) + id * 0.37);
        press = (1.0 - smoothstep(0.5, 1.0, k)) * (0.62 + 0.8 * (streak - 0.5));
        col = mix(at(u_soft, mid, 0.0), vec3(1.0), 0.05) * (0.93 + 0.14 * hash(id + 11.3));
      }
    }
    if (top >= 0.0) c = mix(c, col, smoothstep(tooth - 0.12, tooth + 0.1, press));
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

/**
 * Stained glass: uneven pieces, each in its part of the photo's colour made richer, the light through it brighter in the
 * middle with a slow ripple in the glass; rounded lead in the line colour between them, lighter along its top.
 */
const GLASS = `uniform sampler2D u_soft;
uniform float u_s;
uniform float u_lr;
uniform float u_lg;
uniform float u_lb;
void main() {
  vec2 p = here();
  vec2 id;
  vec3 v = cells(p, u_s, 0.85, id);
  float edge = v.z;
  vec3 c = at(u_soft, v.xy, 0.0);
  c = clamp(mix(vec3(luma(c)), c, 1.5), 0.0, 1.0);
  float inner = clamp(edge / (u_s * 0.45), 0.0, 1.0);
  vec2 q = p / u_s;
  float ripple = 0.6 * noise(q * 2.5 + hash(id) * 40.0) + 0.4 * noise(q * 8.0);
  c *= 0.74 + 0.36 * sqrt(inner) + 0.16 * (ripple - 0.5);
  float half_ = max(1.0, u_s * 0.055);
  // Glass meeting the lead sits in its shadow.
  c *= 0.78 + 0.22 * smoothstep(half_, half_ * 2.6, edge);
  float top = clamp(1.0 - edge / half_, 0.0, 1.0);
  vec3 line = mix(vec3(u_lr, u_lg, u_lb), vec3(1.0), 0.3 * top * top) * (0.82 + 0.18 * top);
  o = vec4(clamp(mix(line, c, smoothstep(half_ - 0.75, half_ + 0.75, edge)), 0.0, 1.0), 1.0);
}`;

/**
 * Mosaic: square tiles in rows or uneven stones, each the colour of its part of the photo and a little different,
 * their edges rounded (lit from the top left), set in grout.
 */
const MOSAIC = `uniform sampler2D u_soft;
uniform float u_s;
uniform float u_stones;
void main() {
  vec2 p = here();
  vec2 mid, out_, id;
  float edge, gap;
  if (u_stones > 0.5) {
    vec3 v = cells(p, u_s, 0.75, id);
    mid = v.xy;
    // Stones aren't cut straight.
    edge = v.z + (noise(p / u_s * 3.0) - 0.5) * u_s * 0.14;
    out_ = normalize(p - mid + 1e-4);
    gap = u_s * 0.1;
  } else {
    id = floor(p / u_s);
    mid = (id + 0.5) * u_s;
    vec2 d = p - mid;
    edge = u_s * 0.5 - max(abs(d.x), abs(d.y));
    out_ = abs(d.x) > abs(d.y) ? vec2(sign(d.x), 0.0) : vec2(0.0, sign(d.y));
    gap = u_s * 0.08;
  }
  vec3 c = at(u_soft, mid, 0.0) * (0.92 + 0.16 * hash(id));
  float g = max(0.5, gap * 0.5);
  float bevel = 1.0 - smoothstep(g, g + u_s * 0.16, edge);
  c *= 1.0 + 0.3 * bevel * dot(out_, vec2(-0.7071, -0.7071));
  vec3 grout = vec3(0.79, 0.77, 0.73) * (0.93 + 0.1 * noise(p / u_s * 6.0));
  o = vec4(clamp(mix(grout, c, smoothstep(g - 0.75, g + 0.75, edge)), 0.0, 1.0), 1.0);
}`;

/**
 * A palette's colours (one pixel each in `u_pal`, `u_count` of them) and the one nearest a colour: by brightness alone
 * for a set of shades of one colour (`u_mono`).
 */
const PALETTE = `uniform sampler2D u_pal;
uniform float u_count;
uniform float u_mono;
vec3 nearest(vec3 c) {
  vec3 best = vec3(0.0);
  float d = 1e9;
  for (int i = 0; i < 32; i++) {
    if (float(i) >= u_count) break;
    vec3 q = texelFetch(u_pal, ivec2(i, 0), 0).rgb;
    vec3 e = c - q;
    float di = u_mono > 0.5 ? abs(luma(c) - luma(q)) : dot(e * e, vec3(0.3, 0.59, 0.11));
    if (di < d) { d = di; best = q; }
  }
  return best;
}
`;

/**
 * Crosshatch: an engraver's lines, one way in the light parts, crossed a second and a third way as it darkens, each
 * thicker the darker it is, with fine outlines; ink on paper.
 */
const CROSSHATCH = `uniform sampler2D u_soft;
uniform sampler2D u_near;
uniform sampler2D u_far;
uniform float u_s;
// How much ink lines at a radians put at p, each as wide as the darkness d (0-1) asks, wavering a little.
float lines(vec2 p, float a, float d) {
  vec2 n = vec2(-sin(a), cos(a));
  float v = dot(p, n) / u_s + 0.25 * (noise(p / (u_s * 7.0) + a * 10.0) - 0.5);
  float half_ = 0.5 * d * u_s;
  float dist = abs(fract(v) - 0.5) * u_s;
  return clamp(half_ + 0.5 - dist, 0.0, 1.0) * clamp(2.0 * half_, 0.0, 1.0);
}
void main() {
  vec2 p = here();
  float dark = 1.0 - luma(at(u_soft, p, 0.0));
  float ink = lines(p, 0.7853982, smoothstep(0.08, 0.75, dark));
  ink = max(ink, lines(p, -0.7853982, smoothstep(0.38, 0.95, dark)));
  ink = max(ink, lines(p, 0.0, 0.8 * smoothstep(0.62, 1.0, dark)));
  ink = max(ink, smoothstep(0.006, 0.05, at(u_far, p, 0.0).r - at(u_near, p, 0.0).r));
  o = vec4(mix(vec3(0.97, 0.95, 0.9), vec3(0.09, 0.08, 0.1), ink), 1.0);
}`;

/**
 * Ink wash: black ink in a few soft washes from pale grey to black (bled a little at their edges), brush lines along
 * the strongest edges that break up where the brush ran dry, on fibrous rice paper; the light parts left bare.
 */
const INKWASH = `uniform sampler2D u_wash;
uniform sampler2D u_near;
uniform sampler2D u_far;
uniform float u_r;
void main() {
  vec2 p = here();
  vec2 q = p / u_size.x;
  vec2 wob = (vec2(noise(q * 35.0), noise(q * 35.0 + 9.1)) - 0.5) * u_r * 2.5;
  float dark = smoothstep(0.3, 0.97, 1.0 - luma(at(u_wash, p + wob, 0.0)));
  float f = dark * 3.0;
  float tone = (floor(f) + smoothstep(0.2, 0.8, fract(f))) / 3.0;
  // The ink never lies quite even in a wash.
  tone *= 0.85 + 0.3 * noise(q * 12.0);
  float edge = smoothstep(0.008, 0.06, at(u_far, p, 0.0).r - at(u_near, p, 0.0).r);
  float dry = smoothstep(0.25, 0.6, noise(q * vec2(300.0, 60.0)));
  float fibre = 0.5 * noise(q * vec2(900.0, 140.0)) + 0.5 * noise(q * 220.0);
  float ink = clamp(tone * 0.82 + edge * (0.5 + 0.5 * dry), 0.0, 1.0) * (0.9 + 0.2 * fibre);
  vec3 paper = vec3(0.95, 0.93, 0.87) * (0.97 + 0.04 * fibre);
  o = vec4(mix(paper, vec3(0.07, 0.07, 0.08), clamp(ink, 0.0, 1.0)), 1.0);
}`;

/**
 * Woodcut: a block printed in black, cut away in wavering lines across it (the wood left between them prints: thin
 * ridges where it's light, merging into solid black where it's dark, rough-edged as a gouge leaves them), bold
 * outlines, uneven inking; under the black, flat colour from the photo by Colour, on cream paper.
 */
const WOODCUT = `uniform sampler2D u_soft;
uniform sampler2D u_near;
uniform sampler2D u_far;
uniform float u_s;
uniform float u_tint;
void main() {
  vec2 p = here();
  vec3 c = at(u_soft, p, 0.0);
  float dark = smoothstep(0.2, 0.95, 1.0 - luma(c));
  vec2 q = p / u_s;
  float v = q.y + 1.6 * noise(q * vec2(0.07, 0.12));
  float half_ = 0.5 * dark + 0.12 * (noise(q * vec2(1.5, 4.0)) - 0.5) * (1.0 - dark);
  float ink = clamp((half_ - abs(fract(v) - 0.5)) * u_s + 0.5, 0.0, 1.0) * smoothstep(0.03, 0.08, dark);
  ink = max(ink, smoothstep(0.006, 0.05, at(u_far, p, 0.0).r - at(u_near, p, 0.0).r));
  vec2 r = p / u_size.x;
  ink *= 1.0 - 0.6 * smoothstep(0.72, 0.8, noise(r * 260.0));
  vec3 paper = vec3(0.95, 0.92, 0.84);
  // Each part's own colour, in a few steps of brightness.
  float l = luma(c);
  vec3 flat_ = clamp(c * ((floor(l * 4.0) + 0.6) / 4.0) / max(l, 0.02), 0.0, 1.0);
  vec3 under = mix(paper, paper * mix(vec3(1.0), flat_, 0.85), u_tint);
  o = vec4(mix(under, vec3(0.08, 0.07, 0.07), clamp(ink, 0.0, 1.0)), 1.0);
}`;

/**
 * Pointillism: the picture in small round dabs of pure colour, three layers of them, each dab the photo's colour where
 * it sits made richer and turned a little in hue or lightness, the canvas showing between.
 */
const POINTILLISM = `uniform sampler2D u_soft;
uniform float u_s;
vec3 hueTurn(vec3 c, float a) {
  mat3 yiq = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
  mat3 rgb = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
  vec3 y = yiq * c;
  y.yz = mat2(cos(a), sin(a), -sin(a), cos(a)) * y.yz;
  return rgb * y;
}
void main() {
  vec2 p = here();
  vec3 c = vec3(0.96, 0.94, 0.89);
  for (int layer = 0; layer < 3; layer++) {
    vec2 shift = float(layer) * vec2(0.37, 0.61) * u_s;
    vec2 base = floor((p - shift) / u_s);
    float top = -1.0, cover = 0.0;
    vec3 col = vec3(0.0);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      vec2 id = cell + float(layer) * 97.0;
      vec2 mid = shift + (cell + 0.5 + 0.7 * (hash2(id) - 0.5)) * u_s;
      float r = u_s * (0.4 + 0.14 * hash(id + 4.2));
      float k = clamp(r - length(p - mid) + 0.5, 0.0, 1.0);
      float order = hash(id + 8.8);
      if (k > 0.0 && order > top) {
        top = order;
        cover = k;
        vec3 dab = at(u_soft, mid, 0.0);
        dab = clamp(mix(vec3(luma(dab)), dab, 1.6), 0.0, 1.0);
        col = hueTurn(dab, (hash(id + 2.7) - 0.5) * 0.9) * (0.9 + 0.2 * hash(id + 6.1));
      }
    }
    if (top >= 0.0) c = mix(c, clamp(col, 0.0, 1.0), cover);
  }
  o = vec4(c, 1.0);
}`;

/** Neon lines, first part: the outlines (where the brightness changes most), in their colour, on black. */
const NEONLINES = `uniform sampler2D u_soft;
uniform sampler2D u_near;
uniform float u_e;
uniform float u_tint;
uniform float u_nr;
uniform float u_ng;
uniform float u_nb;
void main() {
  vec2 p = here();
  float gx = at(u_near, p + vec2(u_e, 0.0), 0.0).r - at(u_near, p - vec2(u_e, 0.0), 0.0).r;
  float gy = at(u_near, p + vec2(0.0, u_e), 0.0).r - at(u_near, p - vec2(0.0, u_e), 0.0).r;
  float line = smoothstep(0.08, 0.22, length(vec2(gx, gy)));
  vec3 c = at(u_soft, p, 0.0);
  c = c / max(max(c.r, max(c.g, c.b)), 0.05);
  c = clamp(mix(vec3(luma(c)), c, 1.6), 0.0, 1.0);
  o = vec4(mix(vec3(u_nr, u_ng, u_nb), c, u_tint) * line, 1.0);
}`;
/** Neon lines: the tubes white-hot in the middle, a glow and a wider haze round them, over the photo all but dark. */
const NEON = `uniform sampler2D u_lines;
uniform sampler2D u_glow;
uniform sampler2D u_haze;
void main() {
  vec2 p = here();
  vec3 l = at(u_lines, p, 0.0);
  vec3 c = at(u_img, p, 0.0) * 0.07 + vec3(0.01, 0.01, 0.02);
  c += at(u_haze, p, 0.0) * 1.6 + at(u_glow, p, 0.0) * 1.8 + l * 0.9 + vec3(luma(l)) * 0.7;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Low poly: the picture rebuilt from flat triangles (a jittered grid, each square cut one way or the other). */
const LOWPOLY = `uniform sampler2D u_soft;
uniform float u_s;
vec2 pt(vec2 g) { return g + 0.5 + 0.7 * (hash2(g) - 0.5); }
float side(vec2 p, vec2 a, vec2 b) { vec2 e = b - a, d = p - a; return e.x * d.y - e.y * d.x; }
bool inTri(vec2 p, vec2 a, vec2 b, vec2 c) {
  float s1 = side(p, a, b), s2 = side(p, b, c), s3 = side(p, c, a);
  return (s1 >= -1e-4 && s2 >= -1e-4 && s3 >= -1e-4) || (s1 <= 1e-4 && s2 <= 1e-4 && s3 <= 1e-4);
}
void main() {
  vec2 x = here() / u_s;
  vec2 base = floor(x - 0.5);
  vec2 centre = x;
  float id = 0.0;
  bool found = false;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (found) continue;
    vec2 g = base + vec2(float(i), float(j));
    vec2 a = pt(g), b = pt(g + vec2(1.0, 0.0)), c = pt(g + vec2(0.0, 1.0)), d = pt(g + vec2(1.0, 1.0));
    bool flip = hash(g + 7.3) > 0.5;
    vec2 t1c = flip ? c : d, t2a = flip ? b : a;
    if (inTri(x, a, b, t1c)) { centre = (a + b + t1c) / 3.0; id = hash(g + 1.7); found = true; }
    else if (inTri(x, t2a, d, c)) { centre = (t2a + d + c) / 3.0; id = hash(g + 4.9); found = true; }
  }
  o = vec4(clamp(at(u_soft, centre * u_s, 0.0) * (0.95 + 0.1 * id), 0.0, 1.0), 1.0);
}`;

/** Pixel art: big square pixels, each its part of the photo, in the palette's colours, with a little ordered dither. */
const PIXEL =
  PALETTE +
  `uniform sampler2D u_soft;
uniform float u_s;
uniform float u_spread;
const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
void main() {
  vec2 cell = floor(here() / u_s);
  vec3 c = at(u_soft, (cell + 0.5) * u_s, 0.0);
  ivec2 b = ivec2(mod(cell, 4.0));
  o = vec4(nearest(c + (BAYER[b.y * 4 + b.x] / 16.0 - 0.47) * u_spread), 1.0);
}`;

/**
 * Cross-stitch: every square an X of thread in the nearest of the photo's thread colours, the top arm over the bottom
 * one, each a round twisted thread; even-weave cream cloth with a hole at each square's corner.
 */
const STITCH =
  PALETTE +
  `uniform sampler2D u_soft;
uniform float u_s;
// One arm of the X along dir: its cover and its shade at f (0-1 across the square).
vec2 arm(vec2 f, vec2 dir) {
  vec2 d = f - 0.5;
  float along = dot(d, dir), across = dot(d, vec2(-dir.y, dir.x));
  float w = 0.23, aa = 1.0 / u_s;
  float cover = (1.0 - smoothstep(w - aa, w + aa, abs(across))) * (1.0 - smoothstep(0.6 - aa, 0.6 + aa, abs(along)));
  // Round, twisted, and darker at its ends, where it goes down into the holes.
  float shade = 0.72 + 0.32 * (1.0 - pow(abs(across) / w, 2.0)) + 0.07 * sin((2.0 * along + across) / w * 3.0);
  shade *= 1.0 - 0.3 * smoothstep(0.4, 0.6, abs(along));
  return vec2(cover, shade);
}
void main() {
  vec2 p = here();
  vec2 cell = floor(p / u_s), f = p / u_s - cell;
  vec3 thread = nearest(at(u_soft, (cell + 0.5) * u_s, 0.0));
  vec2 k = min(f, 1.0 - f);
  float hole = 1.0 - smoothstep(0.08, 0.14, length(k));
  vec2 weave = abs(fract(f * 3.0) - 0.5);
  vec3 c = vec3(0.93, 0.9, 0.82) * (0.94 + 0.12 * max(weave.x, weave.y)) * (1.0 - 0.35 * hole);
  vec2 under = arm(f, vec2(0.7071, 0.7071));
  c = mix(c, thread * under.y * 0.92, under.x);
  vec2 over = arm(f, vec2(0.7071, -0.7071));
  c = mix(c, thread * over.y, over.x);
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

export function program(g: WebGL2RenderingContext, fragment: string): WebGLProgram {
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
  scratch?.push(c);
  return c;
}

/** The photo a look is made of, sent to the graphics card once for every step that reads it (`seeThrough`). */
let sent: { picture: HTMLCanvasElement; texture: WebGLTexture } | undefined;

/** `source` on the graphics card as texture `unit`, with its smaller copies when it's read at a lod over 0 (`smaller`). */
function texture(g: WebGL2RenderingContext, unit: number, source: HTMLCanvasElement, smaller: boolean): WebGLTexture {
  const t = g.createTexture();
  g.activeTexture(g.TEXTURE0 + unit);
  g.bindTexture(g.TEXTURE_2D, t);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
  if (smaller) g.generateMipmap(g.TEXTURE_2D);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, smaller ? g.LINEAR_MIPMAP_LINEAR : g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
  return t;
}

/** `fragment` run over a drawing `img`'s size, with `more` pictures as samplers of their own (read at lod 0 only): a new canvas. */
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
    // Many looks read only blurred copies: what the shader doesn't use isn't sent (0.1 to 0.2 s each at 24 megapixels).
    const at = g.getUniformLocation(p, name);
    if (!at) return null;
    g.uniform1i(at, unit);
    if (source !== sent?.picture) return texture(g, unit, source, name === "u_img");
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(g.TEXTURE_2D, sent.texture);
    return null;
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

/** Whether any pixel of `img` is see-through: looked at on the graphics card (reading a big photo back is slow), where it stays (`sent`). */
function seeThrough(img: HTMLCanvasElement): boolean {
  const g = context();
  const [w, h] = [Math.ceil(img.width / 16), Math.ceil(img.height / 16)];
  [g.canvas.width, g.canvas.height] = [w, h];
  g.viewport(0, 0, w, h);
  g.useProgram(program(g, LEAST));
  sent = { picture: img, texture: texture(g, 0, img, true) };
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(w * h * 4);
  g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px);
  return px.some((v) => v < 255);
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
  // A look makes 5-8 full-size scratch canvases (160 MB each at 8000x5000): emptied here rather than whenever the
  // browser cleans up, and the WebGL drawing (up to 2048 px square) shrunk back.
  scratch = [];
  let out: HTMLCanvasElement | undefined;
  try {
    return (out = drawLook(picture, f));
  } finally {
    for (const c of scratch) if (c !== out) [c.width, c.height] = [0, 0];
    scratch = undefined;
    if (sent) gl?.deleteTexture(sent.texture);
    sent = undefined;
    if (gl) [gl.canvas.width, gl.canvas.height] = [1, 1];
  }
}

function drawLook(picture: HTMLCanvasElement, f: LayerFx): HTMLCanvasElement {
  const g = context();
  const max = g.getParameter(g.MAX_TEXTURE_SIZE) as number;
  // shortcut: a layer bigger than the graphics card's biggest picture is drawn smaller and grown back (softer).
  if (Math.max(picture.width, picture.height) > max) {
    const k = max / Math.max(picture.width, picture.height);
    const small = canvas(Math.round(picture.width * k), Math.round(picture.height * k));
    small.getContext("2d")!.drawImage(picture, 0, 0, small.width, small.height);
    const done = drawLook(small, f);
    const big = canvas(picture.width, picture.height);
    big.getContext("2d")!.drawImage(done, 0, 0, big.width, big.height);
    return big;
  }
  const w = picture.width;
  // A solid photo has nothing to fill: a third of a look's time.
  const input = seeThrough(picture) ? run(PAD, picture, {}, { u_pad: filtered(picture, `blur(${(0.02 * w).toFixed(2)}px)`) }) : picture;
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
  if (f.kind === "charcoal") {
    const sigma = Math.max(1, (0.0008 + 0.003 * size) * w);
    const grey = filtered(input, "grayscale(1)");
    const near = filtered(grey, `blur(${sigma.toFixed(2)}px)`);
    return run(CHARCOAL, input, { u_r: (0.006 + 0.02 * size) * w, u_tint: f.tint ?? 0 }, { u_near: near, u_far: filtered(grey, `blur(${(1.8 * sigma).toFixed(2)}px)`) });
  }
  if (f.kind === "pastel") {
    const r = (0.008 + 0.035 * size) * w;
    return run(PASTEL, input, { u_r: r }, { u_soft: filtered(input, `blur(${(0.12 * r).toFixed(2)}px)`), u_flow: flowMap(input, 0.5 * r) });
  }
  // Outlines (crosshatch, ink wash, woodcut): two blurs of the grey picture, `sigma` and 1.8 x apart.
  const sigma = Math.max(1, (0.0008 + 0.003 * size) * w);
  const grey = () => filtered(input, "grayscale(1)");
  const edges = () => {
    const g = grey();
    return { u_near: filtered(g, `blur(${sigma.toFixed(2)}px)`), u_far: filtered(g, `blur(${(1.8 * sigma).toFixed(2)}px)`) };
  };
  if (f.kind === "crosshatch") {
    const s = Math.max(3, (0.003 + 0.01 * size) * w);
    return run(CROSSHATCH, input, { u_s: s }, { u_soft: filtered(input, `blur(${(0.5 * s).toFixed(2)}px)`), ...edges() });
  }
  if (f.kind === "inkwash") {
    const r = (0.003 + 0.01 * size) * w;
    return run(INKWASH, input, { u_r: r }, { u_wash: run(WASH, input, { u_r: r }), ...edges() });
  }
  if (f.kind === "woodcut") {
    const s = Math.max(4, (0.006 + 0.02 * size) * w);
    return run(WOODCUT, input, { u_s: s, u_tint: f.tint ?? 0 }, { u_soft: run(WASH, input, { u_r: 0.4 * s }), ...edges() });
  }
  if (f.kind === "pointillism") {
    const s = Math.max(3, (0.004 + 0.016 * size) * w);
    return run(POINTILLISM, input, { u_s: s }, { u_soft: filtered(input, `blur(${(0.2 * s).toFixed(2)}px)`) });
  }
  if (f.kind === "neon") {
    const e = Math.max(1, (0.001 + 0.003 * size) * w);
    const [nr, ng, nb] = [1, 3, 5].map((k) => parseInt((f.colour ?? NEON_COLOUR).slice(k, k + 2), 16) / 255);
    const lines = run(NEONLINES, input, { u_e: e, u_tint: f.tint ?? 1, u_nr: nr, u_ng: ng, u_nb: nb }, { u_soft: filtered(input, `blur(${(2 * e).toFixed(2)}px)`), u_near: filtered(grey(), `blur(${e.toFixed(2)}px)`) });
    return run(NEON, input, {}, { u_lines: lines, u_glow: filtered(lines, `blur(${(1.5 * e).toFixed(2)}px)`), u_haze: filtered(lines, `blur(${(0.012 * w).toFixed(2)}px)`) });
  }
  if (f.kind === "lowpoly") {
    const s = Math.max(4, (0.015 + 0.06 * size) * w);
    return run(LOWPOLY, input, { u_s: s }, { u_soft: filtered(input, `blur(${(0.25 * s).toFixed(2)}px)`) });
  }
  if (f.kind === "pixel" || f.kind === "stitch") {
    const s = Math.max(2, (f.kind === "pixel" ? 0.004 + 0.03 * size : 0.004 + 0.02 * size) * w);
    const set = f.kind === "pixel" ? (f.palette ?? "photo") : "photo";
    const colours = set === "photo" ? photoColours(sample(input), 64, f.kind === "pixel" ? (f.colours ?? 16) : 24) : PALETTES[set].map(rgbOf);
    const numbers = { u_s: s, u_count: colours.length, u_mono: set === "green" || set === "bw" ? 1 : 0, u_spread: 0.35 / Math.cbrt(colours.length) };
    return run(f.kind === "pixel" ? PIXEL : STITCH, input, numbers, { u_soft: filtered(input, `blur(${(0.3 * s).toFixed(2)}px)`), u_pal: paletteCanvas(colours) });
  }
  // Stained glass and mosaic take each piece's colour from a copy blurred to about its size.
  if (f.kind === "glass" || f.kind === "mosaic") {
    const s = Math.max(3, (f.kind === "glass" ? 0.012 + 0.06 * size : 0.006 + 0.03 * size) * w);
    const soft = filtered(input, `blur(${(0.3 * s).toFixed(2)}px)`);
    if (f.kind === "mosaic") return run(MOSAIC, input, { u_s: s, u_stones: f.tiles === "stones" ? 1 : 0 }, { u_soft: soft });
    const [lr, lg, lb] = [1, 3, 5].map((k) => parseInt((f.colour ?? GLASS_LINES).slice(k, k + 2), 16) / 255);
    return run(GLASS, input, { u_s: s, u_lr: lr, u_lg: lg, u_lb: lb }, { u_soft: soft });
  }
  // Comic print and pop art read a blurred copy (a cell's average colour; smooth tones), blurred by a share of the
  // width so every size reads the same.
  if (f.kind === "comic") {
    const s = Math.max(2, (0.003 + 0.017 * size) * w);
    return run(COMIC, input, { u_s: s }, { u_soft: filtered(input, `blur(${(0.4 * s).toFixed(2)}px)`) });
  }
  return run(POP, filtered(input, `blur(${(0.004 * w).toFixed(2)}px)`), { u_mean: meanBrightness(input) });
}

/** The shapes' directions for strokes to follow (FLOWMAP), looked at over about `r` px of `input` and blurred as much:
 *  worked out on a copy 1024 px wide, so they're the same for any size. */
function flowMap(input: HTMLCanvasElement, r: number): HTMLCanvasElement {
  const small = canvas(1024, Math.max(8, Math.round((1024 * input.height) / input.width)));
  small.getContext("2d")!.drawImage(input, 0, 0, small.width, small.height);
  const k = small.width / input.width;
  return filtered(run(FLOWMAP, small, { u_r: r * k }), `blur(${(r * k).toFixed(2)}px)`);
}

type Rgb = [number, number, number];
/** Pixel art's ready-made colour sets. */
const PALETTES: Record<Exclude<PixelPalette, "photo">, string[]> = {
  green: ["#0f2a12", "#306230", "#86a82a", "#c4d98a"],
  "8bit": ["#000000", "#4a4a4a", "#a8a8a8", "#ffffff", "#6e1418", "#c8282c", "#f08a24", "#f8d838", "#8c5a2c", "#1e6e2a", "#6cc844", "#44c8e8", "#2850c8", "#1c1c64", "#8c3cb4", "#f87cb4"],
  bw: ["#000000", "#ffffff"],
};
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)) as Rgb;

/** `img`'s pixels from a copy 64 px wide (so any size gives the same colours). */
function sample(img: HTMLCanvasElement): Uint8ClampedArray {
  const small = canvas(64, Math.max(1, Math.round((64 * img.height) / img.width)));
  const ctx = small.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, small.width, small.height);
  return ctx.getImageData(0, 0, small.width, small.height).data;
}

/** Colour lists picked lately, each with the coarse look of the picture it came from. */
const picked: { look: number[]; count: number; colours: Rgb[] }[] = [];

/**
 * The photo's own `count` colours for `px` (RGBA, `w` px wide): the ones picked before when the picture's coarse look
 * (8 x 5 average colours) is within 6 levels. Median cut jumps with the few-level differences between the screen's
 * size and the saved picture's (1 block in 10 came out another colour); a real change (a mark 4% of the width: 7.7) gets
 * new colours.
 */
export function photoColours(px: Uint8ClampedArray, w: number, count: number): Rgb[] {
  const h = px.length / 4 / w;
  const look = new Array<number>(8 * 5 * 3).fill(0);
  const n = new Array<number>(8 * 5).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [k, i] = [Math.floor((y * 5) / h) * 8 + Math.floor((x * 8) / w), (y * w + x) * 4];
      for (let j = 0; j < 3; j++) look[k * 3 + j] += px[i + j];
      n[k]++;
    }
  }
  for (let i = 0; i < look.length; i++) look[i] /= Math.max(1, n[Math.floor(i / 3)]);
  const same = picked.find((p) => p.count === count && p.look.every((v, i) => Math.abs(v - look[i]) <= 6));
  if (same) return same.colours;
  const colours = medianCut(px, count);
  picked.unshift({ look, count, colours });
  picked.length = Math.min(picked.length, 8);
  return colours;
}

/**
 * Up to `count` colours that stand for the pixels `px` (RGBA): median cut, the box with the widest spread of one
 * channel split at its median until there are enough, each box's mean colour.
 */
export function medianCut(px: Uint8ClampedArray, count: number): Rgb[] {
  const boxes: Rgb[][] = [[]];
  for (let i = 0; i < px.length; i += 4) boxes[0].push([px[i], px[i + 1], px[i + 2]]);
  while (boxes.length < count) {
    let [best, widest, channel] = [-1, 0, 0];
    boxes.forEach((box, k) => {
      for (let ch = 0; ch < 3; ch++) {
        let [lo, hi] = [255, 0];
        for (const c of box) [lo, hi] = [Math.min(lo, c[ch]), Math.max(hi, c[ch])];
        if (hi - lo > widest) [best, widest, channel] = [k, hi - lo, ch];
      }
    });
    if (best < 0) break;
    const box = boxes[best].sort((a, b) => a[channel] - b[channel]);
    boxes.splice(best, 1, box.slice(0, box.length >> 1), box.slice(box.length >> 1));
  }
  return boxes.filter((b) => b.length).map((b) => [0, 1, 2].map((ch) => Math.round(b.reduce((sum, c) => sum + c[ch], 0) / b.length)) as Rgb);
}

/** A palette as a picture one pixel high, a colour per pixel (the shader's `u_pal`). */
function paletteCanvas(colours: Rgb[]): HTMLCanvasElement {
  const c = canvas(colours.length, 1);
  const ctx = c.getContext("2d")!;
  colours.forEach(([r, g, b], i) => {
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(i, 0, 1, 1);
  });
  return c;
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
