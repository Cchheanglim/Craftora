import { useEffect, useState } from "react";
import { loadFont } from "../lib/fonts";
import { loadSamplePhotos } from "../lib/samples";
import type { MyTemplate } from "../lib/storage";
import { TEMPLATES, TEMPLATE_KINDS, templateCanvas, templateFonts, type Palette, type Template, type TemplateKind } from "../lib/templates";
import { Icon } from "./Icon";
import "./StickersPanel.css";

type Kind = TemplateKind | "Mine";
const KINDS: readonly Kind[] = [...TEMPLATE_KINDS, "Mine"];

const tiles = new Map<string, string>();
/** Template `t`'s small picture (240 px on its long side) in its first colour set, drawn once (again once fonts load). */
export function templateTile(t: Template, fonts: boolean) {
  const key = `${t.id} ${fonts}`;
  let url = tiles.get(key);
  if (!url) {
    url = templateCanvas(t, 0, t.width >= t.height ? 240 : (240 * t.width) / t.height).toDataURL("image/jpeg", 0.85);
    tiles.set(key, url);
  }
  return url;
}

let fontsLoaded = false;
/** Whether the templates' fonts and studio photos are in (fetched the first time a template list shows). */
export function useTemplateFonts() {
  const [ready, setReady] = useState(fontsLoaded);
  useEffect(() => {
    if (ready) return;
    let stop = false;
    const fonts = [...new Set(TEMPLATES.flatMap(templateFonts))];
    void Promise.all([...fonts.map((f) => loadFont(f).catch(() => {})), loadSamplePhotos()]).then(() => {
      fontsLoaded = true;
      if (!stop) setReady(true);
    });
    return () => void (stop = true);
  }, [ready]);
  return ready;
}

/**
 * The Image editor's Templates tool: ready-made designs in Social / Print / Shop / Wallpapers, and the user's own under
 * Mine. A click opens one as a new picture. A picture made from a template shows its colour sets (one click recolours
 * the design); Replace puts a photo from this PC in the picked photo's place.
 */
export function TemplatesPanel({
  palettes,
  palette,
  mine,
  opening,
  onOpen,
  onOpenMine,
  onForget,
  onSave,
  onColours,
  onReplace,
}: {
  /** The open picture's template's colour sets, if it came from one. */
  palettes: readonly Palette[] | null;
  palette: number;
  mine: MyTemplate[];
  /** A template being opened (its sample photos are being made). */
  opening: boolean;
  onOpen: (t: Template) => void;
  onOpenMine: (t: MyTemplate) => void;
  onForget: (id: string) => void;
  onSave: () => void;
  onColours: (palette: number) => void;
  /** Puts a photo from this PC in the picked photo's place; absent when no photo layer is picked. */
  onReplace?: () => void;
}) {
  const [kind, setKind] = useState<Kind>("Social");
  const fonts = useTemplateFonts();
  return (
    <section className="fx-panel stickers" aria-label="Templates">
      {palettes && (
        <div className="templates__now">
          <span className="paint-opts__label">Colours</span>
          <div className="templates__palettes" role="radiogroup" aria-label="Colours">
            {palettes.map((p, i) => (
              <button key={p.name} type="button" role="radio" aria-checked={i === palette} aria-label={p.name} className="templates__palette" onClick={() => onColours(i)}>
                {[p.bg, p.accent, p.ink, p.soft].map((c, k) => (
                  <span key={k} style={{ background: c }} />
                ))}
              </button>
            ))}
          </div>
        </div>
      )}
      {(palettes || kind === "Mine") && (
        <button type="button" className="btn btn--secondary stickers__make" disabled={!onReplace} onClick={onReplace}>
          <Icon name="image" size={14} />
          Replace the picked photo…
        </button>
      )}
      <div className="segmented fx-panel__presets" role="group" aria-label="Kind of template">
        {KINDS.map((k) => (
          <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKind(k)}>
            {k === "Wallpapers" ? "Walls" : k}
          </button>
        ))}
      </div>
      <p className="stickers__hint" role={opening ? "status" : undefined}>
        {opening ? "Opening the template…" : kind === "Mine" ? "Your own pictures kept as templates." : "Opens as a new picture; the one you have now stays in Recent."}
      </p>
      {kind === "Mine" && (
        <button type="button" className="btn btn--secondary stickers__make" onClick={onSave}>
          <Icon name="plus" size={14} />
          Save this picture as a template
        </button>
      )}
      <div className="fx__grid">
        {kind === "Mine"
          ? mine.map((t) => (
              <div key={t.id} className="stickers__mine">
                <button type="button" className="fx-tile is-filter" disabled={opening} onClick={() => onOpenMine(t)}>
                  <span className="fx-tile__stage stickers__stage">
                    <img src={t.thumb} alt="" draggable={false} />
                  </span>
                  <span className="fx-tile__name">{t.name}</span>
                </button>
                <button type="button" className="btn btn--ghost stickers__forget" aria-label={`Delete the template ${t.name}`} onClick={() => onForget(t.id)}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))
          : TEMPLATES.filter((t) => t.kind === kind).map((t) => (
              <button key={t.id} type="button" className="fx-tile is-filter" disabled={opening} onClick={() => onOpen(t)}>
                <span className="fx-tile__stage stickers__stage">
                  <img src={templateTile(t, fonts)} alt="" draggable={false} />
                </span>
                <span className="fx-tile__name">{t.label}</span>
              </button>
            ))}
      </div>
    </section>
  );
}
