import type { Tones } from "../project/effects";

/**
 * A photo's tones (effects.ts `autoAdjust`), read from it drawn at most 256 px wide: the 0.5% and 99.5% brightness points,
 * the average brightness, and the average colour (each pixel's max − min channel). See-through pixels don't count.
 */
export async function photoTones(url: string): Promise<Tones> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  const k = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight));
  const [w, h] = [Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k))];
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const counts = new Uint32Array(256);
  let [n, sum, colour] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    counts[y]++;
    sum += y;
    colour += Math.max(r, g, b) - Math.min(r, g, b);
    n++;
  }
  if (!n) return { dark: 0, bright: 1, mean: 0.5, colour: 1 };
  const at = (share: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) if ((seen += counts[v]) >= share * n) return v / 255;
    return 1;
  };
  return { dark: at(0.005), bright: at(0.995), mean: sum / n / 255, colour: colour / n / 255 };
}
