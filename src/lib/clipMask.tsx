/**
 * Clipping masks on screen (Image editor): each base layer drawn alone by compose.ts (`layerAlpha`, the same pixels the
 * saved picture clips to), shown as an SVG `<mask>` on the layers clipped to it. Moving, turning or resizing the base
 * moves that drawing with it at once; once the base has settled it's drawn again (the parts it brought in from past
 * the picture's edge weren't in the old drawing).
 */
import { useEffect, useReducer, useRef, type CSSProperties } from "react";
import { layerBox } from "../project/layerBox";
import { isText, textLines, type Clip, type Project } from "../project/model";
import { layerAlpha } from "./compose";
import { textLayout } from "./textPicture";

/** Maps a box's own pixels (0..width, 0..height) to where it sits: placed, then turned `angle` about its middle. */
export const boxFrame = (left: number, top: number, width: number, height: number, angle: number) =>
  new DOMMatrix().translate(left + width / 2, top + height / 2).rotate(angle).translate(-width / 2, -height / 2);

/** A layer's box on the picture (`aspect` = its photo's width / height) and its turn, as the preview places it. */
export function layerPlace(clip: Clip, W: number, H: number, aspect: number) {
  const box = isText(clip)
    ? textLayout({ ...clip, text: textLines(clip.text ?? "", clip.size, { width: W, height: H }, clip.font, clip.spacing) }, W, H)
    : layerBox(clip, aspect, W, H);
  return { left: box.left, top: box.top, width: box.width, height: box.height, angle: (clip.mediaId ? clip.angle : clip.rotate) ?? 0 };
}

/** Its box as a map from 0–1 across and down to picture pixels. */
function unitFrame(clip: Clip, W: number, H: number, aspect: number) {
  const { left, top, width, height, angle } = layerPlace(clip, W, H, aspect);
  return boxFrame(left, top, width, height, angle).scale(width || 1, height || 1);
}

export interface ClipAlpha {
  url: string;
  /** Maps the drawn picture's pixels to where the base is now, in picture pixels. */
  moved: DOMMatrix;
}

interface Drawn {
  url: string;
  key: string;
  frame: DOMMatrix;
  aspect: number;
}

/** Everything that changes a base's drawing. */
function drawKey(p: Project, base: Clip) {
  const { mask, ...rest } = base;
  const hidden = p.tracks.find((t) => t.id === base.trackId)?.hidden;
  // A painted mask is a long picture text, read on every drawing of the stage: its length and end stand for it.
  const maskPrint = mask && `${mask.length}:${mask.slice(-64)}`;
  return JSON.stringify([rest, maskPrint, hidden, p.image?.width, p.image?.height, p.media.find((m) => m.id === base.mediaId)?.source.url]);
}

/** How long a base stays still before it's drawn again (a drag moves the old drawing meanwhile). */
const SETTLE_MS = 250;

/** The photo's own shape (layerBox needs it) from the preview's picture, else the picture's. */
async function photoAspect(clip: Clip, W: number, H: number) {
  const img = document.querySelector<HTMLImageElement>(`[data-clip="${CSS.escape(clip.id)}"] img`);
  if (!clip.mediaId || !img) return W / H;
  await img.decode().catch(() => {});
  return img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : W / H;
}

/** Each base's drawn pixels by its id, kept up to date with the project. */
export function useClipAlphas(project: Project, bases: Clip[]): Map<string, ClipAlpha> {
  const W = project.image?.width ?? 1;
  const H = project.image?.height ?? 1;
  const drawn = useRef(new Map<string, Drawn>());
  const busy = useRef(new Set<string>());
  const latest = useRef({ project, bases });
  latest.current = { project, bases };
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const want = bases.map((b) => `${b.id}=${drawKey(project, b)}`).join("|");

  useEffect(() => {
    const draw = async (id: string) => {
      if (busy.current.has(id)) return;
      busy.current.add(id);
      try {
        // The newest wins: drawn again while the base changed during the last drawing.
        for (;;) {
          const { project: p, bases: now } = latest.current;
          const base = now.find((b) => b.id === id);
          const key = base && drawKey(p, base);
          if (!base || !key || drawn.current.get(id)?.key === key) return;
          const aspect = await photoAspect(base, W, H);
          const canvas = await layerAlpha(p, base, W, H);
          const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r));
          if (!blob) return;
          const old = drawn.current.get(id);
          drawn.current.set(id, { url: URL.createObjectURL(blob), key, frame: unitFrame(base, W, H, aspect), aspect });
          if (old) URL.revokeObjectURL(old.url);
          redraw();
        }
      } catch {
        // A base that can't be drawn (a photo not on this PC): its clipped layers stay hidden, as with an empty base.
      } finally {
        busy.current.delete(id);
      }
    };
    // A new base at once (its layers are hidden until then); a changed one once it has settled.
    const { project: p, bases: now } = latest.current;
    const due = now.filter((b) => drawn.current.get(b.id)?.key !== drawKey(p, b));
    due.filter((b) => !drawn.current.has(b.id)).forEach((b) => void draw(b.id));
    const later = window.setTimeout(() => due.forEach((b) => void draw(b.id)), SETTLE_MS);
    return () => window.clearTimeout(later);
  }, [want, W, H]);

  useEffect(() => () => drawn.current.forEach((d) => URL.revokeObjectURL(d.url)), []);

  const out = new Map<string, ClipAlpha>();
  for (const base of bases) {
    const d = drawn.current.get(base.id);
    if (d) out.set(base.id, { url: d.url, moved: unitFrame(base, W, H, d.aspect).multiply(d.frame.inverse()) });
  }
  return out;
}

/**
 * The SVG mask a clipped layer uses: its base's pixels placed in the masked element's own pixels. `local` maps those to
 * the stage's (none: the element covers the stage); `k` = stage pixels per picture pixel.
 */
export function ClipMask({ id, alpha, W, H, k, local }: { id: string; alpha?: ClipAlpha; W: number; H: number; k: number; local?: DOMMatrix }) {
  const toStage = new DOMMatrix().scale(k, k).multiply(alpha?.moved ?? new DOMMatrix());
  const transform = (local ? local.inverse().multiply(toStage) : toStage).toString();
  return (
    <mask id={id} maskUnits="userSpaceOnUse" x={-1e5} y={-1e5} width={2e5} height={2e5} style={{ maskType: "alpha" }}>
      {/* Not drawn yet: everything hidden, as an empty base hides its clipped layers. */}
      {alpha && <image href={alpha.url} width={W} height={H} preserveAspectRatio="none" transform={transform} />}
    </mask>
  );
}

/** The style that clips an element by its `ClipMask`, with its own grey mask (`own`, maskStyle's) when it has one. */
export function clipMaskStyle(id: string, own?: CSSProperties): CSSProperties {
  const clip = `url(#${id})`;
  if (!own?.maskImage) return { maskImage: clip, WebkitMaskImage: clip, maskClip: "no-clip" };
  const both = `${clip}, ${own.maskImage}`;
  return { maskImage: both, WebkitMaskImage: both, maskMode: "alpha, luminance", maskSize: "100% 100%", maskRepeat: "no-repeat", maskComposite: "intersect" };
}
