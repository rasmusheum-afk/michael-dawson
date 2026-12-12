import { expect, test } from "@playwright/test";
import { clipX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Importing files as takes of a channel (owner's Phase 4 notes; p. 30 take families).

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("⌥-click Import adds files as takes of the selected channel; ↓ on a clip tries them", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox 1.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Vox 1");
  await page.getByTestId("channel-0").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import audio" }).click({ modifiers: ["Alt"] });
  await (await chooser).setFiles([
    { name: "Vox 2.wav", mimeType: "audio/wav", buffer: sineWav(3, 247) },
    { name: "Vox 3.wav", mimeType: "audio/wav", buffer: sineWav(3, 262) },
  ]);
  await expect(page.getByTestId("takes-0")).toHaveText("2 takes · ↑ ↓");
  await expect(page.getByTestId("channel-1")).toHaveCount(0);
  // Select the clip and press ↓: the first imported take is put in for the clip's stretch.
  const canvas = page.getByTestId("deck-canvas");
  await canvas.click({ position: { x: await clipX(page), y: 108 + 15 } });
  await page.keyboard.press("ArrowDown");
  const takes = await page.evaluate(() => (window as unknown as { mdSession: { project: { pool: { id: string; name: string }[]; tracks: { takes: { source: string }[] }[] } } }).mdSession.project);
  const names = takes.tracks[0]!.takes.map((k) => takes.pool.find((s) => s.id === k.source)!.name);
  expect(names).toEqual(["Vox 2"]);
  await page.screenshot({ path: "test-results/import-takes.png" });
});
