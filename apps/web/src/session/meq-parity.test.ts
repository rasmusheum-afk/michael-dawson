// The Master EQ makes what the owner's Master EQ artifact makes (owner's notes, 2026-12-10: "All
// FX should closely match their corresponding artifacts both in processing and interface"). The
// artifact's own FFT and EQ engine, unchanged in meq-artifact.mjs, against the engine's, at the
// artifact's 48 kHz and its final quality, over a loop as the artifact renders its own (the
// engine's `looped`): the band levels its analysis reads for the peak fields and the dynamic
// bands, and the rendered samples, for Left/Right and Mid/Side with every band shape and slope,
// static and dynamic bands (louder and quieter, on Both, Mid and Side), Amount, and the mono
// bounce. The engine keeps the artifact's 32-bit buffers and twiddles, so the two agree bit for
// bit.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type MeqNodeArgs } from "@md/engine-wasm";
import type { MasterEqBand, MasterEqLinear } from "@md/project";
import { meqAfter, meqBinCounts, meqNodeDb, meqSeries, meqSideToMid } from "@md/ui";
import { artifactAfter, artifactEq as E, artifactPrep, artifactSideTile, type ArtifactMeqNode } from "./meq-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = 48_000;

/** A seeded generator (the artifact's `rng`). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small mix as a loop of `n` samples: a bass and a chord in the middle, hats and a pad wide,
 *  and a bar where the upper mids swell (so dynamic bands have something to follow). */
function mix(n: number, seed: number): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const beat = (t * 2) % 1;
    const bass = 0.25 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 3);
    const chord = 0.08 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
    const swell = (t % 1.28 > 0.64 ? 1 : 0.1) * 0.12 * Math.sin(2 * Math.PI * 3_150 * t + Math.sin(2 * Math.PI * 5 * t));
    const hat = (r() * 2 - 1) * 0.05 * Math.exp(-((t * 4) % 1) * 30);
    const pad = 0.04 * Math.sin(2 * Math.PI * 660 * t + 0.4 * Math.sin(2 * Math.PI * 0.5 * t));
    L[i] = bass + chord + swell + 0.8 * hat + pad;
    R[i] = bass + chord + 0.9 * swell + 0.5 * hat - pad;
  }
  return { L, R };
}

let nid = 1;
/** The artifact's `mkNode`. */
const mk = (type: ArtifactMeqNode["type"], f: number, g: number, o: Partial<ArtifactMeqNode> = {}): ArtifactMeqNode => ({ type, f, g, q: type === "bell" ? 1 : 0.71, slope: 24, p: "b", on: true, dyn: false, mode: "louder", thr: -30, range: -6, ...o, ...({ id: nid++ } as object) });

const KIND = { bell: "peaking", ls: "lowshelf", hs: "highshelf", lc: "highpass", hc: "lowpass" } as const;
const PATH = { b: "both", m: "mid", s: "side" } as const;
/** The same band as the engine reads it. */
const asArgs = (n: ArtifactMeqNode): MeqNodeArgs => ({ kind: KIND[n.type], freq: n.f, gainDb: n.g, q: n.q, slope: n.slope, acts: PATH[n.p], on: n.on, dynamic: n.dyn && n.type !== "lc" && n.type !== "hc" ? { dir: n.mode, thresholdDb: n.thr, rangeDb: n.range } : null });

/** The same band as the project holds it (what the window draws from). */
const asBand = (n: ArtifactMeqNode): MasterEqBand => ({ kind: KIND[n.type], freq: n.f, gainDb: n.g, q: n.q, on: n.on, acts: PATH[n.p], dynamic: n.dyn ? { dir: n.mode, thresholdDb: n.thr, rangeDb: n.range } : null, ...(n.type === "lc" || n.type === "hc" ? { slope: n.slope } : {}) });

type Case = [name: string, proc: "lr" | "ms", amount: number, nodes: ArtifactMeqNode[], mono: boolean];
const CASES: Case[] = [
  ["Left/Right, every shape and slope", "lr", 1, [mk("lc", 35, 0, { slope: 12 }), mk("bell", 250, -3.5, { q: 1.1 }), mk("hs", 11_000, 1.5), mk("ls", 90, 2, { q: 0.9 }), mk("hc", 15_000, 0, { slope: 48 }), mk("bell", 1_200, 4, { p: "m" })], false],
  ["Mid/Side, bands on Both, Mid and Side, Amount 150%", "ms", 1.5, [mk("lc", 120, 0, { slope: 12, p: "s" }), mk("bell", 300, -2, { p: "s" }), mk("hs", 8_000, 3, { p: "s" }), mk("bell", 2_800, 1.5, { p: "m" }), mk("ls", 60, -1.5)], false],
  ["dynamic bands: louder on Both, quieter on Side, with a static cut", "ms", 1, [mk("bell", 3_150, 0, { q: 2.2, dyn: true, range: -7, thr: -20 }), mk("hs", 6_000, 1, { dyn: true, mode: "quieter", thr: -62, range: 4, p: "s" }), mk("lc", 30, 0, { dyn: true })], false],
  ["Left/Right with a dynamic bell and a band switched off", "lr", 0.7, [mk("bell", 3_150, -1, { q: 1.4, dyn: true, range: -5, thr: -18 }), mk("bell", 500, 6, { on: false }), mk("ls", 100, 1)], false],
  ["the mono bounce: Both and Mid act, Side idles, a dynamic Mid band", "lr", 1, [mk("bell", 3_150, 0, { dyn: true, thr: -22, range: -6, p: "m" }), mk("bell", 800, 3, { p: "s" }), mk("hs", 9_000, 2, { p: "b" }), mk("lc", 50, 0, { slope: 24, p: "m" })], true],
  ["flat at Amount 0", "ms", 0, [mk("bell", 1_000, 12)], false],
];

describe("the Master EQ against the owner's Master EQ artifact", () => {
  // Two loops: one of whole render hops, as the artifact's own (450 of them), and one that is not.
  it.each(CASES.flatMap((c) => [[...c, 2_048 * 60], [...c, 131_101]] as const))("%s (%i samples)", (_name, proc, amount, nodes, mono, n) => {
    const src = mix(n, 7);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = (src.L[i]! + src.R[i]!) / 2;
    const ana = mono ? E.analyse(x, null, { circ: true }) : E.analyse(src.L, src.R, { circ: true });
    const prepped = artifactPrep(nodes, ana, mono ? "lr" : proc, mono);
    // Every dynamic band has something to follow: a series of its rises and falls within the loop.
    const swing = (s: Float32Array): number => Math.max(...s) - Math.min(...s);
    for (const c of prepped) if (c.dyn) expect(Math.max(swing(c.dm!), swing(c.ds!))).toBeGreaterThan(0.5);
    const want = E.render({ src: mono ? { x } : src, proc: mono ? "lr" : proc, amount, nodes: prepped, quality: "final", nAna: ana.nF, anaHop: ana.hop });

    const bl = engine.load(mono ? x : src.L);
    const br = engine.load(mono ? x : src.R);
    try {
      const rep = engine.meqRender(bl, br, FS, { mono, ms: proc === "ms", amount, matched: false, outDb: 0, nodes: nodes.map(asArgs), looped: true });
      const gotL = engine.read(bl);
      const gotR = engine.read(br);
      // The analysis, level for level.
      expect(rep.analysis.frames).toBe(ana.nF);
      expect(rep.analysis.hop).toBe(ana.hop);
      expect(rep.analysis.c0).toBe(0);
      expect(engine.hash(rep.analysis.m)).toBe(engine.hash(ana.m));
      if (mono) expect(rep.analysis.s).toBeNull();
      else expect(engine.hash(rep.analysis.s!)).toBe(engine.hash(ana.s!));
      // The render, sample for sample.
      const wl = "x" in want ? want.x : want.L;
      const wr = "x" in want ? want.x : want.R;
      let worst = 0;
      for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(gotL[i]! - wl[i]!), Math.abs(gotR[i]! - wr[i]!));
      expect(worst).toBe(0);
      expect(engine.hash(gotL)).toBe(engine.hash(wl));
      expect(engine.hash(gotR)).toBe(engine.hash(wr));
    } finally {
      engine.free(bl);
      engine.free(br);
    }
  }, 60_000);

  it.each(CASES)("draws what the artifact draws: curves, dynamic series, levels after the EQ and the Side tile (%s)", (_name, proc, amount, nodes, mono) => {
    const n = 2_048 * 60;
    const src = mix(n, 7);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = (src.L[i]! + src.R[i]!) / 2;
    const ana = mono ? E.analyse(x, null, { circ: true }) : E.analyse(src.L, src.R, { circ: true });
    const p = mono ? "lr" : proc;
    const prepped = artifactPrep(nodes, ana, p, mono);
    const bands = nodes.map(asBand);
    const lin: MasterEqLinear = { proc: p, amount, match: false, outDb: 0 };
    const levels = { frames: ana.nF, m: ana.m, s: ana.s };
    for (const nd of nodes) for (const f of [10, 20, 31.5, 63, 99.9, 250, 1_000, 3_150, 8_000, 12_500, 19_999, 24_000]) expect(meqNodeDb(asBand(nd), f, nd.g)).toBe(E.nodeDb(nd, f, nd.g));
    // The series the artifact renders with (its loop), band by band.
    const series = meqSeries(levels, bands, lin, mono, true);
    prepped.forEach((c, i) => {
      if (!c.dyn) return expect(series[i]).toBeNull();
      expect(engine.hash(series[i]!.dm)).toBe(engine.hash(c.dm!));
      expect(engine.hash(series[i]!.ds)).toBe(engine.hash(c.ds!));
    });
    const want = artifactAfter(ana, prepped, p, amount, mono);
    const got = meqAfter(levels, bands, lin, mono, true);
    expect(engine.hash(got.m)).toBe(engine.hash(want.m));
    if (mono) {
      expect(got.s).toBeNull();
      expect(meqSideToMid(got, FS)).toBeNull();
    } else {
      expect(engine.hash(got.s!)).toBe(engine.hash(want.s!));
      expect(meqSideToMid(levels, FS)).toBe(artifactSideTile(ana));
      expect(meqSideToMid(got, FS)).toBe(artifactSideTile(want));
    }
    expect(meqBinCounts(FS)).toEqual(Array.from(E.KB, (b, j) => b - E.KA[j]!));
  });

  // A song is filtered with silence around it where the artifact's loop wraps: with silence at a
  // loop's ends, the two agree sample for sample (the song's frames, ring and flush against the
  // loop's whole-length gathering, which is the artifact's).
  it.each([["lr", false], ["ms", false], ["lr", true]] as const)("filters a song as its loop where silence surrounds it (%s, mono %s)", (proc, mono) => {
    const pad = 32_768;
    const body = 2_048 * 30;
    const n = body + 2 * pad;
    const src = mix(body, 5);
    const L = new Float32Array(n), R = new Float32Array(n);
    L.set(src.L, pad);
    R.set(mono ? src.L : src.R, pad);
    const nodes = [mk("lc", 40, 0, { slope: 48 }), mk("bell", 400, -4, { q: 1.6, p: proc === "ms" ? "m" : "b" }), mk("hs", 7_000, 3, { p: proc === "ms" ? "s" : "b" }), mk("hc", 16_000, 0, { slope: 12 })].map(asArgs);
    const run = (looped: boolean) => {
      const bl = engine.load(L), br = engine.load(R);
      try {
        engine.meqRender(bl, br, FS, { mono, ms: proc === "ms", amount: 1, matched: false, outDb: 0, nodes, looped });
        return [engine.read(bl), engine.read(br)] as const;
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    };
    const [sl, sr] = run(false);
    const [ll, lr] = run(true);
    let worst = 0;
    let moved = 0;
    for (let i = 0; i < n; i++) {
      worst = Math.max(worst, Math.abs(sl[i]! - ll[i]!), Math.abs(sr[i]! - lr[i]!));
      moved = Math.max(moved, Math.abs(sl[i]! - L[i]!));
    }
    expect(worst).toBe(0);
    expect(moved).toBeGreaterThan(0.01);
  });

  it("reads a reference track as the artifact does: frames inside it, at most 240", () => {
    const n = FS * 12;
    const src = mix(n, 3);
    const want = E.analyse(src.L, src.R, { circ: false, maxFrames: 40 });
    const got = engine.meqAnalyse(src.L, src.R, FS, { looped: false, maxFrames: 40 });
    expect(got.frames).toBe(want.nF);
    expect(got.hop).toBe(want.hop);
    expect(got.c0).toBe(E.NW / 2);
    expect(engine.hash(got.m)).toBe(engine.hash(want.m));
    expect(engine.hash(got.s!)).toBe(engine.hash(want.s!));
    // And the curve's magnitudes: the artifact's analog prototypes.
    for (const nd of [mk("bell", 1_000, 6, { q: 2 }), mk("ls", 120, -4), mk("hs", 8_000, 3), mk("lc", 80, 0, { slope: 48 }), mk("hc", 12_000, 0, { slope: 12 })]) {
      for (const f of [20, 63, 80, 120, 999, 1_000, 4_000, 12_000, 19_000]) expect(Number.isFinite(E.nodeDb(nd, f, nd.g))).toBe(true);
    }
  });
});
