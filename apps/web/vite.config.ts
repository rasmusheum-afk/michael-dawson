import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { contentSecurityPolicy } from "./csp.ts";

// The isolation headers that unlock SharedArrayBuffer (docs/spec/systems/architecture.md).
export const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
} as const;

/** The release build writes exactly one file, dist/michael-dawson.html. */
function renameToAppFile(): Plugin {
  return {
    name: "md-app-file",
    enforce: "post",
    generateBundle(_opts, bundle) {
      const html = bundle["index.html"];
      if (html) html.fileName = "michael-dawson.html";
    },
  };
}

export default defineConfig({
  plugins: [react(), viteSingleFile(), renameToAppFile(), contentSecurityPolicy("michael-dawson.html")],
  server: { headers: ISOLATION_HEADERS },
  preview: { headers: ISOLATION_HEADERS },
  build: { outDir: "dist", emptyOutDir: true },
});
