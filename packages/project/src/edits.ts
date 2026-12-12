// Edits on the Deck (docs/spec/rooms/deck.md; draft pp. 19–22, 34–35). Each is a pure function
// from a project to an Edit: a new project, or a refusal that says why and changes nothing.
// Labels name what was done and which clip ("Move · Guitar stabs"), so History reads as a list.
import { bump, clipEnd, done, findClip, findSource, PANPLUS_DEFAULT, refuse, replaceTrack, takeId, type Clip, type Edit, type Project, type Source, type Track } from "./model.ts";
import { samples, type Samples } from "./samples.ts";
import { changeTake, cutTakes, findTake } from "./comping.ts";
import { inheritSets, makeSet } from "./sets.ts";

/** The manual clip-gain range (p. 20); normalize may go beyond it (p. 34). */
export const CLIP_GAIN_MIN_DB = -24;
export const CLIP_GAIN_MAX_DB = 12;
/** The shortest clip: room for the default fade at both ends, like an area's 20 ms (p. 20). */
export const MIN_CLIP_MS = 20;

function minClip(p: Project): number {
  return Math.round((MIN_CLIP_MS / 1000) * p.rate);
}

function whole(name: string, v: number): string | null {
  return Number.isSafeInteger(v) ? null : `${name} must be a whole number of samples, got ${v}.`;
}

/** A clip, or a take put into a channel, by id. */
export function anyClip(p: Project, id: string): Clip | null {
  return findClip(p, id)?.clip ?? findTake(p, id)?.take ?? null;
}

function withClip(p: Project, clipId: string, change: (c: Clip, track: Track) => Clip | string): Edit {
  const found = findClip(p, clipId);
  if (!found) {
    // A take put into a channel is edited like a clip, and stays on top of the other takes.
    const k = findTake(p, clipId);
    if (k) return changeTake(p, clipId, (t) => {
      const next = change(t, k.track);
      return typeof next === "string" ? next : { ...t, ...next };
    });
    return refuse("That clip is no longer in the project.");
  }
  const next = change(found.clip, found.track);
  if (typeof next === "string") return refuse(next);
  const clips = found.track.clips.slice();
  clips[found.ci] = next;
  return done(bump(replaceTrack(p, found.ti, { ...found.track, clips })));
}

/** Fades never overlap each other and never outgrow the clip. */
function fitFades(c: Clip): Clip {
  // Offsets and ramps never outgrow the clip: the fade-in side first, then the fade-out side.
  const offIn = Math.min(c.fadeInOffset, c.length);
  const fadeIn = c.fadeIn === null ? null : Math.min(c.fadeIn, c.length - offIn);
  const left = c.length - offIn - (fadeIn ?? 0);
  const offOut = Math.min(c.fadeOutOffset, left);
  const fadeOut = c.fadeOut === null ? null : Math.min(c.fadeOut, left - offOut);
  if (fadeIn === c.fadeIn && fadeOut === c.fadeOut && offIn === c.fadeInOffset && offOut === c.fadeOutOffset) return c;
  return { ...c, fadeIn: fadeIn === null ? null : samples(fadeIn), fadeOut: fadeOut === null ? null : samples(fadeOut), fadeInOffset: samples(offIn), fadeOutOffset: samples(offOut) };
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
  const track: Track = { id, name, hue: q.tracks.length % 8, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], clips: [], family: null, takes: [], panPlus: PANPLUS_DEFAULT };
  return done(bump({ ...q, tracks: [...q.tracks, track] }), id);
}

/** Put a whole source (or a window of it) on a channel. */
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
  const moved: Clip = { ...found.clip, start: samples(start) };
  if (toTrackId === undefined || toTrackId === found.track.id) {
    return withClip(p, clipId, () => moved);
  }
  const to = p.tracks.findIndex((t) => t.id === toTrackId);
  if (to < 0) return refuse("That channel is no longer in the project.");
  const from = { ...found.track, clips: found.track.clips.filter((c) => c.id !== clipId) };
  let q = replaceTrack(p, found.ti, from);
  const target = q.tracks[to]!;
  q = replaceTrack(q, to, { ...target, clips: [...target.clips, moved] });
  return done(bump(q));
}

/** A magic crossfade is made from its recipe; its edges, fades and gain are not handles (p. 30). */
export const MAGIC_FIXED = "A magic crossfade keeps its area and has no fade or gain of its own. Undo it, or highlight another area and make it again.";

/** Move a clip's left edge; the audio stays in time (p. 20). */

export function trimStart(p: Project, clipId: string, start: number): Edit {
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

/** Move a clip's right edge; the audio stays in time (p. 20). */
export function trimEnd(p: Project, clipId: string, end: number): Edit {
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
  const left = at - c.start;
  const [id, q] = takeId(p, "c");
  // The cut edges keep the default fade; resolve finds the join and gives it none (p. 23).
  // The left piece now ends at the cut; the tie at the clip's end goes with the right piece.
  const a: Clip = fitFades({ ...c, length: samples(left), fadeOut: null, fadeOutOffset: samples(0), joinNext: null });
  const b: Clip = fitFades({ ...c, id, start: samples(at), sourceStart: samples(c.sourceStart + left), length: samples(c.length - left), fadeIn: null, fadeInOffset: samples(0) });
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
  let touched = false;
  const born: [string, string][] = [];
  for (let ti = Math.max(0, first); ti <= Math.min(last, q.tracks.length - 1); ti++) {
    const track = q.tracks[ti]!;
    const next: Clip[] = [];
    let n = q.nextId;
    for (const c of track.clips) {
      const end = clipEnd(c);
      if (end <= from || c.start >= to) {
        next.push(c);
        continue;
      }
      touched = true;
      if (c.start < from) next.push(fitFades({ ...c, length: samples(from - c.start), fadeOut: null, fadeOutOffset: samples(0) }));
      if (end > to) {
        const cut = to - c.start;
        const keepLeft = c.start < from;
        const id = keepLeft ? `c${n++}` : c.id;
        if (id !== c.id) born.push([c.id, id]);
        next.push(fitFades({ ...c, id, start: samples(to), sourceStart: samples(c.sourceStart + cut), length: samples(end - to), fadeIn: null, fadeInOffset: samples(0) }));
      }
    }
    q = replaceTrack({ ...q, nextId: n }, ti, { ...track, clips: next });
    // Takes in the area go too, cut at its edges like clips.
    if (q.tracks[ti]!.takes.some((k) => k.start < to && clipEnd(k) > from)) {
      touched = true;
      q = cutTakes(q, ti, from, to);
    }
  }
  if (!touched) return refuse("There is no audio in the area.");
  for (const [from0, id] of born) q = inheritSets(q, from0, [id]);
  return done(bump(q));
}

/**
 * Move (or copy, with ⌥) clips by the same amount of time and the same number of channels
 * (p. 20, Grab). Nothing goes before zero and nothing leaves the channels there are. Returns the
 * ids of the moved clips, or of the copies, which become the selection.
 */
export function moveClips(p: Project, ids: readonly string[], dt: number, drow: number, copy = false): Edit & { readonly moved?: readonly string[] } {
  const bad = whole("The move", dt);
  if (bad) return refuse(bad);
  const found = ids.map((id) => findClip(p, id));
  if (found.some((f) => f === null) || found.length === 0) return refuse("That clip is no longer in the project.");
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
  // A clip piece that a take covers all the way is not heard there: what is heard is the take.
  const q = cut.project;
  const heard = cut.ids.filter((id) => {
    const f = findClip(q, id);
    if (!f) return true;
    const takes = f.track.takes.filter((k) => k.start < clipEnd(f.clip) && clipEnd(k) > f.clip.start).sort((a, b) => a.start - b.start);
    let at: number = f.clip.start;
    for (const k of takes) {
      if (k.start > at) break;
      at = Math.max(at, clipEnd(k));
    }
    return at < clipEnd(f.clip);
  });
  if (heard.length === 0) return refuse("The area holds no audio to process.");
  // One clip or take exactly covered needs no cut: the caller opens its FX without an undo step.
  if (heard.length === 1) return q === p ? refuse(`NOCUT:${heard[0]!}`) : done(bump(q), heard[0]!);
  return makeSet(q, heard, tier, undefined, true);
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
    // A take plays over the clips beneath it, so FX on an area must reach the take too: it is
    // cut at the area's edges in the same way, and its inside piece joins the selection (owner's
    // notes, 2026-12-10: an effect can be rendered again over a rendered take).
    for (const k of [...q.tracks[ti]!.takes]) {
      const end = clipEnd(k);
      if (end <= from || k.start >= to) continue;
      let id = k.id;
      if (k.start < from) {
        const r = splitTake(q, ti, id, from);
        if (!r.ok) return no(r.reason);
        q = r.project;
        id = r.id!;
      }
      if (end > to) {
        const r = splitTake(q, ti, id, to);
        if (!r.ok) return no(r.reason);
        q = r.project;
      }
      inner.push(id);
    }
  }
  return { ok: true, project: q, ids: inner };
}

/** Cut a take in two at `at`: the left piece keeps the id and the right one gets a new id, both
 *  inside the same fence; the pieces meet exactly, as a cut clip's do. */
function splitTake(p: Project, ti: number, takeIdToCut: string, at: number): Edit {
  const t = p.tracks[ti]!;
  const ki = t.takes.findIndex((k) => k.id === takeIdToCut);
  const k = t.takes[ki];
  if (!k) return refuse("That take is no longer in the channel.");
  if (at <= k.start || at >= clipEnd(k)) return refuse(`The cut must fall inside ${k.name}.`);
  if (at - k.start < minClip(p) || clipEnd(k) - at < minClip(p)) return refuse(`Both pieces of ${k.name} must be at least ${MIN_CLIP_MS} ms long.`);
  const left = at - k.start;
  const [id, q] = takeId(p, "k");
  const a = fitFades({ ...k, length: samples(left), fadeOut: null, fadeOutOffset: samples(0), joinNext: null });
  const b = fitFades({ ...k, id, start: samples(at), sourceStart: samples(k.sourceStart + left), length: samples(k.length - left), fadeIn: null, fadeInOffset: samples(0) });
  const takes = t.takes.slice();
  takes.splice(ki, 1, a as typeof k, b as typeof k);
  return done(bump(replaceTrack(q, ti, { ...q.tracks[ti]!, takes })), id);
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

/** The crossfade zone (Clip Desk demo): two clips that meet or overlap on one channel overlap by
 *  `2 × half` samples around the middle of their seam, and the overlap plays as a crossfade
 *  (resolve, rule 4). `half` 0 puts them edge to edge at the seam. One step. */
export function setCrossfade(p: Project, leftId: string, rightId: string, half: number): Edit & { readonly half?: number } {
  const bad = whole("The crossfade", half);
  if (bad) return refuse(bad);
  if (half < 0) return refuse("A crossfade cannot be shorter than nothing.");
  const l = findClip(p, leftId);
  const r = findClip(p, rightId);
  if (!l || !r) return refuse("That clip is no longer in the project.");
  if (l.ti !== r.ti) return refuse("Only clips on one channel can be crossfaded.");
  if (l.clip.magic || r.clip.magic) return refuse(MAGIC_FIXED);
  const mid = Math.round((clipEnd(l.clip) + r.clip.start) / 2);
  // Never longer than the spare recording on either side allows (the demo stops there too).
  const ls = findSource(p, l.clip.source);
  const roomL = ls ? ls.length - (l.clip.sourceStart + (mid - l.clip.start)) : half;
  const roomR = r.clip.sourceStart - (r.clip.start - mid);
  half = Math.max(0, Math.min(half, roomL, roomR, mid - l.clip.start - minClip(p), clipEnd(r.clip) - mid - minClip(p)));
  const a = trimEnd(p, leftId, mid + half);
  if (!a.ok) return refuse(`${l.clip.name} has no more audio for a crossfade that long: ${a.reason}`);
  const b = trimStart(a.project, rightId, mid - half);
  if (!b.ok) return refuse(`${r.clip.name} has no more audio for a crossfade that long: ${b.reason}`);
  // The overlap is the crossfade: the user fades at the seam give way to it.
  const q = withClip(b.project, leftId, (c) => ({ ...c, fadeOut: null, fadeOutOffset: samples(0) }));
  if (!q.ok) return q;
  const e = withClip(q.project, rightId, (c) => ({ ...c, fadeIn: null, fadeInOffset: samples(0) }));
  return e.ok ? { ...e, half } : e;
}
