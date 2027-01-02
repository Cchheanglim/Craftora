import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { store, stored } from "../lib/stored";
import { lessMotion } from "../lib/preferences";
import { shownKeys } from "../lib/shortcuts";
import { ContextMenu } from "./ContextMenu";
import { Icon, type IconName } from "./Icon";
import { RULER, Rulers, type GuideLines, type StageBox } from "./Rulers";
import { Select } from "./Select";
import "./ImageWorkspace.css";

export interface ImageTool {
  id: string;
  label: string;
  icon: IconName;
  /** Tools are drawn in groups with a thin line between groups. */
  group: "select" | "content" | "paint" | "edit";
  /** Its key (read out with its name). */
  key?: string;
  /** What it does, in its hover tip. */
  hint?: string;
  disabled?: boolean;
  /** Tools with the same stack share one button, as in Photoshop: the last one used shows; hold or right-click it for the rest. */
  stack?: string;
}

function isInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.getAttribute("role") === "textbox" ||
    target.getAttribute("role") === "combobox"
  );
}

/** The picture's room around it in the work area (px each side). */
const MARGIN = 32;
const MIN_ZOOM = 0.1;
/** The most zoom: this many times the fitted picture or its real pixels, whichever is bigger (a big photo's fit is small). */
const MAX_ZOOM = 8;

function clampPan(
  x: number,
  y: number,
  zoom: number,
  areaW: number,
  areaH: number,
  imageW: number,
  imageH: number
): { x: number; y: number } {
  if (areaW <= 0 || areaH <= 0) return { x, y };

  const cx = areaW / 2;
  const cy = areaH / 2;

  const availW = Math.max(0, areaW - 2 * MARGIN);
  const availH = Math.max(0, areaH - 2 * MARGIN);

  let picW = availW;
  let picH = availH;
  if (imageW > 0 && imageH > 0) {
    const aspect = imageW / imageH;
    picW = Math.min(availW, availH * aspect);
    picH = Math.min(availH, availW / aspect);
  }

  const scaledW = picW * zoom;
  const scaledH = picH * zoom;

  // Clamp x/y so at least 80px of the picture stays visible
  const minVisible = 80;
  const marginX = Math.min(minVisible, scaledW);
  const marginY = Math.min(minVisible, scaledH);

  const minX = marginX - cx - scaledW / 2;
  const maxX = areaW - marginX - cx + scaledW / 2;

  const minY = marginY - cy - scaledH / 2;
  const maxY = areaH - marginY - cy + scaledH / 2;

  const clampedX = minX <= maxX ? Math.min(maxX, Math.max(minX, x)) : 0;
  const clampedY = minY <= maxY ? Math.min(maxY, Math.max(minY, y)) : 0;

  return { x: clampedX, y: clampedY };
}

/** The picture's zoom and pan in the work area, kept in App so the top bar's zoom box can show and change them. */
export interface ImageView {
  zoom: number;
  pan: { x: number; y: number };
  /** Zoom as a percentage of the picture's real pixels. */
  pct: number;
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  /** Zoom so the picture shows at `pct` % of its real pixels. */
  zoomTo: (pct: number) => void;
  /** Zoom by `factor` around a point of the work area (px from its top left). */
  zoomAround: (factor: number, x: number, y: number) => void;
  /** Moves the picture to `x`, `y` (kept partly on screen). */
  panTo: (x: number, y: number) => void;
  /** Moves the picture by `dx`, `dy` from where it's shown. */
  panBy: (dx: number, dy: number) => void;
  /** Called on every frame of a zoom, for what follows the picture (the rulers). */
  moved: { current: () => void };
  /** The work area's element, which the view measures. */
  areaRef: (el: HTMLElement | null) => void;
}

export function useImageView(imageSize: { width: number; height: number }): ImageView {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [area, setArea] = useState<HTMLElement | null>(null);
  const [areaSize, setAreaSize] = useState({ width: 0, height: 0 });
  // Read by the handlers, which stay the same functions from render to render.
  const now = useRef({ zoom, pan, area, areaSize, imageSize });
  now.current = { zoom, pan, area, areaSize, imageSize };
  /** Where a zoom under way is going, and what the screen shows meanwhile: ahead of the state. */
  const goal = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(null);
  const shown = useRef({ zoom, pan });
  if (!goal.current) shown.current = { zoom, pan };
  const moved = useRef(() => {});

  useEffect(() => {
    if (!area) return;
    const ro = new ResizeObserver(([entry]) => setAreaSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    ro.observe(area);
    return () => ro.disconnect();
  }, [area]);

  // The fitted picture's width (zoom 1), for the percentage.
  const fittedWidth = (a = areaSize, img = imageSize) =>
    img.width > 0 && img.height > 0 && a.width > 2 * MARGIN && a.height > 2 * MARGIN
      ? Math.min(a.width - 2 * MARGIN, ((a.height - 2 * MARGIN) * img.width) / img.height)
      : Math.max(0, a.width - 2 * MARGIN);

  const handlers = useMemo(() => {
    const clamp = (x: number, y: number, z: number) => {
      const { areaSize: a, imageSize: img } = now.current;
      return clampPan(x, y, z, a.width, a.height, img.width, img.height);
    };
    const draw = (zoom: number, pan: { x: number; y: number }) => {
      shown.current = { zoom, pan };
      setZoom(zoom);
      setPan(pan);
    };
    // Glides there in about a fifth of a second; another zoom on the way moves the goal. Meanwhile the picture is only
    // scaled as it was last drawn: drawing the whole window on every frame took a tenth of a second.
    const go = (zoom: number, pan: { x: number; y: number }) => {
      const gliding = goal.current;
      goal.current = { zoom, pan };
      if (gliding) return;
      let before = performance.now();
      const step = (time: number) => {
        const to = goal.current;
        if (!to) return;
        const { zoom: z, pan: p } = shown.current;
        const { zoom: drawnZoom, pan: drawnPan, area } = now.current;
        const camera = area?.querySelector<HTMLElement>(".image-ws__camera");
        const left = Math.log(to.zoom / z);
        const part = 1 - Math.exp(-Math.max(0, time - before) / 45);
        before = time;
        if (!camera || lessMotion() || (Math.abs(left) < 0.002 && Math.hypot(to.pan.x - p.x, to.pan.y - p.y) < 0.5)) {
          goal.current = null;
          draw(to.zoom, to.pan);
          return;
        }
        const nz = z * Math.exp(left * part);
        // The point zoomed around stays still when the place goes along with the zoom.
        const along = Math.abs(left) < 0.002 ? part : (nz - z) / (to.zoom - z);
        const np = { x: p.x + (to.pan.x - p.x) * along, y: p.y + (to.pan.y - p.y) * along };
        const grown = nz / drawnZoom;
        // A long zoom is drawn sharp again on its way.
        if (Math.abs(Math.log(grown)) > 0.5) draw(nz, np);
        else {
          shown.current = { zoom: nz, pan: np };
          camera.style.willChange = "transform";
          camera.style.scale = String(grown);
          camera.style.translate = `${np.x - drawnPan.x * grown}px ${np.y - drawnPan.y * grown}px`;
          moved.current();
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const heading = () => goal.current ?? shown.current;
    // Zoom keeping the work area's point (px from its centre) still.
    const zoomBy = (next: number, px = 0, py = 0) => {
      const { areaSize: a, imageSize: img } = now.current;
      const { zoom: z, pan: p } = heading();
      const nz = Math.min(MAX_ZOOM * Math.max(1, img.width / (fittedWidth(a, img) || Infinity)), Math.max(MIN_ZOOM, next));
      go(nz, clamp(px - ((px - p.x) * nz) / z, py - ((py - p.y) * nz) / z, nz));
    };
    const panTo = (x: number, y: number) => {
      const { zoom } = heading();
      goal.current = null;
      draw(zoom, clamp(x, y, zoom));
    };
    return {
      zoomIn: () => zoomBy(heading().zoom * 1.25),
      zoomOut: () => zoomBy(heading().zoom / 1.25),
      fit: () => go(1, { x: 0, y: 0 }),
      zoomTo: (pct: number) => {
        const { areaSize: a, imageSize: img } = now.current;
        const w = fittedWidth(a, img);
        if (w > 0 && img.width > 0) zoomBy(((pct / 100) * img.width) / w);
      },
      zoomAround: (factor: number, x: number, y: number) => {
        const { areaSize: a } = now.current;
        zoomBy(heading().zoom * factor, x - a.width / 2, y - a.height / 2);
      },
      panTo,
      panBy: (dx: number, dy: number) => panTo(heading().pan.x + dx, heading().pan.y + dy),
    };
    // fittedWidth only reads its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const w = fittedWidth();
  const pct = imageSize.width > 0 ? Math.round(((zoom * w) / imageSize.width) * 100) : Math.round(zoom * 100);
  return { zoom, pan, pct, ...handlers, moved, areaRef: setArea };
}

/** The top bar's zoom box: the zoom now, and Fit or a set size. */
export function ZoomSelect({ view }: { view: ImageView }) {
  return (
    <Select
      className="mono image-ws__zoom"
      value="now"
      options={[
        { value: "now", label: `${view.pct}%`, disabled: true },
        { value: "fit", label: "Fit" },
        { value: "50", label: "50%" },
        { value: "100", label: "100%" },
        { value: "200", label: "200%" },
      ]}
      onChange={(v) => (v === "fit" ? view.fit() : v !== "now" && view.zoomTo(Number(v)))}
    />
  );
}

/** How tall the Layers list starts, and the Properties' least room over it. */
const LAYERS_H = 232;
const PROPS_MIN = 200;
const LAYERS_KEY = "craftora.imageLayersHeight";

/** The height the user dragged the line to; null when they never did (then Layers take half the column). */
function savedLayersHeight(): number | null {
  try {
    const n = Number(stored(LAYERS_KEY));
    return n >= 96 ? n : null;
  } catch {
    return null;
  }
}

/**
 * The Image editor, laid out like a photo editor: an options bar across the top, a thin tool column at the left (with a
 * tool's panel beside it), the picture in a grey work area under its name tab and over a status line, and a dock at the
 * right with the picked layer's settings over the layers (a line between them drags).
 */
export function ImageWorkspace(props: {
  tools: ImageTool[];
  activeTool: string;
  onTool: (id: string) => void;
  /** The options bar's contents: what the picked tool and layer can do. */
  options: ReactNode;
  /** The picture's name and size, for its tab and the status line. */
  doc: { name: string; width: number; height: number };
  /** The open tool's panel (photos, shapes, canvas size…), in a 300px column next to the tool strip; null = none. */
  flyout: ReactNode | null;
  /** The picture (it fits its box by itself). */
  canvas: ReactNode;
  /** What's being worked on ("Merging…"), in the picture's corner as Spot healing's note is. */
  note?: string;
  view: ImageView;
  properties: ReactNode;
  layers: ReactNode;
  /** The foreground/background colour squares, under the tools. */
  colours?: ReactNode;
  /** The selection's size in picture px, for the status line (null = nothing selected). */
  selectionSize?: { width: number; height: number } | null;
  /** View > Rulers. */
  rulers?: boolean;
  /** View > Grid. */
  grid?: boolean;
  /** The picture's guides, View > Guides, whether they can be moved, and a drag's result (one change). */
  guides?: { lines: GuideLines; show: boolean; locked: boolean; onChange: (lines: GuideLines) => void };
}) {
  const { tools, activeTool, onTool, options, doc, flyout, canvas, note, view, properties, layers, colours, selectionSize, rulers, grid, guides } = props;

  const [panelsVisible, setPanelsVisible] = useState(true);
  const [spaceDown, setSpaceDown] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [layersH, setLayersH] = useState(() => savedLayersHeight() ?? LAYERS_H);
  // Each stack's tool on its button: the one used last (picked from its list or by its key).
  const [stackShows, setStackShows] = useState<Record<string, string>>({});
  const activeStack = tools.find((t) => t.id === activeTool)?.stack;
  useEffect(() => {
    if (activeStack) setStackShows((s) => (s[activeStack] === activeTool ? s : { ...s, [activeStack]: activeTool }));
  }, [activeStack, activeTool]);
  const [stackMenu, setStackMenu] = useState<{ stack: string; x: number; y: number } | null>(null);
  const holdTimer = useRef(0);

  const workAreaRef = useRef<HTMLElement | null>(null);
  // The options bar with too little room for every button's name: its action buttons show just their icons, their names
  // as hover tips (and still read out). Checked when the window resizes or the bar's buttons change, not every drawing.
  const optionsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const bar = optionsRef.current;
    if (!bar) return;
    const fit = () => {
      // The Move tool's row of actions, or the painting tools' whole bar.
      const row = bar.querySelector<HTMLElement>(".image-options") ?? bar;
      bar.classList.remove("is-tight");
      const tight = Boolean(row && row.scrollWidth > row.clientWidth + 1);
      bar.classList.toggle("is-tight", tight);
      for (const b of bar.querySelectorAll<HTMLButtonElement>(".image-options .btn--ghost:not(.image-options__check)"))
        if (tight) b.title = b.textContent?.trim() ?? "";
        else b.removeAttribute("title");
    };
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(bar);
    const buttons = new MutationObserver(fit);
    buttons.observe(bar, { childList: true, subtree: true });
    return () => {
      sizes.disconnect();
      buttons.disconnect();
    };
  }, []);
  // The rulers sit over the work area's top and left edges: the picture is centred and fitted in the room past them.
  const rulerRef = useRef(0);
  rulerRef.current = rulers ? RULER : 0;
  const dockRef = useRef<HTMLElement | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Where the picture is in the work area (the rulers measure from it): read after every drawing, and when the work
  // area or the picture changes size without one.
  const [stageBox, setStageBox] = useState<StageBox | null>(null);
  const measure = useRef(() => {});
  measure.current = () => {
    const area = workAreaRef.current;
    const stage = area?.querySelector<HTMLElement>(".preview__stage");
    if (!area || !stage) return;
    const [a, s] = [area.getBoundingClientRect(), stage.getBoundingClientRect()];
    const next = { left: s.left - a.left, top: s.top - a.top, width: s.width, height: s.height, areaW: a.width, areaH: a.height };
    setStageBox((old) => (old && (Object.keys(next) as (keyof StageBox)[]).every((k) => Math.abs(old[k] - next[k]) < 0.01) ? old : next));
  };
  view.moved.current = () => measure.current();
  // Drawn at its new size: what stood in for it meanwhile goes (`useImageView`), before the rulers measure.
  useLayoutEffect(() => {
    const camera = workAreaRef.current?.querySelector<HTMLElement>(".image-ws__camera");
    for (const name of ["will-change", "scale", "translate"]) camera?.style.removeProperty(name);
  }, [view.zoom, view.pan]);
  useLayoutEffect(() => measure.current());
  useEffect(() => {
    const area = workAreaRef.current;
    if (!area) return;
    const sizes = new ResizeObserver(() => measure.current());
    sizes.observe(area);
    const stage = area.querySelector(".preview__stage");
    if (stage) sizes.observe(stage);
    return () => sizes.disconnect();
  }, [stageBox !== null]);

  // Keyboard: Tab hides the panels, Space pans, Ctrl+0 fits, Ctrl+= / Ctrl+- zoom.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputTarget(e.target)) return;

      if (e.key === "Tab") {
        e.preventDefault();
        setPanelsVisible((v) => !v);
        return;
      }

      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === "0") {
          e.preventDefault();
          viewRef.current.fit();
        } else if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          viewRef.current.zoomIn();
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          viewRef.current.zoomOut();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };

    const onBlur = () => setSpaceDown(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Wheel: Ctrl zooms around the pointer, otherwise it pans (non-passive, to stop the page scrolling).
  useEffect(() => {
    const el = workAreaRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        // As far as it scrolled: a mouse notch (a line, or a whole 100 px) is about 10%; a touchpad pinch's many small
        // steps count 4 times as much, so one pinch zooms about as far as the fingers move (owner: it took 2 to 4 pinches).
        const notch = e.deltaMode === 1 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        // From the room the picture has, which starts after the rulers (the work area's padding).
        const ruler = rulerRef.current;
        v.zoomAround(Math.exp(-Math.max(-300, Math.min(300, dy)) / (notch ? 1000 : 250)), e.clientX - rect.left - ruler, e.clientY - rect.top - ruler);
      } else {
        const dx = e.shiftKey ? (e.deltaX !== 0 ? e.deltaX : e.deltaY) : e.deltaX;
        const dy = e.shiftKey ? 0 : e.deltaY;
        v.panBy(-dx, -dy);
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Owner: Layers get half the column unless the line was dragged (they work in Layers all the time).
  useEffect(() => {
    const dock = dockRef.current;
    if (savedLayersHeight() === null && dock) setLayersH(Math.round(Math.max(LAYERS_H, Math.min(dock.clientHeight - PROPS_MIN, dock.clientHeight / 2))));
  }, []);

  /** The line between Layers and Properties: dragged or moved with the arrow keys, remembered for next time. */
  const setLayersHeight = (h: number) => {
    const room = (dockRef.current?.clientHeight ?? 800) - PROPS_MIN;
    const next = Math.round(Math.max(96, Math.min(room, h)));
    setLayersH(next);
    try {
      store(LAYERS_KEY, String(next));
    } catch {
      // Not remembered this time.
    }
  };

  const isPanTool = activeTool === "hand" || spaceDown;
  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <div className={`image-ws${panelsVisible ? "" : " image-ws--immersive"}${flyout !== null ? " has-flyout" : ""}`}>
      <div ref={optionsRef} className="image-ws__options">
        {options}
      </div>

      <nav className="image-ws__tools" aria-label="Tools">
        {tools.map((member, idx) => {
          // A stack draws one button, where its first tool is.
          if (member.stack && tools.findIndex((t) => t.stack === member.stack) !== idx) return null;
          const stack = member.stack ? tools.filter((t) => t.stack === member.stack) : [];
          const shown = stack.find((t) => t.id === (stack.some((t) => t.id === activeTool) ? activeTool : stackShows[member.stack!])) ?? member;
          // A greyed tool doesn't hide the stack: Crop waits for a photo, Canvas size under it doesn't.
          const tool = shown.disabled ? (stack.find((t) => !t.disabled) ?? shown) : shown;
          const prevTool = tools[idx - 1];
          const isNewGroup = prevTool && prevTool.group !== tool.group;
          const openList = (button: HTMLElement) => {
            const box = button.getBoundingClientRect();
            setStackMenu({ stack: member.stack!, x: box.right + 4, y: box.top });
          };
          return (
            <Fragment key={member.stack ?? tool.id}>
              {isNewGroup && <div className="image-ws__tool-sep" role="separator" />}
              <button
                type="button"
                className={`image-ws__tool${tool.id === activeTool ? " is-active" : ""}${stack.length ? " has-stack" : ""}`}
                aria-label={tool.key ? `${tool.label} (${shownKeys(tool.key, "image")})` : tool.label}
                aria-pressed={tool.id === activeTool}
                aria-haspopup={stack.length ? "menu" : undefined}
                title={`${tool.label}${tool.key ? ` (${shownKeys(tool.key, "image")})` : ""}${tool.hint ? ` · ${tool.hint}` : ""}`}
                data-tip-side="right"
                disabled={tool.disabled}
                onClick={() => onTool(tool.id)}
                onContextMenu={
                  stack.length
                    ? (e) => {
                        e.preventDefault();
                        openList(e.currentTarget);
                      }
                    : undefined
                }
                onPointerDown={
                  stack.length
                    ? (e) => {
                        if (e.button !== 0) return;
                        const button = e.currentTarget;
                        holdTimer.current = window.setTimeout(() => openList(button), 350);
                      }
                    : undefined
                }
                onPointerUp={() => clearTimeout(holdTimer.current)}
                onPointerLeave={() => clearTimeout(holdTimer.current)}
                onKeyDown={
                  stack.length
                    ? (e) => {
                        if (e.key !== "ArrowRight") return;
                        e.preventDefault();
                        openList(e.currentTarget);
                      }
                    : undefined
                }
              >
                <Icon name={tool.icon} size={16} />
              </button>
            </Fragment>
          );
        })}
        {stackMenu && (
          <ContextMenu
            x={stackMenu.x}
            y={stackMenu.y}
            label="Tools"
            onClose={() => setStackMenu(null)}
            items={tools
              .filter((t) => t.stack === stackMenu.stack && !t.disabled)
              .map((t) => ({ label: t.label, icon: t.icon, shortcut: t.key && shownKeys(t.key, "image"), current: t.id === activeTool, onClick: () => onTool(t.id) }))}
          />
        )}
        {colours && (
          <>
            <div className="image-ws__tool-sep" role="separator" />
            {colours}
          </>
        )}
      </nav>

      {flyout !== null && <aside className="image-ws__flyout">{flyout}</aside>}

      <div className="image-ws__stage">
      <div className="image-ws__doctabs">
        <span className="image-ws__doctab">
          {doc.name}
        </span>
      </div>
      <main
        ref={(el) => {
          workAreaRef.current = el;
          view.areaRef(el);
        }}
        className={`image-ws__work${isDragging ? " is-grabbing" : isPanTool ? " is-grab" : ""}`}
        style={{ "--ruler": `${rulerRef.current}px` } as CSSProperties}
        onPointerDownCapture={(e) => {
          if (isPanTool && e.button === 0) {
            e.stopPropagation();
            e.preventDefault();
            dragRef.current = { startX: e.clientX, startY: e.clientY, origX: view.pan.x, origY: view.pan.y };
            setIsDragging(true);
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (d) view.panTo(d.origX + e.clientX - d.startX, d.origY + e.clientY - d.startY);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          className="image-ws__camera"
          style={{ transform: `translate(${view.pan.x}px, ${view.pan.y}px)` }}
        >
          {/* Laid out at its zoomed size, not scaled by a transform: that puts layers on whole pixels before the zoom, some
              picture pixels off at 800%. `--unscale` undoes the zoom for the lines and marks drawn on the picture. */}
          <div className="image-ws__sheet" style={{ zoom: view.zoom, width: `${view.zoom * 100}%`, height: `${view.zoom * 100}%`, "--unscale": 1 / view.zoom } as CSSProperties}>
            {canvas}
          </div>
        </div>
        {note && (
          <span className="preview__healing image-ws__note" role="status">
            {note}
          </span>
        )}
        {stageBox && (rulers || grid || guides?.show) && (
          <Rulers
            box={stageBox}
            picture={doc}
            rulers={Boolean(rulers)}
            grid={Boolean(grid)}
            guides={guides?.lines ?? { x: [], y: [] }}
            showGuides={Boolean(guides?.show)}
            movable={activeTool === "move" && !guides?.locked}
            onGuides={(lines) => guides?.onChange(lines)}
          />
        )}
      </main>
      {/* As photo editors have it: the picture's size, the zoom, the tool, and the selection's size while there is one. */}
      <footer className="image-ws__status mono">
        <span>
          {doc.width} × {doc.height} px
        </span>
        <span>{view.pct}%</span>
        <span>{tools.find((t) => t.id === activeTool)?.label ?? "Move"}</span>
        {selectionSize && (
          <span>
            Selection {Math.round(selectionSize.width)} × {Math.round(selectionSize.height)} px
          </span>
        )}
      </footer>
      </div>

      <aside ref={dockRef} className="image-ws__dock" style={{ "--layers-h": `${layersH}px` } as CSSProperties}>
        <section className="image-ws__props" aria-label="Properties">
          {properties}
        </section>
        <div
          className="image-ws__grip"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Layers height"
          aria-valuenow={layersH}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const start = { y: e.clientY, h: layersH };
            const move = (ev: PointerEvent) => setLayersHeight(start.h - (ev.clientY - start.y));
            const up = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              setLayersHeight(layersH + (e.key === "ArrowUp" ? 16 : -16));
            }
          }}
        >
          <span />
        </div>
        <section className="image-ws__layers" aria-label="Layers">
          {layers}
        </section>
      </aside>
    </div>
  );
}
