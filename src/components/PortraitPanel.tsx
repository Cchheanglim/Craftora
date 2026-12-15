import { LAYER_FX, hasFaceColour, needsParts, newLayerFx, type LayerFx, type LayerFxKind } from "../project/layerFx";
import { ColorField } from "./Inspector";
import { PaintSlider } from "./PaintOptions";
import "./StickersPanel.css";

/** The automatic portrait effects, in the panel's order. */
const KINDS = LAYER_FX.filter((l) => l.group === "portrait");

/** Each colour effect's ready colours, its starting one first. */
const SWATCHES: Partial<Record<LayerFxKind, { label: string; value: string }[]>> = {
  iris: [
    { label: "Blue", value: "#3d7fc4" },
    { label: "Green", value: "#4f9a5a" },
    { label: "Hazel", value: "#8a6a32" },
    { label: "Brown", value: "#6b4226" },
    { label: "Grey", value: "#7d8a96" },
    { label: "Violet", value: "#7a55b0" },
  ],
  lips: [
    { label: "Rose", value: "#c2556b" },
    { label: "Red", value: "#b8222d" },
    { label: "Coral", value: "#e0685a" },
    { label: "Berry", value: "#8e2a4f" },
    { label: "Nude", value: "#b9786a" },
    { label: "Plum", value: "#6e2b48" },
  ],
  blush: [
    { label: "Pink", value: "#e8879b" },
    { label: "Peach", value: "#f0a07a" },
    { label: "Rose", value: "#d46a7e" },
    { label: "Coral", value: "#ef7f6a" },
  ],
  hair: [
    { label: "Copper", value: "#b5562b" },
    { label: "Blonde", value: "#d9b26a" },
    { label: "Brown", value: "#5a3a22" },
    { label: "Black", value: "#1e1a18" },
    { label: "Red", value: "#9e1f24" },
    { label: "Pink", value: "#e07aa6" },
    { label: "Blue", value: "#3b6fd1" },
  ],
};

/**
 * The Image editor's Portrait tool: sliders that change every face found in the picked photo (layerFx.ts group
 * "portrait", drawn by lib/portrait.ts), each one an effect in the layer's stack (0 takes it away again).
 */
export function PortraitPanel({ status, ready, parts, stack, onChange }: {
  /** What's happening: the face being found, how many were, or why the sliders can't work. */
  status: string;
  /** Faces were found in the picked photo. */
  ready: boolean;
  /** Its hair and skin were found too (Hair colour needs them). */
  parts: boolean;
  stack: LayerFx[];
  /** Effect `kind` changed by `patch` (Amount 0: off); `step`: a step of its own (a slider grabbed starts one, its moves land in it). */
  onChange: (kind: LayerFxKind, patch: Partial<LayerFx>, step: boolean) => void;
}) {
  return (
    <section className="fx-panel stickers" aria-label="Portrait">
      <p className="stickers__hint" role="status">
        {status}
      </p>
      <fieldset className="portrait__sliders" disabled={!ready}>
        {KINDS.map(({ kind, label }) => {
          const fx = stack.find((f) => f.kind === kind);
          const amount = fx?.amount ?? 0;
          const grab = () => ready && onChange(kind, { amount }, true);
          // Hair colour without the parts found: nothing to colour, so it can't be used.
          if (needsParts(kind) && !parts) return null;
          return (
            <div key={kind}>
              <div onPointerDownCapture={grab} onKeyDownCapture={grab}>
                <PaintSlider id={`portrait-${kind}`} label={label} min={0} max={100} value={Math.round(amount * 100)} display={`${Math.round(amount * 100)}%`} onChange={(v) => onChange(kind, { amount: v / 100 }, false)} />
              </div>
              {hasFaceColour(kind) && (
                // A colour picked while it's off turns it on at its starting strength.
                <ColorField
                  label={`${label}: colour`}
                  swatches={SWATCHES[kind]}
                  color={fx?.colour ?? newLayerFx(kind, "").colour}
                  onCheckpoint={() => onChange(kind, { amount }, true)}
                  onChange={(colour, live) => onChange(kind, { colour, ...(!fx && { amount: newLayerFx(kind, "").amount }) }, !live)}
                />
              )}
            </div>
          );
        })}
      </fieldset>
    </section>
  );
}
