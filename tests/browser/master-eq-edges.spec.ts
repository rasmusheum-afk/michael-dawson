import { expect, test, type Locator, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Edge cases for the Master EQ's window (docs/spec/modules/master-eq.md; draft pp. 73–75), with
// real pointer and key events. The store is only read, never driven.

type Band = { kind: string; freq: number; gainDb: number; q: number; on: boolean; acts: string; dynamic: { dir: string; thresholdDb: number; rangeDb: number } | null };
type W = { mdSession: { view: { selectedClips: string[] }; history: { undoLabel: string; entries: unknown[] }; project: { tracks: { clips: unknown[] }[]; master?: { modules: { kind: string; bypass: boolean; bands?: Band[] }[] } } } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const m = s.project.master?.modules.find((x) => x.kind === "meq");
  return { bands: m?.bands ?? [], bypass: m?.bypass ?? null, undo: s.history.undoLabel, n: s.history.entries.length, clips: s.project.tracks.reduce((a, t) => a + t.clips.length, 0), sel: s.view.selectedClips };
});

// The graph's drawing size (MasterEqWindow.tsx): it fills what the large window leaves (owner's
// notes, 2026-12-10), so it is measured when the window opens; ±18 dB, 20 Hz to 20 kHz.
let GW = 440;
let GH = 200;
const xOf = (f: number) => (Math.log(f / 20) / Math.log(1000)) * GW;
const yOf = (db: number) => GH / 2 - (db / 18) * (GH / 2 - 10);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function open(page: Page): Promise<{ win: Locator; master: Locator; graph: Locator }> {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // A stereo file.
  await page.getByTestId("import-input").setInputFiles([{ name: "Wide.wav", mimeType: "audio/wav", buffer: sineWav(3, 220, 48_000, 0.5, 2) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Wide");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name: "Master EQ" }).click();
  await expect(page.getByTestId("status")).toContainText("Add Master EQ · Master");
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  const win = page.getByRole("dialog", { name: "Master EQ, Master" });
  await expect(win).toBeVisible();
  const graph = page.getByTestId("meq-graph");
  const gb = (await graph.boundingBox())!;
  GW = gb.width;
  GH = gb.height;
  return { win, master, graph };
}

test("meq: double-click on the graph adds a bell where clicked, one named step", async ({ page }) => {
  const { win, graph } = await open(page);
  const before = await state(page);
  const box = (await graph.boundingBox())!;
  // The Master EQ takes most of the screen (owner's notes, 2026-12-10).
  expect(box.width).toBeGreaterThan(0.7 * page.viewportSize()!.width);
  await page.mouse.dblclick(box.x + xOf(2000) * (box.width / GW), box.y + yOf(6) * (box.height / GH));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  const s = await state(page);
  expect(s.bands).toHaveLength(1);
  expect(s.bands[0]!.kind).toBe("peaking");
  expect(Math.abs(Math.log2(s.bands[0]!.freq / 2000))).toBeLessThan(0.05);
  expect(Math.abs(s.bands[0]!.gainDb - 6)).toBeLessThan(0.4);
  expect(s.n).toBe(before.n + 1);
  expect(s.undo).toBe("Master EQ · add Bell");
  // The new band is selected: the panel shows it.
  await expect(win.getByRole("spinbutton", { name: /Frequency/ })).toBeVisible();
  // Double-click on the handle itself does not add a second band (draft p. 74: it resets it).
  await page.mouse.dblclick(box.x + xOf(s.bands[0]!.freq), box.y + yOf(s.bands[0]!.gainDb));
  const t = await state(page);
  expect(t.bands).toHaveLength(1);
  console.log(`dblclick on handle: gain ${s.bands[0]!.gainDb} → ${t.bands[0]!.gainDb} (draft p. 74 says it resets)`);
  expect.soft(t.bands[0]!.gainDb, "draft p. 74: double-click a band to reset it").toBe(0);
  // Drag a handle (draft p. 74: "Drag to move it").
  await page.mouse.move(box.x + xOf(t.bands[0]!.freq), box.y + yOf(t.bands[0]!.gainDb));
  await page.mouse.down();
  await page.mouse.move(box.x + xOf(500), box.y + yOf(-6), { steps: 6 });
  await page.mouse.up();
  const u = await state(page);
  console.log(`drag handle: ${t.bands[0]!.freq} Hz ${t.bands[0]!.gainDb} dB → ${u.bands[0]!.freq} Hz ${u.bands[0]!.gainDb} dB, steps ${u.n - t.n}`);
  expect.soft(u.bands[0]!.freq, "draft p. 74: drag a handle to move it").toBeLessThan(1000);
  await page.screenshot({ path: "test-results/master-eq-dblclick.png" });
});

test("meq: Add buttons and band chips by keyboard; arrows nudge; Delete on the graph removes the band and never reaches the Deck", async ({ page }) => {
  const { win, graph } = await open(page);
  // Tab from the window into the Add row.
  const bell = win.getByRole("button", { name: "+ Bell" });
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  await page.keyboard.press("Tab"); // + Low shelf
  await expect(win.getByRole("button", { name: "+ Low shelf" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Low shelf");
  expect((await state(page)).bands.map((b) => b.kind)).toEqual(["peaking", "lowshelf"]);
  // Chip 1 by keyboard selects band 1, chip 1 again deselects.
  const chip1 = win.getByRole("button", { name: /^Band 1:/ });
  await chip1.focus();
  await page.keyboard.press("Enter");
  await expect(chip1).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByRole("button", { name: /^Band 2:/ })).toHaveAttribute("aria-pressed", "false");
  // Arrows on the graph: up 0.5 dB, ⌥ up 0.1 dB, right a semitone; each is one step.
  const n0 = (await state(page)).n;
  await graph.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("ArrowRight");
  const s = await state(page);
  expect(s.bands[0]!.gainDb).toBeCloseTo(0.6, 5);
  expect(s.bands[0]!.freq).toBe(Math.round(1000 * 2 ** (1 / 12)));
  expect(s.n).toBe(n0 + 3);
  expect(s.undo).toBe("Master EQ · band");
  // Delete on the graph removes band 1 only, and the Deck keeps its clip.
  const clips = s.clips;
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toContainText("Master EQ · remove band");
  const t = await state(page);
  expect(t.bands.map((b) => b.kind)).toEqual(["lowshelf"]);
  expect(t.clips).toBe(clips);
  expect(t.n).toBe(s.n + 1);
  // Delete again with nothing selected: nothing happens, nothing reaches the Deck.
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  const u = await state(page);
  expect(u.n).toBe(t.n);
  expect(u.clips).toBe(clips);
  await expect(page.getByTestId("status")).not.toContainText("Select a clip");
  // The graph is reachable by Tab, and its focus ring shows.
  await win.getByRole("button", { name: "Close Master EQ" }).focus();
  await page.keyboard.press("Tab");
  await expect(graph).toBeFocused();
  await page.screenshot({ path: "test-results/master-eq-keyboard.png" });
  // Esc closes the window, and focus does not fall into the void.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  const active = await page.evaluate(() => document.activeElement?.tagName + " " + (document.activeElement?.getAttribute("aria-label") ?? ""));
  console.log(`focus after Esc: ${active}`);
  expect.soft(active, "focus returns to the MEQ tile after Esc").toMatch(/Master EQ/);
});

test("meq: Acts on Both / Middle / Sides changes the graph, its name and the handle letters", async ({ page }) => {
  const { win, graph } = await open(page);
  await win.getByRole("button", { name: "+ Bell" }).click();
  // A visible change: raise the bell to +6 dB through the Gain field.
  const gain = win.getByRole("spinbutton", { name: /^Gain/ });
  await gain.fill("6");
  await gain.press("Enter");
  await expect.poll(async () => (await state(page)).bands[0]!.gainDb).toBe(6);
  const lines = graph.locator("polyline");
  await expect(lines).toHaveCount(1);
  await expect(graph).not.toHaveAttribute("aria-label", /solid line/);
  await expect(graph.locator("g text").first()).toHaveText("1");
  // Middle: two lines, Middle solid with the bell, Sides dashed and flat; the handle says M.
  await win.getByRole("radio", { name: "Middle" }).check();
  await expect(page.getByTestId("status")).toContainText("Master EQ · acts on Middle");
  expect((await state(page)).undo).toBe("Master EQ · acts on Middle");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).not.toHaveAttribute("stroke-dasharray", /.+/);
  await expect(lines.nth(1)).toHaveAttribute("stroke-dasharray", /\d/);
  const ys = async (i: number) => (await lines.nth(i).getAttribute("points"))!.split(" ").map((p) => Number(p.split(",")[1]));
  expect(Math.min(...(await ys(0)))).toBeLessThan(yOf(5));
  expect(Math.min(...(await ys(1)))).toBeCloseTo(yOf(0), 0);
  await expect.soft(graph, "the band list and the line key are separate sentences").toHaveAttribute("aria-label", /Band 1: Bell at 1.00 kHz, \+6(\.0)? dB, Middle\. Middle is the solid line, Sides the dashed one\./);
  await expect(graph.locator("g text").first()).toHaveText("M");
  await expect(win.getByRole("button", { name: /^Band 1:/ })).toContainText("· M");
  await page.screenshot({ path: "test-results/master-eq-mid.png" });
  // Sides: the bell moves to the dashed line; the handle says S and is hollow.
  await win.getByRole("radio", { name: "Sides" }).check();
  await expect(page.getByTestId("status")).toContainText("Master EQ · acts on Sides");
  expect(Math.min(...(await ys(0)))).toBeCloseTo(yOf(0), 0);
  expect(Math.min(...(await ys(1)))).toBeLessThan(yOf(5));
  await expect(graph).toHaveAttribute("aria-label", /, Sides\.? Middle is the solid line/);
  await expect(graph.locator("g text").first()).toHaveText("S");
  const fill = await graph.locator("g circle").first().getAttribute("fill");
  expect(fill).toBe("var(--md-bg)");
  // The Middle/Sides tooltips carry Mid/Side (draft p. 73).
  await expect(win.locator("label[title='Mid']")).toHaveCount(1);
  await page.screenshot({ path: "test-results/master-eq-side.png" });
  // Both again: one line, the number back on the handle.
  await win.getByRole("radio", { name: "Both" }).check();
  await expect(lines).toHaveCount(1);
  await expect(graph.locator("g text").first()).toHaveText("1");
});

test("meq: Static/Dynamic, Louder/Quieter, Threshold, Range, active % after render, refusals, undo per edit", async ({ page }) => {
  const { win } = await open(page);
  await win.getByRole("button", { name: "+ Bell" }).click();
  const step = async (act: () => Promise<void>, label: string) => {
    const a = await state(page);
    await act();
    await expect.poll(async () => (await state(page)).undo).toBe(label);
    const b = await state(page);
    expect(b.n, label).toBe(a.n + 1);
    return b;
  };
  let s = await step(() => win.getByRole("radio", { name: "Dynamic" }).check(), "Master EQ · dynamic");
  expect(s.bands[0]!.dynamic).toEqual({ dir: "louder", thresholdDb: -30, rangeDb: -3 });
  s = await step(() => win.getByRole("radio", { name: "Quieter" }).check(), "Master EQ · quieter");
  expect(s.bands[0]!.dynamic!.dir).toBe("quieter");
  s = await step(() => win.getByRole("radio", { name: "Louder" }).check(), "Master EQ · louder");
  const thr = win.getByRole("spinbutton", { name: /Threshold/ });
  s = await step(async () => { await thr.fill("-45"); await thr.press("Enter"); }, "Master EQ · threshold");
  expect(s.bands[0]!.dynamic!.thresholdDb).toBe(-45);
  const range = win.getByRole("spinbutton", { name: /Range/ });
  s = await step(async () => { await range.fill("-6"); await range.press("Enter"); }, "Master EQ · range");
  expect(s.bands[0]!.dynamic!.rangeDb).toBe(-6);
  // The dashed handle for how far a dynamic band moves (p. 75).
  await expect(page.getByTestId("meq-graph").locator("g line[stroke-dasharray]")).toHaveCount(1);
  // Active % appears after the master renders. A band follows its own region, a sixth of an
  // octave either side (the Master EQ artifact's detector): a 220 Hz tone leaves 1 kHz silent…
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(page.getByTestId("meq-active")).toHaveText("active 0% of the song");
  // …and fills its own: at 220 Hz the steady −6 dBFS sine sits above −45 dB.
  const at = win.getByRole("spinbutton", { name: /Frequency/ });
  s = await step(async () => { await at.fill("220"); await at.press("Enter"); }, "Master EQ · frequency");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready", { timeout: 20_000 });
  await expect(page.getByTestId("meq-active")).toHaveText(/^active \d+% of the song$/);
  const pct = Number(/(\d+)%/.exec(await page.getByTestId("meq-active").innerText())![1]);
  console.log(`active: ${pct}%`);
  expect(pct).toBeGreaterThan(50);
  await expect(page.getByTestId("meq-readout")).toContainText("LUFS");
  // Out-of-range values: refused in words and nothing changes (pp. 6, 16). The other two bounces
  // finish first, so their message does not take the refusal's place.
  await expect(page.getByTestId("status")).toContainText("All three bounces are ready", { timeout: 30_000 });
  const before = await state(page);
  await thr.fill("20");
  await thr.press("Enter");
  await page.waitForTimeout(300);
  const after = await state(page);
  const status = await page.getByTestId("status").innerText();
  console.log(`threshold 20 → stored ${after.bands[0]!.dynamic!.thresholdDb}, status "${status}"`);
  expect.soft(after.bands[0]!.dynamic!.thresholdDb, "an out-of-range threshold changes nothing").toBe(-45);
  expect.soft(status, "an out-of-range threshold is refused in words").toContain("A threshold goes from −100 to 0 dB.");
  const freq = win.getByRole("spinbutton", { name: /Frequency/ });
  await freq.fill("50000");
  await freq.press("Enter");
  await page.waitForTimeout(300);
  const f2 = await state(page);
  const st2 = await page.getByTestId("status").innerText();
  console.log(`frequency 50000 → stored ${f2.bands[0]!.freq}, status "${st2}", steps +${f2.n - after.n}`);
  expect.soft(f2.bands[0]!.freq, "an out-of-range frequency changes nothing").toBe(before.bands[0]!.freq);
  // The 9th band is refused in words and changes nothing.
  for (let i = 0; i < 7; i++) await win.getByRole("button", { name: "+ High shelf" }).click();
  await expect.poll(async () => (await state(page)).bands.length).toBe(8);
  const full = await state(page);
  await win.getByRole("button", { name: "+ Bell" }).click();
  await expect(page.getByTestId("status")).toHaveText("The Master EQ holds at most 8 bands.");
  await expect(page.getByTestId("toast")).toHaveText("The Master EQ holds at most 8 bands.");
  const ref = await state(page);
  expect(ref.bands).toHaveLength(8);
  expect(ref.n).toBe(full.n);
  // The selection survives the refusal (it must not point at a ninth band that does not exist).
  const pressed = await win.locator(".md-meq-chips [aria-pressed='true']").count();
  console.log(`chips pressed after refused add: ${pressed}`);
  expect.soft(pressed, "a refused add leaves one band selected, not a phantom ninth").toBe(1);
  await page.screenshot({ path: "test-results/master-eq-dynamic.png" });
  // ⌘Z (Control+Z) from inside the window takes back exactly one step.
  await win.getByRole("button", { name: /^Band 1:/ }).focus();
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid");
  const z = await state(page);
  expect(z.bands).toHaveLength(7);
  expect(z.n).toBe(full.n - 1);
});

test("meq: ⌥-click on the MEQ tile bypasses without opening; names for screen readers; no stray graphic in the graph", async ({ page }) => {
  const { win, master, graph } = await open(page);
  await win.getByRole("button", { name: "+ Bell" }).click();
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  const tile = master.getByRole("button", { name: /^Master EQ/ });
  const n = (await state(page)).n;
  await page.keyboard.down("Alt");
  await tile.click();
  await page.keyboard.up("Alt");
  await expect(page.getByTestId("status")).toContainText("Bypass · Master EQ · Master");
  const s = await state(page);
  expect(s.bypass).toBe(true);
  expect(s.n).toBe(n + 1);
  await expect(win).toHaveCount(0);
  await expect(master.getByRole("button", { name: /^Master EQ, bypassed/ })).toBeVisible();
  // Alt+Enter on the tile switches it back on.
  await master.getByRole("button", { name: /^Master EQ/ }).focus();
  await page.keyboard.press("Alt+Enter");
  await expect.poll(async () => (await state(page)).bypass).toBe(false);
  expect((await state(page)).undo).toBe("Unbypass · Master EQ · Master");
  // Open again: every control has a name.
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  await expect(win).toBeVisible();
  const unnamed = await win.evaluate((el) => {
    const out: string[] = [];
    for (const e of el.querySelectorAll("button, input, select, svg[tabindex], [role=radiogroup], [role=group]")) {
      const lab = e.getAttribute("aria-label") ?? (e.closest("label")?.textContent ?? "") + (e.textContent ?? "");
      if (!lab.trim()) out.push(e.outerHTML.slice(0, 80));
    }
    return out;
  });
  expect(unnamed).toEqual([]);
  console.log(await win.ariaSnapshot());
  // The window bypass button says so in text too.
  await win.getByRole("button", { name: "Bypass Master EQ" }).click();
  await expect(win.getByRole("button", { name: "Switch Master EQ back on" })).toHaveText("Bypassed");
  await page.screenshot({ path: "test-results/master-eq-bypassed.png" });
  await win.getByRole("button", { name: "Switch Master EQ back on" }).click();
  // Stray graphic: what sits under the graph's top-left corner?
  const box = (await graph.boundingBox())!;
  const probe = await page.evaluate(([x, y]) => document.elementsFromPoint(x!, y!).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").replace(/ /g, ".")}[${e.getAttribute("aria-label") ?? ""}]`), [box.x + 37, box.y + 32]);
  console.log(`under graph top-left: ${probe.join(" > ")}`);
  const bf = await win.evaluate((el) => getComputedStyle(el).backdropFilter + " | " + getComputedStyle(el).backgroundColor);
  console.log(`window glass: ${bf}`);
  await graph.screenshot({ path: "test-results/master-eq-graph.png" });
});

test("meq: a band double-clicked below 100 Hz is a low shelf and above 5 kHz a high shelf; number keys pick bands while the window is open", async ({ page }) => {
  const { graph } = await open(page);
  const box = (await graph.boundingBox())!;
  const at = (f: number, db: number) => [box.x + xOf(f) * (box.width / GW), box.y + yOf(db) * (box.height / GH)] as const;
  await page.mouse.dblclick(...at(50, 4));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Low shelf");
  await page.mouse.dblclick(...at(10_000, -4));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add High shelf");
  await page.mouse.dblclick(...at(1_000, 3));
  await expect(page.getByTestId("status")).toContainText("Master EQ · add Bell");
  expect((await state(page)).bands.map((b) => b.kind)).toEqual(["lowshelf", "highshelf", "peaking"]);
  const chip = (n: number) => page.getByRole("group", { name: "Bands" }).getByRole("button").nth(n - 1);
  // 2 picks the second band, 1 the first, wherever the focus is in the window.
  await page.keyboard.press("2");
  await expect(chip(2)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("1");
  await expect(chip(1)).toHaveAttribute("aria-pressed", "true");
  await expect(chip(2)).toHaveAttribute("aria-pressed", "false");
  // A band that is not there is refused in words, and nothing changes.
  const n = (await state(page)).n;
  await page.keyboard.press("5");
  await expect(page.getByTestId("status")).toContainText("The Master EQ has 3 bands: there is no band 5.");
  expect((await state(page)).n).toBe(n);
  await expect(chip(1)).toHaveAttribute("aria-pressed", "true");
});
