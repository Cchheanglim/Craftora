/**
 * The Spot healing brush's fill: the missing pixels of a picture made from the rest of it, as photo editors'
 * content-aware fill does (Wexler, Shechtman and Irani's image completion, its matches found with Barnes' PatchMatch).
 * From a small copy up to full size (the smallest started edges first, so lines carry on), each missing pixel takes
 * what the best-matching whole patch over it has there; a patch's match is found by trying its neighbours' matches
 * and random ones. Then the fill's light and colour are blended to meet the hole's edge, as healing brushes do.
 * Plain arrays and no page, so it runs in a worker (heal.worker.ts) and in the tests.
 */

/** Patches are 7 × 7. */
const R = 3;
const SIDE = 2 * R + 1;

interface Level {
  w: number;
  h: number;
  /** RGBA, 0–255. */
  px: Float32Array;
  /** 1 = missing. */
  hole: Uint8Array;
}

function random(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Half the size: each pixel the average of the known ones under it, missing if any of them is. */
function smaller({ w, h, px, hole }: Level): Level {
  const [w2, h2] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const out: Level = { w: w2, h: h2, px: new Float32Array(w2 * h2 * 4), hole: new Uint8Array(w2 * h2) };
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      let n = 0;
      let missing = 0;
      const sum = [0, 0, 0, 0];
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const [sx, sy] = [2 * x + dx, 2 * y + dy];
          if (sx >= w || sy >= h) continue;
          const i = sy * w + sx;
          if (hole[i]) {
            missing = 1;
            continue;
          }
          for (let c = 0; c < 4; c++) sum[c] += px[i * 4 + c];
          n++;
        }
      }
      const o = y * w2 + x;
      out.hole[o] = missing;
      if (n) for (let c = 0; c < 4; c++) out.px[o * 4 + c] = sum[c] / n;
    }
  }
  return out;
}

/** The missing pixels filled from the outside in, each the average of its filled neighbours (the smallest copy's start). */
function peel({ w, h, px, hole }: Level) {
  const filled = Uint8Array.from(hole, (v) => (v ? 0 : 1));
  let left = hole.reduce((n, v) => n + v, 0);
  while (left > 0) {
    const now: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (filled[i]) continue;
      const [x, y] = [i % w, Math.floor(i / w)];
      let n = 0;
      const sum = [0, 0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !filled[ny * w + nx]) continue;
          for (let c = 0; c < 4; c++) sum[c] += px[(ny * w + nx) * 4 + c];
          n++;
        }
      }
      if (n) {
        for (let c = 0; c < 4; c++) px[i * 4 + c] = sum[c] / n;
        now.push(i);
      }
    }
    // Nothing known anywhere: leave it as it is.
    if (!now.length) return;
    for (const i of now) filled[i] = 1;
    left -= now.length;
  }
}

/**
 * The smallest copy's start, edges first (Criminisi, Pérez and Toyama's exemplar fill): patch by patch from the hole's
 * edge in, the next one where the most is known and a line or edge runs into the hole most squarely, each copied from
 * the most alike whole known patch. So lines carry on through the hole rather than the plainest texture taking over.
 * Returns false when there's nothing whole to copy from.
 */
function edgesFirst({ w, h, px, hole }: Level): boolean {
  const known = new Uint8Array(w * h);
  const sources: number[] = [];
  for (let y = R; y < h - R; y++) {
    for (let x = R; x < w - R; x++) {
      let clean = true;
      for (let dy = -R; dy <= R && clean; dy++) for (let dx = -R; dx <= R; dx++) if (hole[(y + dy) * w + x + dx]) clean = false;
      if (clean) sources.push(y * w + x);
    }
  }
  if (!sources.length) return false;
  const confidence = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) if (!hole[i]) (known[i] = 1), (confidence[i] = 1);
  const luma = (i: number) => 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  const filledAt = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && known[y * w + x] === 1;
  let left = w * h - known.reduce((n, v) => n + v, 0);
  while (left > 0) {
    let best = -1;
    let bestPriority = -1;
    for (let i = 0; i < w * h; i++) {
      if (known[i]) continue;
      const [x, y] = [i % w, Math.floor(i / w)];
      if (!filledAt(x - 1, y) && !filledAt(x + 1, y) && !filledAt(x, y - 1) && !filledAt(x, y + 1)) continue;
      // How much of its patch is known, and how squarely the strongest edge in it meets the hole's edge.
      let c = 0;
      let [gx, gy, strongest] = [0, 0, 0];
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const [xx, yy] = [x + dx, y + dy];
          if (!filledAt(xx, yy)) continue;
          c += confidence[yy * w + xx];
          if (filledAt(xx - 1, yy) && filledAt(xx + 1, yy) && filledAt(xx, yy - 1) && filledAt(xx, yy + 1)) {
            const ex = luma(yy * w + xx + 1) - luma(yy * w + xx - 1);
            const ey = luma((yy + 1) * w + xx) - luma((yy - 1) * w + xx);
            if (ex * ex + ey * ey > strongest) [gx, gy, strongest] = [ex, ey, ex * ex + ey * ey];
          }
        }
      }
      const nx = (filledAt(x + 1, y) ? 1 : 0) - (filledAt(x - 1, y) ? 1 : 0);
      const ny = (filledAt(x, y + 1) ? 1 : 0) - (filledAt(x, y - 1) ? 1 : 0);
      const n = Math.hypot(nx, ny) || 1;
      // The edge's own direction (across its gradient), against the hole edge's normal.
      const data = Math.abs((-gy * nx + gx * ny) / n) / 255 + 0.001;
      const priority = (c / (SIDE * SIDE)) * data;
      if (priority > bestPriority) [best, bestPriority] = [i, priority];
    }
    if (best < 0) break;
    const [x, y] = [best % w, Math.floor(best / w)];
    // The most alike whole known patch, compared on what's known of this one.
    let source = sources[0];
    let least = Infinity;
    for (const s of sources) {
      const [sx, sy] = [s % w, Math.floor(s / w)];
      let d = 0;
      for (let dy = -R; dy <= R && d < least; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const [xx, yy] = [x + dx, y + dy];
          if (!filledAt(xx, yy)) continue;
          const a = (yy * w + xx) * 4;
          const b = ((sy + dy) * w + sx + dx) * 4;
          for (let ch = 0; ch < 4; ch++) d += (px[a + ch] - px[b + ch]) ** 2;
        }
      }
      if (d < least) [least, source] = [d, s];
    }
    const [sx, sy] = [source % w, Math.floor(source / w)];
    let c = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (filledAt(x + dx, y + dy)) c += confidence[(y + dy) * w + x + dx];
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const [xx, yy] = [x + dx, y + dy];
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || known[yy * w + xx]) continue;
        const [a, b] = [(yy * w + xx) * 4, ((sy + dy) * w + sx + dx) * 4];
        for (let ch = 0; ch < 4; ch++) px[a + ch] = px[b + ch];
        known[yy * w + xx] = 1;
        confidence[yy * w + xx] = c / (SIDE * SIDE);
        left--;
      }
    }
  }
  return true;
}

/** Whether a clear edge (a brightness step of 40 or more between neighbours) touches the hole's rim. */
function edgeAround({ w, h, px, hole }: Level): boolean {
  const luma = (i: number) => 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (hole[i] || !(hole[i - 1] || hole[i + 1] || hole[i - w] || hole[i + w])) continue;
      for (const j of [i - 1, i + 1, i - w, i + w]) if (!hole[j] && Math.abs(luma(i) - luma(j)) >= 40) return true;
    }
  }
  return false;
}

/**
 * Fills the pixels `weight` leaves at 0 smoothly from the others (push-pull: averaged down to one pixel, then each
 * level's gaps taken from the one under it, grown back); `values` has 4 numbers a pixel.
 */
function pushPull(values: Float64Array, weight: Float64Array, w: number, h: number) {
  if (w <= 1 && h <= 1) return;
  const [w2, h2] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const v2 = new Float64Array(w2 * h2 * 4);
  const k2 = new Float64Array(w2 * h2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!weight[i]) continue;
      const o = (y >> 1) * w2 + (x >> 1);
      for (let c = 0; c < 4; c++) v2[o * 4 + c] += values[i * 4 + c] * weight[i];
      k2[o] += weight[i];
    }
  }
  for (let o = 0; o < w2 * h2; o++) {
    if (!k2[o]) continue;
    for (let c = 0; c < 4; c++) v2[o * 4 + c] /= k2[o];
    k2[o] = Math.min(1, k2[o]);
  }
  pushPull(v2, k2, w2, h2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (weight[i] >= 1) continue;
      // The level under it, read between its pixels.
      const [fx, fy] = [Math.min(w2 - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), Math.min(h2 - 1, Math.max(0, (y + 0.5) / 2 - 0.5))];
      const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
      const [x1, y1] = [Math.min(w2 - 1, x0 + 1), Math.min(h2 - 1, y0 + 1)];
      const [ax, ay] = [fx - x0, fy - y0];
      for (let c = 0; c < 4; c++) {
        const top = v2[(y0 * w2 + x0) * 4 + c] * (1 - ax) + v2[(y0 * w2 + x1) * 4 + c] * ax;
        const bottom = v2[(y1 * w2 + x0) * 4 + c] * (1 - ax) + v2[(y1 * w2 + x1) * 4 + c] * ax;
        values[i * 4 + c] = weight[i] * values[i * 4 + c] + (1 - weight[i]) * (top * (1 - ay) + bottom * ay);
      }
    }
  }
}

/**
 * `level`'s missing pixels improved: matches for every patch that touches them (starting from `start`, or at random),
 * then each missing pixel voted from its patches' matches, `rounds` times. Returns the matches for the next size up.
 * `blend` (full size): then healed, as photo editors' healing brushes do: what the fill says the pixels just round the
 * hole should be against what's really there, that difference spread smoothly over the hole, so its light and colour
 * meet the edge.
 */
function complete(level: Level, rounds: number, rand: () => number, start?: { w: number; nx: Int32Array; ny: Int32Array }, blend = false) {
  const { w, h, px, hole } = level;
  // Where a match may sit: a whole patch inside the picture, none of it missing.
  const ok = new Uint8Array(w * h);
  let sources = 0;
  for (let y = R; y < h - R; y++) {
    for (let x = R; x < w - R; x++) {
      let clean = 1;
      for (let dy = -R; dy <= R && clean; dy++) for (let dx = -R; dx <= R; dx++) if (hole[(y + dy) * w + x + dx]) clean = 0;
      if (clean) {
        ok[y * w + x] = 1;
        sources++;
      }
    }
  }
  const nx = new Int32Array(w * h);
  const ny = new Int32Array(w * h);
  if (!sources) return { w, nx, ny };
  // The patches to match: every one with a missing pixel in it.
  const targets: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let touches = 0;
      for (let dy = -R; dy <= R && !touches; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w && hole[yy * w + xx]) {
            touches = 1;
            break;
          }
        }
      }
      if (touches) targets.push(y * w + x);
    }
  }
  const nd = new Float64Array(w * h);
  /** How unalike the patch at (x, y) and the source patch at (sx, sy) are (stops once it's past `best`). */
  const distance = (x: number, y: number, sx: number, sy: number, best: number) => {
    let sum = 0;
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= w) continue;
        const a = (yy * w + xx) * 4;
        const b = ((sy + dy) * w + sx + dx) * 4;
        const d0 = px[a] - px[b];
        const d1 = px[a + 1] - px[b + 1];
        const d2 = px[a + 2] - px[b + 2];
        const d3 = px[a + 3] - px[b + 3];
        sum += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
      }
      if (sum > best) return sum;
    }
    return sum;
  };
  const randomSource = () => {
    for (;;) {
      const i = Math.floor(rand() * w * h);
      if (ok[i]) return i;
    }
  };
  for (const t of targets) {
    const [x, y] = [t % w, Math.floor(t / w)];
    let s = -1;
    if (start) {
      // The smaller copy's match, twice as far, keeping this pixel's place in its 2 × 2.
      const [cx, cy] = [Math.min(start.w - 1, x >> 1), y >> 1];
      const c = cy * start.w + cx;
      const [sx, sy] = [2 * start.nx[c] + (x & 1), 2 * start.ny[c] + (y & 1)];
      if (sx >= 0 && sy >= 0 && sx < w && sy < h && ok[sy * w + sx]) s = sy * w + sx;
    }
    if (s < 0) s = randomSource();
    nx[t] = s % w;
    ny[t] = Math.floor(s / w);
    nd[t] = distance(x, y, nx[t], ny[t], Infinity);
  }
  const isTarget = new Uint8Array(w * h);
  for (const t of targets) isTarget[t] = 1;
  const tryMatch = (t: number, x: number, y: number, sx: number, sy: number) => {
    if (sx < R || sy < R || sx >= w - R || sy >= h - R || !ok[sy * w + sx]) return;
    const d = distance(x, y, sx, sy, nd[t]);
    if (d < nd[t]) {
      nd[t] = d;
      nx[t] = sx;
      ny[t] = sy;
    }
  };
  // Each pixel's vote: the colour its best-matching patch has there, and that patch's distance (an average of many
  // patches blurs a busy texture, and the next round then matches the blur).
  const voted = new Float64Array(w * h * 4);
  const least = new Float64Array(w * h);
  /** Votes for the missing pixels, or for every pixel a patch covers. */
  const vote = (all: boolean) => {
    least.fill(Infinity);
    for (const t of targets) {
      const [x, y] = [t % w, Math.floor(t / w)];
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if ((!all && !hole[q]) || nd[t] >= least[q]) continue;
          least[q] = nd[t];
          const s = ((ny[t] + dy) * w + nx[t] + dx) * 4;
          for (let c = 0; c < 4; c++) voted[q * 4 + c] = px[s + c];
        }
      }
    }
  };
  if (start) {
    // The smaller copy's matches, read at this size, give the missing pixels their first look: this size's own detail,
    // not the smaller copy's blur (which would then match the plainest patches).
    vote(false);
    for (let q = 0; q < w * h; q++) if (hole[q] && least[q] < Infinity) for (let c = 0; c < 4; c++) px[q * 4 + c] = voted[q * 4 + c];
    for (const t of targets) nd[t] = distance(t % w, Math.floor(t / w), nx[t], ny[t], Infinity);
  }
  for (let round = 0; round < rounds; round++) {
    // PatchMatch: twice over, forwards then backwards, taking a neighbour's match moved by one, then random ones
    // nearer and nearer the best so far.
    for (let pass = 0; pass < 2; pass++) {
      const back = (round * 2 + pass) % 2 === 1;
      const step = back ? 1 : -1;
      for (let k = 0; k < targets.length; k++) {
        const t = targets[back ? targets.length - 1 - k : k];
        const [x, y] = [t % w, Math.floor(t / w)];
        if (x + step >= 0 && x + step < w && isTarget[t + step]) tryMatch(t, x, y, nx[t + step] - step, ny[t + step]);
        if (y + step >= 0 && y + step < h && isTarget[t + step * w]) tryMatch(t, x, y, nx[t + step * w], ny[t + step * w] - step);
        for (let r = Math.max(w, h); r >= 1; r >>= 1) tryMatch(t, x, y, nx[t] + Math.round((rand() * 2 - 1) * r), ny[t] + Math.round((rand() * 2 - 1) * r));
      }
    }
    vote(false);
    for (let q = 0; q < w * h; q++) if (hole[q] && least[q] < Infinity) for (let c = 0; c < 4; c++) px[q * 4 + c] = voted[q * 4 + c];
  }
  if (blend) {
    // The fill's guess for the known pixels within 2 of the hole, against what they are: that difference, smoothed over.
    vote(true);
    const diff = new Float64Array(w * h * 4);
    const known = new Float64Array(w * h);
    for (let q = 0; q < w * h; q++) {
      if (hole[q] || least[q] === Infinity) continue;
      const [x, y] = [q % w, Math.floor(q / w)];
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && hole[(y + dy) * w + x + dx]) near = true;
      if (!near) continue;
      for (let c = 0; c < 4; c++) diff[q * 4 + c] = px[q * 4 + c] - voted[q * 4 + c];
      known[q] = 1;
    }
    if (known.some((k) => k)) {
      pushPull(diff, known, w, h);
      for (let q = 0; q < w * h; q++) if (hole[q]) for (let c = 0; c < 4; c++) px[q * 4 + c] += diff[q * 4 + c];
    }
  }
  return { w, nx, ny };
}

/**
 * `rgba` (`w` × `h`) with the pixels `hole` marks (1) made from the rest of the picture; the others are left as they
 * are. The same `seed` gives the same result.
 */
export function heal(rgba: Uint8ClampedArray, w: number, h: number, hole: Uint8Array, seed = 1): Uint8ClampedArray {
  const rand = random(seed);
  const levels: Level[] = [{ w, h, px: Float32Array.from(rgba), hole }];
  // Smaller copies until the hole is about a patch wide (or the picture too small for patches).
  for (;;) {
    const top = levels[levels.length - 1];
    let [x0, y0, x1, y1] = [top.w, top.h, -1, -1];
    for (let i = 0; i < top.w * top.h; i++) {
      if (!top.hole[i]) continue;
      const [x, y] = [i % top.w, Math.floor(i / top.w)];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
    if (x1 < 0) return new Uint8ClampedArray(rgba);
    if (Math.max(x1 - x0, y1 - y0) < 3 * SIDE || Math.min(top.w, top.h) < 4 * SIDE || levels.length >= 9) break;
    levels.push(smaller(top));
  }
  // A line or edge running into the hole: carried through, edges first; smooth round it: filled smoothly.
  const smallest = levels[levels.length - 1];
  if (!edgeAround(smallest) || !edgesFirst(smallest)) peel(smallest);
  let matches: ReturnType<typeof complete> | undefined;
  for (let i = levels.length - 1; i >= 0; i--) {
    const level = levels[i];
    if (i < levels.length - 1) {
      // The missing pixels start from the smaller copy's.
      const small = levels[i + 1];
      for (let q = 0; q < level.w * level.h; q++) {
        if (!level.hole[q]) continue;
        const s = (Math.min(small.h - 1, Math.floor(q / level.w) >> 1) * small.w + Math.min(small.w - 1, (q % level.w) >> 1)) * 4;
        for (let c = 0; c < 4; c++) level.px[q * 4 + c] = small.px[s + c];
      }
    }
    // More rounds where it's cheap; at full size the matches only need settling.
    matches = complete(level, i === levels.length - 1 ? 8 : i === 0 ? 2 : 4, rand, matches, i === 0);
  }
  const out = new Uint8ClampedArray(rgba);
  const px = levels[0].px;
  for (let q = 0; q < w * h; q++) if (hole[q]) for (let c = 0; c < 4; c++) out[q * 4 + c] = px[q * 4 + c];
  return out;
}

/**
 * The Healing brush's blend: `patch` (copied from elsewhere) where `mask` covers (RGBA, its alpha above 0), its light and
 * colour moved to match `dest` just round the covered part, smoothly across it, so only its texture shows. Returns the
 * healed copy (outside the covered part it's `patch` as it was).
 */
export function blendIn(dest: Uint8ClampedArray, patch: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const inside = (q: number) => mask[q * 4 + 3] > 0;
  const diff = new Float64Array(w * h * 4);
  const known = new Float64Array(w * h);
  let any = false;
  for (let q = 0; q < w * h; q++) {
    if (inside(q)) continue;
    const [x, y] = [q % w, Math.floor(q / w)];
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && inside((y + dy) * w + x + dx)) near = true;
    if (!near) continue;
    for (let c = 0; c < 4; c++) diff[q * 4 + c] = dest[q * 4 + c] - patch[q * 4 + c];
    known[q] = 1;
    any = true;
  }
  const out = new Uint8ClampedArray(patch);
  if (!any) return out;
  pushPull(diff, known, w, h);
  for (let q = 0; q < w * h; q++) if (inside(q)) for (let c = 0; c < 4; c++) out[q * 4 + c] = patch[q * 4 + c] + diff[q * 4 + c];
  return out;
}

/**
 * The Remove brush's fill at full size (lib/erase.ts). The AI eraser only thinks in small pictures: `small` is `rgba`
 * (`w` × `h`) shrunk to `side` × `side`, `filled` the same with its answer in the missing pixels (`hole`, small too). Blown
 * up that's soft, so each missing pixel also gets the fine detail shrinking took away, from where the small picture looks
 * most alike. The other pixels are left as they are.
 */
export function withDetail(rgba: Uint8ClampedArray, w: number, h: number, small: Uint8ClampedArray, filled: Uint8ClampedArray, side: number, hole: Uint8Array): Uint8ClampedArray {
  const { nx, ny } = complete({ w: side, h: side, px: Float32Array.from(filled), hole }, 1, random(1));
  const [kx, ky, last] = [w / side, h / side, side - 1];
  const keep = (v: number, most: number) => (v < 0 ? 0 : v > most ? most : v);
  /** Channel `c` of a small picture, read between its pixels at (x, y) of the big one. */
  const read = (from: Uint8ClampedArray, x: number, y: number, c: number) => {
    const fx = keep((x + 0.5) / kx - 0.5, last);
    const fy = keep((y + 0.5) / ky - 0.5, last);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const right = x0 < last ? 4 : 0;
    const down = y0 < last ? side * 4 : 0;
    const i = (y0 * side + x0) * 4 + c;
    const top = from[i] + (from[i + right] - from[i]) * (fx - x0);
    return top + (from[i + down] + (from[i + down + right] - from[i + down]) * (fx - x0) - top) * (fy - y0);
  };
  const out = new Uint8ClampedArray(rgba);
  const froms = [0, 0, 0, 0];
  const shares = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!hole[keep(Math.floor(y / ky), last) * side + keep(Math.floor(x / kx), last)]) continue;
      // Its four nearest small pixels each borrow from their own place; blended, so no hard step shows between them, the
      // nearest counting most (an even average of different grain is hardly grain).
      const fx = (x + 0.5) / kx - 0.5;
      const fy = (y + 0.5) / ky - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      for (let k = 0; k < 4; k++) {
        const px = keep(x0 + (k & 1), last);
        const py = keep(y0 + (k >> 1), last);
        const t = py * side + px;
        // A known pixel away from the hole has no match: its own place does.
        const matched = nx[t] || ny[t];
        const sx = matched ? keep(x + Math.round((nx[t] - px) * kx), w - 1) : x;
        const sy = matched ? keep(y + Math.round((ny[t] - py) * ky), h - 1) : y;
        froms[k] = sy * w + sx;
        shares[k] = ((k & 1 ? fx - x0 : x0 + 1 - fx) * (k >> 1 ? fy - y0 : y0 + 1 - fy)) ** 3;
      }
      const whole = shares[0] + shares[1] + shares[2] + shares[3];
      const q = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let detail = 0;
        for (let k = 0; k < 4; k++) if (shares[k]) detail += shares[k] * (rgba[froms[k] * 4 + c] - read(small, froms[k] % w, Math.floor(froms[k] / w), c));
        out[q + c] = read(filled, x, y, c) + detail / whole;
      }
      out[q + 3] = 255;
    }
  }
  return out;
}

let worker: Worker | undefined;
let asked = 0;

/** What the worker is asked: a spot healed, or (with `small`) the Remove brush's answer brought to full size. */
export interface HealJob {
  rgba: Uint8ClampedArray;
  w: number;
  h: number;
  hole: Uint8Array;
  small?: Uint8ClampedArray;
  filled?: Uint8ClampedArray;
  side?: number;
}

/** `heal` or `withDetail` in a worker, so the window keeps answering while a big spot is filled. */
export function healLater(job: HealJob): Promise<Uint8ClampedArray> {
  worker ??= new Worker(new URL("./heal.worker.ts", import.meta.url), { type: "module" });
  const id = ++asked;
  const w_ = worker;
  return new Promise((resolve, reject) => {
    const answer = (e: MessageEvent<{ id: number; rgba?: Uint8ClampedArray; error?: string }>) => {
      if (e.data.id !== id) return;
      w_.removeEventListener("message", answer);
      if (e.data.rgba) resolve(e.data.rgba);
      else reject(new Error(e.data.error ?? "The spot couldn't be healed."));
    };
    w_.addEventListener("message", answer);
    w_.postMessage({ id, ...job }, [job.rgba.buffer, job.hole.buffer]);
  });
}
