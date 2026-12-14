/**
 * Stamp brushes' shapes (leaves, confetti, stars...), drawn by code. Each comes in a few looks (`k`) so a stroke isn't
 * one picture over and over, in its own colours or, with Use my colour, in shades of the brush's colour.
 */
export const STAMPS = [
  { id: "leaves", label: "Leaves", group: "Nature" },
  { id: "grass", label: "Grass", group: "Nature" },
  { id: "flowers", label: "Flowers", group: "Nature" },
  { id: "snow", label: "Snow", group: "Nature" },
  { id: "clouds", label: "Clouds", group: "Nature" },
  { id: "confetti", label: "Confetti", group: "Party" },
  { id: "stars", label: "Stars", group: "Party" },
  { id: "hearts", label: "Hearts", group: "Party" },
  { id: "sparkles", label: "Sparkles", group: "Party" },
  { id: "balloons", label: "Balloons", group: "Party" },
  { id: "dots", label: "Dots", group: "Shapes" },
  { id: "squares", label: "Squares", group: "Shapes" },
  { id: "triangles", label: "Triangles", group: "Shapes" },
  { id: "rings", label: "Rings", group: "Shapes" },
  { id: "bubbles", label: "Bubbles", group: "Shapes" },
  { id: "bokeh", label: "Bokeh", group: "Lights" },
  { id: "glow", label: "Glow dots", group: "Lights" },
  { id: "fairy", label: "Fairy lights", group: "Lights" },
] as const;
export type StampId = (typeof STAMPS)[number]["id"];

/** How many looks each stamp has (a dab picks one at random). */
export const LOOKS = 6;

/** Their own colours, a look each. */
const OWN: Record<StampId, string[]> = {
  leaves: ["#3f7f2a", "#5a9e35", "#7cb342", "#2e6b30", "#c58b1c", "#b5481f"],
  grass: ["#3c7d23", "#4f9a2c", "#66b032", "#2f6a1f", "#5c8f2a", "#7aa83a"],
  flowers: ["#f06292", "#ffd54f", "#ffffff", "#ab47bc", "#ef5350", "#ff8a3d"],
  snow: ["#ffffff", "#f2f8ff", "#e3f0fc", "#ffffff", "#eef6ff", "#dcebfa"],
  clouds: ["#ffffff", "#f7f9fc", "#eef2f7", "#ffffff", "#f3f6fa", "#e8edf4"],
  confetti: ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#ff8c42"],
  stars: ["#ffd23f", "#ffc107", "#ffe082", "#ffb300", "#fff3b0", "#f9a825"],
  hearts: ["#e53950", "#ff6b8b", "#c2185b", "#ff8fab", "#d81b60", "#f06292"],
  sparkles: ["#ffffff", "#fff6d5", "#ffe9a8", "#ffffff", "#e8f4ff", "#fff0c2"],
  balloons: ["#e63946", "#ffb703", "#2a9df4", "#8ac926", "#9b5de5", "#ff70a6"],
  dots: ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#f4a261"],
  squares: ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#f4a261"],
  triangles: ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#f4a261"],
  rings: ["#ef476f", "#ffd166", "#06d6a0", "#118ab2", "#9b5de5", "#f4a261"],
  bubbles: ["#bfe6ff", "#d6f0ff", "#c9f2ec", "#e6dcff", "#ffe0f0", "#e0f7ff"],
  bokeh: ["#ffcf70", "#ff9e5e", "#ffe7a3", "#7fd1ff", "#ff7fae", "#fff1c9"],
  glow: ["#fff3b0", "#ffe08a", "#ffd166", "#fff8dc", "#ffe6a8", "#ffefc2"],
  fairy: ["#ffd36b", "#ff6b6b", "#6bc6ff", "#8cff8a", "#ffa94d", "#d98cff"],
};

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `hex` lighter (`f` > 0, towards white) or darker (towards black). */
export function shade(hex: string, f: number) {
  const to = f > 0 ? 255 : 0;
  return `#${rgb(hex).map((v) => Math.round(v + (to - v) * Math.abs(f)).toString(16).padStart(2, "0")).join("")}`;
}
const rgba = (hex: string, a: number) => `rgba(${rgb(hex).join(",")},${a})`;

/** Look `k`'s main colour: its own, or a shade of `mine`. */
export function stampColour(id: StampId, k: number, mine?: string) {
  return mine ? shade(mine, [0, 0.18, -0.15, 0.32, -0.28, 0.08][k % LOOKS]) : OWN[id][k % LOOKS];
}

/** Stamp `id`'s look `k`, upright, in a square `size` px across (the brush tip's canvas). */
export function stampCanvas(id: StampId, size: number, k: number, mine?: string) {
  const c = document.createElement("canvas");
  c.width = c.height = Math.max(1, Math.round(size));
  const g = c.getContext("2d")!;
  const s = c.width;
  const [m, r] = [s / 2, s * 0.44];
  const main = stampColour(id, k, mine);
  // Small differences between the looks besides colour (a leaf a bit thinner, a star a bit fatter).
  const v = [0, 0.6, 0.25, 0.85, 0.4, 0.1][k % LOOKS];
  g.translate(m, m);
  g.fillStyle = main;
  g.strokeStyle = main;
  g.lineCap = "round";
  g.lineJoin = "round";
  const circle = (x: number, y: number, rr: number) => {
    g.beginPath();
    g.arc(x, y, rr, 0, 2 * Math.PI);
    g.fill();
  };
  const glow = (rr: number, colour: string, core: number, edge: number) => {
    const f = g.createRadialGradient(0, 0, 0, 0, 0, rr);
    f.addColorStop(0, rgba(colour, core));
    f.addColorStop(0.35, rgba(colour, core * 0.75));
    f.addColorStop(1, rgba(colour, edge));
    g.fillStyle = f;
    circle(0, 0, rr);
  };
  switch (id) {
    case "leaves": {
      const w = r * (0.38 + 0.18 * v);
      g.beginPath();
      g.moveTo(0, r);
      g.quadraticCurveTo(w * 1.6, 0, 0, -r);
      g.quadraticCurveTo(-w * 1.6, 0, 0, r);
      g.fill();
      g.strokeStyle = shade(main, -0.35);
      g.lineWidth = Math.max(0.6, s * 0.025);
      g.beginPath();
      g.moveTo(0, r * 1.05);
      g.lineTo(0, -r * 0.8);
      g.stroke();
      break;
    }
    case "grass": {
      // A tuft of blades from the bottom middle, leaning a little either way.
      const blades = 4 + (k % 3);
      for (let i = 0; i < blades; i++) {
        const t = blades === 1 ? 0 : i / (blades - 1) - 0.5;
        const [lean, tall] = [t * r * 1.1 + (v - 0.5) * r * 0.3, r * (1.5 + 0.4 * Math.cos(i * 2.3 + v * 5))];
        const base = t * r * 0.35;
        g.fillStyle = i % 2 ? shade(main, 0.15) : main;
        g.beginPath();
        g.moveTo(base - s * 0.035, r);
        g.quadraticCurveTo(base + lean * 0.3, r - tall * 0.55, base + lean, r - tall);
        g.quadraticCurveTo(base + lean * 0.3 + s * 0.02, r - tall * 0.5, base + s * 0.035, r);
        g.fill();
      }
      break;
    }
    case "flowers": {
      const petals = 5 + (k % 2);
      for (let i = 0; i < petals; i++) {
        g.save();
        g.rotate((i / petals) * 2 * Math.PI + v);
        g.beginPath();
        g.ellipse(0, -r * 0.5, r * 0.26, r * 0.48, 0, 0, 2 * Math.PI);
        g.fill();
        g.restore();
      }
      g.fillStyle = mine ? shade(main, -0.4) : ["#f9a825", "#8d5a2b", "#fbc02d", "#ffd54f", "#6d4c41", "#ffeb3b"][k % LOOKS];
      circle(0, 0, r * 0.24);
      break;
    }
    case "snow": {
      // Six arms, each with a pair of branches.
      g.lineWidth = Math.max(0.8, s * 0.04);
      for (let i = 0; i < 6; i++) {
        g.save();
        g.rotate((i * Math.PI) / 3);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -r);
        for (const at of [0.45, 0.7]) {
          const b = r * (0.22 + 0.1 * v) * (1 - at * 0.4);
          g.moveTo(0, -r * at);
          g.lineTo(b, -r * at - b);
          g.moveTo(0, -r * at);
          g.lineTo(-b, -r * at - b);
        }
        g.stroke();
        g.restore();
      }
      break;
    }
    case "clouds": {
      // Puffs over a flat bottom, a little shade underneath.
      const puffs: [number, number, number][] = [[-0.55, 0.15, 0.36], [-0.15, -0.12, 0.48], [0.35, 0.02, 0.4], [0.62, 0.2, 0.26]];
      g.fillStyle = shade(main, -0.12);
      for (const [x, y, rr] of puffs) circle(x * r, (y + 0.08) * r, rr * r * (0.95 + 0.1 * v));
      g.fillStyle = main;
      for (const [x, y, rr] of puffs) circle(x * r, y * r, rr * r * (0.95 + 0.1 * v));
      break;
    }
    case "confetti": {
      if (k % 3 === 0) g.fillRect(-r * 0.5, -r * 0.22, r, r * 0.44);
      else if (k % 3 === 1) {
        // A curled ribbon.
        g.lineWidth = r * 0.22;
        g.beginPath();
        g.moveTo(-r * 0.7, 0);
        g.bezierCurveTo(-r * 0.3, -r * 0.7, r * 0.3, r * 0.7, r * 0.7, 0);
        g.stroke();
      } else circle(0, 0, r * 0.32);
      break;
    }
    case "stars": {
      const inner = 0.4 + 0.12 * v;
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const [a, rr] = [(i * Math.PI) / 5 - Math.PI / 2, i % 2 ? r * inner : r];
        g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      g.closePath();
      g.fill();
      break;
    }
    case "hearts": {
      const w = r * (0.95 + 0.1 * v);
      g.beginPath();
      g.moveTo(0, r * 0.85);
      g.bezierCurveTo(-w * 1.3, -r * 0.05, -w * 0.55, -r * 0.95, 0, -r * 0.38);
      g.bezierCurveTo(w * 0.55, -r * 0.95, w * 1.3, -r * 0.05, 0, r * 0.85);
      g.fill();
      break;
    }
    case "sparkles": {
      // A four-pointed twinkle with a soft glow behind it.
      glow(r * 0.7, main, 0.45, 0);
      g.fillStyle = main;
      const [long, thin] = [r * (0.85 + 0.15 * v), r * 0.12];
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        g.lineTo(Math.cos(a) * long, Math.sin(a) * long);
        g.lineTo(Math.cos(a + Math.PI / 4) * thin, Math.sin(a + Math.PI / 4) * thin);
      }
      g.closePath();
      g.fill();
      break;
    }
    case "balloons": {
      g.strokeStyle = mine ? shade(main, -0.45) : "#5f5f5f";
      g.lineWidth = Math.max(0.6, s * 0.012);
      g.beginPath();
      g.moveTo(0, r * 0.32);
      g.bezierCurveTo(r * 0.15, r * 0.55, -r * 0.15, r * 0.75, r * 0.05, r);
      g.stroke();
      g.beginPath();
      g.ellipse(0, -r * 0.3, r * 0.48, r * 0.6, 0, 0, 2 * Math.PI);
      g.fill();
      g.beginPath();
      g.moveTo(-r * 0.07, r * 0.36);
      g.lineTo(r * 0.07, r * 0.36);
      g.lineTo(0, r * 0.27);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.45)";
      g.beginPath();
      g.ellipse(-r * 0.18, -r * 0.5, r * 0.09, r * 0.17, -0.5, 0, 2 * Math.PI);
      g.fill();
      break;
    }
    case "dots":
      circle(0, 0, r * (0.75 + 0.25 * v));
      break;
    case "squares": {
      const h = r * (0.6 + 0.15 * v);
      g.fillRect(-h, -h, 2 * h, 2 * h);
      break;
    }
    case "triangles":
      g.beginPath();
      g.moveTo(0, -r * 0.85);
      g.lineTo(r * 0.8, r * 0.6);
      g.lineTo(-r * 0.8, r * 0.6);
      g.closePath();
      g.fill();
      break;
    case "rings":
      g.lineWidth = r * (0.16 + 0.1 * v);
      g.beginPath();
      g.arc(0, 0, r * 0.75, 0, 2 * Math.PI);
      g.stroke();
      break;
    case "bubbles": {
      const rr = r * (0.8 + 0.2 * v);
      g.fillStyle = rgba(main, 0.22);
      circle(0, 0, rr);
      g.strokeStyle = rgba(shade(main, 0.3), 0.85);
      g.lineWidth = Math.max(0.6, rr * 0.06);
      g.beginPath();
      g.arc(0, 0, rr, 0, 2 * Math.PI);
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.8)";
      g.beginPath();
      g.ellipse(-rr * 0.38, -rr * 0.4, rr * 0.16, rr * 0.09, -0.7, 0, 2 * Math.PI);
      g.fill();
      break;
    }
    case "bokeh": {
      // A see-through disc of light, brighter at its rim (as a lens draws one).
      const rr = r * (0.8 + 0.2 * v);
      g.fillStyle = rgba(main, 0.32);
      circle(0, 0, rr);
      g.strokeStyle = rgba(shade(main, 0.2), 0.45);
      g.lineWidth = Math.max(0.6, rr * 0.07);
      g.beginPath();
      g.arc(0, 0, rr * 0.96, 0, 2 * Math.PI);
      g.stroke();
      break;
    }
    case "glow":
      glow(r, main, 1, 0);
      g.fillStyle = shade(main, 0.6);
      circle(0, 0, r * 0.12);
      break;
    case "fairy":
      glow(r, main, 0.55, 0);
      g.fillStyle = shade(main, 0.55);
      circle(0, 0, r * 0.2);
      break;
  }
  return c;
}
