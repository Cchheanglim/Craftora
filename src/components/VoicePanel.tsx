import { useEffect, useRef, useState } from "react";
import { errorText } from "../lib/engine";
import { formatClock } from "../lib/timecode";
import { listMicrophones, openMicrophone, startRecording, type Microphone } from "../lib/voice";
import { useTime, type Playback } from "../project/usePlayback";
import { PanelHead } from "./SoundPanel";
import { Select } from "./Select";
import "./VoicePanel.css";

type Phase = "ready" | "countdown" | "recording" | "saving" | "testing" | "playing";

// Craftora's own wording for a programming error, never its raw text.
const message = errorText;

/** Seconds of the take per `onLevel` call. */
export const LEVEL_STEP = 0.1;

/** Test your mic: seconds recorded, then played back. */
const TEST_SECONDS = 3;
/** Quieter than this (about -54 dB) all through the test: the microphone heard nothing. */
const HEARD = 0.1;

/** Record a voice-over: pick the microphone, watch its level, count in, record while the video plays, stop. */
export function VoicePanel({
  playback,
  onStart,
  onStop,
  onLevel,
  onBack,
  onClose,
}: {
  /** The take will start at the playhead. */
  playback: Playback;
  /** The take begins (after the countdown): App notes the playhead, mutes the preview if `mute`, and plays. */
  onStart: (mute: boolean) => void;
  /** The take ended: App saves it and puts it on the timeline where it started. Rejects with an Error whose message is a sentence. */
  onStop: (take: Blob) => Promise<void>;
  /** While recording, every LEVEL_STEP seconds of the take: the microphone's loudest level (0–1) in that time. */
  onLevel?: (level: number) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const startAt = useTime(playback, formatClock);
  const [phase, setPhase] = useState<Phase>("ready");
  const [count, setCount] = useState(3);
  const [deviceId, setDeviceId] = useState("");
  const [mics, setMics] = useState<{ id: string; label: string }[]>([]);
  const [mute, setMute] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [micOpen, setMicOpen] = useState(false);

  const micRef = useRef<Microphone | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<{ stop: () => Promise<Blob> } | null>(null);
  const countdownRef = useRef<number | undefined>(undefined);
  const clockRef = useRef<number | undefined>(undefined);
  // The take being recorded: when it began, how many levels were sent, the loudest level since the last one.
  const takeRef = useRef<{ startedAt: number; sent: number; peak: number } | null>(null);
  // Test your mic in progress: `end` stops its recording or playback early, `cancel` drops it (the panel closed).
  const testRef = useRef<{ end: () => void; cancel: () => void } | null>(null);
  // The loudest level during the test's recording; -1 when not testing.
  const testPeak = useRef(-1);
  // The latest callbacks, for the countdown's timer, the level meter and the unmount cleanup.
  const props = useRef({ onStart, onStop, onLevel });
  props.current = { onStart, onStop, onLevel };

  // Declared before the microphone effect so its cleanup runs first on unmount: the recorder must stop before the
  // microphone's tracks do, or MediaRecorder goes inactive on its own and `stop()` never resolves.
  useEffect(
    () => () => {
      window.clearInterval(countdownRef.current);
      window.clearInterval(clockRef.current);
      const recorder = recorderRef.current;
      recorderRef.current = null;
      takeRef.current = null;
      testRef.current?.cancel();
      testRef.current = null;
      // The user switched tabs mid-take: keep it anyway.
      if (recorder) void recorder.stop().then((take) => props.current.onStop(take));
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setError(null);
    openMicrophone(deviceId || undefined)
      .then(async (mic) => {
        if (cancelled) {
          mic.close();
          return;
        }
        micRef.current = mic;
        setMicOpen(true);
        const list = await listMicrophones();
        if (!cancelled) setMics(list);
      })
      .catch((err) => {
        if (!cancelled) setError(message(err));
      });
    return () => {
      cancelled = true;
      micRef.current?.close();
      micRef.current = null;
      setMicOpen(false);
    };
  }, [deviceId]);

  useEffect(() => {
    const bar = barRef.current;
    if (!micOpen || !bar) return;
    let frame = 0;
    const tick = () => {
      const mic = micRef.current;
      const level = mic?.level() ?? 0;
      bar.style.width = `${level * 100}%`;
      if (testPeak.current >= 0) testPeak.current = Math.max(testPeak.current, level);
      const take = takeRef.current;
      if (take) {
        take.peak = Math.max(take.peak, level);
        // A loop: after frames the window skipped it catches up, so the levels keep pace with the take.
        const due = Math.floor((Date.now() - take.startedAt) / (LEVEL_STEP * 1000));
        if (take.sent < due) {
          for (; take.sent < due; take.sent++) props.current.onLevel?.(take.peak);
          take.peak = 0;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      bar.style.width = "0";
    };
  }, [micOpen]);

  function begin() {
    const mic = micRef.current;
    if (!mic) {
      setPhase("ready");
      return;
    }
    try {
      recorderRef.current = startRecording(mic.stream);
    } catch (err) {
      setError(message(err));
      setPhase("ready");
      return;
    }
    // Only once it records: the video plays (and goes quiet) for a take that's really being made.
    props.current.onStart(mute);
    const startedAt = Date.now();
    takeRef.current = { startedAt, sent: 0, peak: 0 };
    setSeconds(0);
    setPhase("recording");
    clockRef.current = window.setInterval(() => setSeconds((Date.now() - startedAt) / 1000), 250);
  }

  /** Test your mic: record a few seconds without the video, play them back, keep nothing. */
  async function testMic() {
    const mic = micRef.current;
    if (!mic) return;
    setError(null);
    let recorder: { stop: () => Promise<Blob> };
    try {
      recorder = startRecording(mic.stream);
    } catch (err) {
      setError(message(err));
      return;
    }
    let end = () => {};
    let audio: HTMLAudioElement | null = null;
    const test = {
      end: () => end(),
      // Before the microphone closes (the unmount cleanup's order), so the recorder isn't left waiting.
      cancel: () => {
        end();
        void recorder.stop();
        audio?.pause();
      },
    };
    testRef.current = test;
    testPeak.current = 0;
    setPhase("testing");
    await new Promise<void>((done) => {
      end = done;
      window.setTimeout(done, TEST_SECONDS * 1000);
    });
    const peak = testPeak.current;
    testPeak.current = -1;
    if (testRef.current !== test) return;
    const sound = await recorder.stop();
    if (testRef.current !== test) return;
    if (peak < HEARD) setError("Craftora didn't hear anything. Pick another microphone above, or check it isn't muted in Windows.");
    const url = URL.createObjectURL(sound);
    audio = new Audio(url);
    setPhase("playing");
    await new Promise<void>((done) => {
      end = done;
      audio!.onended = () => done();
      audio!.play().catch(() => {
        setError("Couldn't play the test back. Check that your speakers or headphones are on.");
        done();
      });
    });
    audio.pause();
    URL.revokeObjectURL(url);
    if (testRef.current !== test) return;
    testRef.current = null;
    setPhase("ready");
  }

  function record() {
    setError(null);
    setCount(3);
    setPhase("countdown");
    let n = 3;
    countdownRef.current = window.setInterval(() => {
      n -= 1;
      if (n > 0) {
        setCount(n);
        return;
      }
      window.clearInterval(countdownRef.current);
      countdownRef.current = undefined;
      begin();
    }, 1000);
  }

  function cancel() {
    window.clearInterval(countdownRef.current);
    countdownRef.current = undefined;
    setPhase("ready");
  }

  async function stop() {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    takeRef.current = null;
    window.clearInterval(clockRef.current);
    clockRef.current = undefined;
    if (!recorder) {
      setPhase("ready");
      return;
    }
    setPhase("saving");
    try {
      await props.current.onStop(await recorder.stop());
    } catch (err) {
      setError(message(err));
    } finally {
      setPhase("ready");
    }
  }

  const time = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const busy = phase !== "ready";
  const testing = phase === "testing" || phase === "playing";

  return (
    <section className="voice-panel" aria-labelledby="voice-title">
      <PanelHead
        id="voice-title"
        title="Voice-over"
        sub={phase === "recording" ? "Recording…" : `Starts at ${startAt}`}
        onBack={onBack}
        onClose={onClose}
      />
      <div className="insp__field">
        <label htmlFor="voice-mic">Microphone</label>
        <Select
          id="voice-mic"
          value={deviceId}
          disabled={busy}
          options={[{ value: "", label: "Windows default" }, ...mics.map((m) => ({ value: m.id, label: m.label }))]}
          onChange={setDeviceId}
        />
      </div>
      <div className="voice__meter" aria-hidden="true">
        <div ref={barRef} className="voice__level" />
      </div>
      <div className="voice__test">
        <button
          type="button"
          className="btn btn--secondary"
          disabled={!micOpen || (busy && !testing)}
          onClick={testing ? () => testRef.current?.end() : () => void testMic()}
        >
          {phase === "testing" ? "Stop test" : phase === "playing" ? "Stop" : "Test your mic"}
        </button>
        <span className="voice__hint" aria-live="polite">
          {phase === "testing" ? "Say something…" : phase === "playing" ? "Playing it back…" : `Records ${TEST_SECONDS} seconds and plays them back.`}
        </span>
      </div>
      <label className="option">
        <input type="checkbox" checked={mute} disabled={busy} onChange={(e) => setMute(e.target.checked)} />
        <span>Mute the video while recording</span>
      </label>
      <p className="voice__hint">Stops the speakers' sound from getting into the microphone. Headphones work too.</p>
      {phase === "countdown" && <div className="voice__count mono">{count}</div>}
      {phase === "recording" && (
        <div className="voice__count mono">
          <span className="voice__dot" aria-hidden="true" />
          {time}
        </div>
      )}
      <button
        type="button"
        className="btn btn--primary voice__record"
        disabled={phase === "saving" || testing || (phase === "ready" && !micOpen)}
        onClick={phase === "countdown" ? cancel : phase === "recording" ? () => void stop() : record}
      >
        {phase === "countdown" ? "Cancel" : phase === "recording" ? "Stop" : phase === "saving" ? "Saving…" : "Record"}
      </button>
      {error && (
        <p className="voice__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
