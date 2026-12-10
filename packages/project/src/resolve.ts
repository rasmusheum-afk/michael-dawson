// Resolve (draft pp. 23–24; docs/spec/systems/project.md): everything heard is derived from the
// project by this one function and one renderer, so what is drawn and what is played cannot
// disagree. A channel's clips become a flat, time-ordered list of pieces with whole-sample
// positions and fade lengths.
//
// Rules, in order (p. 23). Onsets (the 1.5 ms fade on a drum hit) arrive with Follow the music;
// logged in docs/spec/gaps.md.
//  1. Clips become pieces. Two neighbouring clips of the same source whose source windows and
//     timeline edges meet exactly are a join and get no fade, so a healed cut is bit-identical.
//  2. Takes put into the channel override the clips, later takes on top. What lies beneath is cut
//     at the take's edges; the piece that ends where the take begins keeps full level until the
//     take's ramp starts and then crossfades with it for exactly that ramp, and the piece after it
//     does the mirror image. A long fade on a take is a true crossfade, never a dip. Two takes of
//     one source that meet exactly (a take cut in two) are a join, as in rule 1. A held edge (an
//     FX render that already holds its clip's own fade there) cuts what lies beneath exactly
//     there, with no ramp.
//  3. Every other edge gets the default 10 ms fade; a user-set fade replaces it.
//  4. Where two pieces overlap by more than 1 ms, the first's fade-out and the second's fade-in
//     both become the overlap: a crossfade of exactly the overlap.
//  5. A fade is a raised cosine; the fade-in of a crossfade uses its square root.
import type { Clip, Project, Track } from "./model.ts";

export const DEFAULT_FADE_MS = 10;
export const CROSSFADE_MIN_MS = 1;
/** Fades this short only stop clicks: applied in the audio, never drawn (p. 24). */
export const MICRO_FADE_MS = 12.1;

/** "cosine" is 0.5 − 0.5 cos(πu); "root" is its square root, the fade-in of a crossfade. */
export type Shape = "cosine" | "root";

export interface Piece {
  readonly clip: string;
  readonly source: string;
  readonly sourceStart: number;
  readonly start: number;
  readonly length: number;
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  readonly fadeInShape: Shape;
}

export function ms(rate: number, milliseconds: number): number {
  return Math.round((milliseconds / 1000) * rate);
}

/** Whether a clip's edge plays as rendered: its audio already holds the fade there (`held`), the
 *  edge has not moved off it, and no fade or offset was set on it since. */
export function heldIn(c: Clip): boolean {
  return c.held?.in !== undefined && c.held.in === c.sourceStart && c.fadeInOffset === 0 && !c.fadeIn;
}

export function heldOut(c: Clip): boolean {
  return c.held?.out !== undefined && c.held.out === c.sourceStart + c.length && c.fadeOutOffset === 0 && !c.fadeOut;
}

function joins(a: Clip, b: Clip): boolean {
  if (a.fadeOutOffset !== 0 || b.fadeInOffset !== 0 || a.start + a.length !== b.start) return false;
  // Tied clips (a magic crossfade and its neighbours, p. 30) touch with no fade.
  if (a.joinNext === b.id) return true;
  return a.source === b.source && a.sourceStart + a.length === b.sourceStart;
}

/** The pieces of one channel, ordered by start (then by clip order, which is fixed). */
export function resolveTrack(track: Track, rate: number): Piece[] {
  const fade = ms(rate, DEFAULT_FADE_MS);
  const minOverlap = ms(rate, CROSSFADE_MIN_MS);
  // A fade offset leaves silence between the clip's edge and its ramp: the piece starts and ends
  // where the ramps do (p. 39). With no offsets this is the clip itself.
  const effective = (c: Clip): Clip => (c.fadeInOffset === 0 && c.fadeOutOffset === 0 ? c : { ...c, start: (c.start + c.fadeInOffset) as typeof c.start, sourceStart: (c.sourceStart + c.fadeInOffset) as typeof c.sourceStart, length: (c.length - c.fadeInOffset - c.fadeOutOffset) as typeof c.length });
  const clips = overlayTakes(track.clips.map(effective), track.takes.map(effective), fade)
    .map((c, i) => ({ c, i }))
    .sort((x, y) => x.c.start - y.c.start || x.i - y.i)
    .map((x) => x.c);
  // Fades first, from joins and user settings.
  const fadeIn: number[] = [];
  const fadeOut: number[] = [];
  const root: boolean[] = [];
  clips.forEach((c, k) => {
    const prev = clips[k - 1];
    const next = clips[k + 1];
    // A user-set fade replaces the default but never goes below it, so no edge clicks
    // (docs/spec/gaps.md, "Shortest fade"). A held edge (an FX render, owner's notes 2026-12-10)
    // already holds its clip's own fade: fading it again would dip, so it plays as it is.
    fadeIn.push((prev !== undefined && joins(prev, c)) || heldIn(c) ? 0 : Math.max(c.fadeIn ?? fade, fade));
    fadeOut.push((next !== undefined && joins(c, next)) || heldOut(c) ? 0 : Math.max(c.fadeOut ?? fade, fade));
    root.push(false);
  });
  // Overlaps become crossfades: each clip against the earlier clip that ends latest. Where that
  // clip ends inside this one, both fades become the overlap. A clip lying wholly inside an
  // earlier one plays over it with its own fades (docs/spec/gaps.md, "Clip inside a clip").
  let latest = -1;
  clips.forEach((c, k) => {
    if (latest >= 0) {
      const l = clips[latest]!;
      const lEnd = l.start + l.length;
      const overlap = lEnd - c.start;
      if (overlap > minOverlap && lEnd <= c.start + c.length && !joins(l, c)) {
        fadeIn[k] = Math.max(fadeIn[k]!, overlap);
        root[k] = true;
        fadeOut[latest] = Math.max(fadeOut[latest]!, overlap);
      }
    }
    if (latest < 0 || c.start + c.length >= clips[latest]!.start + clips[latest]!.length) latest = k;
  });
  const pieces = clips.map((c, k) => {
    let fi = fadeIn[k]!;
    let fo = fadeOut[k]!;
    // A fade never outgrows its piece; when both would, they share it in proportion.
    if (fi + fo > c.length) {
      const total = fi + fo;
      fi = Number((BigInt(fi) * BigInt(c.length)) / BigInt(total));
      fo = c.length - fi;
    }
    const shape: Shape = root[k] ? "root" : "cosine";
    return { clip: c.id, source: c.source, sourceStart: c.sourceStart, start: c.start, length: c.length, gain: c.gain, fadeIn: fi, fadeOut: fo, fadeInShape: shape };
  });
  return pieces;
}

/**
 * Rule 2, worked out on clips before the other rules: each take, in order, cuts what lies beneath
 * it (clips and earlier takes) so that the part before it runs on to the end of the take's
 * fade-in ramp and the part after it starts where the take's fade-out ramp starts. Rule 4 then
 * makes each of those overlaps a crossfade of exactly the ramp, and rule 1 still finds the joins
 * of what was cut, so a take put in at a cut point never clicks.
 */
function overlayTakes(clips: Clip[], takes: Clip[], fade: number): Clip[] {
  let items = clips.filter((c) => c.length > 0);
  for (const k of takes) {
    if (k.length <= 0) continue;
    const a = k.start;
    const b = k.start + k.length;
    // A held edge (a render that already holds its clip's own fade, owner's notes 2026-12-10), or
    // one where another take of the same source carries on exactly (a take cut in two), cuts
    // what lies beneath right at the edge, with no crossfade.
    let fi = heldIn(k) || takes.some((j) => j !== k && j.length > 0 && joins(j, k)) ? 0 : Math.max(k.fadeIn ?? fade, fade);
    let fo = heldOut(k) || takes.some((j) => j !== k && j.length > 0 && joins(k, j)) ? 0 : Math.max(k.fadeOut ?? fade, fade);
    if (fi + fo > k.length) {
      const total = fi + fo;
      fi = Number((BigInt(fi) * BigInt(k.length)) / BigInt(total));
      fo = k.length - fi;
    }
    const next: Clip[] = [];
    for (const q of items) {
      const end = q.start + q.length;
      if (end <= a || q.start >= b) {
        next.push(q);
        continue;
      }
      if (q.start < a + fi) {
        const stop = Math.min(end, a + fi);
        next.push({ ...q, length: (stop - q.start) as typeof q.length, fadeOut: stop === end ? q.fadeOut : null, fadeOutOffset: (stop === end ? q.fadeOutOffset : 0) as typeof q.fadeOutOffset });
      }
      if (end > b - fo) {
        const from = Math.max(q.start, b - fo);
        const d = from - q.start;
        // Only a part that does not start where the left part already covers it.
        if (!(q.start < a + fi && from < a + fi)) next.push({ ...q, start: from as typeof q.start, sourceStart: (q.sourceStart + d) as typeof q.sourceStart, length: (end - from) as typeof q.length, fadeIn: d === 0 ? q.fadeIn : null, fadeInOffset: (d === 0 ? q.fadeInOffset : 0) as typeof q.fadeInOffset });
      }
    }
    next.push(k);
    items = next;
  }
  return items;
}

export function resolve(p: Project): Map<string, Piece[]> {
  return new Map(p.tracks.map((t) => [t.id, resolveTrack(t, p.rate)]));
}

/** The last sample any clip reaches. */
export function projectLength(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of [...t.clips, ...t.takes]) end = Math.max(end, c.start + c.length);
  return end;
}

/** The first sample any clip reaches; 0 with no clips. The whole-project export starts here, so
 *  the empty pre-roll before bar 1 is not written as silence (owner's notes, 2026-12-09). */
export function projectStart(p: Project): number {
  let start = Infinity;
  for (const t of p.tracks) for (const c of [...t.clips, ...t.takes]) start = Math.min(start, c.start);
  return start === Infinity ? 0 : start;
}
