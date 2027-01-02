/** The Image editor's rulers (and soon its guides and grid): numbers worked out apart from the drawing. */

/** One set of a ruler's ticks: every so many picture pixels, how long (share of the ruler) and how clearly they and their numbers show. */
export interface RulerTicks {
  every: number;
  length: number;
  tick: number;
  number: number;
}

const share = (v: number, from: number, to: number) => Math.min(1, Math.max(0, (v - from) / (to - from)));

/**
 * The rulers' ticks for `screenPerPixel` screen pixels per picture pixel, widest apart first: every 1, 5, 10, 50, 100…
 * picture pixels. Each set holds the one before it and goes only by its own distance on screen, so zooming in lets new
 * ticks grow and their numbers fade in between the ones there, and nothing jumps.
 */
export function rulerTicks(screenPerPixel: number): RulerTicks[] {
  const sets: RulerTicks[] = [];
  for (let every = 1, five = true; ; every *= five ? 5 : 2, five = !five) {
    const gap = every * Math.max(screenPerPixel, 1e-6);
    // A number of five digits needs 30 px.
    if (gap > 4) sets.unshift({ every, length: 0.25 + 0.25 * share(gap, 5, 30) + 0.5 * share(gap, 30, 44), tick: share(gap, 4, 8), number: share(gap, 30, 44) });
    if (sets[0]?.number === 1) return sets;
  }
}

/** A place a dragged box can snap to along an axis: its start `at` there, lined up on the line at `line`. */
export interface Snap {
  at: number;
  line: number;
}

/**
 * Where a box `size` screen pixels long can sit along an axis to snap (screen pixels from the picture's start, `free`
 * = picture length - size): its edges and middle on the picture's, and its start, middle or end on each of `lines`
 * (guides, other layers' edges and middles).
 */
export function snapTargets(free: number, size: number, lines: number[]): Snap[] {
  const length = free + size;
  return [
    { at: 0, line: 0 },
    { at: free / 2, line: length / 2 },
    { at: free, line: length },
    ...lines.flatMap((line) => [line, line - size / 2, line - size].map((at) => ({ at, line }))),
  ];
}

/** The snap nearest to `offset` within `reach`, if any. */
export const nearestSnap = (offset: number, snaps: Snap[], reach: number): Snap | undefined =>
  snaps.filter((s) => Math.abs(offset - s.at) < reach).sort((a, b) => Math.abs(offset - a.at) - Math.abs(offset - b.at))[0];

/** View > Grid: a line every `every` picture pixels, split into `parts` by fainter ones. */
export const GRID = { every: 100, parts: 4 };

/** The grid's lines along a side `size` picture pixels long, every `step` pixels from 0 (the snapping places). */
export const gridLines = (size: number, step = GRID.every / GRID.parts) =>
  Array.from({ length: Math.floor(size / step) + 1 }, (_, i) => i * step);
