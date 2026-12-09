// Grid to beat on a full mix (owner's notes, 2026-12-09): a drum beat with clear hits at 119 bpm
// is read as 119; a band drifting from 83 to 85 bpm is followed along the way; slow, fast and
// late-starting grooves too. The mix holds kick, snare, sixteenth hats, a bass on every beat and a
// sustained pad, which the draft's predict-and-match tracker lost.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";

let engine: Engine;
beforeAll(async () => { engine = Engine.fromModule(await compileEngine()); });

function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
/** A full mix: kick, snare, 16th hats with accents, bass and pad, tempo from bpmA to bpmB. */
function mix(rate: number, secs: number, bpmA: number, bpmB: number, lead = 0) {
  const n = Math.round(secs * rate); const x = new Float32Array(n); const r = rng(7);
  const beats: number[] = []; let t = lead; let b = 0;
  while (t < secs - 0.5) { beats.push(t); const f = t / secs; const bpm = bpmA + (bpmB - bpmA) * f; t += 60 / bpm; b++; }
  const add = (at: number, len: number, f: (u: number) => number) => { const i0 = Math.round(at * rate); for (let k = 0; k < len * rate && i0 + k < n; k++) x[i0 + k]! += f(k / rate); };
  beats.forEach((bt, i) => {
    const next = beats[i + 1] ?? bt + 0.5; const per = next - bt;
    const inBar = i % 4;
    if (inBar === 0 || inBar === 2 || (inBar === 3 && i % 8 === 7)) add(bt + (r() - 0.5) * 0.006, 0.3, (u) => 0.7 * Math.sin(2 * Math.PI * (50 * u + 2 * (1 - Math.exp(-u * 30)))) * Math.exp(-u * 9));
    if (inBar === 1 || inBar === 3) add(bt + (r() - 0.5) * 0.006, 0.2, (u) => 0.5 * (r() * 2 - 1) * Math.exp(-u * 20));
    for (let k = 0; k < 4; k++) add(bt + (k * per) / 4 + (r() - 0.5) * 0.004, 0.05, (u) => (k === 0 ? 0.25 : 0.12) * (r() - r()) * Math.exp(-u * 80));
    // bass on each beat, pad sustained
    add(bt, per, (u) => 0.25 * Math.sin(2 * Math.PI * 55 * u) * Math.exp(-u * 3));
  });
  for (let i = 0; i < n; i++) x[i]! += 0.08 * Math.sin((2 * Math.PI * 220 * i) / rate) + 0.06 * Math.sin((2 * Math.PI * 277 * i) / rate);
  return { x, beats };
}

describe("Grid to beat on a full mix", () => {
  const rate = 48_000;
  const run = (a: number, b: number, lead: number) => {
    const { x, beats } = mix(rate, 40, a, b, lead);
    const buf = engine.load(x);
    const f = engine.follow([buf], 0, x.length, rate, 100, null)!;
    engine.free(buf);
    const got = f.beats.map((s) => s / rate);
    const near = (t: number) => Math.min(...got.map((g) => Math.abs(g - t)));
    const close = beats.filter((t) => near(t) <= 0.02).length / beats.length;
    /** The tempo over eight beats from a time on. */
    const bpmAt = (t0: number) => { const i = got.findIndex((g) => g >= t0); return 60 / ((got[i + 8]! - got[i]!) / 8); };
    return { close, bpmAt, beats, got };
  };
  for (const bpm of [72, 119, 128, 140]) {
    it(`reads a steady ${bpm} bpm beat as ${bpm}, its beats within 20 ms`, () => {
      const r = run(bpm, bpm, 0.2);
      expect(r.close).toBeGreaterThanOrEqual(0.95);
      for (const t of [5, 15, 25]) expect(Math.abs(r.bpmAt(t) - bpm)).toBeLessThan(1);
    });
  }
  it("follows a band drifting from 83 to 85 bpm along the way", () => {
    const r = run(83, 85, 0);
    expect(r.close).toBeGreaterThanOrEqual(0.95);
    // The true tempo four beats on from 6 s and from 34 s.
    expect(Math.abs(r.bpmAt(6) - (83 + 2 * (9 / 40)))).toBeLessThan(0.5);
    expect(Math.abs(r.bpmAt(31) - (83 + 2 * (34 / 40)))).toBeLessThan(0.5);
    expect(r.bpmAt(31)).toBeGreaterThan(r.bpmAt(6) + 1);
  });
  it("puts the first beat on the first hit after a pre-roll", () => {
    const r = run(119, 119, 1.3);
    expect(r.close).toBeGreaterThanOrEqual(0.95);
    expect(r.got.some((g) => Math.abs(g - 1.3) < 0.01)).toBe(true);
  });
});
