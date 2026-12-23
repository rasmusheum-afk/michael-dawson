import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, the Deck core (docs/spec/rooms/deck.md): import, waveforms, the smart tool's drags
// through real pointer events, one named undo step per drag, and refusals that change nothing.

/** New projects start with two bars of pre-roll; imports land on bar 1: 4.8 s at 100 bpm. */
const BAR1 = 230_400;

type Clip = { id: string; name: string; start: number; length: number; sourceStart: number; gain: number; fadeIn: number | null; fadeOut: number | null; fadeInOffset: number; fadeOutOffset: number };

async function clips(page: Page): Promise<Clip[][]> {
  return page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: Clip[] }[] } } }).mdSession.project.tracks.map((t) => t.clips));
}

async function geometry(page: Page, clipId: string) {
  return page.evaluate((id) => {
    const s = (window as unknown as { mdSession: { project: { rate: number; tracks: { clips: Clip[] }[] }; view: { t0: number; pps: number } } }).mdSession;
    const ti = s.project.tracks.findIndex((t) => t.clips.some((c) => c.id === id));
    const c = s.project.tracks[ti]!.clips.find((x) => x.id === id)!;
    const x = (t: number) => ((t - s.view.t0) / s.project.rate) * s.view.pps;
    const top = 108 + ti * 66;
    return { x0: x(c.start), x1: x(c.start + c.length), top, bottom: top + 66, pps: s.view.pps, rate: s.project.rate };
  }, clipId);
}

async function importTwo(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([
    { name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(4, 110) },
    { name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(3, 440) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Keys");
  // Two files are one step, named once (Nielsen review of revision 4, H1).
  await expect(page.getByTestId("status")).toHaveText(/^Imported 2 files onto 2 new channels/);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel)).toBe("Import · 2 files");
}

test.beforeEach(async ({ page }) => {
  // A fresh private workspace for every test.
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("imports audio into the Library once and draws each file on its own channel", async ({ page }) => {
  await importTwo(page);
  const c = await clips(page);
  expect(c.map((t) => t.map((x) => [x.name, x.start, x.length]))).toEqual([[["Bass", BAR1, 192_000]], [["Keys", BAR1, 144_000]]]);
  // The same file again is recognised by its fingerprint: one Library file, a second use.
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass copy.wav", mimeType: "audio/wav", buffer: sineWav(4, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Already in the Audio Library: Bass.wav/);
  const files = await page.evaluate(async () => {
    const lib = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace")).getDirectoryHandle("AudioLibrary");
    const names: string[] = [];
    for await (const [n, h] of lib as unknown as AsyncIterable<[string, FileSystemHandle]>) if (h.kind === "file") names.push(n);
    return names.sort();
  });
  expect(files).toEqual(["Bass.wav", "Keys.wav"]);
  await page.screenshot({ path: "test-results/deck-import.png" });
});

test("moves a clip with the magnet, as one named step that undo reverses", async ({ page }) => {
  await importTwo(page);
  const [[bass]] = (await clips(page)) as [[Clip]];
  const g = await geometry(page, bass.id);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const y = box.y + g.top + 50; // lower half: grab
  const x = box.x + (g.x0 + g.x1) / 2;
  await page.mouse.move(x, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/Drag to move/);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.move(x + 130, y, { steps: 4 });
  await page.mouse.up();
  const moved = (await clips(page))[0]![0]!;
  // The magnet puts the clip's start on an eighth: 0.3 s at 100 bpm = 14 400 samples.
  expect(moved.start % 14_400).toBe(0);
  expect(moved.start).toBeGreaterThan(BAR1);
  await expect(page.getByTestId("status")).toHaveText("Move · Bass. ⌘Z undoes.");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await clips(page))[0]![0]!.start).toBe(BAR1);
  await expect(page.getByTestId("status")).toHaveText("Undid Move · Bass.");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  expect((await clips(page))[0]![0]!.start).toBe(moved.start);
});

test("trims with the audio in time, sets a fade, changes clip gain, and highlights and cuts an area", async ({ page }) => {
  await importTwo(page);
  const [[bass]] = (await clips(page)) as [[Clip]];
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  let g = await geometry(page, bass.id);

  // Trim the end with ⌘ held: the edge follows the pointer exactly.
  await page.mouse.move(box.x + g.x1 - 3, box.y + g.top + 40);
  await expect(page.getByTestId("deck-hint")).toHaveText(/Drag to trim/);
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.move(box.x + g.x1 - 60, box.y + g.top + 40, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  let c = (await clips(page))[0]![0]!;
  expect(c.length).toBeLessThan(192_000);
  expect([c.start, c.sourceStart]).toEqual([BAR1, 0]);
  await expect(page.getByTestId("status")).toHaveText("Trim · Bass. ⌘Z undoes.");

  // A fade-in from the top corner.
  g = await geometry(page, bass.id);
  await page.mouse.move(box.x + g.x0 + 15, box.y + g.top + 10);
  await expect(page.getByTestId("deck-hint")).toHaveText(/fade/);
  await page.mouse.down();
  await page.mouse.move(box.x + g.x0 + 60, box.y + g.top + 10, { steps: 6 });
  await page.mouse.up();
  c = (await clips(page))[0]![0]!;
  expect(c.fadeIn).toBeGreaterThan(Math.round(0.4 * g.rate * (45 / g.pps)) );
  await expect(page.getByTestId("status")).toHaveText("Fade in · Bass. ⌘Z undoes.");

  // Clip gain from the lower-left pill: dragging up raises it.
  await page.mouse.move(box.x + g.x0 + 20, box.y + g.bottom - 10);
  await expect(page.getByTestId("deck-hint")).toHaveText(/gain/);
  await page.mouse.down();
  await page.mouse.move(box.x + g.x0 + 20, box.y + g.bottom - 60, { steps: 6 });
  await page.mouse.up();
  c = (await clips(page))[0]![0]!;
  expect(20 * Math.log10(c.gain)).toBeCloseTo(6, 0);

  // Highlight an area on the Keys channel (upper half) and cut it with ⌘X.
  const k = await geometry(page, (await clips(page))[1]![0]!.id);
  const ay = box.y + k.top + 12;
  await page.mouse.move(box.x + k.x0 + 120, ay);
  await page.mouse.down();
  await page.mouse.move(box.x + k.x0 + 260, ay, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("ControlOrMeta+x");
  const keys = (await clips(page))[1]!;
  expect(keys).toHaveLength(2);
  expect(keys[0]!.start + keys[0]!.length).toBeLessThan(keys[1]!.start);
  await expect(page.getByTestId("status")).toHaveText("Cut area; copied, ⌘V pastes it. ⌘Z undoes.");
  await page.screenshot({ path: "test-results/deck-edits.png" });
});

test("pulls a fade's ends in either direction and slides its ramp, reading out ms (p. 39)", async ({ page }) => {
  await importTwo(page);
  const [[bass]] = (await clips(page)) as [[Clip]];
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const g = await geometry(page, bass.id);
  const y = box.y + g.top + 10;
  const ms = (px: number) => Math.round((px / g.pps) * g.rate);

  // A 60 px fade-in from its inner end.
  await page.mouse.move(box.x + g.x0 + 15, y);
  await page.mouse.down();
  await page.mouse.move(box.x + g.x0 + 75, y, { steps: 6 });
  await page.mouse.up();
  let c = (await clips(page))[0]![0]!;
  expect(c.fadeIn).toBeGreaterThan(ms(55));

  // The outer end, pulled inwards 30 px: silence and then the ramp, its inner end where it was.
  const innerBefore = c.fadeInOffset + c.fadeIn!;
  await page.mouse.move(box.x + g.x0 + 2, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/outer end/);
  await page.mouse.down();
  await page.mouse.move(box.x + g.x0 + 32, y, { steps: 6 });
  await expect(page.getByTestId("deck-hint")).toHaveText(/^Fade in · from \d+ ms to \d+ ms, \d+ ms long$/);
  await page.mouse.up();
  c = (await clips(page))[0]![0]!;
  expect(c.fadeInOffset).toBeGreaterThan(ms(25));
  expect(c.fadeInOffset + c.fadeIn!).toBe(innerBefore);
  expect([c.start, c.length]).toEqual([bass.start, bass.length]);
  await expect(page.getByTestId("status")).toHaveText("Fade in · Bass. ⌘Z undoes.");

  // The ramp, slid 20 px later as one piece.
  const offBefore = c.fadeInOffset;
  const lenBefore = c.fadeIn!;
  const mid = g.x0 + ((offBefore + lenBefore / 2) / g.rate) * g.pps;
  await page.mouse.move(box.x + mid, y);
  await page.mouse.down();
  await page.mouse.move(box.x + mid + 20, y, { steps: 5 });
  await page.mouse.up();
  c = (await clips(page))[0]![0]!;
  expect(c.fadeIn).toBe(lenBefore);
  expect(c.fadeInOffset).toBeGreaterThan(offBefore + ms(15));

  // Undo takes the slide back as one step.
  await page.keyboard.press("Control+z");
  c = (await clips(page))[0]![0]!;
  expect([c.fadeInOffset, c.fadeIn]).toEqual([offBefore, lenBefore]);

  // Pulled outwards past a clip with no audio before it: refused, nothing changes.
  const outer = g.x0 + (c.fadeInOffset / g.rate) * g.pps;
  await page.mouse.move(box.x + outer + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + outer - 60, y, { steps: 6 });
  await page.mouse.up();
  c = (await clips(page))[0]![0]!;
  expect([c.fadeInOffset, c.fadeIn, c.start]).toEqual([offBefore, lenBefore, bass.start]);
  await expect(page.getByTestId("status")).toHaveText(/no audio before that point|before zero/);
});

test("makes a set across channels, names it, picks it in its tier, and breaks it (pp. 33–34)", async ({ page }) => {
  await importTwo(page);
  const [[bass], [keys]] = (await clips(page)) as [[Clip], [Clip]];
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const gb = await geometry(page, bass.id);
  const gk = await geometry(page, keys.id);
  const sets = () => page.evaluate(() => (window as unknown as { mdSession: { project: { sets: { name: string; tier: number; ids: string[] }[] } } }).mdSession.project.sets);
  const selected = () => page.evaluate(() => (window as unknown as { mdSession: { view: { selectedClips: string[] } } }).mdSession.view.selectedClips);

  // Click Bass, ⇧-click the lower half of Keys: both are selected and the strip offers Make set.
  await page.mouse.click(box.x + gb.x0 + 80, box.y + gb.top + 20);
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + gk.x0 + 80, box.y + gk.top + 45);
  await page.keyboard.up("Shift");
  expect(await selected()).toEqual([bass.id, keys.id]);
  const strip = page.getByTestId("context-strip");
  await expect(strip.getByRole("button", { name: /Make set/ })).toBeVisible();

  // ⌘G: a set in tier 2, and the strip asks for its name with the suggestion selected.
  await page.keyboard.press("ControlOrMeta+g");
  const name = page.getByTestId("set-name");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Set 1");
  await page.keyboard.type("Chorus");
  await page.keyboard.press("Enter");
  expect(await sets()).toEqual([{ id: expect.any(String), name: "Chorus", tier: 2, ids: [bass.id, keys.id], effects: [] }]);
  // Making and naming it is one undo step.
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string } } }).mdSession.history.undoLabel)).toBe("Make set · Chorus");
  await expect(page.getByRole("button", { name: "Tier 2, 1 set" })).toHaveAttribute("aria-pressed", "true");
  await expect(strip.getByRole("button", { name: /Chorus/ })).toBeVisible();

  // In tier 2 a click picks up the whole set; in tier 1 just the clip.
  await page.keyboard.press("Escape");
  await page.mouse.click(box.x + gb.x0 + 80, box.y + gb.top + 20);
  expect(await selected()).toEqual([bass.id, keys.id]);
  await page.keyboard.press("1");
  await expect(page.getByTestId("status")).toHaveText("Tier 1: every clip on its own.");
  // (A first click on a highlighted clip lets the highlight go; the set was still highlighted.)
  await page.keyboard.press("Escape");
  await page.mouse.click(box.x + gb.x0 + 80, box.y + gb.top + 20);
  expect(await selected()).toEqual([bass.id]);

  // Back in tier 2, ⇧⌘G breaks it; ⌘Z brings it back.
  await page.getByRole("button", { name: "Tier 2, 1 set" }).click();
  await expect(page.getByTestId("status")).toHaveText("Tier 2: Chorus (2 clips).");
  await page.mouse.click(box.x + gb.x0 + 80, box.y + gb.top + 20);
  await page.keyboard.press("ControlOrMeta+Shift+g");
  expect(await sets()).toEqual([]);
  await expect(page.getByTestId("status")).toHaveText("Break set · Chorus. ⌘Z undoes.");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await sets()).map((x) => x.name)).toEqual(["Chorus"]);
});

test("⌘G on an area across channels cuts at its edges and sets the pieces inside (p. 34)", async ({ page }) => {
  await importTwo(page);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const [[bass]] = (await clips(page)) as [[Clip]];
  const g = await geometry(page, bass.id);
  // Drag an area in the upper half from Bass down into Keys.
  await page.mouse.move(box.x + g.x0 + 60, box.y + g.top + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + g.x0 + 160, box.y + g.top + 66 + 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("context-strip").getByRole("button", { name: /Make set/ })).toBeVisible();
  await page.getByTestId("context-strip").getByRole("button", { name: /Make set/ }).click();
  await expect(page.getByTestId("set-name")).toBeFocused();
  await page.keyboard.press("Escape"); // keeps the suggestion
  const all = await clips(page);
  expect(all.map((t) => t.length)).toEqual([3, 3]);
  const s = await page.evaluate(() => (window as unknown as { mdSession: { project: { sets: { name: string; ids: string[] }[] } } }).mdSession.project.sets);
  expect(s.map((x) => [x.name, x.ids.length])).toEqual([["Set 1", 2]]);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string } } }).mdSession.history.undoLabel)).toBe("Make set");
});

test("a refusal says why and changes nothing", async ({ page }) => {
  await importTwo(page);
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Select a clip or highlight an area first.");
  await expect(page.getByTestId("toast")).toHaveText("Select a clip or highlight an area first.");
  expect((await clips(page)).flat()).toHaveLength(2);
});

test("plays the mix from the playhead and stops", async ({ page }) => {
  await importTwo(page);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  const t = await page.evaluate(() => (window as unknown as { mdSession: { view: { playhead: number } } }).mdSession.view.playhead);
  expect(t).toBeGreaterThan(10_000);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("History (Y) lists edits, switches one off without undoing later ones, and goes back", async ({ page }) => {
  await importTwo(page);
  const [[bass], [keys]] = (await clips(page)) as [[Clip], [Clip]];
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  for (const [clip, row] of [[bass, 0], [keys, 1]] as const) {
    const g = await geometry(page, clip.id);
    const x = box.x + (g.x0 + g.x1) / 2;
    const y = box.y + 108 + row * 66 + 50;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 130, y, { steps: 6 });
    await page.mouse.up();
  }
  const movedKeys = (await clips(page))[1]![0]!.start;
  await page.keyboard.press("y");
  const rows = page.getByTestId("history-row");
  // One import step brings both files in, then two moves.
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("Move · Keys");
  await page.getByRole("switch", { name: "Switch off: Move · Bass" }).click();
  const now = await clips(page);
  expect(now[0]![0]!.start).toBe(BAR1);
  expect(now[1]![0]!.start).toBe(movedKeys);
  await expect(page.getByTestId("history-note")).toHaveText(/Switched off: Move · Bass/);
  await expect(page.getByRole("switch", { name: "Switch on: Move · Bass" })).not.toBeChecked();
  await page.getByRole("button", { name: "By channel" }).click();
  // Each step is listed under the channel it changed: Bass has its import and its move.
  await expect(rows).toHaveCount(4);
  await page.screenshot({ path: "test-results/deck-history.png" });
  // The switch is itself a step for ⌘Z.
  await page.keyboard.press("ControlOrMeta+z");
  expect((await clips(page))[0]![0]!.start).toBeGreaterThan(BAR1);
  await page.getByRole("button", { name: "In order" }).click();
  await rows.nth(1).hover();
  await page.getByRole("button", { name: "Go back to just before Move · Bass" }).click();
  const back = await clips(page);
  expect([back[0]![0]!.start, back[1]![0]!.start]).toEqual([BAR1, BAR1]);
});
