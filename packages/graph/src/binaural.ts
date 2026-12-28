// PAN+'s binaural bounce on the render graph (docs/spec/modules/pan-plus.md; draft pp. 71–72;
// build prompt §7, "Binaural is a bounce"), after the owner's PAN+ artifact. In the Binaural format
// each channel is rendered for headphones on the rendered path: its clips through its live chain
// (before the fader), placed along its position path, with the artifact's ears, room and bass
// anchor; a stereo channel as two virtual speakers either side of it. The render runs on past the
// song by the room's tail. The fader, its lane and Smart-rider's ride are gains, so they are
// applied to the render at playback and never re-render it. Until a channel's render is ready it
// plays a stand-in (time and level differences with head shadow), and the status line says so.
import { BINAURAL_DEFAULTS, type BinauralParams, type Engine } from "@md/engine-wasm";
import { heardModules, formatOf, heardPans, lanePoints, linkMode, PAN, panPlusMixOf, pathOf, placeAt, placeOf, positionOf, projectLength, resolveTrack, samples, type PlacePoint, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { renderChannel, freeTrack, type SourceAudio } from "./mix.ts";

export interface BinauralAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
}

/** A channel as it is heard: in Binaural a panned group bus gives it its place. */
function heardTrack(p: Project, t: Track): Track {
  return heardPans(p).tracks.find((x) => x.id === t.id) ?? t;
}

/** What a channel's binaural render reads: its pieces and processed clips, Utility and its live
 *  modules, and its path. Null outside the Binaural format. */
export function binauralKey(p: Project, given: Track, engineVersion: number): string | null {
  const t = heardTrack(p, given);
  if (formatOf(p) !== "binaural") return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate, p.pool).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = t.clips.map((c) => clipFxKey(p, t, c, engineVersion));
  const live = heardModules(t.modules).filter((m) => m.kind !== "rider" || m.smart || m.fit).map(({ id: _id, ...rest }) => rest);
  return JSON.stringify({ v: engineVersion, rate: p.rate, length: projectLength(p), pieces, fx, utility: t.utility, live, path: pathOf(t, p), ears: binauralParams(p, t) });
}

/** A channel's binaural settings: its PAN+ settings (an older channel has the owner's artifact's
 *  defaults). Every channel's room tail has the project's one seed (the artifact's 11), where the
 *  artifact seeds its channel i with 11 + i: one room for the whole mix, as one reverb is, so two
 *  channels that cancel in Stereo cancel in Binaural too, and moving a channel in the list never
 *  changes its sound.
 *
 *  Version 8 (owner's list): the room is always out, on every channel, old or new, with or without
 *  PAN+ settings ("let's cut Room as we'll leave this up to the user", revision 7), and Doppler is
 *  on unless a channel turned it off. */
export function binauralParams(_p: Project, t: Track): BinauralParams {
  const pp = t.panPlus;
  if (!pp) return { ...BINAURAL_DEFAULTS, room: 0, doppler: true };
  return { itd: pp.itd, ild: pp.ild, head: pp.head, pinna: pp.pinna, fb: pp.fb, colour: pp.colour, room: 0, roomSize: pp.roomSize, anchor: pp.anchor, cues: pp.cues, sphere: pp.sphere, spread: pp.spread, seed: BINAURAL_DEFAULTS.seed, ...(pp.doppler !== false ? { doppler: true } : {}) };
}

/** The path a channel's binaural render and stand-in follow: `pathOf`, except that a PAN+
 *  channel's pan lane is mapped to its angle by the engine's maths (Link, linked or offset, within
 *  the pan range), so the render is the same on every machine. */
export function binauralPath(engine: Engine, p: Project, given: Track): readonly PlacePoint[] {
  const t = heardTrack(p, given);
  if (!t.panPlus) return pathOf(t);
  const pos = positionOf(t);
  const pass = pos.active >= 0 ? pos.passes[pos.active] : undefined;
  if (pass && pass.length) return pass;
  const rest = placeOf(t);
  const mode = linkMode(p, t, "pos");
  const lane = lanePoints(t, PAN);
  if (mode !== 0 && lane.length) {
    const range = panPlusMixOf(p).range;
    return lane.map((q) => ({ ...rest, az: engine.panPlusAz(q.db, mode, range, rest.az, t.pan), at: q.at }));
  }
  return [{ ...rest, at: samples(0) }];
}

/** A channel's binaural render over the whole song and on past it by the room's tail: its chain's
 *  output placed (a stereo channel as two virtual speakers, its spread apart). */
export function renderBinaural(engine: Engine, p: Project, given: Track, sources: ReadonlyMap<string, SourceAudio>): BinauralAudio {
  const t = heardTrack(p, given);
  // The song's length and this channel's own processed-clip tails, both read by the key, so one
  // key always names one length.
  const total = Math.max(projectLength(p), fxEnd({ ...p, tracks: [t] }, sources));
  if (total === 0) return { l: new Float32Array(0), r: new Float32Array(0) };
  const q = binauralParams(p, t);
  const n = total + engine.binauralReach(p.rate, q);
  const chains = new LiveChains(engine, p.rate);
  chains.sync(p);
  const tr = renderChannel(engine, p, t, sources, chains, 0, total);
  const ol = engine.alloc(n);
  const or = engine.alloc(n);
  try {
    engine.binauralRender(tr.stereo ? [tr.l, tr.r] : [tr.l], p.rate, q, binauralPath(engine, p, t), ol, or);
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
