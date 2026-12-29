import type { JSX } from "react";
import {
  BRUSH_MAX,
  BRUSH_MIN,
  MIXES,
  RETOUCH_MODES,
  SYMMETRY_KINDS,
  copies,
  retouches,
  strokes,
  type BrushSettings,
  type CloneSettings,
  type RetouchMode,
  type RetouchSettings,
  type SymmetrySettings,
  type TipSettings,
  type BucketSettings,
  type GradientSettings,
  type PaintSettings,
  type PaintTool,
} from "../lib/paint";
import { ERASER_MB } from "../lib/erase";
import { BrushPicker } from "./BrushPicker";
import { Icon } from "./Icon";
import { Select } from "./Select";
import "./PaintOptions.css";

const MODE_OPTIONS = RETOUCH_MODES.map(([value, label]) => ({ value, label }));
const SYMMETRY_OPTIONS = SYMMETRY_KINDS.map(([value, label]) => ({ value, label }));
const MIX_OPTIONS = [{ value: "off", label: "Off" }, ...MIXES.map(({ id, label }) => ({ value: id, label })), { value: "custom", label: "Custom" }];

const LOG_SPAN = Math.log(BRUSH_MAX / BRUSH_MIN);

/** Brush size (BRUSH_MIN..BRUSH_MAX px) ↔ logarithmic slider position (0..1000). */
const posToSize = (p: number) => Math.round(BRUSH_MIN * (BRUSH_MAX / BRUSH_MIN) ** (p / 1000));
const sizeToPos = (size: number) =>
  Math.round((Math.log(Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, size)) / BRUSH_MIN) / LOG_SPAN) * 1000);

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function PaintSlider(props: {
  id: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  display: string;
  onChange: (value: number) => void;
}): JSX.Element {
  const { id, label, min, max, step = 1, value, display, onChange } = props;
  return (
    <div className="paint-opts__slider">
      <label className="paint-opts__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="paint-opts__range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="paint-opts__val mono">{display}</span>
    </div>
  );
}

/** Photoshop's checkboxes, as toggle buttons (no Windows checkbox), as the Move bar's Auto-select. */
export function PaintToggle({ label, on, onFlip }: { label: string; on: boolean; onFlip: () => void }): JSX.Element {
  return (
    <button type="button" className="btn btn--ghost image-options__check" aria-pressed={on} onClick={onFlip}>
      <span className="image-options__box">{on && <Icon name="check" size={10} />}</span>
      {label}
    </button>
  );
}

/** Options bar controls for the active painting tool in the Image editor. */
export function PaintOptions(props: {
  tool: PaintTool;
  settings: PaintSettings;
  onChange: (settings: PaintSettings) => void;
  /** The Remove brush's AI eraser: on this PC or not, or how much of it is downloaded (%). */
  eraser: boolean | number;
  onGetEraser: () => void;
  onStopEraser: () => void;
}): JSX.Element {
  const { tool, settings, onChange, eraser, onGetEraser, onStopEraser } = props;

  if (strokes(tool)) {
    const tip = settings[tool];
    const curPos = sizeToPos(tip.size);
    const patch = (next: Partial<BrushSettings & CloneSettings & RetouchSettings>) => onChange({ ...settings, [tool]: { ...tip, ...next } });
    const toggle = (label: string, on: boolean, flip: () => void) => <PaintToggle label={label} on={on} onFlip={flip} />;
    // The Mixer brush (the Brush tool only): no Opacity (Flow is its strength) and no tidying, as it lays paint dab by dab.
    const mixer = tool === "brush" && settings.brush.tip.mixer;
    const mixPatch = (next: Partial<TipSettings>) => onChange({ ...settings, brush: { ...settings.brush, tip: { ...settings.brush.tip, ...next } } });
    const { pickup, load, mix } = settings.brush.tip;
    const mixed = MIXES.find((m) => m.pickup === pickup && m.load === load && m.mix === mix)?.id ?? "custom";

    return (
      <>
        {(tool === "brush" || tool === "eraser") && <BrushPicker tool={tool} brush={settings[tool]} onChange={(next) => onChange({ ...settings, [tool]: next })} />}
        <PaintSlider
          id={`paint-opts-${tool}-size`}
          label="Size"
          min={0}
          max={1000}
          value={curPos}
          display={`${Math.round(tip.size)} px`}
          onChange={(p) => {
            const raw = posToSize(p);
            const size =
              raw === tip.size && p !== curPos
                ? Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, tip.size + (p > curPos ? 1 : -1)))
                : raw;
            patch({ size });
          }}
        />
        {/* A stamp or picture tip has its own edges. */}
        {!((tool === "brush" || tool === "eraser") && (settings[tool].tip.stamp || settings[tool].tip.picture)) && <PaintSlider
          id={`paint-opts-${tool}-hardness`}
          label="Hardness"
          min={0}
          max={100}
          value={Math.round(tip.hardness * 100)}
          display={pct(tip.hardness)}
          onChange={(v) => patch({ hardness: v / 100 })}
        />}
        {retouches(tool) && (
          <>
            {/* Liquify moves pixels: there's nothing to blend. */}
            {tool !== "liquify" && (
              <div className="paint-opts__slider">
                <span className="paint-opts__label">Mode</span>
                <Select<RetouchMode> value={settings[tool].mode} options={MODE_OPTIONS} title="Mode" onChange={(mode) => patch({ mode })} />
              </div>
            )}
            <PaintSlider
              id={`paint-opts-${tool}-strength`}
              label="Strength"
              min={1}
              max={100}
              value={Math.round(settings[tool].strength * 100)}
              display={pct(settings[tool].strength)}
              onChange={(v) => patch({ strength: v / 100 })}
            />
          </>
        )}
        {copies(tool) && toggle("Aligned", settings[tool].aligned, () => patch({ aligned: !settings[tool].aligned }))}
        {tool !== "brush" && tool !== "eraser" && toggle("Sample all layers", settings[tool].allLayers, () => patch({ allLayers: !settings[tool].allLayers }))}
        {tool === "remove" && eraser === false && (
          <button type="button" className="btn btn--ghost" onClick={onGetEraser}>
            <Icon name="download" size={12} /> Get the AI eraser ({ERASER_MB} MB)
          </button>
        )}
        {tool === "remove" && typeof eraser === "number" && (
          <>
            <span className="paint-opts__label" role="status">
              Getting the AI eraser… {eraser}%
            </span>
            <button type="button" className="btn btn--ghost" onClick={onStopEraser}>
              Cancel
            </button>
          </>
        )}
        {tool === "smudge" && toggle("Finger painting", settings.smudge.finger, () => patch({ finger: !settings.smudge.finger }))}
        {tool === "liquify" && (
          <div className="segmented paint-opts__seg" role="group" aria-label="Liquify">
            {(
              [
                ["push", "Push"],
                ["grow", "Grow"],
                ["shrink", "Shrink"],
              ] as const
            ).map(([warp, label]) => (
              <button key={warp} type="button" aria-pressed={(settings.liquify.warp ?? "push") === warp} onClick={() => patch({ warp })}>
                {label}
              </button>
            ))}
          </div>
        )}
        {/* The healing tools always heal fully; Blur, Sharpen and Smudge go by Strength. */}
        {(tool === "brush" || tool === "eraser" || tool === "clone") && (
          <>
        {!mixer && <PaintSlider
          id={`paint-opts-${tool}-opacity`}
          label="Opacity"
          min={0}
          max={100}
          value={Math.round(tip.opacity * 100)}
          display={pct(tip.opacity)}
          onChange={(v) => patch({ opacity: v / 100 })}
        />}
        <PaintSlider
          id={`paint-opts-${tool}-flow`}
          label="Flow"
          min={0}
          max={100}
          value={Math.round(tip.flow * 100)}
          display={pct(tip.flow)}
          onChange={(v) => patch({ flow: v / 100 })}
        />
          </>
        )}
        {tool === "brush" && (
          <>
            {/* Wet, Load and Mix themselves are in the brush picker's settings (the bar ran past the window). */}
            <div className="paint-opts__slider">
              <span className="paint-opts__label">Mixer</span>
              <Select<string>
                value={mixer ? mixed : "off"}
                options={MIX_OPTIONS}
                title="Mixer"
                onChange={(id) => {
                  const m = MIXES.find((x) => x.id === id);
                  mixPatch(m ? { mixer: true, pickup: m.pickup, load: m.load, mix: m.mix } : { mixer: id !== "off" });
                }}
              />
            </div>
            {mixer && toggle("Sample all layers", settings.brush.tip.mixAll, () => mixPatch({ mixAll: !settings.brush.tip.mixAll }))}
          </>
        )}
        {(tool === "brush" || tool === "eraser") && (
          <>
            <div className="paint-opts__slider">
              <span className="paint-opts__label">Symmetry</span>
              <Select<SymmetrySettings["kind"]>
                value={settings.symmetry.kind}
                options={SYMMETRY_OPTIONS}
                title="Symmetry"
                onChange={(kind) => onChange({ ...settings, symmetry: { ...settings.symmetry, kind } })}
              />
            </div>
            {settings.symmetry.kind === "round" && (
              <PaintSlider
                id={`paint-opts-${tool}-times`}
                label="Times"
                min={2}
                max={16}
                value={settings.symmetry.count}
                display={String(settings.symmetry.count)}
                onChange={(count) => onChange({ ...settings, symmetry: { ...settings.symmetry, count } })}
              />
            )}
            {!mixer && <PaintToggle label="Hold to tidy shapes" on={settings.tidy} onFlip={() => onChange({ ...settings, tidy: !settings.tidy })} />}
          </>
        )}
      </>
    );
  }

  if (tool === "bucket") {
    const { bucket } = settings;
    const patch = (next: Partial<BucketSettings>) => onChange({ ...settings, bucket: { ...bucket, ...next } });

    return (
      <>
        <PaintSlider
          id="paint-opts-bucket-tolerance"
          label="Tolerance"
          min={0}
          max={255}
          value={Math.round(bucket.tolerance)}
          display={String(Math.round(bucket.tolerance))}
          onChange={(tolerance) => patch({ tolerance })}
        />
        <span className="image-ws__opt-sep" />
        <PaintToggle label="Only touching pixels" on={bucket.contiguous} onFlip={() => patch({ contiguous: !bucket.contiguous })} />
        <span className="image-ws__opt-sep" />
        <PaintSlider
          id="paint-opts-bucket-opacity"
          label="Opacity"
          min={0}
          max={100}
          value={Math.round(bucket.opacity * 100)}
          display={pct(bucket.opacity)}
          onChange={(v) => patch({ opacity: v / 100 })}
        />
      </>
    );
  }

  if (tool === "gradient") {
    const { gradient } = settings;
    const patch = (next: Partial<GradientSettings>) => onChange({ ...settings, gradient: { ...gradient, ...next } });

    return (
      <>
        <div className="segmented paint-opts__seg" role="group" aria-label="Gradient kind">
          <button
            type="button"
            aria-pressed={gradient.kind === "linear"}
            onClick={() => patch({ kind: "linear" })}
          >
            Linear
          </button>
          <button
            type="button"
            aria-pressed={gradient.kind === "radial"}
            onClick={() => patch({ kind: "radial" })}
          >
            Radial
          </button>
        </div>
        <div className="segmented paint-opts__seg" role="group" aria-label="Gradient target">
          <button
            type="button"
            aria-pressed={gradient.to === "background"}
            onClick={() => patch({ to: "background" })}
          >
            To background
          </button>
          <button
            type="button"
            aria-pressed={gradient.to === "clear"}
            onClick={() => patch({ to: "clear" })}
          >
            To see-through
          </button>
        </div>
        <span className="image-ws__opt-sep" />
        <PaintSlider
          id="paint-opts-gradient-opacity"
          label="Opacity"
          min={0}
          max={100}
          value={Math.round(gradient.opacity * 100)}
          display={pct(gradient.opacity)}
          onChange={(v) => patch({ opacity: v / 100 })}
        />
      </>
    );
  }

  return <span className="paint-opts__hint">Click to pick the foreground colour · Alt+click for the background</span>;
}
