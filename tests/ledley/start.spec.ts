// The local script and its worker, which keeps a copy of the app for when the script is not running.
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

/** As in builds 1 to 4: it answers only once its copy is kept. Chrome then never shows an app over 2 MB,
 *  unless the worker happened to be awake. */
const OLD = `
self.addEventListener("install", (e) => e.waitUntil(caches.open("kl-app").then((c) => c.add("/")).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate") e.respondWith((async () => {
    const net = await fetch(e.request);
    await (await caches.open("kl-app")).put("/", net.clone());
    return net;
  })());
});`;

test("the app opens when an old worker is still installed, when its own has slept, and without the script", async ({ page, context }) => {
  let old = true;
  const script = createServer((q, r) => {
    if (q.url === "/sw.js" && old) return void r.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end(OLD);
    request({ host: "127.0.0.1", port: 4183, path: q.url }, (a) => a.pipe(r.writeHead(a.statusCode!, a.headers))).on("error", () => r.destroy()).end();
  });
  await new Promise<void>((done) => script.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${(script.address() as AddressInfo).port}`;
  const opens = async (path: string) => {
    await page.goto(at + path, { timeout: 15_000 });
    await expect(page).toHaveURL(`${at}/`);
    await expect(page.getByRole("navigation", { name: "Rooms" })).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  };
  /** As the browser does after half a minute. */
  const sleep = async () => {
    await page.goto("about:blank");
    const cdp = await context.newCDPSession(page);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await cdp.detach();
  };

  await opens("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  old = false;
  await sleep();
  await opens("/start");
  await sleep();
  await opens("/");
  await sleep();
  await new Promise<void>((done) => {
    script.close(() => done());
    script.closeAllConnections();
  });
  await opens("/");
});
