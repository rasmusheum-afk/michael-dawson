import { expect, test, type Page } from "@playwright/test";

// Phase 1 gate (game plan, sessions 3–5), driven by real clicks on the spike panel.
const GOLDEN = "9c7604b34e946e2e";
const ISOLATED = "http://127.0.0.1:4173/";
const TRANSFER = "http://127.0.0.1:4174/";

function watchForTrouble(page: Page): string[] {
  const trouble: string[] = [];
  page.on("pageerror", (e) => trouble.push(`error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" || /Content Security Policy|Refused/.test(m.text())) trouble.push(`console: ${m.text()}`);
  });
  page.on("requestfailed", (r) => trouble.push(`failed: ${r.url()}`));
  return trouble;
}

async function ready(page: Page, url: string) {
  await page.goto(url.includes("?") ? url.replace("?", "?spike&") : `${url}?spike`);
  await expect(page.getByTestId("message")).toHaveText(/Engine 1 ready/);
}

async function renderOnce(page: Page) {
  await page.getByRole("button", { name: "Render" }).click();
  await expect(page.getByTestId("state")).toHaveText("solid");
}

test("the render matches the golden, ten times and after the cache is deleted", async ({ page }) => {
  const trouble = watchForTrouble(page);
  await ready(page, ISOLATED);
  await page.getByRole("button", { name: "Delete cache" }).click();
  await expect(page.getByTestId("message")).toHaveText(/Cache deleted/);

  await renderOnce(page);
  await expect(page.getByTestId("hash")).toHaveText(GOLDEN);
  await expect(page.getByTestId("from-cache")).toHaveText("false");

  await renderOnce(page);
  await expect(page.getByTestId("from-cache")).toHaveText("true");
  await expect(page.getByTestId("hash")).toHaveText(GOLDEN);

  for (let i = 0; i < 10; i++) {
    await page.getByRole("button", { name: "Delete cache" }).click();
    await expect(page.getByTestId("message")).toHaveText(/Cache deleted/);
    await renderOnce(page);
    await expect(page.getByTestId("from-cache")).toHaveText("false");
    await expect(page.getByTestId("hash")).toHaveText(GOLDEN);
  }
  expect(trouble).toEqual([]);
});

test("an edit marks the node out of date, and undoing it returns the same bits", async ({ page }) => {
  const trouble = watchForTrouble(page);
  await ready(page, ISOLATED);
  await renderOnce(page);
  await page.getByRole("button", { name: "Change gain" }).click();
  await expect(page.getByTestId("state")).toHaveText("hatched");
  await renderOnce(page);
  await expect(page.getByTestId("hash")).not.toHaveText(GOLDEN);
  await page.getByRole("button", { name: "Change gain" }).click();
  await expect(page.getByTestId("state")).toHaveText("hatched");
  await renderOnce(page);
  await expect(page.getByTestId("hash")).toHaveText(GOLDEN);
  expect(trouble).toEqual([]);
});

for (const [mode, url, seconds] of [
  ["shared", ISOLATED, 60],
  ["message transfer", TRANSFER, 30],
] as const) {
  test(`plays ${seconds} s through the worklet with zero underruns (${mode})`, async ({ page }) => {
    const trouble = watchForTrouble(page);
    await ready(page, `${url}?seconds=${seconds}`);
    await expect(page.getByTestId("memory")).toHaveText(mode);
    await page.getByRole("button", { name: "Play tone" }).click();
    await expect(page.getByTestId("message")).toHaveText(/440 Hz tone/);
    await renderOnce(page);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.getByTestId("playback")).toHaveText("ended", { timeout: (seconds + 20) * 1000 });
    await expect(page.getByTestId("underruns")).toHaveText("0");
    await expect(page.getByTestId("dropped")).toHaveText("0");
    expect(trouble).toEqual([]);
  });
}
