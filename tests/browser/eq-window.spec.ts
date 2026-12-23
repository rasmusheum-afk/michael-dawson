import { expect, test, type Page } from "@playwright/test";

// The EQ window after the owner's Graph EQ artifact (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface"): presets that
// preview before they apply, A and B, Bypass and Delta latched and held, Listen latched and held,
// the point's menu on a right-click, Tighten the low end, the Options and the keys, all with real
// pointer and key events at the owner's 1280 × 800.

type Band = { kind: string; freq: number; gainDb: number; on: boolean; place?: string };
type Ses = { mdSession: { project: { tracks: { modules: { bands?: Band[]; setting?: string }[] }[] }; history: { undoLabel: string | null }; compAudition?: { mode: string }; eqListen?: { mode: string } } };
const eq = (page: Page) => page.evaluate(() => {
  const m = (window as unknown as Ses).mdSession.project.tracks[0]!.modules[0]!;
  return { bands: m.bands ?? [], setting: m.setting ?? "A" };
});
const undoLabel = (page: Page) => page.evaluate(() => (window as unknown as Ses).mdSession.history.undoLabel);
const heard = (page: Page) => page.evaluate(() => (window as unknown as Ses).mdSession.compAudition?.mode ?? null);
const listen = (page: Page) => page.evaluate(() => (window as unknown as Ses).mdSession.eqListen?.mode ?? null);
/** Where a point at `f` Hz and `db` dB sits on the graph: the artifact's paddings, log axis, ±18. */
const at = (g: { x: number; y: number; width: number; height: number }, f: number, db: number, range = 18) => ({
  x: g.x + 46 + (Math.log(f / 10) / Math.log(2200)) * (g.width - 58),
  y: g.y + 26 + ((range - db) / (2 * range)) * (g.height - 46),
});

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

test("presets preview, then apply; A and B; Bypass, Delta and Listen latch and hold", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Presets: pointing at one changes nothing; choosing it is one step.
  await page.getByTestId("eq-presets").click();
  const menu = page.getByRole("menu", { name: "Presets" });
  await expect(menu).toBeVisible();
  await page.getByTestId("eq-preset-warmer").hover();
  expect((await eq(page)).bands).toHaveLength(0);
  await page.getByTestId("eq-preset-warmer").click();
  await expect(menu).toHaveCount(0);
  const warm = (await eq(page)).bands;
  expect(warm.length).toBeGreaterThan(1);
  expect(await undoLabel(page)).toBe("EQ preset Warmer · Channel 1");
  await expect(page.getByTestId("eq-chip-0")).toBeVisible();

  // A and B: B starts as a copy of A; a point added on B leaves A as it was.
  await page.getByTestId("eq-ab-B").click();
  await expect(page.getByTestId("eq-ab-B")).toHaveAttribute("aria-pressed", "true");
  expect(await undoLabel(page)).toBe("EQ setting B · Channel 1");
  expect((await eq(page)).bands).toEqual(warm);
  await page.getByTestId("eq-graph").focus();
  await page.keyboard.press("Enter");
  expect((await eq(page)).bands).toHaveLength(warm.length + 1);
  await page.getByTestId("eq-ab-A").click();
  expect(await eq(page)).toEqual({ bands: warm, setting: "A" });

  // Bypass latches the original, B holds it, X switches it; Delta latches the difference.
  await page.getByTestId("eq-bypass").click();
  await expect(page.getByTestId("eq-bypass")).toHaveAttribute("aria-pressed", "true");
  expect(await heard(page)).toBe("original");
  await page.getByTestId("eq-bypass").click();
  expect(await heard(page)).toBeNull();
  await page.keyboard.down("b");
  await expect.poll(() => heard(page)).toBe("original");
  await expect(page.locator(".md-geq-hearl")).toHaveText("Original: the EQ is off");
  await page.keyboard.up("b");
  await expect.poll(() => heard(page)).toBeNull();
  await page.keyboard.press("x");
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.press("x");
  await expect.poll(() => heard(page)).toBeNull();
  await page.getByTestId("eq-delta").click();
  expect(await heard(page)).toBe("removed");
  await page.getByTestId("eq-delta").click();
  expect(await heard(page)).toBeNull();
  // None of it is a step.
  expect(await undoLabel(page)).toBe("EQ setting A · Channel 1");

  // Listen: the Side latched turns the graph's frame amber; ⌥M holds the Mid, then the Side again.
  await page.getByTestId("eq-listen-side").click();
  expect(await listen(page)).toBe("side");
  await expect(page.locator(".md-geq-gvw")).toHaveClass(/md-geq-amber/);
  await expect(page.locator(".md-geq-banner")).toContainText("Side");
  await page.keyboard.down("Alt");
  await page.keyboard.down("m");
  await expect.poll(() => listen(page)).toBe("mid");
  await page.keyboard.up("m");
  await page.keyboard.up("Alt");
  await expect.poll(() => listen(page)).toBe("side");
  await page.getByTestId("eq-listen-out").click();
  expect(await listen(page)).toBeNull();
  await expect(page.locator(".md-geq-gvw")).not.toHaveClass(/md-geq-amber/);
  // Listen ends with the window.
  await page.getByTestId("eq-listen-mono").click();
  expect(await listen(page)).toBe("mono");
  await page.getByRole("button", { name: "Close EQ" }).click();
  expect(await listen(page)).toBeNull();
  expect(errors).toEqual([]);
});

test("the point's menu, Tighten the low end, the Options and the keys", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const graph = page.getByTestId("eq-graph");
  const g = (await graph.boundingBox())!;
  // Return adds a bell at 1 kHz, +3 dB; a right-click on it opens its menu.
  await graph.focus();
  await page.keyboard.press("Enter");
  expect((await eq(page)).bands).toEqual([expect.objectContaining({ kind: "peaking", freq: 1000, gainDb: 3, on: true })]);
  expect(await undoLabel(page)).toBe("EQ add point · Channel 1");
  const p = at(g, 1000, 3);
  await page.mouse.click(p.x, p.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Point menu" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Bell" })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemcheckbox", { name: /^Mute/ }).click();
  await expect(menu).toHaveCount(0);
  expect((await eq(page)).bands[0]!.on).toBe(false);
  expect(await undoLabel(page)).toBe("EQ mute point · Channel 1");
  await expect(page.getByTestId("eq-chip-0")).toHaveClass(/md-geq-mu/);
  // M from the graph unmutes it; ⌘Z takes that back.
  await graph.focus();
  await page.keyboard.press("m");
  expect((await eq(page)).bands[0]!.on).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await eq(page)).bands[0]!.on).toBe(false);
  // The menu's Placement makes it a Mid / Side pair.
  await page.mouse.click(p.x, p.y, { button: "right" });
  await menu.getByRole("menuitemcheckbox", { name: "Mid / Side pair" }).click();
  expect((await eq(page)).bands[0]!.place).toBe("mid");
  expect(await undoLabel(page)).toBe("EQ placement · Channel 1");

  // Tighten the low end: a Side low cut at 100 Hz, one step; Below moves it; again takes it out.
  await page.getByTestId("eq-tight").click();
  expect(await undoLabel(page)).toBe("EQ tighten the low end · Channel 1");
  await expect(page.getByTestId("eq-tight")).toHaveAttribute("aria-pressed", "true");
  const cut = (await eq(page)).bands.find((b) => b.kind === "highpass" && b.place === "side");
  expect(cut?.freq).toBe(100);
  const below = page.getByTestId("eq-tight-freq");
  await below.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await eq(page)).bands.find((b) => b.kind === "highpass")!.freq).toBeGreaterThan(100);
  await page.getByTestId("eq-tight").click();
  expect((await eq(page)).bands.some((b) => b.kind === "highpass")).toBe(false);

  // Options: the analyser before, after or both; Esc closes it and hands the keyboard back.
  await page.getByTestId("eq-options").click();
  const opts = page.getByRole("dialog", { name: "Options" });
  await expect(opts).toBeVisible();
  await page.getByTestId("eq-an-both").click();
  await expect(page.getByTestId("eq-an-both")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(opts).toHaveCount(0);
  await expect(page.getByTestId("eq-options")).toBeFocused();
  await expect(page.getByRole("dialog", { name: /^EQ, channel/ })).toBeVisible();

  // Keys on the graph: a click on empty space lets go of the point, ← picks the lowest, ⌘C ⌘V
  // copies it a little higher, ⇧Tab steps down by frequency, a digit picks a point by its number.
  await page.getByTestId("eq-chip-0").click();
  await expect(page.getByTestId("eq-chip-0")).toHaveAttribute("aria-pressed", "true");
  const empty = at(g, 60, -12);
  await page.mouse.click(empty.x, empty.y);
  await expect(page.getByTestId("eq-chip-0")).toHaveAttribute("aria-pressed", "false");
  await graph.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("eq-chip-0")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  expect((await eq(page)).bands).toHaveLength(2);
  expect(await undoLabel(page)).toBe("EQ paste point · Channel 1");
  await expect(page.getByTestId("eq-chip-1")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByTestId("eq-chip-0")).toHaveAttribute("aria-pressed", "true");
  await expect(graph).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.getByTestId("eq-chip-1")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("9");
  await expect(page.getByTestId("status")).toContainText("This EQ has 2 points: there is no point 9.");
  // Start over from the presets removes every point, as one step.
  await page.getByTestId("eq-presets").click();
  await page.getByTestId("eq-start-over").click();
  expect((await eq(page)).bands).toEqual([]);
  expect(await undoLabel(page)).toBe("EQ start over · Channel 1");
  await page.screenshot({ path: "test-results/eq-window.png" });
  // On a laptop's screen the window does not scroll: the graph has its room without it.
  await page.getByRole("button", { name: "Close EQ" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "EQ, Channel 1" }).click();
  const body = page.locator(".md-wbody");
  await expect.poll(() => body.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  expect(errors).toEqual([]);
});

test("at 1440 × 900: Esc closes a menu before the window, a field's Esc goes back to its value, More stays inside the window, chips carry their numbers", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const win = page.getByRole("dialog", { name: /^EQ, channel/ });
  // Opened again at this size (a window takes its size as it opens).
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await page.getByRole("button", { name: "EQ, Channel 1" }).click();
  await expect(win).toBeVisible();
  // The hint keeps the spaces between its words and bold parts.
  const hint = page.locator(".md-geq-hint");
  await expect(hint).toBeVisible();
  expect(await hint.innerText()).not.toMatch(/[a-z][A-Z]|[a-z]\(|\)[a-z]/);
  // Two points: each chip shows the number its digit key picks.
  const graph = page.getByTestId("eq-graph");
  await graph.focus();
  await page.keyboard.press("Enter");
  await page.getByTestId("eq-chip-0").click();
  await graph.focus();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByTestId("eq-chip-0").locator(".md-geq-no")).toHaveText("1");
  await expect(page.getByTestId("eq-chip-1").locator(".md-geq-no")).toHaveText("2");
  // The presets list open and the focus on a chip: Esc closes the list, the window stays.
  await page.getByTestId("eq-presets").click();
  await expect(page.getByTestId("eq-start-over")).toBeVisible();
  await page.getByTestId("eq-chip-0").focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("eq-start-over")).toHaveCount(0);
  await expect(win).toBeVisible();
  // A typed frequency taken back with Esc: the point keeps its own, the window stays open.
  await page.getByTestId("eq-chip-0").click();
  const freq = page.getByTestId("eq-freq");
  const was = await freq.inputValue();
  await freq.fill("440");
  await freq.press("Escape");
  await expect(freq).not.toBeFocused();
  await expect(freq).toHaveValue(was);
  expect((await eq(page)).bands[0]!.freq).toBe(1000);
  await expect(win).toBeVisible();
  // Dynamic on; More opens inside the window, whichever column the panel is in.
  await page.getByTestId("eq-dynamic").click();
  await page.getByTestId("eq-more").click();
  const more = page.getByRole("dialog", { name: "More dynamics settings" });
  await expect(more).toBeVisible();
  const box = (await more.boundingBox())!;
  const wb = (await win.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(wb.x);
  expect(box.x + box.width).toBeLessThanOrEqual(wb.x + wb.width + 1);
  expect(box.y).toBeGreaterThanOrEqual(wb.y);
  expect(box.y + box.height).toBeLessThanOrEqual(wb.y + wb.height + 1);
  // Esc from the graph closes More first, then the window.
  await graph.focus();
  await page.keyboard.press("Escape");
  await expect(more).toHaveCount(0);
  await expect(win).toBeVisible();
  await page.screenshot({ path: "test-results/eq-window-1440.png" });
  await graph.focus();
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  expect(errors).toEqual([]);
});
