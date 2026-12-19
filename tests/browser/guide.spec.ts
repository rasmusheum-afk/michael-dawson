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
  await expect(card.getByRole("heading")).toHaveText("Ruler");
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

test("H opens the card by the pointer; ⇧H opens Help and FAQ on its article, searchable from the keyboard", async ({ page }) => {
  // The card sits by the pointer, below and to the right of it, wherever it rests.
  const play = page.getByRole("button", { name: "Play" });
  await play.hover();
  await page.keyboard.press("h");
  const card = page.getByTestId("guide-card");
  await expect(card).toHaveAttribute("data-entry", "play");
  const pb = (await play.boundingBox())!;
  const cb = (await card.boundingBox())!;
  const px = pb.x + pb.width / 2;
  const py = pb.y + pb.height / 2;
  expect(Math.abs(cb.x - (px + 18))).toBeLessThan(4);
  expect(Math.abs(cb.y - (py + 18))).toBeLessThan(4);
  // It follows the pointer as it moves.
  await page.mouse.move(300, 400);
  await expect.poll(async () => Math.round((await card.boundingBox())!.x)).toBe(318);
  // On the melody lane's head the card names its article; ⇧H opens Help and FAQ there.
  await page.getByTestId("lane-head-melody:").hover();
  await expect(card).toHaveAttribute("data-entry", "lane-melody");
  await expect(page.getByTestId("guide-more")).toContainText("How do I draw a melody with fine pitch and glides?");
  await page.keyboard.press("Shift+H");
  const faq = page.getByRole("dialog", { name: "Help and FAQ" });
  await expect(faq).toBeVisible();
  await expect(faq.getByTestId("faq-article").getByRole("heading", { level: 2 })).toHaveText("How do I draw a melody with fine pitch and glides?");
  // The search field has the focus: typing finds by the words people use.
  await expect(faq.getByTestId("faq-search")).toBeFocused();
  await page.keyboard.type("autotune");
  await expect(faq.getByTestId("faq-count")).toContainText("for “autotune”");
  await expect(faq.getByTestId("faq-article").getByRole("heading", { level: 2 })).toHaveText("How do I tune a voice with the Pitch guide?");
  // ↓ steps to the next result; a related link opens its article.
  await page.keyboard.press("ArrowDown");
  await expect(faq.locator(".md-faq-item.md-on")).toHaveCount(1);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("ns10");
  await expect(faq.getByTestId("faq-article").getByRole("heading", { level: 2 })).toHaveText("What do Mix Cubes, NS10s, Bedroom, Kitchen and Stairwell do?");
  // Controls match too: the Guide's own cards.
  await page.keyboard.press("Control+a");
  await page.keyboard.type("crossfeed");
  await expect(faq.getByTestId("faq-card-monitor-setups")).toBeVisible();
  // Nothing found says what to try.
  await page.keyboard.press("Control+a");
  await page.keyboard.type("qqqzz");
  await expect(faq.getByTestId("faq-count")).toHaveText("Nothing matches “qqqzz”. Try fewer or other words, or press H and point at the control.");
  // Esc clears the search, a second Esc closes; nothing in the project changed.
  await page.keyboard.press("Escape");
  await expect(faq.getByTestId("faq-search")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(faq).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { mdSession: { history: { entries: unknown[] } } }).mdSession.history.entries.length)).toBe(1);
  // ⇧H opens it with the Guide closed too, on the first article; the button in the Guide bar does.
  await page.keyboard.press("h");
  await page.keyboard.press("Shift+H");
  await expect(faq.getByTestId("faq-article").getByRole("heading", { level: 2 })).toHaveText("Where do I start?");
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 8000 });
  await page.screenshot({ path: "test-results/guide-faq.png" });
  // In the search field ⇧H types an H; Enter moves to the article, where ⇧H closes.
  await page.keyboard.press("Enter");
  await expect(faq.getByTestId("faq-article")).toBeFocused();
  await page.keyboard.press("Shift+H");
  await expect(faq).toHaveCount(0);
});
