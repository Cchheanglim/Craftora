import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { BRUSHES, BRUSH_GROUPS, drawSample, keepMyBrushes, keepPictureBrush, myBrushes, pictureTipCode, type BrushPreset, type Sampled } from "../lib/brushes";
import { photo } from "../lib/compose";
import { pickPicture } from "../lib/engine";
import { PATTERNS, TEXTURES, patternFill, textureSwatch, type PatternId, type TextureId } from "../lib/brushTextures";
import type { TipBrush, TipSettings } from "../lib/paint";
import { Icon } from "./Icon";
import { PaintSlider, PaintToggle } from "./PaintOptions";
import "./BrushPicker.css";

/** The Image editor's text colour (dark there in Classic's Light too), for sample strokes that show on the panel (the paint colour may be the panel's own). */
function inkColour() {
  const text = getComputedStyle(document.querySelector(".image-ws") ?? document.documentElement).getPropertyValue("--text").trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text : "#e6e6e6";
}

/** Sample strokes drawn so far (by brush, size and colour): the panel opens again at once. */
const drawn = new Map<string, HTMLCanvasElement>();
/** Samples waiting to be drawn, a few each frame: all 13 at once held the panel's opening up for 111 ms. */
const waiting: (() => void)[] = [];
function drawSoon(job: () => void) {
  waiting.push(job);
  if (waiting.length > 1) return;
  const run = () => {
    const start = performance.now();
    while (waiting.length && performance.now() - start < 6) waiting.shift()!();
    if (waiting.length) requestAnimationFrame(run);
  };
  requestAnimationFrame(run);
}

/** A brush's sample stroke, drawn by the real brush (lib/brushes.ts) at the screen's own pixel size. */
function Sample({ brush, width, height }: { brush: Sampled; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const k = window.devicePixelRatio || 1;
  const ink = inkColour();
  const key = `${JSON.stringify(brush)} ${width}x${height}@${k} ${ink}`;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    [canvas.width, canvas.height] = [Math.round(width * k), Math.round(height * k)];
    const show = (made: HTMLCanvasElement) => canvas.getContext("2d")!.drawImage(made, 0, 0);
    const known = drawn.get(key);
    if (known) return show(known);
    let gone = false;
    drawSoon(() => {
      if (gone) return;
      const made = document.createElement("canvas");
      [made.width, made.height] = [canvas.width, canvas.height];
      drawSample(made, { ...brush, size: brush.size * k }, ink);
      // Kept for the next opening; the oldest go past 80 (a slider dragged makes a new sample each step).
      drawn.set(key, made);
      for (const old of drawn.keys()) if (drawn.size > 80) drawn.delete(old);
      show(made);
    });
    return () => void (gone = true);
    // `key` stands for the brush, its size and colour: redrawn only when one changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return <canvas ref={ref} className="brush-pick__sample" style={{ width, height }} aria-hidden="true" />;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Texture buttons' pictures (by texture, size and colour), made once. */
const swatches = new Map<string, string>();
function swatchOf(id: TextureId, size: number, ink: string) {
  const key = `${id} ${size} ${ink}`;
  let url = swatches.get(key);
  if (!url) swatches.set(key, (url = textureSwatch(id, size, ink).toDataURL()));
  return url;
}
function patternSwatchOf(id: PatternId, size: number, ink: string) {
  const key = `pattern ${id} ${size} ${ink}`;
  let url = swatches.get(key);
  if (!url) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = patternFill(ctx, id, ink, "rgba(0,0,0,0)", size / 64);
    ctx.fillRect(0, 0, size, size);
    swatches.set(key, (url = c.toDataURL()));
  }
  return url;
}

/**
 * The Brush and Eraser's brush (Image editor options bar, before Size): a button showing the brush picked and its
 * stroke; it opens the ready-made brushes in groups, the brush's own settings and Save as my brush.
 */
export function BrushPicker({ tool, brush, onChange }: { tool: "brush" | "eraser"; brush: TipBrush; onChange: (next: TipBrush) => void }) {
  const key = `brushes-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Drawn from the moment the button is pressed (as Select's list), so the panel opens already filled.
  const [near, setNear] = useState(false);
  const [mine, setMine] = useState(myBrushes);
  const [naming, setNaming] = useState<string | null>(null);
  const all = [...BRUSHES, ...mine];
  const picked = all.find((b) => b.id === brush.preset);
  const tip = brush.tip;
  const mixer = tool === "brush" && tip.mixer;
  const ink = inkColour();
  const setTip = (next: Partial<TipSettings>) => onChange({ ...brush, tip: { ...tip, ...next } });
  const pick = (b: BrushPreset) => onChange({ size: b.size, hardness: b.hardness, opacity: b.opacity, flow: b.flow, preset: b.id, tip: b.tip });

  // Saved brushes made in another window or before a Reset show again when it opens.
  useEffect(() => {
    if (open) setMine(myBrushes());
  }, [open]);

  const save = () => {
    const name = naming?.trim();
    if (!name) return;
    const made: BrushPreset = { id: `mine-${Date.now().toString(36)}`, name, group: "My brushes", size: brush.size, hardness: brush.hardness, opacity: brush.opacity, flow: brush.flow, tip };
    const list = [...mine, made];
    keepMyBrushes(list);
    setMine(list);
    setNaming(null);
    onChange({ ...brush, preset: made.id });
  };
  // A brush from a picture file (Photoshop's Define Brush Preset, from a file): dark paints.
  const [problem, setProblem] = useState<string | null>(null);
  const fromFile = async () => {
    setProblem(null);
    const path = await pickPicture();
    if (!path) return;
    try {
      const img = await photo(path);
      const made = keepPictureBrush(pictureTipCode(img, img.naturalWidth, img.naturalHeight), Math.max(img.naturalWidth, img.naturalHeight));
      setMine(myBrushes());
      pick(made);
    } catch (err) {
      setProblem(`Couldn't make a brush from that picture: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const forget = (id: string) => {
    const list = mine.filter((b) => b.id !== id);
    keepMyBrushes(list);
    setMine(list);
  };

  const slider = (field: keyof TipSettings, label: string, min: number, max: number, scale: number, show: (v: number) => string) => (
    <PaintSlider
      id={`${key}-${field}`}
      label={label}
      min={min}
      max={max}
      value={Math.round((tip[field] as number) * scale)}
      display={show(tip[field] as number)}
      onChange={(v) => setTip({ [field]: v / scale })}
    />
  );

  return (
    <>
      <button
        type="button"
        className="btn btn--ghost brush-pick"
        style={{ anchorName: `--${key}` } as CSSProperties}
        popoverTarget={key}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={() => setNear(true)}
        onFocus={() => setNear(true)}
      >
        <Sample brush={brush} width={40} height={16} />
        <span className="brush-pick__name truncate">{picked?.name ?? "My settings"}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      <div
        ref={panel}
        id={key}
        popover="auto"
        role="dialog"
        aria-label={tool === "eraser" ? "The eraser's brush" : "Brushes"}
        className="brush-pick__panel"
        style={{ positionAnchor: `--${key}` } as CSSProperties}
        onToggle={(e) => {
          setOpen(e.newState === "open");
          if (e.newState === "closed") setNear(false);
        }}
      >
        {(open || near) && (
          <>
            <div className="brush-pick__list">
              {BRUSH_GROUPS.map((group) => {
                const here = all.filter((b) => b.group === group);
                if (!here.length) return null;
                return (
                  <section key={group} className="brush-pick__group" aria-label={group}>
                    <h3>{group}</h3>
                    {here.map((b) => (
                      <div key={b.id} className="brush-pick__tile" aria-current={b.id === brush.preset || undefined}>
                        <button type="button" className="brush-pick__use" onClick={() => pick(b)}>
                          <span className="brush-pick__tile-name truncate">{b.name}</span>
                          <Sample brush={b} width={196} height={30} />
                        </button>
                        {b.group === "My brushes" && (
                          <button type="button" className="btn btn--ghost brush-pick__forget" aria-label={`Delete ${b.name}`} onClick={() => forget(b.id)}>
                            <Icon name="x" size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
            <div className="brush-pick__settings">
              <h3>This brush</h3>
              <Sample brush={brush} width={236} height={40} />
              <p className="brush-pick__hint">Changes here apply straight away. Save as my brush keeps them under My brushes.</p>
              {/* The Mixer lays its tip a tenth of a width apart, where it is: no gap, scatter, spray or size changes. */}
              {!mixer && slider("spacing", "Gap", 1, 200, 100, pct)}
              {slider("angle", "Angle", 0, 360, 1, (v) => `${Math.round(v)}°`)}
              {slider("roundness", "Round", 10, 100, 100, pct)}
              {!mixer && slider("scatter", "Scatter", 0, 200, 100, pct)}
              {!mixer && slider("count", "Dabs", 1, 60, 1, (v) => String(Math.round(v)))}
              {!mixer && slider("dot", "Spray dot", 0, 20, 100, (v) => (v ? pct(v) : "Off"))}
              {!mixer && slider("sizeJitter", "Size mix", 0, 100, 100, pct)}
              {!mixer && slider("angleJitter", "Angle mix", 0, 100, 100, pct)}
              {slider("grain", "Grain", 0, 100, 100, pct)}
              {!mixer && slider("wet", "Wet edges", 0, 100, 100, pct)}
              {slider("bristles", "Bristles", 0, 100, 100, pct)}
              <div className="brush-pick__texture">
                <span className="paint-opts__label">Texture</span>
                <span className="brush-pick__texture-name">{TEXTURES.find((t) => t.id === tip.texture)?.label ?? "None"}</span>
              </div>
              <div className="brush-pick__textures" role="radiogroup" aria-label="Texture">
                <button type="button" role="radio" aria-checked={!tip.texture} aria-label="No texture" className="brush-pick__swatch is-none" onClick={() => setTip({ texture: "" })} />
                {TEXTURES.map((t) => (
                  <button key={t.id} type="button" role="radio" aria-checked={tip.texture === t.id} aria-label={t.label} className="brush-pick__swatch" onClick={() => setTip({ texture: t.id })}>
                    <img src={swatchOf(t.id, 48, ink)} alt="" draggable={false} />
                  </button>
                ))}
              </div>
              {tip.texture && slider("textureScale", "Scale", 25, 400, 100, pct)}
              {tip.texture && slider("textureDepth", "Depth", 0, 100, 100, pct)}
              {tool === "brush" && (
                <>
                  <div className="brush-pick__texture">
                    <span className="paint-opts__label">Pattern</span>
                    <span className="brush-pick__texture-name">{PATTERNS.find((p) => p.id === tip.pattern)?.label ?? "None"}</span>
                  </div>
                  <div className="brush-pick__textures" role="radiogroup" aria-label="Pattern">
                    <button type="button" role="radio" aria-checked={!tip.pattern} aria-label="No pattern" className="brush-pick__swatch is-none" onClick={() => setTip({ pattern: "" })} />
                    {PATTERNS.map((p) => (
                      <button key={p.id} type="button" role="radio" aria-checked={tip.pattern === p.id} aria-label={p.label} className="brush-pick__swatch" onClick={() => setTip({ pattern: p.id })}>
                        <img src={patternSwatchOf(p.id, 48, ink)} alt="" draggable={false} />
                      </button>
                    ))}
                  </div>
                  {tip.pattern && slider("patternScale", "Pattern size", 25, 400, 100, pct)}
                </>
              )}
              {tool === "brush" && tip.mixer && (
                <>
                  {slider("pickup", "Wet", 0, 100, 100, pct)}
                  {slider("load", "Load", 0, 100, 100, pct)}
                  {slider("mix", "Mix", 0, 100, 100, pct)}
                </>
              )}
              <div className="brush-pick__toggles">
                <PaintToggle label="Crisp pixels" on={tip.crisp} onFlip={() => setTip({ crisp: !tip.crisp })} />
                <PaintToggle label="Builds up while held" on={tip.buildUp} onFlip={() => setTip({ buildUp: !tip.buildUp })} />
                {tool === "brush" && !mixer && <PaintToggle label="Darken only" on={tip.darken} onFlip={() => setTip({ darken: !tip.darken })} />}
                {tool === "brush" && <PaintToggle label="Mixer" on={tip.mixer} onFlip={() => setTip({ mixer: !tip.mixer })} />}
                {tool === "brush" && tip.stamp && <PaintToggle label="Use my colour" on={tip.myColour} onFlip={() => setTip({ myColour: !tip.myColour })} />}
                {!mixer && <PaintToggle label="Pen pressure: size" on={tip.pressureSize} onFlip={() => setTip({ pressureSize: !tip.pressureSize })} />}
                <PaintToggle label="Pen pressure: opacity" on={tip.pressureOpacity} onFlip={() => setTip({ pressureOpacity: !tip.pressureOpacity })} />
              </div>
              <p className="brush-pick__hint">
                Gap: space between dabs. Round: 100% is round, less is flatter. Scatter and Dabs throw paint off the line; Spray dot sprays small dots
                instead. Size mix and Angle mix vary each dab. Grain: paper texture. Texture: a surface the stroke shows, Scale its size, Depth how
                much its dips stay bare. Pattern: paints a pattern in your front and back colours. Use my colour: a stamp brush in shades of
                your colour instead of its own. Brush from a picture: dark parts of it paint, light parts don't (or select part of your
                picture and use Edit &gt; Make brush from selection). Wet edges: darker where paint pools. Darken only: like a highlighter,
                never covers what's under it. Mixer: picks up the colours under the brush and mixes them with yours. Wet: how much it picks up and
                smears. Load: how much of your colour it holds (less runs dry sooner). Mix: how much of what it picks up goes into your colour. Pen
                pressure needs a drawing pen; a mouse always paints at full.
              </p>
              {naming === null ? (
                <>
                  <button type="button" className="btn btn--secondary brush-pick__save" onClick={() => setNaming(`My ${picked?.name.toLowerCase() ?? "brush"}`)}>
                    Save as my brush
                  </button>
                  <button type="button" className="btn btn--secondary brush-pick__save" onClick={() => void fromFile()}>
                    Brush from a picture…
                  </button>
                  {problem && (
                    <p className="brush-pick__hint" role="alert">
                      {problem}
                    </p>
                  )}
                </>
              ) : (
                <form
                  className="brush-pick__naming"
                  onSubmit={(e) => {
                    e.preventDefault();
                    save();
                  }}
                >
                  <input className="field" value={naming} onChange={(e) => setNaming(e.target.value)} aria-label="Name of the brush" maxLength={40} autoFocus />
                  <button type="submit" className="btn btn--secondary" disabled={!naming.trim()}>
                    Save
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={() => setNaming(null)}>
                    Cancel
                  </button>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
