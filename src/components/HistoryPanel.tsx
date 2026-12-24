import { useLayoutEffect, useRef } from "react";
import { Icon, type IconName } from "./Icon";
import "./HistoryPanel.css";

/** Each step's icon by its name (project/stepName.ts), as photo editors mark the tool that made it. */
const ICONS: [RegExp, IconName][] = [
  [/^Open$/, "image"],
  [/^Move$/, "pointer"],
  [/^(Free transform|Canvas size|Image size)$/, "fit"],
  [/^Rotate$/, "rotate"],
  [/^Crop$/, "crop"],
  [/^Flip$/, "flip"],
  [/^(Opacity|Fill|Blending) change$/, "blend"],
  [/^(Layer style|Effect)$/, "sparkle"],
  [/text|font/i, "text"],
  [/shape/i, "star"],
  [/^Delete/, "trash"],
  [/^New layer$/, "plus"],
  [/adjustment|Adjust|Filter|^New .* layer$/i, "adjustment"],
  [/mask/i, "clipped"],
  [/^Paint$/, "brush"],
  [/^(Spot healing|Healing brush)$/, "heal"],
  [/^Remove brush$/, "remove"],
  [/^Clone stamp$/, "stamp"],
  [/^Blur$/, "drop"],
  [/^Sharpen$/, "sharpen"],
  [/^Smudge$/, "smudge"],
  [/^Smooth skin$/, "skin"],
  [/^Whiten teeth$/, "tooth"],
  [/^Brighten eyes$/, "eye"],
  [/^Colour brush$/, "tint"],
  [/^Liquify$/, "liquify"],
  [/^Remove background$/, "scissors"],
  [/^(Duplicate layer|Paste|Merge down|Merge layers|Merge visible|Flatten image)$/, "copy"],
  [/group/i, "folder"],
  [/^Guides$/, "grid"],
  [/^Background colour$/, "bucket"],
  [/^Hide layer$/, "eyeOff"],
  [/^Show layer$/, "eye"],
  [/^Lock layer$/, "lock"],
  [/^Unlock layer$/, "unlock"],
  [/^(Select|Deselect)$/, "marquee"],
  [/^Link width/, "link"],
];
const iconOf = (name: string): IconName => ICONS.find(([test]) => test.test(name))?.[1] ?? "pencil";

/**
 * The Image editor's History panel, the Layers panel's neighbour tab: every step taken (useProject's names), the one
 * the picture shows now highlighted, the later ones (they can be redone) greyed. A click goes back or forward to a step.
 */
export function HistoryPanel({
  history,
  layerCount,
  onStep,
  onLayers,
}: {
  history: { names: string[]; at: number };
  layerCount: number;
  /** Go `by` steps: back when negative (Undo that many times), forward when positive (Redo). */
  onStep: (by: number) => void;
  onLayers: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  // The step shown now stays in view (a new step lands at the bottom).
  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>(".is-now")?.scrollIntoView({ block: "nearest" });
  }, [history.at, history.names.length]);
  return (
    <section className="layers-panel history-panel" aria-label="History">
      <div className="layers-panel__header">
        <button type="button" className="layers-panel__tab" onClick={onLayers}>
          Layers <span className="layers-panel__count">{layerCount}</span>
        </button>
        <div className="layers-panel__header-left">
          <span className="layers-panel__title">History</span>
          <span className="layers-panel__count">{history.names.length}</span>
        </div>
        <span className="history-panel__spacer" />
      </div>
      <ol ref={list} className="history-panel__list">
        {history.names.map((name, i) => (
          <li key={i}>
            <button
              type="button"
              className={`history-panel__step${i === history.at ? " is-now" : ""}${i > history.at ? " is-undone" : ""}`}
              aria-current={i === history.at ? "step" : undefined}
              onClick={() => i !== history.at && onStep(i - history.at)}
            >
              <Icon name={iconOf(name)} size={12} />
              <span>{name || "Change"}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
