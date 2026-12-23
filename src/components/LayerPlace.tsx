import { useEffect, useRef, useState } from "react";
import { layerBox, placeAt, spotAt, type PixelBox } from "../project/layerBox";
import { layerText, textLayout } from "../lib/textPicture";
import type { ClipPatch } from "../project/actions";
import { isText, keepsShape, type Clip, type MediaItem } from "../project/model";
import { Icon } from "./Icon";

const SIDES = [
  ["left", "X"],
  ["top", "Y"],
  ["width", "W"],
  ["height", "H"],
] as const;

/** Image editor: a picture, shape or text layer's place and size typed in pixels of the image. */
export function LayerPlace({ clip, media, image, onChange }: { clip: Clip; media?: MediaItem; image: { width: number; height: number }; onChange: (patch: ClipPatch) => void }) {
  // The photo's own shape (width / height), read from the file itself; shapes don't need one.
  const [picture, setPicture] = useState<number | null>(null);
  const url = clip.shape ? undefined : media?.source.previewUrl;
  useEffect(() => {
    if (!url) return;
    const img = new Image();
    img.onload = () => img.naturalWidth && img.naturalHeight && setPicture(img.naturalWidth / img.naturalHeight);
    img.src = url;
  }, [url]);

  const text = isText(clip);
  // A text's box as the preview lays it out (its lines depend on its size).
  const textBox = (c: Clip): PixelBox => {
    const { left, top, width, height } = textLayout({ ...c, text: layerText(c, image.width, image.height) }, image.width, image.height);
    return { left, top, width, height };
  };
  const ready = clip.shape || picture || text;
  const box = ready ? (text ? textBox(clip) : layerBox(clip, picture ?? 1, image.width, image.height)) : null;
  // What's typed stays until Enter or leaving the box, then becomes the layer's place.
  const [typed, setTyped] = useState<Partial<Record<keyof PixelBox, string>>>({});
  const cancelled = useRef(false);

  const apply = (side: keyof PixelBox) => {
    const value = Number(typed[side]);
    setTyped({});
    if (cancelled.current) return void (cancelled.current = false);
    if (!box || !typed[side]?.trim() || !Number.isFinite(value)) return;
    // A text box's W is the box's width (its lines wrap to it), its left edge staying put.
    if (text && clip.wrap && side === "width") {
      const width = Math.max(8, value);
      const { x, pastX } = spotAt(clip, { ...box, width }, image.width, image.height);
      return onChange({ wrap: width / image.width, x, pastX });
    }
    if (text) {
      // A text keeps its shape too: W or H scale its letters (as far as the Size slider goes), its corner stays put.
      const size = side === "width" || side === "height" ? Math.min(0.3, Math.max(0.02, (clip.size * value) / Math.max(1, box[side]))) : clip.size;
      const sized = textBox({ ...clip, size });
      const left = side === "left" ? value : box.left;
      const top = side === "top" ? value : box.top;
      return onChange({ size, ...spotAt(clip, { ...sized, left, top }, image.width, image.height) });
    }
    const next = { ...box, [side]: value };
    // Linked (the W/H link), the other side follows to keep the shape.
    if (keepsShape(clip) && side === "width") next.height = (value * box.height) / box.width;
    if (keepsShape(clip) && side === "height") next.width = (value * box.width) / box.height;
    // A photo not linked is stretched to the typed size (its own shape as `aspect`, height / width).
    const stretched = !clip.shape && !keepsShape(clip) && next.height > 0 ? { aspect: next.height / next.width } : {};
    onChange({ ...placeAt({ ...clip, ...stretched }, picture ?? 1, image.width, image.height, next), ...stretched });
  };

  if (!box) return null;
  const linked = keepsShape(clip);
  const field = ([side, label]: (typeof SIDES)[number]) => (
        <div className="insp__field" key={side}>
          <label htmlFor={`insp-place-${side}`}>{label}</label>
          <input
            id={`insp-place-${side}`}
            className="field mono"
            inputMode="numeric"
            value={typed[side] ?? String(Math.round(box[side]))}
            onChange={(e) => setTyped({ [side]: e.target.value })}
            onBlur={() => apply(side)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                cancelled.current = true;
                e.currentTarget.blur();
              }
            }}
          />
        </div>
  );
  return (
    <>
      <div className="insp__pair">{SIDES.slice(0, 2).map(field)}</div>
      {/* W, the link (keep the shape), H; text always keeps its shape (its letters can't stretch). */}
      <div className="insp__pair insp__size">
        {field(SIDES[2])}
        {!text && (
          <button
            type="button"
            className="insp__link"
            aria-pressed={linked}
            aria-label={linked ? "Width and height linked" : "Width and height not linked"}
            onClick={() => onChange({ aspectLock: !linked })}
          >
            <Icon name="link" size={13} />
          </button>
        )}
        {field(SIDES[3])}
      </div>
    </>
  );
}
