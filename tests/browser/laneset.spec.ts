import { expect, test, type Page } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// Lane sets (p. 79): choose lanes by their names, press a number; the set's lanes sit together
// under an overlay on one 0–100% scale, and a stretch dragged on the overlay moves every point in
// it across the set's lanes. Real pointer and key events.

type P = { at: number; db: number };
type W = { mdSession: { project: { rate: number; tracks: { lanes: { set?: number; passes: P[][]; active: number }[] }[] }; view: { t0: number; pps: number }; history: { undoLabel: string | null } } };
const st = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { lanes: s.project.tracks.flatMap((t) => t.lanes.map((l) => ({ set: l.set, at: (l.passes[l.active] ?? []).map((q) => q.at) }))), undo: s.history.undoLabel, rate: s.project.rate, t0: s.view.t0, pps: s.view.pps };
});

test("choose two lanes, press 2 for a lane set; drag a stretch on its overlay and move both lanes' points together; ⌘Z undoes", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Vox.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6]) },
    { name: "Gtr.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.2, 0.7]) },
  ]);
  await expect(page.getByTestId("channel-1")).toBeVisible();
  await page.getByRole("tab", { name: "Automation" }).click();
  await page.getByTestId("lane-add").selectOption({ label: "Fader · Vox" });
  await page.getByTestId("lane-add").selectOption({ label: "Pan · Gtr" });
  await expect(page.getByTestId("lane")).toHaveCount(2);
  const v = await st(page);
  const canvases = page.getByTestId("lane-canvas");
  for (const i of [0, 1]) {
    const b = (await canvases.nth(i).boundingBox())!;
    const x = (sec: number) => b.x + ((sec * v.rate - v.t0) / v.rate) * v.pps;
    await page.mouse.click(x(1.2), b.y + b.height * 0.4);
    await page.mouse.click(x(3.0), b.y + b.height * 0.6);
  }
  await expect.poll(async () => (await st(page)).lanes.map((l) => l.at.length)).toEqual([2, 2]);
  // Choose both by their names (click, then ⇧-click), press 2.
  const heads = page.getByTestId("lane-head");
  await heads.nth(0).click();
  await heads.nth(1).click({ modifiers: ["Shift"] });
  await expect(heads.nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("2");
  await expect.poll(async () => (await st(page)).undo).toBe("Lane set 2 · 2 lanes");
  expect((await st(page)).lanes.map((l) => l.set)).toEqual([2, 2]);
  const overlay = page.getByTestId("lane-set-canvas-2");
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId("lane-set-2")).toContainText("Fader · Vox");
  await expect(page.getByTestId("lane-set-2")).toContainText("Pan · Gtr");
  // Drag a stretch from 1.0 s to 1.5 s on the overlay, then drag inside it 0.6 s later.
  const b = (await overlay.boundingBox())!;
  const x = (sec: number) => b.x + ((sec * v.rate - v.t0) / v.rate) * v.pps;
  const mid = b.y + b.height / 2;
  await page.mouse.move(x(1.0), mid);
  await page.mouse.down();
  await page.mouse.move(x(1.5), mid, { steps: 5 });
  await page.mouse.up();
  await expect(overlay).not.toHaveAttribute("data-span", "");
  await page.mouse.move(x(1.25), mid);
  await page.mouse.down();
  await page.mouse.move(x(1.55), mid, { steps: 4 });
  await page.mouse.move(x(1.85), mid, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await st(page)).undo).toBe("Move points · Lane set 2");
  const after = (await st(page)).lanes;
  // At 100 bpm an eighth is 0.3 s, so 0.6 s holds to the grid; the 3.0 s points stay.
  expect(after.map((l) => l.at)).toEqual([[Math.round(1.8 * v.rate), Math.round(3.0 * v.rate)], [Math.round(1.8 * v.rate), Math.round(3.0 * v.rate)]]);
  await page.screenshot({ path: "test-results/lane-set.png" });
  // One ⌘Z takes back the move for both lanes.
  await page.keyboard.press("Control+KeyZ");
  await expect.poll(async () => (await st(page)).lanes.map((l) => l.at[0])).toEqual([Math.round(1.2 * v.rate), Math.round(1.2 * v.rate)]);
  // The same number on the same lanes takes them out.
  await page.getByTestId("lane-head").nth(0).click();
  await page.getByTestId("lane-head").nth(1).click({ modifiers: ["Shift"] });
  await page.keyboard.press("2");
  await expect.poll(async () => (await st(page)).lanes.map((l) => l.set)).toEqual([undefined, undefined]);
  await expect(overlay).toHaveCount(0);
});
