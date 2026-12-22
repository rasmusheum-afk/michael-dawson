import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The owner's null test (2026-12-09): copy a clip to another channel with ⌥-drag, put it on the
// same bar line with the magnet, flip its polarity: the export must be silence, in Stereo and in
// Binaural.

type Clip = { id: string; start: number; length: number };
type S = { mdSession: { project: { rate: number; tracks: { id: string; clips: Clip[] }[] }; view: { t0: number; pps: number; selectedClips: string[] }; setView(v: unknown): void } };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
});

async function peakOfExport(page: Page, mix: "Mono" | "Stereo" | "Binaural"): Promise<number> {
  const dlg = page.getByRole("dialog", { name: "Export" });
  if (!(await dlg.isVisible())) await page.getByRole("button", { name: "Export" }).click();
  await dlg.getByLabel("32-bit float").check();
  for (const m of ["mono", "stereo", "binaural"]) await dlg.getByTestId(`export-mix-${m}`).setChecked(m === mix.toLowerCase());
  await dlg.getByRole("button", { name: /^Render/ }).click();
  await expect(page.getByTestId(`export-readings-${mix.toLowerCase()}`)).toBeVisible({ timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: `Save the ${mix} mix` }).click()]);
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  const f = new Float32Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length));
  let at = 0;
  const pk = f.reduce((m, v, i) => (Math.abs(v) > m ? ((at = i), Math.abs(v)) : m), 0);
  const firstNz = f.findIndex((v) => v !== 0);
  let lastNz = f.length - 1;
  while (lastNz > 0 && f[lastNz] === 0) lastNz--;
  console.log("EXPORT frames", f.length / 2, "peak at frame", at >> 1, "nonzero frames", firstNz >> 1, "to", lastNz >> 1, "sample", Array.from(f.slice(48_000 * 2, 48_000 * 2 + 8)).map((v) => v.toFixed(4)).join(" "));
  return pk;
}

test("a copy with its polarity flipped cancels the original in the export", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([
    { name: "Drums.wav", mimeType: "audio/wav", buffer: sineWav(3, 220, 48_000, 0.5, 2) },
    { name: "Empty.wav", mimeType: "audio/wav", buffer: sineWav(0.5, 0, 48_000, 0) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Empty");
  const s = () => page.evaluate(() => (window as unknown as S).mdSession.project);
  // Clear the second channel: select its clip and delete it.
  const empty = (await s()).tracks[1]!.clips[0]!.id;
  await page.evaluate((id) => {
    const m = (window as unknown as S).mdSession;
    m.setView({ ...m.view, selectedClips: [id] });
  }, empty);
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await s()).tracks[1]!.clips.length).toBe(0);
  const p = await s();
  const c = p.tracks[0]!.clips[0]!;
  const g = await page.evaluate((id) => {
    const m = (window as unknown as S).mdSession;
    const c = m.project.tracks[0]!.clips.find((x) => x.id === id)!;
    const x = (t: number) => ((t - m.view.t0) / m.project.rate) * m.view.pps;
    return { x0: x(c.start), x1: x(c.start + c.length) };
  }, c.id);
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const x = box.x + (g.x0 + g.x1) / 2;
  const y = box.y + 108 + 50;
  await page.mouse.move(x, y);
  await page.keyboard.down("Alt");
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (i % 2 ? 3 : -3), y + (i * 66) / 8);
  await page.mouse.move(x, y + 66);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const q = await s();
  const copy = q.tracks[1]!.clips.find((k) => k.length === c.length)!;
  expect(copy, "the copy landed on the second channel").toBeTruthy();
  expect(copy.start).toBe(c.start);
  // Flip the copy's polarity from FX (F, then Ø Polarity): it renders in the copy's place.
  await page.evaluate((id) => {
    const m = (window as unknown as S).mdSession;
    m.setView({ ...m.view, selectedClips: [id] });
  }, copy.id);
  await page.screenshot({ path: "test-results/null-before-chip.png" });
  await page.keyboard.press("f");
  await page.getByTestId("fx-add-polarity").click();
  await expect(page.getByTestId("status")).toContainText("Rendered Polarity", { timeout: 20_000 });
  const takeOf = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: { id: string; source: string; start: number; length: number }[] }[] } } }).mdSession.project.tracks[1]!.clips);
  const ks = await takeOf();
  expect(ks.length).toBe(1);
  expect([ks[0]!.start, ks[0]!.length]).toEqual([copy.start, copy.length]);
  // Only the copy changed: the original channel still plays its own file.
  expect(await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips.map((x) => x.id))).toEqual([c.id]);
  for (const mix of ["Stereo", "Mono", "Binaural"] as const) {
    const peak = await peakOfExport(page, mix);
    console.log("PEAK", mix, peak);
    expect(peak, mix).toBe(0);
  }
  // And with the original swapped back in (↓), the two add up: the test can fail.
  if (await page.getByRole("dialog", { name: "Export" }).isVisible()) await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.evaluate((id) => {
    const m = (window as unknown as S).mdSession;
    m.setView({ ...m.view, selectedClips: [id], area: null });
  }, ks[0]!.id);
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await takeOf())[0]!.source).not.toBe(ks[0]!.source);
  expect(await peakOfExport(page, "Stereo")).toBeGreaterThan(0.3);
});
