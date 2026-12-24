import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { Box } from "../project/follow";
import "./FollowPicker.css";

/** How the thing is followed: what covers it, or (a text, picture or shape) whether it gets bigger and smaller with it. */
export interface FollowHow {
  effect: "blur" | "pixelate";
  grow: boolean;
}

interface FollowPickerProps {
  /** A blur goes over it; else the clip stays by it. */
  cover: boolean;
  /** How far it is, once it's following. */
  percent?: number;
  /** `box`: in shares of the frame. */
  onStart: (box: Box, how: FollowHow) => void;
  onCancel: () => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The smallest box, in pixels on screen: less has too little in it to follow. */
const LEAST = 14;

/** Over the preview: a box to draw round the thing to follow; then drag it, pull its corner, or draw another one. */
export function FollowPicker({ cover, percent, onStart, onCancel }: FollowPickerProps) {
  const area = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [effect, setEffect] = useState<FollowHow["effect"]>("blur");
  const [grow, setGrow] = useState(false);
  const busy = percent !== undefined;

  useEffect(() => area.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const begin = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0 || busy) return;
    const r = area.current!.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)];
    const [x0, y0] = at(e);
    const part = box ? (e.target as HTMLElement).dataset.part : undefined;
    // Pulled by its corner, the opposite one stays; a new box starts where it was pressed.
    const [ax, ay] = box && part === "size" ? [box.x - box.w / 2, box.y - box.h / 2] : [x0, y0];
    const [least, leastDown] = [LEAST / r.width, LEAST / r.height];
    const move = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      if (box && part === "move") return setBox({ ...box, x: clamp(box.x + x - x0, 0, 1), y: clamp(box.y + y - y0, 0, 1) });
      if (!part && (Math.abs(x - ax) < least || Math.abs(y - ay) < leastDown)) return;
      const [w, h] = part ? [Math.max(least, x - ax), Math.max(leastDown, y - ay)] : [Math.abs(x - ax), Math.abs(y - ay)];
      setBox({ x: part ? ax + w / 2 : (x + ax) / 2, y: part ? ay + h / 2 : (y + ay) / 2, w, h });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const start = () => box && !busy && onStart(box, { effect, grow });
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab" || e.target !== e.currentTarget) return;
    // The arrows move the playhead elsewhere, and Delete the clip.
    e.stopPropagation();
    const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
    if (e.key === "Enter") start();
    if (busy || (!dx && !dy)) return;
    e.preventDefault();
    if (!box) return setBox({ x: 0.5, y: 0.5, w: 0.15, h: 0.25 });
    setBox(
      e.shiftKey
        ? { ...box, w: clamp(box.w + dx * 0.01, 0.02, 1), h: clamp(box.h + dy * 0.01, 0.02, 1) }
        : { ...box, x: clamp(box.x + dx * 0.005, 0, 1), y: clamp(box.y + dy * 0.005, 0, 1) },
    );
  };

  return (
    <div
      className={busy ? "follow is-busy" : "follow"}
      ref={area}
      role="group"
      aria-label={`Drag a box round what to ${cover ? "cover" : "follow"}, or press an arrow key for one: the arrow keys move it, with Shift they change its size`}
      tabIndex={0}
      onKeyDown={onKey}
      onPointerDown={begin}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {!busy && <span className="preview__picker-hint">{cover ? "Drag a box round what to cover" : "Drag a box round what to follow"} · Esc to cancel</span>}
      {box && (
        <div
          className="follow__box"
          data-part="move"
          style={{ left: `${(box.x - box.w / 2) * 100}%`, top: `${(box.y - box.h / 2) * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
        >
          {!busy && <span className="follow__corner" data-part="size" />}
        </div>
      )}
      <div className="follow__bar" onPointerDown={(e) => e.stopPropagation()}>
        {busy ? (
          <span role="status">Following it… {percent}%</span>
        ) : cover ? (
          <div className="segmented" role="group" aria-label="Cover it with">
            {([["blur", "Blur"], ["pixelate", "Squares"]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={effect === id} onClick={() => setEffect(id)}>
                {label}
              </button>
            ))}
          </div>
        ) : (
          <label className="option">
            <input type="checkbox" checked={grow} onChange={(e) => setGrow(e.target.checked)} />
            <span>Grow with it</span>
          </label>
        )}
        <button type="button" className="btn btn--secondary" onClick={onCancel}>
          {busy ? "Stop" : "Cancel"}
        </button>
        {!busy && (
          <button type="button" className="btn btn--primary" disabled={!box} onClick={start}>
            {cover ? "Cover" : "Follow"}
          </button>
        )}
      </div>
    </div>
  );
}
