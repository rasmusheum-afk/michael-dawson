import { expect, test } from "@playwright/test";
import { clipX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: H as a mentor (MD's own words explained, lead then body, every
// shortcut), and a troubleshooting guide in the FAQ.

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(4, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Copied into the Audio Library/);
});

test("a card explains the MD word it uses, lists every key, and Help gives the lead then the body", async ({ page }) => {
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.keyboard.press("h");
  const card = page.getByTestId("guide-card");
  // The clip's lower half: all of its keys, snapping and nudging included, and the magnet explained.
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const row = (await page.getByTestId("channel-0").boundingBox())!;
  await page.mouse.move(box.x + (await clipX(page, 0, 0.5)), row.y + row.height * 0.75);
  await expect(card.getByRole("heading")).toHaveText("Lower half of a clip");
  await expect(card.getByRole("list", { name: "Keys" })).toContainText("⇧G / ⌥G");
  await expect(card.getByTestId("guide-more-keys")).toHaveText("4 more keys: ⇧H");
  await expect(card.getByTestId("guide-term")).toContainText("Magnet in Michael Dawson");
  await expect(card.getByTestId("guide-term")).toBeInViewport();
  await page.screenshot({ path: "test-results/v8-mentor-card.png" });
  // ⇧H from the card: the control's whole entry, then the words it uses, each lead then body.
  await page.keyboard.press("Shift+H");
  const help = page.getByRole("dialog", { name: "Help and FAQ" });
  await expect(help).toBeVisible();
  // It opens on the control's whole entry: every key, then the words it uses, lead then body.
  const entry = help.getByTestId("faq-article");
  await expect(entry.getByRole("heading", { level: 2 })).toHaveText("Lower half of a clip");
  await expect(entry.getByRole("list", { name: "Keys", exact: true })).toContainText("⌥⌘← / ⌥⌘→ nudge 1 ms");
  await expect(entry.getByTestId("words-here")).toContainText("Magnet.");
  await help.getByTestId("faq-search").fill("hatched");
  await expect(help.getByTestId("faq-count")).toBeVisible();
  await help.getByRole("button", { name: "A part stays hatched and never finishes" }).click();
  await expect(help.getByTestId("faq-article").locator("p.md-faq-lead")).toContainText("Hatched means its render is out of date");
  await help.getByTestId("faq-search").fill("");
  await expect(help.getByRole("region", { name: "Troubleshooting" })).toBeVisible();
  await expect(help.getByRole("region", { name: "Words MD uses" })).toBeVisible();
  await help.getByRole("button", { name: "What does “Set” mean?" }).click();
  const art = help.getByTestId("faq-article");
  await expect(art.locator("p.md-faq-lead")).toContainText("A Set is clips on any channels grouped on the Deck");
  await expect(art).toContainText("It is not a Group bus");
  await expect(art.getByRole("list", { name: "Keys", exact: true })).toContainText("⌘G make a set");
  await page.screenshot({ path: "test-results/v8-mentor-help.png" });
});
