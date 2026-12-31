// Damaged copies of one take: each is ranked under the take it was made of, and the fault that pulls
// it down is named (docs/king-ledley/spec.md, "Audio quality").
import { expect, test, type Page } from "@playwright/test";
import { band } from "./band.ts";

const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve());
const st = (page: Page, f: string) => page.evaluate(`(() => { const st = window.klStore; return ${f}; })()`) as Promise<any>;
const room = (page: Page, name: string) => page.getByRole("navigation", { name: "Rooms" }).getByRole("button", { name }).click();

/** "Vokal 1" with a singer's breath and softer highs, copies of it with one thing wrong each, one
 *  that is only turned down, and one at 44.1 kHz as a WAV and as a FLAC file. */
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
  const save = async (name: string, ...parts: (Uint8Array<ArrayBuffer> | Int16Array<ArrayBuffer>)[]) => {
    const w = await (await rec.getFileHandle(name, { create: true })).createWritable();
    for (const p of parts) await w.write(p);
    await w.close();
  };
  for (const [name, v] of made) await save(`${name}.wav`, new Uint8Array(from, 0, 44), Int16Array.from(v, (s) => Math.round(s)));

  const BLOCK = 4096;
  const slow = Int16Array.from({ length: Math.floor((x.length * 0.91875) / BLOCK) * BLOCK }, (_, i) => {
    const at = i / 0.91875;
    const a = Math.floor(at);
    return Math.round(Math.max(-5000, Math.min(5000, 3 * (x[a]! + (at - a) * ((x[a + 1] ?? 0) - x[a]!)))));
  });
  const head = new DataView(from.slice(0, 44));
  head.setUint32(4, 36 + slow.byteLength, true);
  head.setUint32(24, 44_100, true);
  head.setUint32(28, 88_200, true);
  head.setUint32(40, slow.byteLength, true);
  await save("vox flat.wav", new Uint8Array(head.buffer), slow);
  // The plainest FLAC there is: every block as it is, with the format's two check sums.
  const sum = (b: Uint8Array, bits: number, poly: number) => b.reduce((c, v) => {
    c ^= v << (bits - 8);
    for (let k = 0; k < 8; k++) c = ((c << 1) ^ (c >> (bits - 1) & 1 ? poly : 0)) & (2 ** bits - 1);
    return c;
  }, 0);
  const n = slow.length;
  const flac = [new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34, 16, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x40, 0xf0, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255, ...new Array(16).fill(0)])];
  for (let b = 0; b < n / BLOCK; b++) {
    const top = [0xff, 0xf8, 0xc9, 0x08, ...(b < 128 ? [b] : [0xc0 | b >> 6, 0x80 | b & 63])];
    const f = new Uint8Array(top.length + 2 + 2 * BLOCK + 2);
    f.set([...top, sum(new Uint8Array(top), 8, 0x07), 2]);
    for (let i = 0; i < BLOCK; i++) new DataView(f.buffer).setInt16(top.length + 2 + 2 * i, slow[b * BLOCK + i]!);
    new DataView(f.buffer).setUint16(f.length - 2, sum(f.subarray(0, f.length - 2), 16, 0x8005));
    flac.push(f);
  }
  await save("vox flat.flac", ...flac);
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

  // A file the browser decodes is read at its own rate, to the same numbers as a WAV of the same samples.
  const flat = await st(page, `["wav", "flac"].map((e) => { const a = st.analyses.get(st.s.files.find((f) => f.name === "vox flat." + e).id); return [a.sound, a.part, a.offset, a.seconds]; })`);
  expect(flat[1]).toEqual(flat[0]);
  expect(flat[0][0].clip).toBeGreaterThan(0.2);

  // The table names the fault, and the line under it says everything about the chosen one.
  await st(page, `st.show({ show: "categories", category: st.sorted.categories.find((c) => c.part.label === "Tune").id })`);
  const row = page.getByRole("option").filter({ hasText: "vox clipped.wav" });
  await expect(row).toHaveAccessibleName(/^vox clipped\.wav, tier \d, score 0\.\d\d, audio 0\.\d\d, .*worst fault: Clipped/);
  await expect(row).toContainText("Clipped");
  const why = page.getByRole("group", { name: "What is wrong with the chosen recording" });
  await expect(why).toContainText("Choose a recording");
  await row.click();
  await expect(why).toContainText(/Audio 0\.\d\d\s*Clipped −\d+ % About \d+ % of its loud waves have flat tops\./);
  await shot(page, "faults");

  // The made-up singers are machines, and both networks hear it. The other instruments are not asked about.
  const sung = page.getByRole("option").filter({ hasText: "Vokal 1.wav" });
  await expect(sung.getByRole("img", { name: "To check: Potential AI voice" })).toBeVisible();
  await sung.click();
  await expect(sung).toContainText("Potential AI voice");
  await expect(why).toContainText(/Potential AI voice Two networks, NISQA and DNSMOS, hear a machine in it\..*Recordings\/Vokal 1\.wav/);
  await shot(page, "ai-voice");
  expect(await st(page, `st.s.files.filter((f) => st.analyses.has(f.id) && !st.analyses.get(f.id).voice).map((f) => f.name).sort()`)).toEqual(["drumkit 1.wav", "gitar 1.wav", "rain.wav"]);

  // Its hard cut-off is met by a slope: only that recording's, and only while the step is on.
  const small = await st(page, `st.s.files.find((x) => x.name === "vox small.wav").id`);
  /** The level from 9 to 11 kHz of what the chain makes of it, against the whole, in dB. */
  const under = () => page.evaluate(async (id) => {
    const st = (window as any).klStore;
    const f = st.plan(st.sorted.categories.find((c: any) => c.part.label === "Tune")).takes.find((x: any) => x.id === id);
    await st.pool.run({ ...f.job, source: await st.source(id) });
    const { x } = await st.pool.run({ do: "load", from: f.out, gain: 1, copies: [], at: 0, length: 0 });
    const ctx = new OfflineAudioContext(1, x.length, 48_000);
    const b = ctx.createBuffer(1, x.length, 48_000);
    b.copyToChannel(x, 0);
    let node: AudioNode = new AudioBufferSourceNode(ctx, { buffer: b });
    (node as AudioBufferSourceNode).start();
    for (let i = 0; i < 4; i++) node = node.connect(new BiquadFilterNode(ctx, { type: "highpass", frequency: 9_500, Q: 0.7 }));
    node.connect(ctx.destination);
    const y = (await ctx.startRendering()).getChannelData(0);
    const p = (v: Float32Array) => v.reduce((s, q) => s + q * q, 0);
    return { wall: f.job.at.wall as number | null, db: 10 * Math.log10(p(y) / p(x)) };
  }, small);
  await room(page, "Chain");
  const strip = page.getByRole("article", { name: "Tune: Vocals", exact: true });
  await expect(strip.getByRole("button", { name: /Top roll-off/ })).toContainText("on 1 of 10");
  await strip.getByRole("button", { name: /Top roll-off/ }).click();
  await expect(page.getByRole("dialog")).toContainText(/1 of 10 recordings ends at a wall, at 1[01]\.\d kHz\./);
  await shot(page, "roll-off");
  await page.keyboard.press("Escape");
  const soft = await under();
  await page.getByRole("button", { name: "Leads" }).click();
  // The lead is another recording, with nothing cut from it.
  await expect(page.getByRole("article", { name: "Tune: Vocals, lead" }).getByRole("button", { name: /Top roll-off/ })).toContainText("none needs it");
  await page.getByRole("switch", { name: "Top roll-off for Tune: Vocals, lead" }).click();
  const hard = await under();
  expect(soft.wall).toBeGreaterThan(10_500);
  expect(hard.wall).toBeNull();
  expect(hard.db - soft.db).toBeGreaterThan(5);
  await page.keyboard.press("Control+z");
  expect((await under()).wall).toBe(soft.wall);
  await room(page, "Sort");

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
  // The broken file was not read at all.
  expect(n).toBe((await st(page, "st.analyses.size")) + 1);
  await room(page, "Sort");
  await expect(page.getByRole("listbox", { name: "Recordings" }).getByRole("option").first()).toContainText("Out of date");
  await page.getByRole("button", { name: `Analyse ${n}` }).click();
  await expect.poll(() => st(page, "st.task === null && st.waiting().length"), { timeout: 60_000 }).toBe(0);
  expect(await read()).toEqual(got);
  expect(errors).toEqual([]);
});
