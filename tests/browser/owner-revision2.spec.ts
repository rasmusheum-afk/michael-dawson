import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The owner's notes of 2026-12-10, quick fixes and group buses, with real pointer and key events:
// fader colours by strip kind, tinted strips, drawn format icons, no Bar 1 button, Space past the
// end, and group buses from the blue-teal + between the master and the auxes.

type S = { mdSession: { playing: boolean; room: string; view: { playhead: number }; project: { rate: number; tracks: { id: string; out?: string }[]; groups?: { id: string; name: string; gain: number }[] } } };
const ses = (page: Page) => page.evaluate(() => { const s = (window as unknown as S).mdSession; return { playing: s.playing, playhead: s.view.playhead, rate: s.project.rate, outs: s.project.tracks.map((t) => t.out ?? null), groups: (s.project.groups ?? []).map((g) => g.name) }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
});

test("Space past the end plays again from where the playhead was set", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Short.wav", mimeType: "audio/wav", buffer: sineWav(1, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Short");
  const start = (await ses(page)).playhead;
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Space");
  await expect.poll(async () => (await ses(page)).playing).toBe(true);
  // It plays to the end and stops there.
  await expect.poll(async () => (await ses(page)).playing, { timeout: 8000 }).toBe(false);
  expect((await ses(page)).playhead).toBeGreaterThan(start);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await ses(page)).playing).toBe(true);
  // It started over from the place it was set, not past the end.
  const now = await ses(page);
  expect(now.playhead).toBeLessThan(start + now.rate);
  await page.keyboard.press("Space");
  // There is no Bar 1 button: the pre-roll is simply there.
  await expect(page.getByTestId("bar-one")).toHaveCount(0);
});

test("faders are white, crimson, blue-teal and green; group buses come from the blue + and take channels", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Kick.wav", mimeType: "audio/wav", buffer: sineWav(1, 60) }, { name: "Snare.wav", mimeType: "audio/wav", buffer: sineWav(1, 200) }]);
  await expect(page.getByTestId("channel-1")).toContainText("Snare");
  await page.keyboard.press("@");
  await expect.poll(async () => page.evaluate(() => (window as unknown as S).mdSession.room)).toBe("desk");
  // The blue-teal + sits between the master and the auxes.
  const order = await page.evaluate(() => [...document.querySelectorAll(".md-console > [role=list]")].map((e) => e.getAttribute("aria-label")));
  expect(order).toEqual(["Channels", "Master", "Group buses", "Auxes"]);
  await page.getByRole("button", { name: "New group bus" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await expect.poll(async () => (await ses(page)).groups).toEqual(["Group 1"]);
  const cap = (sel: string) => page.locator(`${sel} .md-cap`).first().evaluate((e) => getComputedStyle(e).getPropertyValue("--c").trim().toLowerCase());
  expect(await cap('[aria-label^="Channel 1"]')).toBe("#f3eef2");
  expect(await cap(".md-master")).toBe("#e0284f");
  // The master's cap is painted in it, light and shade in its own hue (an older amber rule won).
  expect(await page.locator(".md-master .md-cap").first().evaluate((e) => getComputedStyle(e).backgroundImage)).toBe("linear-gradient(rgb(245, 112, 141), rgb(224, 40, 79) 46%, rgb(181, 28, 62))");
  expect(await cap('[aria-label^="Group bus G1"]')).toBe("#22b8c8");
  expect(await cap('[aria-label^="Aux A1"]')).toBe("#3fd18a");
  const strip = (name: string) => page.getByRole("listitem", { name });
  // Each kind's own colour, and a tinted, darker strip.
  const bg = (name: string) => strip(name).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await bg("Group bus G1, Group 1")).toBe("rgb(13, 29, 32)");
  expect(await bg("Aux A1, Aux 1")).toBe("rgb(13, 31, 21)");
  expect(await page.locator(".md-master").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(33, 12, 19)");
  // The format switch draws its three choices, named for screen readers.
  for (const name of ["Mono", "Stereo", "Binaural"]) {
    const b = page.getByRole("radio", { name: new RegExp(`^${name}`) });
    await expect(b.locator("svg")).toHaveCount(1);
    expect((await b.innerText()).trim()).not.toContain(name.slice(0, 3));
  }
  // Send Kick to the group from its output button, then back.
  await strip("Channel 1, Kick").getByTestId("strip-out").click();
  await page.getByRole("menuitemradio", { name: /G1 · Group 1/ }).click();
  await expect.poll(async () => (await ses(page)).outs).toEqual([expect.any(String), null]);
  await expect(strip("Channel 1, Kick").getByTestId("strip-out")).toHaveText("→ Group 1");
  // The group takes the live modules only.
  await strip("Group bus G1, Group 1").getByRole("button", { name: /Add module to Group 1/ }).click();
  await expect(page.locator('[role="menuitem"]:not([disabled])')).toHaveText(["EQ", "Compressor", "Saturation"]); // Sat goes on every strip (owner's list, 2026-12-19)
  await page.keyboard.press("Escape");
  // ⌘Z undoes the routing as one step.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await ses(page)).outs).toEqual([null, null]);
});

test("type: the three inlined families, the serif on the wordmark and window titles, licences in Settings", async ({ page }) => {
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
  });
  expect(new Set(loaded)).toEqual(new Set(["Manrope", "DM Mono", "Instrument Serif"]));
  const family = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).fontFamily);
  expect(await family(".md-wordmark")).toMatch(/^"?Instrument Serif"?,/);
  expect(await family("body")).toMatch(/^"?Manrope"?,/);
  await page.getByRole("button", { name: "Settings" }).click();
  expect(await family('[role="dialog"][aria-label="Settings"] header b')).toMatch(/^"?Instrument Serif"?,/);
  await expect(page.getByTestId("font-licences")).toContainText("SIL Open Font License 1.1");
  await expect(page.getByTestId("font-licences")).toContainText("Copyright 2018 The Manrope Project Authors");
});

test("a new Compressor and EQ have Auto-gain on, read its gain while playing, and switch it off in one step", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(6, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  await page.keyboard.press("@");
  await expect.poll(async () => page.evaluate(() => (window as unknown as S).mdSession.room)).toBe("desk");
  const undo = () => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "Compressor", exact: true }).click();
  await page.getByRole("button", { name: "Compressor, Bass" }).click();
  const win = page.getByRole("dialog", { name: /^Compressor/ });
  await expect(win).toBeVisible();
  const box = win.getByTestId("auto-gain");
  await expect(box).toBeChecked();
  // On, it makes up what the compressor takes away, as the artifact's auto gain-match does:
  // manual makeup waits, and the figures say what is applied.
  const makeup = win.getByTestId("comp-makeupDb");
  await expect(makeup).toBeDisabled();
  const match = win.getByTestId("comp-stats").locator(".md-loom-t").nth(2);
  await expect(match).toContainText("applied to the output", { timeout: 10_000 });
  await expect.poll(async () => parseFloat((await match.locator("b").innerText()).replace("−", "-")), { timeout: 10_000 }).toBeGreaterThan(3);
  // And playing, the chain holds the channel up by about as much.
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  await expect.poll(() => page.evaluate(() => { const s = (window as unknown as { mdSession: { project: { tracks: { id: string }[] }; autoGainDb(t: string, i: number): number } }).mdSession; return s.autoGainDb(s.project.tracks[0]!.id, 0); }), { timeout: 6_000 }).toBeGreaterThan(3);
  await page.getByRole("button", { name: "Stop", exact: true }).first().click();
  await box.click();
  await expect.poll(undo).toBe("Auto-gain off · Compressor · Bass");
  await expect(box).not.toBeChecked();
  await expect(makeup).toBeEnabled();
  await expect(match).toContainText("manual makeup");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toBeChecked();
  await page.keyboard.press("Escape");
  // The EQ's window has the same switch, on from the start.
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "EQ", exact: true }).click();
  await page.getByRole("button", { name: "EQ, Bass" }).click();
  await expect(page.getByRole("dialog", { name: /^EQ/ }).getByTestId("auto-gain")).toBeChecked();
});

test("one menu at a time: large windows that move; the EQ and the Noise editor over 75% of the screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(3, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  await page.keyboard.press("@");
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "EQ", exact: true }).click();
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "Compressor", exact: true }).click();

  // The EQ takes at least 75% of the screen, and its graph fills most of it.
  await page.getByRole("button", { name: "EQ, Bass" }).click();
  const eq = page.getByRole("dialog", { name: /^EQ, channel/ });
  const e = (await eq.boundingBox())!;
  expect(e.width * e.height).toBeGreaterThanOrEqual(0.75 * 1280 * 800);
  const g = (await page.getByTestId("eq-graph").boundingBox())!;
  expect(g.width).toBeGreaterThan(e.width - 40);
  expect(g.height).toBeGreaterThan(280);
  // The window's body does not scroll, so the wheel over a point is only ever its width.
  expect(await eq.locator(".md-wbody").evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);

  // Its header drags it; ⌥⇧ and an arrow move it 24 px.
  await page.mouse.move(e.x + e.width / 2, e.y + 20);
  await page.mouse.down();
  await page.mouse.move(e.x + e.width / 2 - 60, e.y + 50, { steps: 4 });
  await page.mouse.up();
  const moved = (await eq.boundingBox())!;
  expect(Math.round(moved.x - e.x)).toBe(-60);
  expect(Math.round(moved.y - e.y)).toBe(30);
  await page.getByTestId("eq-graph").focus();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  expect(Math.round((await eq.boundingBox())!.x - moved.x)).toBe(24);

  // The EQ covers the Desk: Esc closes it. A module window leaves the strip in view, and opening
  // another module from there closes it; History closes a window, the Library closes History,
  // and History closes the Library.
  await page.keyboard.press("Escape");
  await expect(eq).toHaveCount(0);
  await page.getByRole("button", { name: "Compressor, Bass" }).click();
  const comp = page.getByRole("dialog", { name: /^Compressor, channel/ });
  await expect(comp).toBeVisible();
  expect((await comp.boundingBox())!.width).toBeGreaterThan(0.6 * 1280);
  await page.getByRole("button", { name: "EQ, Bass" }).click();
  await expect(comp).toHaveCount(0);
  await expect(eq).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Compressor, Bass" }).click();
  await expect(comp).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(comp).toHaveCount(0);
  const hist = page.getByTestId("history");
  await expect(hist).toBeVisible();
  expect((await hist.boundingBox())!.width).toBeGreaterThan(600);
  await page.getByTestId("library-button").click();
  await expect(hist).toHaveCount(0);
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await expect(lib).toBeVisible();
  expect((await lib.boundingBox())!.width).toBeGreaterThanOrEqual(0.75 * 1280);
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(lib).toHaveCount(0);
  await expect(hist).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hist).toHaveCount(0);

  // On the Deck, a clip's Noise editor is as large, and Render and Discard sit in its header
  // while the FX card steps aside.
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] }; view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id], tier: 1, area: null });
  });
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  await page.getByTestId("fx-add-noise").click();
  const noise = page.getByRole("dialog", { name: /^Noise editor, clip/ });
  await expect(noise).toBeVisible();
  const n = (await noise.boundingBox())!;
  expect(n.width * n.height).toBeGreaterThanOrEqual(0.75 * 1280 * 800);
  expect((await page.getByTestId("noise-spectrogram").boundingBox())!.height).toBeGreaterThan(250);
  await expect(page.getByTestId("fx-card")).toBeHidden();
  await noise.getByTestId("fx-discard").click();
  await expect(noise).toHaveCount(0);
  await expect(page.getByTestId("fx-card")).toBeVisible();
});

test("EQ points below 100 Hz are low shelves and above 5 kHz high shelves; number keys pick points while the EQ is open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(3, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  type B = { kind: string; freq: number };
  const bands = () => page.evaluate(() => ((window as unknown as { mdSession: { project: { tracks: { modules: { bands?: B[] }[] }[] } } }).mdSession.project.tracks[0]!.modules[0]?.bands ?? []).map((b) => ({ kind: b.kind, freq: b.freq })));
  const tier = () => page.evaluate(() => (window as unknown as { mdSession: { view: { tier: number } } }).mdSession.view.tier);
  await page.keyboard.press("@");
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "EQ", exact: true }).click();
  await page.getByRole("button", { name: "EQ, Bass" }).click();
  const win = page.getByRole("dialog", { name: /^EQ, channel/ });
  const g = (await page.getByTestId("eq-graph").boundingBox())!;
  // The axis runs from 10 Hz to 22 kHz on a log scale while every region has its own room.
  const x = (f: number) => g.x + (g.width * Math.log(f / 10)) / Math.log(2200);
  await page.mouse.dblclick(x(50), g.y + g.height * 0.3);
  await page.mouse.dblclick(x(1000), g.y + g.height * 0.3);
  await page.mouse.dblclick(x(10_000), g.y + g.height * 0.7);
  await expect.poll(async () => (await bands()).map((b) => b.kind)).toEqual(["lowshelf", "peaking", "highshelf"]);
  const shape = win.getByRole("combobox").filter({ has: page.locator("option[value=peaking]") });
  // 1, 2 and 3 pick the points by their numbers; 9 says there is no such point.
  await page.keyboard.press("1");
  await expect(shape).toHaveValue("lowshelf");
  await page.keyboard.press("2");
  await expect(shape).toHaveValue("peaking");
  await page.keyboard.press("3");
  await expect(shape).toHaveValue("highshelf");
  await page.keyboard.press("9");
  await expect(page.getByTestId("status")).toContainText("This EQ has 3 points: there is no point 9.");
  expect(await tier()).toBe(1);
  // Closed, the number keys are the Deck's set tiers again.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("2");
  await expect.poll(tier).toBe(2);
});

test("windows: I and Y from inside, Esc from anywhere, focus back to the tile, on screen after a resize", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(3, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  await page.keyboard.press("@");
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "Compressor", exact: true }).click();
  const tile = page.getByRole("button", { name: "Compressor, Bass" });
  await tile.click();
  const comp = page.getByRole("dialog", { name: /^Compressor, channel/ });
  await expect(comp).toBeFocused();
  // Below the top bar: the status line stays in view.
  const bar = (await page.locator(".md-topbar").boundingBox())!;
  expect((await comp.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  // ⌥⇧← moves the window from anywhere in it but a text or number field, a slider too.
  const attack = comp.getByRole("slider", { name: "Attack", exact: true });
  const x0 = (await comp.boundingBox())!.x;
  await attack.focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  expect((await comp.boundingBox())!.x).toBe(x0 - 24);
  await expect(attack).toHaveAttribute("aria-valuenow", "30");
  // Esc gives focus back to the tile.
  await comp.focus();
  await page.keyboard.press("Escape");
  await expect(comp).toHaveCount(0);
  await expect(tile).toBeFocused();
  // I from inside a window opens the Library in its place; Y from a History switch closes History.
  await tile.click();
  await expect(comp).toBeFocused();
  await page.keyboard.press("i");
  await expect(comp).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Audio Library" })).toBeVisible();
  await page.keyboard.press("y");
  const hist = page.getByTestId("history");
  await expect(hist).toBeVisible();
  await hist.getByRole("switch").first().focus();
  await page.keyboard.press("y");
  await expect(hist).toHaveCount(0);
  // Esc closes the open window even with the focus outside it.
  await tile.click();
  await page.getByRole("tab", { name: "Desk" }).focus();
  await page.keyboard.press("Escape");
  await expect(comp).toHaveCount(0);
  // Dragged to the right edge, then the browser window shrinks: the window comes back within reach.
  await tile.click();
  const b = (await comp.boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(1270, b.y + 20, { steps: 5 });
  await page.mouse.up();
  await page.setViewportSize({ width: 900, height: 640 });
  await expect.poll(async () => (await comp.boundingBox())!.x).toBeLessThanOrEqual(900 - 80);
  // In a number field the keys are the field's (they select by word there): the window stays.
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Add module to Bass" }).click();
  await page.getByRole("menuitem", { name: "Saturation", exact: true }).click();
  await page.getByRole("button", { name: "Saturation, Bass" }).click();
  const sat = page.getByRole("dialog", { name: /^Saturation, channel/ });
  // The typed Amount sits under Detail, as the Saturator demo has only the dial in view.
  await sat.locator("summary", { hasText: "Detail" }).click();
  const amount = sat.getByRole("spinbutton", { name: "Amount in %" });
  const sx = (await sat.boundingBox())!.x;
  await amount.focus();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  expect((await sat.boundingBox())!.x).toBe(sx);
});

test("Ø Polarity goes to the selected copy, not the original: the FX card follows the selection", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Kick.wav", mimeType: "audio/wav", buffer: sineWav(3, 110) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Kick");
  type K = { id: string; source: string; start: number; length: number };
  type T = { mdSession: { project: { rate: number; tracks: { clips: K[]; takes: K[] }[] }; view: { t0: number; pps: number; selectedClips: string[] }; fxHost: string | null } };
  const st = () => page.evaluate(() => { const s = (window as unknown as T).mdSession; const t = s.project.tracks[0]!; return { clips: t.clips.map((c) => ({ ...c })), takes: t.takes.map((k) => ({ ...k })), sel: s.view.selectedClips, host: s.fxHost, rate: s.project.rate, t0: s.view.t0, pps: s.view.pps }; });
  const canvas = page.getByTestId("deck-canvas");
  const x = async (t: number) => { const s = await st(); return ((t - s.t0) / s.rate) * s.pps; };
  const s0 = await st();
  const orig = s0.clips[0]!;
  // Select the clip, ⌘D: a copy right after it.
  await canvas.click({ position: { x: await x(orig.start + orig.length * 0.5), y: 108 + 14 } });
  await page.keyboard.press("ControlOrMeta+KeyD");
  await expect.poll(async () => (await st()).takes.length).toBe(1);
  const copy = (await st()).takes[0]!;
  expect(copy.start).toBe(orig.start + orig.length);
  // 0 fits the session, so both are on screen.
  await page.keyboard.press("0");
  // F on the original opens its card; clicking the copy moves the card to the copy.
  await canvas.click({ position: { x: await x(orig.start + orig.length * 0.5), y: 108 + 14 } });
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  expect((await st()).host).toBe(orig.id);
  await canvas.click({ position: { x: await x(copy.start + copy.length * 0.5), y: 108 + 14 } });
  await expect.poll(async () => (await st()).host).toBe(copy.id);
  await page.getByTestId("fx-add-polarity").click();
  await expect(page.getByTestId("status")).toContainText("Rendered", { timeout: 20_000 });
  const s1 = await st();
  // The original clip still plays its own file; the copy's stretch plays the new render.
  expect(s1.clips.map((c) => [c.id, c.source, c.start, c.length])).toEqual([[orig.id, orig.source, orig.start, orig.length]]);
  const over = s1.takes.filter((k) => k.start < orig.start + orig.length && k.start + k.length > orig.start);
  expect(over).toEqual([]);
  const rendered = s1.takes.filter((k) => k.source !== orig.source);
  expect(rendered.map((k) => [k.start, k.length])).toEqual([[copy.start, copy.length]]);
  // After Render the card is closed; F opens it on the new clip, and clicking empty space before
  // the clips closes it again.
  await expect(page.getByTestId("fx-card")).toHaveCount(0);
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  await canvas.click({ position: { x: await x(orig.start - s1.rate), y: 108 + 14 } });
  await expect(page.getByTestId("fx-card")).toHaveCount(0);
});
