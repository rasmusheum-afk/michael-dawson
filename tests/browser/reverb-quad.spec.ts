import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Reverb's four engines (chat pp. 55–63; demo reference/demos/quad-reverb.html): the tiles, the
// puck, Mix, Pre-delay, Size and Tone in view; each engine's dials behind Detail. Every change is
// one named undo step, and the aux renders again.

type Rev = { decayS: number; predelayMs: number; quad: { x: number; y: number; size: number; mute: boolean[]; solo: boolean[]; space: { lib: string; swell: number } } };
const rev = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { project: { auxes: { modules: Rev[] }[] } } }).mdSession.project.auxes[0]!.modules[0]!);
const undoLabel = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string | null } } }).mdSession.history.undoLabel);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
});

test("blends Room, Hall, Plate and Space with the puck, and renders the result", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(2, 440) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Keys");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  await page.getByRole("menuitem", { name: "Reverb" }).click();
  await page.getByRole("button", { name: "Send, no sends, Keys" }).click();
  const send = page.getByRole("slider", { name: "Send to Aux 1, Keys" });
  await send.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Reverb, .*Aux 1$/ }).click();

  // The four tiles around the puck, each at a quarter of the wet.
  for (const [k, name] of ["Room", "Hall", "Plate", "Space"].entries()) {
    await expect(page.getByRole("region", { name })).toBeVisible();
    await expect(page.getByTestId(`reverb-weight-${k}`)).toHaveText("25% of the wet");
  }
  const puck = page.getByRole("slider", { name: /^Blend puck/ });
  await expect(puck).toHaveAttribute("aria-valuetext", "Room 25%, Hall 25%, Plate 25%, Space 25%");
  await puck.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  expect(await undoLabel(page)).toBe("Reverb blend · Aux 1");
  expect((await rev(page)).quad.x).toBeCloseTo(0.7, 6);
  await expect(puck).toHaveAttribute("aria-valuetext", "Room 15%, Hall 35%, Plate 15%, Space 35%");
  // Dragging puts it in the Room corner.
  const b = (await puck.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(b.x + b.width / 2 - (i * b.width) / 10, b.y + b.height / 2 - (i * b.height) / 10);
  await page.mouse.move(b.x - 10, b.y - 10);
  await page.mouse.up();
  expect((await rev(page)).quad).toMatchObject({ x: 0, y: 0 });
  await expect(page.getByTestId("reverb-weight-0")).toHaveText("100% of the wet");
  await page.keyboard.press("Home");
  await puck.focus();
  await page.keyboard.press("Home");
  expect((await rev(page)).quad).toMatchObject({ x: 0.5, y: 0.5 });

  // A double-click centres the puck as one step.
  await puck.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  const before = (await rev(page)).quad.x;
  await page.mouse.dblclick(b.x + b.width * 0.2, b.y + b.height * 0.2);
  await expect.poll(async () => (await rev(page)).quad.x).toBe(0.5);
  await page.waitForTimeout(400);
  expect((await rev(page)).quad).toMatchObject({ x: 0.5, y: 0.5 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await rev(page)).quad.x).toBeCloseTo(before, 6);
  await puck.focus();
  await page.keyboard.press("Home");

  // Mute and solo, with words as well as the pressed look.
  await page.getByRole("button", { name: "Mute Hall" }).click();
  await expect(page.getByRole("button", { name: "Mute Hall" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("reverb-weight-1")).toHaveText("muted");
  expect(await undoLabel(page)).toBe("Hall muted · Aux 1");
  await page.getByRole("button", { name: "Solo Space" }).click();
  await expect(page.getByTestId("reverb-weight-0")).toHaveText("not soloed");
  await expect(page.getByTestId("reverb-weight-3")).toHaveText("25% of the wet");
  await page.getByRole("button", { name: "Solo Space" }).click();
  await page.getByRole("button", { name: "Mute Hall" }).click();

  // Macros and a negative pre-delay.
  const size = page.getByRole("spinbutton", { name: "Size, −100 smaller to 100 larger in %" });
  await size.fill("40");
  await size.press("Enter");
  expect(await undoLabel(page)).toBe("Reverb size · Aux 1");
  const pre = page.getByRole("spinbutton", { name: "Pre-delay in ms" });
  await pre.fill("-120");
  await pre.press("Enter");
  await expect(page.getByTestId("reverb-predelay-note")).toHaveText("The reverb starts 120 ms before the note.");
  await pre.fill("-300");
  await pre.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Pre-delay goes from −200 to 500 ms." }).first()).toBeVisible();
  expect((await rev(page)).predelayMs).toBe(-120);

  // Detail: each engine's dials.
  await page.getByText("Detail", { exact: true }).click();
  await page.getByRole("combobox", { name: "Captured space" }).selectOption("cave");
  expect(await undoLabel(page)).toBe("Captured space · Aux 1");
  const swell = page.getByRole("spinbutton", { name: "Swell, 0 natural to 100 reversed in %" });
  await swell.fill("60");
  await swell.press("Enter");
  await page.getByRole("radio", { name: "Plate", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Spring" })).toBeFocused();
  await expect(page.getByRole("radio", { name: "Spring" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("img", { name: /^Spring, decay/ })).toBeVisible();
  const r = await rev(page);
  expect(r.quad.space).toMatchObject({ lib: "cave", swell: 0.6 });
  expect(r.quad.size).toBeCloseTo(0.4, 6);
  await page.screenshot({ path: "test-results/reverb-quad.png" });
  await page.getByText("Detail", { exact: true }).click();
  await page.locator(".md-wbody").evaluate((e) => e.scrollTo(0, 0));
  await page.screenshot({ path: "test-results/reverb-quad-top.png" });

  // The aux renders the four engines in the background.
  await expect(page.getByTestId("reverb-state")).toHaveText("Rendered and up to date.", { timeout: 60_000 });
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("img", { name: /^Aux 1 level: left -/ })).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
});
