// The fitted Smart-rider's window (docs/spec/modules/smart-rider.md, "The fitted rider"), control
// for control after the owner's Vocal-Rider page: the chains, the stage, Before and With rider, the
// loop, the two dials, the four flags with their keys, notes and saving.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

type Fit = { strip: number; depth: number; threshold: number; useFlags: boolean; flags: { kind: string; was: number[]; dips: number[] }[]; notes: { text: string }[] };
type View = { state: string; shape: Float32Array | null; from: number };
type W = { mdSession: { playing: boolean; view: { playhead: number }; loopRange: { from: number; to: number } | null; fitView(id: string): View | null; onSeek(at: number): void; undo(): void; project: { rate: number; tracks: { id: string; modules: { kind: string; bypass: boolean; fit?: Fit; smart?: unknown }[] }[] }; history: { undoLabel: string | null } } };

/** Sung notes with harmonics and a slow vibrato, an "s" after each, a breath and a click between. */
function voice(seconds = 8): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * seconds);
  let s = 11;
  let last = 0;
  let ph = 0;
  let soft = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    soft += 0.3 * (noise - soft);
    const u = t % 1.4;
    const level = [0.3, 0.08, 0.2, 0.05, 0.25][Math.floor(t / 1.4) % 5]!;
    ph += (2 * Math.PI * 190 * (1 + 0.02 * Math.sin(2 * Math.PI * 5 * t))) / rate;
    let v = 0.0004 * noise;
    if (u < 0.6) for (let k = 1; k < 14; k++) v += (level * Math.sin(ph * k)) / k ** 1.2;
    if (u > 0.55 && u < 0.7) v += 0.16 * bright;
    if (u > 0.9 && u < 1.2) v += 0.07 * soft;
    if (u > 1.3 && u < 1.302) v += 0.2 * Math.sin(2 * Math.PI * 3_000 * t);
    x[i] = v;
  }
  return monoWav(x, rate);
}

const s = <T>(page: Page, f: (x: W["mdSession"]) => T) => page.evaluate(`(${f.toString()})(window.mdSession)`) as Promise<T>;
const fitOf = (page: Page) => s(page, (x) => x.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.fit!);
const label = (page: Page) => s(page, (x) => x.history.undoLabel);

async function openWindow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  return win;
}
/** Put the playhead at the deepest frame of the dips a flag covers whole (up to 1.2 s). */
const toDeepest = (page: Page) =>
  s(page, (x) => {
    const v = x.fitView(x.project.tracks[0]!.id)!;
    const d = v.shape!;
    let at = -1;
    for (let i = 0; i < d.length; i++) {
      if (!d[i]) continue;
      const a = i;
      while (d[i + 1]) i++;
      if (i - a < 240) for (let k = a; k <= i; k++) if (at < 0 || d[k]! > d[at]!) at = k;
    }
    x.onSeek(v.from + (at * x.project.rate) / 200);
    return v.shape![at]!;
  });

test("it reads the channel, and Depth, Threshold and the chains change its dips as on the page", async ({ page }) => {
  const win = await openWindow(page);
  await expect(win.getByTestId("fit-state")).toHaveText(/^ready: [1-9]\d* dips$/);
  await expect(win.getByTestId("fit-stats")).toContainText(/\d+ dips, \d+\.\d% of the time.*deepest \d+\.\d dB.*file 0:08\.0, \d+ windows/);
  await expect(win.getByTestId("fit-chain-note")).toHaveText("No chain: the channel is only levelled to −23 LUFS, then the rider runs on it.");
  await expect(win.getByTestId("fit-save-note")).toHaveText(/^Levelled to −23 LUFS first \([+−]\d+\.\d dB\)/);
  const deepest = async () => Number(/deepest (\d+\.\d)/.exec(await win.getByTestId("fit-stats").innerText())![1]);
  const was = await deepest();
  // Depth goes in fives, Threshold in halves; both are one step and act at once.
  await win.getByTestId("fit-depth").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await fitOf(page)).depth).toBeCloseTo(1.1, 9);
  expect(await label(page)).toBe("Depth · Smart-rider · Vox");
  await expect.poll(deepest).toBeCloseTo(was * 1.1, 0);
  await win.getByTestId("fit-threshold").focus();
  await page.keyboard.press("ArrowRight");
  expect((await fitOf(page)).threshold).toBe(1.5);
  // A dial under the hand is heard before it is let go, and is a step only then.
  const box = (await win.getByTestId("fit-depth").boundingBox())!;
  await page.mouse.move(box.x + box.width * ((1.1 - 0.4) / 1.2), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 6, box.y + box.height / 2, { steps: 4 });
  await expect.poll(deepest).toBeLessThan(was * 0.6);
  expect((await fitOf(page)).depth).toBeCloseTo(1.1, 9);
  await page.mouse.up();
  expect((await fitOf(page)).depth).toBeLessThan(0.55);
  // Another chain reads the channel again; the one before it is there at once.
  await win.getByTestId("fit-chain-1").click();
  expect(await label(page)).toBe("Bold chain · Smart-rider · Vox");
  await expect(win.getByTestId("fit-chain-note")).toContainText("Chain: bold, gain -3.4 dB, HPF 90 Hz");
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await win.getByTestId("fit-chain-0").click();
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 500 });
});

test("X, S, D and M flag what is wrong at the playhead; the flags are listed, heard, switched off and taken back", async ({ page }) => {
  const win = await openWindow(page);
  await expect(win.getByTestId("fit-list")).toContainText("No flags yet. Press X, S, D or M while the file plays");
  const deep = await toDeepest(page);
  await win.getByTestId("fit-stage").focus();
  await page.keyboard.press("d");
  let f = await fitOf(page);
  expect(f.flags.map((x) => x.kind)).toEqual(["deeper"]);
  expect(Math.max(...f.flags[0]!.dips)).toBeCloseTo(Math.min(30, deep + 3), 0);
  expect(await label(page)).toBe("Make a dip deeper · Smart-rider · Vox");
  await expect(page.getByTestId("status")).toHaveText(/^Dip made 3 dB deeper at 0:\d\d\.\d\d\.$/);
  const row = win.getByTestId("fit-list").getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(/made deeper\s*\d+\.\d dB → \d+\.\d dB/);
  await page.keyboard.press("x");
  await expect(row).toHaveCount(2);
  const here = () => s(page, (x) => {
    const v = x.fitView(x.project.tracks[0]!.id)!;
    return v.shape![Math.round(((x.view.playhead - v.from) * 200) / x.project.rate)]!;
  });
  expect(await here()).toBe(0);
  await win.getByTestId("fit-use-flags").uncheck();
  expect(await here()).toBeCloseTo(deep, 3);
  await win.getByTestId("fit-use-flags").check();
  await win.getByTestId("fit-threshold").focus();
  for (let i = 0; i < 14; i++) await page.keyboard.press("ArrowRight");
  expect((await fitOf(page)).threshold).toBe(8);
  // Shallower has nothing to act on far from a dip, and says so; M adds one of 6 dB there.
  await s(page, (x) => {
    const v = x.fitView(x.project.tracks[0]!.id)!;
    let from = 0;
    for (let i = 0, run = 0; i < v.shape!.length; i++) {
      run = v.shape![i]! > 0 ? 0 : run + 1;
      if (run === 90) from = i - 45;
    }
    x.onSeek(v.from + (from * x.project.rate) / 200);
  });
  await win.getByTestId("fit-stage").focus();
  await page.keyboard.press("s");
  await expect(page.getByTestId("status")).toContainText("No dip within 0.15 s of the playhead");
  await expect(row).toHaveCount(2);
  await page.keyboard.press("m");
  await expect(row).toHaveCount(3);
  expect(await here()).toBeCloseTo(6, 1);
  await win.getByRole("button", { name: /^Take back the flag at .*, dip added$/ }).click();
  await expect(row).toHaveCount(2);
  // The row is gone, and its keys are still the window's: M flags, and does not mute the channel.
  await page.keyboard.press("m");
  await expect(row).toHaveCount(3);
  expect(await s(page, (x) => (x.project.tracks[0] as unknown as { mute: boolean }).mute)).toBe(false);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row).toHaveCount(3);
  // A row's time goes there.
  await row.first().getByRole("button").first().click();
  f = await fitOf(page);
  expect(f.flags).toHaveLength(3);
});

test("the stage zooms, pans, seeks and loops; 1 and 2 switch what is heard while it plays; Before ends with the window", async ({ page }) => {
  const win = await openWindow(page);
  const stage = win.getByTestId("fit-stage");
  const b = (await stage.boundingBox())!;
  expect(b.height).toBe(280);
  const head = () => s(page, (x) => (x.view.playhead - x.fitView(x.project.tracks[0]!.id)!.from) / x.project.rate);
  await page.mouse.click(b.x + b.width / 2, b.y + 60);
  await expect.poll(head).toBeCloseTo(4, 1);
  await expect(win.locator(".md-fit-tip")).toHaveText(/^0:0[34]\.\d\d  (no dip|dip −\d+\.\d dB)$/);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(head).toBeCloseTo(3, 1);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(head).toBeGreaterThan(7.5);
  // Zoom to a part, loop it, and it plays round.
  await page.mouse.move(b.x + b.width / 4, b.y + 60);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -200);
  await page.keyboard.press("l");
  await expect(win.getByTestId("fit-loop")).toBeChecked();
  await page.keyboard.press("Space");
  await expect.poll(() => s(page, (x) => x.playing)).toBe(true);
  await expect(win.getByTestId("fit-play")).toHaveText("Pause");
  const span = (await s(page, (x) => x.loopRange))!;
  expect((span.to - span.from) / 48_000).toBeLessThan(2);
  await page.keyboard.press("1");
  await expect(win.getByTestId("fit-before")).toHaveAttribute("aria-checked", "true");
  expect(await s(page, (x) => x.playing)).toBe(true);
  await page.keyboard.press("2");
  await expect(win.getByTestId("fit-with")).toHaveAttribute("aria-checked", "true");
  // A drag moves the view and the loop goes with it.
  await page.mouse.move(b.x + b.width / 2, b.y + 60);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 200, b.y + 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => s(page, (x) => x.loopRange?.from ?? 0)).toBeGreaterThan(span.from);
  await page.keyboard.press("f");
  await page.keyboard.press("l");
  await expect(win.getByTestId("fit-loop")).not.toBeChecked();
  await page.keyboard.press("l");
  await expect.poll(() => s(page, (x) => x.loopRange !== null)).toBe(true);
  await page.keyboard.press("1");
  await page.keyboard.press("Escape");
  await expect(win).toBeHidden();
  // What was looped plays on into the song.
  await expect.poll(() => s(page, (x) => x.loopRange)).toBeNull();
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  await expect(win.getByTestId("fit-with")).toHaveAttribute("aria-checked", "true");
});

test("Save writes the page's WAVs and the flags; a note is kept; an older Smart-rider switches in one step", async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const win = await openWindow(page);
  const save = async (id: string) => {
    const got = page.waitForEvent("download");
    await win.getByTestId(id).click();
    const d = await got;
    return { name: d.suggestedFilename(), data: readFileSync((await d.path())!) };
  };
  const on = await save("fit-save-rider");
  const off = await save("fit-save-before");
  expect([on.name, off.name]).toEqual(["Vox-rider.wav", "Vox-before-rider.wav"]);
  for (const w of [on, off]) expect([w.data.readUInt16LE(22), w.data.readUInt32LE(24), w.data.readUInt16LE(34), w.data.length]).toEqual([1, 48_000, 16, 44 + 2 * 48_000 * 8]);
  expect(on.data.equals(off.data)).toBe(false);
  await win.getByTestId("fit-note-open").click();
  // Its letters are typed, not flags.
  await win.getByTestId("fit-note").pressSequentially("sad max");
  await expect.poll(async () => (await fitOf(page)).notes.map((n) => n.text)).toEqual(["sad max"]);
  expect((await fitOf(page)).flags).toEqual([]);
  await toDeepest(page);
  await win.getByTestId("fit-flag-remove").click();
  const flags = await save("fit-save-flags");
  expect(flags.name).toBe("Vox-flags.json");
  expect(flags.data.toString()).toContain("sad max");
  // As a project from before the fitted rider holds it.
  await page.evaluate(() => {
    const x = (window as unknown as { mdSession: { edit(l: string, f: (q: { tracks: { modules: { kind: string }[] }[] }) => unknown): unknown } }).mdSession;
    x.edit("Older", (q) => ({ ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...r }: { fit?: unknown; kind: string }) => r)(m) : m)) })) } }));
  });
  await win.getByTestId("rider-new").click();
  expect(await label(page)).toMatch(/^Use the new Smart-rider · /);
  await expect(win.getByTestId("fitted")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
});

test("every part of the window has a Guide entry that fits its card", async ({ page }) => {
  const win = await openWindow(page);
  await toDeepest(page);
  await win.getByTestId("fit-flag-deeper").click();
  await win.getByTestId("fit-note-open").click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const problems: string[] = [];
  for (const h of await win.locator(".md-fitted button, .md-fitted input, .md-fitted summary, .md-fitted [tabindex], .md-fitted [data-guide], .md-fitted [role=slider]").elementHandles()) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent?.slice(0, 30) ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS", "SUMMARY"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") problems.push(`${name} → ${entry || "nothing"}`);
    if (await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) problems.push(`${name}: ${entry} overflows its card`);
  }
  expect(problems).toEqual([]);
});
