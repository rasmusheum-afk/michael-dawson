/* vr-render.js: preparing clips (phrase splitting, normalising), the random settings, the processing chain (gain, EQ, compressor, expander,
   momentary-LUFS leveler), the sigmoid gain curves, and the order in which every clip and every setting are strung together. */
(function (root) {
'use strict';
const VR = root.VR = root.VR || {};
const C = VR.core, SR = C.SR;

/* ---------- normalising ---------- */
function peakOf(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = x[i] < 0 ? -x[i] : x[i]; if (a > p) p = a; } return p; }
function normalizeClip(x, sr, o) {
  o = o || {}; const target = o.targetLufs != null ? o.targetLufs : -23, lim = o.peakDb != null ? o.peakDb : -1;
  const lufs = C.integratedLufs(C.makeMeter(x, sr)), pkDb = C.ampDb(peakOf(x));
  let g = lufs > -69 ? target - lufs : 0, limited = false;
  if (pkDb + g > lim) { g = lim - pkDb; limited = true; }
  const k = C.fromDb(g), y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * k;
  return { y, gainDb: g, lufs, peakDb: pkDb + g, limited };
}

/* ---------- splitting a long file into phrases at pauses ---------- */
function frameDb(x, sr, hopMs, winMs) {
  const hop = Math.round(sr * hopMs / 1000), win = Math.round(sr * winMs / 1000), n = Math.max(1, Math.floor((x.length - win) / hop) + 1), out = new Float32Array(n);
  for (let j = 0; j < n; j++) { let s = 0; const a = j * hop, b = Math.min(x.length, a + win); for (let i = a; i < b; i++) s += x[i] * x[i]; out[j] = C.rmsDb(s / Math.max(1, b - a)); }
  return { db: out, hop: hop / sr };
}
function splitPhrases(x, sr, o) {
  o = Object.assign({ mode: 'pauses', minPause: 0.45, minClip: 1.0, maxClip: 20, pad: 0.15 }, o || {});
  const dur = x.length / sr;
  if (o.mode === 'whole' || dur < 0.3) return [{ t0: 0, t1: dur }];
  const F = frameDb(x, sr, 10, 20), db = F.db, n = db.length, sorted = C.sortedCopy(db), floor = C.pctSorted(sorted, 0.1), ref = C.pctSorted(sorted, 0.92);
  const thr = Math.max(floor + 8, ref - 35);
  if (ref < floor + 12) return [{ t0: 0, t1: dur }];
  const minFr = Math.round(o.minPause / F.hop), segs = []; let i = 0;
  while (i < n) {                                                  // speech runs separated by pauses of at least minPause
    while (i < n && db[i] < thr) i++;
    if (i >= n) break;
    let a = i, lastLoud = i;
    while (i < n) {
      if (db[i] >= thr) lastLoud = i;
      else if (i - lastLoud >= minFr) break;
      i++;
    }
    segs.push([a * F.hop, (lastLoud + 2) * F.hop]);
  }
  if (!segs.length) return [{ t0: 0, t1: dur }];
  let out = segs.map((s, k) => {                                    // pad into the pauses, but never past their middle
    const prevEnd = k ? segs[k - 1][1] : 0, nextStart = k < segs.length - 1 ? segs[k + 1][0] : dur;
    const t0 = Math.max(0, s[0] - Math.min(o.pad, (s[0] - prevEnd) / 2 + (k ? 0 : o.pad))), t1 = Math.min(dur, s[1] + Math.min(o.pad, (nextStart - s[1]) / 2 + (k < segs.length - 1 ? 0 : o.pad)));
    return { t0, t1 };
  });
  for (let k = 1; k < out.length; k++) if (out[k].t0 < out[k - 1].t1) { const m = (out[k].t0 + out[k - 1].t1) / 2; out[k].t0 = m; out[k - 1].t1 = m; }
  for (let guard = 0; guard < 500; guard++) {                       // merge pieces that are too short into their closer neighbour
    let k = out.findIndex(s => s.t1 - s.t0 < o.minClip && out.length > 1); if (k < 0) break;
    const gl = k > 0 ? out[k].t0 - out[k - 1].t1 : Infinity, gr = k < out.length - 1 ? out[k + 1].t0 - out[k].t1 : Infinity;
    if (gl <= gr) { out[k - 1].t1 = out[k].t1; out.splice(k, 1); } else { out[k + 1].t0 = out[k].t0; out.splice(k, 1); }
  }
  const res = [];
  for (const s of out) {                                            // cut overlong pieces at their quietest point
    let a = s.t0; const b = s.t1;
    while (b - a > o.maxClip) {
      const lo = Math.floor((a + o.maxClip * 0.45) / F.hop), hi = Math.min(n - 1, Math.floor((a + o.maxClip * 0.95) / F.hop)); let best = lo, bv = Infinity;
      for (let j = lo; j <= hi; j++) { const v = db[j] + (db[j - 1] || 0) * 0.5 + (db[j + 1] || 0) * 0.5; if (v < bv) { bv = v; best = j; } }
      const cut = (best + 1) * F.hop; res.push({ t0: a, t1: cut }); a = cut;
    }
    res.push({ t0: a, t1: b });
  }
  return res.filter(s => s.t1 - s.t0 > 0.15);
}

/* ---------- random settings ---------- */
const RANGES = {
  subtle: { gain: 1.5, trim: 1.5, tilt: 1.5, shelf: 1.5, nb: [0, 1], bg: 2.0, bq: [0.7, 1.8], hpf: [0, 70], cp: 0.55, cr: [1.2, 1.8], ct: [-26, -17], ck: [6, 12], ca: [8, 30], cl: [80, 250], ep: 0.45, er: [1.15, 1.6], et: [-52, -45], ea: [2, 8], el: [80, 220], eg: [-6, -12], lp: 0.15, ld: [0.15, 0.35] },
  medium: { gain: 3.5, trim: 2.5, tilt: 3.5, shelf: 3.5, nb: [1, 2], bg: 4.5, bq: [0.7, 3], hpf: [0, 110], cp: 0.8, cr: [1.8, 3.5], ct: [-30, -18], ck: [4, 10], ca: [3, 20], cl: [60, 200], ep: 0.7, er: [1.5, 2.6], et: [-49, -40], ea: [2, 6], el: [60, 180], eg: [-12, -18], lp: 0.3, ld: [0.3, 0.6] },
  bold: { gain: 6, trim: 3.5, tilt: 6, shelf: 6, nb: [2, 3], bg: 8, bq: [0.8, 4.5], hpf: [60, 160], cp: 0.95, cr: [3, 8], ct: [-38, -20], ck: [0, 8], ca: [1, 12], cl: [40, 160], ep: 0.9, er: [2, 5], et: [-46, -34], ea: [1, 4], el: [40, 140], eg: [-18, -30], lp: 0.5, ld: [0.5, 0.9] }
};
function mkSettings(S, seed, o) {
  o = o || {}; const R = C.rng((seed >>> 0) || 1), out = [], mix = o.mix || [0.35, 0.35, 0.30];
  for (let i = 0; i < S; i++) {
    if (i === 0) { out.push({ i: 0, tag: 'original', gain: 0, trim: 0, eq: { hpf: 0, tilt: 0, lo: 0, air: 0, bells: [] }, comp: null, exp: null, lev: null }); continue; }
    const u = R(), tag = u < mix[0] ? 'subtle' : u < mix[0] + mix[1] ? 'medium' : 'bold', P = RANGES[tag], sgn = () => (R() < 0.5 ? -1 : 1);
    const bells = []; for (let b = R.int(P.nb[0], P.nb[1]); b > 0; b--) bells.push({ f: Math.round(Math.exp(R.range(Math.log(150), Math.log(9500)))), g: C.r1(sgn() * R.range(0.4, 1) * P.bg), q: C.r2(R.range(P.bq[0], P.bq[1])) });
    bells.sort((a, b) => a.f - b.f);
    const eq = { hpf: R() < 0.55 ? Math.round(R.range(P.hpf[0], P.hpf[1]) / 5) * 5 : 0, tilt: C.r1(R.range(-1, 1) * P.tilt), lo: C.r1(R.range(-1, 1) * P.shelf * 0.6), air: C.r1(R.range(-1, 1) * P.shelf), bells };
    const comp = R() < P.cp ? { thr: C.r1(R.range(P.ct[0], P.ct[1])), ratio: C.r2(R.range(P.cr[0], P.cr[1])), knee: C.r1(R.range(P.ck[0], P.ck[1])), att: C.r1(R.range(P.ca[0], P.ca[1])), rel: Math.round(R.range(P.cl[0], P.cl[1])) } : null;
    const exp = R() < P.ep ? { thr: C.r1(R.range(P.et[0], P.et[1])), ratio: C.r2(R.range(P.er[0], P.er[1])), att: C.r1(R.range(P.ea[0], P.ea[1])), rel: Math.round(R.range(P.el[0], P.el[1])), range: C.r1(R.range(P.eg[0], P.eg[1])) } : null;
    const lev = R() < P.lp ? { depth: C.r2(R.range(P.ld[0], P.ld[1])), maxUp: C.r1(R.range(3, 8)), maxDown: C.r1(R.range(4, 10)), att: Math.round(R.range(30, 120)), rel: Math.round(R.range(120, 400)), gate: 18 } : null;
    out.push({ i, tag, gain: C.r1(R.range(-1, 1) * P.gain), trim: C.r1(R.range(-1, 1) * P.trim), eq, comp, exp, lev });
  }
  return out;
}
function describeSetting(s) {
  if (!s || s.tag === 'original') return 'original (normalised only)';
  const p = [`${s.tag}`, `gain ${s.gain >= 0 ? '+' : ''}${s.gain} dB`];
  const e = s.eq; if (e.hpf) p.push(`HPF ${e.hpf} Hz`); if (e.tilt) p.push(`tilt ${e.tilt >= 0 ? '+' : ''}${e.tilt} dB`); if (e.lo) p.push(`low ${e.lo >= 0 ? '+' : ''}${e.lo}`); if (e.air) p.push(`air ${e.air >= 0 ? '+' : ''}${e.air}`);
  for (const b of e.bells) p.push(`bell ${b.f} Hz ${b.g >= 0 ? '+' : ''}${b.g} dB Q${b.q}`);
  if (s.comp) p.push(`comp ${s.comp.thr} dB ${s.comp.ratio}:1`); if (s.exp) p.push(`exp ${s.exp.thr} dB ${s.exp.ratio}:1`); if (s.lev) p.push(`leveler ${Math.round(s.lev.depth * 100)}%`);
  return p.join(', ');
}

/* ---------- processing ---------- */
function eqList(eq, sr) {
  const L = []; if (!eq) return L;
  if (eq.hpf) { L.push(C.bqHigh(sr, eq.hpf, Math.SQRT1_2)); }
  if (eq.tilt) { L.push(C.bqLowShelf(sr, 300, -eq.tilt / 2, 1)); L.push(C.bqHighShelf(sr, 3000, eq.tilt / 2, 1)); }
  if (eq.lo) L.push(C.bqLowShelf(sr, 120, eq.lo, 1));
  if (eq.air) L.push(C.bqHighShelf(sr, 9000, eq.air, 1));
  for (const b of eq.bells || []) L.push(C.bqPeak(sr, Math.min(b.f, sr * 0.45), b.g, b.q));
  return L;
}
function applyEq(x, eq, sr) { const L = eqList(eq, sr); return L.length ? C.bqChain(x, L) : Float32Array.from(x); }
function detectorDb(x, sr, i, st) { return 0; }
function compress(x, p, sr) {
  const n = x.length, y = new Float32Array(n), aa = Math.exp(-1 / (Math.max(0.05, p.att) * 1e-3 * sr)), ar = Math.exp(-1 / (Math.max(1, p.rel) * 1e-3 * sr)), pr = Math.exp(-1 / (0.001 * sr));
  const T = p.thr, R = p.ratio, W = p.knee || 0, sl = 1 / R - 1; let e = 0, gs = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] < 0 ? -x[i] : x[i]; e = a > e ? a : e * pr + a * (1 - pr);
    const L = e > 1e-7 ? 20 * Math.log10(e) : -140, over = L - T; let gr = 0;
    if (2 * over < -W) gr = 0; else if (W > 0 && 2 * Math.abs(over) <= W) gr = sl * (over + W / 2) * (over + W / 2) / (2 * W); else gr = sl * over;
    gs = gr < gs ? aa * gs + (1 - aa) * gr : ar * gs + (1 - ar) * gr;
    y[i] = gs === 0 ? x[i] : x[i] * Math.pow(10, gs / 20);
  }
  return y;
}
function expand(x, p, sr) {
  const n = x.length, y = new Float32Array(n), ao = Math.exp(-1 / (Math.max(0.05, p.att) * 1e-3 * sr)), ac = Math.exp(-1 / (Math.max(1, p.rel) * 1e-3 * sr)), pr = Math.exp(-1 / (0.002 * sr));
  const T = p.thr, R = p.ratio, rng = p.range; let e = 0, gs = 0;
  for (let i = 0; i < n; i++) {
    const a = x[i] < 0 ? -x[i] : x[i]; e = a > e ? a : e * pr + a * (1 - pr);
    const L = e > 1e-7 ? 20 * Math.log10(e) : -140, under = T - L; let g = 0;
    if (under > 0) { g = -(R - 1) * under; if (g < rng) g = rng; }
    gs = g > gs ? ao * gs + (1 - ao) * g : ac * gs + (1 - ac) * g;                 // opening is quick, closing follows the release time
    y[i] = gs > -1e-4 ? x[i] : x[i] * Math.pow(10, gs / 20);
  }
  return y;
}
/* momentary-LUFS leveler: gain follows (target - momentary loudness), measured every 10 ms over a centred 400 ms K-weighted window */
function momentaryLevel(x, p, sr, opt) {
  const meter = C.makeMeter(x, sr), M = C.momentarySeries(meter, 10, 400, true), target = opt && opt.target != null ? opt.target : C.integratedLufs(meter), n = M.length, g = new Float32Array(n);
  const aa = Math.exp(-10 / Math.max(5, p.att)), ar = Math.exp(-10 / Math.max(5, p.rel)); let gs = 0;
  for (let j = 0; j < n; j++) {
    let want = 0;
    if (M[j] > target - (p.gate || 18)) { want = p.depth * (target - M[j]); if (want > p.maxUp) want = p.maxUp; if (want < -p.maxDown) want = -p.maxDown; }
    gs = want < gs ? aa * gs + (1 - aa) * want : ar * gs + (1 - ar) * want; g[j] = gs;
  }
  const y = new Float32Array(x.length), hop = sr / 100;
  for (let i = 0; i < x.length; i++) { const u = i / hop, j = Math.min(n - 1, u | 0), j1 = Math.min(n - 1, j + 1), gd = g[j] + (g[j1] - g[j]) * (u - j); y[i] = x[i] * (gd === 0 ? 1 : Math.pow(10, gd / 20)); }
  return { y, curve: g, lufs: target };
}
function processClip(x, s, sr, o) {
  o = o || {}; const info = { setting: s.i };
  if (!s || s.tag === 'original') return { y: Float32Array.from(x), info };
  let y = Float32Array.from(x);
  if (s.gain) { const k = C.fromDb(s.gain); for (let i = 0; i < y.length; i++) y[i] *= k; }
  y = applyEq(y, s.eq, sr);
  if (s.comp) y = compress(y, s.comp, sr);
  if (s.exp) y = expand(y, s.exp, sr);
  if (s.lev) { const r = momentaryLevel(y, s.lev, sr); y = r.y; info.levCurve = r.curve; }
  const target = (o.targetLufs != null ? o.targetLufs : -23) + (s.trim || 0), l = C.integratedLufs(C.makeMeter(y, sr));
  let mk = l > -69 ? target - l : 0; const pk = C.ampDb(peakOf(y)) + mk; if (pk > -1) mk -= pk + 1;
  const k = C.fromDb(mk); for (let i = 0; i < y.length; i++) y[i] *= k;
  info.makeup = mk; info.lufs = l + mk;
  return { y, info };
}

/* ---------- sigmoid gain curves ---------- */
const SIGK = 10, sgm = u => 1 / (1 + Math.exp(-SIGK * (u - 0.5))), SG0 = sgm(0), SG1 = sgm(1);
function sig(u) { return u <= 0 ? 0 : u >= 1 ? 1 : (sgm(u) - SG0) / (SG1 - SG0); }
/* items: {t0, t1 (s), db, rin, rout (ms)}. The ramp in ends at t0, the ramp out starts at t1; overlapping gains add in dB. */
function gainCurveDb(n, sr, items) {
  const g = new Float32Array(n);
  for (const it of items) {
    if (!it.db) continue;
    const a = it.t0 * sr, b = Math.max(a + 1, it.t1 * sr), ri = (it.rin || 0) * sr / 1000, ro = (it.rout || 0) * sr / 1000, i0 = Math.max(0, Math.floor(a - ri)), i1 = Math.min(n, Math.ceil(b + ro));
    for (let i = i0; i < i1; i++) {
      const w = i < a ? (ri > 0 ? sig((i - (a - ri)) / ri) : 0) : i <= b ? 1 : (ro > 0 ? 1 - sig((i - b) / ro) : 0);
      g[i] += it.db * w;
    }
  }
  return g;
}
function applyGainDb(y, g) {
  const out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) { const d = g[i]; out[i] = d === 0 ? y[i] : y[i] * Math.pow(10, d / 20); }
  return out;
}
const DEFAULT_RAMPS = { breath: [60, 120], static: [30, 80], click: [0.5, 2], smack: [1, 4], pop: [3, 20], dropout: [1, 3], noise: [10, 30], sibilant: [4, 12], affricate: [3, 10], fricative: [6, 15], glottal: [15, 30], 'stop-labial': [2, 8], 'stop-coronal': [2, 8], 'stop-dorsal': [2, 8], 'stop-glottal': [1, 4], nasal: [15, 25], liquid: [15, 25], glide: [15, 25], 'click-sound': [1, 4], other: [8, 20] };
function defaultRamps(cat) { const g = VR.ipa.groupOf(VR.ipa.parse(cat).base); return DEFAULT_RAMPS[g] || DEFAULT_RAMPS.other; }

/* ---------- stringing everything together ---------- */
function chooseS(clips, targetMin, gap) { let unit = 0; for (const c of clips) unit += c.dur + gap; return unit > 0 ? Math.max(1, Math.round(targetMin * 60 / unit)) : 1; }
function planSequence(clips, S, o) {
  o = o || {}; const gap = o.gap != null ? o.gap : 0.7, order = o.order || 'phrase', items = [];
  if (order === 'setting') { for (let s = 0; s < S; s++) for (const c of clips) items.push({ clip: c.id, s }); }
  else { for (const c of clips) for (let s = 0; s < S; s++) items.push({ clip: c.id, s }); }
  if (order === 'shuffle') { const R = C.rng((o.seed >>> 0) || 7); for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = items[i]; items[i] = items[j]; items[j] = t; } }
  const dur = {}; for (const c of clips) dur[c.id] = c.dur;
  let t = 0; for (const it of items) { it.start = t; it.dur = dur[it.clip]; t += it.dur + gap; }
  return { items, total: Math.max(0, t - gap), gap };
}

VR.render = { peakOf, normalizeClip, frameDb, splitPhrases, RANGES, mkSettings, describeSetting, eqList, applyEq, compress, expand, momentaryLevel, processClip, sig, gainCurveDb, applyGainDb, defaultRamps, DEFAULT_RAMPS, chooseS, planSequence };
})(typeof self !== 'undefined' ? self : globalThis);
