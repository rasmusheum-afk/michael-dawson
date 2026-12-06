// The strict content security policy (draft p. 2; build prompt §4): only inline code whose
// hash is listed, blob workers and the worklet, WebAssembly, and no outgoing connections.
// Runs after vite-plugin-singlefile has inlined everything, and hashes the final text.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const sha = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

export function policyFor(html: string): string {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1] ?? ""));
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => sha(m[1] ?? ""));
  return [
    "default-src 'none'",
    // blob: is for the AudioWorklet module, which addModule loads under script-src
    // (logged in docs/spec/gaps.md). 'wasm-unsafe-eval' allows compiling the engine.
    `script-src ${scripts.join(" ")} 'wasm-unsafe-eval' blob:`,
    // 'self' is the service worker that the local script serves (offline install).
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `style-src ${styles.join(" ")}`,
    "img-src 'self' data: blob:",
    "font-src data:",
    "media-src blob:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

export function insertPolicy(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policyFor(html)}">`;
  return html.replace(/<head>/, `<head>\n    ${meta}`);
}

export function contentSecurityPolicy(fileName: string): Plugin {
  return {
    name: "md-csp",
    apply: "build",
    writeBundle(opts) {
      const path = join(opts.dir ?? "dist", fileName);
      writeFileSync(path, insertPolicy(readFileSync(path, "utf8")));
    },
  };
}
