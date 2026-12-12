// The Maximizer window's graphs, after the owner's Maximizer artifact (reference/demos/maximizer.html:
// its geo1, geo2, handles1, handles2, drawHandle, handleLabel, strip, drawLoud, drawPeaks,
// drawStrip and hitOf). The loudness graph: input level across, output level up, the Lift and
// Squeeze zones, where the song spends its time along both axes, unity and the push line, what Lift
// adds and Squeeze takes away, the curve, the playhead's point and the handles. The peaks graph:
// the soft limiter's curve on true peaks, its reduction, the ceiling and the knee. The strip: the
// loudness in and out over the song, and the gain each stage applied. Display only, in JS doubles
// (the display exception to the engine's rule 4). Colours are read from the CSS variables on every
// redraw (the artifact's COLS): its surface is our first surface, its ink our first text colour,
// its stage colours our teal (Lift), orange (Squeeze) and pink (Limit).
import type { MaxLoudness } from "@md/project";
import { rgba, type Paint } from "./chorusPaint.ts";
import { maxCurveAt, maxDensA, maxHistAt, maxHistOf, maxLimRed, maxSgn, type MaxHist, type MaxShown } from "./max.ts";

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** The artifact's axes: the loudness graph from −60 to 0 LUFS both ways; the peaks graph from −30
 *  to +18 dBTP across and −30 to +3 dBTP up; the push ring's place on the input axis. */
export const MAX_LV_MIN = -60;
export const MAX_LV_MAX = 0;
export const MAX_PXMIN = -30;
export const MAX_PXMAX = 18;
export const MAX_PYMIN = -30;
export const MAX_PYMAX = 3;
export const MAX_PUSH_X = -54;

/** The stage colours (the artifact's CL: Lift its --c2, Squeeze its --c0, Limit its --c3). */
export const MAX_COLOURS = { lift: "--md-teal", sq: "--md-orange", lim: "--md-pink" } as const;

/** The loudness graph's frame (the artifact's G1 and geo1): a square, one decibel `u` pixels. */
export interface MaxG1 {
  readonly L: number;
  readonly R: number;
  readonly T: number;
  readonly B: number;
  readonly u: number;
  readonly size: number;
  readonly w: number;
  readonly h: number;
}
export function maxGeo1(w: number, h: number): MaxG1 {
  const L = 48, R = 16, T = 14, B = 36;
  const u = Math.max(2, Math.min(w - L - R, h - T - B) / (MAX_LV_MAX - MAX_LV_MIN));
  return { L, R, T, B, u, size: u * (MAX_LV_MAX - MAX_LV_MIN), w, h };
}
/** The peaks graph's frame (the artifact's G2 and geo2): a decibel is as wide as it is tall. */
export interface MaxG2 {
  readonly L: number;
  readonly R: number;
  readonly T: number;
  readonly B: number;
  readonly u: number;
  readonly pw: number;
  readonly ph: number;
  readonly w: number;
  readonly h: number;
}
export function maxGeo2(w: number, h: number): MaxG2 {
  const L = 48, R = 16, T = 14, B = 36;
  const u = Math.max(2, Math.min((w - L - R) / (MAX_PXMAX - MAX_PXMIN), (h - T - B) / (MAX_PYMAX - MAX_PYMIN)));
  return { L, R, T, B, u, pw: u * (MAX_PXMAX - MAX_PXMIN), ph: u * (MAX_PYMAX - MAX_PYMIN), w, h };
}
export const g1x = (G: MaxG1, l: number) => G.L + (l - MAX_LV_MIN) * G.u;
export const g1y = (G: MaxG1, l: number) => G.T + (MAX_LV_MAX - l) * G.u;
export const g1lx = (G: MaxG1, x: number) => MAX_LV_MIN + (x - G.L) / G.u;
export const g1ly = (G: MaxG1, y: number) => MAX_LV_MAX - (y - G.T) / G.u;
export const g2x = (G: MaxG2, p: number) => G.L + (p - MAX_PXMIN) * G.u;
export const g2y = (G: MaxG2, p: number) => G.T + (MAX_PYMAX - p) * G.u;
export const g2lx = (G: MaxG2, x: number) => MAX_PXMIN + (x - G.L) / G.u;
export const g2ly = (G: MaxG2, y: number) => MAX_PYMAX - (y - G.T) / G.u;
export const inG1 = (G: MaxG1, x: number, y: number) => x >= G.L && x <= G.L + G.size && y >= G.T && y <= G.T + G.size;
export const inG2 = (G: MaxG2, x: number, y: number) => x >= G.L && x <= G.L + G.pw && y >= G.T && y <= G.T + G.ph;

/** A handle on a graph (the artifact's handles1 and handles2). */
export type MaxHandleId = "lthr" | "lamt" | "lfloor" | "sthr" | "samt" | "push" | "ceil" | "soft";
export interface MaxHandle {
  readonly id: MaxHandleId;
  /** Where it sits, in the graph's own decibels. */
  readonly x: number;
  readonly y: number;
  readonly k: "node" | "ring" | "diamond";
  readonly c: (typeof MAX_COLOURS)[keyof typeof MAX_COLOURS];
  readonly name: string;
  readonly lab?: string;
}
/** The push in front of the limiter that the loudness graph adds (the artifact's outOf). */
export const maxPushOf = (set: MaxLoudness, v: MaxShown) => (set.limit.on ? v.push : 0);
export function maxHandles1(set: MaxLoudness, v: MaxShown): MaxHandle[] {
  const l = set.lift;
  const q = set.squeeze;
  const pu = maxPushOf(set, v);
  const y = (x: number) => maxCurveAt(x, set) + pu;
  const hs: MaxHandle[] = [];
  if (l.on) {
    hs.push({ id: "lthr", x: l.thr, y: y(l.thr), k: "node", lab: "L", c: MAX_COLOURS.lift, name: "Lift threshold" });
    hs.push({ id: "lamt", x: l.thr - 10, y: y(l.thr - 10), k: "ring", c: MAX_COLOURS.lift, name: "Lift amount" });
    hs.push({ id: "lfloor", x: l.floor, y: y(l.floor), k: "diamond", c: MAX_COLOURS.lift, name: "Lift floor", lab: "floor" });
  }
  if (q.on) {
    hs.push({ id: "sthr", x: q.thr, y: y(q.thr), k: "node", lab: "S", c: MAX_COLOURS.sq, name: "Squeeze threshold" });
    hs.push({ id: "samt", x: q.thr + 10, y: y(q.thr + 10), k: "ring", c: MAX_COLOURS.sq, name: "Squeeze amount" });
  }
  if (set.limit.on) {
    const target = set.limit.mode === "target";
    hs.push({ id: "push", x: MAX_PUSH_X, y: MAX_PUSH_X + pu, k: "ring", c: MAX_COLOURS.lim, name: target ? "Target loudness" : "Push", lab: `${target ? "target " : "push "}${maxSgn(pu, 1)} dB` });
  }
  return hs;
}
export function maxHandles2(set: MaxLoudness): MaxHandle[] {
  if (!set.limit.on) return [];
  const C = set.limit.ceil;
  const K = 10 * set.limit.soft;
  return [
    { id: "ceil", x: MAX_PXMAX - 5, y: C, k: "ring", c: MAX_COLOURS.lim, name: "Ceiling", lab: "ceiling" },
    { id: "soft", x: C + K / 2, y: C, k: "ring", c: MAX_COLOURS.lim, name: "Softness", lab: "knee" },
  ];
}
export const maxPx1 = (G: MaxG1, h: MaxHandle): readonly [number, number] => [g1x(G, h.x), g1y(G, clamp(h.y, MAX_LV_MIN, MAX_LV_MAX))];
export const maxPx2 = (G: MaxG2, h: MaxHandle): readonly [number, number] => [g2x(G, h.x), g2y(G, h.y)];
/** The handle under the pointer, within 14 px; the last drawn wins a tie (the artifact's hitOf). */
export function maxHit(hs: readonly MaxHandle[], pos: (h: MaxHandle) => readonly [number, number], x: number, y: number): MaxHandle | null {
  let best: MaxHandle | null = null;
  let bd = 14;
  for (let i = hs.length - 1; i >= 0; i--) {
    const [px, py] = pos(hs[i]!);
    const d = Math.hypot(x - px, y - py);
    if (d <= bd) {
      bd = d;
      best = hs[i]!;
    }
  }
  return best;
}

interface Cols {
  readonly ink: string;
  readonly ink2: string;
  readonly line: string;
  readonly surface: string;
  readonly lift: string;
  readonly sq: string;
  readonly lim: string;
}
const colsOf = (ps: Paint): Cols => ({
  ink: ps.v("--md-text"),
  ink2: ps.v("--md-text-2"),
  line: ps.v("--md-line"),
  surface: ps.v("--md-surface-1"),
  lift: ps.v(MAX_COLOURS.lift),
  sq: ps.v(MAX_COLOURS.sq),
  lim: ps.v(MAX_COLOURS.lim),
});
const mono = (ps: Paint, weight = "") => `${weight}11px ${ps.v("--md-mono") || "monospace"}`;
const minus = (t: number) => String(t).replace("-", "−");

function drawHandle(g: CanvasRenderingContext2D, ps: Paint, C: Cols, h: MaxHandle, [x, y]: readonly [number, number], sel: boolean): void {
  const col = ps.v(h.c);
  g.save();
  if (h.k === "node") {
    g.fillStyle = col;
    g.strokeStyle = sel ? C.ink : C.surface;
    g.lineWidth = sel ? 2.5 : 1.5;
    g.beginPath();
    g.arc(x, y, 10, 0, 7);
    g.fill();
    g.stroke();
    g.fillStyle = C.surface;
    g.font = `600 10px ${ps.v("--md-mono") || "monospace"}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(h.lab ?? "", x, y + 0.5);
  } else if (h.k === "diamond") {
    g.fillStyle = C.surface;
    g.strokeStyle = sel ? C.ink : col;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x, y - 7);
    g.lineTo(x + 7, y);
    g.lineTo(x, y + 7);
    g.lineTo(x - 7, y);
    g.closePath();
    g.fill();
    g.stroke();
  } else {
    g.fillStyle = C.surface;
    g.strokeStyle = sel ? C.ink : col;
    g.lineWidth = sel ? 3 : 2.4;
    g.beginPath();
    g.arc(x, y, 7, 0, 7);
    g.fill();
    g.stroke();
    g.fillStyle = col;
    g.beginPath();
    g.arc(x, y, 2.2, 0, 7);
    g.fill();
  }
  g.restore();
}
function handleLabel(g: CanvasRenderingContext2D, ps: Paint, C: Cols, h: MaxHandle, [x, y]: readonly [number, number], side: number, below: boolean): void {
  if (!h.lab || h.k === "node") return;
  g.font = mono(ps);
  g.fillStyle = C.ink2;
  g.textBaseline = "middle";
  g.textAlign = side > 0 ? "left" : "right";
  if (below) g.fillText(h.lab, x + side * 6, y + 13);
  else g.fillText(h.lab, x + side * 12, y);
}

/** A soft density along an axis: one gradient, no dots (the artifact's strip). */
function densStrip(g: CanvasRenderingContext2D, hist: MaxHist, horiz: boolean, x0: number, y0: number, len: number, thick: number, toVal: (i: number) => number, col: string): void {
  for (let i = 0; i < len; i++) {
    const a = maxDensA(maxHistAt(hist, toVal(i + 0.5)));
    if (a < 0.01) continue;
    g.fillStyle = rgba(col, a);
    if (horiz) g.fillRect(x0 + i, y0, 1, thick);
    else g.fillRect(x0, y0 + i, thick, 1);
  }
}

/** The playhead's point on a graph: dashed lines to the axes, a ring and a dot. */
function operatingPoint(g: CanvasRenderingContext2D, C: Cols, xx: number, yy: number, xEnd: number, yEnd: number): void {
  g.strokeStyle = rgba(C.ink, 0.5);
  g.lineWidth = 1;
  g.setLineDash([2, 3]);
  g.beginPath();
  g.moveTo(xx + 0.5, yy);
  g.lineTo(xx + 0.5, yEnd);
  g.moveTo(xx, yy + 0.5);
  g.lineTo(xEnd, yy + 0.5);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = C.surface;
  g.strokeStyle = C.ink;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(xx, yy, 5, 0, 7);
  g.fill();
  g.stroke();
  g.fillStyle = C.ink;
  g.beginPath();
  g.arc(xx, yy, 1.8, 0, 7);
  g.fill();
}

/** A curve drawn on a soft halo (the artifact's two strokes). */
function haloStroke(g: CanvasRenderingContext2D, C: Cols): void {
  g.strokeStyle = C.surface;
  g.globalAlpha = 0.85;
  g.lineWidth = 5.4;
  g.lineJoin = "round";
  g.stroke();
  g.globalAlpha = 1;
  g.strokeStyle = C.ink;
  g.lineWidth = 2.6;
  g.stroke();
}

export interface MaxLoudScene {
  readonly G: MaxG1;
  readonly set: MaxLoudness;
  /** What to draw (the artifact's viewOf), or null before the first render's analysis. */
  readonly v: MaxShown | null;
  /** What the plot says until then. */
  readonly boot: string;
  readonly sel: MaxHandleId | null;
  /** The pointer's x on the plot, for the crosshair (null when it is away or dragging). */
  readonly hoverX: number | null;
  /** The playhead's place in the song, 0 to 1 (null before a render). */
  readonly at: number | null;
}

/** The loudness graph (the artifact's drawLoud). */
export function paintMaxLoud(ps: Paint, s: MaxLoudScene): void {
  const { g } = ps;
  const G = s.G;
  const C = colsOf(ps);
  g.font = mono(ps);
  g.textBaseline = "middle";
  const sz = G.size;
  const x0 = G.L;
  const y0 = G.T;
  g.fillStyle = C.surface;
  g.fillRect(x0, y0, sz, sz);
  const v = s.v;
  if (!v) {
    g.fillStyle = C.ink2;
    g.textAlign = "center";
    g.fillText(s.boot, x0 + sz / 2, y0 + sz / 2);
    return;
  }
  const set = s.set;
  const l = set.lift;
  const q = set.squeeze;
  const pu = maxPushOf(set, v);
  g.save();
  g.beginPath();
  g.rect(x0, y0, sz, sz);
  g.clip();
  // The zones.
  if (l.on) {
    g.fillStyle = rgba(C.lift, 0.07);
    g.fillRect(x0, y0, g1x(G, l.thr) - x0, sz);
  }
  if (q.on) {
    g.fillStyle = rgba(C.sq, 0.07);
    g.fillRect(g1x(G, q.thr), y0, x0 + sz - g1x(G, q.thr), sz);
  }
  // The grid.
  for (let t = MAX_LV_MIN; t <= MAX_LV_MAX; t += 10) {
    const x = g1x(G, t);
    const y = g1y(G, t);
    g.strokeStyle = rgba(C.line, 0.75);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + 0.5, y0);
    g.lineTo(x + 0.5, y0 + sz);
    g.moveTo(x0, y + 0.5);
    g.lineTo(x0 + sz, y + 0.5);
    g.stroke();
  }
  // Where the song spends its time: the input along the bottom, the output along the right.
  const hin = maxHistOf(v.p.lev, MAX_LV_MIN, MAX_LV_MAX, 0.5, 1.2);
  const hout = maxHistOf(v.outLev, MAX_LV_MIN, MAX_LV_MAX, 0.5, 1.2);
  densStrip(g, hin, true, x0, y0 + sz - 11, Math.round(sz), 11, (i) => g1lx(G, x0 + i), C.ink);
  densStrip(g, hout, false, x0 + sz - 11, y0, Math.round(sz), 11, (i) => g1ly(G, y0 + i), C.ink);
  // The lines: unity, and unity plus the push.
  g.setLineDash([2, 4]);
  g.strokeStyle = rgba(C.ink2, 0.55);
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(g1x(G, MAX_LV_MIN), g1y(G, MAX_LV_MIN));
  g.lineTo(g1x(G, MAX_LV_MAX), g1y(G, MAX_LV_MAX));
  g.stroke();
  g.setLineDash([]);
  if (set.limit.on && Math.abs(pu) > 0.05) {
    g.setLineDash([6, 4]);
    g.strokeStyle = rgba(C.ink2, 0.85);
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(g1x(G, MAX_LV_MIN), g1y(G, MAX_LV_MIN + pu));
    g.lineTo(g1x(G, MAX_LV_MAX), g1y(G, MAX_LV_MAX + pu));
    g.stroke();
    g.setLineDash([]);
  }
  // What Lift adds and Squeeze takes away: the gap between the curve and the push line.
  for (let px = 0; px < sz; px++) {
    const x = g1lx(G, x0 + px + 0.5);
    const dgap = maxCurveAt(x, set) - x;
    if (Math.abs(dgap) < 0.05) continue;
    const ya = g1y(G, clamp(x + pu + dgap, MAX_LV_MIN, MAX_LV_MAX));
    const yb = g1y(G, clamp(x + pu, MAX_LV_MIN, MAX_LV_MAX));
    g.fillStyle = rgba(dgap > 0 ? C.lift : C.sq, 0.3);
    g.fillRect(x0 + px, Math.min(ya, yb), 1, Math.abs(ya - yb));
  }
  // The curve.
  g.beginPath();
  for (let px = 0; px <= sz; px += 2) {
    const x = g1lx(G, x0 + px);
    const y = g1y(G, clamp(maxCurveAt(x, set) + pu, MAX_LV_MIN - 6, MAX_LV_MAX + 6));
    if (px) g.lineTo(x0 + px, y);
    else g.moveTo(x0 + px, y);
  }
  haloStroke(g, C);
  // The zones' names.
  g.font = `600 10px ${ps.v("--md-sans") || "sans-serif"}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = C.ink2;
  const ly = y0 + sz - 24;
  const lab = (a: number, b: number, t: string) => {
    const xa = g1x(G, Math.max(a, MAX_LV_MIN));
    const xb = g1x(G, Math.min(b, MAX_LV_MAX));
    if (xb - xa > 46) g.fillText(t, (xa + xb) / 2, ly);
  };
  lab(MAX_LV_MIN, l.on ? l.thr : MAX_LV_MIN, l.on ? "LIFT" : "");
  lab(l.on ? l.thr : MAX_LV_MIN, q.on ? q.thr : MAX_LV_MAX, "UNTOUCHED");
  lab(q.on ? q.thr : MAX_LV_MAX, MAX_LV_MAX, q.on ? "SQUEEZE" : "");
  // The point at the playhead.
  if (s.at !== null && v.p.lev.length) {
    const k = Math.min(v.p.lev.length - 1, Math.max(0, Math.floor(s.at * v.p.lev.length)));
    const oi = v.p.lev[k]!;
    const oo = v.outLev[k] ?? -200;
    if (oi > MAX_LV_MIN && oo > MAX_LV_MIN) operatingPoint(g, C, g1x(G, clamp(oi, MAX_LV_MIN, MAX_LV_MAX)), g1y(G, clamp(oo, MAX_LV_MIN, MAX_LV_MAX)), x0 + sz, y0 + sz);
  }
  // The crosshair on the input axis under the pointer.
  if (s.hoverX !== null) {
    g.strokeStyle = rgba(C.ink, 0.3);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(s.hoverX + 0.5, y0);
    g.lineTo(s.hoverX + 0.5, y0 + sz);
    g.stroke();
  }
  g.restore();
  // The axes.
  g.font = mono(ps);
  g.fillStyle = C.ink2;
  g.textBaseline = "middle";
  g.textAlign = "right";
  for (let t = MAX_LV_MIN; t <= MAX_LV_MAX; t += 10) g.fillText(minus(t), x0 - 6, g1y(G, t));
  g.textAlign = "center";
  for (let t = MAX_LV_MIN; t <= MAX_LV_MAX; t += 10) {
    if (G.u < 4 && t % 20) continue;
    g.fillText(minus(t), g1x(G, t), y0 + sz + 13);
  }
  g.fillText("input level, LUFS", x0 + sz / 2, y0 + sz + 29);
  g.save();
  g.translate(11, y0 + sz / 2);
  g.rotate(-Math.PI / 2);
  g.fillText("output level, LUFS", 0, 0);
  g.restore();
  // "unity" under the line, left of −14 LUFS as the artifact puts it; when a handle sits on it
  // there (the S node at the starting settings), right of it instead.
  const hs = maxHandles1(set, v);
  const ux = g1x(G, -14);
  const uy = g1y(G, -14) + 11;
  const uw = g.measureText("unity").width;
  const covered = (a: number, b: number) => hs.some((h) => {
    const [px, py] = maxPx1(G, h);
    return px + 8 > a && px - 8 < b && Math.abs(py - uy) < 14;
  });
  const flip = covered(ux - uw - 2, ux + 2) && !covered(ux + 4, ux + uw + 8);
  g.textAlign = flip ? "left" : "right";
  g.fillText("unity", flip ? ux + 6 : ux, uy);
  // The handles.
  for (const h of hs) {
    const pos = maxPx1(G, h);
    drawHandle(g, ps, C, h, pos, s.sel === h.id);
    handleLabel(g, ps, C, h, pos, h.id === "lfloor" ? -1 : 1, false);
  }
  // The amount rings read their amount, above them.
  g.font = mono(ps);
  g.fillStyle = C.ink2;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const la = hs.find((h) => h.id === "lamt");
  if (la) {
    const [x, y] = maxPx1(G, la);
    g.fillText(`${Math.round(l.amt * 100)}%`, x - 4, y - 14);
  }
  const sa = hs.find((h) => h.id === "samt");
  if (sa) {
    const [x, y] = maxPx1(G, sa);
    g.fillText(`${Math.round(q.amt * 100)}%`, x + 4, y - 14);
  }
}

export interface MaxPeaksScene {
  readonly G: MaxG2;
  readonly set: MaxLoudness;
  readonly v: MaxShown | null;
  readonly sel: MaxHandleId | null;
  readonly hoverX: number | null;
  readonly at: number | null;
}

/** The peaks graph (the artifact's drawPeaks). */
export function paintMaxPeaks(ps: Paint, s: MaxPeaksScene): void {
  const { g } = ps;
  const G = s.G;
  const C = colsOf(ps);
  const lim = s.set.limit;
  const pw = G.pw;
  const ph = G.ph;
  const x0 = G.L;
  const y0 = G.T;
  g.font = mono(ps);
  g.textBaseline = "middle";
  g.fillStyle = C.surface;
  g.fillRect(x0, y0, pw, ph);
  const v = s.v;
  if (!v) return;
  const Cc = lim.ceil;
  const K = 10 * lim.soft;
  g.save();
  g.beginPath();
  g.rect(x0, y0, pw, ph);
  g.clip();
  for (let t = MAX_PXMIN; t <= MAX_PXMAX; t += 6) {
    const x = g2x(G, t);
    g.strokeStyle = rgba(C.line, 0.75);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + 0.5, y0);
    g.lineTo(x + 0.5, y0 + ph);
    g.stroke();
  }
  for (let t = MAX_PYMIN; t <= MAX_PYMAX; t += 6) {
    const y = g2y(G, t);
    g.strokeStyle = rgba(C.line, 0.75);
    g.beginPath();
    g.moveTo(x0, y + 0.5);
    g.lineTo(x0 + pw, y + 0.5);
    g.stroke();
  }
  g.strokeStyle = rgba(C.ink2, 0.45);
  g.beginPath();
  g.moveTo(x0, g2y(G, 0) + 0.5);
  g.lineTo(x0 + pw, g2y(G, 0) + 0.5);
  g.stroke();
  const pin = v.pkIn;
  const pout = v.pkOut ?? Float32Array.from(pin, (a) => (lim.on ? a - maxLimRed(a, Cc, K) : a));
  densStrip(g, maxHistOf(pin, MAX_PXMIN, MAX_PXMAX, 0.5, 0.9), true, x0, y0 + ph - 10, Math.round(pw), 10, (i) => g2lx(G, x0 + i), C.ink);
  densStrip(g, maxHistOf(pout, MAX_PYMIN, MAX_PYMAX, 0.5, 0.9), false, x0 + pw - 10, y0, Math.round(ph), 10, (i) => g2ly(G, y0 + i), C.ink);
  g.setLineDash([2, 4]);
  g.strokeStyle = rgba(C.ink2, 0.55);
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(g2x(G, MAX_PYMIN), g2y(G, MAX_PYMIN));
  g.lineTo(g2x(G, MAX_PYMAX), g2y(G, MAX_PYMAX));
  g.stroke();
  g.setLineDash([]);
  if (lim.on) {
    for (let px = 0; px < pw; px++) {
      const p = g2lx(G, x0 + px + 0.5);
      const red = maxLimRed(p, Cc, K);
      if (red < 0.02) continue;
      g.fillStyle = rgba(C.lim, 0.3);
      const ya = g2y(G, Math.min(p, MAX_PYMAX));
      const yb = g2y(G, Math.min(p - red, MAX_PYMAX));
      g.fillRect(x0 + px, Math.min(ya, yb), 1, Math.abs(ya - yb));
    }
    g.setLineDash([6, 4]);
    g.strokeStyle = rgba(C.ink2, 0.85);
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x0, g2y(G, Cc));
    g.lineTo(x0 + pw, g2y(G, Cc));
    g.stroke();
    g.setLineDash([]);
  }
  g.beginPath();
  for (let px = 0; px <= pw; px += 2) {
    const p = g2lx(G, x0 + px);
    const o = lim.on ? p - maxLimRed(p, Cc, K) : p;
    const y = g2y(G, clamp(o, MAX_PYMIN - 3, MAX_PYMAX + 3));
    if (px) g.lineTo(x0 + px, y);
    else g.moveTo(x0 + px, y);
  }
  haloStroke(g, C);
  if (s.at !== null && pin.length) {
    const k = Math.min(pin.length - 1, Math.max(0, Math.floor(s.at * pin.length)));
    const pi = pin[k]!;
    const po = pout[k]!;
    if (pi > MAX_PXMIN && po > MAX_PYMIN) operatingPoint(g, C, g2x(G, clamp(pi, MAX_PXMIN, MAX_PXMAX)), g2y(G, clamp(po, MAX_PYMIN, MAX_PYMAX)), x0 + pw, y0 + ph);
  }
  if (s.hoverX !== null) {
    g.strokeStyle = rgba(C.ink, 0.3);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(s.hoverX + 0.5, y0);
    g.lineTo(s.hoverX + 0.5, y0 + ph);
    g.stroke();
  }
  g.restore();
  g.fillStyle = C.ink2;
  g.textAlign = "right";
  for (let t = MAX_PYMIN; t <= MAX_PYMAX; t += 6) g.fillText(minus(t), x0 - 6, g2y(G, t));
  g.textAlign = "center";
  for (let t = MAX_PXMIN; t <= MAX_PXMAX; t += 6) {
    if (G.w < 420 && (t - MAX_PXMIN) % 12) continue;
    g.fillText(minus(t), g2x(G, t), y0 + ph + 13);
  }
  g.fillText("peak into the limiter, dBTP", x0 + pw / 2, y0 + ph + 29);
  g.save();
  g.translate(11, y0 + ph / 2);
  g.rotate(-Math.PI / 2);
  g.fillText("peak out, dBTP", 0, 0);
  g.restore();
  if (!lim.on) {
    g.textAlign = "center";
    g.fillStyle = C.ink2;
    g.font = `600 11px ${ps.v("--md-sans") || "sans-serif"}`;
    g.fillText("LIMITER OFF", x0 + pw / 2, y0 + ph / 2 - 30);
    g.font = mono(ps);
  }
  for (const h of maxHandles2(s.set)) {
    const pos = maxPx2(G, h);
    drawHandle(g, ps, C, h, pos, s.sel === h.id);
    if (h.id === "ceil") {
      g.font = mono(ps);
      g.fillStyle = C.ink2;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("ceiling", pos[0], pos[1] - 13);
    } else handleLabel(g, ps, C, h, pos, 1, true);
  }
}

/** The strip's frame (the artifact's STRIP): the plot's left and right margins, the right one 4 px
 *  wider than the artifact's so the legend's "Squeeze" clears the strip's edge. */
export const MAX_STRIP = { L: 44, R: 80 } as const;

export interface MaxStripScene {
  readonly set: MaxLoudness;
  readonly v: MaxShown | null;
  readonly boot: string;
  /** The song's length in seconds (0 before a render) and the playhead in it. */
  readonly dur: number;
  readonly pos: number | null;
  /** What the limiter's lane waits for, when the render does not belong to the settings. */
  readonly later?: string;
}

/** The strip (the artifact's drawStrip): loudness in (dashed) and out over the song above; the
 *  gain of each stage below, Lift above the line, Squeeze and the limiter under it; the legend at
 *  the right names every line and colour; the playhead. The song is longer than the artifact's
 *  loop, so its seconds step up from 4 s to keep their labels apart, and its last frame does not
 *  wrap round to the first. */
export function paintMaxStrip(ps: Paint, s: MaxStripScene): void {
  const { g, w, h } = ps;
  const C = colsOf(ps);
  const set = s.set;
  const v = s.v;
  g.font = mono(ps);
  g.textBaseline = "middle";
  if (!v) {
    g.fillStyle = C.ink2;
    g.textAlign = "left";
    g.fillText(s.boot, 12, h / 2);
    return;
  }
  const L = MAX_STRIP.L;
  const pw = w - L - MAX_STRIP.R;
  const T = 8;
  const gap = 22;
  const laneA = Math.round((h - T - 22 - gap) * 0.5);
  const y1 = T;
  const y2 = T + laneA + gap;
  const laneB = h - 22 - y2;
  const x = (t: number) => L + pw * t;
  const lin = v.p.lev;
  const lout = v.outLev;
  const nf = lin.length;
  let lo = 1e9;
  let hi = -1e9;
  for (let k = 0; k < nf; k++) {
    const a = lin[k]!;
    const b = lout[k]!;
    if (a > -70) {
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
    if (b > -70) {
      lo = Math.min(lo, b);
      hi = Math.max(hi, b);
    }
  }
  // A silent song has no level to frame: the loudness graph's span stands in.
  if (lo > hi) {
    lo = MAX_LV_MIN;
    hi = MAX_LV_MAX;
  }
  lo = Math.floor((lo - 2) / 10) * 10;
  hi = Math.ceil((hi + 2) / 10) * 10;
  if (hi - lo < 20) lo = hi - 20;
  const yA = (l: number) => y1 + ((hi - l) / (hi - lo)) * laneA;
  g.strokeStyle = C.line;
  g.lineWidth = 1;
  g.fillStyle = C.ink2;
  g.textAlign = "right";
  const tk = (hi - lo) / 10 > 4 ? 20 : 10;
  for (let t = lo; t <= hi; t += 10) {
    g.beginPath();
    g.moveTo(L, yA(t) + 0.5);
    g.lineTo(L + pw, yA(t) + 0.5);
    g.stroke();
    if ((t - lo) % tk === 0) g.fillText(minus(t), L - 6, yA(t));
  }
  // The gain lane: Lift above the line, Squeeze and Limit below.
  const gl = v.p.gl;
  const gs = v.p.gs;
  const glim = v.glim;
  let A = 6;
  for (let k = 0; k < nf; k++) A = Math.max(A, gl[k]!, -gs[k]! - (glim ? (glim[k] ?? 0) : 0));
  A = Math.ceil(A / 3) * 3;
  const yB = (val: number) => y2 + laneB / 2 - (val / A) * (laneB / 2);
  for (const t of [-A, 0, A]) {
    g.strokeStyle = t === 0 ? rgba(C.ink2, 0.6) : C.line;
    g.beginPath();
    g.moveTo(L, yB(t) + 0.5);
    g.lineTo(L + pw, yB(t) + 0.5);
    g.stroke();
    g.fillStyle = C.ink2;
    g.textAlign = "right";
    g.fillText(`${t > 0 ? "+" : t < 0 ? "−" : ""}${Math.abs(t)}`, L - 6, yB(t));
  }
  if (s.dur > 0) {
    const step = [4, 5, 10, 15, 20, 30, 60, 120, 300, 600].find((k) => (pw * k) / s.dur >= 44) ?? 600;
    g.textAlign = "center";
    g.fillStyle = C.ink2;
    for (let t = 0; t <= s.dur; t += step) g.fillText(t < 60 ? `${t}s` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`, x(t / s.dur), h - 6);
  }
  const area = (arr: Float32Array, col: string) => {
    g.beginPath();
    g.moveTo(x(0), yB(0));
    for (let k = 0; k < nf; k++) g.lineTo(x(k / nf), yB(arr[k]!));
    g.lineTo(x(1), yB(0));
    g.closePath();
    g.fillStyle = rgba(col, 0.55);
    g.fill();
  };
  if (set.lift.on) area(gl, C.lift);
  if (set.squeeze.on) area(gs, C.sq);
  if (glim && set.limit.on && nf) {
    g.beginPath();
    g.moveTo(x(0), yB(gs[0]!));
    for (let k = 0; k < nf; k++) g.lineTo(x(k / nf), yB(gs[k]! + (glim[k] ?? 0)));
    for (let k = nf - 1; k >= 0; k--) g.lineTo(x(k / nf), yB(gs[k]!));
    g.closePath();
    g.fillStyle = rgba(C.lim, 0.6);
    g.fill();
    // Its outer edge dotted where it works, so it is told from Squeeze's area by more than colour.
    g.strokeStyle = C.lim;
    g.lineWidth = 1.5;
    g.setLineDash([2, 2]);
    g.beginPath();
    let pen = false;
    for (let k = 0; k < nf; k++) {
      const on = (glim[k] ?? 0) < -0.05;
      const yy = yB(gs[k]! + (glim[k] ?? 0));
      if (on && pen) g.lineTo(x(k / nf), yy);
      else if (on) g.moveTo(x(k / nf), yy);
      pen = on;
    }
    g.stroke();
    g.setLineDash([]);
  }
  const line = (arr: Float32Array, col: string, wd: number, dash: number[]) => {
    g.beginPath();
    for (let k = 0; k <= nf; k++) {
      const yy = yA(clamp(arr[Math.min(k, nf - 1)]!, lo, hi));
      if (k) g.lineTo(x(k / nf), yy);
      else g.moveTo(x(0), yy);
    }
    g.strokeStyle = col;
    g.lineWidth = wd;
    g.setLineDash(dash);
    g.stroke();
    g.setLineDash([]);
  };
  if (nf) {
    line(lin, C.ink2, 1.6, [4, 3]);
    line(lout, C.ink, 2.2, []);
  }
  // The legend.
  g.textAlign = "left";
  const lx = L + pw + 10;
  let ly = y1 + 5;
  const leg = (t: string, col: string, dash: number[]) => {
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.setLineDash(dash);
    g.beginPath();
    g.moveTo(lx, ly);
    g.lineTo(lx + 14, ly);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = C.ink;
    g.fillText(t, lx + 19, ly);
    ly += 14;
  };
  g.fillStyle = C.ink2;
  g.fillText("LUFS", lx, ly - 2);
  ly += 15;
  leg("in", C.ink2, [4, 3]);
  leg("out", C.ink, []);
  ly = y2 + 6;
  g.fillStyle = C.ink2;
  g.fillText("gain, dB", lx, ly);
  ly += 15;
  const sw = (t: string, col: string, on: boolean, dots = false) => {
    g.fillStyle = on ? rgba(col, 0.7) : rgba(C.ink2, 0.25);
    g.fillRect(lx, ly - 5, 14, 10);
    if (dots && on) {
      g.strokeStyle = col;
      g.lineWidth = 1.5;
      g.setLineDash([2, 2]);
      g.beginPath();
      g.moveTo(lx, ly + 5.25);
      g.lineTo(lx + 14, ly + 5.25);
      g.stroke();
      g.setLineDash([]);
    }
    g.fillStyle = on ? C.ink : C.ink2;
    g.fillText(t, lx + 19, ly);
    ly += 14;
  };
  sw("Lift", C.lift, set.lift.on);
  sw("Squeeze", C.sq, set.squeeze.on);
  sw("Limit", C.lim, set.limit.on, true);
  if (!v.res) {
    g.textAlign = "right";
    g.fillStyle = C.ink2;
    g.fillText(s.later ?? "limiter shown when the render lands", L + pw - 4, y2 + laneB - 8);
  }
  if (s.pos !== null && s.dur > 0) {
    g.strokeStyle = C.ink;
    g.lineWidth = 1.5;
    const px = x(clamp(s.pos / s.dur, 0, 1));
    g.beginPath();
    g.moveTo(px, y1);
    g.lineTo(px, y2 + laneB);
    g.stroke();
  }
}
