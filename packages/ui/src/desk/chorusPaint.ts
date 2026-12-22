// Chorus's window painters, after the owner's Quad Chorus artifact (reference/demos/quad-chorus.html:
// its uiTimeline, drawDbl, drawCho, drawChr, drawLes, drawPad and drawTerr, with their geometry).
// Display only: each reads its colours from the CSS variables on every redraw and draws what the
// settings say and what the engine reported; nothing here is heard.
import type { ChorusQuadClipStats } from "@md/graph";
import type { ChorusNode, ChorusQuad, ChorusSeg } from "@md/project";

export interface Paint {
  readonly g: CanvasRenderingContext2D;
  readonly w: number;
  readonly h: number;
  v(name: string): string;
}

/** The modules in the artifact's order, with its names and colours (its --c0 to --c3 are these
 *  tokens' values). */
export const CQ_NAMES = ["Doubler", "Choir", "Chorus", "Leslie"] as const;
export const CQ_COLOURS = ["--md-orange", "--md-blue", "--md-teal", "--md-pink"] as const;
/** The artifact's own short names for the modules (its ENG ids), where a word would not fit. */
export const CQ_SHORT = ["Dbl", "Cho", "Chr", "Les"] as const;
export const SPEED_NAMES = ["Stop", "Slow", "Fast"] as const;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** A token's colour at an opacity (the artifact's `rgba`). */
export function rgba(hex: string, a: number): string {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return hex;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const mono = (p: Paint) => `11px ${p.v("--md-mono")}`;
const sans = (p: Paint) => `500 11px ${p.v("--md-sans")}`;
const sgn = (v: number, d: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);

/** The timeline's geometry, in CSS pixels of its 206 px canvas (the artifact's 256 px, made
 *  shorter so the window shows whole, owner's list, 2026-12-21): the source
 *  waveform, four level lanes, the Leslie's speed lane and the time axis, behind a 54 px gutter. */
export const TL = { gl: 54, gr: 8, wy: 6, wh: 36, ly: 46, lh: 25, lg: 3, sy: 159, sh: 24, ay: 187, h: 206 } as const;
export const laneTop = (i: number) => TL.ly + i * (TL.lh + TL.lg);
export const dbY = (i: number, db: number) => laneTop(i) + 3 + ((6 - clamp(db, -24, 6)) / 30) * (TL.lh - 6);
export const yDb = (i: number, y: number) => clamp(6 - ((y - laneTop(i) - 3) / (TL.lh - 6)) * 30, -24, 6);
export const tX = (w: number, u: number) => TL.gl + u * (w - TL.gl - TL.gr);
export const tU = (w: number, x: number) => clamp((x - TL.gl) / (w - TL.gl - TL.gr), 0, 1);
export const RPS_MAX = 7;
/** The shortest delay the Chorus module reads, ms (the render's floor). */
export const SWEEP_FLOOR_MS = 1.2;

/** The artifact's `pchipN`: the monotone curve through a lane's nodes, as the engine reads it. */
export function pchipN(xs: readonly number[], ys: readonly number[]): (x: number) => number {
  const n = xs.length;
  if (n === 1) return () => ys[0]!;
  const h: number[] = [];
  const d: number[] = [];
  const m: number[] = new Array<number>(n).fill(0);
  for (let i = 0; i < n - 1; i++) {
    h[i] = Math.max(1e-9, xs[i + 1]! - xs[i]!);
    d[i] = (ys[i + 1]! - ys[i]!) / h[i]!;
  }
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1]! * d[i]! <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      m[i] = (w1 + w2) / (w1 / d[i - 1]! + w2 / d[i]!);
    }
  }
  return (x) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]!) i++;
    const t = (x - xs[i]!) / h[i]!;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i]! + (t3 - 2 * t2 + t) * h[i]! * m[i]! + (-2 * t3 + 3 * t2) * ys[i + 1]! + (t3 - t2) * h[i]! * m[i + 1]!;
  };
}

/** The artifact's `pchip` over evenly spaced values from 0 to 1 (the territory's nodes). */
export function pchip(y: readonly number[]): (u: number) => number {
  const n = y.length;
  const d: number[] = [];
  const m: number[] = new Array<number>(n).fill(0);
  for (let i = 0; i < n - 1; i++) d[i] = y[i + 1]! - y[i]!;
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : 2 / (1 / d[i - 1]! + 1 / d[i]!);
  return (u) => {
    const x = clamp(u, 0, 1) * (n - 1);
    const i = Math.min(n - 2, Math.floor(x));
    const t = x - i;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y[i]! + (t3 - 2 * t2 + t) * m[i]! + (-2 * t3 + 3 * t2) * y[i + 1]! + (t3 - t2) * m[i + 1]!;
  };
}

/** The territory's cumulative shares at each node (the artifact's `cumNodes`, its order fixed at
 *  Doubler, Choir, Chorus, Leslie): three rising boundaries. */
export function cumNodes(freq: ChorusQuad["freq"]): number[][] {
  const c: number[][] = [[], [], []];
  for (let j = 0; j < freq.length; j++) {
    let a = 0;
    for (let k = 0; k < 3; k++) {
      a += freq[j]![k]!;
      c[k]![j] = a;
    }
  }
  return c;
}

/** The node's shares after one boundary moves to `v` between its neighbours (the artifact's
 *  territory drag), rounded to thousandths and summing to 1. */
export function moveBoundary(freq: ChorusQuad["freq"], k: number, j: number, v: number): ChorusQuad["freq"] {
  const cum = cumNodes(freq);
  const col = [cum[0]![j]!, cum[1]![j]!, cum[2]![j]!];
  const lo = k > 0 ? col[k - 1]! : 0;
  const hi = k < 2 ? col[k + 1]! : 1;
  col[k] = Math.round(clamp(v, lo, hi) * 1000) / 1000;
  const a = Math.round(col[0]! * 1000) / 1000;
  const b = Math.round((col[1]! - col[0]!) * 1000) / 1000;
  const c = Math.round((col[2]! - col[1]!) * 1000) / 1000;
  const d = Math.round((1 - a - b - c) * 1000) / 1000;
  return freq.map((n, i) => (i === j ? ([a, b, c, Math.max(0, d)] as const) : n));
}

/** The Blend's weights (the artifact's `weights` before solo, mute and trim): each corner's share
 *  of the puck, squared to a power. */
export function blendShares(bal: ChorusQuad["bal"]): number[] {
  const { x, y } = bal;
  return [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y];
}

/** The Chorus module's LFO (the engine's and the artifact's `lfo`): a sine with a quarter of a
 *  triangle in it. */
export function lfo(th: number, shape: number): number {
  const s = Math.sin(th);
  let u = th / (2 * Math.PI);
  u -= Math.floor(u);
  const t = u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4;
  return (1 - shape) * s + shape * t;
}

function hint(p: Paint, msg: string): void {
  const { g, w, h } = p;
  g.fillStyle = p.v("--md-text-2");
  g.font = mono(p);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(msg, w / 2, h / 2);
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
}

export interface TimelinePart {
  /** Samples from the span's start. */
  readonly at: number;
  readonly stats: ChorusQuadClipStats | null;
}

export interface TimelineData {
  /** The span's samples (the lanes' 0 to 1) and the rate. */
  readonly length: number;
  readonly rate: number;
  readonly parts: readonly TimelinePart[];
  readonly pow: readonly boolean[];
  readonly lanes: readonly (readonly ChorusNode[])[];
  readonly segs: readonly ChorusSeg[];
  readonly selSeg: number;
  /** The lane the keys work on (0 to 3 the levels, 4 the speeds) and the node picked on it, while
   *  the timeline has the focus. */
  readonly keyed: { readonly lane: number; readonly node: number } | null;
}

/** Each pixel's span sample, mapped into a part's render: `fn(x, part, r)` for every column
 *  `x` the part covers, `r` the part's sample. */
function overParts(W: number, length: number, parts: readonly TimelinePart[], fn: (x: number, st: ChorusQuadClipStats, r: number) => void): void {
  for (const part of parts) {
    const st = part.stats;
    if (!st || st.length <= 0) continue;
    const x0 = Math.max(0, Math.floor((part.at / length) * W));
    const x1 = Math.min(W, Math.ceil(((part.at + st.length) / length) * W));
    for (let x = x0; x < x1; x++) {
      const r = (x / W) * length - part.at;
      if (r >= 0 && r < st.length) fn(x, st, r);
    }
  }
}

/** The timeline (the artifact's `uiTimeline`): the source, each module's level lane over its
 *  output, the Leslie's speeds over its rotors, and the time axis. The playhead is drawn apart. */
export function paintTimeline(p: Paint, d: TimelineData): void {
  const { g, w } = p;
  const W = w - TL.gl - TL.gr;
  const x0 = TL.gl;
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const surface = p.v("--md-surface-1");
  const cols = CQ_COLOURS.map((c) => p.v(c));
  g.font = mono(p);
  if (W <= 0 || d.length <= 0) return;
  const rendered = d.parts.some((x) => x.stats);
  // The source.
  const mid = TL.wy + TL.wh / 2;
  g.fillStyle = ink2;
  g.globalAlpha = 0.75;
  overParts(W, d.length, d.parts, (x, st, r) => {
    const v = st.peaksIn[Math.min(st.peaksIn.length - 1, Math.floor((r / st.length) * st.peaksIn.length))]! * 0.95 * (TL.wh / 2);
    g.fillRect(x0 + x, mid - v, 1, 2 * v + 1);
  });
  g.globalAlpha = 1;
  g.textAlign = "right";
  g.fillStyle = ink2;
  g.fillText("Source", TL.gl - 6, mid + 4);
  if (!rendered) {
    g.textAlign = "center";
    g.fillText("Rendering…", x0 + W / 2, mid + 4);
  }
  // The level lanes.
  for (let i = 0; i < 4; i++) {
    const top = laneTop(i);
    const h = TL.lh;
    const on = d.pow[i]!;
    const col = cols[i]!;
    const nodes = d.lanes[i]!;
    g.globalAlpha = on ? 1 : 0.35;
    g.fillStyle = rgba(col, 0.08);
    g.fillRect(x0, top, W, h);
    if (on) {
      g.fillStyle = rgba(col, 0.34);
      overParts(W, d.length, d.parts, (x, st, r) => {
        const pk = st.peaks[i]!;
        const v = Math.min(1, pk[Math.min(pk.length - 1, Math.floor((r / st.length) * pk.length))]! / 0.8) * (h / 2 - 2);
        g.fillRect(x0 + x, top + h / 2 - v, 1, 2 * v + 1);
      });
    }
    g.setLineDash([2, 4]);
    g.strokeStyle = ink2;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x0, dbY(i, 0));
    g.lineTo(x0 + W, dbY(i, 0));
    g.stroke();
    g.setLineDash([]);
    const f = pchipN(nodes.map((n) => n.u), nodes.map((n) => n.db));
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const y = dbY(i, f(x / W));
      if (x) g.lineTo(x0 + x, y);
      else g.moveTo(x0 + x, y);
    }
    g.strokeStyle = col;
    g.lineWidth = 2.2;
    g.stroke();
    if (on) {
      nodes.forEach((n, k) => {
        g.fillStyle = surface;
        g.strokeStyle = col;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x0 + n.u * W, dbY(i, n.db), 4.5, 0, 7);
        g.fill();
        g.stroke();
        // The node the keys picked wears a ring, so it reads without colour.
        if (d.keyed && d.keyed.lane === i && d.keyed.node === k) {
          g.strokeStyle = ink;
          g.lineWidth = 1.5;
          g.beginPath();
          g.arc(x0 + n.u * W, dbY(i, n.db), 8, 0, 7);
          g.stroke();
        }
      });
    }
    g.globalAlpha = 1;
    g.textAlign = "right";
    g.fillStyle = col;
    g.font = sans(p);
    g.fillText(`${d.keyed?.lane === i ? "▸ " : ""}${CQ_NAMES[i]}`, TL.gl - 6, top + h / 2 + 4);
    g.font = mono(p);
    if (!on) {
      g.fillStyle = ink2;
      g.textAlign = "left";
      g.fillText("off", x0 + 6, top + h / 2 + 4);
    }
  }
  // The Leslie's speed lane.
  {
    const top = TL.sy;
    const h = TL.sh;
    const sg = d.segs;
    const col = cols[3]!;
    const on = d.pow[3]!;
    g.globalAlpha = on ? 1 : 0.4;
    for (let k = 0; k < sg.length; k++) {
      const u0 = sg[k]!.u;
      const u1 = k + 1 < sg.length ? sg[k + 1]!.u : 1;
      const xa = x0 + u0 * W;
      const xb = x0 + u1 * W;
      const v = sg[k]!.v;
      g.fillStyle = rgba(col, v === 2 ? 0.42 : v === 1 ? 0.2 : 0.07);
      g.fillRect(xa, top, xb - xa, h);
      if (k === d.selSeg) {
        g.strokeStyle = ink;
        g.lineWidth = 2;
        g.strokeRect(xa + 1, top + 1, xb - xa - 2, h - 2);
      }
      if (xb - xa > 34) {
        g.fillStyle = ink;
        g.textAlign = "center";
        g.font = sans(p);
        g.fillText(SPEED_NAMES[v]!, (xa + xb) / 2, top + 13);
        g.font = mono(p);
      }
    }
    if (on) {
      const line = (pick: (st: ChorusQuadClipStats) => Float32Array, colour: string, lw: number) => {
        g.strokeStyle = colour;
        g.lineWidth = lw;
        g.beginPath();
        let last = -10;
        overParts(W, d.length, d.parts, (x, st, r) => {
          const arr = pick(st);
          if (!arr.length) return;
          const k = Math.min(arr.length - 1, Math.floor((r / d.rate) * 100));
          const y = top + h - 3 - clamp(Math.abs(arr[k]!) / RPS_MAX, 0, 1) * (h - 18);
          if (x - last > 2) g.moveTo(x0 + x, y);
          else g.lineTo(x0 + x, y);
          last = x;
        });
        g.stroke();
      };
      line((st) => st.rpsD, rgba(ink, 0.45), 1.3);
      line((st) => st.rpsH, ink, 1.8);
    }
    g.strokeStyle = ink2;
    g.lineWidth = 1;
    for (let k = 1; k < sg.length; k++) {
      const x = x0 + sg[k]!.u * W;
      g.beginPath();
      g.moveTo(x, top);
      g.lineTo(x, top + h);
      g.stroke();
      g.fillStyle = ink;
      g.fillRect(x - 3, top, 6, 6);
    }
    g.globalAlpha = 1;
    g.textAlign = "right";
    g.fillStyle = col;
    g.font = sans(p);
    g.fillText(`${d.keyed?.lane === 4 ? "▸ " : ""}Speed`, TL.gl - 6, top + h / 2 + 4);
    g.font = mono(p);
  }
  // The time axis.
  const dur = d.length / d.rate;
  g.fillStyle = ink2;
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.textAlign = "center";
  const stp = dur > 120 ? 20 : dur > 60 ? 10 : dur > 30 ? 5 : dur > 12 ? 2 : 1;
  for (let t = 0, i = 0; t <= dur + 1e-6; t = ++i * stp) {
    const x = x0 + (t / dur) * W;
    g.beginPath();
    g.moveTo(x, TL.ay - 4);
    g.lineTo(x, TL.ay);
    g.stroke();
    if (i % 2 === 0 && x < w - 14) g.fillText(`${t}s`, x, TL.ay + 11);
  }
  g.textAlign = "left";
}

/** What the timeline holds under a point (the artifact's `tlHit`). */
export type TimelineHit =
  | { readonly k: "bound"; readonly i: number }
  | { readonly k: "seg"; readonly i: number }
  | { readonly k: "node"; readonly m: number; readonly i: number }
  | { readonly k: "lane"; readonly m: number }
  | { readonly k: "seek" };

export function timelineHit(x: number, y: number, w: number, pow: readonly boolean[], lanes: readonly (readonly ChorusNode[])[], segs: readonly ChorusSeg[]): TimelineHit {
  const W = w - TL.gl - TL.gr;
  if (y >= TL.sy && y <= TL.sy + TL.sh) {
    for (let k = 1; k < segs.length; k++) if (Math.abs(TL.gl + segs[k]!.u * W - x) < 8) return { k: "bound", i: k };
    const u = tU(w, x);
    let k = 0;
    while (k + 1 < segs.length && segs[k + 1]!.u <= u) k++;
    return { k: "seg", i: k };
  }
  for (let m = 0; m < 4; m++) {
    const top = laneTop(m);
    if (y >= top - 1 && y <= top + TL.lh + 1) {
      if (!pow[m]) return { k: "seek" };
      let best = -1;
      let bd = 13;
      lanes[m]!.forEach((n, i) => {
        const dd = Math.hypot(TL.gl + n.u * W - x, dbY(m, n.db) - y);
        if (dd < bd) {
          bd = dd;
          best = i;
        }
      });
      return best >= 0 ? { k: "node", m, i: best } : { k: "lane", m };
    }
  }
  return { k: "seek" };
}

/** Where the playhead's time falls in a render's traces: its index at `perSecond`, kept inside. */
const traceAt = (t: number, perSecond: number, len: number) => Math.min(len - 1, Math.max(0, Math.floor(t * perSecond)));

const dblScale = new WeakMap<object, { dm: number; dd: number; pm: number }>();

/** The Doubler's view (the artifact's `drawDbl`): its pitch and delay 1.25 s either side of the
 *  playhead (`t`, seconds into the render), with the values now. */
export function paintDoubler(p: Paint, on: boolean, st: ChorusQuadClipStats | null, t: number): void {
  const { g, w, h } = p;
  if (!on) return hint(p, "Off");
  if (!st || !st.dly.length) return hint(p, "Rendering…");
  const n = st.dly.length;
  const rate = 200;
  const span = 2.5;
  let sc = dblScale.get(st);
  if (!sc) {
    let mn = 1e9;
    let mx = -1e9;
    let pm = 0;
    for (let i = 0; i < n; i++) {
      const v = st.dly[i]!;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
      pm = Math.max(pm, Math.abs(st.pit[i]!));
    }
    sc = { dm: (mn + mx) / 2, dd: Math.max(3, ((mx - mn) / 2) * 1.2), pm: Math.max(4, pm * 1.2) };
    dblScale.set(st, sc);
  }
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const L = 8;
  const R = 8;
  const pw = w - L - R;
  const hh = Math.floor((h - 34) / 2);
  const y0 = [10, 10 + hh + 14];
  const at = (x: number) => {
    const k = Math.round((t - span / 2 + (x / pw) * span) * rate);
    return k >= 0 && k < n ? k : -1;
  };
  g.font = mono(p);
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText("pitch", L, y0[0]! - 1);
  g.fillText("delay", L, y0[1]! - 1);
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  for (const y of y0) {
    g.beginPath();
    g.moveTo(L, y + hh / 2);
    g.lineTo(w - R, y + hh / 2);
    g.stroke();
  }
  const plot = (arr: Float32Array, mid: number, half: number, y: number, col: string, lw: number) => {
    g.beginPath();
    let drawing = false;
    for (let x = 0; x <= pw; x += 2) {
      const k = at(x);
      if (k < 0) {
        drawing = false;
        continue;
      }
      const yy = y + hh / 2 - clamp((arr[k]! - mid) / half, -1, 1) * (hh / 2 - 1);
      if (drawing) g.lineTo(L + x, yy);
      else g.moveTo(L + x, yy);
      drawing = true;
    }
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.stroke();
  };
  plot(st.pit, 0, sc.pm, y0[0]!, ink2, 1.4);
  plot(st.dly, sc.dm, sc.dd, y0[1]!, p.v(CQ_COLOURS[0]), 2.2);
  g.strokeStyle = ink;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(L + pw / 2, 4);
  g.lineTo(L + pw / 2, h - 18);
  g.stroke();
  const i = traceAt(t, rate, n);
  g.fillStyle = ink;
  g.textAlign = "right";
  g.fillText(`${st.dly[i]!.toFixed(1)} ms · ${sgn(st.pit[i]!, 1)} ¢`, w - R, h - 5);
  g.textAlign = "left";
  g.fillStyle = ink2;
  g.fillText(`±${sc.pm.toFixed(0)} ¢ · ±${sc.dd.toFixed(0)} ms scale`, L, h - 5);
}

/** The Choir's view (the artifact's `drawCho`): each singer by pan and delay, sized by level,
 *  shaded by formant, with how far its pitch drifts at the playhead. */
export function paintChoir(p: Paint, on: boolean, st: ChorusQuadClipStats | null, t: number): void {
  const { g, w, h } = p;
  if (!on) return hint(p, "Off");
  if (!st || !st.voices.length || !st.cents.length) return hint(p, "Rendering…");
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const col = p.v(CQ_COLOURS[1]);
  const V = st.voices.length;
  const L = 22;
  const R = 22;
  const T = 14;
  const B = 26;
  let mn = 1e9;
  let mx = -1e9;
  for (const m of st.voices) {
    mn = Math.min(mn, m.baseMs);
    mx = Math.max(mx, m.baseMs);
  }
  if (mx - mn < 4) {
    mn -= 2;
    mx += 2;
  }
  const X = (pan: number) => L + ((pan + 1) / 2) * (w - L - R);
  const Y = (d: number) => T + ((d - mn) / (mx - mn)) * (h - T - B);
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.setLineDash([3, 4]);
  g.beginPath();
  g.moveTo(w / 2, T - 4);
  g.lineTo(w / 2, h - B + 6);
  g.stroke();
  g.setLineDash([]);
  g.font = mono(p);
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText(`${mn.toFixed(0)} ms`, 4, T - 2);
  g.fillText(`${mx.toFixed(0)} ms later`, 4, h - B + 4);
  g.fillText("L", 4, h - 5);
  g.textAlign = "right";
  g.fillText("R", w - 4, h - 5);
  let worst = 0;
  const i = traceAt(t, 50, st.cents[0]!.length);
  for (let v = 0; v < V; v++) {
    const m = st.voices[v]!;
    const cc = st.cents[v]?.[i] ?? 0;
    const a = Math.abs(cc);
    worst = Math.max(worst, a);
    const x = X(m.pan);
    const y = Y(m.baseMs);
    const r = 3 + m.level * 3.5;
    g.strokeStyle = rgba(col, 0.55);
    g.lineWidth = 1.3;
    g.beginPath();
    g.arc(x, y, r + Math.min(12, a * 0.6), 0, 7);
    g.stroke();
    g.fillStyle = rgba(col, 0.3 + 0.14 * (m.bin + 2));
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
    g.strokeStyle = ink;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + clamp(cc * 0.6, -14, 14), y);
    g.stroke();
  }
  g.fillStyle = ink;
  g.textAlign = "center";
  g.fillText(`${V} voices · widest drift now ${worst.toFixed(0)} ¢`, w / 2, h - 5);
  g.textAlign = "left";
}

export interface SweepView {
  /** The voices: cycles a second (a beat when synced), start phase, centre delay (ms). */
  readonly voices: readonly { readonly f: number; readonly ph: number; readonly centreMs: number }[];
  readonly depth: number;
  readonly stereo: number;
  /** Hz, as heard (a synced rate at the tempo). */
  readonly rateHz: number;
  /** The note it follows at `bpm`, or null running free. */
  readonly note: string | null;
  readonly bpm: number;
  /** The playhead in timeline seconds, and in beats when synced. */
  readonly t: number;
  readonly beat: number;
  /** Seconds of the span (the window shows at most that much). */
  readonly dur: number;
}

/** The Chorus module's view (the artifact's `drawChr`): each voice's delay around the playhead,
 *  the left side solid and the right faint, as the render sweeps them. */
export function paintSweep(p: Paint, on: boolean, s: SweepView | null): void {
  const { g, w, h } = p;
  if (!on) return hint(p, "Off");
  if (!s || !s.voices.length) return hint(p, "Rendering…");
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const col = p.v(CQ_COLOURS[2]);
  const L = 34;
  const R = 10;
  const T = 10;
  const B = 22;
  const win = Math.min(Math.max(s.dur, 0.5), clamp(2.5 / s.rateHz, 1.5, 6));
  // The render holds every read at 1.2 ms or more (the artifact's genChorus floor, which its
  // drawing leaves out): drawn as it is heard.
  const at = (o: SweepView["voices"][number], ph: number) => Math.max(SWEEP_FLOOR_MS, o.centreMs + s.depth * lfo(ph, 0.25));
  let lo = 1e9;
  let hi = -1e9;
  for (const v of s.voices) {
    lo = Math.min(lo, Math.max(SWEEP_FLOOR_MS, v.centreMs - s.depth));
    hi = Math.max(hi, v.centreMs + s.depth);
  }
  lo -= 0.6;
  hi += 0.6;
  const pw = w - L - R;
  const Y = (d: number) => T + ((d - lo) / (hi - lo)) * (h - T - B);
  // A voice's phase at a time `dt` seconds from the playhead: on timeline time, or on the beats
  // at the tempo when synced.
  const phase = (f: number, dt: number) => 2 * Math.PI * f * (s.note ? s.beat + (dt * s.bpm) / 60 : s.t + dt);
  g.font = mono(p);
  g.fillStyle = ink2;
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.textAlign = "right";
  const step = hi - lo > 12 ? 5 : hi - lo > 5 ? 2 : 1;
  for (let d = Math.ceil(lo / step) * step; d <= hi; d += step) {
    g.beginPath();
    g.moveTo(L, Y(d));
    g.lineTo(w - R, Y(d));
    g.stroke();
    g.fillText(d.toFixed(0), L - 5, Y(d) + 3);
  }
  g.textAlign = "left";
  g.fillText("ms", 2, T + 8);
  for (const o of s.voices) {
    for (let ch = 1; ch >= 0; ch--) {
      g.beginPath();
      for (let x = 0; x <= pw; x += 2) {
        const d = at(o, phase(o.f, -win / 2 + (x / pw) * win) + o.ph + ch * Math.PI * s.stereo);
        if (x) g.lineTo(L + x, Y(d));
        else g.moveTo(L + x, Y(d));
      }
      g.strokeStyle = ch ? rgba(col, 0.4) : col;
      g.lineWidth = ch ? 1.2 : 2;
      g.stroke();
    }
    const d = at(o, phase(o.f, 0) + o.ph);
    g.fillStyle = p.v("--md-surface-1");
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(L + pw / 2, Y(d), 4, 0, 7);
    g.fill();
    g.stroke();
  }
  g.strokeStyle = ink;
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(L + pw / 2, T - 2);
  g.lineTo(L + pw / 2, h - B + 2);
  g.stroke();
  g.fillStyle = ink2;
  g.textAlign = "right";
  // The caption as long as fits: the rate (or the note) always, then the voices, then the key.
  const n = s.voices.length;
  const parts = [s.note ? `${s.note} at ${Math.round(s.bpm)} bpm` : `${s.rateHz.toFixed(2)} Hz`, `${n} voice${n > 1 ? "s" : ""}`, "solid left, faint right"];
  let words = parts.join(" · ");
  for (let k = parts.length - 1; k > 0 && g.measureText(words).width > w - R - 4; k--) words = parts.slice(0, k).join(" · ");
  g.fillText(words, w - R, h - 6);
  g.textAlign = "left";
}

/** The Leslie cabinet's place in its view (the artifact's `GEO.cab`): its scale and centre. */
export function cabinet(w: number, h: number): { s: number; ox: number; oy: number } {
  const s = Math.min((w - 24) / 2.7, (h - 16) / 1.6);
  return { s, ox: w / 2, oy: h - 0.42 * s - 12 };
}

/** The Leslie's view (the artifact's `drawLes`): the cabinet from above, the horn and the drum
 *  where they point at the playhead, and the two microphones (drawn by the window over it). */
export function paintLeslie(p: Paint, on: boolean, st: ChorusQuadClipStats | null, t: number, mics: ChorusQuad["les"]["mics"]): void {
  const { g, w, h } = p;
  const { s, ox, oy } = cabinet(w, h);
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const col = p.v(CQ_COLOURS[3]);
  g.globalAlpha = on ? 1 : 0.4;
  g.fillStyle = p.v("--md-surface-1");
  g.strokeStyle = ink2;
  g.lineWidth = 2;
  g.beginPath();
  g.rect(ox - 0.38 * s, oy - 0.38 * s, 0.76 * s, 0.76 * s);
  g.fill();
  g.stroke();
  let aH = 0;
  let aD = 0;
  let rH = 0;
  let rD = 0;
  if (st && st.angH.length) {
    const i = traceAt(t, 100, st.angH.length);
    aH = st.angH[i]!;
    aD = st.angD[i]!;
    rH = st.rpsH[i]!;
    rD = st.rpsD[i]!;
  }
  const P = (a: number, r: number) => [ox + Math.cos(a) * r * s, oy - Math.sin(a) * r * s] as const;
  g.fillStyle = rgba(col, 0.14);
  g.beginPath();
  g.moveTo(ox, oy);
  for (let k = -6; k <= 6; k++) {
    const [x, y] = P(aH + k * 0.06, 0.9);
    g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  g.strokeStyle = ink2;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(ox, oy, 0.18 * s, 0, 7);
  g.stroke();
  g.fillStyle = rgba(col, 0.38);
  g.beginPath();
  g.moveTo(ox, oy);
  for (let k = -5; k <= 5; k++) {
    const [x, y] = P(aD + k * 0.07, 0.18);
    g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  const [hx, hy] = P(aH, 0.2);
  g.strokeStyle = col;
  g.lineWidth = 3;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(ox, oy);
  g.lineTo(hx, hy);
  g.stroke();
  g.lineCap = "butt";
  g.fillStyle = col;
  g.beginPath();
  g.arc(hx, hy, 4, 0, 7);
  g.fill();
  for (const m of mics) {
    g.strokeStyle = rgba(ink2, 0.5);
    g.setLineDash([2, 4]);
    g.beginPath();
    g.moveTo(ox, oy);
    g.lineTo(ox + m.x * s, oy - m.y * s);
    g.stroke();
    g.setLineDash([]);
  }
  g.globalAlpha = 1;
  g.font = mono(p);
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText(`horn ${Math.abs(rH).toFixed(1)} rev/s`, 8, 14);
  g.fillText(`drum ${Math.abs(rD).toFixed(1)} rev/s`, 8, 28);
  g.textAlign = "right";
  g.fillText("drag the mics", w - 8, 14);
  g.textAlign = "left";
  g.fillStyle = ink;
}

/** The Blend pad (the artifact's `drawPad`): each corner's colour, the module's name and share,
 *  and the puck. */
export function paintPad(p: Paint, bal: ChorusQuad["bal"]): void {
  const { g, w, h } = p;
  const cols = CQ_COLOURS.map((c) => p.v(c));
  const cx = [0, w, 0, w];
  const cy = [0, 0, h, h];
  for (let e = 0; e < 4; e++) {
    const gr = g.createRadialGradient(cx[e]!, cy[e]!, 0, cx[e]!, cy[e]!, w * 0.95);
    gr.addColorStop(0, rgba(cols[e]!, 0.5));
    gr.addColorStop(1, rgba(cols[e]!, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.setLineDash([3, 4]);
  g.beginPath();
  g.moveTo(w / 2, 0);
  g.lineTo(w / 2, h);
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();
  g.setLineDash([]);
  const share = blendShares(bal);
  g.textBaseline = "top";
  for (let e = 0; e < 4; e++) {
    const right = e % 2 === 1;
    const bot = e >> 1 === 1;
    g.textAlign = right ? "right" : "left";
    const x = right ? w - 8 : 8;
    const y = bot ? h - 32 : 8;
    // A 75 % plum backdrop under the words, so they read over the corner's colour.
    const name = CQ_NAMES[e]!;
    const pct = `${Math.round(share[e]! * 100)}%`;
    g.font = mono(p);
    const pw0 = g.measureText(pct).width;
    g.font = sans(p);
    const bw = Math.max(g.measureText(name).width, pw0) + 8;
    g.fillStyle = rgba(p.v("--md-bg"), 0.75);
    g.fillRect(right ? x - bw + 4 : x - 4, y - 3, bw, 31);
    g.fillStyle = p.v("--md-text");
    g.fillText(name, x, bot ? y + 14 : y);
    g.fillStyle = p.v("--md-text-2");
    g.font = mono(p);
    g.fillText(pct, x, bot ? y : y + 14);
  }
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  const px = bal.x * w;
  const py = bal.y * h;
  g.fillStyle = p.v("--md-surface-1");
  g.strokeStyle = p.v("--md-text");
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(px, py, 13, 0, 7);
  g.fill();
  g.stroke();
  g.fillStyle = p.v("--md-text");
  g.beginPath();
  g.arc(px, py, 3.5, 0, 7);
  g.fill();
}

/** The territory graph's padding and its frequency labels (the artifact's `TP`, `TLAB`). */
export const TP = { l: 30, r: 10, t: 8, b: 20 } as const;
export const TLAB = ["20", "79", "317", "1.3k", "5k", "20k Hz"];
export const terrX = (w: number, u: number) => TP.l + u * (w - TP.l - TP.r);
export const terrY = (h: number, v: number) => h - TP.b - v * (h - TP.t - TP.b);
export const terrV = (h: number, y: number) => clamp((terrY(h, 0) - y) / (terrY(h, 0) - terrY(h, 1)), 0, 1);

/** The frequency territory (the artifact's `drawTerr`): where each module speaks, its three
 *  boundaries' nodes, and while one is held or picked, the shares at its node. */
export function paintTerritory(p: Paint, freq: ChorusQuad["freq"], hot: { readonly k: number; readonly j: number } | null): void {
  const { g, w, h } = p;
  const cols = CQ_COLOURS.map((c) => p.v(c));
  const cum = cumNodes(freq);
  const fn = cum.map(pchip);
  const ns = 140;
  const bnd: number[][] = [];
  for (let i = 0; i <= ns; i++) {
    const u = i / ns;
    const c1 = clamp(fn[0]!(u), 0, 1);
    const c2 = clamp(Math.max(fn[1]!(u), c1), 0, 1);
    const c3 = clamp(Math.max(fn[2]!(u), c2), 0, 1);
    bnd.push([0, c1, c2, c3, 1]);
  }
  for (let k = 0; k < 4; k++) {
    g.beginPath();
    for (let i = 0; i <= ns; i++) {
      const x = terrX(w, i / ns);
      const y = terrY(h, bnd[i]![k + 1]!);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    for (let i = ns; i >= 0; i--) g.lineTo(terrX(w, i / ns), terrY(h, bnd[i]![k]!));
    g.closePath();
    g.fillStyle = rgba(cols[k]!, 0.78);
    g.fill();
  }
  const surface = p.v("--md-surface-1");
  g.strokeStyle = surface;
  g.lineWidth = 1.5;
  for (let k = 1; k <= 3; k++) {
    g.beginPath();
    for (let i = 0; i <= ns; i++) {
      const x = terrX(w, i / ns);
      const y = terrY(h, bnd[i]![k]!);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }
  // Each band named where it is tallest between two nodes (colour is never the only cue), in
  // the background's plum over the band's colour.
  g.font = mono(p);
  g.textAlign = "center";
  g.fillStyle = p.v("--md-bg");
  const gap = ns / (freq.length - 1);
  for (let k = 0; k < 4; k++) {
    let best = -1;
    let tall = 0;
    for (let i = 0; i <= ns; i++) {
      const off = i % gap;
      if (off < gap * 0.3 || off > gap * 0.7) continue;
      const t = terrY(h, bnd[i]![k]!) - terrY(h, bnd[i]![k + 1]!);
      if (t > tall) {
        tall = t;
        best = i;
      }
    }
    if (best >= 0 && tall >= 14) g.fillText(CQ_SHORT[k]!, terrX(w, best / ns), (terrY(h, bnd[best]![k]!) + terrY(h, bnd[best]![k + 1]!)) / 2 + 4);
  }
  g.fillStyle = p.v("--md-text-2");
  TLAB.forEach((t, j) => {
    g.textAlign = j === 0 ? "left" : j === 5 ? "right" : "center";
    g.fillText(t, terrX(w, j / 5) + (j === 0 ? -TP.l + 4 : 0), h - 5);
  });
  g.textAlign = "right";
  g.fillText("100", TP.l - 4, terrY(h, 1) + 8);
  g.fillText("0", TP.l - 4, terrY(h, 0) + 3);
  const ink = p.v("--md-text");
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < cum[k]!.length; j++) {
      const x = terrX(w, j / (cum[k]!.length - 1));
      const y = terrY(h, cum[k]![j]!);
      const on = hot !== null && hot.k === k && hot.j === j;
      g.fillStyle = surface;
      g.strokeStyle = ink;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, on ? 7 : 4.5, 0, 7);
      g.fill();
      g.stroke();
    }
  }
  if (hot) {
    const sh = freq[hot.j]!;
    g.font = mono(p);
    g.textAlign = "left";
    const t = CQ_SHORT.map((n, e) => `${n} ${Math.round(sh[e]! * 100)}`).join("  ");
    const tw = g.measureText(t).width;
    g.fillStyle = rgba(surface, 0.9);
    g.fillRect(TP.l + 4, TP.t + 2, tw + 10, 18);
    g.fillStyle = ink;
    g.fillText(t, TP.l + 9, TP.t + 15);
  }
  g.textAlign = "left";
}
