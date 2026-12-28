/* vr-core.js: shared signal helpers for the Vocal-Rider Lab (page and workers).
   FFT and short-time power spectra, band layouts, biquad filters, K-weighting and LUFS, small statistics. No DOM. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const TAU = 2 * Math.PI;
const SR = 48000;                                   // every clip is held as 48 kHz mono
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const toDb = p => 10 * Math.log10(p > 1e-20 ? p : 1e-20);        // power ratio to dB
const ampDb = a => 20 * Math.log10(a > 1e-10 ? a : 1e-10);       // amplitude ratio to dB
const fromDb = d => Math.exp(d * Math.LN10 / 20);                // dB to amplitude ratio
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100, r3 = x => Math.round(x * 1000) / 1000;

/* ---------- seeded random numbers and hashes ---------- */
function rng(seed) {                                              // mulberry32
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * f());
  f.pick = arr => arr[Math.floor(f() * arr.length)];
  f.norm = () => { let u = 0; while (u === 0) u = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * f()); };
  return f;
}
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function hashArr(x, step) {                                      // quick fingerprint of samples
  let h = 2166136261 >>> 0; step = step || Math.max(1, (x.length / 4096) | 0);
  for (let i = 0; i < x.length; i += step) { h ^= Math.round(x[i] * 32767) & 0xffff; h = Math.imul(h, 16777619); }
  h ^= x.length; return (h >>> 0).toString(36);
}

/* ---------- statistics ---------- */
function sortedCopy(a) { const b = Float64Array.from(a); b.sort(); return b; }
function pctSorted(s, p) { if (!s.length) return NaN; const i = clamp(p, 0, 1) * (s.length - 1), a = Math.floor(i), b = Math.ceil(i); return s[a] + (s[b] - s[a]) * (i - a); }
function percentile(a, p) { return pctSorted(sortedCopy(a), p); }
function mean(a) { let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v) { s += v; n++; } } return n ? s / n : NaN; }
function std(a) { const m = mean(a); let s = 0, n = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === v) { s += (v - m) * (v - m); n++; } } return n > 1 ? Math.sqrt(s / (n - 1)) : NaN; }

/* ---------- FFT and short-time power spectra ---------- */
const plans = {};
function fftPlan(N) {
  if (plans[N]) return plans[N];
  const bits = Math.round(Math.log2(N)), rev = new Uint32Array(N), cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N; i++) { let r = 0, v = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (v & 1); v >>= 1; } rev[i] = r; }
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(TAU * i / N); sin[i] = -Math.sin(TAU * i / N); }
  return plans[N] = { N, rev, cos, sin, re: new Float64Array(N), im: new Float64Array(N) };
}
function fft(re, im, p) {                                         // in place, forward
  const N = p.N, rev = p.rev, cos = p.cos, sin = p.sin;
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half, wr = cos[k], wi = sin[k];
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
const winCache = {};
function hann(N) { return winCache[N] || (winCache[N] = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(TAU * i / N))); }
/* Power spectra of centred frames. Frame t is centred on sample start + t*hop. P[t*nb + k] is scaled so that the sum over k is the
   window-weighted mean square of the frame (Parseval), which makes band sums comparable with time-domain levels. */
function stft(x, o) {
  const N = o.N || 512, hop = o.hop || 120, start = o.start || 0, end = o.end == null ? x.length : o.end;
  const nF = Math.max(1, Math.floor((end - start) / hop) + 1), nb = N / 2 + 1, w = hann(N), p = fftPlan(N), re = p.re, im = p.im;
  let sw = 0; for (let i = 0; i < N; i++) sw += w[i] * w[i];
  const sc = 1 / (N * sw), P = new Float32Array(nF * nb), half = N >> 1, len = x.length;
  for (let t = 0; t < nF; t += 2) {
    const c0 = start + t * hop, c1 = start + (t + 1) * hop, two = t + 1 < nF;
    for (let i = 0; i < N; i++) {
      const a = c0 - half + i, b = c1 - half + i;
      re[i] = a >= 0 && a < len ? x[a] * w[i] : 0;
      im[i] = two && b >= 0 && b < len ? x[b] * w[i] : 0;
    }
    fft(re, im, p);
    for (let k = 0; k < nb; k++) {
      const kn = (N - k) & (N - 1), zr = re[k], zi = im[k], nr = re[kn], ni = im[kn];
      const ar = (zr + nr) * 0.5, ai = (zi - ni) * 0.5, br = (zi + ni) * 0.5, bi = -(zr - nr) * 0.5, m = k === 0 || k === half ? sc : 2 * sc;
      P[t * nb + k] = (ar * ar + ai * ai) * m;
      if (two) P[(t + 1) * nb + k] = (br * br + bi * bi) * m;
    }
  }
  return { P, nF, nb, N, hop, start, sr: o.sr || SR, df: (o.sr || SR) / N };
}
/* Band layouts. weights(edges) gives, for every band, how much of each FFT bin falls inside it (bins are df wide, centred on k*df). */
const BARK_EDGES = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500];
const OCT_EDGES = [45, 90, 180, 355, 710, 1400, 2800, 5600, 11200, 22400];
const OCT_NAMES = ['63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
const ZONE_EDGES = [0, 200, 500, 1000, 2000, 4000, 6000, 10000, 24000];
const ZONE_NAMES = ['z0-0.2k', 'z0.2-0.5k', 'z0.5-1k', 'z1-2k', 'z2-4k', 'z4-6k', 'z6-10k', 'z10k+'];
const BARK_NAMES = Array.from({ length: 24 }, (_, i) => 'b' + (i + 1));
function bandWeights(edges, N, sr) {
  const nb = N / 2 + 1, df = sr / N, W = [];
  for (let b = 0; b + 1 < edges.length; b++) {
    const f0 = edges[b], f1 = Math.min(edges[b + 1], sr / 2 + df / 2), w = new Float32Array(nb);
    for (let k = 0; k < nb; k++) { const lo = Math.max(f0, (k - 0.5) * df), hi = Math.min(f1, (k + 0.5) * df); if (hi > lo) w[k] = (hi - lo) / df; }
    W.push(w);
  }
  return W;
}
function bandPowers(S, W) {                                       // frames x bands, Float32Array
  const nb = S.nb, nB = W.length, out = new Float32Array(S.nF * nB), P = S.P;
  for (let t = 0; t < S.nF; t++) {
    const o = t * nb;
    for (let b = 0; b < nB; b++) { const w = W[b]; let s = 0; for (let k = 0; k < nb; k++) { const wk = w[k]; if (wk) s += P[o + k] * wk; } out[t * nB + b] = s; }
  }
  return out;
}

/* ---------- biquads (RBJ) ---------- */
const bq = (b0, b1, b2, a0, a1, a2) => ({ b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 });
function bqPeak(sr, f0, g, Q) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * Q); return bq(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A); }
function bqLowShelf(sr, f0, g, S) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / 2 * Math.sqrt((A + 1 / A) * (1 / (S || 1) - 1) + 2), q = 2 * Math.sqrt(A) * al;
  return bq(A * ((A + 1) - (A - 1) * c + q), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - q), (A + 1) + (A - 1) * c + q, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - q); }
function bqHighShelf(sr, f0, g, S) { const A = Math.pow(10, g / 40), w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / 2 * Math.sqrt((A + 1 / A) * (1 / (S || 1) - 1) + 2), q = 2 * Math.sqrt(A) * al;
  return bq(A * ((A + 1) + (A - 1) * c + q), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - q), (A + 1) - (A - 1) * c + q, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - q); }
function bqHigh(sr, f0, Q) { const w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * (Q || Math.SQRT1_2)); return bq((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); }
function bqLow(sr, f0, Q) { const w = TAU * f0 / sr, c = Math.cos(w), al = Math.sin(w) / (2 * (Q || Math.SQRT1_2)); return bq((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al); }
function bqRun(x, c) {                                            // returns a new Float32Array
  const n = x.length, y = new Float32Array(n), b0 = c.b0, b1 = c.b1, b2 = c.b2, a1 = c.a1, a2 = c.a2; let z1 = 0, z2 = 0;
  for (let i = 0; i < n; i++) { const v = x[i], o = b0 * v + z1; z1 = b1 * v - a1 * o + z2; z2 = b2 * v - a2 * o; y[i] = o; }
  return y;
}
function bqChain(x, list) { let y = x; for (const c of list) y = bqRun(y, c); return y; }
function bqMagDb(list, sr, f) {                                   // magnitude of a cascade at f Hz, in dB
  const w = TAU * f / sr, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w); let db = 0;
  for (const c of list) { const nr = c.b0 + c.b1 * c1 + c.b2 * c2, ni = -(c.b1 * s1 + c.b2 * s2), dr = 1 + c.a1 * c1 + c.a2 * c2, di = -(c.a1 * s1 + c.a2 * s2); db += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di)); }
  return db;
}

/* ---------- K-weighting, loudness (ITU-R BS.1770) ---------- */
function kCoefs(sr) {
  const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196, K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
  const s1 = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
  const f1 = 38.13547087602444, Q1 = 0.5003270373238773, K1 = Math.tan(Math.PI * f1 / sr), a01 = 1 + K1 / Q1 + K1 * K1;
  return [s1, { b0: 1, b1: -2, b2: 1, a1: 2 * (K1 * K1 - 1) / a01, a2: (1 - K1 / Q1 + K1 * K1) / a01 }];
}
const kGainDb = (sr, f) => bqMagDb(kCoefs(sr), sr, f);
function kFilter(x, sr) { return bqChain(x, kCoefs(sr)); }
/* A meter keeps running sums of power per 1 ms tick: raw and K-weighted, with an optional mask (1 = leave this sample out of the "unmarked" sums).
   mean(i0, i1) gives mean-square over samples [i0, i1) with tick resolution. */
function makeMeter(x, sr, mask) {
  const n = x.length, tick = Math.max(8, Math.round(sr / 1000)), nT = Math.ceil(n / tick), y = kFilter(x, sr);
  const R = new Float64Array(nT + 1), K = new Float64Array(nT + 1), Ru = mask ? new Float64Array(nT + 1) : null, Ku = mask ? new Float64Array(nT + 1) : null, Cu = mask ? new Float64Array(nT + 1) : null;
  for (let t = 0; t < nT; t++) {
    const a = t * tick, b = Math.min(n, a + tick); let r = 0, k = 0, ru = 0, ku = 0, cu = 0;
    for (let i = a; i < b; i++) { const p = x[i] * x[i], q = y[i] * y[i]; r += p; k += q; if (mask && !mask[i]) { ru += p; ku += q; cu++; } }
    R[t + 1] = R[t] + r; K[t + 1] = K[t] + k;
    if (mask) { Ru[t + 1] = Ru[t] + ru; Ku[t + 1] = Ku[t] + ku; Cu[t + 1] = Cu[t] + cu; }
  }
  const tAt = i => clamp(i / tick, 0, nT);
  function sum(C, i0, i1) { const a = tAt(i0), b = tAt(i1), ia = Math.floor(a), ib = Math.floor(b); const fa = C[ia] + (C[Math.min(nT, ia + 1)] - C[ia]) * (a - ia), fb = C[ib] + (C[Math.min(nT, ib + 1)] - C[ib]) * (b - ib); return fb - fa; }
  return {
    n, sr, tick, y,
    meanR: (i0, i1) => i1 > i0 ? sum(R, i0, i1) / (i1 - i0) : 0,
    meanK: (i0, i1) => i1 > i0 ? sum(K, i0, i1) / (i1 - i0) : 0,
    meanRu: (i0, i1) => { if (!mask) return NaN; const c = sum(Cu, i0, i1); return c > 0 ? sum(Ru, i0, i1) / c : NaN; },
    meanKu: (i0, i1) => { if (!mask) return NaN; const c = sum(Cu, i0, i1); return c > 0 ? sum(Ku, i0, i1) / c : NaN; },
    unmarkedFrac: (i0, i1) => mask && i1 > i0 ? sum(Cu, i0, i1) / (i1 - i0) : NaN
  };
}
const lufsOf = ms => ms > 0 ? -0.691 + 10 * Math.log10(ms) : -120;       // mean square of K-weighted signal to LUFS
const rmsDb = ms => ms > 0 ? 10 * Math.log10(ms) : -120;
function momentarySeries(meter, hopMs, winMs, centred) {           // LUFS every hopMs over a winMs window (centred or trailing)
  const sr = meter.sr, hop = Math.round(hopMs * sr / 1000), win = Math.round(winMs * sr / 1000), n = Math.ceil(meter.n / hop), out = new Float32Array(n);
  for (let j = 0; j < n; j++) { const c = j * hop, a = centred ? c - win / 2 : c - win, b = centred ? c + win / 2 : c; out[j] = lufsOf(meter.meanK(Math.max(0, a | 0), Math.min(meter.n, b | 0))); }
  return out;
}
function integratedLufs(meter) {                                  // BS.1770-4: 400 ms blocks, 75 % overlap, -70 LUFS and -10 LU gates
  const sr = meter.sr, blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr), E = [];
  if (meter.n < blk) { const e = meter.meanK(0, meter.n); return lufsOf(e); }
  for (let a = 0; a + blk <= meter.n; a += hop) E.push(meter.meanK(a, a + blk));
  const g1 = E.filter(e => lufsOf(e) > -70); if (!g1.length) return -120;
  const m1 = g1.reduce((s, e) => s + e, 0) / g1.length, g2 = g1.filter(e => lufsOf(e) > lufsOf(m1) - 10);
  return g2.length ? lufsOf(g2.reduce((s, e) => s + e, 0) / g2.length) : lufsOf(m1);
}

/* ---------- small filters ---------- */
function firLow(fc, sr, taps) {                                   // windowed-sinc low-pass kernel
  const h = new Float64Array(taps), m = (taps - 1) / 2; let s = 0;
  for (let i = 0; i < taps; i++) { const t = i - m, a = t === 0 ? 2 * fc / sr : Math.sin(TAU * fc / sr * t) / (Math.PI * t), w = 0.54 - 0.46 * Math.cos(TAU * i / (taps - 1)); h[i] = a * w; s += h[i]; }
  for (let i = 0; i < taps; i++) h[i] /= s; return h;
}
function decimate(x, factor, fc, sr) {                            // low-pass then keep every factor-th sample
  const h = firLow(fc, sr, 8 * factor + 1), m = (h.length - 1) / 2, n = Math.floor(x.length / factor), y = new Float32Array(n);
  for (let j = 0; j < n; j++) { const c = j * factor; let s = 0; for (let i = 0; i < h.length; i++) { const k = c + i - m; if (k >= 0 && k < x.length) s += h[i] * x[k]; } y[j] = s; }
  return y;
}

/* ---------- WAV ---------- */
function wavBlobParts(chunks, sr, bits) {                         // chunks: array of Float32Array (mono); returns [header, ...pcm parts]
  let n = 0; for (const c of chunks) n += c.length;
  const bytes = bits === 16 ? 2 : 4, dataLen = n * bytes, hd = new DataView(new ArrayBuffer(44));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) hd.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); hd.setUint32(4, 36 + dataLen, true); w(8, 'WAVE'); w(12, 'fmt '); hd.setUint32(16, 16, true); hd.setUint16(20, bits === 16 ? 1 : 3, true); hd.setUint16(22, 1, true);
  hd.setUint32(24, sr, true); hd.setUint32(28, sr * bytes, true); hd.setUint16(32, bytes, true); hd.setUint16(34, bits, true); w(36, 'data'); hd.setUint32(40, dataLen, true);
  const parts = [hd.buffer];
  for (const c of chunks) {
    if (bits === 16) { const o = new Int16Array(c.length); for (let i = 0; i < c.length; i++) o[i] = clamp(Math.round(c[i] * 32767), -32768, 32767); parts.push(o.buffer); }
    else parts.push(c.slice().buffer);
  }
  return parts;
}

VR.core = { SR, TAU, clamp, toDb, ampDb, fromDb, r1, r2, r3, rng, hashStr, hashArr, percentile, pctSorted, sortedCopy, mean, std, fftPlan, fft, hann, stft, BARK_EDGES, OCT_EDGES, OCT_NAMES, ZONE_EDGES, ZONE_NAMES, BARK_NAMES, bandWeights, bandPowers,
  bqPeak, bqLowShelf, bqHighShelf, bqHigh, bqLow, bqRun, bqChain, bqMagDb, kCoefs, kGainDb, kFilter, makeMeter, lufsOf, rmsDb, momentarySeries, integratedLufs, firLow, decimate, wavBlobParts };
})(typeof self !== 'undefined' ? self : globalThis);
