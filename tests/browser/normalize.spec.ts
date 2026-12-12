import { expect, test, type Page } from "@playwright/test";
import { clipX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Normalize on the Deck (p. 34): L to −23 LUFS, ⇧L to −3 dBFS peak, by clip gain, one step.

const gains = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: { gain: number }[] }[] } } }).mdSession.project.tracks.map((t) => t.clips.map((c) => c.gain)));

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("L and ⇧L set a clip's gain to the target, as one undo step; again says Already there", async ({ page }) => {
  await page.goto("/");
  const canvas = page.getByTestId("deck-canvas");
  await expect(canvas).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 440) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  const before = (await gains(page))[0]![0]!;
  await canvas.click({ position: { x: await clipX(page, 0, 0.15), y: 108 + 15 } });
  await page.keyboard.press("KeyL");
  await expect(page.getByTestId("status")).toContainText("now −23 LUFS");
  const after = (await gains(page))[0]![0]!;
  expect(after).not.toBe(before);
  await page.keyboard.press("KeyL");
  await expect(page.getByTestId("status")).toContainText("Already there");
  // ⇧L: the peak to −3 dBFS. sineWav's tone has a known peak, so the gain is exact.
  await page.keyboard.press("Shift+KeyL");
  await expect(page.getByTestId("status")).toContainText("now −3 dBFS peak");
  const pk = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { clips: { gain: number }[] }[] } } }).mdSession;
    return s.project.tracks[0]!.clips[0]!.gain;
  });
  // The chip does the same with ⇧ held, and the History names the steps.
  await page.keyboard.press("Control+KeyZ");
  await expect.poll(async () => (await gains(page))[0]![0]).toBeCloseTo(after, 9);
  await page.getByRole("button", { name: "Normalize, L" }).click({ modifiers: ["Shift"] });
  await expect.poll(async () => (await gains(page))[0]![0]).toBeCloseTo(pk, 9);
  await page.keyboard.press("Control+KeyZ");
  await page.keyboard.press("Control+KeyZ");
  await expect.poll(async () => (await gains(page))[0]![0]).toBeCloseTo(before, 9);
  await page.screenshot({ path: "test-results/deck-normalize.png" });
});
