// The owner's Smart-Rider on the render graph (docs/spec/modules/smart-rider.md; the plug-in
// description, 2026-12-23). The signal at its slot is read once, ahead of time; the engine's stages
// turn it into a gain per band every half millisecond; the chain plays those gains at the module's
// place, so everything after it, the sends included, hears them. In Read the gains are the written
// ones, and what the net gain lane differs by from the curve as written is added to every band.
import type { Engine, EngineBuffer, SmartPrepared, SmartRun, SmartTable } from "@md/engine-wasm";

export type { SmartRun, SmartTable } from "@md/engine-wasm";
import { clipLayout, curveTicks, followClips, smartFocus, smartOf, smartParams, type Project, type RiderSmart, type SmartWritten, type Track } from "@md/project";
import { autoGained, LiveChains, type AutoGainValue } from "./chains.ts";
import { fxEnd } from "./clipfx.ts";
import { freeTrack, renderChannel, type SourceAudio } from "./mix.ts";
import { rideInputKey, rideKey } from "./ride.ts";

/** A short mark of a text: 64 bits of FNV-1a in two halves, in whole numbers. */
export function markOf(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ (c + i), 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** What the gains are made from. The lane's edits are left out: they are added to the gains
 *  without running the engine again. */
export function smartKey(m: RiderSmart, input: string): string {
  const at = markOf(input);
  const w = m.mode === "read" ? m.written : undefined;
  if (!w) return JSON.stringify({ smart: at, params: smartParams(m.set, m.on) });
  if (w.input === at) return JSON.stringify({ smart: at, params: w.params });
  return JSON.stringify({ smart: at, params: w.params, read: markOf(JSON.stringify([w.ride, w.ess, w.breath, w.click, w.pop, w.net, w.clips])), match: w.matchDb });
}

/** Whether the input has changed since the gains being read were written (the "Stale" badge). */
export function smartStale(p: Project, t: Track, engineVersion: number): boolean {
  const w = smartOf(t)?.smart;
  if (w?.mode !== "read" || !w.written) return false;
  const at = rideInputKey(p, t, engineVersion);
  return at === null || markOf(at) !== w.written.input.replace("~", "");
}

/** The settings the gains playing were made with: the written ones in Read. */
export function smartPlayed(m: RiderSmart): readonly number[] {
  return m.mode === "read" && m.written ? m.written.params : smartParams(m.set, m.on);
}

/** What the lane adds to every band, in dB per tick, or null for an untouched lane. */
export function smartEdit(m: RiderSmart, t: Track, ticks: number, tick: number): Float32Array | null {
  const w = m.mode === "read" ? m.written : undefined;
  if (!w || w.lane === w.net || (w.lane.length === w.net.length && w.lane.every((v, i) => v === w.net[i]))) return null;
  const now = followClips(w, t.clips);
  const net = curveTicks(now.net, ticks, tick);
  const lane = curveTicks(now.lane, ticks, tick);
  for (let i = 0; i < ticks; i++) lane[i] = lane[i]! - net[i]!;
  return lane;
}

/** The gains a strip's chain plays for what the engine found. */
export function smartTable(engine: Engine, run: SmartRun, m: RiderSmart, t: Track): SmartTable {
  return engine.smartTable(run, smartFocus(smartPlayed(m)), smartEdit(m, t, run.ride.length, run.tick));
}

/** How far a stage's curve may leave the engine's before it gets a point, dB ("How it is
 *  written"), and the net gain lane, which a hand edits: the description leaves the number to be
 *  tuned against the point count, and 0.5 dB halves it (docs/spec/gaps.md, Revision 10). Neither
 *  touches the sound while the input is the one written from. */
export const SMART_THIN_DB = 0.25;
export const SMART_LANE_THIN_DB = 0.5;

/** Write's result as the gains Read plays: every curve thinned to its breakpoints. */
export function writtenOf(engine: Engine, p: Project, t: Track, run: SmartRun, params: readonly number[]): SmartWritten {
  const thin = (v: Float32Array) => engine.smartThin(v, run.tick, SMART_THIN_DB);
  const net = engine.smartThin(run.net, run.tick, SMART_LANE_THIN_DB);
  return {
    input: markOf(rideInputKey(p, t, engine.version) ?? ""), params: [...params],
    ride: thin(run.ride), ess: thin(run.ess), breath: thin(run.breath), click: thin(run.click), pop: thin(run.pop), net, lane: net,
    matchDb: run.matchDb, clips: clipLayout(t.clips),
  };
}

/** The three parts of an analysis, for the window's progress. */
export const SMART_PARTS = 3;

/** Every strip's Smart-rider in one engine (the render worker's): what was found, by its key, and
 *  the gains made from it. The last channel read is kept, so a dial moves without reading again. */
export class SmartRides {
  readonly #engine: Engine;
  readonly #found = new Map<string, { readonly key: string; readonly run: SmartRun | null }>();
  readonly #tables = new Map<string, { readonly run: SmartRun; readonly smart: RiderSmart; readonly clips: Track["clips"]; readonly module: string; readonly table: SmartTable }>();
  #read: { readonly input: string; readonly bufs: readonly EngineBuffer[]; readonly prep: SmartPrepared } | null = null;

  constructor(engine: Engine) {
    this.#engine = engine;
  }

  /** What the engine makes of a strip's Smart-rider now; null while the channel is empty. `part`
   *  hears how many of the three parts are done. */
  find(p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>, part?: (done: number) => void): SmartRun | null {
    const m = smartOf(t);
    const key = m ? rideKey(p, t, this.#engine.version) : null;
    if (!m || key === null) return null;
    const had = this.#found.get(t.id);
    if (had?.key === key) return had.run;
    const e = this.#engine;
    const input = rideInputKey(p, t, e.version)!;
    if (this.#read?.input !== input) {
      this.#forget();
      part?.(0);
      const bufs = smartInput(e, p, t, sources);
      part?.(1);
      const prep = bufs && e.smartPrepare(bufs, p.rate);
      if (!bufs || !prep) {
        for (const b of bufs ?? []) e.free(b);
        this.#found.set(t.id, { key, run: null });
        return null;
      }
      this.#read = { input, bufs, prep };
    }
    part?.(2);
    const { prep, bufs } = this.#read;
    const w = m.smart.mode === "read" ? m.smart.written : undefined;
    // Read of what this same input gave: the engine's exact gains. Otherwise the written curves.
    const replay = w && w.input !== markOf(input) ? followClips(w, t.clips) : null;
    const curves = replay && [replay.ride, replay.ess, replay.breath, replay.click, replay.pop, replay.net].map((c) => curveTicks(c, prep.ticks, prep.tick));
    const run = e.smartRun(prep, bufs, smartPlayed(m.smart), replay && curves ? { curves, matchDb: replay.matchDb } : undefined);
    this.#found.set(t.id, { key, run });
    return run;
  }

  /** Every Smart-rider of the project has its gains ready for the chains (`LiveChains.smart`). */
  ensure(p: Project, sources: ReadonlyMap<string, SourceAudio>): void {
    const strips = new Set<string>();
    for (const t of p.tracks) {
      const m = smartOf(t);
      if (!m) continue;
      strips.add(t.id);
      const run = this.find(p, t, sources);
      const had = this.#tables.get(t.id);
      if (had && run === had.run && had.smart === m.smart && had.clips === t.clips && had.module === m.id) {
        LiveChains.smart.set(m.id, had.table);
        continue;
      }
      this.#drop(t.id);
      if (!run) continue;
      const table = smartTable(this.#engine, run, m.smart, t);
      this.#tables.set(t.id, { run, smart: m.smart, clips: t.clips, module: m.id, table });
      LiveChains.smart.set(m.id, table);
    }
    for (const id of [...this.#found.keys()]) {
      if (strips.has(id)) continue;
      this.#found.delete(id);
      this.#drop(id);
    }
  }

  #drop(strip: string): void {
    const had = this.#tables.get(strip);
    if (!had) return;
    if (LiveChains.smart.get(had.module) === had.table) LiveChains.smart.delete(had.module);
    this.#engine.smartTableFree(had.table);
    this.#tables.delete(strip);
  }

  #forget(): void {
    if (!this.#read) return;
    this.#engine.smartFree(this.#read.prep);
    for (const b of this.#read.bufs) this.#engine.free(b);
    this.#read = null;
  }

  clear(): void {
    this.#forget();
    for (const id of [...this.#tables.keys()]) this.#drop(id);
    this.#found.clear();
  }
}

/** How far past the channel's last sample it is read, so that its last dips let go. Later than
 *  that the last gain holds. */
export const SMART_TAIL_MS = 2_000;

/** The signal at Smart-rider's slot over the whole channel, in the engine's memory: one buffer, or a
 *  left and a right. Null for a channel with no audio. */
export function smartInput(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): EngineBuffer[] | null {
  const m = smartOf(t);
  return m && slotInput(engine, p, t, sources, m.id, 0, Math.round((SMART_TAIL_MS / 1000) * p.rate));
}

/** The signal at a module's slot from the song's sample `from` to `tail` samples past the
 *  channel's end. */
export function slotInput(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>, moduleId: string, from: number, tail: number): EngineBuffer[] | null {
  const m = { id: moduleId };
  // The channel's own end, so that another channel's length changes nothing here.
  const end = fxEnd({ ...p, tracks: [t] }, sources);
  if (end <= from) return null;
  const total = end + tail - from;
  const upTo: Track = { ...t, modules: t.modules.slice(0, t.modules.findIndex((x) => x.id === m.id)) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  // Auto-gain before the slot is measured here first, whatever was measured before: the gains
  // depend on the project alone.
  let gains: ReadonlyMap<string, AutoGainValue> = new Map();
  if (upTo.modules.some(autoGained)) {
    const first = new LiveChains(engine, p.rate);
    try {
      first.useAutoGains(gains, q);
      first.sync(q);
      freeTrack(engine, renderChannel(engine, q, upTo, sources, first, from, total));
      gains = first.measuredAutoGains(q);
    } finally {
      first.dispose();
    }
  }
  const chains = new LiveChains(engine, p.rate);
  try {
    chains.useAutoGains(gains, q);
    chains.sync(q);
    const tr = renderChannel(engine, q, upTo, sources, chains, from, total);
    return tr.stereo ? [tr.l, tr.r] : [tr.l];
  } finally {
    chains.dispose();
  }
}
