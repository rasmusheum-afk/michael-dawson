// The Noise editor's window (docs/spec/modules/noise-editor.md; pp. 40–42; the design discussion
// behind the demo). A spectrogram of the clip's audio in source time, with an overview strip of
// the whole clip above it and a time ruler that moves the playhead. Draw Noise samples (dashed)
// over stretches where only the noise is heard, and Treat areas (solid) where it is removed; with
// no Treat area the whole clip is treated and nothing outside a Treat area changes. Click picks,
// drag moves, an edge resizes (snapping to the clip's ends, top and bottom; ⌘ turns the magnet
// off), Delete removes, the table types exact edges. Zoom: the wheel (or a trackpad's vertical
// stroke) zooms time, ⌥ + wheel zooms pitch, a sideways stroke or ⇧ + wheel scrolls time, ⌥⇧ + wheel
// scrolls pitch; + and − zoom time, 0 shows the
// whole clip, double-click the ruler or the pitch axis to reset it. Audition plays the clip
// processed, as it was, or only what was taken out. Every change to the areas or settings is one
// named step; no Apply.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { NOISE_DEFAULTS, NOISE_RANGES, samples, setNoise, setNoiseAreas, type NoiseArea, type NoiseModule } from "@md/project";
import type { NoiseAudition, NoiseView } from "./Desk.tsx";
import { NumberField, paintSetup, STATE_TEXT, type WinProps } from "./windows.tsx";
import { frameFor, useFill } from "./movable.ts";

/** Pointer travel below which a press is a click, not a drag. */
const CLICK_PX = 4;
/** How near an edge (px) the pointer resizes rather than moves. */
const EDGE_PX = 5;
/** How near (px) an edge snaps to the clip's ends, top or bottom. */
const SNAP_PX = 8;
/** The narrowest view: 50 ms; the narrowest pitch view: a third of an octave. */
const MIN_SPAN_S = 0.05;
const MIN_OCT = 1 / 3;
const FMIN = 20;

type Kind = NoiseArea["kind"];
type Mode = NoiseAudition["mode"];
interface Range { readonly t0: number; readonly t1: number; readonly f0: number; readonly f1: number }
type Edges = { l: boolean; r: boolean; t: boolean; b: boolean };

const S = samples;

export function NoiseBody(p: WinProps & { m: NoiseModule }) {
  const t = p.track;
  const meta = p.noiseView?.(t.id) ?? null;
  // A set's window shows the whole set; a clip's the whole clip.
  const whole = p.host === "set" ? "set" : "clip";
  // The Noise editor takes most of the screen (owner's notes, 2026-12-10): the spectrogram fills
  // what its window leaves after the rows of controls.
  const [fill, size] = useFill<HTMLDivElement>({ w: frameFor("big").w - 26, h: 320 }, { w: 560, h: 200 });
  const W = size.w;
  const H = size.h;
  const fTop = meta ? meta.fmax : 22_000;
  const [range, setRange] = useState<Range | null>(null);
  // A zoom left outside the audio (the clip was trimmed or the set changed) falls back to the
  // whole, so the view never sticks on audio that is no longer there.
  const inside = range && meta && range.t0 >= meta.clipFrom && range.t1 <= meta.clipTo && range.t1 > range.t0;
  const r: Range | null = (inside ? range : null) ?? (meta ? { t0: meta.clipFrom, t1: meta.clipTo, f0: FMIN, f1: meta.fmax } : null);
  const req = r ? { from: Math.round(r.t0), to: Math.round(r.t1), fmin: r.f0, fmax: r.f1, cols: W, rows: Math.round(H / 2) } : null;
  const view = useMemo(() => (req && p.noiseView ? p.noiseView(t.id, req) : null), [t.id, req?.from, req?.to, req?.fmin, req?.fmax, W, H, p.noiseView]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = p.noiseStats?.(t.id, p.m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const canvas = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const images = useRef(new Map<string, { src: Uint8Array; c: HTMLCanvasElement }>());
  const [tool, setTool] = useState<Kind>("noise");
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly NoiseArea[] | null>(null);
  const [rubber, setRubber] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hover, setHover] = useState<string>("crosshair");
  const drag = useRef<{ mode: "draw" | "move" | "resize"; i: number; x0: number; y0: number; moved: boolean; edges: Edges } | null>(null);
  const areas = draft ?? p.m.areas;
  const what = (k: Kind) => (k === "noise" ? "Noise sample" : "Treat area");
  const name = (a: NoiseArea, i: number) => `${what(a.kind)} ${areas.slice(0, i + 1).filter((b) => b.kind === a.kind).length}`;
  const mode: Mode = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === p.m.id ? p.noiseAudition.mode : "processed";

  // Source samples and pitch to the canvas and back (log pitch, low at the bottom).
  const rate = meta?.rate ?? 48_000;
  const sx = (s: number) => (r ? ((s - r.t0) / (r.t1 - r.t0)) * W : 0);
  const xs = (x: number) => (r ? r.t0 + (x / W) * (r.t1 - r.t0) : 0);
  const fy = (f: number) => (r ? H - (Math.log(f / r.f0) / Math.log(r.f1 / r.f0)) * H : 0);
  const yf = (y: number) => (r ? r.f0 * (r.f1 / r.f0) ** ((H - y) / H) : 0);
  const secs = (s: number) => (meta ? (s - meta.clipFrom) / meta.rate : 0);
  const clampRange = (q: Range): Range => {
    if (!meta) return q;
    const total = meta.clipTo - meta.clipFrom;
    const span = Math.min(total, Math.max(MIN_SPAN_S * rate, q.t1 - q.t0));
    const t0 = Math.min(Math.max(meta.clipFrom, q.t0), meta.clipTo - span);
    const oct = Math.min(Math.log2(fTop / FMIN), Math.max(MIN_OCT, Math.log2(q.f1 / q.f0)));
    const f0 = Math.min(Math.max(FMIN, q.f0), fTop / 2 ** oct);
    return { t0, t1: t0 + span, f0, f1: f0 * 2 ** oct };
  };
  const zoomTime = (k: number, atX = W / 2) => {
    if (!r) return;
    const c = xs(atX);
    setRange(clampRange({ ...r, t0: c - (c - r.t0) * k, t1: c + (r.t1 - c) * k }));
  };
  const zoomPitch = (k: number, atY = H / 2) => {
    if (!r) return;
    const f = yf(atY);
    setRange(clampRange({ ...r, f0: f * (r.f0 / f) ** k, f1: f * (r.f1 / f) ** k }));
  };
  const panTime = (dx: number) => {
    if (!r) return;
    const d = (dx / W) * (r.t1 - r.t0);
    setRange(clampRange({ ...r, t0: r.t0 + d, t1: r.t1 + d }));
  };
  const panPitch = (dy: number) => {
    if (!r) return;
    const k = (r.f1 / r.f0) ** (dy / H);
    setRange(clampRange({ ...r, f0: r.f0 * k, f1: r.f1 * k }));
  };
  const resetTime = () => meta && r && setRange({ ...r, t0: meta.clipFrom, t1: meta.clipTo });
  const resetPitch = () => r && setRange({ ...r, f0: FMIN, f1: fTop });
  const zoomed = !!meta && !!r && (r.t0 > meta.clipFrom || r.t1 < meta.clipTo || r.f0 > FMIN || r.f1 < fTop);

  // The wheel needs a listener that can stop the page scrolling.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => undefined);
  wheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const rc = canvas.current!.getBoundingClientRect();
    const x = ((e.clientX - rc.left) / rc.width) * W;
    const y = ((e.clientY - rc.top) / rc.height) * H;
    // A mouse's wheel or a trackpad's vertical stroke zooms time around the pointer, with no key
    // held (owner's notes, 2026-12-10: "for simplicity"); a pinch arrives as ⌃ + wheel and zooms
    // alike. A sideways stroke, or ⇧ + wheel, scrolls time; ⌥ + wheel zooms pitch, ⌥⇧ scrolls it.
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1;
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const d = (sideways ? e.deltaX : e.deltaY) * lines;
    const k = Math.exp(d * 0.002);
    if (e.altKey && e.shiftKey) panPitch(-d * 0.5);
    else if (e.altKey) zoomPitch(k, y);
    else if (sideways || e.shiftKey) panTime(d * 0.5);
    else zoomTime(k, x);
  };
  const hasView = view !== null;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const on = (e: WheelEvent) => wheelRef.current(e);
    c.addEventListener("wheel", on, { passive: false });
    return () => c.removeEventListener("wheel", on);
  }, [hasView]);

  // The colour range fits the whole clip (as the demo does on load): its quietest twentieth is
  // the floor and its loudest cell the ceiling, the same at every zoom so colours do not jump.
  const fit = useMemo(() => {
    if (!meta) return { lo: 0, hi: 255 };
    const hist = new Array<number>(256).fill(0);
    let hi = 0;
    for (const b of meta.bytes) {
      hist[b]!++;
      if (b > hi) hi = b;
    }
    let lo = 0;
    for (let acc = 0, k = 0; k < 256; k++) {
      acc += hist[k]!;
      if (acc >= meta.bytes.length * 0.05) {
        lo = k;
        break;
      }
    }
    return { lo, hi: Math.max(lo + 1, hi) };
  }, [meta?.bytes]); // eslint-disable-line react-hooks/exhaustive-deps

  const imageOf = (key: string, v: NoiseView, tint: string): HTMLCanvasElement => {
    const hit = images.current.get(key);
    if (hit && hit.src === v.bytes) return hit.c;
    const ramp = new Uint8ClampedArray(256);
    for (let b = 0; b < 256; b++) ramp[b] = Math.round(255 * Math.min(1, Math.max(0, (b - fit.lo) / (fit.hi - fit.lo))) ** 1.4);
    const off = document.createElement("canvas");
    off.width = v.cols;
    off.height = v.rows;
    const o = off.getContext("2d")!;
    o.fillStyle = tint;
    o.fillRect(0, 0, 1, 1);
    const [cr, cg, cb] = o.getImageData(0, 0, 1, 1).data;
    const img = o.createImageData(v.cols, v.rows);
    for (let row = 0; row < v.rows; row++) {
      for (let col = 0; col < v.cols; col++) {
        const k = ((v.rows - 1 - row) * v.cols + col) * 4;
        img.data[k] = cr!;
        img.data[k + 1] = cg!;
        img.data[k + 2] = cb!;
        img.data[k + 3] = ramp[v.bytes[row * v.cols + col]!]!;
      }
    }
    o.putImageData(img, 0, 0);
    images.current.set(key, { src: v.bytes, c: off });
    return off;
  };

  // The spectrogram, the areas and the playhead.
  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s || !view || !r || !meta) return;
    const { g, v } = s;
    const tint = v("--md-teal");
    g.imageSmoothingEnabled = true;
    g.drawImage(imageOf(`main:${tint}`, view, tint), 0, 0, W, H);
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    g.fillStyle = v("--md-text-3");
    g.font = `10px ${v("--md-mono")}`;
    for (const f of [30, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000]) {
      if (f <= r.f0 || f >= r.f1 || fy(f) < 14) continue;
      g.beginPath();
      g.moveTo(0, fy(f) + 0.5);
      g.lineTo(W, fy(f) + 0.5);
      g.stroke();
      g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), W - 28, fy(f) - 3);
    }
    const treat = areas.filter((a) => a.kind === "treat");
    if (treat.length) {
      g.save();
      g.beginPath();
      g.rect(0, 0, W, H);
      for (const a of treat) g.rect(sx(a.to), fy(a.low), sx(a.from) - sx(a.to), fy(a.high) - fy(a.low));
      g.fillStyle = v("--md-bg");
      g.globalAlpha = 0.55;
      g.fill("evenodd");
      g.restore();
    }
    areas.forEach((a, i) => {
      const x = sx(a.from);
      const y = fy(a.high);
      g.strokeStyle = a.kind === "noise" ? v("--md-teal") : v("--md-amber");
      g.lineWidth = i === sel ? 2.5 : 1.5;
      g.setLineDash(a.kind === "noise" ? [5, 4] : []);
      g.strokeRect(x + 0.5, y + 0.5, sx(a.to) - x, fy(a.low) - y);
      g.setLineDash([]);
      g.fillStyle = v("--md-text");
      g.font = `600 10px ${v("--md-sans")}`;
      g.fillText(name(a, i), Math.max(4, x + 4), Math.max(12, y + 12));
    });
    if (rubber) {
      g.strokeStyle = tool === "noise" ? v("--md-teal") : v("--md-amber");
      g.lineWidth = 1.5;
      g.setLineDash(tool === "noise" ? [5, 4] : []);
      g.strokeRect(Math.min(rubber.x0, rubber.x1) + 0.5, Math.min(rubber.y0, rubber.y1) + 0.5, Math.abs(rubber.x1 - rubber.x0), Math.abs(rubber.y1 - rubber.y0));
      g.setLineDash([]);
    }
    const ph = p.playhead - meta.at + meta.clipFrom;
    if (ph >= r.t0 && ph <= r.t1) {
      g.strokeStyle = v("--md-text");
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(sx(ph) + 0.5, 0);
      g.lineTo(sx(ph) + 0.5, H);
      g.stroke();
    }
  });

  // The ruler: seconds from the clip's start, and the playhead.
  useEffect(() => {
    const c = ruler.current;
    const s = c && paintSetup(c);
    if (!s || !r || !meta) return;
    const { g, v } = s;
    const span = (r.t1 - r.t0) / rate;
    const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60].find((d) => span / d <= W / 70) ?? 120;
    g.fillStyle = v("--md-text-3");
    g.strokeStyle = v("--md-line");
    g.font = `10px ${v("--md-mono")}`;
    for (let k = Math.ceil(secs(r.t0) / step); k * step <= secs(r.t1) + 1e-9; k++) {
      const x = sx(meta.clipFrom + k * step * rate);
      g.beginPath();
      g.moveTo(x + 0.5, 12);
      g.lineTo(x + 0.5, 20);
      g.stroke();
      const sec = k * step;
      const label = sec >= 60 ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}${step < 1 ? (sec % 1).toFixed(2).slice(1) : ""}` : `${Number(sec.toFixed(2))} s`;
      if (x < W - 40) g.fillText(label, x + 3, 10);
    }
    const ph = p.playhead - meta.at + meta.clipFrom;
    if (ph >= r.t0 && ph <= r.t1) {
      g.fillStyle = v("--md-text");
      g.beginPath();
      g.moveTo(sx(ph) - 5, 12);
      g.lineTo(sx(ph) + 5, 12);
      g.lineTo(sx(ph), 20);
      g.fill();
    }
  });

  // The overview: the whole clip, the areas as marks, and the part in view.
  useEffect(() => {
    const c = over.current;
    const s = c && paintSetup(c);
    if (!s || !r || !meta) return;
    const { g, v, w, h } = s;
    const tint = v("--md-teal");
    g.globalAlpha = 0.7;
    g.drawImage(imageOf(`over:${tint}`, meta, tint), 0, 0, w, h);
    g.globalAlpha = 1;
    const ox = (q: number) => ((q - meta.clipFrom) / (meta.clipTo - meta.clipFrom)) * w;
    for (const a of areas) {
      g.fillStyle = a.kind === "noise" ? v("--md-teal") : v("--md-amber");
      g.fillRect(ox(a.from), a.kind === "noise" ? 0 : h - 4, Math.max(2, ox(a.to) - ox(a.from)), 4);
    }
    g.strokeStyle = v("--md-text");
    g.lineWidth = 1.5;
    g.strokeRect(ox(r.t0) + 0.75, 0.75, Math.max(3, ox(r.t1) - ox(r.t0) - 1.5), h - 1.5);
  });

  if (!meta || !view || !r) return <p className="md-hint">This clip has no audio to show.</p>;

  const commit = (next: readonly NoiseArea[], label: string) => p.onEdit(`${label} · ${t.name}`, (q) => setNoiseAreas(q, t.id, p.m.id, next));
  const at = (e: { clientX: number; clientY: number }) => {
    const rc = canvas.current!.getBoundingClientRect();
    return [((e.clientX - rc.left) / rc.width) * W, ((e.clientY - rc.top) / rc.height) * H] as const;
  };
  const edgesAt = (a: NoiseArea, x: number, y: number): Edges | null => {
    const [l, rr, tp, b] = [sx(a.from), sx(a.to), fy(a.high), fy(a.low)];
    if (x < l - EDGE_PX || x > rr + EDGE_PX || y < tp - EDGE_PX || y > b + EDGE_PX) return null;
    return { l: Math.abs(x - l) <= EDGE_PX, r: Math.abs(x - rr) <= EDGE_PX, t: Math.abs(y - tp) <= EDGE_PX, b: Math.abs(y - b) <= EDGE_PX };
  };
  const hit = (x: number, y: number): { i: number; edges: Edges } | null => {
    for (let i = areas.length - 1; i >= 0; i--) {
      const e = edgesAt(areas[i]!, x, y);
      if (e) return { i, edges: e };
    }
    return null;
  };
  // The magnet: the clip's ends and the full pitch range pull an edge in (⌘ turns it off).
  const snapX = (x: number, off: boolean) => {
    if (!off) for (const q of [meta.clipFrom, meta.clipTo]) if (Math.abs(sx(q) - x) <= SNAP_PX) return q;
    return xs(x);
  };
  const snapY = (y: number, off: boolean) => {
    if (!off && r.f1 >= fTop && y <= SNAP_PX) return 24_000;
    if (!off && r.f0 <= FMIN && y >= H - SNAP_PX) return 10;
    return yf(y);
  };
  const box = (from: number, to: number, low: number, high: number, kind: Kind): NoiseArea => {
    const a = Math.round(Math.max(meta.clipFrom, Math.min(from, to)));
    const b = Math.round(Math.min(meta.clipTo, Math.max(from, to)));
    const lo = Math.round(Math.max(10, Math.min(low, high)));
    const hi = Math.round(Math.min(24_000, Math.max(low, high)));
    return { kind, from: S(a), to: S(Math.max(a + 1, b)), low: lo, high: Math.max(lo + 1, hi) };
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    const h = hit(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
    const onEdge = !!h && (h.edges.l || h.edges.r || h.edges.t || h.edges.b);
    drag.current = { mode: h ? (onEdge ? "resize" : "move") : "draw", i: h?.i ?? -1, x0: x, y0: y, moved: false, edges: h?.edges ?? { l: false, r: false, t: false, b: false } };
    if (h) setSel(h.i);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const d = drag.current;
    if (!d) {
      const h = hit(x, y);
      const c = !h ? "crosshair" : (h.edges.l || h.edges.r) && (h.edges.t || h.edges.b) ? "move" : h.edges.l || h.edges.r ? "ew-resize" : h.edges.t || h.edges.b ? "ns-resize" : "grab";
      if (c !== hover) setHover(c);
      return;
    }
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < CLICK_PX) return;
    d.moved = true;
    const off = e.metaKey || e.ctrlKey;
    if (d.mode === "draw") {
      setRubber({ x0: d.x0, y0: d.y0, x1: x, y1: y });
      return;
    }
    const a = p.m.areas[d.i]!;
    let next: NoiseArea;
    if (d.mode === "resize") {
      next = box(d.edges.l ? snapX(x, off) : a.from, d.edges.r ? snapX(x, off) : a.to, d.edges.b ? snapY(y, off) : a.low, d.edges.t ? snapY(y, off) : a.high, a.kind);
    } else {
      const ds = Math.round(xs(sx(a.from) + x - d.x0) - a.from);
      const from = Math.min(Math.max(meta.clipFrom, a.from + ds), meta.clipTo - (a.to - a.from));
      // Pitch moves keep the area's width in octaves.
      const k = yf(fy(a.low) + y - d.y0) / a.low;
      const kk = Math.min(Math.max(k, 10 / a.low), 24_000 / a.high);
      next = { ...a, from: S(from), to: S(from + (a.to - a.from)), low: Math.round(a.low * kk), high: Math.round(a.high * kk) };
    }
    setDraft(p.m.areas.map((b, j) => (j === d.i ? next : b)));
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const [x, y] = at(e);
    const off = e.metaKey || e.ctrlKey;
    if (d.mode === "draw") {
      setRubber(null);
      if (!d.moved) {
        setSel(null);
        return;
      }
      const a = box(snapX(Math.min(d.x0, x), off), snapX(Math.max(d.x0, x), off), snapY(Math.max(d.y0, y), off), snapY(Math.min(d.y0, y), off), tool);
      setSel(areas.length);
      commit([...p.m.areas, a], `Draw ${what(tool)}`);
    } else if (d.moved && draft) {
      setDraft(null);
      commit(draft, `${d.mode === "resize" ? "Resize" : "Move"} ${name(p.m.areas[d.i]!, d.i)}`);
    }
  };
  const remove = (i: number) => {
    setSel(null);
    commit(p.m.areas.filter((_, j) => j !== i), `Remove ${name(p.m.areas[i]!, i)}`);
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if ((e.key === "Delete" || e.key === "Backspace") && sel !== null && p.m.areas[sel]) {
      own();
      remove(sel);
    } else if (e.code === "Equal" || e.code === "NumpadAdd") {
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
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      own();
      panTime((e.key === "ArrowLeft" ? -1 : 1) * W * 0.2);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      own();
      panPitch((e.key === "ArrowUp" ? 1 : -1) * H * 0.2);
    }
  };
  const seekRuler = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const rc = e.currentTarget.getBoundingClientRect();
    p.onNoiseSeek?.(t.id, Math.round(xs(((e.clientX - rc.left) / rc.width) * W)));
  };
  const overDrag = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!(e.buttons & 1)) return;
    const rc = e.currentTarget.getBoundingClientRect();
    const c = meta.clipFrom + ((e.clientX - rc.left) / rc.width) * (meta.clipTo - meta.clipFrom);
    const half = (r.t1 - r.t0) / 2;
    setRange(clampRange({ ...r, t0: c - half, t1: c + half }));
  };
  const editArea = (i: number, patch: Partial<NoiseArea>, label: string) => commit(p.m.areas.map((a, j) => (j === i ? { ...a, ...patch } : a)), `${name(p.m.areas[i]!, i)} ${label}`);
  const set = (patch: Parameters<typeof setNoise>[3], label: string) => p.onEdit(`Noise editor ${label} · ${t.name}`, (q) => setNoise(q, t.id, p.m.id, patch));
  const hasNoise = p.m.areas.some((a) => a.kind === "noise");
  const atDefaults = (Object.keys(NOISE_DEFAULTS) as (keyof typeof NOISE_DEFAULTS)[]).every((k) => p.m[k] === NOISE_DEFAULTS[k]);
  // A sample that lies outside every Treat area is left as it is, so it measures no change.
  const treats = p.m.areas.filter((a) => a.kind === "treat");
  const meets = (a: NoiseArea, b: NoiseArea) => a.from < b.to && b.from < a.to && a.low < b.high && b.low < a.high;
  const untouched = treats.length > 0 && p.m.areas.filter((a) => a.kind === "noise").every((a) => !treats.some((b) => meets(a, b)));
  const shortSample = stats?.modelled && stats.frames < 6;
  const fewPitches = stats?.modelled && stats.cover < 0.5;
  const clipSecs = (meta.clipTo - meta.clipFrom) / meta.rate;
  const viewText = `${secs(r.t0).toFixed(2)}–${secs(r.t1).toFixed(2)} s, ${Math.round(r.f0)} Hz–${(r.f1 / 1000).toFixed(1)} kHz`;

  return (
    <div className="md-noise">
      <div className="md-row md-noise-bar">
        <span className="md-row" role="group" aria-label="What a drag draws">
          <button type="button" className="md-wb" aria-pressed={tool === "noise"} onClick={() => setTool("noise")}>Noise sample</button>
          <button type="button" className="md-wb" aria-pressed={tool === "treat"} onClick={() => setTool("treat")}>Treat area</button>
        </span>
        <span className="md-row" role="group" aria-label="Zoom">
          <button type="button" className="md-wb" aria-label="Zoom in on time" data-testid="noise-zoom-in" onClick={() => zoomTime(0.5)}>+ time</button>
          <button type="button" className="md-wb" aria-label="Zoom out on time" onClick={() => zoomTime(2)}>− time</button>
          <button type="button" className="md-wb" aria-label="Zoom in on pitch" onClick={() => zoomPitch(0.6)}>+ pitch</button>
          <button type="button" className="md-wb" aria-label="Zoom out on pitch" onClick={() => zoomPitch(1 / 0.6)}>− pitch</button>
          <button type="button" className="md-wb" disabled={!zoomed} onClick={() => setRange(null)}>Whole {whole}</button>
        </span>
        <span className="md-row" role="group" aria-label="What playback lets you hear">
          {(["processed", "original", "removed"] as const).map((k) => (
            <button key={k} type="button" className="md-wb" aria-pressed={mode === k} data-testid={`noise-hear-${k}`} onClick={() => p.onNoiseAudition?.(t.id, p.m.id, k)}>
              {k === "processed" ? "Processed" : k === "original" ? "Original" : "Removed noise"}
            </button>
          ))}
        </span>
      </div>
      <canvas ref={over} className="md-noise-strip" style={{ width: W, height: 26 }} data-testid="noise-overview" role="img" aria-label={`The whole ${whole}, ${clipSecs.toFixed(1)} seconds; in view ${viewText}. Drag to move the view.`} onPointerDown={overDrag} onPointerMove={overDrag} />
      <canvas ref={ruler} className="md-noise-strip" style={{ width: W, height: 20 }} data-testid="noise-ruler" role="img" aria-label={`Time ruler: click to move the playhead; double-click to see the whole ${whole}.`} onPointerDown={seekRuler} onDoubleClick={resetTime} />
      <div ref={fill} className="md-fill">
      <canvas
        ref={canvas}
        className="md-graph"
        style={{ width: W, height: H, cursor: hover }}
        tabIndex={0}
        role="img"
        aria-label={`Spectrogram of ${t.name}, ${viewText}. ${areas.length ? areas.map((a, i) => name(a, i)).join(", ") : "No areas yet"}. Plus and minus zoom time, 0 shows the whole ${whole}, the arrows move the view.`}
        data-testid="noise-spectrogram"
        data-guide="noise-editor"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={() => !drag.current && setHover("crosshair")}
        onDoubleClick={(e) => {
          const [x] = at(e);
          if (x > W - 34) resetPitch();
        }}
        onKeyDown={key}
      />
      </div>
      <p className="md-hint md-noise-view" data-testid="noise-view">In view: {viewText}. The wheel zooms time, ⌥ + wheel zooms pitch, ⇧ + wheel or a sideways stroke scrolls time.</p>
      {!hasNoise && <p className="md-hint" data-testid="noise-empty">Draw a noise sample over a stretch where only the noise is heard.</p>}
      <div className="md-noise-lower">
        <div>
          <div className="md-panel">
            {(Object.keys(NOISE_RANGES) as (keyof typeof NOISE_RANGES)[]).map((k) => {
              const [lo, hi, label, unit] = NOISE_RANGES[k];
              return <NumberField key={k} label={label} unit={unit} value={p.m[k]} min={lo} max={hi} onCommit={(v) => set({ [k]: v }, label.toLowerCase())} />;
            })}
          </div>
          <div className="md-panel">
            <span className="md-row" role="group" aria-label="Stereo handling">
              Stereo
              <button type="button" className="md-wb" aria-pressed={p.m.linked} onClick={() => !p.m.linked && set({ linked: true }, "stereo linked")}>Linked</button>
              <button type="button" className="md-wb" aria-pressed={!p.m.linked} onClick={() => p.m.linked && set({ linked: false }, "stereo independent")}>Independent</button>
            </span>
            <span className="md-row" role="group" aria-label="Pitches the noise sample does not cover">
              Beyond the sample
              <button type="button" className="md-wb" aria-pressed={p.m.extend === 0} onClick={() => p.m.extend !== 0 && set({ extend: 0 }, "beyond the sample, leave alone")}>Leave alone</button>
              <button type="button" className="md-wb" aria-pressed={p.m.extend === 1} onClick={() => p.m.extend !== 1 && set({ extend: 1 }, "beyond the sample, extend 1 octave")}>Extend 1 octave</button>
            </span>
            <button type="button" className="md-wb" disabled={atDefaults} onClick={() => set({ ...NOISE_DEFAULTS }, "reset settings")}>Reset settings</button>
          </div>
        </div>
        <div className="md-tiles" data-testid="noise-tiles">
          <div>
            <span className="md-lbl">Noise inside your samples</span>
            <b className="md-val" data-testid="noise-reduction">{stats?.modelled ? `${stats.reductionDb.toFixed(1)} dB` : "—"}</b>
            <span className="md-hint">{!hasNoise ? "Draw a noise sample to start." : untouched ? "The samples lie outside the treat areas, so they are left as they are." : treats.length ? "Energy after versus before, where the samples meet the treat areas." : "Energy in the sample areas after versus before."}</span>
          </div>
          <div className={shortSample || fewPitches ? "md-warn" : undefined}>
            <span className="md-lbl">Model</span>
            <b className="md-val">{stats?.modelled ? `${stats.frames < 10 ? stats.frames.toFixed(1) : Math.round(stats.frames)} frames` : "—"}</b>
            <span className="md-hint" data-testid="noise-confidence">
              {!stats || st === "hatched" || st === "progress" ? "Waiting for a render." : !stats.modelled ? (hasNoise ? "The noise samples lie outside the clip, so nothing was learnt." : "Draw a noise sample to start.") : shortSample ? "A short sample: the model is rough. Draw a longer stretch of noise." : `Independent frames behind each pitch; ${Math.round(stats.cover * 100)}% of the pitches are sampled.`}
            </span>
          </div>
          <div>
            <span className="md-lbl">Level change</span>
            <b className="md-val">{stats?.modelled ? `${stats.levelDb.toFixed(1)} dB` : "—"}</b>
            <span className="md-hint">The whole {whole} after versus before.</span>
          </div>
        </div>
      </div>
      {p.m.areas.length > 0 && (
        <table className="md-areas" aria-label="Areas">
          <thead><tr><th>Area</th><th>Start</th><th>End</th><th>Low</th><th>High</th><th /></tr></thead>
          <tbody>
            {p.m.areas.map((a, i) => (
              <tr key={i} data-testid="noise-area" aria-selected={i === sel}>
                <td><button type="button" className="md-wb" onClick={() => setSel(i)} aria-pressed={i === sel} aria-label={`Pick ${name(a, i)}`}>{name(a, i)}</button></td>
                <td><NumberField label="" name={`${name(a, i)} start`} unit="s" value={secs(a.from)} min={0} max={secs(a.to) - 0.001} onCommit={(v) => editArea(i, { from: S(meta.clipFrom + Math.round(v * meta.rate)) }, "start")} /></td>
                <td><NumberField label="" name={`${name(a, i)} end`} unit="s" value={secs(a.to)} min={secs(a.from) + 0.001} max={clipSecs} onCommit={(v) => editArea(i, { to: S(meta.clipFrom + Math.round(v * meta.rate)) }, "end")} /></td>
                <td><NumberField label="" name={`${name(a, i)} low edge`} unit="Hz" value={a.low} min={10} max={a.high - 1} onCommit={(v) => editArea(i, { low: Math.round(v) }, "low edge")} /></td>
                <td><NumberField label="" name={`${name(a, i)} high edge`} unit="Hz" value={a.high} min={a.low + 1} max={24_000} onCommit={(v) => editArea(i, { high: Math.round(v) }, "high edge")} /></td>
                <td><button type="button" className="md-wb" aria-label={`Remove ${name(a, i)}`} onClick={() => remove(i)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className={`md-state-line md-${st}`} role="status" data-testid="noise-state">{STATE_TEXT[st]}</p>
    </div>
  );
}
