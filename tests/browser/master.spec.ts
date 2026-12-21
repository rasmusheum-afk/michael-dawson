import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 7: the master strip and the Maximizer, with real pointer and key events.

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("the Maximizer on the master renders in the background, reads out under its ceiling, and each edit is one step", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await expect(master).toBeVisible();
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  await expect(page.getByTestId("status")).toContainText("Add Maximizer · Master");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  const win = page.getByRole("dialog", { name: "Maximizer, Master" });
  await expect(win).toBeVisible();
  // Set by Push, then Push all the way: the true peak still stays under the −1 dBTP ceiling.
  await win.getByTestId("max-mode-push").click();
  await expect(page.getByTestId("status")).toContainText("Maximizer · set by Push");
  await win.getByTestId("max-k-push").focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("status")).toContainText("Maximizer · Push", { timeout: 5000 });
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  const tp = win.getByTestId("max-tiles").locator(".md-mq-tile", { hasText: "True peak, dBTP" }).locator(".md-mq-tv");
  await expect(tp).not.toHaveText("…");
  const out = Number((await tp.innerText()).replace("−", "-"));
  expect(out).toBeLessThanOrEqual(-1);
  // A value out of range is refused in words and changes nothing.
  await win.getByTestId("max-k-ceil").focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("status")).toContainText("Maximizer · Ceiling", { timeout: 5000 });
  await win.getByTestId("max-peaks").focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("status")).toHaveText("The ceiling goes from −6 to −0.1 dBTP.");
  await page.screenshot({ path: "test-results/master-maximizer.png" });
  // One ⌘Z takes back the ceiling, the next Push.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Maximizer · Ceiling");
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Maximizer · Push");
});

test("the Master Compressor opens the Compressor's window on the master, and its edits render the master again", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master Compressor" }).click();
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await master.getByRole("button", { name: /^Master Compressor/ }).click();
  const win = page.getByRole("dialog", { name: /^Compressor/ });
  await expect(win).toBeVisible();
  // Version 8: subtle mastering defaults, and the lanes are drawn from the whole mix.
  const mc = () => page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; threshold?: number; ratio?: number; knee?: number; gate?: { range: number } }[] } } } }).mdSession.project.master?.modules[0]);
  expect(await mc()).toMatchObject({ threshold: -18, ratio: 1.5, knee: 10, gate: { range: 0 } });
  await expect(win.getByTestId("comp-lanes")).toHaveAttribute("aria-label", /^Waveform, LUFS and gain over time/, { timeout: 20_000 });
  await expect(win.getByTestId("comp-status")).not.toBeEmpty();
  // No hint promises lane keys or X, B and D here; X changes nothing on the master.
  await expect(win.getByTestId("comp-hint")).toHaveCount(0);
  await expect(win).toBeFocused();
  await page.keyboard.press("x");
  await expect(win.getByRole("radio", { name: "Original" })).toHaveAttribute("aria-checked", "false");
  // Auto gain-match rests on the master, and says why when pressed.
  const auto = win.getByTestId("auto-gain");
  await expect(auto).not.toBeChecked();
  await expect(auto).toHaveAttribute("aria-disabled", "true");
  await auto.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("On the master, auto gain-match has no whole-song measure yet: Manual makeup sets the Compressor's output level.");
  await expect(auto).not.toBeChecked();
  await win.getByRole("slider", { name: "Release", exact: true }).focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; releaseMs?: number }[] } } } }).mdSession.project.master?.modules[0]?.releaseMs)).toBe(350);
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(win).toBeVisible();
  await page.screenshot({ path: "test-results/master-compressor.png" });
});

test("the Master EQ adds bands from the keyboard, sends one to the Side, makes it dynamic and reads out how much of the song it was active", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master EQ" }).click();
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  const win = page.getByRole("dialog", { name: "Master EQ, Master" });
  await expect(win).toBeVisible();
  // A bell from the keyboard, then the arrows on the graph raise it 1 dB, kept as one step.
  await win.getByTestId("meq-add-peaking").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  await page.getByTestId("meq-graph").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  // (The undo list, not the status: a render finishing says so there.)
  const undo = () => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string } } }).mdSession.history.undoLabel);
  await expect.poll(undo).toBe("Master EQ · gain");
  await expect(page.getByTestId("meq-graph")).toHaveAttribute("aria-label", /Selected: Band 1: Bell at 1 kHz, \+4\.0 dB/);
  // Mid/Side, and a second band on the Side; its chip says so.
  await win.getByTestId("meq-proc-ms").click();
  await win.getByTestId("meq-add-highshelf").click();
  await win.getByTestId("meq-acts").selectOption("side");
  await expect.poll(undo).toBe("Master EQ · acts on Side");
  await expect(win.getByTestId("meq-chip-2")).toHaveAccessibleName(/^Band S2: High shelf at 8 kHz, \+2\.0 dB, Q 0\.71, on Side/);
  // Back to the bell: dynamic, louder than −40 dB (the dial's bottom, then six tenths up).
  await win.getByTestId("meq-chip-1").click();
  await win.getByTestId("meq-dynamic").click();
  await win.getByTestId("meq-k-thr").focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 6; i++) await page.keyboard.press("PageUp");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; bands?: { dynamic: { thresholdDb: number } | null }[] }[] } } } }).mdSession.project.master?.modules[0]?.bands?.[0]?.dynamic?.thresholdDb)).toBe(-40);
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(page.getByTestId("meq-active")).toHaveText(/^Active \d+% of the song in stereo\.$/, { timeout: 20_000 });
  await expect(page.getByTestId("meq-tiles")).toContainText("Side relative to Mid");
  // A cut cannot be dynamic: the choice is not offered on it.
  await win.getByTestId("meq-add-highpass").click();
  await expect(win.getByTestId("meq-dynamic")).toHaveCount(0);
  await page.screenshot({ path: "test-results/master-eq.png" });
  // ⌘Z takes back the cut, one step.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid");
  const n = await page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; bands?: unknown[] }[] } } } }).mdSession.project.master?.modules[0]?.bands?.length);
  expect(n).toBe(2);
});

test("Master Metrics reads the master after the Maximizer, changes nothing, and closes back to its tile", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(6, 997) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master Metrics" }).click();
  await expect(page.getByTestId("status")).toContainText("Add Master Metrics · Master");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await master.getByRole("button", { name: /^Master Metrics/ }).focus();
  await page.keyboard.press("Enter");
  const win = page.getByRole("dialog", { name: "Master Metrics, Master" });
  const table = win.getByTestId("met-table");
  await expect(win.getByTestId("met-status")).toHaveText("Ready", { timeout: 30_000 });
  for (const row of ["LUFS", "RMS, dBFS", "Peak, dBTP", "L − R, dB", "S − M, dB", "Vocal − rest, LU", "Vocal − rest, 1–4 kHz"]) await expect(table.getByRole("rowheader", { name: new RegExp(`^${row}`) })).toBeVisible();
  await expect(win.getByTestId("met-tiles")).toContainText("Mono fold");
  await expect(win.getByTestId("met-tiles")).toContainText("DC offset");
  const peak = table.locator('tr[data-k="peak"] td:not(.md-tk)');
  const tp = await peak.allInnerTexts();
  // Add a Maximizer (into a −1 dBTP ceiling): Metrics stays last and reads under its ceiling.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  const kinds = await page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string }[] } } } }).mdSession.project.master?.modules.map((m) => m.kind));
  expect(kinds).toEqual(["maximizer", "metrics"]);
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await master.getByRole("button", { name: /^Master Metrics/ }).click();
  await expect(win).toBeVisible();
  await expect(win.getByTestId("met-status")).toHaveText("Ready", { timeout: 30_000 });
  await expect.poll(() => peak.allInnerTexts()).not.toEqual(tp);
  for (const v of await peak.allInnerTexts()) expect(Number(v.replace("−", "-"))).toBeLessThanOrEqual(-1);
  await expect(win.getByTestId("met-look")).toContainText("after the Maximizer, before the master fader");
  await page.screenshot({ path: "test-results/master-metrics.png" });
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(master.getByRole("button", { name: /^Master Metrics/ })).toBeFocused();
});

test("the master renders all three bounces, the active one first; the format switch plays a finished one at once; Link off re-renders only the format you hear", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  for (const f of ["mono", "stereo", "binaural"]) await expect(page.getByTestId(`bounce-${f}`)).toHaveAttribute("data-state", "solid", { timeout: 30_000 });
  await expect(page.getByTestId("status")).toContainText("All three bounces are ready");
  // Switching plays the finished mono bounce at once: no new render.
  await master.getByRole("radio", { name: /^Mono/ }).click();
  await expect(master.getByRole("radio", { name: /^Mono/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready");
  await master.getByRole("radio", { name: /^Stereo/ }).click();
  // Link off, then Feel: only stereo goes out of date; mono and binaural stay ready.
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  const win = page.getByRole("dialog", { name: "Maximizer, Master" });
  await win.getByTestId("max-link").click();
  await expect(win.getByTestId("max-link")).toHaveText("Link off");
  await win.getByTestId("max-feel-slow").click();
  await expect(page.getByTestId("status")).toContainText("Maximizer · Feel Slow");
  await expect(page.getByTestId("bounce-stereo")).not.toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-binaural")).toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-stereo")).toHaveAttribute("data-state", "solid", { timeout: 30_000 });
  await page.screenshot({ path: "test-results/master-bounces.png" });
});
