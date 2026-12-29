// The Smart-rider's window (docs/spec/modules/smart-rider.md, "The fitted rider"): the gain curve over
// the waveform with its points added, moved, removed and reset by hand, the three dials, the loop, and
// Original and the difference.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

type Hand = { source: string; from: number; to: number; points: number[] };
type Fit = { level: number; depth: number; threshold: number; hand: Hand[] };
type View = { state: string; shape: Float32Array | null; net: Float32Array | null; level: Float32Array | null; points: number[]; stretches: { from: number; to: number; points: number[] }[]; from: number };
type W = { mdSession: { playing: boolean; view: { playhead: number }; loopRange: { from: number; to: number } | null; compAudition?: { mode: string }; fitView(id: string): View | null; onSeek(at: number): void; undo(): void; project: { rate: number; tracks: { id: string; modules: { kind: string; bypass: boolean; fit?: Fit; smart?: unknown }[] }[] }; history: { undoLabel: string | null } } };

/** Sung notes with harmonics and a slow vibrato, an "s" after each, a breath and a click between. */
function voice(seconds = 8): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * seconds);
  let s = 11;
  let last = 0;
  let ph = 0;
  let soft = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    soft += 0.3 * (noise - soft);
    const u = t % 1.4;
    const level = [0.3, 0.08, 0.2, 0.05, 0.25][Math.floor(t / 1.4) % 5]!;
    ph += (2 * Math.PI * 190 * (1 + 0.02 * Math.sin(2 * Math.PI * 5 * t))) / rate;
    let v = 0.0004 * noise;
    if (u < 0.6) for (let k = 1; k < 14; k++) v += (level * Math.sin(ph * k)) / k ** 1.2;
    if (u > 0.55 && u < 0.7) v += 0.16 * bright;
    if (u > 0.9 && u < 1.2) v += 0.07 * soft;
    if (u > 1.3 && u < 1.302) v += 0.2 * Math.sin(2 * Math.PI * 3_000 * t);
    x[i] = v;
  }
  return monoWav(x, rate);
}

const s = <T>(page: Page, f: (x: W["mdSession"]) => T) => page.evaluate(`(${f.toString()})(window.mdSession)`) as Promise<T>;
const fitOf = (page: Page) => s(page, (x) => x.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.fit!);
const label = (page: Page) => s(page, (x) => x.history.undoLabel);

async function openWindow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  return win;
}
const view = (page: Page) => s(page, (x) => {
  const v = x.fitView(x.project.tracks[0]!.id)!;
  return { points: [...v.points], stretches: v.stretches, from: v.from, state: v.state };
});
/** The gain at a second of the channel, dB. */
const gain = (page: Page, at: number) => page.evaluate((t) => {
  const x = (window as unknown as W).mdSession;
  return x.fitView(x.project.tracks[0]!.id)!.net![Math.round(t * 6_000) + 30]!;
}, at);
const box = async (win: Locator) => (await win.getByTestId("fit-stage").boundingBox())!;
/** Where a second of the 8 s channel and a gain in dB lie on the stage, the whole channel in view. */
const spot = (b: { x: number; y: number; width: number }, at: number, db: number) => ({ x: b.x + (at / 8) * b.width, y: b.y + ((12 - db) / 48) * 300 });
/** A point of the curve with room on both sides, and its place in the list. */
async function roomy(page: Page): Promise<{ i: number; at: number; db: number }> {
  const v = await view(page);
  let best = 1;
  let room = 0;
  for (let i = 1; i < v.points.length / 2 - 1; i++) {
    const r = Math.min(v.points[2 * i]! - v.points[2 * i - 2]!, v.points[2 * i + 2]! - v.points[2 * i]!);
    if (r > room) [room, best] = [r, i];
  }
  return { i: best, at: (v.points[2 * best]! - v.from) / 48_000, db: v.points[2 * best + 1]! / 100 };
}

test("nothing of the page is left but its dips: three dials, the curve, and no chains, flags, notes or saves", async ({ page }) => {
  const win = await openWindow(page);
  await expect(win.getByTestId("fit-state")).toHaveText(/^ready: [1-9]\d* dips$/);
  await expect(win.getByTestId("fit-stats")).toContainText(/Leveler −\d+\.\d dB to \+\d+\.\d dB.*\d+ dips, \d+\.\d% of the time.*deepest dip \d+\.\d dB/);
  await expect(win.getByRole("slider")).toHaveCount(3);
  for (const n of ["Leveler", "Depth", "Threshold"]) await expect(win.getByRole("slider", { name: n, exact: true })).toBeVisible();
  for (const gone of [/chain/i, /With rider/, /flag/i, /Notes for Claude/, /Save/, /−23 LUFS/, /trees/]) await expect(win.getByTestId("fitted")).not.toContainText(gone);
});

test("the dials: Leveler reads the channel again, Depth and Threshold act at once, and each is one step", async ({ page }) => {
  const win = await openWindow(page);
  const deepest = async () => Number(/deepest dip (\d+\.\d)/.exec(await win.getByTestId("fit-stats").innerText())![1]);
  const was = await deepest();
  await win.getByTestId("fit-depth").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await fitOf(page)).depth).toBeCloseTo(1.1, 9);
  expect(await label(page)).toBe("Depth · Smart-rider · Vox");
  await expect.poll(deepest).toBeCloseTo(was * 1.1, 0);
  await win.getByTestId("fit-threshold").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await fitOf(page)).threshold).toBe(1.5);
  // A dial under the hand is heard before it is let go, and is a step only then.
  const d = (await win.getByTestId("fit-depth").boundingBox())!;
  await page.mouse.move(d.x + d.width / 2, d.y + 40);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2, d.y + 240, { steps: 4 });
  await expect.poll(deepest).toBeLessThan(was * 0.6);
  expect((await fitOf(page)).depth).toBeCloseTo(1.1, 9);
  await page.mouse.up();
  expect((await fitOf(page)).depth).toBe(0.4);
  // The Leveler is heard while it turns too, with the dips it had; let go, the channel is read again.
  const l = (await win.getByTestId("fit-level").boundingBox())!;
  const top = () => s(page, (x) => Math.max(...x.fitView(x.project.tracks[0]!.id)!.level!, 0));
  expect(await top()).toBeGreaterThan(1);
  await page.mouse.move(l.x + l.width / 2, l.y + 40);
  await page.mouse.down();
  await page.mouse.move(l.x + l.width / 2, l.y + 240, { steps: 4 });
  await expect.poll(top).toBe(0);
  expect((await fitOf(page)).level).toBe(0.68);
  await page.mouse.up();
  expect((await fitOf(page)).level).toBe(0);
  expect(await label(page)).toBe("Leveler · Smart-rider · Vox");
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await win.getByTestId("fit-level").dblclick();
  expect((await fitOf(page)).level).toBe(0.68);
  // What was read before is there at once.
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 500 });
});

test("points: a click on the line adds one, a drag moves it, a right-click removes it, and a dial leaves it alone", async ({ page }) => {
  const win = await openWindow(page);
  const b = await box(win);
  const p0 = await roomy(page);
  const from = spot(b, p0.at, p0.db);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3, from.y - 40, { steps: 5 });
  expect((await fitOf(page)).hand).toEqual([]);
  await page.mouse.up();
  expect(await label(page)).toBe("Move a point · Gain curve · Vox");
  let f = await fitOf(page);
  expect(f.hand).toHaveLength(1);
  expect(f.hand[0]!.points[1]! / 100).toBeCloseTo(p0.db + (40 * 48) / 300, 0);
  const at = f.hand[0]!.points[0]! / 48_000;
  const set = f.hand[0]!.points[1]! / 100;
  expect(await gain(page, at)).toBeCloseTo(set, 1);
  // Any dial, all the way: what was set stays.
  await win.getByTestId("fit-depth").focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await fitOf(page)).depth).toBe(1.6);
  expect(await gain(page, at)).toBeCloseTo(set, 1);
  await win.getByTestId("fit-level").focus();
  await page.keyboard.press("End");
  await expect.poll(async () => (await fitOf(page)).level).toBe(1);
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  expect(await gain(page, at)).toBeCloseTo(set, 1);
  // A click on the line, halfway to the next point.
  const v = await view(page);
  const i = v.points.findIndex((x, k) => k % 2 === 0 && Math.abs((x - v.from) / 48_000 - at) < 1e-3);
  const half = ((v.points[i]! + v.points[i + 2]!) / 2 - v.from) / 48_000;
  const there = spot(b, half, await gain(page, half));
  await page.mouse.click(there.x, there.y);
  expect(await label(page)).toBe("Add a point · Gain curve · Vox");
  expect((await view(page)).points.length).toBe(v.points.length + 2);
  await page.mouse.click(there.x, there.y, { button: "right" });
  expect(await label(page)).toBe("Remove a point · Gain curve · Vox");
  expect((await view(page)).points.length).toBe(v.points.length);
  // Undo, step by step, and the reset.
  await page.keyboard.press("ControlOrMeta+z");
  expect((await view(page)).points.length).toBe(v.points.length + 2);
  await expect(win.getByTestId("fit-reset")).toHaveText("Reset all points");
  await win.getByTestId("fit-reset").click();
  f = await fitOf(page);
  expect(f.hand).toEqual([]);
  await expect(win.getByTestId("fit-reset")).toBeDisabled();
  // The button rests and keeps the focus: L is still the window's key.
  await page.keyboard.press("l");
  await expect(win.getByTestId("fit-loop")).toBeChecked();
});

test("a dip is taken whole from the lane below; several points move and go together; the keys do it all", async ({ page }) => {
  const win = await openWindow(page);
  const b = await box(win);
  const dip = await s(page, (x) => {
    const d = x.fitView(x.project.tracks[0]!.id)!.shape!;
    let best = [0, 0];
    for (let i = 0; i < d.length; i++) {
      if (!d[i]) continue;
      const a = i;
      while (d[i + 1]) i++;
      if (i - a > best[1]! - best[0]! && i - a < 200) best = [a, i];
    }
    return { from: best[0]! / 200, to: best[1]! / 200 };
  });
  const mid = (dip.from + dip.to) / 2;
  const was = await gain(page, mid);
  await page.mouse.click(b.x + (mid / 8) * b.width, b.y + 312);
  await expect(win.getByTestId("fit-reset")).toBeDisabled();
  await win.getByTestId("fit-stage").focus();
  await page.keyboard.press("ArrowUp");
  expect(await label(page)).toMatch(/^Move \d+ points · Gain curve · Vox$/);
  expect(await gain(page, mid)).toBeCloseTo(was + 1, 0);
  await page.keyboard.press("Delete");
  expect(await label(page)).toMatch(/^Remove \d+ points · Gain curve · Vox$/);
  expect(await gain(page, mid)).toBeGreaterThan(was + 2);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await fitOf(page)).hand).toEqual([]);
  // One at the playhead, by keys alone; then to its neighbour and back.
  await page.evaluate((t) => {
    const x = (window as unknown as W).mdSession;
    x.onSeek(x.fitView(x.project.tracks[0]!.id)!.from + Math.round(t * 48_000));
  }, 0.31);
  await page.keyboard.press("Enter");
  expect(await label(page)).toBe("Add a point · Gain curve · Vox");
  await expect(win.getByTestId("fit-stage")).toHaveAttribute("aria-label", /Point \d+ of \d+: .* dB at 0:00\.31\.$/);
  const g = await gain(page, 0.31);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  expect(await gain(page, 0.31)).toBeCloseTo(g - 1.1, 1);
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");
  await expect(win.getByTestId("fit-stage")).toHaveAttribute("aria-label", /at 0:00\.31\.$/);
  await page.keyboard.press("Delete");
  // Escape first lets the points go, then closes the window.
  await page.keyboard.press("PageDown");
  await page.keyboard.press("Escape");
  await expect(win).toBeVisible();
  // A drag beside the line takes what is in it, and moves it by the line.
  await page.mouse.move(b.x + b.width * 0.2, b.y + 290);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.5, b.y + 280, { steps: 4 });
  await page.mouse.up();
  await expect(win.getByTestId("fit-stage")).toHaveAttribute("aria-label", /\d+ points selected\.$/);
  await win.getByTestId("fit-stage").focus();
  await page.keyboard.press("ArrowDown");
  await expect(win.getByTestId("fit-reset")).toHaveText("Reset selected points");
  await win.getByTestId("fit-reset").click();
  // Only what was selected is given back: the line left by the point added and removed stays.
  expect((await fitOf(page)).hand).toHaveLength(1);
  await win.getByTestId("fit-reset").click();
  expect((await fitOf(page)).hand).toEqual([]);
});

test("the stage zooms, pans, seeks and loops; X, B and D switch what is heard, and end with the window", async ({ page }) => {
  const win = await openWindow(page);
  const b = await box(win);
  expect(b.height).toBe(408);
  const head = () => s(page, (x) => (x.view.playhead - x.fitView(x.project.tracks[0]!.id)!.from) / x.project.rate);
  await page.mouse.click(b.x + b.width / 2, b.y + 290);
  await expect.poll(head).toBeCloseTo(4, 1);
  await expect(win.locator(".md-fit-tip")).toHaveText(/^0:0[34]\.\d\d  [+−]?\d+\.\d dB$/);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(head).toBeCloseTo(3, 1);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(head).toBeGreaterThan(7.5);
  await page.mouse.move(b.x + b.width / 4, b.y + 60);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -200);
  await page.keyboard.press("l");
  await expect(win.getByTestId("fit-loop")).toBeChecked();
  await page.keyboard.press("Space");
  await expect.poll(() => s(page, (x) => x.playing)).toBe(true);
  await expect(win.getByTestId("fit-play")).toHaveText("Pause");
  const span = (await s(page, (x) => x.loopRange))!;
  expect((span.to - span.from) / 48_000).toBeLessThan(2);
  const heard = () => s(page, (x) => x.compAudition?.mode ?? null);
  await page.keyboard.press("x");
  expect(await heard()).toBe("original");
  await expect(win.getByTestId("fit-state")).toHaveText("Original");
  await page.keyboard.down("d");
  expect(await heard()).toBe("removed");
  await page.keyboard.up("d");
  expect(await heard()).toBe("original");
  await page.keyboard.press("x");
  expect(await heard()).toBeNull();
  await page.keyboard.down("b");
  expect(await heard()).toBe("original");
  await page.keyboard.up("b");
  expect(await heard()).toBeNull();
  // A drag along the lower lane moves the view, and the loop goes with it.
  await page.mouse.move(b.x + b.width / 2, b.y + 370);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 200, b.y + 370, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => s(page, (x) => x.loopRange?.from ?? 0)).toBeGreaterThan(span.from);
  await page.keyboard.press("f");
  await page.keyboard.press("x");
  await page.keyboard.press("Escape");
  await expect(win).toBeHidden();
  // What was looped plays on into the song, with the rider.
  await expect.poll(() => s(page, (x) => x.loopRange)).toBeNull();
  expect(await heard()).toBeNull();
});

test("the channel's first and last points, dragged past its ends, keep their gain; Escape lets a drag go", async ({ page }) => {
  const win = await openWindow(page);
  const b = await box(win);
  const v = await view(page);
  const n = v.points.length;
  for (const [i, dx] of [[0, -14], [n - 2, 14]] as const) {
    const at = spot(b, (v.points[i]! - v.from) / 48_000, v.points[i + 1]! / 100);
    const inside = at.x + (i ? -3 : 3);
    await page.mouse.move(inside, at.y);
    await page.mouse.down();
    await page.mouse.move(inside + dx, at.y - 50, { steps: 5 });
    await page.mouse.up();
    // At the end, the last place of the grid that plays: 8 samples before the point, on a steep line.
    expect(Math.abs((await gain(page, i ? 7.9998 : 0)) - (v.points[i + 1]! / 100 + 8))).toBeLessThan(1);
  }
  expect((await fitOf(page)).hand.map((h) => h.points.length)).toEqual([2, 2]);
  const p0 = await roomy(page);
  const from = spot(b, p0.at, p0.db);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 60, { steps: 4 });
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(win).toBeVisible();
  expect((await fitOf(page)).hand).toHaveLength(2);
});

test("an older Smart-rider switches in one step", async ({ page }) => {
  const win = await openWindow(page);
  await page.evaluate(() => {
    const x = (window as unknown as { mdSession: { edit(l: string, f: (q: { tracks: { modules: { kind: string }[] }[] }) => unknown): unknown } }).mdSession;
    x.edit("Older", (q) => ({ ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...r }: { fit?: unknown; kind: string }) => r)(m) : m)) })) } }));
  });
  await win.getByTestId("rider-new").click();
  expect(await label(page)).toMatch(/^Use the new Smart-rider · /);
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
});

test("every part of the window has a Guide entry that fits its card", async ({ page }) => {
  const win = await openWindow(page);
  await win.getByTestId("fit-stage").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const problems: string[] = [];
  for (const h of await win.locator(".md-fitted button, .md-fitted input, .md-fitted [tabindex], .md-fitted [data-guide], .md-fitted [role=slider]").elementHandles()) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent?.slice(0, 30) ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") problems.push(`${name} → ${entry || "nothing"}`);
    if (await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) problems.push(`${name}: ${entry} overflows its card`);
  }
  expect(problems).toEqual([]);
});
