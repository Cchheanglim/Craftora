/**
 * The editing project: imported media, tracks and the clips placed on them.
 * Plain data, so it can be undone, saved, and edited by an AI agent through the
 * same actions the UI uses (see `actions.ts`).
 */
import type { Keys } from "./keyframes";
import type { VoiceId } from "../lib/voiceFx";
import type { Caption, MediaSource } from "../types";
import type { LibraryEntry } from "../lib/storage";
import type { Adjust, LookId, PictureEffectId } from "./effects";
import type { Adjustment } from "./adjustments";
import type { ShapeId } from "./shapes";
import type { LayerFx } from "./layerFx";
import type { MaskKind } from "./maskShapes";

/**
 * A row on the timeline. Every track works the same way: it holds videos, pictures, sound, text
 * and filter/effect blocks alike, and higher tracks are drawn over lower ones. There can be as
 * many tracks as the user wants.
 */
export interface Track {
  id: string;
  name: string;
  /** Clips stay back to back with no gaps (a main track's magnet); allows transitions. */
  magnetic?: boolean;
  /** Silences every clip on this track in both the preview and the export. */
  muted?: boolean;
  /** Its clips can't be picked, moved or trimmed, and nothing can be dropped on it. */
  locked?: boolean;
  /** Its pictures, text and effects don't show in the preview or the export (sound still plays). */
  hidden?: boolean;
  /** Row height on the timeline; the usual height when absent. */
  height?: TrackSize;
  /** How tall sound waves are drawn on its clips; the usual height when absent. */
  wave?: TrackSize;
  /** Image editor: the layer group (`Project.groups`) this layer is in; its members sit next to each other. */
  group?: string;
}

/** Image editor: a folder of layers in the Layers panel, shown, hidden, locked and moved together. */
export interface LayerGroup {
  id: string;
  name: string;
  /** Folded in the Layers panel. */
  closed?: boolean;
}

export type TrackSize = "s" | "m" | "l";

export type Position =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

/**
 * Preset places for pictures and text. `x`/`y` are fractions of the free space
 * (0 = left/top, 1 = right/bottom). The preview and FFmpeg use the same numbers, so what
 * you see is what gets saved.
 */
export const POSITIONS: Record<Position, { label: string; x: number; y: number }> = {
  "top-left": { label: "Top left", x: 0.04, y: 0.06 },
  top: { label: "Top", x: 0.5, y: 0.08 },
  "top-right": { label: "Top right", x: 0.96, y: 0.06 },
  left: { label: "Left", x: 0.04, y: 0.5 },
  center: { label: "Centre", x: 0.5, y: 0.5 },
  right: { label: "Right", x: 0.96, y: 0.5 },
  "bottom-left": { label: "Bottom left", x: 0.04, y: 0.94 },
  bottom: { label: "Bottom", x: 0.5, y: 0.9 },
  "bottom-right": { label: "Bottom right", x: 0.96, y: 0.94 },
};

/** The preset at `x`/`y`, if the clip sits exactly on one. */
export function presetAt(x: number, y: number): Position | undefined {
  return (Object.keys(POSITIONS) as Position[]).find((p) => Math.abs(POSITIONS[p].x - x) < 0.005 && Math.abs(POSITIONS[p].y - y) < 0.005);
}

/** The name of captions made from the sound (`MediaItem.captions.label`). */
export const SPOKEN = "Made from the sound";

/** Something imported into the project: a file from this PC or a fetched link. */
export interface MediaItem {
  id: string;
  name: string;
  source: MediaSource;
  /** Remove background: the photo before its cut-out (`source`), for Restore. */
  original?: MediaSource;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Links: the yt-dlp format used when the picture is needed. */
  videoFormat: string;
  /** Links: the yt-dlp format used when only the sound is needed. */
  audioFormat: string;
  /** Links: the preview quality picked by the preview (e.g. 720); none plays the best there is. */
  previewHeight?: number;
  /** Set when a saved project is reopened and the file can't be found any more. */
  missing?: boolean;
  /** The captions that came with a fetched video, kept after it's downloaded; with their name. */
  captions?: {
    label: string;
    lines: Caption[];
    /** The website's caption track they came from ("Captions from the website"), marked in its picker. */
    url?: string;
    /** Still being made from the sound (redone if Craftora closed meanwhile). */
    partial?: boolean;
    /** Made from the sound with each line fitted to the sound around it (older; can be made again). */
    fitted?: boolean;
    /** Made from the sound with each line timed by its words (older; can be made again). */
    wordTimed?: boolean;
    /** Made from the sound with a line per sentence or pause, each timed by its own words (speech.rs `from_whisper_json`). */
    bySentence?: boolean;
    /** Names given to its speakers (`Caption.speaker` 1 is the first); "Speaker 1"… where none is given. */
    speakers?: string[];
    /** Colours picked for its speakers (#rrggbb, same order); `SPEAKER_COLOURS` where none is picked. */
    colours?: string[];
  };
}

/** Fractions of the picture cut off each side. */
export interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 };
/** The most a crop may take from one side: 5% of the picture always remains each way (crop.ts `MIN_KEEP`). */
export const MAX_CROP = 0.95;

/** How a clip on a magnetic track takes over from the one before it. Both overlap for `duration`. */
export interface Transition {
  /** "flash": like a dip, through white instead of black. */
  kind:
    | "crossfade"
    | "dip"
    | "flash"
    | "fade-white"
    | "dissolve"
    | "blur"
    | "squeeze"
    | "slide"
    | "slide-right"
    | "slide-up"
    | "slide-down"
    | "cover-left"
    | "cover-right"
    | "reveal-left"
    | "reveal-right"
    | "zoom"
    | "zoom-in-blur"
    | "wipe"
    | "wipe-left"
    | "wipe-up"
    | "wipe-down"
    | "wipe-diag"
    | "smooth-left"
    | "smooth-right"
    | "circle"
    | "circle-close"
    | "radial"
    | "wind"
    | "spin";
  /** Seconds, as set; the real overlap may be shorter for short clips (see `transitionLength`). */
  duration: number;
  /** How loud the sound stays in the middle of it, 0–1 (`transitionGain`); full when missing. */
  volume?: number;
}

/**
 * How loud a clip is `p` (0–1) of the way through a transition, matching the export (project.rs `transition_sound`):
 * the incoming clip rises and the outgoing one falls as an equal-power crossfade, so together they stay as loud, dipped
 * in the middle down to `volume`.
 */
export function transitionGain(p: number, incoming: boolean, volume = 1): number {
  const turn = (Math.PI / 2) * p;
  return (incoming ? Math.sin(turn) : Math.cos(turn)) * (1 - (1 - volume) * Math.sin(Math.PI * p));
}

export const TRANSITION_KINDS: { kind: Transition["kind"]; label: string }[] = [
  { kind: "crossfade", label: "Crossfade" },
  { kind: "dip", label: "Dip to black" },
  { kind: "flash", label: "Flash" },
  { kind: "fade-white", label: "Fade to white" },
  { kind: "dissolve", label: "Dissolve" },
  { kind: "blur", label: "Blur" },
  { kind: "squeeze", label: "Squeeze" },
  { kind: "slide", label: "Slide left" },
  { kind: "slide-right", label: "Slide right" },
  { kind: "slide-up", label: "Slide up" },
  { kind: "slide-down", label: "Slide down" },
  { kind: "cover-left", label: "Cover left" },
  { kind: "cover-right", label: "Cover right" },
  { kind: "reveal-left", label: "Reveal left" },
  { kind: "reveal-right", label: "Reveal right" },
  { kind: "zoom", label: "Zoom" },
  { kind: "zoom-in-blur", label: "Zoom-in blur" },
  { kind: "wipe", label: "Wipe right" },
  { kind: "wipe-left", label: "Wipe left" },
  { kind: "wipe-up", label: "Wipe up" },
  { kind: "wipe-down", label: "Wipe down" },
  { kind: "wipe-diag", label: "Diagonal wipe" },
  { kind: "smooth-left", label: "Smooth left" },
  { kind: "smooth-right", label: "Smooth right" },
  { kind: "circle", label: "Circle" },
  { kind: "circle-close", label: "Circle close" },
  { kind: "radial", label: "Radial" },
  { kind: "wind", label: "Wind" },
  { kind: "spin", label: "Spin" },
];

/** The Transitions tab's own tabs, every kind in one (Fade also has the clip fades in and out). */
export const TRANSITION_TABS: { id: string; label: string; kinds: Transition["kind"][] }[] = [
  { id: "fade", label: "Fade", kinds: ["crossfade", "dip", "flash", "fade-white", "dissolve", "blur"] },
  { id: "slide", label: "Slide", kinds: ["slide", "slide-right", "slide-up", "slide-down", "cover-left", "cover-right", "reveal-left", "reveal-right", "smooth-left", "smooth-right"] },
  { id: "wipe", label: "Wipe", kinds: ["wipe", "wipe-left", "wipe-up", "wipe-down", "wipe-diag", "circle", "circle-close", "radial", "wind"] },
  { id: "zoom", label: "Zoom", kinds: ["zoom", "zoom-in-blur", "spin", "squeeze"] },
];

/** What's behind a clip (Video → Background): its own picture blurred (`amount` 1–100), one colour (#rrggbb) or a picture of the project's media. */
export type Behind = { kind: "blur"; amount: number } | { kind: "color"; color: string } | { kind: "picture"; mediaId: string };

export const isCropped = (c: Crop) => c.left > 0 || c.top > 0 || c.right > 0 || c.bottom > 0;

export interface Clip {
  id: string;
  trackId: string;
  /** Absent for text clips. */
  mediaId?: string;
  /** Video editor: clips with the same one are picked and moved as one (`withGroups`). */
  group?: string;
  /** Timeline position, seconds. */
  start: number;
  /** Part of the media used, in media seconds. Text clips: 0..length. */
  in: number;
  out: number;
  /** Playback speed: 2 plays twice as fast and takes half as long on the timeline. Text: always 1. */
  speed: number;
  /** 0–1. */
  volume: number;
  /** The volume before "Mute clip", which "Unmute clip" brings back. */
  unmutedVolume?: number;
  mirror: boolean;
  reverse: boolean;
  /** Pictures: turned clockwise by this many degrees (90, 180 or 270); shapes and Image editor text: any angle about the box centre; upright when absent. */
  rotate?: number;
  /** Turned this many degrees clockwise about the box centre, on top of `rotate`'s quarter turns (Image editor photos; video
   *  editor clips: Rotation, which keyframes can move). */
  angle?: number;
  /** Slowed down with in-between frames made in the export (Smooth slow-mo), not each frame shown longer. */
  smooth?: boolean;
  /** A filter block: its colour look, effects.ts `LOOKS`. */
  look?: LookId;
  /** A filter block: its strength, 0–1 (1 when absent). */
  lookAmount?: number;
  /** Edit → Adjust (a picture, or a filter block): brightness, contrast, saturation, exposure, highlights, shadows, warmth, sharpen; -100 (0 for sharpen) to 100. */
  adjust?: Adjust;
  /** Edit → Remove a colour (chroma key, e.g. a green screen); every colour stays when absent. */
  chroma?: ChromaKey;
  /** An effect block: effects.ts `PICTURE_EFFECTS`. */
  effect?: PictureEffectId;
  /** Its Strength (0–100, 50 when absent) and Speed (0.5–3×, 1 when absent), for the effects that have them (`EFFECT_SETTINGS`). */
  effectStrength?: number;
  effectSpeed?: number;
  /** A shape clip: shapes.ts `SHAPES`. */
  shape?: ShapeId;
  /** Image editor: how the layer mixes with what's under it (`BLEND_MODES`; CSS mix-blend-mode = canvas
   * globalCompositeOperation); normal when absent. */
  blend?: BlendMode | "plus-lighter";
  /** Image editor: a clipping mask: the layer shows only where its base (`clipBase`) has pixels. */
  clipped?: boolean;
  /** Image editor: the W/H link (`keepsShape`): typed W or H, and a shape's corner drags, keep the layer's shape. */
  aspectLock?: boolean;
  /** Image editor: a frame round the picture (Frames tool, lib/frames.ts): its style and the room it added (left, top,
   * right, bottom px), taken back off with it. Clicks pass through it to the layers under it unless it's picked. */
  frame?: { style: string; room: [number, number, number, number] };
  /** Image editor photos: the faces found in it for the portrait effects (lib/face.ts, lib/portrait.ts `keptFaces`), each
   *  its points flat (x0, y0, x1, y1…) in shares of the photo's own picture. */
  faces?: number[][];
  /** Image editor photos: where the person's parts are (lib/face.ts `findParts`): a small PNG data URL over the photo's own
   *  picture, red = hair, green = face skin, blue = body skin. */
  parts?: string;
  /** Image editor: the layer's own pixels' opacity, 0–1, leaving its layer style at full (1 when absent). */
  fillOpacity?: number;
  /** Image editor: an adjustment layer (adjustments.ts): no pixels of its own, it changes every layer under it. */
  adjustment?: Adjustment;
  /** Image editor layer style (Layer → Layer style): its effects, each on while present. */
  style?: LayerStyle;
  /** Image editor layer mask: a greyscale PNG data URL over the layer's own box (moves, scales, turns and flips with it); white shows, black hides. */
  mask?: string;
  /** The mask is kept but not used (Shift+click in a photo editor). */
  maskOff?: boolean;
  /** Mask Density, 0–1 (1 when absent): how much its black hides (0.5 = black hides half). lib/mask.ts `usedMask`. */
  maskDensity?: number;
  /** Mask Feather: its edges softened by a blur this share of the layer's own width (none when absent). */
  maskFeather?: number;
  /** Shapes, pictures and text (an Image editor layer's opacity): 0–1 (1 when absent). */
  opacity?: number;
  /** Shape clips: 0 or absent = filled; > 0 = outline only, its thickness as a share of the frame height. */
  outline?: number;
  /** Star shapes: how many points (5 when absent). */
  points?: number;
  /** Box height / box width in frame pixels (shapes: 1 when absent; pictures/videos: the picture's own ratio when absent). */
  aspect?: number;
  /** Seconds of fade from black/silence at the start and to black/silence at the end. */
  fadeIn: number;
  fadeOut: number;
  /** Seconds of sound-only fade in and out (picture stays; 0 when absent). */
  soundFadeIn?: number;
  soundFadeOut?: number;
  /** Voice changer (lib/voiceFx.ts); the clip's own voice when absent. */
  voice?: VoiceId;
  /** Extra semitones up or down (−12…12) on top of the voice; 0 when absent. */
  pitch?: number;
  /** Reduce noise: hum, fan and room noise taken out of the sound (project.rs `denoise_filter`). */
  denoise?: boolean;
  /** Lower while someone talks (`duckKeys`): how much quieter, 0–1 (off when absent). */
  duck?: number;
  /** Stabilize (a video file on this PC): 1 light, 2 medium, 3 strong (lib/steady.ts, local.rs `steadied`); off when absent. */
  steady?: number;
  /** AI enhance (a video file on this PC): as big as it is or twice, and 1 light, 2 medium, 3 strong; it plays an enhanced
   * copy once made (lib/enhance.ts, enhance.rs). Not Adjust's Enhance, which only changes colours. */
  enhanced?: { size: 1 | 2; level: 1 | 2 | 3 };
  /**
   * Speed curve: [share of the clip's part of the file (0–1, in the order it plays), speed] points with straight lines
   * between, first at 0 and last at 1 (`SPEED_CURVES`, `curveSeconds`); `speed` doesn't count while it's set.
   */
  curve?: [number, number][];
  crop: Crop;
  /**
   * Image editor: the photo turned this many degrees clockwise (-45 to 45) in its own frame and grown to fill it (crop.ts
   * `straightenZoom`), so no corner shows; the crop then cuts that frame. Level when absent.
   */
  straighten?: number;
  /** Image editor: the photo's effect stack (layerFx.ts), drawn over it in order after its Adjust. */
  fx?: LayerFx[];
  /** Video editor: what fills the whole frame behind it while it plays (behind.ts `behindOf`); nothing when absent. */
  behind?: Behind;
  /** Its box in a split screen (lib/splitScreen.ts), which gave it its size, place and crop. */
  cell?: SplitCell;
  /** Magnetic tracks only: the transition from the previous clip into this one. */
  transition?: Transition;
  /**
   * Video: scale of the picture, where 1 fills the frame as far as its shape allows (like
   * "fit"). Text: letter height as a fraction of the frame. Shapes: box width as a share of the frame width.
   */
  size: number;
  /** Video: cover the frame (cropping what spills over) instead of fitting inside it. */
  fill?: boolean;
  /** Fractions of the free space, like `POSITIONS`. */
  x: number;
  y: number;
  /** Image editor: how much further a layer goes, as shares of the picture's width and height: past its edges, or as big
   *  as it, where there's no free space for `x` and `y` to be a share of (layerBox.ts `spotAt` sets all four). */
  pastX?: number;
  pastY?: number;
  text?: string;
  /** Text or shape colour, #rrggbb. */
  color?: string;
  /** Text font (`TEXT_FONTS`); Segoe UI when absent. */
  font?: TextFont;
  /** What keeps text readable over the picture: an outline or a dark box; a soft shadow when absent. */
  edge?: TextEdge;
  /** A caption's speaker (`Caption.speaker`), for its colour when the captions' look changes. */
  speaker?: number;
  /** Text style presets: the edge's colour (#rrggbb; a see-through black when absent) and its strength (thicker outline,
   * longer shadow; 1 when absent). Absent both, text draws exactly as before them. */
  edgeColor?: string;
  edgeSize?: number;
  /** Image editor text (drawn by textPicture.ts, not FFmpeg): its shadow's softness and a glow round the letters, in
   * shares of the letter height (none when absent), the glow's colour (#rrggbb), and extra space between letters. */
  edgeBlur?: number;
  glow?: number;
  glowColor?: string;
  spacing?: number;
  /** Image editor text bent round a circle (textPicture.ts `bentPieces`), -1 to 1: the share of a full circle its widest
   * line makes, arching up when positive and hanging down when negative; straight when absent. */
  bend?: number;
  /** Image editor text in a box you drag out with the Text tool: the box's width as a share of the image's, its lines
   * wrapped to it by their measured widths (textPicture.ts `layerText`); one line per Enter when absent. */
  wrap?: number;
  /** Image editor text: how its lines line up (centred when absent). */
  align?: "left" | "right";
  /** Image editor text: line spacing, in letter heights (1.15 when absent, the browser's normal). */
  leading?: number;
  /** A layer's own name (Image editor); its text, shape or file name when absent. */
  name?: string;
  /** Its animations: a text's (Text tab → Animation, textMotion.ts) or a video's or picture's (Video → Animation,
   *  clipMotion.ts); still when absent. */
  anim?: TextAnim | PictureAnim;
  /** Keyframes (video editor): place, size, angle, opacity and volume moving between set moments (keyframes.ts). */
  keys?: Keys;
  /** Video editor mask (Video → Mask, maskShapes.ts): the picture shows only inside this shape; none when absent. */
  maskShape?: MaskKind;
  /** The mask's middle in shares of the clip's box (0.5 when absent). */
  maskX?: number;
  maskY?: number;
  /** Its width and height in shares of the box's shorter side (the kind's own, `MASKS`, when absent). */
  maskW?: number;
  maskH?: number;
  /** Turned clockwise, degrees (0 when absent). */
  maskAngle?: number;
  /** Its soft edge, a share of the box's shorter side (sharp when absent). */
  maskSoft?: number;
  /** Rectangle: its corners rounded, 0–1 of half its shorter side. */
  maskRound?: number;
  /** Shows the picture outside the shape instead. */
  maskInvert?: boolean;
  /** Video editor: its sound's beats, marked on the clip (Beats on the timeline's toolbar), in media seconds. */
  beats?: number[];
  /** Video editor: the markers put on it by hand, in media seconds (`clipMarks` has both, on the timeline). */
  marks?: number[];
  /** Captions: when each word starts, seconds from the clip's start (whisper's word times), for words shown as they're
   * said (`CaptionLayout.reveal`); by where each sits in the line when absent or the words changed. */
  wordTimes?: number[];
  /** Captions: how the word being said lights up (`CaptionLayout.lit`). */
  lit?: CaptionLit;
}

/** How a caption's word being said stands out from its line. */
export interface CaptionLit {
  /** The word's colour, or its box's (`litColour` picks one when absent). */
  color?: string;
  /** A box behind the word, its letters black or white on it, whichever reads better. */
  box?: boolean;
  /** The word grows a little as it's said. */
  pop?: boolean;
}

/** Yellow, else white, else red. */
const LIT_COLOURS = ["#ffd60a", "#ffffff", "#d81e3a"];
/** What a lit word (or its box) is coloured: the picked colour, else the first that shows on this caption. Always yellow, it
 * did nothing on yellow letters and hid the word on a yellow box. */
export function litColour(c: { color?: string; edge?: string; edgeColor?: string }, lit?: CaptionLit): string {
  if (lit?.color) return lit.color;
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const apart = (a: string, b: string) => rgb(a).reduce((sum, v, i) => sum + Math.abs(v - rgb(b)[i]), 0) > 170;
  const light = (hex: string) => rgb(hex).reduce((sum, v, i) => sum + v * [0.299, 0.587, 0.114][i], 0);
  const under = c.edge && (c.edgeColor ?? "#111111");
  const shows = (colour: string) =>
    lit?.box ? c.edge !== "box" || apart(colour, under!) : apart(colour, c.color ?? "#ffffff") && (!under || Math.abs(light(colour) - light(under)) > 60);
  return LIT_COLOURS.find(shows) ?? LIT_COLOURS[0];
}

/** "words", "word" and "lit": captions shown as they're said, the words so far, just the one, or the whole line with that
 * one lit up (`CaptionLayout.reveal`). */
export type TextIn =
  | "fade"
  | "pop"
  | "slide-up"
  | "slide-down"
  | "slide-left"
  | "slide-right"
  | "zoom-in"
  | "zoom-out"
  | "spin-in"
  | "drop"
  | "swing-in"
  | "typewriter"
  | "words"
  | "word"
  | "lit";
export type TextOut = "fade" | "shrink" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "grow" | "spin-out" | "drop-out";
export type TextLoop = "bounce" | "pulse" | "shake" | "wiggle" | "swing" | "float" | "spin" | "blink" | "heartbeat";

export type PictureIn = "fade" | "zoom-in" | "zoom-out" | "pop" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "spin" | "swing" | "bounce";
export type PictureOut = "fade" | "zoom-in" | "zoom-out" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "spin" | "drop";
export type PictureLoop = "pulse" | "bounce" | "float" | "swing" | "shake" | "spin" | "blink";

/** The same as `TextAnim` for a video or picture (clipMotion.ts). */
export interface PictureAnim {
  in?: { kind: PictureIn; length: number };
  out?: { kind: PictureOut; length: number };
  loop?: { kind: PictureLoop; period: number };
}

/** How a text comes in and goes out (each over `length` seconds), and how it moves while shown (once every `period` seconds). */
export interface TextAnim {
  in?: { kind: TextIn; length: number };
  out?: { kind: TextOut; length: number };
  loop?: { kind: TextLoop; period: number };
}

/** The colour a clip's picture loses (#rrggbb), how much of it goes and how soft its edges are (0–100 each; effects.ts `keyLine`). */
export interface ChromaKey {
  color: string;
  strength: number;
  softness: number;
}

/** Fonts offered for text: ones Windows has, so the export (project.rs `font_path`) draws the same letters. */
export const TEXT_FONTS = [
  { id: "arial", label: "Arial", css: "Arial", group: "On this PC" },
  { id: "impact", label: "Impact", css: "Impact", group: "On this PC" },
  { id: "georgia", label: "Georgia", css: "Georgia", group: "On this PC" },
  { id: "comic", label: "Comic Sans", css: '"Comic Sans MS"', group: "On this PC" },
  // The font library: free fonts (OFL / Apache) from Google's collection, downloaded the first time one is picked
  // (fonts.rs). `file` is its path there. One weight each (a variable font stays at its own default: fonts.ts
  // `defaultAxes`), so the preview and the export draw the same letters. `width`:
  // its average letter width over its size, measured (Segoe UI bold, the default, is 0.473), for `textLines`.
  ...([
    ["bebas-neue", "Bebas Neue", "Bold titles", "ofl/bebasneue/BebasNeue-Regular.ttf", 0.339],
    ["anton", "Anton", "Bold titles", "ofl/anton/Anton-Regular.ttf", 0.4],
    ["archivo-black", "Archivo Black", "Bold titles", "ofl/archivoblack/ArchivoBlack-Regular.ttf", 0.547],
    ["russo-one", "Russo One", "Bold titles", "ofl/russoone/RussoOne-Regular.ttf", 0.509],
    ["bowlby-one", "Bowlby One", "Bold titles", "ofl/bowlbyone/BowlbyOne-Regular.ttf", 0.614],
    ["alfa-slab-one", "Alfa Slab One", "Bold titles", "ofl/alfaslabone/AlfaSlabOne-Regular.ttf", 0.538],
    ["black-ops-one", "Black Ops One", "Bold titles", "ofl/blackopsone/BlackOpsOne-Regular.ttf", 0.536],
    ["bricolage-grotesque", "Bricolage Grotesque", "Bold titles", "ofl/bricolagegrotesque/BricolageGrotesque[opsz,wdth,wght].ttf", 0.439],
    ["barlow-condensed", "Barlow Condensed", "Bold titles", "ofl/barlowcondensed/BarlowCondensed-Bold.ttf", 0.36],
    ["fraunces", "Fraunces", "Bold titles", "ofl/fraunces/Fraunces[SOFT,WONK,opsz,wght].ttf", 0.503],
    ["poppins-bold", "Poppins Bold", "Clean", "ofl/poppins/Poppins-Bold.ttf", 0.503],
    ["lato-bold", "Lato Bold", "Clean", "ofl/lato/Lato-Bold.ttf", 0.446],
    ["kanit-bold", "Kanit Bold", "Clean", "ofl/kanit/Kanit-Bold.ttf", 0.462],
    ["righteous", "Righteous", "Clean", "ofl/righteous/Righteous-Regular.ttf", 0.468],
    ["inter", "Inter", "Clean", "ofl/inter/Inter[opsz,wght].ttf", 0.472],
    ["dm-sans", "DM Sans", "Clean", "ofl/dmsans/DMSans[opsz,wght].ttf", 0.465],
    ["bangers", "Bangers", "Fun", "ofl/bangers/Bangers-Regular.ttf", 0.368],
    ["lobster", "Lobster", "Fun", "ofl/lobster/Lobster-Regular.ttf", 0.379],
    ["permanent-marker", "Permanent Marker", "Fun", "apache/permanentmarker/PermanentMarker-Regular.ttf", 0.512],
    ["shrikhand", "Shrikhand", "Fun", "ofl/shrikhand/Shrikhand-Regular.ttf", 0.514],
    ["pacifico", "Pacifico", "Hand-written", "ofl/pacifico/Pacifico-Regular.ttf", 0.424],
    ["shadows-into-light", "Shadows Into Light", "Hand-written", "ofl/shadowsintolight/ShadowsIntoLight.ttf", 0.386],
    ["great-vibes", "Great Vibes", "Hand-written", "ofl/greatvibes/GreatVibes-Regular.ttf", 0.302],
    ["caveat", "Caveat", "Hand-written", "ofl/caveat/Caveat[wght].ttf", 0.332],
    ["abril-fatface", "Abril Fatface", "Elegant", "ofl/abrilfatface/AbrilFatface-Regular.ttf", 0.456],
    ["dm-serif-display", "DM Serif Display", "Elegant", "ofl/dmserifdisplay/DMSerifDisplay-Regular.ttf", 0.437],
    ["instrument-serif", "Instrument Serif", "Elegant", "ofl/instrumentserif/InstrumentSerif-Regular.ttf", 0.333],
    ["playfair-display", "Playfair Display", "Elegant", "ofl/playfairdisplay/PlayfairDisplay[wght].ttf", 0.442],
    ["gloock", "Gloock", "Elegant", "ofl/gloock/Gloock-Regular.ttf", 0.439],
    ["young-serif", "Young Serif", "Elegant", "ofl/youngserif/YoungSerif-Regular.ttf", 0.493],
  ] as const).map(([id, label, group, file, width]) => ({ id, label, css: `"Craftora ${label}"`, group, file, width })),
] as const;
/** What a new text is written in, until another is picked (it ships with Craftora). */
export const NEW_TEXT_FONT = "poppins-bold";
/** A font from the library (downloaded when picked), not one Windows has. */
export const libraryFont = (id?: string) => TEXT_FONTS.find((f) => f.id === id && "file" in f) as Extract<(typeof TEXT_FONTS)[number], { file: string }> | undefined;

/** A font family installed on this PC (fonts.rs `pc_fonts`). */
export interface PcFont {
  family: string;
  /** The face bold text is drawn with: the page asks for this weight, so it never makes up a bold the export can't. */
  weight: number;
  /** The video export can draw that face. */
  video: boolean;
  /** Pictures instead of letters (Wingdings…). */
  symbol: boolean;
  /** A font file the user added (fonts.rs `add_font`), called by its file's name. */
  own?: boolean;
}
/** A PC font in `Clip.font`: its family and its face's weight (fonts.rs `pc_file` finds the same face's file). */
export type PcFontId = `pc:${number}:${string}`;
export const pcFontId = (f: Pick<PcFont, "family" | "weight">): PcFontId => `pc:${f.weight}:${f.family}`;
export function pcFont(id?: string): Pick<PcFont, "family" | "weight"> | undefined {
  const m = id?.match(/^pc:(\d+):(.+)$/s);
  return m ? { family: m[2], weight: Number(m[1]) } : undefined;
}
export type TextFont = (typeof TEXT_FONTS)[number]["id"] | PcFontId;

/** A family name for CSS, quoted (quotes or backslashes in it would otherwise make the whole font line invalid). */
export const cssFamily = (name: string) => `"${name.replace(/["\\]/g, "\\$&")}"`;

/** How the page draws a text font: its CSS family list and weight; nothing for the default (Segoe UI). */
export function textFontFace(id?: string): { family: string; weight: number } | undefined {
  const pc = pcFont(id);
  if (pc) return { family: `${cssFamily(pc.family)}, "Segoe UI", sans-serif`, weight: pc.weight };
  const font = TEXT_FONTS.find((f) => f.id === id);
  // Impact is bold by design.
  return font && { family: `${font.css}, "Segoe UI", sans-serif`, weight: font.id === "impact" ? 400 : 700 };
}
export type TextEdge = "outline" | "box";

/**
 * A layer's effects, drawn round its own pixels (lib/compose.ts and the preview). Sizes and distances are shares of the
 * image's height, so they scale with the picture; opacities 0–1; colours #rrggbb.
 */
export interface LayerStyle {
  /** Under the layer, as if lit from `angle` (degrees, 0 = right, 90 = above, as photo editors measure it): moved
   * `distance` the other way and blurred by `size`. */
  shadow?: { color: string; opacity: number; angle: number; distance: number; size: number };
  /** A soft light all round the layer, `size` wide. */
  glow?: { color: string; opacity: number; size: number };
  /** A solid line `size` wide round the outside of the layer's shape. */
  stroke?: { color: string; size: number };
}

/** Each effect's settings when it's switched on. */
export const STYLE_START: Required<LayerStyle> = {
  shadow: { color: "#111111", opacity: 0.75, angle: 120, distance: 0.008, size: 0.008 },
  glow: { color: "#ffffbe", opacity: 0.75, size: 0.015 },
  stroke: { color: "#111111", size: 0.004 },
};

/** Layer blend modes in a photo editor's order and groups ("sep" between groups); the ids are CSS mix-blend-mode values. */
export const BLEND_MODES = [
  ["normal", "Normal"],
  "sep",
  ["darken", "Darken"],
  ["multiply", "Multiply"],
  ["color-burn", "Colour burn"],
  "sep",
  ["lighten", "Lighten"],
  ["screen", "Screen"],
  ["color-dodge", "Colour dodge"],
  "sep",
  ["overlay", "Overlay"],
  ["soft-light", "Soft light"],
  ["hard-light", "Hard light"],
  "sep",
  ["difference", "Difference"],
  ["exclusion", "Exclusion"],
  "sep",
  ["hue", "Hue"],
  ["saturation", "Saturation"],
  ["color", "Colour"],
  ["luminosity", "Luminosity"],
] as const;
export type BlendMode = Extract<(typeof BLEND_MODES)[number], readonly [string, string]>[0];
/** The video editor's blend modes (Video → Edit), the popular editor's list: what CSS mix-blend-mode and the export
 *  (project.rs `blend_sums`, the same sums) both do. Add is CSS `plus-lighter`; no Hue/Color ones (they mix channels). */
export const VIDEO_BLENDS: { value: BlendMode | "plus-lighter"; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "darken", label: "Darken" },
  { value: "multiply", label: "Multiply" },
  { value: "color-burn", label: "Colour burn" },
  { value: "lighten", label: "Lighten" },
  { value: "screen", label: "Screen" },
  { value: "color-dodge", label: "Colour dodge" },
  { value: "plus-lighter", label: "Add" },
  { value: "overlay", label: "Overlay" },
  { value: "soft-light", label: "Soft light" },
  { value: "hard-light", label: "Hard light" },
  { value: "difference", label: "Difference" },
  { value: "exclusion", label: "Exclusion" },
];

/** Two moments closer than this are the same frame (a marker at the playhead). */
export const HALF_FRAME = 1 / 60;

/** Where on the timeline a clip's beats and own markers are: those in the part it plays, in order. */
export const clipMarks = (c: Clip): number[] =>
  [...(c.beats ?? []), ...(c.marks ?? [])].filter((m) => m >= c.in && m <= c.out).map((m) => timelineTimeAt(c, m)).sort((a, b) => a - b);

/** The clip a marker at `at` goes on: `clipId`'s, when that's a video or sound playing there; otherwise the timeline. */
export const clipToMark = (p: Project, clipId: string | null | undefined, at: number) =>
  p.clips.find((c) => c.id === clipId && !isStill(p, c) && at >= c.start && at <= clipEnd(c));

export interface Project {
  media: MediaItem[];
  tracks: Track[];
  clips: Clip[];
  /** Where every caption sits on the picture and how big it is; `CAPTIONS` when absent. */
  captionLayout?: CaptionLayout;
  /** Cover (on the main track): the project's picture (a JPEG data URL), also built into exported videos. */
  cover?: string;
  /** Video editor: markers on the timeline itself, seconds in order. */
  marks?: number[];
  /** An image (the Image editor): its size in pixels and background colour (#rrggbb); a video when absent. */
  image?: {
    width: number;
    height: number;
    background: string;
    /** Guides in picture pixels: up-and-down lines at `x`, across lines at `y` (View > Guides). */
    guides?: { x: number[]; y: number[] };
  };
  /** The name the user gave it (right-click a project → Rename); its first file's name when absent. */
  name?: string;
  /** Image editor: layer groups (`Track.group`). */
  groups?: LayerGroup[];
  /** Image editor: a live collage (lib/collage.ts): changing it places its photos again. */
  collage?: Collage;
}

/** A clip's box in a split screen. Kept on the clip, so both halves of a cut clip stay in it and a deleted one frees it. */
export interface SplitCell {
  /** The split screen it belongs to; its clips change together. */
  id: string;
  /** lib/collage.ts `LAYOUTS` id. */
  layout: string;
  /** Which of the layout's boxes. */
  box: number;
  /** The room between the boxes, a share of the frame's shorter side. */
  gap: number;
  /** How far the picture is zoomed in inside its box (1 when absent). */
  zoom?: number;
  /** What it was last placed for (`fitsOf`): another frame shape, file or quarter turn places it again. */
  fits?: string;
}

/** A live collage: its layout, the room between and round the photos, round corners and its photos in cell order. */
export interface Collage {
  /** lib/collage.ts `LAYOUTS` id, or "scattered". */
  layout: string;
  /** Room between the photos and round them, a share of the picture's shorter side. */
  spacing: number;
  /** Round corners, a share of each cell's shorter side (0: square). */
  corner: number;
  /** The photo layers (clip ids), in the layout's cell order. */
  cells: string[];
}

/** `x`/`y` as for text clips; `size`: letter height as a fraction of the frame. The look is as for text clips. */
export interface CaptionLayout {
  x: number;
  y: number;
  size: number;
  color?: string;
  font?: TextFont;
  edge?: TextEdge;
  /** A style preset's edge colour and strength (as a text clip's). */
  edgeColor?: string;
  edgeSize?: number;
  /** Captions made from the sound: each speaker in a colour of their own ("colours", when absent), "- " where the
   * speaker changes, their name in front, or plain captions ("off"). */
  speakers?: SpeakerLook;
  /** Each line's words as they're said: the words so far ("words"), only the one being said ("word") or the whole line
   * with that one lit up ("lit"); the whole line at once when absent. */
  reveal?: "words" | "word" | "lit";
  /** "lit": how that word stands out. */
  lit?: CaptionLit;
}

export const CAPTIONS: CaptionLayout = { x: 0.5, y: 0.9, size: 0.055 };

export type SpeakerLook = "off" | "colours" | "dash" | "names";

/** Colours for speakers after the first (who keeps the captions' own colour), as TV subtitles use them. */
export const SPEAKER_COLOURS = ["#ffd400", "#5ce1ff", "#7dff8a", "#ff9ad5", "#ffa64d", "#c9a4ff"];

export const speakerName = (names: string[] | undefined, speaker: number) => names?.[speaker - 1]?.trim() || `Speaker ${speaker}`;

/** A speaker's own colour: the one picked for them, else the captions' colour for the first and the others in turn. */
export function speakerOwnColour(layout: CaptionLayout, speaker: number, colours?: string[]): string {
  const own = layout.color ?? "#ffffff";
  if (colours?.[speaker - 1]) return colours[speaker - 1];
  if (speaker <= 1) return own;
  const others = SPEAKER_COLOURS.filter((c) => c !== own.toLowerCase());
  return others[(speaker - 2) % others.length];
}

/** A caption's colour: its speaker's when the speakers show as colours (the default), else the captions' own. */
export function speakerColour(layout: CaptionLayout, speaker?: number, colours?: string[]): string {
  if ((layout.speakers ?? "colours") !== "colours" || !speaker) return layout.color ?? "#ffffff";
  return speakerOwnColour(layout, speaker, colours);
}

/** The colours picked for the speakers of the video that plays under a caption on the timeline. */
export const coloursUnder = (p: Project, caption: Clip) =>
  p.clips
    .filter((c) => c.mediaId && c.start <= caption.start + 0.001 && caption.start < clipEnd(c))
    .map((c) => p.media.find((m) => m.id === c.mediaId)?.captions?.colours)
    .find(Boolean);

/** A caption's text with its speaker shown as the captions' look asks: "Capri: …" (names), or "- …" where the
 * speaker changes from the line before (dash). */
export function spokenText(text: string, layout: CaptionLayout, names: string[] | undefined, speaker?: number, before?: number): string {
  if (!speaker) return text;
  if (layout.speakers === "names") return `${speakerName(names, speaker)}: ${text}`;
  if (layout.speakers === "dash" && before && before !== speaker) return `- ${text}`;
  return text;
}

/** Shortest clip a trim or split may leave, in seconds. */
export const MIN_CLIP = 0.2;

/** What the editor calls a track: "Track 1", "Track 2"… from the top, whatever is on it ("Captions" keeps its name). */
export function trackLabel(project: Project, track: Track): string {
  if (track.name === "Captions") return track.name;
  return `Track ${project.tracks.filter((t) => t.name !== "Captions").findIndex((t) => t.id === track.id) + 1}`;
}
/** No sound from this track. */
export const trackSilent = (t?: Track) => Boolean(t?.muted);
export const DEFAULT_TEXT_LENGTH = 3;
/** How long an image is shown when first added. */
export const DEFAULT_IMAGE_LENGTH = 5;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** Ready-made speed curves (`Clip.curve`): [share of the clip, speed]. */
export const SPEED_CURVES: { id: string; label: string; curve: [number, number][] }[] = [
  { id: "montage", label: "Montage", curve: [[0, 1], [0.25, 2.5], [0.5, 0.6], [0.75, 2.5], [1, 1]] },
  { id: "hero", label: "Hero", curve: [[0, 1.5], [0.35, 1.5], [0.5, 0.3], [0.65, 1.5], [1, 1.5]] },
  { id: "bullet", label: "Bullet", curve: [[0, 3], [0.42, 0.2], [0.58, 0.2], [1, 3]] },
  { id: "jump", label: "Jump cut", curve: [[0, 1], [0.4, 1], [0.5, 5], [0.6, 1], [1, 1]] },
  { id: "flash-in", label: "Flash in", curve: [[0, 5], [0.3, 1], [1, 1]] },
  { id: "flash-out", label: "Flash out", curve: [[0, 1], [0.7, 1], [1, 5]] },
  { id: "custom", label: "Custom", curve: [[0, 1], [0.25, 1], [0.5, 1], [0.75, 1], [1, 1]] },
];
/** The slowest and fastest a speed curve goes. */
export const CURVE_SPEEDS = [0.1, 10] as const;

/** A speed curve's straight pieces in seconds of the file played: [from, to, speed at from, speed at to]. */
function curvePieces(c: Pick<Clip, "in" | "out">, curve: [number, number][]) {
  const d = c.out - c.in;
  // A piece of no width plays nothing (and would divide by zero).
  return curve.slice(1).flatMap(([u, s], i): [number, number, number, number][] => (u > curve[i][0] ? [[curve[i][0] * d, u * d, curve[i][1], s]] : []));
}

/**
 * Seconds a speed curve's piece takes to play the file from `a` to `x` (up to `b`), its speed going in a straight line
 * from `s0` at `a` to `s1` at `b`: the sum of 1 / speed, a logarithm (project.rs `curve_seconds`, the export's setpts).
 */
function curveSeconds(a: number, b: number, s0: number, s1: number, x: number): number {
  const k = (s1 - s0) / (b - a);
  return Math.abs(k) < 1e-9 ? (x - a) / s0 : Math.log((s0 + k * (x - a)) / s0) / k;
}

/** How long the clip lasts on the timeline. */
export const clipLength = (c: Pick<Clip, "in" | "out" | "speed" | "curve">) => (c.curve ? curvePieces(c, c.curve).reduce((sum, [a, b, s0, s1]) => sum + curveSeconds(a, b, s0, s1, b), 0) : (c.out - c.in) / c.speed);
export const clipEnd = (c: Clip) => c.start + clipLength(c);
/** Seconds of its media a clip plays a second, on average: its speed, or its curve's. */
export const averageSpeed = (c: Clip) => (c.curve ? (c.out - c.in) / clipLength(c) : c.speed);

/** Seconds of its file a clip has played (in the order it plays) `seconds` into it: `curveSeconds` the other way. */
export function playedAt(c: Clip, seconds: number): number {
  if (!c.curve) return seconds * c.speed;
  let left = seconds;
  const pieces = curvePieces(c, c.curve);
  for (const [i, [a, b, s0, s1]] of pieces.entries()) {
    const whole = curveSeconds(a, b, s0, s1, b);
    if (left > whole && i < pieces.length - 1) {
      left -= whole;
      continue;
    }
    const k = (s1 - s0) / (b - a);
    return Math.abs(k) < 1e-9 ? a + s0 * left : a + (s0 * Math.exp(k * left) - s0) / k;
  }
  return 0;
}

/** How fast a clip plays at timeline time `t`: its speed, or its curve's there. */
export function speedAt(c: Clip, t: number): number {
  if (!c.curve) return c.speed;
  const u = playedAt(c, t - c.start) / Math.max(1e-9, c.out - c.in);
  const curve = c.curve;
  let i = 0;
  while (i < curve.length - 2 && u > curve[i + 1][0]) i++;
  const [[u0, s0], [u1, s1]] = [curve[i], curve[i + 1]];
  return s0 + ((s1 - s0) * (Math.min(u1, Math.max(u0, u)) - u0)) / Math.max(1e-9, u1 - u0);
}

/** The part of a speed curve from `a` to `b` (shares of the clip, 0–1) as a curve of its own, for a piece cut from it. */
export function curvePart(curve: [number, number][], a: number, b: number): [number, number][] {
  const at = (u: number) => {
    let i = 0;
    while (i < curve.length - 2 && u > curve[i + 1][0]) i++;
    const [[u0, s0], [u1, s1]] = [curve[i], curve[i + 1]];
    return s0 + ((s1 - s0) * (u - u0)) / Math.max(1e-9, u1 - u0);
  };
  const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
  // Points right at the cut would round onto its ends: each kept point lands after the one before, the last at 1.
  const inside = curve.filter(([u]) => u > a + 1e-4 && u < b - 1e-4);
  const points = [[a, at(a)], ...inside, [b, at(b)]].map(([u, s]): [number, number] => [r4((u - a) / (b - a)), r4(s)]);
  return points.filter(([u], i) => i === 0 || i === points.length - 1 || (u > points[i - 1][0] && u < 1)).map(([u, s], i, all) => [i === all.length - 1 ? 1 : u, s]);
}

/** The fastest a clip plays: its speed, or its curve's top. */
export const topSpeed = (c: Clip) => (c.curve ? Math.max(...c.curve.map(([, s]) => s)) : c.speed);

/** Where in its media a clip is at timeline time `t` (reversed clips run from `out` back to `in`). */
export function mediaTimeAt(c: Clip, t: number): number {
  const into = playedAt(c, t - c.start);
  return c.reverse ? c.out - into : c.in + into;
}

/** When on the timeline a clip plays media time `m` (`mediaTimeAt` the other way), kept within the part it plays. */
export function timelineTimeAt(c: Clip, m: number): number {
  const into = Math.min(c.out, Math.max(c.in, m));
  const played = c.reverse ? c.out - into : into - c.in;
  if (!c.curve) return c.start + played / c.speed;
  let seconds = 0;
  for (const [a, b, s0, s1] of curvePieces(c, c.curve)) {
    seconds += curveSeconds(a, b, s0, s1, Math.min(b, Math.max(a, played)));
    if (played <= b) break;
  }
  return c.start + seconds;
}

/** 0–1: how far faded in/out the clip is at timeline time `t`. */
export function fadeAt(c: Clip, t: number): number {
  const into = t - c.start;
  const left = clipEnd(c) - t;
  let f = 1;
  if (c.fadeIn > 0) f = Math.min(f, into / c.fadeIn);
  if (c.fadeOut > 0) f = Math.min(f, left / c.fadeOut);
  return Math.min(1, Math.max(0, f));
}

/** 0–1: how far faded in/out the clip's sound is at timeline time `t`. */
export function soundFadeAt(c: Clip, t: number): number {
  const into = t - c.start;
  const left = clipEnd(c) - t;
  const fadeIn = c.soundFadeIn ?? 0;
  const fadeOut = c.soundFadeOut ?? 0;
  let f = 1;
  if (fadeIn > 0) f = Math.min(f, into / fadeIn);
  if (fadeOut > 0) f = Math.min(f, left / fadeOut);
  return Math.min(1, Math.max(0, f));
}

/** Lower while someone talks: what the tick box starts at, and the seconds it takes to go down before talk, stay
 * down after it and come back up. */
export const DUCK_DEFAULT = 0.75;
const DUCK_DOWN = 0.25;
const DUCK_HOLD = 0.3;
const DUCK_UP = 0.6;
/** Another clip this loud (sound wave 0–100, × its volume) counts as someone talking. */
const TALK_LEVEL = 20;

/**
 * Lower while someone talks (`Clip.duck`): the clip's gain as [seconds into the clip, gain] points with straight lines
 * between (1 before the first and after the last). Talking = any other sound that isn't lowered itself is loud on its
 * sound wave; stretches less than a second apart join, so the sound doesn't bob between words. The preview
 * (`duckGain`) and the export (project.rs `duck_sound`) both follow these points. Empty when off or nothing talks.
 */
export function duckKeys(p: Project, c: Clip): [number, number][] {
  if (!c.duck) return [];
  // Once per version of the project: the preview and the timeline both ask on every edit (and slider drags edit live).
  let byClip = duckCache.get(p);
  if (!byClip) duckCache.set(p, (byClip = new Map()));
  let keys = byClip.get(c.id);
  if (!keys) byClip.set(c.id, (keys = workOutDuck(p, c)));
  return keys;
}
const duckCache = new WeakMap<Project, Map<string, [number, number][]>>();

function workOutDuck(p: Project, c: Clip): [number, number][] {
  if (!c.duck) return [];
  const step = 0.1; // the sound waves' bars
  const n = Math.ceil(clipLength(c) / step);
  const loud = new Uint8Array(n);
  for (const o of p.clips) {
    const m = p.media.find((x) => x.id === o.mediaId);
    const full = peaksFor(m);
    if (o.id === c.id || o.duck || !m || !full.length || o.volume <= 0 || trackSilent(p.tracks.find((t) => t.id === o.trackId))) continue;
    const total = peaksSpan(m);
    for (let k = Math.max(0, Math.floor((o.start - c.start) / step)); k < Math.min(n, Math.ceil((clipEnd(o) - c.start) / step)); k++) {
      const a = Math.max(c.start + k * step, o.start);
      const b = Math.min(c.start + (k + 1) * step, clipEnd(o));
      if (loud[k] || b <= a) continue;
      const mid = (a + b) / 2;
      if (peakBetween(full, total, mediaTimeAt(o, a), mediaTimeAt(o, b)) * o.volume * fadeAt(o, mid) * soundFadeAt(o, mid) >= TALK_LEVEL) loud[k] = 1;
    }
  }
  const spans: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    if (!loud[k]) continue;
    const last = spans[spans.length - 1];
    if (last && k * step - last[1] < DUCK_DOWN + DUCK_HOLD + DUCK_UP + 0.1) last[1] = (k + 1) * step;
    else spans.push([k * step, (k + 1) * step]);
  }
  const low = 1 - Math.min(1, Math.max(0, c.duck));
  // A lone knock or clap (under 0.3 s) isn't talk.
  return spans
    .filter(([a, b]) => b - a >= 0.3 - 1e-9)
    .flatMap(([a, b]): [number, number][] => [
      [a - DUCK_DOWN, 1],
      [a, low],
      [b + DUCK_HOLD, low],
      [b + DUCK_HOLD + DUCK_UP, 1],
    ]);
}

/** The gain `duckKeys` points give at `t` seconds into the clip. */
export function duckGain(keys: [number, number][], t: number): number {
  for (let i = 1; i < keys.length; i++) {
    const [t1, g1] = keys[i];
    if (t >= t1) continue;
    const [t0, g0] = keys[i - 1];
    return t <= t0 ? g0 : g0 + ((g1 - g0) * (t - t0)) / (t1 - t0);
  }
  return keys.length ? keys[keys.length - 1][1] : 1;
}

/** A track's clips in play order. */
export const trackOrder = (p: Project, trackId: string) => p.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);

/** Where a clip's transition into it overlaps: the clip before it on a magnetic track. */
export function previousOnTrack(p: Project, c: Clip): Clip | undefined {
  const order = trackOrder(p, c.trackId);
  const prev = order[order.findIndex((o) => o.id === c.id) - 1];
  return meets(prev, c) ? prev : undefined;
}

/**
 * Whether `cur` meets the clip before it on its track (touching, or overlapping for a transition): only then can a
 * transition join them. On a magnetic track they always do; on a free one, clips set apart have none.
 */
export function meets(prev: Clip | undefined, cur: Clip): prev is Clip {
  return prev !== undefined && cur.start <= clipEnd(prev) + 0.05;
}

/**
 * How long `cur` overlaps `prev`: its transition, but at most half of either clip so
 * neighbouring transitions never collide. 0 without a transition or a previous clip.
 */
export function transitionLength(prev: Clip | undefined, cur: Clip): number {
  if (!prev || !cur.transition) return 0;
  return Math.max(0, Math.min(cur.transition.duration, clipLength(prev) / 2, clipLength(cur) / 2));
}

/**
 * Transitions at time `t` for a clip on a magnetic track (`order` is that track's clips), matching the export:
 * how visible (`picture`) and loud (`sound`) it is (0–1), how white (`white`, for a flash), how far moved right (`shift`)
 * and down (`lift`) in frame widths/heights, how scaled (`zoom`) and turned clockwise in degrees (`turn`) about its box
 * centre, and its CSS `clip-path` or mask (`reveal`, "" when none). The incoming clip is drawn above the outgoing one.
 */
export function transitionMix(
  order: Clip[],
  clip: Clip,
  t: number
): { picture: number; sound: number; white: number; shift: number; lift: number; zoom: number; turn: number; reveal: string; scaleX?: number; filter?: string } {
  const i = order.findIndex((c) => c.id === clip.id);
  if (i === -1) return { picture: 1, sound: 1, white: 0, shift: 0, lift: 0, zoom: 1, turn: 0, reveal: "" };
  let picture = 1;
  let sound = 1;
  let white = 0;
  let shift = 0;
  let lift = 0;
  let zoom = 1;
  let turn = 0;
  let reveal = "";
  let scaleX = 1;
  let filter = "";
  const e = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * p);
  // A share (in %) of the frame's longer side, so it looks as strong at any preview size (project.rs `transition_moves`).
  const blur = (share: number) => (share >= 0.01 ? `blur(${share.toFixed(2)}cqmax)` : "");
  // A gradient's soft edge, solid up to `from` and gone by `to`, eased as the export's xfade eases it.
  const softEdge = (from: number, to: number, unit: string) =>
    [0, 0.25, 0.5, 0.75, 1].map((k) => `rgba(0, 0, 0, ${1 - k * k * (3 - 2 * k)}) ${from + (to - from) * k}${unit}`).join(", ");
  const incoming = meets(order[i - 1], clip) ? transitionLength(order[i - 1], clip) : 0;
  if (incoming > 0 && t < clip.start + incoming) {
    const p = Math.max(0, (t - clip.start) / incoming);
    const kind = clip.transition!.kind;
    // A flash's incoming clip is hidden until the outgoing one is all white (as the export does).
    if (kind === "dip") picture = Math.max(0, 2 * p - 1);
    else if (kind === "flash" || kind === "fade-white") {
      picture = p < 0.5 ? 0 : 1;
      white = 1 - Math.max(0, 2 * p - 1);
    } else if (kind === "dissolve") {
      if (p < 1) filter = `url(#dissolve-${Math.round(p * 50)})`;
    } else if (kind === "blur") {
      picture = p;
      filter = blur(1.75 * (1 - e(p)));
    } else if (kind === "squeeze") scaleX = Math.max(0.001, e(p));
    else if (kind === "slide" || kind === "cover-left") shift = 1 - e(p);
    else if (kind === "slide-right" || kind === "cover-right") shift = -(1 - e(p));
    else if (kind === "slide-up") lift = 1 - e(p);
    else if (kind === "slide-down") lift = -(1 - e(p));
    else if (kind === "reveal-left") {
      if (p < 1) reveal = `inset(0 0 0 ${(1 - p) * 100}%)`;
    } else if (kind === "reveal-right") {
      if (p < 1) reveal = `inset(0 ${(1 - p) * 100}% 0 0)`;
    } else if (kind === "zoom") {
      picture = p;
      zoom = 1.5 - 0.5 * e(p);
    } else if (kind === "zoom-in-blur") {
      picture = p;
      zoom = 1.5 - 0.5 * e(p);
      filter = blur(1.5 * (1 - e(p)));
    } else if (kind === "spin") {
      picture = p;
      zoom = 1.5 - 0.5 * e(p);
      turn = -90 * (1 - e(p));
    } else if (kind === "wipe-diag") {
      if (p < 1) reveal = `polygon(0 0, ${200 * p}% 0, 0 ${200 * p}%)`;
    } else if (kind.startsWith("wipe")) {
      const h = (1 - p) * 100;
      if (h > 0) {
        reveal =
          kind === "wipe"
            ? `inset(0 ${h}% 0 0)`
            : kind === "wipe-left"
              ? `inset(0 0 0 ${h}%)`
              : kind === "wipe-up"
                ? `inset(${h}% 0 0 0)`
                : `inset(0 0 ${h}% 0)`;
      }
    } else if (kind === "smooth-left") {
      if (p < 1) reveal = `linear-gradient(to left, ${softEdge(200 * p - 100, 200 * p, "%")})`;
    } else if (kind === "smooth-right") {
      if (p < 1) reveal = `linear-gradient(to right, ${softEdge(200 * p - 100, 200 * p, "%")})`;
    } else if (kind === "circle") {
      if (p < 1) reveal = `circle(${70.711 * p}% at 50% 50%)`;
    } else if (kind === "circle-close") {
      if (p < 1) reveal = `radial-gradient(circle farthest-corner at 50% 50%, transparent ${(1 - p) * 100}%, #000 ${(1 - p) * 100}%)`;
    } else if (kind === "radial") {
      if (p < 1) reveal = `conic-gradient(from 0deg at 50% 50%, ${softEdge(450 * p - 102.3, 450 * p - 45, "deg")})`;
    } else if (kind === "wind") {
      if (p < 1) {
        // project.rs `WIND` has the same.
        const edge = (lag: number) => Math.min(100, Math.max(0, (p * 1.35 - lag) * 100)).toFixed(1);
        const pts = [0, 0.22, 0.08, 0.3, 0.04, 0.26, 0.12, 0.35, 0.06].map((lag, k) => `${edge(lag)}% ${k * 12.5}%`).join(", ");
        reveal = `polygon(0 0, ${pts}, 0 100%)`;
      }
    } else picture = p;
    sound = transitionGain(p, true, clip.transition!.volume);
  }
  const next = order[i + 1];
  const outgoing = next && meets(clip, next) ? transitionLength(clip, next) : 0;
  if (next && outgoing > 0 && t >= next.start) {
    const p = Math.min(1, (t - next.start) / outgoing);
    const kind = next.transition!.kind;
    // Crossfade, zoom, wipe and circle keep the outgoing picture underneath; dip fades it to black, flash to white.
    if (kind === "dip") picture = Math.min(picture, Math.max(0, 1 - 2 * p));
    else if (kind === "flash" || kind === "fade-white") white = Math.max(white, Math.min(1, 2 * p));
    else if (kind === "blur") filter = [filter, blur(1.75 * e(p))].filter(Boolean).join(" ");
    else if (kind === "slide") shift = -e(p);
    else if (kind === "slide-right") shift = e(p);
    else if (kind === "slide-up") lift = -e(p);
    else if (kind === "slide-down") lift = e(p);
    else if (kind === "reveal-left") shift = -p;
    else if (kind === "reveal-right") shift = p;
    else if (kind === "zoom") zoom = 1 + 0.5 * e(p);
    else if (kind === "zoom-in-blur") {
      zoom = 1 + 0.5 * e(p);
      filter = [filter, blur(1.5 * e(p))].filter(Boolean).join(" ");
    } else if (kind === "spin") {
      zoom = 1 + 0.5 * e(p);
      turn = 90 * e(p);
    }
    sound = Math.min(sound, transitionGain(p, false, next.transition!.volume));
  }
  return { picture, sound, white, shift, lift, zoom, turn, reveal, ...(scaleX !== 1 && { scaleX }), ...(filter && { filter }) };
}

export function projectDuration(p: Project): number {
  return p.clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0);
}

/** Image editor sizes (Size tab), in pixels. */
export const IMAGE_SIZES = [
  { id: "square", label: "Square post", width: 1080, height: 1080 },
  { id: "portrait", label: "Portrait post", width: 1080, height: 1350 },
  { id: "story", label: "Story", width: 1080, height: 1920 },
  { id: "landscape", label: "Landscape", width: 1920, height: 1080 },
  { id: "thumbnail", label: "Video thumbnail", width: 1280, height: 720 },
  { id: "youtube-banner", label: "YouTube banner", width: 2560, height: 1440 },
  { id: "facebook-cover", label: "Facebook cover", width: 1640, height: 624 },
  { id: "x-header", label: "X header", width: 1500, height: 500 },
  { id: "pinterest", label: "Pinterest pin", width: 1000, height: 1500 },
  // Print at 300 pixels an inch.
  { id: "a4", label: "A4 print", width: 2480, height: 3508 },
  { id: "a5", label: "A5 flyer", width: 1748, height: 2480 },
  { id: "letter", label: "US Letter", width: 2550, height: 3300 },
  { id: "card", label: "Business card", width: 1050, height: 600 },
] as const;
/** The largest side an image may have (project.rs `validate`). */
export const MAX_IMAGE_SIDE = 8192;

/** A new, empty image (Image editor). */
export const newImageProject = (width = 1080, height = 1080, background = "#ffffff"): Project => ({ ...emptyProject(), image: { width, height, background } });

/** An image's layers, top first: each track with its one clip (actions.ts `asLayers`); empty tracks left out. */
export function layersOf(p: Project): { track: Track; clip: Clip }[] {
  return p.tracks.flatMap((track) => p.clips.filter((c) => c.trackId === track.id).map((clip) => ({ track, clip })));
}

/**
 * The layer a clipped layer shows through: the nearest one under it that isn't clipped itself, in the same group, as in
 * photo editors. None (it shows as a plain layer) at the bottom, across a group's edge or onto an adjustment layer.
 */
export function clipBase(p: Project, clip: Clip): Clip | undefined {
  if (!clip.clipped) return;
  const layers = layersOf(p);
  const at = layers.findIndex((l) => l.clip.id === clip.id);
  if (at < 0) return;
  for (const { track, clip: under } of layers.slice(at + 1)) {
    if (track.group !== layers[at].track.group) return;
    if (!under.clipped) return isAdjustment(under) ? undefined : under;
  }
}

export function emptyProject(): Project {
  return {
    media: [],
    // One track to start with, magnet off (clips move freely); more are added as they're needed.
    tracks: [{ id: "track-1", name: "Track 1" }],
    clips: [],
  };
}

/** Fills in fields added after a project was saved, so old project files keep opening. */
export function upgradeProject(p: Project): Project {
  // Before all tracks were equal, "Video 1" was the main track and its clips always filled
  // the frame; it becomes a magnetic track and its clips get the full size.
  const legacyMain = new Set(p.tracks.filter((t) => (t as Track & { main?: boolean }).main).map((t) => t.id));
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      // Tracks had kinds (video, audio, text, effects) before every track took everything;
      // a hidden audio track was off, which is now its mute.
      const { main, kind, ...rest } = t as Track & { main?: boolean; kind?: string };
      const off = kind === "audio" && rest.hidden ? { hidden: undefined, muted: true } : {};
      return { ...rest, ...off, ...(main ? { magnetic: true } : {}) };
    }),
    clips: p.clips.map((c) => {
      const legacy = c as Clip & { position?: Position };
      const place = legacy.position ? POSITIONS[legacy.position] : undefined;
      const wasMain = legacyMain.has(c.trackId);
      return {
        ...c,
        speed: c.speed ?? 1,
        fadeIn: c.fadeIn ?? 0,
        fadeOut: c.fadeOut ?? 0,
        crop: c.crop ?? NO_CROP,
        size: wasMain ? 1 : c.size,
        x: wasMain ? 0.5 : (c.x ?? place?.x ?? 0.5),
        y: wasMain ? 0.5 : (c.y ?? place?.y ?? 0.5),
      };
    }),
  };
}

/**
 * The main track, where new videos go by default and the Cover sits: the lowest with the magnet on,
 * else the lowest showing a picture, else the lowest without sound (music added below doesn't take it).
 */
export const mainTrack = (p: Project) => {
  const up = [...p.tracks].reverse();
  const has = (t: Track, test: (c: Clip) => boolean) => p.clips.some((c) => c.trackId === t.id && test(c));
  return up.find((t) => t.magnetic) ?? up.find((t) => has(t, (c) => showsPicture(p, c))) ?? up.find((t) => !has(t, (c) => Boolean(c.mediaId))) ?? up[0];
};
/** `ids` and the clips grouped with them (`Clip.group`), without any on a locked track. */
export function withGroups(p: Project, ids: string[]): string[] {
  const picked = new Set(ids);
  const groups = new Set(p.clips.flatMap((c) => (c.group && picked.has(c.id) ? [c.group] : [])));
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id));
  return p.clips.filter((c) => (picked.has(c.id) || (c.group && groups.has(c.group))) && !locked.has(c.trackId)).map((c) => c.id);
}
export const trackOf = (p: Project, c: Clip) => p.tracks.find((t) => t.id === c.trackId);
export const mediaOf = (p: Project, c: Clip) => p.media.find((m) => m.id === c.mediaId);
/** A clip that draws a picture: a video or a still image (not a sound file, text or a block). */
export const showsPicture = (p: Project, c: Clip) => Boolean(c.mediaId && mediaOf(p, c)?.hasVideo);

/** A clip with no media time of its own (text, or a still image): it can be any length. */
export const isStill = (p: Project, c: Clip) => !c.mediaId || Boolean(mediaOf(p, c)?.source.image);

/** A filter or effect block, rather than text. */
/** A filter or effect block of its own (a video clip can also carry a filter and an effect inside it). */
export const isBlock = (c: Clip) => !c.mediaId && Boolean(c.look || c.effect || c.adjust);

/** A shape clip (`shapes.ts`). */
export const isShape = (c: Clip) => Boolean(c.shape);

/** An Image editor adjustment layer (adjustments.ts). */
export const isAdjustment = (c: Clip): c is Clip & { adjustment: Adjustment } => !c.mediaId && Boolean(c.adjustment);

/** Whether W and H keep the layer's shape: its link when set, else photos and text yes, shapes no. */
export const keepsShape = (c: Pick<Clip, "aspectLock" | "shape">) => c.aspectLock ?? !c.shape;

/** A text clip (not media, a shape, a filter/effect block or an adjustment layer). */
export const isText = (c: Clip) => !c.mediaId && !c.shape && !isBlock(c) && !c.adjustment;

/** A name for the project list: the first thing imported. */
export const projectName = (p: Project) => p.name ?? p.media[0]?.name.replace(/\.[a-z0-9]{2,4}$/i, "") ?? "Untitled project";

/** A media item for something just fetched or opened. */
export function mediaFromSource(source: MediaSource): MediaItem {
  const video = source.streams.filter((s) => s.kind === "video");
  const audio = source.streams.filter((s) => s.kind === "audio");
  // A file's whole name, but the title when the file is a copy Craftora made of it (a TIFF's PNG, local.rs).
  const file = source.url.split(/[\\/]/).pop() ?? "";
  return {
    id: crypto.randomUUID(),
    name: source.local && file && !(isWorkingFile(source.url) && !file.startsWith(source.title)) ? file : source.title,
    source,
    hasVideo: video.length > 0,
    hasAudio: audio.length > 0 || source.previewHasAudio !== false,
    videoFormat: usualFormat(source) ?? "",
    audioFormat: audio[0]?.id ?? "",
  };
}

/** 1080p is a sensible default when offered; otherwise the best available. */
const usualFormat = (source: MediaSource) => {
  const video = source.streams.filter((s) => s.kind === "video");
  return (video.find((s) => s.label.startsWith("1080p")) ?? video[0])?.id;
};

/**
 * The export quality picked before, in a fresh read of the same link. YouTube can list the same
 * quality under another format next time (1080p as 270 instead of 137); the old id then matched
 * nothing, the size read 0 MB and the download could ask for a format that's gone. A quality
 * that's gone (or an id saved before this was fixed) gets the usual default, as a new fetch does.
 */
export function sameFormat(format: string, before: MediaSource, after: MediaSource): string {
  if (after.streams.some((s) => s.id === format)) return format;
  const label = before.streams.find((s) => s.id === format)?.label;
  return after.streams.find((s) => s.label === label)?.id ?? usualFormat(after) ?? format;
}

/** About two lines of captions on screen. */
export const CAPTION_CHARS = 80;

/** How many words a caption has, split at spaces as whisper's word times are (`Caption.words`). */
const spokenCount = (text: string) => text.match(/\S+/g)?.length ?? 0;

// Once: making one takes longer than using it on a line.
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Letters (not signs) of scripts without spaces between words: Khmer, Japanese, Chinese. */
export const UNSPACED = /[\u1780-\u17D3\u17DC\u3040-\u30FF\u3400-\u9FFF]/;

/**
 * Captions cut into pieces of at most `max` characters, at whole words (Khmer's too, which has no
 * spaces between them), each piece shown for its share of its line's time. Some sites'
 * captions hold a whole paragraph per line, which covered the picture.
 */
export function readableCaptions(lines: Caption[], max = CAPTION_CHARS): Caption[] {
  return lines.flatMap((line) => {
    if (line.text.length <= max) return [line];
    const pieces: string[] = [];
    let current = "";
    const add = (part: string) => {
      if (current.trim() && (current + part).trim().length > max) {
        pieces.push(current.trim());
        current = "";
      }
      current += part;
    };
    // Marks stay with their word ("rain,", "(twice)."): a piece starts after a space, or between two words written without.
    const parts: string[] = [];
    for (const { segment } of WORDS.segment(line.text)) {
      const last = parts[parts.length - 1] ?? "";
      const apart = /\s$/.test(last) ? /\S/.test(segment) : UNSPACED.test(last.slice(-1)) && UNSPACED.test(segment[0]);
      if (apart || !last) parts.push(segment);
      else parts[parts.length - 1] += segment;
    }
    for (const part of parts) {
      if (part.trim().length <= max) {
        add(part);
        continue;
      }
      // Longer than a piece (a web address): cut at its marks, and a "word" longer than that between letters.
      for (const { segment } of WORDS.segment(part)) {
        if (segment.length > max) for (const { segment: letter } of LETTERS.segment(segment)) add(letter);
        else add(segment);
      }
    }
    if (current.trim()) pieces.push(current.trim());
    const total = pieces.reduce((n, p) => n + p.length, 0);
    const sizes = pieces.map(spokenCount);
    // whisper's word times, when every piece holds whole words of the line: a piece then starts at its first word.
    const timed = line.words?.length === spokenCount(line.text) && sizes.reduce((n, s) => n + s, 0) === line.words.length ? line.words : undefined;
    let start = line.start;
    let said = 0;
    return pieces.map((text, i) => {
      const words = timed?.slice(said, said + sizes[i]);
      said += sizes[i];
      const end = i === pieces.length - 1 ? line.end : timed ? Math.min(line.end, Math.max(start, timed[said])) : start + ((line.end - line.start) * text.length) / total;
      const piece = { ...line, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, text, words };
      start = end;
      return piece;
    });
  });
}

/**
 * A media's captions as shown, exported and transcribed: readable pieces, without the ">>" that
 * TV-style captions (YouTube's among them) put where a new speaker starts.
 */
export function captionLines(lines: Caption[]): Caption[] {
  return readableCaptions(lines.map((line) => ({ ...line, text: unmarked(line.text) })).filter((line) => line.text));
}

/** Caption text without speaker marks (">>"). */
export const unmarked = (text: string) => text.replace(/(^|\s)>>\s*/g, "$1").trim();

/**
 * Text broken into lines of at most `max` characters at whole words, as the preview wraps it:
 * FFmpeg draws each line as given, so a long caption ran off the picture's edges.
 */
export function wrapText(text: string, max: number): string {
  return text
    .split("\n")
    .map((line) => readableCaptions([{ start: 0, end: 1, text: line }], max).map((piece) => piece.text).join("\n"))
    .join("\n");
}

/** A text clip's lines in a frame, the same in the preview and the export. */
export function textLines(text: string, size: number, frame: { width: number; height: number }, font?: string, spacing = 0): string {
  // Letters of bold text are about 0.6 of their height wide (with room to spare); lines fill up to 92% of the width. A
  // library font is that much wider or narrower than the default (Windows' own fonts wrap as they always have).
  const letter = 0.6 * ((libraryFont(font)?.width ?? 0.473) / 0.473) + spacing;
  return wrapText(text, Math.max(8, Math.floor((0.92 * frame.width) / (letter * size * frame.height))));
}

/**
 * Words wrapped to lines no wider than `max` by `measure` (a text box's own, as the browser wraps a `pre-wrap` box): each
 * paragraph (its Enters kept) filled greedily; a word longer than the box stays whole on its own line.
 */
export function wrapWords(text: string, max: number, measure: (run: string) => number): string {
  return text
    .split("\n")
    .map((paragraph) => {
      const lines: string[] = [];
      let line = "";
      for (const word of paragraph.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (line && measure(next) > max) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      return [...lines, line].join("\n");
    })
    .join("\n");
}

/**
 * Where the cursor at `k` in what was typed (`typed`) falls among the letters drawn (`shown`: its wrapped lines, where a
 * space may have become a line break and breaks may have been added): the count of letters before it, line breaks not
 * counted (a bent text's pieces are its letters in order), and whether it's at a line's end (drawn after the letter
 * before it, not before the next line's first).
 */
export function caretAmong(typed: string, shown: string, k: number): { before: number; lineEnd: boolean } {
  let [i, j, before] = [0, 0, 0];
  while (i < k && j < shown.length) {
    if (typed[i] === shown[j] || (typed[i] === " " && shown[j] === "\n")) {
      if (shown[j] !== "\n") before++;
      i++;
    }
    j++;
  }
  return { before, lineEnd: j >= shown.length || shown[j] === "\n" };
}

/** A spoken line on the timeline: a caption piece of a clip that plays it. */
export interface TranscriptLine {
  id: string;
  clipId: string;
  /** Timeline seconds of the part that plays. */
  start: number;
  end: number;
  /** Media seconds of the whole caption piece (its words are timed across these). */
  mediaStart: number;
  mediaEnd: number;
  text: string;
  mediaId?: string;
  /** Who says it (`Caption.speaker`). */
  speaker?: number;
  /** When each of its words starts, in media seconds (`Caption.words`). */
  words?: number[];
}

/** What's said on the timeline, in order, from the captions of every clip that has them. A reversed clip says its
 * lines last first (each still reads forwards, its words said from the last). */
export function transcript(p: Project): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const seen = new Set<string>();
  // Once per video: cut up, it has hundreds of clips.
  const pieces = new Map(p.media.map((m) => [m.id, captionLines(m.captions?.lines ?? [])]));
  for (const clip of p.clips) {
    for (const piece of pieces.get(clip.mediaId ?? "") ?? []) {
      const from = Math.max(piece.start, clip.in);
      const to = Math.min(piece.end, clip.out);
      if (to - from < 0.05) continue;
      const [a, b] = [timelineTimeAt(clip, from), timelineTimeAt(clip, to)].sort((x, y) => x - y);
      const start = Math.round(a * 1000) / 1000;
      // The same video on a picture track and a sound track says it once.
      const key = `${start}|${piece.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const end = Math.round(b * 1000) / 1000;
      lines.push({ id: `${clip.id}@${from}`, clipId: clip.id, start, end, mediaStart: piece.start, mediaEnd: piece.end, text: piece.text, mediaId: clip.mediaId, speaker: piece.speaker, words: piece.words });
    }
  }
  return lines.sort((a, b) => a.start - b.start);
}

/** A word (or the space or mark between words) of a transcript line, timed in media seconds. */
export interface TranscriptWord {
  text: string;
  /** Where it starts in the line's text. */
  at: number;
  start: number;
  end: number;
  /** False for spaces and punctuation. */
  word: boolean;
}

/**
 * A line's words, timed by whisper's word times (`Caption.words`): each word lasts until the next one starts, the
 * last until the line ends, and the letters of a word written without spaces (Khmer, Chinese) share its time. Without
 * them (a website's captions, lyrics, an edit that changed how many words there are), by where each sits in the line.
 */
export function wordsOf(line: Pick<TranscriptLine, "text" | "words" | "mediaStart" | "mediaEnd">): TranscriptWord[] {
  const length = Math.max(1, line.text.length);
  const span = line.mediaEnd - line.mediaStart;
  const spoken = [...line.text.matchAll(/\S+/g)];
  let last = line.mediaStart;
  const starts = line.words?.length === spoken.length ? line.words.map((t) => (last = Math.min(line.mediaEnd, Math.max(last, t)))) : undefined;
  /** Media time at letter `i` of the text. */
  const at = (i: number) => {
    if (!starts) return line.mediaStart + (span * i) / length;
    // The word holding letter `i`, or the one after the space it's in.
    const k = spoken.findIndex((w) => i < w.index + w[0].length);
    if (k < 0) return line.mediaEnd;
    const from = spoken[k].index;
    const next = starts[k + 1] ?? line.mediaEnd;
    return i <= from ? starts[k] : starts[k] + ((next - starts[k]) * (i - from)) / spoken[k][0].length;
  };
  return [...WORDS.segment(line.text)].map(({ segment, index, isWordLike }) => ({
    text: segment,
    at: index,
    start: at(index),
    end: at(index + segment.length),
    word: Boolean(isWordLike),
  }));
}

/** Whether a caption has whisper's time for every word it shows (a retyped line may not fit them). */
export const wordsTimed = (line: Caption) => Boolean(line.words?.length) && line.words?.length === spokenCount(line.text);

/**
 * The words of a caption line that `clip` says: with whisper's times, those it plays some of. Guessed times only tell
 * where the clip was cut at a word (in the Transcript); cut anywhere else, at a pause say, it may say any of the line.
 */
export function wordsIn(line: Caption, clip: Clip): TranscriptWord[] {
  const words = wordsOf({ ...line, mediaStart: line.start, mediaEnd: line.end });
  const timed = wordsTimed(line);
  const edge = (t: number, whole: number) => (timed || words.some((w) => Math.abs(w.start - t) < 0.002) ? t : whole);
  const [from, to] = [edge(clip.in, line.start), edge(clip.out, line.end)];
  const said = words.filter((w) => Math.min(w.end, to) - Math.max(w.start, from) >= Math.min(0.05, (w.end - w.start) / 2));
  // Only a mark left of it: nothing said. Nor does it start with the mark of a word cut off.
  if (words.some((w) => w.word) && !said.some((w) => w.word)) return [];
  return said.slice(Math.max(0, said.findIndex((w) => w.word || w.at === 0 || /\s/.test(line.text[w.at - 1]))));
}

/** Words picked to cut, as media-time ranges per clip, touching ones joined. */
export function cutRanges(picked: { clipId: string; start: number; end: number }[]): Map<string, [number, number][]> {
  const byClip = new Map<string, [number, number][]>();
  for (const p of [...picked].sort((a, b) => a.start - b.start)) {
    const ranges = byClip.get(p.clipId) ?? [];
    const last = ranges[ranges.length - 1];
    if (last && p.start - last[1] < 0.05) last[1] = Math.max(last[1], p.end);
    else ranges.push([p.start, p.end]);
    byClip.set(p.clipId, ranges);
  }
  return byClip;
}

/** A word as the transcript's search compares it: "Um," and "um" are the same. Marks stay: they're Khmer's vowels. */
const plainWord = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']+/gu, "");

/**
 * Every place `query` (a word or a few) is said, as the [line, word] indices to cut there: whole words only, so
 * "um" finds "Um," but not "umbrella". `kept` leaves out words already cut from the timeline.
 */
export function findSaid(lines: TranscriptWord[][], query: string, kept: (line: number, word: number) => boolean = () => true): [number, number][][] {
  const wanted = query.split(/\s+/).map(plainWord).filter(Boolean);
  const found: [number, number][][] = [];
  if (!wanted.length) return found;
  lines.forEach((words, l) => {
    const said = words.flatMap((w, i) => (w.word && kept(l, i) ? [i] : []));
    /** How many words from the `k`th on say `want`: one, or a few with no space between ("made-up", Khmer). */
    const spoken = (k: number, want: string) => {
      let text = "";
      for (let n = k; n < said.length; n++) {
        if (n > k && words.slice(said[n - 1] + 1, said[n]).some((w) => w.word || /\s/.test(w.text))) return 0;
        text += plainWord(words[said[n]].text);
        if (text === want) return n - k + 1;
        if (!want.startsWith(text)) return 0;
      }
      return 0;
    };
    for (let k = 0; k < said.length; k++) {
      let end = k;
      for (const want of wanted) {
        const n = spoken(end, want);
        end = n ? end + n : k;
        if (!n) break;
      }
      if (end === k) continue;
      found.push(said.slice(k, end).map((w): [number, number] => [l, w]));
      k = end - 1;
    }
  });
  return found;
}

/**
 * Loudness bars (0–100) across a media item: real FFmpeg peaks, measured once it's a file on this
 * PC. None for a link until then (a made-up wave didn't match the sound, and fooled Cut silences).
 */
export function peaksFor(media: MediaItem | undefined): number[] {
  if (!media || !media.hasAudio || media.source.image) return [];
  return media.source.peaks ?? [];
}

/** `bars` loudness values (0–100) for the part of `media` that `clip` plays, with volume and fades. */
/** The loudest of a wave's bars between media times `a` and `b` (seconds, either order). */
export function peakBetween(full: number[], total: number, a: number, b: number): number {
  if (!full.length) return 0;
  const lo = Math.min(full.length - 1, Math.max(0, Math.floor((Math.min(a, b) / total) * full.length)));
  const hi = Math.min(full.length, Math.max(lo + 1, Math.ceil((Math.max(a, b) / total) * full.length)));
  let loudest = 0;
  for (let i = lo; i < hi; i++) loudest = Math.max(loudest, full[i]);
  return loudest;
}

/** Seconds a media item's loudness bars cover: as many as there are at their rate (a file's sound can end before its
 * picture), else its length. */
export const peaksSpan = (media: MediaItem) =>
  media.source.peaksRate && media.source.peaks?.length ? media.source.peaks.length / media.source.peaksRate : Math.max(0.1, media.source.duration);

/** A clip's sound wave in `bars` along it: each where it plays (speed curves too), with its volume, fades and the dips of
 * Lower while someone talks (`duck`, its `duckKeys`). */
export function clipPeaks(clip: Clip, media: MediaItem | undefined, bars: number, muted = false, duck: [number, number][] = []): number[] {
  const full = peaksFor(media);
  if (!media || !full.length || bars <= 0 || muted || clip.volume <= 0) return Array.from({ length: Math.max(0, bars) }, () => 4);
  const total = peaksSpan(media);
  const len = clipLength(clip);
  const at = (u: number) => mediaTimeAt(clip, clip.start + u * len);
  return Array.from({ length: bars }, (_, i) => {
    // Each bar: the loudest moment in the stretch of sound it stands for.
    const loud = peakBetween(full, total, at(i / bars), at((i + 1) / bars));
    const t = clip.start + ((i + 0.5) / bars) * len;
    const fade = fadeAt(clip, t) * soundFadeAt(clip, t) * duckGain(duck, t - clip.start);
    return Math.max(4, Math.min(100, Math.round(loud * clip.volume * fade)));
  });
}

/** Finds quiet stretches `[start, end]` (in media seconds) from a media item's loudness bars. */
/** `peaks` squeezed into `count` bars (the loudest of each stretch), scaled so the loudest bar is 1. */
export function waveBars(peaks: number[], count: number): number[] {
  if (peaks.length === 0) return [];
  const bars = Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * peaks.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / count));
    return Math.max(...peaks.slice(from, to));
  });
  const top = Math.max(...bars) || 1;
  return bars.map((b) => b / top);
}

export function silencesFromPeaks(media: MediaItem, start: number, end: number): [number, number][] {
  const full = peaksFor(media);
  const total = peaksSpan(media);
  if (!full.length || end <= start) return [];
  const step = total / full.length;
  const out: [number, number][] = [];
  let quietStart: number | null = null;
  for (let i = 0; i < full.length; i++) {
    const t0 = i * step;
    const t1 = (i + 1) * step;
    if (t1 <= start || t0 >= end) continue;
    if (full[i] <= 12) {
      quietStart ??= Math.max(start, t0);
    } else if (quietStart !== null) {
      const qEnd = Math.min(end, t0);
      if (qEnd - quietStart >= 0.35) out.push([quietStart, qEnd]);
      quietStart = null;
    }
  }
  if (quietStart !== null && end - quietStart >= 0.35) out.push([quietStart, end]);
  return out;
}


/** Craftora's own working files (cut-outs and paint strokes in AppData), never shown in the Media library. */
/**
 * `fresh`, a file on this PC standing in for `old` (a link's download, or the file opened again): it keeps where `old`
 * came from, the link, who posted it, its chapters and the website's captions. Only where the media is changes.
 */
export function withOrigin(fresh: MediaSource, old: MediaSource): MediaSource {
  const link = old.local ? old.link : old.url;
  if (!fresh.local || !link) return fresh;
  return { ...fresh, link, uploader: old.uploader || fresh.uploader, chapters: fresh.chapters ?? old.chapters, captions: old.captions, captionTracks: old.captionTracks };
}

export const isWorkingFile = (path: string) => /com\.cchheanglim\.craftora[\\/]cutouts[\\/]/i.test(path);

/**
 * `entries` with every file on this PC in `media` added (newest first) or its picture filled in;
 * past `limit` the oldest unstarred ones drop off. The same array when nothing changed.
 */
export function withImported(entries: LibraryEntry[], media: MediaItem[], limit: number, now = Date.now()): LibraryEntry[] {
  const next = [...entries];
  let changed = false;
  for (const m of media) {
    const path = m.source.url;
    if (!m.source.local || m.source.live || m.missing || isWorkingFile(path)) continue;
    const thumbnail = m.source.thumbnail?.startsWith("data:") ? m.source.thumbnail : undefined;
    const animated = m.source.animated;
    const { link } = m.source;
    const at = next.findIndex((e) => e.path === path);
    if (at >= 0) {
      if (thumbnail && next[at].thumbnail !== thumbnail) [next[at], changed] = [{ ...next[at], thumbnail }, true];
      if (animated && !next[at].animated) [next[at], changed] = [{ ...next[at], animated }, true];
      if (link && !next[at].link) [next[at], changed] = [{ ...next[at], link }, true];
      continue;
    }
    const kind = m.source.image ? "image" : m.hasVideo ? "video" : "audio";
    next.unshift({ path, name: path.split(/[\\/]/).pop() ?? m.name, kind, duration: m.source.image ? 0 : m.source.duration, animated, thumbnail, link, addedAt: now });
    changed = true;
  }
  for (let i = next.length - 1; next.length > limit && i >= 0; i--) if (!next[i].saved) next.splice(i, 1);
  return changed ? next : entries;
}
