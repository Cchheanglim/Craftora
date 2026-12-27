import { randomFrom } from "./brushTextures";
import { stampCanvas, type StampId } from "./stamps";

/**
 * Frames round the whole picture (the Image editor's Frames tool), drawn by code. The picture grows by the frame's room
 * (nothing of it is hidden) and the frame is a layer over it, see-through in the middle. Simple ones come in the front
 * colour; the rest in their own.
 */
export type FrameGroup = "Simple" | "Photo" | "Decorative" | "Seasonal";
export const FRAME_GROUPS: readonly FrameGroup[] = ["Simple", "Photo", "Decorative", "Seasonal"];

export interface FrameStyle {
  id: string;
  label: string;
  group: FrameGroup;
  /** Room added on the left, top, right and bottom, as shares of the picture's shorter side. */
  room: [number, number, number, number];
}

export const FRAMES: readonly FrameStyle[] = [
  { id: "line", label: "Thin line", group: "Simple", room: [0.015, 0.015, 0.015, 0.015] },
  { id: "thick", label: "Thick line", group: "Simple", room: [0.05, 0.05, 0.05, 0.05] },
  { id: "double", label: "Double line", group: "Simple", room: [0.045, 0.045, 0.045, 0.045] },
  { id: "rounded", label: "Rounded", group: "Simple", room: [0.035, 0.035, 0.035, 0.035] },
  { id: "shadow", label: "Shadow", group: "Simple", room: [0.07, 0.07, 0.07, 0.07] },
  { id: "polaroid", label: "Polaroid", group: "Photo", room: [0.05, 0.05, 0.05, 0.2] },
  { id: "film", label: "Film strip", group: "Photo", room: [0.02, 0.12, 0.02, 0.12] },
  { id: "stamp", label: "Stamp edge", group: "Photo", room: [0.075, 0.075, 0.075, 0.075] },
  { id: "oldphoto", label: "Old photo", group: "Photo", room: [0.055, 0.055, 0.055, 0.055] },
  { id: "torn", label: "Torn paper", group: "Decorative", room: [0.08, 0.08, 0.08, 0.08] },
  { id: "brush", label: "Brush edge", group: "Decorative", room: [0.07, 0.07, 0.07, 0.07] },
  { id: "vintage", label: "Photo corners", group: "Decorative", room: [0.07, 0.07, 0.07, 0.07] },
  { id: "ornate", label: "Gold", group: "Decorative", room: [0.07, 0.07, 0.07, 0.07] },
  { id: "snow", label: "Snow", group: "Seasonal", room: [0.1, 0.1, 0.1, 0.1] },
  { id: "flowers", label: "Flowers", group: "Seasonal", room: [0.1, 0.1, 0.1, 0.1] },
  { id: "hearts", label: "Hearts", group: "Seasonal", room: [0.1, 0.1, 0.1, 0.1] },
  { id: "confetti", label: "Confetti", group: "Seasonal", room: [0.1, 0.1, 0.1, 0.1] },
];

/** Frame `f`'s room round a `W` × `H` picture, in whole pixels: left, top, right, bottom. */
export function frameRoom(f: FrameStyle, W: number, H: number): [number, number, number, number] {
  const u = Math.min(W, H);
  return f.room.map((r) => Math.max(1, Math.round(r * u))) as [number, number, number, number];
}

const SEASON: Partial<Record<string, { mat: string; stamp: StampId }>> = {
  snow: { mat: "#cfe6f7", stamp: "snow" },
  flowers: { mat: "#fff1f4", stamp: "flowers" },
  hearts: { mat: "#ffe0e8", stamp: "hearts" },
  confetti: { mat: "#ffffff", stamp: "confetti" },
};

/**
 * Frame `f` for a picture `W` × `H` (the old size) grown by `room`: a canvas the new size, the picture's place in it
 * see-through (unless the frame lies over its edge), simple frames in `ink`.
 */
export function frameCanvas(f: FrameStyle, W: number, H: number, room: [number, number, number, number], ink: string): HTMLCanvasElement {
  const [l, t, r, b] = room;
  const [cw, ch] = [W + l + r, H + t + b];
  const c = document.createElement("canvas");
  [c.width, c.height] = [cw, ch];
  const g = c.getContext("2d")!;
  const u = Math.min(W, H) / 100;
  const rand = randomFrom(FRAMES.indexOf(f) + 17);
  /** The whole frame filled, then the picture's place made see-through again. */
  const mat = (fill: string | CanvasGradient) => {
    g.fillStyle = fill;
    g.fillRect(0, 0, cw, ch);
  };
  const hole = () => g.clearRect(l, t, W, H);
  /** The canvas's edge as a rough line (torn, deckled): points round it pushed in by up to `depth`. */
  const roughEdge = (inset: number, depth: number, step: number) => {
    g.beginPath();
    const pts: [number, number][] = [];
    for (let x = 0; x <= cw; x += step) pts.push([x, inset + rand() * depth]);
    for (let y = 0; y <= ch; y += step) pts.push([cw - inset - rand() * depth, y]);
    for (let x = cw; x >= 0; x -= step) pts.push([x, ch - inset - rand() * depth]);
    for (let y = ch; y >= 0; y -= step) pts.push([inset + rand() * depth, y]);
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  };
  switch (f.id) {
    case "line":
    case "thick":
      mat(ink);
      hole();
      break;
    case "double": {
      // Two lines in the ink on white.
      mat("#ffffff");
      g.strokeStyle = ink;
      g.lineWidth = l * 0.28;
      g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, cw - g.lineWidth, ch - g.lineWidth);
      g.lineWidth = l * 0.14;
      g.strokeRect(l - l * 0.32, t - t * 0.32, W + l * 0.64, H + t * 0.64);
      hole();
      break;
    }
    case "rounded": {
      // A border with round corners outside, and round inside over the picture's corners.
      const [ro, ri] = [l * 2.2, l * 1.6];
      g.fillStyle = ink;
      g.beginPath();
      g.roundRect(0, 0, cw, ch, ro);
      g.fill();
      g.globalCompositeOperation = "destination-out";
      g.beginPath();
      g.roundRect(l, t, W, H, ri);
      g.fill();
      g.globalCompositeOperation = "source-over";
      break;
    }
    case "shadow": {
      // A light mat with the picture lifted off it.
      mat("#f2f2f0");
      g.save();
      g.shadowColor = "rgba(0,0,0,0.45)";
      g.shadowBlur = l * 0.5;
      g.shadowOffsetY = l * 0.15;
      g.fillStyle = "#000";
      g.fillRect(l, t, W, H);
      g.restore();
      hole();
      break;
    }
    case "polaroid": {
      mat("#fbfaf6");
      g.strokeStyle = "rgba(0,0,0,0.08)";
      g.lineWidth = Math.max(1, u * 0.25);
      g.strokeRect(l - g.lineWidth / 2, t - g.lineWidth / 2, W + g.lineWidth, H + g.lineWidth);
      hole();
      break;
    }
    case "film": {
      // Black bands with sprocket holes.
      mat("#141414");
      hole();
      g.fillStyle = "#e9e6df";
      const [hw, hh] = [t * 0.32, t * 0.42];
      const gap = hw * 2.1;
      for (const y of [(t - hh) / 2, ch - (b + hh) / 2]) {
        for (let x = gap / 2; x < cw - hw; x += gap) {
          g.beginPath();
          g.roundRect(x, y, hw, hh, hw * 0.2);
          g.fill();
        }
      }
      break;
    }
    case "stamp": {
      // A dark card, the stamp's white paper on it with its punched edge.
      mat("#2b2b2b");
      const inset = l * 0.18;
      const rr = l * 0.1;
      g.fillStyle = "#ffffff";
      g.fillRect(inset, inset, cw - 2 * inset, ch - 2 * inset);
      g.fillStyle = "#2b2b2b";
      const along = (len: number) => Math.max(2, Math.round(len / (rr * 3)));
      for (const [x0, y0, x1, y1] of [[inset, inset, cw - inset, inset], [inset, ch - inset, cw - inset, ch - inset], [inset, inset, inset, ch - inset], [cw - inset, inset, cw - inset, ch - inset]]) {
        const n = along(Math.hypot(x1 - x0, y1 - y0));
        for (let i = 0; i <= n; i++) {
          g.beginPath();
          g.arc(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, rr, 0, 2 * Math.PI);
          g.fill();
        }
      }
      hole();
      break;
    }
    case "oldphoto": {
      // Cream paper with a deckled edge on a brown card, and a warm fade over the picture's edges.
      mat("#5b4636");
      g.fillStyle = "#efe4cc";
      roughEdge(l * 0.12, l * 0.12, Math.max(3, l * 0.12));
      g.fill();
      hole();
      // Each edge of the picture: from the edge (warm brown) to nothing, a little way in.
      const [dy, dx] = [H * 0.08, W * 0.06];
      for (const [x0, y0, x1, y1, box] of [
        [0, t, 0, t + dy, [l, t, W, dy]],
        [0, t + H, 0, t + H - dy, [l, t + H - dy, W, dy]],
        [l, 0, l + dx, 0, [l, t, dx, H]],
        [l + W, 0, l + W - dx, 0, [l + W - dx, t, dx, H]],
      ] as const) {
        const grad = g.createLinearGradient(x0, y0, x1, y1);
        grad.addColorStop(0, "rgba(110,74,30,0.35)");
        grad.addColorStop(1, "rgba(110,74,30,0)");
        g.fillStyle = grad;
        g.fillRect(...box);
      }
      break;
    }
    case "torn": {
      // White paper torn along its edge, on brown card, its torn edge a little over the picture.
      mat("#a9835a");
      g.fillStyle = "#fdfcf8";
      roughEdge(l * 0.2, l * 0.25, Math.max(3, l * 0.08));
      g.fill();
      g.globalCompositeOperation = "destination-out";
      g.beginPath();
      const pts: [number, number][] = [];
      const d = l * 0.18;
      const step = Math.max(3, l * 0.06);
      for (let x = l; x <= l + W; x += step) pts.push([x, t + rand() * d]);
      for (let y = t; y <= t + H; y += step) pts.push([l + W - rand() * d, y]);
      for (let x = l + W; x >= l; x -= step) pts.push([x, t + H - rand() * d]);
      for (let y = t + H; y >= t; y -= step) pts.push([l + rand() * d, y]);
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fill();
      g.globalCompositeOperation = "source-over";
      break;
    }
    case "brush": {
      // A dark painted border, its inside edge brushed over the picture's edge.
      mat("#1d1d1d");
      g.globalCompositeOperation = "destination-out";
      g.fillRect(l + l * 0.6, t + l * 0.6, W - l * 1.2, H - l * 1.2);
      g.fillStyle = "#000";
      // Dabs along the inside edge take paint away unevenly.
      for (let i = 0; i < 900; i++) {
        const side = i % 4;
        const s = rand();
        const [x, y] = side === 0 ? [l + s * W, t + rand() * l * 0.7] : side === 1 ? [l + s * W, t + H - rand() * l * 0.7] : side === 2 ? [l + rand() * l * 0.7, t + s * H] : [l + W - rand() * l * 0.7, t + s * H];
        g.beginPath();
        g.ellipse(x, y, l * (0.15 + 0.3 * rand()), l * (0.05 + 0.1 * rand()), side < 2 ? 0 : Math.PI / 2, 0, 2 * Math.PI);
        g.fill();
      }
      g.globalCompositeOperation = "source-over";
      break;
    }
    case "vintage": {
      // A cream album page, black corners holding the picture.
      mat("#f1ead9");
      hole();
      g.fillStyle = "#1e1e1e";
      const k = Math.min(W, H) * 0.09;
      for (const [x, y, sx, sy] of [[l, t, 1, 1], [l + W, t, -1, 1], [l, t + H, 1, -1], [l + W, t + H, -1, -1]]) {
        g.beginPath();
        g.moveTo(x - sx * k * 0.12, y - sy * k * 0.12);
        g.lineTo(x + sx * k, y - sy * k * 0.12);
        g.lineTo(x - sx * k * 0.12, y + sy * k);
        g.closePath();
        g.fill();
      }
      break;
    }
    case "ornate": {
      // A gold frame: bands lit from the top left, a fine line inside.
      const gold = (a: [number, number, number, number], from: string, to: string) => {
        const grad = g.createLinearGradient(0, 0, cw, ch);
        grad.addColorStop(0, from);
        grad.addColorStop(0.5, to);
        grad.addColorStop(1, from);
        g.fillStyle = grad;
        g.fillRect(...a);
      };
      gold([0, 0, cw, ch], "#8a6a1f", "#f3d77a");
      gold([l * 0.25, t * 0.25, cw - l * 0.5, ch - t * 0.5], "#c49b3c", "#fff0b5");
      gold([l * 0.55, t * 0.55, cw - l * 1.1, ch - t * 1.1], "#7a5a14", "#d9b552");
      g.strokeStyle = "#5c4210";
      g.lineWidth = Math.max(1, l * 0.04);
      g.strokeRect(l - l * 0.1, t - t * 0.1, W + l * 0.2, H + t * 0.2);
      hole();
      break;
    }
    default: {
      // Seasonal: a mat with its stamps scattered round it.
      const season = SEASON[f.id];
      if (!season) break;
      mat(season.mat);
      hole();
      const size = l * 0.75;
      const n = Math.round(((cw + ch) * 2) / (size * 1.1));
      for (let i = 0; i < n * 1.6; i++) {
        // Anywhere in the room round the picture.
        const along = rand() * 2 * (cw + ch);
        const across = rand() * l;
        let [x, y] = [0, 0];
        if (along < cw) [x, y] = [along, across];
        else if (along < cw + ch) [x, y] = [cw - across, along - cw];
        else if (along < 2 * cw + ch) [x, y] = [along - cw - ch, ch - across];
        else [x, y] = [across, along - 2 * cw - ch];
        const s = size * (0.55 + 0.45 * rand());
        const stamp = stampCanvas(season.stamp, s, Math.floor(rand() * 6));
        g.save();
        g.translate(x, y);
        g.rotate((rand() - 0.5) * 1.2);
        g.drawImage(stamp, -s / 2, -s / 2);
        g.restore();
      }
      // The picture's place stays clear (stamps near it would cover its edge).
      hole();
    }
  }
  return c;
}

/** A frame's tile: the frame round a little made-up picture (sky, hills), simple ones in `ink`, as a data URL. */
const tiles = new Map<string, string>();
export function frameTile(f: FrameStyle, ink: string) {
  const key = `${f.id} ${ink}`;
  let url = tiles.get(key);
  if (url) return url;
  const [W, H] = [160, 110];
  const room = frameRoom(f, W, H);
  const c = frameCanvas(f, W, H, room, ink);
  const g = c.getContext("2d")!;
  g.globalCompositeOperation = "destination-over";
  const sky = g.createLinearGradient(0, room[1], 0, room[1] + H);
  sky.addColorStop(0, "#7fb2e5");
  sky.addColorStop(1, "#d9ecfb");
  g.fillStyle = "#5c9a4a";
  g.beginPath();
  g.moveTo(room[0], room[1] + H * 0.7);
  g.quadraticCurveTo(room[0] + W * 0.4, room[1] + H * 0.45, room[0] + W, room[1] + H * 0.65);
  g.lineTo(room[0] + W, room[1] + H);
  g.lineTo(room[0], room[1] + H);
  g.fill();
  g.fillStyle = sky;
  g.fillRect(room[0], room[1], W, H);
  tiles.set(key, (url = c.toDataURL()));
  return url;
}

/**
 * Where each of the nine pieces of the user's own frame (`fw` × `fh`) goes on a `W` × `H` picture: [from x, y, width,
 * height, to x, y, width, height]. The corners keep their shape, the sides stretch, so a wide frame fits a tall picture.
 */
export function framePieces(fw: number, fh: number, W: number, H: number): [number, number, number, number, number, number, number, number][] {
  // A third of the shorter side in both: a frame of the picture's own shape is only scaled.
  const [from, to] = [Math.min(fw, fh) / 3, Math.min(W, H) / 3];
  const cuts = (side: number, corner: number) => [0, corner, side - corner, side];
  const [sx, sy, dx, dy] = [cuts(fw, from), cuts(fh, from), cuts(W, to), cuts(H, to)];
  return [0, 1, 2].flatMap((j) => [0, 1, 2].map((i): [number, number, number, number, number, number, number, number] => [sx[i], sy[j], sx[i + 1] - sx[i], sy[j + 1] - sy[j], dx[i], dy[j], dx[i + 1] - dx[i], dy[j + 1] - dy[j]]));
}

/** The user's own frame over a `W` × `H` picture (`framePieces`). */
export function ownFrameCanvas(frame: HTMLImageElement, W: number, H: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  [c.width, c.height] = [W, H];
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  for (const [sx, sy, sw, sh, x, y, w, h] of framePieces(frame.naturalWidth, frame.naturalHeight, W, H)) {
    // On whole pixels, or a hairline shows between two pieces.
    const [l, t] = [Math.round(x), Math.round(y)];
    g.drawImage(frame, sx, sy, sw, sh, l, t, Math.round(x + w) - l, Math.round(y + h) - t);
  }
  return c;
}
