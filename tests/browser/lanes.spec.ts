import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 6, lanes for every mix control (docs/spec/modules/automation.md; pp. 78–79; build prompt
// §9): hold A and click the pan to arm its lane, ride it while playing, keep the pass with
// Return; the automated pan then moves by itself with a ring on its tile; the Automation room
// shows the Pan lane; on the Deck, A and a click on the channel show its lanes beneath it.

type L = { target: string; passes: { at: number; db: number }[][]; active: number };
type W = { mdSession: { project: { tracks: { lanes: L[]; pan: number }[] }; history: { undoLabel: string | null }; view: { lanesShown?: string[] } } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { lanes: s.project.tracks[0]!.lanes, pan: s.project.tracks[0]!.pan, undo: s.history.undoLabel, shown: s.view.lanesShown ?? [] };
});

test("the pan rides a lane: arm with A, ride while playing, keep with Return; it then moves by itself", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();

  // Hold A and click the pan tile: its lane is made and armed, and the window does not open.
  const tile = page.getByRole("button", { name: /^Pan\+, centre/ });
  await page.keyboard.down("a");
  await tile.click();
  await page.keyboard.up("a");
  expect((await state(page)).undo).toBe("Lane · Pan · Tone");
  await expect(page.getByRole("button", { name: /^Pan\+, centre, armed, Tone/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Open the window, play and move the pan: a pass.
  await page.getByRole("button", { name: /^Pan\+, / }).click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  const pan = win.getByRole("slider", { name: /^Pan \(stereo\), armed/ });
  await expect(pan).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForTimeout(400);
  await pan.scrollIntoViewIfNeeded();
  const b = (await pan.boundingBox())!;
  const y = b.y + b.height / 2;
  // PAN+'s dial (after the owner's artifact) moves up and down: down is left.
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(b.x + b.width / 2, y + i * 4);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByTestId("ride-strip")).toContainText("Ride on Pan · Tone");
  await page.keyboard.press("Enter");
  let s = await state(page);
  expect(s.undo).toBe("Ride · Pan · Tone");
  expect(s.pan).toBe(0); // the static pan did not move
  const lane = s.lanes.find((l) => l.target === "pan")!;
  expect(lane.passes).toHaveLength(1);
  expect(Math.min(...lane.passes[0]!.map((q) => q.db))).toBeLessThan(-0.3);

  // Replaying, the automated pan moves by itself; the tile carries the ring and says so.
  await page.getByRole("button", { name: "Close Pan+" }).click();
  await page.evaluate(() => {
    const x = (window as unknown as { mdSession: { view: object; setView(v: object): void } }).mdSession;
    x.setView({ ...x.view, playhead: 230_400 }); // bar 1, where the ride began
  });
  await expect(page.getByRole("button", { name: /^Pan\+, centre, automated, armed, Tone/ })).toHaveClass(/md-automated/);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Pan\+, \d+ left, automated/ })).toBeVisible({ timeout: 4_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  // The Automation room lists the Pan lane with its value in pan words.
  await page.getByRole("tab", { name: "Automation" }).click();
  await expect(page.getByTestId("lane").filter({ hasText: "Pan" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Pan · Tone lane, \d+ points/ })).toBeVisible();

  // On the Deck, hold A and click the channel: its lanes show beneath it, as view state only.
  await page.getByRole("tab", { name: "Deck" }).click();
  const undo = (await state(page)).undo;
  await page.keyboard.down("a");
  await page.getByTestId("channel-0").click({ position: { x: 60, y: 10 } });
  await page.keyboard.up("a");
  s = await state(page);
  expect(s.shown).toHaveLength(1);
  expect(s.undo).toBe(undo);
  await expect(page.getByRole("tab", { name: "Deck" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Show lanes of Tone" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show lanes of Tone" }).click();
  expect((await state(page)).shown).toHaveLength(0);
});
