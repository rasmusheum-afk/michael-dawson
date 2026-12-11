// Reverb's window after the owner's Quad Reverb artifact (owner's notes, 2026-12-10: "All FX should
// closely match their corresponding artifacts both in processing and interface";
// reference/demos/quad-reverb.html; docs/spec/modules/reverb.md). Laid out as the artifact: the
// presets and Detail; the stage (Song: the input, and each engine's reverb over it in its colour;
// Impulse: each engine's energy over age); the transport (Play, Original, Reverb only, Match
// loudness on a clip, what is heard, the status); the four engine cards (M, S, Trim, their view,
// the Space's menu, their dials) beside the Balance pad and the Territory (age and frequency, the
// priority for Carve); the Negotiate strip (Carve, Align and the bass agreement, Clarity and Hold;
// the macros; the output); the keys. Every change is one named step; no Apply. Original (X
// latches it, B holds it) and Reverb only (D) are view state.
import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type RefObject } from "react";
import { auxNode } from "@md/graph";
import { QUAD_SPACES, REVERB_EVEN_SHARES, REVERB_PRESETS, patchQuadReverb, quadReverbPreset, refuse, reverbPresetOf, setQuadReverb, type Edit, type Project, type QuadReverb, type QuadReverbPatch, type ReverbModule } from "@md/project";
import { TYPING } from "./LoomCompBody.tsx";
import { PanKnob } from "./PanKnob.tsx";
import { useSize, usePaint } from "./ChorusQuadBody.tsx";
import { clamp } from "./chorusPaint.ts";
import {
  paintHall, paintPlate, paintReverbPad, paintReverbTerritory, paintRoom, paintSpace, paintStageImpulse, paintStageSong, plateGeom, roomGeom, rqCumNodes, rqMoveBoundary, rqShares, rqWeights, RQ_COLOURS, RQ_NAMES, RQ_SPACES, RQ_TLAB, rtV, rtX, rtY, spaceGeom, yEnv,
} from "./reverbPaint.ts";
import type { WinProps } from "./windows.tsx";

type Q = QuadReverb;
type E = 0 | 1 | 2 | 3;
const ENGINES: readonly E[] = [0, 1, 2, 3];
const IDS = ["room", "hall", "plate", "space"] as const;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const sgn = (v: number, d: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const fmtT = (s: number) => {
  const t = Math.max(0, s);
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
};
const four = <T,>(a: readonly T[], e: number, x: T) => a.map((y, i) => (i === e ? x : y)) as unknown as readonly [T, T, T, T];

/** A dial (the artifact's `specs` and `buildNeg`): what it reads, what it changes, its range. */
interface Spec {
  readonly label: string;
  get(s: Q): number;
  patch(v: number): QuadReverbPatch;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly log?: boolean;
  readonly bi?: boolean;
  readonly def: number;
  fmt(v: number, s: Q): string;
  /** Under Detail (the artifact's Detailed view). */
  readonly adv?: boolean;
}

const SPECS: Readonly<Record<E, readonly Spec[]>> = {
  0: [
    { label: "Size", get: (s) => s.room.size, patch: (v) => ({ room: { size: v } }), min: 0, max: 1, step: 0.001, def: 0.5, fmt: (v, s) => `${(5 + 35 * clamp(v + 0.22 * s.size, 0, 1)).toFixed(0)} m` },
    { label: "Absorb", get: (s) => s.room.absorb, patch: (v) => ({ room: { absorb: v } }), min: 0, max: 100, step: 0.1, def: 45, fmt: (v) => `${v.toFixed(0)}%` },
    { label: "Spread", get: (s) => s.room.spread, patch: (v) => ({ room: { spread: v } }), min: 0, max: 100, step: 0.1, def: 50, adv: true, fmt: (v) => `${v.toFixed(0)}%` },
  ],
  1: [
    { label: "Decay", get: (s) => s.hall.decayS, patch: (v) => ({ hall: { decayS: r3(v) } }), min: 0.4, max: 12, log: true, def: 2.6, fmt: (v) => `${v.toFixed(1)} s` },
    { label: "Density", get: (s) => s.hall.density, patch: (v) => ({ hall: { density: v } }), min: 0, max: 1, step: 0.001, def: 0.7, fmt: pct },
    { label: "Motion", get: (s) => s.hall.motion, patch: (v) => ({ hall: { motion: v } }), min: 0, max: 1, step: 0.001, def: 0.35, adv: true, fmt: pct },
    { label: "Low decay", get: (s) => s.hall.low, patch: (v) => ({ hall: { low: r3(v) } }), min: 0.4, max: 2.5, log: true, def: 1.15, adv: true, fmt: (v) => `×${v.toFixed(2)}` },
    { label: "High decay", get: (s) => s.hall.high, patch: (v) => ({ hall: { high: r3(v) } }), min: 0.2, max: 1.5, log: true, def: 0.6, adv: true, fmt: (v) => `×${v.toFixed(2)}` },
    { label: "Build", get: (s) => s.hall.buildMs, patch: (v) => ({ hall: { buildMs: v } }), min: 0, max: 150, step: 0.1, def: 25, adv: true, fmt: (v) => `${v.toFixed(0)} ms` },
  ],
  2: [
    { label: "Decay", get: (s) => s.plate.decayS, patch: (v) => ({ plate: { decayS: r3(v) } }), min: 0.3, max: 8, log: true, def: 1.7, fmt: (v) => `${v.toFixed(1)} s` },
    { label: "Tone", get: (s) => s.plate.tone, patch: (v) => ({ plate: { tone: v } }), min: -1, max: 1, step: 0.001, bi: true, def: 0.2, fmt: (v) => sgn(v, 2) },
    { label: "Splash", get: (s) => s.plate.splash, patch: (v) => ({ plate: { splash: v } }), min: 0, max: 1, step: 0.001, def: 0.3, adv: true, fmt: pct },
    { label: "Colour", get: (s) => s.plate.colour, patch: (v) => ({ plate: { colour: v } }), min: 0, max: 1, step: 0.001, def: 0.4, adv: true, fmt: pct },
  ],
  3: [
    { label: "Stretch", get: (s) => s.space.stretch, patch: (v) => ({ space: { stretch: r3(v) } }), min: 0.5, max: 2, log: true, def: 1, fmt: (v) => `×${v.toFixed(2)}` },
    { label: "Swell", get: (s) => s.space.swell, patch: (v) => ({ space: { swell: v } }), min: 0, max: 1, step: 0.001, def: 0, fmt: pct },
    { label: "Tone", get: (s) => s.space.tone, patch: (v) => ({ space: { tone: v } }), min: -1, max: 1, step: 0.001, bi: true, def: 0, fmt: (v) => sgn(v, 2) },
    { label: "Pitch", get: (s) => s.space.pitch, patch: (v) => ({ space: { pitch: v } }), min: -12, max: 12, step: 0.1, bi: true, def: 0, adv: true, fmt: (v) => `${sgn(v, 1)} st` },
  ],
};

/** The negotiation's dials, the macros and the output (the artifact's `buildNeg`). */
const CARVE: Spec = { label: "Carve", get: (s) => s.neg.carve, patch: (v) => ({ neg: { carve: v } }), min: 0, max: 1, step: 0.001, def: 0.35, fmt: pct };
const CLARITY: Spec = { label: "Clarity", get: (s) => s.neg.clarity, patch: (v) => ({ neg: { clarity: v } }), min: 0, max: 9, step: 0.1, def: 3, fmt: (v) => `${v.toFixed(1)} dB` };
const HOLD: Spec = { label: "Hold", get: (s) => s.neg.holdMs, patch: (v) => ({ neg: { holdMs: v } }), min: 0, max: 400, step: 5, def: 90, adv: true, fmt: (v) => `${v.toFixed(0)} ms` };
const MACROS: readonly Spec[] = [
  { label: "Size", get: (s) => s.size, patch: (v) => ({ size: v }), min: -1, max: 1, step: 0.01, bi: true, def: 0, fmt: (v) => sgn(v, 2) },
  { label: "Tone", get: (s) => s.tone, patch: (v) => ({ tone: v }), min: -1, max: 1, step: 0.01, bi: true, def: 0, fmt: (v) => sgn(v, 2) },
];
const output = (mixDef: number): readonly Spec[] => [
  { label: "Mix", get: (s) => s.neg.mix, patch: (v) => ({ neg: { mix: v } }), min: 0, max: 1, step: 0.001, def: mixDef, fmt: pct },
  { label: "Pre-delay", get: (s) => s.neg.preMs, patch: (v) => ({ neg: { preMs: v } }), min: -200, max: 300, step: 1, bi: true, def: 0, adv: true, fmt: (v) => `${sgn(v, 0)} ms` },
  { label: "Low cut", get: (s) => s.neg.hp, patch: (v) => ({ neg: { hp: Math.round(v) } }), min: 20, max: 1000, log: true, def: 20, adv: true, fmt: (v) => (v <= 22 ? "Off" : `${v.toFixed(0)} Hz`) },
  { label: "High cut", get: (s) => s.neg.lp, patch: (v) => ({ neg: { lp: Math.round(v) } }), min: 2000, max: 20_000, log: true, def: 20_000, adv: true, fmt: (v) => (v >= 19_500 ? "Off" : `${(v / 1000).toFixed(1)} kHz`) },
  { label: "Width", get: (s) => s.neg.width, patch: (v) => ({ neg: { width: v } }), min: 0, max: 2, step: 0.001, def: 1, adv: true, fmt: pct },
];

/** The Space's canvas from the keys: its trim start (0), its four dots (1 to 4), its trim end (5). */
const SPACE_KEYS = ["trim start", "dot 1", "dot 2", "dot 3", "dot 4", "trim end"] as const;

/** A point over a view (the Room's source and listener, the Plate's drive and pickup): a button
 *  that drags, and that the arrows move (⌥ finer). */
function PointButton(p: {
  readonly letter: string;
  readonly filled: boolean;
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly testId: string;
  readonly guide: string;
  onDrag(e: { clientX: number; clientY: number }): void;
  onDrop(e: { clientX: number; clientY: number } | null): void;
  onStep(dx: number, dy: number, fine: boolean): void;
}) {
  const drag = useRef<{ moved: boolean } | null>(null);
  return (
    <button
      type="button"
      className={`md-cq-mic md-rq-pt${p.filled ? " md-rq-pt-fill" : ""}`}
      data-guide={p.guide}
      data-testid={p.testId}
      style={{ left: p.x, top: p.y }}
      aria-label={p.label}
      title="Drag it, or move it with the arrows"
      onPointerDown={(ev) => {
        if (ev.button !== 0) return;
        ev.currentTarget.setPointerCapture(ev.pointerId);
        ev.preventDefault();
        ev.currentTarget.focus({ preventScroll: true });
        drag.current = { moved: false };
      }}
      onPointerMove={(ev) => {
        if (!drag.current) return;
        drag.current.moved = true;
        p.onDrag(ev);
      }}
      onPointerUp={(ev) => {
        const d = drag.current;
        drag.current = null;
        if (d) p.onDrop(d.moved ? ev : null);
      }}
      onPointerCancel={() => {
        drag.current = null;
        p.onDrop(null);
      }}
      onKeyDown={(ev) => {
        const dx = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
        const dy = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
        if (!dx && !dy) return;
        ev.preventDefault();
        ev.stopPropagation();
        p.onStep(dx, dy, ev.altKey);
      }}
    >
      {p.letter}
    </button>
  );
}

export function ReverbQuadBody(p: WinProps & { m: ReverbModule & { quadReverb: QuadReverb } }) {
  const t = p.track;
  const m = p.m;
  const q = m.quadReverb;
  const onClip = p.host !== undefined;
  // A dial, the puck, a point, a territory node or a Space handle while it moves: shown (and
  // drawn) before it is kept, then kept as one step.
  const [draft, setDraft] = useState<QuadReverbPatch | null>(null);
  const s: Q = draft ? patchQuadReverb(q, draft) : q;
  const v = p.reverbQuadView?.(t.id, m.id, draft ? s : undefined) ?? null;
  const look = v?.look ?? null;
  const rate = v?.rate ?? 48_000;
  const span = look?.span ?? 0;
  const [detail, setDetail] = useState(false);
  const [stage, setStage] = useState<"song" | "impulse">("song");
  const P = useRef(p);
  P.current = p;
  const edit = (label: string, f: (x: Project) => Edit) => P.current.onEdit(`${label} · Reverb · ${t.name}`, f);
  const set = (label: string, patch: QuadReverbPatch | ((x: Q) => Q | string)) => edit(label, (x) => setQuadReverb(x, t.id, m.id, patch));
  // On an aux the Reverb is all reverb: a preset keeps its Mix, and the Mix's default is 100 %.
  const keepMix = !onClip;

  // Keys and the wheel on the pad, the territory, the points and the Space: shown at once, one
  // step 300 ms after the last (as a dial's).
  const pending = useRef<{ label: string; patch: QuadReverbPatch } | null>(null);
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
  const soon = (label: string, patch: QuadReverbPatch) => {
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
  // held); only the reverb (D held, or its button held). On a clip or set: the clip as it was, or
  // the reverb's wet at the mix's level. On an aux: the mix without the aux, or the aux alone. ----
  type Mode = "mix" | "original" | "wet";
  const shownMode = (): Mode => {
    const pp = P.current;
    if (onClip) {
      const a = pp.noiseAudition && pp.noiseAudition.host === t.id && pp.noiseAudition.module === m.id ? pp.noiseAudition.mode : "processed";
      return a === "original" ? "original" : a === "resonance" ? "wet" : "mix";
    }
    const a = pp.reverbAudition && pp.reverbAudition.aux === t.id && pp.reverbAudition.module === m.id ? pp.reverbAudition.mode : null;
    return a === "original" ? "original" : a === "reverb" ? "wet" : "mix";
  };
  const audition = shownMode();
  const auditionRef = useRef(audition);
  auditionRef.current = audition;
  const latched = useRef<"original" | "mix">(audition === "original" ? "original" : "mix");
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: Mode) => {
    const pp = P.current;
    if (onClip) pp.onNoiseAudition?.(t.id, m.id, mode === "original" ? "original" : mode === "wet" ? "resonance" : "processed");
    else pp.onReverbAudition?.(t.id, m.id, mode === "original" ? "original" : mode === "wet" ? "reverb" : null);
  };
  const choose = (mode: "original" | "mix") => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const hold = (code: string) => {
    if (held.current) return;
    held.current = code;
    setHolding(code);
    hear(code === "KeyB" ? "original" : "wet");
  };
  const release = (code?: string) => {
    const h = held.current;
    if (!h || (code && code !== h)) return;
    held.current = null;
    setHolding(null);
    hear(latched.current);
  };
  const wetHeld = holding === "KeyD" || holding === "ptrD";
  const hearing = wetHeld || audition === "wet" ? "reverb only" : holding === "KeyB" || audition === "original" ? "original" : "mix";

  // ---- the window's keys (the artifact's): Space plays (as everywhere), X the original, B and D
  // held, 1 to 4 solo an engine, 0 clears solo and mute, ← → seek (⇧ 5 s) ----
  const root = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    const own = el.closest("canvas, select, [role=slider], [role=radio], .md-rq-pt") !== null;
    if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? "mix" : "original");
    } else if (e.code === "KeyB" || e.code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(e.code);
    } else if (/^(Digit|Numpad)[1-4]$/.test(e.code) && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const k = Number(e.code.slice(-1)) - 1;
      const q0 = P.current.m.quadReverb;
      set(`${q0.solo[k] ? "Unsolo" : "Solo"} ${RQ_NAMES[k]}`, { solo: four(q0.solo, k, !q0.solo[k]) });
    } else if ((e.code === "Digit0" || e.code === "Numpad0") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const q0 = P.current.m.quadReverb;
      if (!e.repeat && (q0.solo.some(Boolean) || q0.mute.some(Boolean))) set("Clear solo and mute", { solo: [false, false, false, false], mute: [false, false, false, false] });
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !own) {
      const pp = P.current;
      const vv = pp.reverbQuadView?.(pp.track.id, pp.m.id) ?? null;
      if (!vv?.look) return;
      e.preventDefault();
      e.stopPropagation();
      const step = (e.shiftKey ? 5 : 1) * vv.rate * (e.key === "ArrowRight" ? 1 : -1);
      pp.onSeek?.(Math.round(clamp(pp.playhead + step, vv.at, vv.at + vv.look.span)));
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
      if (held.current || latched.current !== "mix" || auditionRef.current !== "mix") {
        if (onClip) pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
        else pp.onReverbAudition?.(pp.track.id, pp.m.id, null);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reverb only, held for as long as the pointer or Space or Return holds it.
  const holdButton = {
    onPointerDown: (e: RPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      hold("ptrD");
    },
    onPointerUp: () => release("ptrD"),
    onPointerCancel: () => release("ptrD"),
    onKeyDown: (e: RKeyboardEvent<HTMLButtonElement>) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold("ptrD");
    },
    onKeyUp: (e: RKeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "Enter" || e.key === " ") release("ptrD");
    },
    onBlur: () => release("ptrD"),
  };

  // ---- a dial (the artifact's knob, as PAN+'s window draws it) ----
  // An engine's dial is named for its engine ("Hall decay"); the others by themselves ("Mix").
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
      note={`, ${owner ?? "Reverb"}`}
      testId={testId}
      fmt={(x) => sp.fmt(x, s)}
      onPreview={(x) => setDraft(x === null ? null : sp.patch(x))}
      onCommit={(x) => set(owner ? `${owner} ${sp.label.toLowerCase()}` : sp.label, sp.patch(x))}
    />
  );

  // ---- the stage ----
  const stg = useRef<HTMLCanvasElement>(null);
  const stgSize = useSize(stg);
  const seen = useRef({ ids: new WeakMap<object, number>(), next: 0 });
  const idOf = (o: object | null) => {
    if (!o) return 0;
    let n = seen.current.ids.get(o);
    if (!n) seen.current.ids.set(o, (n = ++seen.current.next));
    return n;
  };
  const lookId = idOf(look);
  const wts = rqWeights(s);
  const wgt = wts.join(",");
  usePaint(
    stg,
    (ps) => {
      if (!look) {
        ps.g.fillStyle = ps.v("--md-well");
        ps.g.fillRect(0, 0, ps.w, ps.h);
        ps.g.fillStyle = ps.v("--md-text-2");
        ps.g.font = `11px ${ps.v("--md-mono")}`;
        ps.g.textAlign = "center";
        ps.g.fillText("Rendering…", ps.w / 2, ps.h / 2);
        ps.g.textAlign = "left";
        return;
      }
      if (stage === "song") paintStageSong(ps, look, s, span);
      else paintStageImpulse(ps, look, s);
    },
    [stgSize.w, stgSize.h, lookId, stage, wgt, s.neg.mix, span],
  );
  // The engines the stage draws (a muted engine, or one left out by a solo, draws nothing).
  const drawn = ENGINES.filter((e) => wts[e]! > 0).map((e) => RQ_NAMES[e]);
  const drawnWords = drawn.length === 4 ? "all four engines" : drawn.length ? drawn.join(", ") : "no engine: each is muted or left out by a solo";
  const pos = v ? p.playhead - v.at : 0;
  const dur = span / rate;
  const seekTo = (e: { clientX: number }) => {
    const c = stg.current;
    if (!c || !v || span <= 0) return;
    const r = c.getBoundingClientRect();
    p.onSeek?.(v.at + Math.round(clamp((e.clientX - r.left) / r.width, 0, 1) * span));
  };
  const seeking = useRef(false);
  // The playhead, moved without redrawing the stage.
  const ph = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ph.current;
    if (!el) return;
    const f = span > 0 ? pos / span : -1;
    el.style.display = stage !== "song" || f < 0 || f > 1 || stgSize.w <= 0 ? "none" : "block";
    el.style.left = `${f * stgSize.w - 0.75}px`;
  });

  // ---- the engine views ----
  const cv0 = useRef<HTMLCanvasElement>(null);
  const cv1 = useRef<HTMLCanvasElement>(null);
  const cv2 = useRef<HTMLCanvasElement>(null);
  const cv3 = useRef<HTMLCanvasElement>(null);
  const cvs: readonly RefObject<HTMLCanvasElement | null>[] = [cv0, cv1, cv2, cv3];
  const sz0 = useSize(cv0);
  const sz1 = useSize(cv1);
  const sz2 = useSize(cv2);
  const sz3 = useSize(cv3);
  const [spaceKey, setSpaceKey] = useState<number | null>(null);
  const space = v?.space ?? { peaks: null, message: "Loading impulse response…" };
  const spaceName = s.space.lib === "file" ? (s.space.file?.name.split("/").pop() ?? "File") : (RQ_SPACES[s.space.lib] ?? s.space.lib);
  usePaint(cv0, (ps) => paintRoom(ps, s, true), [sz0.w, sz0.h, s.room, s.size, s.tone]);
  usePaint(cv1, (ps) => paintHall(ps, s, true), [sz1.w, sz1.h, s.hall, s.size, s.tone]);
  usePaint(cv2, (ps) => paintPlate(ps, s, true), [sz2.w, sz2.h, s.plate, s.size, s.tone]);
  usePaint(cv3, (ps) => paintSpace(ps, s.space, true, space.peaks, space.peaks ? space.seconds : 0, space.peaks ? "" : space.message, spaceName, spaceKey), [sz3.w, sz3.h, s.space, space.peaks, spaceKey, spaceName, space.peaks ? null : space.message]);
  const viewWords = (e: E): string => {
    if (e === 0) {
      const W = 5 + 35 * clamp(s.room.size + 0.22 * s.size, 0, 1);
      return `Room: ${W.toFixed(0)} by ${(W * 0.68).toFixed(0)} m, walls ${Math.round(clamp(s.room.absorb - 25 * s.tone, 0, 100))}% absorbent; the source and the listener are the buttons S and L.`;
    }
    if (e === 1) {
      const T = clamp(s.hall.decayS * 2 ** s.size, 0.3, 12);
      return `Hall decay: RT60 ${T.toFixed(1)} s, lows ×${clamp(s.hall.low * 2 ** (-0.5 * s.tone), 0.3, 3).toFixed(2)}, highs ×${clamp(s.hall.high * 2 ** s.tone, 0.15, 2).toFixed(2)}, build-up ${s.hall.buildMs.toFixed(0)} ms.`;
    }
    if (e === 2) return s.plate.spring ? `Spring, decay ${clamp(s.plate.decayS * 2 ** (0.8 * s.size), 0.3, 8).toFixed(1)} s.` : `Plate: the drive D and the pickup P are ${Math.hypot(s.plate.dx - s.plate.px, s.plate.dy - s.plate.py).toFixed(2)} apart.`;
    return space.peaks ? `${spaceName}: ${(space.seconds * (s.space.trimEnd - s.space.trimStart)).toFixed(1)} s as trimmed, from ${pct(s.space.trimStart)} to ${pct(s.space.trimEnd)} of it; envelope ${s.space.env.map((x) => `${sgn(x, 1)} dB`).join(", ")}.` : space.message;
  };

  // ---- the points over the Room and the Plate ----
  const G0 = roomGeom(sz0.w, sz0.h, s);
  const G2 = plateGeom(sz2.w, sz2.h);
  type Pt = "s" | "l" | "d" | "p";
  const ptPatch = (k: Pt, fx: number, fy: number): QuadReverbPatch => {
    const x = r3(fx);
    const y = r3(fy);
    return k === "s" ? { room: { sx: x, sy: y } } : k === "l" ? { room: { lx: x, ly: y } } : k === "d" ? { plate: { dx: x, dy: y } } : { plate: { px: x, py: y } };
  };
  const ptAt = (k: Pt, e: { clientX: number; clientY: number }): QuadReverbPatch => {
    const room = k === "s" || k === "l";
    const c = (room ? cv0 : cv2).current!;
    const r = c.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (room) {
      const G = roomGeom(r.width, r.height, s);
      return ptPatch(k, clamp((x - G.x0) / Math.max(1, G.rw), 0.04, 0.96), clamp((y - G.y0) / Math.max(1, G.rh), 0.04, 0.96));
    }
    const G = plateGeom(r.width, r.height);
    return ptPatch(k, clamp((x - G.x) / Math.max(1, G.pw), 0.05, 0.95), clamp((y - G.y) / Math.max(1, G.ph), 0.05, 0.95));
  };
  const ptOf = (k: Pt) => (k === "s" ? [q.room.sx, q.room.sy] : k === "l" ? [q.room.lx, q.room.ly] : k === "d" ? [q.plate.dx, q.plate.dy] : [q.plate.px, q.plate.py]) as [number, number];
  const ptName = { s: "Room source", l: "Room listener", d: "Plate drive", p: "Plate pickup" } as const;
  const ptDrop = (k: Pt, e: { clientX: number; clientY: number } | null) => {
    setDraft(null);
    if (!e) return;
    const patch = ptAt(k, e);
    const [ox, oy] = ptOf(k);
    const nv = (patch.room ?? patch.plate) as Record<string, number>;
    const [nx, ny] = k === "s" ? [nv.sx!, nv.sy!] : k === "l" ? [nv.lx!, nv.ly!] : k === "d" ? [nv.dx!, nv.dy!] : [nv.px!, nv.py!];
    if (nx !== ox || ny !== oy) set(`Move ${ptName[k]}`, patch);
  };
  const ptStep = (k: Pt, dx: number, dy: number, fine: boolean) => {
    const room = k === "s" || k === "l";
    const [lo, hi] = room ? [0.04, 0.96] : [0.05, 0.95];
    const cur = k === "s" ? [s.room.sx, s.room.sy] : k === "l" ? [s.room.lx, s.room.ly] : k === "d" ? [s.plate.dx, s.plate.dy] : [s.plate.px, s.plate.py];
    const st = fine ? 0.005 : 0.02;
    soon(`Move ${ptName[k]}`, ptPatch(k, clamp(cur[0]! + dx * st, lo, hi), clamp(cur[1]! + dy * st, lo, hi)));
  };
  const point = (k: Pt) => {
    const room = k === "s" || k === "l";
    if (room ? sz0.w <= 0 : sz2.w <= 0 || s.plate.spring) return null;
    const [fx, fy] = k === "s" ? [s.room.sx, s.room.sy] : k === "l" ? [s.room.lx, s.room.ly] : k === "d" ? [s.plate.dx, s.plate.dy] : [s.plate.px, s.plate.py];
    const x = room ? G0.x0 + fx * G0.rw : G2.x + fx * G2.pw;
    const y = room ? G0.y0 + fy * G0.rh : G2.y + fy * G2.ph;
    return (
      <PointButton
        key={k}
        letter={k.toUpperCase()}
        filled={k === "s" || k === "d"}
        x={x}
        y={y}
        label={`${ptName[k]}: ${Math.round(fx * 100)}% across, ${Math.round(fy * 100)}% down. Arrows move it, ⌥ finer.`}
        testId={`reverb-pt-${k}`}
        guide={room ? "rq-room-points" : "rq-plate-points"}
        onDrag={(e) => setDraft(ptAt(k, e))}
        onDrop={(e) => ptDrop(k, e)}
        onStep={(dx, dy, fine) => ptStep(k, dx, dy, fine)}
      />
    );
  };
  // A press on the view near a point (30 px, as the artifact's) drags the nearest.
  const viewDrag = useRef<Pt | null>(null);
  const viewDown = (e: 0 | 2, ev: RPointerEvent<HTMLCanvasElement>) => {
    if (ev.button !== 0 || (e === 2 && s.plate.spring)) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    let best: Pt | null = null;
    let bd = 30;
    for (const k of (e === 0 ? ["s", "l"] : ["d", "p"]) as Pt[]) {
      const [fx, fy] = ptOf(k);
      const px = e === 0 ? G0.x0 + fx * G0.rw : G2.x + fx * G2.pw;
      const py = e === 0 ? G0.y0 + fy * G0.rh : G2.y + fy * G2.ph;
      const d = Math.hypot(px - x, py - y);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    if (!best) return;
    viewDrag.current = best;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    ev.preventDefault();
    setDraft(ptAt(best, ev));
  };

  // ---- the Space's trim handles and envelope dots ----
  const spDrag = useRef<{ k: number; moved: boolean } | null>(null);
  const spAt = (k: number, e: { clientX: number; clientY: number }): QuadReverbPatch => {
    const c = cv3.current!;
    const r = c.getBoundingClientRect();
    const u = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
    if (k === 0) return { space: { trimStart: r3(Math.min(u, q.space.trimEnd - 0.04)) } };
    if (k === 5) return { space: { trimEnd: r3(Math.max(u, q.space.trimStart + 0.04)) } };
    return { space: { env: four(q.space.env, k - 1, yEnv(r.height, e.clientY - r.top)) } };
  };
  const spDown = (ev: RPointerEvent<HTMLCanvasElement>) => {
    if (ev.button !== 0 || !space.peaks) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    const G = spaceGeom(r.width, r.height, q.space);
    let best = -1;
    let bd = 16;
    G.dots.forEach((d, k) => {
      const dd = Math.hypot(d.x - x, d.y - y);
      if (dd < bd) {
        bd = dd;
        best = k + 1;
      }
    });
    if (best < 0) {
      bd = 14;
      for (const [k, xx] of [[0, G.xs], [5, G.xe]] as const) {
        const dd = Math.abs(xx - x);
        if (dd < bd) {
          bd = dd;
          best = k;
        }
      }
    }
    if (best < 0) best = Math.abs(x - G.xs) < Math.abs(x - G.xe) ? 0 : 5;
    spDrag.current = { k: best, moved: true };
    setSpaceKey(best);
    ev.currentTarget.setPointerCapture(ev.pointerId);
    ev.currentTarget.focus({ preventScroll: true });
    ev.preventDefault();
    setDraft(spAt(best, ev));
  };
  const spLabel = (k: number) => (k === 0 ? "Move Space trim start" : k === 5 ? "Move Space trim end" : `Move Space envelope dot ${k}`);
  const spUp = (ev: RPointerEvent<HTMLCanvasElement>) => {
    const d = spDrag.current;
    spDrag.current = null;
    setDraft(null);
    if (!d) return;
    const patch = spAt(d.k, ev);
    const next = patchQuadReverb(q, patch).space;
    if (next.trimStart !== q.space.trimStart || next.trimEnd !== q.space.trimEnd || next.env.some((x, i) => x !== q.space.env[i])) set(spLabel(d.k), patch);
  };
  const spKeys = (e: RKeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || !space.peaks) return;
    const k = spaceKey ?? 0;
    const sp = s.space;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey) {
      setSpaceKey(spaceKey === null ? 0 : clamp(k + (e.key === "ArrowRight" ? 1 : -1), 0, 5));
    } else if (e.key === "Home" || e.key === "End") setSpaceKey(e.key === "Home" ? 0 : 5);
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.shiftKey) {
      if (k !== 0 && k !== 5) return void edit("Move Space trim", () => refuse("Pick a trim handle first: ← → step through the handles and the dots."));
      const d = (e.key === "ArrowRight" ? 1 : -1) * (e.altKey ? 0.001 : 0.01);
      if (k === 0) soon(spLabel(0), { space: { trimStart: r3(clamp(sp.trimStart + d, 0, sp.trimEnd - 0.04)) } });
      else soon(spLabel(5), { space: { trimEnd: r3(clamp(sp.trimEnd + d, sp.trimStart + 0.04, 1)) } });
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (k < 1 || k > 4) return void edit("Move Space envelope dot", () => refuse("Pick a dot first: ← → step through the handles and the dots; ⇧← → move a trim handle."));
      const d = (e.key === "ArrowUp" ? 1 : -1) * (e.altKey ? 0.1 : 0.5);
      soon(spLabel(k), { space: { env: four(sp.env, k - 1, clamp(Math.round((sp.env[k - 1]! + d) * 10) / 10, -24, 6)) } });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- the Balance pad ----
  const pad = useRef<HTMLCanvasElement>(null);
  const padSize = useSize(pad);
  const padDrag = useRef(false);
  usePaint(pad, (ps) => paintReverbPad(ps, s.bal), [padSize.w, padSize.h, s.bal.x, s.bal.y]);
  const padAt = (e: { clientX: number; clientY: number }): QuadReverbPatch => {
    const r = pad.current!.getBoundingClientRect();
    return { bal: { x: r3(clamp((e.clientX - r.left) / r.width, 0, 1)), y: r3(clamp((e.clientY - r.top) / r.height, 0, 1)) } };
  };
  const shares = rqShares(s.bal);

  // ---- the territories ----
  const tAge = useRef<HTMLCanvasElement>(null);
  const tFreq = useRef<HTMLCanvasElement>(null);
  const ageSize = useSize(tAge);
  const freqSize = useSize(tFreq);
  type Kind = "age" | "freq";
  const [hot, setHot] = useState<{ kind: Kind; k: number; j: number } | null>(null);
  const [terrKey, setTerrKey] = useState<{ kind: Kind; k: number; j: number } | null>(null);
  const terrDrag = useRef<{ kind: Kind; k: number; j: number } | null>(null);
  const shownHot = (kind: Kind) => {
    const h = hot ?? terrKey;
    return h && h.kind === kind ? { k: h.k, j: h.j } : null;
  };
  const hotAge = shownHot("age");
  const hotFreq = shownHot("freq");
  usePaint(tAge, (ps) => paintReverbTerritory(ps, "age", s.age, s.order, hotAge), [ageSize.w, ageSize.h, s.age, s.order, hotAge?.k, hotAge?.j]);
  usePaint(tFreq, (ps) => paintReverbTerritory(ps, "freq", s.freq, s.order, hotFreq), [freqSize.w, freqSize.h, s.freq, s.order, hotFreq?.k, hotFreq?.j]);
  const terrHit = (kind: Kind, e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const cum = rqCumNodes(s[kind], s.order);
    let best: { kind: Kind; k: number; j: number } | null = null;
    let bd = 22;
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < s[kind].length; j++) {
        const d = Math.hypot(rtX(r.width, j / (s[kind].length - 1)) - x, rtY(r.height, cum[k]![j]!) - y);
        if (d < bd) {
          bd = d;
          best = { kind, k, j };
        }
      }
    }
    return best;
  };
  const terrPatch = (kind: Kind, nodes: Q["age"]): QuadReverbPatch => (kind === "age" ? { age: nodes } : { freq: nodes });
  const isEven = (n: Q["age"]) => n.every((x) => x.every((y) => Math.abs(y - 0.25) < 1e-9));
  const territory = (kind: Kind, ref: RefObject<HTMLCanvasElement | null>) => {
    const nodes = s[kind];
    const key = terrKey && terrKey.kind === kind ? terrKey : null;
    const words = kind === "age" ? "Age territory: when each engine speaks, 5 ms to 20 s" : "Frequency territory: where each engine speaks, 20 Hz to 20 kHz";
    const at = RQ_TLAB[kind];
    return (
      <canvas
        ref={ref}
        className="md-cq-tc"
        tabIndex={0}
        role="application"
        aria-roledescription="territory graph"
        data-testid={`reverb-territory-${kind}`}
        aria-label={`${words}, stacked in the priority order.${key ? ` Node ${key.j + 1}, boundary ${key.k + 1}: ${RQ_NAMES.map((n, e) => `${n} ${Math.round(nodes[key.j]![e]! * 100)}%`).join(", ")}.` : ""} ${nodes.map((f, j) => `At ${at[j]}: ${RQ_NAMES.map((n, e) => `${n} ${Math.round(f[e]! * 100)}%`).join(", ")}`).join("; ")}. Keys: ← → pick a node, ↑ ↓ move it, ⌥ finer.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const h = terrHit(kind, e);
          if (!h) return;
          terrDrag.current = h;
          setHot(h);
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus({ preventScroll: true });
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setDraft(terrPatch(kind, rqMoveBoundary(q[kind], q.order, h.k, h.j, rtV(r.height, e.clientY - r.top))));
        }}
        onPointerMove={(e) => {
          const d = terrDrag.current;
          if (!d || d.kind !== kind) {
            e.currentTarget.style.cursor = terrHit(kind, e) ? "grab" : "default";
            return;
          }
          const r = e.currentTarget.getBoundingClientRect();
          setDraft(terrPatch(kind, rqMoveBoundary(q[kind], q.order, d.k, d.j, rtV(r.height, e.clientY - r.top))));
        }}
        onPointerUp={(e) => {
          const d = terrDrag.current;
          if (!d || d.kind !== kind) return;
          terrDrag.current = null;
          setHot(null);
          setDraft(null);
          const r = e.currentTarget.getBoundingClientRect();
          const next = rqMoveBoundary(q[kind], q.order, d.k, d.j, rtV(r.height, e.clientY - r.top));
          if (JSON.stringify(next) !== JSON.stringify(q[kind])) set(`Move ${kind === "age" ? "age" : "frequency"} territory node`, terrPatch(kind, next));
        }}
        onPointerCancel={() => {
          terrDrag.current = null;
          setHot(null);
          setDraft(null);
        }}
        onBlur={() => setTerrKey(null)}
        onKeyDown={(e) => {
          const cur = key ?? { kind, k: 0, j: 0 };
          const n = nodes.length;
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            // Every node in turn: along the lowest boundary, then the next.
            const i = clamp(cur.k * n + cur.j + (e.key === "ArrowRight" ? 1 : -1), 0, 3 * n - 1);
            setTerrKey(key ? { kind, k: Math.floor(i / n), j: i % n } : cur);
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            if (!key) setTerrKey(cur);
            const cum = rqCumNodes(nodes, s.order);
            const d = (e.key === "ArrowUp" ? 1 : -1) * (e.altKey ? 0.005 : 0.02);
            soon(`Move ${kind === "age" ? "age" : "frequency"} territory node`, terrPatch(kind, rqMoveBoundary(nodes, s.order, cur.k, cur.j, cum[cur.k]![cur.j]! + d)));
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
    );
  };

  // ---- the negotiation ----
  const rep = look?.report ?? null;
  let most = 0;
  if (rep) for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (r !== c) most = Math.max(most, rep.rho[r]![c]!);
  const agreeText = rep ? `Bass agreement ${Math.round(most * 100)}%${most >= 0.2 ? "" : ", nothing to align"}` : "Bass agreement: measured once rendered";
  const inverted: string[] = [];
  // A pair counts as inverted where it agrees enough for Align to act on it (20 %, the artifact's).
  const flips = (r: number, c: number) => !!rep && (rep.pol[r]?.[c] ?? 1) < 0 && (rep.rho[r]?.[c] ?? 0) >= 0.2;
  if (rep) for (let r = 0; r < 4; r++) for (let c = r + 1; c < 4; c++) if (flips(r, c)) inverted.push(`${RQ_NAMES[r]} with ${RQ_NAMES[c]}`);

  // ---- what is shown above the cards ----
  const preset = reverbPresetOf(s, keepMix);
  const info = !onClip ? "" : v?.matchDb !== null && v?.matchDb !== undefined ? `Mix loudness matched to the original (${sgn(v.matchDb, 1)} dB)` : "Loudness not matched";
  const fx = p.fx;
  const state = p.renderState(auxNode(t.id));
  const status = v?.status ?? (state === "solid" ? "Ready" : "Updating…");
  const statusState = v?.state ?? (state === "solid" ? "ok" : "busy");

  // ---- the Space's menu: the captured spaces, then the Library's impulse responses ----
  const files = v?.impulses ?? [];
  const stored = q.space.file;
  const storedMissing = stored !== undefined && !files.some((f) => f.fingerprint === stored.fingerprint);
  const libValue = s.space.lib === "file" ? `file:${s.space.file?.fingerprint ?? ""}` : s.space.lib;

  // ---- an engine card ----
  const card = (e: E) => {
    const name = RQ_NAMES[e];
    const specs = SPECS[e].filter((x) => detail || !x.adv);
    const busy = v?.busy[e] ?? false;
    return (
      <section key={e} className={`md-pp-card md-cq-quad${busy ? " md-cq-busy" : ""}`} style={{ ["--c" as string]: `var(${RQ_COLOURS[e]})` }} aria-label={name} data-testid={`reverb-card-${IDS[e]}`} data-guide={`rq-${IDS[e]}`}>
        <div className="md-cq-qh">
          <span className="md-cq-dot" aria-hidden="true" />
          <h3>{name}</h3>
          <span className="md-cq-spin" aria-hidden="true" />
          {busy && <span className="md-sr">rendering</span>}
          {e === 2 && (
            <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Plate or spring" data-guide="rq-plate-mode">
              {[false, true].map((spring) => (
                <button key={String(spring)} type="button" aria-pressed={s.plate.spring === spring} data-testid={`reverb-${spring ? "spring" : "plate"}`} onClick={() => q.plate.spring !== spring && set(spring ? "Spring" : "Plate", { plate: { spring } })}>{spring ? "Spring" : "Plate"}</button>
              ))}
            </div>
          )}
          <div className="md-cq-qr" data-guide="rq-switches">
            <div className="md-cq-ms">
              <button type="button" className="md-cq-mb" aria-pressed={s.mute[e]} aria-label={`Mute ${name}`} title={`Mute ${name}`} data-testid={`reverb-mute-${IDS[e]}`}
                onClick={() => set(`${q.mute[e] ? "Unmute" : "Mute"} ${name}`, { mute: four(q.mute, e, !q.mute[e]) })}>M</button>
              <button type="button" className="md-cq-mb" aria-pressed={s.solo[e]} aria-label={`Solo ${name}`} title={`Solo ${name} (key ${e + 1})`} data-testid={`reverb-solo-${IDS[e]}`}
                onClick={() => set(`${q.solo[e] ? "Unsolo" : "Solo"} ${name}`, { solo: four(q.solo, e, !q.solo[e]) })}>S</button>
            </div>
            {dial({ label: "Trim", get: (x) => x.trim[e]!, patch: (x) => ({ trim: four(q.trim, e, x) }), min: -24, max: 6, step: 0.5, bi: true, def: 0, fmt: (x) => `${sgn(x, 1)} dB` }, name, `reverb-trim-${IDS[e]}`, true)}
          </div>
        </div>
        <div className="md-cq-qvw">
          <canvas
            ref={cvs[e]}
            className={`md-cq-qv${e === 3 ? " md-rq-space" : ""}`}
            {...(e === 3
              ? {
                  tabIndex: 0,
                  role: "application",
                  // ⌥⇧ and the arrows move a trim handle finely here, not the window.
                  "data-keys": "alt-shift-arrows",
                  "aria-roledescription": "impulse response",
                  "aria-label": `${viewWords(3)}${spaceKey !== null ? ` Picked: ${SPACE_KEYS[spaceKey]}.` : ""} Keys: ← → pick a trim handle or a dot; ⇧← → move a handle; ↑ ↓ change a dot by half a dB; ⌥ finer.`,
                  onPointerDown: spDown,
                  onPointerMove: (ev: RPointerEvent<HTMLCanvasElement>) => {
                    const d = spDrag.current;
                    if (d) setDraft(spAt(d.k, ev));
                  },
                  onPointerUp: spUp,
                  onPointerCancel: () => {
                    spDrag.current = null;
                    setDraft(null);
                  },
                  onKeyDown: spKeys,
                  onBlur: () => setSpaceKey(null),
                }
              : e === 1
                ? { role: "img", "aria-label": viewWords(1) }
                : {
                    role: "img",
                    "aria-label": viewWords(e),
                    onPointerDown: (ev: RPointerEvent<HTMLCanvasElement>) => viewDown(e, ev),
                    onPointerMove: (ev: RPointerEvent<HTMLCanvasElement>) => {
                      const k = viewDrag.current;
                      if (k) setDraft(ptAt(k, ev));
                    },
                    onPointerUp: (ev: RPointerEvent<HTMLCanvasElement>) => {
                      const k = viewDrag.current;
                      viewDrag.current = null;
                      if (k) ptDrop(k, ev);
                    },
                    onPointerCancel: () => {
                      viewDrag.current = null;
                      setDraft(null);
                    },
                  })}
            data-testid={`reverb-view-${IDS[e]}`}
            data-guide={e === 3 ? "rq-space-view" : undefined}
          />
          {e === 0 && (["s", "l"] as const).map(point)}
          {e === 2 && (["d", "p"] as const).map(point)}
        </div>
        {e === 3 && (
          <div className="md-cq-crow md-rq-lib" data-guide="rq-space-menu">
            <label className="md-sr" htmlFor={`rq-lib-${m.id}`}>Space</label>
            <select
              id={`rq-lib-${m.id}`}
              className="md-rq-sel"
              data-testid="reverb-space"
              value={libValue}
              onChange={(ev) => {
                const val = ev.currentTarget.value;
                if (!val.startsWith("file:")) {
                  if (val !== q.space.lib) set(`Space ${RQ_SPACES[val] ?? val}`, { space: { lib: val as (typeof QUAD_SPACES)[number] } });
                  return;
                }
                const fp = val.slice(5);
                if (stored && stored.fingerprint === fp) {
                  if (q.space.lib !== "file") set(`Space ${stored.name.split("/").pop()}`, { space: { lib: "file" } });
                  return;
                }
                const f = files.find((x) => x.fingerprint === fp);
                if (f) p.onChooseImpulse?.(t.id, m.id, f);
              }}
            >
              <optgroup label="Captured spaces">
                {QUAD_SPACES.map((k) => <option key={k} value={k}>{RQ_SPACES[k]}</option>)}
              </optgroup>
              {(files.length > 0 || stored) && (
                <optgroup label="Impulses folder">
                  {files.map((f) => <option key={f.fingerprint} value={`file:${f.fingerprint}`}>{f.name}</option>)}
                  {stored && storedMissing && <option value={`file:${stored.fingerprint}`}>{stored.name} (missing)</option>}
                </optgroup>
              )}
            </select>
            <span className="md-cq-note" data-testid="reverb-impulses">{files.length ? `${files.length} in the Library's Impulses folder` : "Put impulse responses in the Library's Impulses folder"}</span>
          </div>
        )}
        <div className="md-pp-knobs md-cq-knobs">{specs.map((sp) => dial(sp, name, `reverb-${IDS[e]}-${sp.label.toLowerCase().replace(/[^a-z]+/g, "-")}`))}</div>
      </section>
    );
  };

  return (
    <div className="md-cq md-rq" ref={root} data-testid="reverb" data-guide="rq">
      <div className="md-cq-top">
        <div className="md-cq-presets" role="group" aria-label="Presets" data-guide="rq-presets">
          {REVERB_PRESETS.map((x) => (
            <button key={x.name} type="button" className="md-pp-btn" aria-pressed={preset === x.name} data-testid={`reverb-preset-${x.name.toLowerCase().replace(/\s+/g, "-")}`}
              onClick={() => set(`Reverb preset ${x.name}`, (y) => quadReverbPreset(y, x.set, keepMix))}>{x.name}</button>
          ))}
        </div>
        <button type="button" className="md-pp-btn" aria-pressed={detail} data-testid="reverb-detail" data-guide="rq-detail" title="Show every dial (Spread, Motion, the Hall's low and high decay and Build, Splash, Colour, Pitch, Hold, Pre-delay, the cuts and Width)" onClick={() => setDetail(!detail)}>Detail</button>
      </div>

      <section className="md-cq-stage" aria-label="Stage" data-guide="rq-stage">
        <div className="md-cq-bar">
          <div className="md-pp-seg" role="group" aria-label="Stage view" data-guide="rq-stage-tabs">
            <button type="button" aria-pressed={stage === "song"} data-testid="reverb-stage-song" onClick={() => setStage("song")}>Song</button>
            <button type="button" aria-pressed={stage === "impulse"} data-testid="reverb-stage-impulse" onClick={() => setStage("impulse")}>Impulse</button>
          </div>
          <div className="md-cq-legend" data-testid="reverb-legend">
            {ENGINES.map((e) => <span key={e} style={{ ["--c" as string]: `var(${RQ_COLOURS[e]})` }}><i aria-hidden="true" />{RQ_NAMES[e]}</span>)}
            {stage === "song" && <span style={{ ["--c" as string]: "var(--md-text-2)" }}><i aria-hidden="true" />Dry</span>}
          </div>
          <span className="md-cq-time" data-testid="reverb-time" aria-label={`Playhead ${fmtT(clamp(pos / rate, 0, dur))} of ${fmtT(dur)}`}>{fmtT(clamp(pos / rate, 0, dur))} / {fmtT(dur)}</span>
        </div>
        <div className="md-cq-tlw">
          <canvas
            ref={stg}
            className="md-rq-stage"
            data-view={stage}
            role="img"
            data-testid="reverb-stage"
            aria-label={
              stage === "song"
                ? `Spectrogram of what the Reverb hears, with each engine's reverb in its own colour over it; drawn: ${drawnWords}. Solo an engine (1 to 4) to see it alone. Click to move the playhead.`
                : `Each engine's energy over age, 5 ms to 20 s, at its weight in the blend, each named at its peak, and their total dashed; drawn: ${drawnWords}.`
            }
            onPointerDown={(e) => {
              if (e.button !== 0 || stage !== "song" || !look) return;
              seeking.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              seekTo(e);
            }}
            onPointerMove={(e) => seeking.current && seekTo(e)}
            onPointerUp={() => {
              seeking.current = false;
            }}
            onPointerCancel={() => {
              seeking.current = false;
            }}
          />
          <div ref={ph} className="md-cq-ph" style={{ top: 0, height: "100%" }} />
        </div>
      </section>

      <section className="md-cq-tr" aria-label="Transport" data-guide="rq-transport">
        <button type="button" className="md-pp-btn md-pp-primary" data-testid="reverb-play" onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
        <button type="button" className="md-pp-btn" data-guide="rq-original" data-testid="reverb-original" aria-pressed={hearing === "original"} aria-keyshortcuts="X B" title={onClip ? "Hear the clip as it was, with its effects off (X switches it; hold B)" : "Hear the mix without this aux (X switches it; hold B)"} onClick={() => choose(latched.current === "original" ? "mix" : "original")}><kbd aria-hidden="true">X</kbd>Original</button>
        <button type="button" className="md-pp-btn" data-guide="rq-wet" data-testid="reverb-only" aria-pressed={wetHeld} aria-keyshortcuts="D" title={onClip ? "Hold to hear only the reverb (D)" : "Hold to hear this aux alone: only the reverb (D)"} {...holdButton}><kbd aria-hidden="true">D</kbd>Reverb only</button>
        {onClip && fx && fx.autoGain !== null && (
          <label className="md-cq-chk" data-guide="rq-match" title="Matches the processed clip's loudness to the original's, so the reverb never sounds better only for being louder">
            <input type="checkbox" data-testid="reverb-match" checked={fx.autoGain} onChange={(e) => fx.onAutoGain(e.currentTarget.checked)} />
            Match loudness
          </label>
        )}
        <span className="md-cq-heard" data-testid="reverb-heard" aria-live="polite">Hearing: {hearing}</span>
        <span className="md-cq-status" role="status" data-s={statusState} data-testid="reverb-status" data-guide="rq-status">{status}</span>
      </section>
      <div className="md-cq-info" data-testid="reverb-info">{info}</div>

      <div className="md-cq-grid">
        <div className="md-cq-left">
          <div className="md-cq-quads">{ENGINES.map(card)}</div>
          <section className="md-pp-card md-cq-neg" aria-label="Negotiate and output" data-guide="rq-negotiate">
            <div className="md-cq-ng">
              <h4>Negotiate</h4>
              {/* The artifact's order: Carve, Clarity and Hold in one row, Align under them. */}
              <div className="md-pp-knobs">
                {dial(CARVE, null, "reverb-carve")}
                {dial(CLARITY, null, "reverb-clarity")}
                {detail && dial(HOLD, null, "reverb-hold")}
              </div>
              <div className="md-cq-alignbox" data-guide="rq-align">
                <button type="button" className="md-pp-btn md-pp-sm" aria-pressed={s.neg.align} data-testid="reverb-align" title="Shifts an engine by up to 1 ms, and flips its polarity, when its bass (100 to 800 Hz) agrees with the top-priority engine" onClick={() => set(q.neg.align ? "Align off" : "Align on", { neg: { align: !q.neg.align } })}>Align</button>
                <div className="md-cq-agree" role="img" aria-label={`Agreement between engines below 800 Hz. ${agreeText}${inverted.length ? `. Inverted: ${inverted.join(", ")}` : ""}.`} data-testid="reverb-agree">
                  {ENGINES.map((r) => ENGINES.map((c) => {
                    if (r === c) return <i key={`${r}${c}`} title={RQ_NAMES[r]} style={{ backgroundColor: `var(${RQ_COLOURS[r]})`, opacity: 1 }} />;
                    const rho = rep?.rho[r]?.[c] ?? 0;
                    const inv = (rep?.pol[r]?.[c] ?? 1) < 0;
                    // An inverted pair that Align would turn is struck through as well as light, so
                    // colour is not the only cue.
                    return <i key={`${r}${c}`} className={flips(r, c) ? "md-rq-inv" : undefined} title={`${RQ_NAMES[r]} / ${RQ_NAMES[c]}: agreement ${Math.round(rho * 100)}%, offset ${rep?.lag[r]?.[c] ?? 0} samples${inv ? ", inverted" : ""}`} style={{ backgroundColor: inv ? "var(--md-text)" : `var(${RQ_COLOURS[c]})`, opacity: (0.12 + 0.88 * rho).toFixed(2) }} />;
                  }))}
                </div>
                <span className="md-cq-agtxt" data-testid="reverb-agree-text">{agreeText}</span>
              </div>
            </div>
            <div className="md-cq-ng" data-guide="rq-macros">
              <h4>Macros</h4>
              <div className="md-pp-knobs">{MACROS.map((sp) => dial(sp, null, `reverb-macro-${sp.label.toLowerCase()}`))}</div>
            </div>
            <div className="md-cq-ng" data-guide="rq-output">
              <h4>Output</h4>
              <div className="md-pp-knobs">{output(onClip ? 0.3 : 1).filter((x) => detail || !x.adv).map((sp) => dial(sp, null, `reverb-${sp.label.toLowerCase().replace(/[^a-z]+/g, "-")}`))}</div>
            </div>
          </section>
        </div>
        <div className="md-cq-right">
          <section className="md-pp-card md-cq-box" aria-label="Balance" data-guide="rq-balance">
            <h3>Balance</h3>
            <p className="md-cq-sub">Drag the puck toward an engine. The corners match the engine cards.</p>
            <canvas
              ref={pad}
              className="md-cq-pad"
              tabIndex={0}
              role="application"
              aria-roledescription="balance pad"
              data-testid="reverb-pad"
              aria-label={`Balance puck: ${RQ_NAMES.map((n, e) => `${n} ${Math.round(shares[e]! * 100)}%`).join(", ")}. Arrow keys move it, ⌥ finer; Home or a double-click centres it.`}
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
                if (d.bal && (d.bal.x !== q.bal.x || d.bal.y !== q.bal.y)) set("Balance", d);
              }}
              onPointerCancel={() => {
                padDrag.current = false;
                setDraft(null);
              }}
              onDoubleClick={() => (q.bal.x !== 0.5 || q.bal.y !== 0.5) && set("Centre the Balance", { bal: { x: 0.5, y: 0.5 } })}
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
                soon("Balance", { bal: { x: r3(clamp(x, 0, 1)), y: r3(clamp(y, 0, 1)) } });
              }}
            />
          </section>
          <section className="md-pp-card md-cq-box" aria-label="Territory" data-guide="rq-territory">
            <h3>Territory</h3>
            <p className="md-cq-sub">Give each engine its share of the tail and of the spectrum. Drag the white nodes.</p>
            <div className="md-cq-tgh">Age <span>when each engine speaks</span>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="reverb-even-age" aria-label="Even age territory" disabled={isEven(s.age)} onClick={() => set("Even age territory", { age: REVERB_EVEN_SHARES })}>Even</button>
            </div>
            {territory("age", tAge)}
            <div className="md-cq-tgh">Frequency <span>where each engine speaks</span>
              <button type="button" className="md-pp-btn md-pp-sm" data-testid="reverb-even-freq" aria-label="Even frequency territory" disabled={isEven(s.freq)} onClick={() => set("Even frequency territory", { freq: REVERB_EVEN_SHARES })}>Even</button>
            </div>
            {territory("freq", tFreq)}
            <div className="md-rq-prio" data-guide="rq-priority">
              <span>Priority for Carve</span>
              <ol className="md-rq-order" aria-label="Priority for Carve, first to last">
                {s.order.map((e, pos2) => (
                  <li key={e} className="md-rq-chip" style={{ ["--c" as string]: `var(${RQ_COLOURS[e]})` }} data-testid={`reverb-prio-${IDS[e]}`}>
                    <button type="button" className="md-rq-arw" aria-label={`Raise priority of ${RQ_NAMES[e]}`} disabled={pos2 === 0} onClick={() => set(`Raise ${RQ_NAMES[e]} priority`, { order: q.order.map((x, i) => (i === pos2 - 1 ? e : i === pos2 ? q.order[pos2 - 1]! : x)) as unknown as Q["order"] })}>‹</button>
                    <span className="md-rq-rk" aria-hidden="true">{pos2 + 1}</span>
                    <i aria-hidden="true" />
                    <span className="md-rq-nm">{RQ_NAMES[e]}</span>
                    <button type="button" className="md-rq-arw" aria-label={`Lower priority of ${RQ_NAMES[e]}`} disabled={pos2 === 3} onClick={() => set(`Lower ${RQ_NAMES[e]} priority`, { order: q.order.map((x, i) => (i === pos2 + 1 ? e : i === pos2 ? q.order[pos2 + 1]! : x)) as unknown as Q["order"] })}>›</button>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>
      </div>
      <div className="md-cq-help" data-guide="rq-keys">
        <span><kbd>Space</kbd> play</span>
        <span><kbd>X</kbd> original, hold <kbd>B</kbd></span>
        <span><kbd>D</kbd> hold for reverb only</span>
        <span><kbd>1</kbd>–<kbd>4</kbd> solo an engine</span>
        <span><kbd>0</kbd> clear solo and mute</span>
        <span><kbd>←</kbd> <kbd>→</kbd> seek</span>
        <span>Double-click a dial to reset it</span>
      </div>
    </div>
  );
}

