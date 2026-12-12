// Phase 7 proofs for the master chain and the Maximizer (game plan: "True peak stays under the
// ceiling"; draft pp. 75–76).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addMasterModule, addSource, addTrack, createProject, formatOf, placeClip, masterModulesFor, removeMasterModule, setFormat, setMasterEq, setMasterEqBands, setMasterGainDb, setMasterLink, setMaximizer, setMaximizerLoudness, setMasterBypass, setMetricsVocal, addAux, addGroup, setOutput, useLoudnessMaximizer, MAX_LOUDNESS_DEFAULT, type Edit, type MasterEqModule, type Project } from "@md/project";
import type { MasterEqReport, MaximizerReport, MaxReport, MeqReport } from "@md/engine-wasm";
import { applyMasterChain, masterKey } from "./master.ts";
import { metricsFeed, metricsOnly } from "./metrics.ts";
import { renderRange } from "./export.ts";
import { audible, audibleAuxes, renderMix, type SourceAudio } from "./mix.ts";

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
  p = maxV1(ok(m));
  p = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: push, liftDb: 3, squeezeDb: 2 }));
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]);
  return { p, sources, n };
}

async function master(p: Project, sources: Map<string, SourceAudio>, n: number) {
  const pre = await renderRange(engine, p, sources, new Map(), 0, n, undefined, undefined, undefined, undefined, { premaster: true });
  return applyMasterChain(engine, p, pre!.l, pre!.r);
}

/** A project with a new Master EQ holding `bands`. */
function createWith(rate: number, bands: Parameters<typeof setMasterEqBands>[2]): Project {
  let p = createProject(rate);
  const m = addMasterModule(p, "meq");
  p = ok(m);
  return ok(setMasterEqBands(p, m.ok ? m.id! : "", bands));
}

/** The project with its Maximizer as version one's (a new Maximizer is the Maximizer artifact's):
 *  its artifact settings taken off, as a file from before format 36 holds it. */
function maxV1(p: Project): Project {
  const modules = p.master!.modules.map((m) => {
    if (m.kind !== "maximizer" || !("loudness" in m)) return m;
    const { loudness: _l, ...rest } = m;
    void _l;
    return rest;
  });
  return { ...p, master: { ...p.master!, modules } };
}

/** The project as one from before the Master EQ artifact: its Master EQ without the artifact's
 *  settings, so version one's filters render it. */
function older(p: Project): Project {
  const modules = p.master!.modules.map((m) => {
    if (m.kind !== "meq") return m;
    const { linear: _l, ...rest } = m as MasterEqModule;
    void _l;
    return rest;
  });
  return { ...p, master: { ...p.master!, modules } };
}

const v1 = (r: MasterEqReport | MeqReport | null): MasterEqReport => {
  if (!r || "linear" in r) throw new Error("not version one's report");
  return r;
};
const v2 = (r: MasterEqReport | MeqReport | null): MeqReport => {
  if (!r || !("linear" in r)) throw new Error("not the artifact's report");
  return r;
};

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
  const withEq = (rate: number, bands: Parameters<typeof setMasterEqBands>[2]) => older(createWith(rate, bands));

  it.each([44_100, 48_000])("a static Mid band leaves Side untouched at %i Hz, and renders the same bits twice", (rate) => {
    const p = withEq(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true, acts: "mid", dynamic: null }]);
    const { l, r } = stereo(rate);
    const out = applyMasterChain(engine, p, l, r);
    const midDb = 10 * Math.log10(power(out.l, out.r, 1) / power(l, r, 1));
    const sideDb = 10 * Math.log10(power(out.l, out.r, -1) / power(l, r, -1));
    expect(midDb).toBeCloseTo(6, 1);
    expect(Math.abs(sideDb)).toBeLessThan(0.01);
    expect(v1(out.eq).sideOutDb).toBeLessThan(v1(out.eq).sideInDb - 5.9);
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
    expect(v1(out.eq).active[0]).toBeGreaterThan(55);
    expect(v1(out.eq).active[0]).toBeLessThan(75);
    const never = withEq(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: 0, rangeDb: -6 } }]);
    expect(v1(applyMasterChain(engine, never, l, l.slice()).eq).active[0]).toBe(0);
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

describe("the Master EQ after the owner's Master EQ artifact", () => {
  const stereo = (rate: number, secs = 2) => {
    const n = Math.round(rate * secs);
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
    for (let i = Math.floor(a.length / 4); i < Math.floor((3 * a.length) / 4); i++) e += ((a[i]! + sign * b[i]!) / 2) ** 2;
    return e;
  };

  it("every new Master EQ is the artifact's, with its defaults", () => {
    const p = ok(addMasterModule(createProject(48_000), "meq"));
    const m = p.master!.modules[0] as MasterEqModule;
    expect(m.linear).toEqual({ proc: "lr", amount: 1, match: true, outDb: 0 });
  });

  it.each([44_100, 48_000])("at %i Hz a Mid band in Mid/Side leaves Side untouched, idles in Left/Right, and renders the same bits twice", (rate) => {
    const id = (p: Project) => p.master!.modules[0]!.id;
    const band = [{ kind: "peaking" as const, freq: 1_000, q: 1, gainDb: 6, on: true, acts: "mid" as const, dynamic: null }];
    const lr = createWith(rate, band);
    const ms = ok(setMasterEq(lr, id(lr), { linear: { proc: "ms", match: false } }));
    const { l, r } = stereo(rate);
    const out = applyMasterChain(engine, ms, l.slice(), r.slice());
    expect(10 * Math.log10(power(out.l, out.r, 1) / power(l, r, 1))).toBeCloseTo(6, 1);
    expect(Math.abs(10 * Math.log10(power(out.l, out.r, -1) / power(l, r, -1)))).toBeLessThan(0.01);
    const rep = v2(out.eq);
    expect(rep.analysis.frames).toBeGreaterThan(0);
    expect(rep.analysis.s).not.toBeNull();
    const again = applyMasterChain(engine, ms, l.slice(), r.slice());
    expect(engine.hash(again.l)).toBe(engine.hash(out.l));
    expect(engine.hash(again.r)).toBe(engine.hash(out.r));
    // Left/Right: the Mid band idles (the artifact's note), and Match has nothing to match.
    const idle = applyMasterChain(engine, ok(setMasterEq(lr, id(lr), { linear: { match: false } })), l.slice(), r.slice());
    expect(Math.abs(10 * Math.log10(power(idle.l, idle.r, 1) / power(l, r, 1)))).toBeLessThan(0.01);
  });

  it("the Mono bounce is one signal: its bands on Both and Mid act, on Side idle, with Process set to Mid/Side", () => {
    const rate = 48_000;
    const n = rate * 2;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.3 * engine.sine(i, 1_000, rate);
    const level = (acts: "both" | "mid" | "side") => {
      let p = createWith(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true, acts, dynamic: null }]);
      p = ok(setMasterEq(p, p.master!.modules[0]!.id, { linear: { proc: "ms", match: false } }));
      p = ok(setFormat(p, "mono"));
      const out = applyMasterChain(engine, p, x.slice(), x.slice());
      expect(engine.hash(out.l)).toBe(engine.hash(out.r));
      expect(v2(out.eq).analysis.s).toBeNull();
      return 10 * Math.log10(power(out.l, out.l, 1) / power(x, x, 1));
    };
    expect(level("both")).toBeCloseTo(6, 1);
    expect(level("mid")).toBeCloseTo(6, 1);
    expect(Math.abs(level("side"))).toBeLessThan(0.01);
  });

  it("Match loudness and Output set the level after the EQ; the report keeps the EQ's own loudness and peak", () => {
    const rate = 48_000;
    const { l, r } = stereo(rate, 3);
    const base = createWith(rate, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true, acts: "both", dynamic: null }]);
    const id = base.master!.modules[0]!.id;
    const raw = applyMasterChain(engine, ok(setMasterEq(base, id, { linear: { match: false } })), l.slice(), r.slice());
    const matched = applyMasterChain(engine, ok(setMasterEq(base, id, { linear: { outDb: -3 } })), l.slice(), r.slice());
    const a = v2(raw.eq);
    const b = v2(matched.eq);
    expect(a.matchDb).toBe(0);
    expect(b.matchDb).toBeCloseTo(a.inLufs - a.outLufs, 9);
    expect(b.matchDb).toBeCloseTo(-6, 0);
    expect(b.outPeak).toBe(a.outPeak);
    const g = 10 ** ((b.matchDb - 3) / 20);
    for (let i = 1_000; i < l.length; i += 7_919) expect(matched.l[i]).toBe(Math.fround(raw.l[i]! * g));
  });

  it("refuses what the artifact cannot keep, in plain words, and changes nothing", () => {
    const p = ok(addMasterModule(createProject(48_000), "meq"));
    const id = p.master!.modules[0]!.id;
    const band = { kind: "peaking" as const, freq: 1_000, q: 1, gainDb: 0, on: true, acts: "both" as const, dynamic: null };
    const why = (e: Edit) => (e.ok ? "" : e.reason);
    expect(why(setMasterEqBands(p, id, [{ ...band, q: 0.1 }]))).toBe("A band's width (Q) goes from 0.2 to 18.");
    expect(why(setMasterEqBands(p, id, [{ ...band, freq: 10 }]))).toBe("A band's frequency goes from 20 Hz to 20 kHz.");
    expect(why(setMasterEqBands(p, id, [{ ...band, dynamic: { dir: "louder", thresholdDb: -101, rangeDb: -3 } }]))).toBe("A threshold goes from −100 to 0 dB.");
    expect(why(setMasterEq(p, id, { linear: { amount: 2.5 } }))).toBe("Amount goes from 0 to 200%.");
    expect(why(setMasterEq(p, id, { linear: { outDb: 13 } }))).toBe("Output goes from −12 to +12 dB.");
    // A cut's slope is the artifact's, and only a cut has one.
    expect(setMasterEqBands(p, id, [{ ...band, kind: "highpass", freq: 40, q: 0.71, slope: 48 }]).ok).toBe(true);
    expect(why(setMasterEqBands(p, id, [{ ...band, slope: 12 }]))).toBe("Only a low or high cut has a slope.");
    // Version one keeps its own limits: no slope, and none of the artifact's settings.
    const old = older(p);
    expect(why(setMasterEqBands(old, id, [{ ...band, kind: "highpass", freq: 40, q: 0.71, slope: 24 }]))).toBe("A Master EQ band has no slope: its cuts are 12 dB per octave.");
    expect(why(setMasterEq(old, id, { linear: { amount: 1.5 } }))).toBe("This Master EQ is from before the Master EQ artifact: switch it to the linear-phase EQ first.");
  });
});

describe("Master Metrics (pp. 76–78)", () => {
  it.each([44_100, 48_000])("changes no sample of the mix at %i Hz, and on its own the master's render is the mix as it reaches the master", (rate) => {
    const n = rate * 6;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = 0.1 * engine.sine(i, 997, rate);
    let p = createProject(rate);
    p = ok(addMasterModule(p, "metrics"));
    expect(metricsOnly(p)).toBe(true);
    const out = applyMasterChain(engine, p, l, l.slice());
    expect(engine.hash(out.l)).toBe(engine.hash(l));
    expect(engine.hash(out.r)).toBe(engine.hash(l));
  });

  it("never re-renders the master for its bypass or its vocal feed; on its own it still asks for a render, which it reads", async () => {
    const { p } = setup(48_000, 6);
    const key = masterKey(p, 1);
    const m = addMasterModule(p, "metrics");
    const q = ok(m);
    const id = m.ok ? m.id! : "";
    expect(metricsOnly(q)).toBe(false);
    expect(masterKey(q, 1)).toBe(key);
    expect(masterKey(ok(setMasterBypass(q, id, true)), 1)).toBe(key);
    expect(masterKey(ok(setMetricsVocal(q, id, q.tracks[0]!.id)), 1)).toBe(key);
    // Metrics alone: a render to read; bypassed too, none.
    const alone = ok(addMasterModule(createProject(48_000), "metrics"));
    const aid = alone.master!.modules[0]!.id;
    expect(masterKey(alone, 1)).not.toBe(null);
    expect(masterKey(ok(setMasterBypass(alone, aid, true)), 1)).toBe(null);
  });

  it("feeds the vocal as solo plays it: the channel, or the channels a group bus sums, with every aux muted; silence when the mix does not hear it", () => {
    let p = createProject(48_000);
    const v = addTrack(p, "Vox");
    p = ok(v);
    const b = addTrack(p, "Bass");
    p = ok(b);
    const c = addTrack(p, "Choir");
    p = ok(c);
    const g = addGroup(p);
    p = ok(g);
    const x = addAux(p);
    p = ok(x);
    const [vid, bid, cid, gid] = [v.ok ? v.id! : "", b.ok ? b.id! : "", c.ok ? c.id! : "", g.ok ? g.id! : ""];
    p = ok(setOutput(p, vid, gid));
    p = ok(setOutput(p, cid, gid));
    const heard = (q: Project | null) => (q ? audible(q).map((t) => t.name) : null);
    const flag = (q: Project, id: string, k: "mute" | "solo") => ({ ...q, tracks: q.tracks.map((t) => (t.id === id ? { ...t, [k]: true } : t)) });
    const one = metricsFeed(p, vid);
    expect(heard(one)).toEqual(["Vox"]);
    expect(one!.auxes.every((a) => a.mute && !a.solo)).toBe(true);
    expect(audibleAuxes(one!)).toEqual([]);
    expect(heard(metricsFeed(p, gid))).toEqual(["Vox", "Choir"]);
    // What the mix does not hear is silence: a muted vocal, or another strip soloed.
    expect(metricsFeed(flag(p, vid, "mute"), vid)).toBe(null);
    expect(metricsFeed(flag(p, bid, "solo"), vid)).toBe(null);
    expect(heard(metricsFeed(flag(p, cid, "mute"), gid))).toEqual(["Vox"]);
    // A soloed vocal stays the feed, and nothing else is.
    expect(heard(metricsFeed(flag(flag(p, vid, "solo"), bid, "solo"), vid))).toEqual(["Vox"]);
  });
});

describe("the Maximizer after the owner's Maximizer artifact", () => {
  const art = (r: MaximizerReport | MaxReport | null): MaxReport => {
    if (!r || !("loudness" in r)) throw new Error("not the artifact's report");
    return r;
  };
  /** A two-second stereo song around −20 LUFS, a loud bar then a quiet one, with a version-one
   *  Maximizer switched to the artifact's, then `patch`. */
  const artifact = (rate: number, patch: Parameters<typeof setMaximizerLoudness>[2], gain = 1) => {
    let p = createProject(rate);
    const n = rate * 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const g = gain * (i < n / 2 ? 0.25 : 0.05);
      const hit = i % Math.round(rate / 4) < 300 ? 2.5 : 1;
      l[i] = g * hit * (engine.sine(i, 220, rate) + 0.4 * engine.sine(i, 3_100, rate));
      r[i] = g * hit * (engine.sine(i, 220, rate) - 0.3 * engine.sine(i, 1_700, rate));
    }
    const s = addSource(p, { name: "Song", fingerprint: "song", length: n as never, channels: 2 });
    p = ok(s);
    const t = addTrack(p, "Song");
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const m = addMasterModule(p, "maximizer");
    p = maxV1(ok(m));
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(l), engine.load(r)] }]]);
    const id = m.ok ? m.id! : "";
    const q = ok(useLoudnessMaximizer(p, id));
    return { p: Object.keys(patch).length ? ok(setMaximizerLoudness(q, id, patch, "limit")) : q, sources, n, id, before: p };
  };

  it.each([44_100, 48_000])("at %i Hz it reaches the target under the ceiling in stereo and in mono, the Mono bounce one signal, and renders the same bits twice", async (rate) => {
    const { p, sources, n } = artifact(rate, { limit: { target: -8, ceil: -1.5 } });
    for (const q of [p, ok(setFormat(p, "mono"))]) {
      const a = await master(q, sources, n);
      const rep = art(a.report);
      expect(rep.reached).toBe(true);
      expect(Math.abs(rep.outLufs - -8)).toBeLessThan(0.05);
      expect(rep.inLufs).toBeLessThan(-10);
      // The artifact's limiter holds its own true-peak reading at the ceiling (to a float's
      // rounding); the engine's meter, another oversampler, reads within 0.05 dB of it.
      expect(rep.outTp).toBeLessThanOrEqual(-1.5 + 1e-5);
      expect(rep.limitMaxDb).toBeGreaterThan(0);
      expect(Math.abs(Math.max(tp(a.l), tp(a.r)) - rep.outTp)).toBeLessThan(0.05);
      if (formatOf(q) === "mono") expect(a.r).toEqual(a.l);
      expect(rep.levIn[1].length).toBe(Math.ceil(n / rep.hop));
      expect(rep.pkOut.length).toBe(Math.ceil(n / rep.seg));
      const b = await master(q, sources, n);
      expect(engine.hash(b.l)).toBe(engine.hash(a.l));
      expect(engine.hash(b.r)).toBe(engine.hash(a.r));
    }
  });

  it("Push puts its gain into the limiter; with every stage off the mix passes unchanged", async () => {
    const rate = 48_000;
    const { p, sources, n } = artifact(rate, { limit: { mode: "push", push: 4.5 } });
    const pushed = art((await master(p, sources, n)).report);
    expect([pushed.push, pushed.reached]).toEqual([4.5, true]);
    expect(pushed.outTp).toBeLessThanOrEqual(-1);
    const id = p.master!.modules[0]!.id;
    const off = ok(setMaximizerLoudness(ok(setMaximizerLoudness(p, id, { lift: { on: false }, squeeze: { on: false } }, "lift")), id, { limit: { on: false } }, "limit"));
    const pre = await renderRange(engine, off, sources, new Map(), 0, n, undefined, undefined, undefined, undefined, { premaster: true });
    const out = applyMasterChain(engine, off, pre!.l.slice(), pre!.r.slice());
    expect(out.l).toEqual(pre!.l);
    expect(out.r).toEqual(pre!.r);
    expect(art(out.report).pkLimit).toBeNull();
  });

  it("a Maximizer from before keeps version one's render until it is switched, in one step", async () => {
    const { p, sources, n, before } = artifact(48_000, {});
    expect(p.master!.modules[0]).toMatchObject({ loudness: MAX_LOUDNESS_DEFAULT });
    const old = await master(before, sources, n);
    expect(old.report && "passes" in old.report).toBe(true);
    expect(masterKey(p, 1)).not.toBe(masterKey(before, 1));
    expect(art((await master(p, sources, n)).report).loudness).toBe(true);
  });

  it("the window's Match: maxK brings the maximized mix to the input's loudness within ±18 dB, for playback only", async () => {
    const rate = 48_000;
    const { p, sources, n, id, before } = artifact(rate, { limit: { target: -8 } });
    const a = await master(p, sources, n);
    const rep = art(a.report);
    expect(a.maxK).toBe(engine.dbToGain(Math.min(18, Math.max(-18, rep.inLufs - rep.outLufs))));
    expect(a.maxK!).toBeLessThan(1);
    // Version one's Maximizer and a chain without a Maximizer: nothing to match.
    expect((await master(before, sources, n)).maxK).toBe(1);
    expect((await master(ok(removeMasterModule(p, id)), sources, n)).maxK).toBe(1);
    // Pushed far over the input (a mix 40 dB down, pushed 24 dB): the match stops at −18 dB.
    const far = artifact(rate, { limit: { mode: "push", push: 24 } }, 0.01);
    const b = await master(far.p, far.sources, far.n);
    const fr = art(b.report);
    expect(fr.inLufs - fr.outLufs).toBeLessThan(-18);
    expect(b.maxK).toBe(engine.dbToGain(-18));
    // Playback without an audition, as Export hands the render on, is the render bit for bit; the
    // window's Maximized is the render scaled by maxK, and Original the mix before the master.
    const plain = renderMix(engine, p, sources, 0, n, { master: a });
    expect(engine.hash(plain.l)).toBe(engine.hash(a.l));
    expect(engine.hash(plain.r)).toBe(engine.hash(a.r));
    const heard = renderMix(engine, p, sources, 0, n, { master: a, audition: { wet: a.maxK!, dry: 0 } });
    const k32 = Math.fround(a.maxK!);
    for (let i = 0; i < n; i += 997) expect(heard.l[i]).toBe(Math.fround(k32 * a.l[i]!));
    const orig = renderMix(engine, p, sources, 0, n, { master: a, audition: { wet: 0, dry: 1 } });
    const pre = renderMix(engine, p, sources, 0, n, { premaster: true });
    expect(engine.hash(orig.l)).toBe(engine.hash(pre.l));
  });

  it("refuses a mix holding a sample that is not a number, in words, and changes nothing", () => {
    const n = 48_000;
    const l = new Float32Array(n).fill(0.25);
    const r = l.slice();
    l[1234] = Number.NaN;
    const bl = engine.load(l);
    const br = engine.load(r);
    try {
      const run = () => engine.maxRender(bl, br, 48_000, { mono: false, ...MAX_LOUDNESS_DEFAULT });
      expect(run).toThrow("The mix going into the Maximizer holds samples that are not numbers, so the master plays without it.");
      expect(engine.read(br)).toEqual(r);
      expect(Object.is(engine.read(bl)[1234], Number.NaN)).toBe(true);
    } finally {
      engine.free(bl);
      engine.free(br);
    }
  });

  it("with Link off, an edit to one format's settings leaves the other bounces' keys alone", () => {
    const { p, id } = artifact(48_000, {});
    const q = ok(setMasterLink(p, id, false));
    const mono = masterKey(ok(setFormat(q, "mono")), 1);
    const r = ok(setMaximizerLoudness(q, id, { feel: "slow" }, "lift"));
    expect(masterKey(ok(setFormat(r, "mono")), 1)).toBe(mono);
    expect(masterKey(r, 1)).not.toBe(masterKey(q, 1));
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
    // A Master EQ from before the artifact (its biquads keep this long test quick).
    p = older(ok(setMasterEqBands(p, e.ok ? e.id! : "", [{ kind: "peaking", freq: 3_000, q: 1, gainDb: 2, on: true, acts: "both", dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -2 } }])));
    const m = addMasterModule(p, "maximizer");
    p = maxV1(ok(m));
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
      expect(v1(out.eq).active[0]).toBeGreaterThan(0);
    }
    expect(keys.size).toBe(3);
    console.log(`three bounces of a 3-minute song: ${times.join(", ")}`);
  }, 120_000);

  it("with Link off, an edit to one format's copy leaves the other bounces' keys alone", () => {
    let p = createProject(48_000);
    const m = addMasterModule(p, "maximizer");
    p = ok(setMasterLink(maxV1(ok(m)), m.ok ? m.id! : "", false));
    const mono = masterKey(ok(setFormat(p, "mono")), 1);
    const q = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: 4 }));
    expect(masterKey(ok(setFormat(q, "mono")), 1)).toBe(mono);
    expect(masterKey(q, 1)).not.toBe(masterKey(p, 1));
  });
});
