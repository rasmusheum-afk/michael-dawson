// The channel EQ's window after the owner's Graph EQ artifact (reference/demos/graph-eq.html;
// owner's notes, 2026-12-10: "All FX should closely match their corresponding artifacts both in
// processing and interface"). Add a point, drag it; everything else appears when a point is
// selected. The toolbar (Presets, A|B, Bypass, Match level, Delta, the graph's range, Options),
// the View and Listen rows and Tighten the low end; the graph with the channel's analyser at the
// playhead, its curves, points, pairs, handles and dynamic ranges, and the Sweep's tab; the
// regions under it that take more room; the chips; the selected point's panel; the readouts; and
// the Sweep. Points are project state (each change one named step); the view, Listen, Solo,
// Bypass and Delta are view state.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  EQ_DYN_DEFAULT, EQ_MAX_BANDS, EQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, EQ_PRESETS, EQ_TIGHT, SWEEP_DEFAULT, autoThreshold, countText, newBandKind, presetPoints, qOfOctaves, setEqBands, sweepPoint,
  setModuleAutoGain, switchEqSetting, tightIndex, type BandDynamic, type EqBand, type EqModule, type EqPlace, type EqSweep,
} from "@md/project";
import type { WinProps } from "./windows.tsx";
import type { EqLevels, EqReadout } from "./Desk.tsx";
import { PresetRow, paintSetup } from "./windows.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { frameFor, useFill } from "./movable.ts";
import { EqPanel, tidy } from "./EqPanel.tsx";
import { EqSweepCard, useSweepFacts } from "./EqSweepCard.tsx";
import {
  BARK, EDGES, MINUS, NAME, PAD, PARTNER, REGIONS, REGION_COLOUR, REGION_TIPS, TYPES, axisMap, barkSpan, chipText, columnsAt, curvePlan, dotDb, dotGain, dotImage, dotRange,
  fLabel, fOfX, fTicks, fmtDb, fmtHz, g1Of, hasGain, imageDb, imagesOf, isCut, isPair, isShelf, layerBadge, niceStep, octavesOfQ, placeOf, planes, pointDb, qOfWidth, regionGradient,
  regionOf, roundHz, rowCurves, rowFreq, rowOfFreq, signOn, smooth, snapFreq, snapGain, specTop, swLabel, tipText, typeName, viewPow, withAlpha, withG1, xOfF,
  type AxisMap, type SnapF, type SnapG,
} from "./geq.ts";

// ---- view settings, kept while the app runs (never part of the project) ----

interface Opts {
  /** The analyser shows the sound after the EQ, before it, or both. */
  readonly an: "pre" | "post" | "both";
  readonly smooth: "3" | "6" | "12";
  readonly snapF: SnapF;
  readonly snapG: SnapG;
  readonly detent: boolean;
}
let OPTS: Opts = { an: "post", smooth: "3", snapF: "off", snapG: "0.5", detent: true };
/** What ⌘C copied, for ⌘V in any EQ window (the artifact's). */
let CLIP: EqBand[] = [];

const RANGES = [6, 12, 18, 36] as const;
const VIEWS: readonly (readonly [EqPlace, string])[] = [["stereo", "All"], ["mid", "Mid"], ["side", "Side"], ["left", "Left"], ["right", "Right"]];
type ListenMode = "mid" | "side" | "left" | "right" | "mono";
const LISTENS: readonly (readonly [ListenMode | null, string, string])[] = [[null, "Output", ""], ["mid", "Mid", "⌥M"], ["side", "Side", "⌥S"], ["left", "Left", "⌥L"], ["right", "Right", "⌥R"], ["mono", "Mono", ""]];
const LISTEN_KEY: Readonly<Record<string, ListenMode>> = { KeyM: "mid", KeyS: "side", KeyL: "left", KeyR: "right" };
const LISTEN_T: Readonly<Record<ListenMode, string>> = {
  mid: "Hearing Mid only, not your output.",
  side: "Hearing Side only, not your output.",
  left: "Hearing the left channel only, not your output.",
  right: "Hearing the right channel only, not your output.",
  mono: "Hearing a mono sum, not your output.",
};
const LISTEN_N: Readonly<Record<ListenMode | "out", string>> = { out: "Output", mid: "Mid", side: "Side", left: "Left", right: "Right", mono: "Mono" };
const VHINT: Readonly<Record<EqPlace, string>> = {
  stereo: "New points affect both channels the same way.",
  mid: "Mid view: a new point is a Mid / Side pair. What Mid gains, Side loses by the same amount, with the same frequency, width and shape.",
  side: "Side view: a new point is a Mid / Side pair. What Side gains, Mid loses by the same amount, with the same frequency, width and shape.",
  left: "Left view: a new point is a Left / Right pair. What Left gains, Right loses by the same amount, with the same frequency, width and shape.",
  right: "Right view: a new point is a Left / Right pair. What Right gains, Left loses by the same amount, with the same frequency, width and shape.",
};
const RSHORT = ["Sub", "Bass", "Lo-mid", "Mid", "Hi-mid", "Pres.", "Brill.", "Air"] as const;
const OTHER: Readonly<Partial<Record<EqPlace, EqPlace>>> = { mid: "side", side: "mid", left: "right", right: "left" };
/** Pixels between the curves' points. */
const NP = 2;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Frequencies to a tenth of a hertz below 1 kHz and to the hertz above; gains to a hundredth. */
const rf = roundHz;
const rg = (g: number) => Math.round(clamp(g, -EQ_MAX_DB, EQ_MAX_DB) * 100) / 100;
const limF = (b: Pick<EqBand, "kind">): [number, number] => (isCut(b) ? [EQ_MIN_HZ, 20_000] : [EQ_MIN_HZ, EQ_MAX_HZ]);
/** A point kept inside its limits. */
function fit(b: EqBand): EqBand {
  const [a, z] = limF(b);
  return { ...b, freq: rf(clamp(b.freq, a, z)), gainDb: rg(b.gainDb), q: Math.round(clamp(b.q, 0.1, 30) * 1000) / 1000 };
}
/** A bell's width in octaves; the other types count as an octave (the artifact's default w). */
const widthOf = (b: EqBand) => (b.kind === "peaking" ? octavesOfQ(b.q) : 1);
const nDots = (b: EqBand) => (isPair(b) ? 2 : 1);

type Hit =
  | { readonly kind: "out" }
  | { readonly kind: "empty" }
  | { readonly kind: "probe" }
  | { readonly kind: "node"; readonly i: number; readonly dot: 0 | 1 }
  | { readonly kind: "handle"; readonly i: number; readonly dot: 0 | 1; readonly side: -1 | 1 }
  | { readonly kind: "marker"; readonly i: number; readonly dot: 0 | 1 }
  | { readonly kind: "line"; readonly f: number; readonly k: EqPlace };

type Drag =
  | { mode: "probe" }
  | { mode: "move"; x0: number; y0: number; ax: number; ay: number; k: number; base: { i: number; f: number; g: number; u: number }[]; prim: number; dot: 0 | 1; moved: boolean; lock: "x" | "y" | null }
  | { mode: "pull"; x0: number; y0: number; moved: boolean; i: number | null; k: EqPlace; dot: 0 | 1 }
  | { mode: "handle"; i: number; dot: 0 | 1; side: -1 | 1; x0: number; y0: number; w0: number; f0: number; moved: boolean }
  | { mode: "marker"; i: number; dot: 0 | 1; x0: number; y0: number; moved: boolean }
  | { mode: "marq"; x0: number; y0: number; x1: number; y1: number; moved: boolean; add: boolean };

type MenuItem = { readonly h: string } | { readonly sep: true } | { readonly l: string; readonly k?: string; readonly chk?: boolean; readonly dis?: boolean; f(): void };

export function EqBody(p: WinProps & { m: EqModule; index: number }) {
  const t = p.track;
  const rate = p.project.rate;
  const host = !!p.host;
  const P = useRef(p);
  P.current = p;

  // ---- the points, and a change being made ----
  const [draft, setDraft] = useState<readonly EqBand[] | null>(null);
  const bands = draft ?? p.m.bands;
  const [sel, setSel] = useState<number[]>([]);
  const [dot, setDot] = useState<0 | 1>(0);
  const selOk = sel.filter((i) => i < bands.length);
  const [view, setView] = useState<EqPlace>("stereo");
  const [range, setRange] = useState<number>(18);
  const [opts, setOptsState] = useState<Opts>(OPTS);
  const setOpts = (o: Partial<Opts>) => setOptsState((q) => (OPTS = { ...q, ...o }));
  const [tips, setTips] = useState(0);
  const tip = (n: number) => setTips((q) => Math.max(q, n));
  const [pop, setPop] = useState<"presets" | "options" | null>(null);
  const [preview, setPreview] = useState<readonly EqBand[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: readonly MenuItem[] } | null>(null);
  const [said, setSaid] = useState("");
  const announce = (s: string) => setSaid((q) => (q === s ? `${s} ` : s));

  const pending = useRef<{ next: readonly EqBand[]; what: string } | null>(null);
  const timer = useRef(0);
  /** A change as one named step, now (a pending one is its own step first). */
  const commit = (next: readonly EqBand[], what: string) => {
    window.clearTimeout(timer.current);
    const q = pending.current;
    pending.current = null;
    const pp = P.current;
    if (q && q.next !== next) pp.onEdit(`EQ ${q.what} · ${pp.track.name}`, (x) => setEqBands(x, pp.track.id, pp.m.id, q.next));
    setDraft(null);
    pp.onPreview(null);
    pp.onEdit(`EQ ${what} · ${pp.track.name}`, (x) => setEqBands(x, pp.track.id, pp.m.id, next));
  };
  /** Heard at once, and one step when the hand rests (350 ms, the artifact's). */
  const soon = (next: readonly EqBand[], what: string) => {
    pending.current = { next, what };
    setDraft(next);
    const pp = P.current;
    const r = setEqBands(pp.project, pp.track.id, pp.m.id, next);
    if (r.ok) pp.onPreview(r.project);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const q = pending.current;
      if (q) commit(q.next, q.what);
    }, 350);
  };
  /** Heard at once while the hand is on it (a drag); `commit` ends it. */
  const preview1 = (next: readonly EqBand[]) => {
    setDraft(next);
    const pp = P.current;
    const r = setEqBands(pp.project, pp.track.id, pp.m.id, next);
    if (r.ok) pp.onPreview(r.project);
  };
  const flush = () => {
    const q = pending.current;
    if (q) commit(q.next, q.what);
  };
  const refuse = (what: string, reason: string) => p.onEdit(`EQ ${what}`, () => ({ ok: false, reason }));
  useEffect(() => () => {
    // Closing the window keeps what was being changed.
    window.clearTimeout(timer.current);
    const q = pending.current;
    if (q) {
      const pp = P.current;
      pp.onEdit(`EQ ${q.what} · ${pp.track.name}`, (x) => setEqBands(x, pp.track.id, pp.m.id, q.next));
      pp.onPreview(null);
    }
  }, []);

  // ---- Solo (view state): the soloed points alone are heard ----
  const soloState = p.eqSolo && p.eqSolo.strip === t.id && p.eqSolo.module === p.m.id ? p.eqSolo.bands : [];
  const solo = soloState.some((i) => i >= bands.length) ? [] : soloState;
  const setSolo = (s: readonly number[]) => p.onEqSolo?.(t.id, p.m.id, s);
  /** The points as heard: muted ones out, and with a Solo only the soloed ones. */
  const heard = useMemo(() => (solo.length ? bands.map((b, i) => (solo.includes(i) ? b : { ...b, on: false })) : bands), [bands, solo.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the axis: a region can take more room (the artifact's lens, opening over 340 ms) ----
  const [lens, setLens] = useState<{ sel: number | null; a: number; b: number; k: number }>({ sel: null, a: 0, b: 0, k: 0 });
  const lensNow = useRef(lens);
  lensNow.current = lens;
  const anim = useRef(0);
  const lensTo = (i: number | null) => {
    cancelAnimationFrame(anim.current);
    const L = lensNow.current;
    const open = i !== null;
    const ta = open ? EDGES[i]! : L.a || 1000;
    const tb = open ? EDGES[i + 1]! : L.b || 2000;
    const from = open && L.k < 0.002 ? { a: ta, b: tb, k: 0 } : { a: L.a || ta, b: L.b || tb, k: L.k };
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setLens(open ? { sel: i, a: ta, b: tb, k: 1 } : { sel: null, a: 0, b: 0, k: 0 });
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const q = clamp((now - t0) / 340, 0, 1);
      const e = q < 0.5 ? 2 * q * q : 1 - (-2 * q + 2) ** 2 / 2;
      const lerp = (x: number, y: number) => x + (y - x) * e;
      if (q < 1) {
        setLens({ sel: i, a: Math.exp(lerp(Math.log(from.a), Math.log(ta))), b: Math.exp(lerp(Math.log(from.b), Math.log(tb))), k: lerp(from.k, open ? 1 : 0) });
        anim.current = requestAnimationFrame(step);
      } else setLens(open ? { sel: i, a: ta, b: tb, k: 1 } : { sel: null, a: 0, b: 0, k: 0 });
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(anim.current), []);
  const ax: AxisMap = useMemo(() => axisMap(lens.k > 0 ? lens : null), [lens.a, lens.b, lens.k]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the graph's size: it fills what the rows leave ----
  const [fill, size] = useFill<HTMLDivElement>({ w: frameFor("big").w - 26, h: 300 }, { w: 420, h: 200 });
  const W = size.w;
  const H = size.h;
  const x0 = PAD.l;
  const x1 = W - PAD.r;
  const y0 = PAD.t;
  const y1 = H - PAD.b;
  const pw = x1 - x0;
  const ph = y1 - y0;
  const X = (f: number) => xOfF(ax, f, x0, pw);
  const F = (x: number) => fOfX(ax, x, x0, pw);
  const Y = (db: number) => y0 + ((range - db) / (2 * range)) * ph;
  const D = (y: number) => range - ((y - y0) / ph) * 2 * range;

  // ---- what the window reads from the session ----
  const spectrum = host ? null : (p.eqSpectrum?.(t.id, p.m.id) ?? null);
  const sweep = p.eqSweep && p.eqSweep.strip === t.id && p.eqSweep.module === p.m.id ? p.eqSweep : null;
  const canSweep = !!p.onEqSweep && !host;
  const [idle, setIdle] = useState<Partial<EqSweep>>({});
  const sw: EqSweep = sweep ?? { strip: t.id, module: p.m.id, ...SWEEP_DEFAULT, mode: "difference", ...idle };
  const facts = useSweepFacts(canSweep ? spectrum : null, heard, rate);
  const setSweep = (patch: Partial<EqSweep>) => (sweep ? p.onEqSweep?.({ ...sw, ...patch }) : setIdle((q) => ({ ...q, ...patch })));
  const turnSweep = (on: boolean, patch: Partial<EqSweep> = {}) => {
    if (!on) {
      setIdle({ freq: sw.freq, widthOct: sw.widthOct, depthDb: sw.depthDb, mode: sw.mode });
      p.onEqSweep?.(null);
      announce("Sweep off");
      return;
    }
    p.onEqSweep?.({ ...sw, ...patch });
    // Turning the sweep on plays (the artifact's).
    if (!p.playing) p.onTogglePlay?.();
    announce(`Sweep on. You hear what a cut at ${fmtHz(patch.freq ?? sw.freq)} would remove.`);
  };
  // The sweep ends when its window closes.
  useEffect(() => () => {
    const pp = P.current;
    if (pp.eqSweep && pp.eqSweep.strip === pp.track.id && pp.eqSweep.module === pp.m.id) pp.onEqSweep?.(null);
  }, []);

  // A dynamic point's movement now, read from its chain while playing.
  const [moved, setMoved] = useState<ReadonlyMap<number, number>>(new Map());
  const dynKey = bands.map((b, i) => (b.dynamic && hasGain(b) ? i : -1)).filter((i) => i >= 0).join();
  useEffect(() => {
    if (!dynKey || !p.playing || !p.eqMoved) {
      setMoved((q) => (q.size ? new Map() : q));
      return;
    }
    const ids = dynKey.split(",").map(Number);
    const id = window.setInterval(() => {
      const pp = P.current;
      setMoved(new Map(ids.map((i) => [i, pp.eqMoved!(pp.track.id, pp.m.id, i)])));
    }, 100);
    return () => window.clearInterval(id);
  }, [dynKey, p.playing, t.id, p.m.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The readouts at the playhead, four times a second.
  const [readout, setReadout] = useState<EqReadout | null>(null);
  useEffect(() => {
    if (!p.eqReadout || host) return;
    const get = () => {
      const pp = P.current;
      const r = pp.eqReadout?.(pp.track.id, pp.m.id) ?? null;
      setReadout((q) => (q === r || (q && r && q.rho === r.rho && q.rho0 === r.rho0 && q.low === r.low && q.side === r.side) ? q : r));
    };
    get();
    const id = window.setInterval(get, 250);
    return () => window.clearInterval(id);
  }, [host, t.id, p.m.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The first selected dynamic point's level over the song at the EQ's input, for its meter,
  // made in the background: while a moved point's is made, the last one it showed stays, so a drag
  // never blanks the meter.
  const dynMemory = useRef(new Map<number, BandDynamic>());
  const dynIdx = selOk.find((i) => !!bands[i]!.dynamic && hasGain(bands[i]!)) ?? -1;
  const dynSel = dynIdx >= 0 ? bands[dynIdx]! : null;
  const lastLevels = useRef<{ i: number; v: EqLevels | null }>({ i: -1, v: null });
  const gotLevels = dynSel && p.eqLevels && !host ? p.eqLevels(t.id, p.m.id, dynSel) : null;
  const levels = gotLevels === "measuring" ? (lastLevels.current.i === dynIdx ? lastLevels.current.v : null) : gotLevels;
  useEffect(() => {
    if (gotLevels !== "measuring") lastLevels.current = { i: dynIdx, v: gotLevels };
  });
  // Every point's level is asked for as the window shows it, so the automatic threshold is at
  // hand when Dynamic or Auto is pressed; so are the presets' dynamic points while their list is
  // open, and the Sweep's dynamic cut.
  if (p.eqLevels && !host) {
    bands.forEach((b, i) => {
      if (hasGain(b)) p.eqLevels!(t.id, p.m.id, { ...b, dynamic: b.dynamic ?? dynMemory.current.get(i) ?? EQ_DYN_DEFAULT });
    });
    if (pop === "presets") for (const pr of EQ_PRESETS) for (const b of presetPoints(pr)) if (b.dynamic) p.eqLevels(t.id, p.m.id, b);
    if (canSweep) p.eqLevels(t.id, p.m.id, sweepPoint(sw, "dynamic"));
  }
  /** A point's automatic threshold: its level's 75th percentile (the artifact's); "measuring"
   *  while its level is being made; null without audio to measure. */
  const autoFor = (b: EqBand): number | null | "measuring" => {
    if (host || !p.eqLevels) return null;
    const lv = p.eqLevels(t.id, p.m.id, { ...b, dynamic: b.dynamic ?? EQ_DYN_DEFAULT });
    return lv === "measuring" ? lv : lv ? autoThreshold(lv.levels) : null;
  };
  const MEASURING = "The level is still being measured for the automatic threshold: try again in a moment.";

  // ---- Bypass and Delta (view state): B held, X latched, D held ----
  const heardMode: "original" | "removed" | null = host
    ? p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === p.m.id && (p.noiseAudition.mode === "original" || p.noiseAudition.mode === "removed") ? p.noiseAudition.mode : null
    : p.compAudition && p.compAudition.strip === t.id && p.compAudition.module === p.m.id ? p.compAudition.mode : null;
  const latched = useRef<"original" | "removed" | null>(heardMode);
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: "original" | "removed" | null) => {
    const pp = P.current;
    if (pp.host) pp.onNoiseAudition?.(pp.track.id, pp.m.id, mode ?? "processed");
    else pp.onCompAudition?.(pp.track.id, pp.m.id, mode);
  };
  const choose = (mode: "original" | "removed" | null) => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  // ---- Listen (view state): the buttons latch, ⌥M ⌥S ⌥L ⌥R hold ----
  const listenLatched = p.eqListen && p.eqListen.strip === t.id && p.eqListen.module === p.m.id ? p.eqListen.mode : null;
  const listenL = useRef<ListenMode | null>(listenLatched);
  const listenH = useRef<string | null>(null);
  const listenTo = (mode: ListenMode | null) => P.current.onEqListen?.(P.current.track.id, P.current.m.id, mode);
  const pickListen = (mode: ListenMode | null) => {
    listenL.current = mode;
    if (!listenH.current) listenTo(mode);
    announce(mode ? LISTEN_T[mode] : "Listening to the output");
  };
  const keysLive = useRef<{ down(e: globalThis.KeyboardEvent): void; release(code?: string): void }>({ down: () => undefined, release: () => undefined });
  keysLive.current = {
    down: (e) => {
      // ⌘Z and ⌘⇧Z undo what was being changed as its own step.
      if ((e.metaKey || e.ctrlKey) && (e.code === "KeyZ" || e.code === "KeyY")) {
        flush();
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape" && (menu || pop)) {
        // Esc closes the open menu first, wherever the focus is, a field's included (the
        // artifact's); the window stays open.
        e.preventDefault();
        e.stopPropagation();
        if (pop) closePop();
        if (menu) {
          setMenu(null);
          cvs.current?.focus();
        }
        return;
      }
      if ((e.target as HTMLElement).closest(TYPING)) return;
      if (e.altKey && !e.shiftKey && LISTEN_KEY[e.code]) {
        // The Deck's ⌥L (normalize) and the others never see these while the EQ is open.
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        listenH.current = e.code;
        listenTo(LISTEN_KEY[e.code]!);
        return;
      }
      if (e.altKey) return;
      if (e.code === "KeyX" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) choose(latched.current === "original" ? null : "original");
      } else if (e.code === "KeyB" || e.code === "KeyD") {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        held.current = e.code;
        setHolding(e.code);
        hear(e.code === "KeyB" ? "original" : "removed");
      }
    },
    release: (code) => {
      if (held.current && (!code || code === held.current)) {
        held.current = null;
        setHolding(null);
        hear(latched.current);
      }
      if (listenH.current && (!code || code === listenH.current || code === "AltLeft" || code === "AltRight")) {
        listenH.current = null;
        listenTo(listenL.current);
      }
    },
  };
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current?.closest<HTMLElement>('[role="dialog"]') ?? root.current;
    if (!box) return;
    const kd = (e: globalThis.KeyboardEvent) => keysLive.current.down(e);
    const ku = (e: globalThis.KeyboardEvent) => {
      if (e.code !== held.current && e.code !== listenH.current && !(listenH.current && (e.code === "AltLeft" || e.code === "AltRight"))) return;
      e.stopPropagation();
      keysLive.current.release(e.code);
    };
    const lost = () => keysLive.current.release();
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
      // Closing the window ends what it was playing.
      const pp = P.current;
      if (held.current || latched.current) {
        if (pp.host) pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
        else pp.onCompAudition?.(pp.track.id, pp.m.id, null);
      }
    };
  }, []);
  const listenNow: ListenMode | "out" = (listenH.current ? LISTEN_KEY[listenH.current] : listenLatched) ?? "out";

  // ---- selecting ----
  const select = (ids: readonly number[], add = false) => {
    let next = ids.slice();
    if (add) {
      const s = new Set(selOk);
      for (const i of ids) {
        if (s.has(i)) s.delete(i);
        else s.add(i);
      }
      next = [...s];
    }
    setSel(next);
    setDot(0);
    if (next.length === 1) announce(`Selected ${chipText(bands[next[0]!]!)}, ${REGIONS[regionOf(bands[next[0]!]!.freq)]}, ${barkSpan(bands[next[0]!]!.freq, 0).replace(/, .*/, "")}`);
    else if (next.length > 1) announce(`${next.length} points selected`);
  };
  /** Delete points; the selection and Solo follow. */
  const remove = (ids: readonly number[]) => {
    if (!ids.length) return;
    flush();
    const next = bands.filter((_, i) => !ids.includes(i));
    const shift = (i: number) => i - ids.filter((d) => d < i).length;
    if (solo.length) setSolo(solo.filter((i) => !ids.includes(i)).map(shift));
    setSel([]);
    tip(3);
    commit(next, ids.length > 1 ? "delete points" : "delete point");
    announce(ids.length > 1 ? "Points removed" : "Point removed");
  };
  /** A new point, selected, as one step. */
  const add = (nb: EqBand, what: string, d: 0 | 1 = 0) => {
    flush();
    if (bands.length >= EQ_MAX_BANDS) return refuse("add point", `An EQ holds at most ${EQ_MAX_BANDS} points.`);
    commit([...bands, tidy(fit(nb))], what);
    setSel([bands.length]);
    setDot(d);
    tip(1);
    announce("Point added");
  };
  /** What a new point becomes in the view: Stereo on All, a Mid / Side pair on Mid or Side, a
   *  Left / Right pair on Left or Right (its first image leads). */
  const armPlace = (): EqPlace | undefined => (view === "stereo" ? undefined : view === "mid" || view === "side" ? "mid" : "left");
  const armSign = view === "side" || view === "right" ? -1 : 1;
  const addWhat = (place: EqPlace | undefined) => (!place || place === "stereo" ? "add point" : place === "mid" || place === "side" ? "add Mid / Side pair" : "add Left / Right pair");
  const addAt = (x: number, y: number, place = armPlace(), d: 0 | 1 = armSign === -1 ? 1 : 0) => {
    const f = snapFreq(F(clamp(x, x0, x1)), opts.snapF, false);
    const kind = newBandKind(f);
    const sg = place && place !== "stereo" && d === 1 ? -1 : 1;
    const db = snapGain(D(y), opts.snapG, opts.detent, false);
    let g = (kind === "peaking" ? db : db * 2) * sg;
    if (kind === "peaking" && Math.abs(g) < 0.2) g = 3 * sg;
    add({ kind, freq: f, q: kind === "peaking" ? qOfWidth(1) : 0.71, gainDb: g, on: true, ...(place ? { place } : {}) }, addWhat(place), d);
  };
  const addCentre = () => add({ kind: "peaking", freq: 1000, q: qOfWidth(1), gainDb: 3 * armSign, on: true, ...(armPlace() ? { place: armPlace()! } : {}) }, addWhat(armPlace()), armSign === -1 ? 1 : 0);

  // ---- the panel's actions ----
  const toggleDyn = () => {
    flush();
    const ids = selOk.filter((i) => hasGain(bands[i]!));
    if (!ids.length) return;
    const on = !ids.every((i) => !!bands[i]!.dynamic);
    let waits = false;
    const next = bands.map((b, i) => {
      if (!ids.includes(i)) return b;
      if (!on) {
        if (b.dynamic) dynMemory.current.set(i, b.dynamic);
        return tidy({ ...b, dynamic: null });
      }
      if (b.dynamic) return b;
      const d = dynMemory.current.get(i) ?? EQ_DYN_DEFAULT;
      // The threshold is the automatic one each time (the artifact's), −40 dB without audio.
      const thr = autoFor({ ...b, dynamic: d });
      if (thr === "measuring") waits = true;
      return tidy({ ...b, dynamic: { ...d, thresholdDb: typeof thr === "number" ? thr : d.thresholdDb } });
    });
    if (waits) return refuse("dynamic on", MEASURING);
    tip(3);
    commit(next, on ? "dynamic on" : "dynamic off");
    announce(on ? "Dynamic on" : "Dynamic off");
  };
  const toggleMute = () => {
    flush();
    const v = !selOk.every((i) => !bands[i]!.on);
    commit(bands.map((b, i) => (selOk.includes(i) ? { ...b, on: !v } : b)), v ? "mute point" : "unmute point");
  };
  const toggleSolo = () => {
    const v = !selOk.every((i) => solo.includes(i));
    setSolo(v ? selOk : []);
    announce(v ? "Solo: only the selected points are heard" : "Solo off");
  };
  const autoThr = () => {
    flush();
    const ids = selOk.filter((i) => !!bands[i]!.dynamic && hasGain(bands[i]!));
    const got = ids.map((i) => autoFor(bands[i]!));
    if (got.includes("measuring")) return refuse("threshold", MEASURING);
    const next = bands.map((b, i) => {
      const v = got[ids.indexOf(i)];
      return typeof v !== "number" ? b : { ...b, dynamic: { ...b.dynamic!, thresholdDb: v } };
    });
    if (next.every((b, i) => b === bands[i])) return refuse("threshold", host ? "Auto measures a channel's own audio: on a clip, set the threshold on the meter." : "Auto needs audio on this channel to measure.");
    commit(next, "threshold");
  };
  const copySel = () => {
    CLIP = selOk.map((i) => bands[i]!);
    if (CLIP.length) announce(CLIP.length > 1 ? `${CLIP.length} points copied` : "Point copied");
  };
  const paste = () => {
    if (!CLIP.length) return;
    flush();
    if (bands.length + CLIP.length > EQ_MAX_BANDS) return refuse("paste", `An EQ holds at most ${EQ_MAX_BANDS} points: there is room for ${countText(EQ_MAX_BANDS - bands.length, "more point", "more points")}.`);
    const added = CLIP.map((b) => fit({ ...b, freq: Math.min(limF(b)[1], b.freq * 1.06) }));
    commit([...bands, ...added], added.length > 1 ? "paste points" : "paste point");
    setSel(added.map((_, k) => bands.length + k));
    setDot(0);
  };
  const setPlaceOf = (ids: readonly number[], v: "stereo" | "ms" | "lr" | EqPlace) => {
    flush();
    commit(bands.map((b, i) => {
      if (!ids.includes(i)) return b;
      const pl: EqPlace = v === "stereo" ? "stereo" : isCut(b) ? (v === "ms" ? "mid" : v === "lr" ? "left" : v) : v === "ms" || v === "mid" || v === "side" ? (placeOf(b) === "side" ? "side" : "mid") : placeOf(b) === "right" ? "right" : "left";
      return tidy({ ...b, place: pl });
    }), "placement");
    setDot(0);
    tip(2);
  };
  const setTypeOf = (ids: readonly number[], k: EqBand["kind"]) => {
    flush();
    commit(bands.map((b, i) => {
      if (!ids.includes(i) || b.kind === k) return b;
      const nb: EqBand = { ...b, kind: k };
      if (isCut(nb)) return tidy(fit({ ...nb, gainDb: 0, dynamic: null, q: 0.71, slope: b.slope ?? 24, ...(isPair(b) ? { place: placeOf(b) === "side" || placeOf(b) === "mid" ? "mid" : "left" } : {}) }));
      return tidy(fit({ ...nb, gainDb: isCut(b) ? b.gainDb || 3 : b.gainDb, q: k === "peaking" ? (b.kind === "peaking" ? b.q : qOfWidth(1)) : 0.71 }));
    }), "type");
  };

  // ---- Tighten the low end: a Side low cut, its frequency on a slider ----
  const ti = tightIndex(bands);
  const [tightPos, setTightPos] = useState<number | null>(null);
  const tightOf = (f: number) => Math.round((1000 * Math.log(f / EQ_TIGHT[0])) / Math.log(EQ_TIGHT[1] / EQ_TIGHT[0]));
  const toggleTight = () => {
    if (ti >= 0) {
      remove([ti]);
      announce("Low-end tightening removed");
      return;
    }
    add({ kind: "highpass", freq: 100, q: 0.71, gainDb: 0, on: true, slope: 24, place: "side" }, "tighten the low end");
    tip(2);
    announce("Everything below 100 Hz on the sides is removed, so the bass is mono.");
  };

  // ---- presets ----
  const applyPreset = (id: string) => {
    flush();
    const pr = EQ_PRESETS.find((x) => x.id === id);
    if (!pr) return;
    let waits = false;
    const pts = presetPoints(pr, (b) => {
      const v = autoFor(b);
      if (v === "measuring") waits = true;
      return typeof v === "number" ? v : null;
    });
    if (waits) return refuse(`preset ${pr.name}`, MEASURING);
    setSel([]);
    if (solo.length) setSolo([]);
    commit(pts, `preset ${pr.name}`);
    announce(`Preset: ${pr.name}`);
  };
  const startOver = () => {
    flush();
    setSel([]);
    if (solo.length) setSolo([]);
    commit([], "start over");
    announce("All points removed");
  };

  // ---- curves: each image's response along the plot, at rest and live ----
  const live = (b: EqBand, i: number) => b.gainDb + (b.dynamic && hasGain(b) ? (moved.get(i) ?? 0) : 0);
  const cs = useMemo(() => {
    const n = Math.max(2, Math.floor(pw / NP) + 1);
    const fg = new Float64Array(n);
    for (let k = 0; k < n; k++) fg[k] = fOfX(ax, x0 + k * NP, x0, pw);
    const mk = () => ({ stereo: new Float32Array(n), mid: new Float32Array(n), side: new Float32Array(n), left: new Float32Array(n), right: new Float32Array(n) });
    const acc = mk();
    const per = new Map<number, [Float32Array | null, Float32Array | null]>();
    heard.forEach((b, i) => {
      if (!b.on) return;
      const im = imagesOf(b);
      const parts: [EqPlace, number, 0 | 1][] = im ? [[im[0], dotGain(b, 0), 0], [im[1], dotGain(b, 1), 1]] : [[placeOf(b), b.gainDb, 0]];
      const pr: [Float32Array | null, Float32Array | null] = [null, null];
      for (const [layer, g, d] of parts) {
        const c = new Float32Array(n);
        for (let k = 0; k < n; k++) c[k] = pointDb({ ...b, gainDb: g }, fg[k]!, rate);
        pr[d] = c;
        const a = acc[layer];
        for (let k = 0; k < n; k++) a[k] = a[k]! + c[k]!;
      }
      per.set(i, pr);
    });
    const sum = (A: ReturnType<typeof mk>) => {
      const o = mk();
      o.stereo = A.stereo;
      for (const k of ["mid", "side", "left", "right"] as const) for (let q = 0; q < n; q++) o[k][q] = A.stereo[q]! + A[k][q]!;
      return o;
    };
    return { n, fg, img: sum(acc), per };
  }, [heard, ax, pw, rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const anyDyn = heard.some((b) => b.on && !!b.dynamic && hasGain(b));
  const liveImg = useMemo(() => {
    if (!anyDyn || !moved.size) return null;
    const n = cs.n;
    const mk = () => ({ stereo: new Float32Array(n), mid: new Float32Array(n), side: new Float32Array(n), left: new Float32Array(n), right: new Float32Array(n) });
    const acc = mk();
    heard.forEach((b, i) => {
      if (!b.on) return;
      const lb = { ...b, gainDb: live(b, i) };
      const im = imagesOf(lb);
      const parts: [EqPlace, number][] = im ? [[im[0], dotGain(lb, 0)], [im[1], dotGain(lb, 1)]] : [[placeOf(lb), lb.gainDb]];
      for (const [layer, g] of parts) {
        const a = acc[layer];
        for (let k = 0; k < n; k++) a[k] = a[k]! + pointDb({ ...lb, gainDb: g }, cs.fg[k]!, rate);
      }
    });
    for (const k of ["mid", "side", "left", "right"] as const) for (let q = 0; q < n; q++) acc[k][q] = acc.stereo[q]! + acc[k][q]!;
    return acc;
  }, [anyDyn, moved, heard, cs, rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = curvePlan(heard, view);

  // ---- the analyser at the playhead ----
  const rcRest = useMemo(() => (spectrum ? rowCurves(spectrum, heard, rate) : null), [spectrum, heard, rate]);
  const top = useMemo(() => (spectrum ? specTop(spectrum, opts.smooth, rate) : 0), [spectrum, opts.smooth, rate]);

  // ---- the painter ----
  const cvs = useRef<HTMLCanvasElement>(null);
  const hov = useRef<Hit | null>(null);
  const ghost = useRef<{ x: number; y: number; f: number; db: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const actUntil = useRef(0);
  const paint = useRef<() => void>(() => undefined);
  const dotPos = (b: EqBand, d: 0 | 1) => {
    const x = X(b.freq);
    if (x < x0 - 14 || x > x1 + 14) return null;
    return { x, y: clamp(Y(dotDb(b, d, rate)), y0 - 12, y1 + 12) };
  };
  const markerY = (b: EqBand, d: 0 | 1) => clamp(Y(dotDb(b, d, rate, dotGain(b, d) + dotRange(b, d))), y0 - 12, y1 + 12);
  const handlesOf = (b: EqBand, d: 0 | 1) => {
    const w = widthOf(b);
    const a = X(b.freq * 2 ** (-w / 2));
    const z = X(b.freq * 2 ** (w / 2));
    const y = Y(dotGain(b, d) / 2);
    if (z < x0 - 20 || a > x1 + 20) return null;
    return [{ x: a, y, side: -1 as const }, { x: z, y, side: 1 as const }];
  };
  const dimOf = (b: EqBand, d: 0 | 1): number | null => {
    if (view === "stereo" || placeOf(b) === "stereo") return null;
    const dv = dotImage(b, d);
    if (dv === view) return null;
    if (isPair(b) && imagesOf(b)!.includes(view)) return 0.7;
    return 0.38;
  };
  paint.current = () => {
    const c = cvs.current;
    const s0 = c && paintSetup(c);
    if (!s0) return;
    const { g, v } = s0;
    const ink = v("--md-text");
    const ink2 = v("--md-text-2");
    const line = v("--md-line");
    const surface = v("--md-surface-1");
    const s2 = v("--md-surface-3");
    const focus = v("--md-blue");
    const warn = v("--md-amber");
    const MONO = `11px ${v("--md-mono")}`;
    const SANS = `600 10.5px ${v("--md-sans")}`;
    g.font = MONO;
    g.textBaseline = "middle";
    const col = (f: number) => v(REGION_COLOUR[regionOf(f)]!);

    // The analyser: the sound at the playhead (half a second each side), after the EQ unless
    // Options says before; the image you look at filled, the other one dashed.
    if (spectrum && rcRest) {
      const [c0, c1] = columnsAt(spectrum, p.playhead, rate);
      const { pm, ps } = planes(spectrum, c0, c1);
      const post = opts.an !== "pre";
      const rc = liveImg && moved.size ? rowCurves(spectrum, heard.map((b, i) => ({ ...b, gainDb: live(b, i) })), rate) : rcRest;
      const hi = top;
      const lo = hi - 62;
      const yS = (db: number) => y1 - clamp((db - lo) / (hi - lo), 0, 1.1) * ph * 0.8;
      const path = (Pw: Float64Array, close: boolean) => {
        const sm = smooth(Pw, spectrum, opts.smooth);
        g.beginPath();
        for (let r = 0; r < sm.length; r++) {
          const x = X(rowFreq(spectrum, r));
          const y = yS(10 * Math.log10(sm[r]! + 1e-13));
          if (r === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        if (close) {
          g.lineTo(X(rowFreq(spectrum, sm.length - 1)), y1);
          g.lineTo(X(rowFreq(spectrum, 0)), y1);
          g.closePath();
        }
      };
      g.save();
      g.beginPath();
      g.rect(x0, y0, pw, ph);
      g.clip();
      path(viewPow(view, pm, ps, post ? rc : null), true);
      g.fillStyle = withAlpha(ink, 0.13);
      g.fill();
      g.strokeStyle = withAlpha(ink, 0.34);
      g.lineWidth = 1;
      g.stroke();
      if (opts.an === "both") {
        path(viewPow(view, pm, ps, null), false);
        g.strokeStyle = withAlpha(ink, 0.3);
        g.setLineDash([3, 3]);
        g.stroke();
        g.setLineDash([]);
      }
      const oth = OTHER[view];
      if (oth && spectrum.side) {
        path(viewPow(oth, pm, ps, post ? rc : null), false);
        g.strokeStyle = withAlpha(ink, 0.26);
        g.lineWidth = 1.2;
        g.setLineDash([2, 3]);
        g.stroke();
        g.setLineDash([]);
      }
      g.restore();
    }

    // The grid.
    const dbT = niceStep(2 * range, ph, 26);
    const ft = fTicks(ax, x0, pw);
    g.lineWidth = 1;
    g.strokeStyle = withAlpha(line, 0.55);
    g.beginPath();
    for (let d = Math.ceil(-range / dbT) * dbT; d <= range + 1e-9; d += dbT) {
      if (Math.abs(d) < 1e-9) continue;
      const y = Math.round(Y(d)) + 0.5;
      g.moveTo(x0, y);
      g.lineTo(x1, y);
    }
    for (const [, x] of ft) {
      g.moveTo(Math.round(x) + 0.5, y0);
      g.lineTo(Math.round(x) + 0.5, y1);
    }
    g.stroke();
    g.strokeStyle = ink2;
    g.globalAlpha = 0.7;
    g.beginPath();
    g.moveTo(x0, Math.round(Y(0)) + 0.5);
    g.lineTo(x1, Math.round(Y(0)) + 0.5);
    g.stroke();
    g.globalAlpha = 1;
    g.strokeStyle = line;
    g.strokeRect(x0 + 0.5, y0 + 0.5, pw - 1, ph - 1);

    // The Bark bands: 24 ticks along the top; those a point touches light up while it moves.
    const dr = drag.current;
    const moving = performance.now() < actUntil.current || (dr && dr.mode !== "marq" && dr.mode !== "probe");
    const an = moving ? (dr && dr.mode === "move" ? dr.base.map((x) => x.i) : dr && (dr.mode === "pull" || dr.mode === "handle" || dr.mode === "marker") && dr.i !== null ? [dr.i] : selOk) : [];
    const lit: number[] = [];
    const n0 = an.length ? bands[an[0]!] : undefined;
    if (n0) {
      const lo = n0.freq * 2 ** (-widthOf(n0) / 2);
      const hi = n0.freq * 2 ** (widthOf(n0) / 2);
      for (let k = 1; k <= 24; k++) if (BARK[k]! > lo && (BARK[k - 1] || 1) < hi) lit.push(k);
    }
    g.save();
    g.beginPath();
    g.rect(x0, y0 - 14, pw, ph + 14);
    g.clip();
    for (const k of lit) {
      const a = X(Math.max(BARK[k - 1]!, 5));
      const z = X(BARK[k]!);
      g.fillStyle = withAlpha(ink, 0.07);
      g.fillRect(a, y0, z - a, ph);
      g.fillStyle = withAlpha(ink, 0.5);
      g.fillRect(a, y0 - 9, z - a, 4);
    }
    g.strokeStyle = withAlpha(ink, 0.35);
    g.beginPath();
    for (let k = 1; k <= 24; k++) {
      const x = Math.round(X(BARK[k]!)) + 0.5;
      g.moveTo(x, y0 - 9);
      g.lineTo(x, y0 - 3);
    }
    g.stroke();
    g.restore();

    // The sweep: its band, and the cut it stands for (never part of the EQ).
    if (sweep) {
      const xm = X(sweep.freq);
      const hw = Math.max(X(sweep.freq * 2 ** (sweep.widthOct / 2)) - X(sweep.freq * 2 ** (-sweep.widthOct / 2)), 6);
      g.save();
      g.beginPath();
      g.rect(x0, y0, pw, ph);
      g.clip();
      g.fillStyle = withAlpha(focus, 0.14);
      g.fillRect(xm - hw / 2, y0, hw, ph);
      g.strokeStyle = focus;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(Math.round(xm) + 0.5, y0);
      g.lineTo(Math.round(xm) + 0.5, y1);
      g.stroke();
      const cut = { kind: "peaking" as const, freq: sweep.freq, q: qOfOctaves(sweep.widthOct), gainDb: -sweep.depthDb };
      g.beginPath();
      for (let k = 0; k < cs.n; k++) {
        const y = clamp(Y(pointDb(cut, cs.fg[k]!, rate)), y0 - 30, y1 + 30);
        if (k === 0) g.moveTo(x0, y);
        else g.lineTo(x0 + k * NP, y);
      }
      g.lineWidth = 2;
      g.setLineDash([5, 4]);
      g.stroke();
      g.setLineDash([]);
      g.restore();
    }

    // The curves: a point's own shape softly under the selected and hovered ones, each image's
    // sum filled, then drawn, the first image solid and the second dashed.
    const grS = regionGradient(g, ax, x0, pw, v);
    const grF = regionGradient(g, ax, x0, pw, v, 0.16);
    const shown = new Set(selOk);
    const hv = hov.current;
    if (hv && (hv.kind === "node" || hv.kind === "handle" || hv.kind === "marker")) shown.add(hv.i);
    if (dr && dr.mode === "move") for (const x of dr.base) shown.add(x.i);
    const fillTo0 = (arr: Float32Array) => {
      g.beginPath();
      g.moveTo(x0, Y(0));
      for (let k = 0; k < cs.n; k++) g.lineTo(x0 + k * NP, clamp(Y(arr[k]!), y0 - 30, y1 + 30));
      g.lineTo(x0 + (cs.n - 1) * NP, Y(0));
      g.closePath();
    };
    for (const i of shown) {
      const b = heard[i];
      if (!b || !b.on) continue;
      const pr = cs.per.get(i);
      if (!pr) continue;
      for (const d of [0, 1] as const) {
        const arr = pr[d];
        if (!arr) continue;
        fillTo0(arr);
        g.fillStyle = withAlpha(col(b.freq), (selOk.includes(i) ? 0.2 : 0.26) * (d ? 0.55 : 1));
        g.fill();
      }
    }
    const curve = (arr: Float32Array, lw: number, style: string | CanvasGradient, dash: readonly number[], a: number) => {
      g.save();
      g.globalAlpha = a;
      g.beginPath();
      for (let k = 0; k < cs.n; k++) {
        const y = clamp(Y(arr[k]!), y0 - 30, y1 + 30);
        if (k === 0) g.moveTo(x0, y);
        else g.lineTo(x0 + k * NP, y);
      }
      g.lineWidth = lw;
      g.strokeStyle = style;
      g.lineJoin = "round";
      g.setLineDash(dash as number[]);
      g.stroke();
      g.restore();
    };
    const fa = plan.length > 2 ? 0.45 : plan.length > 1 ? 0.7 : 1;
    for (const pl of plan) {
      g.save();
      g.globalAlpha = pl.a * fa;
      fillTo0(cs.img[pl.k]);
      g.fillStyle = grF;
      g.fill();
      g.restore();
    }
    for (const pl of plan) curve(cs.img[pl.k], pl.lw, grS, pl.dash, pl.a);
    if (preview && preview.length) {
      // A preset under the pointer, dashed: its first images, and its second ones where it has pairs.
      const pv = new Float32Array(cs.n);
      const pv2 = new Float32Array(cs.n);
      let two = false;
      for (const b of preview) {
        const im = imagesOf(b);
        for (let k = 0; k < cs.n; k++) {
          const f = cs.fg[k]!;
          if (im) {
            two = true;
            pv[k] = pv[k]! + pointDb({ ...b, gainDb: dotGain(b, 0) }, f, rate);
            pv2[k] = pv2[k]! + pointDb({ ...b, gainDb: dotGain(b, 1) }, f, rate);
          } else {
            const db = pointDb(b, f, rate);
            if (placeOf(b) === "stereo" || placeOf(b) === "mid" || placeOf(b) === "left") pv[k] = pv[k]! + db;
            if (placeOf(b) === "stereo" || placeOf(b) === "side" || placeOf(b) === "right") {
              pv2[k] = pv2[k]! + db;
              if (placeOf(b) !== "stereo") two = true;
            }
          }
        }
      }
      curve(pv, 2.2, ink, [5, 4], 0.85);
      if (two) curve(pv2, 1.6, ink, [2, 4], 0.6);
    }
    if (liveImg) for (const pl of plan) {
      curve(liveImg[pl.k], 1.6, surface, pl.dash, 0.9 * pl.a);
      curve(liveImg[pl.k], 1.1, grS, pl.dash, pl.a);
    }

    // Dynamic points: a bar from the resting dot to the end of its range, and a live dot.
    bands.forEach((b, i) => {
      if (!b.dynamic || !hasGain(b) || !b.on) return;
      const isSel = selOk.includes(i);
      const cl = col(b.freq);
      const lv = live(b, i);
      for (let d = 0 as 0 | 1; d < nDots(b); d = (d + 1) as 0 | 1) {
        const q = dotPos(b, d);
        if (!q) continue;
        const my = markerY(b, d);
        const ly = clamp(Y(dotDb({ ...b, gainDb: lv }, d, rate)), y0 - 12, y1 + 12);
        const dm = dimOf(b, d);
        g.save();
        g.globalAlpha = (isSel ? 1 : 0.6) * (dm ?? 1);
        g.fillStyle = withAlpha(cl, 0.3);
        g.fillRect(q.x - 4, Math.min(q.y, my), 8, Math.abs(my - q.y));
        g.strokeStyle = cl;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(q.x, q.y);
        g.lineTo(q.x, my);
        g.stroke();
        if (isSel && selOk.length === 1 && d === (isPair(b) ? dot : 0)) {
          const up = my < q.y;
          g.fillStyle = surface;
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(q.x, my + (up ? -6 : 6));
          g.lineTo(q.x - 6, my + (up ? 5 : -5));
          g.lineTo(q.x + 6, my + (up ? 5 : -5));
          g.closePath();
          g.fill();
          g.stroke();
        }
        g.fillStyle = cl;
        g.beginPath();
        g.arc(q.x, ly, 3.4, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = surface;
        g.lineWidth = 1.2;
        g.stroke();
        g.restore();
      }
    });

    // The selected bell's handles: its width, an edge each side.
    if (selOk.length === 1) {
      const b = bands[selOk[0]!]!;
      const d = isPair(b) ? dot : 0;
      const hs = b.kind === "peaking" && b.on ? handlesOf(b, d) : null;
      const q = hs && dotPos(b, d);
      if (hs && q) {
        const cl = col(b.freq);
        g.save();
        g.strokeStyle = withAlpha(cl, 0.55);
        g.lineWidth = 1;
        g.setLineDash([3, 3]);
        for (const h of hs) {
          g.beginPath();
          g.moveTo(q.x, q.y);
          g.lineTo(h.x, h.y);
          g.stroke();
        }
        g.setLineDash([]);
        const hot = (hv && hv.kind === "handle") || (dr && dr.mode === "handle");
        for (const h of hs) {
          g.beginPath();
          g.arc(h.x, h.y, 5.5, 0, Math.PI * 2);
          g.fillStyle = surface;
          g.fill();
          g.lineWidth = 2;
          g.strokeStyle = cl;
          g.stroke();
          if (hot) {
            g.beginPath();
            g.arc(h.x, h.y, 8.5, 0, Math.PI * 2);
            g.strokeStyle = focus;
            g.lineWidth = 1.5;
            g.stroke();
          }
        }
        g.restore();
      }
    }

    // The sweep's tab along the top.
    if (sweep) {
      const x = X(sweep.freq);
      g.save();
      g.font = SANS;
      g.textAlign = "center";
      const tx = swLabel(sweep.freq);
      const w = g.measureText(tx).width + 16;
      const y = y0 + 12;
      const xx = clamp(x, x0 + w / 2, x1 - w / 2);
      g.fillStyle = focus;
      g.beginPath();
      g.roundRect(xx - w / 2, y - 10, w, 20, 10);
      g.fill();
      g.fillStyle = v("--md-bg");
      g.fillText(tx, xx, y + 0.5);
      g.strokeStyle = focus;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(xx - 4, y + 13);
      g.lineTo(xx, y + 17);
      g.lineTo(xx + 4, y + 13);
      g.stroke();
      g.restore();
    }

    // The points, the selected ones on top; a pair is two dots with a thin line between them.
    const drawDot = (x: number, y: number, o: { col: string; sel?: boolean; act?: boolean; hot?: boolean; ring?: boolean; diamond?: boolean; badge?: string; mute?: boolean; solo?: boolean; dim?: number | null; ghost?: boolean }) => {
      const r = o.sel ? 9 : o.hot ? 8.5 : 7.5;
      g.save();
      if (o.dim != null) g.globalAlpha = o.dim;
      const shape = (rr: number) => {
        g.beginPath();
        if (o.diamond) {
          const q = rr * 1.25;
          g.moveTo(x, y - q);
          g.lineTo(x + q, y);
          g.lineTo(x, y + q);
          g.lineTo(x - q, y);
          g.closePath();
        } else g.arc(x, y, rr, 0, Math.PI * 2);
      };
      if (o.ring) {
        g.beginPath();
        g.arc(x, y, r + 4.5, 0, Math.PI * 2);
        g.lineWidth = 1.5;
        g.strokeStyle = o.col;
        g.stroke();
      }
      shape(r);
      g.fillStyle = o.mute ? s2 : surface;
      g.fill();
      g.lineWidth = o.mute ? 2 : 3;
      g.strokeStyle = o.col;
      if (o.mute) g.setLineDash([3, 2.5]);
      g.stroke();
      g.setLineDash([]);
      if (o.sel) {
        shape(r + 4);
        g.lineWidth = o.act ? 1.8 : 1;
        g.strokeStyle = focus;
        g.stroke();
      }
      g.font = SANS;
      g.textAlign = "center";
      if (o.badge) {
        const bx = x + r + 4;
        const by = y - r - 3;
        g.fillStyle = ink;
        g.beginPath();
        g.roundRect(bx - 5.5, by - 6, 11, 12, 3);
        g.fill();
        g.fillStyle = surface;
        g.fillText(o.badge, bx, by + 0.5);
      }
      if (o.solo && !o.ghost) {
        g.fillStyle = warn;
        g.beginPath();
        g.arc(x - r - 4, y - r - 3, 6, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = v("--md-bg");
        g.fillText("S", x - r - 4, y - r - 2.5);
      }
      g.restore();
    };
    const order = [...bands.keys()].filter((i) => !selOk.includes(i)).concat(selOk);
    for (const i of order) {
      const b = bands[i]!;
      const isSel = selOk.includes(i);
      const cl = col(b.freq);
      const k = nDots(b);
      if (k === 2) {
        const a = dotPos(b, 0);
        const z = dotPos(b, 1);
        if (a && z) {
          g.save();
          g.globalAlpha = (isSel ? 0.85 : 0.45) * (b.on ? 1 : 0.5);
          g.strokeStyle = cl;
          g.lineWidth = isSel ? 1.8 : 1.3;
          g.setLineDash([2, 3]);
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(z.x, z.y);
          g.stroke();
          g.restore();
        }
      }
      for (let d = 0 as 0 | 1; d < k; d = (d + 1) as 0 | 1) {
        const q = dotPos(b, d);
        if (!q) continue;
        const im = dotImage(b, d);
        drawDot(q.x, q.y, {
          col: cl, sel: isSel, act: isSel && d === (isPair(b) ? dot : 0), hot: !!hv && hv.kind === "node" && hv.i === i && hv.dot === d,
          ring: !!b.dynamic && hasGain(b), diamond: d === 1 || (k === 1 && (placeOf(b) === "side" || placeOf(b) === "right")),
          badge: im ? NAME[im][0]! : "", mute: !b.on, solo: solo.includes(i), dim: dimOf(b, d),
        });
      }
    }

    // Where a double-click would put a point, and the marquee.
    const gh = ghost.current;
    if (gh && !dr) {
      const kind = newBandKind(gh.f);
      const place = armPlace();
      const cl = col(gh.f);
      g.save();
      g.globalAlpha = 0.55;
      if (place) {
        const my = Y(-gh.db);
        g.save();
        g.globalAlpha = 0.5;
        g.strokeStyle = cl;
        g.setLineDash([2, 3]);
        g.lineWidth = 1.3;
        g.beginPath();
        g.moveTo(gh.x, gh.y);
        g.lineTo(gh.x, my);
        g.stroke();
        g.restore();
        drawDot(gh.x, my, { col: cl, diamond: view === "mid" || view === "left", badge: NAME[PARTNER[view]][0]!, ghost: true, dim: 0.8 });
      }
      drawDot(gh.x, gh.y, { col: cl, diamond: view === "side" || view === "right", badge: place ? NAME[view][0]! : "", ghost: true });
      g.restore();
      void kind;
    }
    if (dr && dr.mode === "marq" && dr.moved) {
      g.fillStyle = withAlpha(focus, 0.12);
      g.strokeStyle = focus;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      const x = Math.min(dr.x0, dr.x1);
      const y = Math.min(dr.y0, dr.y1);
      g.fillRect(x, y, Math.abs(dr.x1 - dr.x0), Math.abs(dr.y1 - dr.y0));
      g.strokeRect(x + 0.5, y + 0.5, Math.abs(dr.x1 - dr.x0), Math.abs(dr.y1 - dr.y0));
      g.setLineDash([]);
    }

    // The legend: what the solid and the dashed curves are.
    if (plan.length > 1) {
      g.font = SANS;
      g.textAlign = "right";
      let x = x1 - 8;
      const yl = y0 + 30;
      for (let i = plan.length - 1; i >= 0; i--) {
        const pl = plan[i]!;
        const nm = NAME[pl.k];
        const tw = g.measureText(nm).width;
        g.globalAlpha = pl.a < 1 ? 0.5 : 1;
        g.fillStyle = ink2;
        g.fillText(nm, x, yl);
        x -= tw + 5;
        g.strokeStyle = ink;
        g.lineWidth = 2;
        g.setLineDash(pl.dash.length ? [5, 3] : []);
        g.beginPath();
        g.moveTo(x - 20, yl);
        g.lineTo(x, yl);
        g.stroke();
        g.setLineDash([]);
        x -= 30;
        g.globalAlpha = 1;
      }
    }

    // The axes.
    g.font = MONO;
    g.fillStyle = ink2;
    g.textAlign = "right";
    for (let d = Math.ceil(-range / dbT) * dbT; d <= range + 1e-9; d += dbT) {
      const y = Y(d);
      if (y < y0 + 4 || y > y1 - 4) continue;
      g.fillText(`${d > 0 ? "+" : d < 0 ? MINUS : ""}${Math.abs(Math.round(d * 10) / 10)}`, x0 - 7, y);
    }
    g.textAlign = "center";
    for (const [f, x] of ft) if (x >= x0 + 8 && x <= x1 - 8) g.fillText(fLabel(f), x, y1 + 11);
    g.textAlign = "left";
    g.fillText("dB", 3, y0 - 12);
  };
  useEffect(() => paint.current());
  const raf = useRef(0);
  const redraw = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      paint.current();
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // ---- the tooltip ----
  const tipEl = useRef<HTMLDivElement>(null);
  const showTip = (x: number, y: number, text: string | null) => {
    const el = tipEl.current;
    if (!el) return;
    if (!text) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.textContent = text;
    const tw = el.offsetWidth;
    let l = x + 14;
    if (l + tw > W - 4) l = x - tw - 14;
    el.style.left = `${Math.max(4, l)}px`;
    el.style.top = `${clamp(y - 34, 4, H - 30)}px`;
  };
  const partnerTxt = (b: EqBand, d: 0 | 1) => {
    const im = imagesOf(b);
    return im ? ` · ${NAME[im[1 - d]!]} ${fmtDb(dotDb(b, (1 - d) as 0 | 1, rate))}` : "";
  };

  // ---- hit testing ----
  const probeAt = (x: number, y: number) => {
    if (!sweep) return false;
    const px = clamp(X(sweep.freq), x0 + 18, x1 - 18);
    return Math.abs(y - (y0 + 12)) <= 13 && Math.abs(x - px) <= 24;
  };
  const hitTest = (x: number, y: number): Hit => {
    const R0 = 14;
    if (x < x0 - 2 || x > x1 + 2 || y < y0 - 2 || y > y1 + 2) return { kind: "out" };
    if (probeAt(x, y)) return { kind: "probe" };
    if (selOk.length === 1) {
      const i = selOk[0]!;
      const b = bands[i]!;
      const d = isPair(b) ? dot : 0;
      if (b.on && b.kind === "peaking") for (const h of handlesOf(b, d) ?? []) if (Math.hypot(h.x - x, h.y - y) <= R0 - 3) return { kind: "handle", i, dot: d, side: h.side };
      if (b.on && b.dynamic && hasGain(b)) {
        const q = dotPos(b, d);
        if (q && Math.hypot(q.x - x, markerY(b, d) - y) <= R0 - 3) return { kind: "marker", i, dot: d };
      }
    }
    const order = [...bands.keys()].filter((i) => !selOk.includes(i)).concat(selOk);
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k]!;
      const b = bands[i]!;
      let best: 0 | 1 | null = null;
      let bd = 1e9;
      for (let d = 0 as 0 | 1; d < nDots(b); d = (d + 1) as 0 | 1) {
        const q = dotPos(b, d);
        if (!q) continue;
        const dd = Math.hypot(q.x - x, q.y - y);
        if (dd <= R0 && dd < bd) {
          bd = dd;
          best = d;
        }
      }
      if (best !== null) return { kind: "node", i, dot: best };
    }
    const f = F(x);
    const hits: { k: EqPlace; d: number; py: number; a: number }[] = [];
    for (const pl of plan) {
      const py = Y(imageDb(heard, pl.k, f, rate));
      const d = Math.abs(py - y);
      if (d <= 9) hits.push({ k: pl.k, d, py, a: pl.a });
    }
    if (hits.length) {
      let k: EqPlace;
      if (view === "stereo") {
        const ys = hits.map((h) => h.py);
        // The curves of a pair lie on each other where nothing separates them: that is Stereo.
        k = hits.length > 1 && Math.max(...ys) - Math.min(...ys) < 4 ? "stereo" : [...hits].sort((a, b) => a.d - b.d)[0]!.k;
      } else {
        const pref = hits.filter((h) => h.a >= 1);
        k = (pref.length ? pref : hits).sort((a, b) => a.d - b.d)[0]!.k;
      }
      return { kind: "line", f, k };
    }
    return { kind: "empty" };
  };

  // ---- pointer ----
  const posOf = (e: { clientX: number; clientY: number }) => {
    const r = cvs.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const cur = useRef<readonly EqBand[]>(bands);
  const hover = (x: number, y: number, alt: boolean, meta: boolean) => {
    const h = hitTest(x, y);
    let cursor = "default";
    hov.current = null;
    ghost.current = null;
    if (h.kind === "probe") {
      cursor = "ew-resize";
      showTip(x, y, `Sweep at ${fmtHz(sweep!.freq)} · drag to move along the frequencies`);
    } else if (h.kind === "node" || h.kind === "handle" || h.kind === "marker") {
      hov.current = h;
      const b = bands[h.i]!;
      cursor = h.kind === "node" ? "grab" : h.kind === "marker" ? "ns-resize" : "ew-resize";
      if (h.kind === "node") showTip(x, y, tipText(b.freq, dotDb(b, h.dot, rate), dotImage(b, h.dot), `${b.dynamic && hasGain(b) ? ", dynamic" : ""}${partnerTxt(b, h.dot)}`));
      else if (h.kind === "handle") showTip(x, y, `Width ${+widthOf(b).toFixed(2)} oct · drag sideways for width`);
      else showTip(x, y, `Range ${fmtDb(dotRange(b, h.dot))} · drag to set how far it moves`);
    } else if (h.kind === "line") {
      cursor = "pointer";
      showTip(x, y, tipText(h.f, imageDb(heard, h.k, h.f, rate), h.k === "stereo" ? null : h.k, " · drag to pull a point out of the line"));
    } else if (h.kind === "empty") {
      cursor = "crosshair";
      const f = snapFreq(F(x), opts.snapF, meta);
      const db = snapGain(D(y), opts.snapG, opts.detent, meta);
      ghost.current = { x, y, f, db };
      const shelf = newBandKind(f) !== "peaking";
      showTip(x, y, `${tipText(f, db, view === "stereo" ? null : view)}${shelf ? " · shelf" : ""}${view !== "stereo" ? ` · ${NAME[PARTNER[view]]} gets ${fmtDb(-db)}` : ""}`);
    } else showTip(0, 0, null);
    void alt;
    if (cvs.current) cvs.current.style.cursor = cursor;
    redraw();
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    setMenu(null);
    e.currentTarget.focus({ preventScroll: true });
    const { x, y } = posOf(e);
    ghost.current = null;
    hov.current = null;
    showTip(0, 0, null);
    e.currentTarget.setPointerCapture(e.pointerId);
    const h = hitTest(x, y);
    cur.current = bands;
    if (h.kind === "out") return;
    if (h.kind === "probe") {
      drag.current = { mode: "probe" };
      return;
    }
    if (h.kind === "handle") {
      setDot(h.dot);
      const b = bands[h.i]!;
      drag.current = { mode: "handle", i: h.i, dot: h.dot, side: h.side, x0: x, y0: y, w0: widthOf(b), f0: b.freq, moved: false };
      return;
    }
    if (h.kind === "marker") {
      drag.current = { mode: "marker", i: h.i, dot: h.dot, x0: x, y0: y, moved: false };
      return;
    }
    if (h.kind === "node") {
      if (e.altKey) {
        // ⌥-click deletes, as the artifact's.
        remove([h.i]);
        return;
      }
      let ids = selOk;
      if (e.shiftKey) {
        const s = new Set(selOk);
        if (s.has(h.i)) s.delete(h.i);
        else s.add(h.i);
        ids = [...s];
        setSel(ids);
      } else if (!selOk.includes(h.i)) {
        ids = [h.i];
        setSel(ids);
        announce(`Selected ${chipText(bands[h.i]!)}`);
      }
      if (!ids.includes(h.i)) return;
      const b = bands[h.i]!;
      setDot(isPair(b) ? h.dot : 0);
      tip(1);
      drag.current = { mode: "move", x0: x, y0: y, ax: x, ay: y, k: 1, base: ids.map((i) => ({ i, f: bands[i]!.freq, g: g1Of(bands[i]!), u: ax.uOf(bands[i]!.freq) })), prim: h.i, dot: isPair(b) ? h.dot : 0, moved: false, lock: null };
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      peakCut(x);
      return;
    }
    if (h.kind === "line") {
      drag.current = { mode: "pull", x0: x, y0: y, moved: false, i: null, k: h.k, dot: h.k === "side" || h.k === "right" ? 1 : 0 };
      return;
    }
    drag.current = { mode: "marq", x0: x, y0: y, x1: x, y1: y, moved: false, add: e.shiftKey };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = posOf(e);
    const d = drag.current;
    if (!d) return hover(x, y, e.altKey, e.metaKey || e.ctrlKey);
    if (d.mode !== "probe" && !d.moved && Math.hypot(x - d.x0, y - d.y0) > 4) d.moved = true;
    // The house's modifiers: ⌥ fine (the artifact's ⇧), ⇧ keeps one axis (the artifact's ⌘), ⌘
    // lets go of the magnet (the artifact's ⌥).
    const free = e.metaKey || e.ctrlKey;
    const base = cur.current;
    if (d.mode === "probe") {
      setSweep({ freq: Math.round(clamp(F(clamp(x, x0, x1)), 20, 20_000)) });
      return;
    }
    if (!d.moved) return;
    actUntil.current = performance.now() + 700;
    if (d.mode === "marq") {
      d.x1 = x;
      d.y1 = y;
      redraw();
      return;
    }
    if (d.mode === "move") {
      const k = e.altKey ? 0.2 : 1;
      if (k !== d.k) {
        d.k = k;
        d.ax = x;
        d.ay = y;
        const now = cur.current;
        d.base = d.base.map((q) => ({ i: q.i, f: now[q.i]!.freq, g: g1Of(now[q.i]!), u: ax.uOf(now[q.i]!.freq) }));
      }
      let dx = (x - d.ax) * d.k;
      let dy = (y - d.ay) * d.k;
      if (e.shiftKey) {
        if (!d.lock && Math.hypot(x - d.x0, y - d.y0) > 6) d.lock = Math.abs(x - d.x0) >= Math.abs(y - d.y0) ? "x" : "y";
        if (d.lock === "x") dy = 0;
        else if (d.lock === "y") dx = 0;
      } else d.lock = null;
      const prim = d.base.find((q) => q.i === d.prim);
      const pn = base[d.prim];
      if (!prim || !pn) return;
      const dU = (dx / pw) * (ax.u1 - ax.u0);
      const dDb = (-dy / ph) * 2 * range;
      // The second dot of a pair moves the other way: dragging it up lowers the first image.
      const sg = d.dot === 1 && isPair(pn) ? -1 : 1;
      let fNew = ax.fOfU(prim.u + dU);
      let gNew = prim.g + sg * dDb * (isShelf(pn) ? 2 : 1);
      fNew = snapFreq(fNew, opts.snapF, free);
      gNew = isCut(pn) ? prim.g : snapGain(gNew * sg, opts.snapG, opts.detent, free) * sg;
      const ratio = fNew / prim.f;
      const dg = gNew - prim.g;
      const next = base.slice();
      for (const q of d.base) {
        const b = base[q.i];
        if (!b) continue;
        let nb: EqBand = { ...b, freq: q.f * ratio };
        if (!isCut(b)) nb = withG1(nb, q.g + dg);
        next[q.i] = fit(nb);
      }
      cur.current = next;
      preview1(next);
      tip(2);
      const n = next[d.prim]!;
      showTip(x, y, tipText(n.freq, dotDb(n, d.dot, rate), dotImage(n, d.dot), ` · ${barkSpan(n.freq, widthOf(n))}${partnerTxt(n, d.dot)}`));
      return;
    }
    if (d.mode === "pull") {
      let next = base.slice();
      if (d.i === null) {
        if (base.length >= EQ_MAX_BANDS) {
          drag.current = null;
          refuse("add point", `An EQ holds at most ${EQ_MAX_BANDS} points.`);
          return;
        }
        const f0 = F(d.x0);
        const kind = newBandKind(f0);
        const place: EqPlace | undefined = d.k === "stereo" ? undefined : d.k === "mid" || d.k === "side" ? "mid" : "left";
        next.push(tidy({ kind, freq: rf(f0), q: kind === "peaking" ? qOfWidth(1) : 0.71, gainDb: 0, on: true, ...(place ? { place } : {}) }));
        d.i = next.length - 1;
        setSel([d.i]);
        setDot(d.dot);
        tip(2);
      }
      const n = next[d.i]!;
      const f = snapFreq(F(clamp(x, x0, x1)), opts.snapF, free);
      const u = { ms: heard.some((b) => b.on && (placeOf(b) === "mid" || placeOf(b) === "side")), lr: heard.some((b) => b.on && (placeOf(b) === "left" || placeOf(b) === "right")) };
      const key: EqPlace = d.k === "stereo" ? (u.ms ? "mid" : u.lr ? "left" : "stereo") : d.k;
      const others = imageDb(next, key, f, rate, d.i);
      const own = snapGain(D(y) - others, opts.snapG, opts.detent, free) * (d.dot ? -1 : 1);
      next[d.i] = fit(withG1({ ...n, freq: f }, n.kind === "peaking" ? own : own * 2));
      cur.current = next;
      preview1(next);
      const nn = next[d.i]!;
      showTip(x, y, tipText(nn.freq, dotDb(nn, d.dot, rate), dotImage(nn, d.dot), ` · ${barkSpan(nn.freq, widthOf(nn))}${partnerTxt(nn, d.dot)}`));
      return;
    }
    if (d.mode === "handle") {
      const b = base[d.i]!;
      const f = F(x);
      let nf = d.f0;
      let w: number;
      if (e.altKey) {
        // One edge only: it follows the pointer, the other stays, the centre moves.
        const el = d.f0 * 2 ** (-d.w0 / 2);
        const eh = d.f0 * 2 ** (d.w0 / 2);
        const ed = d.side < 0 ? clamp(f, el / 8, eh / 1.05) : clamp(f, el * 1.05, eh * 8);
        const lo = d.side < 0 ? ed : el;
        const hi = d.side < 0 ? eh : ed;
        nf = Math.sqrt(lo * hi);
        w = clamp(Math.log2(hi / lo), 0.05, 6);
      } else w = clamp(2 * Math.abs(Math.log2(f / d.f0)), 0.05, 6);
      const next = base.slice();
      next[d.i] = fit({ ...b, freq: nf, q: qOfWidth(w) });
      cur.current = next;
      preview1(next);
      showTip(x, y, `Width ${+w.toFixed(2)} oct · ${barkSpan(nf, w)}`);
      return;
    }
    if (d.mode === "marker") {
      const b = base[d.i]!;
      if (!b.dynamic) return;
      // How far the end of the range is from the dot, on this image, in the point's own frame.
      let r = (D(y) - dotDb(b, d.dot, rate)) * (isShelf(b) ? 2 : 1);
      r = Math.round(r * 2) / 2;
      if (Math.abs(r) < 0.5) r = r < 0 ? -0.5 : 0.5;
      const im = imagesOf(b);
      const own = clamp(r * (im ? (signOn(b, im[d.dot]) ?? 1) : 1), -24, 24);
      const next = base.slice();
      next[d.i] = { ...b, dynamic: { ...b.dynamic, rangeDb: own } };
      cur.current = next;
      preview1(next);
      showTip(x, y, `Moves by up to ${fmtDb(dotRange(next[d.i]!, d.dot))}${im ? ` on ${NAME[im[d.dot]]}, the opposite on ${NAME[im[1 - d.dot]!]}` : ""}`);
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    actUntil.current = performance.now() + 500;
    if (!d) return redraw();
    if (d.mode === "marq") {
      if (d.moved) {
        const xa = Math.min(d.x0, d.x1);
        const xb = Math.max(d.x0, d.x1);
        const ya = Math.min(d.y0, d.y1);
        const yb = Math.max(d.y0, d.y1);
        const ids = [...bands.keys()].filter((i) => {
          const b = bands[i]!;
          for (let k = 0 as 0 | 1; k < nDots(b); k = (k + 1) as 0 | 1) {
            const q = dotPos(b, k);
            if (q && q.x >= xa && q.x <= xb && q.y >= ya && q.y <= yb) return true;
          }
          return false;
        });
        select(ids, d.add);
      } else if (!d.add) setSel([]);
    } else if (d.mode !== "probe" && d.moved) {
      commit(cur.current, d.mode === "move" ? "point" : d.mode === "pull" ? (d.k === "stereo" ? "add point" : d.k === "mid" || d.k === "side" ? "add Mid / Side pair" : "add Left / Right pair") : d.mode === "handle" ? "width" : "range");
      showTip(0, 0, null);
    }
    redraw();
  };
  const leave = () => {
    if (drag.current) return;
    hov.current = null;
    ghost.current = null;
    showTip(0, 0, null);
    redraw();
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = posOf(e);
    const h = hitTest(x, y);
    if (h.kind === "probe" || h.kind === "out") return;
    if (h.kind === "node") {
      const b = bands[h.i]!;
      if (!isCut(b)) commit(bands.map((q, i) => (i === h.i ? { ...q, gainDb: 0 } : q)), "gain");
      return;
    }
    if (h.kind === "empty" || h.kind === "line") addAt(x, y);
  };
  // ⌘-click: a narrow cut at the loudest frequency within a third of an octave (the artifact's).
  const peakCut = (x: number) => {
    if (!spectrum) return refuse("narrow cut", "⌘-click cuts the loudest frequency nearby: this strip has no audio to measure.");
    const f = F(x);
    const [c0, c1] = columnsAt(spectrum, p.playhead, rate);
    const { pm, ps } = planes(spectrum, c0, c1);
    const tot = new Float64Array(pm.length);
    for (let r = 0; r < tot.length; r++) tot[r] = pm[r]! + ps[r]!;
    const sm = smooth(tot, spectrum, opts.smooth);
    const a = Math.round(rowOfFreq(spectrum, f / 2 ** (1 / 3)));
    const z = Math.round(rowOfFreq(spectrum, f * 2 ** (1 / 3)));
    let best = -1;
    let bv = -1e9;
    for (let r = a; r <= z; r++) if (sm[r]! > bv) {
      bv = sm[r]!;
      best = r;
    }
    if (best < 0) return;
    const pf = rowFreq(spectrum, best);
    add({ kind: "peaking", freq: pf, q: qOfWidth(0.12), gainDb: -6 * armSign, on: true, ...(armPlace() ? { place: armPlace()! } : {}) }, "narrow cut", armSign === -1 ? 1 : 0);
    const px = X(pf);
    showTip(px, y0 + 20, `Narrow cut at ${fmtHz(pf)}`);
    window.setTimeout(() => showTip(0, 0, null), 1400);
  };
  // The wheel over a point changes its width (a cut's slope, a shelf's slope) and nothing else.
  const wacc = useRef(new Map<number, number>());
  const wheelLive = useRef<(e: WheelEvent) => boolean>(() => false);
  wheelLive.current = (e) => {
    const { x, y } = posOf(e);
    const h = hitTest(x, y);
    if (h.kind !== "node") return false;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const base = pending.current?.next ?? bands;
    const targets = selOk.includes(h.i) && selOk.length > 1 ? selOk : [h.i];
    const next = base.map((b, i) => {
      if (!targets.includes(i)) return b;
      if (isCut(b)) {
        const acc = (wacc.current.get(i) ?? 0) + dy;
        if (Math.abs(acc) >= 60) {
          wacc.current.set(i, 0);
          const s = [12, 24, 48] as const;
          const k = clamp(s.indexOf((b.slope ?? 24) as 12 | 24 | 48) + (acc < 0 ? -1 : 1), 0, 2);
          return { ...b, slope: s[k]! };
        }
        wacc.current.set(i, acc);
        return b;
      }
      const k = dy * 0.0016 * (e.altKey ? 0.3 : 1);
      if (b.kind === "peaking") return fit({ ...b, q: qOfWidth(clamp(octavesOfQ(b.q) * Math.exp(k), 0.05, 6)) });
      return fit({ ...b, q: clamp(b.q * Math.exp(-k), 0.3, 2) });
    });
    actUntil.current = performance.now() + 900;
    tip(3);
    const n = next[h.i]!;
    showTip(x, y, n.kind === "peaking" ? `Width ${+octavesOfQ(n.q).toFixed(2)} oct · ${barkSpan(n.freq, octavesOfQ(n.q))}` : isCut(n) ? `${n.slope ?? 24} dB per octave` : `Shelf slope ${+n.q.toFixed(2)}`);
    if (next.some((b, i) => b !== base[i])) soon(next, isCut(n) ? "slope" : "width");
    return true;
  };
  useEffect(() => {
    const c = cvs.current;
    if (!c) return;
    // React's wheel listener is passive: this one may keep the window from scrolling.
    const on = (e: WheelEvent) => {
      if (wheelLive.current(e)) e.preventDefault();
    };
    c.addEventListener("wheel", on, { passive: false });
    return () => c.removeEventListener("wheel", on);
  }, []);

  // ---- the right-click menu ----
  const openMenu = (x: number, y: number, h: Hit) => {
    setPop(null);
    const items: MenuItem[] = [];
    if (h.kind === "node" || h.kind === "handle" || h.kind === "marker") {
      const ids = selOk.includes(h.i) ? selOk : [h.i];
      if (!selOk.includes(h.i)) setSel([h.i]);
      const ss = ids.map((i) => bands[i]!);
      const ty = new Set(ss.map((b) => b.kind));
      const canD = ss.some(hasGain);
      const allCut = ss.every(isCut);
      items.push({ h: "Type" });
      for (const [k, l] of TYPES) items.push({ l, chk: ty.size === 1 && ty.has(k), f: () => setTypeOf(ids, k) });
      items.push({ sep: true }, { l: "Dynamic", chk: canD && ss.filter(hasGain).every((b) => !!b.dynamic), dis: !canD, f: () => toggleDynFor(ids) }, { l: "Solo", k: "S", chk: ids.every((i) => solo.includes(i)), f: () => { setSel(ids); setSolo(ids.every((i) => solo.includes(i)) ? [] : ids); } }, { l: "Mute", k: "M", chk: ss.every((b) => !b.on), f: () => { const v = !ss.every((b) => !b.on); commit(bands.map((b, i) => (ids.includes(i) ? { ...b, on: !v } : b)), v ? "mute point" : "unmute point"); } });
      items.push({ sep: true }, { h: "Placement" });
      const opts2: readonly (readonly ["stereo" | "ms" | "lr" | EqPlace, string])[] = allCut ? [["stereo", "Stereo"], ["mid", "Mid only"], ["side", "Side only"], ["left", "Left only"], ["right", "Right only"]] : [["stereo", "Stereo (both channels)"], ["ms", "Mid / Side pair"], ["lr", "Left / Right pair"]];
      for (const [v, l] of opts2) items.push({ l, chk: ss.every((b) => (allCut ? placeOf(b) === v : v === "stereo" ? placeOf(b) === "stereo" : v === "ms" ? placeOf(b) === "mid" || placeOf(b) === "side" : placeOf(b) === "left" || placeOf(b) === "right")), f: () => setPlaceOf(ids, v) });
      if (ss.some(isPair)) items.push({ l: "Swap the two images", f: () => { setSel(ids); swapImagesOf(ids); } });
      items.push({ sep: true }, { l: "Copy", k: "⌘C", f: () => { CLIP = ss; announce(ss.length > 1 ? `${ss.length} points copied` : "Point copied"); } }, { l: "Paste", k: "⌘V", dis: !CLIP.length, f: paste }, { l: "Delete", k: "⌫", f: () => remove(ids) });
    } else {
      const cx = clamp(x, x0, x1);
      items.push({ l: `Add point here${view === "stereo" ? "" : ` (${NAME[view]} view)`}`, f: () => addAt(cx, y) });
      const as = (place: EqPlace | undefined) => {
        const db = snapGain(D(y), opts.snapG, opts.detent, false) || 3;
        const f = snapFreq(F(cx), opts.snapF, false);
        const kind = newBandKind(f);
        add({ kind, freq: f, q: kind === "peaking" ? qOfWidth(1) : 0.71, gainDb: kind === "peaking" ? db : db * 2, on: true, ...(place ? { place } : {}) }, addWhat(place), 0);
      };
      if (view !== "stereo") items.push({ l: "Add as Stereo", f: () => as(undefined) });
      if (view === "stereo" || view === "left" || view === "right") items.push({ l: "Add as Mid / Side pair", f: () => as("mid") });
      if (view === "stereo" || view === "mid" || view === "side") items.push({ l: "Add as Left / Right pair", f: () => as("left") });
      items.push({ sep: true }, { l: "Paste", k: "⌘V", dis: !CLIP.length, f: paste }, { l: "Select all", k: "⌘A", dis: !bands.length, f: () => select([...bands.keys()]) }, { l: "Give every region the same room", dis: lens.sel === null, f: () => lensTo(null) });
    }
    setMenu({ x, y, items });
  };
  const toggleDynFor = (ids: readonly number[]) => {
    setSel([...ids]);
    // The same as the panel's Dynamic, on these points.
    const on = !ids.filter((i) => hasGain(bands[i]!)).every((i) => !!bands[i]!.dynamic);
    flush();
    let waits = false;
    const next = bands.map((b, i) => {
      if (!ids.includes(i) || !hasGain(b)) return b;
      if (!on) {
        if (b.dynamic) dynMemory.current.set(i, b.dynamic);
        return tidy({ ...b, dynamic: null });
      }
      if (b.dynamic) return b;
      const d = dynMemory.current.get(i) ?? EQ_DYN_DEFAULT;
      const thr = autoFor({ ...b, dynamic: d });
      if (thr === "measuring") waits = true;
      return tidy({ ...b, dynamic: { ...d, thresholdDb: typeof thr === "number" ? thr : d.thresholdDb } });
    });
    if (waits) return refuse("dynamic on", MEASURING);
    tip(3);
    commit(next, on ? "dynamic on" : "dynamic off");
  };
  const swapImagesOf = (ids: readonly number[]) => {
    flush();
    commit(bands.map((b, i) => (ids.includes(i) && isPair(b) ? { ...b, gainDb: -b.gainDb, ...(b.dynamic ? { dynamic: { ...b.dynamic, rangeDb: -b.dynamic.rangeDb } } : {}) } : b)), "swap the two images");
    announce("The two images swapped");
  };
  const menuEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const el = menuEl.current;
    if (el) {
      // Kept inside the graph.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      el.style.left = `${clamp(menu.x, 4, Math.max(4, W - w - 4))}px`;
      el.style.top = `${clamp(menu.y, 4, Math.max(4, H - h - 4))}px`;
      el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    }
    const away = (e: PointerEvent) => {
      if (!menuEl.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- keys on the graph (the artifact's) ----
  const keys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    // Esc closes a menu first, then the window (the owner's notes); a click on empty space lets go
    // of the points (the artifact's Esc does that first).
    if (e.key === "Escape") {
      if (menu || pop) {
        e.stopPropagation();
        setMenu(null);
        setPop(null);
      }
      return;
    }
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === "c" && selOk.length && !getSelection()?.toString()) {
        e.preventDefault();
        e.stopPropagation();
        copySel();
      } else if (k === "v" && CLIP.length) {
        e.preventDefault();
        e.stopPropagation();
        paste();
      } else if (k === "a") {
        e.preventDefault();
        e.stopPropagation();
        select([...bands.keys()]);
      }
      return;
    }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") && !selOk.length) return;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.code === "KeyM" && selOk.length && !e.altKey) {
      stop();
      toggleMute();
      return;
    }
    if (e.code === "KeyS" && selOk.length && !e.altKey) {
      stop();
      toggleSolo();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selOk.length) {
      stop();
      remove(selOk);
      return;
    }
    if (e.key === "Enter") {
      stop();
      addCentre();
      return;
    }
    if (e.key.startsWith("Arrow")) {
      stop();
      if (!selOk.length) {
        const ns = [...bands.keys()].sort((a, b) => bands[a]!.freq - bands[b]!.freq);
        if (ns.length) select([e.key === "ArrowLeft" || e.key === "ArrowDown" ? ns[0]! : ns[ns.length - 1]!]);
        return;
      }
      const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      const dy = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
      const fine = e.altKey;
      const base = pending.current?.next ?? bands;
      const next = base.map((b, i) => {
        if (!selOk.includes(i)) return b;
        let nb = b;
        if (dx) nb = { ...nb, freq: nb.freq * 2 ** (dx * (fine ? 1 / 48 : 1 / 12)) };
        if (dy && !isCut(nb)) nb = withG1(nb, g1Of(nb) + dy * (fine ? 0.1 : 0.5) * (isPair(nb) && dot === 1 ? -1 : 1));
        return fit(nb);
      });
      actUntil.current = performance.now() + 700;
      tip(2);
      soon(next, "point");
      return;
    }
    if ((e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_") && selOk.length) {
      stop();
      const k = e.key === "+" || e.key === "=" ? -0.12 : 0.12;
      const base = pending.current?.next ?? bands;
      soon(base.map((b, i) => {
        if (!selOk.includes(i)) return b;
        const kk = k * (e.altKey ? 0.3 : 1);
        if (b.kind === "peaking") return fit({ ...b, q: qOfWidth(clamp(octavesOfQ(b.q) * Math.exp(kk), 0.05, 6)) });
        if (isShelf(b)) return fit({ ...b, q: clamp(b.q * Math.exp(-kk), 0.3, 2) });
        return b;
      }), "width");
      return;
    }
    if (e.key === "Tab" && bands.length && selOk.length === 1) {
      const ns = [...bands.keys()].sort((a, b) => bands[a]!.freq - bands[b]!.freq);
      const j = ns.indexOf(selOk[0]!) + (e.shiftKey ? -1 : 1);
      if (j >= 0 && j < ns.length) {
        e.preventDefault();
        select([ns[j]!]);
      }
    }
  };

  // While the EQ is open the number keys pick its points (owner's notes, 2026-12-10): 1 the first,
  // 2 the second, and so on, wherever the focus is, except while typing in a field. Closed, the
  // keys are the Deck's set tiers again.
  const pick = useRef<(n: number) => void>(() => undefined);
  pick.current = (n) => {
    if (n > bands.length) {
      refuse(`point ${n}`, bands.length ? `This EQ has ${countText(bands.length, "point", "points")}: there is no point ${n}.` : "This EQ has no points yet: double-click the graph to add one.");
      return;
    }
    setSel([n - 1]);
    setDot(0);
    cvs.current?.focus();
  };
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (!d) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pick.current(Number(d[1]) || 10);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  // The selected point's chip is kept in view in the row of chips.
  const chipsEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selOk.length !== 1) return;
    chipsEl.current?.querySelector<HTMLElement>(`[data-point="${selOk[0]}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selOk.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- popovers: Presets and Options ----
  const presetBtn = useRef<HTMLButtonElement>(null);
  const gearBtn = useRef<HTMLButtonElement>(null);
  const popEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pop) {
      setPreview(null);
      return;
    }
    popEl.current?.querySelector<HTMLElement>("button, select, input")?.focus();
    const away = (e: PointerEvent) => {
      const tg = e.target as Node;
      if (popEl.current?.contains(tg) || presetBtn.current?.contains(tg) || gearBtn.current?.contains(tg)) return;
      setPop(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [pop]);
  const closePop = () => {
    const was = pop;
    setPop(null);
    (was === "presets" ? presetBtn : gearBtn).current?.focus();
  };
  const popKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closePop();
      return;
    }
    if (pop === "presets" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      e.stopPropagation();
      const bs = [...(popEl.current?.querySelectorAll<HTMLButtonElement>("button[role=menuitem]") ?? [])];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
    }
  };

  // ---- what the window shows ----
  const dlab = heardMode === "removed" || holding === "KeyD" ? `only what the EQ changes · ${LISTEN_N[listenNow]}` : "";
  const hearing = holding === "KeyD" ? "removed" : holding === "KeyB" ? "original" : heardMode;
  const banner = sweep
    ? `Sweep: ${sweep.mode === "difference" ? `hearing what a cut at ${fmtHz(sweep.freq)} would remove` : `hearing the sound with a cut at ${fmtHz(sweep.freq)}`}${hearing === "original" ? ", from the original" : ""}${listenNow !== "out" ? `, ${LISTEN_N[listenNow]} only` : ""}.`
    : listenNow !== "out" ? LISTEN_T[listenNow] : "";
  const tight = ti >= 0 ? bands[ti]! : null;
  const agOn = p.m.autoGain === true;
  const agDb = agOn && !host ? (p.autoGainDb?.(t.id, p.index) ?? 0) : null;
  const sgn = (v: number) => `${v >= 0 ? "+" : MINUS}${Math.abs(v).toFixed(2)}`;
  const regionLabel = (i: number, wpx: number) => [REGIONS[i]!, RSHORT[i]!, REGIONS[i]!.slice(0, 3)].find((nm) => nm.length * 6.4 < wpx - 6) ?? "";
  const zinfo = lens.sel !== null ? `${REGIONS[lens.sel]} has more room. Click it again for equal room.` : "Click a band under the graph to give it more room.";
  const sorted = [...bands.keys()].sort((a, b) => bands[a]!.freq - bands[b]!.freq);
  const kbd = (s: string): ReactNode => <kbd>{s}</kbd>;

  return (
    <div ref={root} className="md-geq" data-eq-point={sel.length === 1 ? sel[0] : undefined}>
      <div className="md-geq-bar" role="toolbar" aria-label="EQ">
        <button ref={presetBtn} type="button" className="md-pp-btn" data-testid="eq-presets" aria-haspopup="menu" aria-expanded={pop === "presets"} data-guide="eq-presets" onClick={() => setPop(pop === "presets" ? null : "presets")}>Presets ▾</button>
        <div className="md-pp-seg" role="group" aria-label="Setting A or B" data-guide="eq-ab">
          {(["A", "B"] as const).map((k) => (
            <button key={k} type="button" data-testid={`eq-ab-${k}`} aria-pressed={(p.m.setting ?? "A") === k} title={`Setting ${k}: two settings to compare; B starts as a copy of A`}
              onClick={() => {
                if ((p.m.setting ?? "A") === k) return;
                flush();
                setSel([]);
                if (solo.length) setSolo([]);
                p.onEdit(`EQ setting ${k} · ${t.name}`, (q) => switchEqSetting(q, t.id, p.m.id));
                announce(`Setting ${k}`);
              }}>{k}</button>
          ))}
        </div>
        <button type="button" className={`md-pp-btn${hearing === "original" ? " md-pp-bypass" : ""}`} data-testid="eq-bypass" aria-pressed={heardMode === "original"} data-guide="eq-bypass"
          title="Hear the original. Hold B for the same, for as long as you hold it; X switches." onClick={() => choose(heardMode === "original" ? null : "original")}>Bypass</button>
        {!host && (
          <label className="md-geq-chk" data-guide="auto-gain" title="Match level: the output is held as loud as the input, measured over the whole song, so you hear what the EQ does and not only that it got louder.">
            <input type="checkbox" data-testid="auto-gain" checked={agOn} onChange={(e) => p.onEdit(`Auto-gain ${e.currentTarget.checked ? "on" : "off"} · EQ · ${t.name}`, (q) => setModuleAutoGain(q, t.id, p.m.id, e.currentTarget.checked))} />
            Match level
            {agDb !== null && <output data-testid="auto-gain-db" className="md-geq-mono" aria-label={`Match level ${fmtDb(agDb)}`}>{fmtDb(agDb)}</output>}
          </label>
        )}
        <button type="button" className={`md-pp-btn${hearing === "removed" ? " md-pp-bypass" : ""}`} data-testid="eq-delta" aria-pressed={heardMode === "removed"} data-guide="eq-delta"
          title="Hear only what the EQ adds or removes. Hold D for the same." onClick={() => choose(heardMode === "removed" ? null : "removed")}>Delta</button>
        <span className="md-geq-dlab" aria-live="polite">{dlab}</span>
        <span style={{ flex: 1 }} />
        <div className="md-pp-seg" role="group" aria-label="Graph range" data-guide="eq-range">
          {RANGES.map((r) => <button key={r} type="button" data-testid={`eq-range-${r}`} aria-pressed={range === r} onClick={() => setRange(r)}>±{r}</button>)}
        </div>
        <button ref={gearBtn} type="button" className="md-pp-btn md-geq-gear" data-testid="eq-options" aria-label="Options" aria-haspopup="dialog" aria-expanded={pop === "options"} data-guide="eq-options" title="Options" onClick={() => setPop(pop === "options" ? null : "options")}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
        </button>
        {pop === "presets" && (
          <div ref={popEl} className="md-geq-pop md-glass md-geq-pmenu" role="menu" aria-label="Presets" onKeyDown={popKeys} onPointerLeave={() => setPreview(null)}>
            <h3>Presets</h3>
            {EQ_PRESETS.map((pr) => (
              <button key={pr.id} type="button" role="menuitem" className="md-geq-pitem" data-testid={`eq-preset-${pr.id}`}
                onPointerEnter={() => setPreview(presetPoints(pr))} onFocus={() => setPreview(presetPoints(pr))}
                onClick={() => { setPop(null); applyPreset(pr.id); cvs.current?.focus(); }}>
                <b>{pr.name}</b><span>{pr.tip}</span>
              </button>
            ))}
            <button type="button" role="menuitem" className="md-pp-btn md-pp-sm" data-testid="eq-start-over" onFocus={() => setPreview(null)} onPointerEnter={() => setPreview(null)}
              onClick={() => { setPop(null); startOver(); cvs.current?.focus(); }}>Start over: remove all points</button>
            {p.presets && t.id !== "master" && (
              <div className="md-geq-lib">
                <h3>Your presets</h3>
                <PresetRow presets={p.presets} hostId={t.id} moduleId={p.m.id} kind="eq" name="EQ" />
              </div>
            )}
          </div>
        )}
        {pop === "options" && (
          <div ref={popEl} className="md-geq-pop md-glass md-geq-gearp" role="dialog" aria-label="Options" onKeyDown={popKeys}>
            <div className="md-geq-mrow"><h3 style={{ marginRight: "auto" }}>Options</h3><button type="button" className="md-pp-btn md-pp-sm" onClick={closePop}>Close</button></div>
            <div className="md-geq-g2">
              <div className="md-geq-g1">
                <h3>Analyser</h3>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Analyser">
                  {([["pre", "Before"], ["post", "After"], ["both", "Both"]] as const).map(([k, l]) => <button key={k} type="button" data-testid={`eq-an-${k}`} aria-pressed={opts.an === k} onClick={() => setOpts({ an: k })}>{l}</button>)}
                </div>
                <label className="md-geq-mrow"><span className="md-geq-small">Smoothing</span>
                  <select value={opts.smooth} onChange={(e) => setOpts({ smooth: e.currentTarget.value as Opts["smooth"] })}>
                    <option value="3">⅓ octave</option><option value="6">⅙ octave</option><option value="12">1/12 octave</option>
                  </select>
                </label>
              </div>
              <div className="md-geq-g1">
                <h3>Snap</h3>
                <div className="md-geq-mrow"><span className="md-geq-small">Frequency</span>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Snap frequency">
                    {([["off", "Off"], ["notes", "Notes"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={opts.snapF === k} onClick={() => setOpts({ snapF: k })}>{l}</button>)}
                  </div>
                </div>
                <label className="md-geq-mrow"><span className="md-geq-small">Gain steps</span>
                  <select value={opts.snapG} onChange={(e) => setOpts({ snapG: e.currentTarget.value as SnapG })}>
                    <option value="off">Off</option><option value="0.5">0.5 dB</option><option value="1">1 dB</option><option value="3">3 dB</option>
                  </select>
                </label>
                <label className="md-geq-chk"><input type="checkbox" checked={opts.detent} onChange={(e) => setOpts({ detent: e.currentTarget.checked })} />A detent at 0 dB</label>
              </div>
            </div>
            <p className="md-geq-small">One phase mode for the whole EQ: zero latency, so Mid and Side always stay aligned. ⌘ while dragging lets go of the snapping.</p>
          </div>
        )}
      </div>

      <div className="md-geq-viewrow">
        <span className="md-geq-lbl">View</span>
        <div className="md-pp-seg" role="group" aria-label="View: which image you look at, and what a new point becomes" data-guide="eq-view">
          {VIEWS.map(([v, l]) => (
            <button key={v} type="button" data-testid={`eq-view-${v}`} aria-pressed={view === v} onClick={() => { setView(v); announce(`View: ${l}. ${VHINT[v]}`); }}>{l}</button>
          ))}
        </div>
        <span className="md-geq-lbl">Listen</span>
        <div className="md-pp-seg" role="group" aria-label="Listen: what playback plays" data-guide="eq-listen">
          {LISTENS.map(([v, l, k]) => (
            <button key={l} type="button" data-testid={`eq-listen-${v ?? "out"}`} aria-pressed={(listenLatched ?? null) === v} title={k ? `${l} only: hold ${k} to hear it for as long as you hold it` : undefined} onClick={() => pickListen(v)}>
              {l}{k && <kbd>{k}</kbd>}
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-tight" aria-pressed={!!tight} data-guide="eq-tight" title="Makes everything below 100 Hz mono, so the bass stays solid in mono: a low cut on the Side" onClick={toggleTight}>Tighten the low end</button>
        {tight && (
          <label className="md-geq-tightsl">
            <span className="md-geq-small">Below</span>
            <input type="range" min={0} max={1000} step={1} data-testid="eq-tight-freq" aria-label="Tighten below" aria-valuetext={fmtHz(tight.freq)}
              value={tightPos ?? tightOf(tight.freq)}
              onFocus={() => setTightPos(tightOf(tight.freq))}
              onBlur={() => setTightPos(null)}
              onChange={(e) => {
                // The slider stays where the hand puts it while it has the keyboard (the artifact's),
                // though the frequency is a whole hertz.
                const v = Number(e.currentTarget.value);
                setTightPos(v);
                soon(bands.map((b, i) => (i === ti ? { ...b, freq: Math.round(EQ_TIGHT[0] * (EQ_TIGHT[1] / EQ_TIGHT[0]) ** (v / 1000)) } : b)), "tighten below");
              }} />
            <output className="md-geq-mono">{fmtHz(tight.freq)}</output>
          </label>
        )}
      </div>
      <p className="md-geq-vhint">{VHINT[view]}{view === "stereo" ? "" : " Cuts may sit on one image only."}</p>

      <div ref={fill} className={`md-fill md-geq-gvw${listenNow !== "out" || sweep ? " md-geq-amber" : ""}`}>
        <canvas ref={cvs} className="md-graph" style={{ width: W, height: H }} tabIndex={0} role="application" data-testid="eq-graph" data-guide="eq-graph"
          aria-roledescription="equaliser graph"
          aria-label={`Equaliser graph with ${countText(bands.length, "point", "points")}. Double-click or press Return to add one; the points are listed below. Arrow keys move the selected point, plus and minus change its width. A Mid/Side or Left/Right point is two linked dots, equal and opposite.${lens.sel !== null ? ` ${REGIONS[lens.sel]} given more room.` : ""}${sweep ? ` Sweep at ${fmtHz(sweep.freq)}.` : ""}`}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={leave} onDoubleClick={dbl}
          onContextMenu={(e) => {
            e.preventDefault();
            const { x, y } = posOf(e);
            openMenu(x, y, hitTest(x, y));
          }}
          onKeyDown={keys} />
        <div ref={tipEl} className="md-geq-tip" role="presentation" hidden />
        {banner && <div className="md-geq-banner" role="status">{banner}</div>}
        {(hearing === "original" || hearing === "removed") && <div className="md-geq-hearl" role="status">{hearing === "removed" ? "Delta: what the EQ adds or removes" : "Original: the EQ is off"}</div>}
        {menu && (
          <div ref={menuEl} className="md-geq-ctx md-glass" role="menu" aria-label="Point menu"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setMenu(null);
                cvs.current?.focus();
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                const bs = [...(menuEl.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
                const i = bs.indexOf(document.activeElement as HTMLButtonElement);
                bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
              }
            }}>
            {menu.items.map((it, k) =>
              "sep" in it ? <hr key={k} /> : "h" in it ? <div key={k} className="md-geq-ch">{it.h}</div> : (
                <button key={k} type="button" role={it.chk === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={it.chk === undefined ? undefined : it.chk} disabled={it.dis}
                  onClick={() => { setMenu(null); it.f(); cvs.current?.focus(); }}>
                  <span>{it.l}</span>{it.k && <kbd>{it.k}</kbd>}
                </button>
              ),
            )}
          </div>
        )}
      </div>
      <div className="md-geq-regions" style={{ marginLeft: x0, width: pw }} role="group" aria-label="Room for a region: click one to give it more room" data-guide="eq-room">
        {REGIONS.map((r, i) => {
          const a = X(EDGES[i]!) - x0;
          const z = X(EDGES[i + 1]!) - x0;
          const on = lens.sel === i;
          return (
            <button key={r} type="button" className="md-geq-region" data-testid={`eq-region-${i}`} aria-pressed={on} aria-label={`${r}, ${fmtHz(EDGES[i]!)} to ${fmtHz(EDGES[i + 1]!)}`}
              title={`${r}, ${fmtHz(EDGES[i]!)} to ${fmtHz(EDGES[i + 1]!)}: ${REGION_TIPS[i]}. ${on ? "Click to give every band the same room again." : "Click to give this band more room."}`}
              style={{ left: a, width: Math.max(0, z - a), ["--rc" as string]: `var(${REGION_COLOUR[i]})` }}
              onClick={() => { lensTo(on ? null : i); announce(on ? "The whole range has equal room again" : `${r} now has more room`); }}>{regionLabel(i, z - a)}</button>
          );
        })}
      </div>
      <div className="md-geq-roomrow">
        <label className="md-geq-lbl" htmlFor="md-geq-room">Room for</label>
        <select id="md-geq-room" data-testid="eq-room" data-guide="eq-room" value={lens.sel === null ? "" : String(lens.sel)} onChange={(e) => lensTo(e.currentTarget.value === "" ? null : Number(e.currentTarget.value))}>
          <option value="">Equal for all</option>
          {REGIONS.map((r, i) => <option key={r} value={i}>{r} · {fmtHz(EDGES[i]!)} to {fmtHz(EDGES[i + 1]!)}</option>)}
        </select>
        <span className="md-geq-small" title={lens.sel !== null ? `${REGIONS[lens.sel]} has extra room; the rest of the range is squeezed to fit. Click the band again to give every band the same room.` : undefined}>{zinfo}</span>
        <span style={{ flex: 1 }} />
        <span className="md-geq-readout" data-testid="eq-readout" data-guide="eq-readouts">
          {readout ? (
            <>Correlation <b>{sgn(readout.rho)}</b> <span>(original {sgn(readout.rho0)})</span> · Low end <b>{sgn(readout.low)}</b> · Width <b>{Math.round(readout.side * 100)} %</b> · </>
          ) : null}
          Zero latency · 0 ms
        </span>
      </div>
      <div ref={chipsEl} className="md-geq-chips" role="group" aria-label="Points, low to high" data-guide="eq-chips">
        <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-add" title="Adds a point at 1 kHz" onClick={addCentre}>+ Add point</button>
        {sorted.map((i) => {
          const b = bands[i]!;
          const badge = layerBadge(b);
          return (
            <button key={i} type="button" className={`md-geq-cp${b.on ? "" : " md-geq-mu"}`} data-testid={`eq-chip-${i}`} data-point={i} aria-pressed={selOk.includes(i)}
              aria-label={`Point ${i + 1}: ${chipText(b)}${b.dynamic && hasGain(b) ? ", dynamic" : ""}${b.on ? "" : ", muted"}${solo.includes(i) ? ", soloed" : ""}`}
              style={{ ["--cc" as string]: `var(${REGION_COLOUR[regionOf(b.freq)]})` }}
              onClick={(e) => select([i], e.shiftKey || e.metaKey || e.ctrlKey)}>
              <span className="md-geq-no" aria-hidden="true" title={`Press ${(i + 1) % 10} to select it`}>{i + 1}</span>
              <i className={placeOf(b) === "side" || placeOf(b) === "right" ? "md-geq-d" : undefined} />{typeName(b.kind)}{badge && <b>{badge}</b>}
              <span className="md-geq-m">{fmtHz(b.freq)}{isCut(b) ? "" : ` · ${fmtDb(b.gainDb)}`}</span>
            </button>
          );
        })}
      </div>
      <div className={`md-geq-lower${canSweep ? "" : " md-geq-one"}`}>
        <EqPanel bands={bands} sel={selOk} dot={dot} view={view} tips={tips} solo={solo} levels={levels} playhead={p.playhead} playing={p.playing} moved={moved}
          soon={soon} now={(next, what) => { flush(); commit(next, what); }} onDynamic={toggleDyn} onMute={toggleMute} onSolo={toggleSolo} onDelete={() => remove(selOk)} onAuto={autoThr} />
        {canSweep && (
          <EqSweepCard spectrum={spectrum} facts={facts} rate={rate} ax={ax} sw={sw} on={!!sweep} set={setSweep} turn={turnSweep}
            commit={(kind) => {
              flush();
              p.onEqSweepCommit?.(kind, sw);
              announce(`${kind === "dynamic" ? "Dynamic" : "Static"} cut added at ${fmtHz(sw.freq)}.${sweep ? " The sweep stays on, so you can hear what is left." : ""}`);
            }} />
        )}
      </div>
      <p className="md-geq-help" title={`Space plays · Double-click to add a point · Drag the line to pull a point out · Mid/Side and Left/Right points move in pairs${canSweep ? " · Sweep: drag along the strip" : ""} · Scroll over a point to change its width · Hold B for the original, D for the difference · Right-click for more`}>
        Double-click adds · Drag the line to pull a point out · Scroll over a point: width · Hold {kbd("B")}: original, {kbd("D")}: difference · Right-click for more
      </p>
      <div className="md-sr" aria-live="polite">{said}</div>
    </div>
  );
}
