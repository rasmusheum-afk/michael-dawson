import { BAR1, setPlayhead, timeX } from "./support/deck.ts";
import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 8, the shared chord lane (build prompt §13, "Chord and MIDI input"; draft p. 55). Real
// pointer and key events: type chords on the lane, retype and remove one, import a MIDI file,
// and Pitch on Chords sends a note to the nearest tone of the chord under it.

type W = { mdSession: { project: { chords?: { start: number; length: number; symbol: string }[]; tracks: { clips: { id: string; effects: { kind: string }[] }[] }[] }; history: { undoLabel: string | null }; view: { playhead: number }; setView(v: unknown): void; pitchView(h: string, m: string): { notes: { target: number; source: string }[] } | null } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { chords: (s.project.chords ?? []).map((c) => c.symbol), starts: (s.project.chords ?? []).map((c) => c.start), undo: s.history.undoLabel };
});

/** A format-1 MIDI file, 120 bpm, one bar each of C, Am7 and G7. */
function midi(): Buffer {
  const vlq = (n: number) => {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
    return out;
  };
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const t0 = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0];
  const t1: number[] = [];
  for (const c of [[48, 64, 67], [57, 60, 64, 67], [43, 59, 62, 65]]) {
    c.forEach((k) => t1.push(0, 0x90, k, 90));
    c.forEach((k, i) => t1.push(...vlq(i === 0 ? 1920 : 0), 0x80, k, 0));
  }
  t1.push(0, 0xff, 0x2f, 0);
  return Buffer.from([...chunk("MThd", [0, 1, 0, 2, 0x01, 0xe0]), ...chunk("MTrk", t0), ...chunk("MTrk", t1)]);
}

test("type chords on the lane, retype and remove one, each one step; a MIDI file fills it", async ({ page }) => {
  await page.goto("/");
  // The chord lane is one of the slim lanes above the channels; a click on its name opens it.
  await expect(page.getByTestId("lane-chords")).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("lane-chords").click();
  await expect(page.getByTestId("chord-lane")).toBeVisible();
  await expect(page.getByTestId("lane-chords")).toHaveAttribute("aria-expanded", "true");
  // Click just after bar 1 on the lane (after the two pre-roll bars) and type four chords.
  const lane = (await page.getByRole("group", { name: /Chord lane/ }).boundingBox())!;
  await page.mouse.click(lane.x + (await timeX(page, BAR1)) + 5, lane.y + lane.height / 2);
  await page.getByTestId("chord-input").fill("C Am | F G7");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am", "F", "G7"]);
  expect((await state(page)).undo).toBe("Type chords · C Am | F G7");
  expect((await state(page)).starts[0]).toBe(BAR1);
  await expect(page.getByTestId("chord-1")).toHaveAccessibleName(/^Chord Am, bar 2.*: A C E$/);
  // A chord that does not read is refused in words and nothing changes.
  await page.getByTestId("chord-type").click();
  await page.getByTestId("chord-input").fill("Hm7");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("“Hm7” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.");
  expect((await state(page)).chords).toEqual(["C", "Am", "F", "G7"]);
  // Pick Am, retype it with Enter, then → and Delete takes F off.
  await page.getByTestId("chord-1").click();
  await page.keyboard.press("Enter");
  await page.getByTestId("chord-input").fill("Am9");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am9", "F", "G7"]);
  expect((await state(page)).undo).toBe("Chord · Am9");
  await page.getByTestId("chord-1").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("chord-2")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am9", "G7"]);
  expect((await state(page)).undo).toBe("Remove chord · F");
  // Esc while typing cancels.
  await page.getByTestId("chord-type").click();
  await page.getByTestId("chord-input").fill("D");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chord-input")).toHaveCount(0);
  expect((await state(page)).chords).toEqual(["C", "Am9", "G7"]);
  // ⌘Z brings F back.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am9", "F", "G7"]);

  // A MIDI file replaces the lane, one step, from bar 1 with its own tempo.
  await page.getByTestId("import-input").setInputFiles([{ name: "Changes.mid", mimeType: "audio/midi", buffer: midi() }]);
  await expect.poll(async () => (await state(page)).chords).toEqual(["C", "Am7", "G7"]);
  expect((await state(page)).undo).toBe("Import chords · Changes.mid");
  await expect(page.getByTestId("status")).toHaveText("3 chords from Changes.mid, in place of the 4 on the lane. ⌘Z undoes.");
  expect((await state(page)).starts).toEqual([BAR1, BAR1 + 96_000, BAR1 + 192_000]);
  // Not a MIDI file: refused in words.
  await page.getByTestId("import-input").setInputFiles([{ name: "Broken.mid", mimeType: "audio/midi", buffer: Buffer.from("not midi at all") }]);
  await expect(page.getByTestId("status")).toHaveText("This is not a MIDI file this app reads: it has no MIDI header.");
});

test("Pitch on Chords follows the chord lane", async ({ page }) => {
  await page.goto("/");
  const RATE = 48_000;
  const x = new Float32Array(3 * RATE);
  const f = 220 * 2 ** (30 / 1200);
  for (let i = RATE / 2; i < 1.3 * RATE; i++) {
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * f * h * i) / RATE) / h;
    x[i] = 0.2 * v;
  }
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: monoWav(x, RATE) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]?.clips[0]?.id ?? "")).not.toBe("");
  await page.getByTestId("lane-chords").click();
  await setPlayhead(page, BAR1); // the clip's bar, after the pre-roll
  await page.getByTestId("chord-type").click();
  await page.getByTestId("chord-input").fill("C");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).chords).toEqual(["C"]);
  const id = await page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.clips[0]!.id);
  await page.evaluate((c) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [c], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-pitch").click();
  const win = page.getByRole("dialog", { name: "Pitch, clip Voice" });
  // Pitch after the pitch graph artifact reads the lane: A3 + 30¢ is off C, so its stretch of the
  // trace turns red (with no chords it is never red).
  const graph = win.getByTestId("pitch-graph");
  await expect.poll(async () => Number(await graph.getAttribute("data-red")), { timeout: 15_000 }).toBeGreaterThan(10);
  // Its Target source Chords is one step.
  await win.getByTestId("pitch-source").selectOption("chords");
  type E = { mdSession: { project: { tracks: { clips: { effects: { kind: string; source?: string }[] }[] }[] } } };
  await expect.poll(() => page.evaluate(() => (window as unknown as E).mdSession.project.tracks[0]!.clips[0]!.effects.find((e) => e.kind === "pitch")?.source)).toBe("chords");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch target source · Voice");
});
