// The owner's Smart-Rider (docs/spec/modules/smart-rider.md; its plug-in description, 2026-12-23).
// One display on top (the waveform before and after, and a lane each for the net gain, the ride and
// the four dips), four dials under it, the stage switches and readouts, a Details drawer with every
// setting, and a status line. Only the net gain lane takes edits; touching it goes from Write to
// Read. X switches Original and Smart-rider, B holds the original, D holds what it takes out.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import {
  addLanePoint, changeSmart, curveAt, deleteLanePoint, moveLanePoint, setModuleBypass, setSmartDial, setSmartSettings, setSmartStage, smartCustom, smartDialSettings, smartRead, smartWrite, useFittedRider,
  SMART_DEFAULTS, SMART_DIALS, SMART_KEYS, SMART_LANE_BOTTOM, SMART_LANE_TOP, SMART_SENS, SMART_SETTINGS, SMART_SPEED, SMART_STAGES,
  type RiderModule, type RiderSmart, type SmartCurve, type SmartDial, type SmartSetting, type SmartSettings, type SmartStage,
} from "@md/project";
import { smartPlayed } from "@md/graph";
import type { CompAudition } from "./Desk.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { PanKnob } from "./PanKnob.tsx";
import { Slider } from "./Slider.tsx";
import { paintSetup, type WinProps } from "./windows.tsx";

/** Each stage keeps one colour in its lane and in its switch. */
export const STAGE_COLOUR: Readonly<Record<SmartStage, string>> = { ride: "--md-orange", ess: "--md-teal", breath: "--md-blue", click: "--md-pink", pop: "--md-purple" };
const DEPTH_AT: Readonly<Record<Exclude<SmartStage, "ride">, number>> = { ess: SMART_KEYS.indexOf("essDepth"), breath: SMART_KEYS.indexOf("brDepth"), click: SMART_KEYS.indexOf("ckDepth"), pop: SMART_KEYS.indexOf("ppDepth") };
/** More of the time than this under a dip is too much ("Under a dip"). */
const UNDER_LIMIT = 0.4;
const GUTTER = 118;

const minus = (s: string) => s.replace("-", "−");
const signed = (v: number, d = 1) => (v >= 0.05 ? "+" : "") + minus(v.toFixed(d));
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(0).padStart(2, "0")}`;
const peakDb = (v: number) => (v > 0 ? `${signed(20 * Math.log10(v))}` : "−∞");

function settingText(s: SmartSetting, v: number): string {
  if (s.unit === "%") return `${Math.round(v * 100)} %`;
  const d = s.step >= 1 ? (Number.isInteger(v) ? 0 : 1) : s.step >= 0.1 ? 1 : 2;
  return `${minus(v.toFixed(d))}${s.unit ? ` ${s.unit}` : ""}`;
}

interface Band {
  readonly key: "wave" | "net" | SmartStage;
  readonly y: number;
  readonly h: number;
}

/** The lanes' places in a display `h` high: the net gain, the one that is edited, is the tallest. */
export function smartBands(h: number): readonly Band[] {
  const parts: readonly (readonly [Band["key"], number])[] = [["wave", 0.23], ["net", 0.33], ["ride", 0.14], ["ess", 0.075], ["breath", 0.075], ["click", 0.075], ["pop", 0.075]];
  const gap = 6;
  const top = 20;
  const room = Math.max(1, h - top - gap * parts.length);
  let y = top;
  return parts.map(([key, share]) => {
    const b = { key, y, h: room * share };
    y += b.h + gap;
    return b;
  });
}

const netY = (b: Band, v: number) => b.y + ((SMART_LANE_TOP - v) / (SMART_LANE_TOP - SMART_LANE_BOTTOM)) * b.h;
const netV = (b: Band, y: number) => SMART_LANE_TOP - ((y - b.y) / b.h) * (SMART_LANE_TOP - SMART_LANE_BOTTOM);

const DIALS: readonly { readonly key: SmartDial; readonly label: string; readonly lo: number; readonly hi: number; readonly step: number; readonly def: number; readonly fmt: (v: number) => string; readonly tip: string; readonly log?: true; readonly bi?: true }[] = [
  { key: "ride", label: "Ride", lo: 0, hi: 1, step: 0.01, def: SMART_DEFAULTS.strength, fmt: (v) => `${Math.round(v * 100)} %`, tip: "How strongly the level is ridden: the share of the distance to the target that is corrected. At 0 % the ride does nothing." },
  { key: "speed", label: "Speed", lo: SMART_SPEED[0], hi: SMART_SPEED[1], step: 0.05, def: SMART_DIALS.speed, fmt: (v) => `${v.toFixed(2).replace(/0$/, "")}×`, tip: "How fast the ride moves: its fall and rise times together, 120 and 700 ms divided by Speed.", log: true, bi: true },
  { key: "dips", label: "Dips", lo: 0, hi: 1, step: 0.01, def: SMART_DIALS.dips, fmt: (v) => `${Math.round(v * 100)} %`, tip: "How deep all four dips go. At 0 % no dip does anything. If a take sounds over-processed, lower Sensitivity first, then this." },
  { key: "sens", label: "Sensitivity", lo: SMART_SENS[0], hi: SMART_SENS[1], step: 0.1, def: SMART_DIALS.sens, fmt: (v) => `${signed(v)} dB`, tip: "How often the dips happen: it moves the four detection thresholds together. Plus catches more.", bi: true },
];

export function SmartBody(p: WinProps & { m: RiderModule & { readonly smart: RiderSmart } }) {
  const t = p.track;
  const m = p.m;
  const s = m.smart;
  const v = p.smartView?.(t.id) ?? null;
  const run = v?.run ?? null;
  const rate = v?.rate ?? p.project.rate;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  /** The visible span in project samples; null: the whole channel. */
  const [span, setSpan] = useState<{ a: number; b: number } | null>(null);
  const [draft, setDraft] = useState<SmartCurve | null>(null);
  const [sweep, setSweep] = useState<{ a: number; b: number } | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const all = { a: v?.from ?? 0, b: Math.max((v?.from ?? 0) + 1, v?.length ?? 1) };
  const V = span && span.b <= all.b && span.a >= 0 ? span : all;
  const written = v?.written ?? null;
  const lane = draft ?? written?.lane ?? null;
  const gap = Math.max(1, Math.round(rate / 1000));
  const loop = sweep ?? (() => {
    const l = p.loopSpan?.(t.id);
    return l ? { a: l.from, b: l.to } : null;
  })();
  const mode: "write" | "read" | "off" = m.bypass ? "off" : s.mode;
  const inert = v === null || v.state === "empty";
  const edited = s.mode === "read" && s.written !== undefined && s.written.lane !== s.written.net && JSON.stringify(s.written.lane) !== JSON.stringify(s.written.net);
  const state = v?.state;
  const xOf = (at: number) => GUTTER + ((at - V.a) / (V.b - V.a)) * (size.w - GUTTER);
  const atOf = (x: number) => V.a + ((x - GUTTER) / Math.max(1, size.w - GUTTER)) * (V.b - V.a);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    const g0 = c && paintSetup(c);
    if (!g0) return;
    const { g, w, h, v: col } = g0;
    const bands = smartBands(h);
    const X = (at: number) => GUTTER + ((at - V.a) / (V.b - V.a)) * (w - GUTTER);
    const px = Math.max(1, w - GUTTER);
    const per = (V.b - V.a) / px;
    g.font = `11px ${col("--md-sans")}`;
    g.textBaseline = "middle";
    // The ruler.
    g.fillStyle = col("--md-text-3");
    const secs = (V.b - V.a) / rate;
    const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((x) => (x / secs) * px >= 64) ?? 600;
    for (let k = Math.ceil(V.a / rate / step); k * step * rate <= V.b; k++) {
      const x = X(k * step * rate);
      const words = step < 1 ? `${(k * step).toFixed(step < 0.1 ? 2 : 1)} s` : clock(k * step);
      g.fillRect(x, 13, 1, 5);
      if (x + 40 < w) g.fillText(words, x + 4, 8);
    }
    const NAMES: Readonly<Record<Band["key"], string>> = { wave: "Waveform", net: "Net gain", ride: "Ride", ess: "Ess", breath: "Breath", click: "Click", pop: "Pop" };
    for (const b of bands) {
      g.fillStyle = col("--md-surface-2");
      g.globalAlpha = 0.55;
      g.beginPath();
      g.roundRect(GUTTER, b.y, px, b.h, 6);
      g.fill();
      g.globalAlpha = 1;
      const colour = b.key === "wave" || b.key === "net" ? col("--md-green") : col(STAGE_COLOUR[b.key]);
      const mid = b.key === "net" || b.key === "wave" ? b.y + 12 : b.y + b.h / 2;
      g.fillStyle = colour;
      g.beginPath();
      g.arc(8, mid, 4, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = col("--md-text");
      g.font = `600 12px ${col("--md-sans")}`;
      g.fillText(NAMES[b.key], 19, mid);
      g.font = `11px ${col("--md-sans")}`;
      g.fillStyle = col("--md-text-3");
      if (b.key === "net") g.fillText(s.mode === "write" ? "written" : edited ? "read · edited" : "read", 19, mid + 16);
      if (b.key === "wave" && b.h > 52) {
        g.fillStyle = col("--md-outline");
        g.fillRect(19, mid + 15, 12, 3);
        g.fillStyle = col("--md-text-3");
        g.fillText("original", 36, mid + 16);
        g.fillStyle = col("--md-green");
        g.fillRect(19, mid + 30, 12, 3);
        g.fillStyle = col("--md-text-3");
        g.fillText("processed", 36, mid + 31);
      }
    }
    if (loop) {
      g.fillStyle = col("--md-text");
      g.globalAlpha = 0.1;
      const x0 = Math.max(GUTTER, X(loop.a));
      const x1 = Math.min(w, X(loop.b));
      if (x1 > x0) {
        g.fillRect(x0, 0, x1 - x0, h);
        g.globalAlpha = 0.7;
        g.fillRect(x0, 0, 1, h);
        g.fillRect(x1 - 1, 0, 1, h);
      }
      g.globalAlpha = 1;
    }
    const by = (k: Band["key"]) => bands.find((b) => b.key === k)!;
    const net = by("net");
    // The net gain's scale, the zero line marked.
    for (const d of [12, 0, -12, -24, -36]) {
      const y = netY(net, d * 100);
      g.fillStyle = col(d === 0 ? "--md-text-3" : "--md-line");
      g.globalAlpha = d === 0 ? 0.9 : 0.7;
      g.fillRect(GUTTER, y, px, 1);
      g.globalAlpha = 1;
      g.fillStyle = col("--md-text-3");
      g.textAlign = "right";
      if (d !== 12 && d !== -36) g.fillText(d === 0 ? "0 dB" : signed(d, 0), GUTTER - 6, y);
      g.textAlign = "left";
    }
    const rb = by("ride");
    g.fillStyle = col("--md-text-3");
    g.fillRect(GUTTER, rb.y + rb.h / 2, px, 1);
    if (!run) return;
    g.save();
    g.beginPath();
    g.rect(GUTTER, 0, px, h);
    g.clip();
    const nt = run.ride.length;
    const tick = run.tick;
    // The waveforms, a bin every two ticks: the original in grey, the processed over it in green.
    const wb = by("wave");
    let top = 0.02;
    for (let i = 0; i < run.inHi.length; i++) top = Math.max(top, run.inHi[i]!, -run.inLo[i]!, run.outHi[i]!, -run.outLo[i]!);
    const bin = tick * 2;
    const wave = (lo: Float32Array, hi: Float32Array, colour: string, alpha: number) => {
      g.fillStyle = colour;
      g.globalAlpha = alpha;
      for (let x = 0; x < px; x++) {
        const i0 = Math.max(0, Math.floor((V.a + x * per) / bin));
        const i1 = Math.min(lo.length, Math.max(i0 + 1, Math.floor((V.a + (x + 1) * per) / bin)));
        let a = Infinity;
        let b = -Infinity;
        for (let i = i0; i < i1; i++) {
          if (lo[i]! < a) a = lo[i]!;
          if (hi[i]! > b) b = hi[i]!;
        }
        if (b < a) continue;
        const y0 = wb.y + wb.h / 2 - (b / top) * (wb.h / 2 - 2);
        const y1 = wb.y + wb.h / 2 - (a / top) * (wb.h / 2 - 2);
        g.fillRect(GUTTER + x, y0, 1, Math.max(1, y1 - y0));
      }
      g.globalAlpha = 1;
    };
    wave(run.inLo, run.inHi, col("--md-outline"), 0.75);
    if (!m.bypass) wave(run.outLo, run.outHi, col("--md-green"), 0.62);
    // The ride, ±10 dB.
    const each = (f: (x: number, i0: number, i1: number) => void) => {
      for (let x = 0; x < px; x++) {
        const i0 = Math.max(0, Math.floor((V.a + x * per) / tick));
        if (i0 >= nt) break;
        f(x, i0, Math.min(nt, Math.max(i0 + 1, Math.floor((V.a + (x + 1) * per) / tick))));
      }
    };
    g.strokeStyle = col("--md-orange");
    g.lineWidth = 1.8;
    g.beginPath();
    each((x, i0) => {
      const y = rb.y + rb.h / 2 - (Math.max(-10, Math.min(10, run.ride[i0]!)) / 10) * (rb.h / 2 - 1);
      if (x === 0) g.moveTo(GUTTER, y);
      else g.lineTo(GUTTER + x, y);
    });
    g.stroke();
    // The dips: bars that hang from the top and grow with the dB they take off.
    const made = smartPlayed(s);
    for (const k of ["ess", "breath", "click", "pop"] as const) {
      const b = by(k);
      const full = Math.max(6, made[DEPTH_AT[k]] ?? 0);
      const q = run[k];
      g.fillStyle = col(STAGE_COLOUR[k]);
      each((x, i0, i1) => {
        let d = 0;
        for (let i = i0; i < i1; i++) if (q[i]! < d) d = q[i]!;
        if (d < -0.05) g.fillRect(GUTTER + x, b.y, 1, Math.max(1, Math.min(1, -d / full) * b.h));
      });
    }
    // The net gain: the engine's curve faint under an edited lane, then the lane and its points.
    const line = (c2: SmartCurve, colour: string, width: number, alpha: number) => {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.globalAlpha = alpha;
      g.beginPath();
      g.moveTo(GUTTER, netY(net, curveAt(c2, V.a)));
      for (let i = 0; i < c2.length; i += 2) if (c2[i]! > V.a && c2[i]! < V.b) g.lineTo(X(c2[i]!), netY(net, c2[i + 1]!));
      g.lineTo(w, netY(net, curveAt(c2, V.b)));
      g.stroke();
      g.globalAlpha = 1;
    };
    if (lane && written) {
      if (lane !== written.net) line(written.net, col("--md-text-3"), 1.2, 0.8);
      line(lane, col("--md-green"), 1.8, 1);
      if (dense(lane, V, px)) {
        g.fillStyle = col("--md-text-3");
      } else {
        for (let i = 0; i < lane.length; i += 2) {
          const at = lane[i]!;
          if (at < V.a || at > V.b) continue;
          const on = picked === i / 2;
          g.fillStyle = col(on ? "--md-text" : "--md-green");
          g.beginPath();
          g.arc(X(at), netY(net, lane[i + 1]!), on ? 5.5 : 3.6, 0, Math.PI * 2);
          g.fill();
        }
      }
    } else {
      g.strokeStyle = col("--md-green");
      g.lineWidth = 1.8;
      g.globalAlpha = 0.5;
      g.beginPath();
      each((x, i0) => {
        const y = netY(net, run.net[i0]! * 100);
        if (x === 0) g.moveTo(GUTTER, y);
        else g.lineTo(GUTTER + x, y);
      });
      g.stroke();
      g.globalAlpha = 1;
    }
    g.restore();
  }, [run, written, lane, V.a, V.b, size.w, size.h, m.bypass, s, edited, loop?.a, loop?.b, picked, rate]);

  // The playhead, moved without painting the lanes again.
  useEffect(() => {
    const e = ph.current;
    if (!e) return;
    const x = xOf(p.playhead);
    e.style.display = !run || x < GUTTER || x > size.w ? "none" : "block";
    e.style.left = `${x}px`;
  });

  const zoom = (at: number, by: number) => {
    const len = Math.min(all.b - all.a, Math.max(rate / 50, (V.b - V.a) * by));
    const f = (at - V.a) / (V.b - V.a);
    const a = Math.max(all.a, Math.min(all.b - len, at - len * f));
    setSpan(len >= all.b - all.a ? null : { a, b: a + len });
  };
  const pan = (d: number) => {
    const len = V.b - V.a;
    const a = Math.max(all.a, Math.min(all.b - len, V.a + d));
    if (span) setSpan({ a, b: a + len });
  };
  // Scrolling sideways moves along the song; up and down, or a pinch, zooms where the pointer is.
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 16 : 1;
    const r = canvas.current!.getBoundingClientRect();
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) pan((e.deltaX * unit * (V.b - V.a)) / Math.max(1, size.w - GUTTER));
    else zoom(atOf(Math.max(GUTTER, e.clientX - r.left)), Math.exp(e.deltaY * unit * (e.ctrlKey ? 0.012 : 0.0035)));
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);

  // ---- The net gain lane ----
  const laneStep = (label: string, next: SmartCurve) => {
    const from = written;
    if (!from) return p.onRefuse?.("Smart-rider is still analysing the channel. Its lane can be edited as soon as it is written.");
    p.onEdit(`${label} · Net gain · ${t.name}`, (q) => smartRead(q, t.id, m.id, { ...from, lane: next }));
  };
  const near = (x: number, y: number): number | null => {
    if (!lane) return null;
    const b = smartBands(size.h)[1]!;
    let best: number | null = null;
    let d = 9;
    for (let i = 0; i < lane.length; i += 2) {
      const dx = xOf(lane[i]!) - x;
      if (Math.abs(dx) > 9) continue;
      const e = Math.hypot(dx, netY(b, lane[i + 1]!) - y);
      if (e < d) {
        d = e;
        best = i / 2;
      }
    }
    return best;
  };
  const drag = useRef<{ kind: "point" | "sweep" | "add"; x: number; y: number; i: number; moved: boolean; base: SmartCurve | null; last: SmartCurve | null } | null>(null);
  const place = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const inNet = (y: number) => {
    const b = smartBands(size.h)[1]!;
    return y >= b.y && y <= b.y + b.h;
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus({ preventScroll: true });
    const { x, y } = place(e);
    if (!run || x < GUTTER) return;
    const onNet = inNet(y);
    const crowded = lane !== null && dense(lane, V, size.w - GUTTER);
    const i = onNet && !crowded ? near(x, y) : null;
    if (e.button === 2) {
      e.preventDefault();
      if (i !== null && lane) {
        setPicked(null);
        laneStep("Delete point", deleteLanePoint(lane, i));
      }
      return;
    }
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setPicked(i);
    drag.current = { kind: i !== null ? "point" : onNet ? "add" : "sweep", x, y, i: i ?? -1, moved: false, base: lane, last: null };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const { x, y } = place(e);
    if (!d) {
      e.currentTarget.style.cursor = !run || x < GUTTER ? "default" : inNet(y) && lane && !dense(lane, V, size.w - GUTTER) ? (near(x, y) !== null ? "grab" : "copy") : "text";
      return;
    }
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 4) return;
    d.moved = true;
    if (d.kind === "point" && d.base) {
      const b = smartBands(size.h)[1]!;
      const k = e.altKey || e.shiftKey ? 0.2 : 1;
      const at0 = d.base[2 * d.i]!;
      const v0 = d.base[2 * d.i + 1]!;
      d.last = moveLanePoint(d.base, d.i, at0 + (atOf(x) - atOf(d.x)) * k, v0 + (netV(b, y) - netV(b, d.y)) * k, gap);
      setDraft(d.last);
      return;
    }
    d.kind = "sweep";
    const [a, c] = [atOf(Math.max(GUTTER, d.x)), atOf(Math.max(GUTTER, Math.min(size.w, x)))];
    setSweep({ a: Math.min(a, c), b: Math.max(a, c) });
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const { x, y } = place(e);
    if (d.kind === "point") {
      setDraft(null);
      if (d.moved && d.last) laneStep("Move point", d.last);
      return;
    }
    if (d.moved && sweep) {
      setSweep(null);
      p.onLoopSpan?.(t.id, { from: sweep.a, to: sweep.b });
      return;
    }
    if (d.kind === "add" && lane) {
      if (dense(lane, V, size.w - GUTTER)) return p.onRefuse?.("The points lie too close together here to edit. Scroll up over the lane to zoom in.");
      const next = addLanePoint(lane, atOf(x), gap, netV(smartBands(size.h)[1]!, y));
      if (typeof next === "string") return p.onRefuse?.(next);
      laneStep("Add point", next);
      return;
    }
    if (loop) p.onLoopSpan?.(t.id, null);
    p.onSeek?.(Math.round(atOf(x)));
  };
  const cancel = () => {
    drag.current = null;
    setDraft(null);
    setSweep(null);
  };
  const laneKeys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || !run) return;
    const n = lane ? lane.length / 2 : 0;
    const on = lane && picked !== null && picked < n ? picked : null;
    const fine = e.altKey || e.shiftKey;
    if (e.key === "PageDown" || e.key === "PageUp") {
      if (!lane || !n) return;
      let i = on;
      if (i === null) {
        i = 0;
        while (i < n - 1 && lane[2 * i]! < p.playhead) i++;
      } else i = Math.max(0, Math.min(n - 1, i + (e.key === "PageDown" ? 1 : -1)));
      setPicked(i);
      const at = lane[2 * i]!;
      if (at < V.a || at > V.b) pan(at - (V.a + V.b) / 2);
    } else if (on !== null && lane && e.key.startsWith("Arrow")) {
      const dv = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
      const dt = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      laneStep("Move point", moveLanePoint(lane, on, lane[2 * on]! + dt * (fine ? 1 : 10) * gap, lane[2 * on + 1]! + dv * (fine ? 10 : 100), gap));
    } else if (on !== null && lane && (e.key === "Delete" || e.key === "Backspace")) {
      setPicked(null);
      laneStep("Delete point", deleteLanePoint(lane, on));
    } else if (e.key === "Enter" && lane) {
      const next = addLanePoint(lane, p.playhead, gap);
      if (typeof next === "string") p.onRefuse?.(next);
      else {
        laneStep("Add point", next);
        setPicked(next.findIndex((x, i) => i % 2 === 0 && x === Math.round(p.playhead)) / 2);
      }
    } else if (e.key === "Escape" && (on !== null || loop)) {
      setPicked(null);
      if (loop) p.onLoopSpan?.(t.id, null);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") p.onSeek?.(Math.max(0, p.playhead + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1) * rate));
    else if (e.key === "+" || e.key === "=") zoom(Math.max(V.a, Math.min(V.b, p.playhead)), 0.7);
    else if (e.key === "-") zoom(Math.max(V.a, Math.min(V.b, p.playhead)), 1.4);
    else if (e.key === "0") setSpan(null);
    else if (e.key === "Home") p.onSeek?.(all.a);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- Original and Smart-rider ----
  const ca = p.compAudition;
  const heard: CompAudition["mode"] | null = ca?.strip === t.id && ca.module === m.id ? ca.mode : null;
  const latched = useRef(heard === "original");
  const held = useRef<"KeyB" | "KeyD" | null>(null);
  const hear = (x: CompAudition["mode"] | null) => p.onCompAudition?.(t.id, m.id, x);
  const pick = (original: boolean) => {
    latched.current = original;
    if (!held.current) hear(original ? "original" : null);
  };
  const keys = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code !== "KeyB" && e.code !== "KeyD" && (e.code !== "KeyX" || e.shiftKey)) return;
    if ((e.target as HTMLElement).closest(TYPING)) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "KeyX") pick(!latched.current);
    else {
      held.current = e.code;
      hear(e.code === "KeyB" ? "original" : "removed");
    }
  };
  const letGo = useRef(() => undefined as void);
  letGo.current = () => {
    if (!held.current) return;
    held.current = null;
    hear(latched.current ? "original" : null);
  };
  useEffect(() => {
    const el = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    const kd = (e: globalThis.KeyboardEvent) => keys.current(e);
    const ku = (e: globalThis.KeyboardEvent) => (e.code === held.current ? letGo.current() : undefined);
    const blur = () => letGo.current();
    el?.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", blur);
    return () => {
      el?.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const setMode = (to: "write" | "read" | "off") => {
    if (to === mode) return;
    if (to === "off") return p.onEdit(`Smart-rider off · ${t.name}`, (q) => setModuleBypass(q, t.id, m.id, true));
    if (to === "write") return p.onEdit(`Write · Smart-rider · ${t.name}`, (q) => smartWrite(q, t.id, m.id));
    if (s.mode === "read") return p.onEdit(`Read · Smart-rider · ${t.name}`, (q) => changeSmart(q, t.id, m.id, (x) => x, false));
    if (!written) return p.onRefuse?.(inert ? "The channel has no audio yet, so there are no gains to read." : "Smart-rider is still analysing the channel. Read is there as soon as the lane is written.");
    p.onEdit(`Read · Smart-rider · ${t.name}`, (q) => smartRead(q, t.id, m.id, written));
  };
  const segKeys = (e: KeyboardEvent<HTMLElement>, order: readonly string[], now: string, go: (k: string) => void) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const next = order[(order.indexOf(now) + d + order.length) % order.length]!;
    go(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-v="${next}"]`)?.focus();
  };

  const under = run?.under;
  const over = (under?.any ?? 0) > UNDER_LIMIT;
  const note = mode === "read" ? "Read plays the lane, so the dials wait until Write." : null;
  const status = !v || state === "empty" ? (v?.message ?? "No audio.")
    : state === "failed" ? (v.message ?? "The analysis failed. Re-analyse tries again.")
    : state === "analysing" ? `Analysing, part ${Math.min(v.parts!.total, v.parts!.done + 1)} of ${v.parts!.total}`
    : mode === "off" ? "Off. The channel plays unprocessed and the lane is kept."
    : s.mode === "write" ? "Written. The lane follows the audio and the dials."
    : `${edited ? "Read, edited." : "Read."} ${note}`;
  const canSelect = s.mode === "read" && loop !== null && !m.bypass;
  const groups = [...new Set(Object.values(SMART_SETTINGS).map((x) => x.group))];

  return (
    <div className="md-smart" ref={root} data-testid="smart" data-guide="smart-window" data-state={state ?? "empty"}>
      <div className="md-smart-head">
        <div className="md-loom-ab" role="radiogroup" aria-label="Hear" data-guide="smart-ab" onKeyDown={(e) => segKeys(e, ["o", "s"], heard === "original" ? "o" : "s", (k) => pick(k === "o"))}>
          <button role="radio" data-v="o" tabIndex={heard === "original" ? 0 : -1} aria-checked={heard === "original"} onClick={() => pick(true)}>Original</button>
          <button role="radio" data-v="s" tabIndex={heard === "original" ? -1 : 0} aria-checked={heard !== "original"} onClick={() => pick(false)}>Smart-rider</button>
        </div>
        <div className="md-loom-ab" role="radiogroup" aria-label="Lane" data-guide="smart-mode" onKeyDown={(e) => segKeys(e, ["write", "read", "off"], mode, (k) => setMode(k as typeof mode))}>
          {(["write", "read", "off"] as const).map((k) => <button key={k} role="radio" data-v={k} data-testid={`smart-${k}`} tabIndex={mode === k ? 0 : -1} aria-checked={mode === k} onClick={() => setMode(k)}>{k === "write" ? "Write" : k === "read" ? "Read" : "Off"}</button>)}
        </div>
        <button className="md-wb md-pill" data-testid="smart-again" data-guide="smart-again" disabled={inert} onClick={() => p.onSmartAgain?.(t.id)}>Re-analyse</button>
        <button className="md-wb md-pill" data-testid="smart-write-in" data-guide="smart-write-in" aria-disabled={!canSelect} onClick={() => (canSelect && loop ? p.onSmartWriteIn?.(t.id, { from: Math.round(loop.a), to: Math.round(loop.b) }) : p.onRefuse?.(s.mode !== "read" ? "Write in selection is for Read: in Write the whole lane is kept up to date already." : "Drag across the display first, to select the stretch to write."))}>Write in selection</button>
        <button className="md-wb md-pill" data-testid="rider-new" data-guide="rider-new" onClick={() => p.onEdit(`Use the new Smart-rider · ${t.name}`, (q) => useFittedRider(q, t.id, m.id))}>Use the new Smart-rider</button>
        {v?.stale && <span className="md-smart-stale" data-testid="smart-stale">Stale: the input changed since the last write</span>}
      </div>
      <div className="md-smart-view">
        <canvas
          ref={canvas}
          tabIndex={0}
          role="application"
          data-testid="smart-lanes"
          data-guide="smart-lanes"
          aria-label={`Smart-rider's display: waveform, net gain, ride, ess, breath, click and pop. ${lane && picked !== null && lane[2 * picked] !== undefined ? `Point ${picked + 1} of ${lane.length / 2}: ${signed(lane[2 * picked + 1]! / 100)} dB at ${(lane[2 * picked]! / rate).toFixed(2)} seconds.` : `${lane ? lane.length / 2 : 0} points on the net gain lane.`}`}
          aria-description="Click seeks. On the net gain lane a click adds a point, a drag moves one and a right-click deletes it. Drag elsewhere to loop a stretch. Page Up and Page Down step through the points, the arrows move the one selected, Enter adds one at the playhead, Delete removes it."
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={(e) => (inNet(place(e).y) ? undefined : setSpan(null))}
          onKeyDown={laneKeys}
        />
        <div className="md-loom-ph" ref={ph} />
        {(inert || state === "failed") && <p className="md-smart-none">{v?.message ?? "No audio."}</p>}
        {state === "analysing" && v?.parts && <div className="md-smart-bar" role="progressbar" aria-label="Analysing" aria-valuemin={0} aria-valuemax={v.parts.total} aria-valuenow={v.parts.done}><i style={{ width: `${((v.parts.done + 0.5) / v.parts.total) * 100}%` }} /></div>}
      </div>
      <div className={mode === "write" ? "md-smart-dials" : "md-smart-dials md-wait"} data-guide="smart-dials">
        {DIALS.map((d) => (
          <PanKnob
            key={d.key}
            label={d.label}
            value={d.key === "ride" ? s.set.strength : s.dials[d.key]}
            min={d.lo}
            max={d.hi}
            step={d.step}
            def={d.def}
            {...(d.log ? { log: true } : {})}
            {...(d.bi ? { bi: true } : {})}
            {...(smartCustom(s, d.key) ? { mark: "custom" } : {})}
            fmt={d.fmt}
            tip={d.tip}
            shiftFine
            disabled={inert}
            testId={`smart-${d.key}`}
            onPreview={() => undefined}
            onCommit={(x) => p.onEdit(`${d.label} · Smart-rider · ${t.name}`, (q) => setSmartDial(q, t.id, m.id, d.key, x))}
            onReset={() => {
              const patch = smartDialSettings(d.key, d.def);
              const at = d.key === "ride" || (s.dials[d.key] === d.def && Object.entries(patch).every(([k, x]) => s.set[k as keyof SmartSettings] === x));
              if (at && !(d.key === "ride" && s.set.strength !== d.def)) return;
              p.onEdit(`Reset ${d.label} · Smart-rider · ${t.name}`, (q) => setSmartDial(q, t.id, m.id, d.key, d.def));
            }}
          />
        ))}
      </div>
      <div className="md-smart-row">
        <div className="md-smart-stages" role="group" aria-label="Stages" data-guide="smart-stages">
          {SMART_STAGES.map((x) => (
            <button key={x.key} role="switch" aria-checked={s.on[x.key]} className="md-smart-stage" style={{ ["--c" as string]: `var(${STAGE_COLOUR[x.key]})` }} data-testid={`smart-on-${x.key}`} disabled={inert} onClick={() => p.onEdit(`${s.on[x.key] ? "Switch off" : "Switch on"} ${x.name} · Smart-rider · ${t.name}`, (q) => setSmartStage(q, t.id, m.id, x.key, !s.on[x.key]))}><i aria-hidden="true" />{x.name}</button>
          ))}
        </div>
        <div className={over ? "md-smart-read md-over" : "md-smart-read"} data-guide="smart-under" data-testid="smart-under">
          <span>Under a dip</span>
          <b>{under ? `${Math.round(under.any * 100)} %` : "–"}{over ? " · a lot" : ""}</b>
          <div className="md-smart-under" aria-hidden="true"><i style={{ width: `${(under?.any ?? 0) * 100}%` }} /><s style={{ left: `${UNDER_LIMIT * 100}%` }} /></div>
        </div>
        <div className="md-smart-read" data-guide="smart-swing" data-testid="smart-swing">
          <span>Loudness swing</span>
          <b>{run ? `${run.swing.toFixed(1)} → ${run.swingOut.toFixed(1)} LU` : "–"}</b>
        </div>
        <div className="md-smart-read" data-guide="smart-peak" data-testid="smart-peak">
          <span>Peak</span>
          <b>{run ? `${peakDb(run.peak)} → ${peakDb(run.peakOut)} dBFS` : "–"}</b>
        </div>
      </div>
      <details className="md-smart-details" data-guide="smart-details">
        <summary data-testid="smart-details">Details</summary>
        <div className="md-smart-groups">
          {groups.map((gr) => (
            <section key={gr} aria-label={gr}>
              <h3>{gr}</h3>
              {SMART_KEYS.filter((k) => SMART_SETTINGS[k].group === gr).map((k) => {
                const x = SMART_SETTINGS[k];
                return <Setting key={k} x={x} name={`${gr} ${x.label}`} value={s.set[k]} neutral={SMART_DEFAULTS[k]} disabled={inert} testId={`smart-set-${k}`} onCommit={(q) => p.onEdit(`${gr} ${x.label} · Smart-rider · ${t.name}`, (r) => setSmartSettings(r, t.id, m.id, { [k]: q }))} />;
              })}
            </section>
          ))}
        </div>
      </details>
      <p className="md-smart-status" role="status" data-testid="smart-status">{status}</p>
    </div>
  );
}

/** Whether the lane's points in view lie too close together to be told apart. */
export function dense(lane: SmartCurve, V: { readonly a: number; readonly b: number }, px: number): boolean {
  let n = 0;
  for (let i = 0; i < lane.length; i += 2) if (lane[i]! >= V.a && lane[i]! <= V.b) n++;
  return n * 3 > px;
}

function Setting(p: { x: SmartSetting; name: string; value: number; neutral: number; disabled: boolean; testId: string; onCommit(v: number): void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const { x } = p;
  const v = draft ?? p.value;
  const log = x.log === true && x.lo > 0;
  return (
    <div className="md-loom-row">
      <div className="md-loom-rl" aria-hidden="true"><span>{x.label}</span><output>{settingText(x, v)}</output></div>
      <Slider
        className="md-hbar md-loom-sl"
        label={p.name}
        tip={x.does}
        testId={p.testId}
        value={v}
        min={x.lo}
        max={x.hi}
        step={x.step}
        fine={Math.min(x.step, 0.1)}
        neutral={p.neutral}
        disabled={p.disabled}
        {...(log ? { toPos: (q: number) => Math.log(q / x.lo) / Math.log(x.hi / x.lo), fromPos: (q: number) => x.lo * Math.pow(x.hi / x.lo, q) } : {})}
        text={(q) => settingText(x, q)}
        onPreview={setDraft}
        onCommit={(q) => p.onCommit(q)}
      ><i /></Slider>
    </div>
  );
}
