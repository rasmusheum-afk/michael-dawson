// The first major revision, by pointer and keys (docs/king-ledley/spec.md).
import { expect, test, type Page } from "@playwright/test";
import { band, stem, stems } from "./band.ts";

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve());
const rooms = (page: Page) => page.getByRole("navigation", { name: "Rooms" });
const st = <T,>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const st = window.klStore, sound = window.klSound; return ${f}; })()`) as Promise<T>;

async function open(page: Page, o: Parameters<typeof band>[0] = {}): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "King Ledley" })).toBeVisible();
  await page.evaluate(band, o);
  await page.getByRole("button", { name: "Add MIDI" }).click();
  await expect(page.getByRole("button", { name: "Edit the notes of Drums" })).toBeVisible();
  await page.waitForTimeout(2100);
  return errors;
}
async function analyse(page: Page): Promise<void> {
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await page.getByRole("button", { name: /^Analyse \d+$/ }).click();
  await expect(page.getByText(/parts, 1 without a part/)).toBeVisible({ timeout: 90_000 });
}

test("a recording of some of the notes goes where it fits, once or copied", async ({ page }) => {
  const errors = await open(page, { few: true, bits: true });
  await analyse(page);
  const of = <T,>(name: string, f: string) => st<T>(page, `(() => { const id = st.s.files.find((f) => f.name === "${name}").id, a = st.analyses.get(id); return ${f}; })()`);
  // The tune's fifth bar starts at 9.6 s.
  expect(Math.abs((await of<number>("tune bit.wav", "st.startOf(a)")) / 48_000 - 9.6)).toBeLessThan(0.05);
  expect(await of("tune bit.wav", "a.places.length")).toBe(1);
  expect(await of<number>("drum loop.wav", "a.places.length")).toBeGreaterThanOrEqual(7);
  // The loop, and two made-up singers, who pass for machines.
  await expect(page.getByRole("button", { name: /To check/ })).toContainText("3");
  await page.getByRole("button", { name: /To check/ }).click();
  const row = page.getByRole("option").filter({ hasText: "drum loop.wav" });
  await expect(row.getByRole("img", { name: "To check: Several places" })).toBeVisible();
  await row.click();
  const places = page.getByRole("group", { name: "Places" });
  await shot(page, "places");
  await places.getByRole("button", { name: "Bar 6.1" }).click();
  await expect.poll(() => of<number>("drum loop.wav", "Math.round(st.startOf(a) / 4800)")).toBe(120);
  // Checked by choosing: it is no longer listed there, and is found in its category.
  await page.getByRole("button", { name: /Drums/ }).first().click();
  await row.click();
  await places.getByRole("button", { name: "Bar 2.1" }).click({ modifiers: ["Shift"] });
  await expect(row).toContainText("×2");
  expect(await of<number>("drum loop.wav", "Math.round(a.copies[0] / 4800)")).toBe(96);
  expect(await of<number>("drum loop.wav", "a.reads.filter((v, i) => i % 6 === 1 && v === 1).length")).toBeGreaterThan(20);
  await places.getByRole("button", { name: /^Copy to/ }).click();
  await expect(row).toContainText(/×[78]/);
  await shot(page, "places-all");
  await page.keyboard.press("Control+z");
  await expect(row).toContainText("×2");
  expect(await st(page, "st.waiting().length")).toBe(0);
  expect(errors).toEqual([]);
});

test("a song has its own time, and its MIDI moves with everything on it", async ({ page }) => {
  const errors = await open(page, { few: true });
  const song = <T,>(k: string) => st<T>(page, `st.s.songs[0].${k}`);
  const starts = () => st<number[]>(page, "st.s.parts.map((p) => p.notes[0].start)");
  // Chords typed, read, retyped, dragged and removed.
  await page.getByRole("button", { name: /^Type chords, such/ }).click();
  await page.keyboard.type("Am7 | F G7");
  await page.keyboard.press("Enter");
  expect(await st(page, "st.s.songs[0].chords.map((c) => [c.symbol, c.start / 28800, c.length / 28800])")).toEqual([["Am7", 0, 4], ["F", 4, 4], ["G7", 8, 4]]);
  const lane = page.getByRole("group", { name: "Chords", exact: true });
  await lane.getByRole("button", { name: /^F,/ }).dblclick();
  await page.keyboard.type("Hm");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/is not a chord this lane reads/)).toBeVisible();
  await expect(lane.locator("input")).toHaveValue("Hm");
  await page.keyboard.press("Escape");
  const f = (await lane.getByRole("button", { name: /^F,/ }).boundingBox())!;
  await page.mouse.move(f.x + f.width - 2, f.y + 10);
  await page.mouse.down();
  await page.mouse.move(f.x + f.width / 2 + 2, f.y + 10, { steps: 4 });
  await page.mouse.up();
  expect(await st(page, "st.s.songs[0].chords[1].length / 28800")).toBe(2);
  await lane.getByRole("button", { name: /^G7,/ }).focus();
  await page.keyboard.press("Delete");
  expect(await song("chords.length")).toBe(2);
  await page.getByLabel("Read the chords from").selectOption({ label: "Chords" });
  expect(await song<number>("chords.length")).toBeGreaterThan(5);

  await page.getByLabel("Key", { exact: true }).fill("am");
  await page.keyboard.press("Enter");
  expect(await song("key")).toBe("A minor");
  await page.getByLabel("Swing").fill("60");
  await page.keyboard.press("Enter");
  expect(await song("swing")).toBe(0.6);
  await page.getByLabel("Signature").fill("3/4");
  await page.keyboard.press("Enter");
  expect(await song("perBar")).toBe(3);
  await page.keyboard.press("Control+z");
  expect(await song("perBar")).toBe(4);
  await page.getByLabel("Tempo").fill("50");
  await page.keyboard.press("Enter");
  expect(await song("beats[1]")).toBe(57_600);
  await page.keyboard.press("Control+z");
  await page.getByRole("button", { name: "Time", exact: true }).click();
  await shot(page, "songs-time");
  await page.getByRole("button", { name: "Bars", exact: true }).click();

  // The whole file by a drag, one part by Shift, both undone.
  const was = await starts();
  const box = (await page.getByTestId("lanes").boundingBox())!;
  const end = await st<number>(page, "st.s.parts.flatMap((p) => p.notes).reduce((m, n) => Math.max(m, n.start + n.length), 0) + 4 * st.s.rate");
  const drag = async (beats: number) => {
    await page.mouse.move(box.x + 400, box.y + 25);
    await page.mouse.down();
    await page.mouse.move(box.x + 400 + (beats * 28_800 * box.width) / end + 3, box.y + 25, { steps: 5 });
    await page.mouse.up();
  };
  await drag(4);
  expect(await starts()).toEqual(was.map((x) => x + 4 * 28_800));
  await page.keyboard.down("Shift");
  await drag(2);
  await page.keyboard.up("Shift");
  expect(await starts()).toEqual(was.map((x, i) => x + (i ? 4 : 6) * 28_800));
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect(await starts()).toEqual(was);

  // Recordings follow the MIDI without being read again.
  await analyse(page);
  const vox = "st.startOf(st.analyses.get(st.sorted.categories[0].files[0].id))";
  const at = await st<number>(page, vox);
  await rooms(page).getByRole("button", { name: "Songs" }).click();
  await page.getByRole("button", { name: "Edit the notes of Tune" }).click();
  await page.getByLabel("Track starts at, s").fill("3");
  await page.keyboard.press("Enter");
  expect(await st<number>(page, vox)).toBe(at + 3 * 48_000 - was[0]!);
  expect(await st(page, "st.waiting().length")).toBe(0);
  await shot(page, "songs-moved");
  expect(errors).toEqual([]);
});

test("a lead is spliced, highlighted, matched and listened to over a backing track", async ({ page }) => {
  const errors = await open(page);
  await analyse(page);
  await page.getByRole("button", { name: "Make a lead" }).click();
  await page.getByRole("button", { name: "Render lead" }).click();
  await expect(page.getByRole("button", { name: "Render lead" })).toHaveCount(0, { timeout: 60_000 });
  const cat = "st.s.categories[st.view.lead]";
  const lead = page.getByTestId("lead");
  await page.getByRole("button", { name: "Add backing track" }).click();
  await expect(page.getByLabel("Starts at, s")).toBeVisible();
  const box = (await lead.boundingBox())!;
  const [w, h] = [box.width, box.height];
  const px = (x: number, y: number) => [box.x + w * x, box.y + y] as const;
  const drag = async (a: readonly [number, number], dx: number, dy: number) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move(a[0] + dx, a[1] + dy, { steps: 6 });
    await page.mouse.up();
  };
  // Two lines by double-clicks, a third by M and away again.
  await page.mouse.dblclick(...px(0.3, 120));
  await page.mouse.dblclick(...px(0.6, 120));
  expect(await st(page, `${cat}.marks.length`)).toBe(2);
  // A click highlights the middle stretch, and another take goes there only.
  await page.mouse.click(...px(0.45, 120));
  await page.keyboard.press("Alt+ArrowDown");
  const [a, b] = await st<number[]>(page, `${cat}.marks`);
  expect(await st(page, `Object.keys(${cat}.takes)`)).toEqual([String(a)]);
  // Two at once with Shift.
  await page.mouse.click(...px(0.8, 120), { modifiers: [] });
  await page.keyboard.down("Shift");
  await page.mouse.click(...px(0.1, 120));
  await page.keyboard.up("Shift");
  await expect(page.getByText("2 stretches highlighted")).toBeVisible();
  await page.keyboard.press("Alt+ArrowDown");
  expect(await st(page, `Object.keys(${cat}.takes).length`)).toBe(3);
  // The pill, two fingers, and keys.
  await page.mouse.click(...px(0.45, 120));
  const mid = (a! / (await st<number>(page, "st.plan(st.sorted.categories[0]).length"))) * w;
  await page.waitForTimeout(300);
  await drag([box.x + mid + 28, box.y + h - 17], 0, -25);
  expect(await st(page, `${cat}.gains[${a}]`)).toBeCloseTo(3, 1);
  const steps = await st<number>(page, "st.history.steps.length");
  await page.keyboard.press("Space");
  await page.mouse.move(...px(0.45, 120));
  // Without Shift two fingers only move the view.
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 7);
  await page.waitForTimeout(400);
  expect(await st(page, "st.history.steps.length")).toBe(steps);
  await page.keyboard.down("Shift");
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 7);
  await page.keyboard.up("Shift");
  await expect.poll(() => st(page, "st.history.steps.length")).toBe(steps + 1);
  expect(await st(page, "sound.playing")).toBe(true);
  expect(Math.abs((await st<number>(page, `${cat}.gains[${a}]`)) - 3)).toBeGreaterThan(1);
  await shot(page, "lead-window");
  await page.keyboard.press("0");
  expect(await st(page, `${cat}.gains[${a}]`)).toBe(0);
  // It goes round the highlighted stretch: started there, it never leaves it.
  expect(await st<number>(page, "sound.now()")).toBeGreaterThanOrEqual(a!);
  await page.evaluate(([x]) => (window as any).klSound.seek(x! - 12_000), [b]);
  await page.waitForTimeout(700);
  expect(await st<number>(page, "sound.now()")).toBeLessThan(b!);
  await page.keyboard.press("Space");
  // A longer crossfade at the first line's foot, and the line dragged with everything on it.
  await drag([box.x + mid, box.y + h - 14], 20, 0);
  const fade = await st<number>(page, `${cat}.fades[${a}]`);
  expect(fade).toBeGreaterThan(20_000);
  await drag([box.x + mid, box.y + 200], 40, 0);
  const now = await st<number>(page, `${cat}.marks[0]`);
  expect(now).toBeGreaterThan(a!);
  expect(await st(page, `${cat}.fades[${now}]`)).toBe(fade);
  expect(await st(page, `Object.keys(${cat}.takes).includes("${now}")`)).toBe(true);
  // The takes are matched: with their gains, every stretch is equally loud.
  await expect(page.getByTestId("gain")).toContainText("matched");
  // The track's own lane, the faders and their dials.
  const under = (await page.getByTestId("backing").boundingBox())!;
  await drag([under.x + under.width / 2, under.y + 20], 60, 0);
  expect(await st<number>(page, "st.s.songs[0].backing.at")).toBeGreaterThan(10_000);
  await page.getByRole("slider", { name: "Backing level" }).fill("-12");
  const dial = page.getByRole("group", { name: "Lead", exact: true }).getByRole("slider", { name: "High" });
  await dial.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  expect(await st(page, "st.s.songs[0].mix")).toMatchObject({ backing: { level: -12 }, lead: { high: 2 } });
  await shot(page, "lead-mixer");
  // Reloaded, the track is read again from where it was.
  await page.reload();
  await page.waitForTimeout(2100);
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Open splicer" }).click();
  await expect(page.getByRole("group", { name: "Backing", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("each song has its boxes, and files are panned by how many and how far", async ({ page }) => {
  const errors = await open(page);
  await page.getByLabel("New song's name").fill("Second");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add MIDI" }).first().click();
  await expect.poll(() => st(page, "st.s.parts.length")).toBe(6);
  // Told apart by hand: the songs are the same.
  await page.getByRole("button", { name: "Night train" }).click();
  await analyse(page);
  await page.getByRole("listbox", { name: "Recordings" }).getByRole("option").nth(2).click();
  await page.keyboard.press("Shift+ArrowDown");
  await page.getByLabel("Move to part").selectOption(await st<string>(page, "st.s.parts[3].id"));
  await page.getByRole("button", { name: "Analyse 2", exact: true }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length")).toBe(0);

  await rooms(page).getByRole("button", { name: "Export" }).click();
  const song = page.getByRole("group", { name: "Song" });
  await song.getByRole("button", { name: "Night train" }).click();
  const rows = page.locator(".matrix tbody tr");
  const n = await rows.count();
  await page.getByRole("checkbox", { name: /^Drums.*tier 1/ }).click();
  await page.getByRole("checkbox", { name: /^Tune.*tier 1/ }).click();
  await expect(page.getByText("All ticked boxes together become one stem.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Stems to write" }).getByRole("listitem")).toHaveCount(1);
  await song.getByRole("button", { name: "Second" }).click();
  expect(await rows.count()).toBeLessThan(n);
  await expect(page.locator(".matrix").getByRole("checkbox", { checked: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: /tier 1/ }).first().click();
  // Stereo: the two dials, and what they do.
  await page.getByRole("button", { name: "Stereo" }).click();
  await page.getByRole("slider", { name: "Panned" }).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("PageUp");
  expect(await st(page, "st.s.out.share")).toBe(100);
  const wide = page.getByRole("slider", { name: "Variation" });
  const at = (await wide.boundingBox())!;
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 120, { steps: 5 });
  await page.mouse.up();
  expect(await st(page, "st.s.out.power")).toBe(0.01);
  await expect(page.getByText("Hard left, middle and right.")).toBeVisible();
  await song.getByRole("button", { name: "Night train" }).click();
  await shot(page, "export-songs");
  await page.getByRole("button", { name: "Export all songs" }).click();
  await expect(page.getByText(/2 stems written/)).toBeVisible({ timeout: 90_000 });
  const files = await page.evaluate(stems);
  expect(files.map((f) => f.split(" - ")[0]).sort()).toEqual(["Night train", "Second"]);
  // One file, hard to one side.
  const r = await page.evaluate(stem, files.find((f) => f.startsWith("Second"))!);
  expect(Math.min(...r.rms) / Math.max(...r.rms)).toBeLessThan(0.1);
  expect(errors).toEqual([]);
});
