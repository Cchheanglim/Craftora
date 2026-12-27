import { store, stored } from "./stored";

/**
 * The seasons behind the pets on the top bar (PetBar.tsx), in the pets' pixels: hills, trees and a strip of ground that
 * run out before the buttons, and what drifts through the air. Hills are see-through, so they suit Dark, Light and glass.
 */
export type Season = "spring" | "summer" | "autumn" | "winter";
export const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];

export const seasonOf = (day: Date): Season => SEASONS[Math.floor(((day.getMonth() + 10) % 12) / 3)];

/** Puts a pixel down, or a column `tall` of them; colours are #rrggbb, or #rrggbbaa for see-through ones. */
type Dot = (x: number, y: number, colour: string, tall?: number) => void;
/** Fills a box; its place and sides can be parts of a pixel. */
type Box = (x: number, y: number, width: number, height: number, colour: string) => void;
type Art = string[];

const ROUND: Art = ["...LLLL...", "..LLLLMM..", ".LLLMLMMM.", "LLMLLMMMMD", "LLLMMMMDMD", ".LMMMDMMDD", ".MMDMMDDD.", "...DTTD...", "....TT....", "....TT....", "...TTTT..."];
const SMALL: Art = ["..LLL..", ".LLMMM.", "LLMMMMD", "LMMMDMD", ".MMDDD.", "...T...", "...T..."];
const FIR: Art = [".....L.....", "....LLM....", "...LMMMM...", "....LMM....", "...LMMMM...", "..LLMMMMM..", "...LMMMM...", "..LLMMMMM..", ".LLMMMMMMD.", "LLMMMMMMMDD", ".....T.....", ".....T....."];
const SMALL_FIR: Art = ["...L...", "..LMM..", ".LMMMM.", "..LMM..", ".LMMMM.", "LLMMMMD", "...T..."];
const SNOWMAN: Art = ["..KKKK..", "..KKKK..", ".KKKKKK.", "..WWWW..", "..WKWK..", "..WWWOO.", "..RRRR..", ".WWWRWW.", "WWWWWWWW", "WWWKWWWS", "WWWWWWSS", ".WWWSSS."];
const PRESENT: Art = [".YY.YY.", "..YYY..", "RRRYRRR", "YYYYYYY", "RRRYRRR", "RRRYRRR"];
const SNOW_PILE: Art = ["...WWW...", ".WWWWWWS.", "WWWWWWWSS"];
const PUMPKIN: Art = ["...G...", ".OOGOO.", "OOYOOOR", "OYOOOOR", "OOOOORR", ".OORRR."];
const MUSHROOM: Art = [".RRR.", "RWRRR", "RRRWR", "..S..", "..S.."];
const FLOWER: Art = [".P.", "PYP", ".P.", ".G."];
const SUNFLOWER: Art = [".YYY.", "YKKKY", "YKKKY", ".YYY.", "..G..", ".GG..", "..GG.", "..G.."];
const SUN: Art = ["...YYYY...", ".YYYYYYYY.", ".YYYYYYYY.", "YYYYYYYYYY", "YYYYYYYYYY", "YYYYYYYYYY", ".YYYYYYYY.", ".YYYYYYYY.", "...YYYY..."];
const CLOUD: Art = ["....CCCC.....", "..CCCCCCCC...", ".CCCCCCCCCCC.", "CCCCCCCCCCCCC"];

interface Look {
  hills: [string, string];
  /** The ground's top row, and the row under it. */
  ground: [string, string];
  /** Light, middle and dark leaves of each kind of tree. */
  trees: [Art, [string, string, string]][];
  /** Small things on the ground, and their colours. */
  things: [Art, Record<string, string>][];
  air: string[];
}
const TRUNK = "#6f4e37";
const LOOKS: Record<Season, Look> = {
  spring: {
    hills: ["#7fbf7a38", "#5fa86a4d"],
    ground: ["#7cc46a", "#4f9a4c"],
    trees: [[ROUND, ["#ffd3e0", "#f7a8c4", "#dc7fa3"]], [SMALL, ["#ffd3e0", "#f7a8c4", "#dc7fa3"]], [SMALL, ["#a8d97f", "#7cc05c", "#559a43"]]],
    things: [[FLOWER, { P: "#ff8fb3", Y: "#ffe07a", G: "#4f9a4c" }], [FLOWER, { P: "#f6f3ee", Y: "#ffc93c", G: "#4f9a4c" }], [FLOWER, { P: "#b79cf0", Y: "#ffe07a", G: "#4f9a4c" }]],
    air: ["#ffc2d6", "#f7a8c4"],
  },
  summer: {
    hills: ["#4fa86a38", "#3d94584d"],
    ground: ["#64b84f", "#3f8f3d"],
    trees: [[ROUND, ["#86cf5e", "#56a845", "#397d36"]], [SMALL, ["#86cf5e", "#56a845", "#397d36"]]],
    things: [[SUNFLOWER, { Y: "#ffcb2e", K: "#6b4423", G: "#4a9a3f" }], [FLOWER, { P: "#ff7a59", Y: "#ffe07a", G: "#3f8f3d" }]],
    air: ["#ffd447", "#7cc8ff", "#ff9a5c"],
  },
  autumn: {
    hills: ["#c98a4a38", "#b36f3a4d"],
    ground: ["#c08a3e", "#8f6230"],
    trees: [[ROUND, ["#ffb347", "#ec7f2c", "#bd5420"]], [ROUND, ["#f08a5a", "#d2502f", "#98341f"]], [SMALL, ["#ffd35c", "#eaa92b", "#b87b1c"]]],
    things: [[PUMPKIN, { O: "#f2832a", R: "#c65d18", Y: "#ffb563", G: "#5c7a34" }], [MUSHROOM, { R: "#d1432f", W: "#fbeee0", S: "#e8d5bd" }]],
    air: ["#f0892f", "#d2502f", "#f5b83d"],
  },
  winter: {
    hills: ["#a9c4e038", "#c7d8ea4d"],
    ground: ["#f2f7fc", "#c5d5e6"],
    trees: [[FIR, ["#f2f7fc", "#4f8f7f", "#2f6358"]], [SMALL_FIR, ["#f2f7fc", "#4f8f7f", "#2f6358"]], [FIR, ["#f2f7fc", "#3f7d86", "#285560"]]],
    things: [[SNOWMAN, { K: "#2b2b33", W: "#ffffff", S: "#c5d5e6", O: "#f2832a", R: "#e11d3c" }], [PRESENT, { R: "#e11d3c", Y: "#ffd447" }], [PRESENT, { R: "#3a8fd6", Y: "#f2f7fc" }], [SNOW_PILE, { W: "#f2f7fc", S: "#c5d5e6" }]],
    air: ["#ffffff", "#dbe8f5"],
  },
};

/** The same place every time for the same number (0-1): a scene doesn't change as the window is resized. */
const chance = (n: number) => {
  const v = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};
const put = (dot: Dot, art: Art, colours: Record<string, string>, x: number, y: number) =>
  art.forEach((row, j) => [...row].forEach((c, i) => c !== "." && dot(x + i, y + j, colours[c])));

/** What stands still: hills, trees and ground on a bar `width` × `height` pixels; `between` buttons it runs out at both ends. */
export function drawSeason(season: Season, width: number, height: number, dot: Dot, between = false) {
  const look = LOOKS[season];
  // Everything gets lower towards the right end (and the left one, between buttons), so nothing is cut off there.
  const room = (x: number) => Math.min(width - x, between ? x : width);
  const end = (x: number) => Math.min(1, room(x) / 46);
  if (season === "summer") put(dot, SUN, { Y: "#ffd447" }, 26, 1);
  if (season === "summer" || season === "spring") for (let x = 90, i = 0; x < width - 40; x += 130 + Math.round(90 * chance(i++))) put(dot, CLOUD, { C: "#c9d8e855" }, x, 1 + Math.round(3 * chance(i + 40)));
  look.hills.forEach((colour, near) => {
    for (let x = 0; x < width; x++) {
      const wave = Math.sin(x / (near ? 23 : 37) + near * 2) + 0.6 * Math.sin(x / (near ? 11 : 17) + 1);
      const top = Math.round(height - 2 - ((near ? 4 : 8) + wave * (near ? 2 : 3)) * end(x));
      // A column at a time: pixel by pixel they were most of the drawing, a visible pause on a slow PC.
      if (top < height - 2) dot(x, top, colour, height - 2 - top);
    }
  });
  for (let x = between ? 24 : 6, i = 0; x < width - 34; i++) {
    if (chance(i) < 0.62) {
      const [art, [L, M, D]] = look.trees[Math.floor(chance(i + 100) * look.trees.length)];
      put(dot, art, { L, M, D, T: TRUNK }, x, height - 2 - art.length);
      x += art[0].length;
    } else {
      const [art, colours] = look.things[Math.floor(chance(i + 200) * look.things.length)];
      put(dot, art, colours, x, height - 2 - art.length);
      x += art[0].length;
    }
    x += 5 + Math.round(26 * chance(i + 300));
  }
  for (let x = 0; x < width; x++) {
    // It thins out pixel by pixel at the end.
    if (chance(x + 900) > room(x) / 36) continue;
    dot(x, height - 2, look.ground[0]);
    dot(x, height - 1, look.ground[1]);
    // Blades, or the snow's bumps.
    if (chance(x + 500) < (season === "winter" ? 0.3 : 0.2)) dot(x, height - 3, look.ground[0]);
  }
}

/** What drifts through the air at `step` (parts of a step glide in between): petals, butterflies, leaves or snow. */
export function drawAir(season: Season, width: number, height: number, step: number, box: Box) {
  const { air } = LOOKS[season];
  if (season === "summer") {
    // Butterflies: two wings that open and close.
    for (let i = 0; i < Math.ceil(width / 170); i++) {
      const x = ((chance(i) * width + step * (0.25 + 0.2 * chance(i + 9))) % (width + 20)) - 10;
      const y = height * 0.4 + 5 * Math.sin(step / 11 + i * 2) + 2 * Math.sin(step / 4 + i);
      const colour = air[i % air.length];
      const open = 0.5 + 0.5 * Math.cos(((step + i) * Math.PI) / 2);
      box(x + 1 - open, y, open, 2, colour);
      box(x + 2, y, open, 2, colour);
      // Closed, they stand up over the body.
      box(x + 1, y - 1 + open, 1, 1 - open, colour);
      box(x + 1, y, 1, 2, "#3a2f2a");
    }
    return;
  }
  const snow = season === "winter";
  const many = Math.ceil(width / (snow ? 9 : 26));
  for (let i = 0; i < many; i++) {
    const speed = (snow ? 0.22 : 0.16) + 0.2 * chance(i + 60);
    // In from just outside and out again, so none pops up on the bar.
    const y = ((chance(i + 20) * height + step * speed) % (height + 4)) - 3;
    const x = ((chance(i) * width + step * (snow ? 0.08 : 0.22)) % (width + 10)) - 5 + 2.5 * Math.sin(step / 9 + i);
    const colour = air[i % air.length];
    box(x, y, 1, 1, colour);
    if (!snow) box(x + 1, y + 0.5 - 0.5 * Math.cos(((step + i * 5) * Math.PI) / 5), 1, 1, colour);
  }
}

/** The picked season: "date" follows the calendar, "none" leaves the bar plain. */
export type SeasonChoice = Season | "date" | "none";
export const SEASON_CHOICES: [SeasonChoice, string][] = [["date", "By date"], ["spring", "Spring"], ["summer", "Summer"], ["autumn", "Autumn"], ["winter", "Winter"], ["none", "None"]];
const KEY = "craftora.petSeason";
export const readSeason = (text: string | null): SeasonChoice => SEASON_CHOICES.find(([id]) => id === text)?.[0] ?? "date";
export const pickedSeason = () => readSeason(stored(KEY));
export const keepSeason = (choice: SeasonChoice) => store(KEY, choice);
export const seasonShown = (choice: SeasonChoice, day = new Date()): Season | null => (choice === "none" ? null : choice === "date" ? seasonOf(day) : choice);
