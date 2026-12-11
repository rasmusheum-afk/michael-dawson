// PAN+'s gains measured over the whole song for a format (owner's PAN+ artifact): Keep level's
// lift per stereo channel and Match loudness. Kept apart from the measure so the chains can hold
// them without importing the mix.
import type { OutFormat } from "@md/project";

export interface FormatGains {
  /** Keep level's lift per stereo channel with Keep level on (1 to 2), by channel id. */
  readonly keep: ReadonlyMap<string, number>;
  /** Match loudness for `format`, in dB (0 in Stereo, with Match off, or before a measure). */
  readonly matchDb: number;
  /** The format the match was measured for. */
  readonly format: OutFormat;
  /** What the match was made from: Stereo's loudness and the format's own before the match, in
   *  LUFS (−70 when nothing passes the gate, as the artifact reads it). */
  readonly stereoLufs: number;
  readonly formatLufs: number;
}

export const NO_FORMAT_GAINS: FormatGains = { keep: new Map(), matchDb: 0, format: "stereo", stereoLufs: -70, formatLufs: -70 };

/** What one format's mix is heard with, from PAN+'s measure and its settings: Keep level's lift
 *  for each channel that has it on, Match loudness (0 in Stereo, with Match off or before a
 *  measure for the format) and the Stereo bounce's width (1 in the others). */
export interface HeardGains {
  readonly keep: ReadonlyMap<string, number>;
  readonly matchDb: number;
  readonly width: number;
}

export const NO_HEARD_GAINS: HeardGains = { keep: new Map(), matchDb: 0, width: 1 };

/** Whether two formats' gains are heard the same. */
export function sameHeard(a: HeardGains, b: HeardGains): boolean {
  if (a === b) return true;
  if (a.matchDb !== b.matchDb || a.width !== b.width || a.keep.size !== b.keep.size) return false;
  for (const [id, v] of a.keep) if (b.keep.get(id) !== v) return false;
  return true;
}

/** PAN+'s format gains as they cross between the worker and the page. */
export type FormatValues = Omit<FormatGains, "keep"> & { readonly keep: readonly (readonly [string, number])[] };

export const formatValues = (g: FormatGains): FormatValues => ({ ...g, keep: [...g.keep] });
export const formatGains = (v: FormatValues): FormatGains => ({ ...v, keep: new Map(v.keep) });
