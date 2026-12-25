import { expect, test } from "bun:test";
import { DOINGS, GIFTS, PETS, PET_H, PET_KINDS, PET_W, POSES, clicked, crowded, newPet, petPicture, poseOf, readPets, stepPet, type Pet } from "../src/lib/pets";
import { newGift, stepBar, type Gift } from "../src/lib/petPlay";
import { SEASONS, SEASON_CHOICES, drawAir, drawSeason, readSeason, seasonOf, seasonShown } from "../src/lib/seasons";

test("every pet's pictures are whole, in colours it has", () => {
  for (const kind of PET_KINDS) {
    for (const pose of POSES) {
      const rows = petPicture(kind, pose);
      expect([rows.length, ...new Set(rows.map((r) => r.length))]).toEqual([PET_H, PET_W]);
      const letters = new Set(rows.join("").replace(/\./g, ""));
      for (const colours of Object.values(PETS[kind].colours)) for (const c of letters) expect(colours[c]).toMatch(/^#[0-9a-f]{6}$/);
    }
  }
});

test("pets stay on the bar, do all they can both ways, and something else at each click", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [kind, width] of [...PET_KINDS.map((k) => [k, 400] as const), ["fox", PET_W], ["dog", 3]] as const) {
    let pet: Pet = newPet(kind, width, random);
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      pet = stepPet(pet, width, random);
      expect(pet.x).toBeGreaterThanOrEqual(0);
      expect(pet.x).toBeLessThanOrEqual(Math.max(0, width - PET_W));
      seen.add(`${pet.doing} ${pet.way}`);
      // What it draws exists, and its things are whole pixels in colours they have.
      const { pose, lift, things = [] } = poseOf(pet);
      expect(POSES).toContain(pose);
      expect(lift).toBeLessThanOrEqual(5);
      for (const t of things) if (!Number.isInteger(t.x + t.y) || [...t.art.join("")].some((c) => c !== "." && !t.colours[c])) throw new Error(`${kind} ${pet.doing} ${pet.done}`);
    }
    // All but the jump (a click's), both ways; a duck looks round after a nap instead of stretching.
    expect(seen.size).toBe(2 * (DOINGS.length - 1 - (kind === "duck" ? 1 : 0)));
  }
  for (const kind of PET_KINDS) {
    let pet: Pet = newPet(kind, 400, random);
    const shown = Array.from({ length: 14 }, () => ((pet = clicked(pet, random)), expect(poseOf(pet).things?.length).toBeGreaterThan(0), pet.doing));
    expect(new Set(shown).size).toBe(kind === "duck" ? 6 : 7);
    shown.forEach((doing, i) => i && expect(doing).not.toBe(shown[i - 1]));
  }
  let pet: Pet = clicked(newPet("cat", 400, random));
  const lifts = [];
  while (pet.doing === "jump") (lifts.push(poseOf(pet).lift), (pet = stepPet(pet, 400, random)));
  expect(Math.max(...lifts)).toBe(4);
  expect(lifts[lifts.length - 1]).toBe(0);
  // A window made narrower: it comes back in.
  expect(stepPet({ ...pet, x: 380, doing: "sit", left: 5 }, 100, random).x).toBe(100 - PET_W);
});

test("a pet doesn't sit down on top of another", () => {
  const sitting = { ...newPet("cat", 400), x: 100, doing: "sit" as const, left: 1000 };
  let dog = { ...newPet("dog", 400), x: 95, way: 1 as const, doing: "walk" as const, left: 0 };
  while (dog.doing === "walk") dog = stepPet(dog, 400, () => 0.5, crowded(dog, [sitting, dog])) as typeof dog;
  expect(Math.abs(dog.x - sitting.x)).toBeGreaterThanOrEqual(PET_W - 2);
});

test("the kept choice survives anything in the file", () => {
  const start = readPets(null);
  expect(PET_KINDS.filter((k) => start[k].out)).toEqual(["cat", "dog"]);
  expect(start.cat.colour).toBe("Black");
  for (const text of ["", "null", "[1]", "{", '{"cat":null}', '{"cat":{"out":"yes","colour":"Plaid"}}']) expect(readPets(text)).toEqual(start);
  const mine = { ...start, cat: { out: false, colour: "White" }, duck: { out: true, colour: "Brown" } };
  expect(readPets(JSON.stringify(mine))).toEqual(mine);
});

test("each season comes in its months, and its scenery stays on the bar", () => {
  expect([0, 2, 4, 5, 7, 8, 10, 11].map((m) => seasonOf(new Date(2026, m, 15)))).toEqual(["winter", "spring", "spring", "summer", "summer", "autumn", "autumn", "winter"]);
  for (const season of SEASONS) {
    for (const width of [520, 60, 5, 0]) {
      let ground = 0;
      drawSeason(season, width, 23, (x, y, colour) => {
        expect(colour).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
        if (y === 22) ground++;
        expect(y).toBeLessThan(23);
        if (width === 520) expect(x).toBeLessThan(width);
      });
      if (width === 520) expect(ground).toBeGreaterThan(width - 36);
    }
    // What's in the air glides: a small part of a pixel at a time, and it only jumps back to the start out of sight.
    const [width, height] = [260, 23];
    const boxes = (step: number) => {
      const all: number[][] = [];
      drawAir(season, width, height, step, (x, y, w, h, colour) => {
        if (!/^#[0-9a-f]{6}$/.test(colour)) throw new Error(`${season}: ${colour}`);
        all.push([x, y, w, h]);
      });
      return all;
    };
    const hidden = ([x, y, w, h]: number[]) => x + w <= 0 || x >= width || y + h <= 0 || y >= height;
    let before = boxes(0);
    expect(before.length).toBeGreaterThan(0);
    for (let step = 1 / 8; step < 400; step += 1 / 8) {
      const now = boxes(step);
      const jumped = now.filter((box, i) => box.some((v, k) => Math.abs(v - before[i][k]) > 0.25) && !(hidden(box) && hidden(before[i])));
      if (jumped.length || now.length !== before.length) throw new Error(`${season} jumps at step ${step}: ${JSON.stringify(jumped)}`);
      before = now;
    }
  }
  expect(SEASON_CHOICES.map(([id]) => readSeason(id))).toEqual(SEASON_CHOICES.map(([id]) => id));
  expect([readSeason(null), readSeason("monsoon")]).toEqual(["date", "date"]);
  expect([seasonShown("none"), seasonShown("summer"), seasonShown("date", new Date(2026, 11, 22))]).toEqual([null, "summer", "winter"]);
});

test("what the pets are given: eaten, played with, slept on, and never off the bar", () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const at = (kind: Pet["kind"], x: number): Pet => ({ ...newPet(kind, 200, random), x, doing: "sit", left: 500 });
  const play = (pets: Pet[], gifts: Gift[], width: number, until: (now: { pets: Pet[]; gifts: Gift[] }) => boolean) => {
    let now = { pets, gifts };
    for (let i = 0; i < 1000; i++) {
      if (until(now)) return now;
      now = stepBar(now.pets, now.gifts, width, random);
      for (const { x } of now.pets) expect([x >= 0, x <= Math.max(0, width - PET_W)]).toEqual([true, true]);
      for (const g of now.gifts) expect([g.x >= 0, g.x + GIFTS[g.kind].art[0].length <= Math.max(width, GIFTS[g.kind].art[0].length)]).toEqual([true, true]);
    }
    throw new Error("never happened");
  };
  // The bone lands next to the cat, but it's the dog's: it comes, eats exactly where it lies, and dances about it.
  for (const x of [0, 60, 193]) {
    const { pets, gifts } = play([at("cat", 62), at("dog", 150)], [newGift("bone", x, 9)], 200, (now) => now.pets.some((p) => p.food));
    const dog = pets[1];
    expect([gifts.length, pets[0].food, dog.food, dog.doing]).toEqual([0, undefined, "bone", "eat"]);
    const [bone] = poseOf({ ...dog, heart: 0 }).things!;
    expect(dog.x + 1 + (dog.way > 0 ? bone.x : PET_W - bone.x - bone.art[0].length)).toBe(x);
    expect(play(pets, [], 200, (now) => !now.pets[1].food).pets[1]).toMatchObject({ doing: "dance", heart: 27 });
  }
  // Nobody's favourite here: the nearest has it.
  expect(play([at("cat", 10), at("dog", 150)], [newGift("carrot", 40)], 200, (now) => now.pets.some((p) => p.food)).pets[0].food).toBe("carrot");
  // In the hand they only follow it; a ball is pushed about, then left alone; a cushion goes when its pet gets up.
  const held = { ...newGift("fish", 100), held: true };
  expect(play([at("cat", 0), at("duck", 170)], [held], 200, (now) => now.pets.every((p) => p.doing === "sit" && Math.abs(p.x - 95) < 30)).gifts).toEqual([held]);
  play([at("cat", 0), at("bunny", 170)], [newGift("ball", 90, 12)], 200, (now) => !now.gifts.length);
  const asleep = play([at("fox", 0)], [newGift("cushion", 120)], 200, (now) => Boolean(now.pets[0].bed));
  expect([asleep.gifts[0].by, poseOf(asleep.pets[0]).lift]).toEqual(["fox", 2]);
  expect(play(asleep.pets, asleep.gifts, 200, (now) => !now.gifts.length).pets[0].bed).toBeUndefined();
  // Let go of in the air it falls; on a bar too small for a pet nothing breaks.
  expect(play([{ ...at("duck", 50), up: 14 }], [], 200, (now) => !now.pets[0].up).pets[0]).toMatchObject({ x: 50, doing: "look", heart: 9 });
  play(PET_KINDS.map((kind) => at(kind, 0)), [newGift("bread", 0), newGift("ball", 0), newGift("cushion", 0)], 10, (now) => !now.gifts.length);
});
