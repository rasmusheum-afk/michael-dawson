// Edits on the Deck (docs/spec/rooms/deck.md; draft pp. 19–22, 34–35). Each is a pure function
// from a project to an Edit: a new project, or a refusal that says why and changes nothing.
// Labels name what was done and which clip ("Move · Guitar stabs"), so History reads as a list.
import { bump, clipEnd, done, findClip, findSource, PANPLUS_NEW, refuse, replaceTrack, takeId, type Clip, type Edit, type Project, type Source, type Track } from "./model.ts";
import { samples, type Samples } from "./samples.ts";
import { clearStretch, coverWith, fitFades, headOf, minClip, MIN_CLIP_MS, putOnTop, releaseCrossfades, tailOf } from "./cover.ts";
import { inheritSets, makeSet } from "./sets.ts";

/** The manual clip-gain range (p. 20); normalize may go beyond it (p. 34). */
export const CLIP_GAIN_MIN_DB = -24;
export const CLIP_GAIN_MAX_DB = 12;
function whole(name: string, v: number): string | null {
  return Number.isSafeInteger(v) ? null : `${name} must be a whole number of samples, got ${v}.`;
}

/** A clip by id, or null. */
export function anyClip(p: Project, id: string): Clip | null {
  return findClip(p, id)?.clip ?? null;
}

function withClip(p: Project, clipId: string, change: (c: Clip, track: Track) => Clip | string): Edit {
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const next = change(found.clip, found.track);
  if (typeof next === "string") return refuse(next);
  const clips = found.track.clips.slice();
  clips[found.ci] = next;
  return done(bump(replaceTrack(p, found.ti, { ...found.track, clips })));
}

/** After one edge of a clip moved outwards: it covers what it now lies over. A neighbour it was
 *  already crossfaded with there keeps its overlap, so pulling that edge only makes the crossfade
 *  longer; one it would swallow whole is covered. */
function coverEdge(before: Project, r: Edit, clipId: string): Edit {
  if (!r.ok) return r;
  const was = findClip(before, clipId)!.clip;
  const f = findClip(r.project, clipId)!;
  const c = f.clip;
  const spare = new Set<string>();
  for (const o of f.track.clips) {
    if (o.id === c.id) continue;
    const met = o.start < clipEnd(was) && clipEnd(o) > was.start;
    const inside = o.start >= c.start && clipEnd(o) <= clipEnd(c);
    const wasInside = o.start >= was.start && clipEnd(o) <= clipEnd(was);
    if (met && (!inside || wasInside)) spare.add(o.id);
  }
  const q = coverWith(r.project, f.ti, new Set([clipId]), spare);
  return q === r.project ? r : { ...r, project: q };
}

/** The fields a new source may leave out: no family, aligned to the timeline, not yet synced. */
export type NewSource = Omit<Source, "id" | "family" | "origin" | "syncOffset" | "synced"> & Partial<Pick<Source, "family" | "origin" | "syncOffset" | "synced">>;

export function addSource(p: Project, s: NewSource): Edit {
  if (!Number.isSafeInteger(s.length) || s.length <= 0) return refuse(`${s.name} has no audio.`);
  const existing = p.pool.find((x) => x.fingerprint === s.fingerprint);
  if (existing) return done(p, existing.id); // the same file is one source, never two
  const [id, q] = takeId(p, "s");
  const full: Source = { family: null, origin: 0, syncOffset: 0, synced: false, ...s, id };
  return done(bump({ ...q, pool: [...q.pool, full] }), id);
}

/** A channel name no channel has yet: "Lead", then "Lead 2", "Lead 3". The Library names a
 *  channel's folder after it, so a channel made from a file never repeats a name. */
export function freeTrackName(p: Project, name: string): string {
  const taken = (n: string) => p.tracks.some((t) => t.name === n);
  if (!taken(name)) return name;
  for (let n = 2; ; n++) if (!taken(`${name} ${n}`)) return `${name} ${n}`;
}

export function addTrack(p: Project, name: string): Edit {
  const [id, q] = takeId(p, "t");
  const track: Track = { id, name, hue: q.tracks.length % 8, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], clips: [], family: null, panPlus: PANPLUS_NEW };
  return done(bump({ ...q, tracks: [...q.tracks, track] }), id);
}

/** Put a whole source (or a window of it) on a channel, over what lies there: `layOver` (swap.ts)
 *  is the user's way; this one adds the clip and leaves the others as they are. */
export function placeClip(p: Project, trackId: string, sourceId: string, start: number, sourceStart = 0, length?: number): Edit {
  const ti = p.tracks.findIndex((t) => t.id === trackId);
  if (ti < 0) return refuse("That channel is no longer in the project.");
  const src = findSource(p, sourceId);
  if (!src) return refuse("That audio file is not in the Library.");
  const len = length ?? src.length - sourceStart;
  for (const [n, v] of [["The start", start], ["The source start", sourceStart], ["The length", len]] as const) {
    const bad = whole(n, v);
    if (bad) return refuse(bad);
  }
  if (start < 0) return refuse("Nothing can start before zero.");
  if (sourceStart < 0 || len <= 0 || sourceStart + len > src.length) return refuse(`That part is outside ${src.name}.`);
  if (len < minClip(p)) return refuse(`A clip must be at least ${MIN_CLIP_MS} ms long.`);
  const [id, q] = takeId(p, "c");
  const clip: Clip = { id, name: src.name, source: src.id, sourceStart: samples(sourceStart), start: samples(start), length: samples(len), gain: 1, fadeIn: null, fadeOut: null, fadeInOffset: samples(0), fadeOutOffset: samples(0), anchor: null, joinNext: null, magic: null, effects: [] };
  const track = q.tracks[ti]!;
  return done(bump(replaceTrack(q, ti, { ...track, clips: [...track.clips, clip] })), id);
}

/** Move a clip in time and, optionally, to another channel. Nothing goes before zero. */
export function moveClip(p: Project, clipId: string, start: number, toTrackId?: string): Edit {
  const bad = whole("The start", start);
  if (bad) return refuse(bad);
  if (start < 0) return refuse("Nothing can start before zero.");
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const to = toTrackId === undefined ? found.ti : p.tracks.findIndex((t) => t.id === toTrackId);
  if (to < 0) return refuse("That channel is no longer in the project.");
  return moveClips(p, [clipId], start - found.clip.start, to - found.ti);
}

/** A magic crossfade is made from its recipe; its edges, fades and gain are not handles (p. 30). */
export const MAGIC_FIXED = "A magic crossfade keeps its area and has no fade or gain of its own. Undo it, or highlight another area and make it again.";

/** Move a clip's left edge; the audio stays in time (p. 20). Pulled over the clip before it, it
 *  covers that one. */
export function trimStart(p: Project, clipId: string, start: number): Edit {
  return coverEdge(p, trimStartOnly(p, clipId, start), clipId);
}

function trimStartOnly(p: Project, clipId: string, start: number): Edit {
  const bad = whole("The edge", start);
  if (bad) return refuse(bad);
  return withClip(p, clipId, (c) => {
    if (c.magic) return MAGIC_FIXED;
    const delta = start - c.start;
    const sourceStart = c.sourceStart + delta;
    if (start < 0) return "Nothing can start before zero.";
    if (sourceStart < 0) return `${c.name} has no audio before that point.`;
    if (c.length - delta < minClip(p)) return `A clip must be at least ${MIN_CLIP_MS} ms long.`;
    // A fade pulled inwards keeps its place on the timeline, so its ramp stays on the same audio.
    // A fade at the edge moves with it: trimming outwards reveals audio, never silence.
    const fadeInOffset = samples(c.fadeInOffset > 0 ? Math.max(0, c.fadeInOffset - delta) : 0);
    return fitFades({ ...c, start: samples(start), sourceStart: samples(sourceStart), length: samples(c.length - delta), fadeInOffset });
  });
}

/** Move a clip's right edge; the audio stays in time (p. 20). Pulled over the clip after it, it
 *  covers that one. */
export function trimEnd(p: Project, clipId: string, end: number): Edit {
  return coverEdge(p, trimEndOnly(p, clipId, end), clipId);
}

function trimEndOnly(p: Project, clipId: string, end: number): Edit {
  const bad = whole("The edge", end);
  if (bad) return refuse(bad);
  const found = anyClip(p, clipId);
  const src = found ? findSource(p, found.source) : null;
  return withClip(p, clipId, (c) => {
    if (c.magic) return MAGIC_FIXED;
    const length = end - c.start;
    if (length < minClip(p)) return `A clip must be at least ${MIN_CLIP_MS} ms long.`;
    if (src && c.sourceStart + length > src.length) return `${c.name} has no audio after that point.`;
    const fadeOutOffset = samples(c.fadeOutOffset > 0 ? Math.max(0, c.fadeOutOffset + length - c.length) : 0);
    return fitFades({ ...c, length: samples(length), fadeOutOffset });
  });
}

/** Cut a clip in two at a timeline sample. The pieces meet exactly, so playing them is bit-identical. */
export function cutClip(p: Project, clipId: string, at: number): Edit {
  const bad = whole("The cut", at);
  if (bad) return refuse(bad);
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const c = found.clip;
  if (c.magic) return refuse("A crossfaded clip cannot be cut apart.");
  if (at <= c.start || at >= clipEnd(c)) return refuse(`The cut must fall inside ${c.name}.`);
  if (at - c.start < minClip(p) || clipEnd(c) - at < minClip(p)) return refuse(`Both pieces must be at least ${MIN_CLIP_MS} ms long.`);
  const [id, q] = takeId(p, "c");
  // The cut edges keep the default fade; resolve finds the join and gives it none (p. 23).
  // The left piece now ends at the cut; the tie at the clip's end goes with the right piece.
  const a = headOf(c, at);
  const b = tailOf(c, at, id);
  const clips = found.track.clips.slice();
  clips.splice(found.ci, 1, a, b);
  return done(bump(inheritSets(replaceTrack(q, found.ti, { ...found.track, clips }), c.id, [id])), id);
}

/** Join two pieces cut from the same place back into one clip (the healed cut). */
export function healCut(p: Project, leftId: string, rightId: string): Edit {
  const l = findClip(p, leftId);
  const r = findClip(p, rightId);
  if (!l || !r) return refuse("That clip is no longer in the project.");
  if (l.track.id !== r.track.id) return refuse("Only pieces on one channel can be joined.");
  const a = l.clip;
  const b = r.clip;
  if (a.source !== b.source || clipEnd(a) !== b.start || a.sourceStart + a.length !== b.sourceStart || a.gain !== b.gain) {
    return refuse("These pieces do not continue each other, so they cannot be joined.");
  }
  const joined: Clip = { ...a, length: samples(a.length + b.length), fadeOut: b.fadeOut, fadeOutOffset: b.fadeOutOffset, joinNext: b.joinNext };
  const clips = l.track.clips.filter((c) => c.id !== b.id).map((c) => (c.id === a.id ? joined : c));
  return done(bump(replaceTrack(p, l.ti, { ...l.track, clips })));
}

export function setFade(p: Project, clipId: string, which: "in" | "out", length: number): Edit {
  const bad = whole("The fade", length);
  if (bad) return refuse(bad);
  if (length < 0) return refuse("A fade cannot be shorter than nothing.");
  return withClip(p, clipId, (c) => {
    if (c.magic) return MAGIC_FIXED;
    const other = (which === "in" ? c.fadeOut : c.fadeIn) ?? 0;
    if (length + other + c.fadeInOffset + c.fadeOutOffset > c.length) return `The fades would overlap: ${c.name} is only ${c.length} samples long.`;
    return which === "in" ? { ...c, fadeIn: samples(length) } : { ...c, fadeOut: samples(length) };
  });
}

/** Set a clip's gain in dB within the manual range; within 0.5 dB of 0 it snaps to 0 (p. 20). */
export function setClipGainDb(p: Project, clipId: string, db: number): Edit {
  if (!Number.isFinite(db)) return refuse("The gain must be a number of decibels.");
  if (db < CLIP_GAIN_MIN_DB || db > CLIP_GAIN_MAX_DB) return refuse(`Clip gain goes from ${CLIP_GAIN_MIN_DB} to +${CLIP_GAIN_MAX_DB} dB.`);
  const snapped = Math.abs(db) < 0.5 ? 0 : db;
  return withClip(p, clipId, (c) => (c.magic ? MAGIC_FIXED : { ...c, gain: snapped === 0 ? 1 : 10 ** (snapped / 20) }));
}

export function deleteClip(p: Project, clipId: string): Edit {
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  return done(bump(replaceTrack(p, found.ti, { ...found.track, clips: found.track.clips.filter((c) => c.id !== clipId) })));
}

export type { Samples };

/**
 * Take an area out of channels first..last (by index) and leave the gap (⌘X, p. 36). Clips the
 * area passes through are cut at its edges; pieces of an edge that would be shorter than the
 * shortest clip are trimmed away with it.
 */
export function removeArea(p: Project, first: number, last: number, from: number, to: number): Edit {
  for (const [n, v] of [["The area's start", from], ["The area's end", to]] as const) {
    const bad = whole(n, v);
    if (bad) return refuse(bad);
  }
  if (to <= from) return refuse("The area is empty.");
  let q = p;
  for (let ti = Math.max(0, first); ti <= Math.min(last, p.tracks.length - 1); ti++) q = clearStretch(q, ti, from, to);
  if (q === p) return refuse("There is no audio in the area.");
  return done(bump(q));
}

/**
 * Move (or copy, with ⌥) clips by the same amount of time and the same number of channels
 * (p. 20, Grab). Nothing goes before zero and nothing leaves the channels there are. Where they
 * land they cover what lies there; a crossfade with a clip that stays is let go, and one between
 * two clips that move together is kept (owner's notes, 2026-12-21). Returns the ids of the moved
 * clips, or of the copies, which become the selection.
 */
export function moveClips(p: Project, ids: readonly string[], dt: number, drow: number, copy = false): Edit & { readonly moved?: readonly string[] } {
  const bad = whole("The move", dt);
  if (bad) return refuse(bad);
  if (ids.length === 0 || ids.some((id) => findClip(p, id) === null)) return refuse("That clip is no longer in the project.");
  if (!copy && dt === 0 && drow === 0) return { ...done(p), moved: ids };
  // A crossfade with a clip that stays goes first, so both have a clean edge.
  if (!copy) for (const ti of new Set(ids.map((id) => findClip(p, id)!.ti))) p = releaseCrossfades(p, ti, new Set(ids));
  const found = ids.map((id) => findClip(p, id));
  for (const f of found) {
    if (f!.clip.start + dt < 0) return refuse("Nothing can start before zero.");
    if (f!.ti + drow < 0 || f!.ti + drow >= p.tracks.length) return refuse("There is no channel there.");
  }
  let q = p;
  // Only the channels a clip leaves or joins get new objects, so History can tell which changed.
  const touched = new Set(found.flatMap((f) => [f!.ti, f!.ti + drow]));
  const tracks = q.tracks.map((t, i) => (touched.has(i) ? { ...t, clips: t.clips.slice() as Clip[] } : t)) as (Track & { clips: Clip[] })[];
  const moved: string[] = [];
  let n = q.nextId;
  for (const f of found) {
    const c = f!.clip;
    const nc: Clip = { ...c, id: copy ? `c${n++}` : c.id, start: samples(c.start + dt) };
    if (!copy) tracks[f!.ti]!.clips = tracks[f!.ti]!.clips.filter((x) => x.id !== c.id);
    // Keep the clip's place in its channel when it stays there (paint order stays the same).
    if (!copy && drow === 0) {
      const at = f!.track.clips.findIndex((x) => x.id === c.id);
      tracks[f!.ti]!.clips.splice(at, 0, nc);
      moved.push(nc.id);
      continue;
    }
    tracks[f!.ti + drow]!.clips.push(nc);
    moved.push(nc.id);
  }
  q = { ...q, nextId: n, tracks };
  const top = new Set(moved);
  for (const ti of new Set(found.map((f) => f!.ti + drow))) q = coverWith(q, ti, top);
  return { ok: true, project: bump(q), moved };
}

/** Which part of a fade a drag holds: the end on the clip's edge, the end inside the clip, or the
 *  whole ramp (p. 39, "Fades in both directions"). */
export type FadePart = "outer" | "inner" | "body";

/**
 * Pull one end of a clip's fade in either direction, or slide the whole ramp. `t` is the timeline
 * sample where the held end goes (for the body: where the ramp's outer end goes). Pulled outwards
 * past the clip's edge, the outer end grows the clip by the same amount with the audio unchanged,
 * as far as the source has audio. Pulled inwards, the ramp starts later (fade-in) or ends earlier
 * (fade-out), with silence before (after) it. Fades are not on the grid.
 */
export function pullFade(p: Project, clipId: string, side: "in" | "out", part: FadePart, t: number): Edit {
  return coverEdge(p, pullFadeOnly(p, clipId, side, part, t), clipId);
}

function pullFadeOnly(p: Project, clipId: string, side: "in" | "out", part: FadePart, t: number): Edit {
  const bad = whole("The fade's end", t);
  if (bad) return refuse(bad);
  const found = anyClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const src = findSource(p, found.source);
  return withClip(p, clipId, (c) => {
    if (c.magic) return MAGIC_FIXED;
    const end = c.start + c.length;
    const lenIn = c.fadeIn ?? 0;
    const lenOut = c.fadeOut ?? 0;
    if (side === "in") {
      const rs = c.start + c.fadeInOffset;
      const re = rs + lenIn;
      const limit = end - c.fadeOutOffset - lenOut; // where the fade-out's ramp starts
      if (part === "outer") {
        if (t < c.start) {
          if (t < 0) return "Nothing can start before zero.";
          const d = c.start - t;
          if (d > c.sourceStart) return `${c.name} has no audio before that point.`;
          return { ...c, start: samples(t), sourceStart: samples(c.sourceStart - d), length: samples(c.length + d), fadeInOffset: samples(0), fadeIn: samples(re - t) };
        }
        // Past the inner end it carries the inner end along (a ramp of nothing), up to the fade-out.
        const at = Math.min(t, limit);
        return { ...c, fadeInOffset: samples(at - c.start), fadeIn: samples(Math.max(0, re - at)) };
      }
      if (part === "inner") return { ...c, fadeIn: samples(Math.max(rs, Math.min(t, limit)) - rs) };
      const at = Math.max(c.start, Math.min(t, limit - lenIn));
      return { ...c, fadeInOffset: samples(at - c.start), fadeIn: samples(lenIn) };
    }
    const re = end - c.fadeOutOffset;
    const rs = re - lenOut;
    const limit = c.start + c.fadeInOffset + lenIn; // where the fade-in's ramp ends
    if (part === "outer") {
      if (t > end) {
        const d = t - end;
        if (src && c.sourceStart + c.length + d > src.length) return `${c.name} has no audio after that point.`;
        return { ...c, length: samples(c.length + d), fadeOutOffset: samples(0), fadeOut: samples(t - rs) };
      }
      const at = Math.max(t, limit);
      return { ...c, fadeOutOffset: samples(end - at), fadeOut: samples(Math.max(0, at - rs)) };
    }
    if (part === "inner") return { ...c, fadeOut: samples(re - Math.max(limit, Math.min(t, re))) };
    const at = Math.min(end, Math.max(t, limit + lenOut));
    return { ...c, fadeOutOffset: samples(end - at), fadeOut: samples(lenOut) };
  });
}

/**
 * ⌘G on a highlighted area (p. 34, sets of sections): every clip the area touches is cut at the
 * area's edges, exactly as a cut does, so the pieces are joins and play bit-for-bit as before. The
 * pieces inside become a new set in the first free tier (or in `tier` above 1).
 */
export function setFromArea(p: Project, first: number, last: number, from: number, to: number, tier: number): Edit & { readonly tier?: number } {
  const cut = cutArea(p, first, last, from, to);
  if (!cut.ok) return cut;
  if (cut.ids.length < 2) return refuse("A set needs two or more pieces; this area touches only one clip. Highlight more, or across channels.");
  return makeSet(cut.project, cut.ids, tier);
}

/** What FX on a highlighted area work on (owner's notes, 2026-12-09): the clips are cut at the
 *  area's edges; one piece is its own host, several become a set. One step. */
export function fxHostFromArea(p: Project, first: number, last: number, from: number, to: number, tier: number): Edit & { readonly tier?: number } {
  const cut = cutArea(p, first, last, from, to);
  if (!cut.ok) return cut;
  const q = cut.project;
  if (cut.ids.length === 0) return refuse("The area holds no audio to process.");
  // One clip exactly covered needs no cut: the caller opens its FX without an undo step.
  if (cut.ids.length === 1) return q === p ? refuse(`NOCUT:${cut.ids[0]!}`) : done(bump(q), cut.ids[0]!);
  return makeSet(q, cut.ids, tier);
}

/** Cut every clip an area touches at its edges; the ids of the pieces inside. */
function cutArea(p: Project, first: number, last: number, from: number, to: number): { ok: true; project: Project; ids: string[] } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (to <= from) return no("The area is empty.");
  let q = p;
  const inner: string[] = [];
  for (let ti = Math.max(0, first); ti <= Math.min(last, q.tracks.length - 1); ti++) {
    for (const c of [...q.tracks[ti]!.clips]) {
      const end = clipEnd(c);
      if (end <= from || c.start >= to) continue;
      let id = c.id;
      if (c.start < from) {
        const r = cutClip(q, id, from);
        if (!r.ok) return no(`${c.name} cannot be cut at the area's start: ${r.reason}`);
        q = r.project;
        id = r.id!;
      }
      if (end > to) {
        const r = cutClip(q, id, to);
        if (!r.ok) return no(`${c.name} cannot be cut at the area's end: ${r.reason}`);
        q = r.project;
      }
      inner.push(id);
    }
  }
  return { ok: true, project: q, ids: inner };
}

/** Set (or clear, with null) the clip's anchor, the hit Snap places on the grid (p. 25). */
export function setAnchor(p: Project, clipId: string, anchor: number | null): Edit {
  if (anchor !== null) {
    const bad = whole("The anchor", anchor);
    if (bad) return refuse(bad);
  }
  return withClip(p, clipId, (c) => {
    if (anchor !== null && (anchor < c.sourceStart || anchor >= c.sourceStart + c.length)) return `The anchor must be inside ${c.name}.`;
    return { ...c, anchor: anchor === null ? null : samples(anchor) };
  });
}

/** Split (owner's notes, 2026-12-09; ⌘E): an area cuts every clip it touches at its two edges;
 *  otherwise each given clip that the playhead is inside is cut there. One step; the pieces meet
 *  exactly, so the song plays as before. Returns the pieces to select. */
export function splitClips(p: Project, ids: readonly string[], at: number, area?: { first: number; last: number; from: number; to: number } | null): Edit & { readonly ids?: readonly string[] } {
  if (area) {
    const cut = cutArea(p, area.first, area.last, area.from, area.to);
    if (!cut.ok) return refuse(cut.reason);
    if (cut.project === p) return refuse("The area's edges fall on no clip, so there is nothing to split.");
    return { ...done(bump(cut.project)), ids: cut.ids };
  }
  let q = p;
  const made: string[] = [];
  for (const id of ids) {
    const f = findClip(q, id);
    if (!f || at <= f.clip.start || at >= clipEnd(f.clip)) continue;
    const r = cutClip(q, id, at);
    if (!r.ok) return r;
    q = r.project;
    made.push(id, r.id!);
  }
  if (q === p) return refuse("The playhead is not inside the selected clips. Place it where the cut goes, or highlight an area.");
  return { ...done(bump(q)), ids: made };
}

/** Merge (⌘J): the selected clips on one channel become one clip. They must be pieces of one
 *  recording still lined up as it was played (a gap between them is filled from it), with the
 *  same gain, no effects of their own and no magic crossfade between them. */
export function mergeClips(p: Project, ids: readonly string[]): Edit {
  const found = ids.map((id) => findClip(p, id)).filter((f) => f !== null);
  if (found.length < 2) return refuse("Select two or more clips on one channel to merge: ⇧-click adds a clip.");
  const ti = found[0]!.ti;
  if (found.some((f) => f.ti !== ti)) return refuse("Only clips on one channel can be merged into one.");
  const cs = found.map((f) => f.clip).sort((a, b) => a.start - b.start);
  const a = cs[0]!;
  const z = cs[cs.length - 1]!;
  for (const c of cs) {
    if (c.magic) return refuse("A magic crossfade cannot be merged; undo it first.");
    if (c.effects.length > 0) return refuse(`${c.name} has effects of its own: merge before adding effects, or put them on a set.`);
    if (c.source !== a.source) return refuse(`${a.name} and ${c.name} come from different recordings, so they cannot become one clip. Make them a set (⌘G) to move them as one.`);
    if (c.start - c.sourceStart !== a.start - a.sourceStart) return refuse(`${c.name} has been moved against ${a.name}, so the recording no longer runs straight through them. Snap or move it back first.`);
    if (c.gain !== a.gain) return refuse(`${a.name} and ${c.name} have different clip gains. Set them the same first (L sets them by loudness).`);
  }
  const t = p.tracks[ti]!;
  // What lies between them on the channel is replaced by the recording itself.
  const between = t.clips.filter((c) => !cs.includes(c) && c.start < clipEnd(z) && clipEnd(c) > a.start);
  if (between.length > 0) return refuse(`${between[0]!.name} lies between them. Move it first, or select it too.`);
  const end = Math.max(...cs.map(clipEnd));
  const last = cs.reduce((m, c) => (clipEnd(c) >= clipEnd(m) ? c : m), a);
  const one: Clip = fitFades({ ...a, length: samples(end - a.start), fadeOut: last.fadeOut, fadeOutOffset: last.fadeOutOffset, joinNext: last.joinNext });
  const gone = new Set(cs.slice(1).map((c) => c.id));
  const clips = t.clips.filter((c) => !gone.has(c.id)).map((c) => (c.id === a.id ? one : c));
  const q = { ...replaceTrack(p, ti, { ...t, clips }), sets: p.sets.map((s) => ({ ...s, ids: s.ids.filter((id) => !gone.has(id)) })).filter((s) => s.ids.length > 0) };
  return done(bump(q), a.id);
}

/** The area grabber (Clip Desk demo; owner's notes, 2026-12-09): the highlighted stretch is cut
 *  out at its edges and moved (or copied, with ⌥) by `dt` samples and `drow` channels, as one
 *  step. The clips outside it stay where they are. */
export function moveArea(p: Project, area: { first: number; last: number; from: number; to: number }, dt: number, drow: number, copy = false): Edit & { readonly moved?: readonly string[] } {
  const cut = cutArea(p, area.first, area.last, area.from, area.to);
  if (!cut.ok) return refuse(cut.reason);
  if (cut.ids.length === 0) return refuse("There is no audio in the highlighted area to move.");
  return moveClips(cut.project, cut.ids, dt, drow, copy);
}

/**
 * The crossfade between two clips that meet or overlap on one channel runs from `from` to `to`:
 * the second clip starts at `from` and the first ends at `to`, and the overlap plays as a
 * crossfade (resolve, rule 4). Either edge moves on its own, in both directions, and the two at
 * one place put the clips edge to edge there (owner's notes, 2026-12-21). An edge stops where the
 * clip's file has no more audio, and leaves each clip its shortest length. One step.
 */
export function crossfadeBetween(p: Project, leftId: string, rightId: string, from: number, to: number): Edit & { readonly from?: number; readonly to?: number } {
  const bad = whole("The crossfade's start", from) ?? whole("The crossfade's end", to);
  if (bad) return refuse(bad);
  if (to < from) return refuse("A crossfade cannot be shorter than nothing.");
  const l = findClip(p, leftId);
  const r = findClip(p, rightId);
  if (!l || !r) return refuse("That clip is no longer in the project.");
  if (l.ti !== r.ti) return refuse("Only clips on one channel can be crossfaded.");
  if (l.clip.magic || r.clip.magic) return refuse(MAGIC_FIXED);
  if (clipEnd(l.clip) < r.clip.start) return refuse(`${l.clip.name} and ${r.clip.name} do not meet. Snap one to the other first ([ or ]).`);
  const least = minClip(p);
  const ls = findSource(p, l.clip.source);
  const endMost = Math.min(ls ? l.clip.start - l.clip.sourceStart + ls.length : clipEnd(l.clip), clipEnd(r.clip) - least);
  const startLeast = Math.max(r.clip.start - r.clip.sourceStart, l.clip.start + least, 0);
  const b = Math.max(startLeast, Math.min(to, endMost));
  const a = Math.min(b, Math.max(startLeast, Math.min(from, endMost)));
  if (b < l.clip.start + least || a > clipEnd(r.clip) - least) return refuse(`A clip must be at least ${MIN_CLIP_MS} ms long.`);
  // The overlap is the crossfade: the user fades at the seam give way to it.
  const left: Clip = headOf(l.clip, b);
  const right: Clip = tailOf(r.clip, a, r.clip.id);
  const clips = l.track.clips.map((c) => (c.id === leftId ? left : c.id === rightId ? right : c));
  const q = replaceTrack(p, l.ti, { ...l.track, clips });
  return { ...done(bump(a === b ? putOnTop(q, l.ti, new Set([rightId])) : q)), from: a, to: b };
}

/** A crossfade of `2 × half` samples around the middle of two clips' seam (X, and the first pull
 *  on a seam): as long as the recordings on both sides allow. `half` 0 puts them edge to edge. */
export function setCrossfade(p: Project, leftId: string, rightId: string, half: number): Edit & { readonly half?: number } {
  const bad = whole("The crossfade", half);
  if (bad) return refuse(bad);
  if (half < 0) return refuse("A crossfade cannot be shorter than nothing.");
  const l = findClip(p, leftId);
  const r = findClip(p, rightId);
  if (!l || !r) return refuse("That clip is no longer in the project.");
  const mid = Math.round((clipEnd(l.clip) + r.clip.start) / 2);
  // Never longer than the spare recording on either side allows (the demo stops there too).
  const ls = findSource(p, l.clip.source);
  const roomL = ls ? ls.length - (l.clip.sourceStart + (mid - l.clip.start)) : half;
  const roomR = r.clip.sourceStart - (r.clip.start - mid);
  half = Math.max(0, Math.min(half, roomL, roomR, mid - l.clip.start - minClip(p), clipEnd(r.clip) - mid - minClip(p)));
  const e = crossfadeBetween(p, leftId, rightId, mid - half, mid + half);
  return e.ok ? { ok: true, project: e.project, half } : e;
}

/** Snap a clip to its neighbour (owner's notes, 2026-12-21: "snap a clip to the previous clip, or
 *  the next clip, so they meet up"): the clips move together, by the same amount, until the first
 *  of them starts where the clip before it ends (`dir` −1), or the last ends where the clip after
 *  it starts (1). A clip that lies partly over its neighbour moves off it. */
export function snapToNeighbour(p: Project, ids: readonly string[], dir: -1 | 1): Edit & { readonly moved?: readonly string[] } {
  const found = ids.map((id) => findClip(p, id)).filter((f) => f !== null);
  if (found.length === 0) return refuse("Select a clip first: click it.");
  if (found.some((f) => f.ti !== found[0]!.ti)) return refuse("Select clips on one channel: each channel has its own neighbours.");
  const edge = dir < 0 ? found.reduce((m, f) => (f.clip.start < m.start ? f.clip : m), found[0]!.clip) : found.reduce((m, f) => (clipEnd(f.clip) > clipEnd(m) ? f.clip : m), found[0]!.clip);
  const others = found[0]!.track.clips.filter((c) => !ids.includes(c.id) && (dir < 0 ? c.start < edge.start : clipEnd(c) > clipEnd(edge)));
  if (others.length === 0) return refuse(`There is no clip ${dir < 0 ? "before" : "after"} ${edge.name} on this channel.`);
  const by = dir < 0 ? Math.max(...others.map(clipEnd)) - edge.start : Math.min(...others.map((c) => c.start as number)) - clipEnd(edge);
  if (by === 0) return refuse(`${edge.name} already meets the clip ${dir < 0 ? "before" : "after"} it.`);
  return moveClips(p, ids, by, 0);
}
