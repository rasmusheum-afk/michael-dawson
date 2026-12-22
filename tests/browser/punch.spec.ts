import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, punch-in on the Deck (docs/spec/systems/recording-clips-notes.md; draft pp. 31–32):
// arm a channel, highlight an area, ⇧R records over it with pre- and post-roll from the fake
// microphone, and the recording lands on the channel as one "Record" step: 50 ms before the
// first sound, placed earlier by the round trip.

type C = { id: string; name: string; source: string; start: number; length: number; sourceStart: number; fadeIn: number | null; fadeOut: number | null };
type S = { project: { rate: number; pool: { id: string; name: string; family: string | null; synced: boolean }[]; tracks: { clips: C[]; family: string | null }[] }; history: { undoLabel: string | null }; view: { selectedClips: string[] }; setView(v: unknown): void };

const RATE = 48_000;
const ROUND_TRIP = 480;

async function state(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    return { clips: s.project.tracks[0]!.clips, family: s.project.tracks[0]!.family, pool: s.project.pool, undo: s.history.undoLabel, selected: s.view.selectedClips };
  });
}

test("records over the area on the armed channel as one step", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Guide.wav", mimeType: "audio/wav", buffer: sineWav(6, 370) }]);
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
  expect(after.undo).toBe("Record");
  const src = after.pool.find((p) => p.name === "Take 1 (punch 2.2)")!;
  expect(src).toBeTruthy();
  // It is an ordinary clip on the channel (owner's notes, 2026-12-21), its file filed under the
  // channel and already synced, and it covers the guide where it lies.
  expect([src.family, src.synced]).toEqual([after.family, true]);
  const take = after.clips.find((c) => c.source === src.id)!;
  expect(take.start).toBe(g0 + 144_000 - 0.05 * RATE);
  expect([take.fadeIn, take.fadeOut]).toEqual([null, null]); // the short fades every clip has
  expect(after.selected).toEqual([take.id]);
  // About 2 s of the recording follows its start (area plus post-roll), less the pre-roll kept.
  expect(take.length).toBeGreaterThan(1.5 * RATE);
  const before = after.clips.find((c) => c.start === g0)!;
  expect(before.start + before.length).toBe(take.start);

  // ↓ swaps the guide back in for it, ↑ the recording again, in one step.
  await page.evaluate((id) => {
    const s = (window as unknown as { mdSession: S & { view: object } }).mdSession;
    s.setView({ ...s.view, selectedClips: [id], area: null });
  }, take.id);
  const sources = async () => (await state(page)).clips.map((c) => c.source);
  await page.keyboard.press("ArrowDown");
  await expect.poll(sources).not.toContain(src.id);
  await page.keyboard.press("ArrowUp");
  await expect.poll(sources).toContain(src.id);
  expect((await state(page)).undo).toBe("Record");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Its edge trims, its body moves and its seam crossfades, as any clip's do.
  const g = await page.evaluate(() => (window as unknown as { mdSession: S & { view: { t0: number; pps: number } } }).mdSession.view);
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  const x = (t: number) => box.x + ((t - g.t0) / RATE) * g.pps;
  const drag = async (from: number, to: number, y: number, free = false) => {
    await page.mouse.move(from, y);
    if (free) await page.keyboard.down("Control");
    await page.mouse.down();
    await page.mouse.move((from + to) / 2, y, { steps: 4 });
    await page.mouse.move(to, y, { steps: 4 });
    await page.mouse.up();
    if (free) await page.keyboard.up("Control");
  };
  const rec = async () => (await state(page)).clips.find((c) => c.source === src.id)!;
  // The bottom of the seam between the guide and the recording: pulled left, they overlap.
  await drag(x(take.start), x(take.start) - 24, box.y + 108 + 66 - 8, true);
  let k = await rec();
  expect((await state(page)).undo).toMatch(/^Crossfade/);
  expect(k.start).toBeLessThan(take.start);
  // And MXF joins the recording to the clip beside it, from the chip the crossfade offers. The
  // guide is an F♯4 like the fake microphone's beep, because MXF needs a note both clips share.
  await page.getByRole("button", { name: "Magic crossfade" }).click();
  await expect.poll(async () => (await state(page)).undo, { timeout: 20_000 }).toMatch(/^Magic crossfade/);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await drag(x(take.start + take.length) - 2, x(take.start + take.length) - 30, box.y + 108 + 32, true);
  k = await rec();
  expect(k.length).toBeLessThan(take.length - 20 * (RATE / g.pps));
  expect((await state(page)).undo).toBe("Trim · Take 1 (punch 2.2)");
  await page.keyboard.press("ControlOrMeta+z");
  await drag(x(take.start + take.length / 2), x(take.start + take.length / 2) + 80, box.y + 108 + 50);
  k = await rec();
  expect(k.start).toBeGreaterThan(take.start + 40 * (RATE / g.pps));
  expect(k.length).toBe(take.length);
  expect((await state(page)).undo).toBe("Move · Take 1 (punch 2.2)");
  await page.keyboard.press("ControlOrMeta+z");

  // One step: undo brings back the guide alone.
  await page.keyboard.press("ControlOrMeta+z");
  const undone = await state(page);
  expect(undone.clips.map((c) => [c.start, c.length])).toEqual([[g0, 6 * RATE]]);
  await page.screenshot({ path: "test-results/punch.png" });

  // Without an area, ⇧R records from the playhead until Space stops it; all of it is kept.
  // The swap above auditions as it goes: stop that first, or its playhead runs on past the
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
  const ctake = cont.clips.find((c) => c.source === csrc.id)!;
  expect(ctake.start).toBe(g0 + 48_000);
  expect(ctake.length).toBeGreaterThan(1.2 * RATE);
  expect(cont.undo).toBe("Record");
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
  type L = { project: { tracks: { name: string; clips: unknown[] }[] }; recArmed: string | null; punching: boolean; liveTake: { points: unknown[] } | null; history: { undoLabel: string | null } };
  const s = () => page.evaluate(() => {
    const x = (window as unknown as { mdSession: L }).mdSession;
    return { tracks: x.project.tracks.map((t) => t.name), placed: x.project.tracks[0] ? x.project.tracks[0].clips.length : 0, armed: x.recArmed, punching: x.punching, live: x.liveTake?.points.length ?? null, undo: x.history.undoLabel };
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
  expect(await s()).toMatchObject({ undo: "Record", live: null, punching: false });
  // R again disarms; Space then plays.
  await page.keyboard.press("r");
  await expect.poll(async () => (await s()).armed).toBeNull();
  expect(errors).toEqual([]);
});
