// The Spectral Attenuator's display, after the owner's High-End Tamer artifact (its `draw`): two
// panels on one logarithmic frequency axis from 1 to 20 kHz, the cut at the playhead hanging from
// 0 dB at the top, the spectrum around the playhead below (the input grey, the output in the
// accent colour), shading outside the range, the resonances found as dotted lines, the range's two
// edges with grips, and the pointer's line. Colours are read from the CSS variables on every
// redraw; nothing here keeps state.
import type { Paint } from "./chorusPaint.ts";

export const SP_F0 = 1_000;
export const SP_F1 = 20_000;
/** The cut panel's depth, dB (the engine's ceiling). */
export const SP_CUTMAX = 12;
/** Half the time the spectrum is taken over, either side of the playhead, s. */
export const SP_WIN = 0.5;
const LR = Math.log(SP_F1 / SP_F0);
const MINUS = "−";
const G = { LP: 46, RP: 12, TP: 20, BP: 24, GAP: 26 } as const;

export interface SpLayout {
  readonly x0: number;
  readonly w: number;
  readonly y0c: number;
  readonly y1c: number;
  readonly hc: number;
  readonly y0s: number;
  readonly y1s: number;
  readonly hs: number;
}

export function spLayout(w: number, h: number): SpLayout {
  const hc = Math.round((h - G.TP - G.BP - G.GAP) * 0.34);
  const y0c = G.TP;
  const y1c = y0c + hc;
  const y0s = y1c + G.GAP;
  const y1s = h - G.BP;
  return { x0: G.LP, w: w - G.LP - G.RP, y0c, y1c, hc, y0s, y1s, hs: y1s - y0s };
}
export const spX = (f: number, p: SpLayout) => p.x0 + (p.w * Math.log(f / SP_F0)) / LR;
export const spF = (x: number, p: SpLayout) => SP_F0 * Math.exp(Math.min(1, Math.max(0, (x - p.x0) / p.w)) * LR);
/** A row's middle frequency. */
export const rowHz = (r: number, rows: number) => SP_F0 * Math.exp((LR * (r + 0.5)) / rows);

/** The power of a spectrum byte (0 to 255 over −120 to 0 dB). */
const POW = new Float64Array(256);
for (let b = 0; b < 256; b++) POW[b] = Math.pow(10, (-120 + (b / 255) * 120) / 10);

/** The columns within `SP_WIN` of `t` seconds in a picture `cols` wide over `dur` seconds. */
function colsAt(t: number, dur: number, cols: number): [number, number] {
  const c0 = Math.min(cols - 1, Math.max(0, Math.floor(((t - SP_WIN) / dur) * cols)));
  const c1 = Math.min(cols - 1, Math.max(c0, Math.ceil(((t + SP_WIN) / dur) * cols)));
  return [c0, c1];
}

/** The level per row in dB around `t`, smoothed over about a twelfth of an octave (the
 *  artifact's `specCurve`). */
export function specCurve(sp: Uint8Array, cols: number, rows: number, t: number, dur: number): Float64Array {
  const [c0, c1] = colsAt(t, dur, cols);
  const n = c1 - c0 + 1;
  const tmp = new Float64Array(rows);
  const out = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    let s = 0;
    const o = r * cols;
    for (let c = c0; c <= c1; c++) s += POW[sp[o + c]!]!;
    tmp[r] = s / n;
  }
  for (let r = 0; r < rows; r++) {
    let s = 0;
    let k = 0;
    for (let d = -3; d <= 3; d++) {
      const i = r + d;
      if (i >= 0 && i < rows) {
        s += tmp[i]!;
        k++;
      }
    }
    out[r] = 10 * Math.log10(s / k + 1e-13);
  }
  return out;
}

/** The cut per row in dB around `t` (the artifact's `cutCurve`). */
export function cutCurve(q: Uint8Array, cols: number, rows: number, t: number, dur: number): Float64Array {
  const [c0, c1] = colsAt(t, dur, cols);
  const n = c1 - c0 + 1;
  const tmp = new Float64Array(rows);
  const out = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    let s = 0;
    const o = r * cols;
    for (let c = c0; c <= c1; c++) s += q[o + c]!;
    tmp[r] = s / n / 10;
  }
  for (let r = 0; r < rows; r++) {
    let s = 0;
    let k = 0;
    for (let d = -1; d <= 1; d++) {
      const i = r + d;
      if (i >= 0 && i < rows) {
        s += tmp[i]!;
        k++;
      }
    }
    out[r] = s / k;
  }
  return out;
}

/** The spectrum panel's scale fitted to the recording (the artifact's `fitDb`): its top 5 dB
 *  above the loudest, 40 to 70 dB deep. */
export function fitDb(sp: Uint8Array, cols: number, rows: number, dur: number): { hi: number; lo: number } {
  const vals: number[] = [];
  for (let i = 0; i < 24; i++) {
    const c = specCurve(sp, cols, rows, ((i + 0.5) / 24) * dur, dur);
    for (let r = 0; r < rows; r++) {
      const f = rowHz(r, rows);
      if (f > 1500 && f < 18000) vals.push(c[r]!);
    }
  }
  if (!vals.length) return { hi: -20, lo: -80 };
  vals.sort((a, b) => a - b);
  const hi = vals[Math.floor(vals.length * 0.995)]!;
  const lo = vals[Math.floor(vals.length * 0.04)]!;
  const top = Math.ceil((hi + 4) / 5) * 5;
  const span = Math.min(70, Math.max(40, Math.ceil((top - lo + 4) / 10) * 10));
  return { hi: top, lo: top - span };
}

/** A frequency in kHz for the display's small labels (the artifact's `hzK`). */
export const hzK = (f: number) => `${Math.round(f / (f >= 10_000 ? 1_000 : 100)) / (f >= 10_000 ? 1 : 10)} k`;

/** The mm:ss.s of a time (the artifact's `fmtT`). */
export function fmtT(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

export interface SpPaint {
  /** The input and output spectrum around the playhead, the cut there, by row; null before a render. */
  readonly input: Float64Array | null;
  readonly output: Float64Array | null;
  readonly cut: Float64Array | null;
  readonly rows: number;
  readonly db: { hi: number; lo: number };
  /** The out-of-date render, drawn faint (the artifact's `dim`). */
  readonly dim: boolean;
  readonly lo: number;
  readonly hi: number;
  readonly marks: readonly { readonly hz: number; readonly db: number }[];
  /** The playhead's time in the clip, s, for the caption, or null when there is no spectrum. */
  readonly t: number | null;
  /** The edge being dragged, the edge under the pointer, and the pointer's x when it is over the
   *  panels. */
  readonly drag: "lo" | "hi" | null;
  readonly near: "lo" | "hi" | null;
  readonly hover: number | null;
}

const TICKS: readonly [number, string][] = [[1000, "1k"], [2000, "2k"], [3000, "3k"], [4000, "4k"], [6000, "6k"], [8000, "8k"], [10000, "10k"], [12000, "12k"], [16000, "16k"], [20000, "20k"]];
const TICKS_S: readonly [number, string][] = [[1000, "1k"], [2000, "2k"], [5000, "5k"], [10000, "10k"], [20000, "20k"]];

function alpha(col: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(col.trim());
  if (!m) return col;
  const n = parseInt(m[1]!, 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

export function paintTamer(ps: Paint, d: SpPaint): SpLayout {
  const { g, w, h } = ps;
  const p = spLayout(w, h);
  const ink = ps.v("--md-text");
  const ink2 = ps.v("--md-text-2");
  const line = ps.v("--md-line");
  const s1 = ps.v("--md-surface-1");
  const c0 = ps.v("--md-orange");
  const c1 = ps.v("--md-blue");
  const mono = `11px ${ps.v("--md-mono")}`;
  const sans = `500 10.5px ${ps.v("--md-sans")}`;
  const cutY = (c: number) => p.y0c + p.hc * Math.min(1, Math.max(0, c / SP_CUTMAX));
  const dbY = (db: number) => p.y0s + p.hs * (1 - (db - d.db.lo) / (d.db.hi - d.db.lo));
  const ticks = w < 520 ? TICKS_S : TICKS;
  g.font = mono;
  g.textBaseline = "middle";
  // Panel frames and grid.
  g.strokeStyle = line;
  g.lineWidth = 1;
  for (const [y0, y1] of [[p.y0c, p.y1c], [p.y0s, p.y1s]] as const) g.strokeRect(p.x0 + 0.5, y0 + 0.5, p.w - 1, y1 - y0 - 1);
  g.strokeStyle = alpha(line, 0.7);
  g.beginPath();
  for (const [f] of ticks) {
    const x = Math.round(spX(f, p)) + 0.5;
    g.moveTo(x, p.y0c);
    g.lineTo(x, p.y1c);
    g.moveTo(x, p.y0s);
    g.lineTo(x, p.y1s);
  }
  for (const c of [3, 6, 9]) {
    const y = Math.round(cutY(c)) + 0.5;
    g.moveTo(p.x0, y);
    g.lineTo(p.x0 + p.w, y);
  }
  for (let db = Math.ceil(d.db.lo / 10) * 10; db < d.db.hi; db += 10) {
    const y = Math.round(dbY(db)) + 0.5;
    g.moveTo(p.x0, y);
    g.lineTo(p.x0 + p.w, y);
  }
  g.stroke();
  g.fillStyle = ink2;
  g.textAlign = "right";
  for (const c of [0, 6, 12]) g.fillText(c ? `${MINUS}${c}` : "0", p.x0 - 6, Math.min(p.y1c - 6, Math.max(p.y0c + 6, cutY(c))));
  for (let db = Math.ceil(d.db.lo / 10) * 10; db < d.db.hi; db += 10) g.fillText(String(db).replace("-", MINUS), p.x0 - 6, dbY(db));
  g.textAlign = "center";
  for (const [f, l] of ticks) g.fillText(l, spX(f, p), p.y1s + 13);
  g.font = sans;
  g.textAlign = "left";
  g.fillText("dB", 3, p.y0c + 6);
  g.fillText("dB", 3, p.y0s + 6);
  g.font = mono;
  const captions = () => {
    g.font = sans;
    g.fillStyle = ink2;
    g.textAlign = "left";
    g.fillText("Cut applied", p.x0 + 7, p.y1c - 9);
    g.fillText(d.t === null ? "Spectrum" : w < 520 ? `Spectrum at ${fmtT(d.t)}` : `Spectrum around ${fmtT(d.t)}, ±${SP_WIN} s`, p.x0 + 7, p.y0s + 10);
    g.font = mono;
  };
  const rows = d.rows;
  // The spectrum: the input grey, the output in the accent colour.
  const curve = (arr: Float64Array, col: string, lw: number, a: number) => {
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0s, p.w, p.hs);
    g.clip();
    g.beginPath();
    g.strokeStyle = col;
    g.globalAlpha = a;
    g.lineWidth = lw;
    g.lineJoin = "round";
    for (let r = 0; r < rows; r++) {
      const x = spX(rowHz(r, rows), p);
      const y = dbY(arr[r]!);
      if (r) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
    g.restore();
  };
  if (d.input) curve(d.input, ink2, 1.4, d.output ? 0.9 : 1);
  if (d.output) curve(d.output, c1, 2, d.dim ? 0.45 : 1);
  // The cut hangs from the 0 dB line.
  if (d.cut) {
    const cut = d.cut;
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0c, p.w, p.hc);
    g.clip();
    g.globalAlpha = d.dim ? 0.45 : 1;
    g.beginPath();
    g.moveTo(spX(rowHz(0, rows), p), p.y0c);
    for (let r = 0; r < rows; r++) g.lineTo(spX(rowHz(r, rows), p), cutY(cut[r]!));
    g.lineTo(spX(rowHz(rows - 1, rows), p), p.y0c);
    g.closePath();
    g.fillStyle = alpha(c0, 0.38);
    g.fill();
    g.beginPath();
    for (let r = 0; r < rows; r++) {
      const x = spX(rowHz(r, rows), p);
      const y = cutY(cut[r]!);
      if (r) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.strokeStyle = c0;
    g.lineWidth = 1.6;
    g.stroke();
    g.restore();
  }
  g.strokeStyle = ink2;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(p.x0, p.y0c + 0.5);
  g.lineTo(p.x0 + p.w, p.y0c + 0.5);
  g.stroke();
  // Outside the range nothing is touched.
  const xl = spX(d.lo, p);
  const xh = spX(d.hi, p);
  g.fillStyle = alpha(s1, 0.55);
  for (const [y0, y1] of [[p.y0c, p.y1c], [p.y0s, p.y1s]] as const) {
    g.fillRect(p.x0 + 1, y0 + 1, xl - p.x0 - 1, y1 - y0 - 2);
    g.fillRect(xh, y0 + 1, p.x0 + p.w - xh - 1, y1 - y0 - 2);
  }
  // The strongest resonances found, as dotted lines through both panels.
  if (d.cut && d.marks.length) {
    g.save();
    g.setLineDash([2, 3]);
    g.strokeStyle = c0;
    g.fillStyle = ink;
    g.lineWidth = 1;
    g.textAlign = "center";
    for (const mk of d.marks) {
      const x = Math.round(spX(mk.hz, p)) + 0.5;
      g.beginPath();
      g.moveTo(x, p.y0c - 3);
      g.lineTo(x, p.y1s);
      g.stroke();
    }
    g.setLineDash([]);
    for (const mk of d.marks) {
      const x = spX(mk.hz, p);
      g.fillText(w < 520 ? hzK(mk.hz).replace(" ", "") : hzK(mk.hz), Math.min(p.x0 + p.w - 14, Math.max(p.x0 + 14, x)), p.y0c - 9);
    }
    g.restore();
  }
  // The range's edges with grips.
  const gy = (p.y1c + p.y0s) / 2;
  g.save();
  g.strokeStyle = ink;
  g.lineWidth = 1;
  g.setLineDash([4, 3]);
  g.beginPath();
  for (const x of [xl, xh]) {
    const xx = Math.round(x) + 0.5;
    g.moveTo(xx, p.y0c);
    g.lineTo(xx, p.y1s);
  }
  g.stroke();
  g.restore();
  for (const [x, k] of [[xl, "lo"], [xh, "hi"]] as const) {
    g.fillStyle = ink;
    g.beginPath();
    g.roundRect(x - 5, gy - 11, 10, 22, 5);
    g.fill();
    g.strokeStyle = s1;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x - 1.5, gy - 5);
    g.lineTo(x - 1.5, gy + 5);
    g.moveTo(x + 1.5, gy - 5);
    g.lineTo(x + 1.5, gy + 5);
    g.stroke();
    if (d.drag === k || d.near === k) {
      g.strokeStyle = c1;
      g.lineWidth = 2;
      g.beginPath();
      g.roundRect(x - 6.5, gy - 12.5, 13, 25, 6.5);
      g.stroke();
    }
    g.fillStyle = ink;
    g.font = mono;
    const lt = hzK(k === "lo" ? d.lo : d.hi);
    const left = k === "lo" || x + 9 + g.measureText(lt).width > w - 3;
    g.textAlign = left ? "right" : "left";
    g.fillText(lt, left ? x - 9 : x + 9, gy);
  }
  // The pointer.
  if (d.hover !== null && d.drag === null) {
    const x = Math.round(d.hover) + 0.5;
    g.strokeStyle = alpha(ink, 0.35);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, p.y0c);
    g.lineTo(x, p.y1s);
    g.stroke();
  }
  captions();
  return p;
}
