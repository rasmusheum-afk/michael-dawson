import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Readable type and controls. One text-size setting separate from
// zoom, a contrast check of every plum token against WCAG AA, and every pressable thing drawn as
// pressable." (The contrast check is apps/web/src/tokens.test.ts.)

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("Text size makes every word larger, apart from the timeline's zoom, and is kept", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(2, 300) }]);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const size = () => page.evaluate(() => [parseFloat(getComputedStyle(document.body).fontSize), parseFloat(getComputedStyle(document.querySelector("[data-testid=projects-button]")!).fontSize), parseFloat(getComputedStyle(document.querySelector("[data-testid=status]")!).fontSize)]);
  const pps = () => page.evaluate(() => (window as unknown as { mdSession: { view: { pps: number } } }).mdSession.view.pps);
  const before = await size();
  const zoom = await pps();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByTestId("text-size").getByLabel("130 %").check();
  const after = await size();
  for (let i = 0; i < before.length; i++) expect(after[i]! / before[i]!).toBeCloseTo(1.3, 2);
  expect(await pps()).toBe(zoom);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "test-results/text-130.png" });
  // Kept in this browser.
  await page.reload();
  await expect(page.getByTestId("status")).toBeAttached();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  expect((await size())[0]! / before[0]!).toBeCloseTo(1.3, 2);
  // Pressable: a small button has a fill and an outline, a link-like one is underlined.
  const look = await page.evaluate(() => {
    const b = getComputedStyle(document.querySelector(".md-btn")!);
    return { border: b.borderTopStyle, bg: b.backgroundColor };
  });
  expect(look.border).toBe("solid");
  expect(look.bg).not.toBe("rgba(0, 0, 0, 0)");
});
