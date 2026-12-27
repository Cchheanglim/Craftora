import { useEffect, useState } from "react";
import { playableFile } from "../lib/engine";
import { ContextMenu } from "./ContextMenu";
import { EMPTY_GROUP, useGroupBar } from "./GroupBar";
import { Icon } from "./Icon";
import "./StickersPanel.css";

/**
 * Stickers, in both editors: the user's own pictures (owner 2026-12-27 took out the built-in ones) in their own groups.
 * Imported ones, dropped here too, and ones made from a photo go in the open group. A click adds one: in the middle of
 * the picture, or over the video at the playhead.
 */
export function StickersPanel({
  mine,
  onAdd,
  onForget,
  onImport,
  onMake,
  making,
  video,
}: {
  /** The user's stickers (PNG files Craftora keeps), oldest first. */
  mine: string[];
  onAdd: (path: string) => void;
  onForget: (path: string) => void;
  /** Asks for picture files to keep as stickers; absent outside the desktop app. */
  onImport?: () => void;
  /** Makes a sticker from the picked photo; absent when no photo layer is picked. */
  onMake?: () => void;
  /** What making one is doing now. */
  making?: string | null;
  /** The video editor's. */
  video?: boolean;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const { open, bar, moveTo, inOpen } = useGroupBar("stickers", mine);
  const shown = mine.filter(inOpen);

  useEffect(() => {
    let stop = false;
    for (const path of mine) {
      if (urls[path]) continue;
      playableFile(path)
        .then((url) => !stop && setUrls((old) => ({ ...old, [path]: url })))
        .catch(() => {});
    }
    return () => void (stop = true);
    // Only new stickers need their address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine]);

  return (
    <section className="fx-panel stickers" aria-label="Stickers">
      <button type="button" className="btn btn--secondary stickers__make" disabled={!onImport} onClick={onImport}>
        <Icon name="upload" size={14} />
        <span className="truncate">{open ? `Import into ${open}` : "Import stickers"}</span>
      </button>
      {!video && (
        <button type="button" className="btn btn--secondary stickers__make" disabled={!onMake || Boolean(making)} onClick={onMake}>
          <Icon name="scissors" size={14} />
          Make one from the picked photo
        </button>
      )}
      {making && (
        <p className="stickers__hint" role="status">
          {making}
        </p>
      )}
      {bar}
      {shown.length > 0 ? (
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
              <button type="button" className="fx-tile is-filter" aria-label={`Add sticker ${i + 1}`} onClick={() => onAdd(path)}>
                <span className="fx-tile__stage stickers__stage">{urls[path] && <img src={urls[path]} alt="" draggable={false} />}</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost stickers__forget"
                aria-label={`Sticker ${i + 1}: move or remove`}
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
      ) : (
        <p className="stickers__hint">{open ? EMPTY_GROUP : "Bring in your own: import pictures, or drop them here. See-through ones (PNG) look best."}</p>
      )}
      {video && shown.length > 0 && <p className="stickers__hint">A click puts one over your video at the playhead. To make it bounce or spin, pick Animation on the right.</p>}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Sticker"
          items={[moveTo(menu.path), "sep", { label: "Remove", icon: "trash", danger: true, onClick: () => onForget(menu.path) }]}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}
