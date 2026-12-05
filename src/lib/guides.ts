/** The Image editor's rulers (and soon its guides and grid): numbers worked out apart from the drawing. */

/**
 * The rulers' spacing for `screenPerPixel` screen pixels per picture pixel: numbered ticks every `major` picture pixels
 * (1, 2 or 5 × a power of ten, at least `minGap` screen pixels apart) and small ticks every `minor`.
 */
export function rulerStep(screenPerPixel: number, minGap = 56): { major: number; minor: number } {
  const want = minGap / Math.max(screenPerPixel, 1e-6);
  const power = 10 ** Math.floor(Math.log10(want));
  const major = [1, 2, 5, 10].map((m) => m * power).find((m) => m >= want - 1e-9)!;
  // Ten small ticks when they're far enough apart, else five, else two.
  const minor = [10, 5, 2].map((n) => major / n).find((m) => m * screenPerPixel >= 5) ?? major;
  return { major, minor };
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
