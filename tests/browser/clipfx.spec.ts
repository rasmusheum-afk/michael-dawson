import { expect, test, type Page } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// Phase 5, the clip layer (build prompt §13): the Effects chip on a clip and on a set, the same
// module windows as the Desk, the clip's cache with its reverb tail, and undo. Real pointer and
// key events; the engine runs in the page.

type C = { id: string; name: string; start: number; length: number; effects: { id: string; kind: string }[] };
type W = { mdSession: { project: { rate: number; tracks: { clips: C[] }[]; sets: { id: string; effects: unknown[] }[] }; history: { undoLabel: string | null }; audio: Map<string, { channels: { length: number }[] }>; view: object; setView(v: unknown): void } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const clips = s.project.tracks[0]?.clips ?? [];
  return { clips, undo: s.history.undoLabel, sets: s.project.sets, fx: Object.fromEntries(clips.map((c) => [c.id, s.audio.get(`fx:${c.id}`)?.channels[0]?.length ?? 0])) };
});
const select = (page: Page, ids: string[], tier = 1) => page.evaluate(([x, t]) => {
  const s = (window as unknown as W).mdSession;
  s.setView({ ...s.view, selectedClips: x, tier: t, area: null });
}, [ids, tier] as const);

test("the FX card tries one effect at a time on a clip; Reverb rings past the clip and renders with its tail; ⌘Z undoes", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(2, [0.1, 0.6, 1.1]) }]);
  await expect.poll(async () => (await state(page)).clips.length).toBe(1);
  const clip = (await state(page)).clips[0]!;
  await select(page, [clip.id]);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await expect(page.getByTestId("fx-card")).toContainText("Clip · Hits");
  await page.getByTestId("fx-add-eq").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add EQ · Hits");
  const eq = page.getByRole("dialog", { name: "EQ, clip Hits" });
  await expect(eq).toBeVisible();
  // While EQ is tried the other effects wait; Discard takes it off, one step, and its window goes.
  await expect(page.getByTestId("fx-add-reverb")).toHaveCount(0);
  await page.getByTestId("fx-discard").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Discard FX · Hits");
  await expect(eq).toHaveCount(0);
  await page.getByTestId("fx-add-reverb").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Reverb · Hits");
  const reverb = page.getByRole("dialog", { name: "Reverb, clip Hits" });
  await expect(reverb).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready");
  // While it is tried, the clip is heard from its cache: its audio plus the reverb's tail.
  const s = await state(page);
  expect(s.clips[0]!.effects.map((m) => m.kind)).toEqual(["reverb"]);
  expect(s.fx[clip.id]).toBeGreaterThan(clip.length);
  // A change in the window is one step, and the cache follows it.
  // (Reverb's window is the owner's Quad Reverb: a dial's ↓ is one step 300 ms after the last key.)
  await reverb.getByTestId("reverb-hall-decay").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await state(page)).undo).toBe("Hall decay · Reverb · Hits");
  await expect(page.getByTestId("context-strip").getByText("FX · 1")).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  const tried = (await state(page)).fx[clip.id]!;
  // Undo three times: the decay, the reverb, the discard (EQ is back); a fourth takes EQ off.
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await select(page, [clip.id]);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).clips[0]!.effects.map((m) => m.kind)).toEqual(["eq"]);
  await expect(reverb).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).clips[0]!.effects.length).toBe(0);
  // Redo brings back the reverb as it was tried; Render puts it in with its whole tail.
  for (let i = 0; i < 4; i++) await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await state(page)).clips[0]!.effects.map((m) => m.kind)).toEqual(["reverb"]);
  await select(page, [clip.id]);
  // The card may still be open from before; F opens it if not.
  if (!(await page.getByTestId("fx-card").isVisible())) await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-render").click();
  await expect.poll(async () => (await state(page)).undo, { timeout: 30_000 }).toBe("Render Reverb · Hits");
  const take = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { takes: { start: number; length: number }[] }[] } } }).mdSession.project.tracks[0]!.takes[0]!);
  expect([take.start, take.length]).toEqual([clip.start, tried]);
  expect((await state(page)).clips[0]!.effects).toEqual([]);
});

test("an effect on a set runs on every member with one setting", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hitsWav(2, [0.1, 0.6, 1.1]) }]);
  await expect.poll(async () => (await state(page)).clips.length).toBe(1);
  const id = (await state(page)).clips[0]!.id;
  // Cut it in two with an area, then make a set of both halves.
  await select(page, [id]);
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { edit(l: string, f: (p: any) => any): void; project: any } }).mdSession;
    const c = s.project.tracks[0].clips[0];
    const half = Math.round(c.length / 2);
    s.edit("Cut in two", (p) => {
      const a = { ...c, length: half };
      const b = { ...c, id: "c-b", start: c.start + half, sourceStart: c.sourceStart + half, length: c.length - half };
      return { ok: true, project: { ...p, tracks: [{ ...p.tracks[0], clips: [a, b] }] } };
    });
  });
  const ids = (await state(page)).clips.map((c) => c.id);
  await select(page, ids);
  await page.keyboard.press("ControlOrMeta+g");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await state(page)).sets.length).toBe(1);
  await select(page, ids, 2);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await expect(page.getByTestId("fx-card")).toContainText("Set ·");
  await page.getByTestId("fx-add-eq").click();
  await expect.poll(async () => (await state(page)).sets[0]!.effects.length).toBe(1);
  // The set's EQ runs wholesale: one cache on the first member covers both halves, and the
  // second member reads from it (rendered in the background).
  await expect.poll(async () => { const s = await state(page); const total = s.clips.reduce((n, c) => n + c.length, 0); return s.fx[s.clips[0]!.id] === total && s.fx[s.clips[1]!.id] === 0; }).toBe(true);
  expect((await state(page)).clips.every((c) => c.effects.length === 0)).toBe(true);
});
