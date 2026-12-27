import { randomFrom } from "./brushTextures";

/**
 * Stickers (both editors), drawn by code in Craftora's own flat style: badges and labels (their words are a text layer
 * put on them in the Image editor, and typed first and drawn on them in the video editor), doodles and arrows (in a colour
 * the user picks), and faces.
 */
export type StickerGroup = "Badges and labels" | "Doodles and arrows" | "Faces";
export const STICKER_GROUPS: readonly StickerGroup[] = ["Badges and labels", "Doodles and arrows", "Faces"];

export interface Sticker {
  id: string;
  label: string;
  group: StickerGroup;
  /** Height / width. */
  aspect: number;
  /** Badges: the words put on them, their colour, and how tall the letters are against the badge's height. */
  text?: { words: string; colour: string; size: number; y?: number };
  /** Doodles: drawn in the colour given (the front colour), not their own. */
  inked?: boolean;
}

export const STICKERS: readonly Sticker[] = [
  { id: "sale", label: "Sale", group: "Badges and labels", aspect: 1, text: { words: "SALE", colour: "#ffffff", size: 0.2 } },
  { id: "new", label: "New", group: "Badges and labels", aspect: 1, text: { words: "NEW", colour: "#ffffff", size: 0.2 } },
  { id: "free", label: "Free tag", group: "Badges and labels", aspect: 0.5, text: { words: "FREE", colour: "#3b2a00", size: 0.36 } },
  { id: "bestseller", label: "Best seller", group: "Badges and labels", aspect: 1.25, text: { words: "BEST\nSELLER", colour: "#4a2a00", size: 0.09, y: 0.4 } },
  { id: "price", label: "Price tag", group: "Badges and labels", aspect: 1.3, text: { words: "$9.99", colour: "#1d1d1d", size: 0.14, y: 0.58 } },
  { id: "ribbon", label: "Ribbon", group: "Badges and labels", aspect: 0.3, text: { words: "SPECIAL OFFER", colour: "#ffffff", size: 0.3, y: 0.46 } },
  { id: "label", label: "Label", group: "Badges and labels", aspect: 0.4, text: { words: "LIMITED", colour: "#ffffff", size: 0.36 } },
  { id: "seal", label: "Seal", group: "Badges and labels", aspect: 1, text: { words: "TOP", colour: "#ffffff", size: 0.2 } },
  { id: "arrow-curve", label: "Curved arrow", group: "Doodles and arrows", aspect: 0.7, inked: true },
  { id: "arrow-straight", label: "Arrow", group: "Doodles and arrows", aspect: 0.45, inked: true },
  { id: "arrow-loop", label: "Loop arrow", group: "Doodles and arrows", aspect: 0.6, inked: true },
  { id: "circle", label: "Circle", group: "Doodles and arrows", aspect: 0.7, inked: true },
  { id: "underline", label: "Underline", group: "Doodles and arrows", aspect: 0.25, inked: true },
  { id: "squiggle", label: "Squiggle", group: "Doodles and arrows", aspect: 0.3, inked: true },
  { id: "star-doodle", label: "Star", group: "Doodles and arrows", aspect: 1, inked: true },
  { id: "heart-doodle", label: "Heart", group: "Doodles and arrows", aspect: 0.9, inked: true },
  { id: "sparkles-doodle", label: "Sparkles", group: "Doodles and arrows", aspect: 1, inked: true },
  { id: "crown", label: "Crown", group: "Doodles and arrows", aspect: 0.75, inked: true },
  { id: "burst", label: "Burst lines", group: "Doodles and arrows", aspect: 1, inked: true },
  { id: "smile", label: "Smile", group: "Faces", aspect: 1 },
  { id: "laugh", label: "Laugh", group: "Faces", aspect: 1 },
  { id: "wink", label: "Wink", group: "Faces", aspect: 1 },
  { id: "love", label: "Love", group: "Faces", aspect: 1 },
  { id: "cool", label: "Cool", group: "Faces", aspect: 1 },
  { id: "wow", label: "Wow", group: "Faces", aspect: 1 },
  { id: "sad", label: "Sad", group: "Faces", aspect: 1 },
  { id: "angry", label: "Angry", group: "Faces", aspect: 1 },
];

const FACE = "#ffc83d";
const FEATURE = "#4a2c0f";

/** Sticker `s` drawn `width` px wide (its height by its aspect), doodles in `ink`. */
export function stickerCanvas(s: Sticker, width: number, ink = "#1f1f1f"): HTMLCanvasElement {
  const [w, h] = [Math.round(width), Math.round(width * s.aspect)];
  const c = document.createElement("canvas");
  [c.width, c.height] = [w, h];
  const g = c.getContext("2d")!;
  g.lineCap = "round";
  g.lineJoin = "round";
  const u = Math.min(w, h) / 100;
  const rand = randomFrom(STICKERS.indexOf(s) + 3);
  // A hand-drawn line: through the points with a little wobble.
  const wobbly = (pts: [number, number][], width: number, closed = false) => {
    g.lineWidth = width;
    g.beginPath();
    const jitter = () => (rand() - 0.5) * width * 0.35;
    pts.forEach(([x, y], i) => (i ? g.lineTo(x + jitter(), y + jitter()) : g.moveTo(x, y)));
    if (closed) g.closePath();
    g.stroke();
  };
  const circle = (x: number, y: number, r: number) => {
    g.beginPath();
    g.arc(x, y, r, 0, 2 * Math.PI);
    g.fill();
  };
  const star = (cx: number, cy: number, points: number, outer: number, inner: number, turn = -Math.PI / 2) => {
    g.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const [a, r] = [turn + (i * Math.PI) / points, i % 2 ? inner : outer];
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
  };
  const [mx, my] = [w / 2, h / 2];
  switch (s.id) {
    case "sale": {
      g.fillStyle = "#e5383b";
      star(mx, my, 20, w * 0.49, w * 0.42);
      g.fill();
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = w * 0.012;
      g.setLineDash([w * 0.025, w * 0.02]);
      g.beginPath();
      g.arc(mx, my, w * 0.34, 0, 2 * Math.PI);
      g.stroke();
      g.setLineDash([]);
      break;
    }
    case "new": {
      g.fillStyle = "#0f9d8a";
      circle(mx, my, w * 0.48);
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = w * 0.014;
      g.beginPath();
      g.arc(mx, my, w * 0.41, 0, 2 * Math.PI);
      g.stroke();
      break;
    }
    case "free": {
      // A tag pointed at the left, with its hole.
      g.fillStyle = "#ffc93c";
      g.beginPath();
      g.moveTo(w * 0.02, my);
      g.lineTo(w * 0.2, h * 0.04);
      g.lineTo(w * 0.96, h * 0.04);
      g.quadraticCurveTo(w * 0.99, h * 0.04, w * 0.99, h * 0.12);
      g.lineTo(w * 0.99, h * 0.88);
      g.quadraticCurveTo(w * 0.99, h * 0.96, w * 0.96, h * 0.96);
      g.lineTo(w * 0.2, h * 0.96);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = "destination-out";
      circle(w * 0.15, my, h * 0.09);
      g.globalCompositeOperation = "source-over";
      break;
    }
    case "bestseller": {
      // A rosette: two ribbon tails under a scalloped gold disc.
      g.fillStyle = "#c2410c";
      for (const side of [-1, 1]) {
        g.beginPath();
        g.moveTo(mx + side * w * 0.08, h * 0.55);
        g.lineTo(mx + side * w * 0.32, h * 0.97);
        g.lineTo(mx + side * w * 0.2, h * 0.9);
        g.lineTo(mx + side * w * 0.12, h * 0.99);
        g.lineTo(mx - side * w * 0.06, h * 0.6);
        g.closePath();
        g.fill();
      }
      g.fillStyle = "#f4b400";
      star(mx, h * 0.4, 16, w * 0.44, w * 0.39);
      g.fill();
      g.fillStyle = "#ffd65a";
      circle(mx, h * 0.4, w * 0.33);
      break;
    }
    case "price": {
      // A hanging tag on its string.
      g.strokeStyle = "#6b6b6b";
      g.lineWidth = w * 0.015;
      g.beginPath();
      g.moveTo(mx, h * 0.02);
      g.quadraticCurveTo(mx + w * 0.12, h * 0.12, mx, h * 0.24);
      g.stroke();
      g.fillStyle = "#ffffff";
      g.strokeStyle = "#1d1d1d";
      g.lineWidth = w * 0.025;
      g.beginPath();
      g.moveTo(mx, h * 0.2);
      g.lineTo(w * 0.86, h * 0.36);
      g.lineTo(w * 0.86, h * 0.96);
      g.lineTo(w * 0.14, h * 0.96);
      g.lineTo(w * 0.14, h * 0.36);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = "#1d1d1d";
      circle(mx, h * 0.3, w * 0.035);
      break;
    }
    case "ribbon": {
      // A banner with folded ends behind it.
      g.fillStyle = "#9d1c24";
      for (const side of [-1, 1]) {
        const x0 = side < 0 ? 0 : w;
        g.beginPath();
        g.moveTo(x0, h * 0.3);
        g.lineTo(x0 + side * -w * 0.16, h * 0.3);
        g.lineTo(x0 + side * -w * 0.16, h * 0.95);
        g.lineTo(x0, h * 0.95);
        g.lineTo(x0 + side * -w * 0.05, h * 0.62);
        g.closePath();
        g.fill();
      }
      g.fillStyle = "#e5383b";
      g.fillRect(w * 0.1, h * 0.12, w * 0.8, h * 0.66);
      break;
    }
    case "label": {
      g.fillStyle = "#1d1d1d";
      const r = h * 0.18;
      g.beginPath();
      g.roundRect(w * 0.02, h * 0.06, w * 0.96, h * 0.88, r);
      g.fill();
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = h * 0.03;
      g.beginPath();
      g.roundRect(w * 0.05, h * 0.14, w * 0.9, h * 0.72, r * 0.7);
      g.stroke();
      break;
    }
    case "seal": {
      // A scalloped edge round a blue disc.
      g.fillStyle = "#2f6fdb";
      g.beginPath();
      for (let i = 0; i <= 360; i += 2) {
        const a = (i * Math.PI) / 180;
        const r = w * (0.45 + 0.03 * Math.cos(a * 18));
        g.lineTo(mx + Math.cos(a) * r, my + Math.sin(a) * r);
      }
      g.fill();
      g.strokeStyle = "rgba(255,255,255,0.85)";
      g.lineWidth = w * 0.012;
      g.beginPath();
      g.arc(mx, my, w * 0.36, 0, 2 * Math.PI);
      g.stroke();
      g.fillStyle = "#ffffff";
      for (const side of [-1, 1]) {
        star(mx + side * w * 0.2, my + w * 0.18, 5, w * 0.035, w * 0.015);
        g.fill();
      }
      star(mx, my + w * 0.22, 5, w * 0.045, w * 0.019);
      g.fill();
      break;
    }
    // Doodles: round-ended hand lines in the ink.
    case "arrow-curve": {
      g.strokeStyle = ink;
      const lw = u * 6;
      const pts: [number, number][] = [];
      for (let t = 0; t <= 1.001; t += 0.05) pts.push([w * (0.08 + 0.78 * t), h * (0.85 - 0.7 * Math.sin(t * Math.PI * 0.85))]);
      wobbly(pts, lw);
      const [ex, ey] = pts[pts.length - 1];
      wobbly([[ex - w * 0.16, ey - h * 0.04], [ex, ey], [ex - w * 0.06, ey + h * 0.2]], lw);
      break;
    }
    case "arrow-straight": {
      g.strokeStyle = ink;
      const lw = u * 8;
      wobbly([[w * 0.05, h * 0.55], [w * 0.5, h * 0.5], [w * 0.93, h * 0.47]], lw);
      wobbly([[w * 0.74, h * 0.12], [w * 0.94, h * 0.47], [w * 0.72, h * 0.86]], lw);
      break;
    }
    case "arrow-loop": {
      g.strokeStyle = ink;
      const lw = u * 6;
      // Along a line, once round a loop in the middle.
      const pts: [number, number][] = [];
      const R = h * 0.28;
      for (let t = 0; t <= 1.001; t += 0.02) {
        const a = t < 0.35 || t > 0.65 ? 0 : ((t - 0.35) / 0.3) * 2 * Math.PI;
        pts.push([w * (0.06 + 0.82 * t) - Math.sin(a) * R, h * 0.72 - (1 - Math.cos(a)) * R]);
      }
      wobbly(pts, lw);
      const [ex, ey] = pts[pts.length - 1];
      wobbly([[ex - w * 0.12, ey - h * 0.16], [ex, ey], [ex - w * 0.15, ey + h * 0.06]], lw);
      break;
    }
    case "circle": {
      g.strokeStyle = ink;
      const pts: [number, number][] = [];
      // A bit more than once round, as a quick hand circle.
      for (let t = 0; t <= 1.12; t += 0.02) {
        const a = t * Math.PI * 2 - 0.4;
        pts.push([mx + Math.cos(a) * w * (0.44 + 0.03 * t), my + Math.sin(a) * h * (0.4 - 0.04 * t)]);
      }
      wobbly(pts, u * 5);
      break;
    }
    case "underline": {
      g.strokeStyle = ink;
      wobbly([[w * 0.03, h * 0.55], [w * 0.35, h * 0.48], [w * 0.7, h * 0.46], [w * 0.97, h * 0.4]], u * 14);
      break;
    }
    case "squiggle": {
      g.strokeStyle = ink;
      const pts: [number, number][] = [];
      for (let t = 0; t <= 1.001; t += 0.01) pts.push([w * (0.04 + 0.92 * t), my + Math.sin(t * Math.PI * 6) * h * 0.3]);
      g.lineWidth = u * 12;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
      break;
    }
    case "star-doodle": {
      g.strokeStyle = ink;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const [a, r] = [-Math.PI / 2 + (i * Math.PI) / 5, i % 2 ? w * 0.2 : w * 0.46];
        pts.push([mx + Math.cos(a) * r, my + w * 0.04 + Math.sin(a) * r]);
      }
      wobbly(pts, u * 5, true);
      break;
    }
    case "heart-doodle": {
      g.strokeStyle = ink;
      const pts: [number, number][] = [];
      for (let t = 0; t <= Math.PI * 2 + 0.01; t += 0.08) {
        const [x, y] = [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
        pts.push([mx + (x / 38) * w, my + (y / 38) * w - h * 0.02]);
      }
      wobbly(pts, u * 5, true);
      break;
    }
    case "sparkles-doodle": {
      g.fillStyle = ink;
      const twinkle = (x: number, y: number, r: number) => {
        g.beginPath();
        g.moveTo(x, y - r);
        g.quadraticCurveTo(x, y, x + r, y);
        g.quadraticCurveTo(x, y, x, y + r);
        g.quadraticCurveTo(x, y, x - r, y);
        g.quadraticCurveTo(x, y, x, y - r);
        g.fill();
      };
      twinkle(w * 0.42, h * 0.55, w * 0.34);
      twinkle(w * 0.8, h * 0.2, w * 0.15);
      twinkle(w * 0.8, h * 0.82, w * 0.1);
      break;
    }
    case "crown": {
      g.strokeStyle = ink;
      const lw = u * 6;
      wobbly([[w * 0.12, h * 0.85], [w * 0.06, h * 0.25], [w * 0.32, h * 0.55], [w * 0.5, h * 0.12], [w * 0.68, h * 0.55], [w * 0.94, h * 0.25], [w * 0.88, h * 0.85]], lw, true);
      g.fillStyle = ink;
      for (const [x, y] of [[0.06, 0.2], [0.5, 0.07], [0.94, 0.2]]) circle(w * x, h * y, lw * 0.9);
      break;
    }
    case "burst": {
      // Lines out from the middle, as round a surprise.
      g.strokeStyle = ink;
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 + 0.12;
        const [r0, r1] = [w * 0.22, w * (i % 2 ? 0.38 : 0.47)];
        wobbly([[mx + Math.cos(a) * r0, my + Math.sin(a) * r0], [mx + Math.cos(a) * r1, my + Math.sin(a) * r1]], u * 5);
      }
      break;
    }
    default: {
      // Faces: a round face in Craftora's flat style, then its features.
      const r = w * 0.46;
      g.fillStyle = s.id === "angry" ? "#f2683c" : FACE;
      circle(mx, my, r);
      g.fillStyle = "rgba(0,0,0,0.08)";
      g.beginPath();
      g.arc(mx, my, r, 0.15 * Math.PI, 0.85 * Math.PI);
      g.arc(mx, my + r * 0.12, r * 0.92, 0.85 * Math.PI, 0.15 * Math.PI, true);
      g.fill();
      g.fillStyle = FEATURE;
      g.strokeStyle = FEATURE;
      g.lineWidth = r * 0.09;
      const [ex, ey, er] = [r * 0.34, my - r * 0.18, r * 0.11];
      const eyes = () => {
        circle(mx - ex, ey, er);
        circle(mx + ex, ey, er);
      };
      const arc = (y: number, rr: number, from: number, to: number) => {
        g.beginPath();
        g.arc(mx, y, rr, from, to);
        g.stroke();
      };
      switch (s.id) {
        case "smile":
          eyes();
          arc(my, r * 0.5, 0.2 * Math.PI, 0.8 * Math.PI);
          break;
        case "laugh":
          // Eyes shut tight with laughing: little upturned arcs.
          g.lineWidth = r * 0.08;
          for (const side of [-1, 1]) {
            g.beginPath();
            g.arc(mx + side * ex, ey + er * 0.6, er * 1.2, Math.PI * 1.15, Math.PI * 1.85);
            g.stroke();
          }
          g.beginPath();
          g.moveTo(mx - r * 0.5, my + r * 0.08);
          g.lineTo(mx + r * 0.5, my + r * 0.08);
          g.arc(mx, my + r * 0.08, r * 0.5, 0, Math.PI);
          g.closePath();
          g.fill();
          g.fillStyle = "#e9546b";
          g.beginPath();
          g.ellipse(mx, my + r * 0.43, r * 0.24, r * 0.12, 0, Math.PI, 2 * Math.PI);
          g.fill();
          break;
        case "wink":
          circle(mx - ex, ey, er);
          g.beginPath();
          g.moveTo(mx + ex - er * 1.3, ey);
          g.lineTo(mx + ex + er * 1.3, ey);
          g.stroke();
          arc(my, r * 0.5, 0.2 * Math.PI, 0.8 * Math.PI);
          break;
        case "love": {
          g.fillStyle = "#e5383b";
          for (const side of [-1, 1]) {
            const [hx, hy, k] = [mx + side * ex, ey, er * 1.9];
            g.beginPath();
            g.moveTo(hx, hy + k * 0.8);
            g.bezierCurveTo(hx - k * 1.4, hy - k * 0.1, hx - k * 0.6, hy - k * 1.1, hx, hy - k * 0.35);
            g.bezierCurveTo(hx + k * 0.6, hy - k * 1.1, hx + k * 1.4, hy - k * 0.1, hx, hy + k * 0.8);
            g.fill();
          }
          arc(my, r * 0.5, 0.2 * Math.PI, 0.8 * Math.PI);
          break;
        }
        case "cool":
          g.fillStyle = "#1d1d1d";
          g.beginPath();
          g.roundRect(mx - r * 0.72, ey - er * 1.6, r * 0.62, er * 2.8, er);
          g.roundRect(mx + r * 0.1, ey - er * 1.6, r * 0.62, er * 2.8, er);
          g.fill();
          g.fillRect(mx - r * 0.12, ey - er * 1.1, r * 0.24, er * 0.6);
          g.strokeStyle = FEATURE;
          arc(my + r * 0.05, r * 0.42, 0.25 * Math.PI, 0.75 * Math.PI);
          break;
        case "wow":
          eyes();
          g.beginPath();
          g.ellipse(mx, my + r * 0.4, r * 0.15, r * 0.2, 0, 0, 2 * Math.PI);
          g.fill();
          break;
        case "sad":
          eyes();
          arc(my + r * 0.62, r * 0.38, 1.22 * Math.PI, 1.78 * Math.PI);
          g.fillStyle = "#5fb3f0";
          g.beginPath();
          g.moveTo(mx + ex + er * 0.2, ey + er * 1.4);
          g.quadraticCurveTo(mx + ex + er * 1.6, ey + er * 3.6, mx + ex + er * 0.2, ey + er * 3.8);
          g.quadraticCurveTo(mx + ex - er * 1.2, ey + er * 3.6, mx + ex + er * 0.2, ey + er * 1.4);
          g.fill();
          break;
        case "angry":
          eyes();
          for (const side of [-1, 1]) {
            g.beginPath();
            g.moveTo(mx + side * ex * 1.5, ey - er * 2.4);
            g.lineTo(mx + side * ex * 0.4, ey - er * 1.3);
            g.stroke();
          }
          arc(my + r * 0.62, r * 0.38, 1.22 * Math.PI, 1.78 * Math.PI);
          break;
      }
    }
  }
  return c;
}

/** Sticker `s` with its words on it (a badge's), `words` in place of its own when there are any. */
export function wholeSticker(s: Sticker, width: number, ink: string, words = ""): HTMLCanvasElement {
  const c = stickerCanvas(s, width, ink);
  if (s.text) {
    const g = c.getContext("2d")!;
    const lines = (words.trim() || s.text.words).split("\n");
    const px = c.height * s.text.size;
    g.fillStyle = s.text.colour;
    g.font = `${Math.round(px)}px Impact, "Arial Black", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    lines.forEach((line, i) => g.fillText(line, c.width / 2, c.height * (s.text!.y ?? 0.5) + (i - (lines.length - 1) / 2) * px * 1.1, c.width * 0.8));
  }
  return c;
}

/** A sticker's look for its tile (doodles in `ink`), as a data URL; kept, but for a badge with the user's own `words`. */
const tiles = new Map<string, string>();
export function stickerTile(s: Sticker, size: number, ink: string, words = "") {
  const draw = () => wholeSticker(s, size * Math.min(1, 1 / s.aspect), ink, words).toDataURL();
  if (s.text && words.trim()) return draw();
  const key = `${s.id} ${size} ${s.inked ? ink : ""}`;
  let url = tiles.get(key);
  if (!url) tiles.set(key, (url = draw()));
  return url;
}

/**
 * A cut-out photo as a sticker (Stickers > Mine): trimmed to what's left of it, at most 1600 px a side, with a white
 * edge round it as a die-cut sticker has (its shape drawn round a ring of offsets, made white, the photo on top).
 */
export async function stickerEdge(img: HTMLImageElement): Promise<Blob> {
  const [W, H] = [img.naturalWidth, img.naturalHeight];
  // What's there, found on a small copy.
  const k = Math.min(1, 512 / Math.max(W, H));
  const probe = new OffscreenCanvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
  const p = probe.getContext("2d", { willReadFrequently: true })!;
  p.drawImage(img, 0, 0, probe.width, probe.height);
  const alpha = p.getImageData(0, 0, probe.width, probe.height).data;
  let [x0, y0, x1, y1] = [probe.width, probe.height, -1, -1];
  for (let y = 0; y < probe.height; y++) {
    for (let x = 0; x < probe.width; x++) {
      if (alpha[(y * probe.width + x) * 4 + 3] < 16) continue;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  if (x1 < 0) throw new Error("nothing was left after cutting it out");
  const [sx, sy] = [Math.max(0, Math.floor((x0 - 1) / k)), Math.max(0, Math.floor((y0 - 1) / k))];
  const [sw, sh] = [Math.min(W - sx, Math.ceil((x1 + 2) / k) - sx), Math.min(H - sy, Math.ceil((y1 + 2) / k) - sy)];
  const scale = Math.min(1, 1600 / Math.max(sw, sh));
  const [w, h] = [Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale))];
  const edge = Math.max(4, Math.round(Math.max(w, h) * 0.025));
  const pad = edge + 2;
  const out = new OffscreenCanvas(w + 2 * pad, h + 2 * pad);
  const g = out.getContext("2d")!;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    g.drawImage(img, sx, sy, sw, sh, pad + Math.cos(a) * edge, pad + Math.sin(a) * edge, w, h);
  }
  g.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, out.width, out.height);
  g.globalCompositeOperation = "source-over";
  g.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  return out.convertToBlob({ type: "image/png" });
}
