import { expect, test, type Page } from "@playwright/test";
import { BAR1, timeX } from "./support/deck.ts";
import { hitsWav } from "./support/wav.ts";

// The lanes above the channels (owner's notes, 2026-12-10): tempo, time signature, swing, key,
// chords and melody, slim until a click opens one; K and ⌘K pin a beat or a subdivision of the
// grid to a highlighted hit. Real pointer and key events, the engine running in the page.

type Grid = { nodes?: { pos: number; at: number }[]; meters?: { bar: number; beats: number; unit: number }[]; key?: string | null; keys?: { at: number; key: string | null }[]; swingNodes?: { at: number; swing: number }[] };
type W = { mdSession: { project: { rate: number; grid: Grid; melodies?: { id: string; name: string; notes: { key: number; start: number; length: number }[] }[] }; view: { lane?: string | null }; history: { undoLabel: string | null } } };

const clips = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { clips: unknown[] }[] } } }).mdSession.project.tracks.reduce((n, t) => n + t.clips.length, 0));

/** Whether two boxes overlap. */
const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { lane: s.view.lane ?? null, grid: s.project.grid, undo: s.history.undoLabel, rate: s.project.rate, melodies: s.project.melodies ?? [] };
});

async function load(page: Page, seconds: number, hits: readonly number[]) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(seconds, hits) }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Import · Hits.wav");
  // The opening mark has faded, so the screenshots show the Deck.
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 8000 });
}

/** Highlight [from, to] seconds after bar 1 in the first channel's upper half, magnet free. */
async function highlight(page: Page, from: number, to: number) {
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const top = (await page.getByTestId("channel-0").boundingBox())!.y;
  const y = top + 20;
  await page.keyboard.down("Control");
  await page.mouse.move(box.x + (await timeX(page, BAR1 + Math.round(from * 48_000))), y);
  await page.mouse.down();
  await page.mouse.move(box.x + (await timeX(page, BAR1 + Math.round(to * 48_000))), y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Control");
}

/** A format-0 MIDI file at 120 bpm: a melody of single quarter notes, C4 D4 E4 G4. */
function melodyMidi(): Buffer {
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const t: number[] = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  for (const k of [60, 62, 64, 67]) t.push(0, 0x90, k, 90, 0x83, 0x60, 0x80, k, 0); // 480 ticks each
  t.push(0, 0xff, 0x2f, 0);
  return Buffer.from([...chunk("MThd", [0, 0, 0, 1, 0x01, 0xe0]), ...chunk("MTrk", t)]);
}

test("the lanes stack slim above the channels in order; a click opens one, a click elsewhere or Esc closes it", async ({ page }) => {
  await load(page, 8, [0.1, 0.7, 1.3]);
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  const names: [string, string][] = [["tempo", "Tempo"], ["meter", "Time signature"], ["swing", "Swing"], ["key", "Key"], ["chords", "Chords"], ["melody:", "Melody"]];
  for (const [i, [id, name]] of names.entries()) {
    const row = (await page.getByTestId(`lane-head-${id}`).boundingBox())!;
    expect(row.height, `${name} is slim`).toBeCloseTo(14, 0);
    expect(row.y - canvas.y, `${name} is lane ${i + 1} under the ruler`).toBeCloseTo(24 + 14 * i, 0);
    await expect(page.getByTestId(`lane-${id}`)).toContainText(name);
    await expect(page.getByTestId(`lane-${id}`)).toHaveAttribute("aria-expanded", "false");
  }
  expect((await page.getByTestId("channel-0").boundingBox())!.y - canvas.y).toBeCloseTo(108, 0);
  // The slim tempo lane names the tempo at the playhead.
  await expect(page.getByTestId("lane-tempo")).toHaveAccessibleName("Tempo lane: 100.0 bpm. Open it.");
  await expect(page.getByTestId("lane-tempo")).toHaveAccessibleDescription("Tempo, at the playhead: 100.0 bpm. Click to open the lane.");

  // A click on the slim tempo lane opens it: 112 px, the channels move down.
  await page.getByTestId("lane-body-tempo").click({ position: { x: 300, y: 7 } });
  await expect(page.getByTestId("lane-tempo")).toHaveAttribute("aria-expanded", "true");
  expect((await page.getByTestId("lane-head-tempo").boundingBox())!.height).toBeCloseTo(112, 0);
  expect((await page.getByTestId("channel-0").boundingBox())!.y - canvas.y).toBeCloseTo(24 + 112 + 5 * 14, 0);
  // Pointing at the curve reads the tempo there.
  const lane = (await page.getByTestId("lane-body-tempo").boundingBox())!;
  await page.mouse.move(lane.x + (await timeX(page, BAR1 + Math.round(1.5 * 48_000))), lane.y + 40);
  await expect(page.getByTestId("tempo-reading")).toHaveText("100.0 bpm · 1.3+");
  await expect(page.getByTestId("deck-hint")).toContainText("Tempo 100.0 bpm at 1.3+");
  await page.screenshot({ path: "test-results/lanes-tempo-open.png" });

  // A click elsewhere closes it.
  await page.mouse.click(canvas.x + 60, canvas.y + canvas.height - 12);
  await expect(page.getByTestId("lane-tempo")).toHaveAttribute("aria-expanded", "false");
  expect((await page.getByTestId("channel-0").boundingBox())!.y - canvas.y).toBeCloseTo(108, 0);
  // Its name opens the swing lane too; Esc closes it.
  await page.getByTestId("lane-swing").click();
  await expect(page.getByTestId("lane-swing")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("swing-lane-body")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("lane-swing")).toHaveAttribute("aria-expanded", "false");
  // Only one lane is open at a time, and opening one is never an undo step.
  await page.getByTestId("lane-meter").click();
  await page.getByTestId("lane-key").click();
  expect((await state(page)).lane).toBe("key");
  await expect(page.getByTestId("lane-meter")).toHaveAttribute("aria-expanded", "false");
  expect((await state(page)).undo).toBe("Import · Hits.wav");
});

test("K pins the nearest beat to a highlighted hit: the ruler names it, ← → pick another, Enter sets the node, one step", async ({ page }) => {
  // Hits every 0.62 s from 0.1 s after bar 1: a little slower than the straight 100 bpm grid; one
  // more near the end, under the ruler's grid bar.
  await load(page, 9, [...Array.from({ length: 12 }, (_, i) => 0.1 + i * 0.62), 8.4]);
  // Without a highlight or a selection, K says what to do and changes nothing.
  await page.keyboard.press("Escape");
  await page.keyboard.press("k");
  await expect(page.getByTestId("status")).toHaveText(/^Highlight a hit in a clip \(a note's start\), then press K/);
  // The fifth hit, 2.58 s after bar 1: beat 2.1 (2.4 s) is the nearest.
  await highlight(page, 2.5, 2.7);
  await page.keyboard.press("k");
  await expect(page.getByTestId("status")).toHaveText(/^K: 2\.1 goes onto this hit, 1[78]\d ms later than its line now\. ← → another beat, ⌘K a subdivision; Enter or a click elsewhere sets it, Esc cancels\.$/);
  await page.screenshot({ path: "test-results/lanes-k-marker.png" });
  // The flag on the ruler names the beat, at the hit.
  await expect(page.getByTestId("k-flag")).toHaveText("2.1");
  await expect(page.getByTestId("k-flag")).toHaveAttribute("data-under", "false");
  expect((await state(page)).undo).toBe("Import · Hits.wav");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("status")).toHaveText(/^K: 2\.2 goes onto this hit, 4[12]\d ms earlier than its line now\./);
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("status")).toHaveText(/^K: 2\.1 goes onto this hit/);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText(/^Tempo node · 2\.1: the grid now passes through this hit/);
  const s = await state(page);
  expect(s.undo).toBe("Tempo node · 2.1");
  expect(s.grid.nodes).toHaveLength(1);
  expect(s.grid.nodes![0]!.pos).toBe(4);
  expect(Math.abs(s.grid.nodes![0]!.at - (BAR1 + Math.round(2.58 * s.rate)))).toBeLessThan(0.006 * s.rate);

  // Where the ruler's grid bar is, the flag drops just under the ruler, never hidden; Esc cancels.
  await highlight(page, 8.3, 8.5);
  await page.keyboard.press("k");
  await expect(page.getByTestId("k-flag")).toHaveAttribute("data-under", "true");
  await page.screenshot({ path: "test-results/lanes-k-flag-under.png" });
  expect(overlap((await page.getByTestId("k-flag").boundingBox())!, (await page.getByTestId("grid-bar").boundingBox())!)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("k-flag")).toHaveCount(0);
  expect((await state(page)).undo).toBe("Tempo node · 2.1");

  // A second node by K and a click elsewhere: the grid stretches between the two.
  // The twelfth hit, 6.92 s after bar 1.
  await highlight(page, 6.85, 7.0);
  await page.keyboard.press("k");
  await expect(page.getByTestId("status")).toHaveText(/^K: \d\.\d goes onto this hit/);
  expect(overlap((await page.getByTestId("k-flag").boundingBox())!, (await page.getByTestId("grid-bar").boundingBox())!)).toBe(false);
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.click(canvas.x + 40, canvas.y + canvas.height - 10);
  await expect.poll(async () => (await state(page)).grid.nodes?.length ?? 0).toBe(2);

  // The open tempo lane shows each node on the curve; Delete takes a focused one away, one step.
  await page.getByTestId("lane-tempo").click();
  await expect(page.getByTestId("tempo-node-2.1")).toBeVisible();
  await page.screenshot({ path: "test-results/lanes-tempo-nodes.png" });
  await page.getByTestId("tempo-node-2.1").focus();
  await page.keyboard.press("Delete");
  expect((await state(page)).undo).toBe("Remove tempo node · 2.1");
  expect((await state(page)).grid.nodes).toHaveLength(1);
  // The other node takes the focus, so Delete stays on the lane; after the last, the lane's name
  // has it, and Delete there takes nothing away: not the clip, not the highlight.
  await expect(page.locator('[data-testid^="tempo-node-"]')).toBeFocused();
  await page.keyboard.press("Delete");
  expect((await state(page)).grid.nodes ?? []).toEqual([]);
  await expect(page.getByTestId("lane-tempo")).toBeFocused();
  const before = (await state(page)).undo;
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Delete takes away a focused node or block on the lane: Tab to one first. Nothing changed.");
  expect((await state(page)).undo).toBe(before);
  expect(await clips(page)).toBe(1);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).grid.nodes ?? []).toEqual([]);
  expect((await state(page)).undo).toBe("Import · Hits.wav");
});

test("⌘K counts a hit as a subdivision: bar, note symbol, tuplet and which note, with the reason when it does not fit", async ({ page }) => {
  // A hit on the "and" of beat 2 in bar 1: 0.9 s after bar 1 at 100 bpm.
  await load(page, 6, [0, 0.6, 0.9, 1.2, 1.8, 2.4]);
  await highlight(page, 0.8, 1.0);
  await page.keyboard.press("ControlOrMeta+k");
  const card = page.getByTestId("k-card");
  await expect(card).toBeVisible();
  await expect(page.getByTestId("k-bar")).toHaveValue("1");
  await expect(page.getByTestId("k-note-8")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("k-which")).toHaveValue("4");
  await expect(page.getByTestId("k-place")).toHaveText("1.2 + 1/2");
  await page.screenshot({ path: "test-results/lanes-k-card.png" });
  // Sixteenths: the 4th is a quarter of a beat before beat 2; the 7th is the hit's place again.
  await page.getByTestId("k-note-16").click();
  await expect(page.getByTestId("k-place")).toHaveText("1.1 + 3/4");
  await page.getByTestId("k-which").fill("7");
  await expect(page.getByTestId("k-place")).toHaveText("1.2 + 1/2");
  // Triplet eighths: 12 to the bar in 4/4, so the 13th does not fit, and says so.
  await page.getByTestId("k-note-8").click();
  await page.getByTestId("k-tuplet").fill("3");
  await page.getByTestId("k-which").fill("13");
  await expect(page.getByTestId("k-why")).toHaveText("Bar 1 holds 12 3-tuplet eighths: note 13 is past its end.");
  await page.getByTestId("k-which").fill("4");
  await expect(page.getByTestId("k-place")).toHaveText("1.2");
  // Plain eighths again, the 4th: Enter in the field sets the node, one step.
  await page.getByTestId("k-tuplet").fill("");
  await expect(page.getByTestId("k-place")).toHaveText("1.2 + 1/2");
  await page.getByTestId("k-which").press("Enter");
  await expect(card).toHaveCount(0);
  const s = await state(page);
  expect(s.undo).toBe("Tempo node · 1.2 + 1/2");
  expect(s.grid.nodes![0]!.pos).toBe(1.5);
  // Esc on a new card cancels and changes nothing.
  await highlight(page, 1.7, 1.9);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  expect((await state(page)).undo).toBe("Tempo node · 1.2 + 1/2");
});

test("time-signature and key blocks are typed from a bar and taken away, each one step", async ({ page }) => {
  await load(page, 12, [0.1]);
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  // The playhead on bar 3 (two bars of 2.4 s after bar 1), by the ruler.
  await page.mouse.click(canvas.x + (await timeX(page, BAR1 + Math.round(4.8 * 48_000))) + 2, canvas.y + 12);
  await page.getByTestId("lane-meter").click();
  await expect(page.getByTestId("meter-block-0")).toHaveText("4/4");
  await page.getByTestId("meter-add").click();
  await page.getByTestId("meter-input").fill("3/4");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("meter-block-1")).toHaveText("3/4");
  let s = await state(page);
  expect(s.undo).toBe("Time signature 3/4 · bar 3");
  expect(s.grid.meters).toEqual([{ bar: 3, beats: 3, unit: 4 }]);
  // Typing ends on the block typed, so the keys stay with the lane.
  await expect(page.getByTestId("meter-block-1")).toBeFocused();
  // A fraction the grid cannot take is refused with only its reason.
  await page.getByTestId("meter-add").click();
  await page.getByTestId("meter-input").fill("0/4");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("A bar takes 1 to 16 beats.");
  expect((await state(page)).undo).toBe("Time signature 3/4 · bar 3");
  // A fraction that does not read is refused in words.
  await page.getByTestId("meter-add").click();
  await page.getByTestId("meter-input").fill("three");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("Type a time signature as a fraction, such as 3/4 or 6/8. Nothing changed.");
  await page.getByTestId("meter-block-1").focus();
  await page.keyboard.press("Delete");
  expect((await state(page)).undo).toBe("Remove time signature · bar 3");

  // The key from the start, then a change at the playhead typed as F#.
  await page.getByTestId("lane-key").click();
  await page.getByTestId("grid-key").selectOption("A minor");
  expect((await state(page)).undo).toBe("Key A minor");
  // The same key again at bar 3 changes nothing, and says so.
  await page.getByTestId("key-add").click();
  await page.getByTestId("key-input").fill("Am");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("The key is already A minor there.");
  expect((await state(page)).undo).toBe("Key A minor");
  await page.getByTestId("key-add").click();
  await page.getByTestId("key-input").fill("F#");
  await page.keyboard.press("Enter");
  s = await state(page);
  expect(s.undo).toBe("Key F♯ major · bar 3");
  expect(s.grid.key).toBe("A minor");
  expect(s.grid.keys).toEqual([{ at: BAR1 + Math.round(4.8 * s.rate), key: "F♯ major" }]);
  await expect(page.getByTestId("key-block-1")).toContainText("F♯");
  await expect(page.getByTestId("key-block-1")).toBeFocused();
  await page.screenshot({ path: "test-results/lanes-key.png" });
});

test("the swing lane shows straight and swung, reads % under the pointer, and a click puts a node on the middle of a beat", async ({ page }) => {
  await load(page, 8, [0.1]);
  await page.getByTestId("lane-swing").click();
  const lane = (await page.getByTestId("lane-body-swing").boundingBox())!;
  const x = lane.x + (await timeX(page, BAR1 + Math.round(0.25 * 48_000)));
  await page.mouse.move(x, lane.y + 40);
  await expect(page.getByTestId("swing-reading")).toHaveText("50.0 % · 1.1+");
  // The swung line is 16 px from the top of the 84 px lane (46 % to 70 % shown): the magnet holds it.
  await page.mouse.click(x, lane.y + 17);
  let s = await state(page);
  expect(s.undo).toBe("Swing node · 1.1+ · 66.7 %");
  expect(s.grid.swingNodes).toEqual([{ at: BAR1 + Math.round(0.3 * s.rate), swing: 0.667 }]);
  await page.screenshot({ path: "test-results/lanes-swing.png" });
  await page.getByTestId("swing-node-0").focus();
  await page.keyboard.press("ArrowDown");
  s = await state(page);
  expect(s.undo).toBe("Move swing node · 66.2 %");
  // ← → move it a beat and it keeps the focus; Delete then takes the node away, not the clip, and
  // the lane's name takes the focus.
  await page.keyboard.press("ArrowRight");
  expect((await state(page)).undo).toBe("Move swing node · 1.2+");
  await expect(page.getByTestId("swing-node-0")).toBeFocused();
  await page.keyboard.press("Delete");
  expect((await state(page)).undo).toBe("Remove swing node · 66.2 %");
  expect((await state(page)).grid.swingNodes ?? []).toEqual([]);
  expect(await clips(page)).toBe(1);
  await expect(page.getByTestId("lane-swing")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await state(page)).undo).toBe("Move swing node · 66.2 %");
  await page.getByTestId("swing-node-0").dblclick();
  expect((await state(page)).undo).toBe("Remove swing node · 66.2 %");
  expect((await state(page)).grid.swingNodes ?? []).toEqual([]);
});

test("a MIDI melody gets a melody lane of its own: a piano roll when open, labelled, and more lanes can be added", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hook.mid", mimeType: "audio/midi", buffer: melodyMidi() }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Melody lane · Hook");
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 8000 });
  let s = await state(page);
  expect(s.melodies).toHaveLength(1);
  expect(s.melodies[0]!.notes.map((n) => n.key)).toEqual([60, 62, 64, 67]);
  expect(s.lane).toBe(`melody:${s.melodies[0]!.id}`);
  const id = s.melodies[0]!.id;
  await expect(page.getByTestId(`melody-lane-body-${id}`)).toHaveAccessibleName(/^Hook: 4 notes from C4 to G4\./);
  expect((await page.getByTestId(`lane-head-melody:${id}`).boundingBox())!.height).toBeCloseTo(196, 0);
  await page.screenshot({ path: "test-results/lanes-melody.png" });
  // Relabel it, then add a second lane under it.
  await page.getByTestId("melody-name").fill("Vocal hook");
  await page.keyboard.press("Enter");
  expect((await state(page)).undo).toBe("Rename melody lane · Vocal hook");
  await page.getByTestId("melody-add").click();
  s = await state(page);
  expect(s.undo).toBe("Melody lane · Melody 2");
  expect(s.melodies.map((m) => m.name)).toEqual(["Vocal hook", "Melody 2"]);
  expect(s.lane).toBe(`melody:${s.melodies[1]!.id}`);
  // Closed, a melody lane shows nothing and is slim.
  await page.keyboard.press("Escape");
  expect((await page.getByTestId(`lane-head-melody:${id}`).boundingBox())!.height).toBeCloseTo(14, 0);
});

/** Move the pointer over `over` (page coordinates) and press `key` on `on` at the moment the
 *  move's draw lands, before that draw's effects run: a busy machine lands a key there now and
 *  then (the bug scan of revision 8 found it in a full run). Events made in the page, sent from the
 *  draw's own DOM change, hit that moment every time; real input only hits it by chance. */
async function keyAsTheLaneRedraws(page: Page, over: string, at: { x: number; y: number }, on: string, key: string) {
  await page.evaluate(async ([over, x, y, on, key]) => {
    const target = document.querySelector<HTMLElement>(`[data-testid="${on}"]`)!;
    const surface = document.querySelector<HTMLElement>(`[data-testid="${over}"]`)!;
    await new Promise<void>((done) => {
      const mo = new MutationObserver(() => {
        mo.disconnect();
        target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
        done();
      });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      surface.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: "mouse" }));
    });
  }, [over, at.x, at.y, on, key] as const);
}

test("a key that lands while the lanes redraw for the pointer still leaves the focus where it went: a moved swing node, a typed key", async ({ page }) => {
  await load(page, 12, [0.1]);
  const canvas = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.getByTestId("lane-swing").click();
  const lane = (await page.getByTestId("lane-body-swing").boundingBox())!;
  const x = lane.x + (await timeX(page, BAR1 + Math.round(0.25 * 48_000)));
  await page.mouse.move(x, lane.y + 40);
  await page.mouse.click(x, lane.y + 17);
  await page.getByTestId("swing-node-0").focus();
  // The pointer's reading redraws the lane; → lands before that draw's effects have run.
  await keyAsTheLaneRedraws(page, "swing-lane-body", { x: x + 30, y: lane.y + 40 }, "swing-node-0", "ArrowRight");
  expect((await state(page)).undo).toBe("Move swing node · 1.2+");
  await expect(page.getByTestId("swing-node-0")).toBeFocused();
  // A key typed at bar 3 ends on its own block, not on the key before it.
  await page.mouse.click(canvas.x + (await timeX(page, BAR1 + Math.round(4.8 * 48_000))) + 2, canvas.y + 12);
  await page.getByTestId("lane-key").click();
  await page.getByTestId("grid-key").selectOption("A minor");
  await page.getByTestId("key-add").click();
  await page.getByTestId("key-input").fill("F#");
  const ch = (await page.getByTestId("channel-0").boundingBox())!;
  await keyAsTheLaneRedraws(page, "deck-canvas", { x: canvas.x + canvas.width / 3, y: ch.y + ch.height / 2 }, "key-input", "Enter");
  expect((await state(page)).undo).toBe("Key F♯ major · bar 3");
  await expect(page.getByTestId("key-block-1")).toBeFocused();
});
