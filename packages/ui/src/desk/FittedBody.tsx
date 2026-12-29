// The Smart-rider's window (docs/spec/modules/smart-rider.md, "The fitted rider"): the channel's gain
// curve over its waveform, as clip gain is drawn in other DAWs. The Leveler and the dips draw it,
// three dials shape it, and every point of it can be moved, added and removed by hand. What is set by
// hand stays when a dial is turned. Times are the channel's own, from its first clip on.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import {
  addLanePoint, curveAt, deleteLanePoint, freeFitPoints, moveLanePoint, setFitDials, setFitPoints,
  FIT_DEPTH, FIT_DEPTH_STEP, FIT_FRAMES, FIT_LEVEL_STEP, FIT_NEW, FIT_THRESHOLD, FIT_THRESHOLD_STEP, SMART_LANE_BOTTOM, SMART_LANE_TOP,
  type FitDials, type RiderFit, type RiderModule,
} from "@md/project";
import { FIT_BIN, FIT_GRID_LEAD, type FitRun } from "@md/graph";
import type { CompAudition } from "./Desk.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { PanKnob } from "./PanKnob.tsx";
import { paintSetup, type WinProps } from "./windows.tsx";

const RATE = 48_000;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** The stage, in pixels, as tall as leaves the dials in view: from its foot up the time axis, the dip
 *  lane (20 dB) and, over the rest, the waveform with the gain curve on it. */
const stageH = () => Math.round(clamp(window.innerHeight - 390, 290, 408));
const AXIS_H = 20;
const LANE_H = 72;
const LANE_ROOM = 8;
/** The shortest stretch in view, seconds, and the one a long channel opens with: near enough for
 *  its points to be told apart. */
const MIN_SPAN = 0.25;
const OPEN_SPAN = 6;
/** Bins in one of the overview's. */
const COARSE = 8;
/** The gain follows a dial this long after it moved, and a loop its view, ms. */
const DIAL_WAIT = 140;
const LOOP_WAIT = 160;
/** How near the pointer takes a point, and the line, in pixels; and the room a point needs. */
const POINT_REACH = 9;
const LINE_REACH = 7;
const POINT_ROOM = 5;

const dbText = (v: number) => `${v > 4 ? "+" : v < -4 ? "−" : ""}${(Math.abs(v) / 100).toFixed(1)} dB`;
/** A time as 1:07.3. */
export const fitClock = (s: number, d = 1) => {
  const t = Math.max(0, s);
  const m = Math.floor(t / 60);
  const r = t - 60 * m;
  return `${m}:${r < 10 ? "0" : ""}${r.toFixed(d)}`;
};

/** How many dips there are, how much of the time they take, and the deepest. */
export function fitStats(shape: ArrayLike<number>): { readonly dips: number; readonly share: number; readonly deepest: number } {
  let on = 0;
  let deepest = 0;
  let dips = 0;
  let was = false;
  for (let i = 0; i < shape.length; i++) {
    const d = shape[i]! > 0;
    if (d) on++;
    if (shape[i]! > deepest) deepest = shape[i]!;
    if (d && !was) dips++;
    was = d;
  }
  return { dips, share: shape.length ? on / shape.length : 0, deepest };
}

/** The dip a frame lies in, or one within three frames of it: its first and last frame. */
function dipAt(shape: ArrayLike<number>, f: number): readonly [number, number] | null {
  for (const d of [0, -1, 1, -2, 2, -3, 3]) {
    if (!(shape[f + d]! > 0)) continue;
    let [a, b] = [f + d, f + d];
    while (a > 0 && shape[a - 1]! > 0) a--;
    while (b < shape.length - 1 && shape[b + 1]! > 0) b++;
    return [a, b];
  }
  return null;
}

/** The lowest and highest sample of each bin before the rider and with it, and the same `COARSE`
 *  bins at a time for a view of minutes. */
interface Waves {
  readonly before: Int16Array;
  readonly after: Int16Array;
  readonly wideBefore: Int16Array;
  readonly wideAfter: Int16Array;
  readonly peak: number;
}

function wide(v: Int16Array): Int16Array {
  const out = new Int16Array(2 * Math.ceil(v.length / 2 / COARSE));
  for (let b = 0; b < out.length / 2; b++) {
    let lo = 32767;
    let hi = -32768;
    for (let i = b * COARSE, e = Math.min(v.length / 2, i + COARSE); i < e; i++) {
      if (v[2 * i]! < lo) lo = v[2 * i]!;
      if (v[2 * i + 1]! > hi) hi = v[2 * i + 1]!;
    }
    out[2 * b] = lo;
    out[2 * b + 1] = hi;
  }
  return out;
}

const gainOf = (db: number) => Math.exp((db * Math.LN10) / 20);

function ridden(run: FitRun, grid: Float32Array): Int16Array {
  const after = run.shape.slice();
  for (let i = 0; i < after.length / 2; i++) {
    // The gain in the middle of the bin: a value every 8 samples, FIT_GRID_LEAD before the first.
    const db = grid[Math.min(grid.length - 1, i * (FIT_BIN / 8) + FIT_GRID_LEAD + 1)]!;
    if (db === 0) continue;
    const g = gainOf(db);
    after[2 * i] = Math.round(after[2 * i]! * g);
    after[2 * i + 1] = Math.round(after[2 * i + 1]! * g);
  }
  return after;
}

/** The points of a curve in [a, b], as the numbers of the first and of the one after the last. */
function inView(c: readonly number[], a: number, b: number): readonly [number, number] {
  const first = (t: number) => {
    let lo = 0;
    let hi = c.length / 2;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (c[2 * mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return [first(a), first(b + 1)];
}

/** A curve while the hand is on it: what it becomes, and the points on either side of the change. */
interface Draft {
  readonly points: readonly number[];
  readonly from: number;
  readonly to: number;
}

export function FittedBody(p: WinProps & { m: RiderModule & { readonly fit: RiderFit } }) {
  const t = p.track;
  const m = p.m;
  const fit = m.fit;
  const v = p.fitView?.(t.id) ?? null;
  const run = v?.run ?? null;
  const shape = v?.shape ?? null;
  const net = v?.net ?? null;
  const rate = v?.rate ?? p.project.rate;
  const from = v?.from ?? 0;
  const dur = run ? run.samples / RATE : 0;
  const state = v?.state ?? "empty";
  const ready = state === "ready" && shape !== null;

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [H, setH] = useState(stageH);
  useEffect(() => {
    const on = () => setH(stageH());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const AXIS_TOP = H - AXIS_H;
  const LANE_TOP = AXIS_TOP - LANE_ROOM - LANE_H;
  const WAVE_H = LANE_TOP - LANE_ROOM;
  /** A gain's place on the stage, in hundredths of a dB, and back. */
  const yOf = (x: number) => ((SMART_LANE_TOP - clamp(x, SMART_LANE_BOTTOM, SMART_LANE_TOP)) / (SMART_LANE_TOP - SMART_LANE_BOTTOM)) * WAVE_H;
  const vOf = (y: number) => SMART_LANE_TOP - (y / WAVE_H) * (SMART_LANE_TOP - SMART_LANE_BOTTOM);
  /** What is in view, seconds; null: the whole channel. */
  const [span, setSpan] = useState<{ a: number; b: number } | null>(null);
  const V = span && span.b <= dur + 1e-6 ? span : { a: 0, b: Math.max(MIN_SPAN, dur) };
  const len = V.b - V.a;
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [looping, setLooping] = useState(() => !!p.loopSpan?.(t.id));
  const now = (p.playhead - from) / rate;

  // A long channel opens near the playhead, where its points can be taken.
  const opened = useRef(looping);
  useEffect(() => {
    if (opened.current || !run) return;
    opened.current = true;
    if (dur <= 1.5 * OPEN_SPAN) return;
    const a = clamp(now - OPEN_SPAN / 4, 0, dur - OPEN_SPAN);
    setSpan({ a, b: a + OPEN_SPAN });
  });

  // ---- The curve's points, in the song's samples ----
  const gap = Math.max(1, Math.round(rate / 1_000));
  const [draft, setDraft] = useState<Draft | null>(null);
  const pts = draft?.points ?? v?.points ?? [];
  const stretches = v?.stretches ?? [];
  /** The points taken: from the first to the last of them, by their places. */
  const [sel, setSel] = useState<{ readonly a: number; readonly b: number } | null>(null);
  const secOf = (at: number) => (at - from) / rate;
  const atOf = (s: number) => from + s * rate;
  const [i0, i1] = inView(pts, atOf(V.a), atOf(V.b));
  const crowded = width > 0 && (i1 - i0) * POINT_ROOM > width;
  const [s0, s1] = sel ? inView(pts, sel.a, sel.b) : [0, 0];
  const taken = s1 - s0;

  const stats = useMemo(() => (shape ? fitStats(shape) : null), [shape]);
  const levels = useMemo(() => {
    let lo = 0;
    let hi = 0;
    for (const x of v?.level ?? []) {
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    return { lo, hi };
  }, [v?.level]);
  const waves = useMemo<Waves | null>(() => {
    if (!run || !net) return null;
    const after = ridden(run, net);
    let peak = 0;
    for (const x of run.shape) peak = Math.max(peak, Math.abs(x));
    for (const x of after) peak = Math.max(peak, Math.abs(x));
    return { before: run.shape, after, wideBefore: wide(run.shape), wideAfter: wide(after), peak: Math.max(peak, 4) };
  }, [run, net]);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** The gain at a second of the channel, hundredths of a dB: what the stage draws there. */
  const gainAt = (s: number): number => {
    const at = atOf(s);
    if (draft && at >= draft.from && at <= draft.to) return curveAt(pts, at);
    if (!net) return 0;
    const u = clamp(s * (RATE / 8) + FIT_GRID_LEAD, 0, net.length - 1);
    const a = Math.floor(u);
    return 100 * (net[a]! + ((net[a + 1] ?? net[a]!) - net[a]!) * (u - a));
  };

  // ---- The stage ----
  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w: W, v: col } = s;
    const X = (at: number) => ((at - V.a) / len) * W;
    g.font = `11px ${col("--md-mono")}`;
    g.textBaseline = "top";
    g.lineWidth = 1;
    const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((x) => (x / len) * W >= 80) ?? 300;
    for (let k = Math.ceil(V.a / step - 1e-9); k * step <= V.b + 1e-9; k++) {
      const x = Math.round(X(k * step));
      g.fillStyle = col("--md-line");
      g.fillRect(x, 0, 1, AXIS_TOP);
      g.fillStyle = col("--md-text-3");
      if (x + 34 < W) g.fillText(fitClock(k * step, step < 1 ? 2 : 0), x + 3, AXIS_TOP + 4);
    }
    if (!waves || !shape || !net) return;
    // What the hand set, and what it has taken: bands behind the sound.
    const band = (a: number, b: number, colour: string, alpha: number) => {
      const [x, y] = [Math.max(0, X(secOf(a))), Math.min(W, X(secOf(b)))];
      if (y <= x) return;
      g.globalAlpha = alpha;
      g.fillStyle = colour;
      g.fillRect(x, 0, Math.max(1, y - x), WAVE_H);
      g.globalAlpha = 1;
    };
    for (const h of stretches) band(h.from, h.to, col("--md-blue"), 0.16);
    if (sel && taken) band(sel.a, sel.b, col("--md-text"), 0.12);
    // The waveforms, one column a pixel: as it came in, in grey, and as it plays over that.
    const mid = WAVE_H / 2;
    const amp = (mid * 0.92) / waves.peak;
    const coarse = (len * RATE) / W > 32 * FIT_BIN;
    const bin = coarse ? FIT_BIN * COARSE : FIT_BIN;
    const per = (len * RATE) / bin / W;
    const wave = (q: Int16Array, colour: string, alpha: number) => {
      g.fillStyle = colour;
      g.globalAlpha = alpha;
      const n = q.length / 2;
      for (let x = 0; x < W; x++) {
        const i0 = Math.max(0, Math.floor((V.a * RATE) / bin + x * per));
        const i1 = Math.min(n, Math.max(i0 + 1, Math.floor((V.a * RATE) / bin + (x + 1) * per)));
        let lo = 32767;
        let hi = -32768;
        for (let i = i0; i < i1; i++) {
          if (q[2 * i]! < lo) lo = q[2 * i]!;
          if (q[2 * i + 1]! > hi) hi = q[2 * i + 1]!;
        }
        if (lo > hi) continue;
        g.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
      }
      g.globalAlpha = 1;
    };
    wave(coarse ? waves.wideBefore : waves.before, col("--md-outline"), 0.6);
    if (!m.bypass) wave(coarse ? waves.wideAfter : waves.after, col("--md-green"), 0.55);

    const words = (text: string, y: number) => {
      // On a patch of the lane's own colour, so the figures read over the sound.
      g.fillStyle = col("--md-lane");
      g.fillRect(1, y - 1, g.measureText(text).width + 7, 13);
      g.fillStyle = col("--md-text-2");
      g.fillText(text, 4, y);
    };
    // The gain: a line at 0 dB, and the curve.
    g.fillStyle = col("--md-text-3");
    for (let x = 0; x < W; x += 8) g.fillRect(x, Math.round(yOf(0)), 4, 1);
    g.save();
    g.beginPath();
    g.rect(0, 0, W, WAVE_H);
    g.clip();
    g.globalAlpha = m.bypass ? 0.4 : 1;
    g.lineJoin = "round";
    const trace = (a: number, b: number, colour: string, thick: number) => {
      const [x0, x1] = [Math.max(0, X(a)), Math.min(W, X(b))];
      if (x1 < x0) return;
      g.beginPath();
      const perPx = ((len / W) * RATE) / 8;
      for (let x = x0; ; x = Math.min(x1, x + 1)) {
        const s = V.a + (x / W) * len;
        if (perPx > 1.5 && !draft) {
          // The deepest and the highest value of the pixel, so that no dip is missed from afar.
          const u = Math.round(s * (RATE / 8)) + FIT_GRID_LEAD;
          let lo = Infinity;
          let hi = -Infinity;
          for (let i = Math.max(0, u); i <= Math.min(net.length - 1, u + Math.ceil(perPx)); i++) {
            if (net[i]! < lo) lo = net[i]!;
            if (net[i]! > hi) hi = net[i]!;
          }
          if (lo <= hi) {
            g.lineTo(x, yOf(100 * hi));
            g.lineTo(x, yOf(100 * lo));
          }
        } else g.lineTo(x, yOf(gainAt(s)));
        if (x >= x1) break;
      }
      g.strokeStyle = colour;
      g.lineWidth = thick;
      g.stroke();
    };
    trace(V.a, V.b, col("--md-lane"), 4.5);
    trace(V.a, V.b, col("--md-text"), 2);
    for (const h of draft ? [...stretches, draft] : stretches) trace(Math.max(V.a, secOf(h.from)), Math.min(V.b, secOf(h.to)), col("--md-blue"), 3);
    // Its points: rings where the rider put them, full ones where the hand did.
    const set = [...stretches, ...(draft ? [draft] : [])];
    for (let i = i0; i < i1; i++) {
      const at = pts[2 * i]!;
      const hand = set.some((h) => at > h.from && at < h.to);
      const on = sel !== null && i >= s0 && i < s1;
      if (crowded && !hand && !on) continue;
      g.beginPath();
      g.arc(X(secOf(at)), yOf(pts[2 * i + 1]!), on ? 6 : hand ? 5 : 4, 0, Math.PI * 2);
      g.fillStyle = on ? col("--md-text") : hand ? col("--md-blue") : col("--md-lane");
      g.fill();
      g.lineWidth = 1.75;
      g.strokeStyle = on ? col("--md-blue") : col("--md-text");
      g.stroke();
    }
    g.restore();
    for (const db of [6, -6, -12, -24]) words(`${db > 0 ? "+" : "−"}${Math.abs(db)} dB`, Math.round(yOf(100 * db)) - 6);
    words("0 dB", Math.round(yOf(0)) - 6);

    g.fillStyle = col("--md-line");
    g.fillRect(0, WAVE_H, W, 1);
    // The dips hang from the lane's top, 20 dB to its foot.
    g.fillStyle = col("--md-orange");
    const fpp = (len * FIT_FRAMES) / W;
    for (let x = 0; x < W; x++) {
      const i0 = Math.max(0, Math.floor(V.a * FIT_FRAMES + x * fpp));
      const i1 = Math.min(shape.length, Math.max(i0 + 1, Math.ceil(V.a * FIT_FRAMES + (x + 1) * fpp)));
      let d = 0;
      for (let i = i0; i < i1; i++) if (shape[i]! > d) d = shape[i]!;
      if (d <= 0) continue;
      // Faint where the hand's points are played instead of it.
      const at = atOf(V.a + (x / W) * len);
      g.globalAlpha = stretches.some((h) => at > h.from && at < h.to) ? 0.35 : 1;
      g.fillRect(x, LANE_TOP, 1, Math.max(1, Math.min(1, d / 20) * LANE_H));
    }
    g.globalAlpha = 1;
    for (const db of [10, 20]) {
      const y = Math.round(LANE_TOP + (db / 20) * LANE_H);
      g.fillStyle = col("--md-line");
      g.fillRect(0, y, W, 1);
      words(`dip ${db} dB`, y - 13);
    }
  }, [waves, shape, net, pts, stretches, sel, V.a, V.b, width, H, m.bypass, crowded]); // eslint-disable-line react-hooks/exhaustive-deps

  // The playhead moves without painting the stage again.
  useEffect(() => {
    const e = ph.current;
    if (!e) return;
    e.style.display = !run || now < V.a || now > V.b ? "none" : "block";
    e.style.left = `${((now - V.a) / len) * width - 1}px`;
  });

  const loopWait = useRef(0);
  const loopOver = (a: number, b: number) => p.onLoopSpan?.(t.id, { from: Math.round(from + a * rate), to: Math.round(from + b * rate) });
  const setView = (a: number, b: number) => {
    const l = clamp(b - a, Math.min(MIN_SPAN, dur), dur);
    const at = clamp(a, 0, dur - l);
    setSpan(l >= dur ? null : { a: at, b: at + l });
    if (!looping) return;
    window.clearTimeout(loopWait.current);
    loopWait.current = window.setTimeout(() => loopOver(at, at + l), LOOP_WAIT);
  };
  useEffect(() => () => window.clearTimeout(loopWait.current), []);
  const loopView = (on: boolean) => {
    window.clearTimeout(loopWait.current);
    setLooping(on);
    if (on) loopOver(V.a, V.b);
    else p.onLoopSpan?.(t.id, null);
  };

  // ---- The hand on the curve ----
  const editable = () => {
    if (v?.placed && v.points.length) return true;
    p.onRefuse?.("Smart-rider is still reading the channel. Its points can be moved as soon as it is ready.");
    return false;
  };
  const near = () => {
    p.onRefuse?.("The points lie too close together here. Scroll up over the curve to zoom in.");
    return false;
  };
  /** The channel's first sample and the one after its last. */
  const ends = [from, from + Math.round(dur * rate)] as const;
  /** The places on either side of points `a` to `b` of the curve: the change reaches that far. */
  const around = (c: readonly number[], a: number, b: number) => ({ from: a > 0 ? c[2 * a - 2]! : ends[0] - 1, to: 2 * b + 2 < c.length ? c[2 * b + 2]! : ends[1] + 1 });
  const commit = (label: string, d: Draft) => p.onEdit(`${label} · Gain curve · ${t.name}`, (q) => setFitPoints(q, t.id, m.id, d.points, d.from, d.to));
  const added = (c: readonly number[], at: number, val: number): { readonly draft: Draft; readonly i: number } | string => {
    const next = addLanePoint(c, at, gap, val);
    if (typeof next === "string") return next;
    const i = inView(next, Math.round(at), Math.round(at))[0];
    return { draft: { points: next, ...around(next, i, i) }, i };
  };
  /** Points `a` to `b` moved: one goes anywhere between its neighbours, several go up and down. */
  const moved = (c: readonly number[], a: number, b: number, dt: number, dv: number): Draft => {
    if (a === b) return { points: moveLanePoint(c, a, clamp(c[2 * a]! + dt, ends[0], ends[1]), c[2 * a + 1]! + dv, gap), ...around(c, a, b) };
    const points = c.slice();
    for (let i = a; i <= b; i++) points[2 * i + 1] = Math.round(clamp(c[2 * i + 1]! + dv, SMART_LANE_BOTTOM, SMART_LANE_TOP));
    return { points, ...around(c, a, b) };
  };
  const remove = (c: readonly number[], a: number, b: number) => {
    let points = c;
    for (let i = b; i >= a; i--) points = deleteLanePoint(points, i);
    setSel(null);
    commit(a === b ? "Remove a point" : `Remove ${b - a + 1} points`, { points, ...around(c, a, b) });
  };
  const byHand = sel && taken ? stretches.some((h) => h.from < sel.b + 1 && h.to > sel.a - 1) : stretches.length > 0;
  const reset = () => {
    const [a, b] = sel && taken ? [sel.a - 1, sel.b + 1] : [-Infinity, Infinity];
    setSel(null);
    p.onEdit(`${sel && taken ? "Reset selected points" : "Reset all points"} · Gain curve · ${t.name}`, (q) => freeFitPoints(q, t.id, m.id, a, b));
  };

  // The view follows the playhead, a page at a time, unless what is on screen loops.
  type Drag = { readonly kind: "points" | "add" | "select" | "view"; readonly x: number; readonly y: number; readonly a: number; readonly b: number; readonly base: readonly number[]; readonly first: number; readonly last: number; moved: boolean; draft: Draft | null };
  const drag = useRef<Drag | null>(null);
  useEffect(() => {
    if (!p.playing || looping || drag.current || sel || !span || now < 0 || now > dur) return;
    if (now <= V.b - 0.04 * len && now >= V.a) return;
    const a = clamp(now - 0.08 * len, 0, dur - len);
    if (a !== V.a) setSpan({ a, b: a + len });
  });

  const seek = (s: number) => run && p.onSeek?.(Math.round(from + clamp(s, 0, dur - 0.02) * rate));
  const place = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  const sOf = (x: number, w: number) => V.a + (x / w) * len;
  /** Whether a point is drawn: seen from afar only what the hand set or took is. */
  const shows = (i: number) => !crowded || (i >= s0 && i < s1) || stretches.some((h) => pts[2 * i]! > h.from && pts[2 * i]! < h.to);
  const pointAt = (x: number, y: number, w: number): number | null => {
    if (y > WAVE_H) return null;
    let best: number | null = null;
    let d = POINT_REACH;
    for (let i = i0; i < i1; i++) {
      if (!shows(i)) continue;
      const e = Math.hypot(((secOf(pts[2 * i]!) - V.a) / len) * w - x, yOf(pts[2 * i + 1]!) - y);
      if (e < d) {
        d = e;
        best = i;
      }
    }
    return best;
  };
  /** Whether the pointer is on the line: a steep one is taken from its side too. */
  const onLine = (x: number, y: number, w: number) => {
    if (y > WAVE_H) return false;
    let lo = Infinity;
    let hi = -Infinity;
    for (let d = -3; d <= 3; d++) {
      const q = yOf(gainAt(clamp(sOf(x + d, w), 0, dur)));
      lo = Math.min(lo, q);
      hi = Math.max(hi, q);
    }
    return y >= lo - LINE_REACH && y <= hi + LINE_REACH;
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus({ preventScroll: true });
    const q = place(e);
    if (!run) return;
    const i = pointAt(q.x, q.y, q.w);
    if (e.button === 2) {
      if (i === null) return void (crowded && onLine(q.x, q.y, q.w) && near());
      if (editable()) remove(pts, ...(i >= s0 && i < s1 ? ([s0, s1 - 1] as const) : ([i, i] as const)));
      return;
    }
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const line = i === null && onLine(q.x, q.y, q.w);
    const inside = line && taken > 1 && sel !== null && atOf(sOf(q.x, q.w)) >= sel.a && atOf(sOf(q.x, q.w)) <= sel.b;
    const kind = q.y > WAVE_H ? "view" : i !== null || inside ? "points" : line ? "add" : "select";
    const group = inside || (i !== null && i >= s0 && i < s1);
    const [first, last] = group ? [s0, s1 - 1] : [i ?? -1, i ?? -1];
    if ((kind === "points" || kind === "add") && !editable()) return;
    if (kind === "add" && crowded) return void near();
    if (kind === "points" && !group && i !== null) setSel({ a: pts[2 * i]!, b: pts[2 * i]! });
    drag.current = { kind, x: q.x, y: q.y, a: V.a, b: V.b, base: pts, first, last, moved: false, draft: null };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!run) return;
    const q = place(e);
    setHover({ x: q.x, y: q.y });
    const d = drag.current;
    if (!d) {
      e.currentTarget.style.cursor = q.y > WAVE_H ? "grab" : pointAt(q.x, q.y, q.w) !== null ? "move" : onLine(q.x, q.y, q.w) ? "copy" : "crosshair";
      return;
    }
    if (!d.moved && Math.hypot(q.x - d.x, q.y - d.y) < 4) return;
    d.moved = true;
    if (d.kind === "view") {
      const by = (-(q.x - d.x) / q.w) * (d.b - d.a);
      setView(d.a + by, d.b + by);
      return;
    }
    if (d.kind === "select") {
      const [a, b] = [sOf(Math.min(d.x, q.x), q.w), sOf(Math.max(d.x, q.x), q.w)];
      setSel({ a: atOf(clamp(a, 0, dur)), b: atOf(clamp(b, 0, dur)) });
      return;
    }
    const fine = e.altKey || e.shiftKey ? 0.2 : 1;
    const dt = ((q.x - d.x) / q.w) * len * rate * fine;
    const dv = (vOf(q.y) - vOf(d.y)) * fine;
    if (d.kind === "points") d.draft = moved(d.base, d.first, d.last, dt, dv);
    else {
      const s = sOf(d.x, q.w);
      const got = added(d.base, atOf(s), gainAt0.current(s));
      if (typeof got === "string") return;
      d.draft = { ...moved(got.draft.points, got.i, got.i, dt, dv), from: got.draft.from, to: got.draft.to };
    }
    setDraft(d.draft);
  };
  /** The curve as it was before the hand took it. */
  const gainAt0 = useRef<(s: number) => number>(() => 0);
  if (!draft) gainAt0.current = gainAt;
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const q = place(e);
    const s = clamp(sOf(d.x, q.w), 0, dur);
    setDraft(null);
    if (d.kind === "points") {
      if (!d.moved || !d.draft) return;
      const c = d.draft.points;
      setSel({ a: c[2 * d.first]!, b: c[2 * d.last]! });
      commit(d.first === d.last ? "Move a point" : `Move ${d.last - d.first + 1} points`, d.draft);
      return;
    }
    if (d.kind === "add") {
      const got = d.draft ?? added(d.base, atOf(s), gainAt0.current(s));
      if (typeof got === "string") return p.onRefuse?.(got);
      const next = "draft" in got ? got.draft : got;
      // The one point the change holds is the new one.
      const [i] = inView(next.points, next.from + 1, next.to);
      setSel({ a: next.points[2 * i]!, b: next.points[2 * i]! });
      commit("Add a point", next);
      return;
    }
    if (d.moved) {
      // A stretch without a point in it takes nothing.
      if (d.kind === "select" && taken === 0) setSel(null);
      return;
    }
    if (d.kind === "view" && q.y <= AXIS_TOP && shape) {
      const dip = dipAt(shape, Math.round(s * FIT_FRAMES));
      if (dip) return setSel({ a: atOf(dip[0] / FIT_FRAMES), b: atOf(dip[1] / FIT_FRAMES) });
    }
    setSel(null);
    seek(s);
  };
  const letGo = () => {
    if (drag.current?.kind === "select") setSel(null);
    drag.current = null;
    setDraft(null);
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    if (drag.current) return;
    const q = place(e);
    const k = e.deltaMode === 1 ? 16 : 1;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return setView(V.a + (e.deltaX * k * len) / q.w, V.b + (e.deltaX * k * len) / q.w);
    zoom(sOf(q.x, q.w), Math.exp(e.deltaY * k * 0.0015));
  };
  const zoom = (at: number, by: number) => {
    const l = clamp(len * by, Math.min(MIN_SPAN, dur), dur);
    const u = (at - V.a) / len;
    setView(at - u * l, at - u * l + l);
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const curveKeys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || !run || drag.current) return;
    const n = pts.length / 2;
    const fine = e.altKey || e.shiftKey;
    const arrow = e.key.startsWith("Arrow");
    if (e.key === "PageDown" || e.key === "PageUp") {
      if (!n) return;
      const next = e.key === "PageDown";
      if (e.shiftKey && taken && sel) {
        // ⇧ takes one more on that side.
        setSel(next ? { a: sel.a, b: pts[2 * Math.min(n - 1, s1)]! } : { a: pts[2 * Math.max(0, s0 - 1)]!, b: sel.b });
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const i = clamp(taken ? (next ? s1 : s0 - 1) : inView(pts, p.playhead, p.playhead)[0] - (next ? 0 : 1), 0, n - 1);
      const at = pts[2 * i]!;
      setSel({ a: at, b: at });
      const s = secOf(at);
      if (s < V.a || s > V.b) setView(s - len / 2, s + len / 2);
    } else if (taken && arrow) {
      const dv = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
      const dt = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (editable() && (dv || taken === 1)) {
        const d = moved(pts, s0, s1 - 1, dt * (fine ? 1 : 10) * gap, dv * (fine ? 10 : 100));
        if (JSON.stringify(d.points) !== JSON.stringify(pts)) {
          setSel({ a: d.points[2 * s0]!, b: d.points[2 * s1 - 2]! });
          commit(taken === 1 ? "Move a point" : `Move ${taken} points`, d);
        }
      }
    } else if (taken && (e.key === "Delete" || e.key === "Backspace")) {
      if (editable()) remove(pts, s0, s1 - 1);
    } else if (e.key === "Enter") {
      if (editable()) {
        const got = added(pts, p.playhead, gainAt(clamp(now, 0, dur)));
        if (typeof got === "string") p.onRefuse?.(got);
        else {
          const at = got.draft.points[2 * got.i]!;
          setSel({ a: at, b: at });
          commit("Add a point", got.draft);
        }
      }
    } else if (e.key === "Escape" && sel) setSel(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- The dials ----
  const dialWait = useRef(0);
  const turned = useRef(false);
  const letDials = useRef(() => undefined as void);
  letDials.current = () => {
    window.clearTimeout(dialWait.current);
    if (turned.current) p.onFitDials?.(t.id, null);
    turned.current = false;
  };
  const preview = (patch: Partial<FitDials> | null) => {
    window.clearTimeout(dialWait.current);
    if (patch) turned.current = true;
    // Let go, the step it makes comes first, so what is heard does not jump back in between.
    dialWait.current = window.setTimeout(() => (patch ? p.onFitDials?.(t.id, patch) : letDials.current()), patch ? DIAL_WAIT : 0);
  };
  useEffect(() => () => letDials.current(), []);
  const dial = (patch: Partial<FitDials>, label: string) => {
    p.onEdit(`${label} · Smart-rider · ${t.name}`, (q) => setFitDials(q, t.id, m.id, patch));
    letDials.current();
  };
  const knob = (key: keyof FitDials, label: string, tip: string, scale: number, lo: number, hi: number, step: number, fmt: (x: number) => string) => {
    const put = (x: number): Partial<FitDials> => ({ [key]: Math.round((x / scale) * 1_000) / 1_000 });
    return (
      <div data-guide={`fit-${key}`}>
        <PanKnob
          label={label}
          value={fit[key] * scale}
          min={lo * scale}
          max={hi * scale}
          step={step * scale}
          def={FIT_NEW[key] * scale}
          fmt={fmt}
          tip={tip}
          shiftFine
          testId={`fit-${key}`}
          onPreview={(x) => preview(x === null ? null : put(x))}
          onCommit={(x) => dial(put(x), label)}
          onReset={() => fit[key] !== FIT_NEW[key] && dial({ [key]: FIT_NEW[key] }, `Reset ${label}`)}
        />
      </div>
    );
  };
  const percent = (x: number) => `${Math.round(x)} %`;

  // ---- Original (X, B) and the difference (D), and the window's other keys ----
  const ca = p.compAudition;
  const heard: CompAudition["mode"] | null = ca?.strip === t.id && ca.module === m.id ? ca.mode : null;
  const latched = useRef(heard === "original");
  const held = useRef<"KeyB" | "KeyD" | null>(null);
  const hear = (x: CompAudition["mode"] | null) => p.onCompAudition?.(t.id, m.id, x);
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    const el = e.target as HTMLElement;
    if (drag.current) {
      // Nothing else happens while the hand is on the curve; Escape lets it go as it was.
      if (e.key === "Escape") letGo();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    if (e.code === "KeyB" || e.code === "KeyD" || (e.code === "KeyX" && !e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === "KeyX") {
        latched.current = !latched.current;
        if (!held.current) hear(latched.current ? "original" : null);
      } else {
        held.current = e.code;
        hear(e.code === "KeyB" ? "original" : "removed");
      }
      return;
    }
    const slider = el.closest('[role="slider"]') !== null;
    const k = e.key.toLowerCase();
    const arrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
    const zooms = el === canvas.current && (k === "+" || k === "=" || k === "-");
    if (!(k === "l" || k === "f" || (arrow && !slider) || zooms)) return;
    // ⇧ and a letter keeps its meaning in the app; ⇧ and an arrow is five seconds.
    if (e.shiftKey && !arrow && !zooms) return;
    e.preventDefault();
    e.stopPropagation();
    if (!run) return;
    if (zooms) return zoom(clamp(now, V.a, V.b), k === "-" ? 1.4 : 0.7);
    if (arrow) return void seek(now + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1));
    if (e.repeat) return;
    if (k === "l") loopView(!looping);
    else setView(0, dur);
  };
  const release = useRef(() => undefined as void);
  release.current = () => {
    if (!held.current) return;
    held.current = null;
    hear(latched.current ? "original" : null);
  };
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    const kd = (e: globalThis.KeyboardEvent) => keys.current(e);
    const ku = (e: globalThis.KeyboardEvent) => (e.code === held.current ? release.current() : undefined);
    const blur = () => release.current();
    el?.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", blur);
    return () => {
      el?.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", blur);
    };
  }, []);
  // A button that rests takes the focus with it: it goes back to the window, so the next key is still
  // the window's and never the Desk's behind it.
  const inside = useRef(false);
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>('[role="dialog"]');
    if (!el) return;
    const on = (e: FocusEvent) => { inside.current = el.contains(e.target as Node); };
    document.addEventListener("focusin", on);
    inside.current = el.contains(document.activeElement);
    return () => document.removeEventListener("focusin", on);
  }, []);
  useLayoutEffect(() => {
    const id = requestAnimationFrame(() => {
      if (inside.current && document.activeElement === document.body) root.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [state, run !== null]);

  const words = v?.parts?.total ? "Looking for noise" : "Levelling";
  const part = v?.parts?.total ? 0.1 + (0.88 * v.parts.done) / v.parts.total : 0.04;
  const at = hover && width ? clamp(V.a + (hover.x / width) * len, 0, dur) : null;
  const chip = heard === "original" ? "Original" : heard === "removed" ? "the difference" : state === "ready" ? `ready: ${stats?.dips ?? 0} dips` : state === "working" ? "reading…" : state === "failed" ? "failed" : "nothing to read";
  const picked = taken === 1 ? `Point ${s0 + 1} of ${pts.length / 2}: ${dbText(pts[2 * s0 + 1]!)} at ${fitClock(secOf(pts[2 * s0]!), 2)}.` : taken > 1 ? `${taken} points selected.` : "";
  const bar = <div className="md-fit-bar" role="progressbar" aria-label="Smart-rider reads the channel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><i style={{ width: `${Math.round(part * 100)}%` }} /></div>;

  return (
    <div className="md-fitted" ref={root} data-testid="fitted" data-guide="fit-window" data-state={state}>
      <div className="md-fit-stage" style={{ height: H }} data-guide="fit-stage">
        <canvas
          ref={canvas}
          tabIndex={0}
          role="application"
          data-testid="fit-stage"
          aria-label={`The channel's gain curve over its waveform, and the dips under it. ${ready && stats ? `${pts.length / 2} points, ${stretches.length} stretch${stretches.length === 1 ? "" : "es"} set by hand, ${stats.dips} dips. ${picked}` : chip}`}
          aria-description="Click the curve to add a point, drag a point to move it, right-click to remove it. Page Up and Page Down go from point to point, the arrows move it, Enter adds one at the playhead, Delete removes it. Plus and minus zoom."
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={letGo}
          onPointerLeave={() => setHover(null)}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={curveKeys}
          onDoubleClick={(e) => run && place(e).y > WAVE_H && setView(0, dur)}
        />
        {hover && run && <div className="md-fit-hover" style={{ left: hover.x, height: AXIS_TOP }} />}
        <div className="md-loom-ph" ref={ph} style={{ height: AXIS_TOP, bottom: "auto" }} />
        {hover && run && at !== null && <div className="md-fit-tip" style={{ left: clamp(hover.x + 14, 0, Math.max(0, width - 150)), top: hover.y - 32 < 0 ? hover.y + 18 : hover.y - 32 }}>{`${fitClock(at, 2)}  ${dbText(gainAt(at))}`}</div>}
        {state === "working" && run && <div className="md-fit-again">{bar}<span data-testid="fit-busy">{words}</span></div>}
        {state === "working" && !run && <div className="md-fit-busy">{bar}<span data-testid="fit-busy">{words}</span></div>}
        {(state === "empty" || state === "failed") && <div className="md-fit-busy"><span role="alert">{v?.message ?? "The channel has no audio yet. Put a clip on it on the Deck."}</span></div>}
      </div>
      <div className="md-fit-row md-fit-legend" data-guide="fit-curve">
        <span aria-hidden="true"><i className="md-fit-auto" />gain, by Smart-rider</span>
        <span aria-hidden="true"><i className="md-fit-hand" />gain, by hand</span>
        <span aria-hidden="true"><i className="md-fit-dry" />before</span>
        <span aria-hidden="true"><i className="md-fit-rid" />after</span>
        <span aria-hidden="true"><i className="md-fit-dip" />dips</span>
        <span className="md-fit-how">Click the line to add a point, drag to move, right-click to remove.</span>
      </div>
      <div className="md-fit-row">
        <button className="md-wb md-primary" data-guide="fit-play" data-testid="fit-play" disabled={!run} onClick={() => p.onTogglePlay?.()}>{p.playing ? "Pause" : "Play"}</button>
        <label className="md-fit-check" data-guide="fit-loop"><input type="checkbox" data-testid="fit-loop" checked={looping} disabled={!run} onChange={(e) => loopView(e.currentTarget.checked)} /> Loop what is on screen</label>
        <button className="md-wb" data-guide="fit-whole" data-testid="fit-whole" disabled={!run} onClick={() => setView(0, dur)}>Whole channel</button>
        <button className="md-wb" data-guide="fit-reset" data-testid="fit-reset" aria-disabled={!byHand} onClick={reset}>{sel && taken ? "Reset selected points" : "Reset all points"}</button>
        <span className="md-fit-time" data-testid="fit-time">{fitClock(clamp(now, 0, dur))} / {fitClock(dur)}</span>
      </div>
      <div className="md-fit-foot">
        <div className="md-smart-dials">
          {knob("level", "Leveler", "how much the loudness is evened out, before the dips are read", 100, 0, 1, FIT_LEVEL_STEP, percent)}
          {knob("depth", "Depth", "how deep the dips go compared with what Smart-rider learned", 100, FIT_DEPTH[0], FIT_DEPTH[1], FIT_DEPTH_STEP, percent)}
          {knob("threshold", "Threshold", "leaves out dips shallower than this", 1, FIT_THRESHOLD[0], FIT_THRESHOLD[1], FIT_THRESHOLD_STEP, (x) => `${x.toFixed(1)} dB`)}
        </div>
        <div className="md-fit-side">
          <span className={`md-fit-chip md-fit-${state}`} role="status" data-guide="fit-state" data-testid="fit-state">{chip}</span>
          <div className="md-fit-stats" data-guide="fit-stats" data-testid="fit-stats">
            {stats && run ? (
              <>
                <div>Leveler {dbText(100 * levels.lo)} to {dbText(100 * levels.hi)}</div>
                <div>{stats.dips} dips, {(100 * stats.share).toFixed(1)}% of the time</div>
                <div>deepest dip {stats.deepest.toFixed(1)} dB</div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
