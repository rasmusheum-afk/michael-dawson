// What an independent check of the first revision found, kept from coming back.
import { expect, test, type Page } from "@playwright/test";
import { band } from "./band.ts";

const st = <T,>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const st = window.klStore, sound = window.klSound; return ${f}; })()`) as Promise<T>;
const room = (page: Page, name: string) => page.getByRole("navigation", { name: "Rooms" }).getByRole("button", { name }).click();
const steps = (page: Page) => st<number>(page, "st.history.steps.length");

async function open(page: Page, o: Parameters<typeof band>[0] = {}): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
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
async function pull(page: Page, x: number, y: number, dx: number, dy = 0, last?: () => Promise<void>): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await last?.();
  await page.mouse.up();
}

test("chords and MIDI by pointer and keys, one step at a time", async ({ page }) => {
  const errors = await open(page, { few: true });
  const chords = () => st<(string | number)[][]>(page, "st.s.songs[0].chords.map((c) => [c.symbol, c.start / 28800, c.length / 28800])");
  const lane = page.getByRole("group", { name: "Chords", exact: true });
  await page.getByRole("button", { name: "Type chords at the playhead" }).click();
  await page.keyboard.type("C Am X9 G7");
  await page.keyboard.press("Enter");
  // A typo loses nothing.
  await expect(page.getByLabel("Chords", { exact: true }).locator("input")).toHaveValue("C Am X9 G7");
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("F");
  await page.keyboard.press("Enter");
  expect(await chords()).toEqual([["C", 0, 4], ["Am", 4, 4], ["F", 8, 4], ["G7", 12, 4]]);
  await expect(lane.getByRole("button", { name: /^C,/ })).toBeFocused();
  // Arrows over a neighbour and back leave it whole, in one step.
  const before = await steps(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  expect(await chords()).toEqual([["C", 0, 4], ["Am", 4, 4], ["F", 8, 4], ["G7", 12, 4]]);
  expect(await steps(page)).toBe(before + 1);
  // Dragged by its middle; and, with Escape, not.
  const g = (await lane.getByRole("button", { name: /^G7,/ }).boundingBox())!;
  const beat = g.width / 4;
  await pull(page, g.x + g.width / 2, g.y + 8, 4 * beat, 0, () => page.keyboard.press("Escape"));
  expect((await chords())[3]).toEqual(["G7", 12, 4]);
  await pull(page, g.x + g.width / 2, g.y + 8, 4 * beat);
  expect((await chords())[3]).toEqual(["G7", 16, 4]);

  // A dragged part is what the arrows go on with; only it with Shift, as a step of its own.
  const starts = () => st<number[]>(page, "st.s.parts.map((p) => p.notes[0].start / 28800)");
  const was = await starts();
  const box = (await page.getByTestId("lanes").boundingBox())!;
  await pull(page, box.x + 300, box.y + 85, 4 * beat, 0, () => page.keyboard.press("Escape"));
  expect(await starts()).toEqual(was);
  await pull(page, box.x + 300, box.y + 85, 4 * beat + 2);
  expect(await starts()).toEqual(was.map((x) => x + 4));
  const n = await steps(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  expect(await starts()).toEqual(was.map((x, i) => x + (i === 1 ? 6 : 5)));
  expect(await steps(page)).toBe(n + 2);

  // A field left as it was changes nothing, and a refused one shows what is.
  const s = await steps(page);
  await page.getByLabel("Tempo").fill("97.13");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  expect(await steps(page)).toBe(s + 1);
  await page.getByLabel("Tempo").click();
  await page.keyboard.press("Tab");
  expect(await steps(page)).toBe(s + 1);
  expect(errors).toEqual([]);
});

test("an undone tempo brings the sorting back without reading again", async ({ page }) => {
  const errors = await open(page, { few: true, bits: true });
  await analyse(page);
  const sorted = () => st(page, "st.sorted.categories.map((c) => [c.name, c.files.map((f) => f.id)])");
  const was = await sorted();
  // Adding places from the list of what needs a look, without losing it from under the pointer.
  await page.getByRole("button", { name: /To check/ }).click();
  const row = page.getByRole("option").filter({ hasText: "drum loop.wav" });
  await row.click();
  const places = page.getByRole("group", { name: "Places" });
  await places.getByRole("button", { name: "Bar 6.1" }).click();
  await expect.poll(() => st(page, "st.task")).toBe(null);
  await places.getByRole("button", { name: "Bar 2.1" }).click({ modifiers: ["Shift"] });
  await expect(row).toContainText("×2");
  await expect(places.getByRole("button", { name: "Bar 2.1" })).toBeFocused();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await room(page, "Songs");
  await page.getByLabel("Tempo").fill("80");
  await page.keyboard.press("Enter");
  await room(page, "Sort");
  await page.getByRole("button", { name: /^Analyse \d+$/ }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length"), { timeout: 60_000 }).toBe(0);
  expect(await sorted()).not.toEqual(was);
  await page.keyboard.press("Control+z");
  expect(await st(page, "st.waiting().length")).toBe(0);
  expect(await sorted()).toEqual(was);
  expect(errors).toEqual([]);
});

test("a lead goes round its last stretch, and undo takes the newest change", async ({ page }) => {
  const errors = await open(page, { few: true });
  await analyse(page);
  await page.getByRole("button", { name: "Make a lead" }).click();
  const cat = "st.s.categories[st.view.lead]";
  const box = (await page.getByTestId("lead").boundingBox())!;
  const [w, h] = [box.width, box.height];
  const length = await st<number>(page, "st.plan(st.category(st.view.lead)).length");
  await expect.poll(() => st<boolean>(page, "document.querySelector('[data-testid=gain]').textContent.includes('matched')")).toBe(true);
  await page.mouse.dblclick(box.x + w * 0.95, box.y + 120);
  // Dragged past the end, the line stays.
  const [a] = await st<number[]>(page, `${cat}.marks`);
  const x = box.x + (a! / length) * w;
  await pull(page, x, box.y + 120, w * 0.2);
  expect(await st(page, `${cat}.marks`)).toEqual([a]);
  await pull(page, x, box.y + 120, -80, 0, () => page.keyboard.press("Escape"));
  expect(await st(page, `${cat}.marks`)).toEqual([a]);
  await expect(page.getByTestId("lead")).toBeVisible();
  // Its crossfade by keys.
  await page.keyboard.press(".");
  await page.keyboard.press(".");
  expect(await st(page, `${cat}.fades[${a}]`)).toBe(3 * 480);
  // Round the end of the song.
  await page.mouse.click(box.x + w * 0.98, box.y + 120);
  await page.evaluate((at) => (window as any).klSound.seek(at), length - 20_000);
  await page.keyboard.press("Space");
  await page.waitForTimeout(1500);
  expect(await st(page, "sound.playing")).toBe(true);
  expect(await st<number>(page, "sound.now()")).toBeGreaterThanOrEqual(a!);
  await page.keyboard.press("Space");
  // Undone before the fingers rest: the gain goes, not what was done before it.
  await page.mouse.move(box.x + w * 0.98, box.y + 120);
  const n = await steps(page);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 7);
  await page.mouse.wheel(0, 7);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(400);
  expect(await steps(page)).toBe(n);
  // A dial held still is one step; two drags are two.
  const dial = (await page.getByRole("group", { name: "Lead", exact: true }).getByRole("slider", { name: "Mid" }).boundingBox())!;
  await pull(page, dial.x + 15, dial.y + 15, 0, -20, async () => {
    await page.waitForTimeout(1300);
    await page.mouse.move(dial.x + 15, dial.y - 30, { steps: 3 });
  });
  expect(await steps(page)).toBe(n + 1);
  await pull(page, dial.x + 15, dial.y + 15, 0, -10);
  expect(await steps(page)).toBe(n + 2);
  // Right on the line, a double-click at its foot takes it away.
  await page.mouse.dblclick(x, box.y + h - 14);
  expect(await st(page, `${cat}.marks`)).toEqual([]);
  expect(errors).toEqual([]);
});
