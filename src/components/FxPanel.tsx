import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { inDesktopApp } from "../lib/engine";
import { captureThumbnail, draw } from "../lib/thumbnail";
import type { ClipPatch } from "../project/actions";
import { VIDEO_ADJUSTMENTS, strengthMax, EFFECT_SETTINGS, EFFECT_TABS, FILTER_TABS, adjustMin, LOOKS, PICTURE_EFFECTS, PRESET_TABS, TIME_EFFECTS, blockLabel, isLut, lookFilter, lookSteps, stepDefs, tearDefs, type FxItem, type PresetTab } from "../project/effects";
import { TRANSITION_KINDS, TRANSITION_TABS, clipEnd, clipLength, mediaTimeAt, showsPicture, type Clip, type Project, type Transition } from "../project/model";
import { SHAPES, SHAPE_TABS } from "../project/shapes";
import { LAYER_FX, fxFilter, isDrawn, newLayerFx, type LayerFxKind } from "../project/layerFx";
import { useTime, type Playback } from "../project/usePlayback";
import { drawnFx } from "../lib/compose";
import { lightPicture } from "../lib/lightOverlay";
import { Icon } from "./Icon";
import { EMPTY_GROUP, useGroupBar } from "./GroupBar";
import { LutTiles, useLuts } from "./LutTiles";
import { Slider } from "./Inspector";
import { PanelHead } from "./SoundPanel";
import { Select } from "./Select";
import { beginFxDrag } from "./TimelineEditor";
import "./FxPanel.css";

export type FxTab = "filters" | "effects" | "transitions" | "shapes";

const TILE_WIDTH = 160;
/** A Light & texture tile's photo (16:9, as the tiles show the picture), in px: the effects are sized to it. */
const LIGHT_TILE = [80, 45] as const;
/** Lines, dots, pieces and tiles a share of the picture wide are specks on a tile: these tiles show them bigger. */
const TILE_SIZES: Partial<Record<LayerFxKind, { size: number }>> = {
  glass: { size: 1.2 },
  mosaic: { size: 1.8 },
  crosshatch: { size: 3 },
  woodcut: { size: 2.5 },
  pointillism: { size: 2 },
  lowpoly: { size: 1 },
  pixel: { size: 1.5 },
  stitch: { size: 2 },
};
// Short: the frame usually comes straight from the preview's player, which is cheap.
const SETTLE_MS = 150;

/** The frame the preview's player shows right now, if it's that picture and can be read: instant, unlike opening the video again. */
function shownFrame(url: string, mediaTime: number): string | undefined {
  const video = [...document.querySelectorAll<HTMLVideoElement>(".preview__pictures video")].find(
    (v) => v.getAttribute("src") === url && v.readyState >= 2 && Math.abs(v.currentTime - mediaTime) < 0.25,
  );
  return video?.videoWidth ? draw(video, video.videoWidth, video.videoHeight, TILE_WIDTH) : undefined;
}

/** The top visible picture under the playhead, if it can be read here. */
function pictureAt(project: Project | undefined, time: number): { url: string; image?: boolean; hls?: boolean; mediaTime: number } | null {
  if (!inDesktopApp || !project) return null;
  const order = project.tracks.filter((t) => !t.hidden).map((t) => t.id);
  const clip = project.clips
    .filter((c) => order.includes(c.trackId) && showsPicture(project, c) && time >= c.start && time < clipEnd(c))
    .sort((a, b) => order.indexOf(a.trackId) - order.indexOf(b.trackId) || b.start - a.start)[0];
  const media = clip ? project.media.find((m) => m.id === clip.mediaId) : undefined;
  if (!clip || !media?.source.previewUrl || media.source.live) return null;
  return {
    url: media.source.previewUrl,
    image: media.source.image,
    hls: media.source.previewHls,
    mediaTime: media.source.image ? 0 : mediaTimeAt(clip, time),
  };
}

/**
 * A tab of tiles to drag onto the timeline; clicking a tile (or Enter) puts it at the playhead instead.
 * Filters show the current frame at the playhead with each filter's CSS; effects and transitions loop on Craftora's cat.
 */
/**
 * Effects that look the same in every frame, so they mean something on a still picture. Halftone is offered no more
 * (Effects > Art > Comic print took its place); pictures that have it still draw it.
 */
export const STILL_EFFECTS = ["blur", "mirror", "bars", "vignette", "rgb-split", "pixelate", "neon", "soft-glow", "duotone"];

export function FxPanel({
  tab,
  project,
  playback,
  onPick,
  block,
  transition,
  onBlockChange,
  onBlockDuration,
  onTransitionChange,
  onApplyToAll,
  onRemoveBlock,
  onCheckpoint,
  detail,
  onBack,
  onClose,
  still,
  onAddFx,
}: {
  tab: FxTab;
  project?: Project;
  playback: Playback;
  onPick: (item: FxItem) => void;
  /** The selected filter, effect or Adjust-layer block (a clip with no media and `look`, `effect` or `adjust`). */
  block?: Clip;
  /** The clip whose transition (from the clip before it) is selected, and the longest it may be (seconds). */
  transition?: { clip: Clip; max: number };
  onBlockChange?: (patch: ClipPatch, live?: boolean) => void;
  onBlockDuration?: (seconds: number, live?: boolean) => void;
  onTransitionChange?: (transition: Transition | null, live?: boolean) => void;
  onApplyToAll?: () => void;
  onRemoveBlock?: () => void;
  onCheckpoint?: () => void;
  /** Show the selected item's settings as their own panel (tiles hidden). Claude sets it when the item is clicked on the timeline. */
  detail?: boolean;
  /** Back: from the settings to this tab's tiles. */
  onBack?: () => void;
  /** X: close the right panel. */
  onClose?: () => void;
  /** The Image editor: a click adds the tile; no timeline words. */
  still?: boolean;
  /** The Image editor's Light & texture tiles: adds that effect to the picked photo's stack (none: no photo picked). */
  onAddFx?: (kind: LayerFxKind) => void;
}) {
  const [frame, setFrame] = useState<string>();
  /** The Image editor's Effects tab: which presets show (Simple, Fx, B&W). */
  const [presetTab, setPresetTab] = useState<PresetTab | "light" | "blur" | "art">("simple");
  // Light & texture tiles: each effect on a tile-sized photo (its own SVG filter, as layerFx.ts sizes one).
  // Only the Image editor's Effects tab shows them.
  const lightTiles = useMemo(() => LAYER_FX.map((l) => ({ ...l, filter: still && tab === "effects" ? fxFilter([newLayerFx(l.kind, "tile")], ...LIGHT_TILE, (piece) => lightPicture(piece, true)) : undefined })), [still, tab === "effects"]);
  // Radial and zoom blur and the artistic effects are drawn, not filtered: their tiles are the photo drawn with them.
  const [drawnTiles, setDrawnTiles] = useState<Partial<Record<LayerFxKind, string>>>({});
  // Their tone, sharpen and posterize steps are SVG filters: defined once for the tiles' pictures.
  const presetDefs = useMemo(() => stepDefs(PRESET_TABS.flatMap((t) => t.looks.flatMap((id) => lookSteps(id)))), []);
  const [queries, setQueries] = useState<Record<FxTab, string>>({
    filters: "",
    effects: "",
    transitions: "",
    shapes: "",
  });
  const rawQuery = queries[tab];
  const query = rawQuery.trim().toLowerCase();
  const setQuery = (value: string) => setQueries((prev) => ({ ...prev, [tab]: value }));
  const matches = (label: string, id: string) => !query || label.toLowerCase().includes(query) || id.toLowerCase().includes(query);
  /** Each tool tab's own tabs (Simple, Fx, B&W…): the tiles of the one picked, or of all of them while searching. */
  const [subs, setSubs] = useState<Record<FxTab, string>>({ filters: "simple", effects: "camera", transitions: "fade", shapes: "basic" });
  const sub = subs[tab];
  const subTabs: readonly { id: string; label: string }[] = { filters: still || !inDesktopApp ? FILTER_TABS : [...FILTER_TABS, { id: "lut", label: "LUTs" }], effects: EFFECT_TABS, transitions: TRANSITION_TABS, shapes: SHAPE_TABS }[tab];
  const showing = (inSub: boolean, label: string, id: string) => (query ? matches(label, id) : inSub);
  const { luts, error: lutError, add: addLuts, remove: forgetLut } = useLuts(tab === "filters" && !still && inDesktopApp);
  const { bar: lutGroups, moveTo: moveLut, inOpen } = useGroupBar("looks", luts.map((l) => l.id));
  // LUT files dropped on the window while this tab shows are added here, as picked ones are (App.tsx sends them).
  const lutTab = tab === "filters" && sub === "lut" && !still && inDesktopApp;
  useEffect(() => {
    if (!lutTab) return;
    const drop = (e: Event) => {
      e.preventDefault();
      void addLuts((e as CustomEvent<string[]>).detail);
    };
    window.addEventListener("craftora-luts", drop);
    return () => window.removeEventListener("craftora-luts", drop);
  });
  const shownLuts = luts.filter((l) => showing(sub === "lut", l.name, l.name) && (sub !== "lut" || Boolean(query) || inOpen(l.id)));
  const showAdjust = !still && showing(sub === "simple", "Adjust layer", "layer");
  // Filters: the Image editor's presets are in its Effects tab instead.
  const looks = (query ? FILTER_TABS.flatMap((t) => t.looks) : (FILTER_TABS.find((t) => t.id === sub)?.looks ?? []))
    .map((id) => LOOKS.find((l) => l.id === id)!)
    .filter((look) => !(still && "preset" in look) && matches(look.label, look.id));
  const presets = (PRESET_TABS.find((t) => t.id === presetTab)?.looks ?? []).map((id) => LOOKS.find((l) => l.id === id)!).filter((look) => matches(look.label, look.id));
  const stillEffects = PICTURE_EFFECTS.filter((e) => STILL_EFFECTS.includes(e.id) && matches(e.label, e.id));
  const videoEffects = PICTURE_EFFECTS.filter((e) => e.category !== "old" && e.category !== "still" && showing(e.category === sub, e.label, e.id));
  const timeEffects = TIME_EFFECTS.filter((e) => showing(sub === "speed", e.label, e.id));
  const betweenTransitions = TRANSITION_KINDS.filter((t) => showing(Boolean(TRANSITION_TABS.find((s) => s.id === sub)?.kinds.includes(t.kind)), t.label, t.kind));
  const fades = (
    [
      { id: "in", label: "Fade in" },
      { id: "out", label: "Fade out" },
    ] as const
  ).filter((f) => showing(sub === "fade", f.label, f.id));
  const shapes = SHAPES.filter((s) => showing(Boolean(SHAPE_TABS.find((t) => t.id === sub)?.shapes.includes(s.id)), s.label, s.id));
  const shownRef = useRef(false);
  useEffect(() => {
    if (!still || (presetTab !== "blur" && presetTab !== "art")) return;
    let stop = false;
    const img = new Image();
    img.onload = () => {
      if (stop) return;
      const source = document.createElement("canvas");
      [source.width, source.height] = [img.naturalWidth || 160, img.naturalHeight || 90];
      source.getContext("2d")!.drawImage(img, 0, 0, source.width, source.height);
      try {
        const tiles = LAYER_FX.filter((l) => l.group === presetTab && isDrawn(l.kind)).map((l) => [l.kind, drawnFx(source, { ...newLayerFx(l.kind, "tile"), ...TILE_SIZES[l.kind] }).toDataURL()]);
        setDrawnTiles((old) => ({ ...old, ...Object.fromEntries(tiles) }));
      } catch {
        // A picture from another site can't be read back: those tiles show it plain.
      }
    };
    img.src = frame || "/craftora.png";
    return () => {
      stop = true;
    };
  }, [still, presetTab, frame]);
  const capturedKey = useRef("");
  const { playing } = playback;
  const time = useTime(playback, (t) => (playing ? 0 : t));

  // Grab one small frame when Filters is opened and when the playhead settles; never while playing.
  useEffect(() => {
    // The presets in the Image editor's Effects tab show the photo too.
    if (tab !== "filters" && !(still && tab === "effects")) {
      shownRef.current = false;
      return;
    }
    if (playing) return;
    let cancelled = false;
    const delay = shownRef.current ? SETTLE_MS : 0;
    const timer = window.setTimeout(() => {
      shownRef.current = true;
      const pic = pictureAt(project, time);
      if (!pic) {
        capturedKey.current = "";
        setFrame(undefined);
        return;
      }
      const key = `${pic.url}|${pic.image ? "img" : pic.mediaTime.toFixed(2)}`;
      if (key === capturedKey.current) return;
      const shown = pic.image ? undefined : shownFrame(pic.url, pic.mediaTime);
      if (shown) {
        capturedKey.current = key;
        setFrame(shown);
        return;
      }
      void captureThumbnail(pic.url, pic.image, pic.hls, pic.mediaTime, TILE_WIDTH).then((url) => {
        if (cancelled) return;
        capturedKey.current = url ? key : "";
        setFrame(url);
      });
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, playing, time, project]);

  const tile = (item: FxItem, label: string, look?: string, shape?: (typeof SHAPES)[number], picture?: string) => (
    <button
      key={`${item.kind}-${item.id}`}
      type="button"
      aria-pressed={still && block ? (item.kind === "filter" && block.look === item.id) || (item.kind === "effect" && block.effect === item.id) : undefined}
      className={`fx-tile is-${item.kind === "filter" || item.kind === "adjust" ? "filter" : item.kind === "shape" ? "shape" : item.kind === "fade" ? `fade-${item.id}` : item.id}`}
      title={still || isLut(item.id) ? undefined : "Drag onto the timeline, or click to add at the playhead"}
      onPointerDown={(e: ReactPointerEvent) => {
        if (e.button === 0) beginFxDrag(item, e);
      }}
      onClick={() => onPick(item)}
    >
      <span className="fx-tile__stage">
        {shape ? (
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <path
              d={shape.path}
              fill={shape.line ? "none" : "currentColor"}
              fillRule="evenodd"
              stroke={shape.line ? "currentColor" : undefined}
              strokeWidth={shape.line ? 8 : undefined}
              strokeLinecap={shape.line ? "round" : undefined}
              strokeLinejoin={shape.line ? "round" : undefined}
            />
          </svg>
        ) : (
          <>
            <img
              // Filters and effects show the picture under the playhead (the picked photo in the Image editor); Craftora's
              // cat until that frame is ready, when nothing is there, and on transitions (two clips).
              src={picture ?? ((item.kind !== "transition" && item.kind !== "fade" && frame) || "/craftora.png")}
              className={item.kind !== "transition" && item.kind !== "fade" && frame ? "is-frame" : undefined}
              alt=""
              draggable={false}
              style={look ? { filter: look } : undefined}
            />
            {item.kind === "transition" && <img className="is-next" src="/craftora.png" alt="" draggable={false} />}
          </>
        )}
      </span>
      <span className="fx-tile__name">{label}</span>
      <span className="fx-tile__add" aria-hidden="true">
        <Icon name="plus" size={14} />
      </span>
    </button>
  );

  const checkpoint = onCheckpoint ?? (() => {});
  const sec = (v: number) => `${v.toFixed(1)} s`;
  const activeTransition = tab === "transitions" ? transition?.clip.transition : undefined;
  // A video's own Adjust is in Edit: on a clip, Filters only has its filter.
  const selectedBlock =
    (tab === "effects" && block?.effect) || (tab === "filters" && (block?.look || (block && !block.mediaId && !block.effect && block.adjust))) ? block : undefined;
  // Inside a video or picture (not a block of its own): it lasts the whole clip, and Remove takes off only the filter or effect.
  const inClip = Boolean(selectedBlock?.mediaId);

  if (detail && ((transition && activeTransition) || selectedBlock)) {
    const title =
      transition && activeTransition
        ? "Transition"
        : selectedBlock?.effect
          ? "Effect"
          : selectedBlock?.look
            ? "Filter"
            : "Adjust layer";
    const sub =
      transition && activeTransition
        ? (TRANSITION_KINDS.find((t) => t.kind === activeTransition.kind)?.label ?? activeTransition.kind)
        : selectedBlock
          ? `${tab === "effects" ? PICTURE_EFFECTS.find((e) => e.id === selectedBlock.effect)?.label : blockLabel(selectedBlock)}${inClip ? " · in this clip" : ""}`
          : "";
    return (
      <section className="fx-panel" aria-labelledby="fx-detail-title">
        <PanelHead id="fx-detail-title" title={title} sub={sub} onBack={onBack ?? (() => {})} onClose={onClose ?? (() => {})} />
        {transition && activeTransition && (
          <>
            <div className="insp__field">
              <label htmlFor="fx-trans-kind">Type</label>
              <Select<Transition["kind"]>
                id="fx-trans-kind"
                value={activeTransition.kind}
                options={TRANSITION_KINDS.map((t) => ({ value: t.kind, label: t.label }))}
                onChange={(kind) => onTransitionChange?.({ ...activeTransition, kind })}
              />
            </div>
            <Slider
              id="fx-trans-duration"
              label="Duration"
              min={0.1}
              max={Math.max(0.1, transition.max)}
              step={0.1}
              value={Math.min(transition.max, activeTransition.duration)}
              format={sec}
              onCheckpoint={checkpoint}
              onChange={(duration) => onTransitionChange?.({ ...activeTransition, duration }, true)}
            />
            {/* How loud the sound stays in the middle of the transition (model.ts `transitionGain`). */}
            <Slider
              id="fx-trans-volume"
              label="Volume"
              min={0}
              max={1}
              step={0.01}
              value={activeTransition.volume ?? 1}
              format={(v) => `${Math.round(v * 100)}%`}
              onCheckpoint={checkpoint}
              onChange={(volume) => onTransitionChange?.({ ...activeTransition, volume }, true)}
            />
            <button type="button" className="btn btn--secondary" onClick={onApplyToAll}>
              Apply to all cuts
            </button>
            <button type="button" className="btn btn--ghost fx-detail__remove" onClick={() => onTransitionChange?.(null)}>
              Remove transition
            </button>
          </>
        )}
        {selectedBlock && (
          <>
            {!inClip && (
            <Slider
              id="fx-block-duration"
              label="Duration"
              min={0.5}
              max={Math.max(30, Math.ceil(clipLength(selectedBlock)))}
              step={0.5}
              value={clipLength(selectedBlock)}
              format={sec}
              onCheckpoint={checkpoint}
              onChange={(s) => onBlockDuration?.(s, true)}
            />
            )}
            {tab === "effects" && selectedBlock.effect && EFFECT_SETTINGS[selectedBlock.effect]?.includes("strength") && (
              <Slider
                id="fx-effect-strength"
                label="Strength"
                min={0}
                max={strengthMax(selectedBlock.effect)}
                step={1}
                value={selectedBlock.effectStrength ?? 50}
                format={(v) => String(Math.round(v))}
                onCheckpoint={checkpoint}
                onChange={(effectStrength) => onBlockChange?.({ effectStrength }, true)}
              />
            )}
            {tab === "effects" && selectedBlock.effect && EFFECT_SETTINGS[selectedBlock.effect]?.includes("speed") && (
              <Slider
                id="fx-effect-speed"
                label="Speed"
                min={0.5}
                max={3}
                step={0.1}
                value={selectedBlock.effectSpeed ?? 1}
                format={(v) => `${v.toFixed(1)}×`}
                onCheckpoint={checkpoint}
                onChange={(effectSpeed) => onBlockChange?.({ effectSpeed }, true)}
              />
            )}
            {tab === "filters" && selectedBlock.look && (
              <Slider
                id="fx-look-strength"
                label="Strength"
                min={0}
                max={1}
                step={0.05}
                value={selectedBlock.lookAmount ?? 1}
                format={(v) => `${Math.round(v * 100)}%`}
                onCheckpoint={checkpoint}
                onChange={(lookAmount) => onBlockChange?.({ lookAmount }, true)}
              />
            )}
            {!inClip &&
              selectedBlock.adjust &&
              !selectedBlock.look &&
              VIDEO_ADJUSTMENTS.map(({ id, label }) => (
                <Slider
                  key={id}
                  id={`fx-adjust-${id}`}
                  label={label}
                  min={adjustMin(id)}
                  max={100}
                  step={1}
                  value={selectedBlock.adjust?.[id] ?? 0}
                  format={(v) => (v > 0 ? `+${v}` : String(v))}
                  onCheckpoint={checkpoint}
                  onChange={(v) => onBlockChange?.({ adjust: { ...selectedBlock.adjust, [id]: v } }, true)}
                />
              ))}
            {isLut(selectedBlock.look) && selectedBlock.mediaId && !project?.media.find((m) => m.id === selectedBlock.mediaId)?.source.local && (
              <p className="fx-panel__hint">If this link plays without its LUT here, download it first (⬇ under In this project). The export has it either way.</p>
            )}
            <button
              type="button"
              className="btn btn--ghost fx-detail__remove"
              onClick={() =>
                !inClip
                  ? onRemoveBlock?.()
                  : onBlockChange?.(tab === "effects" ? { effect: undefined, effectStrength: undefined, effectSpeed: undefined } : { look: undefined, lookAmount: undefined })
              }
            >
              Remove
            </button>
          </>
        )}
      </section>
    );
  }

  const searchPlaceholder =
    tab === "filters" ? "Search filters" : tab === "effects" ? "Search effects" : tab === "transitions" ? "Search transitions" : "Search shapes";
  const searchBox = (
    <input
      type="search"
      className="field fx-panel__search"
      placeholder={searchPlaceholder}
      aria-label={searchPlaceholder}
      value={rawQuery}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setQuery("");
        }
      }}
    />
  );

  // Picking one of them leaves the search, which shows all of them (none marked meanwhile).
  const subBar = (
    <div className="segmented fx-panel__presets" role="group" aria-label={`Kind of ${tab === "shapes" ? "shape" : tab.slice(0, -1)}`}>
      {subTabs.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-pressed={!query && t.id === sub}
          onClick={() => {
            setSubs((prev) => ({ ...prev, [tab]: t.id }));
            setQuery("");
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  return (
    <section className="fx-panel" aria-label={tab === "filters" ? "Filters" : tab === "effects" ? "Effects" : tab === "transitions" ? "Transitions" : "Shapes"}>
      {/* The torn strips on the Broken signal tile. */}
      {tab === "effects" && <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: tearDefs("tear-0-50 tear-3-50 tear-5-50") }} />}
      {tab === "filters" && (
        <>
          {/* The presets' tone, sharpen and posterize steps, for their tiles. */}
          {!still && <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: presetDefs }} />}
          {subBar}
          {sub === "lut" && !query ? (
            <>
              <p className="fx-panel__hint">A LUT is a colour look in a .cube file, from a camera maker, a film pack or another editor. Add yours, then use it like any filter.</p>
              <button type="button" className="btn btn--secondary" onClick={() => void addLuts()}>
                <Icon name="plus" size={14} />
                Add LUT files
              </button>
              {lutError && (
                <p className="fx-panel__hint" role="alert">
                  {lutError}
                </p>
              )}
            </>
          ) : (
            !still && <p className="fx-panel__hint">Drag a filter onto a video, or above or below it: it goes inside that clip. Drop it at a time with no video or photo for a block of its own, and stretch it over the clips it should colour (not text). Click it on the timeline for its settings.</p>
          )}
          {(sub !== "lut" || query || luts.length > 0) && searchBox}
          {sub === "lut" && !query && luts.length > 0 && lutGroups}
          {showAdjust || looks.length || shownLuts.length ? (
            <div className="fx__grid">
              {/* Its own Adjust sliders (its settings panel) for every picture under it; the tile hints at a change. */}
              {showAdjust && tile({ kind: "adjust", id: "layer" }, "Adjust layer", "brightness(1.1) contrast(1.1) saturate(1.3)")}
              {looks.map((look) => tile({ kind: "filter", id: look.id }, look.label, lookFilter(look.id)))}
              <LutTiles luts={shownLuts} frame={frame} onRemove={(lut) => void forgetLut(lut)} moveTo={moveLut} tile={(id, name, picture) => tile({ kind: "filter", id }, name, undefined, undefined, picture)} />
            </div>
          ) : (
            (sub !== "lut" || query || luts.length > 0) && <p className="fx-panel__hint">{sub === "lut" && !query ? EMPTY_GROUP : "No filters match"}</p>
          )}
        </>
      )}
      {tab === "effects" && still && (
        <>
          <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: presetDefs }} />
          <div className="segmented fx-panel__presets" role="group" aria-label="Kind of effect">
            {[...PRESET_TABS, { id: "light" as const, label: "Light" }, { id: "blur" as const, label: "Blur" }, { id: "art" as const, label: "Art" }].map((t) => (
              <button key={t.id} type="button" aria-pressed={t.id === presetTab} onClick={() => setPresetTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          {searchBox}
          {presetTab === "light" || presetTab === "blur" || presetTab === "art" ? (
            // Light & texture and blurs: they stack on the picked photo (the list above the tiles), each one changeable later.
            <div className="fx__grid">
              <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: lightTiles.map((t) => t.filter?.markup ?? "").join("") }} />
              {lightTiles
                .filter((t) => t.group === presetTab && matches(t.label, t.kind))
                .map((t) => (
                  <button key={t.kind} type="button" className="fx-tile is-filter" disabled={!onAddFx} onClick={() => onAddFx?.(t.kind)}>
                    <span className="fx-tile__stage">
                      <img src={drawnTiles[t.kind] ?? (frame || "/craftora.png")} className={frame ? "is-frame" : undefined} alt="" draggable={false} style={t.filter ? { filter: `url(#${t.filter.id})` } : undefined} />
                    </span>
                    <span className="fx-tile__name">{t.label}</span>
                    <span className="fx-tile__add" aria-hidden="true">
                      <Icon name="plus" size={14} />
                    </span>
                  </button>
                ))}
            </div>
          ) : presetTab === "simple" || presets.length || (presetTab === "fx" && stillEffects.length) ? (
            <div className="fx__grid">
              {/* Takes the picked layer's look off. */}
              {presetTab === "simple" && !query && (
                <button type="button" className="fx-tile is-filter" aria-pressed={!block?.look} onClick={() => block?.look && onBlockChange?.({ look: undefined, lookAmount: undefined })}>
                  <span className="fx-tile__stage">
                    <img src={frame || "/craftora.png"} className={frame ? "is-frame" : undefined} alt="" draggable={false} />
                  </span>
                  <span className="fx-tile__name">None</span>
                </button>
              )}
              {presets.map((look) => tile({ kind: "filter", id: look.id }, look.label, lookFilter(look.id)))}
              {/* A picture is one moment: only the effects that don't move. */}
              {presetTab === "fx" && stillEffects.map((effect) => tile({ kind: "effect", id: effect.id }, effect.label))}
            </div>
          ) : (
            <p className="fx-panel__hint">No effects match</p>
          )}
        </>
      )}
      {tab === "effects" && !still && (
        <>
          {subBar}
          {sub === "speed" && !query ? (
            <p className="fx-panel__hint">
              Drop one on a clip: it plays slower, faster or backwards. Split the clip first to change just a part. Smooth slow-mo makes in-between frames
              in the export, so it takes longer to export.
            </p>
          ) : (
            <p className="fx-panel__hint">Drag an effect onto a video, or above or below it: it goes inside that clip. Drop it at a time with no video or photo for a block of its own that you can stretch over several clips. Click it on the timeline for its settings.</p>
          )}
          {searchBox}
          {videoEffects.length || timeEffects.length ? (
            <div className="fx__grid">
              {videoEffects.map((effect) => tile({ kind: "effect", id: effect.id }, effect.label))}
              {timeEffects.map((effect) => tile({ kind: "time", id: effect.id }, effect.label))}
            </div>
          ) : (
            <p className="fx-panel__hint">No effects match</p>
          )}
        </>
      )}
      {tab === "transitions" && (
        <>
          {subBar}
          <p className="fx-panel__hint">Drag one onto a clip or a cut, or click one to add it at the playhead. Click a transition on the timeline for its settings.</p>
          {searchBox}
          {betweenTransitions.length > 0 && <div className="fx__grid">{betweenTransitions.map((t) => tile({ kind: "transition", id: t.kind }, t.label))}</div>}
          {fades.length > 0 && (
            <>
              <h3 className="section-label">In & out</h3>
              <p className="fx-panel__hint">Drop on a clip: it fades in from black at its start, or out at its end.</p>
              <div className="fx__grid">{fades.map((f) => tile({ kind: "fade", id: f.id }, f.label))}</div>
            </>
          )}
          {!betweenTransitions.length && !fades.length && <p className="fx-panel__hint">No transitions match</p>}
        </>
      )}
      {tab === "shapes" && (
        <>
          {subBar}
          {!still && (
            <p className="fx-panel__hint">
              Drag a shape onto the timeline; select it to change its colour, outline, see-through and angle; drag it in the preview to move or resize it.
            </p>
          )}
          {searchBox}
          {shapes.length ? (
            <div className="fx__grid is-shapes">{shapes.map((shape) => tile({ kind: "shape", id: shape.id }, shape.label, undefined, shape))}</div>
          ) : (
            <p className="fx-panel__hint">No shape called “{rawQuery.trim()}”.</p>
          )}
        </>
      )}
    </section>
  );
}
