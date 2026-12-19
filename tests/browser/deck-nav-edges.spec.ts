import { expect, test, type Page } from "@playwright/test";
import { clipX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// Edge cases for navigation (p. 17), copy/cut/paste/duplicate (p. 32) and import as takes, with
// real pointer and key events. The store is only read, never driven.

/** Imports land on bar 1 after two bars of pre-roll: 4.8 s at 100 bpm. */
const BAR1 = 230_400;
const R = 48_000;
type V = { t0: number; pps: number; playhead: number; selectedTrack: string | null; area: { from: number; to: number; first: number; last: number } | null; selectedClips: string[] };
type W = { mdSession: { view: V; width: number; history: { undoLabel: string; entries: unknown[] }; project: { pool: { id: string; name: string; family: string | null }[]; tracks: { id: string; name: string; family: string | null; clips: { id: string; start: number; length: number }[]; takes: { start: number; length: number; source: string; fence: { from: number; to: number } }[] }[] } } };
const view = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.view);
const snap = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { project: JSON.stringify(s.project.tracks), undo: s.history.undoLabel, n: s.history.entries.length };
});
const undoLabel = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
const tracks = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.project.tracks);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function load(page: Page, files: [string, number][]) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles(files.map(([name, sec], i) => ({ name: `${name}.wav`, mimeType: "audio/wav", buffer: sineWav(sec, 220 + 55 * i) })));
  await expect(page.getByTestId(`channel-${files.length - 1}`)).toContainText(files[files.length - 1]![0]);
  await expect.poll(async () => (await view(page)).pps).toBeGreaterThan(0);
}

test("nav: zoom limits, sideways wheel, slider when the session fits, + − 0 keys, widths agree", async ({ page }) => {
  await load(page, [["Long", 20], ["Short", 2]]);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const fit = await view(page);
  // The view may go 30 s past the session's end, two minutes at least (owner's list,
  // 2026-12-19), so the slider works even when the session fits.
  await expect(page.getByTestId("deck-scroll")).toBeEnabled();
  // Ctrl + wheel out stops at the session with its tail.
  await page.mouse.move(box.x + 300, box.y + 100);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 2000);
  await page.keyboard.up("Control");
  console.log(`widths: session=${await page.evaluate(() => (window as unknown as W).mdSession.width)} canvas=${box.width}`);
  console.log(`zoom-out at fit: before=${fit.pps} after=${(await view(page)).pps}`);
  expect.soft((await view(page)).pps).toBeLessThanOrEqual(fit.pps);
  // Ctrl + wheel in hard: capped at 900 pps, t0 never negative.
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -500);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await view(page)).pps).toBe(900);
  expect((await view(page)).t0).toBeGreaterThanOrEqual(0);
  await expect(page.getByTestId("deck-scroll")).toBeEnabled();
  // A sideways wheel (no modifier) scrolls.
  const a = await view(page);
  await page.mouse.wheel(300, 0);
  await expect.poll(async () => (await view(page)).t0).toBeGreaterThan(a.t0);
  // The slider is keyboard-operable: End goes to the end.
  await page.getByTestId("deck-scroll").focus();
  await page.keyboard.press("End");
  const end = await view(page);
  expect(end.t0).toBeGreaterThan(a.t0);
  // Shift + wheel past the end stays clamped.
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + 300, box.y + 100);
  await page.mouse.wheel(0, 5000);
  await page.keyboard.up("Shift");
  expect((await view(page)).t0).toBe(end.t0);
  // Keys: 0 fits, = zooms in by 1.4, - zooms out by 1.4.
  await canvas.click({ position: { x: 5, y: box.height - 10 } }); // focus back to the page, below the channels
  await page.keyboard.press("Digit0");
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(fit.pps, 3);
  await page.keyboard.press("Equal");
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(fit.pps * 1.4, 3);
  await page.keyboard.press("Minus");
  await expect.poll(async () => (await view(page)).pps).toBeCloseTo(fit.pps, 3);
  // The session's width (used by keys and paging) matches the canvas.
  const sw = await page.evaluate(() => (window as unknown as W).mdSession.width);
  console.log(`session.width=${sw} canvas=${box.width}`);
  expect.soft(Math.abs(sw - box.width)).toBeLessThan(2);
  await page.screenshot({ path: "test-results/nav-edges-keys.png" });
});

test("nav: wheel during a drag changes nothing", async ({ page }) => {
  await load(page, [["Long", 20]]);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const before = await view(page);
  await page.mouse.move(box.x + 100, box.y + 108 + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 108 + 10, { steps: 4 });
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -400);
  await page.keyboard.up("Control");
  await page.mouse.wheel(300, 0);
  const during = await view(page);
  await page.mouse.up();
  expect(during.pps).toBe(before.pps);
  expect(during.t0).toBe(before.t0);
});

test("nav: during playback the view pages at 94 %", async ({ page }) => {
  await load(page, [["Long", 20]]);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  // Zoom in with = around the playhead at 0 so ~2.5 s fit the view.
  await canvas.click({ position: { x: 5, y: 12 } });
  await page.keyboard.press("Digit0");
  for (let i = 0; i < 7; i++) await page.keyboard.press("Equal");
  const z = await view(page);
  expect(z.playhead).toBeGreaterThanOrEqual(z.t0);
  await page.keyboard.press("Space");
  let maxX = 0;
  let paged: V | null = null;
  const t = Date.now();
  while (Date.now() - t < 10_000) {
    const v = await view(page);
    if (v.t0 !== z.t0) { paged = v; break; }
    maxX = Math.max(maxX, ((v.playhead - v.t0) / R) * v.pps);
  }
  await page.screenshot({ path: "test-results/nav-edges-paging.png" });
  await page.keyboard.press("Space");
  console.log(`maxX before paging=${maxX.toFixed(1)} width=${box.width} 94%=${(box.width * 0.94).toFixed(1)} pagedT0=${paged?.t0} playhead=${paged?.playhead}`);
  expect(paged).not.toBeNull();
  expect(maxX).toBeLessThanOrEqual(box.width * 0.94 + 1);
  expect(maxX).toBeGreaterThan(box.width * 0.8);
});

test("nav: footer at a narrow width", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 });
  await load(page, [["Long", 20]]);
  const slider = (await page.getByTestId("deck-scroll").boundingBox())!;
  const fit = (await page.getByRole("button", { name: "Fit the session" }).boundingBox())!;
  const hint = (await page.getByTestId("deck-hint").boundingBox())!;
  console.log(`narrow footer slider=${JSON.stringify(slider)} fit=${JSON.stringify(fit)} hint=${JSON.stringify(hint)} viewport=760`);
  expect(fit.x + fit.width).toBeLessThanOrEqual(760);
  await page.screenshot({ path: "test-results/nav-edges-narrow.png" });
});

test("clipboard: refusals change nothing; copy across channels refused off the last channel", async ({ page }) => {
  await load(page, [["Vox", 4], ["Gtr", 8]]);
  const canvas = page.getByTestId("deck-canvas");
  const status = page.getByTestId("status");
  const v = await view(page);
  console.log(`selectedTrack after import=${v.selectedTrack}`);
  // Times from the clips' start: imports land on bar 1, after the pre-roll.
  const x = (t: number) => ((t + BAR1 - v.t0) / R) * v.pps;
  // Nothing copied yet: ⌘V refuses.
  let s0 = await snap(page);
  await page.keyboard.press("Control+KeyV");
  await expect(status).toContainText("Nothing copied yet");
  expect(await snap(page)).toEqual(s0);
  // Nothing highlighted: ⌘C, ⌘X and ⌘D refuse.
  await page.keyboard.press("Escape");
  for (const k of ["Control+KeyC", "Control+KeyX", "Control+KeyD"]) {
    await page.keyboard.press(k);
    await expect(status).toContainText("Highlight an area or select clips first");
    expect(await snap(page)).toEqual(s0);
  }
  // Highlight 1–2 s across both channels (drag from Vox down into Gtr).
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + x(R), b.y + 108 + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + x(2 * R), b.y + 108 + 66 + 10, { steps: 6 });
  await page.mouse.up();
  const area = (await view(page)).area!;
  expect([area.first, area.last]).toEqual([0, 1]);
  await page.keyboard.press("Control+KeyC");
  await expect(status).toContainText("on 2 channels");
  // Select Gtr (last channel) and paste: it would run off the last channel.
  await page.getByTestId("channel-1").click();
  s0 = await snap(page);
  await page.keyboard.press("Control+KeyV");
  await expect(status).toContainText("spans 2 channels");
  expect(await snap(page)).toEqual(s0);
  await page.screenshot({ path: "test-results/clip-edges-refusal.png" });
  // Select Vox and paste at a playhead placed by clicking at 5 s on Gtr's empty upper half... use Vox lane past its end.
  await page.getByTestId("channel-0").click();
  await page.keyboard.press("Shift+Control+KeyV");
  expect(await undoLabel(page)).toBe("Paste in place · Vox");
  let tr = await tracks(page);
  expect(tr[0]!.takes.map((k) => [k.start, k.length])).toEqual([[area.from, area.to - area.from]]);
  expect(tr[1]!.takes.map((k) => [k.start, k.length])).toEqual([[area.from, area.to - area.from]]);
  expect((await view(page)).area).toEqual({ from: area.from, to: area.to, first: 0, last: 1 });
  // One undo step takes back both rows.
  await page.keyboard.press("Control+KeyZ");
  tr = await tracks(page);
  expect(tr.every((t) => t.takes.length === 0)).toBe(true);
});

test("clipboard: ⌘X copies then cuts as one step; ⌘D on a selected clip; paste at a clicked playhead", async ({ page }) => {
  await load(page, [["Vox", 4], ["Gtr", 8]]);
  const canvas = page.getByTestId("deck-canvas");
  const status = page.getByTestId("status");
  const v = await view(page);
  // Times from the clips' start: imports land on bar 1, after the pre-roll.
  const x = (t: number) => ((t + BAR1 - v.t0) / R) * v.pps;
  const b = (await canvas.boundingBox())!;
  const n0 = (await snap(page)).n;
  await page.mouse.move(b.x + x(R), b.y + 108 + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + x(2 * R), b.y + 108 + 10, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press("Control+KeyX");
  const afterCut = await snap(page);
  expect(afterCut.n).toBe(n0 + 1);
  console.log(`cut undo=${afterCut.undo} status=${await status.textContent()}`);
  // Paste at a playhead placed by clicking on Gtr's upper half at 5 s.
  await canvas.click({ position: { x: x(5 * R), y: 108 + 66 + 10 } });
  await page.getByTestId("channel-1").click();
  const ph = (await view(page)).playhead;
  await page.keyboard.press("Control+KeyV");
  expect(await undoLabel(page)).toBe("Paste · Gtr");
  const tr = await tracks(page);
  // It lands by the playhead as far from an eighth (14 400 samples at 100 bpm) as the copy was
  // from its own (owner's notes, 2026-12-10).
  const off = await page.evaluate(() => (window as unknown as { mdSession: { clipboard: { offset: number } } }).mdSession.clipboard.offset);
  expect(tr[1]!.takes[0]!.start).toBe(Math.round((ph - off) / 14_400) * 14_400 + off);
  await page.screenshot({ path: "test-results/clip-edges-paste.png" });
  // ⌘D on a selected clip (Vox's second piece after the cut) duplicates it right after itself.
  await page.keyboard.press("Escape");
  await canvas.click({ position: { x: x(3 * R), y: 108 + 40 } });
  const sel = (await view(page)).selectedClips;
  expect(sel.length).toBe(1);
  const clip = (await tracks(page))[0]!.clips.find((c) => c.id === sel[0])!;
  await page.keyboard.press("Control+KeyD");
  expect(await undoLabel(page)).toBe("Duplicate · Vox");
  const d = (await tracks(page))[0]!.takes;
  expect(d.map((k) => [k.start, k.length])).toEqual([[clip.start + clip.length, clip.length]]);
  // ⌘C on the selected clip copies its extent.
  await page.keyboard.press("Escape");
  await canvas.click({ position: { x: x(3 * R), y: 108 + 40 } });
  await page.keyboard.press("Control+KeyC");
  await expect(status).toContainText(`Copied ${(clip.length / R).toFixed(2)} s`);
});

test("import as takes: refusal without a channel, drop on a name, the original again, ↑ ↓", async ({ page }) => {
  await load(page, [["Vox 1", 3]]);
  const status = page.getByTestId("status");
  const sel = (await view(page)).selectedTrack;
  console.log(`selectedTrack after import=${sel}`);
  if (sel === null) {
    const s0 = await snap(page);
    await page.getByRole("button", { name: "Import audio" }).click({ modifiers: ["Alt"] });
    await expect(status).toContainText("Select a channel first");
    expect(await snap(page)).toEqual(s0);
  }
  // Keyboard: can the channel header be reached by Tab? (role / tabindex)
  const head = page.getByTestId("channel-0");
  console.log(`channel header role=${await head.getAttribute("role")} tabindex=${await head.getAttribute("tabindex")} aria-selected=${await head.getAttribute("aria-selected")} aria-pressed=${await head.getAttribute("aria-pressed")}`);
  // Drop two files on the channel's name.
  const dt = await page.evaluateHandle((bufs: { name: string; data: number[] }[]) => {
    const d = new DataTransfer();
    for (const b of bufs) d.items.add(new File([new Uint8Array(b.data)], b.name, { type: "audio/wav" }));
    return d;
  }, [{ name: "Vox 2.wav", data: [...sineWav(3, 247)] }, { name: "Vox 3.wav", data: [...sineWav(3, 262)] }]);
  await head.dispatchEvent("dragover", { dataTransfer: dt });
  await page.screenshot({ path: "test-results/takes-edges-dragover.png" });
  await head.dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("takes-0")).toHaveText("2 takes · ↑ ↓");
  await expect(page.getByTestId("channel-1")).toHaveCount(0);
  expect(await undoLabel(page)).toMatch(/^Import as take · Vox 1 · 2 files$/); // both files are one step
  // Importing the channel's own original as a take of itself.
  await head.click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import audio" }).click({ modifiers: ["Alt"] });
  await (await chooser).setFiles([{ name: "Vox 1.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await page.waitForTimeout(800);
  console.log(`original as take: status=${await status.textContent()} takes=${await page.getByTestId("takes-0").textContent()}`);
  // ↓ ↓ ↑ on the clip.
  const canvas = page.getByTestId("deck-canvas");
  await canvas.click({ position: { x: await clipX(page), y: 108 + 15 } });
  const seen: string[] = [];
  for (const k of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) {
    await page.keyboard.press(k);
    const p = await page.evaluate(() => (window as unknown as W).mdSession.project);
    seen.push(`${k}:${p.tracks[0]!.takes.map((t) => p.pool.find((s) => s.id === t.source)!.name).join("+")}|${await undoLabel(page)}`);
  }
  console.log(`takes steps ${seen.join(" ; ")}`);
  await page.screenshot({ path: "test-results/takes-edges.png" });
});
