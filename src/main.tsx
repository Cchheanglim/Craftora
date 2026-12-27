import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/controls.css";
import "./styles/themes.css";
import { applyTheme, savedTheme } from "./lib/theme";
import { loadStored } from "./lib/stored";
import { showMotion } from "./lib/preferences";
import { loadLists } from "./lib/storage";
import App from "./App";
import { CrashGuard } from "./components/CrashGuard";
// Last: the look wins over every part's own styles.
import "./styles/looks.css";

// A touchpad pinch (it arrives as Ctrl + wheel) or Ctrl + wheel never zooms the whole window; the timeline zooms itself.
window.addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });

// No picture, link or text is ever dragged out of the app itself: the window's drop handler (drop.rs) took a dragged
// project card for a picture from a browser ("Drop to import into Media"). The app's own drags use the pointer events.
window.addEventListener("dragstart", (e) => e.preventDefault());

// A closed window gives the keyboard back to what had it before. The browser does this for close(), but ours are taken off
// the page while open, which left it nowhere. Watched only while one is open. Not to a button the mouse pressed: Space would
// press it again instead of playing.
document.addEventListener(
  "beforetoggle",
  (e) => {
    const box = e.target;
    const before = document.querySelector<HTMLElement>(":focus-visible");
    if (!(box instanceof HTMLDialogElement) || (e as ToggleEvent).newState !== "open" || !before) return;
    const watch = new MutationObserver(() => {
      if (box.isConnected) return;
      watch.disconnect();
      if (document.activeElement === document.body && before.isConnected) before.focus({ preventScroll: true });
    });
    watch.observe(document.body, { childList: true, subtree: true });
  },
  true,
);

// The remembered choices (settings.json) and lists before anything reads them, and the look before the first paint, so
// a glass theme doesn't flash the classic colours at startup.
void Promise.all([loadStored(), loadLists()]).then(() => {
  applyTheme(savedTheme());
  showMotion();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <CrashGuard place="app">
        <App />
      </CrashGuard>
    </React.StrictMode>,
  );
});
