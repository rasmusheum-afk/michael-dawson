import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "A reference track. A player for files in AudioLibrary/References/:
// one hold switches the monitor from the mix to the reference, matched in loudness, skipping the
// master chain, with Master Metrics reading both."

type W = { mdSession: { refHeld: boolean; playing: boolean; reference: { label: string | null; gainDb: number | null } } };
const ref = (page: Page) => page.evaluate(() => { const s = (window as unknown as W).mdSession; return { held: s.refHeld, playing: s.playing, label: s.reference.label, gain: s.reference.gainDb }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("a reference is chosen from the top bar, copied into References, and V held plays it matched to the mix", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Mix.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Mix");
  // Without a reference, V says what to do and changes nothing.
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await page.keyboard.down("v");
  await expect(page.getByTestId("status")).toContainText("Pick a reference first");
  await page.keyboard.up("v");
  expect((await ref(page)).held).toBe(false);
  // Choose a file: copied into the References folder and picked.
  await page.getByTestId("ref-button").click();
  await expect(page.getByRole("menu", { name: "Reference track" })).toContainText("The References folder is empty.");
  await page.getByTestId("ref-file").setInputFiles([{ name: "Hit.wav", mimeType: "audio/wav", buffer: sineWav(3, 440, 48_000, 0.2) }]);
  await expect(page.getByTestId("status")).toContainText("Copied Hit.wav into the Library's References folder");
  await expect(page.getByTestId("ref-button")).toHaveText("Ref: Hit");
  // The menu now lists it.
  await page.getByTestId("ref-button").click();
  await expect(page.getByRole("menuitemradio", { name: "Hit.wav" })).toHaveAttribute("aria-checked", "true");
  // Marked where it can be seen too, as the Desk's menus mark theirs (the bug scan of revision 8).
  await expect(page.getByRole("menuitemradio", { name: "Hit.wav" })).toHaveText("● Hit.wav");
  await page.keyboard.press("Escape");
  // Play, hold V: the reference plays in the mix's place, matched; let go: the mix again.
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => (await ref(page)).playing).toBe(true);
  await page.keyboard.down("v");
  await expect.poll(async () => (await ref(page)).held).toBe(true);
  await expect(page.getByTestId("status")).toContainText(/matched to the mix by [+−]?\d+\.\d dB/, { timeout: 20_000 });
  const g = (await ref(page)).gain!;
  // The reference is 0.2 against the mix's louder sine: it is raised.
  expect(g).toBeGreaterThan(0);
  await expect(page.getByTestId("ref-button")).toHaveText("◉ Ref: Hit");
  await page.keyboard.up("v");
  await expect.poll(async () => (await ref(page)).held).toBe(false);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await ref(page)).playing).toBe(false);
});

// A bug scan of revision 8: E had become the reference hold and stopped stepping a row's height,
// and the Ref menu stayed open after Esc and over the Desk's own menus.
test("E steps the selected row's height again, V is the reference hold, and the Ref menu closes like every menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Mix.wav", mimeType: "audio/wav", buffer: sineWav(3, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Mix");
  type V = { mdSession: { view: { selectedTrack: string | null; heights: Record<string, number> }; refHeld: boolean } };
  const rows = () => page.evaluate(() => { const s = (window as unknown as V).mdSession; return { sel: s.view.selectedTrack, heights: s.view.heights, held: s.refHeld }; });
  await page.getByTestId("channel-0").click();
  const before = await rows();
  expect(before.sel).not.toBeNull();
  await page.keyboard.press("e");
  const after = await rows();
  expect(after.heights[before.sel!]).toBe(132);
  expect(after.held).toBe(false);
  await page.keyboard.press("Shift+E");
  expect((await rows()).heights).toEqual({});
  // V without a reference says what to do and holds nothing.
  await page.keyboard.down("v");
  await expect(page.getByTestId("status")).toContainText("Pick a reference first");
  await page.keyboard.up("v");
  expect((await rows()).held).toBe(false);
  // Esc closes the menu and gives the focus back to its button.
  const menu = page.getByRole("menu", { name: "Reference track" });
  await page.getByTestId("ref-button").click();
  await expect(menu).toBeVisible();
  await expect(page.getByTestId("ref-choose")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("ref-button")).toBeFocused();
  // A click outside closes it.
  await page.getByTestId("ref-button").click();
  await expect(menu).toBeVisible();
  await page.getByTestId("deck-canvas").click({ position: { x: 400, y: 300 } });
  await expect(menu).toHaveCount(0);
  // Opening a strip's + menu on the Desk closes it: one menu at a time.
  await page.getByTestId("ref-button").click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("@");
  await page.getByRole("button", { name: "Add module to Mix" }).click();
  await expect(page.getByRole("menu", { name: "Add module to Mix" })).toBeVisible();
  await expect(menu).toHaveCount(0);
});
