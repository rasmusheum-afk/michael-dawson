/* Vocal-Rider: fitted rider (page).
   Open a file -> level it, run the chosen chain, let the fitted rider estimate the dip depth for every 5 ms -> hear it with and without, move two dials, flag what is wrong.
   Flags are applied at once (so you hear the correction) and saved with the features of the frames they touch, for the next refit. */
(function () {
'use strict';
const VR = window.VR, C = VR.core, RD = VR.rider, SR = 48000, HOP = 240, DT = HOP / SR;
const $ = id => document.getElementById(id);
const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const k in (attrs || {})) { const v = attrs[k]; if (v == null || v === false) continue; if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); } for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c))); return e; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const toast = (t, ms) => { const e = h('div', { class: 'toast' }, t); $('toasts').append(e); setTimeout(() => e.remove(), ms || 3400); };
const fmt = (t, d) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - 60 * m; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(d == null ? 1 : d); };
const LS_KEY = 'vr-rider-v1', MODEL_TAG = 'rider-1';

const S = { M: null, modelJson: null, chains: null, files: new Map(), file: null, preset: 0, cur: null, k: 1, thr: 1, useFlags: true, loopView: false, view: { t0: 0, t1: 10 }, which: 'B', token: 0,
  db: null, flagDocs: new Map(), dirty: new Set(), writing: false, noteTimer: 0, hover: null, flagsLocal: {} };

/* ---------- storage: flags in the shared database, a light copy in this browser ---------- */
function setSave(state) {
  const el = $('save'); el.className = 'save';
  if (state === 'saving') el.textContent = 'Saving…';
  else if (state === 'ok') { el.textContent = 'Saved'; el.classList.add('ok'); }
  else if (state === 'local') { el.textContent = 'Kept in this browser only; not connected to the shared database'; el.classList.add('warn'); }
  else if (state === 'error') { el.textContent = 'Could not save to the database; will retry'; el.classList.add('warn'); }
  else el.textContent = '';
}
function lsLoad() { try { const v = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }
function lsSave() {
  try {
    const out = { flags: [] };
    for (const f of S.flagDocs.values()) if (!f.deleted) out.flags.push({ id: f.id, fileId: f.fileId, preset: f.preset, kind: f.kind, t: f.t, fa: f.fa, pred: f.pred, tgt: f.tgt, at: f.at });
    localStorage.setItem(LS_KEY, JSON.stringify(out));
  } catch (e) { /* storage can be unavailable */ }
}
const docPayload = f => Object.assign({ v: 1, model: MODEL_TAG }, f);
function queue(path, data) { S.dirty.add(path); S.pend = S.pend || new Map(); S.pend.set(path, data); pump(); }
async function pump() {
  if (S.writing) return; if (!S.db) { setSave(S.dirty.size ? 'local' : ''); return; }
  S.writing = true;
  try {
    while (S.dirty.size) {
      const path = S.dirty.values().next().value; S.dirty.delete(path); setSave('saving');
      try { await S.db.doc(path).set(S.pend.get(path)); setSave('ok'); } catch (e) { S.dirty.add(path); setSave('error'); await new Promise(r => setTimeout(r, 4000)); }
    }
  } finally { S.writing = false; }
}
async function onDb(ns) {
  S.db = ns;
  try {
    const snap = await ns.collection('rd_flags').get();
    for (const d of snap.docs) { const x = d.data(); if (x && x.id && x.fileId && Array.isArray(x.tgt)) { const mine = S.flagDocs.get(x.id); if (!mine || (x.at || 0) >= (mine.at || 0)) S.flagDocs.set(x.id, x); } }
    // anything this browser holds that the database lacks goes up
    const have = new Set(snap.docs.map(d => d.id));
    for (const f of S.flagDocs.values()) if (!have.has(f.id) && f.F) queue('rd_flags/' + f.id, docPayload(f));
  } catch (e) { /* reading failed: writes still work */ }
  if (S.cur) restoreFlags(); setSave(S.dirty.size ? 'saving' : 'ok'); pump();
}

/* ---------- running the heavy part: a worker, or the page itself when workers are not available ---------- */
const Runner = {
  w: null, inline: false, seq: 1, pending: new Map(), M: null,
  init(json) {
    this.modelJson = json;
    if (typeof Worker === 'undefined' || window.__noWorkers) { this.goInline(); return; }
    try { this.w = new Worker('rider-worker.js'); this.w.onmessage = e => this.onmsg(e.data); this.w.onerror = () => this.fail(); this.w.postMessage({ id: 0, op: 'model', json }); } catch (e) { this.fail(); }
  },
  goInline() { this.inline = true; if (!this.M) this.M = RD.loadModel(this.modelJson); },
  fail() {
    if (this.inline) return; try { this.w.terminate(); } catch (e) { /* ok */ } this.w = null; this.goInline();
    const items = Array.from(this.pending.values()); this.pending.clear(); for (const t of items) this.run(t);
  },
  onmsg(m) {
    const t = this.pending.get(m.id); if (!t) return; if (m.progress) { if (t.onProgress) t.onProgress(m.progress.f, m.progress.m); return; }
    this.pending.delete(m.id); if (m.error) t.reject(new Error(m.error)); else t.resolve(m.result);
  },
  process(x, setting, o) {
    return new Promise((resolve, reject) => {
      const t = { id: this.seq++, setting, source: x, onProgress: o && o.onProgress, resolve, reject };
      if (this.inline) return this.run(t);
      const copy = x.slice(); this.pending.set(t.id, t);
      try { this.w.postMessage({ id: t.id, op: 'process', x: copy, setting }, [copy.buffer]); } catch (e) { this.pending.delete(t.id); this.fail(); this.run(t); }
    });
  },
  async run(t) {
    try { const tick = () => new Promise(r => setTimeout(r, 0)); t.resolve(await VR.pipe.processAll(t.source, t.setting, this.M, t.onProgress, tick)); } catch (e) { t.reject(e); }
  }
};

/* ---------- reading a file ---------- */
async function decodeFile(buf) {
  const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext, ctx = new AC(1, 48000, 48000);
  const ab = await new Promise((res, rej) => { const p = ctx.decodeAudioData(buf.slice(0), res, rej); if (p && p.catch) p.catch(rej); });
  const n = ab.length, ch = ab.numberOfChannels, x = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[i] / ch; }
  return x;
}
async function hashOf(buf, name) {
  try { const d = await crypto.subtle.digest('SHA-256', buf.byteLength > 4e6 ? buf.slice(0, 4e6) : buf), a = new Uint8Array(d); let s = ''; for (let i = 0; i < 8; i++) s += a[i].toString(16).padStart(2, '0'); return s + 'x' + buf.byteLength.toString(36); } catch (e) { return 'n' + name.length + 'x' + buf.byteLength.toString(36); }
}
async function addFiles(list) {
  for (const f of Array.from(list)) {
    try {
      setBusy(true, 0, 'Reading ' + f.name);
      const buf = await f.arrayBuffer(), id = await hashOf(buf, f.name);
      if (S.files.has(id)) { await selectFile(S.files.get(id)); continue; }
      const x = await decodeFile(buf);
      if (x.length < SR * 1.0) { toast(f.name + ' is shorter than one second.'); setBusy(false); continue; }
      if (x.length > SR * 60 * 10) { toast(f.name + ' is longer than 10 minutes: cut it first.'); setBusy(false); continue; }
      const F = { id, name: f.name, short: f.name.replace(/\.[a-z0-9]{2,5}$/i, ''), x, dur: x.length / SR, cache: new Map(), note: '' };
      S.files.set(id, F); $('open').classList.add('has-file'); $('drop-t').textContent = 'Drop another file here'; renderFiles(); await selectFile(F);
    } catch (e) { setBusy(false); toast('Could not read ' + f.name + '. Try a WAV or MP3.'); }
  }
}
function renderFiles() {
  const box = $('files'); box.textContent = '';
  for (const F of S.files.values()) box.append(h('button', { class: 'file', type: 'button', 'aria-current': S.file === F ? 'true' : 'false', onclick: () => selectFile(F) }, h('span', { title: F.name }, F.short), h('small', { class: 'mono' }, fmt(F.dur, 0))));
}

/* ---------- processing and what follows ---------- */
function setBusy(on, f, msg) {
  $('busy').hidden = !on; if (on) { $('bar').style.width = Math.round(100 * clamp(f || 0, 0, 1)) + '%'; $('busy-text').textContent = msg || 'Working…'; }
  $('play').disabled = on || !S.cur; for (const b of $('presets').children) b.disabled = on || !S.file;
}
async function selectFile(F) {
  S.file = F; renderFiles(); $('stage').hidden = false; $('note').value = F.note || ''; S.token++; await showPreset(S.preset);
}
async function showPreset(p) {
  const F = S.file; if (!F) return; const tok = ++S.token; S.preset = p; renderPresets();
  P.stopHard();
  let r = F.cache.get(p);
  if (!r) {
    setBusy(true, 0, 'Starting'); $('state').textContent = 'working…'; $('state').className = 'chip';
    try { r = await Runner.process(F.x, S.chains[p], { onProgress: (f, m) => { if (tok === S.token) setBusy(true, f, m); } }); }
    catch (e) { if (tok === S.token) { setBusy(false); $('state').textContent = 'failed'; toast('Processing failed: ' + String(e.message || e).split('\n')[0]); } return; }
    r.edits = new Float32Array(r.nF).fill(NaN); F.cache.set(p, r);
  }
  if (tok !== S.token) return;
  setBusy(false); activate(F, p, r);
}
function newBuf(x) { const b = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: SR }); b.copyToChannel(x, 0); return b; }
const PB = 128;
function peaks(x) {
  const nb = Math.ceil(x.length / PB), mn = new Float32Array(nb), mx = new Float32Array(nb);
  for (let b = 0; b < nb; b++) { let lo = 1, hi = -1; const e = Math.min(x.length, (b + 1) * PB); for (let i = b * PB; i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } mn[b] = lo; mx[b] = hi; }
  return { mn, mx };
}
function activate(F, p, r) {
  const same = S.cur && S.cur.file === F, v0 = S.view.t0, v1 = S.view.t1, off = same ? P.pos() : 0;
  let pk = 0; for (let i = 0; i < r.y.length; i += 7) { const v = Math.abs(r.y[i]); if (v > pk) pk = v; }
  S.cur = { file: F, preset: p, r, edits: r.edits, bufA: newBuf(r.y), pkA: peaks(r.y), peak: Math.max(pk, 1e-4), bufB: null, pkB: null, ridden: null, shape: null, stats: null };
  P.set(Math.min(off, F.dur - 0.05)); if (same) { S.view.t0 = v0; S.view.t1 = v1; } else { S.view.t0 = 0; S.view.t1 = F.dur; }
  restoreFlags(true); recompute(); updateUi();
}
function updateUi() {
  const c = S.cur; if (!c) return;
  $('play').disabled = false; $('dl-rider').disabled = false; $('dl-dry').disabled = false; paintTime();
  const s = S.chains[c.preset]; $('preset-note').textContent = !s || s.tag === 'original' ? 'No chain: the file is only levelled to −23 LUFS, then the rider runs on it.' : 'Chain: ' + VR.render.describeSetting(s) + '.';
  const i = c.r.info; $('dl-note').textContent = 'Levelled to −23 LUFS first (' + (i.inGainDb >= 0 ? '+' : '') + i.inGainDb.toFixed(1) + ' dB)' + (i.limited ? ', limited by the −1 dBFS peak' : '') + (S.noSave ? '. This view cannot save files.' : '. A save is a .zip that holds a mono, 16-bit, 48 kHz WAV.');
  $('model-note').textContent = 'Fitted rider ' + MODEL_TAG + ': ' + S.M.nT + ' trees, fitted to your decisions on 75 clips.';
}
function renderPresets() {
  const box = $('presets'), names = ['No chain', 'Bold chain', 'Medium chain', 'Subtle chain']; box.textContent = '';
  S.chains.forEach((s, i) => box.append(h('button', { type: 'button', role: 'radio', 'aria-checked': S.preset === i ? 'true' : 'false', title: VR.render.describeSetting(s), onclick: () => { if (i !== S.preset) showPreset(i); } }, names[i] || ('Chain ' + i))));
}

/* the dials, the flags and the file's own dips make the curve; the curve makes the ridden audio */
let recomputeTimer = 0;
function scheduleRecompute(ms) { clearTimeout(recomputeTimer); recomputeTimer = setTimeout(recompute, ms == null ? 140 : ms); }
function recompute() {
  const c = S.cur; if (!c) return; const r = c.r, n = r.y.length;
  const sh = RD.shaped(r.depth, S.k, S.thr);
  if (S.useFlags) for (let i = 0; i < sh.length; i++) { const e = c.edits[i]; if (e === e) sh[i] = e; }
  c.shape = sh;
  const g = RD.gainSamples(RD.gainGrid(sh, n), n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r.y[i] * g[i];
  c.ridden = out; c.pkB = peaks(out);
  c.bufB = newBuf(out);
  let on = 0, deep = 0, segs = 0, prev = false; for (let i = 0; i < sh.length; i++) { const d = sh[i] > 0; if (d) { on++; if (sh[i] > deep) deep = sh[i]; } if (d && !prev) segs++; prev = d; }
  c.stats = { share: on / sh.length, deep, segs };
  $('stats').innerHTML = '';
  $('stats').append(h('div', null, segs + ' dips, ' + (100 * c.stats.share).toFixed(1) + '% of the time'), h('div', null, 'deepest ' + deep.toFixed(1) + ' dB'), h('div', null, 'file ' + fmt(c.file.dur) + ', ' + r.info.windows + ' window' + (r.info.windows === 1 ? '' : 's')));
  $('state').textContent = 'ready: ' + segs + ' dips'; $('state').className = 'chip ok';
  P.refreshB(); draw();
}

/* ---------- playing: both versions run in step, a switch only moves the gains ---------- */
const Aud = { ctx: null, get() { if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; try { this.ctx = new AC({ sampleRate: SR }); } catch (e) { this.ctx = new AC(); } } return this.ctx; } };
const P = {
  playing: false, off: 0, t0c: 0, a: null, b: null, loop: null, raf: 0,
  set(t) { this.stopHard(); this.off = t; },
  pos() {
    if (!this.playing) return this.off; const c = Aud.ctx; let p = this.off + Math.max(0, c.currentTime - this.t0c);
    if (this.loop) { const a = this.loop[0], L = this.loop[1] - a; p = a + ((p - a) % L + L) % L; }
    return Math.min(p, S.cur ? S.cur.bufA.duration : p);
  },
  mk(buf, gain, at, when) {
    const ctx = Aud.ctx, s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; g.gain.value = gain; s.connect(g); g.connect(ctx.destination);
    if (this.loop) { s.loop = true; s.loopStart = this.loop[0]; s.loopEnd = this.loop[1]; }
    s.start(when, at); return { s, g };
  },
  start(at) {
    const c = S.cur; if (!c) return; const ctx = Aud.get(); if (ctx.state === 'suspended') ctx.resume();
    this.killSources(); const dur = c.bufA.duration;
    this.loop = S.loopView ? [clamp(S.view.t0, 0, dur - 0.1), clamp(S.view.t1, 0.1, dur)] : null;
    if (this.loop && this.loop[1] - this.loop[0] < 0.1) this.loop = null;
    at = clamp(at, 0, dur - 0.02); if (this.loop && (at < this.loop[0] || at >= this.loop[1])) at = this.loop[0];
    const when = ctx.currentTime + 0.04;
    this.a = this.mk(c.bufA, S.which === 'A' ? 1 : 0, at, when); this.b = this.mk(c.bufB, S.which === 'B' ? 1 : 0, at, when);
    this.a.s.onended = () => { if (this.playing && !this.loop && this.a && this.a.s) { this.playing = false; this.off = 0; this.killSources(); paintPlay(); draw(); } };
    this.off = at; this.t0c = when; this.playing = true; paintPlay(); this.tick();
  },
  killSources() { for (const n of [this.a, this.b]) if (n) { n.s.onended = null; try { n.s.stop(); } catch (e) { /* stopped */ } try { n.s.disconnect(); n.g.disconnect(); } catch (e) { /* ok */ } } this.a = this.b = null; },
  stop() { if (!this.playing) return; this.off = this.pos(); this.playing = false; cancelAnimationFrame(this.raf); this.killSources(); paintPlay(); draw(); },
  stopHard() { this.playing = false; cancelAnimationFrame(this.raf); this.killSources(); paintPlay(); },
  toggle() { if (this.playing) this.stop(); else this.start(this.off); },
  seek(t) { t = clamp(t, 0, S.cur ? S.cur.bufA.duration - 0.02 : 0); if (this.playing) this.start(t); else { this.off = t; paintTime(); draw(); } },
  select(w) {
    S.which = w; $('ver-a').setAttribute('aria-checked', w === 'A'); $('ver-b').setAttribute('aria-checked', w === 'B');
    if (this.playing) { const t = Aud.ctx.currentTime; for (const [n, on] of [[this.a, w === 'A'], [this.b, w === 'B']]) if (n) { n.g.gain.cancelScheduledValues(t); n.g.gain.setTargetAtTime(on ? 1 : 0, t, 0.004); } }
  },
  refreshB() {                                     // the ridden audio changed while playing: bring the new one in under the old, no gap
    if (!this.playing || !S.cur) return; const ctx = Aud.ctx, when = ctx.currentTime + 0.04, lead = when - ctx.currentTime; let at = this.pos() + lead;
    if (this.loop) { const a = this.loop[0], L = this.loop[1] - a; at = a + ((at - a) % L + L) % L; }
    at = Math.min(at, S.cur.bufA.duration - 0.02); const old = this.b, nb = this.mk(S.cur.bufB, 0, at, when), on = S.which === 'B';
    nb.g.gain.setValueAtTime(0, when); nb.g.gain.linearRampToValueAtTime(on ? 1 : 0, when + 0.012);
    if (old) { old.g.gain.cancelScheduledValues(when); old.g.gain.setValueAtTime(on ? 1 : 0, when); old.g.gain.linearRampToValueAtTime(0, when + 0.012); old.s.onended = null; try { old.s.stop(when + 0.03); } catch (e) { /* ok */ } }
    this.b = nb;
  },
  tick() {
    if (!this.playing) return; paintTime();
    const t = this.pos(), V = S.view, span = V.t1 - V.t0;
    if (!this.loop && (t > V.t1 - 0.04 * span || t < V.t0)) { const nt0 = clamp(t - 0.08 * span, 0, Math.max(0, S.cur.bufA.duration - span)); V.t0 = nt0; V.t1 = nt0 + span; }
    draw(); this.raf = requestAnimationFrame(() => this.tick());
  }
};
function paintPlay() { $('play').textContent = P.playing ? 'Pause' : 'Play'; }
function paintTime() { const d = S.cur ? S.cur.bufA.duration : 0; $('time').textContent = fmt(P.pos()) + ' / ' + fmt(d); }

/* ---------- the stage ---------- */
let COL = null;
function colors() { const cs = getComputedStyle(document.documentElement), g = n => cs.getPropertyValue(n).trim(); COL = { dry: g('--wave-dry'), rid: g('--wave-rid'), dip: g('--dip'), flag: g('--flag'), grid: g('--grid'), bg: g('--cv-bg'), ink: g('--ink'), muted: g('--muted'), line: g('--line') }; }
const colBuf = { a: new Float32Array(0), b: new Float32Array(0) };
function cols(x, pk, i0, i1, W, out) {
  const spp = (i1 - i0) / W, n = x.length;
  for (let px = 0; px < W; px++) {
    const a = Math.floor(i0 + px * spp), b = Math.max(a + 1, Math.floor(i0 + (px + 1) * spp)); let lo = 1, hi = -1;
    if (spp <= 4 * PB) { const e = Math.min(n, b); for (let i = Math.max(0, a); i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; } }
    else { const ba = Math.max(0, Math.floor(a / PB)), bb = Math.min(pk.mn.length, Math.ceil(b / PB)); for (let q = ba; q < bb; q++) { if (pk.mn[q] < lo) lo = pk.mn[q]; if (pk.mx[q] > hi) hi = pk.mx[q]; } }
    if (lo > hi) { lo = 0; hi = 0; } out[2 * px] = lo; out[2 * px + 1] = hi;
  }
}
const LAYOUT = { waveH: 140, laneTop: 148, laneH: 100, axisTop: 262 };
function draw() {
  const cv = $('cv'), c = S.cur; if (!cv || !c || $('stage').hidden) return; if (!COL) colors();
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(200, cv.clientWidth), H = 280;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.bg; g.fillRect(0, 0, W, H);
  const V = S.view, span = V.t1 - V.t0, i0 = V.t0 * SR, i1 = V.t1 * SR, T = t => (t - V.t0) / span * W;
  // time grid
  const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]; let step = steps[steps.length - 1]; for (const s of steps) if (s / span * W >= 80) { step = s; break; }
  g.font = '10.5px "JetBrains Mono", monospace'; g.textBaseline = 'top'; g.lineWidth = 1;
  for (let t = Math.ceil(V.t0 / step) * step; t <= V.t1 + 1e-9; t += step) { const x = Math.round(T(t)) + 0.5; g.strokeStyle = COL.grid; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.fillStyle = COL.muted; g.fillText(fmt(t, step < 1 ? 2 : 0), x + 3, LAYOUT.axisTop + 4); }
  // waveforms: before the rider (grey) under with the rider (accent)
  const mid = LAYOUT.waveH / 2, amp = mid * 0.92 / c.peak;
  if (colBuf.a.length < 2 * W) { colBuf.a = new Float32Array(2 * W); colBuf.b = new Float32Array(2 * W); }
  cols(c.r.y, c.pkA, i0, i1, W, colBuf.a); cols(c.ridden, c.pkB, i0, i1, W, colBuf.b);
  g.fillStyle = COL.dry; for (let px = 0; px < W; px++) { const lo = colBuf.a[2 * px], hi = colBuf.a[2 * px + 1]; g.fillRect(px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
  g.fillStyle = COL.rid; for (let px = 0; px < W; px++) { const lo = colBuf.b[2 * px], hi = colBuf.b[2 * px + 1]; g.fillRect(px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
  g.strokeStyle = COL.line; g.beginPath(); g.moveTo(0, LAYOUT.waveH + 0.5); g.lineTo(W, LAYOUT.waveH + 0.5); g.stroke();
  // dip lane: depth in dB downward from the top line, 20 dB full height
  const sh = c.shape, f0 = V.t0 / DT, f1 = V.t1 / DT, fpp = (f1 - f0) / W; g.fillStyle = COL.dip;
  for (let px = 0; px < W; px++) { const a = Math.max(0, Math.floor(f0 + px * fpp)), b = Math.min(sh.length, Math.max(a + 1, Math.ceil(f0 + (px + 1) * fpp))); let d = 0; for (let i = a; i < b; i++) if (sh[i] > d) d = sh[i]; if (d > 0) g.fillRect(px, LAYOUT.laneTop, 1, Math.max(1, Math.min(1, d / 20) * LAYOUT.laneH)); }
  g.strokeStyle = COL.grid; g.fillStyle = COL.muted; for (const db of [5, 10, 15, 20]) { const y = Math.round(LAYOUT.laneTop + db / 20 * LAYOUT.laneH) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillText('−' + db + ' dB', 4, y - 11); }
  // flags
  g.strokeStyle = COL.flag; g.fillStyle = COL.flag; g.lineWidth = 2;
  for (const f of activeFlags()) { const x = Math.round(T(f.t)) + 0.5; if (x < -2 || x > W + 2) continue; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.fillText(({ remove: 'X', shallower: 'S', deeper: 'D', add: 'M' })[f.kind] || '?', x + 3, 2); }
  g.lineWidth = 1;
  // hover and playhead
  if (S.hover != null) { const x = Math.round(T(S.hover)) + 0.5; g.strokeStyle = COL.muted; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.setLineDash([]); }
  const pt = P.pos(); if (pt >= V.t0 && pt <= V.t1) { const x = Math.round(T(pt)) + 0.5; g.strokeStyle = COL.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, LAYOUT.axisTop); g.stroke(); g.lineWidth = 1; }
}
function setView(t0, t1) {
  const d = S.cur ? S.cur.bufA.duration : 10; let span = clamp(t1 - t0, 0.25, d); t0 = clamp(t0, 0, d - span); S.view.t0 = t0; S.view.t1 = t0 + span; draw();
  if (P.playing && S.loopView) { clearTimeout(S.loopTimer); S.loopTimer = setTimeout(() => P.start(P.pos()), 160); }
}
function wireStage() {
  const cv = $('cv'), tip = $('tip'); let drag = null;
  const tAt = e => { const r = cv.getBoundingClientRect(); return S.view.t0 + (e.clientX - r.left) / r.width * (S.view.t1 - S.view.t0); };
  cv.addEventListener('pointerdown', e => { if (!S.cur) return; cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, t0: S.view.t0, t1: S.view.t1, moved: false }; });
  cv.addEventListener('pointermove', e => {
    if (!S.cur) return; const r = cv.getBoundingClientRect();
    if (drag) { const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) drag.moved = true; if (drag.moved) { const dt = -dx / r.width * (drag.t1 - drag.t0); setView(drag.t0 + dt, drag.t1 + dt); } }
    S.hover = tAt(e); const f = Math.round(S.hover / DT), d = S.cur.shape[clamp(f, 0, S.cur.shape.length - 1)] || 0;
    tip.hidden = false; tip.textContent = fmt(S.hover, 2) + (d > 0 ? '  dip −' + d.toFixed(1) + ' dB' : '  no dip'); tip.style.left = clamp(e.clientX - r.left + 12, 0, r.width - 150) + 'px'; tip.style.top = (e.clientY - r.top - 28 < 0 ? e.clientY - r.top + 14 : e.clientY - r.top - 28) + 'px';
    if (!P.playing) draw();
  });
  cv.addEventListener('pointerleave', () => { S.hover = null; tip.hidden = true; if (!P.playing) draw(); });
  cv.addEventListener('pointerup', e => { if (drag && !drag.moved && S.cur) P.seek(tAt(e)); drag = null; });
  cv.addEventListener('dblclick', () => { if (S.cur) setView(0, S.cur.bufA.duration); });
  cv.addEventListener('wheel', e => {
    if (!S.cur) return; e.preventDefault(); const t = tAt(e), f = Math.exp(e.deltaY * 0.0015), V = S.view, span = clamp((V.t1 - V.t0) * f, 0.25, S.cur.bufA.duration);
    const u = (t - V.t0) / (V.t1 - V.t0); setView(t - u * span, t - u * span + span);
  }, { passive: false });
  window.addEventListener('resize', () => { draw(); });
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { colors(); draw(); });
}

/* ---------- flags ---------- */
const KINDS = { remove: 'dip removed', shallower: 'made shallower', deeper: 'made deeper', add: 'dip added' };
function activeFlags() { const c = S.cur; if (!c) return []; const out = []; for (const f of S.flagDocs.values()) if (!f.deleted && f.fileId === c.file.id && f.preset === c.preset) out.push(f); return out.sort((a, b) => a.t - b.t); }
function segAround(sh, f, maxd) {
  let s = -1; if (sh[f] > 0) s = f; else for (let d = 1; d <= maxd && s < 0; d++) { if (f - d >= 0 && sh[f - d] > 0) s = f - d; else if (f + d < sh.length && sh[f + d] > 0) s = f + d; }
  if (s < 0) return null; let a = s, b = s; while (a > 0 && sh[a - 1] > 0) a--; while (b < sh.length - 1 && sh[b + 1] > 0) b++; return [a, b];
}
function flagAt(kind) {
  const c = S.cur; if (!c) return; const t = P.pos(), f = clamp(Math.round(t / DT), 0, c.shape.length - 1), sh = c.shape;
  let fa, fb, tgt = [];
  if (kind === 'add') {
    if (sh[f] >= 6) { toast('There is already a dip of ' + sh[f].toFixed(1) + ' dB here. Use "Deeper" instead.'); return; }
    fa = Math.max(0, f - 8); fb = Math.min(sh.length - 1, f + 8);
    for (let i = fa; i <= fb; i++) { const w = 0.5 + 0.5 * Math.cos(Math.PI * (i - f) / 9); tgt.push(Math.max(sh[i], 6 * w)); }
  } else {
    const sg = segAround(sh, f, 30); if (!sg) { toast('No dip within 0.15 s of the playhead. Use "Dip missing here" to add one.'); return; }
    [fa, fb] = sg; if (fb - fa > 239) fb = fa + 239;
    for (let i = fa; i <= fb; i++) { const d = sh[i]; tgt.push(kind === 'remove' ? 0 : kind === 'deeper' ? Math.min(30, d + 3) : (d - 3 < 1 ? 0 : d - 3)); }
  }
  const nf = fb - fa + 1, NFe = S.M.nFeat, rows = new Array(nf * NFe), pred = new Array(nf);
  for (let i = 0; i < nf; i++) { pred[i] = Math.round(sh[fa + i] * 10) / 10; for (let j = 0; j < NFe; j++) rows[i * NFe + j] = Math.round(c.r.F[(fa + i) * NFe + j] * 100) / 100; tgt[i] = Math.round(tgt[i] * 10) / 10; }
  const id = c.file.id + '_p' + c.preset + '_' + kind + '_' + Math.round(t * 1000);
  const doc = { id, fileId: c.file.id, fileName: c.file.name, dur: Math.round(c.file.dur * 100) / 100, preset: c.preset, kind, t: Math.round(t * 1000) / 1000, fa, k: S.k, thr: S.thr, pred, tgt, F: rows, at: Date.now(), deleted: false };
  S.flagDocs.set(id, doc); rebuildEdits(); queue('rd_flags/' + id, docPayload(doc)); lsSave(); renderFlags(); recompute();
  toast(({ remove: 'Dip removed', shallower: 'Dip made 3 dB shallower', deeper: 'Dip made 3 dB deeper', add: 'Dip added (6 dB)' })[kind] + ' at ' + fmt(t, 2));
}
function rebuildEdits() {
  const c = S.cur; if (!c) return; c.edits.fill(NaN);
  for (const f of activeFlags().sort((a, b) => a.at - b.at)) for (let i = 0; i < f.tgt.length; i++) if (f.fa + i < c.edits.length) c.edits[f.fa + i] = f.tgt[i];
}
function restoreFlags(quiet) {
  const c = S.cur; if (!c) return;
  const have = new Set(Array.from(S.flagDocs.values()).map(f => f.id));
  for (const f of (S.flagsLocal.flags || [])) if (!have.has(f.id) && f.fileId === c.file.id && f.preset === c.preset) S.flagDocs.set(f.id, Object.assign({ deleted: false, pred: [], F: null }, f));
  rebuildEdits(); renderFlags(); if (!quiet) recompute();
}
function renderFlags() {
  const box = $('flags'); box.textContent = ''; const fl = activeFlags();
  if (!fl.length) { box.append(h('div', { class: 'hint small' }, 'No flags yet. Press X, S, D or M while the file plays, or use the buttons above.')); return; }
  for (const f of fl) {
    const mx = Math.max(...f.pred, 0), mt = Math.max(...f.tgt, 0);
    box.append(h('div', { class: 'flag' }, h('span', { class: 't', onclick: () => { P.seek(f.t); const sp = S.view.t1 - S.view.t0; if (f.t < S.view.t0 || f.t > S.view.t1) setView(f.t - sp / 2, f.t + sp / 2); } }, fmt(f.t, 2)), h('span', { class: 'k' }, KINDS[f.kind] || f.kind), h('span', { class: 'd' }, mx.toFixed(1) + ' dB → ' + mt.toFixed(1) + ' dB'),
      h('button', { type: 'button', title: 'Take this flag back', 'aria-label': 'Delete flag', onclick: () => { f.deleted = true; f.at = Date.now(); queue('rd_flags/' + f.id, docPayload(f)); lsSave(); rebuildEdits(); renderFlags(); recompute(); } }, '×')));
  }
}

/* ---------- saving audio ---------- */
/* The viewer only saves a short list of file types and .wav is not on it, so the WAV goes out inside a .zip (stored, not compressed). */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(parts) { let c = 0xFFFFFFFF; for (const p of parts) { const u = new Uint8Array(p); for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8); } return (c ^ 0xFFFFFFFF) >>> 0; }
function zipOneFile(name, parts) {
  let size = 0; for (const p of parts) size += p.byteLength;
  const crc = crc32(parts), nm = new TextEncoder().encode(name), d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const common = v => { v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true); v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, nm.length, true); v.setUint16(28, 0, true); };
  const lh = new DataView(new ArrayBuffer(30 + nm.length)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); common(lh); new Uint8Array(lh.buffer).set(nm, 30);
  const cdc = new DataView(new ArrayBuffer(46 + nm.length)); // central header: fields sit 2 bytes later than in the local one
  cdc.setUint32(0, 0x02014b50, true); cdc.setUint16(4, 20, true); cdc.setUint16(6, 20, true); cdc.setUint16(8, 0x0800, true); cdc.setUint16(10, 0, true); cdc.setUint16(12, time, true); cdc.setUint16(14, date, true);
  cdc.setUint32(16, crc, true); cdc.setUint32(20, size, true); cdc.setUint32(24, size, true); cdc.setUint16(28, nm.length, true); cdc.setUint16(30, 0, true); cdc.setUint16(32, 0, true); cdc.setUint16(34, 0, true); cdc.setUint16(36, 0, true); cdc.setUint32(38, 0, true); cdc.setUint32(42, 0, true);
  new Uint8Array(cdc.buffer).set(nm, 46);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true); end.setUint32(12, cdc.byteLength, true); end.setUint32(16, lh.byteLength + size, true);
  return new Blob([lh.buffer, ...parts, cdc.buffer, end.buffer], { type: 'application/zip' });
}
function hideSave() { S.noSave = true; for (const id of ['dl-rider', 'dl-dry']) $(id).hidden = true; if (S.cur) updateUi(); }
async function saveWav(x, base) {
  const wav = C.wavBlobParts([x], SR, 16), blob = zipOneFile(base + '.wav', wav), name = base + '.zip';
  const cl = window.claude; let dl = null;
  if (cl && cl.use) { try { dl = await cl.use('downloads'); } catch (e) { dl = null; } if (!dl) { hideSave(); toast('This view cannot save files.'); return; } }
  if (!dl) { try { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast('Saving files is not available here.'); } return; }
  try { await dl.save({ filename: name, data: blob }); toast('Saved ' + name); }
  catch (e) { const code = e && e.code; if (code === 'declined') return; toast(code === 'rate_limited' ? 'One save at a time: finish the open prompt, then try again.' : code === 'host_unavailable' ? 'This app cannot save files: open the page in a browser.' : 'The file could not be saved (' + (code || 'error') + ').'); }
}

/* ---------- wiring ---------- */
function wire() {
  $('pick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', e => { if (e.target.files && e.target.files.length) addFiles(e.target.files); e.target.value = ''; });
  const drop = $('drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  $('play').addEventListener('click', () => P.toggle());
  $('ver-a').addEventListener('click', () => P.select('A')); $('ver-b').addEventListener('click', () => P.select('B'));
  $('loop').addEventListener('change', e => { S.loopView = e.target.checked; if (P.playing) P.start(P.pos()); });
  $('fit').addEventListener('click', () => { if (S.cur) setView(0, S.cur.bufA.duration); });
  const dial = (id, set, label) => $(id).addEventListener('input', e => { set(+e.target.value); $(id + '-val').textContent = label(+e.target.value); scheduleRecompute(); });
  dial('k', v => { S.k = v / 100; }, v => v + '%'); dial('thr', v => { S.thr = v; }, v => v.toFixed(1) + ' dB');
  $('use-flags').addEventListener('change', e => { S.useFlags = e.target.checked; recompute(); });
  for (const b of document.querySelectorAll('[data-flag]')) b.addEventListener('click', () => flagAt(b.getAttribute('data-flag')));
  $('dl-rider').addEventListener('click', () => { if (S.cur) saveWav(S.cur.ridden, S.cur.file.short + '-rider'); });
  $('dl-dry').addEventListener('click', () => { if (S.cur) saveWav(S.cur.r.y, S.cur.file.short + '-before-rider'); });
  $('note').addEventListener('input', e => { const F = S.file; if (!F) return; F.note = e.target.value; clearTimeout(S.noteTimer); S.noteTimer = setTimeout(() => queue('rd_notes/' + F.id, { v: 1, fileId: F.id, fileName: F.name, text: F.note, at: Date.now() }), 900); });
  document.addEventListener('keydown', e => {
    const tg = e.target && e.target.tagName; if (tg === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox' || tg === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!S.cur || !$('busy').hidden) return; const k = e.key.toLowerCase();
    if (e.key === ' ' && tg !== 'BUTTON') { e.preventDefault(); P.toggle(); }
    else if (k === '1') P.select('A'); else if (k === '2') P.select('B');
    else if (k === 'x') flagAt('remove'); else if (k === 's') flagAt('shallower'); else if (k === 'd') flagAt('deeper'); else if (k === 'm') flagAt('add');
    else if (k === 'l') { $('loop').checked = !$('loop').checked; $('loop').dispatchEvent(new Event('change')); }
    else if (k === 'f') setView(0, S.cur.bufA.duration);
    else if (e.key === 'ArrowLeft' && tg !== 'INPUT') { e.preventDefault(); P.seek(P.pos() - (e.shiftKey ? 5 : 1)); } else if (e.key === 'ArrowRight' && tg !== 'INPUT') { e.preventDefault(); P.seek(P.pos() + (e.shiftKey ? 5 : 1)); }
  });
  wireStage();
}
/* a new version of the page reloads it: the dials come back (the audio itself cannot) */
function setDials() {
  $('k').value = Math.round(S.k * 100); $('k-val').textContent = Math.round(S.k * 100) + '%';
  $('thr').value = S.thr; $('thr-val').textContent = S.thr.toFixed(1) + ' dB';
  $('use-flags').checked = S.useFlags;
}
function applyHot(d) {
  if (!d || d.v !== 1) return;
  if (typeof d.k === 'number' && d.k >= 40 && d.k <= 160) S.k = d.k / 100;
  if (typeof d.thr === 'number' && d.thr >= 0.5 && d.thr <= 8) S.thr = d.thr;
  if (typeof d.uf === 'boolean') S.useFlags = d.uf;
  if (Number.isInteger(d.ps) && d.ps >= 0 && d.ps < 4 && !S.cur) S.preset = d.ps;
  setDials(); if (S.chains) renderPresets();
}
async function init() {
  S.flagsLocal = lsLoad();
  wire();
  const hot = window.claude && window.claude.hot;
  if (hot) { try { if (hot.snapshot) hot.snapshot(() => ({ v: 1, k: Math.round(S.k * 100), thr: S.thr, uf: S.useFlags, ps: S.preset })); if (hot.ready) hot.ready(applyHot); else applyHot(hot.data); } catch (e) { /* the page works without it */ } }
  try {
    const [m, c] = await Promise.all([fetch('model.json').then(r => { if (!r.ok) throw new Error('model ' + r.status); return r.json(); }), fetch('chains.json').then(r => { if (!r.ok) throw new Error('chains ' + r.status); return r.json(); })]);
    S.chains = c; S.modelJson = m; S.M = RD.loadModel(m); Runner.init(m); renderPresets();
    $('model-note').textContent = 'Fitted rider ' + MODEL_TAG + ' loaded (' + S.M.nT + ' trees). Open a file to start.';
  } catch (e) { $('model-note').textContent = 'The fitted rider could not be loaded (' + String(e.message || e) + '). Reload the page.'; $('pick').disabled = true; return; }
  const cl = window.claude;
  if (cl && cl.use) { cl.use('downloads').then(d => { if (!d) hideSave(); }).catch(() => hideSave()); }
  if (cl && cl.use) { cl.use('db').then(ns => { if (ns) onDb(ns); else setSave('local'); }).catch(() => setSave('local')); } else setSave('local');
}
window.__rd = { S, P, Runner, recompute, flagAt, addFiles, showPreset, draw, setView, state: () => S.cur && ({ n: S.cur.r.y.length, nF: S.cur.r.nF, depth: S.cur.r.depth, shape: S.cur.shape, ridden: S.cur.ridden, y: S.cur.r.y, info: S.cur.r.info, stats: S.cur.stats, preset: S.cur.preset }) };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
