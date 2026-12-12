// Pitch's graph, after the owner's pitch graph artifact ("Loom P: pitch graph", attachment of
// 2026-12-10, read as the «Pitch» artifact; docs/spec/gaps.md, "Pitch after the pitch graph
// artifact"). Pure helpers the window draws with: how far each moment of the trace is from what it
// should be (the artifact's recolor), the chords under it, the song's bars and beats, the curve
// between its points (the artifact's cEval) and the sung pitch a point snaps to (its snapM).
import { barName, barOfBeat, beatAt, beatTime, chordsOf, parseChord, subdivisions, swingAt, type Project } from "@md/project";

/** Just intervals above a root, in cents (the artifact's JI). */
export const JI = [0, 111.73, 203.91, 315.64, 386.31, 498.04, 590.22, 701.96, 813.69, 884.36, 1017.6, 1088.27] as const;
/** Note names as the artifact writes them. */
export const PCN = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;
/** The chord qualities the artifact offers, in its order. */
export const QUALITIES = ["maj", "min", "dim", "aug", "sus2", "sus4", "6", "m6", "7", "maj7", "m7", "m7b5", "dim7", "9", "maj9", "m9", "11", "m11", "13", "maj13"] as const;
export type Quality = (typeof QUALITIES)[number];

export const mod = (a: number, n: number) => ((a % n) + n) % n;
/** "A3" for MIDI 57. */
export const noteName = (m: number) => `${PCN[mod(m, 12)]}${Math.floor(m / 12) - 1}`;
/** "C♯m7" from a root and a quality, as the artifact names a placed chord ("C" for C maj). */
export const chordSymbol = (root: number, q: Quality) => `${PCN[mod(root, 12)]}${q === "maj" ? "" : q}`;

/** The nearest of `targets` to `a`, in cents around the octave. */
export function dist(a: number, targets: readonly number[]): number {
  let best = Infinity;
  for (const t of targets) {
    const d = mod(a - t, 1200);
    best = Math.min(best, d, 1200 - d);
  }
  return best;
}

/** The artifact's hue for a distance in cents: green in tune, yellow at a quarter-step, red from 75. */
export const hueOf = (e: number) => (e <= 50 ? 120 - (60 * e) / 50 : e < 75 ? 60 - (60 * (e - 50)) / 25 : 0);

/** A chord block of the lane, read: project samples, root and allowed pitch classes. */
export interface GraphChord {
  readonly id: string;
  readonly from: number;
  readonly to: number;
  readonly symbol: string;
  readonly root: number;
  /** Tones and extensions, bit 0 = C. */
  readonly mask: number;
}

/** The lane's chords that overlap [from, to), in project samples. */
export function graphChords(p: Project, from: number, to: number): GraphChord[] {
  const out: GraphChord[] = [];
  for (const b of chordsOf(p)) {
    if (b.start + b.length <= from || b.start >= to) continue;
    const c = parseChord(b.symbol);
    if (c) out.push({ id: b.id, from: b.start, to: b.start + b.length, symbol: b.symbol, root: c.root, mask: c.tones | c.extensions });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** The chord sounding at `t` (project samples), or null. */
export function chordAt(chords: readonly GraphChord[], t: number): GraphChord | null {
  for (const c of chords) if (t >= c.from && t < c.to) return c;
  return null;
}

/** The chord's notes in cents within the octave: 12TET, or just from its root (the artifact's tgts). */
export function chordTargets(c: Pick<GraphChord, "root" | "mask">, ji: boolean): number[] {
  const out: number[] = [];
  for (let iv = 0; iv < 12; iv++) if (c.mask & (1 << mod(c.root + iv, 12))) out.push(mod(c.root * 100 + (ji ? JI[iv]! : iv * 100), 1200));
  return out;
}

/** The pitch class of the chord's tone nearest to `cents` (0–1200 above C), measured as the
 *  colours measure: by 12TET or by just intervals from the root. */
export function nearestTone(cents: number, c: Pick<GraphChord, "root" | "mask">, ji: boolean): number {
  let best = Infinity;
  let pc = c.root;
  for (let iv = 0; iv < 12; iv++) {
    const tone = mod(c.root + iv, 12);
    if (!(c.mask & (1 << tone))) continue;
    const e = dist(cents, [mod(c.root * 100 + (ji ? JI[iv]! : iv * 100), 1200)]);
    if (e < best) {
      best = e;
      pc = tone;
    }
  }
  return pc;
}

export interface TraceColours {
  /** Cents from what the frame should be (NaN where unvoiced). */
  readonly err: Float32Array;
  /** A neutral third over the chord's root (drawn blue). */
  readonly blue: Uint8Array;
  /** Off the chord: more than 75 cents from every chord tone, and not a neutral third. */
  readonly red: Uint8Array;
}

/** The artifact's recolor: each voiced frame against the nearest semitone, or under a chord
 *  against its tones (12TET or just), or against the note named for its stretch. `at(i)` is frame
 *  i's place in project samples; `named(i)` the note named over it, or null. */
export function colourTrace(raw: Float32Array, at: (i: number) => number, chords: readonly GraphChord[], named: (i: number) => number | null, ji: boolean): TraceColours {
  const n = raw.length;
  const err = new Float32Array(n).fill(Number.NaN);
  const blue = new Uint8Array(n);
  const red = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const m = raw[i]!;
    if (Number.isNaN(m)) continue;
    const mc = mod(m * 100, 1200);
    const ch = chordAt(chords, at(i));
    let e = Math.abs(mc / 100 - Math.round(mc / 100)) * 100;
    let b = false;
    if (ch) {
      const ov = named(i);
      if (ov !== null) {
        const pc = mod(ov, 12);
        if (ch.mask & (1 << pc)) e = dist(mc, [mod(ji ? ch.root * 100 + JI[mod(ov - ch.root, 12)]! : pc * 100, 1200)]);
      } else {
        e = dist(mc, chordTargets(ch, ji));
        const d3 = mod(mc - ch.root * 100, 1200);
        const lo = ji ? JI[3]! : 300;
        const hi = ji ? JI[4]! : 400;
        b = d3 > lo + 20 && d3 < hi - 20;
      }
      red[i] = e > 75 && !b ? 1 : 0;
    }
    err[i] = e;
    blue[i] = b ? 1 : 0;
  }
  return { err, blue, red };
}

/** The stretch of red frames around frame i. */
export function redRun(red: Uint8Array, i: number): [number, number] {
  let a = i;
  let b = i;
  while (a > 0 && red[a - 1]) a--;
  while (b < red.length - 1 && red[b + 1]) b++;
  return [a, b];
}

/** The sung (smoothed) pitch nearest frame i, within ten frames either side; null where there is
 *  none (the artifact's snapM). */
export function snapAt(smooth: Float32Array, i: number): number | null {
  for (let j = 0; j <= 10; j++) {
    for (const k of [i - j, i + j]) if (k >= 0 && k < smooth.length && !Number.isNaN(smooth[k]!)) return smooth[k]!;
  }
  return null;
}

/** The curve between its points: cubic Hermite segments with smooth automatic tangents (the
 *  artifact's cEval). Times in any unit; two points or more. */
export function curveAt(nd: readonly { readonly at: number; readonly m: number }[], t: number): number {
  const n = nd.length;
  let i = 0;
  while (i < n - 2 && nd[i + 1]!.at <= t) i++;
  const p0 = nd[Math.max(0, i - 1)]!;
  const p1 = nd[i]!;
  const p2 = nd[i + 1]!;
  const p3 = nd[Math.min(n - 1, i + 2)]!;
  const dt = p2.at - p1.at || 1e-6;
  const m1 = (p2.m - p0.m) / (p2.at - p0.at || 1e-6);
  const m2 = (p3.m - p1.m) / (p3.at - p1.at || 1e-6);
  const u = Math.min(1, Math.max(0, (t - p1.at) / dt));
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1.m + (u3 - 2 * u2 + u) * dt * m1 + (-2 * u3 + 3 * u2) * p2.m + (u3 - u2) * dt * m2;
}

/** A line of the song's grid in [from, to) (project samples): bars, beats and, with room, their
 *  subdivisions at the grid's swing. */
export interface BeatLine {
  readonly t: number;
  readonly kind: "bar" | "beat" | "sub";
  /** The bar's name ("1", "−1") on a bar line. */
  readonly bar?: string;
}

export function beatLines(p: Project, from: number, to: number, subs: 1 | 2 | 4): BeatLine[] {
  const k0 = Math.floor(beatAt(p, from)) - 1;
  const k1 = Math.ceil(beatAt(p, to)) + 1;
  const out: BeatLine[] = [];
  if (k1 - k0 > 2_000) return out;
  for (let k = k0; k <= k1; k++) {
    const t = beatTime(p, k);
    const bb = barOfBeat(p, k);
    if (t >= from && t < to) out.push(bb.beat === 1 ? { t, kind: "bar", bar: barName(bb.bar) } : { t, kind: "beat" });
    for (const f of subdivisions(swingAt(p, k), subs).slice(1)) {
      const ts = beatTime(p, k + f);
      if (ts >= from && ts < to) out.push({ t: ts, kind: "sub" });
    }
  }
  return out;
}

/** The beat line nearest `t` (project samples), where the strip places a chord. */
export function nearestBeat(p: Project, t: number): number {
  return Math.max(0, Math.round(beatTime(p, Math.round(beatAt(p, t)))));
}
