// The Master EQ window's graph and gain strip, after the owner's Master EQ artifact
// (reference/demos/master-eq.html: its `field`, `drawLayer`, `drawMedian`, `specTop`, `drawZ`,
// `drawN`, `strokeCurve`, `hitTest`, `readoutText` and `drawStrip`). Two canvases share one
// plot: behind, the gain grid, the level axis and each signal's peak field (where its peaks sit
// in each band across the song, the quiet moments left out); in front, the curves, the bands, a
// dynamic band's range handle and threshold tick, the band under the pointer and the cursor line.
// Display only, in JS doubles (the display exception to the engine's rule 4). Colours are read
// from the CSS variables on every redraw.
import type { MasterEqBand } from "@md/project";
import { rgba, type Paint } from "./chorusPaint.ts";
import { MEQ_FC, MEQ_GF, MEQ_GN, MEQ_NB, meqBandOf, meqCurveOn, meqMoves, meqNodeDb, meqPathBands, type MeqLevels } from "./meq.ts";

/** Which signal the graph shows: Left/Right's (`t`, what a Left/Right EQ sees; Mono's one signal),
 *  Mid, Side, or Mid and Side together (`ms`). The artifact's `viewPath`. */
export type MeqPath = "t" | "m" | "s" | "ms";
/** An analysis with its Left/Right levels (the artifact's `withTot`). */
export interface MeqCloud extends MeqLevels {
  readonly t: Float32Array;
}
/** A signal on screen, back to front (the artifact's `layers`). `col` is a CSS variable. */
export interface MeqLayer {
  readonly id: string;
  readonly cloud: MeqCloud;
  readonly off: number;
  readonly col: string;
  readonly a: number;
  readonly label: string;
  readonly kind: "ref" | "before" | "after";
}
/** The plot's frame (the artifact's GEO). */
export interface MeqGeo {
  readonly w: number;
  readonly h: number;
  readonly L: number;
  readonly R: number;
  readonly T: number;
  readonly B: number;
  readonly pw: number;
  readonly ph: number;
  /** The level at the top of the plot, dB. */
  readonly top: number;
  readonly tilt: number;
  readonly gr: number;
  readonly span: number;
}

/** The artifact's seven colours (its --c0 to --c6 are these tokens' values; its --c6 is the
 *  plum's third text colour here). */
export const MEQ_COLOURS = ["--md-orange", "--md-blue", "--md-teal", "--md-pink", "--md-purple", "--md-gold", "--md-text-3"] as const;
/** A reference's colour by its slot (the artifact's SLOTCOL). */
export const MEQ_SLOT_COLOURS = [2, 0, 3, 4, 5, 6].map((i) => MEQ_COLOURS[i]!);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const LN20 = Math.log(20);
const LN1K = Math.log(1000);

export function meqGeo(w: number, h: number, top: number, tilt: number, gr: number, span: number): MeqGeo {
  const L = 46;
  const R = 50;
  const T = 12;
  const B = 26;
  return { w, h, L, R, T, B, pw: Math.max(1, w - L - R), ph: Math.max(1, h - T - B), top, tilt, gr, span };
}
export const gx = (G: MeqGeo, f: number) => G.L + (G.pw * (Math.log(f) - LN20)) / LN1K;
export const gf = (G: MeqGeo, x: number) => 20 * Math.exp(((x - G.L) / G.pw) * LN1K);
export const gyG = (G: MeqGeo, g: number) => G.T + G.ph / 2 - (g / G.gr) * (G.ph / 2);
export const gG = (G: MeqGeo, y: number) => ((G.T + G.ph / 2 - y) / (G.ph / 2)) * G.gr;
export const gyL = (G: MeqGeo, l: number) => G.T + ((G.top - l) / G.span) * G.ph;
/** The display's tilt at `f`, dB (3 dB per octave reads pink noise as flat). */
export const tiltAt = (tilt: number, f: number) => tilt * Math.log2(f / 1000);
/** Whether a point is inside the plot. */
export const inPlot = (G: MeqGeo, x: number, y: number) => x >= G.L && x <= G.L + G.pw && y >= G.T && y <= G.T + G.ph;

/** A frequency in words (the artifact's `fmtHz`): 850 Hz, 1.25 kHz, 12.5 kHz. */
export function meqHz(f: number): string {
  if (f >= 1000) return `${(f / 1000).toFixed(f >= 10_000 ? 1 : 2).replace(/\.?0+$/, "")} kHz`;
  return `${Math.round(f)} Hz`;
}
const hzShort = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));
/** A signed number (the artifact's `sgn`): a true minus, no sign at zero. */
export function meqSgn(v: number, d: number): string {
  return `${v > 0.0005 ? "+" : v < -0.0005 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
}

// ---- peak fields: where a signal's peaks sit in each band, as a soft density ----
// For every band the levels over the song are weighted towards the peaks (the quietest moments,
// silence included, count for almost nothing), normalised to one unit of mass per band and
// blurred a little. A consistent level gives a thin dense line; a level that moves, a wide haze.
const RES = 0.5;
const LMIN = -130;
const LMAX = 40;
const NL = Math.round((LMAX - LMIN) / RES) + 1;

export interface MeqField {
  readonly H: Float32Array;
  readonly med: Float32Array;
  readonly lo: Float32Array;
  readonly hi: Float32Array;
}
const FIELDS = new WeakMap<Float32Array, MeqField>();

/** One path's peak field (the artifact's `field`), kept with the levels it was made from. */
export function meqField(a: Float32Array | null, frames: number): MeqField | null {
  if (!a) return null;
  const had = FIELDS.get(a);
  if (had) return had;
  const H = new Float32Array(MEQ_NB * NL);
  const med = new Float32Array(MEQ_NB).fill(NaN);
  const lo = new Float32Array(MEQ_NB).fill(NaN);
  const hi = new Float32Array(MEQ_NB).fill(NaN);
  const col = new Float32Array(frames);
  const sg = 1.4 / RES;
  const kh = Math.ceil(sg * 3);
  const ker = new Float32Array(2 * kh + 1);
  let ks = 0;
  for (let i = -kh; i <= kh; i++) {
    ker[i + kh] = Math.exp((-0.5 * i * i) / (sg * sg));
    ks += ker[i + kh]!;
  }
  for (let i = 0; i < ker.length; i++) ker[i] = ker[i]! / ks;
  const ss = (t: number) => {
    const c = t < 0 ? 0 : t > 1 ? 1 : t;
    return c * c * (3 - 2 * c);
  };
  for (let b = 0; b < MEQ_NB; b++) {
    let n = 0;
    for (let j = 0; j < frames; j++) {
      const v = a[j * MEQ_NB + b]!;
      if (v > -100) col[n++] = v;
    }
    if (n < 3) continue;
    const srt = Array.from(col.subarray(0, n)).sort((p, q) => p - q);
    const Lpk = srt[Math.min(n - 1, Math.floor(0.98 * (n - 1) + 0.5))]!;
    const raw = new Float32Array(NL);
    const ws: number[] = [];
    let tot = 0;
    for (let j = 0; j < n; j++) {
      const L = srt[j]!;
      const w = ss((L - (Lpk - 24)) / 8) * Math.pow(10, (Math.min(L, Lpk + 6) - Lpk) / 20);
      const p = (L - LMIN) / RES;
      const i0 = Math.max(0, Math.min(NL - 2, Math.floor(p)));
      const t = p - i0;
      raw[i0] = raw[i0]! + w * (1 - t);
      raw[i0 + 1] = raw[i0 + 1]! + w * t;
      tot += w;
      ws.push(w);
    }
    if (tot <= 0) continue;
    let acc = 0;
    const q = [0.15, 0.5, 0.85];
    let qi = 0;
    const outq = [0, 0, 0];
    for (let j = 0; j < n && qi < 3; j++) {
      acc += ws[j]! / tot;
      while (qi < 3 && acc >= q[qi]!) {
        outq[qi] = srt[j]!;
        qi++;
      }
    }
    lo[b] = outq[0]!;
    med[b] = outq[1]!;
    hi[b] = outq[2]!;
    const o = b * NL;
    for (let i = 0; i < NL; i++) {
      const v = raw[i]! / tot;
      if (v === 0) continue;
      for (let k = -kh; k <= kh; k++) {
        const m = i + k;
        if (m >= 0 && m < NL) H[o + m] = H[o + m]! + v * ker[k + kh]!;
      }
    }
  }
  // A little smoothing across neighbouring bands so the low bands (few bins) are not striped.
  let H1 = H;
  for (let pass = 0; pass < 2; pass++) {
    const H2 = new Float32Array(H.length);
    for (let b = 0; b < MEQ_NB; b++) {
      const b0 = Math.max(0, b - 1);
      const b1 = Math.min(MEQ_NB - 1, b + 1);
      for (let i = 0; i < NL; i++) H2[b * NL + i] = 0.25 * H1[b0 * NL + i]! + 0.5 * H1[b * NL + i]! + 0.25 * H1[b1 * NL + i]!;
    }
    H1 = H2;
  }
  const fd = { H: H1, med, lo, hi };
  FIELDS.set(a, fd);
  return fd;
}

const pathOf = (c: MeqCloud, pk: "t" | "m" | "s"): Float32Array | null => (pk === "t" ? c.t : pk === "m" ? c.m : c.s);

/** The level at the top of the plot (the artifact's `specTop`): the mix's typical peak level over
 *  the middle bands (about 200 Hz to 6.4 kHz) with the tilt, half the span above it, to 5 dB. */
export function meqSpecTop(before: MeqCloud | null, path: MeqPath, tilt: number, span: number): number {
  if (!before) return 0;
  const pk = path === "ms" ? "m" : path;
  const fd = meqField(pathOf(before, pk), before.frames) ?? meqField(before.m, before.frames);
  let t = 0;
  let n = 0;
  if (fd) {
    for (let b = 18; b <= 48; b++) {
      if (!Number.isNaN(fd.med[b]!)) {
        t += fd.med[b]! + tiltAt(tilt, MEQ_FC[b]!);
        n++;
      }
    }
  }
  return Math.round(((n ? t / n : -20) + span * 0.5) / 5) * 5;
}

// ---- painting: one soft gradient per signal ----
const DRZ = new Map<string, { sig: string; cv: HTMLCanvasElement }>();
const DENS0 = 0.07;
const UIDS = new WeakMap<object, number>();
let uidNext = 1;
const uidOf = (o: object) => {
  let v = UIDS.get(o);
  if (v === undefined) {
    v = uidNext++;
    UIDS.set(o, v);
  }
  return v;
};
function hexRGB(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255];
}

function drawLayer(g: CanvasRenderingContext2D, G: MeqGeo, ly: MeqLayer, col: string, pk: "t" | "m" | "s", sig: string): void {
  const key = `${ly.id}:${pk}`;
  let e = DRZ.get(key);
  if (!e) {
    e = { sig: "", cv: document.createElement("canvas") };
    DRZ.set(key, e);
    if (DRZ.size > 24) DRZ.delete(DRZ.keys().next().value!);
  }
  const sc = 0.5;
  const w = Math.max(8, Math.ceil(G.pw * sc));
  const h = Math.max(8, Math.ceil(G.ph * sc));
  if (e.sig !== sig) {
    e.cv.width = w;
    e.cv.height = h;
    const x = e.cv.getContext("2d");
    if (!x) return;
    const fd = meqField(pathOf(ly.cloud, pk), ly.cloud.frames);
    if (fd) {
      const img = x.createImageData(w, h);
      const d = img.data;
      const rgb = hexRGB(col);
      const A = ly.a;
      const H = fd.H;
      for (let cx = 0; cx < w; cx++) {
        const f = gf(G, G.L + (cx + 0.5) / sc);
        const u = 6 * Math.log2(f / 25);
        const i0 = Math.max(0, Math.min(MEQ_NB - 2, Math.floor(u)));
        const t = Math.max(0, Math.min(1, u - i0));
        const i1 = i0 + 1;
        const o0 = ly.off + tiltAt(G.tilt, MEQ_FC[i0]!);
        const o1 = ly.off + tiltAt(G.tilt, MEQ_FC[i1]!);
        const edge = u < -0.6 ? Math.max(0, 1 + (u + 0.6) / 1.2) : u > MEQ_NB - 0.4 ? Math.max(0, 1 - (u - MEQ_NB + 0.4) / 1.2) : 1;
        const b0 = i0 * NL;
        const b1 = i1 * NL;
        for (let cy = 0; cy < h; cy++) {
          const ld = G.top - ((cy + 0.5) / sc / G.ph) * G.span;
          const p0 = (ld - o0 - LMIN) / RES;
          const p1 = (ld - o1 - LMIN) / RES;
          let v0 = 0;
          let v1 = 0;
          if (p0 >= 0 && p0 < NL - 1) {
            const k = Math.floor(p0);
            const r = p0 - k;
            v0 = H[b0 + k]! * (1 - r) + H[b0 + k + 1]! * r;
          }
          if (p1 >= 0 && p1 < NL - 1) {
            const k = Math.floor(p1);
            const r = p1 - k;
            v1 = H[b1 + k]! * (1 - r) + H[b1 + k + 1]! * r;
          }
          const dn = (1 - t) * v0 + t * v1;
          const al = A * edge * (1 - Math.exp(-dn / DENS0));
          const o = (cy * w + cx) * 4;
          d[o] = rgb[0];
          d[o + 1] = rgb[1];
          d[o + 2] = rgb[2];
          d[o + 3] = al * 255;
        }
      }
      x.putImageData(img, 0, 0);
    } else x.clearRect(0, 0, w, h);
    e.sig = sig;
  }
  g.save();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(e.cv, G.L, G.T, G.pw, G.ph);
  g.restore();
}

/** The typical peak level per band as a thin line: the mix before the EQ, and Side when Mid and
 *  Side are shown together (the artifact's `drawMedian`). */
function drawMedian(g: CanvasRenderingContext2D, G: MeqGeo, ly: MeqLayer, col: string, pk: "t" | "m" | "s", dash: number[], alpha: number, w: number): void {
  const fd = meqField(pathOf(ly.cloud, pk), ly.cloud.frames);
  if (!fd) return;
  g.save();
  g.beginPath();
  g.rect(G.L, G.T, G.pw, G.ph);
  g.clip();
  g.beginPath();
  let first = true;
  for (let b = 0; b < MEQ_NB; b++) {
    if (Number.isNaN(fd.med[b]!)) {
      first = true;
      continue;
    }
    const x = gx(G, MEQ_FC[b]!);
    const y = gyL(G, fd.med[b]! + ly.off + tiltAt(G.tilt, MEQ_FC[b]!));
    if (first) g.moveTo(x, y);
    else g.lineTo(x, y);
    first = false;
  }
  g.strokeStyle = rgba(col, alpha);
  g.lineWidth = w;
  g.setLineDash(dash);
  g.stroke();
  g.restore();
}

const monoFont = (ps: Paint, weight = "") => `${weight}11px ${ps.v("--md-mono") || "monospace"}`;

/** The back canvas (the artifact's `drawZ`): the gain grid and labels, the frequency lines, the
 *  level axis, both axis titles, each signal's field, and the medians. */
export function paintMeqZ(ps: Paint, s: { readonly G: MeqGeo; readonly layers: readonly MeqLayer[]; readonly path: MeqPath }): void {
  const { g, w } = ps;
  const G = s.G;
  const ink2 = ps.v("--md-text-2");
  const line = ps.v("--md-line");
  g.font = monoFont(ps);
  g.textBaseline = "middle";
  // The gain grid (left axis): light, the 0 dB line a little stronger.
  const stp = G.gr <= 6 ? 2 : G.gr <= 12 ? 4 : 6;
  g.lineWidth = 1;
  for (let v = -G.gr; v <= G.gr + 0.01; v += stp) {
    const y = gyG(G, v);
    g.strokeStyle = v === 0 ? rgba(ink2, 0.5) : rgba(line, 0.7);
    g.beginPath();
    g.moveTo(G.L, y + 0.5);
    g.lineTo(G.L + G.pw, y + 0.5);
    g.stroke();
    g.fillStyle = ink2;
    g.textAlign = "right";
    g.fillText(`${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`, G.L - 6, y);
  }
  for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    const x = gx(G, f);
    const major = f === 100 || f === 1000 || f === 10000;
    g.strokeStyle = major ? rgba(ink2, 0.3) : rgba(line, 0.55);
    g.beginPath();
    g.moveTo(x + 0.5, G.T);
    g.lineTo(x + 0.5, G.T + G.ph);
    g.stroke();
    if (!(G.pw < 600 && (f === 20000 || f === 50 || f === 5000))) {
      g.fillStyle = ink2;
      g.textAlign = "center";
      g.fillText(hzShort(f), Math.min(Math.max(x, G.L + 8), G.L + G.pw - 8), G.T + G.ph + 14);
    }
  }
  g.textAlign = "left";
  g.fillStyle = ink2;
  for (let l = G.top; l > G.top - G.span - 0.01; l -= 10) g.fillText(String(Math.round(l)), G.L + G.pw + 7, gyL(G, l));
  g.save();
  g.translate(w - 5, G.T + G.ph / 2);
  g.rotate(Math.PI / 2);
  g.textAlign = "center";
  g.fillText("peak level, dB (relative)", 0, 0);
  g.restore();
  g.save();
  g.translate(11, G.T + G.ph / 2);
  g.rotate(-Math.PI / 2);
  g.textAlign = "center";
  g.fillText("EQ gain, dB", 0, 0);
  g.restore();
  const both = s.path === "ms";
  const main = both ? "m" : s.path;
  for (const ly of s.layers) {
    if (ly.kind === "before" || !pathOf(ly.cloud, main)) continue;
    const col = ps.v(ly.col);
    const sig = [uidOf(ly.cloud), main, G.w, G.h, G.tilt, G.top, G.span, ly.off.toFixed(2), col, ly.a].join();
    drawLayer(g, G, ly, col, main, sig);
  }
  for (const ly of s.layers) {
    const col = ps.v(ly.col);
    if (ly.kind === "before") drawMedian(g, G, ly, col, main, [4, 4], 0.75, 1.3);
    else if (both && ly.cloud.s) drawMedian(g, G, ly, col, "s", [2, 3], ly.kind === "after" ? 0.95 : 0.8, ly.kind === "after" ? 1.8 : 1.4);
  }
}

/** A band's label: M or S for a band on Mid or Side in Mid/Side, then its number. */
export function meqNodeLabel(b: MasterEqBand, i: number, ms: boolean): string {
  return `${ms && b.acts === "mid" ? "M" : ms && b.acts === "side" ? "S" : ""}${i + 1}`;
}
/** Whether a band shapes the signal shown (the artifact's `inPath`). */
function inPath(b: MasterEqBand, path: MeqPath, ms: boolean, mono: boolean): boolean {
  if (!ms) return b.acts === "both" || (mono && b.acts === "mid");
  return path === "ms" ? true : b.acts === "both" || b.acts === (path === "m" ? "mid" : "side");
}
const isCut = (b: MasterEqBand) => b.kind === "highpass" || b.kind === "lowpass";
/** Where a band's handle sits: at its gain, a cut at its curve's value at its frequency. */
export function meqNodeXY(G: MeqGeo, b: MasterEqBand): [number, number] {
  return [gx(G, b.freq), isCut(b) ? gyG(G, meqNodeDb(b, b.freq, 0)) : gyG(G, b.gainDb)];
}

function strokeCurve(g: CanvasRenderingContext2D, G: MeqGeo, c: Float32Array, col: string, w: number, dash: number[] | null, fill: string | null, surface: string): void {
  const lim = G.gr * 1.5;
  const trace = () => {
    g.beginPath();
    let first = true;
    for (let i = 0; i < MEQ_GN; i++) {
      const f = MEQ_GF[i]!;
      if (f < 19 || f > 21000) continue;
      const x = gx(G, f);
      const y = gyG(G, clamp(c[i]!, -lim, lim));
      if (first) g.moveTo(x, y);
      else g.lineTo(x, y);
      first = false;
    }
  };
  trace();
  if (fill) {
    const y0 = gyG(G, 0);
    g.save();
    g.lineTo(gx(G, 21000), y0);
    g.lineTo(gx(G, 19), y0);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.restore();
    trace();
  }
  if (w > 2) {
    g.strokeStyle = surface;
    g.globalAlpha = 0.8;
    g.lineWidth = w + 3;
    g.setLineDash(dash ?? []);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.strokeStyle = col;
  g.lineWidth = w;
  g.setLineDash(dash ?? []);
  g.stroke();
  g.setLineDash([]);
}

export interface MeqNScene {
  readonly G: MeqGeo;
  readonly bands: readonly MasterEqBand[];
  readonly sel: number | null;
  readonly path: MeqPath;
  /** Mid/Side processing in a two-channel format. */
  readonly ms: boolean;
  readonly mono: boolean;
  readonly hover: { readonly x: number; readonly y: number } | null;
  readonly dragging: boolean;
  /** The selected dynamic band's share of the song past its threshold, % (null: not measured). */
  readonly active: number | null;
}

/** The front canvas (the artifact's `drawN`): the band under the pointer, the curves (Mid solid
 *  and Side dashed in Mid/Side; each dynamic path's far curve dashed), the selected dynamic band's
 *  threshold tick, the cursor line, and the bands on top. */
export function paintMeqN(ps: Paint, s: MeqNScene): void {
  const { g } = ps;
  const G = s.G;
  const ink = ps.v("--md-text");
  const surface = ps.v("--md-surface-1");
  const warn = ps.v("--md-amber");
  const c1 = ps.v("--md-blue");
  g.save();
  g.beginPath();
  g.rect(G.L, G.T, G.pw, G.ph);
  g.clip();
  if (s.hover && !s.dragging) {
    const b = meqBandOf(gf(G, s.hover.x));
    const x = gx(G, MEQ_FC[b]! * Math.pow(2, -1 / 12));
    const x2 = gx(G, MEQ_FC[b]! * Math.pow(2, 1 / 12));
    g.fillStyle = rgba(ink, 0.06);
    g.fillRect(x, G.T, x2 - x, G.ph);
  }
  const lists: [("m" | "s"), MasterEqBand[]][] = s.ms
    ? [["m", meqPathBands(s.bands, false, true, false)], ["s", meqPathBands(s.bands, true, true, false)]]
    : [["m", meqPathBands(s.bands, false, false, s.mono)]];
  for (const [pk, list] of lists) {
    const act = s.path === "ms" || s.path === pk;
    const c0 = meqCurveOn(list, null);
    if (list.some(meqMoves)) {
      const far = meqCurveOn(list, list.map((n) => (meqMoves(n) ? n.gainDb + n.dynamic!.rangeDb : n.gainDb)));
      strokeCurve(g, G, far, rgba(c1, act ? 0.7 : 0.25), 1.4, [5, 4], null, surface);
    }
    strokeCurve(g, G, c0, rgba(c1, act ? 1 : 0.35), act ? 2.4 : 1.6, pk === "s" && s.path === "ms" ? [8, 5] : null, act && (s.path !== "ms" || pk === "m") ? rgba(c1, 0.1) : null, surface);
  }
  // The threshold tick of the selected dynamic band.
  const sn = s.sel !== null ? s.bands[s.sel] : undefined;
  if (sn && meqMoves(sn)) {
    const thr = sn.dynamic!.thresholdDb;
    const y = gyL(G, thr + tiltAt(G.tilt, sn.freq));
    const x = gx(G, sn.freq);
    g.strokeStyle = warn;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x - 30, y);
    g.lineTo(x + 30, y);
    g.stroke();
    g.fillStyle = warn;
    g.fillRect(x - 4, y - 4, 8, 8);
    g.font = monoFont(ps);
    // Beside the tick, on its left past 70 % of the plot (the artifact's), and kept inside the
    // plot when the window is narrow.
    const act = s.active === null ? "…" : `${s.active}%`;
    let text = `threshold ${meqSgn(thr, 0)} dB · active ${act} of the song`;
    if (g.measureText(text).width > G.pw - 8) text = `${meqSgn(thr, 0)} dB · ${act}`;
    const tw = g.measureText(text).width;
    const right = x > G.L + G.pw * 0.7;
    const x0 = Math.max(G.L + 4, Math.min(right ? x - 8 - tw : x + 8, G.L + G.pw - 4 - tw));
    g.textAlign = "left";
    g.textBaseline = "bottom";
    g.fillStyle = ink;
    g.fillText(text, x0, y - 7);
  }
  // The cursor line.
  if (s.hover && !s.dragging) {
    g.strokeStyle = rgba(ink, 0.35);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(s.hover.x + 0.5, G.T);
    g.lineTo(s.hover.x + 0.5, G.T + G.ph);
    g.stroke();
  }
  g.restore();
  // The bands on top, not clipped.
  g.font = `600 10px ${ps.v("--md-mono") || "monospace"}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  s.bands.forEach((n, i) => {
    const [x, y] = meqNodeXY(G, n);
    const sel = i === s.sel;
    const act = n.on && inPath(n, s.path, s.ms, s.mono);
    const r = sel ? 12 : 10;
    if (meqMoves(n) && sel) {
      const y2 = gyG(G, n.gainDb + n.dynamic!.rangeDb);
      g.strokeStyle = rgba(c1, 0.6);
      g.lineWidth = 1.5;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y2);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = surface;
      g.strokeStyle = c1;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y2, 6, 0, 7);
      g.fill();
      g.stroke();
    }
    g.globalAlpha = !n.on ? 0.3 : act ? 1 : 0.5;
    g.fillStyle = !n.on ? surface : c1;
    g.strokeStyle = sel ? ink : surface;
    g.lineWidth = sel ? 2.5 : 1.5;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
    g.stroke();
    if (meqMoves(n)) {
      g.strokeStyle = warn;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, r + 3, 0, 7);
      g.stroke();
    }
    g.fillStyle = ink;
    g.fillText(meqNodeLabel(n, i, s.ms), x, y + 0.5);
    g.globalAlpha = 1;
  });
}

/** What is under the pointer (the artifact's `hitTest`): the selected dynamic band's range handle
 *  or threshold tick first, then the bands, the last drawn first. */
export function meqHit(G: MeqGeo, bands: readonly MasterEqBand[], sel: number | null, x: number, y: number): { readonly k: "node" | "range" | "thr"; readonly i: number } | null {
  const sn = sel !== null ? bands[sel] : undefined;
  if (sel !== null && sn && meqMoves(sn)) {
    const [nx] = meqNodeXY(G, sn);
    const ry = gyG(G, sn.gainDb + sn.dynamic!.rangeDb);
    const ty = gyL(G, sn.dynamic!.thresholdDb + tiltAt(G.tilt, sn.freq));
    if (Math.hypot(x - nx, y - ry) <= 10) return { k: "range", i: sel };
    if (Math.abs(y - ty) <= 8 && Math.abs(x - nx) <= 34) return { k: "thr", i: sel };
  }
  for (let i = bands.length - 1; i >= 0; i--) {
    const [nx, ny] = meqNodeXY(G, bands[i]!);
    if (Math.hypot(x - nx, y - ny) <= 13) return { k: "node", i };
  }
  return null;
}

/** What each visible signal does at the band under the pointer (the artifact's `readoutText`):
 *  its typical peak level there and half the spread of its middle 70 %. */
export function meqReadout(G: MeqGeo, layers: readonly MeqLayer[], path: MeqPath, x: number): { readonly hz: string; readonly parts: readonly { readonly label: string; readonly db: string; readonly spread: string }[] } {
  const b = meqBandOf(gf(G, x));
  const pks: ("t" | "m" | "s")[] = path === "ms" ? ["m", "s"] : [path];
  const parts: { label: string; db: string; spread: string }[] = [];
  for (const ly of [...layers].reverse()) {
    if (ly.kind === "before") continue;
    for (const pk of pks) {
      const fd = meqField(pathOf(ly.cloud, pk), ly.cloud.frames);
      if (!fd || Number.isNaN(fd.med[b]!)) continue;
      const med = fd.med[b]! + ly.off + tiltAt(G.tilt, MEQ_FC[b]!);
      parts.push({ label: `${ly.label}${path === "ms" ? (pk === "m" ? " mid" : " side") : ""}`, db: meqSgn(med, 1), spread: ((fd.hi[b]! - fd.lo[b]!) / 2).toFixed(1) });
    }
  }
  return { hz: meqHz(MEQ_FC[b]!), parts };
}

/** The gain strip's frame (the artifact's `drawStrip`). */
export const MEQ_STRIP = { L: 40, R: 70, T: 8, B: 16 } as const;

/** Seconds as the artifact writes time: 1:04.3. */
export function meqTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** A sentence broken into lines no wider than `max`, at spaces. */
function wrapText(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > max) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** The gain strip (the artifact's `drawStrip`): each dynamic band's gain through the song, Side's
 *  dashed beside Mid's when both are shown, its frequency at the right, and the playhead. The song
 *  is longer than the artifact's loop, so its seconds step from 4 s up to keep their labels apart. */
export function paintMeqStrip(ps: Paint, s: { readonly bands: readonly MasterEqBand[]; readonly series: readonly ({ readonly dm: Float32Array; readonly ds: Float32Array } | null)[]; readonly path: MeqPath; readonly dur: number; readonly pos: number | null }): void {
  const { g, w, h } = ps;
  const { L, R, T, B } = MEQ_STRIP;
  const pw = w - L - R;
  const ph = h - T - B;
  const ink = ps.v("--md-text");
  const ink2 = ps.v("--md-text-2");
  const line = ps.v("--md-line");
  g.font = monoFont(ps);
  g.textBaseline = "middle";
  const dn = s.bands.map((b, i) => [b, s.series[i]] as const).filter(([b, d]) => b.on && meqMoves(b) && d);
  g.fillStyle = ink2;
  g.textAlign = "left";
  if (!dn.length) {
    // On one line where it fits, otherwise wrapped by words.
    const lines = wrapText(g, "Dynamic bands show how their gain moves through the song here. Set a band to Dynamic to see it.", w - 24);
    lines.forEach((t, i) => g.fillText(t, 12, h / 2 + (i - (lines.length - 1) / 2) * 15));
    return;
  }
  let A = 3;
  for (const [b, d] of dn) for (const x of [d!.dm, d!.ds]) for (let i = 0; i < x.length; i++) A = Math.max(A, Math.abs(b.gainDb + b.dynamic!.rangeDb * x[i]!));
  A = Math.ceil(A);
  const y = (v: number) => T + ph / 2 - (v / A) * (ph / 2);
  const x = (t: number) => L + pw * t;
  g.strokeStyle = line;
  g.lineWidth = 1;
  for (const v of [-A, 0, A]) {
    g.beginPath();
    g.moveTo(L, y(v) + 0.5);
    g.lineTo(L + pw, y(v) + 0.5);
    g.stroke();
    g.textAlign = "right";
    g.fillStyle = ink2;
    g.fillText(`${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`, L - 6, y(v));
  }
  if (s.dur > 0) {
    const step = [4, 5, 10, 15, 20, 30, 60, 120, 300, 600].find((k) => (pw * k) / s.dur >= 44) ?? 600;
    g.textAlign = "center";
    for (let t = 0; t <= s.dur; t += step) g.fillText(t < 60 ? `${t}s` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`, x(t / s.dur), h - 5);
  }
  const cols = [0, 2, 3, 4, 5].map((i) => ps.v(MEQ_COLOURS[i]!));
  dn.forEach(([b, d], i) => {
    const col = cols[i % 5]!;
    const draw = (z: Float32Array, dash: number[] | null) => {
      const n = z.length;
      g.beginPath();
      for (let j = 0; j <= n; j++) {
        const v = b.gainDb + b.dynamic!.rangeDb * z[Math.min(j, n - 1)]!;
        if (j) g.lineTo(x(j / n), y(v));
        else g.moveTo(x(0), y(v));
      }
      g.strokeStyle = col;
      g.lineWidth = 2;
      g.setLineDash(dash ?? []);
      g.stroke();
      g.setLineDash([]);
    };
    if (s.path === "s") draw(d!.ds, null);
    else {
      draw(d!.dm, null);
      if (s.path === "ms" && d!.ds !== d!.dm) draw(d!.ds, [5, 4]);
    }
    g.fillStyle = col;
    g.textAlign = "left";
    g.fillText(meqHz(b.freq), L + pw + 8, T + 12 + i * 14);
  });
  if (s.pos !== null && s.dur > 0) {
    g.strokeStyle = ink;
    g.lineWidth = 1.5;
    const px = x(clamp(s.pos / s.dur, 0, 1));
    g.beginPath();
    g.moveTo(px, T);
    g.lineTo(px, T + ph);
    g.stroke();
  }
}
