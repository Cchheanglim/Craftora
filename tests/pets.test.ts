import { expect, test } from "bun:test";
import { DOINGS, PETS, PET_H, PET_KINDS, PET_W, POSES, clicked, crowded, newPet, petPicture, poseOf, readPets, stepPet, type Pet } from "../src/lib/pets";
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
      for (let step = 0; step < 400; step += 7) drawAir(season, width, 23, step, (x, y, colour) => expect([Number.isInteger(x), Number.isInteger(y), /^#[0-9a-f]{6}$/.test(colour)]).toEqual([true, true, true]));
    }
  }
  expect(SEASON_CHOICES.map(([id]) => readSeason(id))).toEqual(SEASON_CHOICES.map(([id]) => id));
  expect([readSeason(null), readSeason("monsoon")]).toEqual(["date", "date"]);
  expect([seasonShown("none"), seasonShown("summer"), seasonShown("date", new Date(2026, 11, 22))]).toEqual([null, "summer", "winter"]);
});
