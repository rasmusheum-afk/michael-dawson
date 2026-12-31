#!/usr/bin/env node
// The local script, as Michael Dawson's (apps/web/serve.mjs) on a port of its own: serves the one-file app with the two isolation headers, and
// makes it installable and offline (docs/decisions.md, "Offline installed app").
//
// Usage: node apps/ledley/serve.mjs [path/to/king-ledley.html] [port] [--no-isolation] [--open]
// --no-isolation leaves the two headers and the service worker out, to test the
// message-transfer mode. --open opens the app in the browser once the script is serving, so it
// never opens on an older copy. Binds to 127.0.0.1 only.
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
const file = resolve(args[0] ?? resolve(here, "dist/king-ledley.html"));
const port = Number(args[1] ?? 4183);

const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export const SERVICE_WORKER = `// King Ledley's service worker, served by the local script.
const CACHE = "kl-app";
const ISOLATION = ${JSON.stringify(ISOLATION)};
const withIsolation = (r, offline = false) => {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(ISOLATION)) h.set(k, v);
  if (offline) h.set("Server-Timing", "kl-offline");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add("/")).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate" || new URL(e.request.url).pathname === "/start") return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const net = await fetch(e.request);
      if (net.ok) {
        // Kept while the page is handed over, never before: Chrome stops a page over 2 MB until both are read.
        e.waitUntil(cache.put("/", net.clone()).catch(() => {}));
        return withIsolation(net);
      }
    } catch {}
    // The kept copy is marked, so the page can say it is the offline copy and which build.
    const kept = await cache.match("/");
    if (kept) return withIsolation(kept, true);
    return new Response("King Ledley is not installed on this computer yet. Run the local script once, then open the app.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  })());
});
`;

/** What --open opens. The worker of builds 1 to 4 waited for its copy first, and Chrome then never shows
 *  an app over 2 MB. This page is small enough for it, puts this script's worker in its place, and goes on. */
const START = `<!doctype html><meta charset="utf-8"><title>King Ledley</title><body style="background:#1C1D22;color:#F1F3FB;font:16px system-ui"><script>
const go = () => location.replace("/");
(async () => {
  // Where an old worker kept this page as its copy.
  if (location.pathname !== "/start") return void (document.body.textContent = "Start King Ledley's script, then open this page again.");
  const r = await navigator.serviceWorker?.getRegistration();
  await r?.update();
  const next = r?.installing ?? r?.waiting;
  const over = () => ["activated", "redundant"].includes(next.state) && go();
  if (!next) return go();
  next.addEventListener("statechange", over);
  over();
})().catch(go);
</script>`;

// The Coda icon: a copy of ICON_SVG in src/brand.ts (brand.test.ts checks they match).
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="185" fill="#1C1D22"/><g transform="translate(302 218) scale(1.4)" fill="#E0B354" fill-rule="evenodd"><path d="M150 62C214 62 254 126 254 210C254 294 214 358 150 358C86 358 46 294 46 210C46 126 86 62 150 62ZM150 78C112 78 92 136 92 210C92 284 112 342 150 342C188 342 208 284 208 210C208 136 188 78 150 78Z"/><path d="M141 8H159V412H141ZM4 201H296V219H4Z"/></g></svg>`;

const MANIFEST = JSON.stringify({
  name: "King Ledley",
  short_name: "King Ledley",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#1C1D22",
  theme_color: "#1C1D22",
  icons: [{ src: "/icon.svg?v=coda1", sizes: "any", type: "image/svg+xml", purpose: "any" }],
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
  } else if (path === "/start") {
    send(res, 200, "text/html; charset=utf-8", START);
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
 * Another King Ledley script already holds the port (an old window left open, or an older
 * copy): stop it so this one, with its newer file, serves the app. Only a Node process running
 * serve.mjs is stopped; anything else on the port is left alone and reported.
 */
function stopOldScript() {
  if (process.platform === "win32") return stopOldScriptWindows();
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

/** The same on Windows: the process listening on the port, stopped only if it is Node running
 *  serve.mjs. */
function stopOldScriptWindows() {
  let stopped = false;
  try {
    const rows = execSync("netstat -ano -p tcp", { stdio: ["ignore", "pipe", "ignore"] }).toString().split(/\r?\n/);
    const pids = new Set();
    for (const row of rows) {
      const c = row.trim().split(/\s+/);
      if (c.length >= 5 && /LISTEN/i.test(c[3]) && c[1].endsWith(`:${port}`)) pids.add(Number(c[4]));
    }
    for (const pid of pids) {
      if (!pid || pid === process.pid) continue;
      const cmd = execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine"`, { stdio: ["ignore", "pipe", "ignore"] }).toString();
      if (/node/i.test(cmd) && /serve\.mjs/i.test(cmd)) {
        execSync(`taskkill /PID ${pid} /F`, { stdio: "ignore" });
        stopped = true;
      }
    }
  } catch {}
  return stopped;
}

/** Open the app in Chrome where it can be found, else the default browser. */
function openBrowser(url) {
  try {
    if (process.platform === "darwin") execSync(`open -a "Google Chrome" "${url}" || open "${url}"`, { stdio: "ignore", shell: "/bin/sh" });
    else if (process.platform === "win32") execSync(`start "" "${url}"`, { stdio: "ignore", shell: "cmd.exe" });
    else execSync(`xdg-open "${url}"`, { stdio: "ignore" });
  } catch {
    console.log(`Open ${url} in Chrome or Edge.`);
  }
}

let retried = false;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && !retried && stopOldScript()) {
    retried = true;
    console.log("An older King Ledley window was still running. It has been stopped; starting this one.");
    setTimeout(() => server.listen(port, "127.0.0.1"), 700);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`Another program already uses port ${port}. If an older King Ledley window is open, close it, then start this one again.`);
  } else console.error(`The local script could not start: ${err.message}`);
  process.exitCode = 1;
});

server.on("listening", () => {
  console.log(`Serving build ${buildOf(file)}. The Guide (H) shows the same build.`);
  console.log(`King Ledley is at http://127.0.0.1:${port}/${isolated ? "" : " (no isolation headers)"}. Open it in Chrome or Edge, then choose Install.`);
  if (process.argv.includes("--open")) openBrowser(`http://127.0.0.1:${port}/start`);
});
server.listen(port, "127.0.0.1");
