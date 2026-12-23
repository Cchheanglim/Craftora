import { textFontFace, textLines, wrapWords, type Clip } from "../project/model";
import type { RenderClip } from "../types";

type TextLook = Pick<RenderClip, "text" | "size" | "x" | "y" | "color" | "font" | "edge" | "edgeColor" | "edgeSize" | "opacity" | "edgeBlur" | "glow" | "glowColor" | "spacing" | "bend" | "wrap" | "align" | "leading"> & { rotate?: number; pastX?: number; pastY?: number };

/** A shadow in shares of the letter height, as CSS `drop-shadow` takes it. */
export interface TextShadow {
  x: number;
  y: number;
  blur: number;
  color: string;
}

/**
 * A text's shadows, each cast by the letters with the ones before it (a CSS `drop-shadow` chain): the Shadow edge
 * (Preview.css draws the plain one) and the Image editor's glow.
 */
export function textShadows(c: Pick<TextLook, "edge" | "edgeColor" | "edgeSize" | "edgeBlur" | "glow" | "glowColor">): TextShadow[] {
  const k = c.edgeSize ?? 1;
  const shadows: TextShadow[] = [];
  if (!c.edge) shadows.push({ x: 0.06 * k, y: 0.06 * k, blur: c.edgeBlur ?? 0, color: c.edgeColor ?? "rgb(0 0 0 / 0.6)" });
  if (c.glow) shadows.push({ x: 0, y: 0, blur: c.glow, color: c.glowColor ?? "#ffffff" });
  return shadows;
}

/**
 * `textShadows` as a CSS filter on the letters, for a text whose shadow Preview.css can't draw (softness or glow, or
 * `always`: a bent text, whose turned pieces would each turn their own `text-shadow`), else nothing. Not `text-shadow`:
 * Chromium casts the fill's shadow over the outline, which tinted it.
 */
export const textShadowFilter = (c: Parameters<typeof textShadows>[0], always = false) =>
  always || c.edgeBlur || c.glow ? textShadows(c).map((s) => `drop-shadow(${s.x}em ${s.y}em ${s.blur}em ${s.color})`).join(" ") : undefined;

/** A piece of a bent text, drawn as one run: the middle of its baseline at `x`, `y` (px from the text's box), turned by
 * `angle` radians. */
export interface TextPiece {
  text: string;
  x: number;
  y: number;
  angle: number;
  width: number;
}

/** Scripts whose letters join, or run right to left: bent a word at a time, which keeps their shapes. */
const JOINED = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const RIGHT_TO_LEFT = /^\P{L}*[֐-ࣿיִ-﷿ﹰ-﻿]/u;

/**
 * Lines bent round a circle (`bend` -1 to 1: the widest line makes that share of a full circle, arching up when
 * positive and hanging down when negative), as pieces drawn one by one: letters (grapheme clusters, which keep Khmer,
 * Thai and Hindi letters whole) or words in scripts whose letters join. Each piece goes where the straight line has it,
 * kerning included (the width up to and with it, less its own), on its line's circle; the lines share the circle's
 * middle. `baseline`: from a line box's top. The box holds every piece's line box, turned. Pure, for tests.
 */
export function bentPieces(lines: string[], measure: (run: string) => number, lineHeight: number, baseline: number, bend: number) {
  const widths = lines.map(measure);
  const radius = Math.max(1, ...widths) / (Math.abs(bend) * 2 * Math.PI);
  const up = bend > 0;
  const pieces: TextPiece[] = [];
  const [xs, ys]: number[][] = [[], []];
  lines.forEach((line, i) => {
    // This line's baseline below the lines' middle, and its circle (the middle's own: `radius` away).
    const below = i * lineHeight + baseline - (lines.length * lineHeight) / 2;
    const r = Math.max(lineHeight / 4, up ? radius - below : radius + below);
    const rtl = RIGHT_TO_LEFT.test(line);
    for (const { segment, index } of new Intl.Segmenter(undefined, { granularity: JOINED.test(line) ? "word" : "grapheme" }).segment(line)) {
      const own = measure(segment);
      const end = measure(line.slice(0, index + segment.length));
      const a = ((rtl ? widths[i] - end : end - own) + own / 2 - widths[i] / 2) / r;
      const piece = { text: segment, x: r * Math.sin(a), y: up ? radius - r * Math.cos(a) : r * Math.cos(a) - radius, angle: up ? a : -a, width: own };
      pieces.push(piece);
      for (const [px, py] of [[-own / 2, -baseline], [own / 2, -baseline], [-own / 2, lineHeight - baseline], [own / 2, lineHeight - baseline]]) {
        xs.push(piece.x + px * Math.cos(piece.angle) - py * Math.sin(piece.angle));
        ys.push(piece.y + px * Math.sin(piece.angle) + py * Math.cos(piece.angle));
      }
    }
  });
  if (!pieces.length) return { pieces, width: 0, height: lines.length * lineHeight };
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { pieces: pieces.map((p) => ({ ...p, x: p.x - left, y: p.y - top })), width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** One canvas for measuring text, reused (`textLayout` without its own). */
let measuring: CanvasRenderingContext2D | undefined;

/** Sets `ctx` to draw and measure `c`'s letters at its size on an `H`-tall image (its px size back). */
function letters(ctx: CanvasRenderingContext2D, c: Pick<TextLook, "size" | "font" | "spacing">, H: number) {
  const font = textFontFace(c.font);
  const size = c.size * H;
  ctx.font = `${font?.weight ?? 700} ${size}px ${font?.family ?? '"Segoe UI", system-ui, sans-serif'}`;
  ctx.letterSpacing = `${(c.spacing ?? 0) * size}px`;
  return size;
}

/**
 * A layer's text as its lines on a `W` × `H` image: in its box (`wrap`) wrapped by the letters' real widths, as the
 * preview's box wraps them while typing; otherwise `textLines` as always (so older pictures keep their lines).
 */
export function layerText(c: Pick<Clip, "text" | "size" | "font" | "spacing" | "wrap">, W: number, H: number): string {
  if (!c.wrap) return textLines(c.text ?? "", c.size, { width: W, height: H }, c.font, c.spacing);
  const ctx = (measuring ??= document.createElement("canvas").getContext("2d")!);
  letters(ctx, c, H);
  return wrapWords(c.text ?? "", c.wrap * W, (run) => ctx.measureText(run).width);
}

/**
 * How a text lies on a `W` × `H` image as the preview lays it out (Preview.css `.preview__text`: its font, its lines spaced
 * by `leading` and lined up by `align` in the widest or its box, or bent: `bentPieces`): its lines and their widths, and
 * its box in pixels, placed in shares of the free space as `left: x%` with `translate: -x%` does (before any turn). `ctx`
 * is left set to the text's font.
 */
export function textLayout(c: Pick<TextLook, "text" | "size" | "x" | "y" | "font" | "spacing" | "bend" | "wrap" | "leading" | "pastX" | "pastY">, W: number, H: number, ctx = (measuring ??= document.createElement("canvas").getContext("2d")!)) {
  const size = letters(ctx, c, H);
  const lines = c.text.split("\n");
  const widths = lines.map((line) => ctx.measureText(line).width);
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText(c.text);
  const lineHeight = (c.leading ?? 1.15) * size;
  // Each line box is 1.15em tall with the letters' own height centred in it (CSS half-leading, floored as Chromium does).
  const baseline = Math.floor((lineHeight - ascent - descent) / 2) + ascent;
  const bent = c.bend ? bentPieces(lines, (run) => ctx.measureText(run).width, lineHeight, baseline, Math.max(-1, Math.min(1, c.bend))) : undefined;
  // In a box: the box's width (its lines centred in it), so the layer keeps its place while lines come and go.
  const width = bent?.width ?? (c.wrap ? c.wrap * W : Math.max(0, ...widths));
  const height = bent?.height ?? lines.length * lineHeight;
  return { size, lines, widths, ascent, descent, lineHeight, baseline, pieces: bent?.pieces, left: (W - width) * c.x + (c.pastX ?? 0) * W, top: (H - height) * c.y + (c.pastY ?? 0) * H, width, height };
}

/**
 * An Image editor text drawn as the preview draws it (`textLayout`, then its edge, shadows and angle; at full opacity:
 * the caller fades it as a whole, as CSS opacity does) on a see-through canvas covering only the text and what its edge
 * and shadows reach, placed at `x`, `y` on the `W` × `H` image. A library font must be loaded first.
 */
export function textCanvas(c: TextLook, W: number, H: number): { canvas: HTMLCanvasElement; x: number; y: number } {
  const { size, lines, widths, lineHeight, baseline, pieces, left, top, width, height } = textLayout(c, W, H);
  const angle = ((c.rotate ?? 0) * Math.PI) / 180;
  const shadows = textShadows(c);
  // How far the edge and shadows reach past the letters' box (a drop-shadow's blur: 3 standard deviations), then the
  // turned box's bounds.
  const reach = size * (0.25 + 0.1 * (c.edgeSize ?? 1) + Math.max(0, ...shadows.map((s) => Math.abs(s.x) + Math.abs(s.y) + 3 * s.blur))) + 2;
  const [cx, cy] = [left + width / 2, top + height / 2];
  const halfW = (Math.abs(Math.cos(angle)) * width + Math.abs(Math.sin(angle)) * height) / 2 + reach;
  const halfH = (Math.abs(Math.sin(angle)) * width + Math.abs(Math.cos(angle)) * height) / 2 + reach;
  const x = Math.floor(cx - halfW);
  const y = Math.floor(cy - halfH);
  const [w, h] = [Math.ceil(cx + halfW) - x, Math.ceil(cy + halfH) - y];
  const sheet = () => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return [canvas, canvas.getContext("2d")!] as const;
  };
  // Drawn in image pixels, the sheet's corner at (x, y), turned about the text's middle.
  const place = (g: CanvasRenderingContext2D) => {
    g.translate(cx - x, cy - y);
    g.rotate(angle);
    g.translate(-cx, -cy);
  };

  const [letters, ctx] = sheet();
  textLayout(c, W, H, ctx);
  place(ctx);
  if (c.edge === "outline") {
    // -webkit-text-stroke 0.1em with the fill over it: 0.05em shows outside the letters.
    ctx.lineWidth = 0.1 * size * (c.edgeSize ?? 1);
    ctx.lineJoin = "miter";
    ctx.miterLimit = 4;
    ctx.strokeStyle = c.edgeColor ?? "#000";
  }
  ctx.fillStyle = c.color;
  // Bent: each piece about the middle of its baseline, turned (Preview's pieces are placed the same way).
  for (const p of pieces ?? []) {
    ctx.save();
    ctx.translate(left + p.x, top + p.y);
    ctx.rotate(p.angle);
    if (c.edge === "outline") ctx.strokeText(p.text, -p.width / 2, 0);
    ctx.fillText(p.text, -p.width / 2, 0);
    ctx.restore();
  }
  if (!pieces) {
    lines.forEach((line, i) => {
      // Lined up as its paragraph says (Preview's text-align): at the left, the right, or centred.
      const lx = left + (c.align === "left" ? 0 : c.align === "right" ? width - widths[i] : (width - widths[i]) / 2);
      const ly = top + i * lineHeight + baseline;
      if (c.edge === "outline") ctx.strokeText(line, lx, ly);
      ctx.fillText(line, lx, ly);
    });
  }

  // Each shadow under what's drawn so far, as a drop-shadow chain: the shadow alone (drawn a sheet-width away, its
  // offset moving it back), then the letters over it. A canvas shadow's offset isn't turned with the drawing, so it's
  // turned here, as the text's own is.
  let ink = letters;
  for (const s of shadows) {
    const [next, nctx] = sheet();
    nctx.shadowColor = s.color;
    // drop-shadow takes the blur as its spread (standard deviation); a canvas shadow takes twice that.
    nctx.shadowBlur = 2 * s.blur * size;
    nctx.shadowOffsetX = w + (s.x * Math.cos(angle) - s.y * Math.sin(angle)) * size;
    nctx.shadowOffsetY = (s.x * Math.sin(angle) + s.y * Math.cos(angle)) * size;
    nctx.drawImage(ink, -w, 0);
    nctx.shadowColor = "transparent";
    nctx.drawImage(ink, 0, 0);
    ink = next;
  }
  if (c.edge !== "box") return { canvas: ink, x, y };
  // Its background plus a 0.2em spread box-shadow: one rectangle, 0.2em bigger all round, under the letters' glow.
  const [out, octx] = sheet();
  octx.save();
  place(octx);
  octx.fillStyle = c.edgeColor ?? "rgb(0 0 0 / 0.6)";
  octx.fillRect(left - 0.2 * size, top - 0.2 * size, width + 0.4 * size, height + 0.4 * size);
  octx.restore();
  octx.drawImage(ink, 0, 0);
  return { canvas: out, x, y };
}

/** `textCanvas` on a whole see-through `W` × `H` PNG at the text's opacity (the export of text on its own). */
export function textPng(c: TextLook, W: number, H: number): string | undefined {
  if (typeof document === "undefined") return undefined;
  try {
    const text = textCanvas(c, W, H);
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    // The whole text fades as one, as CSS opacity does (an outline doesn't show through its letters).
    ctx.globalAlpha = Math.min(1, Math.max(0, c.opacity ?? 1));
    ctx.drawImage(text.canvas, text.x, text.y);
    return canvas.toDataURL("image/png");
  } catch {
    return undefined;
  }
}
