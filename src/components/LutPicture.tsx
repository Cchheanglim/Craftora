import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { drawSteps, loadLut, lutsLoaded } from "../lib/lut";
import { isLut, type LookStep } from "../project/effects";

type Shown = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

const sizeOf = (el: Shown) =>
  el instanceof HTMLVideoElement ? [el.readyState >= 2 ? el.videoWidth : 0, el.videoHeight] : el instanceof HTMLImageElement ? [el.naturalWidth, el.naturalHeight] : [el.width, el.height];

/**
 * The video, photo or GIF beside it, drawn with `steps` (its colour steps up to its last LUT, lib/lut.ts) in the same
 * place. `onDrawn`: whether it shows that; until then, or when the page can't read the picture, the plain one does.
 */
export function LutPicture({ steps, before, width, time, className, style, onDrawn }: { steps: LookStep[]; before?: string; width: number; time: number; className: string; style: CSSProperties; onDrawn: (shown: boolean) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<Shown | null>(null);
  const [, setLoaded] = useState(0);
  const key = JSON.stringify([before, steps]);
  const ready = lutsLoaded(steps);

  // The last one there: a video's poster comes before it, and a video that failed comes back as another element.
  useLayoutEffect(() => {
    setSource([...ref.current!.parentElement!.querySelectorAll<Shown>("video, img, canvas")].filter((el) => el !== ref.current).pop() ?? null);
  });

  const paint = useRef(() => {});
  paint.current = () => {
    const canvas = ref.current;
    if (!canvas || !source || !ready) return;
    const [w, h] = sizeOf(source);
    if (!w || !h) return;
    const k = Math.min(1, (width * window.devicePixelRatio) / w);
    const [cw, ch] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
    try {
      drawSteps(canvas, source, steps, before);
      onDrawn(true);
    } catch {
      onDrawn(false);
    }
  };
  // A GIF's canvas changes with the time; a video says when it has a new frame, a photo when it's in.
  useLayoutEffect(() => paint.current(), [key, width, source, ready, source instanceof HTMLCanvasElement ? time : 0]);
  useEffect(() => {
    if (!source || source instanceof HTMLCanvasElement) return;
    const now = () => paint.current();
    source.addEventListener(source instanceof HTMLVideoElement ? "loadeddata" : "load", now);
    let stop = () => {};
    if (source instanceof HTMLVideoElement) {
      let next = 0;
      const watch = () => {
        now();
        next = source.requestVideoFrameCallback(watch);
      };
      next = source.requestVideoFrameCallback(watch);
      stop = () => source.cancelVideoFrameCallback(next);
    }
    return () => {
      stop();
      source.removeEventListener("loadeddata", now);
      source.removeEventListener("load", now);
    };
  }, [source]);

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

  return <canvas ref={ref} className={className} style={style} aria-hidden="true" />;
}
