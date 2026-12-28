import { LIT_COLOUR, textFontFace, textLines, wrapWords, type CaptionLit, type Clip } from "../project/model";
import { LIT_GROWN, LIT_POP, type LitWord, type Points } from "../project/textMotion";
import type { RenderClip } from "../types";

type TextLook = Pick<RenderClip, "text" | "size" | "x" | "y" | "color" | "font" | "edge" | "edgeColor" | "edgeSize" | "opacity" | "edgeBlur" | "glow" | "glowColor" | "spacing" | "bend" | "wrap" | "align" | "leading"> & { rotate?: number; pastX?: number; pastY?: number; word?: CaptionLit & Pick<LitWord, "start" | "end"> };

/** A colour that shows on `background` (#rrggbb): near-black on a light one, white on a dark one. */
export const inkOn = (background: string) => {
  // See-through: the checks are light.
  if (!background) return "#111111";
  const n = parseInt(background.slice(1, 7), 16);
  const luma = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 150 ? "#111111" : "#ffffff";
};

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
 * positive and hanging down when negative), as pieces drawn one by one: letters (grapheme clusters, which keep the letters
 * of Khmer, Hindi and the like whole) or words in scripts whose letters join. Each piece goes where the straight line has it,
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

/** A lit word's box, in letter heights: `rise`, `up` and `down` are how far its line's baseline is under the line's
 * middle, and how far the box goes over and under that baseline; as tall for every word of `text`. */
export function litBox(c: Pick<TextLook, "text" | "size" | "font">) {
  const { size, lineHeight, baseline } = textLayout({ ...c, x: 0.5, y: 0.5 }, 1920, 1080);
  const [up, down] = [...c.text.split("\n"), "Ag"].map((line) => measuring!.measureText(line)).reduce((most, m) => [Math.max(most[0], m.actualBoundingBoxAscent), Math.max(most[1], m.actualBoundingBoxDescent)], [0, 0]);
  return { rise: (baseline - lineHeight / 2) / size, up: up / size + 0.08, down: down / size + 0.08 };
}

/** How wide a lit word's box is: the word at its size once grown, and a little more on each side. All in the same unit. */
export const litBoxWidth = (word: number, size: number, pop?: boolean) => word * (pop ? LIT_GROWN : 1) + 0.16 * size;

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

/** A line cut round its lit word (`word`: its first letter in the line and the one after it), as pieces of one colour:
 * their words, how wide they are and where their middle is, from the line's left. */
function litPieces(line: string, word: [number, number] | undefined, measure: (run: string) => number) {
  const rtl = RIGHT_TO_LEFT.test(line);
  const [a, b] = word ?? [line.length, line.length];
  return [line.slice(0, a), line.slice(a, b), line.slice(b)].flatMap((part, i) => {
    const text = part.trim();
    if (!text) return [];
    const from = [0, a, b][i] + part.indexOf(text);
    const width = measure(text);
    return [{ text, lit: i === 1, width, x: width / 2 + (rtl ? measure(line) - measure(line.slice(0, from + text.length)) : measure(line.slice(0, from))) }];
  });
}

/** A caption for the export with the word being said lit up (project.rs `Lit`). Lengths in letter heights, places from the
 * text's middle. */
export interface LitRuns {
  width: number;
  height: number;
  /** A line's baseline under its middle: a word grows about that middle, as the preview's does. */
  rise: number;
  color: string;
  /** On a box in that `color`: its letters' colour, and how far the box goes over and under the baseline (`litBox`). */
  box?: { ink: string; up: number; down: number };
  pop: Points;
  /** Each drawn in one colour, its middle at `x` and its baseline at `y`, `from` until `until` seconds after the clip's
   * start. `wide`: a lit word's box. */
  runs: { text: string; x: number; y: number; from: number; until: number; lit: boolean; wide: number }[];
}

/** The fonts the export takes for letters the picked one lacks (project.rs `font_path`), to measure with the same.
 * shortcut: a PC font is taken to have the Khmer, Chinese, Japanese or Korean letters it's picked for; when it hasn't, words
 * beside them measure a little off, so ask the PC (project.rs `lacking`) if a lit word shows out of place. */
export const exportFont = ({ text, font }: Pick<TextLook, "text" | "font">): TextLook["font"] => {
  if (!font?.startsWith("pc:")) {
    if (/[\u1780-\u17FF]/.test(text)) return "pc:700:Khmer UI";
    if (/[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7FF]/.test(text)) return "pc:700:Malgun Gothic";
    if (/[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/.test(text)) return "pc:700:Yu Gothic";
    if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF\u{20000}-\u{3FFFF}]/u.test(text)) return "pc:700:Microsoft YaHei";
  }
  return /[\u2190-\u2BFF]/.test(text) ? "arial" : font;
};

/** Letters no one Windows font has together: the export draws a text in one font (project.rs `font_path`), without emoji. */
const ALONE = [/[\u1780-\u17FF]/, /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7FF]/, /[\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]/, /[\u2190-\u2BFF]/];
/** A line with Latin words before Khmer ones: FFmpeg shapes it all as Latin, and the Khmer letters come apart. */
const LATIN_THEN_KHMER = /^[^\n\u1780-\u17FF]*\p{Script=Latin}[^\n]*[\u1780-\u17FF]/mu;
/** Whether only the page can draw all of `text`, in as many fonts as it takes (engine.ts `drawnByPage`): the picked one for
 * its Latin words too, when it has none of the other letters.
 * One of the user's own (weight 400) may have only some of them, and the page draws the rest in a font as thin as it.
 * shortcut: any other PC font isn't asked which it has, so Latin words beside letters it lacks are drawn in those letters' font. */
export const needsPage = (text: string, font?: string) => {
  const alone = ALONE.filter((letters) => letters.test(text)).length;
  return /\p{Emoji_Presentation}|\uFE0F/u.test(text) || alone > 1 || LATIN_THEN_KHMER.test(text) || Boolean(alone && font && (font.startsWith("pc:400:") || (!font.startsWith("pc:") && /[\p{Script=Latin}\d]/u.test(text))));
};

/** Whether a text is see-through for a while: it fades in or out, or its animation does. */
export const fades = (c: Pick<RenderClip, "fadeIn" | "fadeOut" | "motion">) => c.fadeIn > 0 || c.fadeOut > 0 || Boolean(c.motion?.alpha);

/** `lit` (textMotion.ts) as the pieces the export draws over a clip of `length` seconds: a line's own words change only
 * while one of them is lit, so it's whole the rest of the time. FFmpeg draws a text in one colour. */
export function litRuns(c: TextLook, lit: CaptionLit & { words: LitWord[] }, length: number, W: number, H: number): LitRuns {
  const drawn = { ...c, font: exportFont(c), x: 0.5, y: 0.5 };
  const { rise, up, down } = litBox(drawn);
  const ctx = (measuring ??= document.createElement("canvas").getContext("2d")!);
  const { size, lines, widths, width, height, lineHeight, baseline } = textLayout(drawn, W, H, ctx);
  const measure = (run: string) => ctx.measureText(run).width;
  const color = lit.color ?? LIT_COLOUR;
  const runs: LitRuns["runs"] = [];
  let first = 0;
  lines.forEach((line, i) => {
    const y = (i * lineHeight + baseline - height / 2) / size;
    const put = (from: number, until: number, word?: [number, number]) => {
      if (until <= from) return;
      for (const p of litPieces(line, word, measure)) runs.push({ text: p.text, x: (p.x - widths[i] / 2) / size, y, from, until, lit: p.lit, wide: litBoxWidth(p.width, size, lit.pop) / size });
    };
    let at = 0;
    for (const w of lit.words) {
      if (w.start < first || w.end > first + line.length) continue;
      put(at, w.from);
      put(w.from, w.until, [w.start - first, w.end - first]);
      at = w.until;
    }
    put(at, length);
    first += line.length + 1;
  });
  return { width: width / size, height: height / size, rise, color, box: lit.box ? { ink: inkOn(color), up, down } : undefined, pop: lit.pop ? LIT_POP : [], runs };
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
  // A turned or keyframed caption's lit word (`litRuns` has the others'), at its size once grown; one on a box goes over
  // the finished text, plain.
  let boxed: ((g: CanvasRenderingContext2D) => void) | undefined;
  const { word } = c;
  if (word) {
    const color = word.color ?? LIT_COLOUR;
    const { up, down } = litBox(c);
    let first = 0;
    lines.forEach((line, i) => {
      const inLine = word.start >= first && word.end <= first + line.length;
      const [lx, middle, rise] = [left + (width - widths[i]) / 2, top + (i + 0.5) * lineHeight, baseline - lineHeight / 2];
      for (const p of litPieces(line, inLine ? [word.start - first, word.end - first] : undefined, (run) => ctx.measureText(run).width)) {
        const draw = (g: CanvasRenderingContext2D, paint: () => void) => {
          g.save();
          g.translate(lx + p.x, middle);
          if (p.lit && word.box) {
            const wide = litBoxWidth(p.width, size, word.pop);
            g.fillStyle = color;
            g.fillRect(-wide / 2, rise - up * size, wide, (up + down) * size);
          }
          if (p.lit && word.pop) g.scale(LIT_GROWN, LIT_GROWN);
          paint();
          g.restore();
        };
        if (p.lit && word.box) {
          boxed = (g) =>
            draw(g, () => {
              g.fillStyle = inkOn(color);
              g.fillText(p.text, -p.width / 2, rise);
            });
        } else
          draw(ctx, () => {
            if (c.edge === "outline") ctx.strokeText(p.text, -p.width / 2, rise);
            ctx.fillStyle = p.lit ? color : c.color;
            ctx.fillText(p.text, -p.width / 2, rise);
          });
      }
      first += line.length + 1;
    });
  } else if (!pieces) {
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
  const finished = (canvas: HTMLCanvasElement) => {
    const g = canvas.getContext("2d")!;
    if (boxed) {
      g.save();
      textLayout(c, W, H, g);
      // The letters' own sheet is placed already.
      g.resetTransform();
      place(g);
      boxed(g);
      g.restore();
    }
    return { canvas, x, y };
  };
  if (c.edge !== "box") return finished(ink);
  // Its background plus a 0.2em spread box-shadow: one rectangle, 0.2em bigger all round, under the letters' glow.
  const [out, octx] = sheet();
  octx.save();
  place(octx);
  octx.fillStyle = c.edgeColor ?? "rgb(0 0 0 / 0.6)";
  octx.fillRect(left - 0.2 * size, top - 0.2 * size, width + 0.4 * size, height + 0.4 * size);
  octx.restore();
  octx.drawImage(ink, 0, 0);
  return finished(out);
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
