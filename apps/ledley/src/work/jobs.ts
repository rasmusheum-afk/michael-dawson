// What the page asks its workers to do. Each job holds one recording at a time.
import type { Analysis, Chain, ExportSet, FirstReport, Part, SecondReport } from "@md/ledley";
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
}
export interface Render {
  readonly do: "render";
  readonly source: Source;
  readonly part: Part;
  /** The part where it is played once the file was moved to the groove. */
  readonly moved: Part;
  readonly at: Pick<Analysis, "offset" | "octave" | "reads" | "copies">;
  readonly tier: number;
  readonly chain: Chain;
  readonly groove: Float64Array<ArrayBuffer> | null;
  readonly length: number;
  /** Steps one to five, kept under this name when a lead needs them; taken from there if they are. */
  readonly first: string | null;
  readonly have: boolean;
  /** The master lead's render, and what to keep the finished file as. */
  readonly lead: string | null;
  readonly out: string | null;
}
/** A stretch of a lead: its render, what the user added to the matched loudness (dB), its crossfades. */
export interface Piece {
  readonly from: number;
  readonly to: number;
  readonly name: string;
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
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
export interface Sum {
  readonly do: "sum";
  /** `pan`: the number from −1 to 1 that the set's power says how far out. */
  readonly items: readonly { readonly name: string; readonly pan: number }[];
  /** Zero: as long as the longest. */
  readonly length: number;
  readonly set: Pick<ExportSet, "format" | "stereo" | "power" | "highPass" | "target" | "ceiling">;
  readonly folder: FileSystemDirectoryHandle;
  readonly name: string;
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
export type Job = Analyse | Render | Comp | Loose | Sum | Load;

export interface Results {
  analyse: Analysis;
  render: { readonly first: FirstReport | null; readonly second: SecondReport | null; readonly bytes: number };
  comp: { readonly bytes: number };
  loose: { readonly bytes: number };
  sum: { readonly lufs: number; readonly peak: number; readonly limited: number; readonly seconds: number };
  load: { readonly from: number; readonly x: Float32Array<ArrayBuffer>; readonly peaks: Float32Array<ArrayBuffer>; /** From the song's start, for `Engine.match`. */ readonly powers: Float64Array<ArrayBuffer> };
}

export type ToWorker =
  | { readonly start: WebAssembly.Module }
  | { readonly parts: readonly Part[]; readonly keys: readonly string[]; readonly rate: number }
  | { readonly n: number; readonly job: Job };
export type FromWorker = { readonly n: number; readonly ok: true; readonly value: unknown } | { readonly n: number; readonly ok: false; readonly reason: string };

/** One peak for this many samples in the drawn waveforms. */
export const PEAK = 512;
/** A recording has to fit a part at least this well to be read on it at all. */
export const LEAST_FIT = 0.35;
