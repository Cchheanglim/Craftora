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
 * level's gaps taken from the one under it, grown back); `values` has 4 numbers a pixel. `only`: just the gaps it marks.
 */
function pushPull(values: Float32Array, weight: Float32Array, w: number, h: number, only?: Uint8Array) {
  if (w <= 1 && h <= 1) return;
  const [w2, h2] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const v2 = new Float32Array(w2 * h2 * 4);
  const k2 = new Float32Array(w2 * h2);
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
      if (weight[i] >= 1 || (only && !only[i])) continue;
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
  // The patches to match: every one with a missing pixel in it (the hole grown by R, across and then down).
  const across = new Uint8Array(w * h);
  const isTarget = new Uint8Array(w * h);
  for (let q = 0; q < w * h; q++) if (hole[q]) across.fill(1, q - Math.min(R, q % w), q + Math.min(R, w - 1 - (q % w)) + 1);
  const targets: number[] = [];
  // Where a match may sit: a whole patch inside the picture, none of it missing.
  const ok = new Uint8Array(w * h);
  let sources = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = y * w + x;
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R) && !isTarget[q]; yy++) isTarget[q] = across[yy * w + x];
      if (isTarget[q]) targets.push(q);
      else if (x >= R && y >= R && x < w - R && y < h - R) (ok[q] = 1), sources++;
    }
  }
  const nx = new Int32Array(w * h);
  const ny = new Int32Array(w * h);
  if (!sources) return { w, nx, ny };
  const nd = new Float32Array(w * h);
  /** How unalike the patch at (x, y) and the source patch at (sx, sy) are (stops once it's past `best`). */
  const distance = (x: number, y: number, sx: number, sy: number, best: number) => {
    const [top, bottom, left, right] = [Math.max(-R, -y), Math.min(R, h - 1 - y), Math.max(-R, -x), Math.min(R, w - 1 - x)];
    let sum = 0;
    for (let dy = top; dy <= bottom; dy++) {
      let a = ((y + dy) * w + x + left) * 4;
      let b = ((sy + dy) * w + sx + left) * 4;
      for (let dx = left; dx <= right; dx++, a += 4, b += 4) {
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
  const tryMatch = (t: number, x: number, y: number, sx: number, sy: number) => {
    if (sx < R || sy < R || sx >= w - R || sy >= h - R || !ok[sy * w + sx] || (sx === nx[t] && sy === ny[t])) return;
    const d = distance(x, y, sx, sy, nd[t]);
    if (d < nd[t]) {
      nd[t] = d;
      nx[t] = sx;
      ny[t] = sy;
    }
  };
  // Each pixel's vote: the known pixel its best-matching patch has there, and that patch's distance (an average of many
  // patches blurs a busy texture, and the next round then matches the blur).
  const voted = new Int32Array(w * h);
  const least = new Float32Array(w * h);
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
          voted[q] = (ny[t] + dy) * w + nx[t] + dx;
        }
      }
    }
  };
  if (start) {
    // The smaller copy's matches, read at this size, give the missing pixels their first look: this size's own detail,
    // not the smaller copy's blur (which would then match the plainest patches).
    vote(false);
    for (let q = 0; q < w * h; q++) if (hole[q] && least[q] < Infinity) for (let c = 0; c < 4; c++) px[q * 4 + c] = px[voted[q] * 4 + c];
    for (const t of targets) nd[t] = distance(t % w, Math.floor(t / w), nx[t], ny[t], Infinity);
  }
  // The smaller copy found where to look: from there on only close by (looking all over a big photo is slow, and finds
  // nothing better).
  const reach = start ? 16 : Math.max(w, h);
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
        for (let r = reach; r >= 1; r >>= 1) tryMatch(t, x, y, nx[t] + Math.round((rand() * 2 - 1) * r), ny[t] + Math.round((rand() * 2 - 1) * r));
      }
    }
    vote(false);
    for (let q = 0; q < w * h; q++) if (hole[q] && least[q] < Infinity) for (let c = 0; c < 4; c++) px[q * 4 + c] = px[voted[q] * 4 + c];
  }
  if (blend) {
    // The fill's guess for the known pixels within 2 of the hole, against what they are: that difference, smoothed over.
    vote(true);
    const diff = new Float32Array(w * h * 4);
    const known = new Float32Array(w * h);
    for (let q = 0; q < w * h; q++) {
      if (hole[q] || least[q] === Infinity) continue;
      const [x, y] = [q % w, Math.floor(q / w)];
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && hole[(y + dy) * w + x + dx]) near = true;
      if (!near) continue;
      for (let c = 0; c < 4; c++) diff[q * 4 + c] = px[q * 4 + c] - px[voted[q] * 4 + c];
      known[q] = 1;
    }
    if (known.some((k) => k)) {
      pushPull(diff, known, w, h, hole);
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
    matches = complete(level, i === levels.length - 1 ? 8 : Math.min(4, 2 ** i), rand, matches, i === 0);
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
  const diff = new Float32Array(w * h * 4);
  const known = new Float32Array(w * h);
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

/** The AI eraser's answer (lib/erase.ts): `filled`, a `side` × `side` picture of the whole, made up where `hole` marks. */
export interface Filled {
  filled: Uint8ClampedArray;
  side: number;
  hole: Uint8Array;
  /** Part of `filled` (`box`: x, y, width, height), 4 × as big with its detail redrawn (compose.ts `aiSharpen`). */
  crisp?: { px: Uint8ClampedArray; box: [number, number, number, number] };
}

/** RGBA pixels of a `w` × `h` picture read between them: channel `c` at (x, y), whose whole numbers are pixels' middles. */
function between(px: ArrayLike<number>, w: number, h: number, x: number, y: number, c: number) {
  const fx = Math.min(w - 1, Math.max(0, x));
  const fy = Math.min(h - 1, Math.max(0, y));
  const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
  const i = (y0 * w + x0) * 4 + c;
  const right = x0 < w - 1 ? 4 : 0;
  const down = y0 < h - 1 ? w * 4 : 0;
  const top = px[i] + (px[i + right] - px[i]) * (fx - x0);
  return top + (px[i + down] + (px[i + down + right] - px[i + down]) * (fx - x0) - top) * (fy - y0);
}

/**
 * The Remove brush's fill at full size: `rgba` (`w` × `h`) with the eraser's small answer blown up in its missing pixels.
 * That alone is soft and clean, so it gets `crisp`'s detail, only as much as makes it as sharp as the photo round the
 * hole, and then the photo's grain. The other pixels are left as they are.
 */
export function fullSize(rgba: Uint8ClampedArray, w: number, h: number, { filled, side, hole, crisp }: Filled): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const [kx, ky] = [side / w, side / h];
  const missing = (x: number, y: number) => hole[Math.floor((y + 0.5) * ky) * side + Math.floor((x + 0.5) * kx)] === 1;
  const [bx, by, bw, bh] = crisp?.box ?? [0, 0, side, side];
  // `crisp` shrunk back is the answer without the faint checks the eraser leaves in it, a little off in colour:
  // `calm` has the answer's own colour back, evened over 9 × 9.
  const plain = new Float32Array(crisp ? bw * bh * 4 : 0);
  if (crisp) for (let i = 0; i < crisp.px.length; i++) plain[((Math.floor(i / (bw * 64)) * bw + ((i >> 4) % bw)) << 2) + (i & 3)] += crisp.px[i] / 16;
  const calm = crisp ? plain.slice() : filled;
  for (let i = 0; i < plain.length; i++) {
    const [x, y] = [(i >> 2) % bw, Math.floor((i >> 2) / bw)];
    let [sum, n] = [0, 0];
    for (let yy = Math.max(0, y - 4); yy <= Math.min(bh - 1, y + 4); yy++)
      for (let xx = Math.max(0, x - 4); xx <= Math.min(bw - 1, x + 4); xx++, n++) sum += filled[((by + yy) * side + bx + xx) * 4 + (i & 3)] - plain[(yy * bw + xx) * 4 + (i & 3)];
    calm[i] += sum / n;
  }
  const soft = (x: number, y: number, c: number) => between(calm, bw, bh, (x + 0.5) * kx - bx - 0.5, (y + 0.5) * ky - by - 0.5, c);
  /** What sharpening added. */
  const detail = (x: number, y: number, c: number) => {
    if (!crisp) return 0;
    const [sx, sy] = [(x + 0.5) * kx - bx, (y + 0.5) * ky - by];
    return between(crisp.px, bw * 4, bh * 4, sx * 4 - 0.5, sy * 4 - 0.5, c) - between(plain, bw, bh, sx - 0.5, sy - 0.5, c);
  };
  // How sharp and how grainy the photo is, against the answer in the same places: the known pixels round the hole.
  const [x0, y0, x1, y1] = [Math.ceil(bx / kx), Math.ceil(by / ky), Math.min(w, Math.floor((bx + bw) / kx)), Math.min(h, Math.floor((by + bh) / ky))];
  let [photo, redrawn] = [0, 0];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (missing(x, y)) continue;
      photo += (rgba[(y * w + x) * 4 + 1] - soft(x, y, 1)) ** 2;
      redrawn += detail(x, y, 1) ** 2;
    }
  }
  const share = redrawn ? Math.min(1, Math.sqrt(photo / redrawn)) : 0;
  const made = (x: number, y: number, c: number) => soft(x, y, c) + (share && share * detail(x, y, c));
  /** The typical difference between a known pixel and its 3 × 3's average: grain, not edges (they're the few). */
  const grain = (read: (x: number, y: number) => number) => {
    const found: number[] = [];
    for (let y = y0 + 1; y < y1 - 1; y += 3) {
      for (let x = x0 + 1; x < x1 - 1; x += 3) {
        if (missing(x, y)) continue;
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += read(x + dx, y + dy);
        found.push(Math.abs(read(x, y) - sum / 9));
      }
    }
    return found.length ? found.sort((a, b) => a - b)[found.length >> 1] / 0.636 : 0;
  };
  const lacking = Math.sqrt(Math.max(0, grain((x, y) => rgba[(y * w + x) * 4 + 1]) ** 2 - grain((x, y) => made(x, y, 1)) ** 2));
  const rand = random(1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!missing(x, y)) continue;
      const speck = lacking && lacking * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
      const q = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[q + c] = made(x, y, c) + speck;
      out[q + 3] = 255;
    }
  }
  return out;
}

let worker: Worker | undefined;
let asked = 0;

/** What the worker is asked: a spot healed (`hole`), or the AI eraser's answer brought to full size. */
export type HealJob = { rgba: Uint8ClampedArray; w: number; h: number } & ({ hole: Uint8Array } | { answer: Filled });

/** `heal` or `fullSize` in a worker, so the window keeps answering while a big spot is filled. */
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
    w_.postMessage({ id, ...job }, [job.rgba.buffer]);
  });
}
