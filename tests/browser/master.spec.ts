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
  // Push 12 dB into the −1 dBTP ceiling.
  const push = win.getByRole("spinbutton", { name: "Push" });
  await push.fill("12");
  await push.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Maximizer · Push");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  const text = await page.getByTestId("max-readout").innerText();
  const out = Number(/→ (−?[\d.]+) dBTP/.exec(text)![1]!.replace("−", "-"));
  expect(out).toBeLessThanOrEqual(-1);
  // A value out of range is refused in words and changes nothing.
  const ceiling = win.getByRole("spinbutton", { name: "The ceiling" });
  await ceiling.fill("3");
  await ceiling.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("The ceiling must be from -12 to 0.");
  await page.screenshot({ path: "test-results/master-maximizer.png" });
  // One ⌘Z takes back Push.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid");
});

test("the Master Compressor opens the Compressor's window on the master, and its edits render the master again", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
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
  // The master has no lanes yet: the window says so, and its controls work as on a channel.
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
  await page.keyboard.press("Space");
  await expect(page.getByTestId("status")).toHaveText("On the master, auto gain-match has no whole-song measure yet: Manual makeup sets the Compressor's output level.");
  await expect(auto).not.toBeChecked();
  await win.getByRole("slider", { name: "Release", exact: true }).focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; releaseMs?: number }[] } } } }).mdSession.project.master?.modules[0]?.releaseMs)).toBe(300);
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(win).toBeVisible();
  await page.screenshot({ path: "test-results/master-compressor.png" });
});

test("the Master EQ adds bands from the keyboard, sends one to the Sides, makes it dynamic and reads out how much of the song it was active", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master EQ" }).click();
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  const win = page.getByRole("dialog", { name: "Master EQ, Master" });
  await expect(win).toBeVisible();
  // + Bell from the keyboard, then the arrows on the graph raise it 1 dB in two steps.
  await win.getByRole("button", { name: "+ Bell" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  await page.getByTestId("meq-graph").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("meq-graph")).toHaveAttribute("aria-label", /Band 1: Bell at 1.00 kHz, \+1(\.0)? dB, Both/);
  // A second band on the Sides; the graph says which line is which.
  await win.getByRole("button", { name: "+ High shelf" }).click();
  await win.getByRole("radio", { name: "Sides" }).check();
  await expect(page.getByTestId("meq-graph")).toHaveAttribute("aria-label", /Band 2: High shelf at 8.00 kHz, \+?0(\.0)? dB, Sides.*Middle is the solid line/);
  // Back to the bell: dynamic, louder than −40 dB, cut 3 dB.
  await win.getByRole("button", { name: /^Band 1:/ }).click();
  await win.getByRole("radio", { name: "Dynamic" }).check();
  const thr = win.getByRole("spinbutton", { name: /Threshold/ });
  await thr.fill("-40");
  await thr.press("Enter");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(page.getByTestId("meq-active")).toHaveText(/active \d+% of the song/);
  await expect(page.getByTestId("meq-readout")).toContainText("Sides to Middle");
  // A cut cannot be dynamic: the choice is not offered on it.
  await win.getByRole("button", { name: "+ Low cut" }).click();
  await expect(win.getByRole("radio", { name: "Dynamic" })).toHaveCount(0);
  await page.screenshot({ path: "test-results/master-eq.png" });
  // ⌘Z takes back the cut, one step.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid");
  const n = await page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; bands?: unknown[] }[] } } } }).mdSession.project.master?.modules[0]?.bands?.length);
  expect(n).toBe(2);
});

test("Master Metrics reads the whole song after the Maximizer, changes nothing, and closes back to its tile", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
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
  const table = page.getByTestId("metrics-table");
  await expect(table).toContainText("Integrated loudness");
  await expect(table).toContainText("Mono-fold loss");
  await expect(table).toContainText("DC offset");
  const tp = await table.getByRole("row", { name: /True peak/ }).innerText();
  // Add a Maximizer pushing 12 dB: Metrics stays last and reads under its −1 dBTP ceiling.
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  const kinds = await page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string }[] } } } }).mdSession.project.master?.modules.map((m) => m.kind));
  expect(kinds).toEqual(["maximizer", "metrics"]);
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  const max = page.getByRole("dialog", { name: "Maximizer, Master" });
  const push = max.getByRole("spinbutton", { name: "Push" });
  await push.fill("12");
  await push.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await master.getByRole("button", { name: /^Master Metrics/ }).click();
  await expect(win).toBeVisible();
  const after = await page.getByTestId("metrics-table").getByRole("row", { name: /True peak/ }).innerText();
  expect(after).not.toBe(tp);
  for (const v of after.match(/−?\d+\.\d/g)!) expect(Number(v.replace("−", "-"))).toBeLessThanOrEqual(-1);
  await page.screenshot({ path: "test-results/master-metrics.png" });
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(master.getByRole("button", { name: /^Master Metrics/ })).toBeFocused();
});

test("the master renders all three bounces, the active one first; the format switch plays a finished one at once; Link off re-renders only the format you hear", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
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
  // Link off, then Push: only stereo goes out of date; mono and binaural stay ready.
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  const win = page.getByRole("dialog", { name: "Maximizer, Master" });
  await win.getByRole("button", { name: /Turn Link off/ }).click();
  await expect(win.getByRole("button", { name: /Turn Link on/ })).toContainText("Unlinked · Stereo");
  const push = win.getByRole("spinbutton", { name: "Push" });
  await push.fill("6");
  await push.press("Enter");
  await expect(page.getByTestId("bounce-stereo")).not.toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-binaural")).toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-stereo")).toHaveAttribute("data-state", "solid", { timeout: 30_000 });
  await page.screenshot({ path: "test-results/master-bounces.png" });
});
