// Reverb makes what the owner's Quad Reverb artifact makes (owner's notes, 2026-12-10: "All FX
// should closely match their corresponding artifacts both in processing and interface"). The
// artifact's own engines, negotiation, render pipeline and remix, unchanged in
// reverb-artifact.mjs, against the engine's Reverb, at 44.1 and 48 kHz.
//
// The artifact plays a loop: its reverb wraps round from the loop's end into its start, a
// negative pre-delay wraps the other way, and Clarity reads the loop's levels round its end.
// Reverb plays a clip: before and after it there is silence and what would land before it is
// cut. So the sources here sit in silence, long enough after them for the whole tail, and nothing
// wraps. The artifact keeps its signals in 32 bits and Reverb in 64 (engine rule 5); its
// frequency territory is a gain on the whole loop's spectrum and Reverb's a filter around each
// response. On these sources they agree to the rounding of the artifact's arithmetic. Clarity
// works in 96-sample blocks in the artifact, which is 2 ms at its 48 kHz; Reverb's blocks are
// 2 ms at every rate, so Clarity is compared at 48 kHz.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { impulseSourceId, QUAD_REVERB_BASE, QUAD_REVERB_DEFAULTS, REVERB_PRESETS, quadReverbPreset, type QuadReverb } from "@md/project";
import { prepareQuadReverb, quadReverbParams, type SourceAudio } from "@md/graph";
import { artifactReverb } from "./reverb-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Plucked tones and two clicks in silence: `pre` seconds before, 0.8 s of notes, then `pad`. */
function phrase(fs: number, pre: number, pad: number, seed: number, detune: number): Float32Array {
  const n = Math.round((pre + 0.8 + pad) * fs);
  const x = new Float32Array(n);
  let s = seed;
  const notes: [number, number][] = [[0, 196], [0.18, 247], [0.36, 294], [0.54, 392]];
  for (const [at, hz] of notes) {
    const i0 = Math.round((pre + at) * fs);
    const len = Math.round(0.24 * fs);
    for (let i = 0; i < len; i++) {
      const t = i / fs;
      const env = Math.min(1, t / 0.003) * Math.exp(-t * 9) * Math.min(1, (0.24 - t) / 0.01);
      let v = 0;
      for (let k = 1; k <= 8; k++) v += (0.14 / k) * Math.sin(2 * Math.PI * hz * detune * k * t + k);
      x[i0 + i] = v * env;
    }
  }
  for (const at of [0.12, 0.7]) {
    const i0 = Math.round((pre + at) * fs);
    for (let i = 0; i < 40; i++) {
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      x[i0 + i] = x[i0 + i]! + ((s >>> 8) / 16_777_216 - 0.5) * 0.6 * Math.exp(-i / 8);
    }
  }
  return x;
}

/** A seeded impulse response, 1.2 s of decaying noise with a darker right side. */
function impulse(fs: number): { L: Float32Array; R: Float32Array } {
  const n = Math.round(1.2 * fs);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = 77;
  let lp = 0;
  for (let i = 0; i < n; i++) {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const v = ((s >>> 8) / 16_777_216 - 0.5) * Math.exp(-i / (0.25 * fs));
    lp += 0.3 * (v - lp);
    L[i] = v;
    R[i] = lp * 2;
  }
  return { L, R };
}

/** The same settings in the artifact's names, its Match off (Match is the Effects card's). */
function artifactState(q: QuadReverb): Record<string, unknown> {
  const bit = (b: boolean) => (b ? 1 : 0);
  return {
    room: { ...q.room },
    hall: { T: q.hall.decayS, density: q.hall.density, motion: q.hall.motion, low: q.hall.low, high: q.hall.high, build: q.hall.buildMs },
    plate: { mode: q.plate.spring ? "spring" : "plate", T: q.plate.decayS, tone: q.plate.tone, splash: q.plate.splash, colour: q.plate.colour, dx: q.plate.dx, dy: q.plate.dy, px: q.plate.px, py: q.plate.py },
    space: { lib: q.space.lib, trimS: q.space.trimStart, trimE: q.space.trimEnd, env: [...q.space.env], stretch: q.space.stretch, pitch: q.space.pitch, tone: q.space.tone, swell: q.space.swell },
    bal: { ...q.bal },
    trim: [...q.trim],
    mute: q.mute.map(bit),
    solo: q.solo.map(bit),
    order: [...q.order],
    age: q.age.map((n) => [...n]),
    freq: q.freq.map((n) => [...n]),
    macro: { size: q.size, tone: q.tone },
    neg: { carve: q.neg.carve, align: bit(q.neg.align), clar: q.neg.clarity, hold: q.neg.holdMs, hp: q.neg.hp, lp: q.neg.lp, width: q.neg.width, pre: q.neg.preMs, mix: q.neg.mix, match: 0 },
  };
}

function ours(L: Float32Array, R: Float32Array, fs: number, q: QuadReverb, file?: { L: Float32Array; R: Float32Array }) {
  const bufs = file ? [engine.load(file.L), engine.load(file.R)] : [];
  const sources = new Map<string, SourceAudio>(file ? [[impulseSourceId("file"), { channels: bufs }]] : []);
  const p = quadReverbParams(q);
  const ins = [engine.load(L), engine.load(R)] as const;
  try {
    const h = prepareQuadReverb(engine, q, fs, sources);
    const n = L.length;
    const total = n + engine.reverbQuadTail(h, p);
    const out = [engine.alloc(total), engine.alloc(total)] as const;
    const wet = [engine.alloc(total), engine.alloc(total)] as const;
    try {
      engine.reverbQuadRender(h, p, ins[0], ins[1], out[0], out[1], wet);
      return { out: [engine.read(out[0]), engine.read(out[1])], wet: [engine.read(wet[0]), engine.read(wet[1])], n, total, report: engine.reverbQuadReport(h) };
    } finally {
      for (const b of [...out, ...wet]) engine.free(b);
    }
  } finally {
    for (const b of [...ins, ...bufs]) engine.free(b);
  }
}

/** Samples the reverb adds after a clip at these settings. */
function tailOf(fs: number, q: QuadReverb, file?: { L: Float32Array; R: Float32Array }): number {
  const bufs = file ? [engine.load(file.L), engine.load(file.R)] : [];
  try {
    const sources = new Map<string, SourceAudio>(file ? [[impulseSourceId("file"), { channels: bufs }]] : []);
    return engine.reverbQuadTail(prepareQuadReverb(engine, q, fs, sources), quadReverbParams(q));
  } finally {
    for (const b of bufs) engine.free(b);
  }
}

const peak = (x: Float32Array, n = x.length) => {
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i]!));
  return m;
};

/** The largest difference over the artifact's samples, both sides, against its louder side's peak. */
function worst(got: readonly Float32Array[], want: readonly Float32Array[]): number {
  let w = 0;
  want.forEach((x, c) => {
    for (let i = 0; i < x.length; i++) w = Math.max(w, Math.abs(got[c]![i]! - x[i]!));
  });
  return w / Math.max(1e-12, ...want.map((x) => peak(x)));
}

/** What sits past the clip, both sides, against the clip's peak. */
function after(got: readonly Float32Array[], n: number): number {
  let m = 0;
  for (const x of got) for (let i = n; i < x.length; i++) m = Math.max(m, Math.abs(x[i]!));
  return m / Math.max(1e-12, ...got.map((x) => peak(x, n)));
}

const preset = (name: string) => quadReverbPreset(QUAD_REVERB_BASE, REVERB_PRESETS.find((p) => p.name === name)!.set);
const alone = (e: number): QuadReverb => ({ ...QUAD_REVERB_DEFAULTS, solo: [e === 0, e === 1, e === 2, e === 3], neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: 1, carve: 0, clarity: 0 } });

const CASES: [string, QuadReverb, boolean?][] = [
  ["the artifact's start, Warm hall", QUAD_REVERB_DEFAULTS],
  ["Small booth", preset("Small booth")],
  ["Steel plate", preset("Steel plate")],
  ["Cathedral", preset("Cathedral")],
  ["Cinematic swell, a swell ahead of the note", preset("Cinematic swell")],
  ["the Room alone", alone(0)],
  ["the Hall alone", alone(1)],
  ["the Plate alone", alone(2)],
  ["the Space alone, the stairwell", { ...alone(3), space: { ...QUAD_REVERB_DEFAULTS.space, lib: "stairwell" } }],
  [
    "a spring, reordered and aligned, trimmed, muted and narrow, with the macros, both territories and the cuts",
    {
      ...QUAD_REVERB_DEFAULTS,
      room: { ...QUAD_REVERB_DEFAULTS.room, size: 0.8, absorb: 20, spread: 90, sx: 0.1, sy: 0.9, lx: 0.5, ly: 0.2 },
      hall: { ...QUAD_REVERB_DEFAULTS.hall, decayS: 1.4, density: 0.3, motion: 0.9, low: 2, high: 0.3, buildMs: 120 },
      plate: { ...QUAD_REVERB_DEFAULTS.plate, spring: true, decayS: 1.1, tone: -0.6, splash: 0.8, colour: 0.9, dx: 0.8, dy: 0.1, px: 0.2, py: 0.9 },
      space: { ...QUAD_REVERB_DEFAULTS.space, lib: "tunnel", trimStart: 0.05, trimEnd: 0.7, env: [-6, 3, -12, 0], stretch: 0.7, pitch: 3.5, tone: 0.4 },
      bal: { x: 0.35, y: 0.7 },
      trim: [3, -6, 0, -2.5],
      mute: [false, false, false, false],
      order: [2, 0, 3, 1],
      age: [[0.7, 0.1, 0.1, 0.1], [0.3, 0.2, 0.3, 0.2], [0.1, 0.3, 0.3, 0.3], [0.1, 0.4, 0.1, 0.4], [0, 0.5, 0, 0.5], [0, 0.6, 0, 0.4]],
      freq: [[0.6, 0.2, 0.1, 0.1], [0.4, 0.2, 0.2, 0.2], [0.25, 0.25, 0.25, 0.25], [0.1, 0.3, 0.4, 0.2], [0.05, 0.25, 0.5, 0.2], [0, 0.2, 0.6, 0.2]],
      size: -0.4,
      tone: 0.5,
      neg: { carve: 0.8, align: true, clarity: 6, holdMs: 200, hp: 180, lp: 7000, width: 0.4, preMs: 45, mix: 0.6 },
    },
  ],
  ["one engine muted, the others wide and early", { ...QUAD_REVERB_DEFAULTS, mute: [false, true, false, false], bal: { x: 0.9, y: 0.1 }, size: 0.6, tone: -0.7, neg: { ...QUAD_REVERB_DEFAULTS.neg, width: 1.8, preMs: -30, mix: 0.75, clarity: 0 } }],
  ["a Space from an impulse response file, trimmed and shaped", { ...alone(3), space: { ...QUAD_REVERB_DEFAULTS.space, lib: "file", file: { name: "Noise.wav", fingerprint: "file" }, trimStart: 0.1, trimEnd: 0.9, env: [0, -3, -9, -18], stretch: 1.3, swell: 0.3 } }, true],
];

describe("Reverb against the Quad Reverb artifact", () => {
  for (const fs of [44_100, 48_000]) {
    for (const [name, q0, withFile] of CASES) {
      it(`${name} at ${fs / 1000} kHz: the same output`, async () => {
        // At 44.1 kHz the artifact's Clarity blocks are not 2 ms: compared at 48 kHz only.
        const q: QuadReverb = fs === 48_000 ? q0 : { ...q0, neg: { ...q0.neg, clarity: 0 } };
        const file = withFile ? impulse(fs) : undefined;
        // A swell puts up to 2.5 s of reversed response ahead of the note; before the clip that
        // is cut here and wraps round in the artifact's loop, so the notes start late enough.
        const pre = q.space.swell > 0.01 ? 3 : 1.2;
        const pad = tailOf(fs, q, file) / fs + 0.1;
        const L = phrase(fs, pre, pad, 11, 1);
        const R = phrase(fs, pre, pad, 29, 1.004);
        const ref = await artifactReverb(L.slice(), R.slice(), fs, artifactState(q), file && { L: file.L.slice(), R: file.R.slice() });
        const got = ours(L, R, fs, q, file);
        expect(Math.max(peak(ref.wet[0]), peak(ref.wet[1]))).toBeGreaterThan(1e-3);
        const w = [worst(got.out, ref.mix), worst(got.wet, ref.wet)];
        expect(w[0]).toBeLessThan(1e-5);
        expect(w[1]).toBeLessThan(1e-5);
        // The whole tail fits the silence after the notes: nothing more past the clip.
        expect(after(got.out, got.n)).toBeLessThan(1e-6);
        // What the window draws: how the engines agree and their energy over age. Agreement
        // looks 1 ms either way, 48 samples in the artifact and at 48 kHz, 44 at 44.1 kHz.
        if (fs === 48_000)
          for (let a = 0; a < 4; a++)
            for (let b = 0; b < 4; b++) {
              expect(got.report.rho[a]![b]!).toBeCloseTo(ref.agree.rho[a]![b]!, 4);
              expect(got.report.lag[a]![b]!).toBe(ref.agree.lag[a]![b]!);
              expect(got.report.pol[a]![b]!).toBe(ref.agree.pol[a]![b]!);
            }
        for (let e = 0; e < 4; e++) {
          const top = Math.max(...ref.impulse[e]!);
          ref.impulse[e]!.forEach((v, b) => expect(Math.abs(got.report.impulse[e]![b]! - v)).toBeLessThan(1e-4 * top + 1e-12));
        }
      }, 120_000);
    }
  }
});
