import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 7 edges: the master's three bounces, the format switch and Link (draft p. 12, pp. 72–76),
// driven with real pointer and key events only. The store is read, never called.

type Mod = { id: string; kind: string; pushDb?: number; releaseMs?: number; bands?: { gainDb: number }[]; formats?: Record<string, Mod> };
type S = { project: { outFormat?: string; master?: { modules: Mod[] } }; history: { entries: { label: string }[] } };
const read = <T,>(page: Page, f: (s: S) => T) => page.evaluate(`(${f.toString()})(window.mdSession)`) as Promise<T>;
const labels = (page: Page) => read(page, (s) => s.history.entries.map((e) => e.label));
const fmtOf = (page: Page) => read(page, (s) => s.project.outFormat ?? "stereo");
const modOf = (page: Page, kind: string) => read(page, new Function("s", `return s.project.master.modules.find((m) => m.kind === ${JSON.stringify(kind)})`) as (s: S) => Mod);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function setup(page: Page, seconds = 3) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  // The opening card is gone before anything is pictured.
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Loud.wav", mimeType: "audio/wav", buffer: sineWav(seconds, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Loud");
  await page.getByRole("tab", { name: "Desk" }).click();
  const master = page.getByRole("listitem", { name: "Master" });
  await expect(master).toBeVisible();
  return master;
}
async function add(page: Page, master: ReturnType<Page["getByRole"]>, name: string) {
  await master.getByRole("button", { name: "Add module to the master" }).click();
  await page.getByRole("menuitem", { name }).click();
}
const allSolid = async (page: Page) => {
  for (const f of ["mono", "stereo", "binaural"]) await expect(page.getByTestId(`bounce-${f}`)).toHaveAttribute("data-state", "solid", { timeout: 40_000 });
};

test("dots reach ready with words and glyphs; the switch is visible and works by keyboard and pointer, one step each, ⌘Z undoes", async ({ page }) => {
  const master = await setup(page);
  await add(page, master, "Maximizer");
  await allSolid(page);
  await expect(page.getByTestId("status")).toContainText("All three bounces are ready");

  // Reachable and not hidden: the radiogroup is named, visible, inside the viewport and not covered.
  const group = master.getByRole("radiogroup", { name: /^Format/ });
  await expect(group).toBeVisible();
  const box = (await group.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  for (const f of ["mono", "stereo", "binaural"]) {
    const b = (await page.getByTestId(`bounce-${f}`).boundingBox())!;
    const hit = await page.evaluate(([x, y]) => (document.elementFromPoint(x!, y!) as HTMLElement | null)?.closest("[data-testid]")?.getAttribute("data-testid"), [b.x + b.width / 2, b.y + b.height / 2]);
    expect(hit).toBe(`bounce-${f}`);
  }
  // Screen-reader names carry the state in words; a glyph (not colour only) marks the dot.
  await expect(master.getByRole("radio", { name: "Mono, bounce ready" })).toBeVisible();
  await expect(master.getByRole("radio", { name: "Stereo, bounce ready" })).toHaveAttribute("aria-checked", "true");
  await expect(master.getByRole("radio", { name: "Binaural, bounce ready" })).toBeVisible();
  for (const f of ["mono", "stereo", "binaural"]) await expect(page.getByTestId(`bounce-${f}`).locator(".md-dot")).toHaveText("●");
  await page.screenshot({ path: "test-results/bounces-ready.png" });
  await master.screenshot({ path: "test-results/bounces-ready-strip.png" });

  // Keyboard: only the checked radio is in the Tab order (roving focus); an arrow moves and picks.
  const before = (await labels(page)).length;
  await expect(page.getByTestId("bounce-binaural")).toHaveAttribute("tabindex", "-1");
  await page.getByTestId("bounce-stereo").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("bounce-binaural")).toBeFocused();
  await expect(page.getByTestId("bounce-binaural")).toHaveAttribute("aria-checked", "true");
  expect(await fmtOf(page)).toBe("binaural");
  await expect(page.getByTestId("status")).toContainText("Format · Binaural");
  await expect(page.getByTestId("master-state")).toHaveText("Master render ready");
  // Pointer: click Mono.
  await page.getByTestId("bounce-mono").click();
  expect(await fmtOf(page)).toBe("mono");
  const after = await labels(page);
  expect(after.slice(before)).toEqual(["Format · Binaural", "Format · Mono"]);
  // Clicking the active one again is not a step.
  await page.getByTestId("bounce-mono").click();
  expect((await labels(page)).length).toBe(after.length);
  // ⌘Z undoes one format change at a time.
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toHaveText(/Undid Format · Mono/);
  expect(await fmtOf(page)).toBe("binaural");
  await page.keyboard.press("Control+KeyZ");
  expect(await fmtOf(page)).toBe("stereo");
  await page.screenshot({ path: "test-results/bounces-format-keyboard.png" });
});

// Known defect (2026-12-08): Studio's global Space handler plays instead; the radios have no
// Fixed: the radios take Space, Enter and the arrows themselves.
test("Space on a focused format radio selects it", async ({ page }) => {
  const master = await setup(page);
  await add(page, master, "Maximizer");
  await allSolid(page);
  await page.getByTestId("bounce-binaural").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => fmtOf(page), { timeout: 2000 }).toBe("binaural");
});

// Known defect (2026-12-08): no arrow-key handling in the radiogroup.
test("radiogroup arrow keys move the choice (ARIA radio pattern)", async ({ page }) => {
  const master = await setup(page);
  await add(page, master, "Maximizer");
  await allSolid(page);
  await page.getByTestId("bounce-stereo").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => fmtOf(page), { timeout: 2000 }).toBe("binaural");
});

test("switching while a bounce renders says out of date or rendering in words, and the stand-in in the status", async ({ page }) => {
  const master = await setup(page, 60);
  await add(page, master, "Maximizer");
  // Before any render finishes, switch to Mono with the pointer.
  await page.getByTestId("bounce-mono").click();
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("aria-label", /^Mono, (out of date|rendering)$/);
  await expect(page.getByTestId("master-state")).toHaveText(/Out of date: playing without the master's modules|Rendering the master…/);
  await expect(master.getByRole("button", { name: /^Maximizer, (rendering|out of date), Master$/ })).toBeVisible();
  const glyph = await page.getByTestId("bounce-mono").locator(".md-dot").innerText();
  expect(["○", "◐"]).toContain(glyph);
  await master.screenshot({ path: "test-results/bounces-switch-rendering-strip.png" });
  // Play: the stand-in is named in the status.
  await page.getByTestId("bounce-mono").blur();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("status")).toContainText("The master is rendering: until it is ready the mix plays without the master's modules.", { timeout: 5000 });
  await page.screenshot({ path: "test-results/bounces-switch-rendering.png" });
  await page.keyboard.press("Space");
  // The words move on to "rendering" (◐) once the worker has the job, then to ready.
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("aria-label", "Mono, rendering", { timeout: 10_000 });
  await expect(page.getByTestId("bounce-mono").locator(".md-dot")).toHaveText("◐");
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("data-state", "solid", { timeout: 90_000 });
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("aria-label", "Mono, bounce ready");
});

test("Link off in the Maximizer, Master EQ and Master Compressor edits only the active format; Link on keeps it; each change is one step", async ({ page }) => {
  const master = await setup(page);
  await add(page, master, "Maximizer");
  await add(page, master, "Master EQ");
  await add(page, master, "Master Compressor");
  await allSolid(page);

  // ---- Maximizer ----
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  let win = page.getByRole("dialog", { name: "Maximizer, Master" });
  let n = (await labels(page)).length;
  await win.getByRole("button", { name: /Turn Link off for Maximizer/ }).click();
  await expect(win.getByRole("button", { name: /Turn Link on for Maximizer/ })).toContainText("Unlinked · Stereo");
  expect((await labels(page)).slice(n)).toEqual(["Maximizer · Link off"]);
  const push = win.getByRole("spinbutton", { name: "Push" });
  await push.fill("6");
  await push.press("Enter");
  let m = await modOf(page, "maximizer");
  expect(m.formats!.stereo!.pushDb).toBe(6);
  expect(m.formats!.mono!.pushDb).not.toBe(6);
  expect(m.formats!.binaural!.pushDb).toBe(m.formats!.mono!.pushDb);
  // Only the stereo bounce goes out of date.
  await expect(page.getByTestId("bounce-stereo")).not.toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-mono")).toHaveAttribute("data-state", "solid");
  await expect(page.getByTestId("bounce-binaural")).toHaveAttribute("data-state", "solid");
  const basePush = m.formats!.mono!.pushDb!;
  // Switch to Mono with the window open: the field shows mono's own value.
  await page.getByTestId("bounce-mono").click();
  await expect(win.getByRole("button", { name: /Turn Link on for Maximizer/ })).toContainText("Unlinked · Mono");
  await expect(win.getByRole("spinbutton", { name: "Push" })).toHaveValue(String(basePush));
  await page.screenshot({ path: "test-results/link-maximizer-mono.png" });
  // Link on while on Mono: all three take mono's settings; one step; ⌘Z brings back stereo's 6.
  n = (await labels(page)).length;
  await win.getByRole("button", { name: /Turn Link on for Maximizer/ }).click();
  await expect(win.getByRole("button", { name: /Turn Link off for Maximizer/ })).toHaveText("Link");
  m = await modOf(page, "maximizer");
  expect(m.formats).toBeUndefined();
  expect(m.pushDb).toBe(basePush);
  expect((await labels(page)).slice(n)).toEqual(["Maximizer · Link on"]);
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Maximizer · Link on");
  m = await modOf(page, "maximizer");
  expect(m.formats?.stereo?.pushDb).toBe(6);
  await win.getByRole("button", { name: "Close Maximizer" }).click();

  // ---- Master EQ ---- (active format: mono)
  await master.getByRole("button", { name: /^Master EQ/ }).click();
  win = page.getByRole("dialog", { name: "Master EQ, Master" });
  await expect(win).toBeVisible();
  await win.getByRole("button", { name: /Turn Link off for Master EQ/ }).click();
  await expect(win.getByRole("button", { name: /Turn Link on for Master EQ/ })).toContainText("Unlinked · Mono");
  await win.getByTestId("meq-add-peaking").click();
  let e = await modOf(page, "meq");
  expect(e.formats!.mono!.bands!.length).toBe(1);
  expect(e.formats!.stereo!.bands!.length).toBe(0);
  expect(e.formats!.binaural!.bands!.length).toBe(0);
  // The Master EQ covers the strip: its header carries the format switch too.
  await win.getByTestId("win-bounce-stereo").click();
  await expect(page.getByTestId("bounce-stereo")).toHaveAttribute("aria-checked", "true");
  await expect(win.getByRole("button", { name: /^Band 1:/ })).toHaveCount(0);
  await page.screenshot({ path: "test-results/link-meq-stereo.png" });
  // Link on from Stereo keeps stereo's (no bands) for all three.
  await win.getByRole("button", { name: /Turn Link on for Master EQ/ }).click();
  e = await modOf(page, "meq");
  expect(e.formats).toBeUndefined();
  expect(e.bands!.length).toBe(0);
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Master EQ · Link on");
  await win.getByRole("button", { name: "Close Master EQ" }).click();

  // ---- Master Compressor ---- (active format: stereo)
  await master.getByRole("button", { name: /^Master Compressor/ }).click();
  win = page.getByRole("dialog", { name: /^Compressor/ });
  await expect(win).toBeVisible();
  await win.getByRole("button", { name: /Turn Link off for Compressor/ }).click();
  await expect(win.getByRole("button", { name: /Turn Link on for Compressor/ })).toContainText("Unlinked · Stereo");
  const rel = win.getByRole("slider", { name: "Release", exact: true });
  const relBase = Number(await rel.getAttribute("aria-valuenow"));
  await rel.focus();
  // End takes a slider to its lowest: 5 ms.
  await page.keyboard.press("End");
  await expect.poll(async () => (await modOf(page, "comp")).formats?.stereo?.releaseMs).toBe(5);
  let c = await modOf(page, "comp");
  expect(c.formats!.stereo!.releaseMs).toBe(5);
  expect(c.formats!.mono!.releaseMs).toBe(relBase);
  expect(c.formats!.binaural!.releaseMs).toBe(relBase);
  await page.getByTestId("bounce-binaural").click();
  await expect(win.getByRole("slider", { name: "Release", exact: true })).toHaveAttribute("aria-valuenow", String(relBase));
  await expect(win.getByRole("button", { name: /Turn Link on for Compressor/ })).toContainText("Unlinked · Binaural");
  await page.screenshot({ path: "test-results/link-comp-binaural.png" });
  // Back to stereo, Link on keeps 5 ms for all three.
  await page.getByTestId("bounce-stereo").click();
  await win.getByRole("button", { name: /Turn Link on for Compressor/ }).click();
  c = await modOf(page, "comp");
  expect(c.formats).toBeUndefined();
  expect(c.releaseMs).toBe(5);
  // Only stereo-unlinked edits: the other bounces stay solid after the Link-off edit is reflected.
  expect((await labels(page)).slice(-5)).toEqual(["Compressor · Link off", "Compressor release · Master", "Format · Binaural", "Format · Stereo", "Compressor · Link on"]);
  await page.keyboard.press("Control+KeyZ");
  await expect(page.getByTestId("status")).toContainText("Undid Compressor · Link on");
  expect((await modOf(page, "comp")).formats?.stereo?.releaseMs).toBe(5);
});

// Known defect (2026-12-08): the Maximizer window opens at x = innerWidth/2 − 330 and covers the
// right end of the master's format switch (Bin) at 1280 px.
test("the format switch stays clickable with the Maximizer window open", async ({ page }) => {
  const master = await setup(page);
  await add(page, master, "Maximizer");
  await master.getByRole("button", { name: /^Maximizer/ }).click();
  await expect(page.getByRole("dialog", { name: "Maximizer, Master" })).toBeVisible();
  await page.getByTestId("bounce-binaural").click({ timeout: 3000 });
  expect(await fmtOf(page)).toBe("binaural");
});
