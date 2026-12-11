import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { SAT_DEFAULTS } from "@md/project";
import { satLoudFinish, satLoudOf, satLoudSettings, satLoudStart, satLoudStep, type SatSettings } from "./satloud.ts";

// Saturation's loudness line (the owner's Saturator demo): short-term (3 s) loudness in and out
// per 100 ms block and the integrated loudness in and out, BS.1770 with the channels' powers
// summed, and the output's peak. The calibration is the standard's own: a 1 kHz sine at −20 dBFS
// on both channels reads −20 LUFS, on one channel −23.01.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const S: SatSettings = { ...SAT_DEFAULTS };

/** `secs` of a sine at `db` dBFS peak, from the engine's own sine, with silence `pad` s either side. */
function tone(rate: number, secs: number, freq: number, db: number, pad = 0): Float32Array<ArrayBuffer> {
  const a = 10 ** (db / 20);
  const n0 = Math.round(pad * rate);
  const n = Math.round(secs * rate);
  const x = new Float32Array(n + 2 * n0);
  for (let i = 0; i < n; i++) x[n0 + i] = a * engine.sine(i, freq, rate);
  return x;
}

describe("the loudness series", () => {
  for (const rate of [44_100, 48_000]) {
    it(`reads the standard's calibration at ${rate / 1000} kHz, per 100 ms block`, () => {
      const x = tone(rate, 6, 1_000, -20);
      const l = engine.load(x);
      const r = engine.load(x);
      try {
        const both = engine.loudnessSeries(l, r, rate);
        expect(both.block).toBe(Math.round(rate / 10));
        expect(both.st.length).toBe(Math.floor(x.length / both.block));
        expect(both.int).toBeCloseTo(-20, 1);
        // Every 3 s window that lies wholly inside the tone reads the same.
        for (let k = 15; k < both.st.length - 15; k++) expect(both.st[k]).toBeCloseTo(-20, 1);
        const one = engine.loudnessSeries(l, null, rate);
        expect(one.int).toBeCloseTo(-23.01, 1);
      } finally {
        engine.free(l);
        engine.free(r);
      }
    });
  }

  it("says silence is silence, and a gap is gated out of the integrated loudness", () => {
    const rate = 48_000;
    const z = engine.load(new Float32Array(rate * 4));
    const g = engine.load(tone(rate, 4, 1_000, -20, 4));
    try {
      const quiet = engine.loudnessSeries(z, null, rate);
      expect(quiet.int).toBe(-200);
      expect([...quiet.st].every((v) => v === -200)).toBe(true);
      // 4 s of silence, 4 s of tone, 4 s of silence: the silence is gated out, so the integrated
      // loudness is the tone's, less the 400 ms blocks that straddle its two edges (37 whole
      // blocks and 3 + 3 partial ones, 40/43 of the power: −0.31 LU), as BS.1770 counts them.
      // Without the gate it would read 4.77 LU lower.
      const gap = engine.loudnessSeries(g, null, rate);
      expect(gap.int).toBeCloseTo(-23.01 + 10 * Math.log10(40 / 43), 1);
      expect(gap.st[0]).toBe(-200);
      expect(gap.st[60]).toBeCloseTo(-23.01, 1);
    } finally {
      engine.free(z);
      engine.free(g);
    }
  });
});

describe("satLoudOf", () => {
  it("with Mix at 0 comes out as it went in, on time", () => {
    const rate = 48_000;
    const x = tone(rate, 3, 220, -12, 1);
    for (const quality of ["eco", "standard", "max"] as const) {
      const d = satLoudOf(engine, { from: 1_000, l: x, r: null }, rate, { ...S, mix: 0, quality });
      expect(d.from).toBe(1_000);
      expect(d.stOut.length).toBe(d.stIn.length);
      expect(Math.abs(d.intOut - d.intIn)).toBeLessThan(0.01);
      for (let k = 0; k < d.stIn.length; k++) {
        if (d.stIn[k]! === -200) expect(d.stOut[k]).toBe(-200);
        else expect(Math.abs(d.stOut[k]! - d.stIn[k]!)).toBeLessThan(0.01);
      }
      expect(d.peakDb).toBeCloseTo(-12, 1);
    }
  });

  it("with Match loudness on, the reference tone comes out close to as loud as it went in", () => {
    // On a channel the gain is set from the reference tone's level, not its K-weighted
    // loudness (docs/spec/gaps.md): within 0.2 LU up to Amount 55, within 1 LU at the top.
    for (const rate of [44_100, 48_000]) {
      const x = tone(rate, 4, 110, -12);
      for (const [amount, within] of [[15, 0.2], [35, 0.2], [55, 0.2], [80, 1], [100, 1]] as const) {
        const d = satLoudOf(engine, { from: 0, l: x, r: x }, rate, { ...S, amount });
        expect(Math.abs(d.intOut - d.intIn)).toBeLessThan(within);
        const off = satLoudOf(engine, { from: 0, l: x, r: x }, rate, { ...S, amount, autoGain: false });
        // Without it, saturation's drive makes it louder.
        expect(off.intOut - off.intIn).toBeGreaterThan(1);
      }
    }
  });

  it("gives the same figures run a slice at a time, of any size, as all at once", () => {
    const rate = 44_100;
    const input = { from: 3_000, l: tone(rate, 2, 220, -6, 0.3), r: tone(rate, 2, 330, -9, 0.3) };
    const set: SatSettings = { ...S, amount: 70, color: 40, balance: -0.3, quality: "max" };
    const whole = satLoudOf(engine, input, rate, set);
    for (const most of [97, 777, 44_100, 1e9]) {
      const run = satLoudStart(engine, input, rate, set);
      let steps = 0;
      while (!satLoudStep(engine, run, most)) steps++;
      expect(steps).toBe(Math.ceil((input.l.length + run.lat) / Math.min(most, input.l.length + run.lat)) - 1);
      expect(satLoudFinish(engine, run)).toEqual(whole);
    }
    // The input's own loudness, kept from one run and given to the next, reads the same.
    const first = satLoudStart(engine, input, rate, set);
    const kept = first.loudIn;
    satLoudStep(engine, first, 1e9);
    satLoudFinish(engine, first);
    expect(satLoudOf(engine, input, rate, set, kept)).toEqual(whole);
  });

  it("depends on the settings alone, never on the module's bypass, id or a clip's match", () => {
    const m = { ...S, id: "m1", kind: "sat", bypass: true, match: "whole" } as SatSettings;
    expect(Object.keys(satLoudSettings(m)).sort()).toEqual(["amount", "autoGain", "balance", "calibrationDb", "color", "hardness", "mix", "outDb", "quality"]);
  });

  it("says when the output goes over full scale", () => {
    const rate = 48_000;
    const x = tone(rate, 2, 110, -1);
    const d = satLoudOf(engine, { from: 0, l: x, r: null }, rate, { ...S, amount: 100, outDb: 12, autoGain: false });
    expect(d.peakDb).toBeGreaterThan(0);
    const z = satLoudOf(engine, { from: 0, l: new Float32Array(rate), r: null }, rate, S);
    expect(z.peakDb).toBe(-200);
    expect(z.intIn).toBe(-200);
    expect(z.intOut).toBe(-200);
  });
});
