// Effects on clips and sets (build prompt §13; docs/spec/systems/recording-clips-notes.md). A
// clip's effects belong to its recipe and render into the clip's own cache, before the channel
// chain. An effect on a set applies to each member with one linked setting: it is stored once,
// on the set, and every member runs it. The cache is keyed by what the render reads, so moving
// a clip keeps its cache and trimming it or changing an effect makes a new one.
import { findClip, type Clip, type ClipSet, type Module, type Project, type Track } from "./model.ts";
import { findTake } from "./comping.ts";

/** Modules a clip or set can hold in this phase (Phase 5: EQ and Reverb). */
export const CLIP_EFFECTS: readonly Module["kind"][] = ["noise", "pitch", "eq", "spectral", "sat", "bloom", "chorus", "delay", "reverb", "dither"];

/** The clip's small tools picked from chips on the context strip, not from the Effects card. */
export const CLIP_TOOLS: readonly Module["kind"][] = ["tape", "reverse", "polarity"];

/** The fixed order of a clip chain: the Noise editor first, then the channel's order (EQ,
 *  Compressor, Reverb). */
const ORDER: readonly Module["kind"][] = ["noise", "pitch", "reverse", "tape", "polarity", "eq", "spectral", "comp", "sat", "bloom", "chorus", "delay", "reverb", "dither"];

/** The source id of a processed clip's audio: a cache, never in the pool. */
export function fxSourceId(clipId: string): string {
  return `fx:${clipId}`;
}

/** A clip or a set that holds effects. */
export interface FxHost {
  readonly kind: "clip" | "set";
  readonly id: string;
  readonly name: string;
  readonly modules: readonly Module[];
  /** The original take is chosen: the effects are kept but not heard. */
  readonly original: boolean;
}

export function hostOf(p: Project, id: string): FxHost | null {
  const c = findClip(p, id)?.clip ?? findTake(p, id)?.take;
  if (c) return { kind: "clip", id, name: c.name, modules: c.effects, original: c.original === true };
  const s = p.sets.find((x) => x.id === id);
  return s ? { kind: "set", id, name: s.name, modules: s.effects, original: s.original === true } : null;
}

/** Choose the original take (true) or the processed one (false) for a clip or set. The caller
 *  bumps the project. */
export function withHostOriginal(p: Project, id: string, original: boolean): Project {
  const put = <T extends { readonly original?: boolean }>(x: T): T => {
    const { original: _o, ...rest } = x;
    return (original ? { ...rest, original: true } : rest) as T;
  };
  if (p.sets.some((s) => s.id === id)) return { ...p, sets: p.sets.map((s): ClipSet => (s.id === id ? put(s) : s)) };
  const tracks = p.tracks.map((t): Track => (t.clips.some((c) => c.id === id) || t.takes.some((c) => c.id === id) ? { ...t, clips: t.clips.map((c) => (c.id === id ? put(c) : c)), takes: t.takes.map((k) => (k.id === id ? put(k) : k)) } : t));
  return { ...p, tracks };
}

/** Replace a host's effects. The caller bumps the project. */
export function withHostModules(p: Project, id: string, modules: readonly Module[]): Project {
  const set = (c: Clip): Clip => (c.id === id ? { ...c, effects: modules } : c);
  if (p.sets.some((s) => s.id === id)) return { ...p, sets: p.sets.map((s): ClipSet => (s.id === id ? { ...s, effects: modules } : s)) };
  const tracks = p.tracks.map((t): Track => (t.clips.some((c) => c.id === id) || t.takes.some((c) => c.id === id) ? { ...t, clips: t.clips.map(set), takes: t.takes.map((k) => (k.id === id ? { ...k, effects: modules } : k)) } : t));
  return { ...p, tracks };
}

/** Where a new module of this kind goes among a host's modules: after those before it in order. */
export function effectSlot(modules: readonly Module[], kind: Module["kind"]): number {
  const rank = ORDER.indexOf(kind);
  let at = 0;
  modules.forEach((m, i) => {
    if (ORDER.indexOf(m.kind) <= rank) at = i + 1;
  });
  return at;
}

/** Every effect a clip runs, in chain order: its own, then its sets' (lowest tier first), the
 *  whole list ordered by the fixed module order so a set's EQ runs before a clip's Reverb.
 *  Bypassed modules are left out: they do not change the sound. */
export function effectsOf(p: Project, clip: Clip): Module[] {
  // A magic crossfade takes no effects, not even a set's: its audio is a cache of its own.
  if (clip.magic) return [];
  const sets = p.sets.filter((s) => s.ids.includes(clip.id)).sort((a, b) => a.tier - b.tier);
  // A host whose original take is chosen keeps its effects but is not processed by them.
  const all = [...(clip.original ? [] : clip.effects), ...sets.filter((s) => !s.original).flatMap((s) => s.effects)].filter((m) => !m.bypass);
  return all.map((m, i) => ({ m, i })).sort((a, b) => ORDER.indexOf(a.m.kind) - ORDER.indexOf(b.m.kind) || a.i - b.i).map((x) => x.m);
}

/** What a processed clip's render reads: its source, the span of it, the rate and its effects.
 *  Not its place on the timeline, gain or fades: those are applied after, in the mix. */
export function fxRecipe(p: Project, clip: Clip): unknown | null {
  const fx = effectsOf(p, clip);
  if (fx.length === 0) return null;
  const fingerprint = p.pool.find((s) => s.id === clip.source)?.fingerprint ?? clip.source;
  return { rate: p.rate, source: fingerprint, sourceStart: clip.sourceStart, length: clip.length, fx: fx.map(({ id: _id, ...rest }) => rest) };
}

/** Every clip and take that runs effects, with its channel. */
export function processedClips(p: Project): { clip: Clip; track: Track }[] {
  return p.tracks.flatMap((t) => [...t.clips, ...t.takes].filter((c) => effectsOf(p, c).length > 0).map((clip) => ({ clip, track: t })));
}
