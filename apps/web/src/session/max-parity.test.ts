// The Maximizer makes what the owner's Maximizer artifact makes (owner's notes, 2026-12-10: "All
// FX should closely match their corresponding artifacts both in processing and interface"). The
// artifact's own engine, unchanged in max-artifact.mjs, against the engine's, at the artifact's
// 48 kHz and its final quality, over a loop as the artifact renders its own (the engine's
// `looped`): Lift and Squeeze at every feel, the limiter with Push and with Target (reached and
// not), a firm and a soft knee, the limiter off, every stage off, the mono bounce, and a loop
// that is not a whole number of frames. The rendered samples, the push and the measures the
// window draws agree bit for bit, and so does the engine's reading of the input against the
// page's analysis (its levels at each feel, power and peak per segment, loudness, range and true
// peak). The engine keeps the artifact's 32-bit stores and the browser's own maths.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type MaxArgs, type MaxReport } from "@md/engine-wasm";
import { artifactMax as X, type ArtifactMaxSet } from "./max-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = 48_000;

/** A seeded generator (the artifacts' `rng`). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small mix as a loop of `n` samples: a bass on the beat and a chord, hats, a pad, a breakdown
 *  18 dB down and a few hits that jump out, so Lift, Squeeze and the limiter all have work. */
function mix(n: number, seed: number, gain = 1): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const beat = (t * 2) % 1;
    const quiet = t % 2.4 > 1.6 ? 0.125 : 1;
    const bass = 0.3 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 3);
    const chord = 0.07 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
    const hat = (r() * 2 - 1) * 0.06 * Math.exp(-((t * 4) % 1) * 30);
    const pad = 0.04 * Math.sin(2 * Math.PI * 660 * t + 0.4 * Math.sin(2 * Math.PI * 0.5 * t));
    const hit = (t * 1.25) % 1 < 0.004 ? 0.5 * Math.sin(2 * Math.PI * 1_800 * t) : 0;
    L[i] = gain * (quiet * (bass + chord + 0.8 * hat + pad) + hit);
    R[i] = gain * (quiet * (bass + 0.9 * chord + 0.5 * hat - pad) + 0.7 * hit);
  }
  return { L, R };
}

const set = (o: Partial<{ feel: ArtifactMaxSet["feel"]; lift: Partial<ArtifactMaxSet["lift"]>; sq: Partial<ArtifactMaxSet["sq"]>; lim: Partial<ArtifactMaxSet["lim"]> }> = {}): ArtifactMaxSet => ({
  feel: o.feel ?? "natural",
  lift: { on: true, amt: 0.5, thr: -26, floor: -42, ...o.lift },
  sq: { on: true, amt: 0.5, thr: -20, ...o.sq },
  lim: { on: true, mode: "target", push: 6, target: -14, ceil: -1, soft: 0.4, ...o.lim },
});

/** The same settings as the engine reads them. */
const asArgs = (s: ArtifactMaxSet, mono: boolean): MaxArgs => ({ mono, looped: true, feel: s.feel, lift: { ...s.lift }, squeeze: { ...s.sq }, limit: { ...s.lim } });

/** The first index where two runs of numbers differ (bit for bit, −0 apart from 0), or −1. */
function differ(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

function same(what: string, a: ArrayLike<number>, b: ArrayLike<number>) {
  const i = differ(a, b);
  expect(i, `${what} differs at ${i}: engine ${a[i]} against the artifact's ${b[i]} (${a.length} against ${b.length})`).toBe(-1);
}

type Case = [name: string, s: ArtifactMaxSet, mono: boolean, n: number, gain: number];
const CASES: Case[] = [
  ["Natural, Lift and Squeeze, Target −14 LUFS reached under −1 dBTP", set(), false, 240_000, 0.5],
  ["Tight, a firm knee, Push +9 dB", set({ feel: "tight", lim: { mode: "push", push: 9, soft: 0, ceil: -0.3 } }), false, 240_000, 1],
  ["Slow, the limiter off, Lift at full amount and a low floor", set({ feel: "slow", lift: { amt: 1, thr: -18, floor: -60 }, sq: { amt: 0.8, thr: -10 }, lim: { on: false } }), false, 288_000, 0.7],
  ["a Target out of reach: −4 LUFS stops where Push tops out", set({ lim: { target: -4, soft: 1 } }), false, 192_000, 0.05],
  ["every stage off", set({ lift: { on: false }, sq: { on: false }, lim: { on: false } }), false, 192_000, 1],
  ["the mono bounce, Target −16 LUFS, Squeeze only", set({ lift: { on: false }, lim: { target: -16, ceil: -2 } }), true, 240_000, 0.6],
  ["a loop of 4.0001 s (not whole frames), Lift only, Push −3 dB", set({ sq: { on: false }, lim: { mode: "push", push: -3, soft: 0.7 } }), false, 192_005, 0.8],
  ["the artifact's own loop length (19.2 s), Slow, Target −10 LUFS", set({ feel: "slow", lift: { amt: 0.7 }, sq: { amt: 0.7, thr: -16 }, lim: { target: -10, soft: 0.3 } }), false, 921_600, 0.4],
];

describe("the Maximizer against the owner's Maximizer artifact", () => {
  it.each(CASES)("%s", (_name, s, mono, n, gain) => {
    const src = mix(n, 11, gain);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = (src.L[i]! + src.R[i]!) / 2;
    const art = X.render({ src: mono ? { x } : { L: src.L, R: src.R }, p: structuredClone(s), quality: "final" });
    const bl = engine.load(mono ? x : src.L);
    const br = engine.load(mono ? x : src.R);
    let rep: MaxReport, outL: Float32Array, outR: Float32Array;
    try {
      rep = engine.maxRender(bl, br, FS, asArgs(s, mono));
      outL = engine.read(bl);
      outR = engine.read(br);
    } finally {
      engine.free(bl);
      engine.free(br);
    }
    // The samples.
    if ("x" in art.out) {
      same("the mono bounce", outL, art.out.x);
      same("the other side of the mono bounce", outR, art.out.x);
    } else {
      same("the left side", outL, art.out.L);
      same("the right side", outR, art.out.R);
    }
    // What the render reports.
    expect([rep.push, rep.reached, rep.outLufs, rep.outTp, rep.limitMaxDb, rep.limitAvgDb]).toEqual([art.push, art.reached, art.integOut, art.tpOut, art.limMax, art.limAvg]);
    same("the output's power per segment", rep.segOut, art.seg);
    same("the output's level per frame", rep.outLev, art.outLev);
    same("the limiter's reduction per frame", rep.glim, art.glim);
    same("the output's true peak per segment", rep.pkOut, art.pkOut);
    if (art.pkIn) same("the peak into the limiter", rep.pkLimit!, art.pkIn);
    else expect(rep.pkLimit).toBeNull();
    expect(rep.outLra).toBe(X.lra(Float64Array.from(art.seg)));
    // The page's analysis of the input (its analyseFmt, levOf at each feel, lateAnalysis).
    const L = mono ? x : src.L;
    const R = mono ? null : src.R;
    const pw = X.powK(L, R);
    const seg = X.segOf(pw);
    same("the input's power per segment", rep.segIn, seg);
    expect([rep.inLufs, rep.inLra]).toEqual([X.integ(seg), X.lra(seg)]);
    (["tight", "natural", "slow"] as const).forEach((f, k) => {
      const win = Math.round(X.FEEL[f].win * FS);
      same(`the input's level at ${f}`, rep.levIn[k]!, X.levOf(pw, X.HOP, win, X.aheadOf(win)));
    });
    const pk = new Float32Array(Math.floor(n / X.SEG));
    for (let k = 0; k < pk.length; k++) {
      let m = 0;
      for (let i = k * X.SEG; i < (k + 1) * X.SEG; i++) {
        m = Math.max(m, Math.abs(L[i]!));
        if (R) m = Math.max(m, Math.abs(R[i]!));
      }
      pk[k] = 20 * Math.log10(m + 1e-9);
    }
    same("the input's sample peak per segment", rep.pkIn, pk);
    expect(rep.inPeakMax).toBe(Math.max(...pk));
    const t = X.tpSeries(L, R);
    let m = 0;
    for (let i = 0; i < t.length; i++) if (t[i]! > m) m = t[i]!;
    expect(rep.inTp).toBe(20 * Math.log10(m + 1e-9));
    expect([rep.hop, rep.seg]).toEqual([X.HOP, X.SEG]);
  });

  it("renders a song as the artifact renders it with silence around it", () => {
    // The engine's song: five seconds of silence before it (250 frames) and at least five after,
    // to a whole segment. The artifact's loop of the same, and the song's part of its render.
    const n = 150_001;
    const src = mix(n, 5, 0.5);
    const pad = 250 * X.HOP;
    const nt = 2 * pad + Math.ceil(n / X.SEG) * X.SEG;
    const PL = new Float32Array(nt), PR = new Float32Array(nt);
    PL.set(src.L, pad);
    PR.set(src.R, pad);
    const s = set({ feel: "tight" });
    const art = X.render({ src: { L: PL, R: PR }, p: structuredClone(s), quality: "final" });
    const bl = engine.load(src.L);
    const br = engine.load(src.R);
    try {
      const rep = engine.maxRender(bl, br, FS, { ...asArgs(s, false), looped: false });
      if ("x" in art.out) throw new Error("A stereo loop renders two sides.");
      same("the song's left side", engine.read(bl), art.out.L.subarray(pad, pad + n));
      same("the song's right side", engine.read(br), art.out.R.subarray(pad, pad + n));
      expect([rep.push, rep.reached, rep.outLufs, rep.outTp]).toEqual([art.push, art.reached, art.integOut, art.tpOut]);
      const f0 = pad / X.HOP;
      const s0 = pad / X.SEG;
      same("the song's level per frame", rep.outLev, art.outLev.subarray(f0, f0 + Math.ceil(n / X.HOP)));
      same("the song's true peak per segment", rep.pkOut, art.pkOut.subarray(s0, s0 + Math.ceil(n / X.SEG)));
    } finally {
      engine.free(bl);
      engine.free(br);
    }
  });

  it("does what each case is about", () => {
    // The cases above prove agreement; these prove each one exercised what its name says.
    const run = (s: ArtifactMaxSet, n: number, gain: number) => {
      const src = mix(n, 11, gain);
      return X.render({ src: { L: src.L, R: src.R }, p: structuredClone(s), quality: "final" });
    };
    const reached = run(CASES[0]![1], CASES[0]![3], CASES[0]![4]);
    expect(reached.reached && Math.abs(reached.integOut + 14) < 0.15 && reached.limMax > 0).toBe(true);
    const outOfReach = run(CASES[3]![1], CASES[3]![3], CASES[3]![4]);
    expect([outOfReach.reached, outOfReach.push]).toEqual([false, 24]);
  });
});
