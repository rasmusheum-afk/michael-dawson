// Deck geometry (draft pp. 16–19; docs/spec/rooms/deck.md). Every y comes from rowH and rowY;
// no code counts rows by multiplication. Time maps to x with X(t) = (t − t0) × pps, here with t
// in samples: x = (t − t0) / rate × pps.
import { barAndBeat, barName, barOfBeat, beatAt, beatTime, chordsOf, gridLine, melodiesOf, projectLength, subdivisions, swingAt, type Project, type Timed } from "@md/project";

export const RULER_H = 24;
export const ROW_H = 66;
export const ROW_MIN = 40;
export const ROW_MAX = 420;
export const COLUMN_W = 118;
export const MAX_PPS = 900;
export const CLIP_INSET = 3;
/** The default grid until Grid to beat (Phase 4): 100 bpm in 4/4 (p. 23, bpm0 and ts). */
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
  /** The lane above the channels that is open (owner's notes, 2026-12-10: lanes "may be expanded
   *  by clicking on them … Clicking elsewhere will close the expansion"): "tempo", "meter",
   *  "swing", "key", "chords" or "melody:<id>". View state. */
  readonly lane?: string | null;
  /** How far the channels are scrolled up under the lanes, in px (owner's list, 2026-12-19:
   *  scrolling with many channels). View state. */
  readonly y0?: number;
}

// ---------------------------------------------------------------------------------------------
// The lanes above the channels (owner's notes, 2026-12-10): stacked from the top under the ruler,
// tempo, time signature, swing, key, chords, then the melody lanes; slim when closed, one open at
// a time.

export type LaneKind = "tempo" | "meter" | "swing" | "key" | "chords" | "melody";
/** A closed lane's height: slim, "so as to not clutter and distract from audio-clips". */
export const LANE_SLIM = 14;
/** An open lane's height: the tempo and swing curves, blocks with room to type in, and a melody's
 *  piano roll ("When melody is expanded is it increases a lot"). */
export const LANE_OPEN_H: Readonly<Record<LaneKind, number>> = { tempo: 112, meter: 34, swing: 84, key: 34, chords: 34, melody: 196 };
/** The open tempo lane's strip of beat ticks along its bottom, where a beat is dragged by hand. */
export const TICKS_H = 18;
/** Each lane's colour token (the draft's palette); its name is always written beside it. */
export const LANE_COLOUR: Readonly<Record<LaneKind, string>> = { tempo: "--md-orange", meter: "--md-gold", swing: "--md-pink", key: "--md-teal", chords: "--md-purple", melody: "--md-cyan" };
export const LANE_NAME: Readonly<Record<LaneKind, string>> = { tempo: "Tempo", meter: "Time signature", swing: "Swing", key: "Key", chords: "Chords", melody: "Melody" };

export interface LaneRow {
  /** "tempo", "meter", "swing", "key", "chords" or "melody:<id>" ("melody:" before any exists). */
  readonly id: string;
  readonly kind: LaneKind;
  readonly y: number;
  readonly h: number;
  readonly open: boolean;
  /** The melody lane's id, or null (also for the empty lane shown before any exists). */
  readonly melody: string | null;
  readonly name: string;
}

/** The lanes in order with their place: y from the canvas's top. */
export function laneRows(p: Project, v: DeckView): LaneRow[] {
  const out: LaneRow[] = [];
  let y = RULER_H;
  const add = (id: string, kind: LaneKind, melody: string | null, name: string) => {
    const open = v.lane === id;
    const h = open ? LANE_OPEN_H[kind] : LANE_SLIM;
    out.push({ id, kind, y, h, open, melody, name });
    y += h;
  };
  for (const k of ["tempo", "meter", "swing", "key", "chords"] as const) add(k, k, null, LANE_NAME[k]);
  const ms = p.melodies ?? [];
  if (ms.length === 0) add("melody:", "melody", null, "Melody");
  for (const m of ms) add(`melody:${m.id}`, "melody", m.id, m.name);
  return out;
}

/** Where the channels start: under the ruler and the lanes. */
export function topH(p: Project, v: DeckView): number {
  const rows = laneRows(p, v);
  const last = rows[rows.length - 1]!;
  return last.y + last.h;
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
  let y = topH(p, v) - (v.y0 ?? 0);
  for (let k = 0; k < i; k++) y += rowH(p, v, k) + bandH(p, v, k);
  return y;
}

/** The channels' whole height, lanes beneath them included. */
export function rowsHeight(p: Project, v: DeckView): number {
  let h = 0;
  for (let k = 0; k < p.tracks.length; k++) h += rowH(p, v, k) + bandH(p, v, k);
  return h;
}

/** Scroll the channels by `dy` px, kept between the first channel at the top and the last one's
 *  bottom 40 px above the canvas's bottom. */
export function scrollRows(p: Project, v: DeckView, dy: number, height: number): DeckView {
  const max = Math.max(0, rowsHeight(p, v) + 40 - (height - topH(p, v)));
  const y0 = Math.round(Math.max(0, Math.min(max, (v.y0 ?? 0) + dy)));
  return y0 === (v.y0 ?? 0) ? v : { ...v, y0 };
}

/** Which channel row is at y, or -1 above the rows, in a lanes band or below the last one. */
export function rowAt(p: Project, v: DeckView, y: number): number {
  if (y < topH(p, v)) return -1;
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

/** How many lines each beat has at a zoom: beats, then eighths, sixteenths and thirty-seconds. */
export function lineSubs(pps: number): 1 | 2 | 4 | 8 {
  return pps >= 1_040 ? 8 : pps >= 520 ? 4 : pps >= 170 ? 2 : 1;
}

/** Grid lines visible between two times, with their kind (p. 17: density follows zoom). The
 *  lines read the project's grid, so they follow the music once it has been followed, and the
 *  sub-beat lines sit at the swing (p. 25). Zoom thresholds are for the straight grid's beat. */
export function gridLines(p: Timed, pps: number, from: number, to: number): GridLine[] {
  const subs = lineSubs(pps);
  const out: GridLine[] = [];
  const k0 = Math.floor(beatAt(p, Math.max(0, from)));
  for (let k = k0; ; k++) {
    if (beatTime(p, k) > to) break;
    const { bar, beat } = barOfBeat(p, k);
    const inBar = beat - 1;
    // Each beat's lines sit at its own swing (the swing lane, owner's notes, 2026-12-10).
    const fr = subdivisions(swingAt(p, k), subs);
    for (let j = 0; j < fr.length; j++) {
      const t = Math.round(beatTime(p, k + fr[j]!));
      if (t < 0 || t < from || t > to) continue;
      const kind = j === 0 ? (inBar === 0 ? "bar" : "beat") : "sub";
      out.push({ t, kind, bar, beat: inBar + 1, index: k });
    }
  }
  return out;
}

/** The magnet's grid: the lines the Deck draws at this zoom, and eighths when it draws only beats
 *  (p. 21; owner's notes, 2026-12-21: clips can be cut along subdivisions). Zoom in for finer
 *  lines. The nearest one to t, in whole samples. */
export function snapToLine(p: Timed, pps: number, t: number): number {
  const subs = lineSubs(pps);
  return gridLine(p, t, "nearest", subs === 1 ? 2 : subs);
}

/** "2.3 · 3.60 s": bar.beat (with + past the beat) and seconds, for the time readout (p. 15). */
export function timeLabel(p: Timed, t: number): string {
  const { bar, beat, past } = barAndBeat(p, t);
  return `${barName(bar)}.${beat}${past ? "+" : ""} · ${(t / p.rate).toFixed(2)} s`;
}

/** Where what the Deck shows ends: the clips and takes, and the notes on the melody lanes and the
 *  chord lane, so a session of MIDI alone fits and scrolls too. */
export function viewLength(p: Project): number {
  let end = projectLength(p);
  for (const m of melodiesOf(p)) for (const n of m.notes) end = Math.max(end, n.start + n.length);
  for (const c of chordsOf(p)) end = Math.max(end, c.start + c.length);
  return end;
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

// Navigation (p. 17): zoom factor 1.5 on the − Fit + buttons, 1.4 on + and −, ⌘ + wheel around
// the pointer, ⇧ + wheel or a sideways wheel scrolls, double-click a clip to fill the view with
// it (length × 1.1), and while playing the view pages when the playhead passes 94 % of the width.
export const ZOOM_BUTTON = 1.5;
export const ZOOM_KEY = 1.4;
export const PAGE_AT = 0.94;

/** The lowest pps: the whole session fits (p. 18). Never above the current pps, so a view
 *  already wider than the fit is not jumped. */
function minPps(p: Project, v: DeckView, width: number): number {
  return Math.min(v.pps, fitPps(p.rate, navLength(p), width));
}

/** How far the view may zoom out and scroll: the session and 30 s after it, and at least two
 *  minutes, so an empty timeline zooms both ways and scrolls (owner's list, 2026-12-19). */
export const NAV_TAIL_S = 30;
export const NAV_MIN_S = 120;
export function navLength(p: Project): number {
  return Math.max(viewLength(p) + NAV_TAIL_S * p.rate, NAV_MIN_S * p.rate);
}

/** Keeps t0 between the session's start and the point where its end meets the right edge. */
export function clampT0(p: Project, v: DeckView, t0: number, width: number): number {
  const span = (width / v.pps) * p.rate;
  const last = Math.max(0, navLength(p) - span);
  return Math.round(Math.min(Math.max(0, t0), Math.max(last, v.t0)));
}

/** Zooms by `factor`, keeping the time under `x` where it is. */
export function zoomAt(p: Project, v: DeckView, factor: number, x: number, width: number): DeckView {
  const pps = Math.min(MAX_PPS, Math.max(minPps(p, v, width), v.pps * factor));
  if (pps === v.pps) return v;
  const at = v.t0 + (x / v.pps) * p.rate;
  const next = { ...v, pps };
  return { ...next, t0: clampT0(p, next, at - (x / pps) * p.rate, width) };
}

/** + and − (and the buttons) zoom around the playhead when it is in view, else the middle. */
export function zoomStep(p: Project, v: DeckView, factor: number, width: number): DeckView {
  const x = xOf(p, v, v.playhead);
  return zoomAt(p, v, factor, x >= 0 && x <= width ? x : width / 2, width);
}

/** Moves the view by `dx` pixels. */
export function scrollPx(p: Project, v: DeckView, dx: number, width: number): DeckView {
  const t0 = clampT0(p, v, v.t0 + (dx / v.pps) * p.rate, width);
  return t0 === v.t0 ? v : { ...v, t0 };
}

/** Double-click a clip: zoom until it fills the view, its length × 1.1 (p. 17). */
export function fillWith(p: Project, v: DeckView, start: number, length: number, width: number): DeckView {
  const seconds = (length * 1.1) / p.rate;
  const pps = Math.min(MAX_PPS, Math.max(1, width / Math.max(seconds, 1e-6)));
  const span = (width / pps) * p.rate;
  return { ...v, pps, t0: Math.max(0, Math.round(start + length / 2 - span / 2)) };
}

/** While playing, the view pages when the playhead passes 94 % of the width or is out of view. */
export function followPlayhead(p: Project, v: DeckView, width: number): DeckView {
  const x = xOf(p, v, v.playhead);
  if (x >= 0 && x <= width * PAGE_AT) return v;
  return { ...v, t0: Math.max(0, Math.round(v.playhead)) };
}

/** The scroll slider: the part of the session in view, as fractions of the scrollable range. */
export function scrollRange(p: Project, v: DeckView, width: number): { readonly max: number; readonly span: number } {
  const span = Math.round((width / v.pps) * p.rate);
  return { max: Math.max(0, navLength(p) - span, v.t0), span };
}

/** How near, in pixels, a dragged clip's edge must come to another clip's edge to be pulled onto
 *  it (owner's notes, 2026-12-09: clips want to snap to nearby clips). */
export const CLIP_MAGNET_PX = 10;

/** The magnet for a dragged clip: its start or end goes onto the nearest edge of another clip on
 *  any channel when one is within CLIP_MAGNET_PX; otherwise its start goes onto the nearest
 *  grid line. Returns the snapped start and what it snapped to. */
export function magnetStart(p: Project, pps: number, moving: readonly string[], start: number, length: number): { start: number; to: "clip" | "grid" } {
  const reach = (CLIP_MAGNET_PX / pps) * p.rate;
  const skip = new Set(moving);
  let best: number | null = null;
  let bestD = reach;
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (skip.has(c.id)) continue;
      for (const edge of [c.start, c.start + c.length]) {
        // Our start onto their edge, or our end onto their edge.
        for (const at of [edge, edge - length]) {
          const d = Math.abs(at - start);
          if (d <= bestD) {
            bestD = d;
            best = at;
          }
        }
      }
    }
  }
  if (best !== null) return { start: Math.round(best), to: "clip" };
  return { start: snapToLine(p, pps, start), to: "grid" };
}
