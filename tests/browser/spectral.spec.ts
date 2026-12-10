import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, Spectral Attenuator (docs/spec/modules/spectral-attenuator.md; pp. 47–48): on a clip
// from the Effects card, the cut display from 1 to 20 kHz with two draggable range edges, Depth,
// Sensitivity and Speed, and Detail. Each change is one named step and the clip renders again at
// the same length.

type M = { kind: string; depth: number; sensitivity: string; lo: number; hi: number; stereo: string; sharpness: number };
type C = { id: string; length: number; effects: M[] };
type S = { mdSession: { project: { rate: number; tracks: { clips: C[] }[] }; audio: Map<string, { channels: { length: number }[] }>; view: { tier: number }; setView(v: unknown): void; history: { undoLabel: string | null } } };

function harsh(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  let s = 7;
  for (let i = 0; i < x.length; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    x[i] = (s / 4_294_967_296 - 0.5) * 0.05 + 0.2 * Math.sin((2 * Math.PI * 5_000 * i) / rate) + 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  return monoWav(x, rate);
}

test("Spectral Attenuator on a clip: the display, the range edges, the knobs and Detail, each one step", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: harsh() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  const mod = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "spectral")!);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-spectral").click();
  await expect.poll(undo).toBe("Add Spectral Attenuator · Vox");
  const win = page.getByRole("dialog", { name: "Spectral Attenuator, clip Vox" });
  await expect(win).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  const n = await page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels[0]?.length ?? 0, clip.id);
  expect(n).toBe(clip.length);
  await expect(win.getByTestId("spectral-report")).toContainText("Last render");
  await expect(win.getByTestId("spectral-area")).toBeVisible();

  // Sensitivity High: one step, and the resonance at 5 kHz is named in words.
  await win.getByTestId("spectral-sens-high").click();
  expect((await mod()).sensitivity).toBe("high");
  expect(await undo()).toBe("Spectral sensitivity · Vox");
  await expect(win.getByTestId("spectral-marks")).toContainText(/Resonances found near (4\.\d|5|5\.\d) kHz/, { timeout: 20_000 });
  await expect(win.getByTestId("spectral-display")).toHaveAttribute("aria-label", /Resonances found near/);
  // Arrows move along the radio group.
  await win.getByTestId("spectral-sens-high").focus();
  await page.keyboard.press("ArrowLeft");
  expect((await mod()).sensitivity).toBe("medium");

  // Drag the low edge on the display with a real pointer: one step, clamped to its limits.
  const box = (await win.getByTestId("spectral-edge-lo").locator("rect").boundingBox())!;
  const before = (await mod()).lo;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const lo = (await mod()).lo;
  expect(lo).toBeGreaterThan(before);
  expect(await undo()).toBe("Range low edge · Vox");
  // A drag far to the left stops at 1 kHz.
  const box2 = (await win.getByTestId("spectral-edge-lo").locator("rect").boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  const disp = (await win.getByTestId("spectral-display").boundingBox())!;
  await page.mouse.move(Math.max(1, disp.x - 20), box2.y + box2.height / 2, { steps: 6 });
  await page.mouse.up();
  expect((await mod()).lo).toBe(1_000);

  // Dragged past the high edge, the low edge stops where the range is still kept: one step.
  const box3 = (await win.getByTestId("spectral-edge-lo").locator("rect").boundingBox())!;
  await page.mouse.move(box3.x + box3.width / 2, box3.y + box3.height / 2);
  await page.mouse.down();
  await page.mouse.move(disp.x + disp.width - 2, box3.y + box3.height / 2, { steps: 8 });
  await page.mouse.up();
  const r3 = await mod();
  expect(r3.lo).toBe(10_660);
  expect(r3.hi / r3.lo).toBeGreaterThanOrEqual(1.5);
  expect(await undo()).toBe("Range low edge · Vox");

  // A typed high edge too close to the low one is refused in words and changes nothing.
  await win.getByRole("spinbutton", { name: "Range low edge in kHz" }).fill("4");
  await page.keyboard.press("Enter");
  expect((await mod()).lo).toBe(4_000);
  await win.getByRole("spinbutton", { name: "Range high edge in kHz" }).fill("5");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("at least half as high again");
  expect((await mod()).hi).toBe(16_000);
  await expect(win.getByRole("spinbutton", { name: "Range high edge in kHz" })).toHaveValue("16");

  // Depth is one step; out of range is refused in words.
  await win.getByRole("spinbutton", { name: "Depth in %" }).fill("80");
  await page.keyboard.press("Enter");
  expect((await mod()).depth).toBeCloseTo(0.8, 6);
  expect(await undo()).toBe("Spectral depth · Vox");
  // The old cut is hatched until the clip has rendered again.
  await expect(win.getByTestId("spectral-hatch")).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  await expect(win.getByTestId("spectral-hatch")).toHaveCount(0);

  // Digits stay in the window: the Deck's set tier does not change.
  const tier = await page.evaluate(() => (window as unknown as S).mdSession.view.tier);
  await win.getByRole("button", { name: "Close Spectral Attenuator" }).focus();
  await page.keyboard.press("3");
  await page.keyboard.press("Numpad4");
  // Bare letters stay in the window too: Q does not quantize the clip behind it.
  const before2 = await undo();
  await page.keyboard.press("q");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(tier);
  expect(await undo()).toBe(before2);
  // An emptied field is not 0: it shows the project's value again and records nothing.
  await win.getByRole("spinbutton", { name: "Depth in %" }).fill("");
  await page.keyboard.press("Enter");
  expect((await mod()).depth).toBeCloseTo(0.8, 6);
  await expect(win.getByRole("spinbutton", { name: "Depth in %" })).toHaveValue("80");
  expect(await undo()).toBe(before2);

  // Detail: Sharpness and Stereo, and the window still fits on screen.
  await win.getByText("Detail", { exact: true }).click();
  await win.getByTestId("spectral-sharp-2").click();
  expect((await mod()).sharpness).toBeCloseTo(1 / 12, 9);
  await win.getByTestId("spectral-stereo-independent").click();
  expect((await mod()).stereo).toBe("independent");
  expect(await undo()).toBe("Spectral stereo · Vox");
  const wb = (await win.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(wb.y + wb.height).toBeLessThanOrEqual(vp.height + 1);

  // Reset all is one step back to the defaults.
  await win.getByTestId("spectral-reset").click();
  const r = await mod();
  expect([r.depth, r.sensitivity, r.lo, r.hi, r.stereo]).toEqual([0.5, "medium", 2_500, 16_000, "coupled"]);
  expect(await undo()).toBe("Reset Spectral Attenuator · Vox");
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  await page.screenshot({ path: "test-results/spectral-window.png" });
});
