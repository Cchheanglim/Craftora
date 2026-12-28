import { invoke } from "@tauri-apps/api/core";
import { libraryFont, pcFont, pcFontId, type PcFont, type PcFontId } from "../project/model";

const loading = new Map<string, Promise<void>>();
/** Library fonts and the user's own on the page (document.fonts.check says yes for a family it has never seen, so it can't tell). */
const ready = new Set<string>();
/** The user's own fonts, by their id. */
let own = new Set<string>();

/**
 * Makes a library font or one of the user's own usable on the page (and its file ready for the export: fonts.rs),
 * downloading a library one the first time; nothing to do for the fonts Windows has. Fails (and is tried again next time) when it can't be downloaded.
 */
export function loadFont(id?: string): Promise<void> {
  const font = libraryFont(id);
  const pc = "__TAURI_INTERNALS__" in window ? pcFont(id) : undefined;
  if (!id || !(font ?? pc)) return Promise.resolve();
  let done = loading.get(id);
  if (!done) {
    done = (font ? invoke<ArrayBuffer>("font_file", { id, path: font.file }) : invoke<ArrayBuffer>("own_font", { family: pc!.family })).then(async (bytes) => {
      // Not the user's own: Windows has it, and the page draws it by name.
      if (!bytes.byteLength) return;
      // Every weight draws this one file, so bold text isn't thickened by the browser (the export can't do that); a
      // variable font stays at its own default at every size and weight, as FFmpeg draws it in the export.
      const face = new FontFace(font ? `Craftora ${font.label}` : pc!.family, bytes, { weight: "100 900", variationSettings: defaultAxes(bytes) });
      document.fonts.add(await face.load());
      ready.add(id);
    });
    done.catch(() => loading.delete(id));
    loading.set(id, done);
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

/** Whether a font is ready on the page now. */
export const fontLoaded = (id?: string) => !(libraryFont(id) || own.has(id!)) || ready.has(id!);

let pcFonts: Promise<PcFont[]> | undefined;
/**
 * The user's own fonts, and those installed on this PC (fonts.rs `pc_fonts`) that the page can draw by name
 * (pcFontCheck.worker.ts), asked once; none outside the desktop app.
 */
export function loadPcFonts(): Promise<PcFont[]> {
  pcFonts ??= !("__TAURI_INTERNALS__" in window)
    ? Promise.resolve([])
    : invoke<PcFont[]>("pc_fonts")
        .then(async (all) => {
          const list = all.filter((f) => !f.own);
          own = new Set(all.filter((f) => f.own).map(pcFontId));
          await Promise.allSettled([...own].map(loadFont));
          const drawn = await new Promise<PcFont[]>((resolve) => {
            const check = new Worker(new URL("./pcFontCheck.worker.ts", import.meta.url), { type: "module" });
            check.onmessage = (e: MessageEvent<boolean[]>) => (check.terminate(), resolve(list.filter((_, i) => e.data[i])));
            // Unchecked rather than none (the check itself failed to start).
            check.onerror = () => (check.terminate(), resolve(list));
            check.postMessage(list);
          });
          return [...all.filter((f) => f.own), ...drawn];
        })
        .catch(() => ((pcFonts = undefined), []));
  return pcFonts;
}

/** Adds font files the user picked or dropped; the last one's id. One the page can't draw isn't kept. */
export async function addFonts(paths: string[]): Promise<PcFontId | undefined> {
  let last: PcFontId | undefined;
  const failed: string[] = [];
  try {
    for (const path of paths) {
      // A bad one is named at the end; the others are still added.
      try {
        const font = await invoke<PcFont>("add_font", { path });
        const id = pcFontId(font);
        // A font of that name taken away before is still on the page.
        loading.delete(id);
        await loadFont(id).catch(async () => {
          await invoke("remove_font", { family: font.family });
          throw new Error(`Craftora can't read “${font.family}”. The file may be damaged.`);
        });
        last = id;
      } catch (err) {
        failed.push(`${path.split(/[\\/]/).pop()}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    pcFonts = undefined;
  }
  if (failed.length) throw new Error(failed.join("  "));
  return last;
}

export async function removeFont(family: string): Promise<void> {
  await invoke("remove_font", { family });
  pcFonts = undefined;
}
