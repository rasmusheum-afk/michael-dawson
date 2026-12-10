import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The Compressor reads loudness, RMS or peak over its measuring window (owner's notes,
// 2026-12-09), in the window laid out after the owner's LUFS compressor and gate artifact
// (2026-12-10).

type M = { kind: string; detector?: string; windowMs?: number; threshold?: number };
type W = { mdSession: { project: { tracks: { id: string; modules: M[] }[] }; history: { undoLabel: string | null }; compGain(trackId: string, index: number): number } };

test("loudness, RMS and peak: one step each, the units follow, the window keeps to its range, and the gain moves while playing", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Tone" }).click();
  const win = page.getByRole("dialog", { name: /^Compressor/ });
  const undo = () => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
  const mod = () => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules[0]!);
  const reads = win.getByRole("combobox", { name: "What the compressor reads" });
  await expect(reads.locator("option")).toHaveText(["Loudness (LUFS)", "RMS (dBFS)", "Peak (dBFS)"]);
  await reads.selectOption("peak");
  await expect.poll(undo).toBe("Compressor reads peak · Tone");
  expect(await mod()).toMatchObject({ detector: "peak", windowMs: 200 });
  const curve = win.getByTestId("comp-transfer");
  await expect(curve).toHaveAttribute("aria-label", /threshold −24\.0 dBFS/);
  // RMS and peak read from 1 ms, a millisecond a step.
  const w = win.getByTestId("comp-windowMs");
  await expect(w).toHaveAttribute("aria-valuemin", "1");
  await w.focus();
  await page.keyboard.press("End");
  await expect.poll(undo).toBe("Compressor measuring window · Tone");
  expect((await mod()).windowMs).toBe(1);
  await reads.selectOption("rms");
  await expect.poll(async () => (await mod()).detector).toBe("rms");
  // Back on loudness, the window rounds to the artifact's 50 ms steps.
  await reads.selectOption("loudness");
  await expect.poll(async () => (await mod()).windowMs).toBe(50);
  await expect(curve).toHaveAttribute("aria-label", /threshold −24\.0 LUFS/);
  await expect(w).toHaveAttribute("aria-valuemin", "50");
  // The threshold down to −40: the loud tone is turned down while playing.
  const th = win.getByTestId("comp-threshold");
  await th.focus();
  for (let i = 0; i < 32; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await mod()).threshold).toBe(-40);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => { const s = (window as unknown as W).mdSession; return s.compGain(s.project.tracks[0]!.id, 0); }), { timeout: 6_000 }).toBeLessThan(-6);
  await page.getByRole("button", { name: "Stop", exact: true }).first().click();
});
