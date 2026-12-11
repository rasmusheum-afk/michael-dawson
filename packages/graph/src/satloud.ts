// Saturation's loudness line (the owner's Saturator demo: "Short-term (3 s) in, out LUFS ·
// integrated in, out LUFS", and its peak warning). What a channel's Saturation hears over the
// song (its input, read as the EQ's window reads one) and what it makes of it at the window's
// settings, run through the engine's own Saturation, each measured as the demo measures
// (BS.1770, 100 ms blocks, 3 s windows, the gated integrated loudness). Made in the mix worker,
// never where playback is fed. Display only: the sound comes from the live chain.
import type { ChainHandle, Engine, EngineBuffer } from "@md/engine-wasm";
import type { Project, SatModule, Track } from "@md/project";
import { inputKeyAt, renderInputAt, type CompInput, type InputGains } from "./compview.ts";
import type { SourceAudio } from "./mix.ts";

export type SatSettings = Omit<SatModule, "id" | "kind" | "bypass">;

/** The Saturation with this id on a channel, and its place among the modules. */
export function satSlot(t: Track, moduleId: string): { readonly m: SatModule; readonly at: number } | null {
  const at = t.modules.findIndex((m) => m.id === moduleId);
  const m = t.modules[at];
  return m && m.kind === "sat" ? { m, at } : null;
}

/** What the Saturation's input depends on (see `inputKeyAt`); its own settings are left out. */
export function satInputKey(p: Project, t: Track, moduleId: string, engineVersion: number, gains: InputGains = []): string | null {
  const s = satSlot(t, moduleId);
  return s ? inputKeyAt(p, t, s.at, engineVersion, gains) : null;
}

/** What the Saturation hears over the song, from silence (see `renderInputAt`). */
export function renderSatInput(engine: Engine, p: Project, t: Track, moduleId: string, sources: ReadonlyMap<string, SourceAudio>, gains: InputGains = []): CompInput | null {
  const s = satSlot(t, moduleId);
  return s ? renderInputAt(engine, p, t, s.at, sources, gains) : null;
}

/** The loudness line: short-term loudness per block in and out (LUFS, −200 for silence), the
 *  integrated loudness in and out, and the output's peak in dBFS (−200 for silence). Block k
 *  covers project samples from + k × block on. */
export interface SatLoudData {
  readonly from: number;
  readonly block: number;
  readonly stIn: Float32Array<ArrayBuffer>;
  readonly stOut: Float32Array<ArrayBuffer>;
  readonly intIn: number;
  readonly intOut: number;
  readonly peakDb: number;
}

/** Samples the Saturation runs at a time here (any length gives the same output). */
const CHUNK = 8_192;

/** The settings the measure depends on, and nothing else: a channel's Saturation runs live, so
 *  `match` (a clip's or a set's render) and the module's own bypass, id and kind are left out. */
export function satLoudSettings(s: SatSettings): SatSettings {
  return { amount: s.amount, color: s.color, balance: s.balance, mix: s.mix, outDb: s.outDb, hardness: s.hardness, quality: s.quality, autoGain: s.autoGain, calibrationDb: s.calibrationDb };
}

/** The input's own loudness: measured once per input, kept beside it. */
export interface SatLoudIn {
  readonly block: number;
  readonly st: Float32Array<ArrayBuffer>;
  readonly int: number;
}

/** A measure under way: the input through a fresh chain with only this Saturation, in the
 *  engine's memory, run a slice at a time (`satLoudStep`) so it never holds up what playback
 *  waits for. Free it with `satLoudFree`, or let `satLoudFinish` do it. */
export interface SatLoudRun {
  readonly from: number;
  readonly rate: number;
  readonly n: number;
  readonly lat: number;
  readonly chain: ChainHandle;
  readonly xl: EngineBuffer;
  readonly xr: EngineBuffer | null;
  readonly loudIn: SatLoudIn;
  /** Samples run so far, of n + lat. */
  at: number;
}

/** Start the measure: the input written once into the engine, late by nothing; its loudness
 *  measured there before it runs (unless it is given), so the input is held only once. */
export function satLoudStart(engine: Engine, input: CompInput, rate: number, settings: SatSettings, loudIn?: SatLoudIn): SatLoudRun {
  const n = input.l.length;
  const chain = engine.chainNew(rate);
  let xl: EngineBuffer | null = null;
  let xr: EngineBuffer | null = null;
  try {
    engine.chainSat(chain, 0, false, satLoudSettings(settings));
    const lat = engine.chainLatency(chain);
    xl = engine.alloc(n + lat);
    xr = input.r ? engine.alloc(n + lat) : null;
    engine.write(xl, input.l);
    if (xr && input.r) engine.write(xr, input.r);
    const inn = loudIn ?? (() => {
      const m = engine.loudnessSeries({ ptr: xl.ptr, length: n }, xr ? { ptr: xr.ptr, length: n } : null, rate);
      return { block: m.block, st: m.st, int: m.int };
    })();
    return { from: input.from, rate, n, lat, chain, xl, xr, loudIn: inn, at: 0 };
  } catch (err) {
    if (xl) engine.free(xl);
    if (xr) engine.free(xr);
    engine.chainFree(chain);
    throw err;
  }
}

/** Run up to `most` more samples; true once all n + lat have run. Any slicing gives the same
 *  output (the chain keeps its state between calls). */
export function satLoudStep(engine: Engine, run: SatLoudRun, most: number): boolean {
  const end = Math.min(run.n + run.lat, run.at + Math.max(1, most));
  for (let a = run.at; a < end; a += CHUNK) {
    const len = Math.min(CHUNK, end - a);
    engine.chainProcess(run.chain, { ptr: run.xl.ptr + a * 4, length: len }, run.xr ? { ptr: run.xr.ptr + a * 4, length: len } : null);
  }
  run.at = end;
  return run.at >= run.n + run.lat;
}

/** Measure what came out, read late by the latency so it lines up with the input, then free. */
export function satLoudFinish(engine: Engine, run: SatLoudRun): SatLoudData {
  try {
    const ol = { ptr: run.xl.ptr + run.lat * 4, length: run.n };
    const or = run.xr ? { ptr: run.xr.ptr + run.lat * 4, length: run.n } : null;
    const out = engine.loudnessSeries(ol, or, run.rate);
    // The peak, for the display only.
    let peak = 0;
    for (const b of or ? [ol, or] : [ol]) {
      const x = engine.read(b);
      for (let i = 0; i < x.length; i++) {
        const v = x[i]! < 0 ? -x[i]! : x[i]!;
        if (v > peak) peak = v;
      }
    }
    return { from: run.from, block: run.loudIn.block, stIn: run.loudIn.st.slice(), stOut: out.st, intIn: run.loudIn.int, intOut: out.int, peakDb: peak > 0 ? 20 * Math.log10(peak) : -200 };
  } finally {
    satLoudFree(engine, run);
  }
}

/** Free a measure's engine memory (finished or given up). */
export function satLoudFree(engine: Engine, run: SatLoudRun): void {
  engine.free(run.xl);
  if (run.xr) engine.free(run.xr);
  engine.chainFree(run.chain);
}

/** The input through the engine's Saturation at `settings`, measured in and out, all at once. */
export function satLoudOf(engine: Engine, input: CompInput, rate: number, settings: SatSettings, loudIn?: SatLoudIn): SatLoudData {
  const run = satLoudStart(engine, input, rate, settings, loudIn);
  try {
    satLoudStep(engine, run, run.n + run.lat);
  } catch (err) {
    satLoudFree(engine, run);
    throw err;
  }
  return satLoudFinish(engine, run);
}
