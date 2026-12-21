import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Bypass a whole chain. A hold that bypasses every module on a
// strip, or on all strips, while held, so the dry mix is one key away." B is always a hold.

type S = { mdSession: { chainHold: { strips: string[] | "all"; name: string } | null; history: { undoLabel: string | null; steps?: number } } };

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("hold B on a selected strip bypasses its chain while held; ⇧B every strip; nothing is recorded", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(2, 300) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Vox");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Vox" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  const before = await page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
  // The master selected: B says what to do instead, and holds nothing.
  await page.getByRole("listitem", { name: "Master" }).click({ position: { x: 20, y: 12 } });
  await page.keyboard.down("b");
  await expect(page.getByTestId("status")).toContainText("Hold B on a channel, group or aux strip");
  await expect(page.getByTestId("chain-hold")).toHaveCount(0);
  await page.keyboard.up("b");
  await page.getByRole("listitem", { name: /Channel 1, Vox/ }).locator(".md-head").click();
  await page.keyboard.down("b");
  await expect(page.getByTestId("chain-hold")).toHaveText("B · bypassed: Vox");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: "test-results/chain-hold.png" });
  await page.keyboard.up("b");
  await expect(page.getByTestId("chain-hold")).toHaveCount(0);
  await page.keyboard.down("Shift");
  await page.keyboard.down("B");
  await expect(page.getByTestId("chain-hold")).toHaveText("B · bypassed: every strip");
  await page.keyboard.up("B");
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("chain-hold")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe(before);
});
