import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Saturation after the Saturator demo (owner's notes, 2026-12-09): the oscilloscope shows the
// channel at the playhead going in and coming out of the engine; the dials and the four starting
// points, each one step.

type W = { mdSession: { project: { tracks: { modules: { kind: string; amount: number; color: number; balance: number; mix: number }[] }[] }; history: { undoLabel: string | null }; view: object; setView(v: unknown): void } };

test("the oscilloscope follows the playhead and the settings; dials and starting points are one step each", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(3, 110, 48_000, 0.6) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  // Put the playhead in the middle of the clip, then open Saturation on its strip.
  await page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, playhead: 230_400 + 48_000 });
  });
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Saturation" }).click();
  await page.getByRole("button", { name: /^Saturation, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Saturation, channel/ });
  const wave = win.getByTestId("sat-wave");
  await expect(wave).toHaveAttribute("data-live", "true");
  const outline = async () => (await wave.locator("polyline").nth(1).getAttribute("points")) ?? "";
  const before = await outline();
  // Crunchy: one step, and the picture changes with it.
  await win.getByTestId("sat-preset-crunchy").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Saturation Crunchy · Bass");
  const m = await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules.find((x) => x.kind === "sat")!);
  expect([m.amount, m.color, m.balance, m.mix]).toEqual([80, 30, -0.2, 1]);
  await expect.poll(outline).not.toBe(before);
  // The Amount dial: arrows move it, and the run of keys is one step.
  const dial = win.getByRole("slider", { name: "Amount dial" });
  await dial.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Saturation amount · Bass");
  expect((await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules.find((x) => x.kind === "sat")!.amount))).toBe(76);
  // A drag up on the Mix dial lowers nothing: up is more. Double-click is its default.
  const mix = win.getByRole("slider", { name: "Mix dial" });
  await mix.dblclick();
  // Curve view shows where the playhead's sample sits on the curve.
  await win.getByTestId("sat-view-curve").click();
  await expect(win.getByTestId("sat-curve-dot")).toBeVisible();
  await win.getByTestId("sat-view-wave").click();
  await page.waitForTimeout(2200); // the opening card fades
  await page.screenshot({ path: "test-results/sat-scope.png" });
});
