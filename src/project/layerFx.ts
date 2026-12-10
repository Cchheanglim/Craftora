/**
 * The Image editor's layer effects (Filter > Light and texture, Effects tab > Light): a stack on each photo layer, drawn
 * over its pixels in order after its Adjust, each one changeable, switched off or taken away later (photo editors' smart
 * filters). Drawn as one SVG filter sized to the layer, so the screen and the saved picture match: noise (grain, paper,
 * canvas) by feTurbulence, light (rays, flare) as pieces lib/lightOverlay.ts draws once (`LightPiece`), placed and
 * sized here and laid on with Screen, so moving a light or changing its size draws nothing new.
 */

export const LAYER_FX = [
  { kind: "grain", label: "Film grain" },
  { kind: "paper", label: "Paper" },
  { kind: "canvas", label: "Canvas" },
  { kind: "rays", label: "Light rays" },
  { kind: "flare", label: "Lens flare" },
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
  /** Rays and flare: where the light is, in shares of the layer (it may sit past its edges). */
  x?: number;
  y?: number;
  /** Rays and flare: the light's colour, #rrggbb (`LIGHT_COLOUR` when absent). */
  colour?: string;
  /** Switched off (the eye in the stack). */
  off?: boolean;
}

/** Light's own colour: warm sunlight. */
export const LIGHT_COLOUR = "#fff0d2";

/** Where the light starts: rays from the top left, a flare's light up and to the right. */
const STARTS: Record<LayerFxKind, Omit<LayerFx, "id" | "kind">> = {
  grain: { amount: 0.5, size: 0.3 },
  paper: { amount: 0.6, size: 0.5 },
  canvas: { amount: 0.5, size: 0.5 },
  rays: { amount: 0.7, size: 0.6, x: 0.2, y: 0 },
  flare: { amount: 0.8, size: 0.5, x: 0.75, y: 0.25 },
};

export const newLayerFx = (kind: LayerFxKind, id: string): LayerFx => ({ id, kind, ...STARTS[kind] });

export const isLight = (kind: LayerFxKind) => kind === "rays" || kind === "flare";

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
    return [
      {
        id: f.id,
        kind: f.kind,
        amount: round3(clamp(f.amount, 0, 1)),
        size: round3(clamp(f.size, 0, 1)),
        ...(light && { x: round3(clamp(f.x ?? 0.5, -1, 2)), y: round3(clamp(f.y ?? 0.5, -1, 2)) }),
        ...(light && typeof f.colour === "string" && /^#[0-9a-f]{6}$/i.test(f.colour) && { colour: f.colour.toLowerCase() }),
        ...(f.off && { off: true }),
      },
    ];
  });
  return out.length ? out : undefined;
}

/** A short stable name for a string (the filter's id). */
function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** The pictures a light is made of (lib/lightOverlay.ts `lightPicture` draws each once, light on see-through). */
export type LightPiece = "rays" | "glow" | "streak" | `ghost-${number}`;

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

/**
 * The stack's SVG filter for a `w` × `h` drawing of the layer (the preview's box, or the saved picture's pixels): its
 * id and markup, or none with nothing on. `light` gives a light piece's picture (a data: URL).
 */
export function fxFilter(stack: LayerFx[] | undefined, w: number, h: number, light: (piece: LightPiece) => string): { id: string; markup: string } | undefined {
  const on = (stack ?? []).filter((f) => !f.off && f.amount > 0);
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
