import { createContext, useContext } from "react";
import { EASES, type Ease, type KeyGroup } from "../project/keyframes";
import { Icon } from "./Icon";
import { Select } from "./Select";
import "./KeyDiamond.css";

/** A group's keyframe at the playhead: there is one (`on`), the clip has some (`has`); `toggle` absent off the clip. */
export interface KeyState {
  on: boolean;
  has: boolean;
  toggle?: () => void;
}

/** What the video editor gives its right panel for keyframes (absent in the Image editor: no diamonds there). */
export interface Keying {
  state: (group: KeyGroup) => KeyState;
  /** The clip has keyframes: the bar shows. */
  any: boolean;
  /** The playhead is on a keyframe: its way to the next one, changeable, and taking it off. */
  here: { ease: Ease; setEase: (ease: Ease) => void; remove: () => void } | null;
  /** The keyframe before / after the playhead, if any. */
  prev?: () => void;
  next?: () => void;
}

export const KeyContext = createContext<Keying | null>(null);

const LABELS: Record<KeyGroup, string> = { position: "position", size: "size", angle: "rotation", opacity: "opacity", volume: "volume" };

/** ◇ after a setting: filled with a keyframe at the playhead, outlined when the setting has keyframes elsewhere. */
export function KeyDiamond({ group }: { group: KeyGroup }) {
  const keying = useContext(KeyContext);
  if (!keying) return null;
  const { on, has, toggle } = keying.state(group);
  return (
    <button
      type="button"
      className={`key-diamond${on ? " is-on" : has ? " is-keyed" : ""}`}
      aria-pressed={on}
      aria-label={`${on ? "Remove" : "Add"} a ${LABELS[group]} keyframe at the playhead`}
      disabled={!toggle}
      onClick={toggle}
    />
  );
}

/** Above a clip's settings while it has keyframes: go to the one before or after, and the one at the playhead's way on. */
export function KeyBar() {
  const keying = useContext(KeyContext);
  if (!keying?.any) return null;
  const { here, prev, next } = keying;
  return (
    <div className="key-bar" role="group" aria-label="Keyframes">
      <span className="key-bar__title">Keyframes</span>
      <button type="button" className="btn btn--icon key-bar__step" aria-label="Keyframe before" disabled={!prev} onClick={prev}>
        <Icon name="chevronLeft" size={13} />
      </button>
      <button type="button" className="btn btn--icon key-bar__step" aria-label="Keyframe after" disabled={!next} onClick={next}>
        <Icon name="chevronRight" size={13} />
      </button>
      {here ? (
        <>
          <Select<Ease> id="key-ease" value={here.ease} options={EASES.map((e) => ({ value: e.ease, label: e.label }))} onChange={here.setEase} />
          <button type="button" className="btn btn--icon key-bar__step" aria-label="Remove this keyframe" onClick={here.remove}>
            <Icon name="trash" size={13} />
          </button>
        </>
      ) : (
        <span className="key-bar__hint">Move the playhead onto a ◇ to change how it moves on.</span>
      )}
    </div>
  );
}
