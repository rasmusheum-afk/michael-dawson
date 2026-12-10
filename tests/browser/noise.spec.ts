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
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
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
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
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
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 90_000 });
  await expect(win.getByTestId("noise-reduction")).not.toHaveText("—");
});

test("zoom, the overview, the ruler, an edge resize and the audition choice", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hum.wav", mimeType: "audio/wav", buffer: noisyWav() }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  const { id } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-noise").click();
  const win = page.getByRole("dialog", { name: "Noise editor, clip Hum" });
  const view = win.getByTestId("noise-view");
  await expect(view).toContainText("0.00–3.00 s, 20 Hz–22.0 kHz");
  const spec = win.getByTestId("noise-spectrogram");
  const b = (await spec.boundingBox())!;
  // The wheel alone (a mouse's, or a trackpad's vertical stroke) zooms time around the pointer
  // (owner's notes, 2026-12-10); a sideways stroke scrolls it; ⌥ + wheel zooms pitch.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.wheel(0, -400);
  await expect(view).not.toContainText("0.00–3.00 s");
  await expect(view).toContainText("20 Hz–22.0 kHz");
  const span = async () => { const m = /([\d.]+)–([\d.]+) s/.exec((await view.textContent()) ?? "")!; return Number(m[2]) - Number(m[1]); };
  const zoomedSpan = await span();
  expect(zoomedSpan).toBeLessThan(2);
  // Many small trackpad strokes add up like one wheel notch, and zoom out again.
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 8);
  await expect.poll(span).toBeGreaterThan(zoomedSpan);
  await page.mouse.wheel(0, -160);
  // A sideways stroke scrolls time and keeps the span.
  const viewBefore = await view.textContent();
  const spanBefore = await span();
  await page.mouse.wheel(120, 0);
  await expect(view).not.toHaveText(viewBefore!);
  expect(Math.abs((await span()) - spanBefore)).toBeLessThan(0.02);
  const zoomedText = await view.textContent();
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Alt");
  await expect(view).not.toContainText("20 Hz–22.0 kHz");
  // The overview moves the view; Whole clip and 0 bring it all back.
  const o = (await win.getByTestId("noise-overview").boundingBox())!;
  await page.mouse.click(o.x + o.width * 0.9, o.y + o.height / 2);
  await expect(view).not.toHaveText(zoomedText!);
  await win.getByRole("button", { name: "Whole clip" }).click();
  await expect(view).toContainText("0.00–3.00 s, 20 Hz–22.0 kHz");
  // The ruler moves the playhead to that point of the clip.
  const ru = (await win.getByTestId("noise-ruler").boundingBox())!;
  await page.mouse.click(ru.x + ru.width / 2, ru.y + 10);
  const ph = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: { playhead: number }; project: { tracks: { clips: { start: number }[] }[] } } }).mdSession;
    return s.view.playhead - s.project.tracks[0]!.clips[0]!.start;
  });
  expect(Math.abs(ph - 1.5 * RATE)).toBeLessThan(RATE * 0.02);
  // Draw a sample, then pull its right edge: one step named Resize.
  await page.mouse.move(b.x + b.width * 0.05, b.y + b.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.8, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Draw Noise sample · Hum");
  const before = (await state(page)).areas[0]!;
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.5, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Resize Noise sample 1 · Hum");
  const after = (await state(page)).areas[0]!;
  expect(after.from).toBe(before.from);
  expect(after.to).toBeGreaterThan(before.to + 0.08 * 3 * RATE);
  // The audition choice is view state: it changes what plays, never the project.
  await win.getByTestId("noise-hear-removed").click();
  await expect(win.getByTestId("noise-hear-removed")).toHaveAttribute("aria-pressed", "true");
  expect((await state(page)).undo).toBe("Resize Noise sample 1 · Hum");
  await win.getByTestId("noise-hear-processed").click();
  await expect(win.getByTestId("noise-hear-processed")).toHaveAttribute("aria-pressed", "true");
});

test("a T2 set shows whole in the Noise editor, plays as it opens, and the editor follows the selection", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hum.wav", mimeType: "audio/wav", buffer: noisyWav() }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  const { id } = await state(page);
  // Cut the clip in two with a gap: 0–1 s and 2–3 s of the recording, the second moved 1 s later.
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession as unknown as { project: { rate: number; tracks: { clips: { id: string; start: number }[] }[] }; view: object; setView(v: unknown): void };
    const c = s.project.tracks[0]!.clips.find((k) => k.id === x)!;
    s.setView({ ...s.view, selectedClips: [], area: { from: c.start + 48_000, to: c.start + 96_000, first: 0, last: 0 } });
  }, id);
  await page.keyboard.press("Delete");
  const ids = await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.clips.map((c) => c.id));
  expect(ids).toHaveLength(2);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: x, tier: 1, area: null });
  }, ids);
  await page.keyboard.press("ControlOrMeta+g");
  await page.keyboard.press("Escape"); // leave the name as it is
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: x, tier: 2, area: null });
  }, ids);
  await page.keyboard.press("f");
  await page.getByTestId("fx-add-noise").click();
  const win = page.getByRole("dialog", { name: /^Noise editor, set / });
  await expect(win).toBeVisible();
  // The whole set: 0–1 s, the gap, 2–3 s: three seconds.
  await expect(win.getByTestId("noise-overview")).toHaveAttribute("aria-label", /^The whole set, 3\.0 seconds/);
  // It plays the set as it opens.
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.keyboard.press("Escape");
  // Another selection and F: the set's editor closes, so it never shows audio no longer selected.
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, ids[0]!);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, ids[0]!);
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  await expect(win).toHaveCount(0);
});
