// The Compressor's window (owner's LUFS compressor and gate artifact, 2026-12-10;
// docs/spec/modules/compressor.md). What the compressor hears is the channel's clips (processed
// clips from their caches) through Utility and the live modules before it, from the song's first
// clip to its end. That input is rendered once, here, and measured every millisecond; the
// artifact's render of it at the compressor's settings then gives the window its lanes and
// figures. Display only: the sound comes from the live chain, which runs the same arithmetic.
import type { Engine, LoomEnergy, LoomView } from "@md/engine-wasm";

export type { LoomView } from "@md/engine-wasm";
import { isRendered, masterModulesFor, masterOf, projectStart, resolveTrack, type CompLoomModule, type Module, type Project, type Track } from "@md/project";
import { autoGained, LiveChains, type AutoGainValue } from "./chains.ts";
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
export function compInputKey(p: Project, t: Track, moduleId: string, engineVersion: number, gains: InputGains = []): string | null {
  const s = compSlot(t, moduleId);
  return s ? inputKeyAt(p, t, s.at, engineVersion, gains) : null;
}

/** The measured auto-gains of the modules before a module, by id: what it hears depends on them. */
export type InputGains = readonly (readonly [string, AutoGainValue])[];

/** The measured auto-gains (`values`, by module id, as playback uses them) of the live modules
 *  with auto-gain on before place `at` on a channel. */
export function gainsBefore(t: Track, at: number, values: ReadonlyMap<string, AutoGainValue>): [string, AutoGainValue][] {
  const out: [string, AutoGainValue][] = [];
  for (const m of t.modules.slice(0, at)) {
    const v = isRendered(m) || !autoGained(m) ? undefined : values.get(m.id);
    if (v) out.push([m.id, v]);
  }
  return out;
}

/** What the input of the module at place `at` on a channel depends on: the channel's pieces and
 *  processed clips, Utility and the live modules before it with their measured auto-gains, and
 *  where the song starts. */
export function inputKeyAt(p: Project, t: Track, at: number, engineVersion: number, gains: InputGains = []): string {
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = [...t.clips, ...t.takes].map((c) => clipFxKey(p, t, c, engineVersion));
  const before = t.modules.slice(0, at).filter((m) => !isRendered(m)).map(({ id: _id, ...rest }: Module) => rest);
  const ag = gains.map(([id, v]) => [id, v.db, v.sig]);
  return JSON.stringify({ v: engineVersion, rate: p.rate, from: projectStart(p), pieces, fx, utility: t.utility, before, ag });
}

/** The compressor's input over the song: from its first clip (`from`, a project sample) to its
 *  end, through Utility and the live modules before the compressor, from silence. */
export interface CompInput {
  readonly from: number;
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer> | null;
}

export function renderCompInput(engine: Engine, p: Project, t: Track, moduleId: string, sources: ReadonlyMap<string, SourceAudio>, gains: InputGains = []): CompInput | null {
  const s = compSlot(t, moduleId);
  return s ? renderInputAt(engine, p, t, s.at, sources, gains) : null;
}

/** The input of the module at place `at` on a channel over the song: from its first clip
 *  (`from`, a project sample) to its end, through Utility and the live modules before it, from
 *  silence. A module before it with auto-gain on uses its measured gain from `gains`, as playback
 *  does (without one, it measures as it goes, as playback does then). */
export function renderInputAt(engine: Engine, p: Project, t: Track, at: number, sources: ReadonlyMap<string, SourceAudio>, gains: InputGains = []): CompInput | null {
  const from = projectStart(p);
  const total = fxEnd(p, sources) - from;
  if (total <= 0) return null;
  const upTo: Track = { ...t, modules: t.modules.slice(0, at) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? upTo : x)) };
  const chains = new LiveChains(engine, p.rate);
  // Only the values given: never whatever the last job left behind.
  chains.useAutoGains(new Map(gains), q);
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

/** The project as the Master Compressor with this id hears it (version 8, the owner's list: "on
 *  the master lanes are not drawn yet"): the master's modules cut just before it. Null when it is
 *  no longer on the master. */
export function masterBeforeComp(p: Project, moduleId: string): Project | null {
  const master = masterOf(p);
  const at = master.modules.findIndex((m) => m.id === moduleId);
  if (at < 0) return null;
  return { ...p, master: { ...master, modules: master.modules.slice(0, at) } };
}

/** What the Master Compressor's input depends on: the whole mix and the master modules before it,
 *  never its own settings. */
export function masterCompInputKey(p: Project, moduleId: string, engineVersion: number): string | null {
  const q = masterBeforeComp(p, moduleId);
  if (!q) return null;
  const { version: _v, nextId: _n, ho: _h, ...rest } = q;
  return JSON.stringify(["master-comp", engineVersion, { ...rest, master: { ...masterOf(q), modules: masterModulesFor(q).filter((m) => m.kind !== "metrics" && !m.bypass) } }]);
}

/** The LUFS compressor with this id on the master, in the active format. */
export function masterCompOf(p: Project, moduleId: string): CompLoomModule | null {
  const m = masterModulesFor(p).find((x) => x.id === moduleId);
  return m && m.kind === "comp" && m.design === "loom" ? (m as CompLoomModule) : null;
}

/** Loudness-matched X (version 8, the owner's list): a channel's whole chain rendered over the
 *  song as it plays, and again with `bypass` (module ids) bypassed, from silence. */
export interface XPair {
  readonly from: number;
  readonly proc: CompInput;
  readonly orig: CompInput;
}

export function renderXPair(engine: Engine, p: Project, t: Track, bypass: readonly string[], sources: ReadonlyMap<string, SourceAudio>, gains: InputGains = []): XPair | null {
  const proc = renderInputAt(engine, p, t, t.modules.length, sources, gains);
  if (!proc) return null;
  const bt: Track = { ...t, modules: t.modules.map((m) => (bypass.includes(m.id) ? { ...m, bypass: true } : m)) };
  const q: Project = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? bt : x)) };
  const orig = renderInputAt(engine, q, bt, bt.modules.length, sources, gains);
  return orig ? { from: proc.from, proc, orig } : null;
}

/** The short-term window X compares over: 3 s, as short-term loudness reads. */
export const X_MATCH_S = 3;

/** The gain, dB, that brings the original to the processed sound's loudness over the 3 s from
 *  project sample `at` (the whole song when that stretch is silent or too short), within ±18 dB;
 *  null when both are silent. */
export function xMatchDb(engine: Engine, pair: XPair, rate: number, at: number): number | null {
  const lufs = (x: CompInput, a: number, b: number): number => {
    const l = engine.load(x.l.subarray(a, b));
    const r = x.r ? engine.load(x.r.subarray(a, b)) : null;
    try {
      return engine.integratedLoudness(l, r, rate);
    } finally {
      engine.free(l);
      if (r) engine.free(r);
    }
  };
  const n = pair.proc.l.length;
  const a = Math.max(0, Math.min(n, at - pair.from));
  const b = Math.min(n, a + X_MATCH_S * rate);
  let pr = b - a >= Math.round(0.4 * rate) ? lufs(pair.proc, a, b) : -200;
  let or = b - a >= Math.round(0.4 * rate) ? lufs(pair.orig, a, b) : -200;
  if (pr <= -199 || or <= -199) {
    pr = lufs(pair.proc, 0, n);
    or = lufs(pair.orig, 0, n);
  }
  if (pr <= -199 || or <= -199) return null;
  return Math.min(18, Math.max(-18, pr - or));
}
