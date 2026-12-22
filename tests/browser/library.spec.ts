import { expect, test, type Page } from "@playwright/test";
import { timeX } from "./support/deck.ts";
import { sineWav } from "./support/wav.ts";

// The Audio Library panel, the clip manager (draft pp. 10–12; owner's notes, 2026-12-09):
// folders on disk, files once each with their uses, Go →, filters, drag onto a channel, and
// library files filed under a channel.

type W = { mdSession: { project: { rate: number; pool: { id: string; name: string; family: string | null }[]; tracks: { id: string; name: string; family: string | null; clips: { id: string; source: string; start: number }[]; }[] }; view: { selectedClips: string[] }; files: Map<string, string> } };
const session = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { tracks: s.project.tracks.map((t) => ({ name: t.name, clips: t.clips.map((c) => ({ id: c.id, start: c.start, source: s.project.pool.find((x) => x.id === c.source)!.name })) })), selected: s.view.selectedClips, files: [...s.files.values()] };
});
const onDisk = (page: Page) => page.evaluate(async () => {
  const out: string[] = [];
  const walk = async (d: FileSystemDirectoryHandle, at: string): Promise<void> => {
    for await (const [n, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (h.kind === "directory") {
        if (!at && ["References", "Impulses", "Presets"].includes(n)) continue;
        await walk(h as FileSystemDirectoryHandle, `${at}${n}/`);
      } else out.push(`${at}${n}`);
    }
  };
  await walk(await (await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace")).getDirectoryHandle("AudioLibrary"), "");
  return out.sort();
});

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

test("folders on disk, uses, Go →, drag a file onto a channel, and a file filed under a channel", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Kick.wav", mimeType: "audio/wav", buffer: sineWav(1, 60) },
    { name: "Snare.wav", mimeType: "audio/wav", buffer: sineWav(1, 200) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Snare");

  // I opens the Library: both files, once each, with their uses.
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("i");
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await expect(lib).toBeVisible();
  await expect(lib.getByTestId("lib-uses-Kick.wav")).toHaveText(/^1 use/);
  await expect(lib.getByTestId("lib-folder-root")).toContainText("2 files · 2 uses");

  // A new folder is made on disk and opened; moving Kick into it changes nothing in the project.
  await lib.getByTestId("lib-new-folder").click();
  await lib.getByTestId("lib-folder-name").fill("Drums");
  await lib.getByTestId("lib-folder-name").press("Enter");
  await expect(lib.getByTestId("lib-folder-Drums")).toContainText("0 files · 0 uses");
  await lib.getByTestId("lib-folder-root").click();
  await lib.getByTestId("lib-file-Kick.wav").click();
  await lib.getByTestId("lib-move").selectOption("Drums");
  await expect(lib.getByTestId("lib-folder-Drums")).toContainText("1 file · 1 use");
  expect(await onDisk(page)).toEqual(["Drums/Kick.wav", "Snare.wav"]);
  expect((await session(page)).files).toContain("Drums/Kick.wav");

  // Drag Kick from the library onto Snare's row: one more use, on the channel, where it was dropped.
  await lib.getByTestId("lib-folder-Drums").click();
  const at = 240_000 + 48_000;
  const x = await timeX(page, at);
  // The Library is a large window (owner's notes, 2026-12-10): move it aside by its header, so
  // Snare's row shows, then drop to the left of it.
  const lb = (await lib.boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + 20);
  await page.mouse.down();
  await page.mouse.move(lb.x + lb.width / 2 + 400, lb.y + 20, { steps: 5 });
  await page.mouse.up();
  expect((await lib.boundingBox())!.x).toBeGreaterThan(lb.x + 350);
  await lib.getByTestId("lib-file-Kick.wav").dragTo(page.getByTestId("deck-canvas"), { targetPosition: { x: Math.min(Math.max(x, 20), 250), y: 108 + 64 + 20 } });
  await expect.poll(async () => (await session(page)).tracks[1]!.clips.map((c) => c.source)).toEqual(["Snare", "Kick"]);
  let st = await session(page);
  await expect(lib.getByTestId("lib-uses-Kick.wav")).toHaveText(/^2 uses/);
  await expect(page.getByTestId("status")).toContainText("use 2 of 2");

  // ⌥⇧ and the arrows move the window back from the keyboard.
  await lib.getByTestId("lib-list").focus();
  for (let i = 0; i < 17; i++) await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect.poll(async () => (await lib.boundingBox())!.x).toBeLessThan(lb.x + 10);
  // Expand Kick: both uses, each with Go →, which selects the use.
  await lib.getByRole("button", { name: "Show the 2 uses of Kick.wav" }).click();
  await expect(lib.getByRole("list", { name: "Uses of Kick.wav" }).getByRole("listitem")).toHaveCount(2);
  await lib.getByTestId("lib-go-0").click();
  st = await session(page);
  expect(st.selected).toEqual([st.tracks[0]!.clips[0]!.id]);

  // Imports go into the open folder. Kick 2 is filed under Kick from the Library.
  await page.getByTestId("import-input").setInputFiles([{ name: "Kick 2.wav", mimeType: "audio/wav", buffer: sineWav(1, 64) }]);
  await expect.poll(() => onDisk(page)).toContain("Drums/Kick 2.wav");
  // Nudge the Library right so the channels' names show beside it.
  await lib.getByTestId("lib-list").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Alt+Shift+ArrowRight");
  await page.getByTestId("channel-0").click();
  await lib.getByTestId("lib-file-Kick 2.wav").click();
  await lib.getByTestId("lib-file-Kick 2.wav").dragTo(lib.getByTestId("lib-chan-0"));
  await expect(page.getByTestId("status")).toContainText("Kick 2.wav is filed under Kick");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("2 files");

  // Filters and search across folders.
  await lib.getByTestId("lib-folder-root").click();
  await lib.getByTestId("lib-filter-used").click();
  await expect(lib.getByTestId("lib-list").locator(".md-lib-file")).toHaveCount(1); // Snare: Kick lives in Drums
  await lib.getByTestId("lib-filter-all").click();
  await lib.getByTestId("lib-search").fill("kick");
  await expect(lib.getByTestId("lib-list").locator(".md-lib-file")).toHaveCount(2); // Drums/Kick.wav and Drums/Kick 2.wav, found from the top
  // The list's arrow keys stay in the list: with Kick's clip selected, ↓ there swaps nothing in.
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] }; view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id], area: null });
  });
  await lib.getByTestId("lib-list").focus();
  await page.keyboard.press("ArrowDown");
  expect((await session(page)).tracks[0]!.clips.map((c) => c.source)).toEqual(["Kick"]);
});

test("rename a folder, the keyboard in the list, Show in library and Select all uses from a clip", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Vox.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Vox");
  await page.getByTestId("library-button").click();
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await lib.getByTestId("lib-new-folder").click();
  await lib.getByTestId("lib-folder-name").fill("Vocals");
  await lib.getByTestId("lib-folder-name").press("Enter");
  await lib.getByTestId("lib-folder-root").click();
  await lib.getByTestId("lib-file-Vox.wav").click();
  await lib.getByTestId("lib-move").selectOption("Vocals");
  // A name already taken is refused in words and changes nothing.
  await lib.getByTestId("lib-new-folder").click();
  await lib.getByTestId("lib-folder-name").fill("Vocals");
  await lib.getByTestId("lib-folder-name").press("Enter");
  await expect(page.getByTestId("status")).toHaveText("There is already a folder called Vocals there.");
  await lib.getByTestId("lib-folder-name").press("Escape");
  // Rename moves the files with it; the project still finds its audio.
  await lib.getByTestId("lib-folder-Vocals").click();
  await lib.getByTestId("lib-rename-folder").click();
  await lib.getByTestId("lib-folder-name").fill("Lead vocals");
  await lib.getByTestId("lib-folder-name").press("Enter");
  await expect(lib.getByTestId("lib-folder-Lead vocals")).toContainText("1 file · 1 use");
  await expect(lib.getByTestId("lib-folder-Vocals")).toHaveCount(0);
  expect((await session(page)).files).toEqual(["Lead vocals/Vox.wav"]);
  // Keyboard: ↓ picks, Enter places it on the selected channel at the playhead, ] steps through uses.
  await page.getByTestId("channel-0").click();
  await lib.getByTestId("lib-list").focus();
  await page.keyboard.press("ArrowDown");
  await expect(lib.getByTestId("lib-file-Vox.wav")).toHaveAttribute("aria-current", "true");
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, playhead: 480_000 });
  });
  await lib.getByTestId("lib-list").focus();
  await page.keyboard.press("Enter");
  await expect(lib.getByTestId("lib-uses-Vox.wav")).toHaveText(/^2 uses/);
  await page.keyboard.press("]");
  let st = await session(page);
  expect(st.selected).toEqual([st.tracks[0]!.clips[0]!.id]);
  await page.keyboard.press("]");
  st = await session(page);
  expect(st.selected).toEqual([st.tracks[0]!.clips[1]!.id]);
  // From the clip: All uses, then In library opens the panel at the file.
  await lib.getByRole("button", { name: "Close Audio Library" }).click();
  await page.locator("[data-chip='all-uses']").click();
  st = await session(page);
  expect(st.selected.sort()).toEqual(st.tracks[0]!.clips.map((c) => c.id).sort());
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] }; view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id] });
  });
  // In library opens the clip's channel's folder (owner's notes, 2026-12-10), the file picked.
  await page.locator("[data-chip='in-library']").click();
  await expect(lib.getByTestId("lib-chan-0")).toHaveAttribute("class", /md-on/);
  await expect(lib.getByTestId("lib-file-Vox.wav")).toHaveAttribute("aria-current", "true");
  const title = await page.evaluate(() => (window as unknown as { mdSession: { clipTitle(id: string): string | null; project: { tracks: { clips: { id: string }[] }[] } } }).mdSession.clipTitle((window as unknown as { mdSession: { project: { tracks: { clips: { id: string }[] }[] } } }).mdSession.project.tracks[0]!.clips[1]!.id));
  expect(title).toBe("Vox.wav · use 2 of 2");
});
