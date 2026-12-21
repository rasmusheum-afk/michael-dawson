import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, the Desk (docs/spec/rooms/desk.md): strips, the fader, Utility, module tiles and their
// windows, driven with real pointer and key events. Every change is one named undo step.

type T = { id: string; name: string; gain: number; pan: number; mute: boolean; solo: boolean; utility: { db: number; bypass: boolean }; modules: { id: string; kind: string; bypass: boolean; bands?: unknown[]; nodes?: { in: number; out: number }[] }[] };

async function tracks(page: Page): Promise<T[]> {
  return page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: T[] } } }).mdSession.project.tracks);
}

async function undoLabel(page: Page): Promise<string | null> {
  return page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Desk" }).click();
  await expect(page.getByRole("tabpanel", { name: "The Desk" })).toBeVisible();
});

test("adds a strip from the ghost, opens a module window, bypasses with ⌥-click and removes it", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await expect(page.getByRole("listitem", { name: "Channel 1, Channel 1" })).toBeVisible();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  // The EQ drops at its drawn default position, before the compressor.
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["eq", "comp"]);

  await page.getByRole("button", { name: "Compressor, Channel 1" }).click();
  const win = page.getByRole("dialog", { name: "Compressor, channel 1 Channel 1" });
  await expect(win).toBeVisible();
  await expect(page.getByRole("button", { name: "Compressor, Channel 1" })).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.down("Alt");
  await page.getByRole("button", { name: "Compressor, Channel 1" }).click();
  await page.keyboard.up("Alt");
  expect((await tracks(page))[0]!.modules[1]!.bypass).toBe(true);
  expect(await undoLabel(page)).toBe("Bypass · Compressor · Channel 1");
  await expect(page.getByRole("button", { name: "Compressor, bypassed, Channel 1" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  expect((await tracks(page))[0]!.modules[1]!.bypass).toBe(false);

  await page.getByRole("button", { name: "Compressor, Channel 1" }).focus();
  await page.keyboard.press("Delete");
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["eq"]);
  await expect(win).toBeHidden();
  expect(await undoLabel(page)).toBe("Remove · Compressor · Channel 1");
  await page.screenshot({ path: "test-results/desk-strip.png" });
});

test("a fader drag is one step; keys step it; M and S toggle the selected strip", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  const fader = page.getByRole("slider", { name: "Fader, Channel 1" });
  const box = (await fader.boundingBox())!;
  const x = box.x + box.width / 2;
  const cap = box.y + box.height * (1 - 0.8); // 0 dB sits four-fifths up
  await page.mouse.move(x, cap);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x, cap + i * 6);
  await page.mouse.up();
  const t = (await tracks(page))[0]!;
  expect(t.gain).toBeLessThan(1);
  expect(await undoLabel(page)).toBe("Fader · Channel 1");
  const labels = await page.evaluate(() => (window as unknown as { mdSession: { history: { entries: { label: string }[] } } }).mdSession.history.entries.map((e) => e.label));
  expect(labels.filter((l) => l.startsWith("Fader"))).toHaveLength(1);

  await fader.focus();
  await page.keyboard.press("Home");
  expect((await tracks(page))[0]!.gain).toBe(1);
  // ↓ steps 1 dB (the Desk artifact), ⌥↓ 0.1 dB.
  await page.keyboard.press("ArrowDown");
  expect(20 * Math.log10((await tracks(page))[0]!.gain)).toBeCloseTo(-1, 6);
  await expect(fader).toHaveAttribute("aria-valuetext", "−1.0 dB");
  await page.keyboard.press("Alt+ArrowDown");
  expect(20 * Math.log10((await tracks(page))[0]!.gain)).toBeCloseTo(-1.1, 6);

  await page.getByRole("listitem", { name: "Channel 1, Channel 1" }).click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("m");
  expect((await tracks(page))[0]!.mute).toBe(true);
  await page.keyboard.press("s");
  expect((await tracks(page))[0]!.solo).toBe(true);
  await expect(page.getByRole("button", { name: "Mute Channel 1" })).toHaveAttribute("aria-pressed", "true");
});

test("dragging a module tile moves it in one step and undo restores the chain", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  for (const k of ["EQ", "Compressor"]) {
    await page.getByRole("button", { name: "Add module to Channel 1" }).click();
    await page.getByRole("menuitem", { name: k }).click();
  }
  const eq = (await page.getByRole("button", { name: "EQ, Channel 1" }).boundingBox())!;
  const comp = (await page.getByRole("button", { name: "Compressor, Channel 1" }).boundingBox())!;
  await page.mouse.move(eq.x + eq.width / 2, eq.y + eq.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(eq.x + eq.width / 2, eq.y + eq.height / 2 + ((comp.y - eq.y + comp.height * 0.4) * i) / 8);
  await page.mouse.up();
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["comp", "eq"]);
  expect(await undoLabel(page)).toBe("Move · EQ · Channel 1");
  await expect(page.getByRole("dialog")).toHaveCount(0); // a drag is not a click
  await page.keyboard.press("ControlOrMeta+z");
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["eq", "comp"]);
});

test("the EQ adds a point on double-click and the Compressor's threshold moves its transfer curve; Utility trims", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  for (const k of ["EQ", "Compressor"]) {
    await page.getByRole("button", { name: "Add module to Channel 1" }).click();
    await page.getByRole("menuitem", { name: k }).click();
  }
  await page.getByRole("button", { name: "EQ, Channel 1" }).click();
  // The graph is the Graph EQ artifact's: an application the keys and the pointer work in.
  const graph = page.getByRole("application", { name: /^Equaliser graph/ });
  await expect(graph).toHaveAttribute("aria-label", /^Equaliser graph with 0 points\./);
  const g = (await graph.boundingBox())!;
  await page.mouse.dblclick(g.x + g.width * 0.6, g.y + g.height * 0.3);
  const bands = (await tracks(page))[0]!.modules[0]!.bands as { freq: number; gainDb: number }[];
  expect(bands).toHaveLength(1);
  expect(bands[0]!.gainDb).toBeGreaterThan(3);
  expect(await undoLabel(page)).toBe("EQ add point · Channel 1");
  // Drag the point down: one step.
  await page.mouse.move(g.x + g.width * 0.6, g.y + g.height * 0.3);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(g.x + g.width * 0.6, g.y + g.height * 0.3 + i * 10);
  await page.mouse.up();
  const after = (await tracks(page))[0]!.modules[0]!.bands as { gainDb: number }[];
  expect(after[0]!.gainDb).toBeLessThan(bands[0]!.gainDb);
  expect(await undoLabel(page)).toBe("EQ point · Channel 1");
  await page.screenshot({ path: "test-results/desk-eq.png" });
  await page.getByRole("button", { name: "Close EQ" }).click();

  await page.getByRole("button", { name: "Compressor, Channel 1" }).click();
  const curve = page.getByRole("img", { name: /^Transfer curve/ });
  await expect(curve).toHaveAttribute("aria-label", /threshold −24\.0 LUFS, ratio 3\.0 to 1/);
  // A step down from the keyboard is one undo step, and the curve follows.
  await page.getByRole("slider", { name: "Threshold", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  expect((await tracks(page))[0]!.modules[1]! as unknown as { threshold: number }).toMatchObject({ threshold: -24.5 });
  expect(await undoLabel(page)).toBe("Compressor threshold · Channel 1");
  await expect(curve).toHaveAttribute("aria-label", /threshold −24\.5 LUFS/);
  await page.screenshot({ path: "test-results/desk-comp.png" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Utility, Channel 1" }).click();
  await page.getByRole("slider", { name: "Utility gain, Channel 1" }).focus();
  await page.keyboard.press("ArrowUp");
  expect((await tracks(page))[0]!.utility.db).toBe(0.5);
  expect(await undoLabel(page)).toBe("Utility · Channel 1");
});

test("renames a strip with a double-click and refuses an empty name", async ({ page }) => {
  await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: /^Channel 1: double-click/ }).dblclick();
  const input = page.getByRole("textbox", { name: "Name of channel 1" });
  await input.fill("Bass");
  await input.press("Enter");
  expect((await tracks(page))[0]!.name).toBe("Bass");
  await page.getByRole("button", { name: /^Bass: double-click/ }).dblclick();
  await page.getByRole("textbox", { name: "Name of channel 1" }).fill("  ");
  await page.getByRole("textbox", { name: "Name of channel 1" }).press("Enter");
  await expect(page.getByTestId("status")).toHaveText("A strip needs a name. Type at least one letter.");
  expect((await tracks(page))[0]!.name).toBe("Bass");
});

test("plays imported audio through the Desk with a compressor working and the meters moving", async ({ page }) => {
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Tone" }).click();
  const win = page.getByRole("dialog", { name: /^Compressor/ });
  // The lanes and figures are drawn from what the compressor hears.
  await expect(win.getByTestId("comp-status")).toHaveText(/^Drawn for the settings shown/, { timeout: 10_000 });
  await expect(win.getByTestId("comp-stats")).toContainText("LUFS");
  // Threshold to −40 LUFS: the loud tone is held down while playing.
  await win.getByTestId("comp-threshold").focus();
  for (let i = 0; i < 32; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => ((await tracks(page))[0]!.modules[0]! as unknown as { threshold: number }).threshold).toBe(-40);
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => { const s = (window as unknown as { mdSession: { project: { tracks: { id: string }[] }; compGain(t: string, i: number): number } }).mdSession; return s.compGain(s.project.tracks[0]!.id, 0); }), { timeout: 6_000 }).toBeLessThan(-6);
  await expect(page.getByRole("img", { name: /^Tone level: left -/ })).toBeVisible({ timeout: 5_000 });
  await page.screenshot({ path: "test-results/desk-playing.png" });
  await page.keyboard.press("Escape");
});

test("an aux with Reverb: sends feed it, it renders in the background, and changing it marks every feeder out of date", async ({ page }) => {
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([
    { name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(2, 110) },
    { name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(2, 440) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Keys");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await expect(page.getByRole("listitem", { name: "Aux A1, Aux 1" })).toBeVisible();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  // An aux takes EQ, Compressor, Saturation, Bloom, Chorus, Delay and Reverb (version 8); nothing else is shown.
  await expect(page.locator('[role="menuitem"]:not([disabled])')).toHaveText([/^EQ/, /^Compressor/, /^Saturation/, /^Bloom/, /^Chorus/, /^Delay/, /^Reverb/]);
  await page.getByRole("menuitem", { name: "Reverb" }).click();

  for (const ch of ["Bass", "Keys"]) {
    await page.getByRole("button", { name: `Send, no sends, ${ch}` }).click();
    const send = page.getByRole("slider", { name: `Send to Aux 1, ${ch}` });
    await send.focus();
    await page.keyboard.press("Home"); // 0 dB
    await page.keyboard.press("Escape");
  }
  const sends = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { sends: { db: number }[] }[] } } }).mdSession.project.tracks.map((t) => t.sends.map((s) => s.db)));
  expect(sends).toEqual([[0], [0]]);
  expect(await undoLabel(page)).toBe("Send · Keys to Aux 1");

  // The render lands in the background; the tiles lose their out-of-date look.
  await expect(page.getByRole("button", { name: "Reverb, Aux 1" })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Send, sends to Aux 1, Bass" })).toBeVisible();

  // (Reverb's window is the owner's Quad Reverb: a dial's ↑ is one step 300 ms after the last key.)
  await page.getByRole("button", { name: "Reverb, Aux 1" }).click();
  await page.getByTestId("reverb-hall-decay").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => undoLabel(page)).toBe("Hall decay · Reverb · Aux 1");
  // Both channels that feed the aux are now out of date, then render again.
  await expect(page.getByRole("button", { name: "Send, sends to Aux 1, out of date, Bass" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send, sends to Aux 1, out of date, Keys" })).toBeVisible();
  await page.screenshot({ path: "test-results/desk-aux-hatched.png" });
  await expect(page.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Send, sends to Aux 1, Keys" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("reverb")).toHaveCount(0);

  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("img", { name: /^Aux 1 level: left -/ })).toBeVisible({ timeout: 5_000 });
  await page.screenshot({ path: "test-results/desk-aux.png" });
});

test("rides the fader: hold A and click arms its lane, a pass while playing becomes a take, and the fader then moves by itself", async ({ page }) => {
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  const fader = page.getByRole("slider", { name: /^Fader, Tone/ });
  await page.keyboard.down("a");
  await fader.click();
  await page.keyboard.up("a");
  await expect(fader).toHaveAccessibleName("Fader, Tone, armed");
  expect(await undoLabel(page)).toBe("Lane · Fader · Tone");
  expect((await tracks(page))[0]!.gain).toBe(1); // arming is not a fader move

  await page.getByRole("button", { name: "Play" }).click();
  await page.waitForTimeout(400);
  const box = (await fader.boundingBox())!;
  const x = box.x + box.width / 2;
  const y0 = box.y + box.height * 0.2;
  await page.mouse.move(x, y0);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(x, y0 + i * 4);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape"); // stop
  await expect(page.getByTestId("ride-strip")).toBeVisible();
  expect((await tracks(page))[0]!.gain).toBe(1); // the static fader did not move
  await page.getByRole("button", { name: "High" }).click();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("ride-strip")).toBeHidden();
  expect(await undoLabel(page)).toBe("Ride · Fader · Tone");
  const lane = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { lanes: { passes: { at: number; db: number }[][]; active: number }[] }[] } } }).mdSession.project.tracks[0]!.lanes[0]!);
  expect(lane.passes).toHaveLength(1);
  expect(lane.active).toBe(0);
  const pts = lane.passes[0]!;
  expect(pts.length).toBeGreaterThan(3);
  expect(Math.min(...pts.map((q) => q.db))).toBeLessThan(-3);
  // The ride sits where it was heard: after bar 1 (4.8 s, where play began), inside two seconds.
  expect(pts[1]!.at).toBeGreaterThan(230_400);
  expect(pts[pts.length - 1]!.at).toBeLessThan(230_400 + 48_000 * 2.5);

  // Replaying from bar 1, the automated fader moves by itself.
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: object): void } }).mdSession;
    s.setView({ ...s.view, playhead: 230_400 });
  });
  await page.getByRole("button", { name: "Play" }).click();
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    seen.add((await fader.getAttribute("aria-valuenow")) ?? "");
    await page.waitForTimeout(80);
  }
  await page.keyboard.press("Escape");
  expect(seen.size).toBeGreaterThan(2);
  await expect(fader).toHaveAccessibleName("Fader, Tone, automated, armed");
});

test("owner's notes: @ switches rooms, the module menu is on top, ⌥-drag and ⌘C/⌘V copy a tile's settings", async ({ page }) => {
  // @ steps Desk → Automation → Deck → Desk.
  await page.keyboard.press("@");
  await expect(page.getByRole("tabpanel", { name: "Automation" })).toBeVisible();
  await page.keyboard.press("@");
  await expect(page.getByRole("tabpanel", { name: "The Deck" })).toBeVisible();
  await page.keyboard.press("@");
  await expect(page.getByRole("tabpanel", { name: "The Desk" })).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "New channel" }).click();
  await page.getByRole("button", { name: "Add module to Channel 2" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  // The menu of channel 1 is clickable over channel 2's tiles.
  await page.getByRole("button", { name: "Add module to Channel 1" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click({ trial: false });
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["comp"]);

  // ⌥-drag the compressor onto channel 3.
  const tile = page.getByRole("button", { name: /^Compressor, Channel 1/ });
  const from = (await tile.boundingBox())!;
  const to = (await page.getByRole("listitem", { name: /^Channel 3/ }).boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + from.width / 2 + ((to.x + to.width / 2 - from.x - from.width / 2) * i) / 10, from.y + from.height / 2);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(await undoLabel(page)).toBe("Copy · Compressor · Channel 1 → Channel 3");
  expect((await tracks(page))[2]!.modules.map((m) => m.kind)).toEqual(["comp"]);
  expect((await tracks(page))[0]!.modules[0]!.bypass).toBe(false); // the drag did not bypass

  // ⌘C on channel 2's EQ, select channel 1, ⌘V.
  await page.getByRole("button", { name: /^EQ, Channel 2/ }).focus();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("status")).toHaveText("Copied EQ from Channel 2. Select another strip and press ⌘V.");
  await page.getByRole("button", { name: /^Channel 1: double-click/ }).click();
  await page.keyboard.press("ControlOrMeta+v");
  expect(await undoLabel(page)).toBe("Copy · EQ · Channel 2 → Channel 1");
  expect((await tracks(page))[0]!.modules.map((m) => m.kind)).toEqual(["eq", "comp"]);
});
