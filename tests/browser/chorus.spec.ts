import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, Chorus (docs/spec/modules/chorus.md; pp. 61–63): on a clip from the Effects card, four
// engine cards around the Blend puck and one Mix. Each change is one named step and the clip
// renders again with the tail after it. A new Chorus is the Quad Chorus artifact's
// (chorus-quad.spec.ts); this is a Chorus from before it, which keeps its window and its sound
// until "Use the Quad Chorus" switches it (one step).

type M = { kind: string; blendX: number; blendY: number; power: boolean[]; choir: { seed: number }; sweep: { syncBeats: number }; leslie: { speed: string }; quad?: unknown };
type C = { id: string; length: number; effects: M[] };
type S = { mdSession: { project: { rate: number; tracks: { clips: C[] }[] }; audio: Map<string, { channels: { length: number }[] }>; view: { tier: number }; setView(v: unknown): void; history: { undoLabel: string | null }; edit(label: string, f: (p: { tracks: { clips: C[] }[] }) => unknown): void } };

function chords(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.2 * (Math.sin((2 * Math.PI * 196 * i) / rate) + Math.sin((2 * Math.PI * 247 * i) / rate) + Math.sin((2 * Math.PI * 294 * i) / rate));
  return monoWav(x, rate);
}

test("An older Chorus on a clip: power, the Blend puck, re-roll, tempo sync and Leslie speed, each one step", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Organ.wav", mimeType: "audio/wav", buffer: chords() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  const mod = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "chorus")!);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-chorus").click();
  await expect.poll(undo).toBe("Add Chorus · Organ");
  // A Chorus from before the Quad Chorus: the same module without its settings.
  await page.evaluate(() => {
    (window as unknown as S).mdSession.edit("Chorus from before the Quad Chorus", (p) => ({ ok: true, project: { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map(({ quad: _q, ...m }) => m) })) })) } }));
  });
  expect((await mod()).quad).toBeUndefined();
  const win = page.getByRole("dialog", { name: "Chorus, clip Organ" });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("chorus-use-quad")).toBeVisible();
  const rate = await page.evaluate(() => (window as unknown as S).mdSession.project.rate);
  const n = () => page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels[0]?.length ?? 0, clip.id);
  await expect.poll(n, { timeout: 20_000 }).toBe(clip.length + Math.round(0.12 * rate));
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  await expect(win.getByTestId("chorus-report")).toContainText("Last render");

  // Power: the Doubler off is one step and takes it out of the wet.
  await win.getByTestId("chorus-power-0").click();
  expect((await mod()).power).toEqual([false, true, true, true]);
  expect(await undo()).toBe("Doubler off · Organ");
  await expect(win.getByTestId("chorus-weight-0")).toHaveText("off");

  // The puck: arrows move it, one step each.
  await win.getByTestId("chorus-puck").focus();
  await page.keyboard.press("ArrowRight");
  expect((await mod()).blendX).toBeCloseTo(0.52, 5);
  expect(await undo()).toBe("Chorus blend · Organ");
  await page.keyboard.press("Home");
  expect((await mod()).blendX).toBe(0.5);

  // R re-rolls the Choir inside the window and never reaches the Deck's set tiers.
  const seed = (await mod()).choir.seed;
  const tier = await page.evaluate(() => (window as unknown as S).mdSession.view.tier);
  await page.keyboard.press("r");
  await expect.poll(async () => (await mod()).choir.seed).not.toBe(seed);
  expect(await undo()).toBe("Re-roll the Choir · Organ");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(tier);
  // Digits stay in the window as well: the Deck's set tier does not change.
  await win.getByRole("button", { name: "Close Chorus" }).focus();
  await page.keyboard.press("3");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.view.tier)).toBe(tier);
  // All four off is refused in words; one engine stays on.
  for (const k of [1, 2]) await win.getByTestId(`chorus-power-${k}`).click();
  await win.getByTestId("chorus-power-3").click();
  await expect(page.getByTestId("status")).toContainText("One engine stays on.");
  expect((await mod()).power).toEqual([false, false, false, true]);
  for (const k of [1, 2]) await win.getByTestId(`chorus-power-${k}`).click();

  // The sweep follows the tempo at 1/4: the Rate field goes, the trace says so.
  await win.getByRole("radio", { name: "1/4" }).click();
  expect((await mod()).sweep.syncBeats).toBe(1);
  await expect(win.getByTestId("chorus-trace")).toHaveAttribute("aria-label", /following the tempo/);
  await expect(win.getByRole("spinbutton", { name: "Rate in Hz", exact: true })).toHaveCount(0);

  // Leslie speed is a radio group with arrows.
  await win.getByTestId("chorus-speed-slow").focus();
  await page.keyboard.press("ArrowRight");
  expect((await mod()).leslie.speed).toBe("fast");

  // Out of range is refused in words, and the field shows the kept value again.
  const voices = win.getByRole("spinbutton", { name: "Choir voices", exact: true });
  await voices.fill("64");
  await voices.press("Enter");
  await expect(page.getByTestId("status")).toContainText("The Choir has 2 to 32 voices.");
  await expect(voices).toHaveValue("8");
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });

  // "Use the Quad Chorus" switches it to the artifact's, one step; its own seeds stay.
  await win.getByTestId("chorus-use-quad").click();
  expect(await undo()).toBe("Use the Quad Chorus · Organ");
  expect((await mod()).quad).toBeDefined();
  await expect(win.getByTestId("chorus-card-dbl")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await mod()).quad).toBeUndefined();
  await expect(win.getByTestId("chorus-use-quad")).toBeVisible();
});
