// Smart-rider on the render graph (docs/spec/modules/smart-rider.md; draft pp. 67–69; build prompt
// §5, "The exception"). Smart-rider reads the signal at its slot: the channel's clips (processed
// clips from their caches) through Utility and every live module before it, the Compressor
// included. Those live modules are rendered once, here, for the analysis, and an edit to any of
// them changes the key, so the analysis runs again. The ride is applied at the fader, after the
// whole chain, so the Compressor never reacts to it (p. 67).
import type { Engine } from "@md/engine-wasm";
import { resolveTrack, rideCurve, type LanePoint, type Project, type RideEvent, type RiderModule, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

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
  if (!s) return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = [...t.clips, ...t.takes].map((c) => clipFxKey(p, t, c, engineVersion));
  const before = t.modules.slice(0, s.at).map(({ id: _id, ...rest }) => rest);
  // Every detector always runs; its switch, like Intensity, only scales the ride (p. 69, flag 4).
  return JSON.stringify({ v: engineVersion, rate: p.rate, pieces, fx, utility: t.utility, before, sens: [s.m.transients.sensitivity, s.m.nontonal.sensitivity, s.m.tonal.sensitivity] });
}

/** Smart-rider's events on a strip, from the signal at its slot over the whole song. */
export function analyseRide(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): RideEvent[] {
  const s = riderSlot(t);
  if (!s) return [];
  const total = fxEnd(p, sources);
  if (total === 0) return [];
  // The chain up to Smart-rider's slot, from silence.
  const upTo: Track = { ...t, modules: t.modules.slice(0, s.at) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  const chains = new LiveChains(engine, p.rate);
  chains.sync(q);
  const tr = renderTrack(engine, q, upTo, sources, 0, total);
  try {
    chains.process(t.id, tr.l, tr.stereo ? tr.r : null);
    const on = (d: RiderModule["transients"]) => ({ on: true, sensitivity: d.sensitivity });
    return engine.riderAnalyse(tr.stereo ? [tr.l, tr.r] : [tr.l], p.rate, { transients: on(s.m.transients), nontonal: on(s.m.nontonal), tonal: on(s.m.tonal) });
  } finally {
    freeTrack(engine, tr);
    chains.dispose();
  }
}

/** The rides the mix applies at each strip's fader: a strip whose Smart-rider is on and whose
 *  events are known. */
export function ridesOf(p: Project, events: ReadonlyMap<string, readonly RideEvent[]>): Map<string, LanePoint[]> {
  const out = new Map<string, LanePoint[]>();
  for (const t of p.tracks) {
    const s = riderSlot(t);
    const ev = s ? events.get(t.id) : undefined;
    if (!s || s.m.bypass || !ev) continue;
    const c = rideCurve(s.m, ev, p.rate);
    if (c.some((x) => x.db !== 0)) out.set(t.id, c);
  }
  return out;
}
