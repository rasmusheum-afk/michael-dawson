// The Master EQ artifact's display maths (owner's notes, 2026-12-10; reference/demos/master-eq.html):
// its EQDSP's band centres, `bandOf`, `nodeDb`, `detLevel`, `dynSeries`, `effGain` and
// `pathNodes`, and its window's `afterOf` (the levels after the EQ) and Side-relative-to-Mid
// tile. Display only, in JS doubles (the display exception to the engine's rule 4): the sound is
// crates/modules/src/master_eq_linear.rs, which reads the same analysis (the master render's
// report), so what is drawn follows what is heard. A song is not a loop: its dynamic bands start
// from rest and hold their first and last frames, as the engine's do.
import type { MasterEqBand, MasterEqLinear } from "@md/project";

/** Analysis bands (the artifact's NB). */
export const MEQ_NB = 58;
/** The bands' centres, 25 Hz to 18.1 kHz in sixth octaves (the artifact's FC). */
export const MEQ_FC: readonly number[] = Array.from({ length: MEQ_NB }, (_, j) => 25 * Math.pow(2, j / 6));

/** An analysis as the master render reports it: `frames` × 58 levels (dB) of Mid and, in
 *  stereo, of Side. */
export interface MeqLevels {
  readonly frames: number;
  readonly m: Float32Array;
  readonly s: Float32Array | null;
}

/** The analysis window at a rate: the power of two nearest the artifact's 16384 at 48 kHz. */
export function meqWindow(rate: number): number {
  const target = (16_384 * rate) / 48_000;
  let n = 256;
  while (n * Math.SQRT2 < target && n < 1 << 18) n <<= 1;
  return n;
}

/** How many bins each band reads at a rate (the artifact's KB − KA): the Side tile's weights. */
export function meqBinCounts(rate: number): number[] {
  const nw = meqWindow(rate);
  const df = rate / nw;
  const half = nw / 2;
  return MEQ_FC.map((fc) => {
    let a = Math.ceil((fc * Math.pow(2, -1 / 12)) / df);
    let b = Math.ceil((fc * Math.pow(2, 1 / 12)) / df);
    if (b - a < 4) {
      a = Math.round(fc / df - 2);
      b = a + 4;
    }
    const ka = Math.min(half, Math.max(1, a));
    const kb = Math.max(ka, Math.min(half, Math.max(1, b)));
    return kb - ka;
  });
}

/** The analysis band nearest `f` (the artifact's `bandOf`). */
export function meqBandOf(f: number): number {
  const b = Math.round(6 * Math.log2(f / 25));
  return Number.isNaN(b) || b <= 0 ? 0 : Math.min(MEQ_NB - 1, b);
}

const isCut = (b: MasterEqBand): boolean => b.kind === "highpass" || b.kind === "lowpass";
/** Whether a band moves with the music: a dynamic bell or shelf (a cut has no gain to move). */
export const meqMoves = (b: MasterEqBand): boolean => !!b.dynamic && !isCut(b);

/** A band's magnitude at `f` with gain `g`, dB (the artifact's `nodeDb`: RBJ bell and shelves on
 *  their analog prototypes, Butterworth cuts of 12, 24 or 48 dB per octave). */
export function meqNodeDb(b: MasterEqBand, f: number, g: number): number {
  const x = f / b.freq;
  if (b.kind === "peaking") {
    const A = Math.pow(10, g / 40);
    const u = 1 - x * x;
    const a = (x * A) / b.q;
    const c = x / (A * b.q);
    return 10 * Math.log10((u * u + a * a) / (u * u + c * c));
  }
  if (b.kind === "lowshelf" || b.kind === "highshelf") {
    const A = Math.pow(10, g / 40);
    const r = Math.sqrt(A) / b.q;
    const x2 = x * x;
    const nr = b.kind === "lowshelf" ? A - x2 : 1 - A * x2;
    const dr = b.kind === "lowshelf" ? 1 - A * x2 : A - x2;
    const ni = r * x;
    return 20 * Math.log10(A) + 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + ni * ni));
  }
  const o = (b.slope ?? 24) / 6;
  if (b.kind === "highpass") return x <= 0 ? -300 : -10 * Math.log10(1 + Math.pow(1 / x, 2 * o));
  return -10 * Math.log10(1 + Math.pow(x, 2 * o));
}

/** The level series of the band nearest `f`, power-averaged with its neighbours (the artifact's
 *  `detLevel`), from one path's levels. */
export function meqDetLevel(levels: Float32Array, frames: number, f: number): Float32Array {
  const b = meqBandOf(f);
  const lo = Math.max(0, b - 1);
  const hi = Math.min(MEQ_NB - 1, b + 1);
  const out = new Float32Array(frames);
  for (let j = 0; j < frames; j++) {
    let p = 0;
    for (let k = lo; k <= hi; k++) p += Math.pow(10, levels[j * MEQ_NB + k]! / 10);
    out[j] = 10 * Math.log10(p / (hi - lo + 1) + 1e-14);
  }
  return out;
}

const smoothstep = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** 0 to 1 per frame (the artifact's `dynSeries`): a 6 dB knee, release 0.5 a frame, look-ahead
 *  0.6 a frame backwards. A loop runs each smoothing twice to carry round its join; a song once,
 *  from rest. */
export function meqDynSeries(lev: Float32Array, thr: number, quieter: boolean, loop = false): Float32Array {
  const n = lev.length;
  const raw = new Float32Array(n);
  const f = new Float32Array(n);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = smoothstep((lev[i]! - thr + 3) / 6);
    raw[i] = quieter ? 1 - t : t;
  }
  let a = 0;
  for (let p = loop ? 0 : 1; p < 2; p++) {
    for (let i = 0; i < n; i++) {
      a = Math.max(raw[i]!, a * 0.5);
      if (p === 1) f[i] = a;
    }
  }
  a = 0;
  for (let p = loop ? 0 : 1; p < 2; p++) {
    for (let i = n - 1; i >= 0; i--) {
      a = Math.max(raw[i]!, a * 0.4);
      if (p === 1) d[i] = Math.max(f[i]!, a);
    }
  }
  return d;
}

/** A dynamic band's gain at frame `u` (the artifact's `effGain`): a song holds its ends. */
export function meqEffGain(b: MasterEqBand, d: Float32Array, u: number, loop = false): number {
  const n = d.length;
  if (!b.dynamic || n === 0) return b.gainDb;
  const f0 = Math.floor(u);
  const fr = u - f0;
  const at = (i: number) => d[loop ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i))]!;
  return b.gainDb + b.dynamic.rangeDb * (at(f0) * (1 - fr) + at(f0 + 1) * fr);
}

/** Whether a band acts on a path (the artifact's `pathNodes`): Left/Right gives both channels the
 *  bands on Both; Mid/Side gives Mid the bands on Both and Mid, Side those on Both and Side; mono
 *  gives its one signal the bands on Both and Mid. */
export function meqOnPath(b: MasterEqBand, side: boolean, ms: boolean, mono: boolean): boolean {
  if (!b.on) return false;
  if (mono) return b.acts === "both" || b.acts === "mid";
  if (!ms) return b.acts === "both";
  return b.acts === "both" || b.acts === (side ? "side" : "mid");
}

/** Each moving band's series on the path it acts on, as the engine makes them: `dm` (Mid's, or
 *  Side's for a band on Side in Mid/Side) and in Mid/Side `ds` (Side's) for a band on Both.
 *  `loop` reads the analysis as the artifact's loop. */
export function meqSeries(an: MeqLevels, bands: readonly MasterEqBand[], lin: MasterEqLinear, mono: boolean, loop = false): ({ dm: Float32Array; ds: Float32Array } | null)[] {
  const ms = !mono && lin.proc === "ms" && an.s !== null;
  return bands.map((b) => {
    if (!meqMoves(b) || an.frames === 0) return null;
    const d = b.dynamic!;
    const dm = meqDynSeries(meqDetLevel(ms && b.acts === "side" ? an.s! : an.m, an.frames, b.freq), d.thresholdDb, d.dir === "quieter", loop);
    const ds = ms && (b.acts === "both" || b.acts === "side") ? meqDynSeries(meqDetLevel(an.s!, an.frames, b.freq), d.thresholdDb, d.dir === "quieter", loop) : dm;
    return { dm, ds };
  });
}

/** The levels after the EQ (the artifact's `afterOf`): each frame's band levels plus the curve at
 *  the band's centre, the dynamic bands at that frame's gain, Amount of it. */
export function meqAfter(an: MeqLevels, bands: readonly MasterEqBand[], lin: MasterEqLinear, mono: boolean, loop = false): MeqLevels {
  const ms = !mono && lin.proc === "ms" && an.s !== null;
  const series = meqSeries(an, bands, lin, mono, loop);
  const gains = (side: boolean): Float32Array => {
    const g = new Float32Array(an.frames * MEQ_NB);
    const on = bands.map((b, i) => [b, i] as const).filter(([b]) => meqOnPath(b, side, ms, mono));
    const still = on.filter(([, i]) => !series[i]);
    const moving = on.filter(([, i]) => series[i]);
    // The static sum per band in 32 bits, as the artifact keeps it.
    const st = Float32Array.from(MEQ_FC, (fc) => still.reduce((s, [b]) => s + meqNodeDb(b, fc, b.gainDb), 0));
    for (let j = 0; j < an.frames; j++) {
      for (let k = 0; k < MEQ_NB; k++) {
        let s = st[k]!;
        for (const [b, i] of moving) s += meqNodeDb(b, MEQ_FC[k]!, meqEffGain(b, side ? series[i]!.ds : series[i]!.dm, j));
        g[j * MEQ_NB + k] = s * lin.amount;
      }
    }
    return g;
  };
  const gm = gains(false);
  const gs = ms ? gains(true) : gm;
  const m = new Float32Array(an.m.length);
  for (let i = 0; i < m.length; i++) m[i] = an.m[i]! + gm[i]!;
  let s: Float32Array | null = null;
  if (an.s) {
    s = new Float32Array(an.s.length);
    for (let i = 0; i < s.length; i++) s[i] = an.s[i]! + gs[i]!;
  }
  return { frames: an.frames, m, s };
}

/** Side relative to Mid over the whole song, dB, each band weighted by the bins it reads (the
 *  artifact's tile). Null in mono. */
export function meqSideToMid(an: MeqLevels, rate: number): number | null {
  if (!an.s) return null;
  const nb = meqBinCounts(rate);
  let m = 0;
  let s = 0;
  for (let j = 0; j < an.frames; j++) {
    for (let k = 0; k < MEQ_NB; k++) {
      m += nb[k]! * Math.pow(10, an.m[j * MEQ_NB + k]! / 10);
      s += nb[k]! * Math.pow(10, an.s[j * MEQ_NB + k]! / 10);
    }
  }
  return 10 * Math.log10((s + 1e-12) / (m + 1e-12));
}

// ---- the window's curves, references and readings (the artifact's window code) ----

/** The curve's grid: 1536 frequencies from 1 Hz to 24 kHz, even in log (the artifact's GF). */
export const MEQ_GN = 1536;
export const MEQ_GF: Float64Array = (() => {
  const g = new Float64Array(MEQ_GN);
  for (let i = 0; i < MEQ_GN; i++) g[i] = Math.pow(24_000, i / (MEQ_GN - 1));
  return g;
})();

/** The sum of the bands' curves on the grid, dB, kept in 32 bits as the artifact keeps it (its
 *  `curveOn`). `gains[j]` stands in for band j's gain: a dynamic band at the far end of its range. */
export function meqCurveOn(bands: readonly MasterEqBand[], gains: readonly number[] | null): Float32Array {
  const out = new Float32Array(MEQ_GN);
  bands.forEach((b, j) => {
    const g = gains ? gains[j]! : b.gainDb;
    for (let i = 0; i < MEQ_GN; i++) out[i] = out[i]! + meqNodeDb(b, MEQ_GF[i]!, g);
  });
  return out;
}

/** The bands on a path (the artifact's `pathNodes`; see `meqOnPath`). */
export function meqPathBands(bands: readonly MasterEqBand[], side: boolean, ms: boolean, mono: boolean): MasterEqBand[] {
  return bands.filter((b) => meqOnPath(b, side, ms, mono));
}

/** What a Left/Right EQ sees of each band: the mean of Mid's and Side's power (the artifact's
 *  `withTot`); without Side, Mid itself. */
export function meqTotal(an: MeqLevels): Float32Array {
  const n = an.frames * MEQ_NB;
  const t = new Float32Array(n);
  if (an.s) for (let i = 0; i < n; i++) t[i] = 10 * Math.log10((Math.pow(10, an.m[i]! / 10) + Math.pow(10, an.s[i]! / 10)) / 2 + 1e-14);
  else t.set(an.m.subarray(0, n));
  return t;
}

/** A dynamic band's share of the song past its threshold (the artifact's `activity`): the frames
 *  where its region's level is past the middle of the 6 dB knee, over it for Louder and under it
 *  for Quieter. A band on Side in Mid/Side reads Side; every other reads Mid. */
export function meqActivity(an: MeqLevels, b: MasterEqBand, ms: boolean): number {
  if (!meqMoves(b) || an.frames === 0) return 0;
  const d = b.dynamic!;
  const lev = meqDetLevel(ms && b.acts === "side" && an.s ? an.s : an.m, an.frames, b.freq);
  let c = 0;
  for (let i = 0; i < lev.length; i++) {
    const t = (lev[i]! - d.thresholdDb + 3) / 6;
    if ((d.dir === "quieter" ? 1 - t : t) > 0.5) c++;
  }
  return c / lev.length;
}

/** A threshold from the mix (the artifact's `autoThr`): the level that `pc` of the song stays
 *  under in Mid around `f`, rounded to a decibel. */
export function meqAutoThr(an: MeqLevels, f: number, pc: number): number {
  const lev = Array.from(meqDetLevel(an.m, an.frames, f)).sort((a, b) => a - b);
  if (lev.length === 0) return -30;
  return Math.round(lev[Math.floor(Math.min(1, Math.max(0, pc)) * (lev.length - 1))]!);
}

/** A signal's whole power, each band weighted by the bins it reads (the artifact's `totalPow`):
 *  references are drawn at the mix's own power in each format. */
export function meqTotalPow(an: MeqLevels, rate: number): number {
  const nb = meqBinCounts(rate);
  let t = 0;
  for (let j = 0; j < an.frames; j++) {
    for (let b = 0; b < MEQ_NB; b++) t += nb[b]! * (Math.pow(10, an.m[j * MEQ_NB + b]! / 10) + (an.s ? Math.pow(10, an.s[j * MEQ_NB + b]! / 10) : 0));
  }
  return 10 * Math.log10(t / Math.max(1, an.frames) + 1e-14);
}

/** The artifact's genre averages: a mean curve (dB against a pink slope), how far tracks differ
 *  from it (between), how much a track moves from moment to moment (within), Side's distance
 *  below Mid and the seed. Illustrative, not measured, as the artifact says. */
export type MeqGenre = "pop" | "rock" | "acoustic";
export const MEQ_GENRES: Readonly<Record<MeqGenre, { readonly name: string; readonly pts: readonly (readonly [number, number])[]; readonly between: number; readonly within: number; readonly side: number; readonly seed: number }>> = {
  pop: { name: "Pop", pts: [[25, -6], [40, 1], [70, 5], [120, 5], [250, 3], [500, 1], [1000, 0], [2000, -1], [4000, -2], [8000, -4], [12000, -7], [16000, -11], [20000, -18]], between: 1.8, within: 1.4, side: 5, seed: 101 },
  rock: { name: "Rock", pts: [[25, -8], [50, 0], [90, 3.5], [180, 3], [300, 2], [600, 1], [1000, 0.5], [2000, 1.5], [3500, 2], [6000, 0], [10000, -4], [16000, -10], [20000, -18]], between: 2.4, within: 2.4, side: 4, seed: 102 },
  acoustic: { name: "Acoustic", pts: [[25, -10], [60, -3], [120, 1], [250, 2], [500, 1.5], [1000, 0], [2000, -1], [4000, -3], [8000, -6], [12000, -10], [16000, -16], [20000, -24]], between: 3, within: 4.2, side: 7, seed: 103 },
};
export const MEQ_GENRE_KEYS: readonly MeqGenre[] = ["pop", "rock", "acoustic"];

/** The artifact's seeded generator (mulberry32). */
export function meqRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ptsAt(pts: readonly (readonly [number, number])[], f: number): number {
  if (f <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    if (f <= pts[i]![0]) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const t = Math.log(f / a[0]) / Math.log(b[0] / a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return pts[pts.length - 1]![1];
}

/** A genre's cloud for a format (the artifact's `genreCloud`): 24 tracks of 8 moments each, every
 *  track a smooth deviation from the mean. The binaural one carries the head's colour (`binCol`,
 *  see `meqBinColour`) and a little less Side above 500 Hz; mono has no Side. */
export function meqGenreCloud(key: MeqGenre, fmt: "mono" | "stereo" | "binaural", binCol: ArrayLike<number> | null): MeqLevels {
  const G = MEQ_GENRES[key];
  const r = meqRng(G.seed);
  const rn = () => {
    let u = 0;
    while (!u) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  };
  const nB = MEQ_NB;
  const nT = 24;
  const nM = 8;
  const nF = nT * nM;
  const mean = new Float32Array(nB);
  const sideOff = new Float32Array(nB);
  const col = fmt === "binaural" ? binCol : null;
  for (let j = 0; j < nB; j++) {
    const f = MEQ_FC[j]!;
    mean[j] = ptsAt(G.pts, f) - 3 * Math.log2(f / 1000) + (col ? col[j]! : 0);
    sideOff[j] = G.side + 16 * (1 - smoothstep((f - 60) / 340)) - (fmt === "binaural" ? 3 * smoothstep((f - 500) / 1500) : 0);
  }
  const m = new Float32Array(nF * nB);
  const s = fmt === "mono" ? null : new Float32Array(nF * nB);
  for (let t = 0; t < nT; t++) {
    // A smooth, track-specific deviation from the genre's mean: three slow ripples across frequency.
    const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
    const am = [rn(), rn(), rn()];
    const dev = new Float32Array(nB);
    for (let j = 0; j < nB; j++) {
      const x = j / nB;
      dev[j] = G.between * (0.7 * am[0]! * Math.sin(2 * Math.PI * 1.2 * x + ph[0]!) + 0.5 * am[1]! * Math.sin(2 * Math.PI * 2.7 * x + ph[1]!) + 0.35 * am[2]! * Math.sin(2 * Math.PI * 5.1 * x + ph[2]!));
    }
    const base = G.between * rn() * 0.6;
    for (let q = 0; q < nM; q++) {
      const common = rn() * 0.65;
      const k = t * nM + q;
      for (let j = 0; j < nB; j++) {
        const f = MEQ_FC[j]!;
        const w = G.within * (1 + 0.9 * (1 - smoothstep((f - 120) / 200)) + 0.5 * smoothstep((f - 6000) / 6000));
        const z = common + 0.75 * rn();
        const v = mean[j]! + dev[j]! + base + w * z;
        m[k * nB + j] = v;
        if (s) s[k * nB + j] = v - sideOff[j]! + 0.6 * w * rn();
      }
    }
  }
  return { frames: nF, m, s };
}

/** The head's colour at each band (the artifact's `binColour`): the mean of two speakers' at ±30°,
 *  each given at PAN+'s 48 frequencies from 100 Hz to 16 kHz. */
export function meqBinColour(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const c = new Float32Array(MEQ_NB);
  for (let j = 0; j < MEQ_NB; j++) {
    const f = Math.min(Math.max(MEQ_FC[j]!, 100), 16_000);
    const p = (Math.log(f / 100) / Math.log(160)) * 47;
    const i = Math.min(46, Math.floor(p));
    const t = p - i;
    c[j] = ((a[i]! + b[i]!) * (1 - t) + (a[i + 1]! + b[i + 1]!) * t) / 2;
  }
  return c;
}
