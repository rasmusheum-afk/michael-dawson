import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: Space plays and only plays; a trackpad scrolls with two fingers and
// zooms with a pinch while a mouse wheel still zooms; a tap of A stays in the room.

type V = { t0: number; pps: number; y0?: number };
type W = { mdSession: { view: V; room: string; playing: boolean; windows: unknown[]; history: { undoLabel: string } } };
const st = (page: Page) => page.evaluate(() => { const s = (window as unknown as W).mdSession; return { v: s.view, room: s.room, playing: s.playing, undo: s.history.undoLabel, windows: s.windows.length }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function load(page: Page, n: number) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles(Array.from({ length: n }, (_, i) => ({ name: `Ch${i + 1}.wav`, mimeType: "audio/wav", buffer: sineWav(3, 220 + 30 * i) })));
  await expect(page.getByTestId(`channel-${n - 1}`)).toContainText(`Ch${n}`);
  await expect.poll(async () => (await st(page)).v.pps).toBeGreaterThan(0);
}

test("Space on a focused button in a window plays and stops, and never presses the button", async ({ page }) => {
  await load(page, 1);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Ch1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Ch1" }).click();
  await expect(page.getByTestId("eq-ab-B")).toBeVisible();
  const before = await st(page);
  // Focus a button in the open window (B of A|B), then press Space twice.
  await page.getByTestId("eq-ab-B").focus();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(false);
  const after = await st(page);
  expect(after.undo, "Space pressed no button").toBe(before.undo);
  expect(after.windows).toBe(before.windows);
});

test("a trackpad swipe scrolls the channels, a pinch zooms, a mouse wheel zooms", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await load(page, 10);
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + box.height / 2);
  const v0 = (await st(page)).v;
  // Small, fractional deltas: a trackpad's two-finger swipe down. The browser's driver can only
  // send a notched wheel, so the swipe is dispatched as the trackpad's own wheel events.
  await page.evaluate(async ({ x, y }) => {
    const c = document.querySelector('[data-testid="deck-canvas"]')!;
    for (let i = 0; i < 8; i++) {
      c.dispatchEvent(new WheelEvent("wheel", { deltaY: 7.5, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  }, { x: box.x + 300, y: box.y + box.height / 2 });
  await expect.poll(async () => (await st(page)).v.y0 ?? 0).toBeGreaterThan(0);
  expect((await st(page)).v.pps, "a swipe does not zoom").toBe(v0.pps);
  // A pinch arrives as Ctrl + wheel: it zooms.
  await page.waitForTimeout(300);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -40.5);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await st(page)).v.pps).toBeGreaterThan(v0.pps);
  // A notched mouse wheel, after a pause, zooms as before.
  await page.waitForTimeout(300);
  const v1 = (await st(page)).v;
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await st(page)).v.pps).toBeLessThan(v1.pps);
  expect((await st(page)).v.y0 ?? 0).toBe(v1.y0 ?? 0);
});

test("a tap of A stays in the room; @ goes to Automation", async ({ page }) => {
  await load(page, 1);
  await page.keyboard.press("a");
  await page.waitForTimeout(150);
  expect((await st(page)).room).toBe("deck");
  await page.keyboard.press("@");
  await page.keyboard.press("@");
  await expect.poll(async () => (await st(page)).room).toBe("automation");
});

test("hold A and click an EQ point: its gain lane is armed; riding it while playing keeps a pass as one step", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await load(page, 1);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Ch1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Ch1" }).click();
  await page.getByTestId("eq-presets").click();
  await page.getByTestId("eq-preset-warmer").click();
  await page.getByTestId("eq-chip-0").click();
  // Hold A and click the point's chip: Point 1 gain is armed.
  await page.keyboard.down("a");
  await page.getByTestId("eq-chip-0").click();
  await page.keyboard.up("a");
  const armed = () => page.evaluate(() => [...(window as unknown as { mdSession: { armed: Set<string> } }).mdSession.armed]);
  await expect.poll(armed).toEqual([expect.stringMatching(/:param:.+:band\.0\.gainDb$/)]);
  await expect(page.getByTestId("ride-mode")).toBeVisible();
  const steps0 = await page.evaluate(() => (window as unknown as { mdSession: { history: { entries: unknown[] } } }).mdSession.history.entries.length);
  // Play, move the point's gain from the keyboard on the graph, stop.
  await page.getByTestId("eq-chip-0").click();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(true);
  await page.waitForTimeout(300);
  const graph = page.getByRole("img", { name: /^Equaliser graph/ }).or(page.locator('[aria-label^="Equaliser graph"]')).first();
  await graph.focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(300);
  const mid = await page.evaluate(() => (window as unknown as { mdSession: { history: { entries: unknown[] } } }).mdSession.history.entries.length);
  expect(mid, "a ride makes no steps while it plays").toBe(steps0);
  await page.keyboard.press("Space");
  await expect(page.getByTestId("ride-strip")).toBeVisible();
  await page.getByTestId("ride-strip").getByRole("button", { name: "Keep" }).click();
  await expect.poll(async () => (await st(page)).undo).toMatch(/^Ride · EQ point 1 gain · Ch1/);
  const lane = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { lanes: { target: string; passes: unknown[][] }[] }[] } } }).mdSession.project.tracks[0]!.lanes.find((l) => l.target === "param"));
  expect(lane!.passes[0]!.length).toBeGreaterThan(1);
});

test("⇧-click links strips: a fader moves them all by the same dB, and mute mutes them all, each one step", async ({ page }) => {
  await load(page, 3);
  await page.getByRole("tab", { name: "Desk" }).click();
  const strips = page.locator(".md-strip[data-strip]");
  const db = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { gain: number; mute: boolean }[] } } }).mdSession.project.tracks.map((t) => ({ db: Math.round(20 * Math.log10(t.gain) * 10) / 10, mute: t.mute })));
  const before = await db();
  await strips.nth(0).locator(".md-head").click();
  await strips.nth(1).locator(".md-head").click({ modifiers: ["Shift"] });
  await expect(strips.nth(0)).toHaveAttribute("data-linked", "");
  await expect(strips.nth(1)).toHaveAttribute("data-linked", "");
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await db())[0]!.db - before[0]!.db).toBeCloseTo(1, 1);
  const after = await db();
  expect(after[1]!.db - before[1]!.db).toBeCloseTo(1, 1);
  expect(after[2]!.db).toBe(before[2]!.db);
  expect((await st(page)).undo).toMatch(/2 linked strips/);
  await page.keyboard.press("m");
  await expect.poll(async () => (await db()).map((x) => x.mute)).toEqual([true, true, false]);
});

test("Chorus and Delay go on a channel strip and open their windows; Bloom goes on an aux", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await load(page, 1);
  await page.getByRole("tab", { name: "Desk" }).click();
  for (const k of ["Delay", "Chorus"]) {
    await page.getByRole("button", { name: "Add module to Ch1" }).click();
    await page.getByRole("menuitem", { name: k, exact: true }).click();
    await expect.poll(async () => (await st(page)).undo).toBe(`Add ${k} · Ch1`);
    await page.getByRole("button", { name: `${k}, Ch1` }).click();
    await expect(page.getByRole("dialog", { name: new RegExp(`^${k}, channel`) })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  await page.getByRole("menuitem", { name: "Bloom", exact: true }).click();
  await expect.poll(async () => (await st(page)).undo).toBe("Add Bloom · Aux 1");
  await page.getByRole("button", { name: "Bloom, Aux 1" }).click();
  await expect(page.getByRole("dialog", { name: /^Bloom, aux/ })).toBeVisible();
  await page.screenshot({ path: "test-results/v8-bloom-aux.png" });
  expect(errors).toEqual([]);
});
