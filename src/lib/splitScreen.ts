import { applyEdit } from "../project/actions";
import { placeAt, type PixelBox } from "../project/layerBox";
import { NO_CROP, clipEnd, showsPicture, type Clip, type MediaItem, type Project, type SplitCell } from "../project/model";
import { LAYOUTS, cellBoxes, cellCrop } from "./collage";

/**
 * Split screen (left panel): videos playing side by side, each cropped to fill its box of a layout. A clip in one keeps
 * its box (`Clip.cell`); its size, place and crop are worked out from it here, so the preview and the export draw it like
 * any other clip.
 */
export const SPLIT_LAYOUTS = LAYOUTS.filter((l) => l.count <= 6);

export const splitLayout = (id: string) => SPLIT_LAYOUTS.find((l) => l.id === id) ?? SPLIT_LAYOUTS[0];

/** The layout's boxes on a `W` × `H` frame, with `gap` (a share of its shorter side) between and round them. */
export function splitBoxes(layout: string, W: number, H: number, gap: number): PixelBox[] {
  const boxes = cellBoxes(splitLayout(layout), W, H, gap * Math.min(W, H));
  if (gap > 0) return boxes;
  // With no gap each box reaches a little over the next one: the export's sizes are whole, even pixels, and rounding
  // would leave a dark line between some of them.
  const over = 0.002 * W;
  return boxes.map((b) => {
    const [left, top] = [Math.max(0, b.left - over), Math.max(0, b.top - over)];
    return { left, top, width: Math.min(W, b.left + b.width + over) - left, height: Math.min(H, b.top + b.height + over) - top };
  });
}

/**
 * The preview's CSS `scale` for a box `width` × `height` px: half a pixel more each side (the stage cuts it off at the
 * frame). Chrome draws a picture's edge that falls between pixels half dark, a line the saved video doesn't have.
 */
export const overEdges = (width: number, height: number, scale = 1) => `${(scale * (width + 1)) / width} ${(scale * (height + 1)) / height}`;

/** What a clip's place in its box depends on besides the box: when it changes, `laySplit` runs again. */
export const fitsOf = (clip: Pick<Clip, "mediaId" | "rotate">, W: number, H: number) => `${Math.round((1000 * W) / H)} ${clip.mediaId} ${clip.rotate ?? 0}`;

/** The videos and pictures showing at `t`, the bottom track's first (one a track). */
export const showingAt = (p: Project, t: number): Clip[] =>
  [...p.tracks]
    .reverse()
    .filter((track) => !track.hidden)
    .flatMap((track) => p.clips.filter((c) => c.trackId === track.id && showsPicture(p, c) && c.start <= t + 0.001 && clipEnd(c) > t + 0.001).slice(-1));

/** The split screen at `t`: its clips showing then, by box. */
export function splitAt(p: Project, t: number): { cell: SplitCell; clips: Clip[] } | undefined {
  const showing = showingAt(p, t);
  const cell = showing.find((c) => c.cell)?.cell;
  return cell && { cell, clips: showing.filter((c) => c.cell?.id === cell.id) };
}

/**
 * `p` with split screen `id` laid out on a `W` × `H` frame: each clip cropped to fill its box
 * (where it was moved to in it kept). `shapes`: each file's own width / height by media id. One not known yet is left as
 * it is, or with `guess` placed as 16:9 for now (`fits` stays unset, so it's done again). Keyframes for the place, size
 * and angle go, or they would pull the clip out of its box.
 */
export function laySplit(p: Project, id: string, W: number, H: number, shapes: Record<string, number | undefined>, guess = false): Project {
  let next = p;
  for (const clip of p.clips) {
    if (clip.cell?.id !== id) continue;
    const cell = clip.cell;
    const known = shapes[clip.mediaId ?? ""];
    const picture = known ?? (guess ? 16 / 9 : undefined);
    const box = splitBoxes(cell.layout, W, H, cell.gap)[cell.box];
    if (!picture || !box) continue;
    // The crop is set on the upright picture, then turned.
    const sideways = clip.rotate === 90 || clip.rotate === 270;
    const crop = cellCrop(picture, sideways ? box.height / box.width : box.width / box.height, clip.crop, cell.zoom);
    const placed = { crop, fill: false, angle: undefined, aspect: box.height / box.width };
    const { x: _x, y: _y, size: _size, angle: _angle, ...others } = clip.keys ?? {};
    const keys = Object.keys(others).length ? others : undefined;
    const place = placeAt({ ...clip, ...placed }, picture, W, H, box);
    // Without the last digits: the export refuses a size a hair over 1, and draws a place a hair under it a pixel off.
    const [size, x, y] = [place.size!, place.x!, place.y!].map((v) => Math.round(v * 1e6) / 1e6);
    next = applyEdit(next, { type: "updateClip", clipId: clip.id, patch: { ...placed, size, x, y, keys, cell: { ...cell, fits: known ? fitsOf(clip, W, H) : undefined } } });
  }
  return next;
}

/** `p` with its clips' boxes changed by `to` (undefined: left as it is). */
export const rebox = (p: Project, to: (clip: Clip) => SplitCell | undefined): Project =>
  p.clips.reduce((next, clip) => {
    const cell = to(clip);
    return cell ? applyEdit(next, { type: "updateClip", clipId: clip.id, patch: { cell } }) : next;
  }, p);

/**
 * Layout `layout` at `t`: the split screen there changes to it (its videos moved up into the first boxes when it has
 * fewer), or a new one, called `id`, starts with the videos showing, the bottom one first. To be laid out next (`laySplit`).
 */
export function withLayout(p: Project, t: number, layout: string, id: string): Project {
  const { count } = splitLayout(layout);
  const split = splitAt(p, t);
  if (!split) {
    const clips = showingAt(p, t).slice(0, count);
    return rebox(p, (c) => (clips.includes(c) ? { id, layout, box: clips.indexOf(c), gap: 0 } : undefined));
  }
  const boxes = usedBoxes(p, split.cell.id);
  const fits = boxes.every((box) => box < count);
  return rebox(p, (c) => (c.cell?.id === split.cell.id ? { ...c.cell, layout, box: fits ? c.cell.box : boxes.indexOf(c.cell.box) } : undefined));
}

/** The boxes of split screen `id` that have a clip in them at some moment, in order. */
export const usedBoxes = (p: Project, id: string) => [...new Set(p.clips.flatMap((c) => (c.cell?.id === id ? [c.cell.box] : [])))].sort((a, b) => a - b);

/** `mediaId` as clip `clipId` in box `box` of the split screen at `t`, on its own track, for as long as the split screen is. */
export function addToBox(p: Project, t: number, box: number, mediaId: string, clipId: string): Project {
  const split = splitAt(p, t);
  if (!split) return p;
  const start = Math.min(...split.clips.map((c) => c.start));
  const length = Math.max(...split.clips.map(clipEnd)) - start;
  const next = applyEdit(p, { type: "addClip", clipId, mediaId, at: start, length, part: [0, length], above: true });
  return applyEdit(next, { type: "updateClip", clipId, patch: { cell: { id: split.cell.id, layout: split.cell.layout, gap: split.cell.gap, box } } });
}

/** Boxes `a` and `b` of split screen `id` change places (either may be empty). */
export const swapBoxes = (p: Project, id: string, a: number, b: number): Project =>
  rebox(p, (c) => (c.cell?.id !== id || (c.cell.box !== a && c.cell.box !== b) ? undefined : { ...c.cell, box: c.cell.box === a ? b : a }));

/** The clips `which` picks out of their split screen, filling the frame as a new clip does. */
export const takeOut = (p: Project, which: (clip: Clip) => boolean): Project =>
  p.clips
    .filter((c) => c.cell && which(c))
    .reduce((next, c) => applyEdit(next, { type: "updateClip", clipId: c.id, patch: { cell: undefined, crop: NO_CROP, aspect: undefined, size: 1, x: 0.5, y: 0.5 } }), p);

const shapes = new Map<string, number>();
const reading = new Set<string>();

/** Reads a video's or picture's own width / height from its file into `shapes`. */
async function readShape({ url, image, previewUrl, previewHls }: MediaItem["source"]) {
  let shape = 0;
  if (image) {
    const img = new Image();
    img.src = previewUrl;
    await img.decode().catch(() => {});
    shape = img.naturalWidth / img.naturalHeight;
  } else if (previewUrl && !previewHls) {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "metadata";
    await new Promise<void>((done) => {
      video.onloadedmetadata = video.onerror = () => done();
      video.src = previewUrl;
    });
    shape = video.videoWidth / video.videoHeight;
    video.removeAttribute("src");
    video.load();
  }
  if (shape > 0) shapes.set(url, shape);
}

/**
 * A video's or picture's own width / height, waiting for it at most `wait` ms: off the preview when clip `clipId` plays
 * there (the only way for a stream the page can't open by itself), or read from its file.
 */
export async function pictureShape(media: MediaItem, clipId: string, wait: number): Promise<number | undefined> {
  const { source } = media;
  if (!shapes.has(source.url) && !reading.has(source.url)) {
    reading.add(source.url);
    void readShape(source).finally(() => reading.delete(source.url));
  }
  for (const until = performance.now() + wait; ; await new Promise((next) => window.setTimeout(next, 50))) {
    const shown = source.image ? null : document.querySelector<HTMLVideoElement>(`.preview__stage [data-clip="${CSS.escape(clipId)}"] video`);
    if (shown?.videoWidth) shapes.set(source.url, shown.videoWidth / shown.videoHeight);
    const shape = shapes.get(source.url);
    if (shape || performance.now() > until) return shape;
  }
}
