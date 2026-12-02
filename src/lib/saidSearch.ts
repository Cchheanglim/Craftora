import type { Project } from "../project/model";

/** A file and what's said in it (its captions), from whichever project has the most of them. */
export interface SaidSource {
  /** The path for a file on this PC, else the link. */
  url: string;
  name: string;
  local: boolean;
  lines: { start: number; end: number; text: string }[];
}

/** One line where the words are said, in its file's own seconds. */
export interface SaidHit {
  source: SaidSource;
  start: number;
  end: number;
  text: string;
}

/** Every file with captions in these projects, once each. */
export function saidSources(projects: Project[]): SaidSource[] {
  const byUrl = new Map<string, SaidSource>();
  for (const project of projects) {
    for (const media of project.media) {
      const lines = media.captions?.lines;
      if (!lines?.length || (byUrl.get(media.source.url)?.lines.length ?? 0) >= lines.length) continue;
      byUrl.set(media.source.url, { url: media.source.url, name: media.name, local: Boolean(media.source.local), lines: lines.map(({ start, end, text }) => ({ start, end, text })) });
    }
  }
  return [...byUrl.values()];
}

/** Lower case without accents, so "cafe" finds "Café". */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The lines that say `query` (two letters or more), in file order, at most `max`. */
export function searchSaid(sources: SaidSource[], query: string, max = 100): SaidHit[] {
  const needle = plain(query.trim().replace(/\s+/g, " "));
  if (needle.length < 2) return [];
  const hits: SaidHit[] = [];
  for (const source of sources) {
    for (const line of source.lines) {
      if (!plain(line.text.replace(/\s+/g, " ")).includes(needle)) continue;
      hits.push({ source, ...line });
      if (hits.length >= max) return hits;
    }
  }
  return hits;
}
