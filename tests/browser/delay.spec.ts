import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, Delay (docs/spec/modules/delay.md; build prompt §13): on a clip from the Effects card,
// the mode, the repeats view, a time per side in ms or as a tempo note, feedback and the cuts.
// Each change is one named step and the clip renders again with its echoes after it.

type M = { kind: string; mode: string; feedback: number; lowCutHz: number; left: { ms: number; beats: number }; right: { ms: number; beats: number } };
type C = { id: string; length: number; effects: M[] };
type S = { mdSession: { project: { rate: number; tracks: { clips: C[] }[] }; audio: Map<string, { channels: { length: number }[] }>; view: { tier: number }; setView(v: unknown): void; history: { undoLabel: string | null } } };

function hits(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate);
  for (let i = 0; i < 2_000; i++) x[12_000 + i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / rate) * Math.exp(-i / 400);
  return monoWav(x, rate);
}

test("Delay on a clip: mode, tempo notes, ms, feedback and cuts, each one step, with the echoes after the clip", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Snare.wav", mimeType: "audio/wav", buffer: hits() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  const mod = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "delay")!);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
  const cacheLen = () => page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels[0]?.length ?? 0, clip.id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-delay").click();
  await expect.poll(undo).toBe("Add Delay · Snare");
  const win = page.getByRole("dialog", { name: "Delay, clip Snare" });
  await expect(win).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  expect(await cacheLen()).toBeGreaterThan(clip.length);
  expect(await win.getByTestId("delay-repeat").count()).toBeGreaterThan(3);
  await expect(win.getByTestId("delay-left-words")).toContainText("1/4 at the clip's tempo");

  // Ping-pong: one step; the view says it bounces.
  await win.getByTestId("delay-mode-pingpong").click();
  expect((await mod()).mode).toBe("pingpong");
  expect(await undo()).toBe("Delay mode · Snare");
  await expect(win.getByTestId("delay-view")).toHaveAttribute("aria-label", /bouncing left and right/);
  // Arrows move along the mode group.
  await page.keyboard.press("ArrowLeft");
  expect((await mod()).mode).toBe("stereo");

  // The left time: from the 1/4 note to the 1/4 triplet with the keyboard, then in ms.
  await win.getByTestId("delay-left-note").focus();
  await page.keyboard.press("ArrowUp");
  expect((await mod()).left.beats).toBeCloseTo(2 / 3, 9);
  expect(await undo()).toBe("Delay left time · Snare");
  await win.getByTestId("delay-left-note").selectOption({ label: "in ms" });
  expect((await mod()).left.beats).toBe(0);
  await win.getByRole("spinbutton", { name: "Left time in ms" }).fill("120");
  await page.keyboard.press("Enter");
  expect((await mod()).left.ms).toBe(120);
  await expect(win.getByTestId("delay-left-words")).toHaveText("120 ms");

  // Feedback: out of range is refused in words and changes nothing.
  await win.getByRole("spinbutton", { name: "Feedback in %" }).fill("95");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Feedback goes from 0 to 90%.");
  expect((await mod()).feedback).toBeCloseTo(0.35, 6);
  await win.getByRole("spinbutton", { name: "Feedback in %" }).fill("60");
  await page.keyboard.press("Enter");
  expect((await mod()).feedback).toBeCloseTo(0.6, 6);
  expect(await undo()).toBe("Delay feedback · Snare");
  // A low cut of 0 turns it off.
  await win.getByRole("spinbutton", { name: "Low cut, 0 is off in Hz" }).fill("0");
  await page.keyboard.press("Enter");
  expect((await mod()).lowCutHz).toBe(0);

  // Keys stay in the window.
  const tier = await page.evaluate(() => (window as unknown as S).mdSession.view.tier);
  await win.getByRole("button", { name: "Close Delay" }).focus();
  await page.keyboard.press("3");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(tier);

  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  await page.screenshot({ path: "test-results/delay-window.png" });
  const wb = (await win.boundingBox())!;
  expect(wb.y + wb.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  await page.screenshot({ path: "test-results/delay-window.png" });
  await win.getByTestId("delay-reset").click();
  expect(await undo()).toBe("Reset Delay · Snare");
  expect((await mod()).left).toEqual({ ms: 500, beats: 1 });
});
