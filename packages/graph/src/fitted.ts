// The fitted Smart-rider on the render graph (docs/spec/modules/smart-rider.md, "The fitted
// rider"). The signal at its slot is read once, ahead of time, from the channel's first clip: the
// engine levels it by its loudness and finds how far each 5 ms should go down. Depth, Threshold and
// what is set by hand then make the gain on the spot, without reading the channel again, and the
// chain plays that gain at the module's place, so everything after it, the sends included, hears it.
import type { Engine, EngineBuffer, FitHandle, FitRun, FitTable } from "@md/engine-wasm";

export type { FitRun, FitTable } from "@md/engine-wasm";
export { FIT_BIN, FIT_GRID_LEAD } from "@md/engine-wasm";
import { FIT_MODEL, fitOrigin, fitRefusal, fitShape, fitStretches, fittedOf, type FitDials, type FitStretch, type Project, type RiderFit, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import type { SourceAudio } from "./mix.ts";
import { rideInputKey, rideKey } from "./ride.ts";
import { markOf, slotInput } from "./smart.ts";

/** What the dips are made from. Depth, Threshold and the hand's points are left out: they change the
 *  gain without a new analysis. */
export function fitKey(m: RiderFit, input: string): string {
  return JSON.stringify({ fit: FIT_MODEL, level: m.level, input: markOf(input) });
}

/** The gain of a channel, and what it is made of. */
export interface FitGain {
  readonly run: FitRun;
  readonly dials: FitDials;
  /** What the hand set, on the channel's own samples. */
  readonly stretches: readonly FitStretch[];
  /** The dip of each 5 ms after Depth and Threshold, and the gain made of them. */
  readonly shape: Float32Array;
  readonly grid: Float32Array;
  /** The Leveler's gain, a value a tick. */
  readonly level: Float32Array;
  /** The rider's own gain, and the one played: with the hand's stretches in it. */
  readonly auto: Float32Array;
  readonly net: Float32Array;
}

/** Make a channel's gain. What `was` made of the same reading is kept where it still holds. */
export function fitGain(engine: Engine, run: FitRun, dials: FitDials, clips: Track["clips"], hand: RiderFit["hand"], rate: number, was?: FitGain): FitGain {
  const had = was?.run === run ? was : undefined;
  const origin = clips.length ? fitOrigin(clips) : 0;
  const stretches = fitStretches(clips, hand).map((s) => ({ from: s.from - origin, to: s.to - origin, points: s.points.map((v, i) => (i % 2 ? v : v - origin)) }));
  const dips = had && had.dials.depth === dials.depth && had.dials.threshold === dials.threshold ? had : undefined;
  const shape = dips?.shape ?? fitShape(run.depth, dials);
  const grid = dips?.grid ?? engine.fitGrid(shape, run.samples);
  const level = had && had.dials.level === dials.level ? had.level : engine.fitLevel(run, rate, dials.level);
  const auto = had && grid === had.grid && level === had.level ? had.auto : engine.fitNet(grid, level, rate, []);
  const flat = stretches.flatMap((s) => [s.from, s.to, s.points.length / 2, ...s.points.map((v, i) => (i % 2 ? v / 100 : v))]);
  const net = flat.length === 0 ? auto : had && auto === had.auto && JSON.stringify(stretches) === JSON.stringify(had.stretches) ? had.net : engine.fitNet(grid, level, rate, flat);
  return { run, dials: { level: dials.level, depth: dials.depth, threshold: dials.threshold }, stretches, shape, grid, level, auto, net };
}

/** One channel being read, a window of 3 s at a time. */
export interface FitJob {
  readonly strip: string;
  readonly key: string;
  readonly handle: FitHandle;
  readonly windows: number;
  done: number;
}

interface Made {
  readonly gain: FitGain;
  readonly fit: RiderFit;
  readonly clips: Track["clips"];
  readonly module: string;
  readonly table: FitTable;
}

/** Every strip's fitted Smart-rider in one engine (the render worker's): what was found, by its
 *  key, and the gains made from it. */
export class FitRides {
  readonly #engine: Engine;
  readonly #found = new Map<string, { readonly key: string; readonly run: FitRun | null }>();
  readonly #made = new Map<string, Made>();
  #job: FitJob | null = null;
  /** The last channel read, so that another strip starts at once. */
  #read: { readonly input: string; readonly bufs: readonly EngineBuffer[] } | null = null;

  constructor(engine: Engine) {
    this.#engine = engine;
  }

  /** What was found with this key, if it was (null: the channel has nothing to read). */
  found(strip: string, key: string): FitRun | null | undefined {
    const had = this.#found.get(strip);
    return had?.key === key ? had.run : undefined;
  }

  /** Start reading a strip's channel, or go on with the same reading; null when it is empty. */
  begin(p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): FitJob | null {
    const m = fittedOf(t);
    const key = m ? rideKey(p, t, this.#engine.version) : null;
    if (!m || key === null) return null;
    if (this.#job?.key === key && this.#job.strip === t.id) return this.#job;
    this.drop();
    const e = this.#engine;
    const input = rideInputKey(p, t, e.version)!;
    if (this.#read?.input !== input && fitRefusal(t.clips, p.rate) === null) {
      this.#forget();
      const bufs = slotInput(e, p, t, sources, m.id, fitOrigin(t.clips), 0);
      if (bufs) this.#read = { input, bufs };
    }
    const none = fitRefusal(t.clips, p.rate) !== null;
    const handle = !none && this.#read && e.fitNew(this.#read.bufs, p.rate, m.fit.level);
    if (!handle) {
      this.#found.set(t.id, { key, run: null });
      return null;
    }
    this.#job = { strip: t.id, key, handle, windows: e.fitWindows(handle), done: 0 };
    return this.#job;
  }

  /** Look through the next window; true once the channel is read and its dips are found. */
  step(job: FitJob): boolean {
    if (this.#job !== job) return true;
    job.done++;
    if (this.#engine.fitStep(job.handle)) return false;
    this.#found.set(job.strip, { key: job.key, run: this.#engine.fitRead(job.handle) });
    this.drop();
    return true;
  }

  /** Let the reading under way go. */
  drop(): void {
    if (this.#job) this.#engine.fitFree(this.#job.handle);
    this.#job = null;
  }

  /** What the engine makes of a strip now, read to the end at once. */
  find(p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): FitRun | null {
    const key = fittedOf(t) ? rideKey(p, t, this.#engine.version) : null;
    if (key === null) return null;
    const had = this.found(t.id, key);
    if (had !== undefined) return had;
    const job = this.begin(p, t, sources);
    while (job && !this.step(job));
    return this.found(t.id, key) ?? null;
  }

  /** Every fitted Smart-rider of the project has its gains ready for the chains. */
  ensure(p: Project, sources: ReadonlyMap<string, SourceAudio>): void {
    const strips = new Set<string>();
    for (const t of p.tracks) {
      const m = fittedOf(t);
      if (!m) continue;
      strips.add(t.id);
      const run = this.find(p, t, sources);
      const had = this.#made.get(t.id);
      if (had && run === had.gain.run && had.fit === m.fit && had.clips === t.clips && had.module === m.id) {
        LiveChains.fitted.set(m.id, had.table);
        continue;
      }
      this.#unmake(t.id);
      if (!run) continue;
      const gain = fitGain(this.#engine, run, m.fit, t.clips, m.fit.hand, p.rate, had?.gain);
      const table = this.#engine.fitTable(p.rate, fitOrigin(t.clips), gain.net);
      this.#made.set(t.id, { gain, fit: m.fit, clips: t.clips, module: m.id, table });
      LiveChains.fitted.set(m.id, table);
    }
    for (const id of [...this.#found.keys()]) {
      if (strips.has(id)) continue;
      this.#found.delete(id);
      this.#unmake(id);
    }
  }

  #unmake(strip: string): void {
    const had = this.#made.get(strip);
    if (!had) return;
    if (LiveChains.fitted.get(had.module) === had.table) LiveChains.fitted.delete(had.module);
    this.#engine.fitTableFree(had.table);
    this.#made.delete(strip);
  }

  #forget(): void {
    for (const b of this.#read?.bufs ?? []) this.#engine.free(b);
    this.#read = null;
  }

  clear(): void {
    this.drop();
    this.#forget();
    for (const id of [...this.#made.keys()]) this.#unmake(id);
    this.#found.clear();
  }
}
