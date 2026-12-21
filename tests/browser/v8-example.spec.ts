import { expect, test, type Page } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Version 8, the owner's list: "A filled example song. New project offers an example built from
// generated sounds (recipes only, no audio), with a Guide tour that walks it room by room." And:
// "Every new channel named and coloured at once. Dropping a file onto the Deck makes a channel
// named after the file, in the next palette colour, with its Desk strip already feeding the
// master. Keep it and add a test so it stays that way."

type T = { name: string; hue: number; out?: string; clips: unknown[]; modules: { kind: string; key?: string }[]; sends: { aux: string }[]; lanes: { passes: unknown[][] }[] };
type S = { mdSession: { project: { pool: { fingerprint: string }[]; tracks: T[]; auxes: { id: string; name: string }[]; chords?: { symbol: string }[] }; room: string; playing: boolean } };
const project = (page: Page) => page.evaluate(() => (window as unknown as S).mdSession.project);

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

test("New project offers the example song, built from generated sounds, and its tour walks every room", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+n");
  await expect(page.getByTestId("status")).toContainText("Example song");
  if (!(await page.getByRole("dialog", { name: "Projects" }).isVisible())) await page.getByTestId("projects-button").click();
  await page.getByTestId("open-example").click();
  await expect(page.getByTestId("example-tour")).toBeVisible({ timeout: 20_000 });
  const p = await project(page);
  expect(p.tracks.map((t) => t.name)).toEqual(["Kick", "Bass", "Keys", "Hats"]);
  expect(p.tracks.every((t) => t.clips.length === 1)).toBe(true);
  expect(p.tracks[1]!.modules.find((m) => m.kind === "comp")?.key).toBeTruthy();
  expect(p.auxes.map((a) => a.name)).toEqual(["Room"]);
  expect((p.chords ?? []).length).toBe(8);
  // The file holds recipes, never audio: the sounds are in the Library folder.
  const files = await page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace");
    const dir = await (await root.getDirectoryHandle("AudioLibrary")).getDirectoryHandle("Example song");
    const out: string[] = [];
    for await (const k of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) out.push(k);
    return out.sort();
  });
  expect(files).toEqual(["Bass.wav", "Hats.wav", "Keys.wav", "Kick.wav"]);
  // The same sounds every time: a second example reuses them.
  const fps = p.pool.map((s) => s.fingerprint);
  // The keys work at once: → moves on, ← back.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("example-tour-count")).toContainText("step 2 of 6");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("example-tour-count")).toContainText("step 1 of 6");
  // The tour, room by room.
  const rooms: string[] = [];
  for (let i = 0; i < 6; i++) {
    rooms.push(await page.evaluate(() => (window as unknown as S).mdSession.room));
    await expect(page.getByTestId("example-tour-count")).toContainText(`step ${i + 1} of 6`);
    if (i === 0 || i === 2 || i === 4) {
      await expect(page.getByTestId("opening")).toBeHidden({ timeout: 6000 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/v8-example-tour-${i + 1}.png` });
    }
    if (i < 5) await page.getByTestId("example-tour-next").click();
  }
  expect(new Set(rooms)).toEqual(new Set(["deck", "desk", "automation"]));
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByTestId("example-tour")).toHaveCount(0);
  // It plays.
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => (window as unknown as S).mdSession.playing)).toBe(true);
  await page.keyboard.press("Space");
  // A second example finds its sounds already in the Library.
  if (!(await page.getByRole("dialog", { name: "Projects" }).isVisible())) await page.getByTestId("projects-button").click();
  await page.getByTestId("open-example").click();
  await expect(page.getByTestId("example-tour-count")).toContainText("step 1 of 6", { timeout: 20_000 });
  expect((await project(page)).pool.map((s) => s.fingerprint)).toEqual(fps);
});

test("a file dropped on the Deck becomes a channel named after it, in the next colour, feeding the master", async ({ page }) => {
  const drop = async (names: string[]) => {
    const dt = await page.evaluateHandle((bufs: { name: string; data: number[] }[]) => {
      const d = new DataTransfer();
      for (const b of bufs) d.items.add(new File([new Uint8Array(b.data)], b.name, { type: "audio/wav" }));
      return d;
    }, names.map((name, i) => ({ name, data: [...sineWav(1, 220 + 50 * i)] })));
    await page.locator("main").dispatchEvent("drop", { dataTransfer: dt });
  };
  await drop(["Lead vocal.wav"]);
  await expect(page.getByTestId("channel-0")).toContainText("Lead vocal");
  // "Snare top" holds the same audio as "Lead vocal" (the Library keeps one copy), and is still
  // named after the file dropped.
  await drop(["Snare top.wav", "Room mic.wav"]);
  await expect(page.getByTestId("channel-2")).toContainText("Room mic");
  const p = await project(page);
  expect(p.tracks.map((t) => t.name)).toEqual(["Lead vocal", "Snare top", "Room mic"]);
  expect(p.tracks.map((t) => t.hue)).toEqual([0, 1, 2]);
  expect(p.tracks.every((t) => t.out === undefined)).toBe(true);
  // Its Desk strip is there, coloured and named, going to the master.
  await page.getByRole("tab", { name: "Desk" }).click();
  await expect(page.getByRole("button", { name: /^Colour of Lead vocal: Amber/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Colour of Snare top: Blue/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Colour of Room mic: Teal/ })).toBeVisible();
});
