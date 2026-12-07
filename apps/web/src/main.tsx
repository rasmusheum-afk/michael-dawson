import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@md/ui";
import { unsupportedReason } from "./browser.ts";
import { Spike } from "./spike/Spike.tsx";
import { Recording } from "./spike/Recording.tsx";
import { registerOffline } from "./offline.ts";
import { BUILD } from "./build.ts";
import "./tokens.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page is missing its root element.");
createRoot(root).render(
  <StrictMode>
    <App unsupported={unsupportedReason(window as { showDirectoryPicker?: unknown })} isolated={self.crossOriginIsolated} build={BUILD}>
      <Spike />
      <Recording />
    </App>
  </StrictMode>,
);

registerOffline();
