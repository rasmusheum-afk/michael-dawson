import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Sidechain in one gesture … dragging another channel onto the
// Compressor tile, with the source named on the tile", and the Volume shaper (yellow).

const undo = (page: Page) => page.evaluate(() => (window as unknown as { mdSession: { history: { undoLabel: string } } }).mdSession.history.undoLabel);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("drag Kick onto Pad's Compressor keys it; the Volume shaper takes Kick the same way and draws its envelope", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles([
    { name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(3, 300) },
    { name: "Kick.wav", mimeType: "audio/wav", buffer: sineWav(3, 60, 48_000, 0.8) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Kick");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Pad" }).click();
  await page.getByRole("menuitem", { name: "Compressor" }).click();
  const kickHead = page.getByRole("listitem", { name: /Channel 2, Kick/ }).locator(".md-head");
  const comp = page.getByRole("button", { name: /^Compressor, Pad/ });
  await kickHead.dragTo(comp);
  await expect.poll(() => undo(page)).toBe("Sidechain · Kick → Compressor · Pad");
  await expect(page.getByRole("button", { name: /^Compressor, keyed from Kick, Pad/ })).toBeVisible();
  await expect(page.locator(".md-keyname").first()).toHaveText("← Kick");
  // The Volume shaper, in the + menu, yellow.
  await page.getByRole("button", { name: "Add module to Pad" }).click();
  await page.getByRole("menuitem", { name: "Volume shaper" }).click();
  await expect.poll(() => undo(page)).toBe("Add Volume shaper · Pad");
  const shaper = page.getByRole("button", { name: /^Volume shaper, Pad/ });
  await expect(shaper).toHaveCSS("--h", "52");
  await kickHead.dragTo(shaper);
  await expect.poll(() => undo(page)).toBe("Sidechain · Kick → Volume shaper · Pad");
  await page.getByRole("button", { name: /^Volume shaper, keyed from Kick, Pad/ }).click();
  const win = page.getByRole("dialog", { name: /^Volume shaper/ });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("shaper-sources")).toContainText("Triggered by Kick.");
  await expect(win.getByTestId("shaper-envelope")).toHaveAttribute("aria-label", /down −12 dB at its deepest, 3 points, from the dials/);
  // A dial is one step; a double-click on the envelope adds a point and makes it drawn.
  await win.getByTestId("shaper-releaseMs").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => undo(page)).toBe("Release · Volume shaper · Pad");
  const box = (await win.getByTestId("shaper-envelope").boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * 0.6, box.y + box.height * 0.4);
  await expect.poll(() => undo(page)).toBe("Add envelope point · Volume shaper · Pad");
  await expect(win.getByTestId("shaper-envelope")).toHaveAttribute("aria-label", /4 points, drawn by hand/);
  await win.getByTestId("shaper-to-dials").click();
  await expect(win.getByTestId("shaper-envelope")).toHaveAttribute("aria-label", /from the dials/);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: "test-results/volume-shaper.png" });
  // Playing with the window open, it follows the playhead from channels rendered once ahead, not
  // 3.5 s of each rendered on the page's thread every 50 ms (a bug scan of revision 8).
  const renders = () => page.evaluate(() => (window as unknown as { mdSession: { shaperRenders: number } }).mdSession.shaperRenders);
  const before = await renders();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { playing: boolean } }).mdSession.playing)).toBe(true);
  await page.waitForTimeout(2000);
  await page.keyboard.press("Space");
  expect((await renders()) - before).toBeLessThanOrEqual(4);
  // New audio in the page with the project unchanged (a clip's processed render landing, a file
  // decoded) is read again, not kept from before it came (the engine review of the fix above):
  // Kick's audio swapped for silence leaves the window with no trigger.
  type T = { mdSession: { project: { tracks: { id: string; name: string; clips: { source: string }[]; modules: { id: string; kind: string }[] }[] }; audio: Map<string, unknown>; engine: { load(x: Float32Array): unknown }; peaksVersion: number; shaperView(strip: string, module: string): { at: number | null; message: string | null } | null } };
  const seen = await page.evaluate(() => {
    const s = (window as unknown as T).mdSession;
    const pad = s.project.tracks.find((t) => t.name === "Pad")!;
    const sh = pad.modules.find((m) => m.kind === "shaper")!;
    const before = s.shaperView(pad.id, sh.id);
    s.audio.set(s.project.tracks.find((t) => t.name === "Kick")!.clips[0]!.source, { channels: [s.engine.load(new Float32Array(3 * 48_000))] });
    s.peaksVersion++;
    return { before, after: s.shaperView(pad.id, sh.id) };
  });
  expect(seen.before?.at).not.toBeNull();
  expect(seen.after).toMatchObject({ at: null, message: "no trigger in the last 2 s" });
});
