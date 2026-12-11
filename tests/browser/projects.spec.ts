import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { sineWav } from "./support/wav.ts";

// Phase 3, project files (docs/spec/systems/project.md; draft pp. 2–3, 11): ⌘S names and saves
// a version, autosave writes a few seconds after a change and is offered back after a crash,
// ⇧⌘S never overwrites a version, and an old-format project opens through its migration.

type S = { project: { format: number; tracks: { name: string; mute: boolean; utility: unknown }[] }; history: { undoLabel: string | null } };

async function session(page: Page) {
  return page.evaluate(() => {
    const s = (window as unknown as { mdSession: S }).mdSession;
    return { format: s.project.format, tracks: s.project.tracks, undo: s.history.undoLabel };
  });
}

async function readProjectFile(page: Page, folder: string, file: string): Promise<string | null> {
  return page.evaluate(async ({ folder, file }) => {
    try {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
      const dir = await (await root.getDirectoryHandle("Projects")).getDirectoryHandle(folder);
      return await (await (await dir.getFileHandle(file)).getFile()).text();
    } catch {
      return null;
    }
  }, { folder, file });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("save-state")).toHaveText("Not saved yet");
});

test("saves, autosaves, restores after a crash, and never overwrites a version", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(2, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Copied into the Audio Library/);
  await expect(page.getByTestId("save-state")).toHaveText("Unsaved changes");

  // The first ⌘S asks for a name.
  await page.keyboard.press("ControlOrMeta+s");
  const dialog = page.getByRole("dialog", { name: "Save project" });
  await dialog.getByLabel("Project name").fill("Song");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("status")).toHaveText("Saved Song — v1.json as a new version. Older versions are kept.");
  await expect(page.getByTestId("save-state")).toHaveText("Saved");
  const v1 = await readProjectFile(page, "Song", "Song — v1.json");
  expect(v1).toContain('"name":"Song"');

  // An edit is autosaved a few seconds later.
  await page.getByRole("button", { name: "Mute Bass" }).click();
  await expect(page.getByTestId("save-state")).toHaveText("Unsaved changes");
  await expect(page.getByTestId("save-state")).toHaveText(/^Autosaved \d+ s ago$/, { timeout: 8_000 });
  expect(await readProjectFile(page, "Song", ".autosave.json")).toContain('"mute":true');

  // A crash: the page goes away without saving. Reopening offers the autosave.
  await page.reload();
  const offer = page.getByRole("alertdialog", { name: "Restore autosave" });
  await expect(offer).toContainText("Song");
  await offer.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("status")).toHaveText("Restored the autosave of Song. ⌘Z goes back to Song — v1.json.");
  let st = await session(page);
  expect(st.tracks.map((t) => t.mute)).toEqual([true]);
  expect(st.undo).toBe("Restore autosave");
  // The history came back with the project: the mute is still a step under it.
  await page.keyboard.press("ControlOrMeta+z");
  st = await session(page);
  expect(st.tracks.map((t) => t.mute)).toEqual([false]);
  await page.keyboard.press("ControlOrMeta+Shift+z");

  // ⇧⌘S: a new version with a note; v1 is untouched.
  await page.keyboard.press("ControlOrMeta+Shift+s");
  const nv = page.getByRole("dialog", { name: "Save new version" });
  await nv.getByLabel("Version note").fill("muted");
  await nv.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("status")).toHaveText("Saved Song — v2 (muted).json as a new version. Older versions are kept.");
  expect(await readProjectFile(page, "Song", "Song — v1.json")).toBe(v1);
  expect(await readProjectFile(page, "Song", ".autosave.json")).toBeNull();

  // Open v1 and press ⌘S: v1 is older, so a new version is made instead of overwriting it.
  await page.keyboard.press("ControlOrMeta+o");
  const panel = page.getByRole("dialog", { name: "Projects" });
  await panel.getByRole("button", { name: "Song — v1", exact: true }).click();
  await expect(page.getByTestId("status")).toHaveText("Opened Song — v1.json.");
  expect((await session(page)).tracks.map((t) => t.mute)).toEqual([false]);
  await page.getByRole("button", { name: "Solo Bass" }).click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByTestId("status")).toHaveText("v1 is an older version, so this was saved as a new one. Saved Song — v3.json as a new version. Older versions are kept.");
  expect(await readProjectFile(page, "Song", "Song — v1.json")).toBe(v1);
  await expect(page.getByTestId("project")).toContainText("Song · v3 · Saved");
});

test("an old-format project opens through its migration", async ({ page }) => {
  const old = readFileSync(new URL("../../packages/project/fixtures/format-1.json", import.meta.url), "utf8");
  // The format a project is brought forward to is today's, the one a new project has.
  const now = (await session(page)).format;
  expect(now).toBeGreaterThanOrEqual(25);
  await page.evaluate(async (text) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace", { create: true });
    const dir = await (await root.getDirectoryHandle("Projects", { create: true })).getDirectoryHandle("Old song", { create: true });
    const w = await (await dir.getFileHandle("Old song — v1.json", { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }, old);
  await page.getByTestId("project").click();
  await page.getByRole("dialog", { name: "Projects" }).getByRole("button", { name: "Old song — v1", exact: true }).click();
  await expect(page.getByTestId("status")).toHaveText(`Opened Old song — v1.json. Brought forward from format 1 to ${now}; the file on disk is unchanged until you save. 1 audio file is missing from the Audio Library; those clips stay silent.`);
  const st = await session(page);
  expect(st.format).toBe(now);
  expect(st.tracks[0]!.utility).toEqual({ db: 0, bypass: false });
  expect(await readProjectFile(page, "Old song", "Old song — v1.json")).toBe(old);
});
