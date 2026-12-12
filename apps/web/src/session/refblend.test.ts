// Master Metrics' Hear Reference never clicks: a switch between the mix and the reference glides
// over the switch length, as the format switch does; a new level glides, and a new start, fold or
// track crossfades; the reference fades in at its start and out at its end. Before and after a
// switch, what plays is exactly the mix or exactly the reference at its gain.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { refBlender, type RefPlay } from "./refblend.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const N = 128;
const dc = (v: number, len: number) => new Float32Array(len).fill(v);

/** Play `blocks` blocks of a mix that is `mix` on the left and `-mix` on the right from sample 0,
 *  with what the reference plays chosen per block, and return each side. */
function play(rate: number, blocks: number, mix: number, choose: (k: number, at: number) => RefPlay | null): [Float32Array, Float32Array] {
  const blend = refBlender(engine, rate);
  const l = new Float32Array(blocks * N);
  const r = new Float32Array(blocks * N);
  for (let k = 0; k < blocks; k++) {
    const at = k * N;
    const out = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      out[i * 2] = mix;
      out[i * 2 + 1] = -mix;
    }
    blend(out, at, N, choose(k, at));
    for (let i = 0; i < N; i++) {
      l[at + i] = out[i * 2]!;
      r[at + i] = out[i * 2 + 1]!;
    }
  }
  return [l, r];
}

/** The largest step from one sample to the next. */
const maxStep = (x: Float32Array, from = 0, to = x.length) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};

const gain = (db: number) => engine.dbToGain(db);

describe("Master Metrics' Hear Reference", () => {
  it("leaves the mix bit for bit while the mix is heard", () => {
    const [l, r] = play(48_000, 40, 0.25, () => null);
    expect(l.every((v) => v === 0.25)).toBe(true);
    expect(r.every((v) => v === -0.25)).toBe(true);
  });

  it("starts in the choice set before playback, with nothing to fade from", () => {
    const ref: RefPlay = { l: dc(0.5, 48_000), r: dc(-0.5, 48_000), start: 0, gainDb: -6, mono: false };
    // From the song's start: the reference fades in over the switch length from its first sample.
    const fl = engine.switchLength(48_000);
    const [l] = play(48_000, 40, 0.25, () => ref);
    expect(l[0]).toBe(0);
    expect(l[fl + 1]).toBeCloseTo(0.5 * gain(-6), 6);
    expect(maxStep(l)).toBeLessThan(0.002);
    // Mid-song: what plays is the reference at its gain from the first sample.
    const later: RefPlay = { ...ref, start: -10_000 };
    const [m] = play(48_000, 10, 0.25, () => later);
    expect(m[0]).toBeCloseTo(0.5 * gain(-6), 6);
  });

  it("glides between the mix and the reference over the switch length, both ways, at 44.1 and 48 kHz", () => {
    for (const rate of [44_100, 48_000]) {
      const fl = engine.switchLength(rate);
      expect(fl).toBe(Math.round(0.02 * rate));
      const ref: RefPlay = { l: dc(-0.5, rate * 2), r: dc(0.5, rate * 2), start: -rate, gainDb: 0, mono: false };
      const on = 10 * N;
      const off = 40 * N;
      const [l, r] = play(rate, 70, 0.5, (_k, at) => (at >= on && at < off ? ref : null));
      // Exactly the mix before, exactly the reference once the glide is done, the mix again after.
      expect(l[on - 1]).toBe(0.5);
      expect(l[on + fl + 1]).toBeCloseTo(-0.5, 6);
      expect(r[on + fl + 1]).toBeCloseTo(0.5, 6);
      expect(l[off - 1]).toBeCloseTo(-0.5, 6);
      expect(l[off + fl + 1]).toBeCloseTo(0.5, 6);
      expect(l[l.length - 1]).toBe(0.5);
      // A full swing of 1 over 20 ms: no step near a click (a cut would be 1).
      expect(maxStep(l)).toBeLessThan(0.002);
      expect(maxStep(r)).toBeLessThan(0.002);
    }
  });

  it("glides a new level instead of stepping to it", () => {
    const fl = engine.switchLength(48_000);
    const src = { l: dc(0.5, 96_000), r: dc(0.5, 96_000), start: -48_000, mono: false };
    const a: RefPlay = { ...src, gainDb: 0 };
    const b: RefPlay = { ...src, gainDb: -12 };
    const at = 20 * N;
    const [l] = play(48_000, 50, 0.1, (_k, t) => (t < at ? a : b));
    expect(l[at - 1]).toBeCloseTo(0.5, 6);
    expect(l[at + fl + 1]).toBeCloseTo(0.5 * gain(-12), 6);
    expect(l[l.length - 1]).toBeCloseTo(0.5 * gain(-12), 6);
    // Halfway there in dB halfway through.
    expect(20 * Math.log10(l[at + fl / 2]! / 0.5)).toBeCloseTo(-6, 1);
    expect(maxStep(l)).toBeLessThan(0.001);
  });

  it("crossfades a new track, start or fold instead of cutting to it", () => {
    const fl = engine.switchLength(48_000);
    const one: RefPlay = { l: dc(0.5, 96_000), r: dc(-0.5, 96_000), start: -48_000, gainDb: 0, mono: false };
    const two: RefPlay = { l: dc(-0.5, 96_000), r: dc(0.5, 96_000), start: -48_000, gainDb: 0, mono: false };
    const folded: RefPlay = { ...two, mono: true };
    const t1 = 20 * N;
    const t2 = 50 * N;
    const [l, r] = play(48_000, 80, 0.1, (_k, t) => (t < t1 ? one : t < t2 ? two : folded));
    expect(l[t1 - 1]).toBeCloseTo(0.5, 6);
    expect(l[t1 + fl + 1]).toBeCloseTo(-0.5, 6);
    // Folded to mono, the opposite sides cancel.
    expect(l[t2 - 1]).toBeCloseTo(-0.5, 6);
    expect(l[t2 + fl + 1]).toBeCloseTo(0, 6);
    expect(r[t2 + fl + 1]).toBeCloseTo(0, 6);
    expect(maxStep(l)).toBeLessThan(0.002);
    expect(maxStep(r)).toBeLessThan(0.002);
  });

  it("fades the reference out at its end, then plays silence in the mix's place", () => {
    const fl = engine.switchLength(48_000);
    const len = 30 * N;
    const ref: RefPlay = { l: dc(0.5, len), r: dc(0.5, len), start: -1000, gainDb: 0, mono: false };
    const ends = ref.start + len;
    const [l] = play(48_000, 40, 0.25, () => ref);
    expect(l[ends - fl - 1]).toBeCloseTo(0.5, 6);
    expect(l[ends]).toBe(0);
    expect(l[l.length - 1]).toBe(0);
    expect(maxStep(l)).toBeLessThan(0.002);
  });
});
