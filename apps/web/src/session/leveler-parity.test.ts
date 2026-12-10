// Smart-rider's Leveler makes what the loudness leveler artifact makes (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface").
// The artifact's own measure, gain curve and render, unchanged in leveler-artifact.mjs, against
// the engine's Leveler: the same loudness every millisecond before and after, the same gain curve
// and the same figures, at 44.1 and 48 kHz, mono and stereo, at the artifact's defaults and at the
// ends of its ranges. The artifact's peak guard is left out of the Leveler (the mix goes on after
// a channel), so the signals stay clear of it.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type LevelerParams } from "@md/engine-wasm";
import { artifactLevel } from "./leveler-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Sung phrases at four levels with breaths between, seeded, a few samples past a whole
 *  millisecond. */
function phrases(fs: number, seed: number, hz: number): Float32Array {
  const n = Math.round(9 * fs) + 13;
  const x = new Float32Array(n);
  let s = seed;
  let ph = 0;
  const levels = [0.3, 0.04, 0.15, 0.012];
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 16_777_216 - 0.5;
    ph += (2 * Math.PI * hz * (1 + 0.003 * Math.sin(2 * Math.PI * 5 * t))) / fs;
    let tone = 0;
    for (let k = 1; k <= 5; k++) tone += Math.sin(ph * k) / k;
    const at = t % 2.25;
    const level = at < 0.25 ? 0 : levels[Math.floor(t / 2.25) % 4]! * Math.min(1, (at - 0.25) / 0.05);
    x[i] = level * tone * 0.6 + (at < 0.25 ? 0.002 : 0.0004) * noise;
  }
  return x;
}

type Values = Record<"div" | "sp" | "tn" | "la" | "wn", number>;
const settings = (v: Values): LevelerParams => ({ deviation: v.div, spacingMs: v.sp, tension: v.tn, lookaheadMs: v.la, windowMs: v.wn });

const CASES: [string, Values][] = [
  ["the artifact's defaults", { div: 3, sp: 10, tn: 1, la: 10, wn: 400 }],
  ["the most reduction, the tightest curve, the most look-ahead, the shortest window", { div: 8, sp: 2, tn: 1.5, la: 50, wn: 100 }],
  ["the least reduction, the widest spacing, flat handles, no look-ahead", { div: 1.5, sp: 60, tn: 0, la: 0, wn: 400 }],
];

function maxAbs(a: Float32Array, b: Float32Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

describe("Smart-rider's Leveler against the loudness leveler artifact", () => {
  for (const fs of [44_100, 48_000]) {
    for (const stereo of [false, true]) {
      for (const [name, v] of CASES) {
        it(`${name}, ${stereo ? "stereo" : "mono"} at ${fs / 1000} kHz: the same curve, loudness and figures`, async () => {
          const l = phrases(fs, 7, 196);
          const chs = stereo ? [l, phrases(fs, 91, 262)] : [l];
          const ref = await artifactLevel(chs.map((c) => c.slice()), fs, v);
          expect(ref.res.guard).toBe(0);
          const bufs = chs.map((c) => engine.load(c));
          try {
            const got = engine.leveler(bufs, fs, settings(v));
            expect(got.level.length).toBe(ref.L0.length);
            expect(got.gain.length).toBe(ref.S.length);
            expect(maxAbs(got.level, ref.L0)).toBe(0);
            expect(maxAbs(got.gain, ref.S)).toBe(0);
            expect(maxAbs(got.levelOut, ref.L2)).toBe(0);
            expect(got.mean).toBeCloseTo(ref.mean, 12);
            expect(got.deviation).toBeCloseTo(ref.mad0, 12);
            expect(got.ratio).toBeCloseTo(ref.res.r, 12);
            expect(got.meanOut).toBeCloseTo(ref.res.mean2, 12);
            expect(got.deviationOut).toBeCloseTo(ref.res.mad2, 12);
            expect(got.gainMin).toBe(ref.res.gmin);
            expect(got.gainMax).toBe(ref.res.gmax);
            // The waveform lane: the first channel's extremes, every millisecond, after.
            const k = fs / 1000;
            let worst = 0;
            for (let i = 0; i < ref.out[0]!.length; i++) {
              const j = Math.floor(i / k);
              const o = ref.out[0]![i]!;
              if (o > got.outHi[j]! || o < got.outLo[j]!) worst = Math.max(worst, Math.abs(o));
            }
            expect(worst).toBe(0);
          } finally {
            bufs.forEach((b) => engine.free(b));
          }
        });
      }
    }
  }
});
