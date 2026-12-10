import { expect, test } from "@playwright/test";

// The notes bank (docs/spec/systems/recording-clips-notes.md; owner, 2026-12-07): ⌥⌘N opens a
// window of its own listing every note; Return appends a dated entry with its context to
// Notes/usability.md and the note joins the list at the top.

test("⌥⌘N opens the notes bank and Return appends the note with its context", async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Channel 1" }).click();
  // The Compressor's window opens beside its strip, over the + buttons: point at a tile instead.
  await page.getByRole("button", { name: "Utility, Channel 1" }).hover();
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  const card = page.getByRole("textbox", { name: "Note" });
  await expect(card).toBeFocused();
  await card.fill("The compressor curve needs bigger points");
  await card.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("Note saved to Notes/usability.md in Private storage in this browser.");
  await expect(card).toHaveValue("");
  await expect(page.getByTestId("note-row")).toHaveCount(1);
  for (const text of ["Second note", "Third note"]) {
    await card.fill(text);
    await card.press("Enter");
    await expect(card).toHaveValue("");
  }
  // The bank lists them newest first, and is the same after closing and opening again.
  await expect(page.getByTestId("note-row")).toHaveCount(3);
  await expect(page.getByTestId("note-row").first()).toContainText("Third note");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  await expect(page.getByTestId("note-row")).toHaveCount(3);
  await expect(page.getByTestId("note-row").last()).toContainText("The compressor curve needs bigger points");
  await page.keyboard.press("Escape");
  const md = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
    const f = await (await (await root.getDirectoryHandle("Notes")).getFileHandle("usability.md")).getFile();
    return f.text();
  });
  expect(md.startsWith("# Usability notes")).toBe(true);
  expect(md.match(/^## \d{4}-\d\d-\d\d \d\d:\d\d$/gm)).toHaveLength(3);
  expect(md).toContain("The compressor curve needs bigger points");
  expect(md).toContain("- Room: Desk");
  expect(md).toContain("- Open modules: comp on Channel 1:");
  expect(md).toContain("- Under the pointer: Utility, Channel 1");
  expect(md).toContain("- Last steps: Add channel → Add Compressor · Channel 1");
  expect(md.indexOf("Second note")).toBeLessThan(md.indexOf("Third note"));
  // Esc closes the card without writing.
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  await page.getByRole("textbox", { name: "Note" }).fill("never written");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Note" })).toBeHidden();
});
