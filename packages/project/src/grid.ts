// The grid (draft pp. 17, 21, 24–25). It starts straight at 100 bpm in 4/4; Follow the music
// replaces its beat list with the beats the band played. Everything that reads time (the
// magnet, Snap, Quantize, the ruler, the lines) asks this module, so one press of Follow the
// music changes them all at once.

export const GRID_BPM = 100;
export const GRID_BEATS_PER_BAR = 4;
/** Swing is kept between straight and a hard shuffle (p. 25, step 8). */
export const SWING_MIN = 0.5;
export const SWING_MAX = 0.75;

/** The grid a project keeps (p. 25, "What is applied"). */
export interface Grid {
  /** Beat times in whole samples, rising, at least two; null is the straight 100 bpm grid. */
  readonly beats: readonly number[] | null;
  /** Where the eighth sits inside a beat, 0.5 (straight) to 0.75. */
  readonly swing: number;
  /** True once Follow the music has set the beats. */
  readonly conformed: boolean;
  /** The channel's name the beats were found on, for the status line. */
  readonly follows: string | null;
  /** Indices of beats the tracker doubted (p. 25, step 7). */
  readonly doubt: readonly number[];
  /** The tracker's confidence for each found beat, 0 to 1. */
  readonly conf: readonly number[];
  /** Beats moved by hand, which hold still (p. 25). None until hand correction exists. */
  readonly pins: readonly number[];
  /** The straight grid's tempo, typed by the user (owner's notes, 2026-12-09). Absent: 100. */
  readonly bpm?: number;
  /** Beats in a bar and the note that is one beat: 4/4, 3/4, 6/8… Absent: 4/4. */
  readonly meter?: Meter;
  /** The beat on which bar 1 starts. Bars before it are numbered 0, −1, −2 (owner's notes,
   *  2026-12-09: room for a pre-roll before the first bar). Absent: 0, as files before format 20. */
  readonly bar1?: number;
  /** The song's key as the user names it, such as "A minor"; absent or null is not set. */
  readonly key?: string | null;
  /** Where a straight grid's beat 0 falls, in samples (may be below zero): a typed tempo keeps
   *  bar 1 where it was by moving this. Absent: 0. */
  readonly origin?: number;
}

export interface Meter {
  readonly beats: number;
  readonly unit: 2 | 4 | 8;
}

/** Bars of pre-roll before bar 1 on a new project's straight grid. */
export const PRE_ROLL_BARS = 2;
export const GRID_BPM_MIN = 30;
export const GRID_BPM_MAX = 300;
export const METER_BEATS_MAX = 16;

export const STRAIGHT_GRID: Grid = { beats: null, swing: SWING_MIN, conformed: false, follows: null, doubt: [], conf: [], pins: [], bar1: PRE_ROLL_BARS * GRID_BEATS_PER_BAR };

/** Beats in a bar of the project's metre. */
export function beatsPerBar(p: { readonly grid: Grid }): number {
  return p.grid.meter?.beats ?? GRID_BEATS_PER_BAR;
}

/** The straight grid's tempo. */
export function gridBpm(p: { readonly grid: Grid }): number {
  return p.grid.bpm ?? GRID_BPM;
}

/** The bar a beat index falls in, numbered from bar 1 at `bar1`; before it 0, −1, −2… (no gap). */
export function barOfBeat(p: { readonly grid: Grid }, k: number): { bar: number; beat: number } {
  const n = beatsPerBar(p);
  const rel = k - (p.grid.bar1 ?? 0);
  const inBar = ((rel % n) + n) % n;
  return { bar: Math.floor(rel / n) + 1, beat: inBar + 1 };
}

/** What the grid functions read from a project. */
export interface Timed {
  readonly rate: number;
  readonly grid: Grid;
}

/** One beat in samples on the straight grid (a whole number at 44.1 and 48 kHz). */
export function beatLength(rate: number): number {
  return (60 / GRID_BPM) * rate;
}

/** The time, in samples (a real number), of a beat position: beat 0 is the first line, 1.5 is
 *  halfway through the second beat. Between two beats time is linear; outside the list the
 *  nearest interval is extended (p. 25, "Interpolation"). */
export function beatTime(p: Timed, b: number): number {
  const a = p.grid.beats;
  if (!a || a.length < 2) return (p.grid.origin ?? 0) + b * ((60 / gridBpm(p)) * p.rate);
  const last = a.length - 1;
  const i = b < 0 ? 0 : b >= last ? last - 1 : Math.floor(b);
  return a[i]! + (b - i) * (a[i + 1]! - a[i]!);
}

/** The beat position of a time: the inverse of `beatTime`. */
export function beatAt(p: Timed, t: number): number {
  const a = p.grid.beats;
  if (!a || a.length < 2) return (t - (p.grid.origin ?? 0)) / ((60 / gridBpm(p)) * p.rate);
  const last = a.length - 1;
  let i: number;
  if (t < a[0]!) i = 0;
  else if (t >= a[last]!) i = last - 1;
  else {
    // The last beat at or before t.
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (a[mid]! <= t) lo = mid;
      else hi = mid;
    }
    i = lo;
  }
  return i + (t - a[i]!) / (a[i + 1]! - a[i]!);
}

/** Where the lines fall inside a beat at a subdivision (p. 25, "Lines at each zoom"): the
 *  eighth at the swing, sixteenths at half that, at the swing, and halfway from the swing to the
 *  next beat. */
export function subdivisions(swing: number, subs: 1 | 2 | 4): number[] {
  if (subs === 1) return [0];
  if (subs === 2) return [0, swing];
  return [0, swing / 2, swing, swing + (1 - swing) / 2];
}

export type LineChoice = "nearest" | "earlier" | "later";

/** The eighth line nearest to t, or the one at or before it, or the one at or after it, in
 *  whole samples, never before zero. Eighths are the magnet's resolution (p. 21); on a grid
 *  that swings, the off-beat eighth sits at the swing. */
export function eighthLine(p: Timed, t: number, choice: LineChoice = "nearest"): number {
  const k = Math.floor(beatAt(p, t));
  const lines: number[] = [];
  for (let b = k - 1; b <= k + 2; b++) {
    for (const f of subdivisions(p.grid.swing, 2)) {
      const x = Math.round(beatTime(p, b + f));
      if (x >= 0) lines.push(x);
    }
  }
  if (lines.length === 0) return 0;
  if (choice === "earlier") {
    const below = lines.filter((x) => x <= t);
    return below.length ? Math.max(...below) : Math.min(...lines);
  }
  if (choice === "later") {
    const above = lines.filter((x) => x >= t);
    return above.length ? Math.min(...above) : Math.max(...lines);
  }
  let best = lines[0]!;
  for (const x of lines) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
  return best;
}

/** "2.3", the bar and beat of a time, for ghost labels. */
export function barBeat(p: Timed, t: number): string {
  const { bar, beat } = barAndBeat(p, t);
  return `${barName(bar)}.${beat}`;
}

/** A bar's number as shown: a true minus sign before the pre-roll's bars. */
export function barName(bar: number): string {
  return bar < 0 ? `−${-bar}` : String(bar);
}

/** The bar (from 1) and beat in the bar (1 to 4) a time falls in, and whether it is past the
 *  beat's line. */
export function barAndBeat(p: Timed, t: number): { bar: number; beat: number; past: boolean } {
  const b = beatAt(p, t);
  const whole = Math.floor(b + 1e-9);
  return { ...barOfBeat(p, whole), past: b - whole > 1e-6 };
}

/** Where bar 1 starts, in samples (never before zero). */
export function barOneTime(p: Timed): number {
  return Math.max(0, Math.round(beatTime(p, p.grid.bar1 ?? 0)));
}

/** The tempo around a time, read over up to eight beats so a few ms of human timing do not
 *  make it jump (the tempo readout; owner's notes, 2026-12-09). */
export function tempoAround(p: Timed, t: number): number {
  const a = p.grid.beats;
  if (!a || a.length < 2) return gridBpm(p);
  const k = Math.floor(beatAt(p, t));
  const i0 = Math.max(0, Math.min(a.length - 2, k - 4));
  const i1 = Math.min(a.length - 1, i0 + 8);
  return (60 * p.rate * (i1 - i0)) / (a[i1]! - a[i0]!);
}

/** The tempo in bpm of the beat interval a time falls in. */
export function tempoAt(p: Timed, t: number): number {
  const k = Math.floor(beatAt(p, t));
  const d = beatTime(p, k + 1) - beatTime(p, k);
  return (60 * p.rate) / d;
}
