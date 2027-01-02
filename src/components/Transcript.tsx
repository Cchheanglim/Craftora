import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CAPTIONS, cutRanges, findSaid, speakerName, speakerOwnColour, timelineTimeAt, transcript, wordsOf, type Project } from "../project/model";
import { applyEdit } from "../project/actions";
import type { ProjectApi } from "../project/useProject";
import { useTime, type Playback } from "../project/usePlayback";
import type { SiteCaption } from "../types";
import { formatClock } from "../lib/timecode";
import { CAPTION_LANGUAGES, captionsLanguage, setCaptionsLanguage } from "../lib/preferences";
import { Icon } from "./Icon";
import { Select } from "./Select";
import "./Transcript.css";

interface TranscriptProps {
  project: Project;
  api: ProjectApi;
  /** The playhead, timeline seconds. */
  playback: Playback;
  seek: (t: number) => void;
  /** How making captions from the sound is going, while it is. */
  captionStatus?: string;
  /** Makes captions from the sound for the media that has none; absent when there's nothing to do. */
  onMakeCaptions?: (song: boolean) => void;
  /** Stops making captions from the sound; absent when nothing is being made. */
  onCancelCaptions?: () => void;
  /** Saves the captions as an .srt file; absent in the browser preview. */
  onSaveSrt?: () => void;
  /** Opens an .srt, .vtt or .lrc caption file from this PC; absent in the browser preview. */
  onOpenCaptions?: () => void;
  /** The caption tracks the website has for the video captions go to; absent when it has none. */
  siteCaptions?: SiteCaption[];
  /** Loads one of `siteCaptions` as the video's captions. */
  onSiteCaptions?: (track: SiteCaption) => Promise<void>;
  /** The one of `siteCaptions` the video's captions came from (its address), marked in the picker. */
  siteCaption?: string;
}

/** Captions are made only when asked: whisper keeps the processor busy for minutes. */
function MakeCaptions({ onMake }: { onMake: (song: boolean) => void }) {
  const [language, setLanguage] = useState(captionsLanguage);
  return (
    <span className="transcript__make">
      <Select
        value={language}
        options={CAPTION_LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
        onChange={(code) => {
          setCaptionsLanguage(code);
          setLanguage(code);
        }}
        title="Language of the speech"
      />
      <button type="button" className="btn btn--secondary" onClick={() => onMake(false)}>
        <Icon name="captions" size={14} />
        Make captions from the sound
      </button>
      {/* A song: the music is taken out first, so the singing is heard (a little slower). */}
      <button type="button" className="btn btn--secondary" onClick={() => onMake(true)}>
        <Icon name="music" size={14} />
        Make lyrics from the song
      </button>
    </span>
  );
}

function CancelCaptions({ onCancel }: { onCancel: () => void }) {
  return (
    <button type="button" className="btn btn--secondary" onClick={onCancel}>
      <Icon name="x" size={14} />
      Cancel making captions
    </button>
  );
}

function OpenCaptions({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="btn btn--secondary" onClick={onOpen} title="Use an .srt, .vtt or .lrc captions file from this PC">
      <Icon name="upload" size={14} />
      Open captions file
    </button>
  );
}

/** Focus on the track in use, else the first, when the list opens (a ref callback; written in place, it would run on every redraw and take the focus back). */
const startThere = (list: HTMLElement | null) => (list?.querySelector<HTMLButtonElement>("[aria-current] button") ?? list?.querySelector("button"))?.focus();

/**
 * The website's own caption tracks, in a panel under the button: a tab per language, one line per track (a
 * site can list dozens), scrolling past a few. One click loads it; clicking the ticked one takes it off.
 */
function SiteCaptions({ tracks, current, onPick }: { tracks: SiteCaption[]; current?: string; onPick: (track: SiteCaption) => Promise<void> }) {
  const [at, setAt] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const languageOf = (t: SiteCaption) => t.language || "Other";
  const languages = [...new Set(tracks.map(languageOf))];
  const inUse = tracks.find((t) => t.url === current);
  // Opens on the language of the track in use.
  const [picked, setPicked] = useState(inUse ? languageOf(inUse) : languages[0]);
  const language = languages.includes(picked) ? picked : languages[0];
  const pick = (track: SiteCaption) => {
    setAt(null);
    setLoading(true);
    void onPick(track).finally(() => setLoading(false));
  };
  return (
    <>
      <button
        type="button"
        className="btn btn--secondary"
        disabled={loading}
        aria-haspopup="dialog"
        aria-expanded={Boolean(at)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const top = r.bottom + 4;
          // As wide as the button (long track names end in "…" instead of stretching it), kept inside the window.
          const width = Math.min(Math.max(r.width, 280), window.innerWidth - 16);
          setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top, width, maxHeight: Math.max(200, window.innerHeight - top - 12) });
          if (inUse) setPicked(languageOf(inUse));
        }}
      >
        <Icon name="link" size={14} />
        {loading ? "Loading captions…" : "Captions from the website"}
        <Icon name="chevronDown" size={12} />
      </button>
      {at &&
        createPortal(
          <>
            <div className="site-captions__catcher" onPointerDown={() => setAt(null)} />
            <div
              className="site-captions"
              role="dialog"
              aria-label="Captions from the website"
              style={{ left: at.left, top: at.top, width: at.width, maxHeight: Math.min(420, at.maxHeight) }}
              onKeyDown={(e) => e.key === "Escape" && setAt(null)}
            >
              {languages.length > 1 && (
                <div className="segmented" role="group" aria-label="Language">
                  {languages.map((l) => (
                    <button key={l} type="button" aria-pressed={l === language} onClick={() => setPicked(l)}>
                      {l} <span className="site-captions__count">{tracks.filter((t) => languageOf(t) === l).length}</span>
                    </button>
                  ))}
                </div>
              )}
              {/* The track in use, else the first: in view and focused, so arrows and Enter start there. */}
              <ul className="site-captions__list" ref={startThere}>
                {tracks.filter((t) => languageOf(t) === language).map((track) => (
                  <li key={track.url} aria-current={track.url === current || undefined}>
                    <button type="button" onClick={() => pick(track)} title={track.label.length > 34 ? track.label : undefined}>
                      <span>{track.label}</span>
                      {track.url === current && <Icon name="check" size={14} />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}

/** A word's key: line index and word index. */
const keyOf = (line: number, word: number) => `${line}:${word}`;

/**
 * What's said on the timeline, to edit by text: click a sentence or word to jump there, select words
 * and press Delete (or the button) to cut them out of the video.
 */
export function Transcript({ project, api, playback, seek, captionStatus, onMakeCaptions, onCancelCaptions, onSaveSrt, onOpenCaptions, siteCaptions, onSiteCaptions, siteCaption }: TranscriptProps) {
  const time = useTime(playback);
  const lines = useMemo(() => transcript(project), [project]);
  const words = useMemo(() => lines.map(wordsOf), [lines]);
  const clips = useMemo(() => new Map(project.clips.map((c) => [c.id, c])), [project]);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [replacement, setReplacement] = useState("");
  /** The line being retyped (its id), and its text so far. */
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  /** The speaker being renamed (its media and number), and the name so far. */
  const [naming, setNaming] = useState<{ mediaId: string; speaker: number } | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const namesOf = (mediaId?: string) => project.media.find((m) => m.id === mediaId)?.captions?.speakers;
  const rename = () => {
    const media = project.media.find((m) => m.id === naming?.mediaId);
    if (naming && media?.captions) {
      const names = [...(media.captions.speakers ?? [])];
      while (names.length < naming.speaker) names.push("");
      names[naming.speaker - 1] = nameDraft.trim();
      api.refreshMedia(media.id, { captions: { ...media.captions, speakers: names } });
    }
    setNaming(null);
  };
  const cancelled = useRef(false);
  const listRef = useRef<HTMLOListElement>(null);
  const currentRef = useRef<HTMLLIElement>(null);
  // Edits change the lines: earlier picks would point at other words.
  useEffect(() => setPicked(new Set()), [lines]);

  const clipOf = (line: number) => clips.get(lines[line].clipId);
  /** A word's media time on the timeline. */
  const timelineAt = (line: number, mediaT: number) => {
    const clip = clipOf(line);
    return clip ? timelineTimeAt(clip, mediaT) : lines[line].start;
  };
  /** When a word is said on the timeline, from and to: a reversed clip says it end first. */
  const saidAt = (line: number, word: number) => {
    const w = words[line][word];
    return [timelineAt(line, w.start), timelineAt(line, w.end)].sort((a, b) => a - b);
  };
  /** A word still on the timeline: cut ones (outside its clip) are hidden. */
  const kept = (line: number, word: number) => {
    const clip = clipOf(line);
    const w = words[line][word];
    const middle = (w.start + w.end) / 2;
    return !clip || (middle >= clip.in && middle < clip.out);
  };
  const current = lines.findIndex((l) => time >= l.start && time < l.end);
  const needle = query.trim().toLowerCase();
  /** Each place the searched word (or words) is said: cut them all at once, or one line's. */
  const matches = useMemo(() => findSaid(words, needle, kept), [words, clips, needle]);
  const matched = useMemo(() => new Set(matches.flat().map(([l, w]) => keyOf(l, w))), [matches]);
  /** Picked to cut wins, then the search's matches; on the line at the playhead, marks the word at `time` and words still ahead. */
  const wordClass = (line: number, word: number, playing: boolean) => {
    if (picked.has(keyOf(line, word))) return "is-picked";
    if (matched.has(keyOf(line, word))) return "is-match";
    if (!playing) return undefined;
    const [start, end] = saidAt(line, word);
    if (time < start) return "is-unsaid";
    if (words[line][word].word && time < end) return "is-said";
    return undefined;
  };
  // In braces: scrollIntoView returns a promise in WebView2, which React would take for a clean-up.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const shown = useMemo(
    () => lines.map((_, i) => i).filter((i) => words[i].some((w, j) => w.word && kept(i, j)) && (!needle || words[i].map((w, j) => (kept(i, j) ? w.text : "")).join("").toLowerCase().includes(needle))),
    [words, clips, needle],
  );

  const pickedWords = [...picked].map((k) => k.split(":").map(Number) as [number, number]).filter(([l, w]) => words[l]?.[w]);

  const cut = (which: [number, number][]) => {
    const ranges = cutRanges(
      which.map(([l, w]) => {
        const word = words[l][w];
        // A word takes the space after it along, so the cut doesn't leave a double gap.
        const next = words[l][w + 1];
        const end = next && !next.word ? next.end : word.end;
        return { clipId: lines[l].clipId, start: word.start, end };
      }),
    );
    // Words from several clips: still one undo step.
    api.commit([...ranges].reduce((p, [clipId, r]) => applyEdit(p, { type: "cutSilences", clipId, ranges: r, exact: true }), project), false, "Cut words");
    setPicked(new Set());
  };

  // Words picked by dragging across them, like selecting text.
  const pickSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !listRef.current) return false;
    const next = new Set<string>();
    for (const span of listRef.current.querySelectorAll<HTMLElement>("[data-word]")) {
      if (selection.containsNode(span, true) && span.dataset.word) next.add(span.dataset.word);
    }
    selection.removeAllRanges();
    if (next.size === 0) return false;
    setPicked(next);
    return true;
  };
  // A wrong name, fixed in every caption at once; the search then shows the lines it changed.
  const replaceAll = (e: FormEvent) => {
    e.preventDefault();
    if (!replacement.trim()) return;
    api.edit({ type: "editCaptions", find: query.trim(), replace: replacement });
    setQuery(replacement.trim());
    setReplacement("");
  };
  /** Keeps the retyped line (Enter or clicking away); Escape drops it. */
  const finishEditing = (i: number) => {
    const line = lines[i];
    const text = draft.trim();
    const mediaId = clipOf(i)?.mediaId;
    if (!cancelled.current && mediaId && text && text !== line.text) {
      api.edit({ type: "editCaptions", find: line.text, replace: text, line: { mediaId, at: (line.mediaStart + line.mediaEnd) / 2 } });
    }
    cancelled.current = false;
    setEditing(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.key === "Delete" || e.key === "Backspace") && pickedWords.length) {
      e.preventDefault();
      e.stopPropagation(); // not the timeline's Delete (which removes the selected clip)
      cut(pickedWords);
    } else if (e.key === "Escape") setPicked(new Set());
  };

  /** A line's row; `playing`: the one at the playhead. */
  const row = (i: number, playing: boolean) => {
    const line = lines[i];
    return (
      <li key={line.id} ref={playing ? currentRef : undefined} className={playing ? "transcript__line is-current" : "transcript__line"}>
        <button type="button" className="transcript__time mono" onClick={() => seek(line.start)} aria-label={`Jump to ${formatClock(line.start)}`}>
          {formatClock(line.start)}
        </button>
        {editing === line.id ? (
          <input
            className="field transcript__input"
            aria-label="Caption text"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => finishEditing(i)}
            // Not the list's Delete (which cuts picked words) or its word picking.
            onMouseUp={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") cancelled.current = true;
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
          />
        ) : (
          <>
            <span className="transcript__text">
              {/* Who speaks, where the speaker changes: click to name them. */}
              {line.speaker && line.mediaId && line.speaker !== lines[i - 1]?.speaker &&
                (naming?.mediaId === line.mediaId && naming.speaker === line.speaker ? (
                  <input
                    className="field transcript__speaker-input"
                    aria-label={`Name for ${speakerName(namesOf(line.mediaId), line.speaker)}`}
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onBlur={rename}
                    onMouseUp={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") setNaming(null);
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="transcript__speaker"
                    style={{ color: speakerOwnColour(project.captionLayout ?? CAPTIONS, line.speaker!, project.media.find((m) => m.id === line.mediaId)?.captions?.colours) }}
                    onMouseUp={(e) => e.stopPropagation()}
                    onClick={() => {
                      setNameDraft(namesOf(line.mediaId)?.[line.speaker! - 1] ?? "");
                      setNaming({ mediaId: line.mediaId!, speaker: line.speaker! });
                    }}
                  >
                    {speakerName(namesOf(line.mediaId), line.speaker)}
                  </button>
                ))}
              {words[i].map((w, j) => kept(i, j) && (
                <span
                  key={j}
                  data-word={w.word ? keyOf(i, j) : undefined}
                  className={wordClass(i, j, playing)}
                  onClick={() => {
                    if (!window.getSelection()?.isCollapsed) return;
                    seek(saidAt(i, j)[0]);
                  }}
                >
                  {w.text}
                </span>
              ))}
            </span>
            {needle && matches.some((m) => m[0][0] === i) && (
              <button
                type="button"
                className="btn btn--icon transcript__cut"
                aria-label={`Cut “${query.trim()}” at ${formatClock(line.start)}`}
                title={`Cut “${query.trim()}” here`}
                onClick={() => cut(matches.filter((m) => m[0][0] === i).flat())}
              >
                <Icon name="scissors" size={13} />
              </button>
            )}
            <button
              type="button"
              className="btn btn--icon transcript__edit"
              aria-label={`Edit the caption at ${formatClock(line.start)}`}
              title="Edit this caption"
              onClick={() => {
                setDraft(line.text);
                setEditing(line.id);
              }}
            >
              <Icon name="pencil" size={13} />
            </button>
          </>
        )}
      </li>
    );
  };
  // While it plays, only the line at the playhead is drawn again: a long video has thousands.
  const rows = useMemo(() => shown.map((i) => row(i, false)), [shown, matched, picked, query, editing, draft, naming, nameDraft, project, api, seek]);

  if (lines.length === 0) {
    return (
      <div className="transcript transcript--empty">
        <Icon name="captions" size={18} />
        <p>{captionStatus ? `${captionStatus[0].toUpperCase()}${captionStatus.slice(1)}. It fills in every few minutes of the video.` : "Nothing said on the timeline yet."}</p>
        <p className="transcript__muted">Videos that come with captions show what's said here, to edit by text.</p>
        {(onMakeCaptions || onCancelCaptions || onOpenCaptions || siteCaptions) && (
          <div className="transcript__actions">
            {siteCaptions && onSiteCaptions && <SiteCaptions tracks={siteCaptions} current={siteCaption} onPick={onSiteCaptions} />}
            {onMakeCaptions && <MakeCaptions onMake={onMakeCaptions} />}
            {onCancelCaptions && <CancelCaptions onCancel={onCancelCaptions} />}
            {onOpenCaptions && <OpenCaptions onOpen={onOpenCaptions} />}
          </div>
        )}
        {onMakeCaptions && (
          <p className="transcript__muted">
            Craftora listens to what's said and writes it down, on this PC: nothing is sent anywhere. The first time, it asks which
            speech model to use and downloads it (148 to 574 MB). A long video takes a few minutes and keeps the PC busy meanwhile.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="transcript">
      <div className="transcript__tools">
        <label htmlFor="transcript-find" className="transcript__find">
          <Icon name="search" size={14} />
          <span className="sr-only">Find a word in what's said</span>
          <input id="transcript-find" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a word in what's said" spellCheck={false} />
        </label>
        <p className="transcript__muted">
          {needle
            ? `${shown.length} line${shown.length === 1 ? "" : "s"} with “${query.trim()}”.`
            : "Click a word to jump there. Select words and press Delete to cut them, or search a word to cut it everywhere."}
        </p>
        {needle && shown.length > 0 && (
          <form className="transcript__replace" onSubmit={replaceAll}>
            <label htmlFor="transcript-replace" className="sr-only">
              Replace with
            </label>
            <input
              id="transcript-replace"
              className="field"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder={`Replace “${query.trim()}” with…`}
              spellCheck={false}
            />
            <button type="submit" className="btn btn--secondary" disabled={!replacement.trim()}>
              Replace all
            </button>
          </form>
        )}
        {matches.length > 0 && (
          <button type="button" className="btn btn--secondary" onClick={() => cut(matches.flat())}>
            <Icon name="scissors" size={14} />
            Cut every “{query.trim()}” ({matches.length})
          </button>
        )}
        {onMakeCaptions && <MakeCaptions onMake={onMakeCaptions} />}
        {onCancelCaptions && <CancelCaptions onCancel={onCancelCaptions} />}
        {siteCaptions && onSiteCaptions && <SiteCaptions tracks={siteCaptions} current={siteCaption} onPick={onSiteCaptions} />}
        {(onSaveSrt || onOpenCaptions) && (
          <div className="transcript__actions transcript__actions--pair">
            {onSaveSrt && (
              <button type="button" className="btn btn--secondary" onClick={onSaveSrt} title="For YouTube and video players: the captions as a file next to the video">
                <Icon name="download" size={14} />
                Save as .srt
              </button>
            )}
            {onOpenCaptions && <OpenCaptions onOpen={onOpenCaptions} />}
          </div>
        )}
      </div>

      <ol ref={listRef} className="transcript__lines" tabIndex={0} aria-label="What's said" onKeyDown={onKeyDown} onMouseUp={() => void pickSelection()}>
        {shown.map((i, k) => (i === current ? row(i, true) : rows[k]))}
        {captionStatus && <li className="transcript__line transcript__pending">{`${captionStatus[0].toUpperCase()}${captionStatus.slice(1)}. The rest fills in as it's made.`}</li>}
      </ol>
    </div>
  );
}
