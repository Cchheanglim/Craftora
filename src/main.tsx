import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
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

// A touchpad pinch (it arrives as Ctrl + wheel) or Ctrl + wheel never zooms the whole window; the timeline zooms itself.
window.addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });

// No picture, link or text is ever dragged out of the app itself: the window's drop handler (drop.rs) took a dragged
// project card for a picture from a browser ("Drop to import into Media"). The app's own drags use the pointer events.
window.addEventListener("dragstart", (e) => e.preventDefault());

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
