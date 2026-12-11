// Reverb on the rendered path (docs/spec/modules/reverb.md; chat pp. 55–63). A Reverb after the
// owner's Quad Reverb artifact (format 33) renders through its four engines' negotiated response;
// one with the earlier four engines renders through their blend; one from an older project is
// the Hall alone, as before. All are pure: the same recipe and input give the same bits.
import {
  QUAD_PARAMS,
  REVERB_Q_ENGINE_AT,
  REVERB_Q_FILE,
  REVERB_Q_IR_PARAMS,
  REVERB_Q_MACROS_AT,
  reverbQuadValues,
  type Engine,
  type EngineBuffer,
  type QuadHandle,
  type ReverbQuadHandle,
  type ReverbQuadIrHandle,
  type ReverbQuadParams,
  type ReverbQuadReport,
  type ReverbQuadStage,
} from "@md/engine-wasm";
import { impulseSourceId, QUAD_SPACES, type QuadReverb, type ReverbModule, type ReverbQuad } from "@md/project";
import type { SourceAudio } from "./mix.ts";

/** The four engines' settings in the engine's order (`modules::quad::from_params`). */
export function quadValues(m: ReverbModule & { quad: ReverbQuad }): number[] {
  const q = m.quad;
  const f = (b: boolean) => (b ? 1 : 0);
  const v = [
    q.room.size, q.room.absorb, q.room.spread, q.room.sx, q.room.sy, q.room.lx, q.room.ly,
    m.decayS, m.density,
    f(q.plate.spring), q.plate.decayS, q.plate.tone, q.plate.splash, q.plate.colour, q.plate.dx, q.plate.dy, q.plate.px, q.plate.py,
    QUAD_SPACES.indexOf(q.space.lib), q.space.stretch, q.space.tone, q.space.swell,
    q.x, q.y,
    ...q.mute.map(f), ...q.solo.map(f),
    q.size, q.tone, m.predelayMs, m.mix,
  ];
  if (v.length !== QUAD_PARAMS) throw new Error("Reverb's settings and the engine's list disagree.");
  return v;
}

/** The Quad Reverb's settings as the engine reads them (`modules::reverb_quad::from_params`). */
export function quadReverbParams(q: QuadReverb): ReverbQuadParams {
  const sp = q.space;
  return {
    room: q.room,
    hall: q.hall,
    plate: q.plate,
    space: { lib: sp.lib === "file" ? REVERB_Q_FILE : QUAD_SPACES.indexOf(sp.lib), trimStart: sp.trimStart, trimEnd: sp.trimEnd, env: sp.env, stretch: sp.stretch, pitch: sp.pitch, tone: sp.tone, swell: sp.swell, seed: sp.seed },
    bal: q.bal,
    trim: q.trim,
    mute: q.mute,
    solo: q.solo,
    order: q.order,
    age: q.age,
    freq: q.freq,
    size: q.size,
    tone: q.tone,
    carve: q.neg.carve,
    align: q.neg.align,
    clarity: q.neg.clarity,
    holdMs: q.neg.holdMs,
    lowCut: q.neg.hp,
    highCut: q.neg.lp,
    width: q.neg.width,
    preMs: q.neg.preMs,
    mix: q.neg.mix,
  };
}

// Making the blended response is the costly part, and the tail is asked for before the render,
// so the last two responses are kept per engine (a response can be tens of megabytes). Their
// memory is the engine's; the oldest is freed when a third is made.
const KEEP = 2;
const prepared = new WeakMap<Engine, Map<string, QuadHandle>>();

function prepare(engine: Engine, m: ReverbModule & { quad: ReverbQuad }, rate: number): QuadHandle {
  const values = quadValues(m);
  const key = `${rate}|${m.seed}|${values.join(",")}`;
  let held = prepared.get(engine);
  if (!held) prepared.set(engine, (held = new Map()));
  const h = held.get(key);
  if (h !== undefined) {
    held.delete(key);
    held.set(key, h);
    return h;
  }
  const made = engine.quadPrepare(values, m.seed, rate);
  held.set(key, made);
  if (held.size > KEEP) {
    const [oldest, oh] = held.entries().next().value!;
    held.delete(oldest);
    engine.quadFree(oh);
  }
  return made;
}

// The Quad Reverb, like the artifact, keeps each engine's own response apart from the blend: a
// change to one engine makes that one again, and a change to the territories, Carve, Align or the
// puck only blends again. Its output stage (Clarity, the cuts, Width, Pre-delay, Mix) is applied
// at the render, so a change there makes nothing again. Eight engine responses are kept and the
// last two blends, per engine; the oldest is freed first.
const KEEP_RAW = 8;
const raws = new WeakMap<Engine, Map<string, ReverbQuadIrHandle>>();
const blends = new WeakMap<Engine, Map<string, ReverbQuadHandle>>();

function held<T>(map: WeakMap<Engine, Map<string, T>>, engine: Engine): Map<string, T> {
  let h = map.get(engine);
  if (!h) map.set(engine, (h = new Map()));
  return h;
}

/** Keep `made` under `key`, freeing the oldest past `keep`. */
function keep<T>(h: Map<string, T>, key: string, made: T, n: number, free: (x: T) => void): T {
  h.set(key, made);
  if (h.size > n) {
    const [oldest, oh] = h.entries().next().value!;
    h.delete(oldest);
    free(oh);
  }
  return made;
}

/** The impulse response a Space made from a file reads, as the renderers hold it. */
function impulseOf(q: QuadReverb, sources: ReadonlyMap<string, SourceAudio> | undefined): readonly [EngineBuffer, EngineBuffer] | undefined {
  if (q.space.lib !== "file") return undefined;
  const f = q.space.file!;
  const a = sources?.get(impulseSourceId(f.fingerprint));
  if (!a || a.channels.length === 0) throw new RangeError(`The Space's impulse response “${f.name}” is not in the Library's Impulses folder, so the Reverb cannot render.`);
  return [a.channels[0]!, a.channels[1] ?? a.channels[0]!];
}

/** One engine's response: kept by its own settings, the macros and the rate (and, for a Space
 *  made from a file, the file's content), so a change elsewhere does not make it again. */
function rawIr(engine: Engine, e: 0 | 1 | 2 | 3, p: ReverbQuadParams, values: readonly number[], rate: number, file?: { readonly fingerprint: string; readonly audio: readonly [EngineBuffer, EngineBuffer] }): ReverbQuadIrHandle {
  const [a, b] = REVERB_Q_ENGINE_AT[e]!;
  const key = `${rate}|${e}|${values.slice(a, b).join(",")}|${values.slice(REVERB_Q_MACROS_AT[0], REVERB_Q_MACROS_AT[1]).join(",")}|${file?.fingerprint ?? ""}`;
  const h = held(raws, engine);
  const got = h.get(key);
  if (got !== undefined) {
    h.delete(key);
    h.set(key, got);
    return got;
  }
  return keep(h, key, engine.reverbQuadIr(e, p, rate, file?.audio), KEEP_RAW, (x) => engine.reverbQuadIrFree(x));
}

/** The Quad Reverb's negotiated response at these settings: its engines made or reused, then
 *  blended, or the blend reused. A Space made from a file reads it from `sources`. */
export function prepareQuadReverb(engine: Engine, q: QuadReverb, rate: number, sources?: ReadonlyMap<string, SourceAudio>): ReverbQuadHandle {
  const p = quadReverbParams(q);
  const values = reverbQuadValues(p);
  // Asked for first, so a missing file is refused the same whether or not a blend is kept.
  const audio = impulseOf(q, sources);
  const fp = q.space.lib === "file" ? q.space.file!.fingerprint : "";
  const key = `${rate}|${values.slice(0, REVERB_Q_IR_PARAMS).join(",")}|${fp}`;
  const h = held(blends, engine);
  const got = h.get(key);
  if (got !== undefined) {
    h.delete(key);
    h.set(key, got);
    return got;
  }
  const irs = [
    rawIr(engine, 0, p, values, rate),
    rawIr(engine, 1, p, values, rate),
    rawIr(engine, 2, p, values, rate),
    rawIr(engine, 3, p, values, rate, audio ? { fingerprint: fp, audio } : undefined),
  ] as const;
  return keep(h, key, engine.reverbQuadPrepare(irs, p, rate), KEEP, (x) => engine.reverbQuadFree(x));
}

/** What the Reverb's window draws from a render (display only, never heard): how its engines
 *  agree and each one's energy over age (the artifact's Impulse view), and the stage over the
 *  input and the reverb's tail (its Song view). */
export interface ReverbLook {
  readonly report: ReverbQuadReport;
  /** Null for an empty input. */
  readonly stage: ReverbQuadStage | null;
  /** The samples the stage spans from the input's start: the input and the reverb's tail. */
  readonly span: number;
}

/** The window's look at the Quad Reverb over this input, from the response the render uses (kept,
 *  so it is not made twice). A Space made from a file reads it from `sources`. */
export function reverbLook(engine: Engine, q: QuadReverb, l: EngineBuffer, r: EngineBuffer, rate: number, sources?: ReadonlyMap<string, SourceAudio>): ReverbLook {
  const h = prepareQuadReverb(engine, q, rate, sources);
  const report = engine.reverbQuadReport(h);
  const span = l.length + engine.reverbQuadTail(h, quadReverbParams(q));
  return { report, stage: l.length > 0 ? engine.reverbQuadStage(h, rate, l, r, span) : null, span };
}

/** The Quad Reverb rendered as `renderReverb` renders it, with the reverb alone beside it at its
 *  level in the mix (what the window's "Reverb only" plays). The caller frees all four. */
export function renderQuadReverbWet(engine: Engine, q: QuadReverb, l: EngineBuffer, r: EngineBuffer, rate: number, sources?: ReadonlyMap<string, SourceAudio>): { readonly out: readonly [EngineBuffer, EngineBuffer]; readonly wet: readonly [EngineBuffer, EngineBuffer] } {
  const h = prepareQuadReverb(engine, q, rate, sources);
  const p = quadReverbParams(q);
  const n = l.length + engine.reverbQuadTail(h, p);
  const b: EngineBuffer[] = [];
  try {
    for (let i = 0; i < 4; i++) b.push(engine.alloc(n));
    engine.reverbQuadRender(h, p, l, r, b[0]!, b[1]!, [b[2]!, b[3]!]);
  } catch (e) {
    for (const x of b) engine.free(x);
    throw e;
  }
  return { out: [b[0]!, b[1]!], wet: [b[2]!, b[3]!] };
}

const hasQuad = (m: ReverbModule): m is ReverbModule & { quad: ReverbQuad } => m.quad !== undefined;

/** Samples the reverb adds after its input. A Space made from a file reads it from `sources`. */
export function reverbTail(engine: Engine, m: ReverbModule, rate: number, sources?: ReadonlyMap<string, SourceAudio>): number {
  if (m.quadReverb) return engine.reverbQuadTail(prepareQuadReverb(engine, m.quadReverb, rate, sources), quadReverbParams(m.quadReverb));
  return hasQuad(m) ? engine.quadTail(prepare(engine, m, rate)) : engine.reverbTail(m.decayS, m.predelayMs, rate);
}

/** Render the reverb over a stereo input into new buffers the input plus the tail long. The
 *  caller frees them, and still owns the input. A Space made from a file reads it from
 *  `sources`. */
export function renderReverb(engine: Engine, m: ReverbModule, l: EngineBuffer, r: EngineBuffer, rate: number, sources?: ReadonlyMap<string, SourceAudio>): [EngineBuffer, EngineBuffer] {
  const n = l.length + reverbTail(engine, m, rate, sources);
  let ol: EngineBuffer | null = null;
  let or: EngineBuffer | null = null;
  try {
    ol = engine.alloc(n);
    or = engine.alloc(n);
    if (m.quadReverb) engine.reverbQuadRender(prepareQuadReverb(engine, m.quadReverb, rate, sources), quadReverbParams(m.quadReverb), l, r, ol, or);
    else if (hasQuad(m)) engine.quadRender(prepare(engine, m, rate), l, r, ol, or);
    else engine.reverbRender(l, r, ol, or, rate, { decayS: m.decayS, density: m.density, predelayMs: m.predelayMs, mix: m.mix, seed: m.seed });
  } catch (e) {
    if (ol) engine.free(ol);
    if (or) engine.free(or);
    throw e;
  }
  return [ol, or];
}
