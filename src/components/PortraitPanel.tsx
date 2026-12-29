import { LAYER_FX, hasFaceColour, needsParts, newLayerFx, type LayerFx, type LayerFxKind } from "../project/layerFx";
import { Icon, type IconName } from "./Icon";
import { ColorField } from "./Inspector";
import { PaintSlider } from "./PaintOptions";
import "./StickersPanel.css";

/** The panel's sections and the effects in each. */
const SECTIONS: { label: string; kinds: LayerFxKind[] }[] = [
  { label: "Skin", kinds: ["smoothskin", "tone", "shine", "blush"] },
  { label: "Eyes", kinds: ["eyes", "undereye", "iris", "brows", "lashes", "liner"] },
  { label: "Mouth", kinds: ["teeth", "lips"] },
  { label: "Hair", kinds: ["hair"] },
  { label: "Shape", kinds: ["slim", "bigeyes", "smile"] },
];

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
  liner: [
    { label: "Black", value: "#141414" },
    { label: "Brown", value: "#4a3020" },
    { label: "Navy", value: "#1e2c5a" },
    { label: "Green", value: "#1f4a32" },
    { label: "Plum", value: "#4a1f3c" },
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

/** One-click looks: the effects they set (every other portrait effect goes) and their colours. */
export const PORTRAIT_LOOKS: { id: string; label: string; set: Partial<Record<LayerFxKind, number>>; colours?: Partial<Record<LayerFxKind, string>> }[] = [
  { id: "natural", label: "Natural", set: { smoothskin: 0.35, tone: 0.3, eyes: 0.25, teeth: 0.3 } },
  { id: "soft", label: "Soft", set: { smoothskin: 0.6, tone: 0.45, shine: 0.5, undereye: 0.4, blush: 0.3, lips: 0.25 } },
  {
    id: "glam",
    label: "Glam",
    set: { smoothskin: 0.5, shine: 0.6, eyes: 0.4, brows: 0.4, lashes: 0.7, liner: 0.6, teeth: 0.5, lips: 0.7, blush: 0.4, bigeyes: 0.2, slim: 0.25 },
    colours: { lips: "#b8222d" },
  },
  { id: "fresh", label: "Fresh", set: { smoothskin: 0.4, undereye: 0.5, eyes: 0.35, blush: 0.35, lips: 0.35 }, colours: { blush: "#f0a07a", lips: "#e0685a" } },
];

/** The Portrait tool's brushes, for the panel's "Fix by hand" row (App's tool ids). */
const BRUSHES: { tool: string; label: string; icon: IconName }[] = [
  { tool: "skin", label: "Smooth skin", icon: "skin" },
  { tool: "whiten", label: "Whiten teeth", icon: "tooth" },
  { tool: "brighten", label: "Brighten eyes", icon: "eye" },
  { tool: "tint", label: "Colour", icon: "tint" },
  { tool: "liquify", label: "Liquify", icon: "liquify" },
];

/** The effect of `kind` for `face` (every face when null) in `stack`. */
export const portraitFx = (stack: LayerFx[], kind: LayerFxKind, face: number | null) => stack.find((f) => f.kind === kind && (f.face ?? null) === face);

/**
 * The Image editor's Portrait tool: one-click looks, then sliders by section that change the faces found in the picked
 * photo (layerFx.ts group "portrait", drawn by lib/portrait.ts), each one an effect in the layer's stack (0 takes it
 * away), for every face or the one picked; hold Compare to see the photo without them; its brushes below.
 */
export function PortraitPanel({ status, ready, parts, stack, faces, face, onFace, onChange, onLook, onCompare, onTool }: {
  /** What's happening: the face being found, how many were, or why the sliders can't work. */
  status: string;
  /** Faces were found in the picked photo. */
  ready: boolean;
  /** Its hair and skin were found too (Hair colour needs them). */
  parts: boolean;
  stack: LayerFx[];
  /** How many faces were found, and the one the sliders change (null: all of them). */
  faces: number;
  face: number | null;
  onFace: (face: number | null) => void;
  /** Effect `kind` changed by `patch` (Amount 0: off); `step`: a step of its own (a slider grabbed starts one, its moves land in it). */
  onChange: (kind: LayerFxKind, patch: Partial<LayerFx>, step: boolean) => void;
  /** A look's effects in place of the ones there; null takes them all away. */
  onLook: (look: (typeof PORTRAIT_LOOKS)[number] | null) => void;
  /** Compare held (true) or let go. */
  onCompare: (on: boolean) => void;
  onTool: (tool: string) => void;
}) {
  const label = (kind: LayerFxKind) => LAYER_FX.find((l) => l.kind === kind)!.label;
  const any = stack.some((f) => (f.face ?? null) === face && SECTIONS.some((s) => s.kinds.includes(f.kind)));
  return (
    <section className="fx-panel stickers portrait" aria-label="Portrait">
      <p className="stickers__hint" role="status">
        {status}
        {ready && (faces < 2 ? " Each slider changes it." : face === null ? " Each slider changes every face." : ` The sliders change face ${face + 1}.`)}
      </p>
      {faces > 1 && (
        <div className="segmented portrait__faces" role="group" aria-label="Which face">
          <button type="button" aria-pressed={face === null} onClick={() => onFace(null)}>
            All
          </button>
          {Array.from({ length: faces }, (_, i) => (
            <button key={i} type="button" aria-pressed={face === i} onClick={() => onFace(i)}>
              Face {i + 1}
            </button>
          ))}
        </div>
      )}
      <fieldset className="portrait__group" disabled={!ready}>
        <legend className="portrait__heading">Looks</legend>
        <div className="portrait__looks">
          {PORTRAIT_LOOKS.map((look) => (
            <button key={look.id} type="button" className="btn btn--secondary" onClick={() => onLook(look)}>
              {look.label}
            </button>
          ))}
        </div>
        <div className="portrait__looks">
          <button type="button" className="btn btn--secondary" disabled={!any} onClick={() => onLook(null)}>
            Reset all
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={!any}
            onPointerDown={() => onCompare(true)}
            onPointerUp={() => onCompare(false)}
            onPointerLeave={() => onCompare(false)}
            onPointerCancel={() => onCompare(false)}
            onKeyDown={(e) => e.key === " " && onCompare(true)}
            onKeyUp={() => onCompare(false)}
          >
            Hold to compare
          </button>
        </div>
      </fieldset>
      {/* Without the hair found, its heading would stand over nothing. */}
      {SECTIONS.filter((s) => parts || !s.kinds.every(needsParts)).map((section) => (
        <fieldset key={section.label} className="portrait__group" disabled={!ready}>
          <legend className="portrait__heading">{section.label}</legend>
          {section.kinds.map((kind) => {
            // Hair colour without the parts found: nothing to colour, so it can't be used.
            if (needsParts(kind) && !parts) return null;
            const fx = portraitFx(stack, kind, face);
            const amount = fx?.amount ?? 0;
            const grab = () => ready && onChange(kind, { amount }, true);
            return (
              <div key={kind}>
                <div onPointerDownCapture={grab} onKeyDownCapture={grab}>
                  <PaintSlider id={`portrait-${kind}`} label={label(kind)} min={0} max={100} value={Math.round(amount * 100)} display={`${Math.round(amount * 100)}%`} onChange={(v) => onChange(kind, { amount: v / 100 }, false)} />
                </div>
                {hasFaceColour(kind) && (
                  <div className="portrait__colour">
                    {/* A colour picked while it's off turns it on at its starting strength. */}
                    <ColorField
                      label={`${label(kind)}: colour`}
                      swatches={SWATCHES[kind]}
                      color={fx?.colour ?? newLayerFx(kind, "").colour}
                      onCheckpoint={() => onChange(kind, { amount }, true)}
                      onChange={(colour, live) => onChange(kind, { colour, ...(!fx && { amount: newLayerFx(kind, "").amount }) }, !live)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      <div className="portrait__group">
        <p className="portrait__heading">Fix by hand</p>
        <div className="portrait__brushes">
          {BRUSHES.map((b) => (
            <button key={b.tool} type="button" className="btn btn--secondary" onClick={() => onTool(b.tool)}>
              <Icon name={b.icon} size={14} />
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
