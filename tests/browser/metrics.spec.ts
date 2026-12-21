import { expect, test, type Locator, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Master Metrics' window after the owner's Master Metrics artifact (owner's notes, 2026-12-10: "All
// FX should closely match their corresponding artifacts both in processing and interface";
// docs/spec/modules/metering.md; reference/demos/master-metrics.html), with real pointer and key
// events: the transport, Profile, Reference, Vocal and Scope, the table and tiles, the stereo
// panel, the frequency stack with its shared cursor, the resonances found and the timeline. The
// store is only read, never driven.

type Met = { kind: string; vocal?: string; bypass: boolean };
type W = { mdSession: { history: { undoLabel: string; entries: unknown[] }; project: { tracks: { id: string; name: string }[]; master?: { modules: Met[] } }; metricsView: { hear: string; refGainDb: number | null; song: unknown } } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const m = s.project.master?.modules.find((x) => x.kind === "metrics");
  return { vocal: m?.vocal ?? null, n: s.history.entries.length, undo: s.history.undoLabel, tracks: s.project.tracks.map((t) => [t.id, t.name] as const), hear: s.metricsView.hear, gain: s.metricsView.refGainDb };
});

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

async function open(page: Page, files: readonly { name: string; buffer: Buffer }[], refs: readonly { name: string; bytes: Buffer }[] = []): Promise<{ win: Locator; master: Locator }> {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles(files.map((f) => ({ name: f.name, mimeType: "audio/wav", buffer: f.buffer })));
  await expect(page.getByTestId(`channel-${files.length - 1}`)).toContainText(files[files.length - 1]!.name.replace(".wav", ""));
  if (refs.length) await putReferences(page, refs);
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master Metrics" }).click();
  await expect(page.getByTestId("status")).toContainText("Add Master Metrics · Master");
  await master.getByRole("button", { name: /^Master Metrics/ }).click();
  const win = page.getByRole("dialog", { name: "Master Metrics, Master" });
  await expect(win).toBeVisible();
  return { win, master };
}

const ready = (win: Locator) => expect(win.getByTestId("met-status")).toHaveText("Ready", { timeout: 40_000 });
const cell = (win: Locator, row: string, col: number) => win.getByTestId("met-table").locator(`tr[data-k="${row}"] td`).nth(col);
const num = async (l: Locator) => Number((await l.innerText()).replace("−", "-"));

test("metrics window: laid out as the artifact, reads the master, and the vocal feed is one named step", async ({ page }) => {
  const { win } = await open(page, [
    { name: "Vox.wav", buffer: sineWav(6, 997, 48_000, 0.5) },
    { name: "Bed.wav", buffer: sineWav(6, 220, 48_000, 0.25) },
  ]);
  // The artifact's parts, in its order: the transport, the toolbar, what is read, the table and
  // tiles beside the stereo panel, the frequency stack, the resonances and the timeline.
  for (const id of ["met-play", "met-heard", "met-time", "met-status", "met-prog", "met-profile", "met-ref", "met-vocal", "met-scope-live", "met-scope-sel", "met-scope-whole", "met-scopelab", "met-look", "met-table", "met-ltnote", "met-tiles", "met-gon", "met-corr", "met-chips", "met-chip-corr", "met-tonal", "met-tilt", "met-dyn", "met-dwin", "met-dmode-pk", "met-res", "met-sens", "met-ro", "met-reslist", "met-timeline", "met-tlro", "met-clear"]) await expect(win.getByTestId(id), id).toBeVisible();
  // No reference yet: no Mix or Reference, and the folder says where tracks go.
  await expect(win.getByTestId("met-hear-ref")).toHaveCount(0);
  await expect(win.getByTestId("met-ref").locator("option[disabled]")).toHaveText("No tracks in the References folder");
  await expect(win.getByTestId("met-ref")).toHaveAttribute("title", "Put reference tracks in the Library's References folder");
  await ready(win);
  await expect(win.getByTestId("met-scopelab")).toHaveText("Whole song");
  // Two tones at 0.5 and 0.25 of full scale: the integrated loudness, the true peak (−6 dBFS and
  // −12 dBFS in phase sum to under 0 dBTP), the six tiles and the bands are read.
  const lufs = await num(cell(win, "lufs", 3));
  expect(lufs).toBeGreaterThan(-12);
  expect(lufs).toBeLessThan(-1);
  const tp = await num(cell(win, "peak", 3));
  expect(tp).toBeLessThan(0);
  expect(tp).toBeGreaterThan(-6);
  await expect(win.getByTestId("met-tiles").locator(".md-mt-tile")).toHaveCount(6);
  await expect(win.getByTestId("met-tiles").locator('[data-k="overs"] .md-mq-tv')).toHaveText("0");
  // The dot sits against the profile's typical range, said in words.
  await expect(cell(win, "lufs", 4).getByRole("img")).toHaveAccessibleName(/^LUFS, integrated, −?\d+\.\d: (inside|outside) the typical range, −15 to −12$/);
  await win.getByTestId("met-profile").selectOption("loud");
  await expect(cell(win, "lufs", 4).getByRole("img")).toHaveAccessibleName(/typical range, −10 to −7$/);
  // Version 8: more profiles, Broadcast and Podcast at their published targets.
  await expect(win.getByTestId("met-profile").locator("option")).toHaveText(["Streaming", "Loud pop", "Dynamic and acoustic", "Hip-hop and R&B", "Electronic and club", "Rock and metal", "Broadcast (EBU R 128)", "Podcast and speech", "Classical and film score"]);
  await win.getByTestId("met-profile").selectOption("broadcast");
  await expect(cell(win, "lufs", 4).getByRole("img")).toHaveAccessibleName(/typical range, −24 to −22$/);
  await win.getByTestId("met-profile").selectOption("loud");
  // Without a feed, Vocal − rest is the estimate and says so.
  await expect(win.getByTestId("met-table").locator('tr[data-k="vr"] th')).toContainText("est.");
  await expect(win.getByTestId("met-look")).toContainText("estimated from the mid channel between 300 Hz and 3.4 kHz");
  const n = (await state(page)).n;
  await win.getByTestId("met-vocal").selectOption({ label: "Vox" });
  await expect(page.getByTestId("status")).toContainText("Master Metrics · Vocal feed · Vox");
  const s = await state(page);
  expect(s.n).toBe(n + 1);
  expect(s.vocal).toBe(s.tracks.find(([, name]) => name === "Vox")![0]);
  await expect(win.getByTestId("met-look")).toContainText("Vocal − rest reads Vox as its solo sounds");
  // Read again with the feed: Vox 6 dB over Bed, and a little more through the K-weighting.
  await expect(win.getByTestId("met-table").locator('tr[data-k="vr"] th')).not.toContainText("est.", { timeout: 40_000 });
  await ready(win);
  const vr = await num(cell(win, "vr", 3));
  expect(vr).toBeGreaterThan(4);
  expect(vr).toBeLessThan(9);
  // The choice is one step: ⌘Z takes it back.
  await win.getByTestId("met-look").click();
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Master Metrics · Vocal feed · Vox");
  expect((await state(page)).vocal).toBeNull();
  await expect(win.getByTestId("met-vocal")).toHaveValue("");
  await expect(win.getByTestId("met-table").locator('tr[data-k="vr"] th')).toContainText("est.");
  await page.screenshot({ path: "test-results/metrics-window.png" });
});

test("metrics window: L S W pick the scope, a drag on the timeline selects, and one frequency cursor reads all three panels", async ({ page }) => {
  const { win } = await open(page, [{ name: "Tone.wav", buffer: sineWav(8, 997, 48_000, 0.5) }]);
  await ready(win);
  const n = (await state(page)).n;
  await win.getByTestId("met-look").click();
  await page.keyboard.press("l");
  await expect(win.getByTestId("met-scope-live")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("met-scopelab")).toHaveText("Live, last 6 s");
  await expect(win.getByTestId("met-ltnote")).toContainText("Each window ends at the playhead.");
  await page.keyboard.press("s");
  await expect(win.getByTestId("met-scope-sel")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("met-scopelab")).toHaveText("Whole song (drag on the timeline to select)");
  await page.keyboard.press("w");
  await expect(win.getByTestId("met-scope-whole")).toHaveAttribute("aria-pressed", "true");
  // A drag across the timeline selects a stretch, and every panel reads it.
  const tl = win.getByTestId("met-timeline");
  await tl.scrollIntoViewIfNeeded();
  const b = (await tl.boundingBox())!;
  const pw = b.width - 92 - 10;
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + 92 + 0.25 * pw, y);
  await expect(win.getByTestId("met-tlro")).toContainText(/^\d+\.\d s, bar -?\d+ · short-term −?\d+\.\d LUFS/);
  await page.mouse.down();
  await page.mouse.move(b.x + 92 + 0.45 * pw, y, { steps: 6 });
  await page.mouse.move(b.x + 92 + 0.6 * pw, y, { steps: 6 });
  await page.mouse.up();
  await expect(win.getByTestId("met-scope-sel")).toHaveAttribute("aria-pressed", "true");
  // With the pointer still over it, the readout reads the selection made, not the hover before it.
  await expect(win.getByTestId("met-tlro")).toContainText("Drag its edges to adjust, double-click to clear.");
  await expect(win.getByTestId("met-scopelab")).toHaveText(/^Selection \d+\.\d to \d+\.\d s$/);
  const [a0, a1] = (await win.getByTestId("met-scopelab").innerText()).match(/\d+\.\d/g)!.map(Number);
  expect(a1! - a0!).toBeGreaterThan(0.25 * (a1! / 0.6));
  await page.mouse.move(b.x + 92 + 0.5 * pw, b.y - 30);
  await expect(win.getByTestId("met-tlro")).toContainText("Drag its edges to adjust, double-click to clear.");
  // Clear goes back to the whole song.
  await win.getByTestId("met-clear").click();
  await expect(win.getByTestId("met-scope-whole")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("met-clear")).toBeDisabled();
  // From the keyboard: ⇧ → selects half a second at a time from the playhead.
  await tl.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(win.getByTestId("met-scope-sel")).toHaveAttribute("aria-pressed", "true");
  const [k0, k1] = (await win.getByTestId("met-scopelab").innerText()).match(/\d+\.\d/g)!.map(Number);
  expect(Math.round((k1! - k0!) * 10)).toBe(10);
  // The frequency cursor: the arrows on a panel move it a sixth of an octave from 1 kHz, and the
  // line under the axis reads all three panels there.
  await win.getByTestId("met-tonal").focus();
  await page.keyboard.press("ArrowRight");
  await expect(win.getByTestId("met-ro")).toContainText("1.12 kHz · third octave at 1.26 kHz");
  await expect(win.getByTestId("met-ro")).toContainText("band");
  await expect(win.getByTestId("met-ro")).toContainText("resonance excess");
  // A pure tone stands out as a steady resonance near 997 Hz; its chip holds the cursor there.
  const chip = win.getByTestId("met-reslist").getByRole("button").first();
  await expect(chip).toHaveAccessibleName(/^Resonance 1: (99\d Hz|1\.0\d kHz) \+\d+\.\d dB B5 · Q \d+ · steady, \d+% of the time$/);
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("met-ro")).toContainText("third octave at 1 kHz:");
  await win.locator('[data-guide="met-reslist"]').screenshot({ path: "test-results/metrics-chip.png" });
  await win.locator('[data-guide="met-timeline"]').screenshot({ path: "test-results/metrics-timeline.png" });
  // Esc on the chip lets the held cursor go; the window stays.
  await page.keyboard.press("Escape");
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(win).toBeVisible();
  // Esc on a panel clears the cursor first; the next Esc closes the window.
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await win.getByTestId("met-dyn").focus();
  await page.keyboard.press("Escape");
  await expect(win.getByTestId("met-ro")).toContainText("Move the pointer over any panel");
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect(win).toBeVisible();
  // None of this is a project step.
  expect((await state(page)).n).toBe(n);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
});

test("metrics window: a reference from the References folder is read, adds its column, and plays level-matched in the mix's place", async ({ page }) => {
  const { win } = await open(page, [{ name: "Mix.wav", buffer: sineWav(5, 997, 48_000, 0.5) }], [{ name: "Ref.wav", bytes: sineWav(4, 440, 48_000, 0.25, 2) }]);
  await ready(win);
  const n = (await state(page)).n;
  await expect(win.getByTestId("met-table").getByRole("columnheader", { name: "Ref" })).toHaveCount(0);
  await win.getByTestId("met-ref").selectOption({ label: "Ref.wav" });
  // Read as the mix is, then its column, its lines and Mix or Reference appear.
  await expect(win.getByTestId("met-table").getByRole("columnheader", { name: "Ref" })).toBeVisible({ timeout: 30_000 });
  await expect(win.getByTestId("met-hear-ref")).toBeVisible();
  const ref = await num(win.getByTestId("met-table").locator('tr[data-k="lufs"] td.md-rf'));
  expect(ref).toBeLessThan(await num(cell(win, "lufs", 3)));
  // X switches to the reference, matched to the mix's loudness (about 6 dB up here).
  await win.getByTestId("met-look").click();
  await expect.poll(async () => (await state(page)).gain, { timeout: 20_000 }).not.toBeNull();
  const g = (await state(page)).gain!;
  expect(g).toBeGreaterThan(3);
  expect(g).toBeLessThan(10);
  await page.keyboard.press("x");
  await expect(win.getByTestId("met-hear-ref")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("met-heard")).toHaveText(/^Hearing the reference, Ref, level-matched \(\+\d+\.\d dB\)\.$/);
  await page.keyboard.press("x");
  await expect(win.getByTestId("met-hear-mix")).toHaveAttribute("aria-pressed", "true");
  // Hold B for the reference.
  await page.keyboard.down("b");
  await expect.poll(async () => (await state(page)).hear).toBe("ref");
  await page.keyboard.up("b");
  await expect.poll(async () => (await state(page)).hear).toBe("mix");
  // A reference is a view: none of this is a project step. None takes it away.
  expect((await state(page)).n).toBe(n);
  await page.screenshot({ path: "test-results/metrics-reference.png" });
  await win.getByTestId("met-ref").selectOption("");
  await expect(win.getByTestId("met-hear-ref")).toHaveCount(0);
  await expect(win.getByTestId("met-table").getByRole("columnheader", { name: "Ref" })).toHaveCount(0);
});

test("metrics window: every control has a Guide entry, reached by keyboard focus too", async ({ page }) => {
  const { win } = await open(page, [{ name: "Tone.wav", buffer: sineWav(4, 440, 48_000, 0.5) }]);
  await ready(win);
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
  // Each part has its own entry.
  for (const [id, entry] of [["met-play", "met-transport"], ["met-status", "met-status"], ["met-profile", "met-profile"], ["met-ref", "met-ref"], ["met-vocal", "met-vocal"], ["met-scope-live", "met-scope"], ["met-table", "met-table"], ["met-tiles", "met-tiles"], ["met-gon", "met-stereo"], ["met-tonal", "met-tonal"], ["met-dyn", "met-dyn"], ["met-res", "met-res"], ["met-ro", "met-cursor"], ["met-timeline", "met-timeline"]] as const) {
    await win.getByTestId(id).evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card, id).toHaveAttribute("data-entry", entry);
  }
});
