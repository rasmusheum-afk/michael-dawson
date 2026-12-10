// The Compressor renders what the LUFS compressor and gate artifact renders (owner's notes,
// 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
// interface"). The artifact's own controls, measure and render, unchanged in loom-c-artifact.mjs,
// against the engine's live Compressor in a channel's chain (run in 128-frame blocks and read
// back its latency later) and against the figures its window shows: the same samples, the same
// loudness every millisecond, the same gain lane and the same figures, at 44.1 and 48 kHz, mono and
// stereo, at the artifact's defaults and at its extremes. The live path cannot see past the end of
// the take, where the artifact holds its last millisecond, so the last lookahead plus 3 ms are left
// out of the sample comparison; the window's figures are worked out offline and cover it all.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type LoomParams } from "@md/engine-wasm";
import { artifactCompress } from "./loom-c-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** A phrase with a soft breath, a loud line, a near-silent pause and a swelling line, so both the
 *  compressor and the gate work; seeded, and a few samples past a whole millisecond. */
function phrase(fs: number, seed: number, hz: number): Float32Array {
  const n = Math.round(2.6 * fs) + 17;
  const x = new Float32Array(n);
  let s = seed;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 16_777_216 - 0.5;
    ph += (2 * Math.PI * hz * (1 + 0.004 * Math.sin(2 * Math.PI * 5 * t))) / fs;
    let tone = 0;
    for (let k = 1; k <= 6; k++) tone += Math.sin(ph * k) / k;
    const level = t < 0.4 ? 0 : t < 1.2 ? 0.25 : t < 1.5 ? 0.004 : 0.02 + 0.18 * Math.min(1, (t - 1.5) / 0.9);
    const breath = t < 0.4 ? 0.003 : 0.0005;
    x[i] = level * tone * 0.6 + breath * noise;
  }
  return x;
}

type Values = Record<"cT" | "cR" | "cW" | "cQ" | "cA" | "cL" | "la" | "gT" | "gD" | "gW" | "gA" | "gL" | "wn" | "mx" | "mk", number>;

/** The artifact's controls as the Compressor's settings. */
function settings(v: Values): LoomParams {
  return {
    threshold: v.cT, ratio: v.cR, knee: v.cW, kneeQ: v.cQ, attackMs: v.cA, releaseMs: v.cL, lookaheadMs: v.la,
    gate: { threshold: v.gT, range: v.gD, knee: v.gW, attackMs: v.gA, releaseMs: v.gL },
    windowMs: v.wn, mix: v.mx / 100, makeupDb: v.mk, detector: "loudness",
  };
}

const CASES: [string, Values][] = [
  ["the artifact's defaults", { cT: -24, cR: 3, cW: 8, cQ: 2, cA: 30, cL: 250, la: 20, gT: -50, gD: 30, gW: 3, gA: 10, gL: 300, wn: 200, mx: 100, mk: 0 }],
  ["hard and fast, part wet, with makeup", { cT: -30, cR: 8, cW: 0, cQ: 1, cA: 0, cL: 40, la: 0, gT: -40, gD: 60, gW: 0, gA: 0, gL: 5, wn: 50, mx: 60, mk: 3 }],
  ["the longest lookahead and window, the softest knee", { cT: -36, cR: 20, cW: 24, cQ: 4, cA: 300, cL: 1500, la: 100, gT: -80, gD: 80, gW: 12, gA: 200, gL: 2000, wn: 400, mx: 100, mk: -6 }],
];

/** The engine's live Compressor in a channel's chain, run as the worklet runs it, read back
 *  `latency` samples later. */
function live(chs: Float32Array[], fs: number, p: LoomParams): Float32Array[] {
  const c = engine.chainNew(fs);
  try {
    engine.chainCompLoom(c, 0, false, p, false);
    const lat = engine.chainLatency(c);
    expect(lat).toBe(engine.loomLatency(fs));
    const n = chs[0]!.length + lat;
    const bufs = chs.map((x) => {
      const b = engine.alloc(n);
      engine.write(b, x);
      return b;
    });
    for (let at = 0; at < n; at += 128) {
      const len = Math.min(128, n - at);
      engine.chainProcess(c, { ptr: bufs[0]!.ptr + at * 4, length: len }, bufs[1] ? { ptr: bufs[1].ptr + at * 4, length: len } : null);
    }
    const out = bufs.map((b) => engine.read(b).slice(lat));
    bufs.forEach((b) => engine.free(b));
    return out;
  } finally {
    engine.chainFree(c);
  }
}

/** How far apart, in dB of the reference's power, over the first `upto` samples; −Infinity when
 *  every sample is the same. */
function apart(ours: Float32Array[], theirs: Float32Array[], upto: number): number {
  let e = 0;
  let r = 0;
  theirs.forEach((b, ch) => {
    const a = ours[ch]!;
    for (let i = 0; i < upto; i++) {
      e += (a[i]! - b[i]!) ** 2;
      r += b[i]! ** 2;
    }
  });
  return e === 0 ? -Infinity : 10 * Math.log10(e / r);
}

function maxAbs(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

describe("the Compressor renders what the LUFS compressor and gate artifact renders", () => {
  for (const fs of [44_100, 48_000]) {
    for (const stereo of [false, true]) {
      for (const [name, v] of CASES) {
        it(`${name}, ${fs / 1000} kHz, ${stereo ? "stereo" : "mono"}`, async () => {
          const chs = stereo ? [phrase(fs, 7, 196), phrase(fs, 11, 293.66)] : [phrase(fs, 7, 196)];
          const theirs = await artifactCompress(chs.map((x) => x.slice()), fs, v, false);
          // No guard: the artifact's own peak guard only acts at 0.99, which these never reach.
          expect(theirs.res.guard).toBe(0);
          const p = settings(v);
          const ours = live(chs, fs, p);
          const tail = Math.ceil(((v.la + 3) * fs) / 1000);
          const upto = chs[0]!.length - tail;
          const db = apart(ours, theirs.out, upto);
          // Every sample the same, bit for bit.
          expect(db).toBe(-Infinity);

          // The window: the same loudness every millisecond, gain lane and figures, with Auto
          // gain-match off (the manual makeup) and on: the lanes bit for bit.
          const input = chs.map((x) => engine.load(x));
          try {
            const energy = engine.loomEnergy(input, fs, "loudness");
            for (const auto of [false, true]) {
              const ref = auto ? await artifactCompress(chs.map((x) => x.slice()), fs, v, true) : theirs;
              expect(ref.res.guard).toBe(0);
              const view = engine.loomView(input, fs, p, energy, auto, 24);
              expect(view.level.length).toBe(ref.L0.length);
              expect(maxAbs(view.level, ref.L0)).toBe(0);
              expect(maxAbs(view.gain, ref.S)).toBe(0);
              expect(maxAbs(view.levelOut, ref.L2)).toBe(0);
              // The figures: the same, or one last digit apart where a logarithm in the
              // browser's maths and in the engine's round the other way.
              expect(view.mean).toBeCloseTo(ref.mean, 12);
              expect(view.deviation).toBeCloseTo(ref.mad0, 12);
              expect(view.matchDb).toBeCloseTo(ref.res.mkdB, 12);
              expect(view.reductionDb).toBeCloseTo(ref.res.gr, 12);
              expect(view.gainMax).toBe(ref.gmax);
              expect(view.meanOut).toBeCloseTo(ref.res.mean2, 12);
              expect(view.deviationOut).toBeCloseTo(ref.res.mad2, 12);
            }
          } finally {
            input.forEach((b) => engine.free(b));
          }
        });
      }
    }
  }
});
