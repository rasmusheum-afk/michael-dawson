import { expect, test } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 6, PAN+ (docs/spec/modules/pan-plus.md; pp. 71–72): the format tabs switch the whole
// project, the binaural render runs in the background with the stand-in named meanwhile, the
// puck places the channel, and Motion records a pass while playing.

type Pos = { linked: boolean; place: { az: number; el: number; dist: number }; passes: unknown[][]; active: number };
type W = { mdSession: { project: { outFormat?: string; tracks: { position?: Pos; pan: number }[] }; history: { undoLabel: string | null } } };

function tone(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 6);
  for (let i = 0; i < x.length; i++) x[i] = 0.2 * Math.sin((2 * Math.PI * 330 * i) / rate) + 0.1 * Math.sin((2 * Math.PI * 2_700 * i) / rate);
  return monoWav(x, rate);
}

const session = (page: import("@playwright/test").Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { format: s.project.outFormat ?? "stereo", pos: s.project.tracks[0]!.position ?? null, pan: s.project.tracks[0]!.pan, undo: s.history.undoLabel };
});

test("PAN+ switches the format, renders binaural with a named stand-in, places the puck and records Motion", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  await expect(win).toBeVisible();
  await expect(win.getByRole("tab", { name: "Stereo" })).toHaveAttribute("aria-selected", "true");
  await expect(win.getByRole("slider", { name: /^Pan, / })).toBeVisible();

  // Mono: a sentence, since pan does not apply. One step, undone with ⌘Z.
  await win.getByRole("tab", { name: "Mono" }).click();
  await expect(win.getByTestId("pan-mono")).toBeVisible();
  expect((await session(page)).undo).toBe("Format · Mono");

  // Binaural: the render runs in the background and the window says when it is ready.
  await win.getByRole("tab", { name: "Binaural" }).click();
  expect((await session(page)).format).toBe("binaural");
  await expect(win.getByTestId("pan-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });
  await expect(page.getByTestId("status")).toContainText("Binaural render ready");

  // Dragging the puck to the right places the channel there; under Link (the owner's PAN+
  // artifact) the pan follows, hard right past the ±60° range.
  const scene = win.getByTestId("pan-scene");
  const b = (await scene.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 40);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  let s = await session(page);
  expect(s.undo).toBe("Place · Pan+ · Vox");
  expect(Math.abs(s.pos!.place.az - 90)).toBeLessThanOrEqual(1);
  expect(s.pan).toBe(1);
  await expect(win.getByTestId("pan-link-line")).toHaveText("Pan and the binaural angle move together.");
  await expect(win.getByTestId("pan-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });

  // The keyboard turns the angle, one step per press.
  const az0 = s.pos!.place.az;
  await scene.focus();
  await page.keyboard.press("ArrowLeft");
  s = await session(page);
  expect(s.pos!.place.az).toBeCloseTo(az0 - 5, 5);
  expect(s.undo).toBe("Place · Pan+ · Vox");
  await expect(win.getByTestId("pan-place")).toContainText("right");

  // Motion: arm, play, drag around the head; letting go keeps a pass that plays.
  await win.getByTestId("pan-motion").click({ timeout: 8_000 });
  await expect(win.getByTestId("pan-motion")).toHaveAttribute("aria-pressed", "true");
  // Space on a button presses it, so play from the scene.
  await scene.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  await page.mouse.down();
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI;
    await page.mouse.move(b.x + b.width / 2 + 90 * Math.sin(a), b.y + b.height / 2 - 90 * Math.cos(a));
    await page.waitForTimeout(30);
  }
  // While the hand moves the channel plays the stand-in, and the status line names it.
  await expect(page.getByTestId("status")).toContainText("Stand-in: Vox plays a head-shadow preview");
  await page.mouse.up();
  s = await session(page);
  expect(s.undo).toBe("Motion · Pan+ · Vox");
  expect(s.pos!.passes).toHaveLength(1);
  expect(s.pos!.active).toBe(0);
  expect(s.pos!.passes[0]!.length).toBeGreaterThan(2);
  await expect(win.getByRole("combobox", { name: /^Recorded pass playing/ })).toHaveValue("0");
  await page.keyboard.press("Space");
  await page.keyboard.press("ControlOrMeta+z");
  expect((await session(page)).pos!.passes).toHaveLength(0);
});

// PAN+ after the owner's PAN+ artifact: Match loudness turns the Mono bounce to Stereo's loudness,
// measured over the song in the background, and a format round trip finds the measure again.
test("PAN+ matches Mono to Stereo's loudness and keeps the measure through a format round trip", async ({ page }) => {
  type G = { mdSession: { formatGains: { format: string; matchDb: number; stereoLufs: number; formatLufs: number } } };
  const gains = () => page.evaluate(() => {
    const g = (window as unknown as G).mdSession.formatGains;
    return { format: g.format, matchDb: g.matchDb, stereo: g.stereoLufs, own: g.formatLufs };
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  await win.getByRole("tab", { name: "Mono" }).click();
  // A mono channel in the middle is 3 dB a side in Stereo and whole in Mono: Mono comes down 3 dB.
  await expect.poll(async () => (await gains()).format, { timeout: 20_000 }).toBe("mono");
  const mono = await gains();
  expect(Math.abs(mono.matchDb - (mono.stereo - mono.own))).toBeLessThan(1e-9);
  expect(Math.abs(mono.matchDb + 3.0103)).toBeLessThan(0.05);
  // Stereo needs no measure; back in Mono the same measure plays at once.
  await win.getByRole("tab", { name: "Stereo" }).click();
  expect((await gains()).matchDb).toBe(0);
  await win.getByRole("tab", { name: "Mono" }).click();
  expect(await gains()).toEqual(mono);
});
