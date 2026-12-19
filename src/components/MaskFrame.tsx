import type { PointerEvent as ReactPointerEvent } from "react";
import { maskOutline, type MaskParams } from "../project/maskShapes";

export type MaskHandle = "move" | "size" | "width" | "height" | "turn";

/** The turn dot's distance below the mask, in the box's own pixels on screen. */
export const TURN_GAP = 22;

/**
 * Over a clip's box (`W` × `H` layout pixels) while Video → Mask is open: the mask's outline, and its handles (the popular
 * editor's): drag anywhere to move it, the corner to size it, a side to stretch it, the dot below to turn it.
 */
export function MaskFrame({ mask, W, H, onStart }: { mask: MaskParams; W: number; H: number; onStart: (handle: MaskHandle) => (e: ReactPointerEvent<Element>) => void }) {
  const S = Math.min(W, H);
  const [cx, cy] = [mask.x * W, mask.y * H];
  const turn = (mask.angle * Math.PI) / 180;
  // A point `u`, `v` box pixels along the mask's own across and down from its middle.
  const at = (u: number, v: number) => [cx + u * Math.cos(turn) - v * Math.sin(turn), cy + u * Math.sin(turn) + v * Math.cos(turn)] as const;
  const [hw, hh] = [(mask.w / 2) * S, (mask.h / 2) * S];
  const lines = mask.kind === "split" || mask.kind === "band";
  const handles: [MaskHandle, number, number][] = [
    ...(lines ? [] : ([["size", hw, hh], ["width", hw, 0]] as [MaskHandle, number, number][])),
    ...(mask.kind === "split" ? [] : ([["height", 0, hh]] as [MaskHandle, number, number][])),
    ["turn", 0, turnAt()],
  ];
  // The preview cuts off what's outside the clip: the dot goes below the mask, above it if that's off the clip, else inside.
  function turnAt() {
    const edge = mask.kind === "split" ? 0 : hh;
    const inside = (v: number) => {
      const [x, y] = at(0, v);
      return x > 6 && x < W - 6 && y > 6 && y < H - 6;
    };
    return [edge + TURN_GAP, -edge - TURN_GAP, edge - TURN_GAP].find(inside) ?? 0;
  }
  return (
    <svg className="preview__mask-frame" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <defs>
        <clipPath id="mask-frame-box">
          <rect width={W} height={H} />
        </clipPath>
      </defs>
      <rect className="preview__mask-hit" width={W} height={H} onPointerDown={onStart("move")} />
      {/* Clipped in the box's own pixels (on the path itself the clip would turn and scale with it). */}
      <g clipPath={lines ? "url(#mask-frame-box)" : undefined}>
        <path className="preview__mask-line" d={maskOutline(mask)} transform={`translate(${cx} ${cy}) rotate(${mask.angle}) scale(${S})`} vectorEffect="non-scaling-stroke" />
      </g>
      {handles.map(([handle, u, v]) => {
        const [x, y] = at(u, v);
        return handle === "turn" ? (
          <circle key={handle} className="preview__mask-handle is-turn" cx={x} cy={y} r={5} onPointerDown={onStart(handle)} />
        ) : (
          <rect key={handle} className={`preview__mask-handle is-${handle}`} x={x - 4} y={y - 4} width={8} height={8} onPointerDown={onStart(handle)} />
        );
      })}
    </svg>
  );
}
