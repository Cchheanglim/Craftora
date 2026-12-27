import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { GRID, rulerStep } from "../lib/guides";

/** Where the picture is in the work area, in screen pixels, and the work area's size. */
export interface StageBox {
  left: number;
  top: number;
  width: number;
  height: number;
  areaW: number;
  areaH: number;
}

/** Guides in picture pixels: up-and-down lines at `x`, across lines at `y`. */
export interface GuideLines {
  x: number[];
  y: number[];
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
    // (Under the corner square a number would show only its end.)
    if (step % per !== 0 || origin + v * k + 3 < RULER) continue;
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

/** The grid over the picture's part of the work area: lines every GRID.every picture pixels, fainter ones between. */
function drawGrid(canvas: HTMLCanvasElement, box: StageBox, picture: { width: number; height: number }) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(box.areaW * dpr);
  canvas.height = Math.round(box.areaH * dpr);
  const ctx = canvas.getContext("2d")!;
  const k = box.width / Math.max(picture.width, 1);
  const [x0, y0] = [Math.max(0, box.left), Math.max(0, box.top)];
  const [x1, y1] = [Math.min(box.areaW, box.left + box.width), Math.min(box.areaH, box.top + box.height)];
  const minor = GRID.every / GRID.parts;
  ctx.lineWidth = 1;
  for (const strong of [false, true]) {
    const step = strong ? GRID.every : minor;
    // The fainter lines only while they're far enough apart to see.
    if (!strong && step * k < 6) continue;
    ctx.strokeStyle = strong ? "rgb(128 128 128 / 0.85)" : "rgb(128 128 128 / 0.45)";
    ctx.beginPath();
    for (let v = 0; v <= picture.width; v += step) {
      const x = box.left + v * k;
      if (x < x0 - 1 || x > x1 + 1 || (!strong && v % GRID.every === 0)) continue;
      const at = Math.round(x * dpr) + 0.5;
      ctx.moveTo(at, y0 * dpr);
      ctx.lineTo(at, y1 * dpr);
    }
    for (let v = 0; v <= picture.height; v += step) {
      const y = box.top + v * k;
      if (y < y0 - 1 || y > y1 + 1 || (!strong && v % GRID.every === 0)) continue;
      const at = Math.round(y * dpr) + 0.5;
      ctx.moveTo(x0 * dpr, at);
      ctx.lineTo(x1 * dpr, at);
    }
    ctx.stroke();
  }
}

/** A guide being dragged: out of a ruler (`index` null) or one already there. */
interface Dragging {
  axis: "x" | "y";
  index: number | null;
  /** Where it is now, in picture pixels; null while it's over its ruler (let go there, it's deleted). */
  at: number | null;
}

/**
 * Photo editors' rulers along the work area's top and left, in picture pixels, and the guides over the picture: drag
 * one out of a ruler, move it with the Move tool, drag it back onto the ruler to delete it. Each drag is one change.
 */
export function Rulers({
  box,
  picture,
  rulers,
  grid,
  guides,
  showGuides,
  movable,
  onGuides,
}: {
  box: StageBox;
  picture: { width: number; height: number };
  rulers: boolean;
  /** View > Grid. */
  grid: boolean;
  guides: GuideLines;
  showGuides: boolean;
  /** The Move tool is on and the guides aren't locked. */
  movable: boolean;
  onGuides: (guides: GuideLines) => void;
}) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Dragging | null>(null);
  useLayoutEffect(() => {
    if (top.current) drawRuler(top.current, true, box, picture.width);
    if (left.current) drawRuler(left.current, false, box, picture.width);
    if (gridRef.current) drawGrid(gridRef.current, box, picture);
    // The rulers are painted in the theme's colours: again when another is picked.
  }, [box, picture.width, picture.height, rulers, grid, document.documentElement.dataset.colour, document.documentElement.dataset.look]);

  const k = box.width / Math.max(picture.width, 1);
  const screen = (axis: "x" | "y", v: number) => (axis === "x" ? box.left : box.top) + v * k;
  // The pointer in picture pixels, or null over the guide's own ruler or outside the work area.
  const valueAt = (axis: "x" | "y", e: ReactPointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    const [px, py] = [e.clientX - r.left, e.clientY - r.top];
    if (px < 0 || py < 0 || px > r.width || py > r.height) return null;
    if (rulers && (axis === "x" ? px : py) < RULER) return null;
    return Math.round(((axis === "x" ? px - box.left : py - box.top) / k) * 10) / 10;
  };
  const begin = (axis: "x" | "y", index: number | null) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ axis, index, at: index === null ? null : guides[axis][index] });
  };
  const move = (e: ReactPointerEvent) => drag && setDrag({ ...drag, at: valueAt(drag.axis, e) });
  const end = () => {
    if (!drag) return;
    const lines = guides[drag.axis].filter((_, i) => i !== drag.index);
    if (drag.at !== null) lines.push(drag.at);
    if (drag.index !== null || drag.at !== null) onGuides({ ...guides, [drag.axis]: lines });
    setDrag(null);
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: () => setDrag(null) };

  // A dragged guide stays the same element (moving it in the page would end the drag); over its ruler it's hidden.
  const line = (axis: "x" | "y", v: number | null, index: number | null) => (
    <span
      key={`${axis}-${index ?? "new"}`}
      className={`image-ws__guide is-${axis}${movable ? " is-movable" : ""}`}
      style={{ [axis === "x" ? "left" : "top"]: screen(axis, v ?? 0), visibility: v === null ? "hidden" : undefined }}
      onPointerDown={movable && index !== null ? begin(axis, index) : undefined}
      {...handlers}
    />
  );
  return (
    <div ref={root} className="image-ws__rulers">
      {grid && <canvas ref={gridRef} className="image-ws__grid" style={{ width: box.areaW, height: box.areaH }} aria-hidden="true" />}
      {showGuides &&
        (["x", "y"] as const).flatMap((axis) => guides[axis].map((v, i) => line(axis, drag?.axis === axis && drag.index === i ? drag.at : v, i)))}
      {drag && drag.index === null && drag.at !== null && line(drag.axis, drag.at, null)}
      {rulers && (
        <>
          {/* The top ruler gives across guides, the left one up-and-down ones. */}
          <canvas ref={top} className="image-ws__ruler is-top" style={{ width: box.areaW, height: RULER }} onPointerDown={begin("y", null)} {...handlers} />
          <canvas ref={left} className="image-ws__ruler is-left" style={{ width: RULER, height: box.areaH }} onPointerDown={begin("x", null)} {...handlers} />
          <span className="image-ws__ruler-corner" />
        </>
      )}
    </div>
  );
}
