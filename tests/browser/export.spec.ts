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
  await expect(page.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("export-readings-stereo")).toContainText("LUFS");
  await expect(page.getByTestId("export-readings-stereo")).toContainText("dBTP");
  await expect(page.getByTestId("export-readings-stereo")).toContainText("3.0 s");
  const hash = (await page.getByTestId("export-hash-stereo").textContent())!;
  await page.screenshot({ path: "test-results/export.png" });

  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save the Stereo mix" }).click()]);
  expect(download.suggestedFilename()).toBe("Mix Stereo 32f.wav");
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(bytes.readUInt16LE(20)).toBe(3); // float
  const fileHash = await page.evaluate((data) => {
    const s = (window as unknown as { mdSession: { engine: { hash(a: Float32Array): string } } }).mdSession;
    const u = new Uint8Array(data);
    return s.engine.hash(new Float32Array(u.buffer.slice(44)));
  }, [...bytes]);
  expect(fileHash).toBe(hash);
  await expect(dlg.getByRole("status")).toHaveText("Saved Mix Stereo 32f.wav through the browser's downloads.");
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
  await expect(page.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save the Stereo mix" }).click()]);
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.readUInt16LE(20)).toBe(1); // PCM
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.length).toBe(44 + 60 * 48_000 * 2 * 2);
});

test("exports the Mix as Opus in an Ogg file that decodes to the rendered length and level", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 440) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("button", { name: "Export" }).click();
  const dlg = page.getByRole("dialog", { name: "Export" });
  await dlg.getByLabel("Opus").check();
  await expect(dlg.getByLabel("16-bit")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Render" }).click();
  await expect(page.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 15_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save the Stereo mix" }).click()]);
  expect(download.suggestedFilename()).toBe("Mix Stereo.opus");
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.subarray(0, 4).toString()).toBe("OggS");
  expect(bytes.subarray(28, 36).toString()).toBe("OpusHead");
  // The browser's own decoder reads it back: 3 s long, the tone at about the rendered level.
  const back = await page.evaluate(async (data) => {
    const ctx = new OfflineAudioContext(2, 48_000, 48_000);
    const buf = await ctx.decodeAudioData(new Uint8Array(data).buffer);
    const x = buf.getChannelData(0);
    let s = 0;
    for (let i = 24_000; i < 120_000; i++) s += x[i]! * x[i]!;
    return { length: buf.length, rate: buf.sampleRate, rms: Math.sqrt(s / 96_000) };
  }, [...bytes]);
  expect(Math.abs(back.length / back.rate - 3)).toBeLessThan(0.01);
  expect(back.rms).toBeGreaterThan(0.05);
  await expect(dlg.getByRole("status")).toHaveText("Saved Mix Stereo.opus through the browser's downloads.");
});

test("renders Mono, Stereo and Binaural in one go: one channel for Mono, and a change drops the renders", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("button", { name: "Export" }).click();
  const dlg = page.getByRole("dialog", { name: "Export" });
  await expect(dlg.getByTestId("export-mix-stereo")).toBeChecked();
  await dlg.getByTestId("export-mix-mono").check();
  await dlg.getByTestId("export-mix-binaural").check();
  await dlg.getByRole("button", { name: "Render" }).click();
  for (const m of ["mono", "stereo", "binaural"]) await expect(page.getByTestId(`export-readings-${m}`)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("export-readings-mono")).toContainText("1 channel");
  await expect(page.getByTestId("export-readings-binaural")).toContainText("2 channels");
  const hashes = await Promise.all(["stereo", "binaural"].map((m) => page.getByTestId(`export-hash-${m}`).textContent()));
  expect(hashes[0]).not.toBe(hashes[1]);
  const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save the Mono mix" }).click()]);
  expect(download.suggestedFilename()).toBe("Mix Mono 24-bit.wav");
  const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
  expect(bytes.readUInt16LE(22)).toBe(1);
  expect(bytes.length).toBe(44 + 2 * 48_000 * 3);
  // Any change to the project and the renders are gone, never saved stale.
  await page.getByRole("button", { name: "Mute Tone" }).click();
  await expect(page.getByTestId("export-readings-stereo")).toHaveCount(0);
  await expect(dlg.getByRole("button", { name: "Render" })).toBeVisible();
});
