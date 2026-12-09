import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The compressor reads RMS or peak over a window as well as loudness (owner's notes, 2026-12-09).

type W = { mdSession: { project: { tracks: { modules: { kind: string; measure?: string }[] }[] }; history: { undoLabel: string | null } } };

test("RMS and peak detectors: one step each, the axis in dBFS, and the gain moves while playing", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Tone" }).click();
  const measure = page.getByRole("combobox", { name: "What the input axis measures" });
  await expect(measure.locator("option")).toHaveText(["Loudness, momentary (400 ms)", "Loudness, short-term (3 s)", "RMS over 10 ms", "RMS over 50 ms", "RMS over 300 ms", "Peak over 1 ms", "Peak over 10 ms", "Peak over 100 ms"]);
  await measure.selectOption("peak-10");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Compressor measure · Tone");
  expect(await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules[0]!.measure)).toBe("peak-10");
  const curve = page.getByRole("img", { name: /^Compressor curve/ });
  await expect(curve).toHaveAttribute("aria-label", /input against output in dBFS/);
  // Hold everything above −20 dBFS there; a −6 dBFS peak sine is pulled down while playing.
  const c = (await curve.boundingBox())!;
  const px = (db: number) => c.x + 8 + ((db + 60) / 60) * (c.width - 16);
  const py = (db: number) => c.y + c.height - 8 - ((db + 60) / 60) * (c.height - 16);
  await page.mouse.dblclick(px(-20), py(-20));
  await page.mouse.move(px(0), py(0));
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(px(0), py(0) + (i * (py(-20) - py(0))) / 8);
  await page.mouse.up();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByTestId("gain-change")).not.toHaveText(/^Gain change\s*0\.0 dB$/, { timeout: 5_000 });
  await page.getByRole("button", { name: "Stop" }).click();
  await measure.selectOption("rms-300");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules[0]!.measure)).toBe("rms-300");
  await measure.selectOption("momentary");
  await expect(curve).toHaveAttribute("aria-label", /input against output in LUFS/);
});
