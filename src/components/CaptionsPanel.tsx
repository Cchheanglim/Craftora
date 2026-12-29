import { useEffect, useMemo, useState } from "react";
import { CAPTIONS, clipEnd, coloursUnder, LIT_COLOUR, SPEAKER_COLOURS, speakerColour, speakerName, speakerOwnColour, transcript, type CaptionLit, type Project, type SpeakerLook } from "../project/model";
import type { ProjectApi } from "../project/useProject";
import { useTime, type Playback } from "../project/usePlayback";
import type { CaptionLook } from "../types";
import { ColorField, FontLibrary, Slider, TextStyles } from "./Inspector";
import { Icon } from "./Icon";
import "./CaptionsPanel.css";

/**
 * Captions tab: everything about how captions look, for all of them or the one at the playhead ("This line"), their
 * speakers, and their .srt file. Clicking captions on the preview opens it.
 */
export function CaptionsPanel({ project, api, playback, onSaveSrt, onOpenCaptions }: {
  project: Project;
  api: ProjectApi;
  /** The playhead, timeline seconds: "This line" is the caption showing there. */
  playback: Playback;
  /** Absent in the browser preview. */
  onSaveSrt?: () => void;
  onOpenCaptions?: () => void;
}) {
  const time = useTime(playback);
  const [scope, setScope] = useState<"all" | "line">("all");
  const layout = project.captionLayout ?? CAPTIONS;
  const captionTracks = new Set(project.tracks.filter((t) => t.name === "Captions").map((t) => t.id));
  // Not on every frame while it plays.
  const spokenLines = useMemo(() => (captionTracks.size ? [] : transcript(project)), [project]);
  const withCaptions = project.media.filter((m) => m.captions?.lines.length);
  const speakersShow: SpeakerLook = layout.speakers ?? "colours";
  const spoken = withCaptions
    .map((m) => ({ media: m, count: Math.max(0, ...m.captions!.lines.map((l) => l.speaker ?? 0)) }))
    .filter((s) => s.count > 0);
  if (!withCaptions.length && !captionTracks.size) {
    return (
      <aside className="export" aria-label="Captions">
        <div className="panel-empty">
          <Icon name="captions" size={28} />
          <h3>No captions yet</h3>
          <p>Make them from the sound in the Transcript tab, or open a captions file.</p>
          {onOpenCaptions && (
            <button type="button" className="btn btn--secondary" onClick={onOpenCaptions}>
              <Icon name="upload" size={14} />
              Open captions file
            </button>
          )}
        </div>
      </aside>
    );
  }

  // The caption at the playhead: a clip on the Captions track (once captions are on the timeline), else a video's line.
  const trackClip = project.clips.find((c) => captionTracks.has(c.trackId) && c.text && c.start <= time && time < clipEnd(c));
  const said = spokenLines.find((l) => l.start <= time && time < l.end);
  const mediaLine = said?.mediaId ? project.media.find((m) => m.id === said.mediaId)?.captions?.lines.find((c) => said.mediaStart >= c.start && said.mediaStart < c.end) : undefined;
  const lineText = trackClip?.text ?? said?.text;
  const oneLine = scope === "line";
  const ownLook: CaptionLook = { font: layout.font, color: layout.color, edge: layout.edge, edgeColor: layout.edgeColor, edgeSize: layout.edgeSize };
  // What the controls show: the line's own look over the captions' look.
  const look: CaptionLook = !oneLine
    ? ownLook
    : trackClip
      ? { font: trackClip.font, color: trackClip.color, edge: trackClip.edge, edgeColor: trackClip.edgeColor, edgeSize: trackClip.edgeSize }
      : { ...ownLook, color: speakerColour(layout, mediaLine?.speaker, project.media.find((m) => m.id === said?.mediaId)?.captions?.colours), ...mediaLine?.look };
  const canChange = !oneLine || Boolean(trackClip || mediaLine);
  const change = (patch: CaptionLook, live?: boolean) => {
    const run = live ? api.editLive : api.edit;
    // A colour for all captions colours all of them: the speakers' own colours would leave most lines as they were.
    const allOneColour = patch.color && speakersShow === "colours" && spoken.length > 0;
    if (!oneLine) run({ type: "layoutCaptions", patch: allOneColour ? { ...patch, speakers: "off" } : patch });
    else if (trackClip) run({ type: "updateClip", clipId: trackClip.id, patch });
    else if (said?.mediaId) run({ type: "styleCaption", mediaId: said.mediaId, at: said.mediaStart, look: patch });
  };
  const backToAll = () => {
    if (trackClip) change({ ...ownLook, color: speakerColour(layout, trackClip.speaker, coloursUnder(project, trackClip)) });
    else if (said?.mediaId) api.edit({ type: "styleCaption", mediaId: said.mediaId, at: said.mediaStart, look: null });
  };
  // Each speaker's name or colour, kept with the video's captions (a speaker's number is the video's own).
  const setSpeaker = (mediaId: string, speaker: number, list: "speakers" | "colours", value: string) => {
    const media = project.media.find((m) => m.id === mediaId);
    if (!media?.captions) return;
    const values = [...(media.captions[list] ?? [])];
    while (values.length < speaker) values.push("");
    if ((values[speaker - 1] ?? "") === value) return;
    values[speaker - 1] = value;
    api.refreshMedia(mediaId, { captions: { ...media.captions, [list]: values } });
  };
  // On the timeline as text clips (one by one to edit): the video at the playhead's captions, else the first's.
  const light = (patch: CaptionLit, live?: boolean) => (live ? api.editLive : api.edit)({ type: "layoutCaptions", patch: { lit: { ...layout.lit, ...patch } } });
  const toTimeline = captionTracks.size ? undefined : (withCaptions.find((m) => m.id === said?.mediaId) ?? withCaptions[0]);

  return (
    <aside className="export" aria-label="Captions">
      <div className="export__body is-edit">
        <section className="insp captions-panel">
          <header className="insp__head">
            <Icon name="captions" size={14} />
            <h2>Captions</h2>
          </header>
          <div className="segmented" role="group" aria-label="Change">
            <button type="button" aria-pressed={!oneLine} onClick={() => setScope("all")}>
              All captions
            </button>
            <button type="button" aria-pressed={oneLine} onClick={() => setScope("line")}>
              This line
            </button>
          </div>
          {oneLine && (
            <div className="captions-panel__line">
              {lineText ? <q>{lineText}</q> : <span>Move the playhead onto a caption, or click one on the preview.</span>}
              {(trackClip || mediaLine?.look) && (
                <button type="button" className="btn btn--ghost" onClick={backToAll}>
                  Look like the others
                </button>
              )}
            </div>
          )}
          <fieldset className="captions-panel__controls" disabled={!canChange}>
            <TextStyles clip={look} onChange={(patch) => change(patch)} />
            {/* The Text tab's font library: each font shown in itself; it downloads before it's used. */}
            <FontLibrary selected={look.font} video onChange={(patch) => change({ font: patch.font })} />
            <ColorField color={look.color} onChange={(color, live) => change({ color }, live)} onCheckpoint={api.checkpoint} />
            <fieldset className="insp__field">
              <legend>Edge</legend>
              <div className="segmented" role="group" aria-label="Edge">
                {([[undefined, "Shadow"], ["outline", "Outline"], ["box", "Box"]] as const).map(([edge, label]) => (
                  <button key={label} type="button" aria-pressed={look.edge === edge} onClick={() => change({ edge })}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          </fieldset>
          {!oneLine && (
            <Slider id="captions-size" label="Size" min={0.02} max={0.15} step={0.005} value={layout.size} format={(v) => `${Math.round(v * 100)}%`} onCheckpoint={api.checkpoint} onChange={(size) => api.editLive({ type: "layoutCaptions", patch: { size } })} />
          )}
          {!oneLine && (
            <fieldset className="insp__field">
              <legend>Words</legend>
              <div className="segmented captions-panel__words" role="group" aria-label="How the words show">
                {([[undefined, "Whole line"], ["words", "As they're said"], ["word", "One at a time"], ["lit", "Light up"]] as const).map(([reveal, label]) => (
                  <button key={label} type="button" aria-pressed={layout.reveal === reveal} onClick={() => api.edit({ type: "layoutCaptions", patch: { reveal } })}>
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {!oneLine && layout.reveal === "lit" && (
            <>
              <fieldset className="insp__field">
                <legend>The word being said</legend>
                <div className="segmented" role="group" aria-label="How the word being said lights up">
                  {([[undefined, "Colour"], [true, "Box"]] as const).map(([box, label]) => (
                    <button key={label} type="button" aria-pressed={layout.lit?.box === box} onClick={() => light({ box })}>
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <ColorField label={layout.lit?.box ? "Box colour" : "Word colour"} color={layout.lit?.color ?? LIT_COLOUR} onChange={(color, live) => light({ color }, live)} onCheckpoint={api.checkpoint} />
              <label className="option">
                <input type="checkbox" checked={Boolean(layout.lit?.pop)} onChange={(e) => light({ pop: e.target.checked || undefined })} />
                <span>Grow a little as it's said</span>
              </label>
            </>
          )}
          <p className="insp__meta">Drag the captions on the preview to move them.</p>
        </section>

        {spoken.length > 0 && (
          <section className="insp captions-panel">
            <header className="insp__head">
              <h2>Speakers</h2>
            </header>
            <div className="segmented" role="group" aria-label="Show speakers">
              {SPEAKER_LOOKS.map(([value, label]) => (
                <button key={value} type="button" aria-pressed={speakersShow === value} onClick={() => api.edit({ type: "layoutCaptions", patch: { speakers: value } })}>
                  {label}
                </button>
              ))}
            </div>
            <p className="insp__hint">{SPEAKER_HINTS[speakersShow]}</p>
            {spoken.map(({ media, count }) => (
              <ul key={media.id} className="captions-panel__speakers" aria-label={spoken.length > 1 ? `Speakers in ${media.name}` : "Speakers"}>
                {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
                  <SpeakerRow
                    key={n}
                    number={n}
                    name={media.captions?.speakers?.[n - 1] ?? ""}
                    colour={speakerOwnColour(layout, n, media.captions?.colours)}
                    onName={(name) => setSpeaker(media.id, n, "speakers", name.trim())}
                    onColour={(colour) => setSpeaker(media.id, n, "colours", colour)}
                  />
                ))}
              </ul>
            ))}
          </section>
        )}

        {(onSaveSrt || onOpenCaptions || toTimeline) && (
          <section className="insp captions-panel">
            <header className="insp__head">
              <h2>Timeline and file</h2>
            </header>
            {toTimeline && (
              <button
                type="button"
                className="btn btn--secondary"
                title="As text clips on their own track, to change or move one by one"
                onClick={() => api.edit({ type: "addCaptions", mediaId: toTimeline.id, trackId: `text-${crypto.randomUUID().slice(0, 8)}` })}
              >
                <Icon name="captions" size={14} />
                Add captions to the timeline
              </button>
            )}
            <div className="captions-panel__files">
              {onSaveSrt && (
                <button type="button" className="btn btn--secondary" onClick={onSaveSrt} title="For YouTube and video players: the captions as a file next to the video">
                  <Icon name="download" size={14} />
                  Save as .srt
                </button>
              )}
              {onOpenCaptions && (
                <button type="button" className="btn btn--secondary" onClick={onOpenCaptions} title="Use an .srt, .vtt or .lrc captions file from this PC">
                  <Icon name="upload" size={14} />
                  Open captions file
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}

const SPEAKER_LOOKS: [SpeakerLook, string][] = [
  ["off", "Off"],
  ["colours", "Colours"],
  ["dash", "Dash"],
  ["names", "Names"],
];

const SPEAKER_HINTS: Record<SpeakerLook, string> = {
  off: "Plain captions: who speaks isn't shown.",
  colours: "Each speaker's lines in their own colour. Click a speaker's square to change it.",
  dash: '"- " at the start of a line where the speaker changes.',
  names: "Their name in front of each line. Type the names below.",
};

/** A speaker: their colour (click for others) and their name, saved when the box is left or Enter is pressed. */
function SpeakerRow({ number, name, colour, onName, onColour }: { number: number; name: string; colour: string; onName: (name: string) => void; onColour: (colour: string) => void }) {
  const [draft, setDraft] = useState(name);
  const [picking, setPicking] = useState(false);
  // Renamed elsewhere (the Transcript): show it.
  useEffect(() => setDraft(name), [name]);
  return (
    <li>
      <button type="button" className="captions-panel__dot" style={{ background: colour }} aria-label={`Colour for ${speakerName(undefined, number)}`} aria-expanded={picking} onClick={() => setPicking((open) => !open)} />
      <input
        className="field"
        aria-label={`Name for ${speakerName(undefined, number)}`}
        placeholder={speakerName(undefined, number)}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => onName(draft)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setDraft(name);
        }}
      />
      {picking && (
        <div className="captions-panel__swatches" role="group" aria-label={`Colours for ${speakerName(undefined, number)}`}>
          {["#ffffff", ...SPEAKER_COLOURS].map((c) => (
            <button
              key={c}
              type="button"
              style={{ background: c }}
              aria-label={c}
              aria-pressed={c === colour.toLowerCase()}
              onClick={() => {
                onColour(c);
                setPicking(false);
              }}
            />
          ))}
        </div>
      )}
    </li>
  );
}
