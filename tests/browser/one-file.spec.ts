import { expect, test } from "@playwright/test";

// Phase 0 gate: the build writes one file and the local script serves it isolated.
test("the one-file app loads with nothing blocked and shared memory on", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://127.0.0.1:4173/") && !r.url().startsWith("data:") && !r.url().startsWith("blob:http://127.0.0.1:4173/")) outside.push(r.url());
  });
  const failed: string[] = [];
  page.on("requestfailed", (r) => failed.push(r.url()));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/Content Security Policy|Refused/.test(m.text())) errors.push(m.text());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Michael Dawson" })).toBeVisible();
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
  // The engine's words sit in Settings › About, not in the top bar.
  await expect(page.getByTestId("isolation")).toHaveCount(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByTestId("isolation")).toHaveText("Shared memory is on.");
  // The page names its build, the same name the local script prints, so versions can be told apart.
  const stamp = await page.locator('meta[name="md-build"]').getAttribute("content");
  expect(stamp).toMatch(/^\w+\+? \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
  await expect(page.getByTestId("build")).toHaveText(`Build ${stamp}`);
  expect(outside).toEqual([]);
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});
