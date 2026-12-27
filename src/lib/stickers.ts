/**
 * A cut-out photo as a sticker (Stickers > Make a sticker): trimmed to what's left of it, at most 1600 px a side, with a white
 * edge round it as a die-cut sticker has (its shape drawn round a ring of offsets, made white, the photo on top).
 */
export async function stickerEdge(img: HTMLImageElement): Promise<Blob> {
  const [W, H] = [img.naturalWidth, img.naturalHeight];
  // What's there, found on a small copy.
  const k = Math.min(1, 512 / Math.max(W, H));
  const probe = new OffscreenCanvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
  const p = probe.getContext("2d", { willReadFrequently: true })!;
  p.drawImage(img, 0, 0, probe.width, probe.height);
  const alpha = p.getImageData(0, 0, probe.width, probe.height).data;
  let [x0, y0, x1, y1] = [probe.width, probe.height, -1, -1];
  for (let y = 0; y < probe.height; y++) {
    for (let x = 0; x < probe.width; x++) {
      if (alpha[(y * probe.width + x) * 4 + 3] < 16) continue;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  if (x1 < 0) throw new Error("nothing was left after cutting it out");
  const [sx, sy] = [Math.max(0, Math.floor((x0 - 1) / k)), Math.max(0, Math.floor((y0 - 1) / k))];
  const [sw, sh] = [Math.min(W - sx, Math.ceil((x1 + 2) / k) - sx), Math.min(H - sy, Math.ceil((y1 + 2) / k) - sy)];
  const scale = Math.min(1, 1600 / Math.max(sw, sh));
  const [w, h] = [Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale))];
  const edge = Math.max(4, Math.round(Math.max(w, h) * 0.025));
  const pad = edge + 2;
  const out = new OffscreenCanvas(w + 2 * pad, h + 2 * pad);
  const g = out.getContext("2d")!;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * 2 * Math.PI;
    g.drawImage(img, sx, sy, sw, sh, pad + Math.cos(a) * edge, pad + Math.sin(a) * edge, w, h);
  }
  g.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, out.width, out.height);
  g.globalCompositeOperation = "source-over";
  g.drawImage(img, sx, sy, sw, sh, pad, pad, w, h);
  return out.convertToBlob({ type: "image/png" });
}
