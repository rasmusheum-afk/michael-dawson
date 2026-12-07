import { expect, test } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// Correcting a beat by hand (draft p. 25; owner's Phase 5 report that lanes could not be
// changed): drag a beat's tick in the tempo lane with real pointer events.

type W = { mdSession: { project: { rate: number; grid: { beats: number[] | null; pins: number[] } }; view: { t0: number; pps: number }; history: { undoLabel: string | null } } };
const RULER_H = 24;

test("dragging a beat tick moves the beat, pins it, and ⌘Z puts the grid back", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6, 1.1]) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.grid.beats)).toBeNull();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.view.pps)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  const v = await page.evaluate(() => { const s = (window as unknown as W).mdSession; return { t0: s.view.t0, pps: s.view.pps, rate: s.project.rate }; });
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  // Beat 4 (bar 2, beat 1) on the straight 100 bpm grid is at 2.4 s.
  const x = box.x + ((2.4 * v.rate - v.t0) / v.rate) * v.pps;
  const y = box.y + RULER_H + 26;
  await page.mouse.move(x, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/Drag the beat's tick/);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 4 });
  await page.mouse.move(x + 30, y, { steps: 4 });
  await page.mouse.up();
  const g = await page.evaluate(() => { const s = (window as unknown as W).mdSession; return { grid: s.project.grid, undo: s.history.undoLabel }; });
  expect(g.undo).toBe("Move beat 2.1");
  expect(g.grid.pins).toEqual([4]);
  const by = (g.grid.beats![4]! - 2.4 * v.rate) / v.rate * v.pps;
  expect(Math.abs(by - 30)).toBeLessThan(2);
  // Its neighbours followed a little, beats far away did not.
  expect(g.grid.beats![5]!).toBeGreaterThan(Math.round(3.0 * v.rate));
  expect(g.grid.beats![20]!).toBe(Math.round(12 * v.rate));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.grid.beats)).toBeNull();
});
