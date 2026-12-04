/**
 * Image editor: the targeted layer mask's own settings, as a photo editor's mask properties: Density (how much its black
 * hides) and Feather (its edges softened), both kept as settings on the layer (lib/mask.ts `usedMask`), and Invert.
 */
import type { Clip } from "../project/model";
import type { ClipPatch } from "../project/actions";
import { Slider } from "./Inspector";

/** The largest Feather offered, in picture pixels. */
const MAX_FEATHER = 250;

export function MaskPanel({
  clip,
  layerWidth,
  onCheckpoint,
  onChange,
  onInvert,
}: {
  clip: Clip;
  /** The layer's width in picture pixels (Feather is kept as a share of it, so it follows the layer's size). */
  layerWidth: number;
  onCheckpoint: () => void;
  onChange: (patch: ClipPatch) => void;
  onInvert: () => void;
}) {
  const width = Math.max(1, layerWidth);
  return (
    <section className="insp" aria-label="Layer mask">
      <fieldset className="insp__group">
        <legend>Layer mask</legend>
        <Slider
          id={`mask-${clip.id}-density`}
          label="Density"
          min={0}
          max={100}
          step={1}
          value={Math.round((clip.maskDensity ?? 1) * 100)}
          format={(v) => `${v}%`}
          onCheckpoint={onCheckpoint}
          onChange={(v) => onChange({ maskDensity: v >= 100 ? undefined : v / 100 })}
        />
        <Slider
          id={`mask-${clip.id}-feather`}
          label="Feather"
          min={0}
          max={MAX_FEATHER}
          step={1}
          value={Math.round((clip.maskFeather ?? 0) * width)}
          format={(v) => `${v} px`}
          onCheckpoint={onCheckpoint}
          onChange={(v) => onChange({ maskFeather: v > 0 ? v / width : undefined })}
        />
        <button type="button" className="btn btn--secondary" onClick={onInvert}>
          Invert
        </button>
      </fieldset>
    </section>
  );
}
