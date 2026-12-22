import { useState } from "react";
import type { Clip, SplitCell } from "../project/model";
import { SPLIT_LAYOUTS, splitLayout } from "../lib/splitScreen";
import { layoutTile } from "./CollagePanel";
import { Icon } from "./Icon";
import { PaintSlider } from "./PaintOptions";
import "./StickersPanel.css";

const COUNTS = [...new Set(SPLIT_LAYOUTS.map((l) => l.count))];

/**
 * The left panel's Split screen: the layouts for 2 to 6 videos, and for the split screen under the playhead its spacing,
 * the picked video's zoom, and taking videos out again. Empty boxes are filled on the preview.
 */
export function SplitPanel({
  cell,
  used,
  showing,
  picked,
  aspect,
  onLayout,
  onGrab,
  onGap,
  onZoom,
  onTakeOut,
}: {
  /** The split screen under the playhead: any of its clips' box. */
  cell?: SplitCell;
  /** How many of its boxes have a video. */
  used: number;
  /** How many videos and pictures show under the playhead. */
  showing: number;
  /** The picked clip, when it's in this split screen. */
  picked?: Clip;
  /** The frame's width / height, for the tiles. */
  aspect: number;
  onLayout: (layout: string) => void;
  /** A slider is grabbed: its whole drag is one undo step. */
  onGrab: () => void;
  onGap: (gap: number) => void;
  onZoom: (zoom: number) => void;
  /** Out of the split screen, filling the frame again: the picked video, or all of them. */
  onTakeOut: (all: boolean) => void;
}) {
  const [picking, setPicking] = useState<number>();
  const count = Math.max(picking ?? (cell ? splitLayout(cell.layout).count : COUNTS[0]), used);
  // The frame's own shape, in the tile's 120 by 90 (a tall frame's is narrower).
  const tile: [number, number] = aspect > 4 / 3 ? [120, 120 / aspect] : [90 * aspect, 90];
  const ready = cell || showing > 0;
  return (
    <section className="fx-panel stickers" aria-label="Split screen">
      {!ready && <p className="stickers__hint">Move the playhead onto a video first, then pick a layout.</p>}
      <div className="segmented fx-panel__presets" role="group" aria-label="How many videos">
        {COUNTS.map((n) => (
          <button key={n} type="button" aria-pressed={n === count} aria-label={`${n} videos`} disabled={n < used} onClick={() => setPicking(n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="fx__grid">
        {SPLIT_LAYOUTS.filter((l) => l.count === count).map((l) => (
          <button
            key={l.id}
            type="button"
            className="fx-tile is-filter"
            aria-pressed={cell?.layout === l.id}
            aria-label={`${l.columns ? "Columns" : "Rows"} ${l.rows.join(", ")}`}
            disabled={!ready}
            onClick={() => {
              setPicking(undefined);
              onLayout(l.id);
            }}
          >
            <span className="fx-tile__stage stickers__stage">
              <img src={layoutTile(l, l.count, tile)} alt="" draggable={false} />
            </span>
            <span className="fx-tile__name">{l.rows.join(l.columns ? " | " : " / ")}</span>
          </button>
        ))}
      </div>
      {ready && (
        <p className="stickers__hint">
          {cell
            ? "Click + in an empty box to add a video. Drag a video to move it in its box, or onto another box to swap them."
            : "The videos under the playhead go in the boxes, then + on the picture adds more."}
        </p>
      )}
      {cell && (
        <>
          <div className="stickers__sliders" onPointerDownCapture={onGrab} onKeyDownCapture={onGrab}>
            <PaintSlider id="split-spacing" label="Spacing" min={0} max={80} value={Math.round(cell.gap * 1000)} display={`${Math.round(cell.gap * 1000) / 10}%`} onChange={(v) => onGap(v / 1000)} />
            {picked?.cell && (
              <PaintSlider id="split-zoom" label="Zoom" min={100} max={300} value={Math.round((picked.cell.zoom ?? 1) * 100)} display={`${Math.round((picked.cell.zoom ?? 1) * 100)}%`} onChange={(v) => onZoom(v / 100)} />
            )}
          </div>
          {picked && (
            <button type="button" className="btn btn--secondary stickers__make" onClick={() => onTakeOut(false)}>
              <Icon name="maximize" size={14} />
              Take the picked video out
            </button>
          )}
          <button type="button" className="btn btn--secondary stickers__make" onClick={() => onTakeOut(true)}>
            <Icon name="x" size={14} />
            Remove the split screen
          </button>
        </>
      )}
    </section>
  );
}
