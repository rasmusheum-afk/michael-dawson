// Quantize, swing and the groove leads, by pointer and keys (docs/king-ledley/spec.md).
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
/** Where the hits after a beat's middle start, in beats from the beat. A beat is 28,800 samples. */
const offbeats = "[...new Set(st.s.parts.find((p) => p.label === 'Drums').notes.map((n) => n.start % 28800).filter((x) => x > 6000))]";

test("Q moves straight MIDI to the grid as it swings", async ({ page }) => {
  const errors = await open(page, { few: true });
  expect(await st(page, offbeats)).toEqual([14_400]);
  await page.keyboard.press("q");
  await expect(page.getByText("The notes lie on the grid already.")).toBeVisible();
  await page.getByLabel("Swing").fill("66");
  await page.keyboard.press("Enter");
  await page.getByLabel("Grid", { exact: true }).selectOption({ label: "1/8" });
  await page.keyboard.press("Shift+q");
  expect(await st(page, offbeats)).toEqual([Math.round(28_800 * 0.58)]);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("q");
  await expect(page.getByText(/32 notes moved, the furthest by 96 ms/)).toBeVisible();
  expect(await st(page, offbeats)).toEqual([Math.round(28_800 * 0.66)]);
  await shot(page, "groove-q");
  await page.keyboard.press("Control+z");
  expect(await st(page, offbeats)).toEqual([14_400]);

  // In Notes it takes the chosen notes, here by the button.
  await page.getByRole("button", { name: "Edit the notes of Drums" }).click();
  await page.getByTestId("roll").focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("q");
  expect(await st(page, offbeats)).toEqual([Math.round(28_800 * 0.66)]);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Quantize/ }).click();
  expect(await st(page, offbeats)).toEqual([Math.round(28_800 * 0.66)]);
  // Typed in a field, a q is a q.
  await page.getByLabel("Key", { exact: true }).fill("");
  await page.getByLabel("Key", { exact: true }).press("q");
  await expect(page.getByLabel("Key", { exact: true })).toHaveValue("q");
  expect(errors).toEqual([]);
});

test("the grid, the MIDI and pitch correction follow the lead tracks", async ({ page }) => {
  // The drummer swings 48 ms where the MIDI is straight.
  const errors = await open(page, { few: true, swing: 0.08 });
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await page.getByRole("button", { name: /^Analyse \d+$/ }).click();
  await expect(page.getByText(/categories, 1 uncategorized/)).toBeVisible({ timeout: 90_000 });
  await rooms(page).getByRole("button", { name: "Songs" }).click();
  const leads = page.getByRole("group", { name: "Groove" });
  await expect(leads.getByRole("button", { name: /^Drums.*, lead 1$/ })).toBeVisible();
  const song = "st.s.songs[0].id";
  const late = () => st<number[]>(page, `(() => { const g = [...st.groove(${song})]; return g.flatMap((v, i) => i % 2 && g[i - 1] % 28800 > 6000 ? [(v - g[i - 2]) / 48] : []); })()`);
  const on = await late();
  expect(on.length).toBeGreaterThan(20);
  // Off the beat the MIDI is brought to the drummer, 48 ms after where it lies on it.
  for (const x of on) expect(Math.abs(x - 48)).toBeLessThan(4);
  // What is heard and seen is the played part; the notes themselves stay as written.
  expect(await st(page, offbeats)).toEqual([14_400]);
  await shot(page, "groove-leads");

  // A hit of the lead track edited by hand stays where it is dropped, and the grid stays.
  await page.getByRole("button", { name: "Edit the notes of Drums" }).click();
  const roll = page.getByTestId("roll");
  await roll.focus();
  await page.keyboard.press("Control+ArrowRight");
  await page.keyboard.press("Alt+ArrowRight");
  expect((await late()).length).toBe(on.length);
  await expect(leads).toContainText("Not read on these notes yet");
  await page.getByRole("button", { name: "Edit the notes of Drums" }).click();
  await page.keyboard.press("Control+z");
  await expect(leads).not.toContainText("Not read");

  // A second lead, its order, and no lead at all, each one step back.
  const add = page.getByLabel("Add a groove lead");
  await add.selectOption({ index: 1 });
  const second = leads.getByRole("button", { name: /lead 2: move it one earlier/ });
  await expect(second).toBeVisible();
  const was = await st<string[]>(page, `st.s.rhythm[${song}]`);
  await second.click();
  expect(await st(page, `st.s.rhythm[${song}]`)).toEqual([...was].reverse());
  await page.keyboard.press("Control+z");
  expect(await st(page, `st.s.rhythm[${song}]`)).toEqual(was);
  await add.selectOption({ label: "None: the MIDI's own time" });
  await expect(leads).toContainText("the MIDI's own time");
  expect(await late()).toEqual([]);
  await add.selectOption({ label: "Choose by itself" });
  await expect(leads.getByRole("button", { name: /^Drums.*, lead 1$/ })).toBeVisible();
  expect((await late()).length).toBe(on.length);

  // The tracks are rendered into it, and the same leads are shown there.
  await rooms(page).getByRole("button", { name: "Chain" }).click();
  await expect(page.getByRole("group", { name: "Groove" }).first()).toBeVisible();
  await shot(page, "groove-chain");
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Make a lead" }).click();
  await shot(page, "groove-lead");
  await page.getByRole("button", { name: /Render the/ }).click();
  await expect(page.getByRole("button", { name: /Render the/ })).toHaveCount(0, { timeout: 60_000 });

  // Quantized, the notes are others: the recordings say so, and undo brings them back as read.
  await rooms(page).getByRole("button", { name: "Songs" }).click();
  await page.getByLabel("Swing").fill("58");
  await page.keyboard.press("Enter");
  await page.getByLabel("Grid", { exact: true }).selectOption({ label: "1/8" });
  await page.getByRole("button", { name: /^Quantize/ }).click();
  await expect(page.getByText(/notes? moved.*Press Analyse in Sort/)).toBeVisible();
  await expect(leads).toContainText("Not read on these notes yet");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await late()).length).toBe(on.length);
  expect(errors).toEqual([]);
});
