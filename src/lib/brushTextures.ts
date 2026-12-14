/** A seeded random 0..1 (mulberry32): the same numbers every time (sample strokes, textures). */
export function randomFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Textures a brush stroke can show inside it (Photoshop's brush Texture), drawn by code: each a seamless square of
 * heights, 1 on the tops (the paint lands) down to 0 in the dips (it skips them, by Depth).
 */
export const TEXTURES = [
  { id: "paper", label: "Rough paper" },
  { id: "coldpress", label: "Watercolour paper" },
  { id: "canvas", label: "Canvas" },
  { id: "burlap", label: "Burlap" },
  { id: "wood", label: "Wood" },
  { id: "stone", label: "Stone" },
  { id: "concrete", label: "Concrete" },
  { id: "sand", label: "Sand" },
  { id: "brick", label: "Brick" },
  { id: "fabric", label: "Fabric" },
  { id: "leather", label: "Leather" },
  { id: "crackle", label: "Crackle" },
  { id: "noise", label: "Fine noise" },
  { id: "halftone", label: "Halftone dots" },
  { id: "scratches", label: "Scratches" },
] as const;
export type TextureId = (typeof TEXTURES)[number]["id"];

/** A texture's square, in pixels (every size below divides it, so each one wraps round). */
export const TILE = 256;

const smooth = (f: number) => f * f * (3 - 2 * f);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Smooth random values on a grid of `cell` px, wrapping round the tile. */
function field(cell: number, rand: () => number) {
  const m = TILE / cell;
  const v = Array.from({ length: m * m }, rand);
  const at = (i: number, j: number) => v[(((j % m) + m) % m) * m + (((i % m) + m) % m)];
  return (x: number, y: number) => {
    const [gx, gy] = [x / cell, y / cell];
    const [x0, y0] = [Math.floor(gx), Math.floor(gy)];
    const [fx, fy] = [smooth(gx - x0), smooth(gy - y0)];
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
    return top + (bottom - top) * fy;
  };
}

/** Several sizes of `field` added, the smaller ones weaker (0..1). */
function layered(cells: number[], rand: () => number) {
  const fields = cells.map((c) => field(c, rand));
  const total = cells.reduce((sum, _, i) => sum + 0.55 ** i, 0);
  return (x: number, y: number) => fields.reduce((sum, f, i) => sum + f(x, y) * 0.55 ** i, 0) / total;
}

/** Cells round points scattered one per `cell` px square, wrapping round: distance to the nearest and second nearest. */
function cells(cell: number, jitter: number, rand: () => number) {
  const m = TILE / cell;
  const points = Array.from({ length: m * m }, () => [rand(), rand()].map((r) => 0.5 + (r - 0.5) * jitter));
  return (x: number, y: number) => {
    const [cx, cy] = [Math.floor(x / cell), Math.floor(y / cell)];
    let [d1, d2, id] = [Infinity, Infinity, 0];
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const [gi, gj] = [cx + i, cy + j];
        const k = (((gj % m) + m) % m) * m + (((gi % m) + m) % m);
        const [px, py] = [(gi + points[k][0]) * cell, (gj + points[k][1]) * cell];
        const d = Math.hypot(x - px, y - py);
        if (d < d1) [d2, d1, id] = [d1, d, k];
        else if (d < d2) d2 = d;
      }
    }
    return { d1: d1 / cell, d2: d2 / cell, id };
  };
}

/** Threads over and under each other, `p` px apart, `width` of the gap filled (1: no gaps). */
function weave(x: number, y: number, p: number, width: number) {
  const [u, v] = [(((x % p) + p) % p) / p, (((y % p) + p) % p) / p];
  const over = (Math.floor(x / p) + Math.floor(y / p)) % 2 === 0;
  const thread = (t: number) => clamp01(Math.sin(Math.PI * Math.min(1, t / width)) * 1.2);
  return over ? 0.35 + 0.65 * thread(v) : 0.2 + 0.6 * thread(u);
}

/** `id`'s heights, TILE x TILE, 0..1. */
export function textureHeights(id: TextureId): Float32Array {
  const rand = randomFrom(11 + TEXTURES.findIndex((t) => t.id === id));
  const out = new Float32Array(TILE * TILE);
  let h: (x: number, y: number) => number;
  switch (id) {
    case "paper": {
      // Small bumps (big ones read as clouds).
      const n = layered([8, 4, 2], rand);
      h = (x, y) => clamp01((n(x, y) - 0.28) / 0.44);
      break;
    }
    case "coldpress": {
      const c = cells(16, 0.9, rand);
      const n = layered([4, 2], rand);
      h = (x, y) => clamp01(1.25 - 1.1 * c(x, y).d1 ** 1.4 - 0.25 * n(x, y));
      break;
    }
    case "canvas": {
      const n = layered([8, 2], rand);
      h = (x, y) => clamp01(weave(x, y, 8, 1) * (0.85 + 0.3 * n(x, y)));
      break;
    }
    case "burlap": {
      const n = layered([32, 8], rand);
      // Threads that wander a little and leave gaps between them.
      h = (x, y) => clamp01(weave(x + 3 * (n(y, x) - 0.5) * 4, y + 3 * (n(x, y) - 0.5) * 4, 16, 0.75) * (0.8 + 0.4 * n(x * 2, y * 2)));
      break;
    }
    case "wood": {
      const n = layered([64, 32, 8], rand);
      const fine = field(2, rand);
      // Grain along the width: rings bent by the noise, 16 to a tile.
      h = (x, y) => clamp01(0.5 + 0.42 * Math.sin((2 * Math.PI * (y + 40 * n(x, y))) / 16) - 0.15 * fine(x, y * 4));
      break;
    }
    case "stone": {
      const c = cells(64, 0.8, rand);
      const n = layered([16, 4, 2], rand);
      h = (x, y) => {
        const { d1, d2 } = c(x, y);
        return clamp01(smooth(clamp01((d2 - d1) * 6)) * (0.55 + 0.45 * n(x, y)));
      };
      break;
    }
    case "concrete": {
      const n = layered([32, 8, 2], rand);
      const pits = cells(8, 1, rand);
      const holes = new Set(Array.from({ length: 220 }, () => Math.floor(rand() * 1024)));
      h = (x, y) => {
        const p = pits(x, y);
        const hole = holes.has(p.id) && p.d1 < 0.18 ? 0.75 : 0;
        return clamp01(0.25 + 0.9 * n(x, y) - hole);
      };
      break;
    }
    case "sand": {
      const n = field(2, rand);
      const big = layered([16, 4], rand);
      h = (x, y) => clamp01(0.5 + 1.6 * (n(x, y) - 0.5) + 0.4 * (big(x, y) - 0.5));
      break;
    }
    case "brick": {
      const n = layered([16, 4], rand);
      const shade = Array.from({ length: 64 }, rand);
      h = (x, y) => {
        const row = Math.floor(y / 32);
        const bx = x + (row % 2) * 32;
        const [u, v] = [bx % 64, y % 32];
        const mortar = Math.min(u, 64 - u, v, 32 - v) < 3;
        // The brick over the tile's edge is the same one on both sides.
        const k = (row * 4 + (Math.floor(bx / 64) % 4)) % 64;
        return mortar ? 0.1 + 0.15 * n(x, y) : clamp01(0.7 + 0.2 * shade[k] + 0.2 * (n(x, y) - 0.5));
      };
      break;
    }
    case "fabric": {
      const n = field(4, rand);
      // A twill: diagonal ribs over a fine weave.
      h = (x, y) => clamp01(0.5 + 0.3 * Math.sin((2 * Math.PI * (x + y)) / 8) + 0.25 * (weave(x, y, 4, 1) - 0.5) + 0.15 * (n(x, y) - 0.5));
      break;
    }
    case "leather": {
      const c = cells(16, 1, rand);
      const n = layered([8, 2], rand);
      h = (x, y) => {
        const { d1, d2 } = c(x, y);
        return clamp01(smooth(clamp01((d2 - d1) * 3.5)) * 0.8 + 0.3 * n(x, y) - 0.05);
      };
      break;
    }
    case "crackle": {
      const c = cells(32, 1, rand);
      const n = layered([64, 16], rand);
      h = (x, y) => {
        const { d1, d2 } = c(x + 10 * (n(x, y) - 0.5), y + 10 * (n(y, x) - 0.5));
        return (d2 - d1) * 32 < 1.6 ? 0.05 : 1;
      };
      break;
    }
    case "noise": {
      const values = Array.from({ length: TILE * TILE }, rand);
      h = (x, y) => clamp01(0.5 + 1.3 * (values[y * TILE + x] - 0.5));
      break;
    }
    case "halftone": {
      // Dots 8 px apart on a turned grid (as print), the paint on the dots.
      h = (x, y) => {
        const [u, v] = [((x + y) % 8) - 4, ((((x - y) % 8) + 8) % 8) - 4];
        return 1 - smooth(clamp01((Math.hypot(u, v) - 2.2) / 1.2));
      };
      break;
    }
    case "scratches": {
      const n = layered([16, 4], rand);
      const lines = Array.from({ length: 70 }, () => ({ x: rand() * TILE, y: rand() * TILE, a: (rand() - 0.5) * 0.6 + (rand() < 0.5 ? 0 : Math.PI / 2), l: 20 + rand() * 90, w: 0.6 + rand() * 1.2 }));
      const cut = new Float32Array(TILE * TILE);
      for (const s of lines) {
        const [dx, dy] = [Math.cos(s.a), Math.sin(s.a)];
        for (let t = 0; t < s.l; t += 0.5) {
          const [px, py] = [s.x + dx * t, s.y + dy * t];
          for (let oy = -2; oy <= 2; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              const [qx, qy] = [Math.floor(px) + ox, Math.floor(py) + oy];
              const d = Math.hypot(qx + 0.5 - px, qy + 0.5 - py);
              const k = (((qy % TILE) + TILE) % TILE) * TILE + (((qx % TILE) + TILE) % TILE);
              cut[k] = Math.max(cut[k], clamp01(1 - d / s.w));
            }
          }
        }
      }
      h = (x, y) => clamp01(0.85 + 0.15 * n(x, y) - cut[y * TILE + x]);
      break;
    }
  }
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) out[y * TILE + x] = h(x, y);
  return out;
}

const heights = new Map<TextureId, Float32Array>();
const patterns = new Map<string, CanvasPattern>();

/**
 * `id` as a repeating pattern for `destination-in`: alpha 1 on its tops, down to 1 - `depth` in its dips; `scale` its
 * size (1: 256 px), from the layer's corner at `x0`, `y0` (each stroke meets the same texture).
 */
export function texturePattern(ctx: CanvasRenderingContext2D, id: TextureId, depth: number, scale: number, x0 = 0, y0 = 0) {
  const key = `${id} ${Math.round(depth * 20)}`;
  let pattern = patterns.get(key);
  if (!pattern) {
    let h = heights.get(id);
    if (!h) heights.set(id, (h = textureHeights(id)));
    const tile = document.createElement("canvas");
    tile.width = tile.height = TILE;
    const g = tile.getContext("2d")!;
    const image = g.createImageData(TILE, TILE);
    const d = Math.round(depth * 20) / 20;
    for (let i = 0; i < h.length; i++) image.data[i * 4 + 3] = Math.round(255 * (1 - d * (1 - h[i])));
    g.putImageData(image, 0, 0);
    pattern = ctx.createPattern(tile, "repeat")!;
    patterns.set(key, pattern);
  }
  pattern.setTransform(new DOMMatrix([scale, 0, 0, scale, -x0, -y0]));
  return pattern;
}

/** A texture's look for its button: dark where the paint lands, `size` px square. */
export function textureSwatch(id: TextureId, size: number, ink: string) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "destination-in";
  // A quarter of the tile, so its pattern shows at the button's size.
  ctx.fillStyle = texturePattern(ctx, id, 1, size / (TILE / 2));
  ctx.fillRect(0, 0, size, size);
  return c;
}

/** Pattern brushes' patterns (Photoshop's Pattern Stamp), in the front and back colours, drawn by code. */
export const PATTERNS = [
  { id: "checks", label: "Checks" },
  { id: "stripes", label: "Stripes" },
  { id: "dots", label: "Dots" },
  { id: "bricks", label: "Bricks" },
  { id: "zigzag", label: "Zigzag" },
  { id: "waves", label: "Waves" },
] as const;
export type PatternId = (typeof PATTERNS)[number]["id"];

/** One repeat of pattern `id`, `c` px a cell (the square is 2c), `fg` on `bg`. */
export function patternTile(id: PatternId, fg: string, bg: string, c = 16) {
  const n = 2 * c;
  const tile = document.createElement("canvas");
  tile.width = tile.height = n;
  const g = tile.getContext("2d")!;
  g.fillStyle = bg;
  g.fillRect(0, 0, n, n);
  g.fillStyle = fg;
  g.strokeStyle = fg;
  switch (id) {
    case "checks":
      g.fillRect(0, 0, c, c);
      g.fillRect(c, c, c, c);
      break;
    case "stripes":
      // Two bands at 45°, drawn past the edges so they join the next square's.
      for (const k of [-n, 0, n]) {
        g.beginPath();
        g.moveTo(k, n);
        g.lineTo(k + c / 2, n);
        g.lineTo(k + n + c / 2, 0);
        g.lineTo(k + n, 0);
        g.fill();
        g.beginPath();
        g.moveTo(k + c, n);
        g.lineTo(k + c + c / 2, n);
        g.lineTo(k + n + c + c / 2, 0);
        g.lineTo(k + n + c, 0);
        g.fill();
      }
      break;
    case "dots":
      for (const [x, y] of [[c / 2, c / 2], [1.5 * c, 1.5 * c]]) {
        g.beginPath();
        g.arc(x, y, c * 0.32, 0, 2 * Math.PI);
        g.fill();
      }
      break;
    case "bricks": {
      const m = Math.max(1, c / 8);
      g.fillRect(m / 2, m / 2, n - m, c - m);
      g.fillRect(-c + m / 2, c + m / 2, n - m, c - m);
      g.fillRect(c + m / 2, c + m / 2, n - m, c - m);
      break;
    }
    case "zigzag":
      g.lineWidth = c / 2;
      g.lineJoin = "miter";
      for (const y of [c / 2, 1.5 * c]) {
        g.beginPath();
        g.moveTo(-c / 2, y + c / 4);
        for (let x = 0; x <= n + c; x += c / 2) g.lineTo(x, y + ((x / (c / 2)) % 2 === 0 ? -c / 4 : c / 4));
        g.stroke();
      }
      break;
    case "waves":
      g.lineWidth = c / 2.5;
      for (const y of [c / 2, 1.5 * c]) {
        g.beginPath();
        for (let x = 0; x <= n; x++) {
          const v = y + (c / 4) * Math.sin((2 * Math.PI * x) / n);
          if (x) g.lineTo(x, v);
          else g.moveTo(x, v);
        }
        g.stroke();
      }
      break;
  }
  return tile;
}

/** Pattern `id` as a fill, `scale` x 32 px a repeat, from the layer's corner at `x0`, `y0` (strokes line up). */
export function patternFill(ctx: CanvasRenderingContext2D, id: PatternId, fg: string, bg: string, scale: number, x0 = 0, y0 = 0) {
  const pattern = ctx.createPattern(patternTile(id, fg, bg), "repeat")!;
  pattern.setTransform(new DOMMatrix([scale, 0, 0, scale, -x0, -y0]));
  return pattern;
}
