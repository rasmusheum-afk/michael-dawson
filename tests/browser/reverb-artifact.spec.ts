import { expect, test, type Page } from "@playwright/test";
import { monoWav, sineWav } from "./support/wav.ts";

// Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10: "All FX should closely
// match their corresponding artifacts both in processing and interface";
// reference/demos/quad-reverb.html; docs/spec/modules/reverb.md): the window laid out as the
// artifact's. The presets, the stage (Song and Impulse), the transport (Original, Reverb only,
// Match loudness, the status), the four engine cards with their views, Balance, Territory with
// the priority for Carve, and Negotiate. Each change is one named step; what is heard is view state.

type QR = {
  room: { size: number; sx: number; sy: number; lx: number; ly: number };
  hall: { decayS: number };
  plate: { spring: boolean; decayS: number; dx: number; dy: number; px: number; py: number };
  space: { lib: string; trimStart: number; trimEnd: number; env: number[] };
  bal: { x: number; y: number };
  trim: number[]; mute: boolean[]; solo: boolean[]; order: number[];
  age: number[][]; freq: number[][];
  size: number; tone: number;
  neg: { carve: number; align: boolean; clarity: number; holdMs: number; mix: number; preMs: number; hp: number };
};
type M = { kind: string; quadReverb?: QR; quad?: unknown; mix: number };
type C = { id: string; start: number; length: number; effects: M[] };
type S = {
  mdSession: {
    project: { rate: number; tracks: { clips: C[] }[]; auxes: { modules: M[] }[] };
    view: { tier: number; playhead: number }; setView(v: unknown): void; history: { undoLabel: string | null };
    noiseAudition?: { mode: string } | null; reverbAudition?: { mode: string } | null;
  };
};

/** Short, pitched hits: the reverb rings between them. */
function hits(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let k = 0; k < 4; k++) {
    const at = Math.round(k * 0.5 * rate);
    for (let i = 0; i < 2400; i++) x[at + i] = 0.5 * Math.exp(-i / 300) * Math.sin((2 * Math.PI * 180 * i) / rate + 0.3 * Math.sin(i * 0.37));
  }
  return monoWav(x, rate);
}

const rq = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "reverb")!.quadReverb!);
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const tier = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.tier);
const playhead = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.playhead);

/** Hits on a clip, a Reverb added from the Effects card, its window open and rendered. */
async function open(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Hits.wav", mimeType: "audio/wav", buffer: hits() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-reverb").click();
  await expect.poll(() => undo(page)).toBe("Add Reverb · Hits");
  const win = page.getByRole("dialog", { name: "Reverb, clip Hits" });
  await expect(win.getByTestId("reverb")).toBeVisible();
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  return { win, clip };
}

/** Focus an element the way a Tab would reach it, so the Guide follows. */
const focus = (_page: Page, el: ReturnType<Page["getByTestId"]>) =>
  el.evaluate((e) => {
    if (!e.hasAttribute("tabindex") && !["BUTTON", "INPUT", "SELECT"].includes(e.tagName)) (e as HTMLElement).tabIndex = -1;
    (e as HTMLElement).focus();
  });

test("Quad Reverb: the artifact's Warm hall at 30 % on a clip, presets, the engine switches, solo from the keys, and what is heard", async ({ page }) => {
  const { win, clip } = await open(page);
  await page.screenshot({ path: "test-results/reverb-artifact-clip.png" });

  // A new Reverb is the artifact's Warm hall, mixed with the clip at 30 %; it rings past the clip.
  await expect(win.getByTestId("reverb-preset-warm-hall")).toHaveAttribute("aria-pressed", "true");
  const q0 = await rq(page);
  expect(q0.neg.mix).toBe(0.3);
  expect(q0.bal).toEqual({ x: 0.62, y: 0.5 });
  expect(q0.hall.decayS).toBe(2.8);
  await expect(win.getByTestId("reverb-mix")).toHaveAttribute("aria-valuetext", "30% Mix");
  await expect(win.getByTestId("reverb-time")).toHaveText(/^0:00\.0 \/ 0:\d\d\.\d$/);
  for (const id of ["room", "hall", "plate", "space"]) await expect(win.getByTestId(`reverb-card-${id}`)).not.toHaveClass(/md-cq-busy/);

  // A preset is one step; on a clip it sets the Mix too, as the artifact's.
  await win.getByTestId("reverb-preset-steel-plate").click();
  expect(await undo(page)).toBe("Reverb preset Steel plate · Reverb · Hits");
  const q1 = await rq(page);
  expect(q1.plate.decayS).toBe(2.4);
  expect(q1.bal).toEqual({ x: 0.15, y: 0.82 });
  expect(q1.neg).toMatchObject({ mix: 0.32, hp: 150 });
  await expect(win.getByTestId("reverb-preset-steel-plate")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("reverb-preset-warm-hall")).toHaveAttribute("aria-pressed", "false");
  // While it renders, the status names what is being made again, then says Ready.
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });

  // Mute and solo, one step each, with words as well as the pressed look.
  await win.getByTestId("reverb-mute-room").click();
  expect(await undo(page)).toBe("Mute Room · Reverb · Hits");
  expect((await rq(page)).mute).toEqual([true, false, false, false]);
  await expect(win.getByTestId("reverb-mute-room")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("reverb-stage")).toHaveAttribute("aria-label", /drawn: Hall, Plate, Space\./);
  await expect(win.getByTestId("reverb-preset-steel-plate")).toHaveAttribute("aria-pressed", "false");

  // 1 to 4 solo an engine and never reach the Deck's set tiers; 0 clears solo and mute.
  const t0 = await tier(page);
  await win.getByTestId("reverb-detail").focus();
  await page.keyboard.press("3");
  expect((await rq(page)).solo).toEqual([false, false, true, false]);
  expect(await undo(page)).toBe("Solo Plate · Reverb · Hits");
  await expect(win.getByTestId("reverb-solo-plate")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("reverb-stage")).toHaveAttribute("aria-label", /drawn: Plate\./);
  expect(await tier(page)).toBe(t0);
  await page.keyboard.press("0");
  expect((await rq(page)).solo).toEqual([false, false, false, false]);
  expect((await rq(page)).mute).toEqual([false, false, false, false]);
  expect(await undo(page)).toBe("Clear solo and mute · Reverb · Hits");
  expect(await tier(page)).toBe(t0);

  // A trim, by its mini dial: ↑ is a fiftieth of −24 to +6 dB, kept as 0.5 dB steps.
  await win.getByTestId("reverb-trim-hall").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).trim[1]).toBe(0.5);
  expect(await undo(page)).toBe("Hall trim · Reverb · Hits");

  // What is heard is view state: X switches to the original and back, B holds it, D holds only
  // the reverb. Nothing is written.
  const heard = () => page.evaluate(() => (window as unknown as S).mdSession.noiseAudition?.mode ?? "processed");
  const said = win.getByTestId("reverb-heard");
  await win.getByTestId("reverb-detail").focus();
  await page.keyboard.press("x");
  await expect(said).toHaveText("Hearing: original");
  expect(await heard()).toBe("original");
  await expect(win.getByTestId("reverb-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("x");
  await expect(said).toHaveText("Hearing: mix");
  expect(await heard()).toBe("processed");
  await page.keyboard.down("b");
  await expect(said).toHaveText("Hearing: original");
  expect(await heard()).toBe("original");
  await page.keyboard.up("b");
  await expect(said).toHaveText("Hearing: mix");
  await page.keyboard.down("d");
  await expect(said).toHaveText("Hearing: reverb only");
  expect(await heard()).toBe("resonance");
  await expect(page.getByTestId("status")).toContainText("only the reverb");
  await page.keyboard.up("d");
  await expect(said).toHaveText("Hearing: mix");
  expect(await heard()).toBe("processed");
  // The pointer holds Reverb only for as long as it is down.
  const only = win.getByTestId("reverb-only");
  await only.hover();
  await page.mouse.down();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(said).toHaveText("Hearing: reverb only");
  await page.mouse.up();
  await expect(only).toHaveAttribute("aria-pressed", "false");
  await expect(said).toHaveText("Hearing: mix");
  expect(await undo(page)).toBe("Hall trim · Reverb · Hits");

  // Play is the app's transport.
  await win.getByTestId("reverb-play").click();
  await expect(win.getByTestId("reverb-play")).toHaveText("Stop");
  await win.getByTestId("reverb-play").click();
  await expect(win.getByTestId("reverb-play")).toHaveText("Play");

  // Closing the window ends what it was playing.
  await win.getByTestId("reverb-detail").focus();
  await page.keyboard.press("x");
  expect(await heard()).toBe("original");
  await win.getByRole("button", { name: "Close Reverb" }).click();
  await expect.poll(heard).toBe("processed");
  expect(clip.length).toBeGreaterThan(0);
});

test("Quad Reverb: the stage, the engine views and their points, the Space's handles and its menu", async ({ page }) => {
  const { win, clip } = await open(page);
  const rate = await page.evaluate(() => (window as unknown as S).mdSession.project.rate);

  // The stage: Song draws the reverb over the clip and its tail, and a click moves the playhead.
  const stage = win.getByTestId("reverb-stage");
  await expect(stage).toHaveAttribute("aria-label", /^Spectrogram of what the Reverb hears.*drawn: all four engines/);
  await stage.scrollIntoViewIfNeeded();
  const sb = (await stage.boundingBox())!;
  await page.mouse.click(sb.x + sb.width * 0.25, sb.y + sb.height / 2);
  const ph1 = await playhead(page);
  expect(ph1).toBeGreaterThan(clip.start);
  await expect(win.getByTestId("reverb-time")).not.toHaveText(/^0:00\.0 /);
  // ← → seek by a second within what the stage spans (not while a view or a dial has the keys).
  await win.getByTestId("reverb-detail").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => playhead(page)).toBe(ph1 + rate);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => playhead(page)).toBe(ph1);
  // Impulse: each engine's energy over age, named at its peak.
  await win.getByTestId("reverb-stage-impulse").click();
  await expect(win.getByTestId("reverb-stage-impulse")).toHaveAttribute("aria-pressed", "true");
  await expect(stage).toHaveAttribute("aria-label", /^Each engine's energy over age, 5 ms to 20 s/);
  await stage.screenshot({ path: "test-results/reverb-artifact-impulse.png" });
  await win.getByTestId("reverb-stage-song").click();
  await expect(stage).toHaveAttribute("aria-label", /^Spectrogram/);

  // The Room's source and listener: the arrows move one (one step 300 ms after the last key).
  const q0 = await rq(page);
  const src = win.getByTestId("reverb-pt-s");
  await src.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await rq(page)).room.sx).toBeCloseTo(q0.room.sx + 0.04, 5);
  expect(await undo(page)).toBe("Move Room source · Reverb · Hits");
  await expect(src).toHaveAttribute("aria-label", /^Room source: \d+% across, \d+% down/);
  // A drag moves the listener, one step where the pointer lets go.
  const lis = win.getByTestId("reverb-pt-l");
  await lis.scrollIntoViewIfNeeded();
  const lb = (await lis.boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await page.mouse.down();
  await page.mouse.move(lb.x + lb.width / 2 - 10, lb.y + lb.height / 2 + 5);
  await page.mouse.move(lb.x + lb.width / 2 - 30, lb.y + lb.height / 2 + 10);
  await page.mouse.up();
  await expect.poll(async () => (await rq(page)).room.lx).toBeLessThan(q0.room.lx);
  expect((await rq(page)).room.ly).toBeGreaterThan(q0.room.ly);
  expect(await undo(page)).toBe("Move Room listener · Reverb · Hits");
  await expect(win.getByTestId("reverb-view-room")).toHaveAttribute("aria-label", /^Room: \d+ by \d+ m, walls \d+% absorbent/);

  // The Plate's drive and pickup; a spring has neither.
  const drive = win.getByTestId("reverb-pt-d");
  await drive.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await rq(page)).plate.dy).toBeCloseTo(q0.plate.dy + 0.005, 5);
  expect(await undo(page)).toBe("Move Plate drive · Reverb · Hits");
  await win.getByTestId("reverb-spring").click();
  expect(await undo(page)).toBe("Spring · Reverb · Hits");
  expect((await rq(page)).plate.spring).toBe(true);
  await expect(win.getByTestId("reverb-pt-d")).toHaveCount(0);
  await expect(win.getByTestId("reverb-view-plate")).toHaveAttribute("aria-label", /^Spring, decay \d+\.\d s\.$/);
  await win.getByTestId("reverb-plate").click();
  expect((await rq(page)).plate.spring).toBe(false);
  await expect(win.getByTestId("reverb-pt-d")).toBeVisible();

  // The Space: ← → pick a trim handle or a dot; ⇧← → move a handle; ↑ ↓ change a dot.
  const sp = win.getByTestId("reverb-view-space");
  await expect(sp).toHaveAttribute("aria-label", /^Church: \d+\.\d s as trimmed, from 0% to 100% of it/);
  await sp.focus();
  await page.keyboard.press("ArrowRight");
  await expect(sp).toHaveAttribute("aria-label", /Picked: trim start\./);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await rq(page)).space.trimStart).toBeCloseTo(0.02, 6);
  expect(await undo(page)).toBe("Move Space trim start · Reverb · Hits");
  // ⌥ finer: the view keeps ⌥⇧ and the arrows (the window moves by them only elsewhere).
  const box0 = (await win.boundingBox())!;
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect.poll(async () => (await rq(page)).space.trimStart).toBeCloseTo(0.021, 6);
  expect((await win.boundingBox())!.x).toBe(box0.x);
  await page.keyboard.press("ArrowRight");
  await expect(sp).toHaveAttribute("aria-label", /Picked: dot 1\./);
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).space.env).toEqual([0.5, 0, 0, 0]);
  expect(await undo(page)).toBe("Move Space envelope dot 1 · Reverb · Hits");
  // A trim handle has no level: ↑ on it is refused in words, and nothing changes.
  await page.keyboard.press("End");
  await expect(sp).toHaveAttribute("aria-label", /Picked: trim end\./);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("status")).toContainText("Pick a dot first");
  expect(await undo(page)).toBe("Move Space envelope dot 1 · Reverb · Hits");
  // The menu: the captured spaces, and the Library's Impulses folder (empty here).
  const menu = win.getByTestId("reverb-space");
  await menu.selectOption("cave");
  expect(await undo(page)).toBe("Space Cave · Reverb · Hits");
  expect((await rq(page)).space.lib).toBe("cave");
  await expect(sp).toHaveAttribute("aria-label", /^Cave: /);
  await expect(win.getByTestId("reverb-impulses")).toHaveText("Put impulse responses in the Library's Impulses folder");
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  await sp.screenshot({ path: "test-results/reverb-artifact-space.png" });
});

test("Quad Reverb: Balance, Territory and the priority for Carve, Negotiate, Detail, the dials and Match loudness", async ({ page }) => {
  const { win } = await open(page);

  // Balance: the arrows move the puck (one step after the last key); Home centres it.
  const pad = win.getByTestId("reverb-pad");
  await pad.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await rq(page)).bal.x).toBe(0.64);
  expect(await undo(page)).toBe("Balance · Reverb · Hits");
  await expect(pad).toHaveAttribute("aria-label", /^Balance puck: Room \d+%, Hall \d+%, Plate \d+%, Space \d+%/);
  await page.keyboard.press("Home");
  await expect.poll(async () => (await rq(page)).bal).toEqual({ x: 0.5, y: 0.5 });
  // A double-click centres it as one step (only when it is not centred already).
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await rq(page)).bal.x).toBe(0.48);
  const pb = (await pad.boundingBox())!;
  await page.mouse.dblclick(pb.x + pb.width * 0.3, pb.y + pb.height * 0.3);
  await expect.poll(async () => (await rq(page)).bal).toEqual({ x: 0.5, y: 0.5 });
  await page.waitForTimeout(400);
  expect(await undo(page)).toBe("Centre the Balance · Reverb · Hits");

  // Territory: ↑ raises the picked boundary; Even shares it all again.
  const freq = win.getByTestId("reverb-territory-freq");
  await freq.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).freq[0]![0]).toBeCloseTo(0.27, 5);
  expect((await rq(page)).freq[0]![1]).toBeCloseTo(0.23, 5);
  expect(await undo(page)).toBe("Move frequency territory node · Reverb · Hits");
  await expect(freq).toHaveAttribute("aria-label", /Node 1, boundary 1: Room 27%, Hall 23%/);
  await expect(win.getByRole("button", { name: "Even frequency territory" })).toBeEnabled();
  await win.getByTestId("reverb-even-freq").click();
  expect((await rq(page)).freq.every((n) => n.every((v) => v === 0.25))).toBe(true);
  expect(await undo(page)).toBe("Even frequency territory · Reverb · Hits");
  await expect(win.getByTestId("reverb-even-freq")).toBeDisabled();
  // The age territory starts as the artifact's (not even).
  await expect(win.getByTestId("reverb-even-age")).toBeEnabled();
  await win.getByTestId("reverb-even-age").click();
  expect(await undo(page)).toBe("Even age territory · Reverb · Hits");

  // The priority for Carve: ‹ › move an engine; the territories stack in the same order.
  await win.getByRole("button", { name: "Lower priority of Room" }).click();
  expect((await rq(page)).order).toEqual([1, 0, 2, 3]);
  expect(await undo(page)).toBe("Lower Room priority · Reverb · Hits");
  await expect(win.locator(".md-rq-chip .md-rq-nm")).toHaveText(["Hall", "Room", "Plate", "Space"]);
  await expect(win.getByRole("button", { name: "Raise priority of Hall" })).toBeDisabled();
  await win.getByRole("button", { name: "Raise priority of Room" }).click();
  expect((await rq(page)).order).toEqual([0, 1, 2, 3]);

  // Negotiate: Align is one step; the agreement is read out once rendered.
  await win.getByTestId("reverb-align").click();
  expect((await rq(page)).neg.align).toBe(true);
  expect(await undo(page)).toBe("Align on · Reverb · Hits");
  await expect(win.getByTestId("reverb-align")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  await expect(win.getByTestId("reverb-agree-text")).toHaveText(/^Bass agreement \d+%/);
  await expect(win.getByTestId("reverb-agree")).toHaveAttribute("aria-label", /^Agreement between engines below 800 Hz\. Bass agreement \d+%/);

  // Detail shows the finer dials; it is view state, so nothing is written.
  const fine = ["reverb-room-spread", "reverb-hall-motion", "reverb-hall-low-decay", "reverb-hall-high-decay", "reverb-hall-build", "reverb-plate-splash", "reverb-plate-colour", "reverb-space-pitch", "reverb-hold", "reverb-pre-delay", "reverb-low-cut", "reverb-high-cut", "reverb-width"];
  for (const id of fine) await expect(win.getByTestId(id)).toHaveCount(0);
  await win.getByTestId("reverb-detail").click();
  for (const id of fine) await expect(win.getByTestId(id)).toBeVisible();
  expect(await undo(page)).toBe("Align on · Reverb · Hits");

  // A dial: ↑ turns it a fiftieth of its travel at once and is one step 300 ms after the last key.
  const mix = win.getByTestId("reverb-mix");
  await mix.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).neg.mix).toBeCloseTo(0.32, 5);
  expect(await undo(page)).toBe("Mix · Reverb · Hits");
  const decay = win.getByTestId("reverb-hall-decay");
  const d0 = (await rq(page)).hall.decayS;
  await decay.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).hall.decayS).toBeGreaterThan(d0);
  expect(await undo(page)).toBe("Hall decay · Reverb · Hits");
  await expect(decay).toHaveAttribute("aria-valuetext", /^\d+\.\d s Decay$/);
  // Pre-delay goes below zero: the reverb starts before the note.
  const pre = win.getByTestId("reverb-pre-delay");
  await pre.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await rq(page)).neg.preMs).toBe(-10);
  expect(await undo(page)).toBe("Pre-delay · Reverb · Hits");
  // The macros.
  await win.getByTestId("reverb-macro-size").focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await rq(page)).size).toBeCloseTo(0.04, 5);
  expect(await undo(page)).toBe("Size · Reverb · Hits");

  // Match loudness is the clip's: the line under the transport says which.
  const match = win.getByTestId("reverb-match");
  const was = await match.isChecked();
  await match.click();
  await expect(match).toBeChecked({ checked: !was });
  await expect(win.getByTestId("reverb-info")).toHaveText(was ? "Loudness not matched" : /^Mix loudness matched to the original \([+−]?\d+\.\d dB\)$/);
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  await page.screenshot({ path: "test-results/reverb-artifact-detail.png", fullPage: true });
});

test("Quad Reverb on an aux: all reverb, presets keep the Mix, and Original and Reverb only are the mix without the aux and the aux alone", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(2, 440) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Keys");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  await page.getByRole("menuitem", { name: "Reverb" }).click();
  await page.getByRole("button", { name: "Send, no sends, Keys" }).click();
  const send = page.getByRole("slider", { name: "Send to Aux 1, Keys" });
  await send.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Reverb, .*Aux 1$/ }).click();
  const win = page.getByRole("dialog", { name: "Reverb, aux A1 Aux 1" });
  await expect(win.getByTestId("reverb")).toBeVisible();
  const mod = () => page.evaluate(() => (window as unknown as S).mdSession.project.auxes[0]!.modules[0]!);
  const aux = () => page.evaluate(() => (window as unknown as S).mdSession.reverbAudition?.mode ?? "mix");

  // On an aux the Reverb is all reverb: Mix 100 %, the Warm hall otherwise; no Match loudness.
  expect((await mod()).quadReverb!.neg.mix).toBe(1);
  expect((await mod()).quad).toBeUndefined();
  await expect(win.getByTestId("reverb-preset-warm-hall")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("reverb-mix")).toHaveAttribute("aria-valuetext", "100% Mix");
  await expect(win.getByTestId("reverb-match")).toHaveCount(0);
  await expect(win.getByTestId("fx-autogain")).toHaveCount(0);
  await expect(win.getByTestId("reverb-status")).toHaveText("Ready", { timeout: 60_000 });
  await page.screenshot({ path: "test-results/reverb-artifact-aux.png" });

  // A preset keeps the aux all reverb.
  await win.getByTestId("reverb-preset-cathedral").click();
  expect(await undo(page)).toBe("Reverb preset Cathedral · Reverb · Aux 1");
  const q = (await mod()).quadReverb!;
  expect(q.neg.mix).toBe(1);
  expect(q.hall.decayS).toBe(6.5);
  expect(q.neg.preMs).toBe(35);
  await expect(win.getByTestId("reverb-preset-cathedral")).toHaveAttribute("aria-pressed", "true");

  // What is heard: Original plays the mix without this aux; Reverb only plays this aux alone.
  const said = win.getByTestId("reverb-heard");
  await win.getByTestId("reverb-detail").focus();
  await page.keyboard.press("x");
  await expect(said).toHaveText("Hearing: original");
  expect(await aux()).toBe("original");
  await expect(page.getByTestId("status")).toContainText("Playback plays the mix without this aux.");
  await page.keyboard.press("x");
  expect(await aux()).toBe("mix");
  await page.keyboard.down("d");
  await expect(said).toHaveText("Hearing: reverb only");
  expect(await aux()).toBe("reverb");
  await expect(page.getByTestId("status")).toContainText("Playback plays this aux alone: its reverb.");
  await page.keyboard.up("d");
  await expect.poll(aux).toBe("mix");
  expect(await undo(page)).toBe("Reverb preset Cathedral · Reverb · Aux 1");
  // Closing the window ends it.
  await page.keyboard.press("x");
  expect(await aux()).toBe("original");
  await win.getByRole("button", { name: "Close Reverb" }).click();
  await expect.poll(aux).toBe("mix");
});

test("Quad Reverb: every control in the window has a Guide entry, reached by keyboard focus too", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("reverb-detail").click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const handles = await win.locator("button, input, select, canvas, [tabindex], [data-guide]").elementHandles();
  expect(handles.length).toBeGreaterThan(60);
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
  // Each part has its own entry.
  for (const [id, entry] of [
    ["reverb-pad", "rq-balance"], ["reverb-only", "rq-wet"], ["reverb-pt-s", "rq-room-points"], ["reverb-pt-p", "rq-plate-points"], ["reverb-stage", "rq-stage"],
    ["reverb-territory-age", "rq-territory"], ["reverb-view-space", "rq-space-view"], ["reverb-space", "rq-space-menu"], ["reverb-align", "rq-align"], ["reverb-prio-hall", "rq-priority"],
  ] as const) {
    await focus(page, win.getByTestId(id));
    await expect(card).toHaveAttribute("data-entry", entry);
  }
});

test("Quad Reverb: a fast drag keeps where the pointer lets go, as one step", async ({ page }) => {
  const { win } = await open(page);
  // The Balance puck: one move and the release at once.
  const pad = win.getByTestId("reverb-pad");
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.3);
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.2);
  await page.mouse.up();
  await expect.poll(async () => (await rq(page)).bal.x).toBeCloseTo(0.2, 2);
  expect((await rq(page)).bal.y).toBeCloseTo(0.2, 2);
  expect(await undo(page)).toBe("Balance · Reverb · Hits");

  // A dial: 50 px up is 50/180 of its travel.
  const mix = win.getByTestId("reverb-mix");
  await mix.scrollIntoViewIfNeeded();
  const k = (await mix.boundingBox())!;
  await page.mouse.move(k.x + k.width / 2, k.y + 20);
  await page.mouse.down();
  await page.mouse.move(k.x + k.width / 2, k.y + 0);
  await page.mouse.move(k.x + k.width / 2, k.y - 30);
  await page.mouse.up();
  await expect.poll(async () => (await rq(page)).neg.mix).toBeCloseTo(0.3 + 50 / 180, 2);
  expect(await undo(page)).toBe("Mix · Reverb · Hits");

  // The Space's trim end, dragged to 80 % of its view.
  const sp = win.getByTestId("reverb-view-space");
  await sp.scrollIntoViewIfNeeded();
  const s = (await sp.boundingBox())!;
  await page.mouse.move(s.x + s.width - 2, s.y + s.height * 0.75);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width * 0.9, s.y + s.height * 0.75);
  await page.mouse.move(s.x + s.width * 0.8, s.y + s.height * 0.75);
  await page.mouse.up();
  await expect.poll(async () => (await rq(page)).space.trimEnd).toBeCloseTo(0.8, 2);
  expect(await undo(page)).toBe("Move Space trim end · Reverb · Hits");

  // A frequency territory node: the first boundary at the lowest node, dragged up.
  const fr = win.getByTestId("reverb-territory-freq");
  await fr.scrollIntoViewIfNeeded();
  const f0 = (await rq(page)).freq[0]![0]!;
  const fb = (await fr.boundingBox())!;
  // The node sits where the painter puts it: the plot's left edge, a quarter of the way up.
  const at = await fr.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  expect(at.w).toBeGreaterThan(100);
  const nodeX = fb.x + 30;
  let hit = false;
  for (let dy = 0; dy < fb.height && !hit; dy += 4) {
    await page.mouse.move(nodeX, fb.y + fb.height - 20 - dy);
    hit = (await fr.evaluate((el) => (el as HTMLElement).style.cursor)) === "grab";
  }
  expect(hit).toBe(true);
  await page.mouse.down();
  await page.mouse.move(nodeX, fb.y + fb.height * 0.3);
  await page.mouse.move(nodeX, fb.y + fb.height * 0.25);
  await page.mouse.up();
  await expect.poll(async () => (await rq(page)).freq[0]![0]!).toBeGreaterThan(f0 + 0.1);
  expect(await undo(page)).toBe("Move frequency territory node · Reverb · Hits");
});
