import { expect, test, type Page } from "@playwright/test";
import { BAR1, clipX, timeX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Revision 9, the owner's notes of 2026-12-21: takes are plain clips that swap in fast; clips
// cover, crossfade only by the crossfade pointer, snap to their neighbours; every click places the
// playhead and Space has four ways of playing; MP3 export; projects can be deleted; the Guide
// says what a control is for.

type C = { id: string; name: string; source: string; start: number; length: number; sourceStart: number };
type W = { mdSession: { project: { rate: number; pool: { id: string; name: string }[]; tracks: { name: string; clips: C[] }[] }; view: { playhead: number; pps: number; t0: number; selectedClips: string[] }; playing: boolean; loopRange: unknown; history: { undoLabel: string | null; entries: unknown[] }; setView(v: unknown): void } };
const R = 48_000;
const wav = (name: string, sec: number, hz: number) => ({ name, mimeType: "audio/wav", buffer: sineWav(sec, hz) });
const clips = (page: Page, ti = 0) => page.evaluate((t) => { const p = (window as unknown as W).mdSession.project; return p.tracks[t]!.clips.map((c) => ({ ...c, file: p.pool.find((x) => x.id === c.source)!.name })).sort((a, b) => a.start - b.start); }, ti);
const s = (page: Page) => page.evaluate(() => { const m = (window as unknown as W).mdSession; return { playing: m.playing, ph: m.view.playhead, undo: m.history.undoLabel }; });

test.beforeEach(async ({ page }) => {
  // Headless Chromium cannot answer a save dialog, so the test uses the download route.
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
});

test("a clip moved over another covers it; [ and ] close gaps; C splits on a fine grid line", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Long.wav", 6, 220)]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const y = box.y + 108 + 50;
  // Split at 2 s and 4 s with C, then drag the last piece back over the middle one.
  const cut = async (at: number) => {
    await page.mouse.click(box.x + (await timeX(page, BAR1 + at * R)), box.y + 108 + 14);
    await page.evaluate((t) => { const m = (window as unknown as W).mdSession; m.setView({ ...m.view, playhead: t }); }, BAR1 + at * R);
    await page.keyboard.press("c");
  };
  await cut(2.4);
  await cut(4.8);
  let cs = await clips(page);
  expect(cs.map((c) => c.start - BAR1)).toEqual([0, 2.4 * R, 4.8 * R]);
  const x = box.x + (await timeX(page, BAR1 + 5.4 * R));
  const pps = await page.evaluate(() => (window as unknown as W).mdSession.view.pps);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 0.6 * pps, y, { steps: 4 });
  await page.mouse.move(x - 1.2 * pps, y, { steps: 4 });
  await page.mouse.up();
  cs = await clips(page);
  expect(cs.map((c) => [c.start - BAR1, c.length])).toEqual([[0, 2.4 * R], [2.4 * R, 1.2 * R], [3.6 * R, 1.2 * R]]);
  await expect(page.getByRole("toolbar", { name: "How should they meet?" })).toHaveCount(0);
  // Move it away, then [ brings it back up against the previous clip.
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Alt+ArrowRight");
  cs = await clips(page);
  expect(cs[2]!.start - BAR1).toBe(4.2 * R);
  const strip = page.getByTestId("context-strip");
  await expect(strip.getByRole("button", { name: /\[/ })).toBeVisible();
  await page.keyboard.press("[");
  cs = await clips(page);
  expect(cs[2]!.start).toBe(cs[1]!.start + cs[1]!.length);
  // ] from the middle clip, after moving it back: against the next one.
  await page.keyboard.press("Alt+ArrowRight");
  await page.mouse.click(box.x + (await timeX(page, BAR1 + 3 * R)), y);
  await page.keyboard.press("]");
  cs = await clips(page);
  expect(cs[1]!.start + cs[1]!.length).toBe(cs[2]!.start);
});

test("every click on the timeline places the playhead; Space plays on, ⇧Space from the click, ⌥Space one second, ⌃Space at half speed, and a selected clip loops", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Long.wav", 12, 220)]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const at = BAR1 + 3 * R;
  // On the clip's upper half, its lower half, empty space and the ruler.
  for (const [sec, dy] of [[1.2, 108 + 14], [2.4, 108 + 50], [3.6, 320], [4.8, 10]] as const) {
    await page.mouse.click(box.x + (await timeX(page, BAR1 + sec * R)), box.y + dy);
    expect(Math.abs((await s(page)).ph - (BAR1 + sec * R)), `${sec} s`).toBeLessThan(0.06 * R);
  }
  await page.mouse.click(box.x + (await timeX(page, at)), box.y + 10);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  await page.waitForTimeout(900);
  await page.keyboard.press("Space");
  const p1 = (await s(page)).ph;
  expect((await s(page)).playing).toBe(false);
  expect(p1).toBeGreaterThan(at + 0.2 * R);
  // Plays on from the pause.
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  expect((await s(page)).ph).toBeGreaterThanOrEqual(p1);
  await page.keyboard.press("Space");
  // From the last click.
  await page.keyboard.press("Shift+Space");
  await page.waitForTimeout(150);
  expect((await s(page)).ph).toBeLessThan(p1);
  await page.keyboard.press("Space");
  // One second, then it stops by itself.
  await page.keyboard.press("Alt+Space");
  await expect.poll(async () => (await s(page)).playing).toBe(true);
  await expect.poll(async () => (await s(page)).playing, { timeout: 4000 }).toBe(false);
  // Half speed: the playhead goes half as far in the same time.
  await page.mouse.click(box.x + (await timeX(page, at)), box.y + 10);
  await page.keyboard.press("Control+Space");
  await expect.poll(async () => (await s(page)).ph, { timeout: 8000 }).toBeGreaterThan(at);
  const [t0, a0] = await page.evaluate(() => [performance.now(), (window as unknown as W).mdSession.view.playhead]);
  await page.waitForTimeout(1500);
  const [t1, a1] = await page.evaluate(() => [performance.now(), (window as unknown as W).mdSession.view.playhead]);
  const speed = (a1 - a0) / R / ((t1 - t0) / 1000);
  expect(speed).toBeGreaterThan(0.4);
  expect(speed).toBeLessThan(0.6);
  await page.keyboard.press("Space");
  // A selected clip loops.
  await page.mouse.click(box.x + (await clipX(page, 0, 0.2)), box.y + 108 + 14);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await s(page)).playing).toBe(true);
  expect(await page.evaluate(() => (window as unknown as W).mdSession.loopRange)).toBeTruthy();
  await page.keyboard.press("Space");
  expect((await s(page)).playing).toBe(false);
});

test("MP3 is exported as a file that decodes back to the song's length", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Tone.wav", 3, 440)]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByRole("radio", { name: /MP3/ }).check();
  await panel.getByRole("button", { name: /^Render/ }).click();
  const save = panel.getByRole("button", { name: "Save the Stereo mix" });
  await expect(save).toBeEnabled({ timeout: 60_000 });
  const dl = page.waitForEvent("download");
  await save.click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.mp3$/);
  const { readFileSync } = await import("node:fs");
  const bytes = [...readFileSync((await file.path())!)];
  expect(bytes[0]).toBe(0xff);
  const got = await page.evaluate(async (b) => {
    const ctx = new OfflineAudioContext(2, 48_000, 48_000);
    const a = await ctx.decodeAudioData(new Uint8Array(b).buffer);
    const d = a.getChannelData(0);
    // Cycles are counted from well below zero to well above it, so the codec's faint noise in the
    // silence before bar 1 does not count.
    let peak = 0, cross = 0, low = false;
    for (const v of d) {
      peak = Math.max(peak, Math.abs(v));
      if (v < -0.05) low = true;
      else if (v > 0.05 && low) { cross++; low = false; }
    }
    return { sec: a.duration, peak, cross };
  }, bytes);
  const song = await page.evaluate(() => { const c = (window as unknown as W).mdSession.project.tracks[0]!.clips[0]!; return c.length / 48_000; });
  expect(got.sec).toBeGreaterThan(song - 0.05);
  expect(got.peak).toBeGreaterThan(0.1);
  // 440 Hz for 3 s is 1320 cycles.
  expect(Math.abs(got.cross - 1320)).toBeLessThan(30);
});

test("a project is deleted to Deleted and put back, and Delete for good asks twice", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Tone.wav", 1, 440)]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByLabel("Project name").fill("Sketch");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText(/Saved/);
  await page.getByTestId("projects-button").click();
  const panel = page.getByRole("dialog", { name: "Projects" });
  await expect(panel).not.toContainText(/example/i);
  await panel.getByTestId("delete-project-Sketch").click();
  await expect(panel.getByTestId("delete-project-Sketch")).toHaveCount(0);
  await expect(page.getByTestId("channel-0")).toHaveCount(0);
  const bin = panel.getByTestId("deleted-projects");
  await expect(bin).toContainText("Deleted (1)");
  await bin.locator("summary").click();
  await bin.getByRole("button", { name: "Put back Sketch" }).click();
  await expect(panel.getByTestId("delete-project-Sketch")).toBeVisible();
  await panel.getByTestId("delete-project-Sketch").click();
  await expect(bin).toContainText("Deleted (1)");
  if (!(await panel.getByTestId("empty-deleted").isVisible())) await bin.locator("summary").click();
  await panel.getByTestId("empty-deleted").click();
  await expect(bin).toContainText("Deleted (1)");
  await panel.getByTestId("empty-deleted-sure").click();
  await expect(panel.getByTestId("deleted-projects")).toHaveCount(0);
});

test("H says what a handoff bundle is for, and no control anywhere is only “a choice in …”", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Tone.wav", 1, 440)]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("radio", { name: /Handoff bundle/ }).hover();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("h");
  const card = page.getByTestId("guide-card");
  await expect(card).toContainText("For someone who will carry on with the song in Logic, Pro Tools");
  await page.screenshot({ path: "test-results/v9-guide-bundle.png" });
  const weak: string[] = [];
  for (const h of await page.locator("[role=dialog] button, [role=dialog] input, header button, header [role=tab]").elementHandles()) {
    if (!(await h.isVisible())) continue;
    await h.evaluate((el) => (el as HTMLElement).focus());
    const t = await card.getByTestId("guide-brief").textContent();
    if (!t || t.length < 40 || /^(A|An) \w+( \w+)? (in|named) /.test(t)) weak.push(t ?? "");
  }
  expect(weak).toEqual([]);
});

test("a click on a highlighted clip lets it go, so Space follows the timeline; a drag still moves it", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([wav("Long.wav", 6, 220)]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const look = () => page.evaluate(() => { const m = (window as unknown as { mdSession: { view: { selectedClips: string[]; area: unknown; playhead: number }; loopRange: unknown; playing: boolean } }).mdSession; return { sel: m.view.selectedClips.length, area: m.view.area !== null, loop: m.loopRange !== null, playing: m.playing }; });
  await page.evaluate(() => { const m = (window as unknown as W).mdSession; m.setView({ ...m.view, selectedClips: [], area: null } as never); });
  const x = box.x + (await timeX(page, BAR1 + 2 * R));
  for (const y of [box.y + 108 + 14, box.y + 108 + 60]) {
    await page.mouse.click(x, y);
    expect((await look()).sel).toBe(1);
    // Far enough apart that it is not a double-click.
    await page.waitForTimeout(600);
    await page.mouse.click(x + 40, y);
    expect((await look()).sel).toBe(0);
    await page.waitForTimeout(600);
  }
  await page.keyboard.press("Space");
  await expect.poll(look).toMatchObject({ playing: true, loop: false });
  await page.keyboard.press("Space");
  // Highlighted, it loops; let go while it plays, the song goes on.
  await page.mouse.click(x, box.y + 108 + 14);
  await page.keyboard.press("Space");
  await expect.poll(look).toMatchObject({ playing: true, loop: true });
  await page.waitForTimeout(600);
  await page.mouse.click(x, box.y + 108 + 14);
  await expect.poll(look).toMatchObject({ playing: true, loop: false, sel: 0 });
  // Highlighted again while it plays, it loops at once.
  await page.waitForTimeout(600);
  await page.mouse.click(x, box.y + 108 + 14);
  await expect.poll(look).toMatchObject({ playing: true, loop: true, sel: 1 });
  await page.waitForTimeout(600);
  await page.mouse.click(x, box.y + 108 + 14);
  await expect.poll(look).toMatchObject({ playing: true, loop: false, sel: 0 });
  await page.keyboard.press("Space");
  // A highlighted stretch goes the same way.
  await page.mouse.move(x, box.y + 108 + 14);
  await page.mouse.down();
  await page.mouse.move(x + 200, box.y + 108 + 14, { steps: 4 });
  await page.mouse.up();
  expect((await look()).area).toBe(true);
  await page.waitForTimeout(600);
  await page.mouse.click(x + 100, box.y + 108 + 14);
  expect(await look()).toMatchObject({ area: false, sel: 0 });
  // Dragging a highlighted clip moves it and keeps it highlighted.
  await page.waitForTimeout(600);
  await page.mouse.click(x, box.y + 108 + 60);
  const before = (await clips(page))[0]!.start;
  await page.mouse.move(x, box.y + 108 + 60);
  await page.mouse.down();
  await page.mouse.move(x + 120, box.y + 108 + 60, { steps: 4 });
  await page.mouse.up();
  expect((await clips(page))[0]!.start).toBeGreaterThan(before);
  expect((await look()).sel).toBe(1);
});
