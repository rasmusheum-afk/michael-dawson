// Master Metrics' window after the owner's Master Metrics artifact (reference/demos/master-metrics.html;
// docs/spec/modules/metering.md, "The window"): the transport card (Play, the format, Mix or
// Reference, what is heard, the time, the status and the progress bar), then the metrics card under
// its teal rule: Profile, Reference, Vocal and Scope; what is read; the level-and-balance table with
// its typical-range tracks and the six tiles beside the stereo panel (goniometer, correlation and
// the three bands); the frequency stack (tonal balance, dynamics per band, resonances) on one axis
// with a shared cursor, its readout and the resonances found; and the timeline of short-term
// loudness, vocal against the rest and correlation, where a drag selects. It only reads: numbers
// set against typical ranges, never a verdict. The artifact's mixes are our formats (1 2 3); its B
// (mix or reference) is X here, with B held for the reference (B is always a hold); its section
// buttons are left out (a song has no fixed sections); its vocal stem is the channel or group bus
// chosen under Vocal, or the estimate. Everything here is view state except the vocal feed, the
// bypass and Remove, each one named step.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  activeMaster, barOfBeat, beatAt, beatTime, formatOf, groupsOf, MASTER_NAMES, metricsVocalOf, removeMasterModule, setFormat, setMasterBypass, setMetricsVocal,
  type Edit, type MetricsModule, type OutFormat, type Project,
} from "@md/project";
import { usePaint, useSize } from "./ChorusQuadBody.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { frameFor, useMovable } from "./movable.ts";
import { meqTime } from "./meqPaint.ts";
import {
  MET_BANDS, MET_BNAME, MET_GN, MET_MINUS, MET_PROFILE_IDS, MET_PROFILES, MET_ROWS, MET_SEGT, MET_TILES, metAOf, metFmt, metHz, metInR, metKde, metLanesOf, metRefScopes, metScopes, metSel, metSgn, metStats, metT3f, metTileText, metTileTyp, metTypicalCurve,
  type MetDMode, type MetProfileId, type MetScopeId, type MetSel, type MetW, type MetricsHear, type MetricsRefAction, type MetricsView,
} from "./metrics.ts";
import { MET_LP, MET_RP, MET_TL, metBandOfF, metFAt, metResGeo, metT3of, metTlT, metTlX, paintMetAxis, paintMetCorr, paintMetDyn, paintMetGon, paintMetRes, paintMetTimeline, paintMetTonal, type MetDistK } from "./metricsPaint.ts";

interface Props {
  readonly project: Project;
  readonly mod: MetricsModule;
  /** The readings, the reference and what is heard (null before the session has any). */
  readonly view: MetricsView | null;
  readonly masterState: "none" | "hatched" | "progress" | "solid";
  /** The format switch, which this window covers on the master strip. */
  readonly formats?: ReactNode;
  readonly playing: boolean;
  readonly playhead: number;
  onTogglePlay?(): void;
  onSeek?(at: number): void;
  /** Pick a reference track from the Library's References folder, or none (view state). */
  onRef?(a: MetricsRefAction): void;
  /** Hear the mix or the reference in its place (view state; refused in words before both are read). */
  onHear?(h: MetricsHear): void;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  onClose(): void;
}

type Range = readonly [number, number];
type Chip = "corr" | "lr" | "sm";
interface Look {
  readonly profile: MetProfileId;
  readonly scope: MetScopeId;
  readonly chip: Chip;
  readonly tilt: boolean;
  readonly dwin: MetW;
  readonly dmode: MetDMode;
  readonly sens: number;
}
/** The window's choices, kept while the page is open (the artifact's S: Streaming, Whole, bands
 *  show Correlation, compensated tonal balance, Peak per 400 ms, peaks above 5 dB). View state,
 *  never a step. */
let LOOK: Look = { profile: "stream", scope: "whole", chip: "corr", tilt: true, dwin: 4, dmode: "pk", sens: 5 };

const FN: Record<OutFormat, string> = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" };
const SCOPES: readonly (readonly [MetScopeId, string, string])[] = [["live", "Live", "L"], ["sel", "Selection", "S"], ["whole", "Whole song", "W"]];
const CHIPS: readonly (readonly [Chip, string])[] = [["corr", "Correlation"], ["lr", `L ${MET_MINUS} R`], ["sm", `S ${MET_MINUS} M`]];
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** A typical range's end as words: a true minus, no needless ".0". */
const short = (v: number) => {
  const s = metFmt(v, 2);
  return s.replace(/\.?0+$/, "");
};
const near = (a: number | null, f: number) => a !== null && Math.abs(Math.log2(a / f)) < 0.01;
/** The artifact's page column (1 040 px, 1 008 inside its padding) as a window, as the Maximizer's. */
const MET_WINDOW_W = 1034;
const FOCUSABLE = "button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex='-1'])";
const focusables = (root: HTMLElement | null): HTMLElement[] => (root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0) : []);

/** A value on its scale against the typical range (the artifact's track): the shaded zone is the
 *  range, the dot the value, hollow and amber-ringed when outside it, so the shape tells as well
 *  as the colour; its name says it in words. */
function Track(p: { readonly v: number | null; readonly r: Range; readonly typ: Range; readonly name: string; readonly text: string }) {
  const sp = p.r[1] - p.r[0];
  const a = clamp((p.typ[0] - p.r[0]) / sp, 0, 1);
  const b = clamp((p.typ[1] - p.r[0]) / sp, 0, 1);
  const v = p.v;
  const has = v !== null && v === v;
  const inside = has && metInR(v, p.typ);
  const range = `${short(p.typ[0])} to ${short(p.typ[1])}`;
  const words = has ? `${p.name} ${p.text}: ${inside ? "inside" : "outside"} the typical range, ${range}` : `${p.name}: no reading yet. Typical range ${range}`;
  return (
    <span className="md-mt-trk" role="img" aria-label={words} title={has ? (inside ? "Inside the typical range" : "Outside the typical range") : undefined}>
      <i style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
      {has && <b className={inside ? undefined : "md-mt-out"} style={{ left: `${clamp((v - p.r[0]) / sp, 0, 1) * 100}%` }} />}
    </span>
  );
}

export function MetricsWindow(p: Props) {
  const P = useRef(p);
  P.current = p;
  const mod = p.mod;
  const id = mod.id;
  const project = p.project;
  const rate = project.rate;
  const fmt = formatOf(project);
  const view = p.view;
  const box = useRef<HTMLDivElement>(null);
  // As large as the other big windows, but no wider than the artifact's page.
  const [frame] = useState(() => {
    const f = frameFor("big");
    const w = Math.min(f.w, MET_WINDOW_W);
    return { ...f, w, x: f.x + Math.round((f.w - w) / 2) };
  });
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  // It follows a smaller browser back into the page, as the other big windows do.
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

  // ---- the window's choices (view state) ----
  const [look, setLookState] = useState<Look>(LOOK);
  const setLook = (x: Partial<Look>) => setLookState((s) => (LOOK = { ...s, ...x }));
  const prof = MET_PROFILES[look.profile];
  const typ = useMemo(() => metTypicalCurve(prof), [prof]);

  // ---- the readings: the mix's, and the reference's read the same way ----
  const song = view?.song ?? null;
  const A = useMemo(() => (song ? metAOf(song) : null), [song]);
  const refSong = view?.ref?.song ?? null;
  const R = useMemo(() => (refSong ? metAOf(refSong) : null), [refSong]);
  const n = A ? A.nseg : 0;
  const dur = n * MET_SEGT;
  const start = view?.start ?? 0;
  const pos = A ? clamp((p.playhead - start) / rate, 0, dur) : 0;
  const [selRaw, setSelRaw] = useState<MetSel | null>(null);
  // A selection kept inside the song as it is now (a later reading may be shorter).
  const sel = useMemo(() => (selRaw && n ? metSel(selRaw.k0, selRaw.k1, n) : null), [selRaw, n]);
  const scope = look.scope;
  // Live: the numbers follow the playhead, worked out again every 200 ms of the song (the
  // artifact refreshes at most every 200 ms); the middle of every second segment.
  const tq = scope === "live" ? (Math.floor(pos / (2 * MET_SEGT)) * 2 + 0.5) * MET_SEGT : 0;
  const sx = useMemo(() => (A ? metScopes(A, scope, sel, tq) : null), [A, scope, sel, tq]);
  const stats = useMemo(() => (A && sx ? metStats(A, sx, look.dwin, look.dmode, look.sens) : null), [A, sx, look.dwin, look.dmode, look.sens]);
  const rsx = useMemo(() => (R ? metRefScopes(R, scope, sel, tq) : null), [R, scope, sel, tq]);
  const rstats = useMemo(() => (R && rsx ? metStats(R, rsx, look.dwin, look.dmode, look.sens) : null), [R, rsx, look.dwin, look.dmode, look.sens]);
  const distK = useMemo<readonly MetDistK[] | null>(() => (stats ? stats.dist.map((d) => ({ ...d, k: d.v.length ? metKde(d.v) : null })) : null), [stats]);
  const lanes = useMemo(() => (A ? metLanesOf(A) : null), [A]);
  const rlanes = useMemo(() => (R ? metLanesOf(R) : null), [R]);
  const estimate = A?.estimate ?? !metricsVocalOf(project, mod);
  // The project's bars inside the song, from its grid.
  const grid = project.grid;
  const bars = useMemo(() => {
    const out: { t: number; n: number }[] = [];
    if (!n) return out;
    const tm = { rate, grid };
    const b0 = Math.ceil(beatAt(tm, start) - 1e-9);
    const b1 = beatAt(tm, start + dur * rate);
    for (let k = b0; k <= b1 && out.length < 4000; k++) {
      const bb = barOfBeat(tm, k);
      if (bb.beat === 1) out.push({ t: (beatTime(tm, k) - start) / rate, n: bb.bar });
    }
    return out;
  }, [n, rate, grid, start, dur]);
  const barAt = (t: number) => barOfBeat({ grid }, Math.floor(beatAt({ rate, grid }, start + t * rate))).bar;

  // ---- the edits: one named step each ----
  const vocal = metricsVocalOf(project, mod);
  const groups = groupsOf(project);
  const stripName = (s: string) => project.tracks.find((t) => t.id === s)?.name ?? groups.find((g) => g.id === s)?.name ?? "that strip";
  const setVocal = (v: string | null) => P.current.onEdit(`Master Metrics · Vocal feed · ${v === null ? "estimate" : stripName(v)}`, (q) => setMetricsVocal(q, id, v));
  const pickFormat = (f: OutFormat) => {
    if (f === formatOf(P.current.project)) return;
    P.current.onEdit(`Format · ${FN[f]}`, (q) => setFormat(q, f));
  };

  // ---- what you hear: the mix, or the reference level-matched in its place (X; hold B) ----
  const hear = view?.hear ?? "mix";
  const hasRef = !!view?.ref;
  const heldB = useRef<MetricsHear | null>(null);
  const pressB = () => {
    if (heldB.current) return;
    heldB.current = P.current.view?.hear ?? "mix";
    P.current.onHear?.("ref");
  };
  const releaseB = () => {
    const was = heldB.current;
    if (!was) return;
    heldB.current = null;
    P.current.onHear?.(was);
  };
  const toggleHear = () => P.current.onHear?.((P.current.view?.hear ?? "mix") === "ref" ? "mix" : "ref");
  const refLabel = view?.ref?.label ?? "";
  const heard =
    hear === "ref" && hasRef
      ? `Hearing the reference, ${refLabel}, level-matched${view?.refGainDb != null ? ` (${metSgn(view.refGainDb, 1)} dB)` : ""}.`
      : hasRef
        ? "Hearing the mix. The reference plays level-matched."
        : "Hearing the mix at its real level.";

  // ---- the window's keys ----
  const setScope = (s: MetScopeId) => setLook({ scope: s });
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || el.closest(TYPING)) return;
    const digit = /^(?:Digit|Numpad)([1-3])$/.exec(e.code);
    const scopeKey = e.code === "KeyL" ? "live" : e.code === "KeyS" ? "sel" : e.code === "KeyW" ? "whole" : null;
    if (digit) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pickFormat((["mono", "stereo", "binaural"] as const)[Number(digit[1]) - 1]!);
    } else if (e.code === "KeyX") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toggleHear();
    } else if (e.code === "KeyB") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pressB();
    } else if (scopeKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) setScope(scopeKey);
    }
  };
  useEffect(() => {
    const dlg = box.current;
    if (!dlg) return;
    const on = (e: KeyboardEvent) => keyRef.current(e);
    const upKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyB" || !heldB.current) return;
      e.stopPropagation();
      releaseB();
    };
    const lost = () => releaseB();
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
  // A segment pressed with the pointer hands the focus to the window, as the artifact lets go of
  // it, so Space plays and the window's keys work at once; from the keyboard it stays put.
  const release0 = (e: { detail: number }) => {
    if (e.detail > 0) box.current?.focus({ preventScroll: true });
  };
  const segBtn = (on: boolean, label: ReactNode, onClick: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" aria-pressed={on} onClick={(e) => { onClick(); release0(e); }} {...extra}>{label}</button>
  );

  // ---- time ----
  const seek = (sec: number) => {
    if (!A || dur <= 0) return;
    P.current.onSeek?.(start + Math.round(clamp(sec, 0, dur) * rate));
  };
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

  // ---- status ----
  const masterBusy = p.masterState === "progress" || p.masterState === "hatched";
  const [status, st] = mod.bypass
    ? ["Bypassed", "ok"]
    : view?.failed
      ? [view.failed, "err"]
      : view?.busy || !view
        ? [masterBusy ? "Rendering the master…" : "Measuring…", "busy"]
        : view.ref?.busy
          ? ["Measuring the reference…", "busy"]
          : A
            ? ["Ready", "ok"]
            : ["Waiting for the master…", "busy"];
  const wait = mod.bypass ? "Bypassed: switch it on to read the master" : view?.failed ? "No reading: the status says why" : "Measuring…";

  // ---- what is read, in words (the artifact's look line) ----
  const others = activeMaster(project).filter((m) => m.kind !== "metrics");
  const chain = others.length ? `after ${others.map((m) => `the ${MASTER_NAMES[m.kind]}`).join(others.length === 2 ? " and " : ", ")}` : "with no other module on the master";
  const lookLine = mod.bypass
    ? "Bypassed: Master Metrics is not reading the master. Any numbers shown are its last reading."
    : `The master in ${FN[fmt]}, ${chain}, before the master fader, from the song's first clip to its end. ${
        vocal !== null
          ? `Vocal ${MET_MINUS} rest reads ${stripName(vocal)} as its solo sounds, against the rest of the mix before the master.`
          : `Vocal ${MET_MINUS} rest is estimated from the mid channel between 300 Hz and 3.4 kHz; choose the vocal's channel or group bus under Vocal for a true reading.`
      }`;

  // ---- the frequency stack's shared cursor (the artifact's S.cur, and S.lock on a pin) ----
  const [cur, setCur] = useState<number | null>(null);
  const [lock, setLock] = useState<number | null>(null);
  const curF = lock ?? cur;
  const fMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    setCur(x >= MET_LP && x <= r.width - MET_RP ? metFAt(x, r.width) : null);
  };
  const pinAt = (c: HTMLCanvasElement, e: { clientX: number; clientY: number }) => {
    if (!stats) return null;
    const r = c.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return metResGeo(r.width, r.height, stats.res, rstats?.res ?? null).pins.find((q) => Math.hypot(q.x - x, q.y - y) <= 11) ?? null;
  };
  const fClick = (res: boolean) => (e: RMouseEvent<HTMLCanvasElement>) => {
    const pin = res ? pinAt(e.currentTarget, e) : null;
    if (pin) {
      setLock((l) => (near(l, pin.f) ? null : pin.f));
      return;
    }
    if (lock !== null) setLock(null);
  };
  const fKey = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      // From where the cursor is, held or not; a held cursor moves too.
      setCur(clamp((curF ?? 1000) * Math.pow(2, (e.key === "ArrowRight" ? 1 : -1) / 6), 20, 20000));
      setLock(null);
    } else if (e.key === "Escape" && curF !== null) {
      e.stopPropagation();
      setCur(null);
      setLock(null);
    }
  };

  // ---- the canvases ----
  const cg = useRef<HTMLCanvasElement>(null);
  const cb = useRef<HTMLCanvasElement>(null);
  const ct = useRef<HTMLCanvasElement>(null);
  const cd = useRef<HTMLCanvasElement>(null);
  const cr = useRef<HTMLCanvasElement>(null);
  const cx = useRef<HTMLCanvasElement>(null);
  const cl = useRef<HTMLCanvasElement>(null);
  const sg = useSize(cg);
  const sb = useSize(cb);
  const st2 = useSize(ct);
  const sd = useSize(cd);
  const sr = useSize(cr);
  const sxz = useSize(cx);
  const sl = useSize(cl);
  const live = p.playing && A ? pos : null;
  const audio = view?.audio ?? null;
  usePaint(cg, (ps) => paintMetGon(ps, { audio, rate, t0: sx?.t0 ?? 0, t1: sx?.t1 ?? 0, live }), [sg.w, sg.h, audio, rate, sx?.t0, sx?.t1, live]);
  usePaint(cb, (ps) => paintMetCorr(ps, { st: stats?.stereo.corr ?? null, prof }), [sb.w, sb.h, stats, prof]);
  usePaint(ct, (ps) => paintMetTonal(ps, { typ, prof, tonal: stats?.tonal ?? null, ref: rstats?.tonal ?? null, comp: look.tilt, cur: curF, wait }), [st2.w, st2.h, typ, prof, stats, rstats, look.tilt, curF, wait]);
  usePaint(cd, (ps) => paintMetDyn(ps, { dist: distK, ref: rstats?.dist ?? null, prof, cur: curF, wait }), [sd.w, sd.h, distK, rstats, prof, curF, wait]);
  usePaint(cr, (ps) => paintMetRes(ps, { res: stats?.res ?? null, ref: rstats?.res ?? null, sens: look.sens, cur: curF, wait }), [sr.w, sr.h, stats, rstats, look.sens, curF, wait]);
  usePaint(cx, (ps) => paintMetAxis(ps, { cur: curF }), [sxz.w, sxz.h, curF]);
  usePaint(cl, (ps) => paintMetTimeline(ps, { lanes, ref: rlanes, prof, dur, bars, sel, live: scope === "live", pos, estimate, wait }), [sl.w, sl.h, lanes, rlanes, prof, dur, bars, sel, scope, pos, estimate, wait]);

  // ---- the timeline: drag to select (its edges move), click to seek, double-click clears ----
  const [tlHover, setTlHover] = useState<number | null>(null);
  const tl = useRef<{ mode: "l" | "r" | "new" | "maybe"; x0: number; t0: number; moved: boolean } | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const putSel = (k0: number, k1: number) => {
    if (!n) return;
    const s = metSel(k0, k1, n);
    selRef.current = s;
    setSelRaw(s);
    setScope("sel");
  };
  const clearSel = () => {
    setSelRaw(null);
    selRef.current = null;
    if (LOOK.scope === "sel") setScope("whole");
  };
  const tlAt = (c: HTMLCanvasElement, e: { clientX: number }) => {
    const r = c.getBoundingClientRect();
    return [e.clientX - r.left, r.width] as const;
  };
  const edgeAt = (x: number, w: number) => {
    const s = selRef.current;
    if (!s) return null;
    if (Math.abs(x - metTlX(s.k0 * MET_SEGT, w, dur)) <= 7) return "l";
    if (Math.abs(x - metTlX(s.k1 * MET_SEGT, w, dur)) <= 7) return "r";
    return null;
  };
  const tlApply = (x: number, w: number) => {
    const d = tl.current;
    const s = selRef.current;
    if (!d) return;
    const k = metTlT(x, w, dur) / MET_SEGT;
    if (d.mode === "l" && s) putSel(k, s.k1);
    else if (d.mode === "r" && s) putSel(s.k0, k);
    else if (d.mode === "new") {
      const a = d.t0 / MET_SEGT;
      putSel(Math.min(a, k), Math.max(a, k));
    }
  };
  // ⇧ ← → select from the playhead (the artifact selects with the pointer only): the end that
  // moved last moves on by half a second each press.
  const kb = useRef<{ anchor: number; focus: number; sel: MetSel } | null>(null);
  const tlKey = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (!A || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    e.stopPropagation();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    if (!e.shiftKey) {
      seek(pos + dir * 0.5);
      return;
    }
    const s = sel;
    let a = kb.current;
    if (!a || !s || a.sel.k0 !== s.k0 || a.sel.k1 !== s.k1) {
      const k = Math.floor(pos / MET_SEGT);
      a = s ? { anchor: dir > 0 ? s.k0 : s.k1, focus: dir > 0 ? s.k1 : s.k0, sel: s } : { anchor: k, focus: k, sel: { k0: -1, k1: -1 } };
    }
    const focus = clamp(a.focus + dir * 5, 0, n);
    const ns = metSel(Math.min(a.anchor, focus), Math.max(a.anchor, focus), n);
    kb.current = { anchor: a.anchor, focus, sel: ns };
    putSel(ns.k0, ns.k1);
  };

  // ---- the readouts ----
  const ro = !stats ? null : curF === null ? (
    <>Move the pointer over any panel to read all three at one frequency, or focus one and use ← →. Click a numbered pin, or a resonance below, to hold the cursor there.</>
  ) : (() => {
    const f = curF;
    const j = metT3of(f);
    const b = metBandOfF(f);
    const dev = stats.tonal[j]! - typ[j]!;
    const bd = stats.dist[b]!;
    const ex = stats.res.exc[clamp(Math.round(f / stats.res.df), 1, stats.res.exc.length - 1)]!;
    return (
      <>
        <b>{metHz(f)}</b> · third octave at {metHz(metT3f(j))}: <b>{metSgn(dev, 1)} dB</b> against typical{rstats ? ` (reference ${metSgn(rstats.tonal[j]! - typ[j]!, 1)})` : ""} · {MET_BNAME[b]} band {metHz(MET_BANDS[b]!)} to {metHz(MET_BANDS[b + 1]!)}: median <b>{metFmt(bd.q[2], 0)} dB</b>, spread <b>{metFmt(bd.spread, 0)} dB</b>{rstats ? ` (reference ${metFmt(rstats.dist[b]!.spread, 0)})` : ""} · resonance excess <b>{metSgn(ex, 1)} dB</b>
      </>
    );
  })();
  const tlro = (() => {
    if (!lanes || tlHover === null) {
      return sel ? (
        <>Selection <b>{(sel.k0 * MET_SEGT).toFixed(1)} to {(sel.k1 * MET_SEGT).toFixed(1)} s</b>. Drag its edges to adjust, double-click to clear.</>
      ) : (
        <>Drag across the timeline to select a section; every panel then reads it. On the timeline, ⇧ ← → select from the playhead.</>
      );
    }
    const k = clamp(Math.floor(tlHover / MET_SEGT), 0, n - 1);
    return (
      <>
        <b>{tlHover.toFixed(1)} s</b>, bar {barAt(tlHover)} · short-term <b>{metFmt(lanes.lufs[k])} LUFS</b> · vocal {MET_MINUS} rest{estimate ? " (estimated)" : ""} <b>{metSgn(lanes.vr[k])} LU</b> · correlation <b>{metSgn(lanes.corr[k], 2)}</b>
      </>
    );
  })();
  const ltnote = sx?.live
    ? "Each window ends at the playhead. Integrated runs from the start of the song. The dot sits on the typical range for the Integrated value."
    : "Level rows show the loudest window in the scope, balance rows the typical (median) window. Integrated covers the whole scope. The dot sits on the typical range; a hollow dot is outside it.";
  const showRef = !!R;
  const files = view?.files ?? [];
  const ref = view?.ref ?? null;
  const refNote = ref ? (ref.err ? `Could not read it: ${ref.err}` : ref.busy ? "Measuring…" : ref.note) : "";

  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin md-big md-mtwin${mod.bypass ? " md-off" : ""}`}
      style={{ left: mv.pos.x, top: mv.pos.y, ["--h" as string]: 48, ["--s" as string]: 60, width: frame.w, height: frame.h ?? undefined, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)" }}
      role="dialog"
      aria-label="Master Metrics, Master"
      data-guide="tile:metrics"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          // A cursor held by a peak lets go first; the next Esc closes.
          if (lock !== null) {
            setLock(null);
            return;
          }
          p.onClose();
          return;
        }
        if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const list = focusables(box.current);
          const act = document.activeElement;
          if (list.length && (e.shiftKey ? act === list[0] || act === box.current : act === list[list.length - 1])) {
            e.preventDefault();
            e.stopPropagation();
            list[e.shiftKey ? list.length - 1 : 0]!.focus();
          }
          return;
        }
        const field = (e.target as HTMLElement).closest("button, input, select, textarea, summary") !== null;
        if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window">
        <b>Master Metrics</b>
        <span className="md-chip">Master</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-pressed={mod.bypass} aria-label={mod.bypass ? "Bypassed: switch Master Metrics back on" : "On: bypass Master Metrics"} onClick={() => p.onEdit(`${mod.bypass ? "Unbypass" : "Bypass"} · Master Metrics · Master`, (q) => setMasterBypass(q, id, !mod.bypass))}>{mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Master Metrics" onClick={() => { p.onEdit("Remove · Master Metrics · Master", (q) => removeMasterModule(q, id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Master Metrics" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        <div className="md-mq md-mt">
          <section className="md-pp-card md-mq-bar md-mt-bar" aria-label="Transport and format" data-guide="met-transport">
            <button type="button" className="md-pp-btn md-pp-primary" data-testid="met-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
            {p.formats}
            {hasRef && (
              <div className="md-pp-seg" role="group" aria-label="What you hear" data-guide="met-hear">
                {segBtn(hear === "mix", "Mix", () => P.current.onHear?.("mix"), { "aria-keyshortcuts": "X", "data-testid": "met-hear-mix", title: "The mix as it plays (X switches)" })}
                {segBtn(hear === "ref", "Reference", () => P.current.onHear?.("ref"), { "aria-keyshortcuts": "X B", "data-testid": "met-hear-ref", title: "The reference in its place, level-matched to the mix (X switches; hold B)" })}
              </div>
            )}
            <span className="md-mq-heard" data-testid="met-heard" title={heard} aria-live="polite">{heard}</span>
            <span className="md-mx-tst">
              <span className="md-cq-time md-mq-time" data-testid="met-time">{A ? `${meqTime(pos)} / ${meqTime(dur)}` : meqTime(Math.max(0, (p.playhead - start) / rate))}</span>
              <span className="md-cq-status md-mq-status" role="status" data-s={st} data-testid="met-status" data-guide="met-status" title={status}>{status}</span>
            </span>
            <div
              className="md-st-prog"
              data-testid="met-prog"
              title="Click or drag to move the playhead; ← → 5 s, ⌥ 1 s, Home and End"
              role="slider"
              tabIndex={dur > 0 ? 0 : -1}
              aria-label="Playhead in the song"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(pos)}
              aria-valuetext={A ? `${meqTime(pos)} of ${meqTime(dur)}` : "No reading yet"}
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

          <section className="md-pp-card md-mt-card" aria-label="Metrics">
            <div className="md-mq-tb">
              <span className="md-mq-tbg" data-guide="met-profile">
                <span className="md-mq-lab" aria-hidden="true">Profile</span>
                <select aria-label="Profile: typical ranges to compare with" value={look.profile} data-testid="met-profile" onChange={(e) => setLook({ profile: e.currentTarget.value as MetProfileId })}>
                  {MET_PROFILE_IDS.map((k) => <option key={k} value={k}>{MET_PROFILES[k].name}</option>)}
                </select>
              </span>
              <span className="md-mq-tbg" data-guide="met-ref">
                <span className="md-mq-lab" aria-hidden="true">Reference</span>
                <select
                  aria-label="Reference track, level-matched to the mix"
                  value={ref?.id ?? ""}
                  data-testid="met-ref"
                  title={files.length ? "A track from the Library's References folder, read as the mix is and played level-matched to it" : "Put reference tracks in the Library's References folder"}
                  onChange={(e) => {
                    const fp = e.currentTarget.value;
                    const f = files.find((x) => x.fingerprint === fp);
                    if (!fp) p.onRef?.({ k: "clear" });
                    else if (f) p.onRef?.({ k: "pick", name: f.name, fingerprint: f.fingerprint });
                  }}
                >
                  <option value="">None</option>
                  {ref && !files.some((f) => f.fingerprint === ref.id) && <option value={ref.id}>{ref.label}</option>}
                  {files.map((f) => <option key={f.fingerprint} value={f.fingerprint}>{f.name}</option>)}
                  {!files.length && !ref && <option value="none-yet" disabled>No tracks in the References folder</option>}
                </select>
                {refNote && <span className={`md-mt-refnote${ref?.err ? " md-bad" : ""}`} data-testid="met-refnote">{refNote}</span>}
              </span>
              <span className="md-mq-tbg" data-guide="met-vocal">
                <span className="md-mq-lab" aria-hidden="true">Vocal</span>
                <select aria-label={`Vocal feed for Vocal ${MET_MINUS} rest`} value={vocal ?? ""} data-testid="met-vocal" onChange={(e) => setVocal(e.currentTarget.value || null)}>
                  <option value="">Estimate (no feed)</option>
                  {project.tracks.length > 0 && <optgroup label="Channels">{project.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
                  {groups.length > 0 && <optgroup label="Group buses">{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</optgroup>}
                </select>
              </span>
              <span className="md-mq-tbg" data-guide="met-scope">
                <span className="md-mq-lab" aria-hidden="true">Scope</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Scope: what the numbers cover">
                  {SCOPES.map(([k, l, key]) => segBtn(scope === k, l, () => setScope(k), { key: k, "aria-keyshortcuts": key, "data-testid": `met-scope-${k}` }))}
                </div>
              </span>
              <span className="md-mt-scopelab" data-testid="met-scopelab">{sx ? sx.label + (scope === "sel" && !sel ? " (drag on the timeline to select)" : "") : ""}</span>
            </div>
            {view?.message && <p className="md-mq-warn" data-testid="met-message">{view.message}</p>}
            <p className="md-mt-look" data-testid="met-look">{lookLine}</p>

            <div className="md-mt-top2">
              <div className="md-mt-lcol">
                <div className="md-mt-pnl" data-guide="met-table">
                  <h3>Level and balance</h3>
                  <div className="md-mt-tw">
                    <table className="md-mt-lt" data-testid="met-table" aria-label={`Level and balance, ${sx?.label ?? "waiting for a reading"}`}>
                      <thead>
                        <tr>
                          <th scope="col"><span className="md-sr">Measure</span></th>
                          <th scope="col" className="md-c100">100 ms</th>
                          <th scope="col">400 ms</th>
                          <th scope="col">3 s</th>
                          <th scope="col">Integrated</th>
                          <th scope="col" className="md-tk">Typical</th>
                          {showRef && <th scope="col">Ref</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {MET_ROWS.map((r) => {
                          const v = stats?.table[r.k] ?? null;
                          const f = r.sg ? metSgn : metFmt;
                          const est = (r.k === "vr" || r.k === "vbr") && estimate;
                          return (
                            <tr key={r.k} className={r.div ? "md-div" : undefined} data-k={r.k}>
                              <th scope="row" title={r.t}>
                                {r.l}
                                {est && <span className="md-mt-est" aria-hidden="true" title="Estimated: no vocal feed is chosen under Vocal">est.</span>}
                                {est && <span className="md-sr">, estimated</span>}
                              </th>
                              <td className="md-c100">{v ? f(v[0]) : "—"}</td>
                              <td>{v ? f(v[1]) : "—"}</td>
                              <td>{v ? f(v[2]) : "—"}</td>
                              <td className="md-tot">{v ? f(v[3]) : "—"}</td>
                              <td className="md-tk"><Track v={v ? v[3] : null} r={r.r} typ={prof[r.k]} name={`${r.l}, integrated,`} text={v ? f(v[3]) : "—"} /></td>
                              {showRef && <td className="md-rf">{rstats ? f(rstats.table[r.k][3]) : "—"}</td>}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="md-mt-cnote" data-testid="met-ltnote">{ltnote}</p>
                </div>
                <div className="md-mt-tiles" role="group" aria-label="Other readings" data-testid="met-tiles" data-guide="met-tiles">
                  {MET_TILES.map((x) => {
                    const v = stats ? stats.tiles[x.k] : null;
                    const txt = metTileText(x, v);
                    return (
                      <div key={x.k} className="md-mt-tile" data-k={x.k}>
                        <span className="md-mq-tl" title={x.t}>{x.l}</span>
                        <span className="md-mq-tv">{txt}</span>
                        <Track v={v} r={x.r} typ={metTileTyp(prof, x.k)} name={x.l} text={txt} />
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="md-mt-pnl md-mt-ster" data-guide="met-stereo">
                <h3>Stereo</h3>
                <canvas ref={cg} className="md-mt-gon" role="img" data-testid="met-gon" aria-label="Goniometer: left and right plotted at 45 degrees. A vertical line is mono, a horizontal spread is out of phase." />
                <canvas ref={cb} className="md-mt-cb" role="img" data-testid="met-corr" aria-label={`Correlation meter from ${MET_MINUS}1 to +1${stats ? `: ${metSgn(stats.stereo.corr.v, 2)}` : ""}`} />
                <div className="md-mt-chips3" data-testid="met-chips">
                  {[0, 1, 2].map((g) => {
                    const q = stats?.stereo.groups[g];
                    let txt = "—";
                    let out = false;
                    if (q) {
                      if (look.chip === "corr") {
                        txt = metSgn(q.corr.v, 2);
                        out = q.corr.v === q.corr.v && !metInR(q.corr.v, prof.gcorr[g]!);
                      } else txt = `${metSgn(look.chip === "lr" ? q.lr.v : q.sm.v, 1)} dB`;
                    }
                    return (
                      <div key={g} className="md-mt-chip3">
                        <span className="md-mq-tl">{MET_GN[g]}</span>
                        <span className={`md-mt-cv${out ? " md-mt-out" : ""}`} title={out ? "Outside the typical range" : undefined}>{txt}{out && <span className="md-sr">, outside the typical range</span>}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="md-mq-tbg md-mt-bands">
                  <span className="md-mq-lab" aria-hidden="true">Bands show</span>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Bands show: what the band chips read">
                    {CHIPS.map(([k, l]) => segBtn(look.chip === k, l, () => setLook({ chip: k }), { key: k, "data-testid": `met-chip-${k}` }))}
                  </div>
                </div>
              </div>
            </div>

            <div className="md-mt-stack" data-guide="met-cursor">
              <div className="md-mt-sp" data-guide="met-tonal">
                <div className="md-mt-sph">
                  <h3>Tonal balance</h3>
                  <label className="md-mq-amt md-mt-tilt"><input type="checkbox" checked={look.tilt} data-testid="met-tilt" onChange={(e) => setLook({ tilt: e.currentTarget.checked })} /> Compensate for the typical curve</label>
                  <span className="md-mt-legend md-mt-push" aria-hidden="true"><span><i />mix</span><span><i className="md-r" />reference</span><span><i className="md-t" />typical range</span><span><i className="md-w" />outside it</span></span>
                </div>
                <canvas ref={ct} className="md-mt-ct" tabIndex={0} role="application" data-testid="met-tonal" aria-label="Tonal balance per third octave, against the typical range. ← → move the shared frequency cursor a sixth of an octave; Esc clears it." onPointerMove={fMove} onPointerLeave={() => setCur(null)} onClick={fClick(false)} onKeyDown={fKey} />
              </div>
              <div className="md-mt-sp" data-guide="met-dyn">
                <div className="md-mt-sph">
                  <h3>Dynamics per band</h3>
                  <span className="md-mq-tbg">
                    <span className="md-mq-lab" aria-hidden="true">Peak per</span>
                    <select aria-label="Peak per: window for the dynamics" value={look.dwin} data-testid="met-dwin" onChange={(e) => setLook({ dwin: Number(e.currentTarget.value) as MetW })}>
                      <option value={1}>100 ms</option>
                      <option value={4}>400 ms</option>
                      <option value={30}>3 s</option>
                    </select>
                  </span>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Peak or RMS">
                    {segBtn(look.dmode === "pk", "Peak", () => setLook({ dmode: "pk" }), { "data-testid": "met-dmode-pk" })}
                    {segBtn(look.dmode === "rms", "RMS", () => setLook({ dmode: "rms" }), { "data-testid": "met-dmode-rms" })}
                  </div>
                  <span className="md-mt-sub">Each shape is how the level moves over time. Tall means dynamic, flat means held. The number is the spread in dB.</span>
                </div>
                <canvas ref={cd} className="md-mt-cd" tabIndex={0} role="application" data-testid="met-dyn" aria-label="Distribution of the level per window in eight frequency bands, with each band's spread in dB. ← → move the shared frequency cursor; Esc clears it." onPointerMove={fMove} onPointerLeave={() => setCur(null)} onClick={fClick(false)} onKeyDown={fKey} />
              </div>
              <div className="md-mt-sp" data-guide="met-res">
                <div className="md-mt-sph">
                  <h3>Resonances</h3>
                  <span className="md-mq-tbg">
                    <span className="md-mq-lab" aria-hidden="true">Show peaks above</span>
                    <select aria-label="Show peaks above" value={look.sens} data-testid="met-sens" onChange={(e) => setLook({ sens: Number(e.currentTarget.value) })}>
                      <option value={3}>3 dB</option>
                      <option value={5}>5 dB</option>
                      <option value={8}>8 dB</option>
                    </select>
                  </span>
                  <span className="md-mt-sub">Narrow peaks of the long-term spectrum against their surroundings</span>
                </div>
                <canvas
                  ref={cr}
                  className="md-mt-cr"
                  tabIndex={0}
                  role="application"
                  data-testid="met-res"
                  aria-label="Resonance excess in dB over frequency, with the peaks found numbered. ← → move the shared frequency cursor; Esc clears it."
                  onPointerMove={(e) => {
                    fMove(e);
                    e.currentTarget.style.cursor = pinAt(e.currentTarget, e) ? "pointer" : "";
                  }}
                  onPointerLeave={() => setCur(null)}
                  onClick={fClick(true)}
                  onKeyDown={fKey}
                />
              </div>
              <canvas ref={cx} className="md-mt-cx" aria-hidden="true" />
              <p className="md-mq-ro md-mt-ro" data-testid="met-ro" aria-live="polite">{ro}</p>
              <div className="md-mt-reslist" role="group" aria-label="Resonances found" data-testid="met-reslist" data-guide="met-reslist">
                {stats && (stats.res.list.length ? stats.res.list.slice(0, 6).map((it, i) => {
                  const steady = it.pers >= 0.6;
                  const on = near(lock, it.f);
                  return (
                    <button key={it.i} type="button" className={`md-mt-rchip${steady ? " md-steady" : ""}`} aria-pressed={on} title={`Hold the frequency cursor at ${metHz(it.f)}`} onClick={(e) => { setLock(on ? null : it.f); release0(e); }}>
                      <span className="md-mt-pin" aria-hidden="true">{i + 1}</span>
                      <span><span className="md-sr">Resonance {i + 1}: </span><b>{metHz(it.f)}</b> {metSgn(it.exc, 1)} dB{" "}<span className="md-mt-rs">{it.note} · Q {Math.round(it.q)} · {steady ? "steady, " : "comes and goes, "}{Math.round(it.pers * 100)}% of the time</span></span>
                    </button>
                  );
                }) : <span className="md-mq-note">No peaks above {look.sens} dB in this scope.</span>)}
              </div>
            </div>

            <div className="md-mt-sp" data-guide="met-timeline">
              <div className="md-mt-tlh">
                <h3>Timeline</h3>
                <span className="md-mt-sub">Drag to select a stretch, click to seek.</span>
                <button type="button" className="md-pp-btn md-pp-sm md-mt-push" disabled={!sel} data-testid="met-clear" onClick={(e) => { clearSel(); release0(e); }}>Clear selection</button>
              </div>
              <canvas
                ref={cl}
                className="md-mt-tl"
                tabIndex={0}
                role="application"
                data-testid="met-timeline"
                aria-label={`Timeline of short-term loudness, vocal against the rest and correlation. Drag to select a range, click to seek. ← → move the playhead half a second; ⇧ ← → select from it.${sel ? ` Selection ${(sel.k0 * MET_SEGT).toFixed(1)} to ${(sel.k1 * MET_SEGT).toFixed(1)} s.` : ""}`}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !A) return;
                  const [x, w] = tlAt(e.currentTarget, e);
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.currentTarget.focus({ preventScroll: true });
                  tl.current = { mode: edgeAt(x, w) ?? "maybe", x0: x, t0: metTlT(x, w, dur), moved: false };
                }}
                onPointerMove={(e) => {
                  const [x, w] = tlAt(e.currentTarget, e);
                  const d = tl.current;
                  if (d) {
                    if (!d.moved && Math.abs(x - d.x0) > 4) {
                      d.moved = true;
                      if (d.mode === "maybe") d.mode = "new";
                    }
                    if (d.moved) tlApply(x, w);
                    return;
                  }
                  e.currentTarget.style.cursor = edgeAt(x, w) ? "ew-resize" : "crosshair";
                  setTlHover(A && x >= MET_TL.LG ? metTlT(x, w, dur) : null);
                }}
                onPointerUp={(e) => {
                  const d = tl.current;
                  tl.current = null;
                  if (!d) return;
                  const [x, w] = tlAt(e.currentTarget, e);
                  // Where the pointer lets go, not the last move's (which may not be drawn yet).
                  if (d.moved) {
                    tlApply(x, w);
                    // The readout reads the selection made, not the hover from before it.
                    setTlHover(null);
                  } else if (d.mode === "maybe") seek(metTlT(x, w, dur));
                }}
                onPointerCancel={() => { tl.current = null; }}
                onPointerLeave={() => { if (!tl.current) setTlHover(null); }}
                onDoubleClick={clearSel}
                onKeyDown={tlKey}
              />
              <p className="md-mq-ro" data-testid="met-tlro" aria-live="polite">{tlro}</p>
            </div>
          </section>

          <div className="md-cq-help md-mq-help" data-guide="met-help">
            <span><kbd>Space</kbd> play</span>
            <span><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> format</span>
            <span><kbd>X</kbd> mix or reference</span>
            <span>Hold <kbd>B</kbd> for the reference</span>
            <span><kbd>L</kbd> <kbd>S</kbd> <kbd>W</kbd> scope</span>
            <span>Arrow keys move the frequency cursor</span>
            <span>Measured offline over the whole song from the master's render, after its modules and before the master fader. The typical ranges are illustrative placeholders, not measured from real releases. Loudness follows ITU-R BS.1770 (K-weighted, gated); true peak is an 8× oversampled estimate. Tonal balance is per third octave, aligned on the 250 Hz to 4 kHz average. Without a vocal feed, Vocal {MET_MINUS} rest is estimated from the mid channel between 300 Hz and 3.4 kHz.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
