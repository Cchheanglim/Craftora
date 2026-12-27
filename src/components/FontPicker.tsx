import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { pcFont, pcFontId, textFontFace, TEXT_FONTS, type PcFont, type TextFont } from "../project/model";
import { errorText, inDesktopApp, pickFonts } from "../lib/engine";
import { addFonts, fontLoaded, loadFont, loadPcFonts, removeFont } from "../lib/fonts";
import { Icon } from "./Icon";
import "./Select.css";
import "./FontPicker.css";

/** The PC's own rows for these would list a font twice: the default, and Windows fonts the app always had (TEXT_FONTS). */
const BUILT_IN = new Set(["Segoe UI", "Arial", "Impact", "Georgia", "Comic Sans MS"]);

interface Row {
  id?: TextFont;
  label: string;
  group: string;
  /** A library font: downloaded the first time it's picked. */
  library?: boolean;
  symbol?: boolean;
  /** A font file the user added. */
  own?: boolean;
}

/**
 * The text font picker, as photo editors have it: a search box over every font, each name written in its own font. The
 * user's own font files first (added with the button under the list), the fonts on this PC (fonts.rs `pc_fonts`, with the Windows fonts the app always had), then the free library by kind.
 * `video`: only fonts the video export can draw.
 */
export function FontPicker({ id, value, video, className, onChange }: { id?: string; value?: TextFont; video: boolean; className?: string; onChange: (font: TextFont | undefined) => void }) {
  // useId gives ":r1:"; anchor names and ids want plain letters.
  const key = `font-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pc, setPc] = useState<PcFont[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    void loadPcFonts().then((list) => on && setPc(list));
    return () => {
      on = false;
    };
    // Again when the list opens or the font changes: one may have been added since, in another picker or by a drop.
  }, [open, value]);
  // Before it opens: as tall as the room under its button allows (up to 420px), or over it when there's more room there,
  // so the list never runs past the window's bottom.
  useEffect(() => {
    const el = pop.current;
    const fit = (e: Event) => {
      const button = el?.previousElementSibling;
      if (!el || !button || (e as ToggleEvent).newState !== "open") return;
      const box = button.getBoundingClientRect();
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < 300 && above > below;
      el.toggleAttribute("data-up", up);
      el.style.setProperty("--fit-h", `${Math.max(160, Math.min(420, up ? above : below))}px`);
    };
    el?.addEventListener("beforetoggle", fit);
    return () => el?.removeEventListener("beforetoggle", fit);
  }, []);
  // Opened: the search box takes the keys, and the font in use shows in the list.
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLInputElement>("input")?.focus();
    pop.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
  }, [open]);

  const usable = (pc ?? []).filter((f) => !video || f.video);
  const rows: Row[] = [
    { label: "Segoe UI", group: "" },
    ...usable.filter((f) => f.own).map((f) => ({ id: pcFontId(f), label: f.family, group: "Your fonts", own: true })),
    ...[
      ...TEXT_FONTS.filter((f) => !("file" in f)).map((f) => ({ id: f.id, label: f.label, group: "On this PC" })),
      ...usable.filter((f) => !f.own && !BUILT_IN.has(f.family)).map((f) => ({ id: pcFontId(f), label: f.family, group: "On this PC", symbol: f.symbol })),
    ].sort((a, b) => a.label.localeCompare(b.label)),
    ...TEXT_FONTS.filter((f) => "file" in f).map((f) => ({ id: f.id, label: f.label, group: `Free: ${f.group}`, library: true })),
  ];
  const words = query.trim().toLowerCase();
  const shown = words ? rows.filter((r) => r.label.toLowerCase().includes(words)) : rows;

  const pc0 = pcFont(value);
  const missing = pc0 && pc && !usable.some((f) => pcFontId(f) === value) && (pc.some((f) => pcFontId(f) === value) ? " (not for video)" : " (not on this PC)");
  const current = pc0 ? pc0.family + (missing || "") : (TEXT_FONTS.find((f) => f.id === value)?.label ?? "Segoe UI");

  const add = async () => {
    setFailed(null);
    try {
      const font = await addFonts(await pickFonts());
      if (font) onChange(font);
    } catch (err) {
      setFailed(errorText(err));
    }
    setPc(await loadPcFonts());
  };
  const forget = (family: string) => void removeFont(family).then(loadPcFonts).then(setPc).catch((err) => setFailed(errorText(err)));

  const pick = (font?: TextFont) => {
    setFailed(null);
    const done = () => {
      pop.current?.hidePopover();
      if (font !== value) onChange(font);
    };
    if (fontLoaded(font)) return done();
    setBusy(font ?? null);
    loadFont(font)
      .then(done)
      .catch(() => setFailed("Couldn't download that font. Check the internet connection and try again."))
      .finally(() => setBusy(null));
  };

  // Up and down move between the fonts (from the search box too); Enter there picks the first one found.
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(pop.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) return (e.preventDefault(), items[0]?.click());
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[Math.min(items.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  // Each name in its own font (not pictures-for-letters fonts, nor library fonts before they're downloaded).
  const look = (r: Row): CSSProperties | undefined => {
    const face = !r.symbol && fontLoaded(r.id) ? textFontFace(r.id) : undefined;
    return face && { fontFamily: face.family, fontWeight: face.weight };
  };

  return (
    <>
      <button
        id={id}
        type="button"
        className={`field select${className ? ` ${className}` : ""}`}
        style={{ anchorName: `--${key}` } as CSSProperties}
        popoverTarget={key}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="truncate">{current}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      <div
        ref={pop}
        id={key}
        popover="auto"
        className="font-picker"
        style={{ positionAnchor: `--${key}` } as CSSProperties}
        onKeyDown={move}
        onToggle={(e) => {
          setOpen(e.newState === "open");
          setQuery("");
          setFailed(null);
        }}
      >
        {open && (
          <>
            <input className="field font-picker__search" type="text" placeholder="Search fonts" aria-label="Search fonts" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="font-picker__list" role="listbox" aria-label="Fonts">
              {shown.map((r, i) => (
                <Fragment key={r.id ?? "default"}>
                  {r.group && r.group !== shown[i - 1]?.group && <span className="font-picker__group">{r.group}</span>}
                  <div className="font-picker__row">
                    <button type="button" role="option" aria-selected={r.id === value} onClick={() => pick(r.id)}>
                      <span className="truncate" style={look(r)}>
                        {r.label}
                      </span>
                      {busy !== null && busy === r.id ? (
                        <span className="font-picker__note">Downloading…</span>
                      ) : r.library && !fontLoaded(r.id) ? (
                        <Icon name="download" size={13} aria-label="Downloads the first time you pick it" />
                      ) : (
                        r.id === value && <Icon name="check" size={14} />
                      )}
                    </button>
                    {r.own && (
                      <button type="button" className="font-picker__forget" aria-label={`Remove ${r.label}`} onClick={() => forget(r.label)}>
                        <Icon name="x" size={12} />
                      </button>
                    )}
                  </div>
                </Fragment>
              ))}
              {!shown.length && <p className="font-picker__note">No font called “{query.trim()}”</p>}
            </div>
            {failed && <p className="font-picker__note font-picker__failed" role="alert">{failed}</p>}
            {inDesktopApp && (
              <button type="button" className="btn btn--secondary font-picker__add" onClick={() => void add()}>
                <Icon name="upload" size={14} />
                Add your own fonts
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
