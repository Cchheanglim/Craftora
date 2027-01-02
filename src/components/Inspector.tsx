import { BehindField, type BehindSettings } from "./BehindField";
import { MaskShapePanel } from "./MaskShapePanel";
import { Fragment, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { loadFont } from "../lib/fonts";
import { KeyBar, KeyContext, KeyDiamond } from "./KeyDiamond";
import type { KeyGroup } from "../project/keyframes";
import type { ClipPatch } from "../project/actions";
import {
  MAX_CROP,
  NO_CROP,
  POSITIONS,
  VIDEO_BLENDS,
  SPEEDS,
  DUCK_DEFAULT,
  clipEnd,
  clipLength,
  isBlock as blockClip,
  isCropped,
  isShape as shapeClip,
  isText as textClip,
  presetAt,
  textFontFace,
  type Clip,
  type Crop,
  type MediaItem,
  type Position,
  type TextAnim,
  type TextFont,
  type Track,
} from "../project/model";
import { errorText } from "../lib/engine";
import { formatClock } from "../lib/timecode";
import { formatSize } from "../project/exportPlan";
import { FontPicker } from "./FontPicker";
import { ColorWheel } from "./ColorWheel";
import { Icon } from "./Icon";
import { Select } from "./Select";
import { ADJUSTMENTS, ADJUST_PRESETS, PICTURE_EFFECTS, VIDEO_ADJUSTMENTS, adjustMin, adjustSteps, autoAdjust, blockLabel, clarityDefs, keyLine, lookLabel, stepDefs, stepsFilter, type Adjust } from "../project/effects";
import { keepPresets, savedPresets, type SavedPreset } from "../lib/adjustPresets";
import { photoTones } from "../lib/tones";
import type { Turn } from "../project/layerBox";
import { SHAPES, shapeLabel } from "../project/shapes";
import { TEXT_IN, TEXT_OUT, TEXT_LOOP } from "../project/textMotion";
import { ClipAnimations } from "./ClipAnimations";
import { LayerPlace } from "./LayerPlace";
import { VOICES, useVoiceTracks } from "../lib/voiceFx";
import { ENHANCE_LEVELS, enhanceWanted, makeEnhanced, steadyWanted, stopEnhanced, useEnhancedCopies } from "../lib/enhance";
import { useSteadyCopies } from "../lib/steady";
import { SpeedCurve } from "./SpeedCurve";
import { LOOK_KEYS, keepStyles, lookOf, savedStyles, type SavedStyle } from "../lib/textStyles";
import "./Inspector.css";

export const TEXT_COLORS = [
  { label: "White", value: "#ffffff" },
  { label: "Yellow", value: "#ffd60a" },
  { label: "Black", value: "#111111" },
  { label: "Blue", value: "#4da3ff" },
  { label: "Green", value: "#30d158" },
  { label: "Pink", value: "#ff6fb1" },
];
const CROP_SIDES: { side: keyof Crop; label: string }[] = [
  { side: "left", label: "Left" },
  { side: "right", label: "Right" },
  { side: "top", label: "Top" },
  { side: "bottom", label: "Bottom" },
];
/** Longest fade offered, in seconds. */
const MAX_FADE = 5;

/** The right panel's tab this is: Edit, or one of the clip's own tabs. */
export type ClipSection = "edit" | "text" | "adjust" | "enhance" | "background" | "mask" | "animation" | "speed" | "voicefx";

interface InspectorProps {
  /** Which settings to show (Edit when absent). */
  section?: ClipSection;
  clip: Clip;
  track: Track;
  media?: MediaItem;
  /** Opens AI enhance's window for this video or photo. */
  onEnhance?: () => void;
  /** A link: downloads it (Stabilize needs the file on this PC), and whether that's under way. */
  onDownload?: () => void;
  downloading?: boolean;
  /** Applies a change; `live` skips the undo step (use after `checkpoint`). */
  onChange: (patch: ClipPatch, live?: boolean) => void;
  /** Still images and text: sets how many seconds the clip stays on screen. */
  onDuration?: (seconds: number, live?: boolean) => void;
  onSpeed: (speed: number) => void;
  /** A quarter turn, or a flip as it looks on screen (layerBox.ts `turned`), a layer's mask with it. */
  onTurn: (how: Turn) => void;
  onCheckpoint: () => void;
  onFormat: (format: { videoFormat?: string; audioFormat?: string }) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  /** Opens the crop window (CropDialog) for this clip. */
  onOpenCrop?: () => void;
  onCutSilences?: () => void;
  cuttingSilences?: boolean;
  /** Auto reframe (a video): starts it, or stops it while `reframing` says how far it is, in percent. */
  onReframe?: () => void;
  reframing?: number;
  /** Follow a moving thing: puts the box for it on the preview (a video gets a blur over the thing, anything else stays by it). */
  onFollow?: () => void;
  onSplitChapters?: () => void;
  onDelete: () => void;
  /** A moved or renamed file: let the user find it. */
  onRelink: (media: MediaItem) => void;
  /** Behind the video (BehindField): not in the Image editor, nor in a split screen. */
  behind?: BehindSettings;
  /** Remove a colour → Pick: the next click on the preview picks the colour (App `pickColour`). */
  onPickColour?: () => void;
  /** Text tab with something else picked: a new text at the playhead (its letter height, or the usual). */
  onAddText?: (size?: number) => void;
  /** The font the next text gets (AddText). */
  textFont?: TextFont;
  onTextFont?: (font: TextFont | undefined) => void;
  /** Plays `seconds` of the timeline from `from` once, to show a text animation just picked. */
  onPreview?: (from: number, seconds: number) => void;
  /** Remove background (a photo on this PC): runs the AI, saying what it's doing; Restore brings the photo back. */
  onCutOut?: (onStatus: (text: string) => void) => Promise<void>;
  /** Remove background was asked for somewhere else (the Image editor's do-anything box): it starts here once. */
  startCut?: boolean;
  onCutStarted?: () => void;
  onRestore?: () => void;
  /** While held: the preview shows the photo as it was before its cut-out. */
  onPeek?: (on: boolean) => void;
  /** The Image editor: nothing about time (fades, sound, animations, Split). */
  still?: boolean;
  /** The Image editor's image size, for the layer's place in pixels. */
  imageSize?: { width: number; height: number };
  /** What the editor calls the clip's track ("Track 2"). */
  trackName: string;
  canSplit: boolean;
}

/** Settings for the selected clip. */
export function Inspector({
  section = "edit",
  clip,
  track,
  media,
  onChange,
  onDuration,
  onSpeed,
  onTurn,
  onCheckpoint,
  onFormat,
  onSplit,
  onDuplicate,
  onOpenCrop,
  onCutSilences,
  cuttingSilences,
  onReframe,
  reframing,
  onFollow,
  onSplitChapters,
  onDelete,
  onRelink,
  behind,
  onPickColour,
  onAddText,
  textFont,
  onTextFont,
  onPreview,
  still,
  imageSize,
  onCutOut,
  startCut,
  onCutStarted,
  onRestore,
  onPeek,
  trackName,
  canSplit,
  onDownload,
  downloading,
  onEnhance,
}: InspectorProps) {
  // Speed: Curve picked for a clip that has no curve yet (its ready-made ones show; one is picked to use it).
  const [curveTab, setCurveTab] = useState(false);
  useEffect(() => setCurveTab(false), [clip.id]);
  // A filter or effect block: only its timing is set here.
  const isBlock = blockClip(clip);
  const isShape = shapeClip(clip);
  const isText = textClip(clip);
  const isLine = Boolean(isShape && SHAPES.find((s) => s.id === clip.shape)?.line);
  const outlined = Boolean((clip.outline && clip.outline > 0) || isLine);
  const isImage = Boolean(media?.source.image);
  const isPicture = Boolean(media?.hasVideo);
  const hasSound = Boolean(media?.hasAudio);
  // Says while a voice or cleaned sound is being made for the preview, or why it couldn't be (lib/voiceFx.ts).
  const voiceTrack = useVoiceTracks(
    hasSound && media?.source.local && (clip.voice || clip.pitch || clip.denoise)
      ? [{ id: clip.id, path: media.source.url, voice: clip.voice, pitch: clip.pitch, denoise: clip.denoise }]
      : [],
  ).get(clip.id);
  // Says how far the steadied copy has got, or why it couldn't be made (lib/steady.ts).
  const wanted = enhanceWanted(clip, media);
  const enhancedCopy = useEnhancedCopies(wanted ? [wanted] : []).get(clip.id);
  const steadied = steadyWanted(clip, media, enhancedCopy);
  const steadyCopy = useSteadyCopies(steadied ? [steadied] : []).get(clip.id);
  const streams = media && !media.source.local ? media.source.streams.filter((s) => s.kind === (isPicture ? "video" : "audio")) : [];
  const length = clipLength(clip);
  const maxSoundFade = Math.floor(length * 10) / 10;
  const maxFade = Math.min(MAX_FADE, maxSoundFade);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const sec = (v: number) => `${v.toFixed(1)} s`;
  // Image editor: the Edit tab's settings in fold-away sections, like Photoshop's Properties; the video editor keeps its list.
  const group = (title: string, body: ReactNode, open = true) => (still ? <Section title={title} open={open}>{body}</Section> : body);
  const adjustSlider = (id: (typeof ADJUSTMENTS)[number]["id"]) => (
    <Slider
      key={id}
      id={`insp-adjust-${id}`}
      label={ADJUSTMENTS.find((a) => a.id === id)?.label ?? id}
      min={adjustMin(id)}
      max={100}
      step={1}
      value={clip.adjust?.[id] ?? 0}
      format={(v) => (v > 0 ? `+${v}` : String(v))}
      onCheckpoint={onCheckpoint}
      onChange={(v) => onChange({ adjust: { ...clip.adjust, [id]: v } }, true)}
    />
  );
  const cropSliders = CROP_SIDES.map(({ side, label }) => (
    <Slider
      key={side}
      id={`insp-crop-${side}`}
      label={label}
      min={0}
      max={MAX_CROP}
      step={0.005}
      value={clip.crop[side]}
      format={pct}
      onCheckpoint={onCheckpoint}
      onChange={(v) => onChange({ crop: { ...clip.crop, [side]: v } }, true)}
    />
  ));
  const moving = Boolean(media) && !isImage;
  const enhance = isPicture && (
    <>
      <label className="option" title={still ? ENHANCE_HINT : undefined}>
        <input type="checkbox" checked={Boolean(clip.adjust?.enhance)} onChange={(e) => onChange({ adjust: { ...clip.adjust, enhance: e.target.checked ? 1 : 0 } })} />
        <span>Enhance</span>
      </label>
      {/* The Image editor's dense panel says it on hover instead. */}
      {!still && <p className="insp__hint">{ENHANCE_HINT}</p>}
      {onEnhance && !media?.source.animated && (
        <fieldset className="insp__group" aria-label="AI enhance">
          {/* The Image editor's button says it by itself. */}
          {!still && (
            <legend>
              AI enhance
              {clip.enhanced && (
                <button type="button" className="insp__reset" onClick={() => (wanted && stopEnhanced(wanted), onChange({ enhanced: undefined }))}>
                  Turn off
                </button>
              )}
            </legend>
          )}
          {!media?.source.local ? (
            <div className="insp__hint">
              {downloading ? "Downloading it: AI enhance works once it's on this PC." : "Only a file on this PC can be enhanced."}
              {onDownload && !downloading && (
                <button type="button" className="btn btn--secondary" onClick={onDownload}>
                  <Icon name="download" size={13} />
                  Download it
                </button>
              )}
            </div>
          ) : wanted ? (
            <>
              <p className={enhancedCopy?.state === "failed" ? "insp__warn" : "insp__hint"} role="status">
                {enhancedCopy?.state === "ready"
                  ? `Enhanced: ${ENHANCE_LEVELS[wanted.level - 1].toLowerCase()}, ${wanted.size === 2 ? "twice as big" : "same size"}.`
                  : enhancedCopy?.state === "making"
                    ? `Enhancing…${enhancedCopy.percent === undefined ? "" : ` ${Math.floor(enhancedCopy.percent)}%`}${enhancedCopy.left ? ` · ${formatClock(enhancedCopy.left)} left` : ""}`
                    : enhancedCopy?.state === "waiting"
                      ? "Waiting for another clip to finish."
                      : enhancedCopy?.state === "failed"
                        ? `Couldn't enhance it: ${enhancedCopy.error}`
                        : enhancedCopy?.state === "missing"
                          ? "Not all of this clip is enhanced yet. What's done is kept, and an export does the rest."
                          : " "}
              </p>
              {enhancedCopy?.state === "making" && <progress className="insp__progress" max={100} value={enhancedCopy.percent ?? 0} aria-label="Enhancing" />}
              {enhancedCopy?.state === "making" || enhancedCopy?.state === "waiting" ? (
                <button type="button" className="btn btn--secondary" onClick={() => stopEnhanced(wanted)}>
                  <Icon name="stop" size={13} /> Stop
                </button>
              ) : (
                <>
                  {(enhancedCopy?.state === "missing" || enhancedCopy?.state === "failed") && (
                    <button type="button" className="btn btn--primary" onClick={() => makeEnhanced(wanted)}>
                      <Icon name="wand" size={13} /> {enhancedCopy.state === "failed" ? "Try again" : "Enhance the rest"}
                    </button>
                  )}
                  <button type="button" className="btn btn--secondary" onClick={onEnhance}>
                    Change it
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button type="button" className="btn btn--secondary" onClick={onEnhance} title={still ? AI_ENHANCE_HINT : undefined}>
                <Icon name="wand" size={13} /> {still ? "AI enhance…" : "Try it on one picture…"}
              </button>
              {!still && <p className="insp__hint">{AI_ENHANCE_HINT}</p>}
            </>
          )}
        </fieldset>
      )}
    </>
  );
  const words = (
    <div className="insp__field">
      {/* In the Image editor its section is already called Text. */}
      <label htmlFor="insp-text" className={still ? "sr-only" : undefined}>
        Text
      </label>
      <textarea
        id="insp-text"
        className="field insp__textarea"
        value={clip.text ?? ""}
        rows={3}
        maxLength={500}
        onFocus={onCheckpoint}
        onChange={(e) => onChange({ text: e.target.value }, true)}
      />
    </div>
  );
  const ownTab = {
    text: isText && (
      track.name === "Captions" ? (
        <p className="insp__hint">Change how captions look in the Captions tab, next to this one: all of them, or just the line at the playhead.</p>
      ) : (
        <>
          {/* The words too: a text added from this tab had nowhere near it to type them (the Image editor types on the picture). */}
          {!still && words}
          <TextStyles clip={clip} onChange={onChange} glow />
          {still && <MyTextStyles clip={clip} onChange={onChange} />}
          {!still && <TextAnimations clip={clip} onChange={onChange} onCheckpoint={onCheckpoint} onPreview={onPreview} />}
          <Slider id="insp-text-size" label="Size" min={0.02} max={0.3} step={0.005} value={clip.size} format={pct} onCheckpoint={onCheckpoint} onChange={(size) => onChange({ size }, true)} keyGroup="size" />
          {!still && (
            <>
              <Slider id="insp-text-rotation" label="Rotation" min={-180} max={180} step={1} value={clip.rotate ?? 0} format={(v) => `${Math.round(v)}°`} onCheckpoint={onCheckpoint} onChange={(rotate) => onChange({ rotate }, true)} keyGroup="angle" />
              <Slider id="insp-text-opacity" label="Opacity" min={0} max={1} step={0.05} value={clip.opacity ?? 1} format={pct} onCheckpoint={onCheckpoint} onChange={(opacity) => onChange({ opacity }, true)} keyGroup="opacity" />
            </>
          )}
          <ColorField color={clip.color} onChange={(color, live) => onChange({ color }, live)} onCheckpoint={onCheckpoint} />
          <fieldset className="insp__field">
            <legend>Edge</legend>
            <div className="segmented" role="group" aria-label="Edge">
              {([[undefined, "Shadow"], ["outline", "Outline"], ["box", "Box"]] as const).map(([edge, label]) => (
                <button key={label} type="button" aria-pressed={clip.edge === edge} onClick={() => onChange({ edge })}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {still && (
            // The Image editor draws its text itself (textPicture.ts), so it can have what FFmpeg's text can't.
            <>
              {clip.edge !== "box" && (
                <Slider id="insp-text-edge" label={clip.edge ? "Thickness" : "Distance"} min={0.5} max={4} step={0.1} value={clip.edgeSize ?? 1} format={(v) => `${v.toFixed(1)}×`} onCheckpoint={onCheckpoint} onChange={(edgeSize) => onChange({ edgeSize }, true)} />
              )}
              {!clip.edge && <Slider id="insp-text-soft" label="Softness" min={0} max={0.5} step={0.01} value={clip.edgeBlur ?? 0} format={pct} onCheckpoint={onCheckpoint} onChange={(edgeBlur) => onChange({ edgeBlur: edgeBlur || undefined }, true)} />}
              <ColorField label="Edge colour" color={clip.edgeColor ?? "#111111"} onChange={(edgeColor, live) => onChange({ edgeColor }, live)} onCheckpoint={onCheckpoint} />
            </>
          )}
          <Slider id="insp-text-glow" label="Glow" min={0} max={0.5} step={0.01} value={clip.glow ?? 0} format={pct} onCheckpoint={onCheckpoint} onChange={(glow) => onChange({ glow: glow || undefined }, true)} />
          {Boolean(clip.glow) && <ColorField label="Glow colour" color={clip.glowColor ?? "#ffffff"} onChange={(glowColor, live) => onChange({ glowColor }, live)} onCheckpoint={onCheckpoint} />}
          {still && (
            <>
              <Slider id="insp-text-spacing" label="Spacing" min={-0.1} max={0.5} step={0.01} value={clip.spacing ?? 0} format={pct} onCheckpoint={onCheckpoint} onChange={(spacing) => onChange({ spacing: spacing || undefined }, true)} />
              {/* Round a circle: up past 0, down below it; 100% makes the widest line a whole circle. */}
              <Slider id="insp-text-curve" label="Curve" min={-1} max={1} step={0.01} value={clip.bend ?? 0} format={pct} onCheckpoint={onCheckpoint} onChange={(bend) => onChange({ bend: bend || undefined }, true)} />
              <Slider id="insp-text-angle" label="Angle" min={-180} max={180} step={1} value={clip.rotate ?? 0} format={(v) => `${Math.round(v)}°`} onCheckpoint={onCheckpoint} onChange={(rotate) => onChange({ rotate: rotate || undefined }, true)} />
            </>
          )}
          <FontLibrary selected={clip.font} video={!still} onChange={onChange} />
          {still &&
            group(
              "Paragraph",
              <>
                <fieldset className="insp__field">
                  <legend>Align</legend>
                  <div className="segmented" role="group" aria-label="Align text">
                    {TEXT_ALIGNS.map(({ align, label }) => (
                      <button key={label} type="button" aria-pressed={clip.align === align} onClick={() => onChange({ align })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <Slider
                  id="insp-text-leading"
                  label={still ? "Leading" : "Line gap"}
                  min={0.8}
                  max={2.5}
                  step={0.05}
                  value={clip.leading ?? 1.15}
                  format={(v) => `${v.toFixed(2)}×`}
                  onCheckpoint={onCheckpoint}
                  onChange={(leading) => onChange({ leading: leading === 1.15 ? undefined : leading }, true)}
                />
              </>,
            )}
        </>
      )
    ),
    adjust: isPicture && (
      <>
      {/* The Image editor has no Enhance tab: it heads Adjust, with Auto. */}
      {still && enhance}
      {still && media?.source.previewUrl && (
        <button
          type="button"
          className="btn btn--secondary"
          title="Sets Blacks, Whites and Exposure so the photo uses the whole range, and a little colour if it's dull"
          onClick={() => {
            const url = media.source.previewUrl;
            void photoTones(url).then((tones) => onChange({ adjust: { ...clip.adjust, ...autoAdjust(tones) } }), () => {});
          }}
        >
          <Icon name="wand" size={13} /> Auto
        </button>
      )}
      {still ? (
        // The Image editor: presets, then Light, Colour and Detail sections, like its Edit tab.
        <>
          {media?.source.previewUrl && group("Presets", <AdjustPresets clip={clip} photo={media.source.previewUrl} onChange={onChange} />)}
          {ADJUST_GROUPS.map(([title, ids]) => <Fragment key={title}>{group(title, ids.map((id) => adjustSlider(id)))}</Fragment>)}
          {ADJUSTMENTS.some(({ id }) => clip.adjust?.[id]) && (
            <button type="button" className="btn btn--ghost" onClick={() => onChange({ adjust: clip.adjust?.enhance ? { enhance: 1 } : {} })}>
              Reset adjustments
            </button>
          )}
        </>
      ) : (
      <fieldset className="insp__group">
        <legend>
          Adjust
          {ADJUSTMENTS.some(({ id }) => clip.adjust?.[id]) && (
            // Enhance has its own tab: Reset leaves it as it is.
            <button type="button" className="insp__reset" onClick={() => onChange({ adjust: clip.adjust?.enhance ? { enhance: 1 } : {} })}>
              Reset
            </button>
          )}
        </legend>
        {VIDEO_ADJUSTMENTS.map(({ id }) => adjustSlider(id))}
      </fieldset>
      )}
      </>
    ),
    enhance,
    background: isPicture && (
      <>
        {media && ((still ? clip.mask : media.original) || onCutOut) && (
          <RemoveBackground cutOut={Boolean(still ? clip.mask : media.original)} onCutOut={onCutOut} onRestore={onRestore} onPeek={onPeek} start={startCut} onStarted={onCutStarted} />
        )}
        {!still && <RemoveColour clip={clip} onChange={onChange} onCheckpoint={onCheckpoint} onPick={onPickColour} />}
        {behind && <BehindField {...behind} onChange={onChange} onCheckpoint={onCheckpoint} onRelink={onRelink} />}
      </>
    ),
    // The Image editor has painted layer masks instead (MaskPanel).
    mask: isPicture && !still && <MaskShapePanel clip={clip} onChange={onChange} onCheckpoint={onCheckpoint} />,
    // In a split screen the video stays in its box.
    animation: isPicture && !still && !clip.cell && (
      <ClipAnimations
        clip={clip}
        picture={media?.source.thumbnail?.includes("#t=") ? undefined : media?.source.thumbnail}
        onChange={onChange}
        onCheckpoint={onCheckpoint}
        onPreview={onPreview}
      />
    ),
    speed: moving && (
      <>
        <div className="segmented" role="group" aria-label="Kind of speed">
          <button type="button" aria-pressed={!clip.curve && !curveTab} onClick={() => (setCurveTab(false), clip.curve && onSpeed(1))}>
            Normal
          </button>
          <button type="button" aria-pressed={Boolean(clip.curve) || curveTab} onClick={() => setCurveTab(true)}>
            Curve
          </button>
        </div>
        {clip.curve || curveTab ? (
          <>
            <SpeedCurve curve={clip.curve} onChange={(curve, live) => onChange({ curve }, live)} onCheckpoint={onCheckpoint} />
            <p className="insp__hint">
              {clip.curve
                ? `Plays in ${sec(clipLength(clip))} (${sec(clip.out - clip.in)} of the video). Drag a point up to go faster there; double-click to add or take away a point.`
                : "Pick a curve: the clip speeds up and slows down along it."}
            </p>
          </>
        ) : (
          <div className="insp__field">
            <label htmlFor="insp-speed">Speed</label>
            <Select
              id="insp-speed"
              value={String(clip.speed)}
              options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×${s === 1 ? " (normal)" : ""}` }))}
              onChange={(s) => onSpeed(Number(s))}
            />
          </div>
        )}
        {isPicture && !clip.curve && !curveTab && (
          <label className="option" title="Slowed down with in-between frames made in the export, instead of each frame shown longer">
            <input type="checkbox" checked={Boolean(clip.smooth)} disabled={clip.speed >= 1} onChange={(e) => onChange({ smooth: e.target.checked || undefined })} />
            <span>Smooth slow-mo{clip.speed >= 1 ? " (pick a speed under 1×)" : ""}</span>
          </label>
        )}
        <label className="option">
          <input type="checkbox" checked={clip.reverse} onChange={(e) => onChange({ reverse: e.target.checked })} />
          <span>Reverse</span>
        </label>
      </>
    ),
    voicefx: moving && hasSound && (
      <>
        <div className="insp__voices" role="group" aria-label="Voice">
          {[{ id: undefined, label: "None", icon: "x" as const }, ...VOICES].map((v) => (
            <button
              key={v.label}
              type="button"
              className="insp__voice"
              aria-pressed={clip.voice === v.id}
              onClick={() => onChange({ voice: v.id })}
            >
              <Icon name={v.icon} size={16} />
              {v.label}
            </button>
          ))}
        </div>
        <Slider
          id="insp-pitch"
          label="Pitch"
          min={-12}
          max={12}
          step={1}
          value={clip.pitch ?? 0}
          format={(v) => (v > 0 ? `+${v}` : String(v))}
          onCheckpoint={onCheckpoint}
          onChange={(v) => onChange({ pitch: v || undefined }, true)}
        />
        {media?.source.local && (clip.voice || clip.pitch) ? (
          voiceTrack?.error ? (
            <p className="insp__warn">
              <Icon name="alert" size={13} />
              Couldn't make this voice: {voiceTrack.error}
            </p>
          ) : (
            !voiceTrack && <p className="insp__hint">Playing a quick version while the exact voice is made…</p>
          )
        ) : null}
      </>
    ),
  }[section as Exclude<ClipSection, "edit">];

  return (
    <section className="insp" aria-labelledby="insp-title">
      <header className="insp__head">
        <Icon name={isBlock ? "sparkle" : isShape ? "star" : isText ? "text" : isImage ? "image" : isPicture ? "film" : "music"} size={14} />
        <h2 id="insp-title" className="truncate">
          {still && clip.name ? clip.name : isBlock ? (clip.look || clip.effect ? `${clip.look ? "Filter" : "Effect"}: ${blockLabel(clip)}` : blockLabel(clip)) : isShape ? `Shape: ${shapeLabel(clip.shape)}` : isText ? "Text" : (media?.name ?? "Clip")}
        </h2>
      </header>
      {!still && (
        <p className="insp__meta">
          {trackName} · <span className="mono">{formatClock(clip.start)}</span> → <span className="mono">{formatClock(clipEnd(clip))}</span> ·{" "}
          <span className="mono">{formatClock(length)}</span> long
        </p>
      )}
      {!still && <KeyBar />}
      {media?.missing && (
        <p className="insp__warn">
          <Icon name="alert" size={13} />
          This file can't be found. It was moved, renamed or deleted.
        </p>
      )}
      {media?.missing && (
        <button type="button" className="btn btn--secondary" onClick={() => onRelink(media)}>
          <Icon name="folder" size={14} />
          Find file
        </button>
      )}

      {section !== "edit" &&
        (ownTab || (
          <>
            <p className="insp__hint">
              {section === "speed"
                ? "Select a video or sound clip on the timeline to change its speed."
                : section === "voicefx"
                  ? "Select a video or sound clip with sound on the timeline to change its voice."
                : section === "text"
                  ? "Select a text on the timeline to change its font and style, or add one."
                  : section === "animation" && isText && track.name !== "Captions"
                    ? "A text's animations are in the Text tab."
                    : "Select a video or picture on the timeline."}
            </p>
            {section === "text" && onAddText && <AddText onAdd={onAddText} font={textFont} onFont={onTextFont} />}
          </>
        ))}
      {section === "edit" && (
        <>
          {/* Image editor: every layer's see-through amount (shapes have theirs with their look, below). */}
          {still &&
            !isShape &&
            !isBlock &&
            group(
              "Appearance",
              <Slider id="insp-layer-opacity" label="Opacity" min={0} max={1} step={0.05} value={clip.opacity ?? 1} format={pct} onCheckpoint={onCheckpoint} onChange={(opacity) => onChange({ opacity }, true)} />,
            )}
          {isBlock && (
            <p className="insp__hint">
              It changes the pictures under it while it lasts (not text). Drag it on the timeline to move it, or drag its edges to start or end it
              somewhere else.
            </p>
          )}

          {/* A filter or effect dropped on this video clip: named, with a way to take it off. */}
          {clip.mediaId &&
            ([
              ["look", "Filter", lookLabel(clip.look)],
              ["effect", "Effect", PICTURE_EFFECTS.find((f) => f.id === clip.effect)?.label],
            ] as const).map(
              ([field, kind, name]) =>
                name && (
                  <p key={field} className="insp__hint">
                    {kind}: {name}{" "}
                    <button type="button" className="btn btn--ghost" onClick={() => onChange(field === "look" ? { look: undefined, lookAmount: undefined } : { effect: undefined })}>
                      Remove
                    </button>
                  </p>
                ),
            )}

          {onDuration && !still && (
            <div className="insp__slider">
              <label htmlFor="insp-duration">Duration</label>
              <input
                id="insp-duration"
                type="range"
                min={0.5}
                max={Math.max(30, Math.ceil(length))}
                step={0.5}
                value={length}
                onPointerDown={onCheckpoint}
                onKeyDown={(e) => slides(e) && onCheckpoint()}
                onChange={(e) => onDuration(Number(e.target.value), true)}
              />
              <label className="insp__num mono" aria-label="Duration in seconds">
                <input
                  type="number"
                  min={0.2}
                  max={3600}
                  step={0.5}
                  value={Math.round(length * 10) / 10}
                  onFocus={onCheckpoint}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 0.2) onDuration(v, true);
                  }}
                />
                <span>s</span>
              </label>
            </div>
          )}

          {isShape && (
            <>
              {group(
                "Shape",
                <>
              <ColorField color={clip.color} onChange={(color, live) => onChange({ color }, live)} onCheckpoint={onCheckpoint} />
              {!isLine && (
                <fieldset className="insp__field">
                  <legend>Style</legend>
                  <div className="segmented" role="group" aria-label="Style">
                    <button type="button" aria-pressed={!outlined} onClick={() => onChange({ outline: 0 })}>
                      Filled
                    </button>
                    <button
                      type="button"
                      aria-pressed={outlined}
                      onClick={() => onChange({ outline: clip.outline && clip.outline > 0 ? clip.outline : 0.01 })}
                    >
                      Outline
                    </button>
                  </div>
                </fieldset>
              )}
              {clip.shape === "star" && (
                <Slider id="insp-points" label="Points" min={3} max={12} step={1} value={clip.points ?? 5} format={String} onCheckpoint={onCheckpoint} onChange={(points) => onChange({ points: points === 5 ? undefined : points }, true)} />
              )}
              {outlined && (
                <Slider
                  id="insp-outline"
                  label="Thickness"
                  min={0.002}
                  max={0.05}
                  step={0.002}
                  value={clip.outline && clip.outline > 0 ? clip.outline : 0.01}
                  format={(v) => `${Math.round(v * 500)}`}
                  onCheckpoint={onCheckpoint}
                  onChange={(outline) => onChange({ outline }, true)}
                />
              )}
                </>,
              )}
              {group(
                "Appearance",
              <Slider
                id="insp-opacity"
                label="Opacity"
                min={0}
                max={1}
                step={0.05}
                value={clip.opacity ?? 1}
                format={pct}
                onCheckpoint={onCheckpoint}
                onChange={(opacity) => onChange({ opacity }, true)}
                keyGroup="opacity"
              />,
              )}
              {group(
                "Transform",
                <>
              <Slider
                id="insp-rotate"
                label={still ? "Angle" : "Rotation"}
                min={-180}
                max={180}
                step={1}
                value={clip.rotate ?? 0}
                format={(v) => `${Math.round(v)}°`}
                onCheckpoint={onCheckpoint}
                onChange={(rotate) => onChange({ rotate }, true)}
                keyGroup="angle"
              />
              <Slider
                id="insp-width"
                label="Width"
                min={0.02}
                max={2}
                step={0.01}
                value={clip.size}
                format={pct}
                onCheckpoint={onCheckpoint}
                onChange={(size) => onChange({ size }, true)}
                keyGroup="size"
              />
              <Slider
                id="insp-height"
                label="Height"
                min={0.05}
                max={5}
                step={0.01}
                value={clip.aspect ?? 1}
                format={pct}
                onCheckpoint={onCheckpoint}
                onChange={(aspect) => onChange({ aspect }, true)}
              />
              {imageSize && <LayerPlace clip={clip} image={imageSize} onChange={onChange} />}
                </>,
              )}
            </>
          )}

          {isText && (
            <>
              {group(
                "Text",
              words,
              )}
              {/* A caption's size, place and look are set for all captions at once (Captions, above). */}
              {track.name !== "Captions" && (
                <>
                  {!still && <PositionSelect clip={clip} onChange={onChange} />}
                  {still && imageSize && group("Transform", <LayerPlace clip={clip} image={imageSize} onChange={onChange} />)}
                </>
              )}
            </>
          )}

          {isPicture && still && (
            <>
              {group(
                "Transform",
                <>
                  {imageSize && <LayerPlace clip={clip} media={media} image={imageSize} onChange={onChange} />}
                  <Slider id="insp-size" label="Size" min={0.1} max={1} step={0.01} value={clip.size} format={pct} onCheckpoint={onCheckpoint} onChange={(size) => onChange({ size }, true)} />
                  <Slider id="insp-angle" label="Angle" min={-180} max={180} step={1} value={clip.angle ?? 0} format={(v) => `${Math.round(v)}°`} onCheckpoint={onCheckpoint} onChange={(angle) => onChange({ angle: angle || undefined }, true)} />
                </>,
              )}
              {group(
                "Image",
                <>
                  <div className="insp__actions insp__actions--two">
                    <button type="button" className="btn btn--secondary" onClick={() => onTurn("turn")}>
                      <Icon name="rotate" size={13} /> Turn 90°
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={() => onTurn("mirror")}>
                      <Icon name="flip" size={13} /> Flip horizontal
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={() => onTurn("flipv")}>
                      <Icon name="flip" size={13} className="is-vertical" /> Flip vertical
                    </button>
                  </div>
                  <label className="option" title="Cover the whole picture, cutting off the edges">
                    <input type="checkbox" checked={Boolean(clip.fill)} onChange={(e) => onChange({ fill: e.target.checked })} />
                    <span>Fill the picture</span>
                  </label>
                </>,
              )}
              {group(
                "Crop",
                <>
                  {onOpenCrop && (
                    <button type="button" className="btn btn--secondary" onClick={onOpenCrop}>
                      <Icon name="crop" size={13} /> Crop on the picture…
                    </button>
                  )}
                  {cropSliders}
                  {isCropped(clip.crop) && (
                    <button type="button" className="btn btn--ghost" onClick={() => onChange({ crop: NO_CROP })}>
                      Reset crop
                    </button>
                  )}
                </>,
                isCropped(clip.crop),
              )}
            </>
          )}

          {isPicture && !still && (
            <>
              <p className="insp__hint">{clip.cell ? "In a split screen: drag it on the preview to move it in its box." : "Drag the picture on the preview to move it; drag a corner to resize."}</p>
              <Slider id="insp-size" label="Size" min={0.1} max={1} step={0.01} value={clip.size} format={pct} onCheckpoint={onCheckpoint} onChange={(size) => onChange({ size }, true)} keyGroup="size" />
              <PositionSelect clip={clip} onChange={onChange} />
              <Slider id="insp-rotation" label="Rotation" min={-180} max={180} step={1} value={clip.angle ?? 0} format={(v) => `${Math.round(v)}°`} onCheckpoint={onCheckpoint} onChange={(angle) => onChange({ angle }, true)} keyGroup="angle" />
              <Slider id="insp-clip-opacity" label="Opacity" min={0} max={1} step={0.05} value={clip.opacity ?? 1} format={pct} onCheckpoint={onCheckpoint} onChange={(opacity) => onChange({ opacity }, true)} keyGroup="opacity" />
              {/* How it mixes with the clips under it, as the popular editor's Blend (the export does the same sums). */}
              <div className="insp__field">
                <label htmlFor="insp-blend">Blend</label>
                <Select<NonNullable<Clip["blend"]>> id="insp-blend" value={clip.blend ?? "normal"} options={VIDEO_BLENDS} onChange={(blend) => onChange({ blend: blend === "normal" ? undefined : blend })} />
              </div>
              {imageSize && <LayerPlace clip={clip} media={media} image={imageSize} onChange={onChange} />}
            </>
          )}

          {isPicture && !still && (
            <fieldset className="insp__group">
              <legend>
                Crop
                {isCropped(clip.crop) && (
                  <button type="button" className="insp__reset" onClick={() => onChange({ crop: NO_CROP })}>
                    Reset
                  </button>
                )}
              </legend>
              {onOpenCrop && (
                <button type="button" className="btn btn--secondary" onClick={onOpenCrop}>
                  <Icon name="crop" size={13} /> Crop on the picture…
                </button>
              )}
              {cropSliders}
            </fieldset>
          )}

          {isPicture && !still && (
            <div className="insp__pair">
              <label className="option">
                <input type="checkbox" checked={clip.mirror} onChange={() => onTurn("mirror")} />
                <span>Mirror</span>
              </label>
              <button type="button" className="btn btn--ghost insp__rotate" title="Turn it a quarter clockwise" onClick={() => onTurn("turn")}>
                <Icon name="rotate" size={14} />
                Rotate{clip.rotate ? ` · ${clip.rotate}°` : ""}
              </button>
              <label className="option" title="Cover the whole frame, cutting off the edges, instead of showing black bars">
                <input type="checkbox" checked={Boolean(clip.fill)} onChange={(e) => onChange({ fill: e.target.checked })} />
                <span>Fill the frame</span>
              </label>
            </div>
          )}

          {onReframe && !still && (
            <>
              <button type="button" className="btn btn--secondary" onClick={onReframe}>
                <Icon name={reframing === undefined ? "portrait" : "stop"} size={13} />
                {reframing === undefined ? "Auto reframe" : "Stop"}
              </button>
              <p className="insp__hint" role="status">
                {reframing === undefined ? "Fills the frame and keeps the person in it as they move." : `Looking for who to follow… ${reframing}%`}
              </p>
            </>
          )}

          {onFollow && !still && (
            <>
              <button type="button" className="btn btn--secondary" onClick={onFollow}>
                <Icon name="motion" size={13} />
                {isPicture && !isImage ? "Cover a moving thing" : "Follow a moving thing"}
              </button>
              <p className="insp__hint">
                {isPicture && !isImage ? "Blurs a face, a number plate or anything else, and stays on it as it moves." : "Stays by a face, a car or anything else in the video as it moves."}
              </p>
            </>
          )}

          {isPicture && !isImage && !still && (
            <>
              <label className="option">
                <input type="checkbox" checked={Boolean(clip.steady)} onChange={(e) => onChange({ steady: e.target.checked ? 2 : undefined })} />
                <span>Stabilize</span>
              </label>
              {Boolean(clip.steady) && (
                <>
                  <div className="segmented" role="group" aria-label="How steady">
                    {["Light", "Medium", "Strong"].map((label, i) => (
                      <button key={label} type="button" aria-pressed={clip.steady === i + 1} onClick={() => onChange({ steady: i + 1 })}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {!media?.source.local ? (
                    <div className="insp__hint">
                      {downloading ? "Downloading the video: it's steadied once it's on this PC." : "Only a file on this PC can be steadied."}
                      {onDownload && !downloading && (
                        <button type="button" className="btn btn--secondary" onClick={onDownload}>
                          <Icon name="download" size={13} />
                          Download it
                        </button>
                      )}
                    </div>
                  ) : steadyCopy?.error ? (
                    <p className="insp__warn">
                      <Icon name="alert" size={13} />
                      Couldn't steady it: {steadyCopy.error}
                    </p>
                  ) : (
                    !steadyCopy?.url && <p className="insp__hint">Steadying the video… {Math.round(steadyCopy?.percent ?? 0)}%</p>
                  )}
                </>
              )}
            </>
          )}

          {!isBlock && !still && (
          <fieldset className="insp__group">
            <legend>Fade</legend>
            <Slider id="insp-fade-in" label="In" min={0} max={maxFade} step={0.1} value={clip.fadeIn} format={sec} onCheckpoint={onCheckpoint} onChange={(fadeIn) => onChange({ fadeIn }, true)} />
            <Slider id="insp-fade-out" label="Out" min={0} max={maxFade} step={0.1} value={clip.fadeOut} format={sec} onCheckpoint={onCheckpoint} onChange={(fadeOut) => onChange({ fadeOut }, true)} />
          </fieldset>
          )}

          {/* A video's sound is in the Sound tab (like the popular editor's Audio); a sound file's is here, its main settings. */}
          {!isText &&
            !isShape &&
            !still &&
            !isImage &&
            !isBlock &&
            !isPicture &&
            (hasSound ? (
              <>
                <Slider
                  id="insp-volume"
                  label="Volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={clip.volume}
                  format={pct}
                  onCheckpoint={onCheckpoint}
                  onChange={(volume) => onChange({ volume }, true)}
                  keyGroup="volume"
                />
                <DenoiseOption clip={clip} media={media} onChange={onChange} />
                <DuckOption id="insp-duck" clip={clip} onChange={onChange} onCheckpoint={onCheckpoint} />
                <fieldset className="insp__group">
                  <legend>Sound fade</legend>
                  <Slider
                    id="insp-sound-fade-in"
                    label="In"
                    min={0}
                    max={maxSoundFade}
                    step={0.1}
                    value={clip.soundFadeIn ?? 0}
                    format={sec}
                    onCheckpoint={onCheckpoint}
                    onChange={(soundFadeIn) => onChange({ soundFadeIn }, true)}
                  />
                  <Slider
                    id="insp-sound-fade-out"
                    label="Out"
                    min={0}
                    max={maxSoundFade}
                    step={0.1}
                    value={clip.soundFadeOut ?? 0}
                    format={sec}
                    onCheckpoint={onCheckpoint}
                    onChange={(soundFadeOut) => onChange({ soundFadeOut }, true)}
                  />
                </fieldset>
              </>
            ) : (
              <p className="insp__note">This file has no sound.</p>
            ))}

          {streams.length > 0 && media && (
            <div className="insp__field">
              <label htmlFor="insp-quality">Source quality</label>
              <Select
                id="insp-quality"
                value={(isPicture ? media.videoFormat : media.audioFormat) ?? ""}
                options={streams.map((s) => ({ value: s.id, label: `${s.label} · ${s.detail} · ~${formatSize(s.sizeMb)}` }))}
                onChange={(id) => onFormat(isPicture ? { videoFormat: id } : { audioFormat: id })}
              />
            </div>
          )}

          {(onCutSilences || onSplitChapters) && (
            <div className="insp__pair">
              {onCutSilences && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={onCutSilences}
                  disabled={cuttingSilences}
                  title="Find and remove silent pauses in this clip"
                >
                  <Icon name="waveform" size={14} />
                  {cuttingSilences ? "Cutting silences…" : "Cut silences"}
                </button>
              )}
              {onSplitChapters && (
                <button type="button" className="btn btn--secondary" onClick={onSplitChapters} title="Split this clip at each chapter mark">
                  <Icon name="scissors" size={14} />
                  Split chapters
                </button>
              )}
            </div>
          )}

          <div className="insp__actions">
            {!still && (
              <button type="button" className="btn btn--secondary" onClick={onSplit} disabled={!canSplit} title="Split at the playhead (S)">
                <Icon name="scissors" size={14} />
                Split
              </button>
            )}
            <button type="button" className="btn btn--secondary" onClick={onDuplicate} title="Duplicate (Ctrl+D)">
              <Icon name="copy" size={14} />
              Duplicate
            </button>
            <button type="button" className="btn btn--secondary" onClick={onDelete} title="Delete (Delete)">
              <Icon name="trash" size={14} />
              Delete
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** A labelled range with its value; one undo step per drag. */
/** A few quick colours, and any colour on the wheel (open already when the colour is none of the quick ones). */
export function ColorField({ color, onChange, onCheckpoint, label = "Colour", swatches = TEXT_COLORS }: { color?: string; onChange: (color: string, live?: boolean) => void; onCheckpoint?: () => void; label?: string; swatches?: readonly { label: string; value: string }[] }) {
  const current = color ?? "#ffffff";
  const [wheel, setWheel] = useState(() => !swatches.some((c) => c.value === current));
  return (
    <fieldset className="insp__field">
      <legend>{label}</legend>
      <div className="insp__swatches">
        {swatches.map((c) => (
          <button
            key={c.value}
            type="button"
            className="insp__swatch"
            style={{ background: c.value }}
            aria-label={c.label}
            aria-pressed={(color ?? "#ffffff") === c.value}
            onClick={() => onChange(c.value)}
          />
        ))}
        <button type="button" className="insp__swatch insp__swatch-wheel" aria-label="Any colour" aria-pressed={wheel} onClick={() => setWheel((w) => !w)} />
      </div>
      {wheel && <ColorWheel color={current} onChange={onChange} onCheckpoint={onCheckpoint} />}
    </fieldset>
  );
}

/** Reduce noise: the tick box, and while the preview's cleaned copy is made, that (lib/voiceFx.ts). In Edit and Sound. */
export function DenoiseOption({ clip, media, onChange }: { clip: Clip; media?: MediaItem; onChange: (patch: ClipPatch) => void }) {
  const local = Boolean(media?.source.local);
  // The same made sound as the preview's (voice and pitch go into it too).
  const made = useVoiceTracks(local && clip.denoise ? [{ id: clip.id, path: media!.source.url, voice: clip.voice, pitch: clip.pitch, denoise: true }] : []).get(clip.id);
  return (
    <>
      <label className="option">
        <input type="checkbox" checked={Boolean(clip.denoise)} onChange={(e) => onChange({ denoise: e.target.checked || undefined })} />
        <span>Reduce noise</span>
      </label>
      {clip.denoise &&
        (!local ? (
          <p className="insp__hint">Heard in the export (a link plays as it is).</p>
        ) : made?.error ? (
          <p className="insp__warn">
            <Icon name="alert" size={13} />
            Couldn't clean the sound: {made.error}
          </p>
        ) : (
          !made && <p className="insp__hint">Cleaning the sound for the preview…</p>
        ))}
    </>
  );
}

/** Lower while someone talks (model.ts `duckKeys`): the tick box, and how much while it's on. In Edit and Sound. */
export function DuckOption({ id, clip, onChange, onCheckpoint }: { id: string; clip: Clip; onChange: (patch: ClipPatch, live?: boolean) => void; onCheckpoint: () => void }) {
  return (
    <>
      <label className="option">
        <input type="checkbox" checked={Boolean(clip.duck)} onChange={(e) => onChange({ duck: e.target.checked ? DUCK_DEFAULT : undefined })} />
        <span>Lower while someone talks</span>
      </label>
      {Boolean(clip.duck) && (
        <Slider id={id} label="Lower by" min={0.1} max={1} step={0.05} value={clip.duck ?? DUCK_DEFAULT} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={onCheckpoint} onChange={(duck) => onChange({ duck }, true)} />
      )}
    </>
  );
}

/** A text's paragraph alignments (centred is the usual, so it's stored as nothing). */
export const TEXT_ALIGNS = [
  { align: "left", label: "Left" },
  { align: undefined, label: "Centre" },
  { align: "right", label: "Right" },
] as const;

const AI_ENHANCE_HINT = "Redraws the picture sharper: clears blur, grain and blocky spots, and can make it twice as big. You see it on one picture first.";
const ENHANCE_HINT = "Clearer, brighter and more vivid in one click: dark parts lifted, bright parts held back, a little more colour and sharpness.";
/** The Image editor's Adjust sliders by kind. */
const ADJUST_GROUPS: [string, (typeof ADJUSTMENTS)[number]["id"][]][] = [
  ["Light", ["brightness", "contrast", "exposure", "highlights", "shadows", "whites", "blacks"]],
  ["Colour", ["saturation", "vibrance", "warmth", "tint", "hue"]],
  ["Detail", ["clarity", "posterize", "sharpen"]],
];

/** Image editor: a fold-away group of settings with its name as the heading (Photoshop's Properties sections). */
function Section({ title, open, children }: { title: string; open: boolean; children: ReactNode }) {
  return (
    <details className="insp__section" open={open}>
      <summary>
        <Icon name="chevronDown" size={12} />
        {title}
      </summary>
      <div className="insp__section-body">{children}</div>
    </details>
  );
}

export function Slider({
  id,
  label,
  min,
  max,
  step,
  value,
  format,
  onCheckpoint,
  onChange,
  keyGroup,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  onCheckpoint: () => void;
  onChange: (v: number) => void;
  /** Video editor: the keyframes this setting belongs to (a ◇ at the end when the editor offers them). */
  keyGroup?: KeyGroup;
}) {
  const keyed = useContext(KeyContext) !== null && keyGroup !== undefined;
  return (
    <div className={keyed ? "insp__slider has-key" : "insp__slider"}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, value)}
        disabled={max <= min}
        onPointerDown={onCheckpoint}
        onKeyDown={(e) => slides(e) && onCheckpoint()}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="mono">{format(value)}</span>
      {keyed && <KeyDiamond group={keyGroup} />}
    </div>
  );
}

/** A key that moves a focused slider. Others (Ctrl+Y, Tab) made an undo step first, which dropped what Redo had. */
const slides = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey && /^(Arrow|Page|Home$|End$)/.test(e.key);

const KEY_COLOURS = [
  { label: "Green screen", value: "#00b140" },
  { label: "Blue screen", value: "#0047bb" },
];
export const KEY_START = { strength: 50, softness: 20 };

/** Remove a colour (chroma key): a green or blue screen, or any colour picked on the preview, and how much goes. */
/** Background tab, for a photo: the AI finds its subject and the rest turns see-through (lib/cutout.ts). */
function RemoveBackground({
  cutOut,
  onCutOut,
  onRestore,
  onPeek,
  start,
  onStarted,
}: {
  cutOut: boolean;
  onCutOut?: (onStatus: (text: string) => void) => Promise<void>;
  onRestore?: () => void;
  onPeek?: (on: boolean) => void;
  start?: boolean;
  onStarted?: () => void;
}) {
  const [status, setStatus] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const run = () => {
    setFailed(null);
    setStatus("Getting ready…");
    onCutOut?.(setStatus)
      .catch((err) => setFailed(errorText(err)))
      .finally(() => setStatus(null));
  };
  // Once per request: React's development mode runs this twice on mount, which would cut the photo twice at once.
  const started = useRef(false);
  useEffect(() => {
    if (!start) started.current = false;
    if (!start || cutOut || started.current) return;
    started.current = true;
    onStarted?.();
    run();
    // Only when it's asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  // "Getting the AI for this (115 MB, only this once)… 62%": the download as a bar too.
  const percent = status ? Number(/(\d+)%/.exec(status)?.[1] ?? NaN) : NaN;
  return (
    <fieldset className="insp__group">
      <legend>Remove background</legend>
      {cutOut ? (
        <div className="insp__actions">
          <button
            type="button"
            className="btn btn--secondary"
            onPointerDown={() => onPeek?.(true)}
            onPointerUp={() => onPeek?.(false)}
            onPointerLeave={() => onPeek?.(false)}
            onKeyDown={(e) => (e.key === " " || e.key === "Enter") && onPeek?.(true)}
            onKeyUp={() => onPeek?.(false)}
            onBlur={() => onPeek?.(false)}
            title="Hold to see the original"
          >
            <Icon name="eye" size={14} />
            Original
          </button>
          <button type="button" className="btn btn--secondary" onClick={onRestore}>
            <Icon name="undo" size={14} />
            Restore
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn--secondary" disabled={status !== null} onClick={run}>
          <Icon name="wand" size={14} />
          Remove background
        </button>
      )}
      {!Number.isNaN(percent) && (
        <div className="insp__bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${percent}%` }} />
        </div>
      )}
      {status && <p className="insp__hint">{status}</p>}
      {failed && <p className="insp__hint">Couldn't remove the background: {failed}</p>}
      {!cutOut && !status && <p className="insp__hint">Finds the subject and hides the rest. It runs on this PC, without the internet.</p>}
    </fieldset>
  );
}

export function RemoveColour({ clip, onChange, onCheckpoint, onPick }: { clip: Clip; onChange: (patch: ClipPatch, live?: boolean) => void; onCheckpoint: () => void; onPick?: () => void }) {
  const key = clip.chroma;
  return (
    <fieldset className="insp__group">
      <legend>
        Remove a colour
        {key && (
          <button type="button" className="insp__reset" onClick={() => onChange({ chroma: undefined })}>
            Reset
          </button>
        )}
      </legend>
      <div className="insp__swatches">
        {KEY_COLOURS.map((c) => (
          <button
            key={c.value}
            type="button"
            className="insp__swatch"
            style={{ background: c.value }}
            aria-label={c.label}
            title={c.label}
            aria-pressed={key?.color === c.value}
            onClick={() => onChange({ chroma: { ...KEY_START, ...key, color: c.value } })}
          />
        ))}
        {onPick && (
          <button type="button" className="btn btn--secondary" title="Then click the colour on the preview" onClick={onPick}>
            <Icon name="eyedropper" size={13} /> Pick from the picture
          </button>
        )}
      </div>
      {!key && <p className="insp__hint">Make one colour see-through, like a green screen, to show what's under this clip.</p>}
      {key && !keyLine(key) && <p className="insp__hint">That colour is grey, so there's nothing to take out. Pick the coloured background.</p>}
      {key && (
        <>
          {/* The colour being removed, on its own line: next to the presets, a picked green looked like one of them. */}
          <div className="insp__slider">
            <span className="insp__row-label">Colour</span>
            <span className="insp__key-colour">
              <span className="insp__swatch" style={{ background: key.color }} aria-hidden="true" />
              <span className="mono">{key.color.toUpperCase()}</span>
            </span>
          </div>
          <Slider id="insp-key-strength" label="Strength" min={0} max={100} step={1} value={key.strength} format={(v) => String(v)} onCheckpoint={onCheckpoint} onChange={(strength) => onChange({ chroma: { ...key, strength } }, true)} />
          <Slider id="insp-key-soft" label="Soft edge" min={0} max={100} step={1} value={key.softness} format={(v) => String(v)} onCheckpoint={onCheckpoint} onChange={(softness) => onChange({ chroma: { ...key, softness } }, true)} />
        </>
      )}
    </fieldset>
  );
}

/** Text style presets: a font, the letters' colour and their edge (Preview.css draws them, project.rs the same in the
 * export). The fonts ship with Craftora (src-tauri/fonts), Impact comes with Windows. */
const TEXT_STYLES: { label: string; font: string; patch: Pick<Clip, "color" | "edge" | "edgeColor" | "edgeSize" | "glow" | "glowColor"> }[] = [
  // Rows of four; the four that glow last, as captions leave them out.
  { label: "Classic", font: "poppins-bold", patch: { color: "#ffffff", edge: undefined, edgeColor: undefined, edgeSize: undefined } },
  { label: "Outline", font: "archivo-black", patch: { color: "#ffffff", edge: "outline", edgeColor: undefined, edgeSize: undefined } },
  { label: "Subtitle", font: "lato-bold", patch: { color: "#ffffff", edge: "box", edgeColor: undefined, edgeSize: undefined } },
  { label: "Paper", font: "dm-serif-display", patch: { color: "#111111", edge: "box", edgeColor: "#ffffff", edgeSize: undefined } },
  { label: "Bold", font: "anton", patch: { color: "#ffd60a", edge: "outline", edgeColor: "#000000", edgeSize: 2 } },
  { label: "Meme", font: "impact", patch: { color: "#ffffff", edge: "outline", edgeColor: "#000000", edgeSize: 3 } },
  { label: "Pop", font: "bangers", patch: { color: "#ffffff", edge: "outline", edgeColor: "#ff2d78", edgeSize: 2 } },
  { label: "Cut-out", font: "archivo-black", patch: { color: "#111111", edge: "outline", edgeColor: "#ffffff", edgeSize: 3 } },
  { label: "3D", font: "alfa-slab-one", patch: { color: "#ffffff", edge: undefined, edgeColor: "#d81e3a", edgeSize: 1.5 } },
  { label: "Retro", font: "righteous", patch: { color: "#ffd60a", edge: undefined, edgeColor: "#2b59c3", edgeSize: 2 } },
  { label: "Arcade", font: "russo-one", patch: { color: "#00e5ff", edge: undefined, edgeColor: "#c2187a", edgeSize: 2 } },
  { label: "Vlog", font: "pacifico", patch: { color: "#fff1d6", edge: "outline", edgeColor: "#7a4a2b", edgeSize: 2 } },
  { label: "Label", font: "barlow-condensed", patch: { color: "#111111", edge: "box", edgeColor: "#ffd60a", edgeSize: undefined } },
  { label: "Sticker", font: "kanit-bold", patch: { color: "#ffffff", edge: "box", edgeColor: "#d81e3a", edgeSize: undefined } },
  { label: "News", font: "barlow-condensed", patch: { color: "#ffffff", edge: "box", edgeColor: "#0b4fb3", edgeSize: undefined } },
  { label: "Taxi", font: "bebas-neue", patch: { color: "#ffd60a", edge: "box", edgeColor: "#111111", edgeSize: undefined } },
  { label: "Candy", font: "lobster", patch: { color: "#ff6fae", edge: "outline", edgeColor: "#ffffff", edgeSize: 2 } },
  { label: "Mint", font: "poppins-bold", patch: { color: "#0f5a3c", edge: "box", edgeColor: "#c8f5dc", edgeSize: undefined } },
  { label: "Gaming", font: "black-ops-one", patch: { color: "#7dff3a", edge: "outline", edgeColor: "#2b0a4f", edgeSize: 2 } },
  { label: "Fire", font: "bangers", patch: { color: "#ff9a1f", edge: "outline", edgeColor: "#8a1200", edgeSize: 2 } },
  { label: "Neon", font: "pacifico", patch: { color: "#ffffff", edge: "outline", edgeColor: "#00d8ff", edgeSize: undefined, glow: 0.3, glowColor: "#00d8ff" } },
  { label: "Hot pink", font: "lobster", patch: { color: "#ffffff", edge: "outline", edgeColor: "#ff2d9b", edgeSize: undefined, glow: 0.3, glowColor: "#ff2d9b" } },
  { label: "Laser", font: "russo-one", patch: { color: "#ffffff", edge: "outline", edgeColor: "#19e34a", edgeSize: undefined, glow: 0.3, glowColor: "#19e34a" } },
  { label: "Glow", font: "bebas-neue", patch: { color: "#ffffff", edge: "outline", edgeColor: "#ffffff", edgeSize: 0.5, glow: 0.4, glowColor: "#ffffff" } },
];

/** Text tab: the style presets as tiles, each "Aa" drawn in its style. `glow`: whether the text can glow (captions can't):
 * then Neon shows, and the other styles turn the glow off. Captions keep their own font too: it's for reading. */
export function TextStyles({ clip, onChange, glow = false }: { clip: Pick<Clip, "color" | "edge" | "edgeColor" | "edgeSize"> & Partial<Pick<Clip, "glow" | "glowColor" | "font">>; onChange: (patch: ClipPatch) => void; glow?: boolean }) {
  useEffect(() => {
    if (glow) TEXT_STYLES.forEach((s) => void loadFont(s.font).catch(() => {}));
  }, [glow]);
  // A font the user picked from the list stays; one that came with a style goes with it.
  const ownFont = clip.font && !TEXT_STYLES.some((s) => s.font === clip.font);
  const same = (p: (typeof TEXT_STYLES)[number]["patch"]) =>
    (clip.color ?? "#ffffff") === p.color && clip.edge === p.edge && clip.edgeColor === p.edgeColor && clip.edgeSize === p.edgeSize && (!glow || (clip.glow === p.glow && clip.glowColor === p.glowColor));
  return (
    <fieldset className="insp__group">
      <legend>Style</legend>
      <div className="insp__styles">
        {TEXT_STYLES.filter((s) => glow || !s.patch.glow).map(({ label, font, patch }) => (
          <button key={label} type="button" className="insp__style" aria-pressed={same(patch)} onClick={() => onChange(glow ? { glow: undefined, glowColor: undefined, ...patch, ...(!ownFont && { font }) } : patch)}>
            <span className="insp__style-stage">
            <span
              className={`insp__style-sample${patch.edge ? ` is-${patch.edge}` : ""}`}
              style={{ color: patch.color, ...(glow && { fontFamily: textFontFace(font)?.family, fontWeight: textFontFace(font)?.weight }), ...(patch.edgeColor && { "--edge-color": patch.edgeColor }), ...(patch.edgeSize && { "--edge-k": patch.edgeSize }), ...(patch.glow && { filter: `drop-shadow(0 0 ${patch.glow}em ${patch.glowColor})` }) } as CSSProperties}
            >
              Aa
            </span>
            </span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** The tiles' photo width, in px (Clarity's blur is sized to it). */
const PRESET_TILE = 56;

/**
 * Image editor, Adjust tab: presets to start from, each tile the picked photo with that look, then the ones saved on this
 * PC. A preset replaces the sliders (Enhance stays); "Save" keeps the sliders as they are; × forgets a saved one.
 */
function AdjustPresets({ clip, photo, onChange }: { clip: Clip; photo: string; onChange: (patch: ClipPatch) => void }) {
  const [mine, setMine] = useState(savedPresets);
  const change = (next: SavedPreset[]) => {
    setMine(next);
    keepPresets(next);
  };
  const sliders = (a?: Adjust): Adjust => Object.fromEntries(ADJUSTMENTS.flatMap(({ id }) => (a?.[id] ? [[id, a[id]]] : [])));
  const now = JSON.stringify(sliders(clip.adjust));
  const all = [...ADJUST_PRESETS.map((p) => ({ ...p, saved: false })), ...mine.map((p) => ({ id: p.id, label: p.name, adjust: p.adjust, saved: true }))];
  const filters = all.map((p) => stepsFilter(adjustSteps(p.adjust), PRESET_TILE));
  // The tiles' own SVG filters (the page draws only the ones the layers use).
  const defs = stepDefs(all.flatMap((p) => adjustSteps(p.adjust))) + clarityDefs(filters.join(" "));
  const tile = (p: (typeof all)[number], i: number) => (
    <button type="button" className="insp__style insp__preset" aria-pressed={JSON.stringify(sliders(p.adjust)) === now} onClick={() => onChange({ adjust: { ...sliders(p.adjust), ...(clip.adjust?.enhance && { enhance: 1 }) } })}>
      <img src={photo} alt="" draggable={false} style={{ filter: filters[i] }} />
      <span className="truncate">{p.label}</span>
    </button>
  );
  return (
    <>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: defs }} />
      <div className="insp__styles insp__presets">
        {all.map((p, i) =>
          p.saved ? (
            <span key={p.id} className="insp__mystyle">
              {tile(p, i)}
              <button type="button" className="insp__mystyle-forget" aria-label={`Delete preset ${p.label}`} onClick={() => change(mine.filter((x) => x.id !== p.id))}>
                <Icon name="x" size={10} />
              </button>
            </span>
          ) : (
            <Fragment key={p.id}>{tile(p, i)}</Fragment>
          ),
        )}
        <button
          type="button"
          className="insp__style insp__style-save"
          disabled={now === "{}"}
          onClick={() => change([...mine, { id: crypto.randomUUID(), name: `My preset ${mine.length + 1}`, adjust: sliders(clip.adjust) }])}
        >
          <Icon name="plus" size={16} />
          <span>Save</span>
        </button>
      </div>
    </>
  );
}

/**
 * Image editor, Text tab: text looks saved on this PC (font, colour, edge, glow, letter and line spacing, alignment), put
 * on the picked text in one click. "Save style" keeps the picked text's look; × forgets one.
 */
function MyTextStyles({ clip, onChange }: { clip: Clip; onChange: (patch: ClipPatch) => void }) {
  const [styles, setStyles] = useState(savedStyles);
  const change = (next: SavedStyle[]) => {
    setStyles(next);
    keepStyles(next);
  };
  const same = (s: SavedStyle) => LOOK_KEYS.every((k) => (clip[k] ?? undefined) === (s.look[k] ?? undefined));
  return (
    <fieldset className="insp__group">
      <legend>My styles</legend>
      <div className="insp__styles">
        {styles.map((s) => {
          const face = textFontFace(s.look.font);
          return (
            <span key={s.id} className="insp__mystyle">
              <button type="button" className="insp__style" aria-pressed={same(s)} onClick={() => onChange(lookOf(s.look))}>
                <span className="insp__style-stage">
                <span
                  className={`insp__style-sample${s.look.edge ? ` is-${s.look.edge}` : ""}`}
                  style={
                    {
                      color: s.look.color ?? "#ffffff",
                      ...(face && { fontFamily: face.family, fontWeight: face.weight }),
                      ...(s.look.edgeColor && { "--edge-color": s.look.edgeColor }),
                      ...(s.look.edgeSize && { "--edge-k": s.look.edgeSize }),
                      ...(s.look.glow && { filter: `drop-shadow(0 0 ${s.look.glow}em ${s.look.glowColor ?? "#ffffff"})` }),
                    } as CSSProperties
                  }
                >
                  Aa
                </span>
                </span>
                <span className="truncate">{s.name}</span>
              </button>
              <button type="button" className="insp__mystyle-forget" aria-label={`Delete style ${s.name}`} onClick={() => change(styles.filter((x) => x.id !== s.id))}>
                <Icon name="x" size={10} />
              </button>
            </span>
          );
        })}
        <button
          type="button"
          className="insp__style insp__style-save"
          onClick={() => change([...styles, { id: crypto.randomUUID(), name: `Style ${styles.length + 1}`, look: lookOf(clip) }])}
        >
          <Icon name="plus" size={16} />
          <span>Save style</span>
        </button>
      </div>
    </fieldset>
  );
}

/** Text tab: how the text comes in, goes out and moves while shown (textMotion.ts), as tiles that show each move. */
function TextAnimations({
  clip,
  onChange,
  onCheckpoint,
  onPreview,
}: {
  clip: Clip;
  onChange: (patch: ClipPatch, live?: boolean) => void;
  onCheckpoint: () => void;
  onPreview?: (from: number, seconds: number) => void;
}) {
  const [part, setPart] = useState<keyof TextAnim>("in");
  const anim = (clip.anim ?? {}) as TextAnim;
  // No part left: no `anim` at all, as before any was picked.
  const set = (next: TextAnim, live?: boolean) => onChange({ anim: next.in || next.out || next.loop ? next : undefined }, live);
  const on = anim[part];
  const items = part === "in" ? TEXT_IN : part === "out" ? TEXT_OUT : TEXT_LOOP;
  const sec = (v: number) => `${v.toFixed(1)} s`;
  // A new pick plays once in the preview, as the popular editor does: the in or a loop from the start, the out to the end.
  const pick = (item?: (typeof items)[number]) => {
    if (on?.kind === item?.kind) return;
    set({ ...anim, [part]: item && ("period" in item ? { kind: item.kind, period: item.period } : { kind: item.kind, length: item.length }) } as TextAnim);
    if (!item) return;
    const seconds = Math.min(clipLength(clip), "period" in item ? item.period : item.length);
    onPreview?.(part === "out" ? clipEnd(clip) - seconds : clip.start, seconds);
  };
  return (
    <fieldset className="insp__group">
      <legend>Animation</legend>
      <div className="segmented" role="group" aria-label="Animation">
        {(["in", "out", "loop"] as const).map((p) => (
          <button key={p} type="button" aria-pressed={part === p} onClick={() => setPart(p)}>
            {{ in: "In", out: "Out", loop: "Loop" }[p]}
            {anim[p] && " •"}
          </button>
        ))}
      </div>
      <div className="insp__styles">
        {[undefined, ...items].map((item) => (
          <button
            key={item?.kind ?? "none"}
            type="button"
            className="insp__style"
            aria-pressed={on?.kind === item?.kind}
            // A new kind starts at its own length (typewriter's is longer).
            onClick={() => pick(item)}
          >
            <span className={`insp__anim-sample${item ? ` is-${part}-${item.kind}` : ""}`}>Aa</span>
            <span>{item?.label ?? "None"}</span>
          </button>
        ))}
      </div>
      {on &&
        ("period" in on ? (
          <Slider id="insp-anim-period" label="Speed" min={0.3} max={3} step={0.1} value={on.period} format={sec} onCheckpoint={onCheckpoint} onChange={(period) => set({ ...anim, loop: { ...on, period } }, true)} />
        ) : (
          <Slider
            id="insp-anim-length"
            label="Length"
            min={0.1}
            max={Math.max(0.1, Math.floor(clipLength(clip) * 10) / 10)}
            step={0.1}
            value={on.length}
            format={sec}
            onCheckpoint={onCheckpoint}
            onChange={(length) => set({ ...anim, [part]: { ...on, length } } as TextAnim, true)}
          />
        ))}
    </fieldset>
  );
}

/** Text tab with no text picked: a new one at the playhead, in three sizes (letter height over the frame's). */
export function AddText({
  onAdd,
  still,
  font,
  onFont,
}: {
  onAdd: (size?: number) => void;
  /** The Image editor: no playhead hint. */
  still?: boolean;
  /** The font the next text gets, picked before adding one. */
  font?: TextFont;
  onFont?: (font: TextFont | undefined) => void;
}) {
  return (
    <div className="insp__add-text">
      <button type="button" className="insp__add-title" onClick={() => onAdd(0.12)}>
        Add a title
      </button>
      <button type="button" className="insp__add-subtitle" onClick={() => onAdd(0.07)}>
        Add a subtitle
      </button>
      <button type="button" onClick={() => onAdd(0.045)}>
        Add body text
      </button>
      {!still && <p className="insp__hint">It goes on the timeline at the red playhead.</p>}
      {onFont && (
        <fieldset className="insp__group">
          <legend>Font</legend>
          <FontPicker value={font} video={!still} onChange={onFont} />
        </fieldset>
      )}
    </div>
  );
}

/** Text → Font: every font, on this PC and the free library (FontPicker). `video`: only ones the video export can draw. */
export function FontLibrary({ selected, video, onChange }: { selected?: TextFont; video: boolean; onChange: (patch: ClipPatch) => void }) {
  return (
    <fieldset className="insp__group">
      <legend>Font</legend>
      <FontPicker value={selected} video={video} onChange={(font) => onChange({ font })} />
      <p className="insp__hint">Fonts on this PC, and free fonts from Google Fonts that download the first time you pick one.</p>
    </fieldset>
  );
}

function PositionSelect({ clip, onChange, disabled }: { clip: Clip; onChange: (patch: ClipPatch) => void; disabled?: boolean }) {
  const preset = presetAt(clip.x, clip.y);
  return (
    <div className="insp__field">
      <span className="insp__field-head">
        <label htmlFor="insp-position">Place</label>
        <KeyDiamond group="position" />
      </span>
      <Select<string>
        id="insp-position"
        value={preset ?? "custom"}
        disabled={disabled}
        options={[
          ...(preset ? [] : [{ value: "custom", label: "Where you dragged it" }]),
          ...Object.entries(POSITIONS).map(([key, p]) => ({ value: key, label: p.label })),
        ]}
        onChange={(key) => {
          const p = POSITIONS[key as Position];
          if (p) onChange({ x: p.x, y: p.y });
        }}
      />
    </div>
  );
}
