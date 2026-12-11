// The Noise editor's spectrogram, after the owner's spectrogram noise editor artifact
// (reference/demos/spectrogram-noise-editor.html: its `G`, `paintImg`, `drawBase`, `drawOver`,
// `drawStrip`, `colDb` and `autoRange`). The plot leaves 46 px on the left for the pitch labels and
// 24 px on top for the time ruler; pitch is on a log axis. A picture is drawn between Floor and
// Ceiling in the heat map (the artifact's magma, from the heat tokens), cropped to what is in view
// (the window zooms, which the artifact's fixed 19 s demo never needed). Over it go the dimming
// outside the treat areas, the areas with their tags, the selected area's handles, the pointer's
// crosshair and the playhead; beside it the spectrum at the playhead with its rows on the same
// pitches. Colours are read from the CSS variables on every redraw. Display only.
import { clamp, rgba, type Paint } from "./chorusPaint.ts";

/** The artifact's margins: pitch labels on the left, the time ruler on top. */
export const NZ_G = { LP: 46, TP: 24, BP: 6, RP: 8 } as const;
/** The lowest pitch shown and drawn, Hz (the artifact's FMIN). */
export const NZ_FMIN = 20;
/** The artifact's top, 22 kHz, or the rate's Nyquist frequency when that is lower. */
export const nzFmax = (rate: number) => Math.min(22_000, rate / 2);
/** The artifact's smallest area: 50 ms and a quarter of an octave. */
export const NZ_MINT_S = 0.05;
export const NZ_MINO = 0.25;
const MINUS = "−";

/** Where the plot sits in a canvas of `w × h` CSS pixels. */
export interface NzPlot {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
}
export const nzPlot = (w: number, h: number): NzPlot => ({ x0: NZ_G.LP, y0: NZ_G.TP, w: Math.max(1, w - NZ_G.LP - NZ_G.RP), h: Math.max(1, h - NZ_G.TP - NZ_G.BP) });

/** What is in view: window samples `t0` to `t1`, pitch `f0` to `f1` Hz. */
export interface NzView {
  readonly t0: number;
  readonly t1: number;
  readonly f0: number;
  readonly f1: number;
}
export const nzX = (t: number, v: NzView, p: NzPlot) => p.x0 + ((t - v.t0) / (v.t1 - v.t0)) * p.w;
export const nzY = (f: number, v: NzView, p: NzPlot) => p.y0 + p.h * (1 - Math.log(f / v.f0) / Math.log(v.f1 / v.f0));
/** The time and pitch at a point, held to the plot (the artifact's `tAt` and `fAt`). */
export const nzT = (x: number, v: NzView, p: NzPlot) => v.t0 + clamp((x - p.x0) / p.w, 0, 1) * (v.t1 - v.t0);
export const nzF = (y: number, v: NzView, p: NzPlot) => v.f0 * Math.exp(clamp(1 - (y - p.y0) / p.h, 0, 1) * Math.log(v.f1 / v.f0));

/** One picture in the window's time: `cols × rows` bytes, row 0 lowest, `fmin` to `fmax` on a log
 *  axis, −120 to 0 dB as 0 to 255, over window samples `from` to `to`. The output and what was
 *  taken out are null before the first render (the spectrogram alone). */
export interface NzPic {
  readonly from: number;
  readonly to: number;
  readonly cols: number;
  readonly rows: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly x: Uint8Array;
  readonly y: Uint8Array | null;
  readonly r: Uint8Array | null;
}
/** Which picture is shown: the input, the output, or what was taken out (the artifact's
 *  `curSpec`: what you hear is what you see). */
export type NzShown = "x" | "y" | "r";
export const shownOf = (p: NzPic, k: NzShown): Uint8Array => (k === "y" ? p.y : k === "r" ? p.r : null) ?? p.x;

/** The artifact's magma stops: the nine heat tokens sit at these places. */
const HEAT_AT = [0, 0.13, 0.26, 0.39, 0.52, 0.65, 0.78, 0.9, 1] as const;
const HEAT_FALLBACK = ["#100510", "#1C1044", "#4F127B", "#812581", "#B5367A", "#E55064", "#FB8761", "#FEC287", "#FCFDBF"] as const;

function rgbOf(hex: string, or: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()) ?? /^#?([0-9a-f]{6})$/i.exec(or)!;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The heat map as 256 colours (the artifact's LUT), from the heat tokens. */
export function heatLut(css: (name: string) => string): { lut: Uint8ClampedArray; key: string } {
  const cols = HEAT_AT.map((_, i) => rgbOf(css(`--md-heat-${i}`), HEAT_FALLBACK[i]!));
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < HEAT_AT.length - 2 && t > HEAT_AT[k + 1]!) k++;
    const a = cols[k]!;
    const b = cols[k + 1]!;
    const u = (t - HEAT_AT[k]!) / (HEAT_AT[k + 1]! - HEAT_AT[k]!);
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = a[c]! + (b[c]! - a[c]!) * u;
  }
  return { lut, key: cols.flat().join(",") };
}

/** A picture's bytes as an image between `floor` and `ceil` dB (the artifact's `paintImg`), the
 *  lowest row at the bottom. Kept for the bytes it was made from until the range or colours move. */
const IMAGES = new WeakMap<Uint8Array, { key: string; img: HTMLCanvasElement }>();
export function pictureImage(sp: Uint8Array, cols: number, rows: number, heat: { lut: Uint8ClampedArray; key: string }, floor: number, ceil: number): HTMLCanvasElement | null {
  const key = `${cols}x${rows}|${floor}|${ceil}|${heat.key}`;
  const hit = IMAGES.get(sp);
  if (hit && hit.key === key) return hit.img;
  if (cols < 1 || rows < 1 || sp.length < cols * rows) return null;
  const img = document.createElement("canvas");
  img.width = cols;
  img.height = rows;
  const g = img.getContext("2d");
  if (!g) return null;
  const id = g.createImageData(cols, rows);
  const d = id.data;
  const sc = 255 / Math.max(1, ceil - floor);
  const map = new Uint8Array(256);
  for (let b = 0; b < 256; b++) map[b] = clamp(Math.round((-120 + (b / 255) * 120 - floor) * sc), 0, 255);
  const lut = heat.lut;
  for (let r = 0; r < rows; r++) {
    const yy = rows - 1 - r;
    for (let c = 0; c < cols; c++) {
      const v = map[sp[r * cols + c]!]! * 3;
      const o = (yy * cols + c) * 4;
      d[o] = lut[v]!;
      d[o + 1] = lut[v + 1]!;
      d[o + 2] = lut[v + 2]!;
      d[o + 3] = 255;
    }
  }
  g.putImageData(id, 0, 0);
  IMAGES.set(sp, { key, img });
  return img;
}

/** The display range fitted to the pictures (the artifact's `autoRange`): the quietest 4 % and the
 *  loudest 0.2 % of the cells, 4 dB below and 3 dB above, at least 24 dB apart. */
export function autoRange(pics: readonly Uint8Array[]): { floor: number; ceil: number } | null {
  const h = new Float64Array(256);
  let tot = 0;
  for (const sp of pics) {
    for (let i = 0; i < sp.length; i++) h[sp[i]!]!++;
    tot += sp.length;
  }
  if (tot === 0) return null;
  let a = 0;
  let lo = 0;
  let hi = 255;
  for (let b = 0; b < 256; b++) {
    a += h[b]!;
    if (a >= tot * 0.04) {
      lo = b;
      break;
    }
  }
  a = 0;
  for (let b = 0; b < 256; b++) {
    a += h[b]!;
    if (a >= tot * 0.998) {
      hi = b;
      break;
    }
  }
  const db = (b: number) => -120 + (b / 255) * 120;
  let f = clamp(Math.round(db(lo) - 4), -120, -61);
  const c = clamp(Math.round(db(hi) + 3), -59, 0);
  if (c - f < 24) f = Math.max(-120, c - 24);
  return { floor: f, ceil: c };
}

/** The power of a picture byte (0 to 255 over −120 to 0 dB). */
const POW = new Float64Array(256);
for (let b = 0; b < 256; b++) POW[b] = Math.pow(10, (-120 + (b / 255) * 120) / 10);

/** The level per row over columns `c0` to `c1`, dB (the artifact's `colDb`). */
export function colDb(sp: Uint8Array, cols: number, rows: number, c0: number, c1: number, out: Float32Array): Float32Array {
  for (let r = 0; r < rows; r++) {
    let s = 0;
    for (let c = c0; c <= c1; c++) s += POW[sp[r * cols + c]!]!;
    out[r] = 10 * Math.log10(s / (c1 - c0 + 1));
  }
  return out;
}

/** The picture under window sample `t`, and its column. */
export function columnAt(pics: readonly NzPic[], t: number): { pic: NzPic; c: number } | null {
  for (const pic of pics) {
    // A picture's end belongs to it (its last column), as the artifact clamps the playhead.
    if (t < pic.from || t > pic.to || pic.to <= pic.from) continue;
    return { pic, c: clamp(Math.floor(((t - pic.from) / (pic.to - pic.from)) * pic.cols), 0, pic.cols - 1) };
  }
  return null;
}

/** A row's middle pitch in a picture. */
export const rowHz = (r: number, rows: number, fmin: number, fmax: number) => fmin * Math.pow(fmax / fmin, (r + 0.5) / rows);

/** The pitch labels (the artifact's FTICKS while the whole pitch range is in view; finer when the
 *  pitch is zoomed, as fine as stays legible). */
const ARTIFACT_TICKS = [50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000] as const;
const decades = (m: readonly number[]) => [10, 100, 1_000, 10_000].flatMap((d) => m.map((k) => Math.round(k * d * 1_000) / 1_000));
const LOG_SETS = [[...ARTIFACT_TICKS], decades([1, 2, 5]), decades([1, 1.5, 2, 3, 5, 7]), decades([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8])];
const LIN_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000] as const;
export const hzTick = (f: number) => (f >= 1_000 ? `${Math.round(f / 10) / 100}k` : String(Math.round(f)));
/** The pitches labelled: the artifact's nine while the whole range is in view; zoomed, the most
 *  that stay 18 px apart, on round values (1, 2 and 5 per decade and between, or even steps
 *  across a narrow view). */
export function freqTicks(v: NzView, p: NzPlot, whole: boolean): number[] {
  const inView = (set: readonly number[]) => set.filter((f) => f > v.f0 && f < v.f1);
  if (whole) return inView(ARTIFACT_TICKS);
  const legible = (seen: readonly number[]) => {
    for (let i = 1; i < seen.length; i++) if (nzY(seen[i - 1]!, v, p) - nzY(seen[i]!, v, p) < 18) return false;
    return seen.length >= 2;
  };
  let best = inView(ARTIFACT_TICKS);
  const sets: number[][] = LOG_SETS.map(inView);
  for (const s of LIN_STEPS) {
    const n = Math.floor(v.f1 / s) - Math.ceil(v.f0 / s) + 1;
    if (n > 60) continue;
    sets.push(inView(Array.from({ length: Math.max(0, n) }, (_, i) => (Math.ceil(v.f0 / s) + i) * s)));
  }
  for (const seen of sets) if (seen.length > best.length && legible(seen)) best = seen;
  return best;
}

const TSTEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1_800, 3_600] as const;
/** The time ruler's marks in seconds from `origin` (the artifact's: about one every 62 px, or 42
 *  when narrow, at the artifact's 1, 2, 5, 10, 15, 30 and 60 s, finer when zoomed). */
export function timeTicks(v: NzView, p: NzPlot, origin: number, rate: number): { x: number; label: string | null }[] {
  const nar = p.w < 420;
  const want = Math.max(3, Math.floor(p.w / (nar ? 42 : 62)));
  const s0 = (v.t0 - origin) / rate;
  const s1 = (v.t1 - origin) / rate;
  const step = TSTEPS.find((s) => (s1 - s0) / s <= want) ?? 3_600;
  const dec = step < 1 ? Math.min(3, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
  const out: { x: number; label: string | null }[] = [];
  for (let k = Math.ceil(s0 / step - 1e-9); k * step <= s1 + 0.01 * step; k++) {
    const t = k * step;
    const text = t.toFixed(dec);
    out.push({ x: Math.round(nzX(origin + t * rate, v, p)) + 0.5, label: t < s1 - step * 0.45 ? (nar ? text : `${text} s`) : null });
  }
  return out;
}

/** The base layer (the artifact's `drawBase`): the picture shown, the pitch grid and its labels,
 *  and the time ruler. */
export interface NzBase {
  readonly v: NzView;
  readonly pics: readonly NzPic[];
  readonly shown: NzShown;
  readonly floor: number;
  readonly ceil: number;
  /** The window sample at 0 s on the ruler, and the rate. */
  readonly origin: number;
  readonly rate: number;
  /** The whole pitch range is in view. */
  readonly wholePitch: boolean;
  /** What to say while there is no picture. */
  readonly empty: string;
}
export function paintBase(ps: Paint, d: NzBase): void {
  const { g, w, h } = ps;
  const css = ps.v;
  const p = nzPlot(w, h);
  const v = d.v;
  g.fillStyle = css("--md-surface-2");
  g.fillRect(0, 0, w, h);
  const heat = heatLut(css);
  let drew = false;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  for (const pic of d.pics) {
    const a = Math.max(v.t0, pic.from);
    const b = Math.min(v.t1, pic.to);
    const fl = Math.max(v.f0, pic.fmin);
    const fh = Math.min(v.f1, pic.fmax);
    if (b <= a || fh <= fl) continue;
    const img = pictureImage(shownOf(pic, d.shown), pic.cols, pic.rows, heat, d.floor, d.ceil);
    if (!img) continue;
    const span = pic.to - pic.from;
    const lr = Math.log(pic.fmax / pic.fmin);
    const sx = ((a - pic.from) / span) * pic.cols;
    const sw = ((b - a) / span) * pic.cols;
    const sy = pic.rows * (1 - Math.log(fh / pic.fmin) / lr);
    const sh = pic.rows * (1 - Math.log(fl / pic.fmin) / lr) - sy;
    const dx = nzX(a, v, p);
    const dy = nzY(fh, v, p);
    g.drawImage(img, sx, sy, sw, sh, dx, dy, nzX(b, v, p) - dx, nzY(fl, v, p) - dy);
    drew = true;
  }
  const ink2 = css("--md-text-2");
  if (!drew) {
    g.fillStyle = ink2;
    g.font = `11px ${css("--md-sans")}`;
    g.textAlign = "center";
    g.fillText(d.empty, p.x0 + p.w / 2, p.y0 + p.h / 2);
  }
  g.font = `11px ${css("--md-mono")}`;
  g.textAlign = "right";
  g.textBaseline = "middle";
  const grid = rgba(css("--md-text"), 0.13);
  for (const f of freqTicks(v, p, d.wholePitch)) {
    const y = Math.round(nzY(f, v, p)) + 0.5;
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(p.x0, y);
    g.lineTo(p.x0 + p.w, y);
    g.stroke();
    g.fillStyle = ink2;
    g.fillText(hzTick(f), p.x0 - 6, y);
  }
  g.textBaseline = "alphabetic";
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText("Hz", 4, p.y0 - 8);
  g.textAlign = "center";
  g.strokeStyle = css("--md-line");
  for (const k of timeTicks(v, p, d.origin, d.rate)) {
    g.beginPath();
    g.moveTo(k.x, p.y0 - 5);
    g.lineTo(k.x, p.y0);
    g.stroke();
    if (k.label !== null) g.fillText(k.label, clamp(k.x, p.x0 + 10, w - 14), p.y0 - 10);
  }
  g.textAlign = "left";
}

/** An area on the plot, with its tag (N1, T1). */
export interface NzArea {
  readonly kind: "noise" | "treat";
  readonly from: number;
  readonly to: number;
  readonly low: number;
  readonly high: number;
  readonly name: string;
}
export const rectOf = (a: Pick<NzArea, "from" | "to" | "low" | "high">, v: NzView, p: NzPlot) => {
  const x = nzX(a.from, v, p);
  const y = nzY(a.high, v, p);
  return { x, y, w: nzX(a.to, v, p) - x, h: nzY(a.low, v, p) - y };
};
/** The eight handles of a rectangle, corners and middles (the artifact's `handlePts`). */
export const handlePts = (r: { x: number; y: number; w: number; h: number }): [number, number][] => [
  [r.x, r.y], [r.x + r.w / 2, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h / 2], [r.x + r.w, r.y + r.h / 2], [r.x, r.y + r.h], [r.x + r.w / 2, r.y + r.h], [r.x + r.w, r.y + r.h],
];
export const HANDLE_NAMES = ["tl", "t", "tr", "l", "r", "bl", "b", "br"] as const;
/** The handle or edge of an area under a point (the artifact's `handleAt`): handles within 7 px,
 *  edges within 5 px; "" when neither. */
export function handleAt(a: Pick<NzArea, "from" | "to" | "low" | "high">, x: number, y: number, v: NzView, p: NzPlot): string {
  const r = rectOf(a, v, p);
  const pts = handlePts(r);
  for (let i = 0; i < 8; i++) if (Math.abs(x - pts[i]![0]) <= 7 && Math.abs(y - pts[i]![1]) <= 7) return HANDLE_NAMES[i]!;
  const e = 5;
  const inX = x >= r.x - e && x <= r.x + r.w + e;
  const inY = y >= r.y - e && y <= r.y + r.h + e;
  let s = "";
  if (inX && Math.abs(y - r.y) <= e) s += "t";
  else if (inX && Math.abs(y - (r.y + r.h)) <= e) s += "b";
  if (inY && Math.abs(x - r.x) <= e) s += "l";
  else if (inY && Math.abs(x - (r.x + r.w)) <= e) s += "r";
  return s;
}
export const insideArea = (a: Pick<NzArea, "from" | "to" | "low" | "high">, x: number, y: number, v: NzView, p: NzPlot) => {
  const r = rectOf(a, v, p);
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
};
export const HANDLE_CURSOR: Record<string, string> = { tl: "nwse-resize", br: "nwse-resize", tr: "nesw-resize", bl: "nesw-resize", t: "ns-resize", b: "ns-resize", l: "ew-resize", r: "ew-resize" };

/** The overlay (the artifact's `drawOver`): outside the treat areas dimmed, the areas, the area
 *  being drawn, the selected area's handles, the pointer's crosshair and the playhead. */
export interface NzOver {
  readonly v: NzView;
  readonly areas: readonly NzArea[];
  readonly sel: number | null;
  readonly pend: { readonly x0: number; readonly y0: number; readonly x: number; readonly y: number; readonly kind: "noise" | "treat" } | null;
  readonly hov: { readonly x: number; readonly y: number } | null;
  /** The playhead in window samples. */
  readonly ph: number;
}
export function paintOver(ps: Paint, d: NzOver): void {
  const { g, w, h } = ps;
  const css = ps.v;
  const p = nzPlot(w, h);
  const v = d.v;
  const nz = css("--md-cyan") || "#4CC9F0";
  const ap = css("--md-amber");
  const ink = css("--md-text");
  const bg = css("--md-bg");
  // Outside the treat areas nothing changes: dim it. (Cleared where any treat area lies, so two
  // that overlap stay clear where they meet.)
  const treats = d.areas.filter((a) => a.kind === "treat");
  if (treats.length) {
    g.fillStyle = rgba(bg, 0.5);
    g.fillRect(p.x0, p.y0, p.w, p.h);
    for (const a of treats) {
      const r = rectOf(a, v, p);
      const x0 = Math.max(p.x0, r.x);
      const y0 = Math.max(p.y0, r.y);
      const x1 = Math.min(p.x0 + p.w, r.x + r.w);
      const y1 = Math.min(p.y0 + p.h, r.y + r.h);
      if (x1 > x0 && y1 > y0) g.clearRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  g.save();
  g.beginPath();
  g.rect(p.x0, p.y0, p.w, p.h);
  g.clip();
  g.font = `600 11px ${css("--md-sans")}`;
  d.areas.forEach((a, i) => {
    const r = rectOf(a, v, p);
    const n = a.kind === "noise";
    const col = n ? nz : ap;
    g.fillStyle = rgba(col, n ? 0.12 : 0.1);
    g.fillRect(r.x, r.y, r.w, r.h);
    g.lineWidth = i === d.sel ? 2.5 : 1.5;
    g.strokeStyle = col;
    g.setLineDash(n ? [6, 4] : []);
    g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    g.setLineDash([]);
    const tw = g.measureText(a.name).width + 10;
    const lx = Math.min(Math.max(r.x, p.x0), p.x0 + p.w - tw);
    const ly = Math.max(r.y, p.y0);
    g.fillStyle = col;
    g.fillRect(lx, ly, tw, 16);
    g.fillStyle = bg;
    g.textBaseline = "middle";
    g.fillText(a.name, lx + 5, ly + 8.5);
    g.textBaseline = "alphabetic";
  });
  if (d.pend) {
    const q = d.pend;
    const col = q.kind === "noise" ? nz : ap;
    const x = Math.min(q.x0, q.x);
    const y = Math.min(q.y0, q.y);
    const ww = Math.abs(q.x - q.x0);
    const hh = Math.abs(q.y - q.y0);
    g.fillStyle = rgba(col, 0.14);
    g.fillRect(x, y, ww, hh);
    g.setLineDash([5, 4]);
    g.lineWidth = 1.5;
    g.strokeStyle = col;
    g.strokeRect(x + 0.5, y + 0.5, ww, hh);
    g.setLineDash([]);
  }
  g.restore();
  const s = d.sel !== null ? d.areas[d.sel] : undefined;
  if (s) {
    const r = rectOf(s, v, p);
    g.fillStyle = s.kind === "noise" ? nz : ap;
    g.strokeStyle = bg;
    g.lineWidth = 1;
    for (const [hx, hy] of handlePts(r)) {
      g.beginPath();
      g.rect(hx - 4.5, hy - 4.5, 9, 9);
      g.fill();
      g.stroke();
    }
  }
  if (d.hov && !d.pend) {
    g.strokeStyle = rgba(ink, 0.55);
    g.lineWidth = 1;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(d.hov.x + 0.5, p.y0);
    g.lineTo(d.hov.x + 0.5, p.y0 + p.h);
    g.moveTo(p.x0, d.hov.y + 0.5);
    g.lineTo(p.x0 + p.w, d.hov.y + 0.5);
    g.stroke();
    g.setLineDash([]);
  }
  if (d.ph >= v.t0 && d.ph <= v.t1) {
    const x = Math.round(nzX(d.ph, v, p)) + 0.5;
    g.strokeStyle = ink;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, p.y0);
    g.lineTo(x, p.y0 + p.h);
    g.stroke();
    g.fillStyle = ink;
    g.beginPath();
    g.moveTo(x - 5, p.y0 - 1);
    g.lineTo(x + 5, p.y0 - 1);
    g.lineTo(x, p.y0 + 6);
    g.closePath();
    g.fill();
  }
}

/** The spectrum strip (the artifact's `drawStrip`): at the playhead, over five columns, the
 *  original filled, the picture shown as a line, and the noise model: solid where it was
 *  measured, dotted where it was carried on from the measured pitches. Its rows sit on the
 *  spectrogram's pitches. */
export interface NzStrip {
  readonly v: NzView;
  readonly floor: number;
  readonly ceil: number;
  readonly at: { readonly pic: NzPic; readonly c: number } | null;
  readonly shown: NzShown;
  readonly model: { readonly val: Float32Array; readonly meas: Uint8Array; readonly cover: Uint8Array; readonly fmin: number; readonly fmax: number } | null;
}
const bufA = { a: new Float32Array(0) };
const bufB = { a: new Float32Array(0) };
const need = (b: { a: Float32Array }, n: number) => (b.a.length >= n ? b.a : (b.a = new Float32Array(n)));
export function paintStrip(ps: Paint, d: NzStrip): void {
  const { g, w, h } = ps;
  const css = ps.v;
  const p = nzPlot(w + NZ_G.LP - 6, h);
  const x0 = 6;
  const pw = w - 6 - 8;
  const v = d.v;
  const ax = (db: number) => x0 + clamp((db - d.floor) / (d.ceil - d.floor), 0, 1) * pw;
  const ink2 = css("--md-text-2");
  g.font = `11px ${css("--md-mono")}`;
  g.fillStyle = ink2;
  g.strokeStyle = css("--md-line");
  g.lineWidth = 1;
  g.textAlign = "center";
  for (let db = Math.ceil(d.floor / 20) * 20; db <= d.ceil; db += 20) {
    const x = Math.round(ax(db)) + 0.5;
    g.beginPath();
    g.moveTo(x, p.y0);
    g.lineTo(x, p.y0 + p.h);
    g.stroke();
    g.fillText(String(db).replace("-", MINUS), clamp(x, 14, w - 14), p.y0 - 8);
  }
  g.textAlign = "left";
  const at = d.at;
  if (!at) return;
  const pic = at.pic;
  const c0 = Math.max(0, at.c - 2);
  const c1 = Math.min(pic.cols - 1, at.c + 2);
  const rows = pic.rows;
  const yOf = (r: number, n: number, fmin: number, fmax: number) => {
    const f = rowHz(r, n, fmin, fmax);
    return f < v.f0 || f > v.f1 ? null : nzY(f, v, p);
  };
  const line = (vals: Float32Array, n: number, fmin: number, fmax: number, keep?: (r: number) => boolean) => {
    g.beginPath();
    let on = false;
    for (let r = 0; r < n; r++) {
      const y = yOf(r, n, fmin, fmax);
      if (y === null || (keep && !keep(r))) {
        on = false;
        continue;
      }
      const x = ax(vals[r]!);
      if (on) g.lineTo(x, y);
      else g.moveTo(x, y);
      on = true;
    }
    g.stroke();
  };
  // The original.
  const a = colDb(pic.x, pic.cols, rows, c0, c1, need(bufA, rows));
  let first: number | null = null;
  let last: number | null = null;
  g.beginPath();
  for (let r = 0; r < rows; r++) {
    const y = yOf(r, rows, pic.fmin, pic.fmax);
    if (y === null) continue;
    const x = ax(a[r]!);
    if (first === null) {
      g.moveTo(x, y);
      first = y;
    } else g.lineTo(x, y);
    last = y;
  }
  if (first !== null && last !== null) {
    g.lineTo(x0, last);
    g.lineTo(x0, first);
    g.closePath();
    g.fillStyle = rgba(ink2, 0.16);
    g.fill();
  }
  g.strokeStyle = ink2;
  g.lineWidth = 1;
  line(a, rows, pic.fmin, pic.fmax);
  // The one being shown.
  const cs = shownOf(pic, d.shown);
  if (cs !== pic.x) {
    const b = colDb(cs, pic.cols, rows, c0, c1, need(bufB, rows));
    g.strokeStyle = d.shown === "r" ? css("--md-pink") : css("--md-teal");
    g.lineWidth = 1.6;
    line(b, rows, pic.fmin, pic.fmax);
  }
  // The noise model: solid where measured, dotted where it was extended from measured pitches.
  const m = d.model;
  if (m) {
    const n = m.val.length;
    g.strokeStyle = css("--md-blue");
    g.lineWidth = 1.6;
    for (const dotted of [false, true]) {
      g.setLineDash(dotted ? [2, 3] : []);
      line(m.val, n, m.fmin, m.fmax, (r) => m.cover[r]! !== 0 && (dotted ? m.meas[r] === 0 : m.meas[r] !== 0));
    }
    g.setLineDash([]);
  }
}

/** The colour bar (the artifact's `paintBar`). */
export function paintHeatBar(ps: Paint): void {
  const { g, w, h } = ps;
  const { lut } = heatLut(ps.v);
  for (let x = 0; x < w; x++) {
    const k = Math.round((x / Math.max(1, w - 1)) * 255) * 3;
    g.fillStyle = `rgb(${lut[k]},${lut[k + 1]},${lut[k + 2]})`;
    g.fillRect(x, 0, 1.5, h);
  }
}

/** The overview of the whole span, shown while zoomed: the input picture faint, the areas as
 *  marks (noise samples along the top, treat areas along the bottom) and the part in view. */
export interface NzOverview {
  readonly from: number;
  readonly to: number;
  readonly pics: readonly NzPic[];
  readonly floor: number;
  readonly ceil: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly areas: readonly NzArea[];
  readonly v: NzView;
}
export function paintOverview(ps: Paint, d: NzOverview): void {
  const { g, w, h } = ps;
  const css = ps.v;
  g.fillStyle = css("--md-surface-2");
  g.fillRect(0, 0, w, h);
  const heat = heatLut(css);
  const ox = (t: number) => ((t - d.from) / (d.to - d.from)) * w;
  g.globalAlpha = 0.7;
  g.imageSmoothingEnabled = true;
  for (const pic of d.pics) {
    const img = pictureImage(pic.x, pic.cols, pic.rows, heat, d.floor, d.ceil);
    if (!img) continue;
    const lr = Math.log(pic.fmax / pic.fmin);
    const sy = pic.rows * (1 - Math.log(Math.min(d.fmax, pic.fmax) / pic.fmin) / lr);
    const sh = pic.rows * (1 - Math.log(Math.max(d.fmin, pic.fmin) / pic.fmin) / lr) - sy;
    g.drawImage(img, 0, sy, pic.cols, sh, ox(pic.from), 0, ox(pic.to) - ox(pic.from), h);
  }
  g.globalAlpha = 1;
  for (const a of d.areas) {
    g.fillStyle = a.kind === "noise" ? css("--md-cyan") || "#4CC9F0" : css("--md-amber");
    g.fillRect(ox(a.from), a.kind === "noise" ? 0 : h - 4, Math.max(2, ox(a.to) - ox(a.from)), 4);
  }
  g.strokeStyle = css("--md-text");
  g.lineWidth = 1.5;
  g.strokeRect(ox(d.v.t0) + 0.75, 0.75, Math.max(3, ox(d.v.t1) - ox(d.v.t0) - 1.5), h - 1.5);
}
