import { expect, test, type Page } from "@playwright/test";
import { chordWav } from "./support/wav.ts";

// Phase 4, Magic crossfade (docs/spec/rooms/deck.md; draft pp. 28–30), with real pointer and key
// events and the engine running in the page: two takes of a held A chord, the second 16 cents
// sharp, joined with ⌥X; the steps card; undo; and a pair with no shared note refused.

type C = { id: string; name: string; start: number; length: number; sourceStart: number; source: string; joinNext: string | null; fadeInOffset: number; magic: { cents: number; steps: { blend: boolean } } | null };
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
  const y = box.y + 24 + 84 + 14; // ruler, the six slim lanes, then the upper half of the first channel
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
  // The Clip Desk artifact's toast: which channel, the shared note, the glide and the signed slide.
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade done on Take 1: shared note A2, each take glides [7-8]\.\d cents to meet, latter take (\d+\.\d ms (earlier|later)|not slid)\. ⌘Z undoes\.$/);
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
  // Stop the result playing (Esc races the playback's end: once it has ended Esc drops the selection).
  await page.evaluate(() => { const s = (window as unknown as { mdSession: { playing: boolean; stop(): void } }).mdSession; if (s.playing) s.stop(); });

  // ✦ How it worked: the steps card, under the strip (p. 22), in the artifact's words; switching
  // Crossfade off is one step and says what it does.
  await page.getByTestId("context-strip").getByText("✦ How it worked").click();
  await expect(page.getByTestId("mxf-card")).toBeVisible();
  const strip = (await page.getByTestId("context-strip").boundingBox())!;
  const card = (await page.getByTestId("mxf-card").boundingBox())!;
  expect(card.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  expect(card.y).toBeLessThanOrEqual(strip.y + strip.height + 8);
  expect(card.x).toBeLessThan(strip.x + strip.width / 2);
  expect(card.x + card.width).toBeGreaterThan(strip.x + strip.width / 2);
  await expect(page.getByTestId("context-strip").getByText("Hide steps")).toBeVisible();
  await expect(page.getByTestId("mxf-card")).toContainText("Magic crossfade: join two takes so the seam disappears");
  await expect(page.getByTestId("mxf-where")).toHaveText(/^Area: Take 1, \d+\.\d\+? → \d+\.\d\+? \(0\.60 s\)$/);
  await expect(page.getByTestId("mxf-line-pitch")).toContainText(/The latter clip is 1[5-7]\.\d cents sharp against it\. Each clip moves half of that/);
  await expect(page.getByTestId("mxf-card")).toContainText("Shared notes: A2");
  await expect(page.getByTestId("mxf-line-phase")).toContainText(/^Latter clip (\d+\.\d\d ms (earlier|later)|not slid), so its waves rise and fall with the former's in the lock region/);
  await expect(page.getByTestId("mxf-note-chip")).toHaveText("✦ A2");
  // The owner's MXF notes: the card shows what the re-measure found.
  await expect(page.getByTestId("mxf-proof")).toContainText(/pitch left \d+\.\d\d cents \(within 0\.5\) · phase left \d+° \(within 10°\) · match \d+ %/);
  await page.getByTestId("mxf-step-blend").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Magic: fade off");
  await expect(page.getByTestId("mxf-line-blend")).toContainText("hard cut at the join");
  await page.getByTestId("mxf-cap").fill("2");
  await page.getByTestId("mxf-cap").press("Enter");
  await expect.poll(async () => (await state(page)).undo).toBe("Magic: phase cap");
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
  // The refusal's toast stays about six seconds (p. 29), longer than the usual four.
  await page.waitForTimeout(4_800);
  await expect(page.getByTestId("toast")).toContainText("No shared note.");
  const after = await state(page);
  expect(after.clips).toEqual(before.clips);
  expect(after.undo).toBe("Lay out the takes");
});

test("the steps chip reads Hide steps while its card is open and closes it; Esc closes it too", async ({ page }) => {
  await twoTakes(page, A_CHORD, 16);
  await highlight(page, 1.2, 1.8);
  await page.keyboard.press("Alt+x");
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade done on Take 1:/);
  const strip = page.getByTestId("context-strip");
  await strip.getByText("✦ How it worked").click();
  await expect(page.getByTestId("mxf-card")).toBeVisible();
  await strip.getByText("Hide steps").click();
  await expect(page.getByTestId("mxf-card")).toHaveCount(0);
  await expect(strip.getByText("✦ How it worked")).toBeVisible();
  await strip.getByText("✦ How it worked").click();
  await expect(page.getByTestId("mxf-step-pitch")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mxf-card")).toHaveCount(0);
  // The focus goes back to the chip, and Return presses it (Space only plays, version 8).
  const how = strip.getByRole("button", { name: "✦ How it worked" });
  await expect(how).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mxf-card")).toBeVisible();
  await expect(strip.getByRole("button", { name: "Hide steps" })).toHaveAttribute("aria-pressed", "true");
});

/** Pixels of the Deck's canvas between two times on the first channel that are close to a colour. */
async function countNear(page: Page, from: number, to: number, rgb: readonly [number, number, number]) {
  const { view, rate } = await state(page);
  const x = (t: number) => (((t + 4.8) * rate - view.t0) / rate) * view.pps;
  return page.evaluate(({ x0, x1, rgb }) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="deck-canvas"]')!;
    const k = c.width / c.getBoundingClientRect().width;
    const d = c.getContext("2d")!.getImageData(Math.round(x0 * k), Math.round(108 * k), Math.round((x1 - x0) * k), Math.round(66 * k)).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - rgb[0]) + Math.abs(d[i + 1]! - rgb[1]) + Math.abs(d[i + 2]! - rgb[2]) < 60) n++;
    return n;
  }, { x0: x(from), x1: x(to), rgb });
}

test("a magic crossfade glitters with sparks for 1.5 s; under reduced motion only its outline fades", async ({ page }) => {
  await twoTakes(page, A_CHORD, 16);
  await highlight(page, 1.2, 1.8);
  await page.keyboard.press("Alt+x");
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade done on Take 1:/);
  // Amber sparks inside the purple magic clip (its own edges and the takes beside it left out).
  const AMBER = [242, 184, 75] as const;
  const sparks = () => countNear(page, 1.24, 1.76, AMBER);
  await page.waitForTimeout(450);
  const during = await sparks();
  expect(during).toBeGreaterThan(15);
  await page.waitForTimeout(1500);
  expect(await sparks()).toBeLessThan(3);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).undo).toBe("Lay out the takes");
  await highlight(page, 1.2, 1.8);
  await page.keyboard.press("Alt+x");
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade done on Take 1:/);
  await page.waitForTimeout(450);
  expect(await sparks()).toBeLessThan(3);
});

/** Drag the left edge of the second take (at the seam, 1.5 s) to `to` seconds: a trim. */
async function trimSecondStart(page: Page, to: number) {
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const { view, rate } = await state(page);
  const x = (t: number) => box.x + (((t + 4.8) * rate - view.t0) / rate) * view.pps;
  const y = box.y + 24 + 84 + 32; // between the fade handles at the top and the crossfade zone at the bottom
  await page.mouse.move(x(1.5) + 2, y);
  await page.mouse.down();
  await page.mouse.move(x((1.5 + to) / 2), y, { steps: 4 });
  await page.mouse.move(x(to), y, { steps: 4 });
  await page.mouse.up();
}

test("a trim over the neighbour covers it and makes no crossfade; the crossfade zone makes one from either side, and ✦ Magic joins it", async ({ page }) => {
  await twoTakes(page, A_CHORD, 16);
  const S = async (sec: number) => Math.round((sec + 4.8) * (await state(page)).rate);
  // Crossfades come from the crossfade pointer alone (owner's notes, 2026-12-21).
  await trimSecondStart(page, 1.2);
  await expect(page.getByTestId("status")).toHaveText("Trim · Take 2. ⌘Z undoes.");
  await expect(page.getByRole("toolbar", { name: "How should they meet?" })).toHaveCount(0);
  let [a, b] = (await state(page)).clips;
  expect(b!.start).toBe(await S(1.2));
  expect(a!.start + a!.length).toBe(b!.start);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).undo).toBe("Lay out the takes");

  // The seam at 1.5 s, dragged to the left by 300 ms: the second clip starts earlier.
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const { view, rate } = await state(page);
  const x = (t: number) => box.x + (((t + 4.8) * rate - view.t0) / rate) * view.pps;
  const y = box.y + 24 + 84 + 66 - 3 - 8;
  const pull = async (from: number, to: number) => {
    await page.mouse.move(x(from), y);
    await page.mouse.down();
    await page.mouse.move(x((from + to) / 2), y, { steps: 4 });
    await page.mouse.move(x(to), y, { steps: 4 });
    await page.mouse.up();
  };
  await pull(1.5, 1.2);
  [a, b] = (await state(page)).clips;
  expect(Math.abs(b!.start - (await S(1.2)))).toBeLessThan(0.02 * rate);
  expect(a!.start + a!.length).toBe(await S(1.5));
  // Its right edge pulls the other way: the first clip ends later, the second stays.
  const left = b!.start;
  await pull(1.5, 1.7);
  [a, b] = (await state(page)).clips;
  expect(b!.start).toBe(left);
  expect(Math.abs(a!.start + a!.length - (await S(1.7)))).toBeLessThan(0.02 * rate);
  // And back again, shorter.
  await pull(1.7, 1.5);
  [a, b] = (await state(page)).clips;
  expect(Math.abs(a!.start + a!.length - (await S(1.5)))).toBeLessThan(0.02 * rate);
  await expect(page.getByRole("toolbar", { name: "How should they meet?" })).toBeVisible();
  await page.getByRole("toolbar", { name: "How should they meet?" }).getByRole("button", { name: "Magic crossfade, ⌥X" }).click();
  await expect(page.getByTestId("status")).toHaveText(/^Magic crossfade done on Take 1: shared note A2, each take glides [7-8]\.\d cents to meet/);
  const s = await state(page);
  expect(s.undo).toBe("Magic crossfade");
  [a, b] = s.clips;
  const m = s.clips[1]!;
  expect(m.magic).not.toBeNull();
  expect(Math.abs(m.start - (await S(0.85)))).toBeLessThan(0.02 * rate);
  expect(Math.abs(m.start + m.length - (await S(1.85)))).toBeLessThan(0.02 * rate);
  expect(a!.start + a!.length).toBe(m.start);
});

test("a crossfade dragged at a seam offers the same chip; Edge to edge closes it; any other change hides it", async ({ page }) => {
  await twoTakes(page, A_CHORD, 16);
  const S = async (sec: number) => Math.round((sec + 4.8) * (await state(page)).rate);
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const { view, rate } = await state(page);
  const x = (t: number) => box.x + (((t + 4.8) * rate - view.t0) / rate) * view.pps;
  const y = box.y + 24 + 84 + 66 - 3 - 8; // the bottom of the seam: the crossfade zone
  await page.mouse.move(x(1.5), y);
  await page.mouse.down();
  await page.mouse.move(x(1.55), y, { steps: 3 });
  await page.mouse.move(x(1.6), y, { steps: 3 });
  await page.mouse.up();
  const strip = page.getByRole("toolbar", { name: "How should they meet?" });
  await expect(strip).toBeVisible();
  await expect(strip.getByRole("button", { name: /^Crossfade \d+ ms$/ })).toHaveAttribute("aria-pressed", "true");
  await strip.getByRole("button", { name: "Edge to edge" }).click();
  const [a, b] = (await state(page)).clips;
  expect(a!.start + a!.length).toBe(b!.start);
  expect(b!.start).toBeGreaterThanOrEqual(await S(1.5));
  expect(b!.start).toBeLessThanOrEqual(await S(1.61));

  // Offered again, then a click elsewhere: the chip goes and nothing changes.
  await page.mouse.move(x(1.5), y);
  await page.mouse.down();
  await page.mouse.move(x(1.6), y, { steps: 4 });
  await page.mouse.up();
  await expect(strip).toBeVisible();
  const before = await state(page);
  await page.mouse.click(x(0.5), box.y + 24 + 84 + 14);
  await expect(strip).toHaveCount(0);
  expect((await state(page)).clips).toEqual(before.clips);
});
