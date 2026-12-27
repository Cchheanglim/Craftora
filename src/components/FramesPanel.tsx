import { useEffect, useState } from "react";
import { playableFile } from "../lib/engine";
import { FRAMES, FRAME_GROUPS, frameTile, type FrameGroup, type FrameStyle } from "../lib/frames";
import { SHAPES } from "../project/shapes";
import { ContextMenu } from "./ContextMenu";
import { EMPTY_GROUP, useGroupBar } from "./GroupBar";
import { Icon } from "./Icon";
import "./StickersPanel.css";

type Kind = FrameGroup | "Shapes" | "Import";
const KINDS: readonly Kind[] = [...FRAME_GROUPS, "Shapes", "Import"];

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
 * another swaps it) in Simple / Photo / Decorative / Seasonal, Shapes for the picked photo, and the user's own frames
 * (Import, or dropped here) in their own groups, which go over the picture as it is.
 */
export function FramesPanel({ framed, onFrame, onShape, mine, onMine, onImport, onForget }: {
  /** The frame on the picture now (its style id), if any. */
  framed: string | null;
  /** Puts frame `f` on (swapping the one there), or takes it off (`null`). */
  onFrame: (f: FrameStyle | null) => void;
  /** Shows the picked photo inside shape `id`; absent when no photo layer is picked. */
  onShape?: (id: string) => void;
  /** The user's own frames (PNG files Craftora keeps), oldest first. */
  mine: string[];
  onMine: (path: string) => void;
  /** Asks for picture files to keep as frames; absent outside the desktop app. */
  onImport?: () => void;
  onForget: (path: string) => void;
}) {
  const [kind, setKind] = useState<Kind>("Simple");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const { open, bar, moveTo, inOpen } = useGroupBar("frames", mine);
  const shown = mine.filter(inOpen);
  useEffect(() => {
    for (const path of mine)
      if (!urls[path])
        playableFile(path)
          .then((url) => setUrls((old) => ({ ...old, [path]: url })))
          .catch(() => {});
    // Only new frames need their address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine]);
  const remove = framed && (
    <button type="button" className="btn btn--secondary stickers__make" onClick={() => onFrame(null)}>
      <Icon name="x" size={14} />
      Remove the frame
    </button>
  );
  return (
    <section className="fx-panel stickers" aria-label="Frames">
      <div className="segmented fx-panel__presets" role="group" aria-label="Kind of frame">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>
            {k === "Decorative" ? "Fancy" : k === "Seasonal" ? "Season" : k}
          </button>
        ))}
      </div>
      {kind === "Import" ? (
        <>
          <button type="button" className="btn btn--secondary stickers__make" disabled={!onImport} onClick={onImport}>
            <Icon name="upload" size={14} />
            <span className="truncate">{open ? `Import into ${open}` : "Import frames"}</span>
          </button>
          <p className="stickers__hint">Or drop them here: pictures with a see-through middle (PNG). They stretch to fit, their corners don't.</p>
          {remove}
          {bar}
          {open && !shown.length && <p className="stickers__hint">{EMPTY_GROUP}</p>}
          <div className="stickers__grid">
            {shown.map((path, i) => (
              <div
                key={path}
                className="stickers__mine"
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ path, x: e.clientX, y: e.clientY });
                }}
              >
                <button type="button" className="fx-tile is-filter" aria-label={`My frame ${i + 1}`} aria-pressed={path === framed} onClick={() => onMine(path)}>
                  <span className="fx-tile__stage stickers__stage">{urls[path] && <img src={urls[path]} alt="" draggable={false} />}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost stickers__forget"
                  aria-label={`My frame ${i + 1}: move or remove`}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ path, x: r.left, y: r.bottom + 2 });
                  }}
                >
                  <Icon name="more" size={12} />
                </button>
              </div>
            ))}
          </div>
          {menu && (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              label="Frame"
              items={[moveTo(menu.path), "sep", { label: "Remove", icon: "trash", danger: true, onClick: () => onForget(menu.path) }]}
              onClose={() => setMenu(null)}
            />
          )}
        </>
      ) : kind === "Shapes" ? (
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
          {remove}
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
