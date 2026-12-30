// The whole way through, by pointer and keys: MIDI in, recordings in, sorted, a lead comped, steps
// turned off, stems out (docs/king-ledley/spec.md).
import { expect, test, type Page } from "@playwright/test";
import { band, stem, stems } from "./band.ts";

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve());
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

test("notes are edited by hand, heard, and undone", async ({ page }) => {
  const errors = await open(page);
  await page.waitForTimeout(2100);
  await page.getByRole("button", { name: "Edit the notes of Tune" }).click();
  const roll = page.getByTestId("roll");
  await expect(roll).toBeVisible();
  await roll.focus();
  await page.keyboard.press("Control+ArrowRight");
  const tune = () => page.evaluate(() => (window as any).klStore.s.parts[0].notes as { start: number; key: number; fine: number; velocity: number; length: number; glide?: unknown }[]);
  const [was] = await tune();
  await page.keyboard.press("ArrowUp");
  for (let i = 0; i < 14; i++) await page.keyboard.press("Alt+ArrowDown");
  expect((await tune())[0]).toMatchObject({ key: was!.key + 1, fine: -14 });
  await page.getByRole("button", { name: "Glide to next" }).click();
  expect((await tune())[0]!.glide).toBeTruthy();
  await page.getByLabel("Cents").fill("-20");
  await page.getByLabel("Cents").press("Enter");
  expect((await tune())[0]!.fine).toBe(-20);
  await expect(page.getByLabel("Velocity")).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "View other parts" })).toBeVisible();
  await shot(page, "songs");
  // Drag the second note's body four sixteenths on, and an octave is left alone.
  const box = (await roll.boundingBox())!;
  const at = await page.evaluate(() => {
    const s = (window as any).klStore.s;
    return { n: s.parts[0].notes[1], end: s.parts.flatMap((p: any) => p.notes).reduce((m: number, n: any) => Math.max(m, n.start + n.length), 0) + 4 * s.rate, keys: s.parts[0].notes.map((n: any) => n.key) };
  });
  const mid = (Math.min(...at.keys, was!.key) + Math.max(...at.keys)) / 2;
  const per = at.end / box.width;
  const y = box.y + box.height / 2 - (at.n.key - mid) * 13;
  const x = box.x + (at.n.start + at.n.length / 2) / per;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 7200 / per, y, { steps: 5 });
  await page.mouse.up();
  expect((await tune()).map((n) => n.start)).toContain(at.n.start + 7200);
  await page.keyboard.press("Control+z");
  expect((await tune()).map((n) => n.start)).not.toContain(at.n.start + 7200);
  await roll.focus();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Just", exact: true }).click();
  const pure = [0, 11.7, 3.9, 15.6, -13.7, -2, -9.8, 2, 13.7, -15.6, 17.6, -11.7];
  for (const n of await tune()) expect(n.fine).toBeCloseTo(pure[n.key % 12]!, 1);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => (window as any).klSound.now() > 20_000);
  await page.keyboard.press("Space");
  expect(errors).toEqual([]);
});

test("recordings become categories, tiers, a lead composite and stems", async ({ page }) => {
  const errors = await open(page);
  await rooms(page).getByRole("button", { name: "Sort" }).click();
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await expect(page.getByText("24 recordings", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Analyse 24" }).click();
  await expect(page.getByText(/categories, 1 uncategorized/)).toBeVisible({ timeout: 90_000 });
  const cats = await page.evaluate(() => (window as any).klStore.sorted.categories.map((c: any) => [c.name, c.files.length]));
  expect(cats).toEqual([["Tune", 8], ["Chords", 6], ["upper notes", 3], ["Drums", 5]].map(([n, k]) => [expect.stringContaining(n as string), k]));
  await expect(page.getByText("1 could not be read", { exact: true })).toBeVisible();
  await shot(page, "sort");

  // The tightest, best tuned and least noisy take leads.
  await page.getByRole("listbox", { name: "Recordings" }).getByRole("option").first().dblclick();
  await expect(page.getByRole("listbox", { name: "Recordings" }).getByRole("option").first()).toContainText("Vokal 1.wav");
  await page.waitForFunction(() => (window as any).klSound.playing);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !(window as any).klSound.playing);

  // A lead: marks and takes by keys.
  await page.getByRole("button", { name: "Make a lead" }).click();
  await page.getByRole("button", { name: /Render the/ }).click();
  await expect(page.getByRole("button", { name: /Render the/ })).toHaveCount(0, { timeout: 60_000 });
  const lead = page.getByTestId("lead");
  const box = (await lead.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + 150);
  await page.keyboard.press("m");
  await page.keyboard.press("Alt+ArrowDown");
  const second = await page.evaluate(() => {
    const st = (window as any).klStore;
    const c = st.sorted.categories[0];
    return st.s.files.find((f: any) => f.id === c.files.find((x: any) => x.tier === 2).id).name;
  });
  await expect(page.getByTestId("take")).toHaveText(second);
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.getByTestId("take")).toHaveText(second);
  await page.keyboard.press("Space");
  await expect(page.locator(".refused")).toHaveCount(0);
  await shot(page, "lead");
  await page.keyboard.press("Escape");

  // Chain: a step off for one category only.
  await rooms(page).getByRole("button", { name: "Chain" }).click();
  await page.getByRole("switch", { name: "Noise editor for Drums: Drum kits" }).or(page.getByRole("switch", { name: "Noise editor for Drums" })).first().click();
  await page.getByRole("article").nth(1).getByRole("button", { name: /Match lead/ }).click();
  await page.getByRole("slider", { name: "Bells" }).fill("6");
  await shot(page, "chain");
  await page.keyboard.press("Escape");

  // Export: some boxes, in stereo.
  await rooms(page).getByRole("button", { name: "Export" }).click();
  await page.getByRole("button", { name: "Tier 1", exact: true }).click();
  await page.getByRole("button", { name: "Tier 6", exact: true }).click();
  await page.getByRole("checkbox", { name: /^Tune.*master lead/ }).click();
  await page.getByRole("checkbox", { name: /Uncategorized/ }).click();
  await page.getByRole("button", { name: "Stereo" }).click();
  await page.getByRole("button", { name: "Export", exact: true }).last().click();
  await expect(page.getByText(/2 stems written/)).toBeVisible({ timeout: 90_000 });
  await shot(page, "export");
  const files = await page.evaluate(stems);
  expect(files).toHaveLength(2);
  for (const f of files) {
    const r = await page.evaluate(stem, f);
    expect([r.channels, r.rate], f).toEqual([2, 48_000]);
    if (!f.startsWith("Uncat")) expect(r.frames, f).toBe(await page.evaluate(() => (window as any).klStore.plan((window as any).klStore.sorted.categories[0]).length));
  }
  const made = await page.evaluate(() => (window as any).klStore.made as { name: string; lufs: number; peak: number }[]);
  for (const m of made) {
    expect(Math.abs(m.lufs + 18), `${m.name} ${m.lufs}`).toBeLessThan(0.3);
    expect(m.peak, m.name).toBeLessThan(-0.9);
  }
  // The same boxes, split, need nothing rendered again.
  await page.getByRole("checkbox", { name: "Split by category" }).click();
  await expect(page.getByRole("list", { name: "Stems to write" }).getByRole("listitem")).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Split by tier" }).click();
  await expect(page.getByRole("list", { name: "Stems to write" }).getByText("and 4 more")).toBeVisible();
  // Everything is kept: other boxes need only what is new, and the same ones nothing.
  await expect(page.getByText("Everything is rendered.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Session name")).toBeVisible();
  await page.waitForTimeout(2100);
  await rooms(page).getByRole("button", { name: "Export" }).click();
  await expect(page.getByText("Everything is rendered.")).toBeVisible();
  expect(errors).toEqual([]);
});
