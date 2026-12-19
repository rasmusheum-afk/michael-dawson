import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 10, keyboard and screen-reader pass (docs/spec/systems/grammar.md, p. 47: everything
// keyboard-operable and screen-reader named). The browser's own accessibility tree is read in
// each room and with each panel and window open: every control has a role and a name, and
// every control that is not part of an arrow-key group can be reached with Tab.

const CONTROLS = new Set(["button", "checkbox", "radio", "slider", "spinbutton", "combobox", "textbox", "tab", "menuitem", "link", "listbox", "switch", "option", "searchbox", "menuitemradio", "menuitemcheckbox"]);

type Problem = string;

async function audit(page: Page, where: string): Promise<Problem[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string }; backendDOMNodeId?: number; properties?: { name: string; value: { value: unknown } }[] }[] };
  const out: Problem[] = [];
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = String(n.role?.value ?? "");
    if (!CONTROLS.has(role)) continue;
    const name = String(n.name?.value ?? "").trim();
    if (name) continue;
    if (role === "option") continue; // an option is named by its text; an empty one is a placeholder
    let html = "";
    if (n.backendDOMNodeId) {
      const { object } = (await cdp.send("DOM.resolveNode", { backendNodeId: n.backendDOMNodeId })) as { object: { objectId: string } };
      const r = (await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function(){return this.outerHTML.slice(0,160)}", returnByValue: true })) as { result: { value: string } };
      html = r.result.value;
    }
    out.push(`${where}: unnamed ${role} ${html}`);
  }
  await cdp.detach();
  return out;
}

/** Controls that Tab can never reach: not disabled, not in an arrow-key group, tabindex −1. */
async function unreachable(page: Page, where: string): Promise<Problem[]> {
  return page.evaluate((where) => {
    const sel = "button, input, select, textarea, a[href], [role=slider], [role=button], [role=checkbox], [role=switch], [role=spinbutton]";
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if ((el as HTMLButtonElement).disabled || el.closest("[hidden], [inert], fieldset:disabled")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "hidden" || el.type === "file")) continue;
      if (el.closest("[role=radiogroup], [role=tablist], [role=menu], [role=listbox], [role=toolbar], [role=grid]")) continue;
      if (el.tabIndex < 0) out.push(`${where}: not reachable with Tab ${el.outerHTML.slice(0, 160)}`);
    }
    return out;
  }, where);
}

test("Every control in every room and panel is named for screen readers and reachable from the keyboard", async ({ page }) => {
  test.setTimeout(120_000);
  const problems: Problem[] = [];
  const visited: string[] = [];
  const check = async (where: string) => {
    visited.push(where);
    problems.push(...(await audit(page, where)), ...(await unreachable(page, where)));
  };
  await page.goto("/");
  // The audit itself finds an unnamed control and one Tab cannot reach.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<button id="probe" tabindex="-1"></button>'));
  expect((await audit(page, "probe")).some((x) => x.includes('id="probe"'))).toBe(true);
  expect((await unreachable(page, "probe")).some((x) => x.includes('id="probe"'))).toBe(true);
  await page.evaluate(() => document.getElementById("probe")!.remove());
  await check("empty Deck");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(4, 110) },
    { name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(4, 220) },
  ]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: unknown[] } } }).mdSession.project.tracks.length)).toBe(2);
  await check("Deck");
  // A clip selected: the context strip and the Effects card.
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] }; view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id], tier: 1, area: null });
  });
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await check("Effects card");
  // One effect is tried at a time: each window is checked, then the try is discarded.
  for (const k of ["noise", "pitch", "eq", "spectral", "sat", "bloom", "chorus", "delay", "reverb", "dither"]) {
    await page.getByTestId(`fx-add-${k}`).click();
    await page.waitForTimeout(150);
    await check(`clip ${k} window`);
    await page.keyboard.press("Escape");
    if (k === "noise") await check("Effects card while trying");
    await page.getByTestId("fx-discard").click();
  }
  for (const panel of ["Export", "Settings", "Record", "History"]) {
    await page.getByRole("button", { name: panel, exact: true }).click();
    await page.waitForTimeout(150);
    await check(`${panel} panel`);
    await page.getByRole("button", { name: panel, exact: true }).click();
  }
  // Help and FAQ is modal: Esc closes it.
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await check("Help and FAQ");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Desk" }).click();
  await check("Desk");
  // Every module the + slot adds on a channel, with its window open.
  for (const name of ["EQ", "Compressor", "Smart-rider", "Saturation"]) {
    await page.getByRole("button", { name: "Add module to Bass" }).click();
    await check(`Desk add menu`);
    await page.getByRole("menuitem", { name, exact: true }).click();
    await page.waitForTimeout(150);
    await check(`Desk ${name} window`);
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "New aux" }).click();
  for (const label of await page.locator("[aria-label^='Add module to']").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")!))) {
    if (label === "Add module to Bass") continue;
    await page.getByRole("button", { name: label }).click();
    await check(`Desk menu (${label})`);
    // What this strip can take: the dim items say where they go instead (the Desk artifact's lists).
    const items = await page.locator('[role="menuitem"]:not([disabled])').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
    await page.keyboard.press("Escape");
    for (const item of items) {
      await page.getByRole("button", { name: label }).click();
      await page.getByRole("menuitem", { name: item.trim(), exact: true }).click();
      await page.waitForTimeout(150);
      await check(`Desk ${item.trim()} window (${label})`);
      await page.keyboard.press("Escape");
    }
  }
  // The fixed tiles' windows: Utility, Pan+ and the send.
  for (const key of ["utility", "pan", "send"]) {
    await page.evaluate((key) => {
      const s = (window as unknown as { mdSession: { project: { tracks: { id: string }[] }; setWindows(w: unknown[]): void } }).mdSession;
      s.setWindows([{ strip: s.project.tracks[0]!.id, key, x: 300, y: 200 }]);
    }, key);
    await page.waitForTimeout(150);
    await check(`Desk ${key} window`);
    await page.keyboard.press("Escape");
  }
  // The Guide, the shortcut sheet and the notes card.
  await page.locator("body").press("?");
  await page.waitForTimeout(150);
  await check("shortcut sheet");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Alt+KeyN");
  await page.waitForTimeout(150);
  await check("notes card");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Automation" }).click();
  await check("Automation");
  expect(problems).toEqual([]);
});

test("From the keyboard alone: pick clips on the timeline, open Effects, add and set a Delay, close it and undo", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Snare.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { mdSession: { project: { tracks: unknown[] } } }).mdSession.project.tracks.length)).toBe(1);
  // Cut the clip in two so there is a next one to go to.
  type S = { mdSession: { project: { tracks: { clips: { id: string; effects: { kind: string }[] }[] }[] }; view: { selectedClips: string[] }; history: { undoLabel: string | null } } };
  const sel = () => page.evaluate(() => (window as unknown as S).mdSession.view.selectedClips);
  const clips = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips.map((c) => c.id));

  // Tab reaches the timeline; → picks the first clip and says so.
  const canvas = page.getByTestId("deck-canvas");
  for (let i = 0; i < 60 && !(await canvas.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(canvas).toBeFocused();
  await page.keyboard.press("ArrowRight");
  expect(await sel()).toEqual([(await clips())[0]]);
  await expect(page.getByTestId("status")).toContainText("Snare, clip 1 of 1 on Snare, 4.80 s to 6.80 s");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("status")).toHaveText("That is the last clip on Snare.");

  // Tab into the context strip, Effects, + Delay, change its mix with the keyboard.
  const effects = page.getByTestId("context-strip").getByRole("button", { name: /^FX/ });
  for (let i = 0; i < 30 && !(await effects.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(effects).toBeFocused();
  await page.keyboard.press("Enter");
  const add = page.getByTestId("fx-add-delay");
  for (let i = 0; i < 30 && !(await add.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  const win = page.getByRole("dialog", { name: "Delay, clip Snare" });
  await expect(win).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe("Add Delay · Snare");
  await win.getByTestId("delay-mode-pingpong").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe("Delay mode · Snare");
  // Esc closes the window and hands focus back; ⌘Z (Ctrl here) undoes step by step.
  await page.keyboard.press("Escape");
  await expect(win).toBeHidden();
  await expect(page.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects.length)).toBe(0);
});
