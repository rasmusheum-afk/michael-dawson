import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 8, Bloom on the shared chord lane (docs/spec/modules/bloom.md; pp. 56–61). Real pointer
// and key events: add Bloom to a clip under a C chord, see the pending region hatched and then
// solid, the pedal down under the chord, the zone strip and its caption (a sung just third sets off
// the C strings' fifth partial), and each change one named step.

const RATE = 48_000;
type W = { mdSession: { project: { tracks: { clips: { id: string; effects: { kind: string; partials?: number; zoneOffset?: number; pedal?: string }[] }[] }[] }; history: { undoLabel: string | null }; view: object; setView(v: unknown): void } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "bloom");
  return { id: c?.id ?? "", undo: s.history.undoLabel, partials: m?.partials ?? null, offset: m?.zoneOffset ?? null, pedal: m?.pedal ?? null };
});

test("Bloom rings under the chord lane: hatched then solid, the pedal, the zone and the dials", async ({ page }) => {
  await page.goto("/");
  const x = new Float32Array(2 * RATE);
  for (let i = 0; i < RATE; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 327.03 * i) / RATE);
  await page.getByTestId("import-input").setInputFiles([{ name: "Third.wav", mimeType: "audio/wav", buffer: monoWav(x, RATE) }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  await page.getByTestId("chords-toggle").click();
  await page.getByTestId("chord-type").click();
  await page.getByTestId("chord-input").fill("C C");
  await page.keyboard.press("Enter");
  const { id } = await state(page);
  await page.evaluate((c) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [c], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-bloom").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Bloom · Third");
  const win = page.getByRole("dialog", { name: "Bloom, clip Third" });
  await expect(win).toBeVisible();
  // The pending region is hatched until the ring has rendered, then solid.
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("data-state", "rendered", { timeout: 20_000 });
  await expect(win.getByTestId("bloom-clip")).toHaveAttribute("fill", "var(--md-surface-3)");
  await expect(win.getByTestId("bloom-state")).toContainText(/\d+ resonators on 22 strings × 6 partials/);
  await expect(win.getByTestId("bloom-chord-0")).toHaveText("C");
  await expect(win.getByTestId("bloom-pedal-span")).toHaveCount(1);

  // The caption: pointing at E4 names the C strings' fifth partial.
  const strip = (await win.getByTestId("bloom-zone").boundingBox())!;
  const keyX = (k: number) => strip.x + ((12 + ((k - 20.5) / 88) * 616) / 640) * strip.width;
  await page.mouse.move(keyX(64), strip.y + strip.height - 10);
  await expect(win.getByTestId("bloom-caption")).toContainText("E4 sets off");
  await expect(win.getByTestId("bloom-caption")).toContainText("C2 (5th partial)");

  // A dial: Partials 4, one step; the caption follows; the ring renders again (hatched first).
  const partials = win.getByLabel("Partials", { exact: true });
  await partials.fill("4");
  await partials.press("Tab");
  await expect.poll(async () => (await state(page)).partials).toBe(4);
  expect((await state(page)).undo).toBe("Bloom partials · Third");
  await expect(win.getByTestId("bloom-cap-partials")).toHaveText("octaves and fifths only");
  await expect(win.getByTestId("bloom-clip")).toHaveAttribute("fill", "url(#md-bloom-hatch)");
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("data-state", "rendered", { timeout: 20_000 });
  // Out of range is refused in words.
  await partials.fill("40");
  await partials.press("Tab");
  await expect(page.getByTestId("status")).toHaveText("Partials go from 1 to 16, in whole steps.");

  // The zone strip from the keyboard: → moves the offset a semitone, ⇧→ an octave.
  await win.getByTestId("bloom-zone").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).offset).toBe(1);
  expect((await state(page)).undo).toBe("Bloom zone · Third");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).offset).toBe(13);
  await expect(win.getByTestId("bloom-zone")).toHaveAttribute("aria-valuetext", /\+13 semitones from the melody/);

  // Pedal up: nothing rings, and the pedal lane is empty.
  await win.getByTestId("bloom-pedal-off").click();
  await expect.poll(async () => (await state(page)).pedal).toBe("off");
  await expect(win.getByTestId("bloom-pedal-span")).toHaveCount(0);
  await expect(win.getByTestId("bloom-pedal-off")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).pedal).toBe("follow");
});
