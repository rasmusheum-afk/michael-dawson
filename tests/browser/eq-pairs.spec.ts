import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The channel EQ's revision from the design chat (pp. 109–110, owner): complementary pairs from
// the New points row, a dynamic point with its live reading, room for a region, and the Sweep,
// driven with real pointer and key events.

type Band = { freq: number; gainDb: number; q: number; place?: string; dynamic?: { dir: string; thresholdDb: number; rangeDb: number } | null };

async function bands(page: Page, track = 0): Promise<Band[]> {
  return page.evaluate((k) => (window as unknown as { mdSession: { project: { tracks: { modules: { bands?: Band[] }[] }[] } } }).mdSession.project.tracks[k]!.modules[0]!.bands ?? [], track);
}
async function undoLabel(page: Page): Promise<string | null> {
  return page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);
}
async function sweep(page: Page): Promise<{ freq: number; mode: string } | undefined> {
  return page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number; mode: string } } }).mdSession.eqSweep);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Channel 1" }).click();
});

test("a Mid point is a pair: dragging its Side dot moves both, and it can be made dynamic", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.getByTestId("eq-view-mid").click();
  await expect(page.getByTestId("eq-view-mid")).toHaveAttribute("aria-checked", "true");
  const graph = page.getByTestId("eq-graph");
  const g = (await graph.boundingBox())!;
  await page.mouse.dblclick(g.x + g.width * 0.55, g.y + g.height * 0.3);
  let b = await bands(page);
  expect(b).toHaveLength(1);
  expect(b[0]!.place).toBe("mid");
  expect(b[0]!.gainDb).toBeGreaterThan(3);
  expect(await undoLabel(page)).toBe("EQ add Mid pair · Channel 1");
  await expect(graph).toHaveAttribute("aria-label", /Mid, Side opposite/);
  // The Side dot sits at the opposite gain; dragging it down raises the Mid.
  const ySide = g.y + g.height - (g.y + g.height * 0.3 - g.y);
  const x = g.x + g.width * 0.55;
  await page.mouse.move(x, ySide);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(x, ySide + i * 4);
  await page.mouse.up();
  const after = await bands(page);
  expect(after[0]!.gainDb).toBeGreaterThan(b[0]!.gainDb);
  expect(await undoLabel(page)).toBe("EQ point · Channel 1");
  // Acts on: Left with Right opposite.
  await page.getByTestId("eq-place").selectOption("left");
  b = await bands(page);
  expect(b[0]!.place).toBe("left");
  expect(await undoLabel(page)).toBe("EQ placement · Channel 1");
  // Dynamic, with its settings and its live reading.
  await page.getByTestId("eq-dynamic").click();
  b = await bands(page);
  expect(b[0]!.dynamic).toEqual({ dir: "louder", thresholdDb: -40, rangeDb: -4 });
  expect(await undoLabel(page)).toBe("EQ dynamic point · Channel 1");
  await expect(page.getByTestId("eq-dyn-now")).toHaveText(/now/);
  await page.getByRole("spinbutton", { name: "Range in dB" }).fill("-8");
  await page.getByRole("spinbutton", { name: "Range in dB" }).press("Enter");
  await expect(page.getByTestId("eq-dynamic")).toHaveText("Dynamic");
  expect((await bands(page))[0]!.dynamic!.rangeDb).toBe(-8);
  // Room for a region is view state: the graph says so, the project does not change.
  const before = await undoLabel(page);
  await page.getByTestId("eq-room").selectOption({ label: "Low-mid · 250 Hz to 500 Hz" });
  await expect(graph).toHaveAttribute("aria-label", /Low-mid given more room/);
  expect(await undoLabel(page)).toBe(before);
  await page.screenshot({ path: "test-results/eq-pairs.png" });
  expect(errors).toEqual([]);
});

test("the Sweep is heard without a point, moves by key, becomes a cut, and ends with the window", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.getByRole("button", { name: "Close EQ" }).click();
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(4, 2500) }]);
  await expect(page.getByTestId("channel-1")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Tone" }).click();
  await expect(page.getByTestId("eq-sweep-static")).toBeDisabled();
  await page.getByTestId("eq-sweep").click();
  await expect(page.getByTestId("eq-sweep")).toHaveAttribute("aria-pressed", "true");
  expect(await sweep(page)).toMatchObject({ freq: 2500, mode: "difference" });
  expect(await bands(page, 1)).toHaveLength(0);
  await expect(page.getByTestId("status")).toContainText("Sweep on");
  // The graph from the keyboard: Return adds a point at 1 kHz; Page Down picks it.
  await page.getByTestId("eq-graph").focus();
  await page.keyboard.press("Enter");
  expect(await bands(page, 1)).toHaveLength(1);
  await page.keyboard.press("ArrowUp");
  expect((await bands(page, 1))[0]!.gainDb).toBe(0.5);
  await page.keyboard.press("Delete");
  expect(await bands(page, 1)).toHaveLength(0);
  const slider = page.getByTestId("eq-sweep-freq");
  await slider.focus();
  for (let i = 0; i < 20; i++) await slider.press("ArrowRight");
  expect((await sweep(page))!.freq).toBeGreaterThan(2500);
  await page.getByTestId("eq-sweep-cut").click();
  expect((await sweep(page))!.mode).toBe("cut");
  // Play a moment with the sweep on: the mix renders through the imagined cut.
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  const f = (await sweep(page))!.freq;
  await page.getByTestId("eq-sweep-static").click();
  const b = await bands(page, 1);
  expect(b).toHaveLength(1);
  expect(b[0]!.gainDb).toBe(-9);
  expect(Math.abs(b[0]!.freq - f)).toBeLessThanOrEqual(1);
  expect(await undoLabel(page)).toMatch(/^EQ static cut at .* · Tone$/);
  await page.getByTestId("eq-sweep-dynamic").click();
  // The Graph EQ artifact's dynamic cut (owner's notes, 2026-12-10): ratio 3, knee 6 dB, 4 ms, 120 ms, RMS.
  expect((await bands(page, 1))[1]!.dynamic).toEqual({ dir: "louder", thresholdDb: -40, rangeDb: -9, ratio: 3, kneeDb: 6, attackMs: 4, releaseMs: 120, detect: "rms" });
  await page.getByRole("button", { name: "Close EQ" }).click();
  expect(await sweep(page)).toBeUndefined();
  expect(errors).toEqual([]);
});
