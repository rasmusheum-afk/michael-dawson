import { BAR1, clipX, timeX } from "./support/deck.ts";
import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Edge checks for the shared chord lane (build prompt §13, "Chord and MIDI input"; draft p. 55),
// with real pointer and key events: keyboard reach, keys typed in the chord field, Delete on a
// picked chord, double-click retype, commit on blur, alignment under zoom and scroll, several
// channels, screen-reader names, the picked cue and a drum-only MIDI file.

test.use({ deviceScaleFactor: 1, viewport: { width: 1280, height: 720 } });

type Chord = { start: number; length: number; symbol: string };
type W = {
  mdSession: {
    project: { rate: number; chords?: Chord[]; tracks: { clips: { id: string; start: number; length: number }[] }[] };
    history: { undoLabel: string | null; entries: readonly unknown[] };
    view: { t0: number; pps: number; tier: number; selectedClips: string[]; playhead: number };
    status: { text: string; refusal: boolean };
    playing: boolean;
    guideOn: boolean;
    historyOpen: boolean;
  };
};

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    return {
      chords: (s.project.chords ?? []).map((c) => c.symbol),
      starts: (s.project.chords ?? []).map((c) => c.start),
      undo: s.history.undoLabel,
      steps: s.history.entries.length,
      clips: s.project.tracks.flatMap((t) => t.clips.map((c) => c.id)),
      selected: [...s.view.selectedClips],
      tier: s.view.tier,
      playing: s.playing,
      guide: s.guideOn,
      historyOpen: s.historyOpen,
      status: s.status.text,
      refusal: s.status.refusal,
    };
  });

/** A format-0 MIDI file at 120 bpm with only channel-10 (drum) notes, hit together. */
function drumMidi(): Buffer {
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const t: number[] = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  for (let k = 0; k < 4; k++) {
    for (const n of [36, 42, 38]) t.push(0, 0x99, n, 100);
    t.push(0x83, 0x60, 0x89, 36, 0); // 480 ticks later
    t.push(0, 0x89, 42, 0, 0, 0x89, 38, 0);
  }
  t.push(0, 0xff, 0x2f, 0);
  return Buffer.from([...chunk("MThd", [0, 0, 0, 1, 0x01, 0xe0]), ...chunk("MTrk", t)]);
}

async function importWavs(page: Page, n: number, seconds = 20) {
  const files = Array.from({ length: n }, (_, i) => ({ name: `Ch${i + 1}.wav`, mimeType: "audio/wav", buffer: sineWav(seconds, 220 + 30 * i, 48_000, 0.2) }));
  await page.getByTestId("import-input").setInputFiles(files);
  await expect.poll(async () => (await state(page)).clips.length, { timeout: 30_000 }).toBe(n);
}

async function typeChords(page: Page, text: string) {
  // Just after bar 1, past the two pre-roll bars.
  const lane = (await page.getByRole("group", { name: /Chord lane/ }).boundingBox())!;
  await page.mouse.click(lane.x + (await timeX(page, BAR1)) + 4, lane.y + lane.height / 2);
  await expect(page.getByTestId("chord-input")).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

async function blur(page: Page) {
  await page.locator("body").click({ position: { x: 5, y: 5 } });
}

test("Tab reaches the chord lane's name, the + button and each chord block", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am F G7");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "F", "G7"]);
  // A click elsewhere closes the lane; from the keyboard alone, Tab to its name and Enter opens it.
  await blur(page);
  await expect(page.getByTestId("lane-chords")).toHaveAttribute("aria-expanded", "false");
  const seen = new Set<string>();
  for (let k = 0; k < 250 && !seen.has("lane-chords"); k++) {
    await page.keyboard.press("Tab");
    const id = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
    if (id) seen.add(id);
  }
  expect(seen, "Tab reaches the lane's name").toContain("lane-chords");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-chords")).toHaveAttribute("aria-expanded", "true");
  for (let k = 0; k < 250; k++) {
    await page.keyboard.press("Tab");
    const id = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
    if (id) seen.add(id);
  }
  for (const id of ["chord-type", "chord-0", "chord-1", "chord-2", "chord-3"]) expect(seen, `Tab reaches ${id}`).toContain(id);
  // Enter on the focused name (keyboard only) closes and opens the lane.
  await page.getByTestId("lane-chords").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("lane-chords")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("chord-0")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("chord-0")).toBeVisible();
});

test("keys typed in the chord field never reach the Deck's shortcuts", async ({ page }) => {
  await page.goto("/");
  await importWavs(page, 1);
  // Pick the clip with a real click.
  const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.click(cv.x + (await clipX(page)), cv.y + 108 + 40);
  await expect.poll(async () => (await state(page)).selected.length).toBe(1);
  await page.getByTestId("lane-chords").click();
  const before = await state(page);
  const lane = (await page.getByRole("group", { name: /Chord lane/ }).boundingBox())!;
  await page.mouse.click(lane.x + 4, lane.y + lane.height / 2);
  const field = page.getByTestId("chord-input");
  await expect(field).toBeFocused();
  await page.keyboard.type("hm q y n t l g 3 7 x");
  await page.keyboard.press("Space");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Equal");
  await page.keyboard.press("Minus");
  await page.keyboard.press("Digit0");
  await expect(field).toHaveValue("hm q y n t l g 3 7 x=-0");
  const after = await state(page);
  expect(after.clips, "no clip deleted").toEqual(before.clips);
  expect(after.selected, "selection kept").toEqual(before.selected);
  expect(after.tier, "digits do not switch tier").toBe(before.tier);
  expect(after.playing, "Space does not play").toBe(false);
  expect(after.guide, "h does not open the Guide").toBe(false);
  expect(after.historyOpen, "y does not open History").toBe(false);
  expect(after.steps, "no undo step").toBe(before.steps);
  const view = await page.evaluate(() => ({ ...(window as unknown as W).mdSession.view }));
  expect(view.pps).toBeGreaterThan(0);
  // Esc cancels the field only; the clip stays selected.
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  expect((await state(page)).selected).toEqual(before.selected);
  expect((await state(page)).steps).toBe(before.steps);
});

test("Delete on a picked chord does not delete the selected clip, even pressed twice", async ({ page }) => {
  await page.goto("/");
  await importWavs(page, 1);
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am F G7");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "F", "G7"]);
  // Picking the clip closes the lane (a click elsewhere); its name opens it again. With the chord
  // lane open (34 px, not 14) the first channel starts at 128 px.
  const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.click(cv.x + (await clipX(page)), cv.y + 128 + 20);
  await expect.poll(async () => (await state(page)).selected.length).toBe(1);
  await page.getByTestId("lane-chords").click();
  const clips = (await state(page)).clips;
  await page.getByTestId("chord-1").click();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "F", "G7"]);
  expect((await state(page)).undo).toBe("Remove chord · Am");
  expect((await state(page)).clips, "clip kept after one Delete").toEqual(clips);
  // The next block is picked; a second Delete should take it, not the clip.
  await page.keyboard.press("Delete");
  const s = await state(page);
  expect(s.clips, "clip kept after a second Delete").toEqual(clips);
  expect(s.chords, "second Delete removes the next picked chord").toEqual(["C", "G7"]);
});

test("double-click retypes; clicking away commits exactly once", async ({ page }) => {
  await page.goto("/");
  await importWavs(page, 1);
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am F G7");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "F", "G7"]);
  // Double-click retypes, Enter commits.
  await page.getByTestId("chord-2").dblclick();
  const field = page.getByTestId("chord-input");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("F");
  await expect(field).toHaveAccessibleName("Retype the chord");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Fmaj7");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "Fmaj7", "G7"]);
  expect((await state(page)).undo).toBe("Chord · Fmaj7");
  // Retype, then click on the timeline: one step.
  let steps = (await state(page)).steps;
  await page.getByTestId("chord-3").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("G9");
  const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.click(cv.x + cv.width - 40, cv.y + cv.height - 20);
  await expect(field).toHaveCount(0);
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "Fmaj7", "G9"]);
  expect((await state(page)).steps - steps, "one undo step for a retype committed by clicking away").toBe(1);
  expect((await state(page)).undo).toBe("Chord · G9");
  // New chords typed, then click elsewhere on the page: one step. (The click on the timeline
  // closed the lane; its name opens it again.)
  steps = (await state(page)).steps;
  await page.getByTestId("lane-chords").click();
  await page.getByTestId("chord-type").click();
  await expect(field).toBeFocused();
  await page.keyboard.type("D Em");
  await blur(page);
  await expect(field).toHaveCount(0);
  await expect.poll(async () => (await state(page)).steps).toBe(steps + 1);
  await page.waitForTimeout(300);
  expect((await state(page)).steps - steps, "one undo step for new chords committed by clicking away").toBe(1);
  expect((await state(page)).undo).toBe("Type chords · D Em");
  // Enter then a click away: still one step.
  steps = (await state(page)).steps;
  await page.getByTestId("lane-chords").click();
  await page.getByTestId("chord-0").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Dm7");
  await page.keyboard.press("Enter");
  await blur(page);
  await page.waitForTimeout(300);
  expect((await state(page)).steps - steps, "Enter then click away is one step").toBe(1);
  // ⌘Z takes the whole retype back in one press.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).undo).toBe("Type chords · D Em");
});

async function aligned(page: Page) {
  const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
  const info = await page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    return { t0: s.view.t0, pps: s.view.pps, rate: s.project.rate, chords: s.project.chords ?? [] };
  });
  const out: { i: number; want: number; got: number }[] = [];
  for (let i = 0; i < info.chords.length; i++) {
    const loc = page.getByTestId(`chord-${i}`);
    if ((await loc.count()) === 0) continue;
    const b = (await loc.boundingBox())!;
    const x = ((info.chords[i]!.start - info.t0) / info.rate) * info.pps;
    out.push({ i, want: cv.x + x + 1, got: b.x });
  }
  return out;
}

test("blocks stay on the timeline's bars when zooming and scrolling", async ({ page }) => {
  await page.goto("/");
  await importWavs(page, 1, 30);
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am F G7 C Am F G7 Dm G");
  await expect.poll(async () => (await state(page)).chords.length).toBe(10);
  const check = async (when: string) => {
    // A click on a zoom button closes the lane; its name opens it again (the view stays).
    if ((await page.getByTestId("lane-chords").getAttribute("aria-expanded")) !== "true") await page.getByTestId("lane-chords").click();
    const a = await aligned(page);
    expect(a.length, `${when}: some block visible`).toBeGreaterThan(0);
    for (const r of a) expect(Math.abs(r.got - r.want), `${when}: block ${r.i} at ${r.got}, bar at ${r.want - 1}`).toBeLessThanOrEqual(1.5);
  };
  await check("fit");
  await page.keyboard.press("Equal");
  await page.keyboard.press("Equal");
  await check("after + +");
  // Scroll with ⇧ + wheel over the timeline.
  const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.move(cv.x + cv.width / 2, cv.y + 100);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 400);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as W).mdSession.view.t0))).toBeGreaterThan(0);
  await check("after ⇧-wheel scroll");
  await page.screenshot({ path: "test-results/chords-edges-zoomed-scrolled.png" });
  await page.getByRole("button", { name: "Zoom out" }).click();
  await check("after the − button");
  await page.keyboard.press("Minus");
  await check("after −");
  // The scroll slider, by keyboard.
  await page.getByTestId("deck-scroll").focus();
  // End goes to the tail after the song (owner's list, 2026-12-19); Home comes back to the blocks.
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await check("after scroll slider End and Home");
});

test("the open lane pushes the channels down and covers none of them, with several channels", async ({ page }) => {
  await page.goto("/");
  await importWavs(page, 6, 4);
  const last = page.getByTestId("channel-5");
  const visible = async () => {
    const cv = (await page.getByTestId("deck-canvas").boundingBox())!;
    const b = (await last.boundingBox())!;
    return { bottom: b.y + b.height, canvasBottom: cv.y + cv.height };
  };
  const off = await visible();
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am F G7");
  await expect.poll(async () => (await state(page)).chords.length).toBe(4);
  const on = await visible();
  const lane = (await page.getByTestId("chord-lane").boundingBox())!;
  const first = (await page.getByTestId("channel-0").boundingBox())!;
  await page.screenshot({ path: "test-results/chords-edges-deck.png" });
  expect(off.bottom, "last channel fits with the lanes slim").toBeLessThanOrEqual(off.canvasBottom + 1);
  expect(on.bottom, "last channel fits with the chord lane open").toBeLessThanOrEqual(on.canvasBottom + 1);
  expect(lane.y + lane.height, "the lane does not cover the first channel").toBeLessThanOrEqual(first.y + 1);
});

test("screen-reader names and the picked cue", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Chords lane/ })).toHaveAttribute("aria-expanded", "false");
  const clipped = await page.getByTestId("lane-chords").evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth }));
  expect.soft(clipped.scroll, `the lane's name shows its whole word (${clipped.scroll} px of text in ${clipped.client} px)`).toBeLessThanOrEqual(clipped.client);
  await page.getByRole("button", { name: /^Chords lane/ }).click();
  await expect(page.getByRole("button", { name: "Type chords at the playhead" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Chord lane: 0 chords" })).toBeVisible();
  await typeChords(page, "C Am");
  await expect(page.getByRole("group", { name: "Chord lane: 2 chords" })).toBeVisible();
  await expect(page.getByTestId("chord-0")).toHaveAccessibleName(/^Chord C, bar 1.*: C E G$/);
  // The picked block: its state must be announced and shown by more than colour.
  const role = await page.getByTestId("chord-0").evaluate((e) => e.getAttribute("role"));
  const picked = async (i: number) =>
    page.getByTestId(`chord-${i}`).evaluate((e) => {
      const c = getComputedStyle(e);
      return { borderWidth: c.borderTopWidth, borderStyle: c.borderTopStyle, borderColor: c.borderTopColor, outline: `${c.outlineStyle} ${c.outlineWidth}`, shadow: c.boxShadow, weight: c.fontWeight, deco: c.textDecorationLine, bg: c.backgroundColor, text: e.textContent };
    });
  await page.getByTestId("chord-0").click();
  // Drop focus so the focus ring does not count as the cue (a click elsewhere would close the lane).
  await page.getByTestId("chord-0").evaluate((e) => (e as HTMLElement).blur());
  const a = await picked(0);
  const b = await picked(1);
  expect(role, "a chord block is a plain button").toBeNull();
  await expect(page.getByTestId("chord-0")).toHaveAttribute("aria-pressed", "true");
  const diffs = (Object.keys(a) as (keyof typeof a)[]).filter((k) => a[k] !== b[k] && k !== "text");
  expect.soft(diffs.filter((k) => k !== "borderColor" && k !== "bg"), `picked differs only in ${diffs.join(", ")}`).not.toEqual([]);
});

test("a MIDI file with only a drum channel is refused in words and changes nothing", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("lane-chords").click();
  await typeChords(page, "C Am");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am"]);
  const before = await state(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.mid", mimeType: "audio/midi", buffer: drumMidi() }]);
  await expect.poll(async () => (await state(page)).status).not.toBe(before.status);
  const s = await state(page);
  expect(s.refusal).toBe(true);
  expect(s.status).toBe("Drums.mid holds only drums (MIDI channel 10), which give no chords. Nothing changed.");
  expect(s.chords).toEqual(["C", "Am"]);
  expect(s.steps).toBe(before.steps);
  await expect(page.getByTestId("status")).toHaveText(s.status);
});
