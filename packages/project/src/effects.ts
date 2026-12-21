// Effects on clips and sets (build prompt §13; docs/spec/systems/recording-clips-notes.md). A
// clip's effects belong to its recipe and render into the clip's own cache, before the channel
// chain. An effect on a set applies to each member with one linked setting: it is stored once,
// on the set, and every member runs it. The cache is keyed by what the render reads, so moving
// a clip keeps its cache and trimming it or changing an effect makes a new one.
import { findClip, type Clip, type ClipSet, type Module, type Project, type Track } from "./model.ts";
import { findTake } from "./comping.ts";
import { resolveTrack } from "./resolve.ts";

/** Modules a clip or set can hold in this phase (Phase 5: EQ and Reverb). */
export const CLIP_EFFECTS: readonly Module["kind"][] = ["noise", "pitch", "eq", "spectral", "sat", "bloom", "chorus", "delay", "reverb", "dither"];

/** The clip's small tools picked from chips on the context strip, not from the Effects card. */
export const CLIP_TOOLS: readonly Module["kind"][] = ["tape", "reverse", "polarity", "gaincurve"];

/** The fixed order of a clip chain: the Noise editor first, then the channel's order (EQ,
 *  Compressor, Reverb). */
const ORDER: readonly Module["kind"][] = ["gaincurve", "noise", "pitch", "reverse", "tape", "polarity", "eq", "spectral", "comp", "sat", "bloom", "chorus", "delay", "reverb", "dither"];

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
  /** Auto-gain for its effects (owner's notes, 2026-12-10): on unless switched off. */
  readonly autoGain: boolean;
}

export function hostOf(p: Project, id: string): FxHost | null {
  const c = findClip(p, id)?.clip ?? findTake(p, id)?.take;
  if (c) return { kind: "clip", id, name: c.name, modules: c.effects, original: c.original === true, autoGain: c.autoGain !== false };
  const s = p.sets.find((x) => x.id === id);
  return s ? { kind: "set", id, name: s.name, modules: s.effects, original: s.original === true, autoGain: s.autoGain !== false } : null;
}

/** Effects whose level is the effect itself, or never changes: auto-gain leaves them alone. A
 *  tape edge's level follows its speed; a reversed, inverted or dithered clip is as loud as it was.
 *  Saturation matches itself (its own Auto-gain in its window, after the Saturator demo). */
export const LEVEL_KEPT: readonly Module["kind"][] = ["tape", "reverse", "polarity", "dither"];
// Clip gain is a level the user drew: auto-gain never undoes it.
export const AUTO_GAIN_SKIPS: readonly Module["kind"][] = [...LEVEL_KEPT, "sat", "gaincurve"];

/** Whether a host's effects are heard: one is not bypassed and its original is not chosen. */
function heard(h: { readonly effects: readonly Module[]; readonly original?: boolean }): boolean {
  return h.original !== true && h.effects.some((m) => !m.bypass);
}

/** The set whose heard effects a clip runs, if any: auto-gain matches its clips together. */
/** The modules a channel strip runs on the rendered path over all its clips at once (owner's list
 *  for version 8: Chorus and Delay on channel strips). They run as a set's effects do: wholesale,
 *  from the channel's first clip to its last and on by their tails, before its live modules. */
export const CHANNEL_RENDERED: readonly Module["kind"][] = ["chorus", "delay"];

const stripMemo = new WeakMap<Project, Map<string, Track>>();

/** The channel a clip or take sits on. */
export function channelOfClip(p: Project, clipId: string): Track | undefined {
  let m = stripMemo.get(p);
  if (!m) {
    m = new Map();
    for (const t of p.tracks) for (const c of [...t.clips, ...t.takes]) m.set(c.id, t);
    stripMemo.set(p, m);
  }
  return m.get(clipId);
}

/** A channel strip's rendered modules that are heard (not bypassed), in strip order. */
export function stripFx(t: Track | undefined): Module[] {
  return t ? t.modules.filter((m) => CHANNEL_RENDERED.includes(m.kind) && !m.bypass) : [];
}

export function fxSetOf(p: Project, clip: Clip): ClipSet | undefined {
  return clip.magic ? undefined : p.sets.find((s) => s.ids.includes(clip.id) && heard(s));
}

/** A set's effects run wholesale on each channel (owner's list, 2026-12-20: "Applying FX to
 *  multiple clips and takes should produce a new longer clip with the used effect wholesale"):
 *  the set's clips and takes on one channel that run the same effects are one stretch of audio,
 *  from the first one's start to the last one's end, gaps included, and the effects run over
 *  that stretch once, so a reverb or a delay rings on across the gaps and into the next clip.
 *  The member that plays first leads: its render holds the whole stretch, and the others play
 *  nothing of their own while it is ready. Null for a clip that runs its effects alone. */
export function fxGroupOf(p: Project, track: Track, clipId: string): { readonly leader: string; readonly ids: readonly string[] } | null {
  const all = [...track.clips, ...track.takes];
  const c = all.find((x) => x.id === clipId);
  if (!c || c.magic) return null;
  // A channel's own rendered modules make all its clips one stretch, as a set does.
  const set: Pick<ClipSet, "ids"> | undefined = fxSetOf(p, c) ?? (stripFx(track).length ? { ids: all.filter((x) => !x.magic).map((x) => x.id) } : undefined);
  if (!set) return null;
  const fx = heardFx(p, c);
  const mates = all.filter((x) => set.ids.includes(x.id) && !x.magic && (x.id === c.id || heardFx(p, x) === fx));
  if (mates.length < 2) return null;
  const first = new Map<string, number>();
  for (const x of resolveTrack(track, p.rate)) if (mates.some((m) => m.id === x.clip)) first.set(x.clip, Math.min(first.get(x.clip) ?? Infinity, x.start));
  const ids = mates.filter((m) => first.has(m.id)).map((m) => m.id);
  if (ids.length < 2 || !ids.includes(c.id)) return null;
  // Ties go to the member listed first in the set, so the leader never depends on paint order.
  const leader = [...ids].sort((a, b) => first.get(a)! - first.get(b)! || set.ids.indexOf(a) - set.ids.indexOf(b))[0]!;
  return { leader, ids };
}

/** A clip's effects as they are heard on the timeline, to tell which clips run the same ones. A
 *  clip's own clip gain points are samples of its recording (format 41), so they are compared
 *  where they sit on the timeline: two pieces of one cut clip moved apart run their lines at
 *  different places and render on their own, and clips that ran as one stretch before format 41
 *  still do (the bug scan of revision 8). */
function heardFx(p: Project, c: Clip): string {
  const origin = c.start - c.sourceStart;
  return JSON.stringify(effectsOf(p, c).map((m) => (m.kind === "gaincurve" && c.effects.some((o) => o.id === m.id) ? { ...m, points: m.points.map((x) => ({ ...x, at: x.at + origin })) } : m)));
}

/** Whether a clip's effects are matched to its own loudness: auto-gain is on for the clip and
 *  every set it runs effects from (counting only effects that are heard), and one of its effects
 *  can change its loudness. */
export function fxAutoGain(p: Project, clip: Clip): boolean {
  const fx = effectsOf(p, clip);
  if (!fx.some((m) => !AUTO_GAIN_SKIPS.includes(m.kind))) return false;
  if (clip.autoGain === false && heard(clip)) return false;
  return !p.sets.some((s) => s.ids.includes(clip.id) && heard(s) && s.autoGain === false);
}

/** The Output trim, in dB, of the Spectral Attenuators a clip runs after the High-End Tamer
 *  artifact: the artifact applies its trim when you listen, on top of Match level, so it is a gain
 *  on the processed clip as it plays, not part of its render. Version one renders its own. */
export function fxTrimDb(p: Project, clip: Clip): number {
  let db = 0;
  for (const m of effectsOf(p, clip)) if (m.kind === "spectral" && m.tamer) db += m.trimDb;
  return db;
}

/** Switch auto-gain on or off for a host's effects. The caller bumps the project. */
export function withHostAutoGain(p: Project, id: string, on: boolean): Project {
  const put = <T extends { readonly autoGain?: boolean }>(x: T): T => {
    const { autoGain: _a, ...rest } = x;
    return (on ? rest : { ...rest, autoGain: false }) as T;
  };
  if (p.sets.some((s) => s.id === id)) return { ...p, sets: p.sets.map((s): ClipSet => (s.id === id ? put(s) : s)) };
  const tracks = p.tracks.map((t): Track => (t.clips.some((c) => c.id === id) || t.takes.some((c) => c.id === id) ? { ...t, clips: t.clips.map((c) => (c.id === id ? put(c) : c)), takes: t.takes.map((k) => (k.id === id ? put(k) : k)) } : t));
  return { ...p, tracks };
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
  const all = [...(clip.original ? [] : clip.effects), ...sets.filter((s) => !s.original).flatMap((s) => s.effects), ...stripFx(channelOfClip(p, clip.id))].filter((m) => !m.bypass);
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
