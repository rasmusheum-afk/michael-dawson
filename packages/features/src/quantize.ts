// Quantize without stretching (draft p. 26; docs/spec/rooms/deck.md): each note of a clip moves
// onto the grid by cutting the clip into its notes and moving the pieces. Nothing is stretched;
// only the silence between notes changes length. Pure: audio facts come in through `Analysis`.
import { bump, done, eighthLine, findClip, inheritSets, makeSet, refuse, replaceTrack, samples, takeId, type Clip, type Edit, type Project } from "@md/project";
import type { Analysis } from "./snap.ts";

/** A Quantize hit is the first onset rising 8 dB (p. 26). */
export const QUANTIZE_RISE_DB = 8;

const ms = (rate: number, v: number) => Math.round((v / 1000) * rate);

export interface PlannedPiece {
  /** Source window. */
  readonly sourceStart: number;
  readonly length: number;
  /** Where it goes on the timeline. */
  readonly start: number;
  /** How far it moved, in samples. */
  readonly moved: number;
  /** Held back so it would not cut into the previous note's tail (drawn amber). */
  readonly collision: boolean;
}

/**
 * Plan the pieces of one clip (p. 26, steps 1–6). `strength` is 1, or 0.5 for Quantize halfway.
 * A clip with no gaps is one piece moved as a whole.
 */
export function planQuantize(p: Project, c: Clip, strength: number, a: Analysis): PlannedPiece[] {
  const rate = p.rate;
  // 1–2. Cut in the middle of every gap; pieces shorter than 20 ms are dropped.
  const cuts = a
    .gaps(c.source, c.sourceStart, c.length)
    .map((g) => Math.floor((g.start + g.end) / 2))
    .filter((x) => x > c.sourceStart && x < c.sourceStart + c.length);
  const edges = [c.sourceStart, ...cuts, c.sourceStart + c.length];
  const windows: { from: number; to: number }[] = [];
  for (let k = 0; k + 1 < edges.length; k++) if (edges[k + 1]! - edges[k]! >= ms(rate, 20)) windows.push({ from: edges[k]!, to: edges[k + 1]! });
  const out: PlannedPiece[] = [];
  let prevEnd = -Infinity; // the previous piece's audible end on the timeline, after its move
  for (const w of windows) {
    const at = c.start + (w.from - c.sourceStart);
    // 3. The hit and where the sound ends.
    const hitSrc = a.onsets(c.source, w.from, w.to - w.from, QUANTIZE_RISE_DB)[0]?.at ?? w.from;
    const endSrc = a.audibleEnd(c.source, w.from, w.to - w.from);
    const hit = c.start + (hitSrc - c.sourceStart);
    // 4. Towards the nearest eighth line by the strength.
    let move = Math.round(strength * (eighthLine(rate, hit) - hit));
    let start = Math.max(0, at + move);
    move = start - at;
    // 5. Never into the previous note's tail: its audible end plus 15 ms.
    let collision = false;
    const earliest = prevEnd + ms(rate, 15);
    if (start < earliest) {
      start = earliest;
      move = start - at;
      collision = true;
    }
    out.push({ sourceStart: w.from, length: w.to - w.from, start, moved: move, collision });
    prevEnd = endSrc > w.from ? start + (endSrc - w.from) : start;
  }
  // 6. An earlier piece that now overlaps the next is shortened to the next one's start.
  return out.map((x, k) => {
    const next = out[k + 1];
    return next && x.start + x.length > next.start ? { ...x, length: Math.max(1, next.start - x.start) } : x;
  });
}

/**
 * Apply plans: each clip is replaced by one clip per piece (same source, gain and name), every set
 * the clip was in holds all its pieces, and the pieces of a clip become a set named after it in
 * the first tier in which none of them is in a set (p. 26, steps 6–7). One edit for all clips.
 */
export function applyQuantize(p: Project, plans: ReadonlyMap<string, readonly PlannedPiece[]>): Edit & { readonly tiers?: readonly number[]; readonly pieces?: number } {
  let q = p;
  const tiers: number[] = [];
  let count = 0;
  for (const [clipId, pieces] of plans) {
    const f = findClip(q, clipId);
    if (!f) return refuse("That clip is no longer in the project.");
    if (pieces.length === 0) return refuse(`${f.clip.name} has nothing loud enough to quantize.`);
    const c = f.clip;
    const made: Clip[] = [];
    pieces.forEach((x, k) => {
      let id = c.id;
      if (k > 0) {
        const [nid, r] = takeId(q, "c");
        q = r;
        id = nid;
      }
      const first = k === 0;
      const last = k === pieces.length - 1;
      made.push({
        ...c,
        id,
        sourceStart: samples(x.sourceStart),
        start: samples(x.start),
        length: samples(x.length),
        fadeIn: first ? c.fadeIn : null,
        fadeOut: last ? c.fadeOut : null,
        fadeInOffset: samples(first ? c.fadeInOffset : 0),
        fadeOutOffset: samples(last ? c.fadeOutOffset : 0),
      });
    });
    const track = q.tracks[f.ti]!;
    const clips = track.clips.flatMap((x) => (x.id === c.id ? made : [x]));
    q = inheritSets(replaceTrack(q, f.ti, { ...track, clips }), c.id, made.slice(1).map((x) => x.id));
    count += made.length;
    if (made.length >= 2) {
      const s = makeSet(q, made.map((x) => x.id), 1, c.name);
      if (s.ok) {
        q = s.project;
        tiers.push(s.tier!);
      }
    }
  }
  return { ...done(bump(q)), tiers, pieces: count };
}

/** Where the biggest move lands, to play the area around it. */
export function biggestMove(plans: ReadonlyMap<string, readonly PlannedPiece[]>): PlannedPiece | null {
  let best: PlannedPiece | null = null;
  for (const pieces of plans.values()) for (const x of pieces) if (!best || Math.abs(x.moved) > Math.abs(best.moved)) best = x;
  return best;
}

