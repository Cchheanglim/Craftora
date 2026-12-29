/**
 * Image editor: an adjustment layer's settings (project/adjustments.ts) in the Properties panel's Adjust tab. Levels and
 * Curves draw over the histogram of the layers under the adjustment layer, as a photo editor's do; the other kinds are
 * sliders. Every change is a live edit; a drag or a typed number is one undo step (`onCheckpoint` first).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ADJUSTMENT_KINDS,
  CURVE_START,
  LEVELS_START,
  adjustmentLabel,
  autoRange,
  curveTable,
  histogram,
  type Adjustment,
  type Channel,
  type CurvePoints,
  type LevelsSet,
  type Tone,
} from "../project/adjustments";
import type { Clip, Project } from "../project/model";
import { composeCanvas } from "../lib/compose";
import { inDesktopApp } from "../lib/engine";
import { Icon } from "./Icon";
import { ColorField, Slider } from "./Inspector";
import { Select } from "./Select";
import "./AdjustmentPanel.css";

const CHANNELS: { id: Channel; label: string }[] = [
  { id: "rgb", label: "RGB" },
  { id: "r", label: "Red" },
  { id: "g", label: "Green" },
  { id: "b", label: "Blue" },
];
const TONES: { id: Tone; label: string }[] = [
  { id: "shadows", label: "Shadows" },
  { id: "midtones", label: "Midtones" },
  { id: "highlights", label: "Highlights" },
];
const LEVELS_PRESETS: { value: string; label: string; set: LevelsSet }[] = [
  { value: "default", label: "Default", set: LEVELS_START },
  { value: "darker", label: "Darker", set: [15, 0.85, 255, 0, 255] },
  { value: "lighter", label: "Lighter", set: [0, 1.25, 240, 0, 255] },
  { value: "contrast", label: "More contrast", set: [20, 1, 235, 0, 255] },
  { value: "strong", label: "Strong contrast", set: [40, 1, 215, 0, 255] },
  { value: "mid-up", label: "Midtones brighter", set: [0, 1.4, 255, 0, 255] },
  { value: "mid-down", label: "Midtones darker", set: [0, 0.7, 255, 0, 255] },
];
const CURVE_PRESETS: { value: string; label: string; points: CurvePoints }[] = [
  { value: "default", label: "Default", points: CURVE_START },
  { value: "lighter", label: "Lighter", points: [[0, 0], [128, 160], [255, 255]] },
  { value: "darker", label: "Darker", points: [[0, 0], [128, 96], [255, 255]] },
  { value: "contrast", label: "More contrast", points: [[0, 0], [64, 52], [192, 204], [255, 255]] },
  { value: "strong", label: "Strong contrast", points: [[0, 0], [64, 40], [192, 216], [255, 255]] },
  { value: "fade", label: "Faded", points: [[0, 40], [255, 225]] },
  { value: "negative", label: "Negative", points: [[0, 255], [255, 0]] },
];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where a pointer is in an SVG's own units (its viewBox), whatever the panel's width. */
function svgPoint(svg: SVGSVGElement, e: { clientX: number; clientY: number }): [number, number] {
  const m = svg.getScreenCTM();
  if (!m) return [0, 0];
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  return [p.x, p.y];
}

/**
 * The histogram of the layers under the adjustment layer, drawn small and a moment after the last change (none in a
 * browser, where photos can't be read back).
 */
function useHistogram(project: Project, clipId: string, channel: Channel): number[] | null {
  const [pixels, setPixels] = useState<Uint8ClampedArray | null>(null);
  // Remade only when another layer (or the picture) changes, not on every move of this layer's own sliders.
  const others = project.clips.filter((c) => c.id !== clipId);
  const seen = useRef<{ clips: Clip[]; version: number }>({ clips: [], version: 0 });
  if (others.length !== seen.current.clips.length || others.some((c, i) => c !== seen.current.clips[i])) seen.current = { clips: others, version: seen.current.version + 1 };
  const latest = useRef(project);
  latest.current = project;
  const { width = 0, height = 0 } = project.image ?? {};
  useEffect(() => {
    if (!inDesktopApp || !width || !height) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      const scale = Math.min(1, 320 / Math.max(width, height));
      try {
        const canvas = await composeCanvas(latest.current, { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), below: clipId });
        if (live) setPixels(canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data);
      } catch {
        if (live) setPixels(null);
      }
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [seen.current.version, clipId, width, height]);
  return useMemo(() => (pixels ? histogram(pixels, channel) : null), [pixels, channel]);
}

/** The histogram's shape over a 256-wide box `h` tall (the tallest bars cut off at the busiest non-edge value). */
function histogramPath(counts: number[] | null, h: number): string {
  if (!counts) return "";
  const top = Math.max(1, ...counts.slice(2, 254));
  return `M0 ${h} ${counts.map((v, i) => `L${i} ${(h - Math.min(1, v / top) * h).toFixed(1)}`).join(" ")} L255 ${h} Z`;
}

function Segmented<T extends string>({ items, value, onPick, label }: { items: { id: T; label: string }[]; value: T; onPick: (id: T) => void; label: string }) {
  return (
    <div className="segmented adj__seg" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.id} type="button" aria-pressed={item.id === value} onClick={() => onPick(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** A number box that takes typed values (clamped) and makes one undo step per visit. */
function NumberBox({ value, min, max, digits = 0, label, onCheckpoint, onChange }: { value: number; min: number; max: number; digits?: number; label: string; onCheckpoint: () => void; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className="mono adj__number"
      aria-label={label}
      inputMode="decimal"
      value={text ?? value.toFixed(digits)}
      onFocus={() => onCheckpoint()}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(clamp(v, min, max));
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

interface Props {
  project: Project;
  clip: Clip & { adjustment: Adjustment };
  onCheckpoint: () => void;
  onChange: (adjustment: Adjustment) => void;
}

export function AdjustmentPanel({ project, clip, onCheckpoint, onChange }: Props) {
  const adj = clip.adjustment;
  const [channel, setChannel] = useState<Channel>("rgb");
  const [tone, setTone] = useState<Tone>("midtones");
  const graphs = adj.kind === "levels" || adj.kind === "curves" || adj.kind === "threshold";
  const counts = useHistogram(project, clip.id, graphs ? (adj.kind === "threshold" ? "rgb" : channel) : "rgb");
  const slider = (key: "brightness" | "contrast" | "hue" | "saturation" | "lightness" | "steps" | "threshold", label: string, min: number, max: number, start = 0, format = (v: number) => String(v)) => (
    <Slider id={`adj-${clip.id}-${key}`} label={label} min={min} max={max} step={1} value={adj[key] ?? start} format={format} onCheckpoint={onCheckpoint} onChange={(v) => onChange({ ...adj, [key]: v })} />
  );
  const reset = () => {
    onCheckpoint();
    onChange(ADJUSTMENT_KINDS.find((k) => k.kind === adj.kind)!.start);
  };

  return (
    <section className="insp adj" aria-label={adjustmentLabel(adj.kind)}>
      <header className="insp__head">
        <Icon name="adjustment" size={14} />
        <h2 className="truncate">{clip.name || adjustmentLabel(adj.kind)}</h2>
      </header>

      {adj.kind === "levels" && (
        <LevelsSettings adj={adj} channel={channel} onChannel={setChannel} counts={counts} onCheckpoint={onCheckpoint} onChange={onChange} />
      )}
      {adj.kind === "curves" && (
        <CurvesSettings adj={adj} channel={channel} onChannel={setChannel} counts={counts} onCheckpoint={onCheckpoint} onChange={onChange} />
      )}
      {adj.kind === "brightness" && (
        <fieldset className="insp__group">
          {slider("brightness", "Brightness", -100, 100)}
          {slider("contrast", "Contrast", -100, 100)}
        </fieldset>
      )}
      {adj.kind === "hue" && (
        <fieldset className="insp__group">
          {adj.colorize ? slider("hue", "Hue", 0, 360, 0, (v) => `${v}°`) : slider("hue", "Hue", -180, 180, 0, (v) => `${v}°`)}
          {adj.colorize ? slider("saturation", "Saturation", 0, 100, 25) : slider("saturation", "Saturation", -100, 100)}
          {slider("lightness", "Lightness", -100, 100)}
          <label className="option">
            <input
              type="checkbox"
              checked={Boolean(adj.colorize)}
              onChange={(e) => {
                onCheckpoint();
                onChange({ ...adj, colorize: e.target.checked || undefined, hue: 0, saturation: e.target.checked ? 25 : 0 });
              }}
            />
            <span>Colourise</span>
          </label>
        </fieldset>
      )}
      {adj.kind === "balance" && (
        <>
          <Segmented items={TONES} value={tone} onPick={setTone} label="Tones" />
          <fieldset className="insp__group adj__balance">
            {(["Cyan / Red", "Magenta / Green", "Yellow / Blue"] as const).map((label, i) => (
              <Slider
                key={label}
                id={`adj-${clip.id}-balance-${i}`}
                label={label}
                min={-100}
                max={100}
                step={1}
                value={adj.balance?.[tone]?.[i] ?? 0}
                format={String}
                onCheckpoint={onCheckpoint}
                onChange={(v) => {
                  const shift = [...(adj.balance?.[tone] ?? [0, 0, 0])] as [number, number, number];
                  shift[i] = v;
                  onChange({ ...adj, balance: { ...adj.balance, [tone]: shift } });
                }}
              />
            ))}
          </fieldset>
        </>
      )}
      {adj.kind === "bw" && (
        <fieldset className="insp__group">
          {(["Reds", "Greens", "Blues"] as const).map((label, i) => (
            <Slider
              key={label}
              id={`adj-${clip.id}-mix-${i}`}
              label={label}
              min={-200}
              max={300}
              step={1}
              value={(adj.mix ?? [40, 40, 20])[i]}
              format={(v) => `${v}%`}
              onCheckpoint={onCheckpoint}
              onChange={(v) => {
                const mix = [...(adj.mix ?? [40, 40, 20])] as [number, number, number];
                mix[i] = v;
                onChange({ ...adj, mix });
              }}
            />
          ))}
          <label className="option">
            <input
              type="checkbox"
              checked={Boolean(adj.tint)}
              onChange={(e) => {
                onCheckpoint();
                onChange({ ...adj, tint: e.target.checked ? "#e2c38f" : undefined });
              }}
            />
            <span>Tint</span>
          </label>
          {adj.tint && <ColorField label="Tint colour" color={adj.tint} onCheckpoint={onCheckpoint} onChange={(tint) => onChange({ ...adj, tint })} />}
        </fieldset>
      )}
      {adj.kind === "posterize" && <fieldset className="insp__group">{slider("steps", "Levels", 2, 255, 4)}</fieldset>}
      {adj.kind === "threshold" && (
        <>
          <svg className="adj__graph" viewBox="-6 -2 268 92" aria-hidden="true">
            <rect x="0" y="0" width="256" height="88" className="adj__bg" />
            <path d={histogramPath(counts, 88)} className="adj__hist" />
            <line x1={adj.threshold ?? 128} y1="0" x2={adj.threshold ?? 128} y2="88" className="adj__mark" />
          </svg>
          <fieldset className="insp__group">{slider("threshold", "Level", 1, 255, 128)}</fieldset>
        </>
      )}
      {adj.kind === "gradient" && (
        <fieldset className="insp__group">
          <ColorField label="Darks become" color={(adj.colours ?? ["#000000", "#ffffff"])[0]} onCheckpoint={onCheckpoint} onChange={(c) => onChange({ ...adj, colours: [c, (adj.colours ?? ["#000000", "#ffffff"])[1]] })} />
          <ColorField label="Lights become" color={(adj.colours ?? ["#000000", "#ffffff"])[1]} onCheckpoint={onCheckpoint} onChange={(c) => onChange({ ...adj, colours: [(adj.colours ?? ["#000000", "#ffffff"])[0], c] })} />
          <label className="option">
            <input
              type="checkbox"
              checked={Boolean(adj.reverse)}
              onChange={(e) => {
                onCheckpoint();
                onChange({ ...adj, reverse: e.target.checked || undefined });
              }}
            />
            <span>Reverse</span>
          </label>
        </fieldset>
      )}
      {adj.kind === "invert" && <p className="insp__hint">Every colour under this layer turns into its opposite. Paint its mask to keep parts as they were.</p>}

      {adj.kind !== "invert" && (
        <div className="adj__buttons">
          {(adj.kind === "levels" || adj.kind === "curves") && (
            <button
              type="button"
              className="btn btn--secondary"
              disabled={!counts}
              onClick={() => {
                if (!counts) return;
                // The darkest and brightest 0.1% of the picture under it become black and white.
                const [black, white] = autoRange(counts);
                onCheckpoint();
                onChange(adj.kind === "levels" ? { ...adj, levels: { ...adj.levels, [channel]: [black, 1, white, 0, 255] } } : { ...adj, curves: { ...adj.curves, [channel]: [[black, 0], [white, 255]] } });
              }}
            >
              Auto
            </button>
          )}
          <button type="button" className="btn btn--secondary" onClick={reset}>
            Reset
          </button>
        </div>
      )}
    </section>
  );
}

interface GraphProps {
  adj: Adjustment;
  channel: Channel;
  onChannel: (c: Channel) => void;
  counts: number[] | null;
  onCheckpoint: () => void;
  onChange: (a: Adjustment) => void;
}

type LevelsHandle = "black" | "grey" | "white" | "outBlack" | "outWhite";

function LevelsSettings({ adj, channel, onChannel, counts, onCheckpoint, onChange }: GraphProps) {
  const set = adj.levels?.[channel] ?? LEVELS_START;
  const [black, gamma, white, outBlack, outWhite] = set;
  const put = (next: LevelsSet) => onChange({ ...adj, levels: { ...adj.levels, [channel]: next } });
  // The grey slider sits where the output is halfway (t^(1/gamma) = 0.5).
  const greyAt = black + (white - black) * Math.pow(0.5, gamma);
  const inputs = useRef<SVGSVGElement>(null);
  const outputs = useRef<SVGSVGElement>(null);
  const drag = useRef<{ handle: LevelsHandle; pointer: number } | null>(null);
  const preset = LEVELS_PRESETS.find((p) => same(p.set, set) && channel === "rgb")?.value ?? "custom";

  // The handle nearest the pointer is the one dragged.
  const start = (e: ReactPointerEvent<SVGSVGElement>, svg: SVGSVGElement | null, handles: [LevelsHandle, number][]) => {
    if (!svg) return;
    const [x] = svgPoint(svg, e);
    const [handle] = handles.reduce((best, h) => (Math.abs(h[1] - x) < Math.abs(best[1] - x) ? h : best));
    onCheckpoint();
    drag.current = { handle, pointer: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    move(e, svg);
  };
  const move = (e: { pointerId: number; clientX: number; clientY: number }, svg: SVGSVGElement | null) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId || !svg) return;
    const x = Math.round(clamp(svgPoint(svg, e)[0], 0, 255));
    if (d.handle === "black") put([clamp(x, 0, white - 2), gamma, white, outBlack, outWhite]);
    else if (d.handle === "white") put([black, gamma, clamp(x, black + 2, 255), outBlack, outWhite]);
    else if (d.handle === "grey") {
      const t = clamp((x - black) / Math.max(1, white - black), 0.01, 0.99);
      put([black, Math.round(clamp(Math.log(t) / Math.log(0.5), 0.1, 9.99) * 100) / 100, white, outBlack, outWhite]);
    } else if (d.handle === "outBlack") put([black, gamma, white, clamp(x, 0, 255), outWhite]);
    else put([black, gamma, white, outBlack, clamp(x, 0, 255)]);
  };
  const end = () => (drag.current = null);
  const triangle = (x: number, fill: string) => <path d={`M${x} 0l6 9h-12z`} fill={fill} className="adj__handle" />;

  return (
    <>
      <div className="adj__field">
        <span>Preset</span>
        <Select
          value={preset}
          options={[...LEVELS_PRESETS.map(({ value, label }) => ({ value, label })), { value: "custom", label: "Custom", disabled: true }]}
          onChange={(v) => {
            const p = LEVELS_PRESETS.find((x) => x.value === v);
            if (!p) return;
            onCheckpoint();
            onChange({ ...adj, levels: p.value === "default" ? undefined : { rgb: p.set } });
          }}
        />
      </div>
      <Segmented items={CHANNELS} value={channel} onPick={onChannel} label="Channel" />
      <svg ref={inputs} className="adj__graph adj__graph--grab" viewBox="-6 -2 268 136" role="img" aria-label="Input levels" onPointerDown={(e) => start(e, inputs.current, [["black", black], ["grey", greyAt], ["white", white]])} onPointerMove={(e) => move(e, inputs.current)} onPointerUp={end} onPointerCancel={end}>
        <rect x="0" y="0" width="256" height="120" className="adj__bg" />
        <path d={histogramPath(counts, 120)} className="adj__hist" />
        <g transform="translate(0,123)">
          {triangle(black, "#000")}
          {triangle(greyAt, "#808080")}
          {triangle(white, "#fff")}
        </g>
      </svg>
      <div className="adj__numbers adj__numbers--3">
        <NumberBox label="Input black" value={black} min={0} max={white - 2} onCheckpoint={onCheckpoint} onChange={(v) => put([v, gamma, white, outBlack, outWhite])} />
        <NumberBox label="Midtones" value={gamma} min={0.1} max={9.99} digits={2} onCheckpoint={onCheckpoint} onChange={(v) => put([black, v, white, outBlack, outWhite])} />
        <NumberBox label="Input white" value={white} min={black + 2} max={255} onCheckpoint={onCheckpoint} onChange={(v) => put([black, gamma, v, outBlack, outWhite])} />
      </div>
      <div className="adj__label">Output levels</div>
      <svg ref={outputs} className="adj__graph adj__graph--grab" viewBox="-6 -2 268 26" role="img" aria-label="Output levels" onPointerDown={(e) => start(e, outputs.current, [["outBlack", outBlack], ["outWhite", outWhite]])} onPointerMove={(e) => move(e, outputs.current)} onPointerUp={end} onPointerCancel={end}>
        <defs>
          <linearGradient id="adj-out">
            <stop offset="0" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="256" height="11" fill="url(#adj-out)" className="adj__edge" />
        <g transform="translate(0,13)">
          {triangle(outBlack, "#000")}
          {triangle(outWhite, "#fff")}
        </g>
      </svg>
      <div className="adj__numbers adj__numbers--2">
        <NumberBox label="Output black" value={outBlack} min={0} max={255} onCheckpoint={onCheckpoint} onChange={(v) => put([black, gamma, white, v, outWhite])} />
        <NumberBox label="Output white" value={outWhite} min={0} max={255} onCheckpoint={onCheckpoint} onChange={(v) => put([black, gamma, white, outBlack, v])} />
      </div>
    </>
  );
}

function CurvesSettings({ adj, channel, onChannel, counts, onCheckpoint, onChange }: GraphProps) {
  const points = adj.curves?.[channel] ?? CURVE_START;
  const table = useMemo(() => curveTable(points), [points]);
  const [picked, setPicked] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; pointer: number } | null>(null);
  const put = (next: CurvePoints) => onChange({ ...adj, curves: { ...adj.curves, [channel]: next } });
  const preset = channel === "rgb" ? (CURVE_PRESETS.find((p) => same(p.points, points))?.value ?? "custom") : "custom";
  useEffect(() => setPicked(null), [channel]);
  const at = picked !== null && picked < points.length ? points[picked] : null;

  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!svg.current) return;
    const [gx, gy] = svgPoint(svg.current, e);
    const [x, y] = [clamp(Math.round(gx), 0, 255), clamp(Math.round(255 - gy), 0, 255)];
    let index = points.findIndex(([px, py]) => Math.hypot(px - gx, 255 - py - gy) < 10);
    onCheckpoint();
    if (index < 0) {
      // A click on the line (or near it) adds a point there, between its neighbours.
      if (Math.abs(table[x] - y) > 14 || points.some(([px]) => px === x)) return;
      const next = [...points, [x, Math.round(table[x])] as [number, number]].sort((a, b) => a[0] - b[0]);
      index = next.findIndex(([px]) => px === x);
      put(next);
    }
    setPicked(index);
    drag.current = { index, pointer: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveTo = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId || !svg.current) return;
    const [gx, gy] = svgPoint(svg.current, e);
    // Dragged well off the graph: the point goes (two always stay).
    if ((gx < -24 || gx > 279 || gy < -24 || gy > 279) && points.length > 2) {
      put(points.filter((_, i) => i !== d.index));
      drag.current = null;
      setPicked(null);
      return;
    }
    const lo = d.index > 0 ? points[d.index - 1][0] + 1 : 0;
    const hi = d.index < points.length - 1 ? points[d.index + 1][0] - 1 : 255;
    const next = points.map((p, i) => (i === d.index ? ([clamp(Math.round(gx), lo, hi), clamp(Math.round(255 - gy), 0, 255)] as [number, number]) : p));
    put(next);
  };
  const end = () => (drag.current = null);

  return (
    <>
      <div className="adj__field">
        <span>Preset</span>
        <Select
          value={preset}
          options={[...CURVE_PRESETS.map(({ value, label }) => ({ value, label })), { value: "custom", label: "Custom", disabled: true }]}
          onChange={(v) => {
            const p = CURVE_PRESETS.find((x) => x.value === v);
            if (!p) return;
            onCheckpoint();
            setPicked(null);
            onChange({ ...adj, curves: p.value === "default" ? undefined : { rgb: p.points } });
          }}
        />
      </div>
      <Segmented items={CHANNELS} value={channel} onPick={onChannel} label="Channel" />
      <svg ref={svg} className="adj__graph adj__graph--curve" viewBox="-5 -5 266 266" role="img" aria-label="Curve" onPointerDown={down} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end}>
        <rect x="0" y="0" width="255" height="255" className="adj__bg" />
        <path d={histogramPath(counts, 255)} className="adj__hist" />
        {[64, 128, 192].map((v) => (
          <g key={v} className="adj__grid">
            <line x1={v} y1="0" x2={v} y2="255" />
            <line x1="0" y1={v} x2="255" y2={v} />
          </g>
        ))}
        <line x1="0" y1="255" x2="255" y2="0" className="adj__base" />
        {/* On RGB, each colour's own curve shows faintly (they act first, then the RGB curve). */}
        {channel === "rgb" &&
          (["r", "g", "b"] as const)
            .filter((c) => adj.curves?.[c])
            .map((c) => <path key={c} d={`M${curveTable(adj.curves![c]!).map((v, i) => `${i} ${(255 - v).toFixed(1)}`).join(" L")}`} className={`adj__curve adj__curve--${c} adj__curve--faint`} />)}
        <path d={`M${table.map((v, i) => `${i} ${(255 - v).toFixed(1)}`).join(" L")}`} className={`adj__curve adj__curve--${channel}`} />
        {points.map(([x, y], i) => (
          <rect key={i} x={x - 4} y={255 - y - 4} width="8" height="8" className={`adj__point${i === picked ? " is-picked" : ""}`} />
        ))}
      </svg>
      <div className="adj__tone" aria-hidden="true" />
      <div className="adj__numbers adj__numbers--2 adj__numbers--io">
        <label>
          Input
          {at ? (
            <NumberBox label="Input" value={at[0]} min={picked! > 0 ? points[picked! - 1][0] + 1 : 0} max={picked! < points.length - 1 ? points[picked! + 1][0] - 1 : 255} onCheckpoint={onCheckpoint} onChange={(v) => put(points.map((p, i) => (i === picked ? [v, p[1]] : p)))} />
          ) : (
            <input className="mono adj__number" aria-label="Input" value="" placeholder="–" disabled />
          )}
        </label>
        <label>
          Output
          {at ? (
            <NumberBox label="Output" value={at[1]} min={0} max={255} onCheckpoint={onCheckpoint} onChange={(v) => put(points.map((p, i) => (i === picked ? [p[0], v] : p)))} />
          ) : (
            <input className="mono adj__number" aria-label="Output" value="" placeholder="–" disabled />
          )}
        </label>
      </div>
      <p className="insp__hint">Click the line to add a point. Drag a point off the graph to take it away.</p>
    </>
  );
}
