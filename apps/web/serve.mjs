#!/usr/bin/env node
// The local script (draft p. 2): serves the one-file app with the two isolation headers.
// Usage: node apps/web/serve.mjs [path/to/michael-dawson.html] [port]
// Binds to 127.0.0.1 only. Phase 1 adds install and offline handling.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(process.argv[2] ?? resolve(here, "dist/michael-dawson.html"));
const port = Number(process.argv[3] ?? 4173);

createServer((req, res) => {
  if (req.url !== "/" && req.url !== "/index.html") {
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
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cache-Control": "no-store",
  }).end(body);
}).listen(port, "127.0.0.1", () => {
  console.log(`Michael Dawson is at http://127.0.0.1:${port}/ . Open it in Chrome or Edge.`);
});
