// The Master EQ's window after the owner's Master EQ artifact (reference/demos/master-eq.html;
// docs/spec/modules/master-eq.md, "The window"): the transport card (Play, the format, Original or
// EQ, What changed, what is heard, the time, the status and the progress bar), then the equaliser
// card: Link, Process, Edit, Presets and Amount; the notes; the reference spectra shown behind the
// curve; Tilt, Gain and Level span; the graph (two canvases: the peak fields behind, the curves and
// bands in front); the readout; the bands as chips with the Add buttons; the band panel with its
// dials; the dynamic bands' gain through the song; the readouts and Output with Match loudness.
// The artifact's 1 2 3 keys are the number keys that pick a band here, its B is X (B is a hold),
// and its Undo, Redo and History are the DAW's. Every change is one named step; a drag, a dial or
// a run of keys or wheel ticks is one step when it ends.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  activeMaster, countText, formatOf, masterOf, meqPreset, MASTER_NAMES, MEQ_HZ, MEQ_MAX_BANDS, MEQ_PRESETS, newBandKind, removeMasterModule, setMasterBypass, setMasterEq, setMasterLink,
  type Edit, type MasterEqBand, type MasterEqLinear, type MasterEqModule, type MeqPresetName, type OutFormat, type Project,
} from "@md/project";
import { PanKnob } from "./PanKnob.tsx";
import { usePaint, useSize } from "./ChorusQuadBody.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { frameFor, useMovable } from "./movable.ts";
import type { MeqReadout } from "./MasterEqWindow.tsx";
import { MEQ_GENRES, MEQ_GENRE_KEYS, meqActivity, meqAfter, meqAutoThr, meqGenreCloud, meqMoves, meqSeries, meqSideToMid, meqTotal, meqTotalPow, type MeqGenre, type MeqLevels } from "./meq.ts";
import { gf, gG, inPlot, meqGeo, meqHit, meqHz, meqNodeLabel, meqReadout, meqSgn, meqSpecTop, meqTime, MEQ_SLOT_COLOURS, MEQ_STRIP, paintMeqN, paintMeqStrip, paintMeqZ, tiltAt, type MeqCloud, type MeqLayer, type MeqPath } from "./meqPaint.ts";

/** A reference spectrum the window can show behind the curve (the artifact's REFS): the genre
 *  average, or a track from the Library's References folder (at most three). */
export interface MeqRefView {
  /** "genre", or the file's fingerprint. */
  readonly id: string;
  readonly kind: "genre" | "file";
  readonly label: string;
  readonly on: boolean;
  /** Its colour's place (the artifact's slot): the genre 0, tracks 1 to 3. */
  readonly slot: number;
  readonly busy: boolean;
  /** Why it could not be analysed, or "". */
  readonly err: string;
  /** "first 5 min" for a longer track, or "". */
  readonly note: string;
  /** A track's analysis for the format heard, null while it is made (the genre's is made here). */
  readonly cloud: MeqLevels | null;
}

/** What the session gives the Master EQ's window besides its module and report (view state). */
export interface MeqView {
  readonly refs: readonly MeqRefView[];
  /** The Library's References folder, for "+ Add a track". */
  readonly files: readonly { readonly name: string; readonly fingerprint: string }[];
  readonly genre: MeqGenre;
  /** The head's colour at each analysis band, for the Binaural genre average (null until known). */
  readonly binColour: Float32Array | null;
  /** The stretch of the song the last master render read, in project samples (null before one). */
  readonly span: { readonly start: number; readonly end: number } | null;
  /** Why the last master render failed, or null. */
  readonly failed: string | null;
  /** What became of the last reference asked for, said in the status line, or null. */
  readonly message: string | null;
}

export type MeqRefAction =
  | { readonly k: "toggle"; readonly id: string }
  | { readonly k: "add"; readonly name: string; readonly fingerprint: string }
  /** Version 8: a file chosen from the computer, copied into the References folder, then added. */
  | { readonly k: "import"; readonly file: File }
  | { readonly k: "remove"; readonly id: string }
  | { readonly k: "genre"; readonly genre: MeqGenre };

/** What the window lets you hear besides the EQ: the mix before it, or only what it changes. */
export type MeqHear = "original" | "changed";

interface Props {
  readonly project: Project;
  readonly mod: MasterEqModule;
  readonly report: MeqReadout | null;
  readonly masterState: "none" | "hatched" | "progress" | "solid";
  /** The format switch, which this window covers on the master strip. */
  readonly formats?: ReactNode;
  readonly playing: boolean;
  readonly playhead: number;
  onTogglePlay?(): void;
  onSeek?(at: number): void;
  readonly view: MeqView | null;
  onRef?(a: MeqRefAction): void;
  onAudition?(mode: MeqHear | null): void;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  /** Play a change's project while it lasts (null ends it); the step is kept when it ends. */
  onPreview(p: Project | null): void;
  onClose(): void;
}

type Kind = MasterEqBand["kind"];
type Patch = { readonly bands?: readonly MasterEqBand[]; readonly linear?: Partial<MasterEqLinear> };
const TYPES: readonly (readonly [Kind, string])[] = [["peaking", "Bell"], ["lowshelf", "Low shelf"], ["highshelf", "High shelf"], ["highpass", "Low cut"], ["lowpass", "High cut"]];
const TNAME = Object.fromEntries(TYPES) as Record<Kind, string>;
/** Where the Add buttons put a band, and its gain (the artifact's `addDefault`). */
const ADD_AT: Record<Kind, readonly [number, number]> = { peaking: [1000, 3], lowshelf: [120, 2], highshelf: [8000, 2], highpass: [30, 0], lowpass: [18000, 0] };
const FN: Record<OutFormat, string> = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" };
const isCut = (k: Kind) => k === "highpass" || k === "lowpass";
const qOf = (k: Kind) => (k === "peaking" ? 1 : 0.71);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const NO_BANDS: readonly MasterEqBand[] = [];

/** The window's display settings and which path new bands act on: view state, kept while the
 *  page is open, never undone (the artifact's S.tilt, S.gr, S.span and S.edit). */
const LOOK: { tilt: number; gr: number; span: number; edit: "b" | "m" | "s" } = { tilt: 3, gr: 12, span: 60, edit: "b" };

const CLOUDS = new WeakMap<object, MeqCloud>();
/** An analysis with its Left/Right levels (the artifact's `withTot`), made once. */
function withT(c: MeqLevels): MeqCloud {
  let v = CLOUDS.get(c);
  if (!v) {
    v = { frames: c.frames, m: c.m, s: c.s, t: meqTotal(c) };
    CLOUDS.set(c, v);
  }
  return v;
}
const POWS = new WeakMap<object, number>();
const powOf = (c: MeqLevels, rate: number) => {
  let v = POWS.get(c);
  if (v === undefined) {
    v = meqTotalPow(c, rate);
    POWS.set(c, v);
  }
  return v;
};

/** What Tab reaches in the window: it goes round inside it, as the window covers the page. */
const FOCUSABLE = "button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])";
const focusables = (root: HTMLElement | null): HTMLElement[] => (root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0) : []);

const lufs = (v: number) => (Number.isFinite(v) && v > -199 ? `${v.toFixed(1)} LUFS` : "—");
const names = (list: readonly string[]) => list.map((n) => `the ${n}`).join(list.length > 2 ? ", " : " and ");

/** A band in words, for its chip and the graph (screen readers). */
function bandWords(b: MasterEqBand, i: number, ms: boolean, mono: boolean): string {
  const on = mono
    ? b.acts === "side" ? ", on Side: idle in Mono" : b.acts === "mid" ? ", on Mid" : ""
    : ms ? `, on ${b.acts === "both" ? "Mid and Side" : b.acts === "mid" ? "Mid" : "Side"}` : b.acts !== "both" ? `, on ${b.acts === "mid" ? "Mid" : "Side"}: idle in Left/Right` : "";
  const d = meqMoves(b) ? b.dynamic : null;
  return `Band ${meqNodeLabel(b, i, ms)}: ${TNAME[b.kind]} at ${meqHz(b.freq)}${isCut(b.kind) ? `, ${b.slope ?? 24} dB per octave` : `, ${meqSgn(b.gainDb, 1)} dB, Q ${b.q.toFixed(2)}`}${d ? `, dynamic: moves ${meqSgn(d.rangeDb, 1)} dB while ${d.dir} than ${meqSgn(d.thresholdDb, 0)} dB` : ""}${on}${b.on ? "" : ", off"}`;
}

export function MeqWindow(p: Props) {
  const P = useRef(p);
  P.current = p;
  const mod = p.mod;
  const L0 = mod.linear!;
  const project = p.project;
  const rate = project.rate;
  const fmt = formatOf(project);
  const mono = fmt === "mono";
  const fMax = Math.min(MEQ_HZ[1], rate / 2);
  const box = useRef<HTMLDivElement>(null);
  const [frame] = useState(() => frameFor("big"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  // It follows a smaller browser back into the page, as the other big windows do (it is never
  // wider or taller than the page less 8 px each side).
  useEffect(() => {
    const follow = () => {
      const el = box.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      mv.setPos((q) => {
        const x = Math.max(8, Math.min(q.x, window.innerWidth - 8 - r.width));
        const y = Math.max(8, Math.min(q.y, window.innerHeight - 8 - r.height));
        return x === q.x && y === q.y ? q : { x, y };
      });
    };
    window.addEventListener("resize", follow);
    return () => window.removeEventListener("resize", follow);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what is shown: the module, or a change still being made ----
  const [draft, setDraft] = useState<Patch | null>(null);
  const shown = draft?.bands ?? mod.bands;
  const L: MasterEqLinear = draft?.linear ? { ...L0, ...draft.linear } : L0;
  const ms = !mono && L.proc === "ms";
  const [sel, setSel] = useState<number | null>(null);
  const [edit, setEditState] = useState(LOOK.edit);
  const [tilt, setTiltState] = useState(LOOK.tilt);
  const [gr, setGrState] = useState(LOOK.gr);
  const [span, setSpanState] = useState(LOOK.span);
  const setEdit = (v: "b" | "m" | "s") => setEditState((LOOK.edit = v));
  const setTilt = (v: number) => setTiltState((LOOK.tilt = v));
  const setGr = (v: number) => setGrState((LOOK.gr = v));
  const setSpan = (v: number) => setSpanState((LOOK.span = v));
  const ed = mono ? "b" : edit;
  const path: MeqPath = ms ? (ed === "s" ? "s" : ed === "m" ? "m" : "ms") : "t";
  const selOk = sel !== null && sel < shown.length ? sel : null;
  const sb = selOk !== null ? shown[selOk] : undefined;
  const hasEq = !mod.bypass && shown.some((n) => n.on) && L.amount > 0;

  // ---- one step per change; a run of keys, wheel ticks or Amount moves is kept when it ends ----
  const show = (patch: Patch) => {
    setDraft(patch);
    const r = setMasterEq(P.current.project, P.current.mod.id, patch);
    if (r.ok) P.current.onPreview(r.project);
  };
  const keep = (what: string, patch: Patch) => {
    setDraft(null);
    const pp = P.current;
    return pp.onEdit(`Master EQ · ${what}`, (q) => setMasterEq(q, pp.mod.id, patch));
  };
  const pend = useRef<{ what: string; patch: Patch; t: number } | null>(null);
  const flush = () => {
    const x = pend.current;
    if (!x) return;
    pend.current = null;
    window.clearTimeout(x.t);
    P.current.onPreview(null);
    keep(x.what, x.patch);
  };
  const later = (what: string, patch: Patch) => {
    if (pend.current && pend.current.what !== what) flush();
    if (pend.current) window.clearTimeout(pend.current.t);
    show(patch);
    pend.current = { what, patch, t: window.setTimeout(flush, 400) };
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  const commit = (what: string, patch: Patch) => {
    flush();
    return keep(what, patch);
  };
  const setBands = (what: string, next: readonly MasterEqBand[]) => commit(what, { bands: next });
  const setBand = (i: number, nb: MasterEqBand, what: string) => {
    const next = shown.slice();
    next[i] = nb;
    setBands(what, next);
  };
  const remove = (i: number) => {
    setBands("remove band", shown.filter((_, k) => k !== i));
    setSel((s) => (s === null || s === i ? null : s > i ? s - 1 : s));
  };
  const add = (n: MasterEqBand) => {
    if (shown.length >= MEQ_MAX_BANDS) {
      p.onEdit(`Master EQ · add ${TNAME[n.kind]}`, () => ({ ok: false, reason: `The Master EQ holds at most ${MEQ_MAX_BANDS} bands.` }));
      return;
    }
    setBands(`add ${TNAME[n.kind]}`, [...shown, n]);
    setSel(shown.length);
  };
  /** A new band (the artifact's `mkNode`): it acts on the path being edited, Mid in Mono. */
  const newBand = (kind: Kind, freq: number, gainDb: number): MasterEqBand => {
    const acts = ms ? (ed === "m" ? "mid" : ed === "s" ? "side" : "both") : "both";
    return { kind, freq, gainDb, q: qOf(kind), on: true, acts, dynamic: null, ...(isCut(kind) ? { slope: 24 as const } : {}) };
  };
  const addDefault = (kind: Kind) => {
    const [f, g] = ADD_AT[kind];
    add(newBand(kind, Math.min(f, fMax), g));
  };
  const toggleLink = () => {
    flush();
    const linked = !masterOf(P.current.project).modules.find((x) => x.id === mod.id)?.formats;
    p.onEdit(`Master EQ · Link ${linked ? "off" : "on"}`, (q) => setMasterLink(q, mod.id, !linked));
  };

  // ---- the analysis: the mix before the EQ (the master render's report), and after it ----
  const an = p.report?.analysis ?? null;
  const before = useMemo(() => (an ? withT(an) : null), [an]);
  const after = useMemo(() => (an && before ? (hasEq ? withT(meqAfter(an, shown, L, mono)) : before) : null), [an, before, hasEq, shown, L, mono]);
  const series = useMemo(() => (an ? meqSeries(an, mod.bypass ? NO_BANDS : shown, L, mono) : []), [an, shown, L, mono, mod.bypass]);
  const sides = useMemo(() => (mono || !before || !after ? null : ([meqSideToMid(before, rate), meqSideToMid(after, rate)] as const)), [mono, before, after, rate]);

  // ---- references (the artifact's layers) ----
  const view = p.view;
  const genre = view?.genre ?? "pop";
  const binCol = view?.binColour ?? null;
  const genreCloud = useMemo(() => (fmt === "binaural" && !binCol ? null : withT(meqGenreCloud(genre, fmt, binCol))), [genre, fmt, binCol]);
  const layers = useMemo(() => {
    const out: MeqLayer[] = [];
    for (const r of view?.refs ?? []) {
      const c = r.kind === "genre" ? genreCloud : r.cloud ? withT(r.cloud) : null;
      if (!r.on || !c) continue;
      out.push({ id: `ref:${r.id}`, cloud: c, off: before ? powOf(before, rate) - powOf(c, rate) : 0, col: MEQ_SLOT_COLOURS[r.slot % 6]!, a: 0.66, label: r.kind === "genre" ? `${MEQ_GENRES[genre].name} average` : r.label, kind: "ref" });
    }
    if (before && after) {
      if (hasEq) out.push({ id: "before", cloud: before, off: 0, col: "--md-text-2", a: 0, label: "Mix before", kind: "before" });
      out.push({ id: "after", cloud: after, off: 0, col: "--md-text", a: 0.72, label: hasEq ? "Mix after EQ" : "Mix", kind: "after" });
    }
    return out;
  }, [view?.refs, genreCloud, before, after, hasEq, genre, rate]);

  // ---- the graph ----
  const gwrap = useRef<HTMLDivElement>(null);
  const zc = useRef<HTMLCanvasElement>(null);
  const nc = useRef<HTMLCanvasElement>(null);
  const size = useSize(gwrap);
  const top = useMemo(() => meqSpecTop(before, path, tilt, span), [before, path, tilt, span]);
  const G = meqGeo(size.w, size.h, top, tilt, gr, span);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ k: "node" | "range" | "thr"; i: number; x0: number; y0: number; base: readonly MasterEqBand[]; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const active = sb && meqMoves(sb) && an ? Math.round(meqActivity(an, sb, ms) * 100) : null;
  usePaint(zc, (ps) => paintMeqZ(ps, { G, layers, path }), [size.w, size.h, layers, path, top, tilt, gr, span]);
  usePaint(nc, (ps) => paintMeqN(ps, { G, bands: shown, sel: selOk, path, ms, mono, hover: hover && inPlot(G, hover.x, hover.y) ? hover : null, dragging, active }), [size.w, size.h, shown, selOk, path, ms, mono, hover, dragging, active, top, tilt, gr, span]);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = nc.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  /** Where a drag puts its band (the artifact's pointermove): a band's frequency and gain (⇧ to
   *  half a decibel), a dynamic band's range handle, or its threshold tick. */
  const dragged = (x: number, y: number, shift: boolean): readonly MasterEqBand[] => {
    const d = drag.current!;
    const n = d.base[d.i]!;
    let nb: MasterEqBand = n;
    if (d.k === "node") {
      const f = clamp(Math.round(gf(G, clamp(x, G.L, G.L + G.pw))), MEQ_HZ[0], fMax);
      let g = n.gainDb;
      if (!isCut(n.kind)) {
        g = clamp(Math.round(gG(G, y) * 10) / 10, -gr, gr);
        if (shift) g = Math.round(g * 2) / 2;
      }
      nb = { ...n, freq: f, gainDb: g };
    } else if (d.k === "range" && n.dynamic) nb = { ...n, dynamic: { ...n.dynamic, rangeDb: clamp(Math.round((gG(G, y) - n.gainDb) * 10) / 10, -18, 18) } };
    else if (d.k === "thr" && n.dynamic) nb = { ...n, dynamic: { ...n.dynamic, thresholdDb: clamp(Math.round(G.top - ((y - G.T) / G.ph) * G.span - tiltAt(G.tilt, n.freq)), -100, 0) } };
    const next = d.base.slice();
    next[d.i] = nb;
    return next;
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    e.currentTarget.focus({ preventScroll: true });
    const h = meqHit(G, shown, selOk, x, y);
    if (h) {
      flush();
      setSel(h.i);
      drag.current = { k: h.k, i: h.i, x0: x, y0: y, base: shown, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.style.cursor = "grabbing";
      e.preventDefault();
    } else if (inPlot(G, x, y) && selOk !== null) setSel(null);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const d = drag.current;
    if (d) {
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 2) return;
      if (!d.moved) setDragging(true);
      d.moved = true;
      show({ bands: dragged(x, y, e.shiftKey) });
      return;
    }
    setHover({ x, y });
    const h = meqHit(G, shown, selOk, x, y);
    e.currentTarget.style.cursor = h ? (h.k === "node" ? "grab" : "ns-resize") : "crosshair";
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const next = d.moved ? dragged(...at(e), e.shiftKey) : null;
    drag.current = null;
    setDragging(false);
    e.currentTarget.style.cursor = "crosshair";
    if (!next) return;
    p.onPreview(null);
    keep(d.k === "node" ? "band" : d.k === "range" ? "range" : "threshold", { bands: next });
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const h = meqHit(G, shown, selOk, x, y);
    if (h) {
      // Double-click a band to reset it: flat, at its shape's width, a dynamic band's range −6 dB.
      if (h.k !== "node") return;
      const n = shown[h.i]!;
      setBand(h.i, { ...n, gainDb: 0, q: qOf(n.kind), dynamic: n.dynamic ? { ...n.dynamic, rangeDb: -6 } : null }, "reset band");
      return;
    }
    if (!inPlot(G, x, y)) return;
    // A new band where the pointer is (the artifact's `addNodeAt`), shaped by where it lands: a low
    // shelf below 100 Hz, a high shelf above 5 kHz, a bell between (owner's notes, 2026-12-10).
    const f = clamp(Math.round(gf(G, x)), MEQ_HZ[0], fMax);
    let g = clamp(Math.round(gG(G, y) * 2) / 2, -gr, gr);
    if (Math.abs(g) < 0.5) g = 3;
    add(newBand(newBandKind(f), f, g));
  };
  const graphKey = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey) return;
    if (selOk === null || !sb) return;
    const n = sb;
    const fine = e.altKey;
    let nb: MasterEqBand | null = null;
    let what = "";
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      nb = { ...n, freq: clamp(Math.round(n.freq * Math.pow(2, ((e.key === "ArrowRight" ? 1 : -1) * (fine ? 0.25 : 1)) / 12)), MEQ_HZ[0], fMax) };
      what = "frequency";
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !isCut(n.kind)) {
      // Within the graph's range, or the band's own gain where that is beyond it.
      const lim = Math.max(gr, Math.abs(n.gainDb));
      nb = { ...n, gainDb: clamp(Math.round((n.gainDb + (e.key === "ArrowUp" ? 1 : -1) * (fine ? 0.1 : 0.5)) * 10) / 10, -lim, lim) };
      what = "gain";
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      remove(selOk);
      return;
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setSel(null);
      return;
    }
    if (!nb) return;
    e.preventDefault();
    e.stopPropagation();
    const next = shown.slice();
    next[selOk] = nb;
    later(what, { bands: next });
  };
  // The wheel over a band changes its width and nothing else (the window never scrolls under it):
  // React's wheel listener is passive, so this one is the browser's own.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => undefined);
  wheelRef.current = (e) => {
    const [x, y] = at(e);
    const h = meqHit(G, shown, selOk, x, y);
    const n = h ? shown[h.i] : undefined;
    if (!h || !n || isCut(n.kind)) return;
    e.preventDefault();
    setSel(h.i);
    const next = shown.slice();
    next[h.i] = { ...n, q: clamp(n.q * Math.exp(-Math.sign(e.deltaY) * (e.altKey ? 0.04 : 0.12)), 0.2, 18) };
    later("width", { bands: next });
  };
  useEffect(() => {
    const el = nc.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const readout = hover && inPlot(G, hover.x, hover.y) ? meqReadout(G, layers, path, hover.x) : null;

  // ---- what you hear: Original or EQ (X), hold B for the original, hold D or latch What
  // changed for only what the EQ changes (view state, never a step) ----
  const [ab, setAb] = useState<"a" | "b">("b");
  const [delta, setDelta] = useState(false);
  const [hold, setHold] = useState<"KeyB" | "KeyD" | null>(null);
  const held = useRef<"KeyB" | "KeyD" | null>(null);
  const press = (code: "KeyB" | "KeyD") => {
    if (held.current) return;
    held.current = code;
    setHold(code);
  };
  const release = (code?: string) => {
    if (!held.current || (code && code !== held.current)) return;
    held.current = null;
    setHold(null);
  };
  const want = hold === "KeyD" || delta ? "d" : hold === "KeyB" || ab === "a" ? "a" : "b";
  // Before the first render there is no difference to play, so the original plays (the artifact).
  const variant = want === "d" && !p.report ? "a" : want;
  const hear: MeqHear | null = variant === "d" ? "changed" : variant === "a" ? "original" : null;
  useEffect(() => {
    P.current.onAudition?.(hear);
  }, [hear]);
  useEffect(() => () => P.current.onAudition?.(null), []);
  const after2 = activeMaster(project).filter((m) => m.kind === "comp" || m.kind === "maximizer").map((m) => MASTER_NAMES[m.kind]);
  const heard = mod.bypass && !after2.length
    ? "The EQ is bypassed"
    : after2.length
      ? variant === "d" ? "Hearing only what the master changes" : variant === "a" ? "Hearing the original, before the master" : mod.bypass ? `The EQ is bypassed: hearing ${names(after2)}` : `Hearing the EQ${L.match ? ", loudness matched" : ""}, then ${names(after2)}`
      : variant === "d" ? "Hearing only what the EQ changes" : variant === "a" ? "Hearing the original, no EQ" : hasEq ? `Hearing the EQ${L.match ? ", loudness matched" : ""}` : "EQ is flat";

  // ---- the window's keys ----
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        setAb((v) => (v === "a" ? "b" : "a"));
        setDelta(false);
      }
    } else if ((e.code === "KeyB" || e.code === "KeyD") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) press(e.code);
    } else if (e.code === "KeyL" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toggleLink();
    } else if (e.key === "Delete" && selOk !== null && !el.closest("button, select, input")) {
      e.preventDefault();
      e.stopPropagation();
      remove(selOk);
    }
  };
  useEffect(() => {
    const dlg = box.current;
    if (!dlg) return;
    const on = (e: KeyboardEvent) => keyRef.current(e);
    const upKey = (e: KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      release(e.code);
    };
    const lost = () => release();
    const hidden = () => document.hidden && lost();
    dlg.addEventListener("keydown", on);
    window.addEventListener("keyup", upKey, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      dlg.removeEventListener("keydown", on);
      window.removeEventListener("keyup", upKey, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // While the window is open the number keys pick its bands (owner's notes, 2026-12-10), except
  // while typing in a field.
  const pick = useRef<(n: number) => void>(() => undefined);
  pick.current = (n) => {
    const count = shown.length;
    if (n > count) {
      p.onEdit(`Master EQ band ${n}`, () => ({ ok: false, reason: count ? `The Master EQ has ${countText(count, "band", "bands")}: there is no band ${n}.` : "The Master EQ has no bands yet: double-click the graph or use Add to add one." }));
      return;
    }
    setSel(n - 1);
    nc.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (!d) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest(TYPING)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pick.current(Number(d[1]) || 10);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  // A segment pressed with the pointer hands the focus to the window, as the artifact lets go of
  // it, so Space plays and the window's keys work at once; from the keyboard it stays put.
  const release0 = (e: { detail: number }) => {
    if (e.detail > 0) box.current?.focus({ preventScroll: true });
  };

  // ---- time: the stretch the master render read ----
  const sp = view?.span ?? null;
  const dur = sp ? (sp.end - sp.start) / rate : 0;
  const pos = sp ? clamp((p.playhead - sp.start) / rate, 0, dur) : p.playhead / rate;
  const seek = (sec: number) => {
    if (!sp || dur <= 0) return;
    p.onSeek?.(sp.start + Math.round(clamp(sec, 0, dur) * rate));
  };
  const sc = useRef<HTMLCanvasElement>(null);
  const ssize = useSize(sc);
  usePaint(sc, (ps) => paintMeqStrip(ps, { bands: mod.bypass ? NO_BANDS : shown, series, path, dur, pos: sp ? pos : null }), [ssize.w, ssize.h, shown, series, path, dur, pos, sp, mod.bypass]);

  // ---- status ----
  const busy = p.masterState === "progress" || p.masterState === "hatched";
  const refsBusy = view?.refs.some((r) => r.busy) ?? false;
  const [status, st] = view?.failed
    ? [view.failed, "err"]
    : view?.message
      ? [view.message, "err"]
      : busy ? ["Rendering…", "busy"] : refsBusy ? ["Analysing references…", "busy"] : mod.bypass ? ["Bypassed", "ok"] : ["Ready", "ok"];

  // ---- notes ----
  const linked = !masterOf(project).modules.find((x) => x.id === mod.id)?.formats;
  const binSet = (() => {
    const m0 = masterOf(project).modules.find((x) => x.id === mod.id);
    const b = m0?.formats ? m0.formats.binaural : m0;
    return b && b.kind === "meq" ? b : null;
  })();
  const warnMs = !!binSet?.linear && binSet.linear.proc === "ms" && binSet.bands.some((n) => n.on && n.acts !== "both");
  const idle = !ms && !mono ? shown.filter((n) => n.on && n.acts !== "both").length : 0;

  // ---- presets ----
  const preset = (k: MeqPresetName) => {
    const name = MEQ_PRESETS.find(([x]) => x === k)![1];
    if (k === "fix" && !an) {
      p.onEdit(`Master EQ · preset ${name}`, () => ({ ok: false, reason: `${name} sets its dynamic band from the mix, so it waits for the first render of the master.` }));
      return;
    }
    const pr = meqPreset(k, an ? meqAutoThr(an, 3300, 0.55) : -30);
    commit(`preset ${name}`, { bands: pr.bands, linear: pr.linear });
    setSel(null);
    setEdit(pr.linear.proc === "ms" && k === "wide" ? "s" : "b");
  };

  // ---- the band panel ----
  const setPatch = (patch: Partial<MasterEqBand>, what: string) => {
    if (selOk === null || !sb) return;
    setBand(selOk, { ...sb, ...patch }, what);
  };
  const knobPreview = (patch: ((n: MasterEqBand) => MasterEqBand) | null) => {
    if (selOk === null || !sb) return;
    if (!patch) {
      setDraft(null);
      p.onPreview(null);
      return;
    }
    const next = mod.bands.slice();
    next[selOk] = patch(mod.bands[selOk] ?? sb);
    show({ bands: next });
  };
  const setType = (k: Kind) => {
    if (selOk === null || !sb || k === sb.kind) return;
    let nb: MasterEqBand;
    if (isCut(k)) {
      let f = sb.freq;
      if (k === "highpass" && f > 400) f = 40;
      if (k === "lowpass" && f < 2000) f = 16_000;
      nb = { ...sb, kind: k, freq: Math.min(f, fMax), gainDb: 0, dynamic: null, slope: sb.slope ?? 24 };
    } else {
      const { slope: _s, ...rest } = sb;
      void _s;
      nb = { ...rest, kind: k, q: sb.q || 1 };
    }
    setBand(selOk, nb, "type");
  };
  const dyn = !!sb && meqMoves(sb);
  const thrFromMix = (n: MasterEqBand) => (an ? clamp(meqAutoThr(an, n.freq, 0.55), -100, 0) : -30);

  // ---- readouts ----
  const r = p.report;
  // The artifact lowers its playback when the rendered peak, after Match and Output, passes 0.97;
  // nothing lowers the master's here, so the tile says it can clip, unless the Maximizer follows.
  const hot = !!r && r.outPeak * 10 ** (((L.match ? r.matchDb : 0) + L.outDb) / 20) > 0.97 && !activeMaster(project).some((m) => m.kind === "maximizer");
  const tiles: (readonly [string, string, string, boolean])[] = [
    ["Loudness", r ? lufs(r.inLufs) : "…", r && hasEq ? `With EQ ${lufs(r.outLufs)}. ${L.match ? `Output matched by ${meqSgn(r.matchDb, 1)} dB.` : "Output not matched."}` : "The mix as bounced.", false],
    mono ? ["Channels", "1", "Mono has no side signal.", false] : ["Side relative to Mid", sides && sides[1] !== null ? `${meqSgn(sides[1], 1)} dB` : "…", sides && sides[0] !== null && hasEq ? `Was ${meqSgn(sides[0], 1)} dB before the EQ.` : "Left and right as bounced.", false],
    ["Peak", r ? `${(20 * Math.log10(r.outPeak + 1e-9)).toFixed(1)} dBFS` : "…", hot ? "After Match and Output it peaks above −0.3 dBFS, so the master can clip." : "Peak of the rendered EQ, before output gain.", hot || (!!r && r.outPeak > 0.99)],
  ];

  // ---- references: "+ Add a track" opens the References folder as a menu; the arrows, Home and
  // End move in it, Esc or a choice brings the focus back to the button ----
  const [menu, setMenu] = useState(false);
  const refs = view?.refs ?? [];
  const menuEl = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const refInput = useRef<HTMLInputElement>(null);
  const closeMenu = (back: boolean) => {
    setMenu(false);
    if (back) addBtn.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!menu) return;
    const el = menuEl.current;
    (el?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)") ?? el)?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const tg = e.target as Node;
      if (menuEl.current?.contains(tg) || addBtn.current?.contains(tg)) return;
      setMenu(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [menu]);
  // The menu stays inside the window: on a narrow one it moves left as far as it must.
  useLayoutEffect(() => {
    const m = menuEl.current;
    const b = box.current;
    if (!menu || !m || !b) return;
    m.style.left = "0px";
    // Inside the body's own box, its scroll bar left out.
    const body = m.closest<HTMLElement>(".md-wbody") ?? b;
    const mr = m.getBoundingClientRect();
    const inL = body.getBoundingClientRect().left + body.clientLeft;
    const inR = inL + body.clientWidth;
    const over = mr.right - (inR - 4);
    if (over > 0) m.style.left = `${-Math.min(over, Math.max(0, mr.left - (inL + 4)))}px`;
  }, [menu, view?.files.length]);
  const menuKeys = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    }
    const items = [...(menuEl.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const n = items.length;
    const to = e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (!n || to < 0) return;
    e.preventDefault();
    e.stopPropagation();
    items[to]!.focus();
  };

  // ---- the playhead bar: a slider (the artifact's is for the pointer only) ----
  const seekKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (dur <= 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const step = e.altKey ? 1 : 5;
    const k = e.key;
    const to = k === "ArrowLeft" || k === "ArrowDown" ? pos - step : k === "ArrowRight" || k === "ArrowUp" ? pos + step : k === "Home" ? 0 : k === "End" ? dur : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    seek(to);
  };

  const segBtn = (on: boolean, label: ReactNode, onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" aria-pressed={on} onClick={(e) => { onClick(); release0(e); }} {...extra}>{label}</button>
  );
  // Its name says what is selected; how to use it is its description (and the Guide's card).
  const graphName = `Equaliser graph${sb && selOk !== null ? `. Selected: ${bandWords(sb, selOk, ms, mono)}.` : shown.length ? "" : ". No bands yet."}`;
  const howId = useId();

  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin md-big md-mqwin${mod.bypass ? " md-off" : ""}`}
      style={{ left: mv.pos.x, top: mv.pos.y, ["--h" as string]: 32, ["--s" as string]: 74, width: frame.w, height: frame.h ?? undefined, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)" }}
      role="dialog"
      aria-label="Master EQ, Master"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (menu) closeMenu(true);
          else p.onClose();
          return;
        }
        if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const list = focusables(box.current);
          const a = document.activeElement;
          if (list.length && (e.shiftKey ? a === list[0] || a === box.current : a === list[list.length - 1])) {
            e.preventDefault();
            e.stopPropagation();
            list[e.shiftKey ? list.length - 1 : 0]!.focus();
          }
          return;
        }
        const field = (e.target as HTMLElement).closest("button, input, select, textarea") !== null;
        if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window">
        <b>Master EQ</b>
        <span className="md-chip">Master</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-pressed={mod.bypass} aria-label={mod.bypass ? "Bypassed: switch Master EQ back on" : "On: bypass Master EQ"} onClick={() => p.onEdit(`Master EQ · ${mod.bypass ? "on" : "bypass"}`, (q) => setMasterBypass(q, mod.id, !mod.bypass))}>{mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Master EQ" onClick={() => { p.onEdit("Remove · Master EQ · Master", (q) => removeMasterModule(q, mod.id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Master EQ" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        <div className="md-mq">
          <section className="md-pp-card md-mq-bar" aria-label="Transport and format" data-guide="meq-transport">
            <button type="button" className="md-pp-btn md-pp-primary" data-testid="meq-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
            {p.formats}
            <div className="md-pp-seg" role="group" aria-label="Compare" data-guide="meq-compare">
              {segBtn(variant === "a", "Original", () => { setAb("a"); setDelta(false); }, { "aria-keyshortcuts": "X B", "data-testid": "meq-original", title: "The mix before the EQ (X compares; hold B)" })}
              {segBtn(variant === "b", "EQ", () => { setAb("b"); setDelta(false); }, { "aria-keyshortcuts": "X", "data-testid": "meq-eq", title: "The mix through the EQ (X compares)" })}
            </div>
            <button type="button" className="md-pp-btn" aria-pressed={delta} aria-keyshortcuts="D" disabled={!p.report} data-testid="meq-delta" data-guide="meq-delta" title="Hold D, or click to latch: plays only the difference the EQ makes" onClick={(e) => { setDelta(!delta); release0(e); }}>What changed</button>
            <span className="md-mq-heard" data-testid="meq-heard" title={heard}>{heard}</span>
            <span className="md-cq-time md-mq-time" data-testid="meq-time">{sp ? `${meqTime(pos)} / ${meqTime(dur)}` : meqTime(pos)}</span>
            <span className="md-cq-status md-mq-status" role="status" data-s={st} data-testid="meq-status" data-guide="meq-status" title={status}>{status}</span>
            <div
              className="md-st-prog"
              data-testid="meq-prog"
              title="Click or drag to move the playhead; ← → 5 s, ⌥ 1 s, Home and End"
              role="slider"
              tabIndex={dur > 0 ? 0 : -1}
              aria-label="Playhead in the song"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(pos)}
              aria-valuetext={sp ? `${meqTime(pos)} of ${meqTime(dur)}` : "No render yet"}
              aria-disabled={dur > 0 ? undefined : true}
              onKeyDown={seekKey}
              onPointerDown={(e) => {
                if (e.button !== 0 || dur <= 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                const b = e.currentTarget.getBoundingClientRect();
                seek(((e.clientX - b.left) / b.width) * dur);
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId) || dur <= 0) return;
                const b = e.currentTarget.getBoundingClientRect();
                seek(((e.clientX - b.left) / b.width) * dur);
              }}
            >
              <i style={{ width: `${dur > 0 ? (pos / dur) * 100 : 0}%` }} />
            </div>
          </section>

          <section className="md-pp-card md-mq-eqc" aria-label="Equaliser">
            <div className="md-mq-tb">
              <button
                type="button"
                className="md-pp-btn md-pp-sm"
                aria-pressed={linked}
                data-testid="meq-link"
                data-guide="master-link"
                aria-label={linked ? "Link on: one setting for all three formats. Turn Link off for Master EQ" : `Link off: ${fmt} has its own settings. Turn Link on for Master EQ`}
                title={linked ? "Link on: one set of bands drives mono, stereo and binaural (L)" : `Link off: edits change ${fmt} only (L)`}
                aria-keyshortcuts="L"
                onClick={(e) => { toggleLink(); release0(e); }}
              >
                {linked ? "Link" : `Unlinked · ${FN[fmt]}`}
              </button>
              <span className="md-mq-tbg" data-guide="meq-process">
                <span className="md-mq-lab">Process</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Processing">
                  {(["lr", "ms"] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={L.proc === v} disabled={mono} data-testid={`meq-proc-${v}`} onClick={(e) => {
                      release0(e);
                      if (L.proc === v) return;
                      commit(`process ${v === "lr" ? "Left/Right" : "Mid/Side"}`, { linear: { proc: v } });
                      if (v === "lr") setEdit("b");
                    }}>{v === "lr" ? "Left/Right" : "Mid/Side"}</button>
                  ))}
                </div>
              </span>
              {ms && (
                <span className="md-mq-tbg" data-guide="meq-edit">
                  <span className="md-mq-lab">Edit</span>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Which path new bands act on, and which spectrum is shown">
                    {(["b", "m", "s"] as const).map((v) => segBtn(ed === v, v === "b" ? "Both" : v === "m" ? "Mid" : "Side", () => setEdit(v), { key: v, "data-testid": `meq-edit-${v}` }))}
                  </div>
                </span>
              )}
              <select aria-label="Presets" value="" data-testid="meq-preset" data-guide="meq-presets" onChange={(e) => {
                const k = e.currentTarget.value as MeqPresetName | "";
                e.currentTarget.value = "";
                if (k) preset(k);
              }}>
                <option value="">Presets…</option>
                {MEQ_PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <label className="md-mq-amt" data-guide="meq-amount">
                Amount
                <input type="range" min={0} max={200} step={1} value={Math.round(L.amount * 100)} aria-label="Amount of the whole EQ" aria-valuetext={`${Math.round(L.amount * 100)}%`} data-testid="meq-amount" onChange={(e) => later("amount", { linear: { amount: Number(e.currentTarget.value) / 100 } })} />
                <span>{Math.round(L.amount * 100)}%</span>
              </label>
            </div>
            <p className="md-mq-note" data-testid="meq-lkdesc" data-guide="meq-notes">{linked ? "One set of bands drives the mono, stereo and binaural bounces. Each is analysed and rendered on its own." : "Each bounce has its own bands. Turn Link on to share them again."}</p>
            <p className="md-mq-note" data-guide="meq-notes">{mono ? "Mono: one signal, one curve." : L.proc === "ms" ? "Mid/Side: Mid is the centre of the mix, Side is what differs between the ears." : "Left/Right: both channels get the same curve."}</p>
            {warnMs && <p className="md-mq-warn" data-testid="meq-warnms" data-guide="meq-notes">Mid or Side bands also apply to the binaural bounce, where they can shift the image. Keep binaural bands on Both unless you are listening on headphones.</p>}
            {idle > 0 && <p className="md-mq-note" data-testid="meq-idle" data-guide="meq-notes">{idle > 1 ? `${idle} bands target Mid or Side and are idle in Left/Right mode.` : "1 band targets Mid or Side and is idle in Left/Right mode."}</p>}

            <div className="md-mq-refs" role="group" aria-label="Reference spectra" data-guide="meq-refs">
              <span className="md-mq-lab">Shown</span>
              <span className="md-mq-rc md-on" style={{ ["--rc" as string]: "var(--md-text)" }}><span className="md-mq-rt md-static"><i className="md-mq-sw" aria-hidden="true" /><span>Your mix</span></span></span>
              {refs.map((x) => (
                <span key={x.id} className={`md-mq-rc${x.on ? " md-on" : ""}`} style={{ ["--rc" as string]: `var(${MEQ_SLOT_COLOURS[x.slot % 6]!})` }} data-testid={`meq-ref-${x.kind === "genre" ? "genre" : x.label}`}>
                  <button type="button" className="md-mq-rt" aria-pressed={x.on} title="Show or hide this reference" aria-label={`${x.kind === "genre" ? `Genre average, ${MEQ_GENRES[genre].name}` : x.label}${x.busy ? ", analysing" : x.err ? `, unavailable: ${x.err}` : x.note ? `, ${x.note}` : ""}`} onClick={(e) => { p.onRef?.({ k: "toggle", id: x.id }); release0(e); }}>
                    <i className="md-mq-sw" aria-hidden="true" />
                    <span>{x.kind === "genre" ? "Genre" : x.label}</span>
                    {x.busy ? <i className="md-mq-rsub">analysing…</i> : x.err ? <i className="md-mq-rsub md-bad" title={x.err}>unavailable</i> : x.note ? <i className="md-mq-rsub">{x.note}</i> : null}
                  </button>
                  {x.kind === "genre" && (
                    <select className="md-mq-gsel" aria-label="Genre" value={genre} data-testid="meq-genre" onChange={(e) => p.onRef?.({ k: "genre", genre: e.currentTarget.value as MeqGenre })}>
                      {MEQ_GENRE_KEYS.map((k) => <option key={k} value={k}>{MEQ_GENRES[k].name}</option>)}
                    </select>
                  )}
                  {x.kind === "file" && <button type="button" className="md-mq-rx" aria-label={`Remove ${x.label}`} title="Remove" onClick={() => p.onRef?.({ k: "remove", id: x.id })}>×</button>}
                </span>
              ))}
              <span className="md-mq-addw" data-guide="meq-add-ref">
                <button ref={addBtn} type="button" className="md-pp-btn md-pp-sm" aria-haspopup="menu" aria-expanded={menu} disabled={!view} data-testid="meq-add-ref" onClick={() => setMenu(!menu)}>+ Add a track</button>
                {menu && view && (
                  <div ref={menuEl} className="md-menu md-glass md-mq-menu" role="menu" aria-label="Reference tracks" tabIndex={-1} onKeyDown={menuKeys}>
                    <div className="md-menu-head">References folder</div>
                    {view.files.length ? view.files.map((f) => {
                      const has = refs.some((x) => x.id === f.fingerprint);
                      return (
                        <button key={f.fingerprint} type="button" role="menuitem" disabled={has} onClick={() => { closeMenu(true); p.onRef?.({ k: "add", name: f.name, fingerprint: f.fingerprint }); }}>{f.name}{has ? " (shown)" : ""}</button>
                      );
                    }) : <p className="md-mq-menunote">The References folder is empty.</p>}
                    {/* Version 8 (owner's list): add a track from here, not only from the Library. */}
                    <button type="button" role="menuitem" data-testid="meq-ref-choose" aria-description="Copies an audio file from your computer into the Library's References folder and shows it here." onClick={() => refInput.current?.click()}>Choose a file…</button>
                  </div>
                )}
                <input ref={refInput} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a,.ogg" hidden aria-label="Choose a reference track from your computer" data-testid="meq-ref-file" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) { closeMenu(true); p.onRef?.({ k: "import", file: f }); } }} />
              </span>
            </div>

            <div className="md-mq-gopt" data-guide="meq-display">
              <span className="md-mq-tbg">
                <span className="md-mq-lab">Tilt</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Tilt of the spectrum display, dB per octave" title="Tilts the display only. 3 dB/oct is the slope of pink noise, so material with equal energy per octave reads as a flat line.">
                  {[0, 3, 4.5].map((v) => segBtn(tilt === v, v === 4.5 ? "4.5 dB/oct" : String(v), () => setTilt(v), { key: v }))}
                </div>
              </span>
              <span className="md-mq-tbg">
                <span className="md-mq-lab">Gain</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Gain range of the graph">
                  {[6, 12, 18].map((v) => segBtn(gr === v, `±${v}`, () => setGr(v), { key: v }))}
                </div>
              </span>
              <span className="md-mq-tbg">
                <span className="md-mq-lab">Level span</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Level span of the spectrum display">
                  {[40, 60, 90].map((v) => segBtn(span === v, v === 90 ? "90 dB" : String(v), () => setSpan(v), { key: v }))}
                </div>
              </span>
            </div>
            <div className="md-mq-gwrap" ref={gwrap} data-guide="meq-graph">
              <canvas ref={zc} aria-hidden="true" />
              <span id={howId} hidden>Double-click to add a band, drag a band to move it, scroll over a band to change its width. Arrow keys move the selected band, ⌥ finer, Delete removes it.</span>
              <canvas
                ref={nc}
                tabIndex={0}
                role="application"
                aria-label={graphName}
                aria-describedby={howId}
                data-testid="meq-graph"
                data-keys="alt-shift-arrows"
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onPointerLeave={() => setHover(null)}
                onDoubleClick={dbl}
                onKeyDown={graphKey}
              />
            </div>
            <p className="md-mq-ro" data-testid="meq-readout" data-guide="meq-readout">
              {readout ? (
                <><b>{readout.hz}</b>{" · "}{readout.parts.length ? readout.parts.map((x, i) => <span key={i}>{i ? " · " : ""}<b>{x.label}</b> {x.db} dB ±{x.spread}</span>) : "no data yet"}</>
              ) : "Hover the graph to read a band. Double-click to add one."}
            </p>
            <p className="md-mq-note" data-guide="meq-notes">The soft bands show where each signal's peaks sit across the song, quiet moments left out. A thin, strong band means the level is consistent, a wide faint one means it moves around. References are matched to the mix's overall loudness in each format. Genre averages are illustrative curves, not measurements.</p>

            <div className="md-mq-nodes">
              <span className="md-mq-chips" role="group" aria-label="Bands" data-guide="meq-bands">
                <span className="md-mq-lab">Bands</span>
                {shown.map((n, i) => (
                  <button key={i} type="button" className={`md-mq-chip${i === selOk ? " md-sel" : ""}${n.on ? "" : " md-offc"}`} aria-pressed={i === selOk} aria-label={bandWords(n, i, ms, mono)} data-testid={`meq-chip-${i + 1}`} onClick={() => setSel(i)}>
                    {meqNodeLabel(n, i, ms)} {TNAME[n.kind]} {meqHz(n.freq)}{isCut(n.kind) ? "" : ` ${meqSgn(n.gainDb, 1)}${meqMoves(n) ? " ⇅" : ""}`}
                  </button>
                ))}
                {!shown.length && <span className="md-mq-note">none yet</span>}
              </span>
              <span className="md-mq-chips" role="group" aria-label="Add a band" data-guide="meq-add">
                <span className="md-mq-lab md-sp">Add</span>
                {TYPES.map(([k, l]) => <button key={k} type="button" className="md-pp-btn md-pp-sm" data-testid={`meq-add-${k}`} onClick={() => addDefault(k)}>{l}</button>)}
              </span>
            </div>

            <div className="md-mq-np" aria-label="Selected band" role="group" data-guide="meq-panel">
              {!sb || selOk === null ? (
                <div className="md-mq-npe"><b>No band selected.</b> Double-click the graph to add a band, or use the buttons above. Scroll over a band to change its width, drag the dashed handle of a dynamic band to set how far it moves.</div>
              ) : (
                <>
                  <div className="md-mq-nprow">
                    <label className="md-mq-fld">Type
                      <select value={sb.kind} data-testid="meq-type" onChange={(e) => setType(e.currentTarget.value as Kind)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                    </label>
                    {(ms || mono) && (
                      <label className="md-mq-fld">Acts on
                        <select value={sb.acts} data-testid="meq-acts" onChange={(e) => { const v = e.currentTarget.value as MasterEqBand["acts"]; setPatch({ acts: v }, `acts on ${v === "both" ? (mono ? "the signal" : "Both") : v === "mid" ? "Mid" : "Side"}`); }}>
                          <option value="both">{mono ? "The signal" : "Both (Mid and Side)"}</option>
                          <option value="mid">Mid</option>
                          {(!mono || sb.acts === "side") && <option value="side" disabled={mono}>{mono ? "Side (idle in Mono)" : "Side"}</option>}
                        </select>
                      </label>
                    )}
                    {isCut(sb.kind) && (
                      <label className="md-mq-fld">Slope
                        <select value={sb.slope ?? 24} data-testid="meq-slope" onChange={(e) => { const v = Number(e.currentTarget.value) as 12 | 24 | 48; setPatch({ slope: v }, `slope ${v} dB/oct`); }}>
                          {[12, 24, 48].map((v) => <option key={v} value={v}>{v} dB/oct</option>)}
                        </select>
                      </label>
                    )}
                    <button type="button" className="md-pp-btn md-pp-sm" aria-pressed={sb.on} aria-label={sb.on ? "Band on: switch it off" : "Band off: switch it on"} data-testid="meq-on" onClick={() => setPatch({ on: !sb.on }, sb.on ? "band off" : "band on")}>{sb.on ? "On" : "Off"}</button>
                    <button type="button" className="md-pp-btn md-pp-sm" data-testid="meq-delete" onClick={() => remove(selOk)}>Delete</button>
                  </div>
                  <div className="md-mq-knobs" key={`k${selOk}`}>
                    <PanKnob label="Frequency" value={sb.freq} min={MEQ_HZ[0]} max={fMax} log def={1000} fmt={meqHz} testId="meq-k-freq"
                      onPreview={(v) => knobPreview(v === null ? null : (n) => ({ ...n, freq: Math.round(v) }))}
                      onCommit={(v) => setPatch({ freq: Math.round(v) }, "frequency")} />
                    {!isCut(sb.kind) && (
                      <PanKnob label={dyn ? "Gain (idle)" : "Gain"} value={sb.gainDb} min={-18} max={18} step={0.1} bi def={0} fmt={(v) => `${meqSgn(v, 1)} dB`} testId="meq-k-gain"
                        onPreview={(v) => knobPreview(v === null ? null : (n) => ({ ...n, gainDb: v }))}
                        onCommit={(v) => setPatch({ gainDb: v }, "gain")} />
                    )}
                    {!isCut(sb.kind) && (
                      <PanKnob label="Q" value={sb.q} min={0.2} max={18} log def={qOf(sb.kind)} fmt={(v) => v.toFixed(2)} testId="meq-k-q"
                        onPreview={(v) => knobPreview(v === null ? null : (n) => ({ ...n, q: Number(v.toFixed(2)) }))}
                        onCommit={(v) => setPatch({ q: Number(v.toFixed(2)) }, "Q")} />
                    )}
                  </div>
                  {!isCut(sb.kind) && (
                    <div className="md-mq-dyn">
                      <div className="md-mq-lab">Behaviour</div>
                      <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Behaviour">
                        {segBtn(!dyn, "Static", () => dyn && setPatch({ dynamic: null }, "static"), { "data-testid": "meq-static" })}
                        {segBtn(dyn, "Dynamic", () => !dyn && setPatch({ dynamic: { dir: "louder", thresholdDb: thrFromMix(sb), rangeDb: -6 } }, "dynamic"), { "data-testid": "meq-dynamic" })}
                      </div>
                      {dyn && (
                        <>
                          <div className="md-mq-lab">Active when the band is</div>
                          <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Active when the band is">
                            {(["louder", "quieter"] as const).map((d) => segBtn(sb.dynamic!.dir === d, d === "louder" ? "Louder" : "Quieter", () => sb.dynamic!.dir !== d && setPatch({ dynamic: { ...sb.dynamic!, dir: d } }, d), { key: d, "data-testid": `meq-${d}` }))}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {dyn && (
                    <div className="md-mq-knobs" key={`d${selOk}`}>
                      <PanKnob label="Threshold" value={sb.dynamic!.thresholdDb} min={-100} max={0} step={1} def={-30} fmt={(v) => `${meqSgn(v, 0)} dB`} testId="meq-k-thr"
                        onPreview={(v) => knobPreview(v === null ? null : (n) => (n.dynamic ? { ...n, dynamic: { ...n.dynamic, thresholdDb: v } } : n))}
                        onCommit={(v) => sb.dynamic && setPatch({ dynamic: { ...sb.dynamic, thresholdDb: v } }, "threshold")} />
                      <PanKnob label="Range" value={sb.dynamic!.rangeDb} min={-18} max={18} step={0.1} bi def={-6} fmt={(v) => `${meqSgn(v, 1)} dB`} testId="meq-k-range"
                        onPreview={(v) => knobPreview(v === null ? null : (n) => (n.dynamic ? { ...n, dynamic: { ...n.dynamic, rangeDb: v } } : n))}
                        onCommit={(v) => sb.dynamic && setPatch({ dynamic: { ...sb.dynamic, rangeDb: v } }, "range")} />
                      <div className="md-mq-dyninfo">
                        <div>Gain moves from <b>idle</b> to <b>idle + range</b> as the band crosses the threshold.</div>
                        <div className="md-mq-act" data-testid="meq-active">{active === null ? "Active … of the song: it shows when the master has rendered." : `Active ${active}% of the song in ${FN[fmt].toLowerCase()}.`}</div>
                        <button type="button" className="md-pp-btn md-pp-sm" data-testid="meq-auto-thr" onClick={() => {
                          if (!an) {
                            p.onEdit("Master EQ · threshold from the mix", () => ({ ok: false, reason: "The threshold is set from the mix's analysis, which comes with the first render of the master." }));
                            return;
                          }
                          setPatch({ dynamic: { ...sb.dynamic!, thresholdDb: thrFromMix(sb) } }, "threshold from the mix");
                        }}>Set threshold from this mix</button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="md-mq-strip" data-guide="meq-strip">
              <canvas
                ref={sc}
                role="img"
                aria-label={`Gain of the dynamic bands over the song${series.some((x, i) => x && shown[i]?.on) ? "" : ": none yet"}. Click to move the playhead.`}
                data-testid="meq-strip"
                onPointerDown={(e) => {
                  const b = e.currentTarget.getBoundingClientRect();
                  const t = (e.clientX - b.left - MEQ_STRIP.L) / (b.width - MEQ_STRIP.L - MEQ_STRIP.R);
                  if (t >= 0 && t <= 1) seek(t * dur);
                }}
              />
            </div>
            <div className="md-mq-bottom">
              <div className="md-mq-tiles" role="group" aria-label="Readouts" data-testid="meq-tiles" data-guide="meq-tiles">
                {tiles.map(([a, b, c, w]) => (
                  <div key={a} className="md-mq-tile"><span className="md-mq-tl">{a}</span><span className="md-mq-tv">{b}</span><span className={`md-mq-ts${w ? " md-warn" : ""}`}>{c}</span></div>
                ))}
              </div>
              <div className="md-mq-outbox" data-guide="meq-output">
                <PanKnob label="Output" value={L0.outDb} min={-12} max={12} step={0.1} bi def={0} fmt={(v) => `${meqSgn(v, 1)} dB`} testId="meq-k-out"
                  onPreview={(v) => (v === null ? (setDraft(null), p.onPreview(null)) : show({ linear: { outDb: v } }))}
                  onCommit={(v) => commit("output", { linear: { outDb: v } })} />
                <label className="md-mq-match" title="Gives the EQ'd mix the loudness of the mix before it, so you compare tone and not level. It is rendered: the bounce keeps it.">
                  <input type="checkbox" checked={L.match} data-testid="meq-match" onChange={(e) => commit(`match loudness ${e.currentTarget.checked ? "on" : "off"}`, { linear: { match: e.currentTarget.checked } })} />
                  Match loudness
                </label>
              </div>
            </div>
          </section>

          <div className="md-cq-help md-mq-help" data-guide="meq-help">
            <span><kbd>Space</kbd> play</span>
            <span><kbd>X</kbd> original or EQ</span>
            <span>Hold <kbd>B</kbd> for the original</span>
            <span>Hold <kbd>D</kbd> to hear what changed</span>
            <span><kbd>L</kbd> link</span>
            <span><kbd>1</kbd>–<kbd>8</kbd> pick a band</span>
            <span><kbd>⌘Z</kbd> undo</span>
            <span>Double-click the graph to add a band</span>
            <span>The EQ is rendered offline at full quality (zero phase). Binaural uses MIT KEMAR measurements (Gardner and Martin, MIT Media Lab, 1994). Binaural needs headphones.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
