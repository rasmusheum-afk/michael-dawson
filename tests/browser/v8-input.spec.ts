import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: Space plays and only plays; a trackpad scrolls with two fingers and
// zooms with a pinch while a mouse wheel still zooms; a tap of A stays in the room.

type V = { t0: number; pps: number; y0?: number };
type W = { mdSession: { view: V; room: string; playing: boolean; windows: unknown[]; history: { undoLabel: string } } };
const st = (page: Page) => page.evaluate(() => { const s = (window as unknown as W).mdSession; return { v: s.view, room: s.room, playing: s.playing, undo: s.history.undoLabel, windows: s.windows.length }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function load(page: Page, n: number) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles(Array.from({ length: n }, (_, i) => ({ name: `Ch${i + 1}.wav`, mimeType: "audio/wav", buffer: sineWav(3, 220 + 30 * i) })));
  await expect(page.getByTestId(`channel-${n - 1}`)).toContainText(`Ch${n}`);
  await expect.poll(async () => (await st(page)).v.pps).toBeGreaterThan(0);
}

test("Space on a focused button in a window plays and stops, and never presses the button", async ({ page }) => {
  await load(page, 1);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Ch1" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.getByRole("button", { name: "EQ, Ch1" }).click();
  await expect(page.getByTestId("eq-ab-B")).toBeVisible();
  const before = await st(page);
  // Focus a button in the open window (B of A|B), then press Space twice.
  await page.getByTestId("eq-ab-B").focus();
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(true);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await st(page)).playing).toBe(false);
  const after = await st(page);
  expect(after.undo, "Space pressed no button").toBe(before.undo);
  expect(after.windows).toBe(before.windows);
});

test("a trackpad swipe scrolls the channels, a pinch zooms, a mouse wheel zooms", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await load(page, 10);
  const box = (await page.getByTestId("deck-canvas").boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + box.height / 2);
  const v0 = (await st(page)).v;
  // Small, fractional deltas: a trackpad's two-finger swipe down. The browser's driver can only
  // send a notched wheel, so the swipe is dispatched as the trackpad's own wheel events.
  await page.evaluate(async ({ x, y }) => {
    const c = document.querySelector('[data-testid="deck-canvas"]')!;
    for (let i = 0; i < 8; i++) {
      c.dispatchEvent(new WheelEvent("wheel", { deltaY: 7.5, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  }, { x: box.x + 300, y: box.y + box.height / 2 });
  await expect.poll(async () => (await st(page)).v.y0 ?? 0).toBeGreaterThan(0);
  expect((await st(page)).v.pps, "a swipe does not zoom").toBe(v0.pps);
  // A pinch arrives as Ctrl + wheel: it zooms.
  await page.waitForTimeout(300);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -40.5);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await st(page)).v.pps).toBeGreaterThan(v0.pps);
  // A notched mouse wheel, after a pause, zooms as before.
  await page.waitForTimeout(300);
  const v1 = (await st(page)).v;
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await st(page)).v.pps).toBeLessThan(v1.pps);
  expect((await st(page)).v.y0 ?? 0).toBe(v1.y0 ?? 0);
});

test("a tap of A stays in the room; @ goes to Automation", async ({ page }) => {
  await load(page, 1);
  await page.keyboard.press("a");
  await page.waitForTimeout(150);
  expect((await st(page)).room).toBe("deck");
  await page.keyboard.press("@");
  await page.keyboard.press("@");
  await expect.poll(async () => (await st(page)).room).toBe("automation");
});
