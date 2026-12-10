import { useEffect, useRef } from "react";
import { LAYER_FX, type LayerFx } from "../project/layerFx";
import { FxSettings } from "./LayerFxStack";
import "./FxWindow.css";

/**
 * Filter > Light and texture > …: a small window beside the picture with the new effect's settings, as photo editors'
 * filter windows; the picture shows each change as it's made (and a light's dot stays draggable on it). OK keeps it,
 * Cancel or Escape takes it away again.
 */
export function FxWindow({ fx, onChange, onOk, onCancel }: { fx: LayerFx; onChange: (patch: Partial<LayerFx>) => void; onOk: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    // Not modal: the picture stays in reach.
    if (el && !el.open) el.show();
  }, []);
  const label = LAYER_FX.find((l) => l.kind === fx.kind)?.label ?? fx.kind;
  return (
    <dialog
      ref={ref}
      className="fx-window"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
        if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) onOk();
      }}
    >
      <h2>{label}</h2>
      {/* One undo step for the whole window: its changes join the step that added it. */}
      <FxSettings fx={fx} onCheckpoint={() => {}} onChange={(patch) => onChange(patch)} />
      <div className="fx-window__actions">
        <button type="button" className="btn btn--secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={onOk} autoFocus>
          OK
        </button>
      </div>
    </dialog>
  );
}
