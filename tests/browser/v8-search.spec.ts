import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "One search for everything … so typing 'vox de-ess' jumps to it."

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("? then 'vox de-ess' and Enter opens Vox's Smart-rider; 'stems' opens Export", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(2, 300) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Vox");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Vox" }).click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "Shortcut sheet" });
  await sheet.getByTestId("sheet-search").fill("vox de-ess");
  await expect(sheet.getByTestId("sheet-places").getByRole("button").first()).toHaveText("Vox · Smart-rider");
  await page.keyboard.press("Enter");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("dialog", { name: /^Smart-rider/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Desk" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("?");
  await sheet.getByTestId("sheet-search").fill("stems");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Export" })).toBeVisible();
});
