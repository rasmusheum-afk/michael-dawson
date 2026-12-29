/* vr3-engine.js - the noise-versus-tonal engine of Vocal-Rider Lab 3.
   1. analyze(): a 43 ms STFT (48 kHz, 5 ms hop).  In every frame the spectrum is split bin by bin into a TONAL part (narrow peaks that stand well above the
      local noise floor: harmonics, nasal and semi-vowel partials) and a NOISE part (everything else).  Both are summed into 1/3-octave bands.
   2. Everything that depends on the three controls (sensitivity, A-weighting, the gain curve) is computed from those band powers afterwards (detect(),
      levelsDb(), curve*, dips(), render()), so that moving a control is instant.
   Units: dB for levels and gains, milliseconds for ramps, seconds for times. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {}, C = VR.core;
const TAU = Math.PI * 2, db10 = p => p > 1e-20 ? 10 * Math.log10(p) : -200, clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------- A-weighting (IEC 61672), 0 dB at 1 kHz ---------- */
function aWeightDb(f) {
  const f2 = f * f, ra = (12194 * 12194 * f2 * f2) / ((f2 + 20.6 * 20.6) * Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9)) * (f2 + 12194 * 12194));
  return 20 * Math.log10(ra) + 2.0;
}

/* ---------- bands: 1/3 octaves 63 Hz .. 16 kHz; every FFT bin is shared out between the bands (fractions add up to 1) ---------- */
const CENTERS = [63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];
const NB = CENTERS.length, STEP = Math.pow(2, 1 / 6), A_DB = Float64Array.from(CENTERS, aWeightDb);
const _bw = {};
function bandMap(N, sr) {
  const key = N + '|' + sr; if (_bw[key]) return _bw[key];
  const nb = N / 2 + 1, df = sr / N, k0 = new Int32Array(NB), k1 = new Int32Array(NB), w = [], bins = new Array(nb).fill(null);
  for (let b = 0; b < NB; b++) {
    const f0 = CENTERS[b] / STEP, f1 = CENTERS[b] * STEP, a = Math.max(0, Math.floor(f0 / df - 0.5)), e = Math.min(nb - 1, Math.ceil(f1 / df + 0.5)), ww = new Float32Array(e - a + 1);
    for (let k = a; k <= e; k++) { const lo = Math.max(f0, (k - 0.5) * df), hi = Math.min(f1, (k + 0.5) * df); ww[k - a] = hi > lo ? (hi - lo) / df : 0; }
    k0[b] = a; k1[b] = e; w.push(ww);
    for (let k = a; k <= e; k++) if (ww[k - a] > 0) (bins[k] = bins[k] || []).push(b, ww[k - a]);
  }
  return _bw[key] = { k0, k1, w, nb, df, bins };
}


/* ---------- periodicity: the circular autocorrelation of the windowed frame at lag tau is the cosine transform of its power spectrum ----------
   rho(tau) = sum_k P[k] cos(2 pi k tau / N) / sum_k P[k] / Rw(tau), with Rw the (linear) autocorrelation of the Hann window, is 1 for a periodic signal with period tau and 0 for noise. */
const _pt = {};
function periodTables(N, sr, o) {
  const key = [N, sr, o.f0min, o.f0max, o.kHz].join('|'); if (_pt[key]) return _pt[key];
  const w = C.hann(N), df = sr / N, kLo = 2, kHi = Math.min(N / 2 - 1, Math.floor(o.kHz * 1000 / df)), lags = [];
  for (let tau = sr / o.f0max; tau <= sr / o.f0min; tau *= 1.005) lags.push(tau);
  const nL = lags.length, nk = kHi - kLo + 1, cosT = new Float32Array(nL * nk), rw = new Float64Array(nL);
  for (let i = 0; i < nL; i++) {
    for (let k = kLo; k <= kHi; k++) cosT[i * nk + k - kLo] = Math.cos(TAU * k * lags[i] / N);
    const t0 = Math.floor(lags[i]), fr = lags[i] - t0; let a0 = 0, a1 = 0, w0 = 0;
    for (let n = 0; n < N; n++) { w0 += w[n] * w[n]; if (n + t0 < N) a0 += w[n] * w[n + t0]; if (n + t0 + 1 < N) a1 += w[n] * w[n + t0 + 1]; }
    rw[i] = (a0 * (1 - fr) + a1 * fr) / w0;
  }
  return _pt[key] = { lags: Float64Array.from(lags), nL, kLo, kHi, nk, cosT, rw, df };
}

/* ---------- the harmonic comb at a known f0: teeth at h*f0 that stand above the valleys beside them are tonal ---------- */
function combTeeth(P, off, lp, nb, s0, o, R) {
  const kc = R.kc, cth = R.cth, val = R.val; let nTeeth = 0;
  for (let pass = 0; pass < 2; pass++) {
    const hm = Math.min(120, Math.floor(Math.min(o.fMaxTeeth, 0.45 * nb * 2 * R.df) / (s0 * R.df)));
    nTeeth = 0; let sxx = 0, sxy = 0;
    for (let h = 1; h <= hm; h++) {
      const c = h * s0, a = Math.round(c) - 1, e = Math.round(c) + 1; if (e + 2 >= nb || a < 1) break;
      let k = a; for (let j = a + 1; j <= e; j++) if (lp[j] > lp[k]) k = j;
      kc[h] = k; nTeeth = h; if (pass === 0 && h <= 8) { sxx += h * h; sxy += h * k; }
    }
    if (pass === 0 && sxx > 0) { const sr = sxy / sxx; if (Math.abs(sr / s0 - 1) < 0.03) s0 = sr; }
  }
  if (nTeeth < 2) return 0;
  for (let h = 1; h <= nTeeth; h++) {
    const k = kc[h], kl = h > 1 ? kc[h - 1] : Math.max(0, Math.round(k - s0)), kr = h < nTeeth ? kc[h + 1] : Math.round(k + s0);
    const side = (a, b) => {                                           // valley between teeth a < b: mean power and mean log over the bins far enough from both
      const sp = b - a, dmin = Math.max(1.5, 0.3 * sp); let lo = Math.ceil(a + dmin), hi = Math.floor(b - dmin); if (hi < lo) { lo = hi = Math.round((a + b) / 2); }
      let sp_ = 0, sl = 0, n = 0; for (let j = lo; j <= hi; j++) { if (j < 0 || j >= nb) continue; sp_ += P[off + j]; sl += lp[j]; n++; } return n ? [sp_ / n, sl / n] : [P[off + k], lp[k]];
    };
    const L = side(kl, k), Rr = side(k, kr); val[2 * h] = L[0]; val[2 * h + 1] = Rr[0];
    cth[h] = ((lp[k - 1] + lp[k] + lp[k + 1]) / 3 - 0.5 * (L[1] + Rr[1])) * 4.3429;
  }
  let last = 0, fails = 0;
  for (let h = 1; h <= nTeeth; h++) {
    let sm = 0, n = 0; for (let j = Math.max(1, h - 2); j <= Math.min(nTeeth, h + 2); j++) { sm += cth[j]; n++; }
    const ok = sm / n >= o.acceptDb || (h <= 3 && cth[h] >= o.acceptDb);
    R.acc[h] = ok ? 1 : 0; if (ok) { last = h; fails = 0; } else if (++fails >= 3 && h > 3) break;
  }
  R.s0 = s0; return last;
}

/* ---------- the analysis ---------- */
const DEF = { N: 2048, hop: 240, f0min: 70, f0max: 900, kHz: 1.5, voicedRho: 0.5, acceptDb: 4, fMaxTeeth: 9000 };
/* x: Float32Array at sr; o.start/o.end: sample range (frame centres run from start by hop).
   returns { nF, hop, dt, start, sr, N, nb, df, Tb, Nb (frames x NB mean-square power), tot, rho (periodicity 0..1), f0 (Hz, 0 = not voiced), mask (optional Uint8, frames x nb: noise share 0..255) } */
function analyze(x, sr, o) {
  o = Object.assign({}, DEF, o || {});
  const N = o.N, hop = o.hop, start = o.start || 0, end = o.end != null ? o.end : x.length;
  const S = C.stft(x, { N, hop, sr, start, end }), nb = S.nb, nF = S.nF, P = S.P, bm = bandMap(N, sr), df = S.df, PT = periodTables(N, sr, o);
  const Tb = new Float32Array(nF * NB), Nb = new Float32Array(nF * NB), tot = new Float32Array(nF), rhoA = new Float32Array(nF), f0A = new Float32Array(nF);
  const keep = !!o.keepMask, mask = keep ? new Uint8Array(nF * nb) : null;
  const R = { eb: new Float64Array(NB), kc: new Int32Array(130), cth: new Float64Array(130), val: new Float64Array(262), acc: new Uint8Array(130), s0: 0, df };
  const lp = new Float64Array(nb), Tk = new Float32Array(nb), Ek = new Float32Array(nb), rho = new Float64Array(PT.nL), cosB = new Float64Array(nb);
  const { lags, nL, kLo, nk, cosT, rw } = PT;
  for (let t = 0; t < nF; t++) {
    const off = t * nb; let sum = 0;
    for (let k = 0; k < nb; k++) { const p = P[off + k]; sum += p; lp[k] = Math.log(p + 1e-14); }
    // 1. periodicity over 0..kHz: the lag with the strongest correlation, the shortest of the equally strong ones
    let e0 = 0; for (let k = kLo; k < kLo + nk; k++) e0 += P[off + k];
    let rmax = -1, voiced = false, tau0 = 0, rho0 = 0, rn = 1;
    if (e0 > 1e-16) {
      for (let i = 0; i < nL; i++) { let c = 0; const b0 = i * nk; for (let j = 0; j < nk; j++) c += P[off + kLo + j] * cosT[b0 + j]; rho[i] = c / (e0 * rw[i]); if (rho[i] > rmax) rmax = rho[i]; }
      if (rmax >= o.voicedRho) {
        let pick = -1; for (let i = 1; i < nL - 1; i++) if (rho[i] >= 0.9 * rmax && rho[i] >= rho[i - 1] && rho[i] >= rho[i + 1]) { pick = i; break; }
        if (pick < 0) { pick = 0; for (let i = 1; i < nL; i++) if (rho[i] > rho[pick]) pick = i; }
        let tp = lags[pick]; if (pick > 0 && pick < nL - 1) { const a = rho[pick - 1], b = rho[pick], c = rho[pick + 1], d = a - 2 * b + c; if (d < 0) tp *= Math.pow(1.005, 0.5 * (a - c) / d); }
        tau0 = tp; rho0 = Math.min(1, rho[pick]); rn = rw[pick]; voiced = true;
      }
    }
    rhoA[t] = voiced ? rho0 : Math.max(0, rmax); tot[t] = sum;
    if (!voiced) {
      f0A[t] = 0; for (let k = 0; k < nb; k++) { Tk[k] = 0; if (keep) mask[off + k] = 255; }
      for (let b = 0; b < NB; b++) { const a = bm.k0[b], ww = bm.w[b]; let sn = 0; for (let k = a; k <= bm.k1[b]; k++) sn += P[off + k] * ww[k - a]; Tb[t * NB + b] = 0; Nb[t * NB + b] = sn; }
      continue;
    }
    f0A[t] = sr / tau0;
    // 2. the teeth of the comb (resolved harmonics), bin by bin
    Tk.fill(0);
    const nT = combTeeth(P, off, lp, nb, N / tau0, o, R);
    for (let h = 1; h <= nT; h++) {
      if (!R.acc[h]) continue; const k = R.kc[h], v = 0.5 * (R.val[2 * h] + R.val[2 * h + 1]), sp = R.kc[Math.min(nT, h + 1)] - R.kc[Math.max(1, h - 1)];
      const wide = sp >= 4.5 || h === 1 ? 2 : 1;
      for (let d = -wide; d <= wide; d++) { const j = k + d; if (j < 0 || j >= nb) continue; const tp = (Math.abs(d) <= 1 ? 1 : 0.6) * Math.max(0, P[off + j] - v); if (tp > Tk[j]) Tk[j] = tp; }
    }
    // 3. the periodic share of every band at the lag found: what the comb could not resolve (low voices) but the autocorrelation still sees
    const th = TAU * tau0 / N;
    cosB[0] = 1; const c1 = Math.cos(th); cosB[1] = c1; for (let k = 2; k < nb; k++) cosB[k] = 2 * c1 * cosB[k - 1] - cosB[k - 2];
    for (let b = 0; b < NB; b++) {
      const a = bm.k0[b], ww = bm.w[b]; let sE = 0, sC = 0, sT = 0;
      for (let k = a; k <= bm.k1[b]; k++) { const w = ww[k - a]; if (w) { const p = P[off + k] * w; sE += p; sC += p * cosB[k]; sT += Tk[k] * w; } }
      Ek[b] = sE; const rb = sE > 1e-18 ? Math.max(0, Math.min(1, sC / (sE * rn))) : 0, extra = rb * sE - sT;
      R.eb[b] = extra > 0 && sE - sT > 1e-18 ? extra / (sE - sT) : 0;
    }
    for (let k = 0; k < nb; k++) {                                                 // per-bin reassignment: share-weighted mean of the bands the bin belongs to
      let e = 0, ws = 0; const kb = bm.bins[k]; if (kb) for (let i = 0; i < kb.length; i += 2) { e += R.eb[kb[i]] * kb[i + 1]; ws += kb[i + 1]; }
      const p = P[off + k]; if (ws > 0) Tk[k] += (e / ws) * Math.max(0, p - Tk[k]); if (Tk[k] > p) Tk[k] = p;
      if (keep) mask[off + k] = p > 0 ? Math.round(255 * (p - Tk[k]) / p) : 255;
    }
    for (let b = 0; b < NB; b++) {
      const a = bm.k0[b], ww = bm.w[b]; let st = 0, sn = 0;
      for (let k = a; k <= bm.k1[b]; k++) { const w = ww[k - a]; if (w) { st += Tk[k] * w; sn += (P[off + k] - Tk[k]) * w; } }
      Tb[t * NB + b] = st; Nb[t * NB + b] = sn;
    }
  }
  return { nF, hop, dt: hop / sr, start, sr, N, nb, df, Tb, Nb, tot, rho: rhoA, f0: f0A, mask };
}
/* ====================================================================================================================================
   Everything below depends on the three controls and runs on the stored band powers, so a control moves instantly.
   ==================================================================================================================================== */
const SIB = { R: [16.7, 24.3], exp: [0.54, 0.36], slew: [2.0, 1.1], k: 10, tau: 0.5 };           // the ramp law found earlier (sibilant row)
const LIM = { sensMin: 0, sensMax: 100, awMax: 2, thetaHi: 10, thetaLo: -10, lo: -48, hi: 6 };
const CFG = { hyst: 3, gapMs: 20, minMs: 12, gateDb: 6, leadMs: 0, lagMs: -9, deadzone: 0.4, floorGr: -24, levelFrames: 3 };

/* sensitivity 0..100 -> the noise-to-tonal ratio (dB) above which a frame counts as noise */
function thetaOf(sens) { return LIM.thetaHi + (LIM.thetaLo - LIM.thetaHi) * clamp(sens, 0, 100) / 100; }
function weightsFor(aw) { const W = new Float64Array(NB); for (let b = 0; b < NB; b++) W[b] = Math.pow(10, aw * A_DB[b] / 10); return W; }

/* per-frame tracks: r = noise/tonal ratio under the standard A-weighting (detection, fixed), Ln = noise level and Lx = total level under the dial's weighting */
function tracks(an, aw) {
  const nF = an.nF, W1 = weightsFor(1), Wa = weightsFor(aw), r = new Float32Array(nF), Ln = new Float32Array(nF), Lx = new Float32Array(nF);
  for (let t = 0; t < nF; t++) {
    let n1 = 0, t1 = 0, na = 0, ta = 0; const o = t * NB;
    for (let b = 0; b < NB; b++) { const n = an.Nb[o + b], tt = an.Tb[o + b]; n1 += n * W1[b]; t1 += tt * W1[b]; na += n * Wa[b]; ta += tt * Wa[b]; }
    r[t] = clamp(10 * Math.log10((n1 + 1e-14) / (t1 + 1e-14)), -40, 40); Ln[t] = 10 * Math.log10(na + 1e-14); Lx[t] = 10 * Math.log10(na + ta + 1e-14);
  }
  return { r, Ln, Lx, aw };
}
function pct(a, p, pick) {
  const v = []; for (let i = 0; i < a.length; i++) if (!pick || pick(i)) v.push(a[i]); if (!v.length) return NaN; v.sort((x, y) => x - y);
  return v[Math.min(v.length - 1, Math.max(0, Math.floor(p * (v.length - 1))))];
}
/* the speech reference (loud voiced frames, same weighting) and the noise floor of a file */
function levelsOf(an, tr) {
  const nV = (() => { let n = 0; for (let t = 0; t < an.nF; t++) if (an.f0[t] > 0) n++; return n; })();
  const ref = nV >= 20 ? pct(tr.Lx, 0.95, i => an.f0[i] > 0) : pct(tr.Lx, 0.95), floor = pct(tr.Lx, 0.05);
  return { ref, floor };
}
function median3(a) { const n = a.length, y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = a[Math.max(0, i - 1)], q = a[i], r = a[Math.min(n - 1, i + 1)]; y[i] = Math.max(Math.min(p, q), Math.min(Math.max(p, q), r)); } return y; }

/* noise events: runs of frames whose noise-to-tonal ratio is above the threshold, with hysteresis; level = the loudest 15 ms of noise under the dial's weighting, relative to the speech reference */
function detect(an, tr, lv, sens, o) {
  o = Object.assign({}, CFG, o || {});
  const nF = an.nF, th = thetaOf(sens), lo = th - o.hyst, r = median3(tr.r), act = new Uint8Array(nF), dt = an.dt, t0s = an.start / an.sr;
  let on = false;
  for (let t = 0; t < nF; t++) {
    const gate = tr.Ln[t] - lv.floor >= o.gateDb; const v = r[t];
    if (!on) { if (v > th && gate) on = true; } else if (v < lo || !gate) on = false;
    act[t] = on ? 1 : 0;
  }
  const runs = []; let a = -1;
  for (let t = 0; t <= nF; t++) { if (t < nF && act[t]) { if (a < 0) a = t; } else if (a >= 0) { runs.push([a, t - 1]); a = -1; } }
  const gapF = Math.round(o.gapMs / 1000 / dt), minF = Math.max(1, Math.round(o.minMs / 1000 / dt)), merged = [];
  for (const run of runs) { const L = merged[merged.length - 1]; if (L && run[0] - L[1] - 1 <= gapF) L[1] = run[1]; else merged.push(run.slice()); }
  const ev = [], tf = t => t0s + t * dt;
  for (const [c0, c1] of merged) {
    if (c1 - c0 + 1 < minF) continue;
    let x0 = c0, x1 = c1;                                                    // sub-frame threshold crossings
    if (c0 > 0 && r[c0] !== r[c0 - 1]) x0 = c0 - clamp((r[c0] - th) / (r[c0] - r[c0 - 1]), 0, 1);
    if (c1 < nF - 1 && r[c1] !== r[c1 + 1]) x1 = c1 + clamp((r[c1] - th) / (r[c1] - r[c1 + 1]), 0, 1);
    let peak = -1e9, pk = c0; const L = o.levelFrames;
    for (let t = c0; t <= c1; t++) { let s = 0, n = 0; for (let u = Math.max(c0, t - (L >> 1)); u <= Math.min(c1, t + (L >> 1)); u++) { s += Math.pow(10, tr.Ln[u] / 10); n++; } const v = 10 * Math.log10(s / n + 1e-14); if (v > peak) { peak = v; pk = t; } }
    let rmax = -99; for (let t = c0; t <= c1; t++) if (r[t] > rmax) rmax = r[t];
    ev.push({ c0, c1, t0: tf(x0) - o.leadMs / 1000, t1: tf(x1) + o.lagMs / 1000, tPeak: tf(pk), lev: peak, rel: peak - lv.ref, rmax });
  }
  return ev;
}

/* ---------- the gain-reduction curve: a path of cubic Bezier segments through NODES ----------
   Input level on the vertical axis (y), output level on the horizontal axis (x), both dB re the speech reference.
   A node is { x, y, hi:[dx,dy], ho:[dx,dy], sm }: hi and ho are the handles (incoming and outgoing) as offsets from the node, as the user set them;
   sm = smooth (pulling one handle turns the other so that both stay on one line).
   What keeps it a usable transfer curve:
     - one output for every input: the path only ever climbs in y (nodes rise by at least MINDY, an outgoing handle never points down, an incoming one
       never up, and the two handles of a segment never turn it back down: see pairScale);
     - it only ever turns down: output <= input (the diagonal) and output >= input - CAP (the deepest cut the engine applies);
     - the first node sits on the diagonal (below it nothing changes), and above the last node the path goes on straight along its end tangent.
   The output is otherwise free: it may fall as the input rises (a loud event can come out quieter than a medium one).
   fixCurve() places the nodes. It never rewrites handles because of something else that moved: eff() works out, every time, the handle that fits the
   situation now (the stored one pulled back inside the rules), so a handle that had to give way gets its length back when the room returns. */
const MAXN = 12, MINDY = 0.1, HMIN = 0.05, XMIN = LIM.lo, CAP = -CFG.floorGr;
const DEF_CURVE = { nodes: [{ x: -16, y: -16, hi: [0, 0], ho: [5.5, 5.5], sm: false }, { x: -8, y: 3, hi: [-2.5, -5.5], ho: [0, 0], sm: false }] };
const fin = (v, d) => (typeof v === 'number' && isFinite(v)) ? v : d, r4 = v => Math.round(v * 10000) / 10000;
const vec2 = (a, dx, dy) => Array.isArray(a) && a.length >= 2 ? [fin(a[0], dx), fin(a[1], dy)] : [dx, dy];
const lowX = y => Math.max(XMIN, y - CAP);                           // the left edge of the allowed band at input level y
function fromP(p) {                                                 // the first version of this page stored four points of one cubic
  const q = p.map(r => [fin(r && r[0], 0), fin(r && r[1], 0)]);
  return { nodes: [{ x: q[0][0], y: q[0][1], hi: [0, 0], ho: [q[1][0] - q[0][0], q[1][1] - q[0][1]], sm: false }, { x: q[3][0], y: q[3][1], hi: [q[2][0] - q[3][0], q[2][1] - q[3][1]], ho: [0, 0], sm: false }] };
}
/* a handle (offset v from its node a) pulled back to where it is legal: never backwards in y (at most maxDy of it, when given), and its end inside the band.
   xMin: the left edge of what is on screen, when a drag must stay on screen. */
function fitHandle(isOut, a, v, maxDy, xMin) {
  let dy = isOut ? Math.max(0, v[1]) : Math.min(0, v[1]);
  if (maxDy != null) { const m = Math.max(0, maxDy); if (Math.abs(dy) > m) dy = isOut ? m : -m; }
  const yh = a.y + dy, xl = Math.min(yh, Math.max(xMin == null ? XMIN : xMin, yh - CAP)), xh = clamp(a.x + v[0], xl, yh);
  return [xh - a.x, dy];
}
/* the two handles of a segment (a = how far up the outgoing one reaches, b = how far back the incoming one reaches) must not turn the segment's y back down anywhere.
   With Dy the segment's rise, y keeps climbing exactly when a + b - sqrt(a*b) <= Dy: a little more than a + b <= Dy, so both handles may reach the whole rise when they share it.
   pairScale: 1 when that holds, else the factor that brings both back onto the edge of it. pairMax: the longest rise a handle may have beside a partner of rise b. */
const pairScale = (a, b, Dy) => { const d = a + b - Math.sqrt(a * b); return d > Dy + 1e-9 ? Dy / d : 1; };
const pairMax = (b, Dy) => { b = clamp(b, 0, Math.max(Dy, 0)); const z = (Math.sqrt(b) + Math.sqrt(Math.max(0, 4 * Dy - 3 * b))) / 2; return z * z; };
function fixCurve(c) {
  let src = c && Array.isArray(c.nodes) ? c.nodes : (c && Array.isArray(c.p) && c.p.length === 4 ? fromP(c.p).nodes : null);
  if (!src || src.length < 2) return JSON.parse(JSON.stringify(DEF_CURVE));
  if (src.length > MAXN) src = src.slice(0, MAXN - 1).concat([src[src.length - 1]]);
  let cur = fixPass(src), key = JSON.stringify(cur);
  for (let k = 0; k < 4; k++) { const nx = fixPass(cur.nodes), kk = JSON.stringify(nx); cur = nx; if (kk === key) break; key = kk; }     // rounding can undo a fit by a hair: go round again until nothing moves
  return cur;
}
function fixPass(src) {
  const n = src.length, N = src.map(q => { q = q || {}; return { x: fin(q.x, 0), y: fin(q.y, 0), hi: vec2(q.hi, 0, 0), ho: vec2(q.ho, 0, 0), sm: !!q.sm }; });
  const room = i => LIM.hi - (n - 1 - i) * MINDY;
  N[0].y = r4(clamp(N[0].y, LIM.lo, room(0))); N[0].x = N[0].y;
  for (let i = 1; i < n; i++) { const y = r4(clamp(N[i].y, N[i - 1].y + MINDY, room(i))); N[i].y = y; N[i].x = r4(clamp(N[i].x, lowX(y), y)); }
  for (let i = 0; i < n; i++) {                                      // only what no other node can change: the handle's direction in y, and sane numbers
    const q = N[i];
    q.hi = i > 0 ? [r4(clamp(q.hi[0], -100, 100)), r4(clamp(q.hi[1], -100, 0))] : [0, 0];
    q.ho = i < n - 1 ? [r4(clamp(q.ho[0], -100, 100)), r4(clamp(q.ho[1], 0, 100))] : [0, 0];
  }
  return { nodes: N };
}
/* the handles as they work out now: each stored handle pulled back inside the rules, and the pair of a segment scaled together when they would turn y back down */
function eff(c) {
  const N = c.nodes, n = N.length, H = new Array(n);
  for (let i = 0; i < n; i++) H[i] = { hi: i > 0 ? fitHandle(false, N[i], N[i].hi) : [0, 0], ho: i < n - 1 ? fitHandle(true, N[i], N[i].ho) : [0, 0] };
  for (let i = 0; i < n - 1; i++) {
    const A = N[i], B = N[i + 1], a = H[i].ho, b = H[i + 1].hi, s = pairScale(a[1], -b[1], B.y - A.y);
    if (s < 1) { H[i].ho = fitHandle(true, A, [a[0] * s, a[1] * s]); H[i + 1].hi = fitHandle(false, B, [b[0] * s, b[1] * s]); }
  }
  return H;
}
function bezPt(P, u) { const v = 1 - u, a = v * v * v, b = 3 * v * v * u, d = 3 * v * u * u, e = u * u * u; return [a * P[0][0] + b * P[1][0] + d * P[2][0] + e * P[3][0], a * P[0][1] + b * P[1][1] + d * P[2][1] + e * P[3][1]]; }
function segOf(c, i, H) { H = H || eff(c); const A = c.nodes[i], B = c.nodes[i + 1]; return [[A.x, A.y], [A.x + H[i].ho[0], A.y + H[i].ho[1]], [B.x + H[i + 1].hi[0], B.y + H[i + 1].hi[1]], [B.x, B.y]]; }
function extSlope(c, H) {                                           // output change per input change above the last node: the end tangent, kept inside the band up to the top
  const n = c.nodes.length, L = c.nodes[n - 1], P = segOf(c, n - 2, H); let tx = P[3][0] - P[2][0], ty = P[3][1] - P[2][1];
  if (Math.hypot(tx, ty) < 1e-6) { tx = P[3][0] - P[1][0]; ty = P[3][1] - P[1][1]; } if (Math.hypot(tx, ty) < 1e-6) { tx = P[3][0] - P[0][0]; ty = P[3][1] - P[0][1]; }
  const rise = LIM.hi - L.y, s = ty > 1e-9 ? tx / ty : (tx >= 0 ? 1 : -1), sMin = rise > 1e-9 ? (lowX(LIM.hi) - L.x) / rise : -1;
  return clamp(s, sMin, 1);
}
function curveOut(c, inDb, H) {
  const N = c.nodes, n = N.length; if (inDb <= N[0].y) return inDb; H = H || eff(c);
  const Ln = N[n - 1]; if (inDb >= Ln.y) return Ln.x + extSlope(c, H) * (inDb - Ln.y);
  let i = 0; while (i < n - 2 && N[i + 1].y < inDb) i++;
  const P = segOf(c, i, H); let a = 0, b = 1; for (let k = 0; k < 40; k++) { const m = 0.5 * (a + b); if (bezPt(P, m)[1] < inDb) a = m; else b = m; }
  return bezPt(P, 0.5 * (a + b))[0];
}
function curveGr(c, inDb) { return Math.min(0, curveOut(c, inDb) - inDb); }
const curveThreshold = c => c.nodes[0].y;
/* the whole transfer curve as polylines: id = the identity part below the first node, main = the segments, ext = the straight run above the last node */
function curvePath(c, per) {
  per = per || 36; const N = c.nodes, n = N.length, H = eff(c), main = [[N[0].x, N[0].y]];
  for (let i = 0; i < n - 1; i++) { const P = segOf(c, i, H); for (let k = 1; k <= per; k++) main.push(bezPt(P, k / per)); }
  const Ln = N[n - 1];
  return { id: [[LIM.lo, LIM.lo], [N[0].x, N[0].y]], main, ext: Ln.y < LIM.hi - 1e-9 ? [[Ln.x, Ln.y], [Ln.x + extSlope(c, H) * (LIM.hi - Ln.y), LIM.hi]] : [] };
}
/* a node inserted into segment i at parameter u: the curve keeps exactly its shape (de Casteljau) */
function splitAt(c, i, u) {
  const N = c.nodes; if (N.length >= MAXN || i < 0 || i >= N.length - 1) return null;
  const P = segOf(c, i), lp = (a, b) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  const Q0 = lp(P[0], P[1]), Q1 = lp(P[1], P[2]), Q2 = lp(P[2], P[3]), R0 = lp(Q0, Q1), R1 = lp(Q1, Q2), Sx = lp(R0, R1);
  if (Sx[1] - N[i].y < MINDY || N[i + 1].y - Sx[1] < MINDY) return null;
  const out = JSON.parse(JSON.stringify(c)), A = out.nodes[i], B = out.nodes[i + 1];
  A.ho = [Q0[0] - A.x, Q0[1] - A.y]; B.hi = [Q2[0] - B.x, Q2[1] - B.y];
  out.nodes.splice(i + 1, 0, { x: Sx[0], y: Sx[1], hi: [R0[0] - Sx[0], R0[1] - Sx[1]], ho: [R1[0] - Sx[0], R1[1] - Sx[1]], sm: true });
  return fixCurve(out);
}
/* a node added on the straight run above the last node: it becomes the new end */
function addOnExt(c, inDb) {
  const N = c.nodes, n = N.length, Ln = N[n - 1]; if (n >= MAXN || inDb - Ln.y < 2 * MINDY || inDb > LIM.hi + 1e-9) return null;
  const sl = extSlope(c), d = inDb - Ln.y, ex = sl * d, out = JSON.parse(JSON.stringify(c));
  out.nodes[n - 1].ho = [ex / 3, d / 3]; out.nodes.push({ x: Ln.x + ex, y: inDb, hi: [-ex / 3, -d / 3], ho: [0, 0], sm: false });
  return fixCurve(out);
}
/* the handles of node i set to the smooth, even tangent through its neighbours (what fits is what is stored) */
function autoHandles(c, i) {
  const out = JSON.parse(JSON.stringify(c)), N = out.nodes, n = N.length; if (i < 0 || i >= n) return fixCurve(out);
  const q = N[i], pv = i > 0 ? N[i - 1] : null, nx = i < n - 1 ? N[i + 1] : null, dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  let tx, ty; if (pv && nx) { tx = nx.x - pv.x; ty = nx.y - pv.y; } else if (nx) { tx = nx.x - q.x; ty = nx.y - q.y; } else { tx = q.x - pv.x; ty = q.y - pv.y; }
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  if (nx) q.ho = [tx * dist(q, nx) / 3, ty * dist(q, nx) / 3]; if (pv) q.hi = [-tx * dist(pv, q) / 3, -ty * dist(pv, q) / 3]; q.sm = true;
  const f = fixCurve(out), H = eff(f); f.nodes[i].hi = H[i].hi.map(r4); f.nodes[i].ho = H[i].ho.map(r4);
  return f;
}
/* the curve as a table (for the saved settings) */
function curveTable(c, step) { step = step || 3; const t = []; for (let v = LIM.lo; v <= LIM.hi + 1e-9; v += step) { const o = curveOut(c, v); t.push({ input: +v.toFixed(1), output: +o.toFixed(2), gain: +Math.min(0, o - v).toFixed(2) }); } return t; }

/* ---------- ramps, merging and rendering (the ramp-length-to-gain-reduction law found earlier) ---------- */
const sigm = v => 1 / (1 + Math.exp(-v));
function s10(u, k) { if (u <= 0) return 0; if (u >= 1) return 1; const a = sigm(-k / 2), b = sigm(k / 2); return (sigm(k * (u - 0.5)) - a) / (b - a); }
const SLOPE_PEAK = k => { const a = sigm(-k / 2), b = sigm(k / 2); return (k / 4) / (b - a); };
function rampsFor(g, speed) {
  if (!g) return { rin: 0, rout: 0 };
  const sp = speed || 1, a = Math.abs(g) / 6; let rin = SIB.R[0] * Math.pow(a, SIB.exp[0]) / sp, rout = SIB.R[1] * Math.pow(a, SIB.exp[1]) / sp;
  const k = SLOPE_PEAK(SIB.k), mi = k * Math.abs(g) / SIB.slew[0], mo = k * Math.abs(g) / SIB.slew[1];
  return { rin: Math.max(rin, mi), rout: Math.max(rout, mo) };
}
function dips(events, curve, o) {
  o = Object.assign({}, CFG, o || {}); const out = [];
  for (const e of events) {
    let g = curveGr(curve, e.rel); if (g > -o.deadzone) { out.push(Object.assign({}, e, { g: 0, out: e.rel, rin: 0, rout: 0 })); continue; }
    g = Math.max(g, o.floorGr); const rp = rampsFor(g); out.push(Object.assign({}, e, { g, out: e.rel + g, rin: rp.rin, rout: rp.rout }));
  }
  return out;
}
function eventCurveAt(ev, t) {
  const g = ev.g; if (!g) return 0;
  if (t < ev.t0) { const r = ev.rin / 1000; return t <= ev.t0 - r ? 0 : g * s10((t - (ev.t0 - r)) / r, SIB.k); }
  if (t <= ev.t1) return g;
  const r = ev.rout / 1000; return t >= ev.t1 + r ? 0 : g * (1 - s10((t - ev.t1) / r, SIB.k));
}
/* soft-minimum merge on a 2 kHz grid; t = 0 is the first sample of the buffer (times of the events are relative to it) */
function gainCurve(events, dur, rate) {
  rate = rate || 2000; const n = Math.ceil(dur * rate) + 1, tau = SIB.tau, acc = new Float64Array(n); let any = 0;
  for (const ev of events) {
    if (!ev.g) continue; any = 1;
    const a = Math.max(0, Math.floor((ev.t0 - ev.rin / 1000) * rate)), b = Math.min(n - 1, Math.ceil((ev.t1 + ev.rout / 1000) * rate));
    for (let i = a; i <= b; i++) acc[i] += Math.exp(-eventCurveAt(ev, i / rate) / tau) - 1;
  }
  const G = new Float32Array(n); if (any) for (let i = 0; i < n; i++) G[i] = acc[i] === 0 ? 0 : -tau * Math.log(1 + acc[i]);
  return { G, rate, n };
}
function applyCurve(x, sr, cv) {
  const y = new Float32Array(x.length), rate = cv.rate, G = cv.G, n = cv.n;
  for (let i = 0; i < x.length; i++) { const u = i / sr * rate, k = Math.floor(u); const g = k >= n - 1 ? G[n - 1] : G[k] + (G[k + 1] - G[k]) * (u - k); y[i] = g === 0 ? x[i] : x[i] * Math.pow(10, g / 20); }
  return y;
}
function curveAtT(cv, t) { const u = t * cv.rate, k = Math.floor(u); if (k < 0) return cv.G[0]; if (k >= cv.n - 1) return cv.G[cv.n - 1]; return cv.G[k] + (cv.G[k + 1] - cv.G[k]) * (u - k); }


/* ---------- listening to the split: the per-bin noise share of analyze({keepMask}) applied to the STFT and put back together (noise + tonal = the original) ---------- */
function decompose(x, p) {                                          // p: { start, end, hop, N, nF, nb, mask }
  const N = p.N, hop = p.hop, nb = p.nb, len = p.end - p.start, w = C.hann(N), plan = C.fftPlan(N), re = plan.re, im = plan.im, half = N >> 1;
  const noise = new Float32Array(len), tonal = new Float32Array(len), norm = new Float32Array(len), zr = new Float64Array(N), zi = new Float64Array(N);
  for (let t = 0; t < p.nF; t++) {
    const c = p.start + t * hop - half;
    for (let n = 0; n < N; n++) { const a = c + n; re[n] = a >= 0 && a < x.length ? x[a] * w[n] : 0; im[n] = 0; }
    C.fft(re, im, plan); const off = t * nb;
    for (let k = 0; k <= half; k++) {
      const m = p.mask[off + k] / 255, nr = re[k] * m, ni = im[k] * m, tr = re[k] - nr, ti = im[k] - ni;
      zr[k] = nr - ti; zi[k] = ni + tr;
      if (k > 0 && k < half) { const j = N - k; zr[j] = nr + ti; zi[j] = -ni + tr; }                // mirror: N(-k) = conj N(k), T(-k) = conj T(k)
    }
    for (let k = 0; k < N; k++) { re[k] = zr[k]; im[k] = -zi[k]; }
    C.fft(re, im, plan);
    for (let n = 0; n < N; n++) { const o = c + n - p.start; if (o < 0 || o >= len) continue; const g = w[n] / N; noise[o] += re[n] * g; tonal[o] -= im[n] * g; norm[o] += w[n] * w[n]; }
  }
  for (let i = 0; i < len; i++) { const g = norm[i] > 1e-3 ? 1 / norm[i] : 0; noise[i] *= g; tonal[i] *= g; }
  return { noise, tonal };
}

VR.eng3 = { decompose, aWeightDb, CENTERS, NB, A_DB, bandMap, analyze, DEF, db10, clamp, SIB, LIM, CFG, thetaOf, weightsFor, tracks, levelsOf, detect, DEF_CURVE, MAXN, MINDY, HMIN, XMIN, CAP, fitHandle, pairScale, pairMax, eff, bezPt, segOf, extSlope, curveOut, curveGr, curveThreshold, curvePath, splitAt, addOnExt, autoHandles, curveTable, fixCurve, rampsFor, dips, eventCurveAt, gainCurve, applyCurve, curveAtT, s10, pct, median3 };
})(typeof self !== 'undefined' ? self : globalThis);
