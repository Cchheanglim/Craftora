import { useLayoutEffect, useRef } from "react";
import { CRAFTORA_MEDIA } from "../lib/engine";
import { drawSteps, lutsLoaded } from "../lib/lut";
import { BEHIND_BLUR, BEHIND_WIDTH, behindHeight } from "../project/behind";
import { colourSteps, isLut, type LookStep } from "../project/effects";
import type { Clip } from "../project/model";
import { sizeOf, useShown } from "./LutPicture";

const UPRIGHT = { crop: { left: 0, top: 0, right: 0, bottom: 0 }, mirror: false, rotate: 0 };

/**
 * What's behind a clip (`Clip.behind`) over the whole `width` × `width / aspect` frame, as the export draws it
 * (project.rs): the clip's own picture (the element in the box after this one: nothing is decoded twice), `blur` 1–100,
 * drawn small and blurred as it's stretched, with its crop and colours but not its size, place, mask, removed colour or
 * effects; or the picture `src`. `over`: the colour steps of LUT blocks over it.
 */
export function BehindPicture({ clip, blur, src, over, width, aspect }: { clip: Clip; blur?: number; src?: string; over: LookStep[]; width: number; aspect: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const out = useRef<HTMLCanvasElement>(null);
  const work = useRef<HTMLCanvasElement[]>(undefined);
  const paint = useRef<(at?: number) => void>(() => {});
  const source = useShown(() => (blur ? ref.current!.nextElementSibling?.querySelector(".preview__clip-fx") : ref.current), paint);

  const own = blur ? colourSteps(clip) : [];
  const { crop, mirror, rotate = 0 } = blur ? clip : UPRIGHT;
  const w = blur ? BEHIND_WIDTH : Math.max(1, Math.round(width * window.devicePixelRatio));
  const h = blur ? behindHeight({ width: aspect, height: 1 }) : Math.max(1, Math.round(w / aspect));
  const sigma = ((blur ?? 0) / 100) * BEHIND_BLUR;
  // The edges go on past the frame, as far as the blur reaches: it would fade to black there.
  const margin = Math.ceil(3 * sigma * w);
  // The LUTs are read by the clip's own picture (LutPicture), which draws this one again with it.
  const ready = lutsLoaded([...own, ...over]);

  paint.current = () => {
    if (!source || !out.current) return;
    const [sw, sh] = sizeOf(source);
    if (!sw || !sh) return;
    const [plain, coloured] = (work.current ??= [document.createElement("canvas"), document.createElement("canvas")]);
    for (const c of [plain, coloured]) if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];

    // The crop window, mirrored and turned as the clip's, covering the frame.
    const [kw, kh] = [sw * (1 - crop.left - crop.right), sh * (1 - crop.top - crop.bottom)];
    const k = rotate % 180 ? Math.max(w / kh, h / kw) : Math.max(w / kw, h / kh);
    const ctx = plain.getContext("2d")!;
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.translate(w / 2, h / 2);
    ctx.rotate((rotate * Math.PI) / 180);
    ctx.scale(mirror ? -k : k, k);
    ctx.drawImage(source, sw * (mirror ? crop.right : crop.left), sh * crop.top, kw, kh, -kw / 2, -kh / 2, kw, kh);
    ctx.restore();

    const colour = (to: HTMLCanvasElement, from: HTMLCanvasElement, steps: LookStep[]) => {
      const plainSteps = steps.filter(([op]) => !isLut(op));
      try {
        drawSteps(to, from, ready ? steps : plainSteps);
      } catch {
        // A video of another site can't be read for a LUT: without it, as the clip itself then shows (LutPicture).
        drawSteps(to, from, plainSteps);
      }
    };
    colour(coloured, plain, own);
    // Black shows through a see-through picture, and changes with the blocks over it.
    const under = coloured.getContext("2d")!;
    under.filter = "none";
    under.globalCompositeOperation = "destination-over";
    under.fillRect(0, 0, w, h);
    colour(plain, coloured, over);

    const canvas = out.current;
    const [W, H] = [w + 2 * margin, h + 2 * margin];
    if (canvas.width !== W || canvas.height !== H) [canvas.width, canvas.height] = [W, H];
    const to = canvas.getContext("2d")!;
    to.drawImage(plain, margin, margin);
    if (!margin) return;
    to.drawImage(plain, 0, 0, 1, h, 0, margin, margin, h);
    to.drawImage(plain, w - 1, 0, 1, h, w + margin, margin, margin, h);
    to.drawImage(canvas, 0, margin, W, 1, 0, 0, W, margin);
    to.drawImage(canvas, 0, h + margin - 1, W, 1, 0, h + margin, W, margin);
  };
  useLayoutEffect(() => paint.current(), [source, ready, w, h, margin, JSON.stringify([own, over, crop, mirror, rotate])]);

  return (
    <div ref={ref} className="preview__behind" aria-hidden="true">
      {/* Drawn on the canvas like the blurred one: a GIF shows its first frame, as in the export. */}
      {src && <img src={src} crossOrigin={src.startsWith(CRAFTORA_MEDIA) ? "anonymous" : undefined} alt="" className="preview__video" style={{ visibility: "hidden" }} />}
      <canvas
        ref={out}
        data-drawn
        className="preview__video"
        style={{
          left: `${(-margin / w) * 100}%`,
          top: `${(-margin / h) * 100}%`,
          width: `${(1 + (2 * margin) / w) * 100}%`,
          height: `${(1 + (2 * margin) / h) * 100}%`,
          filter: sigma ? `blur(${sigma * width}px)` : undefined,
        }}
      />
    </div>
  );
}
