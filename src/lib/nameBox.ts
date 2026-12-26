// What last had the keyboard (`:focus-visible`), outside menus and text boxes; a press of the mouse forgets it.
let held: Element | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("focusin", (e) => {
    const el = e.target as Element;
    if (el.matches(":focus-visible") && !el.closest("input, textarea, .ctx-menu")) held = el;
  }, true);
  document.addEventListener("pointerdown", () => (held = null), true);
}

/**
 * A name box (Rename) closed by Enter or Escape: once it's gone, the keyboard goes back to what `to` finds. Not for the
 * mouse: Space would then press that instead of playing.
 */
export function backFromName(to: () => HTMLElement | null | undefined) {
  if (held) requestAnimationFrame(() => document.activeElement === document.body && to()?.focus({ preventScroll: true }));
}
