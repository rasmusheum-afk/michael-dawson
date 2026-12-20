#!/usr/bin/env node
// The local script (draft p. 2): serves the one-file app with the two isolation headers, and
// makes it installable and offline (docs/decisions.md, "Offline installed app").
//
// Usage: node apps/web/serve.mjs [path/to/michael-dawson.html] [port] [--no-isolation] [--open]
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
const file = resolve(args[0] ?? resolve(here, "dist/michael-dawson.html"));
const port = Number(args[1] ?? 4173);

const ISOLATION = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export const SERVICE_WORKER = `// Michael Dawson's service worker, served by the local script.
const CACHE = "md-app";
const ISOLATION = ${JSON.stringify(ISOLATION)};
const withIsolation = (r, offline = false) => {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(ISOLATION)) h.set(k, v);
  if (offline) h.set("Server-Timing", "md-offline");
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
    // The kept copy is marked, so the page can say it is the offline copy and which build.
    const kept = await cache.match("/");
    if (kept) return withIsolation(kept, true);
    return new Response("Michael Dawson is not installed on this computer yet. Run the local script once, then open the app.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  })());
});
`;

// The Dal Segno icon: a copy of ICON_SVG in src/brand.ts (brand.test.ts checks they match).
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="185" fill="#271126"/><path transform="translate(313.9 219.8) scale(1.176)" fill="#E0B354" fill-rule="evenodd" d="M18.8 474.8C19.9 473.0 40.8 436.2 65.3 393.0C89.8 349.8 115.9 304.0 123.4 291.1C130.9 278.2 137.0 267.6 137.0 267.4C137.0 267.3 129.0 262.1 119.2 256.0C68.2 223.9 42.2 197.5 26.8 161.8C7.8 117.7 18.1 68.4 52.8 37.7C66.8 25.2 82.6 19.8 105.0 19.8C112.2 19.8 120.5 20.5 124.6 21.3C162.2 29.2 189.6 62.6 191.7 103.0C192.6 120.0 188.6 132.5 179.6 140.8C173.6 146.3 169.0 147.5 153.5 147.5C138.4 147.5 135.5 146.5 127.9 138.3C112.8 122.2 110.3 99.4 121.3 78.7C124.1 73.3 126.1 71.2 135.5 63.6L138.4 61.2L136.6 57.1C134.2 51.9 126.4 44.5 120.5 42.0C101.0 33.6 83.5 40.3 73.6 60.0C60.5 86.2 78.1 134.4 113.4 169.5C126.7 182.7 155.6 204.8 164.2 208.5L167.9 210.0L171.2 204.2C173.1 201.1 197.7 158.1 225.9 108.8L277.3 19.0L298.7 19.0L320.1 19.0L318.9 21.3C316.0 26.7 227.7 182.0 214.7 204.5C206.7 218.2 200.4 229.8 200.6 230.1C200.8 230.4 208.4 235.4 217.6 241.1C241.6 256.2 257.4 268.4 274.9 285.5C297.3 307.4 303.1 315.6 310.8 336.1C317.6 354.0 319.4 363.3 319.4 380.5C319.4 406.3 313.7 424.1 299.3 443.5C281.7 467.2 257.7 478.8 228.5 477.7C213.4 477.2 207.0 475.7 194.5 469.6C164.9 455.4 145.9 426.2 144.3 392.0C143.2 370.2 152.0 353.7 166.9 349.3C173.8 347.3 192.6 347.9 198.1 350.2C211.0 355.8 221.2 373.7 221.3 391.0C221.4 408.9 215.3 421.0 200.3 432.7L197.5 434.9L199.9 439.5C205.7 450.5 217.7 457.3 231.5 457.4C252.1 457.6 266.0 440.2 266.0 414.4C266.0 384.5 244.2 346.4 209.9 316.6C195.4 303.9 172.8 288.0 169.5 288.0C169.0 288.0 166.1 292.2 163.1 297.3C149.5 320.6 124.9 363.7 99.0 409.5C83.5 437.0 68.3 463.7 65.4 468.8L59.9 478.0L38.4 478.0L16.8 478.0L18.8 474.8ZM66.8 315.6C53.1 310.6 47.6 297.5 53.9 285.2C57.9 277.5 64.2 274.0 74.3 274.0C89.4 274.0 98.7 291.3 91.4 305.8C86.6 315.5 76.8 319.4 66.8 315.6ZM258.5 223.2C244.4 216.6 242.4 195.8 255.0 187.2C265.9 179.8 279.8 182.9 285.7 193.9C289.7 201.5 288.4 212.8 282.7 218.8C277.7 224.2 265.4 226.4 258.5 223.2Z"/></svg>`;

const MANIFEST = JSON.stringify({
  name: "Michael Dawson",
  short_name: "Michael Dawson",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#271126",
  theme_color: "#271126",
  icons: [{ src: "/icon.svg?v=segno2", sizes: "any", type: "image/svg+xml", purpose: "any" }],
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
    console.log("An older Michael Dawson window was still running. It has been stopped; starting this one.");
    setTimeout(() => server.listen(port, "127.0.0.1"), 700);
    return;
  }
  if (err.code === "EADDRINUSE") {
    console.error(`Another program already uses port ${port}. If an older Michael Dawson window is open, close it, then start this one again.`);
  } else console.error(`The local script could not start: ${err.message}`);
  process.exitCode = 1;
});

server.on("listening", () => {
  console.log(`Serving build ${buildOf(file)}. Settings › About in the app shows the same build.`);
  console.log(`Michael Dawson is at http://127.0.0.1:${port}/${isolated ? "" : " (no isolation headers)"}. Open it in Chrome or Edge, then choose Install.`);
  if (process.argv.includes("--open")) openBrowser(`http://127.0.0.1:${port}/`);
});
server.listen(port, "127.0.0.1");
