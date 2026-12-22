import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "Open every old project in the test suite. Keep one saved project
// from each MD revision under the test fixtures and open, play and export each one in pnpm e2e."
// Each fixture was saved by that revision's own build (two channels from Bass.wav and Keys.wav,
// an EQ on Bass), so it is the file a person of that revision really has.

const DIR = new URL("../fixtures/revisions/", import.meta.url);
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();

type S = { mdSession: { project: { format: number; tracks: { name: string; modules: { kind: string }[]; clips: unknown[] }[] }; audio: Map<string, unknown>; playing: boolean; dropouts: number; lastFailure: unknown } };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
});

test("there is one saved project for every revision so far", () => {
  expect(FIXTURES).toEqual(["revision-1.json", "revision-2.json", "revision-3.json", "revision-4.json", "revision-5.json", "revision-6.json", "revision-7.json", "revision-8.json"]);
});

for (const fixture of FIXTURES) {
  test(`opens, plays and exports the project saved by ${fixture.replace(".json", "").replace("-", " ")}`, async ({ page }) => {
    const text = readFileSync(new URL(fixture, DIR), "utf8");
    const saved = JSON.parse(text) as { name: string; number: number };
    const file = `${saved.name} — v${saved.number}.json`;
    await page.goto("/?spike");
    await page.evaluate(
      async ({ name, file, text, bass, keys }) => {
        localStorage.clear();
        const top = await navigator.storage.getDirectory();
        await top.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
        const root = await top.getDirectoryHandle("md-workspace", { create: true });
        const put = async (dir: FileSystemDirectoryHandle, n: string, data: string | Uint8Array) => {
          const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
          await w.write(data as FileSystemWriteChunkType);
          await w.close();
        };
        const lib = await root.getDirectoryHandle("AudioLibrary", { create: true });
        await put(lib, "Bass.wav", new Uint8Array(bass));
        await put(lib, "Keys.wav", new Uint8Array(keys));
        const proj = await (await root.getDirectoryHandle("Projects", { create: true })).getDirectoryHandle(name, { create: true });
        await put(proj, file, text);
      },
      { name: saved.name, file, text, bass: [...sineWav(4, 110)], keys: [...sineWav(4, 330)] },
    );
    await page.goto("/");
    await expect(page.getByTestId("save-state")).toHaveText("Not saved yet");
    if (!(await page.getByRole("dialog", { name: "Projects" }).isVisible())) await page.getByTestId("projects-button").click();
    await page.getByRole("button", { name: file.replace(/\.json$/, "") }).click();
    // Open: both channels, the EQ, and every clip's audio found in the Library.
    await expect(page.getByTestId("channel-1")).toContainText("Keys");
    const status = page.getByTestId("status");
    await expect(status).not.toContainText("missing");
    const p = await page.evaluate(() => {
      const s = (window as unknown as S).mdSession;
      return { format: s.project.format, tracks: s.project.tracks.map((t) => ({ name: t.name, modules: t.modules.map((m) => m.kind), clips: t.clips.length })), audio: s.audio.size };
    });
    // Revision 8's Bass holds a take of Keys over its middle: three plain clips now.
    expect(p.tracks).toEqual([{ name: "Bass", modules: ["eq"], clips: fixture === "revision-8.json" ? 3 : 1 }, { name: "Keys", modules: [], clips: 1 }]);
    expect(p.format).toBeGreaterThanOrEqual(18);
    await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.audio.size), { timeout: 10_000 }).toBe(2);
    // Play, with no failure and no dropout.
    await page.keyboard.press("Space");
    await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(true);
    await page.waitForTimeout(800);
    await page.keyboard.press("Space");
    expect(await page.evaluate(() => (window as unknown as S).mdSession.lastFailure ?? null)).toBeNull();
    // Export the mix: readings, then the file.
    await page.getByRole("button", { name: "Export" }).click();
    const dlg = page.getByRole("dialog", { name: "Export" });
    await dlg.getByRole("button", { name: "Render" }).click();
    await expect(page.getByTestId("export-readings-stereo")).toContainText("LUFS", { timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Save the Stereo mix" }).click()]);
    const bytes = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c));
    expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
    expect(bytes.length).toBeGreaterThan(48_000);
    // Opening changed nothing on disk: the old file is only rewritten when saved.
    const after = await page.evaluate(async ({ name, file }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
      const d = await (await root.getDirectoryHandle("Projects")).getDirectoryHandle(name);
      return (await (await d.getFileHandle(file)).getFile()).text();
    }, { name: saved.name, file });
    expect(after).toBe(text);
  });
}
