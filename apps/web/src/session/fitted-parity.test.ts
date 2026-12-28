// The fitted Smart-rider makes what the owner's Vocal-Rider page makes ("work EXACLY like to this
// md", 2026-12-28). The page's own code, unchanged in reference/fitted-rider, against the engine:
// the same levelling, chains, 67 features, dips, gain curve and saved audio. The page's own bar is
// 0.05 dB a frame; here the dips are the same to a thousandth.
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, FIT_GRID_LEAD, type FitRun } from "@md/engine-wasm";
import { addFitFlag, dipAround, FIT_NEW, FIT_STRIPS, fitShape, flagDips, makeFlag, packHundredths, samples, unpackHundredths, type Clip, type FitFlagKind, type Project, type RiderFit } from "@md/project";
import { addClipAsProject } from "./fitted-fixture.ts";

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

function ours(x: Float32Array | readonly Float32Array[], strip: number, rate = 48_000): FitRun {
  const bufs = (x instanceof Float32Array ? [x] : x).map((c) => engine.load(c));
  const h = engine.fitNew(bufs, rate, strip)!;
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
  const CASES: [string, number, number, number, number][] = [
    ["no chain, a short file", 0, 4 * 48_000 + 77, 3, 190],
    ["the bold chain", 1, 3 * 48_000, 5, 120],
    ["the medium chain", 2, 3 * 48_000 + 1, 7, 240],
    ["the subtle chain", 3, 3 * 48_000, 9, 320],
    ["no chain, a long file in windows with a pause", 0, 16 * 48_000 + 100, 11, 165],
    ["the bold chain, a long file", 1, 9 * 48_000, 13, 210],
  ];
  for (const [name, strip, n, seed, hz] of CASES) {
    it(`finds the same dips: ${name}`, async () => {
      const x = voice(n, seed, hz);
      const want = await page.pipe.processAll(x, chains[strip], model);
      const got = ours(x, strip);
      expect(got.frames).toBe(want.nF);
      expect([got.windows, got.skipped, got.limited]).toEqual([want.info.windows, want.info.skipped, want.info.limited]);
      if (n > 15 * 48_000) expect(got.skipped).toBeGreaterThan(0);
      for (const [a, b] of [[got.inLufs, want.info.inLufs], [got.inGainDb, want.info.inGainDb], [got.makeupDb, want.info.makeup], [got.outLufs, want.info.fileLufs], [got.offsetDb, want.info.offsetDb]]) expect(a!).toBeCloseTo(b!, 6);
      expect(Math.max(...want.depth)).toBeGreaterThan(3);
      expect(worst(got.depth, want.depth)).toBeLessThan(1e-3);
      expect(worst(Array.from(got.features, (v) => v / 100), want.F)).toBeLessThan(0.0102);

      // The dials, the curve and the audio that is saved.
      const fit: RiderFit = { ...FIT_NEW, strip: strip as RiderFit["strip"], depth: 1.25, threshold: 1.5 };
      const clips = [{ id: "c", source: "s", sourceStart: 0, start: 0, length: n } as unknown as Clip];
      const sh = page.rider.shaped(want.depth, 1.25, 1.5);
      const shape = fitShape(got.depth, fit, clips, 48_000);
      expect(worst(shape, sh)).toBeLessThan(2e-3);
      const grid = engine.fitGrid(shape, n);
      const theirs = page.rider.gainGrid(sh, n);
      expect(worst(grid.subarray(FIT_GRID_LEAD, grid.length - FIT_GRID_LEAD), theirs.grid)).toBeLessThan(2e-3);
      const g = page.rider.gainSamples(theirs, n);
      const out = want.y.map((v, i) => v * g[i]!);
      const b = engine.load(x);
      const h = engine.fitNew([b], 48_000, strip)!;
      const pcm = (r: Float32Array | null) => new Int16Array(engine.fitPcm(h, r).buffer);
      expect(worst(pcm(grid), new Int16Array(page.core.wavBlobParts([out], 48_000, 16)[1]!))).toBeLessThanOrEqual(1);
      expect(worst(pcm(null), new Int16Array(page.core.wavBlobParts([want.y], 48_000, 16)[1]!))).toBeLessThanOrEqual(1);
      engine.fitFree(h);
      engine.free(b);
    }, 60_000);
  }

  it("mixes two sides to one as the page does", async () => {
    const [l, r] = [voice(96_000, 21, 200), voice(96_000, 22, 150)];
    const mono = l.map((v, i) => Math.fround(v / 2) + r[i]! / 2);
    expect(worst(ours([l, r], 0).depth, (await page.pipe.processAll(mono, chains[0], model)).depth)).toBeLessThan(1e-3);
  });

  it("describes the chains in the page's words", () => {
    expect(FIT_STRIPS.map((s) => s.does)).toEqual(chains.map((c) => page.render.describeSetting(c)));
  });

  it("carries the model unchanged", async () => {
    const { packModel } = (await import("../../../../scripts/fitted-model.mjs" as string)) as { packModel(m: unknown): Uint8Array };
    const packed = readFileSync(new URL("../../../../crates/modules/data/fitted-rider-1.bin", import.meta.url));
    expect(Buffer.from(packModel(JSON.parse(text("model.json")))).equals(packed)).toBe(true);
  });
});

/** The page's `segAround` and `flagAt`, from rider-ui.js, which needs a page to run. */
function pageFlag(sh: Float32Array, f: number, kind: FitFlagKind): { fa: number; pred: number[]; tgt: number[] } | null {
  let fa: number;
  let fb: number;
  const tgt: number[] = [];
  if (kind === "add") {
    if (sh[f]! >= 6) return null;
    fa = Math.max(0, f - 8); fb = Math.min(sh.length - 1, f + 8);
    for (let i = fa; i <= fb; i++) { const w = 0.5 + 0.5 * Math.cos(Math.PI * (i - f) / 9); tgt.push(Math.max(sh[i]!, 6 * w)); }
  } else {
    const src = /function segAround[\s\S]*?\n}/.exec(text("rider-ui.js"))![0];
    const sg = (runInThisContext(`(${src})`) as (s: Float32Array, f: number, d: number) => [number, number] | null)(sh, f, 30);
    if (!sg) return null;
    [fa, fb] = sg; if (fb - fa > 239) fb = fa + 239;
    for (let i = fa; i <= fb; i++) { const d = sh[i]!; tgt.push(kind === "remove" ? 0 : kind === "deeper" ? Math.min(30, d + 3) : (d - 3 < 1 ? 0 : d - 3)); }
  }
  return { fa, pred: Array.from(sh.subarray(fa, fb + 1), (v) => Math.round(v * 10) / 10), tgt: tgt.map((v) => Math.round(v * 10) / 10) };
}

describe("flags as the page sets them", () => {
  it("covers the same frames with the same dips, for every kind and place", () => {
    const x = voice(3 * 48_000, 5, 190);
    const sh = fitShape(ours(x, 0).depth, FIT_NEW, [], 48_000);
    for (let f = 0; f < sh.length; f += 7) {
      for (const kind of ["remove", "shallower", "deeper", "add"] as const) {
        const want = pageFlag(sh, f, kind);
        const got = flagDips(sh, f, kind);
        if (!want) expect(typeof got).toBe("string");
        else expect(got).toEqual({ first: want.fa, was: want.pred, dips: want.tgt });
      }
    }
    expect(dipAround(new Float32Array(100), 50, 30)).toBeNull();
  });

  it("follows its file: a clip that moves, starts later in its file or plays twice takes its flag along", () => {
    const { p, clips } = addClipAsProject(3 * 48_000);
    const run = ours(voice(3 * 48_000, 5, 190), 0);
    const shape = fitShape(run.depth, FIT_NEW, clips, 48_000);
    const at = shape.findIndex((v) => v > 4) * 240 + clips[0]!.start;
    const flag = makeFlag(p, clips, FIT_NEW, shape, run.features, at, "remove", 1);
    if (typeof flag === "string") throw new Error(flag);
    const fit = { ...FIT_NEW, flags: [flag] };
    const i = Math.round((at - clips[0]!.start) / 240);
    expect(fitShape(run.depth, fit, clips, 48_000)[i]).toBe(0);
    expect(fitShape(run.depth, { ...fit, useFlags: false }, clips, 48_000)[i]).toBeGreaterThan(4);
    expect(fitShape(run.depth, { ...fit, strip: 1 }, clips, 48_000)[i]).toBeGreaterThan(4);
    // Its first second gone, the frame is 200 earlier and still flagged.
    const c = clips[0]!;
    const cut = [{ ...c, sourceStart: samples(48_000), start: samples(c.start + 48_000), length: samples(c.length - 48_000) }];
    if (at - c.start > 48_000) expect(fitShape(run.depth.subarray(200), fit, cut, 48_000)[i - 200]).toBe(0);
    const twice = [c, { ...c, id: "d", start: samples(c.start + 10 * 48_000) }];
    const long = new Float32Array(3_000).fill(5);
    const out = fitShape(long, fit, twice, 48_000);
    expect([out[i], out[i + 2_000]]).toEqual([0, 0]);
    expect(out[i + 1_000]).toBe(5);
  });

  it("keeps the features it was set on", () => {
    const v = Int16Array.from({ length: 134 }, (_, i) => (i % 2 ? -1 : 1) * i * 97);
    expect(unpackHundredths(packHundredths(v))).toEqual(v);
  });

  it("replaces a flag of the same kind at the same place", () => {
    const { p, clips, strip, module } = addClipAsProject(48_000);
    const shape = new Float32Array(201).fill(5);
    const flag = (when: number) => {
      const f = makeFlag(p, clips, FIT_NEW, shape, new Int16Array(201 * 67), clips[0]!.start + 24_000, "deeper", when);
      if (typeof f === "string") throw new Error(f);
      return f;
    };
    let q: Project = p;
    for (const w of [1, 2]) {
      const r = addFitFlag(q, strip, module, flag(w));
      if (!r.ok) throw new Error(r.reason);
      q = r.project;
    }
    const m = q.tracks[0]!.modules[0]!;
    expect(m.kind === "rider" && m.fit!.flags.map((f) => f.when)).toEqual([2]);
  });
});
