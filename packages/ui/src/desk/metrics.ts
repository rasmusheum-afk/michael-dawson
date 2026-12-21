// Master Metrics' numbers for any scope, after the owner's Master Metrics artifact
// (reference/demos/master-metrics.html): its METDSP's profiles (PROFILES, typicalCurve,
// typicalWidth), its statistics (derive, integSeg, lraSeg, pct, idxOf, tableOf, tilesOf,
// stereoOf, bandSeries, distOf, framesOf, tonalOf, noteOf, resonancesOf) and its page's scopes,
// kde, number formats, rows, tiles and words. They read the engine's reading of a song
// (MetricsSong, its `analyse`). The artifact's loop wraps; a song does not: its windows are
// trailing windows with silence before the song, and its whole-song scope covers the windows
// wholly inside it (a reading marked `looped` keeps the artifact's wrap, which the parity test
// uses). Display only, in JS doubles: nothing here reaches a render or an export (logged for the
// owner in docs/spec/gaps.md, "Master Metrics after the Metrics artifact, the measures").
/** The engine's reading of a song (the engine's MetricsSong): rows per segment of 100 ms in the
 *  artifact's order (pKL, pKR, pKM, pKS, pUL, pUR, cLR, pV, pRest, pVb, pRb, spk, tpSeg, ovr1),
 *  each band's five rows (pk, pw, LL, RR, LR), each frame's third-octave energies and each
 *  block's power per bin. */
export interface MetricsSong {
  readonly rate: number;
  readonly seg: number;
  readonly nseg: number;
  readonly sn: number;
  readonly hop: number;
  readonly nfr: number;
  readonly nb: number;
  readonly group: number;
  readonly nblk: number;
  readonly rows: Float64Array;
  readonly bands: Float64Array;
  readonly bandE: Float32Array;
  readonly spec: Float32Array;
  readonly clips: number;
  readonly dc: readonly [number, number];
  readonly estimate: boolean;
}

export const MET_BANDS = [20, 60, 150, 300, 600, 1200, 2500, 6000, 20000] as const;
export const MET_NBAND = 8;
export const MET_BNAME = ["Sub", "Bass", "Low mid", "Mid", "Upper mid", "Presence", "Brilliance", "Air"] as const;
export const MET_BTINY = ["Sub", "Bass", "LM", "Mid", "UM", "Pres", "Bril", "Air"] as const;
export const MET_T3 = 31;
export const metT3f = (j: number): number => 1000 * Math.pow(2, (j - 17) / 3);
/** The table's windows in segments: 100 ms, 400 ms and 3 s. */
export const MET_WS = [1, 4, 30] as const;
export type MetW = (typeof MET_WS)[number];
export const MET_ROWKEYS = ["lufs", "rms", "peak", "lr", "sm", "vr", "vbr"] as const;
export type MetRowKey = (typeof MET_ROWKEYS)[number];
const LEVELROWS: Readonly<Record<string, true>> = { lufs: true, rms: true, peak: true };
/** Segment length in seconds. */
export const MET_SEGT = 0.1;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** K-weighted power to LUFS, and plain power to dB (the artifact's dbOf and dbp). */
export const metDbOf = (p: number): number => -0.691 + 10 * Math.log10(p + 1e-12);
export const metDbp = (p: number): number => 10 * Math.log10(p + 1e-14);

// ---------- typical ranges ----------

type Range = readonly [number, number];
export type MetProfileId = "stream" | "loud" | "dyn" | "hiphop" | "club" | "rock" | "broadcast" | "podcast" | "classical";
export interface MetProfile {
  readonly name: string;
  readonly lufs: Range;
  readonly rms: Range;
  readonly peak: Range;
  readonly corr: Range;
  readonly gcorr: readonly [Range, Range, Range];
  readonly lr: Range;
  readonly sm: Range;
  readonly vr: Range;
  readonly vbr: Range;
  readonly plr: Range;
  readonly lra: Range;
  readonly crest: Range;
  readonly overs: Range;
  readonly fold: Range;
  readonly spread: readonly Range[];
  readonly tonal: readonly (readonly [number, number])[];
  readonly tw: number;
}
const TONAL_STD: readonly (readonly [number, number])[] = [[20, -28], [25, -22], [31.5, -15], [40, -7], [50, -1], [63, 3], [80, 5], [100, 6], [125, 6.5], [160, 6], [200, 5], [250, 3.5], [315, 2.5], [400, 1.5], [500, 1], [630, 0.5], [800, 0], [1000, 0], [1250, -0.5], [1600, -1.2], [2000, -1.8], [2500, -2.5], [3150, -3], [4000, -3.7], [5000, -4.5], [6300, -5.5], [8000, -7], [10000, -9], [12500, -12], [16000, -17], [20000, -24]];
/** The artifact's profiles: illustrative placeholders, not measured from real catalogues
 *  (docs/spec/gaps.md, "Master Metrics after the Metrics artifact"). */
export const MET_PROFILES: Readonly<Record<MetProfileId, MetProfile>> = {
  stream: {
    name: "Streaming", lufs: [-15, -12], rms: [-18, -14], peak: [-2, -0.9], corr: [0.3, 1], gcorr: [[0.85, 1], [0.4, 1], [0.1, 1]], lr: [-1.2, 1.2], sm: [-16, -6], vr: [-4, 0], vbr: [-6, -1], plr: [8, 13.5], lra: [4, 10], crest: [10, 17], overs: [0, 0], fold: [-1.5, 0],
    spread: [[12, 36], [10, 26], [6, 16], [6, 15], [8, 17], [10, 21], [12, 26], [12, 28]], tonal: TONAL_STD, tw: 3,
  },
  loud: {
    name: "Loud pop", lufs: [-10, -7], rms: [-13, -9], peak: [-1.2, -0.1], corr: [0.3, 1], gcorr: [[0.85, 1], [0.4, 1], [0.1, 1]], lr: [-1.2, 1.2], sm: [-16, -6], vr: [-4, 0], vbr: [-6, -1], plr: [6, 9.5], lra: [2, 6], crest: [8, 12], overs: [0, 3], fold: [-1.5, 0],
    spread: [[7, 22], [6, 16], [4, 10], [4, 10], [5, 11], [6, 13], [7, 16], [7, 17]], tonal: TONAL_STD.map(([f, v]) => [f, v + (f > 3000 ? 1.2 : 0)] as const), tw: 3,
  },
  dyn: {
    name: "Dynamic and acoustic", lufs: [-21, -15], rms: [-24, -18], peak: [-6, -1], corr: [0.2, 1], gcorr: [[0.8, 1], [0.3, 1], [0, 1]], lr: [-1.5, 1.5], sm: [-18, -5], vr: [-5, 1], vbr: [-7, 0], plr: [12, 20], lra: [7, 16], crest: [14, 22], overs: [0, 0], fold: [-2, 0],
    spread: [[16, 46], [13, 34], [9, 22], [9, 21], [11, 23], [13, 28], [16, 34], [16, 36]], tonal: TONAL_STD.map(([f, v]) => [f, v - (f < 100 ? 2.5 : 0)] as const), tw: 4,
  },
  // Version 8 (owner's list: "more built-in profiles"). Illustrative like the three above, except
  // the loudness and peak targets of Broadcast (EBU R 128: −23 LUFS, −1 dBTP) and Podcast and
  // speech (−16 LUFS, −1 dBTP), which are published targets.
  hiphop: {
    name: "Hip-hop and R&B", lufs: [-11, -8], rms: [-14, -10], peak: [-1.2, -0.1], corr: [0.4, 1], gcorr: [[0.9, 1], [0.5, 1], [0.1, 1]], lr: [-1, 1], sm: [-18, -8], vr: [-3, 1], vbr: [-5, 0], plr: [7, 10.5], lra: [3, 7], crest: [8, 13], overs: [0, 2], fold: [-1.5, 0],
    spread: [[6, 18], [6, 16], [5, 12], [5, 12], [6, 13], [7, 15], [8, 18], [8, 19]], tonal: TONAL_STD.map(([f, v]) => [f, v + (f <= 80 ? 3 : f <= 160 ? 1.5 : 0)] as const), tw: 3,
  },
  club: {
    name: "Electronic and club", lufs: [-9, -6], rms: [-12, -8], peak: [-1, -0.1], corr: [0.4, 1], gcorr: [[0.95, 1], [0.5, 1], [0.1, 1]], lr: [-1, 1], sm: [-16, -6], vr: [-5, -1], vbr: [-7, -2], plr: [6, 9], lra: [2, 6], crest: [7, 11], overs: [0, 3], fold: [-1, 0],
    spread: [[5, 16], [5, 14], [4, 10], [4, 10], [5, 11], [6, 13], [7, 15], [7, 16]], tonal: TONAL_STD.map(([f, v]) => [f, v + (f <= 63 ? 3.5 : f <= 125 ? 2 : f > 5000 ? 1 : 0)] as const), tw: 3,
  },
  rock: {
    name: "Rock and metal", lufs: [-11, -8], rms: [-13, -10], peak: [-1.2, -0.1], corr: [0.3, 1], gcorr: [[0.85, 1], [0.4, 1], [0.1, 1]], lr: [-1.2, 1.2], sm: [-14, -5], vr: [-4, 0], vbr: [-6, -1], plr: [6.5, 10], lra: [3, 7], crest: [8, 12], overs: [0, 2], fold: [-1.5, 0],
    spread: [[7, 20], [6, 15], [4, 10], [4, 10], [5, 11], [6, 13], [7, 16], [7, 17]], tonal: TONAL_STD.map(([f, v]) => [f, v + (f >= 1600 && f <= 5000 ? 1 : f < 50 ? -2 : 0)] as const), tw: 3,
  },
  broadcast: {
    name: "Broadcast (EBU R 128)", lufs: [-24, -22], rms: [-27, -21], peak: [-6, -1], corr: [0.3, 1], gcorr: [[0.85, 1], [0.4, 1], [0.1, 1]], lr: [-1.5, 1.5], sm: [-18, -6], vr: [-4, 2], vbr: [-6, 1], plr: [12, 20], lra: [5, 15], crest: [13, 21], overs: [0, 0], fold: [-1.5, 0],
    spread: [[14, 42], [12, 32], [8, 20], [8, 19], [10, 21], [12, 26], [14, 32], [14, 34]], tonal: TONAL_STD, tw: 4,
  },
  podcast: {
    name: "Podcast and speech", lufs: [-17, -15], rms: [-20, -16], peak: [-3, -1], corr: [0.6, 1], gcorr: [[0.9, 1], [0.6, 1], [0.3, 1]], lr: [-1, 1], sm: [-30, -10], vr: [0, 6], vbr: [-2, 4], plr: [10, 15], lra: [3, 8], crest: [11, 18], overs: [0, 0], fold: [-1, 0],
    spread: [[10, 30], [8, 22], [6, 15], [6, 15], [7, 16], [8, 19], [10, 22], [10, 24]], tonal: TONAL_STD.map(([f, v]) => [f, v - (f < 100 ? 6 : f < 160 ? 2 : 0) + (f >= 1600 && f <= 4000 ? 1.5 : 0)] as const), tw: 4,
  },
  classical: {
    name: "Classical and film score", lufs: [-24, -16], rms: [-27, -19], peak: [-6, -1], corr: [0.1, 1], gcorr: [[0.7, 1], [0.2, 1], [-0.1, 1]], lr: [-1.5, 1.5], sm: [-14, -3], vr: [-6, 2], vbr: [-8, 1], plr: [14, 24], lra: [10, 22], crest: [16, 26], overs: [0, 0], fold: [-2.5, 0],
    spread: [[18, 50], [15, 38], [10, 25], [10, 24], [12, 26], [15, 31], [18, 38], [18, 40]], tonal: TONAL_STD.map(([f, v]) => [f, v - (f < 63 ? 3 : 0) - (f > 8000 ? 1.5 : 0)] as const), tw: 4,
  },
};
export const MET_PROFILE_IDS: readonly MetProfileId[] = ["stream", "loud", "dyn", "hiphop", "club", "rock", "broadcast", "podcast", "classical"];
export const metTypicalWidth = (p: MetProfile, f: number): number => p.tw + (f < 40 ? 4 : f < 63 || f > 10000 ? 3 : f < 100 || f > 6300 ? 1.5 : 0);
export function metTypicalCurve(p: MetProfile): Float64Array {
  const a = p.tonal;
  const o = new Float64Array(MET_T3);
  for (let j = 0; j < MET_T3; j++) {
    const f = metT3f(j);
    let k = 0;
    while (k < a.length - 2 && f > a[k + 1]![0]) k++;
    const [f0, v0] = a[k]!;
    const [f1, v1] = a[k + 1]!;
    const u = clamp(Math.log(f / f0) / Math.log(f1 / f0), 0, 1);
    o[j] = v0 + (v1 - v0) * u;
  }
  let s = 0;
  let c = 0;
  for (let j = 11; j <= 23; j++) {
    s += o[j]!;
    c++;
  }
  const m = s / c;
  for (let j = 0; j < MET_T3; j++) o[j] = o[j]! - m;
  return o;
}

// ---------- the reading, with the artifact's names ----------

export interface MetBands {
  readonly pk: readonly Float64Array[];
  readonly pw: readonly Float64Array[];
  readonly LL: readonly Float64Array[];
  readonly RR: readonly Float64Array[];
  readonly LR: readonly Float64Array[];
}
export interface MetSpec {
  readonly N: number;
  readonly hop: number;
  readonly nfr: number;
  readonly nb: number;
  readonly group: number;
  readonly nblk: number;
  readonly P: Float32Array;
  readonly bandE: Float32Array;
}
/** A reading as the statistics read it. */
export interface MetA {
  readonly rate: number;
  readonly nseg: number;
  /** The artifact's loop: windows wrap around its end. A song's do not. */
  readonly looped: boolean;
  readonly estimate: boolean;
  readonly pKL: Float64Array;
  readonly pKR: Float64Array;
  readonly pKM: Float64Array;
  readonly pKS: Float64Array;
  readonly pUL: Float64Array;
  readonly pUR: Float64Array;
  readonly cLR: Float64Array;
  readonly pV: Float64Array;
  readonly pRest: Float64Array;
  readonly pVb: Float64Array;
  readonly pRb: Float64Array;
  readonly spk: Float64Array;
  readonly tpSeg: Float64Array;
  readonly ovr1: Float64Array;
  readonly clips: number;
  readonly dc: readonly [number, number];
  readonly bands: MetBands;
  readonly spec: MetSpec;
}

/** The engine's reading under the artifact's names. */
export function metAOf(s: MetricsSong, looped = false): MetA {
  const n = s.nseg;
  const row = (r: number) => s.rows.subarray(r * n, (r + 1) * n);
  const band = (b: number, r: number) => s.bands.subarray((b * 5 + r) * n, (b * 5 + r + 1) * n);
  const all = (r: number) => Array.from({ length: MET_NBAND }, (_, b) => band(b, r));
  return {
    rate: s.rate, nseg: n, looped, estimate: s.estimate,
    pKL: row(0), pKR: row(1), pKM: row(2), pKS: row(3), pUL: row(4), pUR: row(5), cLR: row(6), pV: row(7), pRest: row(8), pVb: row(9), pRb: row(10), spk: row(11), tpSeg: row(12), ovr1: row(13),
    clips: s.clips, dc: s.dc,
    bands: { pk: all(0), pw: all(1), LL: all(2), RR: all(3), LR: all(4) },
    spec: { N: s.sn, hop: s.hop, nfr: s.nfr, nb: s.nb, group: s.group, nblk: s.nblk, P: s.spec, bandE: s.bandE },
  };
}

// ---------- statistics for any scope ----------

/** A scope: segments k0 to k1 − 1. `circ` is the artifact's whole loop (windows wrap); `live` the
 *  value now, k1 − 1 being the segment under the playhead. */
export interface MetScope {
  readonly k0: number;
  readonly k1: number;
  readonly circ: boolean;
  readonly live: boolean;
}

const at = (arr: ArrayLike<number>, k: number, wrap: boolean): number => {
  const n = arr.length;
  if (wrap) return arr[((k % n) + n) % n]!;
  return k >= 0 && k < n ? arr[k]! : 0;
};
/** The mean of the last W segments up to each one (before the song: silence). */
function trail(arr: ArrayLike<number>, W: number, wrap: boolean): Float64Array {
  const n = arr.length;
  const o = new Float64Array(n);
  let s = 0;
  if (wrap) {
    for (let j = 0; j < W; j++) s += at(arr, -j, true);
    o[0] = s / W;
    for (let k = 1; k < n; k++) {
      s += arr[k]! - at(arr, k - W, true);
      o[k] = s / W;
    }
    return o;
  }
  for (let k = 0; k < n; k++) {
    s += arr[k]!;
    if (k - W >= 0) s -= arr[k - W]!;
    o[k] = s / W;
  }
  return o;
}
function trailMax(arr: ArrayLike<number>, W: number, wrap: boolean): Float64Array {
  const n = arr.length;
  const o = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let m = 0;
    for (let j = 0; j < W; j++) {
      const v = at(arr, k - j, wrap);
      if (v > m) m = v;
    }
    o[k] = m;
  }
  return o;
}
const ratioDb = (a: number, b: number, g: number) => (g < -70 ? NaN : metDbp(a) - metDbp(b));

type Series = Readonly<Record<MetRowKey, Float64Array>>;
export interface MetDerived {
  readonly seg: Float64Array;
  readonly fold: Float64Array;
  readonly corr: Float64Array;
  readonly gcorr: readonly Float64Array[];
  readonly gLRdb: readonly Float64Array[];
  readonly gSMdb: readonly Float64Array[];
  readonly W: Readonly<Record<MetW, Series>>;
  readonly cum: Readonly<Record<"seg" | "uL" | "uR" | "kL" | "kR" | "kM" | "kS" | "v" | "r" | "vb" | "rb", Float64Array>>;
  readonly pkCum: Float64Array;
}
const DER = new WeakMap<MetA, MetDerived>();
/** The stereo groups: low (bands 0–1), mid (2–5) and high (6–7). */
export const MET_GROUPS = [[0, 1], [2, 3, 4, 5], [6, 7]] as const;

/** Every windowed series of a reading, worked out once (the artifact's `derive`). */
export function metDerive(A: MetA): MetDerived {
  const had = DER.get(A);
  if (had) return had;
  const n = A.nseg;
  const wrap = A.looped;
  const seg = new Float64Array(n);
  for (let k = 0; k < n; k++) seg[k] = A.pKL[k]! + A.pKR[k]!;
  const fold = new Float64Array(n);
  for (let k = 0; k < n; k++) fold[k] = 2 * A.pKM[k]!;
  const bandSum = (bs: readonly number[], key: keyof MetBands) => {
    const o = new Float64Array(n);
    for (const b of bs) {
      const a = A.bands[key][b]!;
      for (let k = 0; k < n; k++) o[k] = o[k]! + a[k]!;
    }
    return o;
  };
  const gLL = MET_GROUPS.map((g) => bandSum(g, "LL"));
  const gRR = MET_GROUPS.map((g) => bandSum(g, "RR"));
  const gLR = MET_GROUPS.map((g) => bandSum(g, "LR"));
  const corr = (ll: Float64Array, rr: Float64Array, lr: Float64Array, W: number) => {
    const a = trail(ll, W, wrap);
    const b = trail(rr, W, wrap);
    const c = trail(lr, W, wrap);
    const o = new Float64Array(n);
    for (let k = 0; k < n; k++) o[k] = a[k]! * b[k]! > 1e-18 ? clamp(c[k]! / Math.sqrt(a[k]! * b[k]!), -1, 1) : NaN;
    return o;
  };
  const gLRdb = MET_GROUPS.map((_, i) => {
    const a = trail(gLL[i]!, 10, wrap);
    const b = trail(gRR[i]!, 10, wrap);
    const o = new Float64Array(n);
    for (let k = 0; k < n; k++) o[k] = a[k]! + b[k]! > 1e-18 ? metDbp(a[k]!) - metDbp(b[k]!) : NaN;
    return o;
  });
  const gSMdb = MET_GROUPS.map((_, i) => {
    const a = trail(gLL[i]!, 10, wrap);
    const b = trail(gRR[i]!, 10, wrap);
    const c = trail(gLR[i]!, 10, wrap);
    const o = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const M = (a[k]! + b[k]! + 2 * c[k]!) / 4;
      const S = (a[k]! + b[k]! - 2 * c[k]!) / 4;
      o[k] = M + S > 1e-18 ? metDbp(S) - metDbp(M) : NaN;
    }
    return o;
  });
  const W = {} as Record<MetW, Series>;
  for (const w of MET_WS) {
    const sKL = trail(A.pKL, w, wrap);
    const sKR = trail(A.pKR, w, wrap);
    const sKM = trail(A.pKM, w, wrap);
    const sKS = trail(A.pKS, w, wrap);
    const uL = trail(A.pUL, w, wrap);
    const uR = trail(A.pUR, w, wrap);
    const sV = trail(A.pV, w, wrap);
    const sR = trail(A.pRest, w, wrap);
    const sVb = trail(A.pVb, w, wrap);
    const sRb = trail(A.pRb, w, wrap);
    const pk = trailMax(A.tpSeg, w, wrap);
    const o = { lufs: new Float64Array(n), rms: new Float64Array(n), peak: new Float64Array(n), lr: new Float64Array(n), sm: new Float64Array(n), vr: new Float64Array(n), vbr: new Float64Array(n) };
    for (let k = 0; k < n; k++) {
      const tot = sKL[k]! + sKR[k]!;
      const g = metDbOf(tot);
      o.lufs[k] = g;
      o.rms[k] = metDbp((uL[k]! + uR[k]!) / 2);
      o.peak[k] = 20 * Math.log10(pk[k]! + 1e-9);
      o.lr[k] = ratioDb(sKL[k]!, sKR[k]!, g);
      o.sm[k] = ratioDb(sKS[k]!, sKM[k]!, g);
      o.vr[k] = ratioDb(sV[k]!, sR[k]!, metDbOf(sV[k]!));
      o.vbr[k] = metDbp(sVb[k]!) < -80 ? NaN : metDbp(sVb[k]!) - metDbp(sRb[k]!);
    }
    W[w] = o;
  }
  const cumOf = (a: Float64Array) => {
    const o = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) o[k + 1] = o[k]! + a[k]!;
    return o;
  };
  const cum = { seg: cumOf(seg), uL: cumOf(A.pUL), uR: cumOf(A.pUR), kL: cumOf(A.pKL), kR: cumOf(A.pKR), kM: cumOf(A.pKM), kS: cumOf(A.pKS), v: cumOf(A.pV), r: cumOf(A.pRest), vb: cumOf(A.pVb), rb: cumOf(A.pRb) };
  const pkCum = new Float64Array(n);
  let m = 0;
  for (let k = 0; k < n; k++) {
    if (A.tpSeg[k]! > m) m = A.tpSeg[k]!;
    pkCum[k] = m;
  }
  const d: MetDerived = { seg, fold, corr: corr(A.pUL, A.pUR, A.cLR, 10), gcorr: MET_GROUPS.map((_, i) => corr(gLL[i]!, gRR[i]!, gLR[i]!, 10)), gLRdb, gSMdb, W, cum, pkCum };
  DER.set(A, d);
  return d;
}

/** Gated integrated loudness of segments k0 to k1 − 1 (circ: the whole loop, blocks wrapping). */
export function metIntegSeg(seg: ArrayLike<number>, k0: number, k1: number, circ: boolean): number {
  const n = seg.length;
  const z: number[] = [];
  if (circ) {
    for (let k = 0; k < n; k++) z.push((seg[k]! + seg[(k + 1) % n]! + seg[(k + 2) % n]! + seg[(k + 3) % n]!) / 4);
  } else {
    if (k1 - k0 < 4) {
      let s = 0;
      for (let k = k0; k < k1; k++) s += seg[k]!;
      return metDbOf(s / Math.max(1, k1 - k0));
    }
    for (let k = k0; k + 4 <= k1; k++) z.push((seg[k]! + seg[k + 1]! + seg[k + 2]! + seg[k + 3]!) / 4);
  }
  let s = 0;
  let c = 0;
  for (const v of z) {
    if (metDbOf(v) > -70) {
      s += v;
      c++;
    }
  }
  if (!c) return -70;
  const thr = metDbOf(s / c) - 10;
  let s2 = 0;
  let c2 = 0;
  for (const v of z) {
    if (metDbOf(v) > thr) {
      s2 += v;
      c2++;
    }
  }
  return c2 ? metDbOf(s2 / c2) : -70;
}

/** Loudness range of segments k0 to k1 − 1 (EBU 3342: 3 s windows, relative gate −20 LU, 10th
 *  to 95th percentile); null when shorter than 3 s. */
export function metLraSeg(seg: ArrayLike<number>, k0: number, k1: number, circ: boolean): number | null {
  const n = seg.length;
  const w = 30;
  const z: number[] = [];
  if (circ) {
    for (let k = 0; k < n; k++) {
      let t = 0;
      for (let j = 0; j < w; j++) t += seg[(k + j) % n]!;
      z.push(t / w);
    }
  } else {
    if (k1 - k0 < w) return null;
    for (let k = k0; k + w <= k1; k++) {
      let t = 0;
      for (let j = 0; j < w; j++) t += seg[k + j]!;
      z.push(t / w);
    }
  }
  let s = 0;
  let c = 0;
  for (const v of z) {
    if (metDbOf(v) > -70) {
      s += v;
      c++;
    }
  }
  if (c < 2) return 0;
  const thr = metDbOf(s / c) - 20;
  const a: number[] = [];
  for (const v of z) {
    const g = metDbOf(v);
    if (g > thr) a.push(g);
  }
  if (a.length < 2) return 0;
  a.sort((p, q) => p - q);
  return metPct(a, 0.95) - metPct(a, 0.1);
}

export function metPct(a: readonly number[], q: number): number {
  if (!a.length) return NaN;
  const i = q * (a.length - 1);
  const j = Math.floor(i);
  const f = i - j;
  return a[j]! * (1 - f) + a[Math.min(j + 1, a.length - 1)]! * f;
}
const sortedFinite = (arr: readonly number[]) => {
  const o: number[] = [];
  for (const v of arr) if (v === v && v > -200) o.push(v);
  o.sort((a, b) => a - b);
  return o;
};
/** The segments at which a window of W segments lies wholly inside the scope (the whole loop
 *  wraps). */
export function metIdxOf(sc: MetScope, W: number, n: number): number[] {
  const o: number[] = [];
  if (sc.circ) {
    for (let k = 0; k < n; k++) o.push(k);
    return o;
  }
  const a = sc.k0 + W - 1;
  const b = sc.k1;
  if (b <= a) {
    o.push(Math.max(sc.k0, sc.k1 - 1));
    return o;
  }
  for (let k = a; k < b; k++) o.push(k);
  return o;
}

export type MetTable = Readonly<Record<MetRowKey, readonly [number, number, number, number]>>;
/** The table: for each row, the 100 ms, 400 ms and 3 s windows and the total. Live: the value
 *  now and the running total since the start; otherwise the loudest window for the level rows,
 *  the median window for the balance rows, and the total over the scope. */
export function metTableOf(A: MetA, sc: MetScope): MetTable {
  const d = metDerive(A);
  const n = A.nseg;
  const rows = {} as Record<MetRowKey, [number, number, number, number]>;
  const tot = (k0: number, k1: number, circ: boolean): Record<MetRowKey, number> => {
    const c = d.cum;
    const sum = (a: Float64Array) => (circ ? a[n]! : a[k1]! - a[k0]!);
    const cnt = circ ? n : k1 - k0;
    const o = {} as Record<MetRowKey, number>;
    o.lufs = metIntegSeg(d.seg, k0, k1, circ);
    o.rms = metDbp((sum(c.uL) + sum(c.uR)) / 2 / cnt);
    let pk = 0;
    for (let k = k0; k < k1; k++) if (A.tpSeg[k]! > pk) pk = A.tpSeg[k]!;
    if (circ) {
      pk = 0;
      for (let k = 0; k < n; k++) if (A.tpSeg[k]! > pk) pk = A.tpSeg[k]!;
    }
    o.peak = 20 * Math.log10(pk + 1e-9);
    const kl = sum(c.kL);
    const kr = sum(c.kR);
    const km = sum(c.kM);
    const ks = sum(c.kS);
    const v = sum(c.v);
    const r = sum(c.r);
    const vb = sum(c.vb);
    const rb = sum(c.rb);
    const g = metDbOf((kl + kr) / cnt);
    o.lr = ratioDb(kl, kr, g);
    o.sm = ratioDb(ks, km, g);
    o.vr = ratioDb(v, r, metDbOf(v / cnt));
    o.vbr = metDbp(vb / cnt) < -80 ? NaN : metDbp(vb) - metDbp(rb);
    return o;
  };
  if (sc.live) {
    const k = sc.k1 - 1;
    const T = tot(0, k + 1, false);
    for (const key of MET_ROWKEYS) rows[key] = [d.W[1][key][k]!, d.W[4][key][k]!, d.W[30][key][k]!, T[key]];
  } else {
    const T = tot(sc.k0, sc.k1, sc.circ);
    for (const key of MET_ROWKEYS) {
      const r: number[] = [];
      for (const W of MET_WS) {
        const vals = metIdxOf(sc, W, n).map((k) => d.W[W][key][k]!).filter((v) => v === v);
        if (!vals.length) r.push(NaN);
        else if (LEVELROWS[key]) r.push(Math.max(...vals));
        else {
          vals.sort((a, b) => a - b);
          r.push(metPct(vals, 0.5));
        }
      }
      rows[key] = [r[0]!, r[1]!, r[2]!, T[key]];
    }
  }
  return rows;
}

export interface MetTiles {
  readonly lufs: number;
  readonly lra: number | null;
  readonly plr: number;
  readonly crest: number;
  readonly overs: number;
  readonly dc: number;
  readonly fold: number;
  readonly tp: number;
  readonly clips: number;
}
/** The tiles: loudness range, peak to loudness, crest, overs, DC and mono fold. */
export function metTilesOf(A: MetA, sc: MetScope): MetTiles {
  const d = metDerive(A);
  const n = A.nseg;
  const k0 = sc.live ? 0 : sc.k0;
  const k1 = sc.k1;
  const circ = !sc.live && sc.circ;
  const li = metIntegSeg(d.seg, k0, k1, circ);
  const lra = metLraSeg(d.seg, k0, k1, circ);
  let pk = 0;
  let spk = 0;
  let ov = 0;
  const lo = circ ? 0 : k0;
  const hi = circ ? n : k1;
  for (let k = lo; k < hi; k++) {
    if (A.tpSeg[k]! > pk) pk = A.tpSeg[k]!;
    if (A.spk[k]! > spk) spk = A.spk[k]!;
    ov += A.ovr1[k]!;
  }
  const tp = 20 * Math.log10(pk + 1e-9);
  const sp = 20 * Math.log10(spk + 1e-9);
  let u = 0;
  for (let k = lo; k < hi; k++) u += (A.pUL[k]! + A.pUR[k]!) / 2;
  const rms = metDbp(u / (hi - lo));
  const fold = metIntegSeg(d.fold, k0, k1, circ) - li;
  return { lufs: li, lra, plr: tp - li, crest: sp - rms, overs: ov, dc: 20 * Math.log10(Math.max(Math.abs(A.dc[0]), Math.abs(A.dc[1])) + 1e-9), fold, tp, clips: A.clips };
}

export interface MetPick {
  readonly v: number;
  readonly lo: number;
  readonly hi: number;
  readonly min: number;
}
export interface MetStereo {
  readonly corr: MetPick;
  readonly groups: readonly { readonly corr: MetPick; readonly lr: MetPick; readonly sm: MetPick }[];
}
/** The stereo panel: correlation and balance for the three groups and the whole signal. Live:
 *  now (1 s window); otherwise the median over the scope, with the 5th to 95th percentile. */
export function metStereoOf(A: MetA, sc: MetScope): MetStereo {
  const d = metDerive(A);
  const W = 10;
  const pick = (arr: Float64Array): MetPick => {
    if (sc.live) {
      const v = arr[sc.k1 - 1]!;
      return { v, lo: v, hi: v, min: v };
    }
    const vals = sortedFinite(metIdxOf(sc, W, A.nseg).map((k) => arr[k]!));
    return { v: metPct(vals, 0.5), lo: metPct(vals, 0.05), hi: metPct(vals, 0.95), min: vals.length ? vals[0]! : NaN };
  };
  return { corr: pick(d.corr), groups: [0, 1, 2].map((g) => ({ corr: pick(d.gcorr[g]!), lr: pick(d.gLRdb[g]!), sm: pick(d.gSMdb[g]!) })) };
}

export type MetDMode = "pk" | "rms";
/** One band's level per window over the scope, sorted: the peak or the power per window (dB). */
export function metBandSeries(A: MetA, b: number, W: number, mode: MetDMode, sc: MetScope): number[] {
  const arr = mode === "pk" ? A.bands.pk[b]! : A.bands.pw[b]!;
  const o: number[] = [];
  for (const k of metIdxOf(sc, W, A.nseg)) {
    let v: number;
    if (mode === "pk") {
      let m = 0;
      for (let j = 0; j < W; j++) {
        const x = at(arr, k - j, A.looped);
        if (x > m) m = x;
      }
      v = 20 * Math.log10(m + 1e-9);
    } else {
      let s = 0;
      for (let j = 0; j < W; j++) s += at(arr, k - j, A.looped);
      v = metDbp(s / W);
    }
    o.push(v);
  }
  o.sort((a, b2) => a - b2);
  return o;
}
export interface MetDist {
  readonly v: readonly number[];
  readonly q: readonly [number, number, number, number, number];
  readonly spread: number;
}
export function metDistOf(A: MetA, W: number, mode: MetDMode, sc: MetScope): MetDist[] {
  const out: MetDist[] = [];
  for (let b = 0; b < MET_NBAND; b++) {
    const v = metBandSeries(A, b, W, mode, sc);
    out.push({ v, q: [metPct(v, 0.05), metPct(v, 0.25), metPct(v, 0.5), metPct(v, 0.75), metPct(v, 0.95)], spread: metPct(v, 0.95) - metPct(v, 0.1) });
  }
  return out;
}

/** The spectrum frames whose centres lie between t0 and t1 seconds into the reading, or the one
 *  nearest the middle. */
export function metFramesOf(A: MetA, t0: number, t1: number): [number, number] {
  const sp = A.spec;
  const tc = (f: number) => (f * sp.hop + sp.N / 2) / A.rate;
  return pickRun(sp.nfr, tc, t0, t1);
}
/** The same for the resonances' blocks (a block's centre is its frames'). */
export function metBlocksOf(A: MetA, t0: number, t1: number): [number, number] {
  const sp = A.spec;
  const tc = (b: number) => {
    const f0 = b * sp.group;
    const f1 = Math.min(sp.nfr, f0 + sp.group) - 1;
    return (((f0 + f1) / 2) * sp.hop + sp.N / 2) / A.rate;
  };
  return pickRun(sp.nblk, tc, t0, t1);
}
function pickRun(n: number, tc: (i: number) => number, t0: number, t1: number): [number, number] {
  let f0 = -1;
  let f1 = -1;
  for (let f = 0; f < n; f++) {
    const c = tc(f);
    if (c >= t0 && c <= t1) {
      if (f0 < 0) f0 = f;
      f1 = f;
    }
  }
  if (f0 < 0) {
    const mid = (t0 + t1) / 2;
    let best = 0;
    let bd = 1e9;
    for (let f = 0; f < n; f++) {
      const dd = Math.abs(tc(f) - mid);
      if (dd < bd) {
        bd = dd;
        best = f;
      }
    }
    f0 = f1 = best;
  }
  return [f0, f1];
}

/** Tonal balance over frames f0 to f1: level per third octave in dB, aligned on the 250 Hz to
 *  4 kHz average. */
export function metTonalOf(A: MetA, f0: number, f1: number): Float64Array {
  const sp = A.spec;
  const o = new Float64Array(MET_T3);
  for (let j = 0; j < MET_T3; j++) {
    let s = 0;
    for (let f = f0; f <= f1; f++) s += sp.bandE[f * MET_T3 + j]!;
    o[j] = metDbp(s / (f1 - f0 + 1));
  }
  let m = 0;
  for (let j = 11; j <= 23; j++) m += o[j]!;
  m /= 13;
  for (let j = 0; j < MET_T3; j++) o[j] = o[j]! - m;
  return o;
}

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export function metNoteOf(f: number): string {
  const m = 69 + 12 * Math.log2(f / 440);
  const r = Math.round(m);
  const c = Math.round((m - r) * 100);
  return NOTES[((r % 12) + 12) % 12]! + (Math.floor(r / 12) - 1) + (Math.abs(c) <= 20 ? "" : (c > 0 ? " +" : " ") + c + "c");
}

export interface MetRes {
  readonly i: number;
  readonly f: number;
  readonly exc: number;
  readonly wo: number;
  readonly q: number;
  readonly pers: number;
  readonly note: string;
}
export interface MetResonances {
  readonly exc: Float32Array;
  readonly df: number;
  readonly list: readonly MetRes[];
}
/** Resonances: peaks of the long-term spectrum against their surroundings (the power in a sixth
 *  of an octave against the rest of two thirds), and how much of the time each stands out, over
 *  blocks b0 to b1 (each counted by its frames). */
export function metResonancesOf(A: MetA, b0: number, b1: number, sens: number): MetResonances {
  const sp = A.spec;
  const nb = sp.nb;
  const df = A.rate / sp.N;
  const P = sp.P;
  const avg = new Float64Array(nb);
  const frames = (b: number) => Math.min(sp.nfr, (b + 1) * sp.group) - b * sp.group;
  let nf = 0;
  for (let b = b0; b <= b1; b++) {
    const o = b * nb;
    const w = frames(b);
    nf += w;
    for (let i = 0; i < nb; i++) avg[i] = avg[i]! + P[o + i]! * w;
  }
  const cs = new Float64Array(nb + 1);
  for (let i = 0; i < nb; i++) {
    avg[i] = avg[i]! / nf;
    cs[i + 1] = cs[i]! + avg[i]!;
  }
  const RF = Math.pow(2, 1 / 12);
  const RC = Math.pow(2, 1 / 3);
  const exc = new Float32Array(nb);
  const lo = (i: number, r: number, m: number) => Math.max(0, Math.min(Math.floor(i / r), i - m));
  const hi = (i: number, r: number, m: number) => Math.min(nb - 1, Math.max(Math.ceil(i * r), i + m));
  for (let i = 1; i < nb; i++) {
    const a = lo(i, RF, 2);
    const b = hi(i, RF, 2);
    const c = lo(i, RC, 6);
    const d = hi(i, RC, 6);
    const fs = cs[b + 1]! - cs[a]!;
    const fn = b - a + 1;
    const bs = cs[d + 1]! - cs[c]! - fs;
    const bn = d - c + 1 - fn;
    exc[i] = bn > 0 ? metDbp(fs / fn) - metDbp(bs / bn) : 0;
  }
  const i0 = Math.ceil(40 / df);
  const i1 = Math.min(nb - 2, Math.floor(16000 / df));
  const cand: { i: number; f: number; exc: number; wo: number; q: number; pers: number; note: string }[] = [];
  for (let i = i0; i <= i1; i++) {
    const e = exc[i]!;
    if (e < sens) continue;
    const w = Math.max(3, Math.ceil(i * (RF - 1)));
    let top = true;
    for (let j = Math.max(1, i - w); j <= Math.min(nb - 1, i + w); j++) {
      if (j !== i && exc[j]! > e) {
        top = false;
        break;
      }
    }
    if (!top) continue;
    let l = i;
    let r = i;
    while (l > 1 && exc[l]! > e - 3) l--;
    while (r < nb - 2 && exc[r]! > e - 3) r++;
    const wo = Math.log2(Math.max(r, i + 1) / Math.max(l, 1));
    cand.push({ i, f: i * df, exc: e, wo, q: Math.max(1, 1.44 / Math.max(wo, 0.05)), pers: 0, note: "" });
  }
  cand.sort((a, b) => b.exc - a.exc);
  const keep: typeof cand = [];
  for (const c of cand) {
    if (keep.every((k) => Math.abs(Math.log2(c.f / k.f)) > 1 / 6)) keep.push(c);
    if (keep.length >= 10) break;
  }
  for (const c of keep) {
    const a = lo(c.i, RF, 2);
    const b = hi(c.i, RF, 2);
    const cc = lo(c.i, RC, 6);
    const d = hi(c.i, RC, 6);
    const need = Math.max(2, c.exc * 0.5);
    let cnt = 0;
    for (let bl = b0; bl <= b1; bl++) {
      const o = bl * nb;
      let fs = 0;
      let all = 0;
      for (let i = cc; i <= d; i++) {
        const v = P[o + i]!;
        all += v;
        if (i >= a && i <= b) fs += v;
      }
      const fn = b - a + 1;
      const bn = d - cc + 1 - fn;
      if (bn > 0 && metDbp(fs / fn) - metDbp((all - fs) / bn) >= need) cnt += frames(bl);
    }
    c.pers = cnt / nf;
    c.note = metNoteOf(c.f);
  }
  keep.sort((a, b) => Number(b.pers >= 0.6) - Number(a.pers >= 0.6) || b.exc - a.exc);
  return { exc, df, list: keep };
}

// ---------- scopes and all the numbers of one reading ----------

export type MetScopeId = "live" | "sel" | "whole";
/** A selection in segments. */
export interface MetSel {
  readonly k0: number;
  readonly k1: number;
}
export interface MetScopes {
  readonly live: boolean;
  /** The table's and tiles' scope; `sw` the frequency and dynamics panels' (the last 6 s live). */
  readonly sc: MetScope;
  readonly sw: MetScope;
  readonly t0: number;
  readonly t1: number;
  readonly label: string;
}
/** The scope of every panel (the artifact's `scopes`): `t` is the playhead in seconds into the
 *  reading. A song's whole scope does not wrap. */
export function metScopes(A: MetA, scope: MetScopeId, sel: MetSel | null, t: number): MetScopes {
  const n = A.nseg;
  const dur = (n * MET_SEGT);
  if (scope === "live") {
    const k = clamp(Math.floor(t / MET_SEGT), 0, n - 1);
    return { live: true, sc: { live: true, circ: false, k0: 0, k1: k + 1 }, sw: { live: false, circ: false, k0: Math.max(0, k + 1 - 60), k1: k + 1 }, t0: Math.max(0, t - 6), t1: Math.max(t, 0.1), label: "Live, last 6 s" };
  }
  if (scope === "sel" && sel) {
    const sc = { live: false, circ: false, k0: sel.k0, k1: sel.k1 };
    return { live: false, sc, sw: sc, t0: sel.k0 * MET_SEGT, t1: sel.k1 * MET_SEGT, label: `Selection ${(sel.k0 * MET_SEGT).toFixed(1)} to ${(sel.k1 * MET_SEGT).toFixed(1)} s` };
  }
  const sc = { live: false, circ: A.looped, k0: 0, k1: n };
  return { live: false, sc, sw: sc, t0: 0, t1: dur, label: A.looped ? "Whole loop" : "Whole song" };
}
/** The same scope on a reference track, which may be longer or shorter than the song: its own
 *  whole song; the selection or the live window where the reference reaches them (cut at its end);
 *  null where it does not, so its column and lines are left out there. */
export function metRefScopes(R: MetA, scope: MetScopeId, sel: MetSel | null, t: number): MetScopes | null {
  const n = R.nseg;
  if (scope === "live") return Math.floor(t / MET_SEGT) < n ? metScopes(R, "live", null, t) : null;
  if (scope === "sel" && sel) return sel.k0 < n ? metScopes(R, "sel", { k0: sel.k0, k1: Math.min(sel.k1, n) }, t) : null;
  return metScopes(R, "whole", null, t);
}
/** A selection as the artifact's `setSel` keeps it: at least half a second, inside the song. */
export function metSel(k0: number, k1: number, n: number): MetSel {
  const a = clamp(Math.round(k0), 0, Math.max(0, n - 5));
  return { k0: a, k1: clamp(Math.round(k1), Math.min(n, a + 5), n) };
}

export interface MetStats {
  readonly table: MetTable;
  readonly tiles: MetTiles;
  readonly stereo: MetStereo;
  readonly dist: readonly MetDist[];
  readonly tonal: Float64Array;
  readonly res: MetResonances;
  readonly f0: number;
  readonly f1: number;
}
/** All the numbers of one reading for a scope (the artifact's `statsFor`). */
export function metStats(A: MetA, sx: MetScopes, dwin: MetW, dmode: MetDMode, sens: number): MetStats {
  const [f0, f1] = metFramesOf(A, sx.t0, sx.t1);
  const [b0, b1] = metBlocksOf(A, sx.t0, sx.t1);
  return { table: metTableOf(A, sx.sc), tiles: metTilesOf(A, sx.sc), stereo: metStereoOf(A, sx.sc), dist: metDistOf(A, dwin, dmode, sx.sw), tonal: metTonalOf(A, f0, f1), res: metResonancesOf(A, b0, b1, sens), f0, f1 };
}
/** The timeline's lanes: short-term loudness, vocal − rest (3 s) and correlation (1 s). */
export function metLanesOf(A: MetA): { readonly lufs: Float64Array; readonly vr: Float64Array; readonly corr: Float64Array } {
  const d = metDerive(A);
  return { lufs: d.W[30].lufs, vr: d.W[30].vr, corr: d.corr };
}

/** The density of a sorted series for the violins (the page's `kde`): a Gaussian kernel at the
 *  rule-of-thumb bandwidth (at least 0.9 dB), every 0.5 dB, scaled to its peak. */
export function metKde(v: readonly number[]): { readonly lo: number; readonly step: number; readonly d: Float32Array } | null {
  const n = v.length;
  if (!n) return null;
  const lo = v[0]! - 3;
  const hi = v[n - 1]! + 3;
  const step = 0.5;
  const m = Math.max(2, Math.ceil((hi - lo) / step));
  const d = new Float32Array(m + 1);
  let mean = 0;
  for (const x of v) mean += x;
  mean /= n;
  let sd = 0;
  for (const x of v) sd += (x - mean) * (x - mean);
  sd = Math.sqrt(sd / n);
  const bw = Math.max(0.9, 1.06 * sd * Math.pow(n, -0.2));
  let mx = 0;
  for (let j = 0; j <= m; j++) {
    const y = lo + j * step;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const z = (y - v[i]!) / bw;
      if (z > -3.5 && z < 3.5) s += Math.exp(-0.5 * z * z);
    }
    d[j] = s;
    if (s > mx) mx = s;
  }
  for (let j = 0; j <= m; j++) d[j] = d[j]! / mx;
  return { lo, step, d };
}

// ---------- numbers and words ----------

export const MET_MINUS = "−";
const rnd = (v: number, d: number) => {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
};
/** A number to `d` places with a true minus; "—" when there is none. */
export const metFmt = (v: number | null | undefined, d = 1): string => {
  if (v == null || v !== v) return "—";
  const r = rnd(v, d);
  return (r < 0 ? MET_MINUS : "") + Math.abs(r).toFixed(d);
};
/** The same with its sign. */
export const metSgn = (v: number | null | undefined, d = 1): string => {
  if (v == null || v !== v) return "—";
  const r = rnd(v, d);
  return (r < 0 ? MET_MINUS : "+") + Math.abs(r).toFixed(d);
};
export const metHz = (f: number): string => (f >= 1000 ? `${rnd(f / 1000, f >= 10000 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`);
export const metInR = (v: number, r: Range): boolean => v >= r[0] - 1e-9 && v <= r[1] + 1e-9;

export interface MetRowDef {
  readonly k: MetRowKey;
  readonly l: string;
  readonly t: string;
  readonly r: Range;
  readonly sg?: true;
  readonly div?: true;
}
/** The table's rows (the page's ROWS). */
export const MET_ROWS: readonly MetRowDef[] = [
  { k: "lufs", l: "LUFS", t: "Loudness, K-weighted (ITU-R BS.1770). 100 ms, 400 ms (momentary) and 3 s (short-term) windows. Integrated is gated.", r: [-24, -4] },
  { k: "rms", l: "RMS, dBFS", t: "Unweighted mean power per channel, in dB below full scale.", r: [-26, -6] },
  { k: "peak", l: "Peak, dBTP", t: "True peak (8× oversampled): the loudest peak inside each window. Integrated shows the highest peak overall.", r: [-6, 0] },
  { k: "lr", l: `L ${MET_MINUS} R, dB`, sg: true, div: true, t: "Loudness of the left channel minus the right (K-weighted). Positive means the left is louder.", r: [-4, 4] },
  { k: "sm", l: `S ${MET_MINUS} M, dB`, sg: true, t: "Loudness of the side signal minus the mid signal. Higher means wider.", r: [-24, 6] },
  { k: "vr", l: `Vocal ${MET_MINUS} rest, LU`, sg: true, t: "Loudness of the vocal feed minus everything else, full band.", r: [-16, 4] },
  { k: "vbr", l: `Vocal ${MET_MINUS} rest, 1–4 kHz`, sg: true, t: "The same between 1 and 4 kHz, where the low end of the rest does not swamp the reading.", r: [-18, 4] },
];
export type MetTileKey = "lra" | "plr" | "crest" | "overs" | "dc" | "fold";
export interface MetTileDef {
  readonly k: MetTileKey;
  readonly l: string;
  readonly u: string;
  readonly r: Range;
  readonly d: number;
  readonly t: string;
}
/** The tiles (the page's TILES). */
export const MET_TILES: readonly MetTileDef[] = [
  { k: "lra", l: "Loudness range", u: " LU", r: [0, 20], d: 1, t: "EBU 3342 loudness range: the spread of short-term loudness, 10th to 95th percentile." },
  { k: "plr", l: "Peak to loudness", u: " dB", r: [4, 22], d: 1, t: "Highest true peak minus integrated loudness." },
  { k: "crest", l: "Crest factor", u: " dB", r: [4, 24], d: 1, t: "Highest sample peak minus RMS." },
  { k: "overs", l: `Overs above ${MET_MINUS}1 dBTP`, u: "", r: [0, 20], d: 0, t: `How many separate times the true peak goes above ${MET_MINUS}1 dBTP (with 0.05 dB of tolerance).` },
  { k: "dc", l: "DC offset", u: " dBFS", r: [-100, -40], d: 0, t: "Mean level of the strongest channel, in dB below full scale." },
  { k: "fold", l: "Mono fold", u: " LU", r: [-8, 1], d: 1, t: "Loudness of the mono sum minus the stereo mix. Negative means the mix loses level when folded to mono." },
];
/** A tile's typical range in a profile (DC's is the page's own). */
export const metTileTyp = (p: MetProfile, k: MetTileKey): Range => (k === "dc" ? [-130, -60] : p[k]);
/** A tile's value as the page writes it. */
export function metTileText(x: MetTileDef, v: number | null): string {
  if (v == null || v !== v) return "—";
  return (x.k === "dc" ? (v < -99 ? `< ${MET_MINUS}99` : metFmt(v, 0)) : x.d === 0 ? String(Math.round(v)) : metFmt(v, x.d)) + x.u;
}
/** The stereo groups' names (the page's GN). */
export const MET_GN = ["Low <150 Hz", "Mid 150 Hz–2.5 kHz", "High >2.5 kHz"] as const;

// ---------- what the window is given ----------

/** What the window plays: the mix, or the reference in its place (the artifact's Hear). View state,
 *  never a step. */
export type MetricsHear = "mix" | "ref";
/** A reference track (the artifact's Reference): a track from the Library's References folder,
 *  read as the mix is (at the project's rate; folded for the Mono format). */
export interface MetricsRefView {
  readonly id: string;
  readonly label: string;
  /** Its reading for the format heard, once it is read. */
  readonly song: MetricsSong | null;
  readonly busy: boolean;
  /** Why it could not be read, or "". */
  readonly err: string;
  /** "first 5 min" when only that much is read. */
  readonly note: string;
}
export type MetricsRefAction = { readonly k: "pick"; readonly name: string; readonly fingerprint: string } | { readonly k: "clear" };
/** What Master Metrics' window shows besides its module. */
export interface MetricsView {
  /** The last reading of the format heard (null before one). */
  readonly song: MetricsSong | null;
  /** It is of the master as it stands now. */
  readonly fresh: boolean;
  /** The project sample its first segment begins at (the song's first clip). */
  readonly start: number;
  /** A reading or the render it reads is on its way. */
  readonly busy: boolean;
  /** Why the last reading or render failed, or null. */
  readonly failed: string | null;
  /** The render the reading is of, for the goniometer's dots (from `start`). */
  readonly audio: { readonly l: Float32Array; readonly r: Float32Array } | null;
  /** The References folder's tracks, for the Reference select. */
  readonly files: readonly { readonly name: string; readonly fingerprint: string }[];
  readonly ref: MetricsRefView | null;
  readonly hear: MetricsHear;
  /** The reference's playback gain, dB (matched to the mix's loudness); null until both are read. */
  readonly refGainDb: number | null;
  /** A word about the last reference action, or null. */
  readonly message: string | null;
}

/** A whole reading's integrated loudness and highest true peak. */
export function metLevelOf(s: MetricsSong): { readonly lufs: number; readonly tp: number } {
  const A = metAOf(s);
  const t = metTilesOf(A, { live: false, circ: false, k0: 0, k1: A.nseg });
  return { lufs: t.lufs, tp: t.tp };
}
/** The reference's playback gain, dB: the artifact level-matches what you hear by LUFS, no louder
 *  than puts its true peak at 0.97 of full scale (its `levels`). Here it is matched to the mix as
 *  it plays, so the mix keeps its own level. */
export function metRefGainDb(mix: MetricsSong, ref: MetricsSong): number {
  const a = metLevelOf(mix);
  const b = metLevelOf(ref);
  return Math.min(a.lufs - b.lufs, 20 * Math.log10(0.97) - Math.max(b.tp, -40));
}
