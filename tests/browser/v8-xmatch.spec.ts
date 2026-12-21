import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Loudness-matched X everywhere. X compares at equal short-term
// loudness on every module … and shows the offset it applied ('compare matched by −2.4 LU')."

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("X on an EQ that lifts 6 dB plays the original 6 dB up and says so", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Ch1.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Ch1");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Ch1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.evaluate(() => {
    type P = { tracks: { modules: { kind: string }[] }[] };
    const s = (window as unknown as { mdSession: { edit(label: string, f: (p: P) => unknown): void } }).mdSession;
    s.edit("Lift", (p) => ({ ok: true, project: { ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "eq" ? { ...m, autoGain: false, bands: [{ kind: "peaking", freq: 220, q: 1, gainDb: 6, on: true }] } : m)) })) } }));
  });
  await page.getByRole("button", { name: "EQ, Ch1" }).click();
  const win = page.getByRole("dialog", { name: /^EQ/ });
  await expect(win).toBeVisible();
  await win.focus();
  await page.keyboard.press("x");
  await expect(page.getByTestId("status")).toHaveText(/^Compare matched by \+(5\.[5-9]|6\.[0-5]) LU/, { timeout: 20_000 });
  const x = await page.evaluate(() => (window as unknown as { mdSession: { xMatch: { db: number } | null } }).mdSession.xMatch);
  expect(x!.db).toBeGreaterThan(5.5);
  // X again: the processed sound, and the match is let go.
  await page.keyboard.press("x");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { xMatch: unknown } }).mdSession.xMatch)).toBeNull();
});
