import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The Deck's navigation (p. 17; docs/spec/rooms/deck.md): ⌘ + wheel zooms around the pointer,
// ⇧ + wheel scrolls, the footer's slider and − Fit +, double-click a clip to fill the view.

type View = { t0: number; pps: number };
const view = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { view: View } }).mdSession.view);
const rate = 48_000;

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("⌘ + wheel zooms around the pointer, ⇧ + wheel scrolls, double-click highlights the clip, Fit returns", async ({ page }) => {
  await page.goto("/");
  const canvas = page.getByTestId("deck-canvas");
  await expect(canvas).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([
    { name: "Long.wav", mimeType: "audio/wav", buffer: sineWav(20, 110) },
    { name: "Short.wav", mimeType: "audio/wav", buffer: sineWav(2, 440) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Short");
  const box = (await canvas.boundingBox())!;
  const fit = await view(page);
  // The time under the pointer stays put while ⌘ + wheel zooms in.
  const x = 300;
  const under = fit.t0 + (x / fit.pps) * rate;
  await page.mouse.move(box.x + x, box.y + 120);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await view(page)).pps).toBeGreaterThan(fit.pps * 2);
  const z = await view(page);
  expect(Math.abs(z.t0 + (x / z.pps) * rate - under)).toBeLessThan(rate * 0.01);
  // ⇧ + wheel scrolls the view later; the slider follows.
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 200);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await view(page)).t0).toBeGreaterThan(z.t0);
  expect(Number(await page.getByTestId("deck-scroll").inputValue())).toBe((await view(page)).t0);
  // Fit shows the whole session again.
  await page.getByRole("button", { name: "Fit the session" }).click();
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(fit.pps, 3);
  // Double-click the short clip: all of it is picked, for ↑ ↓ and Space, and the view stays.
  const v = await view(page);
  await canvas.dblclick({ position: { x: ((rate * (4.8 + 1) - v.t0) / rate) * v.pps, y: 108 + 66 + 15 } }); // 1 s into it, on bar 1
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(v.pps, 3);
  expect(await page.evaluate(() => { const s = (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] }; view: { selectedClips: string[] } } }).mdSession; return s.view.selectedClips[0] === s.project.tracks[1]!.clips[0]!.id; })).toBe(true);
  // The buttons zoom by 1.5.
  const before = (await view(page)).pps;
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(before / 1.5, 3);
  await page.screenshot({ path: "test-results/deck-navigation.png" });
});
