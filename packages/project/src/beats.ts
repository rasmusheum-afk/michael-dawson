// Correcting a beat by hand (draft p. 25, "What the grid does afterwards"): drag a beat's tick in
// the tempo lane. A plain drag moves that line and lets its neighbours follow, weighted by a
// Gaussian of 2.2 beats, except pinned lines; ⇧ moves every later line by the same amount; ⌥
// moves only that line. Lines stay at least 120 ms apart. A moved line becomes a pin, and pins
// hold still. A straight grid is first written out as its beat list, so it can be bent too.
import { beatTime, type Grid } from "./grid.ts";
import { bump, done, refuse, type Edit, type Project } from "./model.ts";
import { projectLength } from "./resolve.ts";

/** How far a plain drag reaches: the neighbours' Gaussian, in beats (p. 25). */
export const BEAT_FOLLOW_SPREAD = 2.2;
/** Lines are kept at least this far apart (p. 25). */
export const BEAT_MIN_GAP_MS = 120;
/** Neighbours beyond this many beats do not move (the Gaussian is under 0.2 % there). */
const REACH = 8;
/** The written-out list covers the project and at least this many beats (p. 25, step 9). */
const MIN_BEATS = 60;

export type BeatMove = "follow" | "later" | "only";

/** The grid's beat list, written out far enough to hold beat `upTo` and the whole project. */
export function beatList(p: Project, upTo = 0): number[] {
  const have = p.grid.beats;
  const end = projectLength(p);
  let n = have && have.length >= 2 ? have.length : 0;
  while (n < MIN_BEATS || n <= upTo + REACH + 1 || beatTime(p, n - 1) < end) n++;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(beatTime(p, i)));
  return out;
}

function moved(list: readonly number[], pins: ReadonlySet<number>, i: number, d: number, how: BeatMove): number[] {
  return list.map((t, j) => {
    if (j === i) return Math.round(t + d);
    if (how === "only") return t;
    if (how === "later") return j > i ? Math.round(t + d) : t;
    if (pins.has(j) || Math.abs(j - i) > REACH) return t;
    const z = (j - i) / BEAT_FOLLOW_SPREAD;
    return Math.round(t + d * Math.exp(-0.5 * z * z));
  });
}

/** The lines that moved keep their distance from their neighbours (lines that did not move are
 *  left as they were, even if an earlier list had them closer). */
function spaced(list: readonly number[], base: readonly number[], gap: number): boolean {
  if (list[0]! < 0) return false;
  for (let j = 1; j < list.length; j++) {
    if (list[j] === base[j] && list[j - 1] === base[j - 1]) continue;
    if (list[j]! - list[j - 1]! < gap) return false;
  }
  return true;
}

/** The grid with its tempo nodes written into its beat list: the lines stay exactly where they
 *  are, the nodes go, and the beats they held become pins, which hold still when a beat is
 *  dragged. A grid without nodes comes back as it is. */
export function bakeNodes(p: Project, upTo = 0): Grid {
  const g = p.grid;
  if (!g.nodes || g.nodes.length === 0) return g;
  const beats = beatList(p, upTo);
  const one = g.bar1 ?? 0;
  const held = g.nodes.filter((n) => Math.abs(n.pos - Math.round(n.pos)) < 1e-9).map((n) => one + Math.round(n.pos)).filter((i) => i >= 0 && i < beats.length);
  const { nodes: _gone, ...rest } = g;
  void _gone;
  return { ...rest, beats, pins: [...new Set([...g.pins, ...held])].sort((a, b) => a - b) };
}

/** Move beat `index` so it falls at sample `to` (one undo step). The move is shortened to what
 *  keeps every line 120 ms from the next; a move that cannot go anywhere is refused. Tempo nodes
 *  are written into the beat list first (their beats become pins). */
export function moveBeat(p0: Project, index: number, to: number, how: BeatMove = "follow"): Edit {
  if (!Number.isSafeInteger(index) || index < 0 || index > beatList(p0).length + 10_000) return refuse("That beat is not on the grid.");
  const p = p0.grid.nodes?.length ? { ...p0, grid: bakeNodes(p0, index) } : p0;
  const list = beatList(p, index);
  const pins = new Set(p.grid.pins);
  const d = Math.round(to) - list[index]!;
  if (d === 0) return refuse("The beat is already there.");
  const gap = Math.round((BEAT_MIN_GAP_MS / 1000) * p.rate);
  // The largest part of the move that keeps the lines apart, found by halving.
  let lo = 0;
  let hi = 1;
  if (!spaced(moved(list, pins, index, d, how), list, gap)) {
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (spaced(moved(list, pins, index, d * mid, how), list, gap)) lo = mid;
      else hi = mid;
    }
    hi = lo;
  }
  // Rounded toward zero, then checked again, so rounding never closes a gap by a sample.
  let use = Math.trunc(d * hi);
  while (use !== 0 && !spaced(moved(list, pins, index, use, how), list, gap)) use -= Math.sign(use);
  if (use === 0) return refuse(`Beats stay at least ${BEAT_MIN_GAP_MS} ms apart, so this one cannot move further that way.`);
  const beats = moved(list, pins, index, use, how);
  const grid: Grid = {
    ...p.grid,
    beats,
    // The hand-moved line holds still from now on and is no longer in doubt.
    pins: [...new Set([...p.grid.pins, index])].sort((a, b) => a - b),
    doubt: p.grid.doubt.filter((x) => x !== index),
  };
  return done(bump({ ...p, grid }));
}
