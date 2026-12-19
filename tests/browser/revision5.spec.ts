import { expect, test, type Page } from "@playwright/test";
import { BAR1, timeX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// The owner's list of 2026-12-19 (revision 5). Real pointer and key events; the session is only read.

type Clip = { id: string; start: number; length: number; sourceStart: number; fadeIn: number | null; fadeOut: number | null };
type W = { mdSession: { project: { rate: number; chords?: { start: number; length: number; symbol: string }[]; tracks: { clips: Clip[] }[] }; view: { pps: number; t0: number }; history: { undoLabel: string | null } } };
const sess = <T>(page: Page, f: (s: W["mdSession"]) => T) => page.evaluate(`(${f.toString()})(window.mdSession)`) as Promise<T>;

async function fresh(page: Page) {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
}

test("a bare clip edge trims in the fade band; the square inside it makes a fade (smart tool)", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Gtr");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const x0 = box.x + (await timeX(page, BAR1));
  const y = box.y + 108 + 10;
  // The edge itself, high in the clip: a trim, which keeps the audio in time.
  await page.mouse.move(x0 + 2, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/^Drag to trim/);
  await page.mouse.down();
  await page.mouse.move(x0 + 50, y, { steps: 6 });
  await page.mouse.up();
  let c = (await sess(page, (s) => s.project.tracks[0]!.clips[0]!))!;
  expect(c.start - BAR1).toBe(c.sourceStart);
  expect(c.start).toBeGreaterThan(BAR1);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Trim · Gtr");
  // The square 12 px inside the new edge: drag it in for a fade-in.
  const nx = box.x + (await timeX(page, c.start));
  await page.mouse.move(nx + 12, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/make or lengthen the fade/);
  await page.mouse.down();
  await page.mouse.move(nx + 80, y, { steps: 6 });
  await page.mouse.up();
  c = (await sess(page, (s) => s.project.tracks[0]!.clips[0]!))!;
  expect(c.fadeIn ?? 0).toBeGreaterThan(0.4 * 48_000);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Fade in · Gtr");
  await page.screenshot({ path: "test-results/r5-fade-handles.png" });
});

test("a chord block's end drags along the timeline, on the beat, as one step", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("lane-chords").click();
  const lane = (await page.getByRole("group", { name: /Chord lane/ }).boundingBox())!;
  await page.mouse.click(lane.x + (await timeX(page, BAR1)) + 5, lane.y + lane.height / 2);
  await page.getByTestId("chord-input").fill("C Am");
  await page.keyboard.press("Enter");
  await expect.poll(() => sess(page, (s) => (s.project.chords ?? []).length)).toBe(2);
  const b = (await page.getByTestId("chord-0").boundingBox())!;
  const pps = await sess(page, (s) => s.view.pps);
  // 4 bars at 100 bpm in 4/4: one bar is 2.4 s. Drag C's end one more bar.
  await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 2 + 2.4 * pps, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  const ch = await sess(page, (s) => (s.project.chords ?? []).map((c) => [c.symbol, c.start, c.length]));
  expect(ch[0]).toEqual(["C", BAR1, 2 * 2.4 * 48_000]);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Chord end · C");
  // The start of C dragged a beat later.
  const b2 = (await page.getByTestId("chord-0").boundingBox())!;
  await page.mouse.move(b2.x + 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + 2 + 0.6 * pps, b2.y + b2.height / 2, { steps: 8 });
  await page.mouse.up();
  const c0 = await sess(page, (s) => (s.project.chords ?? [])[0]!);
  expect(c0.start).toBe(BAR1 + 0.6 * 48_000);
});
