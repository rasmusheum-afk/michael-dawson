// Chorus makes what the owner's Quad Chorus artifact makes (owner's notes, 2026-12-10: "All FX
// should closely match their corresponding artifacts both in processing and interface"). The
// artifact's own modules, render pipeline and remix, unchanged in chorus-artifact.mjs, against the
// engine's Chorus, at 44.1 and 48 kHz.
//
// The artifact plays a loop: its reads wrap around, its LFOs and rotors turn a whole number of
// times in the loop, and its natural Doubler starts on the last gap's offset. Chorus plays a clip:
// before and after it there is silence, its LFOs and rotors turn on the timeline, and its first
// phrase has an offset of its own. So the sources here sit in silence (nothing wraps into them),
// LFO rates and rotor speeds turn whole cycles in the clip, and the Choir sings without vibrato
// (its rate is rounded to the loop in the artifact). Then the two agree to the rounding of their
// arithmetic. The territory filter (here a filter of 0.6 s and more, in the artifact the whole
// loop's spectrum) and the level lanes' blocks (2 ms here, 96 samples there, which at 44.1 kHz is
// 2.18 ms) differ by design; on these sources that stays under a hundred-thousandth too.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type ChorusQuadParams, type ChorusQuadStats } from "@md/engine-wasm";
import { CHORUS_BEAT_HOP } from "@md/engine-wasm";
import { CHORUS_QUAD_DEFAULTS, chorusNote, type ChorusQuad } from "@md/project";
import { artifactChorus } from "./chorus-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Sung-like phrases (harmonic tones under a vowel's slope, a little seeded breath) in silence:
 *  `pad` seconds before, phrases with gaps of 150 ms, and silence to `dur`. */
function phrases(fs: number, dur: number, pad: number, seed: number, detune: number): Float32Array {
  const n = Math.round(dur * fs);
  const x = new Float32Array(n);
  let s = seed;
  const notes: [number, number][] = [[pad, 220], [pad + 0.65, 262], [pad + 1.3, 330]];
  for (const [at, hz] of notes) {
    const i0 = Math.round(at * fs);
    const len = Math.round(0.5 * fs);
    for (let i = 0; i < len && i0 + i < n; i++) {
      const t = i / fs;
      const env = Math.min(1, t / 0.02, (0.5 - t) / 0.02);
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      let v = ((s >>> 8) / 16_777_216 - 0.5) * 0.004;
      for (let k = 1; k <= 12; k++) v += (0.12 / k) * Math.sin(2 * Math.PI * hz * detune * k * t + k);
      x[i0 + i] = v * env;
    }
  }
  return x;
}

/** One module alone, all wet, nothing after it: its stem is the output. */
function alone(m: number): Partial<ChorusQuadPatchish> {
  return { pow: [m === 0, m === 1, m === 2, m === 3], neg: { ...CHORUS_QUAD_DEFAULTS.neg, mix: 1, hp: 20, lp: 20_000 } };
}

type ChorusQuadPatchish = { -readonly [K in keyof ChorusQuad]: ChorusQuad[K] };

function state(over: Partial<ChorusQuadPatchish>): ChorusQuad {
  const d = CHORUS_QUAD_DEFAULTS;
  return {
    ...d,
    ...over,
    neg: { ...d.neg, ...over.neg },
    dbl: { ...d.dbl, ...over.dbl },
    cho: { ...d.cho, ...over.cho },
    chr: { ...d.chr, ...over.chr },
    les: { ...d.les, ...over.les },
  };
}

/** The same settings in the artifact's names. */
function artifactState(q: ChorusQuad): Record<string, unknown> {
  const bit = (b: boolean) => (b ? 1 : 0);
  return {
    pow: q.pow.map(bit), mute: q.mute.map(bit), solo: q.solo.map(bit), feed: q.feed.map(bit), trim: [...q.trim],
    bal: { ...q.bal }, freq: q.freq.map((n) => [...n]), lanes: q.lanes.map((l) => l.map((n) => ({ ...n }))), order: [0, 1, 2, 3],
    dbl: { ...q.dbl },
    cho: { ...q.cho, takes: [...q.cho.takes] },
    chr: { rate: q.chr.rate, depth: q.chr.depth, delay: q.chr.delay, voices: q.chr.voices, stereo: q.chr.stereo, char: q.chr.colour, fb: q.chr.feedback, sync: bit(q.chr.sync) },
    les: { segs: q.les.segs.map((g) => ({ ...g })), inertia: q.les.inertia, balance: q.les.balance, drive: q.les.drive, xover: q.les.xover, mics: q.les.mics.map((m) => ({ ...m })) },
    neg: { center: bit(q.neg.centre), separate: bit(q.neg.separate), monoSafe: q.neg.monoSafe, hp: q.neg.hp, lp: q.neg.lp, width: q.neg.width, mix: q.neg.mix, match: 1 },
  };
}

function ours(L: Float32Array, R: Float32Array, fs: number, q: ChorusQuad): { out: [Float32Array, Float32Array]; wet: [Float32Array, Float32Array]; st: ChorusQuadStats; n: number; total: number } {
  const n = L.length;
  // Synced, at the artifact's 100 bpm: the note it snaps to, and the straight grid's beats.
  const syncBeats = q.chr.sync ? chorusNote(q.chr.rate, 100).beats : 0;
  const p: ChorusQuadParams = { ...q, cho: { ...q.cho, seed: q.cho.takes[q.cho.take]! }, chr: { ...q.chr, syncBeats }, spanFrom: 0, spanLen: n };
  const total = n + engine.chorusQuadTail(fs, p);
  const beats = syncBeats ? Array.from({ length: Math.ceil(total / CHORUS_BEAT_HOP) + 2 }, (_, k) => (k * CHORUS_BEAT_HOP * 100) / 60 / fs) : [];
  const ins = [engine.load(L), engine.load(R)];
  const out = [engine.alloc(total), engine.alloc(total)] as const;
  const wet = [engine.alloc(total), engine.alloc(total)] as const;
  try {
    const st = engine.chorusQuadRender(ins, fs, 0, p, beats, out, wet);
    return { out: [engine.read(out[0]), engine.read(out[1])], wet: [engine.read(wet[0]), engine.read(wet[1])], st, n, total };
  } finally {
    for (const b of [...ins, ...out, ...wet]) engine.free(b);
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

// Rates and speeds that turn whole cycles in their clip: 0.7 Hz in 10 s (7), a Fast horn and drum
// in 10 s (67 and 57 turns), Chorus voices one cycle apart in 19.2 s. A Slow drum turns 6.7 times in
// 10 s, which the artifact would round to 7: speed changes and inertia are proved in the engine's
// own test (chorus_quad.rs).
const CASES: [string, number, ChorusQuad][] = [
  ["the Doubler on tape, aged", 3, state({ ...alone(0), dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, seed: 7 } })],
  ["the Doubler on tape at its widest, new", 3, state({ ...alone(0), dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, delay: -40, wow: 40, rate: 2, flutter: 12, age: 0, pan: -1, seed: 12_345 } })],
  ["the Doubler as a natural second take", 3, state({ ...alone(0), dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, mode: "natural", delay: 40, scatter: 60, slew: 120, age: 0.6, seed: 3 } })],
  ["the Choir at its defaults, no vibrato", 3, state({ ...alone(1), cho: { ...CHORUS_QUAD_DEFAULTS.cho, vib: 0 } })],
  ["the Choir at 9 voices, where formant shifts round on halves", 3, state({ ...alone(1), cho: { ...CHORUS_QUAD_DEFAULTS.cho, voices: 9, vib: 0, formant: 4, takes: [17], take: 0 } })],
  ["the Choir at 24 voices, the widest formants and air", 3, state({ ...alone(1), cho: { ...CHORUS_QUAD_DEFAULTS.cho, voices: 24, detune: 40, scatter: 60, vib: 0, formant: 6, width: 1, air: 6, takes: [91], take: 0 } })],
  ["the Chorus, one voice, 7 cycles in 10 s", 10, state({ ...alone(2), chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 0.7 } })],
  ["the Chorus, three voices a cycle apart, feedback, coloured", 19.2, state({ ...alone(2), chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 3, rate: 0.625, depth: 8, delay: 30, colour: 0.8, feedback: 0.6, stereo: 0.5 } })],
  ["the Chorus, four voices, negative feedback", 19.2, state({ ...alone(2), chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 4, rate: 1.25, depth: 0.2, delay: 3, colour: 0, feedback: -0.6 } })],
  // 1.6 Hz snaps to a quarter note at 100 bpm: 5 cycles in 3 s; two voices a cycle apart in 32 beats.
  ["the Chorus synced to the tempo, one voice", 3, state({ ...alone(2), chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 1.6, sync: true } })],
  ["the Chorus synced to the tempo, two voices", 19.2, state({ ...alone(2), chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 2, rate: 1.6, sync: true, colour: 0 } })],
  ["the Leslie, fast, driven", 10, state({ ...alone(3), les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 2 }], drive: 0.8, balance: 0.5, xover: 1200, mics: [{ x: -1.3, y: 0.35 }, { x: 0.9, y: 1.2 }] } })],
  ["the Leslie, stopped, clean", 3, state({ ...alone(3), les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 0 }], drive: 0, balance: -1, xover: 400 } })],
  [
    "all four, blended, with the output stage",
    10,
    state({ chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 0.7 }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, vib: 0 }, les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 2 }] } }),
  ],
  [
    "fed in series, soloed, muted and trimmed, Centre, Separate, Mono-safe, cuts and width",
    10,
    state({
      feed: [false, true, false, true], solo: [false, true, false, true], mute: [false, false, false, false], trim: [0, -4.5, 0, 3], bal: { x: 0.8, y: 0.3 },
      // No hiss: in the artifact's loop a fed module's reads wrap around into the hiss at the end.
      dbl: { ...CHORUS_QUAD_DEFAULTS.dbl, age: 0 },
      chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 0.7, colour: 0 }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, vib: 0, voices: 6 }, les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 2 }] },
      neg: { centre: true, separate: true, monoSafe: 0.7, hp: 180, lp: 6_000, width: 1.6, mix: 0.7 },
    }),
  ],
  [
    "all four, each speaking in its own part of the spectrum, with level lanes",
    10,
    state({
      chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 0.7 }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, vib: 0 }, les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 2 }] },
      freq: [[0.7, 0.1, 0.1, 0.1], [0.4, 0.2, 0.2, 0.2], [0.25, 0.25, 0.25, 0.25], [0.1, 0.3, 0.3, 0.3], [0.1, 0.1, 0.4, 0.4], [0, 0, 0.5, 0.5]],
      lanes: [[{ u: 0, db: 0 }, { u: 0.05, db: -12 }, { u: 0.1, db: 3 }, { u: 0.2, db: -24 }, { u: 1, db: 0 }], [{ u: 0, db: -6 }, { u: 1, db: 6 }], [{ u: 0, db: 0 }, { u: 1, db: 0 }], [{ u: 0, db: 2 }, { u: 0.15, db: -8 }, { u: 1, db: 0 }]],
    }),
  ],
  [
    "all four, muted one, narrow and soft",
    10,
    state({
      mute: [false, false, true, false], trim: [-24, 6, 0, -3], bal: { x: 0.1, y: 0.9 },
      chr: { ...CHORUS_QUAD_DEFAULTS.chr, voices: 1, rate: 0.7 }, cho: { ...CHORUS_QUAD_DEFAULTS.cho, vib: 0 }, les: { ...CHORUS_QUAD_DEFAULTS.les, segs: [{ u: 0, v: 2 }], inertia: 3 },
      neg: { ...CHORUS_QUAD_DEFAULTS.neg, centre: true, width: 0, mix: 0.2 },
    }),
  ],
];

describe("Chorus against the Quad Chorus artifact", () => {
  for (const fs of [44_100, 48_000]) {
    for (const [name, dur, q] of CASES) {
      it(`${name} at ${fs / 1000} kHz: the same output`, async () => {
        const noisy = (q.pow[0] && q.dbl.age > 0.01) || (q.pow[2] && q.chr.colour > 0.01);
        const L = phrases(fs, dur, 0.4, 11, 1);
        const R = phrases(fs, dur, 0.4, 29, 1.003);
        const ref = await artifactChorus(L.slice(), R.slice(), fs, artifactState(q));
        const got = ours(L, R, fs, q);
        expect(got.total).toBeGreaterThan(got.n);
        expect(Math.max(peak(ref.mix[0]), peak(ref.mix[1]))).toBeGreaterThan(1e-3);
        // A clip has no loop before it: what the Chorus adds comes in over its first 5 ms (the
        // artifact's wet there holds only its hiss, wrapped round from the loop's end).
        const fade = Math.round(0.005 * fs);
        const inAt = (i: number) => Math.min(1, i / fade);
        const wantWet = ref.wet.map((w) => w.map((v, i) => v * inAt(i)));
        const wantMix = ref.mix.map((x, c) => x.map((v, i) => v - ref.wet[c]![i]! * (1 - inAt(i))));
        expect(worst(got.out, wantMix)).toBeLessThan(1e-5);
        expect(worst(got.wet, wantWet)).toBeLessThan(1e-5);
        // Past the clip only a noise floor runs on (tape hiss, the bucket brigade's), at most
        // −50 dB under the clip's level; it fades out over the last 20 ms.
        expect(after(got.out, got.n)).toBeLessThan(noisy ? 3e-3 : 1e-6);
        for (const c of [0, 1] as const) expect(Math.abs(got.out[c][got.total - 1]!)).toBe(0);
        // What the window reads.
        expect(got.st.sepMs).toEqual(ref.sep.map((v) => expect.closeTo(v, 9)));
        for (let m = 0; m < 4; m++) if (ref.stems[m]) expect(got.st.meanMs[m]).toBeCloseTo(ref.stems[m]!.mean, 6);
        expect(got.st.monoPre.low).toBeCloseTo(ref.monoPre.low, 4);
        expect(got.st.monoPre.total).toBeCloseTo(ref.monoPre.tot, 4);
        expect(got.st.mono.mid).toBeCloseTo(ref.mono.mid, 4);
        expect(got.st.mono.total).toBeCloseTo(ref.mono.tot, 4);
      }, 120_000);
    }
  }
});
