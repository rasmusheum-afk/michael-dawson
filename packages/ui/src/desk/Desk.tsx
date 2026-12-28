// The Desk (docs/spec/rooms/desk.md; draft pp. 12–13; the Desk demo): one full-height console of
// channel strips. Inside a strip, top down: the head (number, × on hover), the chain on a thin
// wire (the fixed Utility tile, the added modules, the dashed + slot, the open wire, the fixed
// Pan+ tile), the fader block (dB readout, scale, track and knob, two meters), M and S, and the
// name (double-click renames). The strips end in a dashed ghost strip with +.
//
// A tile click opens its window; ⌥-click bypasses; Delete removes; dragging a tile moves it in
// the chain (owner's decision, 2026-12-06). Every change is one named step through `onEdit`.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { useChainMore } from "./chainMore.ts";
import type { ShaperView } from "./ShaperBody.tsx";
import { auxNode, sendNode, type FitRun, type SmartRun, type BinauralMeta, type BloomLoomClipStats, type ChorusQuadClipStats, type LevelerView, type LoomView, type PanOverview, type RenderState, type ReverbLook, type RideLanes } from "@md/graph";
import {
  setCompKey, setShaper, masterOf, masterModulesFor, MASTER_ID, activePoints, laneDbAt, laneKey, lanePoints, PAN,
  addAux, addChannel, addGroup, groupsOf, setOutput, addModule, copyTile, modulesFor, gainToDb, moveModule, removeChannel, removeModule, renameChannel, moveStrip, setHue, HUE_NAMES, setFaderDb, setModuleBypass, setUtility,
  FADER_MAX_DB, FADER_MIN_DB, MODULE_NAMES, type MelodyNote, type Edit, type LanePoint, type OutFormat, type SendSolution, type Place, type PlacePoint, type RideEvent, type SatModule, type TileKey, type Module, type Project, type Track, type EqSweep, type EqBand, type CompLoomModule, type ChorusQuad, type QuadReverb,
  type SmartWritten, type FitFlagKind,
} from "@md/project";
import { Meter } from "./Meter.tsx";
import { DESK_FADER, Slider } from "./Slider.tsx";
import { CROSS, LOGO, Logo, PLUS, liveryOf, type Setup } from "./logos.tsx";
import { menuKeyDown, useDismiss, useMenuFocus, useMenuPlace } from "./menuPlace.ts";
import { dbAt, fmtDb, posOf, SCALE } from "./taper.ts";
import { ModuleWindow } from "./windows.tsx";
import { MasterStrip, type MasterState, type MaximizerReadout, type MasterEqReadout } from "./MasterStrip.tsx";
import type { MetricsHear, MetricsRefAction, MetricsView } from "./metrics.ts";
import type { MeqHear, MeqRefAction, MeqView } from "./MeqWindow.tsx";
import type { MaxHear } from "./MaxWindow.tsx";
import type { MaxReadout } from "./max.ts";

/** An open module window: which strip, which tile ("utility", "pan" or a module id), where. */
/** A spectrogram of a clip's audio (the Noise editor): bytes row by row, row 0 the lowest, over
 *  source samples [from, to), on a log axis from `fmin` to `fmax`. */
export interface NoiseView {
  /** The clip's span of its source, in source samples (the whole that can be zoomed out to). */
  readonly clipFrom: number;
  readonly clipTo: number;
  /** Where `clipFrom` sits on the timeline, in samples (for the playhead). */
  readonly at: number;
  readonly bytes: Uint8Array;
  readonly cols: number;
  readonly rows: number;
  readonly from: number;
  readonly to: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly rate: number;
}

/** The Pitch guide's window (owner's Pitch guide, 2026-12-19): the host's span on the timeline,
 *  the melody notes under it and what its last render measured and did. Times are project
 *  samples; one reading per `hop` from `origin`; pitches are MIDI cents (6900 = A4), NaN where
 *  none. */
export interface PitchView {
  readonly from: number;
  readonly to: number;
  readonly rate: number;
  /** The melody lane it follows, or null when the project has none. */
  readonly lane: { readonly id: string; readonly name: string } | null;
  readonly lanes: readonly { readonly id: string; readonly name: string }[];
  /** The followed lane's notes, all of them, in order: what the roll edits (one named step each). */
  readonly melody: readonly MelodyNote[];
  /** The MIDI file last put on that lane, with its tracks, to choose another (the guide's Track). */
  readonly midi: { readonly file: string; readonly tracks: readonly { readonly name: string; readonly count: number }[]; readonly sel: number } | null;
  /** The host's audio as peaks (min and max per 64 samples of its source), the project sample of
   *  its source's sample 0, and the stretch it plays: the faint waveform under the roll. */
  readonly wave: { readonly peaks: Float32Array; readonly zero: number; readonly from: number; readonly to: number } | null;
  /** The melody tone is on for this lane. */
  readonly tone: boolean;
  /** The melody's notes under the host, with their trims; `at` and `key` name a note for a trim. */
  readonly notes: readonly { readonly at: number; readonly key: number; readonly start: number; readonly length: number; readonly cents: number; readonly trim: number; readonly glide: { readonly start: number; readonly length: number; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly to: number } | null; /** Its gap's centre before and after the last render, cents; NaN when not sung. */ readonly before: number; readonly after: number }[];
  readonly stats: {
    readonly hop: number;
    readonly origin: number;
    readonly sung: Float32Array;
    readonly reference: Float32Array;
    readonly weight: Float32Array;
    readonly correction: Float32Array;
    readonly dip: Float32Array;
    readonly phrases: readonly { readonly start: number; readonly end: number; readonly wow: boolean; readonly shift: number }[];
    readonly maxShift: number;
    readonly heldBack: boolean;
    readonly unpaid: boolean;
    readonly dipped: number;
    readonly deepest: number;
    readonly before: readonly number[];
    readonly after: readonly number[];
  } | null;
}

/** Bloom's window: the clip's span on the timeline with its ring, the chords under it and where
 *  the pedal is down (samples from the clip's start), and what the last render reported. */
export interface BloomView {
  readonly at: number;
  readonly length: number;
  readonly tail: number;
  readonly rate: number;
  readonly chords: readonly { readonly from: number; readonly to: number; readonly symbol: string }[];
  readonly pedal: readonly { readonly from: number; readonly to: number }[];
  readonly stats: { readonly resonators: number; readonly strings: number; readonly partials: number; readonly pedalDown: number; readonly ringDb: number } | null;
}

/** Bloom's window after the owner's Loom B artifact: where the host's audio starts on the
 *  timeline and how long it runs (the lanes' span); the lanes' sample at its start (a clip's
 *  source sample, so its lanes stay on its audio; a set's timeline sample, as its Noise editor's);
 *  the ring after it at these settings; and each part (a set's clips, from the host's start) with
 *  what its last render reported, the first part's as `stats` (null until it has rendered). */
export interface BloomLoomView {
  readonly at: number;
  readonly length: number;
  readonly origin: number;
  readonly tail: number;
  readonly rate: number;
  readonly stats: BloomLoomClipStats | null;
  readonly parts: readonly { readonly at: number; readonly stats: BloomLoomClipStats | null }[];
}

/** Chorus's window: what its last render on the clip (or the set's first clip) reported. */
export interface ChorusView {
  readonly stats: { readonly meanMs: readonly number[]; readonly wetDb: number } | null;
}

/** Chorus's window after the owner's Quad Chorus artifact: the lanes' span on the timeline (a
 *  clip's audio, or a set's from its first clip's start to its last one's end) and the rate; the
 *  tempo where it starts (Sync's note); each part (a set's clips) from the span's start with what
 *  its last render reported, the first part's as `stats` (null until it has rendered); what the
 *  settings alone draw (Separate, the delay overlap, the Chorus module's voices); and the gain
 *  Match loudness gives the processed audio, in dB (null when it is off). */
export interface ChorusQuadView {
  readonly at: number;
  readonly length: number;
  readonly rate: number;
  /** The tempo and the beat where the span starts. */
  readonly bpm: number;
  readonly beat: number;
  readonly stats: ChorusQuadClipStats | null;
  readonly parts: readonly { readonly at: number; readonly stats: ChorusQuadClipStats | null }[];
  readonly negotiation: ChorusQuadNegotiation | null;
  readonly matchDb: number | null;
}

/** Reverb's window after the owner's Quad Reverb artifact: what the last render on its host
 *  reported (how the engines agree, each one's energy over age, and the stage: the input and each
 *  engine's reverb over the input and its tail), where that render starts on the timeline, and the
 *  artifact's status: the engines being made again for the settings shown, and its words. Then the
 *  Space's picture (its response's peaks, or why there is none), the impulse responses in the
 *  Library's Impulses folder, and the gain Match loudness gives a clip's or set's audio (null when
 *  off, or on an aux). */
export interface ReverbQuadView {
  readonly on: "aux" | "clip";
  readonly rate: number;
  readonly look: ReverbLook | null;
  readonly at: number;
  readonly busy: readonly boolean[];
  readonly status: string;
  readonly state: "ok" | "busy" | "err";
  readonly space: { readonly peaks: Float64Array; readonly seconds: number } | { readonly peaks: null; readonly message: string };
  readonly impulses: readonly { readonly name: string; readonly fingerprint: string }[];
  readonly matchDb: number | null;
}

/** What playback lets you hear of an aux's Reverb from its window: the mix without the aux
 *  (Original), or the aux alone (Reverb only). View state, never an undo step. */
export interface ReverbAudition {
  readonly aux: string;
  readonly module: string;
  readonly mode: "original" | "reverb";
}

/** What the Chorus window draws from the settings alone (the engine's `chorusQuadNegotiate`):
 *  Separate's offsets (ms), how much each pair of modules' delays overlap (0 to 1, row by row),
 *  and the Chorus module's voices (cycles a second, or a beat when synced; start phase; centre
 *  delay in ms). */
export interface ChorusQuadNegotiation {
  readonly sepMs: readonly number[];
  readonly overlap: readonly (readonly number[])[];
  readonly sweep: readonly { readonly f: number; readonly ph: number; readonly centreMs: number }[];
}

/** The Spectral Attenuator's window (after the owner's High-End Tamer artifact): the last render
 *  on the clip (or the set's first clip), where the clip's span sits, Match level, the Delta's
 *  make-up and the status. The pictures are `cols × rows` bytes, time across the span, row 0 at
 *  1 kHz, log to 20 kHz: the cut in tenths of a dB, the spectrum in and out over −120 to 0 dB. */
export interface SpectralView {
  readonly stats: {
    readonly peakDb: number;
    readonly meanDb: number;
    readonly marks: readonly { readonly hz: number; readonly db: number }[];
    readonly levelDb: number;
    readonly cols: number;
    readonly cut: Uint8Array;
    readonly specIn: Uint8Array;
    readonly specOut: Uint8Array;
    readonly ms?: number;
  } | null;
  /** The span's first timeline sample and its length in samples, at `rate`, and whether any of
   *  its audio is stereo (the artifact's Recording row). */
  readonly at: number;
  readonly length: number;
  readonly rate: number;
  readonly stereo: boolean;
  /** Match level's gain in dB while it is on (the clip's auto-gain), else null. */
  readonly matchDb: number | null;
  /** How much louder the Delta plays, dB. */
  readonly deltaDb: number;
  readonly status: string;
  readonly state: "ok" | "busy" | "err";
  /** The Processed button's dot: no render yet, rendering, out of date, or up to date. */
  readonly fresh: "none" | "busy" | "stale" | "final";
  /** Print or Live; null for a Spectral Attenuator from before the artifact. */
  readonly tamer: "print" | "live" | null;
}

/** Delay's window: each side's time in samples as the clip's position on the tempo map resolves it. */
export interface DelayView {
  readonly rate: number;
  readonly left: number;
  readonly right: number;
}

/** Saturation's settings resolved, for its window (the engine's `satView`), with its latency. */
export interface SatView {
  readonly comp: number;
  readonly thd: number;
  readonly even: number;
  readonly harmonics: readonly number[];
  readonly curve: readonly number[];
  /** Samples the module is late by at its quality; the mix compensates it. */
  readonly latency: number;
  readonly rate: number;
}

/** Saturation's loudness line (the Saturator demo's), made in the background for a channel's
 *  Saturation: short-term loudness in and out per block from project sample `from` (LUFS, −200
 *  for silence), the integrated loudness in and out, and the output's peak in dBFS. */
export interface SatLoud {
  readonly state: "ready" | "measuring" | "empty";
  readonly loud: { readonly from: number; readonly block: number; readonly stIn: ArrayLike<number>; readonly stOut: ArrayLike<number>; readonly intIn: number; readonly intOut: number; readonly peakDb: number } | null;
  readonly message: string | null;
}

/** What the Noise editor measured on its last render (the engine's report, the artifact's tiles). */
export interface NoiseStats {
  /** The noise inside the samples after versus before, dB (negative is quieter); null when the
   *  samples lie outside every treat area or there is no sample. */
  readonly noiseDb: number | null;
  readonly cover: number;
  readonly frames: number;
  readonly levelDb: number;
  readonly modelled: boolean;
  readonly removedPeak: number;
  /** The model as display rows (row 0 lowest, the pictures' axis): dB re a full-scale sine,
   *  measured there, reached there. */
  readonly model: { readonly val: Float32Array; readonly meas: Uint8Array; readonly cover: Uint8Array } | null;
  /** How long the render and its pictures took, ms (display only). */
  readonly ms?: number;
}

/** One clip's pictures in the Noise editor (the artifact's): its input, its output and what was
 *  taken out, `cols × rows` bytes each (row 0 lowest, `fmin` to `fmax` on a log axis, −120..0 dB
 *  as 0..255), over `from` to `to` in the window's time (source samples for a clip, timeline
 *  samples for a set). */
export interface NoisePicture {
  readonly from: number;
  readonly to: number;
  readonly cols: number;
  readonly rows: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly x: Uint8Array;
  readonly y: Uint8Array;
  readonly r: Uint8Array;
}

/** The Noise editor's window after the artifact: the host's (first) clip's last render, every
 *  member's pictures, the status and how much louder "Removed noise" plays. */
export interface NoiseLook {
  readonly stats: NoiseStats | null;
  readonly pics: readonly NoisePicture[];
  readonly status: string;
  readonly state: "ok" | "busy" | "err";
  /** The Processed button's dot: no render yet, rendering, out of date, or up to date. */
  readonly fresh: "none" | "busy" | "stale" | "final";
  /** How much louder "Removed noise" plays, dB. */
  readonly removedDb: number;
  /** Whether any of the audio is stereo (the Recording row). */
  readonly stereo: boolean;
  /** The window's span: a clip's span of its source in source samples, a set's from its first
   *  clip to its last in timeline samples; where `clipFrom` sits on the timeline; the rate. */
  readonly clipFrom: number;
  readonly clipTo: number;
  readonly at: number;
  readonly rate: number;
}

/** A part of the spectrogram: source samples [from, to), pitch fmin to fmax, at a size in cells. */
export interface NoiseRequest {
  readonly from: number;
  readonly to: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly cols: number;
  readonly rows: number;
}

/** What playback lets you hear of a clip's or set's effects from a window: processed, as it was
 *  (its effects off), only what they took out (the Noise editor's), or only Bloom's resonance
 *  (Bloom's "Resonance only"). */
export interface NoiseAudition {
  readonly host: string;
  readonly module: string;
  readonly mode: "processed" | "original" | "removed" | "resonance";
}

/** What Smart-rider's window shows (pp. 68–69): its analysis state, the events (null until the
 *  analysis of the present input arrives), the ride the fader lane plays and the net change. */
/** What an EQ hears (its channel's clips through Utility and the live modules before it), for
 *  its graph (the Graph EQ artifact's analyser): rows on a log axis from fmin to fmax (row 0
 *  lowest). Display only. */
export interface EqSpectrum {
  readonly fmin: number;
  readonly fmax: number;
  /** Each row's mean power over the song, Mid and Side together, in dB. */
  readonly db: Float32Array;
  /** The analyser's frames: `cols` snapshots across the song, row by row (`[row * cols + col]`),
   *  −120..0 dB as 0..255, of the Mid and of the Side (null for a mono channel). Column `c` is
   *  centred on project sample `from + (c + 0.5) × span / cols`. */
  readonly cols: number;
  readonly mid: Uint8Array;
  readonly side: Uint8Array | null;
  readonly from: number;
  readonly span: number;
}

/** What the EQ window's Listen plays (the Graph EQ artifact): the output's Mid, Side, Left or
 *  Right alone, or a mono sum, on both speakers. View state, never an undo step. */
export interface EqListen {
  readonly strip: string;
  readonly module: string;
  readonly mode: "mid" | "side" | "left" | "right" | "mono";
}

/** The EQ points heard alone (the artifact's Solo): the EQ's other points are left out of what
 *  plays. View state, never an undo step. */
export interface EqSolo {
  readonly strip: string;
  readonly module: string;
  readonly bands: readonly number[];
}

/** The EQ's stereo readouts at the playhead (the artifact's): the correlation of Left and Right
 *  after the EQ and before it, the same below 150 Hz, and the Side's share of the power. */
export interface EqReadout {
  readonly rho: number;
  readonly rho0: number;
  readonly low: number;
  readonly side: number;
}

/** One EQ point's level as its detector reads it over the song, at the EQ's input: one value in
 *  dB every `blk` samples from project sample `from`. */
export interface EqLevels {
  readonly levels: Float32Array;
  readonly from: number;
  readonly blk: number;
}

export interface RiderView {
  readonly state: RenderState;
  readonly events: readonly RideEvent[] | null;
  readonly curve: readonly LanePoint[];
  /** The Leveler's curve and what its window shows (the loudness leveler artifact's lanes and
   *  figures), for a Smart-rider with the artifact's Leveler. */
  readonly level: LevelerView | null;
  readonly stats: { readonly share: number; readonly cut: number; readonly lift: number };
  readonly length: number;
  readonly rate: number;
  /** The module Smart-rider reads after (p. 67, "Reads: after …"). */
  readonly reads: string;
}

/** The fitted Smart-rider's window (the owner's Vocal-Rider page): what was read, and the dips and
 *  the gain the dials and the flags make of it. */
export interface FitView {
  readonly state: "empty" | "working" | "ready" | "failed";
  readonly message: string | null;
  /** Windows of 3 s looked through; a total of 0 while the channel is levelled and its chain runs. */
  readonly parts: { readonly done: number; readonly total: number } | null;
  /** The last reading: it stays while the next is made. */
  readonly run: FitRun | null;
  /** The dip of each 5 ms, dB, and the gain made of them. */
  readonly shape: Float32Array | null;
  readonly grid: Float32Array | null;
  /** The channel's first sample in the song, and the project's rate. */
  readonly from: number;
  readonly rate: number;
  /** "1 Before" is heard. */
  readonly before: boolean;
  /** A file is being saved. */
  readonly saving: boolean;
}

/** What Smart-rider's window draws (the loudness leveler artifact's lanes and figures for the
 *  whole ride as the mix plays it). */
/** The owner's Smart-Rider's window (its description, 2026-12-23): what the engine made of the
 *  channel, the lane as points, and what the module is doing. */
export interface SmartView {
  readonly state: "empty" | "analysing" | "ready" | "failed";
  readonly message: string | null;
  readonly parts: { readonly done: number; readonly total: number } | null;
  /** The last result: it stays while the next is made. */
  readonly run: SmartRun | null;
  /** The gains as Read would play them, or plays them; null until there are some. */
  readonly written: SmartWritten | null;
  /** In Read: the input changed since the gains were written. */
  readonly stale: boolean;
  /** The song's first clip and its length, project samples. */
  readonly from: number;
  readonly length: number;
  readonly rate: number;
}

export interface RiderLanesView {
  /** "ready": drawn for the ride as it is; "measuring": a newer one is being made (the last
   *  stays on screen); "empty": nothing to draw yet, `message` says why. */
  readonly state: "ready" | "measuring" | "empty";
  readonly message: string | null;
  readonly view: RideLanes | null;
  /** Where the project starts, in samples: the lanes hold the song from its first sample and
   *  show it from here. */
  readonly from: number;
  readonly rate: number;
}

/** What PAN+'s window shows (pp. 71–72): the global format, the state of this channel's binaural
 *  render (null outside Binaural), the path it plays and a Motion take in progress. */
export interface PanView {
  readonly format: OutFormat;
  readonly state: RenderState | null;
  readonly path: readonly PlacePoint[];
  readonly recording: readonly PlacePoint[] | null;
  readonly playing: boolean;
  readonly playhead: number;
  /** Hold for mono is held: the Mono bounce plays, whatever the format. */
  readonly hold: boolean;
  /** The whole mix's figures (the artifact's remix), null until first measured, and whether
   *  they are of the project as it is. */
  readonly overview: PanOverview | null;
  readonly fresh: boolean;
  readonly rate: number;
  /** A channel's binaural render state (the chips' marks), by id; null outside Binaural. */
  binState(stripId: string): RenderState | null;
  /** The channel's ear curves at its place (the artifact's shapeMeta) and their frequencies. */
  readonly meta: BinauralMeta | null;
  readonly metaFreqs: readonly number[];
  /** The channel's Stereo panner's output around the playhead (the goniometer). */
  readonly scope: { readonly l: Float32Array; readonly r: Float32Array } | null;
  /** The channel's binaural render's ear correlation, once it is made. */
  readonly iacc: number | null;
  /** Keep level's lift on the channel's fold (1 to 2), as last measured. */
  readonly keep: number;
}

/** What the Send window's compensation card shows (pp. 69–71). */
export interface SendCompView {
  readonly mode: "off" | "tone" | "level";
  readonly strength: number;
  readonly locked: boolean;
  /** The solve applied (frozen while out of date), or none yet. */
  readonly solve: SendSolution | null;
  /** The solve's state; null when there is nothing to solve. */
  readonly state: RenderState | null;
  /** The layer's deepest move, for the readout. */
  readonly peak: { readonly db: number; readonly hz: number } | null;
}

export interface RiderAudition {
  readonly strip: string;
  readonly mode: "bypass" | "removed";
}

/** The Compressor window's lanes and figures (owner's LUFS compressor artifact, 2026-12-10). */
export interface CompView {
  /** "ready": drawn for the settings shown; "measuring": a newer one is being made (the last
   *  stays on screen); "empty": nothing to draw yet, `message` says why. */
  readonly state: "ready" | "measuring" | "empty";
  readonly message: string | null;
  readonly view: LoomView | null;
  /** The project sample where the view's first millisecond starts. */
  readonly from: number;
  readonly rate: number;
}

/** What the Compressor's window plays instead of the mix: the channel with that compressor
 *  bypassed ("original": Original, or B held), or only what it changes ("removed": the original
 *  minus the processed sound, D held). */
export interface CompAudition {
  readonly strip: string;
  readonly module: string;
  readonly mode: "original" | "removed";
}

/** An open window: a module (or Utility, Pan+ or Send) on a strip, or an effect tried on a clip
 *  or set. One is open at a time; it opens large and centred, where it can be moved. */
export interface DeskWindow {
  readonly strip: string;
  readonly key: string;
}

export interface PresetsApi {
  /** The presets saved for a module kind, by name; null while they are read. */
  names(kind: Module["kind"]): readonly string[] | null;
  save(hostId: string, moduleId: string, name: string): Promise<boolean>;
  load(hostId: string, moduleId: string, name: string): Promise<void>;
}

export interface DeskProps {
  readonly project: Project;
  /** The master render's state and the Maximizer's readouts (Phase 7). Absent: no master strip. */
  readonly masterState?: MasterState;
  readonly masterReport?: MaximizerReadout | MaxReadout | null;
  readonly masterEqReport?: MasterEqReadout | null;
  readonly bounceStates?: Readonly<Record<"mono" | "stereo" | "binaural", MasterState>>;
  /** The Master EQ window's references, the span its render read and its failures (view state),
   *  and what it lets you hear. */
  readonly meqView?: MeqView | null;
  onMeqRef?(a: MeqRefAction): void;
  onMeqAudition?(mode: MeqHear | null): void;
  /** What the Maximizer's window lets you hear (view state). */
  onMaxAudition?(h: MaxHear | null): void;
  /** Master Metrics' readings, its reference and what its window lets you hear (view state). */
  readonly metricsView?: MetricsView | null;
  onMetricsRef?(a: MetricsRefAction): void;
  onMetricsHear?(h: MetricsHear): void;
  readonly selected: string | null;
  readonly windows: readonly DeskWindow[];
  /** Post-fader peaks per strip (linear), for the meters. */
  readonly meters: ReadonlyMap<string, readonly [number, number]>;
  /** The compressor's present gain change at a module position, in dB. */
  compGain(trackId: string, index: number): number;
  /** The gain auto-gain applies after the live module at a position now, in dB. */
  autoGainDb?(trackId: string, index: number): number;
  /** A rendered-path node's state (sends and auxes). */
  renderState(node: string): RenderState;
  /** Automation (pp. 78–79): A is held, which lanes are armed (by lane key: a strip id for its
   *  fader, id:pan, id:send:aux), and where playback is. */
  readonly aHeld: boolean;
  readonly armed: ReadonlySet<string>;
  readonly playing: boolean;
  readonly playhead: number;
  onArm(laneKey: string): void;
  /** Hold A and click a module's control (its tile: on and off; a control in its window, by its
   *  name; `point` is the EQ point selected), version 8. */
  onArmParam?(stripId: string, moduleId: string, label: string, point: number | null): void;
  /** A was held for something other than a lane (PAN+'s position automation): the tap does not
   *  switch rooms, and the words say what it did. */
  onAUsed?(words: string): void;
  onRide(laneKey: string, value: number | null): void;
  onSelect(trackId: string | null, add?: boolean): void;
  /** Strips linked by ⇧-click (version 8): they move together. */
  readonly linked?: ReadonlySet<string>;
  onEdit(label: string, edit: (p: Project) => Edit): void;
  /** A drag in progress: the project as it would be, so playback follows; null ends it. */
  onPreview(p: Project | null): void;
  /** The Library's Presets/ role: saved settings per module (absent: no preset row). */
  readonly presets?: PresetsApi;
  onWindows(next: readonly DeskWindow[]): void;
  onTrack(trackId: string, patch: { mute?: boolean; solo?: boolean }): void;
  /** The Noise editor's spectrogram of a clip or set (its first clip), and what its last render
   *  measured. Only for effect windows. */
  noiseView?(hostId: string, req?: NoiseRequest): NoiseView | null;
  /** Move the playhead to a source sample of the clip (the Noise editor's ruler). */
  onNoiseSeek?(hostId: string, sourceSample: number): void;
  /** What playback lets you hear of a Noise editor: the clip processed, as it was, or only what
   *  was taken out (played louder: see `NoiseLook.removedDb`). View state, never an undo step. */
  noiseAudition?: NoiseAudition;
  onNoiseAudition?(hostId: string, moduleId: string, mode: NoiseAudition["mode"]): void;
  noiseStats?(hostId: string, moduleId: string): NoiseStats | null;
  noiseLook?(hostId: string, moduleId: string): NoiseLook | null;
  /** Pitch's traces and notes for a clip or set (its first clip); null until it has rendered. */
  pitchView?(hostId: string, moduleId: string): PitchView | null;
  /** The Pitch guide: another track of the lane's MIDI file, a MIDI file for a lane (null: a new
   *  lane), the melody tone for a lane (null: off), and a short tone at a pitch in cents. */
  onMidiTrack?(i: number): void;
  onImportMelody?(laneId: string | null, file: File): void;
  onMelodyTone?(laneId: string | null): void;
  onBlip?(cents: number): void;
  /** Bloom's chords, pedal and report for a clip or set (its first clip). */
  bloomView?(hostId: string, moduleId: string): BloomView | null;
  /** Bloom after Loom B: its lanes' span and axis, ring and last renders for a clip or set. */
  bloomLoomView?(hostId: string, moduleId: string): BloomLoomView | null;
  chorusView?(hostId: string, moduleId: string): ChorusView | null;
  /** Chorus after the Quad Chorus artifact: its lanes' span, renders and figures. */
  chorusQuadView?(hostId: string, moduleId: string, shown?: ChorusQuad): ChorusQuadView | null;
  /** Reverb after the Quad Reverb artifact: its last render's look, its status, the Space's
   *  picture and the impulse responses there are. */
  reverbQuadView?(hostId: string, moduleId: string, shown?: QuadReverb): ReverbQuadView | null;
  /** Choose an impulse response from the Library's Impulses folder as the Space: read first, then
   *  one step. */
  onChooseImpulse?(hostId: string, moduleId: string, file: { readonly name: string; readonly fingerprint: string }): void;
  /** An aux's Reverb heard from its window: Original or Reverb only (view state). */
  reverbAudition?: ReverbAudition;
  onReverbAudition?(auxId: string, moduleId: string, mode: ReverbAudition["mode"] | null): void;
  spectralView?(hostId: string, moduleId: string): SpectralView | null;
  delayView?(hostId: string, moduleId: string): DelayView | null;
  /** Saturation's curve, harmonics and latency for a set of its settings. */
  satView?(m: Omit<SatModule, "id" | "kind" | "bypass">): SatView | null;
  /** The Volume shaper's last trigger and the two sounds around it (version 8). */
  shaperView?(stripId: string, moduleId: string): ShaperView | null;
  /** Saturation's oscilloscope: the strip at the playhead into and out of the module. */
  satScope?(stripId: string, moduleId: string, m: Omit<SatModule, "id" | "kind" | "bypass">): { input: Float32Array; output: Float32Array } | null;
  /** Saturation's loudness line in and out, and its peak, for the settings shown. */
  satLoud?(stripId: string, moduleId: string, m: Omit<SatModule, "id" | "kind" | "bypass">): SatLoud;
  riderView?(stripId: string): RiderView | null;
  riderLanes?(stripId: string): RiderLanesView;
  smartView?(stripId: string): SmartView | null;
  fitView?(stripId: string): FitView | null;
  /** The fitted Smart-rider's dials while they are turned; null once they are let go. */
  onFitDials?(stripId: string, dials: { readonly depth?: number; readonly threshold?: number } | null): void;
  /** Hear the channel before its rider, or with it. */
  onFitBefore?(stripId: string, before: boolean): void;
  /** Flag what is wrong at the playhead. */
  onFitFlag?(stripId: string, kind: FitFlagKind): void;
  /** Save the channel as the rider hears it, with or before the rider, or the flags and notes. */
  onFitSave?(stripId: string, what: "rider" | "before" | "flags"): void;
  /** Read the channel again. */
  onSmartAgain?(stripId: string): void;
  /** Write only this stretch of the lane again. */
  onSmartWriteIn?(stripId: string, span: { readonly from: number; readonly to: number } | null): void;
  /** Highlight a stretch of the channel, which playback loops (null: none). */
  onLoopSpan?(stripId: string, span: { readonly from: number; readonly to: number } | null): void;
  /** The stretch highlighted on this channel, if any. */
  loopSpan?(stripId: string): { readonly from: number; readonly to: number } | null;
  /** The LUFS compressor's lanes and figures for the settings shown. */
  compView?(stripId: string, m: CompLoomModule): CompView;
  /** Which compressor is heard bypassed from its window, if any. View state. */
  compAudition?: CompAudition;
  onCompAudition?(stripId: string, moduleId: string, mode: CompAudition["mode"] | null): void;
  /** Play or stop, as Space does. */
  onTogglePlay?(): void;
  /** The channel's spectrum before its modules, behind the EQ's curve; null for an aux or master. */
  eqSpectrum?(stripId: string, moduleId: string): EqSpectrum | null;
  riderAudition?: RiderAudition;
  /** The EQ's Sweep (design chat p. 110): view state, heard while on. */
  eqSweep?: EqSweep;
  onEqSweep?(s: EqSweep | null): void;
  /** Make the swept cut a point on its EQ, static or dynamic (one step): the sweep heard, or the
   *  settings given while it is off. */
  onEqSweepCommit?(kind: "static" | "dynamic", s?: EqSweep): void;
  /** The EQ window's Listen and Solo (view state), its readouts at the playhead and a point's
   *  level over the song (display only). */
  eqListen?: EqListen;
  onEqListen?(strip: string, module: string, mode: EqListen["mode"] | null): void;
  eqSolo?: EqSolo;
  onEqSolo?(strip: string, module: string, bands: readonly number[]): void;
  eqReadout?(strip: string, module: string): EqReadout | null;
  /** "measuring" while the level is being made. */
  eqLevels?(strip: string, module: string, band: EqBand): EqLevels | null | "measuring";
  /** How far a dynamic EQ point has moved now, in dB. */
  eqMoved?(trackId: string, moduleId: string, band: number): number;
  panView?(stripId: string): PanView | null;
  sendCompView?(stripId: string): SendCompView | null;
  /** Motion (p. 72): the puck's place while recording; null when the hand lets go. */
  onMotion?(stripId: string, place: Place | null): void;
  /** PAN+'s Hold for mono: held, the Mono bounce plays (view state, never an undo step). */
  onPanHold?(on: boolean): void;
  onRiderAudition?(stripId: string, mode: RiderAudition["mode"] | null): void;
  /** Move the playhead to a project sample. */
  onSeek?(at: number): void;
  /** ⌘C on a tile: keep its settings to paste onto the selected strip with ⌘V. */
  onCopyTile?(strip: string, key: TileKey, name: string): void;
  /** Say why something cannot be done, as a refusal (a listening setup that is not built). */
  onRefuse?(why: string): void;
  /** The listening setup (view state). */
  readonly monitor?: Setup;
  onMonitor?(k: Setup): void;
  /** Add a channel, group bus or aux (its + or N), one step, and select it (the Desk artifact's
   *  addStrip). Returns the new strip, or null when it was refused. */
  onAddStrip?(kind: "channel" | "group" | "aux"): string | null;
}

/** A pan in words: centre, or how far left or right out of 100. */
export const panWords = (x: number) => (Math.abs(x) < 0.005 ? "centre" : `${Math.round(Math.abs(x) * 100)} ${x < 0 ? "left" : "right"}`);

/** Each tile's name (the logos and liveries are the Desk artifact's, logos.tsx). */
const TILE_NAME: Record<"U" | Module["kind"] | "pan" | "send", string> = { U: "Utility", send: "Send", pan: "Pan+", ...MODULE_NAMES };

/** The add-module lists after the artifact's (Main, Extra): what each strip can hold here, and
 *  where the rest go, in words. The master has its own list (MasterStrip). */
const MAIN: readonly Module["kind"][] = ["eq", "comp", "rider"];
const EXTRA: readonly Module["kind"][] = ["noise", "pitch", "spectral", "sat", "bloom", "chorus", "delay", "shaper", "reverb"];

/** The last three modules added from a + (owner's list for version 8: "Recent modules first"),
 *  newest first; kept on this computer between sessions. */
const RECENT_KEY = "md-recent-modules";
let recent: Module["kind"][] = (() => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? (v.filter((x) => typeof x === "string") as Module["kind"][]).slice(0, 3) : [];
  } catch {
    return [];
  }
})();
function noteRecent(k: Module["kind"]): void {
  recent = [k, ...recent.filter((x) => x !== k)].slice(0, 3);
  try {
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // Storage refused (private window): the list lasts this session.
  }
}

/** The + menu's groups: Recent (the last three used that this strip holds), then Main and Extra,
 *  showing only what this strip can hold (owner's list for version 8: "Don't show unavailable
 *  options"). */
function menuGroups(canHold: readonly Module["kind"][]): [string, readonly Module["kind"][]][] {
  const rec = recent.filter((k) => canHold.includes(k));
  const out: [string, readonly Module["kind"][]][] = [];
  if (rec.length) out.push(["Recent", rec]);
  for (const [head, list] of [["Main", MAIN], ["Extra", EXTRA]] as const) {
    const ks = list.filter((k) => canHold.includes(k) && !rec.includes(k));
    if (ks.length) out.push([head, ks]);
  }
  return out;
}
function whereElse(kind: Module["kind"], aux: boolean, group: boolean): { note: string; why: string } {
  if (group) return kind === "rider" ? { note: "channels", why: "Smart-rider rides a channel's fader: put it on a channel." } : kind === "reverb" ? { note: "aux", why: "Reverb goes on an aux: add one with the green + and send to it." } : { note: "clips", why: `${MODULE_NAMES[kind]} goes on a clip or a set, from its Effects chip (F on the Deck).` };
  if (aux) return kind === "rider" ? { note: "channels", why: "Smart-rider rides a channel's fader: put it on a channel." } : { note: "clips", why: `${MODULE_NAMES[kind]} goes on a clip or a set, from its Effects chip (F on the Deck).` };
  return kind === "reverb" ? { note: "aux", why: "In this version Reverb goes on an aux: add one with the green + and send to it." } : { note: "clips", why: `${MODULE_NAMES[kind]} goes on a clip or a set, from its Effects chip (F on the Deck).` };
}

export function Desk(props: DeskProps) {
  const { project, windows } = props;
  const [menu, setMenu] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ strip: string; db: number } | null>(null);
  // The channels' sideways scroll bar takes height from their strips where scroll bars are drawn
  // in the page (classic ones); the master and the right side leave the same room at the bottom,
  // so every fader keeps one baseline.
  const consoleBox = useRef<HTMLDivElement>(null);
  const chans = useRef<HTMLDivElement>(null);
  // A plain wheel scrolls the channels sideways when they do not all fit (owner's list,
  // 2026-12-19); a fader, knob or field that takes the wheel itself keeps it.
  useEffect(() => {
    const el = chans.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // a sideways swipe scrolls by itself
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, select, textarea, [role='slider']")) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  useEffect(() => {
    const c = chans.current;
    const box = consoleBox.current;
    if (!c || !box) return;
    const measure = () => box.style.setProperty("--md-hbar", `${Math.max(0, c.offsetHeight - c.clientHeight)}px`);
    const ro = new ResizeObserver(measure);
    ro.observe(c);
    measure();
    return () => ro.disconnect();
  }, []);

  const isOpen = (strip: string, key: string) => windows.some((w) => w.strip === strip && w.key === key);
  // A new strip is selected and scrolled into view (the Desk artifact's addStrip).
  const add = (kind: "channel" | "group" | "aux") => {
    if (!props.onAddStrip) {
      props.onEdit(kind === "channel" ? "Add channel" : kind === "group" ? "Add group bus" : "Add aux", (p) => (kind === "channel" ? addChannel(p) : kind === "group" ? addGroup(p) : addAux(p)));
      return;
    }
    const id = props.onAddStrip(kind);
    if (id) requestAnimationFrame(() => document.querySelector(`[data-strip="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
  };
  // One menu at a time (owner's notes, 2026-12-10): opening a window closes the one before it.
  const toggle = (strip: string, key: string) => {
    if (isOpen(strip, key)) return props.onWindows(windows.filter((w) => !(w.strip === strip && w.key === key)));
    props.onWindows([{ strip, key }]);
  };

  const strip = (t: Track, label: string, aux: boolean, group = false) => (
          <Strip
            key={t.id}
            {...props}
            track={t}
            label={label}
            aux={aux}
            group={group}
            menuOpen={menu === t.id}
            setMenu={(open) => setMenu(open ? t.id : null)}
            isOpen={(k) => isOpen(t.id, k)}
            toggle={(k) => toggle(t.id, k)}
            faderPreview={preview?.strip === t.id ? preview.db : null}
            setFaderPreview={(db) => setPreview(db === null ? null : { strip: t.id, db })}
          />
  );

  return (
    <div className={`md-desk${props.playing ? " md-playing" : ""}`} aria-label="The Desk" onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("md-console")) setMenu(null); }}>
      {/* One console row, at least as tall as the room, so every strip stretches to the tallest
          and the faders share one baseline (the Desk artifact's .console). */}
      <div className="md-console" ref={consoleBox}>
      <div className="md-desk-chans" role="list" aria-label="Channels" ref={chans}>
        {project.tracks.map((t, i) => strip(t, String(i + 1), false))}
        <div className="md-ghost" role="listitem">
          <button className="md-add" data-guide="add-channel" aria-label="New channel" title="New channel" onClick={() => add("channel")}><Logo>{PLUS}</Logo><span>Channel</span></button>
        </div>
      </div>
      {props.masterState !== undefined && (
        <div className="md-desk-master" role="list" aria-label="Master">
          <MasterStrip project={project} meters={props.meters} masterState={props.masterState} selected={props.selected === MASTER_ID} onSelect={() => props.onSelect(MASTER_ID)} {...(props.onRefuse ? { onRefuse: props.onRefuse } : {})} {...(props.monitor ? { monitor: props.monitor } : {})} {...(props.onMonitor ? { onMonitor: props.onMonitor } : {})} masterReport={props.masterReport ?? null} masterEqReport={props.masterEqReport ?? null} {...(props.bounceStates ? { bounceStates: props.bounceStates } : {})} onEdit={props.onEdit} onPreview={props.onPreview} isOpen={(k) => isOpen(MASTER_ID, k)} toggle={(k) => toggle(MASTER_ID, k)}
            playing={props.playing} playhead={props.playhead} {...(props.onTogglePlay ? { onTogglePlay: props.onTogglePlay } : {})} {...(props.onSeek ? { onSeek: props.onSeek } : {})}
            meqView={props.meqView ?? null} {...(props.onMeqRef ? { onMeqRef: props.onMeqRef } : {})} {...(props.onMeqAudition ? { onMeqAudition: props.onMeqAudition } : {})} {...(props.onMaxAudition ? { onMaxAudition: props.onMaxAudition } : {})}
            metricsView={props.metricsView ?? null} {...(props.onMetricsRef ? { onMetricsRef: props.onMetricsRef } : {})} {...(props.onMetricsHear ? { onMetricsHear: props.onMetricsHear } : {})} />
        </div>
      )}
      <div className="md-desk-side md-desk-groups" role="list" aria-label="Group buses">
        {groupsOf(project).map((g, i) => strip(g, `G${i + 1}`, false, true))}
        <div className="md-ghost" role="listitem">
          <button className="md-add md-add-group" data-guide="add-group" aria-label="New group bus" title="New group bus" onClick={() => add("group")}><Logo>{PLUS}</Logo><span>Group</span></button>
        </div>
      </div>
      <div className="md-desk-side" role="list" aria-label="Auxes">
        {project.auxes.map((a, i) => strip(a, `A${i + 1}`, true))}
        <div className="md-ghost" role="listitem">
          <button className="md-add md-add-aux" data-guide="add-aux" aria-label="New aux" title="New aux" onClick={() => add("aux")}><Logo>{PLUS}</Logo><span>Aux</span></button>
        </div>
      </div>
      </div>
      {windows.map((w) => {
        const ti = project.tracks.findIndex((x) => x.id === w.strip);
        const ai = project.auxes.findIndex((x) => x.id === w.strip);
        const gi = groupsOf(project).findIndex((x) => x.id === w.strip);
        if (w.strip === MASTER_ID) {
          // The master's shared-recipe modules (the Master Compressor) open the channel module's window.
          const shared = masterModulesFor(project).filter((x): x is Extract<typeof x, Module> => x.kind === "comp") as Module[];
          if (!shared.some((x) => x.id === w.key)) return null;
          const strip: Track = { id: MASTER_ID, name: "Master", hue: 0, gain: masterOf(project).gain, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: shared, sends: [], lanes: [], clips: [], family: null };
          return <ModuleWindow key={`${w.strip}:${w.key}`} {...props} win={w} track={strip} label="M" aux={false} />;
        }
        const t = ti >= 0 ? project.tracks[ti] : ai >= 0 ? project.auxes[ai] : groupsOf(project)[gi];
        if (!t) return null;
        // PAN+'s window stays open when its chips switch it to another channel.
        return <ModuleWindow key={w.key === "pan" ? "pan" : `${w.strip}:${w.key}`} {...props} win={w} track={t} label={ti >= 0 ? String(ti + 1) : ai >= 0 ? `A${ai + 1}` : `G${gi + 1}`} aux={ai >= 0} />;
      })}
    </div>
  );
}

interface StripProps extends DeskProps {
  readonly track: Track;
  /** "1", "2"… for channels, "A1"… for auxes. */
  readonly label: string;
  readonly aux: boolean;
  /** A group bus (G1…): sums channels, holds the live modules, no Send yet. */
  readonly group: boolean;
  readonly menuOpen: boolean;
  setMenu(open: boolean): void;
  isOpen(key: string): boolean;
  toggle(key: string): void;
  readonly faderPreview: number | null;
  setFaderPreview(db: number | null): void;
}

/** The drag type of a strip being moved on the Desk. */
const STRIP_DRAG = "application/x-md-strip";

function Strip(p: StripProps) {
  const t = p.track;
  const [renaming, setRenaming] = useState(false);
  const chain = useRef<HTMLDivElement>(null);
  useChainMore(chain);
  const slot = useRef<HTMLButtonElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const menuStyle = useMenuPlace(p.menuOpen, slot, menuBox);
  const canHold = modulesFor(p.aux, p.group);
  const groups = groupsOf(p.project);
  const soloed = p.aux ? p.project.auxes.some((x) => x.solo) : p.group ? groups.some((x) => x.solo) : p.project.tracks.some((x) => x.solo) || p.project.auxes.some((x) => x.solo) || groups.some((x) => x.solo);
  const viaGroup = !p.aux && !p.group && t.out !== undefined ? groups.find((g) => g.id === t.out) : undefined;
  const silent = t.mute || (viaGroup?.mute ?? false) || (soloed && !t.solo && !(viaGroup?.solo ?? false));
  const kindName = p.aux ? "Aux" : p.group ? "Group bus" : "Channel";
  const [outMenu, setOutMenu] = useState(false);
  const outBtn = useRef<HTMLButtonElement>(null);
  const outBox = useRef<HTMLDivElement>(null);
  const outStyle = useMenuPlace(outMenu, outBtn, outBox, 180);
  // A press anywhere outside an open menu closes it (the Desk artifact).
  useDismiss(p.menuOpen, () => p.setMenu(false), [slot, menuBox]);
  useDismiss(outMenu, () => setOutMenu(false), [outBtn, outBox]);
  useMenuFocus(p.menuOpen, menuBox);
  useMenuFocus(outMenu, outBox);
  const lane = activePoints(t);
  const laneDb = laneDbAt(lane, p.playhead);
  // The pan moves by itself along its lane during playback (pp. 78–79).
  const panLane = lanePoints(t, PAN);
  const panNow = laneDbAt(panLane, p.playhead) ?? t.pan;
  const armed = p.armed.has(t.id);
  const riding = armed && p.playing;
  // An automated fader moves by itself; while a hand overrides it, a ghost marks the lane.
  const db = p.faderPreview ?? laneDb ?? gainToDb(t.gain);

  // A fader change is one step; while the lane is armed and playing, the hand rides it instead.
  const commitDb = (v: number) => {
    if (riding) return;
    p.onEdit(`Fader · ${t.name}`, (q) => setFaderDb(q, t.id, v));
  };

  const bypassLabel = (name: string, off: boolean) => `${off ? "Bypass" : "Unbypass"} · ${name} · ${t.name}`;

  const tileKey = (key: string, m: Module | null) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.code === "KeyC" && !e.shiftKey && !e.altKey) {
      const tk = m ? ({ module: m.id } as const) : key === "utility" || key === "pan" ? key : null;
      if (tk && p.onCopyTile) {
        e.preventDefault();
        e.stopPropagation();
        p.onCopyTile(t.id, tk, m ? MODULE_NAMES[m.kind] : key === "utility" ? "Utility" : "Pan");
      }
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && m) {
      e.preventDefault();
      e.stopPropagation();
      p.onEdit(`Remove · ${MODULE_NAMES[m.kind]} · ${t.name}`, (q) => removeModule(q, t.id, m.id));
      p.onWindows(p.windows.filter((w) => !(w.strip === t.id && w.key === m.id)));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey) {
        if (m) p.onEdit(bypassLabel(MODULE_NAMES[m.kind], !m.bypass), (q) => setModuleBypass(q, t.id, m.id, !m.bypass));
        else if (key === "utility") p.onEdit(bypassLabel("Utility", !t.utility.bypass), (q) => setUtility(q, t.id, { bypass: !t.utility.bypass }));
      } else p.toggle(key);
    }
  };

  // A tile click opens its window; ⌥-click bypasses; a vertical drag moves an added module.
  // ⌥-drag copies a tile's settings onto the strip it is dropped on ("Option copies").
  const drag = useRef<{ id: string; x0: number; y0: number; moved: boolean; copy: boolean } | null>(null);
  const [dragY, setDragY] = useState<{ id: string; dy: number } | null>(null);
  const tileOf = (key: string, m: Module | null): TileKey | null => (m ? { module: m.id } : key === "utility" || key === "pan" ? key : null);
  const tileName = (key: string, m: Module | null) => (m ? MODULE_NAMES[m.kind] : key === "utility" ? "Utility" : "Pan");
  const tileDown = (key: string, m: Module | null) => (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    if (e.altKey ? !tileOf(key, m) : !m) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: m ? m.id : key, x0: e.clientX, y0: e.clientY, moved: false, copy: e.altKey };
  };
  const tileMove = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    d.moved = true;
    if (d.copy) {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-strip]")?.dataset.strip ?? null;
      document.querySelectorAll(".md-copy-target").forEach((el) => el.classList.remove("md-copy-target"));
      if (target && target !== t.id) document.querySelector(`[data-strip="${target}"]`)?.classList.add("md-copy-target");
      return;
    }
    setDragY({ id: d.id, dy: e.clientY - d.y0 });
  };
  const tileUp = (key: string, m: Module | null) => (e: RPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    setDragY(null);
    document.querySelectorAll(".md-copy-target").forEach((el) => el.classList.remove("md-copy-target"));
    if (d?.moved && d.copy) {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-strip]")?.dataset.strip;
      const tk = tileOf(key, m);
      const to = [...p.project.tracks, ...p.project.auxes].find((x) => x.id === target);
      if (!tk || !to || to.id === t.id) return;
      p.onEdit(`Copy · ${tileName(key, m)} · ${t.name} → ${to.name}`, (q) => copyTile(q, t.id, tk, to.id));
      return;
    }
    if (d?.moved && m) {
      const tiles = [...(chain.current?.querySelectorAll<HTMLElement>("[data-module]") ?? [])];
      const others = tiles.filter((el) => el.dataset.module !== m.id);
      const to = others.filter((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 < e.clientY; }).length;
      const from = t.modules.findIndex((x) => x.id === m.id);
      if (to !== from) p.onEdit(`Move · ${MODULE_NAMES[m.kind]} · ${t.name}`, (q) => moveModule(q, t.id, m.id, to));
      return;
    }
    if (e.altKey) {
      if (m) p.onEdit(bypassLabel(MODULE_NAMES[m.kind], !m.bypass), (q) => setModuleBypass(q, t.id, m.id, !m.bypass));
      else if (key === "utility") p.onEdit(bypassLabel("Utility", !t.utility.bypass), (q) => setUtility(q, t.id, { bypass: !t.utility.bypass }));
      return;
    }
    // Hold A and click the pan arms its lane (on pointer down) and opens nothing.
    if (key === "pan" && p.aHeld) return;
    p.toggle(key);
  };

  const STATE_WORDS: Record<RenderState, string> = { hatched: "out of date", progress: "rendering", outlined: "draft", solid: "" };
  const keyable = (m: Module) => (m.kind === "comp" && m.design === "loom") || m.kind === "shaper";
  const nameOf = (id: string) => p.project.tracks.find((x) => x.id === id)?.name ?? "a channel";
  const keyNames = (m: Module): string | null => (m.kind === "comp" && m.design === "loom" && m.key ? nameOf(m.key) : m.kind === "shaper" && m.sources.length ? m.sources.map(nameOf).join(", ") : null);
  const keyFrom = (m: Module, src: string) => {
    if (!p.project.tracks.some((x) => x.id === src)) return p.onRefuse?.("A sidechain comes from a channel: drag a channel's strip onto the tile.");
    if (src === t.id) return p.onRefuse?.("A channel cannot key its own module: drag another channel's strip onto it.");
    if (m.kind === "shaper") {
      if (m.sources.includes(src)) return p.onRefuse?.(`${nameOf(src)} already triggers this Volume shaper.`);
      p.onEdit(`Sidechain · ${nameOf(src)} → Volume shaper · ${t.name}`, (q) => setShaper(q, t.id, m.id, { sources: [...m.sources, src] }));
    } else p.onEdit(`Sidechain · ${nameOf(src)} → Compressor · ${t.name}`, (q) => setCompKey(q, t.id, m.id, src));
  };
  const tile = (key: string, kind: "U" | Module["kind"] | "pan" | "send", m: Module | null, off: boolean, sub?: string, state?: RenderState) => {
    const lv = liveryOf(kind);
    const l = { name: TILE_NAME[kind] };
    const words = state ? STATE_WORDS[state] : "";
    const kn = m ? keyNames(m) : null;
    const name = `${l.name}${sub ? `, ${sub}` : ""}${kn ? `, keyed from ${kn}` : ""}${off ? ", bypassed" : ""}${words ? `, ${words}` : ""}`;
    const dy = dragY && m && dragY.id === m.id ? dragY.dy : 0;
    return (
      <button
        key={key}
        className={`md-mod ${lv.className}${off ? " md-off" : ""}${p.isOpen(key) ? " md-open" : ""}${key === "pan" && panLane.length ? " md-automated" : ""}${key === "pan" && p.armed.has(laneKey(t.id, PAN)) ? " md-armed" : ""}${m && [...p.armed].some((k) => k.startsWith(`${t.id}:param:${m.id}:`)) ? " md-armed" : ""}${m && t.lanes.some((l) => l.target === "param" && l.module === m.id && l.active >= 0) ? " md-automated" : ""}${dy ? " md-dragging" : ""}${state && state !== "solid" ? ` md-${state}` : ""}`}
        style={{ ...lv.style, transform: dy ? `translateY(${dy}px)` : undefined }}
        data-module={m ? m.id : undefined}
        data-key={key}
        data-guide={`tile:${kind}`}
        aria-label={`${name}, ${t.name}`}
        aria-pressed={p.isOpen(key)}
        title={`${l.name}: click opens, ⌥-click bypasses${m ? ", Delete removes, drag moves" : ""}${m || key === "utility" || key === "pan" ? ", ⌥-drag onto another strip copies its settings, ⌘C copies" : ""}`}
        onPointerDownCapture={key === "pan" ? (e) => {
          // Hold A and click the pan: create its lane and arm it.
          if (!p.aHeld) return;
          e.stopPropagation();
          e.preventDefault();
          p.onArm(laneKey(t.id, PAN));
        } : m && p.onArmParam ? (e) => {
          // Hold A and click a module's tile: its on and off rides (version 8).
          if (!p.aHeld) return;
          e.stopPropagation();
          e.preventDefault();
          p.onArmParam!(t.id, m.id, "On", null);
        } : undefined}
        onPointerDown={tileDown(key, m)}
        onPointerMove={tileMove}
        onPointerUp={tileUp(key, m)}
        onKeyDown={tileKey(key, m)}
        // Sidechain in one gesture (version 8, p. 50): drop another channel's strip on the
        // Compressor's tile to key it, or on the Volume shaper's to add it as a trigger.
        onDragOver={m && keyable(m) ? (e) => { if (e.dataTransfer.types.includes(STRIP_DRAG)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "link"; } } : undefined}
        onDrop={m && keyable(m) ? (e) => {
          const src = e.dataTransfer.getData(STRIP_DRAG);
          if (!src) return;
          e.preventDefault();
          e.stopPropagation();
          setDropAt(null);
          keyFrom(m, src);
        } : undefined}
      >
        <Logo>{LOGO[kind]}</Logo>
        {m && keyNames(m) && <span className="md-keyname" data-testid={`key-${m.id}`} aria-hidden="true">← {keyNames(m)}</span>}
      </button>
    );
  };

  const [huesOpen, setHuesOpen] = useState(false);
  const [dropAt, setDropAt] = useState<"before" | "after" | null>(null);
  const commitName = (v: string) => {
    setRenaming(false);
    if (v.trim() !== t.name) p.onEdit(`Rename · ${t.name}`, (q) => renameChannel(q, t.id, v));
  };

  return (
    <section
      className={`md-strip${p.aux ? " md-aux" : ""}${p.group ? " md-group" : ""}${p.selected === t.id ? " md-sel" : ""}${silent ? " md-silent" : ""}`}
      role="listitem"
      aria-label={`${kindName} ${p.label}, ${t.name}`}
      data-strip={t.id}
      style={{ ["--hue" as string]: `var(--md-hue-${t.hue})`, ...(dropAt ? { boxShadow: dropAt === "before" ? "-4px 0 0 var(--md-text)" : "4px 0 0 var(--md-text)" } : {}) }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(STRIP_DRAG)) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setDropAt(e.clientX < r.left + r.width / 2 ? "before" : "after");
      }}
      onDragLeave={() => setDropAt(null)}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(STRIP_DRAG);
        const side = dropAt;
        setDropAt(null);
        if (!id || id === t.id) return;
        e.preventDefault();
        const list = p.aux ? p.project.auxes : p.group ? groupsOf(p.project) : p.project.tracks;
        const from = list.findIndex((x) => x.id === id);
        const here = list.findIndex((x) => x.id === t.id);
        if (from < 0 || here < 0) return p.onRefuse?.(p.aux ? "Only an aux moves among the auxes." : p.group ? "Only a group bus moves among the groups." : "Only a channel moves among the channels.");
        let to = here + (side === "after" ? 1 : 0);
        if (from < to) to -= 1;
        const name = list[from]!.name;
        p.onEdit(`Move strip · ${name}`, (q) => moveStrip(q, id, to));
      }}
      onKeyDown={(e) => {
        // ⌥ ← → moves the selected strip among its kind, from the keyboard.
        if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.target !== e.currentTarget) return;
        e.preventDefault();
        const list = p.aux ? p.project.auxes : p.group ? groupsOf(p.project) : p.project.tracks;
        const here = list.findIndex((x) => x.id === t.id);
        const to = here + (e.key === "ArrowRight" ? 1 : -1);
        if (to < 0 || to >= list.length) return p.onRefuse?.(`${t.name} is already at the ${to < 0 ? "start" : "end"}.`);
        p.onEdit(`Move strip · ${t.name}`, (q) => moveStrip(q, t.id, to));
      }}
      onPointerDown={(e) => (e.shiftKey ? p.onSelect(t.id, true) : (p.selected !== t.id || (p.linked?.size ?? 0) > 0) && p.onSelect(t.id))}
      data-linked={p.linked?.has(t.id) ? "" : undefined}
      // Moving the focus into a strip selects it too, so ↑ ↓, 0, M, S and U work on what has it.
      onFocus={() => p.selected !== t.id && p.onSelect(t.id)}
    >
      <div className="md-head" draggable data-guide="strip-drag" title="Drag to move this strip (⌥ ← → with the strip focused)" onDragStart={(e) => { e.dataTransfer.setData(STRIP_DRAG, t.id); e.dataTransfer.effectAllowed = "linkMove"; }} style={{ cursor: "grab" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {p.label}
          <button
            className="md-hue-dot"
            data-guide="strip-colour"
            data-testid={`hue-${t.id}`}
            aria-label={`Colour of ${t.name}: ${HUE_NAMES[t.hue % 8]}. Choose another`}
            aria-expanded={huesOpen}
            title={`Colour: ${HUE_NAMES[t.hue % 8]}`}
            onClick={(e) => { e.stopPropagation(); setHuesOpen(!huesOpen); }}
            style={{ width: 11, height: 11, borderRadius: 999, border: "1px solid var(--md-text-2)", background: `var(--md-hue-${t.hue % 8})`, padding: 0, cursor: "pointer" }}
          />
        </span>
        {huesOpen && (
          <div role="group" aria-label={`Colour of ${t.name}`} className="md-glass" style={{ position: "absolute", top: 24, left: 4, zIndex: 20, display: "grid", gridTemplateColumns: "repeat(4, 20px)", gap: 4, padding: 6, borderRadius: 8, background: "color-mix(in srgb, var(--md-surface-2) 86%, transparent)" }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setHuesOpen(false); } }}>
            {HUE_NAMES.map((name, h) => (
              <button
                key={name}
                aria-label={name}
                aria-pressed={t.hue % 8 === h}
                title={name}
                onClick={(e) => {
                  e.stopPropagation();
                  setHuesOpen(false);
                  if (h !== t.hue % 8) p.onEdit(`Colour · ${t.name} · ${name}`, (q) => setHue(q, t.id, h));
                }}
                style={{ width: 20, height: 20, borderRadius: 5, border: t.hue % 8 === h ? "2px solid var(--md-text)" : "1px solid var(--md-line)", background: `var(--md-hue-${h})`, padding: 0, cursor: "pointer" }}
              />
            ))}
          </div>
        )}
        <button className="md-x" data-guide="remove-strip" aria-label={`Remove strip ${t.name}`} title="Remove strip" onClick={() => {
          p.onEdit(`Remove strip · ${t.name}`, (q) => removeChannel(q, t.id));
          p.onWindows(p.windows.filter((w) => w.strip !== t.id));
        }}><Logo>{CROSS}</Logo></button>
      </div>
      <div className="md-chain" ref={chain}>
        {tile("utility", "U", null, t.utility.bypass, t.utility.db !== 0 ? `${fmtDb(t.utility.db)} dB` : undefined)}
        {t.modules.map((m) => tile(m.id, m.kind, m, m.bypass, undefined, m.kind === "reverb" ? p.renderState(auxNode(t.id)) : undefined))}
        <div className="md-slot-wrap">
          <button ref={slot} className="md-slot" data-guide="add-module" aria-label={`Add module to ${t.name}`} aria-expanded={p.menuOpen} aria-haspopup="menu" title="Add module" onClick={() => p.setMenu(!p.menuOpen)}><Logo>{PLUS}</Logo></button>
          {p.menuOpen && (
            <div ref={menuBox} className="md-menu md-glass md-addmenu" style={menuStyle} role="menu" tabIndex={-1} aria-label={`Add module to ${t.name}`} data-guide="add-menu" onKeyDown={menuKeyDown(() => p.setMenu(false), slot)}>
              {menuGroups(canHold).map(([head, kinds]) => (
                <div key={head} role="group" aria-label={head}>
                  <div className="md-menu-head" aria-hidden="true">{head}</div>
                  {kinds.map((k) => {
                    const where = canHold.includes(k) ? null : whereElse(k, p.aux, p.group);
                    const on = t.modules.some((m) => m.kind === k);
                    const lv = liveryOf(k);
                    return (
                      <button
                        key={k}
                        role="menuitem"
                        disabled={where !== null}
                        data-kind={k}
                        aria-label={`${MODULE_NAMES[k]}${on ? ", already on this strip" : ""}${where ? `, goes on ${where.note === "aux" ? "an aux" : where.note}${where.note === "clips" ? ": select a clip on the Deck and press F" : ""}` : ""}`}
                        title={where ? where.why : on ? `${MODULE_NAMES[k]} is already on ${t.name}: this adds another.` : `Add ${MODULE_NAMES[k]} to ${t.name}`}
                        onClick={() => {
                          p.setMenu(false);
                          slot.current?.focus();
                          noteRecent(k);
                          p.onEdit(`Add ${MODULE_NAMES[k]} · ${t.name}`, (q) => addModule(q, t.id, k));
                        }}
                      >
                        <span className={`md-mtile ${lv.className}`} style={lv.style}><Logo>{LOGO[k]}</Logo></span>
                        <span>{MODULE_NAMES[k]}</span>
                        {(on || where) && <span className="md-tick" aria-hidden="true">{where ? (where.note === "clips" ? "on clips · F on the Deck" : where.note === "aux" ? "on an aux" : "on channels") : "on"}</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="md-grow" />
        {!p.aux && !p.group && tile("send", "send", null, false, t.sends.length === 0 ? "no sends" : `sends to ${t.sends.map((s) => p.project.auxes.find((a) => a.id === s.aux)?.name ?? "an aux").join(", ")}`, sendState(p, t))}
        {!p.aux && !p.group && p.project.auxes.length > 0 && (
          // Version 8: the Send tile names its auxes, in the aux's green. One line, kept whether it
          // sends or not, so the tiles below never move when a send is raised (owner's notes,
          // 2026-12-23).
          <div className="md-sendto" data-testid="send-to" aria-hidden="true" data-none={t.sends.length === 0 || undefined} title={t.sends.length ? `Sends to ${t.sends.map((s) => p.project.auxes.find((a) => a.id === s.aux)?.name ?? "an aux").join(", ")}` : undefined}>
            <span>{t.sends.length ? `→ ${t.sends.map((s) => p.project.auxes.find((a) => a.id === s.aux)?.name ?? "aux").join(", ")}` : "no sends"}</span>
          </div>
        )}
        {tile("pan", "pan", null, false, panWords(panNow) + (panLane.length ? ", automated" : "") + (p.armed.has(laneKey(t.id, PAN)) ? ", armed" : ""))}
      </div>
      {!p.aux && !p.group && groups.length > 0 && (
        <div className="md-out-wrap">
          <button ref={outBtn} className={`md-out ${viaGroup ? "md-to-group" : "md-to-master"}`} data-guide="output" data-testid="strip-out" aria-haspopup="menu" aria-expanded={outMenu} aria-label={`${t.name} goes to ${viaGroup ? viaGroup.name : "the master"}. Change`} title="Where this channel goes: the master or a group bus" onClick={() => setOutMenu(!outMenu)}>
            → {viaGroup ? viaGroup.name : "Master"}
          </button>
          {outMenu && (
            <div ref={outBox} className="md-menu md-glass md-out-menu" style={outStyle} role="menu" tabIndex={-1} aria-label={`Output of ${t.name}`} onKeyDown={menuKeyDown(() => setOutMenu(false), outBtn)}>
              <button role="menuitemradio" aria-checked={!viaGroup} onClick={() => { setOutMenu(false); outBtn.current?.focus(); if (viaGroup) p.onEdit(`Output · ${t.name} → Master`, (q) => setOutput(q, t.id, null)); }}>{!viaGroup ? "● " : ""}Master</button>
              {groups.map((g, i) => (
                <button key={g.id} role="menuitemradio" aria-checked={viaGroup?.id === g.id} onClick={() => { setOutMenu(false); outBtn.current?.focus(); if (viaGroup?.id !== g.id) p.onEdit(`Output · ${t.name} → ${g.name}`, (q) => setOutput(q, t.id, g.id)); }}>{viaGroup?.id === g.id ? "● " : ""}G{i + 1} · {g.name}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="md-fbox">
        <div className="md-read" aria-hidden="true" data-guide="fader-read" title="Double-click: 0 dB" onDoubleClick={() => { if (db !== 0) commitDb(0); }}>{fmtDb(db)}</div>
        <div
          className={`md-fx${lane.length ? " md-automated" : ""}${armed ? " md-armed" : ""}`}
          onPointerDownCapture={(e) => {
            if (!p.aHeld) return;
            e.stopPropagation();
            e.preventDefault();
            p.onArm(t.id);
          }}
        >
          <div className="md-scale" aria-hidden="true">{SCALE.map(([d, l]) => <span key={d} style={{ bottom: `${posOf(d) * 100}%` }}>{l}</span>)}</div>
          <Slider
            className="md-track"
            guide="fader"
            label={`Fader, ${t.name}${lane.length ? ", automated" : ""}${armed ? ", armed" : ""}`}
            value={db}
            min={FADER_MIN_DB}
            max={FADER_MAX_DB}
            toPos={posOf}
            fromPos={dbAt}
            step={1}
            fine={0.1}
            neutral={0}
            vertical
            fader={DESK_FADER}
            text={(v) => `${fmtDb(v)} dB`}
            onPreview={(v) => {
              p.setFaderPreview(v);
              if (riding) return p.onRide(t.id, v);
              if (v === null) p.onPreview(null);
              else {
                const r = setFaderDb(p.project, t.id, v);
                if (r.ok) p.onPreview(r.project);
              }
            }}
            // A ride is kept when playback stops; letting go glides back to the lane.
            onCommit={commitDb}
          >
            {p.faderPreview !== null && laneDb !== null && <div className="md-ghost-cap" style={{ ["--g" as string]: String(posOf(laneDb)) }} aria-hidden="true" />}
            <div className="md-cap" />
          </Slider>
          <Meter peaks={p.meters.get(t.id) ?? [0, 0]} label={t.name} playing={p.playing} />
        </div>
      </div>
      <div className="md-ms">
        <button className="md-m" data-guide="mute" aria-pressed={t.mute} aria-label={`Mute ${t.name}`} title="Mute (M)" onClick={() => p.onTrack(t.id, { mute: !t.mute })}>M</button>
        <button className="md-s" data-guide="solo" aria-pressed={t.solo} aria-label={`Solo ${t.name}`} title="Solo (S)" onClick={() => p.onTrack(t.id, { solo: !t.solo })}>S</button>
      </div>
      {renaming ? (
        <input
          className="md-name"
          aria-label={`Name of ${kindName.toLowerCase()} ${p.label}`}
          defaultValue={t.name}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => commitName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") { e.currentTarget.value = t.name; e.currentTarget.blur(); }
          }}
        />
      ) : (
        <button className="md-name" data-guide="name" aria-label={`${t.name}: double-click or press Enter to rename`} onDoubleClick={() => setRenaming(true)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setRenaming(true); } }}>{t.name}</button>
      )}
    </section>
  );
}

/** A channel's Send tile shows the worst state among its sends. */
function sendState(p: StripProps, t: Track): RenderState | undefined {
  const states = t.sends.map((s) => p.renderState(sendNode(t.id, s.aux)));
  if (states.includes("hatched")) return "hatched";
  if (states.includes("progress")) return "progress";
  return states.length ? "solid" : undefined;
}
