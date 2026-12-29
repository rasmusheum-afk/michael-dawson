/* rider-core.js: the fitted Smart-Rider.
   engine frames (vr3-engine.js, 5 ms hop) -> 67 features per frame -> tree ensemble (fitted to the reviewer's own gain decisions) -> dip depth per frame -> gain curve.
   The feature maths is a line-by-line port of the Python it was fitted with (framefeat.py); parity.js checks both give the same dips.
   No DOM: runs in the page, in a worker and in node. Needs vr-core.js and vr3-engine.js loaded first. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const C = VR.core, E = VR.eng3;
const SR = 48000, HOP = 240, DT = HOP / SR, NG = 9;
const EDGES = [0, 250, 500, 1000, 2000, 3150, 5000, 8000, 12500, 1e9];
const W150 = 61, W400 = 161;                       // +-150 ms and +-400 ms in 5 ms frames
const dbp = p => 10 * Math.log10(p + 1e-14);

let GRP = null, AW = null, SHW = null, SHG = null, SHS2 = 1;
function init() {
  if (GRP) return;
  GRP = new Int32Array(E.NB);                      // which of the nine band groups each of the 25 third-octave bands belongs to
  for (let b = 0; b < E.NB; b++) { let k = 0; for (let i = 1; i < EDGES.length - 1; i++) if (E.CENTERS[b] >= EDGES[i]) k++; GRP[b] = k; }
  AW = new Float64Array(E.NB); for (let b = 0; b < E.NB; b++) AW[b] = Math.pow(10, E.A_DB[b] / 10);
  SHW = new Float64Array(480); SHS2 = 0;           // symmetric Hann, as numpy.hanning(480)
  for (let n = 0; n < 480; n++) { SHW[n] = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / 479); SHS2 += SHW[n] * SHW[n]; }
  SHG = new Int32Array(257);                       // group of each bin of the 512-point short FFT
  for (let k = 0; k <= 256; k++) { const f = k * SR / 512; let g = 0; for (let i = 0; i < NG; i++) if (f >= EDGES[i] && f < EDGES[i + 1]) g = i; SHG[k] = g; }
}

/* ---------- small filters on a column, edge value repeated (scipy mode 'nearest') ---------- */
function rankFilter(a, w, rank) {                  // the rank-th smallest (0-based) of every window of w values
  const n = a.length, h = w >> 1, out = new Float64Array(n), win = new Float64Array(w);
  const val = j => a[j < 0 ? 0 : j >= n ? n - 1 : j];
  for (let k = 0; k < w; k++) win[k] = val(k - h);
  win.sort(); out[0] = win[rank];
  for (let i = 1; i < n; i++) {
    const o = val(i - 1 - h), v = val(i + h);
    if (o !== v) {
      let lo = 0, hi = w - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < o) lo = m + 1; else hi = m; }
      win.copyWithin(lo, lo + 1, w);               // drop the outgoing value, then put the incoming one in its place
      let a0 = 0, b0 = w - 1; while (a0 < b0) { const m = (a0 + b0) >> 1; if (win[m] < v) a0 = m + 1; else b0 = m; }
      win.copyWithin(a0 + 1, a0, w - 1); win[a0] = v;
    }
    out[i] = win[rank];
  }
  return out;
}
const medFilter = (a, w) => rankFilter(a, w, w >> 1);
const pct10 = (a, w) => rankFilter(a, w, Math.floor(w * 10 / 100));
function movingMean(a, w) {                        // uniform_filter1d, window centred, edges repeated
  const n = a.length, h = w >> 1, out = new Float64Array(n), cs = new Float64Array(n + 2 * h + 1);
  for (let i = 0; i < n + 2 * h; i++) { const j = i - h; cs[i + 1] = cs[i] + a[j < 0 ? 0 : j >= n ? n - 1 : j]; }
  for (let i = 0; i < n; i++) out[i] = (cs[i + w] - cs[i]) / w;
  return out;
}
function medianOf(v) { const s = Float64Array.from(v).sort(); const n = s.length; return n % 2 ? s[n >> 1] : 0.5 * (s[n / 2 - 1] + s[n / 2]); }
function pctLin(v, p) { const s = Float64Array.from(v).sort(), i = p * (s.length - 1), a = Math.floor(i), b = Math.ceil(i); return s[a] + (s[b] - s[a]) * (i - a); }

/* the 10 ms short-window band powers (HF detail the 43 ms engine window smears): frame t is centred on sample t*240 */
function shortBands(x, nF) {
  init(); const out = new Float64Array(nF * NG), plan = C.fftPlan(512), re = plan.re, im = plan.im, n = x.length;
  for (let t = 0; t < nF; t++) {
    const base = t * HOP - 240;
    for (let i = 0; i < 480; i++) { const j = base + i; re[i] = j >= 0 && j < n ? x[j] * SHW[i] : 0; im[i] = 0; }
    for (let i = 480; i < 512; i++) { re[i] = 0; im[i] = 0; }
    C.fft(re, im, plan);
    for (let k = 0; k <= 256; k++) out[t * NG + SHG[k]] += (re[k] * re[k] + im[k] * im[k]) / SHS2;
  }
  return out;
}

/* the 67 features of every frame; x = the signal the engine analysed, an = engine.analyze(x), tr = engine.tracks(an, 1) */
function features(x, an, tr) {
  init();
  const nF = an.nF, NB = E.NB, Nb = an.Nb, Tb = an.Tb;
  const Nn = [], Tt = [], Tot = [], Sh = [];
  for (let g = 0; g < NG; g++) { Nn.push(new Float64Array(nF)); Tt.push(new Float64Array(nF)); Tot.push(new Float64Array(nF)); Sh.push(new Float64Array(nF)); }
  const sn = new Float64Array(NG), st = new Float64Array(NG), Lna = new Float64Array(nF), Lxa = new Float64Array(nF), vo = new Float64Array(nF);
  const SB = shortBands(x, nF);
  let nV = 0;
  for (let t = 0; t < nF; t++) {
    sn.fill(0); st.fill(0); let pn = 0, px = 0; const o = t * NB;
    for (let b = 0; b < NB; b++) { const n_ = Nb[o + b], t_ = Tb[o + b]; sn[GRP[b]] += n_; st[GRP[b]] += t_; pn += n_ * AW[b]; px += (n_ + t_) * AW[b]; }
    for (let g = 0; g < NG; g++) { Nn[g][t] = dbp(sn[g]); Tt[g][t] = dbp(st[g]); Tot[g][t] = dbp(sn[g] + st[g]); Sh[g][t] = dbp(SB[t * NG + g]); }
    Lna[t] = dbp(pn); Lxa[t] = dbp(px); vo[t] = an.f0[t] > 0 ? 1 : 0; nV += vo[t];
  }
  const den = movingMean(vo, W400), cols = [], names = [];
  const add = (name, arr) => { cols.push(Float32Array.from(arr)); names.push(name); };      // held as float32, as the fit's table was
  for (let g = 0; g < NG; g++) {
    const baseN = medFilter(Nn[g], W150), floorT = pct10(Tot[g], W400);
    const tv = new Float64Array(nF); for (let t = 0; t < nF; t++) tv[t] = Tot[g][t] * vo[t];
    const num = movingMean(tv, W400);
    let fb; if (nV > 10) { const v = []; for (let t = 0; t < nF; t++) if (vo[t]) v.push(Tot[g][t]); fb = medianOf(v); } else fb = medianOf(Tot[g]);
    const dN = new Float64Array(nF), nfl = new Float64Array(nF), nvo = new Float64Array(nF);
    for (let t = 0; t < nF; t++) { const vref = den[t] > 0.05 ? num[t] / Math.max(den[t], 1e-6) : fb; dN[t] = Nn[g][t] - baseN[t]; nfl[t] = Nn[g][t] - floorT[t]; nvo[t] = Nn[g][t] - vref; }
    add('Nn' + g, Nn[g]); add('Tt' + g, Tt[g]); add('dNn' + g, dN); add('Nfl' + g, nfl); add('Nvo' + g, nvo);
    if (g >= 4) {
      const baseS = medFilter(Sh[g], W150), dS = new Float64Array(nF); for (let t = 0; t < nF; t++) dS[t] = Sh[g][t] - baseS[t];
      add('dSh' + g, dS); add('Sh' + g, Sh[g]);
    }
  }
  const lv = new Float64Array(nF); for (let t = 0; t < nF; t++) lv[t] = Lxa[t] * vo[t];
  const numA = movingMean(lv, W400), medLxa = medianOf(Lxa), vrefA = new Float64Array(nF);
  for (let t = 0; t < nF; t++) vrefA[t] = den[t] > 0.05 ? numA[t] / Math.max(den[t], 1e-6) : medLxa;
  const bn = medFilter(Lna, W150), bx = medFilter(Lxa, W150), floorA = pct10(Lxa, W400);
  let ref95; if (nV >= 20) { const v = []; for (let t = 0; t < nF; t++) if (vo[t]) v.push(Lxa[t]); ref95 = pctLin(v, 0.95); } else ref95 = pctLin(Lxa, 0.95);
  const rho = Float64Array.from(an.rho), r = Float64Array.from(tr.r);
  const lnr = new Float64Array(nF), lxr = new Float64Array(nF), lnd = new Float64Array(nF), lxd = new Float64Array(nF), lrf = new Float64Array(nF);
  for (let t = 0; t < nF; t++) { lnr[t] = Lna[t] - vrefA[t]; lxr[t] = Lxa[t] - vrefA[t]; lnd[t] = Lna[t] - bn[t]; lxd[t] = Lxa[t] - bx[t]; lrf[t] = Lna[t] - ref95; }
  add('voiced', vo); add('rho', rho); add('r', r); add('Lna', Lna); add('Lxa', Lxa); add('Lna_rel', lnr); add('Lxa_rel', lxr);
  add('Lna_d150', lnd); add('Lxa_d150', lxd); add('vref_a', vrefA); add('floor_a', floorA); add('Lna_rel_file', lrf);
  return { names, cols, nF };
}

/* ---------- the fitted trees ---------- */
function loadModel(j) {
  const M = { names: j.names, nFeat: j.names.length, base: j.base, nT: j.root.length, version: j.version || '' };
  M.feat = Int16Array.from(j.feat); M.thr = Float64Array.from(j.thr); M.left = Int32Array.from(j.left); M.right = Int32Array.from(j.right); M.val = Float64Array.from(j.val); M.root = Int32Array.from(j.root);
  return M;
}
function predict(M, cols, nF) {
  const { feat, thr, left, right, val, root, nT } = M, out = new Float64Array(nF);
  for (let t = 0; t < nF; t++) {
    let s = M.base;
    for (let k = 0; k < nT; k++) { let i = root[k], f; while ((f = feat[i]) >= 0) i = cols[f][t] <= thr[i] ? left[i] : right[i]; s += val[i]; }
    out[t] = s;
  }
  return out;
}
function median5(a) {                              // 5-frame median, edges repeated
  const n = a.length, out = new Float32Array(n), w = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { for (let k = 0; k < 5; k++) { const j = i + k - 2; w[k] = a[j < 0 ? 0 : j >= n ? n - 1 : j]; } w.sort((p, q) => p - q); out[i] = w[2]; }
  return out;
}

/* ---------- a whole signal: windows of about 6 s (the middle 3 s kept) so a long file never needs one huge analysis ----------
   Levelling: the whole signal is moved once, so that its integrated loudness is the target (-23 LUFS plus the chain's trim), like each clip was when the model
   was fitted. Quiet passages stay quiet, as they are when played. A clip (7.5 s or less) is one window, exactly as in the fit. */
function plan(y, M, o) {
  o = Object.assign({ target: -23, coreS: 3, marginS: 1.5, minRel: -30, keepFeatures: false }, o || {});
  const n = y.length, nFT = Math.floor(n / HOP) + 1, core = Math.round(o.coreS * SR / HOP) * HOP, margin = Math.round(o.marginS * SR / HOP) * HOP;
  const fileL = C.integratedLufs(C.makeMeter(y, SR)), wins = [];
  if (n <= core * 2.5) wins.push([0, n, 0, n]);
  else for (let c0 = 0; c0 < n; c0 += core) { const c1 = Math.min(n, c0 + core); wins.push([Math.max(0, c0 - margin), Math.min(n, c1 + margin), c0, c1]); }
  const off = fileL > -69 ? o.target - fileL : 0;
  return { n, nFT, wins, fileL, off, o, raw: new Float32Array(nFT), F: o.keepFeatures ? new Float32Array(nFT * M.nFeat) : null, skipped: 0 };
}
function runWindow(y, M, P, wi) {                  // one window: level it, analyse it, predict, keep the middle
  const [ws, we, c0, c1] = P.wins[wi], last = c1 >= P.n, seg = y.slice(ws, we);
  if (P.wins.length > 1) { const L = C.integratedLufs(C.makeMeter(seg, SR)); if (!(L > P.fileL + P.o.minRel)) { P.skipped++; return; } }   // a pause: nothing to ride
  const k = C.fromDb(P.off); for (let i = 0; i < seg.length; i++) seg[i] *= k;
  const an = E.analyze(seg, SR, {}), tr = E.tracks(an, 1.0), fe = features(seg, an, tr), pr = predict(M, fe.cols, an.nF);
  const g0 = ws / HOP, f0 = c0 / HOP, f1 = last ? P.nFT : c1 / HOP;
  for (let f = f0; f < f1; f++) { const t = f - g0; if (t < 0 || t >= an.nF) continue; P.raw[f] = pr[t]; if (P.F) for (let j = 0; j < M.nFeat; j++) P.F[f * M.nFeat + j] = fe.cols[j][t]; }
}
function finish(P) { return { nF: P.nFT, raw: P.raw, depth: median5(P.raw), F: P.F, info: { windows: P.wins.length, skipped: P.skipped, fileLufs: P.fileL, offsetDb: P.off } }; }
function depthOf(y, M, o) {
  const P = plan(y, M, o);
  for (let wi = 0; wi < P.wins.length; wi++) { if (P.o.onProgress) P.o.onProgress(wi / P.wins.length); runWindow(y, M, P, wi); }
  if (P.o.onProgress) P.o.onProgress(1);
  return finish(P);
}

/* ---------- dials -> gain curve ---------- */
/* depth in dB per frame -> dB shown/applied: scaled by k, only where at least thr */
function shaped(depth, k, thr) { const out = new Float32Array(depth.length); for (let i = 0; i < out.length; i++) { const d = depth[i] * k; out[i] = d >= thr && d > 0 ? d : 0; } return out; }
/* gain in dB (negative) on a 6 kHz grid: the frame values joined by straight lines, then smoothed with a 10 ms Hann. gainAt(i) gives it at any 48 kHz sample. */
function gainGrid(shape, n) {
  const D = 8, rate = SR / D, nG = Math.ceil(n / D) + 1, g = new Float64Array(nG), nF = shape.length;
  for (let j = 0; j < nG; j++) { const t = j * D / SR, u = t / DT, a = Math.floor(u); g[j] = a >= nF - 1 ? -shape[nF - 1] : -(shape[a] + (shape[a + 1] - shape[a]) * (u - a)); }
  const kk = (Math.floor(0.010 * rate) | 1), w = new Float64Array(kk); let sw = 0; for (let i = 0; i < kk; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (kk - 1)); sw += w[i]; }
  const h = kk >> 1, out = new Float64Array(nG);
  for (let j = 0; j < nG; j++) { let s = 0; for (let i = 0; i < kk; i++) { const q = j + i - h; if (q >= 0 && q < nG) s += g[q] * w[i]; } out[j] = s / sw; }
  return { grid: out, D };
}
function gainSamples(gg, n) {                      // Float32Array of linear gains, one per sample
  const { grid, D } = gg, out = new Float32Array(n), L = grid.length;
  for (let i = 0; i < n; i++) { const u = i / D, a = Math.floor(u), b = Math.min(L - 1, a + 1), db = grid[Math.min(L - 1, a)] + (grid[b] - grid[Math.min(L - 1, a)]) * (u - a); out[i] = db > -1e-3 ? 1 : Math.pow(10, db / 20); }
  return out;
}

VR.rider = { SR, HOP, DT, NG, init, features, loadModel, predict, median5, plan, runWindow, finish, depthOf, shaped, gainGrid, gainSamples, shortBands, rankFilter, medFilter, pct10, movingMean };
})(typeof self !== 'undefined' ? self : globalThis);
