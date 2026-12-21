import { expect, test, type Page } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// The Automation room (pp. 78–79; game plan P6 "A point added, moved and copied by real pointer
// events replays identically"). Tapping A goes to the room; a lane is drawn on with the smart tool.

type P = { at: number; db: number };
type W = { mdSession: { room: string; project: { rate: number; tracks: { lanes: { passes: P[][]; active: number }[] }[] }; view: { t0: number; pps: number }; history: { undoLabel: string | null } } };
const pts = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const l = s.project.tracks[0]?.lanes[0];
  return { points: l && l.active >= 0 ? l.passes[l.active]! : [], undo: s.history.undoLabel, room: s.room };
});

test("@ for the room (a tap of A stays put), add a lane, add, move, copy and delete points; undo replays them exactly", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6, 1.1]) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  // A is only the hold that arms automation (owner's list for version 8): a tap stays on the Deck.
  await page.keyboard.press("a");
  await page.waitForTimeout(100);
  expect((await pts(page)).room).toBe("deck");
  await page.keyboard.press("@");
  await page.keyboard.press("@");
  await expect.poll(async () => (await pts(page)).room).toBe("automation");
  await expect(page.getByTestId("lanes-empty")).toBeVisible();
  await page.getByTestId("lane-add").selectOption({ label: "Fader · Hits" });
  await expect(page.getByTestId("lane")).toHaveCount(1);
  const lane = page.getByTestId("lane-canvas");
  const b = (await lane.boundingBox())!;
  const v = await page.evaluate(() => { const s = (window as unknown as W).mdSession; return { t0: s.view.t0, pps: s.view.pps, rate: s.project.rate }; });
  const x = (sec: number) => b.x + ((sec * v.rate - v.t0) / v.rate) * v.pps;
  // Two clicks add two points held to eighths (0.3 s apart at 100 bpm).
  await page.mouse.click(x(0.62), b.y + b.height * 0.3);
  await expect.poll(async () => (await pts(page)).undo).toBe("Add point · Fader · Hits");
  await page.mouse.click(x(1.79), b.y + b.height * 0.7);
  await expect.poll(async () => (await pts(page)).points.length).toBe(2);
  const two = (await pts(page)).points;
  expect(two.map((q) => q.at)).toEqual([Math.round(0.6 * v.rate), Math.round(1.8 * v.rate)]);
  expect(two[0]!.db).toBeGreaterThan(two[1]!.db);
  // Drag the second point later by about 0.6 s: it lands on an eighth; one step.
  const second = (await pts(page)).points[1]!;
  await page.mouse.move(x(1.8), b.y + b.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(x(2.1), b.y + b.height * 0.7, { steps: 4 });
  await page.mouse.move(x(2.41), b.y + b.height * 0.7, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await pts(page)).undo).toBe("Move point · Fader · Hits");
  const moved = (await pts(page)).points;
  expect(moved[1]!.at).toBe(Math.round(2.4 * v.rate));
  expect(Math.abs(moved[1]!.db - second.db)).toBeLessThan(0.6);
  // ⌥-drag copies the first point to 1.2 s.
  await page.mouse.move(x(0.6), b.y + b.height * 0.3);
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(x(0.9), b.y + b.height * 0.3, { steps: 4 });
  await page.mouse.move(x(1.21), b.y + b.height * 0.3, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await pts(page)).undo).toBe("Copy point · Fader · Hits");
  const three = (await pts(page)).points;
  expect(three.map((q) => q.at)).toEqual([Math.round(0.6 * v.rate), Math.round(1.2 * v.rate), Math.round(2.4 * v.rate)]);
  // A marquee over the last two, then Delete.
  await page.mouse.move(x(1.0), b.y + 2);
  await page.mouse.down();
  await page.mouse.move(x(2.6), b.y + b.height - 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await pts(page)).points.length).toBe(1);
  expect((await pts(page)).undo).toBe("Delete 2 points · Fader · Hits");
  // Undo three times and redo three times: the points replay exactly.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await pts(page)).points).toEqual(two);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await pts(page)).points.length).toBe(1);
});

test("the keyboard route: Return adds at the playhead, arrows pick and move, Delete removes; a stale pick never deletes other points", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6, 1.1]) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Automation" }).click();
  await page.getByTestId("lane-add").selectOption({ label: "Fader · Hits" });
  const lane = page.getByTestId("lane-canvas");
  const rate = await page.evaluate(() => (window as unknown as W).mdSession.project.rate);
  await lane.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await pts(page)).points.length).toBe(1);
  // The playhead waits on bar 1 (4.8 s, after the pre-roll).
  expect((await pts(page)).points[0]).toEqual({ at: 230_400, db: 0 });
  // Pick it with →, raise it 3 dB with ⇧↑, lower it 0.5 dB with ↓, move it an eighth later.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await pts(page)).points[0]!.db).toBe(2.5);
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => (await pts(page)).points[0]!.at).toBe(230_400 + Math.round(0.3 * rate));
  expect((await pts(page)).undo).toBe("Move point · Fader · Hits");
  // Undo ends the pick, so Delete then does nothing to the lane.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await pts(page)).points[0]!.at).toBe(230_400);
  await lane.focus();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(100);
  expect((await pts(page)).points.length).toBe(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await pts(page)).points.length).toBe(0);
});
