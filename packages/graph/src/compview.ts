// The Compressor's window (owner's LUFS compressor and gate artifact, 2026-12-10;
// docs/spec/modules/compressor.md). What the compressor hears is the channel's clips (processed
// clips from their caches) through Utility and the live modules before it, from the song's first
// clip to its end. That input is rendered once, here, and measured every millisecond; the
// artifact's render of it at the compressor's settings then gives the window its lanes and
// figures. Display only: the sound comes from the live chain, which runs the same arithmetic.
import type { Engine, LoomEnergy, LoomView } from "@md/engine-wasm";

export type { LoomView } from "@md/engine-wasm";
import { isRendered, projectStart, resolveTrack, type CompLoomModule, type Module, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { freeTrack, renderChannel, type SourceAudio } from "./mix.ts";

/** The auto-gain match is held within this many dB, as the live chain holds it. */
export const COMP_MATCH_MAX_DB = 24;

/** The LUFS compressor with this id on a channel, and its place among the modules. */
export function compSlot(t: Track, moduleId: string): { readonly m: CompLoomModule; readonly at: number } | null {
  const at = t.modules.findIndex((m) => m.id === moduleId);
  const m = t.modules[at];
  return m && m.kind === "comp" && m.design === "loom" ? { m, at } : null;
}

/** The compressor's settings as the window's render reads them (auto-gain included). */
export function compSettingsKey(m: CompLoomModule): string {
  const { id: _id, bypass: _b, ...rest } = m;
  return JSON.stringify(rest);
}

/** What the compressor's input depends on: the channel's pieces and processed clips, Utility and
 *  the live modules before it, and where the song starts. The settings of the compressor itself
 *  are left out: they change the render, not the input. */
export function compInputKey(p: Project, t: Track, moduleId: string, engineVersion: number): string | null {
  const s = compSlot(t, moduleId);
  if (!s) return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = [...t.clips, ...t.takes].map((c) => clipFxKey(p, t, c, engineVersion));
  const before = t.modules.slice(0, s.at).filter((m) => !isRendered(m)).map(({ id: _id, ...rest }: Module) => rest);
  return JSON.stringify({ v: engineVersion, rate: p.rate, from: projectStart(p), pieces, fx, utility: t.utility, before });
}

/** The compressor's input over the song: from its first clip (`from`, a project sample) to its
 *  end, through Utility and the live modules before the compressor, from silence. */
export interface CompInput {
  readonly from: number;
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer> | null;
}

export function renderCompInput(engine: Engine, p: Project, t: Track, moduleId: string, sources: ReadonlyMap<string, SourceAudio>): CompInput | null {
  const s = compSlot(t, moduleId);
  if (!s) return null;
  const from = projectStart(p);
  const total = fxEnd(p, sources) - from;
  if (total <= 0) return null;
  const upTo: Track = { ...t, modules: t.modules.slice(0, s.at) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  const chains = new LiveChains(engine, p.rate);
  chains.sync(q);
  const tr = renderChannel(engine, q, upTo, sources, chains, from, total);
  try {
    return { from, l: engine.read(tr.l).slice(), r: tr.stereo ? engine.read(tr.r).slice() : null };
  } finally {
    freeTrack(engine, tr);
    chains.dispose();
  }
}

/** The artifact's render of an input at the compressor's settings, measuring the input for its
 *  detector first unless `energy` already holds it. */
export function compView(engine: Engine, input: CompInput, rate: number, m: CompLoomModule, energy: Map<string, LoomEnergy>): LoomView {
  const bl = engine.load(input.l);
  const br = input.r ? engine.load(input.r) : null;
  try {
    const bufs = br ? [bl, br] : [bl];
    let en = energy.get(m.detector);
    if (!en) {
      en = engine.loomEnergy(bufs, rate, m.detector);
      energy.set(m.detector, en);
    }
    return engine.loomView(bufs, rate, m, en, m.autoGain === true, COMP_MATCH_MAX_DB);
  } finally {
    engine.free(bl);
    if (br) engine.free(br);
  }
}
