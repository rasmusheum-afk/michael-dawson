import { expect, test, type Page } from "@playwright/test";
import { monoWav, sineWav } from "./support/wav.ts";

// The Desk after the Desk artifact (docs/spec/rooms/desk.md; reference/demos/the-desk.html), driven
// with real pointer and key events: only the channels scroll and every fader sits on one baseline;
// the add menu's Main and Extra lists; the master's monitoring block; the Desk's keys; the faders'
// gestures, each one step. Then what the browser review found: keys kept inside open menus, menu
// focus and widths, the master's +12 dB, waiting fader changes settled before anything else, the
// peak line at Stop and the Guide on a meter (the baseline with classic scroll bars is in
// desk-scrollbars.spec.ts).

interface Seen {
  readonly tracks: readonly { readonly id: string; readonly name: string; readonly gain: number; readonly mute: boolean; readonly solo: boolean; readonly modules: readonly { readonly kind: string }[] }[];
  readonly groups: readonly { readonly id: string; readonly mute: boolean }[];
  readonly auxes: readonly { readonly id: string }[];
  readonly master: number;
  readonly undo: string | null;
  readonly steps: number;
  readonly selected: string | null;
  readonly windows: readonly { readonly strip: string; readonly key: string }[];
}

async function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    type P = { tracks: Seen["tracks"]; groups?: Seen["groups"]; auxes: Seen["auxes"]; master?: { gain: number } };
    const s = (window as unknown as { mdSession: { project: P; history: { undoLabel: string | null; entries: unknown[] }; deskSelected: string | null; windows: Seen["windows"] } }).mdSession;
    return { tracks: s.project.tracks, groups: s.project.groups ?? [], auxes: s.project.auxes, master: s.project.master?.gain ?? 1, undo: s.history.undoLabel, steps: s.history.entries.length, selected: s.deskSelected, windows: s.windows };
  });
}

const db = (g: number) => (g <= 0 ? -80 : 20 * Math.log10(g));

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Desk" }).click();
  await expect(page.getByRole("tabpanel", { name: "The Desk" })).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
});

test("only the channels scroll: the master and the right side stay in view, and every fader shares one baseline", async ({ page }) => {
  for (let i = 0; i < 10; i++) await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "New group bus" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  const chans = page.getByRole("list", { name: "Channels" });
  const scroll = await chans.evaluate((el) => ({ width: el.scrollWidth, shown: el.clientWidth }));
  expect(scroll.width).toBeGreaterThan(scroll.shown);
  const vp = page.viewportSize()!;
  const master = page.getByRole("listitem", { name: "Master" });
  const before = (await master.boundingBox())!;
  expect(before.x + before.width).toBeLessThanOrEqual(vp.width);
  const addAux = (await page.getByRole("button", { name: "New aux" }).boundingBox())!;
  expect(addAux.x + addAux.width).toBeLessThanOrEqual(vp.width);

  // Scrolling the channels moves only them.
  await chans.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  expect((await master.boundingBox())!.x).toBe(before.x);
  await expect(page.getByRole("listitem", { name: /^Channel 10,/ })).toBeInViewport();

  // One baseline: the channel's, the master's, the group's and the aux's tracks line up.
  const tracks = await Promise.all(["Fader, Channel 10", "Fader, Master", "Fader, Group 1", "Fader, Aux 1"].map(async (n) => (await page.getByRole("slider", { name: n, exact: true }).boundingBox())!));
  for (const t of tracks) {
    expect(Math.abs(t.y + t.height - (tracks[0]!.y + tracks[0]!.height))).toBeLessThanOrEqual(4);
    expect(Math.abs(t.height - tracks[0]!.height)).toBeLessThanOrEqual(1);
  }
  await page.screenshot({ path: "test-results/desk-artifact-row.png" });
});

test("the add menu lists Main and Extra: a dim item says where it goes, on marks one on the strip, ↑ ↓ move, a press outside closes it", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  expect((await seen(page)).undo).toBe("Add EQ · Channel 1");
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  const menu = page.getByRole("menu", { name: "Add module to Channel 1" });
  // Version 8: only what a channel holds is shown (EQ, Compressor, Smart-rider, Saturation, Chorus,
  // Delay, and the Volume shaper), the last one used first under Recent.
  await expect(menu.getByRole("group", { name: "Recent" }).getByRole("menuitem")).toHaveCount(1);
  await expect(menu.getByRole("group", { name: "Main" }).getByRole("menuitem")).toHaveCount(2);
  await expect(menu.getByRole("group", { name: "Extra" }).getByRole("menuitem")).toHaveCount(4);
  await expect(menu.getByRole("menuitem", { name: "Volume shaper", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "EQ, already on this strip" })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /^Reverb/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Chorus", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "Saturation", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "EQ, already on this strip" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Compressor" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Saturation", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem", { name: "Smart-rider" })).toBeFocused();
  await page.screenshot({ path: "test-results/desk-artifact-menu.png" });
  // A press anywhere outside closes it and changes nothing.
  const steps = (await seen(page)).steps;
  await page.getByRole("listitem", { name: "Master" }).click({ position: { x: 20, y: 12 } });
  await expect(menu).toBeHidden();
  expect((await seen(page)).steps).toBe(steps);

  // An aux holds Reverb; the master lists its own modules, one of each.
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  const aux = page.getByRole("menu", { name: "Add module to Aux 1" });
  await expect(aux.getByRole("menuitem", { name: "Reverb" })).toBeEnabled();
  // EQ, Compressor, Saturation, Chorus, Delay and Bloom go on auxes too (version 8).
  await expect(aux.getByRole("menuitem", { name: "EQ", exact: true })).toBeEnabled();
  await expect(aux.getByRole("menuitem", { name: "Bloom" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(aux).toBeHidden();
  await expect(page.getByRole("button", { name: "Add module to Aux 1" })).toBeFocused();
  await page.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  await page.getByRole("button", { name: "Add module to the master" }).click();
  await expect(page.getByRole("menuitem", { name: "Maximizer, already on the master" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Master EQ" })).toBeFocused();
});

test("the master's monitoring block: the display reads the format and Flat; each listening setup is heard and is never a step", async ({ page }) => {
  const display = page.getByTestId("monitor-display");
  await expect(display).toHaveAccessibleName("Monitoring: Stereo, Flat");
  await page.getByTestId("bounce-mono").click();
  expect((await seen(page)).undo).toBe("Format · Mono");
  await expect(display).toHaveAccessibleName("Monitoring: Mono, Flat");
  await expect(page.getByTestId("setup-flat")).toHaveAttribute("aria-checked", "true");

  const steps = (await seen(page)).steps;
  // The listening setups (owner's list, 2026-12-19): each one is heard, never an undo step.
  await page.getByTestId("setup-ns10").click();
  await expect(page.getByTestId("status")).toHaveText("Listening through NS10s. Only what you hear changes: exports stay as the mix is.");
  await expect(display).toHaveAccessibleName("Monitoring: Mono, NS10s");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("setup-bedroom")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("setup-bedroom")).toBeFocused();
  await page.getByTestId("setup-flat").click();
  await expect(page.getByTestId("setup-flat")).toHaveAttribute("aria-checked", "true");
  // The master's M and S rest and say why.
  await page.getByRole("button", { name: "Mute the master, not built" }).click({ force: true });
  await expect(page.getByTestId("status")).toHaveText("The master has no mute or solo in this version: what they would do to the final sum and to Export is not specified.");
  expect((await seen(page)).steps).toBe(steps);
  await page.screenshot({ path: "test-results/desk-artifact-monitor.png" });
});

test("the Desk's keys: ← → select strips in order, ↑ ↓ and 0 move the selected fader, U opens Utility, N adds a channel, M and S reach a group bus", async ({ page }) => {
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "New group bus" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  // Start with nothing selected and the focus on the page.
  await page.evaluate(() => (window as unknown as { mdSession: { selectStrip(id: string | null): void } }).mdSession.selectStrip(null));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const s0 = await seen(page);
  const order = [s0.tracks[0]!.id, s0.tracks[1]!.id, "master", s0.groups[0]!.id, s0.auxes[0]!.id];
  await page.keyboard.press("ArrowRight");
  expect((await seen(page)).selected).toBe(order[0]);
  await expect(page.getByRole("slider", { name: "Fader, Channel 1", exact: true })).toBeFocused();
  for (const id of order.slice(1)) {
    await page.keyboard.press("ArrowRight");
    expect((await seen(page)).selected).toBe(id);
  }
  await page.keyboard.press("ArrowRight");
  expect((await seen(page)).selected).toBe(order[4]); // the last stays
  await expect(page.getByRole("listitem", { name: "Aux A1, Aux 1" })).toHaveClass(/md-sel/);
  for (const id of [order[3], order[2]]) {
    await page.keyboard.press("ArrowLeft");
    expect((await seen(page)).selected).toBe(id);
  }
  await expect(page.getByRole("listitem", { name: "Master" })).toHaveClass(/md-sel/);

  // ↑ ↓ and 0 on the selected strip, from anywhere on the Desk, one step a press.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowUp");
  let s = await seen(page);
  expect(db(s.master)).toBeCloseTo(1, 6);
  expect(s.undo).toBe("Fader · Master");
  await page.keyboard.press("Alt+ArrowDown");
  expect(db((await seen(page)).master)).toBeCloseTo(0.9, 6);
  await page.keyboard.press("0");
  s = await seen(page);
  expect(s.master).toBe(1);
  expect(s.steps).toBe(s0.steps + 3);
  // The master has no Utility and no mute or solo: the keys say so and change nothing.
  await page.keyboard.press("u");
  await expect(page.getByTestId("status")).toHaveText("The master has no Utility in this version: its fader sets its level.");
  await page.keyboard.press("m");
  await expect(page.getByTestId("status")).toHaveText("The master has no mute or solo in this version: what they would do to the final sum and to Export is not specified.");
  expect((await seen(page)).steps).toBe(s.steps);

  // M reaches a group bus.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("m");
  expect((await seen(page)).groups[0]!.mute).toBe(true);
  await page.keyboard.press("m");
  expect((await seen(page)).groups[0]!.mute).toBe(false);

  // U opens and closes the selected strip's Utility.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  expect((await seen(page)).selected).toBe(order[1]);
  await page.keyboard.press("ArrowDown");
  expect(db((await seen(page)).tracks[1]!.gain)).toBeCloseTo(-1, 6);
  await page.keyboard.press("u");
  await expect(page.getByRole("dialog", { name: "Utility, channel 2 Channel 2" })).toBeVisible();
  await page.keyboard.press("u");
  await expect(page.getByRole("dialog", { name: "Utility, channel 2 Channel 2" })).toBeHidden();
  // From the strip as well: U opens it and U closes it.
  await page.getByRole("button", { name: /^Utility, Channel 2$/ }).focus();
  await page.keyboard.press("u");
  await expect(page.getByRole("dialog", { name: "Utility, channel 2 Channel 2" })).toBeVisible();
  await page.keyboard.press("u");
  await expect(page.getByRole("dialog", { name: "Utility, channel 2 Channel 2" })).toBeHidden();

  // N adds a channel, one step.
  await page.keyboard.press("n");
  s = await seen(page);
  expect(s.tracks).toHaveLength(3);
  expect(s.undo).toBe("Add channel");
  await page.screenshot({ path: "test-results/desk-artifact-keys.png" });
});

test("the fader's gestures: a click on the track jumps there, a double-click or ⌥-click is 0 dB, the wheel is one step once it rests, and the magnet holds 0 dB", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  const fader = page.getByRole("slider", { name: "Fader, Channel 1", exact: true });
  const box = (await fader.boundingBox())!;
  const x = box.x + box.width / 2;
  const at = (pos: number) => box.y + box.height * (1 - pos);
  const s0 = await seen(page);

  // A click on the track, off the knob: the fader jumps there, as one step.
  await page.mouse.click(x, at(0.25));
  await expect.poll(async () => (await seen(page)).steps).toBe(s0.steps + 1);
  let s = await seen(page);
  expect(s.undo).toBe("Fader · Channel 1");
  expect(db(s.tracks[0]!.gain)).toBeCloseTo(-31, 0);

  // A double-click off the knob: 0 dB, as one step (the first click's jump is not kept).
  await page.mouse.dblclick(x, at(0.1));
  await page.waitForTimeout(500);
  s = await seen(page);
  expect(s.tracks[0]!.gain).toBe(1);
  expect(s.steps).toBe(s0.steps + 2);

  // The wheel: three notches up are one step of +1.5 dB once the wheel rests.
  await page.mouse.move(x, at(0.5));
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await expect(fader).toHaveAttribute("aria-valuetext", "+1.5 dB");
  await expect.poll(async () => (await seen(page)).steps).toBe(s0.steps + 3);
  expect(db((await seen(page)).tracks[0]!.gain)).toBeCloseTo(1.5, 6);
  // ⌥ makes a notch 0.1 dB.
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await seen(page)).steps).toBe(s0.steps + 4);
  expect(db((await seen(page)).tracks[0]!.gain)).toBeCloseTo(1.4, 6);

  // Back to 0 dB with Home, then the magnet: a short drag from the knob stays at 0 dB…
  await fader.focus();
  await page.keyboard.press("Home");
  s = await seen(page);
  expect(s.tracks[0]!.gain).toBe(1);
  const cap = (await fader.locator(".md-cap").boundingBox())!;
  const cy = cap.y + cap.height / 2;
  // (0.4 dB is under 2 px of a 150 px fader near 0 dB.)
  await page.mouse.move(x, cy);
  await page.mouse.down();
  await page.mouse.move(x, cy + 0.5);
  await page.mouse.move(x, cy + 1);
  await page.mouse.up();
  await page.waitForTimeout(400);
  expect((await seen(page)).steps).toBe(s.steps);
  expect((await seen(page)).tracks[0]!.gain).toBe(1);
  // …and with ⌘ (Ctrl here) it moves off it.
  await page.keyboard.down("Control");
  await page.mouse.move(x, cy);
  await page.mouse.down();
  await page.mouse.move(x, cy + 0.5);
  await page.mouse.move(x, cy + 1);
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => (await seen(page)).steps).toBe(s.steps + 1);
  const moved = db((await seen(page)).tracks[0]!.gain);
  expect(moved).toBeLessThan(0);
  expect(moved).toBeGreaterThan(-0.45);

  // ⌥-click: 0 dB, one step.
  await page.keyboard.down("Alt");
  await page.mouse.click(x, at(0.3));
  await page.keyboard.up("Alt");
  await expect.poll(async () => (await seen(page)).steps).toBe(s.steps + 2);
  expect((await seen(page)).tracks[0]!.gain).toBe(1);

  // Page Down is 6 dB; a double-click on the readout is 0 dB.
  await fader.focus();
  await page.keyboard.press("PageDown");
  expect(db((await seen(page)).tracks[0]!.gain)).toBeCloseTo(-6, 6);
  await page.getByRole("listitem", { name: "Channel 1, Channel 1" }).locator(".md-read").dblclick();
  expect((await seen(page)).tracks[0]!.gain).toBe(1);
  expect((await seen(page)).undo).toBe("Fader · Channel 1");
});


test("an open menu keeps the strip keys: M, S, N, U and 0 change nothing, Enter presses its item and Space only plays, Tab and Esc close it back to its +", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  const s0 = await seen(page);
  const plus = page.getByRole("button", { name: "Add module to Channel 1" });
  await plus.click();
  const menu = page.getByRole("menu", { name: "Add module to Channel 1" });
  // 244 px from edge to edge, as placed.
  expect(Math.round((await menu.boundingBox())!.width)).toBe(244);
  for (const k of ["m", "s", "n", "u", "0"]) await page.keyboard.press(k);
  let s = await seen(page);
  expect(s.tracks).toHaveLength(1);
  expect(s.tracks[0]!.mute).toBe(false);
  expect(s.tracks[0]!.solo).toBe(false);
  expect(s.windows).toEqual([]);
  expect(s.steps).toBe(s0.steps);
  await expect(menu).toBeVisible();
  // Tab closes it and gives the + the focus back.
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await expect(plus).toBeFocused();
  // Space never presses the focused item: it only plays (owner's list for version 8). Enter does.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Space");
  await page.waitForTimeout(100);
  await expect(menu).toBeVisible();
  expect((await seen(page)).steps).toBe(s0.steps);
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  s = await seen(page);
  expect(s.undo).toBe("Add EQ · Channel 1");
  expect(await page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(false);
});

test("the output menu is a choice of one: radio items, and picking one gives the → button its focus back", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "New group bus" }).click();
  const out = page.getByRole("listitem", { name: "Channel 1, Channel 1" }).getByTestId("strip-out");
  await out.click();
  const menu = page.getByRole("menu", { name: "Output of Channel 1" });
  await expect(menu.getByRole("menuitemradio")).toHaveCount(2);
  await expect(menu.getByRole("menuitemradio", { name: /Master/ })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio", { name: /Master/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: /G1 · Group 1/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(out).toHaveText("→ Group 1");
  await expect(out).toBeFocused();
  expect((await seen(page)).undo).toBe("Output · Channel 1 → Group 1");
});

test("the master's menu lists only its own four; with all four on, the menu itself takes the focus", async ({ page }) => {
  const plus = page.getByRole("button", { name: "Add module to the master" });
  await plus.click();
  const menu = page.getByRole("menu", { name: "Add master module" });
  await expect(menu.getByRole("group", { name: "Main" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: /goes on/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Master EQ" })).toBeFocused();
  await page.keyboard.press("Escape");
  for (const name of ["Master EQ", "Master Compressor", "Maximizer", "Master Metrics"]) {
    await plus.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const steps = (await seen(page)).steps;
  await plus.click();
  await expect(menu).toBeFocused();
  await expect(menu.locator('[role="menuitem"]:not(:disabled)')).toHaveCount(0);
  await page.keyboard.press("n");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(plus).toBeFocused();
  const s = await seen(page);
  expect(s.steps).toBe(steps);
  expect(s.tracks).toHaveLength(0);
});

test("the master's fader reaches +12 dB on its own scale", async ({ page }) => {
  const master = page.getByRole("listitem", { name: "Master" });
  await expect(master.locator(".md-scale span").first()).toHaveText("+12");
  const fader = page.getByRole("slider", { name: "Fader, Master", exact: true });
  await fader.focus();
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowUp");
  expect(db((await seen(page)).master)).toBeCloseTo(7, 6);
  // +7 dB sits between +6 (nine-tenths up) and the top, not pinned there.
  const p = Number(await fader.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--p")));
  expect(p).toBeCloseTo(0.9 + 0.1 / 6, 6);
  await page.keyboard.press("PageUp");
  expect(db((await seen(page)).master)).toBeCloseTo(12, 6);
  // A drag from the knob to the bottom and back to the top reaches +12 dB again.
  await page.keyboard.press("Home");
  const box = (await fader.boundingBox())!;
  const cap = (await fader.locator(".md-cap").boundingBox())!;
  await page.mouse.move(cap.x + cap.width / 2, cap.y + cap.height / 2);
  await page.mouse.down();
  await page.mouse.move(cap.x + cap.width / 2, box.y - 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => db((await seen(page)).master)).toBeCloseTo(12, 6);
});

test("a click or wheel turn still waiting becomes its step before anything else: 0, ⌘Z, or a press on another fader", async ({ page }) => {
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "New channel" }).click();
  const f1 = page.getByRole("slider", { name: "Fader, Channel 1", exact: true });
  const f2 = page.getByRole("slider", { name: "Fader, Channel 2", exact: true });
  const b1 = (await f1.boundingBox())!;
  const b2 = (await f2.boundingBox())!;
  const at = (b: { y: number; height: number }, pos: number) => b.y + b.height * (1 - pos);
  const s0 = await seen(page);

  // A click that jumps, then 0 at once: the jump is a step, then 0 dB is another.
  await page.mouse.click(b1.x + b1.width / 2, at(b1, 0.25));
  await page.keyboard.press("0");
  await page.waitForTimeout(450);
  let s = await seen(page);
  expect(s.tracks[0]!.gain).toBe(1);
  expect(s.steps).toBe(s0.steps + 2);

  // A click that jumps, then ⌘Z at once: the jump is undone and nothing lands later.
  await page.mouse.click(b1.x + b1.width / 2, at(b1, 0.25));
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(450);
  s = await seen(page);
  expect(s.tracks[0]!.gain).toBe(1);

  // A run of wheel turns on one fader, then a click on another: the run is its step first.
  await page.mouse.move(b1.x + b1.width / 2, at(b1, 0.5));
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await page.mouse.click(b2.x + b2.width / 2, at(b2, 0.25));
  await page.waitForTimeout(450);
  s = await seen(page);
  expect(db(s.tracks[0]!.gain)).toBeCloseTo(1.5, 6);
  expect(db(s.tracks[1]!.gain)).toBeCloseTo(-31, 0);
  // So ⌘Z takes back the click on the second fader, not the wheel run.
  await page.keyboard.press("Control+z");
  s = await seen(page);
  expect(s.tracks[1]!.gain).toBe(1);
  expect(db(s.tracks[0]!.gain)).toBeCloseTo(1.5, 6);

  // A wheel anywhere else (here over a strip's name) makes a waiting run its step at once. (With
  // only passive listeners on its way, Chromium hands a wheel to the page after the test goes on;
  // a listener that may cancel it makes the test wait until the page has handled it.)
  await page.evaluate(() => document.addEventListener("wheel", () => undefined, { passive: false }));
  await page.mouse.move(b1.x + b1.width / 2, at(b1, 0.5));
  await page.mouse.wheel(0, 100);
  await expect(f1).toHaveAttribute("aria-valuetext", "+1.0 dB");
  expect(db((await seen(page)).tracks[0]!.gain)).toBeCloseTo(1.5, 6); // shown, still waiting
  const name = (await page.getByRole("button", { name: /^Channel 2: double-click/ }).boundingBox())!;
  await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await page.mouse.wheel(0, 100);
  s = await seen(page);
  expect(db(s.tracks[0]!.gain)).toBeCloseTo(1, 6);
  expect(s.undo).toBe("Fader · Channel 1");

  // A trackpad's small deltas keep one run going: one step, however slowly it scrolls.
  const before = (await seen(page)).steps;
  await page.mouse.move(b2.x + b2.width / 2, at(b2, 0.5));
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -10);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(500);
  s = await seen(page);
  expect(s.steps).toBe(before + 1);
  expect(db(s.tracks[1]!.gain)).toBeCloseTo(1, 6);
});

test("Desk keys stay out of the master's windows; N selects the new channel; the focus in a strip selects it", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Maximizer" }).click();
  await page.getByRole("button", { name: /^Maximizer.*Master$/ }).click();
  const win = page.getByRole("dialog", { name: /Maximizer/ });
  await expect(win).toBeVisible();
  await win.focus();
  const s0 = await seen(page);
  for (const k of ["n", "m", "s", "u", "0"]) await page.keyboard.press(k);
  let s = await seen(page);
  expect(s.tracks).toHaveLength(1);
  expect(s.steps).toBe(s0.steps);
  await page.keyboard.press("Escape");

  // N: a new channel, selected.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("n");
  s = await seen(page);
  expect(s.tracks).toHaveLength(2);
  expect(s.selected).toBe(s.tracks[1]!.id);
  await expect(page.getByRole("listitem", { name: "Channel 2, Channel 2" })).toHaveClass(/md-sel/);
  // Tabbing into another strip selects it.
  await page.getByRole("button", { name: /^Utility, Channel 1$/ }).focus();
  expect((await seen(page)).selected).toBe(s.tracks[0]!.id);
  // With nothing selected, 0 says how to select one.
  await page.evaluate(() => (window as unknown as { mdSession: { selectStrip(id: string | null): void } }).mdSession.selectStrip(null));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("0");
  await expect(page.getByTestId("status")).toHaveText("Select a strip first: click it, or press ← or →.");
});

test("the meters: after a steady tone the peak line holds from when the level drops, then falls", async ({ page }) => {
  // 3 s of a 1 kHz tone at half scale (−6 dBFS), then 2 s of silence.
  const rate = 48_000;
  const x = new Float64Array(5 * rate);
  for (let i = 0; i < 3 * rate; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate);
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([{ name: "Steady.wav", mimeType: "audio/wav", buffer: monoWav(x, rate) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Steady");
  await page.getByRole("tab", { name: "Desk" }).click();
  const meter = page.getByRole("img", { name: /^Steady level/ });
  const rest = await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Space");
  await expect(page.getByRole("img", { name: /^Steady level: left -/ })).toBeVisible({ timeout: 5_000 });
  // The tone ends: the bar drops at once, and the line stays where the peak was.
  await expect(page.getByRole("img", { name: "Steady level: left silent, right silent" })).toBeVisible({ timeout: 6_000 });
  await page.waitForTimeout(500);
  expect(await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(rest);
  // 1.2 s of hold and about 1.3 s of falling later it is gone, still playing or not.
  await page.waitForTimeout(2_600);
  expect(await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).toBe(rest);
});

test("the meters: the peak line goes at Stop, and the Guide on a meter shows the meter's card", async ({ page }) => {
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  const meter = page.getByRole("img", { name: /^Tone level/ });
  const rest = await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Space");
  await expect(page.getByRole("img", { name: /^Tone level: left -/ })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(300);
  expect(await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(rest);
  await page.keyboard.press("Space");
  await expect(page.getByRole("img", { name: "Tone level: left silent, right silent" })).toBeVisible();
  await page.waitForTimeout(200);
  expect(await meter.evaluate((c) => (c as HTMLCanvasElement).toDataURL())).toBe(rest);

  await page.keyboard.press("h");
  await meter.hover();
  await expect(page.getByTestId("guide-card").getByRole("heading")).toHaveText("Meter");
});
