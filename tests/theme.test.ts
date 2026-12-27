import { beforeEach, expect, test } from "bun:test";

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
// Windows dark, as the page would see it.
(globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false });
const { savedTheme, saveTheme } = await import("../src/lib/theme");

beforeEach(() => store.clear());

test("nothing saved: Dark, no glass", () => {
  expect(savedTheme()).toEqual({ look: "blocks", colour: "dark", glass: false, followWindows: false });
});

test("the old glass themes keep their look", () => {
  store.set("craftora.theme", "dark");
  expect(savedTheme()).toEqual({ look: "blocks", colour: "dark", glass: true, followWindows: false });
  store.set("craftora.theme", "light");
  expect(savedTheme()).toEqual({ look: "blocks", colour: "light", glass: true, followWindows: false });
  store.set("craftora.theme", "classic");
  expect(savedTheme()).toEqual({ look: "blocks", colour: "dark", glass: false, followWindows: false });
});

test("a saved look wins over the old theme", () => {
  store.set("craftora.theme", "dark");
  saveTheme({ look: "blocks", colour: "dark", glass: false, followWindows: false });
  expect(savedTheme()).toEqual({ look: "blocks", colour: "dark", glass: false, followWindows: false });
});

test("Follow Windows is kept, and forgotten when switched off", () => {
  saveTheme({ look: "blocks", colour: "dark", glass: true, followWindows: true });
  expect(savedTheme()).toEqual({ look: "blocks", colour: "dark", glass: true, followWindows: true });
  saveTheme({ look: "blocks", colour: "dark", glass: true, followWindows: false });
  expect(store.has("craftora.followWindows")).toBe(false);
});

test("the two old dark colours, Craftora red and Lively, are Dark now", () => {
  for (const old of ["red", "lively"]) {
    store.set("craftora.colour", old);
    expect(savedTheme().colour).toBe("dark");
  }
  store.set("craftora.colour", "light");
  expect(savedTheme().colour).toBe("light");
});

test("the picked look is kept; one that's gone is the usual one", () => {
  saveTheme({ look: "grey", colour: "light", glass: false, followWindows: false });
  expect(savedTheme()).toEqual({ look: "grey", colour: "light", glass: false, followWindows: false });
  store.set("craftora.look", "gone");
  expect(savedTheme().look).toBe("blocks");
});
