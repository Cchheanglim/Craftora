/**
 * Made-up sample photos drawn by code (no copied pictures) for the templates' photo spots, so a template looks finished
 * until your own photo goes in (Templates > Replace the picked photo). Each scene fills any shape it's drawn at.
 */
export const SAMPLES = ["meadow", "beach", "city", "mountains", "bottle", "cup"] as const;
/** Our own studio photos, rendered in Blender (its scenes of the same names are kept with Blender, not here), in public/templates. */
export const PHOTOS = ["social-sale", "social-quote", "social-story", "social-thumb", "social-giveaway", "social-cover"] as const;
export type SampleId = (typeof SAMPLES)[number] | (typeof PHOTOS)[number];

const photos = new Map<string, HTMLImageElement>();
let photosLoading: Promise<void> | undefined;
/** Loads the studio photos once, before templates are drawn; one that fails to load shows as a plain tone. */
export function loadSamplePhotos(): Promise<void> {
  photosLoading ??= Promise.all(
    PHOTOS.map(async (id) => {
      const img = new Image();
      img.src = `/templates/${id}.jpg`;
      try {
        await img.decode();
        photos.set(id, img);
      } catch {
        // Drawn as a plain tone instead.
      }
    }),
  ).then(() => {});
  return photosLoading;
}

/** The same "random" numbers each time for one scene. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const vertical = (g: CanvasRenderingContext2D, y0: number, y1: number, stops: [number, string][]) => {
  const grad = g.createLinearGradient(0, y0, 0, y1);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  return grad;
};

/** A soft round glow (a sun, a lamp's light) of `radius` at `x`, `y`. */
function glow(g: CanvasRenderingContext2D, x: number, y: number, radius: number, colour: string, alpha: number) {
  const grad = g.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, colour);
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.globalAlpha = alpha;
  g.fillStyle = grad;
  g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  g.globalAlpha = 1;
}

/** A ridge of hills or peaks across the picture from height `y` (share of `h`), `bumps` across, `rough` how jagged. */
function ridge(g: CanvasRenderingContext2D, w: number, h: number, y: number, height: number, bumps: number, rough: number, colour: string, rand: () => number) {
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(0, h);
  const steps = bumps * 6;
  const phase = rand() * Math.PI * 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wave = Math.sin(t * Math.PI * bumps + phase) * 0.5 + 0.5;
    const jag = rough ? (rand() - 0.5) * rough : 0;
    g.lineTo(t * w, h * (y - height * (wave + jag)));
  }
  g.lineTo(w, h);
  g.closePath();
  g.fill();
}

function meadow(g: CanvasRenderingContext2D, w: number, h: number) {
  const rand = seeded(7);
  g.fillStyle = vertical(g, 0, h * 0.62, [[0, "#6fb1f0"], [0.7, "#bfe0fb"], [1, "#fde6c0"]]);
  g.fillRect(0, 0, w, h);
  glow(g, w * 0.72, h * 0.3, Math.max(w, h) * 0.35, "#fff6d8", 0.9);
  ridge(g, w, h, 0.62, 0.1, 2, 0, "#8fb6a5", rand);
  ridge(g, w, h, 0.68, 0.08, 3, 0, "#6f9f63", rand);
  g.fillStyle = vertical(g, h * 0.66, h, [[0, "#5d9a3e"], [1, "#3f7a2b"]]);
  g.fillRect(0, h * 0.72, w, h * 0.28);
  ridge(g, w, h, 0.76, 0.05, 2, 0, "#5d9a3e", rand);
  // Flowers, more and bigger nearer the front.
  const colours = ["#ffffff", "#ffe066", "#ff8fab", "#ffd6e0", "#f9f3a1"];
  for (let i = 0; i < 260; i++) {
    const depth = rand();
    const y = h * (0.74 + depth * 0.26);
    g.fillStyle = colours[Math.floor(rand() * colours.length)];
    g.beginPath();
    g.arc(rand() * w, y, Math.max(1, Math.min(w, h) * (0.003 + depth * 0.008)), 0, Math.PI * 2);
    g.fill();
  }
}

function beach(g: CanvasRenderingContext2D, w: number, h: number) {
  const rand = seeded(11);
  g.fillStyle = vertical(g, 0, h * 0.5, [[0, "#5fb4ec"], [1, "#d8f0fd"]]);
  g.fillRect(0, 0, w, h);
  glow(g, w * 0.25, h * 0.22, Math.max(w, h) * 0.3, "#fffbe6", 0.85);
  g.fillStyle = vertical(g, h * 0.5, h * 0.72, [[0, "#1f7fb2"], [1, "#4fc0d6"]]);
  g.fillRect(0, h * 0.5, w, h * 0.24);
  // Light on the water.
  g.strokeStyle = "rgba(255,255,255,0.45)";
  g.lineWidth = Math.max(1, h * 0.003);
  for (let i = 0; i < 40; i++) {
    const y = h * (0.52 + rand() * 0.2);
    const x = rand() * w;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + w * (0.03 + rand() * 0.06), y);
    g.stroke();
  }
  // The sand, the wet edge and the foam.
  g.fillStyle = "#f3dcab";
  g.beginPath();
  g.moveTo(0, h * 0.78);
  g.bezierCurveTo(w * 0.3, h * 0.72, w * 0.6, h * 0.8, w, h * 0.73);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.fill();
  g.strokeStyle = "rgba(255,255,255,0.85)";
  g.lineWidth = Math.max(2, h * 0.008);
  g.beginPath();
  g.moveTo(0, h * 0.775);
  g.bezierCurveTo(w * 0.3, h * 0.715, w * 0.6, h * 0.795, w, h * 0.725);
  g.stroke();
  g.fillStyle = "rgba(196,160,110,0.25)";
  for (let i = 0; i < 160; i++) g.fillRect(rand() * w, h * (0.8 + rand() * 0.2), Math.max(1, w * 0.003), Math.max(1, w * 0.003));
}

function city(g: CanvasRenderingContext2D, w: number, h: number) {
  const rand = seeded(23);
  g.fillStyle = vertical(g, 0, h * 0.75, [[0, "#1f2a52"], [0.55, "#6b4c7a"], [1, "#f29a6b"]]);
  g.fillRect(0, 0, w, h);
  glow(g, w * 0.5, h * 0.72, Math.max(w, h) * 0.4, "#ffc58a", 0.6);
  const unit = Math.min(w, h);
  for (const [far, colour, lit] of [[true, "#3a3557", 0.25], [false, "#1c1b30", 0.45]] as const) {
    let x = -unit * 0.05;
    while (x < w) {
      const bw = unit * (far ? 0.06 + rand() * 0.08 : 0.08 + rand() * 0.12);
      const top = h * (far ? 0.38 + rand() * 0.25 : 0.45 + rand() * 0.3);
      g.fillStyle = colour;
      g.fillRect(x, top, bw, h - top);
      // Lit windows.
      const win = unit * 0.012;
      for (let wy = top + win * 2; wy < h - win * 2; wy += win * 2.4)
        for (let wx = x + win; wx < x + bw - win; wx += win * 2) {
          if (rand() > lit) continue;
          g.fillStyle = rand() > 0.3 ? "#ffd98a" : "#fff1c9";
          g.fillRect(wx, wy, win, win * 1.3);
        }
      x += bw + unit * (far ? 0.005 : 0.012);
    }
  }
}

function mountains(g: CanvasRenderingContext2D, w: number, h: number) {
  const rand = seeded(5);
  g.fillStyle = vertical(g, 0, h * 0.7, [[0, "#f4b6a0"], [0.6, "#fbd8b4"], [1, "#fdeedd"]]);
  g.fillRect(0, 0, w, h);
  glow(g, w * 0.6, h * 0.42, Math.max(w, h) * 0.3, "#fff4e0", 0.9);
  ridge(g, w, h, 0.62, 0.2, 2, 0.25, "#a7a4c4", rand);
  ridge(g, w, h, 0.72, 0.18, 3, 0.2, "#7f7fa8", rand);
  ridge(g, w, h, 0.84, 0.16, 2, 0.15, "#5a5c86", rand);
  ridge(g, w, h, 0.97, 0.14, 3, 0.1, "#3b3d63", rand);
}

/** A studio shot: a soft backdrop, a floor, the thing's shadow. */
function studio(g: CanvasRenderingContext2D, w: number, h: number, wall: string, floor: string, foot: number) {
  g.fillStyle = vertical(g, 0, h * foot, [[0, wall], [1, floor]]);
  g.fillRect(0, 0, w, h);
  g.fillStyle = floor;
  g.fillRect(0, h * foot, w, h * (1 - foot));
  glow(g, w * 0.5, h * 0.35, Math.max(w, h) * 0.5, "#ffffff", 0.35);
}

function bottle(g: CanvasRenderingContext2D, w: number, h: number) {
  studio(g, w, h, "#f4e7dc", "#e8d3c2", 0.72);
  const s = Math.min(w, h * 0.9) * 0.9;
  const [cx, foot] = [w / 2, h * 0.8];
  const [bw, bh] = [s * 0.3, s * 0.52];
  g.fillStyle = "rgba(90,60,40,0.22)";
  g.beginPath();
  g.ellipse(cx + bw * 0.15, foot, bw * 0.75, bw * 0.12, 0, 0, Math.PI * 2);
  g.fill();
  // The body, lit from the left.
  const body = g.createLinearGradient(cx - bw / 2, 0, cx + bw / 2, 0);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.35, "#f7f2ee");
  body.addColorStop(1, "#d9cdc4");
  g.fillStyle = body;
  g.beginPath();
  g.roundRect(cx - bw / 2, foot - bh, bw, bh, bw * 0.18);
  g.fill();
  // Neck, cap and label.
  g.fillStyle = "#e9e1da";
  g.fillRect(cx - bw * 0.16, foot - bh - bw * 0.14, bw * 0.32, bw * 0.16);
  const cap = g.createLinearGradient(cx - bw * 0.22, 0, cx + bw * 0.22, 0);
  cap.addColorStop(0, "#d8b48c");
  cap.addColorStop(1, "#9c7652");
  g.fillStyle = cap;
  g.beginPath();
  g.roundRect(cx - bw * 0.22, foot - bh - bw * 0.5, bw * 0.44, bw * 0.38, bw * 0.05);
  g.fill();
  g.fillStyle = "#c9a789";
  g.fillRect(cx - bw * 0.36, foot - bh * 0.62, bw * 0.72, bh * 0.3);
  g.fillStyle = "rgba(255,255,255,0.8)";
  g.fillRect(cx - bw * 0.22, foot - bh * 0.52, bw * 0.44, bh * 0.035);
  g.fillRect(cx - bw * 0.15, foot - bh * 0.45, bw * 0.3, bh * 0.025);
}

function cup(g: CanvasRenderingContext2D, w: number, h: number) {
  studio(g, w, h, "#dfe9e3", "#b98d62", 0.62);
  const s = Math.min(w, h) * 0.9;
  const [cx, top] = [w / 2, h * 0.5];
  const [cw, ch] = [s * 0.36, s * 0.3];
  // Saucer.
  g.fillStyle = "rgba(60,40,20,0.25)";
  g.beginPath();
  g.ellipse(cx + cw * 0.05, top + ch + s * 0.03, cw * 0.95, s * 0.075, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#fbfbfb";
  g.beginPath();
  g.ellipse(cx, top + ch, cw * 0.9, s * 0.065, 0, 0, Math.PI * 2);
  g.fill();
  // Handle, then the cup.
  g.strokeStyle = "#eeeeee";
  g.lineWidth = cw * 0.09;
  g.beginPath();
  g.ellipse(cx + cw * 0.52, top + ch * 0.4, cw * 0.17, ch * 0.22, 0, -Math.PI / 2, Math.PI / 2);
  g.stroke();
  const body = g.createLinearGradient(cx - cw / 2, 0, cx + cw / 2, 0);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(1, "#dcdcdc");
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(cx - cw / 2, top);
  g.lineTo(cx + cw / 2, top);
  g.quadraticCurveTo(cx + cw * 0.46, top + ch, cx + cw * 0.2, top + ch);
  g.lineTo(cx - cw * 0.2, top + ch);
  g.quadraticCurveTo(cx - cw * 0.46, top + ch, cx - cw / 2, top);
  g.fill();
  g.fillStyle = "#f4f4f4";
  g.beginPath();
  g.ellipse(cx, top, cw / 2, ch * 0.13, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#6b4226";
  g.beginPath();
  g.ellipse(cx, top + ch * 0.015, cw * 0.44, ch * 0.1, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#c79a6b";
  g.beginPath();
  g.ellipse(cx - cw * 0.05, top + ch * 0.01, cw * 0.14, ch * 0.04, 0, 0, Math.PI * 2);
  g.fill();
  // Steam.
  g.strokeStyle = "rgba(255,255,255,0.7)";
  g.lineWidth = Math.max(2, s * 0.012);
  g.lineCap = "round";
  for (const k of [-1, 0, 1]) {
    const x = cx + k * cw * 0.15;
    g.beginPath();
    g.moveTo(x, top - ch * 0.12);
    g.bezierCurveTo(x - cw * 0.1, top - ch * 0.4, x + cw * 0.1, top - ch * 0.55, x, top - ch * 0.85);
    g.stroke();
  }
}

const DRAW: Record<(typeof SAMPLES)[number], (g: CanvasRenderingContext2D, w: number, h: number) => void> = { meadow, beach, city, mountains, bottle, cup };

/** Sample photo `id` drawn `w` × `h` pixels; a studio photo fills it, cut evenly from both sides (loadSamplePhotos first). */
export function sampleCanvas(id: SampleId, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  [c.width, c.height] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const g = c.getContext("2d")!;
  const img = photos.get(id);
  if (img) {
    const k = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
    const [iw, ih] = [img.naturalWidth * k, img.naturalHeight * k];
    g.drawImage(img, (c.width - iw) / 2, (c.height - ih) / 2, iw, ih);
  } else if (id in DRAW) {
    DRAW[id as (typeof SAMPLES)[number]](g, c.width, c.height);
  } else {
    g.fillStyle = "#e6dccd";
    g.fillRect(0, 0, c.width, c.height);
  }
  return c;
}
