// PAN+'s binaural bounce on the render graph (docs/spec/modules/pan-plus.md; draft pp. 71–72;
// build prompt §7, "Binaural is a bounce"). In the Binaural format each channel is rendered for
// headphones on the rendered path: its clips through its live chain (before the fader), placed
// along its position path; a stereo channel as two virtual speakers either side of it. The fader, its lane and Smart-rider's ride are gains, so
// they are applied to the render at playback and never re-render it. Until a channel's render is
// ready it plays a stand-in (time and level differences with head shadow), and the status line says so.
import type { Engine } from "@md/engine-wasm";
import { formatOf, PAIR_SPREAD, pathOf, placeAt, projectLength, resolveTrack, turnPath, type PlacePoint, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { renderChannel, freeTrack, type SourceAudio } from "./mix.ts";

export interface BinauralAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
}

/** What a channel's binaural render reads: its pieces and processed clips, Utility and its live
 *  modules, and its path. Null outside the Binaural format. */
export function binauralKey(p: Project, t: Track, engineVersion: number): string | null {
  if (formatOf(p) !== "binaural") return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = [...t.clips, ...t.takes].map((c) => clipFxKey(p, t, c, engineVersion));
  const live = t.modules.filter((m) => m.kind !== "rider").map(({ id: _id, ...rest }) => rest);
  return JSON.stringify({ v: engineVersion, rate: p.rate, length: projectLength(p), pieces, fx, utility: t.utility, live, path: pathOf(t) });
}

/** A channel's binaural render over the whole song: its chain's output placed (a stereo channel as
 *  two virtual speakers, PAIR_SPREAD apart). */
export function renderBinaural(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): BinauralAudio {
  // The song's length and this channel's own processed-clip tails, both read by the key, so one
  // key always names one length.
  const total = Math.max(projectLength(p), fxEnd({ ...p, tracks: [t] }, sources));
  if (total === 0) return { l: new Float32Array(0), r: new Float32Array(0) };
  const chains = new LiveChains(engine, p.rate);
  chains.sync(p);
  const tr = renderChannel(engine, p, t, sources, chains, 0, total);
  const ol = engine.alloc(total);
  const or = engine.alloc(total);
  try {
    const path = pathOf(t);
    if (tr.stereo) {
      // A stereo channel as two virtual speakers (design chat, PAN+), each side at its own angle,
      // summed at the ears.
      engine.binauralRender(tr.l, p.rate, turnPath(path, -PAIR_SPREAD / 2), ol, or);
      const pl = engine.alloc(total);
      const pr = engine.alloc(total);
      try {
        engine.binauralRender(tr.r, p.rate, turnPath(path, PAIR_SPREAD / 2), pl, pr);
        engine.addChannel(ol, or, pl, pr, 1, 0, true);
      } finally {
        engine.free(pl);
        engine.free(pr);
      }
    } else {
      engine.binauralRender(tr.l, p.rate, path, ol, or);
    }
    return { l: engine.read(ol), r: engine.read(or) };
  } finally {
    freeTrack(engine, tr);
    engine.free(ol);
    engine.free(or);
    chains.dispose();
  }
}

/** The angle on a path at a time (the stand-in's), straight lines between points, the short way. */
export function azimuthAt(path: readonly PlacePoint[], at: number): number {
  return placeAt(path, at).az;
}
