// The Noise editor's window, after the owner's spectrogram noise editor artifact
// (docs/spec/modules/noise-editor.md; pp. 40–42; reference/demos/spectrogram-noise-editor.html;
// build prompt §12). Its three cards: the transport and what you hear (Original, Processed with its
// freshness dot, Removed noise), the time, the status and the progress bar; the spectrogram (what
// you hear is what you see) with the spectrum at the playhead beside it, Draw (Noise sample or
// Treat area), Delete area, the zoom, Floor and Ceiling, the legend and the readout; and the
// Subtraction settings with what each does, the result tiles and the areas typed exactly. A click
// selects the smallest area under the pointer; only the selected area moves or resizes; a drag
// elsewhere draws a new one (snapping to the clip's ends and the pitch range's ends; ⌘ turns the
// magnet off). Every change is one named step: no Apply, no undo of its own (⌘Z), no tool keys.
// The clip renders again after a change and the last render's pictures stay until the new ones
// are in. The window zooms, as the artifact's 19-second demo never needed to.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { NOISE_DEFAULTS, NOISE_MAX_AREAS, samples, setNoise, setNoiseAreas, type NoiseArea, type NoiseModule } from "@md/project";
import { usePaint, useSize } from "./ChorusQuadBody.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { fmtDb, hzWords } from "./SpectralBody.tsx";
import { fmtT } from "./spectralPaint.ts";
import { clamp } from "./chorusPaint.ts";
import type { NoiseLook, NoiseView } from "./Desk.tsx";
import { type WinProps } from "./windows.tsx";
import {
  HANDLE_CURSOR, NZ_FMIN, NZ_MINO, NZ_MINT_S, autoRange, columnAt, handleAt, insideArea, nzF, nzFmax, nzPlot, nzT, nzX, nzY,
  paintBase, paintHeatBar, paintOver, paintOverview, paintStrip, shownOf, type NzArea, type NzPic, type NzShown, type NzView,
} from "./noisePaint.ts";

type Hear = "original" | "processed" | "removed";
type Kind = NoiseArea["kind"];
/** An area as the pointer shapes it, before it is kept in whole samples and hertz. */
interface Fl {
  t0: number;
  t1: number;
  f0: number;
  f1: number;
}
type Drag =
  | { readonly mode: "seek" }
  | { readonly mode: "new"; readonly x0: number; readonly y0: number; readonly cx: number; readonly cy: number; moved: boolean }
  | { readonly mode: "move" | "resize"; readonly i: number; readonly h: string; readonly o: Fl; readonly sx: number; readonly sy: number; moved: boolean };
type SetKey = "reductionDb" | "sensitivityDb" | "smoothingMs" | "edgeMs" | "edgeSt";

const MINUS = "−";
/** The narrowest pitch view, octaves. */
const MIN_OCT = 1 / 3;
const KIND: Record<Kind, string> = { noise: "noise sample", treat: "treat area" };
const FIELD = { t0: "start", t1: "end", f0: "low edge", f1: "high edge" } as const;

/** The artifact's sliders, with what each does. */
const SL: readonly { k: SetKey; l: string; min: number; max: number; step: number; u: string; d: string }[] = [
  { k: "reductionDb", l: "Reduction", min: 6, max: 60, step: 1, u: " dB", d: "How far pitches that hold only noise are pulled down. Deeper gives a quieter, flatter floor." },
  { k: "sensitivityDb", l: "Sensitivity", min: -6, max: 6, step: 0.5, u: " dB", d: "Raises or lowers the noise model. Higher treats more of the borderline material as noise." },
  { k: "smoothingMs", l: "Smoothing", min: 20, max: 400, step: 10, u: " ms", d: "How long the decision for each pitch is held. Longer keeps the noise floor steady, shorter follows the notes faster." },
  { k: "edgeMs", l: "Edge, time", min: 5, max: 300, step: 5, u: " ms", d: "Fade across the left and right edge of each treat area." },
  { k: "edgeSt", l: "Edge, pitch", min: 0, max: 6, step: 0.25, u: " st", d: "Fade across the top and bottom edge of each treat area, in semitones." },
];
const sv = (k: SetKey, v: number) => (k === "sensitivityDb" ? `${v > 0 ? "+" : v < 0 ? MINUS : ""}${Math.abs(v).toFixed(1)}` : String(v).replace("-", MINUS));

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
/** The note nearest a pitch (the artifact's `noteOf`), or "" outside C0 to C8. */
export function noteOf(f: number): string {
  const n = Math.round(12 * Math.log2(f / 440) + 69);
  return n < 12 || n > 108 ? "" : `${NOTES[n % 12]}${Math.floor(n / 12) - 1}`;
}

/** The tags of the areas in order: N1, N2 for noise samples, T1, T2 for treat areas. */
export function areaTags(areas: readonly { kind: Kind }[]): string[] {
  const c = { noise: 0, treat: 0 };
  return areas.map((a) => `${a.kind === "noise" ? "N" : "T"}${++c[a.kind]}`);
}

/** The window's display range (Floor and Ceiling) by host and module: view state, kept while the
 *  page is open. */
const RANGES = new Map<string, { floor: number; ceil: number }>();
/** A number for each picture's bytes, so a repaint follows a new render. */
const IDS = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object) => {
  let k = IDS.get(o);
  if (k === undefined) IDS.set(o, (k = nextId++));
  return k;
};

/** A table cell: typed, kept on Return or when the focus leaves (the artifact's `change`). */
function AreaField({ value, label, wide, onCommit }: { value: string; label: string; wide?: boolean; onCommit(v: number): void }) {
  return (
    <input
      key={value}
      className={wide ? "md-nz-hzf" : undefined}
      inputMode="decimal"
      defaultValue={value}
      aria-label={label}
      onBlur={(e) => {
        const s = e.currentTarget.value.trim();
        e.currentTarget.value = value;
        if (s === value) return;
        const v = parseFloat(s.replace(",", "."));
        if (Number.isFinite(v)) onCommit(v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          const home = e.currentTarget.closest<HTMLElement>('[role="dialog"]');
          e.currentTarget.blur();
          home?.focus({ preventScroll: true });
        } else if (e.key === "Escape") {
          e.stopPropagation();
          e.currentTarget.value = value;
        }
      }}
    />
  );
}

export function NoiseBody(p: WinProps & { m: NoiseModule }) {
  const look = p.noiseLook?.(p.track.id, p.m.id) ?? null;
  if (!look || look.clipTo <= look.clipFrom) return <p className="md-hint">This {p.host === "set" ? "set" : "clip"} has no audio to show.</p>;
  return <NoiseWindow {...p} look={look} />;
}

function NoiseWindow(p: WinProps & { m: NoiseModule; look: NoiseLook }) {
  const t = p.track;
  const m = p.m;
  const P = useRef(p);
  P.current = p;
  const look = p.look;
  const whole = p.host === "set" ? "set" : "clip";
  const rate = look.rate;
  const clipFrom = look.clipFrom;
  const clipTo = look.clipTo;
  const at = look.at;
  const fTop = nzFmax(rate);
  const dur = (clipTo - clipFrom) / rate;
  const MINT = NZ_MINT_S * rate;
  // The playhead in the window's time (source samples for a clip, timeline samples for a set).
  const ph = p.playhead - at + clipFrom;
  const pos = clamp((ph - clipFrom) / rate, 0, dur);
  const set = (label: string, patch: Parameters<typeof setNoise>[3]) => P.current.onEdit(`Noise editor ${label} · ${t.name}`, (q) => setNoise(q, t.id, m.id, patch));

  // ---- the pictures: the last render's, or before it the spectrogram alone ----
  // When the spectrogram cannot be made (its memory cannot be had), the plot says why.
  let fallback: NoiseView | null = null;
  let viewWhy: string | null = null;
  if (look.pics.length === 0) {
    try {
      fallback = p.noiseView?.(t.id) ?? null;
    } catch (e) {
      viewWhy = e instanceof Error ? e.message : "The spectrogram could not be made.";
    }
  }
  const pics: readonly NzPic[] = look.pics.length ? look.pics : fallback ? [{ from: fallback.from, to: fallback.to, cols: fallback.cols, rows: fallback.rows, fmin: fallback.fmin, fmax: fallback.fmax, x: fallback.bytes, y: null, r: null }] : [];
  const picKey = pics.map((q) => `${idOf(q.x)}:${q.from}:${q.to}`).join(",");

  // ---- Floor and Ceiling, fitted once to the clip (the artifact's `autoRange`) ----
  const rangeKey = `${t.id}:${m.id}`;
  const [disp, setDisp] = useState(() => RANGES.get(rangeKey) ?? { floor: -108, ceil: -28 });
  useEffect(() => {
    if (RANGES.has(rangeKey) || pics.length === 0) return;
    const r = autoRange(pics.map((q) => q.x)) ?? { floor: -108, ceil: -28 };
    RANGES.set(rangeKey, r);
    setDisp(r);
  }, [picKey, rangeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRange2 = (next: { floor: number; ceil: number }) => {
    RANGES.set(rangeKey, next);
    setDisp(next);
  };

  // ---- what you hear (the artifact's 1 to 3): X compares, B held is Original, D held Removed ----
  const audition: Hear = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id && (p.noiseAudition.mode === "original" || p.noiseAudition.mode === "removed") ? p.noiseAudition.mode : "processed";
  const auditionRef = useRef(audition);
  auditionRef.current = audition;
  const latched = useRef<Hear>(audition);
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: Hear) => P.current.onNoiseAudition?.(t.id, m.id, mode);
  const choose = (mode: Hear) => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const hold = (code: string) => {
    if (held.current) return;
    held.current = code;
    setHolding(code);
    hear(code === "KeyB" ? "original" : "removed");
  };
  const release = (code?: string) => {
    const h = held.current;
    if (!h || (code && code !== h)) return;
    held.current = null;
    setHolding(null);
    hear(latched.current);
  };
  const hearing: Hear = holding === "KeyD" ? "removed" : holding === "KeyB" ? "original" : audition;
  const shown: NzShown = hearing === "processed" ? "y" : hearing === "removed" ? "r" : "x";
  const seekTo = (s: number) => {
    const L = P.current.noiseLook?.(t.id, m.id);
    if (!L || L.clipTo <= L.clipFrom) return;
    P.current.onSeek?.(L.at + Math.round(clamp(s, L.clipFrom, L.clipTo - 1) - L.clipFrom));
  };

  // ---- the view: zoomed or the whole span (view state) ----
  const [range, setRange] = useState<NzView | null>(null);
  const v: NzView = range && range.t0 >= clipFrom && range.t1 <= clipTo && range.t1 > range.t0 ? range : { t0: clipFrom, t1: clipTo, f0: NZ_FMIN, f1: fTop };
  const zoomed = v.t0 > clipFrom || v.t1 < clipTo || v.f0 > NZ_FMIN || v.f1 < fTop;
  const wholePitch = v.f0 <= NZ_FMIN && v.f1 >= fTop;
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const plot = () => nzPlot(size.w, size.h);
  const clampRange = (q: NzView): NzView => {
    const total = clipTo - clipFrom;
    const span = Math.min(total, Math.max(Math.round(0.05 * rate), q.t1 - q.t0));
    const t0 = Math.min(Math.max(clipFrom, q.t0), clipTo - span);
    const oct = Math.min(Math.log2(fTop / NZ_FMIN), Math.max(MIN_OCT, Math.log2(q.f1 / q.f0)));
    const f0 = Math.min(Math.max(NZ_FMIN, q.f0), fTop / 2 ** oct);
    return { t0, t1: t0 + span, f0, f1: f0 * 2 ** oct };
  };
  const zoomTime = (k: number, atX?: number) => {
    const pl = plot();
    const c = nzT(atX ?? pl.x0 + pl.w / 2, v, pl);
    setRange(clampRange({ ...v, t0: c - (c - v.t0) * k, t1: c + (v.t1 - c) * k }));
  };
  const zoomPitch = (k: number, atY?: number) => {
    const pl = plot();
    const f = nzF(atY ?? pl.y0 + pl.h / 2, v, pl);
    setRange(clampRange({ ...v, f0: f * (v.f0 / f) ** k, f1: f * (v.f1 / f) ** k }));
  };
  const panTime = (frac: number) => {
    const d = frac * (v.t1 - v.t0);
    setRange(clampRange({ ...v, t0: v.t0 + d, t1: v.t1 + d }));
  };
  const panPitch = (frac: number) => {
    const k = (v.f1 / v.f0) ** frac;
    setRange(clampRange({ ...v, f0: v.f0 * k, f1: v.f1 * k }));
  };
  const viewText = `${((v.t0 - clipFrom) / rate).toFixed(2)}–${((v.t1 - clipFrom) / rate).toFixed(2)} s, ${Math.round(v.f0)} Hz–${(v.f1 / 1000).toFixed(1)} kHz`;

  // ---- the areas ----
  const [tool, setTool] = useState<Kind>("noise");
  const [preview, setPreview] = useState<{ i: number; a: NoiseArea } | null>(null);
  const areas = preview ? m.areas.map((a, j) => (j === preview.i ? preview.a : a)) : m.areas;
  const tags = areaTags(areas);
  const nzAreas: NzArea[] = areas.map((a, i) => ({ kind: a.kind, from: a.from, to: a.to, low: a.low, high: a.high, name: tags[i]! }));
  // The selected area, while the areas are the ones it was selected among (an undo drops it).
  const [selS, setSelS] = useState<{ i: number; of: readonly NoiseArea[] } | null>(null);
  const sel = selS && selS.of === m.areas && selS.i < m.areas.length ? selS.i : null;
  const select = (i: number | null, of: readonly NoiseArea[] = P.current.m.areas) => setSelS(i === null ? null : { i, of });
  const named = (i: number) => `${KIND[m.areas[i]!.kind]} ${areaTags(m.areas)[i]}`;
  const commit = (next: readonly NoiseArea[], label: string, after: number | null) => {
    P.current.onEdit(`${label} · ${t.name}`, (q) => setNoiseAreas(q, t.id, m.id, next));
    // A thirteenth area is refused in words: the selection stays as it was.
    if (next.length > NOISE_MAX_AREAS && next.length > m.areas.length) return;
    select(after, next);
  };
  const fl = (a: NoiseArea): Fl => ({ t0: a.from, t1: a.to, f0: a.low, f1: a.high });
  const toArea = (kind: Kind, a: Fl): NoiseArea => {
    const from = Math.round(a.t0);
    const low = Math.max(10, Math.round(a.f0));
    return { kind, from: samples(from), to: samples(Math.max(from + 1, Math.round(a.t1))), low, high: Math.min(24_000, Math.max(low + 1, Math.round(a.f1))) };
  };
  const same = (a: NoiseArea, b: NoiseArea) => a.kind === b.kind && a.from === b.from && a.to === b.to && a.low === b.low && a.high === b.high;
  /** The artifact's `normArea`: inside the clip and the pitch range, at least 50 ms and a quarter
   *  of an octave, growing away from the edge that was held. */
  const normArea = (a: Fl, keep: "t0" | "t1"): Fl => {
    let t0 = clamp(a.t0, clipFrom, clipTo);
    let t1 = clamp(a.t1, clipFrom, clipTo);
    let f0 = clamp(a.f0, NZ_FMIN, fTop);
    let f1 = clamp(a.f1, NZ_FMIN, fTop);
    if (t1 - t0 < MINT) {
      if (keep === "t0") t1 = Math.min(clipTo, t0 + MINT);
      else t0 = Math.max(clipFrom, t1 - MINT);
    }
    if (Math.log2(f1 / f0) < NZ_MINO) f0 = Math.max(NZ_FMIN, f1 / 2 ** NZ_MINO);
    return { t0, t1, f0, f1 };
  };
  /** A move by `dt` samples and `dlf` (natural log of pitch), kept inside (the artifact's): an
   *  area that already reaches past the clip or the pitch range keeps what it had. */
  const moved = (o: Fl, dt: number, dlf: number): Fl => {
    const lo = Math.min(clipFrom, o.t0);
    const hi = Math.max(clipTo, o.t1);
    let t0 = o.t0 + dt;
    let t1 = o.t1 + dt;
    if (t0 < lo) {
      t1 -= t0 - lo;
      t0 = lo;
    }
    if (t1 > hi) {
      t0 -= t1 - hi;
      t1 = hi;
    }
    const flo = Math.log(Math.min(NZ_FMIN, o.f0));
    const fhi = Math.log(Math.max(fTop, o.f1));
    let lf0 = Math.log(o.f0) + dlf;
    let lf1 = Math.log(o.f1) + dlf;
    if (lf0 < flo) {
      lf1 += flo - lf0;
      lf0 = flo;
    }
    if (lf1 > fhi) {
      lf0 -= lf1 - fhi;
      lf1 = fhi;
    }
    return { t0, t1, f0: Math.exp(lf0), f1: Math.exp(lf1) };
  };
  const remove = (i: number) => {
    if (!m.areas[i]) return;
    commit(m.areas.filter((_, j) => j !== i), `Remove ${named(i)}`, null);
  };

  // ---- the pointer on the spectrogram (the artifact's `onDown`, `onMove` and `onUp`) ----
  const over = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [pend, setPend] = useState<{ x0: number; y0: number; x: number; y: number } | null>(null);
  const [hov, setHov] = useState<{ x: number; y: number; in: boolean } | null>(null);
  const [cursor, setCursor] = useState("crosshair");
  const xy = (e: { clientX: number; clientY: number }) => {
    const r = over.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // The magnet: the clip's ends and the pitch range's ends pull an edge in within 8 px (the
  // artifact's plot edges); ⌘ turns it off.
  const snapX = (x: number, off: boolean) => {
    if (!off) for (const s of [clipFrom, clipTo]) {
      const sx = nzX(s, v, plot());
      if (Math.abs(x - sx) < 8) return sx;
    }
    return x;
  };
  const snapY = (y: number, off: boolean) => {
    if (!off) for (const f of [NZ_FMIN, fTop]) {
      if (f < v.f0 || f > v.f1) continue;
      const sy = nzY(f, v, plot());
      if (Math.abs(y - sy) < 8) return sy;
    }
    return y;
  };
  const shaped = (d: Extract<Drag, { mode: "move" | "resize" }>, x: number, y: number, off: boolean): Fl => {
    const pl = plot();
    const o = d.o;
    if (d.mode === "move") return moved(o, ((x - d.sx) / pl.w) * (v.t1 - v.t0), (-(y - d.sy) / pl.h) * Math.log(v.f1 / v.f0));
    const tt = nzT(snapX(x, off), v, pl);
    const ff = nzF(snapY(y, off), v, pl);
    const a = { ...o };
    if (d.h.includes("l")) a.t0 = Math.min(tt, o.t1 - MINT);
    if (d.h.includes("r")) a.t1 = Math.max(tt, o.t0 + MINT);
    if (d.h.includes("t")) a.f1 = Math.max(ff, o.f0 * 2 ** NZ_MINO);
    if (d.h.includes("b")) a.f0 = Math.min(ff, o.f1 / 2 ** NZ_MINO);
    return normArea(a, d.h.includes("l") ? "t1" : "t0");
  };
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if ((e.pointerType === "mouse" && e.button !== 0) || size.w === 0) return;
    const { x, y } = xy(e);
    const pl = plot();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    if (y < pl.y0) {
      drag.current = { mode: "seek" };
      seekTo(nzT(x, v, pl));
      return;
    }
    const a = sel !== null ? m.areas[sel] : undefined;
    if (a && sel !== null) {
      const h = handleAt(a, x, y, v, pl);
      if (h) {
        drag.current = { mode: "resize", i: sel, h, o: fl(a), sx: x, sy: y, moved: false };
        return;
      }
      if (insideArea(a, x, y, v, pl)) {
        drag.current = { mode: "move", i: sel, h: "", o: fl(a), sx: x, sy: y, moved: false };
        return;
      }
    }
    const off = e.metaKey || e.ctrlKey;
    drag.current = { mode: "new", x0: clamp(snapX(x, off), pl.x0, pl.x0 + pl.w), y0: clamp(snapY(y, off), pl.y0, pl.y0 + pl.h), cx: x, cy: y, moved: false };
    setPend(null);
  };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (size.w === 0) return;
    const { x, y } = xy(e);
    const pl = plot();
    setHov({ x: clamp(x, pl.x0, pl.x0 + pl.w), y: clamp(y, pl.y0, pl.y0 + pl.h), in: x >= pl.x0 && x <= pl.x0 + pl.w && y >= pl.y0 && y <= pl.y0 + pl.h });
    const d = drag.current;
    const off = e.metaKey || e.ctrlKey;
    if (!d) {
      const a = sel !== null ? m.areas[sel] : undefined;
      let c = "crosshair";
      if (y < pl.y0) c = "pointer";
      else if (a) {
        const h = handleAt(a, x, y, v, pl);
        c = h ? (HANDLE_CURSOR[h] ?? "move") : insideArea(a, x, y, v, pl) ? "move" : "crosshair";
      }
      if (c !== cursor) setCursor(c);
      return;
    }
    if (d.mode === "seek") {
      seekTo(nzT(x, v, pl));
      return;
    }
    if (d.mode === "new") {
      if (!d.moved && Math.hypot(x - d.cx, y - d.cy) < 5) return;
      d.moved = true;
      setPend({ x0: d.x0, y0: d.y0, x: clamp(snapX(x, off), pl.x0, pl.x0 + pl.w), y: clamp(snapY(y, off), pl.y0, pl.y0 + pl.h) });
      return;
    }
    if (!d.moved) {
      if (d.mode === "move" && Math.hypot(x - d.sx, y - d.sy) < 3) return;
      d.moved = true;
    }
    const a = m.areas[d.i];
    if (a) setPreview({ i: d.i, a: toArea(a.kind, shaped(d, x, y, off)) });
  };
  // A drag keeps where the pointer lets go, not the last move's draft.
  const onUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.mode === "seek") return;
    const { x, y } = xy(e);
    const pl = plot();
    const off = e.metaKey || e.ctrlKey;
    if (d.mode === "new") {
      setPend(null);
      if (!d.moved) {
        // A click places the playhead (owner's notes, 2026-12-21), and selects the smallest area
        // under it, or none.
        seekTo(nzT(x, v, pl));
        const hit = m.areas
          .map((a, i) => ({ a, i }))
          .filter(({ a }) => insideArea(a, x, y, v, pl))
          .sort((p1, p2) => (p1.a.to - p1.a.from) * Math.log(p1.a.high / p1.a.low) - (p2.a.to - p2.a.from) * Math.log(p2.a.high / p2.a.low))[0];
        select(hit ? hit.i : null);
        return;
      }
      const qx = clamp(snapX(x, off), pl.x0, pl.x0 + pl.w);
      const qy = clamp(snapY(y, off), pl.y0, pl.y0 + pl.h);
      if (Math.abs(qx - d.x0) < 4 || Math.abs(qy - d.y0) < 4) return;
      const a = normArea({ t0: nzT(Math.min(d.x0, qx), v, pl), t1: nzT(Math.max(d.x0, qx), v, pl), f0: nzF(Math.max(d.y0, qy), v, pl), f1: nzF(Math.min(d.y0, qy), v, pl) }, "t0");
      const next = [...m.areas, toArea(tool, a)];
      commit(next, `Draw ${KIND[tool]}`, next.length - 1);
      return;
    }
    setPreview(null);
    const a = m.areas[d.i];
    if (!d.moved) seekTo(nzT(x, v, pl));
    if (!d.moved || !a) return;
    const n = toArea(a.kind, shaped(d, x, y, off));
    if (same(n, a)) return;
    commit(m.areas.map((b, j) => (j === d.i ? n : b)), `${d.mode === "move" ? "Move" : "Resize"} ${named(d.i)}`, d.i);
  };
  const onCancel = () => {
    drag.current = null;
    setPend(null);
    setPreview(null);
  };

  // ---- keys on the spectrogram (the artifact's): with an area selected, Delete removes it,
  // Escape lets it go, the arrows move it by 0.1 s or a sixth of an octave and ⇧ + arrows resize
  // it (⌥ a tenth as far). + and − zoom time (⌥ pitch), 0 shows the whole. ----
  const canvasKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  canvasKey.current = (e) => {
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.metaKey || e.ctrlKey) return;
    const a = sel !== null ? m.areas[sel] : undefined;
    if (e.key === "Delete" || e.key === "Backspace") {
      own();
      if (a && sel !== null) remove(sel);
      return;
    }
    if (e.key === "Escape" && a) {
      own();
      select(null);
      return;
    }
    if ((e.key === "Enter" || e.key === "Insert") && !e.altKey) {
      // The keyboard's way to draw: an area of the kind chosen under Draw, one second from the
      // playhead (from the view's start when the playhead is outside the view), over the pitch in
      // view; then the arrows move and resize it.
      own();
      const t0 = ph >= v.t0 && ph < v.t1 ? ph : v.t0;
      const q = normArea({ t0, t1: Math.min(v.t1, t0 + rate), f0: v.f0, f1: v.f1 }, "t0");
      const next = [...m.areas, toArea(tool, q)];
      commit(next, `Draw ${KIND[tool]}`, next.length - 1);
      return;
    }
    if (a && sel !== null && e.key.startsWith("Arrow")) {
      own();
      const fine = e.altKey ? 0.1 : 1;
      const dt = (e.key === "ArrowLeft" ? -0.1 : e.key === "ArrowRight" ? 0.1 : 0) * rate * fine;
      const df = (e.key === "ArrowDown" ? -1 / 6 : e.key === "ArrowUp" ? 1 / 6 : 0) * fine;
      const o = fl(a);
      let n: Fl;
      if (e.shiftKey) {
        n = { ...o };
        if (dt) n.t1 = Math.max(o.t0 + MINT, Math.min(clipTo, o.t1 + dt));
        if (df) n.f1 = Math.max(o.f0 * 2 ** NZ_MINO, Math.min(fTop, o.f1 * 2 ** df));
      } else n = moved(o, dt, df * Math.LN2);
      const b = toArea(a.kind, n);
      if (!same(a, b)) commit(m.areas.map((x, j) => (j === sel ? b : x)), `${e.shiftKey ? "Resize" : "Move"} ${named(sel)}`, sel);
      return;
    }
    if (e.code === "Equal" || e.code === "NumpadAdd") {
      own();
      if (e.altKey) zoomPitch(0.7);
      else zoomTime(0.7);
    } else if (e.code === "Minus" || e.code === "NumpadSubtract") {
      own();
      if (e.altKey) zoomPitch(1 / 0.7);
      else zoomTime(1 / 0.7);
    } else if (e.code === "Digit0" || e.code === "Numpad0") {
      own();
      setRange(null);
    }
  };
  // The wheel (owner's notes, 2026-12-10): alone, or a trackpad's vertical stroke, it zooms time
  // around the pointer; a sideways stroke or ⇧ scrolls time; ⌥ zooms pitch, ⌥⇧ scrolls it.
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    e.preventDefault();
    const { x, y } = xy(e);
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1;
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const d = (sideways ? e.deltaX : e.deltaY) * lines;
    const k = Math.exp(d * 0.002);
    const pl = plot();
    if (e.altKey && e.shiftKey) panPitch((-d * 0.5) / pl.h);
    else if (e.altKey) zoomPitch(k, y);
    else if (sideways || e.shiftKey) panTime((d * 0.5) / pl.w);
    else zoomTime(k, x);
  };
  useEffect(() => {
    const c = over.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => wheel.current(e);
    const onKey = (e: KeyboardEvent) => canvasKey.current(e);
    c.addEventListener("wheel", onWheel, { passive: false });
    c.addEventListener("keydown", onKey);
    return () => {
      c.removeEventListener("wheel", onWheel);
      c.removeEventListener("keydown", onKey);
    };
  }, []);

  // ---- the window's keys: 1 to 3, X, B and D held, and the arrows move the playhead ----
  const root = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    const ownArrows = el.closest("select, [role=slider], input[type=range]") !== null;
    const digit = /^(Digit|Numpad)([1-3])$/.exec(e.code);
    if (digit && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose((["original", "processed", "removed"] as const)[Number(digit[2]) - 1]!);
    } else if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? "processed" : "original");
    } else if (e.code === "KeyB" || e.code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(e.code);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !ownArrows) {
      const L = P.current.noiseLook?.(t.id, m.id);
      if (!L) return;
      e.preventDefault();
      e.stopPropagation();
      const now = P.current.playhead - L.at + L.clipFrom;
      seekTo(now + (e.shiftKey ? 5 : 1) * L.rate * (e.key === "ArrowRight" ? 1 : -1));
    }
  };
  useEffect(() => {
    const dlg = root.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dlg) return;
    const on = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      release(e.code);
    };
    const lost = () => release();
    const hidden = () => document.hidden && lost();
    dlg.addEventListener("keydown", on);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      dlg.removeEventListener("keydown", on);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      // Closing the window ends what it was playing.
      const pp = P.current;
      if (held.current || latched.current !== "processed" || auditionRef.current !== "processed") pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the Subtraction sliders: shown at once, one step 300 ms after the last change ----
  const [slide, setSlide] = useState<{ k: SetKey; v: number } | null>(null);
  const slideKeep = useRef<{ k: SetKey; v: number } | null>(null);
  const slideTimer = useRef<number | null>(null);
  const flushSlide = () => {
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    slideTimer.current = null;
    const k = slideKeep.current;
    slideKeep.current = null;
    setSlide(null);
    if (k && k.v !== P.current.m[k.k]) set(SL.find((s) => s.k === k.k)!.l.toLowerCase(), { [k.k]: k.v });
  };
  const slideTo = (k: SetKey, val: number) => {
    if (slideKeep.current && slideKeep.current.k !== k) flushSlide();
    slideKeep.current = { k, v: val };
    setSlide({ k, v: val });
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(flushSlide, 300);
  };
  const flushes = useRef(() => undefined as void);
  flushes.current = flushSlide;
  useEffect(() => () => flushes.current(), []);
  const valueOf = (k: SetKey) => (slide?.k === k ? slide.v : m[k]);

  // ---- painting ----
  const base = useRef<HTMLCanvasElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  const sbox = useRef<HTMLDivElement>(null);
  const ssize = useSize(sbox);
  const cbar = useRef<HTMLCanvasElement>(null);
  const ovw = useRef<HTMLCanvasElement>(null);
  const empty = look.state === "err" ? look.status : (viewWhy ?? "Preparing the spectrogram…");
  usePaint(base, (ps) => paintBase(ps, { v, pics, shown, floor: disp.floor, ceil: disp.ceil, origin: clipFrom, rate, wholePitch, empty }), [size.w, size.h, v.t0, v.t1, v.f0, v.f1, picKey, shown, disp.floor, disp.ceil, clipFrom, rate, empty]);
  const pendKind = tool;
  const areasKey = nzAreas.map((a) => `${a.kind}${a.from},${a.to},${a.low},${a.high}`).join(";");
  usePaint(over, (ps) => paintOver(ps, { v, areas: nzAreas, sel, pend: pend ? { ...pend, kind: pendKind } : null, hov: hov?.in && !drag.current ? hov : null, ph }), [size.w, size.h, v.t0, v.t1, v.f0, v.f1, areasKey, sel, pend, pendKind, hov, ph]);
  // The spectrum at the playhead, held at the clip's ends when the playhead is outside it.
  const col = columnAt(pics, clamp(ph, clipFrom, clipTo));
  const model = look.stats?.model ?? null;
  usePaint(strip, (ps) => paintStrip(ps, { v, floor: disp.floor, ceil: disp.ceil, at: col, shown, model: model ? { ...model, fmin: NZ_FMIN, fmax: fTop } : null }), [ssize.w, ssize.h, size.h, v.f0, v.f1, disp.floor, disp.ceil, picKey, col?.c, col ? idOf(col.pic.x) : 0, shown, model]);
  usePaint(cbar, (ps) => paintHeatBar(ps), []);
  usePaint(ovw, (ps) => paintOverview(ps, { from: clipFrom, to: clipTo, pics, floor: disp.floor, ceil: disp.ceil, fmin: NZ_FMIN, fmax: fTop, areas: nzAreas, v }), [zoomed, size.w, picKey, disp.floor, disp.ceil, areasKey, v.t0, v.t1, clipFrom, clipTo]);

  // ---- words ----
  const st = look.stats;
  const have = st !== null;
  const nz = m.areas.filter((a) => a.kind === "noise");
  const tr = m.areas.filter((a) => a.kind === "treat");
  const noNoise = nz.length === 0;
  const meets = (a: NoiseArea, b: NoiseArea) => a.from < b.to && b.from < a.to && a.low < b.high && b.low < a.high;
  const untouched = tr.length > 0 && nz.every((a) => !tr.some((b) => meets(a, b)));
  const freshWords = { none: "not rendered yet", busy: "rendering", stale: "out of date", final: "up to date" }[look.fresh];
  const heard = hearing === "removed"
    ? `Removed noise: what was subtracted, played ${Math.round(look.removedDb)} dB louder. It should be noise and hum, with as little music as possible.`
    : hearing === "original" ? `Original: the ${whole} as it was recorded, with its effects off.` : "Processed: the noise subtracted where you asked.";
  let win = 256;
  while (win * Math.SQRT2 < (8192 * rate) / 48_000 && win < 1 << 16) win *= 2;
  const where = tr.length ? `${tr.length} treat area${tr.length > 1 ? "s" : ""}` : `the whole ${whole}`;
  const frames = st?.modelled ? st.frames : null;
  const cover = st?.modelled ? Math.round(st.cover * 100) : 0;
  const tiles: { l: string; v: string; s: string; warn: boolean; id: string }[] = [
    {
      l: "Noise inside your samples",
      v: have && st.noiseDb !== null ? `${fmtDb(st.noiseDb)} dB` : "—",
      s: noNoise ? "Draw a noise sample to start." : untouched ? "The samples lie outside the treat areas, so they are left as they are." : tr.length ? "Energy after versus before, where the samples meet the treat areas." : "Energy in the sample areas after versus before.",
      warn: noNoise,
      id: "noise-tile-noise",
    },
    {
      l: "Noise model",
      v: frames !== null ? `${frames < 10 ? Math.round(frames * 10) / 10 : Math.round(frames)} frames` : "—",
      s: frames !== null ? (frames < 6 ? "A short sample: the model is rough. Draw a longer stretch of noise." : `Independent frames behind each pitch; ${cover}% of the pitches are sampled.`) : noNoise ? "There is no noise model yet." : have && look.fresh === "final" ? `The noise samples lie outside the ${whole}, so nothing was learnt.` : "Waiting for a render.",
      warn: frames !== null && (frames < 6 || cover < 50),
      id: "noise-tile-model",
    },
    {
      l: "Overall level",
      v: have ? `${fmtDb(st.levelDb)} dB` : "—",
      s: p.host === "set" ? "RMS of the set's first clip, processed against the original. Small means the music was left alone." : "RMS of the processed clip against the original. Small means the music was left alone.",
      warn: false,
      id: "noise-tile-level",
    },
    {
      l: "Render",
      v: have ? `Final${st.ms !== undefined ? ` · ${(st.ms / 1000).toFixed(1)} s` : ""}` : look.state === "busy" ? "Working…" : "—",
      s: have ? `${win}-point windows, hop ${win / 16}, ${where}.` : "Starts a moment after each change.",
      warn: false,
      id: "noise-tile-render",
    },
  ];
  const readout = (() => {
    if (!hov?.in || size.w === 0) return null;
    const pl = plot();
    const tt = nzT(hov.x, v, pl);
    const f = nzF(hov.y, v, pl);
    const cell = columnAt(pics, tt);
    let db = "";
    if (cell) {
      const pic = cell.pic;
      const r = clamp(Math.floor((Math.log(f / pic.fmin) / Math.log(pic.fmax / pic.fmin)) * pic.rows), 0, pic.rows - 1);
      db = `${fmtDb(-120 + (shownOf(pic, shown)[r * pic.cols + cell.c]! / 255) * 120, 0)} dB`;
    }
    const n = noteOf(f);
    return (
      <>
        <b>{hzWords(f)}</b>
        {n ? ` (${n})` : ""} · <b>{((tt - clipFrom) / rate).toFixed(2)} s</b>
        {db ? <> · <b>{db}</b></> : null}
      </>
    );
  })();
  const atDefaults = (Object.keys(NOISE_DEFAULTS) as (keyof typeof NOISE_DEFAULTS)[]).every((k) => m[k] === NOISE_DEFAULTS[k]);
  const tagsNow = areaTags(m.areas);
  const typed = (i: number, k: keyof typeof FIELD, val: number) => {
    const a = m.areas[i];
    if (!a) return;
    const n = { ...fl(a), [k]: k === "t0" || k === "t1" ? clipFrom + val * rate : val };
    if (n.t0 > n.t1) [n.t0, n.t1] = [n.t1, n.t0];
    if (n.f0 > n.f1) [n.f0, n.f1] = [n.f1, n.f0];
    const b = toArea(a.kind, normArea(n, k === "t1" ? "t1" : "t0"));
    if (same(a, b)) return;
    const w = KIND[a.kind];
    commit(m.areas.map((x, j) => (j === i ? b : x)), `${w[0]!.toUpperCase()}${w.slice(1)} ${tagsNow[i]} ${FIELD[k]}`, i);
  };
  // A segment pressed with the pointer hands the focus to the window, as the artifact lets go of
  // it, so Space plays and the window's keys work at once; from the keyboard it stays put.
  const release0 = (e: { detail: number; currentTarget: HTMLElement }) => {
    if (e.detail > 0) e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  };
  const segKeys = (e: RKeyboardEvent<HTMLElement>) => {
    // Space and Return press a button here; they never reach the transport.
    if (e.key === " " || e.key === "Enter") e.stopPropagation();
  };
  const nn = nz.length;
  const na = tr.length;

  // ---- the plot's height: what the window has left under its top, so the rows under the plot
  // and the readout stay in view (at least 270 px, at most 58% of the width, as the artifact's) ----
  const roRef = useRef<HTMLParagraphElement>(null);
  const [fitH, setFitH] = useState<number | null>(null);
  const fitRef = useRef<() => void>(() => undefined);
  fitRef.current = () => {
    const sgc = box.current;
    const ro = roRef.current;
    const host = root.current;
    const body = host?.closest<HTMLElement>(".md-wbody");
    const card = sgc?.closest<HTMLElement>(".md-nz-ed");
    if (!sgc || !ro || !host || !body || !card) return;
    const b = body.getBoundingClientRect();
    const sb = sgc.getBoundingClientRect();
    const top = sb.top - b.top + body.scrollTop;
    // The rows under the plot to the card's foot, with two lines kept for the readout.
    const under = card.getBoundingClientRect().bottom - sb.bottom + Math.max(0, 36 - ro.getBoundingClientRect().height);
    const room = body.clientHeight - top - under - (parseFloat(getComputedStyle(body).paddingBottom) || 0);
    const h = Math.round(clamp(room, 270, Math.max(270, 0.58 * host.clientWidth)));
    setFitH((o) => (o === h ? o : h));
  };
  useLayoutEffect(() => fitRef.current(), [zoomed, size.w, nn > 0, na > 0]);
  useEffect(() => {
    const body = root.current?.closest<HTMLElement>(".md-wbody");
    if (!body) return;
    const ob = new ResizeObserver(() => fitRef.current());
    ob.observe(body);
    return () => ob.disconnect();
  }, []);
  const ovKey = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") panTime((k === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
    else if (k === "ArrowUp" || k === "ArrowDown") panPitch((k === "ArrowUp" ? 1 : -1) * 0.1);
    else if (k === "PageUp" || k === "PageDown") panTime(k === "PageDown" ? 1 : -1);
    else if (k === "Home") setRange(clampRange({ ...v, t0: clipFrom, t1: clipFrom + (v.t1 - v.t0) }));
    else if (k === "End") setRange(clampRange({ ...v, t0: clipTo - (v.t1 - v.t0), t1: clipTo }));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const ovDrag = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!(e.buttons & 1)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const c = clipFrom + ((e.clientX - r.left) / r.width) * (clipTo - clipFrom);
    const half = (v.t1 - v.t0) / 2;
    setRange(clampRange({ ...v, t0: c - half, t1: c + half }));
  };
  const canvasLabel = `Spectrogram of ${t.name}, time across and pitch up, ${viewText}. ${m.areas.length ? m.areas.map((a, i) => `${KIND[a.kind]} ${tagsNow[i]}`).join(", ") : "No areas yet"}${sel !== null ? `; ${named(sel)} is selected` : ""}. Drag to draw an area, or press Enter to add one at the playhead; click an area to select it, drag its edges to resize it. With an area selected the arrow keys move it, ⇧ and the arrow keys resize it, Delete removes it. Plus and minus zoom time, 0 shows the whole ${whole}. The same areas are listed in the table below.`;

  return (
    <div className="md-cq md-nz" ref={root}>
      <p className="md-cq-tip" data-guide="noise-about">Mark where the noise is alone, and the editor subtracts that noise from the rest of the {whole}.</p>

      <section className="md-pp-card md-st-bar" aria-label="Transport and audition" data-guide="noise-transport">
        <button type="button" className="md-pp-btn md-pp-primary" data-testid="noise-play" onKeyDown={segKeys} onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
        <div className="md-pp-seg" role="group" aria-label="What you hear and see" data-guide="noise-hear">
          <button type="button" aria-pressed={hearing === "original"} aria-keyshortcuts="1 X B" data-testid="noise-hear-original" title="The clip with its effects off (1; X compares; hold B)" onKeyDown={segKeys} onClick={(e) => { choose("original"); release0(e); }}>Original</button>
          <button type="button" aria-pressed={hearing === "processed"} aria-keyshortcuts="2 X" aria-label={`Processed, ${freshWords}`} data-testid="noise-hear-processed" title={`The noise subtracted (2; X compares): ${freshWords}`} onKeyDown={segKeys} onClick={(e) => { choose("processed"); release0(e); }}>
            <span className="md-st-fdot" data-s={look.fresh} aria-hidden="true" />Processed
          </button>
          <button type="button" aria-pressed={hearing === "removed"} aria-keyshortcuts="3 D" data-testid="noise-hear-removed" title="Listen to what is taken out (3; hold D)" onKeyDown={segKeys} onClick={(e) => { choose("removed"); release0(e); }}>Removed noise</button>
        </div>
        <span className="md-nz-heard" data-testid="noise-heard" aria-live="polite">{heard}</span>
        <span className="md-cq-time" data-testid="noise-time">{fmtT(pos)} / {fmtT(dur)}</span>
        <span className="md-cq-status md-st-status" role="status" data-s={look.state} data-testid="noise-status" data-guide="noise-status" title={look.state === "err" ? look.status : undefined}>{look.status}</span>
        <div
          className="md-st-prog"
          data-testid="noise-prog"
          title="Click to move the playhead"
          aria-hidden="true"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            seekTo(clipFrom + ((e.clientX - r.left) / r.width) * (clipTo - clipFrom));
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const r = e.currentTarget.getBoundingClientRect();
            seekTo(clipFrom + ((e.clientX - r.left) / r.width) * (clipTo - clipFrom));
          }}
        >
          <i style={{ width: `${dur > 0 ? (pos / dur) * 100 : 0}%` }} />
        </div>
      </section>

      <section className="md-pp-card md-nz-ed" aria-label="Spectrogram">
        <div className="md-st-tb" data-guide="noise-recording">
          <span className="md-st-lab">Recording</span>
          <span className="md-st-srcn" data-testid="noise-recording"><b>{t.name}</b> · {fmtT(dur)} · {look.stereo ? "stereo" : "mono"}</span>
        </div>
        <div className="md-st-tb">
          <span className="md-nz-tbg" data-guide="noise-draw">
            <span className="md-st-lab">Draw</span>
            <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Kind of area to draw">
              <button type="button" aria-pressed={tool === "noise"} data-testid="noise-tool-noise" onKeyDown={segKeys} onClick={(e) => { setTool("noise"); release0(e); }}><span className="md-nz-swn" aria-hidden="true" />Noise sample</button>
              <button type="button" aria-pressed={tool === "treat"} data-testid="noise-tool-treat" onKeyDown={segKeys} onClick={(e) => { setTool("treat"); release0(e); }}><span className="md-nz-swa" aria-hidden="true" />Treat area</button>
            </div>
            <button type="button" className="md-pp-btn md-pp-sm" data-testid="noise-delete" disabled={sel === null} onKeyDown={segKeys} onClick={() => sel !== null && remove(sel)}>Delete area</button>
          </span>
          <span className="md-nz-tbg" role="group" aria-label="Zoom" data-guide="noise-zoom">
            <span className="md-st-lab md-nz-sp">Zoom</span>
            <button type="button" className="md-pp-btn md-pp-sm" aria-label="Zoom in on time" data-testid="noise-zoom-in" onKeyDown={segKeys} onClick={() => zoomTime(0.5)}>+ time</button>
            <button type="button" className="md-pp-btn md-pp-sm" aria-label="Zoom out on time" onKeyDown={segKeys} onClick={() => zoomTime(2)}>− time</button>
            <button type="button" className="md-pp-btn md-pp-sm" aria-label="Zoom in on pitch" onKeyDown={segKeys} onClick={() => zoomPitch(0.6)}>+ pitch</button>
            <button type="button" className="md-pp-btn md-pp-sm" aria-label="Zoom out on pitch" onKeyDown={segKeys} onClick={() => zoomPitch(1 / 0.6)}>− pitch</button>
            <button type="button" className="md-pp-btn md-pp-sm" disabled={!zoomed} onKeyDown={segKeys} onClick={() => setRange(null)}>Whole {whole}</button>
            <span className="md-nz-view" data-testid="noise-view">{viewText}</span>
          </span>
        </div>
        <p className="md-st-look" data-testid="noise-look" data-guide="noise-look">
          {!nn ? (
            <>Draw a <b>noise sample</b> over a stretch of the {whole} where only the noise is heard: a gap, a pause or the room tone before the music. Then choose where the subtraction applies.</>
          ) : (
            <>
              <b>{nn} noise sample{nn > 1 ? "s" : ""}</b> · subtracting from <b>{na ? `${na} treat area${na > 1 ? "s" : ""}` : `the whole ${whole}`}</b>
              {na ? "" : <>. Draw a <b>treat area</b> to limit it.</>}
            </>
          )}
        </p>
        {zoomed && (
          <canvas
            ref={ovw}
            className="md-nz-ovw"
            tabIndex={0}
            role="slider"
            aria-label={`The whole ${whole}, ${dur.toFixed(1)} seconds, and the part in view. Drag, or use the arrow keys, to move the view: left and right in time, up and down in pitch.`}
            aria-valuemin={0}
            aria-valuemax={Math.round(dur * 100) / 100}
            aria-valuenow={Math.round(((v.t0 - clipFrom) / rate) * 100) / 100}
            aria-valuetext={viewText}
            data-testid="noise-overview"
            data-guide="noise-overview"
            onPointerDown={ovDrag}
            onPointerMove={ovDrag}
            onKeyDown={ovKey}
          />
        )}
        <div className="md-nz-edwrap">
          <div className="md-nz-sgc" ref={box} data-guide="noise-editor" style={fitH !== null ? { height: fitH } : undefined}>
            <canvas ref={base} aria-hidden="true" />
            <canvas
              ref={over}
              tabIndex={0}
              role="application"
              aria-label={canvasLabel}
              aria-describedby={`md-nz-ro-${m.id}`}
              data-testid="noise-spectrogram"
              style={{ cursor: drag.current?.mode === "new" ? "crosshair" : cursor }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onCancel}
              onPointerLeave={() => !drag.current && setHov(null)}
            />
          </div>
          <div className="md-nz-spc" ref={sbox} data-guide="noise-strip">
            <canvas ref={strip} role="img" data-testid="noise-strip" aria-label="Spectrum at the playhead: original, the picture shown and the measured noise model" />
          </div>
        </div>
        <div className="md-st-tb md-nz-disp" data-guide="noise-display">
          <span className="md-nz-amt">
            <label htmlFor={`md-nz-floor-${m.id}`} className="md-st-lab">Floor</label>
            <input id={`md-nz-floor-${m.id}`} type="range" min={-120} max={-60} step={1} value={disp.floor} data-testid="noise-floor" aria-valuetext={`${String(disp.floor).replace("-", MINUS)} dB`} onChange={(e) => {
              const f = +e.currentTarget.value;
              setRange2({ floor: f, ceil: disp.ceil - f < 12 ? f + 12 : disp.ceil });
            }} />
            <output>{String(disp.floor).replace("-", MINUS)}</output>
          </span>
          <span className="md-nz-amt">
            <label htmlFor={`md-nz-ceil-${m.id}`} className="md-st-lab">Ceiling</label>
            <input id={`md-nz-ceil-${m.id}`} type="range" min={-60} max={0} step={1} value={disp.ceil} data-testid="noise-ceil" aria-valuetext={`${String(disp.ceil).replace("-", MINUS)} dB`} onChange={(e) => {
              const c = +e.currentTarget.value;
              setRange2({ floor: c - disp.floor < 12 ? c - 12 : disp.floor, ceil: c });
            }} />
            <output>{String(disp.ceil).replace("-", MINUS)}</output>
          </span>
          <canvas className="md-nz-cbar" ref={cbar} aria-hidden="true" />
          <span className="md-cq-time md-nz-unit">dB re a full-scale sine</span>
          <span className="md-nz-leg" data-guide="noise-legend">
            <span><i className="md-nz-li-n" />noise sample</span>
            <span><i className="md-nz-li-a" />treat area</span>
            <span><i className="md-nz-li-o" />original</span>
            <span><i className="md-nz-li-p" />shown</span>
            <span><i className="md-nz-li-m" />noise model</span>
            <span><i className="md-nz-li-mx" />extended</span>
          </span>
        </div>
        <p className="md-st-ro" ref={roRef} id={`md-nz-ro-${m.id}`} data-testid="noise-readout" data-guide="noise-readout">{readout ?? "Drag on the spectrogram to draw an area. Click an area to select it, drag its edges to resize it."}</p>
      </section>

      <section className="md-pp-card md-st-ctl" aria-label="Settings and results">
        <div className="md-st-cg2">
          <div className="md-st-pnl" data-guide="noise-settings">
            <h3>Subtraction</h3>
            {SL.map((s) => {
              const val = valueOf(s.k);
              return (
                <div className="md-nz-sl" key={s.k}>
                  <label htmlFor={`md-nz-${s.k}-${m.id}`}>{s.l}</label>
                  <input id={`md-nz-${s.k}-${m.id}`} type="range" min={s.min} max={s.max} step={s.step} value={val} data-testid={`noise-s-${s.k}`} aria-valuetext={`${sv(s.k, val)}${s.u}`} onChange={(e) => slideTo(s.k, +e.currentTarget.value)} onBlur={flushSlide} onPointerUp={flushSlide} />
                  <output htmlFor={`md-nz-${s.k}-${m.id}`}>{sv(s.k, val)}{s.u}</output>
                  <div className="md-nz-d">{s.d}</div>
                </div>
              );
            })}
            <div className="md-nz-sl md-nz-row2">
              <span className="md-nz-sll">Stereo</span>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Stereo handling">
                <button type="button" aria-pressed={m.linked} data-testid="noise-linked" onKeyDown={segKeys} onClick={(e) => { if (!m.linked) set("stereo linked", { linked: true }); release0(e); }}>Linked</button>
                <button type="button" aria-pressed={!m.linked} data-testid="noise-independent" onKeyDown={segKeys} onClick={(e) => { if (m.linked) set("stereo independent", { linked: false }); release0(e); }}>Independent</button>
              </div>
              <div className="md-nz-d">Linked gives both channels the same gain, which keeps the stereo image steady.</div>
            </div>
            <div className="md-nz-sl md-nz-row2">
              <span className="md-nz-sll">Beyond the sample</span>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Pitches the noise sample does not cover">
                <button type="button" aria-pressed={m.extend === 1} data-testid="noise-extend" onKeyDown={segKeys} onClick={(e) => { if (m.extend !== 1) set("beyond the sample, extend 1 octave", { extend: 1 }); release0(e); }}>Extend 1 octave</button>
                <button type="button" aria-pressed={m.extend === 0} data-testid="noise-leave" onKeyDown={segKeys} onClick={(e) => { if (m.extend !== 0) set("beyond the sample, leave alone", { extend: 0 }); release0(e); }}>Leave alone</button>
              </div>
              <div className="md-nz-d">Pitches the sample does not reach get the nearest measured level, up to an octave away. Anything farther is not touched.</div>
            </div>
            <div className="md-nz-sl md-nz-row2">
              <span />
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="noise-reset" disabled={atDefaults} onKeyDown={segKeys} onClick={() => set("reset settings", { ...NOISE_DEFAULTS })}>Reset settings</button>
            </div>
          </div>
          <div className="md-st-tiles" role="group" aria-label="Results" data-guide="noise-tiles">
            {tiles.map((x) => (
              <div className="md-st-tile" key={x.l} data-testid={x.id}>
                <span className="md-st-tl">{x.l}</span>
                <span className="md-st-tv">{x.v}</span>
                <span className={`md-st-ts${x.warn ? " md-pp-warn" : ""}`}>{x.s}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="md-st-pnl" data-guide="noise-areas">
          <h3>Areas</h3>
          <div className="md-nz-tw">
            {m.areas.length === 0 ? (
              <p className="md-nz-empty" data-testid="noise-empty">No areas yet. Draw a noise sample over a stretch that should be quiet, such as the start or the end.</p>
            ) : (
              <table className="md-nz-at" aria-label="Areas">
                <thead>
                  <tr><th>Area</th><th>Start, s</th><th>End, s</th><th>Low, Hz</th><th>High, Hz</th><th><span className="md-nz-sr">Remove</span></th></tr>
                </thead>
                <tbody>
                  {m.areas.map((a, i) => {
                    const tag = tagsNow[i]!;
                    const w = KIND[a.kind];
                    return (
                      <tr key={i} className={i === sel ? "md-nz-sel" : undefined} aria-selected={i === sel} data-testid="noise-area" onFocus={() => sel !== i && select(i)}>
                        <td className="md-nz-nm">
                          <button type="button" aria-pressed={i === sel} aria-label={`Select ${w} ${tag}`} onKeyDown={segKeys} onClick={() => select(i)}><i className={a.kind === "noise" ? "md-nz-li-n" : "md-nz-li-a"} aria-hidden="true" />{tag} {w}</button>
                        </td>
                        <td><AreaField value={((a.from - clipFrom) / rate).toFixed(2)} label={`${tag} start in seconds`} onCommit={(x) => typed(i, "t0", x)} /></td>
                        <td><AreaField value={((a.to - clipFrom) / rate).toFixed(2)} label={`${tag} end in seconds`} onCommit={(x) => typed(i, "t1", x)} /></td>
                        <td><AreaField wide value={String(Math.round(a.low))} label={`${tag} lowest pitch in hertz`} onCommit={(x) => typed(i, "f0", x)} /></td>
                        <td><AreaField wide value={String(Math.round(a.high))} label={`${tag} highest pitch in hertz`} onCommit={(x) => typed(i, "f1", x)} /></td>
                        <td><button type="button" className="md-pp-btn md-pp-sm" aria-label={`Remove ${w} ${tag}`} onKeyDown={segKeys} onClick={() => remove(i)}>Remove</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <div className="md-st-help" data-guide="noise-keys">
        <span><kbd>Space</kbd> play</span>
        <span><kbd>1</kbd>–<kbd>3</kbd> what you hear</span>
        <span><kbd>X</kbd> Original or Processed, hold <kbd>B</kbd> Original, hold <kbd>D</kbd> Removed noise</span>
        <span><kbd>Delete</kbd> remove area</span>
        <span>arrows move the selected area (<kbd>⇧</kbd> resizes it, <kbd>⌥</kbd> finer); with none selected <kbd>←</kbd> <kbd>→</kbd> move the playhead</span>
        <span><kbd>+</kbd> <kbd>−</kbd> zoom time (<kbd>⌥</kbd> pitch), <kbd>0</kbd> the whole {whole}; the wheel zooms time</span>
        <span><kbd>⌘</kbd> <kbd>Z</kbd> undo</span>
        <span>The whole {whole} renders again after every change; the pictures show the last render until the new one is in.</span>
      </div>
    </div>
  );
}
