// The first major revision, by pointer and keys (docs/king-ledley/spec.md).
import { expect, test, type Page } from "@playwright/test";
import { band } from "./band.ts";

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
  await expect(page.getByText(/categories, 1 uncategorized/)).toBeVisible({ timeout: 90_000 });
}

test("a recording of some of the notes goes where it fits, once or copied", async ({ page }) => {
  const errors = await open(page, { few: true, bits: true });
  await analyse(page);
  const of = <T,>(name: string, f: string) => st<T>(page, `(() => { const id = st.s.files.find((f) => f.name === "${name}").id, a = st.analyses.get(id); return ${f}; })()`);
  // The tune's fifth bar starts at 9.6 s.
  expect(Math.abs((await of<number>("tune bit.wav", "st.startOf(a)")) / 48_000 - 9.6)).toBeLessThan(0.05);
  expect(await of("tune bit.wav", "a.places.length")).toBe(1);
  expect(await of<number>("drum loop.wav", "a.places.length")).toBeGreaterThanOrEqual(7);
  await expect(page.getByRole("button", { name: /To check/ })).toContainText("1");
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
  await page.getByRole("button", { name: /^Type chords/ }).click();
  await page.keyboard.type("Am7 | F G7");
  await page.keyboard.press("Enter");
  expect(await st(page, "st.s.songs[0].chords.map((c) => [c.symbol, c.start / 28800, c.length / 28800])")).toEqual([["Am7", 0, 4], ["F", 4, 4], ["G7", 8, 4]]);
  const lane = page.getByRole("group", { name: "Chords", exact: true });
  await lane.getByRole("button", { name: /^F,/ }).dblclick();
  await page.keyboard.type("Hm");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/is not a chord this lane reads/)).toBeVisible();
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
  await page.getByLabel("Part starts at, s").fill("3");
  await page.keyboard.press("Enter");
  expect(await st<number>(page, vox)).toBe(at + 3 * 48_000 - was[0]!);
  expect(await st(page, "st.waiting().length")).toBe(0);
  await shot(page, "songs-moved");
  expect(errors).toEqual([]);
});
