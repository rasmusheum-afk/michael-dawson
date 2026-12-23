import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// The Spectral Attenuator after the owner's High-End Tamer artifact (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface";
// reference/demos/high-end-tamer.html; docs/spec/modules/spectral-attenuator.md; pp. 47–48): the
// window laid out as the artifact's three cards. The transport and what you hear (Original,
// Processed with its freshness dot, Delta, Match level, the status and the progress bar), the
// spectrum and the cut with the range's edges, the Range sliders, the readout and the resonances
// found, then Depth, Sensitivity and Speed, the result tiles, Mode and Detail. Each change is one
// named step; what is heard is view state.

type M = { kind: string; depth: number; sensitivity: string; speed: number; lo: number; hi: number; stereo: string; sharpness: number; trimDb: number; mix: number; tamer?: { mode: string } };
type C = { id: string; start: number; length: number; effects: M[] };
type S = {
  mdSession: {
    project: { rate: number; tracks: { clips: C[] }[] };
    audio: Map<string, { channels: { length: number }[] }>;
    view: { tier: number; playhead: number };
    playing: boolean;
    setView(v: unknown): void;
    history: { undoLabel: string | null };
    noiseAudition?: { mode: string } | null;
    edit(label: string, f: (p: { tracks: { clips: C[] }[] }) => unknown): void;
  };
};

/** Noise with a ringing 5 kHz tone and a 440 Hz tone below the range. */
function harsh(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  let s = 7;
  for (let i = 0; i < x.length; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    x[i] = (s / 4_294_967_296 - 0.5) * 0.05 + 0.2 * Math.sin((2 * Math.PI * 5_000 * i) / rate) + 0.2 * Math.sin((2 * Math.PI * 440 * i) / rate);
  }
  return monoWav(x, rate);
}

const mod = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "spectral")!);
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const heard = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.noiseAudition?.mode ?? "processed");
const playhead = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.playhead);

/** The x of a frequency on the display (the artifact's layout: 46 px on the left, 12 on the right). */
const xAt = (box: { x: number; width: number }, f: number) => box.x + 46 + ((box.width - 58) * Math.log(f / 1_000)) / Math.log(20);

/** The clip, a Spectral Attenuator added from the Effects card, its window open and rendered. */
async function open(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: harsh() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-spectral").click();
  await expect.poll(() => undo(page)).toBe("Add Spectral Attenuator · Vox");
  const win = page.getByRole("dialog", { name: "Spectral Attenuator, clip Vox" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  return { win, clip };
}

test("High-End Tamer: the three cards, what you hear, the range on the display and the sliders, each one step", async ({ page }) => {
  const { win, clip } = await open(page);
  // A new one is the High-End Tamer in Print mode, rendered at the clip's length.
  expect((await mod(page)).tamer).toEqual({ mode: "print" });
  await expect(win.getByTestId("spectral-use-tamer")).toHaveCount(0);
  const n = await page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels[0]?.length ?? 0, clip.id);
  expect(n).toBe(clip.length);
  await expect(win.getByTestId("spectral-hear-processed").locator(".md-st-fdot")).toHaveAttribute("data-s", "final");
  await expect(win.getByTestId("spectral-hear-processed")).toHaveAccessibleName("Processed, up to date");
  await expect(win.getByTestId("spectral-tile-time")).toContainText(/\d+\.\d s/);
  await expect(win.getByTestId("spectral-tile-time")).toContainText("Print, 4096-sample window");
  await expect(win.getByTestId("spectral-mode-note")).toHaveText("4096-sample window, 85 ms");
  await expect(win.getByTestId("spectral-sens")).toHaveAttribute("aria-description", "A bump counts as a resonance when it stands 4.0 dB above the spectrum on either side of it.");
  await expect(win.getByTestId("spectral-speed")).toHaveAttribute("aria-description", "Follows changes over about 140 ms.");
  await expect(win.getByTestId("spectral-recording")).toHaveText("Vox · 0:02.0 · mono");
  // Match level is the body's; the header does not repeat it as Auto-gain.
  await expect(win.getByTestId("fx-autogain")).toHaveCount(0);
  await expect(win.getByTestId("spectral-match")).toBeChecked();

  // Sensitivity is a dial of three positions: one arrow is one position, one step.
  await win.getByTestId("spectral-sens").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await mod(page)).sensitivity).toBe("high");
  expect(await undo(page)).toBe("Spectral sensitivity · Vox");
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("spectral-marks")).toContainText(/Strongest resonances found: (4\.9\d|5|5\.0\d) kHz/);
  await expect(win.getByTestId("spectral-display")).toHaveAttribute("aria-label", /Resonances found near (4\.9\d|5|5\.0\d) kHz/);
  await expect(win.getByTestId("spectral-tile-peak")).toContainText(/^Biggest cut−\d+\.\d dB/);

  // The readout follows the pointer over the display.
  const cv = win.getByTestId("spectral-display");
  await cv.scrollIntoViewIfNeeded();
  let box = (await cv.boundingBox())!;
  await page.mouse.move(xAt(box, 5_000), box.y + box.height * 0.7);
  await expect(win.getByTestId("spectral-readout")).toHaveText(/^(4\.9\d|5|5\.0\d) kHz · input −?\d+ dB · output −?\d+ dB · cut −?\d+\.\d dB$/);
  await page.mouse.move(xAt(box, 1_500), box.y + box.height * 0.7);
  await expect(win.getByTestId("spectral-readout")).toContainText("outside the range, untouched");

  // What you hear, from the keys: 3 the Delta, 1 Original, X back to Processed, B and D held.
  await win.getByTestId("spectral-hear-processed").focus();
  await page.keyboard.press("3");
  await expect.poll(() => heard(page)).toBe("removed");
  await expect(win.getByTestId("spectral-heard")).toHaveText(/^Delta: what is being removed, played \d+ dB louder\./);
  await page.keyboard.press("1");
  await expect.poll(() => heard(page)).toBe("original");
  await expect(win.getByTestId("spectral-hear-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("x");
  await expect.poll(() => heard(page)).toBe("processed");
  await page.keyboard.down("b");
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.up("b");
  await expect.poll(() => heard(page)).toBe("processed");
  await page.keyboard.down("d");
  await expect.poll(() => heard(page)).toBe("removed");
  await page.keyboard.up("d");
  await expect.poll(() => heard(page)).toBe("processed");
  // None of them is a step, and digits stay in the window: the Deck's set tier does not change.
  expect(await undo(page)).toBe("Spectral sensitivity · Vox");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(1);
  // The bar under the transport moves the playhead within the clip, and the arrows by a second.
  const bar = (await win.getByTestId("spectral-prog").boundingBox())!;
  await page.mouse.click(bar.x + bar.width / 4, bar.y + bar.height / 2);
  await expect.poll(async () => Math.abs((await playhead(page)) - (clip.start + 24_000))).toBeLessThan(400);
  await expect(win.getByTestId("spectral-time")).toHaveText(/^0:00\.\d \/ 0:02\.0$/);
  const p0 = await playhead(page);
  await win.getByTestId("spectral-hear-processed").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playhead(page)).toBe(p0 + 48_000);
  await expect(win.getByTestId("spectral-time")).toHaveText(/^0:01\.\d \/ 0:02\.0$/);

  // Drag the low edge on the display with a real pointer: one step where it lets go.
  await cv.scrollIntoViewIfNeeded();
  box = (await cv.boundingBox())!;
  const lo0 = (await mod(page)).lo;
  await page.mouse.move(xAt(box, lo0), box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(xAt(box, lo0) + 40, box.y + box.height * 0.5, { steps: 4 });
  await page.mouse.move(xAt(box, lo0) + 80, box.y + box.height * 0.5, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await mod(page)).lo).toBeGreaterThan(lo0);
  expect(await undo(page)).toBe("Spectral range low edge · Vox");
  expect((await mod(page)).lo % 10).toBe(0);
  // Far to the left it stops at 1 kHz.
  const lo1 = (await mod(page)).lo;
  await page.mouse.move(xAt(box, lo1), box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(Math.max(1, box.x - 20), box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await mod(page)).lo).toBe(1_000);
  // Past the high edge it stops where the range is kept: half as high again, as the artifact's.
  await page.mouse.move(xAt(box, 1_000), box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await mod(page)).lo).toBeCloseTo(16_000 / 1.5, 3);
  await expect(win.getByTestId("spectral-range-lo-v")).toHaveText("10.7 kHz");

  // The sliders: a slide is one step once it rests.
  await win.getByTestId("spectral-range-hi").focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await mod(page)).hi).toBeGreaterThan(16_000);
  expect(await undo(page)).toBe("Spectral range high edge · Vox");
  const hi = (await mod(page)).hi;
  expect(hi % 10).toBe(0);
  await expect(win.getByTestId("spectral-range-hi")).toHaveAttribute("aria-valuetext", `${Math.round(hi / 100) / 10} kHz`);
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
});

test("High-End Tamer: Depth by drag, Speed, Mode, Detail and Output trim on playback, each one step", async ({ page }) => {
  const { win, clip } = await open(page);
  // Depth: 50 px up is 50/180 of its travel, one step where it lets go.
  await win.getByTestId("spectral-depth").scrollIntoViewIfNeeded();
  const k = (await win.getByTestId("spectral-depth").boundingBox())!;
  await page.mouse.move(k.x + k.width / 2, k.y + 20);
  await page.mouse.down();
  await page.mouse.move(k.x + k.width / 2, k.y);
  await page.mouse.move(k.x + k.width / 2, k.y - 30);
  await page.mouse.up();
  await expect.poll(async () => (await mod(page)).depth).toBeCloseTo(0.78, 6);
  expect(await undo(page)).toBe("Spectral depth · Vox");
  await expect(win.getByTestId("spectral-depth")).toHaveAttribute("aria-description", "How much of each resonance is taken out: strong.");
  // The clip renders again; Processed is out of date until it has.
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("spectral-hear-processed").locator(".md-st-fdot")).toHaveAttribute("data-s", "final");
  // Double-click resets it, as one step.
  await win.getByTestId("spectral-depth").dblclick();
  await expect.poll(async () => (await mod(page)).depth).toBe(0.5);

  // ⌥ and an arrow move a stepped dial by at least one step, down as well as up.
  await win.getByTestId("spectral-depth").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await mod(page)).depth).toBeCloseTo(0.49, 6);
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await mod(page)).depth).toBeCloseTo(0.51, 6);
  // The low edge's slider moves by at least the 10 Hz an edge is kept to, so it never sticks.
  await win.getByTestId("spectral-range-lo").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await mod(page)).lo).toBe(2_470);
  expect(await undo(page)).toBe("Spectral range low edge · Vox");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await mod(page)).lo).toBe(2_480);

  // Speed from the keys, ⌥ finer: one step 300 ms after the last.
  await win.getByTestId("spectral-speed").focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await mod(page)).speed).toBeCloseTo(0.7, 6);
  expect(await undo(page)).toBe("Spectral speed · Vox");
  await expect(win.getByTestId("spectral-speed")).toHaveAttribute("aria-valuetext", "Quick Speed");

  // Mode: Live is one step, with its own window.
  await win.getByTestId("spectral-mode-live").click();
  expect((await mod(page)).tamer).toEqual({ mode: "live" });
  expect(await undo(page)).toBe("Spectral mode Live · Vox");
  await expect(win.getByTestId("spectral-mode-note")).toHaveText("2048-sample window, 43 ms");
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("spectral-tile-time")).toContainText("Live, 2048-sample window");

  // Detail: Sharpness, Stereo and Output trim.
  await win.getByText("Detail", { exact: true }).click();
  // A digit on the select stays in the window: the Deck's set tier does not change.
  await win.getByTestId("spectral-sharp").focus();
  await page.keyboard.press("2");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(1);
  await win.getByTestId("spectral-sharp").selectOption({ label: "Narrow (a twelfth of an octave)" });
  await expect.poll(async () => (await mod(page)).sharpness).toBeCloseTo(1 / 12, 9);
  expect(await undo(page)).toBe("Spectral sharpness · Vox");
  await win.getByTestId("spectral-stereo-independent").click();
  expect((await mod(page)).stereo).toBe("independent");
  expect(await undo(page)).toBe("Spectral stereo · Vox");
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  // Output trim is heard on top of Match level and never renders the clip again.
  await page.evaluate((id) => {
    (window as unknown as { kept: unknown }).kept = (window as unknown as S).mdSession.audio.get(`fx:${id}`);
  }, clip.id);
  await win.getByTestId("spectral-trim").focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(win.getByTestId("spectral-trim-v")).toHaveText("−1.0 dB");
  await expect.poll(async () => (await mod(page)).trimDb).toBe(-1);
  expect(await undo(page)).toBe("Spectral output trim · Vox");
  await page.waitForTimeout(500);
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready");
  expect(await page.evaluate((id) => (window as unknown as { kept: unknown }).kept === (window as unknown as S).mdSession.audio.get(`fx:${id}`), clip.id)).toBe(true);
  // Mix belongs to version one and is not shown on the High-End Tamer.
  await expect(win.getByRole("spinbutton", { name: "Mix in %" })).toHaveCount(0);

  // Bare letters stay in the window: Q does not quantize the clip behind it.
  const before = await undo(page);
  await win.getByTestId("spectral-hear-processed").focus();
  await page.keyboard.press("q");
  expect(await undo(page)).toBe(before);
  // The window still fits on screen.
  const wb = (await win.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(wb.y + wb.height).toBeLessThanOrEqual(vp.height + 1);
  // A segment pressed with the pointer lets go of the focus, so Space plays, as in the artifact.
  await win.getByTestId("spectral-hear-original").click();
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(false);
  // The window's keys still work from there.
  await page.keyboard.press("3");
  await expect.poll(() => heard(page)).toBe("removed");
  await page.keyboard.press("1");
  await expect.poll(() => heard(page)).toBe("original");
  // Closing it ends what it was playing.
  await win.getByRole("button", { name: "Close Spectral Attenuator" }).click();
  await expect.poll(() => heard(page)).toBe("processed");
});

test("A Spectral Attenuator from before the High-End Tamer keeps version one until it is switched, as one step", async ({ page }) => {
  const { win } = await open(page);
  await page.evaluate(() => {
    (window as unknown as S).mdSession.edit("Spectral Attenuator from before the High-End Tamer", (p) => ({ ok: true, project: { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map(({ tamer: _t, ...m }) => m) })) })) } }));
  });
  expect((await mod(page)).tamer).toBeUndefined();
  await expect(win.getByTestId("spectral-use-tamer")).toBeVisible();
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("spectral-tile-time")).toContainText("Version one, 4096-sample window");
  await expect(win.getByTestId("spectral-sens")).toHaveAttribute("aria-description", "A bump counts as a resonance when it stands 6.3 dB above the spectrum on either side of it.");
  await expect(win.getByTestId("spectral-mode-live")).toHaveCount(0);
  await win.getByText("Detail", { exact: true }).click();
  await expect(win.getByRole("spinbutton", { name: "Mix in %" })).toBeVisible();
  await expect(win.getByTitle("Rendered into the clip, as before the High-End Tamer")).toBeVisible();
  await win.getByTestId("spectral-use-tamer").click();
  expect((await mod(page)).tamer).toEqual({ mode: "print" });
  expect(await undo(page)).toBe("Use the High-End Tamer · Vox");
  await expect(win.getByTestId("spectral-use-tamer")).toHaveCount(0);
  await expect(win.getByTestId("spectral-sens")).toHaveAttribute("aria-description", "A bump counts as a resonance when it stands 4.0 dB above the spectrum on either side of it.");
  await expect(win.getByTestId("spectral-status")).toHaveText("Ready", { timeout: 60_000 });
});

test("High-End Tamer: every control in the window has a Guide entry, reached by keyboard focus too", async ({ page }) => {
  const { win } = await open(page);
  await win.getByText("Detail", { exact: true }).click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const handles = await win.locator("button, input, select, canvas, [tabindex], [data-guide]").elementHandles();
  expect(handles.length).toBeGreaterThan(25);
  const missing: string[] = [];
  for (const h of handles) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") missing.push(`${name} → ${entry || "nothing"}`);
  }
  expect(missing).toEqual([]);
  for (const [id, entry] of [
    ["spectral-display", "spectral-display"], ["spectral-hear-delta", "spectral-hear"], ["spectral-match", "spectral-match"], ["spectral-range-lo", "spectral-range"],
    ["spectral-depth", "spectral-knobs"], ["spectral-mode-print", "spectral-mode"], ["spectral-trim", "spectral-detail"], ["spectral-tile-level", "spectral-tiles"], ["spectral-play", "spectral-transport"],
    ["spectral-readout", "spectral-readout"], ["spectral-heard", "spectral-heard"], ["spectral-recording", "spectral-recording"],
  ] as const) {
    await win.getByTestId(id).evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card).toHaveAttribute("data-entry", entry);
  }
});
