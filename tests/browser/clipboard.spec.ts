import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Copy, cut, paste and duplicate on the Deck (p. 32; docs/spec/rooms/deck.md), with real keys.

type Take = { start: number; length: number; sourceStart: number; fence: { from: number; to: number } };
type S = { project: { tracks: { id: string; clips: { id: string; start: number; length: number }[]; takes: Take[] }[] }; view: { area: { from: number; to: number; first: number; last: number } | null; playhead: number; selectedTrack: string | null } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { mdSession: S }).mdSession;
  return { tracks: s.project.tracks.map((t) => ({ clips: t.clips.map((c) => [c.start, c.length]), takes: t.takes.map((k) => ({ start: k.start, length: k.length, sourceStart: k.sourceStart, fence: k.fence })) })), area: s.view.area };
});
const R = 48_000;

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("⌘C copies an area, ⌘V pastes it at the playhead as a take, ⌘D duplicates, ⌘Z takes it back", async ({ page }) => {
  await page.goto("/");
  const canvas = page.getByTestId("deck-canvas");
  await expect(canvas).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([
    { name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) },
    { name: "Gtr.wav", mimeType: "audio/wav", buffer: sineWav(8, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Gtr");
  const v = await page.evaluate(() => (window as unknown as { mdSession: { view: { t0: number; pps: number } } }).mdSession.view);
  const x = (t: number) => ((t - v.t0) / R) * v.pps;
  // Highlight 1 s to 2 s on Vox by dragging in the upper half of its row.
  const y = 58 + 15;
  await canvas.hover({ position: { x: x(R), y } });
  await page.mouse.down();
  await page.mouse.move((await canvas.boundingBox())!.x + x(2 * R), (await canvas.boundingBox())!.y + y, { steps: 6 });
  await page.mouse.up();
  const a = (await state(page)).area!;
  expect(a.first).toBe(0);
  await page.keyboard.press("Control+KeyC");
  await expect(page.getByTestId("status")).toContainText("Copied");
  // Paste onto Gtr at 5 s: click Gtr's name, place the playhead, ⌘V.
  await page.getByTestId("channel-1").click();
  await page.evaluate((t) => { const s = (window as unknown as { mdSession: { setView(v: unknown): void; view: object } }).mdSession; s.setView({ ...s.view, playhead: t }); }, 5 * R);
  await page.keyboard.press("Control+KeyV");
  let st = await state(page);
  expect(st.tracks[1]!.takes).toEqual([{ start: 5 * R, length: a.to - a.from, sourceStart: a.from, fence: { from: 5 * R, to: 5 * R + a.to - a.from } }]);
  expect(st.tracks[1]!.clips).toEqual([[0, 8 * R]]);
  expect(st.area).toEqual({ from: 5 * R, to: 5 * R + a.to - a.from, first: 1, last: 1 });
  // ⌘D duplicates the highlighted paste right after itself.
  await page.keyboard.press("Control+KeyD");
  st = await state(page);
  expect(st.tracks[1]!.takes.map((k) => k.start)).toEqual([5 * R, 5 * R + a.to - a.from]);
  // Two undo steps take both back; the clip under them was never touched.
  await page.keyboard.press("Control+KeyZ");
  await page.keyboard.press("Control+KeyZ");
  st = await state(page);
  expect(st.tracks[1]!.takes).toEqual([]);
  expect(st.tracks[1]!.clips).toEqual([[0, 8 * R]]);
  await page.screenshot({ path: "test-results/deck-clipboard.png" });
});
