import { expect, test, type Page } from "@playwright/test";
import { chordWav } from "./support/wav.ts";

// Phase 4, Magic crossfade (docs/spec/rooms/deck.md; draft pp. 28–30), with real pointer and key
// events and the engine running in the page: two takes of a held A chord, the second 16 cents
// sharp, joined with ⌥X; the steps card; undo; and a pair with no shared note refused.

type C = { id: string; name: string; start: number; length: number; sourceStart: number; source: string; joinNext: string | null; magic: { cents: number; steps: { blend: boolean } } | null };
type W = { mdSession: { project: { rate: number; tracks: { clips: C[] }[] }; view: { t0: number; pps: number }; history: { undoLabel: string | null }; shake: unknown } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { clips: s.project.tracks[0]?.clips ?? [], undo: s.history.undoLabel, view: { t0: s.view.t0, pps: s.view.pps }, rate: s.project.rate, shake: s.shake };
});

const A_CHORD = [110, 165, 220, 277.18];
const B_CHORD = [123.47, 155.56, 185, 246.94];

/** Two takes on the first channel meeting 1.5 s into the song (bar 1 is at 4.8 s): Take 1's first
 *  1.5 s, then Take 2 from 1.5 s. Times below are from bar 1. */
async function twoTakes(page: Page, second: readonly number[], cents: number) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Take 1.wav", mimeType: "audio/wav", buffer: chordWav(3, A_CHORD) }]);
  await expect.poll(async () => (await state(page)).clips.length).toBe(1);
  await page.getByTestId("import-input").setInputFiles([{ name: "Take 2.wav", mimeType: "audio/wav", buffer: chordWav(3, second, cents) }]);
  await expect.poll(async () => (await state(page)).undo).toBe("Import · Take 2.wav");
  // Laying the takes out is not what is tested here: one step that puts them end to end.
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { edit(l: string, f: (p: any) => any): string | null } }).mdSession;
    s.edit("Lay out the takes", (p) => {
      const half = p.rate * 1.5;
      const a = { ...p.tracks[0].clips[0], length: half };
      const b = { ...p.tracks[1].clips[0], start: a.start + half, sourceStart: half, length: half };
      return { ok: true, project: { ...p, tracks: [{ ...p.tracks[0], clips: [a, b] }, { ...p.tracks[1], clips: [] }] } };
    });
  });
  await expect.poll(async () => (await state(page)).clips.length).toBe(2);
}

/** Drag across the first channel's upper half from `from` to `to` seconds: an area. */
async function highlight(page: Page, from: number, to: number) {
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const { view, rate } = await state(page);
  const x = (t: number) => box.x + (((t + 4.8) * rate - view.t0) / rate) * view.pps;
  const y = box.y + 24 + 34 + 14; // ruler, tempo lane, then the upper half of the first channel
  await page.mouse.move(x(from), y);
  await page.mouse.down();
  await page.mouse.move(x((from + to) / 2), y, { steps: 4 });
  await page.mouse.move(x(to), y, { steps: 4 });
  await page.mouse.up();
}

test("⌥X joins two takes 16 cents apart into three clips that meet exactly; the steps card re-renders; ⌘Z undoes", async ({ page }) => {
  await twoTakes(page, A_CHORD, 16);
  const before = (await state(page)).clips;
  await highlight(page, 1.2, 1.8);
  await expect(page.getByTestId("context-strip").getByText("Magic crossfade")).toBeVisible();
  await page.keyboard.press("Alt+x");
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade: shared note A2, pitch glides 1[5-7]\.\d cents over \d+ ms, phase \d+\.\d ms\. ⌘Z undoes\.$/);
  const s = await state(page);
  expect(s.undo).toBe("Magic crossfade");
  const [a, m, b] = s.clips;
  expect(s.clips.length).toBe(3);
  expect(a!.start + a!.length).toBe(m!.start);
  expect(m!.start + m!.length).toBe(b!.start);
  expect(a!.joinNext).toBe(m!.id);
  expect(m!.joinNext).toBe(b!.id);
  expect(m!.source).toBe(`mxf:${m!.id}`);
  expect(Math.abs(m!.magic!.cents - 16)).toBeLessThanOrEqual(0.5);
  await page.keyboard.press("Escape");

  // ✦ How it worked: the steps card; switching Crossfade off is one step and says what it does.
  await page.getByTestId("context-strip").getByText("✦ How it worked").click();
  await expect(page.getByTestId("mxf-card")).toBeVisible();
  await expect(page.getByTestId("mxf-line-pitch")).toContainText("cents apart on A2");
  await page.getByTestId("mxf-step-blend").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Magic crossfade · crossfade off");
  await expect(page.getByTestId("mxf-line-blend")).toContainText("hard switch");
  await page.getByTestId("mxf-cap").fill("2");
  await page.getByTestId("mxf-cap").press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Magic crossfade · phase cap 2 ms");
  await page.keyboard.press("Escape");

  // Three undos: the cap, the switch, the join. The takes are back as they were.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).undo).toBe("Lay out the takes");
  expect((await state(page)).clips).toEqual(before);
  await expect(page.getByTestId("mxf-card")).toHaveCount(0);
});

test("⌥X refuses two takes with no shared note, names their chords and changes nothing", async ({ page }) => {
  await twoTakes(page, B_CHORD, 0);
  const before = await state(page);
  await highlight(page, 1.2, 1.8);
  await page.keyboard.press("Alt+x");
  await expect(page.getByTestId("status")).toHaveText(/^No shared note\. The first clip ends on .*A2.* and the second starts on .*B2.*\.$/);
  expect((await state(page)).shake).not.toBeNull();
  const after = await state(page);
  expect(after.clips).toEqual(before.clips);
  expect(after.undo).toBe("Lay out the takes");
});
