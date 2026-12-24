/**
 * Follow a moving thing: where a box drawn round something in one picture of a video is in the next ones. Points inside
 * the box are found again in each new picture (optical flow, there and back, so a point that got lost is known), their
 * middle move and spread give the box's own; what the thing looks like then puts it right, notices when it's hidden, and
 * finds it again.
 */

/** A grey picture: one value (0-255) per pixel. */
export interface Grey {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/** The thing's box in the picture's pixels: its middle and its size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const LEVELS = 4;
/** Points across and down the box, and the reach of the patch round each that's looked for. */
const GRID = 9;
const REACH = 4;
/** A look is the box in this many squares each way, compared in this many pieces each way. */
const LOOK = 20;
const PIECES = 2;
/** How alike (-1 to 1) the thing must be to count as still there, and to be taken for it after it was hidden. */
const THERE = 0.55;
const AGAIN = 0.8;
/** Looks kept: the first and those it turned into, each at least this much like the first, or they'd become what's beside it. */
const LOOKS = 8;
const FIRST = 0.4;
/** Found again: this much like the first look, and this much more than anywhere else, or it could be someone else. */
const FIRST_AGAIN = 0.5;
const CLEARLY = 0.09;
/** The share of the thing that must be in the picture. */
const SEEN = 0.45;
/** The share of its points that must move together for a new look to be kept: fewer when something passes in front. */
const TOGETHER = 0.85;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];

interface Level extends Grey {
  data: Float32Array;
}

/** The picture and smaller ones, each half the size of the one before (all the same kind of numbers: far quicker to read). */
function pyramid(picture: Grey): Level[] {
  const all: Level[] = [{ ...picture, data: Float32Array.from(picture.data) }];
  while (all.length < LEVELS) {
    const { width, height, data } = all[all.length - 1];
    const [w, h] = [width >> 1, height >> 1];
    if (Math.min(w, h) < 4 * REACH) break;
    const half = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = 2 * y * width + 2 * x;
        half[y * w + x] = (data[at] + data[at + 1] + data[at + width] + data[at + width + 1]) / 4;
      }
    }
    all.push({ width: w, height: h, data: half });
  }
  return all;
}

/** The value between pixels; past the edge, the edge's. */
function valueAt(picture: Level, x: number, y: number): number {
  const { width, data } = picture;
  const cx = x < 0 ? 0 : x > width - 1.001 ? width - 1.001 : x;
  const cy = y < 0 ? 0 : y > picture.height - 1.001 ? picture.height - 1.001 : y;
  const ix = cx | 0;
  const iy = cy | 0;
  const fx = cx - ix;
  const fy = cy - iy;
  const at = iy * width + ix;
  return (data[at] * (1 - fx) + data[at + 1] * fx) * (1 - fy) + (data[at + width] * (1 - fx) + data[at + width + 1] * fx) * fy;
}

const SIDE = 2 * REACH + 1;
/** The patch with a pixel more all round, for the slopes at its edge. */
const WIDE = SIDE + 2;
const wide = new Float32Array(WIDE * WIDE);
const patch = new Float32Array(SIDE * SIDE);
const slopeX = new Float32Array(SIDE * SIDE);
const slopeY = new Float32Array(SIDE * SIDE);

/** Where the point (x, y) of `from` is in `to` (Lucas-Kanade, small pictures first), looking first at (gx, gy); null on a plain spot. */
function movePoint(from: Level[], to: Level[], x: number, y: number, gx: number, gy: number): [number, number] | null {
  let [dx, dy] = [(gx - x) / 2 ** from.length, (gy - y) / 2 ** from.length];
  for (let level = from.length - 1; level >= 0; level--) {
    [dx, dy] = [dx * 2, dy * 2];
    const [a, b] = [from[level], to[level]];
    // A pixel's middle stays its middle in the smaller pictures.
    const [px, py] = [(x + 0.5) / 2 ** level - 0.5, (y + 0.5) / 2 ** level - 0.5];
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (let j = 0, n = 0; j < WIDE; j++) for (let i = 0; i < WIDE; i++, n++) wide[n] = valueAt(a, px + i - REACH - 1, py + j - REACH - 1);
    for (let j = 0, n = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++, n++) {
        const m = (j + 1) * WIDE + i + 1;
        patch[n] = wide[m];
        slopeX[n] = (wide[m + 1] - wide[m - 1]) / 2;
        slopeY[n] = (wide[m + WIDE] - wide[m - WIDE]) / 2;
        xx += slopeX[n] * slopeX[n];
        xy += slopeX[n] * slopeY[n];
        yy += slopeY[n] * slopeY[n];
      }
    }
    const det = xx * yy - xy * xy;
    // Its weaker direction hardly changes: a plain spot, or an edge that could have slid along itself.
    if ((xx + yy - Math.sqrt((xx - yy) ** 2 + 4 * xy * xy)) / 2 < SIDE * SIDE * 0.5) {
      if (level === 0) return null;
      continue;
    }
    for (let step = 0; step < 10; step++) {
      let ex = 0;
      let ey = 0;
      for (let j = -REACH, n = 0; j <= REACH; j++) {
        for (let i = -REACH; i <= REACH; i++, n++) {
          const off = patch[n] - valueAt(b, px + dx + i, py + dy + j);
          ex += off * slopeX[n];
          ey += off * slopeY[n];
        }
      }
      const [sx, sy] = [(yy * ex - xy * ey) / det, (xx * ey - xy * ex) / det];
      [dx, dy] = [dx + sx, dy + sy];
      if (Math.abs(sx) + Math.abs(sy) < 0.02) break;
    }
  }
  return Number.isFinite(dx + dy) ? [x + dx, y + dy] : null;
}

/** What's in the box, small; the squares outside the picture are NaN. */
function lookAt(pictures: Level[], box: Box): Float32Array {
  const level = clamp(Math.round(Math.log2(Math.min(box.w, box.h) / LOOK)), 0, pictures.length - 1);
  const { width, height } = pictures[0];
  const [k, look] = [2 ** level, new Float32Array(LOOK * LOOK)];
  for (let j = 0, n = 0; j < LOOK; j++) {
    const y = box.y + ((j + 0.5) / LOOK - 0.5) * box.h;
    for (let i = 0; i < LOOK; i++, n++) {
      const x = box.x + ((i + 0.5) / LOOK - 0.5) * box.w;
      look[n] = x < 0 || y < 0 || x > width - 1 || y > height - 1 ? NaN : valueAt(pictures[level], (x + 0.5) / k - 0.5, (y + 0.5) / k - 0.5);
    }
  }
  return look;
}

/**
 * How alike two looks are, whatever their brightness and contrast: 1 the same, 0 not at all; -1 with too little to
 * compare. Piece by piece: as a whole, any light and dark side by side is a bit like any other.
 */
function alike(a: Float32Array, b: Float32Array): number {
  const side = LOOK / PIECES;
  let [total, weight, seen] = [0, 0, 0];
  for (let piece = 0; piece < PIECES * PIECES; piece++) {
    const first = Math.floor(piece / PIECES) * side * LOOK + (piece % PIECES) * side;
    let n = 0;
    let sa = 0;
    let sb = 0;
    let aa = 0;
    let bb = 0;
    let ab = 0;
    for (let j = 0; j < side; j++) {
      for (let i = first + j * LOOK, end = i + side; i < end; i++) {
        const p = a[i];
        const q = b[i];
        if (p !== p || q !== q) continue;
        n++;
        sa += p;
        sb += q;
        aa += p * p;
        bb += q * q;
        ab += p * q;
      }
    }
    seen += n;
    if (n < (side * side) / 2) continue;
    const [va, vb] = [aa - (sa * sa) / n, bb - (sb * sb) / n];
    weight++;
    // Plain in both is alike enough to say nothing; plain in one of them is not alike.
    if (va < 4 * n && vb < 4 * n) weight--;
    else if (va >= n && vb >= n) total += (ab - (sa * sb) / n) / Math.sqrt(va * vb);
  }
  // One piece that happens to match isn't the thing.
  return seen < a.length * SEEN ? -1 : total / Math.max(weight, PIECES);
}

/** Follows one box: `next` with each new picture in turn (forwards or backwards). */
export class Follower {
  private before: Level[];
  private looks: Float32Array[];
  private last: Box;
  private hidden = 0;
  private together = 0;
  /** How far it moves from one picture to the next, lately. */
  private speed = 0;

  constructor(picture: Grey, box: Box) {
    this.before = pyramid(picture);
    this.last = { ...box };
    this.looks = [lookAt(this.before, box)];
  }

  /** Where the thing is in the next picture; null while it's hidden or gone. */
  next(picture: Grey): Box | null {
    const now = pyramid(picture);
    const moved = this.hidden ? null : this.flow(now);
    const steady = moved && this.settle(now, moved);
    const found = steady && steady.like >= THERE ? steady : this.search(now);
    this.before = now;
    if (!found) {
      this.hidden++;
      return null;
    }
    this.hidden = 0;
    if (found === steady) this.speed += (Math.hypot(found.box.x - this.last.x, found.box.y - this.last.y) - this.speed) / 8;
    this.last = found.box;
    // It looks different by now (it turned, the light changed): that's kept too, while it's surely still the same thing.
    if (found === steady && this.together >= TOGETHER && found.like < 0.9 && found.like > 0.7) {
      const look = lookAt(now, found.box);
      if (alike(look, this.looks[0]) >= FIRST) this.looks.push(look);
      if (this.looks.length > LOOKS) this.looks.splice(1, 1);
    }
    return found.box;
  }

  /** How much what's in the box is like the thing, in whichever look of it is nearest. */
  private like(pictures: Level[], box: Box): number {
    const look = lookAt(pictures, box);
    let like = -1;
    for (const known of this.looks) like = Math.max(like, alike(look, known));
    return like;
  }

  /** The box moved and grown as most points in it did; null when too few could be found again. */
  private flow(now: Level[]): Box | null {
    const { x, y, w, h } = this.last;
    const points: { from: [number, number]; to: [number, number]; off: number }[] = [];
    let tried = 0;
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const from: [number, number] = [x + ((i + 0.5) / GRID - 0.5) * w * 0.9, y + ((j + 0.5) / GRID - 0.5) * h * 0.9];
        if (from[0] < 0 || from[1] < 0 || from[0] >= now[0].width || from[1] >= now[0].height) continue;
        tried++;
        const to = movePoint(this.before, now, ...from, ...from);
        const back = to && movePoint(now, this.before, ...to, ...from);
        if (back) points.push({ from, to, off: Math.hypot(back[0] - from[0], back[1] - from[1]) });
      }
    }
    // The half that came back closest to where it started.
    points.sort((a, b) => a.off - b.off);
    const good = points.slice(0, Math.max(6, Math.ceil(points.length / 2))).filter((p) => p.off < Math.max(1, Math.min(w, h) * 0.05));
    if (good.length < 6) return null;
    const grown: number[] = [];
    for (let a = 0; a < good.length; a++) {
      for (let b = a + 1; b < good.length; b++) {
        const was = Math.hypot(good[a].from[0] - good[b].from[0], good[a].from[1] - good[b].from[1]);
        if (was > Math.min(w, h) * 0.2) grown.push(Math.hypot(good[a].to[0] - good[b].to[0], good[a].to[1] - good[b].to[1]) / was);
      }
    }
    const k = grown.length ? clamp(median(grown), 0.9, 1.1) : 1;
    const at = { x: median(good.map((p) => p.to[0] - k * (p.from[0] - x))), y: median(good.map((p) => p.to[1] - k * (p.from[1] - y))) };
    const reach = Math.max(1, Math.min(w, h) * 0.05);
    this.together = points.filter((p) => Math.hypot(p.to[0] - k * (p.from[0] - x) - at.x, p.to[1] - k * (p.from[1] - y) - at.y) < reach).length / tried;
    return { ...at, w: w * k, h: h * k };
  }

  /** The box nudged to where it looks most like the thing, so small mistakes don't add up. */
  private settle(now: Level[], start: Box): { box: Box; like: number } {
    let box = start;
    let like = this.like(now, box);
    for (let step = Math.max(1, Math.min(start.w, start.h) / 24); step > 0.2; step /= 2) {
      for (let better = true, tries = 0; better && tries < 6; tries++) {
        better = false;
        const grow = 1 + (2 * step) / Math.min(start.w, start.h);
        for (const [dx, dy, k] of [[step, 0, 1], [-step, 0, 1], [0, step, 1], [0, -step, 1], [0, 0, grow], [0, 0, 1 / grow]] as const) {
          const other = { x: box.x + dx, y: box.y + dy, w: box.w * k, h: box.h * k };
          if (Math.abs(other.w / start.w - 1) > 0.08) continue;
          const value = this.like(now, other);
          if (value > like + 1e-4) [box, like, better] = [other, value, true];
        }
      }
    }
    return { box, like };
  }

  /** Looks for the thing round where it was last, as far as it could have gone by now; null when it isn't there for sure. */
  private search(now: Level[]): { box: Box; like: number } | null {
    const { x, y, w, h } = this.last;
    const { width, height } = now[0];
    const far = Math.max(w, h) * 0.3 + (this.hidden + 1) * (1.5 * this.speed + 0.01 * Math.max(w, h));
    const step = Math.max(2, Math.min(w, h) / 7);
    const best: { box: Box; like: number }[] = [];
    for (let cy = Math.max(h * 0.35, y - far); cy <= Math.min(height - h * 0.35, y + far); cy += step) {
      for (let cx = Math.max(w * 0.35, x - far); cx <= Math.min(width - w * 0.35, x + far); cx += step) {
        const box = { x: cx, y: cy, w, h };
        best.push({ box, like: this.like(now, box) });
      }
    }
    // The likeliest places, looked at closely, a little nearer and further away too.
    best.sort((a, b) => b.like - a.like);
    const elsewhere = (a: Box, b: Box) => Math.abs(a.x - b.x) > w / 2 || Math.abs(a.y - b.y) > h / 2;
    const rival = best.find((b) => elsewhere(b.box, best[0].box));
    const close = [...best.slice(0, 4), ...(rival ? [rival] : [])].flatMap((b) => [1, 0.87, 1.15].map((k) => this.settle(now, { ...b.box, w: w * k, h: h * k })));
    const found = close.sort((a, b) => b.like - a.like)[0];
    if (!found || found.like < AGAIN || alike(lookAt(now, found.box), this.looks[0]) < FIRST_AGAIN) return null;
    return close.some((c) => elsewhere(c.box, found.box) && c.like > found.like - CLEARLY) ? null : found;
  }
}
