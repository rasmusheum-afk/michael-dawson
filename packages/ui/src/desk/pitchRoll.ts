// The Pitch guide's roll and panel arithmetic that needs no canvas (the owner's Pitch guide,
// 2026-12-20): a note's pitch with its fine pitch, the links that can take a glide, a glide's
// curve and handles, the guide's retune time, kept vibrato and dip depth for the panel's lines,
// the view the roll fits to, and Match melody to audio (its alignMelody). Times are project
// samples; pitches are semitones (MIDI keys with fine pitch as a fraction).
import { glideWhyNot, type MelodyNote } from "@md/project";
import { easeAt } from "./pitchGuide.ts";

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smooth01 = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** A note's pitch with its fine (microtonal) offset, in semitones. */
export const noteM = (n: MelodyNote): number => n.key + (n.fine ?? 0) / 100;

/** The guide's 5 ms grid, in samples. */
export const snap5 = (s: number, rate: number): number => {
  const q = Math.max(1, Math.round(rate * 0.005));
  return Math.round(s / q) * q;
};

/** Neighbours (indices into notes in time order) that could take a glide and have none. */
export function linksOf(notes: readonly MelodyNote[], rate: number): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = [];
  for (let i = 0; i + 1 < notes.length; i++) {
    const A = notes[i]!;
    const B = notes[i + 1]!;
    if (A.glide || B.start < A.start + A.length) continue;
    if (glideWhyNot(A, B, rate) === null) out.push({ a: i, b: i + 1 });
  }
  return out;
}

/** A glide's ends and handles as (sample, semitone) points: p0 and p3 its ends, p1 and p2 the
 *  round handles. Null when the note has no glide or no next note. */
export function glidePoints(notes: readonly MelodyNote[], i: number): { a: number; b: number; t0: number; t1: number; p: [number, number][] } | null {
  const A = notes[i];
  const B = notes[i + 1];
  const g = A?.glide;
  if (!A || !B || !g) return null;
  const a = noteM(A);
  const b = noteM(B);
  const t0 = B.start + g.offset;
  const t1 = t0 + g.length;
  return { a, b, t0, t1, p: [[t0, a], [t0 + g.x1 * g.length, a + g.y1 * (b - a)], [t0 + g.x2 * g.length, a + g.y2 * (b - a)], [t1, b]] };
}

/** The melody's pitch at a sample (a glide wins over the note under it), or NaN between notes. */
export function refAt(notes: readonly MelodyNote[], s: number): number {
  for (let i = 0; i < notes.length; i++) {
    const q = glidePoints(notes, i);
    if (q && s >= q.t0 && s <= q.t1) {
      const g = notes[i]!.glide!;
      return q.a + (q.b - q.a) * easeAt((s - q.t0) / Math.max(1, q.t1 - q.t0), g.x1, g.y1, g.x2, g.y2);
    }
  }
  for (const n of notes) if (s >= n.start && s < n.start + n.length) return noteM(n);
  return NaN;
}

/** The guide's retuneTime: milliseconds until a gap of `cents` is within 10 % of itself. */
export function retuneTime(speed: number, cents: number): number {
  const k0 = Math.pow(20, speed);
  let e = cents;
  let t = 0;
  const dt = 0.001;
  while (Math.abs(e) > cents * 0.1 && t < 10) {
    const k = Math.min(80, k0 * (1 + Math.pow(Math.abs(e) / 50, 2)));
    e -= clamp(k * e * dt, -1.2, 1.2);
    t += dt;
  }
  return t * 1000;
}

/** The guide's speed readout: "100 ¢ off: ~120 ms". */
export function speedText(speed: number): string {
  const rt = retuneTime(speed, 100);
  return `100 ¢ off: ~${rt < 950 ? `${Math.round(rt / 10) * 10} ms` : `${(rt / 1000).toFixed(1)} s`}`;
}

/** The guide's vibratoKept, as its line under Retune speed. */
export function vibText(speed: number): string {
  const vk = Math.round((1 - 0.82 * smooth01((speed - 0.7) / 0.3)) * 100);
  return vk >= 100 ? "Vibrato is left as sung. Past 70% speed it is pulled toward the note." : `Vibrato kept at about ${vk}%. Lower the speed to keep all of it.`;
}

/** The guide's loudDepth: dB quieter for a voice `gap` cents off. */
export const loudDepth = (gap: number, intensity: number, dead: number, full: number): number => 48 * intensity * smooth01((gap - dead) / Math.max(1, full - dead));

/** The guide's line under Intensity. */
export const loudText = (intensity: number, dead: number, full: number): string =>
  `A voice 50 ¢ off gets ${Math.round(loudDepth(50, intensity, dead, full))} dB quieter. At 75 ¢ off, ${Math.round(loudDepth(75, intensity, dead, full))} dB.`;

/** The voice as read by the last render, in project samples: what fitting and matching need. */
export interface VoiceTrace {
  readonly origin: number;
  readonly hop: number;
  readonly sung: ArrayLike<number>;
  readonly weight: ArrayLike<number>;
  /** The melody's pitch the render read each frame against (NaN where there was none). */
  readonly reference?: ArrayLike<number>;
}

/** How far a reading can be trusted for matching: the render's weight where it had a melody to
 *  read against; where it had none (the melody sits elsewhere), a voiced reading counts fully,
 *  as the guide's liberal weights do. */
const trust = (v: VoiceTrace, i: number): number => (v.weight[i]! === 0 && v.reference && Number.isNaN(v.reference[i]!) ? 1 : v.weight[i]!);

/** The guide's fitView in pitch: the voice's 2nd to 98th percentile and the notes in view, four
 *  semitones to spare, at least 20 semitones, within MIDI 20 to 110. */
export function fitPitch(notes: readonly MelodyNote[], from: number, to: number, v: VoiceTrace | null): { m0: number; m1: number } {
  const ms: number[] = [];
  if (v) for (let i = 0; i < v.sung.length; i++) if (!Number.isNaN(v.sung[i]!) && v.weight[i]! > 0.2) ms.push(v.sung[i]! / 100);
  ms.sort((a, b) => a - b);
  let lo = 60;
  let hi = 72;
  if (ms.length) {
    lo = ms[Math.floor(ms.length * 0.02)]!;
    hi = ms[Math.floor(ms.length * 0.98)]!;
  }
  for (const n of notes) {
    if (n.start + n.length <= from || n.start >= to) continue;
    lo = Math.min(lo, noteM(n));
    hi = Math.max(hi, noteM(n));
  }
  lo -= 4;
  hi += 4;
  if (hi - lo < 20) {
    const c = (hi + lo) / 2;
    lo = c - 10;
    hi = c + 10;
  }
  return { m0: Math.max(20, lo), m1: Math.min(110, hi) };
}

/** The guide's alignMelody: slide the whole melody in 20 ms steps, then 5 ms, to where the voice
 *  agrees with it most (any octave, weighted by how sure each reading is), within `reach`
 *  samples either way and never before 0. Null when the voice has too little clear pitch. */
export function alignMelody(notes: readonly MelodyNote[], v: VoiceTrace, rate: number, reach: number): { offset: number; score: number; base: number; share: number } | null {
  if (notes.length === 0) return null;
  const fr: number[] = [];
  for (let i = 0; i < v.sung.length; i++) if (!Number.isNaN(v.sung[i]!) && trust(v, i) > 0.3) fr.push(i);
  if (fr.length < 20) return null;
  const step = Math.round(rate * 0.005);
  const first = notes.reduce((a, n) => Math.min(a, n.start), Infinity);
  const last = notes.reduce((a, n) => Math.max(a, n.start + n.length), 0);
  const K = Math.ceil((last - first + rate) / step);
  const grid = new Float64Array(K);
  for (let k = 0; k < K; k++) grid[k] = refAt(notes, first + k * step);
  const score = (off: number) => {
    let s = 0;
    for (const i of fr) {
      const k = Math.round((v.origin + i * v.hop - off - first) / step);
      if (k < 0 || k >= K) continue;
      const m = grid[k]!;
      if (Number.isNaN(m)) continue;
      let c = v.sung[i]! - m * 100;
      c -= 1200 * Math.round(c / 1200);
      const g = c / 60;
      s += trust(v, i) * Math.exp(-g * g);
    }
    return s;
  };
  const lo = Math.max(-first, -reach);
  const hi = reach;
  const coarse = Math.round(rate * 0.02);
  const s0 = score(0);
  let best = 0;
  let bs = -1;
  for (let off = lo; off <= hi; off += coarse) {
    const s = score(off);
    if (s > bs) {
      bs = s;
      best = off;
    }
  }
  let b2 = best;
  for (let off = Math.max(lo, best - coarse); off <= best + coarse; off += step) {
    const s = score(off);
    if (s > bs) {
      bs = s;
      b2 = off;
    }
  }
  let tot = 0;
  for (const i of fr) tot += trust(v, i);
  return { offset: Math.round(b2), score: bs, base: s0, share: bs / Math.max(1e-9, tot) };
}

/** The guide's verdict on a match, and the offset to apply (0 when nothing should move). */
export function matchVerdict(al: ReturnType<typeof alignMelody>, rate: number, fromImport: boolean): { offset: number; said: string } {
  if (!al) return { offset: 0, said: "The audio has too little clear pitch to match against." };
  const clear = al.share >= 0.3 && (Math.abs(al.offset) <= 0.01 * rate || al.score >= al.base * 1.15);
  if (!clear)
    return {
      offset: 0,
      said: fromImport
        ? "It could not be matched to the audio automatically. Move the melody yourself: type a start time under Alignment."
        : "No clear match found. Move the melody yourself: type a start time under Alignment.",
    };
  if (Math.abs(al.offset) < 0.01 * rate) return { offset: 0, said: "It already lines up with the audio." };
  return { offset: al.offset, said: `Moved ${(Math.abs(al.offset) / rate).toFixed(2)} s ${al.offset > 0 ? "later" : "earlier"} to match the audio.` };
}

/** Every note moved by `dt` samples (none before 0), glides kept: Melody starts and Match. */
export function shiftNotes(notes: readonly MelodyNote[], dt: number): MelodyNote[] {
  const d = Math.max(dt, -notes.reduce((a, n) => Math.min(a, n.start), Infinity));
  return notes.map((n) => ({ ...n, start: n.start + d }));
}
