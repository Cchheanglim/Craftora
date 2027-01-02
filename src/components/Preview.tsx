import { angleField, isKeyed, keyedClip, largestSize } from "../project/keyframes";
import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type SyntheticEvent } from "react";
import { SCATTERED, panCrop } from "../lib/collage";
import { createPortal } from "react-dom";
import type { Frame } from "../types";
import { caretAmong, clipBase, keepsShape, isAdjustment, isBlock, isShape, isText, showsPicture, clipEnd, clipLength, duckGain, duckKeys, fadeAt, soundFadeAt, speedAt, mediaTimeAt, peakBetween, peaksFor, peaksSpan, textLines, trackOrder, trackSilent, transitionMix, CAPTIONS, litColour, textFontFace, type Behind, type Clip, type Crop, type Project, type MediaItem } from "../project/model";
import type { Box } from "../project/follow";
import { FollowPicker, type FollowHow } from "./FollowPicker";
import { MAX_STILL_PICTURE, arrangeMoves, movedBy, spotAt, stretchSide, turnedBox, type Arrange, type PixelBox } from "../project/layerBox";
import { straightenZoom } from "../project/crop";
import { fxFilter, fxRuns, isDrawn } from "../project/layerFx";
import { filteredPicture, partsOf, photo } from "../lib/compose";
import { useLightCopies } from "../lib/lightCopy";
import { lightPicture } from "../lib/lightOverlay";
import { newShapeClip, shapeBox, shapeSvg, wholeShape } from "../project/shapes";
import { motionAt, textMotion } from "../project/textMotion";
import { clipMotion } from "../project/clipMotion";
import type { FxItem } from "../project/effects";
import { fxDrag, mediaDrag } from "./TimelineEditor";
import { SHOWN_CAPTIONS, TEXT_SIZE, withShownCaptions, type ClipPatch } from "../project/actions";
import type { ProjectApi } from "../project/useProject";
import { useTime, type Playback } from "../project/usePlayback";
import { formatTimecode } from "../lib/timecode";
import { BURN_SIZE, HALFTONE_MAX, PIXEL_MAX, RGB_SHARE, adjustSteps, blocksStyle, clarityDefs, colourSteps, duotoneMatrix, effectStrength, filmBurn, isLut, keyLine, lastLut, splitDefs, stepDefs, stepsFilter, tearDefs, tintMatrix, trailKept, warmthMatrix, type FxLayer, type LookStep, type LutLook } from "../project/effects";
import { behindOf, behindPicture } from "../project/behind";
import { CRAFTORA_MEDIA, setWindowFullscreen } from "../lib/engine";
import { overEdges } from "../lib/splitScreen";
import { inkOn, layerText, litBox, litBoxWidth, textLayout, textShadowFilter } from "../lib/textPicture";
import { hasStyle, styleFilter } from "../lib/layerStyle";
import { maskOn, maskStyle, onMaskMade } from "../lib/mask";
import { nearestSnap, snapTargets, type Snap } from "../lib/guides";
import { ClipMask, boxFrame, clipMaskStyle, layerPlace, useClipAlphas, type ClipAlpha } from "../lib/clipMask";
import { gifFrameAt, leaveGif, loadGif, type DecodedGif } from "../lib/gif";
import { loadLut } from "../lib/lut";
import { BehindPicture } from "./BehindPicture";
import { Icon } from "./Icon";
import { LutPicture } from "./LutPicture";
import { MaskFrame, type MaskHandle } from "./MaskFrame";
import { maskParams, maskPicture, type MaskParams } from "../project/maskShapes";
import { Select } from "./Select";
import { SyncedMedia } from "./SyncedMedia";
import { useVoiceTracks } from "../lib/voiceFx";
import { reversedCopyTime, useReversedCopies } from "../lib/reversePreview";
import { enhanceWanted, steadyWanted, useEnhancedCopies } from "../lib/enhance";
import { useSteadyCopies } from "../lib/steady";
import { adjustmentFilter } from "../project/adjustments";
import { LiveCanvas, PaintSurface, type LivePaint, type Painting } from "./PaintSurface";
import { SelectSurface, SelectionOutline, type Selecting } from "./SelectSurface";
import type { Selection } from "../lib/selection";
import "./Preview.css";

const SPEEDS = [0.5, 1, 1.5, 2];
/** Pixels within which a dragged picture or text snaps to the centre or the edges. */
const SNAP_PX = 6;
const MIN_PICTURE = 0.1;
const MIN_TEXT = 0.02;
const MAX_TEXT = 0.3;
const MIN_SHAPE = 0.02;
const MAX_SHAPE = 2;
// A shape's height as a share of its width, as the Inspector allows.
const MIN_ASPECT = 0.05;
const MAX_ASPECT = 5;

interface PreviewProps {
  /** The video editor's frame shape (export setting `frameId`, exportPlan.ts `FRAMES`): the player bar's Ratio. */
  ratio?: { value: string; onChange: (frameId: string) => void };
  /** The split screen under the playhead: its boxes (shares of the frame), which are filled, and what filling and moving do. */
  split?: {
    id: string;
    boxes: PixelBox[];
    filled: boolean[];
    /** + in an empty box was clicked, at (x, y) on the page. */
    onAdd: (box: number, x: number, y: number) => void;
    /** A video from the Media list let go over an empty box. */
    onDrop: (box: number, mediaId: string) => void;
    /** A clip dragged onto another box: the two change places (in the drag's undo step). */
    onMove: (clipId: string, box: number) => void;
  };
  /** Video → Mask is open: the picked clip's mask shows its frame, and drags on the clip move the mask. */
  editMask?: boolean;
  project: Project;
  api: ProjectApi;
  playback: Playback;
  frame: Frame;
  duration: number;
  selectedId: string | null;
  /** Image editor: every picked layer (Layers panel); they move together. Empty for one. */
  picks?: string[];
  onSelect: (id: string | null) => void;
  /** Saves a PNG snapshot of the current preview frame and imports it into Media. */
  /** `plain`: the page's own picture of the frame, without filters, text or effects (the browser preview has no export to draw it). */
  onSnapshot?: (plain: () => Promise<Uint8Array | null>) => Promise<void>;
  /** A shape tile let go over the preview, with where its box goes (x/y like a clip's). */
  onDropShape?: (item: FxItem, x: number, y: number) => void;
  /** The Image editor's Text tool: a click on the picture adds text there (x, y: 0..1); a click on a text picks it. */
  /** The Text tool's new text at `x`, `y` (shares of the free room); `wrap`: dragged out as a box that wide (share). */
  placeText?: (x: number, y: number, wrap?: number) => void;
  /** The Image editor: a photo card from the Photos panel let go on the picture (x, y: 0..1 across it). */
  onDropMedia?: (mediaId: string, x: number, y: number) => void;
  /** How making captions from the sound is going ("making captions, 40%"), while it is. */
  captionStatus?: string;
  /** Captions on (CC): shown here and exported. */
  showCaptions: boolean;
  onToggleCaptions: () => void;
  /** Makes captions from the sound (CC when there are none yet); absent when there's nothing to make. */
  onMakeCaptions?: () => void;
  /** Links' preview quality: a height, or none for the best the video has; separate from export quality. */
  quality?: { height?: number; heights: number[]; onChange: (height?: number) => void };
  /** Downloads a link for editing, so it plays from this PC (`downloadForEditing`); absent in the browser preview. */
  onDownload?: (mediaId: string) => void;
  /** No sound while a voice-over records (its speakers would get into the microphone). */
  silent?: boolean;
  /** Remove a colour → Pick: the next click on this clip's picture gives its colour (#rrggbb); Escape or a click beside it cancels. */
  picking?: { clipId: string; onPicked: (color: string) => void; onCancel: (unreadable?: boolean) => void };
  /** Follow a moving thing: the box to put on it, then how far it is; `copyOf` = the copy a clip plays in place of its file. */
  follow?: {
    cover: boolean;
    percent?: number;
    onStart: (box: Box, how: FollowHow, copyOf: (c: Clip) => { path: string; from: number } | undefined) => void;
    onCancel: () => void;
  };
  /** The Image editor: the picture on its background colour, without play controls; `snap` = what a dragged layer
   * snaps to besides the picture's edges and middle (View > Guides: picture pixels), null when View > Snap is off;
   * `smart` = View > Smart guides: the other layers' edges and middles too, with a line showing what it lined up on. */
  still?: {
    background: string;
    snap?: { x: number[]; y: number[] } | null;
    smart?: boolean;
    autoSelect?: boolean;
    /** Alt+drag: opens an undo step with copies of these layers in it, picked, and gives their ids (null: not yet). */
    onCopy: (clipIds: string[]) => string[] | null;
    onPick: (clipIds: string[]) => void;
    /** A live collage's grid photo dropped on another one's cell: they change places. */
    onSwap?: (dragged: string, onto: string) => void;
  };
  /** The Image editor: a light effect's dot on its layer (layerFx.ts `x`, `y`), dragged to move the light. */
  light?: LightHandle;
  /** The Image editor's painting tools: strokes go onto the picture instead of moving layers. */
  painting?: Painting;
  /** The Image editor: clip id whose mask is shown alone over a black stage. */
  maskView?: string | null;
  /** The Image editor's selection tools (marquee, lasso, wand): they take every click on the picture. */
  selecting?: Selecting;
  /** The Image editor's selection, outlined over the picture whatever the tool. */
  selection?: Selection | null;
  /** Opens the right-click menu for a picture, video, shape or text on the stage. */
  onItemMenu?: (clipId: string, x: number, y: number) => void;
  /** The Image editor's Portrait tool: the faces found on photo `clipId` (shares of its picture, flat), outlined and
   *  numbered; a click picks one. */
  faceMarks?: { clipId: string; faces: number[][]; picked: number | null; onPick: (face: number) => void };
}

// Quick places for captions; dragging them on the picture puts them anywhere ("Custom").
const CAPTION_PLACES = [
  { place: "top", label: "Top", y: 0.08 },
  { place: "center", label: "Middle", y: 0.5 },
  { place: "bottom", label: "Bottom", y: 0.9 },
];

/** Draws the visible preview stage onto a canvas and encodes it as a PNG. */
async function captureStagePng(stage: HTMLElement, width: number, height: number): Promise<Uint8Array | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);
  const sr = stage.getBoundingClientRect();
  if (!sr.width || !sr.height) return null;
  const sx = width / sr.width;
  const sy = height / sr.height;
  for (const pic of stage.querySelectorAll<HTMLElement>(".preview__picture")) {
    if (pic.style.visibility === "hidden") continue;
    const media = pic.querySelector<HTMLVideoElement | HTMLImageElement>("video, img");
    const crop = pic.querySelector<HTMLElement>(".preview__crop");
    if (!media || !crop) continue;
    const cr = crop.getBoundingClientRect();
    const mr = media.getBoundingClientRect();
    ctx.save();
    ctx.globalAlpha = Number(pic.style.opacity || 1);
    ctx.beginPath();
    ctx.rect((cr.left - sr.left) * sx, (cr.top - sr.top) * sy, cr.width * sx, cr.height * sy);
    ctx.clip();
    const mx = (mr.left - sr.left) * sx;
    const my = (mr.top - sr.top) * sy;
    const mw = mr.width * sx;
    const mh = mr.height * sy;
    if (media.classList.contains("is-mirrored")) {
      ctx.translate(mx + mw, my);
      ctx.scale(-1, 1);
      ctx.drawImage(media, 0, 0, mw, mh);
    } else {
      ctx.drawImage(media, mx, my, mw, mh);
    }
    ctx.restore();
  }
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

type Corner = "nw" | "ne" | "sw" | "se";
/** Shapes, photos and videos also stretch from any side. */
type Edge = "n" | "s" | "e" | "w";

/** A picture-in-picture, shape or text being moved or resized on the preview. */
interface Gesture {
  clipId: string;
  /** A live collage's grid photo: a drag slides it inside its cell (this was its crop), the cell staying put. */
  pan?: Crop;
  /** A split screen's video: its box. A drag slides it inside that, as in a collage. */
  cell?: number;
  /** Quarter turns: a drag slides the picture along its own sides. */
  rotate?: number;
  /** How far the layer is turned (degrees): its handles go along its own sides. */
  angle: number;
  /** "turn": dragged from just outside a corner (Image editor), as photo editors turn a layer. */
  mode: "move" | "turn" | Corner | Edge;
  originX: number;
  originY: number;
  stage: DOMRect;
  box: DOMRect;
  size: number;
  fill: boolean;
  isText: boolean;
  /** A text box's width (Clip `wrap`) when the gesture began. */
  wrap?: number;
  isShape: boolean;
  /** A caption: moves and resizes every caption together. */
  captions: boolean;
  moved: boolean;
  /** Image editor, Alt held at the press: a copy is dragged. `copied`: the layers it was made from. */
  copy?: boolean;
  copied?: string[];
  /** The clips when it first moved, for Esc. */
  was?: Clip[];
  /** Where it was (shares of the free space), kept when it can't move along an axis. */
  x: number;
  y: number;
  /** Image editor: the other picked layers, moved as far (as they were, and their own width and height, px). */
  others: { clip: Clip; width: number; height: number }[];
  /** Image editor, View > Snap on: the lines a moved layer snaps to besides the picture's (screen px from its corner). */
  lines?: { x: number[]; y: number[] };
  /** Its W/H link (`keepsShape`): a shape's corner drags keep its shape (Shift: the other way). */
  linked: boolean;
  /** Turning: the layer's middle on screen, the pointer's direction from it at the start (radians), its angle then. */
  turn?: { cx: number; cy: number; from: number; angle: number };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Fraction of the free space for a box at `offset` px, snapped to the middle and the edges. */
function placeAlong(offset: number, free: number): number {
  if (free <= 0) return 0.5;
  for (const target of [0, free / 2, free]) if (Math.abs(offset - target) < SNAP_PX) return target / free;
  return clamp(offset / free, 0, 1);
}

/** The Image editor's `placeAlong`: where a layer dragged to `offset` px goes (past the edges too), snapped to the nearest
 *  of `snaps` within reach (lib/guides.ts), and the line it lined up on. */
function placeFree(offset: number, snaps: Snap[]): { at: number; line?: number } {
  const near = nearestSnap(offset, snaps, SNAP_PX);
  return { at: near?.at ?? offset, line: near?.line };
}

/** A clip's `left` or `top` in CSS: its share of the free space (`translate` takes the same share of itself off) and how much
 *  further it goes, a share of the stage. */
const cssAt = (at: number, further: number, unit: "cqw" | "cqh") => (further ? `calc(${at * 100}% + ${further * 100}${unit})` : `${at * 100}%`);

/** Whether keyframes move, size or turn the clip: it's placed by variables then (`moveVars`), which `Preview` also sets
 *  between two drawings of the page, on every frame of the screen. A split screen's cell stays with its cell. */
const isMoving = (clip: Clip) => !clip.cell && isKeyed(clip, ["x", "y", "size", "angle"]);

/** The size it's laid out at (its `data-laid`): while it plays at its largest, as in the export, and only scaled: letters
 *  laid out anew at every size wobbled. */
const laidSize = (clip: Clip, playing: boolean) => (playing && isMoving(clip) ? largestSize(clip) : clip.size);

/** How much a moving clip's box is scaled on the page now: its layout size is `laidSize`. */
const growOf = (el: HTMLElement) => Number(el.style.getPropertyValue("--grow")) || 1;

const moveVars = (clip: Clip, laid: number) => ({ "--at-x": clip.x, "--at-y": clip.y, "--grow": clip.size / laid, "--turn": `${clip[angleField(clip)] ?? 0}deg` });

/** A moving clip's box: put in its place by `translate` alone, as `left` and `top` go by whole pixels. */
const movingBox = (clip: Clip, laid: number, dx = 0, dy = 0, scale = 1, turn = 0) => {
  const along = (at: string, unit: string, further: number) => `calc(var(${at}) * 100${unit} + (var(--grow) * (0.5 - var(${at})) - 0.5) * 100% + ${further * 100}${unit})`;
  return {
    ...moveVars(clip, laid),
    left: 0,
    top: 0,
    translate: `${along("--at-x", "cqw", dx)} ${along("--at-y", "cqh", dy)}`,
    scale: `calc(var(--grow) * ${scale})`,
    rotate: `calc(var(--turn) + ${turn}deg)`,
  } as CSSProperties;
};

/** Plays the timeline: every clip's media follows the playhead, stacked like the export. */
/** Text's edge (outline or box) as classes; see Preview.css. */
const textClass = (clip: Clip, selected: boolean, framed = false) => ["preview__text", selected && "is-selected", framed && "is-framed", clip.edge && `is-${clip.edge}`, clip.bend && "is-bent"].filter(Boolean).join(" ");

/** A caption's words, the one being said lit up (textMotion.ts `LitWord`); project.rs `Lit` draws the same. */
function SaidWords({ text, clip, word }: { text: string; clip: Clip; word?: { start: number; end: number; scale: number } }) {
  const { lit, size, font } = clip;
  const box = useMemo(() => (lit?.box ? litBox({ text, size, font }) : undefined), [lit?.box, text, size, font]);
  if (!word) return text;
  const color = litColour(clip, lit);
  const said = text.slice(word.start, word.end);
  return (
    <>
      {text.slice(0, word.start)}
      <span className={box ? "preview__lit is-boxed" : "preview__lit"} style={{ color: box ? inkOn(color) : color }}>
        {/* In shares of the word's own width, and letter heights from its line's middle. */}
        {box && <span className="preview__lit-box" style={{ background: color, width: `calc(${litBoxWidth(100, 0, lit?.pop)}% + ${litBoxWidth(0, 1)}em)`, height: `${box.up + box.down}em`, top: `calc(50% + ${box.rise - box.up}em)` }} />}
        <span className="preview__lit-word" style={{ scale: word.scale }}>
          {said}
        </span>
      </span>
      {text.slice(word.end)}
    </>
  );
}

/**
 * Image editor: a text's letters made typeable in place (its own font, size and colour), all of them picked to type over.
 * Each change goes to the layer at once; Escape, Ctrl+Enter or a click elsewhere ends it (`onDone` with what's left).
 */
function TypeOn({
  text,
  at,
  box,
  bent,
  onText,
  onDone,
  onCaret,
}: {
  text: string;
  at?: { x: number; y: number };
  box?: boolean;
  /** A bent text: typed into unseen, over its bent letters (Preview draws the cursor and picked letters on them). */
  bent?: boolean;
  onText: (text: string) => void;
  onDone: (text: string) => void;
  /** Where the cursor or the picked letters are, as offsets in what's typed. */
  onCaret?: (start: number, end: number) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // The cursor's place in the typed letters, told whenever it moves.
  useEffect(() => {
    if (!onCaret) return;
    const told = () => {
      const el = ref.current;
      const range = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : null;
      if (!el || !range || !el.contains(range.startContainer)) return;
      const upTo = (node: Node, offset: number) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        r.setEnd(node, offset);
        return r.toString().length;
      };
      onCaret(upTo(range.startContainer, range.startOffset), upTo(range.endContainer, range.endOffset));
    };
    told();
    document.addEventListener("selectionchange", told);
    return () => document.removeEventListener("selectionchange", told);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Filled once: React leaves what's typed alone (no children), so the caret never jumps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = text;
    el.focus();
    // The cursor where it was clicked, when that's in its letters; else all of them picked.
    const caret = at && !bent && document.caretRangeFromPoint(at.x, at.y);
    const range = caret && el.contains(caret.startContainer) ? caret : document.createRange();
    if (range !== caret) range.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <span
      ref={ref}
      // In a text box the browser wraps the letters at its width as they're typed (layerText wraps them the same way).
      className={bent ? "preview__typing is-unseen" : box ? "preview__typing is-box" : "preview__typing"}
      contentEditable="plaintext-only"
      role="textbox"
      aria-label="Text"
      aria-multiline="true"
      spellCheck={false}
      onInput={(e) => onText(e.currentTarget.innerText.slice(0, 500))}
      onKeyDown={(e) => {
        if (e.key !== "Escape" && !(e.key === "Enter" && (e.ctrlKey || e.metaKey))) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
      }}
      onBlur={(e) => onDone(e.currentTarget.innerText)}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

/** The clip's font, falling back like the export does for letters it lacks. */
function textFont(clip: Clip): CSSProperties {
  const font = textFontFace(clip.font);
  // A style preset's edge colour and strength (Preview.css reads them; project.rs draws the same).
  const edge = {
    ...(clip.edgeColor && { "--edge-color": clip.edgeColor }),
    // 0: no shadow (plain text), as the saved picture draws it.
    ...(clip.edgeSize !== undefined && { "--edge-k": clip.edgeSize }),
  } as CSSProperties;
  return font ? { ...edge, fontFamily: font.family, fontWeight: font.weight } : edge;
}

/** A time worked out by subtracting, without its rounding slip: 2.4 - 2 is 0.39999…, which shows the frame before. */
const onFrame = (t: number) => Math.round(t * 1e6) / 1e6;

export function Preview({ project: saved, api, playback, frame, duration, selectedId, picks = [], onSelect, onSnapshot, captionStatus, showCaptions, onToggleCaptions, onMakeCaptions, quality, onDownload, onDropShape, onDropMedia, placeText, silent, picking, follow, still, painting, maskView, selecting, selection, onItemMenu, light, faceMarks, editMask, ratio, split }: PreviewProps) {
  // A drag's moves (absolute values, by clip), drawn here at once and handed to the project when the pointer pauses or
  // lets go: through the project, every move redrew the whole app (menus, panels, layers) and dragging lagged.
  const [moving, setMoving] = useState<Record<string, ClipPatch>>({});
  const pending = useRef(moving);
  const pause = useRef(0);
  // Keyframed clips as they are at the playhead (keyframes.ts), then a drag's live changes over them.
  const time = useTime(playback);
  const keyTime = saved.clips.some((c) => c.keys) ? time : 0;
  const keyedAt = useRef(new WeakMap<Clip, { t: number; at: Clip }>());
  const project = useMemo(() => {
    const clips = saved.clips.map((c) => {
      let at = c;
      if (c.keys) {
        // Before and after its turn it stays the same one: nothing kept for it (`parked`) is made again on every step.
        const t = Math.min(clipLength(c), Math.max(0, keyTime - c.start));
        const last = keyedAt.current.get(c);
        at = last?.t === t ? last.at : keyedClip(c, t);
        keyedAt.current.set(c, { t, at });
      }
      return moving[c.id] ? { ...at, ...moving[c.id] } : at;
    });
    return clips.some((c, i) => c !== saved.clips[i]) ? { ...saved, clips } : saved;
  }, [saved, moving, keyTime]);
  // While it plays, what keyframes move goes on by itself between two ticks of the clock (usePlayback `TICK_MS`).
  const movers = useMemo(() => saved.clips.filter(isMoving), [saved]);
  const clockAt = playback.at;
  const drawn = useRef(project);
  drawn.current = project;
  // What's placed so on the page, looked up once after each drawing: for every clip and frame it was a tenth of the time.
  const placed = useRef<HTMLElement[] | null>(null);
  useLayoutEffect(() => void (placed.current = null));
  useEffect(() => {
    if (!playback.playing || !movers.length) return;
    const place = (now: Clip) => {
      placed.current ??= [...(stageRef.current?.querySelectorAll<HTMLElement>("[data-moves]") ?? [])];
      for (const el of placed.current)
        if (el.dataset.moves === now.id) for (const [name, value] of Object.entries(moveVars(now, Number(el.dataset.laid)))) el.style.setProperty(name, String(value));
    };
    let frame = requestAnimationFrame(function move(now) {
      const t = clockAt(now);
      for (const clip of movers) if (t >= clip.start && t <= clipEnd(clip) && !pending.current[clip.id]) place(keyedClip(clip, t - clip.start));
      frame = requestAnimationFrame(move);
    });
    return () => {
      cancelAnimationFrame(frame);
      // Where the page has it, which won't set again what it hasn't changed: as it is now, not as `movers` had it (an edit
      // may have come with the pause).
      drawn.current.clips.filter(isMoving).forEach(place);
    };
  }, [playback.playing, movers, clockAt]);
  const handOver = useCallback((all: Record<string, ClipPatch>) => {
    for (const [clipId, patch] of Object.entries(all)) api.editLive({ type: "updateClip", clipId, patch });
  }, [api.editLive]);
  const drag = (clipId: string, patch: ClipPatch) => {
    pending.current = { ...pending.current, [clipId]: { ...pending.current[clipId], ...patch } };
    setMoving(pending.current);
    // Paused a moment: the rest of the app catches up, in a render the next move can interrupt.
    window.clearTimeout(pause.current);
    const now = pending.current;
    pause.current = window.setTimeout(() => startTransition(() => handOver(now)), 150);
  };
  const settle = () => {
    window.clearTimeout(pause.current);
    if (!Object.keys(pending.current).length) return;
    handOver(pending.current);
    pending.current = {};
    setMoving(pending.current);
  };
  // Closed mid-drag: the moves still reach the project.
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => () => settleRef.current(), []);
  const [mutedByHand, setMuted] = useState(false);
  const muted = mutedByHand || Boolean(silent);
  // Up / Down (App.tsx) set the preview's volume in tenths, shown for a moment.
  const [level, setLevel] = useState(1);
  const [levelShown, setLevelShown] = useState(false);
  useEffect(() => {
    let hide = 0;
    const onVolume = (e: Event) => {
      const step = (e as CustomEvent<number>).detail;
      setMuted(false);
      setLevel((v) => Math.min(1, Math.max(0, Math.round((v + step) * 10) / 10)));
      setLevelShown(true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => setLevelShown(false), 1000);
    };
    window.addEventListener("craftora:volume", onVolume);
    return () => {
      window.removeEventListener("craftora:volume", onVolume);
      window.clearTimeout(hide);
    };
  }, []);
  // Exactly the captions the export adds (see `withShownCaptions`), unless they're on the timeline.
  const shownCaptions = useMemo(
    () => (showCaptions ? withShownCaptions(project).clips.filter((c) => c.trackId.startsWith(SHOWN_CAPTIONS)) : []),
    [project, showCaptions],
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [snapping, setSnapping] = useState(false);
  // Image editor, smart guides: the line a moved layer lined up on, as shares of the stage (none while not snapped).
  const [smartLine, setSmartLine] = useState<{ x?: number; y?: number; px: number } | null>(null);
  // Image editor: a layer being turned from outside a corner: its angle, shown beside the pointer.
  const [turning, setTurning] = useState<{ x: number; y: number; angle: number } | null>(null);
  // A collage photo dragged over another cell: that cell (shares of the stage) is outlined, a drop swaps them.
  const [swapTo, setSwapTo] = useState<{ id: string; left: number; top: number; width: number; height: number; px: number } | null>(null);
  /** The split screen's box at (x, y) on the page. */
  const boxUnder = (x: number, y: number) => {
    const s = stageRef.current?.getBoundingClientRect();
    if (!s || !split) return -1;
    const [px, py] = [(x - s.left) / s.width, (y - s.top) / s.height];
    return split.boxes.findIndex((b) => px >= b.left && px <= b.left + b.width && py >= b.top && py <= b.top + b.height);
  };
  const cellUnder = (x: number, y: number, g: Gesture) => {
    if (g.cell !== undefined) {
      const i = boxUnder(x, y);
      return i < 0 || i === g.cell || !split ? null : { id: `box ${i}`, ...split.boxes[i], px: (stageRef.current?.offsetWidth ?? g.stage.width) / g.stage.width };
    }
    for (const id of project.collage?.cells ?? []) {
      const el = id === g.clipId ? null : stageRef.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(id)}"]`);
      const r = el?.getBoundingClientRect();
      if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const s = g.stage;
      return { id, left: (r.left - s.left) / s.width, top: (r.top - s.top) / s.height, width: r.width / s.width, height: r.height / s.height, px: (stageRef.current?.offsetWidth ?? s.width) / s.width };
    }
    return null;
  };
  // Image editor: the text being typed on the picture (a Text tool click on it, a new one, or a double-click with Move).
  const [typing, setTyping] = useState<string | null>(null);
  // Where the cursor is in the text being typed (start, end of the picked letters), for a bent text's own cursor.
  const [typeSel, setTypeSel] = useState<[number, number]>([0, 0]);
  // When the Text tool last added a text (0 = not waiting): only that new text, picked within a second, is typed into.
  const typeNew = useRef(0);
  // Where the Text tool clicked an existing text: the cursor goes there (else its words are picked to type over).
  const typeAt = useRef<{ x: number; y: number } | undefined>(undefined);
  // The Text tool's press on an empty spot: a click makes a text there, a drag a text box (`boxDraft`, shown as it grows).
  const boxFrom = useRef<{ x: number; y: number } | null>(null);
  const [boxDraft, setBoxDraft] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const startTyping = (id: string, at?: { x: number; y: number }) => {
    if (typing === id) return;
    typeAt.current = at;
    api.checkpoint();
    setTyping(id);
  };
  // Picking another layer ends the typing.
  useEffect(() => {
    if (typing && typing !== selectedId) setTyping(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
  // The text the Text tool just added is typed into at once (once it's in the drawn project, a moment after it's picked).
  useEffect(() => {
    if (!typeNew.current || !selectedId || !project.clips.some((c) => c.id === selectedId && isText(c))) return;
    const fresh = performance.now() - typeNew.current < 1000;
    typeNew.current = 0;
    if (!fresh) return;
    startTyping(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, project]);
  /**
   * A text box keeps its top where it is as its lines come and go (they grow downward, as in photo editors): its `y` is a
   * share of the room left under it, so each new line would otherwise lift it.
   */
  const keepBoxTop = (clip: Clip, text: string) => {
    if (!still || !clip.wrap) return {};
    const [W, H] = [frame.width, frame.height];
    const height = (next: string) => layerText({ ...clip, text: next }, W, H).split("\n").length * (clip.leading ?? 1.15) * clip.size * H;
    const top = (H - height(clip.text ?? "")) * clip.y + (clip.pastY ?? 0) * H;
    const { y, pastY } = spotAt(clip, { left: 0, top, width: 0, height: height(text) }, W, H);
    return { y, pastY };
  };
  /** Typing over: an emptied text goes, as in photo editors. */
  const doneTyping = (clip: Clip, text: string) => {
    setTyping(null);
    if (!text.trim()) api.editLive({ type: "deleteClip", clipId: clip.id });
  };
  /** Pictures far from their turn, as they were last drawn (hidden, waiting) and what from: a long project's were all drawn
   *  again on every tick of the clock. */
  const parked = useRef(new WeakMap<Clip, { of: unknown[]; layer: ReactNode }>());
  /** Preview files that failed to load (refused by their server, or unplayable). */
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const { urlOf } = useLightCopies(playback.playing);
  const playUrl = (source: MediaItem["source"]) => (failed.has(urlOf(source)) ? source.previewUrl : urlOf(source));
  const fail = useCallback((src: string) => setFailed((all) => (all.has(src) ? all : new Set(all).add(src))), []);
  const loadingCbs = useRef(new Map<string, (on: boolean) => void>());
  const onMediaLoading = (key: string) => {
    let fn = loadingCbs.current.get(key);
    if (!fn) {
      fn = (on: boolean) => playback.setLoading(key, on);
      loadingCbs.current.set(key, fn);
    }
    return fn;
  };
  const failCbs = useRef(new Map<string, () => void>());
  const onMediaFailed = (src: string) => {
    let fn = failCbs.current.get(src);
    if (!fn) {
      fn = () => fail(src);
      failCbs.current.set(src, fn);
    }
    return fn;
  };
  const stageRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  // Image editor: the picked layer's grab spots in a frame over the screen, copied from the layer's box, so the
  // picture's edge never cuts them off (a layer reaching past it still turns and resizes there). Placed on its node
  // directly: through state, every move of a drag would draw the preview twice.
  const frameRef = useRef<HTMLDivElement>(null);
  const [frameOn, setFrameOn] = useState<{ outlined: boolean } | null>(null);
  const placeFrame = useRef(() => {});
  placeFrame.current = () => {
    const screen = screenRef.current;
    const el = still && selectedId ? stageRef.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(selectedId)}"]`) : null;
    const clip = project.clips.find((c) => c.id === selectedId);
    let on: typeof frameOn = null;
    // Not over a hidden layer, nor over the brush, selection, text or colour picking surfaces (they took the presses).
    if (screen && el && clip && !painting && !selecting && !placeText && !picking && getComputedStyle(el).visibility !== "hidden") {
      const [s, r, css] = [screen.getBoundingClientRect(), el.getBoundingClientRect(), getComputedStyle(el)];
      // The work area shows the screen zoomed; the frame is placed in the screen's own pixels, with the zoom undone for
      // its line and grab spots.
      const k = s.width / parseFloat(getComputedStyle(screen).width) || 1;
      const turn = (clip.mediaId ? clip.angle : clip.rotate) ?? 0;
      on = { outlined: el.classList.contains("is-selected") };
      if (frameRef.current) {
        Object.assign(frameRef.current.style, {
          left: `${(r.left + r.width / 2 - s.left) / k - screen.clientLeft}px`,
          top: `${(r.top + r.height / 2 - s.top) / k - screen.clientTop}px`,
          width: `${parseFloat(css.width) * k}px`,
          height: `${parseFloat(css.height) * k}px`,
          scale: String(1 / k),
          rotate: turn ? `${turn}deg` : "",
        });
      }
    }
    // Asked for only when it changes: even the same again had React work the whole player out twice on every step.
    if (frameOn?.outlined !== on?.outlined) setFrameOn(on);
  };
  useLayoutEffect(() => placeFrame.current());
  useEffect(() => {
    // Sizes that change without a render here: a photo's shape known once loaded, a font, the window.
    const el = still && selectedId ? stageRef.current?.querySelector(`[data-clip="${CSS.escape(selectedId)}"]`) : null;
    if (!stageRef.current || !el) return;
    const watch = new ResizeObserver(() => placeFrame.current());
    watch.observe(stageRef.current);
    watch.observe(el);
    return () => watch.disconnect();
  }, [Boolean(still), selectedId]);
  // A layer being painted, shown from its canvas until its saved photo has loaded (1.5 s at most: a photo that came
  // out the same as before never loads again).
  const [live, setLive] = useState<LivePaint | null>(null);
  useEffect(() => {
    if (!live?.settled) return;
    const done = window.setTimeout(() => setLive((l) => (l === live ? null : l)), 1500);
    return () => window.clearTimeout(done);
  }, [live]);
  const gestureRef = useRef<Gesture | null>(null);
  /** Set when a drag ends, so the click that follows doesn't count as a click on the screen. */
  const justDragged = useRef(false);
  const { playing } = playback;
  // While a clip loads, everything holds together: sound must not run on under a stuck picture.
  const running = playing && !playback.waiting;

  const toggleFullscreen = () => {
    const next = !fullscreen;
    setFullscreen(next);
    void setWindowFullscreen(next, "preview");
  };

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFullscreen(false);
        void setWindowFullscreen(false, "preview");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  // Full screen: the bars and the cursor fade after a moment without the mouse moving (owner), like a video player;
  // a move or a key brings them back, and they stay while the pointer is on them.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!fullscreen) return setIdle(false);
    let timer = 0;
    const wake = (e: Event) => {
      setIdle(false);
      window.clearTimeout(timer);
      if (e.target instanceof Element && e.target.closest(".preview__transport")) return;
      timer = window.setTimeout(() => setIdle(true), 2500);
    };
    wake(new Event("start"));
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [fullscreen]);

  // "F" from the global shortcuts.
  useEffect(() => {
    const onToggle = () => toggleFullscreen();
    window.addEventListener("craftora:toggle-fullscreen", onToggle);
    return () => window.removeEventListener("craftora:toggle-fullscreen", onToggle);
  });

  const trackIndex = new Map(project.tracks.map((t, i) => [t.id, i]));
  const trackMuted = (c: Clip) => trackSilent(project.tracks.find((t) => t.id === c.trackId));
  const trackHidden = (c: Clip) => Boolean(project.tracks.find((t) => t.id === c.trackId)?.hidden);
  const mediaOf = (c: Clip) => project.media.find((m) => m.id === c.mediaId);
  // Voice changer and Reduce noise: a file on this PC plays its sound made by FFmpeg in place of its own (lib/voiceFx.ts).
  const voiceTracks = useVoiceTracks(
    project.clips.flatMap((c) => {
      const source = mediaOf(c)?.source;
      return (c.voice || c.pitch || c.denoise) && source?.local ? [{ id: c.id, path: source.url, voice: c.voice, pitch: c.pitch, denoise: c.denoise }] : [];
    }),
  );
  /** Its voice made into a file, or nothing (no voice, still being made, or a link: those play it live). */
  const voicedUrl = (c: Clip) => voiceTracks.get(c.id)?.url;
  /** The voice the page itself plays: a link's always; a file from this PC's until its made voice is ready (heard at once,
   * then FFmpeg's, as the export sounds). Its own media server allows Web Audio (`crossOrigin`). */
  const liveVoice = (c: Clip) => (voicedUrl(c) ? undefined : c.voice);
  const livePitch = (c: Clip) => (voicedUrl(c) ? undefined : c.pitch);
  // A mask with Density or Feather is made a moment after it changes (lib/mask.ts `usedMask`): drawn again then.
  const [, maskMade] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onMaskMade(maskMade), []);
  // AI enhance and Stabilize: a video file on this PC plays its enhanced copy once made (lib/enhance.ts), and a steadied
  // copy of that or of the file (lib/steady.ts): the ones the export uses.
  const enhancedCopies = useEnhancedCopies(project.clips.flatMap((c) => enhanceWanted(c, mediaOf(c)) ?? []));
  const steadyCopies = useSteadyCopies(project.clips.flatMap((c) => steadyWanted(c, mediaOf(c), enhancedCopies.get(c.id)) ?? []));
  /** The copy a clip plays in place of its file, and where in the file it starts (it holds just the part around the clip). */
  const copyOf = (c: Clip) => {
    const [enhanced, steady] = [enhancedCopies.get(c.id), steadyCopies.get(c.id)];
    const playable = (copy?: { url?: string }) => Boolean(copy?.url && !failed.has(copy.url));
    const from = enhanced?.from ?? 0;
    if (playable(steady)) return { url: steady!.url!, path: steady!.path!, from: from + (steady!.from ?? 0) };
    return playable(enhanced) ? { url: enhanced!.url!, path: enhanced!.path!, from } : undefined;
  };
  // Reverse: a file on this PC plays a copy FFmpeg made backwards (lib/reversePreview.ts); until then, it steps back.
  const reversedCopies = useReversedCopies(
    project.clips.flatMap((c) => {
      const source = mediaOf(c)?.source;
      const { path, from } = copyOf(c) ?? { path: source?.url ?? "", from: 0 };
      return c.reverse && source?.local && !source.image && !source.live ? [{ id: c.id, path, start: c.in - from, end: c.out - from, voice: c.voice, pitch: c.pitch, denoise: c.denoise }] : [];
    }),
  );
  /** Its reversed copy, once made and playable: it plays forwards in place of the clip's media, sound and voice included. */
  const reversedUrl = (c: Clip) => {
    const url = reversedCopies.get(c.id)?.url;
    return url && !failed.has(url) ? url : undefined;
  };
  const active = (c: Clip) => time >= c.start && time < clipEnd(c);
  const mediaTime = (c: Clip) => (active(c) ? mediaTimeAt(c, time) : null);
  /** A clip whose turn comes within a few seconds waits on its first frame (no black flash at a cut). */
  const cueOf = (c: Clip) => (!active(c) && c.start >= time && c.start - time < 5 ? mediaTimeAt(c, c.start) : undefined);
  /** Where the element playing the clip should be: in its reversed copy (`reversedUrl`), or in its media. */
  const playTime = (c: Clip) => (!reversedUrl(c) ? mediaTime(c) : active(c) ? reversedCopyTime(c, time) : null);
  const playCue = (c: Clip) => (reversedUrl(c) && cueOf(c) !== undefined ? 0 : cueOf(c));
  const stageAspect = frame.width / frame.height;

  // Each magnetic track's clips in play order, for transitions.
  const orders = useMemo(() => new Map(project.tracks.map((t) => [t.id, trackOrder(project, t.id)])), [project]);
  // Each clip's place on its track, once per edit (indexOf in every sort step was slow on 500+ clips while playing).
  const places = useMemo(() => new Map([...orders.values()].flatMap((order) => order.map((c, i) => [c, i] as const))), [orders]);
  // Bottom track first; on a track, later clips over earlier ones (an incoming transition
  // covers the outgoing clip). The same order as the export.
  const layer = (c: Clip) => (project.tracks.length - (trackIndex.get(c.trackId) ?? 0)) * 10_000 + (places.get(c) ?? 0);
  const byLayer = (a: Clip, b: Clip) => layer(a) - layer(b);
  const pictures = project.clips.filter((c) => showsPicture(project, c)).sort(byLayer);
  // Lower while someone talks: each lowered clip's points, once per edit.
  const ducks = useMemo(() => new Map(project.clips.filter((c) => c.duck).map((c) => [c.id, duckKeys(project, c)])), [project]);
  /** Fades, transitions and Lower while someone talks together: how visible and how loud a clip is now. */
  const mix = (c: Clip) => {
    const fade = fadeAt(c, time);
    const order = orders.get(c.trackId);
    const t = order ? transitionMix(order, c, time) : { picture: 1, sound: 1, white: 0, shift: 0, lift: 0, zoom: 1, turn: 0, reveal: "" };
    const duck = duckGain(ducks.get(c.id) ?? [], time - c.start);
    return { ...t, picture: fade * t.picture, sound: fade * soundFadeAt(c, time) * t.sound * duck };
  };
  const viewingMaskClip = still && maskView ? project.clips.find((c) => c.id === maskView && Boolean(c.mask)) : undefined;
  // Sound files (pictures play their own sound).
  const sounds = project.clips.filter((c) => c.mediaId && !showsPicture(project, c));
  const texts = project.clips.filter((c) => isText(c) && (!trackHidden(c) || viewingMaskClip?.id === c.id)).sort(byLayer);
  const shapes = project.clips.filter((c) => isShape(c) && (!trackHidden(c) || viewingMaskClip?.id === c.id)).sort(byLayer);
  const overlays = [...texts, ...shapes].sort(byLayer);
  // The Image editor stacks every layer by the Layers order (photos over text too), 1 at the bottom (lib/compose.ts
  // draws the same order); the video editor keeps pictures under text, as its export does.
  // Adjustment layers: each changes what's under it in the stack (`backdrop-filter`), as compose.ts does on the canvas.
  const adjustments = still ? project.clips.filter((c) => isAdjustment(c) && active(c) && !trackHidden(c)).sort(byLayer) : [];
  const stack = still ? new Map([...pictures, ...overlays, ...adjustments].sort(byLayer).map((c, i) => [c.id, i + 1])) : undefined;
  // Clipping masks: each clipped layer's base, and each base's pixels drawn for the masks (lib/clipMask.tsx).
  const clipBases = new Map(still ? project.clips.flatMap((c) => (clipBase(project, c) ? [[c.id, clipBase(project, c)!] as const] : [])) : []);
  const clipAlphas = useClipAlphas(project, [...new Map([...clipBases.values()].map((b) => [b.id, b])).values()]);
  const [picW, picH] = [project.image?.width ?? frame.width, project.image?.height ?? frame.height];
  const clipTo = (clip: Clip) => {
    const base = clipBases.get(clip.id);
    return base && { id: `clip-${clip.id}`, alpha: clipAlphas.get(base.id), W: picW, H: picH };
  };
  // A press on a base picks the top layer clipped to it (what shows there, as photo editors' auto-select does); picked
  // in Layers, the base moves itself. Adjustment layers don't move, so they're passed over.
  const isLocked = (c: Clip) => Boolean(project.tracks.find((t) => t.id === c.trackId)?.locked);
  const pressTarget = (clip: Clip) =>
    clip.id === selectedId || picks.includes(clip.id)
      ? clip
      : (project.clips.filter((c) => clipBases.get(c.id)?.id === clip.id && !isAdjustment(c) && !trackHidden(c)).sort(byLayer).pop() ?? clip);
  // Filter and effect blocks showing now change the pictures (not text), lowest track first.
  const liveBlocks = project.clips.filter((c) => isBlock(c) && active(c) && !trackHidden(c)).sort(byLayer);
  // With a LUT among them, their colours go on each picture (`LutPicture`: CSS can't draw one over all of them at once).
  // shortcut: before a clip's own effect and blend, where the export has them after; draw the whole stage on one canvas if
  // that shows.
  const overSteps = JSON.stringify(liveBlocks.some((c) => isLut(c.look)) ? liveBlocks.flatMap(colourSteps) : []);
  const over = useMemo<LookStep[]>(() => JSON.parse(overSteps), [overSteps]);
  const lutLooks = JSON.stringify([...new Set(project.clips.flatMap((c) => (isLut(c.look) ? [c.look] : [])))]);
  // Every LUT read before its clip's turn, so it starts with it on.
  useEffect(() => (JSON.parse(lutLooks) as LutLook[]).forEach((look) => void loadLut(look).catch(() => {})), [lutLooks]);
  const blocks = blocksStyle(
    over.length ? liveBlocks.map(plainColours) : liveBlocks,
    time,
    stageRef.current?.clientWidth ?? frame.width,
    stageRef.current?.clientHeight ?? frame.height,
  );
  // A Motion blur block goes on each picture under it, as CSS can't keep the frames before (the export does the same).
  const trailOver = liveBlocks.find((c) => c.effect === "motion-blur");
  const captionTracks = new Set(project.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  const hasCaptions = project.media.some((m) => m.captions) || captionTracks.size > 0;
  const isCaption = (c: Clip) => c.trackId.startsWith(SHOWN_CAPTIONS) || captionTracks.has(c.trackId);
  const layout = project.captionLayout ?? CAPTIONS;
  const captionPlace = (layout.x === 0.5 && CAPTION_PLACES.find((p) => p.y === layout.y)?.place) || "custom";
  const nothingHere = !project.clips.some(active);
  // A link playing here: when it's slow or can't play, the message offers to download it.
  const linkHere = project.clips.filter(active).map(mediaOf).find((m) => m && !m.source.local && !m.source.live);
  const downloadHere = linkHere && onDownload && (
    <button
      type="button"
      className="btn btn--secondary preview__download"
      title="Download the whole video: it then plays from this PC, smoothly and offline"
      onClick={(e) => {
        e.stopPropagation();
        onDownload(linkHere.id);
      }}
    >
      <Icon name="download" size={13} />
      Download for editing
    </button>
  );
  const selected = project.clips.find((c) => c.id === selectedId);
  const editable = (c?: Clip) => Boolean(c && (!c.mediaId || showsPicture(project, c)));

  // The player bar's meter: how loud the timeline is at the playhead (the wave's sums, over a tenth of a second).
  const soundLevel = (() => {
    if (!playing) return 0;
    let sum = 0;
    for (const c of project.clips) {
      if (!c.mediaId || time < c.start || time >= clipEnd(c) || c.volume <= 0) continue;
      const track = project.tracks.find((tr) => tr.id === c.trackId);
      const m = project.media.find((x) => x.id === c.mediaId);
      const full = peaksFor(m);
      if (!track || trackSilent(track) || !m || !full.length) continue;
      const [a, b] = [mediaTimeAt(c, Math.max(c.start, time - 0.05)), mediaTimeAt(c, Math.min(clipEnd(c) - 0.001, time + 0.05))];
      sum += peakBetween(full, peaksSpan(m), a, b) * c.volume * fadeAt(c, time) * soundFadeAt(c, time) * duckGain(ducks.get(c.id) ?? [], time - c.start);
    }
    return Math.min(100, sum) * (muted ? 0 : level);
  })();

  const takeSnapshot = async () => {
    const stage = stageRef.current;
    if (!onSnapshot || !stage || snapping) return;
    setSnapping(true);
    try {
      await onSnapshot(() => captureStagePng(stage, frame.width, frame.height));
    } finally {
      setSnapping(false);
    }
  };

  // Moving and resizing follow the pointer on the window, like the timeline.
  const onPointerMove = useRef<(e: PointerEvent) => void>(() => {});
  onPointerMove.current = (e) => {
    const g = gestureRef.current;
    if (!g) return;
    let dx = e.clientX - g.originX;
    let dy = e.clientY - g.originY;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      if (g.copy && still) {
        const ids = [g.clipId, ...g.others.map((o) => o.clip.id)];
        const copies = still.onCopy(ids);
        if (!copies) return;
        g.copied = ids;
        g.clipId = copies[0];
        g.others = g.others.map((o, i) => ({ ...o, clip: { ...o.clip, id: copies[i + 1] } }));
      } else api.checkpoint();
      g.was = saved.clips;
      g.moved = true;
    }
    if (g.mode === "turn" && g.turn) {
      const { cx, cy, from, angle: start } = g.turn;
      const turned = start + ((Math.atan2(e.clientY - cy, e.clientX - cx) - from) * 180) / Math.PI;
      // Shift: 15° steps, as photo editors; kept between -180° and 180° like the Angle slider, to a tenth.
      const stepped = e.shiftKey ? Math.round(turned / 15) * 15 : turned;
      const angle = Math.round(((((stepped % 360) + 540) % 360) - 180) * 10) / 10;
      const clip = project.clips.find((c) => c.id === g.clipId);
      drag(g.clipId, clip?.mediaId ? { angle } : { rotate: angle });
      setTurning({ x: e.clientX, y: e.clientY, angle });
      return;
    }
    const { stage, box } = g;
    if (g.pan) {
      const [sx, sy] = [dx / box.width, dy / box.height];
      const [px, py] = g.rotate === 90 ? [sy, -sx] : g.rotate === 180 ? [-sx, -sy] : g.rotate === 270 ? [-sy, sx] : [sx, sy];
      drag(g.clipId, { crop: panCrop(g.pan, px, py) });
      if (still?.onSwap || split) {
        const hit = cellUnder(e.clientX, e.clientY, g);
        setSwapTo((old) => (old?.id === hit?.id ? old : hit));
      }
      return;
    }
    const left0 = box.left - stage.left;
    const top0 = box.top - stage.top;
    const change = (patch: { x: number; y: number; pastX?: number; pastY?: number; size?: number; aspect?: number }) => (g.captions ? api.editLive({ type: "layoutCaptions", patch }) : drag(g.clipId, patch));
    if (g.mode === "move") {
      const [freeX, freeY] = [stage.width - box.width, stage.height - box.height];
      // Shift: straight across or straight down, whichever way it has gone further.
      const straight = still && e.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? "x" : "y") : null;
      if (straight === "x") dy = 0;
      if (straight === "y") dx = 0;
      // View > Snap off: none; on: the picture's edges and middle, the guides and (smart guides) the other layers.
      const sx = placeFree(left0 + dx, g.lines && straight !== "y" ? snapTargets(freeX, box.width, g.lines.x) : []);
      const sy = placeFree(top0 + dy, g.lines && straight !== "x" ? snapTargets(freeY, box.height, g.lines.y) : []);
      const to = still ? spotAt(g, { left: sx.at, top: sy.at, width: box.width, height: box.height }, stage.width, stage.height) : { x: placeAlong(left0 + dx, freeX), y: placeAlong(top0 + dy, freeY) };
      if (still?.smart) {
        // `px`: one screen pixel in the stage's own pixels (the work area shows it zoomed).
        const px = (stageRef.current?.offsetWidth ?? stage.width) / stage.width;
        const line = { x: sx.line === undefined ? undefined : sx.line / stage.width, y: sy.line === undefined ? undefined : sy.line / stage.height, px };
        setSmartLine((old) => (old?.x === line.x && old?.y === line.y ? old : line.x === undefined && line.y === undefined ? null : line));
      }
      change(to);
      // The other picked layers go as far as it went (snapped), keeping their places to it.
      const [px, py] = still ? [sx.at - left0, sy.at - top0] : [Math.abs(freeX) < 1 ? dx : to.x * freeX - left0, Math.abs(freeY) < 1 ? dy : to.y * freeY - top0];
      for (const o of g.others) {
        const { x, y, ...past } = movedBy(o.clip, o, px, py, stage.width, stage.height);
        // A video's clips stay in the frame.
        drag(o.clip.id, still ? { x, y, ...past } : { x, y });
      }
      return;
    }
    // From here on its handles: the drag along the layer's own sides.
    const [cos, sin] = [Math.cos((g.angle * Math.PI) / 180), Math.sin((g.angle * Math.PI) / 180)];
    [dx, dy] = [dx * cos + dy * sin, dy * cos - dx * sin];
    // The Image editor lets a layer sit past the picture's edges or outgrow it (as a move does); a video stays inside.
    const inFrame = (total: number, used: number, offset: number) => (total - used <= 0 ? 0.5 : clamp(offset / (total - used), 0, 1));
    const spot = (left: number, top: number, width: number, height: number) => {
      const to = turnedBox({ left: left0, top: top0, width: box.width, height: box.height }, { left, top, width, height }, g.angle);
      return still ? spotAt(g, to, stage.width, stage.height) : { x: inFrame(stage.width, width, to.left), y: inFrame(stage.height, height, to.top) };
    };
    if (g.isText && (g.mode === "e" || g.mode === "w")) {
      // A text box's side: its width (the lines wrap to it again), the other side and its top staying where they are.
      const clip = saved.clips.find((c) => c.id === g.clipId);
      if (!clip) return;
      const width = clamp(box.width + (g.mode === "w" ? -dx : dx), 0.05 * stage.width, 2 * stage.width);
      const wrap = width / stage.width;
      const lines = layerText({ ...clip, wrap }, frame.width, frame.height).split("\n").length;
      const height = lines * (clip.leading ?? 1.15) * clip.size * stage.height;
      const left = g.mode === "w" ? left0 + box.width - width : left0;
      drag(g.clipId, { wrap, ...spot(left, top0, width, height) });
      return;
    }
    if (g.isShape && !(g.linked !== e.shiftKey && g.mode.length === 2)) {
      // Shapes stretch freely: a side handle moves that side, a corner both (linked by the W/H link, or with Shift, a
      // corner keeps the shape below); the opposite stays.
      const has = (side: string) => g.mode.includes(side);
      const width = clamp(box.width + (has("w") ? -dx : has("e") ? dx : 0), MIN_SHAPE * stage.width, MAX_SHAPE * stage.width);
      const height = clamp(box.height + (has("n") ? -dy : has("s") ? dy : 0), width * MIN_ASPECT, width * MAX_ASPECT);
      const left = has("w") ? left0 + box.width - width : left0;
      const top = has("n") ? top0 + box.height - height : top0;
      change({ size: width / stage.width, aspect: height / width, ...spot(left, top, width, height) });
      return;
    }
    if (g.mode.length === 1) {
      // Photos and videos: dragging a side stretches only that side, keeping the opposite side put.
      change(
        stretchSide(
          { size: g.size, x: g.x, y: g.y, fill: g.fill },
          { left: left0, top: top0, width: box.width, height: box.height },
          g.mode as Edge,
          g.mode === "e" || g.mode === "w" ? dx : dy,
          stage.width,
          stage.height,
          Boolean(still),
          g.angle,
        ),
      );
      return;
    }
    // Resize from a corner, keeping the shape and the opposite corner where it is.
    const fromLeft = g.mode === "nw" || g.mode === "sw";
    const fromTop = g.mode === "nw" || g.mode === "ne";
    const scale = (box.width + (fromLeft ? -dx : dx)) / box.width;
    const size = g.isText ? clamp(g.size * scale, MIN_TEXT, MAX_TEXT) : g.isShape ? clamp(g.size * scale, MIN_SHAPE, MAX_SHAPE) : clamp(g.size * scale, MIN_PICTURE, still ? MAX_STILL_PICTURE : 1);
    const ratio = size / g.size;
    const width = box.width * ratio;
    const height = box.height * ratio;
    const left = fromLeft ? left0 + box.width - width : left0;
    const top = fromTop ? top0 + box.height - height : top0;
    change({ size, ...spot(left, top, width, height), ...(g.isText && g.wrap && { wrap: g.wrap * ratio }) });
  };

  /**
   * The lines a moved layer snaps to besides the picture's edges and middle, in screen px from the stage's corner: the
   * guides, and with smart guides each other shown layer's edges and middle (`skip`: the ones moving).
   */
  const snapLines = (stage: DOMRect, skip: string[]) => {
    const [kx, ky] = [stage.width / (project.image?.width ?? frame.width), stage.height / (project.image?.height ?? frame.height)];
    const lines = { x: (still?.snap?.x ?? []).map((v) => v * kx), y: (still?.snap?.y ?? []).map((v) => v * ky) };
    if (!still?.smart || !stageRef.current) return lines;
    for (const el of stageRef.current.querySelectorAll<HTMLElement>("[data-clip]")) {
      if (skip.includes(el.dataset.clip ?? "") || getComputedStyle(el).visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      lines.x.push(r.left - stage.left, r.left + r.width / 2 - stage.left, r.right - stage.left);
      lines.y.push(r.top - stage.top, r.top + r.height / 2 - stage.top, r.bottom - stage.top);
    }
    return lines;
  };

  /**
   * A clip's own box on screen, for drag maths: a turned one's DOM rect is its wider upright envelope, so a shape's is
   * worked out and a text's or photo's is its layout size (scaled as the stage is shown) about the same middle.
   */
  const ownBox = (clip: Clip, el: HTMLElement, stage: DOMRect): DOMRect => {
    const r = el.getBoundingClientRect();
    if (isShape(clip) && clip.rotate && stage.width > 0 && stage.height > 0) {
      const b = shapeBox(clip, stage.width, stage.height);
      return new DOMRect(stage.left + b.left, stage.top + b.top, b.width, b.height);
    }
    if (isShape(clip) || !(clip.mediaId ? clip.angle : clip.rotate)) return r;
    const k = stage.width / Math.max(1, stageRef.current!.offsetWidth);
    const [width, height] = [el.offsetWidth * k * growOf(el), el.offsetHeight * k * growOf(el)];
    return new DOMRect(r.left + (r.width - width) / 2, r.top + (r.height - height) / 2, width, height);
  };
  /** Image editor: moves `clip` by (`dx`, `dy`) screen px, past the picture's edges too. */
  const moveLayer = (clip: Clip, dx: number, dy: number, stage: DOMRect) => {
    const el = stageRef.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(clip.id)}"]`);
    if (el) api.editLive({ type: "updateClip", clipId: clip.id, patch: movedBy(clip, ownBox(clip, el, stage), dx, dy, stage.width, stage.height) });
  };
  const beginGesture = (pressed: Clip, mode: Gesture["mode"]) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !stageRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    // Auto-select off (Move tool's bar): a drag anywhere moves the picked layer, not the one under the pointer.
    const kept = still && mode === "move" && still.autoSelect === false && !e.ctrlKey && !e.metaKey ? project.clips.find((c) => c.id === selectedId && !isLocked(c)) : undefined;
    const clip = kept ?? (still && mode === "move" ? pressTarget(pressed) : pressed);
    // Image editor: Ctrl+click picks the next layer down under the pointer (a click picks the top one).
    if (still && mode === "move" && (e.ctrlKey || e.metaKey)) {
      const under = [...new Set(document.elementsFromPoint(e.clientX, e.clientY).map((el) => stageRef.current!.contains(el) && el.closest<HTMLElement>("[data-clip]")?.dataset.clip).filter(Boolean))] as string[];
      onSelect(under[(under.indexOf(selectedId ?? "") + 1) % under.length] ?? clip.id);
      return;
    }
    const captions = isCaption(clip);
    // Captions not on the timeline aren't clips: they're picked as a whole.
    onSelect(clip.trackId.startsWith(SHOWN_CAPTIONS) ? SHOWN_CAPTIONS : clip.id);
    const stage = stageRef.current.getBoundingClientRect();
    const own = stageRef.current.querySelector<HTMLElement>(`[data-clip="${CSS.escape(clip.id)}"]`);
    // A handle sits in the layer, or (Image editor) in the frame copied from it: measured on the layer itself.
    const el = mode !== "move" ? (still && own) || e.currentTarget.parentElement! : clip === pressed ? e.currentTarget : (own ?? e.currentTarget);
    const elBox = el.getBoundingClientRect();
    const box = ownBox(clip, el, stage);
    const others =
      mode === "move" && picks.includes(clip.id)
        ? picks.flatMap((id) => {
            const other = project.clips.find((c) => c.id === id);
            const otherEl = stageRef.current!.querySelector<HTMLElement>(`[data-clip="${CSS.escape(id)}"]`);
            if (id === clip.id || !other || !otherEl) return [];
            const { width, height } = ownBox(other, otherEl, stage);
            return [{ clip: other, width, height }];
          })
        : [];
    const cell = mode === "move" && split && clip.cell?.id === split.id ? clip.cell.box : undefined;
    const inCell = cell !== undefined || (still && mode === "move" && project.collage && project.collage.layout !== SCATTERED && project.collage.cells.includes(clip.id));
    gestureRef.current = {
      clipId: clip.id,
      pan: inCell ? clip.crop : undefined,
      cell,
      rotate: clip.rotate,
      angle: (clip.mediaId ? clip.angle : clip.rotate) ?? 0,
      mode,
      originX: e.clientX,
      originY: e.clientY,
      stage,
      box,
      size: clip.size,
      fill: Boolean(clip.fill),
      isText: isText(clip),
      wrap: clip.wrap,
      isShape: isShape(clip),
      captions,
      moved: false,
      copy: Boolean(still) && mode === "move" && !inCell && e.altKey,
      x: clip.x,
      y: clip.y,
      others,
      lines: still?.snap && mode === "move" ? snapLines(stage, [clip.id, ...picks]) : undefined,
      linked: keepsShape(clip),
      turn:
        mode === "turn"
          ? (() => {
              const [cx, cy] = [elBox.left + elBox.width / 2, elBox.top + elBox.height / 2];
              return { cx, cy, from: Math.atan2(e.clientY - cy, e.clientX - cx), angle: (clip.mediaId ? clip.angle : clip.rotate) ?? 0 };
            })()
          : undefined,
    };
    const move = (ev: PointerEvent) => onPointerMove.current(ev);
    const up = (ev: PointerEvent) => {
      const g = gestureRef.current;
      const dropped = g?.pan && g.moved && ev.type === "pointerup";
      const onto = dropped && g.cell === undefined ? cellUnder(ev.clientX, ev.clientY, g)?.id : undefined;
      const intoBox = dropped && g.cell !== undefined ? boxUnder(ev.clientX, ev.clientY) : -1;
      settle();
      setSmartLine(null);
      setTurning(null);
      setSwapTo(null);
      if (g && onto) still?.onSwap?.(g.clipId, onto);
      if (g && intoBox >= 0 && intoBox !== g.cell) split?.onMove(g.clipId, intoBox);
      if (gestureRef.current) {
        justDragged.current = true;
        window.setTimeout(() => (justDragged.current = false), 100);
      }
      gestureRef.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", esc, true);
    };
    // Image editor: Esc puts everything back as it was before the drag.
    const esc = (ev: KeyboardEvent) => {
      const g = gestureRef.current;
      if (ev.key !== "Escape" || !still || !g?.moved || !g.was) return;
      ev.preventDefault();
      ev.stopPropagation();
      window.clearTimeout(pause.current);
      pending.current = {};
      setMoving(pending.current);
      api.drop(g.was);
      if (g.copied) still.onPick(g.copied);
      up(new PointerEvent("pointercancel"));
      // The button is still down: its click comes later.
      window.addEventListener("pointerup", () => {
        justDragged.current = true;
        window.setTimeout(() => (justDragged.current = false), 100);
      }, { once: true });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", esc, true);
  };

  /** Video → Mask: a drag on the picked clip moves its mask; a handle sizes, stretches or turns it (MaskFrame). */
  const beginMaskGesture = (clip: Clip, handle: MaskHandle) => (e: ReactPointerEvent<Element>) => {
    const start = maskParams(clip);
    const el = stageRef.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(clip.id)}"]`);
    if (e.button !== 0 || !start || !el || !stageRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const k = (growOf(el) * stageRef.current.getBoundingClientRect().width) / Math.max(1, stageRef.current.offsetWidth);
    const [W, H, S] = [el.offsetWidth, el.offsetHeight, Math.min(el.offsetWidth, el.offsetHeight)];
    const r = el.getBoundingClientRect();
    const [mx, my] = [r.left + r.width / 2, r.top + r.height / 2];
    const [bc, bs] = [Math.cos(((clip.angle ?? 0) * Math.PI) / 180), Math.sin(((clip.angle ?? 0) * Math.PI) / 180)];
    // A point on screen in the box's own layout pixels (its turn undone about its middle).
    const local = (x: number, y: number) => {
      const [dx, dy] = [(x - mx) / k, (y - my) / k];
      return [W / 2 + dx * bc + dy * bs, H / 2 - dx * bs + dy * bc] as const;
    };
    const [cx, cy] = [start.x * W, start.y * H];
    const [mc, ms] = [Math.cos((start.angle * Math.PI) / 180), Math.sin((start.angle * Math.PI) / 180)];
    // Along the mask's own across and down from its middle, in the box's shorter sides.
    const along = (x: number, y: number) => [((x - cx) * mc + (y - cy) * ms) / S, (-(x - cx) * ms + (y - cy) * mc) / S] as const;
    const [x0, y0] = local(e.clientX, e.clientY);
    const [u0, v0] = along(x0, y0);
    const size = (v: number) => Math.min(3, Math.max(0.02, v));
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        moved = true;
        api.checkpoint();
      }
      const [x, y] = local(ev.clientX, ev.clientY);
      const [u, v] = along(x, y);
      const grow = Math.hypot(u, v) / Math.max(1e-3, Math.hypot(u0, v0));
      const turned = start.angle + ((Math.atan2(y - cy, x - cx) - Math.atan2(y0 - cy, x0 - cx)) * 180) / Math.PI;
      drag(
        clip.id,
        handle === "move"
          ? { maskX: start.x + (x - x0) / W, maskY: start.y + (y - y0) / H }
          : handle === "size"
            ? { maskW: size(start.w * grow), maskH: size(start.h * grow) }
            : handle === "width"
              ? { maskW: size(2 * Math.abs(u)) }
              : handle === "height"
                ? { maskH: size(2 * Math.abs(v)) }
                : { maskAngle: ((((turned + 180) % 360) + 360) % 360) - 180 },
      );
    };
    const up = () => {
      settle();
      if (moved) {
        justDragged.current = true;
        window.setTimeout(() => (justDragged.current = false), 100);
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // Image editor: the arrows nudge the selected layer 1 image pixel (Shift: 10), a held key one undo step, as in photo editors.
  const nudge = useRef<(e: KeyboardEvent) => void>(() => {});
  nudge.current = (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const clip = project.clips.find((c) => c.id === selectedId);
    const el = e.target as HTMLElement;
    // With a selection tool they move the selection's outline (SelectSurface).
    if (!still || !dir || !clip || !stageRef.current || (selecting && selection) || e.defaultPrevented || project.tracks.find((t) => t.id === clip.trackId)?.locked || e.ctrlKey || e.altKey || e.metaKey || el.closest("input, textarea, select, [contenteditable]")) return;
    const stage = stageRef.current.getBoundingClientRect();
    if (!stageRef.current.querySelector(`[data-clip="${CSS.escape(clip.id)}"]`) || stage.width <= 0) return;
    e.preventDefault();
    const step = ((e.shiftKey ? 10 : 1) * stage.width) / frame.width;
    if (!e.repeat) api.checkpoint();
    // Every picked layer (Layers panel) together.
    for (const c of picks.includes(clip.id) ? project.clips.filter((c) => picks.includes(c.id)) : [clip]) moveLayer(c, dir[0] * step, dir[1] * step, stage);
  };
  // Image editor: the Move bar's Align (several picked layers, to their joint box) and Distribute (even gaps), on what the
  // layers show (their outer boxes, as the arrows' nudge measures them); one undo step, locked layers left where they are.
  const arrange = useRef<(how: Arrange) => void>(() => {});
  arrange.current = (how) => {
    if (!still || !stageRef.current) return;
    const stage = stageRef.current.getBoundingClientRect();
    const layers = project.clips.flatMap((c) => {
      if (!picks.includes(c.id) || isLocked(c)) return [];
      const r = isShape(c) ? shapeBox(c, stage.width, stage.height) : stageRef.current?.querySelector(`[data-clip="${CSS.escape(c.id)}"]`)?.getBoundingClientRect();
      return r ? [{ c, left: isShape(c) ? r.left : r.left - stage.left, top: isShape(c) ? r.top : r.top - stage.top, width: r.width, height: r.height }] : [];
    });
    if (stage.width <= 0) return;
    const moves = arrangeMoves(layers.map((l) => ({ ...l, id: l.c.id })), how);
    if (!moves.size) return;
    api.checkpoint();
    for (const l of layers) {
      const m = moves.get(l.c.id);
      if (m && (Math.abs(m.dx) > 0.01 || Math.abs(m.dy) > 0.01)) moveLayer(l.c, m.dx, m.dy, stage);
    }
  };
  useEffect(() => {
    const onArrange = (e: Event) => arrange.current((e as CustomEvent<Arrange>).detail);
    window.addEventListener("craftora:arrange", onArrange);
    return () => window.removeEventListener("craftora:arrange", onArrange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => nudge.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openItemMenu = (clip: Clip) => (e: ReactMouseEvent<HTMLElement>) => {
    if (clip.trackId.startsWith(SHOWN_CAPTIONS)) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(clip.id);
    onItemMenu?.(clip.id, e.clientX, e.clientY);
  };

  const handles = (clip: Clip) => [
    // Image editor: just outside each corner, a drag turns the layer (Shift: 15° steps).
    ...(still
      ? ["nw", "ne", "sw", "se"].map((corner) => (
          <span key={`turn-${corner}`} className={`preview__turn is-${corner}`} onPointerDown={beginGesture(clip, "turn")} onContextMenu={openItemMenu(clip)} aria-hidden="true" />
        ))
      : []),
    // A text scales from its corners; a text box also has sides, which set its width.
    ...(isText(clip) ? ["nw", "ne", "sw", "se", ...(still && clip.wrap ? ["e", "w"] : [])] : ["nw", "ne", "sw", "se", "n", "s", "e", "w"]).map((corner) => (
      <span key={corner} className={`preview__handle is-${corner}`} onPointerDown={beginGesture(clip, corner as Corner | Edge)} onContextMenu={openItemMenu(clip)} aria-hidden="true" />
    )),
  ];

  return (
    <section className={fullscreen ? (idle ? "preview is-fullscreen is-idle" : "preview is-fullscreen") : "preview"} aria-label="Preview">
      <div
        ref={screenRef}
        className="preview__screen"
        onClick={() => {
          if (justDragged.current) {
            justDragged.current = false;
            return;
          }
          // With a picture or text selected, a click beside it lets go of it; otherwise it plays.
          if (editable(selected) || selectedId === SHOWN_CAPTIONS || still) onSelect(null);
          else playback.toggle();
        }}
      >
        {still && !still.background && <div className="preview__checks" style={{ "--aspect": stageAspect } as CSSProperties} aria-hidden="true" />}
        <div
          ref={stageRef}
          className={still && !still.background ? "preview__stage is-clear" : playing ? "preview__stage is-playing" : "preview__stage"}
          style={{ "--aspect": stageAspect, background: still?.background || undefined } as CSSProperties}
          onPointerUp={(e) => {
            // A photo card dragged from the Photos panel: placed where it was let go (owner: drag to add).
            const mediaId = mediaDrag.current;
            if (still && mediaId && onDropMedia && stageRef.current) {
              const r = stageRef.current.getBoundingClientRect();
              onDropMedia(mediaId, clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1));
              return;
            }
            if (split && mediaId) {
              const box = boxUnder(e.clientX, e.clientY);
              if (box >= 0 && !split.filled[box]) split.onDrop(box, mediaId);
              return;
            }
            // A shape tile dragged from the right panel and let go here lands centred where the pointer is.
            const item = fxDrag.current;
            if (item?.kind !== "shape" || !onDropShape || !stageRef.current) return;
            const r = stageRef.current.getBoundingClientRect();
            const shape = newShapeClip("", item.id);
            const w = shape.size;
            const h = (shape.size * (shape.aspect ?? 1) * frame.width) / frame.height;
            const along = (at: number, used: number) => (used >= 1 ? 0.5 : clamp((at - used / 2) / (1 - used), 0, 1));
            onDropShape(item, along((e.clientX - r.left) / r.width, w), along((e.clientY - r.top) / r.height, h));
          }}
        >
          {picking && <ColourPicker stage={stageRef} picking={picking} />}
          {follow && <FollowPicker cover={follow.cover} percent={follow.percent} onStart={(box, how) => follow.onStart(box, how, copyOf)} onCancel={follow.onCancel} />}
          {placeText && (
            <div
              className="preview__placer"
              aria-hidden="true"
              // The click mustn't reach the screen, whose click beside a layer lets go of it (the new text).
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                e.stopPropagation();
                // A click beside the text being typed only ends the typing (its blur), as in photo editors.
                if (typing) return;
                // Else the press would take the focus from the text it starts typing into (TypeOn), ending it at once.
                e.preventDefault();
                // Its click lands on the screen when let go over the new text: not a click beside a layer (letting go of it).
                justDragged.current = true;
                window.setTimeout(() => (justDragged.current = false), 500);
                const hit = (document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.matches(".preview__text[data-clip]")) as HTMLElement | undefined)?.dataset.clip;
                if (hit) {
                  onSelect(hit);
                  return startTyping(hit, { x: e.clientX, y: e.clientY });
                }
                boxFrom.current = { x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const from = boxFrom.current;
                if (!from) return;
                const r = e.currentTarget.getBoundingClientRect();
                setBoxDraft({ left: Math.min(from.x, e.clientX) - r.left, top: Math.min(from.y, e.clientY) - r.top, width: Math.abs(e.clientX - from.x), height: Math.abs(e.clientY - from.y) });
              }}
              onPointerUp={(e) => {
                const from = boxFrom.current;
                boxFrom.current = null;
                setBoxDraft(null);
                if (!from) return;
                const r = e.currentTarget.getBoundingClientRect();
                typeNew.current = performance.now();
                const width = Math.abs(e.clientX - from.x);
                // A click (or a drag too short for a box): a text centred there, one line per Enter.
                if (width < 12) return placeText(clamp((from.x - r.left) / r.width, 0, 1), clamp((from.y - r.top) / r.height, 0, 1));
                // A box: its left and top where the drag began (its first line tall at first), lines wrapped to its width.
                const [left, top] = [Math.min(from.x, e.clientX) - r.left, Math.min(from.y, e.clientY) - r.top];
                const { x, y } = spotAt({ x: 0.5, y: 0.5 }, { left, top, width, height: 1.15 * TEXT_SIZE * r.height }, r.width, r.height);
                placeText(x, y, width / r.width);
              }}
            >
              {boxDraft && <span className="preview__box-draft" style={{ left: `calc(${boxDraft.left}px * var(--unscale, 1))`, top: `calc(${boxDraft.top}px * var(--unscale, 1))`, width: boxDraft.width, height: boxDraft.height }} />}
            </div>
          )}
          {painting && <PaintSurface painting={painting} project={project} width={frame.width} height={frame.height} onLive={setLive} />}
          {selecting ? (
            <SelectSurface selecting={selecting} width={frame.width} height={frame.height} />
          ) : (
            selection && <SelectionOutline selection={selection} width={frame.width} height={frame.height} />
          )}
          {live && live.clipId === null && <LiveCanvas canvas={live.canvas} className="preview__paint-live" />}
          {pictures.some((c) => {
            // A link with nothing playable, or whose preview failed, would otherwise just be black.
            const source = mediaOf(c)?.source;
            return mediaTime(c) !== null && source && !source.local && (!source.previewUrl || failed.has(source.previewUrl));
          }) && (
            <span className="preview__loading">
              <span className="preview__failed">
                This video can't play here until it's downloaded.{" "}
                {downloadHere ?? "Its download button is under In this project."}
              </span>
            </span>
          )}
          <SharedFilters now={project.clips.some((c) => c.look || c.adjust || c.effect || c.transition || c.anim || c.behind)} />
          <AdjustFilters clips={project.clips} />
          {still && <StyleFilters clips={project.clips} height={stageRef.current?.clientHeight ?? frame.height} />}
          <KeyFilters clips={project.clips} />
          {viewingMaskClip && <div style={{ position: "absolute", inset: 0, background: "#000", zIndex: 99990, pointerEvents: "none" }} aria-hidden="true" />}
          {/* Smart guides: what the moved layer lined up on, one screen pixel wide whatever the zoom. */}
          {smartLine?.x !== undefined && <span className="preview__smart is-x" style={{ left: `${smartLine.x * 100}%`, width: smartLine.px }} aria-hidden="true" />}
          {smartLine?.y !== undefined && <span className="preview__smart is-y" style={{ top: `${smartLine.y * 100}%`, height: smartLine.px }} aria-hidden="true" />}
          {swapTo && (
            <span
              className="preview__swap"
              style={{ left: `${swapTo.left * 100}%`, top: `${swapTo.top * 100}%`, width: `${swapTo.width * 100}%`, height: `${swapTo.height * 100}%`, borderWidth: swapTo.px * 3 }}
              aria-hidden="true"
            />
          )}
          {split &&
            !playback.playing &&
            split.boxes.map(
              (b, i) =>
                !split.filled[i] && (
                  <span key={i} className="preview__box" style={{ left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}>
                    <button
                      type="button"
                      className="btn btn--icon"
                      aria-label={`Add a video to box ${i + 1}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        const r = e.currentTarget.getBoundingClientRect();
                        split.onAdd(i, r.left, r.bottom + 4);
                      }}
                    >
                      <Icon name="plus" size={18} />
                    </button>
                  </span>
                ),
            )}
          {/* The angle while turning, beside the pointer (on the page itself: the zoomed stage would scale it). */}
          {turning && createPortal(<span className="preview__turning mono" style={{ left: turning.x + 14, top: turning.y + 14 }}>{turning.angle}°</span>, document.body)}
          <div
            className="preview__pictures"
            style={viewingMaskClip ? undefined : { background: over.length ? "none" : undefined, filter: still ? blocks.filter : solid(blocks.filter), transform: [blocks.transform, blocks.mirror && "scaleX(-1)"].filter(Boolean).join(" ") || undefined }}
          >
          {/tear-|kaleido-|lens-/.test(blocks.filter ?? "") && <FxDefs markup={tearDefs(blocks.filter) + splitDefs(blocks.filter)} />}
          {over.length > 0 && <LutGround steps={over} />}
          {pictures.map((own) => {
            // Painted past its edges: as big as its live pixels.
            const clip = live?.place && live.clipId === own.id ? { ...own, ...live.place } : own;
            const media = mediaOf(clip);
            const reversed = reversedUrl(clip);
            // The picture plays from: its reversed copy, its steadied or enhanced copy (sound still its own), or the file.
            const copy = copyOf(clip);
            // A heavy video plays from its small copy.
            const pictureUrl = reversed ?? copy?.url ?? (media && playUrl(media.source));
            const canPlay = Boolean(reversed || (media?.source.previewUrl && !failed.has(media.source.previewUrl)));
            const poster = media?.source.thumbnail && !media.source.thumbnail.includes("#t=") ? media.source.thumbnail : undefined;
            if (!media || (!canPlay && !poster)) return null;
            const t = playTime(clip);
            // The copy's time (it starts partway into the file); its own sound plays with it.
            const shift = !reversed && copy ? copy.from : 0;
            const cue = playCue(clip);
            const voiced = voicedUrl(clip);
            // `cue` and playing: one whose turn comes soon waits on its first frame, with the filters over it on already.
            const of = [media, pictureUrl, canPlay, voiced, cue, cue !== undefined && running, over, trailOver];
            const kept = t === null ? parked.current.get(clip) : undefined;
            if (kept?.of.every((v, i) => v === of[i])) return kept.layer;
            const m = mix(clip);
            const separateSound = !reversed && Boolean(media.source.previewAudioUrl || voiced);
            const isSelected = clip.id === selectedId && t !== null;
            // Its animation at this moment; picked and paused it shows as set, so it can be placed (as a text does).
            const pose = !clip.anim || still || t === null || (isSelected && !playing) ? undefined : motionAt(clipMotion(clip), time - clip.start, "");
            const rate = playback.speed * speedAt(clip, time);
            const layer = (
              <PictureLayer
                key={clip.id}
                z={stack?.get(clip.id)}
                clip={clip}
                time={time}
                playing={playing}
                opaque={Boolean(mediaOf(clip)?.hasVideo && !mediaOf(clip)?.source.image)}
                stageAspect={stageAspect}
                stageWidth={stageRef.current?.clientWidth ?? frame.width}
                visible={t !== null && !trackHidden(clip)}
                opacity={t === null ? 0 : m.picture * (clip.opacity ?? 1) * ownFill(clip)}
                pose={pose}
                white={t === null ? 0 : m.white}
                shift={t === null ? 0 : m.shift}
                lift={t === null ? 0 : m.lift}
                zoom={t === null ? 1 : m.zoom}
                turn={t === null ? 0 : m.turn}
                reveal={t === null ? "" : m.reveal}
                scaleX={t === null ? 1 : (m.scaleX ?? 1)}
                transFilter={t === null ? "" : (m.filter ?? "")}
                selected={isSelected || (t !== null && picks.includes(clip.id))}
                framed={Boolean(frameOn) && isSelected}
                poster={poster}
                behind={behindOf(project, clip)}
                behindSrc={behindPicture(project, clip)?.source.previewUrl}
                over={over}
                trailOver={trailOver && effectStrength(trailOver)}
                soon={cue !== undefined}
                mask={still ? maskStyle(clip) : undefined}
                maskFrame={editMask && isSelected && !still && maskParams(clip) ? (W, H) => <MaskFrame mask={maskParams(clip)!} W={W} H={H} onStart={(handle) => beginMaskGesture(clip, handle)} /> : undefined}
                viewingMask={viewingMaskClip?.id === clip.id}
                clipTo={clipTo(clip)}
                drawnFrom={still && media.source.image && media.source.local ? (live?.clipId === clip.id ? live.canvas : media.source.url) : undefined}
                faceMarks={faceMarks?.clipId === clip.id ? faceMarks : undefined}
                onPointerDown={beginGesture(clip, "move")}
                onContextMenu={openItemMenu(clip)}
                handles={isSelected && !still && !clip.cell && !(editMask && maskParams(clip)) ? handles(clip) : null}
              >
                {(onShape, style, onReady, onLoadedMetadata) =>
                  media.source.image ? (
                    <>
                      {media.source.animated && canPlay ? (
                        <GifLayer
                          src={media.source.previewUrl}
                          time={still ? 0 : time - clip.start}
                          className={clip.mirror ? "preview__video is-mirrored" : "preview__video"}
                          style={live?.clipId === clip.id ? { ...style, visibility: "hidden" } : style}
                          onError={onMediaFailed(media.source.previewUrl)}
                          onShape={onShape}
                          onReady={() => {
                            onReady();
                            setLive((l) => (l?.clipId === clip.id && l.settled ? null : l));
                          }}
                        />
                      ) : (
                        <img
                          src={(canPlay ? media.source.previewUrl : poster) || poster}
                          // Craftora's own addresses answer with CORS: asking for it lets Remove a colour → Pick read the photo.
                          crossOrigin={((canPlay ? media.source.previewUrl : poster) || poster)?.startsWith(CRAFTORA_MEDIA) ? "anonymous" : undefined}
                          alt=""
                          className={clip.mirror ? "preview__video is-mirrored" : "preview__video"}
                          style={live?.clipId === clip.id ? { ...style, visibility: "hidden" } : style}
                          draggable={false}
                          onError={() => {
                            if (canPlay) fail(media.source.previewUrl);
                          }}
                          onLoad={(e) => {
                            onShape(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                            onReady();
                            // The painted photo is in: its canvas can go.
                            setLive((l) => (l?.clipId === clip.id && l.settled ? null : l));
                          }}
                        />
                      )}
                      {/* After the photo: LutPicture takes the last one there. */}
                      {live?.clipId === clip.id && <LiveCanvas canvas={live.canvas} className={clip.mirror ? "preview__video is-mirrored" : "preview__video"} style={style} />}
                    </>
                  ) : (
                  <>
                    {canPlay && (
                      <SyncedMedia
                        kind="video"
                        src={pictureUrl!}
                        time={t === null ? null : onFrame(t - shift)}
                        cue={cue === undefined ? undefined : cue - shift}
                        playing={running}
                        volume={clip.volume * m.sound * level}
                        muted={muted || trackMuted(clip) || separateSound}
                        rate={rate}
                        reverse={clip.reverse && !reversed}
                        // A reversed copy has its voice made in already.
                        voice={reversed ? undefined : liveVoice(clip)}
                        pitch={reversed ? undefined : livePitch(clip)}
                        onLoading={onMediaLoading(`${clip.id}:video`)}
                        onFailed={onMediaFailed(pictureUrl!)}
                        className={clip.mirror ? "preview__video is-mirrored" : "preview__video"}
                        style={style}
                        onLoadedMetadata={onLoadedMetadata}
                        onReady={onReady}
                      />
                    )}
                    {separateSound && (
                      <SyncedMedia
                        kind="audio"
                        src={voiced ?? media.source.previewAudioUrl!}
                        time={t}
                        cue={cueOf(clip)}
                        playing={running}
                        volume={clip.volume * m.sound * level}
                        muted={muted || trackMuted(clip)}
                        rate={rate}
                        reverse={clip.reverse}
                        voice={voiced ? undefined : liveVoice(clip)}
                        pitch={voiced ? undefined : livePitch(clip)}
                        onLoading={onMediaLoading(`${clip.id}:audio`)}
                      />
                    )}
                  </>
                  )
                }
              </PictureLayer>
            );
            if (t === null) parked.current.set(clip, { of, layer });
            return layer;
          })}
          <FxLayers layers={blocks.layers} />
          </div>
          {blocks.bars > 0 && (
            <>
              <span className="preview__bar is-top" style={{ height: `${blocks.bars * 100}%` }} aria-hidden="true" />
              <span className="preview__bar is-bottom" style={{ height: `${blocks.bars * 100}%` }} aria-hidden="true" />
            </>
          )}
          {sounds.map((clip) => {
            const media = mediaOf(clip);
            const voiced = voicedUrl(clip);
            const reversed = reversedUrl(clip);
            const src = reversed || voiced || media?.source.previewAudioUrl || (media && playUrl(media.source));
            if (!src || failed.has(src)) return null;
            return (
              <SyncedMedia
                key={clip.id}
                kind="audio"
                src={src}
                time={playTime(clip)}
                cue={playCue(clip)}
                playing={running}
                volume={clip.volume * mix(clip).sound * level}
                muted={muted || trackMuted(clip)}
                rate={playback.speed * speedAt(clip, time)}
                reverse={clip.reverse && !reversed}
                voice={voiced || reversed ? undefined : liveVoice(clip)}
                pitch={voiced || reversed ? undefined : livePitch(clip)}
                onLoading={onMediaLoading(`${clip.id}:audio`)}
                onFailed={onMediaFailed(src)}
              />
            );
          })}
          {adjustments.length > 0 && <AdjustmentFilters clips={adjustments} />}
          {/* Clipped text, shapes and adjustment layers (a clipped photo's mask is its PictureLayer's own). */}
          {clipBases.size > 0 && (
            <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
              {project.clips
                .filter((c) => clipBases.has(c.id) && !showsPicture(project, c))
                .map((c) => {
                  const k = (stageRef.current?.clientWidth ?? frame.width) / picW;
                  // Text: in its letters' box (the span its mask is on), turned with it; the others cover the stage.
                  const place = isText(c) ? layerPlace(c, picW, picH, 1) : undefined;
                  const local = place && boxFrame(place.left * k, place.top * k, place.width * k, place.height * k, place.angle);
                  const to = clipTo(c)!;
                  return <ClipMask key={c.id} id={to.id} alpha={to.alpha} W={picW} H={picH} k={k} local={local} />;
                })}
            </svg>
          )}
          {adjustments.map((clip) =>
            viewingMaskClip?.id === clip.id ? (
              <img key={clip.id} src={clip.mask} alt="" className="preview__adjust" style={{ zIndex: 99991 }} draggable={false} />
            ) : (
              <div
                key={clip.id}
                className="preview__adjust"
                aria-hidden="true"
                style={{
                  zIndex: stack?.get(clip.id),
                  backdropFilter: `url(#adj-${clip.id})`,
                  // Its blend mode is inside the filter (adjustmentFilter).
                  opacity: (clip.opacity ?? 1) * (clip.fillOpacity ?? 1),
                  ...(clipBases.has(clip.id) ? clipMaskStyle(`clip-${clip.id}`, maskStyle(clip)) : maskStyle(clip)),
                }}
              />
            ),
          )}
          {overlays.filter(active).map((clip) => {
            const isSelected = clip.id === selectedId;
            const viewingMask = viewingMaskClip?.id === clip.id;
            const moves = isMoving(clip);
            const laid = laidSize(clip, playing);
            const m = mix(clip);
            const sw = stageRef.current?.clientWidth ?? frame.width;
            const transTransform =
              [
                (m.shift !== 0 || m.lift !== 0) && `translate(${m.shift * sw}px, ${(m.lift * sw) / stageAspect}px)`,
                m.turn !== 0 && `rotate(${m.turn}deg)`,
                m.zoom !== 1 && `scale(${m.zoom})`,
                (m.scaleX ?? 1) !== 1 && `scaleX(${m.scaleX})`,
              ]
                .filter(Boolean)
                .join(" ") || undefined;
            if (isShape(clip)) {
              return (
                <ShapeLayer
                  key={clip.id}
                  z={stack?.get(clip.id)}
                  clip={clip}
                  // Drawn at the size shown, so an outline is as thick against the picture as in the export.
                  frame={{ ...frame, width: sw, height: stageRef.current?.clientHeight ?? frame.height }}
                  opacity={m.picture * ownFill(clip)}
                  transFilter={m.filter}
                  transTransform={transTransform}
                  reveal={m.reveal}
                  selected={isSelected || picks.includes(clip.id)}
                  framed={Boolean(frameOn) && isSelected}
                  still={Boolean(still)}
                  viewingMask={viewingMask}
                  clipId={clipBases.has(clip.id) ? `clip-${clip.id}` : undefined}
                  onPointerDown={beginGesture(clip, "move")}
                  onContextMenu={openItemMenu(clip)}
                  handles={isSelected && !still ? handles(clip) : null}
                />
              );
            }
            // Its animation at this moment, as the export draws it (textMotion.ts). Picked and paused, it shows as set: a
            // text added at the playhead would otherwise sit at its own first moment, invisible, and couldn't be dragged.
            const lines = layerText({ ...clip, size: largestSize(clip) }, frame.width, frame.height);
            // A caption's lit word hides nothing: it stays lit then, so its look can be picked.
            const anim = !isSelected || playing ? clip.anim : clip.anim?.in?.kind === "lit" ? { in: { kind: "lit" as const, length: 1 } } : undefined;
            const pose = motionAt(textMotion({ ...clip, anim }, lines), time - clip.start, lines);
            // Video text: just the glow (its shadow or outline is Preview.css's; project.rs `draw_text` draws the same).
            // Bent (Image editor): its pieces where the saved picture draws them (textPicture.ts `textLayout`), in ems.
            const bent = still && clip.bend ? textLayout({ ...clip, text: pose.text }, frame.width, frame.height) : undefined;
            const em = (px: number) => `${px / (bent?.size || 1)}em`;
            // Typed into while bent: the picked letters tinted and the cursor on the curve, turned with its letter.
            const typedOn = typing === clip.id && bent?.pieces ? [caretAmong(clip.text ?? "", pose.text, typeSel[0]), caretAmong(clip.text ?? "", pose.text, typeSel[1])] : null;
            const piece = (p: { x: number; width: number; y: number; angle: number }) => ({ left: em(p.x - p.width / 2), top: em(p.y - bent!.baseline), transformOrigin: `${em(p.width / 2)} ${em(bent!.baseline)}`, rotate: `${p.angle}rad` });
            const caret = (() => {
              if (!bent?.pieces || !typedOn || typedOn[0].before !== typedOn[1].before) return null;
              // At a line's end (or the text's): after the letter before it; else before the next one.
              const { before, lineEnd } = typedOn[0];
              const after = lineEnd || before >= bent.pieces.length;
              const p = bent.pieces[after ? before - 1 : before];
              return p ? <span key="caret" className={after ? "preview__caret is-after" : "preview__caret"} style={{ ...piece(p), width: em(p.width), height: em(bent.lineHeight) }} aria-hidden="true" /> : null;
            })();
            const words = bent?.pieces
              ? [
                  ...bent.pieces.map((p, i) => (
                    <span key={i} className={typedOn && i >= typedOn[0].before && i < typedOn[1].before ? "preview__piece is-picked" : "preview__piece"} style={piece(p)}>
                      {p.text}
                    </span>
                  )),
                  caret,
                ]
              : <SaidWords text={pose.text} clip={clip} word={pose.lit} />;
            const shadows = still ? textShadowFilter(clip, Boolean(bent)) : clip.glow ? `drop-shadow(0 0 ${clip.glow}em ${clip.glowColor ?? "#ffffff"})` : undefined;
            const clipped = clipBases.has(clip.id) && !viewingMask;
            const letters =
              shadows || viewingMask || (still && maskOn(clip)) ? (
                <span style={{ display: "block", visibility: viewingMask ? "hidden" : undefined, filter: shadows || undefined, ...(still && maskStyle(clip)) }}>{words}</span>
              ) : (
                words
              );
            return (
              <div
                key={clip.id}
                className={textClass(clip, isSelected || picks.includes(clip.id), Boolean(frameOn) && isSelected)}
                data-clip={clip.id}
                data-moves={moves ? clip.id : undefined}
                data-laid={moves ? laid : undefined}
                style={{
                  ...(moves
                    ? movingBox(clip, laid, pose.dx + (clip.pastX ?? 0), pose.dy + (clip.pastY ?? 0), pose.scale)
                    : {
                        left: cssAt(clip.x, pose.dx + (clip.pastX ?? 0), "cqw"),
                        top: cssAt(clip.y, pose.dy + (clip.pastY ?? 0), "cqh"),
                        translate: `${-clip.x * 100}% ${-clip.y * 100}%`,
                        scale: pose.scale,
                        rotate: clip.rotate ? `${clip.rotate}deg` : undefined,
                      }),
                  // Its animation's turn inside a transition's move, so that one still goes straight across the frame.
                  transform: [transTransform, pose.turn !== 0 && `rotate(${pose.turn}deg)`].filter(Boolean).join(" ") || undefined,
                  fontSize: `${laid * 100}cqh`,
                  color: clip.color,
                  opacity: viewingMask ? 1 : m.picture * pose.alpha * (clip.opacity ?? 1) * ownFill(clip),
                  // The Image editor's layer blend mode (lib/compose.ts draws the same with globalCompositeOperation).
                  mixBlendMode: viewingMask ? undefined : clip.blend,
                  // Typed into: over the Text tool's surface, so clicks in it move the caret.
                  zIndex: viewingMask ? 99991 : typing === clip.id ? 100001 : stack?.get(clip.id),
                  pointerEvents: clipped && !isSelected && !picks.includes(clip.id) ? "none" : undefined,
                  filter: viewingMask ? undefined : [!clipped && styled(clip), m.filter].filter(Boolean).join(" ") || undefined,
                  ...revealStyle(m.reveal),
                  ...textFont(clip),
                  // The Image editor's own (textPicture.ts draws them into the saved picture).
                  ...(still && { textShadow: shadows || viewingMask ? "none" : undefined, letterSpacing: clip.spacing ? `${clip.spacing}em` : undefined }),
                  ...(bent && { width: em(bent.width), height: em(bent.height) }),
                  // A text box: as wide as the box, its lines centred in it (textPicture.ts `textLayout` draws it so).
                  ...(still && clip.wrap && !bent && { width: `${clip.wrap * 100}cqw` }),
                  // Its paragraph (textPicture.ts lines them up and spaces them the same).
                  ...(still && { textAlign: clip.align, lineHeight: clip.leading }),
                  ...(viewingMask && { background: "transparent", boxShadow: "none" }),
                }}
                onPointerDown={beginGesture(clip, "move")}
                onContextMenu={openItemMenu(clip)}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={still && !isLocked(clip) ? () => startTyping(clip.id) : undefined}
              >
                {/* Softness and glow on the letters only: not the box edge or the selection outline; its mask likewise. */}
                {/* Clipped: its style and letters kept where its base has pixels (compose.ts clips the styled layer too). */}
                {typing === clip.id && (
                  <TypeOn
                    text={clip.text ?? ""}
                    at={typeAt.current}
                    box={Boolean(clip.wrap)}
                    bent={Boolean(bent)}
                    onText={(text) => api.editLive({ type: "updateClip", clipId: clip.id, patch: { text, ...keepBoxTop(clip, text) } })}
                    onDone={(text) => doneTyping(clip, text)}
                    onCaret={(start, end) => setTypeSel((s) => (s[0] === start && s[1] === end ? s : [start, end]))}
                  />
                )}
                {typing === clip.id && !bent ? null : clipped ? (
                  <span style={{ display: "block", filter: styled(clip), ...clipMaskStyle(`clip-${clip.id}`) }}>{letters}</span>
                ) : (
                  letters
                )}
                {viewingMask && clip.mask && (
                  <img
                    src={clip.mask}
                    alt=""
                    draggable={false}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", background: "#000", pointerEvents: "none" }}
                  />
                )}
                {isSelected && !still && handles(clip)}
              </div>
            );
          })}
          {shownCaptions.filter(active).map((clip) => (
            <div
              key={clip.id}
              className={textClass(clip, selectedId === SHOWN_CAPTIONS)}
              title="Captions: drag to move them all, drag a corner to resize"
              style={{
                left: `${clip.x * 100}%`,
                top: `${clip.y * 100}%`,
                translate: `${-clip.x * 100}% ${-clip.y * 100}%`,
                fontSize: `${clip.size * 100}cqh`,
                color: clip.color,
                ...textFont(clip),
              }}
              onPointerDown={beginGesture(clip, "move")}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Its words as they're said, when the captions show them so (actions.ts `sayingAnim`). */}
              {(() => {
                const lines = textLines(clip.text ?? "", clip.size, frame, clip.font);
                const said = motionAt(textMotion(clip, lines), time - clip.start, lines);
                return <SaidWords text={said.text} clip={clip} word={said.lit} />;
              })()}
              {selectedId === SHOWN_CAPTIONS && handles(clip)}
            </div>
          ))}
        </div>
        {frameOn && selected && (
          <div ref={frameRef} className={frameOn.outlined ? "preview__frame is-outlined" : "preview__frame"}>
            {handles(selected)}
            {/* Over the grab spots: a light on the layer's edge is still caught. */}
            {light?.clipId === selected.id &&
              (() => {
                const f = selected.fx?.find((x) => x.id === light.fxId);
                // Moved here as a layer is dragged (`drag`): only the picture redraws until the pointer pauses or lets go.
                return f && <LightDot x={f.x ?? 0.5} y={f.y ?? 0.5} rotate={selected.rotate ?? 0} onStart={light.joined ? () => {} : api.checkpoint} onMove={(x, y) => drag(selected.id, { fx: selected.fx!.map((g) => (g.id === f.id ? { ...g, x, y } : g)) })} onEnd={settle} />;
              })()}
          </div>
        )}
        {nothingHere && duration > 0 && !still && <p className="preview__note">Nothing on the timeline here</p>}
        {levelShown && <p className="preview__level mono">Volume {Math.round(level * 100)}%</p>}
        {/* While a link stays slow, the message stays between its short waits. */}
        {playing && (playback.waiting || playback.slow) && (
          <p className="preview__waiting">
            {playback.slow && linkHere ? "Still loading from the website…" : "Loading…"}
            {playback.slow && downloadHere}
          </p>
        )}
      </div>

      <div className="preview__transport" hidden={Boolean(still)} onClick={(e) => e.stopPropagation()}>
        <div className="preview__left">
          <p className="preview__clock mono">
            <span className="preview__now">{formatTimecode(time)}</span>
            <span className="preview__total"> / {formatTimecode(duration)}</span>
          </p>
          <SoundMeter level={soundLevel} />
        </div>
        {/* Play alone in the middle, as in the popular editor (the arrow keys step a frame). */}
        <div className="preview__buttons">
          <button type="button" className="preview__play" aria-label={playing ? "Pause" : "Play"} onClick={playback.toggle} disabled={duration <= 0}>
            <Icon name={playing ? "pause" : "play"} size={17} />
          </button>
        </div>
        <div className="preview__right">
          <label htmlFor="speed" className="sr-only">
            Playback speed
          </label>
          <Select
            id="speed"
            className="mono"
            value={String(playback.speed)}
            options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))}
            onChange={(s) => playback.setSpeed(Number(s))}
          />
          {ratio && (
            <>
              <label htmlFor="preview-ratio" className="sr-only">
                Aspect ratio
              </label>
              <Select id="preview-ratio" className="mono" title="Aspect ratio: the frame's shape" value={ratio.value} options={RATIOS} onChange={ratio.onChange} />
            </>
          )}
          {quality && (
            <>
              <label htmlFor="preview-quality" className="sr-only">
                Preview quality
              </label>
              <Select
                id="preview-quality"
                className="mono"
                title="Preview quality (exports use the quality picked in Export)"
                value={String(quality.height ?? "")}
                options={[{ value: "", label: "Best" }, ...quality.heights.map((h) => ({ value: String(h), label: `${h}p` }))]}
                onChange={(h) => quality.onChange(h ? Number(h) : undefined)}
              />
            </>
          )}
          {onSnapshot && (
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Save snapshot of current frame"
              title="Snapshot: save this frame as a PNG and add it to Media"
              disabled={nothingHere || snapping}
              onClick={() => void takeSnapshot()}
            >
              <Icon name="camera" />
            </button>
          )}
          {/* Only the percent fits in this bar: the whole status shows in Running now and Transcript. */}
          {captionStatus && /\d+%$/.test(captionStatus) && (
            <span className="preview__cc-status" title={captionStatus}>
              {/\d+%$/.exec(captionStatus)?.[0]}
            </span>
          )}
          {!hasCaptions && !captionStatus && onMakeCaptions && (
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Make captions from the sound"
              title="No captions yet: click to make them from the sound"
              onClick={() => {
                onMakeCaptions();
                if (!showCaptions) onToggleCaptions();
              }}
            >
              <Icon name="captionsOff" />
            </button>
          )}
          {(hasCaptions || captionStatus) && (
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Captions"
              aria-pressed={showCaptions}
              title={showCaptions ? "Captions on: click to hide them" : "Captions off: click to show them"}
              onClick={onToggleCaptions}
            >
              <Icon name={showCaptions ? "captions" : "captionsOff"} />
            </button>
          )}
          {hasCaptions && showCaptions && (
            <>
              <label htmlFor="caption-place" className="sr-only">
                Where captions appear
              </label>
              <Select<string>
                id="caption-place"
                title="Where captions appear"
                value={captionPlace}
                options={[
                  ...CAPTION_PLACES.map(({ place, label }) => ({ value: place as string, label })),
                  ...(captionPlace === "custom" ? [{ value: "custom", label: "Custom", disabled: true }] : []),
                ]}
                onChange={(place) => {
                  const preset = CAPTION_PLACES.find((p) => p.place === place);
                  if (preset) api.edit({ type: "layoutCaptions", patch: { x: 0.5, y: preset.y } });
                }}
              />
            </>
          )}
          <button type="button" className="btn btn--icon" aria-label={muted ? "Unmute" : "Mute"} aria-pressed={muted} onClick={() => setMuted((m) => !m)}>
            <Icon name={muted || level === 0 ? "volumeOff" : "volume"} />
          </button>
          <button
            type="button"
            className="btn btn--icon"
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            title={fullscreen ? "Exit full screen (Esc)" : "Full screen (F)"}
            onClick={toggleFullscreen}
          >
            <Icon name={fullscreen ? "minimize" : "maximize"} />
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Exposure, Highlights, Shadows and Sharpen (Edit → Adjust), for each value a clip uses (effects.ts `stepsFilter` points
 * at them): the tone curve sampled at 33 points (straight lines between, within 1/255 of the export's curve), Sharpen as
 * the export's 3×3 kernel. Sharpen works on the preview's own pixels, fewer than the video's, so it looks a little
 * coarser here than in the export.
 */
/**
 * Remove a colour → Pick: a crosshair over the stage; a click on the clip's picture reads the colour there (5 × 5 pixels
 * of the frame the preview shows, averaged, so noise doesn't decide it). Escape or a click beside the picture cancels.
 */
function ColourPicker({ stage, picking }: { stage: RefObject<HTMLDivElement | null>; picking: NonNullable<PreviewProps["picking"]> }) {
  const { clipId, onPicked, onCancel } = picking;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const pick = (e: ReactMouseEvent) => {
    e.stopPropagation();
    const el = stage.current?.querySelector<HTMLVideoElement | HTMLImageElement>(`[data-clip="${CSS.escape(clipId)}"] :is(video, img)`);
    if (!el) return onCancel();
    const r = el.getBoundingClientRect();
    const mirrored = el.classList.contains("is-mirrored");
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return onCancel();
    const [w, h] = el instanceof HTMLVideoElement ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight];
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 5;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!w || !h || !ctx) return onCancel(true);
    try {
      ctx.drawImage(el, (mirrored ? 1 - fx : fx) * w - 2, fy * h - 2, 5, 5, 0, 0, 5, 5);
      const d = ctx.getImageData(0, 0, 5, 5).data;
      const avg = [0, 1, 2].map((c) => Math.round(Array.from({ length: 25 }, (_, i) => d[i * 4 + c]).reduce((a, b) => a + b) / 25));
      onPicked(`#${avg.map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    } catch {
      // A video from another site the preview may show but not read.
      onCancel(true);
    }
  };
  return (
    <div className="preview__picker" onClick={pick} onPointerDown={(e) => e.stopPropagation()} role="button" aria-label="Click the colour to remove">
      <span className="preview__picker-hint">Click the colour to remove · Esc to cancel</span>
    </div>
  );
}

/** Remove a colour: one filter per keyed clip, `key-<clip id>`, effects.ts `keyLine` drawn as the export draws it. */
function KeyFilters({ clips }: { clips: Clip[] }) {
  const keyed = clips.flatMap((c) => {
    const line = c.chroma && keyLine(c.chroma);
    return line ? [{ id: c.id, line }] : [];
  });
  if (!keyed.length) return null;
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      {keyed.map(({ id, line: [r, g, b, edge, width] }) => (
        <filter key={id} id={`key-${id}`} colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values={`1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 ${r} ${g} ${b} 0 0.5`} />
          <feComponentTransfer>
            <feFuncA type="linear" slope={-1 / width} intercept={edge / width} />
          </feComponentTransfer>
        </filter>
      ))}
    </svg>
  );
}

/** Image editor layer styles (lib/layerStyle.ts), sized for the stage as it's shown. */
function StyleFilters({ clips, height }: { clips: Clip[]; height: number }) {
  // A text or photo is turned by CSS after its filter; a shape is drawn turned.
  const markup = clips
    .filter((c) => hasStyle(c.style))
    .map((c) => styleFilter(`style-${c.id}`, c.style!, height, c.fillOpacity ?? 1, undefined, c.shape ? 0 : c.mediaId ? (c.angle ?? 0) : (c.rotate ?? 0)))
    .join("");
  return markup ? <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} /> : null;
}

/** A layer's style filter (it draws the layer's Fill itself), or none. */
const styled = (clip: Clip) => (hasStyle(clip.style) ? `url(#style-${clip.id})` : undefined);
/** The Fill a layer's opacity carries: none when its style filter draws it. */
const ownFill = (clip: Clip) => (hasStyle(clip.style) ? 1 : (clip.fillOpacity ?? 1));

/** Each adjustment layer's filter (adjustments.ts), that its `backdrop-filter` points at. */
function AdjustmentFilters({ clips }: { clips: Clip[] }) {
  const key = clips.map((c) => `${c.id}:${c.blend ?? ""}:${JSON.stringify(c.adjustment)}`).join("|");
  const markup = useMemo(() => clips.map((c) => adjustmentFilter(`adj-${c.id}`, c.adjustment!, c.blend)).join(""), [key]);
  return <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}

function AdjustFilters({ clips }: { clips: Clip[] }) {
  // A filter's own steps too (the Image editor's presets: HDR's shadows and sharpen, Poster's posterize).
  const adjustKey = clips.map((c) => `${c.look ?? ""}:${c.lookAmount ?? 1}:${c.adjust ? JSON.stringify(c.adjust) : ""}`).join("|");
  const markup = useMemo(() => stepDefs(clips.flatMap(colourSteps)), [adjustKey]);
  if (!markup) return null;
  return <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}

/** A clip or block without its colour steps, for when they're drawn elsewhere (`LutPicture`). */
const plainColours = (c: Clip): Clip => ({ ...c, look: undefined, adjust: undefined });

/** The black (or `colour`) behind the pictures under a LUT block, as the block changes it too. */
function LutGround({ steps, colour = "#000" }: { steps: LookStep[]; colour?: string }) {
  const last = lastLut(steps);
  const drawn = useMemo(() => steps.slice(0, last + 1), [steps, last]);
  const [shown, setShown] = useState(false);
  const ground = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ground.current!.getContext("2d")!;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    ground.current!.dispatchEvent(new Event("drawn")); // for LutPicture
  }, [colour]);
  const fill: CSSProperties = { inset: 0, width: "100%", height: "100%" };
  return (
    <div style={{ position: "absolute", inset: 0, filter: stepsFilter(shown ? steps.slice(last + 1) : steps) }} aria-hidden="true">
      <canvas ref={ground} width={1} height={1} className="preview__video" style={fill} />
      <LutPicture steps={drawn} width={1} className="preview__video" style={fill} onDrawn={setShown} />
    </div>
  );
}

/** A transition's `reveal` string as CSS: a gradient is a mask, anything else is a clip-path. */
const revealStyle = (reveal?: string): CSSProperties =>
  !reveal ? {} : reveal.includes("gradient") ? { maskImage: reveal, WebkitMaskImage: reveal } : { clipPath: reveal };

/**
 * Warmth (Edit → Adjust), RGB split, Duotone, Neon edges and Dissolve have no CSS filter function: SVG filters for each
 * value, that the colour steps and transitions point at (effects.ts `stepsFilter`, `blocksStyle`; model.ts
 * `transitionMix`). In sRGB like the CSS functions and the export; hidden by size, not `display: none` (that would
 * switch the filters off).
 */
/** A blur fades out at its picture's edges, where the export's doesn't: made solid again after it, on a picture that's solid. */
const solid = (filter: string | undefined) => (filter?.includes("blur(") ? `${filter} url(#solid)` : filter);
const WARMTH_FILTERS: ReactNode[] = [
  <filter key="solid" id="solid" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
    <feComponentTransfer>
      <feFuncA type="linear" slope={0} intercept={1} />
    </feComponentTransfer>
  </filter>,
  Array.from({ length: 201 }, (_, i) => i - 100).map((w) => (
    <filter key={w} id={`warmth-${w}`} colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values={warmthMatrix(w / 100)} />
    </filter>
  )),
  /* Tint (Image editor, Adjust), green to magenta, the same way. */
  Array.from({ length: 201 }, (_, i) => i - 100).map((t) => (
    <filter key={`tint-${t}`} id={`tint-${t}`} colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values={tintMatrix(t / 100)} />
    </filter>
  )),
  /* RGB split, by Strength 0–100: red moved left and blue right by a share of the picture's own width (the export's
      rgbashift), green kept, added back together. The strip each one leaves at the picture's edge keeps its own (r0, b0). */
  Array.from({ length: 101 }, (_, k) => {
    const dx = (RGB_SHARE * k) / 50;
    return (
      <filter key={`rgb-${k}`} id={`rgb-${k}`} colorInterpolationFilters="sRGB" primitiveUnits="objectBoundingBox">
        <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="r" />
        <feOffset in="r" dx={-dx} result="r1" />
        <feOffset in="r" x={0.995 - dx} width={0.005 + dx} result="r0" />
        <feMerge result="red">
          <feMergeNode in="r0" />
          <feMergeNode in="r1" />
        </feMerge>
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="green" />
        <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="b" />
        <feOffset in="b" dx={dx} result="b1" />
        <feOffset in="b" x={0} width={0.005 + dx} result="b0" />
        <feMerge result="blue">
          <feMergeNode in="b0" />
          <feMergeNode in="b1" />
        </feMerge>
        <feComposite in="red" in2="green" operator="arithmetic" k2={1} k3={1} result="rg" />
        <feComposite in="rg" in2="blue" operator="arithmetic" k2={1} k3={1} />
      </filter>
    );
  }),
  Array.from({ length: 101 }, (_, k) => (
    <filter key={`duotone-${k}`} id={`duotone-${k}`} colorInterpolationFilters="sRGB">
      <feColorMatrix type="matrix" values={duotoneMatrix(k / 50)} />
    </filter>
  )),
  Array.from({ length: 101 }, (_, k) => {
    const s = k / 50;
    return (
      <filter key={`neon-${k}`} id={`neon-${k}`} colorInterpolationFilters="sRGB">
        <feConvolveMatrix
          order={3}
          kernelMatrix={`${-s} ${-s} ${-s} ${-s} ${8 * s + Math.max(0, 1 - s)} ${-s} ${-s} ${-s} ${-s}`}
          divisor={1}
          preserveAlpha="true"
          edgeMode="duplicate"
        />
      </filter>
    );
  }),
  Array.from({ length: 51 }, (_, k) => (
    <filter key={`dissolve-${k}`} id={`dissolve-${k}`} colorInterpolationFilters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves={1} seed={1} result="n" />
      {/* Spread evenly from 0 to 1 (noise is mostly near the middle), so the picture comes in evenly too. */}
      <feComponentTransfer in="n" result="even">
        <feFuncA type="table" tableValues="0 0 0 0 0.001 0.004 0.027 0.084 0.177 0.31 0.5 0.693 0.828 0.911 0.972 0.996 1 1 1 1 1" />
      </feComponentTransfer>
      <feComponentTransfer in="even" result="m">
        <feFuncA type="linear" slope={20} intercept={(k / 50) * 21 - 20} />
      </feComponentTransfer>
      <feComposite in="SourceGraphic" in2="m" operator="in" />
    </filter>
  )),
  Array.from({ length: PIXEL_MAX }, (_, i) => {
    const r = i + 1;
    const b = 2 * r + 1;
    return (
      <filter key={`pixelate-${r}`} id={`pixelate-${r}`} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feFlood x={r} y={r} width={1} height={1} />
        <feComposite x={0} y={0} width={b} height={b} />
        <feTile result="t" />
        {/* The square's average as the export gives it, not the one pixel in its middle; solid again by the picture's edge. */}
        <feGaussianBlur in="SourceGraphic" stdDeviation={r / 2} />
        <feComponentTransfer result="average">
          <feFuncA type="linear" slope={1.05} />
        </feComponentTransfer>
        <feComposite in="average" in2="t" operator="in" />
        <feMorphology operator="dilate" radius={r} />
      </filter>
    );
  }),
  /* Halftone, by dot radius: Pixelate's cells (each one colour), then in each a dot of that colour on white, as wide
      as the cell is dark. The dot comes from a picture of one cell, see-through fading from its middle to its corners,
      repeated, kept where it's above the cell's lightness. Not a lighting filter or a blur: those came out stronger on
      screen than in the saved picture (drawn at the display's scale and rounded); a picture and see-through match. */
  Array.from({ length: HALFTONE_MAX }, (_, i) => {
    const r = i + 1;
    const b = 2 * r + 1;
    const cell = `<svg xmlns="http://www.w3.org/2000/svg" width="${b}" height="${b}"><radialGradient id="g" r="70.71%"><stop offset="0" stop-opacity="1"/><stop offset="1" stop-opacity="0"/></radialGradient><rect width="${b}" height="${b}" fill="url(#g)"/></svg>`;
    return (
      <filter key={`halftone-${r}`} id={`halftone-${r}`} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feFlood x={r} y={r} width={1} height={1} />
        <feComposite x={0} y={0} width={b} height={b} />
        <feTile result="t" />
        <feComposite in="SourceGraphic" in2="t" operator="in" />
        <feMorphology operator="dilate" radius={r} result="cells" />
        <feImage href={`data:image/svg+xml,${encodeURIComponent(cell)}`} x={0} y={0} width={b} height={b} preserveAspectRatio="none" />
        <feTile result="spot" />
        <feColorMatrix in="cells" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.2126 0.7152 0.0722 0 0" result="light" />
        <feComposite in="spot" in2="light" operator="arithmetic" k2={1} k3={-1} />
        <feComponentTransfer result="dot">
          <feFuncA type="linear" slope={40} intercept={0} />
        </feComponentTransfer>
        <feComposite in="cells" in2="dot" operator="in" result="dots" />
        <feFlood floodColor="white" result="paper" />
        <feMerge>
          <feMergeNode in="paper" />
          <feMergeNode in="dots" />
        </feMerge>
        <feComposite in2="SourceAlpha" operator="in" />
      </filter>
    );
  }),
];

/** `WARMTH_FILTERS`: with the first picture when a clip may use one (`now`), else after it, a group at a time while nothing else
 * happens. They're 4600 elements, most of the time it took to open an editor, and most projects use none. */
function SharedFilters({ now }: { now: boolean }) {
  const [drawn, setDrawn] = useState(0);
  const groups = now ? WARMTH_FILTERS.length : drawn;
  useEffect(() => {
    if (groups >= WARMTH_FILTERS.length) return;
    const id = requestIdleCallback(() => setDrawn(groups + 1), { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }, [groups]);
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      {WARMTH_FILTERS.slice(0, groups)}
    </svg>
  );
}

/** SVG filters made for what's on screen now, for the CSS filters that point at them. */
const FxDefs = ({ markup }: { markup: string }) => <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;

/** What an effect draws over the picture (effects.ts `blocksStyle`). */
const FxLayers = ({ layers }: { layers: FxLayer[] }) =>
  layers.map((layer, i) =>
    layer.burn ? (
      <BurnLight key={i} burn={layer.burn} />
    ) : (
      <span key={i} className="preview__fx-layer" style={{ background: layer.color, opacity: layer.opacity, mixBlendMode: layer.blend }} aria-hidden="true" />
    ),
  );

function BurnLight({ burn: [u, s, v] }: { burn: [number, number, number] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => ref.current!.getContext("2d")!.putImageData(new ImageData(filmBurn(u, s, v), ...BURN_SIZE), 0, 0), [u, s, v]);
  return <canvas ref={ref} width={BURN_SIZE[0]} height={BURN_SIZE[1]} className="preview__fx-layer" style={{ width: "100%", height: "100%", mixBlendMode: "screen" }} aria-hidden="true" />;
}

interface PictureLayerProps {
  clip: Clip;
  time: number;
  playing: boolean;
  stageAspect: number;
  stageWidth: number;
  visible: boolean;
  opacity: number;
  /** Its animation now (clipMotion.ts): moved, sized, turned and faded on its own, over what's behind it. */
  pose?: { alpha: number; dx: number; dy: number; scale: number; turn: number };
  /** 0–1: how white a flash transition makes it now. */
  white: number;
  /** Frame widths moved right by a slide transition (negative = left). */
  shift: number;
  /** Frame heights moved down by a slide transition (negative = up). */
  lift: number;
  /** Scale about the box centre from a zoom or spin transition (1 = none). */
  zoom: number;
  /** Degrees turned clockwise about the box centre by a spin transition (0 = none). */
  turn: number;
  /** CSS `clip-path` or mask for a wipe, circle, smooth or radial transition ("" = none). */
  reveal: string;
  /** Horizontal scale about the box centre from a squeeze transition (1 = none). */
  scaleX: number;
  /** CSS filter from a blur or dissolve transition ("" = none). */
  transFilter: string;
  selected: boolean;
  /** The Image editor's picked layer: the frame over it draws its white line (Preview `frameOn`). */
  framed?: boolean;
  poster?: string;
  /** Its picture has no see-through parts of its own (a video). */
  opaque: boolean;
  /** What fills the frame behind it (behind.ts `behindOf`), and that picture's address when it's one. */
  behind?: Behind;
  behindSrc?: string;
  /** The colour steps of the blocks over it, when one is a LUT. */
  over: LookStep[];
  /** A Motion blur block over it: its strength. */
  trailOver?: number;
  /** Its turn is coming: its first frame is made ready. */
  soon: boolean;
  /** The Image editor: its layer mask over the box's pixels (lib/mask.ts `maskStyle`), not over the selection frame. */
  mask?: CSSProperties;
  /** Video → Mask open on this clip: the mask's frame and handles over the box, given its layout size. */
  maskFrame?: (W: number, H: number) => ReactNode;
  /** The Image editor: show the mask greyscale alone in place of the layer's pixels. */
  viewingMask?: boolean;
  /** The Image editor: clipped to its base (lib/clipMask.tsx): its mask's id and the base's pixels on a W × H picture. */
  clipTo?: { id: string; alpha?: ClipAlpha; W: number; H: number };
  /** The Image editor: the photo's file on this PC (its canvas while it's painted on), for an effect stack the page draws itself (`DrawnPicture`). */
  drawnFrom?: string | HTMLCanvasElement;
  faceMarks?: PreviewProps["faceMarks"];
  onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
  handles: ReactNode;
  /** The Image editor: its place in the stack (Layers order), photos and text and shapes together. */
  z?: number;
  /** Renders the picture: a video or an image. It reports its pixel size and when it's ready. */
  children: (onShape: (width: number, height: number) => void, style: CSSProperties, onReady: () => void, onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => void) => ReactNode;
}

/**
 * One picture on the stage, placed like the export: fitted inside the frame, scaled by its
 * size, at its position. The crop is a window onto the video.
 */
function PictureLayer({ clip, opaque, time, playing, stageAspect, stageWidth, visible, opacity, pose, white, shift, lift, zoom, turn, reveal, scaleX, transFilter, selected, framed, poster, behind, behindSrc, over, trailOver, soon, mask, maskFrame, viewingMask, clipTo, drawnFrom, faceMarks, onPointerDown, onContextMenu, handles, z, children }: PictureLayerProps) {
  // With something behind it, its opacity, fades and transition go on the two together, as in the export, not on its box.
  const whole: CSSProperties[] = [{ display: "contents" }, { display: "contents" }];
  const flash = behind ? white : 0;
  if (behind) {
    const place: CSSProperties = { position: "absolute", inset: 0 };
    whole[0] = { ...place, isolation: "isolate", visibility: visible ? "visible" : "hidden", opacity, transform: `translate(${shift * stageWidth}px, ${(lift * stageWidth) / stageAspect}px)`, ...revealStyle(reveal) };
    whole[1] = { ...place, filter: solid(transFilter) || undefined, transform: `rotate(${turn}deg) scale(${zoom * scaleX}, ${zoom})` };
    [opacity, white, shift, lift, zoom, turn, reveal, scaleX, transFilter] = [1, 0, 0, 0, 1, 0, "", 1, ""];
  }
  // The video's own shape, known once it has loaded.
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [ready, setReady] = useState(false);
  const onShape = useCallback((width: number, height: number) => {
    if (width && height) setVideoAspect(width / height);
  }, []);
  const onLoadedMetadata = useCallback((e: SyntheticEvent<HTMLVideoElement>) => {
    const { videoWidth, videoHeight } = e.currentTarget;
    if (videoWidth && videoHeight) setVideoAspect(videoWidth / videoHeight);
  }, []);
  const onReady = useCallback(() => setReady(true), []);
  const { left, top, right, bottom } = clip.crop;
  const keptW = 1 - left - right;
  const keptH = 1 - top - bottom;
  const upright = (videoAspect * keptW) / keptH;
  // A quarter turn swaps the picture's shape; the crop window turns inside the box (the export: crop, then transpose).
  const rotate = clip.rotate ?? 0;
  const sideways = rotate === 90 || rotate === 270;
  const aspect = clip.aspect ? 1 / clip.aspect : sideways ? 1 / upright : upright;
  const turned: CSSProperties | undefined = rotate
    ? {
        inset: "auto",
        left: "50%",
        top: "50%",
        width: sideways ? `${100 / aspect}%` : "100%",
        height: sideways ? `${100 * aspect}%` : "100%",
        transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
      }
    : undefined;

  // Size 1 fits the frame keeping the shape (FFmpeg: force_original_aspect_ratio=decrease), or
  // with `fill` covers it, the frame cutting off what spills over (=increase).
  const wider = aspect >= stageAspect;
  const fitWidth = clip.fill ? (wider ? aspect / stageAspect : 1) : wider ? 1 : aspect / stageAspect;
  const laid = laidSize(clip, playing);
  const boxWidth = stageWidth * fitWidth * laid;
  // A filter or effect on this clip itself changes only its box, timed to the clip's span.
  // With a LUT, the colour steps up to it are drawn on a canvas over the picture (`LutPicture`) and the rest stay CSS.
  const steps = useMemo(() => [...colourSteps(clip), ...over], [clip.look, clip.lookAmount, clip.adjust, over]);
  const lutAt = lastLut(steps);
  const drawnSteps = useMemo(() => steps.slice(0, lutAt + 1), [steps, lutAt]);
  // Motion blur keeps the frames before on that canvas too (its own, or a block's over it).
  const kept = clip.effect === "motion-blur" ? trailKept(effectStrength(clip)) : trailOver ? trailKept(trailOver) : 0;
  const withLut = (lutAt >= 0 || kept > 0) && (visible || soon);
  const [lutShown, setLutShown] = useState(false);
  if (!withLut && lutShown) setLutShown(false);
  const look = lutAt >= 0 ? plainColours(clip) : clip;
  const own = look.look || look.effect || adjustSteps(look.adjust).length ? blocksStyle([look], time, boxWidth, boxWidth / aspect) : undefined;
  // A removed colour goes first, from the picture as it comes (the export keys before the colour steps too).
  const key = clip.chroma && keyLine(clip.chroma) ? `url(#key-${clip.id})` : undefined;
  // The Image editor's effect stack after the rest, sized to the crop window on screen (layerFx.ts; compose.ts the same).
  const [fw, fh] = sideways ? [boxWidth / aspect, boxWidth] : [boxWidth, boxWidth / aspect];
  const stack = useMemo(() => fxFilter(clip.fx, fw, fh, lightPicture), [clip.fx, fw, fh]);
  // A radial or zoom blur in it: the page draws the crop window as the saved picture will be (the SVG part shows till then).
  const drawn = Boolean(drawnFrom) && fxRuns(clip.fx).some((r) => isDrawn(r[0].kind));
  const [drawnIn, setDrawnIn] = useState(false);
  if (!drawn && drawnIn) setDrawnIn(false);
  const colours = lutAt >= 0 ? stepsFilter(lutShown ? steps.slice(lutAt + 1) : steps, boxWidth) : undefined;
  const extra = [!lutShown && key, colours, own?.filter, stack && `url(#${stack.id})`].filter(Boolean).join(" ");
  const fx = key || colours || stack ? { mirror: false, bars: 0, layers: [], ...own, filter: extra } : own;
  // Picked but covering the whole frame: no outline, which the frame's edges cut to stray white lines (owner). Its corners
  // still resize it.
  const fillsFrame = !rotate && !clip.angle && fitWidth * clip.size >= 0.999 && (fitWidth * clip.size * stageAspect) / aspect >= 0.999 && Math.abs(clip.x - 0.5) < 0.001 && Math.abs(clip.y - 0.5) < 0.001 && !clip.pastX && !clip.pastY;
  const moves = isMoving(clip);
  const box: CSSProperties = {
    width: `${fitWidth * laid * 100}%`,
    aspectRatio: String(aspect),
    ...(moves
      ? movingBox(clip, laid, (pose?.dx ?? 0) + (clip.pastX ?? 0), (pose?.dy ?? 0) + (clip.pastY ?? 0), pose?.scale, pose?.turn)
      : {
          left: cssAt(clip.x, (pose?.dx ?? 0) + (clip.pastX ?? 0), "cqw"),
          top: cssAt(clip.y, (pose?.dy ?? 0) + (clip.pastY ?? 0), "cqh"),
          translate: `${-clip.x * 100}% ${-clip.y * 100}%`,
          scale: clip.cell && !clip.cell.gap && boxWidth > 0 ? overEdges(boxWidth, boxWidth / aspect, pose?.scale) : pose && pose.scale !== 1 ? pose.scale : undefined,
          rotate: clip.angle || pose?.turn ? `${(clip.angle ?? 0) + (pose?.turn ?? 0)}deg` : undefined,
        }),
    transform: shift !== 0 || lift !== 0 ? `translate(${shift * stageWidth}px, ${(lift * stageWidth) / stageAspect}px)` : undefined,
    ...revealStyle(reveal),
  };
  // Straightened: turned and grown about the frame's middle (compose.ts), then mirrored, so a mirror turns it back.
  const straighten = clip.straighten ?? 0;
  const zoomed = straighten ? straightenZoom(straighten, ((sideways ? 1 / aspect : aspect) * keptH) / keptW) : 1;
  const video = useMemo<CSSProperties>(
    () => ({
      width: `${100 / keptW}%`,
      height: `${100 / keptH}%`,
      left: `${(-left / keptW) * 100}%`,
      top: `${(-top / keptH) * 100}%`,
      ...(straighten && { rotate: `${clip.mirror ? -straighten : straighten}deg`, scale: `${clip.mirror ? -zoomed : zoomed} ${zoomed}` }),
    }),
    [keptW, keptH, left, top, straighten, zoomed, clip.mirror],
  );
  // Clipped: its base's pixels in this box's own pixels (the box placed as `box` does, turned by `rotate` below).
  const clipped = viewingMask ? undefined : clipTo;
  const boxHeight = boxWidth / aspect;
  // Video editor: its mask (Video → Mask) over the box's pixels, as the export cuts them.
  const shaped = useMaskPicture(maskParams(clip), boxWidth, boxHeight);
  const pixels = mask?.maskImage ? mask : shaped;
  const clipLocal = boxFrame(clip.x * (stageWidth - boxWidth) + (clip.pastX ?? 0) * stageWidth, clip.y * (stageWidth / stageAspect - boxHeight) + ((clip.pastY ?? 0) * stageWidth) / stageAspect, boxWidth, boxHeight, clip.angle ?? 0);

  return (
    // Always there, or the video would load again when something is put behind it.
    <div style={whole[0]}>
    <div style={whole[1]}>
    {behind && (visible || soon) && (
      behind.kind === "color" ? (
        <div className="preview__behind" style={{ background: behind.color }} aria-hidden="true">
          {over.length > 0 && <LutGround steps={over} colour={behind.color} />}
        </div>
      ) : (
        <BehindPicture key={behind.kind} clip={clip} blur={behind.kind === "blur" ? behind.amount : undefined} src={behindSrc} over={over} width={stageWidth} aspect={stageAspect} />
      )
    )}
    <div
      className={selected && !fillsFrame ? `preview__picture is-selected${framed ? " is-framed" : ""}` : "preview__picture"}
      data-clip={clip.id}
      data-moves={moves ? clip.id : undefined}
      data-laid={moves ? laid : undefined}
      style={{
        ...box,
        visibility: visible || viewingMask ? "visible" : "hidden",
        opacity: viewingMask ? 1 : opacity * (pose?.alpha ?? 1),
        mixBlendMode: viewingMask ? undefined : clip.blend,
        zIndex: viewingMask ? 99991 : z,
        filter: viewingMask || clipped ? undefined : styled(clip),
        // Clipped and not picked: clicks go to what's under it (it's mostly hidden; pick it in Layers to move it). A
        // frame round the picture lets them through too (its middle is see-through).
        pointerEvents: (clipped || clip.frame) && !selected ? "none" : undefined,
      }}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onClick={onPointerDown ? (e) => e.stopPropagation() : undefined}
    >
      {clipped && (
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
          <ClipMask id={clipped.id} alpha={clipped.alpha} W={clipped.W} H={clipped.H} k={stageWidth / clipped.W} local={clipLocal} />
        </svg>
      )}
      {/* Clipped: the style and the pixels kept where the base has pixels (compose.ts clips the styled layer too). */}
      <div style={clipped ? { position: "absolute", inset: 0, filter: styled(clip), ...clipMaskStyle(clipped.id) } : { display: "contents" }}>
      {/* The mask goes on the box's pixels, not on the box itself, which also holds the selection frame. */}
      <div style={pixels?.maskImage && !viewingMask ? { position: "absolute", inset: 0, ...pixels } : { display: "contents" }}>
      {/* Clarity's filters, sized to this layer on screen (effects.ts `clarityDefs`). */}
      {(/clarity-|tear-|kaleido-|lens-/.test(fx?.filter ?? "") || stack) && <FxDefs markup={clarityDefs(fx?.filter) + tearDefs(fx?.filter) + splitDefs(fx?.filter) + (stack?.markup ?? "")} />}
      <div className="preview__crop" style={turned}>
        <div
          className="preview__clip-fx"
          style={
            drawn && drawnIn
              ? { visibility: "hidden" }
              : fx || zoom !== 1 || turn !== 0 || scaleX !== 1 || transFilter
              ? {
                  filter: [fx?.filter, transFilter].map((f) => (opaque && !key ? solid(f) : f)).filter(Boolean).join(" ") || undefined,
                  transform:
                    [
                      turn !== 0 && `rotate(${turn}deg)`,
                      zoom !== 1 && `scale(${zoom})`,
                      scaleX !== 1 && `scaleX(${scaleX})`,
                      fx?.transform,
                      fx?.mirror && "scaleX(-1)",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined,
                }
              : undefined
          }
        >
          {!ready && poster && (
            <img
              src={poster}
              alt=""
              className={clip.mirror ? "preview__video is-mirrored" : "preview__video"}
              style={video}
              draggable={false}
              onLoad={(e) => {
                if (e.currentTarget.naturalWidth && e.currentTarget.naturalHeight) {
                  setVideoAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight);
                }
              }}
            />
          )}
          {children(onShape, lutShown ? { ...video, visibility: "hidden" } : video, onReady, onLoadedMetadata)}
          {withLut && (
            <LutPicture
              steps={drawnSteps}
              before={key}
              kept={kept}
              speed={speedAt(clip, time)}
              width={boxWidth / keptW}
              className={clip.mirror ? "preview__video is-mirrored" : "preview__video"}
              style={lutShown ? video : { ...video, visibility: "hidden" }}
              onDrawn={setLutShown}
            />
          )}
        </div>
        {drawn && <DrawnPicture clip={clip} from={drawnFrom!} width={boxWidth} height={boxWidth / aspect} onDrawn={setDrawnIn} />}
        {faceMarks && (
          // Over the whole photo as it sits in the crop window, so each face's box is in shares of the photo.
          <div className="preview__faces" style={video}>
            {faceMarks.faces.map((flat, i) => {
              const [xs, ys] = [flat.filter((_, k) => k % 2 === 0), flat.filter((_, k) => k % 2 === 1)];
              const [x0, x1] = clip.mirror ? [1 - Math.max(...xs), 1 - Math.min(...xs)] : [Math.min(...xs), Math.max(...xs)];
              const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
              return (
                <button
                  key={i}
                  type="button"
                  className={`preview__face${faceMarks.picked === i ? " is-picked" : ""}`}
                  style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` }}
                  aria-label={`Face ${i + 1}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    faceMarks.onPick(i);
                  }}
                >
                  <span>Face {i + 1}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {/* A flash transition whitens the clip itself (the export fades its picture to white). */}
      {white > 0 && <span className="preview__fx-layer" style={{ background: "#fff", opacity: white }} aria-hidden="true" />}
      {fx && <FxLayers layers={fx.layers} />}
      {fx && fx.bars > 0 && (
        <>
          <span className="preview__bar is-top" style={{ height: `${fx.bars * 100}%` }} aria-hidden="true" />
          <span className="preview__bar is-bottom" style={{ height: `${fx.bars * 100}%` }} aria-hidden="true" />
        </>
      )}
      </div>
      </div>
      {viewingMask && clip.mask && (
        <img
          src={clip.mask}
          alt=""
          draggable={false}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", background: "#000", zIndex: 1, pointerEvents: "none" }}
        />
      )}
      {visible && !ready && !poster && <span className="preview__loading">Loading video…</span>}
      {handles}
      {maskFrame?.(boxWidth, boxHeight)}
    </div>
    {flash > 0 && <span className="preview__fx-layer" style={{ background: "#fff", opacity: flash }} aria-hidden="true" />}
    </div>
    </div>
  );
}

/**
 * A clip's mask (maskShapes.ts) over its box, `W` × `H` pixels on screen, as CSS for the box's pixels: drawn at the size
 * shown (at most 640 px across, as a keyframed one draws again each frame it plays), then made a picture off the page.
 */
function useMaskPicture(p: MaskParams | undefined, W: number, H: number): CSSProperties | undefined {
  const [url, setUrl] = useState<string>();
  const k = Math.min(window.devicePixelRatio || 1, 640 / Math.max(1, W));
  const key = p ? JSON.stringify([p, Math.round(W * k), Math.round(H * k)]) : "";
  useEffect(() => {
    if (!p || W < 1 || H < 1) {
      setUrl(undefined);
      return;
    }
    let live = true;
    maskPicture(p, W * k, H * k).toBlob((blob) => live && blob && setUrl(URL.createObjectURL(blob)));
    return () => {
      live = false;
    };
    // `key` holds everything it's drawn from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // The one shown is let go once the next replaces it.
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return p && url ? { maskImage: `url(${url})`, maskSize: "100% 100%", maskRepeat: "no-repeat" } : undefined;
}

/** The player bar's Ratio: each frame shape (exportPlan.ts `FRAMES`) by its ratio. */
const RATIOS = [
  { value: "1080p", label: "16:9" },
  { value: "720p", label: "16:9 720p" },
  { value: "vertical", label: "9:16" },
  { value: "square", label: "1:1" },
  { value: "4x3", label: "4:3" },
];

/** The player bar's level meter: two rows of segments filling to the right, green, then amber, red at the end. */
function SoundMeter({ level }: { level: number }) {
  const lit = Math.ceil((level / 100) * 8);
  return (
    <span className="preview__meter" aria-hidden="true">
      {[0, 1].map((side) => (
        <span key={side} className="preview__meter-side">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((k) => (
            <i key={k} className={`${k >= 7 ? "is-red" : k >= 5 ? "is-amber" : "is-green"}${k < lit ? " is-lit" : ""}`} />
          ))}
        </span>
      ))}
    </span>
  );
}

/** Photos read for `DrawnPicture`, by path: the last few (a slider's drag draws again and again). */
const drawnPhotos = new Map<string, Promise<HTMLImageElement>>();
function drawnPhoto(path: string) {
  let read = drawnPhotos.get(path);
  if (!read) {
    read = photo(path);
    drawnPhotos.set(path, read);
    read.catch(() => drawnPhotos.delete(path));
    if (drawnPhotos.size > 4) drawnPhotos.delete(drawnPhotos.keys().next().value!);
  }
  return read;
}

/** What only places, blends or masks the box: changing it doesn't draw the crop window again. */
const PLACE_ONLY = new Set(["x", "y", "pastX", "pastY", "angle", "opacity", "fillOpacity", "blend", "mask", "maskOff", "maskDensity", "maskFeather", "style", "clipped", "start"]);

/**
 * The Image editor: a photo whose effect stack turns or grows it (radial and zoom blur), its crop window drawn by
 * compose.ts `filteredPicture` as the saved picture will be, at the screen's pixels, over the plain one.
 */
function DrawnPicture({ clip, from, width, height, onDrawn }: { clip: Clip; from: string | HTMLCanvasElement; width: number; height: number; onDrawn: (shown: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(clip, (k, v) => (PLACE_ONLY.has(k) ? undefined : v));
  const scale = Math.min(window.devicePixelRatio || 1, 2048 / Math.max(width, height, 1));
  const [bw, bh] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const latest = useRef(clip);
  latest.current = clip;
  useEffect(() => {
    let stop = false;
    let next = 0;
    let took = 0;
    const draw = () =>
      Promise.all([typeof from === "string" ? drawnPhoto(from) : from, partsOf(latest.current)])
        .then(([img, parts]) => {
          const c = canvas.current;
          if (stop || !c) return;
          const began = performance.now();
          const { inner } = filteredPicture(latest.current, img, bw, bh, parts);
          [c.width, c.height] = [inner.width, inner.height];
          c.getContext("2d")!.drawImage(inner, 0, 0);
          took = performance.now() - began;
          onDrawn(true);
        })
        .catch(() => {})
        .finally(() => (next = 0));
    // Painted on: drawn again as the stroke goes, with rests as long as a drawing takes, so the brush keeps up.
    const painted = () => (next ||= window.setTimeout(draw, took));
    void draw();
    const live = typeof from === "string" ? undefined : from;
    live?.addEventListener("drawn", painted);
    return () => {
      stop = true;
      window.clearTimeout(next);
      live?.removeEventListener("drawn", painted);
    };
  }, [key, from, bw, bh, onDrawn]);
  return <canvas ref={canvas} className="preview__drawn" aria-hidden="true" />;
}

/** The Image editor's light effect whose dot shows: on layer `clipId`, effect `fxId` (layerFx.ts). */
export interface LightHandle {
  clipId: string;
  fxId: string;
  /** Its moves join the undo step that's open (the Filter menu's window), rather than making their own. */
  joined?: boolean;
}

/**
 * The light's dot in the picked layer's frame, in its crop window's place (a quarter turn swaps the window's sides, as
 * `.preview__crop` turns), not cut to it: a light may sit past the edges. A drag maps the pointer back through every
 * turn by the space's screen matrix.
 */
function LightDot({ x, y, rotate, onStart, onMove, onEnd }: { x: number; y: number; rotate: number; onStart: () => void; onMove: (x: number, y: number) => void; onEnd: () => void }) {
  const turned: CSSProperties | undefined = rotate
    ? { inset: "auto", left: "50%", top: "50%", width: rotate % 180 ? "100cqh" : "100%", height: rotate % 180 ? "100cqw" : "100%", transform: `translate(-50%, -50%) rotate(${rotate}deg)` }
    : undefined;
  const space = useRef<SVGSVGElement>(null);
  const toShare = (e: ReactPointerEvent) => {
    const m = space.current?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y] as const;
  };
  return (
    <div className="preview__light" style={turned}>
      <svg ref={space} className="preview__light-space" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" />
      <span
        className="preview__light-dot"
        style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
        role="slider"
        aria-label="Where it's centred"
        aria-valuetext={`${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          onStart();
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const at = toShare(e);
          if (at) onMove(Math.min(2, Math.max(-1, at[0])), Math.min(2, Math.max(-1, at[1])));
        }}
        onPointerUp={onEnd}
        onPointerCancel={onEnd}
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

function GifLayer({
  src,
  time,
  className,
  style,
  onShape,
  onReady,
  onError,
}: {
  src: string;
  time: number;
  className: string;
  style: CSSProperties;
  onShape: (width: number, height: number) => void;
  onReady: () => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [gif, setGif] = useState<DecodedGif | null>(null);
  const callbacks = useRef({ onShape, onReady, onError });
  callbacks.current = { onShape, onReady, onError };

  useEffect(() => {
    let cancelled = false;
    setGif(null);
    loadGif(src).then(
      (decoded) => {
        if (cancelled) return;
        const first = decoded.frames[0];
        if (first) callbacks.current.onShape(first.width, first.height);
        setGif(decoded);
        callbacks.current.onReady();
      },
      () => {
        if (!cancelled) callbacks.current.onError();
      },
    );
    return () => {
      cancelled = true;
      leaveGif(src);
    };
  }, [src]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    const frame = gif?.frames[gifFrameAt(gif.times, gif.length, time)] ?? gif?.frames[0];
    if (!canvas || !ctx || !frame) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, 0, 0);
    canvas.dispatchEvent(new Event("drawn")); // for LutPicture
  }, [gif, time]);

  if (!gif) return null;
  return <canvas ref={ref} width={gif.frames[0]?.width} height={gif.frames[0]?.height} className={className} style={style} />;
}

interface ShapeLayerProps {
  clip: Clip;
  frame: Frame;
  opacity: number;
  transFilter?: string;
  transTransform?: string;
  reveal?: string;
  selected: boolean;
  /** The Image editor's picked layer: the frame over it draws its white line (Preview `frameOn`). */
  framed?: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
  handles: ReactNode;
  /** The Image editor: its place in the stack (Layers order), photos and text and shapes together. */
  z?: number;
  /** The Image editor (its layer mask is drawn only there). */
  still?: boolean;
  /** The Image editor: show the mask greyscale alone over the shape's box. */
  viewingMask?: boolean;
  /** The Image editor: clipped to its base, this mask's id (lib/clipMask.tsx), over its style too. */
  clipId?: string;
}

/** One shape on the stage: a full-frame SVG picture with a hit box over its bounding box. */
function ShapeLayer({ clip, frame, opacity, transFilter, transTransform, reveal, selected, framed, onPointerDown, onContextMenu, handles, z, still, viewingMask, clipId }: ShapeLayerProps) {
  // One that moves is drawn once, upright in the middle as large as it fits, as the export has it, and put in its place
  // whole: drawn anew for every step, it came a moment late.
  const moves = isMoving(clip);
  const { size: laid, outline } = moves ? wholeShape({ ...clip, size: largestSize(clip) }, frame.width, frame.height) : clip;
  const [x, y, rotate] = moves ? [0.5, 0.5, 0] : [clip.x, clip.y, clip.rotate];
  const src = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(shapeSvg({ ...clip, x, y, rotate, size: laid, outline }, frame.width, frame.height))}`,
    [clip.shape, clip.color, laid, clip.aspect, x, y, clip.opacity, outline, rotate, clip.mirror, clip.points, frame.width, frame.height],
  );
  const box = shapeBox(clip, frame.width, frame.height);
  const middle = (at: string, unit: string, share: number) => `calc((var(${at}) * (1 - ${share} * var(--grow)) + ${share / 2} * var(--grow) - 0.5) * 100${unit})`;
  // The picture covers the frame, so its mask is placed on the shape's box there, turned with it.
  const mask = still ? maskStyle(clip, { width: frame.width, height: frame.height, box: { ...box, angle: clip.rotate ?? 0 } }) : undefined;
  const shapeStyle: CSSProperties = {
    opacity,
    mixBlendMode: clip.blend,
    zIndex: z,
    filter: [styled(clip), transFilter].filter(Boolean).join(" ") || undefined,
    transform: moves
      ? `${transTransform ?? ""} translate(${middle("--at-x", "cqw", laid)}, ${middle("--at-y", "cqh", (laid * (clip.aspect ?? 1) * frame.width) / frame.height)}) rotate(var(--turn)) scale(var(--grow))`
      : transTransform,
    ...(moves && moveVars(clip, laid)),
    ...revealStyle(reveal),
    ...(clipId && !viewingMask && clipMaskStyle(clipId)),
  };
  return (
    <>
      {mask?.maskImage ? (
        // Masked inside, styled outside: the layer style follows the masked pixels, as the saved picture draws it.
        <div className="preview__shape" style={shapeStyle}>
          <img src={src} alt="" draggable={false} style={{ display: "block", width: "100%", height: "100%", ...mask }} />
        </div>
      ) : (
        <img className="preview__shape" data-moves={moves ? clip.id : undefined} data-laid={moves ? laid : undefined} src={src} alt="" draggable={false} style={shapeStyle} />
      )}
      <div
        className={selected ? `preview__shape-box is-selected${framed ? " is-framed" : ""}` : "preview__shape-box"}
        data-clip={clip.id}
        data-moves={moves ? clip.id : undefined}
        data-laid={moves ? clip.size : undefined}
        style={{
          ...(moves
            ? movingBox(clip, clip.size)
            : { left: `${(box.left / frame.width) * 100}%`, top: `${(box.top / frame.height) * 100}%`, transform: clip.rotate ? `rotate(${clip.rotate}deg)` : undefined }),
          width: `${(box.width / frame.width) * 100}%`,
          height: `${(box.height / frame.height) * 100}%`,
          zIndex: viewingMask ? 99991 : z,
          pointerEvents: clipId && !viewingMask && !selected ? "none" : undefined,
        }}
        onPointerDown={onPointerDown}
        onContextMenu={onContextMenu}
        onClick={(e) => e.stopPropagation()}
      >
        {viewingMask && clip.mask && (
          <img
            src={clip.mask}
            alt=""
            draggable={false}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", background: "#000", pointerEvents: "none" }}
          />
        )}
        {handles}
      </div>
    </>
  );
}
