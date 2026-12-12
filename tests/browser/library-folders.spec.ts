import { expect, test, type Page } from "@playwright/test";
import { BAR1 } from "./support/deck.ts";
import { hitsWav, sineWav } from "./support/wav.ts";

// The Library after the owner's notes of 2026-12-10 (docs/spec/panels/audio-library.md): one
// folder per channel with its name and colour; files added without a channel being made; a file
// made a take by dropping it on a channel's folder; Delete, refused while the file plays and
// otherwise to Deleted, with ⌘Z putting it back; the sync window; ⌥↓ taking audio from the other
// channels' folders. Real pointer and key events throughout.

type Src = { id: string; name: string; fingerprint: string; family: string | null; origin: number; syncOffset: number; synced: boolean; hit?: number };
type W = { mdSession: { project: { rate: number; pool: Src[]; tracks: { id: string; name: string; family: string | null; clips: { id: string; source: string; start: number; sourceStart: number }[]; takes: { source: string; start: number; sourceStart: number; length: number }[] }[] }; playing: boolean; syncPlaying: boolean; history: { undoLabel: string | null }; view: object; setView(v: unknown): void } };
const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { tracks: s.project.tracks, pool: s.project.pool, playing: s.playing, syncPlaying: s.syncPlaying, undo: s.history.undoLabel };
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
const area = (page: Page, row: number, from: number, to: number) => page.evaluate(([r, a, b]) => {
  const s = (window as unknown as W).mdSession;
  s.setView({ ...s.view, area: { first: r, last: r, from: a, to: b }, selectedClips: [] });
}, [row, from, to] as const);

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
  await page.goto("/");
  await expect(page.getByTestId("opening")).toHaveCount(0, { timeout: 10_000 });
});

test("channel folders, files added without a channel, a take by dropping on a folder, and Delete with ⌘Z", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([
    { name: "Lead.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) },
    { name: "Double.wav", mimeType: "audio/wav", buffer: sineWav(6, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Double");
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("i");
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  // One folder per channel, with its name and its colour; the first channel's folder is open.
  await expect(lib.getByTestId("lib-chan-0")).toContainText("Lead");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 0 takes");
  await expect(lib.getByTestId("lib-chan-1")).toContainText("Double");
  expect(await lib.getByTestId("lib-chan-1").getAttribute("style")).toContain("--md-hue-1");
  await expect(lib.getByTestId("lib-chan-0")).toHaveAttribute("aria-current", "true");
  await expect(lib.getByTestId("lib-file-Lead.wav")).toContainText("on the channel");

  // Added in Not in a channel: copied into the library, and no channel or clip is made.
  await lib.getByTestId("lib-loose").click();
  await expect(lib.getByTestId("lib-list")).toContainText("Every file in the library is in a channel's folder");
  await lib.getByTestId("lib-add-input").setInputFiles([{ name: "Lead take.wav", mimeType: "audio/wav", buffer: sineWav(6, 225) }]);
  await expect(page.getByTestId("status")).toContainText("Added to the Audio Library: Lead take.wav, in no channel.");
  await expect(lib.getByTestId("lib-file-Lead take.wav")).toBeVisible();
  let st = await state(page);
  expect(st.tracks.map((t) => t.name)).toEqual(["Lead", "Double"]);
  expect(st.pool.map((x) => x.name)).toEqual(["Lead", "Double"]);
  expect(await onDisk(page)).toEqual(["Double.wav", "Lead take.wav", "Lead.wav"]);

  // Dropped on Lead's folder it becomes one of Lead's takes, lined up with Lead's original.
  await lib.getByTestId("lib-file-Lead take.wav").dragTo(lib.getByTestId("lib-chan-0"));
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 1 take");
  await expect(page.getByTestId("takes-0")).toHaveText("1 take · ↑ ↓");
  st = await state(page);
  const take = st.pool.find((x) => x.name === "Lead take")!;
  expect(take.family).toBe(st.tracks[0]!.family);
  expect(take.origin - take.syncOffset).toBe(st.tracks[0]!.clips[0]!.start);

  // Added in Lead's folder, files are Lead's takes in one step.
  await lib.getByTestId("lib-chan-0").click();
  await expect(lib.getByTestId("lib-add")).toHaveText("Add takes to Lead…");
  await lib.getByTestId("lib-add-input").setInputFiles([{ name: "Lead take 2.wav", mimeType: "audio/wav", buffer: sineWav(6, 230) }]);
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 2 takes");
  await expect(page.getByTestId("status")).toContainText("Added Lead take 2.wav to Lead's takes");
  expect((await state(page)).undo).toBe("Take of Lead · Lead take 2.wav");

  // Delete is refused while a clip plays the file: in words, and nothing changes.
  await lib.getByTestId("lib-file-Lead.wav").click();
  await lib.getByTestId("lib-list").focus();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("status")).toHaveText("Lead plays in 1 clip on Lead. Delete those first, then the file.");
  expect((await state(page)).tracks[0]!.clips).toHaveLength(1);
  expect(await onDisk(page)).toContain("Lead.wav");

  // A take that plays nowhere: Delete moves it to Deleted, and ⌘Z puts it back.
  await lib.getByTestId("lib-file-Lead take 2.wav").click();
  await lib.getByTestId("lib-delete").click();
  await expect(page.getByTestId("status")).toHaveText("Deleted Lead take 2.wav: it is in the Library's Deleted folder. ⌘Z puts it back.");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 1 take");
  await expect(lib.getByTestId("lib-deleted")).toContainText("1 file");
  expect(await onDisk(page)).toContain("Deleted/Lead take 2.wav");
  await page.keyboard.press("Control+z");
  await expect.poll(() => onDisk(page)).toContain("Lead take 2.wav");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 2 takes");
  await expect(lib.getByTestId("lib-deleted")).toContainText("0 files");
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => onDisk(page)).toContain("Deleted/Lead take 2.wav");
  // Put back returns the file; the project's step stays, so it waits in Not in a channel.
  await lib.getByTestId("lib-deleted").click();
  await lib.getByTestId("lib-file-Lead take 2.wav").click();
  await lib.getByTestId("lib-restore").click();
  await expect.poll(() => onDisk(page)).toEqual(["Double.wav", "Lead take 2.wav", "Lead take.wav", "Lead.wav"]);
  await lib.getByTestId("lib-loose").click();
  await expect(lib.getByTestId("lib-file-Lead take 2.wav")).toBeVisible();

  // Move to → Not in a channel takes a take out of its folder; ⌘Z puts it in again.
  await lib.getByTestId("lib-chan-0").click();
  await lib.getByTestId("lib-file-Lead take.wav").click();
  await lib.getByTestId("lib-move-to").selectOption("(none)");
  await expect(page.getByTestId("status")).toContainText("Lead take.wav left Lead's folder");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 0 takes");
  await page.keyboard.press("Control+z");
  await expect(lib.getByTestId("lib-chan-0")).toContainText("1 file · 1 take");
});

test("the sync window: a highlighted transient becomes the hit, the song place is typed and nudged, Space plays it over the mix, and the take lands where it was synced", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([{ name: "Lead.wav", mimeType: "audio/wav", buffer: hitsWav(8, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Lead");
  await page.getByTestId("library-button").click();
  const lib = page.getByRole("dialog", { name: "Audio Library" });
  await lib.getByTestId("lib-loose").click();
  await lib.getByTestId("lib-add-input").setInputFiles([{ name: "Late.wav", mimeType: "audio/wav", buffer: hitsWav(6, [1.5]) }]);
  await expect(lib.getByTestId("lib-file-Late.wav")).toBeVisible();

  // Double-click opens it large, in place of the Library.
  await lib.getByTestId("lib-file-Late.wav").dblclick();
  const win = page.getByRole("dialog", { name: "Sync Late.wav" });
  await expect(win).toBeVisible();
  await expect(lib).toHaveCount(0);
  await expect(win.getByTestId("sync-state")).toHaveText("Not synced yet: it starts on 1.1.");

  // Drag across the hit at 1.5 s: its onset becomes the file's hit, in one step.
  const cv = win.getByTestId("sync-canvas");
  const box = (await cv.boundingBox())!;
  const xAt = (sec: number) => box.x + (sec / 6) * box.width;
  await page.mouse.move(xAt(1.35), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(xAt(1.65), box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("status")).toContainText("The strongest transient in the highlight is at 1.5");
  const hitText = await win.getByTestId("sync-hit").inputValue();
  expect(Math.abs(Number(hitText) - 1.5)).toBeLessThan(0.006);
  let st = await state(page);
  let late = st.pool.find((x) => x.name === "Late")!;
  expect(Math.abs(late.hit! - 72_000)).toBeLessThan(300);
  expect(late.synced).toBe(false);
  expect(st.undo).toMatch(/^Hit of Late\.wav · 1\.5\d\d s$/);

  // Typed: the hit falls on bar 2, beat 1; the file moves so it lands there and is synced.
  const bar2 = BAR1 + 4 * 28_800;
  await win.getByTestId("sync-falls").fill("2.1");
  await win.getByTestId("sync-falls").press("Enter");
  await expect(page.getByTestId("status")).toContainText("Late.wav's hit falls on 2.1");
  await expect(win.getByTestId("sync-state")).toContainText("Synced: its hit falls on 2.1");
  st = await state(page);
  late = st.pool.find((x) => x.name === "Late")!;
  expect(late.origin - late.syncOffset + late.hit!).toBe(bar2);
  expect(late.synced).toBe(true);

  // Enter gave the keys back to the window: ← → nudge it 1 ms each (⇧ 10 ms); a run is one step.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowLeft");
  st = await state(page);
  late = st.pool.find((x) => x.name === "Late")!;
  expect(late.origin - late.syncOffset + late.hit!).toBe(bar2 + 3 * 48 - 480);
  expect(st.undo).toBe("Nudge Late.wav · −7 ms");
  await page.keyboard.press("Control+z");
  st = await state(page);
  late = st.pool.find((x) => x.name === "Late")!;
  expect(late.origin - late.syncOffset + late.hit!).toBe(bar2);

  // Space plays the file over the mix; Space again stops.
  await page.keyboard.press("Space");
  await expect.poll(async () => (await state(page)).syncPlaying).toBe(true);
  await expect(win.getByTestId("sync-play")).toHaveText("Stop");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await state(page)).playing).toBe(false);

  // Esc goes back to the Library with the file picked; dropped on Lead's folder it keeps its place.
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  await expect(lib).toBeVisible();
  await expect(lib.getByTestId("lib-file-Late.wav")).toHaveAttribute("aria-current", "true");
  await lib.getByTestId("lib-file-Late.wav").dragTo(lib.getByTestId("lib-chan-0"));
  await expect(page.getByTestId("status")).toContainText("Late.wav is now a take of Lead, where it was synced");
  st = await state(page);
  late = st.pool.find((x) => x.name === "Late")!;
  const zero = late.origin - late.syncOffset;
  expect(zero + late.hit!).toBe(bar2);

  // ↓ on a stretch of Lead puts it in for exactly the stretch, from where it was synced.
  await lib.getByRole("button", { name: "Close Audio Library" }).click();
  await area(page, 0, bar2 - 12_000, bar2 + 24_000);
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("ArrowDown");
  st = await state(page);
  expect(st.tracks[0]!.takes).toEqual([expect.objectContaining({ source: late.id, start: bar2 - 12_000, length: 36_000, sourceStart: bar2 - 12_000 - zero })]);
});

test("⌥↓ tries the audio in the other channels' folders, and skips audio that does not cover the stretch", async ({ page }) => {
  await page.getByTestId("import-input").setInputFiles([
    { name: "A.wav", mimeType: "audio/wav", buffer: sineWav(6, 220) },
    { name: "B.wav", mimeType: "audio/wav", buffer: sineWav(6, 330) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("B");
  await area(page, 0, BAR1 + 48_000, BAR1 + 96_000);
  await page.getByTestId("deck-canvas").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("status")).toHaveText("A has no other takes for this stretch. Recording over it with ⇧R, or rendering an effect on it with F, makes one; ⌥↑ ↓ tries the other channels' folders.");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByTestId("status")).toHaveText("A: B · B. ⌘Z undoes.");
  let st = await state(page);
  const b = st.pool.find((x) => x.name === "B")!;
  expect(st.tracks[0]!.takes).toEqual([expect.objectContaining({ source: b.id, start: BAR1 + 48_000, sourceStart: 48_000, length: 48_000 })]);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByTestId("status")).toHaveText("A: Original. ⌘Z undoes.");
  st = await state(page);
  expect(st.tracks[0]!.takes).toEqual([]);
  // Starting before B does, B is skipped for the stretch.
  await area(page, 0, BAR1 - 48_000, BAR1 + 48_000);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.getByTestId("status")).toHaveText("Neither A's folder nor another channel's has audio for all of this stretch.");
});
