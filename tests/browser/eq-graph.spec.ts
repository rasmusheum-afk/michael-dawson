import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The channel EQ after the Graph EQ demo (owner's notes, 2026-12-09): the large graph with the
// channel's spectrum behind the curve, the ±6 to ±36 range, the regions under the graph, and the
// Sweep stepping to the resonances the spectrum shows.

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
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 1000) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Tone" }).click();
  const graph = page.getByTestId("eq-graph");
  const g = (await graph.boundingBox())!;
  expect(g.width).toBeGreaterThan(800); // the demo's large graph

  // ±6: the same height on the graph is a third of the gain it is at ±18.
  await page.mouse.dblclick(g.x + g.width * 0.3, g.y + g.height * 0.25);
  const at18 = (await bands(page))[0]!.gainDb;
  await page.getByTestId("eq-range-6").click();
  await expect(page.getByTestId("eq-range-6")).toHaveAttribute("aria-checked", "true");
  await page.mouse.dblclick(g.x + g.width * 0.6, g.y + g.height * 0.25);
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
  await page.getByTestId("eq-sweep-freq").fill("333"); // about 100 Hz on the slider
  await page.getByTestId("eq-peak-next").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number } } }).mdSession.eqSweep?.freq ?? 0)).toBeGreaterThan(900);
  const f = await page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number } } }).mdSession.eqSweep!.freq);
  expect(f).toBeLessThan(1100);
  await expect(page.getByTestId("eq-sweep-reading")).toContainText("stands out by");
  await expect(page.getByTestId("eq-sweep-reading")).toContainText(/B5|C6/);
  await page.getByTestId("eq-sweep").click();
});
