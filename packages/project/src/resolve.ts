// Resolve (draft pp. 23–24; docs/spec/systems/project.md): everything heard is derived from the
// project by this one function and one renderer, so what is drawn and what is played cannot
// disagree. A channel's clips become a flat, time-ordered list of pieces with whole-sample
// positions and fade lengths.
//
// Rules, in order (p. 23). Swaps (takes put into a channel) arrive in Phase 4, and onsets (the
// 1.5 ms fade on a drum hit) with Follow the music; both are logged in docs/spec/gaps.md.
//  1. Clips become pieces. Two neighbouring clips of the same source whose source windows and
//     timeline edges meet exactly are a join and get no fade, so a healed cut is bit-identical.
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

function joins(a: Clip, b: Clip): boolean {
  return a.fadeOutOffset === 0 && b.fadeInOffset === 0 && a.source === b.source && a.start + a.length === b.start && a.sourceStart + a.length === b.sourceStart;
}

/** The pieces of one channel, ordered by start (then by clip order, which is fixed). */
export function resolveTrack(track: Track, rate: number): Piece[] {
  const fade = ms(rate, DEFAULT_FADE_MS);
  const minOverlap = ms(rate, CROSSFADE_MIN_MS);
  // A fade offset leaves silence between the clip's edge and its ramp: the piece starts and ends
  // where the ramps do (p. 39). With no offsets this is the clip itself.
  const clips = track.clips
    .map((c, i) => ({ c: c.fadeInOffset === 0 && c.fadeOutOffset === 0 ? c : { ...c, start: (c.start + c.fadeInOffset) as typeof c.start, sourceStart: (c.sourceStart + c.fadeInOffset) as typeof c.sourceStart, length: (c.length - c.fadeInOffset - c.fadeOutOffset) as typeof c.length }, i }))
    .filter((x) => x.c.length > 0)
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
    // (docs/spec/gaps.md, "Shortest fade").
    fadeIn.push(prev !== undefined && joins(prev, c) ? 0 : Math.max(c.fadeIn ?? fade, fade));
    fadeOut.push(next !== undefined && joins(c, next) ? 0 : Math.max(c.fadeOut ?? fade, fade));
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

export function resolve(p: Project): Map<string, Piece[]> {
  return new Map(p.tracks.map((t) => [t.id, resolveTrack(t, p.rate)]));
}

/** The last sample any clip reaches. */
export function projectLength(p: Project): number {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  return end;
}
