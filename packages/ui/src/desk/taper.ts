// The fader taper and the EQ's drawn response (docs/spec/rooms/desk.md; the Desk demo). These
// are for drawing only: the sound is made by the engine.
import type { BandKind, EqBand } from "@md/project";

type Taper = readonly (readonly [number, number])[];

/** Fader position (0 bottom, 1 top) against dB: 0 dB sits four-fifths up (p. 13). */
const PTS: Taper = [[0, -80], [0.06, -60], [0.13, -48], [0.2, -36], [0.32, -24], [0.5, -12], [0.64, -6], [0.8, 0], [1, 6]];
/** The master's fader goes to +12 dB (docs/spec/gaps.md): the same taper up to 0 dB, then +6 dB
 *  nine-tenths up and +12 dB at the top, so all of its range can be reached and seen. */
const MASTER_PTS: Taper = [...PTS.slice(0, -1), [0.9, 6], [1, 12]];

function dbOn(pts: Taper, pos: number): number {
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1]!;
    const [c, d] = pts[i]!;
    if (pos <= c) return b + ((d - b) * (pos - a)) / (c - a);
  }
  return pts[pts.length - 1]![1];
}

function posOn(pts: Taper, db: number): number {
  if (db <= -80) return 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = pts[i - 1]!;
    const [c, d] = pts[i]!;
    if (db <= d) return a + ((c - a) * (db - b)) / (d - b);
  }
  return 1;
}

export const dbAt = (pos: number): number => dbOn(PTS, pos);
export const posOf = (db: number): number => posOn(PTS, db);
/** The master fader's taper (to +12 dB). */
export const masterDbAt = (pos: number): number => dbOn(MASTER_PTS, pos);
export const masterPosOf = (db: number): number => posOn(MASTER_PTS, db);

export const SCALE: readonly (readonly [number, string])[] = [[6, "+6"], [0, "0"], [-6, "−6"], [-12, "−12"], [-24, "−24"], [-48, "−48"]];
/** The master's scale, to +12 dB. */
export const MASTER_SCALE: readonly (readonly [number, string])[] = [[12, "+12"], ...SCALE];

export function fmtDb(db: number): string {
  if (db <= -79.95) return "−∞";
  const s = db > 0.05 ? "+" : db < -0.05 ? "−" : "";
  return s + Math.abs(db).toFixed(1);
}

/** A peak (linear) as a meter position on a fader's scale (the channels' unless `pos` is given),
 *  held at the scale's top. */
export function meterPos(peak: number, pos: (db: number) => number = posOf): number {
  return peak <= 0 ? 0 : Math.min(1, pos(20 * Math.log10(peak)));
}

/** The magnitude in dB of one band at `f`, from the same cookbook formulas the engine uses. */
export function bandDb(b: Pick<EqBand, "kind" | "freq" | "q" | "gainDb">, f: number, rate: number): number {
  const w0 = (2 * Math.PI * b.freq) / rate;
  const sw = Math.sin(w0);
  const cw = Math.cos(w0);
  const alpha = sw / (2 * b.q);
  const a = 10 ** (b.gainDb / 40);
  const s = 2 * Math.sqrt(a) * alpha;
  const k: BandKind = b.kind;
  const c =
    k === "lowpass" ? [(1 - cw) / 2, 1 - cw, (1 - cw) / 2, 1 + alpha, -2 * cw, 1 - alpha]
    : k === "highpass" ? [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2, 1 + alpha, -2 * cw, 1 - alpha]
    : k === "peaking" ? [1 + alpha * a, -2 * cw, 1 - alpha * a, 1 + alpha / a, -2 * cw, 1 - alpha / a]
    : k === "lowshelf" ? [a * (a + 1 - (a - 1) * cw + s), 2 * a * (a - 1 - (a + 1) * cw), a * (a + 1 - (a - 1) * cw - s), a + 1 + (a - 1) * cw + s, -2 * (a - 1 + (a + 1) * cw), a + 1 + (a - 1) * cw - s]
    : [a * (a + 1 + (a - 1) * cw + s), -2 * a * (a - 1 + (a + 1) * cw), a * (a + 1 + (a - 1) * cw - s), a + 1 - (a - 1) * cw + s, 2 * (a - 1 - (a + 1) * cw), a + 1 - (a - 1) * cw - s];
  const [b0, b1, b2, a0, a1, a2] = c as [number, number, number, number, number, number];
  const w = (2 * Math.PI * f) / rate;
  const nr = b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w);
  const ni = -(b1 * Math.sin(w) + b2 * Math.sin(2 * w));
  const dr = a0 + a1 * Math.cos(w) + a2 * Math.cos(2 * w);
  const di = -(a1 * Math.sin(w) + a2 * Math.sin(2 * w));
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** How much one wheel event changes an EQ point's width (owner's notes, 2026-12-10): a mouse
 *  notch (about 100 px) multiplies Q by 0.92 or 1.087, as before; a trackpad's many small events
 *  each by as little as their distance asks, so a gesture no longer races. ⌥ or ⇧ is finer. */
export function wheelFactor(e: { readonly deltaY: number; readonly deltaMode: number }, fine: boolean): number {
  const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
  const step = Math.max(-1, Math.min(1, px / 100));
  return Math.exp(-Math.log(1.087) * step * (fine ? 0.25 : 1));
}
