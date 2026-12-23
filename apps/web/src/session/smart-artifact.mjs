// The owner's Smart-Rider preview (detect.js and dsp.js), unchanged, for smart-parity.test.ts.
// @ts-nocheck
const self = {};
/* Smart-Rider event detection: the cues and the classifiers.
   Pure functions on tick-rate arrays. dsp.js calls them; the Node tests load them directly.
   Cues (all per control tick, 0.5 ms):
     R     high-band against low-band energy, dB (3-12 kHz over 80-800 Hz)   -> noise-likeness
     vo    voicing, 0..1, from the normalised autocorrelation of the 70-400 Hz range -> voiced speech vs noise
     Lrel  loudness against the snippet average, dB                             -> speech level vs breath level
     ctr   spectral centroid of 0.8-12 kHz, kHz                                  -> ess is bright, breath is not
     Rm    running median of R over speech, adapts over `dip_adapt` seconds     -> what is normal for this voice and mic
     cx    click contrast, dB: a 1.5 ms stretch of the band above 1.5 kHz against the louder of the stretches 4-14 ms before and after
     pop   pop surge, dB: low band (20-60 Hz) against voice body (100-1000 Hz), above its usual value over speech
   Classes (soft evidence 0..1, then a small competition):
     ess      R far above Rm, unvoiced, at speech level
     breath   R above Rm, unvoiced, quiet, centroid below br_ctr, lasting at least br_min ms
   Clicks and pops are not classes of the noise dips: cx and pop feed their own fast dips (see dsp.js). */
(function (root) {
'use strict';
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = x => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
const core = () => root.SRDSP ;

/* Voicing per tick: normalised autocorrelation of the 70-400 Hz range, 32 ms windows every 5 ms. */
function voicing(mid, sr, tick, nT) {
  const D = core(), dec = Math.max(1, Math.round(sr / 4000)), sr2 = sr / dec;
  const f = D.filterOne(D.filterOne(mid, D.lp2(1200, sr, Math.SQRT1_2)), D.lp2(1200, sr, Math.SQRT1_2));
  const n2 = Math.floor(mid.length / dec), x = new Float64Array(n2);
  for (let i = 0; i < n2; i++) x[i] = f[i * dec];
  const W = Math.round(0.032 * sr2), hop = Math.max(1, Math.round(0.005 * sr2)), lMin = Math.max(2, Math.round(sr2 / 400)), lMax = Math.max(lMin + 2, Math.round(sr2 / 70));
  const cs = new Float64Array(n2 + 1); for (let i = 0; i < n2; i++) cs[i + 1] = cs[i] + x[i] * x[i];
  const out = new Float32Array(nT), nF = Math.max(0, Math.floor((n2 - W - lMax) / hop) + 1);
  if (!nF) return out;
  const vf = new Float32Array(nF), tc = new Float64Array(nF);
  for (let k = 0; k < nF; k++) {
    const s = k * hop, e0 = cs[s + W] - cs[s]; tc[k] = (s + (W + lMax) / 2) * dec / sr;
    if (e0 < 1e-12) { vf[k] = 0; continue; }
    let best = 0;
    for (let lag = lMin; lag <= lMax; lag++) {
      let acc = 0; for (let i = 0; i < W; i++) acc += x[s + i] * x[s + i + lag];
      const e1 = cs[s + lag + W] - cs[s + lag], r = acc / Math.sqrt(e0 * e1 + 1e-30); if (r > best) best = r;
    }
    vf[k] = best > 1 ? 1 : best;
  }
  const cr = sr / tick; let k = 0;
  for (let t = 0; t < nT; t++) {
    const tt = (t + 0.5) / cr; while (k + 1 < nF && tc[k + 1] <= tt) k++;
    if (tt <= tc[0]) out[t] = vf[0]; else if (k + 1 >= nF) out[t] = vf[nF - 1];
    else { const u = (tt - tc[k]) / (tc[k + 1] - tc[k]); out[t] = vf[k] + (vf[k + 1] - vf[k]) * clamp(u, 0, 1); }
  }
  return out;
}

/* Onset flux per tick: fast broadband energy against the mean of the 8-40 ms before it. */
function flux(Ebb, cr) {
  const D = core(), nT = Ebb.length, fast = D.onePole(Ebb, 0.0015 * cr), c = new Float64Array(nT + 1);
  for (let t = 0; t < nT; t++) c[t + 1] = c[t] + Ebb[t];
  const a = Math.max(1, Math.round(0.008 * cr)), b = Math.max(a + 2, Math.round(0.040 * cr)), out = new Float32Array(nT);
  for (let t = 0; t < nT; t++) {
    const hi = Math.max(0, t - a), lo = Math.max(0, t - b); let base = hi > lo ? (c[hi] - c[lo]) / (hi - lo) : fast[t];
    out[t] = clamp(10 * Math.log10((fast[t] + 1e-10) / (base + 1e-10)), 0, 40);
  }
  return out;
}

/* Running median of R over speech, weights w (0..1). Decaying histogram, so it follows the voice and mic. */
function runMedian(R, w, cr, adaptSec, prime) {
  const nT = R.length, B = 240, lo = -60, bw = 0.5, h = new Float64Array(B), out = new Float32Array(nT);
  const tau = Math.max(10, adaptSec * cr); let tot = 0;
  const add = (v, wt) => { const i = clamp(Math.floor((v - lo) / bw), 0, B - 1); h[i] += wt; tot += wt; };
  const np = Math.min(nT, Math.round((prime == null ? 3 : prime) * cr));
  for (let t = 0; t < np; t++) if (w[t] > 0.05) add(R[t], w[t]);
  const k = tot > 0 ? 0.5 * tau / tot : 0; for (let i = 0; i < B; i++) h[i] *= k; tot *= k;
  let gain = 1, med = -20; const step = Math.max(1, Math.round(0.005 * cr));
  for (let t = 0; t < nT; t++) {
    gain *= Math.exp(1 / tau); if (w[t] > 0.05) add(R[t], w[t] * gain);
    if (gain > 1e30) { for (let i = 0; i < B; i++) h[i] /= gain; tot /= gain; gain = 1; }
    if (t % step === 0 && tot > 0) {
      let acc = 0, half = tot / 2, i = 0; for (; i < B; i++) { acc += h[i]; if (acc >= half) break; }
      med = lo + (i + 0.5) * bw;
    }
    out[t] = med;
  }
  return out;
}

/* Sliding extrema over the trailing window of w ticks (monotonic queue). */
function slide(x, w, wantMax) {
  const n = x.length, out = new Float32Array(n), q = new Int32Array(n); let head = 0, tail = 0;
  w = Math.max(1, Math.round(w));
  for (let t = 0; t < n; t++) {
    const v = x[t];
    while (tail > head && (wantMax ? x[q[tail - 1]] <= v : x[q[tail - 1]] >= v)) tail--;
    q[tail++] = t; if (q[head] <= t - w) head++;
    out[t] = x[q[head]];
  }
  return out;
}
const slideMax = (x, w) => slide(x, w, true), slideMin = (x, w) => slide(x, w, false);
function shiftEarlier(x, la) { const n = x.length, out = new Float32Array(n); for (let t = 0; t < n; t++) out[t] = x[Math.min(n - 1, t + la)]; return out; }
function centeredMin(x, w) {          // min over a window centred on each tick: events shorter than w vanish
  const h = Math.round(w / 2); return shiftEarlier(slideMin(x, w), h);
}

/* Evidence per tick for ess and breath, plus quiet unvoiced noise for the boost (nz). p: settings; prep: cues from prepare(). */
function classes(prep, p, Rm) {
  const { nT, cr, R, vo, Lrel, ctr } = prep, wE = new Float32Array(nT), wB = new Float32Array(nT), nz = new Float32Array(nT);
  const bRaw = new Float32Array(nT), eE = new Float32Array(nT), dv = p.det_voice == null ? 1 : p.det_voice;
  const soft = (x, thr, knee) => smooth((x - thr) / knee + 0.5);          // 0.5 exactly at the threshold
  for (let t = 0; t < nT; t++) {
    const x = R[t] - Rm[t], uf = 1 - 0.65 * dv * soft(vo[t], 0.5, 0.3), L = Lrel[t];
    eE[t] = soft(x, p.ess_thr, 10) * uf * soft(L, p.ess_lvmin, 6);
    bRaw[t] = soft(x, p.br_thr, 8) * uf * soft(-L, -p.br_lvmax, 6) * soft(L, -50, 8) * soft(-ctr[t], -p.br_ctr, 1.5);
    nz[t] = soft(x, p.nb_thr, 8) * uf * soft(-L, -p.nb_lvmax, 6) * soft(L, -55, 8);
  }
  const eB = centeredMin(bRaw, Math.max(1, p.br_min * cr / 1000));
  for (let t = 0; t < nT; t++) { wE[t] = eE[t]; wB[t] = eB[t] * (1 - eE[t]); }
  return { wE, wB, nz };
}

/* Click cue. Ec: energy per tick of the band above 1.5 kHz, Ek: K-weighted energy per tick, I: integrated loudness of the clip.
   A click is a short burst that stands out from BOTH sides: the energy of a 1.5 ms stretch against the louder of the stretches
   4-14 ms before and after (cx). Voiced pulses give a few dB, a sustained sound (an ess, a vowel onset) gives none because its
   after-side is as loud, an isolated click gives 15-40 dB. A consonant burst also stands out like that, so cx is paired with the
   loudness of the surroundings (cl, in LU against the clip, loudest of the stretches 7-30 ms before and after): a click sits in
   quiet, a consonant is followed by its vowel. It reads 30 ms ahead, which a plug-in pays for in latency, as it already does for
   the leveler. lev is the burst's own level, dB, for gating. */
function clickCue(Ec, Ek, cr, I) {
  const n = Ec.length, c = new Float64Array(n + 1), k = new Float64Array(n + 1), cx = new Float32Array(n), lev = new Float32Array(n), cl = new Float32Array(n);
  for (let t = 0; t < n; t++) { c[t + 1] = c[t] + Ec[t]; k[t + 1] = k[t] + Ek[t]; }
  const mean = (q, i0, i1) => { i0 = i0 < 0 ? 0 : i0; i1 = i1 > n ? n : i1; return i1 > i0 ? (q[i1] - q[i0]) / (i1 - i0) : 0; };
  const w = Math.max(1, Math.round(0.0005 * cr)), a = Math.max(2, Math.round(0.004 * cr)), b = Math.max(a + 4, Math.round(0.014 * cr)), fl = 1e-12;
  const a2 = Math.max(3, Math.round(0.007 * cr)), b2 = Math.max(a2 + 4, Math.round(0.030 * cr));
  for (let t = 0; t < n; t++) {
    const e = mean(c, t - w, t + w + 1), ctx = Math.max(mean(c, t - b, t - a), mean(c, t + a + 1, t + b + 1));
    cx[t] = clamp(10 * Math.log10((e + fl) / (ctx + fl)), -10, 50); lev[t] = 10 * Math.log10(e + 1e-14);
    cl[t] = 10 * Math.log10(Math.max(mean(k, t - b2, t - a2), mean(k, t + a2 + 1, t + b2 + 1)) + 1e-14) - 0.691 - I;
  }
  return { cx, lev, cl };
}

/* Pop cue. Es: energy per tick of 20-60 Hz, Ev: of 100-1000 Hz, lv: speech weight, I: integrated loudness of the clip.
   A plosive pop is a thump below the voice: the low band jumps against the voice body, and it jumps in absolute terms.
   pop = the smaller of the two jumps, in dB above the usual value over speech (running medians). rel = the low band's level against
   the clip, LU: a thump is loud, normal speech is 30 dB or more below, so a setting can ignore everything quieter than it. */
function popCue(Es, Ev, lv, cr, I) {
  const D = core(), n = Es.length, ms = v => v * cr / 1000, s = D.onePole(Es, ms(8)), v = D.onePole(Ev, ms(8));
  const pv = new Float32Array(n), es = new Float32Array(n), pop = new Float32Array(n), rel = new Float32Array(n);
  for (let t = 0; t < n; t++) { pv[t] = 10 * Math.log10((s[t] + 1e-12) / (v[t] + 1e-12)); es[t] = 10 * Math.log10(s[t] + 1e-12) + 60; }
  const pm = runMedian(pv, lv, cr, 10, 3), em = runMedian(es, lv, cr, 10, 3);
  for (let t = 0; t < n; t++) { pop[t] = Math.min(pv[t] - pm[t], es[t] - em[t]); rel[t] = es[t] - 60 - (I + 0.691); }
  return { pop, rel };
}

/* Events as [start, end] tick ranges where a weight stays above 0.5 for at least minMs. */
function events(w, cr, minMs) {
  const out = [], min = Math.max(1, Math.round((minMs == null ? 8 : minMs) * cr / 1000)); let s = -1;
  for (let t = 0; t <= w.length; t++) {
    const on = t < w.length && w[t] > 0.5;
    if (on && s < 0) s = t; else if (!on && s >= 0) { if (t - s >= min) out.push([s, t]); s = -1; }
  }
  return out;
}

const API = { voicing, flux, runMedian, slideMax, slideMin, shiftEarlier, centeredMin, classes, clickCue, popCue, events, smooth, clamp };
root.SRDET = API; if (false) module.exports = API;
})(typeof self !== 'undefined' ? self : globalThis);
/* Smart-Rider DSP core, version 2.
   Pure functions, no DOM. The Node tests load it directly; detect.js holds the cues and classifiers.
   Signal flow, per snippet:
     split each channel into a low and a high band (they add back to the exact input),
     read cues from the mid signal: high/low energy ratio R, voicing, onset flux, level against the snippet average,
     dip noisy moments: one dip for all of them (fixed or source-relative threshold, optional hold),
       or one dip each for ess and breath (own detector, depth, band focus and timing),
     dip clicks (a short burst that stands out from both sides) with a very fast dip, and pops (a thump below the voice) with a dip on the lowest band only,
     measure momentary loudness (400 ms, K-weighted) of the DIPPED signal,
     ride the level toward the snippet's own average loudness (strength, fall/rise time, lookahead, range, gate),
       with an optional progressive cut for the loudest moments and an optional boost that holds back during noise,
     apply both gains, then match the result's integrated loudness to the original. */
(function (root) {
'use strict';
const TAU = 2 * Math.PI;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = x => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
const lin = d => Math.pow(10, d / 20);

const DEFAULTS = Object.freeze({
  lv_target: -1.4, lv_amount: 0.68, lv_down: 120, lv_up: 700, lv_look: 150, lv_dead: 1.9, lv_boost: 9, lv_cut: 10.5, lv_floor: 24,
  pc_on: 0, pc_ceil: 5, pc_slope: 1.5, pc_win: 100, pc_knee: 2,
  dip_depth: 8.5, dip_thr: 4, dip_att: 2, dip_rel: 200, dip_look: 15, dip_focus: 0.85,
  dip_mode: 0, dip_relthr: 23, dip_adapt: 8, dip_hold: 0, dip_knee: 12,
  sp_on: 0, det_voice: 1, ess_lvmin: -20, br_lvmax: -12, br_ctr: 4.6, br_min: 100,
  ess_depth: 8, ess_focus: 0.9, ess_thr: 20, ess_att: 2, ess_hold: 40, ess_rel: 120, ess_look: 20,
  br_depth: 10, br_focus: 0.3, br_thr: 8, br_att: 25, br_hold: 60, br_rel: 150, br_look: 40,
  ck_on: 0, ck_thr: 14, ck_knee: 8, ck_ctx: -14, ck_depth: 14, ck_focus: 0.5, ck_att: 0.3, ck_hold: 6, ck_rel: 25, ck_look: 2.5,
  pp_on: 0, pp_thr: 12, pp_knee: 8, pp_lvl: -24, pp_depth: 12, pp_att: 4, pp_hold: 20, pp_rel: 80, pp_look: 18, pp_fc: 34.64, pp_fd: 120,
  nb_on: 0, nb_amt: 0.8, nb_hold: 0.5, nb_thr: 8, nb_lvmax: -14,
  st_level: 1, st_dip: 1
});

const SPLIT_HZ = 2500;      // where "highs only" dips start to act
const SUB_HZ = 120;         // pop dips act below this (a zero-phase shelf: no ringing or bump at the corner)
const DIP_KNEE_DB = 12;     // R above threshold at which a dip is at full depth
const DET_COMP_MS = 3;      // detector latency that "0 ms lookahead" already makes up for
const PRE_MS = 6000, POST_MS = 1000;

/* ---------- biquads ---------- */
function lp2(fc, sr, Q) { const w = TAU * fc / sr, c = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
  return { b0: (1 - c) / 2 / a0, b1: (1 - c) / a0, b2: (1 - c) / 2 / a0, a1: -2 * c / a0, a2: (1 - al) / a0 }; }
function hp2(fc, sr, Q) { const w = TAU * fc / sr, c = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
  return { b0: (1 + c) / 2 / a0, b1: -(1 + c) / a0, b2: (1 + c) / 2 / a0, a1: -2 * c / a0, a2: (1 - al) / a0 }; }

/* ITU-R BS.1770 K-weighting for any sample rate (same maths as libebur128). */
function kStages(sr) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1 = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0,
               a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / sr);
  const d = 1 + K / Q + K * K;
  const s2 = { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / d, a2: (1 - K / Q + K * K) / d };
  return [s1, s2];
}

/* Mean square of the filtered signal in blocks of `tick` samples, added into out[]. */
function cascadeEnergy(x, st, tick, out) {
  const S = st.length, b0 = new Float64Array(S), b1 = new Float64Array(S), b2 = new Float64Array(S),
        a1 = new Float64Array(S), a2 = new Float64Array(S), z1 = new Float64Array(S), z2 = new Float64Array(S);
  for (let k = 0; k < S; k++) { b0[k] = st[k].b0; b1[k] = st[k].b1; b2[k] = st[k].b2; a1[k] = st[k].a1; a2[k] = st[k].a2; }
  const n = x.length; let acc = 0, cnt = 0, t = 0;
  for (let i = 0; i < n; i++) {
    let v = x[i];
    for (let k = 0; k < S; k++) { const o = b0[k] * v + z1[k]; z1[k] = b1[k] * v - a1[k] * o + z2[k]; z2[k] = b2[k] * v - a2[k] * o; v = o; }
    acc += v * v;
    if (++cnt === tick) { out[t++] += acc / tick; acc = 0; cnt = 0; }
  }
  if (cnt > 0 && t < out.length) out[t] += acc / tick;
}
function filterOne(x, c) {
  const n = x.length, y = new Float32Array(n); let z1 = 0, z2 = 0;
  const b0 = c.b0, b1 = c.b1, b2 = c.b2, a1 = c.a1, a2 = c.a2;
  for (let i = 0; i < n; i++) { const v = x[i], o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; y[i] = o; }
  return y;
}

/* Same filter forward and then backward: no phase shift, magnitude squared. A gain on this band is then a clean shelf. */
function zeroPhase(x, c) { const f = filterOne(x, c); f.reverse(); const b = filterOne(f, c); b.reverse(); return b; }

function tickInfo(sr) { const tick = Math.max(8, Math.round(sr / 2000)); return { tick, cr: sr / tick }; }

/* ---------- loudness on tick energies (mean square per tick, summed over channels) ---------- */
const LU = v => -0.691 + 10 * Math.log10(v);
function blockEnergies(E, t0, t1, cr) {
  const W = Math.max(1, Math.round(0.4 * cr)), H = Math.max(1, Math.round(0.1 * cr)), n = t1 - t0;
  const c = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) c[i + 1] = c[i] + E[t0 + i];
  const out = [];
  if (n < W) { if (n > 0) out.push(c[n] / n); return Float64Array.from(out); }
  for (let s = 0; s + W <= n; s += H) out.push((c[s + W] - c[s]) / W);
  return Float64Array.from(out);
}
function gatedI(m) {
  let s = 0, k = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > 0 && LU(m[i]) > -70) { s += m[i]; k++; }
  if (!k) return -Infinity;
  const rel = LU(s / k) - 10; let s2 = 0, k2 = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > 0 && LU(m[i]) > -70 && LU(m[i]) > rel) { s2 += m[i]; k2++; }
  return k2 ? LU(s2 / k2) : -Infinity;
}
function integrated(E, t0, t1, cr) { return gatedI(blockEnergies(E, t0, t1, cr)); }
function pct(sorted, p) { if (!sorted.length) return NaN; const i = p * (sorted.length - 1), a = Math.floor(i), b = Math.ceil(i); return sorted[a] + (sorted[b] - sorted[a]) * (i - a); }
function momStats(E, t0, t1, cr, mask) {      // mask: optional Uint8Array over the blocks, 1 = count this block
  const m = blockEnergies(E, t0, t1, cr), I = gatedI(m), v = [];
  for (let i = 0; i < m.length; i++) if (m[i] > 0 && (mask ? mask[i] : LU(m[i]) > Math.max(-70, I - 20))) v.push(LU(m[i]));
  if (v.length < 2) return { I, p10: NaN, p50: NaN, p90: NaN, std: NaN, span: NaN, n: v.length };
  v.sort((a, b) => a - b);
  let mu = 0; for (const x of v) mu += x; mu /= v.length;
  let s = 0; for (const x of v) s += (x - mu) * (x - mu);
  const p10 = pct(v, 0.1), p90 = pct(v, 0.9);
  return { I, p10, p50: pct(v, 0.5), p90, std: Math.sqrt(s / (v.length - 1)), span: p90 - p10, n: v.length };
}
function activeMask(E, t0, t1, cr, I) {       // blocks of the ORIGINAL within 12 LU of its integrated loudness: speech, not pauses
  const m = blockEnergies(E, t0, t1, cr), k = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) k[i] = m[i] > 0 && LU(m[i]) > I - 12 ? 1 : 0;
  return k;
}
function momentary(E, W) {            // sliding W-tick mean, in LUFS
  const n = E.length, L = new Float64Array(n), c = new Float64Array(n + 1);
  for (let t = 0; t < n; t++) c[t + 1] = c[t] + E[t];
  for (let t = 0; t < n; t++) { const a = Math.max(0, t + 1 - W), m = (c[t + 1] - c[a]) / (t + 1 - a); L[t] = m > 1e-12 ? LU(m) : -120; }
  return L;
}
function onePole(x, tau) {           // symmetric smoothing, tau in ticks
  const n = x.length, y = new Float64Array(n), c = 1 - Math.exp(-1 / Math.max(tau, 1e-6)); let s = x[0] || 0;
  for (let i = 0; i < n; i++) { s += (x[i] - s) * c; y[i] = s; }
  return y;
}

/* ---------- prepare: everything that does not depend on the settings ---------- */
const det = () => root.SRDET ;
function prepare(chans, sr, r0, r1, opts) {
  const nCh = chans.length, N = chans[0].length, { tick, cr } = tickInfo(sr), nT = Math.ceil(N / tick), DET = det();
  if (r0 % tick) throw new Error('region start must sit on a tick boundary');
  const Ek = new Float64Array(nT), EkLo = new Float64Array(nT), EkHi = new Float64Array(nT), EkS = new Float64Array(nT), EkM = new Float64Array(nT), EkXs = new Float64Array(nT);
  const lo = [], sub = [], K = kStages(sr), split = lp2(SPLIT_HZ, sr, Math.SQRT1_2), subC = lp2(SUB_HZ, sr, Math.SQRT1_2);
  for (let c = 0; c < nCh; c++) {
    const x = chans[c], l = filterOne(x, split), h = new Float32Array(N), s4 = zeroPhase(x, subC), m = new Float32Array(N), xs = new Float32Array(N);
    for (let i = 0; i < N; i++) { h[i] = x[i] - l[i]; m[i] = l[i] - s4[i]; xs[i] = x[i] - s4[i]; }
    lo.push(l); sub.push(s4);
    cascadeEnergy(x, K, tick, Ek); cascadeEnergy(l, K, tick, EkLo); cascadeEnergy(h, K, tick, EkHi);
    cascadeEnergy(s4, K, tick, EkS); cascadeEnergy(m, K, tick, EkM); cascadeEnergy(xs, K, tick, EkXs);
  }
  // three bands (sub, mid, high) add back to the input; the cross terms of their K-weighted energies follow from the sums by linearity
  const XSM = new Float64Array(nT), XMH = new Float64Array(nT), XSH = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    XSM[t] = (EkLo[t] - EkS[t] - EkM[t]) / 2; XMH[t] = (EkXs[t] - EkM[t] - EkHi[t]) / 2;
    XSH[t] = (Ek[t] - EkS[t] - EkM[t] - EkHi[t]) / 2 - XSM[t] - XMH[t];
  }
  // cues come from the mid signal: low band 80-800 Hz, high band 3-12 kHz, broadband 300 Hz-10 kHz
  const mid = new Float32Array(N);
  for (let c = 0; c < nCh; c++) { const x = chans[c]; for (let i = 0; i < N; i++) mid[i] += x[i] / nCh; }
  const Elf = new Float64Array(nT), Ehf = new Float64Array(nT), Ebb = new Float64Array(nT), hfTop = Math.min(12000, 0.45 * sr), bbTop = Math.min(10000, 0.45 * sr);
  cascadeEnergy(mid, [hp2(80, sr, Math.SQRT1_2), lp2(800, sr, Math.SQRT1_2)], tick, Elf);
  cascadeEnergy(mid, [hp2(3000, sr, 0.5411961), hp2(3000, sr, 1.3065630), lp2(hfTop, sr, Math.SQRT1_2)], tick, Ehf);
  cascadeEnergy(mid, [hp2(300, sr, Math.SQRT1_2), lp2(bbTop, sr, Math.SQRT1_2)], tick, Ebb);
  const Ec1 = new Float64Array(nT), Ec2 = new Float64Array(nT), Ec3 = new Float64Array(nT);   // centroid bands
  cascadeEnergy(mid, [hp2(800, sr, Math.SQRT1_2), lp2(2500, sr, Math.SQRT1_2)], tick, Ec1);
  cascadeEnergy(mid, [hp2(2500, sr, Math.SQRT1_2), lp2(5000, sr, Math.SQRT1_2)], tick, Ec2);
  cascadeEnergy(mid, [hp2(5000, sr, Math.SQRT1_2), lp2(hfTop, sr, Math.SQRT1_2)], tick, Ec3);
  const Ecl = new Float64Array(nT), Es = new Float64Array(nT), Ev = new Float64Array(nT), q1 = 0.5411961, q2 = 1.3065630;       // click band, pop band, voice body
  cascadeEnergy(mid, [hp2(1500, sr, q1), hp2(1500, sr, q2)], tick, Ecl);
  cascadeEnergy(mid, [hp2(20, sr, q1), hp2(20, sr, q2), lp2(60, sr, q1), lp2(60, sr, q2)], tick, Es);
  cascadeEnergy(mid, [hp2(100, sr, Math.SQRT1_2), lp2(1000, sr, Math.SQRT1_2)], tick, Ev);
  const ms = v => v * cr / 1000, lfS = onePole(Elf, ms(8)), hfS = onePole(Ehf, ms(5)), R = new Float32Array(nT);
  for (let t = 0; t < nT; t++) R[t] = 10 * Math.log10((hfS[t] + 1e-10) / (lfS[t] + 1e-10));
  const rt0 = r0 / tick, rt1 = Math.min(nT, Math.ceil(r1 / tick));
  const I = opts && opts.I != null ? opts.I : integrated(Ek, rt0, rt1, cr);      // opts.I: loudness of the whole file when the file is rendered in parts
  if (!isFinite(I) || I < -65) throw new Error('This stretch is nearly silent. Pick another.');
  const eks = onePole(Ek, ms(10)), lv = new Float32Array(nT), Lrel = new Float32Array(nT);
  for (let t = 0; t < nT; t++) { const L = eks[t] > 1e-12 ? LU(eks[t]) : -120; lv[t] = smooth((L - (I - 36)) / 8); Lrel[t] = L - I; }
  const vo = DET.voicing(mid, sr, tick, nT), ctr = new Float32Array(nT), s1 = onePole(Ec1, ms(5)), s2 = onePole(Ec2, ms(5)), s3 = onePole(Ec3, ms(5));
  for (let t = 0; t < nT; t++) ctr[t] = (1.6 * s1[t] + 3.6 * s2[t] + 7.5 * s3[t]) / (s1[t] + s2[t] + s3[t] + 1e-12);
  let peak = 0; for (const x of chans) for (let i = r0; i < r1 && i < N; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
  const CK = DET.clickCue(Ecl, Ek, cr, I), PP = DET.popCue(Es, Ev, lv, cr, I), ckl = [];
  for (let t = rt0; t < rt1; t += 2) if (lv[t] > 0.5) ckl.push(CK.lev[t]); ckl.sort((a, b) => a - b);
  const ckRef = ckl.length ? pct(ckl, 0.9) : -60, ckg = new Float32Array(nT);          // click gate: ignore bursts far below the voice's own high band
  for (let t = 0; t < nT; t++) ckg[t] = smooth((CK.lev[t] - (ckRef - 50)) / 8 + 0.5);
  const prep = { sr, nCh, N, r0, r1, tick, cr, nT, rt0, rt1, mid, x: chans, lo, sub, Ek, EkLo, EkHi, EkS, EkM, XSM, XMH, XSH, R, lv, vo, Lrel, ctr, cx: CK.cx, cl: CK.cl, ckg, pop: PP.pop, prel: PP.rel, T: I, peak };
  const actR = []; let nAct = 0, nVoiced = 0;
  for (let t = rt0; t < rt1; t += 2) if (lv[t] > 0.5) { actR.push(R[t]); nAct++; if (vo[t] > 0.6) nVoiced++; } actR.sort((a, b) => a - b);
  const mask = activeMask(Ek, rt0, rt1, cr, I), ms0 = momStats(Ek, rt0, rt1, cr), act0 = momStats(Ek, rt0, rt1, cr, mask), nz = noiseStats(prep, DEFAULTS);
  prep.mask = mask; prep.act0 = act0;
  const cand = (arr, lvl, thr, lvlThr, minTicks, above) => { let ev = 0, run = 0; for (let t = rt0; t < rt1; t++) { if (arr[t] > thr && (above ? lvl[t] > lvlThr : lvl[t] < lvlThr)) { if (++run === minTicks) ev++; } else run = 0; } return ev; };
  prep.stats = { lufsI: I, momP10: ms0.p10, momP50: ms0.p50, momP90: ms0.p90, momStd: ms0.std, momSpan: ms0.span, actStd: act0.std, actSpan: act0.span, actFrac: act0.n / Math.max(1, blockEnergies(Ek, rt0, rt1, cr).length),
                 peakDb: 20 * Math.log10(Math.max(peak, 1e-9)), noiseFrac: nz.frac, noiseEvents: nz.events, voicedFrac: nAct ? nVoiced / nAct : 0,
                 noisePerMin: nz.events / Math.max(1, (rt1 - rt0) / cr) * 60,
                 clickPerMin: cand(CK.cx, CK.cl, DEFAULTS.ck_thr, DEFAULTS.ck_ctx, 1) / Math.max(1, (rt1 - rt0) / cr) * 60, popPerMin: cand(PP.pop, PP.rel, DEFAULTS.pp_thr, DEFAULTS.pp_lvl, Math.round(0.015 * cr), true) / Math.max(1, (rt1 - rt0) / cr) * 60, rP50: pct(actR, 0.5), rP90: pct(actR, 0.9), rP98: pct(actR, 0.98), sec: (rt1 - rt0) / cr };
  return prep;
}
function selection(prep) { return prep.x.map(c => c.slice(prep.r0, prep.r1)); }   // copies of the selected stretch
function noiseCurve(prep, thr) {       // 0..1 per tick, fixed threshold
  const n = new Float32Array(prep.nT);
  for (let t = 0; t < prep.nT; t++) n[t] = smooth((prep.R[t] - thr) / DIP_KNEE_DB) * prep.lv[t];
  return n;
}
function noiseStats(prep, p) {
  const n = noiseCurve(prep, p.dip_thr), minRun = Math.round(0.015 * prep.cr);
  let on = 0, run = 0, ev = 0;
  for (let t = prep.rt0; t < prep.rt1; t++) {
    if (n[t] > 0.5) { on++; run++; if (run === minRun) ev++; } else run = 0;
  }
  return { frac: on / Math.max(1, prep.rt1 - prep.rt0), events: ev };
}

/* ---------- rendering one candidate ---------- */
function softDead(e, w) {              // 0 inside +-w, then a smooth ramp with slope 1
  if (w <= 0) return e;
  const a = Math.abs(e); if (a <= w) return 0;
  let v = a - w; const k = 1; v = v < k ? v * v / (2 * k) : v - k / 2;
  return e < 0 ? -v : v;
}
function softRamp(x, k) { if (x <= 0) return 0; if (k <= 0) return x; return x < k ? x * x / (2 * k) : x - k / 2; }
function t90tau(ms, cr, stages) { return Math.max(1e-3, ms / (stages === 2 ? 3.89 : 2.2) * cr / 1000); }

/* One dip: gate 0..1 per tick -> lookahead, hold, then attack and release. Returns dB per tick (<= 0). */
function shapeDip(n, depth, lookMs, holdMs, attMs, relMs, cr) {
  const nT = n.length, DET = det(), la = Math.round(lookMs * cr / 1000), hold = Math.round(holdMs * cr / 1000);
  let g = DET.shiftEarlier(n, la); if (hold > 0) g = DET.slideMax(g, hold + 1);
  const ca = 1 - Math.exp(-1 / t90tau(attMs, cr, 1)), cr_ = 1 - Math.exp(-1 / t90tau(relMs, cr, 1)), s = new Float64Array(nT); let v = 0;
  for (let t = 0; t < nT; t++) { const d = -depth * g[t]; v += (d - v) * (d < v ? ca : cr_); s[t] = v; }
  return s;
}
function dipsGlobal(prep, p, Rm) {     // one dip for every noisy moment; fixed or source-relative threshold
  const { nT, cr } = prep, rel = p.dip_mode > 0, knee = rel ? Math.max(2, p.dip_knee) : DIP_KNEE_DB, n = new Float32Array(nT);
  for (let t = 0; t < nT; t++) n[t] = smooth((prep.R[t] - (rel ? Rm[t] + p.dip_relthr : p.dip_thr)) / knee) * prep.lv[t];
  const d = shapeDip(n, p.dip_depth, p.dip_look + DET_COMP_MS, p.dip_hold, p.dip_att, p.dip_rel, cr), f = clamp(p.dip_focus, 0, 1), dl = new Float64Array(nT);
  for (let t = 0; t < nT; t++) dl[t] = d[t] * (1 - f);
  return { dl, dh: d, n };
}
function dipsSplit(prep, p, cl) {      // a dip per class, each with its own depth, focus and timing
  const { nT, cr } = prep, c = DET_COMP_MS;
  const dE = shapeDip(cl.wE, p.ess_depth, p.ess_look + c, p.ess_hold, p.ess_att, p.ess_rel, cr);
  const dB = shapeDip(cl.wB, p.br_depth, p.br_look + c, p.br_hold, p.br_att, p.br_rel, cr);
  const dl = new Float64Array(nT), dh = new Float64Array(nT), fe = clamp(p.ess_focus, 0, 1), fb = clamp(p.br_focus, 0, 1);
  for (let t = 0; t < nT; t++) { dh[t] = dE[t] + dB[t]; dl[t] = dE[t] * (1 - fe) + dB[t] * (1 - fb); }
  return { dl, dh, dE, dB };
}
/* Click dip: very fast, short, whole sound or highs only. Pop dip: slower, on the sub band only (below SUB_HZ). */
function clickDips(prep, p) {
  const { nT, cr } = prep, w = new Float32Array(nT);
  for (let t = 0; t < nT; t++) w[t] = smooth((prep.cx[t] - p.ck_thr) / p.ck_knee + 0.5) * prep.ckg[t] * smooth((p.ck_ctx - prep.cl[t]) / 6 + 0.5);
  return { w, d: shapeDip(w, p.ck_depth, p.ck_look, p.ck_hold, p.ck_att, p.ck_rel, cr) };
}
/* The pop detector reads a band around pp_fc (a factor of 3 wide, geometric centre) against the voice body above it; the default centre gives the original 20-60 Hz band.
   The dip acts on everything below pp_fd. Both are worked out when asked for and kept on the prepared snippet. */
const POP_FC0 = 34.64, POP_Q1 = 0.5411961, POP_Q2 = 1.3065630;
function popBand(prep, fc) {
  if (fc == null || Math.abs(fc - POP_FC0) < 0.01) return { pop: prep.pop, rel: prep.prel };
  const key = 'f' + fc.toFixed(1), cache = prep.popCache || (prep.popCache = new Map()); let r = cache.get(key); if (r) return r;
  const { mid, sr, tick, nT, cr, lv, T } = prep, f1 = fc / Math.sqrt(3), f2 = Math.min(fc * Math.sqrt(3), 0.4 * sr), Es = new Float64Array(nT), Ev = new Float64Array(nT);
  cascadeEnergy(mid, [hp2(f1, sr, POP_Q1), hp2(f1, sr, POP_Q2), lp2(f2, sr, POP_Q1), lp2(f2, sr, POP_Q2)], tick, Es);
  cascadeEnergy(mid, [hp2(Math.max(100, 1.5 * f2), sr, Math.SQRT1_2), lp2(1000, sr, Math.SQRT1_2)], tick, Ev);
  const PP = det().popCue(Es, Ev, lv, cr, T); r = { pop: PP.pop, rel: PP.rel }; cache.set(key, r); while (cache.size > 12) cache.delete(cache.keys().next().value);
  return r;
}
function subSplit(prep, fd) {          // sub / mid / high split with the sub corner at fd; same maths as prepare() uses for the default corner
  if (fd == null || Math.abs(fd - SUB_HZ) < 0.5) return { sub: prep.sub, EkS: prep.EkS, EkM: prep.EkM, XSM: prep.XSM, XMH: prep.XMH, XSH: prep.XSH };
  const key = 'd' + Math.round(fd), cache = prep.subCache || (prep.subCache = new Map()); let r = cache.get(key); if (r) return r;
  const { nCh, N, tick, nT, sr, x, lo, Ek, EkLo, EkHi } = prep, K = kStages(sr), subC = lp2(fd, sr, Math.SQRT1_2), sub = [];
  const EkS = new Float64Array(nT), EkM = new Float64Array(nT), EkXs = new Float64Array(nT);
  for (let c = 0; c < nCh; c++) {
    const xc = x[c], l = lo[c], s4 = zeroPhase(xc, subC), m = new Float32Array(N), xs = new Float32Array(N);
    for (let i = 0; i < N; i++) { m[i] = l[i] - s4[i]; xs[i] = xc[i] - s4[i]; }
    sub.push(s4); cascadeEnergy(s4, K, tick, EkS); cascadeEnergy(m, K, tick, EkM); cascadeEnergy(xs, K, tick, EkXs);
  }
  const XSM = new Float64Array(nT), XMH = new Float64Array(nT), XSH = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    XSM[t] = (EkLo[t] - EkS[t] - EkM[t]) / 2; XMH[t] = (EkXs[t] - EkM[t] - EkHi[t]) / 2;
    XSH[t] = (Ek[t] - EkS[t] - EkM[t] - EkHi[t]) / 2 - XSM[t] - XMH[t];
  }
  r = { sub, EkS, EkM, XSM, XMH, XSH }; cache.set(key, r); while (cache.size > 6) cache.delete(cache.keys().next().value);
  return r;
}
function popDips(prep, p) {
  const { nT, cr } = prep, w = new Float32Array(nT), PB = popBand(prep, p.pp_fc);
  for (let t = 0; t < nT; t++) w[t] = smooth((PB.pop[t] - p.pp_thr) / p.pp_knee + 0.5) * smooth((PB.rel[t] - p.pp_lvl) / 6 + 0.5);
  return { w, d: shapeDip(w, p.pp_depth, p.pp_look, p.pp_hold, p.pp_att, p.pp_rel, cr) };
}

/* The rider. Base law as before; optional progressive cut past a ceiling (short window) and optional noise-aware boost. */
function levelCurve(prep, Edip, p, nzb) {
  const { nT, cr, T } = prep, W = Math.max(1, Math.round(0.4 * cr)), L = momentary(Edip, W), la = Math.round(p.lv_look * cr / 1000);
  const pc = p.pc_on > 0, nb = p.nb_on > 0 && !!nzb, tgt = T + p.lv_target;
  const Ls = pc ? momentary(Edip, Math.max(1, Math.round(p.pc_win * cr / 1000))) : null;
  const g = new Float64Array(nT), pcx = pc ? new Float32Array(nT) : null, nbx = nb ? new Float32Array(nT) : null;
  const limit = x => x > 0 ? 0 : -p.lv_cut * Math.tanh(-x / p.lv_cut);
  for (let t = 0; t < nT; t++) {
    const i = Math.min(nT - 1, t + la), Lt = L[i], e = Lt - tgt;
    let x = p.lv_amount * softDead(-(pc ? Math.min(e, p.pc_ceil) : e), p.lv_dead), x0 = x;
    if (pc) x -= p.lv_amount * p.pc_slope * softRamp(Ls[i] - tgt - p.pc_ceil, p.pc_knee);
    if (x > 0) {
      x = p.lv_boost > 0 ? p.lv_boost * Math.tanh(x / p.lv_boost) : 0; x *= smooth((Lt - (T - p.lv_floor - 6)) / 6);
      if (nb) { const y = x * (1 - p.nb_amt * nzb[t]); nbx[t] = x - y; x = y; }
    } else x = limit(x);
    if (pc) pcx[t] = x - (x0 > 0 ? (p.lv_boost > 0 ? p.lv_boost * Math.tanh(x0 / p.lv_boost) * smooth((Lt - (T - p.lv_floor - 6)) / 6) : 0) : limit(x0));
    g[t] = x;
  }
  const cd = 1 - Math.exp(-1 / t90tau(p.lv_down, cr, 2)), cu = 1 - Math.exp(-1 / t90tau(p.lv_up, cr, 2)), hold = nb ? p.nb_hold : 0;
  const out = new Float64Array(nT); let s1 = g[0], s2 = g[0];
  for (let t = 0; t < nT; t++) {
    const k = hold ? 1 - hold * nzb[t] : 1;
    s1 += (g[t] - s1) * (g[t] < s1 ? cd : cu * k);
    s2 += (s1 - s2) * (s1 < s2 ? cd : cu * k);
    out[t] = s2;
  }
  return { lev: out, pcx, nbx };
}
function applyBands(lo, x, gLo, gHi, tick) {   // y = lo*gLo + (x - lo)*gHi, gains at tick centres, linear interpolation between them
  const N = lo.length, nT = gLo.length, y = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / tick - 0.5, k = Math.floor(u), f = u - k;
    const k0 = k < 0 ? 0 : k >= nT ? nT - 1 : k, k1 = k + 1 < 0 ? 0 : k + 1 >= nT ? nT - 1 : k + 1;
    const a = gLo[k0] + (gLo[k1] - gLo[k0]) * f, b = gHi[k0] + (gHi[k1] - gHi[k0]) * f;
    y[i] = lo[i] * (a - b) + x[i] * b;
  }
  return y;
}
function applyBands3(sub, lo, x, gS, gM, gH, tick) {   // y = sub*gS + (lo - sub)*gM + (x - lo)*gH
  const N = lo.length, nT = gM.length, y = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / tick - 0.5, k = Math.floor(u), f = u - k;
    const k0 = k < 0 ? 0 : k >= nT ? nT - 1 : k, k1 = k + 1 < 0 ? 0 : k + 1 >= nT ? nT - 1 : k + 1;
    const a = gS[k0] + (gS[k1] - gS[k0]) * f, b = gM[k0] + (gM[k1] - gM[k0]) * f, c = gH[k0] + (gH[k1] - gH[k0]) * f;
    y[i] = sub[i] * (a - b) + lo[i] * (b - c) + x[i] * c;
  }
  return y;
}
function classStats(d, w, rt0, rt1, cr, minMs) {      // d: dip dB per tick, w: class weight per tick
  const DET = det(); let act = 0, sum = 0, mx = 0;
  for (let t = rt0; t < rt1; t++) { if (d[t] < -0.5) { act++; sum += d[t]; } if (-d[t] > mx) mx = -d[t]; }
  const ev = DET.events(w, cr, minMs == null ? 8 : minMs).filter(e => e[0] >= rt0 && e[0] < rt1).length, sec = (rt1 - rt0) / cr;
  return { frac: act / Math.max(1, rt1 - rt0), mean: act ? sum / act : 0, max: mx, perSec: ev / sec };
}

function render(prep, params, opts) {
  const p = Object.assign({}, DEFAULTS, params), DET = det(), { nT, cr, tick, rt0, rt1, nCh, r0, r1 } = prep;
  const useDip = p.st_dip !== 0, useLev = p.st_level !== 0, split = p.sp_on > 0, rel = p.dip_mode > 0, nbOn = p.nb_on > 0, useCk = useDip && p.ck_on > 0, usePp = useDip && p.pp_on > 0;
  const needRm = (useDip && (rel || split)) || (useLev && nbOn);
  const Rm = needRm ? DET.runMedian(prep.R, prep.lv, cr, p.dip_adapt, 3) : null;
  const cl = (useDip && split) || (useLev && nbOn) ? DET.classes(prep, p, Rm) : null;
  const D = !useDip ? { dl: new Float64Array(nT), dh: new Float64Array(nT) } : split ? dipsSplit(prep, p, cl) : dipsGlobal(prep, p, Rm);
  // click and pop dips; gains per band in dB: the noise dips, plus the click dip (all of the sound, or the highs), plus the pop dip on the sub band
  const CKD = useCk ? clickDips(prep, p) : null, PPD = usePp ? popDips(prep, p) : null, fk = clamp(p.ck_focus, 0, 1);
  const SB = usePp ? subSplit(prep, p.pp_fd) : null;
  const tl = new Float64Array(nT), th = new Float64Array(nT), ts = new Float64Array(nT);
  for (let t = 0; t < nT; t++) { const k = CKD ? CKD.d[t] : 0; th[t] = D.dh[t] + k; tl[t] = D.dl[t] + k * (1 - fk); ts[t] = PPD ? PPD.d[t] : 0; }
  // loudness the rider sees: energy of the dipped signal, band by band, with the exact cross terms
  const gl = new Float64Array(nT), gh = new Float64Array(nT), gs = new Float64Array(nT), Ed = new Float64Array(nT);
  for (let t = 0; t < nT; t++) {
    gh[t] = lin(th[t]); gl[t] = lin(tl[t]);
    if (usePp) {
      gs[t] = lin(tl[t] + ts[t]);
      Ed[t] = SB.EkS[t] * gs[t] * gs[t] + SB.EkM[t] * gl[t] * gl[t] + prep.EkHi[t] * gh[t] * gh[t] + 2 * (SB.XSM[t] * gs[t] * gl[t] + SB.XSH[t] * gs[t] * gh[t] + SB.XMH[t] * gl[t] * gh[t]);
    } else Ed[t] = prep.EkLo[t] * gl[t] * gl[t] + prep.EkHi[t] * gh[t] * gh[t] + (prep.Ek[t] - prep.EkLo[t] - prep.EkHi[t]) * gl[t] * gh[t];
    if (Ed[t] < 0) Ed[t] = 0;
  }
  const LV = useLev ? levelCurve(prep, Ed, p, cl && cl.nz) : { lev: new Float64Array(nT), pcx: null, nbx: null }, lev = LV.lev;
  const GL = new Float64Array(nT), GH = new Float64Array(nT), GS = usePp ? new Float64Array(nT) : null;
  for (let t = 0; t < nT; t++) { GL[t] = lin(tl[t] + lev[t]); GH[t] = lin(th[t] + lev[t]); if (GS) GS[t] = lin(tl[t] + ts[t] + lev[t]); }
  // apply, measure exactly, match loudness to the original
  const K = kStages(prep.sr), Eo = new Float64Array(nT), ext = [];
  for (let c = 0; c < nCh; c++) { const y = GS ? applyBands3(SB.sub[c], prep.lo[c], prep.x[c], GS, GL, GH, tick) : applyBands(prep.lo[c], prep.x[c], GL, GH, tick); ext.push(y); cascadeEnergy(y, K, tick, Eo); }
  const Ip = integrated(Eo, rt0, rt1, cr);
  let matchDb = prep.T - Ip; if (!isFinite(matchDb)) matchDb = 0;
  if (Math.abs(matchDb) < 1e-9 || (opts && opts.noMatch)) matchDb = 0;
  const mg = lin(matchDb), out = [];
  let peak = 0;
  for (let c = 0; c < nCh; c++) {
    const y = ext[c], o = new Float32Array(r1 - r0);
    for (let i = 0; i < o.length; i++) { const v = matchDb === 0 ? y[r0 + i] : y[r0 + i] * mg; o[i] = v; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
    out.push(o);
  }
  // measures, after matching
  const Em = new Float64Array(nT); for (let t = 0; t < nT; t++) Em[t] = Eo[t] * mg * mg;
  const ms = momStats(Em, rt0, rt1, cr), actS = momStats(Em, rt0, rt1, cr, prep.mask), o0 = prep.stats;
  let lsum = 0, labs = 0, lmin = 1e9, lmax = -1e9, rate = 0, rates = [], k = 0, act = 0, dsum = 0, dmax = 0, ev = 0, armed = true;
  let pcN = 0, pcS = 0, pcMin = 0, nbN = 0, nbS = 0;
  for (let t = rt0; t < rt1; t++) {
    const g = lev[t]; lsum += g; labs += Math.abs(g); if (g < lmin) lmin = g; if (g > lmax) lmax = g;
    if (t > rt0) { const r = Math.abs(lev[t] - lev[t - 1]) * cr; rate += r; rates.push(r); }
    const d = D.dh[t]; if (d < -0.5) { act++; dsum += d; } if (d < dmax) dmax = d;
    if (armed && d < -1.5) { ev++; armed = false; } else if (!armed && d > -0.5) armed = true;
    if (LV.pcx && LV.pcx[t] < -0.5) { pcN++; pcS += LV.pcx[t]; if (LV.pcx[t] < pcMin) pcMin = LV.pcx[t]; }
    if (LV.nbx && LV.nbx[t] > 0.5) { nbN++; nbS += LV.nbx[t]; }
    k++;
  }
  rates.sort((a, b) => a - b);
  let eHiO = 0, eHiP = 0, eLoO = 0, eLoP = 0;
  for (let t = rt0; t < rt1; t++) { eHiO += prep.EkHi[t]; eHiP += prep.EkHi[t] * GH[t] * GH[t] * mg * mg; eLoO += prep.EkLo[t]; eLoP += prep.EkLo[t] * GL[t] * GL[t] * mg * mg; }
  const sec = k / cr;
  const metrics = {
    lufsI: Ip + matchDb, matchDb, momP10: ms.p10, momP50: ms.p50, momP90: ms.p90, momStd: ms.std, momSpan: ms.span,
    actStd: actS.std, actSpan: actS.span, spreadCut: o0.actStd > 0 ? 1 - actS.std / o0.actStd : 0, spanCut: o0.actSpan > 0 ? 1 - actS.span / o0.actSpan : 0,
    lvlMean: lsum / k, lvlAbs: labs / k, lvlMin: lmin, lvlMax: lmax, lvlRate: rate / Math.max(1, k - 1), lvlRate95: pct(rates, 0.95) || 0,
    dipFrac: act / k, dipMean: act ? dsum / act : 0, dipMax: -dmax, dipPerSec: ev / sec,
    hfDb: 10 * Math.log10((eHiP + 1e-12) / (eHiO + 1e-12)), loDb: 10 * Math.log10((eLoP + 1e-12) / (eLoO + 1e-12)),
    peakDb: 20 * Math.log10(Math.max(peak, 1e-9))
  };
  if (LV.pcx) { metrics.pcFrac = pcN / k; metrics.pcMean = pcN ? pcS / pcN : 0; metrics.pcMax = -pcMin; }
  if (LV.nbx) { metrics.nbFrac = nbN / k; metrics.nbMean = nbN ? nbS / nbN : 0; }
  if (split && useDip) metrics.cls = { ess: classStats(D.dE, cl.wE, rt0, rt1, cr), breath: classStats(D.dB, cl.wB, rt0, rt1, cr) };
  if (CKD) metrics.click = classStats(CKD.d, CKD.w, rt0, rt1, cr, 0.5);
  if (PPD) metrics.pop = classStats(PPD.d, PPD.w, rt0, rt1, cr, 10);
  const curves = { lev, dl: D.dl, dh: D.dh, dE: D.dE ? Float32Array.from(D.dE) : null, dB: D.dB ? Float32Array.from(D.dB) : null, cr, rt0, rt1, Rm, split: split && useDip, wE: cl && split ? cl.wE : null, wB: cl && split ? cl.wB : null, n: D.n || null,
    wK: CKD ? CKD.w : null, dk: CKD ? Float32Array.from(CKD.d) : null, fk, wPop: PPD ? PPD.w : null, ds: PPD ? Float32Array.from(PPD.d) : null, fd: p.pp_fd };
  return { chans: out, metrics, peak, curves, Eo };
}

/* What the dips alone took out of the selection: original minus dipped, before any riding or loudness matching. */
function dipDelta(prep, curves) {
  const { nT, tick, nCh, r0, r1 } = prep, GL = new Float64Array(nT), GH = new Float64Array(nT), GS = curves.ds ? new Float64Array(nT) : null, out = [], fk = curves.fk == null ? 0.5 : curves.fk;
  for (let t = 0; t < nT; t++) {
    const k = curves.dk ? curves.dk[t] : 0, l = curves.dl[t] + k * (1 - fk);
    GL[t] = lin(l); GH[t] = lin(curves.dh[t] + k); if (GS) GS[t] = lin(l + curves.ds[t]);
  }
  for (let c = 0; c < nCh; c++) {
    const y = GS ? applyBands3(subSplit(prep, curves.fd).sub[c], prep.lo[c], prep.x[c], GS, GL, GH, tick) : applyBands(prep.lo[c], prep.x[c], GL, GH, tick), o = new Float32Array(r1 - r0);
    for (let i = 0; i < o.length; i++) o[i] = prep.x[c][r0 + i] - y[r0 + i];
    out.push(o);
  }
  return out;
}

/* After rendering: one shared gain (listening level), same fade on every item, one shared trim so that none of them clips. */
function finalize(items, sr, fadeMs, preGainDb) {
  const fade = Math.round((fadeMs == null ? 8 : fadeMs) * sr / 1000), pre = lin(preGainDb || 0);
  let peak = 0;
  for (const it of items) for (const x of it) for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]) * pre; if (a > peak) peak = a; }
  const trim = peak > 0.98 ? 0.98 / peak : 1, g = pre * trim;
  for (const it of items) for (const x of it) {
    const n = x.length, f = Math.min(fade, n >> 1);
    if (g !== 1) for (let i = 0; i < n; i++) x[i] *= g;
    for (let i = 0; i < f; i++) { const w = i / f; x[i] *= w; x[n - 1 - i] *= w; }
  }
  return { gainDb: 20 * Math.log10(g), trimDb: 20 * Math.log10(trim), peak: peak * trim };
}

/* Cut an extended snippet out of a file: [pre | selection | post], pre on a tick boundary. Views, not copies. */
function extract(fileChans, sr, startSec, endSec) {
  const { tick } = tickInfo(sr), nF = fileChans[0].length;
  const s = clamp(Math.round(startSec * sr), 0, nF), e = clamp(Math.round(endSec * sr), s + 1, nF);
  const pre = Math.floor(Math.min(Math.round(PRE_MS * sr / 1000), s) / tick) * tick, post = Math.min(Math.round(POST_MS * sr / 1000), nF - e);
  const chans = fileChans.map(x => x.subarray(s - pre, e + post));
  return { chans, r0: pre, r1: pre + (e - s), len: e - s };
}

const API = { DEFAULTS, DIP_KNEE_DB, kStages, lp2, hp2, cascadeEnergy, tickInfo, integrated, momStats, momentary, blockEnergies, gatedI, activeMask, PRE_MS, POST_MS,
  prepare, selection, render, dipDelta, finalize, extract, noiseCurve, noiseStats, shapeDip, levelCurve, softDead, softRamp, filterOne, onePole, smooth };
root.SRDSP = API;
if (false) module.exports = API;
})(typeof self !== 'undefined' ? self : globalThis);
export const { SRDSP, SRDET } = self;
