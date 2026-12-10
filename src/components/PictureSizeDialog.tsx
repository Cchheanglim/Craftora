import { useEffect, useRef, useState } from "react";
import { MAX_IMAGE_SIDE } from "../project/model";
import { ColorField } from "./Inspector";
import { Icon } from "./Icon";
import "./PictureSizeDialog.css";

/** Where the old picture sits in the new one: 0, 0.5 or 1 across and down (left/top, middle, right/bottom). */
export type Anchor = readonly [number, number];

const ANCHORS: { at: Anchor; label: string }[] = [0, 0.5, 1].flatMap((y) =>
  [0, 0.5, 1].map((x) => ({ at: [x, y] as const, label: `${["Top", "Middle", "Bottom"][y * 2]} ${["left", "centre", "right"][x * 2]}`.replace("Middle centre", "Centre") })),
);

const side = (v: number) => Math.max(16, Math.min(MAX_IMAGE_SIDE, Math.round(v)));

/**
 * Image > Image size and Image > Canvas size, as photo editors have them. Image size: everything on the picture grows or
 * shrinks with it, its shape kept (W and H linked). Canvas size: room added or cut round the layers from the anchor, the
 * layers keeping their size and place; the new room shows the picture's background (a colour, or see-through).
 */
export function PictureSizeDialog({
  mode,
  width,
  height,
  background,
  onDone,
  onCancel,
}: {
  mode: "image" | "canvas";
  width: number;
  height: number;
  /** The picture's background: #rrggbb, or "" for see-through. */
  background: string;
  onDone: (width: number, height: number, anchor: Anchor, background: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [w, setW] = useState(String(width));
  const [h, setH] = useState(String(height));
  const [anchor, setAnchor] = useState<Anchor>([0.5, 0.5]);
  const [colour, setColour] = useState(background || "#ffffff");
  const [clear, setClear] = useState(background === "");
  const image = mode === "image";

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);

  // Image size keeps the shape: typing one side sets the other.
  const type = (which: "w" | "h", text: string) => {
    (which === "w" ? setW : setH)(text);
    const v = Number(text);
    if (!image || !Number.isFinite(v) || v <= 0) return;
    if (which === "w") setH(String(Math.round((v * height) / width)));
    else setW(String(Math.round((v * width) / height)));
  };

  const done = () => {
    const [tw, th] = [Number(w), Number(h)];
    if (!Number.isFinite(tw) || !Number.isFinite(th) || tw <= 0 || th <= 0) return onCancel();
    // Image size: shrunk as a whole when a side would pass the largest picture, so the shape stays.
    const k = image ? Math.min(1, MAX_IMAGE_SIDE / tw, MAX_IMAGE_SIDE / th) : 1;
    onDone(side(tw * k), side(th * k), anchor, clear ? "" : colour);
  };

  const field = (which: "w" | "h") => (
    <label className="size-dialog__px">
      <span>{which === "w" ? "W" : "H"}</span>
      <input
        className="field mono"
        inputMode="numeric"
        value={which === "w" ? w : h}
        onChange={(e) => type(which, e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && done()}
        autoFocus={which === "w"}
        onFocus={(e) => e.currentTarget.select()}
      />
    </label>
  );

  return (
    <dialog
      ref={ref}
      className="size-dialog"
      aria-labelledby="size-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="size-dialog__box">
        <h2 id="size-dialog-title">{image ? "Image size" : "Canvas size"}</h2>
        <div className="size-dialog__now">
          Now <span className="mono">{width} × {height}</span> px
        </div>

        <div className="size-dialog__row">
          {field("w")}
          {image && <Icon name="link" size={13} />}
          {field("h")}
          <span className="size-dialog__unit">px</span>
        </div>

        {image ? (
          <p className="size-dialog__hint">Photos, text and shapes grow or shrink with the picture.</p>
        ) : (
          <>
            <div className="size-dialog__row size-dialog__row--top">
              <span className="size-dialog__label">Anchor</span>
              <div className="size-dialog__anchors" role="group" aria-label="Anchor">
                {ANCHORS.map(({ at, label }) => (
                  <button
                    key={label}
                    type="button"
                    className="size-dialog__anchor"
                    aria-label={label}
                    aria-pressed={at[0] === anchor[0] && at[1] === anchor[1]}
                    onClick={() => setAnchor(at)}
                  />
                ))}
              </div>
            </div>
            <div className="size-dialog__row size-dialog__row--top">
              <span className="size-dialog__label">New room</span>
              <div className="size-dialog__room">
                <label className="size-dialog__check">
                  <input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
                  See-through
                </label>
                {!clear && <ColorField color={colour} onChange={setColour} label="Background colour" />}
              </div>
            </div>
            <p className="size-dialog__hint">Layers keep their size and place; the picture grows or is cut round them.</p>
          </>
        )}

        <div className="size-dialog__actions">
          <button type="button" className="btn btn--secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={done}>
            OK
          </button>
        </div>
      </div>
    </dialog>
  );
}
