import { expect, test } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// Correcting a beat by hand (draft p. 25; owner's Phase 5 report that lanes could not be
// changed): open the tempo lane and drag a beat's tick along its bottom with real pointer events.

type W = { mdSession: { project: { rate: number; grid: { beats: number[] | null; pins: number[] } }; view: { t0: number; pps: number }; history: { undoLabel: string | null } } };
const RULER_H = 24;
/** The open tempo lane is 112 px; its beat ticks run along its bottom 18 px. */
const TEMPO_OPEN_H = 112;

test("dragging a beat tick moves the beat, pins it, and ⌘Z puts the grid back", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6, 1.1]) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.grid.beats)).toBeNull();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.view.pps)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await page.getByTestId("lane-tempo").click();
  await expect(page.getByTestId("lane-tempo")).toHaveAttribute("aria-expanded", "true");
  const v = await page.evaluate(() => { const s = (window as unknown as W).mdSession; return { t0: s.view.t0, pps: s.view.pps, rate: s.project.rate }; });
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  // Beat 12 (bar 2, beat 1, after the two pre-roll bars) on the straight 100 bpm grid is at 7.2 s.
  const x = box.x + ((7.2 * v.rate - v.t0) / v.rate) * v.pps;
  const y = box.y + RULER_H + TEMPO_OPEN_H - 8;
  await page.mouse.move(x, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/Drag the beat's tick/);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.move(x + 30, y, { steps: 4 });
  await page.mouse.up();
  const g = await page.evaluate(() => { const s = (window as unknown as W).mdSession; return { grid: s.project.grid, undo: s.history.undoLabel }; });
  expect(g.undo).toBe("Move beat 2.1");
  expect(g.grid.pins).toEqual([12]);
  const by = (g.grid.beats![12]! - 7.2 * v.rate) / v.rate * v.pps;
  expect(Math.abs(by - 30)).toBeLessThan(2);
  // Its neighbours followed a little, beats far away did not.
  expect(g.grid.beats![13]!).toBeGreaterThan(Math.round(7.8 * v.rate));
  expect(g.grid.beats![2]!).toBe(Math.round(1.2 * v.rate));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.grid.beats)).toBeNull();
});
