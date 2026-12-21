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
  /** Tempo nodes set with K and ⌘K, by position. Absent or empty: the grid as found or typed. */
  readonly nodes?: readonly TempoNode[];
  /** Time-signature changes after bar 1, by bar. */
  readonly meters?: readonly MeterChange[];
  /** Key changes after the start, by sample; `key` is the key from the start. */
  readonly keys?: readonly KeyChange[];
  /** The swing of each found beat's interval, from Grid to beat; absent: `swing` everywhere. */
  readonly swings?: readonly number[];
  /** Swing nodes, by sample: the swing curve passes through each. */
  readonly swingNodes?: readonly SwingNode[];
}

export interface Meter {
  readonly beats: number;
  readonly unit: 2 | 4 | 8;
}

/** A tempo node (owner's notes, 2026-12-10: "highlighting a transient and pressing K will set a
 *  fixed node on the continuous tempo-curve as representing a particular beat or subdivision"):
 *  the grid position `pos`, in beats from bar 1's first beat (whole for a beat, a fraction for a
 *  subdivision or a tuplet), falls exactly at sample `at`. Between nodes the grid stretches. */
export interface TempoNode {
  readonly pos: number;
  readonly at: number;
}

/** A change of time signature from the first beat of bar `bar` (2 or later); bar 1 and the
 *  pre-roll take the grid's own metre (owner's notes, 2026-12-10: "blocks representing time
 *  signatures, which the user can alter by typing in the fraction"). */
export interface MeterChange {
  readonly bar: number;
  readonly beats: number;
  readonly unit: 2 | 4 | 8;
}

/** A key from sample `at` until the next change (owner's notes, 2026-12-10: "Chords and Key are
 *  represented as blocks on their respective lanes"); null is no key. */
export interface KeyChange {
  readonly at: number;
  readonly key: string | null;
}

/** A swing node: the swing at sample `at`, 0.5 (straight) to 0.75 (owner's notes, 2026-12-10:
 *  "As with tempo, the user can add nodes"). */
export interface SwingNode {
  readonly at: number;
  readonly swing: number;
}

/** The keys the key lane names: major and minor on every root, with both spellings of each black
 *  key (G♯ minor and A♭ minor are both there). */
export const KEY_NAMES: readonly string[] = ["C", "C♯", "D♭", "D", "D♯", "E♭", "E", "F", "F♯", "G♭", "G", "G♯", "A♭", "A", "A♯", "B♭", "B"].flatMap((n) => [`${n} major`, `${n} minor`]);

/** Read a typed key: "A minor", "Am", "a min", "F#m", "Eb", "E♭ major". Null when it does not
 *  read as one the lane names. */
export function parseKey(text: string): string | null {
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(m|min|minor|-|maj|major|M)?\s*$/.exec(text);
  if (!m) return null;
  const root = m[1]!.toUpperCase() + (m[2] === "#" || m[2] === "♯" ? "♯" : m[2] === "b" || m[2] === "♭" ? "♭" : "");
  const q = m[3] ?? "";
  const minor = q === "m" || q === "min" || q === "minor" || q === "-" || (q === "" && m[1] === m[1]!.toLowerCase() && m[1] !== m[1]!.toUpperCase());
  const name = `${root} ${minor ? "minor" : "major"}`;
  return KEY_NAMES.includes(name) ? name : null;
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

/** One stretch of bars in one metre: from bar `bar`, whose first beat is beat index `beat`. */
export interface MeterSegment {
  readonly bar: number;
  readonly beat: number;
  readonly beats: number;
  readonly unit: 2 | 4 | 8;
}

const segCache = new WeakMap<Grid, readonly MeterSegment[]>();

/** The grid's stretches of metre, from bar 1 on (the pre-roll takes the first one's). */
export function meterSegments(p: { readonly grid: Grid }): readonly MeterSegment[] {
  const g = p.grid;
  const hit = segCache.get(g);
  if (hit) return hit;
  const m = g.meter ?? { beats: GRID_BEATS_PER_BAR, unit: 4 as const };
  const out: MeterSegment[] = [{ bar: 1, beat: g.bar1 ?? 0, beats: m.beats, unit: m.unit }];
  for (const c of [...(g.meters ?? [])].sort((a, b) => a.bar - b.bar)) {
    const prev = out[out.length - 1]!;
    if (!Number.isInteger(c.bar) || c.bar <= prev.bar) continue;
    out.push({ bar: c.bar, beat: prev.beat + (c.bar - prev.bar) * prev.beats, beats: c.beats, unit: c.unit });
  }
  segCache.set(g, out);
  return out;
}

/** The bar a beat index falls in, numbered from bar 1 at `bar1`; before it 0, −1, −2… (no gap).
 *  Each stretch of bars counts in its own metre. */
export function barOfBeat(p: { readonly grid: Grid }, k: number): { bar: number; beat: number } {
  const segs = meterSegments(p);
  const first = segs[0]!;
  if (k < first.beat || segs.length === 1) {
    const n = first.beats;
    const rel = k - first.beat;
    const inBar = ((rel % n) + n) % n;
    return { bar: Math.floor(rel / n) + 1, beat: inBar + 1 };
  }
  let s = first;
  for (const x of segs) if (x.beat <= k) s = x;
  const rel = k - s.beat;
  return { bar: s.bar + Math.floor(rel / s.beats), beat: (rel % s.beats) + 1 };
}

/** The beat index on which a bar starts. */
export function barStart(p: { readonly grid: Grid }, bar: number): number {
  const segs = meterSegments(p);
  let s = segs[0]!;
  for (const x of segs) if (x.bar <= bar) s = x;
  return s.beat + (bar - s.bar) * s.beats;
}

/** The metre of a bar: its beats and the note that is one beat. */
export function meterOfBar(p: { readonly grid: Grid }, bar: number): Meter {
  const segs = meterSegments(p);
  let s = segs[0]!;
  for (const x of segs) if (x.bar <= bar) s = x;
  return { beats: s.beats, unit: s.unit };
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

/** The grid as found or typed, before tempo nodes: between two beats time is linear; outside the
 *  list the nearest interval is extended (p. 25, "Interpolation"). */
function baseTime(p: Timed, b: number): number {
  const a = p.grid.beats;
  if (!a || a.length < 2) return (p.grid.origin ?? 0) + b * ((60 / gridBpm(p)) * p.rate);
  const last = a.length - 1;
  const i = b < 0 ? 0 : b >= last ? last - 1 : Math.floor(b);
  return a[i]! + (b - i) * (a[i + 1]! - a[i]!);
}

/** The time, in samples (a real number), of a beat position: beat 0 is the first line, 1.5 is
 *  halfway through the second beat. Tempo nodes stretch the grid so each falls on its sample. */
export function beatTime(p: Timed, b: number): number {
  const m = nodeMap(p);
  return baseTime(p, m ? m.r(b) : b);
}

/** The beat position of a time: the inverse of `beatTime`. */
export function beatAt(p: Timed, t: number): number {
  const m = nodeMap(p);
  const x = baseAt(p, t);
  return m ? m.inv(x) : x;
}

function baseAt(p: Timed, t: number): number {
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
export function subdivisions(swing: number, subs: 1 | 2 | 4 | 8): number[] {
  if (subs === 1) return [0];
  if (subs === 2) return [0, swing];
  if (subs === 4) return [0, swing / 2, swing, swing + (1 - swing) / 2];
  const late = (1 - swing) / 4;
  return [0, swing / 4, swing / 2, (3 * swing) / 4, swing, swing + late, swing + 2 * late, swing + 3 * late];
}

export type LineChoice = "nearest" | "earlier" | "later";

/** The eighth line nearest to t, or the one at or before it, or the one at or after it, in
 *  whole samples, never before zero. Eighths are the magnet's resolution (p. 21); on a grid
 *  that swings, the off-beat eighth sits at the swing. */
export function eighthLine(p: Timed, t: number, choice: LineChoice = "nearest"): number {
  return gridLine(p, t, choice, 2);
}

/** The same for the lines of any subdivision of the beat. */
export function gridLine(p: Timed, t: number, choice: LineChoice, subs: 1 | 2 | 4 | 8): number {
  const k = Math.floor(beatAt(p, t));
  const lines: number[] = [];
  for (let b = k - 1; b <= k + 2; b++) {
    for (const f of subdivisions(swingAt(p, b), subs)) {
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

/** "2.3+", the bar and beat of a time with a plus when it falls past the beat's line (an
 *  off-beat), as the lanes and the position readout write it: for a place a clip lands on. */
export function barBeatAt(p: Timed, t: number): string {
  const { bar, beat, past } = barAndBeat(p, t);
  return `${barName(bar)}.${beat}${past ? "+" : ""}`;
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
  if (nodeMap(p)) {
    const k = Math.floor(beatAt(p, t));
    return (60 * p.rate * 8) / (beatTime(p, k + 4) - beatTime(p, k - 4));
  }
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

// ---------------------------------------------------------------------------------------------
// Tempo nodes (owner's notes, 2026-12-10). The grid with nodes is the grid as found or typed,
// read through a map in beat space that passes through every node: one node shifts the grid so
// its beat falls on its hit; two stretch it evenly between them and on either side; more bend it
// smoothly (a monotone cubic through the nodes, so the tempo has no jumps and never runs back).

/** A monotone cubic through points (x rising, y rising), carried on straight past the ends. */
export interface Monotone {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly ms: readonly number[];
}

/** The slopes of a monotone cubic through the points (Fritsch and Carlson; the ends take the
 *  slope of their interval, so the straight lines past them meet the curve smoothly). */
export function monotone(xs: readonly number[], ys: readonly number[]): Monotone {
  const n = xs.length;
  if (n === 1) return { xs, ys, ms: [1] };
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    h.push(xs[i + 1]! - xs[i]!);
    d.push((ys[i + 1]! - ys[i]!) / h[i]!);
  }
  const ms: number[] = [d[0]!];
  for (let i = 1; i + 1 < n; i++) {
    const a = d[i - 1]!;
    const b = d[i]!;
    if (a * b <= 0) ms.push(0);
    else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      ms.push((w1 + w2) / (w1 / a + w2 / b));
    }
  }
  ms.push(d[n - 2]!);
  return { xs, ys, ms };
}

/** The value of a monotone cubic at x, and its slope. */
export function monotoneAt(m: Monotone, x: number): { y: number; dy: number } {
  const { xs, ys, ms } = m;
  const n = xs.length;
  if (x <= xs[0]!) return { y: ys[0]! + (x - xs[0]!) * ms[0]!, dy: ms[0]! };
  if (x >= xs[n - 1]!) return { y: ys[n - 1]! + (x - xs[n - 1]!) * ms[n - 1]!, dy: ms[n - 1]! };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  const h = xs[hi]! - xs[lo]!;
  const u = (x - xs[lo]!) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const y = (2 * u3 - 3 * u2 + 1) * ys[lo]! + (u3 - 2 * u2 + u) * h * ms[lo]! + (-2 * u3 + 3 * u2) * ys[hi]! + (u3 - u2) * h * ms[hi]!;
  const dy = ((6 * u2 - 6 * u) * ys[lo]! + (3 * u2 - 4 * u + 1) * h * ms[lo]! + (-6 * u2 + 6 * u) * ys[hi]! + (3 * u2 - 2 * u) * h * ms[hi]!) / h;
  return { y, dy };
}

/** The x where a rising monotone cubic reaches y (bisection, to well under a millionth). */
export function monotoneInv(m: Monotone, y: number): number {
  const { xs, ys, ms } = m;
  const n = xs.length;
  if (y <= ys[0]!) return xs[0]! + (y - ys[0]!) / ms[0]!;
  if (y >= ys[n - 1]!) return xs[n - 1]! + (y - ys[n - 1]!) / ms[n - 1]!;
  let i = 0;
  while (i + 2 < n && ys[i + 1]! <= y) i++;
  let lo = xs[i]!;
  let hi = xs[i + 1]!;
  for (let k = 0; k < 60 && hi - lo > 1e-12; k++) {
    const mid = (lo + hi) / 2;
    if (monotoneAt(m, mid).y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

interface NodeMap {
  /** The base grid's position for a beat position. */
  r(b: number): number;
  /** Its slope. */
  dr(b: number): number;
  /** The beat position for a base position. */
  inv(x: number): number;
}

const mapCache = new WeakMap<Grid, { readonly rate: number; readonly map: NodeMap | null }>();

/** The grid's node map, or null when it has no tempo nodes. Nodes out of order (only in a file
 *  edited by hand) are left out. */
function nodeMap(p: Timed): NodeMap | null {
  const g = p.grid;
  if (!g.nodes || g.nodes.length === 0) return null;
  const hit = mapCache.get(g);
  if (hit && hit.rate === p.rate) return hit.map;
  const one = g.bar1 ?? 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const n of [...g.nodes].sort((a, b) => a.pos - b.pos)) {
    const x = one + n.pos;
    const y = baseAt(p, n.at);
    if (xs.length && (x <= xs[xs.length - 1]! || y <= ys[ys.length - 1]!)) continue;
    xs.push(x);
    ys.push(y);
  }
  let map: NodeMap | null = null;
  if (xs.length === 1) {
    const d = ys[0]! - xs[0]!;
    map = { r: (b) => b + d, dr: () => 1, inv: (x) => x - d };
  } else if (xs.length > 1) {
    const m = monotone(xs, ys);
    map = { r: (b) => monotoneAt(m, b).y, dr: (b) => monotoneAt(m, b).dy, inv: (x) => monotoneInv(m, x) };
  }
  mapCache.set(g, { rate: p.rate, map });
  return map;
}

/** How far the tempo curve is smoothed, in beats (one standard deviation): "a continuous function
 *  inferred from the main time difference between the main transients" (owner's notes,
 *  2026-12-10), so a few milliseconds of human timing do not make it jump. */
export const TEMPO_SMOOTH_BEATS = 1.5;

/** Samples per beat of the grid as found, smoothed around a base position. */
function smoothBeat(p: Timed, x: number): number {
  const a = p.grid.beats;
  if (!a || a.length < 2) return (60 / gridBpm(p)) * p.rate;
  const n = a.length - 1;
  const reach = 4 * TEMPO_SMOOTH_BEATS;
  const i0 = Math.max(0, Math.floor(x - 0.5 - reach));
  const i1 = Math.min(n - 1, Math.ceil(x - 0.5 + reach));
  if (i1 < i0) return x < 0 ? a[1]! - a[0]! : a[n]! - a[n - 1]!;
  let sw = 0;
  let sd = 0;
  for (let i = i0; i <= i1; i++) {
    const z = (i + 0.5 - x) / TEMPO_SMOOTH_BEATS;
    const w = Math.exp(-0.5 * z * z);
    sw += w;
    sd += w * (a[i + 1]! - a[i]!);
  }
  return sw > 1e-12 ? sd / sw : x < 0 ? a[1]! - a[0]! : a[n]! - a[n - 1]!;
}

/** The tempo curve at a time, in bpm: continuous, never steps (owner's notes, 2026-12-10). A
 *  straight grid reads its tempo; a grid from Grid to beat reads the band's beats smoothed over
 *  about four of them; nodes stretch it exactly as they stretch the lines. */
export function tempoCurve(p: Timed, t: number): number {
  const m = nodeMap(p);
  const b = beatAt(p, t);
  const x = m ? m.r(b) : b;
  return (60 * p.rate) / (smoothBeat(p, x) * (m ? m.dr(b) : 1));
}

// ---------------------------------------------------------------------------------------------
// Swing (owner's notes, 2026-12-10): a curve that Grid to beat fills beat by beat and swing nodes
// bend; each beat's lines sit at its own swing.

/** The swing as found or typed at a base position: Grid to beat's per-beat swing, joined in
 *  straight lines between the middles of the beats, or the one typed swing. */
function baseSwing(p: Timed, x: number): number {
  const s = p.grid.swings;
  if (!s || s.length === 0) return p.grid.swing;
  const c = x - 0.5;
  if (c <= 0) return s[0]!;
  if (c >= s.length - 1) return s[s.length - 1]!;
  const i = Math.floor(c);
  return s[i]! + (c - i) * (s[i + 1]! - s[i]!);
}

const swingCache = new WeakMap<Grid, { readonly rate: number; readonly ats: readonly number[]; readonly fix: Monotone | null; readonly one: number | null }>();

/** The swing nodes' corrections to the swing as found: a smooth curve through them, held at the
 *  first and last node's beyond them. */
function swingFix(p: Timed): { readonly ats: readonly number[]; readonly fix: Monotone | null; readonly one: number | null } | null {
  const g = p.grid;
  if (!g.swingNodes || g.swingNodes.length === 0) return null;
  const hit = swingCache.get(g);
  if (hit && hit.rate === p.rate) return hit;
  const nodes = [...g.swingNodes].sort((a, b) => a.at - b.at).filter((n, i, all) => i === 0 || n.at > all[i - 1]!.at);
  const m = nodeMap(p);
  const ats = nodes.map((n) => n.at);
  const cs = nodes.map((n) => {
    const b = beatAt(p, n.at);
    return n.swing - baseSwing(p, m ? m.r(b) : b);
  });
  const out = { rate: p.rate, ats, fix: nodes.length > 1 ? monotone(ats, cs) : null, one: nodes.length === 1 ? cs[0]! : null };
  swingCache.set(g, out);
  return out;
}

function fixAt(p: Timed, t: number): number {
  const f = swingFix(p);
  if (!f) return 0;
  if (f.one !== null) return f.one;
  const m = f.fix!;
  // Held beyond the first and last node, as an automation lane holds its end points.
  const x = Math.min(m.xs[m.xs.length - 1]!, Math.max(m.xs[0]!, t));
  return monotoneAt(m, x).y;
}

const clampSwing = (x: number) => Math.min(SWING_MAX, Math.max(SWING_MIN, x));

/** The swing curve at a time (0.5 straight to 0.75): what the swing lane draws and reads out. */
export function swingCurve(p: Timed, t: number): number {
  if (!p.grid.swings?.length && !p.grid.swingNodes?.length) return p.grid.swing;
  const m = nodeMap(p);
  const b = beatAt(p, t);
  return clampSwing(baseSwing(p, m ? m.r(b) : b) + fixAt(p, t));
}

/** The swing of beat k's interval (where its off-beat eighth sits): the curve at the beat's
 *  middle. Without per-beat swing or nodes, the grid's one swing. */
export function swingAt(p: Timed, k: number): number {
  if (!p.grid.swings?.length && !p.grid.swingNodes?.length) return p.grid.swing;
  return swingCurve(p, beatTime(p, Math.floor(k) + 0.5));
}

// ---------------------------------------------------------------------------------------------
// Keys (owner's notes, 2026-12-10): the key from the start, then changes, each until the next.

/** The key at a time, or null. */
export function keyAt(p: { readonly grid: Grid }, t: number): string | null {
  let k = p.grid.key ?? null;
  for (const c of [...(p.grid.keys ?? [])].sort((a, b) => a.at - b.at)) if (c.at <= t) k = c.key;
  return k;
}

/** The key lane's blocks up to `end`: each key's stretch, keys only (no-key stretches are gaps). */
export function keyBlocks(p: { readonly grid: Grid }, end: number): { readonly at: number; readonly end: number; readonly key: string; readonly first: boolean }[] {
  const changes = [{ at: 0, key: p.grid.key ?? null }, ...[...(p.grid.keys ?? [])].filter((c) => c.at > 0).sort((a, b) => a.at - b.at)];
  const out: { at: number; end: number; key: string; first: boolean }[] = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]!;
    const to = Math.max(c.at + 1, i + 1 < changes.length ? changes[i + 1]!.at : end);
    if (c.key !== null) out.push({ at: c.at, end: to, key: c.key, first: i === 0 });
  }
  return out;
}
