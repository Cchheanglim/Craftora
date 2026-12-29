import { useEffect, useRef, useState } from "react";
import { speechModels, type SpeechModelId, type SpeechModels } from "../lib/engine";
import { preference, SPEECH_MODEL_INFO, SPEECH_MODELS } from "../lib/preferences";
import "./CaptionsModelDialog.css";

/** First-time speech model picker for Make captions from the sound. */
export function CaptionsModelDialog({ onPick, onClose }: { onPick: (model: SpeechModelId) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<SpeechModels | null>(null);
  const [picked, setPicked] = useState<SpeechModelId>("base");
  const touched = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    // Not the first row, where showModal puts it: its focus ring read as a second picked model.
    el?.querySelector<HTMLElement>(".btn--primary")?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    speechModels(preference("captionsOnGpu")).then(
      (res) => {
        if (cancelled) return;
        setInfo(res);
        if (!touched.current) setPicked(res.recommended);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="captions-model"
      aria-labelledby="captions-model-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="captions-model__box">
        <div className="captions-model__head">
          <h2 id="captions-model-title">Pick a speech model</h2>
          <p className="captions-model__sub">
            Craftora listens on this PC: the model is downloaded once. You can change it later in Settings, Captions.
          </p>
        </div>

        <div className="captions-model__list">
          {SPEECH_MODELS.map((id) => {
            const entry = info?.models.find((m) => m.id === id);
            const isRecommended = info?.recommended === id;
            const isPicked = picked === id;
            return (
              <button
                key={id}
                type="button"
                className="captions-model__row"
                aria-pressed={isPicked}
                onClick={() => {
                  touched.current = true;
                  setPicked(id);
                }}
              >
                <span className="captions-model__top">
                  <span className="captions-model__name">{SPEECH_MODEL_INFO[id].name}</span>
                  {entry && <span className="captions-model__size mono">{Math.round(entry.bytes / 1e6)} MB</span>}
                  {isRecommended && <span className="captions-model__tag captions-model__tag--rec">Recommended for this PC</span>}
                  {entry?.installed && <span className="captions-model__tag captions-model__tag--done">Downloaded</span>}
                </span>
                <span className="captions-model__advice">{SPEECH_MODEL_INFO[id].advice}</span>
              </button>
            );
          })}
        </div>

        <div className="captions-model__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={() => onPick(picked)}>
            Make captions
          </button>
        </div>
      </div>
    </dialog>
  );
}
