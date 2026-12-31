// What the first interface check found, each held by pointer and keys (docs/king-ledley/spec.md).
import { expect, test, type Page } from "@playwright/test";
import { band, stems } from "./band.ts";

const rooms = (page: Page) => page.getByRole("navigation", { name: "Rooms" });

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "King Ledley" })).toBeVisible();
  await page.evaluate(band, {});
  await page.getByRole("button", { name: "Add MIDI" }).click();
  await expect(page.getByRole("button", { name: "Edit the notes of Drums" })).toBeVisible();
  return errors;
}

const st = <T,>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const st = window.klStore, sound = window.klSound; return ${f}; })()`) as Promise<T>;

test("a typed number, an undo in a field and a reload lose nothing", async ({ page }) => {
  const errors = await open(page);
  await page.waitForTimeout(2100);
  await page.getByRole("button", { name: "Edit the notes of Tune" }).click();
  const roll = page.getByTestId("roll");
  await roll.focus();
  await page.keyboard.press("Control+ArrowRight");
  await page.getByLabel("Cents").fill("22");
  // Straight from the field to a drag on the second note.
  const box = (await roll.boundingBox())!;
  const n = await st<{ start: number; length: number; key: number; end: number; lo: number; hi: number }>(page, "(() => { const s = st.s, k = s.parts[0].notes.map((n) => n.key); return { ...s.parts[0].notes[1], end: s.parts.flatMap((p) => p.notes).reduce((m, n) => Math.max(m, n.start + n.length), 0) + 4 * s.rate, lo: Math.min(...k), hi: Math.max(...k) }; })()");
  const [x, y] = [box.x + ((n.start + n.length / 2) / n.end) * box.width, box.y + box.height / 2 - (n.key - (n.lo + n.hi) / 2) * 13];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 26, { steps: 4 });
  await page.mouse.up();
  expect(await st(page, "st.s.parts[0].notes[0].fine")).toBe(22);
  expect(await st(page, "st.s.parts[0].notes[1].key")).toBe(n.key + 2);

  // Escape puts a typed number back.
  await page.getByLabel("Cents").fill("5");
  await page.keyboard.press("Escape");
  await roll.focus();
  expect(await st(page, "st.s.parts[0].notes[1].fine")).not.toBe(5);

  await page.getByLabel("New song's name").fill("Second");
  await page.keyboard.press("Enter");
  expect(await st(page, "st.s.songs.length")).toBe(2);
  await page.keyboard.press("Control+z");
  expect(await st(page, "st.s.songs.length")).toBe(1);

  // Closed right after an edit.
  await rooms(page).getByRole("button", { name: "Chain" }).click();
  await page.getByRole("switch", { name: "Noise editor for all" }).click();
  await page.reload();
  await expect.poll(() => st(page, "st.s.songs.length")).toBe(1);
  expect(await st(page, "st.s.chain.noise.on")).toBe(false);
  expect(errors).toEqual([]);
});

test("keys do one thing each in Sort and Lead", async ({ page }) => {
  const errors = await open(page);
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await page.getByRole("button", { name: "Analyse 24" }).click();
  await expect(page.getByText(/parts, 1 without a part/)).toBeVisible({ timeout: 90_000 });
  const table = page.getByRole("listbox", { name: "Recordings" });
  const names = () => st<string[]>(page, "st.sorted.categories.map((c) => c.files.map((f) => f.id).sort().join())");

  // A stretch chosen with Shift grows and shrinks.
  await table.getByRole("option").nth(1).click();
  for (const k of ["ArrowDown", "ArrowDown", "ArrowUp"]) await page.keyboard.press(`Shift+${k}`);
  expect(await st(page, "st.view.picked.size")).toBe(2);

  // Moved, read there, and undone: back where it was, without reading it again.
  const was = await names();
  await table.getByRole("option").first().click();
  await page.getByLabel("Move to part").selectOption({ label: "Chords" });
  await page.getByRole("button", { name: "Analyse 1", exact: true }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length")).toBe(0);
  expect(await names()).not.toEqual(was);
  await table.focus();
  await page.keyboard.press("Control+z");
  expect(await names()).toEqual(was);
  expect(await st(page, "st.waiting().length")).toBe(0);

  // After a restart the folder is found by itself.
  await page.reload();
  await page.waitForTimeout(2100);
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await table.getByRole("option").nth(3).dblclick();
  await expect.poll(() => st(page, "sound.playing")).toBe(true);
  await page.keyboard.press("Space");

  // Space plays the lead, and stops it.
  await page.getByRole("button", { name: "Make a lead" }).click();
  await expect(page.locator("main")).toHaveAttribute("inert", "");
  const lead = page.getByTestId("lead");
  const box = (await lead.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + 150);
  await page.evaluate(() => {
    const s = (window as any).klSound;
    const play = s.play.bind(s);
    (window as any).plays = 0;
    s.play = (...a: unknown[]) => ((window as any).plays++, play(...a));
  });
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).plays)).toBe(1);
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  expect(await st(page, "sound.playing")).toBe(false);

  // Two quick swaps are two steps, and a mark moves by keys.
  const steps = () => st<number>(page, "st.history.steps.length");
  const n = await steps();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  expect(await steps()).toBe(n + 2);
  const ruler = page.getByRole("dialog").getByRole("slider", { name: "Playhead" });
  await ruler.focus();
  const at = await st<number>(page, "sound.now()");
  await page.keyboard.press("ArrowRight");
  expect(await st<number>(page, "sound.now()")).toBeGreaterThan(at);
  await page.keyboard.press("m");
  const mark = await st<number>(page, "st.s.categories[st.view.lead].marks[0]");
  await page.keyboard.press("Alt+ArrowRight");
  expect(await st(page, "st.s.categories[st.view.lead].marks[0]")).toBe(mark + 480);

  // Escape closes what lies on top, one at a time.
  await page.keyboard.press("h");
  await expect(page.getByRole("note", { name: "Guide card" })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/lead-guide.png` });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("note", { name: "Guide card" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove line" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Remove line" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open splicer" })).toBeFocused();

  // A step window closes by Escape also when the button in it has gone.
  await rooms(page).getByRole("button", { name: "Chain" }).click();
  await page.getByRole("article").nth(1).getByRole("button", { name: /Match lead/ }).click();
  await page.getByRole("slider", { name: "Bells" }).fill("6");
  await page.getByRole("button", { name: "Follow the settings for all" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Exported twice, nothing is written over.
  await rooms(page).getByRole("button", { name: "Export" }).click();
  await page.getByRole("checkbox", { name: /Without a part/ }).click();
  // The reload took the stand-in for the folder picker along.
  await page.evaluate(async () => {
    const out = await (await navigator.storage.getDirectory()).getDirectoryHandle("Stems");
    Object.assign(window, { showDirectoryPicker: async () => out });
  });
  for (const k of [1, 2]) {
    await page.getByRole("button", { name: "Export", exact: true }).last().click();
    await expect.poll(() => page.evaluate(stems).then((f) => f.length), { timeout: 60_000 }).toBe(k);
    await expect.poll(() => st(page, "st.task")).toBe(null);
  }
  expect((await page.evaluate(stems)).sort()).toEqual(["Without a part 2.wav", "Without a part.wav"]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/export-solid.png` });
  expect(errors).toEqual([]);
});
