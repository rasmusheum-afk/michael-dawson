// Master Metrics' graphs after the owner's Master Metrics artifact (reference/demos/master-metrics.html:
// its drawCorr, gonPts and drawGon, drawTonal, drawDyn, drawRes, drawAxis and drawTimeline, with its
// shared frequency axis and its timeline geometry). Display only, in JS doubles. Colours are read
// from the CSS variables on every redraw (the artifact's `colors`): its ink is our first text
// colour, its ink2 our second, its line, surface and surface2 ours, its mix colour (--c2) our teal,
// its reference colour (--c4) our purple and its warn our amber.
import { rgba, type Paint } from "./chorusPaint.ts";
import {
  MET_BANDS, MET_BNAME, MET_BTINY, MET_MINUS, MET_NBAND, MET_SEGT, MET_T3, metHz, metInR, metSgn, metT3f, metTypicalWidth,
  type MetDist, type MetPick, type MetProfile, type MetResonances,
} from "./metrics.ts";

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

interface Cols {
  readonly ink: string;
  readonly ink2: string;
  readonly line: string;
  readonly s1: string;
  readonly s2: string;
  readonly mx: string;
  readonly rf: string;
  readonly warn: string;
}
/** The artifact's mix, reference and warning colours as our tokens. */
export const MET_COLOURS = { mx: "--md-teal", rf: "--md-purple", warn: "--md-amber" } as const;
const cols = (p: Paint): Cols => ({ ink: p.v("--md-text"), ink2: p.v("--md-text-2"), line: p.v("--md-line"), s1: p.v("--md-surface-1"), s2: p.v("--md-surface-2"), mx: p.v(MET_COLOURS.mx), rf: p.v(MET_COLOURS.rf), warn: p.v(MET_COLOURS.warn) });
const mono = (p: Paint) => `11px ${p.v("--md-mono")}`;
const sans = (p: Paint) => `11px ${p.v("--md-sans")}`;

function msg(p: Paint, c: Cols, t: string): void {
  const { g, w, h } = p;
  g.fillStyle = c.ink2;
  g.font = sans(p);
  g.textAlign = "center";
  g.fillText(t, w / 2, h / 2);
  g.textAlign = "left";
}

// ---------- the shared frequency axis of the three stacked panels: 20 Hz to 20 kHz, log ----------

export const MET_LP = 46;
export const MET_RP = 12;
const FMIN = 20;
export const metPx = (f: number, w: number): number => MET_LP + (Math.log10(f / FMIN) / 3) * (w - MET_LP - MET_RP);
export const metFAt = (x: number, w: number): number => FMIN * Math.pow(10, clamp((x - MET_LP) / (w - MET_LP - MET_RP), 0, 1) * 3);
export const metBandOfF = (f: number): number => {
  for (let b = 0; b < MET_NBAND; b++) if (f < MET_BANDS[b + 1]!) return b;
  return MET_NBAND - 1;
};
export const metT3of = (f: number): number => clamp(Math.round(3 * Math.log2(f / 1000)) + 17, 0, MET_T3 - 1);
/** The scale's step in dB: the artifact's 6 dB, or a multiple of it when that would put its labels
 *  closer than 13 px (a test tone's scale runs to +100 dB in a 124 px panel, where the artifact's
 *  labels run into each other). */
export const metDbStep = (span: number, px: number): number => 6 * Math.max(1, Math.ceil(13 / ((6 * Math.max(1, px)) / Math.max(1e-9, span))));

function cursorLine(p: Paint, c: Cols, f: number | null): void {
  if (!f) return;
  const { g, w, h } = p;
  const x = metPx(f, w);
  g.strokeStyle = c.ink;
  g.globalAlpha = 0.55;
  g.setLineDash([4, 3]);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(x, 0);
  g.lineTo(x, h);
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 1;
}
function gridX(p: Paint, c: Cols): void {
  const { g, w, h } = p;
  g.strokeStyle = c.line;
  g.lineWidth = 1;
  g.beginPath();
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = Math.round(metPx(f, w)) + 0.5;
    g.moveTo(x, 0);
    g.lineTo(x, h);
  }
  g.stroke();
}

// ---------- the correlation meter ----------

export function paintMetCorr(p: Paint, o: { readonly st: MetPick | null; readonly prof: MetProfile }): void {
  const c = cols(p);
  const { g, w, h } = p;
  if (!o.st) return;
  const st = o.st;
  const x0 = 12;
  const x1 = w - 12;
  const X = (v: number) => x0 + ((v + 1) / 2) * (x1 - x0);
  g.font = sans(p);
  g.fillStyle = c.ink2;
  g.fillText("Correlation", x0, 11);
  g.textAlign = "right";
  g.fillStyle = c.ink;
  g.font = mono(p);
  g.fillText(metSgn(st.v, 2), x1, 11);
  g.textAlign = "left";
  const y = 20;
  const bh = 10;
  g.fillStyle = c.line;
  g.fillRect(x0, y, x1 - x0, bh);
  g.fillStyle = rgba(c.warn, 0.35);
  g.fillRect(x0, y, X(0) - x0, bh);
  if (st.v === st.v) {
    g.fillStyle = rgba(c.mx, 0.3);
    g.fillRect(X(st.lo), y - 1, Math.max(2, X(st.hi) - X(st.lo)), bh + 2);
    if (st.min === st.min) {
      g.fillStyle = c.ink2;
      g.fillRect(X(st.min) - 1, y - 3, 2, bh + 6);
    }
    g.fillStyle = c.mx;
    g.fillRect(X(st.v) - 2, y - 4, 4, bh + 8);
  }
  g.fillStyle = rgba(c.ink2, 0.7);
  g.fillRect(X(o.prof.corr[0]), y + bh + 3, X(o.prof.corr[1]) - X(o.prof.corr[0]), 3);
  g.fillStyle = c.ink2;
  g.font = sans(p);
  g.textAlign = "center";
  g.fillText(`${MET_MINUS}1`, x0 + 4, h - 3);
  g.fillText("0", X(0), h - 3);
  g.fillText("+1", x1 - 5, h - 3);
  g.textAlign = "left";
}

// ---------- the goniometer: left and right at 45 degrees; vertical is mono ----------

/** The samples' dots (the artifact's `gonPts`), from `i0` for `n` samples every `stride`; the song
 *  does not wrap. The artifact plots a left-only signal under its R label; here it falls under L,
 *  as on a goniometer (logged in docs/spec/gaps.md). */
function gonPts(g: CanvasRenderingContext2D, cx: number, cy: number, L: Float32Array, R: Float32Array, i0: number, n: number, stride: number, R0: number, colour: string): void {
  const k = (R0 / 1.414) * 1.9;
  g.fillStyle = colour;
  const len = L.length;
  for (let j = 0; j < n; j += stride) {
    const i = i0 + j;
    if (i < 0 || i >= len) continue;
    const l = L[i]!;
    const r = R[i]!;
    let x = (r - l) * 0.7071 * k;
    let y = (l + r) * 0.7071 * k;
    const d = Math.hypot(x, y);
    if (d > R0 * 0.98) {
      x *= (R0 * 0.98) / d;
      y *= (R0 * 0.98) / d;
    }
    g.fillRect(cx + x - 0.8, cy - y - 0.8, 1.6, 1.6);
  }
}
const GON = new WeakMap<HTMLCanvasElement, { key: string; img: HTMLCanvasElement }>();
export interface MetGon {
  readonly audio: { readonly l: Float32Array; readonly r: Float32Array } | null;
  readonly rate: number;
  /** The scope, seconds into the reading. */
  readonly t0: number;
  readonly t1: number;
  /** Where the playhead is, seconds into the reading, while playing (its last 50 ms are bright). */
  readonly live: number | null;
}
export function paintMetGon(p: Paint, o: MetGon): void {
  const c = cols(p);
  const { g, w, h } = p;
  const cx = w / 2;
  const cy = h / 2;
  const R0 = w / 2 - 6;
  if (R0 <= 4) return;
  g.strokeStyle = c.line;
  g.lineWidth = 1;
  g.beginPath();
  g.arc(cx, cy, R0, 0, 7);
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, R0 / 2, 0, 7);
  g.stroke();
  g.beginPath();
  g.moveTo(cx, cy - R0);
  g.lineTo(cx, cy + R0);
  g.moveTo(cx - R0, cy);
  g.lineTo(cx + R0, cy);
  const q = R0 * 0.7071;
  g.moveTo(cx - q, cy + q);
  g.lineTo(cx + q, cy - q);
  g.moveTo(cx - q, cy - q);
  g.lineTo(cx + q, cy + q);
  g.stroke();
  g.fillStyle = c.ink2;
  g.font = sans(p);
  g.textAlign = "center";
  g.fillText("M", cx, 13);
  g.fillText("L", cx - q - 2, cy - q + 4);
  g.fillText("R", cx + q + 2, cy - q + 4);
  g.textAlign = "left";
  const a = o.audio;
  if (!a) return;
  // The scope's samples as a density, drawn once per scope and size (the artifact's GON).
  const cv = g.canvas;
  const key = [o.t0.toFixed(1), o.t1.toFixed(1), cv.width, cv.height, a.l.length, c.mx].join();
  let had = GON.get(cv);
  if (!had || had.key !== key || had.img.width !== cv.width) {
    const img = document.createElement("canvas");
    img.width = cv.width;
    img.height = cv.height;
    const og = img.getContext("2d");
    if (og) {
      og.setTransform(cv.width / w, 0, 0, cv.height / h, 0, 0);
      const i0 = Math.round(o.t0 * o.rate);
      const n = Math.max(1, Math.round((o.t1 - o.t0) * o.rate));
      gonPts(og, cx, cy, a.l, a.r, i0, n, Math.max(1, Math.floor(n / 14000)), R0, rgba(c.mx, 0.13));
    }
    had = { key, img };
    GON.set(cv, had);
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(had.img, 0, 0);
  g.restore();
  if (o.live !== null) {
    const n = Math.round(0.05 * o.rate);
    gonPts(g, cx, cy, a.l, a.r, Math.floor(o.live * o.rate) - n, n, 1, R0, rgba(c.ink, 0.55));
  }
}

// ---------- the frequency stack ----------

export interface MetTonalPaint {
  readonly typ: Float64Array | null;
  readonly prof: MetProfile;
  readonly tonal: Float64Array | null;
  readonly ref: Float64Array | null;
  readonly comp: boolean;
  readonly cur: number | null;
  readonly wait: string;
}
export function paintMetTonal(p: Paint, o: MetTonalPaint): void {
  const c = cols(p);
  const { g, w, h } = p;
  if (!o.tonal || !o.typ) {
    msg(p, c, o.wait);
    return;
  }
  const T = o.typ;
  const n = MET_T3;
  const tw = (j: number) => metTypicalWidth(o.prof, metT3f(j));
  const mv = Array.from(o.tonal, (v, j) => (o.comp ? v - T[j]! : v));
  const rv = o.ref ? Array.from(o.ref, (v, j) => (o.comp ? v - T[j]! : v)) : null;
  const bl: number[] = [];
  const bh: number[] = [];
  for (let j = 0; j < n; j++) {
    const ce = o.comp ? 0 : T[j]!;
    bl.push(ce - tw(j));
    bh.push(ce + tw(j));
  }
  let lo = Math.min(...mv, ...bl);
  let hi = Math.max(...mv, ...bh);
  if (rv) {
    lo = Math.min(lo, ...rv);
    hi = Math.max(hi, ...rv);
  }
  let y0 = Math.floor((lo - 2) / 6) * 6;
  let y1 = Math.ceil((hi + 2) / 6) * 6;
  if (o.comp) {
    y0 = Math.min(y0, -12);
    y1 = Math.max(y1, 12);
  } else if (y1 - y0 < 30) y0 = y1 - 30;
  const pt = 10;
  const pb = 6;
  const Y = (v: number) => pt + ((y1 - v) / (y1 - y0)) * (h - pt - pb);
  gridX(p, c);
  g.font = mono(p);
  g.textAlign = "right";
  const step = metDbStep(y1 - y0, h - pt - pb);
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
    const y = Math.round(Y(v)) + 0.5;
    g.strokeStyle = v === 0 && o.comp ? c.ink2 : c.line;
    g.beginPath();
    g.moveTo(MET_LP, y);
    g.lineTo(w - MET_RP, y);
    g.stroke();
    g.fillStyle = c.ink2;
    g.fillText((v > 0 && o.comp ? "+" : v < 0 ? MET_MINUS : "") + Math.abs(v), MET_LP - 6, y + 4);
  }
  g.textAlign = "left";
  g.fillStyle = c.ink2;
  g.font = sans(p);
  g.fillText(o.comp ? "dB against the typical curve" : "dB, aligned on the midrange", MET_LP + 6, h - pb - 4);
  // The typical band.
  g.fillStyle = rgba(c.ink2, 0.3);
  g.beginPath();
  for (let j = 0; j < n; j++) {
    const x = metPx(metT3f(j), w);
    if (j) g.lineTo(x, Y(bh[j]!));
    else g.moveTo(x, Y(bh[j]!));
  }
  for (let j = n - 1; j >= 0; j--) g.lineTo(metPx(metT3f(j), w), Y(bl[j]!));
  g.closePath();
  g.fill();
  const line = (a: readonly number[], col: string, wd: number, dash?: number[]) => {
    g.strokeStyle = col;
    g.lineWidth = wd;
    g.setLineDash(dash ?? []);
    g.beginPath();
    for (let j = 0; j < n; j++) {
      const x = metPx(metT3f(j), w);
      if (j) g.lineTo(x, Y(a[j]!));
      else g.moveTo(x, Y(a[j]!));
    }
    g.stroke();
    g.setLineDash([]);
  };
  if (rv) line(rv, c.rf, 1.6, [2, 3]);
  line(mv, c.mx, 2);
  // Outside the typical range on both ends of a step: a thick amber stroke over the line.
  g.lineWidth = 3.5;
  g.strokeStyle = c.warn;
  for (let j = 0; j < n - 1; j++) {
    const a = mv[j]!;
    const b = mv[j + 1]!;
    if ((a > bh[j]! && b > bh[j + 1]!) || (a < bl[j]! && b < bl[j + 1]!)) {
      g.beginPath();
      g.moveTo(metPx(metT3f(j), w), Y(a));
      g.lineTo(metPx(metT3f(j + 1), w), Y(b));
      g.stroke();
    }
  }
  g.lineWidth = 1;
  if (o.cur) {
    const j = metT3of(o.cur);
    const x = metPx(metT3f(j), w);
    g.fillStyle = c.mx;
    g.beginPath();
    g.arc(x, Y(mv[j]!), 4, 0, 7);
    g.fill();
  }
  cursorLine(p, c, o.cur);
}

/** A band's spread of level for the violins: its density (the page's `kde`). */
export type MetDistK = MetDist & { readonly k: { readonly lo: number; readonly step: number; readonly d: Float32Array } | null };
export interface MetDynPaint {
  readonly dist: readonly MetDistK[] | null;
  readonly ref: readonly MetDist[] | null;
  readonly prof: MetProfile;
  readonly cur: number | null;
  readonly wait: string;
}
export function paintMetDyn(p: Paint, o: MetDynPaint): void {
  const c = cols(p);
  const { g, w, h } = p;
  const ds = o.dist;
  if (!ds) {
    msg(p, c, o.wait);
    return;
  }
  const rd = o.ref;
  let lo = 1e9;
  let hi = -1e9;
  for (const b of [...ds, ...(rd ?? [])]) {
    if (b.q[0]! < lo) lo = b.q[0]!;
    if (b.q[4]! > hi) hi = b.q[4]!;
  }
  if (!(lo < hi)) {
    msg(p, c, "Nothing to show in this scope");
    return;
  }
  const y1 = Math.min(6, Math.ceil((hi + 2) / 6) * 6);
  let y0 = Math.floor((lo - 3) / 6) * 6;
  if (y1 - y0 < 24) y0 = y1 - 24;
  const pt = 22;
  const pb = 26;
  const Y = (v: number) => pt + ((y1 - v) / (y1 - y0)) * (h - pt - pb);
  g.font = mono(p);
  g.textAlign = "right";
  const step = metDbStep(y1 - y0, h - pt - pb);
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) {
    const y = Math.round(Y(v)) + 0.5;
    g.strokeStyle = c.line;
    g.beginPath();
    g.moveTo(MET_LP, y);
    g.lineTo(w - MET_RP, y);
    g.stroke();
    g.fillStyle = c.ink2;
    g.fillText((v < 0 ? MET_MINUS : "") + Math.abs(v), MET_LP - 6, y + 4);
  }
  g.textAlign = "left";
  g.strokeStyle = c.line;
  g.setLineDash([2, 3]);
  g.beginPath();
  for (let b = 1; b < MET_NBAND; b++) {
    const x = Math.round(metPx(MET_BANDS[b]!, w)) + 0.5;
    g.moveTo(x, pt - 6);
    g.lineTo(x, h - pb + 6);
  }
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = c.ink2;
  g.font = sans(p);
  g.fillText("dB", 4, 13);
  for (let b = 0; b < MET_NBAND; b++) {
    const xl = metPx(MET_BANDS[b]!, w);
    const xr = metPx(MET_BANDS[b + 1]!, w);
    const cx = (xl + xr) / 2;
    const half = Math.min(34, (xr - xl) * 0.42);
    const d = ds[b]!;
    const k = d.k;
    g.fillStyle = c.ink2;
    g.font = sans(p);
    g.textAlign = "center";
    g.fillText(xr - xl < 66 ? MET_BTINY[b]! : MET_BNAME[b]!, cx, 13);
    if (k) {
      g.beginPath();
      for (let j = 0; j < k.d.length; j++) {
        const y = Y(k.lo + j * k.step);
        const x = cx + k.d[j]! * half;
        if (j) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      for (let j = k.d.length - 1; j >= 0; j--) g.lineTo(cx - k.d[j]! * half, Y(k.lo + j * k.step));
      g.closePath();
      g.fillStyle = rgba(c.mx, 0.22);
      g.fill();
      g.strokeStyle = c.mx;
      g.lineWidth = 1.2;
      g.stroke();
      g.fillStyle = rgba(c.mx, 0.6);
      g.fillRect(cx - 3, Y(d.q[3]!), 6, Math.max(1, Y(d.q[1]!) - Y(d.q[3]!)));
      g.strokeStyle = c.ink;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx - 8, Y(d.q[2]!));
      g.lineTo(cx + 8, Y(d.q[2]!));
      g.stroke();
      g.lineWidth = 1;
    }
    if (rd && rd[b]!.v.length) {
      const r = rd[b]!;
      g.strokeStyle = c.rf;
      g.lineWidth = 1.6;
      g.setLineDash([2, 3]);
      g.beginPath();
      g.moveTo(cx - 12, Y(r.q[2]!));
      g.lineTo(cx + 12, Y(r.q[2]!));
      g.moveTo(cx, Y(r.q[0]!));
      g.lineTo(cx, Y(r.q[4]!));
      g.stroke();
      g.setLineDash([]);
      g.lineWidth = 1;
    }
    const sp = d.spread;
    const typ = o.prof.spread[b]!;
    const out = sp === sp && !metInR(sp, typ);
    g.fillStyle = out ? c.ink : c.ink2;
    g.font = mono(p);
    const txt = (sp === sp ? String(Math.round(sp)) : "—") + (out ? (sp > typ[1] ? " ↑" : " ↓") : "");
    if (out) {
      g.fillStyle = c.warn;
      g.beginPath();
      g.arc(cx - g.measureText(txt).width / 2 - 7, h - 8, 3.5, 0, 7);
      g.fill();
      g.fillStyle = c.ink;
    }
    g.fillText(txt, cx, h - 5);
    g.textAlign = "left";
  }
  cursorLine(p, c, o.cur);
}

/** The resonance panel's geometry (the artifact's drawRes before it draws): the excess traced per
 *  pixel, the scale and the numbered pins, so a click finds the pin it is on. */
export interface MetResGeo {
  readonly tr: Float32Array;
  readonly tq: Float32Array | null;
  readonly y1: number;
  readonly Y: (v: number) => number;
  readonly pins: readonly { readonly x: number; readonly y: number; readonly f: number; readonly steady: boolean; readonly yt: number }[];
}
export function metResGeo(w: number, h: number, r: MetResonances, rr: MetResonances | null): MetResGeo {
  const W = Math.max(1, Math.round(w - MET_LP - MET_RP));
  const trace = (e: Float32Array, df: number) => {
    const o = new Float32Array(W + 1);
    for (let x = 0; x <= W; x++) {
      const f0 = FMIN * Math.pow(10, (x / W) * 3);
      const f1 = FMIN * Math.pow(10, (Math.min(W, x + 1) / W) * 3);
      let m = -9;
      const a = Math.max(1, Math.floor(f0 / df));
      const e1 = Math.min(e.length - 1, Math.max(a + 1, Math.floor(f1 / df)));
      for (let i = a; i <= e1; i++) if (e[i]! > m) m = e[i]!;
      o[x] = m;
    }
    return o;
  };
  const tr = trace(r.exc, r.df);
  const tq = rr ? trace(rr.exc, rr.df) : null;
  let mx = 0;
  for (const v of tr) if (v > mx) mx = v;
  const y1 = Math.max(12, Math.ceil((mx + 4) / 6) * 6);
  const y0 = -6;
  const pt = 24;
  const pb = 8;
  const Y = (v: number) => pt + ((y1 - v) / (y1 - y0)) * (h - pt - pb);
  const pins = r.list.slice(0, 6).map((it) => {
    const yt = Y(it.exc);
    return { x: metPx(it.f, w), y: Math.max(11, yt - 14), f: it.f, steady: it.pers >= 0.6, yt };
  });
  return { tr, tq, y1, Y, pins };
}
export interface MetResPaint {
  readonly res: MetResonances | null;
  readonly ref: MetResonances | null;
  readonly sens: number;
  readonly cur: number | null;
  readonly wait: string;
}
export function paintMetRes(p: Paint, o: MetResPaint): void {
  const c = cols(p);
  const { g, w, h } = p;
  if (!o.res) {
    msg(p, c, o.wait);
    return;
  }
  const G = metResGeo(w, h, o.res, o.ref);
  const { tr, tq, y1, Y } = G;
  const W = tr.length - 1;
  const pb = 8;
  gridX(p, c);
  g.font = mono(p);
  g.textAlign = "right";
  const step = metDbStep(y1 + 6, h - 24 - pb);
  for (let v = 0; v <= y1; v += step) {
    const y = Math.round(Y(v)) + 0.5;
    g.strokeStyle = v === 0 ? c.ink2 : c.line;
    g.beginPath();
    g.moveTo(MET_LP, y);
    g.lineTo(w - MET_RP, y);
    g.stroke();
    g.fillStyle = c.ink2;
    g.fillText((v > 0 ? "+" : "") + v, MET_LP - 6, y + 4);
  }
  g.textAlign = "left";
  g.fillStyle = rgba(c.mx, 0.18);
  g.beginPath();
  g.moveTo(MET_LP, Y(0));
  for (let x = 0; x <= W; x++) g.lineTo(MET_LP + x, Y(Math.max(0, tr[x]!)));
  g.lineTo(MET_LP + W, Y(0));
  g.closePath();
  g.fill();
  g.strokeStyle = c.mx;
  g.lineWidth = 1.5;
  g.beginPath();
  for (let x = 0; x <= W; x++) {
    const y = Y(tr[x]!);
    if (x) g.lineTo(MET_LP + x, y);
    else g.moveTo(MET_LP + x, y);
  }
  g.stroke();
  if (tq) {
    g.strokeStyle = c.rf;
    g.lineWidth = 1.5;
    g.setLineDash([2, 3]);
    g.beginPath();
    for (let x = 0; x <= W; x++) {
      const y = Y(tq[x]!);
      if (x) g.lineTo(MET_LP + x, y);
      else g.moveTo(MET_LP + x, y);
    }
    g.stroke();
    g.setLineDash([]);
  }
  g.lineWidth = 1;
  g.strokeStyle = c.ink2;
  g.setLineDash([4, 3]);
  g.beginPath();
  g.moveTo(MET_LP, Y(o.sens));
  g.lineTo(w - MET_RP, Y(o.sens));
  g.stroke();
  g.setLineDash([]);
  g.font = sans(p);
  g.textAlign = "right";
  const lt = "dB above the surroundings";
  const lw = g.measureText(lt).width;
  g.fillStyle = rgba(c.s2, 0.85);
  g.fillRect(w - MET_RP - lw - 10, h - pb - 17, lw + 8, 16);
  g.fillStyle = c.ink2;
  g.fillText(lt, w - MET_RP - 4, h - pb - 5);
  g.textAlign = "left";
  G.pins.forEach((pin, n) => {
    g.strokeStyle = c.mx;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(pin.x, pin.y + 8);
    g.lineTo(pin.x, pin.yt);
    g.stroke();
    g.beginPath();
    g.arc(pin.x, pin.y, 9, 0, 7);
    g.fillStyle = pin.steady ? c.mx : c.s2;
    g.fill();
    g.strokeStyle = c.mx;
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = pin.steady ? c.s1 : c.ink;
    g.font = mono(p);
    g.textAlign = "center";
    g.fillText(String(n + 1), pin.x, pin.y + 4);
    g.textAlign = "left";
  });
  g.lineWidth = 1;
  cursorLine(p, c, o.cur);
}

export function paintMetAxis(p: Paint, o: { readonly cur: number | null }): void {
  const c = cols(p);
  const { g, w, h } = p;
  g.font = mono(p);
  g.fillStyle = c.ink2;
  g.textAlign = "center";
  for (const [f, t] of [[20, "20"], [50, "50"], [100, "100"], [200, "200"], [500, "500"], [1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"], [20000, "20k"]] as const) {
    const x = Math.min(w - 12, Math.max(MET_LP + 4, metPx(f, w)));
    g.fillText(t, x, 13);
  }
  g.textAlign = "left";
  g.fillText("Hz", 4, 13);
  if (o.cur) {
    const x = metPx(o.cur, w);
    const t = metHz(o.cur);
    const tw = g.measureText(t).width + 10;
    g.fillStyle = c.ink;
    g.fillRect(clamp(x - tw / 2, 0, w - tw), h - 14, tw, 14);
    g.fillStyle = c.s1;
    g.textAlign = "center";
    g.fillText(t, clamp(x, tw / 2, w - tw / 2), h - 3);
    g.textAlign = "left";
  }
}

// ---------- the timeline ----------

/** The artifact's timeline geometry (`TL`): a 92 px gutter for the lane names, a 20 px ruler, three
 *  44 px lanes 6 px apart. */
export const MET_TL = { LG: 92, RG: 10, ruler: 20, lane: 44, gap: 6 } as const;
export const metTlX = (t: number, w: number, dur: number): number => MET_TL.LG + (dur > 0 ? t / dur : 0) * (w - MET_TL.LG - MET_TL.RG);
export const metTlT = (x: number, w: number, dur: number): number => clamp(((x - MET_TL.LG) / (w - MET_TL.LG - MET_TL.RG)) * dur, 0, dur);
export interface MetLanes {
  readonly lufs: Float64Array;
  readonly vr: Float64Array;
  readonly corr: Float64Array;
}
export interface MetTimelinePaint {
  readonly lanes: MetLanes | null;
  readonly ref: MetLanes | null;
  readonly prof: MetProfile;
  /** The song's length in seconds. */
  readonly dur: number;
  /** The project's bars inside the song: where each starts (seconds into the reading) and its number. */
  readonly bars: readonly { readonly t: number; readonly n: number }[];
  readonly sel: { readonly k0: number; readonly k1: number } | null;
  /** Live: the 6 s before the playhead are shaded. */
  readonly live: boolean;
  /** The playhead, seconds into the reading. */
  readonly pos: number;
  /** The vocal rows are the estimate. */
  readonly estimate: boolean;
  readonly wait: string;
}
export function paintMetTimeline(p: Paint, o: MetTimelinePaint): void {
  const c = cols(p);
  const { g, w, h } = p;
  const ln = o.lanes;
  if (!ln) {
    msg(p, c, o.wait);
    return;
  }
  const pw = w - MET_TL.LG - MET_TL.RG;
  const X = (t: number) => metTlX(t, w, o.dur);
  // The project's bars, numbered where there is room (at least 24 px between labels).
  g.font = sans(p);
  g.fillStyle = c.ink2;
  g.textAlign = "center";
  let lastLabel = -1e9;
  for (let i = 0; i < o.bars.length; i++) {
    const b = o.bars[i]!;
    const x = X(b.t);
    if (x < MET_TL.LG - 0.5 || x > w - MET_TL.RG + 0.5) continue;
    g.strokeStyle = c.line;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, MET_TL.ruler - 3);
    g.lineTo(Math.round(x) + 0.5, h - 2);
    g.stroke();
    const next = o.bars[i + 1];
    const mid = next ? (x + X(next.t)) / 2 : x + 12;
    if (mid - lastLabel >= 24 && mid < w - MET_TL.RG) {
      g.fillText(String(b.n), mid, 13);
      lastLabel = mid;
    }
  }
  g.textAlign = "left";
  g.fillText("bar", 4, 13);
  const p0 = o.prof;
  const range = (v: Float64Array): [number, number] => {
    let lo = 1e9;
    let hi = -1e9;
    for (const x of v) {
      if (x > -70) {
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    }
    return [Math.floor(Math.min(lo, p0.lufs[0]) - 2), Math.ceil(Math.max(hi, p0.lufs[1]) + 2)];
  };
  const defs: readonly (readonly [keyof MetLanes, string, readonly [number, number], (v: Float64Array) => readonly [number, number]])[] = [
    ["lufs", "Short-term LUFS", p0.lufs, range],
    ["vr", `Vocal ${MET_MINUS} rest${o.estimate ? ", est." : ", LU"}`, p0.vr, () => [-18, 6]],
    ["corr", "Correlation", p0.corr, () => [-1, 1]],
  ];
  defs.forEach(([k, lab, typ, rg], n) => {
    const y0 = MET_TL.ruler + n * (MET_TL.lane + MET_TL.gap);
    const [lo, hi] = rg(ln[k]);
    const Y = (v: number) => y0 + MET_TL.lane - ((clamp(v, lo, hi) - lo) / (hi - lo)) * MET_TL.lane;
    g.fillStyle = rgba(c.ink2, 0.22);
    g.fillRect(MET_TL.LG, Y(typ[1]), pw, Math.max(1, Y(typ[0]) - Y(typ[1])));
    g.fillStyle = c.ink2;
    g.font = sans(p);
    g.fillText(lab, 4, y0 + 13);
    const line = (a: Float64Array, col: string, wd: number, dash?: number[]) => {
      g.strokeStyle = col;
      g.lineWidth = wd;
      g.setLineDash(dash ?? []);
      g.beginPath();
      let on = false;
      for (let i = 0; i < a.length; i++) {
        const v = a[i]!;
        const t = (i + 0.5) * MET_SEGT;
        if (v !== v || t > o.dur) {
          on = false;
          continue;
        }
        const x = X(t);
        const y = Y(v);
        if (on) g.lineTo(x, y);
        else g.moveTo(x, y);
        on = true;
      }
      g.stroke();
      g.setLineDash([]);
    };
    if (o.ref) line(o.ref[k], c.rf, 1.5, [2, 3]);
    line(ln[k], c.mx, 1.8);
  });
  g.lineWidth = 1;
  if (o.sel) {
    const x0 = X(o.sel.k0 * MET_SEGT);
    const x1 = X(Math.min(o.dur, o.sel.k1 * MET_SEGT));
    g.fillStyle = rgba(c.mx, 0.14);
    g.fillRect(x0, MET_TL.ruler - 2, x1 - x0, h - MET_TL.ruler);
    g.strokeStyle = c.mx;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, MET_TL.ruler - 2);
    g.lineTo(x0, h);
    g.moveTo(x1, MET_TL.ruler - 2);
    g.lineTo(x1, h);
    g.stroke();
    g.lineWidth = 1;
  }
  if (o.live) {
    const x0 = X(Math.max(0, o.pos - 6));
    const x1 = X(o.pos);
    g.fillStyle = rgba(c.ink2, 0.12);
    g.fillRect(x0, MET_TL.ruler - 2, x1 - x0, h - MET_TL.ruler);
  }
  const x = X(o.pos);
  g.strokeStyle = c.ink;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x, MET_TL.ruler - 3);
  g.lineTo(x, h - 1);
  g.stroke();
  g.lineWidth = 1;
}
