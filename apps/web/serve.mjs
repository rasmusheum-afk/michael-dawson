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
import { execSync } from "node:child_process";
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

// A gold segno on the plum background (owner's request, 2026-12-07).
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#271126"/><g fill="none" stroke="#E0C050" stroke-linecap="round"><path d="M326 168c-10-34-40-52-72-52-42 0-70 26-70 58 0 38 38 54 72 68 38 16 74 34 74 78 0 38-30 66-74 66-38 0-66-18-76-50" stroke-width="32"/><path d="M164 404 348 108" stroke-width="20"/></g><circle cx="158" cy="250" r="20" fill="#E0C050"/><circle cx="354" cy="262" r="20" fill="#E0C050"/></svg>`;

const MANIFEST = JSON.stringify({
  name: "Michael Dawson",
  short_name: "Michael Dawson",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#271126",
  theme_color: "#271126",
  icons: [{ src: "/icon.svg?v=segno", sizes: "any", type: "image/svg+xml", purpose: "any" }],
});

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...(isolated ? ISOLATION : {}), ...extra }).end(body);
}

const server = createServer((req, res) => {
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
});

/** The build name stamped into the app file, so the window says which version it serves. */
function buildOf(path) {
  try {
    return /<meta name="md-build" content="([^"]*)"/.exec(readFileSync(path, "utf8"))?.[1] ?? "unknown";
  } catch {
    return "missing";
  }
}

/**
 * Another Michael Dawson script already holds the port (an old window left open, or an older
 * copy): stop it so this one, with its newer file, serves the app. Only a Node process running
 * serve.mjs is stopped; anything else on the port is left alone and reported.
 */
function stopOldScript() {
  if (process.platform === "win32") return false;
  let stopped = false;
  try {
    const pids = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, { stdio: ["ignore", "pipe", "ignore"] }).toString().split(/\s+/).filter(Boolean);
    for (const pid of pids.map(Number)) {
      if (pid === process.pid) continue;
      const cmd = execSync(`ps -p ${pid} -o command=`, { stdio: ["ignore", "pipe", "ignore"] }).toString();
      if (/node/.test(cmd) && /serve\.mjs/.test(cmd)) {
        process.kill(pid, "SIGTERM");
        stopped = true;
      }
    }
  } catch {}
  return stopped;
}

let retried = false;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && !retried && stopOldScript()) {
    retried = true;
    console.log("An older Michael Dawson window was still running. It has been stopped; starting this one.");
    setTimeout(() => server.listen(port, "127.0.0.1"), 700);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`Another program already uses port ${port}. If an older Michael Dawson window is open, close it, then start this one again.`);
  } else console.error(`The local script could not start: ${err.message}`);
  process.exitCode = 1;
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving build ${buildOf(file)}. Check that the app shows the same build under its title.`);
  console.log(`Michael Dawson is at http://127.0.0.1:${port}/${isolated ? "" : " (no isolation headers)"}. Open it in Chrome or Edge, then choose Install.`);
});
