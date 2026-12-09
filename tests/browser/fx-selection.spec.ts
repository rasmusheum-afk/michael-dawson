import { clipX } from "./support/deck.ts";
import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// FX on a selection (owner's notes, 2026-12-09), with real key and pointer events: F on a
// highlighted area cuts it out and opens its FX; Reverse renders into the clip and the Deck draws
// the processed audio; the original stays as a take; several clips become a set first.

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

test("F on an area inside one clip cuts it out; + Reverse renders into it; the original is a take", async ({ page }) => {
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  // Highlight the middle of Gtr's clip by dragging across its upper half (the area zone).
  const y = box.y + 58 + 14;
  await page.mouse.move(box.x + (await clipX(page, 0, 0.2)), y);
  await page.mouse.down();
  await page.mouse.move(box.x + (await clipX(page, 0, 0.6)), y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect(await undo(page)).toBe("Cut for FX");
  const cs = await clips(page);
  expect(cs.length).toBe(3);
  const mid = cs.find((c) => c.sourceStart > 0 && c.sourceStart + c.length < R * 2)!;
  expect(await page.evaluate(() => (window as unknown as S).mdSession.fxHost)).toBe(mid.id);

  await page.getByTestId("fx-add-reverse").click();
  expect(await undo(page)).toBe("Add Reverse · Gtr");
  expect((await clips(page)).find((c) => c.id === mid.id)!.effects.map((m) => m.kind)).toEqual(["reverse"]);
  // The processed audio is drawn in the clip: its peaks are made from the render.
  await expect.poll(() => page.evaluate((id) => (window as unknown as S).mdSession.peaks.has(`fx:${id}`), mid.id), { timeout: 20_000 }).toBe(true);
  await expect(page.getByTestId("fx-state")).toHaveText("up to date", { timeout: 20_000 });
  await page.screenshot({ path: "test-results/fx-reversed.png" });

  // The original is kept: Take switches to it and back, one step each.
  await page.getByTestId("fx-take-original").click();
  expect(await undo(page)).toBe("Original take · Gtr");
  expect((await clips(page)).find((c) => c.id === mid.id)!.original).toBe(true);
  await page.getByTestId("fx-take-fx").click();
  expect(await undo(page)).toBe("Take with FX · Gtr");
  // Its entry plays it forwards again.
  await page.getByTestId("fx-reverse").click();
  expect(await undo(page)).toBe("Forwards again · Gtr");
  // F closes the card.
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeHidden();
  await page.screenshot({ path: "test-results/fx-selection.png" });
});

test("F on two clips makes them a set first; the set's FX run on both; the strip's Take chip switches", async ({ page }) => {
  const ids = [(await clips(page, 0))[0]!.id, (await clips(page, 1))[0]!.id];
  await page.evaluate((sel) => { const s = (window as unknown as S).mdSession; s.setView({ ...s.view, selectedClips: sel, tier: 1, area: null }); }, ids);
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect(await undo(page)).toBe("Make set");
  const set = await page.evaluate(() => (window as unknown as S).mdSession.project.sets[0]!);
  expect([...set.ids].sort()).toEqual([...ids].sort());
  await page.getByTestId("fx-add-polarity").click();
  expect(await undo(page)).toBe("Flip polarity · Set 1");
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeHidden();
  const chip = page.getByTestId("context-strip").getByRole("button", { name: "Take: With FX" });
  await chip.click();
  expect(await undo(page)).toBe("Original take · Set 1");
  await expect(page.getByTestId("context-strip").getByRole("button", { name: "Take: Original" })).toBeVisible();
  // Nothing selected: F refuses in words and changes nothing.
  await page.evaluate(() => { const s = (window as unknown as S).mdSession; s.setView({ ...s.view, selectedClips: [], area: null }); });
  await page.keyboard.press("f");
  await expect(page.getByTestId("status")).toContainText("Select clips, a set or an area first");
});
