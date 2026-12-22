import { GIFTS, PET_W, begin, crowded, stepPet, type GiftKind, type Pet, type PetKind } from "./pets";

/** What the pets do with what's dragged to them (PetBar.tsx): run after it, eat it, play with it, or nap on it. */
export interface Gift {
  /** Its own number: each step makes it anew. */
  id: number;
  kind: GiftKind;
  /** The left edge of its picture, in picture pixels along the bar, and how far above the ground it still is. */
  x: number;
  up: number;
  /** A ball: which way it rolls, for how many more steps, and how often it was pushed. */
  way: 1 | -1;
  roll: number;
  kicks: number;
  /** Steps until it's gone if nobody wants it. */
  left: number;
  /** Still in the hand: they follow it. */
  held?: boolean;
  /** A cushion: who sleeps on it. */
  by?: PetKind;
}

const WAITS = 360;
/** The most things on the bar at once: another one takes the oldest away. */
export const MOST_GIFTS = 6;
/** A ball is left alone after this many pushes. */
const PUSHES = 10;
const wide = (gift: Gift) => GIFTS[gift.kind].art[0].length;

let made = 0;
export const newGift = (kind: GiftKind, x: number, up = 0, way: 1 | -1 = 1): Gift => ({ id: ++made, kind, x, up, way, roll: kind === "ball" ? 12 : 0, kicks: 0, left: WAITS });

/** Where a pet stands to reach `gift`, and which way it looks then: on the side it's on, if there's room for it there. */
function place(pet: Pet, gift: Gift, most: number): { x: number; way: 1 | -1 } {
  const inside = (x: number) => Math.max(0, Math.min(most, x));
  if (gift.kind === "cushion" && !gift.held) return { x: inside(gift.x - 2), way: pet.way };
  // As far as poseOf puts its food from it.
  const reach = pet.kind === "duck" ? 1 : 0;
  const [before, after] = [gift.x - PET_W + 1 - reach, gift.x + wide(gift) - 3 + reach];
  const left = pet.x + PET_W / 2 < gift.x + wide(gift) / 2;
  return (left && before >= 0) || after > most ? { x: inside(before), way: 1 } : { x: inside(after), way: -1 };
}

/** Falling, rolling, and waiting to be picked. */
function stepGift(gift: Gift, width: number): Gift {
  if (gift.held) return gift;
  const on = { ...gift, up: Math.max(0, gift.up - 3), left: gift.by ? gift.left : gift.left - 1 };
  const most = Math.max(0, width - wide(gift));
  on.x = Math.max(0, Math.min(most, on.x));
  if (!on.roll) return on;
  const x = on.x + on.way * Math.min(4, 1 + Math.floor(on.roll / 5));
  return { ...on, roll: on.roll - 1, x: Math.max(0, Math.min(most, x)), way: x < 0 || x > most ? (-on.way as 1 | -1) : on.way };
}

/** The next step of everything on a bar `width` pixels long. */
export function stepBar(pets: Pet[], gifts: Gift[], width: number, random = Math.random): { pets: Pet[]; gifts: Gift[] } {
  const most = Math.max(0, width - PET_W);
  const things = gifts.map((gift) => stepGift(gift, width));
  const free = pets.filter((pet) => !pet.held && !pet.up && !pet.food && !pet.bed);
  const after = new Map<Pet, Gift>();
  // A food or cushion is for one: whose favourite it is, or the nearest. The rest go for a ball, or what's in the hand.
  for (const gift of things) {
    if (gift.held || gift.up || gift.by || gift.kind === "ball") continue;
    const far = (pet: Pet) => (GIFTS[gift.kind].likes === pet.kind ? -1 : Math.abs(place(pet, gift, most).x - pet.x));
    const [first] = free.filter((pet) => !after.has(pet)).sort((a, b) => far(a) - far(b));
    if (first) after.set(first, gift);
  }
  const shared = things.find((gift) => gift.held) ?? things.find((gift) => gift.kind === "ball" && !gift.up);
  if (shared) for (const pet of free) if (!after.has(pet)) after.set(pet, shared);

  const eaten = new Set<Gift>();
  const next = pets.map((pet): Pet => {
    if (pet.held) return { ...pet, done: pet.done + 1 };
    if (pet.up) {
      const up = Math.max(0, pet.up - 3);
      return up ? { ...pet, up, done: pet.done + 1 } : { ...begin(pet, "look", random), up, heart: 9 };
    }
    const gift = after.get(pet);
    if (!gift) return stepPet(pet, width, random, crowded(pet, pets));
    const to = place(pet, gift, most);
    // In the hand: one behind the other on each side of it, not all on one spot.
    if (gift.held) {
      const row = free.filter((other) => after.get(other) === gift && place(other, gift, most).way === to.way);
      to.x = Math.max(0, Math.min(most, to.x - to.way * 9 * row.indexOf(pet)));
    }
    const heart = Math.max(0, pet.heart - 1);
    const speed = gift.kind === "ball" ? 3 : 2;
    if (Math.abs(to.x - pet.x) > speed) {
      const way = to.x > pet.x ? 1 : -1;
      return { ...pet, heart, doing: "run", left: 4, done: pet.doing === "run" ? pet.done + 1 : 0, way, x: pet.x + way * speed };
    }
    const there = { ...pet, heart, ...to };
    // Waits for what's in the hand, or for the ball to slow down.
    const wait: Pet = { ...there, doing: "sit", left: 4, done: pet.doing === "sit" ? pet.done + 1 : 0 };
    if (gift.held) return wait;
    if (gift.kind === "ball") {
      if (gift.roll > 3) return wait;
      Object.assign(gift, { way: to.way, roll: 10 + Math.floor(random() * 14), up: 3, kicks: gift.kicks + 1 });
      if (gift.kicks >= PUSHES) gift.left = Math.min(gift.left, 18);
      return { ...there, doing: "run", left: 4, done: 0 };
    }
    if (gift.kind === "cushion") {
      gift.by = pet.kind;
      return { ...begin(there, "sleep", random), bed: true };
    }
    eaten.add(gift);
    return { ...begin(there, "eat", random), food: gift.kind };
  });
  return {
    pets: next,
    gifts: things.filter((gift) => !eaten.has(gift) && gift.left > 0 && (!gift.by || next.some((pet) => pet.kind === gift.by && pet.bed))),
  };
}
