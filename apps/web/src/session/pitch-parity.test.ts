// Pitch renders what the pitch graph artifact renders (owner's notes, 2026-12-10: "Revise this in
// close match with the context artifact «Pitch»"; "All FX should closely match their corresponding
// artifacts both in processing and interface"). The artifact's own analysis and harmonic engine,
// unchanged in pitch-graph-artifact.mjs, against the engine's, on the same takes and the same drawn
// curves: the same pitch trace and smoothed pitch (bit for bit) and the same samples (measured
// −226 to −238 dB apart in mono), at 44.1 and 48 kHz, with formants kept and following. In stereo
// the engine reads its harmonic gate from the mono sum where the artifact reads the left channel.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type PitchNode } from "@md/engine-wasm";
import { artifactPitch } from "./pitch-graph-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** A sung-like line: notes off pitch with vibrato, ten harmonics, a breath of noise between them. */
function voice(fs: number, seed: number): Float32Array {
  const n = Math.round(2.4 * fs);
  const x = new Float32Array(n);
  let s = seed;
  const notes: [number, number, number, number][] = [[0.2, 1.1, 220, 30], [1.35, 2.2, 261.6256, -20]];
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const note = notes.find(([a, b]) => t >= a && t < b);
    if (note) {
      const [a, b, hz, cents] = note;
      const f = hz * 2 ** ((cents + 18 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200);
      ph += (2 * Math.PI * f) / fs;
      let v = 0;
      for (let k = 1; k <= 10; k++) v += Math.sin(ph * k) / k;
      const e = Math.min(1, (t - a) / 0.03, (b - t) / 0.03);
      x[i] = 0.2 * v * e;
    } else {
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      x[i] = ((s >>> 8) / 16_777_216 - 0.5) * 0.01;
    }
  }
  return x;
}

/** Two curves in the artifact's terms: seconds and MIDI notes. */
const CURVES = [
  [{ t: 0.3, m: 57.3 }, { t: 0.6, m: 57.0 }, { t: 1.0, m: 57.05 }],
  [{ t: 1.45, m: 59.8 }, { t: 1.8, m: 60.4 }, { t: 2.1, m: 59.95 }],
];

/** The same curves for the engine: nodes at whole samples (the recipe's), so both get those times. */
function curvesAt(fs: number): { theirs: { n: { t: number; m: number }[] }[]; ours: PitchNode[][] } {
  const ours = CURVES.map((c) => c.map((nd) => ({ at: Math.round(nd.t * fs), m: nd.m })));
  return { theirs: ours.map((c) => ({ n: c.map((nd) => ({ t: nd.at / fs, m: nd.m })) })), ours };
}

function dbOf(a: Float32Array, b: Float32Array): number {
  let e = 0;
  let r = 0;
  for (let i = 0; i < a.length; i++) {
    e += (a[i]! - b[i]!) ** 2;
    r += b[i]! ** 2;
  }
  return e === 0 ? -Infinity : 10 * Math.log10(e / r);
}

async function both(chs: Float32Array[], fs: number, formant: number) {
  const { theirs, ours } = curvesAt(fs);
  const art = await artifactPitch(chs.map((c) => Float32Array.from(c)), fs, theirs, formant * 100);
  const bufs = chs.map((c) => {
    const b = engine.alloc(c.length);
    engine.write(b, c);
    return b;
  });
  try {
    const st = engine.pitchRender(bufs, fs, { strength: 1, natural: 0, auto: "none", method: "harmonic", formant }, [], [], ours);
    return { art, st, out: bufs.map((b) => engine.read(b)) };
  } finally {
    bufs.forEach((b) => engine.free(b));
  }
}

describe("Pitch against the pitch graph artifact", () => {
  for (const fs of [44_100, 48_000]) {
    it(`reads the same pitch and renders the same samples at ${fs} Hz, mono`, async () => {
      const x = voice(fs, 3);
      const { art, st, out } = await both([x], fs, 0);
      // The analysis: the same frames, voiced in the same places, within a hundredth of a cent.
      expect(st.raw.length).toBe(art.P.length);
      let worst = 0;
      for (let i = 0; i < art.P.length; i++) {
        expect(Number.isNaN(st.raw[i]!)).toBe(Number.isNaN(art.P[i]!));
        expect(Number.isNaN(st.smooth[i]!)).toBe(Number.isNaN(art.B[i]!));
        if (!Number.isNaN(art.P[i]!)) worst = Math.max(worst, Math.abs(st.raw[i]! - art.P[i]!));
      }
      expect(worst).toBeLessThan(1e-4);
      // The render: the artifact moved the notes, and the engine moved them the same way.
      expect(art.out).not.toBeNull();
      expect(dbOf(art.out![0]!, x)).toBeGreaterThan(-40);
      expect(dbOf(out[0]!, art.out![0]!)).toBeLessThan(-150);
    });
  }

  it("renders the same samples in stereo, with formants following, at 48 kHz", async () => {
    // The artifact eases its correction where the sound is not harmonic by reading the left
    // channel; the engine reads the mono sum (docs/spec/gaps.md). With the voice the same shape on
    // both sides they agree, to the rounding of the sum.
    const fs = 48_000;
    const l = voice(fs, 5);
    const r = l.map((v) => 0.6 * v);
    const { art, out } = await both([l, r], fs, 0.6);
    expect(art.out).not.toBeNull();
    expect(dbOf(out[0]!, art.out![0]!)).toBeLessThan(-150);
    expect(dbOf(out[1]!, art.out![1]!)).toBeLessThan(-150);
  });

  it("leaves a take with no curve exactly as it was, as the artifact does", async () => {
    const fs = 44_100;
    const x = voice(fs, 9);
    const b = engine.alloc(x.length);
    engine.write(b, x);
    try {
      engine.pitchRender([b], fs, { strength: 1, natural: 0, auto: "none", method: "harmonic", formant: 0 }, [], [], []);
      expect(engine.read(b)).toEqual(x);
    } finally {
      engine.free(b);
    }
    const art = await artifactPitch([Float32Array.from(x)], fs, [], 0);
    expect(art.out).toBeNull();
  });
});
