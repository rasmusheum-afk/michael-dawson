import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// The owner's notes of 2026-12-10, quick fixes and group buses, with real pointer and key events:
// fader colours by strip kind, tinted strips, drawn format icons, no Bar 1 button, Space past the
// end, and group buses from the blue-teal + between the master and the auxes.

type S = { mdSession: { playing: boolean; room: string; view: { playhead: number }; project: { rate: number; tracks: { id: string; out?: string }[]; groups?: { id: string; name: string; gain: number }[] } } };
const ses = (page: Page) => page.evaluate(() => { const s = (window as unknown as S).mdSession; return { playing: s.playing, playhead: s.view.playhead, rate: s.project.rate, outs: s.project.tracks.map((t) => t.out ?? null), groups: (s.project.groups ?? []).map((g) => g.name) }; });

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
});

test("Space past the end plays again from where the playhead was set", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Short.wav", mimeType: "audio/wav", buffer: sineWav(1, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Short");
  const start = (await ses(page)).playhead;
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Space");
  await expect.poll(async () => (await ses(page)).playing).toBe(true);
  // It plays to the end and stops there.
  await expect.poll(async () => (await ses(page)).playing, { timeout: 8000 }).toBe(false);
  expect((await ses(page)).playhead).toBeGreaterThan(start);
  await page.keyboard.press("Space");
  await expect.poll(async () => (await ses(page)).playing).toBe(true);
  // It started over from the place it was set, not past the end.
  const now = await ses(page);
  expect(now.playhead).toBeLessThan(start + now.rate);
  await page.keyboard.press("Space");
  // There is no Bar 1 button: the pre-roll is simply there.
  await expect(page.getByTestId("bar-one")).toHaveCount(0);
});

test("faders are white, crimson, blue-teal and green; group buses come from the blue + and take channels", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Kick.wav", mimeType: "audio/wav", buffer: sineWav(1, 60) }, { name: "Snare.wav", mimeType: "audio/wav", buffer: sineWav(1, 200) }]);
  await expect(page.getByTestId("channel-1")).toContainText("Snare");
  await page.keyboard.press("@");
  await expect.poll(async () => page.evaluate(() => (window as unknown as S).mdSession.room)).toBe("desk");
  // The blue-teal + sits between the master and the auxes.
  const order = await page.evaluate(() => [...document.querySelectorAll(".md-desk > [role=list]")].map((e) => e.getAttribute("aria-label")));
  expect(order).toEqual(["Channels", "Master", "Group buses", "Auxes"]);
  await page.getByRole("button", { name: "New group bus" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await expect.poll(async () => (await ses(page)).groups).toEqual(["Group 1"]);
  const cap = (sel: string) => page.locator(`${sel} .md-cap`).first().evaluate((e) => getComputedStyle(e).getPropertyValue("--c").trim().toLowerCase());
  expect(await cap('[aria-label^="Channel 1"]')).toBe("#f3eef2");
  expect(await cap(".md-master")).toBe("#e0284f");
  expect(await cap('[aria-label^="Group bus G1"]')).toBe("#22b8c8");
  expect(await cap('[aria-label^="Aux A1"]')).toBe("#3fd18a");
  const strip = (name: string) => page.getByRole("listitem", { name });
  // Each kind's own colour, and a tinted, darker strip.
  const bg = (name: string) => strip(name).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await bg("Group bus G1, Group 1")).toBe("rgb(13, 29, 32)");
  expect(await bg("Aux A1, Aux 1")).toBe("rgb(13, 31, 21)");
  expect(await page.locator(".md-master").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(33, 12, 19)");
  // The format switch draws its three choices, named for screen readers.
  for (const name of ["Mono", "Stereo", "Binaural"]) {
    const b = page.getByRole("radio", { name: new RegExp(`^${name}`) });
    await expect(b.locator("svg")).toHaveCount(1);
    expect((await b.innerText()).trim()).not.toContain(name.slice(0, 3));
  }
  // Send Kick to the group from its output button, then back.
  await strip("Channel 1, Kick").getByTestId("strip-out").click();
  await page.getByRole("menuitem", { name: /G1 · Group 1/ }).click();
  await expect.poll(async () => (await ses(page)).outs).toEqual([expect.any(String), null]);
  await expect(strip("Channel 1, Kick").getByTestId("strip-out")).toHaveText("→ G1");
  // The group takes the live modules only.
  await strip("Group bus G1, Group 1").getByRole("button", { name: /Add module to Group 1/ }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["EQ", "Compressor", "Saturation"]);
  await page.keyboard.press("Escape");
  // ⌘Z undoes the routing as one step.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await ses(page)).outs).toEqual([null, null]);
});
