import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The Library's sync window as a small Deck for one file (owner's notes, 2026-12-21): the song's
// keys and chords lie over the waveform, the file's bar drags it along the bars, a click above the
// waveform places the playhead, and ↑ ↓ then swaps the file in at that place.
type Src = { id: string; name: string; origin: number; syncOffset: number; synced: boolean };
type W = { mdSession: { project: { rate: number; pool: Src[]; tracks: { clips: { source: string; start: number; length: number; sourceStart: number }[] }[] }; syncMark: number | null; playing: boolean; view: { playhead: number }; history: { undoLabel: string | null; apply: (l: string, f: (p: object) => object) => unknown } } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { pool: s.project.pool, tracks: s.project.tracks, mark: s.syncMark, playing: s.playing, playhead: s.view.playhead, undo: s.history.undoLabel };
});
const zero = (x: Src | undefined) => (x ? x.origin - x.syncOffset : NaN);

test("a file is dragged along the song's bars, keys and chords, and is swapped in where it was put", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Lead.wav", mimeType: "audio/wav", buffer: sineWav(8, 220) }]);
  await expect.poll(async () => (await state(page)).tracks[0]?.clips.length).toBe(1);
  const bar1 = (await state(page)).tracks[0]!.clips[0]!.start;
  await page.evaluate((at) => {
    (window as unknown as W).mdSession.history.apply("Chords", (p) => ({ ok: true, project: { ...p, grid: { ...(p as { grid: object }).grid, key: "A minor" }, chords: [{ id: "c1", start: at, length: 115_200, symbol: "Am" }, { id: "c2", start: at + 115_200, length: 115_200, symbol: "F" }] } }));
  }, bar1);
  await page.keyboard.press("i");
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  const chooser = page.waitForEvent("filechooser");
  await lib.getByRole("button", { name: /Add files/ }).click();
  await (await chooser).setFiles([{ name: "Other.wav", mimeType: "audio/wav", buffer: sineWav(6, 330) }]);
  await lib.getByText("Other.wav").first().dblclick();
  const win = page.getByTestId("sync-window");
  const cv = win.getByTestId("sync-canvas");
  await expect(cv).toHaveAttribute("aria-label", /key A minor, chords Am, F/);

  const b = (await cv.boundingBox())!;

  // One beat is 0.6 s of the 6 s in view, a tenth of the width: dropped near it, the file meets it.
  const x = b.x + b.width * 0.5;
  await page.mouse.move(x, b.y + 57);
  await page.mouse.down();
  await page.mouse.move(x + b.width * 0.05, b.y + 57, { steps: 4 });
  await page.mouse.move(x + b.width * 0.1 + 4, b.y + 57, { steps: 4 });
  await page.mouse.up();
  const put = async () => (await state(page)).pool.find((q) => q.name === "Other");
  await expect.poll(async () => zero(await put())).toBe(bar1 + 28_800);
  expect((await put())!.synced).toBe(true);
  expect((await state(page)).undo).toBe("Place Other.wav · starts on 1.2");

  // A click above the waveform places the playhead, and Space plays from there.
  await page.mouse.click(b.x + b.width * 0.5, b.y + 8);
  const mark = (await state(page)).mark!;
  expect(Math.abs(mark - (bar1 + 144_000))).toBeLessThan(600);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await state(page)).playing).toBe(true);
  expect((await state(page)).playhead).toBeGreaterThanOrEqual(mark);
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sync-window")).toHaveCount(0);
  await expect(lib).toHaveCount(0);

  await page.evaluate((at) => {
    const s = (window as unknown as { mdSession: { setView: (v: object) => void; view: object } }).mdSession;
    s.setView({ ...s.view, area: { from: at + 96_000, to: at + 144_000, first: 0, last: 0 }, selectedClips: [] });
  }, bar1);
  await page.keyboard.press("ArrowDown");
  const other = (await put())!;
  await expect.poll(async () => (await state(page)).tracks[0]!.clips.find((c) => c.source === other.id)).toMatchObject({ start: bar1 + 96_000, length: 48_000, sourceStart: 96_000 - 28_800 });
  expect(errors).toEqual([]);
});
