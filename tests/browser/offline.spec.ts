import { expect, test } from "@playwright/test";

// Phase 1 risk spike (game plan, "The offline app, the headers and the one-file promise"):
// install from the local script, go offline, and check isolation and the worklet still work.
test("after one visit the app opens offline, isolated, and still renders and plays", async ({ page, context }) => {
  const trouble: string[] = [];
  page.on("pageerror", (e) => trouble.push(e.message));
  page.on("console", (m) => {
    if (/Content Security Policy|Refused/.test(m.text())) trouble.push(m.text());
  });

  await page.goto("http://127.0.0.1:4173/?spike&seconds=3");
  await page.evaluate(() => navigator.serviceWorker.ready);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state)).toBe("activated");

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("message")).toHaveText(/Engine 1 ready/);
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);

  await page.getByRole("button", { name: "Delete cache" }).click();
  await page.getByRole("button", { name: "Render" }).click();
  await expect(page.getByTestId("hash")).toHaveText("9c7604b34e946e2e");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByTestId("playback")).toHaveText("ended", { timeout: 20_000 });
  await expect(page.getByTestId("underruns")).toHaveText("0");
  expect(trouble).toEqual([]);
});

test("the app offers what Chrome needs to install it", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/");
  // Fetched from the test, because the app's own policy forbids it any connection.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  const manifest = await (await page.request.get("http://127.0.0.1:4173/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ name: "Michael Dawson", start_url: "/", display: "standalone" });
  expect(manifest.icons[0].src).toBe("/icon.svg?v=segno2");
  expect((await page.request.get("http://127.0.0.1:4173/icon.svg")).ok()).toBe(true);
});

test("the offline copy says it is one, and which build, so an old build is never taken for the new", async ({ page, context }) => {
  await page.goto("http://127.0.0.1:4173/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 8000 }).catch(() => undefined);
  await expect(page.getByTestId("status")).not.toContainText("offline copy");
  const build = await page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name="md-build"]')!.content);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("status")).toContainText(`This is the offline copy, build ${build}. The local script is not running`, { timeout: 10_000 });
});
