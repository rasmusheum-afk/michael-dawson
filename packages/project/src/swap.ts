// Swapping (owner's notes, 2026-12-21; docs/spec/rooms/deck.md, "Clips and swapping"). A take is
// nothing special: it is the audio of another file, swapped in at the same place on the timeline,
// and what is swapped in is a clip like any other. Each file carries a time stamp, the place on
// the timeline where its first sample sits, so any stretch of it can be put in and is in time.
//
// The stamp comes from one of two places. Set in the Library's sync window (or made there by a
// recording or a render) it is fixed: `synced`. Otherwise the file's first use sets it: it follows
// that clip while the clip is moved into place, and holds from the moment the file is used at two
// places or the clip is gone.
import { clearStretch, coverWith, headOf, putOnTop } from "./cover.ts";
import { bump, clipEnd, done, findClip, findSource, refuse, replaceTrack, takeId, type Clip, type Edit, type Project, type Source, type Track } from "./model.ts";
import { samples } from "./samples.ts";

/** Where a file's first sample sits on the song's timeline: its origin less its sync offset
 *  (p. 23). */
export function sourceZero(s: Source): number {
  return s.origin - s.syncOffset;
}

const zeroOf = (c: Clip): number => c.start - c.sourceStart;

/** The clips that play a file, with their channels, in channel and then time order. */
export function clipsOf(p: Project, sourceId: string): { readonly ti: number; readonly clip: Clip }[] {
  return p.tracks.flatMap((t, ti) => t.clips.filter((c) => c.source === sourceId).sort((a, b) => a.start - b.start).map((clip) => ({ ti, clip })));
}

/** A file's time stamp, or null while it has none: never used and never set in the Library. */
export function stampOf(p: Project, s: Source): number | null {
  if (s.synced || s.stampedBy !== undefined) return sourceZero(s);
  const first = clipsOf(p, s.id).sort((a, b) => a.clip.start - b.clip.start)[0];
  return first ? zeroOf(first.clip) : null;
}

/** Every recorded edit keeps the time stamps that follow a first use. Returns the same project
 *  when nothing moved. */
export function tidyStamps(p: Project): Project {
  let changed = false;
  let uses: Map<string, Clip[]> | null = null;
  const pool = p.pool.map((s) => {
    if (s.synced) return s;
    if (!uses) {
      uses = new Map();
      for (const t of p.tracks) for (const c of t.clips) uses.set(c.source, [...(uses.get(c.source) ?? []), c]);
    }
    const mine = uses.get(s.id) ?? [];
    if (mine.length === 0) return s;
    const first = s.stampedBy === undefined ? [...mine].sort((a, b) => a.start - b.start)[0]! : mine.find((c) => c.id === s.stampedBy);
    if (!first) return s;
    const zero = zeroOf(first);
    if (s.stampedBy !== undefined && (zero === sourceZero(s) || mine.some((c) => zeroOf(c) !== zero))) return s;
    changed = true;
    return { ...s, stampedBy: first.id, origin: zero + s.syncOffset };
  });
  return changed ? { ...p, pool } : p;
}

/** The files a channel's folder holds, in pool order: the ones its clips play and the ones filed
 *  under it. They come first when a stretch of the channel is swapped. */
export function folderSources(p: Project, t: Track): Source[] {
  const played = new Set(t.clips.map((c) => c.source));
  return p.pool.filter((s) => played.has(s.id) || (t.family !== null && s.family === t.family));
}

/** The file a render was made from, or the file itself. */
const rootOf = (s: Source): string => s.of ?? s.id;

/** The stretch the arrow keys swap: a highlighted stretch of one channel, or a whole clip. */
export interface SwapStrip {
  readonly ti: number;
  readonly from: number;
  readonly to: number;
  /** The clip swapped whole, keeping its id, its fades and its crossfades. */
  readonly clip?: string;
}

/** A file that can be swapped in for a strip. */
export interface SwapEntry {
  readonly name: string;
  readonly source: string;
  /** Where the file's first sample sits when it goes in. */
  readonly zero: number;
  /** The channel it is filed under when that is another one, or null for a file under none. */
  readonly channel: string | null;
  readonly own: boolean;
}

/** What plays across the whole strip now, as one file at one place, or null. */
function playingAt(t: Track, st: SwapStrip): { source: string; zero: number } | null {
  const cs = t.clips.filter((c) => (st.clip === undefined ? c.start < st.to && clipEnd(c) > st.from : c.id === st.clip)).sort((a, b) => a.start - b.start);
  const a = cs[0];
  if (!a || a.magic || a.start > st.from) return null;
  let at: number = st.from;
  for (const c of cs) {
    if (c.source !== a.source || zeroOf(c) !== zeroOf(a) || c.start > at) return null;
    at = Math.max(at, clipEnd(c));
  }
  return at >= st.to ? { source: a.source, zero: zeroOf(a) } : null;
}

/**
 * The files that can take a strip's place, in the order the arrow keys try them (owner's notes,
 * 2026-12-21): the channel's own folder first, then the other channels' folders, then the rest of
 * the Library. A file with a time stamp goes in where its stamp puts it, and only when it has
 * audio for the whole strip (owner's notes, 2026-12-10); a render and the file it was made from
 * always stand in for each other. A file never used goes in from where the channel's material
 * starts when it reaches that far, else from the strip's start.
 */
export function swapEntries(p: Project, st: SwapStrip): SwapEntry[] {
  const t = p.tracks[st.ti];
  if (!t) return [];
  const now = playingAt(t, st);
  const nowSource = now ? findSource(p, now.source) : null;
  const seen = new Set<string>();
  const out: SwapEntry[] = [];
  const add = (s: Source, channel: string | null, own: boolean) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    const stamp = stampOf(p, s);
    const covers = (z: number) => z <= st.from && z + s.length >= st.to;
    let zero: number;
    if (stamp !== null) {
      const kin = nowSource !== null && rootOf(nowSource) === rootOf(s) && stamp < st.to && stamp + s.length > st.from;
      if (!covers(stamp) && !kin) return;
      zero = stamp;
    } else zero = covers(sourceZero(s)) ? sourceZero(s) : st.from;
    if (now && now.source === s.id && now.zero === zero) return;
    out.push({ name: s.name, source: s.id, zero, channel, own });
  };
  for (const s of folderSources(p, t)) add(s, t.name, true);
  p.tracks.forEach((x, i) => {
    if (i !== st.ti) for (const s of folderSources(p, x)) add(s, x.name, false);
  });
  for (const s of p.pool) add(s, null, false);
  return out;
}

function plainClip(id: string, s: Source, zero: number, from: number, to: number): Clip {
  return { id, name: s.name, source: s.id, sourceStart: samples(from - zero), start: samples(from), length: samples(to - from), gain: 1, fadeIn: null, fadeOut: null, fadeInOffset: samples(0), fadeOutOffset: samples(0), anchor: null, joinNext: null, magic: null, effects: [] };
}

/** Lay a file's audio over [from, to) of a channel as a new clip, with the file's first sample at
 *  `zero`. It goes in for the part of the stretch it has audio for. */
export function layOver(p: Project, ti: number, from: number, to: number, sourceId: string, zero: number): Edit {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || !Number.isSafeInteger(zero) || to <= from) return refuse("Highlight a stretch on one channel, or select a clip, first.");
  if (!p.tracks[ti]) return refuse("That channel is no longer in the project.");
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the Library.");
  const a = Math.max(from, zero, 0);
  const b = Math.min(to, zero + s.length);
  if (b <= a) return refuse(`${s.name} has no audio for that stretch.`);
  const [id, q] = takeId(p, "c");
  const t = q.tracks[ti]!;
  const r = replaceTrack(q, ti, { ...t, clips: [...t.clips, plainClip(id, s, zero, a, b)] });
  return done(bump(coverWith(r, ti, new Set([id]))), id);
}

/** Swap a file in for a strip, as one step. A highlighted stretch is cut out and filled; a clip
 *  picked whole keeps its place, id, fades and crossfades and plays the other file. */
export function swapIn(p: Project, st: SwapStrip, sourceId: string, zero: number): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the Library.");
  if (st.clip === undefined) {
    const lay = layOver(clearStretch(p, st.ti, st.from, st.to), st.ti, st.from, st.to, sourceId, zero);
    return lay;
  }
  const f = findClip(p, st.clip);
  if (!f) return refuse("That clip is no longer in the project.");
  if (f.clip.magic) return refuse("A magic crossfade is made from the clips around it: swap one of those.");
  const a = Math.max(f.clip.start, zero);
  const b = Math.min(clipEnd(f.clip), zero + s.length);
  if (b <= a) return refuse(`${s.name} has no audio for that stretch.`);
  const { effects: _e, original: _o, held: _h, autoGain: _g, ...kept } = f.clip;
  const body: Clip = { ...kept, name: s.name, source: s.id, sourceStart: samples(a - zero), start: samples(a), gain: 1, anchor: null, joinNext: null, effects: [], length: f.clip.length };
  const clip = b === clipEnd(f.clip) && a === f.clip.start ? body : headOf({ ...body, length: samples(clipEnd(f.clip) - a) }, b);
  const clips = f.track.clips.map((c) => (c.id === clip.id ? clip : c));
  return done(bump(putOnTop(replaceTrack(p, f.ti, { ...f.track, clips }), f.ti, new Set([clip.id]))), clip.id);
}

/**
 * Move a file against the song by `d` samples (p. 27, step 8; the Library's sync window). Its time
 * stamp is set for good, and the clips that sat at the old stamp follow: where the file has the
 * audio, the clip keeps its edges and its audio slides beneath them; a clip that would run out of
 * recording moves instead. A clip placed elsewhere on purpose stays where it is. Renders made
 * from the file carry its stamp and follow with it.
 */
export function syncSource(p: Project, sourceId: string, d: number): Edit & { readonly moved?: number } {
  if (!Number.isSafeInteger(d)) return refuse(`The shift must be a whole number of samples, got ${d}.`);
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the Library.");
  const kin = new Set([s.id, ...p.pool.filter((x) => x.of === s.id).map((x) => x.id)]);
  const old = new Map(p.pool.filter((x) => kin.has(x.id)).map((x) => [x.id, stampOf(p, x) ?? sourceZero(x)]));
  const late = (x: Source): Source => {
    const { stampedBy: _s, ...rest } = x;
    return { ...rest, origin: old.get(x.id)! + d + x.syncOffset, synced: true };
  };
  let q: Project = { ...p, pool: p.pool.map((x) => (kin.has(x.id) ? late(x) : x)) };
  let moved = 0;
  const shifted: [number, string][] = [];
  if (d !== 0) {
    const tracks = q.tracks.map((t, ti) => {
      let hit = false;
      const clips = t.clips.map((c) => {
        const src = kin.has(c.source) ? findSource(p, c.source)! : null;
        if (!src || zeroOf(c) !== old.get(src.id)) return c;
        hit = true;
        moved++;
        const at = c.sourceStart - d;
        if (at >= 0 && at + c.length <= src.length) return { ...c, sourceStart: samples(at) };
        shifted.push([ti, c.id]);
        const start = c.start + d;
        if (start >= 0) return { ...c, start: samples(start) };
        return { ...c, start: samples(0), sourceStart: samples(c.sourceStart - start), length: samples(Math.max(0, c.length + start)) };
      });
      return hit ? { ...t, clips: clips.filter((c) => c.length > 0) } : t;
    });
    q = { ...q, tracks };
    for (const ti of new Set(shifted.map(([i]) => i))) q = coverWith(q, ti, new Set(shifted.filter(([i]) => i === ti).map(([, id]) => id)));
  }
  return { ...done(bump(q), s.id), moved };
}

/** File a Library file under a channel: its folder gains it, and the arrow keys try it before
 *  the other channels' files. A file with no time stamp yet lines up with the channel's first
 *  clip, where its material starts (owner's notes, 2026-12-09). */
export function joinFamily(p: Project, ti: number, sourceId: string): Edit {
  const t = p.tracks[ti];
  if (!t) return refuse("That channel is no longer in the project.");
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the Library.");
  const family = t.family ?? t.id;
  if (s.family === family || t.clips.some((c) => c.source === s.id)) return refuse(`${s.name} is already in ${t.name}'s folder.`);
  if (s.family !== null) {
    const owner = p.tracks.find((x) => x.family === s.family);
    return refuse(`${s.name} is already in ${owner ? `${owner.name}'s` : "another channel's"} folder.`);
  }
  const q = replaceTrack(p, ti, { ...t, family });
  const c = [...t.clips].sort((a, b) => a.start - b.start)[0];
  const origin = stampOf(p, s) === null && c ? zeroOf(c) : s.origin;
  return done(bump({ ...q, pool: q.pool.map((x) => (x.id === s.id ? { ...x, family, origin } : x)) }), s.id);
}

/** A file leaves its channel's folder (owner's notes, 2026-12-10). Its clips keep playing. */
export function leaveFamily(p: Project, sourceId: string): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  if (s.family === null) return refuse(`${s.name} is not in a channel's folder.`);
  return done(bump({ ...p, pool: p.pool.map((x) => (x.id === s.id ? { ...x, family: null } : x)) }), s.id);
}

/** A file moves into a channel's folder, out of another channel's folder first when it was in
 *  one: one step. */
export function moveToFamily(p: Project, ti: number, sourceId: string): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  const t = p.tracks[ti];
  if (s.family !== null && t && s.family === t.family) return refuse(`${s.name} is already in ${t.name}'s folder.`);
  const out = s.family === null ? done(p) : leaveFamily(p, s.id);
  return out.ok ? joinFamily(out.project, ti, s.id) : out;
}
