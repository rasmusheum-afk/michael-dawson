// The owner's Vocal-Rider as Smart-rider's window (docs/spec/modules/smart-rider.md, "The fitted
// rider"): the page in reference/fitted-rider, control for control. The channel is levelled, runs
// through one of four chains, and the fitted rider says how far each 5 ms goes down; Depth and
// Threshold shape that, and flags at the playhead correct it by ear. Times are the channel's own,
// from its first clip on, as the page's are the file's.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  activeFlags, clipAt, placesOf, removeFitFlag, setFitDials, setFitNote, setFitStrip,
  FIT_DEPTH, FIT_DEPTH_STEP, FIT_FRAMES, FIT_KINDS, FIT_MODEL, FIT_NOTE_MAX, FIT_STRIPS, FIT_THRESHOLD, FIT_THRESHOLD_STEP, FIT_TREES,
  type FitFlagKind, type FitStrip, type RiderFit, type RiderModule,
} from "@md/project";
import { FIT_BIN, FIT_GRID_LEAD, type FitRun } from "@md/graph";
import { TYPING } from "./LoomCompBody.tsx";
import { Slider } from "./Slider.tsx";
import { paintSetup, type WinProps } from "./windows.tsx";

const RATE = 48_000;
/** The page's stage, in pixels: the waveform, the dip lane (20 dB) and the time axis. */
const WAVE_H = 140;
const LANE_TOP = 148;
const LANE_H = 100;
const AXIS_TOP = 262;
/** The shortest stretch in view, seconds. */
const MIN_SPAN = 0.25;
/** Bins in one of the overview's. */
const COARSE = 8;
/** The dips follow a dial this long after it moved, and a loop its view, ms (the page's). */
const DIAL_WAIT = 140;
const LOOP_WAIT = 160;
const NOTE_WAIT = 900;

const FLAGS: readonly { readonly kind: FitFlagKind; readonly words: string }[] = [
  { kind: "remove", words: "Remove this dip" },
  { kind: "shallower", words: "Shallower" },
  { kind: "deeper", words: "Deeper" },
  { kind: "add", words: "Dip missing here" },
];

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** A time as the page writes it: 1:07.3. */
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

/** The page's chain note: what is done to the channel before the rider reads it. */
const chainNote = (strip: FitStrip) => (strip === 0 ? "No chain: the channel is only levelled to −23 LUFS, then the rider runs on it." : `Chain: ${FIT_STRIPS[strip]!.does}.`);

export function FittedBody(p: WinProps & { m: RiderModule & { readonly fit: RiderFit } }) {
  const t = p.track;
  const m = p.m;
  const fit = m.fit;
  const v = p.fitView?.(t.id) ?? null;
  const run = v?.run ?? null;
  const shape = v?.shape ?? null;
  const rate = v?.rate ?? p.project.rate;
  const from = v?.from ?? 0;
  const dur = run ? run.samples / RATE : 0;
  const state = v?.state ?? "empty";
  const ready = state === "ready" && shape !== null;
  const before = v?.before ?? false;

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  /** What is in view, seconds; null: the whole channel. */
  const [span, setSpan] = useState<{ a: number; b: number } | null>(null);
  const V = span && span.b <= dur + 1e-6 ? span : { a: 0, b: Math.max(MIN_SPAN, dur) };
  const len = V.b - V.a;
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [looping, setLooping] = useState(() => !!p.loopSpan?.(t.id));
  /** Dials under the hand; heard a moment after they moved. */
  const [turn, setTurn] = useState<{ depth?: number; threshold?: number } | null>(null);
  const now = (p.playhead - from) / rate;
  const depth = turn?.depth ?? fit.depth;
  const threshold = turn?.threshold ?? fit.threshold;

  const flags = useMemo(
    () => activeFlags(fit, t.clips).map((f) => ({ f, at: placesOf(t.clips, f.source, f.at).map((x) => (x - from) / rate) })).sort((x, y) => (x.at[0] ?? Infinity) - (y.at[0] ?? Infinity)),
    [fit, t.clips, from, rate],
  );
  const stats = useMemo(() => (shape ? fitStats(shape) : null), [shape]);
  const waves = useMemo<Waves | null>(() => {
    if (!run || !v?.grid) return null;
    const after = ridden(run, v.grid);
    let peak = 0;
    for (const x of run.shape) peak = Math.max(peak, Math.abs(x));
    return { before: run.shape, after, wideBefore: wide(run.shape), wideAfter: wide(after), peak: Math.max(peak, 4) };
  }, [run, v?.grid]);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
    if (!waves || !shape) return;
    // The waveforms, one column a pixel: before the rider in grey, with it over that.
    const mid = WAVE_H / 2;
    const amp = (mid * 0.92) / waves.peak;
    const coarse = (len * RATE) / W > 32 * FIT_BIN;
    const bin = coarse ? FIT_BIN * COARSE : FIT_BIN;
    const per = (len * RATE) / bin / W;
    const wave = (q: Int16Array, colour: string) => {
      g.fillStyle = colour;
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
    };
    wave(coarse ? waves.wideBefore : waves.before, col("--md-outline"));
    if (!m.bypass) wave(coarse ? waves.wideAfter : waves.after, col("--md-green"));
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
      if (d > 0) g.fillRect(x, LANE_TOP, 1, Math.max(1, Math.min(1, d / 20) * LANE_H));
    }
    for (const db of [5, 10, 15, 20]) {
      const y = Math.round(LANE_TOP + (db / 20) * LANE_H);
      g.fillStyle = col("--md-line");
      g.fillRect(0, y, W, 1);
      // On a patch of the lane's own colour, so the figures read over a dip.
      const words = `−${db} dB`;
      g.fillStyle = col("--md-lane");
      g.fillRect(1, y - 14, g.measureText(words).width + 7, 13);
      g.fillStyle = col("--md-text-2");
      g.fillText(words, 4, y - 13);
    }
    g.fillStyle = col("--md-red");
    // Flags at one place write their letters one under the other.
    const letters: number[] = [];
    for (const { f, at } of flags) {
      for (const s of at) {
        const x = Math.round(X(s));
        if (x < -2 || x > W + 2) continue;
        g.fillRect(x, 0, 2, AXIS_TOP);
        const row = letters.filter((q) => Math.abs(q - x) < 9).length;
        letters.push(x);
        g.fillText(FIT_KINDS[f.kind].letter, x + 4, 2 + row * 12);
      }
    }
  }, [waves, shape, flags, V.a, V.b, width, m.bypass]);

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
  // The view follows the playhead, a page at a time, unless what is on screen loops.
  const drag = useRef<{ x: number; a: number; b: number; moved: boolean } | null>(null);
  useEffect(() => {
    if (!p.playing || looping || drag.current || !span || now < 0 || now > dur) return;
    if (now <= V.b - 0.04 * len && now >= V.a) return;
    const a = clamp(now - 0.08 * len, 0, dur - len);
    if (a !== V.a) setSpan({ a, b: a + len });
  });

  const seek = (s: number) => run && p.onSeek?.(Math.round(from + clamp(s, 0, dur - 0.02) * rate));
  const place = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus({ preventScroll: true });
    if (!run || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, a: V.a, b: V.b, moved: false };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!run) return;
    const q = place(e);
    const d = drag.current;
    if (d) {
      if (Math.abs(e.clientX - d.x) > 4) d.moved = true;
      if (d.moved) {
        const by = (-(e.clientX - d.x) / q.w) * (d.b - d.a);
        setView(d.a + by, d.b + by);
      }
    }
    setHover({ x: q.x, y: q.y });
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const q = place(e);
    seek(V.a + (q.x / q.w) * len);
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    const q = place(e);
    zoom(V.a + (q.x / q.w) * len, Math.exp(e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.0015));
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

  // ---- The dials ----
  const dialWait = useRef(0);
  const turned = useRef(false);
  const preview = (patch: { depth?: number; threshold?: number } | null) => {
    window.clearTimeout(dialWait.current);
    setTurn(patch);
    if (!patch) {
      if (turned.current) p.onFitDials?.(t.id, null);
      turned.current = false;
      return;
    }
    turned.current = true;
    dialWait.current = window.setTimeout(() => p.onFitDials?.(t.id, patch), DIAL_WAIT);
  };
  const letDials = useRef(preview);
  letDials.current = preview;
  useEffect(() => () => letDials.current(null), []);
  const dial = (patch: { depth?: number; threshold?: number }, label: string) => {
    p.onEdit(`${label} · Smart-rider · ${t.name}`, (q) => setFitDials(q, t.id, m.id, patch));
    preview(null);
  };

  // ---- Flags, versions and keys ----
  const busy = state === "working";
  const flag = (kind: FitFlagKind) => p.onFitFlag?.(t.id, kind);
  const pick = (first: boolean) => p.onFitBefore?.(t.id, first);
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    const slider = el.closest('[role="slider"], input[type="range"]') !== null;
    const k = e.key.toLowerCase();
    const arrow = e.key === "ArrowLeft" || e.key === "ArrowRight";
    const zooms = el === canvas.current && (k === "+" || k === "=" || k === "-");
    if (!(["1", "2", "x", "s", "d", "m", "l", "f"].includes(k) || (arrow && !slider) || zooms)) return;
    // ⇧ and a letter or a digit keeps its meaning in the app; ⇧ and an arrow is five seconds.
    if (e.shiftKey && !arrow && !zooms) return;
    // These keys are the window's, also while it is busy and they do nothing.
    e.preventDefault();
    e.stopPropagation();
    if (!run || busy) return;
    if (zooms) return zoom(clamp(now, V.a, V.b), k === "-" ? 1.4 : 0.7);
    if (arrow) return void seek(now + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1));
    if (e.repeat) return;
    if (k === "1" || k === "2") pick(k === "1");
    else if (k === "l") loopView(!looping);
    else if (k === "f") setView(0, dur);
    else flag(FLAGS.find((x) => FIT_KINDS[x.kind].letter.toLowerCase() === k)!.kind);
  };
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    const kd = (e: KeyboardEvent) => keys.current(e);
    el?.addEventListener("keydown", kd);
    return () => el?.removeEventListener("keydown", kd);
  }, []);
  // A flag's row that goes, or a button that rests, takes the focus with it: it goes back to the
  // window, so the next key is still the window's and never the Desk's behind it.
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
    const back = () => {
      if (inside.current && document.activeElement === document.body) root.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    };
    back(); // a row that went
    const id = requestAnimationFrame(back); // a button now at rest
    return () => cancelAnimationFrame(id);
  }, [flags.length, state, v?.saving, run !== null]);
  /** ↑ ↓ go through a row of choices; ← → stay the playhead's, as on the page. */
  const choose = (e: React.KeyboardEvent<HTMLElement>, n: number, at: number, go: (i: number) => void) => {
    const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const i = (at + d + n) % n;
    go(i);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[i]?.focus();
  };
  const chain = (i: number) => i !== fit.strip && p.onEdit(`${FIT_STRIPS[i]!.name} · Smart-rider · ${t.name}`, (q) => setFitStrip(q, t.id, m.id, i as FitStrip));

  // ---- Notes: one for each file, the one under the playhead ----
  const under = clipAt(t.clips, p.playhead) ?? [...t.clips].sort((a, b) => a.start - b.start)[0] ?? null;
  const source = under?.source ?? null;
  const files = new Set(t.clips.map((c) => c.source)).size;
  const fileName = source ? (p.project.pool.find((x) => x.id === source)?.name ?? null) : null;

  const words = v?.parts?.total ? "Looking for noise" : fit.strip === 0 ? "Levelling" : `Levelling, then running the ${FIT_STRIPS[fit.strip]!.name.split(" ")[0]!.toLowerCase()} chain`;
  const part = v?.parts?.total ? 0.1 + (0.88 * v.parts.done) / v.parts.total : 0.04;
  const at = hover && width ? V.a + (hover.x / width) * len : null;
  const under5 = at !== null && shape ? (shape[clamp(Math.round(at * FIT_FRAMES), 0, shape.length - 1)] ?? 0) : 0;
  const chip = state === "ready" ? `ready: ${stats?.dips ?? 0} dips` : state === "working" ? "working…" : state === "failed" ? "failed" : "nothing to read";

  return (
    <div className="md-fitted" ref={root} data-testid="fitted" data-guide="fit-window" data-state={state}>
      <div className="md-fit-row">
        <div className="md-loom-ab" role="radiogroup" aria-label="Chain" data-guide="fit-chain" onKeyDown={(e) => choose(e, FIT_STRIPS.length, fit.strip, chain)}>
          {FIT_STRIPS.map((s, i) => <button key={s.name} role="radio" aria-checked={fit.strip === i} title={s.does} data-testid={`fit-chain-${i}`} onClick={() => chain(i)}>{s.name}</button>)}
        </div>
        <span className={`md-fit-chip md-fit-${state}`} role="status" data-guide="fit-state" data-testid="fit-state">{chip}</span>
        <span className="md-fit-hint" data-testid="fit-chain-note">{chainNote(fit.strip)}</span>
      </div>
      <div className="md-fit-stage" data-guide="fit-stage">
        <canvas
          ref={canvas}
          tabIndex={0}
          role="application"
          data-testid="fit-stage"
          aria-label={`The channel before and with the rider, its dips and your flags. ${ready && stats ? `${stats.dips} dips, the deepest ${stats.deepest.toFixed(1)} dB, ${flags.length} flag${flags.length === 1 ? "" : "s"}.` : chip}`}
          aria-description="Click seeks, a drag moves along, the wheel zooms, a double-click shows the whole channel. Left and Right move the playhead a second, plus and minus zoom."
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => { drag.current = null; }}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={() => run && setView(0, dur)}
        />
        {hover && run && <div className="md-fit-hover" style={{ left: hover.x, height: AXIS_TOP }} />}
        <div className="md-loom-ph" ref={ph} style={{ height: AXIS_TOP, bottom: "auto" }} />
        {hover && run && at !== null && <div className="md-fit-tip" style={{ left: clamp(hover.x + 12, 0, Math.max(0, width - 170)), top: hover.y - 28 < 0 ? hover.y + 14 : hover.y - 28 }}>{fitClock(at, 2)}{under5 > 0 ? `  dip −${under5.toFixed(1)} dB` : "  no dip"}</div>}
        {busy && (
          <div className="md-fit-busy">
            <div className="md-fit-bar" role="progressbar" aria-label="Smart-rider reads the channel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><i style={{ width: `${Math.round(part * 100)}%` }} /></div>
            <span data-testid="fit-busy">{words}</span>
          </div>
        )}
        {(state === "empty" || state === "failed") && <div className="md-fit-busy"><span role="alert">{v?.message ?? "The channel has no audio yet. Put a clip on it on the Deck."}</span></div>}
      </div>
      <div className="md-fit-row md-fit-legend" aria-hidden="true">
        <span><i className="md-fit-dry" />as heard before the rider</span>
        <span><i className="md-fit-rid" />with the rider</span>
        <span><i className="md-fit-dip" />dip depth (dB, up to 20)</span>
        <span><i className="md-fit-flag" />your flags</span>
      </div>
      <div className="md-fit-row">
        <button className="md-wb md-primary" data-guide="fit-play" data-testid="fit-play" disabled={!run} onClick={() => p.onTogglePlay?.()}>{p.playing ? "Pause" : "Play"}</button>
        <div className="md-loom-ab" role="radiogroup" aria-label="Which version you hear" data-guide="fit-ab" onKeyDown={(e) => choose(e, 2, before ? 0 : 1, (i) => pick(i === 0))}>
          <button role="radio" aria-checked={before} data-testid="fit-before" onClick={() => pick(true)}><kbd>1</kbd> Before</button>
          <button role="radio" aria-checked={!before} data-testid="fit-with" onClick={() => pick(false)}><kbd>2</kbd> With rider</button>
        </div>
        <label className="md-fit-check" data-guide="fit-loop"><input type="checkbox" data-testid="fit-loop" checked={looping} disabled={!run} onChange={(e) => loopView(e.currentTarget.checked)} /> Loop what is on screen</label>
        <button className="md-wb" data-guide="fit-whole" data-testid="fit-whole" disabled={!run} onClick={() => setView(0, dur)}>Whole file</button>
        <span className="md-fit-time" data-testid="fit-time">{fitClock(clamp(now, 0, dur))} / {fitClock(dur)}</span>
      </div>
      <div className="md-fit-dials">
        <Dial label="Depth" guide="fit-depth" testId="fit-depth" hint="how deep the dips go compared with what the rider learned" value={depth * 100} min={FIT_DEPTH[0] * 100} max={FIT_DEPTH[1] * 100} step={FIT_DEPTH_STEP * 100} neutral={100} text={(x) => `${Math.round(x)}%`}
          onPreview={(x) => preview(x === null ? null : { depth: Math.round(x) / 100 })} onCommit={(x) => dial({ depth: Math.round(x) / 100 }, "Depth")} />
        <Dial label="Threshold" guide="fit-threshold" testId="fit-threshold" hint="ignore dips shallower than this" value={threshold} min={FIT_THRESHOLD[0]} max={FIT_THRESHOLD[1]} step={FIT_THRESHOLD_STEP} neutral={1} text={(x) => `${x.toFixed(1)} dB`}
          onPreview={(x) => preview(x === null ? null : { threshold: x })} onCommit={(x) => dial({ threshold: x }, "Threshold")} />
        <div className="md-fit-stats" data-guide="fit-stats" data-testid="fit-stats">
          {stats && run ? (
            <>
              <div>{stats.dips} dips, {(100 * stats.share).toFixed(1)}% of the time</div>
              <div>deepest {stats.deepest.toFixed(1)} dB</div>
              <div>file {fitClock(dur)}, {run.windows} window{run.windows === 1 ? "" : "s"}</div>
            </>
          ) : null}
        </div>
      </div>
      <div className="md-fit-row" role="group" aria-label="Flags" data-guide="fit-flags">
        <span className="md-fit-hint">While you listen, mark what is wrong at the playhead:</span>
        {FLAGS.map((x) => <button key={x.kind} className="md-wb" data-testid={`fit-flag-${x.kind}`} aria-keyshortcuts={FIT_KINDS[x.kind].letter} disabled={!ready} onClick={() => flag(x.kind)}>{x.words} <kbd aria-hidden="true">{FIT_KINDS[x.kind].letter}</kbd></button>)}
        <label className="md-fit-check"><input type="checkbox" data-testid="fit-use-flags" checked={fit.useFlags} onChange={(e) => {
          const on = e.currentTarget.checked;
          p.onEdit(`${on ? "Hear" : "Do not hear"} my flags · Smart-rider · ${t.name}`, (q) => setFitDials(q, t.id, m.id, { useFlags: on }));
        }} /> hear my flags</label>
      </div>
      <div className="md-fit-flags" role="list" aria-label="Your flags" data-guide="fit-list" data-testid="fit-list">
        {flags.length === 0 && <p className="md-fit-hint">No flags yet. Press X, S, D or M while the file plays, or use the buttons above.</p>}
        {flags.map(({ f, at: places }) => {
          const s = places[0];
          const when = s === undefined ? "cut away" : fitClock(s, 2);
          return (
            <div className="md-fit-one" role="listitem" key={f.id}>
              <button className="md-fit-when" disabled={s === undefined} aria-label={`Go to the flag at ${when}`} onClick={() => {
                if (s === undefined) return;
                seek(s);
                if (s < V.a || s > V.b) setView(s - len / 2, s + len / 2);
              }}>{when}</button>
              <b>{FIT_KINDS[f.kind].name}</b>
              <span>{Math.max(0, ...f.was).toFixed(1)} dB → {Math.max(0, ...f.dips).toFixed(1)} dB</span>
              <button className="md-fit-x" title="Take this flag back" aria-label={`Take back the flag at ${when}, ${FIT_KINDS[f.kind].name}`} onClick={() => p.onEdit(`Take back a flag · Smart-rider · ${t.name}`, (q) => removeFitFlag(q, t.id, m.id, f.id))}>×</button>
            </div>
          );
        })}
      </div>
      <details className="md-fit-note" data-guide="fit-note">
        <summary data-testid="fit-note-open">Notes for Claude about this file (optional)</summary>
        {source && files > 1 && <p className="md-fit-hint">About {fileName ?? "the file"} under the playhead.</p>}
        {source && <Note key={source} saved={fit.notes.find((n) => n.source === source)?.text ?? ""} onSave={(text) => p.onEdit(`Note · Smart-rider · ${t.name}`, (q) => setFitNote(q, t.id, m.id, source, text, Date.now()))} />}
      </details>
      <div className="md-fit-row" data-guide="fit-save">
        <button className="md-wb" data-testid="fit-save-rider" disabled={!ready} aria-disabled={v?.saving} onClick={() => p.onFitSave?.(t.id, "rider")}>Save with rider</button>
        <button className="md-wb" data-testid="fit-save-before" disabled={!ready} aria-disabled={v?.saving} onClick={() => p.onFitSave?.(t.id, "before")}>Save before the rider</button>
        <button className="md-wb" data-testid="fit-save-flags" disabled={fit.flags.length === 0 && fit.notes.length === 0} aria-disabled={v?.saving} onClick={() => p.onFitSave?.(t.id, "flags")}>Save flags and notes</button>
        {run && <span className="md-fit-hint" data-testid="fit-save-note">Levelled to −23 LUFS first ({run.inGainDb >= 0 ? "+" : ""}{run.inGainDb.toFixed(1).replace("-", "−")} dB){run.limited ? ", limited by the −1 dBFS peak" : ""}. A save is a mono, 16-bit, 48 kHz WAV.</span>}
      </div>
      <p className="md-fit-hint">Fitted rider {FIT_MODEL}: {FIT_TREES} trees, fitted to your decisions on 75 clips.</p>
    </div>
  );
}

function Dial(p: { label: string; guide: string; testId: string; hint: string; value: number; min: number; max: number; step: number; neutral: number; text(v: number): string; onPreview(v: number | null): void; onCommit(v: number): void }) {
  return (
    <div className="md-fit-dial" data-guide={p.guide}>
      <div className="md-fit-dl" aria-hidden="true"><span>{p.label}</span><output>{p.text(p.value)}</output></div>
      <Slider className="md-hbar md-loom-sl" label={p.label} tip={p.hint} testId={p.testId} value={p.value} min={p.min} max={p.max} step={p.step} fine={p.step} neutral={p.neutral} text={p.text} onPreview={p.onPreview} onCommit={p.onCommit}><i /></Slider>
      <span className="md-fit-hint">{p.hint}</span>
    </div>
  );
}

/** A note is saved a moment after the typing stops, or when the field is left. */
function Note(p: { saved: string; onSave(text: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const wait = useRef(0);
  const last = useRef<string | null>(null);
  const save = useRef(() => undefined as void);
  save.current = () => {
    window.clearTimeout(wait.current);
    const text = last.current;
    last.current = null;
    if (text !== null && text !== p.saved) p.onSave(text);
  };
  useEffect(() => () => save.current(), []);
  return (
    <textarea
      rows={3}
      maxLength={FIT_NOTE_MAX}
      data-testid="fit-note"
      aria-label="Notes for Claude about this file"
      placeholder="Anything that is not just a dip: where it sounds good, where it sounds wrong, what you expected."
      value={draft ?? p.saved}
      onChange={(e) => {
        setDraft(e.currentTarget.value);
        last.current = e.currentTarget.value;
        window.clearTimeout(wait.current);
        wait.current = window.setTimeout(() => save.current(), NOTE_WAIT);
      }}
      onBlur={() => {
        save.current();
        setDraft(null);
      }}
    />
  );
}
