import { applyEdit } from "../project/actions";
import { placeAt, type PixelBox } from "../project/layerBox";
import { NO_CROP, STYLE_START, type Collage, type Crop, type Project } from "../project/model";

/**
 * Collage layouts (File > New collage, the Collage tool): grids of cells for 2 to 9 photos, each photo cropped to fill
 * its cell, and Scattered (photos turned a little with a white border, like prints on a table). The layout stays live:
 * changing it, the spacing or the corners places every photo again (App `relayoutCollage`).
 */
export interface Layout {
  id: string;
  /** How many photos it holds. */
  count: number;
  /** Rows of cells, top to bottom: how many cells in each (or, with `columns`, columns left to right). */
  rows: number[];
  columns?: boolean;
}

/** Scattered: no cells, the photos placed loosely (`scatter`). */
export const SCATTERED = "scattered";

const L = (count: number, rows: number[], columns = false): Layout => ({ id: `${columns ? "c" : "r"}${rows.join("")}`, count, rows, columns });

export const LAYOUTS: readonly Layout[] = [
  L(2, [2]),
  L(2, [1, 1]),
  L(3, [3]),
  L(3, [1, 2]),
  L(3, [2, 1]),
  L(3, [1, 2], true),
  L(4, [2, 2]),
  L(4, [1, 3]),
  L(4, [1, 3], true),
  L(4, [3, 1]),
  L(5, [2, 3]),
  L(5, [3, 2]),
  L(5, [1, 4]),
  L(5, [2, 3], true),
  L(6, [3, 3]),
  L(6, [2, 2, 2]),
  L(6, [1, 2, 3]),
  L(6, [3, 3], true),
  L(7, [3, 4]),
  L(7, [2, 3, 2]),
  L(7, [1, 3, 3]),
  L(8, [4, 4]),
  L(8, [3, 2, 3]),
  L(8, [2, 2, 2, 2]),
  L(9, [3, 3, 3]),
  L(9, [2, 3, 4]),
  L(9, [4, 1, 4]),
];

/** The layouts for `count` photos (at most 9 are laid out). */
export const layoutsFor = (count: number) => LAYOUTS.filter((l) => l.count === Math.min(9, count));

/**
 * The cells of `layout` on a `W` × `H` picture with `gap` px between them and round them, in order (top row first, left
 * to right; with columns, left column first, top to bottom). A row with one cell is half as tall again as the others.
 */
export function cellBoxes(layout: Layout, W: number, H: number, gap: number): PixelBox[] {
  const lines = layout.rows;
  const weights = lines.map((n) => (n === 1 && lines.length > 1 ? 1.5 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  // Along the lines (rows go down the picture, columns across) and across each line.
  const [along, across] = layout.columns ? [W, H] : [H, W];
  const room = along - gap * (lines.length + 1);
  const boxes: PixelBox[] = [];
  let at = gap;
  lines.forEach((n, i) => {
    const size = (room * weights[i]) / total;
    const each = (across - gap * (n + 1)) / n;
    for (let k = 0; k < n; k++) {
      const pos = gap + k * (each + gap);
      boxes.push(layout.columns ? { left: at, top: pos, width: size, height: each } : { left: pos, top: at, width: each, height: size });
    }
    at += size + gap;
  });
  return boxes;
}

/**
 * The crop that fills a `cell` (width / height) with a photo of shape `picture` (width / height), keeping the photo's
 * place in it from `old` (its share of what's cut each side), centred when it had none. `zoom`: that much closer.
 */
export function cellCrop(picture: number, cell: number, old: Crop = NO_CROP, zoom = 1): Crop {
  // The share of the photo's width and height that shows.
  const [wide, high] = picture > cell ? [cell / picture, 1] : [1, picture / cell];
  // At least a crop's 5% stays each way.
  const near = Math.max(1, Math.min(zoom, Math.min(wide, high) / 0.051));
  const [w, h] = [wide / near, high / near];
  const pan = (a: number, b: number) => (a + b > 1e-6 ? a / (a + b) : 0.5);
  const [px, py] = [pan(old.left, old.right), pan(old.top, old.bottom)];
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  return { left: round((1 - w) * px), right: round((1 - w) * (1 - px)), top: round((1 - h) * py), bottom: round((1 - h) * (1 - py)) };
}

/** A photo's crop moved by `dx`, `dy` (shares of its shown width and height) inside the same window: a drag in its cell. */
export function panCrop(crop: Crop, dx: number, dy: number): Crop {
  const [w, h] = [1 - crop.left - crop.right, 1 - crop.top - crop.bottom];
  const move = (a: number, b: number, d: number, shown: number) => {
    const free = a + b;
    const to = Math.min(free, Math.max(0, a - d * shown));
    return [to, free - to];
  };
  const [left, right] = move(crop.left, crop.right, dx, w);
  const [top, bottom] = move(crop.top, crop.bottom, dy, h);
  return { left, right, top, bottom };
}

/**
 * Scattered: where photo `i` of `n` goes on a `W` × `H` picture (its box for a photo of shape `picture`, w / h) and how
 * far it's turned: a loose grid, each moved and turned a little (the same each time for the same photos).
 */
export function scatter(i: number, n: number, picture: number, W: number, H: number): { box: PixelBox; angle: number } {
  const cols = Math.ceil(Math.sqrt(n * (W / H)));
  const rows = Math.ceil(n / cols);
  const [cw, ch] = [W / cols, H / rows];
  const wobble = (k: number) => {
    const v = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v) - 0.5;
  };
  // Nearly its share (neighbours overlap a little, as prints on a table do), kept on the picture with a margin.
  const long = Math.min(cw, ch) * 0.85;
  const [w, h] = picture >= 1 ? [long, long / picture] : [long * picture, long];
  const keep = (v: number, half: number, total: number) => Math.min(total - half - total * 0.03, Math.max(half + total * 0.03, v));
  const cx = keep((i % cols + 0.5 + wobble(1) * 0.5) * cw, w / 2, W);
  const cy = keep((Math.floor(i / cols) + 0.5 + wobble(2) * 0.5) * ch, h / 2, H);
  return { box: { left: cx - w / 2, top: cy - h / 2, width: w, height: h }, angle: Math.round(wobble(3) * 24 * 10) / 10 };
}

/** A rounded corner mask for a cell `w` × `h`, radius `corner` of its shorter side, as a PNG data URL (white shows). */
export function cornerMask(w: number, h: number, corner: number): string {
  const k = 512 / Math.max(w, h);
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, Math.min(c.width, c.height) * corner);
  g.fill();
  return c.toDataURL("image/png");
}

/**
 * `p` with collage `c` laid out: each cell's photo cropped to fill its cell (where it was moved to in it kept) and placed
 * there, round corners as its layer mask; Scattered: each photo whole, placed loosely and turned, with a white border
 * and a soft shadow. `aspects`: each photo's own width / height. Photos gone from the picture are left out; under two,
 * the collage ends. `was`: the collage before, so masks and borders it gave are taken back when they no longer apply.
 * A quarter turn is undone (a cell is upright).
 */
export function layCollage(p: Project, c: Collage, aspects: Record<string, number>, was?: Collage): Project {
  const image = p.image;
  if (!image) return p;
  const { width: W, height: H } = image;
  const cells = c.cells.filter((id) => p.clips.some((x) => x.id === id) && aspects[id] > 0);
  if (cells.length < 2) return applyEdit(p, { type: "setCollage", collage: undefined });
  const layout = c.layout === SCATTERED ? undefined : (LAYOUTS.find((l) => l.id === c.layout && l.count === Math.min(9, cells.length)) ?? layoutsFor(cells.length)[0]);
  let next = applyEdit(p, { type: "setCollage", collage: { ...c, layout: layout?.id ?? SCATTERED, cells } });
  const boxes = layout ? cellBoxes(layout, W, H, c.spacing * Math.min(W, H)) : [];
  const [wasScattered, hadCorners] = [was?.layout === SCATTERED, (was?.corner ?? 0) > 0];
  cells.forEach((id, i) => {
    const clip = next.clips.find((x) => x.id === id)!;
    const picture = aspects[id];
    const upright = { rotate: undefined, fill: false, aspect: undefined };
    if (!layout || i >= boxes.length) {
      const { box, angle } = scatter(i, cells.length, picture, W, H);
      const style = { ...clip.style, stroke: { color: "#ffffff", size: 0.008 }, shadow: { ...STYLE_START.shadow, opacity: 0.4 } };
      next = applyEdit(next, { type: "updateClip", clipId: id, patch: { ...upright, crop: NO_CROP, angle, ...placeAt({ ...clip, ...upright, crop: NO_CROP }, picture, W, H, box), style } });
      if (hadCorners) next = applyEdit(next, { type: "setMask", clipId: id, mask: null });
      return;
    }
    const box = boxes[i];
    const crop = cellCrop(picture, box.width / box.height, wasScattered ? NO_CROP : clip.crop);
    // Scattered's border and shadow come off (the layer's other style effects stay).
    const { stroke: _stroke, shadow: _shadow, ...own } = clip.style ?? {};
    const style = wasScattered ? (Object.keys(own).length ? own : undefined) : clip.style;
    next = applyEdit(next, { type: "updateClip", clipId: id, patch: { ...upright, crop, angle: 0, ...placeAt({ ...clip, ...upright, crop }, picture, W, H, box), style } });
    if (c.corner > 0 || hadCorners) next = applyEdit(next, { type: "setMask", clipId: id, mask: c.corner > 0 ? cornerMask(box.width, box.height, c.corner) : null });
  });
  return next;
}
