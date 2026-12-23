// Revision 10 (owner's notes, 2026-12-23; docs/spec/rooms/desk.md, docs/spec/modules/aux.md): the
// module windows keep their controls at full size and scroll, their words are in H, and the Send
// window has one size whatever it holds.
import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

type S = {
  project: { tracks: { id: string; clips: { id: string }[]; sends: unknown[] }[] };
  view: Record<string, unknown>;
  setView(v: Record<string, unknown>): void;
  setWindows(w: { strip: string; key: string }[]): void;
  addFx(kind: string): void;
};

async function start(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: S }).mdSession.project.tracks.length)).toBe(1);
}

async function openFx(page: Page, kind: string) {
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] });
  });
  await page.keyboard.press("f");
  await page.evaluate((k) => (window as unknown as { mdSession: S }).mdSession.addFx(k), kind);
}

test("the Send window keeps one size and nothing in it moves, whatever is sent", async ({ page }) => {
  await start(page);
  await page.getByRole("tab", { name: "Desk" }).click();
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "New aux" }).click();
  // The strip keeps one line for the names, so its tiles stay where they are too.
  const pan = page.getByRole("button", { name: /^Pan\+.*Voice/ }).first();
  const tileAt = (await pan.boundingBox())!;
  await page.getByRole("button", { name: /^Send, no sends, Voice/ }).click();
  const win = page.getByRole("dialog", { name: /^Send, channel/ });
  const places = () =>
    win.evaluate((w) =>
      [w, ...w.querySelectorAll(".md-send, .md-send-row, .md-send-top > *, .md-comp > *, .md-tab")].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map((v) => Math.round(v)).join(" ");
      }),
    );
  const before = await places();
  expect(before.length).toBeGreaterThan(20);

  // Before a send is raised its settings rest, and say why.
  const hp = win.getByRole("slider", { name: "High-pass, Voice to Aux 1" });
  await expect(hp).toHaveAttribute("aria-disabled", "true");
  await hp.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("toast")).toHaveText("Raise this send first: its settings act on what it sends.");

  const send = win.getByRole("slider", { name: "Send to Aux 1, Voice" });
  await send.focus();
  await page.keyboard.press("Home"); // 0 dB
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: S }).mdSession.project.tracks[0]!.sends.length)).toBe(1);
  await expect(hp).not.toHaveAttribute("aria-disabled", "true");
  expect(await places()).toEqual(before);
  await win.getByRole("radio", { name: "Mono" }).first().click();
  await win.getByRole("radio", { name: "Tone + Level" }).click();
  await expect(win.getByTestId("send-comp-state")).not.toBeEmpty();
  expect(await places()).toEqual(before);
  await expect(win.getByTestId("send-comp-state")).toHaveText(/Solved/, { timeout: 60_000 });
  expect(await places()).toEqual(before);
  expect(await pan.boundingBox()).toEqual(tileAt);
});

for (const [w, h] of [[1440, 900], [1280, 720]] as const) {
  test(`the EQ's Sweep panel shows all its buttons at ${w} × ${h}`, async ({ page }) => {
    await start(page, w, h);
    await page.getByRole("tab", { name: "Desk" }).click();
    await page.getByRole("button", { name: "Add module to Voice" }).click();
    await page.getByRole("menuitem", { name: "EQ", exact: true }).click();
    await page.getByRole("button", { name: "EQ, Voice" }).click();
    const panel = page.locator(".md-geq-sweep");
    await expect(panel).toBeVisible();
    const size = await panel.evaluate((e) => [e.scrollHeight, e.clientHeight]);
    expect(size[0]!, "the panel's own content").toBeLessThanOrEqual(size[1]! + 1);
  });
}

for (const [w, h] of [[1440, 900], [1280, 720]] as const) {
  test(`dials and displays keep their size at ${w} × ${h}, the window scrolls and its words are in H`, async ({ page }) => {
    await start(page, w, h);
    for (const [kind, display, least] of [["chorus", "chorus-timeline", 256], ["reverb", "reverb-stage", 220], ["spectral", "spectral-display", 300], ["noise", "noise-spectrogram", 320]] as const) {
      await openFx(page, kind);
      const win = page.locator(".md-win");
      await expect(win).toBeVisible();
      await expect.poll(async () => (await win.getByTestId(display).boundingBox())?.height ?? 0, { message: kind }).toBeGreaterThanOrEqual(least);
      const small = await win.evaluate((el) => [...el.querySelectorAll(".md-pp-knob:not(.md-pp-mini) svg")].map((x) => x.getBoundingClientRect().width).filter((x) => x < 56));
      expect(small, kind).toEqual([]);
      const body = win.locator(".md-wbody");
      expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === "auto"), kind).toBe(true);
      await win.getByRole("button", { name: "Discard" }).click();
      await expect(win).toBeHidden();
      await page.keyboard.press("Escape");
    }
    // H at the window's name says what the module is for.
    await openFx(page, "noise");
    await page.keyboard.press("F1");
    await page.locator(".md-win header b").hover();
    await expect(page.getByTestId("guide-card")).toHaveAttribute("data-entry", "noise-about");
  });
}
