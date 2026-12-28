import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { BATCH_DEFAULTS, batchName, batchProject, batchSize, batchType, seeThrough, type BatchSettings, type BatchType, type CopiedEdits } from "../lib/batch";
import { composeImage } from "../lib/compose";
import { removeBackground } from "../lib/cutout";
import { draw as smallCopy } from "../lib/thumbnail";
import { errorText, inDesktopApp, makeSaveSubfolder, openLocal, pickFolder, pickMediaFiles, pickPicture, revealFile, saveImageNow } from "../lib/engine";
import { keepRecentFolder, recentFolders } from "../lib/storage";
import { FILTER_TABS, LOOKS } from "../project/effects";
import { MAX_IMAGE_SIDE, POSITIONS, type Position } from "../project/model";
import type { ImageContainer, MediaSource } from "../types";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Icon } from "./Icon";
import { Slider } from "./Inspector";
import { PictureAction, PictureCard } from "./PictureCard";
import { Select } from "./Select";
import { Thumb } from "./Thumb";
import "./ImageExportOptions.css";
import "./ManyPictures.css";

/** A picture added to the run, and how its save went. */
interface Picture {
  id: string;
  path: string;
  name: string;
  source: MediaSource;
  /** A small copy for its card (a JPEG data URL): the full picture in every card held ~6 MB a card. */
  thumb?: string;
  width: number;
  height: number;
  status: "waiting" | "working" | "done" | "failed";
  error?: string;
  saved?: string;
}

export interface ManyPicturesProps {
  /** The save folder (Settings > Files): the run's own dated folder is made inside it. */
  saveFolder: string;
  /** The photo open in the Image editor: its edits and adjustment layers, for "Copy the open picture's edits". */
  copied?: CopiedEdits;
  /** Filled with this page's "add these files": App sends pictures dropped on the window here while the page shows. */
  dropTo: MutableRefObject<((paths: string[]) => void) | null>;
  /** What's being saved, for Running now (null when nothing is). */
  onProgress: (progress: { done: number; total: number } | null) => void;
}

const TYPES: { value: BatchType; label: string }[] = [
  { value: "same", label: "Same as each" },
  ...(["png", "jpg", "webp", "bmp", "tiff", "gif"] as const).map((t) => ({ value: t, label: t === "webp" ? "WebP" : t.toUpperCase() })),
];
const LOOK_OPTIONS = FILTER_TABS.flatMap((tab) => tab.looks.map((id) => ({ value: id, label: `${tab.label}: ${LOOKS.find((l) => l.id === id)!.label}` })));
const PLACES: Position[] = ["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];
/**
 * A picture's size and a 320 px copy for its card, from bitmaps closed right after: an <img> decoded for its size kept
 * the whole picture in the browser's image cache and on the graphics card (30 big pictures: +200 MB until it let go).
 */
async function sizeAndThumb(url: string): Promise<{ width: number; height: number; thumb?: string }> {
  const file = await (await fetch(url)).blob();
  const full = await createImageBitmap(file);
  const [width, height] = [full.width, full.height];
  full.close();
  const small = await createImageBitmap(file, { resizeWidth: Math.min(320, width), resizeQuality: "medium" });
  const thumb = smallCopy(small, small.width, small.height, small.width);
  small.close();
  return { width, height, thumb };
}

const mime = (type: ImageContainer) => (type === "jpg" ? "image/jpeg" : type === "webp" ? "image/webp" : "image/png");
/** The run's own folder in the save folder: "Many pictures 2026-12-18". */
const todaysFolder = () => {
  const d = new Date();
  return `Many pictures ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Many pictures (owner 2026-12-16 and 12-18): add pictures, switch on what to do to each (size and type, names,
 * watermark, look and fixes, cut out), see the clicked one as it'll be saved, and save them all into a new folder in
 * the save folder. The originals never change; failed ones can be tried again.
 */
export function ManyPictures({ saveFolder, copied, dropTo, onProgress }: ManyPicturesProps) {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [settings, setSettings] = useState<BatchSettings>(BATCH_DEFAULTS);
  const [picked, setPicked] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  /** A folder picked with Change (absent: the dated folder in the save folder); where the last run saved. */
  const [folder, setFolder] = useState<string | null>(null);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ x: number; y: number } | null>(null);
  const stop = useRef(false);
  // One cut-out a picture (its file), shared by the preview and the save (each takes seconds).
  const cuts = useRef(new Map<string, Promise<string>>());
  const change = (patch: Partial<BatchSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const update = (id: string, patch: Partial<Picture>) => setPictures((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const add = async (paths: string[]) => {
    setProblem(null);
    const skipped: string[] = [];
    for (const path of paths) {
      if (pictures.some((p) => p.path === path)) continue;
      try {
        const source = await openLocal(path);
        if (!source.image) throw new Error("not a picture");
        const { width, height, thumb } = await sizeAndThumb(source.previewUrl);
        const picture: Picture = { id: crypto.randomUUID(), path, name: path.split(/[\\/]/).pop() ?? path, source, thumb, width, height, status: "waiting" };
        setPictures((list) => (list.some((p) => p.path === path) ? list : [...list, picture]));
        setPicked((id) => id ?? picture.id);
      } catch {
        skipped.push(path.split(/[\\/]/).pop() ?? path);
      }
    }
    if (skipped.length) setProblem(`Left out (not a picture Craftora can open): ${skipped.join(", ")}`);
  };
  useEffect(() => {
    dropTo.current = running ? null : (paths) => void add(paths);
    return () => void (dropTo.current = null);
  });

  const cutOut = async (p: Picture, onStatus: (text: string) => void): Promise<MediaSource> => {
    const kept = cuts.current.get(p.path);
    // Made again when its file is gone (unused cut-outs are cleaned up after a day).
    if (kept) return openLocal(await kept).catch(() => (cuts.current.delete(p.path), cutOut(p, onStatus)));
    const cut = removeBackground(p.source.url, onStatus);
    cuts.current.set(p.path, cut);
    cut.catch(() => cuts.current.delete(p.path));
    return openLocal(await cut);
  };

  /** `p` drawn as it'll be saved; `w` × `h` for the preview (the saved size otherwise). */
  const draw = async (p: Picture, onStatus: (text: string) => void, fit?: { w: number; h: number }) => {
    const source = settings.cutOut ? await cutOut(p, onStatus) : p.source;
    const own = batchSize(p.width, p.height, { size: "keep", side: 0, percent: 100 });
    const project = batchProject(source, own.width, own.height, settings, copied);
    const type = batchType(p.path, settings);
    const size = batchSize(p.width, p.height, settings);
    const k = fit ? Math.min(1, fit.w / size.width, fit.h / size.height) : 1;
    const out = { width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)) };
    const blob = await composeImage(project, { ...out, transparent: seeThrough(type), type: mime(type), quality: settings.quality, enhance: settings.look === "auto" });
    return { blob, type, size };
  };

  // The clicked picture as it'll be saved, a moment after the last change.
  const shown = pictures.find((p) => p.id === picked) ?? pictures[0];
  useEffect(() => {
    if (!shown) return setPreview(null);
    let live = true;
    let url = "";
    const timer = window.setTimeout(() => {
      draw(shown, (text) => live && setPreviewNote(text), { w: 560, h: 420 })
        .then(({ blob, size }) => {
          if (!live) return;
          url = URL.createObjectURL(blob);
          setPreview({ url, ...size });
          setPreviewNote(null);
        })
        .catch((err) => live && setPreviewNote(`Couldn't show it: ${errorText(err)}`));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
    // A redraw for each change of the picture or a setting that shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, settings, copied]);

  const run = async (onlyFailed: boolean) => {
    // All saved: everything once more, with what's been changed since.
    const todo = pictures.filter((p) => (onlyFailed ? p.status === "failed" : !left || p.status !== "done"));
    if (!todo.length) return;
    setPictures((list) => list.map((p) => (todo.some((t) => t.id === p.id) ? { ...p, status: "waiting", saved: undefined, error: undefined } : p)));
    stop.current = false;
    setRunning(true);
    setProblem(null);
    let done = 0;
    onProgress({ done, total: todo.length });
    try {
      const dir = folder ?? (await makeSaveSubfolder(todaysFolder()));
      setSavedTo(dir);
      for (const p of todo) {
        if (stop.current) break;
        update(p.id, { status: "working" });
        try {
          const { blob, type } = await draw(p, setStatus);
          const name = batchName(p.path, pictures.indexOf(p), pictures.length, settings);
          update(p.id, { status: "done", saved: await saveImageNow(`${name}.${type}`, blob, dir) });
        } catch (err) {
          update(p.id, { status: "failed", error: errorText(err) });
        }
        setStatus(null);
        onProgress({ done: ++done, total: todo.length });
      }
    } catch (err) {
      setProblem(`Couldn't save them: ${errorText(err)}`);
    } finally {
      setRunning(false);
      setStatus(null);
      onProgress(null);
    }
  };

  const chooseLogo = async () => {
    const path = await pickPicture();
    if (!path) return;
    try {
      change({ logo: await openLocal(path), watermark: "logo" });
    } catch (err) {
      setProblem(`Couldn't open that logo: ${errorText(err)}`);
    }
  };
  const folderItems: MenuItem[] = [
    { label: `New folder in the save folder (${todaysFolder()})`, icon: "folder", current: !folder, onClick: () => setFolder(null) },
    ...recentFolders().map((dir): MenuItem => ({ label: dir, icon: "folder", current: folder === dir, onClick: () => setFolder(dir) })),
    "sep",
    {
      label: "Choose another folder…",
      onClick: () =>
        void pickFolder("Save the pictures in").then((dir) => {
          if (!dir) return;
          keepRecentFolder(dir);
          setFolder(dir);
        }),
    },
  ];

  const left = pictures.filter((p) => p.status !== "done").length;
  const saved = pictures.filter((p) => p.status === "done").length;
  const failed = pictures.filter((p) => p.status === "failed").length;
  const working = pictures.filter((p) => p.status === "working" || p.status === "done").length;
  const moving = pictures.some((p) => p.source.animated);
  const type = shown ? batchType(shown.path, settings) : settings.type === "same" ? "png" : settings.type;
  const squeezed = type === "jpg" || type === "webp";
  const s = settings;

  return (
    <section className="pc-page many" aria-labelledby="many-title">
      <header className="pc-head">
        <div>
          <h1 id="many-title">Many pictures</h1>
          <p>Size, type, names, a watermark, a look and the background, done to every picture at once. Your pictures stay as they are: the new ones go in a folder of their own.</p>
        </div>
        <div className="pc-head__actions">
          {pictures.length > 0 && !running && (
            <button type="button" className="btn btn--ghost" onClick={() => (setPictures([]), setPicked(null), setSavedTo(null))}>
              Clear
            </button>
          )}
          <button type="button" className="btn btn--secondary" disabled={running || !inDesktopApp} onClick={() => void pickMediaFiles(true).then((paths) => add(paths))}>
            <Icon name="plus" size={14} />
            Add pictures
          </button>
        </div>
      </header>

      <div className="many__body">
        <section className="many__list" aria-labelledby="many-list">
          <div className="pc-bar">
            <div className="pc-bar__start">
              <h2 id="many-list">Pictures{pictures.length ? ` · ${pictures.length}` : ""}</h2>
            </div>
            {saved > 0 && (
              <div className="pc-bar__end">
                <span className="truncate">
                  {saved} saved{failed ? `, ${failed} couldn't be` : ""}
                </span>
              </div>
            )}
          </div>
          {problem && (
            <p className="pc-muted" role="alert">
              {problem}
            </p>
          )}
          {pictures.length === 0 ? (
            <button type="button" className="many__empty" disabled={!inDesktopApp} onClick={() => void pickMediaFiles(true).then((paths) => add(paths))}>
              <Icon name="image" size={20} />
              <strong>Add pictures</strong>
              <span>or drop them here: JPG, PNG, WebP, GIF and more</span>
            </button>
          ) : (
            <ul className="pc-grid">
              {pictures.map((p) => (
                <PictureCard
                    key={p.id}
                    selected={p.id === shown?.id}
                    thumb={<Thumb src={p.thumb ?? p.source.previewUrl} icon="image" />}
                    name={p.name}
                    tag={batchType(p.path, s).toUpperCase()}
                    badge={p.status === "done" ? "Saved" : p.status === "working" ? "Saving…" : p.status === "failed" ? "Failed" : `${p.width} × ${p.height}`}
                    meta={p.error ?? (p.saved ? p.saved.split(/[\\/]/).pop() : undefined)}
                    onOpen={() => setPicked(p.id)}
                    actions={
                      !running && (
                        <PictureAction
                          icon="x"
                          label={`Leave out ${p.name}`}
                          onClick={() => {
                            setPictures((list) => list.filter((x) => x.id !== p.id));
                            if (picked === p.id) setPicked(null);
                          }}
                        />
                      )
                    }
                  />
              ))}
            </ul>
          )}
        </section>

        <aside className="many__side image-export" aria-label="What to do to each picture">
          <div className="many__preview">
            {preview && shown ? <img src={preview.url} alt={`${shown.name} as it'll be saved`} /> : <span className="pc-muted">{shown ? (previewNote ? "" : "Making the preview…") : "The picture you click shows here, as it'll be saved."}</span>}
          </div>
          <p className="image-export__hint many__preview-note">
            {previewNote ?? (preview && shown ? <span className="mono">{`${preview.width} × ${preview.height} px · ${type === "webp" ? "WebP" : type.toUpperCase()} · ${batchName(shown.path, pictures.indexOf(shown), pictures.length, s)}.${type}`}</span> : " ")}
          </p>

          <fieldset disabled={running}>
            <legend className="section-label">Size</legend>
            <div className="segmented" role="group" aria-label="Size">
              {(
                [
                  ["keep", "As it is"],
                  ["side", "Longest side"],
                  ["percent", "Percent"],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={s.size === v} onClick={() => change({ size: v })}>
                  {label}
                </button>
              ))}
            </div>
            {s.size === "side" && (
              <label className="many__row">
                <input className="field mono" type="number" min={16} max={MAX_IMAGE_SIDE} value={s.side} onChange={(e) => change({ side: Number(e.target.value) || 0 })} />
                <span>px, never bigger than the picture</span>
              </label>
            )}
            {s.size === "percent" && <Slider id="many-percent" label="Percent" min={5} max={200} step={5} value={s.percent} format={(v) => `${v}%`} onCheckpoint={() => {}} onChange={(percent) => change({ percent })} />}
          </fieldset>

          <fieldset disabled={running}>
            <legend className="section-label">Type</legend>
            <Select id="many-type" value={s.type} options={TYPES} onChange={(t) => change({ type: t })} />
            {squeezed ? (
              <Slider id="many-quality" label="Quality" min={1} max={100} step={1} value={s.quality} format={(v) => `${v}%`} onCheckpoint={() => {}} onChange={(quality) => change({ quality })} />
            ) : (
              <p className="image-export__hint">Lower the quality for smaller files: JPG and WebP.</p>
            )}
            {moving && <p className="image-export__hint">Moving GIFs are saved as a still picture.</p>}
          </fieldset>

          <fieldset disabled={running}>
            <legend className="section-label">Names</legend>
            <label className="option">
              <input type="checkbox" checked={s.rename} onChange={(e) => change({ rename: e.target.checked })} />
              <span>New names, numbered</span>
            </label>
            {s.rename ? (
              <div className="many__row">
                <input className="field" value={s.base} maxLength={60} aria-label="Name" onChange={(e) => change({ base: e.target.value })} />
                <input className="field mono many__start" type="number" min={0} value={s.start} aria-label="First number" onChange={(e) => change({ start: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              </div>
            ) : (
              <p className="image-export__hint">Each keeps its own name; a name already in the folder gets (2).</p>
            )}
          </fieldset>

          <fieldset disabled={running}>
            <legend className="section-label">Watermark</legend>
            <div className="segmented" role="group" aria-label="Watermark">
              {(
                [
                  ["off", "None"],
                  ["text", "Text"],
                  ["logo", "Logo"],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={s.watermark === v} onClick={() => (v === "logo" && !s.logo ? void chooseLogo() : change({ watermark: v }))}>
                  {label}
                </button>
              ))}
            </div>
            {s.watermark === "text" && <input className="field many__mark" value={s.markText} maxLength={80} aria-label="Watermark text" onChange={(e) => change({ markText: e.target.value })} />}
            {s.watermark === "logo" && (
              <div className="many__row">
                <span className="truncate many__logo">{s.logo?.title ?? "No logo yet"}</span>
                <button type="button" className="btn btn--ghost" onClick={() => void chooseLogo()}>
                  Change
                </button>
              </div>
            )}
            {s.watermark !== "off" && (
              <>
                <div className="many__places" role="group" aria-label="Where">
                  {PLACES.map((place) => (
                    <button key={place} type="button" aria-label={POSITIONS[place].label} title={POSITIONS[place].label} aria-pressed={s.markPlace === place} onClick={() => change({ markPlace: place })} />
                  ))}
                </div>
                <Slider
                  id="many-mark-size"
                  label="Size"
                  min={s.watermark === "text" ? 0.02 : 0.05}
                  max={s.watermark === "text" ? 0.2 : 0.6}
                  step={0.01}
                  value={s.watermark === "text" ? Math.min(0.2, s.markSize) : Math.max(0.05, s.markSize)}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onCheckpoint={() => {}}
                  onChange={(markSize) => change({ markSize })}
                />
                <Slider id="many-mark-opacity" label="Opacity" min={0.1} max={1} step={0.05} value={s.markOpacity} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={() => {}} onChange={(markOpacity) => change({ markOpacity })} />
              </>
            )}
          </fieldset>

          <fieldset disabled={running}>
            <legend className="section-label">Look and fixes</legend>
            <Select
              id="many-look"
              value={s.look}
              options={[
                { value: "none", label: "None" },
                { value: "look", label: "A look" },
                { value: "auto", label: "Auto fix colours" },
                { value: "copy", label: "The open picture's edits", disabled: !copied },
              ]}
              onChange={(look) => change({ look })}
            />
            {s.look === "look" && <Select id="many-look-id" value={s.lookId} options={LOOK_OPTIONS} onChange={(lookId) => change({ lookId })} />}
            <p className="image-export__hint">
              {s.look === "auto"
                ? "Brighter shadows, softer brights, a little more contrast, colour and sharpness."
                : s.look === "copy"
                  ? "The Image editor's photo: its filters, Adjust, effects and layer style, and its adjustment layers."
                  : copied
                    ? "A look from Filters, an automatic fix, or what you did to the photo open in the Image editor."
                    : "A look from Filters or an automatic fix. Open a photo in the Image editor to copy its edits."}
            </p>
          </fieldset>

          <fieldset disabled={running}>
            <legend className="section-label">Background</legend>
            <label className="option">
              <input type="checkbox" checked={s.cutOut} disabled={!inDesktopApp} onChange={(e) => change({ cutOut: e.target.checked })} />
              <span>Cut out the background</span>
            </label>
            <p className="image-export__hint">
              {s.cutOut && !seeThrough(type) ? "JPG and BMP can't be see-through: the cut-out goes on white." : "Finds the subject and hides the rest, on this PC. Slower: up to 20 seconds a picture."}
            </p>
          </fieldset>

          <div className="many__save">
            <div className="many__row">
              <span className="truncate">
                Save to <span className="mono">{folder ?? `${saveFolder}\\${todaysFolder()}`}</span>
              </span>
              <button type="button" className="btn btn--ghost" disabled={running} onClick={(e) => setFolderMenu({ x: e.clientX, y: e.clientY })}>
                Change
              </button>
            </div>
            {running ? (
              <>
                <div className="insp__bar" role="progressbar" aria-valuenow={working} aria-valuemin={0} aria-valuemax={pictures.length}>
                  <i style={{ width: `${(100 * working) / Math.max(1, pictures.length)}%` }} />
                </div>
                <p className="image-export__hint">{status ?? `Saving ${Math.min(working, pictures.length)} of ${pictures.length}…`}</p>
                <button type="button" className="btn btn--secondary" onClick={() => (stop.current = true)}>
                  Stop after this one
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn--primary" disabled={!pictures.length || !inDesktopApp} onClick={() => void run(false)}>
                  {left ? `Save ${left} picture${left === 1 ? "" : "s"}` : pictures.length ? "Save again" : "Save"}
                </button>
                {failed > 0 && (
                  <button type="button" className="btn btn--secondary" onClick={() => void run(true)}>
                    Try the {failed} again
                  </button>
                )}
                {savedTo && (
                  <button type="button" className="btn btn--ghost" onClick={() => void revealFile(savedTo)}>
                    <Icon name="folder" size={14} />
                    Open the folder
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
      {folderMenu && <ContextMenu x={folderMenu.x} y={folderMenu.y} label="Save to" items={folderItems} onClose={() => setFolderMenu(null)} />}
    </section>
  );
}
