import { expect, test, type Locator, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Pitch after the owner's pitch graph artifact (owner's notes, 2026-12-10; docs/spec/modules/
// pitch.md), with real pointer and key events: chords placed from the strip, a curve drawn with
// clicks and a double-click, its points dragged and removed, red stretches named from the menu,
// the keyboard's way through the same, and keys that stay inside the window. Each change is one
// named step.

test.use({ viewport: { width: 1440, height: 900 } });

const RATE = 48_000;
/** Two voice-like notes: A3 30¢ sharp from 0.5 s to 1.3 s, C4 20¢ flat from 1.6 s to 2.4 s. */
function voiceWav(): Buffer {
  const n = 3 * RATE;
  const x = new Float32Array(n);
  const note = (a: number, b: number, f: number) => {
    for (let i = Math.round(a * RATE); i < Math.round(b * RATE); i++) {
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * f * h * i) / RATE) / h;
      x[i] = 0.2 * v;
    }
  };
  note(0.5, 1.3, 220 * 2 ** (30 / 1200));
  note(1.6, 2.4, 261.6256 * 2 ** (-20 / 1200));
  return monoWav(x, RATE);
}

interface PitchState { source: string; curves: { at: number; m: number }[][]; marks: { from: number; to: number; note: number }[]; grid: string; method: string; formant: number }
type W = { mdSession: { project: { chords?: { start: number; length: number; symbol: string }[]; tracks: { clips: { id: string; start: number; effects: ({ kind: string } & Partial<PitchState>)[] }[] }[] }; history: { undoLabel: string | null }; view: { selectedClips: string[]; playhead: number }; setView(v: unknown): void } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "pitch");
  return { id: c?.id ?? "", start: c?.start ?? -1, clips: s.project.tracks[0]?.clips.length ?? 0, undo: s.history.undoLabel, chords: (s.project.chords ?? []).map((b) => [b.start - (c?.start ?? 0), b.symbol] as const), m: m as unknown as PitchState | undefined, selected: s.view.selectedClips, playhead: s.view.playhead - (c?.start ?? 0) };
});

async function open(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: voiceWav() }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  const { id } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-pitch").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Pitch · Voice");
  const win = page.getByRole("dialog", { name: "Pitch, clip Voice" });
  await expect(win).toBeVisible();
  const graph = win.getByTestId("pitch-graph");
  await expect(graph).not.toHaveAttribute("data-view", "", { timeout: 20_000 });
  return { win, graph };
}

/** Screen places on the graph for a time (s, from the source's start) and a MIDI pitch, read from
 *  the view the graph reports and the artifact's margins. */
async function geo(graph: Locator) {
  const bb = (await graph.boundingBox())!;
  const [t0, t1, m0, m1] = (await graph.getAttribute("data-view"))!.split(" ").map(Number) as [number, number, number, number];
  return {
    X: (s: number) => bb.x + 48 + ((s * RATE - t0) / (t1 - t0)) * (bb.width - 56),
    Y: (m: number) => bb.y + 40 + ((m1 - m) / (m1 - m0)) * (bb.height - 48),
    strip: bb.y + 12,
    ruler: bb.y + 32,
    view: [t0, t1, m0, m1] as const,
  };
}

test("chords from the strip, a curve drawn with clicks, dragged, trimmed and cleared, each one named step", async ({ page }) => {
  const { win, graph } = await open(page);
  await expect(win.getByTestId("pitch-said")).toHaveText("Pitch analysed. Add chords, draw curves, then Render.");
  // A new Pitch follows its curves only, on the harmonic engine. Its settings sit on one row.
  await expect(win.getByTestId("pitch-source")).toHaveValue("curves");
  await expect(win.getByTestId("pitch-method")).toHaveValue("harmonic");
  expect((await win.locator('[data-guide="pitch-controls"]').boundingBox())!.height).toBeLessThan(40);
  let g = await geo(graph);
  // The view opens half a second before the first sung note, 14 semitones either side of the
  // sung pitch's median (the second note's, C4 −20¢, here).
  expect(g.view[0]).toBe(0);
  expect(g.view[3] - g.view[2]).toBeCloseTo(28, 3);
  expect(Math.abs((g.view[2] + g.view[3]) / 2 - 59.8)).toBeLessThan(0.1);
  expect(await graph.getAttribute("data-red")).toBe("0");

  // The strip: C on the nearest beat (100 bpm: 0.6 s), then F from 1.2 s.
  await page.mouse.click(g.X(0.5), g.strip);
  await expect.poll(async () => (await state(page)).undo).toBe("Place chord C");
  await win.getByTestId("pitch-chord-root").selectOption("5");
  await page.mouse.click(g.X(1.3), g.strip);
  await expect.poll(async () => (await state(page)).chords).toEqual([[28_800, "C"], [57_600, "F"]]);
  // A3 is off the C chord: its stretch turns red, and the readout says so in words. Reading it
  // moves nothing: the graph stays where it was.
  await expect.poll(async () => Number(await graph.getAttribute("data-red"))).toBeGreaterThan(10);
  const box = await graph.boundingBox();
  await page.mouse.move(g.X(0.9), g.Y(57.3));
  await expect(win.getByTestId("pitch-read")).toHaveText(/^0\.90 s · A3 \+\d+¢ · \d+¢ from G in C, off chord$/);
  expect(await graph.boundingBox()).toEqual(box);
  // Right-click on the strip takes F off again.
  await page.mouse.click(g.X(1.5), g.strip, { button: "right" });
  await expect.poll(async () => (await state(page)).undo).toBe("Remove chord F");

  // A curve: the first click snaps to the sung pitch wherever it lands, the next two points sit
  // where clicked, and a double-click finishes it on the sung pitch.
  g = await geo(graph);
  await page.mouse.click(g.X(0.6), g.Y(60));
  await expect(graph).toHaveAttribute("data-drawing", "1");
  await page.mouse.click(g.X(0.8), g.Y(57));
  await page.mouse.click(g.X(1.0), g.Y(57));
  await page.mouse.dblclick(g.X(1.15), g.Y(59));
  await expect.poll(async () => (await state(page)).undo).toBe("Draw pitch curve · Voice");
  await expect(graph).toHaveAttribute("data-drawing", "0");
  await expect(win.getByTestId("pitch-said")).toHaveText("Curve added. Draw more, or press Render.");
  let s = await state(page);
  expect(s.m!.curves).toHaveLength(1);
  const c = s.m!.curves[0]!;
  expect(c).toHaveLength(4);
  expect(Math.abs(c[0]!.m - 57.3)).toBeLessThan(0.05);
  expect(Math.abs(c[3]!.m - 57.3)).toBeLessThan(0.05);
  expect(Math.abs(c[1]!.m - 57)).toBeLessThan(0.1);
  expect(Math.abs(c[1]!.at - 0.8 * RATE)).toBeLessThan(0.01 * RATE);
  await expect(win.getByTestId("pitch-state")).toHaveText("Rendered and up to date.", { timeout: 20_000 });
  await expect(graph).toHaveAccessibleName(/ 1 curve, 0 named stretches, /);

  // A drag moves an inner point; one step on release.
  await page.mouse.move(g.X(0.8), g.Y(c[1]!.m));
  await page.mouse.down();
  await page.mouse.move(g.X(0.8), g.Y(c[1]!.m) - 20, { steps: 4 });
  await page.mouse.move(g.X(0.8), g.Y(c[1]!.m) - 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Move curve point · Voice");
  s = await state(page);
  expect(s.m!.curves[0]![1]!.m).toBeGreaterThan(c[1]!.m + 0.5);
  expect(s.m!.curves[0]![1]!.at).toBe(c[1]!.at);

  // Right-click removes an inner point; ⌘Z brings it back.
  await page.mouse.click(g.X(1.0), g.Y(c[2]!.m), { button: "right" });
  await expect.poll(async () => (await state(page)).undo).toBe("Remove curve point · Voice");
  expect((await state(page)).m!.curves[0]).toHaveLength(3);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).m!.curves[0]!.length).toBe(4);
  // The first and last points hold the curve to the sung pitch: right-click on one takes the
  // whole curve, and moves no other point.
  await page.mouse.click(g.X(c[3]!.at / RATE), g.Y(c[3]!.m), { button: "right" });
  await expect.poll(async () => (await state(page)).undo).toBe("Remove pitch curve · Voice");
  expect((await state(page)).m!.curves).toEqual([]);
  await expect(win.getByTestId("pitch-said")).toHaveText("Curve 1 removed. ⌘Z brings it back.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).m!.curves[0]!.length).toBe(4);
  expect((await state(page)).m!.curves[0]![2]).toEqual(c[2]);

  // A drag on empty graph pans and changes nothing in the project.
  const u = (await state(page)).undo;
  const v0 = await graph.getAttribute("data-view");
  await page.mouse.move(g.X(2.0), g.Y(50));
  await page.mouse.down();
  await page.mouse.move(g.X(2.0) - 60, g.Y(50) + 30, { steps: 5 });
  await page.mouse.up();
  expect(await graph.getAttribute("data-view")).not.toBe(v0);
  expect((await state(page)).undo).toBe(u);
  expect((await state(page)).m!.curves).toHaveLength(1);

  await page.screenshot({ path: "test-results/pitch-graph.png" });

  // Clear curves: one step, then a refusal in words when there is nothing to clear.
  await win.getByTestId("pitch-clear").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Clear pitch curves · Voice");
  expect((await state(page)).m!.curves).toEqual([]);
  await win.getByTestId("pitch-clear").click();
  await expect(page.getByTestId("status")).toHaveText("There are no curves to clear.");
});

test("a red stretch names its note from the menu, by pointer and by keys", async ({ page }) => {
  const { win, graph } = await open(page);
  const g = await geo(graph);
  await page.mouse.click(g.X(0.5), g.strip);
  await expect.poll(async () => Number(await graph.getAttribute("data-red"))).toBeGreaterThan(10);
  const red0 = Number(await graph.getAttribute("data-red"));
  // Click on the red trace: the menu offers two semitones either side, ★ on the chord's tones.
  await page.mouse.click(g.X(1.0), g.Y(57.3));
  const pop = win.getByTestId("pitch-pop");
  await expect(pop).toBeVisible();
  await expect(pop.getByRole("menuitem")).toHaveText(["B3", "A♯3", "A3", "G♯3", "G3 ★"]);
  await expect(pop.getByRole("menuitem", { name: "G3, a chord tone" })).toBeVisible();
  // The focus starts on the note as sung; Esc closes the menu and keeps the window.
  await expect(pop.getByRole("menuitem").nth(2)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await expect(win).toBeVisible();
  // A press anywhere else closes the menu too.
  await page.mouse.click(g.X(1.0), g.Y(57.3));
  await expect(pop).toBeVisible();
  await win.getByTestId("pitch-said").click();
  await expect(pop).toHaveCount(0);
  // Named A3 (not in C), the stretch is measured against the nearest semitone: no longer red.
  await page.mouse.click(g.X(1.0), g.Y(57.3));
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Name stretch note · Voice");
  const m = (await state(page)).m!;
  expect(m.marks).toHaveLength(1);
  expect(m.marks[0]!.note).toBe(57);
  await expect.poll(async () => Number(await graph.getAttribute("data-red"))).toBeLessThan(red0);
  // The grid and named stretches only recolour: the render stays.
  await expect(win.getByTestId("pitch-state")).toHaveText(/^Rendered and up to date\./);
  await win.getByTestId("pitch-grid").selectOption("ji");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch grid · Voice");
  await expect(win.getByTestId("pitch-state")).toHaveText(/^Rendered and up to date\./);
});

test("the keyboard draws, picks and moves points, and keys stay inside the window", async ({ page }) => {
  const { win, graph } = await open(page);
  let g = await geo(graph);
  // The ruler moves the playhead to 0.7 s.
  await page.mouse.click(g.X(0.7), g.ruler);
  await graph.focus();
  const before = await state(page);
  // P starts a curve at the playhead, ⇧→ moves the playhead to the next beat (1.2 s at 100 bpm),
  // P adds a point, Enter keeps it.
  await page.keyboard.press("p");
  await expect(graph).toHaveAttribute("data-drawing", "1");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).playhead).toBe(1.2 * RATE);
  await page.keyboard.press("p");
  await expect(graph).toHaveAttribute("data-drawing", "2");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Draw pitch curve · Voice");
  let c = (await state(page)).m!.curves[0]!;
  expect(c).toHaveLength(2);
  expect(Math.abs(c[0]!.m - 57.3)).toBeLessThan(0.05);
  expect(c[1]!.at).toBe(1.2 * RATE);
  // From a beat, ⇧→ and ⇧← step one beat each way, never two.
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).playhead).toBe(1.8 * RATE);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await state(page)).playhead).toBe(1.2 * RATE);
  // C places the chosen chord on the beat nearest the playhead.
  await page.keyboard.press("c");
  await expect.poll(async () => (await state(page)).undo).toBe("Place chord C");
  expect((await state(page)).chords).toEqual([[1.2 * RATE, "C"]]);
  // Full stop picks the first point, and says which in words; an end point keeps to the sung pitch.
  await page.keyboard.press(".");
  await expect(win.getByTestId("pitch-said")).toHaveText(/^Curve 1, point 1 of 2: A3 \+\d+¢ at 0\.\d\d s\.$/);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("status")).toHaveText(/^The first and last points stay on the sung pitch\./);
  // ← → move it in time, one step each.
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).undo).toBe("Move curve point · Voice");
  expect((await state(page)).m!.curves[0]![0]!.at).toBe(c[0]!.at + 480);
  // Delete on an end point takes its curve with it.
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).undo).toBe("Remove pitch curve · Voice");
  expect((await state(page)).m!.curves).toEqual([]);

  // Esc stops a curve being drawn, then closes nothing more until pressed again.
  await page.keyboard.press("p");
  await expect(graph).toHaveAttribute("data-drawing", "1");
  await page.keyboard.press("Backspace");
  await expect(graph).toHaveAttribute("data-drawing", "0");
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  await expect(graph).toHaveAttribute("data-drawing", "0");
  await expect(win).toBeVisible();

  // Keys inside the graph never reach the Deck: Delete, Backspace, the arrows, letters.
  for (const k of ["Delete", "Backspace", "ArrowUp", "ArrowLeft", "q", "m", "r", "Shift+ArrowUp"]) await page.keyboard.press(k);
  const after = await state(page);
  expect(after.clips).toBe(before.clips);
  expect(after.start).toBe(before.start);
  expect(after.selected).toEqual(before.selected);
  // + and − zoom, 0 returns to the opening view.
  g = await geo(graph);
  await page.keyboard.press("+");
  const zoomed = await geo(graph);
  expect(zoomed.view[1] - zoomed.view[0]).toBeLessThan(g.view[1] - g.view[0]);
  await page.keyboard.press("0");
  await expect(graph).toHaveAttribute("data-view", (await geo(graph)).view.map((x, i) => (i < 2 ? String(Math.round(x)) : x.toFixed(3))).join(" "));

  // Tab reaches the settings; the graph and the controls are named for screen readers.
  await expect(graph).toHaveAccessibleName(/^Pitch graph of Voice, .* Click to draw a curve on the sung pitch/);
  await expect(graph).toHaveAttribute("role", "application");
  await expect(win.getByRole("combobox", { name: "Target" })).toBeVisible();
  await expect(win.getByRole("slider", { name: "Formants follow pitch" })).toBeVisible();
  // Esc with nothing to stop closes the window.
  await graph.focus();
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("Chromatic shows the automatic targets with Strength and Natural feel, and an older Pitch keeps PSOLA", async ({ page }) => {
  const { win } = await open(page);
  await expect(win.getByLabel("Strength in %")).toHaveCount(0);
  await win.getByTestId("pitch-source").selectOption("chromatic");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch target source · Voice");
  await expect(win.getByLabel("Strength in %")).toBeVisible();
  await expect(win.getByLabel("Natural feel in %")).toBeVisible();
  await win.getByTestId("pitch-source").selectOption("chords");
  await expect.poll(async () => (await state(page)).m!.source).toBe("chords");
  await win.getByTestId("pitch-method").selectOption("psola");
  await expect.poll(async () => (await state(page)).m!.method).toBe("psola");
  await expect(win.getByTestId("pitch-state")).toHaveText(/Rendered and up to date\./, { timeout: 20_000 });
});
