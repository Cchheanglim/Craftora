import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { composeCanvas, photo } from "../lib/compose";
import { errorText } from "../lib/engine";
import { clipMaskBox, greyHex, maskAffine } from "../lib/mask";
import { erase, fillInside, lookRound } from "../lib/erase";
import { blendIn, healLater } from "../lib/heal";
import { colourDab, liquifyDab, pixelDab, smoothDab } from "../lib/portrait";
import { ROUND, apply, copies, mends, dabsAlong, ellipsePath, floodMask, hexOf, mirrorsOf, photoToImage, snapLine, tidyShape, invert, multiply, retouches, roomFor, withRoom, rgbOf, scaleOf, strokes, type Affine, type Mirror, type PaintColours, type PaintSettings, type PaintTool, type RetouchTool, type StrokeSaves, type StrokeTool, type SymmetrySettings, type Room } from "../lib/paint";
import { pressed } from "../lib/shortcuts";
import { grainOf, reachOf, shapeOf, spacingOf, stamp, tipCanvas, wetFilter, type Shape } from "../lib/brushes";
import { PATTERNS, TEXTURES, patternFill, texturePattern, type PatternId, type TextureId } from "../lib/brushTextures";
import { keepTo, selectionInLayer, type Selection } from "../lib/selection";
import { layerBox } from "../project/layerBox";
import type { Clip, Project } from "../project/model";

/** What the Image editor paints with and where (Preview's `painting`); App keeps the settings and saves the results. */
export interface Painting {
  tool: PaintTool;
  settings: PaintSettings;
  colours: PaintColours;
  /** The layer painted on: a photo layer on this PC. None: the first stroke makes a new layer for itself. */
  clipId: string | null;
  /** True when painting into `clipId`'s layer mask instead of its pixels. */
  mask?: boolean;
  /** Paint lands only inside it (none = everywhere). */
  selection?: Selection | null;
  /** Its strokes being saved: App's, as undo and the like wait for them, also once another tool is picked. */
  saves: StrokeSaves;
  /** Adds an empty layer the picture's size and picks it; its clip id. */
  onNewLayer: () => Promise<string>;
  /** Layer `clipId` now looks like `png` (by `tool`), its photo grown by `room` if painted past its edges: saves it and swaps
   *  the layer's photo (one undo step); the file's path. */
  onPainted: (clipId: string, png: Blob, tool: PaintTool, room?: Room) => Promise<string>;
  /** Live mask PNG data URL during a stroke (null when finished), so the layer's CSS mask updates under the brush. */
  onMaskLive?: (clipId: string, dataUrl: string | null) => void;
  /** Layer `clipId`'s mask finished: sets `Clip.mask` to the new PNG data URL (one undo step, no file on disk). */
  onMaskPainted?: (clipId: string, dataUrl: string) => void;
  /** The Remove brush's AI eraser is on this PC; if not, a press asks to get it. */
  canRemove: boolean;
  onGetEraser: () => void;
  /** Symmetry's middle dragged on the picture (Brush and Eraser). */
  onSymmetry?: (symmetry: SymmetrySettings) => void;
  /** Eyedropper: the picture's colour under the click (Alt: for the background colour). */
  onColour: (color: string, background: boolean) => void;
  onError: (message: string) => void;
}

/**
 * A layer's pixels while they're painted: shown in place of its photo (`clipId`), or over everything while its new
 * layer is being made (null). `settled` = saved; shown until the layer's new photo has loaded.
 */
export interface LivePaint {
  clipId: string | null;
  canvas: HTMLCanvasElement;
  settled: boolean;
  /** Where the canvas goes when it's bigger than the layer (room to paint past its edges). */
  place?: Partial<Clip>;
}

type Pt = [number, number];
/** A point on the picture (its pixels) and a pen's pressure there (1 for a mouse or a finger). */
type Ink = [number, number, number];
/** Where a pen last laid a dab (layer px), how far it went since, the pressure there: the pointer's, or a mirror's. */
interface Pen {
  last?: Pt;
  carry: number;
  pressure?: number;
  /** Mixer brush: what it has picked up (one tip's pixels) and how much of its own colour is left (1: full). */
  finger?: HTMLCanvasElement;
  paint?: number;
}

/** One stroke, fill or gradient on one layer, in the layer's own pixels. */
interface Session {
  clipId: string | null;
  /** True when painting into `clipId`'s layer mask instead of its pixels. */
  mask?: boolean;
  maskSeq?: number;
  done?: boolean;
  /** The new layer being made for it (no `clipId` yet; none: the stroke is the first on it). */
  made?: Promise<string>;
  /** Picture pixel → layer pixel. */
  toLayer: Affine;
  /** The layer has room round it to paint past its edges: how much, the layer as it was before, and where the canvas goes. */
  room?: Room;
  at?: Clip;
  place?: Partial<Clip>;
  base: HTMLCanvasElement;
  live: HTMLCanvasElement;
  /** With `room`: the layer's pixels `base` was made from. */
  was?: HTMLCanvasElement;
  // The brush: its dabs so far, its tip (one dab), its width (layer px), where it last was and the pen's pressure there.
  dabs?: HTMLCanvasElement;
  shape?: Shape;
  tip?: HTMLCanvasElement;
  width: number;
  last?: Pt;
  pressure?: number;
  carry: number;
  /** Brush and Eraser: they follow a pen's pressure; paper grain over the stroke and the canvas it's kept to; Highlighter's
   *  darkening (multiply). */
  pressured?: boolean;
  grain?: number;
  /** A texture inside the stroke (lib/brushTextures.ts). */
  texture?: { id: TextureId; depth: number; scale: number };
  /** A pattern brush: its pattern in the front and back colours (greys on a mask), and the canvas it's laid on. */
  pattern?: { id: PatternId; fg: string; bg: string; scale: number };
  patterned?: HTMLCanvasElement;
  wet?: number;
  grained?: HTMLCanvasElement;
  darken?: boolean;
  /** Symmetry: the stroke's mirror copies, each its own pen. */
  mirrors?: (Pen & Mirror)[];
  dirty?: [number, number, number, number];
  /** Everything the stroke covered (Spot healing fills just round it). */
  covered?: [number, number, number, number];
  /** Clone stamp and Healing brush: what they copy (the layer, or the whole picture in its pixels), how far away it is
   *  (layer px), and the copy kept to the stroke. */
  from?: HTMLCanvasElement;
  shift?: Pt;
  copy?: HTMLCanvasElement;
  /** The selection in the layer's pixels, and a canvas to keep the brush's dabs to it. */
  keep?: HTMLCanvasElement;
  kept?: HTMLCanvasElement;
  /** Blur, Sharpen and Smudge: the pixels each dab changes in turn (the layer's own = `live`, or with Sample all layers
   *  the whole picture in the layer's pixels), Smudge's carried pixels, and one dab's scratch canvases. */
  retouch?: RetouchTool;
  /** Liquify: where its last dab was (Push moves the pixels as far as the brush moved). */
  liquifyFrom?: [number, number];
  work?: HTMLCanvasElement;
  finger?: HTMLCanvasElement;
  fx?: HTMLCanvasElement;
  mark?: HTMLCanvasElement;
  /** Mixer brush (it changes `work` dab by dab, as Smudge): its colour, the share of carried paint each dab keeps
   *  (`keep`), of its own colour each dab leaves (`dry`), each dab's alpha, and the main pen's paint left. */
  mixer?: { colour: string; pickup: number; mix: number; keep: number; dry: number; alpha: number; pressured: boolean };
  paint?: number;
}

interface Op {
  tool: PaintTool;
  start: Pt;
  end: Pt;
  /** Clone stamp and Healing brush: where they copy from, as a distance from the pointer (picture px). */
  shift?: Pt;
  /** Brush points waiting for the layer's pixels. */
  waiting: Ink[];
  ended: boolean;
  /** Esc or Undo took it away. */
  dropped?: boolean;
  session?: Session;
  /** Airbrush: adds paint where the pointer holds still. */
  timer?: number;
  /** Shift held at the press: a straight line from `anchor`, drawn when the pointer lets go, its pressure the press's. */
  line?: { anchor: Pt; pressure: number };
  /** Hold to tidy shapes (Brush and Eraser): every point of the stroke (picture px), the wait for the pointer to hold
   *  still and where it last moved from; once tidied, what it became (a line's end follows the pointer while held). */
  path?: Ink[];
  hold?: number;
  holdAt?: Pt;
  tidied?: "line" | "ellipse";
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  // On the graphics card (strokes redraw often); the bucket reads its layer back once.
  return [canvas, canvas.getContext("2d")!] as const;
}

/** The box round what's painted on a canvas (its pixels); nothing for an empty one. */
function paintedBox(canvas: HTMLCanvasElement): [number, number, number, number] | undefined {
  const { width: w, height: h } = canvas;
  const pixels = canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  let [x0, y0, x1, y1] = [w, h, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (pixels[(y * w + x) * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y;
        y1 = y + 1;
      }
  return x1 ? [x0, y0, x1, y1] : undefined;
}

/** Smudge's dabs per tip width (closer than the brush's, so its smear is smooth). */
const SMUDGE_STEPS = 10;

/** Blur's softening per dab for a tip `width` px across (its blur radius, px). */
const blurOf = (width: number) => Math.max(0.6, width / 24);
/** The Smooth skin brush's blur: about a pore's size for the tip, smoothing what's like it (lib/portrait.ts `smoothDab`). */
const skinBlurOf = (width: number) => Math.max(1.5, width / 20);

function copyOf(source: HTMLCanvasElement) {
  const [canvas, ctx] = canvasOf(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/**
 * Frees a canvas's pixels once nothing shows it. One that was on screen keeps up to four full-size buffers (183 MB for a
 * 12 megapixel photo), and the browser takes its time to clear away canvases that are only dropped.
 */
function letGo(canvas?: HTMLCanvasElement) {
  if (!canvas) return;
  if (canvas.isConnected) setTimeout(letGo, 100, canvas);
  else canvas.width = canvas.height = 0;
}

/**
 * The canvas as a PNG. Not `toBlob`: it waits for the page to be idle, which right after a stroke took 7 s in the
 * test copy (an off-screen copy encodes at once).
 */
export function pngOf(canvas: HTMLCanvasElement) {
  const copy = new OffscreenCanvas(canvas.width, canvas.height);
  copy.getContext("2d")!.drawImage(canvas, 0, 0);
  return copy.convertToBlob({ type: "image/png" }).finally(() => (copy.width = copy.height = 0));
}

/** Sharpen's filter: a 3 × 3 sharpening of the colours by `amount` (alpha kept, edges repeated), put on the page once. */
function sharpenFilter(amount: number) {
  const id = `paint-sharpen-${Math.round(amount * 1000)}`;
  if (!document.getElementById(id)) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.assign(svg.style, { position: "absolute", width: "0", height: "0" });
    const a = amount;
    svg.innerHTML = `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feConvolveMatrix order="3" kernelMatrix="0 ${-a} 0 ${-a} ${1 + 4 * a} ${-a} 0 ${-a} 0" edgeMode="duplicate" preserveAlpha="true" /></filter>`;
    document.body.append(svg);
  }
  return `url(#${id})`;
}

const LIVE_MASK_MS = 70;

function loadMaskCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const [canvas, ctx] = canvasOf(img.naturalWidth || img.width, img.naturalHeight || img.height);
      ctx.drawImage(img, 0, 0);
      resolve(canvas);
    };
    img.onerror = () => reject(new Error("Couldn't read the layer mask."));
    img.src = dataUrl;
  });
}

async function dataUrlOf(canvas: HTMLCanvasElement): Promise<string> {
  if (typeof OffscreenCanvas === "undefined") return canvas.toDataURL("image/png");
  const blob = await pngOf(canvas);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't encode the layer mask."));
    reader.readAsDataURL(blob);
  });
}

// Craftora's own wording for a programming error, never its raw text.
const message = errorText;

/**
 * The painting tools over the Image editor's stage: Brush and Eraser strokes, Paint bucket and Gradient on the picked
 * layer's own pixels (any crop, turn, angle or mirror), and the Eyedropper. Each stroke ends as one undo step.
 */
export function PaintSurface({ painting, project, width: W, height: H, onLive }: { painting: Painting; project: Project; width: number; height: number; onLive: (live: LivePaint | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  const op = useRef<Op | null>(null);
  const [guide, setGuide] = useState<[Pt, Pt] | null>(null);
  // Read by the handlers between renders.
  const now = useRef({ painting, project });
  now.current = { painting, project };
  // Every stroke leaves a PNG in AppData/cutouts (undo needs the old ones); the app sweeps unused ones at start (jobs.rs).
  // Each layer's latest pixels while saved and after (`url` = its file once saved), so the next stroke builds on them.
  // `at`: the layer once that lands, when painting past its edges made it bigger.
  const latest = useRef(new Map<string, { canvas: HTMLCanvasElement; url: string | null; at?: Clip }>());
  // Each layer's latest mask canvas (`url` = its data URL once set), so consecutive strokes build on it without re-decoding.
  const latestMask = useRef(new Map<string, { canvas: HTMLCanvasElement; url: string | null }>());
  // The picked photo's pixels, read ahead so the first stroke starts at once.
  const read = useRef<{ url: string; pixels: Promise<HTMLCanvasElement> } | null>(null);
  const readMask = useRef<{ url: string; pixels: Promise<HTMLCanvasElement> } | null>(null);
  const maskSeq = useRef(0);
  const liveMaskTimer = useRef(0);
  const lastLivePush = useRef(0);
  const encodingLive = useRef(false);
  // The pixels shown now: an older stroke that lands meanwhile leaves them be.
  const shownNow = useRef<HTMLCanvasElement | null>(null);
  // The new layer the last stroke made, until it's the picked layer (strokes before that go onto it too).
  const fresh = useRef<{ made: Promise<string>; canvas: HTMLCanvasElement } | null>(null);
  useEffect(() => {
    fresh.current = null;
  }, [painting.clipId]);

  const target = painting.clipId ? project.clips.find((c) => c.id === painting.clipId) : undefined;
  const targetUrl = project.media.find((m) => m.id === target?.mediaId)?.source.url;
  const pixelsOf = (url: string) => {
    if (read.current?.url !== url) {
      const pixels = photo(url).then((img) => {
        const [canvas, ctx] = canvasOf(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(img, 0, 0);
        return canvas;
      });
      read.current = { url, pixels };
    }
    return read.current.pixels;
  };
  /** A layer's newest painted pixels, while they are what its photo `url` holds. */
  const paintedOn = (clipId: string, url: string) => {
    const known = latest.current.get(clipId);
    return known && (known.url === null || known.url === url) ? known : undefined;
  };
  useEffect(() => {
    // Not after each stroke: its pixels are here already, and its new file is a full-size picture to read.
    if (!painting.mask && targetUrl && painting.tool !== "eyedropper" && !paintedOn(target!.id, targetUrl)) pixelsOf(targetUrl).catch(() => read.current?.url === targetUrl && (read.current = null));
    // pixelsOf and paintedOn only read refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUrl, painting.tool, painting.mask]);

  const maskPixelsOf = (url: string) => {
    if (readMask.current?.url !== url) readMask.current = { url, pixels: loadMaskCanvas(url) };
    return readMask.current.pixels;
  };
  const targetMask = painting.mask ? target?.mask : undefined;
  useEffect(() => {
    if (targetMask && !op.current && painting.tool !== "eyedropper") maskPixelsOf(targetMask).catch(() => readMask.current?.url === targetMask && (readMask.current = null));
    // maskPixelsOf only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetMask, painting.tool]);

  const maskBoxFor = async (clip: Clip, proj: Project) => {
    let photoAspect = W / H;
    if (clip.mediaId) {
      const shown = document.querySelector<HTMLImageElement>(`[data-clip="${CSS.escape(clip.id)}"] img`);
      if (shown?.naturalWidth && shown.naturalHeight) {
        photoAspect = shown.naturalWidth / shown.naturalHeight;
      } else {
        const media = proj.media.find((m) => m.id === clip.mediaId);
        if (media?.source.image && media.source.local) {
          const img = await pixelsOf(media.source.url);
          photoAspect = img.width / img.height;
        } else if (media?.source.previewUrl) {
          const img = await loadMaskCanvas(media.source.previewUrl).catch(() => null);
          if (img) photoAspect = img.width / img.height;
        }
      }
    }
    return clipMaskBox(clip, W, H, photoAspect);
  };

  const pushLiveMask = (s: Session) => {
    if (!s.mask || s.done || !s.clipId) return;
    const emit = () => {
      liveMaskTimer.current = 0;
      if (s.done || !s.clipId || s.maskSeq !== maskSeq.current || encodingLive.current) return;
      encodingLive.current = true;
      lastLivePush.current = performance.now();
      void dataUrlOf(s.live)
        .then((url) => {
          if (!s.done && s.clipId && s.maskSeq === maskSeq.current) now.current.painting.onMaskLive?.(s.clipId, url);
        })
        .catch(() => {})
        .finally(() => {
          encodingLive.current = false;
        });
    };
    const elapsed = performance.now() - lastLivePush.current;
    if (elapsed >= LIVE_MASK_MS && !encodingLive.current) {
      window.clearTimeout(liveMaskTimer.current);
      emit();
    } else if (!liveMaskTimer.current) {
      liveMaskTimer.current = window.setTimeout(emit, Math.max(10, LIVE_MASK_MS - elapsed));
    }
  };

  const brushWidth = strokes(painting.tool) ? painting.settings[painting.tool].size : 0;
  const [healing, setHealing] = useState(false);
  // Clone stamp and Healing brush: the spot Alt-clicked (picture px), and once Aligned has started, the distance to it.
  const source = useRef<{ at: Pt; shift?: Pt } | null>(null);
  const sourceMark = useRef<HTMLSpanElement>(null);

  /** Where the pointer is on the picture, in its pixels. */
  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  /** `at` and the pressure: a pen's own, 1 for a mouse (a mouse reports 0.5 while pressed). */
  const inkOf = (e: { clientX: number; clientY: number; pointerType: string; pressure: number }): Ink => [...at(e), e.pointerType === "pen" ? e.pressure : 1];

  /** The layer (or its mask) to paint on, its pixels ready: the picked layer, or a new one. */
  const open = async (): Promise<Session> => {
    const { saves } = now.current.painting;
    // From what an undo still waiting leaves; and strokes from before another tool was picked aren't known here.
    if (saves.stepping() || (!latest.current.size && !latestMask.current.size && !fresh.current)) await saves.landed();
    const { painting: p, project: proj } = now.current;
    const samples = mends(p.tool) || copies(p.tool);
    if (p.mask && samples) throw new Error("This tool works on a layer's pixels: click its thumbnail in Layers first.");
    const reads = samples || retouches(p.tool);
    if (p.mask) {
      const clip = p.clipId ? proj.clips.find((c) => c.id === p.clipId) : undefined;
      if (!clip?.mask) throw new Error("No layer mask to paint on.");
      if (proj.tracks.find((t) => t.id === clip.trackId)?.locked) throw new Error("Unlock this layer to paint on its mask.");
      const known = latestMask.current.get(clip.id);
      const base = known && (known.url === null || known.url === clip.mask) ? known.canvas : await maskPixelsOf(clip.mask);
      const toLayer = maskAffine(await maskBoxFor(clip, proj), base);
      return { clipId: clip.id, mask: true, maskSeq: ++maskSeq.current, toLayer, base, live: copyOf(base), width: 0, carry: 0 };
    }
    const clip = p.clipId ? proj.clips.find((c) => c.id === p.clipId) : undefined;
    const media = proj.media.find((m) => m.id === clip?.mediaId);
    if ((!clip || !media) && reads && !p.settings[p.tool as "heal"].allLayers) throw new Error("Pick a photo layer, or turn on Sample all layers.");
    if (!clip || !media) {
      // A new layer, or the one the last stroke is still making (it isn't picked yet).
      const base = fresh.current?.canvas ?? canvasOf(W, H)[0];
      return { clipId: null, made: fresh.current?.made, toLayer: [1, 0, 0, 1, 0, 0], base, live: copyOf(base), width: 0, carry: 0 };
    }
    const known = paintedOn(clip.id, media.source.url);
    const base = known ? known.canvas : await pixelsOf(media.source.url);
    const at = (known?.url === null && known.at) || clip;
    const toLayer = invert(photoToImage(at, base, W, H, clip.effect === "mirror"));
    // Paint that lands past the layer's edges makes the layer bigger, as in other photo editors. Not for tools that only change
    // what's there, nor a layer whose crop, mask, effects, original photo or collage cell go by its own edges.
    const { left, top, right, bottom } = clip.crop;
    const lays = p.tool === "brush" || p.tool === "bucket" || p.tool === "gradient" || p.settings[p.tool as "heal"].allLayers;
    const edged = left || top || right || bottom || clip.straighten || clip.mask || clip.effect || clip.fx?.length || media.original || proj.collage?.cells.includes(clip.id);
    const room = lays && !edged ? roomFor(at, base, W, H) : null;
    if (!room) return { clipId: clip.id, at: at === clip ? undefined : at, toLayer, base, live: copyOf(base), width: 0, carry: 0 };
    const [roomy, ctx] = canvasOf(room.x1 - room.x0, room.y1 - room.y0);
    ctx.drawImage(base, -room.x0, -room.y0);
    return { clipId: clip.id, room, at, place: placeOf(at, room), toLayer: multiply([1, 0, 0, 1, -room.x0, -room.y0], toLayer), was: base, base: roomy, live: copyOf(roomy), width: 0, carry: 0 };
  };
  /** Where a canvas with `room` round layer `at` shows. Its shape is said outright: the photo shown there is still the old one. */
  const placeOf = (at: Clip, room: Room) => {
    const box = layerBox(at, room.width / room.height, W, H);
    return withRoom({ ...at, aspect: box.height / box.width }, room, W, H);
  };
  /** Keeps only as much of a session's room as was painted on: the layer's box grows with the paint, not to the whole picture. */
  const trim = (s: Session) => {
    const { room, at } = s;
    if (!room || !at) return;
    const ink = s.covered ?? paintedBox(s.live) ?? [Infinity, Infinity, -Infinity, -Infinity];
    const cut: Room = {
      ...room,
      x0: Math.min(0, Math.max(room.x0, Math.floor(ink[0]) + room.x0)),
      y0: Math.min(0, Math.max(room.y0, Math.floor(ink[1]) + room.y0)),
      x1: Math.max(room.width, Math.min(room.x1, Math.ceil(ink[2]) + room.x0)),
      y1: Math.max(room.height, Math.min(room.y1, Math.ceil(ink[3]) + room.y0)),
    };
    const [canvas, ctx] = canvasOf(cut.x1 - cut.x0, cut.y1 - cut.y0);
    ctx.drawImage(s.live, room.x0 - cut.x0, room.y0 - cut.y0);
    letGo(s.live);
    s.live = canvas;
    const grew = canvas.width > room.width || canvas.height > room.height;
    s.room = grew ? cut : undefined;
    s.place = grew ? placeOf(at, cut) : undefined;
    if (grew) s.at = { ...at, ...withRoom(at, cut, W, H) };
  };

  /** The shown pixels changed: what's drawn from them (Preview's DrawnPicture, LutPicture) follows. */
  const drawn = (s: Session) => void s.live.dispatchEvent(new Event("drawn"));
  const show = (s: Session) => {
    shownNow.current = s.live;
    onLive({ clipId: s.clipId, canvas: s.live, settled: false, place: s.place });
    drawn(s);
  };
  /** Keeps a layer's newest pixels for the next stroke. Only the last few layers' are kept; the others are read from their files again. */
  const keep = <T extends { canvas: HTMLCanvasElement }>(known: Map<string, T>, clipId: string, entry: T) => {
    letGo(known.get(clipId)?.canvas);
    known.delete(clipId);
    known.set(clipId, entry);
    for (const [old, { canvas }] of known) {
      if (known.size <= 4) break;
      known.delete(old);
      letGo(canvas);
    }
  };
  /** A saved stroke's canvases but `live`, which the next one builds on: what it was drawn over isn't needed any more. */
  const spend = (s: Session) => {
    for (const canvas of [s.was, s.base, s.dabs, s.keep, s.kept, s.grained, s.patterned, s.copy, s.from]) letGo(canvas);
    if (s.work !== s.live) letGo(s.work);
  };

  /** The session's result becomes the layer's photo or mask (after the saves before it). */
  const save = (s: Session) => {
    const { saves } = now.current.painting;
    // Its pixels are kept at once, not when its turn to be saved comes: the next stroke builds on them.
    if (s.mask && s.clipId) {
      const clipId = s.clipId;
      const seq = s.maskSeq;
      const urlPromise = dataUrlOf(s.live);
      urlPromise.catch(() => {});
      const entry = { canvas: s.live, url: null as string | null };
      keep(latestMask.current, clipId, entry);
      readMask.current = null;
      spend(s);
      void saves.add(async () => {
        try {
          const url = await urlPromise;
          entry.url = url;
          now.current.painting.onMaskPainted?.(clipId, url);
          if (seq === maskSeq.current) now.current.painting.onMaskLive?.(clipId, null);
        } catch (err) {
          if (latestMask.current.get(clipId) === entry) latestMask.current.delete(clipId);
          if (seq === maskSeq.current) now.current.painting.onMaskLive?.(clipId, null);
          now.current.painting.onError(`Couldn't paint mask: ${message(err)}`);
        }
      });
      return;
    }
    if (s.clipId === null) {
      // The layer is made once something is painted on it.
      if (!s.made && !fresh.current) {
        const made = now.current.painting.onNewLayer();
        // Its failure is reported below.
        made.catch(() => {});
        fresh.current = { made, canvas: s.live };
      }
      if (fresh.current) fresh.current.canvas = s.live;
      s.made ??= fresh.current!.made;
    }
    trim(s);
    shownNow.current = s.live;
    // Made into a file now, while the saves before it finish.
    const png = pngOf(s.live);
    png.catch(() => {});
    const entry = { canvas: s.live, url: null as string | null, at: s.at };
    if (s.clipId) keep(latest.current, s.clipId, entry);
    else void s.made!.then((clipId) => keep(latest.current, clipId, entry)).catch(() => {});
    // The photo read ahead may be the canvas it was drawn over.
    read.current = null;
    spend(s);
    const { tool } = now.current.painting;
    void saves.add(async () => {
      let clipId: string | undefined;
      try {
        clipId = s.clipId ?? (await s.made!);
        entry.url = await now.current.painting.onPainted(clipId, await png, tool, s.room);
        if (shownNow.current === s.live) onLive({ clipId, canvas: s.live, settled: true, place: s.place });
      } catch (err) {
        if (clipId && latest.current.get(clipId) === entry) latest.current.delete(clipId);
        if (shownNow.current === s.live) onLive(null);
        now.current.painting.onError(`Couldn't paint: ${message(err)}`);
      }
    });
  };

  // One dab of any stroke tool (lib/brushes.ts `stamp`: a Brush or Eraser tip's own shape, scatter and spray).
  const dab = (s: Session, [x, y]: Pt, pressure = 1, mirror?: Mirror) => {
    stamp(s.dabs!.getContext("2d")!, s.shape!, x, y, pressure, mirror?.flip, mirror?.turn);
    const h = reachOf(s.shape!);
    const grow = (d?: [number, number, number, number]): [number, number, number, number] =>
      d ? [Math.min(d[0], x - h), Math.min(d[1], y - h), Math.max(d[2], x + h), Math.max(d[3], y + h)] : [x - h, y - h, x + h, y + h];
    s.dirty = grow(s.dirty);
    s.covered = grow(s.covered);
    if (s.mixer) mixDab(s, (mirror as (Pen & Mirror) | undefined) ?? s, x, y, pressure);
    else if (s.work) touch(s, x, y);
  };

  /** The session's tip at x0, y0 (layer px), kept to the selection. */
  const keptTip = (s: Session, x0: number, y0: number) => {
    const tip = s.tip!;
    if (!s.keep) return tip;
    const n = tip.width;
    const mask = (s.mark ??= canvasOf(n, n)[0]);
    const m = mask.getContext("2d")!;
    m.globalCompositeOperation = "copy";
    m.drawImage(tip, 0, 0);
    m.globalCompositeOperation = "destination-in";
    m.drawImage(s.keep, x0, y0, n, n, 0, 0, n, n);
    m.globalCompositeOperation = "source-over";
    return mask;
  };

  /**
   * Mixer brush at one dab (layer px): what's under the tip goes into the pen's carried paint (it keeps `keep` of what
   * it had, more with a higher Wet), and the dab lays the brush's colour mixed with it, by Mix and by how much of its own
   * colour is left (that runs out by Load); dry (Wet 0) it lays only its own colour, fading as it runs out. It picks up
   * from the picture as it was before the stroke: each dab covers 90% of the last, so it took up mostly its own colour.
   */
  const mixDab = (s: Session, pen: Pen, x: number, y: number, pressure: number) => {
    const m = s.mixer!;
    const work = s.work!;
    const under = s.from ?? s.base;
    const n = s.tip!.width;
    const [x0, y0] = [Math.round(x - n / 2), Math.round(y - n / 2)];
    // What it picks up is mixed paint, not the picture's fine detail (crisp, it read as a see-through film over it).
    const soft = `blur(${(n / 10).toFixed(1)}px)`;
    if (!pen.finger) {
      pen.finger = canvasOf(n, n)[0];
      const f = pen.finger.getContext("2d")!;
      f.filter = soft;
      f.drawImage(under, x0, y0, n, n, 0, 0, n, n);
      f.filter = "none";
      pen.paint = 1;
    } else if (m.pickup > 0) {
      // As Smudge: premultiplied, so see-through pixels mix in too.
      const f = pen.finger.getContext("2d")!;
      f.globalAlpha = 1 - m.keep;
      f.globalCompositeOperation = "destination-out";
      f.fillRect(0, 0, n, n);
      f.globalCompositeOperation = "lighter";
      f.filter = soft;
      f.drawImage(under, x0, y0, n, n, 0, 0, n, n);
      f.filter = "none";
      f.globalAlpha = 1;
      f.globalCompositeOperation = "source-over";
    }
    const paint = pen.paint ?? 1;
    const picked = m.pickup > 0 ? m.mix + (1 - m.mix) * (1 - paint) : 0;
    const fx = (s.fx ??= canvasOf(n, n)[0]).getContext("2d")!;
    fx.globalCompositeOperation = "copy";
    if (picked > 0) {
      fx.drawImage(pen.finger, 0, 0);
      fx.globalCompositeOperation = "source-over";
    }
    fx.globalAlpha = 1 - picked;
    fx.fillStyle = s.pattern ? patternFill(fx, s.pattern.id, s.pattern.fg, s.pattern.bg, s.pattern.scale, x0, y0) : m.colour;
    fx.fillRect(0, 0, n, n);
    fx.globalAlpha = 1;
    fx.globalCompositeOperation = "destination-in";
    fx.drawImage(keptTip(s, x0, y0), 0, 0);
    // The paper grain and texture, fixed to the layer (each dab is its own square here).
    if (s.grain) {
      const grain = grainOf(fx, s.grain);
      grain.setTransform(new DOMMatrix([1, 0, 0, 1, -x0, -y0]));
      fx.fillStyle = grain;
      fx.fillRect(0, 0, n, n);
      grain.setTransform(new DOMMatrix());
    }
    if (s.texture) {
      fx.fillStyle = texturePattern(fx, s.texture.id, s.texture.depth, s.texture.scale, x0, y0);
      fx.fillRect(0, 0, n, n);
    }
    fx.globalCompositeOperation = "source-over";
    const w = work.getContext("2d")!;
    w.globalAlpha = m.alpha * (m.pressured ? Math.max(0.05, pressure) : 1) * (m.pickup > 0 ? 1 : paint);
    w.drawImage(fx.canvas, x0, y0);
    w.globalAlpha = 1;
    pen.paint = paint * m.dry;
  };

  /** Blur, Sharpen or Smudge at one dab (layer px): changes `s.work` under the tip, from what it shows now. */
  const touch = (s: Session, x: number, y: number) => {
    const { tip, work, retouch } = s as Required<Session>;
    const { settings, colours } = now.current.painting;
    const { strength, mode, finger } = settings[retouch];
    const n = tip.width;
    // Whole pixels: a dab drawn between them would soften what it copies a little every time.
    const [x0, y0] = [Math.round(x - n / 2), Math.round(y - n / 2)];
    const mask = keptTip(s, x0, y0);
    let alpha = strength;
    // What the dab lays down, `pad` px round the tip so a blur or sharpen sees the real pixels at its edge.
    let pad = 0;
    if (retouch === "smudge") {
      if (!s.finger) {
        // The first dab only picks up what's under it (Finger painting: the foreground colour).
        const f = canvasOf(n, n)[1];
        s.finger = f.canvas;
        if (finger) {
          f.fillStyle = s.mask ? greyHex(colours.fg) : colours.fg;
          f.fillRect(0, 0, n, n);
        } else f.drawImage(work, x0, y0, n, n, 0, 0, n, n);
        return;
      }
      // The finger keeps strength³ of what it carries over each tip width, taking up the rest from where it goes (as
      // premultiplied pixels, so see-through ones mix in too), and lays it down in the tip's shape.
      const f = s.finger.getContext("2d")!;
      f.globalAlpha = 1 - strength ** (3 / SMUDGE_STEPS);
      f.globalCompositeOperation = "destination-out";
      f.fillRect(0, 0, n, n);
      f.globalCompositeOperation = "lighter";
      f.drawImage(work, x0, y0, n, n, 0, 0, n, n);
      f.globalAlpha = 1;
      f.globalCompositeOperation = "source-over";
      alpha = 1;
    } else pad = retouch === "blur" ? Math.ceil(3 * blurOf(n)) : retouch === "skin" ? Math.ceil(3 * skinBlurOf(n)) : retouch === "liquify" ? Math.ceil(n / 4) : 2;
    const size = n + 2 * pad;
    const fx = (s.fx ??= canvasOf(size, size)[0]).getContext("2d")!;
    fx.globalCompositeOperation = "copy";
    if (s.finger) fx.drawImage(s.finger, 0, 0);
    else if (retouch === "skin" || retouch === "whiten" || retouch === "brighten" || retouch === "tint" || retouch === "liquify") {
      fx.drawImage(work, x0 - pad, y0 - pad, size, size, 0, 0, size, size);
      if (retouch === "liquify") {
        // Push: as far as the brush moved since its last dab; Grow and Shrink a little more each dab.
        const warp = settings.liquify.warp ?? "push";
        const [px, py] = s.liquifyFrom ?? [x, y];
        s.liquifyFrom = [x, y];
        liquifyDab(fx.canvas, n / 2, warp === "push" ? { dx: (x - px) * strength * 1.6, dy: (y - py) * strength * 1.6 } : { grow: (warp === "grow" ? 1 : -1) * 0.06 * strength });
        // The warp fades out at the tip's edge by itself: laid on whole.
        alpha = 1;
      } else if (retouch === "skin") smoothDab(fx.canvas, skinBlurOf(n));
      else if (retouch === "tint") colourDab(fx.canvas, s.mask ? greyHex(colours.fg) : colours.fg);
      else pixelDab(fx.canvas, retouch);
    } else {
      fx.filter = retouch === "blur" ? `blur(${blurOf(n)}px)` : sharpenFilter(0.35);
      fx.drawImage(work, x0 - pad, y0 - pad, size, size, 0, 0, size, size);
      fx.filter = "none";
    }
    fx.globalCompositeOperation = "destination-in";
    fx.drawImage(mask, pad, pad);
    fx.globalCompositeOperation = "source-over";
    const w = work.getContext("2d")!;
    w.globalAlpha = alpha;
    w.globalCompositeOperation = mode;
    w.drawImage(fx.canvas, x0 - pad, y0 - pad);
    w.globalAlpha = 1;
    w.globalCompositeOperation = "source-over";
  };
  const stroke = (s: Session, points: Ink[]) => {
    for (const [px, py, pen] of points) {
      const pressure = s.pressured ? pen : 1;
      walk(s, s, apply(s.toLayer, [px, py]), pressure);
      for (const m of s.mirrors ?? []) walk(s, m, apply(s.toLayer, apply(m.at, [px, py])), pressure, m);
    }
  };
  /** One pen (the pointer, or a symmetry copy of it) on to `q`: a dab every gap since where it last was. */
  const walk = (s: Session, pen: Pen, q: Pt, pressure: number, mirror?: Mirror) => {
    if (!pen.last) dab(s, q, pressure, mirror);
    else {
      // The pressure eases from the last point's to this one's along the way; lighter dabs are smaller, so closer.
      const [from, last, length] = [pen.pressure ?? pressure, pen.last, Math.hypot(q[0] - pen.last[0], q[1] - pen.last[1]) || 1];
      const scale = s.shape!.settings.pressureSize ? 0.15 + 0.85 * Math.min(from, pressure) : 1;
      const { dabs, carry } = dabsAlong(last, q, s.retouch === "smudge" || s.mixer ? Math.max(1, s.width / SMUDGE_STEPS) : spacingOf(s.shape!, scale), pen.carry);
      for (const d of dabs) dab(s, d, from + (pressure - from) * Math.min(1, Math.hypot(d[0] - last[0], d[1] - last[1]) / length), mirror);
      pen.carry = carry;
    }
    pen.last = q;
    pen.pressure = pressure;
  };
  /** Draws the stroke so far into the shown pixels, only where it changed. */
  const redraw = (s: Session, tool: StrokeTool) => {
    if (!s.dirty) return;
    // Blur, Sharpen and Smudge on the layer's own pixels changed them dab by dab already (touch).
    if (s.work === s.live) {
      s.dirty = undefined;
      if (s.mask) pushLiveMask(s);
      return drawn(s);
    }
    // Spot healing shows where it will heal as dark see-through paint, as photo editors do; the Healing brush copies fully.
    const opacity = mends(tool) ? 0.45 : tool === "healbrush" || retouches(tool) || s.mixer ? 1 : now.current.painting.settings[tool].opacity;
    const [x0, y0] = [Math.max(0, Math.floor(s.dirty[0])), Math.max(0, Math.floor(s.dirty[1]))];
    const [x1, y1] = [Math.min(s.live.width, Math.ceil(s.dirty[2])), Math.min(s.live.height, Math.ceil(s.dirty[3]))];
    s.dirty = undefined;
    if (x1 <= x0 || y1 <= y0) return;
    const [w, h] = [x1 - x0, y1 - y0];
    const ctx = s.live.getContext("2d")!;
    ctx.clearRect(x0, y0, w, h);
    ctx.drawImage(s.base, x0, y0, w, h, x0, y0, w, h);
    let dabs = s.dabs!;
    if (s.keep) {
      dabs = s.kept ??= canvasOf(s.base.width, s.base.height)[0];
      const k = dabs.getContext("2d")!;
      k.clearRect(x0, y0, w, h);
      k.drawImage(s.dabs!, x0, y0, w, h, x0, y0, w, h);
      k.globalCompositeOperation = "destination-in";
      k.drawImage(s.keep, x0, y0, w, h, x0, y0, w, h);
      k.globalCompositeOperation = "source-over";
    }
    if (s.grain || s.wet || s.texture) {
      const g = (s.grained ??= canvasOf(s.base.width, s.base.height)[0]).getContext("2d")!;
      g.clearRect(x0, y0, w, h);
      // Wet edges: the stroke's middle let down, its soft border kept (lib/brushes.ts `wetFilter`).
      if (s.wet) g.filter = wetFilter(s.wet);
      g.drawImage(dabs, x0, y0, w, h, x0, y0, w, h);
      g.filter = "none";
      if (s.grain) {
        // The paper's dips stay bare (fixed to the layer, so every stroke meets the same paper).
        g.globalCompositeOperation = "destination-in";
        g.fillStyle = grainOf(g, s.grain);
        g.fillRect(x0, y0, w, h);
        g.globalCompositeOperation = "source-over";
      }
      if (s.texture) {
        g.globalCompositeOperation = "destination-in";
        g.fillStyle = texturePattern(g, s.texture.id, s.texture.depth, s.texture.scale);
        g.fillRect(x0, y0, w, h);
        g.globalCompositeOperation = "source-over";
      }
      dabs = g.canvas;
    }
    if (s.pattern) {
      // The pattern where the stroke is, as much as the stroke there.
      const p = (s.patterned ??= canvasOf(s.base.width, s.base.height)[0]).getContext("2d")!;
      p.clearRect(x0, y0, w, h);
      p.fillStyle = patternFill(p, s.pattern.id, s.pattern.fg, s.pattern.bg, s.pattern.scale);
      p.fillRect(x0, y0, w, h);
      p.globalCompositeOperation = "destination-in";
      p.drawImage(dabs, x0, y0, w, h, x0, y0, w, h);
      p.globalCompositeOperation = "source-over";
      dabs = p.canvas;
    }
    if (copies(tool) || s.work) {
      // What's `shift` away (Blur, Sharpen and Smudge with Sample all layers: the changed picture), kept to the stroke.
      const [dx, dy] = s.shift ?? [0, 0];
      const copy = (s.copy ??= canvasOf(s.base.width, s.base.height)[0]);
      const c = copy.getContext("2d")!;
      c.clearRect(x0, y0, w, h);
      c.drawImage(s.work ?? s.from ?? s.base, x0 + dx, y0 + dy, w, h, x0, y0, w, h);
      c.globalCompositeOperation = "destination-in";
      c.drawImage(dabs, x0, y0, w, h, x0, y0, w, h);
      c.globalCompositeOperation = "source-over";
      dabs = copy;
    }
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = !s.mask && tool === "eraser" ? "destination-out" : s.darken ? "multiply" : "source-over";
    ctx.drawImage(dabs, x0, y0, w, h, x0, y0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (s.mask) pushLiveMask(s);
    drawn(s);
  };
  const frame = useRef(0);
  const later = (s: Session, tool: StrokeTool) => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      redraw(s, tool);
    });
  };

  /** Paint bucket at `p` (picture px) on the session's layer. */
  const fill = (s: Session, p: Pt) => {
    const { colours, settings } = now.current.painting;
    const [x, y] = apply(s.toLayer, p);
    const [w, h] = [s.base.width, s.base.height];
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const mask = floodMask(s.base.getContext("2d")!.getImageData(0, 0, w, h).data, w, h, x, y, settings.bucket.tolerance, settings.bucket.contiguous);
    const [paint, pctx] = canvasOf(w, h);
    const pixels = pctx.createImageData(w, h);
    const [r, g, b] = rgbOf(s.mask ? greyHex(colours.fg) : colours.fg);
    // ImageData's bytes as one number per pixel (little-endian: alpha highest).
    const colour = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    const out = new Uint32Array(pixels.data.buffer);
    for (let i = 0; i < mask.length; i++) if (mask[i]) out[i] = colour;
    pctx.putImageData(pixels, 0, 0);
    const ctx = s.live.getContext("2d")!;
    ctx.globalAlpha = settings.bucket.opacity;
    ctx.drawImage(keepTo(paint, s.keep), 0, 0);
    ctx.globalAlpha = 1;
    letGo(paint);
    return true;
  };

  /** Gradient from `a` to `b` (picture px) over the session's whole layer. */
  const gradient = (s: Session, a: Pt, b: Pt) => {
    const { colours, settings } = now.current.painting;
    const [p, q] = [apply(s.toLayer, a), apply(s.toLayer, b)];
    const [paint, ctx] = canvasOf(s.live.width, s.live.height);
    const g = settings.gradient.kind === "radial" ? ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], Math.hypot(q[0] - p[0], q[1] - p[1])) : ctx.createLinearGradient(p[0], p[1], q[0], q[1]);
    const fg = s.mask ? greyHex(colours.fg) : colours.fg;
    const bg = s.mask ? greyHex(colours.bg) : colours.bg;
    const [r, gr, bl] = rgbOf(fg);
    g.addColorStop(0, fg);
    g.addColorStop(1, settings.gradient.to === "clear" ? `rgba(${r},${gr},${bl},0)` : bg);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s.live.width, s.live.height);
    const live = s.live.getContext("2d")!;
    live.globalAlpha = settings.gradient.opacity;
    live.drawImage(keepTo(paint, s.keep), 0, 0);
    live.globalAlpha = 1;
    letGo(paint);
  };

  /** The layer's pixels arrived: catch up with the pointer, and finish if it already let go. */
  const ready = (o: Op, s: Session) => {
    // Dropped with Esc while the layer was being read.
    if (o.dropped) return;
    o.session = s;
    const { selection } = now.current.painting;
    if (selection) s.keep = selectionInLayer(selection, W, H, s.toLayer, s.base.width, s.base.height);
    if (strokes(o.tool)) {
      const { size, hardness, flow } = now.current.painting.settings[o.tool];
      s.width = Math.max(1, size * scaleOf(s.toLayer));
      const colour = s.mask
        ? greyHex(o.tool === "eraser" ? now.current.painting.colours.bg : now.current.painting.colours.fg)
        : o.tool === "brush"
          ? now.current.painting.colours.fg
          : "#000000";
      // The Brush and Eraser's tip is the brush picked (lib/brushes.ts); the other tools paint with a plain round one.
      const tip = o.tool === "brush" || o.tool === "eraser" ? now.current.painting.settings[o.tool].tip : ROUND;
      // Each dab adds `flow`; the stroke as a whole stops at its opacity (redraw).
      s.shape = shapeOf(s.width, hardness, flow, colour, tip, Math.floor(Math.random() * 2 ** 32));
      s.tip = s.shape.tip;
      s.pressured = o.tool === "brush" || o.tool === "eraser";
      s.grain = tip.grain;
      const texture = TEXTURES.find((t) => t.id === tip.texture);
      if (texture) s.texture = { id: texture.id, depth: tip.textureDepth, scale: tip.textureScale };
      const pattern = o.tool === "brush" ? PATTERNS.find((p) => p.id === tip.pattern) : undefined;
      if (pattern) {
        const { fg, bg } = now.current.painting.colours;
        s.pattern = { id: pattern.id, fg: s.mask ? greyHex(fg) : fg, bg: s.mask ? greyHex(bg) : bg, scale: tip.patternScale };
      }
      s.wet = tip.wet;
      s.darken = tip.darken && !s.mask && o.tool === "brush";
      if (s.work && o.tool === "brush") {
        // Mixer: each dab per tenth of the tip, so Flow is what one tip width lays, and Load is how many widths its own
        // colour lasts (about 1 at 10%, 16 at 50%, 60 at 100%). Its tip is laid turned and flattened already.
        s.mixer = {
          colour,
          pickup: tip.pickup,
          mix: tip.mix,
          keep: Math.min(0.97, tip.pickup) ** (1.5 / SMUDGE_STEPS),
          dry: Math.exp(-1 / (SMUDGE_STEPS * (0.5 + 60 * tip.load ** 2))),
          // Flow 100% would make each dab replace the last one, its edge showing as a step: one width lays 99% at most.
          alpha: 1 - (1 - Math.min(0.99, flow)) ** (1 / SMUDGE_STEPS),
          pressured: tip.pressureOpacity,
        };
        if (!tip.crisp) {
          // A spray's tip is one dot: the Mixer uses the whole round tip.
          const whole = tip.dot > 0 ? tipCanvas(s.width, hardness, colour, { ...tip, dot: 0 }) : s.shape.tip;
          const n = whole.width;
          const [turned, t] = canvasOf(n, n);
          const a = (tip.angle * Math.PI) / 180;
          t.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a) * tip.roundness, Math.cos(a) * tip.roundness, n / 2, n / 2);
          t.drawImage(whole, -n / 2, -n / 2);
          s.tip = turned;
        }
      }
      if (o.tool === "brush" || o.tool === "eraser") s.mirrors = mirrorsOf(now.current.painting.settings.symmetry, W, H).map((m) => ({ ...m, carry: 0 }));
      s.dabs = canvasOf(s.base.width, s.base.height)[0];
      if (!s.mask) show(s);
      stroke(s, o.waiting.splice(0));
      redraw(s, o.tool);
    }
    if (o.ended) finish(o);
  };

  const finish = (o: Op) => {
    const s = o.session;
    window.clearInterval(o.timer);
    window.clearTimeout(o.hold);
    if (op.current === o) op.current = null;
    setGuide(null);
    if (!s) return;
    if (strokes(o.tool)) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      window.clearTimeout(liveMaskTimer.current);
      liveMaskTimer.current = 0;
      s.done = true;
      redraw(s, o.tool);
      if (mends(o.tool)) return void healStroke(s, o.tool);
      if (o.tool === "healbrush") return healBrushStroke(s);
      return save(s);
    }
    if (o.tool === "bucket") {
      if (!fill(s, o.start)) return s.mask ? undefined : onLive(null);
    } else {
      // A click without a drag draws no gradient.
      const r = ref.current!.getBoundingClientRect();
      if (Math.hypot(o.end[0] - o.start[0], o.end[1] - o.start[1]) * (r.width / W) < 3) return;
      gradient(s, o.start, o.end);
    }
    s.done = true;
    if (!s.mask) show(s);
    save(s);
  };

  /** The whole picture as it shows, in the session's layer's pixels (Sample all layers). */
  const shownIn = async (s: Session) => {
    await now.current.painting.saves.landed();
    const [shown, sctx] = canvasOf(s.base.width, s.base.height);
    sctx.setTransform(...s.toLayer);
    sctx.drawImage(await composeCanvas(now.current.project, { width: W, height: H }), 0, 0);
    return shown;
  };

  /**
   * Healing brush: the stroke's copy with its light and colour matched to the layer just round the stroke (lib/heal.ts
   * `blendIn`), laid over by the tip's soft edge; then saved like a stroke.
   */
  const healBrushStroke = (s: Session) => {
    const area = s.covered;
    if (!area || !s.shift) return save(s);
    const [w, h] = [s.base.width, s.base.height];
    // The stroke and a little round it (where the light and colour are matched from).
    const [x0, y0] = [Math.max(0, Math.floor(area[0]) - 3), Math.max(0, Math.floor(area[1]) - 3)];
    const [rw, rh] = [Math.min(w, Math.ceil(area[2]) + 3) - x0, Math.min(h, Math.ceil(area[3]) + 3) - y0];
    if (rw <= 0 || rh <= 0) return save(s);
    const mctx = canvasOf(rw, rh)[1];
    mctx.drawImage(s.from ?? s.base, x0 + s.shift[0], y0 + s.shift[1], rw, rh, 0, 0, rw, rh);
    const covered = keepTo(copyOf(s.dabs!), s.keep).getContext("2d")!.getImageData(x0, y0, rw, rh).data;
    // Matched to what shows round the stroke (Sample all layers: the picture, as the picked layer may be empty there).
    const healed = blendIn((s.from ?? s.base).getContext("2d")!.getImageData(x0, y0, rw, rh).data, mctx.getImageData(0, 0, rw, rh).data, covered, rw, rh);
    const patch = new ImageData(rw, rh);
    for (let i = 0; i < rw * rh; i++) {
      for (let c = 0; c < 3; c++) patch.data[i * 4 + c] = healed[i * 4 + c];
      patch.data[i * 4 + 3] = (healed[i * 4 + 3] * covered[i * 4 + 3]) / 255;
    }
    const [over, octx] = canvasOf(rw, rh);
    octx.putImageData(patch, 0, 0);
    const ctx = s.live.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(s.base, 0, 0);
    ctx.drawImage(over, x0, y0);
    show(s);
    save(s);
  };

  /**
   * Spot healing and the Remove brush: what the stroke covered (kept to the selection) made from the pixels round it (by
   * lib/heal.ts in a worker, or lib/erase.ts, which also takes what the stroke went round): the layer's own, or with Sample
   * all layers what every visible layer shows there. Laid over the layer by the tip's soft edge, then saved like a stroke.
   */
  const healStroke = async (s: Session, tool: "heal" | "remove") => {
    const area = s.covered;
    if (!area) return onLive(null);
    const [w, h] = [s.base.width, s.base.height];
    const [bx0, by0, bx1, by1] = [Math.max(0, Math.floor(area[0])), Math.max(0, Math.floor(area[1])), Math.min(w, Math.ceil(area[2])), Math.min(h, Math.ceil(area[3]))];
    if (bx1 <= bx0 || by1 <= by0) return onLive(null);
    // As much again of the layer round it to take from.
    const margin = Math.max(16, bx1 - bx0, by1 - by0);
    const near = { x: Math.max(0, bx0 - margin), y: Math.max(0, by0 - margin) };
    const look = tool === "remove" ? lookRound([bx0, by0, bx1, by1], w, h) : { ...near, width: Math.min(w, bx1 + margin) - near.x, height: Math.min(h, by1 + margin) - near.y };
    const { x: x0, y: y0, width: rw, height: rh } = look;
    const dabs = copyOf(s.dabs!);
    if (tool === "remove") {
      const dctx = dabs.getContext("2d")!;
      const drawn = dctx.getImageData(x0, y0, rw, rh);
      fillInside(drawn.data, rw, rh);
      dctx.putImageData(drawn, x0, y0);
    }
    const covered = keepTo(dabs, s.keep).getContext("2d")!.getImageData(x0, y0, rw, rh).data;
    letGo(dabs);
    const hole = new Uint8Array(rw * rh);
    for (let i = 0; i < hole.length; i++) hole[i] = covered[i * 4 + 3] > 8 ? 1 : 0;
    if (!hole.some((v) => v)) return onLive(null);
    now.current.painting.onError("");
    setHealing(true);
    try {
      const all = now.current.painting.settings[tool].allLayers;
      const picture = (all ? await shownIn(s) : s.base).getContext("2d")!.getImageData(x0, y0, rw, rh);
      if (!hole.some((v, i) => v && picture.data[i * 4 + 3])) throw new Error(all ? "there's nothing here." : "this layer has nothing here. Pick the photo's layer, or turn on Sample all layers.");
      // The strokes before this one are saved first, so a photo that changes from here on was changed by something else.
      await now.current.painting.saves.landed();
      const photo = () => s.clipId && now.current.project.clips.find((c) => c.id === s.clipId)?.mediaId;
      const before = photo();
      const healed = tool === "remove" ? await erase(picture, hole) : await healLater({ rgba: picture.data, w: rw, h: rh, hole });
      if (photo() !== before) throw new Error("the layer changed meanwhile. Try again.");
      // Faded out by the tip's soft edge, laid over the layer.
      const patch = new ImageData(rw, rh);
      for (let i = 0; i < rw * rh; i++) {
        for (let c = 0; c < 3; c++) patch.data[i * 4 + c] = healed[i * 4 + c];
        patch.data[i * 4 + 3] = (healed[i * 4 + 3] * covered[i * 4 + 3]) / 255;
      }
      const [over, octx] = canvasOf(rw, rh);
      octx.putImageData(patch, 0, 0);
      const ctx = s.live.getContext("2d")!;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(s.base, 0, 0);
      // The eraser's answer is solid: a cut-out layer keeps its see-through parts.
      if (tool === "remove" && !all) ctx.globalCompositeOperation = "source-atop";
      ctx.drawImage(over, x0, y0);
      ctx.globalCompositeOperation = "source-over";
      show(s);
      save(s);
    } catch (err) {
      onLive(null);
      now.current.painting.onError(`Couldn't ${tool === "remove" ? "remove that" : "heal"}: ${message(err)}`);
    } finally {
      setHealing(false);
    }
  };

  const pick = async (p: Pt, background: boolean) => {
    // With the strokes just painted.
    await now.current.painting.saves.landed();
    const { project: proj, painting: paint } = now.current;
    if (paint.mask && paint.clipId) {
      const clip = proj.clips.find((c) => c.id === paint.clipId);
      if (!clip?.mask) return;
      try {
        const known = latestMask.current.get(clip.id);
        const canvas = known && (known.url === null || known.url === clip.mask) ? known.canvas : await maskPixelsOf(clip.mask);
        const [mx, my] = apply(maskAffine(await maskBoxFor(clip, proj), canvas), p).map(Math.floor);
        const [r, g, b] =
          mx >= 0 && my >= 0 && mx < canvas.width && my < canvas.height ? canvas.getContext("2d")!.getImageData(mx, my, 1, 1).data : [0, 0, 0];
        paint.onColour(greyHex(hexOf(r, g, b)), background);
      } catch (err) {
        paint.onError(`Couldn't read the colour: ${message(err)}`);
      }
      return;
    }
    try {
      // At its full size: a smaller copy mixes neighbouring colours.
      const canvas = await composeCanvas(proj, { width: W, height: H });
      const [x, y] = [Math.min(W - 1, Math.max(0, Math.floor(p[0]))), Math.min(H - 1, Math.max(0, Math.floor(p[1])))];
      const [r, g, b] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
      canvas.width = 0;
      paint.onColour(hexOf(r, g, b), background);
    } catch (err) {
      paint.onError(`Couldn't read the colour: ${message(err)}`);
    }
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    // A stroke let go before its layer was read (a big photo, a slow PC) is drawn once it is, the ones after it in turn. Not after
    // a healing one: that takes a while itself.
    if (e.button !== 0 || (op.current && (!op.current.ended || mends(op.current.tool)))) return;
    e.preventDefault();
    const p = at(e);
    const tool = now.current.painting.tool;
    // Alt+click with the Brush picks its colour, as in photo editors.
    if (tool === "eyedropper" || (tool === "brush" && e.altKey)) return void pick(p, tool === "eyedropper" && e.altKey);
    // Nothing to paint with until the AI eraser is on this PC: that's asked first.
    if (tool === "remove" && !now.current.painting.canRemove) return now.current.painting.onGetEraser();
    let shift: Pt | undefined;
    if (copies(tool)) {
      if (e.altKey) {
        source.current = { at: p };
        placeMark(p);
        return;
      }
      if (!source.current) return now.current.painting.onError("Alt-click the spot to copy from first.");
      const aligned = now.current.painting.settings[tool].aligned;
      shift = aligned && source.current.shift ? source.current.shift : [source.current.at[0] - p[0], source.current.at[1] - p[1]];
      if (aligned) source.current.shift = shift;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    // Shift: a straight line from the press to where it lets go, pulled onto round angles by the magnet (`snapLine`).
    // Never joined to the last stroke (owner: Photoshop's Shift+click join kept drawing lines from it).
    const ink = inkOf(e);
    const line = e.shiftKey && strokes(tool) ? { anchor: p, pressure: ink[2] } : undefined;
    const o: Op = { tool, start: p, end: p, waiting: line ? [] : [ink], ended: false, shift, line };
    const { settings } = now.current.painting;
    // Not the Airbrush: holding still is how it builds up.
    // shortcut: not the Mixer either: it changes the layer dab by dab, so a stroke can't be drawn again as a shape; would
    // need the covered part put back from `base` (and `work` from the shown picture) before restroke.
    if (!line && (tool === "brush" || tool === "eraser") && settings.tidy && !settings[tool].tip.buildUp && !(tool === "brush" && settings.brush.tip.mixer)) {
      o.path = [ink];
      waitForHold(o, p);
    }
    op.current = o;
    if ((tool === "brush" || tool === "eraser") && now.current.painting.settings[tool].tip.buildUp) {
      // Airbrush: paint keeps coming where the pointer holds still, a little every 40 ms, up to the stroke's opacity.
      o.timer = window.setInterval(() => {
        const s = o.session;
        if (o.ended || op.current !== o) return window.clearInterval(o.timer);
        if (!s?.last) return;
        dab(s, s.last, s.pressure);
        for (const m of s.mirrors ?? []) if (m.last) dab(s, m.last, m.pressure, m);
        later(s, tool);
      }, 40);
    }
    const { saves } = now.current.painting;
    const opening = (saves.opening?.catch(() => {}).then(open) ?? open()).then(
      async (s) => {
        if (copies(o.tool)) {
          if (now.current.painting.settings[o.tool].allLayers) s.from = await shownIn(s);
          // The distance in the layer's own pixels (it may be turned or scaled).
          const [a, b] = [apply(s.toLayer, o.start), apply(s.toLayer, [o.start[0] + o.shift![0], o.start[1] + o.shift![1]])];
          s.shift = [b[0] - a[0], b[1] - a[1]];
        }
        if (retouches(o.tool)) {
          s.retouch = o.tool;
          // A layer mask always changes itself.
          s.work = !s.mask && now.current.painting.settings[o.tool].allLayers ? await shownIn(s) : s.live;
        }
        const brush = now.current.painting.settings.brush.tip;
        if (o.tool === "brush" && brush.mixer) {
          // Sample all layers: picks up from the picture as shown, painted on a copy of it.
          if (!s.mask && brush.mixAll) s.from = await shownIn(s);
          s.work = s.from ? copyOf(s.from) : s.live;
        }
        ready(o, s);
      },
      (err) => {
        if (op.current === o) op.current = null;
        now.current.painting.onError(`Couldn't paint on this layer: ${message(err)}`);
      },
    );
    saves.opening = opening;
    void opening.catch(() => {}).then(() => saves.opening === opening && (saves.opening = undefined));
  };

  /** The copy tools' crosshair: where they copy from (picture px). */
  const placeMark = (p: Pt) => {
    if (!sourceMark.current) return;
    const [x, y] = toScreen(p);
    Object.assign(sourceMark.current.style, { left: `${x}px`, top: `${y}px`, display: "block" });
  };
  /** A picture point on screen (CSS px from the window's corner): where the pointer's marks go (see `move`). */
  const toScreen = ([x, y]: Pt): Pt => {
    const r = ref.current!.getBoundingClientRect();
    return [r.left + (x / W) * r.width, r.top + (y / H) * r.height];
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = at(e);
    // The pointer's marks are drawn on the screen, not on the zoomed picture (zoomed in, their lines grew thick and blocky):
    // the brush's circle at its size on screen, and, as Photoshop and Krita do, a small cross only while that circle is
    // too small to find (Canva and Picsart show the circle alone). The symmetry handle on the picture undoes the zoom.
    if (cursor.current) {
      const ring = (brushWidth / W) * e.currentTarget.getBoundingClientRect().width;
      cursor.current.classList.toggle("is-tiny", ring < 16);
      Object.assign(cursor.current.style, { left: `${e.clientX}px`, top: `${e.clientY}px`, width: `${ring}px`, display: "block" });
    }
    const o = op.current;
    // While copying, the crosshair follows the pointer at the copy's distance.
    if (o?.shift && !o.ended) placeMark([p[0] + o.shift[0], p[1] + o.shift[1]]);
    if (!o || o.ended) return;
    o.end = p;
    if (o.line) return setGuide(lineOf(o));
    if (o.tidied) {
      // A tidied line keeps its start and follows the pointer, magnet and all, until it lets go.
      if (o.tidied === "line" && o.session && o.path) restroke(o, o.session, [o.path[0], [...snapLine([o.path[0][0], o.path[0][1]], p).to, o.path[0][2]] as Ink]);
      return;
    }
    if (o.tool === "gradient") return setGuide([o.start, p]);
    if (!strokes(o.tool)) return;
    // Every point the pointer passed, not just one per frame, so quick strokes stay smooth.
    const points = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]).map(inkOf);
    if (o.path) {
      o.path.push(...points);
      // Moving on (more than a few screen pixels) starts the wait again.
      const scale = ref.current!.getBoundingClientRect().width / W;
      if (Math.hypot(p[0] - o.holdAt![0], p[1] - o.holdAt![1]) * scale > 4) waitForHold(o, p);
    }
    if (!o.session) return void o.waiting.push(...points);
    stroke(o.session, points);
    later(o.session, o.tool);
  };

  /** Hold to tidy: if the pointer stays put for 0.6 s from `p` (still pressed), the stroke tidies itself. */
  const waitForHold = (o: Op, p: Pt) => {
    window.clearTimeout(o.hold);
    o.holdAt = p;
    o.hold = window.setTimeout(() => {
      if (o.ended || op.current !== o || !o.session || !o.path) return;
      const shape = tidyShape(o.path.map(([x, y]) => [x, y] as const));
      if (!shape) return;
      const pressure = o.path.reduce((sum, i) => sum + i[2], 0) / o.path.length;
      const points: Ink[] = (shape.kind === "line" ? [shape.from, shape.to] : ellipsePath(shape)).map(([x, y]) => [x, y, pressure]);
      o.tidied = shape.kind;
      if (shape.kind === "line") o.path = [points[0]];
      restroke(o, o.session, points);
    }, 600);
  };

  /** The stroke so far taken away and drawn again along `points` (its mirrors too): a tidied shape, or its new end. */
  const restroke = (o: Op, s: Session, points: Ink[]) => {
    // What the old stroke covered is drawn again from the layer as it was.
    if (s.covered) s.dirty = [...s.covered];
    s.dabs!.getContext("2d")!.clearRect(0, 0, s.dabs!.width, s.dabs!.height);
    for (const pen of [s, ...(s.mirrors ?? [])]) Object.assign(pen, { last: undefined, carry: 0, pressure: undefined });
    stroke(s, points);
    o.end = [points[points.length - 1][0], points[points.length - 1][1]];
    later(s, o.tool as StrokeTool);
  };

  /** A Shift line's two ends: from the press, to the pointer pulled by the magnet (a click without a drag: a dot). */
  const lineOf = (o: Op): [Pt, Pt] => {
    const { anchor } = o.line!;
    const scale = ref.current!.getBoundingClientRect().width / W;
    const dragged = Math.hypot(o.end[0] - anchor[0], o.end[1] - anchor[1]) * scale > 4;
    return [anchor, dragged ? snapLine(anchor, o.end).to : anchor];
  };

  const up = () => {
    const o = op.current;
    if (!o || o.ended) return;
    if (o.line) {
      const [a, b] = lineOf(o);
      const pressure = o.line.pressure;
      const points: Ink[] = [
        [a[0], a[1], pressure],
        [b[0], b[1], pressure],
      ];
      o.end = b;
      setGuide(null);
      if (o.session) stroke(o.session, points);
      else o.waiting.push(...points);
    }
    o.ended = true;
    if (o.session) finish(o);
  };

  /** Esc or Undo: the stroke or gradient being drawn is dropped, the layer as it was before it. */
  const drop = (o: Op) => {
    window.clearInterval(o.timer);
    window.clearTimeout(o.hold);
    o.dropped = true;
    op.current = null;
    setGuide(null);
    const s = o.session;
    if (!s || !strokes(o.tool)) return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    window.clearTimeout(liveMaskTimer.current);
    liveMaskTimer.current = 0;
    s.done = true;
    if (s.mask) return now.current.painting.onMaskLive?.(s.clipId!, null);
    const ctx = s.live.getContext("2d")!;
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(s.base, 0, 0);
    // Still shown from here while the strokes before it are being saved.
    show(s);
    void now.current.painting.saves.landed().then(() => shownNow.current === s.live && onLive({ clipId: s.clipId, canvas: s.live, settled: true, place: s.place }));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const o = op.current;
      // Undo and Redo too: letting go would bring back what they took away, on the layer as it was when it was pressed.
      const redo = pressed(e, "redo");
      if ((e.key !== "Escape" && !pressed(e, "undo") && !redo) || !o || o.ended) return;
      e.preventDefault();
      e.stopPropagation();
      if (!redo) drop(o);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
    // drop only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      window.clearTimeout(liveMaskTimer.current);
    },
    [],
  );

  const brushy = strokes(painting.tool);
  // Symmetry's mirror lines and middle (Brush and Eraser), in picture px.
  const symmetry = (painting.tool === "brush" || painting.tool === "eraser") && painting.settings.symmetry.kind !== "off" ? painting.settings.symmetry : null;
  const mirrorLines = symmetry ? linesOf(symmetry, W, H) : [];
  /** Drags the middle; a double-click puts it back in the picture's middle. */
  const moveMiddle = (e: ReactPointerEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const to = (ev: PointerEvent) => {
      const [x, y] = at(ev);
      const sym = now.current.painting.settings.symmetry;
      now.current.painting.onSymmetry?.({ ...sym, x: Math.min(1, Math.max(0, x / W)), y: Math.min(1, Math.max(0, y / H)) });
    };
    const end = () => {
      handle.removeEventListener("pointermove", to);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", to);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  const tipNow = painting.tool === "brush" || painting.tool === "eraser" ? painting.settings[painting.tool].tip : null;
  const shaped = tipNow && !tipNow.dot && (tipNow.roundness < 1 || tipNow.angle % 360 !== 0) ? tipNow : null;
  return (
    <div
      ref={ref}
      className={`preview__paint is-${painting.tool}${healing ? " is-busy" : ""}`}
      role="application"
      aria-label={painting.tool === "eyedropper" ? "Click to pick a colour" : "Paint on the picture"}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => {
        if (cursor.current) cursor.current.style.display = "none";
        if (!op.current) setGuide(null);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {brushy &&
        createPortal(
          <span
            ref={cursor}
            className="preview__brush"
            // A flat or turned tip shows as it paints (a spray as the area it covers); its place and size: `move`.
            style={{ aspectRatio: shaped ? 1 / Math.max(0.1, shaped.roundness) : 1, rotate: shaped ? `${shaped.angle}deg` : undefined }}
            aria-hidden="true"
          />,
          document.body,
        )}
      {healing && <span className="preview__healing">{painting.tool === "remove" ? "Removing it…" : "Healing…"}</span>}
      {copies(painting.tool) && createPortal(<span ref={sourceMark} className="preview__source" aria-hidden="true" />, document.body)}
      {symmetry && (
        <>
          <svg className="preview__guide preview__symmetry" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {mirrorLines.map(([x1, y1, x2, y2], i) => (
              <Fragment key={i}>
                <line className="is-under" x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />
              </Fragment>
            ))}
          </svg>
          <span
            className="preview__symmetry-mid"
            style={{ left: `${symmetry.x * 100}%`, top: `${symmetry.y * 100}%` }}
            title="Drag to move the mirror's middle; double-click to centre it"
            onPointerDown={moveMiddle}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              painting.onSymmetry?.({ ...symmetry, x: 0.5, y: 0.5 });
            }}
          />
        </>
      )}
      {guide && (
        <>
          <svg className="preview__guide" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            {/* Dark under light, so it shows on a white picture and a black one alike. */}
            <line className="is-under" x1={guide[0][0]} y1={guide[0][1]} x2={guide[1][0]} y2={guide[1][1]} vectorEffect="non-scaling-stroke" />
            <line x1={guide[0][0]} y1={guide[0][1]} x2={guide[1][0]} y2={guide[1][1]} vectorEffect="non-scaling-stroke" />
          </svg>
          {/* The line's angle by its end, as a protractor reads it (on the screen, so zoom doesn't blow it up). */}
          {ref.current &&
            createPortal(
              <span className="preview__angle mono" style={{ left: `${toScreen(guide[1])[0]}px`, top: `${toScreen(guide[1])[1]}px` }} aria-hidden="true">
                {snapLine(guide[0], guide[1], 1, 0).angle}°
              </span>,
              document.body,
            )}
        </>
      )}
    </div>
  );
}

/** Symmetry's mirror lines through its middle (picture px): the mirror axes, or Round's spokes (the first pointing up). */
function linesOf(symmetry: SymmetrySettings, W: number, H: number): [number, number, number, number][] {
  const [cx, cy] = [symmetry.x * W, symmetry.y * H];
  const across: [number, number, number, number] = [cx, 0, cx, H];
  const down: [number, number, number, number] = [0, cy, W, cy];
  if (symmetry.kind === "leftRight") return [across];
  if (symmetry.kind === "topBottom") return [down];
  if (symmetry.kind === "four") return [across, down];
  const n = Math.min(16, Math.max(2, Math.round(symmetry.count)));
  const far = 2 * Math.hypot(W, H);
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n - Math.PI / 2;
    return [cx, cy, cx + far * Math.cos(a), cy + far * Math.sin(a)];
  });
}

/** Shows a canvas made elsewhere (a layer being painted) as one element with `className` and `style`. */
export function LiveCanvas({ canvas, className, style }: { canvas: HTMLCanvasElement; className: string; style?: CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    Object.assign(canvas.style, { display: "block", width: "100%", height: "100%" });
    ref.current?.replaceChildren(canvas);
  }, [canvas]);
  return <span ref={ref} className={className} style={style} aria-hidden="true" />;
}
