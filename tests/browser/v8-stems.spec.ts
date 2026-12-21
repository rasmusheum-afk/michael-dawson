import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Stems in one pass … a checkbox list of channels, group buses and
// auxes, all ticked by default, every file starting on the same sample and running to the end of
// the longest tail. A mono source writes a mono file."

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // The folder picker answers with a folder in the browser's private storage.
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle("stems-test", { create: true });
    };
  });
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
    await root.removeEntry("stems-test", { recursive: true }).catch(() => undefined);
  });
});

test("Export Stems: every strip ticked, one render, mono files for centred mono channels, all the same length", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([
    { name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(2, 80) },
    { name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(1, 440) },
  ]);
  await expect(page.getByTestId("channel-1")).toContainText("Keys");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-what-stems").check();
  const boxes = panel.getByTestId("export-stems").getByRole("checkbox");
  await expect(boxes).toHaveCount(3);
  for (const b of await boxes.all()) await expect(b).toBeChecked();
  // Opus and the range are not offered for stems.
  await expect(panel.getByText("Opus")).toHaveCount(0);
  await expect(panel.getByText("Highlighted area")).toHaveCount(0);
  await panel.getByTestId("export-render").click();
  const rows = panel.getByTestId("export-stem-readings").locator("tbody tr");
  await expect(rows).toHaveCount(3, { timeout: 30_000 });
  await expect(rows.nth(0)).toContainText("Bass");
  await expect(rows.nth(0)).toContainText("mono");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 4000 });
  await page.screenshot({ path: "test-results/stems.png" });
  await panel.getByTestId("save-stems").click();
  await expect(panel.getByRole("status")).toContainText("Saved 3 stems in stems-test", { timeout: 10_000 });
  const files = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("stems-test");
    const out: { name: string; channels: number; bytes: number }[] = [];
    for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) {
      const b = new DataView(await (await h.getFile()).arrayBuffer());
      out.push({ name, channels: b.getUint16(22, true), bytes: b.byteLength });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });
  expect(files.map((f) => f.name)).toEqual(["Aux 1 24-bit.wav", "Bass 24-bit.wav", "Keys 24-bit.wav"]);
  expect(files.find((f) => f.name.startsWith("Bass"))!.channels).toBe(1);
  // Same length: the mono ones are half the bytes of a stereo one would be, the frames match.
  const frames = files.map((f) => (f.bytes - 44) / (3 * f.channels));
  expect(new Set(frames.map((x) => Math.round(x))).size).toBe(1);
});

test("Export Handoff bundle: stems from bar 1, the MIDI file, the notes, the project file and the originals, in a new folder", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Bass.wav", mimeType: "audio/wav", buffer: sineWav(2, 80) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Bass");
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-what-bundle").check();
  await panel.getByTestId("export-render").click();
  await expect(panel.getByTestId("save-bundle")).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId("save-bundle").click();
  await expect(panel.getByRole("status")).toContainText("Saved the handoff bundle in stems-test/Untitled handoff", { timeout: 10_000 });
  const tree = await page.evaluate(async () => {
    const list = async (d: FileSystemDirectoryHandle, at: string): Promise<string[]> => {
      const out: string[] = [];
      for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind === "directory") out.push(...(await list(h as FileSystemDirectoryHandle, `${at}${name}/`)));
        else out.push(`${at}${name}`);
      }
      return out;
    };
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("stems-test")).getDirectoryHandle("Untitled handoff");
    const mid = new Uint8Array(await (await (await dir.getFileHandle("Untitled.mid")).getFile()).arrayBuffer());
    const notes = await (await (await dir.getFileHandle("Notes.txt")).getFile()).text();
    return { files: (await list(dir, "")).sort(), head: String.fromCharCode(...mid.subarray(0, 4)), notes };
  });
  expect(tree.files).toEqual(["Audio/Bass.wav", "Notes.txt", "Stems/Bass 24-bit.wav", "Untitled.json", "Untitled.mid"]);
  expect(tree.head).toBe("MThd");
  expect(tree.notes).toContain("Bar 1 starts at sample");
});

test("the handoff bundle numbers two originals of one name from two Library folders, never writing one over the other", async ({ page }) => {
  // A bug scan of revision 8: the bundle's Audio folder kept only the last of them.
  await page.goto("/");
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Take.wav", mimeType: "audio/wav", buffer: sineWav(2, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Take");
  await page.evaluate(() => { (window as unknown as { mdSession: { libraryFolder: string } }).mdSession.libraryFolder = "Vox"; });
  await page.getByTestId("import-input").setInputFiles([{ name: "Take.wav", mimeType: "audio/wav", buffer: sineWav(2, 330) }]);
  await expect(page.getByTestId("channel-1")).toBeVisible();
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-what-bundle").check();
  await panel.getByTestId("export-render").click();
  await expect(panel.getByTestId("save-bundle")).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId("save-bundle").click();
  await expect(panel.getByRole("status")).toContainText("and 2 original files", { timeout: 10_000 });
  const audio = await page.evaluate(async () => {
    const dir = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("stems-test")).getDirectoryHandle("Untitled handoff")).getDirectoryHandle("Audio");
    const out: { name: string; size: number }[] = [];
    for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) out.push({ name, size: (await h.getFile()).size });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });
  expect(audio.map((f) => f.name)).toEqual(["Take 2.wav", "Take.wav"]);
  expect(audio.every((f) => f.size > 44)).toBe(true);
});
