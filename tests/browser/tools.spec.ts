import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, the clip's small tools (build prompt §13): Tape start, Tape stop and Polarity as chips on
// the context strip, each one named step; tape lengths and Dither in windows from the Effects card.

type M = { kind: string; startMs?: number; stopMs?: number; bits?: number };
type C = { id: string; length: number; effects: M[] };
type S = { mdSession: { project: { tracks: { clips: C[] }[] }; view: { tier: number }; setView(v: unknown): void; history: { undoLabel: string | null } } };

function tone(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate);
  return monoWav(x, rate);
}

test("Tape start, Tape stop and Polarity chips, the tape window and Dither, each one step", async ({ page }) => {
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

  await strip.getByRole("button", { name: "Tape stop" }).click();
  expect(await undo()).toBe("Tape stop on · Gtr");
  expect((await fx())[0]).toMatchObject({ kind: "tape", startMs: 0, stopMs: 500 });
  await expect(strip.getByRole("button", { name: "Tape stop ✓" })).toBeVisible();
  await strip.getByRole("button", { name: "Tape start" }).click();
  expect(await undo()).toBe("Tape start on · Gtr");
  expect((await fx())[0]).toMatchObject({ startMs: 500, stopMs: 500 });

  await strip.getByRole("button", { name: "Ø Polarity" }).click();
  expect(await undo()).toBe("Flip polarity · Gtr");
  expect((await fx()).map((m) => m.kind)).toEqual(["tape", "polarity"]);
  await expect(strip.getByRole("button", { name: "Ø flipped" })).toBeVisible();

  // The tape window from the Effects card: a typed stop length is one step.
  await strip.getByRole("button", { name: /^Effects/ }).click();
  await page.getByTestId("fx-open-tape").click();
  const win = page.getByRole("dialog", { name: "Tape stop and start, clip Gtr" });
  await expect(win).toBeVisible();
  await win.getByRole("spinbutton", { name: "Tape stop in ms" }).fill("1200");
  await page.keyboard.press("Enter");
  expect((await fx())[0]!.stopMs).toBe(1_200);
  expect(await undo()).toBe("Tape stop · Gtr");
  await expect(win.getByTestId("tape-words")).toContainText("last 1200 ms");
  await win.getByRole("spinbutton", { name: "Tape stop in ms" }).fill("9000");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("The tape stop takes 0 (off) to 4 000 ms.");
  await win.getByRole("button", { name: "Close Tape stop and start" }).click();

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
