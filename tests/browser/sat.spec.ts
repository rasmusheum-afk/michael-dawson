import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, Saturation (docs/spec/modules/saturation.md; pp. 50–52), laid out as the owner's
// Saturator demo: added on a channel from the + slot, its window's controls are one named step
// each, the three views draw, the Even/Odd meter follows Balance, Quality shows the latency it
// adds, Bypass and Hold for Delta change only what is heard, and the loudness line reads the
// channel in and out.

type M = { kind: string; amount: number; balance: number; quality: string; hardness: number };
type W = { mdSession: { project: { tracks: { modules: M[] }[] }; history: { undoLabel: string | null }; compAudition?: { mode: string }; view: object; setView(v: unknown): void } };

function tone(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.25 * Math.sin((2 * Math.PI * 110 * i) / rate);
  return monoWav(x, rate);
}

const sat = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "sat")!);
const label = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
const heard = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).mdSession.compAudition?.mode ?? null);

test("Saturation: Amount, Balance with its detent, the three views, the meter and Quality's latency", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Saturation" }).click();
  await page.getByRole("button", { name: /^Saturation, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Saturation, channel/ });
  await expect(win).toBeVisible();
  // The exact values are typed under Detail.
  await win.locator("summary", { hasText: "Detail" }).click();
  await expect(win.getByTestId("sat-amount-caption")).toHaveText(/^35% = about \+9 dB drive, [\d.]+% distortion$/);
  await expect(win.getByTestId("sat-status")).toHaveText(/Latency 32 samples \(0\.67 ms\), compensated/);
  await expect(win.getByTestId("sat-wave")).toBeVisible();

  // Amount: typed, one named step; out of range is refused in words and changes nothing.
  const amount = win.getByRole("spinbutton", { name: "Amount in %", exact: true });
  await amount.fill("70");
  await amount.press("Enter");
  expect((await sat(page)).amount).toBe(70);
  expect(await label(page)).toBe("Saturation amount · Bass");
  await amount.fill("150");
  await amount.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Amount goes from 0 to 100%.");
  expect((await sat(page)).amount).toBe(70);
  await expect(amount).toHaveValue("70");

  // Balance: near the centre it rests on balanced; further out it moves, and the meter follows.
  const even0 = await win.getByTestId("sat-even").textContent();
  const bal = win.getByTestId("sat-balance");
  await bal.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  expect((await sat(page)).balance).toBe(0);
  await expect(win.getByTestId("sat-balance-words")).toHaveText("Odd ◂ balanced ▸ Even");
  for (let i = 0; i < 56; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await sat(page)).balance).toBe(0.6);
  expect(await label(page)).toBe("Saturation balance · Bass");
  await expect(win.getByTestId("sat-balance-words")).toHaveText("Odd ◂ more even 60 ▸ Even");
  await expect(win.getByTestId("sat-even")).not.toHaveText(even0 ?? "");

  // Views: 2 and 3 switch inside the window; the harmonics show even bars.
  await win.getByTestId("sat-view-wave").focus();
  await page.keyboard.press("2");
  await expect(win.getByTestId("sat-curve")).toBeVisible();
  await page.keyboard.press("3");
  await expect(win.getByTestId("sat-harmonics")).toBeVisible();
  expect(Number(await win.getByTestId("sat-h2").getAttribute("data-db"))).toBeGreaterThan(-60);
  await expect(win.getByRole("radio", { name: /Harmonics/ })).toHaveAttribute("aria-checked", "true");

  // Quality: Eco has no latency; Standard is 2× with 32 samples. Each choice is one step.
  const quality = win.getByTestId("sat-quality");
  await quality.selectOption("eco");
  expect((await sat(page)).quality).toBe("eco");
  expect(await label(page)).toBe("Saturation quality · Bass");
  await expect(win.getByTestId("sat-status")).toHaveText(/Latency 0 samples/);
  await quality.selectOption("standard");
  expect((await sat(page)).quality).toBe("standard");
  await expect(win.getByTestId("sat-status")).toHaveText(/Latency 32 samples/);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await sat(page)).quality).toBe("eco");
  await expect(quality).toHaveValue("eco");

  // Playing through it works: the meter moves and no refusal appears.
  await page.keyboard.press("Escape");
  await expect(win).toBeHidden();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector('[data-testid="status"]')?.textContent ?? "")).not.toContain("refus");
  await page.keyboard.press("Space");
});

test("Saturation on a clip: added from the Effects card, its cache is the clip's length, on time", async ({ page }) => {
  type C = { id: string; length: number; effects: { kind: string }[] };
  type S = { mdSession: { project: { tracks: { clips: C[] }[] }; audio: Map<string, { channels: { length: number }[] }>; view: object; setView(v: unknown): void; history: { undoLabel: string | null } } };
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-sat").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe("Add Saturation · Bass");
  const win = page.getByRole("dialog", { name: "Saturation, clip Bass" });
  await expect(win).toBeVisible();
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 15_000 });
  // Latency is made up inside the cache: same length as the clip, nothing added, nothing cut.
  const n = await page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels[0]?.length ?? 0, clip.id);
  expect(n).toBe(clip.length);
  // 1/2/3 belong to the window, wherever its focus is: the Deck's set tier stays put.
  const tier = () => page.evaluate(() => ((window as unknown as { mdSession: { view: { tier: number } } }).mdSession.view.tier));
  const before = await tier();
  await win.getByRole("button", { name: "Bypass Saturation" }).focus();
  await page.keyboard.press("2");
  await expect(win.getByTestId("sat-curve")).toBeVisible();
  await win.getByTestId("sat-balance").focus();
  await page.keyboard.press("3");
  await expect(win.getByTestId("sat-harmonics")).toBeVisible();
  expect(await tier()).toBe(before);
  // Opening Detail keeps the window inside the page.
  await win.locator("summary", { hasText: "Detail" }).click();
  await expect.poll(async () => (await win.boundingBox())!.y + (await win.boundingBox())!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  // On a clip the render is matched to the clip's loudness (chat pp. 24–25): 3 s windows by
  // default, or the whole clip; off with auto-gain.
  const match = win.getByRole("combobox", { name: "Match loudness over" });
  await expect(match).toHaveValue("short-term");
  await match.selectOption("whole");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe("Saturation loudness match · Bass");
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 15_000 });
  await win.getByTestId("sat-autogain").click();
  await expect(match).toBeDisabled();
  await expect(win.getByTestId("sat-match-why")).toHaveText("Turn Match loudness on to match over the clip.");
  // On a clip the loudness line says what the render is matched to.
  await expect(win.getByTestId("sat-loudness")).toHaveText("On a clip or a set the render is matched to the clip's own loudness.");
});

test("Saturation: Bypass and Hold for Delta change only what is heard; the loudness line reads in and out", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  // The playhead a second into the clip.
  await page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, playhead: 230_400 + 48_000 });
  });
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Saturation" }).click();
  await page.getByRole("button", { name: /^Saturation, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Saturation, channel/ });
  await expect(win).toBeVisible();
  const step = await label(page);

  // The loudness line (the demo's): short-term at the playhead and integrated, in and out. The
  // tone is the reference tone, so Match loudness keeps out within 0.2 LU of in.
  const line = win.getByTestId("sat-loudness");
  await expect(line).toHaveText(/^Short-term \(3 s\) in −\d+\.\d, out −\d+\.\d LUFS · integrated in −\d+\.\d, out −\d+\.\d LUFS$/, { timeout: 20_000 });
  const lufs = ((await line.textContent()) ?? "").match(/−\d+\.\d/g)!.map((x) => -Number(x.slice(1)));
  expect(lufs).toHaveLength(4);
  expect(Math.abs(lufs[3]! - lufs[2]!)).toBeLessThanOrEqual(0.2);
  await expect(win.getByTestId("sat-status")).toHaveText(/peak −\d+\.\d dBFS/);
  // Without Match loudness the drive makes it louder, and the line says so.
  await win.getByTestId("sat-autogain").click();
  expect(await label(page)).toBe("Saturation auto-gain off · Bass");
  await expect.poll(async () => {
    const v = ((await line.textContent()) ?? "").match(/−\d+\.\d/g)?.map((x) => -Number(x.slice(1))) ?? [];
    return v.length === 4 ? v[3]! - v[2]! : -99;
  }, { timeout: 20_000 }).toBeGreaterThan(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByTestId("sat-autogain")).toBeChecked();

  // Bypass latches the original: the display shows it (out is in), the status says it.
  const wave = win.getByTestId("sat-wave");
  const lines = async () => [await wave.locator("polyline").nth(0).getAttribute("points"), await wave.locator("polyline").nth(1).getAttribute("points")];
  await win.getByTestId("sat-bypass").click();
  await expect(win.getByTestId("sat-bypass")).toHaveAttribute("aria-pressed", "true");
  expect(await heard(page)).toBe("original");
  await expect(win.getByTestId("sat-status")).toContainText("hearing the original");
  await expect.poll(async () => { const [a, b] = await lines(); return a === b; }).toBe(true);
  await win.getByTestId("sat-bypass").click();
  expect(await heard(page)).toBeNull();
  await expect.poll(async () => { const [a, b] = await lines(); return a === b; }).toBe(false);
  // B holds it, X switches it.
  await page.keyboard.down("b");
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.up("b");
  await expect.poll(() => heard(page)).toBeNull();
  await page.keyboard.press("x");
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.press("x");
  await expect.poll(() => heard(page)).toBeNull();
  // Hold for Delta plays only what is added while it is held, by pointer or by D.
  const delta = win.getByTestId("sat-delta");
  await delta.hover();
  await page.mouse.down();
  await expect.poll(() => heard(page)).toBe("removed");
  await expect(delta).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("sat-status")).toContainText("hearing only what is added");
  await page.mouse.up();
  await expect.poll(() => heard(page)).toBeNull();
  await page.keyboard.down("d");
  await expect.poll(() => heard(page)).toBe("removed");
  await page.keyboard.up("d");
  await expect.poll(() => heard(page)).toBeNull();
  // None of it is a step, and closing the window ends what it plays.
  expect(await label(page)).toBe(step);
  await win.getByTestId("sat-bypass").click();
  expect(await heard(page)).toBe("original");
  await page.keyboard.press("Escape");
  await expect(win).toBeHidden();
  await expect.poll(() => heard(page)).toBeNull();
  expect(errors).toEqual([]);
});

test("Saturation's window: its keys from any control, Return in Detail, the dial's wheel, a steady width, silence", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Saturation" }).click();
  await page.getByRole("button", { name: /^Saturation, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Saturation, channel/ });
  await expect(win).toBeVisible();
  const playing = () => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing);

  // Silence at the playhead (before the clip), nothing playing: the preview, and no short-term
  // reading, while the integrated loudness is the channel's.
  await page.evaluate(() => {
    const s = (window as unknown as W).mdSession;
    s.setView({ ...s.view, playhead: 0 });
  });
  await expect(win.getByTestId("sat-wave")).toHaveAttribute("data-live", "false");
  await expect(win.getByTestId("sat-wave")).toContainText("the channel is silent at the playhead");
  await expect(win.getByTestId("sat-loudness")).toHaveText(/^Short-term \(3 s\) in –, out – LUFS · integrated in −\d+\.\d, out −\d+\.\d LUFS$/, { timeout: 20_000 });

  // The keys work from the Quality select as from anywhere in the window.
  await win.getByTestId("sat-quality").focus();
  await page.keyboard.press("2");
  await expect(win.getByTestId("sat-curve")).toBeVisible();
  await expect(win.getByTestId("sat-quality")).toHaveValue("standard");
  await page.keyboard.down("b");
  await expect.poll(() => heard(page)).toBe("original");
  await page.keyboard.up("b");
  await expect.poll(() => heard(page)).toBeNull();

  // Harmonics: the dB labels sit left of the bars and clear of the caption.
  await page.keyboard.press("3");
  const h = win.getByTestId("sat-harmonics");
  await expect(h).toBeVisible();
  const boxes = await h.evaluate((g) => [...g.querySelectorAll("text")].map((t) => {
    const r = t.getBBox();
    return { s: t.textContent ?? "", b: { x: r.x, y: r.y, width: r.width, height: r.height } };
  }));
  const caption = boxes.filter((x) => x.s.startsWith("Harmonics of") || x.s.startsWith("Solid amber"));
  const labels = boxes.filter((x) => / dB$/.test(x.s));
  expect(labels.map((x) => x.s)).toEqual(["0 dB", "−20 dB", "−40 dB", "−60 dB"]);
  const bar2 = await win.getByTestId("sat-h2").locator("rect").evaluate((r) => (r as SVGRectElement).getBBox().x);
  for (const l of labels) {
    expect(l.b.x + l.b.width).toBeLessThan(bar2);
    for (const c of caption) expect(l.b.y >= c.b.y + c.b.height || l.b.y + l.b.height <= c.b.y).toBe(true);
  }

  // Return on Detail opens it; Space only plays (version 8). The window keeps its width.
  const width = (await win.boundingBox())!.width;
  const summary = win.locator("summary", { hasText: "Detail" });
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(win.locator("details")).toHaveAttribute("open", "");
  expect(await playing()).toBe(false);
  expect((await win.boundingBox())!.width).toBe(width);
  // Return in a typed field keeps the value and the focus in the window: 1 still switches views.
  const hard = win.getByRole("spinbutton", { name: "Hardness in %" });
  await hard.fill("40");
  await hard.press("Enter");
  expect((await sat(page)).hardness).toBe(0.4);
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  await page.keyboard.press("1");
  await expect(win.getByTestId("sat-wave")).toBeVisible();

  // The wheel over a dial turns it, as one step, and never scrolls the window.
  const body = win.locator(".md-wbody");
  const top0 = await body.evaluate((el) => el.scrollTop);
  await win.getByRole("slider", { name: "Amount dial" }).hover();
  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await sat(page)).amount).toBe(33);
  expect(await label(page)).toBe("Saturation amount · Bass");
  expect(await body.evaluate((el) => el.scrollTop)).toBe(top0);
  // A dial taken by the pointer keeps no focus ring.
  const dial = win.getByRole("slider", { name: "Mix dial" });
  const b = (await dial.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 20, { steps: 3 });
  await page.mouse.up();
  expect(await dial.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
});
