import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, the Mix export (docs/spec/panels/export.md): render offline with progress, readings
// before writing, the file's audio hash equals the render's hash, and a cancel writes nothing.

test.beforeEach(async ({ page }) => {
  // Headless Chromium cannot answer a save dialog, so the test uses the download route.
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
});

test("exports the Mix as 32-bit float with readings, and the file holds exactly the rendered audio", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("button", { name: "Export" }).click();
  const dlg = page.getByRole("dialog", { name: "Export" });
  await dlg.getByLabel("32-bit float").check();
  await dlg.getByRole("button", { name: "Render" }).click();
  await expect(page.getByTestId("export-readings")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("export-readings")).toContainText("LUFS");
  await expect(page.getByTestId("export-readings")).toContainText("dBTP");
  await expect(page.getByTestId("export-readings")).toContainText("3.0 s");
  const hash = (await page.getByTestId("export-hash").textContent())!;
  await page.screenshot({ path: "test-results/export.png" });

  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save…" }).click()]);
  expect(download.suggestedFilename()).toBe("Mix 32f.wav");
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(bytes.readUInt16LE(20)).toBe(3); // float
  const fileHash = await page.evaluate((data) => {
    const s = (window as unknown as { mdSession: { engine: { hash(a: Float32Array): string } } }).mdSession;
    const u = new Uint8Array(data);
    return s.engine.hash(new Float32Array(u.buffer.slice(44)));
  }, [...bytes]);
  expect(fileHash).toBe(hash);
  await expect(dlg.getByRole("status")).toHaveText("Saved Mix 32f.wav through the browser's downloads.");
});

test("a cancelled export writes nothing; a 16-bit export is dithered PCM", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Long.wav", mimeType: "audio/wav", buffer: sineWav(60, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  await page.getByRole("button", { name: "Export" }).click();
  const dlg = page.getByRole("dialog", { name: "Export" });
  let downloads = 0;
  page.on("download", () => downloads++);
  await dlg.getByRole("button", { name: "Render" }).click();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg.getByRole("status")).toHaveText("Export cancelled. Nothing was written.");
  await expect(dlg.getByRole("button", { name: "Render" })).toBeVisible();
  expect(downloads).toBe(0);

  await dlg.getByLabel("16-bit").check();
  await dlg.getByRole("button", { name: "Render" }).click();
  await expect(page.getByTestId("export-readings")).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save…" }).click()]);
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.readUInt16LE(20)).toBe(1); // PCM
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.length).toBe(44 + 60 * 48_000 * 2 * 2);
});
