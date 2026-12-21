import { expect, test, type Locator, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Bloom after the owner's "Loom B: sympathetic resonance" artifact (docs/spec/modules/bloom.md;
// owner's notes, 2026-12-10), with real pointer and key events: the artifact's window on a clip,
// its knobs with the artifact's readouts, its strings, its lanes (a click adds a point, a drag
// moves it, a right-click deletes it, a damper click flips the dampers) and its playback source
// (X switches Original and Blend, hold B and D). Each change is one named step.

const RATE = 48_000;
type Lanes = Record<"dampers" | "bias" | "q" | "decay", { at: number; v: number }[]>;
type Loom = { wet: number; gainDb: number; harmonics: number; bias: number; q: number; decay: number; dampers: boolean; strings: string; lanes: Lanes };
type W = {
  mdSession: {
    project: { tracks: { clips: { id: string; start: number; effects: { kind: string; id: string; loom?: Loom }[] }[] }[] };
    history: { undoLabel: string | null; entries: unknown[] };
    view: Record<string, unknown> & { playhead: number };
    playing: boolean;
    setView(v: unknown): void;
    edit(label: string, f: (p: unknown) => unknown): void;
    noiseAudition?: { mode: string };
    bloomLoomView(host: string, module: string): { at: number; length: number; origin: number; stats: { wet: Float32Array; resonators: number } | null; parts: { at: number; stats: { wet: Float32Array } | null }[] } | null;
  };
};

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "bloom");
  return { clip: c?.id ?? "", start: c?.start ?? 0, module: m?.id ?? "", loom: m?.loom ?? null, undo: s.history.undoLabel, n: s.history.entries.length, hear: s.noiseAudition?.mode ?? "processed", playhead: s.view.playhead };
});

/** C4, E4, G4 and C5 plucked, one after another, over three seconds. */
function plucks(): Buffer {
  const x = new Float32Array(3 * RATE);
  for (const [s, hz] of [[0, 261.63], [0.6, 329.63], [1.2, 392], [1.8, 523.25]] as const) {
    const s0 = Math.round(s * RATE);
    for (let k = 0; k < RATE / 2; k++) x[s0 + k]! += 0.3 * Math.exp((-k / RATE) * 6) * Math.sin((2 * Math.PI * hz * k) / RATE);
  }
  return monoWav(x, RATE);
}

async function open(page: Page): Promise<Locator> {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Pluck.wav", mimeType: "audio/wav", buffer: plucks() }]);
  await expect.poll(async () => (await state(page)).clip).not.toBe("");
  const { clip } = await state(page);
  await page.evaluate((c) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [c], tier: 1, area: null });
  }, clip);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-bloom").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Bloom · Pluck");
  const win = page.getByRole("dialog", { name: "Bloom, clip Pluck" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("bloom-state")).toHaveText(/^Done: 271 resonators\./, { timeout: 20_000 });
  return win;
}

/** The artifact's lane geometry on a canvas `h` high (392 in the artifact). */
const laneY = (b: { y: number; height: number }, i: number, f: number) => b.y + ((122 + i * 64 + 56 * f) / 392) * b.height;

/** The resonance's loudest sample from `from` on, in the last render. */
const wetPeak = (page: Page, from: number) => page.evaluate(({ from }) => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]!.clips[0]!;
  const m = c.effects.find((x) => x.kind === "bloom")!;
  const st = s.bloomLoomView(c.id, m.id)?.stats;
  if (!st) return null;
  let pk = 0;
  for (let i = from; i < st.wet.length; i++) pk = Math.max(pk, Math.abs(st.wet[i]!));
  return pk;
}, { from });

test("Bloom after Loom B: the artifact's knobs, strings and dampers, each change one step", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const win = await open(page);
  // The artifact's window: the lanes and the legend, the knobs with its readouts and defaults.
  await expect(win.getByTestId("bloom-lanes")).toHaveAttribute("role", "application");
  await expect(win.getByText("Sympathetic resonance: undamped strings that bloom around what you play.")).toBeVisible();
  const out = (id: string) => win.getByTestId(`bloom-${id}-out`);
  await expect(out("wet")).toHaveText("40 %");
  await expect(out("gain")).toHaveText("+9.0 dB");
  await expect(out("harmonics")).toHaveText("6");
  await expect(out("bias")).toHaveText("C4");
  await expect(out("q")).toHaveText("Q 1.5");
  await expect(out("decay")).toHaveText("1.51 s");
  await expect(win.getByTestId("bloom-dampers")).not.toBeChecked();
  await expect(win.getByTestId("bloom-count")).toHaveText("88 of 88 strings active");
  await expect(win.getByTestId("bloom-state")).toContainText("The ring runs 1.51 s past the clip");
  await expect(win.getByTestId("bloom-hint")).toContainText("? shows every key.");
  // As in the artifact, the settings sit in the right column with what it is doing under them.
  const side = win.locator("aside");
  for (const g of ["Blend", "Strings", "Resonance"]) await expect(side.getByRole("group", { name: g })).toBeVisible();
  await expect(side.getByTestId("bloom-state")).toBeVisible();

  // A string: click C4, one step; the count follows, and the key says so without colour.
  const key = (k: number) => win.locator(`[data-k="${k}"]`);
  await key(39).click();
  await expect.poll(async () => (await state(page)).loom?.strings[39]).toBe("0");
  expect((await state(page)).undo).toBe("String C4 off · Bloom · Pluck");
  await expect(key(39)).toHaveAttribute("aria-pressed", "false");
  await expect(win.getByTestId("bloom-count")).toHaveText("87 of 88 strings active");
  // From the keys: → to C♯4, Return switches it (Space only plays); ⇧← an octave down.
  await page.keyboard.press("ArrowRight");
  await expect(key(40)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).loom?.strings[40]).toBe("0");
  expect((await state(page)).undo).toBe("String C♯4 off · Bloom · Pluck");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(key(28)).toBeFocused();
  // None: nothing resonates, and the window says so once it has rendered.
  await win.getByTestId("bloom-none").click();
  await expect(win.getByTestId("bloom-count")).toHaveText("0 of 88 strings active");
  expect((await state(page)).undo).toBe("No strings · Bloom · Pluck");
  await expect(win.getByTestId("bloom-state")).toHaveText(/^No string is on/, { timeout: 20_000 });
  await win.getByTestId("bloom-invert").click();
  await expect(win.getByTestId("bloom-count")).toHaveText("88 of 88 strings active");
  expect((await state(page)).undo).toBe("Invert strings · Bloom · Pluck");
  // All when all are on changes nothing and records nothing.
  const n0 = (await state(page)).n;
  await win.getByTestId("bloom-all").click();
  await page.waitForTimeout(150);
  expect((await state(page)).n).toBe(n0);

  // The knobs: an arrow is one step, with the artifact's readout.
  await win.getByRole("slider", { name: "Wet/dry" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).loom?.wet).toBe(0.41);
  expect((await state(page)).undo).toBe("Wet/dry · Bloom · Pluck");
  await expect(out("wet")).toHaveText("41 %");
  await win.getByRole("slider", { name: "Gain" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).loom?.gainDb).toBe(8.5);
  await expect(out("gain")).toHaveText("+8.5 dB");
  await win.getByRole("slider", { name: "Bias note" }).focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).loom?.bias).toBe(49);
  await expect(out("bias")).toHaveText("E4");
  await win.getByRole("slider", { name: "Decay time" }).focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await state(page)).loom?.decay).toBe(0);
  await expect(out("decay")).toHaveText("0.10 s");
  await expect(win.getByTestId("bloom-state")).toContainText("The ring runs 0.10 s past the clip", { timeout: 20_000 });
  // A drag previews and records one step when it lets go.
  const h = win.getByRole("slider", { name: "Harmonics per string" });
  const hb = (await h.boundingBox())!;
  const n1 = (await state(page)).n;
  await page.mouse.move(hb.x + hb.width * (5 / 15), hb.y + hb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(hb.x + hb.width * ((5 + i) / 15), hb.y + hb.height / 2);
  await expect(out("harmonics")).toHaveText("12");
  expect((await state(page)).n, "nothing recorded mid-drag").toBe(n1);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).loom?.harmonics).toBe(12);
  expect((await state(page)).n - n1, "a drag is one step").toBe(1);
  expect((await state(page)).undo).toBe("Harmonics per string · Bloom · Pluck");

  // The dampers: down, one step; ⌘Z lifts them again.
  await win.getByTestId("bloom-dampers").click();
  await expect.poll(async () => (await state(page)).loom?.dampers).toBe(true);
  expect((await state(page)).undo).toBe("Dampers down · Bloom · Pluck");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).loom?.dampers).toBe(false);
  await win.screenshot({ path: "test-results/bloom-window.png" });
  expect(errors).toEqual([]);
});

test("Bloom's lanes: click adds a point, a drag moves it, right-click deletes it, a damper click stops the ring; the keys do the same", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const win = await open(page);
  const cv = win.getByTestId("bloom-lanes");
  const b = (await cv.boundingBox())!;
  const length = 3 * RATE;
  const X = (f: number) => b.x + f * b.width;

  // Q: a click halfway along, a quarter down from the lane's top.
  await page.mouse.click(X(0.5), laneY(b, 2, 0.25));
  await expect.poll(async () => (await state(page)).loom?.lanes.q.length).toBe(1);
  let s = await state(page);
  expect(s.undo).toBe("Add Q point · Bloom · Pluck");
  expect(s.loom!.lanes.q[0]!.at / length).toBeCloseTo(0.5, 2);
  expect(s.loom!.lanes.q[0]!.v).toBeCloseTo(0.75, 1);
  // Its drag: one step for the whole drag.
  const n0 = s.n;
  await page.mouse.move(X(0.5), laneY(b, 2, 0.25));
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(X(0.5 - i * 0.025), laneY(b, 2, 0.25 + i * 0.065));
  expect((await state(page)).n, "nothing recorded mid-drag").toBe(n0);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).n).toBe(n0 + 1);
  s = await state(page);
  expect(s.undo).toBe("Move Q point · Bloom · Pluck");
  expect(s.loom!.lanes.q[0]!.at / length).toBeCloseTo(0.25, 2);
  expect(s.loom!.lanes.q[0]!.v).toBeCloseTo(0.1, 1);
  await expect(cv).toHaveAttribute("aria-label", /Q: 1 point/);
  // Right-click deletes it.
  await page.mouse.click(X(0.25), laneY(b, 2, 0.9), { button: "right" });
  await expect.poll(async () => (await state(page)).loom?.lanes.q.length).toBe(0);
  expect((await state(page)).undo).toBe("Remove Q point · Bloom · Pluck");

  // The damper lane: a click puts the dampers down there; once it renders, the ring stops.
  await page.mouse.click(X(0.5), laneY(b, 0, 0.5));
  await expect.poll(async () => (await state(page)).loom?.lanes.dampers).toEqual([{ at: expect.any(Number), v: 1 }]);
  expect((await state(page)).undo).toBe("Add Damper point · Bloom · Pluck");
  const at = (await state(page)).loom!.lanes.dampers[0]!.at;
  expect(at / length).toBeCloseTo(0.5, 2);
  await expect.poll(async () => wetPeak(page, at + 6 * 96), { timeout: 20_000 }).toBe(0);
  // (Before it the strings ring.)
  expect(await wetPeak(page, RATE / 2)).toBeGreaterThan(1e-3);
  // A second click later flips them up again.
  await page.mouse.click(X(0.75), laneY(b, 0, 0.1));
  await expect.poll(async () => (await state(page)).loom?.lanes.dampers.map((q) => q.v)).toEqual([1, 0]);

  // The waveform lane moves the playhead.
  await page.mouse.click(X(0.5), b.y + (40 / 392) * b.height);
  await expect.poll(async () => (await state(page)).playhead - (await state(page)).start).toBeGreaterThan(0.49 * length);
  expect((await state(page)).playhead - (await state(page)).start).toBeLessThan(0.51 * length);

  // The keys: ↓ to Bias note, Return adds a point at the playhead at the knob's value.
  await cv.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).loom?.lanes.bias.length).toBe(1);
  s = await state(page);
  expect(s.undo).toBe("Add Bias note point · Bloom · Pluck");
  expect(s.loom!.lanes.bias[0]!.v).toBe(0.45);
  expect(Math.abs(s.loom!.lanes.bias[0]!.at - (s.playhead - s.start))).toBeLessThanOrEqual(1);
  // ⇧↑ raises the picked point, ⇧→ moves it a hundredth of the clip later, Delete takes it off.
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => (await state(page)).loom?.lanes.bias[0]?.v).toBe(0.5);
  expect((await state(page)).undo).toBe("Move Bias note point · Bloom · Pluck");
  const at0 = (await state(page)).loom!.lanes.bias[0]!.at;
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await state(page)).loom?.lanes.bias[0]?.at).toBe(at0 + length / 100);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).loom?.lanes.bias.length).toBe(0);
  expect((await state(page)).undo).toBe("Remove Bias note point · Bloom · Pluck");
  // A damper point is down or up: ⇧↑ is refused in words and changes nothing.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  const before = (await state(page)).n;
  await page.keyboard.press("Shift+ArrowUp");
  await expect(page.getByTestId("status")).toContainText("A damper point is down or up: ⇧← → move it in time.");
  const toast = page.getByTestId("toast");
  await expect(toast).toHaveAttribute("data-refusal", "true");
  expect((await state(page)).n).toBe(before);

  // Clear automation: every lane back to its knob, one step; again, refused.
  await win.getByTestId("bloom-clear").click();
  await expect.poll(async () => (await state(page)).loom?.lanes.dampers.length).toBe(0);
  expect((await state(page)).undo).toBe("Clear automation · Bloom · Pluck");
  await win.getByTestId("bloom-clear").click();
  await expect(page.getByTestId("status")).toContainText("No lane has points to clear.");
  await expect(cv).toHaveAttribute("aria-label", /Damper: the knob; Bias note: the knob; Q: the knob; Decay time: the knob/);
  expect(errors).toEqual([]);
});

test("Bloom's playback source: Original, Blend and Resonance only; X switches, B and D are held", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const win = await open(page);
  const radio = (name: string) => win.getByRole("radio", { name });
  await expect(radio("Blend")).toHaveAttribute("aria-checked", "true");
  await radio("Resonance only").click();
  await expect.poll(async () => (await state(page)).hear).toBe("resonance");
  await expect(radio("Resonance only")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByTestId("bloom-state")).toHaveText("Playing only the resonance, at its gain.");
  // It plays: the transport runs with only the resonance heard, and stops again.
  await win.getByTestId("bloom-play").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.playing)).toBe(true);
  await page.waitForTimeout(400);
  await win.getByTestId("bloom-play").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.playing)).toBe(false);
  // X: Original, then Blend.
  await win.getByTestId("bloom-lanes").focus();
  await page.keyboard.press("x");
  await expect.poll(async () => (await state(page)).hear).toBe("original");
  await page.keyboard.press("x");
  await expect.poll(async () => (await state(page)).hear).toBe("processed");
  // Hold B: the original while it is down; hold D: the resonance only.
  await page.keyboard.down("b");
  await expect.poll(async () => (await state(page)).hear).toBe("original");
  await page.keyboard.up("b");
  await expect.poll(async () => (await state(page)).hear).toBe("processed");
  await page.keyboard.down("d");
  await expect.poll(async () => (await state(page)).hear).toBe("resonance");
  await page.keyboard.up("d");
  await expect.poll(async () => (await state(page)).hear).toBe("processed");
  // The group from the keys: ← → choose.
  await radio("Blend").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).hear).toBe("original");
  await expect(radio("Original")).toBeFocused();
  // Nothing of this is a step.
  expect((await state(page)).undo).toBe("Add Bloom · Pluck");
  // Closing the window ends it.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect.poll(async () => (await state(page)).hear).toBe("processed");
  expect(errors).toEqual([]);
});

test("a Bloom from before Loom B keeps its window until it takes Loom B's resonance, in one step", async ({ page }) => {
  const win = await open(page);
  // As saved before format 29: no Loom B settings.
  await page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    type P = { tracks: { clips: { effects: Record<string, unknown>[] }[] }[] };
    s.edit("Bloom from before Loom B", (p) => {
      const q = p as P;
      return { ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map(({ loom: _l, ...m }) => m) })) })) } };
    });
  });
  await expect(win.getByTestId("bloom-old")).toBeVisible();
  await expect(win.getByTestId("bloom-graph")).toBeVisible();
  await win.getByTestId("bloom-use-loom").click();
  await expect.poll(async () => (await state(page)).loom?.strings).toBe("1".repeat(88));
  expect((await state(page)).undo).toBe("Use Loom B's resonance · Bloom · Pluck");
  await expect(win.getByTestId("bloom-lanes")).toBeVisible();
  await expect(win.getByTestId("bloom-state")).toHaveText(/^Done: 271 resonators\./, { timeout: 20_000 });
});

/** The loudest resonance in each part of a Bloom's last renders, from a lane sample on. */
const partPeaks = (page: Page, host: string, module: string, from: number) => page.evaluate(({ host, module, from }) => {
  const v = (window as unknown as W).mdSession.bloomLoomView(host, module);
  if (!v || v.parts.some((x) => !x.stats)) return null;
  return v.parts.map((x) => {
    let pk = 0;
    for (let i = Math.max(0, from - v.origin - x.at); i < x.stats!.wet.length; i++) pk = Math.max(pk, Math.abs(x.stats!.wet[i]!));
    return pk;
  });
}, { host, module, from });

test("Bloom's lanes stay on the audio: a trimmed clip's run on its recording, a set's on the timeline under each clip", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Pluck.wav", mimeType: "audio/wav", buffer: plucks() }, { name: "Keys.wav", mimeType: "audio/wav", buffer: plucks() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[1]?.clips.length ?? 0)).toBe(1);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  // Pluck's head trimmed by half a second (as its left edge leaves it); Keys moved 3.5 s after
  // where Pluck began.
  const S = await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.clips[0]!.start);
  await page.evaluate((S) => {
    type C = { start: number; sourceStart: number; length: number };
    type P = { tracks: { clips: C[] }[] };
    (window as unknown as { mdSession: { edit(label: string, f: (p: P) => unknown): void } }).mdSession.edit("Trim and move", (p) => ({
      ok: true,
      project: { ...p, tracks: p.tracks.map((t, i) => ({ ...t, clips: t.clips.map((c) => (i === 0 ? { ...c, start: S + 24_000, sourceStart: 24_000, length: c.length - 24_000 } : { ...c, start: S + 168_000 })) })) },
    }));
  }, S);
  const ids = await page.evaluate(() => (window as unknown as W).mdSession.project.tracks.map((t) => t.clips[0]!.id));
  const pick = (sel: string[]) => page.evaluate((sel) => { const s = (window as unknown as W).mdSession; s.setView({ ...s.view, selectedClips: sel, tier: 1, area: null }); }, sel);

  // The trimmed clip: its lanes start at the recording's sample 24 000, under the window's left edge.
  await pick([ids[0]!]);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-bloom").click();
  let win = page.getByRole("dialog", { name: "Bloom, clip Pluck" });
  await expect(win.getByTestId("bloom-state")).toHaveText(/^Done: 271 resonators\./, { timeout: 20_000 });
  const mod = await page.evaluate((c) => (window as unknown as W).mdSession.project.tracks[0]!.clips.find((x) => x.id === c)!.effects.find((m) => m.kind === "bloom")!.id, ids[0]!);
  const v = await page.evaluate(({ c, m }) => { const x = (window as unknown as W).mdSession.bloomLoomView(c, m)!; return { at: x.at, length: x.length, origin: x.origin }; }, { c: ids[0]!, m: mod });
  expect(v).toEqual({ at: S + 24_000, length: 3 * RATE - 24_000, origin: 24_000 });
  let cv = win.getByTestId("bloom-lanes");
  let b = (await cv.boundingBox())!;
  await page.mouse.click(b.x + 0.5 * b.width, laneY(b, 0, 0.5));
  await expect.poll(async () => (await state(page)).loom?.lanes.dampers.length).toBe(1);
  const at = (await state(page)).loom!.lanes.dampers[0]!.at;
  expect(Math.abs(at - (24_000 + 0.5 * v.length))).toBeLessThan(v.length / 100);
  // Once rendered, the ring stops where the click was on the recording.
  await expect.poll(() => partPeaks(page, ids[0]!, mod, at + 6 * 96), { timeout: 20_000 }).toEqual([0]);
  expect((await partPeaks(page, ids[0]!, mod, at - 2_400))![0]).toBeGreaterThan(1e-3);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);

  // Both clips as a set: its lanes run on the timeline from Pluck's start to the end of Keys.
  await pick(ids);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-bloom").click();
  win = page.getByRole("dialog", { name: /^Bloom, set / });
  await expect(win.getByTestId("bloom-state")).toHaveText(/^Done: 271 resonators\./, { timeout: 20_000 });
  type SetW = { mdSession: { project: { sets: { id: string; effects: { id: string; kind: string; loom?: Loom }[] }[] } } };
  const set = await page.evaluate(() => { const st = (window as unknown as SetW).mdSession.project.sets[0]!; return { id: st.id, mod: st.effects.find((m) => m.kind === "bloom")!.id }; });
  const length = 168_000 + 3 * RATE - 24_000;
  await expect.poll(() => page.evaluate(({ id, mod }) => { const x = (window as unknown as W).mdSession.bloomLoomView(id, mod); return x && { at: x.at, length: x.length, origin: x.origin, parts: x.parts.map((q) => q.at), drawn: x.parts.every((q) => q.stats) }; }, set), { timeout: 20_000 })
    .toEqual({ at: S + 24_000, length, origin: S + 24_000, parts: [0, 144_000], drawn: true });
  cv = win.getByTestId("bloom-lanes");
  b = (await cv.boundingBox())!;
  // Keys is drawn where it sits: its first pluck (3.55 s after where Pluck began) is orange in the
  // waveform lane, after Pluck's silent end and the gap.
  const orange = await cv.evaluate((el: HTMLCanvasElement, f: number) => {
    const g = el.getContext("2d")!;
    const k = el.width / el.clientWidth;
    const d = g.getImageData(Math.floor(f * el.width), 0, Math.max(1, Math.round(4 * k)), Math.round((114 / 392) * el.height)).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 150 && d[i + 1]! > 80 && d[i + 1]! < 200 && d[i + 2]! < 120) n++;
    return n;
  }, (168_000 + 2_400 - 24_000) / length);
  expect(orange, "orange of Keys' first pluck").toBeGreaterThan(0);
  // A damper click 0.9 s into Keys stops the ring there, in both clips.
  await page.mouse.click(b.x + ((211_200 - 24_000) / length) * b.width, laneY(b, 0, 0.5));
  const dampers = () => page.evaluate(({ mod }) => (window as unknown as SetW).mdSession.project.sets[0]!.effects.find((m) => m.id === mod)!.loom!.lanes.dampers, set);
  await expect.poll(async () => (await dampers()).length).toBe(1);
  const t = (await dampers())[0]!.at;
  expect(Math.abs(t - (S + 211_200))).toBeLessThan(length / 100);
  await expect.poll(() => partPeaks(page, set.id, set.mod, t + 6 * 96), { timeout: 20_000 }).toEqual([0, 0]);
  // (Keys rang before it.)
  const before = await page.evaluate(({ id, mod, t }) => {
    const x = (window as unknown as W).mdSession.bloomLoomView(id, mod)!;
    const w = x.parts[1]!.stats!.wet;
    const end = t - x.origin - x.parts[1]!.at;
    let pk = 0;
    for (let i = end - 4_800; i < end; i++) pk = Math.max(pk, Math.abs(w[i]!));
    return pk;
  }, { ...set, t });
  expect(before).toBeGreaterThan(1e-3);
  await page.screenshot({ path: "test-results/bloom-set.png" });
  expect(errors).toEqual([]);
});
