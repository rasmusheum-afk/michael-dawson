import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 6, Smart-rider (docs/spec/modules/smart-rider.md; pp. 67–69): added on a channel, it
// analyses in the background, lists what it found, and the review keys pin rides; hold B and D.

type W = { mdSession: { project: { tracks: { modules: { kind: string; pins?: unknown[] }[] }[] }; history: { undoLabel: string | null }; riderAudition?: { mode: string } } };

/** A sung line with a loud phrase and two planted clicks. */
function voice(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 6);
  for (const [a, b, g] of [[0.2, 1.8, 0.5], [2.2, 3.8, 1], [4.2, 5.8, 0.5]] as const) {
    for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) {
      const t = i / rate;
      x[i] = 0.3 * g * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 440 * t));
    }
  }
  for (const c of [1.1, 4.9]) for (let j = 0; j < 20; j++) x[Math.round(c * rate) + j]! += j % 2 ? -0.9 : 0.9;
  return monoWav(x, rate);
}

const pins = (page: Page) => page.evaluate(() => ((window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.pins ?? []).length);

test("Smart-rider finds the clicks and the loud phrase; N, Return and Delete pin rides; B and D are holds", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("rider-reads")).toHaveText("Reads: after the clips · Writes: fader lane");
  await expect(win.getByTestId("rider-state")).toHaveText(/^Ready/, { timeout: 15_000 });
  await expect(win.getByTestId("rider-chip-click")).toHaveText("Clicks 2");
  await expect(win.getByTestId("rider-chip-phrase")).toHaveText("Phrases 1");
  await expect(win.getByTestId("rider-net")).toContainText("deepest cut −");
  // A value out of range is refused in words and changes nothing.
  const intensity = win.getByRole("spinbutton", { name: "Intensity in %", exact: true });
  const label = await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
  await intensity.fill("300");
  await intensity.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Intensity goes from 0 to 200 %.");
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe(label);
  // Switching a detector off only scales its rides: nothing is analysed again.
  await win.getByRole("button", { name: "Transients detector" }).click();
  await expect(win.getByTestId("rider-state")).toHaveText(/^Ready/);
  await expect(win.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByRole("option")).toHaveCount(3);

  // The review: show the clicks, step to the first with N, Return pins it as it is.
  await win.getByTestId("rider-chip-click").click();
  await win.getByTestId("rider-events").focus();
  await page.keyboard.press("n");
  await expect(win.getByRole("option", { selected: true })).toContainText("0:01.10");
  await page.keyboard.press("Enter");
  expect(await pins(page)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Accept ride · Click at 0:01.10 · Smart-rider · Vox");
  await expect(win.getByRole("option", { selected: true })).toContainText("pinned");
  // N to the second, Delete dismisses it (pinned flat).
  await page.keyboard.press("n");
  await page.keyboard.press("Delete");
  expect(await pins(page)).toBe(2);
  // Delete on a pinned one gives it back.
  await page.keyboard.press("Delete");
  expect(await pins(page)).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await pins(page)).toBe(2);

  // B and D are holds: held, they change what plays; released, they end.
  await win.getByTestId("rider-events").focus();
  await page.keyboard.down("b");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.riderAudition?.mode ?? null)).toBe("bypass");
  await page.keyboard.up("b");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.riderAudition?.mode ?? null)).toBe(null);
  await page.keyboard.down("d");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.riderAudition?.mode ?? null)).toBe("removed");
  // Released with the focus elsewhere, the hold still ends.
  await page.getByRole("tab", { name: "Desk" }).focus();
  await page.keyboard.up("d");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.riderAudition?.mode ?? null)).toBe(null);
  await page.screenshot({ path: "test-results/rider-window.png" });

  // The Automation room draws the ride under the channel's fader; ⌥-click a pinned region gives it back.
  await page.getByRole("tab", { name: "Automation" }).click();
  const ride = page.getByTestId("ride-lane").locator("canvas");
  await expect(ride).toHaveAttribute("aria-label", /3 events, 2 pinned regions/);
  const x = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: { t0: number; pps: number }; project: { rate: number; tracks: { modules: { kind: string; pins?: { from: number; to: number }[] }[] }[] } } }).mdSession;
    const pin = s.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.pins![0]!;
    return (((pin.from + pin.to) / 2 - s.view.t0) / s.project.rate) * s.view.pps;
  });
  await page.keyboard.down("Alt");
  await ride.click({ position: { x, y: 30 } });
  await page.keyboard.up("Alt");
  expect(await pins(page)).toBe(1);
  await expect(ride).toHaveAttribute("aria-label", /1 pinned region/);
  await page.screenshot({ path: "test-results/rider-automation.png" });
});
