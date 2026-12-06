#!/usr/bin/env node
// The local script (draft p. 2): serves the one-file app with the two isolation headers, and
// makes it installable and offline (docs/decisions.md, "Offline installed app").
//
// Usage: node apps/web/serve.mjs [path/to/michael-dawson.html] [port] [--no-isolation]
// --no-isolation leaves the two headers and the service worker out, to test the
// message-transfer mode. Binds to 127.0.0.1 only.
//
// The app stays one HTML file. The service worker, the manifest and the icon live in this
// script as text, because the script is already part of the install (p. 2). The service
// worker keeps a copy of the app and re-serves it with the isolation headers when the script
// is not running, so shared memory and the worklet still work offline. Running the script
// with a new file updates the app: navigation is network-first.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const isolated = !process.argv.includes("--no-isolation");
const file = resolve(args[0] ?? resolve(here, "dist/michael-dawson.html"));
const port = Number(args[1] ?? 4173);

const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export const SERVICE_WORKER = `// Michael Dawson's service worker, served by the local script.
const CACHE = "md-app";
const ISOLATION = ${JSON.stringify(ISOLATION)};
const withIsolation = (r) => {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(ISOLATION)) h.set(k, v);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add("/")).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const net = await fetch(e.request);
      if (net.ok) {
        await cache.put("/", net.clone());
        return withIsolation(net);
      }
    } catch {}
    const kept = await cache.match("/");
    if (kept) return withIsolation(kept);
    return new Response("Michael Dawson is not installed on this computer yet. Run the local script once, then open the app.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  })());
});
`;

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#271126"/><ellipse cx="256" cy="270" rx="120" ry="160" fill="#F5EEF4"/><path d="M146 230h220M140 300h232" stroke="#F07CBA" stroke-width="22"/><path d="M140 300h232" stroke="#3FD1B0" stroke-width="22"/></svg>`;

const MANIFEST = JSON.stringify({
  name: "Michael Dawson",
  short_name: "Michael Dawson",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#271126",
  theme_color: "#271126",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
});

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...(isolated ? ISOLATION : {}), ...extra }).end(body);
}

createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  if (path === "/" || path === "/index.html") {
    let body;
    try {
      body = readFileSync(file);
    } catch {
      send(res, 500, "text/plain; charset=utf-8", `Could not read ${file}. Run "pnpm build" first.`);
      return;
    }
    send(res, 200, "text/html; charset=utf-8", body);
  } else if (path === "/sw.js" && isolated) {
    send(res, 200, "text/javascript; charset=utf-8", SERVICE_WORKER);
  } else if (path === "/manifest.webmanifest") {
    send(res, 200, "application/manifest+json", MANIFEST);
  } else if (path === "/icon.svg" || path === "/favicon.ico") {
    send(res, 200, "image/svg+xml", ICON, { "Cross-Origin-Resource-Policy": "same-origin" });
  } else {
    send(res, 404, "text/plain; charset=utf-8", "Not found");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Michael Dawson is at http://127.0.0.1:${port}/${isolated ? "" : " (no isolation headers)"}. Open it in Chrome or Edge, then choose Install.`);
});
