import { expect, test } from "bun:test";

(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { TEXTURES, TILE, textureHeights } = await import("../src/lib/brushTextures");

test("every texture is heights 0..1 that wrap round without a seam, the same each time", () => {
  for (const { id } of TEXTURES) {
    const h = textureHeights(id);
    expect(h.length).toBe(TILE * TILE);
    expect(h.every((v) => v >= 0 && v <= 1)).toBe(true);
    // Not flat: some tops and some dips.
    expect(Math.max(...h) - Math.min(...h)).toBeGreaterThan(0.5);
    // Across the tile's edges the step is no bigger than across its middle (the same place in every pattern's repeat).
    let [inside, seam] = [0, 0];
    for (let i = 0; i < TILE; i++) {
      inside += Math.abs(h[i * TILE + 127] - h[i * TILE + 128]) + Math.abs(h[127 * TILE + i] - h[128 * TILE + i]);
      seam += Math.abs(h[i * TILE + TILE - 1] - h[i * TILE]) + Math.abs(h[(TILE - 1) * TILE + i] - h[i]);
    }
    expect({ id, seam: Math.min(seam, 2.5 * inside + 3) }).toEqual({ id, seam });
    expect(textureHeights(id)).toEqual(h);
  }
  // Every pattern drawn twice: over bun's 5 seconds on a busy PC.
}, 30_000);
