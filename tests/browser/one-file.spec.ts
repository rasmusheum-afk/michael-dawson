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
  await expect(page.getByTestId("isolation")).toHaveText("Shared memory is on.");
  expect(outside).toEqual([]);
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});
