import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { execSync } from "node:child_process";
import { contentSecurityPolicy } from "./csp.ts";
import { ICON_DATA_URL } from "./src/brand.ts";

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

/** The build's name: the commit and the time it was built, so the owner can tell versions apart. */
function buildName(): string {
  let commit = "local";
  try {
    commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    if (execSync("git status --porcelain", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim()) commit += "+";
  } catch {}
  const t = new Date().toISOString();
  return `${commit} ${t.slice(0, 10)} ${t.slice(11, 16)} UTC`;
}

/** Writes the build's name into the page as <meta name="md-build">; the app and the script read it. */
function buildStamp(): Plugin {
  const name = buildName();
  return {
    name: "md-build-stamp",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { name: "md-build", content: name }, injectTo: "head-prepend" },
      // The favicon is inlined, so it shows even when the file is opened straight from disk.
      { tag: "link", attrs: { rel: "icon", type: "image/svg+xml", href: ICON_DATA_URL }, injectTo: "head" },
    ],
  };
}

export default defineConfig({
  plugins: [react(), buildStamp(), viteSingleFile(), renameToAppFile(), contentSecurityPolicy("michael-dawson.html")],
  server: { headers: ISOLATION_HEADERS },
  preview: { headers: ISOLATION_HEADERS },
  build: { outDir: "dist", emptyOutDir: true },
});
