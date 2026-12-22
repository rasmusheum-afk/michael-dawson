import { clipX } from "./support/deck.ts";
import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// FX on a selection (owner's notes, 2026-12-09), with real key and pointer events: F on a
// highlighted area cuts it out and opens its FX; Reverse renders into the clip and the Deck draws
// the processed audio; the original is one ↑ or ↓ away; several clips become a set first.

type M = { kind: string };
type C = { id: string; start: number; length: number; sourceStart: number; effects: M[]; original?: boolean };
type S = { mdSession: { project: { sets: { id: string; ids: string[]; effects: M[]; original?: boolean }[]; tracks: { clips: C[] }[] }; view: { tier: number; selectedClips: string[] }; setView(v: unknown): void; history: { undoLabel: string | null }; peaks: Map<string, unknown>; fxHost: string | null } };
const R = 48_000;

function ramp(): Buffer {
  // A rising ramp of a tone: reversed, its loud end comes first.
  const x = new Float32Array(R * 2);
  for (let i = 0; i < x.length; i++) x[i] = (0.6 * i / x.length) * Math.sin((2 * Math.PI * 220 * i) / R);
  return monoWav(x, R);
}
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const clips = (page: Page, ti = 0) => page.evaluate((t) => (window as unknown as S).mdSession.project.tracks[t]?.clips ?? [], ti);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: ramp() }, { name: "Keys.wav", mimeType: "audio/wav", buffer: ramp() }]);
  await expect.poll(async () => (await clips(page, 1)).length).toBe(1);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
});

type K = { id: string; start: number; length: number; source: string; sourceStart: number; fadeIn: number | null; held?: { in?: number; out?: number } };
/** The clips a render put in: those cut from a file other than the channel's own first one. */
const rendered = (page: Page, ti = 0) => page.evaluate((t) => { const p = (window as unknown as { mdSession: { project: { pool: { id: string; name: string }[]; tracks: { clips: K[] }[] } } }).mdSession.project; return (p.tracks[t]?.clips ?? []).filter((c) => p.pool.find((s) => s.id === c.source)!.name.includes(" · ")); }, ti);

test("F on an area inside one clip, then Reverse: rendered in its place as a new clip; ↑ ↓ swap it with the original", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  // Highlight the middle of Gtr's clip by dragging across its upper half (the area zone).
  const y = box.y + 108 + 14;
  await page.mouse.move(box.x + (await clipX(page, 0, 0.2)), y);
  await page.mouse.down();
  await page.mouse.move(box.x + (await clipX(page, 0, 0.6)), y, { steps: 6 });
  await page.mouse.up();
  const area = await page.evaluate(() => (window as unknown as { mdSession: { view: { area: { from: number; to: number } } } }).mdSession.view.area);
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect(await undo(page)).toBe("Cut for FX");
  // Reverse has no settings: it renders at once, as one step.
  await page.getByTestId("fx-add-reverse").click();
  await expect.poll(() => undo(page), { timeout: 20_000 }).toBe("Render Reverse · Gtr");
  // A new clip sits over exactly the area; nothing says Reverse is on.
  const ks = await rendered(page);
  expect(ks.length).toBe(1);
  expect([ks[0]!.start, ks[0]!.start + ks[0]!.length]).toEqual([area.from, area.to]);
  expect((await clips(page)).every((c) => c.effects.length === 0)).toBe(true);
  await expect(page.getByTestId("status")).toContainText("Rendered Reverse into Gtr/Gtr · Reverse.wav");
  await expect(page.getByTestId("status")).toContainText("swaps the untreated audio back in");
  await expect(page.getByTestId("fx-card")).toBeHidden();
  // The new clip is selected: ↓ swaps the original in, ↑ the render again.
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await rendered(page)).length).toBe(0);
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rendered(page)).length).toBe(1);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "test-results/fx-selection.png" });
});

test("F on two clips makes them a set; Ø Polarity renders each channel's clip in its place", async ({ page }) => {
  const ids = [(await clips(page, 0))[0]!.id, (await clips(page, 1))[0]!.id];
  await page.evaluate((sel) => { const s = (window as unknown as S).mdSession; s.setView({ ...s.view, selectedClips: sel, tier: 1, area: null }); }, ids);
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect(await undo(page)).toBe("Make set");
  const set = await page.evaluate(() => (window as unknown as S).mdSession.project.sets[0]!);
  expect([...set.ids].sort()).toEqual([...ids].sort());
  await page.getByTestId("fx-add-polarity").click();
  await expect.poll(() => undo(page), { timeout: 20_000 }).toBe("Render Polarity · Set 1");
  expect((await rendered(page, 0)).length).toBe(1);
  expect((await rendered(page, 1)).length).toBe(1);
  // Each render holds its clip's own fades, so its edges are marked held and not faded again.
  const k = (await rendered(page, 0))[0]!;
  expect(k.held).toEqual({ in: k.sourceStart, out: k.sourceStart + k.length });
  // Nothing selected: F refuses in words and changes nothing.
  await page.evaluate(() => { const s = (window as unknown as S).mdSession; s.setView({ ...s.view, selectedClips: [], area: null }); });
  await page.keyboard.press("f");
  await expect(page.getByTestId("status")).toContainText("Select clips, a set or an area first");
});

test("an effect with settings is tried first: EQ opens its window, Discard takes it off, Render puts it in", async ({ page }) => {
  const id = (await clips(page, 0))[0]!.id;
  await page.evaluate((sel) => { const s = (window as unknown as S).mdSession; s.setView({ ...s.view, selectedClips: [sel], tier: 1, area: null }); }, id);
  await page.keyboard.press("f");
  await page.getByTestId("fx-add-eq").click();
  expect(await undo(page)).toBe("Add EQ · Gtr");
  const eqWin = page.getByRole("dialog", { name: "EQ, clip Gtr" });
  await expect(eqWin).toBeVisible();
  // One menu at a time (owner's notes, 2026-12-10): the card steps aside while the window is
  // open, and Render and Discard sit in the window's header.
  await expect(page.getByTestId("fx-card")).toBeHidden();
  await expect(eqWin.getByTestId("fx-render")).toBeVisible();
  // Other effects wait until this one is rendered or discarded.
  await expect(page.getByTestId("fx-add-reverb")).toHaveCount(0);
  await eqWin.getByTestId("fx-discard").click();
  expect(await undo(page)).toBe("Discard FX · Gtr");
  await expect(eqWin).toBeHidden();
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect((await clips(page))[0]!.effects).toEqual([]);
  await page.getByTestId("fx-add-eq").click();
  await expect(page.getByTestId("fx-autogain")).toBeChecked();
  await page.getByTestId("fx-render").click();
  await expect.poll(() => undo(page), { timeout: 20_000 }).toBe("Render EQ · Gtr");
  expect((await rendered(page)).length).toBe(1);
  expect((await clips(page))[0]!.effects).toEqual([]);
});
