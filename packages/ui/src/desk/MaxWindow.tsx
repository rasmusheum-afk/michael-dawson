// The Maximizer's window after the owner's Maximizer artifact (reference/demos/maximizer.html;
// docs/spec/modules/maximizer.md, "The window"): the transport card (Play, the format, Original or
// Maximized, What changed, what is heard, the time, the status and the progress bar), then the
// Maximizer card: Link, Presets and Feel; the Link note; the loudness graph (Lift, Squeeze and the
// push) and the peaks graph (the soft limiter), each with its readout; the three stage panels with
// their dials; the strip of loudness and gain over the song; the readouts and Match loudness when
// comparing. The artifact's B is X here (B is a hold), its fine key ⇧ is ⌥ (the DAW's fine key),
// and its Undo and Redo are the DAW's. Every change is one named step; a drag, a dial or a run of
// keys is one step when it ends.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  activeMaster, fixLoudness, formatOf, masterModulesFor, masterOf, maxPreset, MASTER_NAMES, MAX_LIMITS, MAX_LOUDNESS_DEFAULT, MAX_PRESETS, removeMasterModule, sameMaxLoudness, setFormat, setMasterBypass, setMasterLink, setMaximizerLoudness,
  type Edit, type MaximizerModule, type MaxLoudness, type MaxLoudnessPatch, type MaxPresetName, type MaxStage, type MaxTiming, type OutFormat, type Project,
} from "@md/project";
import { PanKnob } from "./PanKnob.tsx";
import { usePaint, useSize } from "./ChorusQuadBody.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { frameFor, useMovable } from "./movable.ts";
import { meqTime } from "./meqPaint.ts";
import { MAX_FEELS, maxAnyOn, maxLevQ, maxMatchDb, maxNum, maxPushNote, maxReadout1, maxReadout2, maxSgn, maxShown, maxTiles, type MaxReadout, type MaxRich } from "./max.ts";
import {
  g1lx, g1ly, g2lx, g2ly, inG1, inG2, maxGeo1, maxGeo2, maxHandles1, maxHandles2, maxHit, maxPx1, maxPx2, MAX_LV_MAX, MAX_LV_MIN, MAX_PUSH_X, MAX_PXMAX, MAX_PXMIN, MAX_STRIP, paintMaxLoud, paintMaxPeaks, paintMaxStrip, type MaxHandle, type MaxHandleId,
} from "./maxPaint.ts";

/** What the window lets you hear: the mix before the master, the maximized mix (matched to the
 *  input's loudness when `match`), or only what the master changes. View state, never a step. */
export interface MaxHear {
  readonly mode: "original" | "maximized" | "changed";
  readonly match: boolean;
}

interface Props {
  readonly project: Project;
  readonly mod: MaximizerModule;
  /** The last render's report for the format heard (null before one, or with the module bypassed). */
  readonly report: MaxReadout | null;
  readonly masterState: "none" | "hatched" | "progress" | "solid";
  /** The format switch, which this window covers on the master strip. */
  readonly formats?: ReactNode;
  readonly playing: boolean;
  readonly playhead: number;
  onTogglePlay?(): void;
  onSeek?(at: number): void;
  /** The stretch of the song the last master render read, in project samples (null before one). */
  readonly span: { readonly start: number; readonly end: number } | null;
  /** Why the last master render failed, or null. */
  readonly failed: string | null;
  onAudition?(h: MaxHear | null): void;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  /** Play a change's project while it lasts (null ends it); the step is kept when it ends. */
  onPreview(p: Project | null): void;
  onClose(): void;
}

const FN: Record<OutFormat, string> = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" };
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const tenth = (v: number) => Math.round(v * 10) / 10;
const hundredth = (v: number) => Math.round(v * 100) / 100;
const pc = (v: number) => `${Math.round(v)}%`;
const lu = (v: number) => `${maxNum(v, 0)} LUFS`;
const merged = (s: MaxLoudness, x: MaxLoudnessPatch): MaxLoudness => ({ feel: x.feel ?? s.feel, lift: { ...s.lift, ...x.lift }, squeeze: { ...s.squeeze, ...x.squeeze }, limit: { ...s.limit, ...x.limit } });

/** Match loudness when comparing: view state, kept while the page is open (the artifact's
 *  S.match, on at the start). */
const LOOK = { match: true };
/** The last analysis each module had in each format: while a render is made, or with the module
 *  bypassed, the window draws from it (the input's analysis belongs to the mix, not the settings). */
const SEEN = new Map<string, MaxReadout>();

/** What Tab reaches in the window: it goes round inside it, as the window covers the page. */
/** The artifact's page column (1 040 px, 1 008 inside its padding) as a window: its 1 008 px, the
 *  body's 12 px padding each side and the 1 px border. */
const MAX_WINDOW_W = 1034;
const FOCUSABLE = "button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex='-1'])";
const focusables = (root: HTMLElement | null): HTMLElement[] => (root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0) : []);

/** A handle and its value in words, for the graph's name (screen readers) and its steps. */
function handleWords(h: MaxHandle, s: MaxLoudness, push: number): string {
  switch (h.id) {
    case "lthr":
      return `Lift threshold, ${lu(s.lift.thr)}`;
    case "lamt":
      return `Lift amount, ${pc(s.lift.amt * 100)}`;
    case "lfloor":
      return `Lift floor, ${lu(s.lift.floor)}`;
    case "sthr":
      return `Squeeze threshold, ${lu(s.squeeze.thr)}`;
    case "samt":
      return `Squeeze amount, ${pc(s.squeeze.amt * 100)}`;
    case "push":
      return s.limit.mode === "target" ? `Target loudness, ${maxNum(s.limit.target, 1)} LUFS (push ${maxSgn(push, 1)} dB)` : `Push, ${maxSgn(s.limit.push, 1)} dB`;
    case "ceil":
      return `Ceiling, ${maxNum(s.limit.ceil, 1)} dBTP`;
    case "soft":
      return `Softness, ${pc(s.limit.soft * 100)} (a knee ${(10 * s.limit.soft).toFixed(1)} dB wide)`;
  }
}
/** The step's name for a handle. */
const STEP: Record<MaxHandleId, string> = { lthr: "Lift threshold", lamt: "Lift amount", lfloor: "Lift floor", sthr: "Squeeze threshold", samt: "Squeeze amount", push: "push", ceil: "Ceiling", soft: "Softness" };
const stepOf = (id: MaxHandleId, s: MaxLoudness) => (id === "push" ? (s.limit.mode === "target" ? "Target" : "Push") : STEP[id]);

const rich = (r: MaxRich) => r.map(([t, b], i) => (b ? <b key={i}>{t}</b> : <span key={i}>{t}</span>));

type Drag = { readonly key: "g1" | "g2"; readonly id: MaxHandleId; readonly base: { readonly push: number; readonly target: number }; readonly x0: number; readonly y0: number; moved: boolean };

export function MaxWindow(p: Props) {
  const P = useRef(p);
  P.current = p;
  const mod = p.mod;
  const id = mod.id;
  const project = p.project;
  const rate = project.rate;
  const fmt = formatOf(project);
  const box = useRef<HTMLDivElement>(null);
  // As large as the other big windows, but no wider than the artifact's page (a 1 040 px column,
  // 1 008 px inside its padding): wider, its graphs would float in half-empty panels.
  const [frame] = useState(() => {
    const f = frameFor("big");
    const w = Math.min(f.w, MAX_WINDOW_W);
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

  // ---- what is shown: the module's settings, or a change still being made ----
  const cur = mod.loudness ?? MAX_LOUDNESS_DEFAULT;
  const [draft, setDraftState] = useState<MaxLoudness | null>(null);
  const draftRef = useRef<MaxLoudness | null>(null);
  const setDraft = (s: MaxLoudness | null) => {
    draftRef.current = s;
    setDraftState(s);
  };
  const set = draft ?? cur;
  const seenKey = `${id}:${fmt}`;
  if (p.report) SEEN.set(seenKey, p.report);
  const a = p.report ?? SEEN.get(seenKey) ?? null;
  // The render's own numbers belong to what is shown only when it is the current one.
  const fresh = !!p.report && p.masterState === "solid" && !draft && !mod.bypass;
  const v = useMemo(() => (a ? maxShown(a, set, fresh) : null), [a, set, fresh]);
  const push = v ? v.push : 0;

  // ---- one step per change; a run of keys is kept when it ends ----
  const show = (s: MaxLoudness) => {
    setDraft(s);
    const r = setMaximizerLoudness(P.current.project, id, s, "lift");
    if (r.ok) P.current.onPreview(r.project);
  };
  const keep = (what: string, patch: MaxLoudnessPatch, who: MaxStage) => {
    setDraft(null);
    return P.current.onEdit(`Maximizer · ${what}`, (q) => setMaximizerLoudness(q, id, patch, who));
  };
  const pend = useRef<{ what: string; s: MaxLoudness; t: number } | null>(null);
  const flush = () => {
    const x = pend.current;
    if (!x) return;
    pend.current = null;
    window.clearTimeout(x.t);
    P.current.onPreview(null);
    // A run that ends where it began is no step.
    if (sameMaxLoudness(x.s, P.current.mod.loudness ?? MAX_LOUDNESS_DEFAULT)) setDraft(null);
    else keep(x.what, x.s, "lift");
  };
  const later = (what: string, s: MaxLoudness) => {
    if (pend.current && pend.current.what !== what) flush();
    if (pend.current) window.clearTimeout(pend.current.t);
    show(s);
    pend.current = { what, s, t: window.setTimeout(flush, 400) };
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  const commit = (what: string, patch: MaxLoudnessPatch, who: MaxStage) => {
    flush();
    return keep(what, patch, who);
  };
  const refuse = (what: string, reason: string) => P.current.onEdit(`Maximizer · ${what}`, () => ({ ok: false, reason }));
  /** A dial while it moves: the settings it makes, through the artifact's fixSet. */
  const knobPreview = (patch: MaxLoudnessPatch | null, who: MaxStage) => {
    if (!patch) {
      setDraft(null);
      P.current.onPreview(null);
      return;
    }
    show(fixLoudness(merged(cur, patch), who));
  };
  const linked = !masterOf(project).modules.find((x) => x.id === id)?.formats;
  const toggleLink = () => {
    flush();
    P.current.onEdit(`Maximizer · Link ${linked ? "off" : "on"}`, (q) => setMasterLink(q, id, !linked));
  };
  const pickFormat = (f: OutFormat) => {
    if (f === formatOf(P.current.project)) return;
    flush();
    P.current.onEdit(`Format · ${FN[f]}`, (q) => setFormat(q, f));
  };

  // ---- the graphs ----
  const w1 = useRef<HTMLDivElement>(null);
  const c1 = useRef<HTMLCanvasElement>(null);
  const w2 = useRef<HTMLDivElement>(null);
  const c2 = useRef<HTMLCanvasElement>(null);
  const sc = useRef<HTMLCanvasElement>(null);
  const s1 = useSize(w1);
  const s2 = useSize(w2);
  const s3 = useSize(sc);
  const G1 = maxGeo1(s1.w, s1.h);
  const G2 = maxGeo2(s2.w, s2.h);
  const [sel1, setSel1] = useState<MaxHandleId>("lthr");
  const [sel2, setSel2] = useState<MaxHandleId>("ceil");
  const [hov1, setHov1] = useState<{ x: number; y: number } | null>(null);
  const [hov2, setHov2] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const hs1 = v ? maxHandles1(set, v) : [];
  const hs2 = v ? maxHandles2(set) : [];
  const handles = (key: "g1" | "g2") => (key === "g1" ? hs1 : hs2);
  const posOf = (key: "g1" | "g2") => (key === "g1" ? (h: MaxHandle) => maxPx1(G1, h) : (h: MaxHandle) => maxPx2(G2, h));
  const setSel = (key: "g1" | "g2", h: MaxHandleId) => (key === "g1" ? setSel1(h) : setSel2(h));
  const selOf = (key: "g1" | "g2") => {
    const hs = handles(key);
    const s = key === "g1" ? sel1 : sel2;
    return hs.some((h) => h.id === s) ? s : (hs[0]?.id ?? null);
  };

  // ---- time: the stretch the master render read ----
  const sp = p.span;
  const dur = sp ? (sp.end - sp.start) / rate : 0;
  const pos = sp ? clamp((p.playhead - sp.start) / rate, 0, dur) : p.playhead / rate;
  const frac = sp && dur > 0 ? clamp(pos / dur, 0, 1) : null;
  const seek = (sec: number) => {
    if (!sp || dur <= 0) return;
    P.current.onSeek?.(sp.start + Math.round(clamp(sec, 0, dur) * rate));
  };

  const in1 = !!hov1 && inG1(G1, hov1.x, hov1.y);
  const in2 = !!hov2 && inG2(G2, hov2.x, hov2.y);
  usePaint(c1, (ps) => paintMaxLoud(ps, { G: G1, set, v, boot: p.failed ? "No render to read" : "Preparing…", sel: selOf("g1"), hoverX: in1 && !dragging ? hov1!.x : null, at: frac }), [s1.w, s1.h, set, v, sel1, in1, hov1?.x, dragging, frac, p.failed]);
  usePaint(c2, (ps) => paintMaxPeaks(ps, { G: G2, set, v, sel: selOf("g2"), hoverX: in2 && !dragging ? hov2!.x : null, at: frac }), [s2.w, s2.h, set, v, sel2, in2, hov2?.x, dragging, frac]);
  usePaint(sc, (ps) => paintMaxStrip(ps, { set, v, boot: p.failed ? "No render to read" : "Preparing…", dur, pos: sp ? pos : null, ...(mod.bypass ? { later: "limiter shown when the Maximizer is back on" } : {}) }), [s3.w, s3.h, set, v, dur, pos, sp, mod.bypass]);

  const at = (c: HTMLCanvasElement, e: { clientX: number; clientY: number }) => {
    const r = c.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  /** Where a drag puts its handle (the artifact's dragTo), on the settings as they stand, through
   *  its fixSet for the stage it belongs to. */
  const dragged = (d: Drag, x: number, y: number): { s: MaxLoudness; who: MaxStage } => {
    const b = draftRef.current ?? cur;
    const pu = b.limit.on ? push : 0;
    switch (d.id) {
      case "lthr":
        return { s: fixLoudness({ ...b, lift: { ...b.lift, thr: g1lx(G1, x) } }, "lift"), who: "lift" };
      case "sthr":
        return { s: fixLoudness({ ...b, squeeze: { ...b.squeeze, thr: g1lx(G1, x) } }, "squeeze"), who: "squeeze" };
      case "lfloor":
        return { s: fixLoudness({ ...b, lift: { ...b.lift, floor: g1lx(G1, x) } }, "lift"), who: "lift" };
      case "lamt":
        return { s: fixLoudness({ ...b, lift: { ...b.lift, amt: hundredth(clamp((g1ly(G1, y) - (b.lift.thr - 10) - pu) / 7.5, 0, 1)) } }, "lift"), who: "lift" };
      case "samt":
        return { s: fixLoudness({ ...b, squeeze: { ...b.squeeze, amt: hundredth(clamp((b.squeeze.thr + 10 + pu - g1ly(G1, y)) / 7.5, 0, 1)) } }, "squeeze"), who: "squeeze" };
      case "push": {
        const pn = g1ly(G1, y) - MAX_PUSH_X;
        const lim = b.limit.mode === "target" ? { ...b.limit, target: tenth(d.base.target + pn - d.base.push) } : { ...b.limit, push: tenth(pn) };
        return { s: fixLoudness({ ...b, limit: lim }, "limit"), who: "limit" };
      }
      case "ceil":
        return { s: fixLoudness({ ...b, limit: { ...b.limit, ceil: tenth(g2ly(G2, y)) } }, "limit"), who: "limit" };
      case "soft":
        return { s: fixLoudness({ ...b, limit: { ...b.limit, soft: hundredth(clamp((2 * (g2lx(G2, x) - b.limit.ceil)) / 10, 0, 1)) } }, "limit"), who: "limit" };
    }
  };
  const down = (key: "g1" | "g2") => (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e.currentTarget, e);
    e.currentTarget.focus({ preventScroll: true });
    const h = maxHit(handles(key), posOf(key), x, y);
    if (!h) return;
    flush();
    setSel(key, h.id);
    drag.current = { key, id: h.id, base: { push, target: set.limit.target }, x0: x, y0: y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.cursor = "grabbing";
    e.preventDefault();
  };
  const move = (key: "g1" | "g2") => (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e.currentTarget, e);
    (key === "g1" ? setHov1 : setHov2)({ x, y });
    const d = drag.current;
    if (d) {
      if (d.key !== key) return;
      // A click on a handle never nudges it: a drag starts 2 px from where it was pressed.
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 2) return;
      if (!d.moved) setDragging(true);
      d.moved = true;
      show(dragged(d, x, y).s);
      return;
    }
    const h = maxHit(handles(key), posOf(key), x, y);
    e.currentTarget.style.cursor = h ? (h.id === "lamt" || h.id === "samt" || h.id === "push" || h.id === "ceil" ? "ns-resize" : "ew-resize") : "crosshair";
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setDragging(false);
    e.currentTarget.style.cursor = "crosshair";
    if (!d.moved) return;
    // Where the pointer lets go, not the last move's draft (which may not be drawn yet).
    const r = dragged(d, ...at(e.currentTarget, e));
    P.current.onPreview(null);
    if (sameMaxLoudness(r.s, cur)) {
      setDraft(null);
      return;
    }
    keep(stepOf(d.id, r.s), r.s, r.who);
  };
  /** Double-click a handle to reset it to the artifact's starting value (Push and its target
   *  together), then fixSet as for Lift. */
  const dbl = (key: "g1" | "g2") => (e: RMouseEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e.currentTarget, e);
    const h = maxHit(handles(key), posOf(key), x, y);
    if (!h) return;
    const d = MAX_LOUDNESS_DEFAULT;
    const patch: MaxLoudnessPatch = {
      lthr: { lift: { thr: d.lift.thr } },
      lamt: { lift: { amt: d.lift.amt } },
      lfloor: { lift: { floor: d.lift.floor } },
      sthr: { squeeze: { thr: d.squeeze.thr } },
      samt: { squeeze: { amt: d.squeeze.amt } },
      push: { limit: { push: d.limit.push, target: d.limit.target } },
      ceil: { limit: { ceil: d.limit.ceil } },
      soft: { limit: { soft: d.limit.soft } },
    }[h.id];
    reset(stepOf(h.id, set), patch, "lift");
  };
  /** A double-click on a handle or a dial: back to the artifact's starting value, one step named
   *  as a reset; nothing when it is there already. */
  const reset = (name: string, patch: MaxLoudnessPatch, who: MaxStage) => {
    if (sameMaxLoudness(fixLoudness(merged(set, patch), who), cur)) return;
    commit(`reset ${name}`, patch, who);
  };
  /** The project holding what is shown, so a run of keys goes on from its last step. */
  const shownProject = (): Project => {
    const d = draftRef.current;
    const pp = P.current.project;
    if (!d) return pp;
    const r = setMaximizerLoudness(pp, id, d, "lift");
    return r.ok ? r.project : pp;
  };
  /** The arrows move the selected handle (the artifact's keys; ⌥ finer, as everywhere in the
   *  DAW); Enter or Space chooses the next one. A move a stop or a range end holds back is refused
   *  in words. */
  const graphKey = (key: "g1" | "g2") => (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey) return;
    const hs = handles(key);
    if (!hs.length) return;
    const hid = selOf(key)!;
    const k = e.key;
    if (k === "Enter" || k === " ") {
      const i = hs.findIndex((h) => h.id === hid);
      setSel(key, hs[(i + 1) % hs.length]!.id);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const dx = k === "ArrowRight" ? 1 : k === "ArrowLeft" ? -1 : 0;
    const dy = k === "ArrowUp" ? 1 : k === "ArrowDown" ? -1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const fine = e.altKey;
    const b = draftRef.current ?? set;
    let patch: MaxLoudnessPatch | null = null;
    if (hid === "lthr" && dx) patch = { lift: { thr: b.lift.thr + dx } };
    else if (hid === "sthr" && dx) patch = { squeeze: { thr: b.squeeze.thr + dx } };
    else if (hid === "lfloor" && dx) patch = { lift: { floor: b.lift.floor + dx } };
    else if (hid === "lamt" && dy) patch = { lift: { amt: hundredth(b.lift.amt + dy * (fine ? 0.01 : 0.05)) } };
    else if (hid === "samt" && dy) patch = { squeeze: { amt: hundredth(b.squeeze.amt + dy * (fine ? 0.01 : 0.05)) } };
    else if (hid === "push" && dy) patch = b.limit.mode === "target" ? { limit: { target: tenth(b.limit.target + dy * (fine ? 0.1 : 0.5)) } } : { limit: { push: tenth(b.limit.push + dy * (fine ? 0.1 : 0.5)) } };
    else if (hid === "ceil" && dy) patch = { limit: { ceil: tenth(b.limit.ceil + dy * (fine ? 0.1 : 0.2)) } };
    else if (hid === "soft" && dx) patch = { limit: { soft: hundredth(b.limit.soft + dx * (fine ? 0.01 : 0.05)) } };
    if (!patch) return;
    const what = stepOf(hid, b);
    const r = setMaximizerLoudness(shownProject(), id, patch, hid === "sthr" || hid === "samt" ? "squeeze" : "lift");
    if (!r.ok) {
      refuse(what, r.reason);
      return;
    }
    const next = masterModulesFor(r.project).find((m): m is MaximizerModule => m.id === id && m.kind === "maximizer")?.loudness;
    if (next) later(what, next);
  };
  const r1 = v ? maxReadout1(set, v, in1 ? clamp(g1lx(G1, hov1!.x), MAX_LV_MIN, MAX_LV_MAX) : null, frac !== null && v.p.lev.length ? Math.min(v.p.lev.length - 1, Math.floor(frac * v.p.lev.length)) : null, p.playing, "song") : [];
  const r2 = v ? maxReadout2(set, in2 ? clamp(g2lx(G2, hov2!.x), MAX_PXMIN, MAX_PXMAX) : null) : [];

  // ---- what you hear: Original or Maximized (X), hold B for the original, hold D or latch What
  // changed for only what the master changes; Match loudness when comparing (view state) ----
  const [ab, setAb] = useState<"a" | "b">("b");
  const [delta, setDelta] = useState(false);
  const [hold, setHold] = useState<"KeyB" | "KeyD" | null>(null);
  const [match, setMatchState] = useState(LOOK.match);
  const setMatch = (m: boolean) => setMatchState((LOOK.match = m));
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
  const rendered = !!p.report;
  const want = hold === "KeyD" || delta ? "d" : hold === "KeyB" || ab === "a" ? "a" : "b";
  // Before the first render there is no difference to play, so the original plays (the artifact).
  const variant = want === "d" && !rendered ? "a" : want;
  const hearKey = variant === "a" ? "original" : variant === "d" ? `changed:${match}` : match && rendered ? "maximized" : "";
  useEffect(() => {
    const h: MaxHear | null = hearKey === "original" ? { mode: "original", match: false } : hearKey.startsWith("changed") ? { mode: "changed", match: hearKey === "changed:true" } : hearKey === "maximized" ? { mode: "maximized", match: true } : null;
    P.current.onAudition?.(h);
  }, [hearKey]);
  useEffect(() => () => P.current.onAudition?.(null), []);
  const before = activeMaster(project).filter((m) => m.kind === "meq" || m.kind === "comp");
  const mb = p.report ? maxMatchDb(p.report) : 0;
  const heard =
    variant === "d"
      ? before.length ? "Hearing only what the master changes" : "Hearing only what the maximizer changes"
      : variant === "a"
        ? before.length ? "Hearing the original, before the master" : "Hearing the original"
        : mod.bypass
          ? "The Maximizer is bypassed"
          : !maxAnyOn(set)
            ? "All three stages are off"
            : rendered
              ? `Hearing the maximized mix${match ? `, matched ${mb > 0.05 ? "up" : "down"} by ${maxNum(Math.abs(mb), 1)} dB` : ", at its full level"}${before.length ? `, after ${before.map((m) => `the ${MASTER_NAMES[m.kind]}`).join(" and ")}` : ""}`
              : "Hearing the original while the first render finishes";

  // ---- the window's keys ----
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING) || el.closest("[role=menu]")) return;
    const digit = /^(?:Digit|Numpad)([1-3])$/.exec(e.code);
    if (digit && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pickFormat((["mono", "stereo", "binaural"] as const)[Number(digit[1]) - 1]!);
    } else if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        setAb((x) => (x === "a" ? "b" : "a"));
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
  // A segment pressed with the pointer hands the focus to the window, as the artifact lets go of
  // it, so Space plays and the window's keys work at once; from the keyboard it stays put.
  const release0 = (e: { detail: number }) => {
    if (e.detail > 0) box.current?.focus({ preventScroll: true });
  };

  // ---- status ----
  const busy = p.masterState === "progress" || p.masterState === "hatched";
  const [status, st] = p.failed ? [p.failed, "err"] : busy ? ["Rendering…", "busy"] : mod.bypass ? ["Bypassed", "ok"] : ["Ready", "ok"];

  // ---- presets, Feel and the limiter's mode ----
  const preset = (k: MaxPresetName) => {
    const name = MAX_PRESETS.find(([x]) => x === k)![1];
    if (k !== "off" && !a) {
      refuse(`preset ${name}`, `${name} sets its thresholds from where the mix sits, so it waits for the first render of the master.`);
      return;
    }
    commit(`preset ${name}`, maxPreset(k, set, (q) => maxLevQ(a!.levIn[1], q)), "lift");
  };
  // The artifact's Presets select, as a menu: its arrows move and Enter applies, so a preset is
  // never applied just by passing over it, and a letter goes to the item it starts.
  const [pmenu, setPmenu] = useState(false);
  const presetBtn = useRef<HTMLButtonElement>(null);
  const pmenuEl = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pmenu) return;
    pmenuEl.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (e: PointerEvent) => {
      const tg = e.target as Node;
      if (pmenuEl.current?.contains(tg) || presetBtn.current?.contains(tg)) return;
      setPmenu(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [pmenu]);
  const pmenuKeys = (e: RKeyboardEvent<HTMLDivElement>) => {
    const items = [...(pmenuEl.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (j: number) => {
      e.preventDefault();
      e.stopPropagation();
      items[(j + items.length) % items.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      presetBtn.current?.focus();
      setPmenu(false);
    } else if (e.key === "Tab") {
      // On past the menu, from its button.
      e.preventDefault();
      e.stopPropagation();
      const list = focusables(box.current).filter((x) => !pmenuEl.current?.contains(x));
      const b = list.indexOf(presetBtn.current!);
      (list[(b + (e.shiftKey ? -1 : 1) + list.length) % list.length] ?? presetBtn.current)?.focus();
      setPmenu(false);
    } else if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key.length === 1 && /\p{L}/u.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const c = e.key.toLowerCase();
      const starts = (b: HTMLButtonElement) => (b.textContent ?? "").toLowerCase().startsWith(c);
      const j = items.findIndex((b, n) => n > i && starts(b));
      const k = j >= 0 ? j : items.findIndex(starts);
      if (k >= 0) go(k);
      else e.stopPropagation();
    }
  };
  const setFeel = (f: MaxTiming) => {
    if (set.feel === f) return;
    commit(`Feel ${MAX_FEELS.find(([x]) => x === f)![1]}`, { feel: f }, "lift");
  };
  /** The artifact's mode switch: to Push, the push it uses now; to Target, the loudness the
   *  current render reached (when it is current). */
  const setMode = (m: "push" | "target") => {
    if (set.limit.mode === m) return;
    const carry = m === "push" ? (v ? { push: tenth(clamp(v.push, MAX_LIMITS.push[0], MAX_LIMITS.push[1])) } : {}) : v?.res ? { target: tenth(clamp(v.res.outLufs, MAX_LIMITS.target[0], MAX_LIMITS.target[1])) } : {};
    commit(`set by ${m === "push" ? "Push" : "Target"}`, { limit: { mode: m, ...carry } }, "limit");
  };
  const power = (stage: "lift" | "squeeze" | "limit", name: string) => {
    const on = !set[stage].on;
    commit(`${name} ${on ? "on" : "off"}`, stage === "lift" ? { lift: { on } } : stage === "squeeze" ? { squeeze: { on } } : { limit: { on } }, stage);
  };

  // ---- the readouts ----
  const tiles: readonly (readonly [string, string, string, boolean])[] = a && v ? maxTiles(a, set, v, match, mod.bypass) : ["Loudness, LUFS", "True peak, dBTP", "Loudness range, LU", "Peak to loudness, dB", "Limiter reduction, dB"].map((n) => [n, "…", "Arrives with the first render.", false] as const);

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
  const how1 = useId();
  const how2 = useId();
  const selWords = (key: "g1" | "g2") => {
    const s = selOf(key);
    const h = handles(key).find((x) => x.id === s);
    return h ? `. Selected: ${handleWords(h, set, push)}.` : "";
  };
  const g1Name = `Loudness curve${v ? selWords("g1") : ". It shows when the master has rendered."}`;
  const g2Name = `Peak curve of the soft limiter${!set.limit.on ? ". The limiter is off." : v ? selWords("g2") : ""}`;
  const stageCls = (on: boolean) => `md-mx-stage${on ? "" : " md-off"}`;

  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin md-big md-mxwin${mod.bypass ? " md-off" : ""}`}
      style={{ left: mv.pos.x, top: mv.pos.y, ["--h" as string]: 40, ["--s" as string]: 70, width: frame.w, height: frame.h ?? undefined, maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)" }}
      role="dialog"
      aria-label="Maximizer, Master"
      data-guide="tile:maximizer"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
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
        <b>Maximizer</b>
        <span className="md-chip">Master</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-pressed={mod.bypass} aria-label={mod.bypass ? "Bypassed: switch Maximizer back on" : "On: bypass Maximizer"} onClick={() => { flush(); p.onEdit(`${mod.bypass ? "Unbypass" : "Bypass"} · Maximizer · Master`, (q) => setMasterBypass(q, id, !mod.bypass)); }}>{mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Maximizer" onClick={() => { flush(); p.onEdit("Remove · Maximizer · Master", (q) => removeMasterModule(q, id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Maximizer" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        <div className="md-mq md-mx">
          <section className="md-pp-card md-mq-bar md-mx-bar" aria-label="Transport and format" data-guide="max-transport">
            <button type="button" className="md-pp-btn md-pp-primary" data-testid="max-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
            {p.formats}
            <div className="md-pp-seg" role="group" aria-label="Compare" data-guide="max-compare">
              {segBtn(variant === "a", "Original", () => { setAb("a"); setDelta(false); }, { "aria-keyshortcuts": "X B", "data-testid": "max-original", title: "The mix before the master (X compares; hold B)" })}
              {segBtn(variant === "b", "Maximized", () => { setAb("b"); setDelta(false); }, { "aria-keyshortcuts": "X", "data-testid": "max-maximized", title: "The mix through the master as rendered (X compares)" })}
            </div>
            <button type="button" className="md-pp-btn" aria-pressed={delta} aria-keyshortcuts="D" disabled={!rendered} data-testid="max-delta" data-guide="max-delta" title="Hold D, or click to latch: plays only the difference the maximizer makes" onClick={(e) => { setDelta(!delta); release0(e); }}>What changed</button>
            <span className="md-mq-heard" data-testid="max-heard" title={heard} aria-live="polite">{heard}</span>
            <span className="md-mx-tst">
              <span className="md-cq-time md-mq-time" data-testid="max-time">{sp ? `${meqTime(pos)} / ${meqTime(dur)}` : meqTime(pos)}</span>
              <span className="md-cq-status md-mq-status" role="status" data-s={st} data-testid="max-status" data-guide="max-status" title={status}>{status}</span>
            </span>
            <div
              className="md-st-prog"
              data-testid="max-prog"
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

          <section className="md-pp-card md-mx-card" aria-label="Maximizer">
            <div className="md-mq-tb">
              <button
                type="button"
                className="md-pp-btn md-pp-sm"
                aria-pressed={linked}
                data-testid="max-link"
                data-guide="master-link"
                aria-label={linked ? "Link on: one setting for all three formats. Turn Link off for Maximizer" : `Link off: ${fmt} has its own settings. Turn Link on for Maximizer`}
                title={linked ? "One set of settings for all three bounces (L)" : `Edits change ${fmt} only (L)`}
                aria-keyshortcuts="L"
                onClick={(e) => { toggleLink(); release0(e); }}
              >
                {linked ? "Link on" : "Link off"}
              </button>
              <span className="md-mx-presets" data-guide="max-presets">
                <button ref={presetBtn} type="button" className="md-mx-psel" aria-label="Presets" aria-haspopup="menu" aria-expanded={pmenu} data-testid="max-preset" title="All stages off, Clean, Glue or Loud: Clean, Glue and Loud set their thresholds from where this mix sits" onClick={() => setPmenu(!pmenu)}>
                  Presets…<svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                {pmenu && (
                  <div ref={pmenuEl} className="md-menu md-glass md-mx-pmenu" role="menu" aria-label="Presets" onKeyDown={pmenuKeys}>
                    {MAX_PRESETS.map(([k, l]) => (
                      <button key={k} type="button" role="menuitem" data-testid={`max-preset-${k}`} onClick={(e) => {
                        if (e.detail > 0) box.current?.focus({ preventScroll: true });
                        else presetBtn.current?.focus();
                        setPmenu(false);
                        preset(k);
                      }}>{l}</button>
                    ))}
                  </div>
                )}
              </span>
              <span className="md-mq-tbg" data-guide="max-feel">
                <span className="md-mq-lab">Feel</span>
                <div className="md-pp-seg md-pp-segmini" role="group" aria-label="How quickly the loudness detector and the limiter release respond" title="Tight reacts within a fifth of a second and lets the limiter recover fast. Slow averages over a second and releases gently.">
                  {MAX_FEELS.map(([f, l]) => segBtn(set.feel === f, l, () => setFeel(f), { key: f, "data-testid": `max-feel-${f}` }))}
                </div>
              </span>
            </div>
            <p className="md-mq-note" data-testid="max-lkdesc" data-guide="max-notes">{linked ? "One set of settings drives the mono, stereo and binaural bounces. Each is rendered on its own." : "Each bounce has its own settings. Turn Link on to share them again."}</p>

            <div className="md-mx-graphs">
              <div className="md-mx-gcol md-mx-g1">
                <div className="md-mx-gtitle" data-guide="max-loudness"><b>Loudness</b>Lift, Squeeze and push</div>
                <div className="md-mx-gwrap md-mx-sq" ref={w1} data-guide="max-loudness">
                  <span id={how1} hidden>Input level across, output level up. Press Enter or Space to choose the next handle, the arrow keys to move it, ⌥ finer. Drag a handle to move it; double-click one to reset it.</span>
                  <canvas
                    ref={c1}
                    tabIndex={0}
                    role="application"
                    aria-label={g1Name}
                    aria-describedby={how1}
                    data-testid="max-loud"
                    data-keys="alt-arrows"
                    onPointerDown={down("g1")}
                    onPointerMove={move("g1")}
                    onPointerUp={up}
                    onPointerCancel={up}
                    onPointerLeave={() => setHov1(null)}
                    onDoubleClick={dbl("g1")}
                    onKeyDown={graphKey("g1")}
                  />
                </div>
                <p className="md-mq-ro md-mx-ro" data-testid="max-ro1" data-guide="max-readout">{rich(r1)}</p>
              </div>
              <div className="md-mx-gcol md-mx-g2">
                <div className="md-mx-gtitle" data-guide="max-peaks"><b>Peaks</b>Soft limiter</div>
                <div className="md-mx-gwrap md-mx-pk" ref={w2} data-guide="max-peaks">
                  <span id={how2} hidden>Peak in across, peak out up. Press Enter or Space to choose the next handle, the arrow keys to move it, ⌥ finer. Drag a handle to move it; double-click one to reset it.</span>
                  <canvas
                    ref={c2}
                    tabIndex={0}
                    role="application"
                    aria-label={g2Name}
                    aria-describedby={how2}
                    data-testid="max-peaks"
                    data-keys="alt-arrows"
                    onPointerDown={down("g2")}
                    onPointerMove={move("g2")}
                    onPointerUp={up}
                    onPointerCancel={up}
                    onPointerLeave={() => setHov2(null)}
                    onDoubleClick={dbl("g2")}
                    onKeyDown={graphKey("g2")}
                  />
                </div>
                <p className="md-mq-ro md-mx-ro" data-testid="max-ro2" data-guide="max-readout">{rich(r2)}</p>
                <p className="md-mq-note" data-guide="max-notes">The soft shading along the axes shows where the song spends its time. The dot is the playhead. Loudness is measured over a short window (K-weighted, as in LUFS), so Lift and Squeeze follow how loud a passage feels. The limiter works on single peaks, so its ceiling gets its own graph.</p>
              </div>
            </div>

            <div className="md-mx-stages">
              <section className={stageCls(set.lift.on)} style={{ ["--sc" as string]: "var(--md-teal)" }} aria-label="Lift" data-guide="max-lift">
                <div className="md-mx-sh">
                  <h3>Lift</h3>
                  <button type="button" className="md-pp-btn md-pp-sm md-mx-pw" aria-pressed={set.lift.on} aria-label={set.lift.on ? "Lift on: switch it off" : "Lift off: switch it on"} title="Switch Lift on or off" data-testid="max-pw-lift" onClick={(e) => { power("lift", "Lift"); release0(e); }}>{set.lift.on ? "On" : "Off"}</button>
                  <span className="md-mx-sd">Upward compression: brings quiet passages up, and leaves anything under the floor alone.</span>
                </div>
                <div className="md-mx-knobs">
                  <PanKnob label="Amount" value={Math.round(set.lift.amt * 100)} min={0} max={100} step={1} def={50} fmt={pc} testId="max-k-lamt"
                    onPreview={(x) => knobPreview(x === null ? null : { lift: { amt: x / 100 } }, "lift")}
                    onCommit={(x) => commit("Lift amount", { lift: { amt: x / 100 } }, "lift")} name="Lift amount" onReset={() => reset("Lift amount", { lift: { amt: MAX_LOUDNESS_DEFAULT.lift.amt } }, "lift")} />
                </div>
                <details className="md-mx-more">
                  <summary>Threshold and floor</summary>
                  <div className="md-mx-knobs">
                    <PanKnob label="Threshold" value={set.lift.thr} min={MAX_LIMITS.liftThr[0]} max={MAX_LIMITS.liftThr[1]} step={1} def={-26} fmt={lu} testId="max-k-lthr"
                      onPreview={(x) => knobPreview(x === null ? null : { lift: { thr: x } }, "lift")}
                      onCommit={(x) => commit("Lift threshold", { lift: { thr: x } }, "lift")} name="Lift threshold" onReset={() => reset("Lift threshold", { lift: { thr: MAX_LOUDNESS_DEFAULT.lift.thr } }, "lift")} />
                    <PanKnob label="Floor" value={set.lift.floor} min={MAX_LIMITS.floor[0]} max={MAX_LIMITS.floor[1]} step={1} def={-42} fmt={lu} testId="max-k-lfloor"
                      onPreview={(x) => knobPreview(x === null ? null : { lift: { floor: x } }, "lift")}
                      onCommit={(x) => commit("Lift floor", { lift: { floor: x } }, "lift")} name="Lift floor" onReset={() => reset("Lift floor", { lift: { floor: MAX_LOUDNESS_DEFAULT.lift.floor } }, "lift")} />
                  </div>
                </details>
              </section>
              <section className={stageCls(set.squeeze.on)} style={{ ["--sc" as string]: "var(--md-orange)" }} aria-label="Squeeze" data-guide="max-squeeze">
                <div className="md-mx-sh">
                  <h3>Squeeze</h3>
                  <button type="button" className="md-pp-btn md-pp-sm md-mx-pw" aria-pressed={set.squeeze.on} aria-label={set.squeeze.on ? "Squeeze on: switch it off" : "Squeeze off: switch it on"} title="Switch Squeeze on or off" data-testid="max-pw-squeeze" onClick={(e) => { power("squeeze", "Squeeze"); release0(e); }}>{set.squeeze.on ? "On" : "Off"}</button>
                  <span className="md-mx-sd">Downward compression: eases loud passages down.</span>
                </div>
                <div className="md-mx-knobs">
                  <PanKnob label="Amount" value={Math.round(set.squeeze.amt * 100)} min={0} max={100} step={1} def={50} fmt={pc} testId="max-k-samt"
                    onPreview={(x) => knobPreview(x === null ? null : { squeeze: { amt: x / 100 } }, "squeeze")}
                    onCommit={(x) => commit("Squeeze amount", { squeeze: { amt: x / 100 } }, "squeeze")} name="Squeeze amount" onReset={() => reset("Squeeze amount", { squeeze: { amt: MAX_LOUDNESS_DEFAULT.squeeze.amt } }, "squeeze")} />
                </div>
                <details className="md-mx-more">
                  <summary>Threshold</summary>
                  <div className="md-mx-knobs">
                    <PanKnob label="Threshold" value={set.squeeze.thr} min={MAX_LIMITS.sqThr[0]} max={MAX_LIMITS.sqThr[1]} step={1} def={-20} fmt={lu} testId="max-k-sthr"
                      onPreview={(x) => knobPreview(x === null ? null : { squeeze: { thr: x } }, "squeeze")}
                      onCommit={(x) => commit("Squeeze threshold", { squeeze: { thr: x } }, "squeeze")} name="Squeeze threshold" onReset={() => reset("Squeeze threshold", { squeeze: { thr: MAX_LOUDNESS_DEFAULT.squeeze.thr } }, "squeeze")} />
                  </div>
                </details>
              </section>
              <section className={stageCls(set.limit.on)} style={{ ["--sc" as string]: "var(--md-pink)" }} aria-label="Limit" data-guide="max-limit">
                <div className="md-mx-sh">
                  <h3>Limit</h3>
                  <button type="button" className="md-pp-btn md-pp-sm md-mx-pw" aria-pressed={set.limit.on} aria-label={set.limit.on ? "Limit on: switch it off" : "Limit off: switch it on"} title="Switch the limiter on or off. Off also removes the push." data-testid="max-pw-limit" onClick={(e) => { power("limit", "Limit"); release0(e); }}>{set.limit.on ? "On" : "Off"}</button>
                  <span className="md-mx-sd">Soft limiter on true peaks, preceded by push gain or a loudness target.</span>
                </div>
                <div className="md-mx-lmode">
                  <span className="md-mq-lab">Set by</span>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Push by an amount, or aim for a loudness">
                    {segBtn(set.limit.mode === "push", "Push", () => setMode("push"), { "data-testid": "max-mode-push" })}
                    {segBtn(set.limit.mode === "target", "Target", () => setMode("target"), { "data-testid": "max-mode-target" })}
                  </div>
                </div>
                <div className="md-mx-knobs">
                  {set.limit.mode === "push" ? (
                    <PanKnob key="push" label="Push" value={set.limit.push} min={MAX_LIMITS.push[0]} max={MAX_LIMITS.push[1]} step={0.1} def={6} fmt={(x) => `${maxSgn(x, 1)} dB`} testId="max-k-push"
                      onPreview={(x) => knobPreview(x === null ? null : { limit: { push: tenth(x) } }, "limit")}
                      onCommit={(x) => commit("Push", { limit: { push: tenth(x) } }, "limit")} onReset={() => reset("Push", { limit: { push: MAX_LOUDNESS_DEFAULT.limit.push } }, "limit")} />
                  ) : (
                    <PanKnob key="target" label="Target" value={set.limit.target} min={MAX_LIMITS.target[0]} max={MAX_LIMITS.target[1]} step={0.1} def={-14} fmt={(x) => `${maxNum(x, 1)} LUFS`} testId="max-k-target"
                      onPreview={(x) => knobPreview(x === null ? null : { limit: { target: tenth(x) } }, "limit")}
                      onCommit={(x) => commit("Target", { limit: { target: tenth(x) } }, "limit")} onReset={() => reset("Target", { limit: { target: MAX_LOUDNESS_DEFAULT.limit.target } }, "limit")} />
                  )}
                  <PanKnob label="Ceiling" value={set.limit.ceil} min={MAX_LIMITS.ceil[0]} max={MAX_LIMITS.ceil[1]} step={0.1} def={-1} fmt={(x) => `${maxNum(x, 1)} dBTP`} testId="max-k-ceil"
                    onPreview={(x) => knobPreview(x === null ? null : { limit: { ceil: tenth(x) } }, "limit")}
                    onCommit={(x) => commit("Ceiling", { limit: { ceil: tenth(x) } }, "limit")} onReset={() => reset("Ceiling", { limit: { ceil: MAX_LOUDNESS_DEFAULT.limit.ceil } }, "limit")} />
                  <PanKnob label="Softness" value={Math.round(set.limit.soft * 100)} min={0} max={100} step={1} def={40} fmt={pc} testId="max-k-soft"
                    onPreview={(x) => knobPreview(x === null ? null : { limit: { soft: x / 100 } }, "limit")}
                    onCommit={(x) => commit("Softness", { limit: { soft: x / 100 } }, "limit")} onReset={() => reset("Softness", { limit: { soft: MAX_LOUDNESS_DEFAULT.limit.soft } }, "limit")} />
                </div>
                <p className="md-mx-pushnote" data-testid="max-pushnote">{maxPushNote(set, v)}</p>
              </section>
            </div>

            <div className="md-mx-strip" data-guide="max-strip">
              <canvas
                ref={sc}
                role="img"
                aria-label="Loudness in and out over the song, and the gain each stage applies. Click to move the playhead."
                data-testid="max-strip"
                onPointerDown={(e) => {
                  const b = e.currentTarget.getBoundingClientRect();
                  const t = (e.clientX - b.left - MAX_STRIP.L) / (b.width - MAX_STRIP.L - MAX_STRIP.R);
                  if (t >= 0 && t <= 1) seek(t * dur);
                }}
              />
            </div>
            <div className="md-mq-bottom">
              <div className="md-mq-tiles md-mx-tiles" role="group" aria-label="Readouts" data-testid="max-tiles" data-guide="max-tiles">
                {tiles.map(([n, val, sub, w]) => (
                  <div key={n} className="md-mq-tile"><span className="md-mq-tl">{n}</span><span className="md-mq-tv">{val}</span><span className={`md-mq-ts${w ? " md-warn" : ""}`}>{sub}</span></div>
                ))}
              </div>
              <div className="md-mq-outbox" data-guide="max-match">
                <label className="md-mq-match" title="Plays the maximized mix at the loudness of the mix going into it, so you compare the sound and not the level. Playback only: the bounce keeps its full level.">
                  <input type="checkbox" checked={match} data-testid="max-match" onChange={(e) => setMatch(e.currentTarget.checked)} />
                  Match loudness when comparing
                </label>
              </div>
            </div>
          </section>

          <div className="md-cq-help md-mq-help" data-guide="max-help">
            <span><kbd>Space</kbd> play</span>
            <span><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> format</span>
            <span><kbd>X</kbd> original or maximized</span>
            <span>Hold <kbd>B</kbd> for the original</span>
            <span>Hold <kbd>D</kbd> to hear what changed</span>
            <span><kbd>L</kbd> link</span>
            <span><kbd>⌘Z</kbd> undo</span>
            <span>Double-click a handle to reset it</span>
            <span>Rendered offline over the whole song. True peaks are estimated by 8× oversampling; other meters can read up to about 0.2 dB higher on very sharp transients. Binaural uses MIT KEMAR measurements (Gardner and Martin, MIT Media Lab, 1994) and needs headphones.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
