import { GHOSTS, type LightPiece } from "../project/layerFx";

/** A piece's longer side, in pixels: soft light needs no more (the rays a little more, they reach far). */
const SIDE = 512;
const made = new Map<string, string>();

/** The same numbers every time (the rays never change). */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * One piece of a light effect, light on see-through, drawn to fill its own box (project/layerFx.ts `lightPieces` places
 * and sizes it): a WebP data: URL, drawn once. Rays: thin beams all round from the middle, softened, with a glow there;
 * a flare: its light, its thin blue streak, and coloured rings for its ghosts. The rays and the light are white: the
 * filter gives them the light's colour. `tile`: small, for an Effects tile (full size takes over a second to pack).
 */
export function lightPicture(piece: LightPiece, tile = false): string {
  const name = tile ? `tile ${piece}` : piece;
  const kept = made.get(name);
  if (kept) return kept;
  if (piece === "spot" || piece.startsWith("band:")) return keep(name, sharpPart(piece));
  const [W, H] = piece === "streak" ? [SIDE, 16] : tile ? [SIDE / 2, SIDE / 2] : piece === "rays" ? [1536, 1536] : [SIDE, SIDE];
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [W, H];
  const ctx = canvas.getContext("2d")!;
  const [cx, cy] = [W / 2, H / 2];
  const glow = (c: CanvasRenderingContext2D, r: number, stops: [number, string][]) => {
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    for (const [at, colour] of stops) g.addColorStop(at, colour);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
  };
  if (piece === "rays") {
    const rand = random(1234);
    const beams = document.createElement("canvas");
    [beams.width, beams.height] = [W, H];
    const b = beams.getContext("2d")!;
    b.globalCompositeOperation = "lighter";
    for (let i = 0; i < 64; i++) {
      const angle = rand() * Math.PI * 2;
      const width = (0.004 + rand() * 0.022) * Math.PI;
      const reach = cx * (0.45 + rand() * 0.55);
      const g = b.createRadialGradient(cx, cy, 0, cx, cy, reach);
      const strength = 0.08 + rand() * 0.22;
      g.addColorStop(0, `rgba(255, 255, 255, ${strength})`);
      g.addColorStop(1, "rgba(255, 255, 255, 0)");
      b.fillStyle = g;
      b.beginPath();
      b.moveTo(cx, cy);
      b.arc(cx, cy, reach, angle - width / 2, angle + width / 2);
      b.closePath();
      b.fill();
    }
    ctx.filter = `blur(${(W / 600).toFixed(1)}px)`;
    ctx.drawImage(beams, 0, 0);
    ctx.filter = "none";
    ctx.globalCompositeOperation = "lighter";
    glow(ctx, cx * 0.25, [[0, "rgba(255, 255, 255, 0.9)"], [0.3, "rgba(255, 255, 255, 0.35)"], [1, "rgba(255, 255, 255, 0)"]]);
  } else if (piece === "glow") {
    glow(ctx, cx, [[0, "rgba(255, 255, 255, 1)"], [0.12, "rgba(255, 255, 255, 0.7)"], [0.4, "rgba(255, 235, 215, 0.18)"], [1, "rgba(255, 230, 205, 0)"]]);
  } else if (piece === "streak") {
    // A radial glow squashed into the wide, thin box.
    ctx.translate(cx, cy);
    ctx.scale(1, H / W);
    ctx.translate(-cx, -cy);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
    for (const [at, colour] of [[0, "rgba(170, 205, 255, 0.85)"], [0.5, "rgba(120, 170, 255, 0.25)"], [1, "rgba(100, 150, 255, 0)"]] as const) g.addColorStop(at, colour);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, W);
  } else {
    const rgb = GHOSTS[Number(piece.slice(6))]?.[2] ?? "255, 255, 255";
    glow(ctx, cx, [[0, `rgba(${rgb}, 0.05)`], [0.75, `rgba(${rgb}, 0.12)`], [0.9, `rgba(${rgb}, 0.2)`], [1, `rgba(${rgb}, 0)`]]);
  }
  return keep(name, canvas.toDataURL("image/webp", 0.92));
}

/** Pieces kept: the lights' few, and the bands a tilt-shift's angle and width made lately. */
function keep(name: string, url: string) {
  made.set(name, url);
  for (const old of made.keys()) {
    if (made.size <= 48) break;
    if (old.includes("band:") && old !== name) made.delete(old);
  }
  return url;
}

/**
 * The part a blur leaves sharp, solid white where sharp and fading out (project/layerFx.ts `keepSharp`): a round spot
 * (lens blur), or a band across at `angle` degrees, `width` of the piece's height wide plus its soft edges (tilt-shift).
 */
function sharpPart(piece: LightPiece): string {
  const S = 512;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [S, S];
  const ctx = canvas.getContext("2d")!;
  if (piece === "spot") {
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.55, "#fff");
    g.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  } else {
    const [, angle, width] = piece.split(":").map(Number);
    const core = width * S;
    const soft = Math.max(2, core * 0.8);
    ctx.translate(S / 2, S / 2);
    ctx.rotate((angle * Math.PI) / 180);
    const g = ctx.createLinearGradient(0, -core / 2 - soft, 0, core / 2 + soft);
    const edge = soft / (core + 2 * soft);
    g.addColorStop(0, "rgba(255, 255, 255, 0)");
    g.addColorStop(edge, "#fff");
    g.addColorStop(1 - edge, "#fff");
    g.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(-S, -core / 2 - soft, 2 * S, core + 2 * soft);
  }
  return canvas.toDataURL("image/webp", 0.92);
}
