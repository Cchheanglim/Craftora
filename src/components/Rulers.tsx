import { useLayoutEffect, useRef } from "react";
import { rulerStep } from "../lib/guides";

/** Where the picture is in the work area, in screen pixels, and the work area's size. */
export interface StageBox {
  left: number;
  top: number;
  width: number;
  height: number;
  areaW: number;
  areaH: number;
}

export const RULER = 18;

/** One ruler: ticks every `minor` picture pixels, numbered every `major`, 0 at the picture's top-left. */
function drawRuler(canvas: HTMLCanvasElement, across: boolean, box: StageBox, pictureW: number) {
  const dpr = window.devicePixelRatio || 1;
  const [w, h] = across ? [box.areaW, RULER] : [RULER, box.areaH];
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d")!;
  const look = getComputedStyle(canvas);
  ctx.fillStyle = look.backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const k = box.width / Math.max(pictureW, 1);
  const { major, minor } = rulerStep(k);
  const origin = across ? box.left : box.top;
  const length = across ? w : h;
  ctx.strokeStyle = look.borderColor;
  ctx.fillStyle = look.color;
  ctx.font = `${9 * dpr}px ${look.fontFamily}`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let v = Math.floor(-origin / k / minor) * minor; origin + v * k <= length; v += minor) {
    const at = Math.round((origin + v * k) * dpr) + 0.5;
    const step = Math.round(v / minor);
    const per = Math.round(major / minor);
    // Numbered ticks across the whole ruler, the halfway ones half of it, the rest a quarter.
    const size = step % per === 0 ? RULER : per % 2 === 0 && step % (per / 2) === 0 ? RULER / 2 : RULER / 4;
    const from = (RULER - size) * dpr;
    if (across) {
      ctx.moveTo(at, from);
      ctx.lineTo(at, RULER * dpr);
    } else {
      ctx.moveTo(from, at);
      ctx.lineTo(RULER * dpr, at);
    }
    if (step % per !== 0) continue;
    const label = String(Math.round(v * 1000) / 1000);
    if (across) ctx.fillText(label, at + 3 * dpr, 9 * dpr);
    else {
      ctx.save();
      ctx.translate(9 * dpr, at + 3 * dpr);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  }
  ctx.stroke();
}

/** Photo editors' rulers along the work area's top and left, in picture pixels. */
export function Rulers({ box, pictureW }: { box: StageBox; pictureW: number }) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (top.current) drawRuler(top.current, true, box, pictureW);
    if (left.current) drawRuler(left.current, false, box, pictureW);
  }, [box, pictureW]);
  return (
    <div className="image-ws__rulers" aria-hidden="true">
      <canvas ref={top} className="image-ws__ruler is-top" style={{ width: box.areaW, height: RULER }} />
      <canvas ref={left} className="image-ws__ruler is-left" style={{ width: RULER, height: box.areaH }} />
      <span className="image-ws__ruler-corner" />
    </div>
  );
}
