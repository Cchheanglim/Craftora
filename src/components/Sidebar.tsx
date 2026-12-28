import { useState } from "react";
import type { EngineStatus } from "../lib/engine";
import { backFromName } from "../lib/nameBox";
import { ContextMenu } from "./ContextMenu";
import { useConfirm } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Thumb } from "./Thumb";
import "./Sidebar.css";

export type View = "home" | "editor" | "image" | "projects" | "media" | "downloads" | "history" | "library" | "batch" | "settings";

/** Something running now, for the "Running now" box: a download, export, recording or captions. */
export interface Activity {
  id: string;
  /** "Downloading", "Exporting", "Making captions"… */
  label: string;
  /** Which video. */
  detail: string;
  /** 0–100, or null while it can't tell. */
  percent: number | null;
  /** Stops it (captions only: downloads and exports are cancelled in the Queue). */
  onCancel?: () => void;
}

export interface SidebarProps {
  view: View;
  onViewChange: (view: View) => void;
  libraryCount: number;
  /** Downloads running, waiting or paused. */
  downloadsCount: number;
  /** "browser" in a plain browser tab, where downloads are simulated. */
  engines: EngineStatus | "checking" | "browser";
  /** What's running now (shown only while something is). */
  activity: Activity[];
  /** A column at the left of the pages (Home, Projects…) instead of the editor's pop-up menu. */
  rail?: boolean;
  /** The project open in the editor (rail only): a card under "Working on" that goes back to it. */
  current?: {
    name: string;
    image: boolean;
    thumbnail?: string;
    when: string;
    onOpen: () => void;
    /** Its right-click menu. An empty name goes back to the first file's name. */
    onRename: (name: string) => void;
    onDuplicate: () => void;
    onExport: () => void;
    /** Leaves it (saved as it is) for an empty editor. */
    onClose: () => void;
    onDelete: () => void;
  };
  /** The editor's pop-up menu: pack the open project with its files (absent while it's empty), and open a pack. */
  onPack?: () => void;
  onOpenPack?: () => void;
}

export function Sidebar({
  view,
  onViewChange,
  libraryCount,
  downloadsCount,
  engines,
  activity,
  rail,
  current,
  onPack,
  onOpenPack,
}: SidebarProps) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const { ask, dialog } = useConfirm();
  const remove = async () => {
    if (!current) return;
    const ok = await ask({
      title: `Delete “${current.name}”?`,
      message: "The project and its edits are deleted for good. Your video files and finished exports aren't touched.",
      confirmLabel: "Delete project",
      danger: true,
    });
    if (ok) current.onDelete();
  };
  const groups = [
    {
      label: "Make",
      items: [
        { id: "home" as const, label: "Home", icon: "logo" as const },
        { id: "editor" as const, label: "Editor", icon: "scissors" as const },
        { id: "image" as const, label: "Image editor", icon: "image" as const },
        { id: "projects" as const, label: "Projects", icon: "grid" as const },
      ],
    },
    {
      label: "Library",
      items: [
        { id: "media" as const, label: "Media library", icon: "image" as const },
        { id: "downloads" as const, label: "Downloads", icon: "download" as const, count: downloadsCount },
        { id: "history" as const, label: "History", icon: "clock" as const },
        { id: "library" as const, label: "Exports", icon: "folder" as const, count: libraryCount },
        { id: "batch" as const, label: "Many pictures", icon: "copy" as const },
      ],
    },
  ];
  const item = (entry: { id: View; label: string; icon: "logo" | "scissors" | "grid" | "image" | "download" | "clock" | "folder" | "sliders" | "copy"; count?: number }) => (
    <li key={entry.id}>
      <button
        type="button"
        role={rail ? undefined : "menuitem"}
        className="side__item"
        aria-current={view === entry.id ? "page" : undefined}
        onClick={() => onViewChange(entry.id)}
      >
        <Icon name={entry.icon} size={15} />
        <span className="side__text">{entry.label}</span>
        {entry.count ? <span className="side__count mono">{entry.count}</span> : null}
      </button>
    </li>
  );
  // yt-dlp and FFmpeg only take room when one is missing (or in the browser preview).
  const engineTrouble = engines === "browser" || (typeof engines === "object" && (!engines.ytDlp || !engines.ffmpeg));

  return (
    <nav className={rail ? "side is-rail" : "side"} aria-label="Main">
      {rail && current && (
        <div className="side__group">
          <h2 className="section-label side__group-label">Working on</h2>
          {renaming ? (
            // Not a button while its name is typed (a box inside a button can't be typed in properly).
            <div className="side__current">
              <Thumb src={current.thumbnail} icon={current.image ? "image" : "scissors"} />
              <input
                className="side__rename"
                defaultValue={current.name}
                aria-label="Name"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  const group = e.currentTarget.closest(".side__group");
                  if (e.key === "Enter" || e.key === "Escape") backFromName(() => group?.querySelector<HTMLElement>("button.side__current"));
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.currentTarget.dataset.cancel = "1";
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  setRenaming(false);
                  const name = e.currentTarget.value;
                  if (!e.currentTarget.dataset.cancel && name.trim() !== current.name) current.onRename(name);
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="side__current"
              aria-label={`Open ${current.name}`}
              onClick={current.onOpen}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenuAt({ x: e.clientX, y: e.clientY });
              }}
            >
              <Thumb src={current.thumbnail} icon={current.image ? "image" : "scissors"} />
              <span className="side__current-text">
                <span className="truncate">{current.name}</span>
                <span className="side__current-meta">
                  <span className={current.image ? "is-picture" : "is-video"}>{current.image ? "Picture" : "Video"}</span> · {current.when}
                </span>
              </span>
            </button>
          )}
          {menuAt && (
            <ContextMenu
              x={menuAt.x}
              y={menuAt.y}
              label={current.name}
              onClose={() => setMenuAt(null)}
              items={[
                { label: "Open", icon: current.image ? "image" : "scissors", onClick: current.onOpen },
                { label: "Rename", icon: "pencil", onClick: () => setRenaming(true) },
                { label: "Duplicate", icon: "copy", onClick: current.onDuplicate },
                { label: current.image ? "Export picture…" : "Export…", icon: "upload", onClick: current.onExport },
                "sep",
                { label: "Close project", icon: "x", onClick: current.onClose },
                { label: "Delete…", icon: "trash", danger: true, onClick: () => void remove() },
              ]}
            />
          )}
          {dialog}
        </div>
      )}
      {groups.map((group) => (
        <div key={group.label} className="side__group">
          <h2 className="section-label side__group-label">{group.label}</h2>
          <ul className="side__nav">{group.items.map(item)}</ul>
        </div>
      ))}
      {!rail && (onPack || onOpenPack) && (
        <div className="side__group">
          <h2 className="section-label side__group-label">Project</h2>
          <ul className="side__nav">
            {[
              onOpenPack && { label: "Open a packed project…", icon: "folder" as const, run: onOpenPack },
              onPack && { label: "Pack this project…", icon: "copy" as const, run: onPack },
            ]
              .filter((a) => a !== undefined)
              .map((a) => (
                <li key={a.label}>
                  <button type="button" role="menuitem" className="side__item" onClick={a.run}>
                    <Icon name={a.icon} size={15} />
                    <span className="side__text">{a.label}</span>
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}

      {activity.length > 0 && (
        <section className="side__activity" aria-labelledby="activity-title">
          <h2 id="activity-title" className="section-label">
            Running now
          </h2>
          {activity.map((a) => (
            <div key={a.id} className="side__task">
              <span className="side__task-head">
                <span className="truncate">{a.label}</span>
                {a.percent !== null && <span className="mono">{Math.floor(a.percent)}%</span>}
                {a.onCancel && (
                  <button type="button" className="side__task-cancel" aria-label={`Cancel: ${a.label}`} title="Cancel" onClick={a.onCancel}>
                    <Icon name="x" size={12} />
                  </button>
                )}
              </span>
              <span className={a.percent === null ? "side__task-bar is-indeterminate" : "side__task-bar"}>
                <span style={{ width: a.percent === null ? undefined : `${a.percent}%` }} />
              </span>
              <span className="side__task-detail truncate" title={a.detail}>
                {a.detail}
              </span>
            </div>
          ))}
        </section>
      )}

      <ul className="side__nav side__bottom">{item({ id: "settings", label: "Settings", icon: "sliders" })}</ul>

      {engineTrouble && (
        <section className="side__engines" aria-label="Engines">
          <h2 className="section-label">Engines</h2>
          <EngineRow name="yt-dlp" engines={engines} pick={(e) => e.ytDlp} />
          <EngineRow name="FFmpeg" engines={engines} pick={(e) => e.ffmpeg} />
          {engines === "browser" && (
            <p className="side__hint">Browser preview. Downloads are simulated; open the desktop app to export for real.</p>
          )}
          {typeof engines === "object" && (!engines.ytDlp || !engines.ffmpeg) && (
            <p className="side__hint">A part of Craftora is missing: an antivirus may have removed it. Install Craftora again; your projects stay.</p>
          )}
        </section>
      )}
    </nav>
  );
}

function EngineRow({
  name,
  engines,
  pick,
}: {
  name: string;
  engines: SidebarProps["engines"];
  pick: (e: EngineStatus) => string | null;
}) {
  const version = typeof engines === "object" ? pick(engines) : null;
  const state = version ?? (engines === "checking" ? "Checking…" : engines === "browser" ? "Not connected" : "Missing");
  return (
    <div className="side__engine">
      <span className={version ? "side__dot is-ok" : engines === "checking" ? "side__dot is-checking" : "side__dot"} aria-hidden="true" />
      <span className="side__engine-name">{name}</span>
      <span className={version ? "side__engine-state mono" : "side__engine-state"}>{state}</span>
    </div>
  );
}
