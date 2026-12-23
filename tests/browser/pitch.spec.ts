import { expect, test, type Page } from "@playwright/test";
import { BAR1, timeX } from "./support/deck.ts";
import { monoWav } from "./support/wav.ts";

// The Pitch guide (owner's Pitch guide, 2026-12-19; docs/spec/modules/pitch.md), with real
// pointer and key events: the melody lane takes fine pitch and glides as the guide's roll does,
// and the guide's window follows it with Auto-Dip, Auto-Wow or Pivot, says what it did in the
// guide's words and tunes a note by ear for this clip only. Each change is one named step.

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
      x[i] = 0.2 * v * Math.min(1, (i - a * RATE) / 960, (b * RATE - i) / 960);
    }
  };
  note(0.5, 1.3, 220 * 2 ** (30 / 1200));
  note(1.6, 2.4, 261.6256 * 2 ** (-20 / 1200));
  return monoWav(x, RATE);
}

/** A format-0 MIDI file at 120 bpm (480 ticks a beat): A3 from 0.5 s to 1.3 s, C4 from 1.6 s to
 *  2.4 s, the melody the voice should follow. */
function lineMidi(): Buffer {
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const t: number[] = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  t.push(0x83, 0x60, 0x90, 57, 90, 0x86, 0x00, 0x80, 57, 0); // 480 ticks in, 768 long
  t.push(0x82, 0x20, 0x90, 60, 90, 0x86, 0x00, 0x80, 60, 0); // 288 ticks later, 768 long
  t.push(0, 0xff, 0x2f, 0);
  return Buffer.from([...chunk("MThd", [0, 0, 0, 1, 0x01, 0xe0]), ...chunk("MTrk", t)]);
}

interface Note { key: number; start: number; length: number; fine?: number; glide?: { offset: number; length: number; x1: number; y1: number; x2: number; y2: number } }
interface Guide { mode: string; maxShiftMs: number; trims: { at: number; key: number; cents: number }[] }
type W = { mdSession: { project: { melodies?: { id: string; name: string; notes: Note[] }[]; tracks: { clips: { id: string; start: number; effects: ({ kind: string } & Partial<Guide>)[] }[] }[] }; history: { undoLabel: string | null }; view: { lane?: string | null; selectedClips: string[] }; setView(v: unknown): void } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  return { clip: c?.id ?? "", undo: s.history.undoLabel, melodies: s.project.melodies ?? [], lane: s.view.lane ?? null, m: c?.effects.find((x) => x.kind === "pitch") as Guide | undefined };
});

async function load(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: voiceWav() }]);
  await expect.poll(async () => (await state(page)).clip).not.toBe("");
  await page.getByTestId("import-input").setInputFiles([{ name: "Line.mid", mimeType: "audio/midi", buffer: lineMidi() }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Melody lane · Line");
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 8000 });
  const s = await state(page);
  expect(s.melodies[0]!.notes.map((n) => [n.key, n.start - BAR1, n.length])).toEqual([[57, 24_000, 38_400], [60, 76_800, 38_400]]);
  return s.melodies[0]!.id;
}

test("the melody lane takes fine pitch and glides, each one named step", async ({ page }) => {
  const id = await load(page);
  const body = page.getByTestId(`melody-lane-body-${id}`);
  await expect(body).toHaveAccessibleName(/^Line: 2 notes from A3 to C4\./);
  await body.focus();
  // . picks the first note; ⌥↑ moves it a cent, ⇧↑ ten: fine pitch, named on the note.
  await page.keyboard.press(".");
  await expect(body).toHaveAttribute("data-picked", "0");
  await page.keyboard.press("Alt+ArrowUp");
  expect((await state(page)).undo).toBe("Move melody note A3 → A3 +1¢ · Line");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  let n = (await state(page)).melodies[0]!.notes;
  expect([n[0]!.key, n[0]!.fine]).toEqual([57, 21]);
  await expect(body).toHaveAccessibleName(/Picked: A3 \+21¢/);
  // Past +50 ¢ the pitch carries into the next key: three more ⇧↑ make A♯3 −29¢.
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowUp");
  n = (await state(page)).melodies[0]!.notes;
  expect([n[0]!.key, n[0]!.fine]).toEqual([58, -49]);
  await page.keyboard.press("ArrowDown");
  n = (await state(page)).melodies[0]!.notes;
  expect([n[0]!.key, n[0]!.fine]).toEqual([57, -49]);
  expect((await state(page)).undo).toBe("Move melody note A♯3 −49¢ → A3 −49¢ · Line");
  // → moves it 10 ms later.
  await page.keyboard.press("ArrowRight");
  n = (await state(page)).melodies[0]!.notes;
  expect(n[0]!.start - BAR1).toBe(24_480);
  await page.keyboard.press("ArrowLeft");
  // A + between the two notes adds the guide's glide, centred on the gap, 0.2 s wide.
  await page.getByTestId("melody-glide-add-0").click();
  let s = await state(page);
  expect(s.undo).toBe("Add glide A3 −49¢ → C4 · Line");
  expect(s.melodies[0]!.notes[0]!.glide).toEqual({ offset: -12_000, length: 9_600, x1: 0.45, y1: 0, x2: 0.55, y2: 1 });
  await expect(body).toHaveAttribute("data-glide", "0");
  // Its first handle drags to bend it: one step.
  const box = (await body.boundingBox())!;
  const g = s.melodies[0]!.notes[0]!.glide!;
  const t0 = s.melodies[0]!.notes[1]!.start + g.offset;
  // The roll shows A3 to C4 with room: keys 52 to 65, a row each.
  const rh = (box.height - 6) / 14;
  const yC = (c: number) => 3 + (65 - c / 100) * rh + rh / 2;
  const ca = 5700 - 49;
  const hx = box.x + (await timeX(page, t0 + g.x1 * g.length));
  const hy = box.y + yC(ca + (6000 - ca) * g.y1);
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx + 20, hy - rh, { steps: 5 });
  await page.mouse.up();
  s = await state(page);
  expect(s.undo).toBe("Bend glide A3 −49¢ → C4 · Line");
  const bent = s.melodies[0]!.notes[0]!.glide!;
  expect(bent.x1).toBeGreaterThan(0.45);
  expect(bent.y1).toBeGreaterThan(0);
  // Delete takes the picked glide away; ⌘Z brings it back.
  await body.focus();
  await page.keyboard.press("Delete");
  expect((await state(page)).undo).toBe("Remove glide from A3 −49¢ · Line");
  expect((await state(page)).melodies[0]!.notes[0]!.glide).toBeUndefined();
  await page.keyboard.press("Control+z");
  expect((await state(page)).melodies[0]!.notes[0]!.glide).toEqual(bent);
  // A double-click on empty roll draws a note of half a second.
  await page.mouse.dblclick(box.x + (await timeX(page, BAR1 + 3 * RATE)), box.y + yC(6200));
  s = await state(page);
  expect(s.undo).toBe("Add melody note D4 · Line");
  expect(s.melodies[0]!.notes.at(-1)).toMatchObject({ key: 62, length: RATE / 2 });
  // Where the pointer was, to the pixel.
  expect(Math.abs(s.melodies[0]!.notes.at(-1)!.start - (BAR1 + 3 * RATE))).toBeLessThan(400);
  await page.screenshot({ path: "test-results/pitch-melody-lane.png" });
});

test("the Pitch guide follows the melody lane: modes, its words, Tune by ear and refusals", async ({ page }) => {
  await load(page);
  const { clip } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null, lane: null });
  }, clip);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-pitch").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Pitch · Voice");
  const win = page.getByRole("dialog", { name: "Pitch, clip Voice" });
  await expect(win).toBeVisible();
  const roll = win.getByTestId("pitch-roll");
  await expect(roll).toHaveAttribute("data-ready", "1", { timeout: 20_000 });
  // A new guide is Pivot: each phrase gets the gentlest fix, said in the guide's words.
  await expect(win.getByTestId("pitch-mode-pivot")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByTestId("pitch-said")).toHaveText(/^2 phrases: (\d with Auto-Wow)?(, )?(\d with Auto-Dip)?\./);
  await expect(win.getByRole("slider", { name: "Use Auto-Dip above" })).toBeVisible();
  // Auto-Wow is one step; its sliders and words follow.
  await win.getByTestId("pitch-mode-wow").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch guide Auto-Wow · Voice");
  await expect(win.getByTestId("pitch-mode-wow")).toHaveAttribute("title", /^Each phrase plays slightly faster or slower/);
  await expect(win.getByRole("slider", { name: "Use Auto-Dip above" })).toHaveCount(0);
  await expect(win.getByRole("slider", { name: "Retune speed" })).toBeVisible();
  await expect(win.getByTestId("pitch-said")).toHaveText(/(Timing moves by up to \d+ ms inside a phrase|Timing barely changes)\. Every phrase starts on time\./, { timeout: 20_000 });
  // The arrows choose a mode from the keyboard.
  await win.getByTestId("pitch-mode-wow").press("ArrowLeft");
  await expect.poll(async () => (await state(page)).m?.mode).toBe("dip");
  await expect(win.getByRole("slider", { name: "Retune speed" })).toHaveCount(0);
  await win.getByTestId("pitch-mode-dip").press("ArrowRight");
  await expect.poll(async () => (await state(page)).m?.mode).toBe("wow");
  // A click on the A3 block in the roll picks it; the line beside Tune by ear says how it was sung.
  await expect(roll).toHaveAttribute("data-ready", "1", { timeout: 20_000 });
  const [from, to, lo, hi] = (await roll.getAttribute("data-range"))!.split(" ").map(Number) as [number, number, number, number];
  const bb = (await roll.boundingBox())!;
  const X = (t: number) => bb.x + 48 + ((t - from) / (to - from)) * (bb.width - 58);
  const Y = (c: number) => bb.y + 24 + ((hi - c) / (hi - lo)) * (bb.height - 30);
  await page.mouse.click(X(BAR1 + 0.9 * RATE), Y(5700));
  await expect(roll).toHaveAttribute("data-picked", `${BAR1 + 24_000}:57`);
  await expect(win.getByTestId("pitch-trim-stat")).toHaveText(/^Sung (2[5-9]|3[0-5]) ¢ sharp\. After correction: \d+ ¢ sharp\./, { timeout: 20_000 });
  // ] tunes it by ear a cent up, ⇧] five: each one step, kept by its note for this clip only.
  await roll.focus();
  await page.keyboard.press("]");
  expect((await state(page)).undo).toBe("Tune by ear A3 +1 ¢ · Voice");
  await page.keyboard.press("Shift+BracketRight");
  let s = await state(page);
  expect(s.undo).toBe("Tune by ear A3 +6 ¢ · Voice");
  expect(s.m?.trims).toEqual([{ at: BAR1 + 24_000, key: 57, cents: 6 }]);
  expect(s.melodies[0]!.notes[0]!.fine).toBeUndefined();
  await expect(win.getByTestId("pitch-trim-value")).toHaveText("+6 ¢");
  // , steps to the other note: it has no trim; Reset says so and changes nothing.
  await page.keyboard.press(".");
  await expect(roll).toHaveAttribute("data-picked", `${BAR1 + 76_800}:60`);
  await win.getByTestId("pitch-trim-reset").click();
  await expect(page.getByTestId("status")).toContainText("These notes are not tuned by ear.");
  expect((await state(page)).undo).toBe("Tune by ear A3 +6 ¢ · Voice");
  // Fine tuning: the guide's sliders, each change one step.
  await win.getByTestId("pitch-fine").locator("summary").click();
  const shift = win.getByRole("slider", { name: "Largest timing shift" });
  await shift.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).m?.maxShiftMs).toBe(55);
  expect((await state(page)).undo).toBe("Largest timing shift · Voice");
  await expect(win.getByTestId("pitch-maxShiftMs-out")).toHaveText("55 ms");
  await expect(win.getByTestId("pitch-state")).toHaveText("Rendered and up to date.", { timeout: 20_000 });
  await win.screenshot({ path: "test-results/pitch-guide-window.png" });
});

/** A format-1 MIDI file at 120 bpm with two tracks: "Pads" holding C3 and G3 together for 2 s,
 *  and "Lead vocal" singing E4 then G4 bent a quarter tone up. */
function twoTrackMidi(): Buffer {
  const chunk = (tag: string, body: number[]) => [...tag].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);
  const name = (n: string) => [0, 0xff, 0x03, n.length, ...[...n].map((c) => c.charCodeAt(0))];
  const pads = [...name("Pads"), 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0x90, 48, 80, 0, 0x90, 55, 80, 0x8f, 0x00, 0x80, 48, 0, 0, 0x80, 55, 0, 0, 0xff, 0x2f, 0];
  // E4 for a beat from beat 1, then G4 bent +25 ¢ (a quarter of the ±2 semitone range: 8192 + 1024).
  const lead = [...name("Lead vocal"), 0x83, 0x60, 0x90, 64, 90, 0x83, 0x60, 0x80, 64, 0, 0, 0xe0, 0x00, 0x48, 0, 0x90, 67, 90, 0x83, 0x60, 0x80, 67, 0, 0, 0xff, 0x2f, 0];
  return Buffer.from([...chunk("MThd", [0, 1, 0, 2, 0x01, 0xe0]), ...chunk("MTrk", pads), ...chunk("MTrk", lead)]);
}

test("the Pitch guide's roll edits the melody: draw, move, fine pitch, glides, tracks, tone, match and bank", async ({ page }) => {
  await load(page);
  const { clip } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null, lane: null });
  }, clip);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-pitch").click();
  const win = page.getByRole("dialog", { name: "Pitch, clip Voice" });
  const roll = win.getByTestId("pitch-roll");
  await expect(roll).toHaveAttribute("data-ready", "1", { timeout: 20_000 });
  const geo = async () => {
    const [from, to, lo, hi] = (await roll.getAttribute("data-range"))!.split(" ").map(Number) as [number, number, number, number];
    const bb = (await roll.boundingBox())!;
    return { X: (t: number) => bb.x + 48 + ((t - from) / (to - from)) * (bb.width - 58), Y: (c: number) => bb.y + 24 + ((hi - c) / (hi - lo)) * (bb.height - 30) };
  };
  let { X, Y } = await geo();
  const notes = async () => (await state(page)).melodies[0]!.notes;

  // Draw: a click in an empty place adds a half-second note there, one step.
  await win.getByTestId("pitch-tool-draw").click();
  await expect(win.getByTestId("pitch-tool-draw")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(X(BAR1 + 2.55 * RATE), Y(6400));
  await expect.poll(async () => (await state(page)).undo).toBe("Add melody note E4 · Line");
  let n = await notes();
  expect(n).toHaveLength(3);
  expect(n[2]).toMatchObject({ key: 64, length: 24_000 });
  expect(n[2]!.start % 240).toBe(0);
  await expect(win.getByTestId("pitch-note-pill")).toHaveText("E4");

  // Move: dragging the note up a row moves it a semitone.
  const mid = BAR1 + 2.55 * RATE + 12_000;
  await page.mouse.move(X(mid), Y(6400));
  await page.mouse.down();
  await page.mouse.move(X(mid), Y(6450), { steps: 3 });
  await page.mouse.move(X(mid), Y(6500), { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Move melody note E4 → F4 · Line");
  expect((await notes())[2]!.key).toBe(65);

  // ⌥ while dragging moves it by cents (microtonal).
  await page.mouse.move(X(mid), Y(6500));
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(X(mid), Y(6520), { steps: 3 });
  await page.mouse.move(X(mid), Y(6530), { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  n = await notes();
  expect(n[2]!.key).toBe(65);
  expect(n[2]!.fine ?? 0).toBeGreaterThan(15);
  expect(n[2]!.fine ?? 0).toBeLessThan(45);

  // The Fine pitch slider: Home returns it to 0, one step.
  await win.getByRole("slider", { name: "Fine pitch" }).focus();
  await page.keyboard.press("Home");
  await expect.poll(async () => (await state(page)).undo).toBe("Fine pitch F4 · Line");
  expect((await notes())[2]!.fine).toBeUndefined();
  // ↑ with ⌥ in the roll: one cent.
  await roll.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await state(page)).undo).toBe("Move melody note F4 → F4 +1¢ · Line");

  // A + between A3 and C4 adds a glide centred on the gap; its round handle bends it.
  await page.keyboard.press("Escape");
  ({ X, Y } = await geo());
  const ax = (X(BAR1 + 1.3 * RATE) + X(BAR1 + 1.6 * RATE)) / 2;
  const ay = (Y(5700) + Y(6000)) / 2;
  await page.mouse.click(ax, ay);
  await expect.poll(async () => (await state(page)).undo).toBe("Add glide A3 → C4 · Line");
  const g = (await notes())[0]!.glide!;
  expect(g).toMatchObject({ x1: 0.45, y1: 0, x2: 0.55, y2: 1 });
  await expect(roll).toHaveAttribute("data-glide", "0");
  await expect(win.getByTestId("pitch-sel")).toContainText("Glide");
  const t0 = BAR1 + 76_800 + g.offset;
  const hx = X(t0 + 0.45 * g.length);
  await page.mouse.move(hx, Y(5700));
  await page.mouse.down();
  await page.mouse.move(hx, Y(5800), { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undo).toBe("Bend glide A3 → C4 · Line");
  expect((await notes())[0]!.glide!.y1).toBeGreaterThan(0.1);
  await win.getByTestId("pitch-glide-reset").click();
  await expect.poll(async () => (await notes())[0]!.glide!.y1).toBe(0);

  // Match melody to audio: the melody already sits where the voice sings it.
  await win.getByTestId("pitch-match").click();
  await expect(win.getByTestId("pitch-said")).toHaveText("It already lines up with the audio.");
  // Melody starts moves the whole melody, one step; Match then slides it back to the voice.
  const at = win.getByTestId("pitch-melody-at");
  const was = Number(await at.inputValue());
  await at.fill((was + 0.3).toFixed(2));
  await at.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe(`Melody starts at ${(was + 0.3).toFixed(2)} s · Line`);
  await expect(win.getByTestId("pitch-state")).toHaveText("Rendered and up to date.", { timeout: 20_000 });
  await win.getByTestId("pitch-match").click();
  await expect(win.getByTestId("pitch-said")).toHaveText(/^Moved 0\.(2[89]|3[01]) s earlier to match the audio\.$/);
  expect((await state(page)).undo).toBe("Match melody to audio · Line");
  expect(Math.abs((await notes())[0]!.start - (BAR1 + 24_000))).toBeLessThanOrEqual(480);

  // Melody tone: on and off, as the guide's button.
  await win.getByTestId("pitch-tone").click();
  await expect(win.getByTestId("pitch-tone")).toHaveAttribute("aria-pressed", "true");
  await win.getByTestId("pitch-tone").click();
  await expect(win.getByTestId("pitch-tone")).toHaveAttribute("aria-pressed", "false");

  // The bank keeps the melody under this clip by name (from the Melody panel, nothing selected).
  await roll.focus();
  await page.keyboard.press("Escape");
  await win.getByTestId("pitch-bank-save").click();
  const bank = win.getByTestId("pitch-bank");
  await bank.getByTestId("pitch-bank-name").fill("Verse lead");
  await bank.getByTestId("pitch-bank-save-as").click();
  await expect(bank.getByTestId("pitch-bank-msg")).toHaveText("Saved “Verse lead”. Use it under any clip from here.");
  await expect(bank.getByTestId("pitch-bank-item")).toHaveCount(1);
  await expect(bank.getByTestId("pitch-bank-item")).toContainText("3 notes");
  await bank.getByTestId("pitch-bank-delete").click();
  await expect(bank.getByTestId("pitch-bank-delete")).toHaveText("Delete it?");
  await bank.getByTestId("pitch-bank-delete").click();
  await expect(bank.getByTestId("pitch-bank-item")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(bank).toHaveCount(0);

  // Open MIDI file with two tracks: the lead is picked, its bend becomes fine pitch, and Track
  // puts the other one on the lane instead, one step each.
  await win.getByTestId("pitch-midi-input").setInputFiles([{ name: "Song.mid", mimeType: "audio/midi", buffer: twoTrackMidi() }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Import MIDI · Song.mid");
  n = await notes();
  expect(n.map((x) => [x.key, x.fine ?? 0])).toEqual([[64, 0], [67, 25]]);
  const track = win.getByTestId("pitch-track");
  await expect(track.locator("option")).toHaveText(["Pads · 1 note", "Lead vocal · 2 notes"]);
  await expect(track).toHaveValue("1");
  await track.selectOption("0");
  await expect.poll(async () => (await state(page)).undo).toBe("Import MIDI · Song.mid – Pads");
  expect((await notes()).map((x) => x.key)).toEqual([55]);
  await win.screenshot({ path: "test-results/pitch-guide-roll.png" });
});
