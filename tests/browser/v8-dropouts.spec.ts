import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Never a dropout while working. Adding or removing a module,
// opening a window, previewing in the Audio Library and saving must not interrupt playback. Add a
// test that counts underruns during each, and a dropout count on the status line when one happens."

type S = { mdSession: { playing: boolean; dropouts: number; libPreview: string | null } };
const st = (page: Page) => page.evaluate(() => { const s = (window as unknown as S).mdSession; return { playing: s.playing, dropouts: s.dropouts, preview: s.libPreview }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("adding and removing a module, opening a window, previewing in the Library and saving play on with no underrun", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(30, 220) },
    { name: "Hit.wav", mimeType: "audio/wav", buffer: sineWav(1, 880) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Hit");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(true);
  await page.waitForTimeout(700);
  // Add a module.
  await page.getByRole("button", { name: "Add module to Pad" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.waitForTimeout(500);
  // Open its window, then remove it from there.
  await page.getByRole("button", { name: /^EQ, Pad/ }).click();
  const win = page.getByRole("dialog", { name: /^EQ/ });
  await expect(win).toBeVisible();
  await page.waitForTimeout(500);
  await win.getByRole("button", { name: "Remove" }).click();
  await page.waitForTimeout(500);
  // Preview in the Library: it plays beside the song.
  await page.getByRole("button", { name: "Library" }).click();
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await lib.getByTestId("lib-chan-1").click();
  await lib.getByTestId("lib-file-Hit.wav").click();
  await expect.poll(async () => (await st(page)).preview).toBe("Hit.wav");
  await page.waitForTimeout(500);
  await page.keyboard.press("Escape");
  // Save.
  await page.keyboard.press("ControlOrMeta+s");
  const dialog = page.getByRole("dialog", { name: "Save project" });
  await dialog.getByLabel("Project name").fill("Dropouts");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("save-state")).toHaveText("Saved");
  await page.waitForTimeout(800);
  const end = await st(page);
  expect(end.playing).toBe(true);
  expect(end.dropouts).toBe(0);
  await expect(page.getByTestId("dropouts")).toHaveCount(0);
});

test("a dropout is counted and shown on the status line", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(30, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(true);
  await page.waitForTimeout(500);
  // Hold the page's thread for 1.5 s: the ring runs dry.
  await page.evaluate(() => { const t = performance.now(); while (performance.now() - t < 1500) { /* busy */ } });
  await expect(page.getByTestId("dropouts")).toHaveText(/^Dropouts: [1-9]/, { timeout: 5000 });
  await expect(page.getByTestId("status")).toContainText("Playback dropped out");
  // The count is the player's since the app opened: a clean play after it adds nothing (a bug
  // scan of revision 8 found every later play reported the earlier dropouts again).
  await page.waitForTimeout(600);
  const counted = (await st(page)).dropouts;
  // One stall is one dropout (or two when the feed is still catching up), not one per block.
  expect(counted).toBeLessThanOrEqual(3);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(false);
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Space");
    await expect.poll(async () => (await st(page)).playing).toBe(true);
    await page.waitForTimeout(1200);
    await page.keyboard.press("Space");
    await expect.poll(async () => (await st(page)).playing).toBe(false);
  }
  expect((await st(page)).dropouts).toBe(counted);
  await expect(page.getByTestId("dropouts")).toHaveText(`Dropouts: ${counted}`);
});
