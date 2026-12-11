// The Spectral Attenuator makes what the owner's High-End Tamer artifact makes (owner's notes,
// 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
// interface"). The artifact's own DSP, unchanged in tamer-artifact.mjs, against the engine's, at
// the artifact's 48 kHz: the processed audio, the cut picture, the markers, the spectrum pictures
// and the figures its tiles show, in Print and Live, Linked and Independent, over the three
// Sensitivities and Sharpnesses.
//
// The artifact pads a file by mirroring it over and over; the engine mirrors once and is silent
// beyond, which is the same for any clip longer than the window (these are 4 s). Both run the
// same arithmetic in 64 bits with 32-bit tables; JavaScript's Math and the engine's libm may
// round a last bit apart, so the audio is compared to 1e-5 of its peak and a picture's byte to
// one step.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { SPECTRAL_DEFAULTS, SPECTRAL_SENSITIVITY, SPECTRAL_SHARPNESS, type SpectralModule } from "@md/project";
import { SPECTRAL_COLS, spectralParams } from "@md/graph";
import { artifactParams, artifactTamer as TM } from "./tamer-artifact.mjs";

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

/** A peaking filter run in place (the artifact's `biquad('peak')` and `biquadRun`). */
function peak(x: Float32Array, fc: number, q: number, gdb: number): void {
  const w = (2 * Math.PI * fc) / FS, cw = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gdb / 40), a0 = 1 + al / A;
  const c = [(1 + al * A) / a0, (-2 * cw) / a0, (1 - al * A) / a0, (-2 * cw) / a0, (1 - al / A) / a0];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!, y = c[0]! * xi + c[1]! * x1 + c[2]! * x2 - c[3]! * y1 - c[4]! * y2;
    x2 = x1;
    x1 = xi;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}

/** Four seconds of a bright stereo mix with the artifact's three grating resonances (3.15, 6.3
 *  and 9.3 kHz) and short bursts of sibilance: noise with a gentle tilt, a sawtooth chord and
 *  plucks, wider on the right. */
function harshMix(seed: number): { L: Float32Array; R: Float32Array } {
  const n = 4 * FS;
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(seed);
  let lpL = 0, lpR = 0;
  const chord = [220, 277.18, 329.63];
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    lpL += 0.2 * (r() * 2 - 1 - lpL);
    lpR += 0.2 * (r() * 2 - 1 - lpR);
    let saw = 0;
    for (const f of chord) saw += 2 * ((f * t) % 1) - 1;
    const pluck = Math.exp(-((t * 2) % 1) * 9) * Math.sin(2 * Math.PI * 1_200 * t);
    L[i] = 0.25 * lpL + 0.05 * saw + 0.1 * pluck;
    R[i] = 0.25 * lpR + 0.05 * saw * 0.8 + 0.12 * pluck;
  }
  for (const at of [0.4, 1.3, 2.2, 3.1]) {
    const i0 = Math.round(at * FS);
    for (let i = 0; i < 0.12 * FS; i++) {
      const v = (r() * 2 - 1) * Math.min(1, i / 300) * Math.exp(-i / (0.04 * FS)) * 0.2;
      L[i0 + i] = L[i0 + i]! + v;
      R[i0 + i] = R[i0 + i]! + v * 0.7;
    }
  }
  for (const [f, g, q] of [[3_150, 14, 14], [6_300, 13, 18], [9_300, 12, 22]] as const) {
    peak(L, f, q, g);
    peak(R, f, q, g);
  }
  let e = 0, pk = 0;
  for (let i = 0; i < n; i++) {
    e += L[i]! * L[i]! + R[i]! * R[i]!;
    pk = Math.max(pk, Math.abs(L[i]!), Math.abs(R[i]!));
  }
  const g = Math.min(10 ** (-20 / 20) / Math.sqrt(e / (2 * n)), 10 ** (-1.5 / 20) / pk);
  for (let i = 0; i < n; i++) {
    L[i] = L[i]! * g;
    R[i] = R[i]! * g;
  }
  return { L, R };
}

/** The artifact's state for a module's settings. */
function stateOf(m: SpectralModule) {
  return { depth: m.depth * 100, sens: SPECTRAL_SENSITIVITY.findIndex((x) => x.id === m.sensitivity), speed: m.speed * 100, sharp: m.sharpness, lo: m.lo, hi: m.hi, linked: m.stereo === "coupled", print: m.tamer?.mode !== "live" };
}

function ours(m: SpectralModule, L: Float32Array, R: Float32Array) {
  const ins = [engine.load(L), engine.load(R)];
  const out = [engine.alloc(L.length), engine.alloc(L.length)];
  try {
    const st = engine.spectralRender(ins, FS, spectralParams(m), out, SPECTRAL_COLS);
    return { yL: engine.read(out[0]!), yR: engine.read(out[1]!), st };
  } finally {
    for (const b of [...ins, ...out]) engine.free(b);
  }
}

const maxDiff = (a: Float32Array, b: Float32Array) => {
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
  return d;
};
const bytesApart = (a: Uint8Array, b: Uint8Array) => {
  let most = 0, off = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    most = Math.max(most, d);
    if (d) off++;
  }
  return { most, off };
};

const base: SpectralModule = { id: "s", kind: "spectral", bypass: false, ...SPECTRAL_DEFAULTS };
/** The same settings from before the artifact: version one. */
const { tamer: _t, ...one } = base;
const CASES: [string, SpectralModule][] = [
  ["the artifact's start: Print, Medium, Linked", base],
  ["Live, High, Quick, Narrow, Independent, 1.5 to 12 kHz", { ...base, depth: 1, sensitivity: "high", speed: 0.9, sharpness: SPECTRAL_SHARPNESS[2].octaves, lo: 1_500, hi: 12_000, stereo: "independent", tamer: { mode: "live" } }],
  ["Print, Low, Smooth, Broad, Independent, 3 to 20 kHz", { ...base, depth: 0.8, sensitivity: "low", speed: 0, sharpness: SPECTRAL_SHARPNESS[0].octaves, lo: 3_000, hi: 20_000, stereo: "independent" }],
  ["Live, Medium, Linked, depth 35", { ...base, depth: 0.35, speed: 0.3, tamer: { mode: "live" } }],
];

describe("the Spectral Attenuator after the High-End Tamer artifact", () => {
  it("takes the artifact's thresholds and windows", () => {
    for (const [i, s] of SPECTRAL_SENSITIVITY.entries()) expect(spectralParams({ ...base, sensitivity: s.id }).thresholdDb).toBe(TM.thrOf(i / 2));
    // Version one keeps its own.
    expect(spectralParams({ ...one, sensitivity: "medium" })).toMatchObject({ thresholdDb: 6.3, version: "one" });
    expect(spectralParams({ ...base, tamer: { mode: "live" } }).version).toBe("live");
    // The trim is heard on top of Match level, not rendered.
    expect(spectralParams({ ...base, trimDb: -3 }).trimDb).toBe(0);
    expect(spectralParams({ ...one, trimDb: -3 }).trimDb).toBe(-3);
  });

  const mix = harshMix(7);
  for (const [name, m] of CASES) {
    it(`renders, cuts, marks and draws as the artifact: ${name}`, () => {
      const { L, R } = mix;
      const P = artifactParams(stateOf(m));
      const a = TM.render(L, R, P);
      const o = ours(m, L, R);
      let pk = 0;
      for (const x of [L, R]) for (const v of x) pk = Math.max(pk, Math.abs(v));
      // The audio.
      const dl = maxDiff(o.yL, a.yL), dr = maxDiff(o.yR, a.yR);
      expect(Math.max(dl, dr)).toBeLessThan(1e-5 * pk);
      expect(maxDiff(o.yL, L)).toBeGreaterThan(1e-3 * pk);
      // The tiles' figures (the artifact's job).
      let peakCut = 0, sum = 0, cnt = 0;
      for (const cut of a.CUT)
        for (const v of cut) {
          if (v > peakCut) peakCut = v;
          if (v > 0.02) {
            sum += v;
            cnt++;
          }
        }
      expect(o.st.peakDb).toBeCloseTo(peakCut, 4);
      expect(o.st.meanDb).toBeCloseTo(cnt ? sum / cnt : 0, 4);
      let ex = 0, ey = 0, rem = 0;
      for (let i = 0; i < L.length; i++) {
        ex += L[i]! * L[i]! + R[i]! * R[i]!;
        ey += a.yL[i]! * a.yL[i]! + a.yR[i]! * a.yR[i]!;
        rem = Math.max(rem, Math.abs(L[i]! - a.yL[i]!), Math.abs(R[i]! - a.yR[i]!));
      }
      expect(o.st.levelDb).toBeCloseTo(10 * Math.log10((ey + 1e-20) / (ex + 1e-20)), 5);
      expect(Math.abs(o.st.removedPeak - rem)).toBeLessThan(1e-5 * pk);
      // The markers.
      const mk = TM.markers(a);
      expect(mk.length).toBeGreaterThan(0);
      expect(o.st.marks.length).toBe(mk.length);
      for (const [k, x] of mk.entries()) {
        expect(Math.abs(Math.log2(o.st.marks[k]!.hz / x.f))).toBeLessThan(1e-4);
        expect(o.st.marks[k]!.db).toBeCloseTo(x.db, 4);
      }
      // The pictures: the cut, and the spectrum in and out.
      expect(o.st.cols).toBe(TM.COLS);
      const cut = bytesApart(o.st.cut, TM.cutDisplay(a, L.length));
      expect(cut.most).toBeLessThanOrEqual(1);
      expect(cut.off).toBeLessThan(o.st.cut.length / 1000);
      const sin = bytesApart(o.st.specIn, TM.specDisplay(L, R, null, null));
      expect(sin.most).toBeLessThanOrEqual(1);
      expect(sin.off).toBeLessThan(o.st.specIn.length / 1000);
      const sout = bytesApart(o.st.specOut, TM.specDisplay(a.yL, a.yR, null, null));
      expect(sout.most).toBeLessThanOrEqual(1);
      expect(sout.off).toBeLessThan(o.st.specOut.length / 1000);
    }, 120_000);
  }
});
