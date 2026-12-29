// Smart-rider on the render graph (docs/spec/modules/smart-rider.md; draft pp. 67–69; build prompt
// §5, "The exception"). Smart-rider reads the signal at its slot: the channel's clips (processed
// clips from their caches) through Utility and every live module before it, the Compressor
// included. Those live modules are rendered once, here, for the analysis, and an edit to any of
// them changes the key, so the analysis runs again. The ride is applied at the fader, after the
// whole chain, so the Compressor never reacts to it (p. 67).
import type { Engine, LevelerView, RideMeasure } from "@md/engine-wasm";

export type { LevelerView, RideMeasure } from "@md/engine-wasm";
import { laneDbAt, LEVELER_DEFAULTS, resolveTrack, rideCurve, samples, type LanePoint, type Project, type RideEvent, type RiderModule, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { freeTrack, renderChannel, type SourceAudio } from "./mix.ts";
import { fitKey } from "./fitted.ts";
import { smartKey } from "./smart.ts";

/** The strip's Smart-rider (the first, bypassed or not) and its place among the modules. */
export function riderSlot(t: Track): { readonly m: RiderModule; readonly at: number } | null {
  const at = t.modules.findIndex((m) => m.kind === "rider");
  return at < 0 ? null : { m: t.modules[at] as RiderModule, at };
}

/** What the analysis reads and how it reads it: the channel's pieces and processed clips, Utility
 *  and the modules before Smart-rider, and the detectors' Sensitivities. The switches, Intensity,
 *  the trims, Range and pins are left out: they scale or replace the ride without a new analysis.
 *  The project's length is left out too: silence after the channel ends changes nothing. */
export function rideKey(p: Project, t: Track, engineVersion: number): string | null {
  const s = riderSlot(t);
  const at = rideInputAt(p, t, engineVersion);
  if (!s || !at) return null;
  if (s.m.fit) return fitKey(s.m.fit, JSON.stringify(at));
  if (s.m.smart) return smartKey(s.m.smart, JSON.stringify(at));
  // Every detector always runs; its switch, like Intensity, only scales the ride (p. 69, flag 4).
  // The Leveler's settings change its curve, so they are part of the analysis.
  // Balance and Tail-lift set the dips and lifts from what the analysis reports; whether it reports
  // levels and tails at all is part of it (owner's list, 2026-12-20).
  return JSON.stringify({ ...at, sens: [s.m.transients.sensitivity, s.m.nontonal.sensitivity, s.m.tonal.sensitivity], lev: s.m.leveler ?? null, ...(s.m.balanceDb !== undefined ? { rel: true } : {}), ...(s.m.tailLiftDb !== undefined ? { tails: true } : {}) });
}

/** What the signal at Smart-rider's slot is made of (the analysis key without its settings). */
function rideInputAt(p: Project, t: Track, engineVersion: number) {
  const s = riderSlot(t);
  if (!s) return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate, p.pool).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = t.clips.map((c) => clipFxKey(p, t, c, engineVersion));
  const before = t.modules.slice(0, s.at).map(({ id: _id, ...rest }) => rest);
  return { v: engineVersion, rate: p.rate, pieces, fx, utility: t.utility, before };
}

/** The key of the signal at Smart-rider's slot alone: its settings left out. */
export function rideInputKey(p: Project, t: Track, engineVersion: number): string | null {
  const at = rideInputAt(p, t, engineVersion);
  return at && JSON.stringify(at);
}

/** What Smart-rider found on a strip: its events, and the Leveler's curve with what its window
 *  shows, for a Smart-rider with the loudness leveler artifact's Leveler (format 28). */
export interface RideAnalysis {
  readonly events: readonly RideEvent[];
  readonly level: LevelerView | null;
}

/** Smart-rider's events on a strip, and its Leveler's curve, from the signal at its slot over the
 *  whole song. The artifact's Leveler takes the place of the phrase Leveler: no phrase events. */
export function analyseRide(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): RideAnalysis {
  const s = riderSlot(t);
  if (!s) return { events: [], level: null };
  const total = fxEnd(p, sources);
  if (total === 0) return { events: [], level: null };
  // The chain up to Smart-rider's slot, from silence.
  const upTo: Track = { ...t, modules: t.modules.slice(0, s.at) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  const chains = new LiveChains(engine, p.rate);
  chains.sync(q);
  const tr = renderChannel(engine, q, upTo, sources, chains, 0, total);
  try {
    const on = (d: RiderModule["transients"]) => ({ on: true, sensitivity: d.sensitivity });
    const input = tr.stereo ? [tr.l, tr.r] : [tr.l];
    const lev = s.m.leveler;
    const events = engine.riderAnalyse(input, p.rate, { transients: on(s.m.transients), nontonal: on(s.m.nontonal), tonal: lev ? { on: false, sensitivity: s.m.tonal.sensitivity } : on(s.m.tonal), relative: s.m.balanceDb !== undefined, tails: s.m.tailLiftDb !== undefined });
    return { events, level: lev ? engine.leveler(input, p.rate, lev) : null };
  } finally {
    freeTrack(engine, tr);
    chains.dispose();
  }
}

/** The rides the mix applies at each strip's fader: a strip whose Smart-rider is on and whose
 *  analysis is known. `curveOf` makes a strip's ride (the page passes one that keeps each strip's
 *  last, as a Leveler's ride has a point every millisecond of the song). */
export function ridesOf(p: Project, found: ReadonlyMap<string, RideAnalysis>, curveOf: (stripId: string, m: RiderModule, a: RideAnalysis) => readonly LanePoint[] = (_id, m, a) => rideCurve(m, a.events, p.rate, a.level ? { gain: a.level.gain, rate: p.rate } : null)): Map<string, LanePoint[]> {
  const out = new Map<string, LanePoint[]>();
  for (const t of p.tracks) {
    const s = riderSlot(t);
    const a = s ? found.get(t.id) : undefined;
    // The owner's Smart-Rider plays in the chain, not at the fader.
    if (!s || s.m.bypass || s.m.smart || s.m.fit || !a) continue;
    const c = curveOf(t.id, s.m, a);
    if (c.some((x) => x.db !== 0)) out.set(t.id, c as LanePoint[]);
  }
  return out;
}

/** A ride changing while it plays (a new analysis, a setting, B held or let go): from the gain the
 *  old ride had at `at` to the new ride's gain over `ramp` samples, then the new ride. Never a
 *  step. No ride is 0 dB. */
export function rideSwitch(prev: readonly LanePoint[] | null, next: readonly LanePoint[] | null, at: number, ramp: number): LanePoint[] {
  const end = at + Math.max(1, ramp);
  const out: LanePoint[] = [
    { at: samples(at), db: prev?.length ? (laneDbAt(prev, at) ?? 0) : 0 },
    { at: samples(end), db: next?.length ? (laneDbAt(next, end) ?? 0) : 0 },
  ];
  if (next?.length) {
    // The new ride's points after the ramp, found by halving.
    let lo = 0;
    let hi = next.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (next[mid]!.at <= end) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < next.length; i++) out.push(next[i]!);
  }
  return out;
}

/** Smart-rider's rides as last applied while playing, per strip. A ride that changes while it
 *  plays (a new analysis, a setting, B held or let go) glides from the gain it had to the new ride
 *  over `ramp` samples (rideSwitch), never a step. After a jump in time the new ride simply
 *  starts. One per stream; `next` is called once for each block, in order. */
export class RideGlide {
  readonly #applied = new Map<string, { readonly src: readonly LanePoint[] | null; readonly lane: readonly LanePoint[]; readonly until: number }>();
  readonly #ramp: number;
  #end = -1;

  constructor(ramp: number) {
    this.#ramp = Math.max(1, ramp);
  }

  /** The rides to apply to the block of `n` samples from `at`. */
  next(rides: ReadonlyMap<string, readonly LanePoint[]>, at: number, n: number): ReadonlyMap<string, readonly LanePoint[]> {
    const joined = at === this.#end;
    this.#end = at + n;
    const out = new Map<string, readonly LanePoint[]>();
    for (const id of new Set([...this.#applied.keys(), ...rides.keys()])) {
      const src = rides.get(id) ?? null;
      const was = this.#applied.get(id);
      if (!joined) {
        if (src) {
          this.#applied.set(id, { src, lane: src, until: at });
          out.set(id, src);
        } else this.#applied.delete(id);
        continue;
      }
      if (was && was.src === src) {
        // A ride that went has gone once its glide is over.
        if (!src && at >= was.until) this.#applied.delete(id);
        else out.set(id, was.lane);
        continue;
      }
      // From the gain applied a moment ago (none for a ride that comes) to the new ride.
      const lane = rideSwitch(was?.lane ?? null, src, at, this.#ramp);
      this.#applied.set(id, { src, lane, until: at + this.#ramp });
      out.set(id, lane);
    }
    return out;
  }
}

/** The signal at Smart-rider's slot over the whole song (copies), for its window. */
export interface RideInput {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer> | null;
}

export function renderRideInput(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): RideInput | null {
  const s = riderSlot(t);
  if (!s) return null;
  const total = fxEnd(p, sources);
  if (total === 0) return null;
  const upTo: Track = { ...t, modules: t.modules.slice(0, s.at) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  const chains = new LiveChains(engine, p.rate);
  chains.sync(q);
  const tr = renderChannel(engine, q, upTo, sources, chains, 0, total);
  try {
    return { l: engine.read(tr.l).slice(), r: tr.stereo ? engine.read(tr.r).slice() : null };
  } finally {
    freeTrack(engine, tr);
    chains.dispose();
  }
}

/** What Smart-rider's window shows (the loudness leveler artifact's lanes and figures, for the
 *  whole ride as the mix plays it): the loudness and the waveform before and after, the ride in
 *  dB at the start of every millisecond (one more) and its extremes (0 included). */
export interface RideLanes extends RideMeasure {
  readonly gain: Float32Array<ArrayBuffer>;
  readonly gainMin: number;
  readonly gainMax: number;
}

/** The ride's dB at the start of each of `n` milliseconds and one more, read along the lane as
 *  the mix reads it. */
export function rideGainPerMs(curve: readonly LanePoint[], n: number, rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n + 1);
  if (curve.length === 0) return out;
  let k = 0; // the first point at or after the sample
  for (let j = 0; j <= n; j++) {
    const t = Math.round((j * rate) / 1000);
    while (k < curve.length && curve[k]!.at < t) k++;
    if (k === 0) out[j] = curve[0]!.db;
    else if (k === curve.length) out[j] = curve[curve.length - 1]!.db;
    else {
      const a = curve[k - 1]!;
      const b = curve[k]!;
      out[j] = b.at > a.at ? a.db + ((b.db - a.db) * (t - a.at)) / (b.at - a.at) : b.db;
    }
  }
  return out;
}

/** Apply `curve` to the input as the mix applies a ride (the fader lane's gain), and measure
 *  both with Smart-rider's loudness window. */
export function rideLanes(engine: Engine, input: RideInput, rate: number, curve: readonly LanePoint[], m: RiderModule): RideLanes {
  const bufs = [input.l, ...(input.r ? [input.r] : [])].map((x) => engine.load(x));
  const ridden = [input.l, ...(input.r ? [input.r] : [])].map((x) => engine.load(x));
  try {
    engine.gainLane(ridden[0]!, ridden[1] ?? null, 0, curve);
    const v = engine.rideView(bufs, ridden, rate, (m.leveler ?? LEVELER_DEFAULTS).windowMs);
    const gain = rideGainPerMs(curve, v.level.length, rate);
    let gainMin = 0;
    let gainMax = 0;
    for (const x of gain) {
      if (x < gainMin) gainMin = x;
      if (x > gainMax) gainMax = x;
    }
    return { ...v, gain, gainMin, gainMax };
  } finally {
    for (const b of [...bufs, ...ridden]) engine.free(b);
  }
}
