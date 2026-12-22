// Every click on a timeline places the playhead (owner's notes, 2026-12-21): the lanes above the
// channels and the module windows' own timelines too. Deleting the open project saves it first.
import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

type S = { project: { tracks: { name: string; clips: { id: string; start: number; length: number }[] }[] }; view: { playhead: number; selectedClips: string[] }; playing: boolean; setView(v: unknown): void; stop(): void; addFx(k: string): void };
const ph = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: S }).mdSession.view.playhead);
const reset = (page: Page) => page.evaluate(() => { const s = (window as unknown as { mdSession: S }).mdSession; if (s.playing) s.stop(); s.setView({ ...s.view, playhead: 0 }); });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Voice");
});

test("a click on a lane above the channels places the playhead", async ({ page }) => {
  for (const id of ["tempo", "swing", "key", "chords"]) {
    await reset(page);
    const lane = page.getByTestId(`lane-body-${id}`);
    const b = (await lane.boundingBox())!;
    await page.mouse.click(b.x + b.width * 0.4, b.y + b.height / 2);
    await expect.poll(() => ph(page), id).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
});

for (const [kind, testid] of [["noise", "noise-spectrogram"], ["bloom", "bloom-lanes"], ["pitch", "pitch-roll"]] as const) {
  test(`a click on the ${kind} window's timeline places the playhead`, async ({ page }) => {
    await page.evaluate(() => { const s = (window as unknown as { mdSession: S }).mdSession; s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] }); });
    await page.keyboard.press("f");
    await page.evaluate((k) => (window as unknown as { mdSession: S }).mdSession.addFx(k), kind);
    const cv = page.getByTestId(testid);
    await expect(cv).toBeVisible();
    await page.waitForTimeout(1200);
    await reset(page);
    const b = (await cv.boundingBox())!;
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.6);
    await expect.poll(() => ph(page)).toBeGreaterThan(48_000);
  });
}
