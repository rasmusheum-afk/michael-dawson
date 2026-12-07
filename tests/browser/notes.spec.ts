import { expect, test } from "@playwright/test";

// Phase 3, the notes card (docs/spec/systems/recording-clips-notes.md): ⌥⌘N, one line, Return
// appends a dated entry with its context to Notes/usability.md.

test("⌥⌘N opens the card and Return appends the note with its context", async ({ page }) => {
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
  await page.getByRole("button", { name: "New channel" }).hover();
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  const card = page.getByRole("textbox", { name: "Note" });
  await expect(card).toBeFocused();
  await card.fill("The compressor curve needs bigger points");
  await card.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("Note saved to Notes/usability.md in Private storage in this browser.");
  await expect(card).toBeHidden();
  for (const text of ["Second note", "Third note"]) {
    await page.keyboard.press("ControlOrMeta+Alt+KeyN");
    await page.getByRole("textbox", { name: "Note" }).fill(text);
    await page.getByRole("textbox", { name: "Note" }).press("Enter");
    await expect(page.getByRole("textbox", { name: "Note" })).toBeHidden();
  }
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
  expect(md).toContain("- Under the pointer: New channel");
  expect(md).toContain("- Last steps: Add channel → Add Compressor · Channel 1");
  expect(md.indexOf("Second note")).toBeLessThan(md.indexOf("Third note"));
  // Esc closes the card without writing.
  await page.keyboard.press("ControlOrMeta+Alt+KeyN");
  await page.getByRole("textbox", { name: "Note" }).fill("never written");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Note" })).toBeHidden();
});
