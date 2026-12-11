import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The channel EQ after the owner's Graph EQ artifact (owner's notes, 2026-12-10): the large graph
// with the channel's analyser behind the curve, the ±6 to ±36 range, the regions under the graph
// that give one region more room, and the Sweep stepping to the resonances its strip shows.

async function bands(page: Page): Promise<{ freq: number; gainDb: number }[]> {
  return page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { modules: { bands?: { freq: number; gainDb: number }[] }[] }[] } } }).mdSession.project.tracks[0]!.modules[0]!.bands ?? []);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("spectrum, range, regions and the Sweep's ‹ Peak and Peak ›", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 1000) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Tone" }).click();
  const graph = page.getByTestId("eq-graph");
  const g = (await graph.boundingBox())!;
  expect(g.width).toBeGreaterThan(1100); // the artifact's graph, the width of the window

  // ±6: the same height on the graph is a third of the gain it is at ±18 (two bells, 0.5 dB steps).
  await page.mouse.dblclick(g.x + g.width * 0.5, g.y + g.height * 0.25);
  const at18 = (await bands(page))[0]!.gainDb;
  expect(at18).toBeGreaterThan(6);
  await page.getByTestId("eq-range-6").click();
  await expect(page.getByTestId("eq-range-6")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("eq-range-18")).toHaveAttribute("aria-pressed", "false");
  await page.mouse.dblclick(g.x + g.width * 0.72, g.y + g.height * 0.25);
  const at6 = (await bands(page))[1]!.gainDb;
  expect(at6).toBeCloseTo(at18 / 3, 0);

  // A region under the graph gives it more room; clicking it again gives it back.
  await page.getByTestId("eq-region-3").click();
  await expect(page.getByTestId("eq-region-3")).toHaveAttribute("aria-pressed", "true");
  await expect(graph).toHaveAttribute("aria-label", /Mid given more room/);
  await page.getByTestId("eq-region-3").click();
  await expect(page.getByTestId("eq-region-3")).toHaveAttribute("aria-pressed", "false");

  // The Sweep steps to the tone: Peak › from 100 Hz lands near 1 kHz and says it stands out.
  await page.getByTestId("eq-sweep").click();
  await expect(page.getByTestId("eq-sweep")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("eq-sweep-freq").fill("100");
  await page.getByTestId("eq-sweep-freq").press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number } } }).mdSession.eqSweep?.freq ?? 0)).toBe(100);
  await page.getByTestId("eq-peak-next").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number } } }).mdSession.eqSweep?.freq ?? 0)).toBeGreaterThan(900);
  const f = await page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number } } }).mdSession.eqSweep!.freq);
  expect(f).toBeLessThan(1100);
  await expect(page.getByTestId("eq-sweep-reading")).toContainText("stands out by");
  await expect(page.getByTestId("eq-sweep-reading")).toContainText(/B5|C6/);
  // A steady tone: the static cut is the one suggested.
  await expect(page.getByTestId("eq-sweep-static")).toContainText("suggested");
  await page.screenshot({ path: "test-results/eq-graph.png" });
  await page.getByTestId("eq-sweep").click();
  await expect(page.getByTestId("eq-sweep")).toHaveAttribute("aria-pressed", "false");
});
