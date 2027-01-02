import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { CURVE_SPEEDS, SPEED_CURVES } from "../project/model";
import "./SpeedCurve.css";

type Curve = [number, number][];
const [SLOW, FAST] = CURVE_SPEEDS;
const W = 240;
const H = 110;
/** Speed up the graph on a log scale, so 0.1× and 10× sit as far from 1× as each other. */
const yOf = (s: number) => ((Math.log10(FAST) - Math.log10(s)) / (Math.log10(FAST) - Math.log10(SLOW))) * H;
const speedOf = (y: number) => Math.min(FAST, Math.max(SLOW, 10 ** (Math.log10(FAST) - (y / H) * (Math.log10(FAST) - Math.log10(SLOW)))));
/** The curve as drawn: speed goes in a straight line between points, which bends on the log scale. */
function path(curve: Curve): string {
  const parts: string[] = [];
  curve.slice(1).forEach(([u1, s1], i) => {
    const [u0, s0] = curve[i];
    for (let n = i === 0 ? 0 : 1; n <= 40; n++) parts.push(`${((u0 + ((u1 - u0) * n) / 40) * W).toFixed(1)},${yOf(s0 + ((s1 - s0) * n) / 40).toFixed(1)}`);
  });
  return `M${parts.join("L")}`;
}
/** A ready-made curve's small picture: 0.2× to 5× fills its height, and the line eases from point to point. */
const TILE = { w: 72, h: 30 };
const tilePoints = (curve: Curve) => curve.map(([u, s]) => [4 + u * (TILE.w - 8), TILE.h / 2 - (Math.log(s) / Math.log(5)) * (TILE.h / 2 - 4)]);
function tilePath(curve: Curve): string {
  const points = tilePoints(curve);
  return points.map(([x, y], i) => (i === 0 ? `M${x},${y}` : `C${(points[i - 1][0] + x) / 2},${points[i - 1][1]} ${(points[i - 1][0] + x) / 2},${y} ${x},${y}`)).join("");
}
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const same = (a: Curve, b: Curve) => a.length === b.length && a.every(([u, s], i) => u === b[i][0] && s === b[i][1]);

/**
 * A clip's speed curve (model.ts `Clip.curve`): the ready-made ones, and a graph whose points drag (up = faster; the
 * ends only up and down). Double-click the graph to add a point, a point to take it away. Arrow keys move the
 * focused point.
 */
export function SpeedCurve({ curve, onChange, onCheckpoint }: { curve?: Curve; onChange: (curve: Curve, live?: boolean) => void; onCheckpoint: () => void }) {
  const svg = useRef<SVGSVGElement>(null);
  /** The pointer in the graph's own units (past its margins), as [share of the clip, speed]. */
  const at = (e: { clientX: number; clientY: number }) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [Math.min(1, Math.max(0, p.x / W)), speedOf(p.y)] as const;
  };
  /** Point `i` moved to share `u` and speed `s`: kept between its neighbours, the ends at 0 and 1. */
  const moved = (points: Curve, i: number, u: number, s: number): Curve =>
    points.map((p, j): [number, number] =>
      j !== i ? p : [i === 0 ? 0 : i === points.length - 1 ? 1 : round(Math.min(points[i + 1][0] - 0.02, Math.max(points[i - 1][0] + 0.02, u)), 4), round(s, 2)],
    );
  const drag = (i: number) => (e: ReactPointerEvent<SVGCircleElement>) => {
    if (!curve || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onCheckpoint();
    const start = curve;
    const move = (ev: PointerEvent) => onChange(moved(start, i, ...at(ev)), true);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const addPoint = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!curve || curve.length >= 16 || (e.target as Element).tagName === "circle") return;
    const [u] = at(e);
    const i = curve.findIndex(([x]) => x > u);
    if (i <= 0 || u - curve[i - 1][0] < 0.02 || curve[i][0] - u < 0.02) return;
    const [[u0, s0], [u1, s1]] = [curve[i - 1], curve[i]];
    onChange([...curve.slice(0, i), [round(u, 4), round(s0 + ((s1 - s0) * (u - u0)) / (u1 - u0), 2)], ...curve.slice(i)]);
  };
  const key = (i: number) => (e: KeyboardEvent<SVGCircleElement>) => {
    if (!curve) return;
    const [u, s] = curve[i];
    const to: Record<string, [number, number]> = { ArrowUp: [u, s * 1.1], ArrowDown: [u, s / 1.1], ArrowLeft: [u - 0.02, s], ArrowRight: [u + 0.02, s] };
    if (to[e.key]) {
      e.preventDefault();
      onChange(moved(curve, i, ...to[e.key]));
    } else if ((e.key === "Delete" || e.key === "Backspace") && i > 0 && i < curve.length - 1 && curve.length > 2) {
      e.preventDefault();
      onChange(curve.filter((_, j) => j !== i));
    }
  };

  return (
    <div className="speed-curve">
      <div className="speed-curve__presets" role="group" aria-label="Ready-made curves">
        {SPEED_CURVES.map((p) => (
          <button key={p.id} type="button" className="speed-curve__preset" aria-pressed={Boolean(curve && same(curve, p.curve))} onClick={() => onChange(p.curve)}>
            <svg viewBox={`0 0 ${TILE.w} ${TILE.h}`} aria-hidden="true">
              <line x1={0} x2={TILE.w} y1={TILE.h / 2} y2={TILE.h / 2} />
              <path d={tilePath(p.curve)} />
              {tilePoints(p.curve).map(([x, y]) => (
                <circle key={x} cx={x} cy={y} r={1.75} />
              ))}
            </svg>
            {p.label}
          </button>
        ))}
      </div>
      {curve && (
        <svg ref={svg} className="speed-curve__graph" viewBox={`-30 -8 ${W + 38} ${H + 16}`} onDoubleClick={addPoint} aria-label="Speed curve: drag a point up to play faster there">
          {/* The speeds are named in a margin left of the graph, clear of the curve's first point. */}
          {[FAST, 1, SLOW].map((s) => (
            <g key={s}>
              <line x1={0} x2={W} y1={yOf(s)} y2={yOf(s)} className={s === 1 ? "is-normal" : undefined} />
              <text x={-8} y={yOf(s) + 3} textAnchor="end">{`${s}×`}</text>
            </g>
          ))}
          <path d={path(curve)} />
          {curve.map(([u, s], i) => (
            <circle
              key={i}
              cx={u * W}
              cy={yOf(s)}
              r={5}
              tabIndex={0}
              role="slider"
              aria-label={`Point ${i + 1}`}
              aria-valuemin={SLOW}
              aria-valuemax={FAST}
              aria-valuenow={s}
              aria-valuetext={`${s}× at ${Math.round(u * 100)}%`}
              onPointerDown={drag(i)}
              onKeyDown={key(i)}
              onDoubleClick={() => i > 0 && i < curve.length - 1 && onChange(curve.filter((_, j) => j !== i))}
            >
              <title>{`${s}×`}</title>
            </circle>
          ))}
        </svg>
      )}
    </div>
  );
}
