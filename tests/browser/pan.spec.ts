import { expect, test } from "@playwright/test";
import { monoWav, sineWav } from "./support/wav.ts";

// Phase 6, PAN+ (docs/spec/modules/pan-plus.md; pp. 71–72): the format tabs switch the whole
// project, the binaural render runs in the background with the stand-in named meanwhile, the
// puck places the channel, and Motion records a pass while playing.

type Pos = { linked: boolean; place: { az: number; el: number; dist: number }; passes: unknown[][]; active: number };
type W = { mdSession: { project: { outFormat?: string; tracks: { position?: Pos; pan: number }[] }; history: { undoLabel: string | null } } };

function tone(seconds = 6): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * seconds);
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
  await expect(win.getByRole("slider", { name: /^Pan \(stereo\)/ })).toBeVisible();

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
  await scene.scrollIntoViewIfNeeded();
  const b0 = (await scene.boundingBox())!;
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2 - 40);
  await page.mouse.down();
  await page.mouse.move(b0.x + b0.width / 2 + 60, b0.y + b0.height / 2, { steps: 6 });
  await page.mouse.up();
  let s = await session(page);
  expect(s.undo).toBe("Place · Pan+ · Vox");
  expect(Math.abs(s.pos!.place.az - 90)).toBeLessThanOrEqual(1);
  expect(s.pan).toBe(1);
  await expect(win.getByRole("button", { name: "Position: Linked" })).toBeVisible();
  await expect(win.getByTestId("pan-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });

  // The keyboard turns the angle 3° a press (the artifact's), one step each.
  const az0 = s.pos!.place.az;
  await scene.focus();
  await page.keyboard.press("ArrowLeft");
  s = await session(page);
  expect(s.pos!.place.az).toBeCloseTo(az0 - 3, 5);
  expect(s.undo).toBe("Place · Pan+ · Vox");
  await expect(win.getByRole("slider", { name: "Angle (binaural)" })).toHaveAttribute("aria-valuetext", /° R Angle$/);

  // Motion: arm, play, drag around the head; letting go keeps a pass that plays.
  await page.evaluate(() => {
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    const out = document.querySelector("[data-testid=status]")!;
    new MutationObserver(() => w.__said.push(out.textContent ?? "")).observe(out, { childList: true, characterData: true, subtree: true });
  });
  await win.getByTestId("pan-motion").click({ timeout: 8_000 });
  await expect(win.getByTestId("pan-motion")).toHaveAttribute("aria-pressed", "true");
  // Space on a button presses it, so play from the scene.
  await scene.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  // The window's page scrolled to show the Motion button: find the scene again.
  await scene.scrollIntoViewIfNeeded();
  const b = (await scene.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  await page.mouse.down();
  for (let i = 0; i <= 20; i++) {
    const a = (i / 20) * Math.PI;
    await page.mouse.move(b.x + b.width / 2 + 90 * Math.sin(a), b.y + b.height / 2 - 90 * Math.cos(a));
    await page.waitForTimeout(30);
  }
  // While the hand moves the channel plays the stand-in, and the status line names it (once: a
  // later line, such as a render arriving, may follow it).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said.some((x) => x.startsWith("Stand-in: Vox plays a head-shadow preview")))).toBe(true);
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

// The reviews' findings (owner's PAN+ artifact): the window measures as soon as it opens, the
// binaural render is what plays once it is ready (its ear correlation reads out), the In-the-head
// slider takes the pointer, and closing the window lets go of Hold for mono.
test("PAN+'s window measures on opening, plays its binaural render, chooses Mono or Binaural in its cell and lets go of Hold for mono on closing", async ({ page }) => {
  type H = { mdSession: { heard: { outFormat?: string }; project: { tracks: { panPlus?: { t: number } }[] } } };
  const heard = () => page.evaluate(() => (window as unknown as H).mdSession.heard.outFormat ?? "stereo");
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: tone() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  // Nothing else changes, and the figures still come.
  await expect(win.locator(".md-pp-status")).toHaveText("Ready", { timeout: 20_000 });

  await win.getByRole("tab", { name: "Binaural" }).click();
  await expect(win.getByTestId("pan-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });
  await expect(win.locator(".md-pp-bside .md-pp-ro")).toContainText(/Ear correlation -?\d\.\d\d/, { timeout: 20_000 });
  // Playing, the channel is its render: no stand-in is named.
  await win.getByTestId("pan-scene").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.waitForTimeout(1_000);
  await expect(page.getByTestId("status")).not.toContainText("Stand-in");
  await page.keyboard.press("Space");

  // The format matrix (owner's list, 2026-12-19): a mono source in Binaural chooses Mono or
  // Binaural, one step; Mono closes the binaural panel.
  await expect(win.getByTestId("pan-cell")).toHaveAttribute("data-cell", "mono-binaural");
  await win.getByRole("radio", { name: "Mono" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel)).toBe("Mono · Pan+ · Vox");
  expect(await page.evaluate(() => (window as unknown as H).mdSession.project.tracks[0]!.panPlus!.t)).toBe(0);
  await expect(win.getByTestId("pan-scene")).toHaveCount(0);
  await win.getByRole("radio", { name: "Binaural" }).click();
  await expect(win.getByTestId("pan-scene")).toBeVisible();
  // In Mono a mono source has nothing to set.
  await win.getByRole("tab", { name: "Mono" }).click();
  await expect(win.getByTestId("pan-cell")).toHaveAttribute("data-cell", "mono-mono");
  await expect(win.getByTestId("pan-mono")).toBeVisible();
  await win.getByRole("tab", { name: "Binaural" }).click();

  await win.getByRole("tab", { name: "Binaural" }).focus();
  await page.keyboard.down("m");
  await expect.poll(heard).toBe("mono");
  await win.getByRole("button", { name: /^Close/ }).click();
  await expect(win).toBeHidden();
  await expect.poll(heard).toBe("binaural");
  await page.keyboard.up("m");
});

// The status line while playing (build prompt §7): a stand-in is named once, a render that came
// while playing is said to wait for the next Play, a format round trip uses the render again,
// and at the next Play the old stand-in line is put right.
test("PAN+'s stand-in is named once, waits for the next Play in words, and a format round trip renders nothing again", async ({ page }) => {
  type St = { mdSession: { status: { text: string; n: number }; playing: boolean } };
  const st = () => page.evaluate(() => (window as unknown as St).mdSession.status);
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: tone(30) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  await expect(win.locator(".md-pp-status")).toHaveText("Ready", { timeout: 20_000 });
  // The scene is in the Binaural cell only (owner's list, 2026-12-19): Space works from the timeline as well.
  const scene = win.locator(".md-pp-tl");
  await scene.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as St).mdSession.playing)).toBe(true);
  // Binaural while playing: the render comes and waits for the next Play, and the line says so.
  await page.keyboard.press("3");
  await expect(win.getByTestId("pan-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });
  await expect(page.getByTestId("status")).toContainText("Binaural render ready: it is heard from the next Play; the stand-in plays until then.", { timeout: 5_000 });
  // The line stays: the stand-in, named once already, is not named over it again.
  const s0 = await st();
  await page.waitForTimeout(1_000);
  expect(await st()).toEqual(s0);
  // Stereo and back: the render held is used again, never made again.
  await page.keyboard.press("2");
  await expect(win.getByTestId("pan-state")).toHaveCount(0);
  // Long enough for Stereo alone to play (past the switch's fade and a chunk or two).
  await page.waitForTimeout(400);
  await page.keyboard.press("3");
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    seen.add((await win.getByTestId("pan-state").getAttribute("data-state")) ?? "none");
    await page.waitForTimeout(25);
  }
  expect(seen.has("progress")).toBe(false);
  expect(seen.has("solid")).toBe(true);
  // The stand-in is named again, waiting for the next Play in words.
  await expect(page.getByTestId("status")).toContainText("Stand-in: Vox plays a head-shadow preview until the next Play: its binaural render is ready.", { timeout: 5_000 });
  // Stop, play again: the render plays and the old line is put right.
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as St).mdSession.playing)).toBe(false);
  await page.keyboard.press("Space");
  await expect(page.getByTestId("status")).toContainText("No stand-in plays now.", { timeout: 5_000 });
  await page.keyboard.press("Space");
});

// Owner's list, 2026-12-20: the channel boxes under the waveform are gone; the window says which
// source and which bounce you edit; the format tabs carry the master's icons; dragging a stereo
// channel's position never pulls its spread; A and a click on the puck arm the position's
// automation; Room is gone and Doppler is on for a new channel.
test("PAN+ after the owner's list: no channel boxes, where you are in words, spread only on its dial, A arms position automation, Doppler and no Room", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(4, 220, 48_000, 0.4, 2) }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Pan\+/ }).first().click();
  const win = page.getByRole("dialog", { name: /^Pan\+, channel/ });
  await expect(win.locator(".md-pp-chan")).toHaveCount(0);
  await expect(win.getByTestId("pan-channel")).toHaveValue(/.+/);
  await win.getByRole("tab", { name: "Binaural" }).click();
  await expect(win.getByTestId("pan-where")).toContainText("Pad is a stereo source.");
  await expect(win.getByTestId("pan-where")).toContainText("Below you edit its Binaural bounce");
  await expect(win.getByRole("tab", { name: "Binaural" }).locator("svg")).toHaveCount(1);
  await expect(win.getByRole("slider", { name: /^Room/ })).toHaveCount(0);
  await expect(win.locator(".md-pp-ft")).toHaveCount(0);
  const pp = () => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: { panPlus: { spread: number; room: number; doppler?: boolean } }[] } } }).mdSession.project.tracks[0]!.panPlus);
  expect(await pp()).toMatchObject({ spread: 60, room: 0, doppler: true });
  // A drag that starts on the L mark moves the position, not the spread.
  const scene = win.getByTestId("pan-scene");
  await scene.scrollIntoViewIfNeeded();
  const b = (await scene.boundingBox())!;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const R = Math.min(b.width, b.height) / 2 - 16;
  // The default distance (1.2 m) is a little past the 1 m ring; L sits 30° to the left.
  const r = R * 0.42;
  await page.mouse.move(cx - r * Math.sin(Math.PI / 6), cy - r * Math.cos(Math.PI / 6));
  await page.mouse.down();
  await page.mouse.move(cx + r, cy - 10, { steps: 6 });
  await page.mouse.up();
  expect((await pp()).spread).toBe(60);
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Place · Pan+ · Pad");
  // A and a click arm the position's automation; nothing moves.
  const before = await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
  await page.keyboard.down("a");
  await page.mouse.click(cx - r, cy);
  await page.keyboard.up("a");
  await expect(win.getByTestId("pan-motion")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("pan-motion")).toContainText("Automation armed");
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe(before);
  // Doppler is a switch under Detail, one step.
  await win.locator(".md-pp-detail summary").click();
  await win.getByTestId("pan-doppler").click();
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Doppler off · Pan+ · Pad");
  expect((await pp()).doppler).toBe(false);
});
