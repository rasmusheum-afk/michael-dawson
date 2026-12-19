// The Compressor after the owner's LUFS compressor and gate artifact (owner's notes, 2026-12-10;
// docs/spec/modules/compressor.md). Laid out as the artifact: on the left the lanes (waveform,
// momentary loudness with both thresholds, gain), the transport and the figures; on the right the
// transfer curve and the controls in three groups, then auto gain-match. It runs live, so there is
// no Render and no Download: every change is heard at once and is one undo step (a drag is one).
// Original and Processed compare (X switches, B holds the original, D holds what it changes).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { COMP_LOOM_DEFAULTS, compWindowMin, MASTER_AUTO_GAIN_WHY, MASTER_ID, refuse, setCompLoom, setModuleAutoGain, type CompLoomModule, type CompLoomSettings } from "@md/project";
import type { LoomView } from "@md/graph";
import type { CompAudition } from "./Desk.tsx";
import { Slider } from "./Slider.tsx";
import { fmtDb } from "./taper.ts";
import { paintSetup, type WinProps } from "./windows.tsx";

type Key = "threshold" | "ratio" | "knee" | "kneeQ" | "attackMs" | "releaseMs" | "lookaheadMs" | "gate.threshold" | "gate.range" | "gate.knee" | "gate.attackMs" | "gate.releaseMs" | "windowMs" | "mix" | "makeupDb";
/** "level" is LUFS (dBFS for RMS and peak), "lu" is LU (dB for RMS and peak). */
type Unit = "level" | "lu" | "db" | "ms" | "ratio" | "pct" | "none";

interface Row {
  readonly k: Key;
  readonly label: string;
  /** Its name in an undo step: "Compressor knee Q · Bass". */
  readonly short: string;
  readonly lo: number;
  readonly hi: number;
  /** The artifact's step (arrows), and the finer one ⌥ moves by. */
  readonly step: number;
  readonly fine: number;
  readonly unit: Unit;
}

/** The artifact's controls in its three groups, with its ranges and steps. */
const GROUPS: readonly (readonly [string, readonly Row[]])[] = [
  ["Compressor", [
    { k: "threshold", label: "Threshold", short: "threshold", lo: -60, hi: 0, step: 0.5, fine: 0.1, unit: "level" },
    { k: "ratio", label: "Ratio", short: "ratio", lo: 1, hi: 20, step: 0.1, fine: 0.01, unit: "ratio" },
    { k: "knee", label: "Knee level (width)", short: "knee", lo: 0, hi: 24, step: 0.5, fine: 0.1, unit: "lu" },
    { k: "kneeQ", label: "Knee Q (curve shape)", short: "knee Q", lo: 1, hi: 4, step: 0.1, fine: 0.01, unit: "none" },
    { k: "attackMs", label: "Attack", short: "attack", lo: 0, hi: 300, step: 1, fine: 0.1, unit: "ms" },
    { k: "releaseMs", label: "Release", short: "release", lo: 5, hi: 1500, step: 5, fine: 1, unit: "ms" },
    { k: "lookaheadMs", label: "Lookahead", short: "lookahead", lo: 0, hi: 100, step: 1, fine: 1, unit: "ms" },
  ]],
  ["Gate", [
    { k: "gate.threshold", label: "Threshold", short: "gate threshold", lo: -80, hi: -20, step: 0.5, fine: 0.1, unit: "level" },
    { k: "gate.range", label: "Range", short: "gate range", lo: 0, hi: 80, step: 1, fine: 0.1, unit: "db" },
    { k: "gate.knee", label: "Knee width", short: "gate knee", lo: 0, hi: 12, step: 0.5, fine: 0.1, unit: "lu" },
    { k: "gate.attackMs", label: "Attack (opening)", short: "gate attack", lo: 0, hi: 200, step: 1, fine: 0.1, unit: "ms" },
    { k: "gate.releaseMs", label: "Release (closing)", short: "gate release", lo: 5, hi: 2000, step: 5, fine: 1, unit: "ms" },
  ]],
  ["Output", [
    { k: "windowMs", label: "Measuring window", short: "measuring window", lo: 50, hi: 400, step: 50, fine: 50, unit: "ms" },
    { k: "mix", label: "Dry/wet", short: "dry/wet", lo: 0, hi: 100, step: 1, fine: 0.1, unit: "pct" },
    { k: "makeupDb", label: "Manual makeup", short: "manual makeup", lo: -12, hi: 18, step: 0.5, fine: 0.1, unit: "db" },
  ]],
];

const minus = (s: string) => s.replace("-", "−");
const signed = (v: number, d = 1) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
const places = (x: number) => (x >= 1 ? 0 : x >= 0.1 ? 1 : 2);

/** The artifact's decimals for a value, more only when ⌥ has fine-tuned it. */
function decimals(x: number, step: number, fine: number): number {
  const most = places(fine);
  for (let d = places(step); d < most; d++) if (Math.abs(x - Number(x.toFixed(d))) < 1e-9) return d;
  return Math.max(places(step), most);
}

function unitOf(u: Unit, det: CompLoomSettings["detector"]): string {
  if (u === "level") return det === "loudness" ? " LUFS" : " dBFS";
  if (u === "lu") return det === "loudness" ? " LU" : " dB";
  return u === "db" ? " dB" : u === "ms" ? " ms" : u === "ratio" ? ":1" : u === "pct" ? "%" : "";
}

function valueOf(m: CompLoomSettings, k: Key): number {
  if (k === "mix") return Math.round(m.mix * 1000) / 10;
  if (k.startsWith("gate.")) return m.gate[k.slice(5) as keyof CompLoomSettings["gate"]];
  return m[k as Exclude<Key, "mix" | `gate.${string}`>];
}

function patchOf(m: CompLoomSettings, k: Key, v: number): Partial<CompLoomSettings> {
  if (k === "mix") return { mix: Math.round(v * 10) / 1000 };
  if (k.startsWith("gate.")) return { gate: { ...m.gate, [k.slice(5)]: v } };
  return { [k]: v };
}

/** The transfer curve's handles: where each sits in input and output level. */
export interface CompHandle {
  readonly kind: "threshold" | "knee-lo" | "knee-hi" | "gate";
  readonly x: number;
  readonly y: number;
}

export function compHandles(m: CompLoomSettings, makeup: number): CompHandle[] {
  const out = (x: number) => x + mixDb(compCurveDb(x, m), m.mix) + makeup;
  const hs: CompHandle[] = [{ kind: "threshold", x: m.threshold, y: out(m.threshold) }];
  if (m.knee > 0.05) {
    hs.push({ kind: "knee-lo", x: m.threshold - m.knee / 2, y: out(m.threshold - m.knee / 2) });
    hs.push({ kind: "knee-hi", x: m.threshold + m.knee / 2, y: out(m.threshold + m.knee / 2) });
  } else hs.push({ kind: "knee-hi", x: m.threshold + 3, y: out(m.threshold + 3) });
  if (m.gate.range > 0) hs.push({ kind: "gate", x: m.gate.threshold, y: out(m.gate.threshold) });
  return hs;
}

/** The compressor's and the gate's static curves (the artifact's gC and gG), for the transfer
 *  curve. Display only: the sound is made in the engine. */
export function compCurveDb(x: number, m: CompLoomSettings): number {
  const k = 1 / m.ratio - 1;
  const w = Math.max(m.knee, 1e-6);
  const a = m.threshold - m.knee / 2;
  const u = (x - a) / w;
  const c = u <= 0 ? 0 : u < 1 ? ((k * w) / m.kneeQ) * Math.pow(u, m.kneeQ) : k * (w / m.kneeQ + (x - a - w));
  const gw = Math.max(m.gate.knee, 1e-6);
  const gu = Math.max(0, Math.min(1, (m.gate.threshold + m.gate.knee / 2 - x) / gw));
  return c - m.gate.range * gu * gu * (3 - 2 * gu);
}

const mixDb = (g: number, mix: number) => 20 * Math.log10(1 - mix + mix * Math.pow(10, g / 20));
/** Where a letter types rather than plays: X, B and D are left to it. */
export const TYPING = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable=true]";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The legend's line, drawn as the lanes draw it: dashed for the input, solid for the output,
 *  glowing in its own lane for the gain, so colour is never the only cue. */
export function Swatch(p: { colour: string; dash?: boolean; wide?: boolean; glow?: boolean }) {
  return (
    <svg width="22" height="8" aria-hidden="true" style={{ marginRight: 6, verticalAlign: "middle", overflow: "visible" }}>
      <line x1="1" y1="4" x2="21" y2="4" stroke={p.colour} strokeWidth={p.wide ? 3 : 1.5} strokeDasharray={p.dash ? "4 3" : undefined} strokeLinecap="round" style={p.glow ? { filter: `drop-shadow(0 0 3px ${p.colour})` } : undefined} />
    </svg>
  );
}

export function LoomCompBody(p: WinProps & { m: CompLoomModule; index: number }) {
  const t = p.track;
  const onMaster = t.id === MASTER_ID;
  const onGroup = (p.project.groups ?? []).some((g) => g.id === t.id);
  const [draft, setDraft] = useState<Partial<CompLoomSettings> | null>(null);
  const [tfHover, setTfHover] = useState<CompHandle["kind"] | null>(null);
  const shown: CompLoomModule = draft ? { ...p.m, ...draft, gate: { ...p.m.gate, ...draft.gate } } : p.m;
  const auto = p.m.autoGain === true;
  const cv = p.compView?.(t.id, shown) ?? null;
  const view = cv?.view ?? null;
  const n = view ? view.level.length : 0;
  const unitL = shown.detector === "loudness" ? "LUFS" : "dBFS";
  const unitU = shown.detector === "loudness" ? "LU" : "dB";
  const ca = p.compAudition;
  const heard: CompAudition["mode"] | null = ca?.strip === t.id && ca.module === p.m.id ? ca.mode : null;
  const lanes = useRef<HTMLCanvasElement>(null);
  const tfc = useRef<HTMLCanvasElement>(null);
  const ph = useRef<HTMLDivElement>(null);
  /** The visible span in milliseconds (the artifact's V). */
  const [span, setSpan] = useState<{ a: number; b: number } | null>(null);
  const V = span && span.b <= n ? span : { a: 0, b: Math.max(1, n) };
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = lanes.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The lanes, drawn when what they show changes.
  useEffect(() => {
    const c = lanes.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v } = s;
    const k = h / 440;
    const lh = Math.round(150 * k);
    const gap = Math.round(12 * k);
    const L: readonly [readonly [number, number, string], readonly [number, number, string], readonly [number, number, string]] = [
      [0, lh, "Waveform"],
      [lh + gap, lh, `Momentary ${shown.detector === "loudness" ? "loudness" : shown.detector === "rms" ? "RMS" : "peak"} (${unitL})`],
      [2 * (lh + gap), h - 2 * (lh + gap), "Gain (dB)"],
    ];
    g.font = `12px ${v("--md-sans")}`;
    g.textBaseline = "top";
    for (const [y, hh, title] of L) {
      g.globalAlpha = 0.35;
      g.fillStyle = v("--md-line");
      g.fillRect(0, y, w, hh);
      g.globalAlpha = 1;
      g.fillStyle = v("--md-text-3");
      g.fillText(title, 8, y + 6);
    }
    if (!view || n === 0) {
      g.textAlign = "center";
      g.fillStyle = v("--md-text-3");
      g.fillText(cv?.message ?? "Measuring what the compressor hears…", w / 2, h / 2);
      g.textAlign = "left";
      return;
    }
    // Each pixel's milliseconds.
    const at = (i: number) => Math.floor(V.a + ((V.b - V.a) * i) / w);
    const upto = (i: number) => Math.max(at(i) + 1, Math.floor(V.a + ((V.b - V.a) * (i + 1)) / w));
    const wave = (lo: Float32Array, hi: Float32Array, colour: string, alpha: number) => {
      const mid = L[0][0] + lh / 2 + 3 * k;
      const sc = 64 * k;
      g.fillStyle = colour;
      g.globalAlpha = alpha;
      for (let i = 0; i < w; i++) {
        let mn = 0;
        let mx = 0;
        for (let j = at(i), e = Math.min(n, upto(i)); j < e; j++) {
          if (lo[j]! < mn) mn = lo[j]!;
          if (hi[j]! > mx) mx = hi[j]!;
        }
        g.fillRect(i, mid - mx * sc, 1, Math.max(1, (mx - mn) * sc));
      }
      g.globalAlpha = 1;
    };
    // The input faint behind, the output solid in front.
    wave(view.inLo, view.inHi, v("--md-orange"), 0.4);
    wave(view.outLo, view.outHi, v("--md-teal"), 0.85);
    // The pixel's mean of a per-millisecond lane (the artifact's pv).
    const pv = (arr: Float32Array, i: number): number | null => {
      const a = at(i);
      const b = upto(i);
      if (a < 0 || a >= arr.length) return null;
      const q = Math.max(1, (b - a) >> 4);
      let sum = 0;
      let c = 0;
      for (let j = a; j < Math.min(b, arr.length); j += q) {
        sum += arr[j]!;
        c++;
      }
      return sum / c;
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
    let top = -120;
    for (const x of view.level) if (x > top) top = x;
    const hi = top + 2;
    const lo = hi - 60;
    const ly = L[1][0];
    const Y = (x: number) => ly + lh - Math.max(0, Math.min(1, (x - lo) / (hi - lo))) * lh;
    g.setLineDash([5, 5]);
    g.lineWidth = 1;
    g.textAlign = "right";
    // The two thresholds' names never sit on each other: when the lines are close, the upper
    // line's name goes above it and the lower's below (the gate's, when they are level).
    const yc = Y(shown.threshold);
    const yg = Y(shown.gate.threshold);
    const close = Math.abs(yg - yc) < 16;
    for (const [y, name, below] of [[yc, "comp threshold", close && yc > yg], [yg, "gate threshold", close && yg >= yc]] as const) {
      g.strokeStyle = v("--md-text-3");
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
      g.fillStyle = v("--md-text-3");
      g.fillText(name, w - 8, below ? y + 3 : y - 15);
    }
    g.setLineDash([]);
    g.textAlign = "left";
    line(view.level, v("--md-orange"), 1.2, Y, [6, 4]);
    line(view.levelOut, v("--md-teal"), 2, Y);
    const gy = L[2][0];
    const gh = L[2][1];
    const gm = Math.max(6, view.gainMax);
    const Yg = (x: number) => gy + gh / 2 - (x / gm) * (gh / 2 - 8);
    g.strokeStyle = v("--md-text-3");
    g.globalAlpha = 0.5;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, Yg(0));
    g.lineTo(w, Yg(0));
    g.stroke();
    g.globalAlpha = 1;
    g.shadowColor = v("--md-pink");
    g.shadowBlur = 8;
    line(view.gain, v("--md-pink"), 2, Yg);
    g.shadowBlur = 0;
    g.fillStyle = v("--md-text-3");
    g.textAlign = "right";
    g.fillText(`±${gm.toFixed(1)} dB`, w - 8, gy + 6);
    g.textAlign = "left";
  }, [view, V.a, V.b, width, shown.threshold, shown.gate.threshold, shown.detector, cv?.message]); // eslint-disable-line react-hooks/exhaustive-deps

  // The transfer curve, drawn when the settings change.
  const mk = auto ? (view?.matchDb ?? 0) : shown.makeupDb;
  const curveKey = JSON.stringify([shown.threshold, shown.ratio, shown.knee, shown.kneeQ, shown.gate, shown.mix, mk, unitL]);
  useEffect(() => {
    const c = tfc.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w: size, v } = s;
    const M = 26;
    const lo = -80;
    const hi = 0;
    const X = (x: number) => M + ((x - lo) / (hi - lo)) * (size - M - 8);
    const Y = (x: number) => size - M - ((x - lo) / (hi - lo)) * (size - M - 8);
    g.font = `11px ${v("--md-sans")}`;
    g.fillStyle = g.strokeStyle = v("--md-text-3");
    g.lineWidth = 1;
    for (let x = -80; x <= 0; x += 20) {
      g.globalAlpha = 0.3;
      g.beginPath();
      g.moveTo(X(x), Y(lo));
      g.lineTo(X(x), Y(hi));
      g.moveTo(X(lo), Y(x));
      g.lineTo(X(hi), Y(x));
      g.stroke();
      g.globalAlpha = 1;
      g.textAlign = "center";
      g.fillText(minus(String(x)), X(x), size - 13);
      g.textAlign = "right";
      g.fillText(minus(String(x)), M - 4, Y(x) + 4);
    }
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(X(lo), Y(lo));
    g.lineTo(X(hi), Y(hi));
    g.stroke();
    g.setLineDash([]);
    // Input along the bottom, output up the side (owner's list, 2026-12-19).
    g.textAlign = "center";
    g.fillText(`Input (${unitL})`, size / 2 + 10, size - 1);
    g.save();
    g.translate(9, size / 2);
    g.rotate(-Math.PI / 2);
    g.fillText(`Output (${unitL})`, 0, 0);
    g.restore();
    g.save();
    g.beginPath();
    g.rect(M, 4, size - M - 4, size - M - 4);
    g.clip();
    g.strokeStyle = v("--md-pink");
    g.lineWidth = 2.5;
    g.shadowColor = v("--md-pink");
    g.shadowBlur = 8;
    g.beginPath();
    for (let x = lo; x <= hi; x += 0.5) {
      const o = x + mixDb(compCurveDb(x, shown), shown.mix) + mk;
      if (x === lo) g.moveTo(X(x), Y(o));
      else g.lineTo(X(x), Y(o));
    }
    g.stroke();
    g.restore();
    // The handles, as the EQ's points (owner's list, 2026-12-19: "Bezier-tool style"): the
    // threshold on the curve (sideways for the threshold, up and down for the ratio), the knee's
    // two ends, and the gate's threshold.
    for (const h of compHandles(shown, mk)) {
      const hx = X(h.x);
      const hy = Y(h.y);
      g.fillStyle = h.kind === "gate" ? v("--md-teal") : v("--md-text");
      g.strokeStyle = v("--md-bg");
      g.lineWidth = 1.5;
      g.beginPath();
      if (h.kind === "threshold") g.arc(hx, hy, 6, 0, Math.PI * 2);
      else g.rect(hx - 4, hy - 4, 8, 8);
      g.fill();
      g.stroke();
      if (tfHover === h.kind) {
        g.strokeStyle = v("--md-text");
        g.beginPath();
        g.arc(hx, hy, 10, 0, Math.PI * 2);
        g.stroke();
      }
    }
  }, [curveKey, tfHover]); // eslint-disable-line react-hooks/exhaustive-deps

  // Dragging a handle on the transfer curve: heard and drawn as it goes, one step on release.
  const tfDrag = useRef<{ kind: CompHandle["kind"]; x: number; y: number; m: CompLoomSettings } | null>(null);
  const tfMap = () => {
    const c = tfc.current!;
    const r = c.getBoundingClientRect();
    const size = r.width;
    const M = 26;
    const toDb = (px: number) => -80 + (px / (size - M - 8)) * 80;
    return { r, size, M, inX: (cx: number) => toDb(cx - r.left - M), inY: (cy: number) => toDb(size - M - (cy - r.top)) };
  };
  const handleAt = (cx: number, cy: number): CompHandle["kind"] | null => {
    const mp = tfMap();
    const x = mp.inX(cx);
    const y = mp.inY(cy);
    const per = 80 / (mp.size - mp.M - 8);
    let best: CompHandle["kind"] | null = null;
    let bd = 12 * per;
    for (const h of compHandles(shown, mk)) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bd) {
        bd = d;
        best = h.kind;
      }
    }
    return best;
  };
  const dragPatch = (d: NonNullable<typeof tfDrag.current>, cx: number, cy: number, fine: boolean): Partial<CompLoomSettings> => {
    const mp = tfMap();
    const k = fine ? 0.25 : 1;
    const dx = (mp.inX(cx) - mp.inX(d.x)) * k;
    const dy = (mp.inY(cy) - mp.inY(d.y)) * k;
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    if (d.kind === "threshold") {
      const threshold = Math.round(clamp(d.m.threshold + dx, -60, 0) * 10) / 10;
      // Up flattens less (lower ratio), down squashes more: the slope above the threshold.
      const slope = clamp(1 / d.m.ratio + dy / Math.max(6, -threshold + 6), 1 / 20, 1);
      return { threshold, ratio: Math.round(clamp(1 / slope, 1, 20) * 100) / 100 };
    }
    if (d.kind === "knee-lo") return { knee: Math.round(clamp(d.m.knee - 2 * dx, 0, 24) * 10) / 10 };
    if (d.kind === "knee-hi") return { knee: Math.round(clamp(d.m.knee + 2 * dx, 0, 24) * 10) / 10 };
    return { gate: { ...d.m.gate, threshold: Math.round(clamp(d.m.gate.threshold + dx, -80, -20) * 10) / 10 } };
  };
  const tfDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const kind = handleAt(e.clientX, e.clientY);
    if (!kind || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    tfDrag.current = { kind, x: e.clientX, y: e.clientY, m: p.m };
    e.preventDefault();
  };
  const tfMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = tfDrag.current;
    if (!d) {
      const k = handleAt(e.clientX, e.clientY);
      if (k !== tfHover) setTfHover(k);
      e.currentTarget.style.cursor = k ? (k === "threshold" ? "move" : "ew-resize") : "default";
      return;
    }
    const patch = dragPatch(d, e.clientX, e.clientY, e.altKey);
    setDraft(patch);
    const r = setCompLoom(p.project, t.id, p.m.id, patch);
    if (r.ok) p.onPreview(r.project);
  };
  const tfUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = tfDrag.current;
    tfDrag.current = null;
    if (!d) return;
    const patch = dragPatch(d, e.clientX, e.clientY, e.altKey);
    p.onPreview(null);
    setDraft(null);
    const what = d.kind === "threshold" ? "threshold and ratio" : d.kind === "gate" ? "gate threshold" : "knee";
    const was = d.m as unknown as Record<string, unknown>;
    const changed = Object.entries(patch).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k]));
    if (changed) p.onEdit(`Compressor ${what} · ${t.name}`, (q) => setCompLoom(q, t.id, p.m.id, patch));
  };

  // The playhead, moved without redrawing the lanes.
  const posMs = cv ? ((p.playhead - cv.from) * 1000) / cv.rate : 0;
  useEffect(() => {
    const e = ph.current;
    if (!e) return;
    const f = (posMs - V.a) / (V.b - V.a);
    e.style.display = !view || f < 0 || f > 1 ? "none" : "block";
    e.style.left = `${f * 100}%`;
  });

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
  const zoom = (f: number, by: number) => {
    const c = V.a + (V.b - V.a) * f;
    const len = Math.min(n, Math.max(60, (V.b - V.a) * by));
    let a = c - len * f;
    let b = a + len;
    if (a < 0) {
      b -= a;
      a = 0;
    }
    if (b > n) {
      a = Math.max(0, a - (b - n));
      b = n;
    }
    setSpan({ a, b });
  };
  const seekMs = (ms: number) => cv && p.onSeek?.(Math.round(cv.from + (Math.max(0, Math.min(n, ms)) * cv.rate) / 1000));
  const click = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!view) return;
    e.currentTarget.focus();
    const r = e.currentTarget.getBoundingClientRect();
    seekMs(V.a + ((V.b - V.a) * (e.clientX - r.left)) / r.width);
  };
  const laneKeys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!view || e.metaKey || e.ctrlKey) return;
    const step = e.shiftKey ? 10_000 : 1_000;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") seekMs(posMs + (e.key === "ArrowLeft" ? -step : step));
    else if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") zoom(Math.max(0, Math.min(1, (posMs - V.a) / (V.b - V.a))), 0.8);
    else if (e.key === "-" || e.code === "NumpadSubtract") zoom(Math.max(0, Math.min(1, (posMs - V.a) / (V.b - V.a))), 1.25);
    else if (e.key === "0" || e.code === "Numpad0") setSpan(null);
    else if (e.key === "Home") seekMs(0);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // A drag is heard and drawn as it goes and is one step when it lets go; a key is one step.
  const preview = (k: Key, v: number | null) => {
    if (v === null) {
      p.onPreview(null);
      setDraft(null);
      return;
    }
    const patch = patchOf(p.m, k, v);
    setDraft(patch);
    const r = setCompLoom(p.project, t.id, p.m.id, patch);
    if (r.ok) p.onPreview(r.project);
  };
  const commit = (r: Row, v: number) => {
    const patch = patchOf(p.m, r.k, v);
    p.onEdit(`Compressor ${r.short} · ${t.name}`, (q) => setCompLoom(q, t.id, p.m.id, patch));
  };

  // What playback hears. X latches Original or Processed; B (the original) and D (only what the
  // compressor changes) are held, and letting go goes back to what X latched.
  const latched = useRef(heard === "original");
  const held = useRef<"KeyB" | "KeyD" | null>(null);
  const hear = (mode: CompAudition["mode"] | null) => p.onCompAudition?.(t.id, p.m.id, mode);
  const pick = (original: boolean) => {
    latched.current = original;
    if (!held.current) hear(original ? "original" : null);
  };
  const keys = (e: globalThis.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code !== "KeyB" && e.code !== "KeyD" && (e.code !== "KeyX" || e.shiftKey)) return;
    if ((e.target as HTMLElement).closest(TYPING)) return;
    // The keys are this window's: the page behind never sees them (on the Deck D duplicates). On
    // the master the comparison is not here: the status says how.
    e.stopPropagation();
    e.preventDefault();
    if (e.repeat || onMaster) return;
    if (e.code === "KeyX") pick(!latched.current);
    else {
      held.current = e.code;
      hear(e.code === "KeyB" ? "original" : "removed");
    }
  };
  const release = () => {
    if (!held.current) return;
    held.current = null;
    hear(latched.current ? "original" : null);
  };
  const live = useRef({ keys, release, heard });
  live.current = { keys, release, heard };
  // The keys reach the window wherever its focus is, on a control or on the window itself (it
  // takes the focus as it opens), so they are listened for on the window. A hold ends when its key
  // comes up anywhere, or when the page loses the focus.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    if (!box) return;
    const down = (e: globalThis.KeyboardEvent) => live.current.keys(e);
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      live.current.release();
    };
    const lost = () => live.current.release();
    const hidden = () => document.hidden && lost();
    box.addEventListener("keydown", down);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      box.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      // Closing the window, or this compressor going, ends what it was playing.
      if (live.current.heard) hear(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const f = (x: number, d = 2) => minus(x.toFixed(d));
  const loud = shown.detector === "loudness";
  const tiles: readonly [string, string, string][] = [
    [loud ? "Mean loudness" : "Mean level", view ? `${f(view.mean)} ${unitL}` : "—", view ? `output ${f(view.meanOut)} ${unitL}` : "measured per millisecond"],
    ["Average deviation", view ? `${f(view.deviation)} ${unitU}` : "—", view ? `output ${f(view.deviationOut)} ${unitU}` : "from the mean"],
    ["Gain-match", view ? `${signed(view.matchDb)} dB` : "—", auto ? "applied to the output" : "manual makeup"],
    ["Deepest reduction", view ? `${f(view.reductionDb, 1)} dB` : "—", "before gain-match"],
    ["Peak guard", "not used", view ? `output peak ${signed(view.peakDb, 1)} dBFS` : "—"],
  ];
  const compare = "To compare on the master, bypass the Compressor (On, above) and play again.";
  const status = onMaster
    ? `${cv?.message ?? ""} ${compare}`.trim()
    : heard === "removed"
      ? "Playing only what the compressor changes: the original minus what you hear with it. Let go of D to hear the mix."
      : heard === "original"
        ? `Playing the original: the compressor is bypassed until you ${held.current === "KeyB" ? "let go of B" : "choose Processed"}.`
        : !cv
          ? ""
          : cv.state === "empty"
            ? (cv.message ?? "")
            : cv.state === "measuring"
              ? (view ? "Drawing the new settings…" : "Measuring what the compressor hears…")
              : "Drawn for the settings shown. Changes are heard at once; ⌘Z undoes.";
  // Before anything is measured there is no song to place the playhead in (the artifact's 0:00).
  const secs = view && cv ? (p.playhead - cv.from) / cv.rate : 0;
  const agDb = auto && !onMaster ? (p.autoGainDb?.(t.id, p.index) ?? 0) : null;
  // The master has no whole-song measure for auto gain-match: switched off, it rests there.
  const agRest = onMaster && !auto;
  // The hint names what this window's keys do here: the lanes' keys only when the lanes are drawn,
  // X, B and D only where the comparison is (not on the master).
  const hint = [view ? "Scroll to zoom, click to seek, double-click to reset the view." : "", onMaster ? "" : "X switches Original and Processed; hold B to hear the original, D to hear only what the compressor changes.", "? shows every key."].filter(Boolean).join(" ");

  return (
    <div className="md-loom" ref={root}>
      <section className="md-loom-main">
        <div className="md-loom-top">
          <span data-guide="comp-about">A compressor and gate that listen in momentary {loud ? "LUFS" : shown.detector === "rms" ? "RMS" : "peak"}.</span>
          <span className="md-loom-legend" role="group" aria-label="Legend: input dashed and faint, output solid, gain in its own lane" data-guide={view ? "comp-lanes" : "comp-lanes-empty"}>
            <span><Swatch colour="var(--md-orange)" dash />Input</span>
            <span><Swatch colour="var(--md-teal)" wide />Output</span>
            <span><Swatch colour="var(--md-pink)" wide glow />Gain</span>
          </span>
        </div>
        <div className="md-loom-cvw">
          <canvas
            ref={lanes}
            tabIndex={view ? 0 : -1}
            role={view ? "application" : "img"}
            aria-roledescription={view ? "loudness lanes" : undefined}
            data-testid="comp-lanes"
            data-guide={view ? "comp-lanes" : "comp-lanes-empty"}
            aria-label={view ? `Waveform, ${unitL} and gain over time. Click to move the playhead, wheel to zoom, double-click to show the whole song. ← → move the playhead a second (⇧ ten), + − zoom, 0 shows the whole song.` : `Compressor lanes: ${cv?.message ?? "nothing drawn yet"}`}
            onPointerDown={click}
            onDoubleClick={() => setSpan(null)}
            onKeyDown={laneKeys}
          />
          <div ref={ph} className="md-loom-ph" />
        </div>
        <div className="md-loom-tr">
          <button className="md-wb md-pill" data-testid="comp-play" data-guide="comp-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
          <span className="md-loom-ab" role="radiogroup" aria-label="Playback source" data-guide="comp-ab" title={onMaster ? compare : undefined}>
            <button role="radio" aria-checked={heard === "original"} data-testid="comp-original" disabled={onMaster} tabIndex={heard === "original" ? 0 : -1} title={onMaster ? compare : "Hear the channel with this compressor bypassed (X switches, hold B)"} onClick={() => pick(true)} onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); pick(false); (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus(); } }}>Original</button>
            <button role="radio" aria-checked={heard !== "original"} data-testid="comp-processed" disabled={onMaster} tabIndex={heard === "original" ? -1 : 0} title={onMaster ? compare : "Hear it compressed (X switches; hold D to hear only what it changes)"} onClick={() => pick(false)} onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); pick(true); (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus(); } }}>Processed</button>
          </span>
          {heard === "removed" && <span className="md-chip" data-testid="comp-difference">The difference (D)</span>}
          <span className="md-loom-time" data-testid="comp-time" data-guide="comp-time" aria-label={`Playhead ${clock(Math.max(0, secs))} of ${clock(n / 1000)}`}>{clock(Math.max(0, secs))} / {clock(n / 1000)}</span>
          {!onMaster && <p className="md-loom-hint" data-testid="comp-hint" data-guide={view ? "comp-lanes" : "comp-ab"}>{hint}</p>}
        </div>
        <div className="md-loom-stats" data-testid="comp-stats" data-guide="comp-stats">
          {tiles.map(([a, b, c]) => (
            <div key={a} className="md-loom-t"><span>{a}</span><b>{b}</b><i>{c}</i></div>
          ))}
        </div>
      </section>
      <aside className="md-loom-side" data-guide="comp-controls">
        <canvas ref={tfc} className="md-loom-tf" role="img" data-guide="comp-transfer" data-testid="comp-transfer" onPointerDown={tfDown} onPointerMove={tfMove} onPointerUp={tfUp} onPointerLeave={() => !tfDrag.current && setTfHover(null)} aria-label={`Transfer curve: threshold ${f(shown.threshold, 1)} ${unitL}, ratio ${shown.ratio.toFixed(1)} to 1, knee ${shown.knee.toFixed(1)} ${unitU}; gate below ${f(shown.gate.threshold, 1)} ${unitL}, range ${shown.gate.range} dB.`} />
        <p className="md-loom-cap" data-guide="comp-transfer">Transfer curve: input along the bottom, output up the side; the dashed diagonal is no processing. Drag the round handle sideways for the threshold and up or down for the ratio, the squares for the knee and (teal) the gate; ⌥ drags finely.</p>
        {GROUPS.map(([group, rows]) => (
          <div key={group} role="group" aria-label={group}>
            <h3>{group}</h3>
            {group === "Output" && (
              <div className="md-loom-row">
                <label className="md-loom-rl" title={onMaster ? "The Master Compressor reads loudness only: RMS and peak are for channels and group buses." : undefined}>
                  Reads
                  <select data-testid="comp-detector" aria-label="What the compressor reads" value={p.m.detector} onChange={(e) => {
                    const d = e.currentTarget.value as CompLoomModule["detector"];
                    p.onEdit(`Compressor reads ${d === "loudness" ? "loudness" : d === "rms" ? "RMS" : "peak"} · ${t.name}`, (q) => setCompLoom(q, t.id, p.m.id, { detector: d }));
                  }}>
                    <option value="loudness">Loudness (LUFS)</option>
                    <option value="rms" disabled={onMaster}>RMS (dBFS){onMaster ? ", channels only" : ""}</option>
                    <option value="peak" disabled={onMaster}>Peak (dBFS){onMaster ? ", channels only" : ""}</option>
                  </select>
                </label>
              </div>
            )}
            {rows.map((r) => {
              const lo = r.k === "windowMs" ? compWindowMin(shown.detector) : r.lo;
              const step = r.k === "windowMs" && !loud ? 1 : r.step;
              const fine = r.k === "windowMs" && !loud ? 1 : r.fine;
              const x = valueOf(shown, r.k);
              const d = decimals(x, step, fine);
              const unit = unitOf(r.unit, shown.detector);
              const text = (y: number) => `${minus(y.toFixed(decimals(y, step, fine)))}${r.unit === "ratio" ? " to 1" : unit}`;
              const rest = r.k === "makeupDb" && auto ? "Auto gain-match sets the output level; switch it off to use Manual makeup." : r.k === "lookaheadMs" && onGroup ? "On a group bus the compressor runs on time, without lookahead: a group's delay is not made up yet." : null;
              const name = r.k.startsWith("gate.") ? `Gate ${r.label.charAt(0).toLowerCase()}${r.label.slice(1)}` : r.label;
              return (
                <div className="md-loom-row" key={r.k}>
                  <div className="md-loom-rl" aria-hidden="true"><span>{r.label}</span><output>{minus(x.toFixed(d))}{unit}</output></div>
                  <Slider
                    className="md-hbar md-loom-sl"
                    label={name}
                    testId={`comp-${r.k}`}
                    value={x}
                    min={lo}
                    max={r.hi}
                    step={step}
                    fine={fine}
                    neutral={valueOf(COMP_LOOM_DEFAULTS, r.k)}
                    text={text}
                    disabled={rest !== null}
                    {...(rest !== null ? { why: rest, onRefuse: () => p.onEdit(`Compressor ${r.short} · ${t.name}`, () => refuse(rest)) } : {})}
                    onPreview={(v) => preview(r.k, v)}
                    onCommit={(v) => commit(r, v)}
                  ><i /></Slider>
                </div>
              );
            })}
          </div>
        ))}
        <div className="md-loom-chk" data-guide="auto-gain">
          <label title={agRest ? MASTER_AUTO_GAIN_WHY : undefined}>
            <input type="checkbox" data-testid="auto-gain" checked={auto} aria-disabled={agRest ? true : undefined} onChange={(e) => p.onEdit(`Auto-gain ${e.currentTarget.checked ? "on" : "off"} · Compressor · ${t.name}`, (q) => setModuleAutoGain(q, t.id, p.m.id, e.currentTarget.checked))} />
            Auto gain-match to the input loudness
          </label>{" "}
          {agDb !== null && <b data-testid="auto-gain-db" aria-label={`Auto-gain ${fmtDb(agDb)} dB`}>{fmtDb(agDb)} dB</b>}
        </div>
        <p className="md-loom-msg" role="status" aria-live="polite" data-testid="comp-status" data-guide="comp-status">{status}</p>
      </aside>
    </div>
  );
}

export type { LoomView };
