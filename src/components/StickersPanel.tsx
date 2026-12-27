import { useEffect, useState } from "react";
import { playableFile } from "../lib/engine";
import { STICKERS, STICKER_GROUPS, stickerTile, type Sticker, type StickerGroup } from "../lib/stickers";
import { Icon } from "./Icon";
import { ColorField } from "./Inspector";
import "./StickersPanel.css";

type Kind = StickerGroup | "My stickers";
const KINDS: readonly Kind[] = [...STICKER_GROUPS, "My stickers"];
const SHORT: Record<Kind, string> = { "Badges and labels": "Badges", "Doodles and arrows": "Doodles", Faces: "Faces", "My stickers": "Import" };

/** The doodles' tiles in dark ink on the tiles' light grey (they're added in the front colour). */
const INK = "#1f1f1f";

/**
 * Stickers, in both editors: badges and labels (their words a text layer; in the video editor typed here first), doodles
 * and arrows (in the front colour; in the video editor one picked here), faces, and the user's own: pictures they import
 * (or drop here: `data-my-stickers`), or made from a photo. A click adds one in the middle of the picture, picked; in the
 * video editor over the video at the playhead.
 */
export function StickersPanel({
  mine,
  onAdd,
  onAddMine,
  onForget,
  onImport,
  onMake,
  making,
  video,
}: {
  /** The user's stickers (PNG files Craftora keeps), oldest first. */
  mine: string[];
  /** `words` and `ink`: the video editor's words for a badge (empty: its own) and colour for a doodle. */
  onAdd: (sticker: Sticker, words: string, ink: string) => void;
  onAddMine: (path: string) => void;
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
  const [kind, setKind] = useState<Kind>("Badges and labels");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [words, setWords] = useState("");
  const [ink, setInk] = useState("#ffffff");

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
    <section className="fx-panel stickers" aria-label="Stickers" data-my-stickers={kind === "My stickers" || undefined}>
      <div className="segmented fx-panel__presets" role="group" aria-label="Kind of sticker">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>
            {SHORT[k]}
          </button>
        ))}
      </div>
      {kind === "Doodles and arrows" && (video ? <ColorField color={ink} onChange={setInk} onCheckpoint={() => {}} /> : <p className="stickers__hint">Doodles come in your front colour.</p>)}
      {kind === "Badges and labels" &&
        (video ? (
          <div className="insp__field">
            <label htmlFor="sticker-words">Words on the badge</label>
            <input id="sticker-words" className="field" type="text" value={words} maxLength={40} placeholder="Your own, or the ones you see" onChange={(e) => setWords(e.target.value)} />
          </div>
        ) : (
          <p className="stickers__hint">Their words are text you can change.</p>
        ))}
      {kind === "My stickers" ? (
        <>
          <button type="button" className="btn btn--secondary stickers__make" disabled={!onImport} onClick={onImport}>
            <Icon name="upload" size={14} />
            Import stickers
          </button>
          <p className="stickers__hint">Or drop pictures here. See-through ones (PNG) look best.</p>
          {!video && (
            <>
              <button type="button" className="btn btn--secondary stickers__make" disabled={!onMake || Boolean(making)} onClick={onMake}>
                <Icon name="scissors" size={14} />
                Make a sticker from the picked photo
              </button>
              <p className="stickers__hint" role={making ? "status" : undefined}>
                {making ?? (onMake ? "Cuts the photo out and gives it a white edge." : "Pick a photo layer first.")}
              </p>
            </>
          )}
          <div className="fx__grid">
            {mine.map((path, i) => (
              <div key={path} className="stickers__mine">
                <button type="button" className="fx-tile is-filter" onClick={() => onAddMine(path)}>
                  <span className="fx-tile__stage stickers__stage">{urls[path] && <img src={urls[path]} alt="" draggable={false} />}</span>
                  <span className="fx-tile__name">My sticker {i + 1}</span>
                  <span className="fx-tile__add" aria-hidden="true">
                    <Icon name="plus" size={14} />
                  </span>
                </button>
                <button type="button" className="btn btn--ghost stickers__forget" aria-label={`Delete my sticker ${i + 1}`} onClick={() => onForget(path)}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="fx__grid">
          {STICKERS.filter((s) => s.group === kind).map((s) => (
            <button key={s.id} type="button" className="fx-tile is-filter" onClick={() => onAdd(s, words, ink)}>
              <span className="fx-tile__stage stickers__stage">
                <img src={stickerTile(s, 160, video && ink !== "#ffffff" ? ink : INK, words)} alt="" draggable={false} />
              </span>
              <span className="fx-tile__name">{s.label}</span>
              <span className="fx-tile__add" aria-hidden="true">
                <Icon name="plus" size={14} />
              </span>
            </button>
          ))}
        </div>
      )}
      {video && <p className="stickers__hint">It goes over your video at the playhead. To make it bounce, spin or pop in, pick Animation on the right.</p>}
    </section>
  );
}
