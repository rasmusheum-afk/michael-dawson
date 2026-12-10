import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The owner's quick notes of 2026-12-09, with real key and pointer events: @ cycles the three
// rooms, S and M solo and mute on the Deck, the opening card, the icon, the Deck's lane colour,
// a plain vertical wheel zooms the Deck, and "Record" replaces "Audio input".

type W = { mdSession: { room: string; view: { pps: number }; project: { tracks: { id: string; mute: boolean; solo: boolean }[] }; status: string } };
const ses = (page: Page) => page.evaluate(() => { const s = (window as unknown as W).mdSession; return { room: s.room, pps: s.view.pps, tracks: s.project.tracks.map((t) => ({ mute: t.mute, solo: t.solo })) }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("the opening card shows the gold segno and the name for two seconds, then goes", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("opening");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Michael Dawson");
  await expect(card.locator("path")).toHaveAttribute("fill", "#E0B354");
  // It never takes a click.
  expect(await card.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("none");
  await expect(card).toBeHidden({ timeout: 4000 });
  // The favicon is inlined, so it shows when the file is opened from disk.
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(icon).toMatch(/^data:image\/svg\+xml,/);
  expect(decodeURIComponent(icon!)).toContain('width="824" height="824"');
});

test("@ cycles Deck, Desk and Automation; S and M solo and mute the selected Deck channel", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([{ name: "Drums.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Drums");
  for (const room of ["desk", "automation", "deck"]) {
    await page.keyboard.press("@");
    await expect.poll(async () => (await ses(page)).room).toBe(room);
  }
  // No channel selected: S refuses in words and changes nothing.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("s");
  expect((await ses(page)).tracks[0]).toEqual({ mute: false, solo: false });
  // Select the channel by its name, then S and M.
  await page.getByTestId("channel-0").click({ position: { x: 40, y: 10 } });
  await page.keyboard.press("s");
  await expect.poll(async () => (await ses(page)).tracks[0]!.solo).toBe(true);
  await page.keyboard.press("m");
  await expect.poll(async () => (await ses(page)).tracks[0]!.mute).toBe(true);
  await page.keyboard.press("s");
  await page.keyboard.press("m");
  await expect.poll(async () => (await ses(page)).tracks[0]).toEqual({ mute: false, solo: false });
});

test("the Deck lanes are the plum #271126 again, a plain vertical wheel zooms, and the Record panel opens", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Long.wav", mimeType: "audio/wav", buffer: sineWav(20, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Long");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  expect(await page.getByTestId("channel-0").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(39, 17, 38)");
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  // A pixel of an empty lane, right of the clip's end, under the first channel.
  await page.mouse.move(box.x + 300, box.y + 100);
  const before = (await ses(page)).pps;
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await ses(page)).pps).toBeGreaterThan(before);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Record" })).toBeVisible();
});
