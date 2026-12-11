// The Noise editor makes what the owner's Spectrogram Noise Editor artifact makes (owner's notes,
// 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
// interface"). The artifact's own DSP, unchanged in noise-artifact.mjs, against the engine's, at
// the artifact's 48 kHz and its final render (8192-point windows, hop 512): the processed audio,
// the figures its tiles show (the noise inside the samples, the model's frames and cover, the
// overall level), the model it draws in the spectrum strip, the peak its "Removed noise" make-up
// is taken from, and its three spectrograms; over the whole file, a treat area that misses the
// samples, one that meets them in a band (hum and rumble), the whine band with two samples and
// every setting moved, a sample that covers only some pitches, and mono.
//
// The artifact keeps its sampled powers, its pitch masks and its per-frame mask in 32 bits; the
// engine keeps them in 64, as it always has (a change would alter projects' sound, which waits
// for a new engine version). So the audio is compared to one 32-bit step of the music's level,
// and the figures to a millionth of a dB.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { artifactNoise as NR, artifactParams, ARTIFACT_DEF, type ArtifactNoiseArea, type ArtifactNoiseSettings } from "./noise-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = 48_000;
const DUR = 5;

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

/** Five seconds recorded in a noisy room, as the artifact's demo is: hiss, a 50 Hz hum with its
 *  third harmonic, rumble and a 15.7 kHz whine all through, and music from 1.6 s to 3.8 s. */
function room(seed: number): { L: Float32Array; R: Float32Array } {
  const n = DUR * FS;
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(seed);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const hiss = () => (r() * 2 - 1) * 0.004;
    lp += 0.002 * (r() * 2 - 1 - lp);
    const hum = 0.01 * Math.sin(2 * Math.PI * 50 * t) + 0.004 * Math.sin(2 * Math.PI * 150 * t + 0.3);
    const whine = 0.002 * Math.sin(2 * Math.PI * 15_700 * t);
    const on = t > 1.6 && t < DUR - 1.2 ? Math.min(1, (t - 1.6) * 8, (DUR - 1.2 - t) * 8) : 0;
    const music = on * (0.12 * Math.sin(2 * Math.PI * 220 * t) + 0.06 * Math.sin(2 * Math.PI * 330 * t + 1) + 0.03 * Math.sin(2 * Math.PI * 1_760 * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * t)));
    L[i] = music + hum + whine + hiss() + 0.3 * lp;
    R[i] = 0.8 * music + hum + whine * 0.7 + hiss() + 0.3 * lp;
  }
  return { L, R };
}

type Case = [string, ArtifactNoiseArea[], Partial<ArtifactNoiseSettings>];
const FULL = [20, 22_000] as const;
const CASES: Case[] = [
  ["the whole file", [{ kind: "noise", t0: 0.1, t1: 1.1, f0: FULL[0], f1: FULL[1] }], {}],
  ["a treat area that misses the sample", [{ kind: "noise", t0: 0.1, t1: 1.1, f0: FULL[0], f1: FULL[1] }, { kind: "apply", t0: 2.4, t1: 3.6, f0: FULL[0], f1: FULL[1] }], {}],
  ["hum and rumble", [{ kind: "noise", t0: 0.1, t1: 1.1, f0: 20, f1: 600 }, { kind: "apply", t0: 0, t1: DUR, f0: 20, f1: 600 }], {}],
  ["the whine, two samples, every setting moved", [{ kind: "noise", t0: 0.2, t1: 1.3, f0: FULL[0], f1: FULL[1] }, { kind: "noise", t0: 4.0, t1: 4.9, f0: FULL[0], f1: FULL[1] }, { kind: "apply", t0: 0, t1: DUR, f0: 14_800, f1: 16_700 }], { linked: false, extend: 0, reduction: 40, sens: 3, tau: 60, ftime: 120, fpitch: 2 }],
  ["a sample over some pitches, extended", [{ kind: "noise", t0: 0.1, t1: 1.1, f0: 200, f1: 3_000 }], { reduction: 12, sens: -2 }],
];

const bytesApart = (a: Uint8Array, b: Uint8Array) => {
  let most = 0, off = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    most = Math.max(most, d);
    if (d) off++;
  }
  return { most, off };
};

function ours(S: ArtifactNoiseSettings, regs: ArtifactNoiseArea[], L: Float32Array, R: Float32Array | null) {
  const ins = R ? [engine.load(L), engine.load(R)] : [engine.load(L)];
  const out = ins.map(() => engine.alloc(L.length));
  try {
    // Areas in whole samples (the regions here start and end on whole samples).
    const areas = regs.map((a) => ({ noise: a.kind === "noise", from: Math.round(a.t0 * FS), to: Math.round(a.t1 * FS), low: a.f0, high: a.f1 }));
    const st = engine.noiseRender(ins, FS, areas, { reductionDb: S.reduction, sensitivityDb: S.sens, smoothingMs: S.tau, linked: S.linked, extend: S.extend, edgeMs: S.ftime, edgeSt: S.fpitch }, out, { rows: NR.ROWS, fmin: NR.FMIN, fmax: NR.FMAX });
    const pics = engine.noisePictures(ins, out, FS, NR.COLS, NR.ROWS, NR.FMIN, NR.FMAX);
    return { yL: engine.read(out[0]!), yR: engine.read(out[out.length - 1]!), st, pics };
  } finally {
    for (const b of [...ins, ...out]) engine.free(b);
  }
}

describe("the Noise editor after the Spectrogram Noise Editor artifact", () => {
  const { L, R } = room(3);
  const cases: [string, ArtifactNoiseArea[], Partial<ArtifactNoiseSettings>, boolean][] = [...CASES.map(([a, b, c]) => [a, b, c, false] as [string, ArtifactNoiseArea[], Partial<ArtifactNoiseSettings>, boolean]), ["mono, the whole file", CASES[0]![1], {}, true]];
  for (const [name, regs, over, mono] of cases) {
    it(`renders, measures, models and draws as the artifact: ${name}`, () => {
      const S = { ...ARTIFACT_DEF, ...over };
      const P = artifactParams("final", S, regs.some((a) => a.kind === "apply"));
      const xR = mono ? L : R;
      const a = NR.job({ kind: "render", regions: regs, params: P }, { "x:L": L, "x:R": xR });
      const o = ours(S, regs, L, mono ? null : R);
      // The audio, within one 32-bit step of the music.
      let d = 0, pk = 0, off = 0, change = 0, rem = 0;
      for (let i = 0; i < L.length; i++) {
        const e = Math.max(Math.abs(o.yL[i]! - a.yL[i]!), Math.abs(o.yR[i]! - a.yR[i]!));
        if (e > 0) off++;
        d = Math.max(d, e);
        pk = Math.max(pk, Math.abs(L[i]!), Math.abs(xR[i]!));
        change = Math.max(change, Math.abs(a.yL[i]! - L[i]!));
        rem = Math.max(rem, Math.abs(L[i]! - a.yL[i]!), Math.abs(xR[i]! - a.yR[i]!));
      }
      expect(change).toBeGreaterThan(1e-3);
      expect(d).toBeLessThanOrEqual(2 ** -24 * 2 * Math.max(pk, 0.25));
      expect(off).toBeLessThan(L.length / 10);
      // The tiles.
      if (a.noiseRed === null || a.noiseRed === undefined) expect(o.st.noiseDb).toBeNull();
      else expect(o.st.noiseDb!).toBeCloseTo(a.noiseRed, 6);
      expect(o.st.levelDb).toBeCloseTo(a.lvl, 6);
      expect(o.st.frames).toBe(a.model!.neff);
      expect(o.st.cover).toBe(a.model!.cover);
      expect(o.st.removedPeak).toBeCloseTo(rem, 7);
      // The model in the strip: measured and reached on the same rows, the level to 1e-4 dB.
      const m = o.st.model!;
      expect([...m.meas]).toEqual([...a.model!.meas]);
      expect([...m.cover]).toEqual([...a.model!.cv]);
      for (let r = 0; r < NR.ROWS; r++) if (a.model!.cv[r]) expect(Math.abs(m.val[r]! - a.model!.val[r]!)).toBeLessThan(1e-4);
      // The three spectrograms: the original, the processed and what was taken out.
      const orig = bytesApart(o.pics.x, NR.specDisplay(L, xR, null, null, NR.COLS, NR.ROWS, NR.NDISP, NR.FMIN, NR.FMAX));
      expect(orig).toEqual({ most: 0, off: 0 });
      for (const [mine, theirs] of [[o.pics.y, a.specY], [o.pics.r, a.specR]] as const) {
        const b = bytesApart(mine, theirs);
        expect(b.most).toBeLessThanOrEqual(1);
        expect(b.off).toBeLessThan(mine.length / 1000);
      }
    }, 120_000);
  }

  it("takes the artifact's defaults and its final render's window", () => {
    expect(ARTIFACT_DEF).toEqual({ reduction: 24, sens: 0, tau: 150, linked: true, ftime: 40, fpitch: 0.5, extend: 1 });
    expect(artifactParams("final", ARTIFACT_DEF, false)).toMatchObject({ N: 8192, hop: 512, scope: "whole", minFrames: 3, tsnr: true, smoothF: false });
  });
});
