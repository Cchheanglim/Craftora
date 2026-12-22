import { useEffect, useMemo, useRef, useState } from "react";
import { PICTURE_IN, PICTURE_LOOP, PICTURE_OUT, clipMotion } from "../project/clipMotion";
import { clipEnd, clipLength, type Clip, type PictureAnim } from "../project/model";
import { motionAt } from "../project/textMotion";
import type { ClipPatch } from "../project/actions";
import { lessMotion } from "../lib/preferences";
import { Slider } from "./Inspector";

type Part = keyof PictureAnim;
type Item = { kind: string; label: string; length?: number; period?: number };

const PARTS: { id: Part; label: string; items: Item[] }[] = [
  { id: "in", label: "In", items: PICTURE_IN },
  { id: "out", label: "Out", items: PICTURE_OUT },
  { id: "loop", label: "Loop", items: PICTURE_LOOP },
];
/** Seconds a tile rests between two goes of its move. */
const REST = 0.9;

/** Video → Animation: how the video or picture comes in, goes out and moves while shown, as tiles that do each move. */
export function ClipAnimations({
  clip,
  picture,
  onChange,
  onCheckpoint,
  onPreview,
}: {
  clip: Clip;
  /** A picture of the clip, for the tiles. */
  picture?: string;
  onChange: (patch: ClipPatch, live?: boolean) => void;
  onCheckpoint: () => void;
  /** Plays this stretch of the timeline once. */
  onPreview?: (from: number, seconds: number) => void;
}) {
  const [part, setPart] = useState<Part>("in");
  const anim = (clip.anim ?? {}) as PictureAnim;
  // No part left: no `anim` at all, as before any was picked.
  const set = (next: PictureAnim, live?: boolean) => onChange({ anim: next.in || next.out || next.loop ? next : undefined }, live);
  const on = anim[part];
  const seconds = (v: number) => `${v.toFixed(1)} s`;
  const pick = (item?: Item) => {
    if (on?.kind === item?.kind) return;
    set({ ...anim, [part]: item && { kind: item.kind, ...(item.period ? { period: item.period } : { length: item.length }) } } as PictureAnim);
    if (!item) return;
    // A new pick plays once in the player.
    const length = Math.min(clipLength(clip), item.period ?? item.length!);
    onPreview?.(part === "out" ? clipEnd(clip) - length : clip.start, length);
  };
  return (
    <fieldset className="insp__group">
      <legend>Animation</legend>
      <div className="segmented" role="group" aria-label="Animation">
        {PARTS.map((p) => (
          <button key={p.id} type="button" aria-pressed={part === p.id} onClick={() => setPart(p.id)}>
            {p.label}
            {anim[p.id] && " •"}
          </button>
        ))}
      </div>
      <div className="insp__moves">
        {[undefined, ...PARTS.find((p) => p.id === part)!.items].map((item) => (
          <button key={item?.kind ?? "none"} type="button" className="insp__style insp__move" aria-pressed={on?.kind === item?.kind} onClick={() => pick(item)}>
            <MoveSample part={part} item={item} picture={picture} />
            <span>{item?.label ?? "None"}</span>
          </button>
        ))}
      </div>
      {on &&
        ("period" in on ? (
          <Slider id="insp-move-period" label="Time for one round" min={0.2} max={6} step={0.1} value={on.period} format={seconds} onCheckpoint={onCheckpoint} onChange={(period) => set({ ...anim, loop: { ...on, period } } as PictureAnim, true)} />
        ) : (
          <Slider
            id="insp-move-length"
            label="Length"
            min={0.1}
            max={Math.max(0.1, Math.floor(clipLength(clip) * 10) / 10)}
            step={0.1}
            value={on.length}
            format={seconds}
            onCheckpoint={onCheckpoint}
            onChange={(length) => set({ ...anim, [part]: { ...on, length } } as PictureAnim, true)}
          />
        ))}
    </fieldset>
  );
}

/** A small frame with the clip's picture doing the move over and over, from the same numbers as the real one. */
function MoveSample({ part, item, picture }: { part: Part; item?: Item; picture?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const move = useMemo(() => {
    if (!item) return undefined;
    const own = item.period ?? item.length!;
    const length = part === "loop" ? own * Math.max(1, Math.round(2 / own)) : own + REST;
    const motion = clipMotion({ in: 0, out: length, speed: 1, anim: { [part]: { kind: item.kind, length: own, period: own } } } as unknown as Clip);
    const steps = Math.ceil(length * 24);
    const frames = Array.from({ length: steps + 1 }, (_, i): Keyframe => {
      // The last moment of a round, not the first of the next.
      const p = motionAt(motion, Math.min(length - 0.0001, (length * i) / steps), "");
      return { opacity: p.alpha, transform: `translate(${p.dx * 100}%, ${p.dy * 100}%) rotate(${p.turn}deg) scale(${p.scale})` };
    });
    return { frames, length };
  }, [part, item]);
  useEffect(() => {
    if (!move || lessMotion()) return;
    const run = ref.current?.animate(move.frames, { duration: move.length * 1000, iterations: Infinity });
    return () => run?.cancel();
  }, [move]);
  return (
    <span className="insp__move-stage" aria-hidden="true">
      <span ref={ref} className="insp__move-picture" style={picture ? { backgroundImage: `url("${picture}")` } : undefined} />
    </span>
  );
}
