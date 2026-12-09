import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Edge checks for the Pitch window (docs/spec/modules/pitch.md; pp. 52–56), with real pointer and
// key events: Tab order, keys that must stay inside the window, Esc twice, ⌘↑ and ⇧↑, ⇧R,
// screen-reader names, off-key cues, and a screenshot at device scale 1 for the p. 53 layout.

test.use({ deviceScaleFactor: 1, viewport: { width: 1280, height: 800 } });

const RATE = 48_000;
function voiceWav(): Buffer {
  const n = 3 * RATE;
  const x = new Float32Array(n);
  const note = (a: number, b: number, f: number) => {
    for (let i = Math.round(a * RATE); i < Math.round(b * RATE); i++) {
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * f * h * i) / RATE) / h;
      x[i] = 0.2 * v;
    }
  };
  note(0.5, 1.3, 220 * 2 ** (30 / 1200));
  note(1.6, 2.4, 261.6256 * 2 ** (-20 / 1200));
  return monoWav(x, RATE);
}

type W = { mdSession: { project: { tracks: { clips: { id: string; start: number; effects: { kind: string; manual?: { at: number; cents: number | null }[] }[] }[] }[] }; history: { undoLabel: string | null }; view: { selectedClips: string[] }; setView(v: unknown): void } };

const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  const c = s.project.tracks[0]?.clips[0];
  const m = c?.effects.find((x) => x.kind === "pitch");
  return { id: c?.id ?? "", start: c?.start ?? -1, undo: s.history.undoLabel, manual: m?.manual ?? [], selected: s.view.selectedClips };
});

async function open(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: voiceWav() }]);
  await expect.poll(async () => (await state(page)).id).not.toBe("");
  const { id } = await state(page);
  await page.evaluate((x) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, selectedClips: [x], tier: 1, area: null });
  }, id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-pitch").click();
  await expect.poll(async () => (await state(page)).undo).toBe("Add Pitch · Voice");
  const win = page.getByRole("dialog", { name: "Pitch, clip Voice" });
  await expect(win.getByTestId("pitch-note-1")).toBeVisible({ timeout: 15_000 });
  return win;
}

const focused = (page: Page) => page.evaluate(() => {
  const e = document.activeElement as HTMLElement | null;
  if (!e || e === document.body) return "BODY";
  return `${e.tagName}|${e.getAttribute("data-testid") ?? ""}|${e.getAttribute("aria-label") ?? e.textContent?.slice(0, 20) ?? ""}`;
});

test("Tab reaches the graph, the Source radios, Strength and Natural feel", async ({ page }) => {
  const win = await open(page);
  await win.click({ position: { x: 200, y: 10 } }); // the header, so focus is inside the window
  const seen: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    seen.push(await focused(page));
  }
  expect.soft(seen.some((s) => s.includes("pitch-graph"))).toBe(true);
  expect.soft(seen.some((s) => s.includes("pitch-source-chromatic"))).toBe(true);
  expect.soft(seen.some((s) => s.includes("Strength in %"))).toBe(true);
  expect.soft(seen.some((s) => s.includes("Natural feel in %"))).toBe(true);
});

test("Keys inside the window stay there; Esc deselects then closes", async ({ page }) => {
  const win = await open(page);
  const before = await state(page);
  const status0 = await page.getByTestId("status").textContent();
  // With no note selected, q, m, r, ⇧R and the arrows must not reach the Deck.
  await win.getByTestId("pitch-graph").focus();
  for (const k of ["m", "r", "ArrowUp", "ArrowDown", "Control+ArrowUp", "Shift+ArrowUp", "q"]) {
    await page.keyboard.press(k);
    const s = await state(page);
    expect.soft(s.undo, `after ${k} (no note)`).toBe(before.undo);
    expect.soft(s.start, `after ${k} (no note)`).toBe(before.start);
    // Either nothing is said, or the window refuses in its own words.
    expect.soft([status0, "Pick a note first: click it, or press → to step through the notes."], `status after ${k} (no note)`).toContain(await page.getByTestId("status").textContent());
  }
  await page.keyboard.press("Shift+R");
  expect.soft(await page.getByTestId("status").textContent(), "status after ⇧R (no note)").not.toMatch(/punch|arm/i);
  expect.soft(await page.getByTestId("status").textContent()).toBe("No note is set by hand.");
  // With a note selected.
  await win.getByTestId("pitch-note-0").click();
  for (const k of ["q", "m", "r"]) await page.keyboard.press(k);
  expect.soft((await state(page)).start).toBe(before.start);
  expect.soft((await state(page)).selected).toEqual(before.selected);
  // Esc deselects the note but keeps the window.
  await page.keyboard.press("Escape");
  await expect.soft(win.getByTestId("pitch-inspector")).toHaveCount(0);
  await expect.soft(win).toBeVisible();
  expect.soft((await state(page)).selected, "first Esc must not clear the Deck selection").toEqual(before.selected);
  // A second Esc closes the window; focus lands somewhere named, not on the body.
  await page.keyboard.press("Escape");
  await expect.soft(win).toHaveCount(0);
  const f = await focused(page);
  expect.soft(f).not.toBe("BODY");
});

test("⌘↑ an octave, ⇧↑ one cent, off-key cues, and ⇧R removes every edit in one step", async ({ page }) => {
  const win = await open(page);
  const n0 = win.getByTestId("pitch-note-0");
  const n1 = win.getByTestId("pitch-note-1");
  await expect(n0).toHaveAccessibleName(/^Note 1: sung A3 \+\d+¢, target A3 \(nearest semitone\), −\d+¢$/);
  await expect(n1).toHaveAccessibleName(/^Note 2: sung C4 −\d+¢, target C4 \(nearest semitone\), \+\d+¢$/);
  await expect(n0).toContainText("♯");

  // ⇧R with nothing set by hand refuses in words and changes nothing.
  await n0.click();
  const u0 = (await state(page)).undo;
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("status")).toHaveText(/No note is set by hand\./);
  expect((await state(page)).undo).toBe(u0);

  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await expect(n0).toHaveAttribute("data-target", "6900");
  expect((await state(page)).undo).toBe("Pitch target · Voice");
  await expect(n0).toHaveAccessibleName(/target A4 \(set by hand\)/);
  await expect(n0).toContainText("✎");

  await page.keyboard.press("Shift+ArrowUp");
  await expect(n0).toHaveAttribute("data-target", "6901");
  expect((await state(page)).undo).toBe("Pitch target · Voice");
  // Off the key: chevron and signed cents in the label and in the spoken name, not only the hue.
  await expect(n0).toContainText("▲+1¢");
  await expect(n0).toHaveAccessibleName(/target A4 \+1¢/);
  const hueUp = await n0.locator("line").getAttribute("stroke");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(n0).toHaveAttribute("data-target", "6881");
  await expect(n0).toContainText("▼−19¢");
  const hueDown = await n0.locator("line").getAttribute("stroke");

  // Second note, by hand.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(n1).toHaveAttribute("data-source", "manual");
  expect((await state(page)).manual).toHaveLength(2);

  await page.screenshot({ path: "test-results/pitch-edges-window.png" });
  await win.screenshot({ path: "test-results/pitch-edges-window-only.png" });

  // ⇧R removes both in one named step; one ⌘Z brings both back.
  await page.keyboard.press("Shift+R");
  await expect.poll(async () => (await state(page)).undo).toBe("Remove pitch edits · Voice");
  expect((await state(page)).manual).toEqual([]);
  await expect(n0).toHaveAttribute("data-source", "tet");
  await expect(n1).toHaveAttribute("data-source", "tet");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).manual.length).toBe(2);
});

test("Screenshot of the fresh window at scale 1 for the p. 53 layout", async ({ page }) => {
  const win = await open(page);
  await page.waitForTimeout(500);
  await win.screenshot({ path: "test-results/pitch-edges-fresh.png" });
  expect(await win.locator("[data-unvoiced]").count()).toBeGreaterThan(0);
});
