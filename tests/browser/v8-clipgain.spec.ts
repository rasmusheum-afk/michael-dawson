import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Version 8, the owner's list: "Add clip-gain in FX. A line shows up over the clips (and their
// waveforms). By default it's flat. The user can use Bézier-style points to add a gain curve and
// render. It does not show up in Automation."

type P = { at: number; db: number; bend?: number };
type S = { mdSession: { project: { tracks: { clips: { id: string; effects: { kind: string; points?: P[] }[] }[]; lanes: unknown[] }[] }; view: Record<string, unknown>; setView(v: unknown): void; history: { undoLabel: string | null } } };
const R = 48_000;
const undo = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);
const points = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "gaincurve")?.points ?? null);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("Clip gain in FX: a flat line over the clip, points added, moved and bowed, then rendered", async ({ page }) => {
  await page.goto("/");
  const x = new Float32Array(R * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / R);
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: monoWav(x, R) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  await page.evaluate(() => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] });
  });
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("f");
  await expect(page.getByTestId("fx-card")).toBeVisible();
  await page.getByTestId("fx-add-gaincurve").click();
  expect(await undo(page)).toBe("Add Clip gain · Gtr");
  const line = page.getByTestId("gain-line");
  await expect(line).toHaveAttribute("aria-label", /flat at 0 dB/);
  expect(await points(page)).toEqual([]);
  // Double-click the line: a point where it was, at 0 dB.
  const hit = (await page.locator("[data-testid^=gain-line-hit-]").first().boundingBox())!;
  const mid = hit.y + hit.height / 2;
  await page.mouse.dblclick(hit.x + hit.width * 0.25, mid);
  expect(await undo(page)).toBe("Add clip gain point · Gtr");
  await page.mouse.dblclick(hit.x + hit.width * 0.75, mid);
  expect((await points(page))!.map((p) => p.db)).toEqual([0, 0]);
  // Drag the second point down: one step.
  const p1 = (await page.getByTestId("gain-point-1").boundingBox())!;
  await page.mouse.move(p1.x + p1.width / 2, p1.y + p1.height / 2);
  await page.mouse.down();
  await page.mouse.move(p1.x + p1.width / 2, p1.y + p1.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  expect(await undo(page)).toBe("Move clip gain point · Gtr");
  const after = (await points(page))!;
  expect(after[1]!.db).toBeLessThan(-3);
  // The keyboard: ↓ on a focused point takes it down 0.5 dB.
  await page.getByTestId("gain-point-0").focus();
  await page.keyboard.press("ArrowDown");
  expect((await points(page))![0]!.db).toBe(-0.5);
  // ⌥-drag the segment between them bows it.
  const a = (await page.getByTestId("gain-point-0").boundingBox())!;
  const b = (await page.getByTestId("gain-point-1").boundingBox())!;
  const sx = (a.x + b.x) / 2 + a.width / 2;
  const sy = (a.y + b.y) / 2 + a.height / 2;
  await page.keyboard.down("Alt");
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx, sy + 15, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(await undo(page)).toBe("Bow clip gain · Gtr");
  // The middle follows the pointer: down on a falling segment makes it fall early.
  expect((await points(page))![0]!.bend).toBeLessThan(0);
  await expect(line).toHaveAttribute("aria-label", /2 points, from −\d+\.\d dB to −0\.5 dB/);
  // It is not a lane.
  expect(await page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.lanes.length)).toBe(0);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/clip-gain.png" });
  await page.getByTestId("fx-render").click();
  await expect.poll(() => undo(page), { timeout: 30_000 }).toBe("Render Clip gain · Gtr");
  await expect(line).toHaveCount(0);
});

test("A clip's gain line moves with the clip: a nudge keeps its points and draws them where the clip went", async ({ page }) => {
  // The bug scan of revision 8: the line's points were timeline samples, so a clip moved out from
  // under its own line. They are now samples of its recording (format 41).
  await page.goto("/");
  const x = new Float32Array(R * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / R);
  await page.getByTestId("import-input").setInputFiles([{ name: "Gtr.wav", mimeType: "audio/wav", buffer: monoWav(x, R) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  const start = () => page.evaluate(() => ((window as unknown as S).mdSession.project.tracks[0]!.clips[0]! as unknown as { start: number }).start);
  await page.evaluate(() => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] });
  });
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("f");
  await page.getByTestId("fx-add-gaincurve").click();
  const hit = (await page.locator("[data-testid^=gain-line-hit-]").first().boundingBox())!;
  await page.mouse.dblclick(hit.x + hit.width * 0.25, hit.y + hit.height / 2);
  expect(await undo(page)).toBe("Add clip gain point · Gtr");
  const kept = (await points(page))!;
  expect(kept).toHaveLength(1);
  const at0 = await start();
  const clipX0 = (await page.locator("[data-testid^=gain-line-hit-]").first().boundingBox())!.x;
  const pointX0 = (await page.getByTestId("gain-point-0").boundingBox())!.x;
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(start).toBeGreaterThan(at0);
  expect(await points(page)).toEqual(kept);
  const clipX1 = (await page.locator("[data-testid^=gain-line-hit-]").first().boundingBox())!.x;
  const pointX1 = (await page.getByTestId("gain-point-0").boundingBox())!.x;
  expect(clipX1 - clipX0).toBeGreaterThan(5);
  expect(Math.abs(pointX1 - pointX0 - (clipX1 - clipX0))).toBeLessThan(1);
});
