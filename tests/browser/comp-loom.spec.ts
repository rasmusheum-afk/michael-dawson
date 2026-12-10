import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// The Compressor after the owner's LUFS compressor and gate artifact (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface"):
// the artifact's lanes, transfer curve, controls and figures, live on the channel.

type S = { mdSession: { view: { playhead: number }; project: { tracks: { id: string; modules: { threshold?: number; ratio?: number; autoGain?: boolean }[] }[] }; history: { undoLabel: string | null } } };

/** A phrase: a loud line, a soft line and a near-silent breath, 3 s at 48 kHz. */
function phrase(): Buffer {
  const fs = 48_000;
  const x = new Float32Array(3 * fs);
  let s = 7;
  for (let i = 0; i < x.length; i++) {
    const t = i / fs;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const level = t < 0.2 ? 0 : t < 1.4 ? 0.5 : t < 2.6 ? 0.03 : 0;
    x[i] = level * Math.sin(2 * Math.PI * 196 * t) + (((s >>> 8) / 16_777_216) - 0.5) * 0.002;
  }
  return monoWav(x, fs);
}

const playhead = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.playhead);
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);

test("the Compressor draws the artifact's lanes and figures, seeks from them, compares with X and B, and every control is one step", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Phrase.wav", mimeType: "audio/wav", buffer: phrase() }]);
  await expect(page.getByTestId("channel-0")).toContainText("Phrase");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Phrase" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Phrase" }).click();
  const win = page.getByRole("dialog", { name: /^Compressor, channel/ });
  await expect(win.getByTestId("comp-status")).toHaveText(/^Drawn for the settings shown/, { timeout: 15_000 });
  // The window has the focus as it opens, and X is its own at once.
  await expect(win).toBeFocused();
  const original = win.getByRole("radio", { name: "Original" });
  const processed = win.getByRole("radio", { name: "Processed" });
  await page.keyboard.press("x");
  await expect(original).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("x");
  await expect(processed).toHaveAttribute("aria-checked", "true");
  // Auto gain-match's number is the gain measured over the whole song, also while stopped: the
  // new Compressor is measured as it goes in.
  await expect(win.getByTestId("auto-gain-db")).toHaveText(/^\+\d+\.\d dB$/, { timeout: 15_000 });
  await expect(win.getByTestId("auto-gain-db")).not.toHaveText("+0.0 dB");

  // The figures under the lanes, in the artifact's words.
  const stats = win.getByTestId("comp-stats");
  for (const t of ["Mean loudness", "Average deviation", "Gain-match", "Deepest reduction", "Peak guard"]) await expect(stats).toContainText(t);
  await expect(stats.locator(".md-loom-t").first().locator("b")).toHaveText(/^−\d+\.\d\d LUFS$/);
  const deepest = parseFloat((await stats.locator(".md-loom-t").nth(3).locator("b").innerText()).replace("−", "-"));
  expect(deepest).toBeLessThan(-3);
  await expect(win.getByTestId("comp-time")).toHaveText(/^0:00 \/ 0:0\d$/);

  // Click in the lanes: the playhead goes there. The arrows move it a second.
  const lanes = win.getByTestId("comp-lanes");
  const b = (await lanes.boundingBox())!;
  const before = await playhead(page);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect.poll(() => playhead(page)).not.toBe(before);
  const mid = await playhead(page);
  await expect(lanes).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playhead(page)).toBe(mid + 48_000);
  await page.keyboard.press("Home");
  await expect(win.getByTestId("comp-time")).toHaveText(/^0:00 \//);

  // X switches to the original and back; B holds it; D holds only what the compressor changes.
  const heard = () => page.evaluate(() => (window as unknown as { mdSession: { compAudition?: { mode: string } } }).mdSession.compAudition?.mode ?? null);
  await expect(processed).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("x");
  await expect(original).toHaveAttribute("aria-checked", "true");
  await expect(win.getByTestId("comp-status")).toHaveText(/^Playing the original/);
  await page.keyboard.press("x");
  await expect(processed).toHaveAttribute("aria-checked", "true");
  await page.keyboard.down("b");
  await expect(original).toHaveAttribute("aria-checked", "true");
  await page.keyboard.up("b");
  await expect(processed).toHaveAttribute("aria-checked", "true");
  await page.keyboard.down("d");
  await expect.poll(heard).toBe("removed");
  await expect(win.getByTestId("comp-difference")).toBeVisible();
  await expect(win.getByTestId("comp-status")).toHaveText(/^Playing only what the compressor changes/);
  await page.keyboard.up("d");
  await expect.poll(heard).toBe(null);
  await expect(win.getByTestId("comp-difference")).toHaveCount(0);
  // Latched on Original with X, a B or a D let go goes back to Original, not to Processed.
  await page.keyboard.press("x");
  await page.keyboard.down("b");
  await page.keyboard.up("b");
  await expect(original).toHaveAttribute("aria-checked", "true");
  await page.keyboard.down("d");
  await expect.poll(heard).toBe("removed");
  await page.keyboard.up("d");
  await expect.poll(heard).toBe("original");
  await page.keyboard.press("x");
  await expect.poll(heard).toBe(null);

  // A control from the keyboard is one step, heard and drawn at once; the curve says so. Its
  // value is spoken with its unit; ⌥ moves it by a fine step.
  const ratio = win.getByRole("slider", { name: "Ratio" });
  await expect(ratio).toHaveAttribute("aria-valuetext", "3.0 to 1");
  await ratio.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => undo(page)).toBe("Compressor ratio · Phrase");
  expect((await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.modules[0]!.ratio))).toBeCloseTo(3.1, 6);
  await expect(win.getByTestId("comp-transfer")).toHaveAttribute("aria-label", /ratio 3\.1 to 1/);
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.modules[0]!.ratio)).toBe(3.11);
  await expect(ratio).toHaveAttribute("aria-valuetext", "3.11 to 1");
  await expect(win.getByRole("slider", { name: "Threshold", exact: true })).toHaveAttribute("aria-valuetext", "−24.0 LUFS");
  // Knee Q keeps its capital in the undo step.
  await win.getByRole("slider", { name: "Knee Q (curve shape)" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => undo(page)).toBe("Compressor knee Q · Phrase");
  // The gate's controls are named apart from the compressor's.
  await expect(win.getByRole("slider", { name: "Gate threshold" })).toHaveAttribute("aria-valuenow", "-50");
  await win.getByRole("slider", { name: "Gate range" }).focus();
  await page.keyboard.press("End");
  await expect.poll(() => undo(page)).toBe("Compressor gate range · Phrase");
  await expect(win.getByRole("slider", { name: "Gate range" })).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByRole("slider", { name: "Gate range" })).toHaveAttribute("aria-valuenow", "30");

  // Auto gain-match on: manual makeup waits, and the gain shows beside the switch. Off, it is one
  // step and makeup is free.
  const auto = win.getByTestId("auto-gain");
  await expect(auto).toBeChecked();
  await expect(win.getByTestId("auto-gain-db")).toHaveText(/^[+−]?\d+\.\d dB$/);
  await expect(win.getByTestId("comp-makeupDb")).toBeDisabled();
  // Pressed, a resting control changes nothing and says why.
  const steps = await undo(page);
  await win.getByTestId("comp-makeupDb").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("status")).toHaveText("Auto gain-match sets the output level; switch it off to use Manual makeup.");
  expect(await undo(page)).toBe(steps);
  await auto.click();
  await expect.poll(() => undo(page)).toBe("Auto-gain off · Compressor · Phrase");
  await expect(win.getByTestId("comp-makeupDb")).toBeEnabled();
  await expect(win.getByTestId("auto-gain-db")).toHaveCount(0);
  // The opening card has gone by now (it never takes a click); the picture is of the window.
  await expect(page.getByTestId("opening")).toHaveCount(0);
  await page.screenshot({ path: "test-results/comp-loom.png" });
});

test("on a group bus the Compressor's window says what works there, its lookahead rests and says why, and it follows a smaller browser", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Phrase.wav", mimeType: "audio/wav", buffer: phrase() }]);
  await expect(page.getByTestId("channel-0")).toContainText("Phrase");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New group bus" }).click();
  const group = page.getByRole("listitem", { name: "Group bus G1, Group 1" });
  await group.getByRole("button", { name: /^Add module to/ }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await group.getByRole("button", { name: /^Compressor/ }).click();
  const win = page.getByRole("dialog", { name: "Compressor, group bus G1 Group 1" });
  await expect(win).toBeFocused();
  // No lanes on a group bus yet: the hint names only X, B and D, and the lanes' Guide card is the
  // one without keys.
  await expect(win.getByTestId("comp-hint")).toHaveText("X switches Original and Processed; hold B to hear the original, D to hear only what the compressor changes. ? shows every key.");
  await expect(win.getByTestId("comp-lanes")).toHaveAttribute("data-guide", "comp-lanes-empty");
  // Lookahead rests here; pressed, it changes nothing and says why.
  const la = win.getByRole("slider", { name: "Lookahead" });
  await expect(la).toHaveAttribute("aria-disabled", "true");
  await la.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("status")).toHaveText("On a group bus the compressor runs on time, without lookahead: a group's delay is not made up yet.");
  // A smaller browser brings the window back into the page, below the top bar.
  await page.setViewportSize({ width: 900, height: 640 });
  await expect.poll(async () => {
    const r = (await win.boundingBox())!;
    const bar = (await page.locator(".md-topbar").boundingBox())!;
    return [r.x >= 8 && r.x + r.width <= 892 && r.y >= bar.y + bar.height && r.y + r.height <= 632, r.x, r.y, r.width, r.height, bar.y + bar.height].join(" ");
  }).toMatch(/^true /);
  await page.screenshot({ path: "test-results/comp-loom-group.png" });
});
