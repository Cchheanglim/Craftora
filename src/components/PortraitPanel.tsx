import { LAYER_FX, type LayerFx, type LayerFxKind } from "../project/layerFx";
import { PaintSlider } from "./PaintOptions";
import "./StickersPanel.css";

/** The automatic portrait effects, in the panel's order. */
const KINDS = LAYER_FX.filter((l) => l.group === "portrait");

/**
 * The Image editor's Portrait tool: sliders that change every face found in the picked photo (layerFx.ts group
 * "portrait", drawn by lib/portrait.ts), each one an effect in the layer's stack (0 takes it away again).
 */
export function PortraitPanel({ status, ready, stack, onChange }: {
  /** What's happening: the face being found, how many were, or why the sliders can't work. */
  status: string;
  /** Faces were found in the picked photo. */
  ready: boolean;
  stack: LayerFx[];
  /** Effect `kind` at `amount` (0: off); `step`: a step of its own (a slider grabbed starts one, its moves land in it). */
  onChange: (kind: LayerFxKind, amount: number, step: boolean) => void;
}) {
  return (
    <section className="fx-panel stickers" aria-label="Portrait">
      <p className="stickers__hint" role="status">
        {status}
      </p>
      <fieldset className="portrait__sliders" disabled={!ready}>
        {KINDS.map(({ kind, label }) => {
          const amount = stack.find((f) => f.kind === kind)?.amount ?? 0;
          return (
            <div key={kind} onPointerDownCapture={() => ready && onChange(kind, amount, true)} onKeyDownCapture={() => ready && onChange(kind, amount, true)}>
              <PaintSlider id={`portrait-${kind}`} label={label} min={0} max={100} value={Math.round(amount * 100)} display={`${Math.round(amount * 100)}%`} onChange={(v) => onChange(kind, v / 100, false)} />
            </div>
          );
        })}
      </fieldset>
    </section>
  );
}
