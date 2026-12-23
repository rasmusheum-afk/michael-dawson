import { expect, test, type Page } from "@playwright/test";
import { monoWav } from "./support/wav.ts";

// Phase 6, Smart-rider (docs/spec/modules/smart-rider.md; pp. 67–69): added on a channel, it
// analyses in the background, lists what it found, and the review keys pin rides; hold B and D.

type W = { mdSession: { project: { tracks: { modules: { kind: string; pins?: unknown[] }[] }[] }; history: { undoLabel: string | null }; riderAudition?: { mode: string } } };

/** A sung line with a loud phrase and two planted clicks. */
function voice(): Buffer {
  const rate = 48_000;
  const x = new Float32Array(rate * 6);
  for (const [a, b, g] of [[0.2, 1.8, 0.5], [2.2, 3.8, 1], [4.2, 5.8, 0.5]] as const) {
    for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) {
      const t = i / rate;
      x[i] = 0.3 * g * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 440 * t));
    }
  }
  for (const c of [1.1, 4.9]) for (let j = 0; j < 20; j++) x[Math.round(c * rate) + j]! += j % 2 ? -0.9 : 0.9;
  return monoWav(x, rate);
}

/** The Smart-rider of revision 9 and earlier, as an older project holds it (the new one:
 *  smart.spec.ts). */
const older = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { mdSession: { edit(label: string, f: (q: { tracks: { modules: { kind: string }[] }[] }) => unknown): unknown } }).mdSession;
    s.edit("Older Smart-rider", (q) => ({ ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ smart: _s, ...rest }: { smart?: unknown; kind: string }) => rest)(m) : m)) })) } }));
  });

const pins = (page: Page) => page.evaluate(() => ((window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.pins ?? []).length);

test("Smart-rider finds the clicks and levels the loud phrase with the loudness leveler's curve; N, Return and Delete pin rides; X, B and D", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await older(page);
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win).toBeVisible();
  await expect(win.getByTestId("rider-reads")).toContainText("Reads: after the clips · Writes: fader lane");
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done\. Ride written to the fader lane/, { timeout: 15_000 });
  // Owner's list, 2026-12-20: a new Smart-rider levels and balances sibilance and breaths; pops and
  // clicks, the curve's settings and the figures wait under Detail, its detector off. Found all the
  // same: switching it on lists them without a new analysis.
  await expect(win.getByRole("slider", { name: "Curve point spacing" })).toBeHidden();
  await expect(win.getByTestId("rider-chip-click")).toHaveCount(0);
  // Version 8 (owner's list): three jobs and Range, no more, until Detail opens.
  const shown = await win.locator("aside").getByRole("slider").evaluateAll((xs) => xs.filter((x) => (x as HTMLElement).offsetParent !== null).map((x) => x.getAttribute("aria-label")?.split(",")[0]));
  expect(shown).toEqual(["Leveling amount", "Tail-lift", "Balance tonal and non-tonal", "Range"]);
  await expect(win.getByTestId("rider-speed-slow")).toBeHidden();
  await win.getByTestId("rider-detail").locator("summary").click();
  await expect(win.getByRole("slider", { name: "Curve point spacing" })).toBeVisible();
  await win.getByRole("button", { name: "Pops and clicks", exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Switch on Pops and clicks · Smart-rider · Vox");
  await expect(win.getByRole("slider", { name: "Tail-lift" })).toBeVisible();
  await expect(win.getByRole("slider", { name: "Balance tonal and non-tonal" })).toBeVisible();
  await expect(win.getByTestId("rider-speed-slow")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByRole("slider", { name: "Drop for sibilance and breaths" })).toHaveAttribute("aria-valuetext", "10 ms");
  // The artifact's lanes and figures, for the whole ride: the loud phrase is cut toward the mean.
  await expect(win.getByTestId("rider-lanes")).toHaveAttribute("role", "application");
  const stats = win.getByTestId("rider-stats");
  await expect(stats).toContainText("Mean loudness");
  // (This line's phrases sit in digital silence: the artifact's own curve lifts each phrase's
  // start, where the 400 ms window fills, and the deviation grows; the figure says so.)
  await expect(stats).toContainText(/Reduction÷\d+\.\d\dtarget ÷3Gain range/);
  await expect(win.getByTestId("rider-net")).toContainText("deepest cut −");
  // What it found besides the curve: the two clicks, and no phrases (the curve takes their place).
  await expect(win.getByTestId("rider-chip-click")).toHaveText("Clicks 2");
  await expect(win.getByTestId("rider-chip-phrase")).toHaveCount(0);
  await win.getByTestId("rider-chip-click").click();
  await expect(win.getByRole("option")).toHaveCount(2);
  // What it is doing sits in the right column under Leveling, the figures under Detail.
  const side = win.locator("aside");
  await expect(side.getByTestId("rider-state")).toBeVisible();
  await expect(side.getByTestId("rider-stats")).toBeVisible();
  const [lv, st] = await Promise.all([side.getByRole("group", { name: "Leveling", exact: true }).boundingBox(), side.getByTestId("rider-state").boundingBox()]);
  expect(st!.y).toBeGreaterThan(lv!.y);
  await expect(win.getByTestId("rider-hint")).toContainText("? shows every key.");

  // Leveling: an arrow on a setting is one step, and the curve is made again.
  const label = () => page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel);
  const lev = () => page.evaluate(() => ((window as unknown as W).mdSession.project.tracks[0]!.modules.find((m) => m.kind === "rider") as unknown as { leveler: { deviation: number } }).leveler.deviation);
  await win.getByRole("slider", { name: "Leveling amount" }).focus();
  await page.keyboard.press("ArrowRight");
  expect(await lev()).toBe(3.5);
  expect(await label()).toBe("Leveling amount · Smart-rider · Vox");
  await expect(stats).toContainText("target ÷3.5");
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done/, { timeout: 15_000 });
  await page.keyboard.press("ControlOrMeta+z");
  expect(await lev()).toBe(3);

  // Leveling's own switch is one step, named for it.
  await win.getByRole("button", { name: "Leveling", exact: true }).click();
  expect(await label()).toBe("Switch off Leveling · Smart-rider · Vox");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByRole("button", { name: "Leveling", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Switching a detector off only scales its rides: nothing is analysed again.
  await win.getByRole("button", { name: "Pops and clicks", exact: true }).click();
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done/);
  await expect(win.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(win.getByRole("option")).toHaveCount(2);

  // The review: the clicks shown, step to the first with N, Return pins it as it is.
  await win.getByTestId("rider-events").focus();
  await page.keyboard.press("n");
  await expect(win.getByRole("option", { selected: true })).toContainText("0:05.90");
  await page.keyboard.press("Enter");
  expect(await pins(page)).toBe(1);
  expect(await label()).toBe("Accept ride · Click at 0:05.90 · Smart-rider · Vox");
  await expect(win.getByRole("option", { selected: true })).toContainText("pinned");
  // A depth beyond Range is refused in words and changes nothing.
  const before = await label();
  const depth = win.getByRole("spinbutton", { name: "Ride at its deepest in dB" });
  await depth.fill("30");
  await depth.press("Enter");
  await expect(page.getByTestId("status")).toContainText("This ride goes from −18 to +18 dB (Range).");
  expect(await label()).toBe(before);
  // The refusal's toast shakes its red outline for half a second.
  const toast = page.getByTestId("toast");
  await expect(toast).toHaveAttribute("data-refusal", "true");
  expect(await toast.evaluate((e) => [getComputedStyle(e).animationName, getComputedStyle(e).animationDuration])).toEqual(["md-refuse", "0.5s"]);
  // ↑ and ↓ step the list as N and P do.
  await win.getByTestId("rider-events").focus();
  await page.keyboard.press("ArrowDown");
  await expect(win.getByRole("option", { selected: true })).toContainText(/0:09\.\d\d/);
  await page.keyboard.press("ArrowUp");
  await expect(win.getByRole("option", { selected: true })).toContainText("0:05.90");
  // N to the second, Delete dismisses it (pinned flat).
  await win.getByTestId("rider-events").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("Delete");
  expect(await pins(page)).toBe(2);
  await expect(win.getByRole("option", { selected: true })).toContainText("0.0 dB");
  // Delete on a pinned one gives it back.
  await page.keyboard.press("Delete");
  expect(await pins(page)).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await pins(page)).toBe(2);

  // X switches Original and Processed; B and D are holds: held, they change what plays;
  // released, they go back to what X chose.
  const heard = () => page.evaluate(() => (window as unknown as W).mdSession.riderAudition?.mode ?? null);
  await page.keyboard.press("x");
  await expect.poll(heard).toBe("bypass");
  await expect(win.getByTestId("rider-original")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.down("d");
  await expect.poll(heard).toBe("removed");
  await page.keyboard.up("d");
  await expect.poll(heard).toBe("bypass");
  await page.keyboard.press("x");
  await expect.poll(heard).toBe(null);
  await page.keyboard.down("b");
  await expect.poll(heard).toBe("bypass");
  await page.keyboard.up("b");
  await expect.poll(heard).toBe(null);
  await page.keyboard.down("d");
  await expect.poll(heard).toBe("removed");
  // Released with the focus elsewhere, the hold still ends.
  await page.getByRole("tab", { name: "Desk" }).focus();
  await page.keyboard.up("d");
  await expect.poll(heard).toBe(null);
  // Held by pointer: Hold B, then Hold D. The focus leaving B never ends the hold on D.
  const holdB = win.getByTestId("rider-hold-b");
  const holdD = win.getByTestId("rider-hold-d");
  await holdB.hover();
  await page.mouse.down();
  await expect.poll(heard).toBe("bypass");
  await page.mouse.up();
  await expect.poll(heard).toBe(null);
  await holdD.hover();
  await page.mouse.down();
  await expect.poll(heard).toBe("removed");
  await page.waitForTimeout(150);
  expect(await heard()).toBe("removed");
  await expect(win.getByTestId("rider-difference")).toBeVisible();
  await page.mouse.up();
  await expect.poll(heard).toBe(null);

  // ⌥-click on a pinned region in the lanes gives it back, named by the event it covers (as its
  // row names it); one step.
  const f = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { id: string; modules: { kind: string; pins?: { from: number; to: number }[] }[] }[] }; riderLanes(id: string): { from: number; rate: number; view: { level: { length: number } } } } }).mdSession;
    const t = s.project.tracks[0]!;
    const lv = s.riderLanes(t.id);
    const pin = [...t.modules.find((m) => m.kind === "rider")!.pins!].sort((a, b) => b.from - a.from)[0]!;
    const a = Math.round((lv.from * 1000) / lv.rate);
    return (((pin.from + pin.to) / 2) * 1000 / lv.rate - a) / (lv.view.level.length - a);
  });
  const second = (await win.getByRole("option").nth(1).locator("span").first().textContent())!;
  const box = (await win.getByTestId("rider-lanes").boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.click(box.x + f * box.width, box.y + box.height - 12);
  await page.keyboard.up("Alt");
  expect(await label()).toBe(`Give back ride at ${second} · Smart-rider · Vox`);
  expect(await pins(page)).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  expect(await pins(page)).toBe(2);
  await page.screenshot({ path: "test-results/rider-window.png" });

  // The Automation room draws the ride under the channel's fader; ⌥-click a pinned region gives it back.
  await page.getByRole("tab", { name: "Automation" }).click();
  const ride = page.getByTestId("ride-lane").locator("canvas");
  await expect(ride).toHaveAttribute("aria-label", /2 events, 2 pinned regions/);
  const x = await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: { t0: number; pps: number }; project: { rate: number; tracks: { modules: { kind: string; pins?: { from: number; to: number }[] }[] }[] } } }).mdSession;
    const pin = s.project.tracks[0]!.modules.find((m) => m.kind === "rider")!.pins![0]!;
    return (((pin.from + pin.to) / 2 - s.view.t0) / s.project.rate) * s.view.pps;
  });
  await page.keyboard.down("Alt");
  await ride.click({ position: { x, y: 30 } });
  await page.keyboard.up("Alt");
  expect(await pins(page)).toBe(1);
  await expect(ride).toHaveAttribute("aria-label", /1 pinned region/);
  await page.screenshot({ path: "test-results/rider-automation.png" });
});

test("a Smart-rider from before the loudness leveler keeps its phrase Leveler until switched, in one step", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await older(page);
  // As a project from before format 28 holds it: no Leveler settings, Range 12.
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { edit(label: string, f: (q: { tracks: { modules: { kind: string }[] }[] }) => unknown): unknown } }).mdSession;
    s.edit("Older Smart-rider", (q) => ({ ok: true, project: { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ leveler: _l, ...rest }: { leveler?: unknown; kind: string }) => ({ ...rest, rangeDb: 12 }))(m) : m)) })) } }));
  });
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done/, { timeout: 15_000 });
  await expect(win.getByTestId("rider-old-leveler")).toBeVisible();
  await expect(win.getByTestId("rider-chip-phrase")).toHaveText("Phrases 1");
  await win.getByTestId("rider-detail").locator("summary").click();
  await expect(win.getByRole("slider", { name: "Leveling sensitivity" })).toBeVisible();
  await expect(win.getByTestId("rider-stats")).toContainText("of the whole ride");
  await win.getByTestId("rider-use-leveler").click();
  expect(await page.evaluate(() => (window as unknown as W).mdSession.history.undoLabel)).toBe("Use the loudness leveler · Smart-rider · Vox");
  await expect(win.getByTestId("rider-old-leveler")).toHaveCount(0);
  await expect(win.getByRole("slider", { name: "Leveling amount" })).toBeVisible();
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done/, { timeout: 15_000 });
  await expect(win.getByTestId("rider-chip-phrase")).toHaveCount(0);
  await expect(win.getByTestId("rider-stats")).toContainText("target ÷3");
});

test("every part of Smart-rider's window has a Guide entry that fits its card", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: voice() }]);
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: /^Add module to / }).first().click();
  await page.getByRole("menuitem", { name: "Smart-rider" }).click();
  await older(page);
  await page.getByRole("button", { name: /^Smart-rider, / }).first().click();
  const win = page.getByRole("dialog", { name: /^Smart-rider, channel/ });
  await expect(win.getByTestId("rider-state")).toHaveText(/^Done/, { timeout: 15_000 });
  await page.keyboard.press("F1");
  const card = page.getByTestId("guide-card");
  const problems: string[] = [];
  for (const h of await win.locator("button, [tabindex], [data-guide], [role=slider]").elementHandles()) {
    if (!(await h.isVisible())) continue;
    const name = await h.evaluate((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-testid") ?? el.textContent?.slice(0, 30) ?? el.tagName);
    await h.evaluate((el) => {
      if (!(el as HTMLElement).hasAttribute("tabindex") && !["BUTTON", "INPUT", "CANVAS"].includes(el.tagName)) (el as HTMLElement).tabIndex = -1;
      (el as HTMLElement).focus();
    });
    await expect(card.getByRole("heading")).not.toBeEmpty();
    const entry = await card.getAttribute("data-entry");
    if (!entry || entry === "label") problems.push(`${name} → ${entry || "nothing"}`);
    if (await card.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) problems.push(`${name}: ${entry} overflows its card`);
  }
  expect(problems).toEqual([]);
});
