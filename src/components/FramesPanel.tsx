import { useState } from "react";
import { FRAMES, FRAME_GROUPS, frameTile, type FrameGroup, type FrameStyle } from "../lib/frames";
import { SHAPES } from "../project/shapes";
import { Icon } from "./Icon";
import "./StickersPanel.css";

type Kind = FrameGroup | "Shapes";
const KINDS: readonly Kind[] = [...FRAME_GROUPS, "Shapes"];

/** Frames > Shapes: the shapes a photo can be shown inside (shapes.ts paths, and an arch of our own). */
export const SHAPE_FRAMES: readonly { id: string; label: string; path: string }[] = [
  ...(["circle", "rounded-rect", "heart", "star", "hexagon", "cloud", "speech"] as const).flatMap((id) => SHAPES.filter((s) => s.id === id).map((s) => ({ id, label: id === "rounded-rect" ? "Rounded" : s.label, path: s.path }))),
  { id: "arch", label: "Arch", path: "M 8 100 V 42 A 42 42 0 0 1 92 42 V 100 Z" },
];

/** A tile's look for a shape: the shape filled in the tile's dark ink. */
function shapeTile(path: string) {
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 120 120"><path d="${path}" fill="#3b4048"/></svg>`)}`;
}

/**
 * The Image editor's Frames tool: frames round the whole picture (it grows by their room; one at a time, picking
 * another swaps it) in Simple / Photo / Decorative / Seasonal, and Shapes for the picked photo.
 */
export function FramesPanel({ framed, onFrame, onShape }: {
  /** The frame on the picture now (its style id), if any. */
  framed: string | null;
  /** Puts frame `f` on (swapping the one there), or takes it off (`null`). */
  onFrame: (f: FrameStyle | null) => void;
  /** Shows the picked photo inside shape `id`; absent when no photo layer is picked. */
  onShape?: (id: string) => void;
}) {
  const [kind, setKind] = useState<Kind>("Simple");
  return (
    <section className="fx-panel stickers" aria-label="Frames">
      <div className="segmented fx-panel__presets" role="group" aria-label="Kind of frame">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>
            {k === "Decorative" ? "Fancy" : k}
          </button>
        ))}
      </div>
      {kind === "Shapes" ? (
        <>
          <p className="stickers__hint">{onShape ? "Shows the picked photo inside the shape, with a white line round it." : "Pick a photo layer first."}</p>
          <div className="fx__grid">
            {SHAPE_FRAMES.map((s) => (
              <button key={s.id} type="button" className="fx-tile is-filter" disabled={!onShape} onClick={() => onShape?.(s.id)}>
                <span className="fx-tile__stage stickers__stage">
                  <img src={shapeTile(s.path)} alt="" draggable={false} />
                </span>
                <span className="fx-tile__name">{s.label}</span>
                <span className="fx-tile__add" aria-hidden="true">
                  <Icon name="plus" size={14} />
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="stickers__hint">{kind === "Simple" ? "In your front colour. The picture grows to make room for it." : "The picture grows to make room for it."}</p>
          {framed && (
            <button type="button" className="btn btn--secondary stickers__make" onClick={() => onFrame(null)}>
              <Icon name="x" size={14} />
              Remove the frame
            </button>
          )}
          <div className="fx__grid">
            {FRAMES.filter((f) => f.group === kind).map((f) => (
              <button key={f.id} type="button" className="fx-tile is-filter" aria-pressed={f.id === framed} onClick={() => onFrame(f)}>
                <span className="fx-tile__stage stickers__stage">
                  <img src={frameTile(f, "#222222")} alt="" draggable={false} />
                </span>
                <span className="fx-tile__name">{f.label}</span>
                <span className="fx-tile__add" aria-hidden="true">
                  <Icon name="plus" size={14} />
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
