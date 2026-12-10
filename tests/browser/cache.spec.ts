import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 10, cache budgets (docs/spec/systems/engine.md, account-wide; game plan P10): Settings
// shows what the caches and storage hold and clears the cache; a long scripted session stays
// inside memory and storage ceilings because only the current render of each part is kept.

type Report = { pageBytes: number; workerBytes: number; engineBytes: number; storageBytes: number | null };
type S = {
  mdSession: {
    project: { tracks: { clips: { id: string; effects: { kind: string }[] }[] }[] };
    view: object;
    setView(v: unknown): void;
    undo(): void;
    refreshCache(): Promise<Report>;
    history: { undoLabel: string | null };
  };
};

const MB = 1048576;

async function importClip(page: import("@playwright/test").Page, seconds: number): Promise<string> {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(seconds, 330, 48_000, 0.4, 2) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const id = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.id);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  return id;
}

test("Settings shows the cache and storage, and Clear cache drops the renders and makes them again", async ({ page }) => {
  const id = await importClip(page, 4);
  await page.getByTestId("fx-add-delay").click();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 30_000 });

  await page.getByRole("button", { name: "Settings" }).click();
  const panel = page.getByRole("dialog", { name: "Settings" });
  await expect(panel).toBeVisible();
  // A 4 s stereo clip with a delay tail, kept on the page and in the worker: well over 1 MB.
  await expect(panel.getByTestId("cache-size")).toContainText("MB of renders kept in memory");
  const before = await page.evaluate(() => (window as unknown as S).mdSession.refreshCache());
  expect(before.pageBytes + before.workerBytes).toBeGreaterThan(2 * MB);
  await expect(panel.getByTestId("cache-storage")).toContainText(/MB of the browser's private storage used|does not say/);
  const undoBefore = await page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);

  await panel.getByRole("button", { name: "Clear cache" }).click();
  await expect(page.getByTestId("status")).toContainText("Cache cleared:");
  await expect(page.getByTestId("status")).toContainText("MB of renders freed");
  // History is untouched: Clear cache is not an undo step.
  expect(await page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe(undoBefore);
  // The processed clip is made again from its recipe.
  await expect.poll(() => page.evaluate((id) => (window as unknown as { mdSession: { audio: Map<string, unknown> } }).mdSession.audio.has(`fx:${id}`), id), { timeout: 30_000 }).toBe(true);
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready");

  // Escape closes Settings and returns focus to its button.
  await panel.focus();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "Settings" })).toBeFocused();
});

test("A long scripted session of effect edits stays inside memory and storage ceilings", async ({ page }) => {
  test.setTimeout(420_000);
  await importClip(page, 6);
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Runtime.getHeapUsage")).usedSize;
  };
  const report = () => page.evaluate(() => (window as unknown as S).mdSession.refreshCache());
  const effects = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.length);

  const samples: { heap: number; engine: number; renders: number; storage: number | null }[] = [];
  const CYCLES = 24;
  for (let i = 0; i < CYCLES; i++) {
    // Add an effect, change it once, let each version render, then take both steps back.
    const kind = ["delay", "chorus", "sat", "reverb"][i % 4]!;
    await page.getByTestId(`fx-add-${kind}`).click();
    await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 30_000 });
    await page.keyboard.press("Escape"); // close its window
    await page.evaluate(() => (window as unknown as S).mdSession.undo());
    await expect.poll(effects).toBe(0);
    const r = await report();
    // With no effect on the clip nothing is cached: the render was dropped with its recipe.
    expect(r.pageBytes + r.workerBytes).toBe(0);
    samples.push({ heap: await heap(), engine: r.engineBytes, renders: r.pageBytes + r.workerBytes, storage: r.storageBytes });
  }
  const warm = samples[3]!;
  const last = samples[CYCLES - 1]!;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ warm, last }));
  // Ceilings: the engines' memory and the page's heap stop growing after the first cycles.
  expect(last.engine).toBeLessThanOrEqual(warm.engine + 8 * MB);
  expect(last.heap).toBeLessThan(warm.heap + 16 * MB);
  expect(last.heap).toBeLessThan(200 * MB);
  expect(last.engine).toBeLessThan(512 * MB);
  // Edits write no audio to storage: renders live in memory only.
  if (warm.storage !== null && last.storage !== null) expect(last.storage - warm.storage).toBeLessThan(2 * MB);
});
