import { expect, test, type Page } from "@playwright/test";
import { drumsWav } from "./support/wav.ts";

// Phase 4, Follow the music (docs/spec/rooms/deck.md; draft pp. 24–25), with real key events and
// the engine running in the page. The gate: 90 % of beats within 15 ms; the dropout doubtful.

type S = { project: { rate: number; grid: { beats: number[] | null; doubt: number[]; swing: number; follows: string | null } }; history: { undoLabel: string | null }; click: boolean; view: { playhead: number } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { mdSession: S }).mdSession;
  return { grid: s.project.grid, rate: s.project.rate, undo: s.history.undoLabel, click: s.click, playhead: s.view.playhead };
});

test("⌥K makes the grid follow the drums in one step; N visits the doubts; ⌘Z returns the straight grid", async ({ page }) => {
  const { wav, beats } = drumsWav();
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: wav }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Import · Drums.wav");
  await expect(page.getByTestId("follow")).toHaveText(/^Follow the music/);
  await expect(page.getByTestId("reset-grid")).toHaveCount(0);

  // The grid bar sits in the tempo lane, its buttons on one line (24 px ruler, 34 px lane).
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  const bar = (await page.getByTestId("grid-bar").boundingBox())!;
  expect(bar.y - canvas.y).toBeGreaterThanOrEqual(24);
  expect(bar.y + bar.height - canvas.y).toBeLessThanOrEqual(46);
  expect((await page.getByTestId("follow").boundingBox())!.height).toBeLessThanOrEqual(18);

  await page.keyboard.press("Alt+k");
  await expect(page.getByTestId("status")).toHaveText(/^Grid follows Drums\. Click is on\. \d+ beats? (is|are) doubtful: press N to look at (it|them)\.$/);
  const s = await state(page);
  expect(s.undo).toBe("Conform grid to Drums");
  expect(s.click).toBe(true);
  const found = s.grid.beats!;
  const close = beats.slice(0, 32).filter((t, i) => Math.abs(found[i]! / s.rate - t) <= 0.015).length;
  expect(close).toBeGreaterThanOrEqual(29); // 90 % of 32
  expect(s.grid.doubt.some((i) => i >= 22 && i <= 24)).toBe(true);
  expect(s.grid.swing).toBeGreaterThanOrEqual(0.55);
  expect(s.grid.swing).toBeLessThanOrEqual(0.61);
  await expect(page.getByTestId("follow")).toHaveText(/^Follow music again/);
  await expect(page.getByTestId("doubts")).toHaveText(`? ${s.grid.doubt.length}`);

  // The music has stopped playing by itself after six seconds at most; stop it now.
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  const first = s.grid.doubt[0]!;
  await expect(page.getByTestId("status")).toHaveText(/^Beat \d+\.\d is doubtful/);
  expect((await state(page)).playhead).toBe(found[first]);

  await page.keyboard.press("ControlOrMeta+z");
  const back = await state(page);
  expect(back.grid.beats).toBeNull();
  await expect(page.getByTestId("doubts")).toHaveCount(0);
  await expect(page.getByTestId("follow")).toHaveText(/^Follow the music/);

  // Redo, then Reset grid with its button: one more step.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.getByTestId("reset-grid").click();
  expect((await state(page)).undo).toBe("Reset grid");
  expect((await state(page)).grid.beats).toBeNull();
});
