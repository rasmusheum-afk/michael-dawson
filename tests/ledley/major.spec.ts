// The second major revision, by pointer and keys (docs/king-ledley/spec.md).
import { expect, test, type Page } from "@playwright/test";
import { band, stems } from "./band.ts";

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve());
const room = (page: Page, name: string) => page.getByRole("navigation", { name: "Rooms" }).getByRole("button", { name }).click();
const st = <T,>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const st = window.klStore, sound = window.klSound; return ${f}; })()`) as Promise<T>;

async function open(page: Page, o: Parameters<typeof band>[0] = {}): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // What reaches the loudspeakers can be measured.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (...a: unknown[]) => unknown;
    const taps = new WeakMap<BaseAudioContext, AnalyserNode>();
    (AudioNode.prototype as { connect: unknown }).connect = function (this: AudioNode, to: unknown, ...r: unknown[]) {
      if (!(to instanceof AudioDestinationNode)) return connect.call(this, to, ...r);
      let tap = taps.get(to.context);
      if (!tap) {
        taps.set(to.context, (tap = to.context.createAnalyser()));
        tap.fftSize = 16_384;
        connect.call(tap, to);
        Object.assign(window, { tap });
      }
      return connect.call(this, tap, ...r);
    };
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "King Ledley" })).toBeVisible();
  await page.evaluate(band, o);
  await page.getByRole("button", { name: "Add MIDI" }).click();
  await expect(page.getByRole("button", { name: "Edit the notes of Drums" })).toBeVisible();
  await page.waitForTimeout(2100);
  return errors;
}
async function analyse(page: Page): Promise<void> {
  await room(page, "Sort");
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await page.getByRole("button", { name: /^Analyse \d+$/ }).click();
  await expect(page.getByText(/parts, 1 without a part/)).toBeVisible({ timeout: 90_000 });
}
/** The loudest that is heard in the next second. */
const loud = (page: Page) => page.evaluate(async () => {
  const tap = (window as unknown as { tap: AnalyserNode }).tap;
  const v = new Float32Array(tap.fftSize);
  let m = 0;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 100));
    tap.getFloatTimeDomainData(v);
    for (const x of v) m = Math.max(m, Math.abs(x));
  }
  return m;
});
const CAT = "st.s.categories[st.view.lead]";

test("the splicer goes on sounding whatever is moved in it, and joins by Magic crossfade", async ({ page }) => {
  const errors = await open(page, { few: true });
  await analyse(page);
  await page.getByRole("button", { name: "Make a lead" }).click();
  // No fader and no lane for a track that is not there.
  await expect(page.getByRole("group", { name: "Backing", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("backing")).toHaveCount(0);
  await page.getByRole("button", { name: "Render lead" }).click();
  await expect(page.getByRole("button", { name: "Render lead" })).toHaveCount(0, { timeout: 60_000 });
  const box = (await page.getByTestId("lead").boundingBox())!;
  const drag = async (x: number, y: number, dx: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  };
  await page.mouse.dblclick(box.x + box.width * 0.35, box.y + 120);
  await page.mouse.dblclick(box.x + box.width * 0.6, box.y + 120);
  const x = async (i: number) => box.x + (await st<number>(page, `${CAT}.marks[${i}] / st.plan(st.category(st.view.lead)).length`)) * box.width;
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window as any).klSound.seek(24_000));
  await page.keyboard.press("Space");
  expect(await loud(page)).toBeGreaterThan(0.02);
  // The line, while it sounds; then the view, both ways and closer in.
  await drag(await x(0), box.y + 200, 60);
  expect(await loud(page)).toBeGreaterThan(0.02);
  const steps = await st<number>(page, "st.history.steps.length");
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -20);
  await page.keyboard.up("Control");
  for (const [a, b] of [[30, 0], [0, 30], [-60, 0], [0, -30]] as const) await page.mouse.wheel(a, b);
  expect(await loud(page)).toBeGreaterThan(0.02);
  expect(await st(page, "st.history.steps.length")).toBe(steps);
  expect(await st(page, "Object.keys(" + CAT + ".gains ?? {}).length")).toBe(0);
  await page.getByRole("button", { name: "Fit" }).click();
  // The backing track, added and dragged while it sounds: only it moves.
  await page.getByRole("button", { name: "Add backing track" }).click();
  await expect(page.getByTestId("backing")).toBeVisible();
  await expect(page.getByRole("group", { name: "Backing", exact: true })).toBeVisible();
  // The keys still mean what they did, also from the field with its place.
  await page.keyboard.press("Space");
  expect(await st(page, "sound.playing")).toBe(false);
  await page.getByLabel("Starts at, s").click();
  await page.keyboard.press("Space");
  expect(await st(page, "sound.playing")).toBe(true);
  const marks = await st(page, `${CAT}.marks`);
  const starts = await st(page, "st.s.parts.map((p) => p.notes[0].start)");
  const under = (await page.getByTestId("backing").boundingBox())!;
  await drag(under.x + 500, under.y + 20, 90);
  await drag(under.x + 500, under.y + 20, -40);
  expect(await loud(page)).toBeGreaterThan(0.02);
  expect(await st(page, "sound.playing")).toBe(true);
  expect(await st(page, `${CAT}.marks`)).toEqual(marks);
  expect(await st(page, "st.s.parts.map((p) => p.notes[0].start)")).toEqual(starts);
  await page.keyboard.press("Space");

  // Another take after the first line, joined by a Magic crossfade.
  const low = (await page.getByTestId("lead").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + 120);
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Escape");
  if (await page.getByRole("button", { name: "Render lead" }).count()) {
    await page.getByRole("button", { name: "Render lead" }).click();
    await expect(page.getByRole("button", { name: "Render lead" })).toHaveCount(0, { timeout: 60_000 });
  }
  await page.mouse.click(await x(0), low.y + 200);
  await page.getByRole("button", { name: /^✦ Magic crossfade/ }).click();
  // In a rest there is no note to join on: it says so, and nothing changes.
  await expect(page.locator(".refused")).toContainText("There is no steady low note here", { timeout: 30_000 });
  expect(await st<number>(page, `Object.keys(${CAT}.magic ?? {}).length`)).toBe(0);
  // The other line, moved into the middle of a note.
  const at = (n: number) => st<number>(page, `${n} / st.plan(st.category(st.view.lead)).length`);
  const [from, to] = [await x(1), box.x + (await at(662_400 + 13_000)) * box.width];
  await page.keyboard.down("Control");
  await drag(from, low.y + 200, to - from);
  await page.keyboard.up("Control");
  await page.mouse.click(await x(1), low.y + 200);
  await page.getByRole("button", { name: /^✦ Magic crossfade/ }).click();
  await expect(page.getByTestId("magic")).toContainText("alike", { timeout: 30_000 });
  await shot(page, "splicer-magic");
  expect(await st<number>(page, `Object.keys(${CAT}.magic).length`)).toBe(1);
  await page.keyboard.press("Space");
  expect(await loud(page)).toBeGreaterThan(0.02);
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "10 ms", exact: true }).click();
  expect(await st<number>(page, `Object.keys(${CAT}.magic ?? {}).length`)).toBe(0);
  expect(errors).toEqual([]);
});

test("leads have their own chains and send where they are told, and a stem is heard and named before it is written", async ({ page }) => {
  const errors = await open(page, { few: true });
  await analyse(page);
  // A lead of two takes: the second half is another player.
  await page.getByRole("button", { name: "Make a lead" }).click();
  const box = (await page.getByTestId("lead").boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * 0.5, box.y + 120);
  await page.mouse.click(box.x + box.width * 0.7, box.y + 120);
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await room(page, "Chain");
  await page.getByRole("button", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("switch", { name: /Match lead for/ })).toHaveCount(0);
  const [tune, chords] = await st<string[]>(page, "st.sorted.categories.map((c) => c.id)");
  const lead = page.getByRole("article").nth(1);
  await lead.getByRole("checkbox", { name: /^Chords/ }).first().click();
  expect(await st(page, `st.s.categories["${chords}"].key`)).toBe(tune);
  await lead.getByRole("switch", { name: /^Quantize/ }).click();
  await shot(page, "chain-leads");
  await page.getByRole("button", { name: "Summed parts" }).click();
  await expect(page.getByRole("article").nth(2).getByLabel("Side-chain from")).toHaveValue(tune!);
  await expect(page.getByRole("article").nth(1).getByRole("switch", { name: /^Quantize/ })).toHaveAttribute("aria-checked", "true");

  await room(page, "Export");
  for (const t of [1, 2, 3, 4, 5, 6]) {
    const b = page.getByRole("checkbox", { name: new RegExp(`^Tune.*tier ${t}`) });
    if (await b.count()) await b.click();
  }
  await expect(page.getByText("only what its lead does not use is summed")).toBeVisible();
  // The files the lead is made of are silent exactly where it uses them.
  const name = page.getByLabel(/^Name of/).first();
  await name.fill("Choir: take/one");
  await name.press("Enter");
  // Nothing left of a name, or nothing typed: it is called as before, and that is no step.
  const steps = await st<number>(page, "st.history.steps.length");
  await name.fill("???");
  await name.press("Enter");
  await expect(name).toHaveValue("Choir take one");
  expect(await st<number>(page, "st.history.steps.length")).toBe(steps);
  await page.getByRole("button", { name: "Make preview" }).click();
  await expect(page.getByTestId("previewed")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: /^Play/ }).click();
  expect(await loud(page)).toBeGreaterThan(0.01);
  await page.getByRole("button", { name: /^Stop/ }).click();
  await shot(page, "export-preview");
  await page.getByRole("button", { name: "Export", exact: true }).last().click();
  await expect(page.getByText(/1 stem written/)).toBeVisible({ timeout: 60_000 });
  const files = await page.evaluate(stems);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^Choir.*one\.wav$/);
  // What was heard is what was written, sample for sample.
  const worst = await page.evaluate(async (n) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Stems");
    const v = new DataView(await (await (await dir.getFileHandle(n)).getFile()).arrayBuffer());
    const b = (window as any).klStore.previews[0].buffer as AudioBuffer;
    const ch = v.getUint16(22, true);
    const frames = v.getUint32(40, true) / 3 / ch;
    if (frames !== b.length || ch !== b.numberOfChannels) return [frames, b.length, ch, b.numberOfChannels];
    let m = 0;
    for (let c = 0; c < ch; c++) {
      const x = b.getChannelData(c);
      for (let i = 0; i < frames; i++) m = Math.max(m, Math.abs(((v.getInt8(44 + 3 * (i * ch + c) + 2) << 16) | v.getUint16(44 + 3 * (i * ch + c), true)) / 8_388_608 - x[i]!));
    }
    return m;
  }, files[0]!);
  expect(worst).toBeLessThan(2 ** -22);
  // Promotion off: the numbers are out of date and say so.
  await page.getByRole("checkbox", { name: "Cut what the lead uses from its part" }).click();
  await expect(page.getByText("Out of date: something changed since")).toBeVisible();
  expect(errors).toEqual([]);
});

/** Whatever can be pressed, moved or read on the page and has no card. */
const bare = (page: Page) => page.evaluate(() => {
  const seen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  const words = [...document.querySelectorAll("#root *, body > div *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
  const press = [...document.querySelectorAll("button, input, select, canvas, [role=slider], [role=checkbox], [role=option]")];
  return [...new Set([...words, ...press])].filter((el) => seen(el) && !el.closest("[data-guide], .toast, .guidebar, .card, .opening, option")).map((el) => el.outerHTML.slice(0, 160));
});

test("the Guide has a card for everything in every room, answers questions and lists the keys", async ({ page }) => {
  const errors = await open(page, { few: true });
  const none = async (where: string) => expect(await bare(page), where).toEqual([]);
  await none("Songs");
  await page.getByRole("button", { name: "Edit the notes of Tune" }).click();
  await none("Notes");
  await analyse(page);
  await none("Sort");
  await page.getByRole("listbox", { name: "Recordings" }).getByRole("option").first().click();
  await none("Sort, one chosen");
  await page.getByRole("button", { name: "Make a lead" }).click();
  await page.getByRole("button", { name: "Add backing track" }).click();
  await expect(page.getByTestId("backing")).toBeVisible();
  await page.evaluate(() => (window as any).klSound.seek(200_000));
  await page.keyboard.press("m");
  await none("Splicer");
  const h = page.getByTestId("card");
  await page.keyboard.press("h");
  await page.getByRole("button", { name: "Remove line" }).hover();
  await expect(h).toHaveAttribute("data-key", "splice-remove");
  await page.getByTestId("backing").hover();
  await expect(h).toHaveAttribute("data-key", "back-lane");
  await shot(page, "guide-card");
  // A press goes through to what is pointed at, and Shift+H opens the answer that goes deeper.
  await page.keyboard.press("Shift+H");
  await expect(page.getByRole("dialog", { name: "Help and FAQ" })).toBeVisible();
  await expect(page.getByLabel("Search help")).toHaveValue("");
  await page.getByLabel("Search help").fill("gate");
  await expect(page.getByRole("dialog", { name: "Help and FAQ" }).getByRole("status").first()).toContainText(/\d+ answers? and \d+ cards?/);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("article")).toContainText(/gate/i);
  await shot(page, "guide-faq");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Help and FAQ" })).toHaveCount(0);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "All keys" })).toBeVisible();
  await shot(page, "guide-keys");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await room(page, "Chain");
  await none("Chain");
  const n = await page.getByRole("article").first().getByRole("button").count();
  for (let i = 0; i < n; i++) {
    await page.getByRole("article").first().getByRole("button").nth(i).click();
    await none(`Chain, step ${i + 1}`);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Leads", exact: true }).click();
  await none("Chain, leads");
  await room(page, "Export");
  await page.getByRole("checkbox", { name: /tier 1/ }).first().click();
  await page.getByRole("button", { name: "Stereo" }).click();
  await none("Export");
  expect(errors).toEqual([]);
});
