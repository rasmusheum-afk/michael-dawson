#!/usr/bin/env node
// The local script (draft p. 2): serves the one-file app with the two isolation headers.
// Usage: node apps/web/serve.mjs [path/to/michael-dawson.html] [port] [--no-isolation]
// --no-isolation leaves the two headers out, to test the message-transfer mode.
// Binds to 127.0.0.1 only. Phase 1 adds install and offline handling.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const isolated = !process.argv.includes("--no-isolation");
const file = resolve(args[0] ?? resolve(here, "dist/michael-dawson.html"));
const port = Number(args[1] ?? 4173);

createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  if (path !== "/" && path !== "/index.html") {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    return;
  }
  let body;
  try {
    body = readFileSync(file);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain" }).end(`Could not read ${file}. Run "pnpm build" first.`);
    return;
  }
  const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (isolated) {
    headers["Cross-Origin-Opener-Policy"] = "same-origin";
    headers["Cross-Origin-Embedder-Policy"] = "require-corp";
  }
  res.writeHead(200, headers).end(body);
}).listen(port, "127.0.0.1", () => {
  console.log(`Michael Dawson is at http://127.0.0.1:${port}/${isolated ? "" : " (no isolation headers)"}. Open it in Chrome or Edge.`);
});
