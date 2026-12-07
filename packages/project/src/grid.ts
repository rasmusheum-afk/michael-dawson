// The grid (draft pp. 17, 21, 24): until Follow the music replaces it with the beats the band
// played, a straight 100 bpm grid in 4/4. Everything that reads time (the magnet, Snap,
// Quantize) asks this module for its lines, so Follow the music changes them all at once.

export const GRID_BPM = 100;
export const GRID_BEATS_PER_BAR = 4;

/** One beat in samples (a whole number at 44.1 and 48 kHz). */
export function beatLength(rate: number): number {
  return (60 / GRID_BPM) * rate;
}

export type LineChoice = "nearest" | "earlier" | "later";

/** The eighth line nearest to t, or the one at or before it, or the one at or after it, in
 *  whole samples, never before zero. Eighths are the magnet's resolution (p. 21). */
export function eighthLine(rate: number, t: number, choice: LineChoice = "nearest"): number {
  const step = beatLength(rate) / 2;
  const k = t / step;
  const n = choice === "nearest" ? Math.round(k) : choice === "earlier" ? Math.floor(k) : Math.ceil(k);
  return Math.max(0, Math.round(n * step));
}

/** "2.3", the bar and beat of a time, for ghost labels. */
export function barBeat(rate: number, t: number): string {
  const b = Math.floor(t / beatLength(rate) + 1e-9);
  return `${Math.floor(b / GRID_BEATS_PER_BAR) + 1}.${(b % GRID_BEATS_PER_BAR) + 1}`;
}
