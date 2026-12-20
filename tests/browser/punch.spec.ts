import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, punch-in on the Deck (docs/spec/systems/recording-clips-notes.md; draft pp. 31–32):
// arm a channel, highlight an area, ⇧R records over it with pre- and post-roll from the fake
// microphone, and the take lands on the channel as one "Record take" step: 50 ms before the
// first sound, placed earlier by the round trip, with a 5 ms fade at each end.

type C = { id: string; name: string; source: string; start: number; length: number; sourceStart: number; fadeIn: number | null; fadeOut: number | null };
type S = { project: { rate: number; pool: { id: string; name: string; family: string | null; synced: boolean }[]; tracks: { clips: C[]; takes: C[]; family: string | null }[] }; history: { undoLabel: string | null }; view: { selectedClips: string[] }; setView(v: unknown): void };

const RATE = 48_000;
const ROUND_TRIP = 480;

async function state(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    return { clips: s.project.tracks[0]!.clips, takes: s.project.tracks[0]!.takes, family: s.project.tracks[0]!.family, pool: s.project.pool, undo: s.history.undoLabel, selected: s.view.selectedClips };
  });
}

test("punches a take in over the area on the armed channel as one step", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Guide.wav", mimeType: "audio/wav", buffer: sineWav(6, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Copied into the Audio Library: Guide.wav/);

  // ⇧R before arming says why and changes nothing.
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("status")).toHaveText("Arm a channel first: press its R button.");

  await page.getByRole("button", { name: "Arm Guide for recording" }).click();
  await expect(page.getByRole("button", { name: "Arm Guide for recording" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Record" });
  await expect(panel.getByTestId("input-opened")).toHaveText(/^inputs? .* at [\d.]+ kHz$/);
  await panel.getByLabel("Round trip in samples").fill(String(ROUND_TRIP));
  await expect(panel.getByTestId("calibration")).toHaveText(`${ROUND_TRIP} samples, typed in`);
  await panel.getByRole("button", { name: "Close Record" }).click();

  // The guide lands on Bar 1, after the two bars that come before it (since 943b200).
  const g0 = (await state(page)).clips[0]!.start;
  // Highlight 3 s to 4 s into it (bar 2, beat 2 at 100 bpm) and punch.
  await page.evaluate((at) => {
    const s = (window as unknown as { mdSession: S & { view: object } }).mdSession;
    s.setView({ ...s.view, area: { from: at + 144_000, to: at + 192_000, first: 0, last: 0 }, selectedClips: [] });
  }, g0);
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("status")).toHaveText(/^Recording Take 1 \(punch 2\.2\)/);
  await expect(page.getByTestId("status")).toHaveText(/^Take 1 \(punch 2\.2\) placed on Guide/, { timeout: 20_000 });

  const after = await state(page);
  expect(after.undo).toBe("Record take");
  const src = after.pool.find((p) => p.name === "Take 1 (punch 2.2)")!;
  expect(src).toBeTruthy();
  // It is put in as a take of the channel's family, already synced, over the guide (p. 31).
  expect(after.takes).toHaveLength(1);
  const take = after.takes[0]!;
  expect(take.source).toBe(src.id);
  expect([src.family, src.synced]).toEqual([after.family, true]);
  expect(after.family).not.toBeNull();
  // The fake microphone sounds through the punch area, so the take starts 50 ms before it.
  expect(take.start).toBe(g0 + 144_000 - 0.05 * RATE);
  expect([take.fadeIn, take.fadeOut]).toEqual([0.005 * RATE, 0.005 * RATE]);
  expect(after.selected).toEqual([take.id]);
  // The guide is untouched underneath, so Original back is always possible.
  expect(after.clips.map((c) => [c.start, c.length])).toEqual([[g0, 6 * RATE]]);
  await expect(page.getByTestId("takes-0")).toHaveText("1 take · ↑ ↓");
  // About 2 s of the recording follows the take's start (area plus post-roll), less the pre-roll kept.
  expect(take.length).toBeGreaterThan(1.5 * RATE);

  // Comping: highlight a stretch inside the take; ↑ goes to Original there, ↓ back to the take,
  // and the whole run of presses is one undo step (p. 31).
  await page.evaluate((k) => {
    const s = (window as unknown as { mdSession: S & { view: object } }).mdSession;
    s.setView({ ...s.view, selectedClips: [], area: { from: k.start + 12_000, to: k.start + 36_000, first: 0, last: 0 } });
  }, take);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("status")).toHaveText("Guide: Original. ⌘Z undoes.");
  let run = await state(page);
  expect(run.takes.map((k) => [k.start, k.length])).toEqual([[take.start, 12_000], [take.start + 36_000, take.length - 36_000]]);
  expect(run.undo).toBe("Back to the original");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("status")).toHaveText("Guide: Take 1 (punch 2.2). ⌘Z undoes.");
  run = await state(page);
  expect(run.takes).toHaveLength(3);
  expect(run.undo).toBe("Take: Take 1 (punch 2.2)");
  await page.keyboard.press("ControlOrMeta+z");
  run = await state(page);
  expect(run.takes.map((k) => [k.id, k.start, k.length])).toEqual([[take.id, take.start, take.length]]);
  expect(run.undo).toBe("Record take");

  // A take's edge trims it like a clip's (⌘ frees the magnet), covering less of the guide.
  const g = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: S & { view: { t0: number; pps: number } } }).mdSession;
    return { t0: s.view.t0, pps: s.view.pps };
  });
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const xEnd = box.x + ((take.start + take.length - g.t0) / RATE) * g.pps;
  await page.mouse.move(xEnd - 2, box.y + 108 + 40);
  await expect(page.getByTestId("deck-hint")).toHaveText(/Drag to trim/);
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.move(xEnd - 30, box.y + 108 + 40, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  run = await state(page);
  expect(run.takes[0]!.length).toBeLessThan(take.length - 20 * (RATE / g.pps));
  expect(run.undo).toBe("Trim · Take 1 (punch 2.2)");
  await page.keyboard.press("ControlOrMeta+z");

  // One step: undo brings back the guide alone.
  await page.keyboard.press("ControlOrMeta+z");
  const undone = await state(page);
  expect(undone.clips.map((c) => [c.start, c.length])).toEqual([[g0, 6 * RATE]]);
  expect(undone.takes).toEqual([]);
  await page.screenshot({ path: "test-results/punch.png" });

  // Without an area, ⇧R records from the playhead until Space stops it; the whole take is kept.
  // The comping above auditions as it goes: stop that first, or its playhead runs on past the
  // one set here (a race under load).
  await page.evaluate((at) => {
    const s = (window as unknown as { mdSession: S & { view: object; stop(): void } }).mdSession;
    s.stop();
    s.setView({ ...s.view, area: null, selectedClips: [], playhead: at + 48_000 });
  }, g0);
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("status")).toHaveText(/^Recording Take 1 \(punch 1\.2\) from the playhead\. Space, ⇧R or Esc stops\.$/);
  await page.waitForTimeout(1_500);
  await page.keyboard.press("Space");
  await expect(page.getByTestId("status")).toHaveText(new RegExp(`^Take 1 \\(punch 1\\.2\\) placed on Guide at ${((g0 + 48_000) / RATE).toFixed(3).replace(".", "\\.")} s`), { timeout: 20_000 });
  const cont = await state(page);
  const csrc = cont.pool.find((x) => x.name === "Take 1 (punch 1.2)")!;
  const ctake = cont.takes.find((c) => c.source === csrc.id)!;
  expect(ctake.start).toBe(g0 + 48_000);
  expect(ctake.length).toBeGreaterThan(1.2 * RATE);
  expect(cont.undo).toBe("Record take");
  expect(errors).toEqual([]);
});

// Owner's list, 2026-12-20: "R arms, Space records, simple", with a live waveform, and no error
// about importing audio first. In an empty project R adds a channel and arms it.
test("in an empty project R adds a channel and arms it, Space records with a live waveform and Space stops", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  type L = { project: { tracks: { name: string; clips: unknown[]; takes: unknown[] }[] }; recArmed: string | null; punching: boolean; liveTake: { points: unknown[] } | null; history: { undoLabel: string | null } };
  const s = () => page.evaluate(() => {
    const x = (window as unknown as { mdSession: L }).mdSession;
    return { tracks: x.project.tracks.map((t) => t.name), placed: x.project.tracks[0] ? x.project.tracks[0].clips.length + x.project.tracks[0].takes.length : 0, armed: x.recArmed, punching: x.punching, live: x.liveTake?.points.length ?? null, undo: x.history.undoLabel };
  });
  await page.getByTestId("deck-canvas").click({ position: { x: 600, y: 400 } });
  await page.keyboard.press("r");
  await expect.poll(async () => (await s()).armed).not.toBeNull();
  expect(await s()).toMatchObject({ tracks: ["Audio 1"], undo: "Add channel for recording · Audio 1" });
  await expect(page.getByTestId("status")).not.toContainText("Import audio");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await s()).punching).toBe(true);
  await expect.poll(async () => (await s()).live ?? 0).toBeGreaterThan(3);
  await page.waitForTimeout(800);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await s()).placed, { timeout: 10_000 }).toBe(1);
  expect(await s()).toMatchObject({ undo: "Record take", live: null, punching: false });
  // R again disarms; Space then plays.
  await page.keyboard.press("r");
  await expect.poll(async () => (await s()).armed).toBeNull();
  expect(errors).toEqual([]);
});
