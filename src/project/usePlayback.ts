import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Loading longer than this is reported as slow, so the preview can say so and suggest a download. */
const SLOW_MS = 8000;
/** Waits this close together count as one: a slow link plays a moment, then waits again. */
const CALM_MS = 3000;
/** The clock ticks 37 to 60 times a second, whatever the screen: a saved video has 30 pictures a second, and every tick
 *  draws the player again (a 144 Hz screen asked for 144). The videos themselves play on their own, and what
 *  keyframes move goes by `at` in between. */
const TICK_MS = 15;

/**
 * The timeline's clock. Nothing on the timeline is a single video, so playback is driven
 * by time itself and every clip's media element follows it. While a playing clip is still
 * loading (after a jump, or on a slow link) the clock waits for it, so the picture never
 * falls behind the time display.
 *
 * A tick doesn't draw the component that has this again, only what follows the time with `useTime`: it was the whole app.
 * `time` is always the time now, so read it when something is clicked, not into what's drawn.
 */
export function usePlayback(duration: number) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [waiting, setWaiting] = useState(false);
  const [slow, setSlow] = useState(false);
  const slowTimer = useRef<number | undefined>(undefined);
  const calmTimer = useRef<number | undefined>(undefined);
  const timeRef = useRef(0);
  const playingNow = useRef(playing);
  playingNow.current = playing;
  const followers = useRef(new Set<() => void>());
  const moveTo = useCallback((t: number) => {
    timeRef.current = t;
    followers.current.forEach((follow) => follow());
  }, []);
  /** When the clock ticked last (the page's own time, as requestAnimationFrame gives it). */
  const tickedAt = useRef(0);
  /**
   * Media elements still loading. The clock holds for as long as any is: it used to give up after
   * 8 s and run on without the picture. Media that fails stops loading (SyncedMedia's onFailed).
   */
  const loading = useRef(new Set<string>());

  useEffect(() => {
    if (!playing) return;
    tickedAt.current = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const elapsed = now - tickedAt.current;
      if (elapsed < TICK_MS) {
        frame = requestAnimationFrame(tick);
        return;
      }
      tickedAt.current = now;
      if (loading.current.size > 0) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const next = timeRef.current + (elapsed / 1000) * speed;
      if (next >= duration) {
        moveTo(duration);
        setPlaying(false);
        return;
      }
      moveTo(next);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, duration, moveTo]);

  // The playhead goes anywhere on the timeline, past the last clip too (even with no clips).
  const seek = useCallback((t: number) => moveTo(Math.max(0, t)), [moveTo]);

  const toggle = useCallback(() => {
    if (duration <= 0) return;
    // At the end, Play starts over.
    if (!playingNow.current && timeRef.current >= duration - 0.01) moveTo(0);
    setPlaying((p) => !p);
  }, [duration, moveTo]);

  /** Media elements report here while they can't play yet (see SyncedMedia's onLoading). */
  const setLoading = useCallback((id: string, on: boolean) => {
    const set = loading.current;
    if (on === set.has(id)) return;
    if (on) set.add(id);
    else set.delete(id);
    setWaiting(set.size > 0);
    if (set.size > 0) {
      window.clearTimeout(calmTimer.current);
      calmTimer.current = undefined;
      slowTimer.current ??= window.setTimeout(() => setSlow(true), SLOW_MS);
    } else {
      calmTimer.current ??= window.setTimeout(() => {
        window.clearTimeout(slowTimer.current);
        slowTimer.current = calmTimer.current = undefined;
        setSlow(false);
      }, CALM_MS);
    }
  }, []);

  return {
    get time() {
      return timeRef.current;
    },
    /** Calls back each time the time changes (`useTime`). */
    follow: useCallback((follow: () => void) => {
      followers.current.add(follow);
      return () => void followers.current.delete(follow);
    }, []),
    /** The time at `now` on the page's clock while it plays, between two ticks too; without `now`, the last tick's. */
    at: useCallback((now?: number) => {
      const since = now === undefined || loading.current.size > 0 ? 0 : Math.max(0, now - tickedAt.current);
      return Math.min(duration, timeRef.current + (since / 1000) * speed);
    }, [duration, speed]),
    playing,
    speed,
    /** Something on screen is still loading; the clock is holding. */
    waiting,
    /** It has been loading for a while (a slow website). */
    slow,
    setSpeed,
    seek,
    toggle,
    setLoading,
    pause: useCallback(() => setPlaying(false), []),
  };
}

export type Playback = ReturnType<typeof usePlayback>;

const same = (t: number) => t;
/** The time, or what `of` makes of it: the component is drawn again only when that changes. */
export function useTime(playback: Playback): number;
export function useTime<T extends string | number | boolean>(playback: Playback, of: (t: number) => T): T;
export function useTime(playback: Playback, of: (t: number) => string | number | boolean = same) {
  return useSyncExternalStore(playback.follow, () => of(playback.time));
}
