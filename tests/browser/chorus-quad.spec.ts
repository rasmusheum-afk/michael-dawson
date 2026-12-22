import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Chorus after the owner's Quad Chorus artifact (owner's notes, 2026-12-10: "All FX should closely
// match their corresponding artifacts both in processing and interface";
// reference/demos/quad-chorus.html; docs/spec/modules/chorus.md): the window laid out as the
// artifact's. The presets, the timeline's level lanes and the Leslie's speed lane, the transport
// (Original, Chorus only, Mono, Match loudness), the four module cards, Blend, Territory and
// Negotiate. Each change is one named step; what is heard is view state.

type Node = { u: number; db: number };
type Quad = {
  pow: boolean[]; mute: boolean[]; solo: boolean[]; feed: boolean[]; bal: { x: number; y: number }; freq: number[][]; lanes: Node[][];
  neg: { mix: number; centre: boolean; separate: boolean };
  dbl: { delay: number; seed: number; mode: string }; cho: { takes: number[]; take: number }; chr: { sync: boolean };
  les: { segs: { u: number; v: number }[]; mics: { x: number; y: number }[] };
};
type M = { kind: string; quad?: Quad };
type C = { id: string; start: number; length: number; effects: M[] };
type S = {
  mdSession: {
    project: { rate: number; tracks: { clips: C[] }[] }; audio: Map<string, { channels: { length: number }[] }>;
    view: { tier: number; playhead: number }; setView(v: unknown): void; history: { undoLabel: string | null };
    noiseAudition?: { mode: string }; heard: { outFormat?: string };
  };
};

function chords(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.2 * (Math.sin((2 * Math.PI * 196 * i) / rate) + Math.sin((2 * Math.PI * 247 * i) / rate) + Math.sin((2 * Math.PI * 294 * i) / rate));
  return monoWav(x, rate);
}

const quad = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "chorus")!.quad!);
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const tier = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.tier);
const playhead = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.view.playhead);

/** Organ chords on a clip, a Chorus added from the Effects card, its window open and rendered. */
async function open(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Organ.wav", mimeType: "audio/wav", buffer: chords() }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  const clip = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!);
  await page.evaluate((id) => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [id], tier: 1, area: null });
  }, clip.id);
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-chorus").click();
  await expect.poll(() => undo(page)).toBe("Add Chorus · Organ");
  const win = page.getByRole("dialog", { name: "Chorus, clip Organ" });
  await expect(win.getByTestId("chorus")).toBeVisible();
  await expect(win.getByTestId("chorus-status")).toHaveText("Ready", { timeout: 30_000 });
  return { win, clip };
}

test("Quad Chorus: presets, the module switches, solo from the keys, and what is heard", async ({ page }) => {
  const { win, clip } = await open(page);

  // A new Chorus is the artifact's Everything: all four modules on, in stereo, with its tail.
  await expect(win.getByTestId("chorus-preset-everything")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("chorus-tip")).toHaveText("All four modules, gently.");
  expect((await quad(page)).pow).toEqual([true, true, true, true]);
  const out = await page.evaluate((id) => (window as unknown as S).mdSession.audio.get(`fx:${id}`)?.channels.map((c) => c.length) ?? [], clip.id);
  expect(out.length).toBe(2);
  expect(out[0]).toBeGreaterThan(clip.length);
  for (const id of ["dbl", "cho", "chr", "les"]) await expect(win.getByTestId(`chorus-view-${id}`)).not.toHaveAttribute("aria-label", /rendering|is off/);

  // A preset is one step and says what it is for.
  await win.getByTestId("chorus-preset-organ-swell").click();
  expect(await undo(page)).toBe("Chorus preset Organ swell · Chorus · Organ");
  expect((await quad(page)).pow).toEqual([false, false, true, true]);
  await expect(win.getByTestId("chorus-tip")).toHaveText("Chorus into Leslie. Best on organ chords.");
  await expect(win.getByTestId("chorus-view-dbl")).toHaveAttribute("aria-label", "Doubler is off.");

  // On is one step; the last module on stays on, refused in words, and nothing changes.
  await win.getByTestId("chorus-pow-chr").click();
  expect(await undo(page)).toBe("Chorus off · Chorus · Organ");
  expect((await quad(page)).pow).toEqual([false, false, false, true]);
  await expect(win.getByTestId("chorus-tip")).toHaveText("Custom settings");
  await win.getByTestId("chorus-pow-les").click();
  await expect(page.getByTestId("status")).toContainText("One module stays on.");
  expect((await quad(page)).pow).toEqual([false, false, false, true]);
  expect(await undo(page)).toBe("Chorus off · Chorus · Organ");
  await win.getByTestId("chorus-preset-everything").click();
  expect((await quad(page)).pow).toEqual([true, true, true, true]);

  // Feed (series) and mute, one step each.
  await win.getByTestId("chorus-feed-les").click();
  expect((await quad(page)).feed).toEqual([false, false, false, true]);
  expect(await undo(page)).toBe("Leslie fed from the one before · Chorus · Organ");
  await win.getByTestId("chorus-mute-dbl").click();
  expect((await quad(page)).mute).toEqual([true, false, false, false]);
  expect(await undo(page)).toBe("Mute Doubler · Chorus · Organ");

  // 1 to 4 solo a module and never reach the Deck's set tiers; 0 clears solo and mute.
  const t0 = await tier(page);
  await win.getByRole("button", { name: "Close Chorus" }).focus();
  await page.keyboard.press("2");
  expect((await quad(page)).solo).toEqual([false, true, false, false]);
  expect(await undo(page)).toBe("Solo Choir · Chorus · Organ");
  await expect(win.getByTestId("chorus-solo-cho")).toHaveAttribute("aria-pressed", "true");
  expect(await tier(page)).toBe(t0);
  await page.keyboard.press("0");
  expect((await quad(page)).solo).toEqual([false, false, false, false]);
  expect((await quad(page)).mute).toEqual([false, false, false, false]);
  expect(await undo(page)).toBe("Clear solo and mute · Chorus · Organ");
  expect(await tier(page)).toBe(t0);

  // What is heard is view state: X switches to the original and back, B holds it, D holds only
  // the chorus, M holds the mix in mono. Nothing is written.
  const heard = () => page.evaluate(() => (window as unknown as S).mdSession.noiseAudition?.mode ?? "processed");
  const format = () => page.evaluate(() => (window as unknown as S).mdSession.heard.outFormat ?? "stereo");
  const said = win.getByTestId("chorus-heard");
  await page.keyboard.press("x");
  await expect(said).toHaveText("Hearing: original");
  expect(await heard()).toBe("original");
  await expect(win.getByTestId("chorus-original")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("x");
  await expect(said).toHaveText("Hearing: mix");
  expect(await heard()).toBe("processed");
  await page.keyboard.down("b");
  await expect(said).toHaveText("Hearing: original");
  expect(await heard()).toBe("original");
  await page.keyboard.up("b");
  await expect(said).toHaveText("Hearing: mix");
  await page.keyboard.down("d");
  await expect(said).toHaveText("Hearing: chorus only");
  expect(await heard()).toBe("resonance");
  await expect(page.getByTestId("status")).toContainText("only the chorus");
  await page.keyboard.up("d");
  await expect(said).toHaveText("Hearing: mix");
  expect(await heard()).toBe("processed");
  await page.keyboard.down("m");
  await expect(said).toHaveText("Hearing: mono fold-down");
  await expect.poll(format).toBe("mono");
  await page.keyboard.up("m");
  await expect.poll(format).toBe("stereo");
  // The pointer holds Chorus only for as long as it is down.
  const only = win.getByTestId("chorus-only");
  await only.hover();
  await page.mouse.down();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(said).toHaveText("Hearing: chorus only");
  await page.mouse.up();
  await expect(only).toHaveAttribute("aria-pressed", "false");
  await expect(said).toHaveText("Hearing: mix");
  expect(await undo(page)).toBe("Clear solo and mute · Chorus · Organ");

  // Closing the window ends what it was playing.
  await page.keyboard.press("x");
  expect(await heard()).toBe("original");
  await win.getByRole("button", { name: "Close Chorus" }).click();
  await expect.poll(heard).toBe("processed");
});

test("Quad Chorus: the level lanes and the Leslie's speed lane, from the pointer and the keys", async ({ page }) => {
  const { win, clip } = await open(page);
  const tl = win.getByTestId("chorus-timeline");
  // Where the lanes are now: a button clicked further down scrolls the window.
  let box = (await tl.boundingBox())!;
  const view = async () => {
    await tl.scrollIntoViewIfNeeded();
    box = (await tl.boundingBox())!;
  };
  const x = (u: number) => box.x + 54 + u * (box.width - 62);

  // A click on the source moves the playhead there.
  await page.mouse.click(x(0.5), box.y + 30);
  await expect.poll(() => playhead(page)).toBeGreaterThan(clip.start + clip.length * 0.49);
  expect(await playhead(page)).toBeLessThan(clip.start + clip.length * 0.51);
  const before = await undo(page);
  expect(before).toBe("Add Chorus · Organ");

  // From the keys: Return adds a node to the picked lane at the playhead; ⇧↑ raises it half a
  // dB; Delete takes it off. One step each.
  await tl.focus();
  await page.keyboard.press("Enter");
  expect(await undo(page)).toBe("Add Doubler level node · Chorus · Organ");
  let lane = (await quad(page)).lanes[0]!;
  expect(lane.length).toBe(3);
  expect(lane[1]!.u).toBeCloseTo(0.5, 2);
  await expect(tl).toHaveAttribute("aria-label", /Doubler level lane, 3 nodes, node 2 at 0\.0 dB/);
  await page.keyboard.press("Shift+ArrowUp");
  expect(await undo(page)).toBe("Move Doubler level node · Chorus · Organ");
  expect((await quad(page)).lanes[0]![1]!.db).toBe(0.5);
  // ⌥ finer: the timeline keeps ⌥⇧ and the arrows (the window moves by them only elsewhere).
  const at0 = (await win.boundingBox())!;
  await page.keyboard.press("Alt+Shift+ArrowUp");
  expect((await quad(page)).lanes[0]![1]!.db).toBe(0.6);
  expect((await win.boundingBox())!.y).toBe(at0.y);
  await page.keyboard.press("Delete");
  expect(await undo(page)).toBe("Remove Doubler level node · Chorus · Organ");
  expect((await quad(page)).lanes[0]!.length).toBe(2);

  // The pointer: a double-click on a lane adds a node where it is, a drag moves it (one step),
  // a double-click on it takes it off.
  const ly = box.y + 46 + 28 + 3 + 9.5; // the Choir's lane: −9 dB there (1.58 dB a pixel)
  await page.mouse.dblclick(x(0.25), ly);
  expect(await undo(page)).toBe("Add Choir level node · Chorus · Organ");
  lane = (await quad(page)).lanes[1]!;
  expect(lane.length).toBe(3);
  // A double-click is a mouse event, whose position Chromium gives in whole pixels.
  expect(Math.abs(lane[1]!.db + 9)).toBeLessThanOrEqual(1.6);
  await page.mouse.move(x(0.25), ly);
  await page.mouse.down();
  await page.mouse.move(x(0.3), ly - 19 / 3, { steps: 4 });
  await page.mouse.up();
  expect(await undo(page)).toBe("Move Choir level node · Chorus · Organ");
  lane = (await quad(page)).lanes[1]!;
  expect(lane[1]!.db).toBe(1);
  expect(lane[1]!.u).toBeCloseTo(0.3, 2);
  await page.mouse.dblclick(x(0.3), ly - 19 / 3);
  expect(await undo(page)).toBe("Remove Choir level node · Chorus · Organ");
  expect((await quad(page)).lanes[1]!.length).toBe(2);

  // The Leslie's speed lane: a click picks a part and its speed buttons set it.
  await view();
  await page.mouse.click(x(0.2), box.y + 159 + 12);
  await expect(win.getByTestId("chorus-seg")).toHaveText("Segment 1 of 3");
  await win.getByTestId("chorus-speed-fast").click();
  expect(await undo(page)).toBe("Leslie Fast · Chorus · Organ");
  expect((await quad(page)).les.segs[0]!.v).toBe(2);

  // Split at playhead and Remove change, one step each.
  await view();
  await page.mouse.click(x(0.5), box.y + 30);
  await expect.poll(() => playhead(page)).toBeGreaterThan(clip.start + clip.length * 0.49);
  await win.getByTestId("chorus-split").click();
  expect(await undo(page)).toBe("Split Leslie speed · Chorus · Organ");
  let segs = (await quad(page)).les.segs;
  expect(segs.length).toBe(4);
  expect(segs[2]!.u).toBeCloseTo(0.5, 2);
  expect(segs[2]!.v).toBe(1);
  await expect(win.getByTestId("chorus-seg")).toHaveText("Segment 3 of 4");
  await win.getByTestId("chorus-merge").click();
  expect(await undo(page)).toBe("Remove Leslie speed change · Chorus · Organ");
  expect((await quad(page)).les.segs.length).toBe(3);

  // From the keys: ↓ to the speed lane, End to its last part, ⇧← moves its change, ⇧↑ speeds it up.
  await tl.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(win.getByTestId("chorus-seg")).toHaveText("Segment 3 of 3");
  await page.keyboard.press("Shift+ArrowLeft");
  expect(await undo(page)).toBe("Move Leslie speed change · Chorus · Organ");
  expect((await quad(page)).les.segs[2]!.u).toBeCloseTo(0.74, 5);
  await page.keyboard.press("Shift+ArrowUp");
  expect(await undo(page)).toBe("Leslie Fast · Chorus · Organ");
  segs = (await quad(page)).les.segs;
  expect(segs[2]!.v).toBe(2);
  await expect(tl).toHaveAttribute("aria-label", /Speed lane, part 3 of 3 at Fast/);
  // The first part starts the clip: its change cannot move, refused in words.
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("status")).toContainText("The first part starts the clip");
  expect((await quad(page)).les.segs).toEqual(segs);

  // Flatten lanes is one step; undo gives the node back.
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  expect((await quad(page)).lanes[0]!.length).toBe(3);
  await win.getByTestId("chorus-flatten").click();
  expect(await undo(page)).toBe("Flatten lanes · Chorus · Organ");
  expect((await quad(page)).lanes.every((l) => l.length === 2 && l.every((n) => n.db === 0))).toBe(true);
  await expect(win.getByTestId("chorus-flatten")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await quad(page)).lanes[0]!.length).toBe(3);
  // Seeking with ← → from the window (not on a lane) moves the playhead a second.
  const ph = await playhead(page);
  await win.getByTestId("chorus-play").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => playhead(page)).toBe(Math.max(clip.start, ph - 48_000));
});

test("Quad Chorus: the module rows, Blend, Territory, Negotiate, Detail and the dials", async ({ page }) => {
  const { win } = await open(page);

  // The Doubler: Tape or Natural changes which dials it shows; New wobble is one step.
  await win.getByTestId("chorus-mode-natural").click();
  expect((await quad(page)).dbl.mode).toBe("natural");
  expect(await undo(page)).toBe("Doubler Natural · Chorus · Organ");
  await expect(win.getByTestId("chorus-dbl-scatter")).toBeVisible();
  await expect(win.getByTestId("chorus-dbl-wow")).toHaveCount(0);
  const seed = (await quad(page)).dbl.seed;
  await win.getByTestId("chorus-wobble").click();
  expect((await quad(page)).dbl.seed).not.toBe(seed);
  expect(await undo(page)).toBe("New Doubler wobble · Chorus · Organ");

  // The Choir's takes: a new one is kept and heard; ‹ › step through them.
  await win.getByTestId("chorus-new-take").click();
  expect(await undo(page)).toBe("New Choir take · Chorus · Organ");
  await expect(win.getByTestId("chorus-take")).toHaveText("Take 2/2");
  expect((await quad(page)).cho.takes.length).toBe(2);
  await win.getByRole("button", { name: "Previous take" }).click();
  await expect(win.getByTestId("chorus-take")).toHaveText("Take 1/2");
  expect(await undo(page)).toBe("Choir take · Chorus · Organ");

  // The Chorus follows the tempo where the clip starts; its view says the note.
  const sync = win.getByTestId("chorus-sync");
  await expect(sync).toHaveText(/^Sync to \d+ bpm$/);
  await sync.click();
  expect((await quad(page)).chr.sync).toBe(true);
  expect(await undo(page)).toBe("Chorus follows the tempo · Chorus · Organ");
  await expect(sync).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("chorus-view-chr")).toHaveAttribute("aria-label", /at 1\/\S+ at \d+ bpm/);

  // The Leslie's microphones move with the arrows: shown at once, one step after the last key.
  const mic = (await quad(page)).les.mics[0]!;
  await win.getByTestId("chorus-mic-l").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await quad(page)).les.mics[0]!.x).toBeCloseTo(mic.x + 0.1, 5);
  expect(await undo(page)).toBe("Move Leslie left microphone · Chorus · Organ");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await quad(page)).les.mics[0]!.x).toBeCloseTo(mic.x, 5);

  // Blend: the arrows move the puck (one step after the last key); Home centres it.
  const pad = win.getByTestId("chorus-pad");
  await pad.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await quad(page)).bal.x).toBe(0.52);
  expect(await undo(page)).toBe("Blend · Chorus · Organ");
  await expect(pad).toHaveAttribute("aria-label", /Doubler \d+%, Choir \d+%, Chorus \d+%, Leslie \d+%/);
  await page.keyboard.press("Home");
  await expect.poll(async () => (await quad(page)).bal.x).toBe(0.5);

  // Territory: ↑ raises the picked boundary; Even sets every node back.
  const terr = win.getByTestId("chorus-territory");
  await terr.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await quad(page)).freq[0]![0]).toBeCloseTo(0.27, 5);
  expect(await undo(page)).toBe("Move territory node · Chorus · Organ");
  await expect(terr).toHaveAttribute("aria-label", /Node 1, boundary 1: Doubler 27%, Choir 23%/);
  await win.getByTestId("chorus-even").click();
  expect((await quad(page)).freq.every((n) => n.every((v) => v === 0.25))).toBe(true);
  expect(await undo(page)).toBe("Even territory · Chorus · Organ");
  await expect(win.getByTestId("chorus-even")).toBeDisabled();

  // Negotiate: Separate and Centre, one step each; the overlap and the fold-down are read out.
  await win.getByTestId("chorus-separate").click();
  expect((await quad(page)).neg.separate).toBe(true);
  expect(await undo(page)).toBe("Separate the chorus delays · Chorus · Organ");
  await expect(win.getByTestId("chorus-agree-text")).toContainText("Delay overlap");
  await win.getByTestId("chorus-centre").click();
  expect((await quad(page)).neg.centre).toBe(true);
  expect(await undo(page)).toBe("Centre the chorus · Chorus · Organ");
  await expect(win.getByTestId("chorus-status")).toHaveText("Ready", { timeout: 30_000 });
  await expect(win.getByTestId("chorus-mono-info")).toContainText(/^Mono fold-down: -?\d/);

  // Detail shows the finer dials; it is view state, so nothing is written.
  await expect(win.getByTestId("chorus-low-cut")).toHaveCount(0);
  await expect(win.getByTestId("chorus-cho-air")).toHaveCount(0);
  await win.getByTestId("chorus-detail").click();
  for (const id of ["chorus-low-cut", "chorus-high-cut", "chorus-width", "chorus-cho-air", "chorus-chr-feedback", "chorus-les-crossover", "chorus-dbl-slew"]) await expect(win.getByTestId(id)).toBeVisible();
  expect(await undo(page)).toBe("Centre the chorus · Chorus · Organ");

  // A dial: ↑ turns it a fiftieth of its travel at once (as the artifact's knob) and is one step
  // 300 ms after the last key.
  const mix = win.getByTestId("chorus-mix");
  await mix.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await quad(page)).neg.mix).toBeCloseTo(0.47, 5);
  expect(await undo(page)).toBe("Mix · Chorus · Organ");
  const delay = win.getByTestId("chorus-dbl-delay");
  await delay.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => (await quad(page)).dbl.delay).toBe(31);
  expect(await undo(page)).toBe("Doubler delay · Chorus · Organ");
  await expect(delay).toHaveAttribute("aria-valuetext", "31 ms Delay");

  // Match loudness is the clip's: the line under the transport says which.
  const match = win.getByTestId("chorus-match");
  const was = await match.isChecked();
  await match.click();
  await expect(match).toBeChecked({ checked: !was });
  await expect(win.getByTestId("chorus-info")).toHaveText(was ? "Loudness not matched" : /^Mix loudness matched to the original \([+−]?\d+\.\d dB\)$/);
});

test("Quad Chorus: every control in the window has a Guide entry, reached by keyboard focus too", async ({ page }) => {
  const { win } = await open(page);
  await win.getByTestId("chorus-detail").click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const handles = await win.locator("button, input, canvas, [tabindex], [data-guide]").elementHandles();
  expect(handles.length).toBeGreaterThan(60);
  const missing: string[] = [];
  for (const h of handles) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") missing.push(`${name} → ${entry || "nothing"}`);
  }
  expect(missing).toEqual([]);
  // Each part has its own entry.
  for (const [id, entry] of [["chorus-pad", "cq-blend"], ["chorus-mono", "cq-mono"], ["chorus-mic-l", "cq-mics"], ["chorus-timeline", "cq-timeline"], ["chorus-territory", "cq-territory"], ["chorus-mono-safe", "cq-mono-safe"], ["chorus-take", "cq-cho-row"]] as const) {
    await win.getByTestId(id).evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card).toHaveAttribute("data-entry", entry);
  }
});

test("Quad Chorus: a fast drag keeps where the pointer lets go, as one step", async ({ page }) => {
  const { win } = await open(page);
  // The Blend puck: one move and the release at once.
  const pad = win.getByTestId("chorus-pad");
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.3, b.y + b.height * 0.3);
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.2);
  await page.mouse.up();
  await expect.poll(async () => (await quad(page)).bal.x).toBeCloseTo(0.2, 2);
  expect((await quad(page)).bal.y).toBeCloseTo(0.2, 2);
  expect(await undo(page)).toBe("Blend · Chorus · Organ");

  // A dial: 50 px up is 50/180 of its travel.
  const mix = win.getByTestId("chorus-mix");
  await mix.scrollIntoViewIfNeeded();
  const k = (await mix.boundingBox())!;
  await page.mouse.move(k.x + k.width / 2, k.y + 20);
  await page.mouse.down();
  await page.mouse.move(k.x + k.width / 2, k.y + 0);
  await page.mouse.move(k.x + k.width / 2, k.y - 30);
  await page.mouse.up();
  await expect.poll(async () => (await quad(page)).neg.mix).toBeCloseTo(0.73, 5);
  expect(await undo(page)).toBe("Mix · Chorus · Organ");

  // A level node: the Doubler lane's first node down to −15 dB.
  const tl = win.getByTestId("chorus-timeline");
  await tl.scrollIntoViewIfNeeded();
  const t = (await tl.boundingBox())!;
  const y = (db: number) => t.y + 46 + 3 + ((6 - db) / 30) * 19;
  await page.mouse.move(t.x + 54, y(0));
  await page.mouse.down();
  await page.mouse.move(t.x + 54, y(-6));
  await page.mouse.move(t.x + 54, y(-15));
  await page.mouse.up();
  await expect.poll(async () => (await quad(page)).lanes[0]![0]!.db).toBe(-15);
  expect(await undo(page)).toBe("Move Doubler level node · Chorus · Organ");
  // A click on a node without a move changes nothing.
  await page.mouse.click(t.x + 54, y(-15));
  expect(await undo(page)).toBe("Move Doubler level node · Chorus · Organ");
});
