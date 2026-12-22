import { store, stored } from "./stored";

/**
 * The pixel pets that walk along the top of Home (PetBar.tsx): their pictures, how they move, and which ones are out.
 * Drawn here as letters, all facing right: F fur, S its shade, W light fur, D dark tips, E eye, N nose, P pink,
 * C collar, G bell, B beak and feet, Z a closed eye.
 */
export type PetKind = "cat" | "dog" | "fox" | "bunny" | "duck";
export type Pose = "walk0" | "walk1" | "walk2" | "walk3" | "sit" | "blink" | "sleep" | "jump";
type Palette = Record<string, string>;

const FACE = { P: "#f29aa8", N: "#e2647a", C: "#e11d3c", G: "#f7c948", D: "#2b2529", E: "#17171b", B: "#f08a24", Z: "#17171b" };
const coat = (F: string, S: string, W: string, more: Palette = {}): Palette => ({ ...FACE, F, S, W, ...more });

export const PETS: Record<PetKind, { name: string; colours: Record<string, Palette> }> = {
  cat: {
    name: "Cat",
    colours: {
      Black: coat("#4b4b57", "#383842", "#4b4b57", { E: "#ffd447" }),
      Orange: coat("#ee9a46", "#cf7628", "#fbe3c4"),
      White: coat("#f1eee8", "#cdc7bc", "#ffffff", { E: "#3f8fd6" }),
    },
  },
  dog: {
    name: "Dog",
    colours: {
      Brown: coat("#b67a48", "#7d4e2b", "#f3e2cc", { N: "#2b2529", C: "#2f8fe0" }),
      Golden: coat("#e6b566", "#c18a3b", "#fbeed2", { N: "#2b2529", C: "#2f8fe0" }),
      Grey: coat("#8f95a3", "#626878", "#eceef2", { N: "#2b2529", C: "#2f8fe0" }),
    },
  },
  fox: {
    name: "Fox",
    colours: {
      Red: coat("#e8743b", "#c45522", "#fdf0e2", { N: "#2b2529", D: "#4a2b22" }),
      Snow: coat("#dfe6ee", "#b3bfcd", "#ffffff", { N: "#2b2529", D: "#8d9aab" }),
      Silver: coat("#707687", "#525766", "#e6e8ee", { N: "#2b2529", D: "#30333d" }),
    },
  },
  bunny: {
    name: "Bunny",
    colours: {
      White: coat("#f1eee8", "#cfc8bc", "#ffffff"),
      Brown: coat("#b98d66", "#8f6845", "#f1e1cd"),
      Grey: coat("#9a9eab", "#737887", "#eceef2"),
    },
  },
  duck: {
    name: "Duck",
    colours: {
      Yellow: coat("#f9d44c", "#dba928", "#f9d44c"),
      White: coat("#f3f1ec", "#cfcac0", "#ffffff"),
      Brown: coat("#a57b52", "#7c5937", "#d9bd98"),
    },
  },
};
export const PET_KINDS = Object.keys(PETS) as PetKind[];

const HEADS: Record<PetKind, string[]> = {
  cat: [
    ".F......F.",
    ".FF....FF.",
    ".FPFFFFPF.",
    "FFFFFFFFFF",
    "FFFFFFFFFF",
    "FFFEFFFEFF",
    "FFFEFFFEFF",
    "FFPFFNFFPF",
    ".FFFFFFFF.",
  ],
  dog: [
    "..FFFFFF..",
    ".FFFFFFFF.",
    "SSFFFFFFSS",
    "SSFFFFFFSS",
    "SSFEFFFESS",
    "SSFEFFFESS",
    "SSFFWNNWSS",
    ".FFFWNNWF.",
    "..FFWWWW..",
  ],
  fox: [
    "D........D",
    "FD......DF",
    "FPF....FPF",
    "FFFFFFFFFF",
    "FFFFFFFFFF",
    "FFFEFFFEFF",
    "WFFEFFFEFW",
    "WWWWWNWWWW",
    "..WWWWWW..",
  ],
  bunny: [
    "..FF...FF.",
    "..FPF..FPF",
    "..FPF..FPF",
    "...FPF.FPF",
    "...FFF.FFF",
    ".FFFFFFFF.",
    "FFFFFFFFFF",
    "FFFEFFFEFF",
    "FFFEFFFEFF",
    "FFPFFNFFPF",
    ".FFFFFFFF.",
  ],
  duck: [
    "..FFFF...",
    ".FFFFFF..",
    ".FFFEFF..",
    ".FFFEFBBB",
    ".FFFFFBB.",
    ".FFFFFF..",
  ],
};

/** Behind the body's back end, bottom right corner at the body's top left. */
const TAILS: Record<Exclude<PetKind, "duck">, string[]> = {
  cat: ["FF...", ".FF..", "..F..", "..FF.", "...FF"],
  dog: [".FF..", ".FF..", "..FF.", "...FF"],
  fox: ["WWW....", "WWFF...", "FFFFF..", ".FFFFF.", "..FFFFF", "...FFFF"],
  bunny: [".WW", "WWW", ".WW"],
};

/** Width and height every picture is drawn in, and the row the feet stand on. */
export const PET_W = 24;
export const PET_H = 19;

type Grid = string[][];
const put = (grid: Grid, art: string[], x: number, y: number) =>
  art.forEach((row, j) => [...row].forEach((c, i) => c !== "." && grid[y + j]?.[x + i] !== undefined && (grid[y + j][x + i] = c)));
const block = (grid: Grid, c: string, x: number, y: number, w: number, h: number) => put(grid, Array.from({ length: h }, () => c.repeat(w)), x, y);

/** One picture of a pet, `PET_H` rows of `PET_W` letters. */
export function petPicture(kind: PetKind, pose: Pose): string[] {
  const grid: Grid = Array.from({ length: PET_H }, () => Array(PET_W).fill("."));
  const step = pose.startsWith("walk") ? Number(pose[4]) : 0;
  const walking = pose.startsWith("walk") || pose === "jump";
  const asleep = pose === "sleep";
  // The body rises a pixel as the legs pass each other.
  const up = walking && step % 2 === 1 ? 1 : 0;
  // Closed eyes: a short line where each eye's lower half was.
  const eyes = HEADS[kind].map((row) => row.includes("E")).lastIndexOf(true);
  const shut = (row: string, y: number) => (y === eyes ? row.replace(/FE/g, "ZZ") : row.replace(/E/g, "F"));
  const head = asleep || pose === "blink" ? HEADS[kind].map(shut) : HEADS[kind];
  if (kind === "duck") {
    const y = (asleep ? 11 : 9) - up;
    if (!asleep) {
      const [a, b] = pose === "jump" ? [6, 12] : [[7, 12], [8, 11], [11, 7], [11, 8]][walking ? step : 1];
      for (const [x, lift] of [[a, 0], [b, walking && step % 2 === 1 ? 1 : 0]]) {
        block(grid, "B", x, 16, 1, 2 - lift);
        block(grid, "B", x, 18 - lift, 3, 1);
      }
    }
    put(grid, ["F...........", "FF.....FFFFF", "FFFFFFFFFFFF", "FFSSSSSFFFFF", "FFFSSSSSFFFF", ".FFFSSSFFFF.", "..FFFFFFFF.."], 4, y);
    put(grid, head, 10, y - (asleep ? 3 : 5));
    return grid.map((row) => row.join(""));
  }
  const tail = TAILS[kind];
  const collar = kind === "cat" || kind === "dog";
  if (asleep) {
    // Curled up: a round back, the head down on the paws, the tail round the front.
    put(grid, [".....FFFFF....", "...FFFFFFFFF..", "..FFFFFFFFFFF.", ".FFFFFFFFFFFF.", ".FFFFFFFFFFFFF", "FFFFFFFFFFFFFF", "SSFFFFFFFFFFFF", ".SSSSSSSSSSSS."], 3, 11);
    if (kind === "fox") put(grid, ["..FFFFFFWW", ".FFFFFFWWW"], 3, 17);
    else if (kind === "bunny") put(grid, tail, 2, 13);
    put(grid, head, 12, PET_H - head.length);
    return grid.map((row) => row.join(""));
  }
  if (pose === "sit" || pose === "blink") {
    put(grid, ["....FFFF.", "...FFFFF.", "..FFFFFF.", ".FFFFFWWF", ".FFFFFWWF", "FFFFFFFWF", "FFFFFFFFF", "FFSFFSFFS", "SFFFFFFFF"], 7, 10);
    if (kind === "bunny") put(grid, tail, 5, 15);
    else put(grid, kind === "fox" ? ["WW....", "WWFF..", "FFFFF.", ".FFFFF", "..FFFF"] : ["FF...", "FF...", ".FFFF", "..FFF"], kind === "fox" ? 2 : 4, kind === "fox" ? 14 : 15);
    put(grid, head, 9, 11 - head.length);
    if (collar) put(grid, ["CCCGCC"], 11, 11);
    return grid.map((row) => row.join(""));
  }
  // Four legs, the far two in shade: near and far swing against each other.
  const swing = pose === "jump" ? [-2, 2] : [[2, -1], [0, 1], [-1, 2], [1, 0]][step];
  const dark = kind === "fox" ? "D" : "F";
  const legs: [string, number, number][] = [["S", 7, 1], ["S", 15, 1], [dark, 5, 0], [dark, 13, 0]];
  for (const [colour, x, far] of legs) {
    const front = x > 10;
    const lift = (far === 1 && step === 1) || (far === 0 && step === 3) ? 1 : 0;
    const shift = pose === "jump" ? (front ? 2 : -2) : swing[far];
    block(grid, colour, x + shift, 15, 2, 4 - lift);
  }
  put(grid, tail, 5 - tail[0].length + (kind === "bunny" ? 1 : 2), 11 - tail.length + (kind === "bunny" ? 4 : kind === "fox" ? 3 : 1) - up + (step === 2 && kind === "dog" ? -1 : 0));
  put(grid, [".FFFFFFFFFFF..", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", ".SSSSSSSSSSS.."], 4, 10 - up);
  if (kind === "dog" || kind === "fox") block(grid, "W", 13, 13 - up, 3, 2);
  put(grid, head, 12, 11 - head.length + 1 - up);
  if (collar) put(grid, ["CCCGCC"], 13, 12 - up);
  return grid.map((row) => row.join(""));
}

// --- How they move ---

export interface Pet {
  kind: PetKind;
  /** The left edge of its picture, in picture pixels along the bar. */
  x: number;
  /** 1 to the right, -1 to the left. */
  way: 1 | -1;
  doing: "walk" | "sit" | "sleep" | "jump";
  /** Steps left of what it's doing, and how many it has done. */
  left: number;
  done: number;
}

/** Steps a second: each moves a walking pet one pixel, but for every so many-th (its own pace, so two don't walk glued together). */
export const STEPS_A_SECOND = 9;
const PAUSE: Record<PetKind, number> = { cat: 4, dog: 7, fox: 12, bunny: 5, duck: 2 };
const JUMP = [2, 4, 5, 5, 4, 2, 0];
const between = (low: number, high: number, random: () => number) => Math.round(low + (high - low) * random());

export const newPet = (kind: PetKind, width: number, random = Math.random): Pet => ({ kind, x: between(0, Math.max(0, width - PET_W), random), way: random() < 0.5 ? 1 : -1, doing: "walk", left: between(30, 120, random), done: 0 });

/** Whether another pet rests where this one is: it walks on instead of sitting on top of it. */
export const crowded = (pet: Pet, pets: Pet[]) => pets.some((other) => other !== pet && other.doing !== "walk" && Math.abs(other.x - pet.x) < PET_W - 2);

/** The next step of a pet on a bar `width` pixels long. */
export function stepPet(pet: Pet, width: number, random = Math.random, noRoom = false): Pet {
  const most = Math.max(0, width - PET_W);
  if (pet.left <= 0 && pet.doing === "walk" && noRoom) return { ...pet, left: 12 };
  if (pet.left <= 0) {
    // After a nap or a jump it sits a moment; after sitting it walks on, now and then the other way, or naps.
    const next = pet.doing === "walk" ? "sit" : pet.doing === "sit" ? (random() < 0.2 ? "sleep" : "walk") : "sit";
    const left = next === "walk" ? between(40, 220, random) : next === "sleep" ? between(120, 260, random) : between(18, 60, random);
    return { ...pet, doing: next, left, done: 0, way: next === "walk" && random() < 0.4 ? (-pet.way as 1 | -1) : pet.way };
  }
  const on = { ...pet, left: pet.left - 1, done: pet.done + 1, x: Math.min(pet.x, most) };
  if (pet.doing !== "walk" || on.done % PAUSE[pet.kind] === 0) return on;
  const x = on.x + pet.way;
  return x < 0 || x > most ? { ...on, way: -pet.way as 1 | -1 } : { ...on, x };
}

export const startled = (pet: Pet): Pet => ({ ...pet, doing: "jump", left: JUMP.length, done: 0 });

/** What to draw: the picture, and how many pixels above the ground. */
export function poseOf(pet: Pet): { pose: Pose; lift: number } {
  if (pet.doing === "jump") return { pose: "jump", lift: JUMP[Math.min(pet.done, JUMP.length - 1)] };
  if (pet.doing === "sleep") return { pose: "sleep", lift: 0 };
  if (pet.doing === "sit") return { pose: pet.done % 24 > 21 ? "blink" : "sit", lift: 0 };
  // A bunny hops: up in the middle of each four steps.
  const step = pet.done % 4;
  if (pet.kind === "bunny") return { pose: step === 1 || step === 2 ? "jump" : "walk1", lift: [0, 2, 2, 0][step] };
  return { pose: `walk${step}` as Pose, lift: 0 };
}

// --- Which are out ---

export type PetChoice = Record<PetKind, { out: boolean; colour: string }>;
const KEY = "craftora.pets";

/** The kept choice; anything missing or unknown in it is as Craftora comes: the cat and the dog, in their first colours. */
export function readPets(text: string | null): PetChoice {
  let saved: Partial<Record<string, { out?: unknown; colour?: unknown }>> = {};
  try {
    saved = JSON.parse(text ?? "{}") ?? {};
  } catch {
    /* unreadable: as it comes */
  }
  return Object.fromEntries(
    PET_KINDS.map((kind) => {
      const { out, colour } = saved[kind] ?? {};
      const colours = Object.keys(PETS[kind].colours);
      return [kind, { out: typeof out === "boolean" ? out : kind === "cat" || kind === "dog", colour: colours.includes(String(colour)) ? String(colour) : colours[0] }];
    }),
  ) as PetChoice;
}
export const petsOut = () => readPets(stored(KEY));
export const keepPets = (choice: PetChoice) => store(KEY, JSON.stringify(choice));
