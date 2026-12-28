import type { ClipPatch } from "../project/actions";
import type { Behind, MediaItem } from "../project/model";
import { Icon } from "./Icon";
import { ColorField, Slider } from "./Inspector";

/** What the Inspector needs from the project for it (App); none where nothing can be put behind the clip. */
export interface BehindSettings {
  now?: Behind;
  /** The picture behind it, when it's one. */
  picture?: MediaItem;
  /** Asks for a picture from this PC and puts it behind the clip. */
  onPick: () => void;
  /** Gives the other videos and photos the same; none when there are no others. */
  onAll?: () => void;
  /** They all have it already. */
  onAllNow: boolean;
}

/** Video → Background, "Behind the video": what fills the frame where the clip's own picture doesn't reach. */
export function BehindField({ now, picture, onPick, onAll, onAllNow, onChange, onCheckpoint, onRelink }: BehindSettings & { onChange: (patch: ClipPatch, live?: boolean) => void; onCheckpoint: () => void; onRelink: (media: MediaItem) => void }) {
  const kinds: [Behind["kind"] | undefined, string, () => void][] = [
    [undefined, "None", () => onChange({ behind: undefined })],
    ["blur", "Blurred", () => onChange({ behind: { kind: "blur", amount: 50 } })],
    ["color", "Colour", () => onChange({ behind: { kind: "color", color: "#ffffff" } })],
    ["picture", "Picture", onPick],
  ];
  return (
    <fieldset className="insp__group">
      <legend>Behind the video</legend>
      <div className="segmented" role="group" aria-label="Behind the video">
        {kinds.map(([kind, label, pick]) => (
          <button key={label} type="button" aria-pressed={now?.kind === kind} onClick={() => now?.kind !== kind && pick()}>
            {label}
          </button>
        ))}
      </div>
      {!now && <p className="insp__hint">Fills the black bars where the picture doesn't reach the edges.</p>}
      {now?.kind === "blur" && (
        <Slider id="insp-behind-blur" label="Blur" min={10} max={100} step={1} value={now.amount} format={(v) => String(v)} onCheckpoint={onCheckpoint} onChange={(amount) => onChange({ behind: { kind: "blur", amount } }, true)} />
      )}
      {now?.kind === "color" && <ColorField label="Colour" color={now.color} onCheckpoint={onCheckpoint} onChange={(color, live) => onChange({ behind: { kind: "color", color } }, live)} />}
      {picture && (
        <>
          {picture.missing && (
            <p className="insp__warn">
              <Icon name="alert" size={13} />
              The picture can't be found. It was moved, renamed or deleted.
            </p>
          )}
          <p className="insp__hint truncate">{picture.name}</p>
          <button type="button" className="btn btn--secondary" onClick={() => (picture.missing ? onRelink(picture) : onPick())}>
            <Icon name={picture.missing ? "folder" : "image"} size={14} />
            {picture.missing ? "Find file" : "Change picture"}
          </button>
        </>
      )}
      {onAll && (now || !onAllNow) && (
        <button type="button" className="btn btn--secondary" disabled={onAllNow} onClick={onAll}>
          {onAllNow ? "Used on all videos" : "Use on all videos"}
        </button>
      )}
    </fieldset>
  );
}
