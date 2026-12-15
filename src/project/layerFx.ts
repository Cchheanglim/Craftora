/**
 * The Image editor's layer effects (Filter > Light and texture, Effects tab > Light): a stack on each photo layer, drawn
 * over its pixels in order after its Adjust, each one changeable, switched off or taken away later (photo editors' smart
 * filters). Drawn as one SVG filter sized to the layer, so the screen and the saved picture match: noise (grain, paper,
 * canvas) by feTurbulence, light (rays, flare) as pieces lib/lightOverlay.ts draws once (`LightPiece`), placed and
 * sized here and laid on with Screen, so moving a light or changing its size draws nothing new. Radial and zoom blur turn
 * or grow the picture, which an SVG filter can't, and the artistic effects are drawn by the graphics card (lib/artFx.ts):
 * they're drawn on a canvas between the filter's parts (`fxRuns`).
 */

export const LAYER_FX = [
  { kind: "grain", label: "Film grain", group: "light" },
  { kind: "paper", label: "Paper", group: "light" },
  { kind: "canvas", label: "Canvas", group: "light" },
  { kind: "rays", label: "Light rays", group: "light" },
  { kind: "flare", label: "Lens flare", group: "light" },
  { kind: "blur", label: "Gaussian blur", group: "blur" },
  { kind: "motion", label: "Motion blur", group: "blur" },
  { kind: "tiltshift", label: "Tilt-shift", group: "blur" },
  { kind: "lens", label: "Lens blur", group: "blur" },
  { kind: "radial", label: "Radial blur", group: "blur" },
  { kind: "zoom", label: "Zoom blur", group: "blur" },
  { kind: "sketch", label: "Sketch", group: "art" },
  { kind: "charcoal", label: "Charcoal", group: "art" },
  { kind: "pastel", label: "Pastel", group: "art" },
  { kind: "crosshatch", label: "Crosshatch", group: "art" },
  { kind: "inkwash", label: "Ink wash", group: "art" },
  { kind: "woodcut", label: "Woodcut", group: "art" },
  { kind: "cartoon", label: "Cartoon", group: "art" },
  { kind: "oil", label: "Oil paint", group: "art" },
  { kind: "watercolour", label: "Watercolour", group: "art" },
  { kind: "pointillism", label: "Pointillism", group: "art" },
  { kind: "comic", label: "Comic print", group: "art" },
  { kind: "popart", label: "Pop art", group: "art" },
  { kind: "neon", label: "Neon lines", group: "art" },
  { kind: "lowpoly", label: "Low poly", group: "art" },
  { kind: "pixel", label: "Pixel art", group: "art" },
  { kind: "glass", label: "Stained glass", group: "art" },
  { kind: "mosaic", label: "Mosaic", group: "art" },
  { kind: "stitch", label: "Cross-stitch", group: "art" },
  { kind: "smoothskin", label: "Smooth skin", group: "portrait" },
  { kind: "tone", label: "Even skin tone", group: "portrait" },
  { kind: "shine", label: "Remove shine", group: "portrait" },
  { kind: "blush", label: "Blush", group: "portrait" },
  { kind: "eyes", label: "Brighten eyes", group: "portrait" },
  { kind: "undereye", label: "Lighter under-eyes", group: "portrait" },
  { kind: "iris", label: "Eye colour", group: "portrait" },
  { kind: "brows", label: "Darker brows", group: "portrait" },
  { kind: "lashes", label: "Lashes", group: "portrait" },
  { kind: "liner", label: "Eyeliner", group: "portrait" },
  { kind: "teeth", label: "Whiten teeth", group: "portrait" },
  { kind: "lips", label: "Lip colour", group: "portrait" },
  { kind: "hair", label: "Hair colour", group: "portrait" },
  { kind: "slim", label: "Slimmer face", group: "portrait" },
  { kind: "bigeyes", label: "Bigger eyes", group: "portrait" },
  { kind: "smile", label: "Smile", group: "portrait" },
] as const;
/** The Effects tab's and the Filter menu's groups of them. */
export const FX_GROUPS = [
  { id: "light", label: "Light and texture" },
  { id: "blur", label: "Blur" },
  { id: "art", label: "Artistic" },
  { id: "portrait", label: "Portrait" },
] as const;
export type LayerFxKind = (typeof LAYER_FX)[number]["kind"];

export interface LayerFx {
  /** Unique in the layer's stack. */
  id: string;
  kind: LayerFxKind;
  /** How strong, 0–1. */
  amount: number;
  /** The grain or texture's size, or the light's, 0–1. */
  size: number;
  /** Rays, flare, tilt-shift, lens, radial and zoom blur: where the light, the sharp part or the middle is, in shares of the layer (it may sit past
   *  its edges). */
  x?: number;
  y?: number;
  /** Motion blur and tilt-shift: the streaks' or the sharp band's direction, degrees clockwise from across. */
  angle?: number;
  /** Rays and flare: the light's colour, #rrggbb (`LIGHT_COLOUR` when absent); stained glass: the lines between the
   *  pieces (`GLASS_LINES` when absent); neon lines: the one colour they glow in (`NEON_COLOUR`). */
  colour?: string;
  /** Sketch, charcoal, neon lines and woodcut: how much of the photo's colour, 0 (grey pencil, black charcoal, one neon
   *  colour, black print) to 1 (coloured). */
  tint?: number;
  /** Pixel art: the colours it may use, picked from the photo or a ready-made set. */
  palette?: PixelPalette;
  /** Pixel art with the photo's own colours: how many, 2-32. */
  colours?: number;
  /** Mosaic: neat square tiles in rows, or uneven stones. */
  tiles?: "square" | "stones";
  /** Portrait effects: only face number `face` of the layer's faces (`Clip.faces`); every face when absent. */
  face?: number;
  /** Switched off (the eye in the stack). */
  off?: boolean;
}

/** Light's own colour: warm sunlight. */
export const LIGHT_COLOUR = "#fff0d2";
/** Stained glass's lines between the pieces: dark lead. */
export const GLASS_LINES = "#1c1c1c";
/** Neon lines' one colour: hot pink. */
export const NEON_COLOUR = "#ff3df0";
export const PIXEL_PALETTES = [
  { id: "photo", label: "Photo" },
  { id: "green", label: "Green" },
  { id: "8bit", label: "8-bit" },
  { id: "bw", label: "B&W" },
] as const;
export type PixelPalette = (typeof PIXEL_PALETTES)[number]["id"];

/** Where the light starts: rays from the top left, a flare's light up and to the right. */
const STARTS: Record<LayerFxKind, Omit<LayerFx, "id" | "kind">> = {
  grain: { amount: 0.5, size: 0.3 },
  paper: { amount: 0.6, size: 0.5 },
  canvas: { amount: 0.5, size: 0.5 },
  rays: { amount: 0.7, size: 0.6, x: 0.2, y: 0 },
  flare: { amount: 0.8, size: 0.5, x: 0.75, y: 0.25 },
  blur: { amount: 0.3, size: 0 },
  motion: { amount: 0.4, size: 0, angle: 0 },
  tiltshift: { amount: 0.5, size: 0.3, x: 0.5, y: 0.5, angle: 0 },
  lens: { amount: 0.4, size: 0.3, x: 0.5, y: 0.5 },
  radial: { amount: 0.3, size: 0, x: 0.5, y: 0.5 },
  zoom: { amount: 0.3, size: 0, x: 0.5, y: 0.5 },
  sketch: { amount: 1, size: 0.3, tint: 0 },
  charcoal: { amount: 1, size: 0.3, tint: 0 },
  pastel: { amount: 1, size: 0.3 },
  crosshatch: { amount: 1, size: 0.3 },
  inkwash: { amount: 1, size: 0.3 },
  woodcut: { amount: 1, size: 0.3, tint: 0 },
  pointillism: { amount: 1, size: 0.3 },
  neon: { amount: 1, size: 0.3, tint: 1, colour: NEON_COLOUR },
  lowpoly: { amount: 1, size: 0.3 },
  pixel: { amount: 1, size: 0.3, palette: "photo", colours: 16 },
  stitch: { amount: 1, size: 0.3 },
  cartoon: { amount: 1, size: 0.3 },
  oil: { amount: 1, size: 0.3 },
  watercolour: { amount: 1, size: 0.3 },
  comic: { amount: 1, size: 0.3 },
  popart: { amount: 1, size: 0 },
  glass: { amount: 1, size: 0.3, colour: GLASS_LINES },
  mosaic: { amount: 1, size: 0.3, tiles: "square" },
  smoothskin: { amount: 0.6, size: 0 },
  teeth: { amount: 0.6, size: 0 },
  eyes: { amount: 0.5, size: 0 },
  iris: { amount: 0.6, size: 0, colour: "#3d7fc4" },
  lips: { amount: 0.5, size: 0, colour: "#c2556b" },
  blush: { amount: 0.5, size: 0, colour: "#e8879b" },
  hair: { amount: 0.7, size: 0, colour: "#b5562b" },
  tone: { amount: 0.5, size: 0 },
  shine: { amount: 0.6, size: 0 },
  undereye: { amount: 0.5, size: 0 },
  brows: { amount: 0.5, size: 0 },
  lashes: { amount: 0.6, size: 0 },
  liner: { amount: 0.7, size: 0, colour: "#141414" },
  slim: { amount: 0.4, size: 0 },
  bigeyes: { amount: 0.3, size: 0 },
  smile: { amount: 0.4, size: 0 },
};

export const newLayerFx = (kind: LayerFxKind, id: string): LayerFx => ({ id, kind, ...STARTS[kind] });

export const isLight = (kind: LayerFxKind) => kind === "rays" || kind === "flare";
/** Has a dot on the picture (`x`, `y`). */
export const hasPoint = (kind: LayerFxKind) => isLight(kind) || isSpin(kind) || kind === "tiltshift" || kind === "lens";
/** Radial and zoom blur: copies turned or grown about the dot. */
export const isSpin = (kind: LayerFxKind) => kind === "radial" || kind === "zoom";
/** Drawn by the graphics card (lib/artFx.ts). */
export const isArt = (kind: LayerFxKind) => LAYER_FX.some((l) => l.kind === kind && l.group === "art");
/** Portrait tools' automatic effects (lib/portrait.ts): they change only the faces found in the photo (`Clip.faces`). */
export const isPortrait = (kind: LayerFxKind) => LAYER_FX.some((l) => l.kind === kind && l.group === "portrait");
/** Portrait effects with a colour of their own (lib/portrait.ts). */
export const hasFaceColour = (kind: LayerFxKind) => kind === "iris" || kind === "lips" || kind === "blush" || kind === "hair" || kind === "liner";
/** Moves pixels (lib/portrait.ts `reshape`): its Amount is how far, not how much of it is mixed in. */
export const isWarp = (kind: LayerFxKind) => kind === "slim" || kind === "bigeyes" || kind === "smile";
/** Needs the person's parts found (`Clip.parts`), not only the face's points. */
export const needsParts = (kind: LayerFxKind) => kind === "hair";
/** Turns or grows the picture, is artistic or works on faces: drawn on a canvas (lib/compose.ts `drawnFx`), not by the SVG filter. */
export const isDrawn = (kind: LayerFxKind) => isSpin(kind) || isArt(kind) || isPortrait(kind);
export const hasAngle = (kind: LayerFxKind) => kind === "motion" || kind === "tiltshift";
/** Has a Colour slider (`tint`). */
export const hasTint = (kind: LayerFxKind) => kind === "sketch" || kind === "charcoal" || kind === "neon" || kind === "woodcut";
/** What its Size slider is called; none: it has no Size. */
export const sizeLabel = (kind: LayerFxKind) =>
  kind === "blur" || kind === "motion" || kind === "popart" || isPortrait(kind)
    ? undefined
    : ({ tiltshift: "Band", lens: "Focus", radial: "Focus", zoom: "Focus", sketch: "Lines", cartoon: "Lines", oil: "Brush", watercolour: "Brush", comic: "Dots" } as Partial<Record<LayerFxKind, string>>)[kind] ?? "Size";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** A stack as it may be kept: known kinds, numbers in range, ids unique; none when empty. */
export function cleanFx(stack: unknown): LayerFx[] | undefined {
  if (!Array.isArray(stack)) return undefined;
  const seen = new Set<string>();
  const out = stack.flatMap((f): LayerFx[] => {
    if (!f || typeof f.id !== "string" || seen.has(f.id) || !LAYER_FX.some((l) => l.kind === f.kind)) return [];
    seen.add(f.id);
    const light = isLight(f.kind);
    const point = hasPoint(f.kind);
    return [
      {
        id: f.id,
        kind: f.kind,
        amount: round3(clamp(f.amount, 0, 1)),
        size: round3(clamp(f.size, 0, 1)),
        ...(point && { x: round3(clamp(f.x ?? 0.5, -1, 2)), y: round3(clamp(f.y ?? 0.5, -1, 2)) }),
        ...(hasAngle(f.kind) && { angle: round3(clamp(f.angle ?? 0, -180, 180)) }),
        ...((light || f.kind === "glass" || f.kind === "neon" || hasFaceColour(f.kind)) && typeof f.colour === "string" && /^#[0-9a-f]{6}$/i.test(f.colour) && { colour: f.colour.toLowerCase() }),
        ...(hasTint(f.kind) && { tint: round3(clamp(f.tint ?? 0, 0, 1)) }),
        ...(f.kind === "mosaic" && { tiles: f.tiles === "stones" ? ("stones" as const) : ("square" as const) }),
        ...(f.kind === "pixel" && {
          palette: PIXEL_PALETTES.find((p) => p.id === f.palette)?.id ?? "photo",
          colours: Math.round(clamp(f.colours ?? 16, 2, 32)),
        }),
        ...(isPortrait(f.kind) && Number.isInteger(f.face) && f.face >= 0 && { face: f.face }),
        ...(f.off && { off: true }),
      },
    ];
  });
  return out.length ? out : undefined;
}

/** What's on in the stack, in the order it's drawn: the SVG filter's runs, and each drawn effect on its own. */
export function fxRuns(stack: LayerFx[] | undefined): LayerFx[][] {
  const runs: LayerFx[][] = [];
  for (const f of stack ?? []) {
    if (f.off || f.amount <= 0) continue;
    const last = runs[runs.length - 1];
    if (last && !isDrawn(f.kind) && !isDrawn(last[0].kind)) last.push(f);
    else runs.push([f]);
  }
  return runs;
}

/** A short stable name for a string (the filter's id). */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * The pictures a light is made of (lib/lightOverlay.ts `lightPicture` draws each once, light on see-through), and the
 * sharp parts' shapes: a round spot (lens blur) and a band at an angle, a share of the piece's height wide (tilt-shift).
 */
export type LightPiece = "rays" | "glow" | "streak" | `ghost-${number}` | "spot" | `band:${number}:${number}`;

/** A flare's ghosts along the line from the light through the middle and past it: [how far, size, colour]. */
export const GHOSTS: [number, number, string][] = [
  [0.35, 0.18, "120, 255, 170"],
  [0.6, 0.08, "255, 200, 120"],
  [0.85, 0.3, "130, 160, 255"],
  [1.25, 0.12, "255, 120, 200"],
  [1.6, 0.45, "160, 255, 210"],
  [1.9, 0.16, "255, 230, 140"],
];

/**
 * Where a light's pieces go on a layer `aspect` wide per unit high, in shares of the layer: each one's box (a piece is
 * drawn to fill its box). Rays reach 0.5 to 1.5 of the layer's diagonal with Size; a flare's light grows with it too.
 */
export function lightPieces(f: LayerFx, aspect: number): { piece: LightPiece; x: number; y: number; w: number; h: number }[] {
  // Worked out in units of the layer's height, then turned into shares.
  const [cx, cy] = [(f.x ?? 0.5) * aspect, f.y ?? 0.5];
  const diagonal = Math.hypot(aspect, 1);
  const box = (piece: LightPiece, x: number, y: number, rx: number, ry = rx) => ({ piece, x: (x - rx) / aspect, y: y - ry, w: (2 * rx) / aspect, h: 2 * ry });
  if (f.kind === "rays") return [box("rays", cx, cy, diagonal * (0.5 + f.size))];
  const r = diagonal * (0.05 + 0.15 * f.size);
  const [mx, my] = [aspect / 2, 0.5];
  return [
    box("glow", cx, cy, r * 2.6),
    box("streak", cx, cy, r * 7, r * 0.18),
    ...GHOSTS.map(([t, size], i) => box(`ghost-${i}`, cx + (mx - cx) * t * 2, cy + (my - cy) * t * 2, r * size * 3)),
  ];
}

/** A blurred copy made solid: unpremultiplied, so at the layer's edges it averages only what's there. */
const solid = (from: string, result: string) => `<feColorMatrix in="${from}" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1" result="${result}"/>`;

/** `sharp` (the effect's input) kept where `piece` is, in the box `x`, `y`, `size` px square, over `blurred`. */
const keepSharp = (sharp: string, blurred: string, out: string, href: string, x: number, y: number, size: number) =>
  `<feImage href="${href}" x="${round3(x - size / 2)}" y="${round3(y - size / 2)}" width="${round3(size)}" height="${round3(size)}" preserveAspectRatio="none" result="${out}m"/>` +
  `<feComposite in="${sharp}" in2="${out}m" operator="in" result="${out}k"/>` +
  `<feComposite in="${out}k" in2="${blurred}" operator="over" result="${out}"/>`;

/**
 * A blur's markup from `input` to `out` on a `w` × `h` drawing, every length a share of the layer so it looks the same
 * at any size. Motion: copies along the streak, averaged one by one, softened so the steps don't show. Tilt-shift: a
 * sharp band (a piece drawn at the angle) over a blurred copy. Lens: a soft blur with its bright spots spread into
 * discs (the brightest kept, Lighten) and laid on with Screen, and a round part in focus.
 */
function blurMarkup(f: LayerFx, input: string, out: string, w: number, h: number, light: (piece: LightPiece) => string): string {
  const [cx, cy] = [(f.x ?? 0.5) * w, (f.y ?? 0.5) * h];
  const diagonal = Math.hypot(w, h);
  const gaussian = (sd: number, result: string) => `<feGaussianBlur in="${input}" stdDeviation="${round3(sd)}" result="${result}0"/>` + solid(`${result}0`, result);
  if (f.kind === "blur") return gaussian(f.amount * 0.03 * w, out);
  if (f.kind === "motion") {
    const length = f.amount * 0.12 * w;
    const t = ((f.angle ?? 0) * Math.PI) / 180;
    const K = 24;
    let m = "";
    for (let i = 0; i <= K; i++) {
      const s = (i / K - 0.5) * length;
      m += `<feOffset in="${input}" dx="${round3(s * Math.cos(t))}" dy="${round3(s * Math.sin(t))}" result="${out}o${i}"/>`;
      if (i > 0) m += `<feComposite in="${i === 1 ? `${out}o0` : `${out}a${i - 1}`}" in2="${out}o${i}" operator="arithmetic" k2="${round3(i / (i + 1))}" k3="${round3(1 / (i + 1))}" result="${out}a${i}"/>`;
    }
    return m + `<feGaussianBlur in="${out}a${K}" stdDeviation="${round3(length / K)}" result="${out}b0"/>` + solid(`${out}b0`, out);
  }
  if (f.kind === "tiltshift") {
    const side = 2.5 * diagonal;
    const band = Math.round(((0.04 + 0.5 * f.size) * h * 200) / side) / 200;
    return gaussian(f.amount * 0.025 * w, `${out}b`) + keepSharp(input, `${out}b`, out, light(`band:${Math.round(f.angle ?? 0)}:${band}`), cx, cy, side);
  }
  // Lens: bokeh from the brightest parts only (by their brightness, in their own colour), spread over a disc of radius r
  // (the middle, 6 at r/2, 12 at r).
  const r = f.amount * 0.04 * w;
  const luma = "0.2126 0.7152 0.0722 0 0";
  const bright = (c: string) => `<feFunc${c} type="table" tableValues="0 0 0 0 0 0 0 0.2 1"/>`;
  let m =
    gaussian(r / 2, `${out}b`) +
    `<feColorMatrix in="${input}" values="${luma} ${luma} ${luma} 0 0 0 1 0" result="${out}y"/>` +
    `<feComponentTransfer in="${out}y" result="${out}t">${bright("R")}${bright("G")}${bright("B")}</feComponentTransfer>` +
    `<feComposite in="${input}" in2="${out}t" operator="arithmetic" k1="1" result="${out}h"/>`;
  const spots = [[0, 0], ...Array.from({ length: 6 }, (_, i) => [0.5, (i / 6) * Math.PI * 2]), ...Array.from({ length: 12 }, (_, i) => [1, (i / 12) * Math.PI * 2 + 0.26])];
  spots.forEach(([d, t], i) => {
    m += `<feOffset in="${out}h" dx="${round3(d * r * Math.cos(t))}" dy="${round3(d * r * Math.sin(t))}" result="${out}o${i}"/>`;
    if (i > 0) m += `<feBlend in="${out}o${i}" in2="${i === 1 ? `${out}o0` : `${out}d${i - 1}`}" mode="lighten" result="${out}d${i}"/>`;
  });
  m +=
    `<feGaussianBlur in="${out}d${spots.length - 1}" stdDeviation="${round3(r / 8)}" result="${out}e"/>` +
    `<feColorMatrix in="${out}e" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0.8 0" result="${out}f"/>` +
    `<feBlend in="${out}f" in2="${out}b" mode="screen" result="${f.size > 0 ? `${out}l` : out}"/>`;
  return f.size > 0 ? m + keepSharp(input, `${out}l`, out, light("spot"), cx, cy, 2 * f.size * 0.6 * diagonal) : m;
}

/**
 * The stack's SVG filter for a `w` × `h` drawing of the layer (the preview's box, or the saved picture's pixels): its
 * id and markup, or none with nothing on. `light` gives a light piece's picture (a data: URL). Drawn effects are left out.
 */
export function fxFilter(stack: LayerFx[] | undefined, w: number, h: number, light: (piece: LightPiece) => string): { id: string; markup: string } | undefined {
  const on = fxRuns(stack).flat().filter((f) => !isDrawn(f.kind));
  if (!on.length || w < 1 || h < 1) return undefined;
  const id = `lfx-${hash(JSON.stringify([on, Math.round(w * 10), Math.round(h * 10)]))}`;
  let input = "SourceGraphic";
  const parts = on.map((f, i) => {
    const out = `f${i}`;
    const a = round3(f.amount);
    // Noise as grey around the middle, `c` times as contrasty, laid on at the amount (the alpha) with `mode`.
    const grey = (from: string, c: number, mode: string) =>
      `<feColorMatrix in="${from}" values="${[0, 1, 2].map(() => `${round3(c / 3)} ${round3(c / 3)} ${round3(c / 3)} 0 ${round3(0.5 - c / 2)}`).join(" ")} 0 0 0 0 ${a}" result="${out}g"/>` +
      `<feBlend in="${out}g" in2="${input}" mode="${mode}" result="${out}"/>`;
    let markup: string;
    if (f.kind === "grain") {
      // Cycles across the layer's width: fine (1400) to coarse (250), so it keeps its look at any size.
      const freq = (250 + 1150 * (1 - f.size)) / w;
      markup = `<feTurbulence type="fractalNoise" baseFrequency="${freq.toFixed(5)}" numOctaves="1" seed="7" result="${out}n"/>` + grey(`${out}n`, 2.4, "overlay");
    } else if (f.kind === "paper") {
      // Fine fibres over a faint mottle (more fibre than blotch, or it reads as clouds).
      const fibre = (60 + 260 * (1 - f.size)) / w;
      markup =
        `<feTurbulence type="fractalNoise" baseFrequency="${fibre.toFixed(5)}" numOctaves="3" seed="3" result="${out}a"/>` +
        `<feTurbulence type="fractalNoise" baseFrequency="${(fibre / 12).toFixed(5)}" numOctaves="2" seed="5" result="${out}b"/>` +
        `<feComposite in="${out}a" in2="${out}b" operator="arithmetic" k2="0.7" k3="0.3" result="${out}n"/>` +
        grey(`${out}n`, 2.2, "soft-light");
    } else if (f.kind === "canvas") {
      // Threads both ways: noise stretched along the width, and along the height, together.
      const freq = (90 + 330 * (1 - f.size)) / w;
      markup =
        `<feTurbulence type="fractalNoise" baseFrequency="${(freq * 0.08).toFixed(5)} ${freq.toFixed(5)}" numOctaves="2" seed="11" result="${out}a"/>` +
        `<feTurbulence type="fractalNoise" baseFrequency="${freq.toFixed(5)} ${(freq * 0.08).toFixed(5)}" numOctaves="2" seed="13" result="${out}b"/>` +
        `<feComposite in="${out}a" in2="${out}b" operator="arithmetic" k2="0.5" k3="0.5" result="${out}n"/>` +
        grey(`${out}n`, 2.6, "overlay");
    } else if (!isLight(f.kind)) {
      markup = blurMarkup(f, input, out, w, h, light);
    } else {
      // Each piece in its place, in the light's colour (the rays and the light itself; the streak and ghosts keep
      // theirs), faded to the amount, laid on with Screen one after another.
      const pieces = lightPieces(f, w / h);
      const hex = f.colour ?? LIGHT_COLOUR;
      const [r, g, b] = [1, 3, 5].map((k) => round3(parseInt(hex.slice(k, k + 2), 16) / 255));
      markup = pieces
        .map((p, j) => {
          const into = j === 0 ? input : `${out}s${j - 1}`;
          const result = j === pieces.length - 1 ? out : `${out}s${j}`;
          return (
            `<feImage href="${light(p.piece)}" x="${round3(p.x * w)}" y="${round3(p.y * h)}" width="${round3(p.w * w)}" height="${round3(p.h * h)}" preserveAspectRatio="none" result="${out}i${j}"/>` +
            `<feColorMatrix in="${out}i${j}" values="${p.piece === "rays" || p.piece === "glow" ? `${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0` : "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0"} 0 0 0 ${a} 0" result="${out}g${j}"/>` +
            `<feBlend in="${out}g${j}" in2="${into}" mode="screen" result="${result}"/>`
          );
        })
        .join("");
    }
    input = out;
    return markup;
  });
  // Only on the layer's own pixels.
  const markup = `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">${parts.join("")}<feComposite in="${input}" in2="SourceGraphic" operator="in"/></filter>`;
  return { id, markup };
}
