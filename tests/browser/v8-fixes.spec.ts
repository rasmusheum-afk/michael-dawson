import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Fixes from the bug scan of revision 8 (owner, 2026-12-21: "I'm discovering a lot of bugs. Scan
// for bugs and issues."), each driven in the built app.

type Mod = { id: string; kind: string; [k: string]: unknown };
type S = {
  mdSession: {
    project: { tracks: { id: string; modules: Mod[] }[] };
    simulateFailure(kind: string): void;
    compView(strip: string, m: Mod): { state: string };
    exportState: { results: Record<string, { lufs: number } | undefined> };
  };
};

test.beforeEach(async ({ page }) => {
  await page.goto("/?spike");
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry("md-workspace", { recursive: true }).catch(() => undefined);
  });
});

async function open(page: Page, seconds = 3) {
  await page.goto("/");
  await expect(page.getByTestId("deck-canvas")).toBeVisible();
  await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
  await page.getByTestId("import-input").setInputFiles([{ name: "Pad.wav", mimeType: "audio/wav", buffer: sineWav(seconds, 220) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
}

test("after the renderer stops, an undone import that comes back still renders: the new one was given every file", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("channel-0")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as S).mdSession.simulateFailure("worker-died"));
  await expect(page.getByTestId("status")).toContainText("The background renderer stopped working");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.getByTestId("channel-0")).toContainText("Pad");
  await page.getByRole("button", { name: "Export" }).click();
  const panel = page.getByRole("dialog", { name: "Export" });
  await panel.getByTestId("export-render").click();
  await expect(panel.getByTestId("export-readings-stereo")).toBeVisible({ timeout: 30_000 });
  // The sine is in the mix, not silence.
  const lufs = await page.evaluate(() => (window as unknown as S).mdSession.exportState.results["stereo"]!.lufs);
  expect(lufs).toBeGreaterThan(-30);
});

test("after the renderer stops, a Compressor's lanes it was still reading are asked of the new one", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "Add module to Pad" }).click();
  await page.getByRole("menu", { name: "Add module to Pad" }).getByRole("menuitem", { name: "Compressor" }).click();
  await page.keyboard.press("Escape");
  const state = (shift: number) => page.evaluate((d) => {
    const s = (window as unknown as S).mdSession;
    const t = s.project.tracks[0]!;
    const m = t.modules.find((x) => x.kind === "comp")!;
    // The settings a drag shows: the threshold moved by `d` dB.
    return s.compView(t.id, d ? { ...m, threshold: (m["threshold"] as number) + d } : m).state;
  }, shift);
  await expect.poll(() => state(0), { timeout: 20_000 }).toBe("ready");
  // A drag asks for new lanes, and the renderer stops before it answers.
  expect(await state(-3)).toBe("measuring");
  await page.evaluate(() => (window as unknown as S).mdSession.simulateFailure("worker-died"));
  await expect.poll(() => state(-3), { timeout: 20_000 }).toBe("ready");
});

test("a project at 44.1 kHz opened after one at 48 kHz plays at 44.1 kHz, with no word of a device change", async ({ page }) => {
  // A bug scan of revision 8: the speakers stayed at the first project's rate, and every play
  // said the device had changed and that playback had stopped while it played on.
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(new URL("../fixtures/revisions/revision-7.json", import.meta.url), "utf8");
  const at48 = JSON.parse(text) as { name: string; number: number; project: { rate: number; pool: { length: number }[]; tracks: { clips: { start: number; length: number }[] }[] } };
  const at44 = structuredClone(at48);
  at44.name = "Song at 44";
  const k = 44_100 / 48_000;
  at44.project.rate = 44_100;
  for (const s of at44.project.pool) s.length = Math.round(s.length * k);
  for (const t of at44.project.tracks) for (const c of t.clips) Object.assign(c, { start: Math.round(c.start * k), length: Math.round(c.length * k) });
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("/?spike");
  await page.evaluate(
    async ({ files, bass, keys }) => {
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
      const projects = await root.getDirectoryHandle("Projects", { create: true });
      for (const f of files) await put(await projects.getDirectoryHandle(f.name, { create: true }), `${f.name} — v1.json`, f.text);
    },
    { files: [at48, at44].map((f) => ({ name: f.name, text: JSON.stringify(f) })), bass: [...sineWav(4, 110)], keys: [...sineWav(4, 330)] },
  );
  type R = { mdSession: { playing: boolean; outputRate: number | null; lastFailure: string | null; project: { rate: number } } };
  const read = () => page.evaluate(() => { const s = (window as unknown as R).mdSession; return { playing: s.playing, out: s.outputRate, failure: s.lastFailure, rate: s.project.rate }; });
  await page.goto("/");
  const heard: { out: number | null; rate: number }[] = [];
  for (const name of [at48.name, at44.name]) {
    await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
    const dialog = page.getByRole("dialog", { name: "Projects" });
    if (!(await dialog.isVisible())) await page.getByTestId("projects-button").click();
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: `${name} — v1` }).click();
    await expect(page.getByTestId("status")).toContainText(`Opened ${name} — v1.json`);
    await expect(page.getByTestId("channel-1")).toContainText("Keys");
    await page.getByTestId("deck-canvas").focus();
    await page.keyboard.press("Space");
    await expect.poll(async () => (await read()).playing).toBe(true);
    const r = await read();
    expect(r.failure).toBeNull();
    await expect(page.getByTestId("status")).not.toContainText("The audio device changed");
    heard.push({ out: r.out, rate: r.rate });
    await page.keyboard.press("Space");
    await expect.poll(async () => (await read()).playing).toBe(false);
  }
  expect(heard).toEqual([{ out: 48_000, rate: 48_000 }, { out: 44_100, rate: 44_100 }]);
});
