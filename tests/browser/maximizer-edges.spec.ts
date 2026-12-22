import { expect, test, type Locator, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// The Maximizer's window after the owner's Maximizer artifact (docs/spec/modules/maximizer.md,
// "The window"; reference/demos/maximizer.html), driven with real pointer and key events. The
// store is read, never called, except to make a Maximizer from before the artifact.

type Loud = { feel: string; lift: { on: boolean; amt: number; thr: number; floor: number }; squeeze: { on: boolean; amt: number; thr: number }; limit: { on: boolean; mode: string; push: number; target: number; ceil: number; soft: number } };
type Mod = { id: string; kind: string; loudness?: Loud };
type S = {
  mdSession: {
    project: { master?: { modules: Mod[] } };
    history: { undoLabel: string | null; entries: { label: string }[] };
    maxAudition?: { mode: string; match: boolean };
    masterReport: { loudness?: true; push: number; outLufs: number; inLufs: number } | null;
    edit(label: string, f: (p: { master?: { modules: Mod[] } }) => unknown): void;
  };
};
const mod = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project.master!.modules.find((m) => m.kind === "maximizer")!);
const loud = async (page: Page) => (await mod(page)).loudness!;
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const steps = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.entries.length);
const heard = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.maxAudition ?? null);
const report = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.masterReport);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

/** A 12 s song with loud and quiet bars and a beat on top, so Lift and Squeeze both act. */
function song(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 12);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const g = Math.floor(t / 1.5) % 2 ? 0.06 : 0.3;
    const hit = i % (rate / 2) < 2400 ? 2.2 : 1;
    x[i] = g * hit * (Math.sin(2 * Math.PI * 220 * t) + 0.3 * Math.sin(2 * Math.PI * 1760 * t));
  }
  return monoWav(x, rate);
}

async function open(page: Page): Promise<{ master: Locator; win: Locator }> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Song.wav", mimeType: "audio/wav", buffer: song() }]);
  await expect(page.getByTestId("channel-0")).toContainText("Song");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 30_000 });
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  const win = page.getByRole("dialog", { name: "Maximizer, Master" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("max-status")).toHaveText("Ready");
  return { master, win };
}
const ready = (page: Page) => expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 30_000 });

/** A preset from the Presets menu, with the pointer. */
async function preset(win: Locator, k: "off" | "clean" | "glue" | "loud") {
  await win.getByTestId("max-preset").click();
  await win.getByTestId(`max-preset-${k}`).click();
}

/** The canvas's size, for the artifact's geometry. */
async function box(c: Locator) {
  const b = (await c.boundingBox())!;
  return b;
}

test("a new Maximizer is the artifact's: its graphs, panels, strip and readouts follow the render, in words too", async ({ page }) => {
  const { win } = await open(page);
  const m = await loud(page);
  expect(m).toEqual({ feel: "natural", lift: { on: true, amt: 0.5, thr: -26, floor: -42 }, squeeze: { on: true, amt: 0.5, thr: -20 }, limit: { on: true, mode: "target", push: 6, target: -14, ceil: -1, soft: 0.4 } });
  const r = (await report(page))!;
  expect(r.loudness).toBe(true);
  // The tiles read the render: the loudness reaches the target under the ceiling.
  const tiles = win.getByTestId("max-tiles");
  await expect(tiles).toContainText(`→ ${r.outLufs < 0 ? "−" : ""}${Math.abs(r.outLufs).toFixed(1)}`);
  expect(Math.abs(r.outLufs - -14)).toBeLessThan(0.05);
  await expect(tiles).toContainText("Ceiling −1.0 dBTP.");
  await expect(win.getByTestId("max-pushnote")).toHaveText(`Push needed: ${r.push > 0 ? "+" : "−"}${Math.abs(r.push).toFixed(1)} dB`);
  await expect(win.getByTestId("max-lkdesc")).toHaveText("One set of settings drives the mono, stereo and binaural bounces. Each is rendered on its own.");
  // The graphs are named with their selected handle, and say how to use them.
  const g1 = win.getByTestId("max-loud");
  await expect(g1).toHaveAttribute("aria-label", "Loudness curve. Selected: Lift threshold, −26 LUFS.");
  await expect(win.getByTestId("max-peaks")).toHaveAttribute("aria-label", "Peak curve of the soft limiter. Selected: Ceiling, −1.0 dBTP.");
  // The readout under the pointer: the curve at the level it rests on.
  const b = await box(g1);
  const u = Math.max(2, Math.min(b.width - 64, b.height - 50) / 60);
  await page.mouse.move(b.x + 48 + 30 * u, b.y + 14 + 20 * u);
  await expect(win.getByTestId("max-ro1")).toContainText("In −30.0 LUFS → out");
  await expect(win.getByTestId("max-ro1")).toContainText("· Lift (");
  await page.mouse.move(b.x + b.width + 40, b.y + 20);
  await expect(win.getByTestId("max-ro1")).toHaveText("Hover the graph to read the curve. Drag the L and S markers for thresholds, the rings for how hard each stage works.");
  await expect(win.getByTestId("max-ro2")).toHaveText("Ceiling −1.0 dBTP, knee 4.0 dB. Drag the right ring for the ceiling, the one on the corner for the knee.");
  await page.screenshot({ path: "test-results/maximizer-window.png" });
});

test("the arrows move the selected handle, ⌥ finer; a run of keys is one step; a stop or a range end is refused in words and changes nothing", async ({ page }) => {
  const { win } = await open(page);
  const g1 = win.getByTestId("max-loud");
  await g1.focus();
  const n0 = await steps(page);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => undo(page)).toBe("Maximizer · Lift threshold");
  expect(await steps(page)).toBe(n0 + 1);
  expect((await loud(page)).lift.thr).toBe(-28);
  await expect(g1).toHaveAttribute("aria-label", "Loudness curve. Selected: Lift threshold, −28 LUFS.");
  // Enter chooses the next handle: Lift's amount; ↑ 5 %, ⌥↑ 1 %.
  await page.keyboard.press("Enter");
  await expect(g1).toHaveAttribute("aria-label", "Loudness curve. Selected: Lift amount, 50%.");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => undo(page)).toBe("Maximizer · Lift amount");
  expect((await loud(page)).lift.amt).toBe(0.56);
  // On to Squeeze's threshold (Enter twice): it stops 6 dB over Lift's (−28), so a third
  // step down is refused.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(g1).toHaveAttribute("aria-label", "Loudness curve. Selected: Squeeze threshold, −20 LUFS.");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => undo(page)).toBe("Maximizer · Squeeze threshold");
  expect((await loud(page)).squeeze.thr).toBe(-22);
  const n1 = await steps(page);
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("status")).toHaveText("Squeeze's threshold stays at least 6 dB over Lift's.");
  expect(await steps(page)).toBe(n1);
  expect((await loud(page)).squeeze.thr).toBe(-22);
  // The peaks graph: the ceiling in 0.2 dB steps up to its end, then a refusal.
  const g2 = win.getByTestId("max-peaks");
  await g2.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  await expect.poll(() => undo(page)).toBe("Maximizer · Ceiling");
  expect(await steps(page)).toBe(n1 + 1);
  expect((await loud(page)).limit.ceil).toBe(-0.2);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("status")).toHaveText("The ceiling goes from −6 to −0.1 dBTP.");
  expect(await steps(page)).toBe(n1 + 1);
  await expect(g2).toHaveAttribute("aria-label", "Peak curve of the soft limiter. Selected: Ceiling, −0.2 dBTP.");
  // One ⌘Z takes the whole run back.
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Maximizer · Ceiling");
  expect((await loud(page)).limit.ceil).toBe(-1);
});

test("a drag moves a handle as one step, a click alone moves nothing, and a double-click resets it", async ({ page }) => {
  const { win } = await open(page);
  // The ceiling ring on the peaks graph: at 13 dBTP across, the ceiling up (the artifact's geometry).
  const g2 = win.getByTestId("max-peaks");
  const b = await box(g2);
  const u = Math.max(2, Math.min((b.width - 64) / 48, (b.height - 50) / 33));
  const cx = b.x + 48 + 43 * u;
  const cy = b.y + 14 + 4 * u;
  const n0 = await steps(page);
  await page.mouse.click(cx, cy);
  expect(await steps(page)).toBe(n0);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 10, { steps: 3 });
  await page.mouse.move(cx, cy + 3 * u, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => undo(page)).toBe("Maximizer · Ceiling");
  expect(await steps(page)).toBe(n0 + 1);
  expect((await loud(page)).limit.ceil).toBeCloseTo(-4, 0);
  const ceil = (await loud(page)).limit.ceil;
  expect(Math.round(ceil * 10) / 10).toBe(ceil);
  // Double-click the ring where it is now: the ceiling goes back to −1 dBTP, one step.
  await page.mouse.dblclick(cx, b.y + 14 + (3 - ceil) * u);
  await expect.poll(() => undo(page)).toBe("Maximizer · reset Ceiling");
  expect((await loud(page)).limit.ceil).toBe(-1);
  await ready(page);
  // The push ring on the loudness graph: dragged up 5 dB, the target rises 5 dB.
  const g1 = win.getByTestId("max-loud");
  await g1.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("Enter");
  const name = (await g1.getAttribute("aria-label"))!;
  expect(name).toMatch(/^Loudness curve\. Selected: Target loudness, −14\.0 LUFS \(push [+−]\d+\.\d dB\)\.$/);
  const pu = Number(/push ([+−][\d.]+) dB/.exec(name)![1]!.replace("−", "-").replace("+", ""));
  const b1 = await box(g1);
  const u1 = Math.max(2, Math.min(b1.width - 64, b1.height - 50) / 60);
  const px = b1.x + 48 + 6 * u1;
  const py = b1.y + 14 + (54 - pu) * u1;
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px, py - 2 * u1, { steps: 3 });
  await page.mouse.move(px, py - 5 * u1, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => undo(page)).toBe("Maximizer · Target");
  expect(Math.abs((await loud(page)).limit.target - -9)).toBeLessThanOrEqual(0.2);
});

test("presets, the limiter's mode, Feel and the stage switches are one step each, as the artifact sets them", async ({ page }) => {
  const { win } = await open(page);
  await preset(win, "glue");
  await expect.poll(() => undo(page)).toBe("Maximizer · preset Glue");
  let m = await loud(page);
  expect([m.feel, m.lift.amt, m.squeeze.amt, m.limit.mode, m.limit.push, m.limit.target, m.limit.ceil, m.limit.soft]).toEqual(["natural", 0.5, 0.5, "target", 8, -14, -1, 0.5]);
  // Thresholds from where this mix sits, in the artifact's order.
  expect(Number.isInteger(m.lift.thr) && Number.isInteger(m.squeeze.thr) && Number.isInteger(m.lift.floor)).toBe(true);
  expect(m.squeeze.thr - m.lift.thr).toBeGreaterThanOrEqual(6);
  expect(m.lift.thr - m.lift.floor).toBeGreaterThanOrEqual(12);
  await expect(win.getByRole("menu", { name: "Presets" })).toHaveCount(0);
  await preset(win, "loud");
  await expect.poll(() => undo(page)).toBe("Maximizer · preset Loud");
  m = await loud(page);
  expect([m.feel, m.lift.amt, m.squeeze.amt, m.limit.target, m.limit.soft]).toEqual(["tight", 0.7, 0.7, -10, 0.3]);
  await expect(win.getByTestId("max-feel-tight")).toHaveAttribute("aria-pressed", "true");
  await ready(page);
  // Push takes the push the render used; Target the loudness it reached.
  const r = (await report(page))!;
  await win.getByTestId("max-mode-push").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · set by Push");
  m = await loud(page);
  expect(m.limit.mode).toBe("push");
  expect(m.limit.push).toBe(Math.round(r.push * 10) / 10);
  await expect(win.getByTestId("max-k-push")).toBeVisible();
  await expect(win.getByTestId("max-k-target")).toHaveCount(0);
  await ready(page);
  const r2 = (await report(page))!;
  await win.getByTestId("max-mode-target").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · set by Target");
  expect((await loud(page)).limit.target).toBe(Math.round(r2.outLufs * 10) / 10);
  // Feel and a stage switch.
  await win.getByTestId("max-feel-slow").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · Feel Slow");
  await win.getByTestId("max-pw-squeeze").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · Squeeze off");
  await expect(win.getByTestId("max-pw-squeeze")).toHaveText("Off");
  // All stages off: the heard line and the peaks graph say so.
  await preset(win, "off");
  await expect.poll(() => undo(page)).toBe("Maximizer · preset All stages off");
  m = await loud(page);
  expect([m.lift.on, m.squeeze.on, m.limit.on]).toEqual([false, false, false]);
  await expect(win.getByTestId("max-heard")).toHaveText("All three stages are off");
  await expect(win.getByTestId("max-peaks")).toHaveAttribute("aria-label", "Peak curve of the soft limiter. The limiter is off.");
  await expect(win.getByTestId("max-pushnote")).toHaveText("Limiter off: no push, no ceiling.");
  // A dial: Lift's amount from the keyboard, one step when the keys stop.
  await win.getByTestId("max-pw-lift").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · Lift on");
  await win.getByTestId("max-k-lamt").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => undo(page)).toBe("Maximizer · Lift amount");
  expect((await loud(page)).lift.amt).toBe(0.72);
});

test("X, hold B and hold D choose what is heard, Match brings the maximized mix to the input's loudness, and closing the window ends it", async ({ page }) => {
  const { win } = await open(page);
  const r = (await report(page))!;
  const mb = Math.max(-18, Math.min(18, r.inLufs - r.outLufs));
  const words = `Hearing the maximized mix, matched ${mb > 0.05 ? "up" : "down"} by ${Math.abs(mb).toFixed(1)} dB`;
  await expect(win.getByTestId("max-heard")).toHaveText(words);
  expect(await heard(page)).toEqual({ mode: "maximized", match: true });
  await win.getByTestId("max-loud").focus();
  await page.keyboard.press("KeyX");
  await expect(win.getByTestId("max-heard")).toHaveText("Hearing the original");
  expect(await heard(page)).toEqual({ mode: "original", match: false });
  await expect(win.getByTestId("max-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("KeyX");
  await expect(win.getByTestId("max-heard")).toHaveText(words);
  await page.keyboard.down("KeyD");
  await expect(win.getByTestId("max-heard")).toHaveText("Hearing only what the maximizer changes");
  expect(await heard(page)).toEqual({ mode: "changed", match: true });
  await page.keyboard.up("KeyD");
  await expect(win.getByTestId("max-heard")).toHaveText(words);
  await page.keyboard.down("KeyB");
  await expect(win.getByTestId("max-heard")).toHaveText("Hearing the original");
  await page.keyboard.up("KeyB");
  await expect(win.getByTestId("max-heard")).toHaveText(words);
  // Match off: the maximized mix at its full level, and nothing to change in playback.
  await win.getByTestId("max-match").uncheck();
  await expect(win.getByTestId("max-heard")).toHaveText("Hearing the maximized mix, at its full level");
  expect(await heard(page)).toBeNull();
  await win.getByTestId("max-delta").click();
  expect(await heard(page)).toEqual({ mode: "changed", match: false });
  // None of it is a step.
  expect(await undo(page)).toBe("Add Maximizer · Master");
  // Playing: the readout follows the playhead.
  await win.getByTestId("max-play").click();
  await expect(win.getByTestId("max-ro1")).toContainText("Now: in", { timeout: 10_000 });
  await win.getByTestId("max-play").click();
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  expect(await heard(page)).toBeNull();
});

test("1 2 3 pick the format and L turns Link off, from the window; Tab goes round inside it", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("max-loud").focus();
  await page.keyboard.press("Digit1");
  await expect.poll(() => undo(page)).toBe("Format · Mono");
  await expect(page.getByTestId("win-bounce-mono")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Digit3");
  await expect.poll(() => undo(page)).toBe("Format · Binaural");
  await page.keyboard.press("KeyL");
  await expect.poll(() => undo(page)).toBe("Maximizer · Link off");
  await expect(win.getByTestId("max-link")).toHaveText("Link off");
  await expect(win.getByTestId("max-lkdesc")).toHaveText("Each bounce has its own settings. Turn Link on to share them again.");
  // Tab from the last control comes back to the first.
  await win.getByTestId("max-match").focus();
  await page.keyboard.press("Tab");
  await expect(win.getByRole("button", { name: /bypass Maximizer/ })).toBeFocused();
});

test("a Maximizer from before the artifact keeps version one's window until it is switched over, in one step", async ({ page }) => {
  const { master, win } = await open(page);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as S).mdSession.edit("Maximizer from before the artifact", (p) => ({ ok: true, project: { ...p, master: { ...p.master!, modules: p.master!.modules.map(({ loudness: _l, ...m }) => m) } } }));
  });
  expect((await mod(page)).loudness).toBeUndefined();
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  await expect(win).toBeVisible();
  await expect(win.getByTestId("max-loud")).toHaveCount(0);
  await expect(win.getByRole("spinbutton", { name: "Push" })).toBeVisible();
  await win.getByTestId("max-use-artifact").click();
  await expect.poll(() => undo(page)).toBe("Maximizer · use the artifact's Maximizer");
  await expect(win.getByTestId("max-loud")).toBeVisible();
  expect((await loud(page)).limit.target).toBe(-14);
  await page.keyboard.press("Control+KeyZ");
  await expect(win.getByRole("spinbutton", { name: "Push" })).toBeVisible();
});

test("the Presets menu: the arrows and a letter move without applying, Enter applies one step, Esc and Tab leave it, and L on its button is Link", async ({ page }) => {
  const { win } = await open(page);
  const btn = win.getByTestId("max-preset");
  const menu = win.getByRole("menu", { name: "Presets" });
  await btn.focus();
  const n0 = await steps(page);
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await expect(win.getByTestId("max-preset-off")).toBeFocused();
  // Passing over the items applies nothing (a select would apply each one).
  await page.keyboard.press("ArrowDown");
  await expect(win.getByTestId("max-preset-clean")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await expect(win.getByTestId("max-preset-loud")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(win.getByTestId("max-preset-off")).toBeFocused();
  // A letter goes to the item it starts, and is not the window's key (L is Link outside the menu).
  await page.keyboard.press("l");
  await expect(win.getByTestId("max-preset-loud")).toBeFocused();
  await page.keyboard.press("g");
  await expect(win.getByTestId("max-preset-glue")).toBeFocused();
  expect(await steps(page)).toBe(n0);
  expect(await undo(page)).toBe("Add Maximizer · Master");
  // Esc closes it on its button, applying nothing.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(win).toBeVisible();
  await expect(btn).toBeFocused();
  expect(await steps(page)).toBe(n0);
  // Enter applies the focused one, as one step, and the focus comes back to the button.
  await page.keyboard.press("Enter");
  await page.keyboard.press("g");
  await page.keyboard.press("Enter");
  await expect.poll(() => undo(page)).toBe("Maximizer · preset Glue");
  expect(await steps(page)).toBe(n0 + 1);
  await expect(menu).toHaveCount(0);
  await expect(btn).toBeFocused();
  // L on the button is the window's Link.
  await page.keyboard.press("l");
  await expect.poll(() => undo(page)).toBe("Maximizer · Link off");
  // Tab from inside the menu closes it and goes on to Feel.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(win.getByTestId("max-feel-tight")).toBeFocused();
  // A click away closes it too.
  await btn.click();
  await expect(menu).toBeVisible();
  await win.getByTestId("max-lkdesc").click();
  await expect(menu).toHaveCount(0);
  expect(await undo(page)).toBe("Maximizer · Link off");
});

test("H names every part of the window, its graph titles, the dials by their stage, and the space between them", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("max-loud").focus();
  await page.keyboard.press("h");
  const card = page.getByTestId("guide-card");
  await win.locator(".md-mx-g1 .md-mx-gtitle").hover();
  await expect(card).toHaveAttribute("data-entry", "max-loudness");
  await win.locator(".md-mx-g2 .md-mx-gtitle").hover();
  await expect(card).toHaveAttribute("data-entry", "max-peaks");
  // Between the graphs and the stage panels: the Maximizer's own card, not the master strip's.
  const g = (await win.locator(".md-mx-graphs").boundingBox())!;
  const st = (await win.locator(".md-mx-stages").boundingBox())!;
  await page.mouse.move((g.x + g.width + st.x) / 2, g.y + g.height / 2);
  await expect(card).toHaveAttribute("data-entry", "tile:maximizer");
  await page.keyboard.press("h");
  await expect(card).toHaveCount(0);
  // The dials of Lift and Squeeze are told apart by name.
  await expect(win.getByRole("slider", { name: "Lift amount" })).toBeVisible();
  await expect(win.getByRole("slider", { name: "Squeeze amount" })).toBeVisible();
  // A dial's double-click is named as a reset, as a handle's is.
  await win.getByTestId("max-k-ceil").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => undo(page)).toBe("Maximizer · Ceiling");
  await win.getByTestId("max-k-ceil").dblclick();
  await expect.poll(() => undo(page)).toBe("Maximizer · reset Ceiling");
  expect((await loud(page)).limit.ceil).toBe(-1);
  // The header's bypass is named as the tile's, and the bypassed window says what it waits for.
  await win.getByRole("button", { name: /^On: bypass Maximizer/ }).click();
  await expect.poll(() => undo(page)).toBe("Bypass · Maximizer · Master");
  await expect(win.getByTestId("max-heard")).toHaveText("The Maximizer is bypassed");
  await expect(win.getByTestId("max-tiles")).toContainText("Shown when the Maximizer is back on.");
});

test("the window is wide enough for the graphs and the stages side by side", async ({ page }) => {
  const { win } = await open(page);
  const b = (await win.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(b.width).toBe(Math.min(1300, Math.round(vp.width * 0.88)));
  expect(Math.abs(b.x + b.width / 2 - vp.width / 2)).toBeLessThanOrEqual(1);
  // The status pill leaves the heard line room for its whole words.
  const heard = win.getByTestId("max-heard");
  expect(await heard.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  expect((await win.getByTestId("max-status").boundingBox())!.width).toBe(210);
});
