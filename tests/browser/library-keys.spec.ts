import { expect, test, type Page } from "@playwright/test";
import { BAR1 } from "./support/deck.ts";
import { hitsWav, sineWav } from "./support/wav.ts";

// The Library and its sync window by keyboard alone (owner's notes, 2026-12-10;
// docs/spec/panels/audio-library.md), the parts library-folders.spec.ts leaves out: places with
// ↑ ↓, picks announced, Delete refused, done and refused in Deleted, Enter placing and putting
// back, with nothing reaching the Deck behind; a file's length read from its header; a channel
// made from a file never repeating a name. In the sync window: the zoom keys, a click as the hit,
// a typed hit with the arrows straight after, ⌥← by one sample in the same step, and Mix under it
// by its own keys with Space and Esc still working there.

type Src = { id: string; name: string; origin: number; syncOffset: number; hit?: number };
type W = { mdSession: { project: { pool: Src[]; tracks: { name: string; clips: { start: number; length: number; source: string }[]; takes: unknown[] }[] }; syncPlaying: boolean; syncMixDb: number; history: { undoLabel: string | null }; view: object; setView(v: unknown): void } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { tracks: s.project.tracks, pool: s.project.pool, syncPlaying: s.syncPlaying, mix: s.syncMixDb, undo: s.history.undoLabel };
});
type Focus = { place: string | null; label: string; testid: string | null; current: string | null };
const focused = (page: Page): Promise<Focus> => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  return { place: a?.getAttribute("data-place") ?? null, label: a?.getAttribute("aria-label") ?? "", testid: a?.getAttribute("data-testid") ?? null, current: a?.getAttribute("aria-current") ?? null };
});
const tabTo = async (page: Page, found: (f: Focus) => boolean, back = false) => {
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    if (found(await focused(page))) return;
  }
  throw new Error("Tab did not get there");
};

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 10_000 });
});

test("the Library by keyboard: places with ↑ ↓, picks announced, Delete refused, done and refused in Deleted, and Enter, never reaching the Deck", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([
    { name: "Lead.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) },
    { name: "Double.wav", mimeType: "audio/wav", buffer: sineWav(6, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Double");
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("i");
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await lib.getByTestId("lib-chan-0").click();
  await lib.getByTestId("lib-add-input").setInputFiles([
    { name: "Lead take.wav", mimeType: "audio/wav", buffer: sineWav(6, 225) },
    { name: "Lead take 2.wav", mimeType: "audio/wav", buffer: sineWav(6, 230) },
  ]);
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 2 takes");
  await lib.getByTestId("lib-loose").click();
  await lib.getByTestId("lib-add-input").setInputFiles([{ name: "Loose.wav", mimeType: "audio/wav", buffer: sineWav(4, 440) }]);
  // Not in the project, so its length is read from the file's header.
  await expect(lib.getByTestId("lib-file-Loose.wav")).toContainText("4.0 s");

  // A highlighted stretch on Lead's row: if ↑ ↓ or Delete reached the Deck they would step
  // Lead's takes there or cut the stretch.
  await page.evaluate((a) => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, area: { first: 0, last: 0, from: a, to: a + 48_000 }, selectedClips: [] });
  }, BAR1 + 48_000);
  const before = await state(page);
  const deckSame = async () => {
    const now = await state(page);
    expect(now.tracks.map((t) => t.takes)).toEqual([[], []]);
    expect(now.tracks.map((t) => t.clips)).toEqual(before.tracks.map((t) => t.clips));
  };

  // Keyboard alone from here. Tab reaches the column; ↑ ↓ walk every place, each opening as it
  // gets the focus, each named with what it holds.
  await page.keyboard.press("Escape");
  await expect(lib).toHaveCount(0);
  await page.keyboard.press("i");
  await expect(lib).toBeVisible();
  await tabTo(page, (f) => f.place !== null);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  const walk: string[] = [];
  for (let i = 0; i < 8; i++) {
    const f = await focused(page);
    expect(f.current, `${f.label} is open`).toBe("true");
    walk.push(f.label);
    if (f.place === "deleted") break;
    await page.keyboard.press("ArrowDown");
  }
  expect(walk).toEqual(["Lead's folder, 1 file on the channel · 2 takes", "Double's folder, 1 file on the channel · 0 takes", "Not in a channel, 1 file", "AudioLibrary, 5 files · 2 uses", "Deleted, 0 files"]);
  await deckSame();

  // Lead's folder, then the list: ↑ ↓ pick, and each pick is said.
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowUp");
  expect((await focused(page)).label).toBe("Lead's folder, 1 file on the channel · 2 takes");
  await tabTo(page, (f) => f.testid === "lib-list");
  const said = lib.getByTestId("lib-said");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead.wav, on the channel, 1 use, picked");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead take.wav, a take, unused, picked");
  await page.keyboard.press("ArrowUp");
  await expect(said).toHaveText("Lead.wav, on the channel, 1 use, picked");
  // Delete on the file the channel plays: refused in words, nothing changes.
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Lead plays in 1 clip on Lead. Delete those first, then the file.");
  await deckSame();
  // Delete on a take that plays nowhere: into Deleted, one named step.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead take 2.wav, a take, unused, picked");
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Deleted Lead take 2.wav: it is in the Library's Deleted folder. ⌘Z puts it back.");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 1 take");
  await expect(lib.getByTestId("lib-deleted")).toContainText("1 file");
  expect((await state(page)).undo).toBe("Delete Lead take 2.wav");
  await deckSame();

  // Enter in a channel's folder places the file on that channel.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead take.wav, a take, unused, picked");
  await expect(lib.getByTestId("lib-place")).toHaveText("Place on Lead");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Placed Lead take.wav");
  expect((await state(page)).undo).toBe("Place Lead take.wav · Lead");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await state(page)).undo).toBe("Delete Lead take 2.wav");
  await deckSame();

  // In AudioLibrary on disk, with no channel selected, Enter makes a channel, never a second "Lead".
  await tabTo(page, (f) => f.place !== null, true);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  expect((await focused(page)).label).toMatch(/^AudioLibrary, /);
  await tabTo(page, (f) => f.testid === "lib-list");
  for (let i = 0; i < 3 && !(await said.textContent())?.startsWith("Lead.wav"); i++) await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead.wav, 1 use, picked");
  await expect(lib.getByTestId("lib-place")).toHaveText("Place on a new channel");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Placed Lead.wav: use 2 of 2.");
  expect((await state(page)).tracks.map((t) => t.name)).toEqual(["Lead", "Double", "Lead 2"]);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await state(page)).tracks.length).toBe(2);

  // Deleted: Delete there says why it does nothing; Enter puts the file back.
  await tabTo(page, (f) => f.place !== null, true);
  await page.keyboard.press("ArrowDown");
  expect((await focused(page)).label).toBe("Deleted, 1 file");
  await tabTo(page, (f) => f.testid === "lib-list");
  await page.keyboard.press("ArrowDown");
  await expect(said).toHaveText("Lead take 2.wav, deleted, unused, picked");
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Lead take 2.wav is already in the Library's Deleted folder: Put back returns it.");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toHaveText("Put back Lead take 2.wav in AudioLibrary/.");
  await expect(lib.getByTestId("lib-deleted")).toContainText("0 files");
  await deckSame();
});

test("the sync window by keyboard: + − 0, a click as the hit, a typed hit with → straight after, ⌥← in the same step, and Mix under it with Space and Esc", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Lead.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Lead");
  await page.getByTestId("library-button").click();
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await lib.getByTestId("lib-loose").click();
  await lib.getByTestId("lib-add-input").setInputFiles([{ name: "Late.wav", mimeType: "audio/wav", buffer: hitsWav(6, [1.5]) }]);
  await lib.getByTestId("lib-file-Late.wav").click();
  await lib.getByTestId("lib-sync").click();
  const win = page.getByRole("dialog", { name: "Sync Late.wav" });
  await expect(win).toBeVisible();
  for (const name of ["Zoom out", "Zoom in", "Whole file", "Play over the mix"]) await expect(win.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(win.getByRole("slider", { name: "Mix under it" })).toHaveAttribute("aria-valuetext", "−6 dB");
  const FR = 6 * 48_000;
  const cv = win.getByTestId("sync-canvas");
  const view = async () => (await cv.getAttribute("data-view"))!.split(" ").map(Number);
  const late = async () => (await state(page)).pool.find((x) => x.name === "Late");
  const zero = (x: Src | undefined) => (x ? x.origin - x.syncOffset : NaN);

  // A click sets the hit by hand where it lands: here a quarter of the way along the whole file.
  expect(await view()).toEqual([0, FR]);
  const b = (await cv.boundingBox())!;
  await page.mouse.click(b.x + b.width / 4, b.y + b.height * 0.7);
  await expect.poll(async () => Math.abs(((await late())?.hit ?? 0) - FR / 4)).toBeLessThanOrEqual(FR / b.width);
  expect((await state(page)).undo).toMatch(/^Hit of Late\.wav · 1\.\d{3} s$/);

  // Typed, then Enter: → nudges straight away, ⌥← by one sample, and the run is one step.
  await win.getByTestId("sync-hit").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("1.25");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await late())?.hit).toBe(60_000);
  await expect(win.getByTestId("sync-hit")).toHaveValue("1.250");
  const z0 = zero(await late());
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => zero(await late()) - z0).toBe(48);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(async () => zero(await late()) - z0).toBe(47);
  expect((await state(page)).undo).toBe("Nudge Late.wav · +0.98 ms");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => zero(await late())).toBe(z0);
  expect((await late())?.hit).toBe(60_000);

  // + zooms in by two around the hit, − back out, 0 the whole file: the window's keys, not the Deck's.
  await page.keyboard.press("+");
  expect(await view()).toEqual([30_000, 174_000]);
  await page.keyboard.press("-");
  expect(await view()).toEqual([0, FR]);
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  expect(await view()).toEqual([45_000, 117_000]);
  await page.keyboard.press("0");
  expect(await view()).toEqual([0, FR]);

  // Mix under it by its own keys: they set the level, and are neither a nudge nor a step.
  const undo = (await state(page)).undo;
  await tabTo(page, (f) => f.testid === "sync-mix");
  const mix = win.getByTestId("sync-mix");
  await page.keyboard.press("ArrowLeft");
  await expect(mix).toHaveAttribute("aria-valuetext", "−7 dB");
  await expect(win.locator(".md-sync-mix .md-sync-unit")).toHaveText("−7 dB");
  await page.keyboard.press("End");
  await expect(mix).toHaveAttribute("aria-valuetext", "0 dB");
  expect((await state(page)).mix).toBe(0);
  expect(zero(await late())).toBe(z0);
  expect((await state(page)).undo).toBe(undo);
  // Space plays over the mix from the slider too, and Esc closes the window back to the Library.
  await page.keyboard.press("Space");
  await expect.poll(async () => (await state(page)).syncPlaying).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await state(page)).syncPlaying).toBe(false);
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(lib).toBeVisible();
});
