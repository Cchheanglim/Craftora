/**
 * The Image editor's artistic layer effects (layerFx.ts, group "art"): drawn by the graphics card (WebGL 2), the same
 * code for the screen (Preview `DrawnPicture`) and the saved picture (compose.ts `drawnFx`), every length a share of
 * the layer's width so a look is the same at any size. Each returns its look, solid; compose.ts mixes it in by Amount
 * and keeps the layer's own pixels.
 */
import { GLASS_LINES, type LayerFx } from "../project/layerFx";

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
  if (f.kind === "charcoal") {
    const sigma = Math.max(1, (0.0008 + 0.003 * size) * w);
    const grey = filtered(input, "grayscale(1)");
    const near = filtered(grey, `blur(${sigma.toFixed(2)}px)`);
    return run(CHARCOAL, input, { u_r: (0.006 + 0.02 * size) * w, u_tint: f.tint ?? 0 }, { u_near: near, u_far: filtered(grey, `blur(${(1.8 * sigma).toFixed(2)}px)`) });
  }
  if (f.kind === "pastel") {
    const r = (0.008 + 0.035 * size) * w;
    // The shapes' directions only need to be known roughly: worked out on a copy 1024 px wide, so they're the same for
    // any size.
    const small = canvas(1024, Math.max(8, Math.round((1024 * picture.height) / w)));
    small.getContext("2d")!.drawImage(input, 0, 0, small.width, small.height);
    const k = small.width / w;
    const flowMap = filtered(run(FLOWMAP, small, { u_r: 0.5 * r * k }), `blur(${(0.5 * r * k).toFixed(2)}px)`);
    return run(PASTEL, input, { u_r: r }, { u_soft: filtered(input, `blur(${(0.12 * r).toFixed(2)}px)`), u_flow: flowMap });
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
