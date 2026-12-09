// Reverb on the rendered path (docs/spec/modules/reverb.md; chat pp. 55–63). A Reverb that holds
// four engines renders through the blended response; one from an older project is the Hall
// alone, as before. Both are pure: the same recipe and input give the same bits.
import { QUAD_PARAMS, type Engine, type EngineBuffer, type QuadHandle } from "@md/engine-wasm";
import { QUAD_SPACES, type ReverbModule, type ReverbQuad } from "@md/project";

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

const hasQuad = (m: ReverbModule): m is ReverbModule & { quad: ReverbQuad } => m.quad !== undefined;

/** Samples the reverb adds after its input. */
export function reverbTail(engine: Engine, m: ReverbModule, rate: number): number {
  return hasQuad(m) ? engine.quadTail(prepare(engine, m, rate)) : engine.reverbTail(m.decayS, m.predelayMs, rate);
}

/** Render the reverb over a stereo input into new buffers the input plus the tail long. The
 *  caller frees them, and still owns the input. */
export function renderReverb(engine: Engine, m: ReverbModule, l: EngineBuffer, r: EngineBuffer, rate: number): [EngineBuffer, EngineBuffer] {
  const n = l.length + reverbTail(engine, m, rate);
  let ol: EngineBuffer | null = null;
  let or: EngineBuffer | null = null;
  try {
    ol = engine.alloc(n);
    or = engine.alloc(n);
    if (hasQuad(m)) engine.quadRender(prepare(engine, m, rate), l, r, ol, or);
    else engine.reverbRender(l, r, ol, or, rate, { decayS: m.decayS, density: m.density, predelayMs: m.predelayMs, mix: m.mix, seed: m.seed });
  } catch (e) {
    if (ol) engine.free(ol);
    if (or) engine.free(or);
    throw e;
  }
  return [ol, or];
}
