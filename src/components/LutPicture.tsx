import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { drawSteps, loadLut, lutsLoaded, mixIn } from "../lib/lut";
import { isLut, type LookStep } from "../project/effects";

type Shown = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export const sizeOf = (el: Shown) =>
  el instanceof HTMLVideoElement ? [el.readyState >= 2 ? el.videoWidth : 0, el.videoHeight] : el instanceof HTMLImageElement ? [el.naturalWidth, el.naturalHeight] : [el.width, el.height];

/** The video, photo or GIF inside what `within` finds, `paint` called whenever it has a new frame (`at`: a playing video's own time). */
export function useShown(within: () => Element | null | undefined, paint: RefObject<(at?: number) => void>): Shown | null {
  const [source, setSource] = useState<Shown | null>(null);

  // The last one there: a video's poster comes before it, and a video that failed comes back as another element.
  useLayoutEffect(() => {
    setSource([...(within()?.querySelectorAll<Shown>("video, img, canvas:not([data-drawn])") ?? [])].pop() ?? null);
  });

  // A video says when it has a new frame, a photo when it's in, a GIF's canvas when it has drawn (GifLayer).
  useEffect(() => {
    if (!source) return;
    const now = () => paint.current();
    // A jump's frame is announced before the video can be read again: "seeked" draws it.
    const events = source instanceof HTMLVideoElement ? ["loadeddata", "seeked"] : ["load", "drawn"];
    for (const e of events) source.addEventListener(e, now);
    let stop = () => {};
    if (source instanceof HTMLVideoElement) {
      let next = 0;
      const watch = (_: number, frame: VideoFrameCallbackMetadata) => {
        paint.current(frame.mediaTime);
        next = source.requestVideoFrameCallback(watch);
      };
      next = source.requestVideoFrameCallback(watch);
      stop = () => source.cancelVideoFrameCallback(next);
    }
    return () => {
      stop();
      for (const e of events) source.removeEventListener(e, now);
    };
  }, [source, paint]);

  return source;
}

/**
 * The video, photo or GIF beside it, drawn with `steps` (its colour steps up to its last LUT, lib/lut.ts) in the same
 * place. `onDrawn`: whether it shows that; until then, or when the page can't read the picture, the plain one does.
 * `kept`: Motion blur, how much of a frame is still there a 30th of a second later (effects.ts `trailKept`), with `speed`,
 * the clip's own now. The trail builds up while it plays; a jump shows its one frame sharp.
 */
export function LutPicture({ steps, before, kept = 0, speed = 1, width, className, style, onDrawn }: { steps: LookStep[]; before?: string; kept?: number; speed?: number; width: number; className: string; style: CSSProperties; onDrawn: (shown: boolean) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [, setLoaded] = useState(0);
  const key = JSON.stringify([before, steps]);
  const ready = lutsLoaded(steps);
  const paint = useRef<(at?: number) => void>(() => {});
  const source = useShown(() => ref.current!.parentElement, paint);

  // Motion blur: the frame on its own before it's mixed in, and when the last one was (the video's seconds).
  const alone = useRef<HTMLCanvasElement>(null);
  const last = useRef<number | undefined>(undefined);
  paint.current = (at) => {
    const canvas = ref.current;
    if (!canvas || !source || !ready) return;
    const [w, h] = sizeOf(source);
    if (!w || !h) return;
    const k = Math.min(1, (width * window.devicePixelRatio) / w);
    const [cw, ch] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    const passed = at === undefined || last.current === undefined ? Infinity : Math.abs(at - last.current) / speed;
    last.current = at;
    const fresh = canvas.width !== cw || canvas.height !== ch || passed > 0.25;
    if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
    try {
      if (kept && !fresh) {
        const frame = (alone.current ??= document.createElement("canvas"));
        if (frame.width !== cw || frame.height !== ch) [frame.width, frame.height] = [cw, ch];
        drawSteps(frame, source, steps, before);
        mixIn(canvas, frame, 1 - kept ** (passed * 30), Boolean(before) || !(source instanceof HTMLVideoElement));
      } else drawSteps(canvas, source, steps, before);
      onDrawn(true);
    } catch {
      onDrawn(false);
    }
  };
  useLayoutEffect(() => paint.current(), [key, width, source, ready]);

  useEffect(() => {
    if (ready) return;
    let live = true;
    Promise.all(steps.map(([op]) => (isLut(op) ? loadLut(op) : undefined))).then(
      () => live && setLoaded((n) => n + 1),
      () => live && onDrawn(false),
    );
    return () => void (live = false);
    // `key` holds the steps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  return <canvas ref={ref} data-drawn className={className} style={style} aria-hidden="true" />;
}
