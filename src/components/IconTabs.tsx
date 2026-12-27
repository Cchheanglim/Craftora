import { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon, type IconName } from "./Icon";
import "./IconTabs.css";

/**
 * A panel's tabs as icon-over-label buttons in a grid: up to five in one row, more in two even rows in a narrow panel
 * and one row when it's wide. Every
 * tab is always in view (no More menu), and none moves when another is picked.
 */
export function IconTabs<T extends string>({
  tabs,
  value,
  onPick,
  label,
  idPrefix,
}: {
  /** `why`: a greyed tab's reason, shown on hover (it stays hoverable: aria-disabled instead of disabled). */
  tabs: { id: T; label: string; icon: IconName; disabled?: boolean; why?: string }[];
  /** The open tab; null when the panel shows something else (a settings panel). */
  value: T | null;
  onPick: (id: T) => void;
  label: string;
  /** Each tab's id is `<idPrefix>-<tab id>`, for the panel's aria-labelledby. */
  idPrefix: string;
}) {
  // The picked tab lights up at once; its panel follows as React has time (a transition), so the highlight's slide
  // never waits for a heavy panel (Filters, Effects) to draw.
  const [picked, setPicked] = useState(value);
  useEffect(() => setPicked(value), [value]);
  // The highlight under the picked tab, placed where the tab is (any grid, any panel width) and sliding between them.
  const list = useRef<HTMLDivElement>(null);
  const [glow, setGlow] = useState<CSSProperties | null>(null);
  const [live, setLive] = useState(false);
  useLayoutEffect(() => {
    const box = list.current;
    const tab = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !tab) return setGlow(null);
    const place = () => setGlow({ "--x": `${tab.offsetLeft}px`, "--y": `${tab.offsetTop}px`, "--w": `${tab.offsetWidth}px`, "--h": `${tab.offsetHeight}px` } as CSSProperties);
    place();
    const watch = new ResizeObserver(place);
    watch.observe(box);
    return () => watch.disconnect();
  }, [picked, tabs.length]);
  // Placed without sliding the first time, then it slides.
  useEffect(() => {
    if (!glow || live) return;
    const frame = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(frame);
  }, [glow, live]);
  // Drawn again only when a tab changes, not on every step of playback; a press does what `onPick` is by then.
  const pick = useRef(onPick);
  pick.current = onPick;
  const drawn = useMemo(
    () =>
      tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`${idPrefix}-${t.id}`}
          aria-selected={t.id === picked}
          className="icon-tabs__tab"
          disabled={t.disabled && !t.why}
          aria-disabled={t.disabled && t.why ? true : undefined}
          title={t.disabled ? t.why : undefined}
          onClick={() => {
            if (t.disabled) return;
            setPicked(t.id);
            startTransition(() => pick.current(t.id));
          }}
        >
          <Icon name={t.icon} size={15} />
          <span>{t.label}</span>
        </button>
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(tabs), picked, idPrefix],
  );
  return (
    <div className="icon-tabs-box">
      <div ref={list} className="icon-tabs" role="tablist" aria-label={label} data-count={tabs.length} style={{ "--narrow": tabs.length <= 5 ? tabs.length : Math.ceil(tabs.length / 2) } as CSSProperties}>
        {glow && <span className={`icon-tabs__glow${live ? " is-live" : ""}`} style={glow} aria-hidden="true" />}
        {drawn}
      </div>
    </div>
  );
}
