import { expect, test, type Locator, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Edge cases for the window of a Bloom from before Loom B (docs/spec/modules/bloom.md; draft
// pp. 56–61), with real pointer and key events. Such a Bloom is made as a file saved before format
// 29 holds it, by one edit that takes its Loom B settings off; otherwise the store is only read
// (the clip selection, view state, is set as in bloom.spec).

const RATE = 48_000;
type Mod = { kind: string; partials: number; zoneOffset: number; zoneKey: number; zone: string; q: number; weight: number; pedal: string; mix: number };
type W = { mdSession: { project: { tracks: { clips: { id: string; start: number; length: number; effects: Mod[] }[] }[] }; history: { undoLabel: string | null; entries: unknown[] }; view: Record<string, unknown>; setView(v: unknown): void } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "bloom") ?? null;
  return { id: c?.id ?? "", start: c?.start ?? null, undo: s.history.undoLabel, n: s.history.entries.length, m, view: JSON.stringify(s.view) };
});

async function open(page: Page): Promise<{ win: Locator; strip: Locator }> {
  await page.goto("/");
  const x = new Float32Array(2 * RATE);
  for (let i = 0; i < RATE; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 327.03 * i) / RATE);
  await page.getByTestId("import-input").setInputFiles([{ name: "Third.wav", mimeType: "audio/wav", buffer: monoWav(x, RATE) }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  await page.getByTestId("chords-toggle").click();
  await page.getByTestId("chord-type").click();
  await page.getByTestId("chord-input").fill("C C");
  await page.keyboard.press("Enter");
  const { id } = await state(page);
  await page.evaluate((c) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [c], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-bloom").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Bloom · Third");
  // As saved before Loom B: no Loom B settings.
  await page.evaluate(() => {
    type P = { tracks: { clips: { effects: Record<string, unknown>[] }[] }[] };
    (window as unknown as { mdSession: { edit(label: string, f: (p: P) => unknown): void } }).mdSession.edit("Bloom from before Loom B", (p) => ({ ok: true, project: { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map(({ loom: _l, ...m }) => m) })) })) } }));
  });
  await expect.poll(async () => (await state(page)).undo).toBe("Bloom from before Loom B");
  const win = page.getByRole("dialog", { name: "Bloom, clip Third" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("bloom-old")).toBeVisible();
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("data-state", "rendered", { timeout: 20_000 });
  return { win, strip: win.getByTestId("bloom-zone") };
}

// The strip's drawing (BloomBody.tsx): 640 wide, keys 21–108 across 12..628.
const keyX = (b: { x: number; width: number }, k: number) => b.x + ((12 + ((k - 20.5) / 88) * 616) / 640) * b.width;

const focused = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  return e ? (e.getAttribute("aria-label") ?? (e.tagName === "BUTTON" ? e.textContent : null) ?? e.getAttribute("data-testid") ?? e.tagName).trim() : "";
});

test("bloom tab order: Mix, zone and pedal radios, graph, strip, four dials, Strings, A4", async ({ page }) => {
  const { win } = await open(page);
  await win.getByLabel("Mix in %").focus();
  const seen = [await focused(page)];
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press("Tab");
    const f = await focused(page);
    seen.push(f.startsWith("Chords ") ? "bloom-graph" : f);
  }
  // Each radio group is one stop (the chosen option); arrows move within it.
  const want = ["Mix in %", "Melody", "Follow chords", "bloom-graph", "Zone", "Partials", "Weight in %", "Q", "Decay in s", "Strings that can ring", "A4 tuning in Hz"];
  const idx = want.map((w) => seen.indexOf(w));
  for (const [i, w] of want.entries()) expect.soft(idx[i], `${w} reached by Tab`).toBeGreaterThanOrEqual(0);
  const found = idx.filter((i) => i >= 0);
  expect.soft(found, "in order").toEqual([...found].sort((a, b) => a - b));
});

test("bloom strip: drag is one step, click moves, wheel changes Q, double-click resets", async ({ page }) => {
  const { win, strip } = await open(page);
  const b = (await strip.boundingBox())!;
  const y = b.y + b.height - 10;
  // Drag from C4 (offset 0) to C5 in many moves: one step.
  let s0 = await state(page);
  await page.mouse.move(keyX(b, 60), y);
  await page.mouse.down();
  for (let k = 60; k <= 72; k++) await page.mouse.move(keyX(b, k), y, { steps: 2 });
  await expect(strip).toHaveAttribute("aria-valuenow", "72");
  expect.soft((await state(page)).n, "nothing recorded mid-drag").toBe(s0.n);
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).m?.zoneOffset).toBe(12);
  let s1 = await state(page);
  expect(s1.n - s0.n, "a drag is one step").toBe(1);
  expect(s1.undo).toBe("Bloom zone · Third");
  // A click alone does not move it (so a double-click is one step).
  await page.mouse.click(keyX(b, 50), y);
  await page.waitForTimeout(200);
  expect((await state(page)).m?.zoneOffset).toBe(12);
  expect((await state(page)).n - s1.n).toBe(0);
  // Wheel: Q up.
  s0 = await state(page);
  await page.mouse.move(keyX(b, 60), y);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await state(page)).m?.q).toBeGreaterThan(s0.m!.q);
  expect((await state(page)).undo).toBe("Bloom Q · Third");
  const s2 = await state(page);
  expect(s2.n - s0.n, "a run of wheel ticks is one step").toBe(1);
  // Double-click resets zone, Q and Weight.
  s0 = await state(page);
  await page.mouse.dblclick(keyX(b, 80), y);
  await expect.poll(async () => (await state(page)).undo).toBe("Reset Bloom zone · Third");
  s1 = await state(page);
  expect(s1.m!.zoneOffset).toBe(0);
  expect(s1.m!.q).toBe(1.5);
  expect(s1.m!.weight).toBe(1);
  expect.soft(s1.n - s0.n, "double-click is one step (not a click move plus a reset)").toBe(1);
  await page.screenshot({ path: "test-results/bloom-edges-strip.png" });
});

test("bloom strip keys stay in the window; Fixed changes what the strip sets; B is not Bloom's", async ({ page }) => {
  const { win, strip } = await open(page);
  await strip.focus();
  const s0 = await state(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await state(page)).m?.zoneOffset).toBe(-1);
  const s1 = await state(page);
  expect(s1.view, "Deck view unchanged").toBe(s0.view);
  expect(s1.start, "clip not nudged").toBe(s0.start);
  expect(s1.n - s0.n).toBe(5);
  await expect(strip).toBeFocused();
  // B: not taken by Bloom.
  await page.keyboard.down("b");
  await page.keyboard.up("b");
  const s2 = await state(page);
  expect(s2.n).toBe(s1.n);
  expect(JSON.stringify(s2.m)).toBe(JSON.stringify(s1.m));
  // Fixed: the strip sets the zone key itself, not the offset.
  await win.getByTestId("bloom-zone-fixed").click();
  await expect.poll(async () => (await state(page)).m?.zone).toBe("fixed");
  expect((await state(page)).undo).toBe("Bloom zone follows · Third");
  const f0 = (await state(page)).m!;
  await expect(strip).toHaveAttribute("aria-valuenow", String(f0.zoneKey));
  await strip.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).m?.zoneKey).toBe(f0.zoneKey + 1);
  expect((await state(page)).m!.zoneOffset).toBe(f0.zoneOffset);
  const b = (await strip.boundingBox())!;
  await page.mouse.move(keyX(b, f0.zoneKey + 1), b.y + b.height - 10);
  await page.mouse.down();
  await page.mouse.move(keyX(b, 40), b.y + b.height - 10, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).m?.zoneKey).toBe(40);
  expect((await state(page)).m!.zoneOffset).toBe(f0.zoneOffset);
  await expect(strip).toHaveAttribute("aria-valuetext", /^E2, Q/);
  await expect(win.getByText(/st from the/)).toHaveCount(0);
});

test("bloom bell follows Weight and Q; the floor line sits on the bell's floor", async ({ page }) => {
  const { win } = await open(page);
  const bell = win.getByTestId("bloom-bell");
  const pts = async () => {
    const d = (await bell.getAttribute("d"))!;
    return [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  };
  const width = (p: readonly (readonly [number, number])[]) => p.filter(([, yy]) => yy < 4 + 58 * 0.5).length;
  const p0 = await pts();
  const q = win.getByLabel("Q", { exact: true });
  await q.fill("6");
  await q.press("Tab");
  await expect.poll(async () => (await state(page)).m?.q).toBe(6);
  const p1 = await pts();
  expect(width(p1), "higher Q, narrower bell").toBeLessThan(width(p0));
  const w = win.getByLabel("Weight in %");
  await w.fill("50");
  await w.press("Tab");
  await expect.poll(async () => (await state(page)).m?.weight).toBe(0.5);
  const p2 = await pts();
  const floorBell = Math.max(...p2.map(([, yy]) => yy));
  expect(floorBell, "bell floor at −20 dB, half height").toBeCloseTo(4 + 58 * 0.5, 0);
  const line = win.getByTestId("bloom-zone").locator("line");
  const ly = Number(await line.getAttribute("y1"));
  expect.soft(ly, "dashed floor line on the bell's floor").toBeCloseTo(floorBell, 0);
  await expect(win.getByTestId("bloom-cap-weight")).toHaveText("strings outside the zone sit 20 dB down");
  await expect(win.getByTestId("bloom-cap-q")).toHaveText("zone about 4 semitones wide");
});

test("bloom names, cues, no 'damper', screenshot, Esc closes to a named place", async ({ page }) => {
  const { win, strip } = await open(page);
  for (const [role, name] of [
    ["spinbutton", "Mix in %"], ["radiogroup", "The zone follows"], ["radio", "Melody"], ["radio", "Chord root"], ["radio", "Fixed"],
    ["radiogroup", "Pedal"], ["radio", "Follow chords"], ["radio", "Always down"], ["radio", "Up"], ["img", /^Chords C/],
    ["slider", "Zone"], ["spinbutton", "Partials"], ["spinbutton", "Weight in %"], ["spinbutton", "Q"], ["spinbutton", "Decay in s"],
    ["combobox", "Strings that can ring"], ["spinbutton", "A4 tuning in Hz"],
  ] as const) await expect.soft(win.getByRole(role, { name, exact: typeof name === "string" }), `${role} ${String(name)}`).toHaveCount(1);
  await expect(win.getByRole("status")).toContainText("Rendered and up to date.");
  // Solid versus hatched: words as well as fill.
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("aria-label", /Rendered\.$/);
  await expect(win.getByTestId("bloom-graph").getByText("Clip", { exact: true })).toHaveCount(1);
  const partials = win.getByLabel("Partials", { exact: true });
  await partials.fill("8");
  await partials.press("Tab");
  await expect(win.getByTestId("bloom-clip")).toHaveAttribute("fill", "url(#md-bloom-hatch)");
  await expect(win.getByTestId("bloom-graph").getByText("Pending", { exact: true })).toHaveCount(1);
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("aria-label", /Out of date/);
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("data-state", "rendered", { timeout: 20_000 });
  // Pedal spans: the graph names how many stretches; the span itself is a filled band in an empty lane.
  await expect(win.getByTestId("bloom-graph")).toHaveAttribute("aria-label", /pedal is down in 1 stretch/);
  const span = win.getByTestId("bloom-pedal-span");
  // "damper" never appears, in text or names.
  const all = await page.evaluate(() => document.body.innerText + " " + [...document.querySelectorAll("*")].map((e) => [...e.attributes].map((a) => a.value).join(" ")).join(" "));
  expect(all.toLowerCase()).not.toContain("damper");
  await page.mouse.move(keyX((await strip.boundingBox())!, 64), (await strip.boundingBox())!.y + 90);
  await win.screenshot({ path: "test-results/bloom-edges-window.png" });
  await page.screenshot({ path: "test-results/bloom-edges-page.png" });
  // Esc from the strip: the window closes and focus lands on something named.
  await strip.focus();
  const sel0 = (await state(page)).view;
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  const f = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement;
    return { tag: e.tagName, testid: e.getAttribute("data-testid"), label: e.getAttribute("aria-label"), text: e.textContent?.trim().slice(0, 40) };
  });
  expect(f.tag).not.toBe("BODY");
  expect(f.label || f.text).toBeTruthy();
  expect(JSON.parse((await state(page)).view).selectedClips, "Esc did not also clear the selection").toEqual(JSON.parse(sel0).selectedClips);
});

test.describe("bloom at a taller viewport", () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  test("bloom full window screenshot; the window fits the viewport", async ({ page }) => {
    const { win } = await open(page);
    await page.waitForTimeout(4500); // let the toast go
    await win.screenshot({ path: "test-results/bloom-edges-window-full.png" });
    const b = (await win.boundingBox())!;
    expect(b.y + b.height, "window bottom within the viewport").toBeLessThanOrEqual(720);
  });
});
