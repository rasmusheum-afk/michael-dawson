import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Errors that say what happened and what to do … extend that to
// every engine and device failure (interface unplugged, sample-rate change, storage full, a worker
// that dies), each saying what MD kept and the one thing to try."

type S = { mdSession: { simulateFailure(kind: string): void; playing: boolean } };
const KINDS = ["interface-unplugged", "input-lost", "sample-rate", "storage-full", "storage-refused", "audio-engine", "audio-blocked", "worker-died"];

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("every failure path is said in words on the status line; after the renderer dies a new one renders", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  for (const kind of KINDS) {
    await page.evaluate((k) => (window as unknown as S).mdSession.simulateFailure(k), kind);
    const text = (await page.getByTestId("status").getAttribute("title")) ?? "";
    expect(text.split(/\s+/).length, kind).toBeGreaterThan(20);
    expect(text, kind).not.toMatch(/^[\s\d\-x:#]+$/);
  }
  await expect(page.getByTestId("status")).toContainText("The background renderer stopped working");
  // The new renderer works: an export renders and reads.
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-render").click();
  await expect(panel.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 30_000 });
  // Playback still plays after an unplugged interface is named.
  await page.keyboard.press("Escape");
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(true);
  await page.evaluate(() => (window as unknown as S).mdSession.simulateFailure("interface-unplugged"));
  expect(await page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(false);
  await expect(page.getByTestId("status")).toContainText("Plug the interface back in");
});
