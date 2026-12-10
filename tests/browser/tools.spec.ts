import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// The clip's small tools (build prompt §13; owner's notes, 2026-12-09): Tape start/stop, Reverse
// and Polarity in the FX bracket (F), each one named step; the tape length and Dither in windows.

type M = { kind: string; startMs?: number; stopMs?: number; bits?: number };
type C = { id: string; length: number; effects: M[] };
type S = { mdSession: { project: { tracks: { clips: C[] }[] }; view: { tier: number }; setView(v: unknown): void; history: { undoLabel: string | null } } };

function tone(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate);
  return monoWav(x, rate);
}

test("F opens FX: Tape stop over the whole selection, its window, then Render; Polarity and Dither render in place", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  const select = (id: string) => page.evaluate((x) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, id);
  await select(clip.id);
  const fx = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects);
  const takes = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { takes: { id: string; start: number; length: number }[] }[] } } }).mdSession.project.tracks[0]!.takes);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);

  // F opens the FX card; Tape stop is tried over the whole selection (2 s), one step.
  await page.keyboard.press("f");
  const card = page.getByTestId("fx-card");
  await expect(card).toBeVisible();
  await card.getByTestId("fx-add-tape-stop").click();
  expect(await undo()).toBe("Add Tape stop · Gtr");
  expect((await fx())[0]).toMatchObject({ kind: "tape", startMs: 0, stopMs: 2_000 });
  // While it is tried, the other effects wait.
  await expect(card.getByTestId("fx-add-tape-start")).toHaveCount(0);

  // The tape window: Start or Stop, and one length, each one step.
  const win = page.getByRole("dialog", { name: "Tape start/stop, clip Gtr" });
  await expect(win).toBeVisible();
  await win.getByRole("spinbutton", { name: "Tape stop length in ms" }).fill("1200");
  await page.keyboard.press("Enter");
  expect((await fx())[0]!.stopMs).toBe(1_200);
  expect(await undo()).toBe("Tape stop · Gtr");
  await win.getByRole("spinbutton", { name: "Tape stop length in ms" }).fill("900000");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("The tape stop takes 0 (off) to 10 minutes.");
  await win.getByTestId("tape-start").click();
  expect(await undo()).toBe("Tape start · Gtr");
  expect((await fx())[0]).toMatchObject({ startMs: 1_200, stopMs: 0 });

  // Render, in the window's header (the card steps aside while the window is open): a new clip
  // in its place, no effect left on the clip.
  await expect(card).toBeHidden();
  await win.getByTestId("fx-render").click();
  await expect.poll(undo, { timeout: 20_000 }).toBe("Render Tape start · Gtr");
  expect(await fx()).toEqual([]);
  const ks = await takes();
  expect(ks.length).toBe(1);
  expect([ks[0]!.start, ks[0]!.length]).toEqual([clip.start, clip.length]);
  await expect(win).toBeHidden();

  // F again on the new clip (named after its file): Polarity renders over it at once, one step.
  await select(ks[0]!.id);
  await page.keyboard.press("f");
  await card.getByTestId("fx-add-polarity").click();
  await expect.poll(undo, { timeout: 20_000 }).toBe("Render Polarity · Gtr · Tape start");

  // Dither is tried in its window, then rendered.
  await select((await takes())[0]!.id);
  await page.keyboard.press("f");
  await page.getByTestId("fx-add-dither").click();
  const dw = page.getByRole("dialog", { name: /^Dither, clip/ });
  await dw.getByTestId("dither-8").click();
  expect(await undo()).toMatch(/^Dither depth · /);
  await page.getByTestId("fx-render").click();
  await expect.poll(undo, { timeout: 20_000 }).toMatch(/^Render Dither · /);
  await page.screenshot({ path: "test-results/tools.png" });
});
