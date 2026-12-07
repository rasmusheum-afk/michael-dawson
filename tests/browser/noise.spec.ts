import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 5, the Noise editor as a clip tool (docs/spec/modules/noise-editor.md; pp. 40–42). Real
// pointer and key events: open it from the Effects chip, drag a noise sample over the opening
// second where only hiss and hum are heard, and the clip's cache loses the noise while the tone
// that follows stays. Delete removes the box; ⌘Z brings it back.

const RATE = 48_000;
/** Seeded hiss plus a 60 Hz hum for 3 s; a 440 Hz tone joins after the first second. */
function noisyWav(): Buffer {
  const n = 3 * RATE;
  const x = new Float32Array(n);
  let s = 12345;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const hiss = ((s >>> 8) / 2 ** 24 - 0.5) * 0.04;
    const hum = 0.05 * Math.sin((2 * Math.PI * 60 * i) / RATE);
    const tone = i >= RATE ? 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE) : 0;
    x[i] = hiss + hum + tone;
  }
  return monoWav(x, RATE);
}

type A = { kind: string; from: number; to: number; low: number; high: number };
type W = { mdSession: { project: { tracks: { clips: { id: string; effects: { kind: string; areas?: A[] }[] }[] }[] }; history: { undoLabel: string | null }; audio: Map<string, { channels: unknown[] }>; engine: { read(b: unknown): Float32Array }; view: object; setView(v: unknown): void } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const rms = (id: string, a: number, b: number) => {
    const ch = s.audio.get(id)?.channels[0];
    if (!ch) return null;
    const x = s.engine.read(ch);
    let e = 0;
    for (let i = a; i < b; i++) e += x[i]! * x[i]!;
    return 10 * Math.log10(e / (b - a) + 1e-30);
  };
  return {
    id: c?.id ?? "",
    undo: s.history.undoLabel,
    areas: c?.effects.find((m) => m.kind === "noise")?.areas ?? [],
    // Energy of the opening second (noise only) and of the tone, dry and processed.
    dry: c ? [rms((c as unknown as { source: string }).source, 4800, 43200), rms((c as unknown as { source: string }).source, 72000, 120000)] : [],
    wet: c ? [rms(`fx:${c.id}`, 4800, 43200), rms(`fx:${c.id}`, 72000, 120000)] : [],
  };
});

test("a noise sample drawn on the spectrogram takes the noise out and keeps the tone; Delete and ⌘Z", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hum.wav", mimeType: "audio/wav", buffer: noisyWav() }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  const { id } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByText("Effects").click();
  await page.getByTestId("fx-add-noise").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Noise editor · Hum");
  const win = page.getByRole("dialog", { name: "Noise editor, clip Hum" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("noise-empty")).toBeVisible();

  // Drag a noise sample over the opening ~0.9 s, across nearly every pitch.
  const box = (await win.getByTestId("noise-spectrogram").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.01, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height - 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Draw Noise sample · Hum");
  await expect(win.getByTestId("noise-area")).toHaveCount(1);
  await expect(win.getByTestId("noise-empty")).toHaveCount(0);
  await expect(win.getByTestId("noise-reduction")).not.toHaveText("—");

  const s = await state(page);
  expect(s.areas[0]!.kind).toBe("noise");
  // The noise-only stretch drops by at least 12 dB; the tone stays within 1.5 dB.
  expect(s.dry[0]! - s.wet[0]!).toBeGreaterThan(12);
  expect(Math.abs(s.dry[1]! - s.wet[1]!)).toBeLessThan(1.5);

  // Delete removes the picked box, one named step; ⌘Z brings it back.
  await win.getByTestId("noise-spectrogram").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).areas.length).toBe(0);
  expect((await state(page)).undo).toBe("Remove Noise sample 1 · Hum");
  // A second Delete, with nothing picked, stays in the window: the clip behind it is not removed.
  await page.keyboard.press("Delete");
  await page.waitForTimeout(100);
  expect((await state(page)).id).toBe(id);
  expect((await state(page)).undo).toBe("Remove Noise sample 1 · Hum");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).areas.length).toBe(1);
});

test("a long clip renders in the background: the page keeps answering while it renders", async ({ page }) => {
  test.setTimeout(120_000);
  const n = 60 * RATE;
  const x = new Float32Array(n);
  let s = 99;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    x[i] = ((s >>> 8) / 2 ** 24 - 0.5) * 0.04 + (i >= RATE ? 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE) : 0);
  }
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Long.wav", mimeType: "audio/wav", buffer: monoWav(x, RATE) }]);
  await expect.poll(async () => (await state(page)).id, { timeout: 20_000 }).not.toBe("");
  const { id } = await state(page);
  await page.evaluate((c) => {
    const w = (window as unknown as W).mdSession;
    w.setView({ ...w.view, selectedClips: [c], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByText("Effects").click();
  await page.getByTestId("fx-add-noise").click();
  const win = page.getByRole("dialog", { name: "Noise editor, clip Long" });
  const box = (await win.getByTestId("noise-spectrogram").boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.015, box.y + box.height - 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("fx-state")).toHaveText("rendering", { timeout: 5_000 });
  // While it renders, a frame still comes within a quarter second.
  const gap = await page.evaluate(() => new Promise<number>((r) => { const t = performance.now(); requestAnimationFrame(() => r(performance.now() - t)); }));
  expect(gap).toBeLessThan(250);
  await expect(page.getByTestId("fx-state")).toHaveText("up to date", { timeout: 90_000 });
  await expect(win.getByTestId("noise-reduction")).not.toHaveText("—");
});
