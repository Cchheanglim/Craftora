import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import type { ClipPatch } from "../project/actions";
import type { Arrange } from "../project/layerBox";
import type { Clip } from "../project/model";
import { FontPicker } from "./FontPicker";
import { Icon } from "./Icon";
import { TEXT_ALIGNS, TEXT_COLORS } from "./Inspector";
import "./ImageOptions.css";

/** Lines several picked layers up, or spaces them evenly: Preview measures them on the picture and moves them. */
const arrange = (how: Arrange) => window.dispatchEvent(new CustomEvent<Arrange>("craftora:arrange", { detail: how }));

/** `how`: what several picked layers do instead (they line up with their joint box; Preview `arrange`). */
const ALIGN_ITEMS: { label: string; patch: ClipPatch; how: Arrange; path: ReactNode }[] = [
  {
    label: "Align left",
    how: "left",
    patch: { x: 0 },
    path: <path d="M2.5 2.5v11M5.5 5h8M5.5 11h5" />,
  },
  {
    label: "Align centre",
    how: "centre",
    patch: { x: 0.5 },
    path: <path d="M8 2.5v11M3 5h10M4.5 11h7" />,
  },
  {
    label: "Align right",
    how: "right",
    patch: { x: 1 },
    path: <path d="M13.5 2.5v11M2.5 5h8M5.5 11h5" />,
  },
  {
    label: "Align top",
    how: "top",
    patch: { y: 0 },
    path: <path d="M2.5 2.5h11M5 5.5v8M11 5.5v5" />,
  },
  {
    label: "Align middle",
    how: "middle",
    patch: { y: 0.5 },
    path: <path d="M2.5 8h11M5 3v10M11 4.5v7" />,
  },
  {
    label: "Align bottom",
    how: "bottom",
    patch: { y: 1 },
    path: <path d="M2.5 13.5h11M5 2.5v8M11 5.5v5" />,
  },
];

/** Even gaps between 3 or more picked layers, the outer two staying put. */
const DISTRIBUTE_ITEMS: { label: string; how: Arrange; path: ReactNode }[] = [
  { label: "Distribute horizontally", how: "spread-x", path: <path d="M2.5 2.5v11M13.5 2.5v11M6.5 5.5h3v5h-3z" /> },
  { label: "Distribute vertically", how: "spread-y", path: <path d="M2.5 2.5h11M2.5 13.5h11M5.5 6.5h5v3h-5z" /> },
];

/** Lines of a paragraph, lined up at the left, centred or at the right. */
const TEXT_ALIGN_PATHS: Record<(typeof TEXT_ALIGNS)[number]["label"], ReactNode> = {
  Left: <path d="M2.5 4h11M2.5 8h7M2.5 12h9" />,
  Centre: <path d="M2.5 4h11M4.5 8h7M3.5 12h9" />,
  Right: <path d="M2.5 4h11M6.5 8h7M4.5 12h9" />,
};

const icon = (path: ReactNode) => (
  <svg aria-hidden="true" width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
    {path}
  </svg>
);

export function ImageOptions(props: {
  tool: string;
  clip: Clip | null;
  kind: "photo" | "text" | "shape" | "adjustment" | null;
  name: string;
  onChange: (patch: ClipPatch, live?: boolean) => void;
  onCheckpoint: () => void;
  onCommand: (id: string) => void;
  /** A command that can't run now (Remove background on a photo already cut out): its button is greyed. */
  isOff?: (id: string) => boolean;
  /** How many layers are picked together (Layers panel, Ctrl/Shift+click); 0 or 1 = just the one. */
  picks?: number;
  /** The Move tool's Auto-select (a click picks the layer under it). */
  autoSelect?: boolean;
  onAutoSelect?: () => void;
}): JSX.Element {
  const { tool, clip, kind, name, onChange, onCommand, isOff, picks = 0, autoSelect, onAutoSelect } = props;
  // Photoshop's checkbox, as a toggle button (no Windows checkbox).
  const autoSelectBox = tool === "move" && onAutoSelect && (
    <>
      <button type="button" className="btn btn--ghost image-options__check" aria-pressed={autoSelect} onClick={onAutoSelect}>
        <span className="image-options__box">{autoSelect && <Icon name="check" size={10} />}</span>
        Auto-select
      </button>
      <span className="image-ws__opt-sep" />
    </>
  );
  const [typedSize, setTypedSize] = useState<string | null>(null);
  const skipBlurRef = useRef(false);

  useEffect(() => {
    setTypedSize(null);
  }, [clip?.id, clip?.size]);

  if (tool === "text" && (!clip || kind !== "text")) {
    return (
      <div className="image-options">
        <span className="image-options__hint">Click the picture to add text</span>
      </div>
    );
  }

  if (!clip) {
    return (
      <div className="image-options">
        {autoSelectBox}
        <span className="image-options__hint">Click a layer on the picture to pick it</span>
      </div>
    );
  }

  // The bar follows the tool, as in Photoshop: a text picked with the Move tool gets the Move bar (its font is in Text).
  if (tool === "text") {
    const sizePct = Math.round(clip.size * 100);
    const commitSize = (raw: string | null) => {
      const trimmed = raw?.replace(/%$/, "").trim();
      setTypedSize(null);
      if (!trimmed) return;
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return;
      const frac = n < 1 ? n : n / 100;
      const clamped = Math.min(0.3, Math.max(0.02, Math.round(frac * 1000) / 1000));
      if (clamped !== clip.size) onChange({ size: clamped });
    };

    return (
      <div className="image-options">
        <label className="image-options__label" htmlFor="image-opt-font">
          Font
        </label>
        <FontPicker id="image-opt-font" className="image-options__font" value={clip.font} video={false} onChange={(font) => onChange({ font })} />
        <label className="image-options__label" htmlFor="image-opt-size">
          Size
        </label>
        <input
          id="image-opt-size"
          type="text"
          inputMode="numeric"
          aria-label="Size"
          className="field mono image-options__size"
          value={typedSize ?? String(sizePct)}
          onChange={(e) => setTypedSize(e.target.value)}
          onBlur={() => {
            if (skipBlurRef.current) {
              skipBlurRef.current = false;
              return;
            }
            commitSize(typedSize);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const parsed = typedSize !== null ? Number(typedSize.replace(/%$/, "").trim()) : NaN;
              const base = Number.isFinite(parsed) && parsed > 0 ? (parsed < 1 ? Math.round(parsed * 100) : Math.round(parsed)) : sizePct;
              const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
              const nextPct = Math.min(30, Math.max(2, base + step));
              setTypedSize(null);
              const nextSize = nextPct / 100;
              if (nextSize !== clip.size) onChange({ size: nextSize });
            } else if (e.key === "Enter") {
              e.preventDefault();
              commitSize(typedSize);
              skipBlurRef.current = true;
              e.currentTarget.blur();
              skipBlurRef.current = false;
            } else if (e.key === "Escape") {
              e.preventDefault();
              setTypedSize(null);
              skipBlurRef.current = true;
              e.currentTarget.blur();
              skipBlurRef.current = false;
            }
          }}
        />
        <span className="image-ws__opt-sep" />
        <span className="image-options__label">Colour</span>
        <div className="image-options__swatches" role="group" aria-label="Colour">
          {TEXT_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              className="image-options__swatch"
              style={{ background: c.value }}
              aria-label={c.label}
              title={c.label}
              aria-pressed={(clip.color ?? "#ffffff") === c.value}
              onClick={() => onChange({ color: c.value })}
            />
          ))}
        </div>
        <span className="image-ws__opt-sep" />
        <span className="image-options__label">Edge</span>
        <div className="segmented image-options__seg" role="group" aria-label="Edge">
          {([[undefined, "Shadow"], ["outline", "Outline"], ["box", "Box"]] as const).map(([edge, label]) => (
            <button key={label} type="button" aria-pressed={clip.edge === edge} onClick={() => onChange({ edge })}>
              {label}
            </button>
          ))}
        </div>
        <span className="image-ws__opt-sep" />
        <span className="image-options__label">Align</span>
        <div className="image-options__group" role="group" aria-label="Align text">
          {TEXT_ALIGNS.map(({ align, label }) => (
            <button key={label} type="button" className="btn btn--icon" aria-label={`Align text ${label.toLowerCase()}`} title={`${label}`} aria-pressed={clip.align === align} onClick={() => onChange({ align })}>
              {icon(TEXT_ALIGN_PATHS[label])}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const copyAndDelete = (
    <>
      <button type="button" className="btn btn--ghost" disabled={isOff?.("dup")} onClick={() => onCommand("dup")}>
        <Icon name="copy" size={13} />
        Duplicate
      </button>
      <button type="button" className="btn btn--ghost" disabled={isOff?.("delete")} onClick={() => onCommand("delete")}>
        <Icon name="trash" size={13} />
        Delete
      </button>
    </>
  );

  // An adjustment layer covers the whole picture: nothing to align, turn or crop.
  if (kind === "adjustment") {
    return (
      <div className="image-options">
        <span className="image-options__name" title={name}>
          {name}
        </span>
        <span className="image-ws__opt-sep" />
        {copyAndDelete}
      </div>
    );
  }

  return (
    <div className="image-options">
      {autoSelectBox}
      <span className="image-options__name" title={name}>
        {picks > 1 ? `${picks} layers` : name}
      </span>
      <span className="image-ws__opt-sep" />
      <span className="image-options__label">Align</span>
      <div className="image-options__group" role="group" aria-label="Align">
        {ALIGN_ITEMS.map((item) => (
          <button
            key={item.label}
            type="button"
            className="btn btn--icon"
            aria-label={item.label}
            title={item.label}
            // One layer lines up with the picture; several with each other.
            onClick={() => (picks > 1 ? arrange(item.how) : onChange(item.patch))}
          >
            {icon(item.path)}
          </button>
        ))}
        {DISTRIBUTE_ITEMS.map((item) => (
          <button key={item.label} type="button" className="btn btn--icon" aria-label={item.label} title={item.label} disabled={picks < 3} onClick={() => arrange(item.how)}>
            {icon(item.path)}
          </button>
        ))}
      </div>
      <span className="image-ws__opt-sep" />
      <button type="button" className="btn btn--ghost" disabled={isOff?.("turn")} onClick={() => onCommand("turn")}>
        <Icon name="rotate" size={13} />
        Turn 90°
      </button>
      <button type="button" className="btn btn--ghost" disabled={isOff?.("mirror")} onClick={() => onCommand("mirror")}>
        <Icon name="flip" size={13} />
        Flip horizontal
      </button>
      <button type="button" className="btn btn--ghost" disabled={isOff?.("flipv")} onClick={() => onCommand("flipv")}>
        <Icon name="flip" size={13} className="is-vertical" />
        Flip vertical
      </button>
      {kind === "photo" && (
        <>
          <button type="button" className="btn btn--ghost" disabled={isOff?.("crop")} onClick={() => onCommand("crop")}>
            <Icon name="crop" size={13} />
            Crop…
          </button>
          {/* Remove background makes a mask here, so with one (or a hand-made one) the same spot brings the whole photo back. */}
          {clip?.mask ? (
            <button type="button" className="btn btn--ghost" onClick={() => onCommand("maskdelete")}>
              <Icon name="undo" size={13} />
              Show whole photo
            </button>
          ) : (
            <button type="button" className="btn btn--ghost" disabled={isOff?.("cut")} onClick={() => onCommand("cut")}>
              <Icon name="scissors" size={13} />
              Remove background
            </button>
          )}
        </>
      )}
      <span className="image-ws__opt-sep" />
      {copyAndDelete}
    </div>
  );
}
