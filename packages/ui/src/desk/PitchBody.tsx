// Pitch's window, after the owner's pitch graph artifact ("Loom P: pitch graph", read as the
// «Pitch» artifact; owner's notes, 2026-12-10: "Revise this in close match with the context
// artifact «Pitch» and the discussion about it in «Whole chat»"; docs/spec/modules/pitch.md and
// docs/spec/gaps.md, "Pitch after the pitch graph artifact"). One big graph: the chord strip and
// the ruler on top, time across and pitch up the side with note names, the song's bars and beats,
// the sung pitch coloured by how far it is from where it should be (green in tune, yellow a
// quarter-step off, red off the chord, blue a neutral third) and as thick as it is loud, and the
// curves drawn over it. One smart tool: a click on the graph starts a curve on the sung pitch or
// adds a point to the one being drawn, a drag pans, a point drags, a click on a red stretch names
// its note, and double-click or Enter finishes the curve. Every change is one named step; no Apply.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { beatAt, beatTime, placeChord, refuse, removeChord, setPitch, type PitchModule, type PitchNode } from "@md/project";
import type { PitchView } from "./Desk.tsx";
import { NumberField, paintSetup, STATE_TEXT, type WinProps } from "./windows.tsx";
import { frameFor, useFill } from "./movable.ts";
import { Slider } from "./Slider.tsx";
import { beatLines, chordAt, chordSymbol, colourTrace, curveAt, graphChords, JI, mod, nearestBeat, nearestTone, noteName, PCN, QUALITIES, redRun, snapAt, type Quality } from "./pitchGraph.ts";

/** The graph's margins, as the artifact draws them: note names on the left, the chord strip
 *  (0–24 px) and the ruler (24–40 px) on top. */
const L = 48;
const T = 40;
const STRIP = 24;
const PAD = 8;
/** Pointer travel below which a press is a click, not a pan. */
const CLICK_PX = 4;
/** How near (px) a point is picked, and a red stretch named (the artifact's 9 and 14). */
const NODE_PX = 9;
const RED_PX = 14;
/** The narrowest view, 0.3 s, and 4 to 80 semitones high (the artifact's limits). */
const MIN_SPAN_S = 0.3;
const MIN_ST = 4;
const MAX_ST = 80;
/** A curve's points keep 20 ms apart (the artifact's). */
const GAP_S = 0.02;

interface View {
  /** Source samples. */
  readonly t0: number;
  readonly t1: number;
  /** MIDI notes. */
  readonly m0: number;
  readonly m1: number;
}
/** A point of a kept curve: its curve and its place in it. */
interface Sel {
  readonly c: number;
  readonly j: number;
}
type Drag =
  | { readonly kind: "press"; readonly x0: number; readonly y0: number; readonly v: View; moved: boolean }
  | { readonly kind: "node"; readonly c: number; readonly j: number; readonly x0: number; readonly y0: number; moved: boolean };

const r4 = (m: number) => Math.round(m * 1e4) / 1e4;
const clampM = (m: number) => Math.min(127, Math.max(0, m));
/** "A3", or "A3 +14¢" between the keys. */
export function pitchName(m: number): string {
  const k = Math.round(m);
  const c = Math.round((m - k) * 100);
  return c === 0 ? noteName(k) : `${noteName(k)} ${c > 0 ? "+" : "−"}${Math.abs(c)}¢`;
}

/** The view the artifact opens on: the sung pitch's median ± 14 semitones, six seconds from half a
 *  second before the first sung note. */
function firstView(v: PitchView): View {
  const span = Math.max(1, v.clipTo - v.clipFrom);
  const sung: number[] = [];
  let first = -1;
  for (let i = 0; i < v.raw.length; i++) {
    const m = v.raw[i]!;
    const s = v.origin + i * v.hop;
    if (Number.isNaN(m) || s < v.clipFrom || s >= v.clipTo) continue;
    if (first < 0) first = s;
    sung.push(m);
  }
  sung.sort((a, b) => a - b);
  const md = sung.length ? sung[sung.length >> 1]! : 60;
  const w = Math.min(span, 6 * v.rate);
  const t0 = Math.min(Math.max(v.clipFrom, (first < 0 ? v.clipFrom : first) - 0.5 * v.rate), v.clipTo - w);
  return { t0, t1: t0 + w, m0: md - 14, m1: md + 14 };
}

/** A view kept inside the clip and the keys. */
function clampView(q: View, v: PitchView): View {
  const total = Math.max(1, v.clipTo - v.clipFrom);
  const span = Math.min(total, Math.max(Math.min(total, MIN_SPAN_S * v.rate), q.t1 - q.t0));
  const t0 = Math.min(Math.max(v.clipFrom, q.t0), v.clipTo - span);
  const sp = Math.min(MAX_ST, Math.max(MIN_ST, q.m1 - q.m0));
  const m0 = Math.min(Math.max(0, q.m0), 127 - sp);
  return { t0, t1: t0 + span, m0, m1: m0 + sp };
}

/** A colour read from the page, as red, green and blue. */
function rgbOf(g: CanvasRenderingContext2D, css: string): readonly [number, number, number] {
  g.fillStyle = "#000000";
  g.fillStyle = css;
  const s = String(g.fillStyle);
  if (/^#[0-9a-f]{6}$/i.test(s)) return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [128, 128, 128];
}
const mix = (a: readonly number[], b: readonly number[], u: number) => `rgb(${Math.round(a[0]! + (b[0]! - a[0]!) * u)}, ${Math.round(a[1]! + (b[1]! - a[1]!) * u)}, ${Math.round(a[2]! + (b[2]! - a[2]!) * u)})`;

export function PitchBody(p: WinProps & { m: PitchModule }) {
  const t = p.track;
  const v: PitchView | null = p.pitchView?.(t.id, p.m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  // The graph takes what the window leaves after its rows of settings (owner's notes, 2026-12-10).
  const [fill, size] = useFill<HTMLDivElement>({ w: frameFor("big").w - 26, h: 420 }, { w: 480, h: 220 });
  const W = size.w;
  const H = size.h;
  const canvas = useRef<HTMLCanvasElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [cur, setCur] = useState<readonly PitchNode[] | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [live, setLive] = useState<{ readonly c: number; readonly nodes: readonly PitchNode[] } | null>(null);
  const [pop, setPop] = useState<{ readonly k: number; readonly x: number; readonly y: number } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [root, setRoot] = useState(0);
  const [qual, setQual] = useState<Quality>("maj");
  const [fmt, setFmt] = useState<number | null>(null);
  /** The time under the pointer (source samples), for the readout. Kept out of React's state, so
   *  that moving the pointer rewrites one line of text and never repaints the graph. */
  const hoverT = useRef<number | null>(null);
  const readRef = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);

  const ji = p.m.grid === "ji";
  const off = v?.offset ?? 0;
  const rate = v?.rate ?? p.project.rate;
  // The chord lane under the clip, in project samples.
  const chords = useMemo(() => (v ? graphChords(p.project, v.clipFrom + off, v.clipTo + off) : []), [p.project.chords, v?.clipFrom, v?.clipTo, off]); // eslint-disable-line react-hooks/exhaustive-deps
  const marks = p.m.marks;
  const colours = useMemo(() => {
    if (!v) return null;
    const named = (i: number) => {
      const s = v.origin + i * v.hop;
      for (const x of marks) if (s >= x.from && s <= x.to) return x.note;
      return null;
    };
    return colourTrace(v.raw, (i) => v.origin + i * v.hop + v.offset, chords, named, ji);
  }, [v?.raw, v?.origin, v?.hop, v?.offset, chords, marks, ji]); // eslint-disable-line react-hooks/exhaustive-deps
  const sung = useMemo(() => (v ? v.raw.some((x) => !Number.isNaN(x)) : false), [v?.raw]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = useMemo(() => (v ? firstView(v) : null), [v?.raw, v?.clipFrom, v?.clipTo]); // eslint-disable-line react-hooks/exhaustive-deps
  const V: View | null = v && first ? clampView(view ?? first, v) : null;
  const curves = live ? p.m.curves.map((c, i) => (i === live.c ? live.nodes : c)) : p.m.curves;
  const ph = p.playhead - off;
  const pw = Math.max(1, W - L - PAD);
  const pH = Math.max(1, H - T - PAD);
  const X = (s: number) => (V ? L + ((s - V.t0) / (V.t1 - V.t0)) * pw : 0);
  const Y = (m: number) => (V ? T + ((V.m1 - m) / (V.m1 - V.m0)) * pH : 0);
  const tA = (x: number) => (V ? V.t0 + ((x - L) / pw) * (V.t1 - V.t0) : 0);
  const mA = (y: number) => (V ? V.m1 - ((y - T) / pH) * (V.m1 - V.m0) : 0);
  const frameOf = (s: number) => (v ? Math.round((s - v.origin) / v.hop) : 0);
  const snapS = (s: number) => (v ? snapAt(v.smooth, frameOf(s)) : null);
  const secs = (s: number) => (v ? ((s - v.clipFrom) / rate).toFixed(2) : "0");
  const edit = (label: string, patch: Parameters<typeof setPitch>[3]) => p.onEdit(`${label} · ${t.name}`, (q) => setPitch(q, t.id, p.m.id, patch));
  const no = (why: string) => p.onEdit(`Pitch · ${t.name}`, () => refuse(why));

  // While playing, the view pages along with the playhead, as the artifact's does.
  useEffect(() => {
    if (!p.playing || !v || !V) return;
    if (ph > V.t1 || ph < V.t0) setView(clampView({ ...V, t0: ph, t1: ph + (V.t1 - V.t0) }, v));
  }, [p.playing, ph]); // eslint-disable-line react-hooks/exhaustive-deps

  // The menu of notes takes the focus when it opens, on the note as sung, and closes on a press
  // anywhere else.
  useEffect(() => {
    if (!pop) return;
    (popRef.current?.querySelectorAll("button")[2] as HTMLButtonElement | undefined)?.focus();
    const away = (e: PointerEvent) => {
      const at = e.target as Node | null;
      if (at && !popRef.current?.contains(at) && at !== canvas.current) setPop(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [pop]);

  const zoomTime = (k: number, atX = L + pw / 2) => {
    if (!v || !V) return;
    const c = tA(atX);
    const sp = (V.t1 - V.t0) * k;
    const fx = (atX - L) / pw;
    setView(clampView({ ...V, t0: c - fx * sp, t1: c - fx * sp + sp }, v));
  };
  const zoomPitch = (k: number, atY = T + pH / 2) => {
    if (!v || !V) return;
    const fy = (atY - T) / pH;
    const c = mA(atY);
    const sp = Math.min(MAX_ST, Math.max(MIN_ST, (V.m1 - V.m0) * k));
    setView(clampView({ ...V, m1: c + fy * sp, m0: c + fy * sp - sp }, v));
  };

  // The wheel zooms time, ⇧ + wheel (or ⌥, as in the Noise editor) zooms pitch, a pinch (⌃ +
  // wheel) zooms both, a sideways stroke scrolls time. A listener that can stop the page scrolling.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => undefined);
  wheelRef.current = (e: WheelEvent) => {
    if (!v || !V) return;
    e.preventDefault();
    const rc = canvas.current!.getBoundingClientRect();
    const x = e.clientX - rc.left;
    const y = e.clientY - rc.top;
    const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1;
    const pitch = e.shiftKey || e.altKey;
    const sideways = !pitch && !e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY);
    // A Mac turns ⇧ + wheel into a sideways stroke.
    const d = (sideways || (pitch && e.deltaY === 0) ? e.deltaX : e.deltaY) * lines;
    const k = Math.exp(Math.max(-60, Math.min(60, d)) * 0.004);
    if (sideways) {
      const ds = (d / pw) * (V.t1 - V.t0);
      setView(clampView({ ...V, t0: V.t0 + ds, t1: V.t1 + ds }, v));
      return;
    }
    let next = V;
    if (!pitch || e.ctrlKey) {
      const fx = (x - L) / pw;
      const c = V.t0 + fx * (V.t1 - V.t0);
      const sp = (V.t1 - V.t0) * k;
      next = { ...next, t0: c - fx * sp, t1: c - fx * sp + sp };
    }
    if (pitch || e.ctrlKey) {
      const fy = (y - T) / pH;
      const c = V.m1 - fy * (V.m1 - V.m0);
      const sp = Math.min(MAX_ST, Math.max(MIN_ST, (V.m1 - V.m0) * k));
      next = { ...next, m1: c + fy * sp, m0: c + fy * sp - sp };
    }
    setView(clampView(next, v));
  };
  const hasView = v !== null;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const on = (e: WheelEvent) => wheelRef.current(e);
    c.addEventListener("wheel", on, { passive: false });
    return () => c.removeEventListener("wheel", on);
  }, [hasView]);

  // The graph, drawn as the artifact draws it, in the app's colours.
  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    g.font = `11px ${css("--md-sans")}`;
    g.textBaseline = "middle";
    g.globalAlpha = 0.18;
    g.fillStyle = css("--md-line");
    g.fillRect(L, T, pw, pH);
    g.globalAlpha = 1;
    if (!v || !V || !colours) {
      g.fillStyle = css("--md-text-3");
      g.textAlign = "center";
      g.fillText(st === "progress" || st === "hatched" ? "Reading the pitch…" : "No audio to read pitch from yet.", w / 2, h / 2);
      return;
    }
    const sp = V.m1 - V.m0;
    const mute = css("--md-text-3");
    g.save();
    g.beginPath();
    g.rect(L, T, pw, pH);
    g.clip();
    // Semitone lines, every C brighter.
    g.strokeStyle = mute;
    g.lineWidth = 1;
    for (let m = Math.ceil(V.m0); m <= V.m1; m++) {
      g.globalAlpha = mod(m, 12) === 0 ? 0.5 : ji ? 0.1 : 0.22;
      g.beginPath();
      g.moveTo(L, Y(m) + 0.5);
      g.lineTo(L + pw, Y(m) + 0.5);
      g.stroke();
    }
    // Just intonation: each chord's just intervals from its root.
    if (ji) {
      g.strokeStyle = css("--md-teal");
      g.globalAlpha = 0.55;
      for (const ch of chords) {
        const a = Math.max(ch.from - off, V.t0);
        const b = Math.min(ch.to - off, V.t1);
        if (b <= a) continue;
        for (let b0 = Math.floor(V.m0 / 12) * 12 - 12; b0 <= V.m1; b0 += 12) {
          for (const j of JI) {
            const m = b0 + ch.root + j / 100;
            if (m < V.m0 || m > V.m1) continue;
            g.beginPath();
            g.moveTo(X(a), Y(m));
            g.lineTo(X(b), Y(m));
            g.stroke();
          }
        }
      }
    }
    // The song's bars, beats and, with room, their subdivisions.
    const b0 = beatAt(p.project, V.t0 + off);
    const beatPx = Math.max(1, ((beatTime(p.project, b0 + 1) - beatTime(p.project, b0)) / (V.t1 - V.t0)) * pw);
    const lines = beatLines(p.project, V.t0 + off, V.t1 + off, beatPx >= 96 ? 4 : beatPx >= 48 ? 2 : 1);
    g.strokeStyle = mute;
    for (const ln of lines) {
      if (ln.kind !== "bar" && beatPx < 8) continue;
      g.globalAlpha = ln.kind === "bar" ? 0.7 : ln.kind === "beat" ? 0.4 : 0.15;
      g.lineWidth = ln.kind === "bar" ? 1.6 : 1;
      g.beginPath();
      g.moveTo(X(ln.t - off), T);
      g.lineTo(X(ln.t - off), T + pH);
      g.stroke();
    }
    g.globalAlpha = 1;
    // The sung pitch: coloured by its distance in cents, as thick as it is loud.
    const G = rgbOf(g, css("--md-green"));
    const A = rgbOf(g, css("--md-amber"));
    const R = rgbOf(g, css("--md-red"));
    const ramp: string[] = [];
    for (let e = 0; e <= 75; e++) ramp.push(e <= 50 ? mix(G, A, e / 50) : mix(A, R, (e - 50) / 25));
    const blue = css("--md-blue");
    g.lineCap = "round";
    const fpp = (V.t1 - V.t0) / v.hop / pw;
    const step = Math.max(1, Math.floor(fpp));
    const i0 = Math.max(0, Math.floor((V.t0 - v.origin) / v.hop) - step);
    const i1 = Math.min(v.raw.length - 1 - step, Math.ceil((V.t1 - v.origin) / v.hop));
    for (let i = i0; i <= i1; i += step) {
      const a = v.raw[i]!;
      const b = v.raw[i + step]!;
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      const e = colours.err[i]!;
      g.lineWidth = 1 + 6 * Math.max(0, Math.min(1, (v.level[i]! + 50) / 44));
      g.strokeStyle = colours.blue[i] ? blue : ramp[Math.min(75, Math.round(e))]!;
      g.beginPath();
      g.moveTo(X(v.origin + i * v.hop), Y(a));
      g.lineTo(X(v.origin + (i + step) * v.hop), Y(b));
      g.stroke();
    }
    // The automatic targets, dashed, where Pitch takes them.
    if (p.m.source !== "curves" && v.notes.length) {
      g.strokeStyle = css("--md-text-2");
      g.lineWidth = 1.5;
      g.setLineDash([4, 4]);
      for (const n of v.notes) {
        if (n.end < V.t0 || n.start > V.t1) continue;
        g.beginPath();
        g.moveTo(X(n.start), Y(n.target / 100));
        g.lineTo(X(n.end), Y(n.target / 100));
        g.stroke();
      }
      g.setLineDash([]);
    }
    // The curves: pink, the one being drawn dashed; end points teal.
    const draw = (nd: readonly PitchNode[], c: number) => {
      if (!nd.length) return;
      g.strokeStyle = css("--md-pink");
      g.lineWidth = 2.5;
      g.setLineDash(c < 0 ? [6, 4] : []);
      g.beginPath();
      if (nd.length > 1) {
        const ta = nd[0]!.at;
        const tb = nd[nd.length - 1]!.at;
        const by = Math.max(1, ((V.t1 - V.t0) / pw) * 4);
        g.moveTo(X(ta), Y(curveAt(nd, ta)));
        for (let s = ta + by; s < tb; s += by) g.lineTo(X(s), Y(curveAt(nd, s)));
        g.lineTo(X(tb), Y(nd[nd.length - 1]!.m));
      }
      g.stroke();
      g.setLineDash([]);
      nd.forEach((q, j) => {
        g.fillStyle = j === 0 || j === nd.length - 1 ? css("--md-teal") : css("--md-text");
        g.beginPath();
        g.arc(X(q.at), Y(q.m), 5, 0, 7);
        g.fill();
        if (sel && sel.c === c && sel.j === j) {
          g.strokeStyle = css("--md-outline");
          g.lineWidth = 2;
          g.beginPath();
          g.arc(X(q.at), Y(q.m), 8.5, 0, 7);
          g.stroke();
        }
      });
    };
    curves.forEach((nd, c) => draw(nd, c));
    if (cur) draw(cur, -1);
    if (ph >= V.t0 && ph <= V.t1) {
      g.strokeStyle = css("--md-text");
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(X(ph), T);
      g.lineTo(X(ph), T + pH);
      g.stroke();
    }
    g.restore();
    // Note names up the side: every semitone when they fit, else every C.
    g.fillStyle = mute;
    g.textAlign = "right";
    for (let m = Math.ceil(V.m0); m <= V.m1; m++) if (sp <= 40 || mod(m, 12) === 0) g.fillText(noteName(m), L - 6, Y(m));
    // The ruler: each bar named.
    g.textAlign = "left";
    for (const ln of lines) if (ln.kind === "bar" && ln.t - off >= V.t0 && ln.t - off <= V.t1) g.fillText(`bar ${ln.bar}`, X(ln.t - off) + 7, T - 8);
    if (ph >= V.t0 && ph <= V.t1) {
      g.fillStyle = css("--md-text");
      g.beginPath();
      g.moveTo(X(ph) - 5, STRIP + 2);
      g.lineTo(X(ph) + 5, STRIP + 2);
      g.lineTo(X(ph), T - 2);
      g.fill();
    }
    // The chord strip: the lane's chords under the clip.
    for (const ch of chords) {
      const a = Math.max(ch.from - off, V.t0);
      const b = Math.min(ch.to - off, V.t1);
      if (b <= a) continue;
      g.globalAlpha = 0.25;
      g.fillStyle = css("--md-teal");
      g.fillRect(X(a), 2, X(b) - X(a) - 1, 20);
      g.globalAlpha = 1;
      g.fillStyle = css("--md-text");
      g.fillText(ch.symbol, X(a) + 5, 12);
    }
    if (!chords.length) {
      g.fillStyle = mute;
      g.fillText("Click here to place the chosen chord", L + 6, 12);
    }
  });

  // What a press at a point of the graph would touch.
  const nodeAt = (x: number, y: number): Sel | null => {
    const all: [number, readonly PitchNode[]][] = curves.map((nd, c) => [c, nd]);
    if (cur) all.push([-1, cur]);
    for (const [c, nd] of all) for (let j = 0; j < nd.length; j++) if (Math.hypot(X(nd[j]!.at) - x, Y(nd[j]!.m) - y) < NODE_PX) return { c, j };
    return null;
  };
  const redAt = (x: number, y: number): number | null => {
    if (!v || !colours) return null;
    const i = frameOf(tA(x));
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < v.raw.length && colours.red[k] && Math.abs(Y(v.raw[k]!) - y) < RED_PX) return k;
    return null;
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const rc = canvas.current!.getBoundingClientRect();
    return [e.clientX - rc.left, e.clientY - rc.top] as const;
  };

  const describe = (c: number, j: number, nd: readonly PitchNode[]) => `Curve ${c + 1}, point ${j + 1} of ${nd.length}: ${pitchName(nd[j]!.m)} at ${secs(nd[j]!.at)} s.`;
  const pick = (s: Sel | null) => {
    setSel(s);
    const nd = s ? p.m.curves[s.c] : undefined;
    if (s && nd) setSaid(describe(s.c, s.j, nd));
  };

  /** A click or P: start a curve on the sung pitch, or add a point to the one being drawn. */
  const addPoint = (s: number, m: number | null, byKey: boolean) => {
    if (!v) return;
    if (!cur) {
      const sm = snapS(s);
      if (sm === null) {
        setSaid("Start the curve where the original pitch is detected.");
        return;
      }
      setSel(null);
      setCur([{ at: Math.round(s), m: r4(sm) }]);
      return;
    }
    const last = cur[cur.length - 1]!;
    if (s <= last.at + GAP_S * rate) {
      if (byKey) setSaid("Move the playhead past the curve's last point first.");
      return;
    }
    setCur([...cur, { at: Math.round(s), m: r4(clampM(m ?? snapS(s) ?? last.m)) }]);
  };
  /** Double-click or Enter: the last point snaps to the sung pitch, and the curve is kept. */
  const finish = () => {
    if (!cur || cur.length < 2) {
      setCur(null);
      return;
    }
    const last = cur[cur.length - 1]!;
    const s = snapS(last.at);
    const nodes = s === null ? cur : [...cur.slice(0, -1), { at: last.at, m: r4(s) }];
    setCur(null);
    const done = setPitch(p.project, t.id, p.m.id, { curves: [...p.m.curves, nodes] });
    edit("Draw pitch curve", { curves: [...p.m.curves, nodes] });
    if (done.ok) setSaid(p.fx ? "Curve added. Draw more, or press Render." : "Curve added. Draw more.");
  };
  /** An inner point taken out. The first and last points hold the curve to the sung pitch, so
   *  taking one of them out takes the whole curve (docs/spec/gaps.md). */
  const removePoint = (c: number, j: number) => {
    const cv = p.m.curves[c];
    if (!cv) return;
    setSel(null);
    if (cv.length <= 2 || j === 0 || j === cv.length - 1) {
      const done = setPitch(p.project, t.id, p.m.id, { curves: p.m.curves.filter((_, i) => i !== c) });
      edit("Remove pitch curve", { curves: p.m.curves.filter((_, i) => i !== c) });
      if (done.ok) setSaid(`Curve ${c + 1} removed. ⌘Z brings it back.`);
      return;
    }
    edit("Remove curve point", { curves: p.m.curves.map((x, i) => (i === c ? cv.filter((_, k) => k !== j) : x)) });
  };
  /** A point moved to `at` (whole samples, between its neighbours) and `m`; the ends follow the
   *  sung pitch. */
  const moved = (nd: readonly PitchNode[], j: number, s: number, m: number): PitchNode[] => {
    const lo = j > 0 ? nd[j - 1]!.at + Math.ceil(GAP_S * rate) : -Infinity;
    const hi = j < nd.length - 1 ? nd[j + 1]!.at - Math.ceil(GAP_S * rate) : Infinity;
    const a = Math.round(Math.max(lo, Math.min(hi, s)));
    const end = j === 0 || j === nd.length - 1;
    const mm = end ? (snapS(a) ?? nd[j]!.m) : clampM(m);
    return nd.map((q, i) => (i === j ? { at: a, m: r4(mm) } : q));
  };
  const nameStretch = (a: number, b: number, note: number) => {
    if (!v) return;
    const from = Math.round(v.origin + a * v.hop);
    const to = Math.round(v.origin + b * v.hop);
    setPop(null);
    canvas.current?.focus();
    // A stretch named again takes its new name.
    edit("Name stretch note", { marks: [...p.m.marks.filter((x) => x.to < from || x.from > to), { from, to, note }] });
  };
  const toChord = (s: number) => nearestBeat(p.project, s + off);
  const putChord = (atProject: number) => {
    if (!v) return;
    const sym = chordSymbol(root, qual);
    p.onEdit(`Place chord ${sym}`, (q) => placeChord(q, atProject, sym, v.clipTo + off));
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!v || !V || e.button !== 0) return;
    e.currentTarget.focus();
    setPop(null);
    const [x, y] = at(e);
    if (y < STRIP) {
      if (x >= L) putChord(toChord(tA(x)));
      return;
    }
    if (y < T) {
      p.onNoiseSeek?.(t.id, Math.round(Math.min(v.clipTo, Math.max(v.clipFrom, tA(x)))));
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const n = nodeAt(x, y);
    if (n) {
      if (n.c >= 0) pick(n);
      drag.current = { kind: "node", c: n.c, j: n.j, x0: x, y0: y, moved: false };
      return;
    }
    drag.current = { kind: "press", x0: x, y0: y, v: V, moved: false };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!v || !V) return;
    const [x, y] = at(e);
    const d = drag.current;
    if (!d) {
      e.currentTarget.style.cursor = y < T ? "pointer" : nodeAt(x, y) ? "grab" : redAt(x, y) !== null && !cur ? "pointer" : "crosshair";
      hoverT.current = x >= L && x <= L + pw ? tA(x) : null;
      writeReadout();
      return;
    }
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < CLICK_PX) return;
    d.moved = true;
    if (d.kind === "press") {
      // A drag pans, as the artifact's Select tool does.
      const dx = ((x - d.x0) / pw) * (d.v.t1 - d.v.t0);
      const dy = ((y - d.y0) / pH) * (d.v.m1 - d.v.m0);
      setView(clampView({ t0: d.v.t0 - dx, t1: d.v.t1 - dx, m0: d.v.m0 + dy, m1: d.v.m1 + dy }, v));
      return;
    }
    const nd = d.c < 0 ? cur : p.m.curves[d.c];
    if (!nd || !nd[d.j]) return;
    // ⇧ keeps the point's time: pitch-only edits never move timing.
    const next = moved(nd, d.j, e.shiftKey ? nd[d.j]!.at : tA(x), mA(y));
    if (d.c < 0) setCur(next);
    else setLive({ c: d.c, nodes: next });
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || !v) return;
    if (d.kind === "node") {
      if (d.c >= 0 && d.moved && live) {
        setLive(null);
        edit("Move curve point", { curves: p.m.curves.map((x, i) => (i === d.c ? live.nodes : x)) });
        setSaid(describe(d.c, d.j, live.nodes));
      }
      return;
    }
    if (d.moved) return;
    const [x, y] = at(e);
    // A click: a point for the curve being drawn; else a red stretch's note; else a new curve.
    if (cur) return addPoint(tA(x), mA(y), false);
    const k = redAt(x, y);
    if (k !== null) {
      setPop({ k, x, y });
      return;
    }
    addPoint(tA(x), null, false);
  };
  const context = (e: RMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (!v || !V) return;
    const [x, y] = at(e);
    if (y < STRIP) {
      const c = chordAt(chords, tA(x) + off);
      if (c) p.onEdit(`Remove chord ${c.symbol}`, (q) => removeChord(q, c.id));
      return;
    }
    const n = nodeAt(x, y);
    if (!n) return;
    if (n.c < 0) {
      const next = cur!.filter((_, j) => j !== n.j);
      setCur(next.length ? next : null);
    } else removePoint(n.c, n.j);
  };

  // Enter with no curve being drawn: the note of the red stretch under the playhead.
  const namePlayhead = () => {
    if (!v || !V || !colours) return;
    const i = frameOf(ph);
    for (let k = i - 2; k <= i + 2; k++) {
      if (k >= 0 && k < v.raw.length && colours.red[k]) {
        if (ph < V.t0 || ph > V.t1) setView(clampView({ ...V, t0: ph - (V.t1 - V.t0) / 2, t1: ph + (V.t1 - V.t0) / 2 }, v));
        setPop({ k, x: X(ph), y: Y(v.raw[k]!) });
        return;
      }
    }
    setSaid("Enter finishes a curve, or names the note of a red stretch under the playhead.");
  };
  const stepSel = (dir: 1 | -1) => {
    if (!v || !V) return;
    const all = p.m.curves.flatMap((nd, c) => nd.map((q, j) => ({ c, j, at: q.at }))).sort((a, b) => a.at - b.at || a.c - b.c || a.j - b.j);
    if (!all.length) {
      setSaid("No curve yet. Click the graph, or press P, to start one on the sung pitch.");
      return;
    }
    const i = sel ? all.findIndex((q) => q.c === sel.c && q.j === sel.j) : -1;
    const k = i < 0 ? (dir > 0 ? Math.max(0, all.findIndex((q) => q.at >= V.t0)) : all.length - 1) : Math.min(all.length - 1, Math.max(0, i + dir));
    const q = all[k]!;
    if (q.at < V.t0 || q.at > V.t1) setView(clampView({ ...V, t0: q.at - (V.t1 - V.t0) / 2, t1: q.at + (V.t1 - V.t0) / 2 }, v));
    pick({ c: q.c, j: q.j });
  };
  const nudge = (dt: number, dm: number) => {
    if (!sel) return;
    const nd = p.m.curves[sel.c];
    const q = nd?.[sel.j];
    if (!nd || !q) return;
    const end = sel.j === 0 || sel.j === nd.length - 1;
    if (dm !== 0 && end) return no("The first and last points stay on the sung pitch. Move an inner point, or the end along the curve with ← →.");
    // A semitone step lands on the keys; cents keep the offset.
    const m = Math.abs(dm) === 1 ? Math.round(q.m) + dm : q.m + dm;
    const next = moved(nd, sel.j, q.at + dt, m);
    if (next[sel.j]!.at === q.at && next[sel.j]!.m === q.m) return;
    edit("Move curve point", { curves: p.m.curves.map((x, i) => (i === sel.c ? next : x)) });
    setSaid(describe(sel.c, sel.j, next));
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!v || !V || e.metaKey || e.ctrlKey) return;
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const k = e.key;
    if (k === "Escape") {
      if (pop || cur || sel) own();
      if (pop) setPop(null);
      else if (cur) setCur(null);
      else if (sel) setSel(null);
      return;
    }
    if (k === "Enter") {
      own();
      if (cur) finish();
      else namePlayhead();
    } else if (k === "Backspace" || k === "Delete") {
      // Never the clip behind the window.
      own();
      if (cur) {
        const next = cur.slice(0, -1);
        setCur(next.length ? next : null);
      } else if (sel) removePoint(sel.c, sel.j);
    } else if (e.code === "KeyP" && !e.altKey && !e.shiftKey) {
      own();
      if (ph < v.clipFrom || ph > v.clipTo) return no("Move the playhead into the clip first: click the ruler, or ⇧← ⇧→ in the graph.");
      addPoint(ph, null, true);
    } else if (e.code === "KeyC" && !e.altKey && !e.shiftKey) {
      // C: the chosen chord on the beat nearest the playhead, as a click on the strip there.
      own();
      putChord(nearestBeat(p.project, p.playhead));
    } else if (k === "," || k === ".") {
      own();
      stepSel(k === "." ? 1 : -1);
    } else if (["+", "=", "≠", "±"].includes(k) || e.code === "NumpadAdd") {
      own();
      if (e.altKey) zoomPitch(0.7);
      else zoomTime(0.7);
    } else if (["-", "−", "–", "_"].includes(k) || e.code === "NumpadSubtract") {
      own();
      if (e.altKey) zoomPitch(1 / 0.7);
      else zoomTime(1 / 0.7);
    } else if (k === "0") {
      own();
      setView(null);
    } else if (k === "ArrowLeft" || k === "ArrowRight") {
      own();
      const dir = k === "ArrowRight" ? 1 : -1;
      if (e.shiftKey) {
        // The playhead to the next beat or the one before; a playhead on a beat leaves it.
        const now = beatAt(p.project, p.playhead);
        let b = dir > 0 ? Math.floor(now) + 1 : Math.ceil(now) - 1;
        if (dir > 0 && Math.round(beatTime(p.project, b)) <= p.playhead) b += 1;
        if (dir < 0 && Math.round(beatTime(p.project, b)) >= p.playhead) b -= 1;
        p.onNoiseSeek?.(t.id, Math.round(Math.min(v.clipTo, Math.max(v.clipFrom, beatTime(p.project, b) - off))));
      } else if (sel) nudge(dir * Math.round((e.altKey ? 0.001 : 0.01) * rate), 0);
      else {
        // The view a beat, as the artifact's arrows step.
        const b0 = beatAt(p.project, V.t0 + off);
        const ds = beatTime(p.project, b0 + dir) - beatTime(p.project, b0);
        setView(clampView({ ...V, t0: V.t0 + ds, t1: V.t1 + ds }, v));
      }
    } else if (k === "ArrowUp" || k === "ArrowDown") {
      own();
      const dir = k === "ArrowUp" ? 1 : -1;
      if (sel) nudge(0, dir * (e.shiftKey ? 0.01 : e.altKey ? 0.1 : 1));
      else setView(clampView({ ...V, m0: V.m0 + dir, m1: V.m1 + dir }, v));
    }
  };

  const set = (label: string, patch: Parameters<typeof setPitch>[3]) => edit(label, patch);
  const fmtV = fmt ?? Math.round(p.m.formant * 100);
  const named = p.m.marks.length;
  const shownSaid = said ?? (!v ? (st === "progress" || st === "hatched" ? "Analysing pitch…" : "No audio to read pitch from yet.") : !sung ? "No pitched content above −50 dB was found." : p.fx ? "Pitch analysed. Add chords, draw curves, then Render." : "Pitch analysed. Add chords and draw curves.");
  const viewText = V ? `${secs(V.t0)}–${secs(V.t1)} s, ${noteName(Math.ceil(V.m0))} to ${noteName(Math.floor(V.m1))}` : "";
  // Colour is never the only cue: the readout names the pitch under the pointer (or at the
  // playhead) in words, with its cents and what it is measured against: the named note, else the
  // nearest tone of the chord, else the nearest semitone.
  const readoutAt = (at: number | null): string => {
    if (!v || !colours || at === null) return "";
    const i = frameOf(at);
    const m = v.raw[i];
    if (m === undefined || Number.isNaN(m)) return `${secs(at)} s · no pitch`;
    const ch = chordAt(chords, at + off);
    if (!ch) return `${secs(at)} s · ${pitchName(m)}`;
    const s = v.origin + i * v.hop;
    const nm = p.m.marks.find((x) => s >= x.from && s <= x.to);
    const e = Math.round(colours.err[i]!);
    const red = colours.red[i] === 1;
    const what = colours.blue[i]
      ? `neutral third over ${PCN[ch.root]}`
      : nm
        ? (ch.mask & (1 << mod(nm.note, 12))) !== 0 ? `${e}¢ from ${noteName(nm.note)} (named)${red ? ", off" : ""}` : `named ${noteName(nm.note)}`
        : `${e}¢ from ${PCN[nearestTone(mod(m * 100, 1200), ch, ji)]} in ${ch.symbol}${red ? ", off chord" : ""}`;
    return `${secs(at)} s · ${pitchName(m)} · ${what}`;
  };
  const writeReadout = () => {
    const el = readRef.current;
    if (el) el.textContent = readoutAt(hoverT.current ?? (V && ph >= V.t0 && ph <= V.t1 ? ph : null));
  };
  useEffect(writeReadout);
  const offRuns = useMemo(() => {
    if (!colours) return 0;
    let n = 0;
    for (let i = 0; i < colours.red.length; i++) if (colours.red[i] && !colours.red[i - 1]) n++;
    return n;
  }, [colours]);
  const popItems = pop && v && colours ? (() => {
    const [a, b] = redRun(colours.red, pop.k);
    const r = Math.round(v.raw[pop.k]!);
    const ch = chordAt(chords, v.origin + pop.k * v.hop + off);
    return { a, b, notes: [r + 2, r + 1, r, r - 1, r - 2].map((m) => ({ m, tone: !!ch && (ch.mask & (1 << mod(m, 12))) !== 0 })) };
  })() : null;

  return (
    <div className="md-pitch">
      <div className="md-panel md-pitch-bar" data-guide="pitch-controls">
        <label>
          Target
          <select aria-label="Target" value={p.m.source} data-testid="pitch-source" onChange={(e) => set("Pitch target source", { source: e.target.value === "chromatic" ? "chromatic" : e.target.value === "chords" ? "chords" : "curves" })}>
            <option value="curves">Manual only</option>
            <option value="chromatic">Chromatic</option>
            <option value="chords">Chords</option>
          </select>
        </label>
        {p.m.source !== "curves" && (
          <span className="md-pitch-grp">
            <NumberField label="Strength" unit="%" value={Math.round(p.m.strength * 100)} min={0} max={100} refuse onCommit={(x) => set("Pitch strength", { strength: x / 100 })} />
            <NumberField label="Natural feel" unit="%" value={Math.round(p.m.natural * 100)} min={0} max={100} refuse onCommit={(x) => set("Natural feel", { natural: x / 100 })} />
          </span>
        )}
        <label>
          Grid
          <select aria-label="Grid" value={p.m.grid} data-testid="pitch-grid" onChange={(e) => set("Pitch grid", { grid: e.target.value === "ji" ? "ji" : "tet" })}>
            <option value="tet">12TET</option>
            <option value="ji">Just (chord root)</option>
          </select>
        </label>
        <label>
          Method
          <select aria-label="Method" value={p.m.method} data-testid="pitch-method" onChange={(e) => set("Pitch method", { method: e.target.value === "psola" ? "psola" : "harmonic" })}>
            <option value="harmonic">Harmonic</option>
            <option value="psola">PSOLA (old)</option>
          </select>
        </label>
        <span className="md-pitch-grp">
          Formants follow pitch
          <Slider
            className="md-hbar md-pitch-fmt"
            label="Formants follow pitch"
            value={fmtV}
            min={0}
            max={100}
            step={5}
            fine={1}
            neutral={0}
            text={(x) => `${Math.round(x)} %`}
            onPreview={(x) => setFmt(x)}
            onCommit={(x) => set("Formants follow pitch", { formant: Math.round(x) / 100 })}
          ><i /></Slider>
          <span className="md-pitch-fv" aria-hidden="true" data-testid="pitch-formant">{fmtV} %</span>
        </span>
        <span className="md-pitch-grp" role="group" aria-label="Chord to place">
          Chord
          <select aria-label="Chord root" value={root} data-testid="pitch-chord-root" onChange={(e) => setRoot(Number(e.target.value))}>
            {PCN.map((n, i) => <option key={n} value={i}>{n}</option>)}
          </select>
          <select aria-label="Chord quality" value={qual} data-testid="pitch-chord-quality" onChange={(e) => setQual(e.target.value as Quality)}>
            {QUALITIES.map((q) => <option key={q} value={q}>{q}</option>)}
          </select>
        </span>
        <button type="button" className="md-wb" data-testid="pitch-clear" onClick={() => (p.m.curves.length ? (setSel(null), set("Clear pitch curves", { curves: [] })) : no("There are no curves to clear."))}>Clear curves</button>
      </div>
      <div className="md-pitch-row">
        <p className="md-pitch-msg" role="status" aria-live="polite" data-testid="pitch-said" title={shownSaid}>{shownSaid}</p>
        <span className="md-pitch-read" data-testid="pitch-read" ref={readRef} />
        <span className="md-pitch-legend" role="group" data-guide="pitch-legend" aria-label="Colours of the sung pitch">
          <span><i style={{ background: "var(--md-green)" }} />In tune</span>
          <span><i style={{ background: "var(--md-amber)" }} />Quarter-step</span>
          <span><i style={{ background: "var(--md-red)" }} />Off chord</span>
          <span><i style={{ background: "var(--md-blue)" }} />Neutral third</span>
        </span>
      </div>
      <div ref={fill} className="md-fill">
        <canvas
          ref={canvas}
          className="md-graph"
          style={{ width: W, height: H, touchAction: "none" }}
          tabIndex={0}
          role="application"
          aria-roledescription="pitch graph"
          aria-label={v ? `Pitch graph of ${t.name}, ${viewText}. ${curves.length} curve${curves.length === 1 ? "" : "s"}, ${named} named stretch${named === 1 ? "" : "es"}${chords.length ? `, ${offRuns} stretch${offRuns === 1 ? "" : "es"} off the chord` : ""}. Click to draw a curve on the sung pitch, drag to pan. P puts a point at the playhead, Enter finishes the curve or names a red stretch's note, comma and full stop pick a point, the arrows move it. C places the chosen chord at the playhead.` : `Pitch graph of ${t.name}: ${shownSaid}`}
          data-testid="pitch-graph"
          data-guide="pitch-graph"
          data-view={V ? `${Math.round(V.t0)} ${Math.round(V.t1)} ${V.m0.toFixed(3)} ${V.m1.toFixed(3)}` : ""}
          data-drawing={cur ? cur.length : 0}
          data-red={colours ? colours.red.reduce((a, b) => a + b, 0) : 0}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            drag.current = null;
            setLive(null);
          }}
          onPointerLeave={(e) => {
            hoverT.current = null;
            writeReadout();
            if (!drag.current) e.currentTarget.style.cursor = "";
          }}
          onDoubleClick={() => cur && finish()}
          onContextMenu={context}
          onKeyDown={key}
        />
        {popItems && pop && (
          <div
            ref={popRef}
            className="md-menu md-glass md-pitch-pop"
            role="menu"
            aria-label="Target note for this stretch"
            data-testid="pitch-pop"
            data-guide="pitch-pop"
            style={{ left: Math.max(0, Math.min(pop.x, W - 200)), top: Math.min(pop.y + 12, H - 90) }}
            onBlur={(e) => {
              // Tab away closes it; a press elsewhere closes it too (above).
              const to = e.relatedTarget as Node | null;
              if (to && !popRef.current?.contains(to)) setPop(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setPop(null);
                canvas.current?.focus();
              } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                e.stopPropagation();
                const items = [...(popRef.current?.querySelectorAll("button") ?? [])];
                const i = items.indexOf(document.activeElement as HTMLButtonElement);
                const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
                items[(i + d + items.length) % items.length]?.focus();
              }
            }}
          >
            <div className="md-menu-head">Target note for this stretch</div>
            {popItems.notes.map((n) => (
              <button key={n.m} type="button" role="menuitem" aria-label={`${noteName(n.m)}${n.tone ? ", a chord tone" : ""}`} data-testid={`pitch-pop-${n.m}`} onClick={() => nameStretch(popItems.a, popItems.b, n.m)}>
                {noteName(n.m)}{n.tone ? " ★" : ""}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="md-hint md-pitch-hint">Click the sung pitch to start a curve, click on to add points, double-click to finish. Drag to pan, wheel to zoom (⇧ pitch). Click the strip or press C to place the chord. ? shows every key.</p>
      {p.m.manual.length > 0 && (
        <p className="md-hint" data-testid="pitch-manual">
          {p.m.manual.length} note{p.m.manual.length === 1 ? " was" : "s were"} set by hand in an earlier version; they apply with Chromatic or Chords.{" "}
          <button type="button" className="md-wb" onClick={() => set("Remove pitch edits", { manual: [] })}>Remove them</button>
        </p>
      )}
      <p className={`md-state-line md-${st}`} role="status" data-testid="pitch-state">{STATE_TEXT[st]}</p>
    </div>
  );
}
