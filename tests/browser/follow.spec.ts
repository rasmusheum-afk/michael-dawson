import { expect, test, type Page } from "@playwright/test";
import { drumsWav, sineWav } from "./support/wav.ts";

// Phase 4, Grid to beat (was Follow the music) (docs/spec/rooms/deck.md; draft pp. 24–25), with real key events and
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
  await expect(page.getByTestId("follow")).toHaveText(/^Grid to beat/);
  await expect(page.getByTestId("reset-grid")).toHaveCount(0);

  // The grid bar sits on the 24 px ruler, its buttons on one line, clear of the lanes below.
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  const bar = (await page.getByTestId("grid-bar").boundingBox())!;
  expect(bar.y - canvas.y).toBeGreaterThanOrEqual(0);
  expect(bar.y + bar.height - canvas.y).toBeLessThanOrEqual(24);
  expect((await page.getByTestId("follow").boundingBox())!.height).toBeLessThanOrEqual(18);

  await page.keyboard.press("Alt+k");
  await expect(page.getByTestId("status")).toHaveText(/^Grid to beat: the grid follows Drums.*\. Click is on\. \d+ beats? (is|are) doubtful: press N to look at (it|them)\.$/);
  const s = await state(page);
  expect(s.undo).toBe("Grid to beat · Drums");
  expect(s.click).toBe(true);
  const found = s.grid.beats!;
  // The drums sit on bar 1, 4.8 s in (after the pre-roll); bar 1 moves to their first hit.
  const off = (await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: { start: number }[] }[] } } }).mdSession.project.tracks[0]!.clips[0]!.start)) / s.rate;
  const err = beats.slice(0, 32).map((t, i) => Math.round((found[i]! / s.rate - off - t) * 1000));
  console.log(`beat errors in ms: ${err.join(" ")}`);
  const close = err.filter((e) => Math.abs(e) <= 15).length;
  expect(close).toBeGreaterThanOrEqual(29); // 90 % of 32
  expect(s.grid.doubt.some((i) => i >= 22 && i <= 24)).toBe(true);
  expect(s.grid.swing).toBeGreaterThanOrEqual(0.55);
  expect(s.grid.swing).toBeLessThanOrEqual(0.61);
  await expect(page.getByTestId("follow")).toHaveText(/^Grid to beat again/);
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
  await expect(page.getByTestId("follow")).toHaveText(/^Grid to beat/);

  // Redo, then Reset grid with its button: one more step.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.getByTestId("reset-grid").click();
  expect((await state(page)).undo).toBe("Reset grid");
  expect((await state(page)).grid.beats).toBeNull();
});

type C = { id: string; name: string; start: number; sourceStart: number };
const clips = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { mdSession: { project: { tracks: { name: string; clips: C[] }[] } } }).mdSession;
  return s.project.tracks.map((t) => ({ name: t.name, clips: t.clips }));
});

for (const late of [30, 46, 180]) test(`T lines a part played ${late} ms late up with the band in one step, within 5 ms`, async ({ page }) => {
  await page.goto("/");
  // The band starts half a second in, so the late part has room to move earlier.
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.5).wav }]);
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  await page.keyboard.press("Alt+k");
  await expect(page.getByTestId("status")).toHaveText(/^Grid to beat: the grid follows Drums/);
  await page.keyboard.press("Escape");
  // The same part played late, on its own channel.
  await page.getByTestId("import-input").setInputFiles([{ name: "Perc.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.5 + late / 1000).wav }]);
  await expect.poll(async () => (await clips(page)).length).toBe(2);
  const perc = (await clips(page))[1]!.clips[0]!;
  await page.evaluate((id) => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [id] });
  }, perc.id);
  await expect(page.getByTestId("context-strip").getByText("Sync")).toBeVisible();
  await page.keyboard.press("t");
  await expect(page.getByTestId("status")).toHaveText(/^Sync · Perc: moved −\d+\.\d ms, (high|medium) confidence\. ⌘Z undoes\.$/);
  // Where the audio sits (a clip at zero loses the head that would fall before zero).
  const after = (await clips(page))[1]!.clips[0]!;
  const moved = after.start - after.sourceStart - (perc.start - perc.sourceStart);
  expect(Math.abs(moved + late * 48)).toBeLessThanOrEqual(240); // earlier by `late`, within 5 ms
  expect((await state(page)).undo).toBe("Sync · Perc");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await clips(page))[1]!.clips[0]!.start).toBe(perc.start);
});

test("⌥T plays the band then the part, counts the taps, and Esc changes nothing; the virtual listener syncs", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.5).wav }]);
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  await page.getByTestId("import-input").setInputFiles([{ name: "Perc.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.53).wav }]);
  await expect.poll(async () => (await clips(page)).length).toBe(2);
  const perc = (await clips(page))[1]!.clips[0]!;
  await page.evaluate((id) => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [id] });
  }, perc.id);
  await page.keyboard.press("Alt+t");
  await expect(page.getByTestId("tap-strip")).toContainText("Listen to the band");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  await page.keyboard.press("Space");
  await expect(page.getByTestId("tap-counts")).toHaveText("band 2 · part 0");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tap-strip")).toHaveCount(0);
  await expect(page.getByTestId("status")).toHaveText("Sync cancelled. Nothing changed.");
  expect((await state(page)).undo).toBe("Import · Perc.wav");

  await page.keyboard.press("Alt+t");
  await page.getByTestId("tap-virtual").click();
  await expect(page.getByTestId("status")).toHaveText(/^Sync · Perc: moved −\d+\.\d ms/);
  const after = (await clips(page))[1]!.clips[0]!;
  expect(Math.abs(after.start - after.sourceStart - (perc.start - perc.sourceStart) + 1_440)).toBeLessThanOrEqual(240);
});

test("at 44.1 kHz a part 46 ms late lands within 5 ms; a part with no beat is refused and nothing changes", async ({ page }) => {
  const RATE = 44_100;
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: drumsWav(RATE, 0.5).wav }]);
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  await page.getByTestId("import-input").setInputFiles([{ name: "Perc.wav", mimeType: "audio/wav", buffer: drumsWav(RATE, 0.546).wav }]);
  // One import after the other, so the channels come in this order.
  await expect.poll(async () => (await clips(page)).length).toBe(2);
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(8, 220, RATE) }]);
  await expect.poll(async () => (await clips(page)).length).toBe(3);
  const select = (id: string) => page.evaluate((x) => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [x] });
  }, id);
  const rate = (await state(page)).rate;
  const perc = (await clips(page))[1]!.clips[0]!;
  await select(perc.id);
  await page.keyboard.press("t");
  await expect(page.getByTestId("status")).toHaveText(/^Sync · Perc: moved −\d+\.\d ms/);
  const after = (await clips(page))[1]!.clips[0]!;
  expect(Math.abs(after.start - after.sourceStart - (perc.start - perc.sourceStart) + 0.046 * rate)).toBeLessThanOrEqual(0.005 * rate);
  await page.keyboard.press("Escape");
  const undo = (await state(page)).undo;
  await select((await clips(page))[2]!.clips[0]!.id);
  await page.keyboard.press("t");
  await expect(page.getByTestId("status")).toHaveText(/^I could not hear a steady beat in there to line up with\./);
  expect((await state(page)).undo).toBe(undo);
});
