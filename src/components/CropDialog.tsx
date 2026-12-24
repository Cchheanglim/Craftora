import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { type Crop } from "../project/model";
import { boxOf, boxRatio, cropOf, CROP_RATIOS, fitRatio, levelTurn, moveBox, resizeBox, sizeBox, straightenZoom, STRAIGHTEN_MAX, type CropBox, type CropHandle } from "../project/crop";
import { SHAPES, type ShapeId } from "../project/shapes";
import { Icon } from "./Icon";
import { Slider } from "./Inspector";
import "./CropDialog.css";

const HANDLES: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** The Image editor's crop shapes: the kept part masked to one of the library's shapes (none: the box itself). */
const CROP_SHAPES: ShapeId[] = ["circle", "rounded-rect", "heart", "star", "hexagon", "diamond", "triangle"];
const WHOLE: CropBox = { x: 0, y: 0, w: 1, h: 1 };

/** A drag in progress: everything is worked out from where it started, so many small moves don't drift. */
interface Drag {
  pointer: number;
  handle: CropHandle | null;
  start: CropBox;
  px: number;
  py: number;
  width: number;
  height: number;
  ratio: number | null;
}

/** A level line being drawn, in the stage's pixels. */
interface Line {
  pointer: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * The crop window: the clip's upright picture with a box to drag and resize, shape buttons, Reset, Cancel and Done.
 * Escape, clicking outside or Cancel change nothing.
 */
export function CropDialog({
  frame,
  failed,
  aspect,
  crop,
  straighten,
  pixels,
  onDone,
  onCancel,
}: {
  /** The clip's picture at the playhead, upright (no mirror/rotate): a data: or http URL. Undefined while loading. */
  frame: string | undefined;
  /** True when the picture couldn't be read: the box still works over a dark stage. */
  failed?: boolean;
  /** The picture's width / height (e.g. 16/9). */
  aspect: number;
  /** The clip's crop now. */
  crop: Crop;
  /** Image editor: the photo's turn now (Clip.straighten). */
  straighten?: number;
  /** Image editor: the photo's own size in pixels, for the box's typed size and the shapes (none: neither shows). */
  pixels?: { width: number; height: number };
  /** Done: the new crop, the shape the kept part is masked to and the photo's turn (Image editor). */
  onDone: (crop: Crop, shape?: ShapeId, straighten?: number) => void;
  /** Cancel, Escape or a click outside: nothing changes. */
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [box, setBox] = useState<CropBox>(() => boxOf(crop));
  const [shape, setShape] = useState("free");
  const [cut, setCut] = useState<ShapeId | null>(null);
  // A typed size waits for Enter or leaving its box (as the layer's X/Y/W/H do).
  const [typed, setTyped] = useState<{ w?: string; h?: string }>({});
  const [angle, setAngle] = useState(straighten ?? 0);
  // The level line tool: on, and the line while it's drawn.
  const [levelling, setLevelling] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  const zoom = straightenZoom(angle, aspect);
  // Until the picture is there its shape isn't known: 1:1 would come out as something else.
  const waiting = !frame && !failed;
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  useEffect(() => {
    if (!waiting) doneRef.current?.focus();
  }, [waiting]);

  const ratio = boxRatio(CROP_RATIOS.find((r) => r.id === shape)?.ratio ?? null, aspect);

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (e.button !== 0 || !stage) return;
    const rect = stage.getBoundingClientRect();
    const handle = ((e.target as HTMLElement).dataset.handle as CropHandle | undefined) ?? null;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, handle, start: box, px: e.clientX, py: e.clientY, width: rect.width, height: rect.height, ratio };
  };

  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId || !d.width || !d.height) return;
    const dx = (e.clientX - d.px) / d.width;
    const dy = (e.clientY - d.py) / d.height;
    setBox(d.handle ? resizeBox(d.start, d.handle, dx, dy, d.ratio) : moveBox(d.start, dx, dy));
  };

  const endDrag = () => {
    drag.current = null;
  };

  const stagePoint = (e: ReactPointerEvent) => {
    const rect = stageRef.current!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };
  const startLine = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = stagePoint(e);
    setLine({ pointer: e.pointerId, x1: x, y1: y, x2: x, y2: y });
  };
  const moveLine = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (line?.pointer !== e.pointerId) return;
    const [x2, y2] = stagePoint(e);
    setLine({ ...line, x2, y2 });
  };
  // The photo on the stage is already turned by `angle`: the line's own lean comes on top.
  const endLine = () => {
    if (line && Math.hypot(line.x2 - line.x1, line.y2 - line.y1) >= 8) {
      const next = angle + levelTurn(line.x2 - line.x1, line.y2 - line.y1);
      setAngle(Math.round(Math.max(-STRAIGHTEN_MAX, Math.min(STRAIGHTEN_MAX, next)) * 10) / 10);
      setLevelling(false);
    }
    setLine(null);
  };

  const pickShape = (id: string, r: number | "picture" | null) => {
    setShape(id);
    const fit = boxRatio(r, aspect);
    if (fit !== null) setBox((b) => fitRatio(b, fit));
  };

  return (
    <dialog
      ref={ref}
      className="crop-dialog"
      aria-labelledby="crop-dialog-title"
      // Escape closes a modal dialog by itself; treat it as Cancel.
      onCancel={(e) => {
        e.preventDefault();
        // Escape while drawing a level line only puts the tool down.
        if (levelling) setLevelling(false);
        else onCancel();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its box) cancels.
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="crop-dialog__box">
        <h2 id="crop-dialog-title">Crop</h2>

        {/* Sized to the picture's own shape, so the box's fractions are fractions of the picture. */}
        <div ref={stageRef} className="crop-dialog__stage" style={{ aspectRatio: String(aspect), width: `min(100%, calc(60vh * ${aspect}))` }}>
          {frame && !failed ? (
            <img className="crop-dialog__frame" src={frame} alt="" draggable={false} style={angle ? { rotate: `${angle}deg`, scale: String(zoom) } : undefined} />
          ) : (
            <div className="crop-dialog__empty">
              {failed ? "Couldn't read this picture. You can still crop: the box is the whole picture." : "Getting the picture…"}
            </div>
          )}
          <div
            className="crop-dialog__crop"
            role="group"
            aria-label="Crop area"
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <div className="crop-dialog__grid" aria-hidden="true" />
            {cut && (
              <svg className="crop-dialog__cut" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={SHAPES.find((s) => s.id === cut)?.path} vectorEffect="non-scaling-stroke" />
              </svg>
            )}
            {HANDLES.map((h) => (
              <div key={h} className={`crop-dialog__handle crop-dialog__handle--${h}`} data-handle={h} aria-hidden="true" />
            ))}
          </div>
          {levelling && (
            <div className="crop-dialog__level" onPointerDown={startLine} onPointerMove={moveLine} onPointerUp={endLine} onPointerCancel={() => setLine(null)}>
              {line && (
                <svg aria-hidden="true">
                  {/* Dark under light, so it shows on any photo. */}
                  <line className="is-under" x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
                  <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
                </svg>
              )}
            </div>
          )}
        </div>

        <div className="crop-dialog__shapes" role="group" aria-label="Shape">
          {CROP_RATIOS.map((r) => (
            <button
              key={r.id}
              type="button"
              className="btn btn--secondary crop-dialog__shape"
              aria-pressed={shape === r.id}
              disabled={waiting}
              onClick={() => pickShape(r.id, r.ratio)}
            >
              {r.label}
            </button>
          ))}
        </div>

        {pixels && (
          <div className="crop-dialog__row">
          <div className="crop-dialog__size" role="group" aria-label="Size in pixels">
            {(["w", "h"] as const).map((side) => (
              <label key={side} className="crop-dialog__px">
                <span>{side === "w" ? "W" : "H"}</span>
                <input
                  className="field mono"
                  inputMode="numeric"
                  value={typed[side] ?? String(Math.round(box[side] * (side === "w" ? pixels.width : pixels.height)))}
                  onChange={(e) => setTyped({ [side]: e.target.value })}
                  onBlur={() => {
                    const v = Number(typed[side]);
                    setTyped({});
                    if (!typed[side]?.trim() || !Number.isFinite(v) || v <= 0) return;
                    setBox((b) => sizeBox(b, side === "w" ? { w: v / pixels.width } : { h: v / pixels.height }, ratio));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setTyped({});
                    }
                  }}
                />
              </label>
            ))}
            <span className="crop-dialog__unit">px</span>
          </div>
          <div className="crop-dialog__straighten">
            <button type="button" className="btn btn--secondary crop-dialog__shape" aria-pressed={levelling} onClick={() => setLevelling((on) => !on)}>
              <Icon name="level" size={14} />
              Level line
            </button>
            {levelling ? (
              <span className="crop-dialog__hint">Drag along something that should be level or upright.</span>
            ) : (
              <Slider id="crop-straighten" label="Straighten" min={-STRAIGHTEN_MAX} max={STRAIGHTEN_MAX} step={0.1} value={angle} format={(v) => `${v.toFixed(1)}°`} onCheckpoint={() => {}} onChange={setAngle} />
            )}
          </div>
          </div>
        )}

        {pixels && (
          <div className="crop-dialog__shapes" role="group" aria-label="Cut to a shape">
            <button type="button" className="btn btn--secondary crop-dialog__shape" aria-pressed={cut === null} onClick={() => setCut(null)}>
              No shape
            </button>
            {CROP_SHAPES.map((id) => {
              const def = SHAPES.find((s) => s.id === id);
              return (
                def && (
                  <button key={id} type="button" className="btn btn--secondary crop-dialog__shape" aria-pressed={cut === id} aria-label={def.label} title={def.label} onClick={() => setCut(id)}>
                    <svg viewBox="0 0 100 100" width="14" height="14" aria-hidden="true">
                      <path d={def.path} fill="currentColor" fillRule="evenodd" />
                    </svg>
                  </button>
                )
              );
            })}
          </div>
        )}

        <div className="crop-dialog__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setBox(WHOLE);
              setShape("free");
              setCut(null);
              setAngle(0);
              setLevelling(false);
            }}
          >
            Reset
          </button>
          <span className="crop-dialog__spacer" />
          <button type="button" className="btn btn--secondary" onClick={onCancel}>
            Cancel
          </button>
          <button ref={doneRef} type="button" className="btn btn--primary" disabled={waiting} onClick={() => onDone(cropOf(box), cut ?? undefined, angle)}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
