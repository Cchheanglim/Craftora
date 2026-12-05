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

/**
 * Where a box `size` screen pixels long can sit along an axis to snap: the picture's edges and middle, and its left
 * (top) edge, middle or right (bottom) edge on each guide (`lines` in picture pixels, `scale` screen px per pixel).
 */
export function snapTargets(free: number, size: number, lines: number[], scale: number): number[] {
  return [0, free / 2, free, ...lines.flatMap((g) => [g * scale, g * scale - size / 2, g * scale - size])];
}
