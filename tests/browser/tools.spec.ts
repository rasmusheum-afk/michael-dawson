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

test("F opens FX: Tape start/stop as one effect, Polarity, the tape window and Dither, each one step", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  const fx = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
  const strip = page.getByTestId("context-strip");

  // F opens the FX card for the selected clip; Tape stop is one effect, one step.
  await page.keyboard.press("f");
  const card = page.getByTestId("fx-card");
  await expect(card).toBeVisible();
  await card.getByTestId("fx-add-tape-stop").click();
  expect(await undo()).toBe("Add Tape stop · Gtr");
  expect((await fx())[0]).toMatchObject({ kind: "tape", startMs: 0, stopMs: 500 });
  // One tape effect at a time: its + buttons go once it is there.
  await expect(card.getByTestId("fx-add-tape-start")).toHaveCount(0);

  await card.getByTestId("fx-add-polarity").click();
  expect(await undo()).toBe("Flip polarity · Gtr");
  expect((await fx()).map((m) => m.kind)).toEqual(["tape", "polarity"]);
  await expect(strip.getByRole("button", { name: /^FX · 2/ })).toBeVisible();

  // The tape window (opened when it was added): Start or Stop, and one length, each one step.
  const win = page.getByRole("dialog", { name: "Tape start/stop, clip Gtr" });
  await expect(win).toBeVisible();
  await win.getByRole("spinbutton", { name: "Tape stop length in ms" }).fill("1200");
  await page.keyboard.press("Enter");
  expect((await fx())[0]!.stopMs).toBe(1_200);
  expect(await undo()).toBe("Tape stop · Gtr");
  await expect(win.getByTestId("tape-words")).toContainText("last 1200 ms");
  await win.getByRole("spinbutton", { name: "Tape stop length in ms" }).fill("9000");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("The tape stop takes 0 (off) to 4 000 ms.");
  await win.getByTestId("tape-start").click();
  expect(await undo()).toBe("Tape start · Gtr");
  expect((await fx())[0]).toMatchObject({ startMs: 1_200, stopMs: 0 });
  await win.getByRole("button", { name: "Close Tape start/stop" }).click();

  // Polarity has no window: its entry on the card flips it back.
  await page.getByTestId("fx-polarity").click();
  expect(await undo()).toBe("Polarity back · Gtr");
  expect((await fx()).map((m) => m.kind)).toEqual(["tape"]);

  // Dither from the card: 8 bit is one step, and the clip renders.
  await page.getByTestId("fx-add-dither").click();
  const dw = page.getByRole("dialog", { name: "Dither, clip Gtr" });
  await dw.getByTestId("dither-8").click();
  expect((await fx()).find((m) => m.kind === "dither")!.bits).toBe(8);
  expect(await undo()).toBe("Dither depth · Gtr");
  await expect(page.getByTestId("fx-state")).toHaveText("up to date", { timeout: 20_000 });
  await page.screenshot({ path: "test-results/tools.png" });
});
