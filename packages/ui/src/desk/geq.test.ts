import { describe, expect, it } from "vitest";
import type { EqBand } from "@md/project";
import type { EqSpectrum } from "./Desk.tsx";
import { jumpTo } from "./EqSweepCard.tsx";
import {
  LENS_SHARE, axisMap, fmtDb, fmtHz, g1Of, noteOf, parseHz, persistence, planes, regionOf, resonances, roundHz, rowFreq, rowOfFreq, snapFreq, snapGain, standOut, suggest,
  withG1, type Resonance,
} from "./geq.ts";

/** A spectrum of `rows` rows from 20 Hz to 20 kHz and `cols` frames, each frame's dB per row given. */
function spectrum(rows: number, cols: number, db: (row: number, col: number) => number): EqSpectrum {
  const mid = new Uint8Array(rows * cols);
  const mean = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const d = Math.max(-120, Math.min(0, db(r, c)));
      mid[r * cols + c] = Math.round(((d + 120) / 120) * 255);
      mean[r] = mean[r]! + d / cols;
    }
  }
  return { fmin: 20, fmax: 20_000, db: mean, cols, mid, side: null, from: 0, span: 48_000 * 10 };
}
/** A bump of `top` dB on a −60 dB floor, a few rows wide, centred on the row of `f`. */
const bump = (rows: number, f: number, top: number) => {
  const probe = spectrum(rows, 1, () => -60);
  const rc = rowOfFreq(probe, f);
  return (r: number) => -60 + top * Math.exp(-(((r - rc) / 1.5) ** 2));
};
const excOf = (s: EqSpectrum) => {
  const { pm, ps } = planes(s);
  const tot = new Float64Array(pm.length);
  for (let r = 0; r < tot.length; r++) tot[r] = pm[r]! + ps[r]!;
  return standOut(tot, s);
};

describe("the EQ window's helpers (Graph EQ artifact)", () => {
  it("finds a resonance where a few rows stand out from their third of an octave, and names its note", () => {
    const at = bump(240, 2500, 12);
    const s = spectrum(240, 8, (r) => at(r));
    const list = resonances(excOf(s), s);
    expect(list).toHaveLength(1);
    expect(Math.abs(Math.log2(list[0]!.freq / 2500))).toBeLessThan(1 / 24);
    expect(list[0]!.exc).toBeGreaterThan(4);
    expect(noteOf(2489)).toBe("D♯7");
    expect(noteOf(440)).toBe("A4");
    // A 2 dB bump is not a resonance.
    const low = bump(240, 440, 2);
    expect(resonances(excOf(spectrum(240, 8, (r) => low(r))), spectrum(240, 8, (r) => low(r)))).toHaveLength(0);
  });

  it("calls a resonance steady when it is in every frame, and one that comes and goes otherwise", () => {
    const at = bump(240, 1000, 15);
    const steady = spectrum(240, 10, (r) => at(r));
    const now = spectrum(240, 10, (r, c) => (c < 3 ? at(r) : -60));
    const rs = Math.round(rowOfFreq(steady, 1000));
    const e1 = excOf(steady)[rs]!;
    const e2 = excOf(now)[rs]!;
    expect(persistence(steady, rs, e1)).toBe(1);
    expect(suggest(e1, persistence(steady, rs, e1))).toBe("static");
    expect(persistence(now, rs, e2)).toBeCloseTo(0.3, 5);
    expect(e2).toBeGreaterThan(3);
    expect(suggest(e2, persistence(now, rs, e2))).toBe("dynamic");
    expect(suggest(2, 1)).toBeNull();
  });

  it("maps the axis as the artifact: plain log, or one region given its share of the width", () => {
    const plain = axisMap(null);
    for (const f of [10, 63, 1000, 22_000]) expect(plain.fOfU(plain.uOf(f))).toBeCloseTo(f, 6);
    const span = (ax: ReturnType<typeof axisMap>, a: number, b: number) => (ax.uOf(b) - ax.uOf(a)) / (ax.u1 - ax.u0);
    expect(span(plain, 250, 500)).toBeCloseTo(Math.log(2) / Math.log(2200), 9);
    const open = axisMap({ a: 250, b: 500, k: 1 });
    expect(span(open, 250, 500)).toBeCloseTo(LENS_SHARE, 9);
    const half = axisMap({ a: 250, b: 500, k: 0.5 });
    expect(span(half, 250, 500)).toBeGreaterThan(span(plain, 250, 500));
    expect(span(half, 250, 500)).toBeLessThan(LENS_SHARE);
    // The rest keeps its order and its ends, and every frequency comes back.
    expect(open.uOf(10)).toBeCloseTo(open.u0, 9);
    expect(open.uOf(22_000)).toBeCloseTo(open.u1, 9);
    let last = -Infinity;
    for (let f = 10; f <= 22_000; f *= 1.07) {
      const u = open.uOf(f);
      expect(u).toBeGreaterThan(last);
      last = u;
      expect(open.fOfU(u)).toBeCloseTo(f, 6);
    }
  });

  it("snaps gains to steps with a detent at 0 dB, frequencies to notes, and ⌘ lets go of both", () => {
    expect(snapGain(2.26, "0.5", false, false)).toBe(2.5);
    expect(snapGain(0.2, "off", true, false)).toBe(0);
    expect(snapGain(2.26, "0.5", true, true)).toBe(2.26);
    expect(snapFreq(445, "notes", false)).toBeCloseTo(440, 9);
    expect(snapFreq(445, "notes", true)).toBe(445);
    expect(snapFreq(445, "off", false)).toBe(445);
  });

  it("reads and sets a pair's gain on its first image, Mid or Left", () => {
    const side: EqBand = { kind: "peaking", freq: 1000, q: 1, gainDb: 3, on: true, place: "side" };
    expect(g1Of(side)).toBe(-3);
    expect(withG1(side, 4).gainDb).toBe(-4);
    const left: EqBand = { ...side, place: "left" };
    expect(g1Of(left)).toBe(3);
    expect(withG1(left, -2).gainDb).toBe(-2);
    const cut: EqBand = { kind: "highpass", freq: 80, q: 0.71, gainDb: 0, on: true, place: "side" };
    expect(g1Of(cut)).toBe(0);
  });

  it("writes and reads numbers as the artifact does", () => {
    expect(fmtHz(45)).toBe("45 Hz");
    expect(fmtHz(208.4)).toBe("208 Hz");
    expect(fmtHz(2500)).toBe("2.5 kHz");
    expect(fmtHz(12_500)).toBe("12.5 kHz");
    expect(fmtDb(-1.5)).toBe("−1.5 dB");
    expect(fmtDb(0.01)).toBe("0.0 dB");
    expect(parseHz("1.2k")).toBe(1200);
    expect(parseHz("80 Hz")).toBe(80);
    expect(Number.isNaN(parseHz("loud"))).toBe(true);
    expect(roundHz(62.54)).toBe(62.5);
    expect(roundHz(1234.4)).toBe(1234);
    expect([20, 60, 250, 499, 500, 12_000, 21_000].map(regionOf)).toEqual([0, 1, 2, 2, 3, 7, 7]);
  });

  it("steps ‹ Peak and Peak › to the next resonance a little way off, wrapping round", () => {
    const s = spectrum(240, 1, () => -60);
    const r = (f: number): Resonance => ({ row: Math.round(rowOfFreq(s, f)), freq: f, exc: 6, widthOct: 0.2 });
    const list = [r(200), r(1000), r(5000)];
    expect(jumpTo(list, 1000, 1)!.freq).toBe(5000);
    expect(jumpTo(list, 1010, 1)!.freq).toBe(5000);
    expect(jumpTo(list, 5000, 1)!.freq).toBe(200);
    expect(jumpTo(list, 1000, -1)!.freq).toBe(200);
    expect(jumpTo(list, 200, -1)!.freq).toBe(5000);
    expect(jumpTo([], 1000, 1)).toBeNull();
    expect(rowFreq(s, 0)).toBeGreaterThan(20);
  });
});
