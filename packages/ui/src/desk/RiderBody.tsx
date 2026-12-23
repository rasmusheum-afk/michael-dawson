// Smart-rider's window after the owner's loudness leveler artifact ("Loom: loudness leveler";
// owner's notes, 2026-12-10; docs/spec/modules/smart-rider.md; draft pp. 67–69). Laid out as the
// artifact: on the left the lanes (waveform, momentary loudness with the mean, gain), the
// transport and the figures; on the right Leveling, the artifact's five settings. Smart-rider's
// own parts follow (owner's list, 2026-12-20): Speed and Tail-lift, Balance for sibilance and breaths, Amount and Range; the curve, pops and clicks and the fine dials wait under Detail. Then the
// events to review (N and P step, Return pins a ride as it is, Delete pins it flat, ⌥-click gives
// a pinned one back). The lanes and figures show the whole ride as the mix plays it. There is no
// Render and no Download: the analysis runs by itself after a change and the ride plays at the
// fader. X switches Original and Processed; hold B to hear the channel without its ride, D to
// hear only what the ride removes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { rideNode } from "@md/graph";
import {
  useNewSmart as withNewSmart, acceptEvent, detectorOf, dismissEvent, isPinned, LEVELER_DEFAULTS, LEVELER_NEW, LEVELER_RANGE_DB, refuse, restorePin, rideClock, RIDE_KIND_NAMES, RIDER_BALANCE_DB, RIDER_BALANCE_RANGE, RIDER_BREATH_EXTRA_DB, RIDER_DEFAULTS, RIDER_DROP_MS, ENGINE_DROP_MS, RIDER_RANGE_DB, RIDER_SPEEDS, RIDER_TAIL_LIFT_DB, RIDER_TAIL_LIFT_RANGE, pinnedDepth, rideSum, setEventDepth, setRider, shownEvents,
  type RideDetectorName, type RideEvent, type RideLevel, type RiderLeveler, type RiderModule,
} from "@md/project";
import { Swatch, TYPING } from "./LoomCompBody.tsx";
import { Slider } from "./Slider.tsx";
import { NumberField, paintSetup, type WinProps } from "./windows.tsx";

const DETECTORS: readonly { key: RideDetectorName; name: string; colour: string; what: string }[] = [
  { key: "transients", name: "Pops and clicks", colour: "--md-amber", what: "Dips short bursts. Each dip starts ahead of its burst by the burst's own rise. Off on a new Smart-rider: the Compressor and the clip tools handle most of them." },
  { key: "nontonal", name: "Sibilance and breaths", colour: "--md-teal", what: "Ducks “s”, “sh”, “t” and breaths a little extra, against the singing around them." },
  { key: "tonal", name: "Leveling", colour: "--md-purple", what: "Brings loud and quiet passages of the singing or playing closer together, lowering before raising." },
];

const GLYPH: Readonly<Record<RideEvent["kind"], string>> = { pop: "P", click: "C", sibilant: "S", breath: "B", phrase: "L", tail: "T" };

/** Tick heights per detector in the Gain lane and the ride row, so shape tells them apart too. */
export const TICK_H: Readonly<Record<RideDetectorName, number>> = { transients: 9, nontonal: 6, tonal: 3 };

/** The Leveler's settings, with the artifact's ranges and steps. Leveling amount stays in view;
 *  the curve's own settings wait under Detail (owner's list, 2026-12-20: "hide Bézier settings
 *  behind options"). */
type LevRow = { readonly k: keyof RiderLeveler; readonly label: string; readonly lo: number; readonly hi: number; readonly step: number; readonly fine: number; readonly text: (v: number) => string; readonly small: string };
const AMOUNT: LevRow = { k: "deviation", label: "Leveling amount", lo: 1.5, hi: 8, step: 0.5, fine: 0.1, text: (v) => `÷${Number(v.toFixed(1))}`, small: "How much closer loud and quiet passages come: ÷3 leaves a third of the difference." };
const CURVE: readonly LevRow[] = [
  { k: "spacingMs", label: "Curve point spacing", lo: 2, hi: 200, step: 1, fine: 1, text: (v) => `${v} ms`, small: "How often the curve may turn. Wider is slower and smoother." },
  { k: "tension", label: "Curve smoothness", lo: 0, hi: 1.5, step: 0.05, fine: 0.01, text: (v) => v.toFixed(2), small: "0 is straight lines between points, 1 a smooth curve." },
  { k: "lookaheadMs", label: "Look-ahead", lo: 0, hi: 200, step: 1, fine: 1, text: (v) => `${v} ms`, small: "Moves every change this much earlier, so it is in place when the sound arrives." },
  { k: "windowMs", label: "Loudness window", lo: 100, hi: 400, step: 50, fine: 10, text: (v) => `${v} ms`, small: "How much sound each loudness reading spans. 400 ms is momentary loudness; shorter reacts faster." },
];

const STATUS = { hatched: "Waiting to analyse: runs 250 ms after the last change.", progress: "Measuring loudness every millisecond and building the ride…", outlined: "Measuring loudness every millisecond and building the ride…", solid: "Ready." } as const;

const minus = (s: string) => s.replace("-", "−");
const sign = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)}`;
const sg = (v: number, d = 1) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function RiderBody(p: WinProps & { m: RiderModule }) {
  const t = p.track;
  const m = p.m;
  const v = p.riderView?.(t.id) ?? null;
  const lanesView = p.riderLanes?.(t.id) ?? null;
  const view = lanesView?.view ?? null;
  const rate = v?.rate ?? lanesView?.rate ?? 48_000;
  const n = view ? view.level.length : 0;
  // The lanes hold the whole song from its first sample; they show it from where the project
  // starts, as the Compressor's do.
  const startMs = view && lanesView ? Math.max(0, Math.min(n - 1, Math.round((lanesView.from * 1000) / rate))) : 0;
  // The events as the ride uses them: Balance sets the sibilants' and breaths' dips, Tail-lift the
  // tails' lifts.
  const events = useMemo(() => (v?.events ? shownEvents(m, v.events) : null), [v?.events, m.balanceDb, m.tailLiftDb]); // eslint-disable-line react-hooks/exhaustive-deps
  const lev = m.leveler ?? null;
  const [draft, setDraft] = useState<Partial<RiderLeveler> | null>(null);
  const shownLev: RiderLeveler | null = lev ? { ...lev, ...draft } : null;
  const [filter, setFilter] = useState<RideEvent["kind"] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  // A switched-off detector's events stay found (its switch only scales the ride) but are not listed.
  const shown = useMemo(() => (events ?? []).map((e, i) => ({ e, i })).filter((x) => m[detectorOf(x.e.kind)].on && (filter === null || x.e.kind === filter)), [events, filter, m]);
  const picked = sel !== null && events ? (events[sel] ?? null) : null;
  useEffect(() => {
    if (sel !== null && (!events || sel >= events.length)) setSel(null);
  }, [events, sel]);
  const edit = (label: string, f: Parameters<WinProps["onEdit"]>[1]) => p.onEdit(`${label} · Smart-rider · ${t.name}`, f);
  const at = (e: RideEvent) => `${RIDE_KIND_NAMES[e.kind]} at ${rideClock(e.start, rate)}`;
  const level: RideLevel | null = v?.level ? { gain: v.level.gain, rate } : null;
  const scale = (e: RideEvent) => {
    const d = m[detectorOf(e.kind)];
    return d.on ? m.intensity * d.trim : 0;
  };
  // The ride without pins before Range holds it (the Leveler's curve and every event), to tell a
  // pinned event's own ride from the rest of the ride around it.
  const sum = useMemo(() => (events ? rideSum(m, events, undefined, level) : null), [m, events, v?.level]); // eslint-disable-line react-hooks/exhaustive-deps
  // An event's own ride at its deepest, on top of the rest of the ride there: what "Ride at its
  // deepest" sets, read back from a pin. A dismissed event's is 0.
  const own = (e: RideEvent) => Math.round((isPinned(m, e) && sum ? pinnedDepth(m, e, sum, v?.curve ?? []) : e.depthDb * scale(e)) * 10) / 10;
  const step = (dir: 1 | -1) => {
    if (!shown.length) return;
    const k = shown.findIndex((x) => x.i === sel);
    const next = shown[k < 0 ? (dir > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, k + dir))]!;
    setSel(next.i);
    p.onSeek?.(Math.max(0, next.e.lead));
  };
  const accept = (e: RideEvent) => events && edit(`Accept ride · ${at(e)}`, (q) => acceptEvent(q, t.id, m, events, e, level));
  const dismiss = (e: RideEvent) => events && edit(`Dismiss ride · ${at(e)}`, (q) => dismissEvent(q, t.id, m, events, e, level));
  const restore = (e: RideEvent) => edit(`Give back ride at ${rideClock(e.start, rate)}`, (q) => restorePin(q, t.id, m.id, Math.round(e.start)));

  const lanes = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  /** The visible span in milliseconds (the artifact's V). */
  const [span, setSpan] = useState<{ a: number; b: number } | null>(null);
  const V = span && span.a >= startMs && span.b <= n ? span : { a: startMs, b: Math.max(startMs + 1, n) };
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = lanes.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The lanes, drawn when what they show changes.
  const sk = picked ? picked.start : -1;
  useEffect(() => {
    const c = lanes.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    const k = h / 440;
    const lh = Math.round(150 * k);
    const gap = Math.round(12 * k);
    const L: readonly (readonly [number, number, string])[] = [
      [0, lh, "Waveform"],
      [lh + gap, lh, "Momentary loudness (LUFS)"],
      [2 * (lh + gap), h - 2 * (lh + gap), "Gain (dB)"],
    ];
    g.font = `12px ${css("--md-sans")}`;
    g.textBaseline = "top";
    for (const [y, hh, title] of L) {
      g.globalAlpha = 0.35;
      g.fillStyle = css("--md-line");
      g.fillRect(0, y, w, hh);
      g.globalAlpha = 1;
      g.fillStyle = css("--md-text-3");
      g.fillText(title, 8, y + 6);
    }
    if (!view || n === 0) {
      g.textAlign = "center";
      g.fillStyle = css("--md-text-3");
      g.fillText(lanesView?.message ?? "Measuring the channel's loudness every millisecond…", w / 2, h / 2);
      g.textAlign = "left";
      return;
    }
    const atPx = (i: number) => Math.floor(V.a + ((V.b - V.a) * i) / w);
    const upto = (i: number) => Math.max(atPx(i) + 1, Math.floor(V.a + ((V.b - V.a) * (i + 1)) / w));
    const wave = (lo: Float32Array, hi: Float32Array, colour: string, alpha: number) => {
      const mid = L[0]![0] + lh / 2 + 3 * k;
      const sc = 64 * k;
      g.fillStyle = colour;
      g.globalAlpha = alpha;
      for (let i = 0; i < w; i++) {
        let mn = 0;
        let mx = 0;
        for (let j = atPx(i), e = Math.min(n, upto(i)); j < e; j++) {
          if (lo[j]! < mn) mn = lo[j]!;
          if (hi[j]! > mx) mx = hi[j]!;
        }
        g.fillRect(i, mid - mx * sc, 1, Math.max(1, (mx - mn) * sc));
      }
      g.globalAlpha = 1;
    };
    // The original faint behind, the processed solid in front.
    wave(view.inLo, view.inHi, css("--md-orange"), 0.4);
    wave(view.outLo, view.outHi, css("--md-teal"), 0.85);
    // The pixel's mean of a per-millisecond lane (the artifact's pv).
    const pv = (arr: Float32Array, i: number): number | null => {
      const a = atPx(i);
      const b = upto(i);
      if (a < 0 || a >= arr.length) return null;
      const q = Math.max(1, (b - a) >> 4);
      let sum = 0;
      let cnt = 0;
      for (let j = a; j < Math.min(b, arr.length); j += q) {
        sum += arr[j]!;
        cnt++;
      }
      return sum / cnt;
    };
    const line = (arr: Float32Array, colour: string, lw: number, Y: (x: number) => number, dash: readonly number[] = []) => {
      g.strokeStyle = colour;
      g.lineWidth = lw;
      g.setLineDash(dash as number[]);
      g.beginPath();
      let on = false;
      for (let i = 0; i < w; i++) {
        const x = pv(arr, i);
        if (x === null) {
          on = false;
          continue;
        }
        if (on) g.lineTo(i, Y(x));
        else g.moveTo(i, Y(x));
        on = true;
      }
      g.stroke();
      g.setLineDash([]);
    };
    // The artifact's loudness lane: 14 LU below the mean to 8 above, the mean dashed and named.
    const lo = view.mean - 14;
    const hi = view.mean + 8;
    const ly = L[1]![0];
    const Y = (x: number) => ly + lh - Math.max(0, Math.min(1, (x - lo) / (hi - lo))) * lh;
    g.setLineDash([5, 5]);
    g.strokeStyle = css("--md-text-3");
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, Y(view.mean));
    g.lineTo(w, Y(view.mean));
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = css("--md-text-3");
    g.textAlign = "right";
    g.fillText(`mean ${minus(view.mean.toFixed(1))}`, w - 8, Y(view.mean) - 15);
    g.textAlign = "left";
    line(view.level, css("--md-orange"), 1.2, Y, [6, 4]);
    line(view.levelOut, css("--md-teal"), 2, Y);
    // The ride, around 0 dB, as wide as its largest move and at least ±3 dB.
    const gy = L[2]![0];
    const gh = L[2]![1];
    const gm = Math.max(3, -view.gainMin, view.gainMax);
    const Yg = (x: number) => gy + gh / 2 - (x / gm) * (gh / 2 - 8);
    g.strokeStyle = css("--md-text-3");
    g.globalAlpha = 0.5;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, Yg(0));
    g.lineTo(w, Yg(0));
    g.stroke();
    g.globalAlpha = 1;
    g.shadowColor = css("--md-pink");
    g.shadowBlur = 8;
    line(view.gain, css("--md-pink"), 2, Yg);
    g.shadowBlur = 0;
    g.fillStyle = css("--md-text-3");
    g.textAlign = "right";
    g.fillText(`±${gm.toFixed(1)} dB`, w - 8, gy + 6);
    g.textAlign = "left";
    // What Smart-rider found, as ticks along the bottom of the Gain lane (taller for pops and
    // clicks than for sibilants and breaths), and pinned regions as a solid bar with a pin.
    const xOf = (s: number) => (((s * 1000) / rate - V.a) / (V.b - V.a)) * w;
    const base = gy + gh - 4;
    for (const pin of m.pins) {
      const x0 = xOf(pin.from);
      const x1 = xOf(pin.to);
      if (x1 < 0 || x0 > w) continue;
      g.fillStyle = css("--md-text-2");
      g.fillRect(x0, base + 1, Math.max(3, x1 - x0), 3);
      g.beginPath();
      g.arc(x0, base + 2, 3, 0, Math.PI * 2);
      g.fill();
    }
    let lastGlyph = -99;
    g.font = `9px ${css("--md-sans")}`;
    for (const e of events ?? []) {
      const dk = detectorOf(e.kind);
      if (!m[dk].on) continue;
      const x0 = xOf(e.start);
      const x1 = xOf(e.end);
      if (x1 < 0 || x0 > w) continue;
      const tall = TICK_H[dk] + (e.start === sk ? 4 : 0);
      g.fillStyle = css(DETECTORS.find((d) => d.key === dk)!.colour);
      g.fillRect(x0, base - tall, Math.max(2, x1 - x0), tall);
      if (e.kind !== "phrase" && x0 - lastGlyph > 10) {
        g.fillText(GLYPH[e.kind], x0 + 3, base - tall - 11);
        lastGlyph = x0;
      }
    }
  }, [view, V.a, V.b, width, events, m, sk, rate, lanesView?.message]); // eslint-disable-line react-hooks/exhaustive-deps

  // The playhead, moved without redrawing the lanes.
  const posMs = (p.playhead * 1000) / rate;
  useEffect(() => {
    const e = ph.current;
    if (!e) return;
    const f = (posMs - V.a) / (V.b - V.a);
    e.style.display = !view || f < 0 || f > 1 ? "none" : "block";
    e.style.left = `${f * 100}%`;
  });

  const zoom = (f: number, by: number) => {
    const c = V.a + (V.b - V.a) * f;
    const len = Math.min(n - startMs, Math.max(60, (V.b - V.a) * by));
    let a = c - len * f;
    let b = a + len;
    if (a < startMs) {
      b += startMs - a;
      a = startMs;
    }
    if (b > n) {
      a = Math.max(startMs, a - (b - n));
      b = n;
    }
    setSpan({ a, b });
  };
  const wheelRef = useRef<(e: WheelEvent) => void>(() => undefined);
  wheelRef.current = (e: WheelEvent) => {
    if (!view) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    zoom((e.clientX - r.left) / r.width, e.deltaY > 0 ? 1.25 : 0.8);
  };
  useEffect(() => {
    const el = lanes.current;
    if (!el) return;
    const fn = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", fn, { passive: false });
    return () => el.removeEventListener("wheel", fn);
  }, []);
  const seekMs = (ms: number) => p.onSeek?.(Math.round((Math.max(startMs, Math.min(n, ms)) * rate) / 1000));
  // Drag pans (the artifact's), a click seeks and picks the event whose tick is within 4 px, and
  // ⌥-click on a pinned region gives it back.
  const drag = useRef<{ x: number; a: number; b: number; moved: number } | null>(null);
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!view || e.button !== 0) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, a: V.a, b: V.b, moved: 0 };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    d.moved = Math.max(d.moved, Math.abs(dx));
    if (d.moved < 4) return;
    const len = d.b - d.a;
    const a = Math.max(startMs, Math.min(n - len, d.a - (dx * len) / e.currentTarget.clientWidth));
    setSpan({ a, b: a + len });
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved >= 4 || !view) return;
    const r = e.currentTarget.getBoundingClientRect();
    const ms = V.a + ((V.b - V.a) * (e.clientX - r.left)) / r.width;
    const sample = Math.round((ms * rate) / 1000);
    const near = ((4 * (V.b - V.a)) / r.width) * (rate / 1000);
    if (e.altKey) {
      const pin = m.pins.find((x) => sample >= x.from - near && sample <= x.to + near);
      const covered = pin ? (events ?? []).find((x) => x.start >= pin.from && x.start <= pin.to) : undefined;
      edit(`Give back ride at ${rideClock(covered?.start ?? pin?.from ?? sample, rate)}`, (q) => (pin ? restorePin(q, t.id, m.id, pin.from) : refuse("There is no pinned region there.")));
      return;
    }
    let best = -1;
    let gapNow = near;
    (events ?? []).forEach((x, i) => {
      if (x.kind === "phrase" || !m[detectorOf(x.kind)].on) return;
      const dd = sample < x.start ? x.start - sample : sample > x.end ? sample - x.end : 0;
      if (dd <= gapNow) {
        gapNow = dd;
        best = i;
      }
    });
    if (best >= 0) setSel(best);
    seekMs(ms);
  };
  const laneKeys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!view || e.metaKey || e.ctrlKey) return;
    const stepMs = e.shiftKey ? 10_000 : 1_000;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") seekMs(posMs + (e.key === "ArrowLeft" ? -stepMs : stepMs));
    else if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") zoom(Math.max(0, Math.min(1, (posMs - V.a) / (V.b - V.a))), 0.8);
    else if (e.key === "-" || e.code === "NumpadSubtract") zoom(Math.max(0, Math.min(1, (posMs - V.a) / (V.b - V.a))), 1.25);
    else if (e.key === "0" || e.code === "Numpad0") setSpan(null);
    else if (e.key === "Home") seekMs(startMs);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // What playback hears. X latches Original (the channel without its ride) or Processed; B (the
  // original) and D (only what the ride removes) are held, and letting go goes back to what X
  // latched.
  const audition = p.riderAudition?.strip === t.id ? p.riderAudition.mode : null;
  const latched = useRef(audition === "bypass");
  const held = useRef<"KeyB" | "KeyD" | "ptr:bypass" | "ptr:removed" | null>(null);
  const hear = (mode: "bypass" | "removed" | null) => p.onRiderAudition?.(t.id, mode);
  const pick = (original: boolean) => {
    latched.current = original;
    if (!held.current) hear(original ? "bypass" : null);
  };
  const release = () => {
    if (!held.current) return;
    held.current = null;
    hear(latched.current ? "bypass" : null);
  };
  const keys = (e: globalThis.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest(TYPING)) return;
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.code === "KeyX" && !e.shiftKey) {
      own();
      if (!e.repeat) pick(!latched.current);
    } else if (e.code === "KeyB" || e.code === "KeyD") {
      own();
      if (e.repeat) return;
      held.current = e.code;
      hear(e.code === "KeyB" ? "bypass" : "removed");
    } else if (e.code === "KeyN" || e.code === "KeyP") {
      own();
      step(e.code === "KeyN" ? 1 : -1);
    } else if (e.key === "Enter" && picked && !target.closest("button, [role=slider], [role=radio]")) {
      own();
      accept(picked);
    } else if ((e.key === "Delete" || e.key === "Backspace") && picked && !target.closest("[role=slider]")) {
      own();
      if (isPinned(m, picked)) restore(picked);
      else dismiss(picked);
    }
  };
  const live = useRef({ keys, release, audition });
  live.current = { keys, release, audition };
  // The keys reach the window wherever its focus is, on a control or on the window itself (it
  // takes the focus as it opens), so they are listened for on the window. A hold ends when its key
  // comes up anywhere, or when the page loses the focus.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    if (!box) return;
    const kd = (e: globalThis.KeyboardEvent) => live.current.keys(e);
    const ku = (e: globalThis.KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      live.current.release();
    };
    const lost = () => live.current.release();
    const hidden = () => document.hidden && lost();
    box.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      box.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      // Closing the window, or Smart-rider going, ends what it was playing.
      if (live.current.audition) hear(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The picked row stays in view as N, P or the arrows step.
  useEffect(() => {
    if (sel !== null) root.current?.querySelector(`#ride-ev-${sel}`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  // Held by pointer or by Space on its button: each button lets go only of its own hold, so the
  // focus moving from one to the other never ends the new hold.
  const hold = (mode: "bypass" | "removed") => {
    const tag = mode === "bypass" ? "ptr:bypass" : "ptr:removed";
    const mine = () => {
      if (held.current === tag) live.current.release();
    };
    return {
      onPointerDown: (e: RPointerEvent<HTMLButtonElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        held.current = tag;
        hear(mode);
      },
      onPointerUp: mine,
      onPointerCancel: mine,
      onBlur: mine,
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          held.current = tag;
          hear(mode);
        }
      },
      onKeyUp: (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key === " " || e.key === "Enter") mine();
      },
    };
  };

  const state = v?.state ?? p.renderState(rideNode(t.id));
  const f2 = (x: number, d = 2) => minus(x.toFixed(d));
  const tiles: readonly (readonly [string, string, string])[] = [
    ["Mean loudness", view ? `${f2(view.mean)} LUFS` : "—", view ? `now ${f2(view.meanOut)} LUFS` : "measured per millisecond"],
    ["Average deviation", view ? `${f2(view.deviation)} LU` : "—", view ? `now ${f2(view.deviationOut)} LU` : "from the mean"],
    ["Reduction", view && view.ratio > 0 ? `÷${(1 / view.ratio).toFixed(2)}` : "—", lev ? `target ÷${Number(lev.deviation.toFixed(1))}` : "of the whole ride"],
    ["Gain range", view ? `${sg(view.gainMin)} to ${sg(view.gainMax)} dB` : "—", "extremes of the ride"],
    ["Peak guard", "not used", view ? `output peak ${sg(view.peakDb)} dBFS` : "—"],
  ];
  const ready = state === "solid" && lanesView?.state === "ready";
  const status = audition === "removed"
    ? "Playing only what the ride removes: the channel without its ride minus the channel with it. Let go of D to hear the mix."
    : audition === "bypass"
      ? `Playing the channel without its ride until you ${held.current === "KeyB" || held.current === "ptr:bypass" ? "let go" : "choose Processed"}.`
      : state !== "solid"
        ? STATUS[state]
        : lanesView?.state === "empty"
          ? (lanesView.message ?? "")
          : !ready
            ? "Drawing the ride…"
            : v?.curve.some((q) => q.db !== 0)
              ? "Done. Ride written to the fader lane. Toggle Original and Processed to compare."
              : "Done. Nothing to ride at these settings.";
  // In the song's own time, as the events and the top bar give it.
  const secs = p.playhead / rate;
  const songSecs = n / 1000;
  const counts = new Map((["pop", "click", "sibilant", "breath", "phrase", "tail"] as const).map((k) => [k, (events ?? []).filter((e) => e.kind === k).length]));
  // New Smart-riders find no phrases (the Leveler's curve takes their place); an older one's
  // phrase Leveler keeps its chip. Pops and clicks show only while their detector is on.
  const kinds: readonly RideEvent["kind"][] = [
    ...(m.transients.on ? (["pop", "click"] as const) : []),
    "sibilant", "breath",
    ...(lev ? [] : (["phrase"] as const)),
    ...(m.tailLiftDb !== undefined ? (["tail"] as const) : []),
  ];

  /** One of the side column's rows: its name and value, the slider, and the artifact's words. */
  // Each row's small words are also its own line on the H card.
  const row = (o: { key: string; label: string; name?: string; value: number; lo: number; hi: number; step: number; fine: number; neutral: number; text: (v: number) => string; small?: string | undefined; quiet?: boolean; testId: string; onPreview?: (v: number | null) => void; onCommit: (v: number) => void }) => (
    <div className="md-loom-row" key={o.key}>
      <div className="md-loom-rl" aria-hidden="true"><span>{o.label}</span><output>{o.text(o.value)}</output></div>
      <Slider className="md-hbar md-loom-sl" label={o.name ?? o.label} {...(o.small ? { tip: o.small } : {})} testId={o.testId} value={o.value} min={o.lo} max={o.hi} step={o.step} fine={o.fine} neutral={o.neutral} text={o.text} onPreview={o.onPreview ?? (() => undefined)} onCommit={o.onCommit}><i /></Slider>
      {o.small && !o.quiet && <small className="md-rider-small">{o.small}</small>}
    </div>
  );
  const levRow = (r: LevRow, quiet: boolean) => lev && shownLev && row({
    key: r.k, label: r.label, value: shownLev[r.k], lo: r.lo, hi: r.hi, step: r.step, fine: r.fine, neutral: LEVELER_NEW[r.k], text: r.text, small: r.small, quiet, testId: `rider-${r.k}`,
    // A drag shows its value; the curve is made again when it lets go (the artifact's Render).
    onPreview: (val) => setDraft(val === null ? null : { [r.k]: val }),
    onCommit: (val) => edit(r.label, (q) => setRider(q, t.id, m.id, { leveler: { ...lev, [r.k]: val } })),
  });
  const speed = lev ? (RIDER_SPEEDS.find((x) => x.spacingMs === lev.spacingMs && x.lookaheadMs === lev.lookaheadMs)?.name ?? null) : null;
  const onOff = (d: (typeof DETECTORS)[number]) => {
    const x = m[d.key];
    return <button className="md-wb" aria-pressed={x.on} aria-label={d.name} aria-description={x.on ? `Switch ${d.name} off. What it found stays found.` : `Switch ${d.name} on.`} data-testid={`rider-on-${d.key}`} onClick={() => edit(`${x.on ? "Switch off" : "Switch on"} ${d.name}`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, on: !x.on } }))}>{x.on ? "On" : "Off"}</button>;
  };
  const pct = (x: number) => `${Math.round(x)} %`;
  /** A detector's fine settings, under Detail: how readily it reacts and how much of its ride
   *  carries. */
  const fine = (d: (typeof DETECTORS)[number], withSensitivity: boolean) => {
    const x = m[d.key];
    return (
      <div role="group" aria-label={`${d.name}, fine settings`} className={x.on ? "md-rider-group" : "md-rider-group md-off"} key={d.key} data-guide="rider-detectors">
        <h4 className="md-rider-dh" style={{ ["--c" as string]: `var(${d.colour})` }}>{d.name}</h4>
        {withSensitivity && row({ key: "sens", label: "Sensitivity", name: `${d.name} sensitivity`, value: x.sensitivity * 100, lo: 0, hi: 100, step: 1, fine: 1, neutral: RIDER_DEFAULTS[d.key].sensitivity * 100, text: pct, quiet: true, small: "How readily it finds something. Higher finds quieter ones.", testId: `rider-sens-${d.key}`, onCommit: (s) => edit(`${d.name} sensitivity`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, sensitivity: s / 100 } })) })}
        {row({ key: "trim", label: "Share of the ride", name: `${d.name} share of the ride`, value: x.trim * 100, lo: 0, hi: 200, step: 1, fine: 1, neutral: 100, text: pct, quiet: true, small: `How much of what ${d.name} asks for is ridden, on top of Amount. 100 % is all of it.`, testId: `rider-trim-${d.key}`, onCommit: (s) => edit(`${d.name} share of the ride`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, trim: s / 100 } })) })}
      </div>
    );
  };
  const [tonal, transients, nontonal] = [DETECTORS[2]!, DETECTORS[0]!, DETECTORS[1]!];

  return (
    <div className="md-loom md-rider" ref={root} data-testid="rider" data-guide="smart-rider">
      <section className="md-loom-main">
        <div className="md-loom-top">
          <span data-guide="rider-about" data-testid="rider-reads">Levels the singing or playing and ducks sibilance and breaths a little. Reads: after {v?.reads ?? "the clips"} · Writes: fader lane</span>
          <button className="md-wb md-pill" data-testid="rider-new" data-guide="rider-new" onClick={() => edit("Use the new Smart-rider", (q) => withNewSmart(q, t.id, m.id))}>Use the new Smart-rider</button>
          <span className="md-loom-legend" role="group" aria-label="Legend: original dashed and faint, processed solid, the ride glowing in its own lane" data-guide="rider-lanes">
            <span><Swatch colour="var(--md-orange)" dash />Original</span>
            <span><Swatch colour="var(--md-teal)" wide />Processed</span>
            <span><Swatch colour="var(--md-pink)" wide glow />Gain curve</span>
          </span>
        </div>
        <div className="md-loom-cvw">
          <canvas
            ref={lanes}
            tabIndex={view ? 0 : -1}
            role={view ? "application" : "img"}
            aria-roledescription={view ? "loudness lanes" : undefined}
            data-testid="rider-lanes"
            data-guide="rider-lanes"
            aria-label={view ? `Waveform, loudness and the ride over the song: ${events?.filter((e) => m[detectorOf(e.kind)].on).length ?? 0} events, ${m.pins.length} pinned regions. Click to seek or pick an event, drag to pan, wheel or + − to zoom, 0 for the whole song, ← → to move the playhead; ⌥-click a pinned region to give it back.` : `Smart-rider lanes: ${lanesView?.message ?? "nothing drawn yet"}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onDoubleClick={() => setSpan(null)}
            onKeyDown={laneKeys}
          />
          <div ref={ph} className="md-loom-ph" />
        </div>
        <div className="md-loom-tr">
          <button className="md-wb md-pill" data-testid="rider-play" data-guide="comp-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
          <span className="md-loom-ab" role="radiogroup" aria-label="Playback source" data-guide="rider-ab">
            <button role="radio" aria-checked={audition === "bypass"} data-testid="rider-original" tabIndex={audition === "bypass" ? 0 : -1} title="Hear the channel without its ride (X switches, hold B)" onClick={() => pick(true)} onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); pick(false); (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus(); } }}>Original</button>
            <button role="radio" aria-checked={audition !== "bypass"} data-testid="rider-processed" tabIndex={audition === "bypass" ? -1 : 0} title="Hear it ridden (X switches; hold D to hear only what the ride removes)" onClick={() => pick(false)} onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); pick(true); (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus(); } }}>Processed</button>
          </span>
          <button className="md-wb" aria-pressed={audition === "bypass" && held.current !== null} aria-label="Hold B: hear the channel without the ride" data-testid="rider-hold-b" data-guide="rider-ab" {...hold("bypass")}>Hold B</button>
          <button className="md-wb" aria-pressed={audition === "removed"} aria-label="Hold D: hear only what the ride removes" data-testid="rider-hold-d" data-guide="rider-ab" {...hold("removed")}>Hold D</button>
          {audition === "removed" && <span className="md-chip" data-testid="rider-difference">The difference (D)</span>}
          <span className="md-loom-time" data-testid="rider-time" data-guide="comp-time" aria-label={`Playhead ${clock(Math.max(0, secs))} of ${clock(songSecs)}`}>{clock(Math.max(0, secs))} / {clock(songSecs)}</span>
          <p className="md-loom-hint" data-testid="rider-hint" data-guide="rider-lanes">{view ? "Scroll to zoom, drag to pan, click to seek or pick an event, double-click to reset the view. " : ""}X switches Original and Processed; hold B to hear it without the ride, D to hear only what it removes. N and P step through the events. ? shows every key.</p>
        </div>
        <div className="md-rider-review" data-guide="smart-rider">
          <p className="md-hint" data-testid="rider-net" data-guide="rider-stats">
            {v && events ? `Riding ${Math.round(v.stats.share * 100)} % of the time · deepest cut ${sign(v.stats.cut)} dB · largest lift ${sign(v.stats.lift)} dB` : "The net change shows once the analysis is in."}
          </p>
          <div className="md-row md-rider-chips" role="group" aria-label="Show events">
            <button className="md-wb" aria-pressed={filter === null} onClick={() => setFilter(null)}>All {(events ?? []).filter((e) => kinds.includes(e.kind as never)).length}</button>
            {kinds.map((k) => (
              <button key={k} className="md-wb" aria-pressed={filter === k} data-testid={`rider-chip-${k}`} onClick={() => setFilter(filter === k ? null : k)}>{RIDE_KIND_NAMES[k]}s {counts.get(k)}</button>
            ))}
          </div>
          <div
            className="md-rider-list"
            role="listbox"
            tabIndex={0}
            aria-label="Events. ↑ ↓ or N and P step, Return pins the ride as it is, Delete pins it flat or gives a pinned one back."
            data-testid="rider-events"
            aria-activedescendant={sel !== null && shown.some((x) => x.i === sel) ? `ride-ev-${sel}` : undefined}
            onKeyDown={(e) => {
              if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
              e.preventDefault();
              e.stopPropagation();
              step(e.key === "ArrowDown" ? 1 : -1);
            }}
          >
            {events === null && <p className="md-hint">No events yet: the analysis runs after the channel's audio is in.</p>}
            {events !== null && shown.length === 0 && <p className="md-hint">Nothing found to ride by the detectors switched on.</p>}
            {shown.map(({ e, i }) => {
              const pinned = isPinned(m, e);
              return (
                <div
                  key={i}
                  id={`ride-ev-${i}`}
                  role="option"
                  aria-selected={sel === i}
                  className={`md-rider-row${sel === i ? " md-sel" : ""}`}
                  data-kind={e.kind}
                  data-pinned={pinned}
                  onClick={(ev) => {
                    if (ev.altKey && pinned) return restore(e);
                    setSel(i);
                    p.onSeek?.(Math.max(0, e.lead));
                  }}
                >
                  <span className="md-mono">{rideClock(e.start, rate)}</span>
                  <span className="md-rider-glyph" style={{ color: `var(${DETECTORS.find((d) => d.key === detectorOf(e.kind))!.colour})` }} aria-hidden="true">{GLYPH[e.kind]}</span>
                  <span>{RIDE_KIND_NAMES[e.kind]}</span>
                  <span className="md-mono">{sign(own(e))} dB</span>
                  <span>{pinned ? "📌 pinned" : ""}</span>
                </div>
              );
            })}
          </div>
          {picked && events && (
            <div className="md-row md-rider-picked" data-testid="rider-picked">
              <span>{at(picked)}</span>
              <NumberField refuse label="Ride at its deepest" unit="dB" value={own(picked)} min={-m.rangeDb} max={m.rangeDb} onCommit={(x) => edit(`Ride · ${at(picked)}`, (q) => setEventDepth(q, t.id, m, events, picked, x, level))} />
              {isPinned(m, picked) ? (
                <button className="md-wb" onClick={() => restore(picked)}>Give back to Smart-rider</button>
              ) : (
                <>
                  <button className="md-wb" onClick={() => accept(picked)}>Accept (Return)</button>
                  <button className="md-wb" onClick={() => dismiss(picked)}>Dismiss (Delete)</button>
                </>
              )}
            </div>
          )}
        </div>
      </section>
      <aside className="md-loom-side" data-guide="rider-controls">
        {/* Owner's list, 2026-12-20: Smart-rider levels tonal audio and ducks sibilance and
            breaths a little extra; slower by default; Tail-lift; the curve's settings, pops and
            clicks and the per-detector dials wait under Detail. */}
        <div role="group" aria-label="Leveling" className={m.tonal.on ? "md-rider-group" : "md-rider-group md-off"} data-guide="rider-leveling">
          <div className="md-rider-gh"><h3>Leveling</h3>{onOff(tonal)}</div>
          <small className="md-rider-small">{tonal.what}</small>
          {levRow(AMOUNT, false)}
          {m.tailLiftDb !== undefined
            ? row({ key: "tail", label: "Tail-lift", value: m.tailLiftDb, lo: RIDER_TAIL_LIFT_RANGE[0], hi: RIDER_TAIL_LIFT_RANGE[1], step: 0.5, fine: 0.1, neutral: RIDER_TAIL_LIFT_DB, text: (x) => (x === 0 ? "off" : `up to +${Number(x.toFixed(1))} dB`), small: "Lifts the fading end of a phrase, so the last word is not lost. 0 leaves tails alone.", testId: "rider-tail-lift", onCommit: (x) => edit("Tail-lift", (q) => setRider(q, t.id, m.id, { tailLiftDb: x })) })
            : <button className="md-wb" data-testid="rider-use-tail" onClick={() => edit("Use Tail-lift", (q) => setRider(q, t.id, m.id, { tailLiftDb: RIDER_TAIL_LIFT_DB }))}>Use Tail-lift</button>}
          {!lev && (
            <div className="md-rider-old" data-testid="rider-old-leveler">
              <small className="md-rider-small">This Smart-rider levels phrase by phrase, as it did before the loudness leveler. Its ride stays as it is until you switch.</small>
              <button className="md-wb" data-testid="rider-use-leveler" onClick={() => edit("Use the loudness leveler", (q) => setRider(q, t.id, m.id, { leveler: LEVELER_NEW }))}>Use the loudness leveler</button>
            </div>
          )}
        </div>
        <div role="group" aria-label="Sibilance and breaths" className={m.nontonal.on ? "md-rider-group" : "md-rider-group md-off"} data-guide="rider-balance">
          <div className="md-rider-gh"><h3>Sibilance and breaths</h3>{onOff(nontonal)}</div>
          {m.balanceDb !== undefined
            ? row({ key: "balance", label: "Balance tonal and non-tonal", value: m.balanceDb, lo: RIDER_BALANCE_RANGE[0], hi: RIDER_BALANCE_RANGE[1], step: 1, fine: 0.5, neutral: RIDER_BALANCE_DB, text: (x) => `−${Number(x.toFixed(1))} dB`, small: `How far under the singing sibilance is held; breaths go ${RIDER_BREATH_EXTRA_DB} dB further. Already quieter ones are left alone.`, testId: "rider-balance", onCommit: (x) => edit("Balance tonal and non-tonal", (q) => setRider(q, t.id, m.id, { balanceDb: x })) })
            : (
              <div className="md-rider-old" data-testid="rider-old-balance">
                <small className="md-rider-small">This Smart-rider dips sibilants and breaths by a fixed amount, as it did before Balance.</small>
                <button className="md-wb" data-testid="rider-use-balance" onClick={() => edit("Use Balance tonal and non-tonal", (q) => setRider(q, t.id, m.id, { balanceDb: RIDER_BALANCE_DB }))}>Use Balance</button>
              </div>
            )}
          <small className="md-rider-small">The ride moves the whole channel: for a long “sss” a de-esser stays more precise.</small>
        </div>
        <div role="group" aria-label="Ride" data-guide="rider-ride">
          <h3>Range</h3>
          {row({ key: "range", label: "Range", value: m.rangeDb, lo: RIDER_RANGE_DB[0], hi: RIDER_RANGE_DB[1], step: 0.5, fine: 0.1, neutral: m.leveler ? LEVELER_RANGE_DB : RIDER_DEFAULTS.rangeDb, text: (x) => `±${Number(x.toFixed(1))} dB`, testId: "rider-range", small: "A limit, not a target: the ride never goes further up or down.", onCommit: (x) => edit("Range", (q) => setRider(q, t.id, m.id, { rangeDb: x })) })}
        </div>
        <p className={`md-loom-msg md-state-line md-${state}`} role="status" aria-live="polite" data-testid="rider-state" data-guide="rider-status">{status}</p>
        <details className="md-rider-detail" data-testid="rider-detail" data-guide="rider-detail">
          <summary>Detail</summary>
          {/* Version 8 (owner's list): the window shows three jobs and Range; the curve's speed and
              shape, the ride's amount and the drop's speed wait here. */}
          <div role="group" aria-label="Ride amount" data-guide="rider-ride">
          {row({ key: "intensity", label: "Amount", name: "Ride amount", value: m.intensity * 100, lo: 0, hi: 200, step: 1, fine: 1, neutral: 100, text: pct, testId: "rider-intensity", small: "Scales the whole ride. 100 % is as set above; 0 rides nothing.", onCommit: (x) => edit("Ride amount", (q) => setRider(q, t.id, m.id, { intensity: x / 100 })) })}
          </div>
          {m.dropMs !== undefined && row({ key: "drop", label: "Drop", name: "Drop for sibilance and breaths", value: m.dropMs, lo: 2, hi: ENGINE_DROP_MS, step: 1, fine: 1, neutral: RIDER_DROP_MS, text: (x) => `${Math.round(x)} ms`, small: "How fast sibilance and breaths are taken down; the same time again of look-ahead, so the dip is there as the sound starts.", testId: "rider-drop", onCommit: (x) => edit("Drop for sibilance and breaths", (q) => setRider(q, t.id, m.id, { dropMs: Math.round(x) })) })}
          {lev && (
            <div role="group" aria-label="Curve" data-guide="rider-leveling">
              <h4>Curve</h4>
              <div className="md-loom-row">
                <div className="md-loom-rl" aria-hidden="true"><span>Speed</span><output>{speed ?? "Own"}</output></div>
                <span className="md-row md-rider-speed" role="radiogroup" aria-label="Leveling speed" data-guide="rider-speed">
                  {RIDER_SPEEDS.map((x) => (
                    <button key={x.name} role="radio" className="md-wb" aria-checked={speed === x.name} data-testid={`rider-speed-${x.name.toLowerCase()}`} aria-description={x.name === "Slow" ? "Rides whole phrases on curves 100 ms apart with 100 ms of look-ahead, and leaves words to the Compressor. A new Smart-rider starts here." : x.name === "Medium" ? "Rides phrases and longer words, as revision 7's Smart-rider did." : "Rides syllables, as the loudness leveler artifact did."} onClick={() => edit(`Leveling speed ${x.name}`, (q) => setRider(q, t.id, m.id, { leveler: { ...lev, spacingMs: x.spacingMs, lookaheadMs: x.lookaheadMs } }))}>{x.name}</button>
                  ))}
                </span>
              </div>
              {CURVE.map((r) => levRow(r, false))}
            </div>
          )}
          <div role="group" aria-label={transients.name} className={m.transients.on ? "md-rider-group" : "md-rider-group md-off"} data-guide="rider-detectors">
            <div className="md-rider-gh"><h4 className="md-rider-dh" style={{ ["--c" as string]: `var(${transients.colour})` }}>{transients.name}</h4>{onOff(transients)}</div>
            <small className="md-rider-small">{transients.what}</small>
          </div>
          {fine(transients, true)}
          {fine(nontonal, true)}
          {fine(tonal, !lev)}
          <div className="md-loom-stats md-rider-stats" data-testid="rider-stats" data-guide="rider-stats">
            {tiles.map(([a, b, c]) => (
              <div key={a} className="md-loom-t"><span>{a}</span><b>{b}</b><i>{c}</i></div>
            ))}
          </div>
        </details>
      </aside>
    </div>
  );
}
