import { clipX } from "./support/deck.ts";
import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 3, the Guide (docs/spec/panels/guide.md; draft p. 37): H shows a card for whatever the
// pointer or focus is on, from one resolver; on the timeline it describes the smart tool's zone;
// the card never covers the pointer; ? opens a searchable shortcut sheet; a tour step is marked
// done by using the feature, not by a button.

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.removeItem("md-tour-done");
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(4, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Copied into the Audio Library/);
});

async function cardCovers(page: Page, x: number, y: number): Promise<boolean> {
  const b = (await page.getByTestId("guide-card").boundingBox())!;
  return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
}

test("H shows the card for what the pointer already rests on, before it moves, or for the control that has the focus", async ({ page }) => {
  const card = page.getByTestId("guide-card");
  // The pointer rests on Export with the Guide closed; H opens it on Export's card at once.
  await page.getByRole("button", { name: "Export" }).hover();
  await page.keyboard.press("h");
  await expect(page.getByRole("toolbar", { name: "Guide" })).toBeVisible();
  await expect(card).toHaveAttribute("data-entry", "export");
  await page.keyboard.press("h");
  await expect(card).toHaveCount(0);
  // From the keyboard: the focus on History, then H, with the pointer still on Export.
  await page.getByRole("button", { name: "History" }).focus();
  await page.keyboard.press("h");
  await expect(card).toHaveAttribute("data-entry", "history");
});

test("H shows what the pointer is on, by zone on the timeline, and never covers the pointer", async ({ page }) => {
  await page.keyboard.press("h");
  const card = page.getByTestId("guide-card");
  await expect(page.getByRole("toolbar", { name: "Guide" })).toBeVisible();

  await page.getByRole("button", { name: "Play" }).hover();
  await expect(card.getByRole("heading")).toHaveText("Play");
  await expect(card).toContainText("Space play or stop");

  // On the canvas the text follows the zone: the clip's lower half moves it, the upper selects.
  const canvas = page.getByTestId("deck-canvas");
  const box = (await canvas.boundingBox())!;
  const rowTop = await page.getByTestId("channel-0").boundingBox();
  const y0 = rowTop!.y + rowTop!.height * 0.75;
  const cx = await clipX(page, 0, 0.5); // the clip sits on bar 1, after the pre-roll
  await page.mouse.move(box.x + cx, y0);
  await expect(card.getByRole("heading")).toHaveText("Lower half of a clip");
  await page.mouse.move(box.x + cx, rowTop!.y + rowTop!.height * 0.25);
  await expect(card.getByRole("heading")).toHaveText("Upper half of a clip");
  await page.mouse.move(box.x + cx, box.y + 8);
  await expect(card.getByRole("heading")).toHaveText("Ruler and tempo lane");
  // Pointing changes nothing.
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { entries: unknown[] } } }).mdSession.history.entries.length)).toBe(1);

  // The card never covers the pointer, high or low, left or right.
  const vp = page.viewportSize()!;
  for (const [fx, fy] of [[0.95, 0.1], [0.95, 0.5], [0.95, 0.6], [0.95, 0.97], [0.5, 0.98], [0.1, 0.4]] as const) {
    const x = vp.width * fx;
    const y = vp.height * fy;
    await page.mouse.move(x, y);
    await page.waitForTimeout(50);
    expect(await cardCovers(page, x, y), `pointer at ${fx}, ${fy}`).toBe(false);
  }
  await page.getByTestId("deck-hint").hover();
  await expect(card.getByRole("heading")).toHaveText("Hint line");
  await expect(card).toHaveClass(/md-top/);
  await page.screenshot({ path: "test-results/guide-card.png" });

  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
});

async function sweep(page: Page): Promise<string[]> {
  const card = page.getByTestId("guide-card");
  const handles = await page.locator("header button, header [role=tab], header output, [data-testid=deck-canvas], #md-room button, #md-room [tabindex], #md-room [data-guide]").elementHandles();
  expect(handles.length).toBeGreaterThan(12);
  const missing: string[] = [];
  for (const h of handles) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.textContent ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") missing.push(`${name} → ${entry || "nothing"}`);
  }
  return missing;
}

test("every control on the Deck, the Desk and the top bar has an entry, reached by keyboard focus too", async ({ page }) => {
  await page.keyboard.press("F1");
  expect(await sweep(page)).toEqual([]);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  for (const m of ["EQ", "Compressor"]) {
    await page.getByRole("button", { name: "Add module to Bass" }).click();
    await page.getByRole("menuitem", { name: m }).click();
  }
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  await page.getByRole("menuitem", { name: "Reverb" }).click();
  expect(await sweep(page)).toEqual([]);
  await page.screenshot({ path: "test-results/guide-desk.png" });
});

test("? opens the shortcut sheet; typing filters; Esc returns focus", async ({ page }) => {
  await page.getByRole("button", { name: "Export" }).focus();
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "Shortcut sheet" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("region", { name: "Playing and listening" })).toBeVisible();
  await page.keyboard.type("undo");
  await expect(sheet).toContainText("⌘Z");
  await expect(sheet).not.toContainText("Space");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("button", { name: "Export" })).toBeFocused();
});

test("a tour step is marked done by using the feature, not by a button", async ({ page }) => {
  await page.keyboard.press("h");
  await page.getByRole("button", { name: "Tour" }).click();
  const tour = page.getByRole("region", { name: "Tour" });
  await expect(tour.getByTestId("tour-count")).toHaveText("0 of 2 built steps done");
  await tour.getByRole("button", { name: "All steps" }).click();
  await tour.getByRole("button", { name: /^14\. Switch one edit off/ }).click();
  await tour.getByRole("button", { name: "Set it up" }).click();
  await expect(page.getByRole("dialog", { name: "History" })).toBeVisible();
  await expect(tour.getByTestId("tour-count")).toHaveText("0 of 2 built steps done");

  await page.getByRole("button", { name: "Mute Bass" }).click();
  await page.getByRole("switch", { name: "Switch off: Mute · Bass" }).click();
  await expect(tour.getByTestId("tour-count")).toHaveText("1 of 2 built steps done");
  await expect(tour.getByTestId("tour-step")).toContainText("done");
  // The mark stays after a reload.
  await page.reload();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await page.keyboard.press("h");
  await expect(page.getByRole("toolbar", { name: "Guide" })).toBeVisible();
  await page.getByRole("button", { name: "Tour" }).click();
  await expect(page.getByRole("region", { name: "Tour" }).getByTestId("tour-count")).toHaveText("1 of 2 built steps done");
});
