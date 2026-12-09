// Saturation's oscilloscope (owner's notes, 2026-12-09; the Saturator demo's Wave view): a short
// stretch of the channel at the playhead as it goes into Saturation and as it comes out, both run
// through the engine's own chain, so the picture is the sound and never a drawing of the curve.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import type { Project, SatModule, Track } from "@md/project";
import { push } from "./chains.ts";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

/** How many samples run through the chains before the stretch shown, so their state is settled. */
export const SCOPE_WARM = 4_096;

/** Samples rendered past the stretch shown: more than any chain here looks ahead. */
export const SCOPE_AHEAD = 1_024;

export interface ScopeWindow {
  /** Into Saturation (after the modules above it), one channel or the mean of two. */
  readonly input: Float32Array;
  /** Out of Saturation at the settings given. */
  readonly output: Float32Array;
}

function runChain(engine: Engine, chain: ReturnType<Engine["chainNew"]>, l: EngineBuffer, r: EngineBuffer | null): void {
  const lat = engine.chainLatency(chain);
  if (lat === 0) return engine.chainProcess(chain, l, r);
  const n = l.length;
  const xl = engine.alloc(n + lat);
  const xr = r ? engine.alloc(n + lat) : null;
  try {
    engine.write(xl, engine.read(l));
    if (xr && r) engine.write(xr, engine.read(r));
    engine.chainProcess(chain, xl, xr);
    engine.write(l, engine.read(xl).subarray(lat));
    if (xr && r) engine.write(r, engine.read(xr).subarray(lat));
  } finally {
    engine.free(xl);
    if (xr) engine.free(xr);
  }
}

const mono = (engine: Engine, l: EngineBuffer, r: EngineBuffer | null, from: number): Float32Array => {
  const a = engine.read(l).slice(from);
  if (!r) return a;
  const b = engine.read(r).subarray(from);
  for (let i = 0; i < a.length; i++) a[i] = (a[i]! + b[i]!) * 0.5;
  return a;
};

/** `n` samples of the channel from `at`, into and out of its Saturation `moduleId` with `settings`. */
export function satScope(engine: Engine, p: Project, track: Track, moduleId: string, settings: Omit<SatModule, "id" | "kind" | "bypass">, sources: ReadonlyMap<string, SourceAudio>, at: number, n: number): ScopeWindow | null {
  const k = track.modules.findIndex((m) => m.id === moduleId);
  if (k < 0) return null;
  const from = Math.max(0, at - SCOPE_WARM);
  // Rendered past the stretch, so modules that look ahead see the sound and not padding.
  const len = at + n + SCOPE_AHEAD - from;
  const t = renderTrack(engine, p, track, sources, from, len);
  const r = t.stereo ? t.r : null;
  const before = engine.chainNew(p.rate);
  const sat = engine.chainNew(p.rate);
  try {
    track.modules.slice(0, k).forEach((m, i) => push(engine, before, i, m));
    if (k > 0) runChain(engine, before, t.l, r);
    const input = mono(engine, t.l, r, at - from).subarray(0, n);
    engine.chainSat(sat, 0, false, settings);
    runChain(engine, sat, t.l, r);
    return { input, output: mono(engine, t.l, r, at - from).subarray(0, n) };
  } finally {
    engine.chainFree(before);
    engine.chainFree(sat);
    freeTrack(engine, t);
  }
}
