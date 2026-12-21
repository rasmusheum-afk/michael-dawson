import { expect, test, type Page } from "@playwright/test";
import { BAR1 } from "./support/deck.ts";
import { hitsWav } from "./support/wav.ts";

// Phase 4, Snap and Quantize (docs/spec/rooms/deck.md; draft pp. 25–26), with real key events.
// The grid is 100 bpm: an eighth is 0.3 s, 14 400 samples at 48 kHz.

type Clip = { id: string; name: string; start: number; length: number; sourceStart: number };
type S = { project: { tracks: { clips: Clip[] }[]; sets: { name: string; tier: number; ids: string[] }[] }; history: { undoLabel: string | null }; view: object; setView(v: unknown): void };
const session = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { mdSession: S }).mdSession;
  return { clips: s.project.tracks[0]?.clips ?? [], sets: s.project.sets, undo: s.history.undoLabel };
});

async function load(page: Page, starts: number[], seconds = 3) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Stabs.wav", mimeType: "audio/wav", buffer: hitsWav(seconds, starts) }]);
  await expect.poll(async () => (await session(page)).clips.length).toBe(1);
}

test("hold G shows where the hit lands, releasing snaps the hit (not the edge) onto the line, one step", async ({ page }) => {
  // The first hit is 0.12 s into the file: the clip on bar 1 has its hit 0.12 s late of bar 1.
  await load(page, [0.12, 1.0]);
  const [c] = (await session(page)).clips;
  await page.evaluate((id) => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    s.setView({ ...s.view, selectedClips: [id] });
  }, c!.id);
  // Esc while holding cancels.
  await page.keyboard.down("g");
  await page.keyboard.press("Escape");
  await page.keyboard.up("g");
  await expect(page.getByTestId("status")).toHaveText("Snap cancelled. Nothing changed.");
  expect((await session(page)).undo).toBe("Import · Stabs.wav");
  // ⌥G: the later line, 0.3 s, the and of beat 1 ("1.1+", as the lanes say it; the bug scan of
  // revision 8 found it said "1.1"). Holding changes nothing yet.
  await page.keyboard.down("Alt");
  await page.keyboard.down("g");
  await expect(page.getByTestId("status")).toHaveText(/^Snap later to 1\.1\+: \+18\d ms\. Release G to apply, Esc cancels\.$/);
  expect((await session(page)).clips[0]!.start).toBe(BAR1);
  await page.keyboard.up("g");
  await page.keyboard.up("Alt");
  const after = await session(page);
  expect(after.undo).toBe("Snap · Stabs");
  // The hit (about 0.12 s into the audio) now sits on 14 400, within a millisecond.
  const hitAt = after.clips[0]!.start + Math.round(0.12 * 48_000);
  expect(Math.abs(hitAt - (BAR1 + 14_400))).toBeLessThanOrEqual(48);
  // Snapping again says it is already there, and makes no step.
  await page.keyboard.press("g");
  await expect(page.getByTestId("status")).toHaveText("Stabs's hit is already on the line.");
  expect((await session(page)).undo).toBe("Snap · Stabs");
});

test("Q cuts the clip into its notes in the gaps, moves each onto the grid, and sets the pieces", async ({ page }) => {
  // Notes 20 ms early of 1.2 s (a clip at 0 cannot move earlier), 40 ms early of 1.8 s and 25 ms late of 2.4 s.
  await load(page, [1.18, 1.76, 2.425], 4);
  const [c] = (await session(page)).clips;
  await page.evaluate((id) => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    s.setView({ ...s.view, selectedClips: [id] });
  }, c!.id);
  await page.keyboard.press("q");
  await expect(page.getByTestId("status")).toHaveText(/^Quantize · Stabs: 3 pieces, a set in tier 2\. ⌘Z undoes\.$/);
  const { clips, sets, undo } = await session(page);
  expect(undo).toBe("Quantize · Stabs");
  expect(sets).toEqual([{ id: expect.any(String), name: "Stabs", tier: 2, ids: clips.map((x) => x.id), effects: [] }]);
  // Each note's hit is on its eighth within a millisecond; nothing was stretched.
  const hits = [1.18, 1.76, 2.425].map((t) => Math.round(t * 48_000));
  const lines = [57_600, 86_400, 115_200].map((l) => BAR1 + l);
  clips.forEach((x, k) => {
    const at = x.start + (hits[k]! - x.sourceStart);
    expect(Math.abs(at - lines[k]!), `note ${k + 1}`).toBeLessThanOrEqual(48);
  });
  await page.keyboard.press("ControlOrMeta+z");
  expect((await session(page)).clips).toHaveLength(1);
});
