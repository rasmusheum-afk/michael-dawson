import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The channel EQ's pairs and dynamics after the owner's Graph EQ artifact (owner's notes,
// 2026-12-10): a Mid point from the Mid view is a Mid / Side pair whose two dots move together,
// its Placement turns it into a Left / Right pair, Dynamic gives it the artifact's dynamics, and
// the Sweep is heard without a point until a button makes it a cut, driven with real pointer and
// key events.

type Band = { freq: number; gainDb: number; q: number; on: boolean; place?: string; dynamic?: { dir: string; thresholdDb: number; rangeDb: number; ratio?: number; kneeDb?: number; attackMs?: number; releaseMs?: number; detect?: string } | null };

async function bands(page: Page, track = 0): Promise<Band[]> {
  return page.evaluate((k) => (window as unknown as { mdSession: { project: { tracks: { modules: { bands?: Band[] }[] }[] } } }).mdSession.project.tracks[k]!.modules[0]!.bands ?? [], track);
}
async function undoLabel(page: Page): Promise<string | null> {
  return page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);
}
async function sweep(page: Page): Promise<{ freq: number; mode: string } | undefined> {
  return page.evaluate(() => (window as unknown as { mdSession: { eqSweep?: { freq: number; mode: string } } }).mdSession.eqSweep);
}
/** Where a gain sits on the graph: the artifact's paddings (26 px above, 20 below), ±18 dB. */
const yOf = (g: { y: number; height: number }, db: number, range = 18) => g.y + 26 + ((range - db) / (2 * range)) * (g.height - 46);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Channel 1" }).click();
});

test("a Mid point is a pair: dragging its Side dot moves both; Placement and Dynamic as the artifact's", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.getByTestId("eq-view-mid").click();
  await expect(page.getByTestId("eq-view-mid")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("eq-view-stereo")).toHaveAttribute("aria-pressed", "false");
  const graph = page.getByTestId("eq-graph");
  const g = (await graph.boundingBox())!;
  const x = g.x + g.width * 0.55;
  await page.mouse.dblclick(x, g.y + g.height * 0.3);
  let b = await bands(page);
  expect(b).toHaveLength(1);
  expect(b[0]!.place).toBe("mid");
  expect(b[0]!.gainDb).toBeGreaterThan(3);
  expect(await undoLabel(page)).toBe("EQ add Mid / Side pair · Channel 1");
  await expect(page.getByTestId("eq-chip-0")).toHaveAttribute("aria-label", /on Mid, the opposite on Side/);
  // The Side dot sits at the opposite gain; dragging it down raises the Mid. A drag is one step.
  const ySide = yOf(g, -b[0]!.gainDb);
  await page.mouse.move(x, ySide);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(x, ySide + i * 4);
  await page.mouse.up();
  const after = await bands(page);
  expect(after[0]!.gainDb).toBeGreaterThan(b[0]!.gainDb);
  expect(after[0]!.freq).toBeCloseTo(b[0]!.freq, 0);
  expect(await undoLabel(page)).toBe("EQ point · Channel 1");
  // Placement: Left / Right keeps it a pair, led by Left.
  await page.getByTestId("eq-place-lr").click();
  b = await bands(page);
  expect(b[0]!.place).toBe("left");
  expect(await undoLabel(page)).toBe("EQ placement · Channel 1");
  await expect(page.getByTestId("eq-place-lr")).toHaveAttribute("aria-pressed", "true");
  // Dynamic: the artifact's dynamics; without audio the threshold stays at its default.
  await page.getByTestId("eq-dynamic").click();
  b = await bands(page);
  expect(b[0]!.dynamic).toEqual({ dir: "louder", thresholdDb: -40, rangeDb: -4, ratio: 3, kneeDb: 6, attackMs: 10, releaseMs: 120, detect: "peak" });
  expect(await undoLabel(page)).toBe("EQ dynamic on · Channel 1");
  await expect(page.getByTestId("eq-dynamic")).toHaveAttribute("aria-pressed", "true");
  // Range typed is one step and keeps its direction; Auto needs audio and says so.
  await page.getByTestId("eq-range-db").fill("8");
  await page.getByTestId("eq-range-db").press("Enter");
  await expect.poll(async () => (await bands(page))[0]!.dynamic!.rangeDb).toBe(-8);
  expect(await undoLabel(page)).toBe("EQ range · Channel 1");
  await page.getByTestId("eq-auto").click();
  await expect(page.getByTestId("status")).toContainText("Auto needs audio on this channel to measure.");
  expect((await bands(page))[0]!.dynamic!.thresholdDb).toBe(-40);
  // The threshold on the meter from the keyboard: ↓ 2 dB, as one step when the hand rests.
  await page.getByTestId("eq-meter").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await bands(page))[0]!.dynamic!.thresholdDb).toBe(-42);
  await expect.poll(() => undoLabel(page)).toBe("EQ threshold · Channel 1");
  // More: attack typed.
  await page.getByTestId("eq-more").click();
  await expect(page.getByRole("dialog", { name: "More dynamics settings" })).toBeVisible();
  await page.getByTestId("eq-attack").fill("4");
  await page.getByTestId("eq-attack").press("Enter");
  await expect.poll(async () => (await bands(page))[0]!.dynamic!.attackMs).toBe(4);
  await page.getByTestId("eq-attack").press("Escape");
  await expect(page.getByRole("dialog", { name: "More dynamics settings" })).toHaveCount(0);
  // Dynamic off and on again remembers its settings.
  await page.getByTestId("eq-dynamic").click();
  expect((await bands(page))[0]!.dynamic ?? null).toBeNull();
  await page.getByTestId("eq-dynamic").click();
  expect((await bands(page))[0]!.dynamic).toMatchObject({ rangeDb: -8, attackMs: 4 });
  // Room for a region is view state: the graph says so, the project does not change.
  const before = await undoLabel(page);
  await page.getByTestId("eq-room").selectOption({ label: "Low-mid · 250 Hz to 500 Hz" });
  await expect(graph).toHaveAttribute("aria-label", /Low-mid given more room/);
  await expect(page.getByTestId("eq-region-2")).toHaveAttribute("aria-pressed", "true");
  expect(await undoLabel(page)).toBe(before);
  await page.screenshot({ path: "test-results/eq-pairs.png" });
  expect(errors).toEqual([]);
});

test("the Sweep is heard without a point, moves by key, becomes a cut as heard, and ends with the window", async ({ page }) => {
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
  // The artifact's buttons work with the sweep off too.
  await expect(page.getByTestId("eq-sweep-static")).toBeEnabled();
  await page.getByTestId("eq-sweep").click();
  await expect(page.getByTestId("eq-sweep")).toHaveAttribute("aria-pressed", "true");
  expect(await sweep(page)).toMatchObject({ freq: 2500, mode: "difference" });
  expect(await bands(page, 1)).toHaveLength(0);
  await expect(page.getByTestId("status")).toContainText("Sweep on");
  await expect(page.locator(".md-geq-gvw")).toHaveClass(/md-geq-amber/);
  await expect(page.getByTestId("eq-sweep-reading")).toContainText("stands out by");
  // The graph from the keyboard: Return adds a bell at 1 kHz, ↑ raises it, Delete removes it.
  await page.getByTestId("eq-graph").focus();
  await page.keyboard.press("Enter");
  expect(await bands(page, 1)).toHaveLength(1);
  const g0 = (await bands(page, 1))[0]!.gainDb;
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await bands(page, 1))[0]!.gainDb).toBe(g0 + 0.5);
  await page.keyboard.press("Delete");
  expect(await bands(page, 1)).toHaveLength(0);
  // The strip from the keyboard: → moves the sweep up by a twelfth of an octave.
  const strip = page.getByTestId("eq-sweep-strip");
  await strip.focus();
  for (let i = 0; i < 12; i++) await strip.press("ArrowRight");
  expect((await sweep(page))!.freq).toBeGreaterThan(4900);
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
  // Back on the tone, a dynamic cut takes the artifact's dynamics and the automatic threshold.
  await page.getByTestId("eq-sweep-freq").fill("2.5k");
  await page.getByTestId("eq-sweep-freq").press("Enter");
  await expect.poll(async () => (await sweep(page))!.freq).toBe(2500);
  await page.getByTestId("eq-sweep-dynamic").click();
  const d = (await bands(page, 1))[1]!.dynamic!;
  expect(d).toMatchObject({ dir: "louder", rangeDb: -9, ratio: 3, kneeDb: 6, attackMs: 4, releaseMs: 120, detect: "rms" });
  expect(d.thresholdDb).toBeGreaterThan(-40);
  expect(d.thresholdDb).toBeLessThanOrEqual(0);
  expect(await undoLabel(page)).toMatch(/^EQ dynamic cut at 2\.50 kHz · Tone$/);
  await page.getByRole("button", { name: "Close EQ" }).click();
  expect(await sweep(page)).toBeUndefined();
  expect(errors).toEqual([]);
});
