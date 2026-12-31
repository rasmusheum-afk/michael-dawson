// Damaged copies of one take: each is ranked under the take it was made of, and the fault that pulls
// it down is named (docs/king-ledley/spec.md, "Audio quality").
import { expect, test, type Page } from "@playwright/test";
import { band } from "./band.ts";

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve());
const st = (page: Page, f: string) => page.evaluate(`(() => { const st = window.klStore; return ${f}; })()`) as Promise<any>;
const room = (page: Page, name: string) => page.getByRole("navigation", { name: "Rooms" }).getByRole("button", { name }).click();

/** "Vokal 1" with a singer's breath and softer highs, copies of it with one thing wrong each, and one
 *  that is only turned down. */
async function hurt(): Promise<void> {
  const rec = await (await navigator.storage.getDirectory()).getDirectoryHandle("Recordings");
  const from = await (await (await rec.getFileHandle("Vokal 1.wav")).getFile()).arrayBuffer();
  const raw = Float64Array.from(new Int16Array(from, 44));
  let seed = 3;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  // Nothing above 11 kHz: a long windowed sinc.
  const low = (v: Float64Array) => {
    const h = Array.from({ length: 301 }, (_, i) => ((i === 150 ? 0.4583 : Math.sin(Math.PI * 0.4583 * (i - 150)) / (Math.PI * (i - 150))) * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / 300))));
    return v.map((_, n) => h.reduce((s, c, i) => s + c * (v[n + 150 - i] ?? 0), 0));
  };
  let [one, two, loud] = [0, 0, 0];
  const x = raw.map((v) => {
    one += 0.325 * (v - one);
    two += 0.325 * (one - two);
    loud += 0.004 * (Math.abs(two) - loud);
    return two + 0.03 * loud * rnd();
  });
  const made: [string, Float64Array][] = [
    ["vox whole", x],
    ["vox turned down", x.map((v) => v * 0.2)],
    ["vox clipped", x.map((v) => Math.max(-5000, Math.min(5000, v * 3)))],
    ["vox hissing", x.map((v) => v + 330 * rnd())],
    ["vox small", low(x)],
    ["vox dropping", x.map((v, i) => (i % 24_000 < 600 ? 0 : v))],
  ];
  for (const [name, v] of made) {
    const w = await (await rec.getFileHandle(`${name}.wav`, { create: true })).createWritable();
    await w.write(new Uint8Array(from, 0, 44));
    await w.write(Int16Array.from(v, (s) => Math.round(s)));
    await w.close();
  }
}

test("a damaged take is ranked under the one it was made of, and says why", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await page.evaluate(band, { few: true });
  await page.evaluate(hurt);
  await page.getByRole("button", { name: "Add MIDI" }).click();
  await room(page, "Sort");
  await page.getByRole("button", { name: "Add folder" }).first().click();
  await page.getByRole("button", { name: /^Analyse \d+$/ }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length"), { timeout: 60_000 }).toBe(0);
  const read = () => st(page, `Object.fromEntries(st.sorted.categories.find((c) => c.part.label === "Tune").files.map((f) => [st.s.files.find((x) => x.id === f.id).name, { audio: f.audio, fault: f.faults[0]?.name ?? null }]))`);
  const got = await read();
  const good = got["vox whole.wav"].audio;
  expect(good).toBeGreaterThan(0.8);
  expect(Math.abs(got["vox turned down.wav"].audio - good)).toBeLessThan(0.05);
  expect(got["vox clipped.wav"]).toMatchObject({ fault: "Clipped" });
  expect(got["vox hissing.wav"]).toMatchObject({ fault: "Noisy rests" });
  expect(got["vox small.wav"].fault).toMatch(/^Cut off at 1[01]\.\d kHz$/);
  expect(got["vox dropping.wav"]).toMatchObject({ fault: "Drop-outs" });
  for (const n of ["clipped", "hissing", "small"]) expect(got[`vox ${n}.wav`].audio, n).toBeLessThan(0.75 * good);
  // A drop-out counts, but the least.
  expect(got["vox dropping.wav"].audio).toBeLessThan(0.95 * good);
  expect(got["vox dropping.wav"].audio).toBeGreaterThan(got["vox clipped.wav"].audio);

  // The table names the fault, and the line under it says everything about the chosen one.
  await st(page, `st.show({ show: "categories", category: st.sorted.categories.find((c) => c.part.label === "Tune").id })`);
  const row = page.getByRole("option").filter({ hasText: "vox clipped.wav" });
  await expect(row).toContainText("Clipped");
  const why = page.getByRole("group", { name: "What is wrong with the chosen recording" });
  await expect(why).toContainText("Choose a recording");
  await row.click();
  await expect(why).toContainText(/Audio 0\.\d\d\s*Clipped −\d+ % About \d+ % of its loud waves have flat tops\./);
  await shot(page, "faults");

  // What an earlier King Ledley read has no faults in it: it is out of date until it is read again.
  await page.evaluate(() => new Promise<void>((done, fail) => {
    const open = indexedDB.open("king-ledley");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction("analyses", "readwrite");
      const all = t.objectStore("analyses").openCursor();
      all.onsuccess = () => {
        const c = all.result;
        if (!c) return;
        const { sound: _, by: __, ...old } = c.value;
        c.update({ ...old, clips: 0, air: 20, follows: 0.9 });
        c.continue();
      };
      t.oncomplete = () => {
        open.result.close();
        done();
      };
      t.onerror = () => fail(t.error);
    };
  }));
  await st(page, "st.save()");
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByText(/listens for other faults now\. Press Analyse in Sort/)).toBeVisible();
  const n = await st(page, "st.waiting().length");
  expect(n).toBe(await st(page, "st.analyses.size"));
  await room(page, "Sort");
  await expect(page.getByRole("option").first()).toContainText("Out of date");
  await page.getByRole("button", { name: `Analyse ${n}` }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length"), { timeout: 60_000 }).toBe(0);
  expect(await read()).toEqual(got);
  expect(errors).toEqual([]);
});
