import { expect, test, type Page } from "@playwright/test";
import { drumsWav, hitsWav } from "./support/wav.ts";

// The Phase 4 gate (game plan: "the draft's MXF, Follow the music, Sync and undo tests (p. 39)").
// MXF and the Follow and Sync recoveries have their own specs (mxf.spec.ts, follow.spec.ts); this
// file adds the undo tests over the Phase 4 edits done with real keys, and Sync's weak case.

type P = Record<string, unknown> & { version: number; nextId: number; ho: unknown };
const project = (page: Page) => page.evaluate(() => {
  const { ho: _h, version: _v, nextId: _n, ...rest } = (window as unknown as { mdSession: { project: P } }).mdSession.project;
  return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
});
const undoLabel = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);
const tracks = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] } } }).mdSession.project.tracks.map((t) => t.clips.map((c) => c.id)));
const select = (page: Page, id: string) => page.evaluate((x) => {
  const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
  s.setView({ ...s.view, selectedClips: [x] });
}, id);

async function band(page: Page, late: number) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.5).wav }]);
  await expect.poll(async () => (await tracks(page)).length).toBe(1);
  await page.getByTestId("import-input").setInputFiles([{ name: "Perc.wav", mimeType: "audio/wav", buffer: drumsWav(48_000, 0.5 + late / 1000).wav }]);
  await expect.poll(async () => (await undoLabel(page))).toBe("Import · Perc.wav");
}

test("undo and redo are exact round trips over Follow, Sync and Quantize; an edit switched off and on returns the same project", async ({ page }) => {
  await band(page, 46);
  const steps: Record<string, unknown>[] = [await project(page)];
  await page.keyboard.press("Alt+k");
  await expect.poll(() => undoLabel(page)).toBe("Conform grid to Drums");
  await page.keyboard.press("Escape");
  steps.push(await project(page));
  await select(page, (await tracks(page))[1]![0]!);
  await page.keyboard.press("t");
  await expect.poll(() => undoLabel(page)).toBe("Sync · Perc");
  steps.push(await project(page));
  await page.keyboard.press("Escape");
  await select(page, (await tracks(page))[1]![0]!);
  await page.keyboard.press("q");
  await expect.poll(() => undoLabel(page)).toMatch(/^Quantize/);
  await expect(page.getByTestId("status")).toHaveText(/Quantize/);
  await page.keyboard.press("Escape");
  steps.push(await project(page));

  for (let i = steps.length - 2; i >= 0; i--) {
    await page.keyboard.press("ControlOrMeta+z");
    expect(await project(page), `after undo to step ${i}`).toEqual(steps[i]);
  }
  for (let i = 1; i < steps.length; i++) {
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await project(page), `after redo to step ${i}`).toEqual(steps[i]);
  }

  // History: Quantize switched off is the project before it; switched on again, the same as with it.
  await page.keyboard.press("y");
  const row = page.getByTestId("history-row").filter({ hasText: "Quantize" });
  await row.getByRole("switch").click();
  await expect.poll(() => project(page)).toEqual(steps[2]);
  await row.getByRole("switch").click();
  await expect.poll(() => project(page)).toEqual(steps[3]);
});

test("Sync rates a part with loose, scattered hits as low confidence, in words", async ({ page }) => {
  await page.goto("/");
  const { wav, beats } = drumsWav(48_000, 0.5);
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: wav }]);
  await expect.poll(async () => (await tracks(page)).length).toBe(1);
  // A shaker played loosely: one hit a beat, wandering up to 60 ms either way.
  const wobble = [0.06, -0.05, 0.02, -0.06, 0.05, -0.02, 0.06, -0.04, 0.03, -0.06, 0.04, -0.03];
  const hits = beats.slice(0, 12).map((t, i) => 0.5 + t + wobble[i]!);
  await page.getByTestId("import-input").setInputFiles([{ name: "Shaker.wav", mimeType: "audio/wav", buffer: hitsWav(10, hits) }]);
  await expect.poll(async () => (await tracks(page)).length).toBe(2);
  await select(page, (await tracks(page))[1]![0]!);
  await page.keyboard.press("t");
  await expect(page.getByTestId("status")).toHaveText(/^Sync · Shaker: moved [+−]\d+\.\d ms, but the beat was hard to hear \(low confidence\)\./);
});
