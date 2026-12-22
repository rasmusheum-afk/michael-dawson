// Everything fits the screen (owner's list, 2026-12-21; docs/spec/rooms/desk.md): at laptop sizes
// nothing sticks out of the page, a full strip keeps its fader, M, S and name in view, and no
// module window is cut off at its side.
import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

type S = {
  project: { tracks: { id: string; modules: { id: string }[]; clips: { id: string }[] }[] };
  view: Record<string, unknown>;
  setView(v: Record<string, unknown>): void;
  setWindows(w: { strip: string; key: string }[]): void;
  addFx(kind: string): void;
  goTo(t: { kind: "action"; action: string }): void;
};
const act = (page: Page, action: string) => page.evaluate((a) => (window as unknown as { mdSession: S }).mdSession.goTo({ kind: "action", action: a }), action);

/** What sticks out of the page or out of the side of its window. */
const outside = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const name = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim().slice(0, 40) ?? e.tagName;
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push("the page is wider than the screen");
    if (document.documentElement.scrollHeight > innerHeight + 1) out.push("the page is taller than the screen");
    for (const w of document.querySelectorAll(".md-win")) {
      const r = w.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`window ${name(w)}`);
      const body = w.querySelector(".md-wbody");
      if (body && body.scrollWidth > body.clientWidth + 1) out.push(`${name(w)} is cut off at its side`);
    }
    for (const e of document.querySelectorAll(".md-strip .md-fx, .md-strip .md-ms, .md-strip .md-name")) {
      const r = e.getBoundingClientRect();
      if (r.bottom > innerHeight + 1) out.push(`${name(e)} is below the screen`);
    }
    return out;
  });

for (const [width, height] of [[1440, 900], [1280, 720], [1024, 700]] as const) {
  test(`fits ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
    await page.getByTestId("import-input").setInputFiles([{ name: "Voice.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
    await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: S }).mdSession.project.tracks.length)).toBe(1);
    expect(await outside(page)).toEqual([]);

    for (const kind of ["reverb", "chorus", "pitch", "noise", "spectral"]) {
      await page.evaluate(() => {
        const s = (window as unknown as { mdSession: S }).mdSession;
        s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] });
      });
      await page.keyboard.press("f");
      await page.evaluate((k) => (window as unknown as { mdSession: S }).mdSession.addFx(k), kind);
      await expect(page.locator(".md-win")).toBeVisible();
      expect(await outside(page), kind).toEqual([]);
      await page.locator(".md-win").getByRole("button", { name: "Discard" }).click();
      await expect(page.locator(".md-win")).toBeHidden();
      await page.keyboard.press("Escape");
    }

    await act(page, "desk");
    const add = page.getByRole("button", { name: "Add module to Voice" });
    for (let i = 0; i < 7; i++) {
      await add.click();
      await page.locator("[role=menu] [role=menuitem]").nth(i).click();
      await page.evaluate(() => {
        const s = (window as unknown as { mdSession: S }).mdSession;
        const t = s.project.tracks[0]!;
        s.setWindows([{ strip: t.id, key: t.modules[t.modules.length - 1]!.id }]);
      });
      await expect(page.locator(".md-win")).toBeVisible();
      expect(await outside(page), `module ${i + 1}`).toEqual([]);
      await page.evaluate(() => (window as unknown as { mdSession: S }).mdSession.setWindows([]));
    }
    expect(await outside(page)).toEqual([]);

    // The Guide's bar leaves Play free.
    await page.keyboard.press("h");
    const bar = (await page.locator(".md-guide-bar").boundingBox())!;
    const play = (await page.getByRole("button", { name: "Play", exact: true }).first().boundingBox())!;
    expect(bar.y).toBeGreaterThan(play.y + play.height);
    expect(bar.x + bar.width).toBeLessThanOrEqual(width);
  });
}
