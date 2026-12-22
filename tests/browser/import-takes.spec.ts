import { expect, test } from "@playwright/test";
import { clipX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Importing files under a channel, ready to swap in (owner's notes, 2026-12-21).

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("⌥-click Import files audio under the selected channel; ↓ on a clip swaps it in", async ({ page }) => {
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
  await expect(page.getByTestId("status")).toContainText("Imported 2 files into Vox 1's folder");
  await expect(page.getByTestId("channel-1")).toHaveCount(0);
  // Select the clip and press ↓: the next file under the channel takes the clip's place.
  const canvas = page.getByTestId("deck-canvas");
  await canvas.click({ position: { x: await clipX(page), y: 108 + 15 } });
  await page.keyboard.press("ArrowDown");
  const names = () => page.evaluate(() => { const p = (window as unknown as { mdSession: { project: { pool: { id: string; name: string }[]; tracks: { clips: { source: string }[] }[] } } }).mdSession.project; return p.tracks[0]!.clips.map((k) => p.pool.find((s) => s.id === k.source)!.name); });
  await expect.poll(names).toEqual(["Vox 2"]);
  await page.keyboard.press("ArrowDown");
  await expect.poll(names).toEqual(["Vox 3"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(names).toEqual(["Vox 1"]);
  await page.screenshot({ path: "test-results/import-takes.png" });
});
