// Clips that lie over other clips (owner's notes, 2026-12-21; docs/spec/rooms/deck.md, "Clips and
// swapping"). A clip that is moved, trimmed, pasted, recorded or swapped over another covers it:
// what lies beneath is trimmed to its edge, and the two meet in a cut. Two clips of one channel
// overlap only where the user made a crossfade, with the crossfade cursor or its chip.
import { clipEnd, replaceTrack, type Clip, type Project } from "./model.ts";
import { samples } from "./samples.ts";
import { inheritSets } from "./sets.ts";

/** The shortest clip: room for the default fade at both ends, like an area's 20 ms (p. 20). */
export const MIN_CLIP_MS = 20;

export function minClip(p: Project): number {
  return Math.round((MIN_CLIP_MS / 1000) * p.rate);
}

/** Fades never overlap each other and never outgrow the clip. */
export function fitFades(c: Clip): Clip {
  // Offsets and ramps never outgrow the clip: the fade-in side first, then the fade-out side.
  const offIn = Math.min(c.fadeInOffset, c.length);
  const fadeIn = c.fadeIn === null ? null : Math.min(c.fadeIn, c.length - offIn);
  const left = c.length - offIn - (fadeIn ?? 0);
  const offOut = Math.min(c.fadeOutOffset, left);
  const fadeOut = c.fadeOut === null ? null : Math.min(c.fadeOut, left - offOut);
  if (fadeIn === c.fadeIn && fadeOut === c.fadeOut && offIn === c.fadeInOffset && offOut === c.fadeOutOffset) return c;
  return { ...c, fadeIn: fadeIn === null ? null : samples(fadeIn), fadeOut: fadeOut === null ? null : samples(fadeOut), fadeInOffset: samples(offIn), fadeOutOffset: samples(offOut) };
}

/** The part of a clip before `at`. Its cut edge gets the default fade. */
export function headOf(c: Clip, at: number): Clip {
  return fitFades({ ...c, length: samples(at - c.start), fadeOut: null, fadeOutOffset: samples(0), joinNext: null });
}

/** The part of a clip from `at` on, as a clip with this id. */
export function tailOf(c: Clip, at: number, id: string): Clip {
  const d = at - c.start;
  return fitFades({ ...c, id, start: samples(at), sourceStart: samples(c.sourceStart + d), length: samples(c.length - d), fadeIn: null, fadeInOffset: samples(0) });
}

/** Take [from, to) out of a channel's clips, the ones in `keep` aside: a clip reaching into it is
 *  trimmed to its edge, one reaching across it becomes two, and a rest shorter than the shortest
 *  clip goes with it. The pieces stay in the sets their clip was in. */
export function clearStretch(p: Project, ti: number, from: number, to: number, keep: ReadonlySet<string> = new Set()): Project {
  const track = p.tracks[ti];
  if (!track || to <= from) return p;
  const least = minClip(p);
  const next: Clip[] = [];
  const born: [string, string][] = [];
  let n = p.nextId;
  let touched = false;
  for (const c of track.clips) {
    const end = clipEnd(c);
    if (keep.has(c.id) || end <= from || c.start >= to) {
      next.push(c);
      continue;
    }
    touched = true;
    const left = from - c.start >= least;
    if (left) next.push(headOf(c, from));
    if (end - to >= least) {
      const id = left ? `c${n++}` : c.id;
      if (left) born.push([c.id, id]);
      next.push(tailOf(c, to, id));
    }
  }
  if (!touched) return p;
  let q: Project = replaceTrack({ ...p, nextId: n }, ti, { ...track, clips: next });
  for (const [old, id] of born) q = inheritSets(q, old, [id]);
  return q;
}

/** Mark clips as lying on top where they meet a neighbour, so the neighbour runs on beneath their
 *  short edge ramps and the cut neither clicks nor dips (resolve, rule 2). */
export function putOnTop(p: Project, ti: number, ids: ReadonlySet<string>): Project {
  const track = p.tracks[ti];
  if (!track) return p;
  const others = track.clips.filter((c) => !ids.has(c.id));
  const top = track.clips.reduce((m, c) => Math.max(m, c.over ?? 0), 0);
  let changed = false;
  const clips = track.clips.map((c) => {
    if (!ids.has(c.id)) return c;
    const near = others.filter((o) => clipEnd(o) === c.start || o.start === clipEnd(c));
    if (near.length === 0 || near.every((o) => (o.over ?? 0) < (c.over ?? 0))) return c;
    changed = true;
    return { ...c, over: top + 1 };
  });
  return changed ? replaceTrack(p, ti, { ...track, clips }) : p;
}

/** Lay clips over their channel: everything beneath them is trimmed to their edges. The clips in
 *  `ids` keep the overlaps they have with each other. */
export function coverWith(p: Project, ti: number, ids: ReadonlySet<string>, spare: ReadonlySet<string> = new Set()): Project {
  let q = p;
  const keep = new Set([...ids, ...spare]);
  for (const c of p.tracks[ti]?.clips ?? []) if (ids.has(c.id)) q = clearStretch(q, ti, c.start, clipEnd(c), keep);
  return putOnTop(q, ti, ids);
}

/** Let go of the crossfades between the clips in `ids` and the ones that stay: both are trimmed
 *  to the middle of their overlap, so each has a clean edge once they part. */
export function releaseCrossfades(p: Project, ti: number, ids: ReadonlySet<string>): Project {
  const track = p.tracks[ti];
  if (!track) return p;
  const next = new Map(track.clips.map((c) => [c.id, c]));
  let changed = false;
  for (const m of track.clips) {
    if (!ids.has(m.id)) continue;
    for (const o of track.clips) {
      if (ids.has(o.id)) continue;
      const [l, r] = m.start < o.start ? [m, o] : [o, m];
      if (l.start === r.start || clipEnd(l) <= r.start || clipEnd(l) >= clipEnd(r)) continue;
      const mid = Math.round((clipEnd(l) + r.start) / 2);
      next.set(l.id, headOf(next.get(l.id)!, mid));
      next.set(r.id, tailOf(next.get(r.id)!, mid, r.id));
      changed = true;
    }
  }
  return changed ? replaceTrack(p, ti, { ...track, clips: track.clips.map((c) => next.get(c.id)!) }) : p;
}
