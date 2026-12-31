// What the page asks its workers to do. Each job holds one recording at a time.
import type { Analysis, Chain, ExportSet, FirstReport, Joined, Magic, Part, SecondReport } from "@md/ledley";
import type { Audio } from "./readAudio.ts";

/** A recording: its file, or what the browser decoded of it on the page. */
export type Source = { readonly file: File } | { readonly audio: Audio };

export interface Analyse {
  readonly do: "analyse";
  readonly id: string;
  readonly source: Source;
  /** A part the user chose; none: the one that fits best. */
  readonly on: string | null;
  /** The places the user chose, in samples from the part's first note; none: the best one. */
  readonly places: readonly number[] | null;
  /** The parts its name speaks for: they win where another fits hardly better. */
  readonly named: readonly string[];
  /** Its folder and name. */
  readonly path: string;
}
export interface Render {
  readonly do: "render";
  readonly source: Source;
  readonly part: Part;
  /** The part where it is played once the file was moved to the groove. */
  readonly moved: Part;
  /** `wall`: where its highs end, for Top roll-off; null: they do not, or not where it matters. */
  readonly at: Pick<Analysis, "offset" | "octave" | "reads" | "copies"> & { readonly wall: number | null };
  readonly chain: Chain;
  readonly groove: Float64Array<ArrayBuffer> | null;
  readonly length: number;
  /** For a recording that will be summed: the lead's render it is matched to, if any. */
  readonly lead: string | null;
  readonly out: string;
}
/** A stretch of a lead: its render, what the user added to the matched loudness (dB), its crossfades. */
export interface Piece {
  readonly from: number;
  readonly to: number;
  readonly name: string;
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  /** Its crossfade with the one before it is a Magic one. */
  readonly magic?: Magic;
}
/** The Magic crossfades of a lead, to be heard before it is rendered. */
export interface Joins {
  readonly do: "joins";
  readonly pieces: readonly Piece[];
  readonly length: number;
}
export interface Comp {
  readonly do: "comp";
  readonly pieces: readonly Piece[];
  readonly length: number;
  readonly out: string;
}
/** A recording that fits nothing, only brought to the working loudness. */
export interface Loose {
  readonly do: "loose";
  readonly source: Source;
  readonly out: string;
}
export interface Item {
  readonly name: string;
  readonly pan: number;
  /** The stretches a lead took out of it, in samples. */
  readonly cuts: readonly (readonly [number, number])[];
}
export interface Sum {
  readonly do: "sum";
  /** `pan`: the number from −1 to 1 that the set's power says how far out. */
  readonly items: readonly Item[];
  /** Zero: as long as the longest. */
  readonly length: number;
  readonly set: Pick<ExportSet, "format" | "stereo" | "power" | "highPass" | "target" | "ceiling">;
  /** Where it is written, or null to hear it first. */
  readonly to: { readonly folder: FileSystemDirectoryHandle; readonly name: string } | null;
}
/** Sound to listen to: a render, or a recording brought to the working loudness. */
export interface Load {
  readonly do: "load";
  readonly from: string | Source;
  readonly gain: number;
  /** Where else a recording is laid, in samples after its start. */
  readonly copies: readonly number[];
  /** Where in the song a recording starts, and the song's length, to read its loudness along it. */
  readonly at: number;
  readonly length: number;
}
export type Job = Analyse | Render | Joins | Comp | Loose | Sum | Load;

export interface Results {
  analyse: Analysis;
  render: { readonly first: FirstReport; readonly second: SecondReport | null; readonly bytes: number };
  /** By the line each lies on: `read` is how far everything after it is slid, `from` where its sound starts. */
  joins: ReadonlyMap<number, Join>;
  comp: { readonly bytes: number; /** Lines whose Magic crossfade became a plain one, and why. */ readonly plain: readonly string[] };
  loose: { readonly bytes: number };
  sum: { readonly lufs: number; readonly peak: number; readonly limited: number; readonly seconds: number; readonly sound: readonly Float32Array<ArrayBuffer>[] | null };
  load: { readonly from: number; readonly x: Float32Array<ArrayBuffer>; readonly peaks: Float32Array<ArrayBuffer>; /** From the song's start, for `Engine.match`. */ readonly powers: Float64Array<ArrayBuffer> };
}

export type Join = Joined & { /** The area it covers. */ readonly from: number; readonly to: number };

export type ToWorker =
  | { readonly start: WebAssembly.Module }
  | { readonly parts: readonly Part[]; readonly keys: readonly string[]; readonly rate: number }
  | { readonly n: number; readonly job: Job };
export type FromWorker = { readonly n: number; readonly ok: true; readonly value: unknown } | { readonly n: number; readonly ok: false; readonly reason: string };

/** One peak for this many samples in the drawn waveforms. */
export const PEAK = 512;
/** A recording has to fit a part at least this well to be read on it at all. */
export const LEAST_FIT = 0.35;
/** Closer than this, two parts fit a recording equally well. */
export const NEAR_FIT = 0.03;
