import { store, stored } from "./stored";

/**
 * The pixel pets that walk along the top bar (PetBar.tsx): their pictures, how they move, and which ones are out. What
 * they do with what they're given is in petPlay.ts.
 * Drawn here as letters, all facing right: F fur, S its shade, W light fur, D dark tips, E eye, N nose, P pink,
 * C collar, G bell, B beak and feet, Z a closed eye.
 */
export type PetKind = "cat" | "dog" | "fox" | "bunny" | "duck";
export const POSES = ["walk0", "walk1", "walk2", "walk3", "run0", "run1", "jump", "sit", "blink", "wag", "paw", "sleep", "breathe", "bow", "eat0", "eat1", "dig0", "dig1", "crouch", "flap0", "flap1"] as const;
export type Pose = (typeof POSES)[number];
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

export const HEADS: Record<PetKind, string[]> = {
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
    ".FF..FF.",
    ".FP..PF.",
    ".FP..PF.",
    ".FP..PF.",
    ".FP..PF.",
    ".FFFFFF.",
    "FFFFFFFF",
    "FFEFFFEF",
    "FFEFFFEF",
    "FPFFNFFP",
    ".FFWWWF.",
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

/** The bunny's own body (the others share theirs: long, on four straight legs, it looked like a hippo): a round back on big
 *  back legs, kept round as it hops up and comes down (stretched out it looked like a cat), its ears down as it sleeps. */
const BUNNY = {
  napping: [".SSSSS......", "SPPPPSSS....", ".SSSSPPSFFF.", "...FFFFFFFFF", "....FFFFFFFF", "....FFEFFFEF", "....FFEFFFEF", "....FPFFNFFP", ".....FFWWWF."],
  crouched: ["....FFFFF....", "..FFFFFFFFF..", ".FFFFFFFFFFF.", ".FFFSSSFFFFF.", "FFFSFFFSFFFF.", "FFSFFFFFSFFF.", "FFSFFFFFSFFF.", "FFSFFFFFSFFF.", ".FFFFFFFSSFF.", ".SFFFFFFFSFFF"],
  rising: [".......FFFFF.", "....FFFFFFFFF", "..FFFFFFFFFFF", ".FFFSSSFFFFFF", "FFFSFFFSFFFFF", "FFSFFFFFSFSFF", "FFSFFFFFS.FFF", ".FFFFFFS.....", ".SFFFS.......", "FFFF........."],
  falling: ["....FFFFF....", "..FFFFFFFFF..", ".FFFFFFFFFFF.", "FFFSSSFFFFFFF", "FFSFFFSFFFFFF", "FFSFFFFSFFFFF", ".FFFFFFFSFFSF", "..SFFFFFF.FSF", "....SFFFF.FFF"],
  upright: ["...FFFFF....", "..FFFFFFF...", ".FFFFFWWFF..", ".FFFFFWWWF..", "FFFSSFFWWF..", "FFSFFSFWWF..", "FFSFFFSFWF..", "FFSFFFSFFF..", ".FFFFFFFFFF.", ".SFFFFFFSFFF"],
};

/** Behind the body's back end, bottom right corner at the body's top left. */
const TAILS: Record<PetKind, string[]> = {
  cat: ["FF...", ".FF..", "..F..", "..FF.", "...FF"],
  dog: [".FF..", ".FF..", "..FF.", "...FF"],
  fox: ["WWW....", "WWFF...", "FFFFF..", ".FFFFF.", "..FFFFF", "...FFFF"],
  bunny: [".WW.", "WWWW", "WWWW", ".WW."],
  duck: [],
};

/** Width and height every picture is drawn in, and the row the feet stand on. */
export const PET_W = 24;
export const PET_H = 19;

type Grid = string[][];
const put = (grid: Grid, art: string[], x: number, y: number) =>
  art.forEach((row, j) => [...row].forEach((c, i) => c !== "." && grid[y + j]?.[x + i] !== undefined && (grid[y + j][x + i] = c)));
const block = (grid: Grid, c: string, x: number, y: number, w: number, h: number) => put(grid, Array.from({ length: h }, () => c.repeat(w)), x, y);

/** How a standing animal holds itself: the body's rise, the head's shift, and each leg's (back near, back far, front near, front far). */
interface Stance {
  up?: number;
  head?: [number, number];
  legs?: [number, number, number, number];
  /** Pixels each leg is off the ground. */
  off?: [number, number, number, number];
}
const STANCES: Partial<Record<Pose, Stance>> = {
  walk0: { legs: [2, -1, 2, -1] },
  walk1: { up: 1, legs: [0, 1, 0, 1], off: [0, 1, 0, 1] },
  walk2: { legs: [-1, 2, -1, 2] },
  walk3: { up: 1, legs: [1, 0, 1, 0], off: [1, 0, 1, 0] },
  run0: { up: 1, legs: [-3, -2, 3, 2], off: [1, 1, 1, 1] },
  run1: { legs: [3, 2, -2, -3] },
  jump: { legs: [-2, -2, 2, 2] },
  eat0: { head: [1, 5], legs: [0, 1, 0, 1] },
  eat1: { head: [1, 4], legs: [0, 1, 0, 1] },
  dig0: { head: [1, 4], legs: [0, 1, 3, 0] },
  dig1: { head: [1, 5], legs: [0, 1, 0, 3], off: [0, 0, 1, 0] },
  crouch: { up: -2, head: [1, 1], legs: [-1, 0, 1, 2] },
};

/** One picture of a pet, `PET_H` rows of `PET_W` letters. */
export function petPicture(kind: PetKind, pose: Pose): string[] {
  const grid: Grid = Array.from({ length: PET_H }, () => Array(PET_W).fill("."));
  const asleep = pose === "sleep" || pose === "breathe";
  const art = kind !== "bunny" ? HEADS[kind] : asleep ? BUNNY.napping : HEADS.bunny;
  // Closed eyes: a short line where each eye's lower half was.
  const eyes = art.map((row) => row.includes("E")).lastIndexOf(true);
  const shut = (row: string, y: number) => (y === eyes ? row.replace(/FE/g, "ZZ") : row.replace(/E/g, "F"));
  const head = asleep || pose === "blink" || pose === "bow" ? art.map(shut) : art;
  if (kind === "duck") drawDuck(grid, pose, head);
  else if (kind === "bunny") drawBunny(grid, pose, head);
  else if (asleep) drawCurled(grid, kind, head, pose === "breathe");
  else if (pose === "sit" || pose === "blink" || pose === "wag" || pose === "paw") drawSitting(grid, kind, pose, head);
  else if (pose === "bow") drawBow(grid, kind, head);
  else drawStanding(grid, kind, STANCES[pose] ?? {}, head, pose);
  return grid.map((row) => row.join(""));
}

type FourLegged = Exclude<PetKind, "duck" | "bunny">;
const hasCollar = (kind: FourLegged) => kind === "cat" || kind === "dog";

function drawStanding(grid: Grid, kind: FourLegged, { up = 0, head: [hx, hy] = [0, 0], legs = [0, 1, 0, 1], off = [0, 0, 0, 0] }: Stance, head: string[], pose: Pose) {
  // The far two legs first, in shade.
  const near = kind === "fox" ? "D" : "F";
  for (const [i, colour, x] of [[1, "S", 6], [3, "S", 14], [0, near, 5], [2, near, 13]] as const) block(grid, colour, x + legs[i], 15 - Math.min(up, 0), 2, 4 + Math.min(up, 0) - off[i]);
  const tail = TAILS[kind];
  // A dog's tail wags as it walks and digs.
  const wag = kind === "dog" && (pose === "walk2" || pose === "dig1") ? -1 : 0;
  put(grid, tail, 7 - tail[0].length, 11 - tail.length + (kind === "fox" ? 3 : 1) - up + wag);
  put(grid, [".FFFFFFFFFFF..", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", "FFFFFFFFFFFFF.", ".SSSSSSSSSSS.."], 4, 10 - up);
  if (kind === "dog" || kind === "fox") block(grid, "W", 13, 13 - up, 3, 2);
  // Head down: the collar shows as a band behind it.
  if (hasCollar(kind) && hy > 2) block(grid, "C", 12, 10 - up, 1, 5);
  put(grid, head, 12 + hx, 12 - head.length - up + hy);
  if (hasCollar(kind) && hy <= 2) put(grid, ["CCCGCC"], 13 + hx, 12 - up + hy);
}

/** Curled up: a round back, a pixel higher as it breathes in, the head down on the paws. */
function drawCurled(grid: Grid, kind: FourLegged, head: string[], breathing: boolean) {
  if (breathing) put(grid, [".....FFFFF...."], 3, 10);
  put(grid, [".....FFFFF....", "...FFFFFFFFF..", "..FFFFFFFFFFF.", ".FFFFFFFFFFFF.", ".FFFFFFFFFFFFF", "FFFFFFFFFFFFFF", "SSFFFFFFFFFFFF", ".SSSSSSSSSSSS."], 3, 11);
  if (kind === "fox") put(grid, ["..FFFFFFWW", ".FFFFFFWWW"], 3, 17);
  put(grid, head, 12, PET_H - head.length);
}

function drawSitting(grid: Grid, kind: FourLegged, pose: Pose, head: string[]) {
  const body = ["....FFFF.", "...FFFFF.", "..FFFFFF.", ".FFFFFWWF", ".FFFFFWWF", "FFFFFFFWF", "FFFFFFFFF", "FFSFFSFFS", "SFFFFFFFF"];
  put(grid, kind === "cat" ? body.map((row) => row.replace(/W/g, "F")) : body, 7, 10);
  const up = pose === "wag" ? 1 : 0;
  if (kind === "fox") put(grid, ["WW....", "WWFF..", "FFFFF.", ".FFFFF", "..FFFF"], 2, 14 - up);
  else put(grid, up ? ["FF....", "FFF...", "..FFFF", "...FFF"] : ["FF...", "FF...", ".FFFF", "..FFF"], up ? 3 : 4, 15 - up);
  // One front paw out, to play.
  if (pose === "paw") block(grid, "F", 15, 13, 5, 2);
  put(grid, head, 9, 11 - head.length);
  if (hasCollar(kind)) put(grid, ["CCCGCC"], 11, 11);
}

/** A stretch after a nap: the front down and the paws far out, the back up. */
function drawBow(grid: Grid, kind: FourLegged, head: string[]) {
  const tail = TAILS[kind];
  put(grid, tail, 6 - tail[0].length, 11 - tail.length);
  block(grid, "S", 7, 14, 2, 5);
  block(grid, kind === "fox" ? "D" : "F", 5, 14, 2, 5);
  for (let x = 4; x < 16; x++) block(grid, "F", x, 9 + Math.floor((x - 3) / 2.6), 1, 5);
  block(grid, "S", 13, 18, 10, 1);
  block(grid, "F", 14, 17, 9, 1);
  put(grid, head, 11, 18 - head.length);
}

function drawBunny(grid: Grid, pose: Pose, head: string[]) {
  const tail = (x: number, y: number) => put(grid, TAILS.bunny, x, y);
  if (pose === "sleep" || pose === "breathe") {
    drawCurled(grid, "cat", [], pose === "breathe");
    tail(1, 13);
    return put(grid, head, 11, PET_H - head.length);
  }
  if (pose === "jump" || pose === "run0") {
    const up = pose === "jump";
    tail(up ? 1 : 0, up ? 12 : 10);
    put(grid, up ? BUNNY.rising : BUNNY.falling, 3, up ? 8 : 9);
    return put(grid, head, up ? 13 : 12, up ? 0 : 1);
  }
  if (pose === "sit" || pose === "blink" || pose === "wag" || pose === "paw") {
    // It wiggles its tail.
    tail(pose === "wag" ? 3 : 4, 14);
    put(grid, BUNNY.upright, 6, 9);
    if (pose === "paw") block(grid, "F", 14, 13, 5, 2);
    return put(grid, head, 9, 0);
  }
  const low = { eat0: 6, eat1: 5, bow: 7, crouch: 4, dig0: 4, dig1: 5 }[pose as string] ?? 0;
  tail(1, 12);
  put(grid, BUNNY.crouched, 3, 9);
  // A stretch after a nap: the front paws far out.
  if (pose === "bow") block(grid, "S", 14, 18, 9, 1);
  put(grid, head, low ? 14 : 12, low + (pose === "walk1" || pose === "walk3" ? 0 : 1));
}

function drawDuck(grid: Grid, pose: Pose, head: string[]) {
  const asleep = pose === "sleep" || pose === "breathe";
  const flap = pose === "flap0" || pose === "flap1" || pose === "jump";
  const step = pose === "run0" ? 1 : pose === "run1" ? 3 : pose.startsWith("walk") ? Number(pose[4]) : -1;
  const y = (asleep ? 11 : 9) - (step % 2 === 1 ? 1 : 0);
  if (!asleep) {
    const [a, b] = pose === "jump" ? [6, 12] : step < 0 ? [8, 11] : [[7, 12], [8, 11], [11, 7], [11, 8]][step];
    for (const [x, off] of [[a, 0], [b, step % 2 === 1 ? 1 : 0]]) {
      block(grid, "B", x, 16, 1, 2 - off);
      block(grid, "B", x, 18 - off, 3, 1);
    }
  }
  const wing = flap ? ["F...........", "FF.....FFFFF", "FFFFFFFFFFFF", "FFFFFFFFFFFF", "FFFFFFFFFFFF", ".FFFFFFFFFF.", "..FFFFFFFF.."] : ["F...........", "FF.....FFFFF", "FFFFFFFFFFFF", "FFSSSSSFFFFF", "FFFSSSSSFFFF", ".FFFSSSFFFF.", "..FFFFFFFF.."];
  put(grid, wing, 4, y);
  if (pose === "wag") put(grid, ["F", "F"], 4, y - 2);
  if (pose === "flap0" || pose === "jump") put(grid, ["SS....", "SSSS..", ".SSSSS", "..SSSS", "...SSS"], 4, y - 3);
  if (pose === "flap1") put(grid, ["..SSSS", ".SSSSS", "SSSS..", "SS...."], 4, y + 3);
  const down = pose === "eat0" ? 6 : pose === "eat1" ? 4 : 0;
  put(grid, head, 10 + (down ? 3 : 0), y - (asleep ? (pose === "breathe" ? 4 : 3) : 5) + down);
}

// --- How they move ---

/** Everything a pet does. By itself, all but the jump; on clicks, one after another (`CLICKS`). `trick` is its own: yarn, digging, a pounce, a spin, quacking. */
export const DOINGS = ["walk", "run", "sit", "look", "sleep", "stretch", "eat", "dance", "trick", "jump"] as const;
export type Doing = (typeof DOINGS)[number];

export interface Pet {
  kind: PetKind;
  /** The left edge of its picture, in picture pixels along the bar. */
  x: number;
  /** 1 to the right, -1 to the left. */
  way: 1 | -1;
  doing: Doing;
  /** Steps left of what it's doing, and how many it has done. */
  left: number;
  done: number;
  /** How often it was clicked, and steps left of the heart that shows for it. */
  clicks: number;
  heart: number;
  /** Pixels above the ground: let go of in the air, it falls. */
  up?: number;
  /** Carried by the pointer (PetBar draws it there). */
  held?: boolean;
  /** The food it was given (its favourite when absent), and whether it sleeps on a cushion. */
  food?: GiftKind;
  bed?: boolean;
}

/** Steps a second: each moves a walking pet one pixel, but for every so many-th (its own pace, so two don't walk glued together). */
export const STEPS_A_SECOND = 9;
const PAUSE: Record<Exclude<PetKind, "bunny">, number> = { cat: 4, dog: 7, fox: 12, duck: 2 };
/** The bunny's hops, step by step above the ground: it only gets further in the air. */
const HOPS = { walk: [0, 0, 0, 2, 4, 5, 4, 2], run: [0, 3, 5, 5, 3] };
const hop = (doing: "walk" | "run", done: number) => HOPS[doing][done % HOPS[doing].length];
/** How high above the ground, step by step. */
const JUMP = [2, 3, 4, 4, 3, 2, 0];
/** The fox crouches and wiggles, leaps, and lands nose down. */
const POUNCE = { crouch: 14, leap: [1, 2, 3, 4, 4, 3, 2, 1], land: 10 };
/** Steps each thing takes: fewest and most. */
const TAKES: Record<Doing, [number, number]> = { walk: [40, 200], run: [24, 70], sit: [18, 60], look: [28, 40], sleep: [120, 260], stretch: [12, 16], eat: [32, 56], dance: [40, 72], trick: [40, 64], jump: [JUMP.length, JUMP.length] };
/** What each click brings, in turn, so all of it is seen. */
const CLICKS: Doing[] = ["jump", "trick", "dance", "eat", "run", "stretch", "look"];
const RESTS: Doing[] = ["sit", "sit", "look", "eat", "eat", "dance", "trick", "trick", "sleep"];
const moving = (doing: Doing) => doing === "walk" || doing === "run";
const between = (low: number, high: number, random: () => number) => Math.round(low + (high - low) * random());

export const newPet = (kind: PetKind, width: number, random = Math.random): Pet => ({ kind, x: between(0, Math.max(0, width - PET_W), random), way: random() < 0.5 ? 1 : -1, doing: "walk", left: between(20, 90, random), done: 0, clicks: 0, heart: 0 });

/** Whether another pet rests where this one is: it goes on instead of sitting on top of it. */
export const crowded = (pet: Pet, pets: Pet[]) => pets.some((other) => other !== pet && !moving(other.doing) && Math.abs(other.x - pet.x) < PET_W - 2);

/** What a pet does after `doing`: something at rest after moving, and off again after that (a stretch first, after a nap). */
function nextDoing({ kind, doing }: Pet, random: () => number): Doing {
  if (moving(doing)) return RESTS[Math.min(RESTS.length - 1, Math.floor(random() * RESTS.length))];
  if (doing === "sleep") return kind === "duck" ? "look" : "stretch";
  if (doing === "jump") return "sit";
  return random() < 0.3 ? "run" : "walk";
}

export function begin(pet: Pet, doing: Doing, random: () => number): Pet {
  const pounce = doing === "trick" && pet.kind === "fox";
  return { ...pet, doing, left: pounce ? POUNCE.crouch + POUNCE.leap.length + POUNCE.land : between(...TAKES[doing], random), done: 0, food: undefined, bed: undefined };
}

/** The next step of a pet on a bar `width` pixels long. */
export function stepPet(pet: Pet, width: number, random = Math.random, noRoom = false): Pet {
  const most = Math.max(0, width - PET_W);
  if (pet.left <= 0) {
    if (moving(pet.doing) && noRoom) return { ...pet, left: 12 };
    // Given its favourite: happy about it.
    if (pet.food && GIFTS[pet.food].likes === pet.kind) return { ...begin(pet, "dance", random), heart: 27 };
    const next = begin(pet, nextDoing(pet, random), random);
    return moving(next.doing) && random() < 0.4 ? { ...next, way: -pet.way as 1 | -1 } : next;
  }
  const on = { ...pet, left: pet.left - 1, done: pet.done + 1, heart: Math.max(0, pet.heart - 1), x: Math.min(pet.x, most) };
  const leaping = pet.doing === "trick" && pet.kind === "fox" && on.done > POUNCE.crouch && on.done <= POUNCE.crouch + POUNCE.leap.length;
  const hops = pet.kind === "bunny" && (pet.doing === "walk" || pet.doing === "run") ? (hop(pet.doing, on.done) ? (pet.doing === "run" ? 3 : 2) : 0) : undefined;
  const far = hops ?? (pet.doing === "run" || leaping ? 2 : pet.doing === "walk" && pet.kind !== "bunny" && on.done % PAUSE[pet.kind] !== 0 ? 1 : 0);
  if (!far) return on;
  const x = on.x + pet.way * far;
  if (x >= 0 && x <= most) return { ...on, x };
  // The end of the bar: back the other way (a leap just stops there).
  return { ...on, x: Math.max(0, Math.min(most, x)), way: leaping ? pet.way : (-pet.way as 1 | -1) };
}

/** A click: the next of its `CLICKS`, with a heart (a duck doesn't stretch). */
export function clicked(pet: Pet, random = Math.random): Pet {
  const all = CLICKS.filter((doing) => doing !== "stretch" || pet.kind !== "duck");
  return { ...begin(pet, all[pet.clicks % all.length], random), clicks: pet.clicks + 1, heart: 9 };
}

/** Small things a pet plays with, drawn in front of it as it looks right; `upright` ones (letters) aren't mirrored. */
export interface Thing {
  art: string[];
  colours: Record<string, string>;
  x: number;
  y: number;
  upright?: boolean;
}
export type GiftKind = "fish" | "bone" | "strawberry" | "carrot" | "bread" | "ball" | "cushion";
/** What they can be given: `likes` = whose favourite food it is. */
export const GIFTS: Record<GiftKind, Pick<Thing, "art" | "colours"> & { name: string; likes?: PetKind }> = {
  fish: { name: "Fish", likes: "cat", art: ["B...BBB..", "BB.BBBEB.", ".BBBBBBBB", "BB.BBBBB.", "B...BBB.."], colours: { B: "#6fb2e8", E: "#17171b" } },
  bone: { name: "Bone", likes: "dog", art: ["WW...WW", "WWWWWWW", "WWWWWWW", "WW...WW"], colours: { W: "#f1eadc" } },
  strawberry: { name: "Strawberry", likes: "fox", art: ["..G..", ".RRR.", "RRRRR", "RRRRR", ".RRR."], colours: { G: "#5fa84c", R: "#d8344c" } },
  carrot: { name: "Carrot", likes: "bunny", art: ["......G", "....OGG", "..OOOO.", "OOOOO..", "OO....."], colours: { O: "#f2832a", G: "#5fa84c" } },
  bread: { name: "Bread", likes: "duck", art: [".BBBB.", "BWWWWB", "BWWWWB", ".BBBB."], colours: { B: "#c98a4a", W: "#f3dcb4" } },
  ball: { name: "Ball", art: ["..RRR..", ".RRRWW.", "RRRWWWW", "BRRWWYY", "BBBWYYY", ".BBYYY.", "..BYY.."], colours: { R: "#e8485c", W: "#f6f3ee", B: "#3a8fd6", Y: "#ffcb2e" } },
  cushion: { name: "Cushion", art: ["..PPPPPPPPPPPPPPPPPP..", ".PLLLLLLLLLLLLLLLLLLP.", "PLLLLLLLLLLLLLLLLLLLLP", ".PPPPPPPPPPPPPPPPPPPP."], colours: { P: "#7a5cc0", L: "#a98be8" } },
};
const FAVOURITE = Object.fromEntries(Object.entries(GIFTS).flatMap(([gift, { likes }]) => (likes ? [[likes, gift]] : []))) as Record<PetKind, GiftKind>;
const HEART: Pick<Thing, "art" | "colours"> = { art: [".H.H.", "HHHHH", "HHHHH", ".HHH.", "..H.."], colours: { H: "#ff4d6a" } };
const ZED: Pick<Thing, "art" | "colours"> = { art: ["ZZZZ", "..Z.", ".Z..", "ZZZZ"], colours: { Z: "#9aa0ad" } };
const NOTES = ["#ffd447", "#7cc8ff", "#ff8fb3"].map((N) => ({ art: [".NNN", ".N.N", ".N.N", "NN.N", "N.NN"], colours: { N } }));
const YARN: Pick<Thing, "art" | "colours">[] = [[".YYY.", "YDYYY", "YYDDY", "YDYYD", ".YYY."], [".YYY.", "YYDYY", "DYYDY", "YDYDY", ".YYY."]].map((art) => ({ art, colours: { Y: "#f0637c", D: "#b83a55" } }));
const QUACK: Pick<Thing, "art" | "colours"> = { art: ["..Q", "QQ.", "...", "QQ.", "..Q"], colours: { Q: "#ffd447" } };

/** What to draw: the picture, how many pixels above the ground, whether it's turned round for a moment, and its things. */
export function poseOf(pet: Pet): Shown {
  const shown = doingOf(pet);
  // The heart for a click first; a dance's notes come after it.
  if (!pet.heart || pet.doing === "sleep") return shown;
  return { ...shown, things: [...(pet.doing === "dance" ? [] : (shown.things ?? [])), { ...HEART, x: PET_W - 1, y: 2 }] };
}
interface Shown {
  pose: Pose;
  lift: number;
  turned?: boolean;
  things?: Thing[];
}

function doingOf({ kind, doing, done, left, up, food, bed }: Pet): Shown {
  if (up) return { pose: kind === "duck" ? (done % 2 ? "flap1" : "flap0") : "jump", lift: up };
  const step = done % 4;
  const beat = Math.floor(done / 2);
  if (kind === "bunny" && (doing === "walk" || doing === "run")) {
    const now = hop(doing, done);
    return { pose: !now ? "walk0" : hop(doing, done + 1) < now ? "run0" : "jump", lift: now };
  }
  const ground = (thing: Pick<Thing, "art" | "colours">, x: number): Thing => ({ ...thing, x, y: PET_H - thing.art.length });
  switch (doing) {
    case "jump":
      return { pose: "jump", lift: JUMP[Math.min(done, JUMP.length - 1)] };
    case "sleep":
      return { pose: Math.floor(done / 9) % 2 ? "breathe" : "sleep", lift: bed ? 2 : 0, things: [{ ...ZED, x: PET_W - 4, y: 4 - (Math.floor(done / 9) % 3), upright: true }] };
    case "sit":
      return { pose: done % 24 > 21 ? "blink" : beat % 9 > 5 && beat % 2 ? "wag" : "sit", lift: 0 };
    case "look":
      return { pose: done % 14 === 13 ? "blink" : "sit", lift: 0, turned: Math.floor(done / 9) % 2 === 1 };
    case "stretch":
      return { pose: "bow", lift: 0 };
    case "eat":
      // Bite by bite; the last ones leave nothing.
      return { pose: beat % 2 ? "eat1" : "eat0", lift: 0, things: left > 6 ? [ground(GIFTS[food ?? FAVOURITE[kind]], PET_W - (kind === "duck" ? 1 : 2))] : [] };
    case "dance":
      return {
        pose: beat % 2 ? "walk1" : "walk0",
        lift: beat % 2,
        turned: Math.floor(done / 8) % 2 === 1,
        things: [0, 1].map((i) => ({ ...NOTES[(Math.floor(done / 6) + i) % 3], x: i ? PET_W : -5, y: 6 - (Math.floor(done / 2 + i * 2) % 5), upright: true })),
      };
    case "run":
      return kind === "duck" ? { pose: `walk${step}` as Pose, lift: 0 } : { pose: beat % 2 ? "run1" : "run0", lift: 0 };
    case "trick":
      return trick(kind, done, ground);
    case "walk":
      return { pose: `walk${step}` as Pose, lift: 0 };
  }
}

function trick(kind: PetKind, done: number, ground: (thing: Pick<Thing, "art" | "colours">, x: number) => Thing): Shown {
  const beat = Math.floor(done / 2);
  if (kind === "cat") {
    // The ball rolls off at each push and comes back.
    const at = done % 12;
    const away = Math.min(at, 12 - at);
    return { pose: at < 3 ? "paw" : "sit", lift: 0, things: [ground(YARN[beat % 2], 18 + away)] };
  }
  if (kind === "dog") {
    const dirt = [0, 1, 2, 3].map((i): Thing => {
      const t = (done + i * 2) % 8;
      return { art: ["D"], colours: { D: i % 2 ? "#8a5a35" : "#6b4423" }, x: 9 - t * 1.5 - i, y: Math.round(17 - t * 2.2 + t * t * 0.28) };
    });
    return { pose: done % 2 ? "dig1" : "dig0", lift: 0, things: [...dirt.map((d) => ({ ...d, x: Math.round(d.x) })), { art: [".DD.", "DDDD"], colours: { D: "#6b4423" }, x: 19, y: PET_H - 2 }] };
  }
  if (kind === "fox") {
    const leap = done - POUNCE.crouch;
    if (leap <= 0) return { pose: "crouch", lift: 0, turned: false };
    return leap <= POUNCE.leap.length ? { pose: "jump", lift: POUNCE.leap[leap - 1] } : { pose: beat % 2 ? "eat1" : "eat0", lift: 0 };
  }
  // The bunny spins in the air, twice each jump.
  if (kind === "bunny") {
    const at = done % 12;
    return at < 8 ? { pose: "jump", lift: [1, 3, 4, 5, 5, 4, 3, 1][at], turned: Math.floor(at / 2) % 2 === 1 } : { pose: "sit", lift: 0 };
  }
  return { pose: done % 2 ? "flap1" : "flap0", lift: beat % 2, things: done % 8 < 5 ? [{ ...QUACK, x: PET_W - 4, y: 5 }] : [] };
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
