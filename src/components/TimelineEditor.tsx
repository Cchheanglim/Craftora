import { SAME_MOMENT, keyMoments } from "../project/keyframes";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { store, stored } from "../lib/stored";
import { preference } from "../lib/preferences";
import { createPortal } from "react-dom";
import { FPS } from "../project/exportPlan";
import { shapeLabel } from "../project/shapes";
import { animSpans } from "../project/textMotion";
import { withGroups, HALF_FRAME, MIN_CLIP, SPEEDS, TRANSITION_KINDS, averageSpeed, clipEnd, clipLength, clipMarks, clipPeaks, clipToMark, duckKeys, isBlock, mainTrack, meets, showsPicture, mediaTimeAt, trackLabel, trackSilent, transitionLength, type Clip, type MediaItem, type Project, type Track, type TrackSize } from "../project/model";
import { PICTURE_EFFECTS, blockLabel, lookLabel, type FxItem } from "../project/effects";
import { applyEdit, packedTrack, slotOn, type EditAction } from "../project/actions";
import type { ProjectApi } from "../project/useProject";
import { useTime, type Playback } from "../project/usePlayback";
import { formatClock, formatTimecode } from "../lib/timecode";
import { askCellFrame, cellFrame, filmstrip, type Strip } from "../lib/thumbnail";
import { useLightCopies } from "../lib/lightCopy";
import { ContextMenu, keepInside, useFocusBack } from "./ContextMenu";
import { Icon, type IconName } from "./Icon";
import "./TimelineEditor.css";

/** Drag-and-drop type for media dragged from the library. */
/**
 * The media being dragged from the Media list onto a track, or null. A pointer drag rather than
 * HTML5 drag-and-drop: on Windows, Tauri takes over HTML5 drops (to receive files from File
 * Explorer), so dropping onto the timeline never worked in the desktop app.
 */
export const mediaDrag: { current: string | null } = { current: null };

/** Starts dragging `mediaId` from the Media list; a lane adds it where the pointer is let go. */
export const beginMediaDrag = (mediaId: string, e: ReactPointerEvent) => followDrag(mediaDrag, mediaId, e);

/** A filter, effect or transition being dragged from the right panel onto the timeline, or null. */
export const fxDrag: { current: FxItem | null } = { current: null };
export const beginFxDrag = (item: FxItem, e: ReactPointerEvent) => followDrag(fxDrag, item, e);

/** Holds `value` in `holder` once the pointer has moved a little, until it's let go. */
function followDrag<T>(holder: { current: T | null }, value: T, e: ReactPointerEvent) {
  const [x, y] = [e.clientX, e.clientY];
  const move = (ev: PointerEvent) => {
    if (holder.current || Math.hypot(ev.clientX - x, ev.clientY - y) < 4) return;
    holder.current = value;
    document.body.classList.add("is-dragging-media");
  };
  // Lanes read the holder in their own pointerup, which runs before this window listener.
  const end = () => {
    holder.current = null;
    document.body.classList.remove("is-dragging-media");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const SNAP_PX = 7;
/** A new block narrower than this many pixels is zoomed in to. */
const REVEAL_PX = 40;
const MIN_PPS = 2;
const MAX_PPS = 400;
/** Pixels the pointer must travel before a press on a clip becomes a drag. */
const DRAG_THRESHOLD = 3;
/** A length on the timeline: seconds, or minutes and seconds once it's a minute or more. */
const fadeLength = (s: number) => (s < 60 ? `${s.toFixed(1)} s` : formatClock(s));

interface TimelineEditorProps {
  project: Project;
  api: ProjectApi;
  playback: Playback;
  duration: number;
  selectedId: string | null;
  /** Only this clip (and its group). */
  onSelect: (id: string | null) => void;
  /** All the picked clips when there are several (App `picks`: a group counts), else empty. */
  picks: string[];
  /** Picks several at once; `main`: the one whose settings show. */
  onPick: (ids: string[], main?: string) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onCutSilences: () => void;
  cuttingSilences?: boolean;
  /** Marks the selected clip's beats: every one, every 2nd or every 4th. */
  onMarkBeats: (every: number) => void;
  findingBeats?: boolean;
  onDelete: () => void;
  onAddText: () => void;
  /** The ◇ button: a keyframe at the playhead for the picked clip (`on`: there is one; off the clip it's greyed). */
  keyframe?: { on: boolean; disabled: boolean; toggle: () => void } | null;
  /** Opens the Voice-over recorder (desktop app only). */
  onRecordVoice?: () => void;
  /** A filter, effect or transition dropped on track `trackId` at `time`. */
  /** `trackId` null: dropped in the empty space around the tracks (a filter, effect or shape gets its own track). */
  onDropFx: (item: FxItem, trackId: string | null, time: number) => void;
  /** A block just added from the right panel: zoomed in to when it's too small to see or grab. */
  revealed?: { clipId: string; at: number } | null;
  /** The clip whose transition (from the clip before it) is selected: outlined, its controls in the right panel. */
  selectedTransition?: string | null;
  onSelectTransition?: (clipId: string) => void;
  /** A click on a clip's sound wave: open its Sound panel. */
  onOpenSound?: (clipId: string) => void;
  /** A click on the filter or effect inside a clip: open its settings in that tab. */
  onOpenFx?: (clipId: string, tab: "filters" | "effects") => void;
  /** A pick from a clip's right-click menu; `time`: the playhead if it's on the clip, else where it was clicked. */
  onClipCommand: (command: ClipCommand, clip: Clip, time: number) => void;
  /** Something has been copied, so Paste can put it at the playhead. */
  canPaste: boolean;
  /** Copy effects was used, so Paste effects can put that filter, effect and Adjust on another clip. */
  canPasteEffects: boolean;
  /** Cover on the main track: from the frame at the playhead, a picture, or none. */
  onCover: (choice: "frame" | "picture" | "remove") => void;
  /** "AI edit": the picked part of a clip (timeline seconds) and what to change there; absent hides the button. */
  onAiEdit?: (ask: { clipId: string; start: number; end: number; text: string }) => void;
  /**
   * A voice-over being recorded: drawn as a growing clip from `start` to `end` (seconds on the timeline) on track
   * `trackId`, the track the take will land on; null: a new row below all the tracks (the take gets a new track).
   * `levels`: the microphone's loudness, 0 to 1, one value per 0.1 s of the take so far, oldest first.
   */
  recording?: { start: number; end: number; trackId: string | null; levels: number[] } | null;
}

/** What a clip's right-click menu can do (App `clipCommand` does it). */
export type ClipCommand = "copy" | "cut" | "paste" | "delete" | "freeze" | "reverse" | "mirror" | "rotate" | "crop" | "export" | "replace" | "reveal" | "split" | "duplicate" | "deleteGap" | "mute" | "group" | "ungroup" | "copyEffects" | "pasteEffects" | `speed-${number}`;

type DragMode = "move" | "start" | "end";

/** What the pointer is doing between press and release. */
type Gesture =
  | { kind: "scrub" }
  /** A box drawn from empty track space (`x`, `y` in the timeline's own pixels); `keep`: what was picked before it (Ctrl). */
  | { kind: "box"; x: number; y: number; originX: number; originY: number; moved: boolean; keep: string[] }
  /** `ids`: every clip that moves with it, when there are several; `grab`: how far into the clip it's held; `from`: the project before the drag;
   *  `trim`: the last trim of it. */
  | { kind: "clip"; clipId: string; ids: string[]; mode: DragMode; originX: number; grab: number; originEdge: number; from: Project; trim?: Extract<EditAction, { type: "trimClip" }>; moved: boolean; onWave: boolean }
  | { kind: "transition"; clipId: string; originX: number; origin: number; from: Project; moved: boolean };

/** The track buttons' widths: full, and compact (only ⋯ and Cover), dragged between by the line beside them. */
const HEADS_FULL = 158;
const HEADS_COMPACT = 76;
/** Where the track buttons being compact is remembered on this PC. */
const HEADS_COMPACT_KEY = "craftora.trackHeadsCompact";

/** Where a clip being moved is drawn; the project only changes on release. */
interface Ghost {
  clipId: string;
  /** Every clip that moves with it, when there are several. */
  ids: string[];
  start: number;
  trackId: string;
  /** Over the empty space above the top track or below the bottom one: let go, and it gets a new track there. */
  newTrack?: "top" | "bottom";
}

/** The edit that puts what's being dragged where it's shown. */
const moveOf = ({ clipId, ids, start, trackId }: Ghost): EditAction => (ids.length ? { type: "moveClips", clipIds: ids, clipId, start, trackId } : { type: "moveClip", clipId, start, trackId });

/** Track height and waveform size choices (the header's … menu). */
const SIZES: { size: TrackSize; label: string }[] = [
  { size: "s", label: "Small" },
  { size: "m", label: "Medium" },
  { size: "l", label: "Large" },
];
const ROW_PX: Record<TrackSize, number> = { s: 28, m: 40, l: 52 };
/** A track's row size: as set in its menu, else large for the main track and the tracks over it (as tall as each other), medium for the sound below. */
const rowSize = (t: Track, large: boolean): TrackSize => t.height ?? (large ? "l" : "m");
/** Share of a video clip's row its sound-wave band takes, by the track's Waveform size. */
const WAVE_SHARE: Record<TrackSize, number> = { s: 0.1, m: 0.17, l: 0.28 };
/** The name bar along the top of a video or sound clip. */
const LABEL_PX = 14;

export function TimelineEditor({
  project,
  api,
  playback,
  duration,
  selectedId,
  onSelect,
  picks,
  onPick,
  onSplit,
  onDuplicate,
  onCutSilences,
  cuttingSilences,
  onMarkBeats,
  findingBeats,
  onDelete,
  onAddText,
  keyframe,
  onRecordVoice,
  onDropFx,
  revealed,
  selectedTransition,
  onSelectTransition,
  onOpenSound,
  onOpenFx,
  onClipCommand,
  canPaste,
  canPasteEffects,
  onCover,
  recording,
  onAiEdit,
}: TimelineEditorProps) {
  const sectionRef = useRef<HTMLElement>(null);
  // Each clip's clip before it on its track (model.ts `previousOnTrack`, for every clip at once): worked out when the
  // clips change, not on every frame (a 536-clip project spent most of each playback frame finding them).
  const before = useMemo(() => {
    const map = new Map<string, Clip>();
    const byTrack = new Map<string, Clip[]>();
    for (const c of project.clips) {
      if (!byTrack.has(c.trackId)) byTrack.set(c.trackId, []);
      byTrack.get(c.trackId)!.push(c);
    }
    for (const clips of byTrack.values()) clips.sort((a, b) => a.start - b.start).forEach((c, i) => i > 0 && map.set(c.id, clips[i - 1]));
    return map;
  }, [project.clips]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const laneRefs = useRef(new Map<string, HTMLDivElement>());
  const gestureRef = useRef<Gesture | null>(null);
  const [ghost, setGhostState] = useState<Ghost | null>(null);
  const ghostRef = useRef<Ghost | null>(null);
  /** The box being drawn over the clips (in the timeline's own pixels). */
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const setGhost = (g: Ghost | null) => {
    ghostRef.current = g;
    setGhostState(g);
  };
  const [pps, setPps] = useState(40);
  const [aiMode, setAiMode] = useState(false);
  const [aiPick, setAiPick] = useState<{ clipId: string; start: number; end: number } | null>(null);
  const pickRef = useRef<HTMLDivElement>(null);
  const turnAiOff = () => {
    setAiMode(false);
    setAiPick(null);
  };
  useEffect(() => {
    if (!aiMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        turnAiOff();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [aiMode]);
  // The track buttons compact (only ⋯ and Cover), remembered on this PC; `headsDrag` is the width while the line
  // beside them is dragged.
  const [headsCompact, setHeadsCompact] = useState(() => {
    try {
      return stored(HEADS_COMPACT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [headsDrag, setHeadsDrag] = useState<number | null>(null);
  const headsWidth = headsDrag ?? (headsCompact ? HEADS_COMPACT : HEADS_FULL);
  const compactHeads = (compact: boolean) => {
    setHeadsCompact(compact);
    try {
      store(HEADS_COMPACT_KEY, compact ? "1" : "0");
    } catch {
      /* not remembered: full next time */
    }
  };
  // Like the popular editor: drag the line left to make the track buttons compact, right to bring them back; let go
  // and it settles on the nearer of the two.
  const dragHeads = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const [startX, start] = [e.clientX, headsWidth];
    const width = (x: number) => Math.min(HEADS_FULL, Math.max(HEADS_COMPACT, start + x - startX));
    const move = (ev: PointerEvent) => setHeadsDrag(width(ev.clientX));
    const end = (ev: PointerEvent) => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
      setHeadsDrag(null);
      compactHeads(width(ev.clientX) < (HEADS_FULL + HEADS_COMPACT) / 2);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  };
  // 0 until measured, so the first automatic fit uses the real width.
  const [viewWidth, setViewWidth] = useState(0);
  const [scrollbar, setScrollbar] = useState(0);
  const [fitted, setFitted] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [fadeDrag, setFadeDrag] = useState<{ clipId: string; edge: "trans" } | null>(null);
  const [trimTip, setTrimTip] = useState<{ clipId: string; edge: "start" | "end" } | null>(null);
  // Each video's filmstrip, made in the background (by preview address); until then its clips show its picture.
  const [strips, setStrips] = useState<Record<string, Strip>>({});
  const small = useLightCopies();
  useEffect(() => {
    for (const m of project.media) {
      const s = m.source;
      if (!m.hasVideo || s.image || s.live || s.previewProxy || !s.previewUrl || strips[s.previewUrl]) continue;
      // A heavy one's come from its small copy: from the file each took a second on a good PC.
      if (small.making(s)) continue;
      const show = (strip: Strip) => setStrips((all) => ({ ...all, [s.previewUrl]: strip }));
      void filmstrip(small.urlOf(s), s.duration, s.previewHls, show).then((strip) => strip && setStrips((all) => ({ ...all, [s.previewUrl]: strip })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.media, small]);
  /** The clip whose right-click menu is open, where, and at what time it acts. */
  const [clipMenu, setClipMenu] = useState<{ clipId: string; x: number; y: number; time: number } | null>(null);
  const [coverMenu, setCoverMenu] = useState<{ x: number; y: number } | null>(null);
  const [beatMenu, setBeatMenu] = useState<{ x: number; y: number; at: number } | null>(null);
  const main = mainTrack(project);
  /** The main track or one above it (pictures, text, effects). */
  const overMain = (t: Track) => !main || project.tracks.indexOf(t) <= project.tracks.indexOf(main);
  /** The track whose … menu is open, and where to draw it. */
  const [menu, setMenu] = useState<{ trackId: string; x: number; y: number; up: boolean } | null>(null);
  // The track menu opens on hover (owner): it waits a moment after the pointer leaves both the … and the menu, so
  // crossing the gap between them doesn't close it.
  const menuHide = useRef(0);
  const keepMenu = () => window.clearTimeout(menuHide.current);
  const hideMenuSoon = (e: ReactPointerEvent) => {
    if (e.pointerType !== "mouse") return;
    keepMenu();
    menuHide.current = window.setTimeout(() => setMenu(null), 250);
  };
  useEffect(() => keepMenu, []);
  const openTrackMenu = (trackId: string, button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    // Upwards when there's no room under the button.
    const up = r.bottom + 260 > window.innerHeight;
    setMenu({ trackId, x: r.left, y: up ? window.innerHeight - r.top + 4 : r.bottom + 4, up });
  };
  // The menus sit at a fixed place on screen: they close when the timeline moves under them
  // (resized with the bar above it, scrolled) or the window changes size.
  const menuOpen = Boolean(menu || coverMenu || clipMenu);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => {
      setMenu(null);
      setCoverMenu(null);
      setClipMenu(null);
    };
    const size = sectionRef.current?.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const now = sectionRef.current?.getBoundingClientRect();
      // It reports once when it starts watching: only a real change closes them.
      if (now && size && (now.top !== size.top || now.height !== size.height)) close();
    });
    if (sectionRef.current) observer.observe(sectionRef.current);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menuOpen]);

  // Track the visible width for "fit" and the content width, and the scrollbar under the clips:
  // the heads leave the same room below so both sides centre their rows on the same lines.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setViewWidth(el.clientWidth);
      setScrollbar(el.offsetHeight - el.clientHeight);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  // How far the lanes are scrolled, in 256 px steps (each draws the clips again): long video clips draw only the frames
  // near the view.
  const [scrollX, setScrollX] = useState(0);
  const view = useMemo(() => ({ x: scrollX, width: viewWidth }), [scrollX, viewWidth]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => setScrollX(Math.floor(el.scrollLeft / 256) * 256);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // Zoomed all the way out, the whole edit fits however long it is (a 2-hour video too).
  // Above 0 even before the lanes are measured (width 0), or the zoom slider's log reads NaN.
  const minPps = Math.max(0.01, Math.min(MIN_PPS, (viewWidth - 40) / Math.max(duration * 1.5, 15)));
  // Fit: the whole edit fills the lanes (a little room after its end), scrolled back to its start.
  const fitPps = Math.min(MAX_PPS, Math.max(minPps, (viewWidth - 24) / Math.max(duration, 1)));
  const fit = () => {
    const to = fitPps;
    scrollTo.current = 0;
    ppsNow.current = to;
    waiting.current = null;
    setPps(to);
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  };
  const minPpsRef = useRef(minPps);
  minPpsRef.current = minPps;

  // Where to scroll once a new zoom is drawn (the layout effect below applies it).
  const scrollTo = useRef<number | null>(null);
  // The zoom asked for last, which may not be drawn yet (a pinch sends many steps a frame).
  const ppsNow = useRef(pps);
  /** A wheel zoom held back for the notches after it (`onWheel`). */
  const waiting = useRef<number | null>(null);
  const drawnPps = useRef(pps);
  drawnPps.current = pps;
  ppsNow.current = waiting.current ?? pps;
  // Ctrl + wheel and a touchpad pinch (which arrives as Ctrl + wheel) zoom the timeline about the pointer: the moment
  // under it stays under it. Our own listener: React's can't stop the window zooming itself instead.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer = 0;
    let drawing = false;
    // One step at a time: the notches that come while it's drawn are the next one. With many clips on a slow PC each took
    // a step of its own, and a spin of the wheel seconds.
    const draw = () => {
      const to = waiting.current;
      waiting.current = null;
      if (to === null) return;
      // Back where it was: nothing is drawn again, so nothing would scroll it either.
      if (to === drawnPps.current) {
        if (scrollTo.current !== null) el.scrollLeft = Math.max(0, scrollTo.current);
        scrollTo.current = null;
        return;
      }
      drawing = true;
      const from = performance.now();
      setPps(to);
      const shown = () => {
        // Slow: a moment more, for the rest of the spin.
        timer = window.setTimeout(() => {
          drawing = false;
          draw();
        }, performance.now() - from > 60 ? 100 : 0);
      };
      requestAnimationFrame(() => (timer = window.setTimeout(shown)));
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !contentRef.current) return;
      e.preventDefault();
      // A pinch follows the fingers (its steps add up to the pinch's scale); a wheel notch (about 100) zooms 1.2×.
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
      // The browser may hand over several notches as one.
      const most = 1.2 ** Math.max(1, Math.abs(delta) / 100);
      const from = ppsNow.current;
      const next = Math.min(MAX_PPS, Math.max(minPpsRef.current, from * Math.min(most, Math.max(1 / most, Math.exp(-delta / 100)))));
      if (next === from) return;
      // The pointer's place in the view, and the scroll still waiting to be applied (from an earlier step this frame).
      const x = e.clientX - contentRef.current.getBoundingClientRect().left - el.scrollLeft;
      const at = ((scrollTo.current ?? el.scrollLeft) + x) / from;
      scrollTo.current = at * next - x;
      ppsNow.current = next;
      waiting.current = next;
      if (!drawing) draw();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
    };
  }, []);

  /** Zoom to `next` about the playhead when it's in view, else the middle of the view (the buttons and the slider). */
  const zoomTo = (next: number) => {
    const el = scrollRef.current;
    const to = Math.min(MAX_PPS, Math.max(minPps, next));
    const from = ppsNow.current;
    if (!el || to === from) return;
    const scroll = scrollTo.current ?? el.scrollLeft;
    const playhead = playback.time * from - scroll;
    const x = playhead >= 0 && playhead <= el.clientWidth ? playhead : el.clientWidth / 2;
    scrollTo.current = ((scroll + x) / from) * to - x;
    ppsNow.current = to;
    waiting.current = null;
    setPps(to);
  };
  // Shift+Z (App's shortcuts) zooms to fit.
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    const onFit = () => fitRef.current();
    window.addEventListener("craftora:fit-timeline", onFit);
    return () => window.removeEventListener("craftora:fit-timeline", onFit);
  }, []);

  // Fit the first time something lands on the timeline.
  useEffect(() => {
    if (!fitted && duration > 0 && viewWidth > 0) {
      fit();
      setFitted(true);
    }
    if (duration === 0) setFitted(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration, viewWidth]);

  // A new block narrower than this at the current zoom (a 5 s effect on a zoomed-out long video is a sliver): zoom in so
  // it's a fifth of the view, centred, with room for its name and edges.
  useEffect(() => {
    const clip = revealed && project.clips.find((c) => c.id === revealed.clipId);
    if (!clip || viewWidth === 0 || clipLength(clip) * pps >= REVEAL_PX) return;
    const next = Math.min(MAX_PPS, viewWidth / 5 / clipLength(clip));
    scrollTo.current = (clip.start + clipLength(clip) / 2) * next - viewWidth / 2;
    waiting.current = null;
    setPps(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);
  // After the wider content is drawn, so it can scroll that far.
  useLayoutEffect(() => {
    if (scrollTo.current === null || !scrollRef.current) return;
    scrollRef.current.scrollLeft = Math.max(0, scrollTo.current);
    scrollTo.current = null;
  }, [pps]);

  const contentWidth = Math.max(viewWidth, (useTime(playback, (t) => Math.max(duration, 10, t, recording?.end ?? 0)) + 10) * pps);
  const timeAt = (clientX: number) => {
    const rect = contentRef.current!.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / pps);
  };
  const getTimeAt = (clientX: number, g: Extract<Gesture, { kind: "clip" }>) =>
    contentRef.current ? timeAt(clientX) : g.originEdge + (clientX - g.originX) / pps;

  /** Snaps to the playhead and to other clips' edges when within a few pixels, or else to a marker or beat. */
  // `playhead`: also the playhead itself (not when it's the playhead being dragged: it would stick to itself).
  // `within`: the project whose clips to snap to.
  const snap = (t: number, ignore: string[] = [], playhead = true, within = project) => {
    // Settings > Video editor: snapping off places everything freely.
    if (!preference("timelineSnap")) return t;
    const nearest = (targets: number[]) => {
      let best = t;
      let bestPx = SNAP_PX;
      for (const target of targets) {
        const px = Math.abs(target - t) * pps;
        if (px < bestPx) {
          best = target;
          bestPx = px;
        }
      }
      return best;
    };
    const others = within.clips.filter((c) => !ignore.includes(c.id));
    const edge = nearest([...(playhead ? [0, playback.time] : [0]), ...others.flatMap((c) => [c.start, clipEnd(c)])]);
    // Edges first: zoomed out, a beat is always closer than the edge being joined.
    return edge !== t ? edge : nearest([...(project.marks ?? []), ...others.flatMap(clipMarks)]);
  };

  const laneAt = (clientY: number) => {
    for (const [id, el] of laneRefs.current) {
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return id;
    }
    return undefined;
  };

  // Pointer moves and releases are followed on the window, so a drag keeps working when
  // the pointer leaves the clip or the clip moves to another track. These read the latest
  // props through refs that are refreshed on every render.
  const onPointerMove = useRef<(e: PointerEvent) => void>(() => {});
  const onPointerUp = useRef<(e: PointerEvent) => void>(() => {});

  /** A drag's change so far, worked out from the project before it (`from`): with the magnet clips slide back after every
   *  change, so trimming what's there now would cut again each time, and captions that move along would drift. */
  const dragged = (from: Project, edit: EditAction, name: string) => api.commit({ ...applyEdit(from, edit), media: project.media }, true, name);

  /** Near the timeline's left or right edge, a drag scrolls it along. */
  const scrollAtEdge = (clientX: number) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    if (clientX > r.right - 36) scroller.scrollLeft += 14;
    else if (clientX < r.left + 36) scroller.scrollLeft = Math.max(0, scroller.scrollLeft - 14);
  };

  onPointerMove.current = (e) => {
    const g = gestureRef.current;
    if (!g) return;
    if (g.kind === "scrub") {
      scrollAtEdge(e.clientX);
      // The playhead snaps to cuts and clip edges, so it lands exactly on a join.
      playback.seek(snap(timeAt(e.clientX), [], false));
      return;
    }
    if (g.kind === "box") {
      if (!g.moved && Math.hypot(e.clientX - g.originX, e.clientY - g.originY) < DRAG_THRESHOLD) return;
      g.moved = true;
      scrollAtEdge(e.clientX);
      const r = contentRef.current!.getBoundingClientRect();
      const [x, y] = [e.clientX - r.left, e.clientY - r.top];
      const drawn = { left: Math.max(0, Math.min(g.x, x)), top: Math.max(0, Math.min(g.y, y)), width: 0, height: 0 };
      drawn.width = Math.max(g.x, x) - drawn.left;
      drawn.height = Math.max(g.y, y) - drawn.top;
      setBox(drawn);
      const rows = new Set([...laneRefs.current].filter(([, el]) => {
        const lane = el.getBoundingClientRect();
        return lane.top - r.top < drawn.top + drawn.height && lane.bottom - r.top > drawn.top;
      }).map(([id]) => id));
      const inside = project.clips.filter((c) => rows.has(c.trackId) && c.start * pps < drawn.left + drawn.width && clipEnd(c) * pps > drawn.left).map((c) => c.id);
      const ids = withGroups(project, [...g.keep, ...inside]);
      const now = picks.length ? picks : selectedId ? [selectedId] : [];
      if (ids.length !== now.length || ids.some((id) => !now.includes(id))) onPick(ids, selectedId && ids.includes(selectedId) ? selectedId : undefined);
      return;
    }
    if (g.kind === "transition") {
      if (!g.moved) {
        // A click only picks it: no undo step.
        if (Math.abs(e.clientX - g.originX) < DRAG_THRESHOLD) return;
        g.moved = true;
        api.checkpoint();
      }
      scrollAtEdge(e.clientX);
      const clip = project.clips.find((c) => c.id === g.clipId);
      if (!clip?.transition) return;
      const raw = g.origin + (g.originX - e.clientX) / pps;
      const duration = Math.min(5, Math.max(0.1, Math.round(raw * 10) / 10));
      dragged(g.from, { type: "setTransition", clipId: clip.id, transition: { ...clip.transition, duration } }, "Transition length");
      return;
    }
    const dx = e.clientX - g.originX;
    if (!g.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD && !laneChanged(g.clipId, e.clientY)) return;
      g.moved = true;
      // Trims change the project live; moves only on release (see onPointerUp).
      if (g.mode !== "move") {
        api.checkpoint();
        setTrimTip({ clipId: g.clipId, edge: g.mode });
      }
    }
    const clip = project.clips.find((c) => c.id === g.clipId);
    if (!clip) return;
    scrollAtEdge(e.clientX);
    if (g.mode === "move") {
      let start = timeAt(e.clientX) - g.grab;
      // Snap either edge of the clip; of several, where the first one starts and the last one ends.
      const along = project.clips.filter((c) => g.ids.includes(c.id));
      const first = along.length ? Math.min(...along.map((c) => c.start)) - clip.start : 0;
      const last = along.length ? Math.max(...along.map(clipEnd)) - clip.start : clipLength(clip);
      const still = along.length ? g.ids : [clip.id];
      const snappedStart = snap(start + first, still) - first;
      const snappedEnd = snap(start + last, still) - last;
      // An edge that found nothing comes back unmoved (0 away): the other edge's snap still wins.
      const startSnaps = snappedStart !== start;
      const endSnaps = snappedEnd !== start;
      if (startSnaps && (!endSnaps || Math.abs(snappedStart - start) <= Math.abs(snappedEnd - start))) start = snappedStart;
      else if (endSnaps) start = snappedEnd;
      // Any track takes any clip, unless it's locked; the empty space above or below the tracks makes a new one.
      const lane = project.tracks.find((t) => t.id === laneAt(e.clientY));
      const newTrack = lane ? undefined : edgeAt(e.clientY);
      const trackId = lane && !lane.locked ? lane.id : newTrack ? clip.trackId : (ghostRef.current?.trackId ?? clip.trackId);
      // Several get a new track only when they're all from one.
      const oneTrack = along.every((c) => c.trackId === clip.trackId);
      setGhost({ clipId: clip.id, ids: g.ids, start: Math.max(-first, start), trackId, newTrack: oneTrack ? newTrack : undefined });
    } else {
      g.trim = { type: "trimClip", clipId: clip.id, edge: g.mode, time: snap(getTimeAt(e.clientX, g), [clip.id], true, g.from) };
      dragged(g.from, g.trim, "Trim");
    }
  };

  onPointerUp.current = (e) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    setScrubbing(false);
    setFadeDrag(null);
    setTrimTip(null);
    if (!g) return;
    if (g.kind === "transition") return;
    if (g.kind === "box") {
      setBox(null);
      // Not drawn: a click on empty space, which moves the playhead there.
      if (!g.moved) playback.seek(snap(timeAt(e.clientX), [], false));
      return;
    }
    // A click on one of several picked clips: only that one from now on.
    if (g.kind === "clip" && !g.moved && g.mode === "move" && picks.includes(g.clipId)) onSelect(g.clipId);
    if (g.kind === "clip" && !g.moved && g.onWave) onOpenSound?.(g.clipId);
    if (g.kind !== "clip" || !g.moved) return;
    const final = ghostRef.current;
    setGhost(null);
    // A filter or effect block let go over a video or picture goes inside it (like dropping one from the panel).
    const block = project.clips.find((c) => c.id === g.clipId);
    const lane = laneAt(e.clientY);
    const time = contentRef.current ? timeAt(e.clientX) : -1;
    const into =
      g.mode === "move" && !g.ids.length && block && isBlock(block) && (block.look || block.effect) && lane
        ? project.clips.find((c) => c.trackId === lane && c.mediaId && showsPicture(project, c) && time >= c.start && time < clipEnd(c))
        : undefined;
    if (block && into) {
      api.checkpoint();
      api.editLive({
        type: "updateClip",
        clipId: into.id,
        patch: block.look ? { look: block.look, lookAmount: block.lookAmount ?? 1 } : { effect: block.effect, effectStrength: block.effectStrength, effectSpeed: block.effectSpeed },
      });
      api.editLive({ type: "deleteClip", clipId: block.id });
      onSelect(into.id);
      return;
    }
    if (g.mode === "move" && final?.newTrack) {
      const trackId = `track-${crypto.randomUUID().slice(0, 8)}`;
      api.checkpoint();
      api.editLive({ type: "addTrack", trackId, below: final.newTrack === "bottom" });
      api.editLive(moveOf({ ...final, trackId }));
      return;
    }
    if (g.mode === "move" && final) api.edit(moveOf(final));
    // Let go: what the clip now runs into makes room.
    if (g.trim) dragged(g.from, { ...g.trim, settle: true }, "Trim");
  };

  const laneChanged = (clipId: string, clientY: number) => {
    const clip = project.clips.find((c) => c.id === clipId);
    const lane = laneAt(clientY);
    return Boolean(clip && ((lane && lane !== clip.trackId) || (!lane && edgeAt(clientY))));
  };

  /** Above the top track or below the bottom one, within the timeline: where a dragged clip gets a new track. */
  const edgeAt = (clientY: number): "top" | "bottom" | undefined => {
    const lanes = [...laneRefs.current.values()].map((el) => el.getBoundingClientRect());
    const box = scrollRef.current?.getBoundingClientRect();
    if (!lanes.length || !box) return undefined;
    if (clientY >= box.top && clientY < Math.min(...lanes.map((r) => r.top))) return "top";
    if (clientY >= Math.max(...lanes.map((r) => r.bottom)) && clientY <= box.bottom) return "bottom";
    return undefined;
  };

  const startGesture = (g: Gesture) => {
    gestureRef.current = g;
    const move = (e: PointerEvent) => onPointerMove.current(e);
    const up = (e: PointerEvent) => {
      onPointerUp.current(e);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const beginDrag = (clip: Clip, mode: DragMode) => (e: ReactPointerEvent<HTMLElement>) => {
    // A right-click only opens the clip's menu: it never reaches the lane, which would move the playhead there.
    if (e.button === 2) return e.stopPropagation();
    // On a locked track a press just moves the playhead (the lane does that).
    if (e.button !== 0 || project.tracks.find((t) => t.id === clip.trackId)?.locked) return;
    e.stopPropagation();
    e.preventDefault();
    if (mode === "move" && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      // Ctrl or Shift: this clip (with its group) in or out of what's picked.
      const now = picks.length ? picks : selectedId ? [selectedId] : [];
      const own = withGroups(project, [clip.id]);
      const next = now.includes(clip.id) ? now.filter((id) => !own.includes(id)) : [...now, ...own];
      return onPick(next, next.includes(clip.id) ? clip.id : undefined);
    }
    // One of several picked: they all stay picked, to be moved together (a click without a move picks it alone).
    const several = mode === "move" ? (picks.includes(clip.id) ? picks : withGroups(project, [clip.id])) : [];
    if (!picks.includes(clip.id) || mode !== "move") onSelect(clip.id);
    startGesture({
      kind: "clip",
      clipId: clip.id,
      ids: several.length > 1 ? several : [],
      mode,
      originX: e.clientX,
      grab: timeAt(e.clientX) - clip.start,
      originEdge: mode === "end" ? clipEnd(clip) : clip.start,
      from: project,
      moved: false,
      onWave: mode === "move" && Boolean((e.target as Element).closest(".tl__wave-band")),
    });
  };

  const beginTransition = (clip: Clip) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !clip.transition || project.tracks.find((t) => t.id === clip.trackId)?.locked) return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onSelectTransition?.(clip.id);
    setFadeDrag({ clipId: clip.id, edge: "trans" });
    startGesture({ kind: "transition", clipId: clip.id, originX: e.clientX, origin: clip.transition.duration, from: project, moved: false });
  };

  /** Press on the ruler, the playhead or empty track space: move the playhead and follow the pointer. */
  const beginScrub = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    playback.pause();
    playback.seek(snap(timeAt(e.clientX), [], false));
    setScrubbing(true);
    startGesture({ kind: "scrub" });
  };

  /** Press on empty track space: a click moves the playhead there, a drag draws a box that picks the clips it touches. */
  const beginBox = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const adding = e.ctrlKey || e.metaKey || e.shiftKey;
    const keep = adding ? (picks.length ? picks : selectedId ? [selectedId] : []) : [];
    if (!adding) onSelect(null);
    playback.pause();
    const r = contentRef.current!.getBoundingClientRect();
    startGesture({ kind: "box", x: e.clientX - r.left, y: e.clientY - r.top, originX: e.clientX, originY: e.clientY, moved: false, keep });
  };

  const onMediaDrop = (track: Track) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (track.locked) return;
    const mediaId = mediaDrag.current;
    if (mediaId) api.edit({ type: "addClip", clipId: crypto.randomUUID(), mediaId, trackId: track.id, at: snap(timeAt(e.clientX)) });
    // A transition dropped a few pixels from a cut goes on that cut, however far out the timeline is zoomed (further
    // into a clip it cuts the clip there).
    else if (fxDrag.current) onDropFx(fxDrag.current, track.id, fxDrag.current.kind === "transition" ? snap(timeAt(e.clientX), [], false) : timeAt(e.clientX));
  };

  const step = RULER_STEPS.find((s) => s * pps >= 70) ?? 3600;
  const ticks: number[] = [];
  for (let t = 0; t * pps < contentWidth; t += step) ticks.push(t);

  const selected = project.clips.find((c) => c.id === selectedId);
  const selectedMedia = selected?.mediaId ? project.media.find((m) => m.id === selected.mediaId) : undefined;
  const canSplit = useTime(playback, (t) => (picks.length ? project.clips.filter((c) => picks.includes(c.id)) : selected ? [selected] : []).some((c) => t > c.start && t < clipEnd(c)));
  const canCutSilences = Boolean(selected && selectedMedia?.hasAudio && !selectedMedia.source.image);

  // The Beats menu: a marker goes on the picked clip under the playhead, or on the timeline (`clipToMark`). "Here" is
  // where the playhead was when it opened: while a video plays, Add and Remove would swap under the mouse.
  const here = beatMenu?.at ?? 0;
  const marked = clipToMark(project, selectedId, here);
  const markedHere = (marked ? clipMarks(marked) : (project.marks ?? [])).some((m) => Math.abs(m - here) < HALF_FRAME);
  const markable = (selected && clipMarks(selected).length ? clipMarks(selected) : project.marks) ?? [];

  const toggleAiMode = () => {
    if (aiMode) {
      turnAiOff();
    } else {
      setAiMode(true);
      if (selected && !isBlock(selected)) {
        setAiPick({ clipId: selected.id, start: selected.start, end: clipEnd(selected) });
      } else {
        setAiPick(null);
      }
    }
  };

  const beginPick = (clip: Clip) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    onSelect(clip.id);

    const startX = e.clientX;
    const startY = e.clientY;
    const cEnd = clipEnd(clip);
    const clamp = (t: number) => Math.max(clip.start, Math.min(cEnd, t));
    const pressTime = clamp(timeAt(e.clientX));
    let moved = false;

    const move = (ev: PointerEvent) => {
      scrollAtEdge(ev.clientX);
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4) {
        moved = true;
      }
      const cur = clamp(timeAt(ev.clientX));
      setAiPick({
        clipId: clip.id,
        start: Math.min(pressTime, cur),
        end: Math.max(pressTime, cur),
      });
    };

    const end = (ev: PointerEvent) => {
      try {
        el.releasePointerCapture?.(ev.pointerId);
      } catch {
        /* ignore */
      }
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);

      if (!moved || Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) {
        setAiPick({ clipId: clip.id, start: clip.start, end: cEnd });
      } else {
        const cur = clamp(timeAt(ev.clientX));
        const s = Math.min(pressTime, cur);
        const en = Math.max(pressTime, cur);
        setAiPick({ clipId: clip.id, start: s === en ? clip.start : s, end: s === en ? cEnd : en });
      }
    };

    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  // While a clip is being moved: it follows the pointer, and on a magnetic track the other
  // clips close up behind it and open a gap where it would land.
  const isMagnetic = (trackId: string) => Boolean(project.tracks.find((t) => t.id === trackId)?.magnetic);
  const placed = new Map<string, { start: number; trackId: string }>();
  // Headed for a new track: the clip stays put (dimmed) and the dashed "New track" outline shows where it goes.
  if (ghost && !ghost.newTrack) {
    const dragged = project.clips.find((c) => c.id === ghost.clipId);
    if (dragged && ghost.ids.length) {
      // Several: the ones in hand follow the pointer, the rest show where they'd end up.
      const after = applyEdit(project, moveOf(ghost));
      const row = (id: string) => project.tracks.findIndex((t) => t.id === id);
      const lead = after.clips.find((c) => c.id === dragged.id)!;
      const rows = row(lead.trackId) - row(dragged.trackId);
      for (const c of after.clips) placed.set(c.id, { start: c.start, trackId: c.trackId });
      for (const c of project.clips) if (ghost.ids.includes(c.id)) placed.set(c.id, { start: Math.max(0, c.start + ghost.start - dragged.start), trackId: project.tracks[row(c.trackId) + rows].id });
    } else if (dragged) {
      for (const trackId of new Set([ghost.trackId, dragged.trackId])) {
        if (!isMagnetic(trackId)) continue;
        const gapAt = trackId === ghost.trackId ? slotOn(project, trackId, dragged.id, ghost.start) : Infinity;
        packedTrack(project, trackId, dragged.id).forEach(({ clip, start }, i) => {
          placed.set(clip.id, { start: i >= gapAt ? start + clipLength(dragged) : start, trackId });
        });
      }
      placed.set(dragged.id, { start: ghost.start, trackId: ghost.trackId });
    }
  }
  const where = (c: Clip) => placed.get(c.id) ?? { start: c.start, trackId: c.trackId };
  /** Seconds a clip overlaps the one before it (its transition). */
  const overlap = (c: Clip) => {
    if (ghost) return 0;
    const prev = before.get(c.id);
    return meets(prev, c) ? transitionLength(prev, c) : 0;
  };

  // The clips only change with these, not with the playhead: while it plays they aren't drawn again every frame (536
  // clips took a quarter of each frame). Presses go through `live`, so they see the latest props and time.
  const live = useRef({ beginDrag, beginPick, beginTransition, onMediaDrop, onSelect, picks, onOpenFx, onOpenSound, timeAt });
  live.current = { beginDrag, beginPick, beginTransition, onMediaDrop, onSelect, picks, onOpenFx, onOpenSound, timeAt };
  // Lower while someone talks: each lowered clip's dips, drawn in its sound wave.
  const ducks = useMemo(() => new Map(project.clips.filter((c) => c.duck).map((c) => [c.id, duckKeys(project, c)])), [project]);
  // Each clip's last drawing, kept until something it shows changes: a drag drew every clip again on each step, to move one.
  const drawnClips = useRef(new WeakMap<Clip, { of: unknown[]; drawn: ReactNode }>());
  const lanes = useMemo(
    () =>
          project.tracks.map((track) => (
            <div
              key={track.id}
              ref={(el) => {
                if (el) laneRefs.current.set(track.id, el);
                else laneRefs.current.delete(track.id);
              }}
              className={["tl__lane", track.id === main?.id && "is-main", track.locked && "is-locked", track.hidden && "is-hidden"].filter(Boolean).join(" ")}
              style={{ height: ROW_PX[rowSize(track, overMain(track))] }}
              onPointerUp={(e) => live.current.onMediaDrop(track)(e)}
            >
              {project.clips
                .filter((c) => where(c).trackId === track.id)
                // Later clips on top, so a transition's overlap shows on the incoming clip.
                .sort((a, b) => where(a).start - where(b).start)
                .map((clip) => {
                  const media = project.media.find((m) => m.id === clip.mediaId);
                  const label = isBlock(clip) ? blockLabel(clip) : clip.shape ? shapeLabel(clip.shape) : (clip.text ?? media?.name ?? "Clip");
                  // With its transition selected, only the transition shows as selected (App keeps the clip as selectedId).
                  const isSelected = (clip.id === selectedId && selectedTransition !== clip.id) || picks.includes(clip.id);
                  const isGhost = clip.id === ghost?.clipId || Boolean(ghost?.ids.includes(clip.id));
                  const { start } = where(clip);
                  const length = clipLength(clip);
                  // Videos and pictures show their frames along the clip.
                  const picture = media?.hasVideo ? (media.source.image ? media.source.previewUrl : media.source.thumbnail) : undefined;
                  const strip = media?.hasVideo ? (strips[media.source.previewUrl] ?? (picture ? { url: picture, frames: 1 } : undefined)) : undefined;
                  // Video clips: a name bar, the frames, then a band for the sound wave.
                  const rowPx = ROW_PX[rowSize(track, overMain(track))];
                  const waveBand = media?.hasAudio && !media.source.image ? Math.max(6, Math.round(rowPx * WAVE_SHARE[track.wave ?? "m"])) : 0;
                  const classes = [
                    "tl__clip",
                    media && "is-media",
                    `is-${isBlock(clip) ? "effect" : !media ? "text" : media.hasVideo ? "video" : "audio"}`,
                    isSelected && "is-selected",
                    isGhost && "is-dragging",
                    fadeDrag?.clipId === clip.id && "is-fading",
                    trimTip?.clipId === clip.id && "is-fading",
                    media?.missing && "is-missing",
                    strip && "has-frames",
                  ].filter(Boolean);
                  const url = !media || media.source.image || media.source.live || media.source.previewProxy || small.making(media.source) ? undefined : small.urlOf(media.source);
                  const own = <T extends { clipId: string }>(x: T | null) => (x?.clipId === clip.id ? x : null);
                  const of = [media, classes.join(" "), start, pps, rowPx, waveBand, strip?.url, strip?.frames, url, overlap(clip), selectedTransition === clip.id, own(fadeDrag), own(trimTip), trackSilent(track), ducks.get(clip.id), aiMode, lookLabel(clip.look)];
                  const kept = drawnClips.current.get(clip);
                  if (kept?.of.every((v, i) => v === of[i])) return kept.drawn;
                  const drawn = (
                    <div
                      key={clip.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      aria-label={`${label}, ${formatClock(clip.start)} to ${formatClock(clipEnd(clip))}`}
                      className={classes.join(" ")}
                      style={{ left: start * pps, width: Math.max(4, length * pps) }}
                      onPointerDown={(e) => (aiMode ? live.current.beginPick(clip) : live.current.beginDrag(clip, "move"))(e)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (!live.current.picks.includes(clip.id)) live.current.onSelect(clip.id);
                        // Inside it, not on its very edge, where Split has nothing to cut: there, where it was clicked.
                        const { time } = playback;
                        const onClip = time > clip.start + MIN_CLIP && time < clipEnd(clip) - MIN_CLIP;
                        setClipMenu({ clipId: clip.id, x: e.clientX, y: e.clientY, time: onClip ? time : live.current.timeAt(e.clientX) });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          live.current.onSelect(clip.id);
                        }
                      }}
                    >
                      {strip && media && (
                        <ClipFrames
                        clip={clip}
                        strip={strip}
                        pps={pps}
                        cellHeight={rowPx - 10 - LABEL_PX - waveBand}
                        duration={media.source.image ? 0 : media.source.duration}
                        url={url}
                        hls={media.source.previewHls}
                        left={start * pps}
                      />
                      )}
                      {clip.fadeIn > 0 && <span className="tl__fade is-in" style={{ width: clip.fadeIn * pps }} aria-hidden="true" />}
                      {clip.fadeOut > 0 && <span className="tl__fade is-out" style={{ width: clip.fadeOut * pps }} aria-hidden="true" />}
                      {/* A text's animations: where the in and the out play, and a loop along the whole clip. */}
                      {clip.anim?.in && <span className="tl__anim is-in" style={{ width: animSpans(clip).in * pps }} aria-hidden="true" />}
                      {clip.anim?.out && <span className="tl__anim is-out" style={{ width: animSpans(clip).out * pps }} aria-hidden="true" />}
                      {clip.anim?.loop && <span className="tl__anim is-loop" aria-hidden="true" />}
                      {overlap(clip) > 0 && clip.transition && (
                        <span
                          className={selectedTransition === clip.id ? "tl__trans is-selected" : "tl__trans"}
                          style={{ width: Math.max(14, overlap(clip) * pps) }}
                          title="Click to set it up; drag left or right to change its length"
                          onPointerDown={(e) => live.current.beginTransition(clip)(e)}
                          aria-hidden="true"
                        >
                          <Icon name="transition" size={12} />
                          {(selectedTransition === clip.id || (fadeDrag?.clipId === clip.id && fadeDrag.edge === "trans")) && (
                            <span className="tl__fade-tip mono">
                              {TRANSITION_KINDS.find((t) => t.kind === clip.transition?.kind)?.label} {fadeLength(clip.transition.duration)}
                            </span>
                          )}
                        </span>
                      )}
                      {media?.hasAudio && !media.source.image && (
                        // Clicked (not dragged), it opens the Sound panel (onPointerUp); a fade shows as the wave itself getting smaller.
                        <div className="tl__wave-band" style={media.hasVideo ? { height: `${waveBand}px` } : undefined} title="Click for volume and sound fades">
                          <ClipWave clip={clip} media={media} bars={Math.min(1500, Math.max(8, Math.round((length * pps) / 4)))} muted={trackSilent(track)} duck={ducks.get(clip.id)} />
                        </div>
                      )}
                      {media?.source.chapters
                        ?.filter((ch) => ch.start > clip.in + 0.2 && ch.start < clip.out - 0.2)
                        .map((ch) => {
                          const frac = (clip.reverse ? clip.out - ch.start : ch.start - clip.in) / Math.max(0.1, clip.out - clip.in);
                          return <span key={ch.start} className="tl__chapter" style={{ left: `${frac * 100}%` }} title={ch.title} />;
                        })}
                      {(clip.beats || clip.marks) && <Marks at={clipMarks(clip).map((t) => (t - clip.start) * pps)} />}
                      {/* Keyframes: a ◇ at each; a click takes the playhead there. */}
                      {clip.keys &&
                        keyMoments(clip)
                          .filter((t) => t >= -SAME_MOMENT && t <= length + SAME_MOMENT)
                          .map((t) => (
                            <button
                              key={t}
                              type="button"
                              className="tl__key"
                              style={{ left: t * pps }}
                              aria-label={`Keyframe at ${formatClock(start + t)}`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                live.current.onSelect(clip.id);
                                playback.seek(start + t);
                              }}
                            />
                          ))}
                      <span className="tl__trim is-start" title="Drag to trim start" onPointerDown={(e) => live.current.beginDrag(clip, "start")(e)} aria-hidden="true" />
                      {/* "#t=" marks a video's address (shown as a frame elsewhere), which an <img> can't draw. */}
                      {!strip && (media?.source.thumbnail || (media?.source.image && media.source.previewUrl)) && !media.source.thumbnail?.includes("#t=") && (
                        <img
                          className="tl__thumb"
                          src={media.source.thumbnail || media.source.previewUrl}
                          alt=""
                          draggable={false}
                          aria-hidden="true"
                        />
                      )}
                      <span className="tl__label">
                        <span className="tl__name truncate">
                          {isBlock(clip) && <Icon name={clip.effect ? "sparkle" : clip.look ? "blend" : "sliders"} size={12} />}
                          {/* A filter and an effect inside the clip (dropped on it): small badges in its name bar, so the
                              clip itself stays free to click; each opens its settings. */}
                          {clip.mediaId &&
                            ([
                              ["filters", "blend", lookLabel(clip.look)],
                              ["effects", "sparkle", PICTURE_EFFECTS.find((f) => f.id === clip.effect)?.label],
                            ] as const).map(
                              ([tab, icon, name]) =>
                                name && (
                                  <button
                                    key={tab}
                                    type="button"
                                    className="tl__badge"
                                    title={`${tab === "filters" ? "Filter" : "Effect"}: ${name} (click for its settings)`}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onClick={() => live.current.onOpenFx?.(clip.id, tab)}
                                  >
                                    <Icon name={icon} size={12} />
                                  </button>
                                ),
                            )}
                          {media?.hasAudio && !media.source.image && clip.volume <= 0 && (
                            <button
                              type="button"
                              className="tl__badge"
                              title="Sound off: click for volume"
                              aria-label="Sound off: open the sound settings"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => live.current.onOpenSound?.(clip.id)}
                            >
                              <Icon name="volumeOff" size={12} />
                            </button>
                          )}
                          {media?.missing && "Missing · "}
                          {label}
                        </span>
                        {(media || isBlock(clip)) && <span className="tl__length mono">{media ? formatTimecode(length) : fadeLength(length)}</span>}
                      </span>
                      {(clip.speed !== 1 || clip.curve || clip.reverse) && (
                        <span className="tl__tag mono">
                          {clip.reverse ? "◀ " : ""}
                          {clip.curve ? "curve" : clip.speed !== 1 ? `${clip.speed}×` : ""}
                          {clip.smooth && clip.speed < 1 && !clip.curve ? " smooth" : ""}
                        </span>
                      )}
                      {trimTip?.clipId === clip.id && <span className={`tl__fade-tip mono tl__trim-tip is-${trimTip.edge}`}>{fadeLength(length)}</span>}
                      <span className="tl__trim is-end" title="Drag to change duration" onPointerDown={(e) => live.current.beginDrag(clip, "end")(e)} aria-hidden="true" />
                    </div>
                  );
                  drawnClips.current.set(clip, { of, drawn });
                  return drawn;
                })}
              {recording && recording.trackId === track.id && <RecordingClip recording={recording} pps={pps} />}
              {aiMode && aiPick && (() => {
                const c = project.clips.find((cl) => cl.id === aiPick.clipId);
                if (!c || where(c).trackId !== track.id) return null;
                return (
                  <div
                    ref={pickRef}
                    className="tl__ai-pick"
                    style={{
                      left: aiPick.start * pps,
                      width: Math.max(0, (aiPick.end - aiPick.start) * pps),
                      top: 2,
                      bottom: 2,
                    }}
                    aria-hidden="true"
                  />
                );
              })()}
            </div>
          )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, before, ghost, pps, selectedId, picks, selectedTransition, fadeDrag, trimTip, strips, aiMode, aiPick, recording],
  );

  // The tracks' buttons: drawn again when the project or their menus change, not on every step of playback.
  const heads = useMemo(
    () =>
      project.tracks.map((track) => {
        const clipCount = project.clips.filter((c) => c.trackId === track.id).length;
        const name = trackLabel(project, track);
        const menuOpen = menu?.trackId === track.id;
        return (
          <div key={track.id} className={track.id === main?.id ? "tl__head is-main" : "tl__head"} style={{ height: ROW_PX[rowSize(track, overMain(track))] }} role="group" aria-label={name}>
            {track.id === main?.id ? (
              <button
                type="button"
                className="tl__cover"
                aria-label="Cover"
                aria-haspopup="menu"
                aria-expanded={Boolean(coverMenu)}
                title="The project's cover: shown for it in Craftora and built into exported videos"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setCoverMenu(coverMenu ? null : { x: r.left, y: r.bottom + 4 });
                }}
              >
                {project.cover ? <img src={project.cover} alt="" /> : <Icon name="image" size={13} />}
              </button>
            ) : (
              <span className="tl__head-gap" aria-hidden="true" />
            )}
            {track.id === main?.id && <span className="tl__head-gap" aria-hidden="true" />}
            <button
              type="button"
              className="tl__head-btn is-state"
              aria-pressed={Boolean(track.locked)}
              aria-label={track.locked ? `Unlock ${name}` : `Lock ${name}`}
              title={track.locked ? "Locked: its clips can't be moved or changed. Click to unlock." : "Lock this track"}
              onClick={() => api.edit({ type: "updateTrack", trackId: track.id, patch: { locked: !track.locked || undefined } })}
            >
              <Icon name={track.locked ? "lock" : "unlock"} size={12} />
            </button>
            {/* Every track has the same three buttons. */}
            <button
              type="button"
              className="tl__head-btn is-state"
              aria-pressed={Boolean(track.hidden)}
              aria-label={track.hidden ? `Show ${name}` : `Hide ${name}`}
              title={track.hidden ? "Hidden from the preview and the export. Click to show." : "Hide its pictures, text and effects (the sound still plays)"}
              onClick={() => api.edit({ type: "updateTrack", trackId: track.id, patch: { hidden: !track.hidden || undefined } })}
            >
              <Icon name={track.hidden ? "eyeOff" : "eye"} size={12} />
            </button>
            <button
              type="button"
              className="tl__head-btn is-state"
              aria-pressed={Boolean(track.muted)}
              aria-label={track.muted ? `Unmute ${name}` : `Mute ${name}`}
              title={track.muted ? "Track is muted. Click to unmute." : "Mute this track"}
              onClick={() => api.edit({ type: "setTrackMuted", trackId: track.id, muted: !track.muted })}
            >
              <Icon name={track.muted ? "volumeOff" : "volume"} size={12} />
            </button>
            <div
              className="tl__head-more"
              onBlur={(e) => {
                // The menu is drawn on the page itself (a portal), outside this box in the page.
                if (!e.currentTarget.contains(e.relatedTarget) && !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".tl__track-menu"))) setMenu(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && menu) {
                  e.preventDefault();
                  setMenu(null);
                }
              }}
            >
              <button
                type="button"
                className="tl__head-btn"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label={`More for ${name}`}
                title="Track height, waveform size and more"
                onPointerEnter={(e) => {
                  // A plain mouse hover; not while dragging something across the heads.
                  if (e.pointerType !== "mouse" || e.buttons) return;
                  keepMenu();
                  if (!menuOpen) openTrackMenu(track.id, e.currentTarget);
                }}
                onPointerLeave={hideMenuSoon}
                onClick={(e) => {
                  // Keyboard (and touch) still toggle it; a mouse click keeps the menu the hover opened.
                  if (e.detail > 0 && menuOpen) return;
                  if (menuOpen) setMenu(null);
                  else openTrackMenu(track.id, e.currentTarget);
                }}
              >
                <Icon name="more" size={12} />
              </button>
              {menuOpen && createPortal(
                // On the page itself, so the timeline's scrolling box (and a glass theme's blur) can't cut it off.
                <div className="tl__menu tl__track-menu" role="menu" onPointerEnter={keepMenu} onPointerLeave={hideMenuSoon} style={{ position: "fixed", left: menu.x, ...(menu.up ? { top: "auto", bottom: menu.y } : { top: menu.y }) }}>
                  <p className="tl__menu-label">Track height</p>
                  <div className="tl__sizes" role="group" aria-label="Track height">
                    {SIZES.map(({ size, label }) => (
                      <button
                        key={size}
                        type="button"
                        role="menuitemradio"
                        aria-checked={rowSize(track, overMain(track)) === size}
                        autoFocus={rowSize(track, overMain(track)) === size}
                        onClick={() => api.edit({ type: "updateTrack", trackId: track.id, patch: { height: size } })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="tl__menu-label">Waveform size</p>
                  <div className="tl__sizes" role="group" aria-label="Waveform size">
                    {SIZES.map(({ size, label }) => (
                      <button
                        key={size}
                        type="button"
                        role="menuitemradio"
                        aria-checked={(track.wave ?? "m") === size}
                        onClick={() => api.edit({ type: "updateTrack", trackId: track.id, patch: { wave: size === "m" ? undefined : size } })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={Boolean(track.magnetic)}
                    title="Clips stay back to back and can have transitions"
                    onClick={() => {
                      setMenu(null);
                      api.edit({ type: "setMagnetic", trackId: track.id, magnetic: !track.magnetic });
                    }}
                  >
                    <Icon name="magnet" size={13} />
                    {track.magnetic ? "Magnet on" : "Magnet off"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    title={clipCount ? `Removes its ${clipCount} clip${clipCount === 1 ? "" : "s"} too (Ctrl+Z brings it back)` : undefined}
                    onClick={() => {
                      setMenu(null);
                      api.edit({ type: "removeTrack", trackId: track.id });
                    }}
                  >
                    <Icon name="trash" size={13} />
                    Remove track
                  </button>
                </div>,
                document.body,
              )}
            </div>
          </div>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, menu, coverMenu],
  );

  return (
    <section ref={sectionRef} className="tl" aria-label="Timeline">
      {/* Over the whole window (a portal: the glass theme's blur would hold a fixed layer inside the timeline). */}
      {scrubbing && createPortal(<div className="tl__scrub-cursor" aria-hidden="true" />, document.body)}
      <div className="tl__toolbar" role="toolbar" aria-label="Timeline tools">
        <button type="button" className="btn btn--icon" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={api.undo} disabled={!api.canUndo}>
          <Icon name="undo" />
        </button>
        <button type="button" className="btn btn--icon" aria-label="Redo" title="Redo (Ctrl+Y)" onClick={api.redo} disabled={!api.canRedo}>
          <Icon name="redo" />
        </button>
        <span className="tl__sep" aria-hidden="true" />
        <button type="button" className="btn btn--ghost" title="Split at the playhead (S)" onClick={onSplit} disabled={!canSplit}>
          <Icon name="scissors" size={14} />
          Split
        </button>
        <button type="button" className="btn btn--ghost" title="Duplicate the selected clip (Ctrl+D)" onClick={onDuplicate} disabled={!selected}>
          <Icon name="copy" size={14} />
          Duplicate
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          title="Find and cut out silent pauses in the selected clip"
          onClick={onCutSilences}
          disabled={!canCutSilences || cuttingSilences}
        >
          <Icon name="waveform" size={14} />
          {cuttingSilences ? "Cutting…" : "Cut silences"}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          title="Mark the beats, or a moment of your own, for clips to snap to"
          aria-haspopup="menu"
          aria-expanded={Boolean(beatMenu)}
          disabled={findingBeats}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setBeatMenu({ x: r.left, y: r.bottom + 4, at: playback.time });
          }}
        >
          <Icon name="music" size={14} />
          {findingBeats ? "Listening…" : "Beats"}
        </button>
        {beatMenu && (
          <ContextMenu
            x={beatMenu.x}
            y={beatMenu.y}
            label="Beats"
            onClose={() => setBeatMenu(null)}
            items={[
              ...(canCutSilences
                ? [
                    { label: "Mark every beat", onClick: () => onMarkBeats(1) },
                    { label: "Mark every 2nd beat", onClick: () => onMarkBeats(2) },
                    { label: "Mark every 4th beat", onClick: () => onMarkBeats(4) },
                    "sep" as const,
                  ]
                : []),
              { label: markedHere ? "Remove the marker here" : "Add a marker here", shortcut: "M", onClick: () => api.edit({ type: "toggleMark", at: here, clipId: selectedId ?? undefined }) },
              ...(markable.length ? [{ label: "Clear markers", onClick: () => api.edit({ type: "clearMarks", clipId: selected && clipMarks(selected).length ? selected.id : undefined }) }] : []),
            ]}
          />
        )}
        <button type="button" className="btn btn--ghost" title="Delete the selected clip (Delete)" onClick={onDelete} disabled={!selected}>
          <Icon name="trash" size={14} />
          Delete
        </button>
        <span className="tl__sep" aria-hidden="true" />
        <button type="button" className="btn btn--ghost" title="Add text at the playhead (T)" onClick={onAddText}>
          <Icon name="text" size={14} />
          Text
        </button>
        <button type="button" className="btn btn--ghost" aria-pressed={Boolean(keyframe?.on)} disabled={!keyframe || keyframe.disabled} onClick={keyframe?.toggle}>
          <Icon name="diamond" size={14} />
          Keyframe
        </button>
        {onRecordVoice && (
          <button type="button" className="btn btn--ghost" title="Record your voice over the video, from the playhead" onClick={onRecordVoice}>
            <Icon name="mic" size={14} />
            Voice-over
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost"
          title="Add a track at the top: it takes videos, pictures, sound, text and effects"
          onClick={() => api.edit({ type: "addTrack", trackId: `track-${crypto.randomUUID().slice(0, 8)}` })}
        >
          <Icon name="plus" size={14} />
          Track
        </button>
        {onAiEdit && (
          <>
            <span className="tl__sep" aria-hidden="true" />
            <div className="tl__ai-wrap">
              <button
                type="button"
                className="btn btn--ghost"
                aria-pressed={aiMode}
                title="Pick part of a clip and tell the AI what to change"
                onClick={toggleAiMode}
              >
                <Icon name="sparkle" size={14} />
                AI edit
              </button>
              {aiMode && !aiPick && (
                <div className="tl__ai-hint" role="status">
                  Drag over a clip to pick the part to edit
                </div>
              )}
            </div>
          </>
        )}
        {/* Like the popular editor: fit, then out, a slider, in; all but fit zoom about the playhead. */}
        <div className="tl__zoom">
          <button type="button" className="btn btn--icon" aria-label="Zoom to fit timeline" title="Zoom to fit timeline (Shift+Z)" onClick={fit}>
            <Icon name="fit" size={14} />
          </button>
          <button type="button" className="btn btn--icon" aria-label="Zoom out" title="Zoom out" onClick={() => zoomTo(pps / 1.5)}>
            <Icon name="minus" size={14} />
          </button>
          <input
            type="range"
            className="tl__zoom-slider"
            aria-label="Zoom"
            min={0}
            max={100}
            step={0.5}
            value={(100 * Math.log(pps / minPps)) / Math.log(MAX_PPS / minPps)}
            onChange={(e) => zoomTo(minPps * (MAX_PPS / minPps) ** (Number(e.target.value) / 100))}
          />
          {/* 100% = the whole edit fits (the button on the left); more is zoomed in. */}
          <span className="tl__zoom-pct mono" aria-live="polite">{Math.round((100 * pps) / fitPps)}%</span>
          <button type="button" className="btn btn--icon" aria-label="Zoom in" title="Zoom in" onClick={() => zoomTo(pps * 1.5)}>
            <Icon name="plus" size={14} />
          </button>
        </div>
      </div>

      <div className="tl__body">
        <div className={headsWidth < (HEADS_FULL + HEADS_COMPACT) / 2 ? "tl__heads is-compact" : "tl__heads"} style={{ width: headsWidth, paddingBottom: scrollbar }}>
          <div className="tl__ruler-spacer" />
          <div className="tl__lanes">
          {heads}
          {/* The new track a voice-over being recorded will get: an empty head (tracks are unnamed). */}
          {recording?.trackId === null && <div className="tl__head is-recording" style={{ height: ROW_PX.m }} role="group" aria-label="Voice-over" />}
          </div>
        </div>
        {/* The line between the track buttons and the clips: drag it to make them compact, and back. */}
        <div
          className={headsDrag === null ? "tl__heads-toggle" : "tl__heads-toggle is-dragging"}
          role="separator"
          aria-orientation="vertical"
          aria-label="Track buttons: drag, or press the left and right arrows, to make them compact or full"
          title={headsCompact ? "Expand panel" : "Hide panel"}
          tabIndex={0}
          onPointerDown={dragHeads}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              compactHeads(e.key === "ArrowLeft");
            }
          }}
        />

        <div
          ref={scrollRef}
          className="tl__scroll"
        >
          {/* A press anywhere here (a track, or the empty space above and below them) moves the playhead;
              the ruler and clips handle their own presses. */}
          <div
            ref={contentRef}
            className="tl__content"
            style={{ width: contentWidth }}
            onPointerDown={beginBox}
            onPointerUp={(e) => {
              if (fxDrag.current && !(e.target as Element).closest(".tl__lane")) onDropFx(fxDrag.current, null, timeAt(e.clientX));
            }}
          >
            <div className="tl__ruler mono" style={{ "--minor": `${(step * pps) / 5}px` } as CSSProperties} onPointerDown={beginScrub}>
              {ticks.map((t) => (
                <span key={t} style={{ left: t * pps }}>
                  {/* Between whole seconds (zoomed right in), the frame within the second, as the popular editor marks it. */}
                  {Number.isInteger(t) ? formatClock(t) : `${Math.round((t % 1) * FPS)}f`}
                </span>
              ))}
              <Marks at={(project.marks ?? []).map((t) => t * pps)} />
            </div>

            <div className="tl__lanes">
            <TimelineView.Provider value={view}>
            {ghost?.newTrack &&
              (() => {
                const dragged = project.clips.find((c) => c.id === ghost.clipId);
                const all = project.clips.filter((c) => c === dragged || ghost.ids.includes(c.id));
                const first = Math.min(...all.map((c) => c.start));
                return (
                  dragged && (
                    <div
                      className={`tl__new-track is-${ghost.newTrack}`}
                      style={{ left: (ghost.start + first - dragged.start) * pps, width: Math.max(4, (Math.max(...all.map(clipEnd)) - first) * pps) }}
                      aria-hidden="true"
                    >
                      New track
                    </div>
                  )
                );
              })()}
            {lanes}
            </TimelineView.Provider>
            {/* Not a real track yet: no laneRefs entry, takes no drops. */}
            {recording?.trackId === null && (
              <div className="tl__lane is-recording" style={{ height: ROW_PX.m }}>
                <RecordingClip recording={recording} pps={pps} />
              </div>
            )}
            </div>

            {coverMenu && createPortal(
              <>
                {/* Presses stop here: through the portal they'd still reach the timeline, moving the playhead. */}
                <div
                  className="tl__menu-catcher"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setCoverMenu(null);
                  }}
                />
                <div
                  className="tl__menu tl__clip-menu"
                  role="menu"
                  aria-label="Cover"
                  onPointerDown={(e) => e.stopPropagation()}
                  style={{ position: "fixed", left: coverMenu.x, top: Math.min(coverMenu.y, window.innerHeight - 140) }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setCoverMenu(null);
                    }
                  }}
                >
                  {(
                    [
                      ["frame", "Use the frame at the playhead", "camera"],
                      ["picture", "Pick a picture…", "image"],
                      ["remove", "No cover", "x"],
                    ] as const
                  ).map(([choice, label, icon], i) => (
                    <button
                      key={choice}
                      type="button"
                      role="menuitem"
                      autoFocus={i === 0}
                      disabled={choice === "remove" && !project.cover}
                      onClick={() => {
                        setCoverMenu(null);
                        onCover(choice);
                      }}
                    >
                      <Icon name={icon} size={13} />
                      <span className="tl__menu-text">{label}</span>
                    </button>
                  ))}
                </div>
              </>,
              document.body,
            )}
            {clipMenu && (() => {
              const clip = project.clips.find((c) => c.id === clipMenu.clipId);
              if (!clip) return null;
              const track = project.tracks.find((t) => t.id === clip.trackId);
              const media = project.media.find((m) => m.id === clip.mediaId);
              return (
                <ClipMenu
                  x={clipMenu.x}
                  y={clipMenu.y}
                  clip={clip}
                  picture={Boolean(media?.hasVideo)}
                  video={Boolean(media && !media.source.image)}
                  local={Boolean(media?.source.local)}
                  locked={Boolean(track?.locked)}
                  canPaste={canPaste}
                  sound={Boolean(media?.hasAudio)}
                  several={picks.includes(clip.id) ? picks.length : 0}
                  grouped={project.clips.some((c) => c.group && picks.includes(c.id))}
                  canPasteEffects={canPasteEffects}
                  onPick={(command) => {
                    setClipMenu(null);
                    onClipCommand(command, clip, clipMenu.time);
                  }}
                  onClose={() => setClipMenu(null)}
                />
              );
            })()}

            {box && <div className="tl__box" style={box} aria-hidden="true" />}
            <Playhead playback={playback} pps={pps} scrollRef={scrollRef} />
            {project.clips.length === 0 && (
              <p className="tl__empty">Drag media here from the left, or press + on a file to add it.</p>
            )}
            {aiMode && aiPick && (
              <AiEditBox
                pickRef={pickRef}
                aiPick={aiPick}
                pps={pps}
                scrollRef={scrollRef}
                onClose={turnAiOff}
                onSend={(text) => {
                  onAiEdit?.({ ...aiPick, text });
                  turnAiOff();
                }}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** The red line where the playhead is; the timeline scrolls along with it while it plays. */
function Playhead({ playback, pps, scrollRef }: { playback: Playback; pps: number; scrollRef: RefObject<HTMLDivElement | null> }) {
  const x = useTime(playback) * pps;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playback.playing) return;
    if (x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - 80;
    else if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
  }, [x, playback.playing, scrollRef]);
  return <div className="tl__playhead" style={{ transform: `translateX(${Math.round(x * devicePixelRatio) / devicePixelRatio}px)` }} aria-hidden="true" />;
}

/** Markers: a dot at each place (pixels), all in one drawing however many beats there are. */
function Marks({ at }: { at: number[] }) {
  return (
    <svg className="tl__marks" aria-hidden="true">
      <path d={at.map((x) => `M${x.toFixed(1)} 4h0`).join("")} />
    </svg>
  );
}

/**
 * A clip's sound wave. Drawn again only when the clip, its media, the zoom or mute change, not on
 * every frame of playback (a long clip has up to 1,500 bars).
 */
const ClipWave = memo(function ClipWave({ clip, media, bars, muted, duck, height }: { clip: Clip; media: MediaItem; bars: number; muted: boolean; duck?: [number, number][]; height?: string }) {
  return (
    <span className="tl__wave" style={height ? { height } : undefined} aria-hidden="true">
      {clipPeaks(clip, media, bars, muted, duck).map((h, i) => (
        <span key={i} style={{ height: `${h}%` }} />
      ))}
    </span>
  );
});

/**
 * A voice-over being recorded: a red clip from where the take started to now, the microphone's wave growing inside
 * it. Not a real clip: nothing to press (CSS lets clicks through).
 */
function RecordingClip({ recording, pps }: { recording: NonNullable<TimelineEditorProps["recording"]>; pps: number }) {
  const { levels } = recording;
  const length = recording.end - recording.start;
  const width = Math.max(4, length * pps);
  // At most 1,500 bars, and no more than fit at 2 px each (1 px bar + 1 px gap, .tl__wave's grid), so the wave never
  // runs past the clip's end: neighbours merge into their loudest.
  const group = Math.ceil(levels.length / Math.min(1500, Math.max(1, Math.floor(width / 2))));
  const bars = group <= 1 ? levels : Array.from({ length: Math.ceil(levels.length / group) }, (_, i) => Math.max(...levels.slice(i * group, (i + 1) * group)));
  return (
    <div className="tl__clip is-audio is-recording" style={{ left: recording.start * pps, width }} aria-label="Voice-over, recording">
      <span className="tl__label">
        <span className="tl__name truncate">
          <span className="tl__rec-dot" aria-hidden="true" />
          Recording
        </span>
        <span className="tl__length mono">{formatTimecode(length)}</span>
      </span>
      <span className="tl__wave" aria-hidden="true">
        {bars.map((level, i) => (
          <span key={i} style={{ height: `${Math.max(4, level * 100)}%` }} />
        ))}
      </span>
    </div>
  );
}

/** Media seconds a zoomed-in cell's own frame is rounded to, so scrolling back and zooming reuse frames already made. */
const CELL_STEPS = [0.125, 0.25, 0.5, 1, 2, 5, 10, 15, 30];

/**
 * A video clip's frames along it: as many as fit at their own shape, each the frame of the moment it sits over (so
 * trimmed, slowed or reversed clips show the right ones), drawn only from `from` to `to` (px into the clip: the view and
 * a view either side). Zoomed out they come from the filmstrip, set once as a CSS variable; zoomed in past it, each cell
 * gets the frame at its own time (`url`: the video it's read from, `hls` when a stream playlist), showing the filmstrip's until it's
 * made. `duration` 0: a still picture.
 */
/** The lanes' scroll (in 256 px steps) and width: only the frames (`ClipFrames`) redraw as they scroll, not every clip. */
const TimelineView = createContext({ x: 0, width: 0 });

const ClipFrames = memo(function ClipFrames({ clip, strip, pps, cellHeight, duration, url, hls, left }: { clip: Clip; strip: Strip; pps: number; cellHeight: number; duration: number; url?: string; hls?: boolean; left: number }) {
  const view = useContext(TimelineView);
  const [from, to] = [view.x - view.width - left, view.x + 2 * view.width - left];
  const [, setMade] = useState(0);
  const inView = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const cell = (Math.max(12, cellHeight) * 16) / 9;
  const count = Math.max(1, Math.ceil((clipLength(clip) * pps) / cell));
  const first = Math.max(0, Math.floor(from / cell));
  const last = Math.min(count - 1, Math.ceil(to / cell));
  const mediaAt = (j: number) => mediaTimeAt(clip, Math.min(clip.start + ((j + 0.5) * cell) / pps, clipEnd(clip)));
  const stripFrame = (j: number) => (strip.frames === 1 || duration <= 0 ? 0 : Math.min(strip.frames - 1, Math.max(0, Math.floor((mediaAt(j) / duration) * strip.frames))));
  // Own frames once a cell covers less than the filmstrip's frames apart.
  const span = (cell / pps) * averageSpeed(clip);
  const step = url && duration > 0 && span < (duration / strip.frames) * 0.75 ? ([...CELL_STEPS].reverse().find((s) => s <= span) ?? CELL_STEPS[0]) : 0;
  const ownTime = (j: number) => Math.min(Math.max(0, duration - 0.05), Math.round(mediaAt(j) / step) * step);
  const cells = Array.from({ length: Math.max(0, last - first + 1) }, (_, k) => first + k);
  useEffect(() => {
    if (!step || !url) return void (inView.current = new Set());
    const missing = cells.filter((j) => cellFrame(url, ownTime(j)) === undefined);
    inView.current = new Set(missing.map((j) => String(ownTime(j))));
    // The view is the middle third of from–to: its frames first, then those after it, then those before.
    const third = (to - from) / 3;
    const rank = (j: number) => (j * cell < from + third ? 2 : j * cell > to - third ? 1 : 0);
    for (const j of missing) {
      const t = ownTime(j);
      askCellFrame(url, t, rank(j), () => alive.current && inView.current.has(String(t)), () => alive.current && setMade((n) => n + 1), hls);
    }
  });
  const size = `${strip.frames * cell}px 100%`;
  return (
    <span className="tl__frames" style={{ "--strip": `url("${strip.url}")` } as CSSProperties} aria-hidden="true">
      {cells.map((j, k) => {
        const own = step && url ? cellFrame(url, ownTime(j)) : undefined;
        const place = k === 0 ? { marginLeft: first * cell } : undefined;
        return own ? (
          <span key={j} style={{ ...place, width: cell, backgroundImage: `url("${own}")`, backgroundSize: "cover", backgroundPosition: "center" }} />
        ) : (
          <span key={j} style={{ ...place, width: cell, backgroundSize: size, backgroundPosition: `${-stripFrame(j) * cell}px center` }} />
        );
      })}
    </span>
  );
});

/**
 * A clip's right-click menu: copy, cut, paste, delete, delete and close gap, split, duplicate, Edit ▸ (freeze,
 * reverse, mirror, rotate, crop), Speed ▸, mute, copy/paste effects, export it, replace it, open its file. Escape or
 * a click anywhere else closes it.
 */
function ClipMenu({
  x,
  y,
  clip,
  picture,
  video,
  local,
  locked,
  canPaste,
  sound,
  several,
  grouped,
  canPasteEffects,
  onPick,
  onClose,
}: {
  x: number;
  y: number;
  clip: Clip;
  /** A picture on a video track: mirror, rotate and crop apply. */
  picture: boolean;
  /** Moving media (not a still picture or text): freeze and reverse apply. */
  video: boolean;
  /** A file on this PC: it has a folder to open. */
  local: boolean;
  /** On a locked track: only what doesn't change it. */
  locked: boolean;
  canPaste: boolean;
  /** Media with sound: Mute applies. */
  sound: boolean;
  /** How many clips are picked with it (0: it alone): the menu then only has what goes for all of them. */
  several: number;
  /** Some of them are a group: Ungroup applies. */
  grouped: boolean;
  /** Copy effects was used: Paste effects applies. */
  canPasteEffects: boolean;
  onPick: (command: ClipCommand) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<"edit" | "speed" | null>(null);
  // It takes the keyboard as it opens: without it, Escape and the arrows did nothing.
  const menu = useRef<HTMLDivElement>(null);
  useFocusBack(menu);
  useLayoutEffect(() => {
    keepInside(menu.current);
    menu.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);
  // Closing waits a moment, so the pointer can cut across the rows below on its way into the list.
  const closing = useRef(0);
  const hold = (which: "edit" | "speed", show: boolean) => {
    window.clearTimeout(closing.current);
    if (show) setOpen(which);
    else closing.current = window.setTimeout(() => setOpen((o) => (o === which ? null : o)), 350);
  };
  useEffect(() => () => window.clearTimeout(closing.current), []);
  const closeList = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowLeft") return;
    e.preventDefault();
    setOpen(null);
    e.currentTarget.querySelector("button")?.focus();
  };
  const item = (command: ClipCommand, label: string, icon: IconName | undefined, enabled: boolean, keys?: string, checked?: boolean) => (
    <button
      key={command}
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      disabled={!enabled}
      onClick={() => onPick(command)}
    >
      {icon && <Icon name={icon} size={13} />}
      <span className="tl__menu-text">{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  const media = Boolean(clip.mediaId);
  return createPortal(
    <>
      {/* Presses stop here: React passes them through the portal to the timeline, which would move the playhead and
          drop the selection (Paste and Freeze frame then used the wrong time). */}
      <div
        className="tl__menu-catcher"
        onPointerDown={(e) => {
          e.stopPropagation();
          onClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menu}
        className="tl__menu tl__clip-menu"
        role="menu"
        aria-label="Clip"
        onPointerDown={(e) => e.stopPropagation()}
        style={{ position: "fixed", left: x, top: y }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // Or the app lets go of the clip too.
            e.preventDefault();
            onClose();
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            // Up and down through the menu's buttons.
            e.preventDefault();
            const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
            const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }
        }}
      >
        {several > 0 && <p className="tl__menu-label">{several} clips picked</p>}
        {item("copy", "Copy", "copy", true, "Ctrl C")}
        {item("cut", "Cut", "scissors", !locked, "Ctrl X")}
        {item("paste", "Paste", "clipboard", canPaste, "Ctrl V")}
        {item("delete", "Delete", "trash", !locked, "Del")}
        {item("deleteGap", "Delete and close gap", "trash", !locked)}
        <hr />
        {item("split", "Split", "scissors", !locked, "S")}
        {item("duplicate", "Duplicate", "plus", !locked, "Ctrl D")}
        {several > 0 && (
          <>
            <hr />
            {item("group", "Group", "folder", true, "Ctrl G")}
            {grouped && item("ungroup", "Ungroup", "folder", true, "Ctrl Shift G")}
          </>
        )}
        {!several && (
        <>
        <hr />
        <div className="tl__submenu" onMouseEnter={() => hold("edit", true)} onMouseLeave={() => hold("edit", false)} onKeyDown={closeList}>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === "edit"}
            disabled={locked || !(video || picture)}
            // Hovering already opened it: a click must not close it again.
            onClick={() => setOpen("edit")}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight") return;
              e.preventDefault();
              setOpen("edit");
            }}
          >
            <Icon name="sliders" size={13} />
            <span className="tl__menu-text">Edit</span>
            <span aria-hidden="true">›</span>
          </button>
          {open === "edit" && (
            <div
              ref={keepInside}
              className="tl__menu tl__submenu-list"
              role="menu"
              aria-label="Edit"
            >
              {item("freeze", "Freeze frame", "snowflake", video && picture)}
              {item("reverse", "Reverse", "rotate", video, undefined, clip.reverse)}
              {item("mirror", "Mirror", "flip", picture, undefined, clip.mirror)}
              {item("rotate", `Rotate${clip.rotate ? ` · ${clip.rotate}°` : ""}`, "rotate", picture)}
              {item("crop", "Crop…", "crop", picture)}
            </div>
          )}
        </div>
        <div className="tl__submenu" onMouseEnter={() => hold("speed", true)} onMouseLeave={() => hold("speed", false)} onKeyDown={closeList}>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === "speed"}
            disabled={locked || !video}
            // Hovering already opened it: a click must not close it again.
            onClick={() => setOpen("speed")}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight") return;
              e.preventDefault();
              setOpen("speed");
            }}
          >
            <Icon name="clock" size={13} />
            <span className="tl__menu-text">Speed</span>
            <span aria-hidden="true">›</span>
          </button>
          {open === "speed" && (
            <div
              ref={keepInside}
              className="tl__menu tl__submenu-list"
              role="menu"
              aria-label="Speed"
            >
              {SPEEDS.map((s) => item(`speed-${s}`, `${s}×${s === 1 ? " (normal)" : ""}`, undefined, true, undefined, clip.speed === s))}
            </div>
          )}
        </div>
        {item("mute", clip.volume === 0 ? "Unmute clip" : "Mute clip", clip.volume === 0 ? "volume" : "volumeOff", sound && !locked)}
        <hr />
        {item("copyEffects", "Copy effects", "sparkle", Boolean(clip.look || clip.effect || clip.adjust))}
        {item("pasteEffects", "Paste effects", "clipboard", canPasteEffects && !locked && (picture || isBlock(clip)))}
        <hr />
        {item("export", "Export this clip", "upload", media)}
        {item("replace", "Replace clip…", "image", media && !locked)}
        {item("reveal", "Open file location", "folder", local)}
        </>
        )}
      </div>
    </>,
    document.body,
  );
}

/**
 * AI edit dialog: positioned under the picked range on the timeline, lets user type instructions for the assistant.
 */
function AiEditBox({
  pickRef,
  aiPick,
  pps,
  scrollRef,
  onClose,
  onSend,
}: {
  pickRef: { current: HTMLDivElement | null };
  aiPick: { clipId: string; start: number; end: number };
  pps: number;
  scrollRef: { current: HTMLDivElement | null };
  onClose: () => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Under the picked part when it fits, else above it (the timeline is usually at the foot of the window), never over it.
  const place = () => {
    if (!pickRef.current) return { left: 0, top: 0 };
    const r = pickRef.current.getBoundingClientRect();
    const h = boxRef.current?.offsetHeight ?? 150;
    return { left: r.left, top: r.bottom + 8 + h <= window.innerHeight - 8 ? r.bottom + 8 : r.top - 8 - h };
  };
  const [pos, setPos] = useState(place);
  const updatePos = () => setPos(place());

  useLayoutEffect(() => {
    updatePos();
  }, [pps, aiPick, pickRef]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onScroll = () => updatePos();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [scrollRef, pickRef]);

  useLayoutEffect(() => {
    keepInside(boxRef.current);
  }, [pos, text]);

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setText("");
  };

  return createPortal(
    <div
      ref={boxRef}
      className="tl__ai-box"
      role="dialog"
      aria-label="AI edit"
      style={{ position: "fixed", left: pos.left, top: pos.top }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="tl__ai-box-top">
        <span className="tl__ai-chip mono">
          {formatClock(aiPick.start)} – {formatClock(aiPick.end)}
        </span>
        <button
          type="button"
          className="tl__ai-close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="x" size={13} />
        </button>
      </div>
      <textarea
        className="tl__ai-input"
        aria-label="Describe your edit"
        rows={2}
        autoFocus
        placeholder="Describe your edit, e.g. make this part slow-mo and add a title"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSend();
          }
        }}
      />
      <div className="tl__ai-box-footer">
        <span className="tl__ai-note">Edits only the picked part · Ctrl Z undoes it</span>
        <button
          type="button"
          className="tl__ai-send"
          aria-label="Send"
          disabled={!text.trim()}
          onClick={handleSend}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M6 11l6-6 6 6" />
          </svg>
        </button>
      </div>
    </div>,
    document.body,
  );
}
