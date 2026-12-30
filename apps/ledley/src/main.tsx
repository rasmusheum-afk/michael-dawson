import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../web/src/fonts.css";
import "./app.css";
import { App } from "./view/App.tsx";
import { sound, store } from "./view/kit.tsx";

const root = createRoot(document.getElementById("root")!);
if (!("showDirectoryPicker" in window)) {
  root.render(<main className="empty"><p className="big">King Ledley needs Chrome or Edge</p><p>It reads recordings where they are and writes stems into a folder you choose, which only those browsers allow. {location.protocol === "file:" ? "Start it with its script, not by opening the file." : ""}</p></main>);
} else {
  // For the browser tests.
  Object.assign(window, { klStore: store, klSound: sound });
  void store.start().then(() => root.render(<StrictMode><App /></StrictMode>), (e: unknown) => root.render(<main className="empty"><p className="big">King Ledley could not start</p><p>{String(e)}</p></main>));
}
if ("serviceWorker" in navigator && import.meta.env.PROD && location.protocol.startsWith("http")) void navigator.serviceWorker.register("/sw.js").catch(() => {});
