import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 5, the Noise editor as a clip tool (docs/spec/modules/noise-editor.md; pp. 40–42), laid out
// after the owner's spectrogram noise editor artifact (reference/demos/spectrogram-noise-editor.html;
// owner's notes: "All FX should closely match their corresponding artifacts both in processing and
// interface"). Real pointer and key events: open it from the Effects chip, drag a noise sample
// over the opening second where only hiss and hum are heard, and the clip's cache loses the noise
// while the tone that follows stays. Delete removes the area; ⌘Z brings it back.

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

/** The plot inside the spectrogram (the artifact's margins: 46 px of pitch labels on the left, the
 *  24 px time ruler on top, 8 px right, 6 px below), and a pitch's height on it (20 Hz to 22 kHz). */
type Box = { x: number; y: number; width: number; height: number };
const plotOf = (b: Box) => ({ x0: b.x + 46, y0: b.y + 24, w: b.width - 54, h: b.height - 30 });
const yOf = (pl: { y0: number; h: number }, f: number) => pl.y0 + pl.h * (1 - Math.log(f / 20) / Math.log(22_000 / 20));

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

  // Drag a noise sample over the opening ~0.9 s, across every pitch (the plot's top and bottom
  // pull the edges in).
  const pl = plotOf((await win.getByTestId("noise-spectrogram").boundingBox())!);
  await page.mouse.move(pl.x0 + pl.w * 0.01, pl.y0 + 2);
  await page.mouse.down();
  await page.mouse.move(pl.x0 + pl.w * 0.15, pl.y0 + pl.h / 2, { steps: 5 });
  await page.mouse.move(pl.x0 + pl.w * 0.3, pl.y0 + pl.h - 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Draw noise sample · Hum");
  await expect(win.getByTestId("noise-area")).toHaveCount(1);
  await expect(win.getByTestId("noise-empty")).toHaveCount(0);
  await expect(win.getByTestId("noise-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("noise-tile-noise").locator(".md-st-tv")).toHaveText(/^−\d+\.\d dB$/);

  const s = await state(page);
  expect(s.areas[0]!.kind).toBe("noise");
  expect([s.areas[0]!.low, s.areas[0]!.high]).toEqual([20, 22_000]);
  // The noise-only stretch drops by at least 12 dB; the tone stays within 1.5 dB.
  expect(s.dry[0]! - s.wet[0]!).toBeGreaterThan(12);
  expect(Math.abs(s.dry[1]! - s.wet[1]!)).toBeLessThan(1.5);

  // Delete removes the selected area (a new one is selected), one named step; ⌘Z brings it back.
  await win.getByTestId("noise-spectrogram").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).areas.length).toBe(0);
  expect((await state(page)).undo).toBe("Remove noise sample N1 · Hum");
  // A second Delete, with nothing selected, stays in the window: the clip behind it is not removed.
  await page.keyboard.press("Delete");
  await page.waitForTimeout(100);
  expect((await state(page)).id).toBe(id);
  expect((await state(page)).undo).toBe("Remove noise sample N1 · Hum");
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
    x[i] = ((s >>> 8) / 2 ** 24 - 0.5) * 0.04 + (i >= 3 * RATE ? 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE) : 0);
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
  const pl = plotOf((await win.getByTestId("noise-spectrogram").boundingBox())!);
  await page.mouse.move(pl.x0 + 2, pl.y0 + 2);
  await page.mouse.down();
  await page.mouse.move(pl.x0 + pl.w * 0.045, pl.y0 + pl.h - 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("fx-state")).toHaveText("rendering", { timeout: 5_000 });
  // While it renders, a frame still comes within a quarter second.
  const gap = await page.evaluate(() => new Promise<number>((r) => { const t = performance.now(); requestAnimationFrame(() => r(performance.now() - t)); }));
  expect(gap).toBeLessThan(250);
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 90_000 });
  await expect(win.getByTestId("noise-tile-noise").locator(".md-st-tv")).not.toHaveText("—");
  // The render tile gives its window and its time.
  await expect(win.getByTestId("noise-tile-render")).toContainText(/Final · \d+\.\d s/);
  await expect(win.getByTestId("noise-tile-render")).toContainText("8192-point windows, hop 512, the whole clip.");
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
  // The overview is always there, so zooming never moves the picture.
  await expect(win.getByTestId("noise-overview")).toBeVisible();
  const spec = win.getByTestId("noise-spectrogram");
  await spec.scrollIntoViewIfNeeded();
  const b = (await spec.boundingBox())!;
  const pl = plotOf(b);
  // The trackpad alone moves along time and with ⇧ along pitch (owner's notes, 2026-12-23): a
  // stroke along the axis scrolls it, a stroke across it zooms around the pointer.
  await page.mouse.move(pl.x0 + pl.w / 2, pl.y0 + pl.h / 2);
  await page.mouse.wheel(0, -400);
  await expect(view).not.toContainText("0.00–3.00 s");
  await expect(view).toContainText("20 Hz–22.0 kHz");
  await expect(win.getByTestId("noise-overview")).toBeVisible();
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
  // ⇧: sideways (and a mouse's wheel, which arrives so) zooms pitch, up and down scrolls it; time stays.
  const times = async () => /^[^,]+/.exec((await view.textContent()) ?? "")![0];
  const octaves = async () => { const m = /, (\d+) Hz–([\d.]+) kHz/.exec((await view.textContent()) ?? "")!; return Math.log2((Number(m[2]) * 1000) / Number(m[1])); };
  const t0 = await times();
  const o0 = await octaves();
  await page.keyboard.down("Shift");
  await page.waitForTimeout(200);
  await page.mouse.wheel(-300, 0);
  await expect.poll(octaves).toBeLessThan(o0 - 1);
  const [o1, f1] = [await octaves(), await view.textContent()];
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, 80);
  await expect(view).not.toHaveText(f1!);
  await page.keyboard.up("Shift");
  expect(Math.abs((await octaves()) - o1)).toBeLessThan(0.1);
  expect(await times()).toBe(t0);
  await page.waitForTimeout(200);
  const zoomedText = await view.textContent();
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Alt");
  await expect(view).not.toContainText("20 Hz–22.0 kHz");
  // The overview moves the view, by pointer and by keys; Whole clip and 0 bring it all back.
  const ov = win.getByTestId("noise-overview");
  const o = (await ov.boundingBox())!;
  await page.mouse.click(o.x + o.width * 0.9, o.y + o.height / 2);
  await expect(view).not.toHaveText(zoomedText!);
  await ov.focus();
  const before = await view.textContent();
  await page.keyboard.press("Home");
  await expect(view).not.toHaveText(before!);
  await expect(view).toContainText(/^0\.00–/);
  await win.getByRole("button", { name: "Whole clip" }).click();
  await expect(view).toContainText("0.00–3.00 s, 20 Hz–22.0 kHz");
  await spec.focus();
  await page.keyboard.press("Equal");
  await expect(view).not.toContainText("0.00–3.00 s");
  await page.keyboard.press("Digit0");
  await expect(view).toContainText("0.00–3.00 s, 20 Hz–22.0 kHz");
  // The ruler along the top moves the playhead to that point of the clip.
  await page.mouse.click(pl.x0 + pl.w / 2, b.y + 10);
  const ph = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: { playhead: number }; project: { tracks: { clips: { start: number }[] }[] } } }).mdSession;
    return s.view.playhead - s.project.tracks[0]!.clips[0]!.start;
  });
  expect(Math.abs(ph - 1.5 * RATE)).toBeLessThan(RATE * 0.02);
  await expect(win.getByTestId("noise-time")).toHaveText("0:01.5 / 0:03.0");
  // Draw a sample (it is selected), then pull its right edge: one step named Resize.
  await page.mouse.move(pl.x0 + pl.w * 0.05, pl.y0 + pl.h * 0.2);
  await page.mouse.down();
  await page.mouse.move(pl.x0 + pl.w * 0.2, pl.y0 + pl.h * 0.8, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Draw noise sample · Hum");
  const was = (await state(page)).areas[0]!;
  await page.mouse.move(pl.x0 + pl.w * 0.2, pl.y0 + pl.h * 0.5);
  await page.mouse.down();
  await page.mouse.move(pl.x0 + pl.w * 0.3, pl.y0 + pl.h * 0.5, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Resize noise sample N1 · Hum");
  const after = (await state(page)).areas[0]!;
  expect(after.from).toBe(was.from);
  expect(after.to).toBeGreaterThan(was.to + 0.08 * 3 * RATE);
  // The audition choice is view state: it changes what plays, never the project.
  await win.getByTestId("noise-hear-removed").click();
  await expect(win.getByTestId("noise-hear-removed")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("noise-heard")).toContainText(/^Removed noise: what was subtracted, played \d+ dB louder\./);
  expect((await state(page)).undo).toBe("Resize noise sample N1 · Hum");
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
  await expect(win.getByTestId("noise-view")).toContainText("0.00–3.00 s");
  await expect(win.getByTestId("noise-recording")).toContainText("· 0:03.0 · mono");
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

/** The clip imported, the Noise editor added from the Effects card, its window open. */
async function openEditor(page: Page, size = { width: 1440, height: 900 }) {
  await page.setViewportSize(size);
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
  await expect(win).toBeVisible();
  const spec = win.getByTestId("noise-spectrogram");
  await spec.scrollIntoViewIfNeeded();
  return { win, spec, id };
}

/** Drag on the plot from one point to another, in fractions of its width and pitches. */
async function drawOn(page: Page, pl: ReturnType<typeof plotOf>, t0: number, t1: number, fHigh: number, fLow: number) {
  await page.mouse.move(pl.x0 + pl.w * t0, yOf(pl, fHigh));
  await page.mouse.down();
  await page.mouse.move(pl.x0 + pl.w * ((t0 + t1) / 2), (yOf(pl, fHigh) + yOf(pl, fLow)) / 2, { steps: 4 });
  await page.mouse.move(pl.x0 + pl.w * t1, yOf(pl, fLow), { steps: 4 });
  await page.mouse.up();
}

test("the artifact's areas: draw both kinds, click selects, keys move and resize, the table types edges, a 13th is refused", async ({ page }) => {
  const { win, spec } = await openEditor(page);
  const pl = plotOf((await spec.boundingBox())!);
  // The artifact's three cards and words.
  await expect(win.getByTestId("noise-look")).toContainText("Draw a noise sample where only the noise is heard.");
  await expect(win.getByTestId("noise-recording")).toHaveText("Hum · 0:03.0 · mono");
  await expect(win.getByTestId("noise-tile-model")).toContainText("There is no noise model yet.");
  await expect(win.getByTestId("noise-delete")).toBeDisabled();
  // A noise sample over the opening, every pitch; then a treat area over the tone, 200 Hz to 2 kHz.
  await drawOn(page, pl, 0.02, 0.3, 22_000, 20);
  await expect.poll(async () => (await state(page)).undo).toBe("Draw noise sample · Hum");
  await win.getByTestId("noise-tool-treat").click();
  await expect(win.getByTestId("noise-tool-treat")).toHaveAttribute("aria-pressed", "true");
  await drawOn(page, pl, 0.4, 0.93, 2_000, 200);
  await expect.poll(async () => (await state(page)).undo).toBe("Draw treat area · Hum");
  let s = await state(page);
  expect(s.areas.map((a) => a.kind)).toEqual(["noise", "treat"]);
  expect(Math.abs(s.areas[1]!.low - 200)).toBeLessThan(30);
  expect(Math.abs(s.areas[1]!.high - 2_000)).toBeLessThan(150);
  await expect(win.getByTestId("noise-look")).toHaveText("1 noise sample · subtracting from 1 treat area");
  // The new treat area is selected; a click inside the noise sample selects that instead.
  await expect(win.getByTestId("noise-area").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(pl.x0 + pl.w * 0.15, yOf(pl, 8_000));
  await expect(win.getByTestId("noise-area").nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(win.getByTestId("noise-delete")).toBeEnabled();
  // The arrows move the selected area by 0.1 s, ⇧ and an arrow resize it; each is one step.
  const n1 = s.areas[0]!;
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).undo).toBe("Move noise sample N1 · Hum");
  s = await state(page);
  expect(s.areas[0]!.from - n1.from).toBe(4_800);
  expect(s.areas[0]!.to - s.areas[0]!.from).toBe(n1.to - n1.from);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await state(page)).undo).toBe("Resize noise sample N1 · Hum");
  s = await state(page);
  expect(s.areas[0]!.to - s.areas[0]!.from).toBe(n1.to - n1.from - 4_800);
  // Escape lets it go and leaves the window open; then the arrows move the playhead (stopped
  // here: the editor played the clip as it opened).
  await page.keyboard.press("Escape");
  await expect(win).toBeVisible();
  await expect(win.getByTestId("noise-delete")).toBeDisabled();
  const before = (await state(page)).areas;
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { playing: boolean; stop(): void; view: object; setView(v: unknown): void; project: { tracks: { clips: { start: number }[] }[] } } }).mdSession;
    if (s.playing) s.stop();
    s.setView({ ...s.view, playhead: s.project.tracks[0]!.clips[0]!.start });
  });
  await expect(win.getByTestId("noise-time")).toHaveText("0:00.0 / 0:03.0");
  await page.keyboard.press("ArrowRight");
  await expect(win.getByTestId("noise-time")).toHaveText("0:01.0 / 0:03.0");
  expect((await state(page)).areas).toEqual(before);
  // With nothing selected, a drag that starts inside an area draws a new one over it: only the
  // selected area moves.
  await drawOn(page, pl, 0.1, 0.2, 10_000, 1_000);
  await expect.poll(async () => (await state(page)).undo).toBe("Draw treat area · Hum");
  expect((await state(page)).areas).toHaveLength(3);
  expect((await state(page)).areas.slice(0, 2)).toEqual(before);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).areas.length).toBe(2);
  // Typing an edge in the table: one step, named.
  const low = win.getByRole("textbox", { name: "T1 lowest pitch in hertz" });
  await low.fill("300");
  await low.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Treat area T1 low edge · Hum");
  expect((await state(page)).areas[1]!.low).toBe(300);
  const end = win.getByRole("textbox", { name: "N1 end in seconds" });
  await end.fill("0,75");
  await end.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Noise sample N1 end · Hum");
  expect((await state(page)).areas[0]!.to).toBe(36_000);
  // Floor and Ceiling change the picture only: no step.
  const undoNow = (await state(page)).undo;
  const floor = win.getByTestId("noise-floor");
  const f0 = await floor.inputValue();
  await floor.focus();
  await page.keyboard.press("ArrowRight");
  await expect(floor).not.toHaveValue(f0);
  expect((await state(page)).undo).toBe(undoNow);
  // A thirteenth area is refused in words and changes nothing.
  await page.evaluate(() => {
    type P = { tracks: { clips: { effects: { kind: string; areas?: unknown[] }[] }[] }[] };
    const s = (window as unknown as { mdSession: { edit(label: string, f: (p: P) => unknown): void } }).mdSession;
    const twelve = Array.from({ length: 12 }, (_, i) => ({ kind: i === 0 ? "noise" : "treat", from: i * 11_000, to: i * 11_000 + 6_000, low: 100, high: 400 }));
    s.edit("Twelve areas", (p) => ({ ok: true, project: { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map((m) => (m.kind === "noise" ? { ...m, areas: twelve } : m)) })) })) } }));
  });
  await expect(win.getByTestId("noise-area")).toHaveCount(12);
  await win.getByTestId("noise-tool-noise").click();
  await drawOn(page, pl, 0.1, 0.5, 15_000, 6_000);
  await expect(page.getByTestId("toast")).toHaveText("The Noise editor holds 12 areas at most. Delete one to draw another.");
  await expect(page.getByTestId("toast")).toHaveAttribute("data-refusal", "true");
  expect((await state(page)).areas).toHaveLength(12);
});

test("what you hear is what you see: Processed is darker where the noise was, Removed shows it, and the spectrum strip and tiles follow", async ({ page }) => {
  const { win, spec } = await openEditor(page);
  const pl = plotOf((await spec.boundingBox())!);
  await drawOn(page, pl, 0.01, 0.31, 22_000, 20);
  await expect.poll(async () => (await state(page)).undo).toBe("Draw noise sample · Hum");
  await expect(win.getByTestId("noise-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("noise-hear-processed")).toHaveAccessibleName("Processed, up to date");
  await expect(win.getByTestId("noise-hear-processed").locator(".md-st-fdot")).toHaveAttribute("data-s", "final");
  // The base picture's mean brightness over the noise-only opening (hum and hiss, 40 Hz to 8 kHz).
  const block = { x0: pl.x0 + pl.w * 0.05, x1: pl.x0 + pl.w * 0.28, y0: yOf(pl, 8_000), y1: yOf(pl, 40) };
  const lum = () => page.evaluate((q) => {
    const c = document.querySelector('[data-testid="noise-spectrogram"]')!.previousElementSibling as HTMLCanvasElement;
    const r = c.getBoundingClientRect();
    const k = c.width / r.width;
    const x = Math.round((q.x0 - r.left) * k);
    const y = Math.round((q.y0 - r.top) * k);
    const d = c.getContext("2d")!.getImageData(x, y, Math.round((q.x1 - q.x0) * k), Math.round((q.y1 - q.y0) * k)).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    return sum / (d.length / 4);
  }, block);
  await win.getByTestId("noise-hear-original").click();
  await expect(win.getByTestId("noise-heard")).toHaveText("Original: the clip as it was recorded, with its effects off.");
  await expect.poll(lum).toBeGreaterThan(15);
  const orig = await lum();
  await win.getByTestId("noise-hear-processed").click();
  await expect.poll(lum).toBeLessThan(orig * 0.7);
  const proc = await lum();
  await win.getByTestId("noise-hear-removed").click();
  await expect.poll(lum).toBeGreaterThan(proc * 1.4);
  // X compares Original and Processed; D held is Removed noise and lets go back.
  await win.getByTestId("noise-hear-processed").click();
  await spec.focus();
  await page.keyboard.press("x");
  await expect(win.getByTestId("noise-hear-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.down("d");
  await expect(win.getByTestId("noise-hear-removed")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.up("d");
  await expect(win.getByTestId("noise-hear-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("2");
  await expect(win.getByTestId("noise-hear-processed")).toHaveAttribute("aria-pressed", "true");
  // The tiles: the noise inside the sample went down, the model has its frames and cover.
  await expect(win.getByTestId("noise-tile-noise").locator(".md-st-tv")).toHaveText(/^−\d+\.\d dB$/);
  // Under a second of noise makes a short sample by the artifact's measure (fewer than six
  // independent frames): said, with the amber mark.
  await expect(win.getByTestId("noise-tile-model")).toContainText(/\d+(\.\d)? frames/);
  await expect(win.getByTestId("noise-tile-model").locator(".md-pp-warn")).toHaveText("A short sample: the model is rough. Draw a longer stretch of noise.");
  await expect(win.getByTestId("noise-tile-level").locator(".md-st-tv")).toHaveText(/^−?\d+\.\d dB$/);
  // The readout names the pitch, its note, the time and the level under the pointer.
  await page.mouse.move(pl.x0 + pl.w * 0.5, yOf(pl, 440));
  await expect(win.getByTestId("noise-readout")).toHaveText(/^4\d\d Hz \([A-G]♯?4\) · 1\.5\d s · −\d+ dB$/);
  // The strip at the playhead: the noise model in blue (measured over every pitch, so solid) and
  // the processed spectrum in teal.
  const hues = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="noise-strip"]') as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let blue = 0;
    let teal = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b, a] = [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
      if (a < 200) continue;
      if (Math.abs(r - 119) < 30 && Math.abs(g - 161) < 30 && b > 220) blue++;
      if (Math.abs(r - 63) < 30 && Math.abs(g - 209) < 30 && Math.abs(b - 176) < 30) teal++;
    }
    return { blue, teal };
  });
  expect(hues.blue).toBeGreaterThan(150);
  expect(hues.teal).toBeGreaterThan(150);
});

type S = { mdSession: { playing: boolean; stop(): void; view: { playhead: number }; setView(v: unknown): void; project: { tracks: { clips: { start: number; sourceStart: number; length: number }[] }[] } } };
const session = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as S).mdSession;
  const c = s.project.tracks[0]!.clips[0]!;
  return { playing: s.playing, playhead: s.view.playhead, start: c.start, sourceStart: c.sourceStart, length: c.length };
});
/** Teal pixels on the spectrum strip (the spectrum shown at the playhead). */
const tealOnStrip = (page: Page) => page.evaluate(() => {
  const c = document.querySelector('[data-testid="noise-strip"]') as HTMLCanvasElement;
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let teal = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 200 && Math.abs(d[i]! - 63) < 30 && Math.abs(d[i + 1]! - 209) < 30 && Math.abs(d[i + 2]! - 176) < 30) teal++;
  return teal;
});

/** The window's fit at one size: the plot and the readout under it are in view on the first
 *  screen, zoomed too, and the strip shows the spectrum where the opening playback left the
 *  playhead (the clip's end). */
async function fitAt(page: Page, size: { width: number; height: number }, minH: number) {
  const { win, spec } = await openEditor(page, size);
  await expect.poll(async () => (await session(page)).playing, { timeout: 10_000 }).toBe(false);
  const body = win.locator(".md-wbody");
  const inView = async () => {
    await body.evaluate((el) => { el.scrollTop = 0; });
    const b = (await body.boundingBox())!;
    const pl = (await spec.boundingBox())!;
    const ro = (await win.getByTestId("noise-readout").boundingBox())!;
    return { plotTop: pl.y >= b.y, plotH: pl.height >= minH, readout: ro.y + ro.height <= b.y + b.height + 1 };
  };
  await expect.poll(inView).toEqual({ plotTop: true, plotH: true, readout: true });
  // Zoomed, nothing moves: the readout stays in view and the plot keeps its place and size.
  await win.getByTestId("noise-zoom-in").click();
  await expect(win.getByTestId("noise-overview")).toBeVisible();
  await expect.poll(inView).toEqual({ plotTop: true, plotH: true, readout: true });
  await win.getByRole("button", { name: "Whole clip" }).click();
  const at = await session(page);
  expect(at.playhead).toBe(at.start + at.length);
  await expect.poll(() => tealOnStrip(page)).toBeGreaterThan(50);
  return { win, spec };
}

test("at 800 × 900 the plot leaves the readout in view, zoomed too, and the strip shows the clip's end", async ({ page }) => {
  await fitAt(page, { width: 800, height: 900 }, 380);
});

test("the window's fit at 1440 × 900; the legend keeps its colours; Play plays the clip again after the opening playback; Enter adds an area", async ({ page }) => {
  const { win, spec } = await fitAt(page, { width: 1440, height: 900 }, 480);
  // The picture is the window: nearly as wide as the screen (owner's notes, 2026-12-23).
  expect((await spec.boundingBox())!.width).toBeGreaterThan(1150);

  // The legend's and the table's swatches keep their colours, and the unit sits by the colour bar.
  const sw = await win.evaluate((el) => {
    const probe = document.createElement("span");
    el.appendChild(probe);
    const tok = (v: string) => {
      probe.style.color = `var(${v})`;
      return getComputedStyle(probe).color;
    };
    const line = (c: string) => getComputedStyle(el.querySelector(`.md-nz-leg i.${c}`)!).borderTopColor;
    const out = { n: line("md-nz-li-n") === tok("--md-cyan"), a: line("md-nz-li-a") === tok("--md-amber"), m: line("md-nz-li-m") === tok("--md-blue"), p: line("md-nz-li-p") === tok("--md-teal"), dashed: getComputedStyle(el.querySelector(".md-nz-leg i.md-nz-li-n")!).borderTopStyle };
    probe.remove();
    const unit = el.querySelector(".md-nz-unit")!.getBoundingClientRect();
    const bar = el.querySelector(".md-nz-cbar")?.getBoundingClientRect();
    return { ...out, gap: bar ? unit.left - bar.right : -1 };
  });
  expect(sw).toEqual({ n: true, a: true, m: true, p: true, dashed: "dashed", gap: expect.any(Number) });
  expect(sw.gap).toBeGreaterThanOrEqual(0);
  expect(sw.gap).toBeLessThan(24);

  // Play after the opening playback plays the clip again from its start, not from Bar 1.
  await win.getByTestId("noise-play").click();
  await expect.poll(async () => { const q = await session(page); return q.playing && q.playhead >= q.start && q.playhead < q.start + q.length; }).toBe(true);
  await page.evaluate(() => {
    const s = (window as unknown as S).mdSession;
    if (s.playing) s.stop();
    const c = s.project.tracks[0]!.clips[0]!;
    s.setView({ ...s.view, playhead: c.start + 24_000 });
  });

  // Enter on the spectrogram adds an area of the kind under Draw: a second from the playhead,
  // over the pitch in view, selected so the arrows move it. One named step.
  await spec.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).areas).toEqual([{ kind: "noise", from: 24_000, to: 72_000, low: 20, high: 22_000 }]);
  expect((await state(page)).undo).toBe("Draw noise sample · Hum");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).areas[0]).toEqual({ kind: "noise", from: 28_800, to: 76_800, low: 20, high: 22_000 });
  await page.keyboard.press("Escape");
  await win.getByTestId("noise-tool-treat").click();
  await spec.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).areas.map((a) => a.kind)).toEqual(["noise", "treat"]);
  expect((await state(page)).undo).toBe("Draw treat area · Hum");
});

test("Noise editor: every control in the window has a Guide entry, reached by keyboard focus too", async ({ page }) => {
  const { win, spec } = await openEditor(page);
  const pl = plotOf((await spec.boundingBox())!);
  await drawOn(page, pl, 0.02, 0.3, 22_000, 20);
  await expect.poll(async () => (await state(page)).undo).toBe("Draw noise sample · Hum");
  await win.getByTestId("noise-zoom-in").click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const handles = await win.locator("button, input, select, canvas, [tabindex], [data-guide]").elementHandles();
  expect(handles.length).toBeGreaterThan(30);
  const missing: string[] = [];
  for (const h of handles) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") missing.push(`${name} → ${entry || "nothing"}`);
  }
  expect(missing).toEqual([]);
  for (const [id, entry] of [
    ["noise-spectrogram", "noise-editor"], ["noise-hear-removed", "noise-hear"], ["noise-play", "noise-transport"], ["noise-status", "noise-status"],
    ["noise-tool-treat", "noise-draw"], ["noise-zoom-in", "noise-zoom"], ["noise-overview", "noise-overview"], ["noise-strip", "noise-strip"],
    ["noise-floor", "noise-display"], ["noise-readout", "noise-readout"], ["noise-s-reductionDb", "noise-settings"], ["noise-tile-model", "noise-tiles"],
    ["noise-area", "noise-areas"], ["noise-recording", "noise-recording"], ["noise-look", "noise-look"],
  ] as const) {
    await win.getByTestId(id).first().evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card).toHaveAttribute("data-entry", entry);
  }
});
