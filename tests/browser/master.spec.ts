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
  const release = win.getByRole("spinbutton", { name: /Release/ });
  await release.fill("300");
  await release.press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { master?: { modules: { kind: string; releaseMs?: number }[] } } } }).mdSession.project.master?.modules[0]?.releaseMs)).toBe(300);
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(win).toBeVisible();
  await page.screenshot({ path: "test-results/master-compressor.png" });
});
