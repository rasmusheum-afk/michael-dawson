import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 9, Saturation (docs/spec/modules/saturation.md; pp. 50–52): added on a channel from the
// + slot, its window's controls are one named step each, the three views draw, the Even/Odd meter
// follows Balance, and Quality shows the latency it adds.

type M = { kind: string; amount: number; balance: number; quality: string; hardness: number };
type W = { mdSession: { project: { tracks: { modules: M[] }[] }; history: { undoLabel: string | null } } };

function tone(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.25 * Math.sin((2 * Math.PI * 110 * i) / rate);
  return monoWav(x, rate);
}

const sat = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "sat")!);
const label = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);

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

  // Detail: Quality Eco has no latency; Max is 8× with the same 32 samples.
  await win.getByText("Detail").click();
  await win.getByTestId("sat-quality-eco").click();
  expect((await sat(page)).quality).toBe("eco");
  await expect(win.getByTestId("sat-status")).toHaveText(/Latency 0 samples/);
  await win.getByTestId("sat-quality-eco").press("ArrowRight");
  expect((await sat(page)).quality).toBe("standard");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await sat(page)).quality).toBe("eco");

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
  await win.getByText("Detail").click();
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
  await expect(win.getByTestId("sat-match-why")).toHaveText("Turn auto-gain on to match loudness.");
});
