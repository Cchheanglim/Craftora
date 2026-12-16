import { invoke } from "@tauri-apps/api/core";
import { libraryFont, type PcFont } from "../project/model";

const loading = new Map<string, Promise<void>>();
/** Library fonts on the page (document.fonts.check says yes for a family it has never seen, so it can't tell). */
const ready = new Set<string>();

/**
 * Makes a library font usable on the page (and its file ready for the export: fonts.rs), downloading it the first time;
 * nothing to do for the fonts Windows has. Fails (and is tried again next time) when it can't be downloaded.
 */
export function loadFont(id?: string): Promise<void> {
  const font = libraryFont(id);
  if (!font) return Promise.resolve();
  let done = loading.get(font.id);
  if (!done) {
    done = invoke<ArrayBuffer>("font_file", { id: font.id, path: font.file }).then(async (bytes) => {
      // Every weight draws this one file, so bold text isn't thickened by the browser (the export can't do that); a
      // variable font stays at its own default at every size and weight, as FFmpeg draws it in the export.
      const face = new FontFace(`Craftora ${font.label}`, bytes, { weight: "100 900", variationSettings: defaultAxes(bytes) });
      document.fonts.add(await face.load());
      ready.add(font.id);
    });
    done.catch(() => loading.delete(font.id));
    loading.set(font.id, done);
  }
  return done;
}

/**
 * A variable font's axes at their defaults (its `fvar` table), e.g. `"opsz" 14, "wght" 400`; "normal" for a font with
 * none. Without them the browser moves the weight to the one asked for and the optical size to the letter size.
 */
export function defaultAxes(bytes: ArrayBuffer): string {
  const v = new DataView(bytes);
  try {
    for (let i = 0; i < v.getUint16(4); i++) {
      const entry = 12 + i * 16;
      if (String.fromCharCode(...new Uint8Array(bytes, entry, 4)) !== "fvar") continue;
      const fvar = v.getUint32(entry + 8);
      const first = fvar + v.getUint16(fvar + 4);
      return Array.from({ length: v.getUint16(fvar + 8) }, (_, k) => {
        const axis = first + k * v.getUint16(fvar + 10);
        return `"${String.fromCharCode(...new Uint8Array(bytes, axis, 4))}" ${v.getInt32(axis + 8) / 65536}`;
      }).join(", ") || "normal";
    }
  } catch {
    // A table past the end: the browser judges the font itself.
  }
  return "normal";
}

/** Whether a library font is ready on the page now. */
export const fontLoaded = (id?: string) => !libraryFont(id) || ready.has(id!);

let pcFonts: Promise<PcFont[]> | undefined;
/**
 * The fonts installed on this PC (fonts.rs `pc_fonts`) that the page can draw by name (pcFontCheck.worker.ts), asked
 * once; none outside the desktop app.
 */
export function loadPcFonts(): Promise<PcFont[]> {
  pcFonts ??= !("__TAURI_INTERNALS__" in window)
    ? Promise.resolve([])
    : invoke<PcFont[]>("pc_fonts")
        .then(
          (list) =>
            new Promise<PcFont[]>((resolve) => {
              const check = new Worker(new URL("./pcFontCheck.worker.ts", import.meta.url), { type: "module" });
              check.onmessage = (e: MessageEvent<boolean[]>) => (check.terminate(), resolve(list.filter((_, i) => e.data[i])));
              // Unchecked rather than none (the check itself failed to start).
              check.onerror = () => (check.terminate(), resolve(list));
              check.postMessage(list);
            }),
        )
        .catch(() => ((pcFonts = undefined), []));
  return pcFonts;
}
