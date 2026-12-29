import type { Clip, Crop } from "./model";
import { shapeBox } from "./shapes";

/** A layer's box on a `W` × `H` image, in pixels. */
export interface PixelBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Spot = Pick<Clip, "x" | "y" | "pastX" | "pastY">;
type Placed = Spot & Pick<Clip, "size" | "crop" | "rotate" | "fill" | "shape" | "aspect">;

/** A picture's shape on screen (width / height) after its crop and quarter turn; `picture` is the file's own. */
function shownAspect(clip: Placed, picture: number) {
  const { left, top, right, bottom } = clip.crop;
  const upright = (picture * (1 - left - right)) / (1 - top - bottom);
  return clip.rotate === 90 || clip.rotate === 270 ? 1 / upright : upright;
}

/** Width of a size-1 picture as a share of the image width (Preview's `PictureLayer`: fit, or cover with `fill`). */
function fitWidth(clip: Pick<Clip, "fill">, aspect: number, W: number, H: number) {
  const wider = aspect >= W / H;
  return clip.fill ? (wider ? aspect / (W / H) : 1) : wider ? 1 : aspect / (W / H);
}

/** Where a picture or shape layer sits; `picture` = the picture file's width / height (unused for shapes). */
export function layerBox(clip: Placed, picture: number, W: number, H: number): PixelBox {
  if (clip.shape) return shapeBox(clip, W, H);
  const aspect = clip.aspect ? 1 / clip.aspect : shownAspect(clip, picture);
  const width = W * fitWidth(clip, aspect, W, H) * clip.size;
  const height = width / aspect;
  return { left: (W - width) * clip.x + (clip.pastX ?? 0) * W, top: (H - height) * clip.y + (clip.pastY ?? 0) * H, width, height };
}

/** Image editor: the most a photo may grow, as a share of fitting the picture (photo editors let a layer outgrow it). */
export const MAX_STILL_PICTURE = 10;

/**
 * The clip fields that put an Image editor layer at `box`: `x` and `y` as far as the free space goes (0 to 1), `pastX` and
 * `pastY` the rest. With no free space (exactly as big as the image) `x` and `y` stay as they were in `old`.
 */
export function spotAt(old: Pick<Clip, "x" | "y">, box: PixelBox, W: number, H: number): Spot {
  const along = (offset: number, free: number, total: number, was: number): [number, number | undefined] => {
    const at = clamp(Math.abs(free) < 1e-9 ? was : offset / free, 0, 1);
    const past = (offset - at * free) / total;
    return [at, Math.abs(past) < 1e-9 ? undefined : past];
  };
  const [x, pastX] = along(box.left, W - box.width, W, old.x);
  const [y, pastY] = along(box.top, H - box.height, H, old.y);
  return { x, y, pastX, pastY };
}

/** The clip fields that move a layer by (`dx`, `dy`) px; `size`: its own width and height there, before any turn. */
export const movedBy = (clip: Spot, size: { width: number; height: number }, dx: number, dy: number, W: number, H: number): Spot =>
  spotAt(clip, { left: (W - size.width) * clip.x + (clip.pastX ?? 0) * W + dx, top: (H - size.height) * clip.y + (clip.pastY ?? 0) * H + dy, width: size.width, height: size.height }, W, H);

/**
 * The clip fields that put an Image editor layer at `box` (a photo up to `MAX_STILL_PICTURE`). Pictures keep their
 * current shape (the height follows the width); shapes take both sides.
 */
export function placeAt(clip: Placed, picture: number, W: number, H: number, box: PixelBox): Partial<Clip> {
  if (clip.shape) {
    const size = clamp(box.width / W, 0.02, 2);
    const aspect = clamp(box.height / (size * W), 0.05, 5);
    const [width, height] = [size * W, size * W * aspect];
    return { size, aspect, ...spotAt(clip, { ...box, width, height }, W, H) };
  }
  const aspect = clip.aspect ? 1 / clip.aspect : shownAspect(clip, picture);
  const fit = W * fitWidth(clip, aspect, W, H);
  const size = clamp(box.width / fit, 0.01, MAX_STILL_PICTURE);
  const [width, height] = [size * fit, (size * fit) / aspect];
  return { size, ...spotAt(clip, { ...box, width, height }, W, H) };
}

/**
 * Canvas size (Image > Canvas size): what keeps a layer at its pixel box `box` on the `W` × `H` picture when the picture
 * becomes `W2` × `H2`, the old one's corner sitting at `offset` (px) in it, as photo editors add or cut room round the
 * layers. A text's letters keep their pixel height (`size` is a share of the
 * picture's height) and its box its pixel width; `picture` = a photo's own width / height.
 */
export function canvasPatch(clip: Placed & Pick<Clip, "wrap">, text: boolean, box: PixelBox, picture: number, W: number, H: number, W2: number, H2: number, offset: readonly [number, number]): Partial<Clip> {
  const moved = { ...box, left: box.left + offset[0], top: box.top + offset[1] };
  if (!text) return placeAt(clip, picture, W2, H2, moved);
  return { size: (clip.size * H) / H2, ...(clip.wrap && { wrap: (clip.wrap * W) / W2 }), ...spotAt(clip, moved, W2, H2) };
}

/**
 * A new `crop` with the size and place that keep what's left of the picture where it was (Image editor, as photo
 * editors crop). The crop is in the window's terms (mirror already in it), turned with the layer by `rotate` and
 * `angle` about the box centre. A stretched picture (`aspect`) only takes the crop.
 */
export function cropInPlace(clip: Placed & Pick<Clip, "angle">, picture: number, W: number, H: number, crop: Crop): Partial<Clip> {
  if (clip.aspect || clip.shape) return { crop };
  const box = layerBox(clip, picture, W, H);
  const sideways = clip.rotate === 90 || clip.rotate === 270;
  const [iw, ih] = sideways ? [box.height, box.width] : [box.width, box.height];
  const old = clip.crop;
  // Window pixels per share of the picture, and how far the kept part's middle moves in the window.
  const [kx, ky] = [iw / (1 - old.left - old.right), ih / (1 - old.top - old.bottom)];
  const [dx, dy] = [((crop.left - crop.right - old.left + old.right) / 2) * kx, ((crop.top - crop.bottom - old.top + old.bottom) / 2) * ky];
  const turn = (((clip.rotate ?? 0) + (clip.angle ?? 0)) * Math.PI) / 180;
  const [cx, cy] = [box.left + box.width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn), box.top + box.height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn)];
  const [w, h] = [(1 - crop.left - crop.right) * kx, (1 - crop.top - crop.bottom) * ky];
  const [bw, bh] = sideways ? [h, w] : [w, h];
  return { crop, ...placeAt({ ...clip, crop }, picture, W, H, { left: cx - bw / 2, top: cy - bh / 2, width: bw, height: bh }) };
}

/**
 * Where the `W` × `H` picture goes when its photo is cropped from box `was` to `now`: onto what was kept, so no empty bars
 * are left. Null for a layer that didn't cover the picture (only that layer is cropped).
 */
export function croppedPicture(was: PixelBox, now: PixelBox, W: number, H: number): PixelBox | null {
  const covers = was.left < 1 && was.top < 1 && was.left + was.width > W - 1 && was.top + was.height > H - 1;
  if (!covers) return null;
  // 16 px: the smallest picture there is (`setImage`).
  return { left: Math.round(now.left), top: Math.round(now.top), width: Math.max(16, Math.round(now.width)), height: Math.max(16, Math.round(now.height)) };
}

/**
 * A layer turned by `angle` degrees about its middle, one of its sides or corners dragged along its own sides from `was`
 * to `to`: where that box goes so the sides left alone stay put on screen (its middle, which it turns about, moved).
 */
export function turnedBox(was: PixelBox, to: PixelBox, angle: number): PixelBox {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const [mx, my] = [to.left + to.width / 2 - was.left - was.width / 2, to.top + to.height / 2 - was.top - was.height / 2];
  return { ...to, left: to.left + mx * cos - my * sin - mx, top: to.top + mx * sin + my * cos - my };
}

const MIN_PICTURE = 0.1;
const MIN_ASPECT = 0.05;
const MAX_ASPECT = 5;

/**
 * New `size`, `aspect`, `x` and `y` for a photo or video clip after dragging one side (`n`/`s`/`e`/`w`) by `delta`
 * px (along the clip's own sides when it's turned by `angle`) on a `W` × `H` stage, keeping the opposite side put
 * (`freeEdges` allows placing past the stage edges).
 */
export function stretchSide(
  clip: Pick<Clip, "size" | "x" | "y" | "fill">,
  box: PixelBox,
  side: "n" | "s" | "e" | "w",
  delta: number,
  W: number,
  H: number,
  freeEdges = false,
  angle = 0,
): Spot & { size: number; aspect: number } {
  const inFrame = (total: number, used: number, offset: number) => (total - used <= 0 ? 0.5 : clamp(offset / (total - used), 0, 1));
  const currentAspect = box.height / Math.max(1, box.width);
  const minAspect = Math.min(MIN_ASPECT, currentAspect);
  const maxAspect = Math.max(MAX_ASPECT, currentAspect);

  let width = box.width;
  let height = box.height;
  if (side === "e" || side === "w") {
    const room = freeEdges ? Infinity : angle ? W : side === "w" ? box.left + box.width : W - box.left;
    const maxW = Math.min(height / minAspect, !clip.fill || height > H ? room : Infinity);
    const minW = Math.min(maxW, Math.max(height / maxAspect, clip.fill || height / H < MIN_PICTURE ? MIN_PICTURE * W : 0));
    width = clamp(box.width + (side === "w" ? -delta : delta), minW, maxW);
  } else {
    const room = freeEdges ? Infinity : angle ? H : side === "n" ? box.top + box.height : H - box.top;
    const maxH = Math.min(width * maxAspect, !clip.fill || width > W ? room : Infinity);
    const minH = Math.min(maxH, Math.max(width * minAspect, clip.fill || width / W < MIN_PICTURE ? MIN_PICTURE * H : 0));
    height = clamp(box.height + (side === "n" ? -delta : delta), minH, maxH);
  }

  const aspect = clamp(height / Math.max(1, width), minAspect, maxAspect);
  const fit = W * fitWidth(clip, 1 / aspect, W, H);
  const size = clamp(width / fit, MIN_PICTURE, freeEdges ? MAX_STILL_PICTURE : 1);
  const actualW = fit * size;
  const actualH = actualW * aspect;
  const { left, top } = turnedBox(
    box,
    { left: side === "w" ? box.left + box.width - actualW : box.left, top: side === "n" ? box.top + box.height - actualH : box.top, width: actualW, height: actualH },
    angle,
  );
  const spot = freeEdges ? spotAt(clip, { left, top, width: actualW, height: actualH }, W, H) : { x: inFrame(W, actualW, left), y: inFrame(H, actualH, top) };
  return { size, aspect, ...spot };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The Move bar's Align (several layers to their joint box) and Distribute (`spread-*`: even gaps, the outer two kept). */
export type Arrange = "left" | "centre" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y";

/** How far each layer moves for `how` (none for fewer than 2 layers, or 3 to distribute). */
export function arrangeMoves(boxes: (PixelBox & { id: string })[], how: Arrange): Map<string, { dx: number; dy: number }> {
  const moves = new Map<string, { dx: number; dy: number }>();
  const spread = how === "spread-x" || how === "spread-y";
  if (boxes.length < (spread ? 3 : 2)) return moves;
  const joint = {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.left + b.width)),
    bottom: Math.max(...boxes.map((b) => b.top + b.height)),
  };
  if (spread) {
    const [start, size, end] = how === "spread-x" ? (["left", "width", "right"] as const) : (["top", "height", "bottom"] as const);
    // In order of their middles; the gap shared out is what the joint box has left over (less than 0 when they overlap).
    const sorted = [...boxes].sort((a, b) => a[start] + a[size] / 2 - (b[start] + b[size] / 2));
    const gap = (joint[end] - joint[start] - sorted.reduce((sum, b) => sum + b[size], 0)) / (sorted.length - 1);
    let at = joint[start];
    for (const b of sorted) {
      moves.set(b.id, how === "spread-x" ? { dx: at - b.left, dy: 0 } : { dx: 0, dy: at - b.top });
      at += b[size] + gap;
    }
    return moves;
  }
  for (const b of boxes) {
    const dx = how === "left" ? joint.left - b.left : how === "right" ? joint.right - (b.left + b.width) : how === "centre" ? (joint.left + joint.right - b.width) / 2 - b.left : 0;
    const dy = how === "top" ? joint.top - b.top : how === "bottom" ? joint.bottom - (b.top + b.height) : how === "middle" ? (joint.top + joint.bottom - b.height) / 2 - b.top : 0;
    moves.set(b.id, { dx, dy });
  }
  return moves;
}

export type Turn = "turn" | "mirror" | "flipv";
/**
 * A layer turned a quarter clockwise, or flipped as it looks on screen. It's drawn mirrored, then cropped, then turned:
 * `mirror` alone showed another part of a cropped picture, and flipped one on its side the other way round.
 */
export function turned(clip: Pick<Clip, "rotate" | "mirror" | "crop" | "shape">, how: Turn): Partial<Pick<Clip, "rotate" | "mirror" | "crop">> {
  const now = clip.rotate ?? 0;
  const to = (((how === "turn" ? now + 90 : how === "mirror" ? -now : 180 - now) % 360) + 360) % 360;
  // A shape turns to any angle, -180 to 180 on its slider; a picture by quarters.
  const rotate = clip.shape && to > 180 ? to - 360 : to;
  if (how === "turn") return { rotate };
  const { left, right } = clip.crop;
  return { rotate, mirror: !clip.mirror, crop: { ...clip.crop, left: right, right: left } };
}
