// Chorus's window after the owner's Quad Chorus artifact (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface";
// reference/demos/quad-chorus.html; docs/spec/modules/chorus.md). Laid out as the artifact: the
// presets and Detail; the timeline (the source, a level lane per module over its output, the
// Leslie's speed lane over its rotors); the transport (Play, Original, Chorus only, Mono, Match
// loudness, what is heard, the status); the four module cards (On, ← Feed, M, S, Trim, their view,
// their row and dials) beside the Blend pad and the frequency territory; the Negotiate strip
// (Centre, Separate, the delay overlap, Mono-safe and the fold-down, Mix and the cuts); the keys.
// Every change is one named step; no Apply. Original (X latches it, B holds it), Chorus only (D)
// and Mono (M) are view state.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type RefObject } from "react";
import { auxNode } from "@md/graph";
import {
  CHORUS_MAX_NODES, CHORUS_PRESETS, chorusNote, chorusPreset, chorusPresetOf, newChorusTake, nextChorusSeed, patchChorusQuad, refuse, setChorusQuad, splitChorusSpeed,
  type ChorusModule, type ChorusNode, type ChorusQuad, type ChorusQuadPatch, type ChorusSeg, type Edit, type Project,
} from "@md/project";
import { TYPING } from "./LoomCompBody.tsx";
import { PanKnob } from "./PanKnob.tsx";
import {
  blendShares, cabinet, clamp, CQ_COLOURS, CQ_NAMES, cumNodes, moveBoundary, paintChoir, paintDoubler, paintLeslie, paintPad, paintSweep, paintTerritory, paintTimeline, pchipN, SPEED_NAMES, terrV, terrX, terrY, timelineHit, TL, TLAB, tU, tX, yDb,
  type Paint, type SweepView,
} from "./chorusPaint.ts";
import { paintSetup, type WinProps } from "./windows.tsx";

type Q = ChorusQuad;
type E = 0 | 1 | 2 | 3;
const MODS: readonly E[] = [0, 1, 2, 3];
const IDS = ["dbl", "cho", "chr", "les"] as const;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const sgn = (v: number, d: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
const fmtT = (s: number) => {
  const t = Math.max(0, s);
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
};
const panFmt = (v: number) => (Math.abs(v) < 0.03 ? "Centre" : `${Math.round(Math.abs(v) * 100)}% ${v < 0 ? "L" : "R"}`);
const four = <T,>(a: readonly T[], e: number, x: T) => a.map((y, i) => (i === e ? x : y)) as unknown as readonly [T, T, T, T];
const flat = (): readonly ChorusNode[] => [{ u: 0, db: 0 }, { u: 1, db: 0 }];
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** A dial of a module card (the artifact's `specs`): what it reads, what it changes, its range. */
interface Spec {
  readonly label: string;
  get(s: Q): number;
  patch(v: number): ChorusQuadPatch;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly log?: boolean;
  readonly bi?: boolean;
  readonly def: number;
  fmt(v: number, s: Q, bpm: number): string;
  /** Under Detail (the artifact's Detailed view). */
  readonly adv?: boolean;
  /** Only in this Doubler mode. */
  readonly mode?: "tape" | "natural";
}

const SPECS: Readonly<Record<E, readonly Spec[]>> = {
  0: [
    { label: "Delay", get: (s) => s.dbl.delay, patch: (v) => ({ dbl: { delay: v } }), min: -40, max: 90, step: 1, bi: true, def: 28, fmt: (v) => `${v.toFixed(0)} ms` },
    { label: "Wow", get: (s) => s.dbl.wow, patch: (v) => ({ dbl: { wow: v } }), min: 0, max: 40, step: 0.5, def: 10, mode: "tape", fmt: (v) => `${v.toFixed(1)} ¢` },
    { label: "Wow rate", get: (s) => s.dbl.rate, patch: (v) => ({ dbl: { rate: r3(v) } }), min: 0.1, max: 2, log: true, def: 0.6, mode: "tape", adv: true, fmt: (v) => `${v.toFixed(2)} Hz` },
    { label: "Flutter", get: (s) => s.dbl.flutter, patch: (v) => ({ dbl: { flutter: v } }), min: 0, max: 12, step: 0.5, def: 2, mode: "tape", adv: true, fmt: (v) => `${v.toFixed(1)} ¢` },
    { label: "Scatter", get: (s) => s.dbl.scatter, patch: (v) => ({ dbl: { scatter: v } }), min: 0, max: 60, step: 1, def: 25, mode: "natural", fmt: (v) => `±${v.toFixed(0)} ms` },
    { label: "Slew", get: (s) => s.dbl.slew, patch: (v) => ({ dbl: { slew: v } }), min: 50, max: 600, step: 10, def: 200, mode: "natural", adv: true, fmt: (v) => `${v.toFixed(0)} ms` },
    { label: "Age", get: (s) => s.dbl.age, patch: (v) => ({ dbl: { age: v } }), min: 0, max: 1, step: 0.01, def: 0.25, fmt: pct },
    { label: "Pan", get: (s) => s.dbl.pan, patch: (v) => ({ dbl: { pan: v } }), min: -1, max: 1, step: 0.01, bi: true, def: 0.6, fmt: panFmt },
  ],
  1: [
    { label: "Voices", get: (s) => s.cho.voices, patch: (v) => ({ cho: { voices: v } }), min: 2, max: 24, step: 1, def: 8, fmt: (v) => v.toFixed(0) },
    { label: "Detune", get: (s) => s.cho.detune, patch: (v) => ({ cho: { detune: v } }), min: 0, max: 40, step: 0.5, def: 12, fmt: (v) => `${v.toFixed(1)} ¢` },
    { label: "Timing", get: (s) => s.cho.scatter, patch: (v) => ({ cho: { scatter: v } }), min: 0, max: 60, step: 1, def: 22, fmt: (v) => `${v.toFixed(0)} ms` },
    { label: "Vibrato", get: (s) => s.cho.vib, patch: (v) => ({ cho: { vib: v } }), min: 0, max: 40, step: 0.5, def: 10, fmt: (v) => `${v.toFixed(1)} ¢` },
    { label: "Vib rate", get: (s) => s.cho.vibRate, patch: (v) => ({ cho: { vibRate: v } }), min: 3, max: 8, step: 0.1, def: 5.6, adv: true, fmt: (v) => `${v.toFixed(1)} Hz` },
    { label: "Formant", get: (s) => s.cho.formant, patch: (v) => ({ cho: { formant: v } }), min: 0, max: 6, step: 0.1, def: 1.5, fmt: (v) => `±${v.toFixed(1)} st` },
    { label: "Width", get: (s) => s.cho.width, patch: (v) => ({ cho: { width: v } }), min: 0, max: 1, step: 0.01, def: 0.8, fmt: pct },
    { label: "Air", get: (s) => s.cho.air, patch: (v) => ({ cho: { air: v } }), min: 0, max: 6, step: 0.1, def: 1, adv: true, fmt: (v) => `+${v.toFixed(1)} dB` },
  ],
  2: [
    { label: "Rate", get: (s) => s.chr.rate, patch: (v) => ({ chr: { rate: r3(v) } }), min: 0.05, max: 8, log: true, def: 0.7, fmt: (v, s, bpm) => (s.chr.sync ? chorusNote(v, bpm).name : `${v.toFixed(2)} Hz`) },
    { label: "Depth", get: (s) => s.chr.depth, patch: (v) => ({ chr: { depth: v } }), min: 0.2, max: 8, step: 0.05, def: 2.5, fmt: (v) => `${v.toFixed(2)} ms` },
    { label: "Delay", get: (s) => s.chr.delay, patch: (v) => ({ chr: { delay: v } }), min: 3, max: 30, step: 0.5, def: 13, fmt: (v) => `${v.toFixed(1)} ms` },
    { label: "Voices", get: (s) => s.chr.voices, patch: (v) => ({ chr: { voices: v } }), min: 1, max: 4, step: 1, def: 2, fmt: (v) => v.toFixed(0) },
    { label: "Stereo", get: (s) => s.chr.stereo, patch: (v) => ({ chr: { stereo: v } }), min: 0, max: 1, step: 0.01, def: 1, fmt: pct },
    { label: "Colour", get: (s) => s.chr.colour, patch: (v) => ({ chr: { colour: v } }), min: 0, max: 1, step: 0.01, def: 0.25, fmt: pct },
    { label: "Feedback", get: (s) => s.chr.feedback, patch: (v) => ({ chr: { feedback: v } }), min: -0.6, max: 0.6, step: 0.01, bi: true, def: 0, adv: true, fmt: (v) => sgn(v, 2) },
  ],
  3: [
    { label: "Inertia", get: (s) => s.les.inertia, patch: (v) => ({ les: { inertia: r3(v) } }), min: 0.3, max: 3, log: true, def: 1, fmt: (v) => `×${v.toFixed(2)}` },
    { label: "Horn / drum", get: (s) => s.les.balance, patch: (v) => ({ les: { balance: v } }), min: -1, max: 1, step: 0.01, bi: true, def: 0, fmt: (v) => (Math.abs(v) < 0.03 ? "Even" : `${v > 0 ? "Horn +" : "Drum +"}${Math.round(Math.abs(v) * 6)} dB`) },
    { label: "Drive", get: (s) => s.les.drive, patch: (v) => ({ les: { drive: v } }), min: 0, max: 1, step: 0.01, def: 0.2, fmt: pct },
    { label: "Crossover", get: (s) => s.les.xover, patch: (v) => ({ les: { xover: Math.round(v) } }), min: 400, max: 1200, log: true, def: 800, adv: true, fmt: (v) => `${v.toFixed(0)} Hz` },
  ],
};

/** The negotiation's dials (the artifact's `buildNeg`). */
const NEG_SPECS: readonly Spec[] = [
  { label: "Mono-safe", get: (s) => s.neg.monoSafe, patch: (v) => ({ neg: { monoSafe: v } }), min: 0, max: 1, step: 0.01, def: 0, fmt: pct },
  { label: "Mix", get: (s) => s.neg.mix, patch: (v) => ({ neg: { mix: v } }), min: 0, max: 1, step: 0.01, def: 0.45, fmt: pct },
  { label: "Low cut", get: (s) => s.neg.hp, patch: (v) => ({ neg: { hp: Math.round(v) } }), min: 20, max: 1000, log: true, def: 100, adv: true, fmt: (v) => (v <= 22 ? "Off" : `${v.toFixed(0)} Hz`) },
  { label: "High cut", get: (s) => s.neg.lp, patch: (v) => ({ neg: { lp: Math.round(v) } }), min: 2000, max: 20_000, log: true, def: 20_000, adv: true, fmt: (v) => (v >= 19_500 ? "Off" : `${(v / 1000).toFixed(1)} kHz`) },
  { label: "Width", get: (s) => s.neg.width, patch: (v) => ({ neg: { width: v } }), min: 0, max: 2, step: 0.01, def: 1, adv: true, fmt: pct },
];

/** A canvas's size in CSS pixels, followed as it changes. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return size;
}

/** Paint a canvas when what it shows changes. */
export function usePaint(ref: RefObject<HTMLCanvasElement | null>, paint: (p: Paint) => void, deps: readonly unknown[]): void {
  useEffect(() => {
    const c = ref.current;
    const ps = c && paintSetup(c);
    if (ps) paint(ps);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The timeline's drag: a level node or a speed change being moved, or the playhead. */
type TDrag = { readonly k: "node"; readonly m: number; readonly i: number } | { readonly k: "bound"; readonly i: number } | { readonly k: "seek" };

// A drag keeps where the pointer lets go: the release's own position, not the last move's draft
// (Chromium can deliver the last move and the release before the draft is drawn).

export function ChorusQuadBody(p: WinProps & { m: ChorusModule & { quad: ChorusQuad } }) {
  const t = p.track;
  const m = p.m;
  const q = m.quad;
  // A dial, the puck, a territory node, a microphone or a lane node while it moves: shown (and
  // drawn) before it is kept, then kept as one step.
  const [draft, setDraft] = useState<ChorusQuadPatch | null>(null);
  const s: Q = draft ? patchChorusQuad(q, draft) : q;
  const v = p.chorusQuadView?.(t.id, m.id, draft ? s : undefined) ?? null;
  const st = v?.stats ?? null;
  const rate = v?.rate ?? 48_000;
  const length = v?.length ?? 0;
  const bpm = v?.bpm ?? 120;
  const state = p.renderState(auxNode(t.id));
  const busy = state !== "solid" || !st;
  const [detail, setDetail] = useState(false);
  const [selSeg, setSelSeg] = useState(1);
  const sel = clamp(selSeg, 0, s.les.segs.length - 1);
  const P = useRef(p);
  P.current = p;
  const edit = (label: string, f: (x: Project) => Edit) => P.current.onEdit(`${label} · Chorus · ${t.name}`, f);
  const set = (label: string, patch: ChorusQuadPatch | ((x: Q) => Q | string)) => edit(label, (x) => setChorusQuad(x, t.id, m.id, patch));

  // Keys and the wheel on the pad, the territory and the microphones: shown at once, one step
  // 300 ms after the last (as a dial's).
  const pending = useRef<{ label: string; patch: ChorusQuadPatch } | null>(null);
  const timer = useRef<number | null>(null);
  const flush = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const k = pending.current;
    pending.current = null;
    if (!k) return;
    setDraft(null);
    set(k.label, k.patch);
  };
  const soon = (label: string, patch: ChorusQuadPatch) => {
    if (pending.current && pending.current.label !== label) flush();
    pending.current = { label, patch };
    setDraft(patch);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 300);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);

  // ---- what playback hears (the artifact's transport): the mix; the original (X latches it, B
  // held); only the chorus (D held, or its button held); the mix in mono (M held, or its button
  // held, as PAN+'s Hold for mono) ----
  const audition: NonNullable<WinProps["noiseAudition"]>["mode"] = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id ? p.noiseAudition.mode : "processed";
  const auditionRef = useRef(audition);
  auditionRef.current = audition;
  const latched = useRef<"original" | "processed">(audition === "original" ? "original" : "processed");
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: "original" | "processed" | "resonance") => P.current.onNoiseAudition?.(t.id, m.id, mode);
  const choose = (mode: "original" | "processed") => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const hold = (code: string) => {
    if (held.current) return;
    held.current = code;
    setHolding(code);
    if (code === "KeyM" || code === "ptrM") P.current.onPanHold?.(true);
    else hear(code === "KeyB" ? "original" : "resonance");
  };
  const release = (code?: string) => {
    const h = held.current;
    if (!h || (code && code !== h)) return;
    held.current = null;
    setHolding(null);
    if (h === "KeyM" || h === "ptrM") P.current.onPanHold?.(false);
    else hear(latched.current);
  };
  const monoHeld = holding === "KeyM" || holding === "ptrM";
  const wetHeld = holding === "KeyD" || holding === "ptrD";
  const hearing = monoHeld ? "mono fold-down" : wetHeld || audition === "resonance" ? "chorus only" : holding === "KeyB" || audition === "original" ? "original" : "mix";

  // ---- the window's keys (the artifact's): Space plays (as everywhere), X the original, B, D and
  // M held, 1 to 4 solo a module, 0 clears solo and mute, ← → seek (⇧ 5 s) ----
  const root = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    const own = el.closest("canvas, [role=slider], [role=radio], .md-cq-mic") !== null;
    if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? "processed" : "original");
    } else if (e.code === "KeyB" || e.code === "KeyD" || e.code === "KeyM") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(e.code);
    } else if (/^(Digit|Numpad)[1-4]$/.test(e.code) && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const k = Number(e.code.slice(-1)) - 1;
      const q0 = P.current.m.quad;
      set(`${q0.solo[k] ? "Unsolo" : "Solo"} ${CQ_NAMES[k]}`, { solo: four(q0.solo, k, !q0.solo[k]) });
    } else if ((e.code === "Digit0" || e.code === "Numpad0") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const q0 = P.current.m.quad;
      if (!e.repeat && (q0.solo.some(Boolean) || q0.mute.some(Boolean))) set("Clear solo and mute", { solo: [false, false, false, false], mute: [false, false, false, false] });
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !own) {
      const pp = P.current;
      const vv = pp.chorusQuadView?.(pp.track.id, pp.m.id) ?? null;
      if (!vv) return;
      e.preventDefault();
      e.stopPropagation();
      const step = (e.shiftKey ? 5 : 1) * vv.rate * (e.key === "ArrowRight" ? 1 : -1);
      pp.onSeek?.(Math.round(clamp(pp.playhead + step, vv.at, vv.at + vv.length)));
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
      if (held.current === "KeyM" || held.current === "ptrM") pp.onPanHold?.(false);
      if (held.current || latched.current !== "processed" || auditionRef.current !== "processed") pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A button held for as long as the pointer or Space or Return holds it (the artifact's holdBtn).
  const holdButton = (code: "ptrD" | "ptrM") => ({
    onPointerDown: (e: RPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      hold(code);
    },
    onPointerUp: () => release(code),
    onPointerCancel: () => release(code),
    onKeyDown: (e: RKeyboardEvent<HTMLButtonElement>) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(code);
    },
    onKeyUp: (e: RKeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "Enter" || e.key === " ") release(code);
    },
    onBlur: () => release(code),
  });

  // ---- a dial (the artifact's knob, as PAN+'s window draws it) ----
  // A module's dial is named for its module ("Doubler delay"); the output's by itself ("Mix").
  const dial = (sp: Spec, owner: string | null, testId: string, mini = false) => (
    <PanKnob
      key={sp.label}
      label={sp.label}
      value={sp.get(s)}
      min={sp.min}
      max={sp.max}
      def={sp.def}
      {...(sp.step !== undefined ? { step: sp.step } : {})}
      {...(sp.log ? { log: true } : {})}
      {...(sp.bi ? { bi: true } : {})}
      {...(mini ? { mini: true } : {})}
      note={`, ${owner ?? "output"}`}
      testId={testId}
      fmt={(x) => sp.fmt(x, s, bpm)}
      onPreview={(x) => setDraft(x === null ? null : sp.patch(x))}
      onCommit={(x) => set(owner ? `${owner} ${sp.label.toLowerCase()}` : sp.label, sp.patch(x))}
    />
  );

  // ---- the timeline ----
  const tl = useRef<HTMLCanvasElement>(null);
  const tls = useSize(tl);
  const tdrag = useRef<{ d: TDrag; moved: boolean } | null>(null);
  const [focused, setFocused] = useState(false);
  const [kl, setKl] = useState(0);
  const [kn, setKn] = useState(-1);
  const seen = useRef({ ids: new WeakMap<object, number>(), next: 0 });
  const idOf = (o: object | null) => {
    if (!o) return 0;
    let n = seen.current.ids.get(o);
    if (!n) seen.current.ids.set(o, (n = ++seen.current.next));
    return n;
  };
  const parts = v?.parts ?? [];
  const partsKey = parts.map((x) => `${x.at}:${idOf(x.stats)}`).join(",");
  const keyed = focused ? { lane: kl, node: kl < 4 ? kn : sel } : null;
  usePaint(tl, (ps) => paintTimeline(ps, { length, rate, parts, pow: s.pow, lanes: s.lanes, segs: s.les.segs, selSeg: sel, keyed }), [tls.w, tls.h, partsKey, length, rate, s.pow, s.lanes, s.les.segs, sel, keyed?.lane, keyed?.node]);
  const pos = v ? p.playhead - v.at : 0;
  const at = (u: number) => (v ? v.at + Math.round(u * length) : 0);
  const pt = (e: { clientX: number; clientY: number }) => {
    const r = tl.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width };
  };
  const tlDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !v || length <= 0) return;
    const { x, y, w } = pt(e);
    const h = timelineHit(x, y, w, s.pow, s.lanes, s.les.segs);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    e.preventDefault();
    if (h.k === "seg") {
      setSelSeg(h.i);
      setKl(4);
      tdrag.current = null;
    } else if (h.k === "node") {
      setKl(h.m);
      setKn(h.i);
      tdrag.current = { d: h, moved: false };
    } else if (h.k === "bound") {
      setKl(4);
      setSelSeg(h.i);
      tdrag.current = { d: h, moved: false };
    } else {
      tdrag.current = { d: { k: "seek" }, moved: false };
      p.onSeek?.(at(tU(w, x)));
    }
  };
  // What a node or a speed change dragged to the pointer becomes: half a dB a step, ⌥ a tenth.
  const dragTo = (d: TDrag, e: { clientX: number; clientY: number; altKey: boolean }): ChorusQuadPatch | null => {
    const { x, y, w } = pt(e);
    if (d.k === "node") {
      const nd = q.lanes[d.m]!;
      const last = d.i === nd.length - 1;
      const u = d.i > 0 && !last ? clamp(tU(w, x), nd[d.i - 1]!.u + 0.004, nd[d.i + 1]!.u - 0.004) : nd[d.i]!.u;
      const k = e.altKey ? 10 : 2;
      const db = Math.round(yDb(d.m, y) * k) / k;
      return { lanes: four(q.lanes, d.m, nd.map((n, i) => (i === d.i ? { u: r3(u), db } : n))) };
    }
    if (d.k === "bound") {
      const sg = q.les.segs;
      const u = clamp(tU(w, x), sg[d.i - 1]!.u + 0.01, (d.i + 1 < sg.length ? sg[d.i + 1]!.u : 1) - 0.01);
      return { les: { segs: sg.map((g, i) => (i === d.i ? { ...g, u: r3(u) } : g)) } };
    }
    return null;
  };
  const tlMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = tdrag.current;
    if (!g) {
      const { x, y, w } = pt(e);
      const h = timelineHit(x, y, w, s.pow, s.lanes, s.les.segs);
      e.currentTarget.style.cursor = h.k === "node" || h.k === "bound" ? "grab" : "pointer";
      return;
    }
    g.moved = true;
    if (g.d.k !== "seek") return setDraft(dragTo(g.d, e));
    const { x, w } = pt(e);
    p.onSeek?.(at(tU(w, x)));
  };
  const tlUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = tdrag.current;
    tdrag.current = null;
    setDraft(null);
    if (!g || !g.moved || g.d.k === "seek") return;
    const patch = dragTo(g.d, e);
    if (!patch) return;
    if (g.d.k === "node") {
      const was = q.lanes[g.d.m]![g.d.i]!;
      const now = patch.lanes![g.d.m]![g.d.i]!;
      if (now.u !== was.u || now.db !== was.db) set(`Move ${CQ_NAMES[g.d.m]} level node`, patch);
    } else if (patch.les?.segs?.[g.d.i]?.u !== q.les.segs[g.d.i]!.u) set("Move Leslie speed change", patch);
  };
  const tlDouble = (e: RMouseEvent<HTMLCanvasElement>) => {
    if (!v || length <= 0) return;
    const { x, y, w } = pt(e);
    const h = timelineHit(x, y, w, q.pow, q.lanes, q.les.segs);
    if (h.k === "node") {
      const nd = q.lanes[h.m]!;
      if (h.i > 0 && h.i < nd.length - 1) {
        set(`Remove ${CQ_NAMES[h.m]} level node`, { lanes: four(q.lanes, h.m, nd.filter((_, i) => i !== h.i)) });
        setKn(-1);
      } else if (nd[h.i]!.db !== 0) set(`Reset ${CQ_NAMES[h.m]} level node`, { lanes: four(q.lanes, h.m, nd.map((n, i) => (i === h.i ? { ...n, db: 0 } : n))) });
    } else if (h.k === "lane") addNode(h.m, tU(w, x), Math.round(yDb(h.m, y) * 2) / 2);
    else if (h.k === "bound") removeChange(h.i);
    else if (h.k === "seg") splitSpeed(tU(w, x));
  };
  const addNode = (lane: number, u: number, db: number) => {
    const nd = q.lanes[lane]!;
    let k = 0;
    while (k < nd.length && nd[k]!.u < u) k++;
    if (k <= 0 || k >= nd.length || u - nd[k - 1]!.u < 0.004 || nd[k]!.u - u < 0.004) {
      edit(`Add ${CQ_NAMES[lane]} level node`, () => refuse("A level node sits between the lane's first and last nodes, apart from its neighbours."));
      return;
    }
    if (nd.length >= CHORUS_MAX_NODES) {
      edit(`Add ${CQ_NAMES[lane]} level node`, () => refuse(`A level lane holds up to ${CHORUS_MAX_NODES} nodes.`));
      return;
    }
    set(`Add ${CQ_NAMES[lane]} level node`, { lanes: four(q.lanes, lane, [...nd.slice(0, k), { u: r3(u), db: clamp(db, -24, 6) }, ...nd.slice(k)]) });
    setKl(lane);
    setKn(k);
  };
  const removeChange = (i: number) => {
    if (i < 1) {
      edit("Remove Leslie speed change", () => refuse("The first part of the speed lane starts the clip: it has no change to remove."));
      return;
    }
    set("Remove Leslie speed change", { les: { segs: q.les.segs.filter((_, k) => k !== i) } });
    setSelSeg(Math.max(0, i - 1));
  };
  const splitSpeed = (u: number) => {
    const r = splitChorusSpeed(q.les.segs, r3(u));
    if (!r) {
      edit("Split Leslie speed", () => refuse("A speed change needs at least 1 % of the span on either side, and the lane holds up to 64 parts."));
      return;
    }
    set("Split Leslie speed", { les: { segs: r.segs } });
    setSelSeg(r.at);
  };
  const setSpeed = (k: ChorusSeg["v"]) => {
    const sg = q.les.segs;
    const i = clamp(selSeg, 0, sg.length - 1);
    if (sg[i]!.v === k) return;
    set(`Leslie ${SPEED_NAMES[k]}`, { les: { segs: sg.map((g, j) => (j === i ? { ...g, v: k } : g)) } });
  };
  // The lanes from the keys: ↑ ↓ pick a lane (the four levels, then the speeds), ← → pick a node
  // or a part, ⇧← → move it in time and ⇧↑ ↓ change it (⌥ finer), Return adds a node (or a speed
  // change) at the playhead, Delete takes the picked one off.
  const tlKeys = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (!v || length <= 0 || e.metaKey || e.ctrlKey) return;
    const k = e.key;
    const arrow = k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowDown";
    const sg = q.les.segs;
    const playU = clamp(pos / length, 0, 1);
    if (arrow && !e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) {
      setKl(clamp(kl + (k === "ArrowDown" ? 1 : -1), 0, 4));
      setKn(-1);
    } else if (arrow && !e.shiftKey) {
      const d = k === "ArrowRight" ? 1 : -1;
      if (kl === 4) setSelSeg(clamp(sel + d, 0, sg.length - 1));
      else {
        const n = q.lanes[kl]!.length;
        setKn(kn < 0 ? (d > 0 ? 0 : n - 1) : clamp(kn + d, 0, n - 1));
      }
    } else if (k === "Home" || k === "End") {
      if (kl === 4) setSelSeg(k === "Home" ? 0 : sg.length - 1);
      else setKn(k === "Home" ? 0 : q.lanes[kl]!.length - 1);
    } else if (arrow && e.shiftKey) {
      const horiz = k === "ArrowLeft" || k === "ArrowRight";
      const d = k === "ArrowRight" || k === "ArrowUp" ? 1 : -1;
      if (kl === 4) {
        if (horiz) {
          if (sel < 1) return void edit("Move Leslie speed change", () => refuse("The first part starts the clip; pick a later one to move its change."));
          const u = clamp(sg[sel]!.u + d * (e.altKey ? 0.001 : 0.01), sg[sel - 1]!.u + 0.01, (sel + 1 < sg.length ? sg[sel + 1]!.u : 1) - 0.01);
          if (u !== sg[sel]!.u) set("Move Leslie speed change", { les: { segs: sg.map((g, j) => (j === sel ? { ...g, u: r3(u) } : g)) } });
        } else setSpeed(clamp(sg[sel]!.v + d, 0, 2) as ChorusSeg["v"]);
      } else {
        const nd = q.lanes[kl]!;
        const n = nd[kn];
        if (!n) return void edit(`Move ${CQ_NAMES[kl]} level node`, () => refuse("Pick a node first: ← → step through the lane's nodes."));
        if (horiz) {
          if (kn === 0 || kn === nd.length - 1) return void edit(`Move ${CQ_NAMES[kl]} level node`, () => refuse("The first and last nodes stay at the lane's ends; ⇧↑ ↓ change their level."));
          const u = clamp(n.u + d * (e.altKey ? 0.001 : 0.01), nd[kn - 1]!.u + 0.004, nd[kn + 1]!.u - 0.004);
          if (u !== n.u) set(`Move ${CQ_NAMES[kl]} level node`, { lanes: four(q.lanes, kl, nd.map((x, i) => (i === kn ? { ...x, u: r3(u) } : x))) });
        } else {
          const db = clamp(Math.round((n.db + d * (e.altKey ? 0.1 : 0.5)) * 10) / 10, -24, 6);
          if (db !== n.db) set(`Move ${CQ_NAMES[kl]} level node`, { lanes: four(q.lanes, kl, nd.map((x, i) => (i === kn ? { ...x, db } : x))) });
        }
      }
    } else if (k === "Enter") {
      if (kl === 4) splitSpeed(playU);
      else {
        const nd = q.lanes[kl]!;
        addNode(kl, playU, Math.round(pchipN(nd.map((x) => x.u), nd.map((x) => x.db))(playU) * 2) / 2);
      }
    } else if (k === "Delete" || k === "Backspace") {
      if (kl === 4) removeChange(sel);
      else {
        const nd = q.lanes[kl]!;
        if (kn < 0 || kn >= nd.length) return;
        if (kn > 0 && kn < nd.length - 1) {
          set(`Remove ${CQ_NAMES[kl]} level node`, { lanes: four(q.lanes, kl, nd.filter((_, i) => i !== kn)) });
          setKn(kn - 1);
        } else if (nd[kn]!.db !== 0) set(`Reset ${CQ_NAMES[kl]} level node`, { lanes: four(q.lanes, kl, nd.map((x, i) => (i === kn ? { ...x, db: 0 } : x))) });
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // The playhead, moved without redrawing the lanes.
  const ph = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ph.current;
    if (!el) return;
    const f = length > 0 ? pos / length : -1;
    el.style.display = !v || f < 0 || f > 1 || tls.w <= 0 ? "none" : "block";
    el.style.left = `${tX(tls.w, clamp(f, 0, 1)) - 0.75}px`;
  });
  const lanesFlat = q.lanes.every((l) => l.every((n) => n.db === 0) && l.length === 2);

  // ---- the module views ----
  const cv0 = useRef<HTMLCanvasElement>(null);
  const cv1 = useRef<HTMLCanvasElement>(null);
  const cv2 = useRef<HTMLCanvasElement>(null);
  const cv3 = useRef<HTMLCanvasElement>(null);
  const cvs = [cv0, cv1, cv2, cv3] as const;
  const sz0 = useSize(cv0);
  const sz1 = useSize(cv1);
  const sz2 = useSize(cv2);
  const sz3 = useSize(cv3);
  // Seconds into the first part's render at the playhead.
  const tp = v ? (p.playhead - (v.at + (parts[0]?.at ?? 0))) / rate : 0;
  const statsId = idOf(st);
  usePaint(cv0, (ps) => paintDoubler(ps, s.pow[0], st, tp), [sz0.w, sz0.h, s.pow[0], statsId, tp]);
  usePaint(cv1, (ps) => paintChoir(ps, s.pow[1], st, tp), [sz1.w, sz1.h, s.pow[1], statsId, tp]);
  const synced = s.chr.sync && s.pow[2];
  const note = synced ? chorusNote(s.chr.rate, bpm) : null;
  const sweep: SweepView | null = v?.negotiation
    ? {
        voices: v.negotiation.sweep,
        depth: s.chr.depth,
        stereo: s.chr.stereo,
        rateHz: note ? bpm / 60 / note.beats : s.chr.rate,
        note: note?.name ?? null,
        bpm,
        t: p.playhead / rate,
        beat: v.beat + ((p.playhead - v.at) / rate) * (bpm / 60),
        dur: length / rate,
      }
    : null;
  usePaint(cv2, (ps) => paintSweep(ps, s.pow[2], sweep), [sz2.w, sz2.h, s.pow[2], v?.negotiation, s.chr.depth, s.chr.stereo, s.chr.rate, synced, bpm, p.playhead, length]);
  usePaint(cv3, (ps) => paintLeslie(ps, s.pow[3], st, tp, s.les.mics), [sz3.w, sz3.h, s.pow[3], statsId, tp, s.les.mics]);
  const viewWords = (e: E): string => {
    if (!s.pow[e]) return `${CQ_NAMES[e]} is off.`;
    if (e === 2) return sweep ? `Chorus: ${sweep.voices.length} voice${sweep.voices.length > 1 ? "s" : ""} swept ${s.chr.depth.toFixed(2)} ms around ${sweep.voices.map((x) => x.centreMs.toFixed(1)).join(", ")} ms at ${note ? `${note.name} at ${Math.round(bpm)} bpm` : `${s.chr.rate.toFixed(2)} Hz`}.` : "Chorus: rendering.";
    if (!st) return `${CQ_NAMES[e]}: rendering.`;
    if (e === 0) {
      const i = Math.min(st.dly.length - 1, Math.max(0, Math.floor(tp * 200)));
      return st.dly.length ? `Doubler at the playhead: ${st.dly[i]!.toFixed(1)} ms late, ${sgn(st.pit[i]!, 1)} cents.` : "Doubler: rendering.";
    }
    if (e === 1) return st.voices.length ? `Choir: ${st.voices.length} voices, ${Math.min(...st.voices.map((x) => x.baseMs)).toFixed(0)} to ${Math.max(...st.voices.map((x) => x.baseMs)).toFixed(0)} ms late, across the width.` : "Choir: rendering.";
    const i = Math.min(st.rpsH.length - 1, Math.max(0, Math.floor(tp * 100)));
    return st.rpsH.length ? `Leslie at the playhead: horn ${Math.abs(st.rpsH[i]!).toFixed(1)} and drum ${Math.abs(st.rpsD[i]!).toFixed(1)} turns a second.` : "Leslie: rendering.";
  };

  // ---- the Leslie's microphones (drawn over its view, each a control) ----
  const micDrag = useRef<{ k: number; moved: boolean } | null>(null);
  const micAt = (k: number, e: { clientX: number; clientY: number }) => {
    const c = cv3.current!;
    const r = c.getBoundingClientRect();
    const G = cabinet(r.width, r.height);
    const x = Math.round(clamp((e.clientX - r.left - G.ox) / G.s, -1.3, 1.3) * 100) / 100;
    const y = Math.round(clamp((G.oy - (e.clientY - r.top)) / G.s, 0.35, 1.2) * 100) / 100;
    const mics = s.les.mics.map((mm, i) => (i === k ? { x, y } : mm)) as unknown as Q["les"]["mics"];
    return { les: { mics } } satisfies ChorusQuadPatch;
  };
  const G3 = cabinet(sz3.w, sz3.h);

  // ---- the Blend pad ----
  const pad = useRef<HTMLCanvasElement>(null);
  const padSize = useSize(pad);
  const padDrag = useRef(false);
  usePaint(pad, (ps) => paintPad(ps, s.bal), [padSize.w, padSize.h, s.bal.x, s.bal.y]);
  const padAt = (e: { clientX: number; clientY: number }): ChorusQuadPatch => {
    const r = pad.current!.getBoundingClientRect();
    return { bal: { x: r3(clamp((e.clientX - r.left) / r.width, 0, 1)), y: r3(clamp((e.clientY - r.top) / r.height, 0, 1)) } };
  };
  const shares = blendShares(s.bal);

  // ---- the frequency territory ----
  const terr = useRef<HTMLCanvasElement>(null);
  const terrSize = useSize(terr);
  const [hot, setHot] = useState<{ k: number; j: number } | null>(null);
  const [terrKey, setTerrKey] = useState<{ k: number; j: number } | null>(null);
  const terrDrag = useRef<{ k: number; j: number } | null>(null);
  const shownHot = hot ?? terrKey;
  usePaint(terr, (ps) => paintTerritory(ps, s.freq, shownHot), [terrSize.w, terrSize.h, s.freq, shownHot?.k, shownHot?.j]);
  const terrHit = (e: { clientX: number; clientY: number }) => {
    const r = terr.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const cum = cumNodes(s.freq);
    let best: { k: number; j: number } | null = null;
    let bd = 22;
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < s.freq.length; j++) {
        const d = Math.hypot(terrX(r.width, j / (s.freq.length - 1)) - x, terrY(r.height, cum[k]![j]!) - y);
        if (d < bd) {
          bd = d;
          best = { k, j };
        }
      }
    }
    return best;
  };
  const even = s.freq.every((n) => n.every((x) => Math.abs(x - 0.25) < 1e-9));

  // ---- the negotiation ----
  const neg = v?.negotiation ?? null;
  let worst = 0;
  let pair = "";
  if (neg) {
    for (let r = 0; r < 4; r++) {
      for (let c = r + 1; c < 4; c++) {
        const x = neg.overlap[r]![c]!;
        if (x > worst) {
          worst = x;
          pair = `${CQ_NAMES[r]} and ${CQ_NAMES[c]}`;
        }
      }
    }
  }
  const agree = worst >= 0.5 ? `Delay overlap ${Math.round(worst * 100)}% (${pair})${s.neg.separate ? "" : ". Try Separate"}` : `Delay overlap ${Math.round(worst * 100)}%, modules sit apart`;
  const f0 = (x: number) => (x > -0.05 ? "0" : x.toFixed(1));
  const monoWords = st ? `Mono fold-down: ${f0(st.mono.total)} dB overall (lows ${f0(st.mono.low)}, mids ${f0(st.mono.mid)}, highs ${f0(st.mono.high)})${s.neg.monoSafe > 0.01 ? `. Before limiting: ${f0(st.monoPre.total)} dB` : ""}` : "Mono fold-down: measured once rendered.";

  // ---- what is shown above the cards ----
  const preset = chorusPresetOf(s);
  const tip = preset ? CHORUS_PRESETS.find((x) => x.name === preset)!.tip : "Custom settings";
  const status = state === "hatched" ? "Updating…" : state !== "solid" || !st ? "Rendering…" : "Ready";
  const info = v?.matchDb !== null && v?.matchDb !== undefined ? `Mix loudness matched to the original (${sgn(v.matchDb, 1)} dB)` : "Loudness not matched";
  const dur = length / rate;
  const fx = p.fx;

  // ---- a module card ----
  const card = (e: E) => {
    const name = CQ_NAMES[e];
    const on = s.pow[e];
    const specs = SPECS[e].filter((x) => (detail || !x.adv) && (!x.mode || x.mode === s.dbl.mode));
    const c = s.cho;
    const sg = s.les.segs;
    return (
      <section key={e} className={`md-pp-card md-cq-quad${on ? "" : " md-cq-off"}${busy && on ? " md-cq-busy" : ""}`} style={{ ["--c" as string]: `var(${CQ_COLOURS[e]})` }} aria-label={name} data-testid={`chorus-card-${IDS[e]}`} data-guide={`cq-${IDS[e]}`}>
        <div className="md-cq-qh">
          <span className="md-cq-dot" aria-hidden="true" />
          <h3>{name}</h3>
          <span className="md-cq-spin" aria-hidden="true" />
          <div className="md-cq-qr" data-guide="cq-switches">
            <div className="md-cq-ms">
              <button type="button" className="md-cq-mb md-cq-pow" aria-pressed={on} aria-label={`${name} on`} title={`Switch ${name} on or off`} data-testid={`chorus-pow-${IDS[e]}`}
                onClick={() => set(`${name} ${on ? "off" : "on"}`, { pow: four(q.pow, e, !q.pow[e]) })}>On</button>
              {e > 0 && (
                <button type="button" className="md-cq-mb" aria-pressed={s.feed[e]} aria-label={`Feed ${name} from the module before it`} title="Series: this module processes the output of the module before it (order: Doubler, Choir, Chorus, Leslie)" data-testid={`chorus-feed-${IDS[e]}`}
                  onClick={() => set(`${name} ${q.feed[e] ? "in parallel" : "fed from the one before"}`, { feed: four(q.feed, e, !q.feed[e]) })}>←</button>
              )}
              <button type="button" className="md-cq-mb md-cq-mute" aria-pressed={s.mute[e]} aria-label={`Mute ${name}`} title={`Mute ${name}`} data-testid={`chorus-mute-${IDS[e]}`}
                onClick={() => set(`${q.mute[e] ? "Unmute" : "Mute"} ${name}`, { mute: four(q.mute, e, !q.mute[e]) })}>M</button>
              <button type="button" className="md-cq-mb" aria-pressed={s.solo[e]} aria-label={`Solo ${name}`} title={`Solo ${name} (key ${e + 1})`} data-testid={`chorus-solo-${IDS[e]}`}
                onClick={() => set(`${q.solo[e] ? "Unsolo" : "Solo"} ${name}`, { solo: four(q.solo, e, !q.solo[e]) })}>S</button>
            </div>
            {dial({ label: "Trim", get: (x) => x.trim[e], patch: (x) => ({ trim: four(q.trim, e, x) }), min: -24, max: 6, step: 0.5, bi: true, def: 0, fmt: (x) => `${sgn(x, 1)} dB` }, name, `chorus-trim-${IDS[e]}`, true)}
          </div>
        </div>
        <div className="md-cq-qvw">
          <canvas ref={cvs[e]} className="md-cq-qv" role="img" aria-label={viewWords(e)} data-testid={`chorus-view-${IDS[e]}`} />
          {e === 3 && sz3.w > 0 && s.les.mics.map((mc, k) => (
            <button
              key={k}
              type="button"
              className="md-cq-mic"
              data-guide="cq-mics"
              data-testid={`chorus-mic-${k ? "r" : "l"}`}
              style={{ left: G3.ox + mc.x * G3.s, top: G3.oy - mc.y * G3.s }}
              aria-label={`${k ? "Right" : "Left"} microphone: ${Math.round(Math.abs(mc.x) * 100)}% ${mc.x < 0 ? "left" : "right"} of the cabinet, ${mc.y.toFixed(2)} in front. Arrows move it, ⌥ finer.`}
              title="Drag the microphone"
              onPointerDown={(ev) => {
                if (ev.button !== 0) return;
                ev.currentTarget.setPointerCapture(ev.pointerId);
                ev.preventDefault();
                ev.currentTarget.focus({ preventScroll: true });
                micDrag.current = { k, moved: false };
              }}
              onPointerMove={(ev) => {
                const d = micDrag.current;
                if (d?.k !== k) return;
                d.moved = true;
                setDraft(micAt(k, ev));
              }}
              onPointerUp={(ev) => {
                const d = micDrag.current;
                if (d?.k !== k) return;
                micDrag.current = null;
                setDraft(null);
                if (!d.moved) return;
                const patch = micAt(k, ev);
                const now = patch.les.mics[k]!;
                if (now.x !== q.les.mics[k]!.x || now.y !== q.les.mics[k]!.y) set(`Move Leslie ${k ? "right" : "left"} microphone`, patch);
              }}
              onPointerCancel={() => {
                micDrag.current = null;
                setDraft(null);
              }}
              onKeyDown={(ev) => {
                const dx = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
                const dy = ev.key === "ArrowUp" ? 1 : ev.key === "ArrowDown" ? -1 : 0;
                if (!dx && !dy) return;
                ev.preventDefault();
                ev.stopPropagation();
                const step = ev.altKey ? 0.01 : 0.05;
                const x = Math.round(clamp(mc.x + dx * step, -1.3, 1.3) * 100) / 100;
                const y = Math.round(clamp(mc.y + dy * step, 0.35, 1.2) * 100) / 100;
                soon(`Move Leslie ${k ? "right" : "left"} microphone`, { les: { mics: s.les.mics.map((mm, i) => (i === k ? { x, y } : mm)) as unknown as Q["les"]["mics"] } });
              }}
            >
              {k ? "R" : "L"}
            </button>
          ))}
        </div>
        <div className="md-cq-crow" data-guide={`cq-${IDS[e]}-row`}>
          {e === 0 && (
            <>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Doubler mode">
                {(["tape", "natural"] as const).map((md) => (
                  <button key={md} type="button" aria-pressed={s.dbl.mode === md} data-testid={`chorus-mode-${md}`} onClick={() => s.dbl.mode !== md && set(`Doubler ${md === "tape" ? "Tape" : "Natural"}`, { dbl: { mode: md } })}>{md === "tape" ? "Tape" : "Natural"}</button>
                ))}
              </div>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-wobble" title="Cast the tape's wander again from the next seed: the same seed always gives the same wobble" onClick={() => set("New Doubler wobble", { dbl: { seed: nextChorusSeed(q.dbl.seed) } })}>New wobble</button>
              <span className="md-cq-note">{s.dbl.mode === "tape" ? "Speed drifts like a second machine" : "Retimes only in the gaps between phrases"}</span>
            </>
          )}
          {e === 1 && (
            <>
              <button type="button" className="md-pp-btn md-pp-sm" aria-label="Previous take" disabled={c.takes.length < 2} onClick={() => set("Choir take", { cho: { take: (q.cho.take - 1 + q.cho.takes.length) % q.cho.takes.length } })}>‹</button>
              <span className="md-cq-note" data-testid="chorus-take">Take {c.take + 1}/{c.takes.length}</span>
              <button type="button" className="md-pp-btn md-pp-sm" aria-label="Next take" disabled={c.takes.length < 2} onClick={() => set("Choir take", { cho: { take: (q.cho.take + 1) % q.cho.takes.length } })}>›</button>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-new-take" title="Cast new singers; the last four takes are kept, and past four the one heard is cast again" onClick={() => set("New Choir take", (x) => newChorusTake(x))}>New take</button>
            </>
          )}
          {e === 2 && (
            <>
              <button type="button" className="md-pp-btn md-pp-sm" aria-pressed={s.chr.sync} data-testid="chorus-sync" title={`Snap the rate to a note length at the tempo where the clip starts (${Math.round(bpm)} bpm)`} onClick={() => set(q.chr.sync ? "Chorus runs free" : "Chorus follows the tempo", { chr: { sync: !q.chr.sync } })}>Sync to {Math.round(bpm)} bpm</button>
              <span className="md-cq-note">{s.chr.sync ? `Rate is ${chorusNote(s.chr.rate, bpm).name} at ${Math.round(bpm)} bpm` : ""}</span>
            </>
          )}
          {e === 3 && (
            <>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Rotor speed of the selected segment">
                {SPEED_NAMES.map((nm, k) => (
                  <button key={nm} type="button" aria-pressed={sg[sel]!.v === k} data-testid={`chorus-speed-${nm.toLowerCase()}`} onClick={() => setSpeed(k as ChorusSeg["v"])}>{nm}</button>
                ))}
              </div>
              <span className="md-cq-note" data-testid="chorus-seg">Segment {sel + 1} of {sg.length}</span>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-split" onClick={() => splitSpeed(clamp(pos / Math.max(1, length), 0, 1))}>Split at playhead</button>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-merge" disabled={sel < 1} onClick={() => removeChange(sel)}>Remove change</button>
            </>
          )}
        </div>
        <div className="md-pp-knobs md-cq-knobs">{specs.map((sp) => dial(sp, name, `chorus-${IDS[e]}-${sp.label.toLowerCase().replace(/[^a-z]+/g, "-")}`))}</div>
      </section>
    );
  };

  return (
    <div className="md-cq" ref={root} data-testid="chorus" data-guide="cq">
      <div className="md-cq-top">
        <div className="md-cq-presets" role="group" aria-label="Presets" data-guide="cq-presets">
          {CHORUS_PRESETS.map((x) => (
            <button key={x.name} type="button" className="md-pp-btn" aria-pressed={preset === x.name} data-testid={`chorus-preset-${x.name.toLowerCase().replace(/\s+/g, "-")}`} title={x.tip}
              onClick={() => {
                set(`Chorus preset ${x.name}`, (y) => chorusPreset(y, x.set));
                setSelSeg(1);
              }}>{x.name}</button>
          ))}
        </div>
        <button type="button" className="md-pp-btn" aria-pressed={detail} data-testid="chorus-detail" data-guide="cq-detail" title="Show every dial (the rates, Slew, Air, Feedback, Crossover, the cuts and Width)" onClick={() => setDetail(!detail)}>Detail</button>
      </div>
      <p className="md-cq-tip" data-testid="chorus-tip">{tip}</p>

      <section className="md-cq-stage" aria-label="Timeline" data-guide="cq-timeline">
        <div className="md-cq-bar">
          <div className="md-cq-legend" aria-hidden="true">
            {MODS.map((e) => <span key={e} style={{ ["--c" as string]: `var(${CQ_COLOURS[e]})` }}><i />{CQ_NAMES[e]}</span>)}
          </div>
          <span className="md-cq-hint">Drag a level node. Double-click a lane to add or remove one. Click a Leslie segment to select it.</span>
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-flatten" disabled={lanesFlat} onClick={() => set("Flatten lanes", { lanes: [flat(), flat(), flat(), flat()] })}>Flatten lanes</button>
          <span className="md-cq-time" data-testid="chorus-time" aria-label={`Playhead ${fmtT(clamp(pos / rate, 0, dur))} of ${fmtT(dur)}`}>{fmtT(clamp(pos / rate, 0, dur))} / {fmtT(dur)}</span>
        </div>
        <div className="md-cq-tlw">
          <canvas
            ref={tl}
            className="md-cq-tl"
            tabIndex={0}
            role="application"
            // ⌥⇧ and the arrows move a node or a change finely here, not the window.
            data-keys="alt-shift-arrows"
            aria-roledescription="chorus lanes"
            data-testid="chorus-timeline"
            aria-label={`Timeline: the source, one level lane per module and the Leslie speed lane. ${kl < 4 ? `${CQ_NAMES[kl]} level lane, ${q.lanes[kl]!.length} nodes${kn >= 0 && q.lanes[kl]![kn] ? `, node ${kn + 1} at ${sgn(q.lanes[kl]![kn]!.db, 1)} dB` : ""}` : `Speed lane, part ${sel + 1} of ${q.les.segs.length} at ${SPEED_NAMES[q.les.segs[sel]!.v]}`}. Keys: ↑ ↓ pick a lane; ← → pick a node or part; ⇧ with the arrows moves or changes it, ⌥ finer; Return adds one at the playhead; Delete takes it off. Click to move the playhead.`}
            onPointerDown={tlDown}
            onPointerMove={tlMove}
            onPointerUp={tlUp}
            onPointerCancel={() => {
              tdrag.current = null;
              setDraft(null);
            }}
            onDoubleClick={tlDouble}
            onKeyDown={tlKeys}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          <div ref={ph} className="md-cq-ph" style={{ top: TL.wy - 2, height: TL.ay - TL.wy }} />
        </div>
      </section>

      <section className="md-cq-tr" aria-label="Transport" data-guide="cq-transport">
        <button type="button" className="md-pp-btn md-pp-primary" data-testid="chorus-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
        <button type="button" className="md-pp-btn" data-guide="cq-original" data-testid="chorus-original" aria-pressed={hearing === "original"} aria-keyshortcuts="X B" title="Hear the clip as it was, with its effects off (X switches it; hold B)" onClick={() => choose(latched.current === "original" ? "processed" : "original")}><kbd aria-hidden="true">X</kbd>Original</button>
        <button type="button" className="md-pp-btn" data-guide="cq-wet" data-testid="chorus-only" aria-pressed={wetHeld} aria-keyshortcuts="D" title="Hold to hear only the chorus (D)" {...holdButton("ptrD")}><kbd aria-hidden="true">D</kbd>Chorus only</button>
        <button type="button" className="md-pp-btn" data-guide="cq-mono" data-testid="chorus-mono" aria-pressed={monoHeld} aria-keyshortcuts="M" title="Hold to hear the mix folded to mono (M)" {...holdButton("ptrM")}><kbd aria-hidden="true">M</kbd>Mono</button>
        {fx && fx.autoGain !== null && (
          <label className="md-cq-chk" data-guide="cq-match" title="Matches the processed clip's loudness to the original's, so the chorus never sounds better only for being louder">
            <input type="checkbox" data-testid="chorus-match" checked={fx.autoGain} onChange={(e) => fx.onAutoGain(e.currentTarget.checked)} />
            Match loudness
          </label>
        )}
        <span className="md-cq-heard" data-testid="chorus-heard" aria-live="polite">Hearing: {hearing}</span>
        <span className="md-cq-status" role="status" data-s={status === "Ready" ? "ok" : "busy"} data-testid="chorus-status" data-guide="cq-status">{status}</span>
      </section>
      <div className="md-cq-info" data-testid="chorus-info">{info}</div>

      <div className="md-cq-grid">
        <div className="md-cq-left">
          <div className="md-cq-quads">{MODS.map(card)}</div>
          <section className="md-pp-card md-cq-neg" aria-label="Negotiate and output" data-guide="cq-negotiate">
            <div className="md-cq-ng">
              <h4>Negotiate</h4>
              <div className="md-cq-togrow">
                <button type="button" className="md-pp-btn md-pp-sm" aria-pressed={s.neg.centre} data-testid="chorus-centre" title="Pulls the Choir, Chorus and Leslie back by their average delay so they sit on the beat. The Doubler keeps its offset." onClick={() => set(q.neg.centre ? "Chorus not centred" : "Centre the chorus", { neg: { centre: !q.neg.centre } })}>Centre</button>
                <button type="button" className="md-pp-btn md-pp-sm" aria-pressed={s.neg.separate} data-testid="chorus-separate" title="Moves the Choir and Chorus delays apart, away from the Doubler and Leslie, so their comb filters stop stacking" onClick={() => set(q.neg.separate ? "Chorus delays together" : "Separate the chorus delays", { neg: { separate: !q.neg.separate } })}>Separate</button>
              </div>
              <div className="md-cq-alignbox">
                <div className="md-cq-agree" role="img" aria-label={`How much the modules overlap in delay. ${agree}`} data-testid="chorus-agree">
                  {MODS.map((r) => MODS.map((c) => {
                    const val = r === c ? null : (neg?.overlap[r]?.[c] ?? 0);
                    return (
                      <i
                        key={`${r}${c}`}
                        title={val === null ? CQ_NAMES[r] : `${CQ_NAMES[r]} / ${CQ_NAMES[c]}: delay overlap ${Math.round(val * 100)}%`}
                        style={{ background: `var(${CQ_COLOURS[r === c ? r : c]})`, opacity: val === null ? (s.pow[r] ? 1 : 0.25) : (0.1 + 0.9 * val).toFixed(2) }}
                      />
                    );
                  }))}
                </div>
                <span className="md-cq-agtxt" data-testid="chorus-agree-text">{agree}</span>
              </div>
            </div>
            <div className="md-cq-ng" data-guide="cq-mono-safe">
              <h4>Mono-safe</h4>
              <div className="md-pp-knobs">{dial(NEG_SPECS[0]!, null, "chorus-mono-safe")}</div>
              <span className="md-cq-agtxt" data-testid="chorus-mono-info">{monoWords}</span>
            </div>
            <div className="md-cq-ng" data-guide="cq-output">
              <h4>Output</h4>
              <div className="md-pp-knobs">{NEG_SPECS.slice(1).filter((x) => detail || !x.adv).map((sp) => dial(sp, null, `chorus-${sp.label.toLowerCase().replace(/[^a-z]+/g, "-")}`))}</div>
            </div>
          </section>
        </div>
        <div className="md-cq-right">
          <section className="md-pp-card md-cq-box" aria-label="Blend" data-guide="cq-blend">
            <h3>Blend</h3>
            <p className="md-cq-sub">Drag the puck toward a module. The corners match the module cards.</p>
            <canvas
              ref={pad}
              className="md-cq-pad"
              tabIndex={0}
              role="application"
              aria-roledescription="blend pad"
              data-testid="chorus-pad"
              aria-label={`Blend puck: ${CQ_NAMES.map((n, e) => `${n} ${Math.round(shares[e]! * 100)}%`).join(", ")}. Arrow keys move it, ⌥ finer; Home or a double-click centres it.`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                padDrag.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                e.currentTarget.focus({ preventScroll: true });
                e.preventDefault();
                setDraft(padAt(e));
              }}
              onPointerMove={(e) => padDrag.current && setDraft(padAt(e))}
              onPointerUp={(e) => {
                if (!padDrag.current) return;
                padDrag.current = false;
                setDraft(null);
                const d = padAt(e);
                if (d.bal && (d.bal.x !== q.bal.x || d.bal.y !== q.bal.y)) set("Blend", d);
              }}
              onPointerCancel={() => {
                padDrag.current = false;
                setDraft(null);
              }}
              onDoubleClick={() => (q.bal.x !== 0.5 || q.bal.y !== 0.5) && set("Centre the Blend", { bal: { x: 0.5, y: 0.5 } })}
              onKeyDown={(e) => {
                const st0 = e.altKey ? 0.005 : 0.02;
                let { x, y } = s.bal;
                if (e.key === "ArrowLeft") x -= st0;
                else if (e.key === "ArrowRight") x += st0;
                else if (e.key === "ArrowUp") y -= st0;
                else if (e.key === "ArrowDown") y += st0;
                else if (e.key === "Home") {
                  x = 0.5;
                  y = 0.5;
                } else return;
                e.preventDefault();
                e.stopPropagation();
                soon("Blend", { bal: { x: r3(clamp(x, 0, 1)), y: r3(clamp(y, 0, 1)) } });
              }}
            />
          </section>
          <section className="md-pp-card md-cq-box" aria-label="Territory" data-guide="cq-territory">
            <h3>Territory</h3>
            <p className="md-cq-sub">Give each module its part of the spectrum. Drag the white nodes.</p>
            <div className="md-cq-tgh">Frequency <span>where each module speaks</span>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="chorus-even" disabled={even} onClick={() => set("Even territory", { freq: Array.from({ length: s.freq.length }, () => [0.25, 0.25, 0.25, 0.25] as const) })}>Even</button>
            </div>
            <canvas
              ref={terr}
              className="md-cq-tc"
              tabIndex={0}
              role="application"
              aria-roledescription="territory graph"
              data-testid="chorus-territory"
              aria-label={`Frequency territory: where each module speaks, 20 Hz to 20 kHz.${terrKey ? ` Node ${terrKey.j + 1}, boundary ${terrKey.k + 1}: ${CQ_NAMES.map((n, e) => `${n} ${Math.round(s.freq[terrKey.j]![e]! * 100)}%`).join(", ")}.` : ""} ${s.freq.map((f, j) => `At ${TLAB[j]!.replace(" Hz", "")} Hz: ${CQ_NAMES.map((n, e) => `${n} ${Math.round(f[e]! * 100)}%`).join(", ")}`).join("; ")}. Keys: ← → pick a node, ↑ ↓ move it, ⌥ finer.`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const h = terrHit(e);
                if (!h) return;
                terrDrag.current = h;
                setHot(h);
                e.currentTarget.setPointerCapture(e.pointerId);
                e.currentTarget.focus({ preventScroll: true });
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setDraft({ freq: moveBoundary(q.freq, h.k, h.j, terrV(r.height, e.clientY - r.top)) });
              }}
              onPointerMove={(e) => {
                const d = terrDrag.current;
                if (!d) {
                  e.currentTarget.style.cursor = terrHit(e) ? "grab" : "default";
                  return;
                }
                const r = e.currentTarget.getBoundingClientRect();
                setDraft({ freq: moveBoundary(q.freq, d.k, d.j, terrV(r.height, e.clientY - r.top)) });
              }}
              onPointerUp={(e) => {
                const d = terrDrag.current;
                if (!d) return;
                terrDrag.current = null;
                setHot(null);
                setDraft(null);
                const r = e.currentTarget.getBoundingClientRect();
                const freq = moveBoundary(q.freq, d.k, d.j, terrV(r.height, e.clientY - r.top));
                if (JSON.stringify(freq) !== JSON.stringify(q.freq)) set("Move territory node", { freq });
              }}
              onPointerCancel={() => {
                terrDrag.current = null;
                setHot(null);
                setDraft(null);
              }}
              onBlur={() => setTerrKey(null)}
              onKeyDown={(e) => {
                const cur = terrKey ?? { k: 0, j: 0 };
                const n = s.freq.length;
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  // Every node in turn: along the lowest boundary, then the next.
                  const i = clamp(cur.k * n + cur.j + (e.key === "ArrowRight" ? 1 : -1), 0, 3 * n - 1);
                  setTerrKey(terrKey ? { k: Math.floor(i / n), j: i % n } : cur);
                } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  if (!terrKey) setTerrKey(cur);
                  const cum = cumNodes(s.freq);
                  const d = (e.key === "ArrowUp" ? 1 : -1) * (e.altKey ? 0.005 : 0.02);
                  soon("Move territory node", { freq: moveBoundary(s.freq, cur.k, cur.j, cum[cur.k]![cur.j]! + d) });
                } else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            />
          </section>
        </div>
      </div>
      <div className="md-cq-help" data-guide="cq-keys">
        <span><kbd>Space</kbd> play</span>
        <span><kbd>X</kbd> original, hold <kbd>B</kbd></span>
        <span><kbd>D</kbd> hold for chorus only</span>
        <span><kbd>M</kbd> hold for mono</span>
        <span><kbd>1</kbd>–<kbd>4</kbd> solo a module</span>
        <span><kbd>0</kbd> clear solo and mute</span>
        <span><kbd>←</kbd> <kbd>→</kbd> seek</span>
        <span>Double-click a dial to reset it</span>
      </div>
    </div>
  );
}
