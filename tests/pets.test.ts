import { expect, test } from "bun:test";
import { PETS, PET_H, PET_KINDS, PET_W, crowded, newPet, petPicture, poseOf, readPets, startled, stepPet, type Pose } from "../src/lib/pets";

test("every pet's pictures are whole, in colours it has", () => {
  const poses: Pose[] = ["walk0", "walk1", "walk2", "walk3", "sit", "blink", "sleep", "jump"];
  for (const kind of PET_KINDS) {
    for (const pose of poses) {
      const rows = petPicture(kind, pose);
      expect([rows.length, ...new Set(rows.map((r) => r.length))]).toEqual([PET_H, PET_W]);
      const letters = new Set(rows.join("").replace(/\./g, ""));
      for (const colours of Object.values(PETS[kind].colours)) for (const c of letters) expect(colours[c]).toMatch(/^#[0-9a-f]{6}$/);
    }
  }
});

test("pets stay on the bar, walk both ways, rest, and jump when clicked", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const width of [400, PET_W, 3]) {
    let pet = newPet("dog", width, random);
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      pet = stepPet(pet, width, random);
      expect(pet.x).toBeGreaterThanOrEqual(0);
      expect(pet.x).toBeLessThanOrEqual(Math.max(0, width - PET_W));
      seen.add(`${pet.doing} ${pet.way}`);
    }
    expect(seen.size).toBe(6);
  }
  let pet = startled(newPet("cat", 400, random));
  const lifts = [];
  while (pet.doing === "jump") (lifts.push(poseOf(pet).lift), (pet = stepPet(pet, 400, random)));
  expect(Math.max(...lifts)).toBe(5);
  expect(lifts[lifts.length - 1]).toBe(0);
  // A window made narrower: it comes back in.
  expect(stepPet({ ...pet, x: 380, doing: "sit", left: 5 }, 100, random).x).toBe(100 - PET_W);
});

test("a pet doesn't sit down on top of another", () => {
  const sitting = { ...newPet("cat", 400), x: 100, doing: "sit" as const, left: 1000 };
  let dog = { ...newPet("dog", 400), x: 95, way: 1 as const, doing: "walk" as const, left: 0 };
  while (dog.doing === "walk") dog = stepPet(dog, 400, () => 0.9, crowded(dog, [sitting, dog])) as typeof dog;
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
