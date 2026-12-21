import { expect, test, type Locator, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The Master EQ's window after the owner's Master EQ artifact (owner's notes, 2026-12-10: "All FX
// should closely match their corresponding artifacts both in processing and interface";
// docs/spec/modules/master-eq.md; reference/demos/master-eq.html), with real pointer and key
// events: its bar (play, Original or EQ, What changed), its toolbar (Link, Process, Edit,
// Presets, Amount), the reference spectra from the Library's References folder, the graph, the
// band chips and the selected band's panel, the dynamic bands over the song, the readouts and
// Output. The store is only read, never driven.

type Band = { kind: string; freq: number; gainDb: number; q: number; on: boolean; acts: string; slope?: number; dynamic: { dir: string; thresholdDb: number; rangeDb: number } | null };
type Lin = { proc: string; amount: number; match: boolean; outDb: number };
type W = { mdSession: { meqAudition?: string; history: { undoLabel: string; entries: unknown[] }; project: { tracks: { clips: unknown[] }[]; master?: { modules: { kind: string; bypass: boolean; bands?: Band[]; linear?: Lin }[] } } } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const m = s.project.master?.modules.find((x) => x.kind === "meq");
  return { bands: m?.bands ?? [], linear: m?.linear ?? null, bypass: m?.bypass ?? null, undo: s.history.undoLabel, n: s.history.entries.length, clips: s.project.tracks.reduce((a, t) => a + t.clips.length, 0), hear: s.meqAudition ?? null };
});

/** Where a frequency and a gain sit on the graph (meqPaint.ts, `meqGeo`: margins of 46, 50, 12 and
 *  26 px, 20 Hz to 20 kHz across, ±12 dB until the Gain display changes). */
async function geo(graph: Locator, gr = 12) {
  const b = (await graph.boundingBox())!;
  const pw = b.width - 96;
  const ph = b.height - 38;
  return {
    box: b,
    x: (f: number) => b.x + 46 + (pw * Math.log(f / 20)) / Math.log(1000),
    y: (db: number) => b.y + 12 + ph / 2 - (db / gr) * (ph / 2),
  };
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

/** Put audio files in the Library's References folder, as the user would. */
async function putReferences(page: Page, files: readonly { name: string; bytes: Buffer }[]) {
  await page.evaluate(async (list) => {
    const root = await navigator.storage.getDirectory();
    const lib = await (await root.getDirectoryHandle("md-workspace", { create: true })).getDirectoryHandle("AudioLibrary", { create: true });
    const dir = await lib.getDirectoryHandle("References", { create: true });
    for (const f of list) {
      const w = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
      await w.write(new Uint8Array(f.bytes));
      await w.close();
    }
  }, files.map((f) => ({ name: f.name, bytes: Array.from(f.bytes) })));
}

async function open(page: Page): Promise<{ win: Locator; master: Locator; graph: Locator }> {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  // A stereo file.
  await page.getByTestId("import-input").setInputFiles([{ name: "Wide.wav", mimeType: "audio/wav", buffer: sineWav(3, 220, 48_000, 0.5, 2) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Wide");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master EQ" }).click();
  await expect(page.getByTestId("status")).toContainText("Add Master EQ · Master");
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  const win = page.getByRole("dialog", { name: "Master EQ, Master" });
  await expect(win).toBeVisible();
  return { win, master, graph: page.getByTestId("meq-graph") };
}

/** Every bounce rendered, so no late "ready" message takes a refusal's place in the status. */
const settled = (page: Page) => expect.poll(() => page.evaluate(() => Object.values((window as unknown as { mdSession: { bounceStates: Record<string, string> } }).mdSession.bounceStates).every((x) => x === "solid" || x === "none")), { timeout: 60_000 }).toBe(true);

const ready = async (page: Page) => {
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 30_000 });
  await expect(page.getByTestId("meq-status")).toHaveText("Ready", { timeout: 10_000 });
};

test("meq window: laid out as the artifact; double-click adds a band where clicked, on it resets, a drag moves it, one named step each", async ({ page }) => {
  const { win, graph } = await open(page);
  // The artifact's parts, in its order: the bar, the toolbar, the references, the graph, the
  // bands and the panel, the strip, the readouts and Output.
  for (const id of ["meq-play", "meq-original", "meq-eq", "meq-delta", "meq-heard", "meq-time", "meq-status", "meq-link", "meq-proc-lr", "meq-proc-ms", "meq-preset", "meq-amount", "meq-ref-genre", "meq-add-ref", "meq-graph", "meq-readout", "meq-strip", "meq-tiles", "meq-k-out", "meq-match"]) await expect(win.getByTestId(id), id).toBeVisible();
  await expect(win.getByRole("group", { name: "Bands" })).toContainText("none yet");
  await expect(win.getByRole("group", { name: "Selected band" })).toContainText("No band selected.");
  // The Master EQ takes most of the screen (owner's notes, 2026-12-10).
  const g = await geo(graph);
  expect(g.box.width).toBeGreaterThan(0.6 * page.viewportSize()!.width);
  await ready(page);
  // Hovering reads the mix's level where the pointer is.
  await page.mouse.move(g.x(220), g.y(0));
  await expect(page.getByTestId("meq-readout")).toContainText("Mix");
  await expect(page.getByTestId("meq-readout")).toContainText("Pop average");
  const before = await state(page);
  await page.mouse.dblclick(g.x(2000), g.y(6));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  const s = await state(page);
  expect(s.bands).toHaveLength(1);
  expect(s.bands[0]!.kind).toBe("peaking");
  expect(Math.abs(Math.log2(s.bands[0]!.freq / 2000))).toBeLessThan(0.05);
  expect(s.bands[0]!.gainDb).toBe(6);
  expect(s.n).toBe(before.n + 1);
  // The new band is selected: its chip is pressed and the panel shows it.
  await expect(win.getByTestId("meq-chip-1")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("meq-type")).toHaveValue("peaking");
  await expect(win.getByTestId("meq-k-freq")).toBeVisible();
  // Double-click on the band resets it, and adds nothing.
  await page.mouse.dblclick(g.x(s.bands[0]!.freq), g.y(6));
  await expect(page.getByTestId("status")).toContainText("Master EQ · reset band");
  const t = await state(page);
  expect(t.bands).toHaveLength(1);
  expect(t.bands[0]!.gainDb).toBe(0);
  // A drag moves it, as one step.
  await page.mouse.move(g.x(t.bands[0]!.freq), g.y(0));
  await page.mouse.down();
  await page.mouse.move(g.x(500), g.y(-6), { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("status")).toContainText("Master EQ · band");
  const u = await state(page);
  expect(u.n).toBe(t.n + 1);
  expect(Math.abs(Math.log2(u.bands[0]!.freq / 500))).toBeLessThan(0.05);
  expect(Math.abs(u.bands[0]!.gainDb + 6)).toBeLessThan(0.15);
  // ⇧ while dragging keeps whole half decibels.
  await page.mouse.move(g.x(u.bands[0]!.freq), g.y(u.bands[0]!.gainDb));
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(g.x(800), g.y(3.3), { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await state(page)).n).toBe(u.n + 1);
  const v = await state(page);
  expect(v.bands[0]!.gainDb * 2).toBe(Math.round(v.bands[0]!.gainDb * 2));
  // A band below 100 Hz is a low shelf, above 5 kHz a high shelf.
  await page.mouse.dblclick(g.x(50), g.y(4));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Low shelf");
  await page.mouse.dblclick(g.x(10_000), g.y(-4));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add High shelf");
  expect((await state(page)).bands.map((b) => b.kind)).toEqual(["peaking", "lowshelf", "highshelf"]);
  await page.screenshot({ path: "test-results/master-eq-window.png" });
});

test("meq window: Add and the chips by keyboard; the arrows nudge, one step a moment after the last; Delete removes the band and never reaches the Deck", async ({ page }) => {
  const { win, graph } = await open(page);
  const bell = win.getByTestId("meq-add-peaking");
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  await page.keyboard.press("Tab");
  await expect(win.getByTestId("meq-add-lowshelf")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Low shelf");
  let s = await state(page);
  expect(s.bands.map((b) => [b.kind, b.freq, b.gainDb])).toEqual([["peaking", 1000, 3], ["lowshelf", 120, 2]]);
  // Chip 1 by keyboard selects band 1.
  const chip1 = win.getByTestId("meq-chip-1");
  await chip1.focus();
  await page.keyboard.press("Enter");
  await expect(chip1).toHaveAttribute("aria-pressed", "true");
  await expect(chip1).toHaveAccessibleName(/^Band 1: Bell at 1 kHz, \+3(\.0)? dB, Q 1\.00/);
  await expect(win.getByTestId("meq-chip-2")).toHaveAttribute("aria-pressed", "false");
  // The arrows on the graph: up half a decibel, ⌥ a tenth, right a semitone. Heard at once, kept
  // a moment after the last: the gain is one step, the frequency another.
  const n0 = (await state(page)).n;
  await graph.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).n).toBe(n0 + 2);
  s = await state(page);
  expect(s.bands[0]!.gainDb).toBeCloseTo(3.6, 5);
  expect(s.bands[0]!.freq).toBe(Math.round(1000 * 2 ** (1 / 12)));
  expect(s.undo).toBe("Master EQ · frequency");
  // The wheel over a band changes its width only, as one step.
  const g = await geo(graph);
  await page.mouse.move(g.x(s.bands[0]!.freq), g.y(s.bands[0]!.gainDb));
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · width");
  const w = await state(page);
  expect(w.bands[0]!.q).toBeGreaterThan(1);
  expect(w.bands[0]!.freq).toBe(s.bands[0]!.freq);
  expect(w.n).toBe(s.n + 1);
  // Delete on the graph removes band 1 only, and the Deck keeps its clip.
  await graph.focus();
  await page.keyboard.press("Delete");
  // The step's name, not the status line: a render that lands at once may say its own words there.
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · remove band");
  const t = await state(page);
  expect(t.bands.map((b) => b.kind)).toEqual(["lowshelf"]);
  expect(t.clips).toBe(s.clips);
  expect(t.n).toBe(w.n + 1);
  // Delete again with nothing selected: nothing happens, nothing reaches the Deck.
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  const u = await state(page);
  expect(u.n).toBe(t.n);
  expect(u.clips).toBe(s.clips);
  await expect(page.getByTestId("status")).not.toContainText("Select a clip");
  await page.screenshot({ path: "test-results/master-eq-keyboard.png" });
  // Esc closes the window.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("meq window: Process, Edit and Acts on; Mid and Side bands idle in Left/Right; the binaural warning", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("meq-add-peaking").click();
  // Left/Right has no Acts on: every band acts on both channels.
  await expect(win.getByTestId("meq-acts")).toHaveCount(0);
  await expect(win.getByTestId("meq-edit-b")).toHaveCount(0);
  await win.getByTestId("meq-proc-ms").click();
  await expect(page.getByTestId("status")).toContainText("Master EQ · process Mid/Side");
  expect((await state(page)).linear!.proc).toBe("ms");
  await expect(win.getByTestId("meq-proc-ms")).toHaveAttribute("aria-pressed", "true");
  // Acts on Mid: the chip and the graph name it.
  await win.getByTestId("meq-acts").selectOption("mid");
  await expect(page.getByTestId("status")).toContainText("Master EQ · acts on Mid");
  expect((await state(page)).bands[0]!.acts).toBe("mid");
  await expect(win.getByTestId("meq-chip-1")).toHaveText(/^M1 Bell/);
  await expect(win.getByTestId("meq-chip-1")).toHaveAccessibleName(/, on Mid/);
  // Mid or Side bands also reach the binaural bounce, where they can shift the image.
  await expect(win.getByTestId("meq-warnms")).toBeVisible();
  // Edit Side: a band added now acts on Side.
  await win.getByTestId("meq-edit-s").click();
  await win.getByTestId("meq-add-highshelf").click();
  await expect(page.getByTestId("status")).toContainText("Master EQ · add High shelf");
  expect((await state(page)).bands.map((b) => b.acts)).toEqual(["mid", "side"]);
  await expect(win.getByTestId("meq-chip-2")).toHaveText(/^S2 High shelf/);
  // Edit is a view: no step.
  const n = (await state(page)).n;
  await win.getByTestId("meq-edit-m").click();
  expect((await state(page)).n).toBe(n);
  // Back to Left/Right: both bands idle, and the window says so.
  await win.getByTestId("meq-proc-lr").click();
  await expect(page.getByTestId("status")).toContainText("Master EQ · process Left/Right");
  await expect(win.getByTestId("meq-idle")).toHaveText("2 bands target Mid or Side and are idle in Left/Right mode.");
  await expect(win.getByTestId("meq-chip-1")).toHaveAccessibleName(/, on Mid: idle in Left\/Right/);
  await page.screenshot({ path: "test-results/master-eq-ms.png" });
});

test("meq window: Static and Dynamic, Louder and Quieter, Threshold and Range, active share after the render, refusals, undo per edit", async ({ page }) => {
  const { win } = await open(page);
  await ready(page);
  await win.getByTestId("meq-add-peaking").click();
  const step = async (act: () => Promise<void>, label: string) => {
    const a = await state(page);
    await act();
    await expect.poll(async () => (await state(page)).undo).toBe(label);
    const b = await state(page);
    expect(b.n, label).toBe(a.n + 1);
    return b;
  };
  let s = await step(() => win.getByTestId("meq-dynamic").click(), "Master EQ · dynamic");
  // Dynamic starts louder, its threshold read from the mix (where the band usually sits), 6 dB down.
  expect(s.bands[0]!.dynamic!.dir).toBe("louder");
  expect(s.bands[0]!.dynamic!.rangeDb).toBe(-6);
  expect(s.bands[0]!.dynamic!.thresholdDb).toBeGreaterThanOrEqual(-100);
  expect(s.bands[0]!.dynamic!.thresholdDb).toBeLessThanOrEqual(0);
  await expect(win.getByTestId("meq-chip-1")).toContainText("⇅");
  s = await step(() => win.getByTestId("meq-quieter").click(), "Master EQ · quieter");
  expect(s.bands[0]!.dynamic!.dir).toBe("quieter");
  s = await step(() => win.getByTestId("meq-louder").click(), "Master EQ · louder");
  // The knobs by keyboard: kept a moment after the last key.
  const thr = win.getByTestId("meq-k-thr");
  s = await step(async () => { await thr.focus(); await page.keyboard.press("End"); }, "Master EQ · threshold");
  expect(s.bands[0]!.dynamic!.thresholdDb).toBe(0);
  const range = win.getByTestId("meq-k-range");
  s = await step(async () => { await range.focus(); await page.keyboard.press("Home"); }, "Master EQ · range");
  expect(s.bands[0]!.dynamic!.rangeDb).toBe(-18);
  // A band at 1 kHz over a 220 Hz tone with its threshold at 0 dB is never louder: active 0%.
  await expect(win.getByTestId("meq-active")).toHaveText("Active 0% of the song in stereo.", { timeout: 30_000 });
  // At 220 Hz (eleven presses of 2% of the dial down from 1 kHz), under a threshold of −100 dB,
  // the band is louder for most of the song.
  const freq = win.getByTestId("meq-k-freq");
  await freq.focus();
  for (let i = 0; i < 11; i++) await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · frequency");
  expect(Math.abs(Math.log2((await state(page)).bands[0]!.freq / 220))).toBeLessThan(0.1);
  s = await step(async () => { await thr.focus(); await page.keyboard.press("Home"); }, "Master EQ · threshold");
  expect(s.bands[0]!.dynamic!.thresholdDb).toBe(-100);
  const active = async () => Number(/(\d+)%/.exec(await win.getByTestId("meq-active").innerText())?.[1] ?? -1);
  await expect.poll(active, { timeout: 30_000 }).toBeGreaterThanOrEqual(50);
  console.log(`active at ${(await state(page)).bands[0]!.freq} Hz under −100 dB: ${await active()}%`);
  // Set threshold from this mix reads where the band usually sits: well above −100 dB here.
  s = await step(() => win.getByTestId("meq-auto-thr").click(), "Master EQ · threshold from the mix");
  expect(s.bands[0]!.dynamic!.thresholdDb).toBeGreaterThan(-60);
  // The strip draws the band's gain over the song and says so.
  await expect(win.getByTestId("meq-strip")).not.toHaveAccessibleName(/none yet/);
  // Static forgets the dynamics.
  s = await step(() => win.getByTestId("meq-static").click(), "Master EQ · static");
  expect(s.bands[0]!.dynamic).toBeNull();
  // The 9th band is refused in words and changes nothing.
  for (let i = 0; i < 7; i++) await win.getByTestId("meq-add-highshelf").click();
  await expect.poll(async () => (await state(page)).bands.length).toBe(8);
  await settled(page);
  const full = await state(page);
  await win.getByTestId("meq-add-peaking").click();
  await expect(page.getByTestId("status")).toHaveText("The Master EQ holds at most 8 bands.");
  await expect(page.getByTestId("toast")).toHaveText("The Master EQ holds at most 8 bands.");
  const ref = await state(page);
  expect(ref.bands).toHaveLength(8);
  expect(ref.n).toBe(full.n);
  await expect(win.locator(".md-mq-chip[aria-pressed='true']")).toHaveCount(1);
  await page.screenshot({ path: "test-results/master-eq-dynamic.png" });
  // ⌘Z (Control+Z) from inside the window takes back exactly one step.
  await win.getByTestId("meq-chip-1").focus();
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid");
  const z = await state(page);
  expect(z.bands).toHaveLength(7);
  expect(z.n).toBe(full.n - 1);
});

test("meq window: Original, EQ and What changed are heard, never kept: X compares, B and D are holds", async ({ page }) => {
  const { win, graph } = await open(page);
  await win.getByTestId("meq-add-peaking").click();
  await ready(page);
  const n = (await state(page)).n;
  const heard = win.getByTestId("meq-heard");
  await expect(heard).toHaveText("Hearing the EQ, loudness matched");
  await expect(win.getByTestId("meq-eq")).toHaveAttribute("aria-pressed", "true");
  expect((await state(page)).hear).toBeNull();
  // X: the original.
  await graph.focus();
  await page.keyboard.press("x");
  await expect(win.getByTestId("meq-original")).toHaveAttribute("aria-pressed", "true");
  await expect(heard).toHaveText("Hearing the original, no EQ");
  expect((await state(page)).hear).toBe("original");
  // X again: the EQ.
  await page.keyboard.press("x");
  await expect(win.getByTestId("meq-eq")).toHaveAttribute("aria-pressed", "true");
  expect((await state(page)).hear).toBeNull();
  // Hold B: the original while held.
  await page.keyboard.down("b");
  await expect(heard).toHaveText("Hearing the original, no EQ");
  expect((await state(page)).hear).toBe("original");
  await page.keyboard.up("b");
  await expect(heard).toHaveText("Hearing the EQ, loudness matched");
  // Hold D: only what the EQ changes.
  await page.keyboard.down("d");
  await expect(heard).toHaveText("Hearing only what the EQ changes");
  expect((await state(page)).hear).toBe("changed");
  await page.keyboard.up("d");
  await expect.poll(async () => (await state(page)).hear).toBeNull();
  // What changed latches by click; Original undoes it.
  await win.getByTestId("meq-delta").click();
  await expect(win.getByTestId("meq-delta")).toHaveAttribute("aria-pressed", "true");
  expect((await state(page)).hear).toBe("changed");
  await win.getByTestId("meq-original").click();
  await expect(win.getByTestId("meq-delta")).toHaveAttribute("aria-pressed", "false");
  expect((await state(page)).hear).toBe("original");
  // None of it is a project step.
  expect((await state(page)).n).toBe(n);
  // Closing the window ends the audition.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  expect((await state(page)).hear).toBeNull();
});

test("meq window: reference spectra from the Library's References folder, at most three; the genre average", async ({ page }) => {
  const { win } = await open(page);
  // An empty folder says where tracks go.
  await win.getByTestId("meq-add-ref").click();
  await expect(win.getByRole("menu", { name: "Reference tracks" })).toContainText("The References folder is empty.");
  // Version 8: a track can be added from here; it is copied into the References folder and shown.
  await win.getByTestId("meq-ref-file").setInputFiles([{ name: "Picked.wav", mimeType: "audio/wav", buffer: sineWav(2, 2000, 48_000, 0.4, 2) }]);
  await expect(page.getByTestId("status")).toContainText("Copied Picked.wav into the Library's References folder");
  await expect(win.getByRole("button", { name: "Picked", exact: true })).toBeVisible({ timeout: 20_000 });
  await win.getByTestId("meq-ref-Picked").getByRole("button", { name: "Remove Picked" }).click();
  await win.getByTestId("meq-add-ref").click();
  await expect(win.getByRole("menuitem", { name: "Picked.wav", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(win.getByRole("menu", { name: "Reference tracks" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await putReferences(page, [
    { name: "Bright.wav", bytes: sineWav(2, 3000, 48_000, 0.4, 2) },
    { name: "Warm.wav", bytes: sineWav(2, 150, 48_000, 0.4, 1) },
    { name: "Mid.wav", bytes: sineWav(2, 900, 48_000, 0.4, 2) },
    { name: "Fourth.wav", bytes: sineWav(2, 500, 48_000, 0.4, 1) },
  ]);
  await page.getByRole("listitem", { name: "Master" }).getByRole("button", { name: /^Master EQ/ }).click();
  await expect(win).toBeVisible();
  const n = (await state(page)).n;
  const add = async (name: string) => {
    await win.getByTestId("meq-add-ref").click();
    await win.getByRole("menuitem", { name, exact: true }).click();
  };
  await add("Bright.wav");
  const bright = win.getByTestId("meq-ref-Bright");
  await expect(bright).toBeVisible();
  await expect(bright.getByRole("button", { name: /^Bright/ })).toHaveAttribute("aria-pressed", "true");
  // Read for all three bounces in the mix worker, then shown.
  await expect(bright.getByRole("button", { name: "Bright", exact: true })).toBeVisible({ timeout: 20_000 });
  await add("Warm.wav");
  await add("Mid.wav");
  await expect(win.getByRole("button", { name: "Warm", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(win.getByRole("button", { name: "Mid", exact: true })).toBeVisible({ timeout: 20_000 });
  // A track already shown is not offered again.
  await win.getByTestId("meq-add-ref").click();
  await expect(win.getByRole("menuitem", { name: "Bright.wav (shown)", exact: true })).toBeDisabled();
  // A fourth is refused in words.
  await settled(page);
  await win.getByRole("menuitem", { name: "Fourth.wav", exact: true }).click();
  await expect(page.getByTestId("status")).toHaveText("The Master EQ shows three reference tracks at most. Remove one first.");
  await expect(win.getByTestId("meq-status")).toHaveText("Three tracks at most. Remove one first.");
  await expect(win.getByTestId("meq-ref-Fourth")).toHaveCount(0);
  // Hiding one and removing one.
  await bright.getByRole("button", { name: "Bright", exact: true }).click();
  await expect(bright.getByRole("button", { name: "Bright", exact: true })).toHaveAttribute("aria-pressed", "false");
  await win.getByRole("button", { name: "Remove Mid", exact: true }).click();
  await expect(win.getByTestId("meq-ref-Mid")).toHaveCount(0);
  // The genre average: its genre, shown or hidden.
  await win.getByTestId("meq-genre").selectOption("rock");
  await expect(win.getByTestId("meq-ref-genre").getByRole("button")).toHaveAccessibleName(/^Genre average, Rock/);
  await win.getByTestId("meq-ref-genre").getByRole("button").click();
  await expect(win.getByTestId("meq-ref-genre").getByRole("button")).toHaveAttribute("aria-pressed", "false");
  // References are a view: none of this is a project step.
  expect((await state(page)).n).toBe(n);
  await page.screenshot({ path: "test-results/master-eq-references.png" });
});

test("meq window: presets, Amount, Link, Output and Match loudness, each one named step", async ({ page }) => {
  const { win } = await open(page);
  await ready(page);
  const n0 = (await state(page)).n;
  await win.getByTestId("meq-preset").selectOption("fix");
  await expect(page.getByTestId("status")).toContainText("Master EQ · preset Fix the mix");
  let s = await state(page);
  expect(s.bands.map((b) => b.kind)).toEqual(["highpass", "peaking", "peaking", "highshelf"]);
  expect(s.bands[2]!.dynamic!.dir).toBe("louder");
  expect(s.n).toBe(n0 + 1);
  await win.getByTestId("meq-preset").selectOption("wide");
  await expect(page.getByTestId("status")).toContainText("Master EQ · preset Wider and airier (Mid/Side)");
  s = await state(page);
  expect(s.linear!.proc).toBe("ms");
  expect(s.bands.map((b) => b.acts)).toEqual(["side", "side", "side", "mid"]);
  // After the wide preset the window edits Side.
  await expect(win.getByTestId("meq-edit-s")).toHaveAttribute("aria-pressed", "true");
  // Amount: heard while it moves, one step a moment after.
  const amount = win.getByTestId("meq-amount");
  await amount.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · amount");
  s = await state(page);
  expect(s.linear!.amount).toBeCloseTo(0.9, 5);
  // Output by keyboard, Match loudness by click.
  const out = win.getByTestId("meq-k-out");
  await out.focus();
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · output");
  expect((await state(page)).linear!.outDb).toBeGreaterThan(0);
  await win.getByTestId("meq-match").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Master EQ · match loudness off");
  expect((await state(page)).linear!.match).toBe(false);
  await expect(win.getByTestId("meq-heard")).toHaveText("Hearing the EQ");
  // L turns Link off: each bounce keeps its own bands.
  await win.getByTestId("meq-graph").focus();
  await page.keyboard.press("l");
  await expect(page.getByTestId("status")).toContainText("Master EQ · Link off");
  await expect(win.getByTestId("meq-link")).toHaveText("Unlinked · Stereo");
  await expect(win.getByTestId("meq-link")).toHaveAccessibleName("Link off: stereo has its own settings. Turn Link on for Master EQ");
  await expect(win.getByTestId("meq-lkdesc")).toHaveText("Each bounce has its own bands. Turn Link on to share them again.");
  await win.getByTestId("meq-link").click();
  await expect(page.getByTestId("status")).toContainText("Master EQ · Link on");
  await expect(win.getByTestId("meq-link")).toHaveText("Link");
  // The readouts: loudness before and after, Side against Mid, the peak.
  await ready(page);
  await expect(win.getByTestId("meq-tiles")).toContainText("LUFS");
  await expect(win.getByTestId("meq-tiles")).toContainText("Side relative to Mid");
  await expect(win.getByTestId("meq-tiles")).toContainText("dBFS");
});

test("meq window: ⌥-click on the tile bypasses without opening; every control is named; number keys pick bands", async ({ page }) => {
  const { win, master } = await open(page);
  await win.getByTestId("meq-add-peaking").click();
  await win.getByTestId("meq-add-lowshelf").click();
  await win.getByTestId("meq-add-highshelf").click();
  // 2 picks the second band, 1 the first, wherever the focus is in the window.
  await win.getByTestId("meq-play").focus();
  await page.keyboard.press("2");
  await expect(win.getByTestId("meq-chip-2")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("1");
  await expect(win.getByTestId("meq-chip-1")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("meq-chip-2")).toHaveAttribute("aria-pressed", "false");
  // A band that is not there is refused in words, and nothing changes.
  await settled(page);
  const n = (await state(page)).n;
  await page.keyboard.press("5");
  await expect(page.getByTestId("status")).toContainText("The Master EQ has 3 bands: there is no band 5.");
  expect((await state(page)).n).toBe(n);
  // Every control has a name.
  const unnamed = await win.evaluate((el) => {
    const out: string[] = [];
    for (const e of el.querySelectorAll("button, input, select, canvas[tabindex], [role=slider], [role=group]")) {
      const lab = e.getAttribute("aria-label") ?? (e.closest("label")?.textContent ?? "") + (e.textContent ?? "");
      if (!lab.trim()) out.push(e.outerHTML.slice(0, 100));
    }
    return out;
  });
  expect(unnamed).toEqual([]);
  // The window's bypass says so in text, and its name starts with what it shows (WCAG 2.5.3).
  await win.getByRole("button", { name: "On: bypass Master EQ", exact: true }).click();
  await expect(win.getByRole("button", { name: "Bypassed: switch Master EQ back on", exact: true })).toHaveText("Bypassed");
  await expect(win.getByTestId("meq-heard")).toHaveText("The EQ is bypassed");
  await win.getByRole("button", { name: "Bypassed: switch Master EQ back on", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  // ⌥-click on the tile bypasses without opening the window.
  const tile = master.getByRole("button", { name: /^Master EQ/ });
  const m = (await state(page)).n;
  await page.keyboard.down("Alt");
  await tile.click();
  await page.keyboard.up("Alt");
  await expect(page.getByTestId("status")).toContainText("Bypass · Master EQ · Master");
  const s = await state(page);
  expect(s.bypass).toBe(true);
  expect(s.n).toBe(m + 1);
  await expect(win).toHaveCount(0);
});

test("meq window: by keyboard alone: the References menu, Tab stays in the window, the playhead bar; a smaller browser; the Peak tile says when the master can clip", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await putReferences(page, [
    { name: "Ref One.wav", bytes: sineWav(2, 330, 48_000, 0.3, 2) },
    { name: "Ref Two.wav", bytes: sineWav(2, 660, 48_000, 0.3, 2) },
  ]);
  const { win } = await open(page);
  await ready(page);
  // The menu: focus on its first track, the arrows, Home and End move, Esc goes back to the button.
  const add = win.getByTestId("meq-add-ref");
  await add.focus();
  await page.keyboard.press("Enter");
  const menu = win.getByRole("menu", { name: "Reference tracks" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Ref One.wav", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Ref Two.wav", exact: true })).toBeFocused();
  // Version 8: the last item chooses a file from the computer.
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Choose a file…", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Ref One.wav", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Choose a file…", exact: true })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(menu.getByRole("menuitem", { name: "Ref One.wav", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(win).toBeVisible();
  // A choice adds the track and gives the focus back to the button.
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(win.getByTestId("meq-ref-Ref Two")).toBeVisible();
  // The menu stays inside a narrow window.
  await page.setViewportSize({ width: 560, height: 800 });
  await add.click();
  await expect(menu).toBeVisible();
  const mb = (await menu.boundingBox())!;
  const wb = (await win.boundingBox())!;
  expect(mb.x).toBeGreaterThanOrEqual(wb.x);
  expect(mb.x + mb.width).toBeLessThanOrEqual(wb.x + wb.width);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The window follows the smaller browser: it is inside the page.
  expect(wb.x).toBeGreaterThanOrEqual(0);
  expect(wb.x + wb.width).toBeLessThanOrEqual(560);
  expect(wb.y + wb.height).toBeLessThanOrEqual(800);
  await page.setViewportSize({ width: 1280, height: 720 });
  // Tab goes round inside the window: from its last control to its first, and back with ⇧Tab.
  const lastName = await win.evaluate((el) => {
    const list = [...el.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])")].filter((x) => x.getClientRects().length > 0);
    list[list.length - 1]!.focus();
    return list[list.length - 1]!.outerHTML.slice(0, 60);
  });
  expect(lastName).toContain("meq-match");
  await page.keyboard.press("Tab");
  expect(await win.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el)).toBe(true);
  await expect(win.getByRole("button", { name: "On: bypass Master EQ", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(win.getByTestId("meq-match")).toBeFocused();
  // The playhead bar is a slider: the arrows move 5 s, ⌥ 1 s, Home and End the ends; never a step.
  const bar = win.getByTestId("meq-prog");
  await expect(bar).toHaveAttribute("role", "slider");
  const n = (await state(page)).n;
  const head = () => page.evaluate(() => (window as unknown as { mdSession: { view: { playhead: number } } }).mdSession.view.playhead);
  await bar.focus();
  const start = await head();
  const max = (await bar.getAttribute("aria-valuemax"))!;
  expect(Number(max)).toBeGreaterThan(1);
  expect(Number(max)).toBeLessThan(5);
  await page.keyboard.press("End");
  await expect(bar).toHaveAttribute("aria-valuenow", max);
  expect(await head()).not.toBe(start);
  await page.keyboard.press("Home");
  await expect(bar).toHaveAttribute("aria-valuenow", "0");
  // The song is shorter than 5 s, so → reaches its end; ⌥← goes back 1 s.
  await page.keyboard.press("ArrowRight");
  await expect(bar).toHaveAttribute("aria-valuenow", max);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(bar).toHaveAttribute("aria-valuenow", String(Number(max) - 1));
  await expect(bar).toHaveAttribute("aria-valuetext", /^0:0\d\.\d of 0:0\d\.\d$/);
  expect((await state(page)).n).toBe(n);
  // The Peak tile: Output +12 dB takes a −6 dBFS mix past −0.3 dBFS, so the master can clip.
  const tiles = win.getByTestId("meq-tiles");
  await expect(tiles).toContainText("Peak of the rendered EQ, before output gain.");
  await win.getByTestId("meq-k-out").focus();
  await page.keyboard.press("End");
  await expect(tiles).toContainText("After Match and Output it peaks above −0.3 dBFS, so the master can clip.");
  await page.screenshot({ path: "test-results/master-eq-reach.png" });
});

test("meq window: a Master EQ from before the artifact keeps version one's window until Use the linear-phase EQ", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("meq-add-peaking").click();
  await page.keyboard.press("Escape");
  // Save, then make the same project as one from before the artifact (format 34): its Master EQ
  // without the artifact's settings.
  await page.keyboard.press("ControlOrMeta+s");
  const dialog = page.getByRole("dialog", { name: "Save project" });
  await dialog.getByLabel("Project name").fill("Song");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("save-state")).toHaveText("Saved");
  await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
    const projects = await root.getDirectoryHandle("Projects");
    const text = await (await (await (await projects.getDirectoryHandle("Song")).getFileHandle("Song — v1.json")).getFile()).text();
    const o = JSON.parse(text) as { name: string; project: { format: number; master: { modules: { kind: string; linear?: unknown }[] } } };
    o.name = "Old";
    o.project.format = 34;
    for (const m of o.project.master.modules) if (m.kind === "meq") delete m.linear;
    const w = await (await (await projects.getDirectoryHandle("Old", { create: true })).getFileHandle("Old — v1.json", { create: true })).createWritable();
    await w.write(JSON.stringify(o));
    await w.close();
  });
  await page.getByTestId("project").click();
  await page.getByRole("dialog", { name: "Projects" }).getByRole("button", { name: "Old — v1", exact: true }).click();
  await expect(page.getByTestId("status")).toContainText("Opened Old — v1.json. Brought forward from format 34");
  expect((await state(page)).linear).toBeNull();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("listitem", { name: "Master" }).getByRole("button", { name: /^Master EQ/ }).click();
  await expect(win).toBeVisible();
  await expect(win.getByTestId("meq-use-linear")).toBeVisible();
  await expect(win.getByTestId("meq-play")).toHaveCount(0);
  await win.getByTestId("meq-use-linear").click();
  await expect(page.getByTestId("status")).toContainText("Master EQ · use the linear-phase EQ");
  const s = await state(page);
  expect(s.linear).toEqual({ proc: "lr", amount: 1, match: true, outDb: 0 });
  expect(s.bands).toHaveLength(1);
  await expect(win.getByTestId("meq-play")).toBeVisible();
  await expect(win.getByTestId("meq-chip-1")).toBeVisible();
});
