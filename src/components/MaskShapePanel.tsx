import { MASKS, maskOutline, maskParams, type MaskKind } from "../project/maskShapes";
import type { Clip } from "../project/model";
import type { ClipPatch } from "../project/actions";
import { Icon } from "./Icon";
import { KeyDiamond } from "./KeyDiamond";
import { Slider } from "./Inspector";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const deg = (v: number) => `${Math.round(v)}°`;

/** A tile's little picture of the shape inside a frame (its outline at a tile's size). */
function MaskSample({ kind }: { kind: MaskKind }) {
  const own = MASKS.find((m) => m.kind === kind)!;
  return (
    <svg className="insp__mask-sample" viewBox="-0.6 -0.45 1.2 0.9" aria-hidden="true">
      <rect x="-0.55" y="-0.4" width="1.1" height="0.8" rx="0.04" />
      <path d={maskOutline({ kind, w: own.w * 0.8, h: own.h * 0.8, round: 0.25 })} />
    </svg>
  );
}

/**
 * Video → Mask: the clip shows only inside a shape (maskShapes.ts), as in the popular editor. Drag the mask on the preview
 * to move it; its corner sizes it, its sides stretch it, the dot under it turns it.
 */
export function MaskShapePanel({ clip, onChange, onCheckpoint }: { clip: Clip; onChange: (patch: ClipPatch, live?: boolean) => void; onCheckpoint: () => void }) {
  const mask = maskParams(clip);
  // A new shape starts in the middle at its own size; the soft edge and Invert carry over.
  const pick = (kind?: MaskKind) =>
    onChange(
      kind
        ? { maskShape: kind, maskX: undefined, maskY: undefined, maskW: undefined, maskH: undefined, maskAngle: undefined, maskRound: undefined }
        : { maskShape: undefined, maskX: undefined, maskY: undefined, maskW: undefined, maskH: undefined, maskAngle: undefined, maskSoft: undefined, maskRound: undefined, maskInvert: undefined, keys: withoutMaskKeys(clip) },
    );
  const sized = mask && mask.kind !== "split";
  return (
    <fieldset className="insp__group">
      <legend className="insp__field-head">
        Mask
        {mask && <KeyDiamond group="mask" />}
      </legend>
      <div className="insp__styles">
        <button type="button" className="insp__style" aria-pressed={!mask} onClick={() => pick()}>
          <Icon name="x" size={18} className="insp__mask-none" />
          <span>None</span>
        </button>
        {MASKS.map((m) => (
          <button key={m.kind} type="button" className="insp__style" aria-pressed={mask?.kind === m.kind} onClick={() => mask?.kind !== m.kind && pick(m.kind)}>
            <MaskSample kind={m.kind} />
            <span>{m.label}</span>
          </button>
        ))}
      </div>
      {mask && (
        <>
          <button type="button" className="btn btn--secondary insp__mask-invert" aria-pressed={mask.invert} onClick={() => onChange({ maskInvert: !mask.invert || undefined })}>
            <Icon name="flip" size={14} />
            Invert
          </button>
          <p className="insp__hint">Drag the mask on the preview to move it. Its corner sizes it, its sides stretch it, the dot below turns it.</p>
          {sized && mask.kind !== "band" && (
            <Slider id="insp-mask-w" label="Width" min={0.05} max={3} step={0.01} value={mask.w} format={pct} onCheckpoint={onCheckpoint} onChange={(maskW) => onChange({ maskW }, true)} />
          )}
          {sized && <Slider id="insp-mask-h" label="Height" min={0.02} max={3} step={0.01} value={mask.h} format={pct} onCheckpoint={onCheckpoint} onChange={(maskH) => onChange({ maskH }, true)} />}
          <Slider id="insp-mask-angle" label="Rotation" min={-180} max={180} step={1} value={mask.angle} format={deg} onCheckpoint={onCheckpoint} onChange={(maskAngle) => onChange({ maskAngle }, true)} />
          <Slider id="insp-mask-soft" label="Feather" min={0} max={0.5} step={0.005} value={mask.soft} format={(v) => pct(v * 2)} onCheckpoint={onCheckpoint} onChange={(maskSoft) => onChange({ maskSoft }, true)} />
          {mask.kind === "rect" && (
            <Slider id="insp-mask-round" label="Round corners" min={0} max={1} step={0.01} value={mask.round} format={pct} onCheckpoint={onCheckpoint} onChange={(maskRound) => onChange({ maskRound }, true)} />
          )}
        </>
      )}
    </fieldset>
  );
}

/** The clip's keyframes without the mask's (taking the mask off). */
function withoutMaskKeys(clip: Clip): Clip["keys"] {
  if (!clip.keys) return undefined;
  const keys = Object.fromEntries(Object.entries(clip.keys).filter(([prop]) => !prop.startsWith("mask")));
  return Object.keys(keys).length ? keys : undefined;
}
