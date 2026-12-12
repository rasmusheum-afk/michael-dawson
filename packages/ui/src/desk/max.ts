// The Maximizer window's curves, estimates and words, after the owner's Maximizer artifact
// (reference/demos/maximizer.html): its MAXDSP's kneeUp, softcap, liftAt, squeezeAt, lsGain,
// curveAt, limRed and integ, and its page's histOf, histAt, densA, fracBetween, levQ, predOf,
// viewOf, uiTiles, readout1, readout2, syncPush and the heard line. While a change waits for its
// render the window draws what the artifact draws then: Lift and Squeeze worked out from the
// input's level, and the push that reaches the target from them (the limiter's own numbers come
// with the render). Display only, in JS doubles (the display exception to the engine's rule 4).
import type { MaxLoudness, MaxTiming } from "@md/project";

/** What the window reads from a render of the Maximizer after the artifact (the engine's
 *  MaxReport): the input's analysis, which any render of the same mix gives, and the render's own
 *  numbers, which belong to the settings it was made with. */
export interface MaxReadout {
  readonly loudness: true;
  readonly push: number;
  readonly reached: boolean;
  readonly inLufs: number;
  readonly outLufs: number;
  readonly inTp: number;
  readonly outTp: number;
  readonly inLra: number;
  readonly outLra: number;
  readonly inPeakMax: number;
  readonly limitMaxDb: number;
  readonly limitAvgDb: number;
  readonly hop: number;
  readonly seg: number;
  readonly levIn: readonly [Float32Array, Float32Array, Float32Array];
  readonly segIn: Float64Array;
  readonly pkIn: Float32Array;
  readonly outLev: Float32Array;
  readonly segOut: Float32Array;
  readonly glim: Float32Array;
  readonly pkLimit: Float32Array | null;
  readonly pkOut: Float32Array;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ss = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const dbOf = (p: number) => -0.691 + 10 * Math.log10(p + 1e-12);

/** The Feel's place in the report's three input levels. */
export const MAX_FEELS: readonly (readonly [MaxTiming, string])[] = [["tight", "Tight"], ["natural", "Natural"], ["slow", "Slow"]];
export const maxFeelIndex = (f: MaxTiming) => (f === "tight" ? 0 : f === "slow" ? 2 : 1);

export const MAX_KNEE = 6;
export const MAX_LIFT = 12;
/** The quadratic knee: 0 for u ≤ −K/2, u for u ≥ K/2. */
export const maxKneeUp = (u: number, K: number) => (u <= -K / 2 ? 0 : u >= K / 2 ? u : ((u + K / 2) * (u + K / 2)) / (2 * K));
/** The boost limit: linear up to 60 % of the most, then a smooth approach (tanh) to it. */
export const maxSoftcap = (x: number, M: number) => {
  const m = 0.6 * M;
  return x <= m ? x : m + (M - m) * Math.tanh((x - m) / (M - m));
};
/** Lift's gain at a level, dB. */
export function maxLiftAt(L: number, l: MaxLoudness["lift"]): number {
  if (!l.on || l.amt <= 0) return 0;
  return maxSoftcap(0.75 * l.amt * maxKneeUp(l.thr - L, MAX_KNEE), MAX_LIFT) * ss((L - (l.floor - 6)) / 6);
}
/** Squeeze's gain at a level, dB. */
export function maxSqueezeAt(L: number, s: MaxLoudness["squeeze"]): number {
  if (!s.on || s.amt <= 0) return 0;
  return -0.75 * s.amt * maxKneeUp(L - s.thr, MAX_KNEE);
}
/** Lift's and Squeeze's gain per frame. */
export function maxLsGain(lev: Float32Array, p: MaxLoudness): { gl: Float32Array; gs: Float32Array } {
  const n = lev.length;
  const gl = new Float32Array(n);
  const gs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    gl[i] = maxLiftAt(lev[i]!, p.lift);
    gs[i] = maxSqueezeAt(lev[i]!, p.squeeze);
  }
  return { gl, gs };
}
/** The loudness curve: the output level for an input level, before the push. */
export const maxCurveAt = (L: number, p: MaxLoudness) => L + maxLiftAt(L, p.lift) + maxSqueezeAt(L, p.squeeze);
/** The limiter's reduction for a peak (dB), through a quadratic knee K wide on the ceiling C. */
export function maxLimRed(pk: number, C: number, K: number): number {
  if (K < 0.05) return Math.max(0, pk - C);
  const o = pk - (C - K / 2);
  return o <= 0 ? 0 : o < K ? (o * o) / (2 * K) : o - K / 2;
}
/** The artifact's gated loudness over circular 400 ms blocks, from the power per 100 ms. */
export function maxInteg(seg: Float64Array): number {
  const n = seg.length;
  const z = new Float64Array(n);
  for (let k = 0; k < n; k++) z[k] = (seg[k]! + seg[(k + 1) % n]! + seg[(k + 2) % n]! + seg[(k + 3) % n]!) / 4;
  let s = 0;
  let c = 0;
  for (let k = 0; k < z.length; k++) {
    if (dbOf(z[k]!) > -70) {
      s += z[k]!;
      c++;
    }
  }
  if (!c) return -70;
  const thr = dbOf(s / c) - 10;
  let s2 = 0;
  let c2 = 0;
  for (let k = 0; k < z.length; k++) {
    if (dbOf(z[k]!) > thr) {
      s2 += z[k]!;
      c2++;
    }
  }
  return c2 ? dbOf(s2 / c2) : -70;
}

/** A soft density along an axis (the artifact's histOf): where the song spends its time. */
export interface MaxHist {
  readonly H: Float32Array;
  readonly lo: number;
  readonly res: number;
}
export function maxHistOf(arr: ArrayLike<number>, lo: number, hi: number, res: number, sg: number): MaxHist {
  const nb = Math.round((hi - lo) / res) + 1;
  const H = new Float32Array(nb);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]!;
    if (!(v > lo && v < hi - res)) continue;
    const p = (v - lo) / res;
    const i0 = Math.floor(p);
    const t = p - i0;
    H[i0]! += 1 - t;
    H[i0 + 1]! += t;
  }
  const s = sg / res;
  const kh = Math.ceil(s * 3);
  const ker = new Float32Array(2 * kh + 1);
  let ks = 0;
  for (let i = -kh; i <= kh; i++) {
    ker[i + kh] = Math.exp((-0.5 * i * i) / (s * s));
    ks += ker[i + kh]!;
  }
  const O = new Float32Array(nb);
  let mx = 0;
  for (let i = 0; i < nb; i++) {
    const v = H[i]!;
    if (!v) continue;
    for (let k = -kh; k <= kh; k++) {
      const m = i + k;
      if (m >= 0 && m < nb) O[m]! += (v * ker[k + kh]!) / ks;
    }
  }
  for (let i = 0; i < nb; i++) if (O[i]! > mx) mx = O[i]!;
  if (mx > 0) for (let i = 0; i < nb; i++) O[i]! /= mx;
  return { H: O, lo, res };
}
export const maxHistAt = (h: MaxHist, v: number) => {
  const p = (v - h.lo) / h.res;
  if (p < 0 || p >= h.H.length - 1) return 0;
  const i = Math.floor(p);
  const t = p - i;
  return h.H[i]! * (1 - t) + h.H[i + 1]! * t;
};
export const maxDensA = (d: number) => 0.88 * (1 - Math.exp(-3.4 * d));
export const maxFracBetween = (arr: ArrayLike<number>, lo: number, hi: number) => {
  let n = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i]! >= lo && arr[i]! < hi) n++;
  return n / arr.length;
};
/** The input's level at a quantile, over the song (the artifact's levQ; −40 when silent). */
export function maxLevQ(lev: Float32Array, p: number): number {
  const s = Array.from(lev).filter((v) => v > -70).sort((a, b) => a - b);
  return s.length ? s[Math.floor(clamp(p, 0, 1) * (s.length - 1))]! : -40;
}

/** What Lift and Squeeze do from the detector alone, and the push that follows (the artifact's
 *  predOf). The limiter is not worked out here; its numbers come with the render. */
export interface MaxPred {
  readonly lev: Float32Array;
  readonly gl: Float32Array;
  readonly gs: Float32Array;
  readonly tot: Float32Array;
  readonly segPre: Float64Array;
  readonly pkPre: Float32Array;
  readonly integPre: number;
  readonly push: number;
}
export function maxPredict(a: MaxReadout, set: MaxLoudness): MaxPred {
  const lev = a.levIn[maxFeelIndex(set.feel)];
  const g = maxLsGain(lev, set);
  const nf = lev.length;
  const tot = new Float32Array(nf);
  for (let k = 0; k < nf; k++) tot[k] = g.gl[k]! + g.gs[k]!;
  const ns = a.segIn.length;
  // Five frames to a segment; a song's last segment can have fewer frames, so its last stands in.
  const per = Math.round(a.seg / a.hop);
  const segPre = new Float64Array(ns);
  const pkPre = new Float32Array(ns);
  for (let j = 0; j < ns; j++) {
    let t = 0;
    for (let q = 0; q < per; q++) t += tot[Math.min(nf - 1, j * per + q)]!;
    t /= per;
    segPre[j] = a.segIn[j]! * Math.pow(10, t / 10);
    pkPre[j] = a.pkIn[j]! + t;
  }
  const integPre = maxInteg(segPre);
  const lim = set.limit;
  let push = 0;
  if (lim.on) push = lim.mode === "target" ? clamp(lim.target - integPre, -12, 24) : clamp(lim.push, -12, 24);
  return { lev, gl: g.gl, gs: g.gs, tot, segPre, pkPre, integPre, push };
}

/** What the window draws (the artifact's viewOf): the render's own numbers when it belongs to the
 *  settings shown (`fresh`), otherwise the estimate. */
export interface MaxShown {
  readonly p: MaxPred;
  readonly res: MaxReadout | null;
  readonly push: number;
  readonly outLev: Float32Array;
  readonly pkIn: Float32Array;
  readonly pkOut: Float32Array | null;
  readonly glim: Float32Array | null;
}
export function maxShown(a: MaxReadout, set: MaxLoudness, fresh: boolean): MaxShown {
  const p = maxPredict(a, set);
  const res = fresh ? a : null;
  const push = res ? res.push : p.push;
  const outLev = res ? res.outLev : Float32Array.from(p.lev, (v, k) => v + p.tot[k]! + push);
  const pkIn = res && res.pkLimit ? res.pkLimit : Float32Array.from(p.pkPre, (v) => v + push);
  return { p, res, push, outLev, pkIn, pkOut: res ? res.pkOut : null, glim: res ? res.glim : null };
}

/** A signed number (the artifact's sgn): a true minus, no sign near zero. */
export const maxSgn = (v: number, d: number) => (v > 0.0005 ? "+" : v < -0.0005 ? "−" : "") + Math.abs(v).toFixed(d);
/** A number with a true minus (the artifact's num). */
export const maxNum = (v: number, d: number) => (v < -0.0005 ? "−" : "") + Math.abs(v).toFixed(d);
/** The playback match (the artifact's matchDb): the render brought to the input's loudness,
 *  within ±18 dB. */
export const maxMatchDb = (a: MaxReadout) => clamp(a.inLufs - a.outLufs, -18, 18);
export const maxAnyOn = (s: MaxLoudness) => s.lift.on || s.squeeze.on || s.limit.on;

/** The readout tiles (the artifact's uiTiles): name, value, line under it, and whether it warns.
 *  The artifact has no bypass: bypassed, the limiter's tile waits for the Maximizer, not a render. */
export function maxTiles(a: MaxReadout, set: MaxLoudness, v: MaxShown, match: boolean, bypassed = false): readonly (readonly [string, string, string, boolean])[] {
  const res = v.res;
  const on = maxAnyOn(set);
  const lin = a.inLufs;
  const lout = res ? res.outLufs : v.p.integPre + v.push;
  let sub = "The mix as bounced.";
  let warn = false;
  if (on) {
    sub = `${res ? "" : "Estimate. "}${maxSgn(lout - lin, 1)} LU. ${match ? `Playback matched by ${maxSgn(maxMatchDb(a), 1)} dB.` : "Playback not matched."}`;
    if (res && !res.reached) {
      sub = `Target not reachable: the push limit stops it at ${maxNum(lout, 1)} LUFS.`;
      warn = true;
    }
  }
  const T: (readonly [string, string, string, boolean])[] = [["Loudness, LUFS", `${maxNum(lin, 1)}${on ? ` → ${maxNum(lout, 1)}` : ""}`, sub, warn]];
  const tp = res ? res.outTp : null;
  const ce = set.limit.ceil;
  T.push([
    "True peak, dBTP",
    res && set.limit.on ? maxNum(tp!, 1) : maxNum(a.inTp, 1),
    !set.limit.on ? (res && on ? `Limiter off: ${maxNum(tp!, 1)} dBTP out.` : "Peak of the mix as bounced.") : `Ceiling ${maxNum(ce, 1)} dBTP.`,
    !!res && set.limit.on && tp! > ce + 0.1,
  ]);
  const lr = res ? res.outLra : null;
  T.push([
    "Loudness range, LU",
    `${a.inLra.toFixed(1)}${lr !== null ? ` → ${lr.toFixed(1)}` : ""}`,
    lr !== null ? (lr < a.inLra - 0.05 ? `Evener by ${(a.inLra - lr).toFixed(1)} LU.` : lr > a.inLra + 0.05 ? `Wider by ${(lr - a.inLra).toFixed(1)} LU.` : "Unchanged.") : "Spread between quiet and loud passages.",
    false,
  ]);
  const plr0 = a.inTp - lin;
  const plr1 = res ? res.outTp - res.outLufs : null;
  T.push(["Peak to loudness, dB", `${plr0.toFixed(1)}${plr1 !== null ? ` → ${plr1.toFixed(1)}` : ""}`, plr1 !== null ? (plr1 < plr0 ? `Denser by ${(plr0 - plr1).toFixed(1)} dB.` : "Not denser.") : "Lower means denser.", false]);
  T.push([
    "Limiter reduction, dB",
    res && set.limit.on ? `${res.limitMaxDb.toFixed(1)} max` : set.limit.on ? "…" : "off",
    res && set.limit.on ? `Average ${res.limitAvgDb.toFixed(1)} dB of reduction.` : set.limit.on ? (bypassed ? "Shown when the Maximizer is back on." : "Arrives with the render.") : "No peak reduction.",
    !!res && set.limit.on && res.limitMaxDb > 9,
  ]);
  return T;
}

/** The line under the Limit panel (the artifact's syncPush). */
export function maxPushNote(set: MaxLoudness, v: MaxShown | null): string {
  if (!set.limit.on) return "Limiter off: no push, no ceiling.";
  if (set.limit.mode === "target" && v) return `Push needed: ${maxSgn(v.push, 1)} dB${v.res ? (v.res.reached ? "" : " (target not reachable)") : " (estimate)"}`;
  return "";
}

/** Text with its bold parts, for a readout line. */
export type MaxRich = readonly (readonly [string, boolean])[];

/** The loudness graph's readout (the artifact's readout1): under the pointer, at the playhead
 *  while playing, or how to use it. `x` is the level under the pointer, `k` the playhead's frame. */
export function maxReadout1(set: MaxLoudness, v: MaxShown, x: number | null, k: number | null, playing: boolean, length: string): MaxRich {
  const pu = set.limit.on ? v.push : 0;
  if (x !== null) {
    const y = maxCurveAt(x, set) + pu;
    const gdb = y - x;
    const zone = set.lift.on && x < set.lift.thr ? "Lift" : set.squeeze.on && x > set.squeeze.thr ? "Squeeze" : "Untouched";
    const share = Math.round(maxFracBetween(v.p.lev, x - 2, x + 2) * 100);
    return [[`In ${maxNum(x, 1)} LUFS`, true], [" → out ", false], [maxNum(y, 1), true], [` (${maxSgn(gdb, 1)} dB) · ${zone}${zone !== "Untouched" ? ` (${maxSgn(gdb - pu, 1)} dB of it, the rest is push)` : ""} · ${share}% of the ${length} is within 2 dB of this level`, false]];
  }
  if (playing && k !== null && k >= 0 && k < v.p.lev.length) {
    const i = v.p.lev[k]!;
    const o = v.outLev[k]!;
    return [["Now: in ", false], [maxNum(i, 1), true], [" → out ", false], [maxNum(o, 1), true], [` LUFS (${maxSgn(o - i, 1)} dB)`, false]];
  }
  return [["Hover the graph to read the curve. Drag the L and S markers for thresholds, the rings for how hard each stage works.", false]];
}

/** The peaks graph's readout (the artifact's readout2). `p` is the peak under the pointer. */
export function maxReadout2(set: MaxLoudness, p: number | null): MaxRich {
  const lim = set.limit;
  if (!lim.on) return [["The limiter is off, so peaks pass straight through. Switch it on in the Limit panel.", false]];
  if (p !== null) {
    const o = p - maxLimRed(p, lim.ceil, 10 * lim.soft);
    return [["Peak in ", false], [maxNum(p, 1), true], [" dBTP → out ", false], [maxNum(o, 1), true], [` (${p - o > 0.04 ? `${maxNum(-(p - o), 1)} dB` : "untouched"})`, false]];
  }
  return [["Ceiling ", false], [`${maxNum(lim.ceil, 1)} dBTP`, true], [", knee ", false], [`${(10 * lim.soft).toFixed(1)} dB`, true], [". Drag the right ring for the ceiling, the one on the corner for the knee.", false]];
}
