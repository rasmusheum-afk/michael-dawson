import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 8, Pitch as a clip tool (docs/spec/modules/pitch.md; pp. 52–56). Real pointer and key
// events: add Pitch from the Effects chip, see the two sung notes with their targets, move a
// target with the keys, a drag and a typed name, leave one as sung, reset, and undo. Each change
// is one named step.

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

type W = { mdSession: { project: { tracks: { clips: { id: string; effects: { kind: string; strength?: number; manual?: { at: number; cents: number | null }[] }[] }[] }[] }; history: { undoLabel: string | null }; view: object; setView(v: unknown): void } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "pitch");
  return { id: c?.id ?? "", undo: s.history.undoLabel, manual: m?.manual ?? [], strength: m?.strength ?? null };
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
  await expect(win.getByTestId("pitch-note-1")).toBeVisible({ timeout: 15_000 });
  return win;
}

test("Pitch shows the sung notes with targets, and the keys move, leave and reset a target", async ({ page }) => {
  const win = await open(page);
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-target", "5700");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-source", "tet");
  await expect(win.getByTestId("pitch-note-1")).toHaveAttribute("data-target", "6000");
  await expect(win.getByTestId("pitch-note-0")).toHaveAccessibleName(/Note 1: sung A3 \+\d+¢, target A3 \(nearest semitone\), −\d+¢/);
  await expect(win.getByTestId("pitch-raw")).toHaveAttribute("d", /M/);
  await expect(win.getByTestId("pitch-avg")).toHaveAttribute("d", /M/);

  // Click the first note, ↑ a semitone.
  await win.getByTestId("pitch-note-0").click();
  await expect(win.getByTestId("pitch-inspector")).toContainText("Note 1");
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch target · Voice");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-target", "5800");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-source", "manual");
  // ⌥↑ adds 10¢, off the key: the label carries a chevron and its cents.
  await page.keyboard.press("Alt+ArrowUp");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-target", "5810");
  await expect(win.getByTestId("pitch-note-0")).toContainText("▲+10¢");
  // Q snaps back to the key.
  await page.keyboard.press("q");
  await expect.poll(async () => (await state(page)).undo).toBe("Snap pitch target · Voice");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-target", "5800");
  // M leaves it as sung; R resets to the automatic result.
  await page.keyboard.press("m");
  await expect.poll(async () => (await state(page)).undo).toBe("Leave note as sung · Voice");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-source", "left");
  expect((await state(page)).manual).toEqual([expect.objectContaining({ cents: null })]);
  await page.keyboard.press("r");
  await expect.poll(async () => (await state(page)).undo).toBe("Reset pitch target · Voice");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-source", "tet");
  // Pressing R again refuses in words and changes nothing.
  await page.keyboard.press("r");
  await expect(page.getByRole("status").filter({ hasText: "That note already follows the automatic result." }).first()).toBeVisible();
  expect((await state(page)).undo).toBe("Reset pitch target · Voice");
  // ⌘Z brings the note left as sung back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByTestId("pitch-note-0")).toHaveAttribute("data-source", "left");
});

test("Pitch takes a typed target, a dragged target and its settings, each one step", async ({ page }) => {
  const win = await open(page);
  // → picks the first note, → again the second.
  await win.getByTestId("pitch-graph").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(win.getByTestId("pitch-inspector")).toContainText("Note 2");
  const field = win.getByTestId("pitch-target");
  await field.fill("Eb4 -14¢");
  await field.press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch target · Voice");
  await expect(win.getByTestId("pitch-note-1")).toHaveAttribute("data-target", "6286");
  await field.fill("nonsense");
  await field.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Type a note such as Eb4" }).first()).toBeVisible();

  // Drag the first note's bar up: it snaps to whole semitones.
  const bar = (await win.getByTestId("pitch-note-0").boundingBox())!;
  const before = Number(await win.getByTestId("pitch-note-0").getAttribute("data-target"));
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).manual.length).toBe(2);
  await expect.poll(async () => Number(await win.getByTestId("pitch-note-0").getAttribute("data-target"))).toBeGreaterThan(before);
  const after = Number(await win.getByTestId("pitch-note-0").getAttribute("data-target"));
  expect(after % 100).toBe(0);

  // Strength, typed.
  const s = win.getByLabel("Strength in %");
  await s.fill("50");
  await s.press("Tab");
  await expect.poll(async () => (await state(page)).strength).toBe(0.5);
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch strength · Voice");
  // Chords: one step; the radios say which is on.
  await win.getByTestId("pitch-source-chords").click();
  await expect(win.getByTestId("pitch-source-chords")).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await state(page)).undo).toBe("Pitch source · Voice");
});
