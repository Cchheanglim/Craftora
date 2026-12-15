import { GLASS_LINES, LAYER_FX, LIGHT_COLOUR, NEON_COLOUR, PIXEL_PALETTES, hasAngle, hasFaceColour, hasPoint, hasTint, isLight, isSpin, sizeLabel, type LayerFx } from "../project/layerFx";
import { Icon } from "./Icon";
import { ColorField, Slider } from "./Inspector";
import "./LayerFxStack.css";

/**
 * Image editor, Effects tab: the picked photo's effect stack (layerFx.ts), the last added on top as photo editors list
 * smart filters: the eye switches one off, the arrows move it, the bin takes it away; the open one shows its settings.
 */
export function LayerFxStack({
  stack,
  open,
  onOpen,
  onChange,
  onCheckpoint,
}: {
  stack: LayerFx[];
  /** The effect whose settings show (its light's handle shows on the picture). */
  open: string | null;
  onOpen: (id: string | null) => void;
  onChange: (stack: LayerFx[], live?: boolean) => void;
  onCheckpoint: () => void;
}) {
  const set = (id: string, patch: Partial<LayerFx>, live?: boolean) => onChange(stack.map((f) => (f.id === id ? { ...f, ...patch } : f)), live);
  // Up the list = later in the stack (drawn over the others).
  const move = (i: number, by: number) => {
    const next = [...stack];
    next.splice(i + by, 0, ...next.splice(i, 1));
    onChange(next);
  };
  return (
    <fieldset className="insp__group">
      <legend>Layer effects</legend>
      <ul className="fx-stack">
        {stack
          .map((f, i) => ({ f, i }))
          .reverse()
          .map(({ f, i }) => {
            const label = LAYER_FX.find((l) => l.kind === f.kind)?.label ?? f.kind;
            return (
              <li key={f.id} className={open === f.id ? "fx-stack__item is-open" : "fx-stack__item"}>
                <div className="fx-stack__row">
                  <button type="button" className="fx-stack__icon" aria-label={f.off ? `Show ${label}` : `Hide ${label}`} aria-pressed={!f.off} onClick={() => set(f.id, { off: !f.off })}>
                    <Icon name={f.off ? "eyeOff" : "eye"} size={13} />
                  </button>
                  <button type="button" className={f.off ? "fx-stack__name is-off" : "fx-stack__name"} aria-expanded={open === f.id} onClick={() => onOpen(open === f.id ? null : f.id)}>
                    {label}
                  </button>
                  <button type="button" className="fx-stack__icon" aria-label={`Move ${label} up`} disabled={i === stack.length - 1} onClick={() => move(i, 1)}>
                    <Icon name="chevronUp" size={13} />
                  </button>
                  <button type="button" className="fx-stack__icon" aria-label={`Move ${label} down`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <Icon name="chevronDown" size={13} />
                  </button>
                  <button type="button" className="fx-stack__icon" aria-label={`Delete ${label}`} onClick={() => onChange(stack.filter((x) => x.id !== f.id))}>
                    <Icon name="trash" size={13} />
                  </button>
                </div>
                {open === f.id && (
                  <div className="fx-stack__settings">
                    <FxSettings fx={f} onCheckpoint={onCheckpoint} onChange={(patch, live) => set(f.id, patch, live)} />
                  </div>
                )}
              </li>
            );
          })}
      </ul>
    </fieldset>
  );
}

/** Neon tubes' colours, hot pink first. */
const NEON_SWATCHES = [
  { label: "Pink", value: NEON_COLOUR },
  { label: "Cyan", value: "#3df2ff" },
  { label: "Green", value: "#5bff6a" },
  { label: "Yellow", value: "#fff23d" },
  { label: "Orange", value: "#ff8a2b" },
  { label: "Purple", value: "#a05bff" },
];

/** Stained glass's lines: lead first, then the metals and paints windows use. */
const GLASS_SWATCHES = [
  { label: "Lead", value: GLASS_LINES },
  { label: "Grey", value: "#6b6b6b" },
  { label: "Gold", value: "#b8913a" },
  { label: "Copper", value: "#a5573a" },
  { label: "White", value: "#f2f2f2" },
];

/** Lights' own colours, warm sunlight first. */
const LIGHT_SWATCHES = [
  { label: "Warm", value: LIGHT_COLOUR },
  { label: "White", value: "#ffffff" },
  { label: "Gold", value: "#ffd27a" },
  { label: "Sunset", value: "#ff9a5a" },
  { label: "Pink", value: "#ff8fc8" },
  { label: "Cool blue", value: "#9fc8ff" },
  { label: "Green", value: "#a8ffb0" },
];

/** One layer effect's settings: Amount and Size, a light's colour, how much of the photo's colour, Stained glass's line
 *  colour, Mosaic's tiles, Pixel art's colours, Neon's colour (the stack's open row, and the Filter menu's window). */
export function FxSettings({ fx, onChange, onCheckpoint }: { fx: LayerFx; onChange: (patch: Partial<LayerFx>, live?: boolean) => void; onCheckpoint: () => void }) {
  return (
    <>
      <Slider id={`fx-${fx.id}-amount`} label="Amount" min={0} max={1} step={0.01} value={fx.amount} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={onCheckpoint} onChange={(amount) => onChange({ amount }, true)} />
      {sizeLabel(fx.kind) && (
        <Slider id={`fx-${fx.id}-size`} label={sizeLabel(fx.kind)!} min={0} max={1} step={0.01} value={fx.size} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={onCheckpoint} onChange={(size) => onChange({ size }, true)} />
      )}
      {hasAngle(fx.kind) && (
        <Slider id={`fx-${fx.id}-angle`} label="Angle" min={-180} max={180} step={1} value={fx.angle ?? 0} format={(v) => `${Math.round(v)}°`} onCheckpoint={onCheckpoint} onChange={(angle) => onChange({ angle }, true)} />
      )}
      {hasTint(fx.kind) && (
        <Slider id={`fx-${fx.id}-tint`} label="Colour" min={0} max={1} step={0.01} value={fx.tint ?? 0} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={onCheckpoint} onChange={(tint) => onChange({ tint }, true)} />
      )}
      {fx.kind === "mosaic" && (
        <fieldset className="insp__field">
          <legend>Tiles</legend>
          <div className="segmented" role="group" aria-label="Tiles">
            {(
              [
                ["square", "Square tiles"],
                ["stones", "Stones"],
              ] as const
            ).map(([tiles, label]) => (
              <button key={tiles} type="button" aria-pressed={(fx.tiles ?? "square") === tiles} onClick={() => onChange({ tiles })}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {fx.kind === "pixel" && (
        <fieldset className="insp__field">
          <legend>Colour set</legend>
          <div className="segmented" role="group" aria-label="Colour set">
            {PIXEL_PALETTES.map((set) => (
              <button key={set.id} type="button" aria-pressed={(fx.palette ?? "photo") === set.id} onClick={() => onChange({ palette: set.id })}>
                {set.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {fx.kind === "pixel" && (fx.palette ?? "photo") === "photo" && (
        <Slider id={`fx-${fx.id}-colours`} label="Colours" min={2} max={32} step={1} value={fx.colours ?? 16} format={(v) => String(Math.round(v))} onCheckpoint={onCheckpoint} onChange={(colours) => onChange({ colours }, true)} />
      )}
      {/* Picking a colour while Colour is at 100% (the photo's own) takes it down to 0%, so the pick shows. */}
      {fx.kind === "neon" && (
        <ColorField label="Neon colour" swatches={NEON_SWATCHES} color={fx.colour ?? NEON_COLOUR} onCheckpoint={onCheckpoint} onChange={(colour, live) => onChange({ colour, ...((fx.tint ?? 1) === 1 && { tint: 0 }) }, live)} />
      )}
      {fx.kind === "glass" && <ColorField label="Line colour" swatches={GLASS_SWATCHES} color={fx.colour ?? GLASS_LINES} onCheckpoint={onCheckpoint} onChange={(colour, live) => onChange({ colour }, live)} />}
      {hasFaceColour(fx.kind) && <ColorField label="Colour" color={fx.colour ?? "#3d7fc4"} onCheckpoint={onCheckpoint} onChange={(colour, live) => onChange({ colour }, live)} />}
      {isLight(fx.kind) && <ColorField label="Light colour" swatches={LIGHT_SWATCHES} color={fx.colour ?? LIGHT_COLOUR} onCheckpoint={onCheckpoint} onChange={(colour, live) => onChange({ colour }, live)} />}
      {hasPoint(fx.kind) && <p className="fx-stack__hint">{isLight(fx.kind) ? "Drag the light's dot on the picture to move it." : isSpin(fx.kind) ? "Drag the dot on the picture to move its middle." : "Drag the dot on the picture to move the sharp part."}</p>}
    </>
  );
}
