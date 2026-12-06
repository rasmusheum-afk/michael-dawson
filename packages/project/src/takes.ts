// Recorded takes (docs/spec/systems/recording-clips-notes.md; draft pp. 31–32; build prompt §13).
// The captured audio gets a 5 ms fade at each end, becomes a new source named
// "Take N (punch bar.beat)" in the channel's take family, is marked as already synced,
// and is placed earlier by the measured round trip.
import { samples, type Samples } from "./samples.ts";

export const TAKE_FADE_MS = 5;

export interface TakePlacement {
  /** Where the take starts on the timeline. */
  readonly start: Samples;
  /** How far into the recorded file the take starts (non-zero only when the round trip
   *  would place it before time zero). */
  readonly sourceStart: Samples;
  readonly length: Samples;
  readonly fadeIn: Samples;
  readonly fadeOut: Samples;
  readonly synced: true;
}

/**
 * Place a take recorded from `recordStart` (the timeline sample at which capture began) with
 * `recorded` samples captured and a measured `roundTrip`. All arguments are whole samples.
 */
export function placeTake(recordStart: number, recorded: number, roundTrip: number, rate: number): TakePlacement {
  for (const [name, v] of [["recordStart", recordStart], ["recorded", recorded], ["roundTrip", roundTrip], ["rate", rate]] as const) {
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`${name} must be a whole number of samples, got ${v}.`);
  }
  const ideal = recordStart - roundTrip;
  const sourceStart = ideal < 0 ? -ideal : 0;
  const fade = Math.round((TAKE_FADE_MS / 1000) * rate);
  const usable = Math.max(0, recorded - sourceStart);
  const f = Math.min(fade, Math.floor(usable / 2));
  return {
    start: samples(Math.max(0, ideal)),
    sourceStart: samples(sourceStart),
    length: samples(usable),
    fadeIn: samples(f),
    fadeOut: samples(f),
    synced: true,
  };
}

/** "Take 3 (punch 5.2)": the take number in the family and the bar and beat of the punch. */
export function takeName(n: number, bar: number, beat: number): string {
  return `Take ${n} (punch ${bar}.${beat})`;
}
