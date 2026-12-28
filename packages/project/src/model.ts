// The project model (docs/spec/systems/project.md; build prompt §6; draft pp. 2–3, 23–24, 38).
// A project holds recipes, never audio. Every position, length and offset is an integer number
// of samples. Objects are never changed in place: every edit returns a new project that shares
// the untouched parts, so a history snapshot costs little.
import { STRAIGHT_GRID, type Grid } from "./grid.ts";
import { samples, type Samples } from "./samples.ts";

/** Format 3 (Phase 4) adds fade offsets on clips. Format 2 (Phase 3) added the Desk: Utility,
 *  modules, sends and lanes on each strip, and auxes.
 *  Every change adds a migration in file.ts and a test that loads the previous format. */
export const PROJECT_FORMAT = 44;

/** An audio file in the Library, referred to by its content fingerprint. Sources are never changed. */
export interface Source {
  readonly id: string;
  readonly name: string;
  /** Content hash of the original file (see docs/decisions.md when chosen). */
  readonly fingerprint: string;
  /** Length at the project rate. */
  readonly length: Samples;
  readonly channels: number;
  /** The channel folder it is filed under in the Library (a channel's `family`), or null. */
  readonly family: string | null;
  /** The timeline sample where the source's sample 0 sits: 0 for an imported file (sources are
   *  aligned to the timeline, p. 23), where capture began for a recorded take. A whole number of
   *  samples that may be below zero: a take recorded at the very start, less the round trip. */
  readonly origin: number;
  /** How much later than the band the whole take was played (p. 23); a take's window adds it. */
  readonly syncOffset: number;
  /** Its time stamp (origin less sync offset) was set in the Library, or by the recording or the
   *  render that made it: it no longer follows a use (swap.ts). */
  readonly synced: boolean;
  /** The clip whose place set the time stamp: the file's first use (format 42; swap.ts). The
   *  stamp follows it while every clip of the file agrees with it. Absent before a first use. */
  readonly stampedBy?: string;
  /** A render: the file it was made from. It carries that file's time stamp, and the two always
   *  stand in for each other when a stretch is swapped (format 42). */
  readonly of?: string;
  /** The file's timestamp in the sync window (owner's notes, 2026-12-10; format 39): a source
   *  sample, a transient found in a highlight or a point set by hand, that is lined up with the
   *  song. Absent until one is set. */
  readonly hit?: Samples;
}

export interface Clip {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  /** Where in the source the clip starts. */
  readonly sourceStart: Samples;
  /** Where on the timeline the clip starts. */
  readonly start: Samples;
  readonly length: Samples;
  /** A plain multiplier (p. 34); shown in dB. */
  readonly gain: number;
  /** User-set fade lengths. null means the default fade that resolve chooses (p. 23). */
  readonly fadeIn: Samples | null;
  readonly fadeOut: Samples | null;
  /** How far inside the clip each ramp starts (fade-in) or ends (fade-out); silence lies between
   *  the clip's edge and the ramp. 0 puts the ramp on the edge (p. 39, "Fades in both directions"). */
  readonly fadeInOffset: Samples;
  readonly fadeOutOffset: Samples;
  /** The point in the source the user chose as the clip's hit for Snap, or null for the first
   *  detected onset in the clip (p. 25). A source sample, so it stays with the audio. */
  readonly anchor: Samples | null;
  /** The clip this one is tied to at its end (p. 30): tied clips that touch are a join in
   *  resolve, with no fade between them. A magic crossfade ties itself to both neighbours. */
  readonly joinNext: string | null;
  /** A magic crossfade's recipe (pp. 28–30); its audio is a cache made from it. */
  readonly magic: MagicRecipe | null;
  /** The clip's own effects (build prompt §13): they render into the clip's cache, before the
   *  channel chain. A set's effects apply too (see `effectsOf`). */
  readonly effects: readonly Module[];
  /** The original take is chosen over the processed one (owner's notes, 2026-12-09): the clip's
   *  effects stay in its recipe but are not heard. Absent is false. */
  readonly original?: boolean;
  /** Where the clip's audio already holds its own fade (an FX render put in as a take, owner's
   *  notes 2026-12-10): the source sample of each such edge. While the clip's edge is still
   *  there, with no fade or offset set on it, resolve adds no fade, so the render plays exactly
   *  as rendered. A trim or a cut moves the edge off it and the default micro-fade is back. */
  readonly held?: { readonly in?: Samples; readonly out?: Samples };
  /** Auto-gain for the effects tried on this clip (owner's notes, 2026-12-10): their result is
   *  matched to the clip's own loudness, so an effect never seems better only for being louder.
   *  On unless false. */
  readonly autoGain?: boolean;
  /** Which of two clips that meet lies on top (format 42): the higher number. The other runs on
   *  beneath the top one's short edge ramp when its file has the audio, so the cut neither clicks
   *  nor dips. Absent is 0, and two equal clips each fade on their own. */
  readonly over?: number;
}

/** One of the two clips a magic crossfade joined, as it was (p. 30). */
export interface MagicSide {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly sourceStart: Samples;
  readonly start: Samples;
  readonly length: Samples;
  readonly gain: number;
}

/** The steps a magic crossfade takes (the steps card's switches). */
export interface MagicSteps {
  readonly pitch: boolean;
  readonly phase: boolean;
  readonly blend: boolean;
}

/** Everything a magic crossfade is made from (p. 30, "What is put into the project"): the two
 *  original clips, the area and the join, the detune and reference, the phase cap and the steps,
 *  and what the analysis named. `shift` and `coherence` are what the render found; the render is
 *  deterministic, so they are the same every time it is made again. */
export interface MagicRecipe {
  readonly a: MagicSide;
  readonly b: MagicSide;
  readonly from: Samples;
  readonly to: Samples;
  readonly join: Samples;
  readonly cents: number;
  readonly reference: number;
  readonly capMs: number;
  readonly steps: MagicSteps;
  readonly shift: number;
  readonly coherence: number;
  readonly note: string;
  readonly notesA: string;
  readonly notesB: string;
  /** What the render found after the owner's MXF notes (2026-12-18): the lock region in samples
   *  from the area's start, the detune used after the re-measure, the pitch and phase left over,
   *  and whether the slide reached the cap. Absent in a file from before them. */
  readonly lock?: { readonly l0: number; readonly l1: number };
  readonly detuneUsed?: number;
  readonly residualCents?: number;
  readonly phaseDeg?: number;
  readonly hitCap?: boolean;
}

/** The source id of a magic crossfade's audio: a cache, never in the pool. */
export function magicSourceId(clipId: string): string {
  return `mxf:${clipId}`;
}

/** The EQ's band shapes (p. 42; one band engine shared with the Master EQ). */
export type BandKind = "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";

/** Where a channel EQ point acts (design chat p. 109, owner): on both sides alike, or as a
 *  strictly complementary pair, Mid against Side or Left against Right. A Mid point at +3 dB
 *  cuts the Side by 3 dB with the same shape, frequency and width. A cut acts on its one image. */
export type EqPlace = "stereo" | "mid" | "side" | "left" | "right";

export interface EqBand {
  readonly kind: BandKind;
  readonly freq: number;
  readonly q: number;
  readonly gainDb: number;
  readonly on: boolean;
  /** Absent: stereo. */
  readonly place?: EqPlace;
  /** A dynamic point (chat p. 109): absent or null is static. */
  readonly dynamic?: BandDynamic | null;
  /** A low or high cut's slope after the Graph EQ artifact (format 31): 12, 24 or 48 dB per
   *  octave as Butterworth sections. Absent: one section at the band's own Q, as before. */
  readonly slope?: 12 | 24 | 48;
}

export interface EqModule {
  readonly id: string;
  readonly kind: "eq";
  readonly bypass: boolean;
  readonly bands: readonly EqBand[];
  /** On a channel, group or aux (owner's notes, 2026-12-10): the EQ's output is held as loud as
   *  its input, in momentary loudness. On for a new EQ; absent (off) in older projects. */
  readonly autoGain?: boolean;
  /** The Graph EQ artifact's two settings to compare (format 31): `bands` are the setting in use,
   *  `other` the one put aside, and `setting` says which is in use (absent: A). Setting B starts
   *  as a copy of A the first time it is chosen. */
  readonly other?: readonly EqBand[];
  readonly setting?: "B";
}

/** One node of the compressor's curve: input level to output level, in LUFS (p. 48). */
export interface CurveNode {
  readonly in: number;
  readonly out: number;
}

export type CompMeasure = "momentary" | "short-term" | "rms-10" | "rms-50" | "rms-300" | "peak-1" | "peak-10" | "peak-100";
export const COMP_MEASURES: readonly CompMeasure[] = ["momentary", "short-term", "rms-10", "rms-50", "rms-300", "peak-1", "peak-10", "peak-100"];

/** The Compressor as the draft drew it (pp. 48–50): one curve of nodes. Projects from before
 *  format 27 keep it, so they sound as they did. */
export interface CompCurve {
  readonly id: string;
  readonly kind: "comp";
  readonly bypass: boolean;
  readonly design?: undefined;
  /** Sorted by input; the first and last are the fixed end anchors (p. 49). */
  readonly nodes: readonly CurveNode[];
  readonly attackMs: number;
  readonly releaseMs: number;
  readonly outDb: number;
  /** What the input axis measures (p. 49): momentary (400 ms) or short-term (3 s) loudness;
   *  or, by the owner's notes (2026-12-09), RMS over 10, 50 or 300 ms, or peak over 1, 10 or
   *  100 ms, both in dBFS. */
  readonly measure: CompMeasure;
  /** On a channel, group or aux (owner's notes, 2026-12-10): the compressor's output is held as
   *  loud as its input, in momentary loudness, so it is never judged only by being louder. On for
   *  a new Compressor; absent (off) in older projects. */
  readonly autoGain?: boolean;
}

/** The Compressor after the owner's LUFS compressor and gate artifact (owner's notes,
 *  2026-12-10; format 27): a compressor and a gate that listen in momentary loudness measured
 *  every millisecond, with the artifact's controls and ranges. Beside loudness the detector can
 *  read RMS or peak in dBFS (owner's notes, 2026-12-09). A new Compressor is this one. */
export interface CompLoomModule {
  readonly id: string;
  readonly kind: "comp";
  readonly bypass: boolean;
  readonly design: "loom";
  /** External sidechain (version 8, p. 50): the channel whose sound drives the detector, by id.
   *  Absent: the compressor hears its own input. */
  readonly key?: string;
  /** −60 to 0 LUFS (dBFS for RMS and peak). */
  readonly threshold: number;
  /** 1 to 20. */
  readonly ratio: number;
  /** Knee level (width), 0 to 24 LU. */
  readonly knee: number;
  /** Knee Q (curve shape), 1 to 4. */
  readonly kneeQ: number;
  /** 0 to 300 ms. */
  readonly attackMs: number;
  /** 5 to 1500 ms. */
  readonly releaseMs: number;
  /** 0 to 100 ms, whole. */
  readonly lookaheadMs: number;
  readonly gate: CompGate;
  /** The measuring window: 50 to 400 ms for loudness (in 50s on its slider), 1 to 400 ms for RMS
   *  and peak; whole. */
  readonly windowMs: number;
  readonly detector: CompDetector;
  /** Dry/wet, 0 to 1. */
  readonly mix: number;
  /** Manual makeup, −12 to 18 dB: heard when auto-gain is off. */
  readonly makeupDb: number;
  /** Auto gain-match to the input loudness (the artifact's checkbox, on by default). */
  readonly autoGain?: boolean;
}

export interface CompGate {
  /** −80 to −20 LUFS (dBFS for RMS and peak). */
  readonly threshold: number;
  /** 0 to 80 dB. */
  readonly range: number;
  /** Knee width, 0 to 12 LU. */
  readonly knee: number;
  /** Opening, 0 to 200 ms. */
  readonly attackMs: number;
  /** Closing, 5 to 2000 ms. */
  readonly releaseMs: number;
}

export type CompDetector = "loudness" | "rms" | "peak";
export const COMP_DETECTORS: readonly CompDetector[] = ["loudness", "rms", "peak"];

export type CompModule = CompCurve | CompLoomModule;

/** The Space engine's captured spaces (the demo's library). */
export type ReverbSpace = "stairwell" | "church" | "tunnel" | "tiled" | "cave";

/** Reverb's four engines and the puck that blends them (chat pp. 55–63; demo
 *  `reference/demos/quad-reverb.html`). Hall's Decay and Density are the module's own. */
export interface ReverbQuad {
  /** The puck: x from Room and Plate (0) to Hall and Space (1); y from Room and Hall (0) to
   *  Plate and Space (1). */
  readonly x: number;
  readonly y: number;
  /** The Size and Tone macros over all four, −1 to 1. */
  readonly size: number;
  readonly tone: number;
  /** Per engine, in the order Room, Hall, Plate, Space. */
  readonly mute: readonly [boolean, boolean, boolean, boolean];
  readonly solo: readonly [boolean, boolean, boolean, boolean];
  /** Room: size 0 to 1 (5 to 40 m), absorb and spread 0 to 100, source and listener 0 to 1. */
  readonly room: { readonly size: number; readonly absorb: number; readonly spread: number; readonly sx: number; readonly sy: number; readonly lx: number; readonly ly: number };
  /** Plate, or Spring: decay 0.3 to 8 s, tone −1 to 1, splash and colour 0 to 1, drive and
   *  pickup points 0 to 1. */
  readonly plate: { readonly spring: boolean; readonly decayS: number; readonly tone: number; readonly splash: number; readonly colour: number; readonly dx: number; readonly dy: number; readonly px: number; readonly py: number };
  /** Space: a captured space, stretched 0.5 to 2, tilted −1 to 1, swelled 0 to 1. */
  readonly space: { readonly lib: ReverbSpace; readonly stretch: number; readonly tone: number; readonly swell: number };
}

/** Reverb (pp. 63–67). Runs on the rendered path. Without `quad` it is the Hall alone, as
 *  projects before format 17 were. */
export interface ReverbModule {
  readonly id: string;
  readonly kind: "reverb";
  readonly bypass: boolean;
  /** RT60 in seconds, 0.3 to 20 (p. 64). */
  readonly decayS: number;
  /** Echo density, 0 to 1. */
  readonly density: number;
  /** 0 to 500 ms; with `quad`, −200 to 500 ms (a negative one puts the reverb ahead of the note). */
  readonly predelayMs: number;
  /** Wet share, 0 to 1 (p. 63, Mix). */
  readonly mix: number;
  /** The decorrelation seed, kept in the recipe (p. 67; engine rule 4). */
  readonly seed: number;
  readonly quad?: ReverbQuad;
  /** Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10; format 33): when
   *  set, these settings are the module and the ones above are not used. A Reverb from before
   *  keeps them and sounds as it did. Its Match loudness is the Effects card's auto-gain. */
  readonly quadReverb?: QuadReverb;
}

/** An impulse response in the Library's `Impulses/` folder: the file's name there and the
 *  fingerprint of its content, so a changed or replaced file is not taken for it. */
export interface ReverbImpulse {
  readonly name: string;
  readonly fingerprint: string;
}

/** The Quad Reverb artifact's state, as a module holds it (`reference/demos/quad-reverb.html`, its
 *  `baseState`; ranges as its dials). Engines are numbered Room 0, Hall 1, Plate 2, Space 3. */
export interface QuadReverb {
  /** Room: size 0 to 1, absorb and spread 0 to 100, the source and the listener 0 to 1. */
  readonly room: { readonly size: number; readonly absorb: number; readonly spread: number; readonly sx: number; readonly sy: number; readonly lx: number; readonly ly: number };
  /** Hall: decay 0.4 to 12 s, density and motion 0 to 1, low decay ×0.4 to ×2.5 and high decay
   *  ×0.2 to ×1.5 of it, build-up 0 to 150 ms; the seed of its noise and line spread. */
  readonly hall: { readonly decayS: number; readonly density: number; readonly motion: number; readonly low: number; readonly high: number; readonly buildMs: number; readonly seed: number };
  /** Plate, or Spring: decay 0.3 to 8 s, tone −1 to 1, splash and colour 0 to 1, the drive and
   *  the pickup 0 to 1; the seed of its noise. */
  readonly plate: { readonly spring: boolean; readonly decayS: number; readonly tone: number; readonly splash: number; readonly colour: number; readonly dx: number; readonly dy: number; readonly px: number; readonly py: number; readonly seed: number };
  /** Space: a captured space, or an impulse response from the Library's `Impulses/` folder
   *  (`file`: its name there and its content's fingerprint; its first 12 s are used), kept for
   *  the menu while another space is chosen. Trimmed (0 to 1, at least 0.04 apart), shaped by four
   *  envelope dots (−24 to +6 dB), stretched 0.5 to 2, pitched −12 to +12 semitones, tilted −1 to
   *  1, swelled 0 to 1; the seed of its synthesis. */
  readonly space: {
    readonly lib: ReverbSpace | "file";
    readonly file?: ReverbImpulse;
    readonly trimStart: number;
    readonly trimEnd: number;
    readonly env: Four<number>;
    readonly stretch: number;
    readonly pitch: number;
    readonly tone: number;
    readonly swell: number;
    readonly seed: number;
  };
  /** The Blend puck, 0 to 1 across (Room and Plate left) and down (Room and Hall top). */
  readonly bal: { readonly x: number; readonly y: number };
  /** dB, −24 to +6. */
  readonly trim: Four<number>;
  readonly mute: Four<boolean>;
  readonly solo: Four<boolean>;
  /** The engines in priority order, first to last: the first is never carved and the others
   *  align to it, and the territories stack in this order. */
  readonly order: Four<number>;
  /** The age and frequency territories: six nodes each (5 ms to 20 s, 20 Hz to 20 kHz), with the
   *  four engines' shares (they sum to 1). */
  readonly age: readonly Four<number>[];
  readonly freq: readonly Four<number>[];
  /** The Size and Tone macros over all four, −1 to 1. */
  readonly size: number;
  readonly tone: number;
  readonly neg: {
    /** Carve 0 to 1; Align on or off; Clarity 0 to 9 dB with its hold, 0 to 400 ms. */
    readonly carve: number;
    readonly align: boolean;
    readonly clarity: number;
    readonly holdMs: number;
    /** Low cut, 20 to 1000 Hz (22 and below is off); high cut, 2 to 20 kHz (19.5 kHz and above
     *  is off); width 0 to 2; pre-delay −200 to +300 ms; mix 0 to 1. */
    readonly hp: number;
    readonly lp: number;
    readonly width: number;
    readonly preMs: number;
    readonly mix: number;
  };
}

/** One area drawn in the Noise editor (p. 40): a Noise sample the model is learnt from, or a
 *  Treat area that limits where it works. Times are source samples, so the model moves with
 *  the clip; pitches are hertz. */
export interface NoiseArea {
  readonly kind: "noise" | "treat";
  readonly from: Samples;
  readonly to: Samples;
  readonly low: number;
  readonly high: number;
}

/** The Noise editor (pp. 40–42): a clip and set tool, first in the clip chain, rendered path. */
export interface NoiseModule {
  readonly id: string;
  readonly kind: "noise";
  readonly bypass: boolean;
  readonly areas: readonly NoiseArea[];
  readonly reductionDb: number;
  readonly sensitivityDb: number;
  readonly smoothingMs: number;
  readonly linked: boolean;
  /** Octaves beyond the sampled pitches the model reaches: 0 (leave alone) or 1 (p. 41). */
  readonly extend: number;
  readonly edgeMs: number;
  readonly edgeSt: number;
}

/** One of Smart-rider's three detectors (p. 68): its switch, its Sensitivity (0 to 1) and its own
 *  intensity trim (0 to 2), which scales its rides with the Intensity dial. */
export type RideDetectorName = "transients" | "nontonal" | "tonal";

export interface RiderDetector {
  readonly on: boolean;
  readonly sensitivity: number;
  readonly trim: number;
}

/** A pinned region of a ride (p. 68): re-running Smart-rider never overwrites it. Its points are
 *  the ride there, in dB relative to the fader, at project samples between `from` and `to`. */
export interface RidePin {
  readonly from: Samples;
  readonly to: Samples;
  readonly points: readonly LanePoint[];
}

/** Smart-rider (pp. 67–69): a curve-maker on a channel. It reads the signal at its slot and writes
 *  a ride into the fader lane, applied at the fader after the whole chain. Rendered path. */
export interface RiderModule {
  readonly id: string;
  readonly kind: "rider";
  readonly bypass: boolean;
  /** The Intensity dial, 0 to 2 (0 to 200 %, p. 68). */
  readonly intensity: number;
  /** Range: a safety limit on the ride, in dB (Detailed, p. 68). */
  readonly rangeDb: number;
  readonly transients: RiderDetector;
  readonly nontonal: RiderDetector;
  readonly tonal: RiderDetector;
  readonly pins: readonly RidePin[];
  /** The Leveler after the owner's loudness leveler artifact (format 28, owner's notes
   *  2026-12-10). A Smart-rider without it, from before, keeps version one's phrase Leveler. */
  readonly leveler?: RiderLeveler;
  /** Balance tonal and non-tonal (owner's list, 2026-12-20): how far under the singing around
   *  them, in dB, sibilants are held (breaths 6 dB further); louder ones are ducked to there.
   *  0 to 24. Absent (older Smart-riders): the draft's thresholds. */
  readonly balanceDb?: number;
  /** Tail-lift (owner's list, 2026-12-20): the fading end of each phrase is lifted toward the
   *  phrase's level by up to this many dB, 0 to 6. Absent: no tails. */
  readonly tailLiftDb?: number;
  /** Sibilance and breaths' drop, whole ms (version 8: about 10 ms, reached as the sound starts).
   *  Absent: the engine's 20 ms, as before. */
  readonly dropMs?: number;
  /** The owner's Smart-Rider (its plug-in description, 2026-12-23; format 43): every new
   *  Smart-rider of revision 10 has it, and then nothing above is read. Absent (a project from
   *  before): the Smart-rider that writes the fader's ride, as it sounded. */
  readonly smart?: RiderSmart;
  /** The fitted rider (the owner's Vocal-Rider page, 2026-12-28; format 44): every new
   *  Smart-rider has it, and then nothing above is read. */
  readonly fit?: RiderFit;
}

/** The channel strip in front of the fitted rider: none, bold, medium or subtle. */
export type FitStrip = 0 | 1 | 2 | 3;
export type FitFlagKind = "remove" | "shallower" | "deeper" | "add";

/** The fitted rider's settings: its strip, its two dials, and what the ear corrected. */
export interface RiderFit {
  readonly strip: FitStrip;
  /** Depth, 0.4 to 1.6: how deep the dips go against what the rider learned. */
  readonly depth: number;
  /** Threshold, dB: dips shallower than this are left out. */
  readonly threshold: number;
  /** "hear my flags". */
  readonly useFlags: boolean;
  readonly flags: readonly FitFlag[];
  /** A note about a file, for the next fit. */
  readonly notes: readonly { readonly source: string; readonly text: string; readonly when: number }[];
}

/** One correction, held against the file it was heard in: places are that file's samples. */
export interface FitFlag {
  readonly id: string;
  readonly source: string;
  readonly strip: FitStrip;
  readonly kind: FitFlagKind;
  readonly at: Samples;
  /** The first frame's place in the file; below 0 when it lies before the file's first sample. */
  readonly from: number;
  /** The dials when it was set. */
  readonly depth: number;
  readonly threshold: number;
  /** The dip of every 5 ms frame before and after, dB. */
  readonly was: readonly number[];
  readonly dips: readonly number[];
  /** The 67 features of those frames in whole hundredths, 16 bits each, as base64; null for a flag
   *  that came without them. */
  readonly features: string | null;
  readonly when: number;
}

/** Smart-Rider's five stages, in the order its window lists them. */
export type SmartStage = "ride" | "ess" | "breath" | "click" | "pop";

/** Every setting of the owner's Smart-Rider ("Processing settings in detail"), under the names of
 *  its Details drawer. Times in ms (Adaptation in seconds), levels in LU against the channel's
 *  average, Strength, Focus and Voicing cue 0 to 1. */
export interface SmartSettings {
  readonly target: number;
  readonly strength: number;
  readonly dead: number;
  readonly boost: number;
  readonly cut: number;
  readonly floor: number;
  readonly fall: number;
  readonly rise: number;
  readonly look: number;
  readonly essThr: number;
  readonly essDepth: number;
  readonly essFocus: number;
  readonly essQuiet: number;
  readonly essLook: number;
  readonly essAttack: number;
  readonly essHold: number;
  readonly essRelease: number;
  readonly brThr: number;
  readonly brDepth: number;
  readonly brFocus: number;
  readonly brLoud: number;
  readonly brBright: number;
  readonly brMin: number;
  readonly brLook: number;
  readonly brAttack: number;
  readonly brHold: number;
  readonly brRelease: number;
  readonly voicing: number;
  readonly adapt: number;
  readonly ckThr: number;
  readonly ckAround: number;
  readonly ckDepth: number;
  readonly ckFocus: number;
  readonly ckHold: number;
  readonly ckRelease: number;
  readonly ppCentre: number;
  readonly ppBelow: number;
  readonly ppThr: number;
  readonly ppLoud: number;
  readonly ppDepth: number;
  readonly ppHold: number;
  readonly ppRelease: number;
}

/** The dials that stand for several settings: Speed (×), Dips (0 to 1) and Sensitivity (dB).
 *  Ride is Strength itself. */
export interface SmartDials {
  readonly speed: number;
  readonly dips: number;
  readonly sens: number;
}

/** A curve as its automation points: project sample and hundredths of a dB in turn, rising in
 *  time, straight lines between them and level beyond them. */
export type SmartCurve = readonly number[];

/** What Read plays (the description's "Write and Read"): the engine's gains as they were written,
 *  the settings and the input they came from, and the net gain lane with its edits. */
export interface SmartWritten {
  /** A mark of the input it was written from: while the input still has it, the engine's exact
   *  gains play. A "~" before it: put together from more than one pass (Write in selection), so
   *  the written curves always play. */
  readonly input: string;
  /** The settings and switches written with, in the engine's order. */
  readonly params: readonly number[];
  readonly ride: SmartCurve;
  readonly ess: SmartCurve;
  readonly breath: SmartCurve;
  readonly click: SmartCurve;
  readonly pop: SmartCurve;
  /** The net gain as written, and the lane: the same until a point is touched. */
  readonly net: SmartCurve;
  readonly lane: SmartCurve;
  /** The level match, one number kept in the module. */
  readonly matchDb: number;
  /** Where the channel's clips lay: the lane belongs to them and goes where they go. */
  readonly clips: readonly SmartClip[];
}

/** Where one clip lay when the gains were written: the audio of `source` from `from` on. */
export interface SmartClip {
  readonly id: string;
  readonly source: string;
  readonly start: number;
  readonly length: number;
  readonly from: number;
}

export interface RiderSmart {
  /** Write keeps the lane up to date with the audio and the dials; Read plays the lane as it is.
   *  Off is the module's own power switch. */
  readonly mode: "write" | "read";
  readonly on: Readonly<Record<SmartStage, boolean>>;
  readonly dials: SmartDials;
  readonly set: SmartSettings;
  /** Only in Read. */
  readonly written?: SmartWritten;
}

/** The loudness leveler artifact's five settings (its Leveling panel). */
export interface RiderLeveler {
  /** Deviation reduced by: the average deviation from the mean loudness ends up at one over this,
   *  1.5 to 8. */
  readonly deviation: number;
  /** Curve point spacing, 2 to 60 whole milliseconds. */
  readonly spacingMs: number;
  /** Handle tension, 0 (flat between points) to 1.5; 1 is a classic smooth spline. */
  readonly tension: number;
  /** Look-ahead: the curve moves earlier by 0 to 50 whole milliseconds. */
  readonly lookaheadMs: number;
  /** Loudness window, 100 to 400 whole milliseconds; 400 is standard momentary loudness. */
  readonly windowMs: number;
}

/** An added module on a strip, a clip or a set. Utility, Send and Pan+ are fixed tiles. */
/** A trim (Tune by ear, the owner's Pitch guide notes): the melody note that starts at `at`
 *  (project samples) on MIDI key `key` is corrected `cents` higher in this clip only. */
export interface PitchTrim {
  readonly at: number;
  readonly key: number;
  readonly cents: number;
}

/** Pitch: the Pitch guide (owner's notes and artifact, 2026-12-19). The voice is measured against
 *  the Deck's melody lane every 6 ms and a note that is off is made quieter (Auto-Dip), played a
 *  little faster or slower until it lands (Auto-Wow), or one of the two per phrase (Pivot). On
 *  clips and sets; each render is a new alternative take. */
export interface PitchModule {
  readonly id: string;
  readonly kind: "pitch";
  readonly bypass: boolean;
  readonly mode: "dip" | "wow" | "pivot";
  /** Auto-Dip and Pivot: 0 to 1, the deepest dip is 48 dB × intensity. */
  readonly intensity: number;
  /** Fine tuning: no dip under this gap (0 to 50 ¢), the deepest from this one (30 to 300 ¢). */
  readonly ignoreCents: number;
  readonly fullCents: number;
  /** Auto-Wow and Pivot: 0 to 1, how fast a miss is corrected and how much vibrato is kept. */
  readonly speed: number;
  /** Pivot: the timing shift above which a phrase goes to Auto-Dip, 10 to 100 ms. */
  readonly pivotMs: number;
  /** Fine tuning, Auto-Wow: the most a phrase may drift, 10 to 150 ms. */
  readonly maxShiftMs: number;
  /** Fine tuning: the pause that ends a phrase, 100 to 600 ms. */
  readonly pauseMs: number;
  /** Fine tuning: errors this small are left alone, 0 to 30 ¢. */
  readonly leaveCents: number;
  /** Fine tuning: the ceiling on any correction, 50 to 600 ¢. */
  readonly maxCorrection: number;
  /** Fine tuning: any octave counts as in tune. */
  readonly anyOctave: boolean;
  /** The melody lane it follows; absent: the first. */
  readonly melody?: string;
  /** Tune by ear, this clip only. */
  readonly trims: readonly PitchTrim[];
}

/** Bloom (pp. 56–61): the ring of undamped piano strings, on a clip or set. Chords come from the
 *  shared chord lane; the zone can follow the traced pitch. */
export interface BloomModule {
  readonly id: string;
  readonly kind: "bloom";
  readonly bypass: boolean;
  /** 0 to 1: how much of the ring is heard against the dry clip. */
  readonly mix: number;
  /** 1 to 16 partials per string. */
  readonly partials: number;
  /** 0 to 1: at 1 strings outside the zone sit 40 dB down. */
  readonly weight: number;
  /** 0.5 to 24: the zone's width is 24 / Q semitones. */
  readonly q: number;
  /** 0.1 to 8 s: the ring's fall of 60 dB. */
  readonly decayS: number;
  readonly zone: "melody" | "root" | "fixed";
  /** The zone's centre in Fixed, a MIDI key (21 = A0 to 108 = C8). */
  readonly zoneKey: number;
  /** The zone's offset in semitones from what it follows (−60 to 60). */
  readonly zoneOffset: number;
  readonly pedal: "follow" | "always" | "off";
  readonly strings: "chord" | "extended" | "all";
  /** A4 tuning in hertz. */
  readonly a4: number;
  /** Bloom after the owner's Loom B artifact (format 29): when set, these settings are the
   *  module and the ones above are not used. A Bloom from before keeps them and sounds as it did. */
  readonly loom?: BloomLoom;
}

/** One point of a Bloom lane: a whole sample on the host's own axis (a clip's source samples, a
 *  set's timeline samples), value 0 to 1 (the damper lane: 0 up, 1 down). */
export interface BloomPoint {
  readonly at: Samples;
  readonly v: number;
}

/** Bloom's four automatable controls, as the Loom B artifact's lanes. */
export const BLOOM_LANES = ["dampers", "bias", "q", "decay"] as const;
export type BloomLaneId = (typeof BLOOM_LANES)[number];

/** Bloom after the owner's "Loom B: sympathetic resonance" artifact. */
export interface BloomLoom {
  /** Wet/dry, 0 to 1 (the artifact's 0 to 100 %). */
  readonly wet: number;
  /** The resonance's gain, −24 to +30 dB in half-dB steps. */
  readonly gainDb: number;
  /** Harmonics per string, 1 to 16. */
  readonly harmonics: number;
  /** The knobs as the artifact's sliders, 0 to 100: Bias note (0 is A0, 100 is C8), Q and Decay
   *  time. With no lane points a lane plays its knob. */
  readonly bias: number;
  readonly q: number;
  readonly decay: number;
  /** Dampers down: what the damper lane plays with no points. */
  readonly dampers: boolean;
  /** The 88 strings, A0 first: "1" switched on, "0" off. */
  readonly strings: string;
  /** Each lane's points, in time order. */
  readonly lanes: Readonly<Record<BloomLaneId, readonly BloomPoint[]>>;
  /** Follow chords (owner's list, 2026-12-20): the strings are the chord lane's, every string of
   *  each chord's notes, changing with the chords; a string the next chord leaves out is damped,
   *  one it keeps rings on, and where the lane is empty every string is damped. `strings` is kept
   *  for when it is turned off. Absent is off. */
  readonly follow?: boolean;
}

/** Saturation (pp. 50–52): a waveshaper run live on a clip, a set or a channel. Amount, Color
 *  and Balance do almost everything; quality sets the oversampling, and with it the latency. */
export interface SatModule {
  readonly id: string;
  readonly kind: "sat";
  readonly bypass: boolean;
  /** 0 to 100: how hard the signal hits the shaper (35 is about +9 dB of drive). */
  readonly amount: number;
  /** −100 (dark) to 100 (bright): tilts only the harmonics the shaper adds. */
  readonly color: number;
  /** −1 (odd) to 1 (even); 0 is balanced. */
  readonly balance: number;
  /** 0 to 1: parallel saturation. */
  readonly mix: number;
  /** −12 to +12 dB: a trim after auto-gain. */
  readonly outDb: number;
  /** 0 (soft, tanh) to 1 (a hard clip). */
  readonly hardness: number;
  /** Oversampling: Eco 1×, Standard 2×, High 4×, Max 8×. */
  readonly quality: "eco" | "standard" | "high" | "max";
  readonly autoGain: boolean;
  /** The input level, in dBFS, at which Amount is calibrated (the draft's "Input reference"). */
  readonly calibrationDb: number;
  /** On a clip or a set, with auto-gain on, the render is matched to the clip's own loudness
   *  (design chat pp. 24–25): every short-term (3 s) window, or the whole clip as one gain.
   *  Absent in projects before format 18, which keep the reference-tone auto-gain alone. */
  readonly match?: "short-term" | "whole" | undefined;
}

/** Chorus (pp. 61–63): four engines that copy the signal and move it, rendered on a clip or a
 *  set. The Doubler and the Choir add copies; the Chorus and the Leslie add motion. */
export interface ChorusModule {
  readonly id: string;
  readonly kind: "chorus";
  readonly bypass: boolean;
  /** Which engines are powered: Doubler, Choir, Chorus, Leslie. */
  readonly power: readonly [boolean, boolean, boolean, boolean];
  /** The Blend puck, 0 to 1 across (Doubler and Chorus left) and down (copies top, motion below). */
  readonly blendX: number;
  readonly blendY: number;
  /** 0 dry to 1 wet, equal power. */
  readonly mix: number;
  readonly doubler: { readonly delayMs: number; readonly wow: number; readonly wowRate: number; readonly flutter: number; readonly age: number; readonly pan: number; readonly seed: number };
  readonly choir: { readonly voices: number; readonly detune: number; readonly scatterMs: number; readonly vib: number; readonly vibRate: number; readonly width: number; readonly seed: number };
  /** Rate in Hz, or `syncBeats` beats per cycle of the tempo map (0 = free). */
  readonly sweep: { readonly rateHz: number; readonly syncBeats: number; readonly depthMs: number; readonly delayMs: number; readonly voices: number; readonly stereo: number; readonly character: number; readonly feedback: number };
  readonly leslie: { readonly speed: "stop" | "slow" | "fast"; readonly balance: number; readonly drive: number; readonly crossoverHz: number };
  /** Chorus after the owner's Quad Chorus artifact (owner's notes, 2026-12-10; format 32): when
   *  set, these settings are the module and the ones above are not used. A Chorus from before
   *  keeps them and sounds as it did. Its Match loudness is the Effects card's auto-gain. */
  readonly quad?: ChorusQuad;
}

type Four<T> = readonly [T, T, T, T];

/** One change of the Leslie's speed lane: from `u` (0 to 1 along the clip, or along a set's
 *  clips) on, Stop (0), Slow (1) or Fast (2). The first is at 0. */
export interface ChorusSeg {
  readonly u: number;
  readonly v: 0 | 1 | 2;
}

/** One node of a Chorus level lane: `u` 0 to 1 along the clip (or a set's clips), −24 to +6 dB. */
export interface ChorusNode {
  readonly u: number;
  readonly db: number;
}

/** The Quad Chorus artifact's state, as a module holds it (its `baseState`, ranges as its dials). */
export interface ChorusQuad {
  /** Doubler, Choir, Chorus, Leslie. */
  readonly pow: Four<boolean>;
  readonly mute: Four<boolean>;
  readonly solo: Four<boolean>;
  /** Each module after the Doubler can be fed from the one before it (series). */
  readonly feed: Four<boolean>;
  /** dB, −24 to +6. */
  readonly trim: Four<number>;
  /** The Blend puck, 0 to 1 across and down. */
  readonly bal: { readonly x: number; readonly y: number };
  /** The frequency territory: six nodes from 20 Hz to 20 kHz, each with the four modules'
   *  shares (they sum to 1). */
  readonly freq: readonly Four<number>[];
  /** Each module's level lane. */
  readonly lanes: Four<readonly ChorusNode[]>;
  readonly neg: {
    readonly centre: boolean;
    readonly separate: boolean;
    /** 0 to 1. */
    readonly monoSafe: number;
    /** Low cut, 20 to 1000 Hz (22 and below is off); high cut, 2 to 20 kHz (19.5 kHz and above
     *  is off); width 0 to 2; mix 0 to 1. */
    readonly hp: number;
    readonly lp: number;
    readonly width: number;
    readonly mix: number;
  };
  readonly dbl: {
    readonly mode: "tape" | "natural";
    /** ms, −40 to 90. */
    readonly delay: number;
    /** Cents 0 to 40 at 0.1 to 2 Hz; flutter cents 0 to 12. */
    readonly wow: number;
    readonly rate: number;
    readonly flutter: number;
    readonly age: number;
    /** Natural: ±ms 0 to 60 over a slew of 50 to 600 ms. */
    readonly scatter: number;
    readonly slew: number;
    readonly pan: number;
    readonly seed: number;
  };
  readonly cho: {
    /** 2 to 24. */
    readonly voices: number;
    readonly detune: number;
    /** Timing, ms 0 to 60. */
    readonly scatter: number;
    readonly vib: number;
    /** 3 to 8 Hz. */
    readonly vibRate: number;
    /** ± semitones, 0 to 6. */
    readonly formant: number;
    readonly width: number;
    /** dB, 0 to 6. */
    readonly air: number;
    /** The last four casts of singers (seeds) and the one heard. */
    readonly takes: readonly number[];
    readonly take: number;
  };
  readonly chr: {
    /** Hz, 0.05 to 8; with `sync`, snapped to the nearest note at the tempo where the host
     *  starts (4 bars to 1/8). */
    readonly rate: number;
    readonly sync: boolean;
    /** ms, 0.2 to 8; delay 3 to 30. */
    readonly depth: number;
    readonly delay: number;
    /** 1 to 4. */
    readonly voices: number;
    readonly stereo: number;
    readonly colour: number;
    /** −0.6 to 0.6. */
    readonly feedback: number;
  };
  readonly les: {
    readonly segs: readonly ChorusSeg[];
    /** 0.3 to 3. */
    readonly inertia: number;
    readonly balance: number;
    readonly drive: number;
    /** Hz, 400 to 1200. */
    readonly xover: number;
    /** The left and right microphones: x −1.3 to 1.3, y 0.35 to 1.2 (cabinet units). */
    readonly mics: readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }];
  };
}

/** Spectral Attenuator (pp. 47–48), also called the Spectral Tamer: finds resonances above about
 *  2 kHz and turns them down, rendered on a clip or a set. */
export interface SpectralModule {
  readonly id: string;
  readonly kind: "spectral";
  readonly bypass: boolean;
  /** 0 to 1: how much of each excess is removed. */
  readonly depth: number;
  /** How far a bump must stand out to count: Low 8, Medium 4, High 2 dB after the High-End Tamer
   *  artifact; version one's 10, about 6.3 and 4 dB (p. 47). */
  readonly sensitivity: "low" | "medium" | "high";
  /** 0 Smooth to 1 Quick. */
  readonly speed: number;
  /** Octaves: Broad 1/4, Medium 1/8, Narrow 1/12. */
  readonly sharpness: number;
  /** The range, Hz. */
  readonly lo: number;
  readonly hi: number;
  readonly stereo: "coupled" | "independent";
  /** 0 to 1: how much of the change is applied. */
  readonly mix: number;
  /** dB. After the artifact, a gain on top of Match level when the clip plays (the artifact's
   *  "Applied to Processed when you listen, on top of Match level"); version one renders it. */
  readonly trimDb: number;
  /** The Spectral Attenuator after the owner's High-End Tamer artifact (owner's notes,
   *  2026-12-10; format 34): every new one has it. Absent (a project from before): version one's
   *  render, so it sounds as it did. */
  readonly tamer?: SpectralTamer;
}

/** The High-End Tamer artifact's Mode. */
export interface SpectralTamer {
  /** Print: a 4096-sample window at 48 kHz (85 ms), the sharper; Live: 2048 samples (43 ms). */
  readonly mode: "print" | "live";
}

/** One side of a Delay: a time in ms, or a tempo note in beats (0 = the time in ms). */
export interface DelayTime {
  readonly ms: number;
  readonly beats: number;
}

/** Delay (build prompt §13; the draft has none): a general delay, rendered on a clip or a set.
 *  Feedback runs through a low cut and a high cut inside the loop. */
export interface DelayModule {
  readonly id: string;
  readonly kind: "delay";
  readonly bypass: boolean;
  readonly mode: "mono" | "stereo" | "pingpong";
  /** Mono uses the left time only. */
  readonly left: DelayTime;
  readonly right: DelayTime;
  /** 0 to 0.9. */
  readonly feedback: number;
  /** Hz, 0 off (20 to 2 000). */
  readonly lowCutHz: number;
  /** Hz, 0 off (1 000 to 20 000). */
  readonly highCutHz: number;
  /** 0 dry to 1 wet, equal power. */
  readonly mix: number;
}

/** Tape stop and start (build prompt §13): an edge treatment, speed and pitch rising from rest
 *  at the clip's start and falling to rest at its end. 0 ms is off. */
export interface TapeModule {
  readonly id: string;
  readonly kind: "tape";
  readonly bypass: boolean;
  readonly startMs: number;
  readonly stopMs: number;
}

/** Polarity inversion (build prompt §13): the clip's sign flipped. A chip, no settings. */
export interface PolarityModule {
  readonly id: string;
  readonly kind: "polarity";
  readonly bypass: boolean;
}

/** Reverse (owner's notes, 2026-12-09): the selection played backwards. No settings. */
export interface ReverseModule {
  readonly id: string;
  readonly kind: "reverse";
  readonly bypass: boolean;
}

/** Dither (build prompt §13): bounces the clip to a lower bit depth with TPDF dither. */
export interface DitherModule {
  readonly id: string;
  readonly kind: "dither";
  readonly bypass: boolean;
  readonly bits: 8 | 12 | 16 | 24;
  readonly seed: number;
}

/** One point of a clip's gain curve (version 8, "clip-gain in FX"): a sample and a gain in dB.
 *  On a clip or a take the sample is of its recording, so the line moves with the clip and stays
 *  on the same audio when it is trimmed (format 41); on a set it is a timeline sample across the
 *  set's clips. `bend`, −1 to 1, bows the segment after the point (the Bézier-style handle): 0 is
 *  a straight line in dB, positive rises late, negative rises early. */
export interface GainPoint {
  readonly at: Samples;
  readonly db: number;
  readonly bend?: number;
}

/** Clip gain drawn as a line over the clip (owner's list for version 8): flat until points are
 *  added, rendered into the clip like every FX. Not a lane: it never shows in Automation. */
export interface GainCurveModule {
  readonly id: string;
  readonly kind: "gaincurve";
  readonly bypass: boolean;
  readonly points: readonly GainPoint[];
}

/** One point of the Volume shaper's envelope: `t` ms after the trigger, `v` the share of the
 *  depth taken off (0 none, 1 all of it). Straight between points, as the Bézier tool's handles
 *  are drawn flat in this version. */
export interface ShaperPoint {
  readonly t: number;
  readonly v: number;
}

/** The Volume shaper (version 8, the owner's list): a channel's level taken down each time one or
 *  more other channels (its sidechain) rise above a threshold, along an envelope drawn by hand or
 *  made from Attack, Decay, Sustain and Release. Rendered as a gain after the channel's chain,
 *  like Smart-rider's ride; 10 ms of look-ahead so it is in place as the trigger hits. */
export interface ShaperModule {
  readonly id: string;
  readonly kind: "shaper";
  readonly bypass: boolean;
  /** The channels that trigger it, by id (none: it waits for one). */
  readonly sources: readonly string[];
  /** Trigger threshold on the sources' summed peak, dBFS (−60 to 0). */
  readonly threshold: number;
  /** How far down at the envelope's deepest, dB (0 to 48). */
  readonly depthDb: number;
  readonly attackMs: number;
  readonly decayMs: number;
  /** The share of the depth held after Decay, 0 to 1. */
  readonly sustain: number;
  /** Sustain is held this long before Release, ms. */
  readonly holdMs: number;
  readonly releaseMs: number;
  /** Drawn by hand: replaces the ADSR shape while set. */
  readonly curve?: readonly ShaperPoint[];
}

export type Module = EqModule | CompModule | ReverbModule | NoiseModule | RiderModule | PitchModule | BloomModule | SatModule | ChorusModule | SpectralModule | DelayModule | TapeModule | PolarityModule | ReverseModule | DitherModule | ShaperModule | GainCurveModule;

/** One send from a channel to an aux (pp. 69–71): its level, tapped after the inserts and
 *  before the fader. */
export interface Send {
  readonly aux: string;
  /** Send level in dB; the fader's range (−80 is off). */
  readonly db: number;
  /** Version 8 (format 40; the owner's list, after the original spec): the send's own window. Each
   *  is absent until set, which is how every send before it plays. After the fader (and its
   *  lane) instead of before it. */
  readonly post?: boolean;
  /** High-pass on what is sent, Hz (20 to 2000); absent: none. */
  readonly hpHz?: number;
  /** Low-pass on what is sent, Hz (500 to 20 000); absent: none. */
  readonly lpHz?: number;
  /** Sent as one mono signal (the two sides' mean on both). */
  readonly mono?: boolean;
  /** Mid-side balance, −1 (only the mid) to +1 (only the side); 0 keeps both. */
  readonly ms?: number;
  /** Left-right balance, −1 (only the left) to +1 (only the right); 0 keeps both. */
  readonly lr?: number;
}

/** One point of a lane: a value at a project time (ridden lanes are anchored to project time).
 *  `db` holds the lane's value in its own unit: dB for fader and send lanes, −1 (left) to +1
 *  (right) for a pan lane. */
export interface LanePoint {
  readonly at: Samples;
  readonly db: number;
}

/** What a lane drives: the fader, the pan, the send to one aux, or a module's parameter
 *  (version 8, format 40: "A" arms every control that shapes the sound; `params.ts`). */
export type LaneTarget = "fader" | "pan" | "send" | "param";

/** A ridden lane (pp. 78–79). Each kept pass is a take on the lane; the active one plays. */
export interface Lane {
  readonly id: string;
  readonly target: LaneTarget;
  /** A send lane's aux. */
  readonly aux?: string;
  /** A parameter lane's module (its id) and parameter path (`params.ts`). */
  readonly module?: string;
  readonly param?: string;
  readonly passes: readonly (readonly LanePoint[])[];
  /** Index of the pass that plays; −1 before the first pass. */
  readonly active: number;
  /** The lane set it belongs to, 1 to 9 (p. 79: select lanes and press a number); absent if none. */
  readonly set?: number;
}

export interface Track {
  readonly id: string;
  readonly name: string;
  /** Index into the identity hues (view only, but saved so a channel keeps its colour). */
  readonly hue: number;
  readonly gain: number;
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
  /** The fixed first tile: the strip's input trim (pp. 12–13, 40). */
  readonly utility: { readonly db: number; readonly bypass: boolean };
  /** Added modules in signal order; the owner's decision lets them be reordered. */
  readonly modules: readonly Module[];
  /** Sends to auxes (channels only). */
  readonly sends: readonly Send[];
  /** Automation lanes on this strip. */
  readonly lanes: readonly Lane[];
  readonly clips: readonly Clip[];
  /** The channel's folder in the Library: files with this `family` are filed under it. Null
   *  while no file was filed there. */
  readonly family: string | null;
  /** PAN+'s binaural place and its recorded motion (pp. 71–72). Absent: linked to the pan. */
  readonly position?: Position;
  /** PAN+'s panner after the owner's PAN+ artifact (format 30): every new channel has it. Absent
   *  (a channel from an older project): the panner it was mixed with, so it sounds as it did. */
  readonly panPlus?: PanPlus;
  /** Send compensation (pp. 69–71). Absent: off. */
  readonly sendComp?: SendComp;
  /** The group bus a channel feeds (build prompt, The Desk: "sums channels into one bus").
   *  Absent: the channel goes straight to the master. */
  readonly out?: string;
}

/** Where a channel sits for headphones: degrees of azimuth (0 ahead, 90 right, −90 left),
 *  degrees of height and metres of distance (pp. 71–72). */
export interface Place {
  readonly az: number;
  readonly el: number;
  readonly dist: number;
}

/** One point of a recorded motion: a place at a project time. */
export interface PlacePoint extends Place {
  readonly at: Samples;
}

/** PAN+'s position: the place it rests at (or, linked, the pan's angle) and the position lane's
 *  passes, recorded with Motion and thinned to breakpoints; the active pass plays. */
export interface Position {
  readonly linked: boolean;
  readonly place: Place;
  readonly passes: readonly (readonly PlacePoint[])[];
  readonly active: number;
}

/** How a dial follows the position or the width it is linked to (the PAN+ artifact's Link): off,
 *  linked (the same position) or offset (moved by as much). */
export type LinkMode = 0 | 1 | 2;

/** PAN+ on one channel after the owner's PAN+ artifact (its `chDef`). The binaural place is kept
 *  in `Track.position`; the pan (or, on a stereo channel, its balance) in `Track.pan`. */
export interface PanPlus {
  /** A mono channel's pan law in Stereo: the centre 3, 4.5 or 6 dB down. */
  readonly law: 3 | 4.5 | 6;
  /** A stereo channel in Mono: −1 its left alone, 0 both, 1 its right alone. */
  readonly fold: number;
  /** Keep level: the fold is lifted by what cancels in it over the song (at most +6 dB). */
  readonly keep: boolean;
  /** A stereo channel's left and right gains in Stereo, −24 to +6 dB. */
  readonly gl: number;
  readonly gr: number;
  /** A stereo channel's mid and side in Stereo: −1 its mid alone, 0 even, 1 its side alone. */
  readonly ms: number;
  /** A mono channel's Binaural amount: 0 its Stereo pan in the head, 1 its binaural render. */
  readonly t: number;
  /** A stereo channel's blend in Binaural: its Mono fold, its Stereo and its binaural render
   *  (each 0 to 1, weighed at one power). */
  readonly blend: { readonly m: number; readonly s: number; readonly b: number };
  /** A stereo channel's two virtual speakers, this many degrees apart (0 to 120). */
  readonly spread: number;
  /** Time cue and level cue (0 to 1.5), head width and pinna size (0.8 to 1.25), front/back (0 to
   *  2), colour (frontal 0 to diffuse 1), room and room size (0 to 1), bass anchor (0 off, or 40 to
   *  400 Hz). */
  readonly itd: number;
  readonly ild: number;
  readonly head: number;
  readonly pinna: number;
  readonly fb: number;
  readonly colour: number;
  readonly room: number;
  readonly roomSize: number;
  readonly anchor: number;
  /** Distance cues: air, the near-field cue and the direct sound's distance. */
  readonly cues: boolean;
  /** The sphere head in place of the measured head. */
  readonly sphere: boolean;
  /** Doppler (owner's list, 2026-12-20): a moving source plays faster as it nears each ear and
   *  slower as it leaves. Off when left out (channels from before revision 7). */
  readonly doppler?: boolean;
  /** Link for this channel: its position dials (pan or balance, fold, angle) and its width dials
   *  (mid/side, spread). */
  readonly link: { readonly pos: LinkMode; readonly wid: LinkMode };
}

/** PAN+'s settings for the whole mix (the artifact's global state). */
export interface PanPlusMix {
  /** Link on: each channel's linked dials move together (unless moved with ⌘). */
  readonly link: boolean;
  /** The pan range: the binaural angle at hard left and hard right, ±30°, ±60° or ±90°. */
  readonly range: 30 | 60 | 90;
  /** Match loudness: Mono and Binaural play as loud as Stereo (within ±12 dB). */
  readonly match: boolean;
  /** The Stereo bounce's width, 0 to 2 (its side scaled). */
  readonly width: number;
}

/** A solved send compensation, as kept when locked: the EQ layer's three broad bands (dB), the
 *  fader offset (dB), and what the solve left over. */
export interface SendSolution {
  readonly gainsDb: readonly [number, number, number];
  readonly offsetDb: number;
  readonly residualLu: number;
  readonly toneResidualDb: number;
  readonly limited: boolean;
}

/** Send compensation on a channel (pp. 69–71): Off, Tone, or Tone + Level ("level"); Strength
 *  multiplies the solve (0 to 200 %); Lock keeps a solve and stops it re-solving. */
export interface SendComp {
  readonly mode: "off" | "tone" | "level";
  readonly strength: number;
  readonly locked: SendSolution | null;
}

/** The global format (build prompt §7): what is heard and what Export bounces. */
export type OutFormat = "mono" | "stereo" | "binaural";

/** How the Maximizer's detector and release move (p. 76: one choice, no millisecond knobs). */
export type MaxTiming = "tight" | "natural" | "slow";

/** The Maximizer (pp. 75–76): Lift, Squeeze, then a soft true-peak limiter under a ceiling. */
export interface MaximizerModule {
  readonly id: string;
  readonly kind: "maximizer";
  readonly bypass: boolean;
  readonly liftOn: boolean;
  readonly liftDb: number;
  readonly liftAtDb: number;
  readonly floorDb: number;
  readonly squeezeOn: boolean;
  readonly squeezeDb: number;
  readonly squeezeAtDb: number;
  readonly ratio: number;
  readonly limitOn: boolean;
  readonly pushDb: number;
  readonly ceilingDb: number;
  readonly softness: number;
  readonly lookaheadMs: number;
  readonly timing: MaxTiming;
  /** The Maximizer after the owner's Maximizer artifact (owner's notes, 2026-12-10; format 36):
   *  when set, it is the artifact's Feel, Lift, Squeeze and limiter, read from the whole song's
   *  loudness, and the fields above are kept but not read. Absent (a project from before):
   *  version one, as it sounded. */
  readonly loudness?: MaxLoudness;
}

/** The Maximizer artifact's settings (its `newSet`): Feel, then Lift raises what sits under its
 *  threshold (down to the floor) and Squeeze lowers what sits over its own, each by its amount,
 *  then the limiter either pushes the mix into itself by a gain or finds the gain that reaches a
 *  target loudness, under a true-peak ceiling with a softness. */
export interface MaxLoudness {
  readonly feel: MaxTiming;
  /** Amount 0 to 1; threshold and floor in LUFS, whole numbers. */
  readonly lift: { readonly on: boolean; readonly amt: number; readonly thr: number; readonly floor: number };
  /** Amount 0 to 1; threshold in LUFS, a whole number. */
  readonly squeeze: { readonly on: boolean; readonly amt: number; readonly thr: number };
  /** Push in dB, target in LUFS, ceiling in dBTP (tenths), softness 0 to 1. */
  readonly limit: { readonly on: boolean; readonly mode: "push" | "target"; readonly push: number; readonly target: number; readonly ceil: number; readonly soft: number };
}

/** Which part of the stereo mix a Master EQ band acts on (p. 75): both sides, the Mid or the Side. */
export type BandPath = "both" | "mid" | "side";

/** A dynamic band moves by its Range while its own part of the mix is louder (or quieter) than
 *  its Threshold (p. 75). */
export interface BandDynamic {
  readonly dir: "louder" | "quieter";
  readonly thresholdDb: number;
  readonly rangeDb: number;
  /** The Graph EQ artifact's dynamics (format 31, owner's notes, 2026-12-10): the band moves by
   *  this ratio over the threshold, through a soft knee, as far as the Range. Absent: the older
   *  switch (the whole Range on or off over 20 ms). */
  readonly ratio?: number;
  readonly kneeDb?: number;
  /** The detector's attack and release, in ms (the artifact's 10 and 120). */
  readonly attackMs?: number;
  readonly releaseMs?: number;
  /** Peak (the artifact's default) or RMS over 20 ms. */
  readonly detect?: "peak" | "rms";
  /** Listens to another frequency than its own, in Hz (the artifact's "Another frequency"). */
  readonly listenHz?: number;
}

/** A Master EQ band: the channel EQ's band, plus where it acts and whether it moves (p. 75). */
export interface MasterEqBand extends EqBand {
  readonly acts: BandPath;
  readonly dynamic: BandDynamic | null;
}

/** The Master EQ (pp. 73–75): one set of bands on the master sum, sharing the EQ's engine. */
export interface MasterEqModule {
  readonly id: string;
  readonly kind: "meq";
  readonly bypass: boolean;
  readonly bands: readonly MasterEqBand[];
  /** The Master EQ after the owner's Master EQ artifact (owner's notes, 2026-12-10; format 35):
   *  when set, its bands are zero-phase (linear-phase) curves on the artifact's analysis, a cut
   *  has a slope of 12, 24 or 48 dB per octave (24 when absent), and a dynamic band follows its
   *  region's level over the whole song with the artifact's knee, release and look-ahead. Every
   *  new Master EQ has it. Absent (a project from before): version one's filters, as it sounded. */
  readonly linear?: MasterEqLinear;
}

/** The Master EQ artifact's settings beside its bands. */
export interface MasterEqLinear {
  /** Process Left/Right (both channels the bands on Both) or Mid/Side. Mono has one path. */
  readonly proc: "lr" | "ms";
  /** How much of the whole curve, 0 to 2 (the artifact's Amount, 0 to 200 %). */
  readonly amount: number;
  /** Match the EQ's loudness to its input's, within ±12 dB (the artifact's "Match loudness
   *  when comparing", on by default). */
  readonly match: boolean;
  /** Gain after the EQ, dB, ±12 (the artifact's Output). */
  readonly outDb: number;
}

/** A module on the master's own list (build prompt §13: Master only). The Master Compressor
 *  keeps the Compressor's recipe (p. 72: the Compressor's layout on the master bus). */
export type MasterModule = (MasterEqModule | MaximizerModule | CompModule | MetricsModule) & {
  /** Link off (pp. 72–76): each format keeps its own copy of the module's settings, read in
   *  place of the module's own. Absent while linked: one setting drives all three bounces. */
  readonly formats?: Readonly<Record<OutFormat, MasterModule>>;
};

/** Master Metrics (pp. 76–78): reads the whole mix after the master's other modules, never
 *  changes a sample. After the owner's Master Metrics artifact (format 37) it keeps the strip its
 *  Vocal − rest rows read. */
export interface MetricsModule {
  readonly id: string;
  readonly kind: "metrics";
  readonly bypass: boolean;
  /** The vocal feed (p. 77: "a sidechain from the vocal bus"): a channel's or a group bus's id.
   *  Absent, or naming a strip no longer in the project: the estimate from the mid channel in the
   *  vocal range, labelled as an estimate. */
  readonly vocal?: string;
}

/** The master strip: the final sum (build prompt, The Desk). Its chain renders (rendered path);
 *  the fader comes after it. */
export interface Master {
  readonly gain: number;
  readonly modules: readonly MasterModule[];
}

export interface Project {
  readonly format: number;
  readonly engine: number;
  readonly rate: number;
  readonly pool: readonly Source[];
  readonly tracks: readonly Track[];
  /** Aux strips: send destinations on the right of the Desk. They hold no clips. */
  readonly auxes: readonly Track[];
  /** Group buses (G1, G2…): each sums the channels whose `out` names it, runs its own chain and
   *  fader, and goes on to the master. They hold no clips. Absent: none. */
  readonly groups?: readonly Track[];
  /** Sets of clips on the Deck, in set tiers 2 to 9 (pp. 33–34). */
  readonly sets: readonly ClipSet[];
  /** The grid: straight, or the beats Follow the music found (pp. 24–25). */
  readonly grid: Grid;
  /** The master strip; absent is a fader at 0 dB and no modules. */
  readonly master?: Master;
  /** The global format; absent is stereo. */
  readonly outFormat?: OutFormat;
  /** PAN+'s settings for the whole mix (format 30). Absent (an older project): no Link between the
   *  formats beyond the pan's angle, no Match loudness and the Stereo bounce as it is. */
  readonly panPlus?: PanPlusMix;
  /** The shared chord lane (build prompt §13), in time order; absent is no chords. */
  readonly chords?: readonly ChordBlock[];
  /** Melody lanes (owner's notes, 2026-12-10: "melody has its own lane … The user should be able
   *  to add more melody-lanes and label them for clarity"), each filled from a MIDI file. Absent
   *  or empty: one empty lane is shown. */
  readonly melodies?: readonly MelodyLane[];
  /** Ids of history entries switched off (p. 35, "ho"). Kept in snapshots so they stay off. */
  readonly ho: readonly string[];
  /** Bumped by every change; caches of resolved pieces key on it (p. 38). */
  readonly version: number;
  /** The next id number. Ids are deterministic so the same edits give the same project. */
  readonly nextId: number;
}

/** A melody lane: its label and its notes in project time. */
export interface MelodyLane {
  readonly id: string;
  readonly name: string;
  readonly notes: readonly MelodyNote[];
}

/** One note on a melody lane: its MIDI key (60 is middle C) over whole samples, a fine offset
 *  of −50 to +50 cents (the Pitch guide's Fine pitch; absent: 0) and a glide to the next note
 *  (absent: none). */
export interface MelodyNote {
  readonly key: number;
  readonly start: number;
  readonly length: number;
  readonly fine?: number;
  readonly glide?: MelodyGlide;
}

/** A glide to the next note (the Pitch guide): a cubic Bézier easing like CSS's, (x1, y1, x2,
 *  y2), over `length` samples (at least 30 ms) starting `offset` samples from the next note's
 *  start (negative: before it), kept 20 ms inside the two notes (the guide's fixGlides). */
export interface MelodyGlide {
  readonly offset: number;
  readonly length: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/** A block on the chord lane: a chord symbol over a stretch of project time. */
export interface ChordBlock {
  readonly id: string;
  readonly start: number;
  readonly length: number;
  readonly symbol: string;
}

/** A set: clips on any channels picked up as one thing in its tier (pp. 33–34). A set of fewer
 *  than two clips is no set. */
export interface ClipSet {
  readonly id: string;
  readonly tier: number;
  readonly name: string;
  readonly ids: readonly string[];
  /** Effects on the set: each member runs them with one linked setting (build prompt §13). */
  readonly effects: readonly Module[];
  /** The original take is chosen over the set's processed one. Absent is false. */
  readonly original?: boolean;
  /** Auto-gain for the set's effects, as on a clip: on unless false. */
  readonly autoGain?: boolean;
}

export function createProject(rate: number, engine = 1): Project {
  if (!Number.isSafeInteger(rate) || rate < 8_000 || rate > 384_000) {
    throw new RangeError(`The sample rate must be a whole number of hertz between 8000 and 384000, got ${rate}.`);
  }
  return { format: PROJECT_FORMAT, engine, rate, pool: [], tracks: [], auxes: [], sets: [], grid: STRAIGHT_GRID, panPlus: PANPLUS_MIX_DEFAULT, ho: [], version: 0, nextId: 1 };
}

/** PAN+'s settings for a new channel: the owner's PAN+ artifact's (`chDef`), with the bass anchor
 *  off (the artifact turns it on for its channel named Bass alone). */
/** A new channel's PAN+ (owner's list, 2026-12-20): no room ("cut Room") and Doppler on. */
export const PANPLUS_NEW_PATCH = { room: 0, doppler: true } as const;

export const PANPLUS_DEFAULT: PanPlus = { law: 3, fold: 0, keep: false, gl: 0, gr: 0, ms: 0, t: 1, blend: { m: 0, s: 0, b: 1 }, spread: 60, itd: 1, ild: 1, head: 1, pinna: 1, fb: 1, colour: 0.4, room: 0.2, roomSize: 0.4, anchor: 0, cues: true, sphere: false, link: { pos: 1, wid: 1 } };

/** PAN+'s settings for a new project: the artifact's (Link on, ±60°, Match loudness on, width 100 %). */
export const PANPLUS_MIX_DEFAULT: PanPlusMix = { link: true, range: 60, match: true, width: 1 };

/** A refusal says why in plain words and changes nothing (CLAUDE.md, engine rules). */
export type Edit = { readonly ok: true; readonly project: Project; readonly id?: string } | { readonly ok: false; readonly reason: string };

export function refuse(reason: string): Edit {
  return { ok: false, reason };
}

export function done(project: Project, id?: string): Edit {
  return id === undefined ? { ok: true, project } : { ok: true, project, id };
}

/** Take a fresh id with a readable prefix ("c12", "t3", "s4"). */
export function takeId(p: Project, prefix: string): [string, Project] {
  return [`${prefix}${p.nextId}`, { ...p, nextId: p.nextId + 1 }];
}

export function bump(p: Project): Project {
  return { ...p, version: p.version + 1 };
}

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip; ti: number; ci: number } | null {
  for (let ti = 0; ti < p.tracks.length; ti++) {
    const track = p.tracks[ti]!;
    const ci = track.clips.findIndex((c) => c.id === clipId);
    if (ci >= 0) return { track, clip: track.clips[ci]!, ti, ci };
  }
  return null;
}

export function findSource(p: Project, sourceId: string): Source | null {
  return p.pool.find((s) => s.id === sourceId) ?? null;
}

export function replaceTrack(p: Project, ti: number, track: Track): Project {
  const tracks = p.tracks.slice();
  tracks[ti] = track;
  return { ...p, tracks };
}

export function clipEnd(c: Clip): Samples {
  return samples(c.start + c.length);
}

export const PANPLUS_NEW: PanPlus = { ...PANPLUS_DEFAULT, ...PANPLUS_NEW_PATCH };
