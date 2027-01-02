import { useEffect, useRef, useState } from "react";
import type { AudioContainer, ExportSettings, VideoContainer } from "../types";
import { FRAMES, formatSize, videosFolder, type ExportPlan } from "../project/exportPlan";
import { Icon } from "./Icon";
import { ImageExportOptions } from "./ImageExportOptions";
import { useConfirm } from "./ConfirmDialog";
import { Select } from "./Select";
import { BrandIcon, type Brand } from "./BrandIcon";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import "./ExportPanel.css";

interface ExportPanelProps {
  settings: ExportSettings;
  onChange: (patch: Partial<ExportSettings>) => void;
  plan: ExportPlan;
  /** Whether Fast/Precise applies (a single untouched clip). */
  cutModeApplies: boolean;
  /** Whether anything on the timeline has a picture. */
  hasPicture: boolean;
  onAddToQueue: () => void;
  /** Everything that goes in the file, for the "Add to queue?" box (exportFacts.ts). */
  facts: () => [string, string][];
  /** Bumps each time a job is queued, to replay the confirmation. */
  queuedCount: number;
  /** The usual export folder (Settings > Files). */
  outputDir: string;
  /** The folder picked for this export (Save to > Change); the usual one when absent. */
  folder?: string;
  /** Folders picked before, newest first. */
  recentFolders?: string[];
  /** Save to > Change: a folder for this export (null: the usual one), or "choose" to pick one. Absent in the browser preview. */
  onFolder?: (dir: string | null | "choose") => void;
  /** What does the work for "Fast", e.g. "your NVIDIA graphics card"; null while checking. */
  fastEncoder: string | null;
  /** A preset: picks the frame and sets every picture to fill it (or to fit). */
  onPreset: (frameId: string, fill: boolean) => void;
  /** An image (Image editor), its size: PNG or JPG options, nothing about video or cutting. */
  still?: { width: number; height: number };
  /** An image: the picture as it is now, for Enhance's before/after. */
  stillPicture?: () => Promise<HTMLCanvasElement>;
  /** The file's size measured (a picture: made as Save makes it; a video: from encoded samples), or null to keep the guess. */
  measure?: () => Promise<{ mb: number; exact: boolean } | null>;
}

/** One click for the usual places a video goes. */
const PRESETS: { label: string; detail: string; frameId: string; fill: boolean; brands: Brand[] }[] = [
  { label: "YouTube", detail: "16:9", frameId: "1080p", fill: false, brands: ["youtube"] },
  // Reels are Instagram's: its logo stands for them.
  { label: "TikTok · Reels · Shorts", detail: "9:16", frameId: "vertical", fill: true, brands: ["tiktok", "instagram", "shorts"] },
  { label: "Instagram post", detail: "1:1", frameId: "square", fill: true, brands: ["instagram"] },
];

const VIDEO_CONTAINERS: VideoContainer[] = ["mp4", "mkv", "gif"];
const GIF_SIZES = [
  { width: 480, label: "Small" },
  { width: 720, label: "Medium" },
  { width: 1080, label: "Large" },
];
const GIF_FPS = [10, 15, 24];
const AUDIO_CONTAINERS: AudioContainer[] = ["mp3", "wav", "flac"];

export function ExportPanel({
  settings,
  onChange,
  plan,
  cutModeApplies,
  hasPicture,
  onAddToQueue,
  facts,
  queuedCount,
  outputDir,
  folder = outputDir,
  recentFolders = [],
  onFolder,
  fastEncoder,
  onPreset,
  still,
  stillPicture,
  measure,
}: ExportPanelProps) {
  const [copied, setCopied] = useState(false);
  // The measured size, a moment after the last change: a picture's guess shows until then, a video says it's measuring.
  const [measured, setMeasured] = useState<{ mb: number; exact: boolean; for: string } | null>(null);
  const [measuring, setMeasuring] = useState<string | null>(null);
  const sizeKey = JSON.stringify([
    plan.kind === "render" && [plan.spec.width, plan.spec.height, plan.spec.fps, plan.spec.container, plan.spec.output, plan.spec.quality, plan.spec.hdr, plan.spec.imageQuality, plan.spec.transparent],
    plan.kind !== "empty" && plan.sizeMb,
    still && [settings.imageEnhance, settings.imageAi],
  ]);
  useEffect(() => {
    if (!measure) return;
    let live = true;
    setMeasuring(sizeKey);
    const timer = window.setTimeout(() => {
      measure()
        .then((m) => live && setMeasured(m && { ...m, for: sizeKey }))
        .catch(() => live && setMeasured(null))
        .finally(() => live && setMeasuring(null));
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // The function is new each render; the key says when the picture would change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizeKey]);
  const size = measured?.for === sizeKey ? measured : null;
  const mb = size?.mb ?? (plan.kind === "empty" ? 0 : plan.sizeMb);
  // 0: a website or a live recording that didn't say.
  const guess = mb > 0 ? `${size?.exact ? "" : "≈ "}${formatSize(mb)}` : "Not known";
  const sizeText = !size && !still && measuring === sizeKey ? "Measuring…" : guess;
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number; inside: Element | null } | null>(null);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const folderItems: MenuItem[] = onFolder
    ? [
        { label: outputDir, icon: "folder", shortcut: "Usual", current: same(folder, outputDir), onClick: () => onFolder(null) },
        ...recentFolders.filter((d) => !same(d, outputDir)).map((d): MenuItem => ({ label: d, icon: "folder", current: same(folder, d), onClick: () => onFolder(d) })),
        "sep",
        { label: "Choose another folder…", onClick: () => onFolder("choose") },
      ]
    : [];
  const [moreBelow, setMoreBelow] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isVideo = !still && settings.output === "video";
  const isGif = isVideo && settings.videoContainer === "gif";
  const ready = plan.kind !== "empty";

  // Show the "More settings below" bar while the end of the settings is out of view.
  useEffect(() => {
    const body = bodyRef.current;
    const end = endRef.current;
    if (!body || !end) return;
    const observer = new IntersectionObserver(([entry]) => setMoreBelow(!entry.isIntersecting), { root: body });
    observer.observe(end);
    return () => observer.disconnect();
  }, []);

  const { ask, dialog } = useConfirm();
  // What the file will be, before it's queued: quality, how it's made, size, where it goes.
  const confirmAdd = async () => {
    if (plan.kind === "empty") return;
    // A picture saves straight away: the questions below are about video and sound.
    if (still) return onAddToQueue();
    const how =
      plan.kind === "simple"
        ? !isVideo
          ? `The sound only, as ${plan.fileName.split(".").pop()?.toUpperCase()}.`
          : settings.cutMode === "fast"
            ? "Copied as it is: no quality lost. The start snaps to the nearest keyframe, up to a second or two early."
            : "Re-made only around the cut, so it starts exactly where you set it."
        : !isVideo
          ? "The timeline's sound, mixed into one file."
          : isGif
            ? "Made as a video first, then turned into a GIF with its own colours. It loops forever and has no sound."
            : settings.quality === "fast"
            ? `Re-made quickly${fastEncoder ? ` with ${fastEncoder}` : ""} (Fast).`
            : "Re-made at the best quality, slower and smaller (Best).";
    const enhancing = plan.kind === "render" && plan.spec.media.some((m) => m.enhance);
    // The same link twice is one download (App `queueExport`).
    const sites = plan.kind === "render" ? new Set(plan.spec.media.filter((m) => !m.local).map((m) => `${m.src} ${m.format}`)).size : 0;
    const rows: [string, string][] = [
      ["File", mb > 0 ? `${plan.fileName} · ${guess}` : plan.fileName],
      ["Saves to", folder],
      ...(sites > 1 ? [["Website videos", `${sites}. Each one is saved in "${videosFolder(plan.fileName)}" in that folder as soon as it's downloaded, then they're joined into one ${isVideo ? "video" : "sound file"}.`] as [string, string]] : []),
      ...(isVideo ? [["Picture", plan.quality] as [string, string]] : []),
      ...facts(),
      ["How", enhancing ? `AI enhance comes first, unless a clip already has it. It can take many times longer than the video itself. Then: ${how[0].toLowerCase()}${how.slice(1)}` : how],
    ];
    const ok = await ask({
      title: "Add to queue?",
      message: (
        <dl className="export__summary">
          {rows.map(([term, text]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      ),
      confirmLabel: "Add to queue",
      note: "You can cancel it from the queue while it runs.",
    });
    if (ok) onAddToQueue();
  };

  const copy = async () => {
    if (plan.kind === "empty") return;
    try {
      await navigator.clipboard.writeText(plan.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <aside className="export" aria-label="Export settings">
      <div ref={bodyRef} className="export__body">
        <h2 className="export__title">Export</h2>

        {still ? (
          <ImageExportOptions settings={settings} onChange={onChange} image={still} picture={stillPicture} />
        ) : (
        <fieldset>
          <legend className="section-label">Output</legend>
          <div className="export__output">
            <div className="segmented" role="group" aria-label="Output type">
              <button type="button" aria-pressed={isVideo} disabled={!hasPicture} onClick={() => onChange({ output: "video" })}>
                Video
              </button>
              <button type="button" aria-pressed={!isVideo} onClick={() => onChange({ output: "audio" })}>
                Audio only
              </button>
            </div>
            <label htmlFor="container" className="sr-only">
              File type
            </label>
            {isVideo ? (
              <Select<VideoContainer>
                id="container"
                className="mono"
                value={settings.videoContainer}
                options={VIDEO_CONTAINERS.map((c) => ({ value: c, label: c.toUpperCase() }))}
                onChange={(videoContainer) => onChange({ videoContainer })}
              />
            ) : (
              <Select<AudioContainer>
                id="container"
                className="mono"
                value={settings.audioContainer}
                options={AUDIO_CONTAINERS.map((c) => ({ value: c, label: c.toUpperCase() }))}
                onChange={(audioContainer) => onChange({ audioContainer })}
              />
            )}
          </div>
        </fieldset>
        )}

        {isGif && (
          <>
            <fieldset>
              <legend className="section-label">GIF size</legend>
              <div className="segmented" role="group" aria-label="GIF size">
                {GIF_SIZES.map((s) => (
                  <button key={s.width} type="button" aria-pressed={(settings.gifWidth ?? 720) === s.width} onClick={() => onChange({ gifWidth: s.width })}>
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="export__trade">
                {plan.kind === "render" ? plan.quality.split(" · ")[0] : `${settings.gifWidth ?? 720} px wide`}. Loops forever, no sound.
              </p>
            </fieldset>
            <fieldset>
              <legend className="section-label">Frames a second</legend>
              <div className="segmented" role="group" aria-label="GIF frames a second">
                {GIF_FPS.map((f) => (
                  <button key={f} type="button" aria-pressed={(settings.gifFps ?? 15) === f} onClick={() => onChange({ gifFps: f })}>
                    {f} fps
                  </button>
                ))}
              </div>
              <p className="export__trade">Smoother GIFs make larger files. The size is shown below.</p>
            </fieldset>
          </>
        )}

        {/* Not for a GIF: these sites want a video. Its Frame is right below. */}
        {isVideo && !isGif && hasPicture && (
          <fieldset>
            <legend className="section-label">Made for</legend>
            <div className="export__presets">
              {PRESETS.map((p) => (
                <button key={p.frameId} type="button" className="export__preset" aria-pressed={settings.frameId === p.frameId} onClick={() => onPreset(p.frameId, p.fill)}>
                  <span className="export__brands" aria-hidden="true">
                    {p.brands.map((b) => (
                      <BrandIcon key={b} brand={b} />
                    ))}
                  </span>
                  <strong>{p.label}</strong>
                  <span>{p.detail}</span>
                </button>
              ))}
            </div>
            <p className="export__hint">Picks the frame. For upright and square ones, every picture fills the frame (edges cut off) instead of showing black bars.</p>
          </fieldset>
        )}

        {isVideo && plan.kind === "render" && (
          <div className="export__field">
            <label htmlFor="frame" className="section-label">
              Frame
            </label>
            <Select id="frame" value={settings.frameId} options={FRAMES.map((f) => ({ value: f.id, label: f.label }))} onChange={(frameId) => onChange({ frameId })} />
          </div>
        )}

        {isVideo && !isGif && plan.kind === "render" && (
          <fieldset>
            <legend className="section-label">Speed</legend>
            <div className="segmented" role="group" aria-label="Export speed" aria-describedby="speed-detail">
              <button type="button" aria-pressed={settings.quality === "fast"} onClick={() => onChange({ quality: "fast" })}>
                Fast
              </button>
              <button type="button" aria-pressed={settings.quality === "best"} onClick={() => onChange({ quality: "best" })}>
                Best quality
              </button>
            </div>
            <p id="speed-detail" className="export__trade">
              {settings.quality === "fast"
                ? fastEncoder && fastEncoder !== "the processor"
                  ? `Uses ${fastEncoder}: several times quicker. Files are a little larger.`
                  : "Uses a quick setting on the processor: no graphics card that can make videos was found, or Settings > Files says to use the processor."
                : "Uses the processor at a careful setting: the smallest, cleanest file, but it takes several times longer."}
            </p>
          </fieldset>
        )}

        {!still && settings.output === "video" && hasPicture && (
          <fieldset>
            <legend className="section-label">AI enhance</legend>
            <label className="option">
              <input type="checkbox" checked={Boolean(settings.enhance)} onChange={(e) => onChange({ enhance: e.target.checked ? { size: 1, level: 2 } : undefined })} />
              <span>Enhance every video and photo</span>
            </label>
            <p className="export__trade">
              {settings.enhance
                ? "Clears blur, grain and blocky spots while exporting. It can take many times longer than the video itself; the queue shows the time left."
                : "Clears blur, grain and blocky spots while exporting. To see it first, use AI enhance on a clip."}
            </p>
          </fieldset>
        )}

        {plan.kind === "render" && plan.canHdr && (
          <fieldset>
            <legend className="section-label">Colours</legend>
            <div className="segmented" role="group" aria-label="Colours" aria-describedby="hdr-detail">
              <button type="button" aria-pressed={!settings.hdr} onClick={() => onChange({ hdr: false })}>
                Standard
              </button>
              <button type="button" aria-pressed={Boolean(settings.hdr)} onClick={() => onChange({ hdr: true })}>
                HDR
              </button>
            </div>
            <p id="hdr-detail" className="export__trade">
              {settings.hdr
                ? "Keeps your HDR video as bright as it was filmed (10-bit HEVC). Shows as HDR on phones, YouTube and HDR screens; some older PCs can't play it."
                : "Plays everywhere. HDR video is brought down to normal colours, as the preview shows it."}
            </p>
          </fieldset>
        )}

        {!still && !isGif && (
        <fieldset>
          <legend className="section-label">Cut mode</legend>
          {cutModeApplies ? (
            <>
              <div className="segmented" role="group" aria-label="Cut mode" aria-describedby="cut-mode-detail">
                <button type="button" aria-pressed={settings.cutMode === "fast"} onClick={() => onChange({ cutMode: "fast" })}>
                  Fast
                </button>
                <button type="button" aria-pressed={settings.cutMode === "precise"} onClick={() => onChange({ cutMode: "precise" })}>
                  Precise
                </button>
              </div>
              <p id="cut-mode-detail" className="export__trade">
                {settings.cutMode === "fast"
                  ? "Keeps original quality, no re-encoding. The start snaps to the nearest keyframe and can shift a second or two."
                  : "Frame-accurate. Re-encodes the clip, so it's slower and compressed again."}
              </p>
            </>
          ) : (
            <p className="export__trade">
              {ready
                ? `${isVideo ? "Your timeline is rendered as one new video: frame-accurate, every edit included" : "Your timeline's sound is mixed into one file, every edit included"}. A single untouched clip can use the faster lossless cut instead.`
                : "Add something to the timeline first."}
            </p>
          )}
        </fieldset>
        )}

        {ready && !still && (
          <details className="export__command">
            <summary>
              <Icon name="terminal" size={14} />
              Command that will run
              <Icon name="chevronDown" size={14} className="export__chevron" />
            </summary>
            <div className="export__code">
              <pre className="mono">{plan.command}</pre>
              <button type="button" className="btn btn--ghost" onClick={copy}>
                <Icon name={copied ? "check" : "copy"} size={13} />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </details>
        )}
        <div ref={endRef} className="export__end" aria-hidden="true" />

        {moreBelow && (
          <button
            type="button"
            className="export__more"
            onClick={() => bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: "smooth" })}
          >
            More settings below
            <Icon name="chevronDown" size={14} />
          </button>
        )}
      </div>

      <div className="export__foot">
        {ready && (
          <dl className="export__summary">
            <dt>
              <label htmlFor="export-name">File</label>
            </dt>
            <dd className="export__name">
              <input
                id="export-name"
                className="field mono"
                value={settings.name ?? plan.fileName.replace(/\.[^.]+$/, "")}
                placeholder={plan.fileName.replace(/\.[^.]+$/, "")}
                maxLength={80}
                spellCheck={false}
                title="Name the file, so you can tell your exports apart"
                // What Windows doesn't allow in a file name can't be typed.
                onChange={(e) => onChange({ name: e.target.value.replace(/[\\/:*?"<>|%\u0000-\u001f]/g, "") })}
              />
              <span className="mono">.{plan.fileName.split(".").pop()}</span>
            </dd>
            <dt>Size</dt>
            <dd className="mono">{sizeText}</dd>
            <dt>Save to</dt>
            <dd className="export__folder">
              <span className="mono truncate" title={folder}>
                {folder}
              </span>
              {onFolder && (
                <button
                  type="button"
                  className="export__change"
                  aria-haspopup="menu"
                  aria-expanded={Boolean(folderMenu)}
                  onClick={(e) => {
                    const b = e.currentTarget.getBoundingClientRect();
                    setFolderMenu({ x: b.left, y: b.bottom + 4, inside: e.currentTarget.closest("dialog") });
                  }}
                >
                  Change
                </button>
              )}
            </dd>
          </dl>
        )}
        <button type="button" className="btn btn--primary export__add" onClick={() => void confirmAdd()} disabled={!ready}>
          <span key={queuedCount} className={queuedCount > 0 ? "export__add-label is-queued" : "export__add-label"}>
            {still ? `Save ${plan.kind === "empty" ? "picture" : (plan.fileName.split(".").pop() ?? "").toUpperCase().replace("WEBP", "WebP")}` : "Add to queue"}
          </span>
          <kbd>Ctrl ↵</kbd>
        </button>
        {plan.kind === "empty" && <p className="export__hint">{plan.reason}</p>}
      </div>
      {dialog}
      {folderMenu && <ContextMenu x={folderMenu.x} y={folderMenu.y} inside={folderMenu.inside} label="Save to" items={folderItems} onClose={() => setFolderMenu(null)} />}
    </aside>
  );
}
