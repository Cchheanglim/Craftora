import { useLayoutEffect, useRef } from "react";
import "./HistoryPanel.css";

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
              {name || "Change"}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
