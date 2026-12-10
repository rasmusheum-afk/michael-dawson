// Bloom makes what the owner's Loom B artifact makes (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface"). The artifact's
// own render and export blend, unchanged in bloom-artifact.mjs, against the engine's Bloom: the
// same resonance and the same blend to the sample, at 44.1 and 48 kHz, mono and stereo, at the
// artifact's defaults, at the ends of its ranges, with strings switched off and with every lane
// automated. Bloom's strings ring on after the clip, where the artifact's file ends: past the
// clip's end there is only the ring. And Bloom reads each block's lanes at the block's own first
// sample, where the artifact reads them every 2 ms of its clock: at 48 kHz that is the same, but at
// 44.1 kHz the artifact's 88-sample blocks are 1.995 ms and its automation lands 0.23 % early. So at
// 44.1 kHz the artifact is given its lanes on its own clock (a point at sample s at 2 × s / 88 ms),
// which makes it read every point at the block Bloom reads it; the two then differ only by the
// rounding of the line between points.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type BloomLoomParams, type BloomLoomPoint } from "@md/engine-wasm";
import { artifactBloom } from "./bloom-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Plucked notes (C4, E4, G4, then A3 and C5 together) with a little seeded noise, a few samples
 *  past a whole block. */
function plucks(fs: number, seed: number, detune: number): Float32Array {
  const n = Math.round(1.6 * fs) + 7;
  const x = new Float32Array(n);
  let s = seed;
  const notes: [number, number][] = [[0, 261.63], [0.35, 329.63], [0.7, 392], [1.05, 220], [1.05, 523.25]];
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    let v = ((s >>> 8) / 16_777_216 - 0.5) * 0.002;
    for (const [at, hz] of notes) {
      if (t < at) continue;
      const u = t - at;
      v += 0.06 * Math.exp(-u * 3) * (Math.sin(2 * Math.PI * hz * detune * u) + 0.4 * Math.sin(4 * Math.PI * hz * detune * u));
    }
    x[i] = v;
  }
  return x;
}

type Values = { har: number; bia: number; q: number; dec: number; mx: number; gn: number; dmpOn: boolean };
type Lanes = Partial<Record<"dmp" | "bia" | "q" | "dec", { s: number; v: number }[]>>;

const ALL = Array.from({ length: 88 }, () => 1);
// C major's strings only, as the keyboard leaves them after None and a few clicks.
const C_MAJOR = Array.from({ length: 88 }, (_, k) => ([0, 4, 7].includes((k + 9) % 12) ? 1 : 0));

const CASES: [string, Values, number[], Lanes][] = [
  ["the artifact's defaults", { har: 6, bia: 45, q: 44, dec: 62, mx: 40, gn: 9, dmpOn: false }, ALL, {}],
  ["the most harmonics, the lowest bias, the narrowest Q, the longest decay, all wet at 0 dB", { har: 16, bia: 0, q: 100, dec: 100, mx: 100, gn: 0, dmpOn: false }, ALL, {}],
  ["one harmonic, the highest bias, the widest Q, the shortest decay, the least gain, C major's strings", { har: 1, bia: 100, q: 0, dec: 0, mx: 70, gn: -24, dmpOn: false }, C_MAJOR, {}],
  ["the most gain, a little wet", { har: 6, bia: 45, q: 44, dec: 62, mx: 5, gn: 30, dmpOn: false }, ALL, {}],
  [
    "every lane automated: the dampers down and up again, the bias sweeping, Q and decay moving",
    { har: 8, bia: 30, q: 50, dec: 70, mx: 55, gn: 3, dmpOn: true },
    ALL,
    {
      dmp: [{ s: 0.25, v: 0 }, { s: 0.6, v: 1 }, { s: 0.83, v: 0 }, { s: 1.3, v: 1 }],
      bia: [{ s: 0.1, v: 0.2 }, { s: 0.9, v: 0.8 }, { s: 1.4, v: 0.5 }],
      q: [{ s: 0, v: 0.9 }, { s: 0.7, v: 0.1 }, { s: 0.7, v: 0.6 }],
      dec: [{ s: 0.3, v: 0.3 }, { s: 1.2, v: 0.95 }],
    },
  ],
];

describe("Bloom against the Loom B artifact", () => {
  for (const fs of [44_100, 48_000]) {
    for (const stereo of [false, true]) {
      for (const [name, v, on, lanes] of CASES) {
        it(`${name}, ${stereo ? "stereo" : "mono"} at ${fs / 1000} kHz: the same resonance and blend`, async () => {
          const l = plucks(fs, 11, 1);
          const chs = stereo ? [l, plucks(fs, 29, 1.004)] : [l];
          // Lane points sit on whole samples; the artifact reads them in milliseconds of its clock.
          const at = (sec: number) => Math.round(sec * fs);
          const cb = Math.round(fs * 0.002);
          const drifts = (cb * 1000) / fs !== 2;
          const automated = Object.values(lanes).some((l) => l.length > 0);
          const ours = (k: keyof Lanes): BloomLoomPoint[] => (lanes[k] ?? []).map((q) => ({ at: at(q.s), v: q.v }));
          const theirs = Object.fromEntries((["dmp", "bia", "q", "dec"] as const).map((k) => [k, (lanes[k] ?? []).map((q) => ({ t: drifts ? (2 * at(q.s)) / cb : (at(q.s) * 1000) / fs, v: q.v }))]));
          // To the sample, except where the line between two points is reached two ways.
          const near = drifts && automated ? 1e-6 : 0;
          const ref = await artifactBloom(chs.map((c) => c.slice()), fs, v, on, theirs);
          expect(ref).not.toBeNull();
          // There is a resonance to compare.
          expect(ref!.wet.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeGreaterThan(1e-3);
          // The export scales a blend over 0.99 down; these signals stay under it.
          expect(Math.max(...ref!.mixed.map((c) => c.reduce((m, x) => Math.max(m, Math.abs(x)), 0)))).toBeLessThanOrEqual(0.99);
          const p: BloomLoomParams = {
            harmonics: v.har, bias: v.bia, q: v.q, decay: v.dec, dampers: v.dmpOn, wet: v.mx / 100, gainDb: v.gn,
            strings: on.join(""),
            lanes: { dampers: ours("dmp"), bias: ours("bia"), q: ours("q"), decay: ours("dec") },
          };
          const n = l.length;
          const total = n + engine.bloomLoomTail(p, fs);
          expect(total).toBeGreaterThan(n);
          const ins = chs.map((c) => engine.load(c));
          const outs = chs.map(() => engine.alloc(total));
          const wet = engine.alloc(total);
          try {
            const st = engine.bloomLoomRender(ins, fs, p, outs, wet);
            expect(st.strings).toBe(on.reduce((a, b) => a + b, 0));
            expect(st.resonators).toBeGreaterThan(0);
            // The blend, sample for sample, on every channel.
            outs.forEach((o, c) => {
              const got = engine.read(o);
              const want = ref!.mixed[c]!;
              let worst = 0;
              for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(got[i]! - want[i]!));
              expect(worst).toBeLessThanOrEqual(near);
            });
            // The resonance alone: at 0 dB it is the artifact's own buffer.
            const w = engine.read(wet);
            if (v.gn === 0) {
              let worst = 0;
              for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(w[i]! - ref!.wet[i]!));
              expect(worst).toBeLessThanOrEqual(near);
            }
            // After the clip only the ring plays, falling.
            const head = w.subarray(n, n + Math.round(0.05 * fs)).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
            const end = w.subarray(total - Math.round(0.05 * fs)).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
            expect(end).toBeLessThanOrEqual(head);
          } finally {
            for (const b of [...ins, ...outs, wet]) engine.free(b);
          }
        }, 60_000);
      }
    }
  }
});
