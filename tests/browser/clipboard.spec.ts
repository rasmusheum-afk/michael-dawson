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
/** Imports land on bar 1 after two bars of pre-roll: 4.8 s at 100 bpm. */
const BAR1 = 230_400;
const P = BAR1 + 5 * R;
/** An eighth at 100 bpm: a paste keeps the copy's distance from its nearest eighth (owner's
 *  notes, 2026-12-10) and lands by the eighth nearest the playhead. */
const E = 14_400;
const eighth = (t: number) => Math.round(t / E) * E;
const land = (at: number, from: number) => eighth(at - (from - eighth(from))) + (from - eighth(from));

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
  const x = (t: number) => ((t + BAR1 - v.t0) / R) * v.pps;
  // Highlight 1 s to 2 s on Vox by dragging in the upper half of its row.
  const y = 108 + 15;
  await canvas.hover({ position: { x: x(R), y } });
  await page.mouse.down();
  await page.mouse.move((await canvas.boundingBox())!.x + x(2 * R), (await canvas.boundingBox())!.y + y, { steps: 6 });
  await page.mouse.up();
  const a = (await state(page)).area!;
  expect(a.first).toBe(0);
  await page.keyboard.press("Control+KeyC");
  await expect(page.getByTestId("status")).toContainText("Copied");
  // Paste onto Gtr 5 s into its clip: click Gtr's name, place the playhead, ⌘V.
  await page.getByTestId("channel-1").click();
  await page.evaluate((t) => { const s = (window as unknown as { mdSession: { setView(v: unknown): void; view: object } }).mdSession; s.setView({ ...s.view, playhead: t }); }, P);
  await page.keyboard.press("Control+KeyV");
  let st = await state(page);
  const L = land(P, a.from);
  expect(Math.abs(L - P)).toBeLessThanOrEqual(E / 2);
  expect(st.tracks[1]!.takes).toEqual([{ start: L, length: a.to - a.from, sourceStart: a.from - BAR1, fence: { from: L, to: L + a.to - a.from } }]);
  expect(st.tracks[1]!.clips).toEqual([[BAR1, 8 * R]]);
  expect(st.area).toEqual({ from: L, to: L + a.to - a.from, first: 1, last: 1 });
  await expect(page.getByTestId("status")).toContainText(/Paste · Gtr at .*(an eighth of the grid, as the copy was)/);
  // ⌘D duplicates the highlighted paste right after itself.
  await page.keyboard.press("Control+KeyD");
  st = await state(page);
  expect(st.tracks[1]!.takes.map((k) => k.start)).toEqual([L, L + a.to - a.from]);
  // Two undo steps take both back; the clip under them was never touched.
  await page.keyboard.press("Control+KeyZ");
  await page.keyboard.press("Control+KeyZ");
  st = await state(page);
  expect(st.tracks[1]!.takes).toEqual([]);
  expect(st.tracks[1]!.clips).toEqual([[BAR1, 8 * R]]);
  await page.screenshot({ path: "test-results/deck-clipboard.png" });
});
