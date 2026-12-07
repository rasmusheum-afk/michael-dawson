// Edits on the Deck (docs/spec/rooms/deck.md; draft pp. 19–22, 34–35). Each is a pure function
// from a project to an Edit: a new project, or a refusal that says why and changes nothing.
// Labels name what was done and which clip ("Move · Guitar stabs"), so History reads as a list.
import { bump, clipEnd, done, findClip, findSource, refuse, replaceTrack, takeId, type Clip, type Edit, type Project, type Source, type Track } from "./model.ts";
import { samples, type Samples } from "./samples.ts";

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

function withClip(p: Project, clipId: string, change: (c: Clip, track: Track) => Clip | string): Edit {
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const next = change(found.clip, found.track);
  if (typeof next === "string") return refuse(next);
  const clips = found.track.clips.slice();
  clips[found.ci] = next;
  return done(bump(replaceTrack(p, found.ti, { ...found.track, clips })));
}

/** Fades never overlap each other and never outgrow the clip. */
function fitFades(c: Clip): Clip {
  const fadeIn = c.fadeIn === null ? null : Math.min(c.fadeIn, c.length);
  const fadeOut = c.fadeOut === null ? null : Math.min(c.fadeOut, c.length - (fadeIn ?? 0));
  return fadeIn === c.fadeIn && fadeOut === c.fadeOut ? c : { ...c, fadeIn: fadeIn === null ? null : samples(fadeIn), fadeOut: fadeOut === null ? null : samples(fadeOut) };
}

export function addSource(p: Project, s: Omit<Source, "id">): Edit {
  if (!Number.isSafeInteger(s.length) || s.length <= 0) return refuse(`${s.name} has no audio.`);
  const existing = p.pool.find((x) => x.fingerprint === s.fingerprint);
  if (existing) return done(p, existing.id); // the same file is one source, never two
  const [id, q] = takeId(p, "s");
  return done(bump({ ...q, pool: [...q.pool, { ...s, id }] }), id);
}

export function addTrack(p: Project, name: string): Edit {
  const [id, q] = takeId(p, "t");
  const track: Track = { id, name, hue: q.tracks.length % 8, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], clips: [] };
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
  const clip: Clip = { id, name: src.name, source: src.id, sourceStart: samples(sourceStart), start: samples(start), length: samples(len), gain: 1, fadeIn: null, fadeOut: null };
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

/** Move a clip's left edge; the audio stays in time (p. 20). */
export function trimStart(p: Project, clipId: string, start: number): Edit {
  const bad = whole("The edge", start);
  if (bad) return refuse(bad);
  return withClip(p, clipId, (c) => {
    const delta = start - c.start;
    const sourceStart = c.sourceStart + delta;
    if (start < 0) return "Nothing can start before zero.";
    if (sourceStart < 0) return `${c.name} has no audio before that point.`;
    if (c.length - delta < minClip(p)) return `A clip must be at least ${MIN_CLIP_MS} ms long.`;
    return fitFades({ ...c, start: samples(start), sourceStart: samples(sourceStart), length: samples(c.length - delta) });
  });
}

/** Move a clip's right edge; the audio stays in time (p. 20). */
export function trimEnd(p: Project, clipId: string, end: number): Edit {
  const bad = whole("The edge", end);
  if (bad) return refuse(bad);
  const found = findClip(p, clipId);
  const src = found ? findSource(p, found.clip.source) : null;
  return withClip(p, clipId, (c) => {
    const length = end - c.start;
    if (length < minClip(p)) return `A clip must be at least ${MIN_CLIP_MS} ms long.`;
    if (src && c.sourceStart + length > src.length) return `${c.name} has no audio after that point.`;
    return fitFades({ ...c, length: samples(length) });
  });
}

/** Cut a clip in two at a timeline sample. The pieces meet exactly, so playing them is bit-identical. */
export function cutClip(p: Project, clipId: string, at: number): Edit {
  const bad = whole("The cut", at);
  if (bad) return refuse(bad);
  const found = findClip(p, clipId);
  if (!found) return refuse("That clip is no longer in the project.");
  const c = found.clip;
  if (at <= c.start || at >= clipEnd(c)) return refuse(`The cut must fall inside ${c.name}.`);
  if (at - c.start < minClip(p) || clipEnd(c) - at < minClip(p)) return refuse(`Both pieces must be at least ${MIN_CLIP_MS} ms long.`);
  const left = at - c.start;
  const [id, q] = takeId(p, "c");
  // The cut edges keep the default fade; resolve finds the join and gives it none (p. 23).
  const a: Clip = fitFades({ ...c, length: samples(left), fadeOut: null });
  const b: Clip = fitFades({ ...c, id, start: samples(at), sourceStart: samples(c.sourceStart + left), length: samples(c.length - left), fadeIn: null });
  const clips = found.track.clips.slice();
  clips.splice(found.ci, 1, a, b);
  return done(bump(replaceTrack(q, found.ti, { ...found.track, clips })), id);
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
  const joined: Clip = { ...a, length: samples(a.length + b.length), fadeOut: b.fadeOut };
  const clips = l.track.clips.filter((c) => c.id !== b.id).map((c) => (c.id === a.id ? joined : c));
  return done(bump(replaceTrack(p, l.ti, { ...l.track, clips })));
}

export function setFade(p: Project, clipId: string, which: "in" | "out", length: number): Edit {
  const bad = whole("The fade", length);
  if (bad) return refuse(bad);
  if (length < 0) return refuse("A fade cannot be shorter than nothing.");
  return withClip(p, clipId, (c) => {
    const other = (which === "in" ? c.fadeOut : c.fadeIn) ?? 0;
    if (length + other > c.length) return `The fades would overlap: ${c.name} is only ${c.length} samples long.`;
    return which === "in" ? { ...c, fadeIn: samples(length) } : { ...c, fadeOut: samples(length) };
  });
}

/** Set a clip's gain in dB within the manual range; within 0.5 dB of 0 it snaps to 0 (p. 20). */
export function setClipGainDb(p: Project, clipId: string, db: number): Edit {
  if (!Number.isFinite(db)) return refuse("The gain must be a number of decibels.");
  if (db < CLIP_GAIN_MIN_DB || db > CLIP_GAIN_MAX_DB) return refuse(`Clip gain goes from ${CLIP_GAIN_MIN_DB} to +${CLIP_GAIN_MAX_DB} dB.`);
  const snapped = Math.abs(db) < 0.5 ? 0 : db;
  return withClip(p, clipId, (c) => ({ ...c, gain: snapped === 0 ? 1 : 10 ** (snapped / 20) }));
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
      if (c.start < from) next.push(fitFades({ ...c, length: samples(from - c.start), fadeOut: null }));
      if (end > to) {
        const cut = to - c.start;
        const keepLeft = c.start < from;
        const id = keepLeft ? `c${n++}` : c.id;
        next.push(fitFades({ ...c, id, start: samples(to), sourceStart: samples(c.sourceStart + cut), length: samples(end - to), fadeIn: null }));
      }
    }
    q = replaceTrack({ ...q, nextId: n }, ti, { ...track, clips: next });
  }
  if (!touched) return refuse("There is no audio in the area.");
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
