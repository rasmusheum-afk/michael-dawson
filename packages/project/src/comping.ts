// Takes and comping (draft pp. 30–31; docs/spec/rooms/deck.md). A take put into a channel is a
// clip in every respect the user sees, but it lives in the channel's takes and overrides the
// clips beneath it when the channel is resolved, so what it covers is untouched and Original back
// is always possible. A channel's family names its alternative takes: every source of the pool in
// that family is one of them, in pool order, after Original.
import { bump, clipEnd, done, findSource, refuse, replaceTrack, takeId, type Edit, type Project, type Source, type Take, type Track } from "./model.ts";
import { samples } from "./samples.ts";

export function findTake(p: Project, takeIdToFind: string): { track: Track; take: Take; ti: number; ki: number } | null {
  for (let ti = 0; ti < p.tracks.length; ti++) {
    const track = p.tracks[ti]!;
    const ki = track.takes.findIndex((k) => k.id === takeIdToFind);
    if (ki >= 0) return { track, take: track.takes[ki]!, ti, ki };
  }
  return null;
}

/** An entry of a channel's take cycle. A take borrowed from another channel's folder (⌥↑ ↓) names
 *  that channel, and `at` is where its first sample sits when it is that channel's original (where
 *  that channel plays it), not its own synced place. */
export type TakeEntry = { readonly kind: "original"; readonly name: string } | { readonly kind: "take"; readonly name: string; readonly source: string; readonly channel?: string; readonly at?: number };

/** Original, then each take of the channel's family; null when the channel has no family. A
 *  channel with no clips reads Empty for its first entry (p. 30). */
export function takeEntries(p: Project, ti: number): TakeEntry[] | null {
  const t = p.tracks[ti];
  if (!t || t.family === null) return null;
  const takes = p.pool.filter((s) => s.family === t.family).map((s): TakeEntry => ({ kind: "take", name: s.name, source: s.id }));
  return [{ kind: "original", name: t.clips.length > 0 ? "Original" : "Empty" }, ...takes];
}

/** What a strip plays now: null for the original, the source of the one take covering all of
 *  it, or undefined for a mix of takes (p. 30). */
function sourceAt(t: Track, from: number, to: number): string | null | undefined {
  const cover = t.takes.filter((k) => k.start < to && clipEnd(k) > from).sort((a, b) => a.start - b.start);
  if (cover.length === 0) return null;
  const src = cover[0]!.source;
  let at = from;
  for (const k of cover) {
    if (k.source !== src || k.start > at) return undefined;
    at = Math.max(at, clipEnd(k));
  }
  return at < to ? undefined : src;
}

/** Which entry a strip plays now: 0 for Original, the entry of the one take covering all of it,
 *  or −1 for a mix of takes (p. 30). */
export function takeAt(p: Project, ti: number, from: number, to: number): number {
  const t = p.tracks[ti];
  const entries = takeEntries(p, ti);
  if (!t || !entries) return 0;
  const src = sourceAt(t, from, to);
  if (src === null) return 0;
  if (src === undefined) return -1;
  return entries.findIndex((e) => e.kind === "take" && e.source === src);
}

/**
 * The audio in the other channels' folders that covers all of a strip (owner's notes,
 * 2026-12-10: an option to take audio from other channels; ⌥↑ ↓): channel by channel, the clip
 * each plays across the whole strip, where it plays it, then each of its takes at its own synced
 * place. A file that is already in this channel's cycle is not listed twice.
 */
export function otherTakes(p: Project, ti: number, from: number, to: number): TakeEntry[] {
  const own = p.tracks[ti];
  if (!own) return [];
  const seen = new Set<string>([...own.clips.map((c) => c.source), ...(own.family === null ? [] : p.pool.filter((s) => s.family === own.family).map((s) => s.id))]);
  const out: TakeEntry[] = [];
  p.tracks.forEach((t, i) => {
    if (i === ti) return;
    const c = t.clips.find((x) => !x.magic && x.start <= from && clipEnd(x) >= to);
    const cs = c ? findSource(p, c.source) : null;
    if (c && cs && !seen.has(cs.id)) {
      seen.add(cs.id);
      out.push({ kind: "take", name: `${t.name} · ${cs.name}`, source: cs.id, channel: t.name, at: c.start - c.sourceStart });
    }
    if (t.family === null) return;
    for (const s of p.pool) {
      if (s.family !== t.family || seen.has(s.id)) continue;
      const zero = s.origin - s.syncOffset;
      if (zero > from || zero + s.length < to) continue;
      seen.add(s.id);
      out.push({ kind: "take", name: `${t.name} · ${s.name}`, source: s.id, channel: t.name });
    }
  });
  return out;
}

/** Cut every take of a channel at a strip's edges and drop what lies inside, so a take reaching
 *  beyond the strip is kept outside it (p. 30). Cut edges get the default fade. */
export function cutTakes(p: Project, ti: number, from: number, to: number, keep?: string): Project {
  if (!p.tracks[ti]) return p;
  let q = p;
  const out: Take[] = [];
  for (const k of q.tracks[ti]!.takes) {
    const end = clipEnd(k);
    if (k.id === keep || end <= from || k.start >= to) {
      out.push(k);
      continue;
    }
    if (k.start < from) out.push(fit({ ...k, length: samples(from - k.start), fadeOut: null, fadeOutOffset: samples(0) }));
    if (end > to) {
      const [id, r] = takeId(q, "k");
      q = r;
      const d = to - k.start;
      out.push(fit({ ...k, id, start: samples(to), sourceStart: samples(k.sourceStart + d), length: samples(end - to), fadeIn: null, fadeInOffset: samples(0) }));
    }
  }
  return replaceTrack(q, ti, { ...q.tracks[ti]!, takes: out });
}

/** Keep a take's offsets and fades inside it after a cut. */
function fit(k: Take): Take {
  const offIn = Math.min(k.fadeInOffset, k.length);
  const offOut = Math.min(k.fadeOutOffset, k.length - offIn);
  const room = k.length - offIn - offOut;
  const fi = k.fadeIn === null ? null : Math.min(k.fadeIn, room);
  const fo = k.fadeOut === null ? null : Math.min(k.fadeOut, room - (fi ?? 0));
  return { ...k, fadeInOffset: samples(offIn), fadeOutOffset: samples(offOut), fadeIn: fi === null ? null : samples(fi), fadeOut: fo === null ? null : samples(fo) };
}

/** Where a source's audio for timeline sample t is: its window, lined up by the family's sync. */
export function windowAt(s: Source, t: number, win = 0): number {
  return t - s.origin + s.syncOffset + win;
}

/**
 * Put a take of the family in for exactly a strip: takes already in the strip are cut out first,
 * and the take's source window is the strip's start plus the take's own sync offset (p. 31). Where
 * the take has no audio for part of the strip, it goes in for the part it has.
 */
export function putTake(p: Project, ti: number, from: number, to: number, sourceId: string, fence?: { from: number; to: number }, at?: number): Edit {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from) return refuse("Highlight a stretch on one channel, or select a clip, first.");
  if (!p.tracks[ti]) return refuse("That channel is no longer in the project.");
  const s = findSource(p, sourceId);
  if (!s) return refuse("That take is no longer in the Audio Library.");
  // `at`: where the source's first sample sits this time, when it is not the source's own synced
  // place (an FX render whose audio the Library already held from a render elsewhere).
  const zero = at ?? s.origin - s.syncOffset;
  const a = Math.max(from, zero);
  const b = Math.min(to, zero + s.length);
  if (b <= a) return refuse(`${s.name} has no audio for that stretch.`);
  let q = cutTakes(p, ti, from, to);
  const [id, r] = takeId(q, "k");
  q = r;
  const take: Take = {
    id,
    name: s.name,
    source: s.id,
    sourceStart: samples(at === undefined ? windowAt(s, a) : a - at),
    start: samples(a),
    length: samples(b - a),
    gain: 1,
    fadeIn: null,
    fadeOut: null,
    fadeInOffset: samples(0),
    fadeOutOffset: samples(0),
    anchor: null,
    joinNext: null,
    magic: null,
    effects: [],
    fence: { from: samples(fence?.from ?? from), to: samples(fence?.to ?? to) },
    win: 0,
  };
  const t = q.tracks[ti]!;
  return done(bump(replaceTrack(q, ti, { ...t, takes: [...t.takes, take] })), id);
}

/** Remove the takes inside a strip: what was beneath plays again (p. 31). */
export function originalFor(p: Project, ti: number, from: number, to: number): Edit {
  const t = p.tracks[ti];
  if (!t) return refuse("That channel is no longer in the project.");
  if (!t.takes.some((k) => k.start < to && clipEnd(k) > from)) return refuse(`${t.name} already plays the original there.`);
  return done(bump(cutTakes(p, ti, from, to)));
}

/**
 * Try the next (dir 1) or previous (dir −1) entry for a strip, as one action (p. 31): Original,
 * then each take of the family, wrapping around; from a mix of takes ↓ goes to the first take
 * and ↑ to Original. With `wide` (⌥↑ ↓; owner's notes, 2026-12-10) the audio in the other
 * channels' folders follows the channel's own takes. Returns the edit with the label its undo
 * step carries.
 */
export function stepTake(p: Project, ti: number, from: number, to: number, dir: 1 | -1, wide = false): { edit: Edit; label: string; entry: TakeEntry | null } {
  const t = p.tracks[ti];
  if (!t) return { edit: refuse("That channel is no longer in the project."), label: "", entry: null };
  // Only the takes that cover the whole strip take part (owner's notes, 2026-12-10): a take that
  // has no audio for some of it is left out of the cycle there.
  const own = takeEntries(p, ti);
  const all = wide ? [...(own ?? [{ kind: "original", name: t.clips.length > 0 ? "Original" : "Empty" } as const]), ...otherTakes(p, ti, from, to)] : own;
  const covers = (e: TakeEntry) => {
    if (e.kind === "original") return true;
    const s = findSource(p, e.source);
    const zero = e.at ?? (s ? s.origin - s.syncOffset : 0);
    return !!s && zero <= from && zero + s.length >= to;
  };
  const entries = all ? all.filter(covers) : null;
  if (!entries || entries.length < 2) {
    const why = wide ? `Neither ${t.name}'s folder nor another channel's has audio for all of this stretch.` : `${t.name} has no other takes for this stretch. Recording over it with ⇧R, or rendering an effect on it with F, makes one; ⌥↑ ↓ tries the other channels' folders.`;
    return { edit: refuse(why), label: "", entry: null };
  }
  const src = sourceAt(t, from, to);
  const cur = src === undefined ? -1 : src === null ? 0 : entries.findIndex((e) => e.kind === "take" && e.source === src);
  const idx = cur < 0 ? (dir > 0 ? 1 : 0) : (cur + dir + entries.length) % entries.length;
  const e = entries[idx]!;
  if (e.kind === "original") {
    const edit = t.takes.some((k) => k.start < to && clipEnd(k) > from) ? done(bump(cutTakes(p, ti, from, to))) : refuse(`${t.name} already plays the original there.`);
    return { edit, label: "Back to the original", entry: e };
  }
  return { edit: putTake(p, ti, from, to, e.source, undefined, e.at), label: `Take: ${e.name}`, entry: e };
}

/** Delete a take: the original is back underneath (p. 31). */
export function removeTake(p: Project, id: string): Edit {
  const f = findTake(p, id);
  if (!f) return refuse("That take is no longer in the channel.");
  return done(bump(replaceTrack(p, f.ti, { ...f.track, takes: f.track.takes.filter((k) => k.id !== id) })));
}

/** Original back: remove every take inside this take's fence (p. 31). */
export function originalBack(p: Project, id: string): Edit {
  const f = findTake(p, id);
  if (!f) return refuse("That take is no longer in the channel.");
  return done(bump(cutTakes(p, f.ti, f.take.fence.from, f.take.fence.to)));
}

/** Change a take in place and keep it on top: it pushes the other takes out of the way where it
 *  grew and uncovers them where it shrank (p. 31, coverSwaps). */
export function changeTake(p: Project, id: string, change: (k: Take) => Take | string): Edit {
  const f = findTake(p, id);
  if (!f) return refuse("That take is no longer in the channel.");
  const next = change(f.take);
  if (typeof next === "string") return refuse(next);
  const same = (Object.keys(next) as (keyof Take)[]).every((key) => next[key] === f.take[key]);
  if (same) return done(p); // nothing changed: no step
  let q = replaceTrack(p, f.ti, { ...f.track, takes: f.track.takes.filter((k) => k.id !== id) });
  q = cutTakes(q, f.ti, next.start, clipEnd(next));
  const t = q.tracks[f.ti]!;
  return done(bump(replaceTrack(q, f.ti, { ...t, takes: [...t.takes, fit(next)] })));
}

/** Drag a take's audio, not the take: the manual fine-tuning for sync (p. 31). `d` samples later. */
export function slipTake(p: Project, id: string, d: number): Edit {
  if (!Number.isSafeInteger(d)) return refuse(`The slip must be a whole number of samples, got ${d}.`);
  const f = findTake(p, id);
  const s = f ? findSource(p, f.take.source) : null;
  return changeTake(p, id, (k) => {
    const sourceStart = k.sourceStart - d;
    if (sourceStart < 0) return `${k.name} has no audio before that point.`;
    if (s && sourceStart + k.length > s.length) return `${k.name} has no audio after that point.`;
    return { ...k, sourceStart: samples(sourceStart), win: k.win - d };
  });
}

/** Sync a take's source (p. 27, step 8): its audio sits `d` samples later wherever it is used.
 *  The source's sync offset changes, so the take lines up the next time it is put in, and every
 *  take already put in from it slides its audio with it; it is marked synced. */
export function syncSource(p: Project, sourceId: string, d: number): Edit {
  if (!Number.isSafeInteger(d)) return refuse(`The shift must be a whole number of samples, got ${d}.`);
  const s = findSource(p, sourceId);
  if (!s) return refuse("That take is no longer in the Audio Library.");
  for (const t of p.tracks) {
    for (const k of t.takes) {
      if (k.source !== s.id) continue;
      if (k.sourceStart - d < 0) return refuse(`${k.name} has no audio before that point.`);
      if (k.sourceStart - d + k.length > s.length) return refuse(`${k.name} has no audio after that point.`);
    }
  }
  const pool = p.pool.map((x) => (x.id === s.id ? { ...x, syncOffset: x.syncOffset - d, synced: true } : x));
  const tracks = p.tracks.map((t) => (t.takes.some((k) => k.source === s.id) ? { ...t, takes: t.takes.map((k) => (k.source === s.id ? { ...k, sourceStart: samples(k.sourceStart - d) } : k)) } : t));
  return done(bump({ ...p, pool, tracks }));
}

/** An imported file becomes one of a channel's takes (owner, Phase 4 notes): the channel's
 *  family (named after the channel when it has none yet) gains the source, which is not placed;
 *  ↑ ↓ on a strip tries it. An imported source lines up with the timeline at sample 0. */
export function joinFamily(p: Project, ti: number, sourceId: string): Edit {
  const t = p.tracks[ti];
  if (!t) return refuse("That channel is no longer in the project.");
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the Audio Library.");
  const family = t.family ?? t.id;
  if (s.family === family) return refuse(`${s.name} is already one of ${t.name}'s takes.`);
  if (t.clips.some((c) => c.source === s.id)) return refuse(`${s.name} already plays on ${t.name} as its original.`);
  if (s.family !== null) {
    const owner = p.tracks.find((x) => x.family === s.family);
    return refuse(`${s.name} is already a take of ${owner?.name ?? "another channel"}.`);
  }
  const q = replaceTrack(p, ti, { ...t, family });
  // The take lines up with the channel's original: its first sample where the original's is
  // (imports start on bar 1, after the pre-roll; owner's notes, 2026-12-09). A file already synced
  // in the Library keeps its place (owner's notes, 2026-12-10: synced once, it is aligned whenever
  // it is used as a take).
  const c = t.clips[0];
  const origin = s.synced ? s.origin : c ? c.start - c.sourceStart : s.origin;
  return done(bump({ ...q, pool: q.pool.map((x) => (x.id === s.id ? { ...x, family, origin } : x)) }), s.id);
}

/** A take leaves its channel's folder (owner's notes, 2026-12-10): it is no longer tried with
 *  ↑ ↓ there. Where it was already put in, it keeps playing. */
export function leaveFamily(p: Project, sourceId: string): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  if (s.family === null) return refuse(`${s.name} is not in a channel's folder.`);
  return done(bump({ ...p, pool: p.pool.map((x) => (x.id === s.id ? { ...x, family: null } : x)) }), s.id);
}

/** A file moves into a channel's folder as one of its takes, out of another channel's folder
 *  first when it was in one: one step. */
export function moveToFamily(p: Project, ti: number, sourceId: string): Edit {
  const t = p.tracks[ti];
  const s = findSource(p, sourceId);
  if (!t) return refuse("That channel is no longer in the project.");
  if (!s) return refuse("That file is no longer in the project.");
  if (s.family !== null && s.family === t.family) return refuse(`${s.name} is already one of ${t.name}'s takes.`);
  if (t.clips.some((c) => c.source === s.id)) return refuse(`${s.name} already plays on ${t.name} as its original.`);
  const out = s.family === null ? done(p) : leaveFamily(p, s.id);
  return out.ok ? joinFamily(out.project, ti, s.id) : out;
}
