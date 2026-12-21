import { expect, test, type Page } from "@playwright/test";
import { hitsWav } from "./support/wav.ts";

// Edge cases for lane sets (p. 79) with real pointer and key events. The store is only read.

type P = { at: number; db: number };
type L = { id: string; set?: number; passes: P[][]; active: number };
type W = { mdSession: { room: string; status: { text: string; refusal: boolean }; project: { rate: number; bpm?: number; tracks: { lanes: L[] }[] }; view: { t0: number; pps: number; playhead: number; tier: number }; history: { undoLabel: string | null; entries: unknown[] } } };
const st = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return {
    sets: s.project.tracks.flatMap((t) => t.lanes.map((l) => l.set ?? null)),
    at: s.project.tracks.flatMap((t) => t.lanes.map((l) => (l.passes[l.active] ?? []).map((q) => q.at))),
    undo: s.history.undoLabel, n: s.history.entries.length, status: s.status.text, refusal: s.status.refusal,
    rate: s.project.rate, t0: s.view.t0, pps: s.view.pps, playhead: s.view.playhead, tier: s.view.tier, room: s.room,
    tracks: JSON.stringify(s.project.tracks),
  };
});
const pressed = (page: Page) => page.getByTestId("lane-head").evaluateAll((els) => els.map((e) => e.getAttribute("aria-pressed")));

async function setup(page: Page) {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Vox.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.1, 0.6]) },
    { name: "Gtr.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.2, 0.7]) },
  ]);
  await expect(page.getByTestId("channel-1")).toBeVisible();
  await page.getByRole("tab", { name: "Automation" }).click();
  await page.getByTestId("lane-add").selectOption({ label: "Fader · Vox" });
  await page.getByTestId("lane-add").selectOption({ label: "Pan · Gtr" });
  await page.getByTestId("lane-add").selectOption({ label: "Fader · Gtr" });
  await expect(page.getByTestId("lane")).toHaveCount(3);
  const v = await st(page);
  const canvases = page.getByTestId("lane-canvas");
  const lbls = await page.getByTestId("lane-head").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!));
  for (const i of [lbls.findIndex((l) => l.startsWith("Fader · Vox")), lbls.findIndex((l) => l.startsWith("Pan · Gtr"))]) {
    const b = (await canvases.nth(i).boundingBox())!;
    const x = (sec: number) => b.x + ((sec * v.rate - v.t0) / v.rate) * v.pps;
    await page.mouse.click(x(1.2), b.y + b.height * 0.4);
    await page.mouse.click(x(3.0), b.y + b.height * 0.6);
  }
  await expect.poll(async () => (await st(page)).at.reduce((m, a) => m + a.length, 0)).toEqual(4);
  return v;
}

test("choosing lanes: click, toggle, ⇧-click without text selection, keyboard, Esc; digits make one step and take out", async ({ page }) => {
  await setup(page);
  // Lane order in the project: Vox lanes then Gtr lanes. Rows show in strip order too.
  const heads = page.getByTestId("lane-head");
  const names = await heads.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(names[0]).toMatch(/^Fader · Vox.*Click chooses it, ⇧ adds; a number 1 to 9 makes a lane set\.$/);
  // Click chooses, a second click un-chooses.
  await heads.nth(0).click();
  expect(await pressed(page)).toEqual(["true", "false", "false"]);
  await expect(heads.nth(0)).toHaveAttribute("aria-label", /, chosen\./);
  await heads.nth(0).click();
  expect(await pressed(page)).toEqual(["false", "false", "false"]);
  // ⇧-click adds and selects no text.
  await heads.nth(0).click();
  await heads.nth(2).click({ modifiers: ["Shift"] });
  expect(await pressed(page)).toEqual(["true", "false", "true"]);
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
  // Real ⇧-click via the mouse API, too.
  const hb = (await heads.nth(1).boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(hb.x + 20, hb.y + 10);
  await page.keyboard.up("Shift");
  expect(await pressed(page)).toEqual(["true", "true", "true"]);
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
  await page.screenshot({ path: "test-results/laneset-edges-chosen.png" });
  // Esc clears the choice and changes nothing in the project.
  const before = await st(page);
  await page.keyboard.press("Escape");
  expect(await pressed(page)).toEqual(["false", "false", "false"]);
  expect((await st(page)).n).toBe(before.n);

  // Keyboard: Tab from the filter box reaches a head; Enter chooses, ⇧Enter adds (Space only plays).
  await page.getByTestId("lane-filter").focus();
  let tabs = 0;
  while (tabs < 15 && !(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "lane-head"))) {
    await page.keyboard.press("Tab");
    tabs++;
  }
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("lane-head");
  await page.keyboard.press("Enter");
  expect(await pressed(page)).toEqual(["true", "false", "false"]);
  // Next head: past the lane's canvas.
  tabs = 0;
  do { await page.keyboard.press("Tab"); tabs++; } while (tabs < 5 && !(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "lane-head")));
  await page.keyboard.press("Shift+Enter");
  expect(await pressed(page)).toEqual(["true", "true", "false"]);
  // Plain Enter on a third head replaces the choice.
  tabs = 0;
  do { await page.keyboard.press("Tab"); tabs++; } while (tabs < 5 && !(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "lane-head")));
  await page.keyboard.press("Enter");
  expect(await pressed(page)).toEqual(["false", "false", "true"]);
  await page.keyboard.press("Escape");

  // ⌘/Ctrl or ⌥ with a digit does not make a set.
  await heads.nth(0).click();
  await heads.nth(1).click({ modifiers: ["Shift"] });
  const n0 = (await st(page)).n;
  await page.keyboard.press("Alt+3");
  expect((await st(page)).n).toBe(n0);

  // A digit makes the set: one undo step, a status message, badge and name.
  await page.keyboard.press("3");
  await expect.poll(async () => (await st(page)).undo).toBe("Lane set 3 · 2 lanes");
  let s = await st(page);
  expect(s.n).toBe(n0 + 1);
  expect(s.status).toBe("Lane set 3 · 2 lanes. ⌘Z undoes.");
  expect(s.sets.filter((x) => x === 3).length).toBe(2);
  expect(await pressed(page)).toEqual(["false", "false", "false"]); // the choice clears after
  await expect(page.getByTestId("lane-set-3")).toBeVisible();
  await expect(page.getByTestId("lane-head").filter({ hasText: "Fader" }).first()).toHaveAttribute("aria-label", /lane set 3/);
  await expect(page.locator(".md-set-badge")).toHaveCount(2);
  await page.screenshot({ path: "test-results/laneset-edges-set3.png" });
  // ⌘Z takes it back in one step; ⇧⌘Z brings it back.
  await page.keyboard.press("Control+KeyZ");
  await expect.poll(async () => (await st(page)).sets.every((x) => x === null)).toBe(true);
  await page.keyboard.press("Control+Shift+KeyZ");
  await expect.poll(async () => (await st(page)).sets.filter((x) => x === 3).length).toBe(2);

  // Mixed: one lane in set 3 plus one outside → the digit puts both in (not out).
  const order = await page.getByTestId("lane-head").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!.split(".")[0]));
  const inSet = order.map((o) => /lane set 3/.test(o));
  const a = inSet.indexOf(true);
  const b = inSet.indexOf(false);
  await heads.nth(a).click();
  await heads.nth(b).click({ modifiers: ["Shift"] });
  await page.keyboard.press("3");
  await expect.poll(async () => (await st(page)).sets.filter((x) => x === 3).length).toBe(3);
  expect((await st(page)).undo).toBe("Lane set 3 · 2 lanes");
  // The same digit on lanes all in set 3 takes them out.
  for (let i = 0; i < 3; i++) await heads.nth(i).click(i ? { modifiers: ["Shift"] } : {});
  await page.keyboard.press("3");
  await expect.poll(async () => (await st(page)).sets.every((x) => x === null)).toBe(true);
  expect((await st(page)).undo).toBe("Lane set 3 off · 3 lanes");
  await expect(page.getByTestId("lane-set-3")).toHaveCount(0);
});

test("digits elsewhere: nothing chosen, the filter box, other rooms and the Deck's tier keys", async ({ page }) => {
  await setup(page);
  const heads = page.getByTestId("lane-head");
  // Nothing chosen: a digit in the Automation room changes nothing.
  let s0 = await st(page);
  await heads.nth(0).click();
  await heads.nth(0).click(); // un-choose; focus stays in the room
  await page.keyboard.press("5");
  let s = await st(page);
  expect([s.n, s.tracks, s.tier]).toEqual([s0.n, s0.tracks, s0.tier]);
  // Digits typed in the filter box filter; they do not make sets.
  await heads.nth(0).click();
  await heads.nth(1).click({ modifiers: ["Shift"] });
  s0 = await st(page);
  await page.getByTestId("lane-filter").click();
  await page.keyboard.type("2");
  await expect(page.getByTestId("lane-filter")).toHaveValue("2");
  s = await st(page);
  expect([s.n, s.tracks]).toEqual([s0.n, s0.tracks]);
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("lane")).toHaveCount(3);
  // A chosen lane that the filter hides: what does a digit do?
  await page.keyboard.type("Pan");
  await expect(page.getByTestId("lane")).toHaveCount(1);
  await page.getByTestId("lane-head").nth(0).click({ modifiers: ["Shift"] }); // Pan was chosen: ⇧ toggles it off
  await page.getByTestId("lane-head").nth(0).click({ modifiers: ["Shift"] }); // and on again
  await page.getByTestId("lane-head").nth(0).focus();
  await page.keyboard.press("7");
  // Only lanes the filter shows join a set: a choice left with hidden lanes only is refused in words.
  await expect(page.getByTestId("status")).toContainText("The chosen lanes are hidden by the filter.");
  expect((await st(page)).sets.every((x) => x === null || x === undefined)).toBe(true);
  await page.getByTestId("lane-filter").fill("");
  // Deck: digits still switch the tier.
  await page.getByRole("tab", { name: "Deck" }).click();
  await page.getByTestId("deck-canvas").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  s0 = await st(page);
  await page.keyboard.press("4");
  await expect.poll(async () => (await st(page)).tier).toBe(4);
  expect((await st(page)).n).toBe(s0.n);
  await page.keyboard.press("1");
  await expect.poll(async () => (await st(page)).tier).toBe(1);
  // Desk: a digit changes nothing.
  await page.getByRole("tab", { name: "Desk" }).click();
  s0 = await st(page);
  await page.keyboard.press("3");
  s = await st(page);
  expect([s.n, s.tracks, s.tier]).toEqual([s0.n, s0.tracks, s0.tier]);
  // Back to Automation: no stale choice survives the room switch, so a digit makes nothing.
  await page.getByRole("tab", { name: "Automation" }).click();
  expect(await pressed(page)).toEqual(["false", "false", "false"]);
});

test("overlay: legend values at the playhead, dashes, names; stretch move with magnet, ⌘ off, ⌥ ← →", async ({ page }) => {
  const v = await setup(page);
  const heads = page.getByTestId("lane-head");
  // Set of the two lanes with points: Fader · Vox and Pan · Gtr.
  const labels = await heads.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!));
  const fv = labels.findIndex((l) => l.startsWith("Fader · Vox"));
  const pg = labels.findIndex((l) => l.startsWith("Pan · Gtr"));
  await heads.nth(fv).click();
  await heads.nth(pg).click({ modifiers: ["Shift"] });
  await page.keyboard.press("2");
  await expect(page.getByTestId("lane-set-2")).toBeVisible();
  // Place the playhead at 2.1 s by clicking the ruler.
  const rb = (await page.getByTestId("auto-ruler").boundingBox())!;
  await page.mouse.click(rb.x + ((2.1 * v.rate - v.t0) / v.rate) * v.pps, rb.y + rb.height / 2);
  await expect.poll(async () => Math.abs((await st(page)).playhead - 2.1 * v.rate) < v.rate * 0.02).toBe(true);
  // The legend shows each lane's value, the same text its own head shows.
  const legend = page.getByTestId("lane-set-2").locator(".md-set-legend li");
  await expect(legend).toHaveCount(2);
  const legendText = await legend.allInnerTexts();
  const laneRows = page.getByTestId("lane");
  const own: string[] = [];
  for (let i = 0; i < 3; i++) {
    const head = laneRows.nth(i).getByTestId("lane-head");
    const lbl = (await head.getAttribute("aria-label"))!;
    if (/lane set 2/.test(lbl)) own.push(`${lbl.split(",")[0]} ${await laneRows.nth(i).getByTestId("lane-value").innerText()}`);
  }
  expect(legendText.map((t) => t.replace(/\s+/g, " ").trim()).sort()).toEqual(own.sort());
  console.log("legend at 2.1 s:", legendText);
  // Moving the playhead updates the legend.
  await page.mouse.click(rb.x + ((1.2 * v.rate - v.t0) / v.rate) * v.pps, rb.y + rb.height / 2);
  await expect.poll(async () => (await legend.allInnerTexts()).join("|")).not.toBe(legendText.join("|"));
  // Colour is not the only cue: each legend entry and overlay line has its own dash.
  const dashes = await legend.locator("line").evaluateAll((ls) => ls.map((l) => l.getAttribute("stroke-dasharray")));
  expect(new Set(dashes).size).toBe(2);
  console.log("dashes:", dashes);
  // Names for screen readers.
  const overlay = page.getByTestId("lane-set-canvas-2");
  await expect(overlay).toHaveAttribute("aria-label", /^Lane set 2 overlay, 2 lanes on one 0 to 100% scale: .*Fader · Vox.*Pan · Gtr/);
  await expect(page.getByRole("list", { name: "Lane set 2 at the playhead" })).toBeVisible();
  await page.screenshot({ path: "test-results/laneset-edges-legend.png" });

  // Stretch around the 1.2 s points.
  const b = (await overlay.boundingBox())!;
  const x = (sec: number) => b.x + ((sec * v.rate - v.t0) / v.rate) * v.pps;
  const mid = b.y + b.height / 2;
  await page.mouse.move(x(1.0), mid);
  await page.mouse.down();
  await page.mouse.move(x(1.5), mid, { steps: 5 });
  await page.mouse.up();
  await expect(overlay).not.toHaveAttribute("data-span", "");
  // Magnet on: drag by 0.4 s → the earliest point lands on an eighth (0.3 s at 100 bpm).
  let n0 = (await st(page)).n;
  await page.mouse.move(x(1.25), mid);
  await page.mouse.down();
  await page.mouse.move(x(1.45), mid, { steps: 4 });
  await page.mouse.move(x(1.65), mid, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await st(page)).undo).toBe("Move points · Lane set 2");
  let s = await st(page);
  expect(s.n).toBe(n0 + 1);
  const eighth = 0.3 * v.rate;
  const pts = s.at.filter((a) => a.length);
  expect(pts.length).toBe(2);
  const snapped = pts[0]![0]!;
  expect(Math.abs(snapped / eighth - Math.round(snapped / eighth))).toBeLessThan(1e-6);
  expect(pts[1]![0]).toBe(snapped);
  expect(pts.map((p) => p[1])).toEqual([Math.round(3.0 * v.rate), Math.round(3.0 * v.rate)]);
  console.log("magnet move lands at", snapped / v.rate, "s");
  // ⌘ (Control here) off: drag 0.13 s, no snap.
  n0 = s.n;
  const spanNow = (await overlay.getAttribute("data-span"))!.split("-").map(Number);
  const inside = ((spanNow[0]! + spanNow[1]!) / 2) / v.rate;
  await page.mouse.move(x(inside), mid);
  await page.keyboard.down("Control");
  await page.mouse.down();
  await page.mouse.move(x(inside + 0.07), mid, { steps: 4 });
  await page.mouse.move(x(inside + 0.13), mid, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => (await st(page)).n).toBe(n0 + 1);
  s = await st(page);
  const free = s.at.filter((a) => a.length)[0]![0]!;
  expect(Math.abs((free - snapped) / v.rate - 0.13)).toBeLessThan(0.02);
  expect(Math.abs(free / eighth - Math.round(free / eighth))).toBeGreaterThan(0.05);
  console.log("⌘ move lands at", free / v.rate, "s");
  // ⌥ → moves the stretch's points by an eighth, one step; ⌥ ← back.
  await overlay.focus();
  n0 = s.n;
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => (await st(page)).n).toBe(n0 + 1);
  s = await st(page);
  expect(s.undo).toBe("Move points · Lane set 2");
  const afterRight = s.at.filter((a) => a.length).map((a) => a[0]!);
  console.log("⌥→ from", free / v.rate, "to", afterRight[0]! / v.rate, "delta", (afterRight[0]! - free) / v.rate);
  expect(afterRight[0]).toBe(afterRight[1]);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(async () => (await st(page)).n).toBe(n0 + 2);
  const afterLeft = (await st(page)).at.filter((a) => a.length).map((a) => a[0]!);
  console.log("⌥← to", afterLeft[0]! / v.rate);
  await page.screenshot({ path: "test-results/laneset-edges-moved.png" });
  // Measure: the ⌥ → step is an eighth.
  // As on a lane's own row, ⌥ → takes the earliest point to the next eighth line and ⌥ ← to the one before.
  const onLine = (t: number) => Math.abs(t / eighth - Math.round(t / eighth)) * eighth;
  expect(afterRight[0]! > free && afterRight[0]! - free <= eighth).toBe(true);
  expect(onLine(afterRight[0]!)).toBeLessThan(2);
  expect(afterRight[0]! - afterLeft[0]!).toBeCloseTo(eighth, -1);
  // The 3.0 s points never moved.
  expect((await st(page)).at.filter((a) => a.length).map((a) => a[1])).toEqual([Math.round(3.0 * v.rate), Math.round(3.0 * v.rate)]);
});
