// Phase 7 proofs for the master chain and the Maximizer (game plan: "True peak stays under the
// ceiling"; draft pp. 75–76).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addMasterModule, addSource, addTrack, createProject, placeClip, masterModulesFor, setFormat, setMasterEqBands, setMasterGainDb, setMasterLink, setMaximizer, type Edit, type Project } from "@md/project";
import { applyMasterChain, masterKey } from "./master.ts";
import { renderRange } from "./export.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function setup(rate: number, push: number) {
  let p = createProject(rate);
  const n = rate * 2;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = 0.7 * engine.sine(i, 997, rate) + 0.25 * engine.sine(i, rate * 0.249, rate) * (i % 9000 < 400 ? 3 : 1);
  const s = addSource(p, { name: "Loud", fingerprint: "l", length: n as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Loud");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  const m = addMasterModule(p, "maximizer");
  p = ok(m);
  p = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: push, liftDb: 3, squeezeDb: 2 }));
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]);
  return { p, sources, n };
}

async function master(p: Project, sources: Map<string, SourceAudio>, n: number) {
  const pre = await renderRange(engine, p, sources, new Map(), 0, n, undefined, undefined, undefined, undefined, { premaster: true });
  return applyMasterChain(engine, p, pre!.l, pre!.r);
}

const tp = (x: Float32Array) => {
  const b = engine.load(x);
  try {
    return engine.truePeak(b);
  } finally {
    engine.free(b);
  }
};

describe.each([44_100, 48_000])("the master chain at %i Hz", (rate) => {
  it("keeps the true peak under the ceiling, in stereo and in mono, and renders the same bits twice", async () => {
    for (const push of [0, 12]) {
      const { p, sources, n } = setup(rate, push);
      for (const q of [p, ok(setFormat(p, "mono"))]) {
        const a = await master(q, sources, n);
        expect(Math.max(tp(a.l), tp(a.r))).toBeLessThanOrEqual(-1 + 1e-9);
        expect(a.report!.outTp).toBeLessThanOrEqual(-1 + 1e-9);
        const b = await master(q, sources, n);
        expect(engine.hash(b.l)).toBe(engine.hash(a.l));
        expect(engine.hash(b.r)).toBe(engine.hash(a.r));
      }
    }
  });
  it("playback reads the render in place of the sum, then the master fader", async () => {
    const { p, sources, n } = setup(rate, 6);
    const a = await master(p, sources, n);
    const m = renderMix(engine, p, sources, 1000, 4800, { master: a });
    expect(m.l).toEqual(a.l.subarray(1000, 5800));
    const q = ok(setMasterGainDb(p, -6));
    const g = renderMix(engine, q, sources, 1000, 4800, { master: a });
    expect(g.l[100]! / a.l[1100]!).toBeCloseTo(Math.pow(10, -6 / 20), 4);
    // The fader is not part of what the chain is made from.
    expect(masterKey(q, 1)).toBe(masterKey(p, 1));
  });
});

describe.each([44_100, 48_000])("the Master Compressor at %i Hz", (rate) => {
  it("is the Compressor's engine on the stereo bus: it compresses, links nothing it should not, and any block size gives the same samples", async () => {
    const { addMasterModule: add, setCompLoom, MASTER_ID: M } = await import("@md/project");
    const { LiveChains } = await import("./chains.ts");
    const { p: p0, sources, n } = setup(rate, 0);
    // Only the compressor: the Maximizer from setup is taken off.
    let p: Project = { ...p0, master: { gain: 1, modules: [] } };
    const a = add(p, "comp");
    p = ok(a);
    const id = a.ok ? a.id! : "";
    expect(p.master!.modules[0]!).toMatchObject({ kind: "comp", design: "loom" });
    expect(p.master!.modules[0]!).not.toHaveProperty("autoGain");
    // Fully dry, the master plays on time and untouched: its lookahead is made up.
    const dry = ok(setCompLoom(p, M, id, { mix: 0 }));
    const pre = await renderRange(engine, p, sources, new Map(), 0, n, undefined, undefined, undefined, undefined, { premaster: true });
    const same = applyMasterChain(engine, dry, pre!.l, pre!.r);
    expect(engine.hash(same.l)).toBe(engine.hash(pre!.l));
    expect(engine.hash(same.r)).toBe(engine.hash(pre!.r));
    p = ok(setCompLoom(p, M, id, { threshold: -30, ratio: 3, knee: 0 }));
    const out = applyMasterChain(engine, p, pre!.l, pre!.r);
    // The loud tone comes down by well over 3 dB.
    const half = (x: Float32Array) => tp(x.subarray(n >> 1));
    expect(Math.max(half(out.l), half(out.r))).toBeLessThan(Math.max(half(pre!.l), half(pre!.r)) - 3);
    // The same recipe through a channel chain in 128-frame blocks gives the same samples, as
    // late as its lookahead (a channel makes that up as it reads its clips ahead).
    const comp = p.master!.modules[0]!;
    const strip = { id: "x", name: "x", hue: 0, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [comp as never], sends: [], lanes: [], clips: [], family: null, takes: [] };
    const chains = new LiveChains(engine, rate);
    chains.sync({ ...p, tracks: [strip], auxes: [] });
    const l = new Float32Array(n);
    const bl = engine.alloc(128);
    const br = engine.alloc(128);
    for (let at = 0; at + 128 <= n; at += 128) {
      engine.write(bl, pre!.l.subarray(at, at + 128));
      engine.write(br, pre!.r.subarray(at, at + 128));
      chains.process("x", bl, br);
      l.set(engine.read(bl), at);
    }
    engine.free(bl);
    engine.free(br);
    chains.dispose();
    const k = Math.floor(n / 128) * 128;
    const lat = engine.loomLatency(rate);
    expect(engine.hash(l.subarray(lat, k))).toBe(engine.hash(out.l.subarray(0, k - lat)));
  });
});

describe("the Master EQ (pp. 73–75)", () => {
  const stereo = (rate: number) => {
    const n = rate;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const m = 0.3 * engine.sine(i, 1_000, rate);
      const s = 0.1 * engine.sine(i, 1_000, rate);
      l[i] = m + s;
      r[i] = m - s;
    }
    return { l, r };
  };
  const power = (a: Float32Array, b: Float32Array, sign: 1 | -1) => {
    let e = 0;
    for (let i = a.length / 2; i < a.length; i++) e += ((a[i]! + sign * b[i]!) / 2) ** 2;
    return e;
  };
  const withEq = (rate: number, bands: Parameters<typeof setMasterEqBands>[2]) => {
    let p = createProject(rate);
    const m = addMasterModule(p, "meq");
    p = ok(m);
    return ok(setMasterEqBands(p, m.ok ? m.id! : "", bands));
  };

  it.each([44_100, 48_000])("a static Mid band leaves Side untouched at %i Hz, and renders the same bits twice", (rate) => {
    const p = withEq(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true, acts: "mid", dynamic: null }]);
    const { l, r } = stereo(rate);
    const out = applyMasterChain(engine, p, l, r);
    const midDb = 10 * Math.log10(power(out.l, out.r, 1) / power(l, r, 1));
    const sideDb = 10 * Math.log10(power(out.l, out.r, -1) / power(l, r, -1));
    expect(midDb).toBeCloseTo(6, 1);
    expect(Math.abs(sideDb)).toBeLessThan(0.01);
    expect(out.eq!.sideOutDb).toBeLessThan(out.eq!.sideInDb - 5.9);
    const again = applyMasterChain(engine, p, l, r);
    expect(engine.hash(again.l)).toBe(engine.hash(out.l));
    expect(engine.hash(again.r)).toBe(engine.hash(out.r));
  });

  it("a dynamic band reports how much of the song it was active", () => {
    const rate = 48_000;
    const n = rate * 2;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = (i < n / 2 ? 0.316 : 0.01) * engine.sine(i, 1_000, rate);
    const quiet = withEq(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: -25, rangeDb: -6 } }]);
    const out = applyMasterChain(engine, quiet, l, l.slice());
    expect(out.eq!.active[0]).toBeGreaterThan(55);
    expect(out.eq!.active[0]).toBeLessThan(75);
    const never = withEq(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: 0, rangeDb: -6 } }]);
    expect(applyMasterChain(engine, never, l, l.slice()).eq!.active[0]).toBe(0);
  });

  it("refuses what it cannot keep, in plain words, and changes nothing", () => {
    let p = createProject(48_000);
    const m = addMasterModule(p, "meq");
    p = ok(m);
    const id = m.ok ? m.id! : "";
    const cut = setMasterEqBands(p, id, [{ kind: "highpass", freq: 30, q: 0.71, gainDb: 0, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: -20, rangeDb: -3 } }]);
    expect(cut.ok ? "" : cut.reason).toBe("A cut has no gain to move, so it stays static.");
    const far = setMasterEqBands(p, id, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: -20, rangeDb: -30 } }]);
    expect(far.ok).toBe(false);
    expect(masterKey(p, 1)).not.toBeNull();
  });
});

describe("Master Metrics (pp. 76–78)", () => {
  it.each([44_100, 48_000])("reads a reference tone's known values at %i Hz and changes no sample of the mix", (rate) => {
    const n = rate * 6;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = 0.1 * engine.sine(i, 997, rate);
    let p = createProject(rate);
    p = ok(addMasterModule(p, "metrics"));
    const out = applyMasterChain(engine, p, l, l.slice());
    expect(engine.hash(out.l)).toBe(engine.hash(l));
    expect(engine.hash(out.r)).toBe(engine.hash(l));
    const m = out.metrics!;
    expect(m.integrated).toBeCloseTo(-20, 1);
    expect(m.tpL).toBeCloseTo(-20, 1);
    expect(m.samplePeak).toBeCloseTo(-20, 1);
    expect(m.rms).toBeCloseTo(-23.01, 1);
    expect(m.range).toBeCloseTo(0, 1);
    expect(m.monoLoss).toBeCloseTo(0, 2);
    expect(Math.abs(m.dcL)).toBeLessThan(1e-4);
  });

  it("reads what the modules before it made: after a Maximizer pushing 12 dB, its true peak sits under the ceiling", async () => {
    const { p, sources, n } = setup(48_000, 12);
    const q = ok(addMasterModule(p, "metrics"));
    expect(q.master!.modules.map((m) => m.kind)).toEqual(["maximizer", "metrics"]);
    const a = await master(q, sources, n);
    expect(Math.max(a.metrics!.tpL, a.metrics!.tpR)).toBeLessThanOrEqual(-1 + 1e-9);
    expect(a.metrics!.integrated).toBeCloseTo(a.report!.outLufs, 6);
  });
});

describe("the three bounces (game plan, P7)", () => {
  it("renders mono, stereo and binaural on a three-minute song, each under the ceiling; one linked band set reads the same in all three", async () => {
    const rate = 48_000;
    let p = createProject(rate);
    const n = rate * 180;
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = 0.6 * engine.sine(i, 997, rate) + 0.2 * engine.sine(i, 110, rate);
    const s = addSource(p, { name: "Long", fingerprint: "long", length: n as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Long");
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const e = addMasterModule(p, "meq");
    p = ok(e);
    p = ok(setMasterEqBands(p, e.ok ? e.id! : "", [{ kind: "peaking", freq: 3_000, q: 1, gainDb: 2, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -2 } }]));
    const m = addMasterModule(p, "maximizer");
    p = ok(m);
    p = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: 8 }));
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]);
    const keys = new Set<string>();
    const times: string[] = [];
    for (const f of ["stereo", "mono", "binaural"] as const) {
      const q = f === "stereo" ? p : ok(setFormat(p, f));
      expect(masterModulesFor(q)).toEqual(masterModulesFor(p));
      keys.add(masterKey(q, 1)!);
      const t0 = performance.now();
      const out = await master(q, sources, n);
      times.push(`${f} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      expect(out.l.length).toBe(n);
      expect(Math.max(tp(out.l), tp(out.r))).toBeLessThanOrEqual(-1 + 1e-9);
      expect(out.eq!.active[0]).toBeGreaterThan(0);
    }
    expect(keys.size).toBe(3);
    console.log(`three bounces of a 3-minute song: ${times.join(", ")}`);
  }, 120_000);

  it("with Link off, an edit to one format's copy leaves the other bounces' keys alone", () => {
    let p = createProject(48_000);
    const m = addMasterModule(p, "maximizer");
    p = ok(setMasterLink(ok(m), m.ok ? m.id! : "", false));
    const mono = masterKey(ok(setFormat(p, "mono")), 1);
    const q = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: 4 }));
    expect(masterKey(ok(setFormat(q, "mono")), 1)).toBe(mono);
    expect(masterKey(q, 1)).not.toBe(masterKey(p, 1));
  });
});
