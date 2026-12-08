// Normalize (draft p. 34; docs/spec/rooms/deck.md): sets how loud a unit is by changing clip gain
// only, so it is one undo step, shows in the gain pill and can be switched off in History. L
// reaches −23 LUFS, ⇧L −3 dBFS peak, ⌥ every channel at once. The measuring is the engine's;
// this file decides the units and applies the change.
import { anyClip } from "./edits.ts";
import { dbToGain } from "./desk.ts";
import { bump, clipEnd, done, refuse, type Clip, type Edit, type Project } from "./model.ts";
import { selectionSet } from "./sets.ts";

export const NORMALIZE_LUFS = -23;
export const NORMALIZE_PEAK_DB = -3;
export const NORMALIZE_LIMIT_DB = 40;
export const NORMALIZE_ALREADY_DB = 0.05;
export const NORMALIZE_SILENT_DB = -80;

/** A unit: clips and takes measured together and changed by the same factor. */
export interface NormalizeUnit {
  readonly name: string;
  readonly ids: readonly string[];
  readonly from: number;
  readonly to: number;
}

export interface NormalizeSelection {
  readonly selectedClips: readonly string[];
  readonly selectedTrack: string | null;
  readonly area: { readonly from: number; readonly to: number; readonly first: number; readonly last: number } | null;
  readonly tier: number;
}

function unit(p: Project, name: string, ids: readonly string[]): NormalizeUnit | null {
  const clips = ids.map((id) => anyClip(p, id)).filter((c): c is Clip => c !== null);
  if (clips.length === 0) return null;
  return { name, ids: clips.map((c) => c.id), from: Math.min(...clips.map((c) => c.start)), to: Math.max(...clips.map((c) => clipEnd(c))) };
}

/** The units (p. 34): ⌥ each channel whole; a set one unit; selected clips or a take each their
 *  own; an area each clip it touches, whole; otherwise the selected channel as one unit. */
export function normalizeUnits(p: Project, sel: NormalizeSelection, everyChannel: boolean): NormalizeUnit[] | string {
  const whole = (ti: number) => unit(p, p.tracks[ti]!.name, [...p.tracks[ti]!.clips, ...p.tracks[ti]!.takes].map((c) => c.id));
  const out: (NormalizeUnit | null)[] = [];
  if (everyChannel) {
    p.tracks.forEach((_, ti) => out.push(whole(ti)));
  } else if (sel.selectedClips.length > 0) {
    const set = selectionSet(p, sel.selectedClips, sel.tier);
    if (set) out.push(unit(p, set.name, set.ids));
    else for (const id of sel.selectedClips) out.push(unit(p, anyClip(p, id)?.name ?? "clip", [id]));
  } else if (sel.area) {
    const a = sel.area;
    for (let ti = Math.max(0, a.first); ti <= Math.min(a.last, p.tracks.length - 1); ti++) {
      for (const c of [...p.tracks[ti]!.clips, ...p.tracks[ti]!.takes]) if (c.start < a.to && clipEnd(c) > a.from) out.push(unit(p, c.name, [c.id]));
    }
  } else {
    const ti = p.tracks.findIndex((t) => t.id === sel.selectedTrack);
    if (ti < 0) return "Select a clip, highlight an area or click a channel's name first.";
    out.push(whole(ti));
  }
  const units = out.filter((u): u is NormalizeUnit => u !== null);
  return units.length ? units : "There is no audio there to normalize.";
}

/** The change for a measurement: target minus measured, within ±40 dB; null when silent. */
export function normalizeChange(measuredDb: number, targetDb: number): number | null {
  if (!(measuredDb > NORMALIZE_SILENT_DB)) return null;
  const d = targetDb - measuredDb;
  return Math.max(-NORMALIZE_LIMIT_DB, Math.min(NORMALIZE_LIMIT_DB, d));
}

/** Multiply every member's gain by 10^(change/20), one step for all units. Changes under 0.05 dB
 *  are left out; when none is left the step is refused as "Already there". */
export function applyNormalize(p: Project, changes: readonly { readonly ids: readonly string[]; readonly changeDb: number }[]): Edit {
  const factor = new Map<string, number>();
  for (const c of changes) if (Math.abs(c.changeDb) >= NORMALIZE_ALREADY_DB) for (const id of c.ids) factor.set(id, dbToGain(c.changeDb));
  if (factor.size === 0) return refuse("Already there.");
  const f = <T extends Clip>(c: T): T => (factor.has(c.id) ? { ...c, gain: c.gain * factor.get(c.id)! } : c);
  return done(bump({ ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map(f), takes: t.takes.map(f) })) }));
}
