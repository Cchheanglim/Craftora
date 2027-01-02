import { reframed } from "./project/reframe";
import { KEY_GROUPS, SAME_MOMENT, addKeys, easeKeys, isKeyed, keyAt, keyedClip, keyMoments, muteClip, removeKeys, type KeyGroup, type KeyProp, type Keys } from "./project/keyframes";
import { KeyContext, type Keying } from "./components/KeyDiamond";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { flushStored, store, stored, storedWaiting } from "./lib/stored";
import { pressed, pressedIndex } from "./lib/shortcuts";
import type { Caption, ExportSettings, Job, MediaSource, RenderSpec } from "./types";
import { DEMO_JOBS, DEMO_SOURCES } from "./data/demo";
import {
  engineStatus,
  exportEncoder,
  fetchMedia,
  keptThumbnail,
  siteCheckAvailable,
  setSiteCheckKey,
  inDesktopApp,
  makePreview,
  onPreviewCache,
  prefetchPreview,
  onFileDrop,
  localThumbnail,
  audioPeaks,
  errorText,
  findOnPage,
  linkProblem,
  pageFirst,
  postTitle,
  linkPeaks,
  loadCaptions,
  makeCaptions,
  cancelCaptions,
  onSpeechProgress,
  onSpeechLines,
  detectSilences,
  findBeats,
  openLocal,
  openPicked,
  renameDownload,
  deleteFile,
  deletedFiles,
  probeLocal,
  recordLive,
  recordingUrl,
  RECORDINGS,
  allowLocal,
  pickFolder,
  saveGifFrom,
  saveSnapshot,
  stopRecording,
  besideOf,
  snapshot,
  saveVoice,
  saveSrt,
  openCaptionsFile,
  pickMediaFiles,
  pickGifFiles,
  pickSoundFiles,
  isFontFile,
  isImageFile,
  isSoundFile,
  saveSoundFrom,
  pickMediaFile,
  pickPack,
  pickPackPlace,
  revealFile,
  pickPicture,
  fileThumbnail,
  openSignIn,
  closeSignInPreload,
  onFetchPage,
  type FoundPage,
  signOutEverywhere,
  tellSignIn,
  updateYtDlp,
  type EngineStatus,
  handOver,
  quitApp,
  type HandedDownload,
  setWindowFullscreen,
  measureVideo as measureVideoSamples,
  type Measured,
  checkFolders,
} from "./lib/engine";
import {
  DEFAULT_OUTPUT_DIR,
  deleteProject,
  getDownloadsDir,
  getBackupDir,
  getOutputDir,
  listProjects,
  packProject,
  unpackProject,
  listsWriting,
  listsWritten,
  loadFetchHistory,
  loadHistory,
  loadProject,
  saveFetchHistory,
  saveHistory,
  saveProject,
  setDownloadsDir,
  setBackupDir,
  setOutputDir,
  recentFolders,
  keepRecentFolder,
  type FetchEntry,
  type ProjectEntry,
  loadMediaLibrary,
  saveMediaLibrary,
  LIBRARY_LIMIT,
  type LibraryEntry,
} from "./lib/storage";
import { captureFrame, captureThumbnail, coverFrame } from "./lib/thumbnail";
import { watchClip } from "./lib/watch";
import { MAX_RUNNING, folded, isRunning, resumable, useQueue } from "./state/useQueue";
import { folderText } from "./state/jobWords";
import { storeEdition, useUpdates } from "./lib/updates";
import { formatClock } from "./lib/timecode";
import { saidSources, type SaidHit, type SaidSource } from "./lib/saidSearch";
import { applyTheme, saveTheme, savedTheme, windowsLight, type Theme } from "./lib/theme";
import { captionsLanguage, captionsModel, preference, setCaptionsModel, setPreference, type Preference } from "./lib/preferences";
import { gridLines } from "./lib/guides";
import { useGlideScroll } from "./lib/glide";
import { behindAll, behindOf, behindPicture } from "./project/behind";
import { useProject } from "./project/useProject";
import { applyEdit, SHOWN_CAPTIONS, timelineCaptions, voiceTrack, withShownCaptions, type ClipPatch, type EditAction } from "./project/actions";
import { stepName } from "./project/stepName";
import { usePlayback, useTime } from "./project/usePlayback";
import { cutModeApplies, formatSize, frameOf, inPlayOrder, planExport, sizeSamples, specAt, videosFolder, videoSizeMb, type ExportPlan, type SizeSample } from "./project/exportPlan";
import { editsOf, type CopiedEdits } from "./lib/batch";
import { ManyPictures } from "./components/ManyPictures";
import {
  NEW_TEXT_FONT,
  withGroups,
  NO_CROP,
  mainTrack,
  showsPicture,
  clipEnd,
  emptyProject,
  mediaTimeAt,
  timelineTimeAt,
  isShape,
  MIN_CLIP,
  trackLabel,
  type Clip,
  type Collage,
  type Crop,
  mediaFromSource,
  sameFormat,
  previousOnTrack,
  clipLength,
  clipBase,
  isAdjustment,
  isBlock,
  isText,
  POSITIONS,
  meets,
  trackOrder,
  projectDuration,
  projectName,
  newImageProject,
  MAX_IMAGE_SIDE,
  IMAGE_SIZES,
  silencesFromPeaks,
  upgradeProject,
  layersOf,
  type MediaItem,
  type Project,
  type TextFont,
  withImported,
  withOrigin,
  SPOKEN,
} from "./project/model";
import { exportFacts } from "./project/exportFacts";
import { canvasPatch, cropInPlace, croppedPicture, layerBox, turned, type Turn } from "./project/layerBox";
import { inkOn, layerText, textLayout } from "./lib/textPicture";
import { Toolbar } from "./components/Toolbar";
import { Sidebar, type View } from "./components/Sidebar";
import { MediaPanel, type Tab as MediaTab } from "./components/MediaPanel";
import { LayersPanel, layerName } from "./components/LayersPanel";
import { HistoryPanel } from "./components/HistoryPanel";
import { AdjustmentPanel } from "./components/AdjustmentPanel";
import { ADJUSTMENT_KINDS, adjustmentLabel, type AdjustmentKind } from "./project/adjustments";
import { CommandBox, type Command } from "./components/CommandBox";
import { removeBackground, savePicture } from "./lib/cutout";
import { BRUSH_MAX, BRUSH_MIN, COLOURS_START, PAINT_START, PAINT_TOOLS, likeStart, RETOUCH_TOOLS, copies, invert, multiply, photoToImage, mends, retouches, strokes, strokeSaves, withRoom, type PaintColours, type PaintSettings, type PaintTool, type Room } from "./lib/paint";
import { ERASER_ID, ERASER_MB, eraserReady, getEraser } from "./lib/erase";
import {
  SELECT_START,
  SELECT_TOOLS,
  combine,
  expandSelection,
  isEmpty,
  featherSelection,
  gridOf,
  invertSelection,
  keepTo,
  selectAll,
  selectionFromAlpha,
  selectionBounds,
  selectionCanvas,
  selectionInLayer,
  selectionMask,
  wandSelection,
  type Selection,
  type SelectMode,
  type SelectTool,
} from "./lib/selection";
import { pngOf, type Painting } from "./components/PaintSurface";
import { keepPictureBrush, pictureTipCode } from "./lib/brushes";
import { stickerEdge } from "./lib/stickers";
import { isCaptionFile, isLutFile } from "./lib/dropKind";
import { changeGroups, openGroup, putInGroup } from "./lib/groups";
import { StickersPanel } from "./components/StickersPanel";
import { FramesPanel, SHAPE_FRAMES } from "./components/FramesPanel";
import { frameCanvas, frameRoom, ownFrameCanvas, type FrameStyle } from "./lib/frames";
import { CollagePanel } from "./components/CollagePanel";
import { layCollage, layoutsFor } from "./lib/collage";
import { followThing } from "./lib/follow";
import type { Box } from "./project/follow";
import { atEdge, drawnOn, stayBy, withCover } from "./project/followPath";
import type { FollowHow } from "./components/FollowPicker";
import { addToBox, fitsOf, laySplit, pictureShape, rebox, showingAt, splitAt, splitBoxes, swapBoxes, takeOut, usedBoxes, withLayout } from "./lib/splitScreen";
import { SplitPanel } from "./components/SplitPanel";
import { PORTRAIT_LOOKS, PortraitPanel, portraitFx } from "./components/PortraitPanel";
import { findFaces, findParts } from "./lib/face";
import { keptFaces } from "./lib/portrait";
import { ColourSquares } from "./components/ColourSquares";
import { PaintOptions } from "./components/PaintOptions";
import { SelectOptions } from "./components/SelectOptions";
import { SelectModifyDialog, type ModifyKind } from "./components/SelectModifyDialog";
import { composeCanvas, composeImage, composeThumbnail, photo, SHARPEN_MB, type ComposeOptions } from "./lib/compose";
import { mergedPicture, mergePlan } from "./lib/merge";
import { blankMask, clipMaskBox, cutoutMask, greyHex, greysOf, invertedMask, lumaToAlpha, maskAffine, mirroredMask, remapMask, shapeMask, usedMask } from "./lib/mask";
import { SHAPES, shapeBox } from "./project/shapes";
import { MaskPanel } from "./components/MaskPanel";
import { DocumentSummary, ImageSizePanel } from "./components/ImageSizePanel";
import { ImageOptions } from "./components/ImageOptions";
import { NewImageDialog } from "./components/NewImageDialog";
import { PictureSizeDialog, type Anchor } from "./components/PictureSizeDialog";
import { LayerFxStack } from "./components/LayerFxStack";
import { FxWindow } from "./components/FxWindow";
import { FX_GROUPS, LAYER_FX, hasPoint, isPortrait, newLayerFx, type LayerFx, type LayerFxKind } from "./project/layerFx";
import { ColourRangePanel } from "./components/ColourRangePanel";
import { MenuBar, type Menu, type MenuItem } from "./components/MenuBar";
import { ContextMenu, type MenuItem as CtxMenuItem } from "./components/ContextMenu";
import { ImageWorkspace, ZoomSelect, useImageView, type ImageTool } from "./components/ImageWorkspace";
import { Home, ago, type LinkSettings } from "./components/Home";
import { TimelineDivider } from "./components/TimelineDivider";
import { EdgeResizer, PANEL_WIDTH, SIDE_WIDTH, roomFor } from "./components/EdgeResizer";
import { EFFECT_SETTINGS, LOOKS, PICTURE_EFFECTS, dropEdits, strengthMax, type FxItem } from "./project/effects";
import { FxPanel, STILL_EFFECTS, type FxTab } from "./components/FxPanel";
import { GifPanel } from "./components/GifPanel";
import { SoundFxPanel } from "./components/SoundFxPanel";
import { CropDialog } from "./components/CropDialog";
import { EnhanceDialog, type EnhanceTarget } from "./components/EnhanceDialog";
import { enhanceWanted, makeEnhanced } from "./lib/enhance";
import { IconTabs } from "./components/IconTabs";
import { addFonts, loadFont } from "./lib/fonts";
import { makeLightCopy } from "./lib/lightCopy";
import { Icon, type IconName } from "./components/Icon";
import { SoundPanel } from "./components/SoundPanel";
import { LEVEL_STEP, VoicePanel } from "./components/VoicePanel";
import { Tooltip } from "./components/Tooltip";
import { useFetchReview } from "./components/FetchDetails";
import { Preview } from "./components/Preview";
import { TimelineEditor, beginMediaDrag, type ClipCommand } from "./components/TimelineEditor";
import { AddText, Inspector, KEY_START, Slider, type ClipSection } from "./components/Inspector";
import { CaptionsPanel } from "./components/CaptionsPanel";
import { ExportPanel } from "./components/ExportPanel";
import { ExportDialog } from "./components/ExportDialog";
import { LayerStyleDialog } from "./components/LayerStyleDialog";
import { QueueDock } from "./components/QueueDock";
import { Library } from "./components/Library";
import { Projects } from "./components/Projects";
import { MediaLibrary } from "./components/MediaLibrary";
import { Downloads } from "./components/Downloads";
import { History } from "./components/History";
import { Transcript } from "./components/Transcript";
import { Settings } from "./components/Settings";
import { CrashGuard } from "./components/CrashGuard";
import { AssistantPanel } from "./components/AssistantPanel";
import { TextMenu } from "./components/TextMenu";
import { WelcomeDialog, welcomeHidden } from "./components/WelcomeDialog";
import { useConfirm } from "./components/ConfirmDialog";
import { CaptionsModelDialog } from "./components/CaptionsModelDialog";
import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Ambient } from "./components/Ambient";
import "./App.css";

const DEMO = DEMO_SOURCES[0];
/** The right panel's tiles to add to the timeline (Filters … Shapes). */
const FX_TABS = ["filters", "effects", "transitions", "shapes"] as const;
/** The right panel's tabs, in the owner's order (2026-11-12); those that don't fit go under More. */
/** A selected clip's own tabs beside Edit (Inspector `section`). */
const CLIP_TABS = ["text", "adjust", "enhance", "background", "mask", "animation", "speed", "voicefx"] as const;
/** The right panel's row: the selected clip's settings (Filters, Effects, Transitions and Shapes are in the left panel, MediaPanel). */
const PANEL_TABS: { id: "edit" | "sound" | "transcript" | "captions" | "assistant" | (typeof CLIP_TABS)[number]; label: string; icon: IconName }[] = [
  { id: "edit", label: "Edit", icon: "pencil" },
  { id: "text", label: "Text", icon: "text" },
  { id: "adjust", label: "Adjust", icon: "sliders" },
  { id: "enhance", label: "Enhance", icon: "wand" },
  { id: "background", label: "Background", icon: "image" },
  { id: "mask", label: "Mask", icon: "mask" },
  { id: "animation", label: "Animation", icon: "motion" },
  { id: "speed", label: "Speed", icon: "clock" },
  { id: "sound", label: "Sound", icon: "volume" },
  { id: "voicefx", label: "Voice", icon: "mic" },
  { id: "transcript", label: "Transcript", icon: "captions" },
  { id: "captions", label: "Captions", icon: "brush" },
  { id: "assistant", label: "Assistant", icon: "sparkle" },
];
/** The right panel's groups (owner 2026-12-03): the row on top picks one, and only its tabs show under it. */
const PANEL_GROUPS: { id: string; label: string; tabs: (typeof PANEL_TABS)[number]["id"][] }[] = [
  { id: "video", label: "Video", tabs: ["edit", "adjust", "enhance", "background", "mask", "animation", "speed"] },
  { id: "sound", label: "Sound", tabs: ["sound", "voicefx"] },
  { id: "text", label: "Text", tabs: ["text", "captions", "transcript"] },
  { id: "ai", label: "AI", tabs: ["assistant"] },
];
/** The Image editor's tool strip: the panel tools' ids are MediaPanel tabs; Cut out and Crop act on the picked photo. */
const IMAGE_TOOLS: ImageTool[] = [
  { id: "move", label: "Move", icon: "pointer", hint: "Move and resize layers", group: "select", key: "V" },
  { id: "hand", label: "Hand", icon: "hand", hint: "Move around the picture", group: "select", key: "H" },
  { id: "marquee", label: "Rectangle select", icon: "marquee", hint: "Drag to select a box", group: "select", key: "M", stack: "marquee" },
  { id: "ellipse", label: "Ellipse select", icon: "ellipse", hint: "Drag to select an oval", group: "select", key: "Shift+M", stack: "marquee" },
  { id: "lasso", label: "Lasso", icon: "lasso", hint: "Draw around what to select", group: "select", key: "L", stack: "lasso" },
  { id: "polygon", label: "Polygon lasso", icon: "polygon", hint: "Click corners; double-click to close", group: "select", key: "Shift+L", stack: "lasso" },
  { id: "wand", label: "Magic wand", icon: "wand", hint: "Click a colour to select it", group: "select", key: "W" },
  { id: "text", label: "Text", icon: "text", hint: "Add and edit text", group: "content", key: "T" },
  { id: "shapes", label: "Shapes", icon: "star", hint: "Add stars, arrows and other shapes", group: "content", key: "U" },
  { id: "stickers", label: "Stickers", icon: "smile", hint: "Add your own stickers, sorted your way", group: "content" },
  { id: "frames", label: "Frames", icon: "frame", hint: "Put a frame round the picture, or a photo in a shape", group: "content" },
  { id: "collage", label: "Collage", icon: "grid", hint: "Lay the photos out in a grid, or scatter them", group: "content" },
  { id: "media", label: "Photos", icon: "image", hint: "Add photos from this PC as layers", group: "content" },
  // Painting saves its pixels as files on this PC (as Remove background does), so not in the browser preview.
  { id: "brush", label: "Brush", icon: "brush", hint: "Paint on the picked layer", group: "paint", key: "B", disabled: !inDesktopApp },
  { id: "eraser", label: "Eraser", icon: "eraser", hint: "Rub out parts of the picked layer", group: "paint", key: "E", disabled: !inDesktopApp },
  { id: "heal", label: "Spot healing brush", icon: "heal", hint: "Paint over a spot or speck to remove it", group: "paint", key: "J", disabled: !inDesktopApp, stack: "heal" },
  { id: "healbrush", label: "Healing brush", icon: "heal", hint: "Alt-click a clean spot, then paint: it copies that texture in this spot's colours", group: "paint", key: "Shift+J", disabled: !inDesktopApp, stack: "heal" },
  { id: "remove", label: "Remove brush", icon: "remove", hint: "Paint over something big, or draw round it, and it's gone", group: "paint", disabled: !inDesktopApp, stack: "heal" },
  { id: "clone", label: "Clone stamp", icon: "stamp", hint: "Alt-click where to copy from, then paint a copy of it", group: "paint", key: "S", disabled: !inDesktopApp },
  { id: "blur", label: "Blur", icon: "drop", hint: "Paint to soften", group: "paint", key: "R", disabled: !inDesktopApp, stack: "retouch" },
  { id: "sharpen", label: "Sharpen", icon: "sharpen", hint: "Paint to bring out detail", group: "paint", key: "R", disabled: !inDesktopApp, stack: "retouch" },
  { id: "smudge", label: "Smudge", icon: "smudge", hint: "Drag colours along, like a finger in wet paint", group: "paint", key: "R", disabled: !inDesktopApp, stack: "retouch" },
  // The face finder reads the photo's file on this PC (as Remove background does).
  { id: "portrait", label: "Portrait", icon: "portrait", hint: "Smooth skin and more on the faces in a photo", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "skin", label: "Smooth skin brush", icon: "skin", hint: "Paint over skin to soften it, keeping its edges", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "whiten", label: "Whiten teeth brush", icon: "tooth", hint: "Paint over teeth to take the yellow out", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "brighten", label: "Brighten eyes brush", icon: "eye", hint: "Paint over eyes to make them clearer", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "liquify", label: "Liquify", icon: "liquify", hint: "Push pixels along, or grow or shrink what's under the brush", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "tint", label: "Colour brush", icon: "tint", hint: "Paint your front colour onto eyes, lips, cheeks or hair, keeping their light and shade", group: "paint", disabled: !inDesktopApp, stack: "portrait" },
  { id: "bucket", label: "Paint bucket", icon: "bucket", hint: "Fill an area with the colour", group: "paint", key: "G", disabled: !inDesktopApp, stack: "fill" },
  { id: "gradient", label: "Gradient", icon: "gradient", hint: "Fill with two colours blending into each other", group: "paint", key: "Shift+G", disabled: !inDesktopApp, stack: "fill" },
  { id: "eyedropper", label: "Eyedropper", icon: "eyedropper", hint: "Take a colour from the picture", group: "paint", key: "I", disabled: !inDesktopApp },
  { id: "cutout", label: "Cut out", icon: "scissors", hint: "Remove a photo's background", group: "edit" },
  { id: "crop", label: "Crop", icon: "crop", hint: "Trim the picked photo's edges", group: "edit", key: "C", stack: "crop" },
  { id: "size", label: "Picture size", icon: "fit", hint: "Size presets and the background", group: "edit", stack: "crop" },
];
/** The Image editor's Properties tabs: always all six, the ones the picked layer can't use greyed (Enhance heads Adjust). */
const IMAGE_PANEL_TABS = [
  { id: "edit", label: "Edit", icon: "pencil" },
  { id: "text", label: "Text", icon: "text" },
  { id: "adjust", label: "Adjust", icon: "sliders" },
  { id: "filters", label: "Filters", icon: "blend" },
  { id: "effects", label: "Effects", icon: "sparkle" },
  { id: "background", label: "Cut out", icon: "scissors" },
  { id: "assistant", label: "Assistant", icon: "sparkle" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];
/** No image open: the Image editor's view measures nothing. */
const NO_IMAGE = { width: 0, height: 0 };
/** A frame that goes over the picture and adds nothing round it. */
const NO_ROOM: FrameStyle["room"] = [0, 0, 0, 0];
/** Quiet time after the last edit before the project is saved. */
const AUTOSAVE_MS = 600;

/** Browser preview: the sample film already on the timeline, trimmed. */
function demoProject(): Project {
  const project = emptyProject();
  const item = mediaFromSource(DEMO);
  return {
    ...project,
    media: [item],
    clips: [
      {
        id: "demo-clip",
        trackId: mainTrack(project)!.id,
        mediaId: item.id,
        start: 0,
        in: 84,
        out: 225.5,
        speed: 1,
        volume: 1,
        mirror: false,
        reverse: false,
        fadeIn: 0,
        fadeOut: 0,
        crop: NO_CROP,
        size: 1,
        x: 0.5,
        y: 0.5,
      },
    ],
  };
}

const DEFAULT_SETTINGS: ExportSettings = {
  output: "video",
  videoContainer: "mp4",
  audioContainer: "mp3",
  cutMode: "fast",
  frameId: "1080p",
  quality: "fast",
};

/** A Settings page number (1–4), remembered per machine; storage may be unavailable. */
function rememberedCount(key: string, fallback: number): number {
  try {
    const v = Number(stored(key));
    return Number.isInteger(v) && v >= 1 && v <= 4 ? v : fallback;
  } catch {
    return fallback;
  }
}
/** The painting tools' sizes and options as last left; anything missing or of the wrong kind is the tool's default. */
function rememberedPaint(): PaintSettings {
  try {
    return likeStart(PAINT_START, JSON.parse(stored("craftora.paintSettings") ?? "{}"));
  } catch {
    return PAINT_START;
  }
}
/** `null` forgets it (back to how it comes). */
function rememberText(key: string, value: string | null) {
  try {
    store(key, value);
  } catch {
    /* not essential */
  }
}

/** Panel open/closed is remembered per machine; storage may be unavailable. */
function remembered(key: string, fallback: boolean): boolean {
  try {
    const v = stored(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
/** A size (px) the user dragged something to, if they did; storage may be unavailable. */
function rememberedSize(key: string): number | null {
  try {
    return Number(stored(key)) || null;
  } catch {
    return null;
  }
}
/** Pictures of the user's own that Craftora keeps (their files, under `key` in the settings; jobs.rs `clean_unused` reads them there). */
function useKeptPictures(key: string) {
  const [list, setList] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(stored(key) ?? "[]");
      return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string") : [];
    } catch {
      return [];
    }
  });
  useEffect(() => store(key, JSON.stringify(list)), [key, list]);
  return [list, setList] as const;
}

function remember(key: string, value: boolean) {
  try {
    store(key, value ? "1" : "0");
  } catch {
    /* not essential */
  }
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName));


/** What the project list shows of a project, saved beside it. */
const projectEntry = (id: string, project: Project): ProjectEntry => ({
  id,
  name: projectName(project),
  savedAt: Date.now(),
  duration: projectDuration(project),
  clips: project.clips.length,
  thumbnail: coverOf(project),
  image: project.image ? true : undefined,
});

const coverOf = (project: Project) =>
  project.cover ??
  project.media.map((m) => m.source.thumbnail).find((t) => t?.startsWith("data:") || (t?.startsWith("http") && !t.includes("asset.localhost")));

/** Why "Fetch this video" found nothing, from how the page was seen playing. */
function notFoundMessage(found: FoundPage): string {
  const playing = found.playing ?? [];
  const seen = playing.length ? ` (Craftora saw: ${playing.join("; ")})` : "";
  if (playing.some((p) => p.startsWith("webrtc")))
    return `This page plays its video over a direct live connection (WebRTC), which has no link Craftora can fetch.${seen}`;
  if (playing.length)
    return `A video is playing, but Craftora couldn't see where it comes from.${seen}`;
  return "No video was playing when you clicked Fetch this video. Press play in the window, wait until the video moves, then click Fetch this video again.";
}

/** "youtube.com" for a link, or null when it doesn't parse. */
function siteOf(link: string): string | null {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Returns trimmed `raw` when it is an http(s) link to a `.gif` or a Giphy page/media URL. */
function gifUrlFromText(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;
  if (path.toLowerCase().endsWith(".gif")) return text;
  if ((host === "giphy.com" || host === "www.giphy.com") && /^\/gifs\/[^/]+/.test(path)) return text;
  if (/^media\d*\.giphy\.com$/.test(host) && /^\/media\/[^/]+/.test(path)) return text;
  if (host === "i.giphy.com" && /^\/[^/]+\.(gif|webp)$/i.test(path)) return text;
  return null;
}

/**
 * Fetches a link; when yt-dlp doesn't know the page or sees no video there, tries what the page was
 * seen playing instead (looked at now, if it wasn't yet), titled like the page (a stream's own title is just its file name).
 */
async function fetchFirst(link: string, found?: FoundPage): Promise<MediaSource> {
  const onPage = async () => (await findOnPage(link).catch(() => null)) ?? undefined;
  const first = !found && pageFirst(link);
  if (first) found = await onPage();
  try {
    // yt-dlp's own words for a website it doesn't know: that much is known here.
    if (first) throw new Error("Unsupported URL");
    // With what the page played in hand, the engine reading the page again only adds seconds.
    return await fetchMedia(link, undefined, !found?.media.length);
  } catch (err) {
    const { help, look } = linkProblem(err);
    if (look && !first) found ??= await onPage();
    if (!found?.media.length || !(look || help === "page")) throw err;
    let firstProblem: unknown;
    for (const media of found.media) {
      try {
        const source = await fetchMedia(media);
        const thumbnail = source.thumbnail || (found.image ? await keptThumbnail([found.image], found.page) : undefined);
        return { ...source, title: found.title || source.title, thumbnail, ...postTitle(found.title) };
      } catch (problem) {
        // An ad or a player that isn't the video: try the next guess.
        firstProblem ??= problem;
      }
    }
    // Something was found but wouldn't open: say why, rather than "nothing found".
    throw new Error(`A video was found on this page, but it couldn't be opened: ${errorText(firstProblem)}`);
  }
}

/** How long Freeze frame holds the picture, in seconds. */
const FREEZE_LENGTH = 3;

/** Finished exports as kept in the history: without what only a running job needs. */
const forHistory = (j: Job): Job => ({ ...j, spec: undefined, render: undefined, after: undefined, picture: undefined });
/** What a whole download of a link fetches: picture and sound for a video, else the sound. */
const wholeFormat = (m: MediaItem) => (m.hasVideo ? m.videoFormat : m.audioFormat);

export default function App() {
  const [view, setView] = useState<View>(inDesktopApp ? "home" : "editor");
  const inEditor = view === "editor" || view === "image";
  /** A cut-out photo shown as it was, while Background → "Hold to see the original" is held. */
  const [peek, setPeek] = useState<string | null>(null);
  /** Image editor → New image: preset sizes, a photo, or a recent image. */
  const [newImageOpen, setNewImageOpen] = useState(false);
  /** Image editor: the tool picked in its tool strip (a panel's tool opens that panel beside it). */
  const [imageTool, setImageTool] = useState("move");
  const lastRetouch = useRef<(typeof RETOUCH_TOOLS)[number]>("blur");
  useEffect(() => {
    if ((RETOUCH_TOOLS as readonly string[]).includes(imageTool)) lastRetouch.current = imageTool as (typeof RETOUCH_TOOLS)[number];
  }, [imageTool]);
  // The painting tools' settings and the foreground/background colours (for this session).
  const [paintSettings, setPaintSettings] = useState(rememberedPaint);
  useEffect(() => store("craftora.paintSettings", JSON.stringify(paintSettings)), [paintSettings]);
  const [paintColours, setPaintColours] = useState(COLOURS_START);
  // The user's own stickers and frames (their Import groups): PNG files Craftora keeps, oldest first.
  const [myStickers, setMyStickers] = useKeptPictures("craftora.myStickers");
  const [myFrames, setMyFrames] = useKeptPictures("craftora.myFrames");
  const [stickerNote, setStickerNote] = useState<string | null>(null);
  const [selectSettings, setSelectSettings] = useState(SELECT_START);
  const selectSettingsRef = useRef(selectSettings);
  selectSettingsRef.current = selectSettings;
  const [selectNote, setSelectNote] = useState("");
  const [merging, setMerging] = useState(false);
  /** The do-anything box asked to remove this layer's background: its Cut out tab starts it. */
  const [cutRequest, setCutRequest] = useState<string | null>(null);
  // Image editor → Select → Colour range…: Remove a colour in its own panel, apart from Remove background (owner: like Photoshop).
  const [colourRange, setColourRange] = useState(false);
  const [leftOpen, setLeftOpen] = useState(() => remembered("craftora.left", true));
  // Always open at start: it has no button any more (owner, 2026-11-12), only Ctrl+Alt+B hides it.
  const [rightOpen, setRightOpen] = useState(true);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetchStep, setFetchStep] = useState<string | null>(null);
  const fetchLinks = useRef<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // A message belongs to the page it came from: leaving the page clears it (an editor error stayed on Home forever).
  useEffect(() => setError(null), [view]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Image editor: every layer picked with Ctrl or Shift in Layers, or a group's (the picked one among them); empty for one.
  const [layerPicks, setLayerPicks] = useState<string[]>([]);
  useEffect(() => {
    if (layerPicks.length && !(selectedId && layerPicks.includes(selectedId))) setLayerPicks([]);
  }, [selectedId, layerPicks]);
  const pickLayers = (ids: string[], main = ids[0]) => {
    setSelectedId(main ?? null);
    setLayerPicks(ids.length > 1 ? ids : []);
  };
  /** Image editor: the layer id whose mask is being edited (null = editing the layer's pixels). */
  const [maskEdit, setMaskEdit] = useState<string | null>(null);
  /** Image editor: the layer id whose mask is shown alone on the stage. */
  const [maskView, setMaskView] = useState<string | null>(null);
  /** Image editor: throttled live mask data URL during a mask stroke, before `setMask` commits. */
  const [liveMask, setLiveMask] = useState<{ clipId: string; url: string } | null>(null);
  /** A block just added from the right panel, for the timeline to zoom in to (`at` makes each one new). */
  const [revealed, setRevealed] = useState<{ clipId: string; at: number } | null>(null);
  /** The clip whose transition is selected on the timeline. */
  const [selectedTransition, setSelectedTransition] = useState<string | null>(null);
  /** The effect, filter or transition (its clip id) whose settings panel is open in its tab, instead of the tiles. */
  const [fxDetail, setFxDetail] = useState<string | null>(null);
  // Settings page: how many jobs run at once.
  const [maxRunning, setMaxRunning] = useState(() => rememberedCount("craftora.maxRunning", MAX_RUNNING));
  const [timelineHeight, setTimelineHeight] = useState(() => rememberedSize("craftora.timelineHeight"));
  const resizeTimeline = (height: number) => {
    setTimelineHeight(height);
    rememberText("craftora.timelineHeight", String(height));
  };
  // The left sidebar's and the right panel's widths, dragged by their inner edges.
  const [sideWidth, setSideWidth] = useState(() => Math.min(SIDE_WIDTH.max, Math.max(SIDE_WIDTH.min, rememberedSize("craftora.sideWidth") ?? SIDE_WIDTH.usual)));
  const [panelWidth, setPanelWidth] = useState(() => Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, rememberedSize("craftora.panelWidth") ?? PANEL_WIDTH.usual)));
  const resizeSide = (dragged: number) => {
    const width = roomFor(dragged, rightOpen && inEditor ? panelWidth : 0, SIDE_WIDTH);
    setSideWidth(width);
    rememberText("craftora.sideWidth", String(width));
  };
  const resizePanel = (dragged: number) => {
    const width = roomFor(dragged, leftOpen && inEditor ? sideWidth : 0, PANEL_WIDTH);
    setPanelWidth(width);
    rememberText("craftora.panelWidth", String(width));
  };
  // Settings > Appearance: every dragged panel size back to how it comes (the editors read theirs when they open).
  const resetPanels = () => {
    for (const key of ["craftora.timelineHeight", "craftora.sideWidth", "craftora.panelWidth", "craftora.trackHeadsCompact", "craftora.imageLayersHeight"]) rememberText(key, null);
    setTimelineHeight(null);
    setSideWidth(SIDE_WIDTH.usual);
    setPanelWidth(PANEL_WIDTH.usual);
  };
  // Settings → Theme; main.tsx already put the saved one on the page.
  const [theme, setTheme] = useState(savedTheme);
  const chooseTheme = (next: Theme) => {
    setTheme(next);
    applyTheme(next, true);
    saveTheme(next);
  };
  // Follow Windows: the look turns light or dark the moment Windows does.
  useEffect(() => {
    if (!theme.followWindows) return;
    const follow = () => {
      applyTheme(theme, true);
      // The Image editor's rulers and brush sample are drawn in the look's colours: a new copy redraws them.
      setTheme({ ...theme });
    };
    windowsLight.addEventListener("change", follow);
    return () => windowsLight.removeEventListener("change", follow);
  }, [theme]);
  useGlideScroll();
  const [settings, setSettings] = useState<ExportSettings>(() => ({ ...DEFAULT_SETTINGS, imageEnhance: preference("imageEnhance"), imageAi: preference("imageAi") }));
  const [freshId, setFreshId] = useState<string | null>(null);
  /** A fetched video's media card, outlined for a moment so it's clear where it landed. */
  const [landed, setLanded] = useState<string | null>(null);
  const landedTimer = useRef(0);
  const showLanded = (id: string) => {
    setLanded(id);
    window.clearTimeout(landedTimer.current);
    landedTimer.current = window.setTimeout(() => setLanded(null), 3000);
  };
  const [queuedCount, setQueuedCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [engines, setEngines] = useState<EngineStatus | "checking" | "browser">(inDesktopApp ? "checking" : "browser");
  const [projectId, setProjectId] = useState<string>(() => crypto.randomUUID());
  // A typed file name belongs to the project it was typed in.
  useEffect(() => setSettings((s) => (s.name === undefined ? s : { ...s, name: undefined })), [projectId]);
  const [projects, setProjects] = useState<ProjectEntry[]>([]);
  // Media library: what's said in the files of every saved project and the open one, read when the page opens.
  const [said, setSaid] = useState<SaidSource[]>([]);
  const projectsLoad = useRef<Promise<ProjectEntry[]>>(null);
  // `openProject` for the start-up effect above it (set once it's made).
  const openLatest = useRef<(id: string) => Promise<void>>(async () => {});
  const [history, setHistory] = useState<Job[] | null>(null);
  /** Links fetched before, newest first. */
  const [fetchHistory, setFetchHistory] = useState<FetchEntry[]>(loadFetchHistory);
  const changeFetchHistory = (next: FetchEntry[]) => {
    setFetchHistory(next);
    saveFetchHistory(next);
  };
  const [outputDir, setOutputDirState] = useState(DEFAULT_OUTPUT_DIR);
  const [backupDir, setBackupDirState] = useState(DEFAULT_OUTPUT_DIR);
  const [downloadsDir, setDownloadsDirState] = useState(`${DEFAULT_OUTPUT_DIR}\\Downloads`);
  /** Media whose preview copy is being made. */
  const [preparing, setPreparing] = useState<Set<string>>(() => new Set());
  const [cuttingSilences, setCuttingSilences] = useState(false);
  const [findingBeats, setFindingBeats] = useState(false);
  /** How far Auto reframe is, in percent, while it works. `reframeRun` is the run that counts (a new number stops the last). */
  const [reframing, setReframing] = useState<number>();
  const reframeRun = useRef(0);
  const [rightTab, setRightTab] = useState<"edit" | "transcript" | "captions" | "assistant" | "sound" | "voice" | FxTab | (typeof CLIP_TABS)[number]>("edit");
  /** "AI edit" from the timeline, waiting for the Assistant tab to send it. */
  const [aiAsk, setAiAsk] = useState<{ id: string; text: string } | null>(null);
  /** The export pop-up (Export, next to Queue). */
  const [exportOpen, setExportOpen] = useState(false);
  // The Export window's video size: one measuring after another, and each sample's bytes a second kept.
  const sizeRuns = useRef(Promise.resolve());
  const sizeCache = useRef(new Map<string, Measured | null>());
  // Export window > Save to: this export's own folder (null: the usual one) and the folders picked before.
  const [exportFolder, setExportFolder] = useState<string | null>(null);
  const [recentExportFolders, setRecentExportFolders] = useState(recentFolders);
  // The whole app full screen (F11), apart from the preview's own.
  const [fullScreen, setFullScreen] = useState(false);
  // Image editor: View > Rulers, remembered on this PC.
  // Image editor: the Layers panel or its neighbour tab, History.
  const [dockTab, setDockTab] = useState<"layers" | "history">("layers");
  const [rulers, setRulers] = useState(() => preference("imageRulers"));
  const toggleRulers = () => setPreference("imageRulers", !rulers);
  const [showGuides, setShowGuides] = useState(() => preference("imageGuides"));
  const toggleGuides = () => setPreference("imageGuides", !showGuides);
  const [guidesLocked, setGuidesLocked] = useState(() => preference("imageGuidesLocked"));
  const toggleGuidesLocked = () => setPreference("imageGuidesLocked", !guidesLocked);
  const [snap, setSnap] = useState(() => preference("imageSnap"));
  const toggleSnap = () => setPreference("imageSnap", !snap);
  const [grid, setGrid] = useState(() => preference("imageGrid"));
  const toggleGrid = () => setPreference("imageGrid", !grid);
  const [smartGuides, setSmartGuides] = useState(() => preference("imageSmartGuides"));
  const toggleSmartGuides = () => setPreference("imageSmartGuides", !smartGuides);
  const [autoSelect, setAutoSelect] = useState(() => preference("imageAutoSelect"));
  // Settings > Files > Make videos with: the Export panel says what Fast uses.
  const [exportOnGpu, setExportOnGpu] = useState(() => preference("exportOnGpu"));
  const toggleAutoSelect = () => setPreference("imageAutoSelect", !autoSelect);
  // Each toggle saves its choice, and the state follows here: the same when it's changed in Settings. (Saving inside a
  // state updater ran twice, so Ctrl+R turned the rulers off and straight back on.)
  useEffect(() => {
    const views: Partial<Record<Preference, (on: boolean) => void>> = {
      imageRulers: setRulers,
      imageGuides: setShowGuides,
      imageGuidesLocked: setGuidesLocked,
      imageSnap: setSnap,
      imageGrid: setGrid,
      imageSmartGuides: setSmartGuides,
      imageAutoSelect: setAutoSelect,
      exportOnGpu: setExportOnGpu,
    };
    const heard = (e: Event) => {
      const { name, on } = (e as CustomEvent<{ name: Preference; on: boolean }>).detail;
      views[name]?.(on);
    };
    window.addEventListener("craftora:preference", heard);
    return () => window.removeEventListener("craftora:preference", heard);
  }, []);
  const toggleFullScreen = (on = !fullScreen) => {
    setFullScreen(on);
    void setWindowFullscreen(on, "app");
  };
  /** The Image editor's Layer style window, for the picked layer. */
  const [styleOpen, setStyleOpen] = useState(false);
  /** Select → Modify → Feather / Expand / Contract…: its window is open. */
  const [modifying, setModifying] = useState<ModifyKind | null>(null);
  // Where the Sound or Voice-over panel's Back button goes: the tab it was opened from.
  const panelBack = useRef<typeof rightTab>("edit");
  // A voice-over take: where on the timeline it started, and the preview kept quiet while it records.
  const voiceAt = useRef(0);
  const [voiceSilent, setVoiceSilent] = useState(false);
  // The take's microphone levels so far (VoicePanel `onLevel`), for its live clip on the timeline; null when not recording.
  const [voiceLevels, setVoiceLevels] = useState<number[] | null>(null);
  /** How much of each link preview is cached on disk (by cache id), 0–100. */
  const [cached, setCached] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!inDesktopApp) return;
    const stop = onPreviewCache((id, percent) => setCached((all) => ({ ...all, [id]: percent })));
    return () => void stop.then((unlisten) => unlisten());
  }, []);
  const [fastEncoder, setFastEncoder] = useState<string | null>(null);
  const [signInMessage, setSignInMessage] = useState<string | null>(null);
  /** This copy was built with a VirusTotal key, so Home → Links can check links. */
  const [siteChecks, setSiteChecks] = useState({ available: false, ownKey: false });
  /** A link that failed in a way the sign-in window can fix: a login, or a page yt-dlp doesn't know. */
  const [pageAction, setPageAction] = useState<{ label: string; link: string } | null>(null);
  // While its button shows, the page loads in a hidden window, so the window opens already drawn
  // (heavy sites take seconds to draw). Closed again if the button goes away unclicked.
  useEffect(() => {
    if (!inDesktopApp || !pageAction || !error) return;
    void openSignIn(pageAction.link, true).catch(() => {});
    return () => void closeSignInPreload().catch(() => {});
  }, [pageAction, error]);
  const [ytDlpUpdate, setYtDlpUpdate] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });
  const urlRef = useRef<HTMLInputElement>(null);
  /** The first-launch guide is open (it shows until it's closed once). */
  const [welcoming, setWelcoming] = useState(() => !welcomeHidden());

  const api = useProject(() => (inDesktopApp ? emptyProject() : demoProject()));
  // The painting tools' strokes still being saved: undo, export, merge and closing wait for them.
  const [saves] = useState(strokeSaves);
  /** Undo (or redo) `times` steps; shown at once, so a stroke waiting for it starts from what it leaves. */
  const stepBack = (by: "undo" | "redo", times = 1) =>
    saves.step(() =>
      flushSync(() => {
        for (let i = 0; i < times; i++) api[by]();
      }),
    );
  /** A layer, and its photo's file, once the strokes being saved are in them. */
  const painted = async (clip: Clip) => {
    await saves.done();
    const p = projectRef.current;
    const now = p.clips.find((c) => c.id === clip.id) ?? clip;
    return { clip: now, path: p.media.find((m) => m.id === now.mediaId)?.source.url ?? "" };
  };
  // Image editor selection (marquee, lasso, wand…): what painting, Delete, Fill and new masks act on. Not saved; each
  // change is an undo step, as in photo editors.
  const selection = api.selection;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const lastSelection = useRef<Selection | null>(null);
  const changeSelection = (next: Selection | null) => {
    if (next && isEmpty(next)) next = null;
    if (selectionRef.current) lastSelection.current = selectionRef.current;
    selectionRef.current = next;
    api.select(next);
  };
  const { project } = api;
  // The Image editor's status bar: the selection's size (a scan of the whole selection, so only when it changes).
  const selectionSize = useMemo(
    () => (selection && project.image ? selectionBounds(selection, project.image.width, project.image.height) : null),
    [selection, project.image?.width, project.image?.height],
  );
  // The Image editor is the editor's layout for an image project (Layers instead of the timeline, nothing timed).
  const imageMode = inEditor && Boolean(project.image);
  /** Every picked layer or clip when there are several, else empty. On the timeline a group is picked as one. */
  const picks = useMemo(() => {
    if (imageMode) return layerPicks;
    const all = withGroups(project, layerPicks.length ? layerPicks : selectedId ? [selectedId] : []);
    return all.length > 1 ? all : [];
  }, [imageMode, layerPicks, selectedId, project]);
  /** The picked clips are exactly one group. */
  const oneGroup = picks.length > 0 && new Set(project.clips.filter((c) => picks.includes(c.id)).map((c) => c.group ?? c.id)).size === 1;
  useEffect(() => {
    if (maskEdit && (maskEdit !== selectedId || !project.clips.find((c) => c.id === maskEdit)?.mask)) setMaskEdit(null);
  }, [selectedId, maskEdit, project.clips]);
  useEffect(() => {
    if (maskView && !project.clips.find((c) => c.id === maskView)?.mask) setMaskView(null);
  }, [maskView, project.clips]);
  // An adjustment layer has no pixels of its own: its mask stays the target while it's picked, so painting always paints
  // the mask (as photo editors do), even after a click on its own thumbnail.
  useEffect(() => {
    const clip = project.clips.find((c) => c.id === selectedId);
    if (imageMode && clip && isAdjustment(clip) && clip.mask && maskEdit !== clip.id) setMaskEdit(clip.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, imageMode, maskEdit]);
  useEffect(() => {
    if (!imageMode) {
      setMaskEdit(null);
      setMaskView(null);
      setLiveMask(null);
    }
  }, [imageMode]);
  const paintTool = imageMode && PAINT_TOOLS.includes(imageTool) ? (imageTool as PaintTool) : null;
  const selectTool = imageMode && SELECT_TOOLS.includes(imageTool) ? (imageTool as SelectTool) : null;
  // Another picture, or this one resized: the old selection doesn't fit it.
  useEffect(() => {
    lastSelection.current = null;
    api.select(null, true);
  }, [projectId, project.image?.width, project.image?.height]);
  const imageView = useImageView(project.image ?? NO_IMAGE);
  const duration = projectDuration(project);
  const playback = usePlayback(duration);
  // Keyframes: a keyed property changed at the playhead gets a key there (useProject `keyed`).
  api.clock.current = () => playback.time;
  // The editor's players go away with its page, but the clock wouldn't: leaving the editor pauses.
  const { pause } = playback;
  useEffect(() => {
    if (!inEditor) pause();
  }, [view, pause]);
  // The assistant reads these at the moment it needs them, between network calls.
  const projectRef = useRef(project);
  projectRef.current = project;
  // While a slider changes how long a clip takes (`retime`), the project before it.
  const retimeHeld = useRef<{ key: string; from: Project; shown: Project } | null>(null);
  const currentProject = useCallback(() => projectRef.current, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const currentTime = useCallback(() => playback.time, []);
  const queue = useQueue(inDesktopApp ? [] : DEMO_JOBS, inDesktopApp, maxRunning);
  /** Media being downloaded for editing. */
  const downloadingIds = new Set(queue.jobs.filter((j) => j.prefetch && j.status !== "finished" && j.status !== "failed").map((j) => j.prefetch!.mediaId));
  const downloadsCount = queue.jobs.filter((j) => (j.prefetch || j.record) && !folded(j, queue.jobs) && j.status !== "finished" && j.status !== "failed").length;

  // Every file on this PC used in a project is remembered in the Media library, across projects.
  const [library, setLibrary] = useState<LibraryEntry[]>(loadMediaLibrary);
  const changeLibrary = useCallback((update: (entries: LibraryEntry[]) => LibraryEntry[]) => {
    setLibrary((entries) => {
      const next = update(entries);
      if (next !== entries) saveMediaLibrary(next);
      return next;
    });
  }, []);
  useEffect(() => changeLibrary((entries) => withImported(entries, project.media, LIBRARY_LIMIT)), [project.media, changeLibrary]);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const updates = useUpdates();

  useEffect(() => {
    if (inDesktopApp) {
      // These start yt-dlp and a few FFmpegs: one after the other, and not while the page is still opening.
      window.setTimeout(() => {
        void engineStatus()
          .then(setEngines)
          .then(exportEncoder)
          .then(setFastEncoder)
          .catch(() => setFastEncoder("the processor"));
      }, 3000);
      void siteCheckAvailable().then(setSiteChecks).catch(() => {});
    }
    projectsLoad.current = listProjects().catch(() => []);
    void projectsLoad.current.then((list) => {
      setProjects(list);
      // Settings > General "When Craftora opens": straight into the last project instead of Home.
      const last = list.find((p) => !p.broken);
      if (inDesktopApp && last && !preference("startOnHome")) void openLatest.current(last.id);
    });
    void loadHistory().then(setHistory);
    void getOutputDir().then(setOutputDirState).catch(() => {});
    void getDownloadsDir().then(setDownloadsDirState).catch(() => {});
    void getBackupDir().then(setBackupDirState).catch(() => {});
  }, []);

  // No "Saved info" list under Craftora's own fields: WebView2's autofill switch (lib.rs) doesn't
  // reach every field, so each one is marked as it gets focus (ones that set their own are left).
  useEffect(() => {
    const noAutofill = (e: FocusEvent) => {
      const field = e.target;
      if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.hasAttribute("autocomplete")) field.setAttribute("autocomplete", "off");
    };
    document.addEventListener("focusin", noAutofill);
    return () => document.removeEventListener("focusin", noAutofill);
  }, []);

  // Save the project a moment after each change. Empty projects aren't worth keeping.
  /** Saves the last change; why it couldn't, or null. Here until that change is really saved. */
  const pendingSave = useRef<(() => Promise<string | null>) | undefined>(undefined);
  useEffect(() => {
    if (project.media.length === 0 && project.clips.length === 0) return;
    const save = async () => {
      try {
        const base = projectEntry(projectId, project);
        const thumbnail = project.image && !project.cover ? (await composeThumbnail(project)) ?? base.thumbnail : base.thumbnail;
        // A newer change came meanwhile: its save has this one too, and mustn't be written over.
        if (pendingSave.current !== save) return null;
        const entry = { ...base, thumbnail };
        await saveProject({ ...entry, version: 1, project });
        setProjects((list) => [entry, ...list.filter((p) => p.id !== entry.id)]);
        if (pendingSave.current === save) pendingSave.current = undefined;
        return null;
      } catch (err) {
        const why = errorText(err);
        setError(`Couldn't save the project: ${why}`);
        return why;
      }
    };
    pendingSave.current = save;
    const timer = window.setTimeout(save, AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [project, projectId]);

  // Keep every finished export in the history, saved across restarts. Once each: the queue still has one that was deleted or
  // moved away since, and would put it back.
  const keptExports = useRef(new Set<string>());
  useEffect(() => {
    if (!history) return;
    const known = new Set([...history.map((j) => j.id), ...keptExports.current]);
    // Exports only: downloads for editing aren't exports.
    const finished = queue.jobs.filter((j) => j.status === "finished" && !j.prefetch && !j.record);
    const added = finished.filter((j) => !known.has(j.id)).map(forHistory);
    for (const j of finished) keptExports.current.add(j.id);
    if (added.length === 0) return;
    const next = [...added, ...history].slice(0, 500);
    setHistory(next);
    void saveHistory(next).catch(() => {});
  }, [queue.jobs, history]);

  // Exports deleted outside Craftora (in File Explorer) leave Exports and Home when Craftora starts
  // or comes back into view.
  const historyRef = useRef(history);
  historyRef.current = history;
  const historyLoaded = history !== null;
  useEffect(() => {
    if (!inDesktopApp || !historyLoaded) return;
    const forgetDeleted = () =>
      void deletedFiles((historyRef.current ?? []).flatMap((j) => (j.outputPath ? [j.outputPath] : [])))
        .then((gone) => {
          if (gone.length === 0) return;
          setHistory((list) => {
            if (!list) return list;
            const next = list.filter((j) => !j.outputPath || !gone.includes(j.outputPath));
            void saveHistory(next).catch(() => {});
            return next;
          });
        })
        .catch(() => {});
    forgetDeleted();
    window.addEventListener("focus", forgetDeleted);
    return () => window.removeEventListener("focus", forgetDeleted);
  }, [historyLoaded]);

  /** Hides a finished export from Exports and Home, or shows it again; the file isn't touched. */
  const setExportHidden = (id: string, hidden: boolean) => {
    if (!history) return;
    const next = history.map((j) => (j.id === id ? { ...j, hidden: hidden || undefined } : j));
    setHistory(next);
    void saveHistory(next).catch(() => {});
  };

  /** Moves an export's file to the Recycle Bin and takes it off the history. */
  const deleteExport = async (job: Job) => {
    try {
      if (job.outputPath) await deleteFile(job.outputPath);
    } catch (err) {
      setError(errorText(err));
      return;
    }
    setHistory((list) => {
      if (!list) return list;
      const next = list.filter((j) => j.id !== job.id);
      void saveHistory(next).catch(() => {});
      return next;
    });
  };

  const toggleLeft = useCallback(() => setLeftOpen((o) => (remember("craftora.left", !o), !o)), []);
  const toggleRight = useCallback(() => setRightOpen((o) => !o), []);

  // A timeline with nothing visual can only be saved as sound.
  const hasPicture = project.clips.some((c) => !c.mediaId || showsPicture(project, c));
  const effective: ExportSettings = useMemo(() => (hasPicture ? settings : { ...settings, output: "audio" }), [hasPicture, settings]);
  // Captions on (CC in the preview): shown there and burned into the export alike.
  const [showCaptions, setShowCaptions] = useState(() => {
    try {
      return stored("craftora.captions") !== "off";
    } catch {
      return true;
    }
  });
  const toggleCaptions = () => {
    try {
      store("craftora.captions", showCaptions ? "off" : "on");
    } catch {
      /* not remembered */
    }
    setShowCaptions(!showCaptions);
  };
  // What gets exported: the timeline plus the captions shown on the preview.
  const toExport = useMemo(() => (showCaptions ? withShownCaptions(project) : project), [project, showCaptions]);
  // Only while the Export window shows it: planned on every move of a drag, it made dragging lag.
  const plan = useMemo(() => (exportOpen ? planExport(toExport, effective) : null), [exportOpen, toExport, effective]);
  const selected = project.clips.find((c) => c.id === selectedId) ?? null;
  // The app isn't drawn again as the playhead moves (`useTime`), only when one of these changes: what's showing there (Split
  // screen), whether it's on or inside the picked clip, and what keyframes make of that one. A click reads the time itself.
  const onPicked = (t: number) => Boolean(selected) && !imageMode && t - selected!.start >= -SAME_MOMENT && t <= clipEnd(selected!) + SAME_MOMENT;
  const inPicked = (t: number) => Boolean(selected) && t > selected!.start && t < clipEnd(selected!);
  useTime(playback, (t) => (imageMode ? 0 : selected?.keys ? t : `${showingAt(project, t).map((c) => c.id)} ${onPicked(t)} ${inPicked(t)}`));
  // Keyframes (video editor): the picked clip at the playhead, for the right panel's ◇ and the timeline's ◇ button.
  const keyU = selected ? playback.time - selected.start : 0;
  const keyOnClip = onPicked(playback.time);
  const keyClip = selected?.keys && !imageMode ? keyedClip(selected, keyU) : selected;
  const keyGroupsOf = (clip: Clip): KeyGroup[] => {
    const m = project.media.find((x) => x.id === clip.mediaId);
    const sound = Boolean(m?.hasAudio && !m.source.image);
    const picture = !clip.mediaId || Boolean(m?.hasVideo);
    return [...(picture ? (["position", "size", "angle", "opacity"] as const) : []), ...(sound ? (["volume"] as const) : []), ...(picture && clip.maskShape ? (["mask"] as const) : [])];
  };
  const setClipKeys = (clip: Clip, keys: Keys | undefined) => api.edit({ type: "updateClip", clipId: clip.id, patch: { keys } });
  const keyHere = Boolean(selected && keyOnClip && keyMoments(selected).some((t) => Math.abs(t - keyU) < SAME_MOMENT));
  const keying: Keying | null =
    !selected || imageMode || isBlock(selected) || isAdjustment(selected)
      ? null
      : {
          state: (group) => {
            const props = KEY_GROUPS[group];
            const on = keyOnClip && props.some((p) => keyAt(selected, p, keyU));
            return { on, has: isKeyed(selected, props), toggle: keyOnClip ? () => setClipKeys(selected, on ? removeKeys(selected, props, keyU) : addKeys(selected, props, playback.time - selected.start)) : undefined };
          },
          any: Boolean(selected.keys),
          here: keyHere
            ? {
                ease: Object.values(selected.keys ?? {}).flatMap((list) => list ?? []).find((k) => Math.abs(k.t - keyU) < SAME_MOMENT)?.ease ?? "smooth",
                setEase: (ease) => setClipKeys(selected, easeKeys(selected, keyU, ease)),
                remove: () => setClipKeys(selected, removeKeys(selected, KEY_PROPS, keyU)),
              }
            : null,
          prev: (() => {
            const t = keyMoments(selected).filter((m) => m < keyU - SAME_MOMENT).pop();
            return t === undefined ? undefined : () => playback.seek(selected.start + t);
          })(),
          next: (() => {
            const t = keyMoments(selected).find((m) => m > keyU + SAME_MOMENT);
            return t === undefined ? undefined : () => playback.seek(selected.start + t);
          })(),
        };
  const KEY_PROPS: KeyProp[] = Object.values(KEY_GROUPS).flat();
  /** The timeline's ◇: a keyframe at the playhead for everything the picked clip can animate, or that one taken off. */
  const toggleKeyframe = () => {
    if (!selected || !keyOnClip || !keying) return;
    const props = keyGroupsOf(selected).flatMap((g) => KEY_GROUPS[g]);
    setClipKeys(selected, keyHere ? removeKeys(selected, KEY_PROPS, keyU) : addKeys(selected, props, playback.time - selected.start));
  };
  const editingMask = Boolean(imageMode && selected && maskEdit === selected.id && selected.mask);
  const savedColours = useRef<PaintColours | null>(null);
  const paintColoursRef = useRef(paintColours);
  paintColoursRef.current = paintColours;
  useEffect(() => {
    if (editingMask) {
      if (!savedColours.current) {
        savedColours.current = paintColoursRef.current;
        setPaintColours((c) => greysOf(c));
      }
    } else if (savedColours.current) {
      setPaintColours(savedColours.current);
      savedColours.current = null;
    }
  }, [editingMask]);
  const changeColours = (next: PaintColours | ((cur: PaintColours) => PaintColours)) =>
    setPaintColours((cur) => {
      const resolved = typeof next === "function" ? next(cur) : next;
      return editingMask ? greysOf(resolved) : resolved;
    });
  // The Sound panel belongs to a clip: with none selected, it goes back to where it was opened from, and comes back when
  // a clip with sound is selected again, until it's closed or another tab is picked (`soundOpen`).
  const [soundOpen, setSoundOpen] = useState(false);
  const selectedHasSound = Boolean(selected?.mediaId && project.media.find((m) => m.id === selected.mediaId)?.hasAudio);
  useEffect(() => {
    if (rightTab === "sound" && !selected?.mediaId) setRightTab(panelBack.current);
    else if (soundOpen && selectedHasSound && rightTab === panelBack.current) setRightTab("sound");
  }, [rightTab, selected, soundOpen, selectedHasSound]);
  // Library fonts the project's texts use: loaded for the preview once (Segoe UI shows until then, or if offline).
  // The captions' font too: captions from a video's sound or website aren't clips.
  const usedFonts = [...new Set([...project.clips.map((c) => c.font ?? ""), project.captionLayout?.font ?? ""])].join(",");
  useEffect(() => {
    for (const id of usedFonts.split(",")) loadFont(id).catch(() => {});
  }, [usedFonts]);
  // Captions picked (on the preview or their track): the Captions tab has everything about them.
  const captionsPicked = selectedId === SHOWN_CAPTIONS || project.tracks.find((t) => t.id === selected?.trackId)?.name === "Captions";
  useEffect(() => {
    if (captionsPicked) setRightTab("captions");
  }, [captionsPicked]);
  const pickTab = (tab: typeof rightTab) => {
    setSoundOpen(false);
    setRightTab(tab);
  };
  // The right panel's group: the shown tab's, else the last one (for a panel of no group, like the voice-over recorder);
  // each group comes back on the tab it was left on.
  const panelGroup = useRef(PANEL_GROUPS[0]);
  const groupTabs = useRef<Record<string, typeof rightTab>>({});
  const tabGroup = PANEL_GROUPS.find((g) => (g.tabs as string[]).includes(rightTab));
  if (tabGroup) {
    panelGroup.current = tabGroup;
    groupTabs.current[tabGroup.id] = rightTab;
  }
  // The Sound tab belongs to a clip with sound: with none picked, the Sound group opens on Voice (also when it was left on
  // Sound, which would send it straight back).
  // The picked group lights up at once and its tabs follow as React has time, so the switch slides without waiting.
  const [groupShown, setGroupShown] = useState<string | null>(null);
  useEffect(() => setGroupShown(null), [rightTab]);
  const pickGroup = (g: (typeof PANEL_GROUPS)[number]) => {
    const tab = groupTabs.current[g.id] ?? g.tabs[0];
    setGroupShown(g.id);
    startTransition(() => pickTab(tab === "sound" && !selectedHasSound ? "voicefx" : tab));
  };
  // A filter, effect or transition picked on the timeline shows its settings here; let go of it, and the panel goes back to Edit.
  const fxOpen = fxDetail !== null && fxDetail === selectedId;
  useEffect(() => {
    if ((FX_TABS as readonly string[]).includes(rightTab) && !fxOpen && !imageMode) setRightTab("edit");
  }, [rightTab, fxOpen, imageMode]);
  // A selected transition belongs to the selected clip, while it still has one.
  const transitionClip = selected && selectedTransition === selected.id && selected.transition ? selected : null;

  /** Makes the preview copy for a file the player can't open, then swaps it in; a small one for a heavy video. */
  const prepare = useCallback(
    (mediaId: string, source: MediaSource) => {
      void makeLightCopy(source);
      if (!source.previewProxy) return;
      setPreparing((s) => new Set(s).add(mediaId));
      makePreview(source)
        .then(({ previewUrl, previewAudioUrl, previewProxy }) => {
          // Onto the media as it is now: its picture and sound wave may have arrived while the copy was made.
          const current = projectRef.current.media.find((m) => m.id === mediaId);
          if (current?.source.url === source.url) api.refreshMedia(mediaId, { source: { ...current.source, previewUrl, previewAudioUrl, previewProxy } });
        })
        .catch((err) => setError(errorText(err)))
        .finally(() =>
          setPreparing((s) => {
            const next = new Set(s);
            next.delete(mediaId);
            return next;
          }),
        );
    },
    [api.refreshMedia],
  );

  /** Puts fetched or opened media in the library; with `place`, also on the timeline. */
  const importSource = useCallback(
    (source: MediaSource, place: boolean, format?: string) => {
      // A picture project holds pictures only (a GIF as its first frame): a video or a sound there was a black layer.
      if (projectRef.current.image && !source.image) {
        const kind = source.streams.some((s) => s.kind === "video") ? "a video" : "a sound";
        throw new Error(`“${source.title}” is ${kind}: the Image editor only takes pictures. Open or start a video project to use it.`);
      }
      // A link's download added again (Media library, Downloads) keeps where it came from; its captions are read again below.
      const link = source.local && !source.link ? libraryRef.current.find((e) => e.path === source.url)?.link : undefined;
      const item = mediaFromSource(link ? { ...source, link } : source);
      // The quality picked when fetching.
      if (format && item.hasVideo) item.videoFormat = format;
      else if (format) item.audioFormat = format;
      api.edit({ type: "importMedia", item });
      if (place) {
        const clipId = crypto.randomUUID();
        api.edit({ type: "addClip", clipId, mediaId: item.id, over: selectedId ?? undefined });
        // The Image editor: a placed picture comes picked, ready to move (like a photo editor's Place).
        if (projectRef.current.image) setSelectedId(clipId);
      }
      prepare(item.id, source);
      setView("editor");
      return item;
    },
    [api.edit, prepare],
  );

  // Files on this PC get a picture of their first frame and their real FFmpeg audio wave.
  const thumbTried = useRef(new Set<string>());
  const peaksTried = useRef(new Set<string>());
  // A fetched link's wave, from a light stream of its sound, before it's downloaded.
  useEffect(() => {
    if (!inDesktopApp) return;
    for (const m of project.media) {
      const s = m.source;
      if (s.local || !s.peaksUrl || !m.hasAudio || s.peaksRate === 10 || peaksTried.current.has(m.id)) continue;
      peaksTried.current.add(m.id);
      // A moment later, so the preview's first pieces load first.
      window.setTimeout(() => {
        void linkPeaks(s.peaksUrl!)
          .then((peaks) => {
            const current = projectRef.current.media.find((x) => x.id === m.id);
            if (peaks.length && current && !current.source.local) api.refreshMedia(m.id, { source: { ...current.source, peaks, peaksRate: 10 } });
          })
          .catch(() => {});
      }, 3000);
    }
  }, [project.media, api.refreshMedia]);
  useEffect(() => {
    if (!inDesktopApp) return;
    for (const m of project.media) {
      const s = m.source;
      // A recording in progress isn't probed: it keeps growing, and its playlist plays as it is.
      if (!s.local || s.image || s.live || s.previewUrl.startsWith(RECORDINGS) || peaksTried.current.has(m.id)) continue;
      peaksTried.current.add(m.id);
      // Wait until the video is already open in the editor before running background ffprobe/ffmpeg tasks.
      window.setTimeout(() => {
        void probeLocal(s.url)
          .then((fresh) => {
            const current = projectRef.current.media.find((x) => x.id === m.id);
            if (!current) return;
            const next = {
              ...withOrigin(fresh, current.source),
              duration: current.source.duration,
              thumbnail: current.source.thumbnail || fresh.thumbnail,
              peaks: current.source.peaks,
            };
            api.refreshMedia(m.id, { source: next, hasAudio: fresh.previewHasAudio !== false });
            prepare(m.id, next);
          })
          .catch(() => {});
        // Waves saved before peaksRate came from an older, wrong reading (see audio_peaks).
        if (m.hasAudio && s.peaksRate !== 10) {
          void audioPeaks(s.url)
            .then((peaks) => {
              const current = projectRef.current.media.find((x) => x.id === m.id);
              if (peaks.length && current) api.refreshMedia(m.id, { source: { ...current.source, peaks, peaksRate: 10 } });
            })
            .catch(() => {});
        }
      }, 1500);
    }
  }, [project.media, api, prepare]);
  useEffect(() => {
    for (const m of project.media) {
      const s = m.source;
      // A streamed link shows a frame of its video: its site's picture can be the site's logo, the same for every
      // video. Its kept site picture (made before this) gives way to a frame once.
      const frameFirst = Boolean(s.previewHls) && !s.local && !s.live && inDesktopApp;
      if ((s.thumbnail?.startsWith("data:") && !(frameFirst && !s.thumbnailFrame)) || thumbTried.current.has(m.id)) continue;
      // A link with the site's picture: a small copy of it is kept (fetched once, with the page as Referer).
      const sitePicture = inDesktopApp && !s.local && s.thumbnail?.startsWith("http") ? s.thumbnail : undefined;
      // Otherwise (or if that fails) a frame of the video.
      const canDraw = (m.hasVideo || s.image) && (s.local || !(s.live || !s.previewUrl)) && (inDesktopApp || !(s.previewProxy || !s.previewUrl));
      if (!sitePicture && !canDraw) continue;
      thumbTried.current.add(m.id);
      const frame = () => (canDraw && s.previewUrl ? captureThumbnail(s.previewUrl, s.image, s.previewHls) : Promise.resolve(undefined));
      const kept = () =>
        sitePicture ? keptThumbnail([sitePicture, ...(s.thumbnails ?? [])], s.url).then((t) => (t.startsWith("data:") ? t : undefined)) : Promise.resolve(undefined);
      const task = (async () => {
        const framed = frameFirst && canDraw ? await frame() : undefined;
        if (framed) return { thumbnail: framed, framed: true };
        const thumb =
          (await kept()) ??
          (frameFirst ? undefined : await frame()) ??
          (inDesktopApp && s.local ? await localThumbnail(s.url, Boolean(s.image)).catch(() => undefined) : undefined);
        return thumb ? { thumbnail: thumb, framed: false } : undefined;
      })();
      void task.then((got) => {
        if (!got) return;
        const { thumbnail, framed } = got;
        const current = projectRef.current.media.find((x) => x.id === m.id);
        // Only the list picture: an image keeps its full-size previewUrl (Preview falls back to this if it can't load).
        if (current) api.refreshMedia(m.id, { source: { ...current.source, thumbnail, thumbnails: undefined, ...(framed && { thumbnailFrame: true }) } });
        // History saved the link before this picture existed (or with the site's logo).
        if (!s.local)
          setFetchHistory((list) => {
            const next = list.map((e) => (e.url === s.url && (framed || !e.thumbnail?.startsWith("data:")) ? { ...e, thumbnail } : e));
            saveFetchHistory(next);
            return next;
          });
      });
    }
  }, [project.media, api.refreshMedia]);

  // A fetched video's captions, read once and kept with the media, so they stay after it's downloaded.
  const captionsTried = useRef(new Set<string>());
  useEffect(() => {
    if (!inDesktopApp) return;
    for (const m of project.media) {
      const track = m.source.captions;
      if (!track || m.captions || captionsTried.current.has(m.id)) continue;
      captionsTried.current.add(m.id);
      loadCaptions(track.url, m.source.link ?? m.source.url)
        .then((lines) => {
          if (lines.length) api.refreshMedia(m.id, { captions: { label: track.label, lines } });
        })
        .catch(() => {});
    }
  }, [project.media, api.refreshMedia]);

  // A link's download added again (Media library, Downloads) knows only its link: the website's captions are read from
  // it once more. Offline, it just stays without them (Captions from the website reads the link again when picked).
  const originsRead = useRef(new Set<string>());
  useEffect(() => {
    if (!inDesktopApp) return;
    for (const m of project.media) {
      const { link } = m.source;
      if (!m.source.local || !link || m.source.captionTracks || originsRead.current.has(m.id)) continue;
      originsRead.current.add(m.id);
      fetchMedia(link)
        .then((fresh) => {
          const now = projectRef.current.media.find((x) => x.id === m.id)?.source;
          if (now) api.refreshMedia(m.id, { source: { ...now, captions: fresh.captions, captionTracks: fresh.captionTracks ?? [], uploader: now.uploader || fresh.uploader } });
        })
        .catch(() => {});
    }
  }, [project.media, api.refreshMedia]);

  /** Media id → how making its captions is going, for the Media list. */
  const [captioning, setCaptioning] = useState<Record<string, string>>({});

  // Closing stops exports and captions (engine.rs `tie`), so ask first. Downloads go on from the tray (background.rs).
  const running =
    queue.jobs.filter((j) => !resumable(j) && (j.status === "waiting" || j.status === "downloading" || j.status === "encoding" || j.status === "paused")).length +
    Object.values(captioning).filter((text) => text !== "couldn't make captions").length;
  const runningRef = useRef(running);
  runningRef.current = running;
  const recordingLive = queue.jobs.filter((j) => j.record?.live && isRunning(j)).map((j) => j.id);
  const recordingLiveRef = useRef(recordingLive);
  recordingLiveRef.current = recordingLive;
  /** What closing, quitting or updating stops, for the question before it. */
  const unfinished = (doing: string) => {
    const live = recordingLiveRef.current.length;
    const count = runningRef.current - live;
    return [
      count > 0 && `${count === 1 ? "1 export or caption is" : `${count} exports or captions are`} not finished. ${doing} stops ${count === 1 ? "it" : "them"} and what ${count === 1 ? "it has" : "they have"} done so far is lost.`,
      live > 0 && `${doing} ends ${live === 1 ? "the live recording" : `${live} live recordings`}. What's recorded so far is kept: it's in Downloads soon after Craftora opens again.`,
    ].filter(Boolean).join(" ");
  };
  // Downloads downloading or waiting their turn: closing the window hands them to the tray, which goes on with them.
  const handed = queue.jobs.flatMap((j): HandedDownload[] => {
    if (!resumable(j) || j.record || !(isRunning(j) || j.status === "waiting")) return [];
    const status = isRunning(j) ? "running" : "waiting";
    if (j.prefetch) return [{ id: j.id, title: j.rename ?? j.title, status, media: { id: j.id, ...j.prefetch } }];
    return j.spec ? [{ id: j.id, title: j.rename ?? j.title, status, job: j.spec }] : [];
  });
  const handedRef = useRef(handed);
  handedRef.current = handed;
  const { ask: askClose, dialog: closeDialog } = useConfirm();
  /** The Remove brush's AI eraser: on this PC or not, or how much of it is downloaded (%). */
  const [eraser, setEraser] = useState<boolean | number>(false);
  useEffect(() => {
    if (imageTool === "remove" && inDesktopApp) void eraserReady().then((there) => setEraser((now) => (typeof now === "number" ? now : there)), () => {});
    // `view`: Settings can delete it.
  }, [imageTool, view]);
  /** Asks to download it, then does. */
  const askForEraser = async () => {
    if (typeof eraser === "number") return;
    const ok = await askClose({
      title: "Get the AI eraser?",
      message: `The Remove brush uses it to make up what's behind the thing you remove. It's a ${ERASER_MB + SHARPEN_MB} MB download at most, just once, and it works on this PC: your photos stay here.`,
      confirmLabel: "Download",
      note: "You can delete it again in Settings, Privacy.",
    });
    if (!ok) return;
    setEraser(0);
    try {
      await getEraser();
      setEraser(true);
    } catch (err) {
      setEraser(false);
      if (errorText(err) !== "Cancelled") setError(`Couldn't get the AI eraser: ${errorText(err)}`);
    }
  };
  /** The window in front, for a question. Never a reason not to ask it. */
  const bringForward = async () => {
    const win = getCurrentWindow();
    await win.unminimize().catch(() => {});
    await win.show().catch(() => {});
    await win.setFocus().catch(() => {});
  };
  /** Saves what isn't saved yet; why it couldn't, or null. */
  const saveNow = async () => {
    let why: string | null = null;
    await saves.done();
    while (pendingSave.current && !why) why = await pendingSave.current();
    return why;
  };
  /** Before the open project is left: saves it. If it can't be, asks; false when the person stays with it. */
  const saveOrAsk = useCallback(async () => {
    const why = await saveNow();
    if (!why) return true;
    if (inDesktopApp) await bringForward();
    const ok = await askClose({
      title: "Your last changes aren't saved",
      message: `${why} If you go on now, the last changes to “${projectName(projectRef.current)}” are lost.`,
      note: "Cancel takes you back, with everything still there.",
      confirmLabel: "Go on without saving",
      danger: true,
    });
    if (ok) pendingSave.current = undefined;
    return ok;
  }, [askClose]);
  /** Installs a new version: only asks when something is still running or can't be saved. */
  const installUpdate = () =>
    updates.install(async () => {
      if (runningRef.current > 0) {
        const ok = await askClose({
          title: "Update Craftora now?",
          message: unfinished("Updating"),
          note: "Downloads stop where they are and go on when Craftora opens again.",
          confirmLabel: "Stop and update",
          danger: true,
        });
        if (!ok) return false;
      }
      if (!(await saveOrAsk())) return false;
      await Promise.all([flushStored(), listsWritten()]);
      return true;
    });
  /** Closes the window: downloads going on carry on from the tray, else Craftora quits (lib.rs). False when the user stayed. */
  const closeWindow = useCallback(async () => {
    const count = runningRef.current;
    const downloads = handedRef.current;
    if (count > 0) {
      const ok = await askClose({
        title: "Close Craftora?",
        message: unfinished("Closing"),
        note: downloads.length ? "Downloads go on in the background: Craftora's icon by the clock shows them." : "Downloads are kept and go on where they stopped next time.",
        confirmLabel: "Stop and close",
        danger: true,
      });
      if (!ok) return false;
    }
    // The last change, if autosave hasn't saved it yet, and a setting just changed.
    if (!(await saveOrAsk())) return false;
    await Promise.all([flushStored(), listsWritten()]);
    if (downloads.length) {
      // Craftora stays by the clock: a recording would go on there, unseen.
      for (const id of recordingLiveRef.current) void stopRecording(id);
      await handOver(downloads).catch(() => {});
    }
    await getCurrentWindow().destroy();
    return true;
  }, [askClose, saveOrAsk]);
  useEffect(() => {
    if (!inDesktopApp) return;
    const stop = getCurrentWindow().onCloseRequested(async (event) => {
      if (runningRef.current === 0 && handedRef.current.length === 0 && !pendingSave.current && !saves.busy() && !storedWaiting() && !listsWriting()) return;
      event.preventDefault();
      await closeWindow();
    });
    return () => void stop.then((unlisten) => unlisten());
  }, [closeWindow]);
  // The tray's menu (background.rs): Pause all, Resume all and each download's own items work on this queue while the
  // window is open; Quit
  // Craftora asks first, like closing, when an export or captions would stop, then quits (downloads go on next time).
  useEffect(() => {
    if (!inDesktopApp) return;
    const stops = [
      listen<"pauseAll" | "resumeAll">("tray-queue", (e) => (e.payload === "pauseAll" ? queue.pauseAll() : queue.resumeAll())),
      // One download's Pause, Resume or Cancel download, from its line in the tray's menu.
      listen<{ action: "pause" | "resume" | "cancel"; id: string }>("tray-job", ({ payload: { action, id } }) => {
        if (action === "pause") queue.pause(id);
        else if (action === "resume") queue.resume(id);
        else queue.cancel(id);
      }),
      listen("tray-quit", async () => {
        if (runningRef.current > 0) {
          await bringForward();
          const ok = await askClose({
            title: "Quit Craftora?",
            message: unfinished("Quitting"),
            note: "Downloads stop where they are and go on next time Craftora opens.",
            confirmLabel: "Stop and quit",
            danger: true,
          });
          if (!ok) return;
        }
        if (!(await saveOrAsk())) return;
        await Promise.all([flushStored(), listsWritten()]);
        await quitApp();
      }),
    ];
    return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
  }, [askClose, saveOrAsk, queue.pauseAll, queue.resumeAll, queue.pause, queue.resume, queue.cancel]);
  // A notification clicked while the window was closed opened it again on its page.
  useEffect(() => {
    if (queue.openOn) setView(queue.openOn as View);
  }, [queue.openOn]);

  // The taskbar button fills with what's running (recordings have no end, so they don't count).
  const filling = queue.jobs.filter((j) => (j.status === "downloading" || j.status === "encoding") && !j.record);
  const taskbar = filling.length ? Math.round(filling.reduce((sum, j) => sum + (j.progress ?? 0), 0) / filling.length) : null;
  useEffect(() => {
    if (!inDesktopApp) return;
    const bar = taskbar === null ? { status: ProgressBarStatus.None } : { status: ProgressBarStatus.Normal, progress: taskbar };
    void getCurrentWindow().setProgressBar(bar).catch(() => {});
  }, [taskbar]);

  // While Craftora is in the background, Windows says when a download, export or recording ends.
  const lastStatus = useRef(new Map<string, Job["status"]>());
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = new Map(queue.jobs.map((j) => [j.id, j.status]));
    // A download made only for an export says nothing when it ends: the export does.
    const ended = queue.jobs.filter((j) => {
      const was = before.get(j.id);
      return (was === "downloading" || was === "encoding") && (j.status === "finished" || j.status === "failed") && !j.prefetch?.forExport;
    });
    if (!inDesktopApp || document.hasFocus() || !preference("notifyWindows")) return;
    for (const j of ended) {
      const what = j.record?.live ? "Recording" : j.prefetch || j.record ? "Download" : "Export";
      const page: View = j.prefetch || j.record ? "downloads" : "library";
      const open = `Click to open ${page === "downloads" ? "Downloads" : "Exports"}.`;
      const saved = j.prefetch ? "Ready to edit" : `Saved as ${j.outputPath?.split(/[\\/]/).pop() ?? j.fileName}`;
      const notice =
        j.status === "finished"
          ? { title: `${what} finished`, detail: `${saved} · ${formatSize(j.sizeMb)}. ${open}` }
          : { title: `${what} failed`, detail: `${(j.error ?? "It stopped").replace(/\.?$/, ".")} ${open}` };
      void invoke("notify", { ...notice, line: j.rename ?? j.title, page }).catch(() => {});
    }
  }, [queue.jobs]);
  // A click on one of those notifications brings Craftora forward on that page (notify.rs).
  useEffect(() => {
    if (!inDesktopApp) return;
    const stop = listen<View>("notification-clicked", (e) => setView(e.payload));
    return () => void stop.then((unlisten) => unlisten());
  }, []);
  // Progress steps emitted while the active fetch runs (ignoring background hover-preview fetches).
  useEffect(() => {
    if (!inDesktopApp) return;
    const stop = listen<{ url: string; step: string }>("fetch-step", (e) => {
      if (fetchLinks.current.includes(e.payload.url)) setFetchStep(e.payload.step);
    });
    return () => void stop.then((unlisten) => unlisten());
  }, []);
  const [pickingModel, setPickingModel] = useState(false);
  /** Media whose words are being made as a song's lyrics (the music taken out first); and the choice waiting while a
   *  speech model is picked. */
  const songs = useRef(new Set<string>());
  const pickedSong = useRef(false);
  const speechTurn = useRef<Promise<unknown>>(Promise.resolve());
  // Captions wait their turn: on a slow connection, getting the model or a link's sound would slow
  // the fetch, preview, downloads and exports going on (and whisper would slow exports).
  const idle = useRef(true);
  // A live recording "downloads" for hours: it doesn't hold captions back.
  idle.current = !busy && !queue.jobs.some((j) => (j.status === "downloading" && !j.record) || j.status === "encoding");
  useEffect(() => {
    if (!inDesktopApp) return;
    const unlisten = onSpeechProgress(({ id, stage, percent }) => {
      if (id === ERASER_ID) return setEraser((now) => (typeof now === "number" ? percent : now));
      // Cancelled: a last word from the work that was stopping would show it as going again.
      if (stoppedCaptions.current.has(id)) return;
      // One count from 0 to 100% for the whole job, never back: getting the sound, a song's music taken out ("voice"),
      // listening, and Turbo's and Base's second, quick listen ("sounds"). Only a model's first download has a count of
      // its own.
      const song = songs.current.has(id);
      const twice = !song && (captionsModel() === "turbo" || captionsModel() === "base");
      const making = song
        ? stage === "sound" ? percent * 0.1 : stage === "voice" ? 10 + percent * 0.3 : 40 + percent * 0.6
        : stage === "sound" ? percent * 0.15 : stage === "sounds" ? 90 + percent / 10 : 15 + percent * (twice ? 0.75 : 0.85);
      const what = song ? "making lyrics" : "making captions";
      setCaptioning((all) => {
        if (stage === "model") return { ...all, [id]: `getting ready for captions, ${Math.floor(percent)}%` };
        const before = all[id]?.startsWith(what) ? Number(/(\d+)%$/.exec(all[id])?.[1] ?? 0) : 0;
        return { ...all, [id]: `${what}, ${Math.max(before, Math.floor(making))}%` };
      });
    });
    // Each finished piece (about 5 minutes) shows while the rest is still being made.
    const unlines = onSpeechLines((id, lines) => {
      const current = projectRef.current.media.find((m) => m.id === id);
      if (!current) return;
      const before = current.captions?.partial ? current.captions.lines : [];
      api.refreshMedia(id, { captions: { label: SPOKEN, lines: [...before, ...lines], partial: true } });
    });
    return () => {
      void unlisten.then((stop) => stop());
      void unlines.then((stop) => stop());
    };
    // Not `api`: a new object after every edit, so each move of a drag subscribed again (two calls into Rust each).
  }, [api.refreshMedia]);
  // Media that captions can be made for from its sound: unless they're made already (finished, each sentence its own
  // line). The site's or a file's captions don't count: they may be wrong, late or in another language. Not while
  // it's being done (a failed try can be tried again).
  const uncaptioned = inDesktopApp
    ? project.media.filter((m) => {
        const s = m.source;
        const made = m.captions?.label === SPOKEN && m.captions.bySentence && !m.captions.partial;
        const going = captioning[m.id] && captioning[m.id] !== "couldn't make captions";
        return !made && !going && m.hasAudio && !s.image && !s.live && !m.missing;
      })
    : [];
  // Only when asked (Transcript → Make captions): it keeps the processor busy for minutes.
  const makeSpokenCaptions = (song = false) => {
    if (captionsModel() === null) {
      pickedSong.current = song;
      setPickingModel(true);
      return;
    }
    for (const m of uncaptioned) {
      const s = m.source;
      if (song) songs.current.add(m.id);
      else songs.current.delete(m.id);
      stoppedCaptions.current.delete(m.id);
      setCaptioning((all) => ({ ...all, [m.id]: "captions waiting…" }));
      const done = (label?: string) =>
        setCaptioning((all) => {
          const { [m.id]: _, ...rest } = all;
          return label ? { ...rest, [m.id]: label } : rest;
        });
      speechTurn.current = speechTurn.current.then(async () => {
        while (!idle.current) await new Promise((r) => window.setTimeout(r, 3_000));
        if (stoppedCaptions.current.has(m.id)) return;
        return makeCaptions(m.id, s.url, Boolean(s.local), preference("captionsOnGpu"), captionsModel() ?? undefined, captionsLanguage(), song)
          .then((lines) => {
            done();
            // The finished file replaces the lines shown along the way.
            if (lines.length) api.refreshMedia(m.id, { captions: { label: SPOKEN, lines, bySentence: true } });
            else setError(`No words were heard in “${s.title}”, so it has no captions.`);
          })
          .catch((err) => {
            if (stoppedCaptions.current.has(m.id)) return done();
            done("couldn't make captions");
            setError(`Couldn't make captions for “${s.title}”. ${errorText(err)}`);
          });
      });
    }
  };
  /** Media whose captions Cancel stopped (queued ones then don't start). */
  const stoppedCaptions = useRef(new Set<string>());
  const makingCaptions = Object.keys(captioning).filter((id) => captioning[id] !== "couldn't make captions");
  const stopCaptions = (ids = makingCaptions) => {
    for (const id of ids) {
      stoppedCaptions.current.add(id);
      void cancelCaptions(id);
    }
    setCaptioning((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id))));
  };

  /** A picture picked on this PC becomes a media item's list picture (and its History row's). */
  const changePicture = async (mediaId: string) => {
    const path = await pickPicture().catch(() => null);
    if (!path) return;
    const thumbnail = await fileThumbnail(path, true);
    if (!thumbnail) return setError("Couldn't read that picture. Try a PNG or JPEG file.");
    const item = projectRef.current.media.find((m) => m.id === mediaId);
    if (!item) return;
    api.refreshMedia(mediaId, { source: { ...item.source, thumbnail, thumbnails: undefined } });
    if (!item.source.local)
      setFetchHistory((list) => {
        const next = list.map((e) => (e.url === item.source.url ? { ...e, thumbnail } : e));
        saveFetchHistory(next);
        return next;
      });
  };

  /**
   * Queues a whole link to download, so it edits like a file on this PC. Returns the queue job's id.
   * `forExport`: only an export needs it, so it's kept out of the Downloads folder (jobs.rs `sources_dir`). `place`: one
   * of several videos of that export, in a folder of their own where it goes (jobs.rs `download_dir`).
   */
  const downloadForEditing = (item: MediaItem, forExport = false, place?: { title: string; folder: string; dir?: string }) => {
    if (!inDesktopApp || item.source.local) return;
    // Meanwhile, fill the preview's cache from the start, so scrubbing what's done is instant. Not
    // through the page window (bot-checked sites): that would fetch the whole video twice.
    if (!item.source.downloadFirst) for (const id of item.source.previewCacheIds ?? []) void prefetchPreview(id).catch(() => {});
    const format = wholeFormat(item);
    const stream = item.source.streams.find((s) => s.id === format);
    const id = crypto.randomUUID();
    queue.add({
      id,
      title: item.name,
      summary: `${forExport ? "Video for your export" : "Download for editing"} · ${formatClock(item.source.duration)} · ${stream?.label ?? "best quality"}`,
      kind: item.hasVideo ? "video" : "audio",
      status: "waiting",
      progress: 0,
      needsEncode: false,
      sizeMb: stream?.sizeMb ?? 0,
      fileName: item.name,
      command: `yt-dlp -f "${format}" ${item.hasVideo ? "--merge-output-format mp4" : "-x --audio-format m4a"} "${item.source.url}"`,
      thumbnail: item.source.thumbnail,
      prefetch: { mediaId: item.id, url: item.source.url, format, title: item.name, audioOnly: !item.hasVideo, forExport, ...place },
    });
    return id;
  };

  // Recordings in progress: every second or so the preview switches to the HLS playlist once the
  // first part is ready, and a live or unknown-length video's length catches up with the parts saved.
  const recordings = useRef(new Map<string, { mediaId: string; path: string }>());
  const startingRecordings = useRef(new Set<string>());
  const startRecording = (id: string, record: NonNullable<Job["record"]>, item?: MediaItem) => {
    startingRecordings.current.add(id);
    recordLive({ id, url: record.url, title: record.title, format: record.format })
      .then((path) => recordings.current.set(id, { mediaId: record.mediaId, path }))
      .catch((err) => {
        // A copy going on again keeps its row (and its parts) to retry: by now the media may be the
        // copy itself, which a download wouldn't replace.
        if (!item && !record.live) return queue.failed(id, errorText(err));
        queue.remove(id);
        const media = item ?? projectRef.current.media.find((m) => m.id === record.mediaId);
        if (!record.live) {
          if (media) downloadForEditing(media);
        } else {
          setError(`Couldn't record the live stream: ${errorText(err)}`);
        }
      });
  };

  /** A live link (or a link with no playable preview) is recorded into HLS while it plays, then joined into one MP4. */
  const recordForEditing = (item: MediaItem) => {
    const id = crypto.randomUUID();
    const isLive = Boolean(item.source.live);
    const stream = item.source.streams.find((s) => s.id === item.videoFormat);
    const record = {
      mediaId: item.id,
      live: isLive,
      url: item.source.url,
      title: item.name,
      format: isLive ? undefined : item.videoFormat,
    };
    queue.add({
      id,
      title: item.name,
      summary: isLive
        ? "Live stream · edit what's recorded while it plays"
        : `Download for editing · ${formatClock(item.source.duration)} · ${stream?.label ?? "best quality"}`,
      kind: "video",
      status: "downloading",
      phase: "recording",
      progress: null,
      needsEncode: false,
      sizeMb: stream?.sizeMb ?? 0,
      fileName: item.name,
      command: `ffmpeg -i <${isLive ? "live stream" : "stream"} of "${item.source.url}"> -f hls index.m3u8`,
      thumbnail: item.source.thumbnail,
      // Not live: a link the player can't play, copied while it's fetched so it plays at once (live.rs).
      record,
    });
    startRecording(id, record, item);
  };

  // A paused copy (or one kept across a restart) comes back "waiting": start FFmpeg again where it stopped.
  useEffect(() => {
    if (!inDesktopApp) return;
    for (const id of startingRecordings.current) {
      const job = queue.jobs.find((j) => j.id === id);
      if (!job || (job.status !== "downloading" && job.status !== "waiting")) startingRecordings.current.delete(id);
    }
    for (const job of queue.jobs) {
      if (!job.record || job.record.live || job.status !== "waiting" || startingRecordings.current.has(job.id)) continue;
      queue.started(job.id);
      startRecording(job.id, job.record);
    }
  }, [queue.jobs, queue.started]);

  const recordingIds = queue.jobs.filter((j) => j.record && j.status === "downloading").map((j) => j.id).join();
  useEffect(() => {
    if (!recordingIds) return;
    const catchUp = async () => {
      for (const id of recordingIds.split(",")) {
        const rec = recordings.current.get(id);
        const item = rec && projectRef.current.media.find((m) => m.id === rec.mediaId);
        if (!rec || !item) continue;
        const playlist = await fetch(recordingUrl(id)).then((r) => (r.ok ? r.text() : "")).catch(() => "");
        const seconds = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
        if (seconds <= 0 || (seconds <= item.source.duration && item.source.previewUrl === recordingUrl(id))) continue;
        if (!item.source.local) await allowLocal(rec.path).catch(() => {});
        const current = projectRef.current.media.find((m) => m.id === rec.mediaId);
        if (!current) continue;
        api.refreshMedia(current.id, {
          source: {
            ...current.source,
            url: rec.path,
            local: true,
            previewUrl: recordingUrl(id),
            previewHls: true,
            duration: Math.max(current.source.duration, seconds),
          },
        });
      }
    };
    const timer = window.setInterval(() => void catchUp(), 1000);
    return () => window.clearInterval(timer);
  }, [recordingIds, api.refreshMedia]);

  /** A link's media takes `local`, its downloaded file: it plays and exports from it, still that link's (`withOrigin`). */
  const takeFile = (item: MediaItem, local: MediaSource, name?: string) => {
    // Keep the link's length so clip times stay exactly where they were (a recording, or a
    // link whose length wasn't known, takes the file's).
    const duration = item.source.live || !item.source.duration ? local.duration : item.source.duration;
    // The picture kept for the link (or picked by the user) stays.
    const thumbnail = item.source.thumbnail?.startsWith("data:") ? item.source.thumbnail : local.thumbnail;
    api.refreshMedia(item.id, { source: { ...withOrigin(local, item.source), duration, thumbnail }, missing: false, ...(name ? { name } : {}) });
    prepare(item.id, local);
  };
  /**
   * The same link (same quality) downloaded earlier this session: `item` takes that file instead of downloading it
   * again. Its path, or nothing when there's none or it was moved or deleted since.
   */
  const reuseDownload = async (item: MediaItem): Promise<string | undefined> => {
    const done = queue.jobs.find((j) => j.status === "finished" && j.outputPath && j.prefetch?.url === item.source.url && j.prefetch.format === wholeFormat(item));
    if (!done?.outputPath) return undefined;
    try {
      takeFile(item, await openLocal(done.outputPath));
      return done.outputPath;
    } catch {
      return undefined;
    }
  };

  // A finished "download for editing" takes over its link: the media becomes the local file.
  // A finished live recording does the same with the whole recorded MP4.
  const swapped = useRef(new Set<string>());
  useEffect(() => {
    for (const job of queue.jobs) {
      if (job.record && job.status === "failed" && !swapped.current.has(job.id)) {
        const item = projectRef.current.media.find((m) => m.id === job.record!.mediaId);
        if (item && !item.source.live && !item.source.local) {
          swapped.current.add(job.id);
          queue.remove(job.id);
          downloadForEditing(item);
          continue;
        }
      }
      const target = job.prefetch ?? job.record;
      if (!target || job.status !== "finished" || !job.outputPath || swapped.current.has(job.id)) continue;
      swapped.current.add(job.id);
      const { mediaId } = target;
      const { rename } = job;
      // A name typed while it downloaded: the file takes it now (kept as it is if that fails).
      const named = rename && job.prefetch ? renameDownload(job.outputPath, rename).catch(() => job.outputPath!) : Promise.resolve(job.outputPath);
      named
        .then(async (path) => {
          if (path !== job.outputPath) queue.edit(job.id, { outputPath: path });
          const local = await openLocal(path);
          queue.downloaded(job.id, mediaId, path, recordings.current.get(job.id)?.path);
          // The same link added again (same quality) shared this download: it becomes the file too.
          const got = job.prefetch;
          const items = projectRef.current.media.filter(
            (m) => m.id === mediaId || (got && !m.source.local && !m.source.live && m.source.url === got.url && wholeFormat(m) === got.format),
          );
          for (const item of items) takeFile(item, local, item.id === mediaId ? rename : undefined);
        })
        .catch((err) => setError(`The download finished but couldn't be opened: ${errorText(err)}`));
    }
  }, [queue.jobs, queue.edit, queue.downloaded, api, prepare]);

  /** `found`: what "Fetch this video" saw the page play, tried when yt-dlp doesn't know the page. */
  const fetchReview = useFetchReview(inDesktopApp && siteChecks.available);
  const fetchSource = async (link: string, found?: FoundPage) => {
    setUrl(link);
    setBusy(true);
    fetchLinks.current = [link.trim(), ...(found?.media ?? []).map((m) => m.trim())];
    setFetchStep(null);
    setError(null);
    setPageAction(null);
    try {
      let source: MediaSource;
      if (inDesktopApp) {
        source = await fetchFirst(link, found);
      } else {
        // Browser preview: only the demo links resolve.
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        const found = DEMO_SOURCES.find((s) => s.url.toLowerCase() === link.toLowerCase());
        if (!found) throw new Error("Real links need the desktop app.");
        source = found;
      }
      // Read: no step left showing under the box while the details wait for a click.
      fetchLinks.current = [];
      setFetchStep(null);
      // Fetched while Craftora is behind (the sign-in window, a browser): its taskbar button flashes until it's opened.
      // The window's own word: the page said it had focus while minimized.
      if (inDesktopApp) {
        const window = getCurrentWindow();
        void window
          .isFocused()
          .then((focused) => (focused ? undefined : window.requestUserAttention(UserAttentionType.Informational)))
          .catch(() => {});
      }
      // The user sees what the link holds before anything from it is added or downloaded.
      if (!(await fetchReview.review(source, link))) {
        if (found) void tellSignIn("Not added to Craftora.").catch(() => {});
        return;
      }
      // Straight onto the timeline, after the last clip, ready to edit. With nothing the preview
      // can play (some stream sites), it downloads too, so it can still be edited.
      // A live stream goes to Media only: drag in the parts you want as they're recorded. So does a
      // video with no known length yet (behind a site's bot check): it downloads first.
      const item = importSource(source, !source.live && source.duration > 0);
      showLanded(item.id);
      if ((source.live || (!source.previewUrl && !source.downloadFirst && item.hasVideo)) && inDesktopApp) recordForEditing(item);
      else if ((!source.previewUrl || source.downloadFirst) && inDesktopApp) downloadForEditing(item);
      // A bot-checked site's video plays and downloads through this window: keep it (minimized is fine).
      if (found)
        void tellSignIn(
          source.downloadFirst ? "Sent to Craftora ✓  Keep this window open (minimize it): Craftora plays this video through it." : "Sent to Craftora ✓  You can close this window.",
        ).catch(() => {});
      const entry: FetchEntry = { url: link, title: source.title, thumbnail: source.thumbnail, fetchedAt: Date.now() };
      changeFetchHistory([entry, ...fetchHistory.filter((e) => e.url !== link)].slice(0, 50));
      setUrl("");
    } catch (err) {
      const { text, help } = linkProblem(err);
      if (found) void tellSignIn("No video found yet. Play the video, then click Fetch this video again.").catch(() => {});
      setError(help === "page" && found ? notFoundMessage(found) : text);
      const site = siteOf(link);
      if (inDesktopApp && site && help) {
        setPageAction({ label: help === "login" ? `Log in to ${site}` : "Find the video on the page", link });
      }
    } finally {
      setBusy(false);
      fetchLinks.current = [];
      setFetchStep(null);
    }
  };

  // "Fetch this video" in the sign-in window fetches the page it shows, with the login.
  const fetchRef = useRef(fetchSource);
  fetchRef.current = fetchSource;
  useEffect(() => {
    if (!inDesktopApp) return;
    const stop = onFetchPage((found) => void fetchRef.current(found.page, found));
    return () => void stop.then((unlisten) => unlisten());
  }, []);

  const refreshYtDlp = () => {
    setYtDlpUpdate({ busy: true, message: null });
    updateYtDlp()
      .then((message) => setYtDlpUpdate({ busy: false, message }))
      .catch((err) => setYtDlpUpdate({ busy: false, message: `Couldn't update: ${errorText(err)}` }))
      .finally(() => void engineStatus().then(setEngines));
  };

  /** Said with what's there: one drop can go several ways, and each has its own bad files to name. */
  const addError = (message: string) => setError((old) => (old ? `${old}  ${message}` : message));
  /** Files from this PC: picked in the dialog, or dropped on the window. */
  const importFiles = async (dropped?: string[]) => {
    const paths = dropped ?? (await pickMediaFiles(Boolean(projectRef.current.image)));
    if (paths.length === 0) return;
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    const [group, gifs] = [openGroup("gifs"), [] as string[]];
    // Settings → Preferences: onto the timeline one after another, or waiting under In this project. In the Image editor
    // imported or dropped pictures always become layers (owner: like Photoshop's Place).
    // A picture project counts even when the file comes from another page (Media library's Add to project).
    const place = Boolean(projectRef.current.image) || preference("importToTimeline");
    const results = await Promise.allSettled(paths.map((path) => openPicked(path)));
    results.forEach((res, i) => {
      if (res.status === "fulfilled") {
        try {
          importSource(res.value, place);
          if (res.value.animated) gifs.push(res.value.url);
        } catch (err) {
          failed.push(errorText(err));
        }
      } else {
        failed.push(`${paths[i].split(/[\\/]/).pop()}: ${errorText(res.reason)}`);
      }
    });
    if (group && gifs.length) changeGroups("gifs", (list) => putInGroup(list, gifs, group));
    if (failed.length) addError(failed.join("  "));
    setBusy(false);
  };

  /** Media library: the part where a searched line is said (a moment either side) onto the timeline at the playhead. */
  const placeSaidPart = async (hit: SaidHit) => {
    const at = playback.time;
    setError(null);
    try {
      const media = projectRef.current.media.find((m) => m.source.url === hit.source.url) ?? importSource(await openLocal(hit.source.url), false);
      const clipId = crypto.randomUUID();
      api.edit({ type: "addClip", clipId, mediaId: media.id, at, part: [hit.start - 0.5, hit.end + 0.5] });
      setSelectedId(clipId);
      setView("editor");
    } catch (err) {
      setError(`Couldn't use that part: ${errorText(err)}`);
    }
  };
  useEffect(() => {
    if (view !== "media") return;
    let live = true;
    void listProjects()
      .then((list) => Promise.all(list.map((entry) => loadProject(entry.id).then((saved) => saved.project, () => null))))
      .then((loaded) => live && setSaid(saidSources([projectRef.current, ...loaded.filter((p) => p !== null)])))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [view]);

  const importRef = useRef(importFiles);
  importRef.current = importFiles;
  // Many pictures: its "add these" while the page shows (pictures dropped on the window go there).
  const batchDrop = useRef<((paths: string[]) => void) | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (!inDesktopApp) return;
    const unlisten = onFileDrop(
      (state) => {
        if (state === "over") setDragging(true);
        else if (state === "left") setDragging(false);
        else if ("sounds" in state) {
          setDragging(false);
          void soundFxRef.current(state.sounds);
        } else {
          setDragging(false);
          setError(null);
          // Sounds dropped while a Sound FX tab shows go in Sound FX; everything else is imported as before.
          const sfx = document.querySelector("[data-sound-fx]") ? state.dropped.filter(isSoundFile) : [];
          // The same for pictures while the user's stickers or frames show. Font files are always fonts to add; the next new text uses the last.
          const group = (["stickers", "frames"] as const).find((kind) => document.querySelector(`[data-groups="${kind}"]`));
          const own = group ? state.dropped.filter(isImageFile) : [];
          const fonts = state.dropped.filter(isFontFile);
          // LUT files while Filters > LUTs shows: it listens (FxPanel.tsx) and says so by taking the event.
          const luts = state.dropped.filter(isLutFile);
          const taken = luts.length && !window.dispatchEvent(new CustomEvent("craftora-luts", { detail: luts, cancelable: true })) ? luts : [];
          const captions = viewRef.current === "batch" ? [] : state.dropped.filter(isCaptionFile);
          const rest = state.dropped.filter((p) => ![sfx, own, fonts, taken, captions].some((list) => list.includes(p)));
          if (sfx.length) void soundFxRef.current(sfx);
          if (group && own.length) importPicturesRef.current(group, own);
          if (fonts.length) addFonts(fonts).then((font) => font && setNewTextFont(font)).catch((err) => addError(`Couldn't add the font: ${errorText(err)}`));
          let imported = Promise.resolve();
          if (rest.length && viewRef.current === "batch" && batchDrop.current) batchDrop.current(rest);
          else if (rest.length) imported = importRef.current(rest);
          // After the rest, so a video dropped with its captions is there to take them (once it's drawn).
          if (captions.length) void imported.then(() => window.setTimeout(() => void captionsRef.current(captions)));
        }
      },
      (msg) => setError(msg),
    );
    return () => void unlisten.then((stop) => stop());
  }, []);

  /**
   * After opening a saved project: files on this PC are opened again (the app only reads
   * files the user opened), and links are fetched again because their preview links expire.
   */
  const reconnect = (media: MediaItem[]) => {
    if (!inDesktopApp) return;
    // Links three at a time, like downloads: reading one can take 390 MB, and a project may have many.
    const lanes: Promise<unknown>[] = Array(3).fill(Promise.resolve());
    let links = 0;
    const inTurn = (read: () => Promise<MediaSource>) => {
      const lane = links++ % lanes.length;
      const turn = lanes[lane].then(read);
      lanes[lane] = turn.catch(() => {});
      return turn;
    };
    for (const item of media) {
      const source = item.source;
      const refreshed = source.local ? openLocal(source.url) : inTurn(() => fetchMedia(source.url, item.previewHeight, true, true));
      refreshed
        .then((fresh) => {
          // The picture kept last time stays (no need to fetch it from the site again).
          const thumbnail = source.thumbnail?.startsWith("data:") ? source.thumbnail : fresh.thumbnail;
          // The wave drawn last time stays too (it's the same sound).
          const wave = source.peaksRate === 10 ? { peaks: source.peaks, peaksRate: 10 } : {};
          // As it is now: the export quality may have been changed while the link was read.
          const current = projectRef.current.media.find((m) => m.id === item.id) ?? item;
          const videoFormat = sameFormat(current.videoFormat, current.source, fresh);
          api.refreshMedia(item.id, { source: { ...withOrigin(fresh, source), duration: source.duration, thumbnail, ...wave }, missing: false, videoFormat });
          prepare(item.id, fresh);
        })
        .catch(() => {
          // A link that can't be fetched now (offline) keeps its old details and can still export later.
          if (source.local) api.refreshMedia(item.id, { missing: true });
        });
      // A cut-out's photo before it (Restore shows it as it is): opened again too, so it shows (an unpacked project's is
      // in a new place).
      const original = item.original;
      if (original?.local)
        void openLocal(original.url)
          .then((fresh) => api.refreshMedia(item.id, { original: { ...withOrigin(fresh, original), duration: original.duration } }))
          .catch(() => {});
    }
  };

  // Preview quality of the project's links (the picker by the speed): the best each video has unless
  // a height is picked. Separate from the quality exports use.
  const links = project.media.filter((m) => !m.source.local && m.hasVideo && !m.source.live);
  const previewHeights = [...new Set(links.flatMap((m) => m.source.streams.filter((s) => s.kind === "video").map((s) => parseInt(s.label, 10))))]
    .filter(Number.isFinite)
    .sort((a, b) => b - a);
  /** Reads the links again for previews at `height` (the old ones play meanwhile); reopening keeps it. */
  const choosePreviewHeight = (height?: number) => {
    for (const item of links) api.refreshMedia(item.id, { previewHeight: height });
    reconnect(links.map((item) => ({ ...item, previewHeight: height })));
  };

  /** A file that was moved or renamed: the user points to it, and its clips play again. */
  const relink = async (item: MediaItem) => {
    const path = await pickMediaFile();
    if (!path) return;
    try {
      const fresh = await openLocal(path);
      api.refreshMedia(item.id, { source: { ...withOrigin(fresh, item.source), duration: item.source.duration }, missing: false });
      prepare(item.id, fresh);
    } catch (err) {
      setError(`Couldn't open that file: ${errorText(err)}`);
      return;
    }
    // Files usually move together: the others that can't be found, if they're in the same folder now.
    for (const other of projectRef.current.media) {
      if (other.id === item.id || !other.missing || !other.source.local) continue;
      const fresh = await openLocal(besideOf(path, other.source.url)).catch(() => null);
      // Another file that only has the same name isn't it.
      if (!fresh || Math.abs(fresh.duration - other.source.duration) > 1) continue;
      api.refreshMedia(other.id, { source: { ...withOrigin(fresh, other.source), duration: other.source.duration }, missing: false });
      prepare(other.id, fresh);
    }
  };

  const openProject = async (id: string) => {
    if (!(await saveOrAsk())) return;
    try {
      const saved = await loadProject(id);
      const opened = upgradeProject(saved.project);
      api.reset(opened);
      setProjectId(id);
      setSelectedId(null);
      playback.pause();
      playback.seek(0);
      setView(opened.image ? "image" : "editor");
      reconnect(opened.media);
    } catch (err) {
      setError(`Couldn't open the project: ${errorText(err)}`);
    }
  };
  openLatest.current = openProject;

  /** False when the person stayed with the open project (`saveOrAsk`). */
  const startProject = async (next: Project) => {
    if (!(await saveOrAsk())) return false;
    api.reset(next);
    setProjectId(crypto.randomUUID());
    setSelectedId(null);
    playback.pause();
    playback.seek(0);
    setView(next.image ? "image" : "editor");
    return true;
  };
  const newProject = (image = false) => startProject(image ? newImageProject() : emptyProject());

  /** Image editor → Open a photo: a new image exactly the photo's size (at most `MAX_IMAGE_SIDE`), the photo its layer. */
  const openPhoto = async () => {
    const path = await pickMediaFile();
    if (!path) return;
    try {
      const source = await openPicked(path);
      if (!source.image) throw new Error("that isn't a picture");
      const img = new Image();
      img.src = source.previewUrl;
      await img.decode();
      const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const item = mediaFromSource(source);
      let next = newImageProject(Math.round(img.naturalWidth * k), Math.round(img.naturalHeight * k));
      next = applyEdit(next, { type: "importMedia", item });
      const clipId = crypto.randomUUID();
      if (!(await startProject(applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at: 0 })))) return;
      // The photo comes picked, its Filters and Cut out ready.
      setSelectedId(clipId);
    } catch (err) {
      setError(`Couldn't open that photo: ${errorText(err)}`);
    }
  };

  /**
   * Editor opens the last video project, or a new one. Image editor starts on a blank picture (owner: not where it was
   * left), with the recent pictures and new sizes offered over it; a blank picture isn't saved, so nothing piles up.
   */
  const go = async (next: View) => {
    const image = next === "image";
    if (image && view !== "image") {
      if ((!project.image || project.clips.length > 0) && !(await newProject(true))) return;
      setNewImageOpen(true);
    }
    if (next === "editor" && project.image) {
      // Right after start the list may not be in yet.
      const list = projects.length ? projects : await (projectsLoad.current ?? Promise.resolve(projects));
      const last = list.find((p) => Boolean(p.image) === image && !p.broken);
      if (last) void openProject(last.id);
      else void newProject(image);
      return;
    }
    setView(next);
  };

  /** Right-click a project → Rename. The open one is renamed as an edit (Ctrl Z undoes it); the others in their file. */
  const renameProject = async (id: string, name: string) => {
    if (id === projectId) {
      api.edit({ type: "renameProject", name });
      return;
    }
    try {
      const saved = await loadProject(id);
      const renamed = applyEdit(upgradeProject(saved.project), { type: "renameProject", name });
      // Keeps its place in the list: a new name isn't an edit of the picture.
      const entry = { ...projectEntry(id, renamed), savedAt: saved.savedAt };
      await saveProject({ ...entry, version: 1, project: renamed });
      setProjects((list) => list.map((p) => (p.id === id ? entry : p)));
    } catch (err) {
      setError(`Couldn't rename the project: ${errorText(err)}`);
    }
  };

  /** Right-click a project → Duplicate: a copy named "… copy", first in the list. */
  const duplicateProject = async (id: string) => {
    try {
      // The open project as it is now (its last change may not be saved yet); the others from their file.
      const source = id === projectId ? project : upgradeProject((await loadProject(id)).project);
      const copy = applyEdit(source, { type: "renameProject", name: `${projectName(source)} copy` });
      const entry = projectEntry(crypto.randomUUID(), copy);
      await saveProject({ ...entry, version: 1, project: copy });
      setProjects((list) => [entry, ...list]);
    } catch (err) {
      setError(`Couldn't duplicate the project: ${errorText(err)}`);
    }
  };

  // Pack a project (owner 2026-12-18): the open project and every file of this PC it uses in one .craftora file, to open
  // on another PC; `packing`: what's being packed or opened (Running now).
  const [packing, setPacking] = useState<{ label: string; name: string } | null>(null);
  // Many pictures (owner 2026-12-18): the page, once opened, stays (hidden) so a run goes on; its progress for Running
  // now; and the Image editor photo's edits for "The open picture's edits" (the picked photo, else the lowest one) with
  // the adjustment layers, lowest first.
  const [batchSeen, setBatchSeen] = useState(false);
  useEffect(() => {
    if (view === "batch") setBatchSeen(true);
  }, [view]);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const batchCopied = useMemo((): CopiedEdits | undefined => {
    if (!project.image) return undefined;
    const layers = layersOf(project).map((l) => l.clip);
    const photos = layers.filter((c) => c.mediaId && project.media.find((m) => m.id === c.mediaId)?.source.image);
    const photo = photos.find((c) => c.id === selectedId) ?? photos[photos.length - 1];
    return photo && { photo: editsOf(photo), adjustments: layers.filter((c) => c.adjustment).reverse() };
  }, [project, selectedId]);
  const packThisProject = async () => {
    setError(null);
    // Its file as it is now: pack.rs packs the saved project.
    if (await saveNow()) return;
    const name = projectName(project);
    const dest = await pickPackPlace(name);
    if (!dest) return;
    setPacking({ label: "Packing", name });
    try {
      const packed = await packProject(projectId, dest);
      void revealFile(dest);
      if (packed.missing) setError(`Packed, but ${packed.missing === 1 ? "1 file isn't" : `${packed.missing} files aren't`} on this PC any more, so the pack doesn't have ${packed.missing === 1 ? "it" : "them"}.`);
    } catch (err) {
      setError(`Couldn't pack the project: ${errorText(err)}`);
    } finally {
      setPacking(null);
    }
  };
  const openPacked = async () => {
    setError(null);
    const path = await pickPack();
    if (!path) return;
    setPacking({ label: "Opening", name: path.split(/[\\/]/).pop() ?? path });
    try {
      const opened = await unpackProject(path, crypto.randomUUID());
      setProjects(await listProjects());
      await openProject(opened.id);
    } catch (err) {
      setError(`Couldn't open the packed project: ${errorText(err)}`);
    } finally {
      setPacking(null);
    }
  };

  const removeProject = async (id: string) => {
    try {
      await deleteProject(id);
      if (id === projectId) pendingSave.current = undefined;
      setProjects((list) => list.filter((p) => p.id !== id));
      if (id === projectId) {
        api.reset(emptyProject());
        setProjectId(crypto.randomUUID());
        setSelectedId(null);
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** Export window > Save to > Change: a folder for this export only (the usual one stays as set in Settings). */
  const pickExportFolder = async (dir: string | null | "choose") => {
    const picked = dir === "choose" ? await pickFolder("Choose where this export is saved") : dir;
    if (dir === "choose" && !picked) return;
    if (picked) setRecentExportFolders(keepRecentFolder(picked));
    setExportFolder(picked && picked.toLowerCase() !== outputDir.toLowerCase() ? picked : null);
  };
  const closeExport = () => {
    setExportOpen(false);
    setExportFolder(null);
  };

  /** The message about a save folder that's gone, while it's up: it has a button to pick another one. */
  const [folderGone, setFolderGone] = useState<{ text: string; dir: string } | null>(null);
  // The save folders are looked after while something is being saved, and each time Craftora comes to the front: one
  // renamed or deleted hours before a download ends is said now, not then.
  const jobsNow = useRef(queue.jobs);
  jobsNow.current = queue.jobs;
  const savingIn = queue.jobs
    .filter((j) => j.status === "waiting" || j.status === "paused" || isRunning(j))
    .map((j) => j.render?.dir ?? j.spec?.dir ?? j.prefetch?.dir ?? "")
    .join("\n");
  const saving = queue.jobs.some((j) => j.status === "waiting" || isRunning(j));
  useEffect(() => {
    if (!inDesktopApp) return;
    const look = async () => {
      const news = await checkFolders([...new Set(savingIn.split("\n").filter(Boolean))]);
      // Asked each time: a drive that's back means the save folder is in use again, which is no news.
      setOutputDirState(await getOutputDir());
      setDownloadsDirState(await getDownloadsDir());
      const backup = await getBackupDir();
      setBackupDirState(backup);
      if (!news.length) return;
      for (const { kind, was, now } of news) {
        if (kind !== "moved" || !now) continue;
        setExportFolder((f) => (f === was ? now : f));
        // Exports saved there open from their new place.
        for (const j of jobsNow.current) if (j.outputPath?.startsWith(`${was}\\`)) queue.edit(j.id, { outputPath: now + j.outputPath.slice(was.length) });
      }
      const last = news[news.length - 1];
      const text = folderText(last, backup);
      setError(text);
      setFolderGone(last.kind === "moved" ? null : { text, dir: last.was });
      if (!document.hasFocus() && preference("notifyWindows")) void invoke("notify", { title: "One of your folders changed", line: text, detail: "Click to open Craftora.", page: "library" }).catch(() => {});
    };
    const run = () => void look().catch(() => {});
    run();
    window.addEventListener("focus", run);
    const timer = saving ? window.setInterval(run, 5000) : undefined;
    return () => {
      window.removeEventListener("focus", run);
      window.clearInterval(timer);
    };
  }, [savingIn, saving, queue.edit]);

  const chooseOutputDir = async () => {
    const picked = await pickFolder("Choose where exports are saved");
    if (!picked) return;
    try {
      setOutputDirState(await setOutputDir(picked));
      // Downloads sit inside the export folder unless they have their own.
      setDownloadsDirState(await getDownloadsDir());
    } catch (err) {
      setError(errorText(err));
    }
  };

  const chooseBackupDir = async () => {
    const picked = await pickFolder("Choose your backup folder");
    if (!picked) return;
    try {
      setBackupDirState(await setBackupDir(picked));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const chooseDownloadsDir = async () => {
    const picked = await pickFolder("Choose where downloads are saved");
    if (!picked) return;
    try {
      setDownloadsDirState(await setDownloadsDir(picked));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const addMedia = (mediaId: string) => {
    const clipId = crypto.randomUUID();
    api.edit({ type: "addClip", clipId, mediaId, at: playback.time, over: selectedId ?? undefined });
    setSelectedId(clipId);
    setView("editor");
  };

  // A GIF or a Sound FX sound from the library: brought into the project the first time it's added.
  const importingGif = useRef(new Map<string, Promise<string>>());
  const ensureGifMedia = (path: string): Promise<string> => {
    const existing = projectRef.current.media.find((m) => m.source.url === path);
    if (existing) return Promise.resolve(existing.id);
    let pending = importingGif.current.get(path);
    if (!pending) {
      pending = openLocal(path)
        .then((source) => importSource(source, false).id)
        .finally(() => importingGif.current.delete(path));
      importingGif.current.set(path, pending);
    }
    return pending;
  };
  const addGif = async (path: string) => {
    const at = playback.time;
    try {
      const mediaId = await ensureGifMedia(path);
      const clipId = crypto.randomUUID();
      api.edit({ type: "addClip", clipId, mediaId, at });
      setSelectedId(clipId);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const dragGif = async (path: string, e: ReactPointerEvent) => {
    try {
      const mediaId = await ensureGifMedia(path);
      beginMediaDrag(mediaId, e);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const importGifs = async () => {
    try {
      const paths = await pickGifFiles();
      if (paths.length) await importFiles(paths);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const downloadGif = async (link: string) => {
    const path = await saveGifFrom(link);
    await importFiles([path]);
  };
  /** Sound FX: sounds on this PC go in the Sound FX library (marked `sfx`), not the project until one is added. */
  const addSoundFx = async (paths: string[]) => {
    const group = openGroup("sounds");
    const failed: string[] = [];
    const found: { path: string; duration: number }[] = [];
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop() ?? path;
      try {
        const source = await openLocal(path);
        if (source.image || source.streams.some((s) => s.kind === "video")) failed.push(`${name}: not a sound file`);
        else found.push({ path: source.url, duration: source.duration });
      } catch (err) {
        failed.push(`${name}: ${errorText(err)}`);
      }
    }
    if (found.length) {
      if (group) changeGroups("sounds", (list) => putInGroup(list, found.map((f) => f.path), group));
      const now = Date.now();
      changeLibrary((entries) => {
        const old = new Map(entries.map((e) => [e.path, e]));
        const added: LibraryEntry[] = found.map(({ path, duration }) => ({
          ...(old.get(path) ?? { path, name: path.split(/[\\/]/).pop() ?? path, kind: "audio" as const, duration, addedAt: now }),
          sfx: true,
        }));
        return [...added, ...entries.filter((e) => !found.some((f) => f.path === e.path))];
      });
    }
    if (failed.length) addError(failed.join("  "));
  };
  const soundFxRef = useRef(addSoundFx);
  soundFxRef.current = addSoundFx;
  const importSoundFx = async () => {
    setError(null);
    try {
      const paths = await pickSoundFiles();
      if (paths.length) await addSoundFx(paths);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const downloadSound = async (link: string) => addSoundFx([await saveSoundFrom(link)]);

  /** The selected clip, or else the clip under the playhead on the lowest track that has one. */
  const splitTarget = () => {
    const t = playback.time;
    const under = (c: (typeof project.clips)[number]) => t > c.start && t < clipEnd(c);
    const selectedClip = project.clips.find((c) => c.id === selectedId && under(c));
    if (selectedClip) return selectedClip;
    for (const track of project.tracks.filter((track) => !track.locked).reverse()) {
      const clip = project.clips.find((c) => c.trackId === track.id && under(c));
      if (clip) return clip;
    }
    return undefined;
  };
  const split = () => {
    const several = project.clips.filter((c) => picks.includes(c.id) && playback.time > c.start && playback.time < clipEnd(c));
    if (several.length) return api.edit({ type: "splitClips", clipIds: several.map((c) => c.id), newClipIds: several.map(() => crypto.randomUUID()), at: playback.time });
    const clip = splitTarget();
    if (clip) api.edit({ type: "splitClip", clipId: clip.id, newClipId: crypto.randomUUID(), at: playback.time });
  };
  /** I and O: the selected clip starts or ends at the playhead, unless nothing of it would be left. One undo step. */
  const trimToPlayhead = (edge: "start" | "end") => {
    const t = playback.time;
    const clip = project.clips.find((c) => c.id === selectedId);
    if (!clip || (edge === "start" ? t >= clipEnd(clip) : t <= clip.start)) return;
    api.edit({ type: "trimClip", clipId: clip.id, edge, time: t, settle: true });
  };
  /**
   * A slider or graph that changes how long a clip takes (Duration, a transition's length, a speed curve). Each step is
   * worked out from the project before the first (`edit` gets the clip as it was there): clips and captions pushed along
   * come back, and never drift.
   */
  const retime = (clip: Clip, edit: (was: Clip) => EditAction, live = false) => {
    const key = `${edit(clip).type} ${clip.id}`;
    const held = retimeHeld.current;
    const from = held?.key === key && held.shown === project ? held.from : project;
    const step = edit(from.clips.find((c) => c.id === clip.id)!);
    const shown = applyEdit(from, step);
    retimeHeld.current = { key, from, shown };
    api.commit(shown, live, stepName(step));
  };
  /** The Duration sliders: `clip` made `seconds` long. */
  const setLength = (clip: Clip, seconds: number, live?: boolean) =>
    retime(clip, (was) => ({ type: "trimClip", clipId: clip.id, edge: "end", time: was.start + Math.max(0.2, seconds), settle: true }), live);
  /**
   * A filter, effect or transition from the right panel, dropped on track `trackId` at `time` (or
   * clicked: at the playhead, on the selected clip's track). One undo step.
   */
  /** Puts a dropped tile on the timeline; the clip it made (and selected), if any. */
  /** The selected transition on every cut of its track (clips set apart have no cut). */
  const applyTransitionToAll = () => {
    if (!transitionClip?.transition) return;
    const order = trackOrder(project, transitionClip.trackId).filter((c) => !isBlock(c));
    api.checkpoint();
    order.forEach((c, i) => {
      if (i > 0 && meets(order[i - 1], c)) api.editLive({ type: "setTransition", clipId: c.id, transition: transitionClip.transition! });
    });
  };
  /** A finished voice-over take: saved as a file in the export folder, then on the timeline where it started. */
  const placeVoice = async (take: Blob) => {
    try {
      const path = await saveVoice(new Uint8Array(await take.arrayBuffer()));
      const item = importSource(await openLocal(path), false);
      const clipId = crypto.randomUUID();
      // A sound clip with no track given goes on a free track below the main one (actions.ts `place`).
      api.edit({ type: "addClip", clipId, mediaId: item.id, at: voiceAt.current });
      setSelectedId(clipId);
    } catch (err) {
      throw new Error(errorText(err));
    }
  };
  const voiceEnd = voiceAt.current + (voiceLevels?.length ?? 0) * LEVEL_STEP;
  const recording = voiceLevels && { start: voiceAt.current, end: voiceEnd, trackId: voiceTrack(project, voiceAt.current, voiceEnd), levels: voiceLevels };
  const openVoice = () => {
    if (rightTab !== "sound" && rightTab !== "voice") panelBack.current = rightTab;
    setRightTab("voice");
    if (!rightOpen) toggleRight();
  };
  /** Open an effect, filter or transition's settings panel (id = its clip) in its tab. */
  const openFx = (id: string, tab: FxTab) => {
    setFxDetail(id);
    setRightTab(tab);
    if (!rightOpen) toggleRight();
  };
  const applyFx = (item: FxItem, trackId: string | undefined | null, time: number) => {
    const done = dropEdits(project, item, trackId, time, [crypto.randomUUID(), crypto.randomUUID()]);
    if (!done) {
      setError(
        item.kind === "transition"
          ? "Put the playhead inside a clip (not at its very start or end) to add a transition there."
          : item.kind === "fade"
            ? "Drop a fade on a clip: it fades that clip's start or end."
            : "Drop it on a video or sound clip (pictures have no speed).",
      );
      return;
    }
    setError(null);
    api.checkpoint();
    for (const edit of done.edits) api.editLive(edit.type === "addShape" ? { ...edit, over: selectedId ?? undefined } : edit);
    // A new shape on a picture: in a colour that shows on its background.
    if (imageMode && project.image && item.kind === "shape" && done.select)
      api.editLive({ type: "updateClip", clipId: done.select, patch: { color: inkOn(project.image.background) } });
    if (done.select) setSelectedId(done.select);
    // A transition just added is the one selected.
    setSelectedTransition(item.kind === "transition" ? (done.select ?? null) : null);
    // A new block or shape: the timeline zooms in to it if it's too small to see at its zoom.
    if (done.select && done.edits.some((e) => e.type === "addBlock" || e.type === "addShape")) setRevealed({ clipId: done.select, at: Date.now() });
    // An Adjust layer does nothing until its sliders move: open its settings.
    if (item.kind === "adjust" && done.select) {
      setRightTab("filters");
      setFxDetail(done.select);
    }
    return done.select;
  };
  const duplicate = (clipId = selectedId) => {
    if (!clipId) return;
    // Several clips on the timeline: the copies follow the last of them, as far apart as they are.
    if (!imageMode && picks.includes(clipId)) {
      const clips = project.clips.filter((c) => picks.includes(c.id));
      return pasteAll(clips, Math.max(...clips.map(clipEnd)));
    }
    saves.step(() => {
      const newClipId = crypto.randomUUID();
      api.edit({ type: "duplicateClip", clipId, newClipId });
      setSelectedId(newClipId);
    });
  };
  const cutSilences = async () => {
    const clip = project.clips.find((c) => c.id === selectedId);
    const media = clip?.mediaId ? project.media.find((m) => m.id === clip.mediaId) : undefined;
    if (!clip || !media || !media.hasAudio || media.source.image || cuttingSilences) return;
    setCuttingSilences(true);
    setError(null);
    try {
      const ranges =
        inDesktopApp && media.source.local
          ? await detectSilences(media.source.url, clip.in, clip.out)
          : silencesFromPeaks(media, clip.in, clip.out);
      if (ranges.length === 0) {
        setError(media.source.local || !inDesktopApp ? "No silent pauses were found in this clip." : "Download this link first (its download button is under In this project) so Craftora can scan its sound for silences.");
        return;
      }
      api.edit({ type: "cutSilences", clipId: clip.id, ranges });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCuttingSilences(false);
    }
  };
  /** Marks the beats of the picked clip's sound: every one, or every 2nd or 4th, counted from where a bar starts. */
  const markBeats = async (every: number) => {
    const clip = project.clips.find((c) => c.id === selectedId);
    const media = clip && project.media.find((m) => m.id === clip.mediaId);
    if (!clip || !media || findingBeats) return;
    if (!inDesktopApp || !media.source.local) {
      setError(inDesktopApp ? "Download this link first (its download button is under In this project) so Craftora can listen for its beats." : "Finding beats needs the desktop app.");
      return;
    }
    setFindingBeats(true);
    setError(null);
    try {
      const { times, first } = await findBeats(media.source.url, clip.in, clip.out);
      if (times.length === 0) setError("No beat was found in this clip's sound.");
      else api.edit({ type: "updateClip", clipId: clip.id, patch: { beats: times.filter((_, i) => (i - first) % every === 0) } });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setFindingBeats(false);
    }
  };
  /** Fills the frame with the picked video and keeps its person (or what moves) in it; pressed again, stops. */
  const autoReframe = async () => {
    if (reframing !== undefined) {
      reframeRun.current++;
      setReframing(undefined);
      return;
    }
    const clip = project.clips.find((c) => c.id === selectedId);
    const media = clip && project.media.find((m) => m.id === clip.mediaId);
    if (!clip || !media) return;
    if (!inDesktopApp || !media.source.local) {
      setError(inDesktopApp ? "Download this link first (its download button is under In this project) so Craftora can look for people in it." : "Auto reframe needs the desktop app.");
      return;
    }
    const run = ++reframeRun.current;
    const going = () => reframeRun.current === run;
    setReframing(0);
    setError(null);
    try {
      const { width, height } = frameOf(effective);
      const seen = await watchClip(media.source.url, clip, width / height, setReframing, going);
      // Changed meanwhile (moved, trimmed): it's the clip as it is now that's reframed.
      const now = projectRef.current.clips.find((c) => c.id === clip.id);
      if (!seen || !now) {
        if (seen === null) setError("This video already has the frame's shape, so nothing is cut off. Pick another shape under the player first, like 9:16 for phones.");
        return;
      }
      api.commit(applyEdit(projectRef.current, { type: "updateClip", clipId: now.id, patch: reframed(now, seen) }), false, "Auto reframe");
      if (!seen.samples.some((s) => typeof s.who === "number")) setError("Nobody was found in this video, so the frame follows what moves, or stays in the middle.");
    } catch (err) {
      if (going()) setError(errorText(err));
    } finally {
      if (going()) setReframing(undefined);
    }
  };
  /** Follow a moving thing (lib/follow.ts): the clip it's for, and how far it is, in percent, once the box is put. */
  const [following, setFollowing] = useState<{ clipId: string; percent?: number } | null>(null);
  const followRun = useRef(0);
  const askFollow = (clip: Clip) => {
    followRun.current++;
    playback.pause();
    // Just inside one of the saved video's frames: the box is put on the very picture the following starts from.
    const time = playback.time < clip.start || playback.time >= clipEnd(clip) ? clip.start : playback.time;
    playback.seek(Math.max(clip.start, Math.floor(time * 30 + 0.01) / 30) + 0.004);
    setError(null);
    setFollowing({ clipId: clip.id });
  };
  const stopFollow = () => {
    followRun.current++;
    setFollowing(null);
  };
  const isVideo = (p: Project, c: Clip) => p.media.some((m) => m.id === c.mediaId && m.hasVideo && !m.source.image);
  /** Follows what's in `box` (shares of the frame): a blur over it on the track above, or the clip stays by it. One undo step. */
  const startFollow = async (box: Box, how: FollowHow, copyOf: (c: Clip) => { path: string; from: number } | undefined) => {
    const p = projectRef.current;
    const clip = p.clips.find((c) => c.id === following?.clipId);
    if (!clip) return stopFollow();
    playback.pause();
    const at = playback.time;
    const { width: W, height: H } = frameOf(effective);
    const cover = isVideo(p, clip);
    const put: Box = { x: box.x * W, y: box.y * H, w: box.w * W, h: box.h * H };
    // What's under the box: the clip itself, or the topmost video there below a text, picture or shape.
    const order = p.tracks.map((t) => t.id);
    const candidates = cover
      ? [clip]
      : p.clips
          .filter((c) => c.id !== clip.id && isVideo(p, c) && at >= c.start && at < clipEnd(c) && !p.tracks.find((t) => t.id === c.trackId)?.hidden)
          .sort((a, b) => order.indexOf(a.trackId) - order.indexOf(b.trackId));
    const fail = (message: string) => {
      setFollowing(null);
      setError(message);
    };
    const run = ++followRun.current;
    const going = () => followRun.current === run;
    setFollowing({ clipId: clip.id, percent: 0 });
    try {
      let found: { source: Clip; media: MediaItem; picture: number; inPicture: Box } | undefined;
      for (const source of candidates) {
        const media = p.media.find((m) => m.id === source.mediaId)!;
        const picture = await pictureShape(media, source.id, 1500);
        const inPicture = picture && drawnOn(source, picture, W, H, at - source.start, put);
        if (picture && inPicture) {
          found = { source, media, picture, inPicture };
          break;
        }
      }
      if (!going()) return;
      if (!found) return fail(cover ? "Drag the box round something in the video's picture." : "There's no video under the box. Put the playhead where both show, then drag the box round something in the video.");
      const { source, media, picture, inPicture } = found;
      if (!inDesktopApp || !media.source.local) return fail(inDesktopApp ? "Download this link first (its download button is under In this project) so Craftora can follow things in it." : "Following things needs the desktop app.");
      const copy = copyOf(source);
      if (source.steady && !copy) return fail("Stabilize is still working on this video. Try again when it's done.");
      // Only while both show; the copy that plays may hold just the clip's part of the file.
      const [first, last] = [Math.max(source.start, clip.start), Math.min(clipEnd(source), clipEnd(clip))];
      const [a, b] = [mediaTimeAt(source, first), mediaTimeAt(source, last)].sort((m, n) => m - n);
      const from = copy?.from ?? 0;
      // The saved video asks where it is as each frame starts, not a little into it as here.
      const late = mediaTimeAt(source, at) - mediaTimeAt(source, Math.max(first, Math.floor(at * 30) / 30));
      // Before the follower starts: what the text or picture measures now, on the frame.
      const el = document.querySelector<HTMLElement>(`.preview__stage [data-clip="${CSS.escape(clip.id)}"]`);
      const stage = el?.closest<HTMLElement>(".preview__stage");
      const size = isShape(clip) ? shapeBox(clip, W, H) : el && stage && { width: (el.offsetWidth * W) / stage.offsetWidth, height: (el.offsetHeight * H) / stage.offsetHeight };
      const seen = (
        await followThing(copy?.path ?? media.source.url, a - from, b - from, Math.min(b, Math.max(a, mediaTimeAt(source, at))) - from, inPicture, (share) => going() && setFollowing({ clipId: clip.id, percent: Math.round(share * 100) }), going)
      )?.map((s) => ({ ...s, t: s.t + from - late }));
      if (!seen || !going()) return;
      // Changed meanwhile (moved, restyled): it's the clip as it is now.
      const now = projectRef.current;
      const [clipNow, sourceNow] = [clip, source].map((c) => now.clips.find((other) => other.id === c.id));
      if (!clipNow || !sourceNow) return;
      const id = crypto.randomUUID();
      const patch = cover || !size ? null : stayBy(clipNow, sourceNow, seen, picture, W, H, at, size, how.grow);
      const next = cover ? withCover(now, clip.id, seen, picture, how.effect, { clip: id, track: crypto.randomUUID() }) : patch && applyEdit(now, { type: "updateClip", clipId: clip.id, patch });
      if (!next) return setError("Couldn't follow it. Put the box closer round it and try again.");
      api.commit(next, false, cover ? "Cover a moving thing" : "Follow a moving thing");
      if (cover) setSelectedId(id);
      // Out over the picture's edge, a blur goes along; anywhere else it only guesses.
      const shown = seen.flatMap((s) => (s.box ? [{ at: timelineTimeAt(sourceNow, s.t), left: cover && atEdge(s.box) }] : [])).sort((m, n) => m.at - n.at);
      const end = shown[shown.length - 1];
      const lost = [
        shown[0].at > first + 0.5 && !shown[0].left && `before ${formatClock(shown[0].at)}`,
        ...shown.slice(1).map((s, i) => s.at - shown[i].at > 1 && !shown[i].left && `from ${formatClock(shown[i].at)} to ${formatClock(s.at)}`),
        end.at < last - 0.5 && !end.left && `after ${formatClock(end.at)}`,
      ].filter(Boolean);
      if (lost.length) setError(`Craftora couldn't see it ${lost.slice(0, 3).join(" or ")}, so ${cover ? "the blur" : "the clip"} is only a guess there. Check that part.`);
    } catch (err) {
      if (going()) setError(errorText(err));
    } finally {
      if (going()) setFollowing(null);
    }
  };
  // Split screen (lib/splitScreen.ts): the one under the playhead, and the empty box whose list of videos is open.
  const splitNow = imageMode ? undefined : splitAt(project, playback.time);
  /** Its boxes, as shares of the frame. */
  const splitShares = () => {
    const { width: W, height: H } = frameOf(effective);
    return splitNow ? splitBoxes(splitNow.cell.layout, W, H, splitNow.cell.gap).map((b) => ({ left: b.left / W, top: b.top / H, width: b.width / W, height: b.height / H })) : [];
  };
  const [boxMenu, setBoxMenu] = useState<{ box: number; x: number; y: number } | null>(null);
  /** The own shapes of split screen `id`'s videos, waiting at most `wait` ms for them. */
  const splitShapes = async (p: Project, id: string, wait: number) =>
    Object.fromEntries(
      await Promise.all(
        p.clips
          .filter((c) => c.cell?.id === id)
          .map(async (c) => {
            const media = p.media.find((m) => m.id === c.mediaId);
            return [c.mediaId!, media && (await pictureShape(media, c.id, wait))] as const;
          }),
      ),
    );
  /** Changes split screen `id` and lays it out again: one undo step (`name`), or in the open one (`live`: a drag). */
  const changeSplit = async (id: string, change: (p: Project) => Project, live = false, name = "Split screen") => {
    const shapes = await splitShapes(change(projectRef.current), id, 400);
    const { width: W, height: H } = frameOf(effective);
    api.commit(laySplit(change(projectRef.current), id, W, H, shapes, true), live, name);
  };
  const fillBox = (box: number, mediaId: string, at = playback.time) => {
    if (!splitNow) return;
    const clipId = crypto.randomUUID();
    void changeSplit(splitNow.cell.id, (p) => addToBox(p, at, box, mediaId, clipId)).then(() => setSelectedId(clipId));
  };
  /** Behind the video → Picture: one from this PC, in the project's media too. One undo step. */
  const pickBehind = async (clipId: string) => {
    try {
      const path = await pickPicture();
      if (!path) return;
      const source = await openLocal(path);
      const had = projectRef.current.media.find((m) => m.source.local && m.source.image && !m.missing && m.source.url === source.url);
      const item = had ?? mediaFromSource(source);
      const next = had ? projectRef.current : applyEdit(projectRef.current, { type: "importMedia", item });
      api.commit(applyEdit(next, { type: "updateClip", clipId, patch: { behind: { kind: "picture", mediaId: item.id } } }), false, "Behind the video");
      if (!had) prepare(item.id, source);
    } catch (err) {
      setError(errorText(err));
    }
  };
  /** + in an empty box → Import: a video or picture from this PC straight into it. */
  const importIntoBox = async (box: number) => {
    const at = playback.time;
    const [path] = await pickMediaFiles();
    if (!path) return;
    try {
      const item = importSource(await openLocal(path), false);
      if (!item.hasVideo) return setError("That file has no picture. Pick a video or a photo for the box.");
      // `changeSplit` works from the project as last drawn: before that has the new file, it would save over it.
      for (let i = 0; i < 100 && !projectRef.current.media.some((m) => m.id === item.id); i++) await new Promise((next) => window.setTimeout(next, 20));
      fillBox(box, item.id, at);
    } catch (err) {
      setError(errorText(err));
    }
  };
  // Another frame shape (Ratio), a replaced file or a turned clip: its split screen is laid out again, in the same undo
  // step. A video whose own shape wasn't known in time (a slow link) is placed here once it is.
  useEffect(() => {
    if (imageMode) return;
    const { width: W, height: H } = frameOf(effective);
    const stale = [...new Set(project.clips.flatMap((c) => (c.cell && c.cell.fits !== fitsOf(c, W, H) ? [c.cell.id] : [])))];
    if (!stale.length) return;
    let off = false;
    void Promise.all(stale.map((id) => splitShapes(project, id, 10_000))).then((shapes) => {
      if (!off) api.commit(stale.reduce((p, id, i) => laySplit(p, id, W, H, shapes[i]), projectRef.current), true);
    });
    return () => {
      off = true;
    };
  }, [project, effective, imageMode]);
  /** Every caption as exported, as an .srt file the user saves (for YouTube and video players). */
  const saveCaptionsFile = async () => {
    const lines = timelineCaptions(project);
    if (lines.length === 0) {
      setError("There are no captions on the timeline to save.");
      return;
    }
    try {
      await saveSrt(lines, projectName(project));
    } catch (err) {
      setError(errorText(err));
    }
  };
  /** Brings in an .srt, .vtt or .lrc file (timed in the media's own seconds) for the selected clip, or the only video/sound on the timeline. */
  /** The video captions go to: the selected clip's, else the only one on the timeline. */
  const captionTarget = () => {
    const canCaption = (m?: MediaItem) => Boolean(m && (m.hasAudio || m.hasVideo) && !m.source.image);
    const selectedMedia = selected?.mediaId ? project.media.find((m) => m.id === selected.mediaId) : undefined;
    const onTimeline = project.media.filter((m) => canCaption(m) && project.clips.some((c) => c.mediaId === m.id));
    return canCaption(selectedMedia) ? selectedMedia : onTimeline.length === 1 ? onTimeline[0] : undefined;
  };
  const siteCaptions = inDesktopApp ? captionTarget()?.source.captionTracks : undefined;
  /** Loads one of the website's caption tracks as the target video's captions (in place of any it had); the track in use again takes them off. */
  const loadSiteCaptions = async (track: { url: string; label: string }) => {
    const target = captionTarget();
    if (!target) return;
    setError(null);
    if (target.captions?.url === track.url) {
      api.refreshMedia(target.id, { captions: undefined });
      return;
    }
    try {
      const { link } = target.source;
      let url = track.url;
      let lines: Caption[];
      try {
        lines = await loadCaptions(url, link ?? target.source.url);
      } catch (err) {
        // A downloaded link's caption addresses can have run out since: the link is read again for new ones, once.
        const fresh = link ? await fetchMedia(link) : undefined;
        const again = fresh?.captionTracks?.find((t) => t.label === track.label);
        if (!fresh || !again) throw err;
        api.refreshMedia(target.id, { source: { ...target.source, captions: fresh.captions, captionTracks: fresh.captionTracks } });
        url = again.url;
        lines = await loadCaptions(url, link!);
      }
      if (!lines.length) {
        setError(`“${track.label}” has no lines in it. Try another track.`);
        return;
      }
      api.refreshMedia(target.id, { captions: { label: track.label, lines, url } });
      if (!showCaptions) toggleCaptions();
    } catch (err) {
      setError(errorText(err));
    }
  };
  /** `dropped`: caption files dropped on the window; the first is used. */
  const openCaptions = async (dropped?: string[]) => {
    if (!dropped) setError(null);
    if (projectRef.current.image) return addError("The Image editor doesn't take captions.");
    const target = captionTarget();
    if (!target)
      return addError(
        projectRef.current.clips.some((c) => c.mediaId) ? "Select the clip these captions belong to." : "Put the video on the timeline first, then add its captions.",
      );
    try {
      const opened = await openCaptionsFile(dropped?.[0]);
      if (!opened) return;
      api.refreshMedia(target.id, { captions: { label: opened.name, lines: opened.lines } });
      // Switched off earlier, they'd come in and nothing would show.
      if (!showCaptions) toggleCaptions();
      // Dropped: shown where they are.
      if (dropped) {
        setView("editor");
        setRightTab("captions");
      }
      if (dropped && dropped.length > 1) addError(`A video takes one captions file: used “${opened.name}”.`);
    } catch (err) {
      addError(dropped ? `${dropped[0].split(/[\\/]/).pop()}: ${errorText(err)}` : errorText(err));
    }
  };
  const captionsRef = useRef(openCaptions);
  captionsRef.current = openCaptions;
  const takeSnapshot = async (plain: () => Promise<Uint8Array | null>) => {
    setError(null);
    try {
      if (inDesktopApp) {
        // A frame of the export, so it has everything the preview shows. Planned as a GIF, which is always drawn, never
        // copied from the file.
        const plan = planExport(toExport, { ...settings, output: "video", videoContainer: "gif" });
        if (plan.kind === "empty") throw new Error(plan.reason);
        if (plan.kind !== "render") return;
        const { spec, at } = specAt({ ...plan.spec, id: crypto.randomUUID() }, playback.time);
        importSource(await openLocal(await snapshot(spec, at, projectName(project))), false);
      } else {
        const bytes = await plain();
        if (!bytes) return;
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
        importSource(
          {
            url,
            title: `${projectName(project)}_snapshot`,
            uploader: "Snapshot",
            duration: 86400,
            local: true,
            previewUrl: url,
            previewHasAudio: false,
            image: true,
            thumbnail: url,
            streams: [{ id: "local:image", kind: "video", label: "Image", detail: "PNG", sizeMb: bytes.byteLength / 1_000_000 }],
          },
          false,
        );
      }
    } catch (err) {
      setError(errorText(err));
    }
  };
  const remove = () => {
    if (!selectedId) return;
    // With its transition picked, that's what goes, not the clip it leads into.
    if (transitionClip && !picks.length) {
      api.edit({ type: "setTransition", clipId: transitionClip.id, transition: null });
      return setSelectedTransition(null);
    }
    // Several layers or clips picked: all of them, one undo step. After the strokes being saved, so Undo brings those back too.
    saves.step(() => {
      if (picks.length) api.commit(picks.reduce((p, clipId) => applyEdit(p, { type: "deleteClip", clipId }), projectRef.current), false);
      else api.edit({ type: "deleteClip", clipId: selectedId });
      setSelectedId(null);
    });
  };
  /**
   * Image editor: an empty (see-through) layer the picture's size, picked; its clip id. One undo step. `made`: with the
   * pixels in that file instead, just above layer `above`, on the project as `change` leaves it, as History step `step`.
   */
  const newPaintLayer = async (made?: { path: string; step: string; above?: Clip; change?: (p: Project) => Project }) => {
    const { width, height } = projectRef.current.image ?? NO_IMAGE;
    // Not a page canvas's `toBlob`: it waits for an idle page (seconds, right after a stroke).
    const blank = new OffscreenCanvas(width, height);
    blank.getContext("2d");
    const source = made ? (await openLayerSource(made.path)).source : await openLocal(await savePicture(await blank.convertToBlob({ type: "image/png" })));
    const taken = new Set(projectRef.current.clips.map((c) => c.name));
    let n = 1;
    while (taken.has(`Layer ${n}`)) n++;
    const item = { ...mediaFromSource(source), name: `Layer ${n}` };
    const clipId = crypto.randomUUID();
    // One step, named for History (a checkpoint's step is named by its first change: Import media).
    let next = applyEdit(made?.change?.(projectRef.current) ?? projectRef.current, { type: "importMedia", item });
    next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at: 0, over: (made?.above ?? selected)?.id });
    next = applyEdit(next, { type: "updateClip", clipId, patch: { name: item.name } });
    flushSync(() => {
      api.commit(next, false, made?.step ?? "New layer");
      setSelectedId(clipId);
    });
    return clipId;
  };
  const addPaintLayer = () => void newPaintLayer().catch((err) => setError(`Couldn't add a layer: ${errorText(err)}`));
  /**
   * Merge down / Merge layers / Merge visible / Flatten image: the layers `ids` drawn as the picture draws them (masks,
   * styles and adjustment layers baked in, see-through around them unless it's Flatten; lib/merge.ts) into one photo layer
   * named `name`, in the lowest one's place and group (several picked: the top one's); the others go. One undo step. Text
   * and shapes become pixels.
   */
  const mergeLayers = async (ids: string[], name: string, step: string): Promise<void> => {
    const p = projectRef.current;
    const image = p.image;
    const asked = step === "Flatten image" ? { layers: layersOf(p), base: undefined } : mergePlan(p, ids);
    if (!image || !asked?.layers.length) return;
    const { picture, blend, plan } = "blend" in asked ? await mergedPicture(p, asked) : { picture: await composeCanvas(p, image), blend: undefined, plan: asked };
    const { source } = await saveLayerSource(await pngOf(picture));
    picture.width = 0;
    // Something was changed meanwhile: again, with that in it.
    const now = projectRef.current;
    if (now.clips !== p.clips || now.tracks !== p.tracks || now.image !== image) return mergeLayers(ids, name, step);
    const { track } = plan.layers[step === "Merge layers" ? 0 : plan.layers.length - 1];
    const item = { ...mediaFromSource(source), name };
    const clipId = crypto.randomUUID();
    let next = applyEdit(now, { type: "importMedia", item });
    for (const { clip } of plan.layers) next = applyEdit(next, { type: "deleteClip", clipId: clip.id });
    next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, trackId: track.id, at: 0 });
    // On that track even when it's locked (`addClip` would pick another).
    const merged: Partial<Clip> = { name, trackId: track.id, blend, clipped: plan.base && true };
    next = { ...next, clips: next.clips.map((c) => (c.id === clipId ? { ...c, ...merged } : c)) };
    flushSync(() => {
      api.commit(next, false, step);
      setSelectedId(clipId);
    });
  };
  const runMerge = (ids: string[], name: string, step: string) =>
    saves.step(async () => {
      setMerging(true);
      await mergeLayers(ids, name, step).catch((err) => setError(`Couldn't merge the layers: ${errorText(err)}`));
      setMerging(false);
    });
  /** Saves a layer PNG to disk, opens it as a local source, and pre-decodes it before swapping. */
  const saveLayerSource = async (png: Blob) => openLayerSource(await savePicture(png));
  const openLayerSource = async (path: string) => {
    const source = await openLocal(path);
    // Loaded before the swap, so the layer never shows its old pixels in between.
    const img = new Image();
    img.src = source.previewUrl;
    await img.decode().catch(() => {});
    return { path, source, width: img.naturalWidth, height: img.naturalHeight };
  };
  /** A painted layer's pixels become its photo, with `room` added round it if painted past its edges (one undo step); the new file's path. */
  const paintLayer = async (clipId: string, png: Blob, tool?: PaintTool, room?: Room) => {
    const { path, source } = await saveLayerSource(png);
    const { width, height } = projectRef.current.image ?? NO_IMAGE;
    const clip = room && projectRef.current.clips.find((c) => c.id === clipId);
    // In the project before the path is handed back: a stroke pressed right then would start from the old photo.
    flushSync(() => api.edit({ type: "paint", clipId, place: clip && withRoom(clip, room, width, height), source, newMediaId: crypto.randomUUID(), by: tool && (mends(tool) || copies(tool) || retouches(tool)) ? tool : undefined }));
    return path;
  };
  /** A layer's photo's own size (the picture's for text and shapes). */
  const photoSizeOf = async (clip: Clip, W: number, H: number) => {
    if (clip.mediaId) {
      const shown = document.querySelector<HTMLImageElement>(`[data-clip="${CSS.escape(clip.id)}"] img`);
      if (shown?.naturalWidth && shown.naturalHeight) return { width: shown.naturalWidth, height: shown.naturalHeight };
      const media = projectRef.current.media.find((m) => m.id === clip.mediaId);
      if (media?.source.previewUrl) {
        const img = new Image();
        img.src = media.source.previewUrl;
        await img.decode().catch(() => {});
        if (img.naturalWidth && img.naturalHeight) return { width: img.naturalWidth, height: img.naturalHeight };
      }
    }
    return { width: W, height: H };
  };
  /** Its width / height. */
  const photoAspectOf = async (clip: Clip, W: number, H: number) => {
    const { width, height } = await photoSizeOf(clip, W, H);
    return width / height;
  };
  // The targeted mask's layer width in picture pixels: Feather shows in pixels (MaskPanel) but is kept as a share of it.
  const [maskLayerWidth, setMaskLayerWidth] = useState<number | null>(null);
  const maskTarget = imageMode && selected && maskEdit === selected.id ? selected : null;
  useEffect(() => {
    const image = projectRef.current.image;
    if (!maskTarget || !image) {
      setMaskLayerWidth(null);
      return;
    }
    let live = true;
    void photoAspectOf(maskTarget, image.width, image.height).then((aspect) => {
      if (live) setMaskLayerWidth(clipMaskBox(maskTarget, image.width, image.height, aspect).width);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskTarget?.id, maskTarget?.size, maskTarget?.aspect, maskTarget?.mediaId, project.image?.width, project.image?.height]);
  /**
   * Adds a mask sized to `clip`'s box in image pixels, and targets it for editing: reveal all or hide all, or from the
   * selection (`"selection"` shows it, `"outside"` hides it).
   */
  const addLayerMask = async (clip: Clip, fill: "white" | "black" | "selection" | "outside") => {
    const { width: W, height: H } = projectRef.current.image ?? NO_IMAGE;
    if (!W || !H) return;
    const box = clipMaskBox(clip, W, H, await photoAspectOf(clip, W, H));
    const sel = selectionRef.current;
    const mask = fill === "white" || fill === "black" || !sel ? blankMask(box.width, box.height, fill === "black" ? "black" : "white") : selectionMask(fill === "outside" ? invertSelection(sel) : sel, W, H, box);
    api.edit({ type: "setMask", clipId: clip.id, mask });
    setMaskEdit(clip.id);
  };
  /**
   * Layer > New adjustment layer: just above the picked layer (else on top), named "Curves 2" and so on, with a mask
   * that shows it everywhere (or only in the selection), picked and its mask targeted, its settings open.
   */
  const addAdjustment = (kind: AdjustmentKind) => {
    const image = projectRef.current.image;
    if (!image) return;
    const { width: W, height: H } = image;
    const clipId = crypto.randomUUID();
    const count = projectRef.current.clips.filter((c) => c.adjustment?.kind === kind).length;
    const sel = selectionRef.current;
    const mask = sel ? selectionMask(sel, W, H, { left: 0, top: 0, width: W, height: H }) : blankMask(W, H, "white");
    api.checkpoint();
    api.editLive({ type: "addAdjustment", clipId, adjustment: ADJUSTMENT_KINDS.find((k) => k.kind === kind)!.start, name: `${adjustmentLabel(kind)} ${count + 1}`, above: selectedId ?? undefined });
    api.editLive({ type: "setMask", clipId, mask });
    setSelectedId(clipId);
    setMaskEdit(clipId);
    setRightTab("adjust");
  };
  /** A new selection shape joined to the current one by `mode`, softened by the options bar's Feather. */
  const addShape = (shape: Selection, mode: SelectMode) => {
    const { feather } = selectSettingsRef.current;
    changeSelection(combine(selectionRef.current, feather > 0 ? featherSelection(shape, feather, (projectRef.current.image ?? NO_IMAGE).width) : shape, mode));
  };
  /** Magic wand: the colour under `p` (picture px) in the whole picture as it looks. */
  const wand = async (p: [number, number], mode: SelectMode) => {
    await saves.done();
    const image = projectRef.current.image;
    if (!image) return;
    const { width: W, height: H } = image;
    const grid = gridOf(W, H);
    const canvas = await composeCanvas(projectRef.current, grid);
    if (projectRef.current.image?.width !== W || projectRef.current.image.height !== H) return;
    const rgba = canvas.getContext("2d")!.getImageData(0, 0, grid.width, grid.height).data;
    const { tolerance, contiguous } = selectSettingsRef.current;
    addShape(wandSelection(rgba, grid.width, grid.height, p[0], p[1], W, H, tolerance, contiguous), mode);
  };
  /** Keeps what `ctx` draws next to `clip`'s box (its crop window, turned by its angle), the picture scaled by `k`. */
  const clipToLayer = (ctx: CanvasRenderingContext2D, clip: Clip, natural: { width: number; height: number }, W: number, H: number, k: [number, number]) => {
    const box = layerBox(clip, natural.width / natural.height, W, H);
    ctx.setTransform(k[0], 0, 0, k[1], 0, 0);
    ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
    ctx.rotate(((clip.angle ?? 0) * Math.PI) / 180);
    ctx.beginPath();
    ctx.rect(-box.width / 2, -box.height / 2, box.width, box.height);
    ctx.clip();
  };
  /** Select subject: the picked photo's subject (Remove background's model, on this PC), as the selection. */
  const selectSubject = async () => {
    const clip = selected;
    const media = project.media.find((m) => m.id === clip?.mediaId);
    if (!clip || !media?.source.image || !media.source.local || !inDesktopApp) return setError("Pick a photo layer to select its subject.");
    setSelectNote("Finding the subject…");
    try {
      const img = await photo(await removeBackground((await painted(clip)).path, (text) => setSelectNote(text.replace("Removing the background", "Finding the subject"))));
      // Still the same picture and layer (it takes a while: the editor may have changed meanwhile).
      const current = projectRef.current.clips.find((c) => c.id === clip.id);
      if (!current || !projectRef.current.image) return;
      const { width: W, height: H } = projectRef.current.image;
      const grid = gridOf(W, H);
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [grid.width, grid.height];
      const ctx = canvas.getContext("2d")!;
      const natural = { width: img.naturalWidth, height: img.naturalHeight };
      clipToLayer(ctx, current, natural, W, H, [grid.width / W, grid.height / H]);
      const m = multiply([grid.width / W, 0, 0, grid.height / H, 0, 0], photoToImage(current, natural, W, H, current.effect === "mirror"));
      ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0);
      addShape(selectionFromAlpha(ctx.getImageData(0, 0, grid.width, grid.height).data, grid.width, grid.height), selectSettingsRef.current.mode);
    } finally {
      setSelectNote("");
    }
  };
  /** A layer's own pixels where it is in the picture, its mask and effects in them (not its opacity, blend mode and style). */
  const layerPixels = (clip: Clip) => {
    const p = projectRef.current;
    const plain = { ...clip, opacity: undefined, fillOpacity: undefined, blend: undefined, style: undefined, clipped: undefined };
    return composeCanvas({ ...p, clips: [plain] }, { ...(p.image ?? NO_IMAGE), transparent: true });
  };
  /**
   * What Delete, Fill and Cut change: the picked layer's mask while it's being edited, else the picked photo or painted
   * layer's pixels, each with the selection over them (`keep`). Null when there is none.
   */
  const selectionTarget = async (sel: Selection) => {
    const clip = selected;
    if (!clip) return null;
    const { width: W, height: H } = projectRef.current.image ?? NO_IMAGE;
    const canvasOf = (img: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      return canvas;
    };
    const track = project.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked || track?.hidden) return null;
    if (editingMask && clip.mask) {
      // A data URL, not a file (`photo` reads files through Rust).
      const img = new Image();
      img.src = clip.mask;
      await img.decode();
      const canvas = canvasOf(img);
      const toLayer = maskAffine(clipMaskBox(clip, W, H, await photoAspectOf(clip, W, H)), canvas);
      return { clip, mask: true, canvas, keep: selectionInLayer(sel, W, H, toLayer, canvas.width, canvas.height) };
    }
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!paintsOn(clip) || !media) return null;
    const canvas = canvasOf(await photo(media.source.url));
    const toLayer = invert(photoToImage(clip, canvas, W, H, clip.effect === "mirror"));
    return { clip, mask: false, canvas, keep: selectionInLayer(sel, W, H, toLayer, canvas.width, canvas.height) };
  };
  /**
   * With a selection: Edit → Clear / Fill, Copy / Cut (Ctrl+C / Ctrl+X, into `kept`) and Layer via copy / cut (Ctrl+J /
   * Ctrl+Shift+J), on the picked layer's pixels (or its mask while editing it: Clear hides, Fill paints the colour's
   * grey). One undo step.
   */
  const selectionEdit = async (op: "clear" | "fg" | "bg" | "copy" | "cut" | "viaCopy" | "viaCut", sel: Selection, colours: PaintColours, kept?: { path?: string }) => {
    const { width: W, height: H } = projectRef.current.image ?? NO_IMAGE;
    const takes = op === "copy" || op === "cut" || op === "viaCopy" || op === "viaCut";
    let taken = "";
    // A text or shape layer that's cut from: what's left of it, as pixels.
    let left: HTMLCanvasElement | undefined;
    if (takes) {
      const track = project.tracks.find((t) => t.id === selected?.trackId);
      if (!selected || isAdjustment(selected) || track?.hidden) return setError("Pick a photo, text or shape layer that isn't hidden.");
      if (editingMask) return setError("Switch off mask editing to copy pixels.");
      if (track?.locked && (op === "cut" || op === "viaCut")) return setError("This layer is locked. Unlock it in Layers to cut from it.");
      const all = await layerPixels(selected);
      const inside = selectionInLayer(sel, W, H, [1, 0, 0, 1, 0, 0], W, H);
      if (!paintsOn(selected)) {
        left = document.createElement("canvas");
        [left.width, left.height] = [W, H];
        const lctx = left.getContext("2d")!;
        lctx.drawImage(all, 0, 0);
        lctx.globalCompositeOperation = "destination-out";
        lctx.drawImage(inside, 0, 0);
      }
      keepTo(all, inside);
      const box = selectionBounds(sel, W, H)!;
      const { data } = all.getContext("2d")!.getImageData(box.left, box.top, Math.ceil(box.width), Math.ceil(box.height));
      let filled = 3;
      while (filled < data.length && !data[filled]) filled += 4;
      if (filled >= data.length) return setError("This layer has nothing inside the selection.");
      taken = await savePicture(await pngOf(all));
      if (kept) kept.path = taken;
      if (op === "copy") return;
      if (op === "viaCopy") return void (await newPaintLayer({ path: taken, step: "Layer via copy", above: selected }));
    }
    const step = op === "clear" ? "Clear" : op === "cut" ? "Cut" : op === "viaCut" ? "Layer via cut" : "Fill";
    /** `change` as the step, with the cut pixels' own layer for Layer via cut. */
    const finish = async (change: (p: Project) => Project) => {
      if (op === "viaCut") await newPaintLayer({ path: taken, step, above: selected!, change });
      else flushSync(() => api.commit(change(projectRef.current), false, step));
    };
    if (left && selected) {
      const { source } = await saveLayerSource(await pngOf(left));
      const { id, trackId, name = layerName(selected, project), opacity, fillOpacity, blend, style, clipped } = selected;
      const item = { ...mediaFromSource(source), name };
      return finish((p) => {
        const made = applyEdit(applyEdit(p, { type: "importMedia", item }), { type: "addClip", clipId: "made", mediaId: item.id, at: 0 });
        const flat = { ...made.clips.find((c) => c.id === "made")!, id, trackId, name, opacity, fillOpacity, blend, style, clipped };
        return { ...made, clips: p.clips.map((c) => (c.id === id ? flat : c)) };
      });
    }
    const target = await selectionTarget(sel);
    if (!target) return setError("Pick a photo or painted layer that isn't locked or hidden.");
    const { clip, mask, canvas, keep } = target;
    const ctx = canvas.getContext("2d")!;
    if (op === "clear" || takes) {
      if (mask) {
        const black = document.createElement("canvas");
        [black.width, black.height] = [canvas.width, canvas.height];
        const b = black.getContext("2d")!;
        b.fillStyle = "#000000";
        b.fillRect(0, 0, black.width, black.height);
        ctx.drawImage(keepTo(black, keep), 0, 0);
      } else {
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(keep, 0, 0);
        ctx.globalCompositeOperation = "source-over";
      }
    } else {
      const colour = op === "fg" ? colours.fg : colours.bg;
      const paint = document.createElement("canvas");
      [paint.width, paint.height] = [canvas.width, canvas.height];
      const p = paint.getContext("2d")!;
      p.fillStyle = mask ? greyHex(colour) : colour;
      p.fillRect(0, 0, paint.width, paint.height);
      ctx.drawImage(keepTo(paint, keep), 0, 0);
    }
    if (mask) {
      const url = canvas.toDataURL("image/png");
      return finish((p) => applyEdit(p, { type: "setMask", clipId: clip.id, mask: url }));
    }
    const { source } = await saveLayerSource(await pngOf(canvas));
    const newMediaId = crypto.randomUUID();
    return finish((p) => applyEdit(p, { type: "paint", clipId: clip.id, source, newMediaId }));
  };
  const selectionEditNow = useRef(selectionEdit);
  selectionEditNow.current = selectionEdit;
  /** After the strokes still being saved, on the layer as they leave it, with the selection and colours as they are now. */
  const runSelectionEdit = (op: Parameters<typeof selectionEdit>[0]) => {
    const sel = selectionRef.current;
    if (!sel) return;
    const before = copiedPixels.current;
    const kept: { path?: string } | undefined = op === "copy" || op === "cut" ? {} : undefined;
    if (kept) {
      copiedPixels.current = kept;
      setCanPaste(true);
    }
    saves.step(async () => {
      await selectionEditNow.current(op, sel, paintColours, kept).catch((err) => setError(`Couldn't change the pixels: ${errorText(err)}`));
      if (kept && !kept.path && copiedPixels.current === kept) copiedPixels.current = before;
    });
  };
  /**
   * Stickers tool: picture `png` (or a file Craftora keeps) as a new layer named `name` in the middle, `share` of the
   * picture's width across, picked. One undo step.
   */
  const addStickerLayer = async (png: Blob | string, name: string, share: number) => {
    const image = projectRef.current.image;
    if (!image) return;
    const source = await openLocal(typeof png === "string" ? png : await savePicture(png));
    const shown = new Image();
    shown.src = source.previewUrl;
    await shown.decode();
    const aspect = shown.naturalHeight / shown.naturalWidth;
    const item = { ...mediaFromSource(source), name };
    const clipId = crypto.randomUUID();
    let next = applyEdit(projectRef.current, { type: "importMedia", item });
    next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at: 0, over: selectedId ?? undefined });
    // A picture's size 1 fits the frame.
    const fit = Math.min(image.width, image.height / aspect);
    next = applyEdit(next, { type: "updateClip", clipId, patch: { name, size: (share * image.width) / fit, x: 0.5, y: 0.5 } });
    api.commit(next, false, `Add ${name}`);
    setSelectedId(clipId);
    setLayerPicks([]);
  };
  /** The video editor's: sticker `path` over the video at the playhead, picked. One undo step. */
  const addVideoSticker = async (path: string) => {
    const at = playback.time;
    const source = await openLocal(path);
    const shown = await photo(source.url);
    const aspect = shown.naturalHeight / shown.naturalWidth;
    // The same one again: its picture is in the project already.
    const had = projectRef.current.media.find((m) => m.source.url === source.url);
    const item = had ?? { ...mediaFromSource(source), name: "Sticker" };
    const clipId = crypto.randomUUID();
    let next = had ? projectRef.current : applyEdit(projectRef.current, { type: "importMedia", item });
    next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at, above: true });
    const frame = frameOf(effective);
    next = applyEdit(next, { type: "updateClip", clipId, patch: { size: (0.3 * frame.width) / Math.min(frame.width, frame.height / aspect), x: 0.5, y: 0.5 } });
    api.commit(next, false, "Add sticker");
    setSelectedId(clipId);
  };
  const stickerFailed = (err: unknown) => setError(`Couldn't add the sticker: ${errorText(err)}`);
  /** Stickers > Import: the picked photo cut out (Remove background's model, on this PC) with a white edge, kept and added. */
  const stickerPhoto = imageMode && inDesktopApp ? project.media.find((m) => m.id === selected?.mediaId && m.source.image && m.source.local) : undefined;
  const makeSticker = async () => {
    if (!stickerPhoto || !selected) return;
    const group = openGroup("stickers");
    const img = await photo(await removeBackground((await painted(selected)).path, setStickerNote));
    setStickerNote("Adding the white edge…");
    const path = await savePicture(await stickerEdge(img));
    setMyStickers((list) => [...list, path]);
    if (group) changeGroups("stickers", (list) => putInGroup(list, [path], group));
    await addStickerLayer(path, "Sticker", 0.4);
  };
  /**
   * The user's own pictures `paths` (picked, or dropped on the group) as stickers or frames: a copy Craftora keeps, so
   * they stay when the files go.
   */
  const keepPictures = async (kind: "stickers" | "frames", paths: string[]) => {
    const group = openGroup(kind);
    const kept: string[] = [];
    const failed: string[] = [];
    for (const path of paths) {
      try {
        const { url } = await openLocal(path);
        const img = await photo(url).catch(() => {
          throw new Error("Craftora can't read this picture. It may be damaged.");
        });
        // A sticker this big is sharp on any picture; a frame covers the whole of one.
        const k = Math.min(1, (kind === "stickers" ? 2048 : 6000) / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        [c.width, c.height] = [Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k))];
        const g = c.getContext("2d")!;
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, c.width, c.height);
        if (kind === "frames" && g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] > 127)
          throw new Error("it has no see-through middle, so it would cover your picture.");
        kept.push(await savePicture(await pngOf(c)));
        c.width = 0;
      } catch (err) {
        failed.push(`${path.split(/[\\/]/).pop()}: ${errorText(err)}`);
      }
    }
    (kind === "stickers" ? setMyStickers : setMyFrames)((list) => [...list, ...kept.filter((p, i) => !list.includes(p) && kept.indexOf(p) === i)]);
    if (group && kept.length) changeGroups(kind, (list) => putInGroup(list, [...new Set(kept)], group));
    if (failed.length) throw new Error(failed.join("  "));
  };
  const forgetPicture = (kind: "stickers" | "frames", path: string) => {
    (kind === "stickers" ? setMyStickers : setMyFrames)((list) => list.filter((p) => p !== path));
    // Out of its group too: Craftora keeps every file its settings name.
    changeGroups(kind, (list) => putInGroup(list, [path]));
  };
  const importPictures = (kind: "stickers" | "frames", paths?: string[]) => {
    if (!paths) setError(null);
    void (async () => keepPictures(kind, paths ?? (await pickMediaFiles(true))))().catch((err) => addError(`Couldn't add ${errorText(err)}`));
  };
  const importPicturesRef = useRef(importPictures);
  importPicturesRef.current = importPictures;
  /**
   * Edit > Make brush from selection (Photoshop's Define Brush Preset): what shows inside the selection becomes a brush
   * tip (dark paints), kept under My brushes and picked, with the Brush.
   */
  const brushFromSelection = async () => {
    const sel = selectionRef.current;
    await saves.done();
    const p = projectRef.current;
    const box = sel && p.image ? selectionBounds(sel, p.image.width, p.image.height) : null;
    if (!sel || !p.image || !box) return;
    const { width: W, height: H } = p.image;
    const shown = await composeCanvas(p, { width: W, height: H });
    const [x, y, w, h] = [Math.floor(box.left), Math.floor(box.top), Math.max(1, Math.ceil(box.width)), Math.max(1, Math.ceil(box.height))];
    const cut = document.createElement("canvas");
    [cut.width, cut.height] = [w, h];
    const ctx = cut.getContext("2d")!;
    ctx.drawImage(shown, x, y, w, h, 0, 0, w, h);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(selectionCanvas(sel), -x, -y, W, H);
    const made = keepPictureBrush(pictureTipCode(cut, w, h), Math.max(w, h));
    setPaintSettings((s) => ({ ...s, brush: { size: made.size, hardness: made.hardness, opacity: made.opacity, flow: made.flow, preset: made.id, tip: made.tip } }));
    setImageTool("brush");
  };
  /** Select → Modify: Feather, Expand or Contract the selection by `by` picture px. */
  const modifySelection = (kind: "feather" | "expand" | "contract", by: number) => {
    const sel = selectionRef.current;
    const { width: W } = projectRef.current.image ?? NO_IMAGE;
    if (sel && by > 0) changeSelection(kind === "feather" ? featherSelection(sel, by, W) : expandSelection(sel, kind === "expand" ? by : -by, W));
  };
  /** The selection's keys (photo editors'); true when the key was one of them. */
  const selectionKeys = (e: KeyboardEvent) => {
    const { width: W, height: H } = projectRef.current.image ?? NO_IMAGE;
    const sel = selectionRef.current;
    if (pressed(e, "selectAll")) return changeSelection(selectAll(W, H)), true;
    if (pressed(e, "deselect")) return changeSelection(null), true;
    if (pressed(e, "reselect")) return lastSelection.current && changeSelection(lastSelection.current), true;
    if (pressed(e, "invertSelection")) return sel && changeSelection(invertSelection(sel)), true;
    if (!sel) return false;
    if (pressed(e, "feather")) return setModifying("feather"), true;
    if (pressed(e, "viaCopy")) return runSelectionEdit("viaCopy"), true;
    if (pressed(e, "viaCut")) return runSelectionEdit("viaCut"), true;
    if (pressed(e, "copyLayer")) return runSelectionEdit("copy"), true;
    if (pressed(e, "cutLayer")) return runSelectionEdit("cut"), true;
    if (pressed(e, "fillBackground")) return runSelectionEdit("bg"), true;
    if (pressed(e, "fillForeground")) return runSelectionEdit("fg"), true;
    if (pressed(e, "clearSelection")) return runSelectionEdit("clear"), true;
    return false;
  };
  /** Bakes a photo layer's mask into its pixels at the photo's own size and removes the mask. */
  /** Layer mask > Invert (Ctrl+I with the mask targeted): what it showed it hides, one undo step. */
  /** Changes a layer after the strokes before it, as the line's next step: a stroke made meanwhile waits, so it isn't lost. */
  const afterStrokes = (layer: Clip, change: (clip: Clip) => Promise<void>) =>
    new Promise<void>((resolve, reject) => saves.step(() => change(projectRef.current.clips.find((c) => c.id === layer.id) ?? layer).then(resolve, reject)));
  const invertLayerMask = (layer: Clip) =>
    afterStrokes(layer, async (clip) => {
      if (clip.mask) api.edit({ type: "setMask", clipId: clip.id, mask: await invertedMask(clip.mask) });
    });
  const applyLayerMask = (layer: Clip) => afterStrokes(layer, maskIntoPicture);
  const maskIntoPicture = async (clip: Clip) => {
    const media = projectRef.current.media.find((m) => m.id === clip.mediaId);
    if (!clip.mask || !media?.source.image || !media.source.local || !inDesktopApp) return;
    // With its Density and Feather, as it shows.
    const maskUrl = await usedMask({ ...clip, mask: clip.mask });
    const [img, maskImg] = await Promise.all([
      photo(media.source.url),
      new Promise<HTMLImageElement>((resolve, reject) => {
        const m = new Image();
        m.onload = () => resolve(m);
        m.onerror = () => reject(new Error("Couldn't read the layer mask."));
        m.src = maskUrl;
      }),
    ]);
    const [nw, nh] = [img.naturalWidth, img.naturalHeight];
    const canvas = document.createElement("canvas");
    canvas.width = nw;
    canvas.height = nh;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const alpha = document.createElement("canvas");
    alpha.width = maskImg.width;
    alpha.height = maskImg.height;
    const actx = alpha.getContext("2d")!;
    actx.drawImage(maskImg, 0, 0);
    const data = actx.getImageData(0, 0, alpha.width, alpha.height);
    lumaToAlpha(data.data);
    actx.putImageData(data, 0, 0);
    const { width: W, height: H } = projectRef.current.image ?? { width: nw, height: nh };
    const box = layerBox(clip, nw / nh, W, H);
    // Map the mask from the upright layer box back into the photo's own pixel coordinates.
    const inv = invert(photoToImage({ ...clip, angle: 0 }, { width: nw, height: nh }, W, H, false));
    ctx.save();
    ctx.setTransform(inv[0], inv[1], inv[2], inv[3], inv[4], inv[5]);
    ctx.globalCompositeOperation = "destination-in";
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(alpha, box.left, box.top, box.width, box.height);
    ctx.restore();
    const { source } = await saveLayerSource(await pngOf(canvas));
    api.edit({ type: "applyMask", clipId: clip.id, source, newMediaId: crypto.randomUUID() });
  };
  /** Updates a photo's or a shape's `mirror` / `rotate` (a video clip's `crop`) and redraws its mask in the same undo step when it has one. */
  const updatePhotoClip = (clip: Clip, patchFor: (c: Clip) => ClipPatch) => {
    const imgSize = projectRef.current.image;
    if (!clip.mask || !(clip.mediaId || isShape(clip)) || !imgSize) {
      api.edit({ type: "updateClip", clipId: clip.id, patch: patchFor(clip) });
      return;
    }
    const run = async () => {
      const current = projectRef.current.clips.find((c) => c.id === clip.id);
      const nowSize = projectRef.current.image;
      if (!current || !nowSize) return;
      const patch = patchFor(current);
      if (!current.mask || !(current.mediaId || isShape(current))) {
        api.edit({ type: "updateClip", clipId: current.id, patch });
        return;
      }
      const mask = isShape(current)
        ? patch.mirror === undefined ? current.mask : await mirroredMask(current.mask)
        : await remapMask(current, { ...current, ...patch }, current.mask, await photoSizeOf(current, nowSize.width, nowSize.height), nowSize.width, nowSize.height);
      flushSync(() => {
        api.checkpoint();
        api.editLive({ type: "updateClip", clipId: current.id, patch });
        api.editLive({ type: "setMask", clipId: current.id, mask });
      });
    };
    // After the strokes being saved, or theirs and this one would undo each other.
    saves.step(() => run().catch((err) => setError(`Couldn't update the layer mask: ${errorText(err)}`)));
  };
  /** Turn 90° and the flips of an Image editor layer, a tilted photo's tilt too; every button and menu comes here. */
  const turnLayer = (clip: Clip, how: Turn) =>
    updatePhotoClip(clip, (c) => ({ ...turned(c, how), ...(how !== "turn" && c.angle && { angle: -c.angle }) }));
  /**
   * The crop window's Done in the Image editor: what's left of the photo stays where it was, its mask on the same pixels,
   * then cut to `shape` (an SVG path). A photo that covered the picture takes the picture with it. One undo step.
   */
  const cropLayer = (clipId: string, aspect: number, crop: Crop, straighten?: number, shape?: string) => {
    saves.step(() =>
      (async () => {
        const p = projectRef.current;
        const clip = p.clips.find((c) => c.id === clipId);
        if (!clip || !p.image) return;
        let { width: W, height: H } = p.image;
        const patch = { ...cropInPlace(clip, aspect, W, H, crop), straighten };
        let next = applyEdit(p, { type: "updateClip", clipId, patch });
        const now = () => next.clips.find((c) => c.id === clipId)!;
        if (clip.mask) next = applyEdit(next, { type: "setMask", clipId, mask: await remapMask(clip, now(), clip.mask, await photoSizeOf(clip, W, H), W, H) });
        const same = (["left", "top", "right", "bottom"] as const).every((side) => crop[side] === clip.crop[side]);
        const to = same || clip.angle ? null : croppedPicture(layerBox(clip, aspect, W, H), layerBox(now(), aspect, W, H), W, H);
        if (to && Math.max(to.width, to.height) <= MAX_IMAGE_SIDE) {
          for (const e of await canvasEdits(next, to.width, to.height, [-to.left, -to.top], p.image.background)) next = applyEdit(next, e);
          [W, H] = [to.width, to.height];
        }
        if (shape) {
          const box = clipMaskBox(now(), W, H, aspect);
          next = applyEdit(next, { type: "setMask", clipId, mask: await shapeMask(shape, box.width, box.height, now().mask) });
        }
        flushSync(() => api.commit(next, false, "Crop"));
      })().catch((err) => setError(`Couldn't crop it: ${errorText(err)}`)),
    );
  };
  const resizeBrush = (grow: boolean) => {
    const tool = paintTool && strokes(paintTool) ? paintTool : "brush";
    setPaintSettings((s) => {
      const size = Math.round(Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, grow ? s[tool].size * 1.2 + 1 : s[tool].size / 1.2 - 1)));
      return { ...s, [tool]: { ...s[tool], size } };
    });
  };

  /** The Text tab's font for new text, picked before adding one: one per editor (a picture's may be one a video can't use). */
  const [newTextFonts, setNewTextFonts] = useState<{ image?: TextFont; video?: TextFont }>({ image: NEW_TEXT_FONT, video: NEW_TEXT_FONT });
  const newTextFont = newTextFonts[imageMode ? "image" : "video"];
  const setNewTextFont = (font?: TextFont) => setNewTextFonts((f) => ({ ...f, [imageMode ? "image" : "video"]: font }));
  /** `at`: the Image editor's Text tool, where the picture was clicked (0..1); else a picture's middle. */
  const addText = (size?: number, at?: { x: number; y: number }, wrap?: number) => {
    const clipId = crypto.randomUUID();
    api.checkpoint();
    api.editLive({ type: "addText", clipId, at: playback.time, over: selectedId ?? undefined });
    // A picture's new text goes in the middle (or where it was clicked); a video's at the bottom, like a subtitle.
    if (imageMode && project.image)
      api.editLive({ type: "updateClip", clipId, patch: { x: at?.x ?? POSITIONS.center.x, y: at?.y ?? POSITIONS.center.y, color: inkOn(project.image.background) } });
    if (size) api.editLive({ type: "updateClip", clipId, patch: { size } });
    // The Text tool's box, its lines wrapped to it.
    if (wrap) api.editLive({ type: "updateClip", clipId, patch: { wrap } });
    // The font picked in the Text tab before adding.
    if (newTextFont) api.editLive({ type: "updateClip", clipId, patch: { font: newTextFont } });
    setSelectedId(clipId);
    setView("editor");
  };

  /** Queues `plan`, an export of `source` (the timeline, or one clip of it: Export this clip). */
  /** How Save draws an Image editor picture for `spec` (lib/compose.ts). */
  const pictureOptions = (spec: Omit<RenderSpec, "id">): ComposeOptions => ({
    width: spec.width,
    height: spec.height,
    transparent: spec.transparent,
    // BMP, TIFF and GIF: the page sends a PNG, Rust makes the file (store.rs `converted`).
    type: spec.container === "jpg" ? "image/jpeg" : spec.container === "webp" ? "image/webp" : "image/png",
    quality: spec.imageQuality,
    enhance: effective.imageEnhance,
  });
  /**
   * Export window: the picture's file size, made as Save makes it (AI sharpen left out, so then it's about); null over
   * 16 MP (a second or two each time: the quick guess stays) and for GIF (its colours are picked in Rust).
   */
  const measurePicture = async (): Promise<{ mb: number; exact: boolean } | null> => {
    const plan = planExport(toExport, effective);
    if (plan.kind !== "render" || !project.image) return null;
    const { width, height, container } = plan.spec;
    if (width * height > 16e6 || container === "gif") return null;
    // BMP: 3 bytes a pixel, each row padded to 4 bytes, after a 54-byte header.
    if (container === "bmp") return { mb: (54 + Math.ceil((width * 3) / 4) * 4 * height) / 1e6, exact: true };
    // TIFF: every pixel as it is; 4 bytes when something is see-through.
    if (container === "tiff") return { mb: (width * height * (plan.spec.transparent ? 4 : 3)) / 1e6, exact: false };
    const blob = await composeImage(project, pictureOptions(plan.spec));
    return { mb: blob.size / 1e6, exact: !effective.imageAi };
  };
  /**
   * Export window, a video: its size from real samples, encoded as Fast or Best would on this PC (project.rs
   * `measure_video`), one measuring at a time; a sample measured once isn't measured again. Null keeps the guess (no
   * file on this PC to sample, a GIF).
   */
  const measureVideo = (): Promise<{ mb: number; exact: boolean } | null> => {
    const plan = planExport(toExport, effective);
    if (plan.kind !== "render" || plan.spec.output !== "video" || plan.spec.container === "gif") return Promise.resolve(null);
    const { spec } = plan;
    const { samples, other } = sizeSamples(spec);
    if (!samples.length) return Promise.resolve(null);
    const hdr = Boolean(spec.hdr);
    const keyOf = (s: SizeSample) => JSON.stringify([s.src, s.at, s.image, s.fill, spec.width, spec.height, spec.fps, spec.quality, hdr]);
    const sound = project.clips.some((c) => c.volume > 0 && project.media.find((m) => m.id === c.mediaId)?.hasAudio);
    const run = sizeRuns.current.then(async () => {
      const missing = samples.filter((s, i) => !sizeCache.current.has(keyOf(s)) && samples.findIndex((t) => keyOf(t) === keyOf(s)) === i);
      if (missing.length) {
        const rates = await measureVideoSamples({ samples: missing.map(({ src, at, image, fill }) => ({ src, at, image, fill })), width: spec.width, height: spec.height, fps: spec.fps, quality: spec.quality, hdr });
        missing.forEach((s, i) => sizeCache.current.set(keyOf(s), rates[i] ?? null));
      }
      const mb = videoSizeMb(samples, samples.map((s) => sizeCache.current.get(keyOf(s)) ?? null), other, sound ? projectDuration(toExport) : 0, projectDuration(toExport), spec.fps);
      return mb === null ? null : { mb, exact: false };
    });
    sizeRuns.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  /** `dir`: the folder picked for it in the Export window (the usual export folder when absent). */
  const queueExport = async (plan: ExportPlan, source: Project, dir?: string) => {
    if (plan.kind === "empty") return;
    // A picture's card shows the picture (usually ready already: autosave made it for this project).
    const thumbnail = (source.image && !source.cover && (await composeThumbnail(source))) || coverOf(source);
    const id = crypto.randomUUID();
    // An edited video renders links from whole downloads (or copies in progress), which go on where
    // they were after a pause, and then the editor plays the files instead of streaming the links.
    // An untouched one waits for its copy too: so far only the start of the video is there.
    const inExport = (mediaId: string) => (plan.kind === "render" ? plan.spec.media.some((s) => s.id === mediaId) : plan.spec.local && source.clips.some((c) => c.mediaId === mediaId));
    const copies = queue.jobs.filter((j) => j.record && !j.record.live && j.status !== "finished" && j.status !== "failed" && inExport(j.record.mediaId));
    const links =
      plan.kind === "render"
        ? inPlayOrder(source.media.filter((m) => !m.source.local && !m.source.live && !copies.some((j) => j.record!.mediaId === m.id) && plan.spec.media.some((s) => s.id === m.id)), source.clips)
        : [];
    // Several: they arrive one by one in a folder beside the export's file, numbered as they play.
    const same = (m: MediaItem) => `${m.source.url}\n${wholeFormat(m)}`;
    const videos = [...new Set(links.map(same))];
    const placeOf = (m: MediaItem) => (videos.length > 1 ? { title: `${videos.indexOf(same(m)) + 1} - ${m.name}`, folder: videosFolder(plan.fileName), dir } : undefined);
    // One download per video: one already queued is reused, and the same link added twice (same quality) shares one.
    // (By link only while it's still to finish: a finished one has already handed its file to the media it was for.)
    const sharing = new Map<string, string>();
    const sameLink = (j: Job, m: MediaItem) => j.status !== "finished" && j.prefetch?.url === m.source.url && j.prefetch.format === wholeFormat(m);
    // Downloaded earlier this session (finished): that file, no second download.
    const reused = new Map<string, string>();
    for (const m of links) {
      const queued = queue.jobs.some((j) => j.prefetch && j.status !== "failed" && j.status !== "finished" && (j.prefetch.mediaId === m.id || sameLink(j, m)));
      const path = queued ? undefined : await reuseDownload(m);
      if (path) reused.set(m.id, path);
    }
    const after = [
      ...copies.map((j) => j.id),
      ...links.filter((m) => !reused.has(m.id)).flatMap((m) => {
        const id =
          queue.jobs.find((j) => j.prefetch && j.status !== "failed" && (j.prefetch.mediaId === m.id || sameLink(j, m)))?.id ??
          sharing.get(same(m)) ??
          downloadForEditing(m, true, placeOf(m));
        if (id) sharing.set(same(m), id);
        return id ?? [];
      }),
    ].filter((id, i, all) => all.indexOf(id) === i);
    const job: Job = {
      id,
      title: plan.title,
      summary: plan.summary,
      kind: effective.output,
      status: "waiting",
      progress: 0,
      seconds: source.image ? undefined : projectDuration(source),
      needsEncode: plan.kind === "render",
      sizeMb: plan.sizeMb,
      fileName: plan.fileName,
      command: plan.command,
      spec: inDesktopApp && plan.kind === "simple" ? { ...plan.spec, id, dir } : undefined,
      render:
        inDesktopApp && plan.kind === "render"
          ? { ...plan.spec, id, dir, media: plan.spec.media.map((m) => (reused.has(m.id) ? { ...m, src: reused.get(m.id)!, local: true } : m)) }
          : undefined,
      // The Image editor draws its picture as the preview shows it (lib/compose.ts) once the job starts, so AI sharpen
      // waits for a free slot like any export; Rust only saves it.
      picture:
        inDesktopApp && plan.kind === "render" && source.image
          ? () => composeImage(source, { ...pictureOptions(plan.spec), sharpen: effective.imageAi ? { job: id } : undefined })
          : undefined,
      after: after.length ? after : undefined,
      sources: after.length || undefined,
      thumbnail,
    };
    queue.add(job);
    setFreshId(id);
    setQueuedCount((n) => n + 1);
  };
  const queueNow = useRef<(dir?: string) => Promise<void>>(async () => {});
  queueNow.current = (dir) => queueExport(planExport(toExport, effective), project, dir);
  /** The project as it is once the strokes being saved are in it. */
  const addToQueue = () => {
    const dir = exportFolder ?? undefined;
    return saves.done().then(() => queueNow.current(dir));
  };

  // A clip's right-click menu (and Ctrl+C, Ctrl+X, Ctrl+V).
  const clipboard = useRef<Clip[]>([]);
  // Image editor: the selected pixels copied since (their file, once it's made), pasted instead.
  const copiedPixels = useRef<{ path?: string } | null>(null);
  const [canPaste, setCanPaste] = useState(false);
  /** The clips a command on `clip` is for: every picked one when it's among several on the timeline. */
  const withPicks = (clip: Clip) => (!imageMode && picks.includes(clip.id) ? project.clips.filter((c) => picks.includes(c.id)) : [clip]);
  const copyClip = (clip: Clip) => {
    copiedPixels.current = null;
    clipboard.current = withPicks(clip);
    setCanPaste(true);
    // A layer: with the strokes still being saved in it.
    if (imageMode)
      saves.step(() => {
        const now = projectRef.current.clips.find((c) => c.id === clip.id);
        if (now) clipboard.current = [now];
      });
  };
  /** Copy effects / Paste effects (clip right-click menu): a clip's filter, effect and Adjust. */
  const copiedEffects = useRef<ClipPatch | null>(null);
  const [canPasteEffects, setCanPasteEffects] = useState(false);
  /** Copies of several clips, the first at `at`, picked. One undo step. */
  const pasteAll = (clips: Clip[], at: number) => {
    const newClipIds = clips.map(() => crypto.randomUUID());
    api.edit({ type: "pasteClips", clips, newClipIds, at, over: selectedId ?? undefined });
    pickLayers(newClipIds);
  };
  /** Ctrl+G on the timeline: the picked clips as one from now on; `on` false: each on its own again. */
  const groupPicks = (on: boolean) => {
    if (!picks.length) return;
    api.edit({ type: "groupClips", clipIds: picks, group: on ? `group-${crypto.randomUUID().slice(0, 8)}` : undefined });
    // They stay picked, whichever way they were picked before.
    pickLayers(picks, selectedId ?? undefined);
  };
  /** The copied clips at the playhead, on their own tracks where those are free there. */
  const pasteClip = () => {
    const pixels = copiedPixels.current;
    if (pixels && imageMode)
      // After the copying, when that still runs.
      return saves.step(async () => {
        if (pixels.path) await newPaintLayer({ path: pixels.path, step: "Paste", above: selected ?? undefined }).catch((err) => setError(`Couldn't paste: ${errorText(err)}`));
      });
    const at = playback.time;
    if (clipboard.current.length > 1) return pasteAll(clipboard.current, at);
    saves.step(() => {
      const clip = clipboard.current[0];
      if (!clip) return;
      const newClipId = crypto.randomUUID();
      api.edit({ type: "pasteClip", clip, newClipId, at, over: selectedId ?? undefined });
      setSelectedId(newClipId);
    });
  };
  /** One clip as its own file, from its start. */
  const exportClip = (clip: Clip) => {
    const media = project.media.find((m) => m.id === clip.mediaId);
    const single: Project = { ...project, clips: [{ ...clip, start: 0, transition: undefined }] };
    const name = `${(media?.name ?? "clip").replace(/\.[a-z0-9]{2,4}$/i, "")}_clip`;
    queueExport(planExport(single, { ...effective, name }), single);
  };
  /** AI enhance's window, open for this clip. */
  const [enhancing, setEnhancing] = useState<(EnhanceTarget & { clipId: string }) | null>(null);
  /** The crop window (CropDialog) for a clip: its picture at `time` (the playhead when it's on the clip), upright. */
  const [cropping, setCropping] = useState<{ clipId: string; frame?: string; failed?: boolean; aspect: number; pixels?: { width: number; height: number } } | null>(null);
  // Image > Image size / Canvas size: which window is open.
  const [sizing, setSizing] = useState<"image" | "canvas" | null>(null);
  // The Image editor's layer effect whose settings show in the Effects tab (and whose light's dot is on the picture).
  const [shownFx, setShownFx] = useState<string | null>(null);
  // Image editor: effects stack on a photo layer (layerFx.ts); the new one opens, its settings in the Effects tab.
  const fxLayer = imageMode && selected?.mediaId && showsPicture(project, selected) ? selected : undefined;
  const addLayerFx = (kind: LayerFxKind) => {
    if (!fxLayer) return;
    const fx = newLayerFx(kind, crypto.randomUUID());
    api.edit({ type: "updateClip", clipId: fxLayer.id, patch: { fx: [...(fxLayer.fx ?? []), fx] } });
    setShownFx(fx.id);
    pickTab("effects");
  };
  // Filter > Light and texture > …: the new effect in a small window (FxWindow), one undo step for all of it.
  const [fxWindow, setFxWindow] = useState<{ clipId: string; fxId: string } | null>(null);
  const openFxWindow = (kind: LayerFxKind) => {
    if (!fxLayer) return;
    const fx = newLayerFx(kind, crypto.randomUUID());
    api.checkpoint();
    api.editLive({ type: "updateClip", clipId: fxLayer.id, patch: { fx: [...(fxLayer.fx ?? []), fx] } });
    setFxWindow({ clipId: fxLayer.id, fxId: fx.id });
    setShownFx(fx.id);
  };
  const windowFx = fxWindow && project.clips.find((c) => c.id === fxWindow.clipId)?.fx?.find((f) => f.id === fxWindow.fxId);
  // Portrait tool: the faces in the picked photo and where its hair and skin are, found once per picture (lib/face.ts) and
  // kept on the layer with its first portrait effect; "none" when there's no face, an error's words when it couldn't look.
  const [foundFaces, setFoundFaces] = useState<Record<string, { faces: number[][]; parts?: string } | "finding" | "none" | { error: string }>>({});
  const portraitPhoto = imageMode && imageTool === "portrait" && fxLayer ? project.media.find((m) => m.id === fxLayer.mediaId && m.source.image && m.source.local) : undefined;
  const faceKey = portraitPhoto && `${portraitPhoto.id} ${portraitPhoto.source.url}`;
  useEffect(() => {
    if (!portraitPhoto || !faceKey || fxLayer?.faces?.length || foundFaces[faceKey]) return;
    setFoundFaces((old) => ({ ...old, [faceKey]: "finding" }));
    void photo(portraitPhoto.source.url)
      .then(async (img) => {
        const faces = await findFaces(img);
        // The parts are a help (Hair colour, skin past the face): the face tools work without them.
        const parts = faces.length ? await findParts(img).catch(() => undefined) : undefined;
        setFoundFaces((old) => ({ ...old, [faceKey]: faces.length ? { faces: keptFaces(faces, img.naturalWidth, img.naturalHeight), parts } : "none" }));
      })
      .catch((err) => setFoundFaces((old) => ({ ...old, [faceKey]: { error: errorText(err) } })));
  }, [portraitPhoto, faceKey, fxLayer?.faces, foundFaces]);
  const pickedFaces = fxLayer?.faces?.length ? { faces: fxLayer.faces, parts: fxLayer.parts } : faceKey ? foundFaces[faceKey] : undefined;
  const facesFound = pickedFaces && typeof pickedFaces === "object" && "faces" in pickedFaces ? pickedFaces : undefined;
  const portraitStatus = !fxLayer
    ? "Pick a photo layer with a face."
    : !portraitPhoto
      ? "Portrait tools work on photos from this PC."
      : pickedFaces === "finding" || pickedFaces === undefined
        ? "Finding the face…"
        : pickedFaces === "none"
          ? "No face found in this photo. Faces looking at the camera, not too small, work best."
          : !facesFound
            ? `Couldn't look for faces: ${"error" in pickedFaces ? pickedFaces.error : ""}`
            : `${facesFound.faces.length === 1 ? "1 face" : `${facesFound.faces.length} faces`} found.`;
  // Portrait panel: the face its sliders change (null: every face), and Compare held (the photo shown without them).
  const [portraitFace, setPortraitFace] = useState<number | null>(null);
  const [comparing, setComparing] = useState(false);
  const shownFace = facesFound && portraitFace !== null && portraitFace < facesFound.faces.length ? portraitFace : null;
  /** Portrait panel: effect `kind` (for the face picked) changed by `patch` on the picked photo (Amount 0 takes it away),
   *  its faces kept on the layer. */
  const setPortrait = (kind: LayerFxKind, patch: Partial<LayerFx>, step: boolean) => {
    if (!fxLayer || !facesFound) return;
    const stack = fxLayer.fx ?? [];
    const had = portraitFx(stack, kind, shownFace);
    const next = { ...(had ?? { ...newLayerFx(kind, crypto.randomUUID()), ...(shownFace !== null && { face: shownFace }) }), ...patch };
    const fx = next.amount <= 0 ? stack.filter((f) => f !== had) : had ? stack.map((f) => (f === had ? next : f)) : [...stack, next];
    if (step) api.checkpoint();
    api.editLive({ type: "updateClip", clipId: fxLayer.id, patch: { fx, faces: facesFound.faces, parts: facesFound.parts } });
  };
  /** Portrait panel > a look (its effects in place of the face's portrait effects there), or Reset all (null). One step. */
  const portraitLook = (look: (typeof PORTRAIT_LOOKS)[number] | null) => {
    if (!fxLayer || !facesFound) return;
    const kept = (fxLayer.fx ?? []).filter((f) => !isPortrait(f.kind) || (f.face ?? null) !== shownFace);
    const added = Object.entries(look?.set ?? {}).map(([kind, amount]) => ({
      ...newLayerFx(kind as LayerFxKind, crypto.randomUUID()),
      amount: amount!,
      ...(look?.colours?.[kind as LayerFxKind] && { colour: look.colours[kind as LayerFxKind] }),
      ...(shownFace !== null && { face: shownFace }),
    }));
    api.edit({ type: "updateClip", clipId: fxLayer.id, patch: { fx: [...kept, ...added], faces: facesFound.faces, parts: facesFound.parts } });
  };
  const openLight = fxLayer?.fx?.find((f) => f.id === shownFx && hasPoint(f.kind) && !f.off);

  /** Image size: everything grows or shrinks with the picture (layers are placed in shares of it); guides follow. `live`:
   *  in the undo step just made. */
  const resizeImage = (width: number, height: number, live = false) => {
    const image = projectRef.current.image;
    if (!image || (width === image.width && height === image.height)) return;
    const [kx, ky] = [width / image.width, height / image.height];
    const guides = image.guides && { x: image.guides.x.map((v) => v * kx), y: image.guides.y.map((v) => v * ky) };
    (live ? api.editLive : api.edit)({ type: "setImage", patch: { width, height, ...(guides && { guides }) }, name: "Image size" });
  };
  /** Canvas size: room added or cut round the layers from `anchor`, each layer keeping its pixel size and place. */
  const resizeCanvas = async (width: number, height: number, anchor: Anchor, background: string) => {
    const image = projectRef.current.image;
    if (!image) return;
    const edits = await canvasEdits(projectRef.current, width, height, [(width - image.width) * anchor[0], (height - image.height) * anchor[1]], background);
    // One undo step.
    api.checkpoint();
    for (const e of edits) api.editLive(e);
  };
  /** Canvas size's changes to `p` (its picture's new size, each layer's new place: the old picture's corner at `offset` px), to apply in order. */
  const canvasEdits = async (p: Project, width: number, height: number, offset: readonly [number, number], background: string): Promise<EditAction[]> => {
    const image = p.image;
    if (!image) return [];
    const { width: W, height: H } = image;
    const patches: [string, ClipPatch][] = [];
    for (const c of p.clips) {
      // An adjustment layer always covers the whole picture.
      if (isAdjustment(c)) continue;
      if (isText(c)) {
        const { left, top, width: tw, height: th } = textLayout({ ...c, text: layerText(c, W, H) }, W, H);
        patches.push([c.id, canvasPatch(c, true, { left, top, width: tw, height: th }, 1, W, H, width, height, offset)]);
        continue;
      }
      const picture = c.shape ? 1 : await photoAspectOf(c, W, H);
      patches.push([c.id, canvasPatch(c, false, layerBox(c, picture, W, H), picture, W, H, width, height, offset)]);
    }
    const guides = image.guides && { x: image.guides.x.map((v) => v + offset[0]), y: image.guides.y.map((v) => v + offset[1]) };
    return [{ type: "setImage", patch: { width, height, background, ...(guides && { guides }) } }, ...patches.map(([clipId, patch]): EditAction => ({ type: "updateClip", clipId, patch }))];
  };
  /**
   * Frames tool: the picture grows by frame `f`'s room (nothing of it hidden) and the frame goes over it as a layer
   * (clicks pass through it); a frame there already goes first, with its room. `null` takes the frame off. `own`: the
   * user's own frame's file, which goes over the picture as it is. One undo step.
   */
  const applyFrame = async (f: Pick<FrameStyle, "id" | "label" | "room"> | null, own?: string) => {
    const p = projectRef.current;
    const image = p.image;
    if (!image) return;
    const old = p.clips.find((c) => c.frame);
    const [ol, ot, or, ob] = old?.frame?.room ?? [0, 0, 0, 0];
    const [W, H] = [image.width - ol - or, image.height - ot - ob];
    const room = own ? NO_ROOM : f && frameRoom(f as FrameStyle, W, H);
    // The frame's picture first, so the edits go in together.
    const source = f && room ? await openLocal(await savePicture(await pngOf(own ? ownFrameCanvas(await photo(own), W, H) : frameCanvas(f as FrameStyle, W, H, room, paintColours.fg)))) : null;
    let next = p;
    if (old) {
      next = applyEdit(next, { type: "deleteClip", clipId: old.id });
      for (const e of await canvasEdits(next, W, H, [-ol, -ot], image.background)) next = applyEdit(next, e);
    }
    if (f && room && source) {
      const [l, t, r, b] = room;
      for (const e of await canvasEdits(next, W + l + r, H + t + b, [l, t], image.background)) next = applyEdit(next, e);
      const item = { ...mediaFromSource(source), name: `Frame: ${f.label}` };
      const clipId = crypto.randomUUID();
      next = applyEdit(next, { type: "importMedia", item });
      next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at: 0 });
      next = applyEdit(next, { type: "updateClip", clipId, patch: { name: item.name, size: 1, x: 0.5, y: 0.5, frame: { style: f.id, room } } });
    }
    api.commit(next, false, f ? `Frame: ${f.label}` : "Remove frame");
  };
  /** Each collage photo's own width / height (`photoAspectOf`), by clip id. */
  const collageAspects = async (p: Project, ids: string[]) => {
    const { width: W, height: H } = p.image ?? NO_IMAGE;
    const out: Record<string, number> = {};
    for (const id of ids) {
      const clip = p.clips.find((c) => c.id === id);
      if (clip?.mediaId) out[id] = await photoAspectOf(clip, W, H);
    }
    return out;
  };
  // Only the newest of several quick changes (a slider dragged) lands.
  const collageSeq = useRef(0);
  /**
   * Collage panel: the collage changed to `c` (and the picture's background to `background`); every photo placed
   * again. `step`: a step of its own (a slider dragged starts one when grabbed, then lands each move in it).
   */
  const relayoutCollage = async (c: Collage, step: boolean, background?: string) => {
    const seq = ++collageSeq.current;
    const p0 = projectRef.current;
    const aspects = await collageAspects(p0, c.cells);
    if (seq !== collageSeq.current) return;
    const p = projectRef.current;
    let next = layCollage(p, c, aspects, p.collage);
    if (background !== undefined && next.image) next = applyEdit(next, { type: "setImage", patch: { background } });
    if (step) api.checkpoint();
    api.commit(next, true, "Collage");
  };
  /** The photo layers a collage can be made of (not frames, nor ones in a collage already), top first, at most 9. */
  const collagePhotos = (p: Project) =>
    layersOf(p)
      .map((l) => l.clip)
      .filter((c) => c.mediaId && !c.frame && p.media.find((m) => m.id === c.mediaId)?.source.image)
      .slice(0, 9)
      .map((c) => c.id);
  /** File > New collage: 2 to 9 photos from this PC laid out in a square picture, the Collage tool picked. */
  const newCollage = async () => {
    const paths = (await pickMediaFiles(true)).slice(0, 9);
    if (!paths.length) return;
    if (paths.length < 2) return setError("Pick 2 to 9 photos for a collage (hold Ctrl to pick several).");
    let next = newImageProject(2000, 2000);
    const aspects: Record<string, number> = {};
    const cells: string[] = [];
    for (const path of paths) {
      const source = await openLocal(path);
      if (!source.image) continue;
      const img = new Image();
      img.src = source.previewUrl;
      await img.decode();
      const item = mediaFromSource(source);
      const clipId = crypto.randomUUID();
      next = applyEdit(next, { type: "importMedia", item });
      next = applyEdit(next, { type: "addClip", clipId, mediaId: item.id, at: 0 });
      aspects[clipId] = img.naturalWidth / img.naturalHeight;
      cells.push(clipId);
    }
    if (cells.length < 2) return setError("Pick 2 to 9 photos for a collage.");
    if (await startProject(layCollage(next, { layout: layoutsFor(cells.length)[0].id, spacing: 0.02, corner: 0, cells }, aspects))) setImageTool("collage");
  };
  /** Collage tool: the photos already in the picture laid out (the first grid for how many there are). One undo step. */
  const makeCollage = async () => {
    const p = projectRef.current;
    const cells = collagePhotos(p);
    if (cells.length < 2) return;
    const aspects = await collageAspects(p, cells);
    api.commit(layCollage(projectRef.current, { layout: layoutsFor(cells.length)[0].id, spacing: 0.02, corner: 0, cells }, aspects), false, "Collage");
  };
  /** Collage panel > Replace photo: the picked cell shows another photo from this PC, filling its cell. One undo step. */
  const replaceCellPhoto = async () => {
    const p = projectRef.current;
    const c = p.collage;
    const clip = p.clips.find((x) => x.id === selectedId);
    if (!c || !clip || !c.cells.includes(clip.id)) return;
    const path = await pickPicture();
    if (!path) return;
    const source = await openLocal(path);
    const img = new Image();
    img.src = source.previewUrl;
    await img.decode();
    // The new photo, its layer named after it.
    let swapped = applyEdit(p, { type: "paint", clipId: clip.id, source, newMediaId: crypto.randomUUID() });
    swapped = applyEdit(swapped, { type: "updateClip", clipId: clip.id, patch: { name: source.title } });
    const aspects = { ...(await collageAspects(p, c.cells)), [clip.id]: img.naturalWidth / img.naturalHeight };
    // Centred in its cell, without the old photo's faces and what was done to them (they mean nothing for the new one).
    const anew = (x: Clip): Clip => ({ ...x, crop: NO_CROP, faces: undefined, parts: undefined, fx: x.fx?.filter((f) => !isPortrait(f.kind)) });
    const fresh = { ...swapped, clips: swapped.clips.map((x) => (x.id === clip.id ? anew(x) : x)) };
    api.commit(layCollage(fresh, c, aspects, c), false, "Replace photo");
  };
  /** A grid photo dropped on another cell: the two change places, each centred in its new cell (in the drag's undo step). */
  const swapCells = async (a: string, b: string) => {
    const c = projectRef.current.collage;
    if (!c) return;
    const cells = c.cells.map((id) => (id === a ? b : id === b ? a : id));
    const aspects = await collageAspects(projectRef.current, cells);
    const p = projectRef.current;
    const fresh = { ...p, clips: p.clips.map((x) => (x.id === a || x.id === b ? { ...x, crop: NO_CROP } : x)) };
    api.commit(layCollage(fresh, { ...c, cells }, aspects, c), true, "Swap photos");
  };
  /** Frames > Shapes: the picked photo shown only inside shape `path` (0..100 box) as its layer mask (so it can be changed
   *  or taken off later), with a white line round it. One undo step. */
  const frameShape = async (path: string) => {
    const p = projectRef.current;
    const clip = p.clips.find((c) => c.id === selectedId);
    if (!clip?.mediaId || !p.image || clip.frame) return;
    const { width: W, height: H } = p.image;
    const box = layerBox(clip, await photoAspectOf(clip, W, H), W, H);
    const k = 1024 / Math.max(box.width, box.height);
    const [mw, mh] = [Math.max(1, Math.round(box.width * k)), Math.max(1, Math.round(box.height * k))];
    const mask = document.createElement("canvas");
    [mask.width, mask.height] = [mw, mh];
    const g = mask.getContext("2d")!;
    g.fillStyle = "#000";
    g.fillRect(0, 0, mw, mh);
    // The shape as big as the shorter side allows, in the middle.
    const s = Math.min(mw, mh) / 100;
    g.setTransform(s, 0, 0, s, (mw - 100 * s) / 2, (mh - 100 * s) / 2);
    g.fillStyle = "#fff";
    g.fill(new Path2D(path));
    api.checkpoint();
    api.editLive({ type: "setMask", clipId: clip.id, mask: mask.toDataURL("image/png") });
    api.editLive({ type: "updateClip", clipId: clip.id, patch: { style: { ...clip.style, stroke: { color: "#ffffff", size: 0.006 } } } });
  };
  const openCrop = (clip: Clip, time: number) => {
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!media) return;
    setCropping({ clipId: clip.id, aspect: 16 / 9 });
    const at = Math.min(Math.max(time, clip.start), clipEnd(clip) - 0.05);
    void captureThumbnail(media.source.previewUrl, media.source.image, media.source.previewHls, media.source.image ? 0 : mediaTimeAt(clip, at), 1280).then(
      (frame) => {
        if (!frame) return setCropping((c) => (c?.clipId === clip.id ? { ...c, failed: true } : c));
        // The picture's own shape, for the window and its "Original" button.
        const img = new Image();
        img.onload = () => setCropping((c) => (c?.clipId === clip.id ? { ...c, frame, aspect: c.pixels ? c.aspect : img.naturalWidth / img.naturalHeight } : c));
        img.src = frame;
      },
    );
    // A photo in the Image editor: its own pixel size (and exact shape), for the window's typed size and shapes.
    if (imageMode && media.source.image) {
      const full = new Image();
      full.onload = () => setCropping((c) => (c?.clipId === clip.id ? { ...c, pixels: { width: full.naturalWidth, height: full.naturalHeight }, aspect: full.naturalWidth / full.naturalHeight } : c));
      full.src = media.source.previewUrl;
    }
  };
  const croppingClip = cropping && project.clips.find((c) => c.id === cropping.clipId);
  /** Another file from this PC in the clip's place, from that file's start. */
  const replaceClip = async (clip: Clip) => {
    const path = await pickMediaFile().catch(() => null);
    if (!path) return;
    try {
      const source = await openLocal(path);
      const item = importSource(source, false);
      api.edit({ type: "replaceClipMedia", clipId: clip.id, mediaId: item.id });
    } catch (err) {
      setError(errorText(err));
    }
  };
  /**
   * The frame at `time` held still for a moment: the clip is cut there and the still goes in
   * between, pushing what comes after along. One undo step.
   */
  const freezeFrame = async (clip: Clip, time: number) => {
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!media || media.source.image || !inDesktopApp) return;
    // Just inside the shortest part a cut can leave (right on it, there's no cut).
    const shortest = MIN_CLIP + 0.001;
    const at = Math.min(Math.max(time, clip.start + shortest), clipEnd(clip) - shortest);
    setError(null);
    try {
      const bytes = await captureFrame(media.source.previewUrl, mediaTimeAt(clip, at));
      if (!bytes) throw new Error("Couldn't read that frame of the video. Download it for editing, then try again.");
      const path = await saveSnapshot(Array.from(bytes), `${media.name.replace(/\.[a-z0-9]{2,4}$/i, "")}_freeze`);
      const still = importSource(await openLocal(path), false);
      const stillId = crypto.randomUUID();
      api.edit({ type: "freezeClip", clipId: clip.id, at, length: FREEZE_LENGTH, mediaId: still.id, newClipIds: [crypto.randomUUID(), stillId] });
      setSelectedId(stillId);
    } catch (err) {
      setError(errorText(err));
    }
  };
  /** Cover (the main track): from the picture showing at the playhead, a picture from this PC, or none. */
  const chooseCover = async (choice: "frame" | "picture" | "remove") => {
    setError(null);
    if (choice === "remove") return api.edit({ type: "setCover", cover: null });
    let cover: string | undefined;
    if (choice === "picture") {
      const path = await pickPicture().catch(() => null);
      if (!path) return;
      cover = await fileThumbnail(path, true);
    } else {
      // The top picture showing at the playhead.
      const t = playback.time;
      const order = [...project.tracks].filter((tr) => !tr.hidden).map((tr) => tr.id);
      const showing = project.clips
        .filter((c) => order.includes(c.trackId) && showsPicture(project, c) && t >= c.start && t < clipEnd(c))
        .sort((a, b) => order.indexOf(a.trackId) - order.indexOf(b.trackId))[0];
      const media = project.media.find((m) => m.id === showing?.mediaId);
      if (!showing || !media) return setError("Move the playhead to a picture first, then use its frame as the cover.");
      cover = media.source.image ? await fileThumbnail(media.source.url, true) : await coverFrame(media.source.previewUrl, mediaTimeAt(showing, t));
    }
    if (!cover) return setError("Couldn't read that picture for the cover.");
    api.edit({ type: "setCover", cover });
  };
  /** "AI edit" on the timeline: the picked part of a clip and what to change go to the assistant, in its own tab. */
  const aiEdit = ({ clipId, start, end, text }: { clipId: string; start: number; end: number; text: string }) => {
    const clip = project.clips.find((c) => c.id === clipId);
    const name = project.media.find((m) => m.id === clip?.mediaId)?.name ?? clip?.text ?? "the clip";
    setAiAsk({ id: crypto.randomUUID(), text: `In “${name}”, only from ${start.toFixed(1)} s to ${end.toFixed(1)} s on the timeline: ${text}` });
    setRightTab("assistant");
    setRightOpen(true);
  };
  /** Remove a colour → Pick: the next click on the preview picks it; the clip's own key is off meanwhile, so its real colours show. One undo step. */
  const [picking, setPicking] = useState<{ clipId: string; before?: Clip["chroma"] } | null>(null);
  const startPick = (clip: Clip) => {
    api.checkpoint();
    if (clip.chroma) api.editLive({ type: "updateClip", clipId: clip.id, patch: { chroma: undefined } });
    playback.pause();
    setPicking({ clipId: clip.id, before: clip.chroma });
  };
  const endPick = (color?: string, unreadable?: boolean) => {
    if (!picking) return;
    const { clipId, before } = picking;
    setPicking(null);
    if (color) api.editLive({ type: "updateClip", clipId, patch: { chroma: { ...KEY_START, ...before, color } } });
    else if (before) api.editLive({ type: "updateClip", clipId, patch: { chroma: before } });
    if (unreadable) {
      const media = project.media.find((m) => m.id === project.clips.find((c) => c.id === clipId)?.mediaId);
      setError(
        media?.source.image
          ? "Couldn't read the colour in this picture. Try picking again, or use one of the colours under Remove a colour."
          : "Couldn't read the colour there. Download this video first (its download button is in Media), then pick again.",
      );
    }
  };
  const clipCommand = (command: ClipCommand, clip: Clip, time: number) => {
    const media = project.media.find((m) => m.id === clip.mediaId);
    const patch = (p: Partial<Clip>) => api.edit({ type: "updateClip", clipId: clip.id, patch: p });
    if (command.startsWith("speed-")) return api.edit({ type: "setSpeed", clipId: clip.id, speed: Number(command.slice(6)) });
    const erase = (closeGap?: boolean) => {
      const ids = withPicks(clip).map((c) => c.id);
      saves.step(() => {
        if (ids.length === 1) api.edit({ type: "deleteClip", clipId: clip.id, closeGap });
        else api.commit(ids.reduce((p, clipId) => applyEdit(p, { type: "deleteClip", clipId, closeGap }), projectRef.current), false);
        setSelectedId(null);
      });
    };
    const actions: Record<Exclude<ClipCommand, `speed-${number}`>, () => void> = {
      copy: () => (imageMode && selection ? runSelectionEdit("copy") : copyClip(clip)),
      cut: () => {
        if (imageMode && selection) return runSelectionEdit("cut");
        copyClip(clip);
        erase();
      },
      paste: pasteClip,
      delete: () => erase(),
      deleteGap: () => erase(true),
      group: () => groupPicks(true),
      ungroup: () => groupPicks(false),
      split: () => withPicks(clip).length > 1 ? split() : api.edit({ type: "splitClip", clipId: clip.id, newClipId: crypto.randomUUID(), at: time }),
      duplicate: () => duplicate(clip.id),
      // The whole clip: `patch` would only add a volume key at the playhead.
      mute: () => api.commit(applyEdit(project, { type: "updateClip", clipId: clip.id, patch: muteClip(clip) }), false),
      copyEffects: () => {
        const { look, lookAmount, adjust, effect, effectStrength, effectSpeed } = clip;
        copiedEffects.current = { look, lookAmount, adjust, effect, effectStrength, effectSpeed };
        setCanPasteEffects(true);
      },
      // Replaces the clip's own filter, effect and Adjust (ones the copied clip didn't have are taken off).
      pasteEffects: () => copiedEffects.current && patch(copiedEffects.current),
      freeze: () => void freezeFrame(clip, time),
      reverse: () => patch({ reverse: !clip.reverse }),
      mirror: () => (imageMode ? turnLayer(clip, "mirror") : patch(turned(clip, "mirror"))),
      rotate: () => (imageMode ? turnLayer(clip, "turn") : patch(turned(clip, "turn"))),
      crop: () => openCrop(clip, time),
      export: () => exportClip(clip),
      replace: () => void replaceClip(clip),
      reveal: () => media?.source.local && void revealFile(media.source.url),
    };
    actions[command as keyof typeof actions]();
  };

  // Keyboard shortcuts.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    // Picking a suggestion from the link field's list sends a keydown without a key.
    const key = e.key?.toLowerCase();
    if (!key) return;
    // The keys are Settings → Shortcuts' (lib/shortcuts.ts), so a changed one works here.
    if (pressed(e, "queue") && inEditor) return (e.preventDefault(), addToQueue());
    // Image editor, as photo editors: Ctrl+O opens a photo as a new picture, Ctrl+N the New image window.
    if (imageMode && (pressed(e, "openPhoto") || pressed(e, "newImage"))) {
      e.preventDefault();
      const run = commands.find((c) => c.id === (pressed(e, "openPhoto") ? "open" : "new"));
      return run && !run.disabled && run.run();
    }
    if (!imageMode && pressed(e, "importFiles") && inDesktopApp) return (e.preventDefault(), void importFiles());
    if (pressed(e, "leftPanel")) return (e.preventDefault(), toggleLeft());
    if (pressed(e, "rightPanel")) return (e.preventDefault(), toggleRight());
    if (pressed(e, "fullscreen")) return (e.preventDefault(), toggleFullScreen());
    // Esc leaves full screen unless it's closing something first: a menu, a window, or the preview's full screen.
    if (key === "escape" && fullScreen && !isTyping(e.target) && !e.defaultPrevented && !document.querySelector("dialog[open], .preview.is-fullscreen"))
      return (e.preventDefault(), toggleFullScreen(false));
    // A slider or tick box keeps the focus after a change: Ctrl+Z there is the app's Undo (the page's own undo
    // retyped an older value into another field).
    const field = isTyping(e.target) && !(e.target instanceof HTMLInputElement && ["range", "checkbox", "radio", "color"].includes(e.target.type));
    if (field || !inEditor) return;
    // A window is open (Export, Layer style, Feather…): its keys are its own, not the picture's behind it.
    if (document.querySelector("dialog[open]")) return;
    if (pressed(e, "undo")) return (e.preventDefault(), stepBack("undo"));
    if (pressed(e, "redo")) return (e.preventDefault(), stepBack("redo"));
    if (isTyping(e.target)) return;
    // Image editor selections, with photo editors' keys.
    if (imageMode && selectionKeys(e)) return e.preventDefault();
    if (!imageMode && pressed(e, "pickAll")) {
      const all = withGroups(project, project.clips.map((c) => c.id));
      return (e.preventDefault(), pickLayers(all, selectedId && all.includes(selectedId) ? selectedId : undefined));
    }
    if (!imageMode && (pressed(e, "groupClips") || pressed(e, "ungroupClips"))) return (e.preventDefault(), groupPicks(pressed(e, "groupClips")));
    if (!imageMode && pressed(e, "duplicateClip")) return (e.preventDefault(), duplicate());
    // Image editor, as in photo editors: Ctrl+J copies the layer (onto its own layer), Ctrl+] / Ctrl+[ move it up / down.
    if (imageMode && pressed(e, "duplicateLayer")) return (e.preventDefault(), duplicate());
    // Image size (Ctrl+Alt+I) and Canvas size (Ctrl+Alt+C), as in photo editors.
    if (imageMode && (pressed(e, "imageSize") || pressed(e, "canvasSize"))) return (e.preventDefault(), setSizing(pressed(e, "imageSize") ? "image" : "canvas"));
    if (imageMode && (pressed(e, "mergeDown") || pressed(e, "mergeVisible"))) {
      e.preventDefault();
      const merge = commands.find((c) => c.id === (pressed(e, "mergeVisible") ? "mergevisible" : "mergedown"));
      return merge && !merge.disabled && merge.run();
    }
    // Ctrl+I: the targeted layer mask turned to its opposite (photo editors' Invert).
    if (imageMode && pressed(e, "invertMask") && selected?.mask && maskEdit === selected.id) return (e.preventDefault(), void invertLayerMask(selected));
    // Ctrl+R: the rulers, as photo editors (the page would reload otherwise).
    if (imageMode && pressed(e, "rulers")) return (e.preventDefault(), toggleRulers());
    if (imageMode && pressed(e, "grid")) return (e.preventDefault(), toggleGrid());
    // Ctrl+; shows or hides the guides, Ctrl+Alt+; locks them, Ctrl+Shift+; snaps.
    if (imageMode && pressed(e, "guides")) return (e.preventDefault(), toggleGuides());
    if (imageMode && pressed(e, "lockGuides")) return (e.preventDefault(), toggleGuidesLocked());
    if (imageMode && pressed(e, "snap")) return (e.preventDefault(), toggleSnap());
    if (imageMode && pressed(e, "clippingMask")) {
      e.preventDefault();
      const clip = commands.find((c) => c.id === "clipmask");
      return clip && !clip.disabled && clip.run();
    }
    if (imageMode && pressed(e, "group")) return (e.preventDefault(), groupLayers());
    if (imageMode && pressed(e, "ungroup")) return (e.preventDefault(), ungroupLayers());
    const order = pressedIndex(e, "layerOrder");
    if (imageMode && order >= 0 && selected) {
      e.preventDefault();
      // Past the next layer up or down (empty tracks between layers don't count), as the Layers panel's drag does.
      const layers = layersOf(project);
      const next = layers[layers.findIndex((l) => l.clip.id === selected.id) + (order === 0 ? -1 : 1)];
      return next && api.edit({ type: "moveTrack", trackId: selected.trackId, to: project.tracks.indexOf(next.track) });
    }
    if (pressed(e, imageMode ? "copyLayer" : "copyClip") && selected) return (e.preventDefault(), copyClip(selected));
    if (pressed(e, imageMode ? "cutLayer" : "cutClip") && selected) return (e.preventDefault(), clipCommand("cut", selected, playback.time));
    if (pressed(e, imageMode ? "pasteLayer" : "pasteClip") && (clipboard.current.length || (imageMode && copiedPixels.current))) return (e.preventDefault(), pasteClip());
    // Image editor: a new empty layer, as in photo editors.
    if (imageMode && pressed(e, "newLayer") && inDesktopApp) return (e.preventDefault(), addPaintLayer());
    // Already used where it was pressed: arrows in a menu, or on a panel edge being resized.
    if (e.defaultPrevented) return;
    if (pressed(e, "fitTimeline")) return (e.preventDefault(), void window.dispatchEvent(new Event("craftora:fit-timeline")));
    const target = e.target as HTMLElement;
    const onButton = target.tagName === "BUTTON" || target.getAttribute("role") === "button";
    const t = playback.time;
    if (key === "escape") {
      if (imageMode && maskView) setMaskView(null);
      else setSelectedId(null);
      return e.preventDefault();
    }
    // Each shortcut's action in this editor; a pair (Left / Right, [ / ]) gets which of its keys it was.
    const actions: Record<string, (which: number) => unknown> = imageMode
      ? {
          deleteLayer: remove,
          // The Image editor's tools, with photo editors' keys (the painting ones save files, so the desktop app only).
          "tool.move": () => setImageTool("move"),
          "tool.hand": () => setImageTool("hand"),
          "tool.marquee": () => setImageTool("marquee"),
          "tool.ellipse": () => setImageTool("ellipse"),
          "tool.lasso": () => setImageTool("lasso"),
          "tool.polygon": () => setImageTool("polygon"),
          "tool.wand": () => setImageTool("wand"),
          // Click the picture to type, like a photo editor.
          "tool.text": () => setImageTool("text"),
          "tool.shapes": () => setImageTool("shapes"),
          "tool.brush": () => inDesktopApp && setImageTool("brush"),
          "tool.eraser": () => inDesktopApp && setImageTool("eraser"),
          "tool.heal": () => inDesktopApp && setImageTool("heal"),
          "tool.healbrush": () => inDesktopApp && setImageTool("healbrush"),
          "tool.clone": () => inDesktopApp && setImageTool("clone"),
          // Blur, Sharpen and Smudge share one key: the one used last, then the next of them (photo editors' tool groups).
          "tool.retouch": () => inDesktopApp && setImageTool(lastRetouch.current),
          "tool.retouchNext": () => inDesktopApp && setImageTool(RETOUCH_TOOLS[(RETOUCH_TOOLS.indexOf(lastRetouch.current) + 1) % RETOUCH_TOOLS.length]),
          "tool.bucket": () => inDesktopApp && setImageTool("bucket"),
          "tool.gradient": () => inDesktopApp && setImageTool("gradient"),
          "tool.eyedropper": () => inDesktopApp && setImageTool("eyedropper"),
          "tool.crop": () => selected && showsPicture(project, selected) && openCrop(selected, 0),
          swapColours: () => changeColours((c) => ({ fg: c.bg, bg: c.fg })),
          defaultColours: () => changeColours(COLOURS_START),
          brushSize: (which) => paintTool !== null && strokes(paintTool) && resizeBrush(which === 1),
          previewFull: () => window.dispatchEvent(new Event("craftora:toggle-fullscreen")),
          seekEnds: (which) => playback.seek(which ? duration : 0),
        }
      : {
          play: () => playback.toggle(),
          split: () => split(),
          deleteClip: remove,
          addText: () => addText(),
          mark: () => api.edit({ type: "toggleMark", at: t, clipId: selectedId ?? undefined }),
          previewFull: () => window.dispatchEvent(new Event("craftora:toggle-fullscreen")),
          // As in video players: 5 s, or one frame for exact edits. (The Image editor's arrows nudge the layer: Preview.)
          seekStep: (which) => playback.seek(t + (which ? 5 : -5)),
          seekFrame: (which) => playback.seek(t + (which ? 1 / 30 : -1 / 30)),
          volume: (which) => window.dispatchEvent(new CustomEvent("craftora:volume", { detail: which ? -0.1 : 0.1 })),
          seekEnds: (which) => playback.seek(which ? duration : 0),
          trimStart: () => trimToPlayhead("start"),
          trimEnd: () => trimToPlayhead("end"),
        };
    const id = Object.keys(actions).find((name) => pressed(e, name));
    // Space on a button presses the button.
    if (!id || (id === "play" && onButton)) return;
    e.preventDefault();
    actions[id](pressedIndex(e, id));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pasteGif = useRef<(e: ClipboardEvent) => void>(() => {});
  pasteGif.current = (e: ClipboardEvent) => {
    if (!inDesktopApp || isTyping(e.target) || document.querySelector("dialog[open]")) return;
    const dt = e.clipboardData;
    if (!dt) return;
    const files = Array.from(dt.files);
    const imageFile = files.find((f) => f.type.startsWith("image/") || /\.(gif|png|jpe?g|webp)$/i.test(f.name));
    let url = gifUrlFromText(dt.getData("text/plain"));
    if (!url && imageFile) {
      const html = dt.getData("text/html");
      const src = html ? new DOMParser().parseFromString(html, "text/html").querySelector("img")?.getAttribute("src") : null;
      if (src) url = gifUrlFromText(src);
    }
    if (url) {
      e.preventDefault();
      setBusy(true);
      setError(null);
      void downloadGif(url)
        .catch((err) => setError(errorText(err)))
        .finally(() => setBusy(false));
      return;
    }
    // `drop.rs`'s `save_gif_from` only takes a URL string right now, not raw clipboard bytes.
    if (imageFile && (imageFile.type === "image/gif" || /\.gif$/i.test(imageFile.name))) {
      e.preventDefault();
      setError("Drop the GIF file onto the window or paste its link instead.");
    }
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => pasteGif.current(e);
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const exported = history ?? [];
  const shownExports = exported.filter((j) => !j.hidden);
  const usedMedia = new Set(project.clips.flatMap((c) => [c.mediaId, behindPicture(project, c)?.id]).filter((id): id is string => Boolean(id)));
  const selectedTrack = selected ? project.tracks.find((t) => t.id === selected.trackId) : undefined;

  /** Signing out of websites, checking links and updating yt-dlp (Settings); absent in the browser preview. */
  const linkSettings: LinkSettings | undefined = inDesktopApp
    ? {
        onSignOut: () =>
          void signOutEverywhere()
            .then(() => setSignInMessage("Logged out of all websites."))
            .catch((err) => setSignInMessage(errorText(err))),
        signInMessage,
        siteChecks,
        onSiteCheckKey: async (key) => {
          await setSiteCheckKey(key);
          setSiteChecks(await siteCheckAvailable());
        },
        onUpdateYtDlp: storeEdition ? undefined : refreshYtDlp,
        updating: ytDlpUpdate.busy,
        ytDlpMessage: ytDlpUpdate.message,
      }
    : undefined;
  const chooseMaxRunning = (count: number) => {
    setMaxRunning(count);
    rememberText("craftora.maxRunning", String(count));
  };

  /** Filters, Effects, Transitions or Shapes: the tiles (the left panel), or with `detail` a picked one's settings (the right panel). */
  const fxPanel = (tab: FxTab, detail: boolean) => (
    <FxPanel
      tab={tab}
      still={imageMode}
      onAddFx={fxLayer ? addLayerFx : undefined}
      project={project}
      playback={playback}
      // A filter or effect block, or a clip with a filter or effect inside it.
      block={selected && (isBlock(selected) || (selected.mediaId && (selected.look || selected.effect))) ? selected : undefined}
      transition={
        transitionClip
          ? {
              clip: transitionClip,
              // At most half of either clip (model.ts `transitionLength`), and 5 s.
              max: Math.min(5, clipLength(transitionClip) / 2, clipLength(previousOnTrack(project, transitionClip) ?? transitionClip) / 2),
            }
          : undefined
      }
      onBlockChange={(patch, live) => selected && (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch })}
      onBlockDuration={(seconds, live) => selected && setLength(selected, seconds, live)}
      onRemoveBlock={() => {
        if (!selected) return;
        api.edit({ type: "deleteClip", clipId: selected.id });
        setSelectedId(null);
      }}
      onTransitionChange={(transition, live) => {
        if (!transitionClip) return;
        retime(transitionClip, () => ({ type: "setTransition", clipId: transitionClip.id, transition }), live);
        if (!transition) setSelectedTransition(null);
      }}
      onApplyToAll={applyTransitionToAll}
      onCheckpoint={api.checkpoint}
      detail={detail}
      onBack={() => {
        setFxDetail(null);
        // Back at the tiles (left), a tile clicked adds a new transition rather than swapping this one.
        setSelectedTransition(null);
        setRightTab("edit");
      }}
      onClose={() => {
        setFxDetail(null);
        toggleRight();
      }}
      onPick={(item) => {
        // Nothing picked (owner: "add them where the red pin is"): the top picture showing at the playhead takes it, as
        // if it were picked. A shape always gets a track of its own there.
        const t = playback.time;
        const target =
          selected ??
          (item.kind === "shape"
            ? null
            : (project.tracks.flatMap((tr) => project.clips.filter((c) => c.trackId === tr.id && !isBlock(c) && showsPicture(project, c) && t >= c.start && t < clipEnd(c)))[0] ?? null));
        // A transition tile always adds one at the playhead (never swaps the selected one: its Type does that). Where the
        // picked clip's track has no place for it (a title over a cut), it goes on the videos' track.
        if (item.kind === "transition") return applyFx(item, target && dropEdits(project, item, target.trackId, t, ["", ""]) ? target.trackId : undefined, t);
        if (!target) return applyFx(item, undefined, t);
        // At the playhead on that clip (a filter or effect goes inside it, a transition on its cut); with the playhead
        // off it, at its start.
        const inside = t >= target.start && t < clipEnd(target);
        applyFx(item, target.trackId, inside ? t : target.start);
      }}
    />
  );

  /** The main menu: a pop-up from the toolbar's button in the editor, a column at the left of every other page. */
  const mainMenu = (rail: boolean) => (
    <Sidebar
      rail={rail}
      current={(() => {
        const open = project.clips.length || project.media.length ? projects.find((p) => p.id === projectId) : undefined;
        return (
          open && {
            name: open.name,
            image: Boolean(open.image),
            thumbnail: open.thumbnail,
            when: `edited ${ago(open.savedAt)}`,
            onOpen: () => setView("editor"),
            onRename: (name: string) => void renameProject(open.id, name),
            onDuplicate: () => void duplicateProject(open.id),
            onExport: () => {
              setView("editor");
              setExportOpen(true);
            },
            onClose: async () => {
              if (!(await saveOrAsk())) return;
              api.reset(emptyProject());
              setProjectId(crypto.randomUUID());
              setSelectedId(null);
            },
            onDelete: () => void removeProject(open.id),
          }
        );
      })()}
      view={imageMode ? "image" : view === "image" ? "editor" : view}
      onViewChange={go}
      onOpenPack={inDesktopApp ? () => void openPacked() : undefined}
      onPack={inDesktopApp && (project.clips.length || project.media.length) ? () => void packThisProject() : undefined}
      libraryCount={shownExports.length}
      downloadsCount={downloadsCount}
      engines={engines}
      activity={[
        // Downloads, exports and recordings running now, then captions being made.
        ...queue.jobs
          .filter((j) => j.status === "downloading" || j.status === "encoding")
          .map((j) => ({
            id: j.id,
            label: j.record?.live ? "Recording live" : j.prefetch || j.record || j.status === "downloading" ? "Downloading" : "Exporting",
            detail: j.rename ?? j.title,
            percent: j.record ? null : j.progress,
          })),
        ...project.media
          .filter((m) => captioning[m.id] && captioning[m.id] !== "couldn't make captions")
          .map((m) => {
            const text = captioning[m.id];
            const percent = /(\d+)%/.exec(text)?.[1];
            const label = text.replace(/,?\s*\d+%$/, "");
            return {
              id: `captions-${m.id}`,
              label: label[0].toUpperCase() + label.slice(1),
              detail: m.name,
              percent: percent ? Number(percent) : null,
              onCancel: () => stopCaptions([m.id]),
            };
          }),
        ...(packing ? [{ id: "pack", label: packing.label, detail: packing.name, percent: null }] : []),
        ...(batchProgress ? [{ id: "batch", label: "Saving pictures", detail: `${batchProgress.done} of ${batchProgress.total}`, percent: (100 * batchProgress.done) / batchProgress.total }] : []),
      ]}
    />
  );

  /** Opens AI enhance's window for a video or photo on this PC: a video is tried on its frame at the playhead. */
  const openEnhance = (clip: Clip) => {
    const source = project.media.find((m) => m.id === clip.mediaId)?.source;
    if (!source?.local || !inDesktopApp) return;
    const at = Math.min(clip.out, Math.max(clip.in, mediaTimeAt(clip, Math.min(clipEnd(clip), Math.max(clip.start, playback.time)))));
    playback.pause();
    void painted(clip).then(({ path }) => setEnhancing({ clipId: clip.id, path, choice: clip.enhanced, video: source.image ? undefined : { at, start: clip.in, end: clip.out } }));
  };

  /** Remove background for a clip's photo (a picture on this PC), or nothing for anything else. */
  const cutOutOf = (clip: Clip | null) => {
    const media = project.media.find((m) => m.id === clip?.mediaId);
    if (!clip || !media?.source.image || !media.source.local || !inDesktopApp || (imageMode ? Boolean(clip.mask) : Boolean(media.original))) return undefined;
    return async (onStatus: (text: string) => void) => {
      const path = await removeBackground((await painted(clip)).path, onStatus);
      if (imageMode) {
        const img = await photo(path);
        const current = projectRef.current.clips.find((c) => c.id === clip.id) ?? clip;
        const { width: W, height: H } = projectRef.current.image ?? { width: img.naturalWidth, height: img.naturalHeight };
        const mask = cutoutMask(current, img, W, H);
        api.checkpoint();
        api.editLive({ type: "setMask", clipId: current.id, mask });
        if (current.maskOff) api.editLive({ type: "maskOff", clipId: current.id, off: false });
        // Owner: a cut-out on a white canvas looked like nothing happened, so the canvas turns see-through (checks).
        if (projectRef.current.image) api.editLive({ type: "setImage", patch: { background: "" } });
        setMaskEdit(current.id);
        return;
      }
      const source = await openLocal(path);
      api.checkpoint();
      api.editLive({ type: "cutOut", mediaId: media.id, source, own: { clipId: clip.id, mediaId: crypto.randomUUID() } });
      if (project.image) api.editLive({ type: "setImage", patch: { background: "" } });
    };
  };


  // The editor's pieces, shared by the video editor's layout and the Image editor's (ImageWorkspace).
  const mediaPanel = (only?: MediaTab) => (
    <MediaPanel
      still={imageMode ? { text: <AddText onAdd={addText} still font={newTextFont} onFont={setNewTextFont} />, collage: (
        <CollagePanel
          collage={project.collage ?? null}
          background={project.image?.background ?? "#ffffff"}
          photos={collagePhotos(project).length}
          picked={Boolean(project.collage && selectedId && project.collage.cells.includes(selectedId))}
          onMake={() => void makeCollage().catch((err) => setError(`Couldn't make the collage: ${errorText(err)}`))}
          onNew={inDesktopApp ? () => void newCollage().catch((err) => setError(`Couldn't make the collage: ${errorText(err)}`)) : undefined}
          onChange={(c, step, background) => void relayoutCollage(c, step, background).catch((err) => setError(`Couldn't lay out the collage: ${errorText(err)}`))}
          onReplace={inDesktopApp ? () => void replaceCellPhoto().catch((err) => setError(`Couldn't replace the photo: ${errorText(err)}`)) : undefined}
        />
      ), frames: (
        <FramesPanel
          framed={project.clips.find((c) => c.frame)?.frame?.style ?? null}
          onFrame={(f) => void applyFrame(f).catch((err) => setError(`Couldn't put the frame on: ${errorText(err)}`))}
          mine={myFrames}
          onMine={(path) => void applyFrame({ id: path, label: "My frame", room: NO_ROOM }, path).catch((err) => setError(`Couldn't put the frame on: ${errorText(err)}`))}
          onImport={inDesktopApp ? () => importPictures("frames") : undefined}
          onForget={(path) => forgetPicture("frames", path)}
          onShape={
            imageMode && selected?.mediaId && !selected.frame
              ? (shape) => void frameShape(SHAPE_FRAMES.find((f) => f.id === shape)!.path).catch((err) => setError(`Couldn't frame the photo: ${errorText(err)}`))
              : undefined
          }
        />
      ), portrait: (
        <PortraitPanel
          status={portraitStatus}
          ready={Boolean(facesFound)}
          parts={Boolean(facesFound?.parts)}
          stack={fxLayer?.fx ?? []}
          faces={facesFound?.faces.length ?? 0}
          face={shownFace}
          onFace={setPortraitFace}
          onChange={setPortrait}
          onLook={portraitLook}
          onCompare={setComparing}
          onTool={setImageTool}
        />
      ), stickers: (
        <StickersPanel
          mine={myStickers}
          onAdd={(path) => void addStickerLayer(path, "Sticker", 0.4).catch(stickerFailed)}
          onForget={(path) => forgetPicture("stickers", path)}
          onImport={inDesktopApp ? () => importPictures("stickers") : undefined}
          onMake={stickerPhoto ? () => void makeSticker().catch((err) => setError(`Couldn't make the sticker: ${errorText(err)}`)).finally(() => setStickerNote(null)) : undefined}
          making={stickerNote}
        />
      ), size: (
          <>
            <button type="button" className="btn btn--secondary" onClick={() => void openPhoto()}>
              Open a photo as a new image
            </button>
            <ImageSizePanel project={project} api={api} onSize={setSizing} />
          </>
        ) } : undefined}
      media={project.media}
      landed={landed}
      preparing={preparing}
      captioning={captioning}
      previewReady={Object.fromEntries(
        project.media
          .filter((m) => m.source.previewCacheIds?.some((id) => cached[id] !== undefined))
          .map((m) => [m.id, Math.min(...(m.source.previewCacheIds ?? []).map((id) => cached[id] ?? 0))]),
      )}
      downloading={downloadingIds}
      onDownload={inDesktopApp ? (mediaId) => {
        const item = project.media.find((m) => m.id === mediaId);
        if (item) downloadForEditing(item);
      } : undefined}
      onImport={inDesktopApp ? () => void importFiles() : undefined}
      onAddMedia={addMedia}
      onRemoveMedia={(mediaId) => api.edit({ type: "removeMedia", mediaId })}
      onChangePicture={inDesktopApp ? (mediaId) => void changePicture(mediaId) : undefined}
      usedMedia={usedMedia}
      onRecordVoice={inDesktopApp ? openVoice : undefined}
      fx={(tab) => fxPanel(tab, false)}
      gifs={
        <GifPanel
          entries={library.filter((e) => Boolean(e.animated))}
          onAdd={(path) => void addGif(path)}
          onDrag={(path, e) => void dragGif(path, e)}
          onImport={() => void importGifs()}
          onDownload={downloadGif}
          onForget={(path) => changeLibrary((entries) => entries.filter((e) => e.path !== path))}
        />
      }
      soundFx={
        <SoundFxPanel
          entries={library.filter((e) => e.sfx || (e.kind === "audio" && preference("fxFromAnywhere")))}
          onAdd={(path) => void addGif(path)}
          onDrag={(path, e) => void dragGif(path, e)}
          onImport={() => void importSoundFx()}
          onDownload={downloadSound}
          onForget={(path) => changeLibrary((entries) => entries.map((e) => (e.path === path ? { ...e, sfx: undefined } : e)))}
        />
      }
      stickers={
        <StickersPanel
          video
          mine={myStickers}
          onAdd={(path) => void addVideoSticker(path).catch(stickerFailed)}
          onForget={(path) => forgetPicture("stickers", path)}
          onImport={inDesktopApp ? () => importPictures("stickers") : undefined}
        />
      }
      split={
        <SplitPanel
          cell={splitNow?.cell}
          used={splitNow ? usedBoxes(project, splitNow.cell.id).length : 0}
          showing={showingAt(project, playback.time).length}
          picked={splitNow?.clips.find((c) => c.id === selectedId)}
          aspect={frameOf(effective).width / frameOf(effective).height}
          onLayout={(layout) => {
            const id = splitNow?.cell.id ?? crypto.randomUUID();
            const at = playback.time;
            void changeSplit(id, (p) => withLayout(p, at, layout, id));
          }}
          onGrab={api.checkpoint}
          onGap={(gap) => splitNow && void changeSplit(splitNow.cell.id, (p) => rebox(p, (c) => (c.cell?.id === splitNow.cell.id ? { ...c.cell, gap } : undefined)), true)}
          onZoom={(zoom) => splitNow && void changeSplit(splitNow.cell.id, (p) => rebox(p, (c) => (c.cell && c.id === selectedId ? { ...c.cell, zoom } : undefined)), true)}
          onTakeOut={(all) => splitNow && api.commit(takeOut(projectRef.current, (c) => c.cell?.id === splitNow.cell.id && (all || c.id === selectedId)), false, all ? "Remove split screen" : "Take out of split screen")}
        />
      }
      only={only}
    />
  );
  // A painting tool paints the picked photo layer (a picture on this PC, on a layer that isn't locked or hidden), or a
  // new layer of its own.
  const paintsOn = (clip: Clip | null) => {
    const media = project.media.find((m) => m.id === clip?.mediaId);
    const track = project.tracks.find((t) => t.id === clip?.trackId);
    return clip && media?.source.image && media.source.local && !track?.locked && !track?.hidden ? clip.id : null;
  };
  const painting: Painting | undefined = paintTool
    ? {
        tool: paintTool,
        settings: paintSettings,
        colours: paintColours,
        clipId: editingMask ? selected!.id : paintsOn(selected),
        mask: editingMask,
        selection,
        canRemove: eraser === true,
        onGetEraser: () => void askForEraser(),
        saves,
        onNewLayer: newPaintLayer,
        onPainted: paintLayer,
        onMaskLive: (clipId, url) => setLiveMask(url ? { clipId, url } : (cur) => (cur?.clipId === clipId ? null : cur)),
        onMaskPainted: (clipId, mask) => flushSync(() => api.edit({ type: "setMask", clipId, mask })),
        onSymmetry: (symmetry) => setPaintSettings((p) => ({ ...p, symmetry })),
        onColour: (color, background) => changeColours((c) => (background ? { ...c, bg: color } : { ...c, fg: color })),
        onError: setError,
      }
    : undefined;
  const [itemMenu, setItemMenu] = useState<{ clipId: string; x: number; y: number } | null>(null);
  const preview = (
    <Preview
      onItemMenu={(clipId, x, y) => setItemMenu({ clipId, x, y })}
      editMask={!imageMode && rightTab === "mask"}
      split={
        splitNow && {
          id: splitNow.cell.id,
          boxes: splitShares(),
          filled: splitShares().map((_, i) => splitNow.clips.some((c) => c.cell?.box === i)),
          onAdd: (box, x, y) => setBoxMenu({ box, x, y }),
          onDrop: fillBox,
          onMove: (clipId, box) => {
            const clip = projectRef.current.clips.find((c) => c.id === clipId);
            if (!clip?.cell) return;
            const from = clip.cell.box;
            // It moved inside its own box on the way: in the new one it starts in the middle.
            void changeSplit(splitNow.cell.id, (p) => swapBoxes(applyEdit(p, { type: "updateClip", clipId, patch: { crop: NO_CROP } }), splitNow.cell.id, from, box), true, "Swap videos");
          },
        }
      }
      ratio={imageMode ? undefined : { value: settings.frameId, onChange: (frameId) => setSettings((prev) => ({ ...prev, frameId })) }}
      light={
        fxWindow && windowFx && hasPoint(windowFx.kind)
          ? { ...fxWindow, joined: true }
          : fxLayer && openLight && rightTab === "effects"
            ? { clipId: fxLayer.id, fxId: openLight.id }
            : undefined
      }
      silent={voiceSilent}
      painting={painting}
      follow={
        following && project.clips.some((c) => c.id === following.clipId)
          ? { cover: isVideo(project, project.clips.find((c) => c.id === following.clipId)!), percent: following.percent, onStart: (...asked) => void startFollow(...asked), onCancel: stopFollow }
          : undefined
      }
      picking={picking ? { clipId: picking.clipId, onPicked: (color) => endPick(color), onCancel: (unreadable) => endPick(undefined, unreadable) } : undefined}
      // Background tab → hold to see the original: that photo drawn as it was before its cut-out; live mask during a mask stroke.
      project={
        peek || liveMask || (comparing && fxLayer)
          ? {
              ...project,
              ...(peek && !imageMode ? { media: project.media.map((m) => (m.id === peek && m.original ? { ...m, source: m.original } : m)) } : {}),
              ...(liveMask || (peek && imageMode) || comparing
                ? {
                    clips: project.clips.map((c) => ({
                      ...c,
                      ...(comparing && c.id === fxLayer?.id ? { fx: c.fx?.filter((f) => !isPortrait(f.kind)) } : {}),
                      ...(liveMask && c.id === liveMask.clipId ? { mask: liveMask.url } : {}),
                      ...(peek && imageMode && c.id === peek ? { maskOff: true } : {}),
                    })),
                  }
                : {}),
            }
          : project
      }
      api={api}
      // An image is its first moment: arrow keys or an old playhead can't hide its layers.
      playback={imageMode ? { ...playback, time: 0, playing: false } : playback}
      frame={project.image ? { id: "image", label: "", ...project.image } : frameOf(effective)}
      still={
        imageMode && project.image
          ? {
              background: project.image.background,
              // View > Snap: the guides that show, and the grid's lines while it shows.
              snap: snap
                ? {
                    x: [...((showGuides && project.image.guides?.x) || []), ...(grid ? gridLines(project.image.width) : [])],
                    y: [...((showGuides && project.image.guides?.y) || []), ...(grid ? gridLines(project.image.height) : [])],
                  }
                : null,
              smart: snap && smartGuides,
              autoSelect,
              onCopy: (ids) => {
                // A stroke still being saved belongs on the copy too: the drag starts once it's there.
                if (saves.busy()) return null;
                const copies = ids.map(() => crypto.randomUUID());
                api.checkpoint();
                ids.forEach((clipId, i) => api.editLive({ type: "duplicateClip", clipId, newClipId: copies[i] }));
                pickLayers(copies);
                return copies;
              },
              onPick: pickLayers,
              onSwap: (a, b) => void swapCells(a, b).catch((err) => setError(`Couldn't swap the photos: ${errorText(err)}`)),
            }
          : undefined
      }
      maskView={imageMode ? maskView : null}
      faceMarks={imageTool === "portrait" && fxLayer && facesFound && facesFound.faces.length > 1 ? { clipId: fxLayer.id, faces: facesFound.faces, picked: shownFace, onPick: setPortraitFace } : undefined}
      selecting={selectTool ? { tool: selectTool, settings: selectSettings, selection, onChange: changeSelection, onWand: (p, mode) => void wand(p, mode).catch((err) => setError(`Couldn't select: ${errorText(err)}`)) } : undefined}
      selection={imageMode ? selection : null}
      duration={duration}
      selectedId={selectedId}
      picks={picks}
      onSelect={setSelectedId}
      onSnapshot={takeSnapshot}
      onDropShape={(item, x, y) => {
        // At the playhead, where it was let go (same undo step as adding it).
        const id = applyFx(item, undefined, playback.time);
        if (id) api.editLive({ type: "updateClip", clipId: id, patch: { x, y } });
      }}
      placeText={
        imageMode && imageTool === "text"
          ? (x, y, wrap) => {
              // Where the picture was clicked; it's typed into right there (Preview `TypeOn`), its words picked to type over.
              addText(undefined, { x, y }, wrap);
              pickTab("edit");
            }
          : undefined
      }
      onDropMedia={(mediaId, x, y) => {
        // Placed where it was let go, picked, in one undo step: the drop point keeps the same spot within the photo.
        const clipId = crypto.randomUUID();
        api.checkpoint();
        api.editLive({ type: "addClip", clipId, mediaId, at: playback.time, over: selectedId ?? undefined });
        api.editLive({ type: "updateClip", clipId, patch: { x, y } });
        setSelectedId(clipId);
      }}
      captionStatus={project.media.map((m) => captioning[m.id]).find(Boolean)}
      showCaptions={showCaptions}
      onToggleCaptions={toggleCaptions}
      onMakeCaptions={uncaptioned.length ? makeSpokenCaptions : undefined}
      onDownload={
        inDesktopApp
          ? (mediaId) => {
              const item = project.media.find((m) => m.id === mediaId);
              if (item && !downloadingIds.has(mediaId)) downloadForEditing(item);
            }
          : undefined
      }
      quality={
        inDesktopApp && previewHeights.length
          ? { height: links[0]?.previewHeight, heights: previewHeights, onChange: choosePreviewHeight }
          : undefined
      }
    />
  );
  // Image editor: Text needs a text (or nothing picked, to add one); the picture tabs need a picture.
  const picturePicked = Boolean(selected && showsPicture(project, selected));
  const canSelectSubject = Boolean(inDesktopApp && project.media.find((m) => m.id === selected?.mediaId && m.source.image && m.source.local));
  const runSelectSubject = () => void selectSubject().catch((err) => setError(`Couldn't select the subject: ${errorText(err)}`));
  const adjustPicked = Boolean(selected && isAdjustment(selected));
  const imageTabs = IMAGE_PANEL_TABS.map((t) => ({
    ...t,
    // An adjustment layer has only its settings (Adjust) and the assistant.
    disabled: adjustPicked
      ? !["adjust", "assistant"].includes(t.id)
      : t.id === "text"
        ? Boolean(selected && !isText(selected))
        : ["adjust", "filters", "effects", "background"].includes(t.id) && !picturePicked,
    // Said on hover (owner: greyed tabs gave no reason).
    why: t.id === "text" ? "Pick a text layer to change its text" : `Pick a photo layer to use ${t.label}`,
  }));
  // The Image editor's do-anything box (Ctrl K): what the picked layer can do first, then adding, the picture and the view.
  // Each of these also has a button somewhere; the box is the quick way to them.
  const moveLayer = (by: -1 | 1, clip = selected) => {
    if (!clip) return;
    const layers = layersOf(project);
    const next = layers[layers.findIndex((l) => l.clip.id === clip.id) + by];
    if (next) api.edit({ type: "moveTrack", trackId: clip.trackId, to: project.tracks.indexOf(next.track) });
  };
  const picked = selected ? layerName(selected, project) : "";
  const pickedGroup = selected ? project.tracks.find((t) => t.id === selected.trackId)?.group : undefined;
  /** Ctrl G: the picked layers into a new group ("Group 1", "Group 2"…), all still picked. */
  // Merge down's layers (every picked one, or the picked one and the one under it), Merge visible's and Flatten's (top first).
  const layerList = imageMode ? layersOf(project) : [];
  const mergeBelow = selected ? layerList[layerList.findIndex((l) => l.clip.id === selected.id) + 1] : undefined;
  const mergeIds = layerPicks.length ? layerPicks : selected && mergeBelow ? [selected.id, mergeBelow.clip.id] : [];
  const mergePicked = imageMode ? mergePlan(project, mergeIds) : null;
  const visibleIds = layerList.flatMap((l) => (l.track.hidden ? [] : [l.clip.id]));
  const groupLayers = () => {
    const ids = layerPicks.length ? layerPicks : selectedId ? [selectedId] : [];
    const trackIds = project.clips.filter((c) => ids.includes(c.id)).map((c) => c.trackId);
    if (!trackIds.length) return;
    const names = new Set(project.groups?.map((g) => g.name));
    let n = 1;
    while (names.has(`Group ${n}`)) n++;
    api.edit({ type: "groupLayers", trackIds, groupId: crypto.randomUUID(), name: `Group ${n}` });
  };
  const ungroupLayers = () => pickedGroup && api.edit({ type: "ungroup", groupId: pickedGroup });
  const turnCommands = (clip: Clip): Command[] => [
    { id: "turn", label: "Turn 90°", icon: "rotate", group: picked, run: () => turnLayer(clip, "turn") },
    { id: "flipv", label: "Flip vertical", icon: "flip", group: picked, run: () => turnLayer(clip, "flipv") },
    { id: "mirror", label: "Flip horizontal", icon: "flip", group: picked, run: () => turnLayer(clip, "mirror") },
  ];
  const pictureCommands = (clip: Clip): Command[] => [
    { id: "cut", label: "Remove background", detail: "keeps the subject, clears the rest", icon: "scissors", group: picked, disabled: !cutOutOf(clip), run: () => (setCutRequest(clip.id), pickTab("background")) },
    { id: "colour", label: "Remove a colour", detail: "green or blue screen", icon: "eyedropper", group: picked, run: () => (imageMode ? setColourRange(true) : pickTab("background")) },
    { id: "crop", label: "Crop", keys: "C", icon: "crop", group: picked, run: () => openCrop(clip, 0) },
    { id: "adjust", label: "Adjust colours", detail: "brightness, contrast, warmth…", icon: "sliders", group: picked, run: () => pickTab("adjust") },
    { id: "enhance", label: clip.adjust?.enhance ? "Turn Enhance off" : "Enhance", detail: "clearer and brighter in one click", icon: "wand", group: picked, run: () => api.edit({ type: "updateClip", clipId: clip.id, patch: { adjust: { ...clip.adjust, enhance: clip.adjust?.enhance ? 0 : 1 } } }) },
    { id: "aienhance", label: "AI enhance", detail: "clears blur, grain and blocky spots", icon: "wand", group: picked, disabled: !inDesktopApp || !project.media.find((m) => m.id === clip.mediaId)?.source.local, run: () => openEnhance(clip) },
    ...LOOKS.map((look): Command => ({ id: `look-${look.id}`, label: `${look.label} filter`, icon: "blend", group: picked, run: () => (applyFx({ kind: "filter", id: look.id }, clip.trackId, clip.start), pickTab("filters")) })),
    ...PICTURE_EFFECTS.filter((e) => STILL_EFFECTS.includes(e.id)).map((effect): Command => ({ id: `effect-${effect.id}`, label: `${effect.label} effect`, icon: "sparkle", group: picked, run: () => (applyFx({ kind: "effect", id: effect.id }, clip.trackId, clip.start), pickTab("effects")) })),
    ...(clip.look ? [{ id: "nolook", label: "Remove the filter", icon: "blend", group: picked, run: () => api.edit({ type: "updateClip", clipId: clip.id, patch: { look: undefined, lookAmount: undefined } }) } satisfies Command] : []),
    ...(clip.effect ? [{ id: "noeffect", label: "Remove the effect", icon: "sparkle", group: picked, run: () => api.edit({ type: "updateClip", clipId: clip.id, patch: { effect: undefined, effectStrength: undefined, effectSpeed: undefined } }) } satisfies Command] : []),
  ];
  const commands: Command[] = !imageMode
    ? []
    : [
        ...(selected
          ? [
              ...(picturePicked ? pictureCommands(selected) : []),
              ...(picturePicked || isShape(selected) ? turnCommands(selected) : []),
              ...(isText(selected) ? [{ id: "style", label: "Text style and font", icon: "text", group: picked, run: () => pickTab("text") } satisfies Command] : []),
              { id: "dup", label: "Duplicate layer", keys: "Ctrl J", icon: "copy", group: picked, run: () => duplicate() },
              { id: "layerstyle", label: "Layer style…", detail: "drop shadow, outer glow, stroke", icon: "sparkle", group: picked, run: () => setStyleOpen(true) },
              ...(!selected.mask
                ? [
                    { id: "maskreveal", label: "Add layer mask: reveal all", icon: "eye", group: picked, run: () => void addLayerMask(selected, "white") } satisfies Command,
                    { id: "maskhide", label: "Add layer mask: hide all", icon: "eyeOff", group: picked, run: () => void addLayerMask(selected, "black") } satisfies Command,
                  ]
                : [
                    { id: "maskoff", label: selected.maskOff ? "Enable layer mask" : "Disable layer mask", icon: "blend", group: picked, run: () => api.edit({ type: "maskOff", clipId: selected.id, off: !selected.maskOff }) } satisfies Command,
                    { id: "maskinvert", label: "Invert layer mask", keys: "Ctrl I", icon: "adjustment", group: picked, run: () => void invertLayerMask(selected).catch((err) => setError(`Couldn't invert the mask: ${errorText(err)}`)) } satisfies Command,
                    ...(picturePicked
                      ? [
                          {
                            id: "maskapply",
                            label: "Apply layer mask",
                            icon: "check",
                            group: picked,
                            disabled: !inDesktopApp || !project.media.find((m) => m.id === selected.mediaId)?.source.local,
                            run: () => void applyLayerMask(selected).catch((err) => setError(`Couldn't apply the mask: ${errorText(err)}`)),
                          } satisfies Command,
                        ]
                      : []),
                    { id: "maskdelete", label: "Delete layer mask", icon: "trash", group: picked, run: () => api.edit({ type: "setMask", clipId: selected.id, mask: null }) } satisfies Command,
                  ]),
              { id: "group", label: "Group layers", keys: "Ctrl G", icon: "folder", group: picked, run: groupLayers },
              { id: "ungroup", label: "Ungroup layers", keys: "Ctrl Shift G", icon: "folder", group: picked, disabled: !pickedGroup, run: ungroupLayers },
              // As photo editors: shows only where the layer under it has pixels (one step; Release undoes it).
              {
                id: "clipmask",
                label: selected.clipped ? "Release clipping mask" : "Create clipping mask",
                keys: "Ctrl Alt G",
                icon: "clipped",
                group: picked,
                disabled: !selected.clipped && !clipBase(project, { ...selected, clipped: true }),
                run: () => api.edit({ type: "updateClip", clipId: selected.id, patch: { clipped: selected.clipped ? undefined : true } }),
              },
              // Into the layer under it, which keeps its name (as photo editors do).
              layerPicks.length
                ? { id: "mergedown", label: "Merge layers", detail: "the picked ones into one", keys: "Ctrl E", icon: "chevronDown", group: picked, disabled: !mergePicked || !inDesktopApp, run: () => mergePicked && runMerge(mergeIds, layerName(mergePicked.layers[0].clip, project), "Merge layers") }
                : { id: "mergedown", label: "Merge down", detail: "into the layer under it", keys: "Ctrl E", icon: "chevronDown", group: picked, disabled: !mergePicked || !inDesktopApp, run: () => mergeBelow && runMerge(mergeIds, layerName(mergeBelow.clip, project), "Merge down") },
              { id: "up", label: "Move layer up", keys: "Ctrl ]", icon: "chevronUp", group: picked, run: () => moveLayer(-1) },
              { id: "down", label: "Move layer down", keys: "Ctrl [", icon: "chevronDown", group: picked, run: () => moveLayer(1) },
              { id: "delete", label: "Delete layer", keys: "Delete", icon: "trash", group: picked, run: remove },
            ] satisfies Command[]
          : []),
        { id: "addtext", label: "Add text", keys: "T", icon: "text", group: "Add", run: () => (addText(), pickTab("text")) },
        { id: "addshape", label: "Add a shape", keys: "U", icon: "star", group: "Add", run: () => setImageTool("shapes") },
        { id: "addphoto", label: "Add a photo", icon: "image", group: "Add", run: () => setImageTool("media") },
        { id: "remove", label: "Remove something from a photo", detail: "a person, a sign: paint over it", icon: "remove", group: "Picture", disabled: !inDesktopApp, run: () => setImageTool("remove") },
        { id: "newlayer", label: "New empty layer", detail: "to paint on", keys: "Ctrl Shift N", icon: "plus", group: "Add", disabled: !inDesktopApp, run: addPaintLayer },
        { id: "mergevisible", label: "Merge visible layers", keys: "Ctrl Shift E", icon: "copy", group: "Picture", disabled: !inDesktopApp || !mergePlan(project, visibleIds), run: () => runMerge(visibleIds, "Merged", "Merge visible") },
        // Every layer into one on the background colour; hidden layers go (they aren't in the picture).
        { id: "imagesize", label: "Image size…", detail: "everything grows or shrinks", keys: "Ctrl Alt I", icon: "fit", group: "Picture", run: () => setSizing("image") },
        { id: "canvassize", label: "Canvas size…", detail: "room round the layers", keys: "Ctrl Alt C", icon: "fit", group: "Picture", run: () => setSizing("canvas") },
        { id: "flatten", label: "Flatten image", detail: "every layer into one", icon: "copy", group: "Picture", disabled: !layerList.length || !inDesktopApp, run: () => runMerge([], "Flattened", "Flatten image") },
        ...ADJUSTMENT_KINDS.map((k): Command => ({ id: `adj-${k.kind}`, label: `${k.label} adjustment layer`, detail: "changes the layers under it", icon: "adjustment", group: "Add", run: () => addAdjustment(k.kind) })),
        ...layersOf(project).map((l): Command => ({ id: `layer-${l.clip.id}`, label: `Pick “${layerName(l.clip, project)}”`, icon: "eye", group: "Layers", run: () => setSelectedId(l.clip.id) })),
        ...IMAGE_SIZES.map((size): Command => ({ id: `size-${size.id}`, label: `Resize to ${size.label}`, detail: `${size.width} × ${size.height}`, icon: "fit", group: "Picture", run: () => api.edit({ type: "setImage", patch: { width: size.width, height: size.height } }) })),
        { id: "bg", label: "Background colour", detail: "and the picture's size", icon: "fit", group: "Picture", run: () => (setSelectedId(null), pickTab("edit")) },
        { id: "export", label: "Export picture", detail: "PNG or JPG", icon: "upload", group: "Picture", run: () => setExportOpen(true) },
        { id: "new", label: "New image", keys: "Ctrl N", icon: "plus", group: "Picture", run: () => setNewImageOpen(true) },
        { id: "newcollage", label: "New collage", detail: "from 2 to 9 photos", icon: "grid", group: "Picture", disabled: !inDesktopApp, run: () => void newCollage().catch((err) => setError(`Couldn't make the collage: ${errorText(err)}`)) },
        { id: "open", label: "Open a photo", detail: "as a new picture", keys: "Ctrl O", icon: "folder", group: "Picture", disabled: !inDesktopApp, run: () => void openPhoto() },
        { id: "batch", label: "Do many pictures at once", detail: "size, type, names, watermark, look, cut out", icon: "copy", group: "Picture", disabled: !inDesktopApp, run: () => setView("batch") },
        { id: "openpack", label: "Open a packed project", detail: "made with Pack this project", icon: "folder", group: "Picture", disabled: !inDesktopApp, run: () => void openPacked() },
        { id: "pack", label: "Pack this project", detail: "with its photos, to open on another PC", icon: "copy", group: "Picture", disabled: !inDesktopApp || !layerList.length, run: () => void packThisProject() },
        { id: "fit", label: "Zoom to fit", keys: "Ctrl 0", icon: "fit", group: "View", run: imageView.fit },
        { id: "z100", label: "Zoom to 100%", icon: "search", group: "View", run: () => imageView.zoomTo(100) },
      ];
  // The Image editor's menu bar: the same actions as the box, sorted into a photo editor's menus (greyed when the picked
  // layer can't do them).
  const menuItem = (id: string, label: string, keys?: string): MenuItem => {
    const c = commands.find((x) => x.id === id);
    return { id, label, keys: keys ?? c?.keys?.replace(/ /g, "+"), disabled: !c || c.disabled, run: () => c?.run() };
  };
  // Sent from the body: the key handlers read the pressed element.
  const pressKey = (key: string, ctrlKey = false) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true }));
  const imageMenus: Menu[] = !imageMode
    ? []
    : [
        { label: "File", items: [menuItem("new", "New image…"), menuItem("newcollage", "New collage…"), menuItem("open", "Open a photo…"), menuItem("openpack", "Open a packed project…"), "sep", menuItem("pack", "Pack this project…"), menuItem("export", "Export picture…"), "sep", menuItem("batch", "Do many pictures at once…")] },
        {
          label: "Edit",
          items: [
            { id: "undo", label: "Undo", keys: "Ctrl+Z", disabled: !api.canUndo, run: () => stepBack("undo") },
            { id: "redo", label: "Redo", keys: "Ctrl+Shift+Z", disabled: !api.canRedo, run: () => stepBack("redo") },
            "sep",
            { id: "cut", label: "Cut", keys: "Ctrl+X", disabled: !selected, run: () => selected && clipCommand("cut", selected, playback.time) },
            { id: "copy", label: "Copy", keys: "Ctrl+C", disabled: !selected, run: () => selected && clipCommand("copy", selected, playback.time) },
            { id: "paste", label: "Paste", keys: "Ctrl+V", disabled: !canPaste, run: pasteClip },
            menuItem("dup", "Duplicate layer"),
            menuItem("delete", "Delete layer"),
            "sep",
            { id: "clear", label: "Clear", keys: "Delete", disabled: !selection, run: () => runSelectionEdit("clear") },
            { id: "fillfg", label: "Fill with foreground colour", keys: "Alt+Backspace", disabled: !selection, run: () => runSelectionEdit("fg") },
            { id: "fillbg", label: "Fill with background colour", keys: "Ctrl+Backspace", disabled: !selection, run: () => runSelectionEdit("bg") },
            {
              id: "brushfromsel",
              label: "Make brush from selection",
              disabled: !selection,
              run: () => void brushFromSelection().catch((err) => setError(`Couldn't make a brush: ${errorText(err)}`)),
            },
            "sep",
            { id: "search", label: "Search actions…", keys: "Ctrl+K", run: () => pressKey("k", true) },
          ],
        },
        {
          label: "Image",
          items: [
            menuItem("imagesize", "Image size…"),
            menuItem("canvassize", "Canvas size…"),
            { id: "canvas", label: "Size presets and background…", run: () => setImageTool("size") },
            // One sub-menu instead of a row per size (critique: 7 near-identical rows); the current size ticked.
            {
              id: "resize",
              label: "Resize to",
              run: () => {},
              items: IMAGE_SIZES.map((size) => ({
                ...menuItem(`size-${size.id}`, size.label, `${size.width} × ${size.height}`),
                checked: project.image?.width === size.width && project.image?.height === size.height,
              })),
            },
            "sep",
            menuItem("crop", "Crop…"),
            menuItem("turn", "Turn 90°"),
            menuItem("mirror", "Flip horizontal"),
            menuItem("flipv", "Flip vertical"),
          ],
        },
        {
          label: "Layer",
          items: [
            menuItem("newlayer", "New layer"),
            {
              id: "adjustments",
              label: "New adjustment layer",
              run: () => {},
              items: ADJUSTMENT_KINDS.map((k) => menuItem(`adj-${k.kind}`, `${k.label}…`)),
            },
            menuItem("addtext", "New text layer"),
            menuItem("addshape", "New shape layer…"),
            menuItem("addphoto", "New photo layer…"),
            "sep",
            menuItem("dup", "Duplicate layer"),
            menuItem("group", "Group layers"),
            menuItem("ungroup", "Ungroup layers"),
            menuItem("mergedown", layerPicks.length ? "Merge layers" : "Merge down"),
            menuItem("mergevisible", "Merge visible"),
            menuItem("flatten", "Flatten image"),
            { id: "viacopy", label: "New layer via copy", keys: "Ctrl+J", disabled: !selection || !selected, run: () => runSelectionEdit("viaCopy") },
            { id: "viacut", label: "New layer via cut", keys: "Ctrl+Shift+J", disabled: !selection || !selected, run: () => runSelectionEdit("viaCut") },
            menuItem("layerstyle", "Layer style…"),
            {
              id: "layermask",
              label: "Layer mask",
              disabled: !selected,
              run: () => {},
              items: [
                menuItem("maskreveal", "Reveal all"),
                menuItem("maskhide", "Hide all"),
                menuItem("maskoff", selected?.maskOff ? "Enable" : "Disable"),
                menuItem("maskinvert", "Invert"),
                menuItem("maskapply", "Apply"),
                menuItem("maskdelete", "Delete"),
                { id: "maskselection", label: "Reveal selection", disabled: !selection || !selected, run: () => selected && void addLayerMask(selected, "selection") },
                { id: "maskoutside", label: "Hide selection", disabled: !selection || !selected, run: () => selected && void addLayerMask(selected, "outside") },
              ],
            },
            menuItem("clipmask", selected?.clipped ? "Release clipping mask" : "Create clipping mask"),
            menuItem("up", "Bring forward"),
            menuItem("down", "Send backward"),
            "sep",
            menuItem("delete", "Delete layer"),
          ],
        },
        {
          label: "Select",
          items: [
            { id: "all", label: "All", keys: "Ctrl+A", run: () => pressKey("a", true) },
            { id: "deselect", label: "Deselect", keys: "Ctrl+D", disabled: !selection, run: () => changeSelection(null) },
            { id: "reselect", label: "Reselect", keys: "Ctrl+Shift+D", disabled: !lastSelection.current, run: () => changeSelection(lastSelection.current) },
            { id: "inverse", label: "Inverse", keys: "Ctrl+Shift+I", disabled: !selection, run: () => selection && changeSelection(invertSelection(selection)) },
            "sep",
            { id: "subject", label: "Subject", disabled: !canSelectSubject || Boolean(selectNote), run: runSelectSubject },
            { ...menuItem("colour", "Colour range…"), disabled: !picturePicked },
            {
              id: "modify",
              label: "Modify",
              disabled: !selection,
              run: () => {},
              items: [
                { id: "feather", label: "Feather…", keys: "Shift+F6", run: () => setModifying("feather") },
                { id: "expand", label: "Expand…", run: () => setModifying("expand") },
                { id: "contract", label: "Contract…", run: () => setModifying("contract") },
              ],
            },
            "sep",
            ...layersOf(project).map((l): MenuItem => ({ id: `layer-${l.clip.id}`, label: layerName(l.clip, project), checked: l.clip.id === selectedId, run: () => setSelectedId(l.clip.id) })),
          ],
        },
        {
          label: "Filter",
          items: [
            // Ticks show what the picked layer has on.
            { ...menuItem("enhance", "Enhance"), checked: Boolean(selected?.adjust?.enhance) },
            menuItem("aienhance", "AI enhance…"),
            menuItem("adjust", "Adjust colours…"),
            menuItem("cut", "Remove background"),
            "sep",
            // In submenus, as Photoshop groups its filters: listed out, the menu ran past the bottom of the window.
            {
              id: "looks",
              label: "Filters",
              checked: Boolean(selected?.look),
              run: () => {},
              items: [...LOOKS.map((look) => ({ ...menuItem(`look-${look.id}`, look.label), checked: selected?.look === look.id })), menuItem("nolook", "Remove the filter")],
            },
            {
              id: "effects",
              label: "Effects",
              checked: Boolean(selected?.effect),
              run: () => {},
              items: [
                ...PICTURE_EFFECTS.filter((e) => STILL_EFFECTS.includes(e.id)).map((effect) => ({ ...menuItem(`effect-${effect.id}`, effect.label), checked: selected?.effect === effect.id })),
                menuItem("noeffect", "Remove the effect"),
              ],
            },
            "sep",
            ...FX_GROUPS.map((g) => ({
              id: `fx-${g.id}`,
              label: g.label,
              run: () => {},
              // Portrait effects need the face found first: the Portrait tool's sliders.
              items: LAYER_FX.filter((l) => l.group === g.id).map((l) => ({ id: `fx-${l.kind}`, label: `${l.label}…`, disabled: !fxLayer, run: () => (isPortrait(l.kind) ? setImageTool("portrait") : openFxWindow(l.kind)) })),
            })),
          ],
        },
        {
          label: "View",
          items: [
            { id: "in", label: "Zoom in", keys: "Ctrl++", run: imageView.zoomIn },
            { id: "out", label: "Zoom out", keys: "Ctrl+-", run: imageView.zoomOut },
            menuItem("fit", "Fit on screen"),
            menuItem("z100", "100%"),
            { id: "z200", label: "200%", run: () => imageView.zoomTo(200) },
            "sep",
            { id: "rulers", label: "Rulers", keys: "Ctrl+R", checked: rulers, run: toggleRulers },
            { id: "grid", label: "Grid", keys: "Ctrl+'", checked: grid, run: toggleGrid },
            { id: "guides", label: "Guides", keys: "Ctrl+;", checked: showGuides, run: toggleGuides },
            { id: "lockguides", label: "Lock guides", keys: "Ctrl+Alt+;", checked: guidesLocked, run: toggleGuidesLocked },
            { id: "smartguides", label: "Smart guides", checked: smartGuides, run: toggleSmartGuides },
            { id: "snap", label: "Snap", keys: "Ctrl+Shift+;", checked: snap, run: toggleSnap },
            { id: "clearguides", label: "Clear guides", disabled: !project.image?.guides, run: () => api.edit({ type: "setImage", patch: { guides: { x: [], y: [] } } }) },
            "sep",
            { id: "panels", label: "Show or hide panels", keys: "Tab", run: () => pressKey("Tab") },
            { id: "fullscreen", label: "Full screen", keys: "F11", checked: fullScreen, run: () => toggleFullScreen() },
          ],
        },
        {
          label: "Window",
          items: [
            { id: "assistant", label: "Assistant", run: () => pickTab("assistant") },
            "sep",
            { id: "home", label: "Home", run: () => go("home") },
            { id: "projects", label: "Projects", run: () => go("projects") },
            { id: "editor", label: "Video editor", run: () => go("editor") },
            { id: "library", label: "Exports", run: () => go("library") },
            { id: "settings", label: "Settings", run: () => go("settings") },
          ],
        },
        { label: "Help", items: [{ id: "welcome", label: "Welcome guide", run: () => setWelcoming(true) }] },
      ];
  // Its options bar: the tool, then what the picked layer can do right now.
  const toolNow = IMAGE_TOOLS.find((t) => t.id === imageTool) ?? IMAGE_TOOLS[0];
  const imageOptions = imageMode && (
    <>
      <span className="image-ws__opt-tool">
        <Icon name={toolNow.icon} size={14} />
        {toolNow.label}
      </span>
      <span className="image-ws__opt-sep" />
      {paintTool ? (
        <PaintOptions tool={paintTool} settings={paintSettings} onChange={setPaintSettings} eraser={eraser} onGetEraser={() => void askForEraser()} onStopEraser={() => void cancelCaptions(ERASER_ID)} />
      ) : selectTool ? (
        <SelectOptions
          tool={selectTool}
          settings={selectSettings}
          onChange={setSelectSettings}
          onSubject={canSelectSubject ? runSelectSubject : undefined}
          busy={selectNote || undefined}
          onDeselect={selection ? () => changeSelection(null) : undefined}
        />
      ) : (
        // The current tool's options (owner: like Photoshop); adding text, shapes and photos is the tools' job.
        <ImageOptions
          tool={imageTool}
          clip={selected}
          kind={!selected ? null : isAdjustment(selected) ? "adjustment" : isText(selected) ? "text" : selected.shape ? "shape" : "photo"}
          name={picked}
          onChange={(patch, live) => selected && (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch })}
          onCheckpoint={api.checkpoint}
          onCommand={(id) => commands.find((c) => c.id === id && !c.disabled)?.run()}
          picks={layerPicks.length}
          autoSelect={autoSelect}
          onAutoSelect={toggleAutoSelect}
          isOff={(id) => {
            const c = commands.find((x) => x.id === id);
            return !c || Boolean(c.disabled);
          }}
        />
      )}
      <span className="image-ws__opt-end">
        <button type="button" className="btn btn--icon" aria-label="Undo" disabled={!api.canUndo} onClick={() => stepBack("undo")}>
          <Icon name="undo" size={14} />
        </button>
        <button type="button" className="btn btn--icon" aria-label="Redo" disabled={!api.canRedo} onClick={() => stepBack("redo")}>
          <Icon name="redo" size={14} />
        </button>
        <ZoomSelect view={imageView} />
      </span>
    </>
  );
  const maskPanel = (clip: Clip) => (
    <MaskPanel
      clip={clip}
      layerWidth={maskLayerWidth ?? project.image?.width ?? 1}
      onCheckpoint={api.checkpoint}
      onChange={(patch) => api.editLive({ type: "updateClip", clipId: clip.id, patch })}
      onInvert={() => void invertLayerMask(clip).catch((err) => setError(`Couldn't invert the mask: ${errorText(err)}`))}
    />
  );
  const tabOff = imageMode && imageTabs.some((t) => t.id === rightTab && t.disabled);
  useEffect(() => {
    if (tabOff) setRightTab(adjustPicked ? "adjust" : "edit");
  }, [tabOff, adjustPicked]);
  const panelBody = (
    <>
      {!imageMode && (
        <div className="segmented app__groups" role="group" aria-label="Kind of settings">
          {PANEL_GROUPS.map((g) => (
            <button key={g.id} type="button" aria-pressed={g.id === (groupShown ?? panelGroup.current.id)} onClick={() => pickGroup(g)}>
              {g.label}
            </button>
          ))}
        </div>
      )}
      <div className="app__tabs">
        {imageMode ? (
          <IconTabs tabs={imageTabs} value={imageTabs.find((t) => t.id === rightTab && !t.disabled)?.id ?? "edit"} onPick={pickTab} label="Properties" idPrefix="right-tab" />
        ) : (
          <IconTabs
            tabs={PANEL_TABS.filter((t) => panelGroup.current.tabs.includes(t.id))}
            value={tabGroup ? (rightTab as (typeof PANEL_TABS)[number]["id"]) : null}
            onPick={pickTab}
            label="Right panel"
            idPrefix="right-tab"
          />
        )}
      </div>
      {!imageMode && picks.length > 0 && (
        <div className="app__picks" role="status">
          <div>
            <strong>{picks.length} clips picked</strong>
            {selected && <span className="truncate">Settings below: {selected.text ?? project.media.find((m) => m.id === selected.mediaId)?.name ?? "the block"}</span>}
          </div>
          <button type="button" className="btn" onClick={() => groupPicks(!oneGroup)}>
            {oneGroup ? "Ungroup" : "Group"}
          </button>
        </div>
      )}
      {imageMode && (rightTab === "filters" || rightTab === "effects") && picturePicked && selected ? (
        // Image editor: the tiles go into the picked layer; the one it has is marked.
        <aside className="export" aria-label={rightTab === "filters" ? "Filters" : "Effects"}>
          <div className="export__body is-edit">
            {/* Each under its own name: the Effects tab has both the layer's preset look and its effect. */}
            {selected.look && (rightTab === "filters" || LOOKS.some((l) => l.id === selected.look && "preset" in l)) && (
              <fieldset className="insp__group">
                <legend>{LOOKS.find((l) => l.id === selected.look)?.label}</legend>
                <Slider
                  id="image-look-strength"
                  label="Strength"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selected.lookAmount ?? 1}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onCheckpoint={api.checkpoint}
                  onChange={(lookAmount) => api.editLive({ type: "updateClip", clipId: selected.id, patch: { lookAmount } })}
                />
                <button type="button" className="btn btn--ghost fx-detail__remove" onClick={() => api.edit({ type: "updateClip", clipId: selected.id, patch: { look: undefined, lookAmount: undefined } })}>
                  Remove
                </button>
              </fieldset>
            )}
            {rightTab === "effects" && selected.effect && (
              <fieldset className="insp__group">
                <legend>{PICTURE_EFFECTS.find((e) => e.id === selected.effect)?.label}</legend>
                {EFFECT_SETTINGS[selected.effect]?.includes("strength") && (
                  <Slider
                    id="image-effect-strength"
                    label="Strength"
                    min={0}
                    max={strengthMax(selected.effect)}
                    step={1}
                    value={selected.effectStrength ?? 50}
                    format={(v) => String(Math.round(v))}
                    onCheckpoint={api.checkpoint}
                    onChange={(effectStrength) => api.editLive({ type: "updateClip", clipId: selected.id, patch: { effectStrength } })}
                  />
                )}
                <button
                  type="button"
                  className="btn btn--ghost fx-detail__remove"
                  onClick={() => api.edit({ type: "updateClip", clipId: selected.id, patch: { effect: undefined, effectStrength: undefined, effectSpeed: undefined } })}
                >
                  Remove
                </button>
              </fieldset>
            )}
            {rightTab === "effects" && fxLayer?.fx?.length ? (
              <LayerFxStack
                stack={fxLayer.fx}
                open={shownFx}
                onOpen={setShownFx}
                onCheckpoint={api.checkpoint}
                onChange={(fx, live) => (live ? api.editLive : api.edit)({ type: "updateClip", clipId: fxLayer.id, patch: { fx } })}
              />
            ) : null}
            {fxPanel(rightTab, false)}
          </div>
        </aside>
      ) : fxOpen && (FX_TABS as readonly string[]).includes(rightTab) ? (
        fxPanel(rightTab as FxTab, true)
      ) : rightTab === "transcript" ? (
        <Transcript
          project={project}
          api={api}
          playback={playback}
          seek={playback.seek}
          captionStatus={project.media.map((m) => captioning[m.id]).find(Boolean)}
          onMakeCaptions={uncaptioned.length ? makeSpokenCaptions : undefined}
          onCancelCaptions={makingCaptions.length ? () => stopCaptions() : undefined}
          onSaveSrt={inDesktopApp ? () => void saveCaptionsFile() : undefined}
          onOpenCaptions={inDesktopApp ? () => void openCaptions() : undefined}
          siteCaptions={siteCaptions?.length ? siteCaptions : undefined}
          siteCaption={captionTarget()?.captions?.url}
          onSiteCaptions={loadSiteCaptions}
        />
      ) : rightTab === "captions" ? (
        <CaptionsPanel
          project={project}
          api={api}
          playback={playback}
          onSaveSrt={inDesktopApp ? () => void saveCaptionsFile() : undefined}
          onOpenCaptions={inDesktopApp ? () => void openCaptions() : undefined}
        />
      ) : rightTab === "assistant" ? (
        <AssistantPanel api={api} current={currentProject} playhead={currentTime} seek={playback.seek} request={aiAsk} onRequested={() => setAiAsk(null)} />
      ) : rightTab === "sound" && selected?.mediaId ? (
        <KeyContext.Provider value={keying}>
          <SoundPanel
            clip={keyClip ?? selected}
            media={project.media.find((m) => m.id === selected.mediaId)}
            onChange={(patch, live) => (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch })}
            onCheckpoint={api.checkpoint}
          />
        </KeyContext.Provider>
      ) : rightTab === "voice" ? (
        <VoicePanel
          playback={playback}
          onStart={(mute) => {
            voiceAt.current = playback.time;
            setVoiceLevels([]);
            setVoiceSilent(mute);
            if (!playback.playing) playback.toggle();
          }}
          onStop={(take) => {
            playback.pause();
            setVoiceSilent(false);
            // The live clip stays until the take is on the timeline in its place.
            return placeVoice(take).finally(() => setVoiceLevels(null));
          }}
          onLevel={(level) => setVoiceLevels((levels) => levels && [...levels, level])}
          onBack={() => setRightTab(panelBack.current)}
          onClose={() => {
            setRightTab(panelBack.current);
            toggleRight();
          }}
        />
      ) : (
        // Edit: the selected clip's settings (and the captions' style).
        <aside className="export" aria-label="Clip settings">
          <div className="export__body is-edit">
          {/* The Image editor's Document block says it with nothing picked. */}
          {!selected && selectedId !== SHOWN_CAPTIONS && (rightTab === "text" ? <AddText onAdd={addText} still={imageMode} font={newTextFont} onFont={setNewTextFont} /> : !imageMode && (
            <div className="panel-empty">
              <Icon name="pointer" size={28} />
              <h3>Nothing picked</h3>
              <p>Click a clip on the timeline to change it here.</p>
              <dl>
                <dt>Frame</dt>
                <dd>{frameOf(effective).label.split(" (")[0]}</dd>
                <dt>Length</dt>
                <dd>{formatClock(duration)}</dd>
                <dt>Clips</dt>
                <dd>{project.clips.length}</dd>
              </dl>
            </div>
          ))}
          {/* Nothing picked in the Image editor: the picture's own size and background. */}
          {imageMode && !selected && rightTab !== "text" && <DocumentSummary project={project} api={api} onSize={setSizing} />}
          {rightTab === "edit" && selected && isBlock(selected) && (
            <p className="export__hint">
              {selected.effect ? "Effects" : "Filters"} have their own settings.{" "}
              <button type="button" className="btn btn--ghost" onClick={() => openFx(selected.id, selected.effect ? "effects" : "filters")}>
                Open its settings
              </button>
            </p>
          )}
          {/* A targeted mask's own settings: first for a layer with pixels, under the settings for an adjustment layer. */}
          {imageMode && selected && maskEdit === selected.id && selected.mask && !isAdjustment(selected) && maskPanel(selected)}
          {selected && isAdjustment(selected) && (
            <AdjustmentPanel
              key={selected.id}
              project={project}
              clip={selected}
              onCheckpoint={api.checkpoint}
              onChange={(adjustment) => api.editLive({ type: "updateClip", clipId: selected.id, patch: { adjustment } })}
            />
          )}
          {imageMode && selected && isAdjustment(selected) && maskEdit === selected.id && selected.mask && maskPanel(selected)}
          {selected && selectedTrack && !isBlock(selected) && !isAdjustment(selected) && (
            <KeyContext.Provider value={keying}>
            <Inspector
              key={selected.id}
              section={(CLIP_TABS as readonly string[]).includes(rightTab) ? (rightTab as ClipSection) : "edit"}
              clip={keyClip ?? selected}
              track={selectedTrack}
              media={project.media.find((m) => m.id === selected.mediaId)}
              onDownload={
                inDesktopApp
                  ? () => {
                      const item = project.media.find((m) => m.id === selected.mediaId);
                      if (item && !downloadingIds.has(item.id)) downloadForEditing(item);
                    }
                  : undefined
              }
              downloading={Boolean(selected.mediaId && downloadingIds.has(selected.mediaId))}
              onRelink={(item) => void relink(item)}
              behind={
                imageMode || selected.cell || !showsPicture(project, selected)
                  ? undefined
                  : {
                      now: behindOf(project, selected),
                      picture: behindPicture(project, selected),
                      onPick: () => void pickBehind(selected.id),
                      onAll: project.clips.some((c) => c.id !== selected.id && !c.cell && showsPicture(project, c)) ? () => api.commit(behindAll(projectRef.current, selected.id), false, "Behind all videos") : undefined,
                      onAllNow: behindAll(project, selected.id) === project,
                    }
              }
              onPickColour={() => startPick(selected)}
              onEnhance={inDesktopApp ? () => openEnhance(selected) : undefined}
              onAddText={addText}
              textFont={newTextFont}
              onTextFont={setNewTextFont}
              still={imageMode}
              imageSize={project.image}
              onCutOut={cutOutOf(selected)}
              startCut={cutRequest === selected.id}
              onCutStarted={() => setCutRequest(null)}
              onRestore={() =>
                imageMode
                  ? api.edit({ type: "setMask", clipId: selected.id, mask: null })
                  : selected.mediaId && api.edit({ type: "cutOut", mediaId: selected.mediaId, own: { clipId: selected.id, mediaId: crypto.randomUUID() } })
              }
              onPeek={(on) => setPeek(on ? (imageMode ? selected.id : (selected.mediaId ?? null)) : null)}
              onPreview={(from, seconds) => {
                const back = playback.time;
                playback.seek(from);
                if (!playback.playing) playback.toggle();
                window.setTimeout(() => {
                  playback.pause();
                  // After the clock's last ticks (it stops a frame or two late), which would move the playhead on again.
                  requestAnimationFrame(() => requestAnimationFrame(() => playback.seek(back)));
                }, seconds * 1000 + 150);
              }}
              trackName={trackLabel(project, selectedTrack)}
              onChange={(patch, live) =>
                "curve" in patch ? retime(selected, () => ({ type: "updateClip", clipId: selected.id, patch }), live) : (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch })
              }
              onDuration={
                !selected.mediaId || project.media.find((m) => m.id === selected.mediaId)?.source.image
                  ? (seconds, live) => setLength(selected, seconds, live)
                  : undefined
              }
              onSpeed={(speed) => api.edit({ type: "setSpeed", clipId: selected.id, speed })}
              onTurn={(how) => (imageMode ? turnLayer(selected, how) : api.edit({ type: "updateClip", clipId: selected.id, patch: turned(selected, how) }))}
              onCheckpoint={api.checkpoint}
              onFormat={(format) => selected.mediaId && api.edit({ type: "setMediaFormat", mediaId: selected.mediaId, ...format })}
              onSplit={split}
              onDuplicate={() => duplicate()}
              onOpenCrop={() => openCrop(selected, imageMode ? 0 : playback.time)}
              onCutSilences={
                selected.mediaId && project.media.find((m) => m.id === selected.mediaId)?.hasAudio && !project.media.find((m) => m.id === selected.mediaId)?.source.image
                  ? () => void cutSilences()
                  : undefined
              }
              cuttingSilences={cuttingSilences}
              onReframe={!selected.cell && project.media.some((m) => m.id === selected.mediaId && m.hasVideo && !m.source.image) ? () => void autoReframe() : undefined}
              reframing={reframing}
              onFollow={!selected.mediaId || showsPicture(project, selected) ? () => askFollow(selected) : undefined}
              onSplitChapters={
                selected.mediaId &&
                project.media
                  .find((m) => m.id === selected.mediaId)
                  ?.source.chapters?.some((ch) => ch.start > selected.in + 0.2 && ch.start < selected.out - 0.2)
                  ? () => api.edit({ type: "splitByChapters", clipId: selected.id })
                  : undefined
              }
              onDelete={remove}
              canSplit={inPicked(playback.time)}
            />
            </KeyContext.Provider>
          )}
          </div>
        </aside>
      )}
    </>
  );

  // Opens the video's own page: log in or play it there, then "Fetch this video" (top bar and Home).
  const fetchErrorAction = folderGone && error === folderGone.text
    ? {
        label: "Choose folder",
        onClick: () => {
          const choose = folderGone.dir === backupDir ? chooseBackupDir : folderGone.dir === downloadsDir ? chooseDownloadsDir : chooseOutputDir;
          void choose().then(() => setError((now) => (now === folderGone.text ? null : now)));
        },
      }
    : pageAction
    ? { label: pageAction.label, onClick: () => void openSignIn(pageAction.link).catch((err) => setError(errorText(err))) }
    : undefined;

  return (
    <div className={imageMode ? "app app--image" : "app"} style={{ "--side-w": `${sideWidth}px`, "--panel-w": `${roomFor(panelWidth, leftOpen && inEditor ? sideWidth : 0, PANEL_WIDTH)}px` } as CSSProperties}>
      <Ambient active={theme.glass} />
      <Tooltip />
      {fullScreen && (
        // No title bar in full screen: the way back shows at the top edge, as in a browser's full screen.
        <div className="fullscreen-exit">
          <button type="button" className="fullscreen-exit__btn" onClick={() => toggleFullScreen(false)}>
            <Icon name="minimize" size={14} />
            Exit full screen
            <kbd>Esc</kbd>
          </button>
        </div>
      )}
      {imageMode && colourRange && selected && picturePicked && (
        <ColourRangePanel
          clip={selected}
          onChange={(patch, live) => (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch })}
          onCheckpoint={api.checkpoint}
          onPick={() => startPick(selected)}
          onClose={() => setColourRange(false)}
        />
      )}
      {fetchReview.dialog}
      {pickingModel && <CaptionsModelDialog onClose={() => setPickingModel(false)} onPick={(model) => { setCaptionsModel(model); setPickingModel(false); makeSpokenCaptions(pickedSong.current); }} />}
      <NewImageDialog
        open={newImageOpen}
        // The open picture first.
        recent={projects.filter((p) => p.image).sort((a, b) => Number(b.id === projectId) - Number(a.id === projectId))}
        openId={project.image ? projectId : undefined}
        onCreate={(width, height, background) => {
          setNewImageOpen(false);
          void startProject(newImageProject(width, height, background));
        }}
        onOpenPhoto={() => {
          setNewImageOpen(false);
          void openPhoto();
        }}
        onOpenProject={(id) => {
          setNewImageOpen(false);
          // The open one just stays (reopening it would drop its undo steps).
          if (id !== projectId || !project.image) void openProject(id);
        }}
        onClose={() => setNewImageOpen(false)}
      />
      {modifying && imageMode && <SelectModifyDialog kind={modifying} onApply={(by) => modifySelection(modifying, by)} onClose={() => setModifying(null)} />}
      {styleOpen && imageMode && selected && (
        <LayerStyleDialog
          style={selected.style}
          onChange={(style, live) => (live ? api.editLive : api.edit)({ type: "updateClip", clipId: selected.id, patch: { style } })}
          onCheckpoint={api.checkpoint}
          onClose={() => setStyleOpen(false)}
        />
      )}
      {exportOpen && inEditor && (
        <ExportDialog sub={imageMode && !project.media.length ? "Untitled image" : projectName(project)} picture={imageMode} onClose={closeExport}>
          <ExportPanel
            settings={effective}
            onChange={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            plan={plan ?? planExport(toExport, effective)}
            cutModeApplies={cutModeApplies(toExport, effective)}
            hasPicture={hasPicture}
            still={imageMode ? project.image : undefined}
            stillPicture={imageMode && project.image ? () => composeCanvas(project, { width: project.image!.width, height: project.image!.height }) : undefined}
            onAddToQueue={() => {
              addToQueue();
              // Queued: the Queue button next to Export shows it, so the pop-up's job is done.
              closeExport();
            }}
            facts={() => exportFacts(project, effective, showCaptions)}
            onPreset={(frameId, fill) => {
              setSettings((prev) => ({ ...prev, frameId }));
              // Every video and picture fits or fills the new frame, as one undo step (a split screen's fill their boxes).
              const pictures = project.clips.filter((c) => showsPicture(project, c) && !c.cell);
              const next = pictures.reduce((p, c) => applyEdit(p, { type: "updateClip", clipId: c.id, patch: { fill } }), project);
              if (next !== project) api.commit(next, false);
            }}
            queuedCount={queuedCount}
            outputDir={outputDir}
            folder={exportFolder ?? outputDir}
            measure={!inDesktopApp ? undefined : imageMode ? measurePicture : measureVideo}
            recentFolders={recentExportFolders}
            onFolder={inDesktopApp ? (dir) => void pickExportFolder(dir).catch((err) => setError(errorText(err))) : undefined}
            fastEncoder={exportOnGpu ? fastEncoder : "the processor"}
          />
        </ExportDialog>
      )}
      <Toolbar
        queue={<QueueDock queue={queue} freshId={freshId} />}
        onExport={inEditor ? () => setExportOpen(true) : undefined}
        url={url}
        onUrlChange={(next) => {
          setUrl(next);
          setError(null);
        }}
        onFetch={(link) => void fetchSource(link)}
        fetching={busy}
        fetchStep={busy ? fetchStep : null}
        error={error}
        errorAction={fetchErrorAction}
        onDismissError={() => setError(null)}
        hideLink={view === "home"}
        canCheckSite={inDesktopApp && siteChecks.available}
        onSetUpSiteCheck={
          inDesktopApp
            ? () => {
                setView("settings");
                // The key field is at the foot of Settings: bring it into view once the page is drawn.
                window.setTimeout(() => document.getElementById("vt-key")?.focus(), 100);
              }
            : undefined
        }
        onImport={inDesktopApp ? () => void importFiles() : undefined}
        inputRef={urlRef}
        menu={inEditor ? mainMenu(false) : undefined}
        image={
          imageMode && project.image
            ? {
                start: <MenuBar menus={imageMenus} />,
                middle: <CommandBox commands={commands} onAsk={(text) => (pickTab("assistant"), setAiAsk({ id: crypto.randomUUID(), text }))} />,
                end: null,
              }
            : undefined
        }
        update={
          updates.status.kind === "available"
            ? { label: `Update to v${updates.status.version}`, onClick: () => void installUpdate() }
            : updates.status.kind === "installing"
              ? { label: `Updating${updates.status.percent === null ? "…" : ` ${updates.status.percent}%`}` }
              : undefined
        }
      />

      {!inEditor && mainMenu(true)}

      <main className="app__work">
        <CrashGuard place={view}>
        {view === "home" && (
          <Home
            onImport={inDesktopApp ? () => void importFiles() : undefined}
            onNewImage={() => setNewImageOpen(true)}
            url={url}
            onUrlChange={(next) => {
              setUrl(next);
              setError(null);
            }}
            onFetch={(link) => void fetchSource(link)}
            fetching={busy}
            fetchStep={busy ? fetchStep : null}
            error={error}
            errorAction={fetchErrorAction}
            onDismissError={() => setError(null)}
            canCheckSite={inDesktopApp && siteChecks.available}
            onSetUpSiteCheck={
              inDesktopApp
                ? () => {
                    setView("settings");
                    window.setTimeout(() => document.getElementById("vt-key")?.focus(), 100);
                  }
                : undefined
            }
            busy={busy}
            projects={projects}
            currentId={project.clips.length || project.media.length ? projectId : null}
            onOpenProject={(id) => (id === projectId ? setView("editor") : void openProject(id))}
            onNewProject={() => newProject()}
            onDeleteProject={(id) => void removeProject(id)}
            onRenameProject={(id, name) => void renameProject(id, name)}
            onDuplicateProject={(id) => void duplicateProject(id)}
            recent={shownExports}
            outputDir={outputDir}
            updates={{ ...updates, install: installUpdate }}
            onOpenWelcome={() => setWelcoming(true)}
            onSeeProjects={() => setView("projects")}
          />
        )}
        {view === "projects" && (
          <Projects
            projects={projects}
            currentId={project.clips.length || project.media.length ? projectId : null}
            onOpenProject={(id) => (id === projectId ? setView("editor") : void openProject(id))}
            onNewProject={() => newProject()}
            onNewImage={() => setNewImageOpen(true)}
            onDeleteProject={(id) => void removeProject(id)}
            onRenameProject={(id, name) => void renameProject(id, name)}
            onDuplicateProject={(id) => void duplicateProject(id)}
          />
        )}
        {view === "media" && (
          <MediaLibrary
            entries={library}
            said={said}
            onUsePart={(hit) => void placeSaidPart(hit)}
            onImportGifs={inDesktopApp ? () => void importGifs() : undefined}
            onDownloadGif={inDesktopApp ? downloadGif : undefined}
            onImportSounds={inDesktopApp ? () => void importSoundFx() : undefined}
            onDownloadSound={inDesktopApp ? downloadSound : undefined}
            onAdd={(path) => void importFiles([path])}
            onSave={(path, saved) => changeLibrary((entries) => entries.map((e) => (e.path === path ? { ...e, saved } : e)))}
            onThumbnail={(path, thumbnail) => changeLibrary((entries) => entries.map((e) => (e.path === path ? { ...e, thumbnail } : e)))}
            onForget={(path) => changeLibrary((entries) => entries.filter((e) => e.path !== path))}
          />
        )}
        {batchSeen && (
          // Kept while other pages show, so a run goes on (and its pictures stay) when you look elsewhere.
          <div style={{ display: view === "batch" ? "contents" : "none" }}>
            <ManyPictures saveFolder={outputDir} copied={batchCopied} dropTo={batchDrop} onProgress={setBatchProgress} />
          </div>
        )}
        {view === "downloads" && <Downloads queue={queue} folderPath={downloadsDir} onChooseFolder={inDesktopApp ? () => void chooseDownloadsDir() : undefined} onAdd={(path) => void importFiles([path])} />}
        {view === "history" && (
          <History
            history={fetchHistory}
            onFetchAgain={(link) => {
              setView("editor");
              void fetchSource(link);
            }}
            onRemove={(links) => changeFetchHistory(fetchHistory.filter((e) => !links.includes(e.url)))}
          />
        )}
        {view === "settings" && (
          <Settings
            outputDir={outputDir}
            onChooseOutputDir={inDesktopApp ? () => void chooseOutputDir() : undefined}
            downloadsDir={downloadsDir}
            onChooseDownloadsDir={inDesktopApp ? () => void chooseDownloadsDir() : undefined}
            backupDir={backupDir}
            onChooseBackupDir={inDesktopApp ? () => void chooseBackupDir() : undefined}
            theme={theme}
            onTheme={chooseTheme}
            maxRunning={maxRunning}
            onMaxRunning={chooseMaxRunning}
            links={linkSettings}
            updates={{ ...updates, install: installUpdate }}
            onResetPanels={resetPanels}
          />
        )}
        {view === "library" && (
          <Library
            jobs={exported}
            queue={queue}
            onHide={setExportHidden}
            onDelete={inDesktopApp ? (job) => void deleteExport(job) : undefined}
            outputDir={outputDir}
            onChooseOutputDir={inDesktopApp ? () => void chooseOutputDir() : undefined}
            onOpenWorkspace={() => setView("editor")}
          />
        )}
        {imageMode && project.image ? (
          <ImageWorkspace
            // Cut out and Crop act on the picked photo, so they wait for one.
            tools={IMAGE_TOOLS.map((tool) =>
              tool.id === "cutout" || tool.id === "crop" ? { ...tool, disabled: !(selected && showsPicture(project, selected)) } : tool,
            )}
            activeTool={imageTool}
            onTool={(id) => {
              if (id === "cutout") return pickTab("background");
              if (id === "crop") return selected && openCrop(selected, 0);
              // A panel's tool picked again closes its panel.
              setImageTool((now) => (now === id && id !== "move" && !PAINT_TOOLS.includes(id) ? "move" : id));
            }}
            options={imageOptions}
            doc={{ name: project.media.length ? projectName(project) : "Untitled image", ...project.image }}
            // The Text tool has no panel: a click on the picture types (its styles are in the top bar and the Text tab).
            flyout={imageTool !== "move" && imageTool !== "hand" && imageTool !== "text" && !paintTool && !selectTool ? mediaPanel(imageTool as MediaTab) : null}
            colours={<ColourSquares colours={paintColours} onChange={changeColours} />}
            selectionSize={selectionSize}
            rulers={rulers}
            grid={grid}
            guides={{
              lines: project.image?.guides ?? { x: [], y: [] },
              show: showGuides,
              locked: guidesLocked,
              onChange: (lines) => api.edit({ type: "setImage", patch: { guides: lines } }),
            }}
            canvas={preview}
            note={merging ? "Merging…" : undefined}
            view={imageView}
            properties={panelBody}
            layers={
              dockTab === "history" ? (
                <HistoryPanel
                  history={api.history}
                  layerCount={layersOf(project).length}
                  // Back or forward that many steps, as Undo / Redo pressed that many times.
                  onStep={(by) => stepBack(by < 0 ? "undo" : "redo", Math.abs(by))}
                  onLayers={() => setDockTab("layers")}
                />
              ) : (
              <LayersPanel
                onHistory={() => setDockTab("history")}
                project={project}
                api={api}
                selectedId={selectedId}
                onSelect={setSelectedId}
                picks={layerPicks}
                onPick={pickLayers}
                maskEdit={maskEdit}
                onMaskEdit={setMaskEdit}
                maskView={maskView}
                onMaskView={setMaskView}
                onDuplicate={() => duplicate()}
                onAddAdjustment={addAdjustment}
                menu={[
                  menuItem("dup", "Duplicate layer"),
                  menuItem("group", "Group layers"),
                  menuItem("ungroup", "Ungroup layers"),
                  menuItem("layerstyle", "Layer style…"),
                  menuItem("up", "Bring forward"),
                  menuItem("down", "Send backward"),
                  "sep",
                  menuItem("crop", "Crop…"),
                  menuItem("turn", "Turn 90°"),
                  menuItem("mirror", "Flip horizontal"),
                  "sep",
                  menuItem("maskreveal", "Add layer mask: reveal all"),
                  menuItem("maskhide", "Add layer mask: hide all"),
                  menuItem("maskoff", selected?.maskOff ? "Enable layer mask" : "Disable layer mask"),
                  menuItem("maskapply", "Apply layer mask"),
                  menuItem("maskdelete", "Delete layer mask"),
                  "sep",
                  menuItem("delete", "Delete layer"),
                ]}
              />
              )
            }
          />
        ) : inEditor && (
          <div
            className="app__editor"
            style={timelineHeight ? ({ "--tl-h": `${timelineHeight}px` } as CSSProperties) : undefined}
          >
            <div className="app__top">
              {leftOpen && mediaPanel()}
              {leftOpen && <EdgeResizer edge="right" width={sideWidth} limits={SIDE_WIDTH} label="Media panel width" onResize={resizeSide} />}
              {preview}
              {/* The right panel beside the preview; the timeline spans the full width under both. */}
              {rightOpen && <EdgeResizer edge="left" width={panelWidth} limits={PANEL_WIDTH} label="Right panel width" onResize={resizePanel} />}
              {/* Stays mounted when closed so it can slide away; inert keeps it out of Tab and clicks. */}
              <div className={`app__panel${rightOpen ? "" : " is-closed"}`} inert={!rightOpen}>
                {panelBody}
              </div>
            </div>
            <TimelineDivider height={timelineHeight} onResize={resizeTimeline} />
            <TimelineEditor
              project={project}
              api={api}
              revealed={revealed}
              playback={playback}
              duration={duration}
              selectedId={selectedId}
              picks={picks}
              onPick={(ids, main) => {
                setSelectedTransition(null);
                pickLayers(ids, main);
              }}
              onSelect={(id) => {
                setSelectedTransition(null);
                setLayerPicks([]);
                setSelectedId(id);
                // Like a transition: a filter or effect block opens its settings panel in its own tab (Edit is only for clips).
                const clip = project.clips.find((c) => c.id === id);
                if (clip && isBlock(clip)) openFx(clip.id, clip.effect ? "effects" : "filters");
                // A clip (a video with an effect inside too) shows its own settings, like the popular editor: from the
                // Filters, Effects, Transitions or Shapes tiles, Edit (or Sound when it was left open: `soundOpen`).
                else if (clip && (FX_TABS as readonly string[]).includes(rightTab)) {
                  setFxDetail(null);
                  setRightTab(soundOpen && project.media.find((m) => m.id === clip.mediaId)?.hasAudio ? "sound" : "edit");
                }
              }}
              selectedTransition={transitionClip?.id ?? null}
              onOpenFx={(id, tab) => {
                setSelectedTransition(null);
                setSelectedId(id);
                openFx(id, tab);
              }}
              onOpenSound={(id) => {
                if (rightTab !== "sound" && rightTab !== "voice") panelBack.current = rightTab;
                setSelectedId(id);
                setSoundOpen(true);
                setRightTab("sound");
                if (!rightOpen) toggleRight();
              }}
              onSelectTransition={(id) => {
                setSelectedId(id);
                setSelectedTransition(id);
                openFx(id, "transitions");
              }}
              onSplit={split}
              onDuplicate={() => duplicate()}
              onCutSilences={() => void cutSilences()}
              cuttingSilences={cuttingSilences}
              onMarkBeats={(every) => void markBeats(every)}
              findingBeats={findingBeats}
              onDelete={remove}
              onAddText={() => addText()}
              keyframe={keying ? { on: keyHere, disabled: !keyOnClip, toggle: toggleKeyframe } : null}
              onRecordVoice={inDesktopApp ? openVoice : undefined}
              recording={recording}
              onDropFx={applyFx}
              onClipCommand={clipCommand}
              canPaste={canPaste}
              canPasteEffects={canPasteEffects}
              onAiEdit={aiEdit}
              onCover={(choice) => void chooseCover(choice)}
            />
          </div>
        )}
        </CrashGuard>
      </main>


      <TextMenu />
      {boxMenu && splitNow && (
        <ContextMenu
          x={boxMenu.x}
          y={boxMenu.y}
          label="Pick a video for this box"
          items={[
            ...project.media
              .filter((m) => m.hasVideo && !m.missing)
              .map((m) => {
                const thumb = m.source.thumbnail ?? (m.source.image ? m.source.previewUrl : undefined);
                return { label: m.name, icon: (m.source.image ? "image" : "film") as IconName, picture: thumb && !thumb.includes("#t=") ? thumb : undefined, onClick: () => fillBox(boxMenu.box, m.id) };
              }),
            ...(inDesktopApp ? ["sep" as const, { label: "Import a video…", icon: "upload" as const, onClick: () => void importIntoBox(boxMenu.box) }] : []),
          ]}
          onClose={() => setBoxMenu(null)}
        />
      )}
      {itemMenu &&
        (() => {
          const clip = project.clips.find((c) => c.id === itemMenu.clipId);
          if (!clip) return null;
          const picture = showsPicture(project, clip);
          const patch = (p: Partial<Clip>) => api.edit({ type: "updateClip", clipId: clip.id, patch: p });
          const run = (cmd: ClipCommand) => clipCommand(cmd, clip, playback.time);
          const items: CtxMenuItem[] = [
            { label: "Copy", icon: "copy", onClick: () => run("copy") },
            { label: "Cut", icon: "scissors", onClick: () => run("cut") },
            ...(canPaste ? [{ label: "Paste", icon: "clipboard" as const, onClick: () => run("paste") }] : []),
            { label: "Duplicate", icon: "plus", onClick: () => run("duplicate") },
            "sep",
            // Size 1 is full frame for a photo or video; for text or a shape it would blow it up, so they only get Center.
            ...(picture ? [{ label: "Reset size and position", icon: "rotate" as const, onClick: () => patch({ size: 1, x: 0.5, y: 0.5, aspect: undefined, fill: false }) }] : []),
            { label: imageMode ? "Centre on the picture" : "Centre in frame", icon: "fit", onClick: () => patch({ x: 0.5, y: 0.5 }) },
            ...(picture ? [{ label: imageMode ? "Fill the picture" : "Fill the frame", icon: "maximize" as const, onClick: () => patch({ fill: !clip.fill }) }] : []),
            "sep",
            ...(picture || (imageMode && isShape(clip))
              ? [
                  { label: imageMode ? "Flip horizontal" : "Mirror", icon: "flip" as const, onClick: () => run("mirror") },
                  { label: imageMode ? "Turn 90°" : "Rotate 90°", icon: "rotate" as const, onClick: () => run("rotate") },
                ]
              : []),
            ...(picture ? [{ label: "Crop…", icon: "crop" as const, onClick: () => run("crop") }] : []),
            { label: "Bring forward", icon: "chevronUp", onClick: () => moveLayer(-1, clip) },
            { label: "Send backward", icon: "chevronDown", onClick: () => moveLayer(1, clip) },
            ...(!imageMode && picture
              ? [
                  "sep" as const,
                  { label: "Copy effects", icon: "sparkle" as const, onClick: () => run("copyEffects") },
                  ...(canPasteEffects ? [{ label: "Paste effects", icon: "clipboard" as const, onClick: () => run("pasteEffects") }] : []),
                ]
              : []),
            "sep",
            { label: "Delete", icon: "trash", danger: true, onClick: () => run("delete") },
          ];
          return <ContextMenu x={itemMenu.x} y={itemMenu.y} label="Clip" items={items} onClose={() => setItemMenu(null)} />;
        })()}
      {closeDialog}
      {fxWindow && windowFx && (
        <FxWindow
          key={fxWindow.fxId}
          fx={windowFx}
          onChange={(patch) => {
            const clip = projectRef.current.clips.find((c) => c.id === fxWindow.clipId);
            if (clip?.fx) api.editLive({ type: "updateClip", clipId: clip.id, patch: { fx: clip.fx.map((f) => (f.id === fxWindow.fxId ? { ...f, ...patch } : f)) } });
          }}
          onOk={() => setFxWindow(null)}
          onCancel={() => {
            api.undo();
            setFxWindow(null);
          }}
        />
      )}
      {sizing && project.image && (
        <PictureSizeDialog
          mode={sizing}
          width={project.image.width}
          height={project.image.height}
          background={project.image.background}
          onDone={(width, height, anchor, background) => {
            setSizing(null);
            if (sizing === "image") resizeImage(width, height);
            else void resizeCanvas(width, height, anchor, background).catch((err) => setError(`Couldn't change the canvas size: ${errorText(err)}`));
          }}
          onCancel={() => setSizing(null)}
        />
      )}
      {enhancing && (
        <EnhanceDialog
          target={enhancing}
          onClose={() => setEnhancing(null)}
          onVideo={(enhanced) => {
            setEnhancing(null);
            api.edit({ type: "updateClip", clipId: enhancing.clipId, patch: { enhanced } });
            const clip = projectRef.current.clips.find((c) => c.id === enhancing.clipId);
            const wanted = clip && enhanceWanted({ ...clip, enhanced }, project.media.find((m) => m.id === clip.mediaId));
            if (wanted) makeEnhanced(wanted);
          }}
          onPhoto={async (path) => {
            const { source, width, height } = await openLayerSource(path);
            api.edit({ type: "paint", clipId: enhancing.clipId, source, newMediaId: crypto.randomUUID(), by: "enhance" });
            // Image editor, twice as big: a photo that is the picture, pixel for pixel, makes the picture that big too.
            const image = projectRef.current.image;
            if (image && width === image.width * 2 && height === image.height * 2 && Math.max(width, height) <= MAX_IMAGE_SIDE) resizeImage(width, height, true);
            setEnhancing(null);
          }}
        />
      )}
      {croppingClip && (
        <CropDialog
          frame={cropping.frame}
          failed={cropping.failed}
          aspect={cropping.aspect}
          crop={croppingClip.crop}
          straighten={croppingClip.straighten}
          pixels={cropping.pixels}
          onDone={(crop, shape, straighten) => {
            // A video clip refits its crop to the frame.
            if (imageMode && cropping.frame) cropLayer(croppingClip.id, cropping.aspect, crop, straighten, shape && SHAPES.find((s) => s.id === shape)?.path);
            else updatePhotoClip(croppingClip, () => ({ crop }));
            setCropping(null);
          }}
          onCancel={() => setCropping(null)}
        />
      )}
      {welcoming && (
        <WelcomeDialog
          onImport={inDesktopApp ? () => void importFiles() : undefined}
          onPasteLink={() => (urlRef.current ?? document.getElementById("home-link"))?.focus()}
          busy={busy}
          onClose={() => setWelcoming(false)}
        />
      )}
      {dragging && (
        <div className="app__drop" role="status">
          <span>{imageMode ? "Drop to add as layers" : "Drop to import into Media"}</span>
        </div>
      )}
    </div>
  );
}
