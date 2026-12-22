import { expect, test, type Page } from "@playwright/test";
import { BAR1, timeX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// The owner's list of 2026-12-19 (revision 5). Real pointer and key events; the session is only read.

type Clip = { id: string; start: number; length: number; sourceStart: number; fadeIn: number | null; fadeOut: number | null };
type W = { mdSession: { project: { rate: number; chords?: { start: number; length: number; symbol: string }[]; tracks: { clips: Clip[] }[] }; view: { pps: number; t0: number }; history: { undoLabel: string | null } } };
const sess = <T>(page: Page, f: (s: W["mdSession"]) => T) => page.evaluate(`(${f.toString()})(window.mdSession)`) as Promise<T>;

async function fresh(page: Page) {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
}

test("a bare clip edge trims in the fade band; the square inside it makes a fade (smart tool)", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Gtr");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const x0 = box.x + (await timeX(page, BAR1));
  const y = box.y + 108 + 10;
  // The edge itself, high in the clip: a trim, which keeps the audio in time.
  await page.mouse.move(x0 + 2, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/^Drag to trim/);
  await page.mouse.down();
  await page.mouse.move(x0 + 50, y, { steps: 6 });
  await page.mouse.up();
  let c = (await sess(page, (s) => s.project.tracks[0]!.clips[0]!))!;
  expect(c.start - BAR1).toBe(c.sourceStart);
  expect(c.start).toBeGreaterThan(BAR1);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Trim · Gtr");
  // The square 12 px inside the new edge: drag it in for a fade-in.
  const nx = box.x + (await timeX(page, c.start));
  await page.mouse.move(nx + 12, y);
  await expect(page.getByTestId("deck-hint")).toHaveText(/make or lengthen the fade/);
  await page.mouse.down();
  await page.mouse.move(nx + 80, y, { steps: 6 });
  await page.mouse.up();
  c = (await sess(page, (s) => s.project.tracks[0]!.clips[0]!))!;
  expect(c.fadeIn ?? 0).toBeGreaterThan(0.4 * 48_000);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Fade in · Gtr");
  await page.screenshot({ path: "test-results/r5-fade-handles.png" });
});

test("a chord block's end drags along the timeline, on the beat, as one step", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("lane-chords").click();
  const lane = (await page.getByRole("group", { name: /Chord lane/ }).boundingBox())!;
  await page.mouse.click(lane.x + (await timeX(page, BAR1)) + 5, lane.y + lane.height / 2);
  await page.getByTestId("chord-input").fill("C Am");
  await page.keyboard.press("Enter");
  await expect.poll(() => sess(page, (s) => (s.project.chords ?? []).length)).toBe(2);
  const b = (await page.getByTestId("chord-0").boundingBox())!;
  const pps = await sess(page, (s) => s.view.pps);
  // 4 bars at 100 bpm in 4/4: one bar is 2.4 s. Drag C's end one more bar.
  await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 2 + 2.4 * pps, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  const ch = await sess(page, (s) => (s.project.chords ?? []).map((c) => [c.symbol, c.start, c.length]));
  expect(ch[0]).toEqual(["C", BAR1, 2 * 2.4 * 48_000]);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Chord end · C");
  // The start of C dragged a beat later.
  const b2 = (await page.getByTestId("chord-0").boundingBox())!;
  await page.mouse.move(b2.x + 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + 2 + 0.6 * pps, b2.y + b2.height / 2, { steps: 8 });
  await page.mouse.up();
  const c0 = await sess(page, (s) => (s.project.chords ?? [])[0]!);
  expect(c0.start).toBe(BAR1 + 0.6 * 48_000);
});

test("a click on the ruler while playing plays from there; Space plays on from the pause and ⇧Space from the last click", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Long.wav", mimeType: "audio/wav", buffer: sineWav(20, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const R = 48_000;
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  const at = BAR1 + 12 * R;
  await page.mouse.click(box.x + (await timeX(page, at)), box.y + 10);
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => { const s = (window as unknown as { mdSession: { playing: boolean; view: { playhead: number } } }).mdSession; return { playing: s.playing, ph: s.view.playhead }; });
  expect(st.playing).toBe(true);
  expect(st.ph).toBeGreaterThanOrEqual(at);
  expect(st.ph).toBeLessThan(at + 2 * R);
  await page.keyboard.press("Space");
  const paused = await page.evaluate(() => (window as unknown as { mdSession: { view: { playhead: number } } }).mdSession.view.playhead);
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { view: { playhead: number } } }).mdSession.view.playhead)).toBeGreaterThanOrEqual(paused);
  await page.keyboard.press("Space");
  // ⇧Space (and ⌘Space) goes back to where the ruler was clicked, not where playback stopped.
  await page.keyboard.press("Shift+Space");
  await page.waitForTimeout(200);
  const ph2 = await page.evaluate(() => (window as unknown as { mdSession: { view: { playhead: number } } }).mdSession.view.playhead);
  expect(ph2).toBeLessThan(at + 0.6 * R);
  await page.keyboard.press("Space");
  // The Projects button opens Projects, as ⌘O does.
  await page.getByTestId("projects-button").click();
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeVisible();
});

test("an empty timeline zooms out and in and scrolls; many channels scroll in the Deck and the Desk", async ({ page }) => {
  await fresh(page);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const pps0 = await sess(page, (s) => s.view.pps);
  await page.getByRole("group", { name: "Zoom" }).getByRole("button").first().click();
  expect(await sess(page, (s) => s.view.pps)).toBeLessThan(pps0);
  await page.getByRole("group", { name: "Zoom" }).getByRole("button").last().click();
  await page.getByRole("group", { name: "Zoom" }).getByRole("button").last().click();
  expect(await sess(page, (s) => s.view.pps)).toBeGreaterThan(pps0);
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 300);
  await page.keyboard.up("Shift");
  await expect.poll(() => sess(page, (s) => s.view.t0)).toBeGreaterThan(0);

  const files = Array.from({ length: 12 }, (_, i) => ({ name: `T${i}.wav`, mimeType: "audio/wav", buffer: sineWav(1, 200 + i * 20) }));
  await page.getByTestId("import-input").setInputFiles(files);
  await expect(page.getByTestId("channel-11")).toBeAttached({ timeout: 20000 });
  await expect(page.getByTestId("channel-11")).not.toBeInViewport();
  // ⌥ + wheel over the timeline scrolls the channels; so does a plain wheel over their names.
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, 2000);
  await page.keyboard.up("Alt");
  await expect(page.getByTestId("channel-11")).toBeInViewport();
  await expect(page.getByTestId("deck-rows-scroll")).toBeVisible();
  const head = (await page.getByTestId("channel-11").boundingBox())!;
  await page.mouse.move(head.x + 20, head.y + 10);
  await page.mouse.wheel(0, -3000);
  await expect(page.getByTestId("channel-0")).toBeInViewport();
  // The Desk: a plain wheel over the strips scrolls them sideways.
  await page.getByRole("tab", { name: "Desk" }).click();
  const chans = page.getByRole("list", { name: "Channels" });
  const cb = (await chans.boundingBox())!;
  await page.mouse.move(cb.x + 200, cb.y + 40);
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => chans.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test("the Desk: a strip's colour, a strip dragged to another place, and Saturation on a group and an aux", async ({ page }) => {
  await fresh(page);
  await page.getByRole("tab", { name: "Desk" }).click();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "New channel" }).click();
  const names = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { name: string; hue: number }[] } } }).mdSession.project.tracks.map((t) => `${t.name}:${t.hue}`));
  const first = (await names())[0]!.split(":")[0]!;
  // Colour: the dot by the strip's number opens eight named colours.
  const strip1 = page.getByRole("listitem", { name: new RegExp(`^Channel 1, ${first}`) });
  await strip1.getByRole("button", { name: /^Colour of/ }).click();
  await page.getByRole("group", { name: `Colour of ${first}` }).getByRole("button", { name: "Rose" }).click();
  expect((await names())[0]).toBe(`${first}:4`);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string } } }).mdSession.history.undoLabel)).toBe(`Colour · ${first} · Rose`);
  // Drag the first strip's head past the third.
  const head1 = strip1.locator(".md-head");
  const strip3 = page.getByRole("listitem", { name: /^Channel 3,/ });
  const b3 = (await strip3.boundingBox())!;
  await head1.dragTo(strip3, { targetPosition: { x: b3.width - 10, y: 200 } });
  await expect.poll(async () => (await names()).map((n) => n.split(":")[0])[2]).toBe(first);
  // A group bus and an aux both offer Saturation.
  await page.getByRole("button", { name: "New group bus" }).click();
  await page.getByRole("button", { name: /^Add module to Group/ }).click();
  await expect(page.getByRole("menuitem", { name: /Saturation/ })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: /^Add module to Aux/ }).click();
  await expect(page.getByRole("menuitem", { name: /^EQ/ })).toBeEnabled();
  await expect(page.getByRole("menuitem", { name: /Compressor/ })).toBeEnabled();
  await expect(page.getByRole("menuitem", { name: /Saturation/ })).toBeEnabled();
});

test("the Compressor's transfer curve has input along the bottom, and its threshold handle drags as one step", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Tone" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  await page.getByRole("button", { name: "Compressor, Tone" }).click();
  const win = page.getByRole("dialog", { name: /^Compressor, channel/ });
  await expect(win.locator(".md-loom-cap")).toContainText("input along the bottom, output up the side");
  const before = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { modules: { kind: string; threshold?: number }[] }[] } } }).mdSession.project.tracks[0]!.modules.find((m) => m.threshold !== undefined)!.threshold!);
  const tf = win.getByTestId("comp-transfer");
  const b = (await tf.boundingBox())!;
  // The threshold handle sits on the curve at (threshold, threshold) in dB: map it to pixels.
  const M = 26;
  const px = (db: number) => ((db + 80) / 80) * (b.width - M - 8);
  const hx = b.x + M + px(before);
  // Its height carries the gain-match, so find it by hovering up the threshold's line until the
  // pointer turns into the move cursor.
  let hy = -1;
  for (let y = b.y + 4; y < b.y + b.width - M; y += 4) {
    await page.mouse.move(hx, y);
    if ((await tf.evaluate((c) => (c as HTMLElement).style.cursor)) === "move") {
      hy = y;
      break;
    }
  }
  expect(hy).toBeGreaterThan(0);
  await page.mouse.down();
  await page.mouse.move(hx + 20, hy, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Compressor threshold and ratio · Tone");
  const after = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { modules: { threshold?: number }[] }[] } } }).mdSession.project.tracks[0]!.modules.find((m) => m.threshold !== undefined)!.threshold!);
  expect(after).toBeGreaterThan(before);
});

test("PAN+: the source and format matrix opens one cell, and the binaural position is a lane in Automation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  const matrix = win.getByTestId("pan-matrix");
  await expect(matrix.getByRole("button", { name: /Level only/ })).toBeEnabled();
  await expect(matrix.getByRole("button", { name: /What the mono bounce keeps/ })).toBeDisabled();
  await expect(win.getByTestId("pan-cell")).toHaveAttribute("data-cell", "mono-stereo");
  await matrix.getByRole("button", { name: /In the middle or around the head/ }).click();
  await expect(win.getByTestId("pan-cell")).toHaveAttribute("data-cell", "mono-binaural");
  await expect(win.getByRole("radio", { name: "Binaural" })).toHaveAttribute("aria-checked", "true");
  // No triangle any more.
  await expect(win.locator(".md-pp-tri")).toHaveCount(0);
  await win.getByRole("button", { name: /^Close/ }).click();

  await page.getByRole("tab", { name: "Automation" }).click();
  await page.getByTestId("lane-add").selectOption({ label: "Binaural position · Tone" });
  const lane = page.getByTestId("binaural-lane");
  await expect(lane).toBeVisible();
  await expect(page.getByTestId("binaural-value")).toContainText("ahead");
  const cv = lane.locator("canvas");
  const b = (await cv.boundingBox())!;
  // A click a quarter of the way down is 90° right.
  await page.mouse.click(b.x + b.width * 0.5, b.y + 6 + (96 - 12) * 0.25);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Add point · Binaural position · Tone");
  const az = await page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { position?: { passes: { az: number }[][] } }[] } } }).mdSession.project.tracks[0]!.position!.passes[0]!.map((q) => q.az));
  expect(az).toHaveLength(2);
  expect(az[1]).toBe(90);
});

test("a listening setup plays through its chain and leaves the export alone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Tone.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Tone");
  await page.getByRole("tab", { name: "Desk" }).click();
  const steps = await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
  await page.getByTestId("setup-stairwell").click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.waitForTimeout(500);
  await page.getByTestId("setup-cubes").click();
  await page.waitForTimeout(300);
  await page.keyboard.press("Space");
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe(steps);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { monitor: string } }).mdSession.monitor)).toBe("cubes");
  expect(errors).toEqual([]);
});

test("editing upgrades: ⌥→ nudges a grid step and ⌥⌘← 1 ms, Trim end here, , and . mark an area, the return point shows", async ({ page }) => {
  await fresh(page);
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Gtr");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const R = 48_000;
  const clip = () => sess(page, (s) => s.project.tracks[0]!.clips[0]!);
  // Select the clip (its lower half grabs), then nudge.
  await page.mouse.click(box.x + (await timeX(page, BAR1 + 2 * R)), box.y + 108 + 50);
  await page.keyboard.press("Alt+ArrowRight");
  const eighth = 0.3 * R; // 100 bpm
  expect((await clip()).start).toBe(BAR1 + eighth);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Nudge · Gtr");
  // On the and of beat 1, it says so as the lanes do (the bug scan of revision 8 found "to 1.1").
  await expect(page.getByTestId("status")).toHaveText(/^Nudge · Gtr: to 1\.1\+ \(\+300 ms, one grid step\)/);
  await page.keyboard.press("Alt+ControlOrMeta+ArrowLeft");
  expect((await clip()).start).toBe(BAR1 + eighth - 48);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await clip()).start).toBe(BAR1);
  // Trim end here: the playhead inside the selected clip.
  await page.evaluate((at) => { const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession; s.setView({ ...s.view, playhead: at }); }, BAR1 + 4 * R);
  await page.getByTestId("context-strip").getByRole("button", { name: "Trim end here" }).click();
  let c = await clip();
  expect(c.start + c.length).toBe(BAR1 + 4 * R);
  expect(c.sourceStart).toBe(0);
  expect(await sess(page, (s) => s.history.undoLabel)).toBe("Trim end · Gtr");
  // . before , is refused; Esc takes the refusal down (and drops the clip's selection).
  await page.keyboard.press("Period");
  await expect(page.getByTestId("status")).toHaveText(/^Press , where the area starts first/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("status")).toHaveText("");
  // , and . mark an area on the selected channel.
  await page.getByTestId("channel-0").getByText("Gtr", { exact: true }).click();
  await page.evaluate((at) => { const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession; s.setView({ ...s.view, playhead: at }); }, BAR1 + R);
  await page.keyboard.press("Comma");
  await expect(page.getByTestId("status")).toHaveText(/^Area starts at /);
  await page.evaluate((at) => { const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession; s.setView({ ...s.view, playhead: at }); }, BAR1 + 2 * R);
  await page.keyboard.press("Period");
  const area = await page.evaluate(() => (window as unknown as { mdSession: { view: { area: unknown } } }).mdSession.view.area);
  expect(area).toEqual({ from: BAR1 + R, to: BAR1 + 2 * R, first: 0, last: 0 });
  await expect(page.getByTestId("status")).toHaveText(/\(1\.00 s\) on Gtr\.$/);
  // The return point: once the playhead has moved on, the ruler shows where ⌘Space will start.
  const at = BAR1 + 3 * R;
  await page.mouse.click(box.x + (await timeX(page, at)), box.y + 10);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  const shown = Number(await page.getByTestId("return-at").textContent());
  expect(Math.abs(shown - at)).toBeLessThan(0.05 * R);
  await page.screenshot({ path: "test-results/editing-upgrades.png" });
});
