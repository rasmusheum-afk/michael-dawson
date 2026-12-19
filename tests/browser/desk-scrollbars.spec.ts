import { expect, test } from "@playwright/test";

// The Desk's one baseline where scroll bars take room in the page (classic scroll bars, as on
// Windows or with "always show" on macOS): the channels' sideways bar takes height from their
// strips, so the master and the right side leave the same room (docs/spec/rooms/desk.md; the
// browser review of the Desk after its artifact).
//
// Headless Chromium hides scroll bars, and the app's style policy refuses an injected style: this
// file draws the bars anyway. Launch options force a worker of their own, so it is a file of its own.
test.use({
  bypassCSP: true,
  launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], ignoreDefaultArgs: ["--hide-scrollbars"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) },
});

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Desk" }).click();
  await expect(page.getByRole("tabpanel", { name: "The Desk" })).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
});

test("one baseline with classic scroll bars: the master and the right side leave the room the channels' bar takes", async ({ page }) => {
  await page.addStyleTag({ content: ".md-desk-chans::-webkit-scrollbar { height: 17px; background: #000; } .md-desk-chans::-webkit-scrollbar-thumb { background: #888; }" });
  for (let i = 0; i < 10; i++) await page.getByRole("button", { name: "New channel" }).click();
  // The + selected the last channel and scrolled it into view (the artifact's addStrip).
  await expect(page.getByRole("listitem", { name: /^Channel 10,/ })).toHaveClass(/md-sel/);
  await expect(page.getByRole("listitem", { name: /^Channel 10,/ })).toBeInViewport();
  await page.getByRole("button", { name: "New aux" }).click();
  await expect(page.getByRole("listitem", { name: "Aux A1, Aux 1" })).toHaveClass(/md-sel/);
  const chans = page.getByRole("list", { name: "Channels" });
  const bar = await chans.evaluate((el) => (el as HTMLElement).offsetHeight - el.clientHeight);
  // The bar is drawn slim since the owner's list of 2026-12-19 (scrollbar-width wins over the
  // injected 17 px): what matters is that it takes room and the baselines still agree.
  expect(bar).toBeGreaterThan(5);
  const tracks = await Promise.all(["Fader, Channel 10", "Fader, Master", "Fader, Aux 1"].map(async (n) => (await page.getByRole("slider", { name: n, exact: true }).boundingBox())!));
  for (const t of tracks) expect(Math.abs(t.y + t.height - (tracks[0]!.y + tracks[0]!.height))).toBeLessThanOrEqual(4);
  // Without that room the master's track would sit the bar's height lower (what the review saw).
  await page.locator(".md-console").evaluate((el) => (el as HTMLElement).style.setProperty("--md-hbar", "0px"));
  const off = (await page.getByRole("slider", { name: "Fader, Master", exact: true }).boundingBox())!;
  expect(off.y + off.height - (tracks[1]!.y + tracks[1]!.height)).toBeCloseTo(bar, 0);
  await page.screenshot({ path: "test-results/desk-scrollbars.png" });
});
