import type { Collage } from "../project/model";
import { SCATTERED, cellBoxes, layoutsFor, type Layout } from "../lib/collage";
import { Icon } from "./Icon";
import { PaintSlider } from "./PaintOptions";
import "./StickersPanel.css";

const BACKGROUNDS = [
  ["#ffffff", "White"],
  ["#f3ede1", "Cream"],
  ["#d9d9d9", "Grey"],
  ["#1d1d1d", "Black"],
  ["#f8d7df", "Pink"],
  ["#d6e8f7", "Blue"],
] as const;

/** A layout's tile: its cells as boxes, or Scattered's turned prints. */
export function layoutTile(layout: Layout | null, count: number, [W, H] = [120, 90]) {
  const shapes = layout
    ? cellBoxes(layout, W, H, 5).map((b) => `<rect x="${b.left}" y="${b.top}" width="${b.width}" height="${b.height}" fill="#3b4048"/>`)
    : Array.from({ length: Math.min(count, 6) }, (_, i) => {
        const [x, y, a] = [18 + (i % 3) * 32, 14 + Math.floor(i / 3) * 34, ((i * 37) % 21) - 10];
        return `<rect x="${x}" y="${y}" width="36" height="28" fill="#3b4048" stroke="#ffffff" stroke-width="2.5" transform="rotate(${a} ${x + 18} ${y + 14})"/>`;
      });
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">${shapes.join("")}</svg>`)}`;
}

/**
 * The Image editor's Collage tool: with no collage, make one from the photos here or start a new one from this PC;
 * with one, its layout (grids for its number of photos, or Scattered), spacing, round corners, background, and the
 * picked photo's Replace. Every change places the photos again (a drag inside a grid photo slides it in its cell).
 */
export function CollagePanel({
  collage,
  background,
  photos,
  picked,
  onMake,
  onNew,
  onChange,
  onReplace,
}: {
  collage: Collage | null;
  background: string;
  /** How many photo layers the picture has (a collage needs 2 to 9). */
  photos: number;
  /** A collage photo is picked (Replace works on it). */
  picked: boolean;
  onMake: () => void;
  /** File > New collage; absent in the browser preview. */
  onNew?: () => void;
  /** The collage changed (`step`: a step of its own; false while a slider drags in the one it started). */
  onChange: (c: Collage, step: boolean, background?: string) => void;
  onReplace?: () => void;
}) {
  if (!collage) {
    return (
      <section className="fx-panel stickers" aria-label="Collage">
        <button type="button" className="btn btn--secondary stickers__make" disabled={photos < 2} onClick={onMake}>
          <Icon name="grid" size={14} />
          Make a collage of the {photos > 1 ? `${photos} ` : ""}photos here
        </button>
        <p className="stickers__hint">{photos < 2 ? "Add at least 2 photos to the picture first, or start a new collage." : "Lays them out in a grid you can change."}</p>
        {onNew && (
          <button type="button" className="btn btn--secondary stickers__make" onClick={onNew}>
            <Icon name="plus" size={14} />
            New collage from photos on this PC
          </button>
        )}
      </section>
    );
  }
  const n = collage.cells.length;
  const grids = layoutsFor(n);
  const scattered = collage.layout === SCATTERED;
  const set = (patch: Partial<Collage>, step = true, bg?: string) => onChange({ ...collage, ...patch }, step, bg);
  // A slider's drag is one step: it starts when grabbed (or a key moves it), and each move lands in it.
  const grab = () => onChange(collage, true);
  return (
    <section className="fx-panel stickers" aria-label="Collage">
      <p className="stickers__hint">
        {n} photos. {scattered ? "Drag them anywhere." : "Drag a photo to move it inside its box."}
      </p>
      <div className="fx__grid">
        {[...grids, null].map((l) => {
          const id = l?.id ?? SCATTERED;
          return (
            <button key={id} type="button" className="fx-tile is-filter" aria-pressed={collage.layout === id} aria-label={l ? `${l.columns ? "Columns" : "Rows"} ${l.rows.join(", ")}` : "Scattered"} onClick={() => set({ layout: id })}>
              <span className="fx-tile__stage stickers__stage">
                <img src={layoutTile(l, n)} alt="" draggable={false} />
              </span>
              {/* Rows top to bottom ("1 / 3"), columns left to right ("1 | 3"). */}
              <span className="fx-tile__name">{l ? l.rows.join(l.columns ? " | " : " / ") : "Scattered"}</span>
            </button>
          );
        })}
      </div>
      {!scattered && (
        <div className="stickers__sliders" onPointerDownCapture={grab} onKeyDownCapture={grab}>
          <PaintSlider id="collage-spacing" label="Spacing" min={0} max={80} value={Math.round(collage.spacing * 1000)} display={`${Math.round(collage.spacing * 1000) / 10}%`} onChange={(v) => set({ spacing: v / 1000 }, false)} />
          <PaintSlider id="collage-corner" label="Corners" min={0} max={50} value={Math.round(collage.corner * 100)} display={`${Math.round(collage.corner * 100)}%`} onChange={(v) => set({ corner: v / 100 }, false)} />
        </div>
      )}
      <div className="collage__colours" role="radiogroup" aria-label="Background">
        <span className="paint-opts__label">Background</span>
        {BACKGROUNDS.map(([colour, name]) => (
          <button key={colour} type="button" role="radio" aria-checked={background.toLowerCase() === colour} aria-label={name} className="insp__swatch" style={{ background: colour }} onClick={() => set({}, true, colour)} />
        ))}
      </div>
      {onReplace && (
        <button type="button" className="btn btn--secondary stickers__make" disabled={!picked} onClick={onReplace}>
          <Icon name="image" size={14} />
          Replace the picked photo…
        </button>
      )}
    </section>
  );
}
