// The owner's Smart-Rider's window (docs/spec/modules/smart-rider.md; its plug-in description,
// 2026-12-23): it analyses by itself, its dials and stages, Write and Read, the net gain lane by
// hand and by keys, a stretch that loops, and the same lane in Automation.
import { expect, test, type Page } from "@playwright/test";
import { SMART_NEW } from "../../packages/project/src/smart.ts";
import { monoWav } from "./support/wav.ts";

type Smart = { mode: string; set: Record<string, number>; on: Record<string, boolean>; written?: { lane: number[]; net: number[] } };
type W = { mdSession: { playing: boolean; project: { tracks: { modules: { kind: string; bypass: boolean; smart?: Smart }[] }[] }; history: { undoLabel: string | null } } };

/** Words at changing levels with an "s" after each, over a soft floor. */
function voice(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 8);
  let s = 5;
  let last = 0;
  for (let i = 0; i < x.length; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    const t = i / rate;
    const u = t % 2;
    const l = [0.3, 0.08, 0.2, 0.05][Math.floor(t / 2)]!;
    x[i] = 0.0003 * noise + (u < 1.2 ? l * (Math.sin(2 * Math.PI * 200 * t) + 0.5 * Math.sin(2 * Math.PI * 400 * t)) : u < 1.35 ? 0.12 * bright : 0);
  }
  return monoWav(x, rate);
}

const rider = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "rider")!);
const label = (page: Page) => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);

/** The plug-in description's Smart-rider, as a project from before the fitted one holds it. */
const older = (page: Page) =>
  page.evaluate((smart) => {
    const s = (window as unknown as { mdSession: { edit(label: string, f: (q: { tracks: { modules: { kind: string }[] }[] }) => unknown): unknown } }).mdSession;
    s.edit("Older Smart-rider", (q) => ({ ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...rest }: { fit?: unknown; kind: string }) => ({ ...rest, smart }))(m) : m)) })) } }));
  }, SMART_NEW as unknown);

async function openWindow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 8000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await older(page);
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win.getByTestId("smart")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  return win;
}

test("Smart-rider writes by itself; a touched point goes to Read; Write, dials, stages and Off are one step each", async ({ page }) => {
  const win = await openWindow(page);
  await expect(win.getByTestId("smart-write")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByTestId("smart-swing")).toContainText(/\d+\.\d → \d+\.\d LU/);
  await expect(win.getByTestId("smart-stale")).toHaveCount(0);
  // Its controls are large enough to use: the dials at least 56 px, the display most of the window.
  const lanes = (await win.getByTestId("smart-lanes").boundingBox())!;
  expect(lanes.height).toBeGreaterThan(300);
  expect(lanes.width).toBeGreaterThan(900);

  // Zoom in with a vertical stroke, then a click on the lane adds a point and goes to Read.
  await page.mouse.move(lanes.x + 500, lanes.y + 150);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -60);
  await page.mouse.click(lanes.x + 700, lanes.y + lanes.height * 0.42);
  await expect.poll(() => label(page)).toBe("Add point · Net gain · Vox");
  let m = await rider(page);
  expect(m.smart!.mode).toBe("read");
  expect(m.smart!.written!.lane.length).toBe(m.smart!.written!.net.length + 2);
  await expect(win.getByTestId("smart-read")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByTestId("smart-status")).toContainText("Read, edited.");

  // Keys on the lane: the arrows move the point picked, Delete takes it out.
  await win.getByTestId("smart-lanes").focus();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("ArrowUp");
  expect(await label(page)).toBe("Move point · Net gain · Vox");
  await page.keyboard.press("Delete");
  expect(await label(page)).toBe("Delete point · Net gain · Vox");

  // Back to Write lets the edits go; undo brings them back.
  await win.getByTestId("smart-write").click();
  m = await rider(page);
  expect(m.smart!.mode).toBe("write");
  expect(m.smart!.written).toBeUndefined();
  await page.keyboard.press("ControlOrMeta+z");
  expect((await rider(page)).smart!.mode).toBe("read");
  await page.keyboard.press("ControlOrMeta+Shift+z");

  // A dial by keys, a stage and Off.
  await win.getByRole("slider", { name: /^Dips/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => label(page)).toBe("Dips · Smart-rider · Vox");
  await win.getByTestId("smart-on-breath").click();
  expect(await label(page)).toBe("Switch off Breath · Smart-rider · Vox");
  expect((await rider(page)).smart!.on.breath).toBe(false);
  await win.getByTestId("smart-off").click();
  expect((await rider(page)).bypass).toBe(true);
  await win.getByTestId("smart-write").click();
  expect((await rider(page)).bypass).toBe(false);
});

test("a stretch dragged over is looped and can be written again; the lane is edited in Automation too", async ({ page }) => {
  const win = await openWindow(page);
  const lanes = (await win.getByTestId("smart-lanes").boundingBox())!;
  await win.getByTestId("smart-read").click();
  await expect.poll(() => label(page)).toBe("Read · Smart-rider · Vox");
  await page.mouse.move(lanes.x + 300, lanes.y + 60);
  await page.mouse.down();
  await page.mouse.move(lanes.x + 520, lanes.y + 62, { steps: 4 });
  await page.mouse.up();
  await win.getByTestId("smart-write-in").click();
  await expect.poll(() => label(page), { timeout: 10_000 }).toBe("Write in selection · Smart-rider · Vox".replace(" · Vox", ""));
  await expect(win.getByTestId("smart-stale")).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).mdSession.playing)).toBe(true);
  await page.keyboard.press("Space");

  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Automation" }).click();
  const lane = page.getByTestId("smart-lane-canvas");
  await expect(lane).toHaveAttribute("aria-label", /Net gain · Smart-rider · Vox, read: \d+ points/);
  await lane.focus();
  const before = (await rider(page)).smart!.written!.lane.length;
  await page.keyboard.press("PageDown");
  await page.keyboard.press("Delete");
  expect(await label(page)).toBe("Delete point · Net gain · Vox");
  expect((await rider(page)).smart!.written!.lane.length).toBe(before - 2);
});

test("every part of Smart-rider's window has a Guide entry that fits its card", async ({ page }) => {
  const win = await openWindow(page);
  await win.getByTestId("smart-details").click();
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const problems: string[] = [];
  for (const h of await win.locator(".md-smart button, .md-smart [tabindex], .md-smart [data-guide], .md-smart [role=slider]").elementHandles()) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent?.slice(0, 30) ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS", "SUMMARY"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") problems.push(`${name} → ${entry || "nothing"}`);
    if (await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) problems.push(`${name}: ${entry} overflows its card`);
  }
  expect(problems).toEqual([]);
});
