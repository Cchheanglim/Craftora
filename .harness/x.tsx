import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "../src/styles/tokens.css";
import "../src/styles/base.css";
import "../src/styles/controls.css";
import "../src/styles/themes.css";
import { applyTheme, savedTheme } from "../src/lib/theme";
import { Transcript } from "../src/components/Transcript";
import { emptyProject } from "../src/project/model";
applyTheme(savedTheme());
const noop = () => {};
createRoot(document.getElementById("root")!).render(
  <div style={{ display: "flex", gap: 24, padding: 16, alignItems: "flex-start" }}>
    {[300, 350, 520].map((w) => (
      <div key={w} style={{ width: w, height: 520, display: "flex", border: "1px dashed #555" }}>
        <Transcript project={emptyProject()} api={{} as never} time={0} seek={noop} onMakeCaptions={noop} onOpenCaptions={noop} />
      </div>
    ))}
  </div>,
);
