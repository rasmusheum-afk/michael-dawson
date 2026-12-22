import { expect, test, type Page } from "@playwright/test";
import { BAR1, clipX, setPlayhead, timeX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// The Deck's smart tool from the Clip Desk demo (owner's notes, 2026-12-09): Split (a chip since
// 2026-12-10), ⌘J merge,
// the clip magnet (⌘ slides freely), the crossfade zone, the grabber on a highlight and the
// drawn cursors. Real pointer and key events; the session is only read.

type C = { id: string; start: number; length: number; sourceStart: number };
type W = { mdSession: { project: { rate: number; tracks: { clips: C[] }[] }; view: { selectedClips: string[]; pps: number; t0: number }; history: { undoLabel: string | null } } };
const clips = (page: Page, ti = 0) => page.evaluate((t) => (window as unknown as W).mdSession.project.tracks[t]!.clips.map((c) => ({ ...c })).sort((a, b) => a.start - b.start), ti);
const undo = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
const R = 48_000;

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Gtr.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) },
    { name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(2, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Keys");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
});

test("Split at playhead on the context strip, the crossfade zone overlaps the pieces, ⌘J merges them back", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  // Select Gtr with a click in its upper half, then put the playhead 2 s in.
  await canvas.click({ position: { x: await clipX(page, 0, 0.1), y: 108 + 14 } });
  await setPlayhead(page, BAR1 + 2 * R);
  // Split is a chip (owner's notes, 2026-12-10); ⌘E no longer splits.
  await page.keyboard.press("ControlOrMeta+e");
  expect((await clips(page)).length).toBe(1);
  await page.getByTestId("context-strip").getByRole("button", { name: "Split at playhead" }).click();
  await expect(page.getByTestId("status")).toContainText("Split · Gtr");
  let cs = await clips(page);
  expect(cs.map((c) => [c.start, c.length])).toEqual([[BAR1, 2 * R], [BAR1 + 2 * R, 4 * R]]);

  // The bottom of the seam: drag 100 ms to the right makes a 100 ms crossfade.
  const seamX = box.x + (await timeX(page, BAR1 + 2 * R));
  const y = box.y + 108 + 66 - 8;
  await page.mouse.move(seamX, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/crossfade these two clips/);
  expect(await canvas.evaluate((el) => getComputedStyle(el).cursor)).toContain("data:image/svg+xml");
  const pps = await page.evaluate(() => (window as unknown as W).mdSession.view.pps);
  await page.mouse.down();
  await page.mouse.move(seamX + 0.1 * pps, y, { steps: 5 });
  await page.mouse.up();
  expect(await undo(page)).toBe("Crossfade · Gtr · Gtr");
  cs = await clips(page);
  const overlap = cs[0]!.start + cs[0]!.length - cs[1]!.start;
  expect(Math.abs(overlap - 0.1 * R)).toBeLessThan(0.01 * R);
  // Drag that edge back: edge to edge.
  await page.mouse.move(seamX + 0.1 * pps, y);
  await page.mouse.down();
  await page.mouse.move(seamX, y, { steps: 5 });
  await page.mouse.up();
  cs = await clips(page);
  expect(cs[0]!.start + cs[0]!.length).toBe(cs[1]!.start);

  // ⇧-click the second piece too, then ⌘J: one clip, exactly the original.
  // (Below the fade handles' 24 px, still in the upper half.)
  await canvas.click({ position: { x: await timeX(page, BAR1 + 1 * R), y: 108 + 28 } });
  await canvas.click({ position: { x: await timeX(page, BAR1 + 4 * R), y: 108 + 28 }, modifiers: ["Shift"] });
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.view.selectedClips.length)).toBe(2);
  await page.keyboard.press("ControlOrMeta+j");
  await expect(page.getByTestId("status")).toContainText("Merge · Gtr");
  cs = await clips(page);
  expect(cs.map((c) => [c.start, c.sourceStart, c.length])).toEqual([[BAR1, 0, 6 * R]]);
  // ⌘J on one clip is refused in words.
  await page.keyboard.press("ControlOrMeta+j");
  await expect(page.getByTestId("status")).toHaveText(/^Select two or more clips/);
});

test("a dragged clip snaps to a nearby clip's edge; with ⌘ it slides freely", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const pps = await page.evaluate(() => (window as unknown as W).mdSession.view.pps);
  // Keys sits on bar 1 with Gtr. Gtr ends 6 s in; drag Keys so its start is 4 px short of that.
  const keys0 = (await clips(page, 1))[0]!;
  const target = BAR1 + 6 * R;
  const from = box.x + (await clipX(page, 1, 0.5));
  const y = box.y + 108 + 66 + 50;
  const dx = ((target - keys0.start) / R) * pps - 4;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + dx / 2, y, { steps: 4 });
  await page.mouse.move(from + dx, y, { steps: 4 });
  await page.mouse.up();
  expect((await clips(page, 1))[0]!.start).toBe(target);
  await page.keyboard.press("ControlOrMeta+z");
  // The same drag with ⌘ (Ctrl) held: it lands where it was let go, 4 px short.
  await page.mouse.move(from, y);
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.move(from + dx / 2, y, { steps: 4 });
  await page.mouse.move(from + dx, y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  const free = (await clips(page, 1))[0]!.start;
  expect(free).not.toBe(target);
  expect(Math.abs(target - free - (4 / pps) * R)).toBeLessThan((1.5 / pps) * R);
});

test("the lower half of a highlight lifts that stretch out and moves it, one step", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const y = box.y + 108 + 14;
  await page.mouse.move(box.x + (await timeX(page, BAR1 + 1.2 * R)), y);
  await page.mouse.down();
  await page.mouse.move(box.x + (await timeX(page, BAR1 + 2.4 * R)), y, { steps: 6 });
  await page.mouse.up();
  const area = await page.evaluate(() => (window as unknown as { mdSession: { view: { area: { from: number; to: number } } } }).mdSession.view.area);
  const ly = box.y + 108 + 50;
  const mx = box.x + (await timeX(page, (area.from + area.to) / 2));
  await page.mouse.move(mx, ly);
  await expect(page.getByTestId("deck-hint")).toHaveText(/lift the highlighted stretch out/);
  await page.mouse.down();
  await page.mouse.move(mx + 40, ly, { steps: 4 });
  await page.mouse.move(mx + 120, ly, { steps: 4 });
  await page.mouse.up();
  expect(await undo(page)).toBe("Move · area");
  const cs = await clips(page);
  expect(cs).toHaveLength(3);
  const moved = cs.find((c) => c.sourceStart === area.from - BAR1)!;
  expect(moved.start).toBeGreaterThan(area.from);
  expect(moved.length).toBe(area.to - area.from);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await clips(page)).toHaveLength(1);
});

test("Split on a highlight makes the highlighted audio a clip of its own and selects it; the playhead chip only inside the selection", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const strip = page.getByTestId("context-strip");
  // Selected Gtr with the playhead outside it: no Split at playhead.
  await canvas.click({ position: { x: await clipX(page, 0, 0.1), y: 108 + 14 } });
  await setPlayhead(page, BAR1 + 7 * R);
  await expect(strip.getByRole("button", { name: "FX, F" })).toBeVisible();
  await expect(strip.getByRole("button", { name: "Split at playhead" })).toHaveCount(0);
  // Inside Gtr the chip appears; with nothing selected it goes, since only the selection is cut.
  await setPlayhead(page, BAR1 + 1 * R);
  await expect(strip.getByRole("button", { name: "Split at playhead" })).toBeVisible();
  await page.evaluate(() => { const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession; s.setView({ ...s.view, selectedClips: [] }); });
  await expect(strip.getByRole("button", { name: "Split at playhead" })).toHaveCount(0);
  // Highlight 1.2 s to 2.4 s of Gtr, then Split: three pieces, the middle one selected.
  const y = box.y + 108 + 14;
  await page.mouse.move(box.x + (await timeX(page, BAR1 + 1.2 * R)), y);
  await page.mouse.down();
  await page.mouse.move(box.x + (await timeX(page, BAR1 + 2.4 * R)), y, { steps: 6 });
  await page.mouse.up();
  const area = await page.evaluate(() => (window as unknown as { mdSession: { view: { area: { from: number; to: number } } } }).mdSession.view.area);
  await strip.getByRole("button", { name: "Split, C", exact: true }).click();
  await expect(page.getByTestId("status")).toContainText("Split · area: the highlighted audio is a clip of its own");
  const cs = await clips(page);
  expect(cs.map((c) => [c.start, c.length])).toEqual([[BAR1, area.from - BAR1], [area.from, area.to - area.from], [area.to, BAR1 + 6 * R - area.to]]);
  const sel = await page.evaluate(() => (window as unknown as W).mdSession.view.selectedClips);
  expect(sel).toEqual([cs[1]!.id]);
  expect(await clips(page, 1)).toHaveLength(1);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await clips(page)).toHaveLength(1);
});
