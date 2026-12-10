import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 10, Library roles (docs/spec/panels/audio-library.md; build prompt §6, §12): the Library
// has References/, Impulses/ and Presets/; a module's settings are saved as a preset file in
// Presets/<Module>/ and loaded back as one named step, never overwriting a file.

type S = { mdSession: { project: { tracks: { clips: { id: string; name: string; effects: { kind: string; feedback?: number }[] }[] }[] }; view: object; setView(v: unknown): void; history: { undoLabel: string | null } } };

test("A Delay's settings are saved as a preset in the Library's Presets/Delay folder and loaded back as one step", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Snare.wav", mimeType: "audio/wav", buffer: sineWav(1, 220) }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]?.clips.length ?? 0)).toBe(1);
  await page.evaluate(() => {
    const s = (window as unknown as S).mdSession;
    s.setView({ ...s.view, selectedClips: [s.project.tracks[0]!.clips[0]!.id], tier: 1, area: null });
  });
  await page.getByTestId("context-strip").getByRole("button", { name: /^FX/ }).click();
  await page.getByTestId("fx-add-delay").click();
  const win = page.getByRole("dialog", { name: "Delay, clip Snare" });
  const fb = () => page.evaluate(() => (window as unknown as S).mdSession.project.tracks[0]!.clips[0]!.effects[0]!.feedback);
  const undo = () => page.evaluate(() => (window as unknown as S).mdSession.history.undoLabel);

  // The role folders exist in the Library.
  const roles = await page.evaluate(async () => {
    const lib = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace")).getDirectoryHandle("AudioLibrary");
    const out: string[] = [];
    for await (const [n, h] of (lib as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) if (h.kind === "directory") out.push(n);
    return out.sort();
  });
  expect(roles).toEqual(["Impulses", "Presets", "References"]);

  await expect(win.getByTestId("preset-pick")).toContainText("None saved yet");
  await win.getByRole("spinbutton", { name: "Feedback in %" }).fill("60");
  await page.keyboard.press("Enter");
  expect(await fb()).toBeCloseTo(0.6, 6);

  // Save as preset: named, written where the status line says.
  await win.getByTestId("preset-save").click();
  await expect(win.getByTestId("preset-name")).toBeFocused();
  await page.keyboard.type("Slap");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText('Saved preset "Slap" to AudioLibrary/Presets/Delay');
  const file = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
    const dir = await (await (await root.getDirectoryHandle("AudioLibrary")).getDirectoryHandle("Presets")).getDirectoryHandle("Delay");
    return JSON.parse(await (await (await dir.getFileHandle("Slap.json")).getFile()).text()) as { module: string; settings: { feedback: number; id?: string } };
  });
  expect(file.module).toBe("delay");
  expect(file.settings.feedback).toBeCloseTo(0.6, 6);
  expect(file.settings.id).toBeUndefined();

  // The same name again is refused; nothing is overwritten.
  await win.getByRole("spinbutton", { name: "Feedback in %" }).fill("20");
  await page.keyboard.press("Enter");
  await win.getByTestId("preset-save").click();
  await page.keyboard.type("Slap");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status")).toContainText('A Delay preset named "Slap" already exists. Choose another name; nothing was overwritten.');
  await page.keyboard.press("Escape"); // leaves naming, the window stays
  await expect(win).toBeVisible();
  await expect(win.getByTestId("preset-save")).toBeFocused();

  // Load it: one named step, undone by ⌘Z.
  await win.getByTestId("preset-pick").selectOption("Slap");
  await win.getByTestId("preset-load").click();
  await expect.poll(undo).toBe("Load preset Slap · Delay · Snare");
  expect(await fb()).toBeCloseTo(0.6, 6);
  await expect(page.getByTestId("fx-state")).toHaveText("preview ready", { timeout: 20_000 });
  // Loading the same settings again is refused in words and changes nothing.
  await win.getByTestId("preset-load").click();
  await expect(page.getByTestId("status")).toContainText("Delay already has these settings.");
  expect(await undo()).toBe("Load preset Slap · Delay · Snare");
});
