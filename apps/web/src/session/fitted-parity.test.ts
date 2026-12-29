// The fitted Smart-rider makes what the owner's Vocal-Rider page makes ("work EXACLY like to this
// md", 2026-12-28; "the audio processor works perfectly", 2026-12-29). The page's own code, unchanged
// in reference/fitted-rider, against the engine with its Leveler at 0: the same levelling to -23
// LUFS, dips and gain curve. With the Leveler on, the dips are the page's own for the levelled
// channel. The page's own bar is 0.05 dB a frame; here the dips are the same to a thousandth.
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, FIT_GRID_LEAD, type FitRun } from "@md/engine-wasm";
import { fitShape } from "@md/project";

const REF = new URL("../../../../reference/fitted-rider/", import.meta.url);
const text = (f: string) => readFileSync(new URL(f, REF), "utf8");

interface PageRun { y: Float32Array; depth: Float32Array; F: Float32Array; nF: number; info: { inLufs: number; inGainDb: number; limited: boolean; makeup: number; windows: number; skipped: number; fileLufs: number; offsetDb: number } }
interface Page {
  pipe: { processAll(x: Float32Array, setting: unknown, model: unknown): Promise<PageRun> };
  rider: { loadModel(j: unknown): unknown; shaped(d: Float32Array, k: number, thr: number): Float32Array; gainGrid(s: Float32Array, n: number): { grid: Float64Array }; gainSamples(g: { grid: Float64Array }, n: number): Float32Array };
  render: { describeSetting(s: unknown): string };
  core: { wavBlobParts(c: Float32Array[], sr: number, bits: number): ArrayBuffer[] };
}

let engine: Engine;
let page: Page;
let model: unknown;
const chains = JSON.parse(text("chains.json")) as unknown[];

beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
  for (const f of ["vr-core.js", "vr3-engine.js", "vr-render.js", "rider-core.js", "rider-pipe.js"]) runInThisContext(text(f), { filename: f });
  page = (globalThis as unknown as { VR: Page }).VR;
  model = page.rider.loadModel(JSON.parse(text("model.json")));
});

/** A voice with esses, breaths and clicks at changing levels, and a pause. */
function voice(n: number, seed: number, hz: number): Float32Array {
  const x = new Float32Array(n);
  let s = seed;
  let last = 0;
  let ph = 0;
  let soft = 0;
  for (let i = 0; i < n; i++) {
    const t = i / 48_000;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    soft += 0.3 * (noise - soft);
    const u = t % 1.4;
    const level = [0.3, 0.08, 0.2, 0.05, 0.25][Math.floor(t / 1.4) % 5]!;
    ph += (2 * Math.PI * hz * (1 + 0.02 * Math.sin(2 * Math.PI * 5 * t))) / 48_000;
    let v = 0.0004 * noise;
    if (t > 6.5 && t < 14.5) { x[i] = v * 0.1; continue; }
    if (u < 0.6) for (let k = 1; k < 14; k++) v += (level * Math.sin(ph * k)) / k ** 1.2;
    if (u > 0.55 && u < 0.7) v += 0.16 * bright;
    if (u > 0.9 && u < 1.2) v += 0.07 * soft;
    if (u > 1.3 && u < 1.302) v += 0.2 * Math.sin(2 * Math.PI * 3_000 * t);
    x[i] = v;
  }
  return x;
}

function ours(x: Float32Array | readonly Float32Array[], level = 0, rate = 48_000): FitRun {
  const bufs = (x instanceof Float32Array ? [x] : x).map((c) => engine.load(c));
  const h = engine.fitNew(bufs, rate, level)!;
  try {
    while (engine.fitStep(h));
    return engine.fitRead(h);
  } finally {
    engine.fitFree(h);
    for (const b of bufs) engine.free(b);
  }
}
const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
};

describe("the fitted Smart-rider against the owner's page", () => {
  const CASES: [string, number, number, number][] = [
    ["a short file", 4 * 48_000 + 77, 3, 190],
    ["a low voice", 3 * 48_000, 5, 120],
    ["a high voice", 3 * 48_000 + 1, 9, 320],
    ["a long file in windows with a pause", 16 * 48_000 + 100, 11, 165],
  ];
  for (const [name, n, seed, hz] of CASES) {
    it(`finds the same dips: ${name}`, async () => {
      const x = voice(n, seed, hz);
      const want = await page.pipe.processAll(x, chains[0], model);
      const got = ours(x);
      expect(got.frames).toBe(want.nF);
      expect([got.windows, got.skipped, got.limited]).toEqual([want.info.windows, want.info.skipped, want.info.limited]);
      if (n > 15 * 48_000) expect(got.skipped).toBeGreaterThan(0);
      for (const [a, b] of [[got.inLufs, want.info.inLufs], [got.inGainDb, want.info.inGainDb], [got.outLufs, want.info.fileLufs], [got.offsetDb, want.info.offsetDb]]) expect(a!).toBeCloseTo(b!, 6);
      expect(Math.max(...want.depth)).toBeGreaterThan(3);
      expect(worst(got.depth, want.depth)).toBeLessThan(1e-3);
      // The dials, and the curve that is played.
      const sh = page.rider.shaped(want.depth, 1.25, 1.5);
      const shape = fitShape(got.depth, { depth: 1.25, threshold: 1.5 });
      expect(worst(shape, sh)).toBeLessThan(2e-3);
      const grid = engine.fitGrid(shape, n);
      expect(worst(grid.subarray(FIT_GRID_LEAD, grid.length - FIT_GRID_LEAD), page.rider.gainGrid(sh, n).grid)).toBeLessThan(2e-3);
      expect(engine.fitNet(grid, engine.fitLevel(got, 48_000, 0), 48_000, [])).toEqual(grid);
    }, 60_000);
  }

  it("with the Leveler on, finds what the page finds in the levelled channel", async () => {
    const n = 4 * 48_000;
    const x = voice(n, 3, 190);
    const got = ours(x, 0.68);
    const flat = ours(x);
    expect(worst(got.depth, flat.depth)).toBeGreaterThan(0.5);
    // Only the Leveler's gain, on the channel.
    const level = engine.fitNet(engine.fitGrid(new Float32Array(got.frames), n), engine.fitLevel(got, 48_000, 0.68), 48_000, []);
    const y = x.map((v, i) => {
      const u = i / 8 + FIT_GRID_LEAD;
      const a = Math.floor(u);
      return v * 10 ** ((level[a]! + (level[a + 1]! - level[a]!) * (u - a)) / 20);
    });
    const want = await page.pipe.processAll(y, chains[0], model);
    expect(worst(got.depth, want.depth)).toBeLessThan(0.05);
  });

  it("mixes two sides to one as the page does", async () => {
    const [l, r] = [voice(96_000, 21, 200), voice(96_000, 22, 150)];
    const mono = l.map((v, i) => Math.fround(v / 2) + r[i]! / 2);
    expect(worst(ours([l, r]).depth, (await page.pipe.processAll(mono, chains[0], model)).depth)).toBeLessThan(1e-3);
  });

  it("carries the model unchanged", async () => {
    const { packModel } = (await import("../../../../scripts/fitted-model.mjs" as string)) as { packModel(m: unknown): Uint8Array };
    const packed = readFileSync(new URL("../../../../crates/modules/data/fitted-rider-1.bin", import.meta.url));
    expect(Buffer.from(packModel(JSON.parse(text("model.json")))).equals(packed)).toBe(true);
  });
});
