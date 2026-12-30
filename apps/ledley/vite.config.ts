import { execSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { contentSecurityPolicy } from "../web/csp.ts";
import { ICON_DATA_URL } from "./src/brand.ts";

const FILE = "king-ledley.html";

/** One file, as Michael Dawson is delivered, with the build's name and the icon inside. */
function oneFile(): Plugin {
  let commit = "local";
  try {
    commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {}
  const t = new Date().toISOString();
  return {
    name: "kl-one-file",
    enforce: "post",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { name: "md-build", content: `${commit} ${t.slice(0, 10)} ${t.slice(11, 16)} UTC` }, injectTo: "head-prepend" },
      { tag: "link", attrs: { rel: "icon", type: "image/svg+xml", href: ICON_DATA_URL }, injectTo: "head" },
    ],
    generateBundle(_opts, bundle) {
      const html = bundle["index.html"];
      if (html) html.fileName = FILE;
    },
  };
}

export default defineConfig({
  plugins: [react(), viteSingleFile(), oneFile(), contentSecurityPolicy(FILE)],
  build: { outDir: "dist", emptyOutDir: true },
});
