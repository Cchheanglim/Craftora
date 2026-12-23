import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { errorText } from "../lib/engine";
import { ENHANCE_LEVELS, ENHANCE_STRENGTH, enhancePhoto, enhanceSeconds, roughly, stopPhoto, tryEnhance, type EnhanceChoice, type EnhanceTrial } from "../lib/enhance";
import { Icon } from "./Icon";
import "./EnhanceDialog.css";

/** What it's opened for: a photo, or a video's part with the moment tried. */
export interface EnhanceTarget {
  path: string;
  video?: { at: number; start: number; end: number };
  choice?: EnhanceChoice;
}

/**
 * AI enhance's window: one picture before and after with a line to drag between them, how strong and how big, and how
 * long the whole clip will take on this PC. A photo is enhanced here; a video in the background, once this closes.
 */
export function EnhanceDialog({ target, onVideo, onPhoto, onClose }: {
  target: EnhanceTarget;
  onVideo: (choice: EnhanceChoice) => void;
  /** The enhanced photo's path; the window closes once it's in place. */
  onPhoto: (path: string) => Promise<void>;
  onClose: () => void;
}) {
  const { path, video, choice } = target;
  const ref = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState<EnhanceChoice["level"]>(choice?.level ?? 2);
  const [size, setSize] = useState<EnhanceChoice["size"]>(choice?.size ?? 1);
  const [trials, setTrials] = useState<Partial<Record<EnhanceChoice["size"], EnhanceTrial>>>({});
  const [error, setError] = useState<string | null>(null);
  const [close, setClose] = useState(true);
  /** The line, as a share of the stage's width; and the close-up's place, as shares of the picture. */
  const [line, setLine] = useState(0.5);
  const [middle, setMiddle] = useState({ x: 0.5, y: 0.5 });
  const drag = useRef<{ x: number; y: number; middle: { x: number; y: number } } | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  /** A photo being enhanced: how far (null: not yet). */
  const [working, setWorking] = useState<number | null>(null);
  const trial = trials[size];
  // Until the other size is tried, the picture already there stays.
  const shown = trial ?? trials[size === 1 ? 2 : 1];

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    el?.focus();
    const stage = stageRef.current!;
    const watch = new ResizeObserver(() => setBox({ width: stage.clientWidth, height: stage.clientHeight }));
    watch.observe(stage);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (trials[size]) return;
    let live = true;
    setError(null);
    tryEnhance(path, video ? video.at : null, size).then(
      (made) => live && setTrials((all) => ({ ...all, [size]: made })),
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  const whole = shown ? Math.min(box.width / shown.width, box.height / shown.height) : 1;
  // Close up: twice what fits, and never smaller than its own pixels.
  const scale = close ? Math.max(whole * 2, 1 / window.devicePixelRatio) : whole;
  const [w, h] = shown ? [shown.width * scale, shown.height * scale] : [0, 0];
  // Kept inside the stage: no empty edge comes in while there's more picture.
  const placed = (share: number, long: number, room: number) => (long <= room ? (room - long) / 2 : Math.min(0, Math.max(room - long, room / 2 - share * long)));
  const picture = { width: w, height: h, left: placed(middle.x, w, box.width), top: placed(middle.y, h, box.height) };

  const cut = (e: ReactPointerEvent) => {
    const stage = stageRef.current!.getBoundingClientRect();
    setLine(Math.min(1, Math.max(0, (e.clientX - stage.left) / stage.width)));
  };
  const enhance = async () => {
    if (video) return onVideo({ size, level });
    setWorking(0);
    setError(null);
    try {
      await onPhoto(await enhancePhoto(path, { size, level }, setWorking));
    } catch (err) {
      if (errorText(err) !== "Cancelled") setError(errorText(err));
      setWorking(null);
    }
  };
  const leave = () => {
    if (working !== null) void stopPhoto();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="enhance-dialog"
      aria-labelledby="enhance-title"
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onClick={(e) => e.target === e.currentTarget && working === null && onClose()}
    >
      <div className="enhance-dialog__box">
        <header className="enhance-dialog__head">
          <h2 id="enhance-title">AI enhance</h2>
          <div className="segmented" role="group" aria-label="View">
            <button type="button" aria-pressed={close} onClick={() => setClose(true)}>Close up</button>
            <button type="button" aria-pressed={!close} onClick={() => setClose(false)}>Whole picture</button>
          </div>
        </header>
        <div
          ref={stageRef}
          className={`enhance-dialog__stage${close ? " is-close" : ""}`}
          onPointerDown={(e) => {
            if (!shown || !close || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            // From where it really is: past an edge the picture stops, and the next drag starts from there.
            const now = { x: (box.width / 2 - picture.left) / w, y: (box.height / 2 - picture.top) / h };
            drag.current = { x: e.clientX, y: e.clientY, middle: now };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setMiddle({ x: Math.min(1, Math.max(0, d.middle.x - (e.clientX - d.x) / w)), y: Math.min(1, Math.max(0, d.middle.y - (e.clientY - d.y) / h)) });
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          {shown && (
            <>
              <img src={shown.before} alt="" draggable={false} style={picture} />
              <div className="enhance-dialog__after" style={{ clipPath: `inset(0 0 0 ${line * 100}%)` }}>
                {/* The levels are the redrawn picture laid over the plain one, as enhance.rs mixes them. */}
                <img src={shown.after} alt="" draggable={false} style={{ ...picture, opacity: ENHANCE_STRENGTH[level] }} />
              </div>
              <span className="enhance-dialog__label is-before">Before</span>
              <span className="enhance-dialog__label is-after">After</span>
              <div
                className="enhance-dialog__line"
                style={{ left: `${line * 100}%` }}
                role="slider"
                tabIndex={0}
                aria-label="Line between before and after"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(line * 100)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && cut(e)}
                onKeyDown={(e) => {
                  const by = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key];
                  if (!by) return;
                  e.preventDefault();
                  setLine((l) => Math.min(1, Math.max(0, l + by)));
                }}
              >
                <i aria-hidden="true" />
              </div>
            </>
          )}
          {!trial && !error && <p className="enhance-dialog__wait" role="status">{video ? "Trying it on this frame…" : "Trying it on your photo…"}</p>}
          {error && <p className="enhance-dialog__wait" role="alert">{error}</p>}
        </div>
        <div className="enhance-dialog__choices">
          <fieldset>
            <legend>Strength</legend>
            <div className="segmented" role="group" aria-label="Strength">
              {ENHANCE_LEVELS.map((label, i) => (
                <button key={label} type="button" disabled={working !== null} aria-pressed={level === i + 1} onClick={() => setLevel((i + 1) as EnhanceChoice["level"])}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Size</legend>
            <div className="segmented" role="group" aria-label="Size">
              <button type="button" disabled={working !== null} aria-pressed={size === 1} onClick={() => setSize(1)}>Same size</button>
              <button type="button" disabled={working !== null} aria-pressed={size === 2} onClick={() => setSize(2)}>Twice as big</button>
            </div>
          </fieldset>
        </div>
        <footer className="enhance-dialog__foot">
          <p role="status">
            {working !== null ? (
              `Enhancing your photo… ${Math.round(working)}%`
            ) : trial && video ? (
              <>
                This clip takes <strong>{roughly(enhanceSeconds(trial, video.start, video.end))}</strong> on this PC. You can keep editing meanwhile.
                {!trial.gpu && " Craftora found no graphics card it can use for this, so it's slow."}
              </>
            ) : trial && !trial.gpu ? (
              "Craftora found no graphics card it can use for this, so a big photo takes a few minutes."
            ) : null}
          </p>
          <button type="button" className="btn btn--ghost" onClick={leave}>{working !== null ? "Stop" : "Cancel"}</button>
          <button type="button" className="btn btn--primary" disabled={!trial || working !== null} onClick={() => void enhance()}>
            <Icon name="wand" size={13} /> Enhance
          </button>
        </footer>
      </div>
    </dialog>
  );
}
