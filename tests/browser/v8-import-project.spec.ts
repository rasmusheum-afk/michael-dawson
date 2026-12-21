import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Import from another project. Pull chosen channels with their
// modules, lanes, sends and takes from another MD project into this one, as one named undo step,
// never changing the source project."

type S = { mdSession: { project: { tracks: { name: string; modules: { kind: string }[]; clips: unknown[] }[] }; history: { undoLabel: string | null } } };
const readSong = (page: import("@playwright/test").Page) => page.evaluate(async () => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
  const dir = await (await root.getDirectoryHandle("Projects")).getDirectoryHandle("Song A");
  return (await (await dir.getFileHandle("Song A — v1.json")).getFile()).text();
});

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

test("bring chosen channels from another project, as one step, leaving it unchanged", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([
    { name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(2, 110) },
    { name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(2, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Vox");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Vox" }).click();
  await page.getByRole("menuitem", { name: "EQ" }).click();
  await page.keyboard.press("ControlOrMeta+s");
  const dialog = page.getByRole("dialog", { name: "Save project" });
  await dialog.getByLabel("Project name").fill("Song A");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("save-state")).toHaveText("Saved");
  const before = await readSong(page);
  // A new project, then Projects › Bring channels… from Song A, Vox only.
  await page.getByTestId("projects-button").click();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(page.getByTestId("status")).toContainText("New project.");
  if (!(await page.getByRole("dialog", { name: "Projects" }).isVisible())) await page.getByTestId("projects-button").click();
  await page.getByTestId("import-from-Song A").click();
  const pick = page.getByTestId("import-pick");
  await expect(pick.getByRole("checkbox")).toHaveCount(2);
  await pick.getByRole("checkbox", { name: "Bass" }).uncheck();
  await pick.getByTestId("import-go").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel)).toBe("Import 1 channel from Song A");
  const tracks = await page.evaluate(() => (window as unknown as S).mdSession.project.tracks.map((t) => ({ name: t.name, modules: t.modules.map((m) => m.kind), clips: t.clips.length })));
  expect(tracks).toEqual([{ name: "Vox", modules: ["eq"], clips: 1 }]);
  await expect(page.getByTestId("status")).toContainText("Song A is unchanged");
  expect(await readSong(page)).toBe(before);
  // One step: ⌘Z takes it all back.
  await page.keyboard.press("ControlOrMeta+z");
  expect(await page.evaluate(() => (window as unknown as S).mdSession.project.tracks.length)).toBe(0);
});
