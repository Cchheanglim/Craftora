import { useEffect, useRef } from "react";

/** How often the glow moves on, a fifth of the way to the video's colours, and how many of those between two looks at it.
 *  Not a CSS transition: that never came to an end while a video played, and painted the whole window again for every
 *  frame of the screen. */
const EVERY_MS = 125;
const LOOK_EVERY = 4;

/**
 * The glass themes' glow (styles/themes.css): the colours of the video in the preview, blurred
 * behind the panels. Twice a second, if it has moved, the picture is shrunk to 12×6 pixels; its
 * left, middle and right thirds each give one colour, and the glow eases to them.
 */
export function Ambient({ active }: { active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const glows = [1, 2, 3].map((n) => `--glow-${n}`);
    const style = getComputedStyle(ref.current!);
    const shown = glows.map((name) => style.getPropertyValue(name).trim().split(" ").map(Number));
    let to = shown.map((colour) => [...colour]);
    const ease = () =>
      glows.forEach((name, n) => {
        const before = shown[n].map(Math.round).join(" ");
        shown[n] = shown[n].map((from, i) => from + (to[n][i] - from) / 5);
        const after = shown[n].map(Math.round).join(" ");
        if (after !== before) ref.current?.style.setProperty(name, after);
      });
    let ticks = 0;
    let seen = "";
    const timer = window.setInterval(async () => {
      ease();
      if (ticks++ % LOOK_EVERY) return;
      const video = [...document.querySelectorAll<HTMLVideoElement>(".preview__stage video")].find(
        (v) => v.readyState >= 2 && v.videoWidth > 0,
      );
      if (!video || !ref.current) return;
      const at = `${video.currentSrc} ${video.currentTime}`;
      if (at === seen) return;
      seen = at;
      try {
        // Shrunk by the browser, away from the page: drawing the 1080p frame here blocked it ~23 ms each time.
        const small = await createImageBitmap(video, { resizeWidth: 12, resizeHeight: 6, resizeQuality: "low" });
        // A new canvas each time: one picture the page may not read would block every later one.
        const canvas = document.createElement("canvas");
        canvas.width = 12;
        canvas.height = 6;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(small, 0, 0);
        small.close();
        if (!ref.current) return;
        const { data } = context.getImageData(0, 0, 12, 6);
        // Middle third → the big glow at the top, right → right, left → bottom left.
        to = [4, 8, 0].map((from) => {
          let r = 0;
          let g = 0;
          let b = 0;
          for (let y = 0; y < 6; y++) {
            for (let x = from; x < from + 4; x++) {
              const i = (y * 12 + x) * 4;
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
            }
          }
          // Dark scenes still glow a little, in their own colour.
          const top = Math.max(r, g, b) / 24;
          const lift = top > 0 ? Math.min(3, Math.max(1, 150 / top)) : 1;
          const channel = (sum: number) => Math.min(255, Math.round((sum / 24) * lift));
          return [channel(r), channel(g), channel(b)];
        });
      } catch {
        // A picture this page may not read (a site's own address): the glow keeps its colours.
      }
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [active]);

  return (
    <div ref={ref} className="ambient" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  );
}
