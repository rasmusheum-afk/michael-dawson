import { expect, test } from "@playwright/test";
import { BAR1 } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// ⇧⌘X ripple cut on the Deck (p. 32), with real keys.

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("⇧⌘X takes the highlighted beats out of every channel and ⌘Z puts them back", async ({ page }) => {
  await page.goto("/");
  const canvas = page.getByTestId("deck-canvas");
  await expect(canvas).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([
    { name: "A.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) },
    { name: "B.wav", mimeType: "audio/wav", buffer: sineWav(6, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("B");
  const clips = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: { start: number; length: number; sourceStart: number }[] }[] } } }).mdSession.project.tracks.map((t) => t.clips.map((c) => [c.start, c.sourceStart, c.length])));
  const before = await clips();
  // Highlight roughly beats 2 to 4 of A's clip (on bar 1) (the straight grid is 0.6 s a beat at 48 kHz).
  await page.evaluate((o) => {
    const s = (window as unknown as { mdSession: { setView(v: unknown): void; view: object } }).mdSession;
    s.setView({ ...s.view, area: { from: o + 2 * 28_800 + 500, to: o + 4 * 28_800 - 700, first: 0, last: 0 } });
  }, BAR1);
  await page.keyboard.press("Control+Shift+KeyX");
  await expect(page.getByTestId("status")).toContainText("Ripple cut");
  const after = await clips();
  for (const t of after) expect(t).toEqual([[BAR1, 0, 57_600], [BAR1 + 57_600, 115_200, 288_000 - 115_200]]);
  await page.keyboard.press("Control+KeyZ");
  expect(await clips()).toEqual(before);
});
