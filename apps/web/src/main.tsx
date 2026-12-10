import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@md/ui";
import { unsupportedReason } from "./browser.ts";
import { Spike } from "./spike/Spike.tsx";
import { Recording } from "./spike/Recording.tsx";
import { registerOffline } from "./offline.ts";
import { BUILD } from "./build.ts";
import { Studio } from "./Studio.tsx";
import { Session } from "./session/session.ts";
import "./fonts.css";
import "./tokens.css";
import "./desk.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page is missing its root element.");
const unsupported = unsupportedReason(window as { showDirectoryPicker?: unknown });
// The Phase 1 and 2 spikes stay reachable at ?spike for their tests and the owner's checks.
if (new URLSearchParams(location.search).has("spike") || unsupported) {
  createRoot(root).render(
    <StrictMode>
      <App unsupported={unsupported} isolated={self.crossOriginIsolated} build={BUILD}>
        <Spike />
        <Recording />
      </App>
    </StrictMode>,
  );
} else {
  void Session.start().then((session) => {
    (window as unknown as { mdSession?: Session }).mdSession = session; // for browser tests
    createRoot(root).render(
      <StrictMode>
        <Studio session={session} build={BUILD} isolated={self.crossOriginIsolated} />
      </StrictMode>,
    );
  });
}

registerOffline();
