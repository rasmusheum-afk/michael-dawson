// Deck geometry (draft pp. 16–19; docs/spec/rooms/deck.md). Every y comes from rowH and rowY;
// no code counts rows by multiplication. Time maps to x with X(t) = (t − t0) × pps, here with t
// in samples: x = (t − t0) / rate × pps.
import { barAndBeat, beatAt, beatTime, eighthLine, subdivisions, type Project, type Timed } from "@md/project";

export const RULER_H = 24;
export const TEMPO_H = 34;
export const TOP_H = RULER_H + TEMPO_H; // the Channels column's top cell, 58 px
export const ROW_H = 66;
export const ROW_MIN = 40;
export const ROW_MAX = 420;
export const COLUMN_W = 118;
export const MAX_PPS = 900;
export const CLIP_INSET = 3;
/** The default grid until Follow the music (Phase 4): 100 bpm in 4/4 (p. 23, bpm0 and ts). */
export const DEFAULT_BPM = 100;
export const BEATS_PER_BAR = 4;

/** View state: never part of the project or of an undo step (p. 34). */
export interface DeckView {
  /** Left edge of the canvas, in samples. */
  readonly t0: number;
  /** Pixels per second. */
  readonly pps: number;
  /** Channel heights by channel id; missing means 66 px. */
  readonly heights: Readonly<Record<string, number>>;
  readonly selectedClips: readonly string[];
  readonly selectedTrack: string | null;
  /** A highlighted area: a span in samples over channels by index. */
  readonly area: { readonly from: number; readonly to: number; readonly first: number; readonly last: number } | null;
  readonly playhead: number;
  /** The set tier shown and picked in, 1 to 9 (p. 33). View state: never part of a snapshot. */
  readonly tier: number;
  /** Channels whose lanes show beneath them (hold A and click the channel; p. 79). View state. */
  readonly lanesShown?: readonly string[];
}

export const EMPTY_VIEW: DeckView = { t0: 0, pps: 60, heights: {}, selectedClips: [], selectedTrack: null, area: null, playhead: 0, tier: 1, lanesShown: [] };

export function rowH(p: Project, v: DeckView, i: number): number {
  const id = p.tracks[i]?.id;
  return id === undefined ? ROW_H : (v.heights[id] ?? ROW_H);
}

/** Each lane shown beneath a channel takes this much height. */
export const LANE_BAND_H = 34;

/** The height of the lanes shown beneath channel i (0 when hidden); one band saying there are
 *  none when the channel has no lane. */
export function bandH(p: Project, v: DeckView, i: number): number {
  const t = p.tracks[i];
  if (!t || !v.lanesShown?.includes(t.id)) return 0;
  return Math.max(1, t.lanes.length) * LANE_BAND_H;
}

export function rowY(p: Project, v: DeckView, i: number): number {
  let y = TOP_H;
  for (let k = 0; k < i; k++) y += rowH(p, v, k) + bandH(p, v, k);
  return y;
}

/** Which channel row is at y, or -1 above the rows, in a lanes band or below the last one. */
export function rowAt(p: Project, v: DeckView, y: number): number {
  if (y < TOP_H) return -1;
  for (let i = 0; i < p.tracks.length; i++) {
    const top = rowY(p, v, i);
    if (y < top + rowH(p, v, i)) return i;
    if (y < top + rowH(p, v, i) + bandH(p, v, i)) return -1;
  }
  return -1;
}

export function xOf(p: Project, v: DeckView, t: number): number {
  return ((t - v.t0) / p.rate) * v.pps;
}

/** The sample under x, rounded to a whole sample. */
export function tAt(p: Project, v: DeckView, x: number): number {
  return Math.round(v.t0 + (x / v.pps) * p.rate);
}

/** Samples per beat on the default grid, as a real number; grid lines round to whole samples. */
export function beatSamples(rate: number, bpm = DEFAULT_BPM): number {
  return (60 / bpm) * rate;
}

export interface GridLine {
  readonly t: number;
  readonly kind: "bar" | "beat" | "sub";
  readonly bar: number;
  readonly beat: number;
  /** The beat's index in the grid's list (bars and beats only). */
  readonly index: number;
}

/** Grid lines visible between two times, with their kind (p. 17: density follows zoom). The
 *  lines read the project's grid, so they follow the music once it has been followed, and the
 *  sub-beat lines sit at the swing (p. 25). Zoom thresholds are for the straight grid's beat. */
export function gridLines(p: Timed, pps: number, from: number, to: number): GridLine[] {
  const subs = pps >= 520 ? 4 : pps >= 170 ? 2 : 1;
  const fr = subdivisions(p.grid.swing, subs);
  const out: GridLine[] = [];
  const k0 = Math.floor(beatAt(p, Math.max(0, from)));
  for (let k = k0; ; k++) {
    if (beatTime(p, k) > to) break;
    const inBar = ((k % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
    const bar = Math.floor(k / BEATS_PER_BAR) + 1;
    for (let j = 0; j < fr.length; j++) {
      const t = Math.round(beatTime(p, k + fr[j]!));
      if (t < 0 || t < from || t > to) continue;
      const kind = j === 0 ? (inBar === 0 ? "bar" : "beat") : "sub";
      out.push({ t, kind, bar, beat: inBar + 1, index: k });
    }
  }
  return out;
}

/** The magnet's grid: eighths (p. 21). The nearest eighth to t, in whole samples. */
export function snapToEighth(p: Timed, t: number): number {
  return eighthLine(p, t);
}

/** "2.3 · 3.60 s": bar.beat (with + past the beat) and seconds, for the time readout (p. 15). */
export function timeLabel(p: Timed, t: number): string {
  const { bar, beat, past } = barAndBeat(p, t);
  return `${bar}.${beat}${past ? "+" : ""} · ${(t / p.rate).toFixed(2)} s`;
}

/** pps that fits the whole session in `width` pixels, within the allowed range. */
export function fitPps(rate: number, length: number, width: number): number {
  const seconds = Math.max(length / rate, 4);
  return Math.min(MAX_PPS, Math.max(1, (width / seconds) * 0.95));
}

/** Label every 1, 2, 4, 8… bars: the fewest that leave each label its own width (no overlap). */
export function barLabelEvery(barPx: number, labelPx: number): number {
  if (!(barPx > 0)) return 1;
  let every = 1;
  while (every * barPx < labelPx && every < 1 << 20) every *= 2;
  return every;
}
