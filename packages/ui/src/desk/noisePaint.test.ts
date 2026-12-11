import { describe, expect, it } from "vitest";
import { autoRange, colDb, freqTicks, handleAt, heatLut, nzPlot, timeTicks, type NzView } from "./noisePaint.ts";
import { areaTags, noteOf } from "./NoiseBody.tsx";

// The Noise editor's painting after the owner's spectrogram noise editor artifact
// (reference/demos/spectrogram-noise-editor.html). The artifact's own code is copied here, as it
// is there, and ours is held to it: its colour map above the first stop, its display range fitted
// to the clip, its spectrum over five columns, its ruler, its pitch labels and its handles.

// ---- the artifact's code, unchanged (lines 713–716, 840–842, 973–975) ----
const STOPS = [[0, 0, 0, 4], [0.13, 28, 16, 68], [0.26, 79, 18, 123], [0.39, 129, 37, 129], [0.52, 181, 54, 122], [0.65, 229, 80, 100], [0.78, 251, 135, 97], [0.9, 254, 194, 135], [1, 252, 253, 191]] as const;
const LUT = new Uint8ClampedArray(256 * 3);
for (let i = 0; i < 256; i++) {
  const t = i / 255;
  let k = 0;
  while (k < STOPS.length - 2 && t > STOPS[k + 1]![0]) k++;
  const a = STOPS[k]!;
  const b = STOPS[k + 1]!;
  const u = (t - a[0]) / (b[0] - a[0]);
  for (let c = 0; c < 3; c++) LUT[i * 3 + c] = a[c + 1]! + (b[c + 1]! - a[c + 1]!) * u;
}
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
function artifactRange(sp: Uint8Array): { f: number; c: number } {
  const h = new Float64Array(256);
  for (let i = 0; i < sp.length; i++) h[sp[i]!]!++;
  let a = 0;
  let lo = 0;
  let hi = 255;
  const tot = sp.length;
  for (let b = 0; b < 256; b++) {
    a += h[b]!;
    if (a >= tot * 0.04) {
      lo = b;
      break;
    }
  }
  a = 0;
  for (let b = 0; b < 256; b++) {
    a += h[b]!;
    if (a >= tot * 0.998) {
      hi = b;
      break;
    }
  }
  const db = (b: number) => -120 + (b / 255) * 120;
  let f = Math.round(db(lo) - 4);
  let c = Math.round(db(hi) + 3);
  f = clamp(f, -120, -61);
  c = clamp(c, -59, 0);
  if (c - f < 24) f = Math.max(-120, c - 24);
  return { f, c };
}
function artifactColDb(sp: Uint8Array, COLS: number, ROWS: number, c0: number, c1: number, out: Float32Array) {
  for (let r = 0; r < ROWS; r++) {
    let s = 0;
    for (let c = c0; c <= c1; c++) s += Math.pow(10, (-120 + (sp[r * COLS + c]! / 255) * 120) / 10);
    out[r] = 10 * Math.log10(s / (c1 - c0 + 1));
  }
  return out;
}

/** Seeded bytes shaped like a spectrogram: quiet most of the time, a few loud cells. */
function bytes(n: number, seed: number): Uint8Array {
  const x = new Uint8Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const u = s / 4_294_967_296;
    x[i] = Math.min(255, Math.floor(40 + 60 * u * u + (u > 0.97 ? 120 * (u - 0.97) * 33 : 0)));
  }
  return x;
}

const TOKENS: Record<string, string> = {
  "--md-heat-0": "#100510", "--md-heat-1": "#1C1044", "--md-heat-2": "#4F127B", "--md-heat-3": "#812581", "--md-heat-4": "#B5367A",
  "--md-heat-5": "#E55064", "--md-heat-6": "#FB8761", "--md-heat-7": "#FEC287", "--md-heat-8": "#FCFDBF",
};

describe("the Noise editor's spectrogram after the artifact", () => {
  it("colours as the artifact's magma, with a plum floor below its first stop", () => {
    const { lut } = heatLut((n) => TOKENS[n] ?? "");
    // From the first stop up, every colour is the artifact's.
    for (let i = 34; i < 256; i++) for (let c = 0; c < 3; c++) expect(lut[i * 3 + c]).toBe(LUT[i * 3 + c]);
    // Below it the dark end is the plum (#100510), not the artifact's near-black.
    expect([lut[0], lut[1], lut[2]]).toEqual([16, 5, 16]);
    // Without the tokens (a page that never loaded them) it is still the same map.
    expect(heatLut(() => "").lut).toEqual(lut);
  });

  it("fits Floor and Ceiling to the clip as the artifact's autoRange does", () => {
    for (const seed of [1, 7, 99, 12_345]) {
      const sp = bytes(1200 * 360, seed);
      const ref = artifactRange(sp);
      expect(autoRange([sp])).toEqual({ floor: ref.f, ceil: ref.c });
    }
    // Several pictures (a set) count as one.
    const a = bytes(5000, 3);
    const b = bytes(7000, 4);
    const joined = new Uint8Array(12_000);
    joined.set(a);
    joined.set(b, 5000);
    const ref = artifactRange(joined);
    expect(autoRange([a, b])).toEqual({ floor: ref.f, ceil: ref.c });
    expect(autoRange([])).toBeNull();
  });

  it("takes the spectrum at the playhead over five columns, as the artifact's colDb", () => {
    const cols = 1200;
    const rows = 360;
    const sp = bytes(cols * rows, 5);
    for (const c of [0, 2, 600, 1197, 1199]) {
      const c0 = Math.max(0, c - 2);
      const c1 = Math.min(cols - 1, c + 2);
      expect(colDb(sp, cols, rows, c0, c1, new Float32Array(rows))).toEqual(artifactColDb(sp, cols, rows, c0, c1, new Float32Array(rows)));
    }
  });

  it("marks the ruler as the artifact does over the whole clip, and finer when zoomed", () => {
    const rate = 48_000;
    const whole: NzView = { t0: 0, t1: 19.2 * rate, f0: 20, f1: 22_000 };
    // A 900 px plot wants a mark about every 62 px: every 2 s, labelled to 18 s.
    const wide = timeTicks(whole, nzPlot(900 + 54, 400), 0, rate);
    expect(wide.map((k) => k.label)).toEqual(["0 s", "2 s", "4 s", "6 s", "8 s", "10 s", "12 s", "14 s", "16 s", "18 s"]);
    // Narrow (under 420 px): every 42 px, without the unit.
    const narrow = timeTicks(whole, nzPlot(400 + 54, 400), 0, rate);
    expect(narrow.map((k) => k.label)).toEqual(["0", "5", "10", "15"]);
    // Zoomed to 1.2 s from a clip starting 0.5 s into its source: tenths, from the clip's start.
    const zoomed = timeTicks({ t0: 0.5 * rate + 1.0 * rate, t1: 0.5 * rate + 2.2 * rate, f0: 20, f1: 22_000 }, nzPlot(900 + 54, 400), 0.5 * rate, rate);
    expect(zoomed[0]!.label).toBe("1.0 s");
    expect(zoomed.filter((k) => k.label !== null).at(-1)!.label).toBe("2.1 s");
  });

  it("labels pitch as the artifact over the whole range, and finer when the pitch is zoomed", () => {
    const p = nzPlot(900, 400);
    expect(freqTicks({ t0: 0, t1: 1, f0: 20, f1: 22_000 }, p, true)).toEqual([50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000]);
    const ticks = freqTicks({ t0: 0, t1: 1, f0: 800, f1: 1_600 }, p, false);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    expect(ticks.every((f) => f > 800 && f < 1_600)).toBe(true);
  });

  it("finds an area's handles within 7 px and its edges within 5 px (the artifact's handleAt)", () => {
    const v: NzView = { t0: 0, t1: 48_000, f0: 20, f1: 20_000 };
    const p = nzPlot(546, 330);
    // An area across the middle of the plot: x 146 to 346, y from 22 kHz... chosen by its rect.
    const a = { from: 12_000, to: 36_000, low: 200, high: 2_000 };
    const x0 = p.x0 + 0.25 * p.w;
    const x1 = p.x0 + 0.75 * p.w;
    const yTop = p.y0 + p.h * (1 - Math.log(2_000 / 20) / Math.log(1_000));
    const yBot = p.y0 + p.h * (1 - Math.log(200 / 20) / Math.log(1_000));
    expect(handleAt(a, x0 + 6, yTop - 6, v, p)).toBe("tl");
    expect(handleAt(a, (x0 + x1) / 2, yBot + 6, v, p)).toBe("b");
    expect(handleAt(a, x1 + 4, (yTop + yBot) / 2 + 20, v, p)).toBe("r");
    expect(handleAt(a, (x0 + x1) / 2 + 30, (yTop + yBot) / 2, v, p)).toBe("");
  });

  it("tags the areas N1, N2 and T1 in order and names the note under the pointer", () => {
    expect(areaTags([{ kind: "noise" }, { kind: "treat" }, { kind: "noise" }])).toEqual(["N1", "T1", "N2"]);
    expect([noteOf(440), noteOf(1_230), noteOf(50), noteOf(15)]).toEqual(["A4", "D♯6", "G1", ""]);
  });
});
