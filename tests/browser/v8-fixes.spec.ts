import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Fixes from the bug scan of revision 8 (owner, 2026-12-21: "I'm discovering a lot of bugs. Scan
// for bugs and issues."), each driven in the built app.

type Mod = { id: string; kind: string; [k: string]: unknown };
type S = {
  mdSession: {
    project: { tracks: { id: string; modules: Mod[] }[] };
    simulateFailure(kind: string): void;
    compView(strip: string, m: Mod): { state: string };
    exportState: { results: Record<string, { lufs: number } | undefined> };
  };
};

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function open(page: Page, seconds = 3) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(seconds, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
}

test("after the renderer stops, an undone import that comes back still renders: the new one was given every file", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("channel-0")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as S).mdSession.simulateFailure("worker-died"));
  await expect(page.getByTestId("status")).toContainText("The background renderer stopped working");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-render").click();
  await expect(panel.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 30_000 });
  // The sine is in the mix, not silence.
  const lufs = await page.evaluate(() => (window as unknown as S).mdSession.exportState.results["stereo"]!.lufs);
  expect(lufs).toBeGreaterThan(-30);
});

test("after the renderer stops, a Compressor's lanes it was still reading are asked of the new one", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Pad" }).click();
  await page.getByRole("menu", { name: "Add module to Pad" }).getByRole("menuitem", { name: "Compressor" }).click();
  await page.keyboard.press("Escape");
  const state = (shift: number) => page.evaluate((d) => {
    const s = (window as unknown as S).mdSession;
    const t = s.project.tracks[0]!;
    const m = t.modules.find((x) => x.kind === "comp")!;
    // The settings a drag shows: the threshold moved by `d` dB.
    return s.compView(t.id, d ? { ...m, threshold: (m["threshold"] as number) + d } : m).state;
  }, shift);
  await expect.poll(() => state(0), { timeout: 20_000 }).toBe("ready");
  // A drag asks for new lanes, and the renderer stops before it answers.
  expect(await state(-3)).toBe("measuring");
  await page.evaluate(() => (window as unknown as S).mdSession.simulateFailure("worker-died"));
  await expect.poll(() => state(-3), { timeout: 20_000 }).toBe("ready");
});
