// @md/engine-wasm: the WebAssembly bindings. Compile once on the main thread, then hand the
// WebAssembly.Module to workers and the AudioWorklet (game plan, "One way to start WebAssembly").
import { ENGINE_WASM_BASE64 } from "./generated/engine-wasm.ts";

export interface TestNodeRecipe {
  readonly kind: "test-node";
  /** A whole number from 0 to 2^53 − 1, stored in the recipe (engine rule 4). */
  readonly seed: number;
  readonly rate: number;
  /** Length in samples (engine rule 1). */
  readonly length: number;
  readonly filter: {
    readonly kind: "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";
    readonly freq: number;
    readonly q: number;
    readonly gainDb: number;
  };
  readonly gainDb: number;
}

const FILTER_KINDS = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"] as const;

interface Exports {
  memory: WebAssembly.Memory;
  md_engine_version(): number;
  md_alloc(len: number): number;
  md_free(ptr: number, len: number): void;
  md_render_test_node(out: number, len: number, seed: bigint, rate: number, length: number, kind: number, freq: number, q: number, fgain: number, gain: number): number;
  md_hash(ptr: number, len: number): bigint;
  md_sine(i: number, freq: number, rate: number): number;
  md_add_piece(out: number, outLen: number, outStart: number, src: number, srcLen: number, sourceStart: number, start: number, length: number, gain: number, fadeIn: number, fadeOut: number, root: number): void;
  md_add_click(l: number, r: number, n: number, at: number, accent: number, rate: number): void;
  md_add_channel(mixL: number, mixR: number, l: number, r: number, n: number, gain: number, pan: number, stereo: number): void;
  md_add_channel_pan_lane(mixL: number, mixR: number, l: number, r: number, n: number, gain: number, from: number, pts: number, count: number, stereo: number): void;
  md_chain_new(rate: number): number;
  md_chain_free(c: number): void;
  md_chain_truncate(c: number, n: number): void;
  md_chain_reset(c: number): void;
  md_chain_reset_slot(c: number, i: number): void;
  md_chain_set_utility(c: number, i: number, db: number, bypass: number): void;
  md_chain_set_eq(c: number, i: number, bypass: number): void;
  md_chain_set_eq_band(c: number, i: number, b: number, n: number, kind: number, freq: number, q: number, gainDb: number, on: number): number;
  md_chain_set_comp(c: number, i: number, bypass: number, attackMs: number, releaseMs: number, outDb: number, windowMs: number): void;
  md_chain_set_comp_detector(c: number, i: number, bypass: number, attackMs: number, releaseMs: number, outDb: number, windowMs: number, detector: number): number;
  md_chain_set_comp_node(c: number, i: number, k: number, n: number, inDb: number, outDb: number): void;
  md_chain_comp_gain(c: number, i: number): number;
  md_chain_set_comp_loom(c: number, i: number, bypass: number, params: number, early: number): number;
  md_loom_latency(rate: number, early: number): number;
  md_chain_reorder(c: number, order: number, n: number): number;
  md_loom_bins(n: number, rate: number): number;
  md_loom_energy(l: number, r: number, n: number, rate: number, detector: number, e: number, cnt: number): number;
  md_loom_view(l: number, r: number, n: number, rate: number, params: number, e: number, cnt: number, bins: number, auto: number, matchMax: number, out: number, stats: number): number;
  md_leveler(l: number, r: number, n: number, rate: number, params: number, bins: number, out: number, stats: number): number;
  md_ride_view(l: number, r: number, ol: number, or: number, n: number, rate: number, window: number, bins: number, out: number, stats: number): number;
  md_chain_set_auto_gain(c: number, i: number, on: number): void;
  md_chain_restart_auto_gain(c: number, i: number): void;
  md_chain_set_auto_gain_value(c: number, i: number, db: number, fixed: number): void;
  md_chain_auto_gain_measured(c: number, i: number): number;
  md_k_energy(l: number, r: number, n: number, rate: number): number;
  md_match_gain(eIn: number, eOut: number): number;
  md_chain_auto_gain_db(c: number, i: number): number;
  md_chain_set_eq_band_more(c: number, i: number, b: number, place: number, dynamic: number, thresholdDb: number, rangeDb: number): void;
  md_chain_set_eq_band_extra(c: number, i: number, b: number, slope: number, ratio: number, knee: number, attackMs: number, releaseMs: number, rms: number, listenHz: number): void;
  md_chain_eq_level(c: number, i: number, b: number): number;
  md_eq_band_levels(l: number, r: number, n: number, rate: number, place: number, kind: number, freq: number, q: number, listenHz: number, attackMs: number, releaseMs: number, rms: number, out: number, outLen: number): number;
  md_corr_series(l: number, r: number, n: number, rate: number, out: number, cap: number): number;
  md_eq_planes(l: number, r: number, n: number, rate: number, cols: number, rows: number, fmin: number, fmax: number, pm: number, ps: number): number;
  md_chain_eq_moved(c: number, i: number, b: number): number;
  md_chain_process(c: number, l: number, r: number, n: number): void;
  md_chain_set_sat(c: number, i: number, bypass: number, params: number): number;
  md_chain_latency(c: number): number;
  md_sat_latency(quality: number): number;
  md_sat_view(params: number, rate: number, points: number, out: number): number;
  md_chorus_tail(rate: number, feedback: number, delayMs: number, depthMs: number): number;
  md_chorus_render(l: number, r: number, n: number, rate: number, t0: number, params: number, beats: number, nBeats: number, outL: number, outR: number, report: number): number;
  md_chorus_quad_tail(rate: number, params: number, shape: number, nShape: number): number;
  md_chorus_quad_trace_len(n: number, rate: number, perSecond: number): number;
  md_chorus_quad_negotiate(params: number, shape: number, nShape: number, out: number): number;
  md_chorus_quad_render(l: number, r: number, n: number, rate: number, t0: number, params: number, shape: number, nShape: number, beats: number, nBeats: number, outL: number, outR: number, wetL: number, wetR: number, total: number, report: number, traces: number, nTraces: number): number;
  md_db_to_gain(db: number): number;
  md_alloc_bytes(len: number): number;
  md_free_bytes(ptr: number, len: number): void;
  md_pcm(l: number, r: number, n: number, bits: number, seed: bigint, out: number, outLen: number): number;
  md_integrated_loudness(l: number, r: number, n: number, rate: number): number;
  md_send_comp_solve(dl: number, dr: number, rl: number, rr: number, n: number, rate: number, mode: number, strength: number, out: number): number;
  md_send_comp_layer_db(g0: number, g1: number, g2: number, f: number, rate: number): number;
  md_true_peak(ch: number, n: number): number;
  md_mono_peak(l: number, r: number, n: number): number;
  md_maximizer_render(l: number, r: number, n: number, rate: number, params: number, out: number): number;
  md_max_dims(n: number, rate: number, looped: number, out: number): number;
  md_max_render(l: number, r: number, n: number, rate: number, mono: number, looped: number, params: number, frames: number, segs: number, curves: number, out: number): number;
  md_metrics_vocal(vl: number, vr: number, ml: number, mr: number, n: number, rate: number, out: number): number;
  md_metrics_dims(n: number, rate: number, out: number): number;
  md_metrics_song(l: number, r: number, vl: number, vr: number, n: number, rate: number, seg: number, bands: number, bandE: number, spec: number, out: number): number;
  md_master_eq_render(l: number, r: number, n: number, rate: number, bands: number, count: number, out: number): number;
  md_meq_frames(n: number, rate: number, looped: number, maxFrames: number): number;
  md_meq_render(l: number, r: number, n: number, rate: number, mono: number, ms: number, amount: number, matched: number, outDb: number, nodes: number, count: number, looped: number, anaM: number, anaS: number, frames: number, out: number): number;
  md_meq_analyse(l: number, r: number, n: number, rate: number, looped: number, maxFrames: number, outM: number, outS: number, frames: number, out: number): number;
  md_punch_window(l: number, r: number, n: number, rate: number, preEnd: number, out: number): number;
  md_onsets(l: number, r: number, n: number, rate: number, minRiseDb: number, out: number, cap: number): number;
  md_gaps(l: number, r: number, n: number, rate: number, out: number, cap: number): number;
  md_audible_end(l: number, r: number, n: number, rate: number): number;
  md_sync_refine(bandL: number, bandR: number, partL: number, partR: number, n: number, rate: number, around: number, range: number, out: number): number;
  md_mxf_analyze(aL: number, aR: number, aN: number, aCentre: number, bL: number, bR: number, bN: number, bCentre: number, rate: number, out: number, cap: number): number;
  md_noise_render(inL: number, inR: number, n: number, rate: number, areas: number, count: number, reduction: number, sensitivity: number, smoothing: number, linked: number, extend: number, edgeMs: number, edgeSt: number, outL: number, outR: number, stats: number, rows: number, fmin: number, fmax: number, rowVal: number, rowMeas: number, rowCover: number): number;
  md_noise_pictures(xl: number, xr: number, yl: number, yr: number, n: number, rate: number, cols: number, rows: number, fmin: number, fmax: number, px: number, py: number, pr: number): number;
  md_pitch_hop(rate: number): number;
  md_bloom_tail(decayS: number, rate: number): number;
  md_bloom_pedal(pedal: number, chords: number, nChords: number, n: number, rate: number, out: number, cap: number): number;
  md_spectral_render(l: number, r: number, n: number, rate: number, params: number, outL: number, outR: number, report: number, cut: number, cols: number): number;
  md_delay_tail(params: number, rate: number): number;
  md_delay_render(l: number, r: number, n: number, rate: number, params: number, outL: number, outR: number): number;
  md_tape(x: number, n: number, start: number, stop: number, out: number): number;
  md_invert(x: number, n: number): void;
  md_reverse(x: number, n: number): void;
  md_requantize(x: number, n: number, bits: number, seed: number, side: number): number;
  md_bloom_render(l: number, r: number, n: number, rate: number, params: number, chords: number, nChords: number, outL: number, outR: number, report: number): number;
  md_bloom_loom_tail(params: number, lanes: number, lanesLen: number, rate: number): number;
  md_bloom_loom_render(l: number, r: number, n: number, rate: number, params: number, strings: number, lanes: number, lanesLen: number, origin: number, outL: number, outR: number, total: number, wetOut: number, report: number, follow: number, followLen: number): number;
  md_pitch_frames(n: number, rate: number): number;
  md_guide_hop(rate: number): number;
  md_guide_frames(n: number, rate: number): number;
  md_guide_render(l: number, r: number, n: number, rate: number, params: number, notes: number, nNotes: number, frames: number, phrases: number, phraseCap: number, summary: number, perNote: number): number;
  md_pitch_render(l: number, r: number, n: number, rate: number, params: number, chords: number, nChords: number, manual: number, nManual: number, curves: number, curveLen: number, track: number, notes: number, noteCap: number): number;
  md_noise_spectrogram(inL: number, inR: number, n: number, rate: number, cols: number, rows: number, fmin: number, fmax: number, out: number): number;
  md_binaural_render(inL: number, inR: number, n: number, rate: number, params: number, path: number, count: number, outL: number, outR: number, outN: number): number;
  md_binaural_reach(rate: number, params: number): number;
  md_binaural_meta(rate: number, params: number, az: number, el: number, dist: number, out: number): number;
  md_binaural_meta_freq(i: number): number;
  md_iacc(l: number, r: number, n: number, rate: number): number;
  md_standin_new(rate: number): number;
  md_standin_free(s: number): void;
  md_standin_reset(s: number): void;
  md_standin_add(s: number, mixL: number, mixR: number, x: number, n: number, gain: number, from: number, path: number, count: number): void;
  md_mono_fold(l: number, r: number, n: number): void;
  md_panner_add(mixL: number, mixR: number, l: number, r: number, n: number, gain: number, stereo: number, monoBounce: number, settings: number, from: number, pts: number, count: number, laneFold: number): void;
  md_width(l: number, r: number, n: number, w: number): void;
  md_fold_energy(l: number, r: number, n: number, fold: number, out: number): void;
  md_keep_gain(eT: number, eA: number): number;
  md_panplus_az(p: number, mode: number, range: number, restAz: number, restPan: number): number;
  md_panplus_pan(az: number, mode: number, range: number, restAz: number, restPan: number): number;
  md_bin_weights(stereo: number, t: number, m: number, s: number, b: number, out: number): void;
  md_switch_fade(old: number, neu: number, n: number, from: number, at: number, rate: number): void;
  md_switch_len(rate: number): number;
  md_switch_weight(t: number, at: number, rate: number): number;
  md_smart_prepare(l: number, r: number, n: number, rate: number): number;
  md_smart_free(p: number): void;
  md_smart_info(p: number, out: number): void;
  md_smart_run(p: number, l: number, r: number, n: number, params: number): number;
  md_smart_replay(p: number, l: number, r: number, n: number, params: number, curves: number, matchDb: number): number;
  md_smart_run_free(x: number): void;
  md_smart_run_stats(x: number, out: number): void;
  md_smart_run_read(x: number, curves: number, shape: number, atLen: number, sub: number, stereo: number): void;
  md_smart_table(rate: number, lanes: number, nt: number, focus: number, edit: number, matchDb: number, atLen: number, pieces: number, sub: number, total: number, stereo: number): number;
  md_smart_table_free(t: number): void;
  md_smart_thin(v: number, n: number, tol: number, gap: number, out: number, cap: number): number;
  md_chain_set_smart(c: number, i: number, table: number): void;
  md_chain_at(c: number, at: number): void;
  md_fit_new(l: number, r: number, n: number, rate: number, level: number): number;
  md_fit_free(f: number): void;
  md_fit_step(f: number): number;
  md_fit_info(f: number, out: number): void;
  md_fit_read(f: number, depth: number, loud: number, shape: number): void;
  md_fit_level(loud: number, ticks: number, average: number, rate: number, level: number, out: number): void;
  md_fit_grid_len(n: number): number;
  md_fit_grid(shape: number, frames: number, n: number, out: number): void;
  md_fit_net(rider: number, points: number, level: number, ticks: number, rate: number, hand: number, values: number, out: number): void;
  md_fit_table(rate: number, origin: number, gain: number, values: number): number;
  md_fit_table_free(t: number): void;
  md_chain_set_fit(c: number, i: number, table: number): void;
  md_rider_analyse(inL: number, inR: number, n: number, rate: number, params: number, out: number, cap: number): number;
  md_mxf_render(aL: number, aR: number, aN: number, aAt: number, bL: number, bR: number, bN: number, bAt: number, detune: number, cap: number, steps: number, join: number, reference: number, rate: number, gainA: number, gainB: number, outL: number, outR: number, n: number, res: number): number;
  md_follow(l: number, r: number, n: number, rate: number, bpm0: number, hint: number, hintN: number, out: number, cap: number): number;
  md_alloc_f64(len: number): number;
  md_free_f64(ptr: number, len: number): void;
  md_gain_lane(l: number, r: number, n: number, from: number, pts: number, count: number): void;
  md_reverb_tail(decayS: number, predelayMs: number, rate: number): number;
  md_reverb_render(inL: number, inR: number, nIn: number, outL: number, outR: number, nOut: number, rate: number, decayS: number, density: number, predelayMs: number, mix: number, seed: bigint): number;
  md_quad_prepare(params: number, n: number, seed: bigint, rate: number): number;
  md_quad_tail(h: number): number;
  md_quad_render(h: number, inL: number, inR: number, nIn: number, outL: number, outR: number, nOut: number): number;
  md_quad_free(h: number): void;
  md_reverb_quad_ir(e: number, params: number, n: number, rate: number, fileL: number, fileR: number, fileN: number): number;
  md_reverb_quad_ir_free(h: number): void;
  md_reverb_quad_prepare(room: number, hall: number, plate: number, space: number, params: number, n: number, rate: number): number;
  md_reverb_quad_report(h: number, out: number): number;
  md_reverb_quad_tail(h: number, params: number, n: number): number;
  md_reverb_quad_render(h: number, params: number, n: number, inL: number, inR: number, nIn: number, outL: number, outR: number, nOut: number, wetL: number, wetR: number): number;
  md_reverb_quad_free(h: number): void;
  md_reverb_quad_stage_cols(span: number, rate: number): number;
  md_reverb_quad_stage_step(span: number, rate: number): number;
  md_reverb_quad_stage(h: number, inL: number, inR: number, nIn: number, span: number, out: number, nOut: number): number;
  md_reverb_quad_space_peaks(lib: number, rate: number, fileL: number, fileR: number, fileN: number, out: number): number;
  md_loud_match(inL: number, inR: number, outL: number, outR: number, n: number, rate: number, whole: number): number;
  md_loudness_series(l: number, r: number, n: number, rate: number, st: number, cap: number, int: number): number;
  md_loudness_block(rate: number): number;
}

/** What the magic crossfade heard on either side of a join (pp. 28–29). */
/** What a magic crossfade render found (the owner's MXF notes, "Show it" and "Verify"). */
export interface MxfRendered {
  /** The latter take's slide in samples: positive reads further in, so it plays earlier. */
  readonly shift: number;
  readonly coherence: number;
  /** The lock region in samples from the area's start. */
  readonly l0: number;
  readonly l1: number;
  /** The detune used after the re-measure's correction, in cents. */
  readonly detune: number;
  readonly residualCents: number;
  readonly phaseDeg: number;
  readonly hitCap: boolean;
  readonly locked: boolean;
}

export interface MxfAnalysis {
  readonly shared: boolean;
  readonly cents: number;
  readonly reference: number;
  readonly a: readonly { readonly f: number; readonly mag: number }[];
  readonly b: readonly { readonly f: number; readonly mag: number }[];
}

/** What Follow the music found (pp. 24–25). */
export interface FollowResult {
  readonly beats: number[];
  readonly conf: number[];
  readonly doubt: number[];
  readonly swing: number;
  /** The swing of each beat's interval, read over the nine intervals around it. */
  readonly swings: number[];
}

/** A live module chain in the engine (one per Desk strip). Free it once with `Engine.chainFree`. */
export type ChainHandle = number & { readonly __chain: true };

/** An EQ band's dynamics as the engine takes them (the project's BandDynamic). */
export interface EqBandDynamic {
  readonly dir: "louder" | "quieter";
  readonly thresholdDb: number;
  readonly rangeDb: number;
  readonly ratio?: number;
  readonly kneeDb?: number;
  readonly attackMs?: number;
  readonly releaseMs?: number;
  readonly detect?: "peak" | "rms";
  readonly listenHz?: number;
}
export type StandinHandle = number & { readonly __standin: true };

/** PAN+'s binaural settings for one channel (the owner's artifact's dials). */
export interface BinauralParams {
  /** Time cue, 0 to 1.5. */
  readonly itd: number;
  /** Level cue, 0 to 1.5. */
  readonly ild: number;
  /** Head width, 0.8 to 1.25. */
  readonly head: number;
  /** Pinna size, 0.8 to 1.25. */
  readonly pinna: number;
  /** Front/back, 0 to 2. */
  readonly fb: number;
  /** Colour: frontal (0) to diffuse field (1). */
  readonly colour: number;
  /** Room, 0 to 1 (off at 1 % and below). */
  readonly room: number;
  /** Room size, 0 to 1 (4 to 14 m wide). */
  readonly roomSize: number;
  /** Bass anchor in Hz, 40 to 400; off at 41 and below. */
  readonly anchor: number;
  /** Distance cues: air, the near-field cue and the direct sound's distance. */
  readonly cues: boolean;
  /** The sphere head in place of the measured KEMAR head. */
  readonly sphere: boolean;
  /** A stereo channel's two virtual speakers, this many degrees apart (0 to 120). */
  readonly spread: number;
  /** The room tail's seed. */
  readonly seed: number;
  /** Doppler for a moving source, per ear (owner's list, 2026-12-20). Off when left out. */
  readonly doppler?: boolean;
}

/** The artifact's defaults for a channel. */
/** PAN+'s panner settings for one channel (the owner's PAN+ artifact): a mono channel's pan and
 *  pan law (the centre 3, 4.5 or 6 dB down), a stereo channel's mid/side (−1 mid alone to 1 side
 *  alone), side gains in dB and fold in Mono (−1 its left alone to 1 its right alone), and Keep
 *  level's lift for the fold (1 to 2). */
export interface PannerSettings {
  readonly pan: number;
  readonly law: number;
  readonly ms: number;
  readonly gl: number;
  readonly gr: number;
  readonly fold: number;
  readonly keep: number;
}

export const BINAURAL_DEFAULTS: BinauralParams = { itd: 1, ild: 1, head: 1, pinna: 1, fb: 1, colour: 0.4, room: 0.2, roomSize: 0.4, anchor: 0, cues: true, sphere: false, spread: 60, seed: 11, doppler: false };

const BINAURAL_PARAMS = 14;

/** Why a binaural render did not run, by the engine's code. */
const BINAURAL_REFUSALS: Readonly<Record<number, string>> = {
  2: "The binaural render needs its input and two separate outputs.",
  3: "The binaural render cannot follow that path: a place is missing or not a number.",
  4: "The binaural render cannot use those PAN+ settings.",
  5: "The binaural render runs at 8 to 384 kHz.",
};

function binauralValues(p: BinauralParams): number[] {
  return [p.itd, p.ild, p.head, p.pinna, p.fb, p.colour, p.room, p.roomSize, p.anchor, p.cues ? 1 : 0, p.sphere ? 1 : 0, p.spread, p.seed, p.doppler ? 1 : 0];
}

/** What PAN+'s window reads for a place. */
export interface BinauralMeta {
  readonly itdUs: number;
  readonly fbc: number;
  readonly ild: readonly number[];
  readonly col: readonly number[];
}

export type FilterKind = (typeof FILTER_KINDS)[number];

/** A buffer living in the engine's memory. Free it once with `Engine.free`. */
/** The Maximizer's settings, as the engine reads them. */
export interface MaximizerArgs {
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
  readonly timing: "tight" | "natural" | "slow";
}

/** The Maximizer after the owner's Maximizer artifact, as the engine reads it: its Feel, Lift,
 *  Squeeze and Limit (the artifact's `newSet`), for the mono bounce or both sides, over a song or
 *  (`looped`) a loop as the artifact renders its own. */
export interface MaxArgs {
  readonly mono: boolean;
  readonly looped?: boolean;
  readonly feel: "tight" | "natural" | "slow";
  readonly lift: { readonly on: boolean; readonly amt: number; readonly thr: number; readonly floor: number };
  readonly squeeze: { readonly on: boolean; readonly amt: number; readonly thr: number };
  readonly limit: { readonly on: boolean; readonly mode: "push" | "target"; readonly push: number; readonly target: number; readonly ceil: number; readonly soft: number };
}

/** What a Maximizer after the artifact reports from a render, over the song: the readouts of
 *  version one under the same names, and what the artifact's window draws. */
export interface MaxReport {
  readonly loudness: true;
  /** The gain in front of the limiter it used, dB (0 with the limiter off). */
  readonly push: number;
  /** Whether the Target was reached (always with Push). */
  readonly reached: boolean;
  readonly inLufs: number;
  readonly outLufs: number;
  readonly inTp: number;
  readonly outTp: number;
  readonly inLra: number;
  readonly outLra: number;
  /** The highest sample peak in any 100 ms of the input, dB. */
  readonly inPeakMax: number;
  readonly limitMaxDb: number;
  readonly limitAvgDb: number;
  /** Samples per frame (20 ms) and per segment (100 ms). */
  readonly hop: number;
  readonly seg: number;
  /** The input's level per frame for Tight, Natural and Slow, dB. */
  readonly levIn: readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
  /** The input's mean K-weighted power and sample peak (dB) per segment. */
  readonly segIn: Float64Array<ArrayBuffer>;
  readonly pkIn: Float32Array<ArrayBuffer>;
  /** The output's level per frame (dB) and mean K-weighted power per segment. */
  readonly outLev: Float32Array<ArrayBuffer>;
  readonly segOut: Float32Array<ArrayBuffer>;
  /** The limiter's mean reduction per frame, dB (zeros when it reduced nothing). */
  readonly glim: Float32Array<ArrayBuffer>;
  /** The true peak into the limiter per segment, dB; null with the limiter off. */
  readonly pkLimit: Float32Array<ArrayBuffer> | null;
  /** The output's true peak per segment, dB. */
  readonly pkOut: Float32Array<ArrayBuffer>;
}

/** One Master EQ band, as the engine reads it (pp. 73–75). */
export interface MasterEqBandArgs {
  readonly kind: "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";
  readonly freq: number;
  readonly q: number;
  readonly gainDb: number;
  readonly on: boolean;
  readonly acts: "both" | "mid" | "side";
  readonly dynamic: null | { readonly dir: "louder" | "quieter"; readonly thresholdDb: number; readonly rangeDb: number };
}

/** What a Master EQ render reports (p. 75, Readouts; "active x%" per dynamic band). */
export interface MasterEqReport {
  readonly inLufs: number;
  readonly outLufs: number;
  readonly sideInDb: number;
  readonly sideOutDb: number;
  readonly outTp: number;
  /** Per band, in band order: the percentage of the song a dynamic band was active (0 if static). */
  readonly active: readonly number[];
}

/** The Master EQ artifact's analysis bands (sixth-octave, 25 Hz to 18.1 kHz centres). */
export const MEQ_BANDS = 58;

/** A Master EQ band after the owner's Master EQ artifact (its node). A low cut is "highpass", a
 *  high cut "lowpass"; a cut's slope is 12, 24 or 48 dB per octave. */
export interface MeqNodeArgs {
  readonly kind: "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";
  readonly freq: number;
  readonly gainDb: number;
  readonly q: number;
  readonly slope: 12 | 24 | 48;
  readonly acts: "both" | "mid" | "side";
  readonly on: boolean;
  readonly dynamic: null | { readonly dir: "louder" | "quieter"; readonly thresholdDb: number; readonly rangeDb: number };
}

/** Band levels per frame (the artifact's analysis): `frames` × 58 dB values, frame-major, of Mid
 *  and (in stereo) Side; frame j is centred at sample `c0 + j × hop`. */
export interface MeqAnalysis {
  readonly frames: number;
  readonly hop: number;
  readonly c0: number;
  readonly m: Float32Array<ArrayBuffer>;
  readonly s: Float32Array<ArrayBuffer> | null;
}

/** What a Master EQ after the artifact reports from a render. */
export interface MeqReport {
  readonly linear: true;
  /** Loudness of its input and of the EQ's render (before Match and Output), LUFS. */
  readonly inLufs: number;
  readonly outLufs: number;
  /** The gain Match loudness gave, dB (0 when it is off). */
  readonly matchDb: number;
  /** The Output gain it rendered after Match, dB. */
  readonly outDb: number;
  /** The render's largest sample before Match and Output (linear). */
  readonly outPeak: number;
  /** True peak after Match and Output, dBTP. */
  readonly outTp: number;
  /** The analysis of its input: what the window's peak fields and dynamic bands read. */
  readonly analysis: MeqAnalysis;
  /** Each band's share of the song past its threshold, 0 to 1 (0 for a static band or a cut). */
  readonly active: readonly number[];
}

/** Master Metrics after the owner's artifact: its reading of a song (its METDSP `analyse`), from
 *  which the window works out every number for any scope. Rows per segment of 100 ms, in this
 *  order: the K-weighted power of left, right, mid and side; the plain power of left and right
 *  and their product; the K-weighted power of the vocal and of the rest; their power between 1
 *  and 4 kHz; the sample peak; the true peak; the overs that start in it. */
export interface MetricsSong {
  readonly rate: number;
  /** Samples per segment, and segments. */
  readonly seg: number;
  readonly nseg: number;
  /** The spectrum window and hop in samples, its frames and bins, frames per block and blocks. */
  readonly sn: number;
  readonly hop: number;
  readonly nfr: number;
  readonly nb: number;
  readonly group: number;
  readonly nblk: number;
  /** 14 rows of `nseg` (see above). */
  readonly rows: Float64Array;
  /** 8 bands × 5 rows of `nseg`: peak, mean power, LL, RR, LR. */
  readonly bands: Float64Array;
  /** `nfr` × 31 third-octave energies. */
  readonly bandE: Float32Array;
  /** `nblk` × `nb` powers per bin, each block's mean. */
  readonly spec: Float32Array;
  readonly clips: number;
  readonly dc: readonly [number, number];
  /** The vocal rows are the estimate (no vocal feed). */
  readonly estimate: boolean;
}

/** What a Maximizer render reports (p. 76, Readouts). */
export interface MaximizerReport {
  readonly inLufs: number;
  readonly outLufs: number;
  readonly inTp: number;
  readonly outTp: number;
  readonly limitMaxDb: number;
  readonly limitAvgDb: number;
  readonly passes: number;
}

export interface EngineBuffer {
  readonly ptr: number;
  readonly length: number;
}

/** One resolved piece, in whole samples (see @md/project resolve). */
export interface PieceArgs {
  readonly sourceStart: number;
  readonly start: number;
  readonly length: number;
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
  /** The fade-in of a crossfade (square-root shape). */
  readonly rootFadeIn: boolean;
}

export function engineBytes(): Uint8Array<ArrayBuffer> {
  const bin = atob(ENGINE_WASM_BASE64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Compile once, on the main thread. */
export function compileEngine(): Promise<WebAssembly.Module> {
  return WebAssembly.compile(engineBytes());
}

/** The engine's own hash, as 16 hex digits. */
export type Hash = string;

export class Engine {
  readonly #x: Exports;
  private constructor(x: Exports) {
    this.#x = x;
  }

  /** Instantiate synchronously from a compiled module, as the worklet must. */
  static fromModule(module: WebAssembly.Module): Engine {
    return new Engine(new WebAssembly.Instance(module, {}).exports as unknown as Exports);
  }

  get version(): number {
    return this.#x.md_engine_version();
  }

  /** The engine's memory in bytes. WebAssembly memory grows and never shrinks; freed blocks
   *  are reused by later renders. */
  get memoryBytes(): number {
    return this.#x.memory.buffer.byteLength;
  }

  renderTestNode(r: TestNodeRecipe): Float32Array<ArrayBuffer> {
    const kind = FILTER_KINDS.indexOf(r.filter.kind);
    if (kind < 0) throw new RangeError(`"${r.filter.kind}" is not a filter kind. Use one of: ${FILTER_KINDS.join(", ")}.`);
    if (!Number.isSafeInteger(r.seed) || r.seed < 0) throw new RangeError(`The seed must be a whole number from 0 to 2^53 − 1, got ${r.seed}.`);
    if (!Number.isSafeInteger(r.length) || r.length < 0) throw new RangeError(`The length must be a whole number of samples, got ${r.length}.`);
    const x = this.#x;
    const ptr = x.md_alloc(r.length);
    try {
      const status = x.md_render_test_node(ptr, r.length, BigInt(r.seed), r.rate, r.length, kind, r.filter.freq, r.filter.q, r.filter.gainDb, r.gainDb);
      if (status !== 0) throw new Error(`The engine refused the recipe (code ${status}).`);
      // Copy out: the view must be taken after the call, because memory may have grown.
      return new Float32Array(x.memory.buffer, ptr, r.length).slice();
    } finally {
      x.md_free(ptr, r.length);
    }
  }

  hash(samples: Float32Array): Hash {
    const x = this.#x;
    const ptr = x.md_alloc(samples.length);
    try {
      new Float32Array(x.memory.buffer, ptr, samples.length).set(samples);
      return BigInt.asUintN(64, x.md_hash(ptr, samples.length)).toString(16).padStart(16, "0");
    } finally {
      x.md_free(ptr, samples.length);
    }
  }

  /** Copy samples into the engine's memory, for sources that many renders read. */
  load(samples: Float32Array): EngineBuffer {
    const ptr = this.#x.md_alloc(samples.length);
    new Float32Array(this.#x.memory.buffer, ptr, samples.length).set(samples);
    return { ptr, length: samples.length };
  }

  /** Copy samples into the start of an engine buffer. */
  write(b: EngineBuffer, samples: Float32Array): void {
    if (samples.length > b.length) throw new RangeError(`${samples.length} samples do not fit in a buffer of ${b.length}.`);
    new Float32Array(this.#x.memory.buffer, b.ptr, samples.length).set(samples);
  }

  /** A zeroed buffer in the engine's memory. */
  alloc(length: number): EngineBuffer {
    return { ptr: this.#x.md_alloc(length), length };
  }

  free(b: EngineBuffer): void {
    this.#x.md_free(b.ptr, b.length);
  }

  /** Copy a buffer out of the engine's memory. */
  read(b: EngineBuffer): Float32Array<ArrayBuffer> {
    return new Float32Array(this.#x.memory.buffer, b.ptr, b.length).slice();
  }

  /** Add one piece of `source` into `out`, where `out` starts at timeline sample `outStart`. */
  addPiece(out: EngineBuffer, outStart: number, source: EngineBuffer, p: PieceArgs): void {
    for (const [n, v] of [["outStart", outStart], ["sourceStart", p.sourceStart], ["start", p.start], ["length", p.length], ["fadeIn", p.fadeIn], ["fadeOut", p.fadeOut]] as const) {
      if (!Number.isSafeInteger(v)) throw new RangeError(`${n} must be a whole number of samples, got ${v}.`);
    }
    this.#x.md_add_piece(out.ptr, out.length, outStart, source.ptr, source.length, p.sourceStart, p.start, p.length, p.gain, p.fadeIn, p.fadeOut, p.rootFadeIn ? 1 : 0);
  }

  /** Add a channel's left and right into the mix with its gain and pan. */
  /** Add the metronome click to a stereo mix (p. 24): accented on a bar. `at` is where the
   *  burst starts relative to the buffers, a whole number of samples, and may be negative. */
  addClick(l: EngineBuffer, r: EngineBuffer, at: number, accent: boolean, rate: number): void {
    if (!Number.isSafeInteger(at)) throw new RangeError("A click starts on a whole sample.");
    this.#x.md_add_click(l.ptr, r.ptr, Math.min(l.length, r.length), at, accent ? 1 : 0, rate);
  }

  addChannel(mixL: EngineBuffer, mixR: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, pan: number, stereo: boolean): void {
    const n = Math.min(mixL.length, mixR.length, l.length, r.length);
    this.#x.md_add_channel(mixL.ptr, mixR.ptr, l.ptr, r.ptr, n, gain, pan, stereo ? 1 : 0);
  }

  /** Add a channel whose pan follows a lane (points: time, pan −1 to +1), sample by sample. */
  addChannelPanLane(mixL: EngineBuffer, mixR: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, from: number, points: readonly { readonly at: number; readonly db: number }[], stereo: boolean): void {
    if (points.length === 0) throw new RangeError("A pan lane needs at least one point.");
    const n = Math.min(mixL.length, mixR.length, l.length, r.length);
    const x = this.#x;
    const ptr = x.md_alloc_f64(points.length * 2);
    try {
      const v = new Float64Array(x.memory.buffer, ptr, points.length * 2);
      points.forEach((p, i) => {
        v[i * 2] = p.at;
        v[i * 2 + 1] = p.db;
      });
      x.md_add_channel_pan_lane(mixL.ptr, mixR.ptr, l.ptr, r.ptr, n, gain, from, ptr, points.length, stereo ? 1 : 0);
    } finally {
      x.md_free_f64(ptr, points.length * 2);
    }
  }

  chainNew(rate: number): ChainHandle {
    return this.#x.md_chain_new(rate) as ChainHandle;
  }

  chainFree(c: ChainHandle): void {
    this.#x.md_chain_free(c);
  }

  /** Keep the first `n` slots. */
  chainTruncate(c: ChainHandle, n: number): void {
    this.#x.md_chain_truncate(c, n);
  }

  /** Clear every filter and envelope, as at the start of a render. */
  chainReset(c: ChainHandle): void {
    this.#x.md_chain_reset(c);
  }

  /** Clear one slot's state (a different module now sits there). */
  /** Move a chain's slots into a new order: new slot `k` is old slot `order[k]`, or an empty one
   *  where that is −1. Each slot moves with its state and auto-gain, so a module that moves plays
   *  on without a gap. */
  chainReorder(c: ChainHandle, order: readonly number[]): void {
    const x = this.#x;
    const n = Math.max(1, order.length);
    const pp = x.md_alloc_f64(n);
    try {
      new Float64Array(x.memory.buffer, pp, n).set(order);
      if (x.md_chain_reorder(c, pp, order.length) !== 1) throw new RangeError("A chain's order holds slot numbers, or −1 for an empty slot.");
    } finally {
      x.md_free_f64(pp, n);
    }
  }

  chainResetSlot(c: ChainHandle, slot: number): void {
    this.#x.md_chain_reset_slot(c, slot);
  }

  chainUtility(c: ChainHandle, slot: number, db: number, bypass: boolean): void {
    this.#x.md_chain_set_utility(c, slot, db, bypass ? 1 : 0);
  }

  chainEq(c: ChainHandle, slot: number, bypass: boolean): void {
    this.#x.md_chain_set_eq(c, slot, bypass ? 1 : 0);
  }

  chainEqBand(c: ChainHandle, slot: number, band: number, count: number, kind: FilterKind, freq: number, q: number, gainDb: number, on: boolean): void {
    const k = FILTER_KINDS.indexOf(kind);
    if (k < 0) throw new RangeError(`"${kind}" is not a filter kind.`);
    this.#x.md_chain_set_eq_band(c, slot, band, count, k, freq, q, gainDb, on ? 1 : 0);
  }

  /** Where an EQ band acts and whether it moves (design chat p. 109), with what it takes after
   *  the Graph EQ artifact: a cut's slope and the artifact's dynamics (with a ratio). Stereo,
   *  static and one section at the band's Q when left out. */
  chainEqBandMore(c: ChainHandle, slot: number, band: number, place: "stereo" | "mid" | "side" | "left" | "right" = "stereo", dynamic: EqBandDynamic | null = null, slope?: 12 | 24 | 48): void {
    const pl = ["stereo", "mid", "side", "left", "right"].indexOf(place);
    this.#x.md_chain_set_eq_band_more(c, slot, band, pl < 0 ? 0 : pl, dynamic ? (dynamic.dir === "louder" ? 1 : 2) : 0, dynamic?.thresholdDb ?? -30, dynamic?.rangeDb ?? 0);
    this.#x.md_chain_set_eq_band_extra(c, slot, band, slope ?? 0, dynamic?.ratio ?? 0, dynamic?.kneeDb ?? 6, dynamic?.attackMs ?? 10, dynamic?.releaseMs ?? 120, dynamic?.detect === "rms" ? 1 : 0, dynamic?.listenHz ?? 0);
  }

  /** The level a dynamic EQ band's detector reads now, in dB. */
  chainEqLevel(c: ChainHandle, slot: number, band: number): number {
    return this.#x.md_chain_eq_level(c, slot, band);
  }

  /** The level the Graph EQ artifact's detector reads for one band over a whole signal (mono, or
   *  stereo with `r`), once per block of 32 samples at 48 kHz, in dB: its automatic threshold is
   *  the 75th percentile. */
  eqBandLevels(l: Float32Array, r: Float32Array | null, rate: number, band: { readonly place?: "stereo" | "mid" | "side" | "left" | "right"; readonly kind: FilterKind; readonly freq: number; readonly q: number; readonly dynamic?: EqBandDynamic | null }): Float32Array {
    const k = FILTER_KINDS.indexOf(band.kind);
    if (k < 0) throw new RangeError(`"${band.kind}" is not a filter kind.`);
    const n = r ? Math.min(l.length, r.length) : l.length;
    const lb = this.load(l.subarray(0, n));
    const rb = r ? this.load(r.subarray(0, n)) : null;
    const blk = Math.max(1, Math.round((rate * 2) / 3_000));
    const out = this.alloc(Math.floor(n / blk) + 1);
    try {
      const d = band.dynamic;
      const pl = ["stereo", "mid", "side", "left", "right"].indexOf(band.place ?? "stereo");
      const got = this.#x.md_eq_band_levels(lb.ptr, rb ? rb.ptr : 0, n, rate, pl < 0 ? 0 : pl, k, band.freq, band.q, d?.listenHz ?? 0, d?.attackMs ?? 10, d?.releaseMs ?? 120, d?.detect === "rms" ? 1 : 0, out.ptr, out.length);
      return this.read(out).slice(0, got);
    } finally {
      this.free(lb);
      if (rb) this.free(rb);
      this.free(out);
    }
  }

  /** The Graph EQ artifact's stereo readouts per window of 500 ms every 250 ms (`hop` samples):
   *  the correlation of Left and Right, the same below 150 Hz, and the Side's share of the power.
   *  A mono signal (`r` null) reads +1, +1 and 0. */
  corrSeries(l: Float32Array, r: Float32Array | null, rate: number): { rho: Float32Array; low: Float32Array; side: Float32Array; hop: number } {
    const n = r ? Math.min(l.length, r.length) : l.length;
    const hop = Math.max(1, Math.round(rate / 4));
    const cap = (n >= 2 * hop ? Math.floor((n - 2 * hop) / hop) + 1 : 1) + 1;
    const lb = this.load(l.subarray(0, n));
    const rb = r ? this.load(r.subarray(0, n)) : null;
    const out = this.alloc(3 * cap);
    try {
      const got = this.#x.md_corr_series(lb.ptr, rb ? rb.ptr : 0, n, rate, out.ptr, cap);
      const all = this.read(out);
      return { rho: all.slice(0, got), low: all.slice(cap, cap + got), side: all.slice(2 * cap, 2 * cap + got), hop };
    } finally {
      this.free(lb);
      if (rb) this.free(rb);
      this.free(out);
    }
  }

  /** `eqBandLevels` over two engine buffers (or one), read in place: for a whole song, where a
   *  copy out of the engine and back would double the memory. */
  eqBandLevelsOf(l: EngineBuffer, r: EngineBuffer | null, rate: number, band: { readonly place?: "stereo" | "mid" | "side" | "left" | "right"; readonly kind: FilterKind; readonly freq: number; readonly q: number; readonly dynamic?: EqBandDynamic | null }): Float32Array {
    const k = FILTER_KINDS.indexOf(band.kind);
    if (k < 0) throw new RangeError(`"${band.kind}" is not a filter kind.`);
    const n = r ? Math.min(l.length, r.length) : l.length;
    const blk = Math.max(1, Math.round((rate * 2) / 3_000));
    const out = this.alloc(Math.floor(n / blk) + 1);
    try {
      const d = band.dynamic;
      const pl = ["stereo", "mid", "side", "left", "right"].indexOf(band.place ?? "stereo");
      const got = this.#x.md_eq_band_levels(l.ptr, r ? r.ptr : 0, n, rate, pl < 0 ? 0 : pl, k, band.freq, band.q, d?.listenHz ?? 0, d?.attackMs ?? 10, d?.releaseMs ?? 120, d?.detect === "rms" ? 1 : 0, out.ptr, out.length);
      return this.read(out).slice(0, got);
    } finally {
      this.free(out);
    }
  }

  /** `corrSeries` over engine buffers, read in place. */
  corrSeriesOf(l: EngineBuffer, r: EngineBuffer | null, rate: number): { rho: Float32Array; low: Float32Array; side: Float32Array; hop: number } {
    const n = r ? Math.min(l.length, r.length) : l.length;
    const hop = Math.max(1, Math.round(rate / 4));
    const cap = (n >= 2 * hop ? Math.floor((n - 2 * hop) / hop) + 1 : 1) + 1;
    const out = this.alloc(3 * cap);
    try {
      const got = this.#x.md_corr_series(l.ptr, r ? r.ptr : 0, n, rate, out.ptr, cap);
      const all = this.read(out);
      return { rho: all.slice(0, got), low: all.slice(cap, cap + got), side: all.slice(2 * cap, 2 * cap + got), hop };
    } finally {
      this.free(out);
    }
  }

  /** The Graph EQ artifact's analyser for the EQ's window: `cols` frames of its 16384-sample
   *  window (rescaled to the rate), read as a loop, as `rows` rows from `fmin` to `fmax` of the Mid
   *  (L + R) / 2 and the Side (L − R) / 2, each byte −120..0 dB as 0..255, row by row. Without `r`
   *  the Side is silence. Display only. */
  eqPlanes(l: EngineBuffer, r: EngineBuffer | null, rate: number, cols: number, rows: number, fmin: number, fmax: number): { mid: Uint8Array<ArrayBuffer>; side: Uint8Array<ArrayBuffer> } {
    const x = this.#x;
    const len = cols * rows;
    const n = r ? Math.min(l.length, r.length) : l.length;
    const pm = x.md_alloc_bytes(len);
    const ps = x.md_alloc_bytes(len);
    try {
      if (!x.md_eq_planes(l.ptr, r ? r.ptr : 0, n, rate, cols, rows, fmin, fmax, pm, ps)) throw new RangeError("The analyser needs audio and a size.");
      return { mid: new Uint8Array(x.memory.buffer, pm, len).slice(), side: new Uint8Array(x.memory.buffer, ps, len).slice() };
    } finally {
      x.md_free_bytes(pm, len);
      x.md_free_bytes(ps, len);
    }
  }

  /** How far a dynamic EQ band has moved now, in dB. */
  chainEqMoved(c: ChainHandle, slot: number, band: number): number {
    return this.#x.md_chain_eq_moved(c, slot, band);
  }

  /** Samples Chorus adds after its input at these settings (feedback rings on). */
  chorusTail(rate: number, p: Pick<ChorusParams, "power" | "sweep">): number {
    return this.#x.md_chorus_tail(rate, p.power[2] ? p.sweep.feedback : 0, p.sweep.delayMs, p.sweep.depthMs);
  }

  /** Chorus (pp. 61–63) over one or two channels starting at timeline sample `t0`. The outputs
   *  are stereo and `chorusTail` longer than the input. `beats` is the tempo map's beat at every
   *  `CHORUS_BEAT_HOP` samples from `t0` (empty when the Chorus runs free). */
  chorusRender(input: readonly EngineBuffer[], rate: number, t0: number, p: ChorusParams, beats: readonly number[], out: readonly [EngineBuffer, EngineBuffer]): ChorusStats {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const pp = x.md_alloc_f64(33);
    const nb = Math.max(1, beats.length);
    const bp = x.md_alloc_f64(nb);
    const rp = x.md_alloc_f64(5);
    try {
      const d = p.doubler, c = p.choir, s = p.sweep, k = p.leslie;
      new Float64Array(x.memory.buffer, pp, 33).set([
        ...p.power.map((b) => (b ? 1 : 0)), p.blendX, p.blendY, p.mix,
        d.delayMs, d.wow, d.wowRate, d.flutter, d.age, d.pan, d.seed,
        c.voices, c.detune, c.scatterMs, c.vib, c.vibRate, c.width, c.seed,
        s.rateHz, s.syncBeats, s.depthMs, s.delayMs, s.voices, s.stereo, s.character, s.feedback,
        ["stop", "slow", "fast"].indexOf(k.speed), k.balance, k.drive, k.crossoverHz,
      ]);
      new Float64Array(x.memory.buffer, bp, nb).set(beats.length ? beats : [0]);
      const ok = x.md_chorus_render(l.ptr, r ? r.ptr : 0, l.length, rate, t0, pp, bp, beats.length, out[0].ptr, out[1].ptr, rp);
      if (ok === -2) throw new RangeError("Chorus takes clips up to ten minutes at 48 kHz.");
      if (ok !== 1) throw new RangeError("Chorus's settings are out of range.");
      const v = new Float64Array(x.memory.buffer, rp, 5);
      return { kind: "chorus", meanMs: [v[0]!, v[1]!, v[2]!, v[3]!], wetDb: v[4]! };
    } finally {
      x.md_free_f64(pp, 33);
      x.md_free_f64(bp, nb);
      x.md_free_f64(rp, 5);
    }
  }

  /** The Chorus after the Quad Chorus artifact, packed for the boundary. Call `done` after. */
  #chorusQuadArgs(p: ChorusQuadParams): { pp: number; sp: number; sn: number; done: () => void } {
    const x = this.#x;
    const four = <T>(a: readonly T[], what: string): readonly T[] => {
      if (a.length !== 4) throw new RangeError(`${what} has one for each of the four modules.`);
      return a;
    };
    if (p.freq.length !== CHORUS_Q_NODES || p.lanes.length !== 4 || p.les.mics.length !== 2) throw new RangeError("Chorus's territory has six nodes, four lanes and two microphones.");
    const bit = (b: boolean) => (b ? 1 : 0);
    const d = p.dbl, c = p.cho, s = p.chr, l = p.les, n = p.neg;
    const values = [
      ...four(p.pow, "Power").map(bit), ...four(p.mute, "Mute").map(bit), ...four(p.solo, "Solo").map(bit), ...four(p.feed, "Feed").map(bit),
      ...four(p.trim, "Trim"), p.bal.x, p.bal.y,
      ...p.freq.flatMap((f) => four(f, "A territory node")),
      bit(n.centre), bit(n.separate), n.monoSafe, n.hp, n.lp, n.width, n.mix,
      bit(d.mode === "natural"), d.delay, d.wow, d.rate, d.flutter, d.age, d.scatter, d.slew, d.pan, d.seed,
      c.voices, c.detune, c.scatter, c.vib, c.vibRate, c.formant, c.width, c.air, c.seed,
      s.rate, s.syncBeats, s.depth, s.delay, s.voices, s.stereo, s.colour, s.feedback,
      l.inertia, l.balance, l.drive, l.xover, l.mics[0]!.x, l.mics[0]!.y, l.mics[1]!.x, l.mics[1]!.y,
      p.spanFrom, p.spanLen,
    ];
    if (values.length !== CHORUS_Q_PARAMS) throw new RangeError("Chorus's settings did not pack.");
    const shape = [l.segs.length, ...l.segs.flatMap((g) => [g.u, g.v]), ...p.lanes.flatMap((ln) => [ln.length, ...ln.flatMap((nd) => [nd.u, nd.db])])];
    const pp = x.md_alloc_f64(CHORUS_Q_PARAMS);
    const sn = shape.length;
    const sp = x.md_alloc_f64(sn);
    new Float64Array(x.memory.buffer, pp, CHORUS_Q_PARAMS).set(values);
    new Float64Array(x.memory.buffer, sp, sn).set(shape);
    return { pp, sp, sn, done: () => {
      x.md_free_f64(pp, CHORUS_Q_PARAMS);
      x.md_free_f64(sp, sn);
    } };
  }

  /** Samples the Chorus after the Quad Chorus artifact adds after its input: the longest reach of
   *  its modules, the territory's spread and the low cut's ring. */
  chorusQuadTail(rate: number, p: ChorusQuadParams): number {
    const a = this.#chorusQuadArgs(p);
    try {
      const n = this.#x.md_chorus_quad_tail(rate, a.pp, a.sp, a.sn);
      if (n === 0) throw new RangeError("Chorus's settings are out of range.");
      return n;
    } finally {
      a.done();
    }
  }

  /** Entries of a Chorus trace over `n` samples at `perSecond` (200 for the Doubler, 50 for the
   *  Choir, 100 for the Leslie). */
  chorusQuadTraceLen(n: number, rate: number, perSecond: number): number {
    return this.#x.md_chorus_quad_trace_len(n, rate, perSecond);
  }

  /** What the window draws from the settings alone: Separate's offsets (ms), how much each pair
   *  of modules' delays overlap (0 to 1), and the Chorus module's voices as the render sweeps
   *  them. */
  chorusQuadNegotiate(p: ChorusQuadParams): ChorusQuadNegotiation {
    const x = this.#x;
    const a = this.#chorusQuadArgs(p);
    const op = x.md_alloc_f64(CHORUS_Q_NEGOTIATE);
    try {
      if (x.md_chorus_quad_negotiate(a.pp, a.sp, a.sn, op) !== 1) throw new RangeError("Chorus's settings are out of range.");
      const v = Array.from(new Float64Array(x.memory.buffer, op, CHORUS_Q_NEGOTIATE));
      const voices = Math.min(4, Math.max(1, Math.round(p.chr.voices)));
      return {
        sepMs: v.slice(0, 4),
        overlap: [v.slice(4, 8), v.slice(8, 12), v.slice(12, 16), v.slice(16, 20)],
        sweep: Array.from({ length: voices }, (_, k) => ({ f: v[20 + 3 * k]!, ph: v[21 + 3 * k]!, centreMs: v[22 + 3 * k]! })),
      };
    } finally {
      a.done();
      x.md_free_f64(op, CHORUS_Q_NEGOTIATE);
    }
  }

  /** The Chorus after the owner's Quad Chorus artifact over one or two channels starting at
   *  timeline sample `t0`: its four modules on the clip's mono sum, negotiated and mixed with the
   *  dry. `out` is stereo and `chorusQuadTail` longer than the input; `wet` (when given, as long)
   *  receives what the Chorus adds. `beats`: the tempo map's beat at every `CHORUS_BEAT_HOP`
   *  samples from `t0`, needed when the Chorus module is synced. */
  chorusQuadRender(input: readonly EngineBuffer[], rate: number, t0: number, p: ChorusQuadParams, beats: readonly number[], out: readonly [EngineBuffer, EngineBuffer], wet?: readonly [EngineBuffer, EngineBuffer]): ChorusQuadStats {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const n = l.length;
    if (r && r.length !== n) throw new RangeError("Chorus's two input channels are as long as each other.");
    const total = out[0].length;
    if (out[1].length !== total || (wet && (wet[0].length !== total || wet[1].length !== total))) throw new RangeError("Chorus's outputs are all as long as the clip and its tail.");
    const voices = Math.min(CHORUS_Q_MAX_VOICES, Math.max(2, p.cho.voices));
    const l2 = x.md_chorus_quad_trace_len(n, rate, 200);
    const l5 = x.md_chorus_quad_trace_len(n, rate, 50);
    const l1 = x.md_chorus_quad_trace_len(n, rate, 100);
    const nt = 5 * CHORUS_Q_COLS + 2 * l2 + voices * l5 + 4 * l1;
    const a = this.#chorusQuadArgs(p);
    const nb = Math.max(1, beats.length);
    const bp = x.md_alloc_f64(nb);
    const rp = x.md_alloc_f64(CHORUS_Q_REPORT);
    const tp = x.md_alloc(nt);
    try {
      new Float64Array(x.memory.buffer, bp, nb).set(beats.length ? beats : [0]);
      const ok = x.md_chorus_quad_render(l.ptr, r ? r.ptr : 0, n, rate, t0, a.pp, a.sp, a.sn, bp, beats.length, out[0].ptr, out[1].ptr, wet ? wet[0].ptr : 0, wet ? wet[1].ptr : 0, total, rp, tp, nt);
      if (ok === -2) throw new RangeError("Chorus takes clips up to five minutes at 48 kHz.");
      if (ok !== 1) throw new RangeError("Chorus's settings are out of range.");
      const v = new Float64Array(x.memory.buffer, rp, CHORUS_Q_REPORT);
      const t = new Float32Array(x.memory.buffer, tp, nt);
      let at = 0;
      const take = (k: number) => {
        const out = t.slice(at, at + k);
        at += k;
        return out;
      };
      const band = (o: number) => ({ low: v[o]!, mid: v[o + 1]!, high: v[o + 2]!, total: v[o + 3]! });
      const peaksIn = take(CHORUS_Q_COLS);
      const peaks = [take(CHORUS_Q_COLS), take(CHORUS_Q_COLS), take(CHORUS_Q_COLS), take(CHORUS_Q_COLS)] as const;
      const dly = take(l2);
      const pit = take(l2);
      const cents = Array.from({ length: voices }, () => take(l5));
      return {
        kind: "chorus-quad",
        meanMs: [v[0]!, v[1]!, v[2]!, v[3]!],
        sepMs: [v[4]!, v[5]!, v[6]!, v[7]!],
        wetDb: v[8]!,
        mono: band(9),
        monoPre: band(13),
        voices: Array.from({ length: voices }, (_, k) => ({ pan: v[17 + 5 * k]!, level: v[18 + 5 * k]!, bin: v[19 + 5 * k]!, rank: v[20 + 5 * k]!, baseMs: v[21 + 5 * k]! })),
        peaksIn, peaks, dly, pit, cents,
        angH: take(l1), angD: take(l1), rpsH: take(l1), rpsD: take(l1),
      };
    } finally {
      a.done();
      x.md_free_f64(bp, nb);
      x.md_free_f64(rp, CHORUS_Q_REPORT);
      x.md_free(tp, nt);
    }
  }

  /** Saturation in `slot`: a new quality builds a new one, any other change glides over 10 ms. */
  chainSat(c: ChainHandle, slot: number, bypass: boolean, p: SatParams): void {
    const x = this.#x;
    const pp = x.md_alloc_f64(9);
    try {
      new Float64Array(x.memory.buffer, pp, 9).set(satValues(p));
      if (x.md_chain_set_sat(c, slot, bypass ? 1 : 0, pp) !== 1) throw new RangeError("Saturation's settings are out of range.");
    } finally {
      x.md_free_f64(pp, 9);
    }
  }

  /** Samples the chain's output is late by. */
  chainLatency(c: ChainHandle): number {
    return this.#x.md_chain_latency(c);
  }

  /** Samples Saturation is late by at a quality. */
  satLatency(quality: SatParams["quality"]): number {
    return this.#x.md_sat_latency(SAT_QUALITY.indexOf(quality));
  }

  /** What Saturation's settings resolve to, for its window: distortion, auto-gain, the even
   *  share, harmonics 1 to 16 of the −12 dBFS reference sine, and `points` of the static curve
   *  over inputs from −1 to 1. */
  satView(p: SatParams, rate: number, points: number): SatView {
    const x = this.#x;
    const pp = x.md_alloc_f64(9);
    const op = x.md_alloc_f64(22 + points);
    try {
      new Float64Array(x.memory.buffer, pp, 9).set(satValues(p));
      if (x.md_sat_view(pp, rate, points, op) !== 1) throw new RangeError("Saturation's settings are out of range.");
      const v = new Float64Array(x.memory.buffer, op, 22 + points);
      return { drive: v[0]!, offset: v[1]!, comp: v[3]!, thd: v[4]!, even: v[5]!, harmonics: Array.from(v.subarray(6, 22)), curve: Array.from(v.subarray(22)) };
    } finally {
      x.md_free_f64(pp, 9);
      x.md_free_f64(op, 22 + points);
    }
  }

  chainComp(c: ChainHandle, slot: number, bypass: boolean, attackMs: number, releaseMs: number, outDb: number, windowMs: number, detector: "loudness" | "rms" | "peak" = "loudness"): void {
    if (this.#x.md_chain_set_comp_detector(c, slot, bypass ? 1 : 0, attackMs, releaseMs, outDb, windowMs, ["loudness", "rms", "peak"].indexOf(detector)) !== 1) throw new RangeError("The compressor reads loudness, RMS or peak.");
  }

  /** The Compressor after the owner's LUFS compressor and gate artifact in `slot`. `early` runs
   *  it on time without lookahead (a group bus, whose lateness is not made up); otherwise the
   *  chain is late by `loomLatency` more, whatever the lookahead. Every setting is taken in
   *  place: the lookahead and dry/wet glide over 10 ms; only switching `early` starts it over. */
  chainCompLoom(c: ChainHandle, slot: number, bypass: boolean, p: LoomParams, early: boolean): void {
    const x = this.#x;
    const pp = x.md_alloc_f64(16);
    try {
      new Float64Array(x.memory.buffer, pp, 16).set(loomValues(p));
      if (x.md_chain_set_comp_loom(c, slot, bypass ? 1 : 0, pp, early ? 1 : 0) !== 1) throw new RangeError("The compressor's settings are out of range.");
    } finally {
      x.md_free_f64(pp, 16);
    }
  }

  /** Samples the LUFS compressor is late by: the longest lookahead (100 ms) and two
   *  milliseconds, plus one sample, whatever the lookahead is set to (none when early). */
  loomLatency(rate: number, early = false): number {
    return this.#x.md_loom_latency(rate, early ? 1 : 0);
  }

  /** Each millisecond's energy and sample count of the compressor's input, for `loomView`. */
  loomEnergy(input: readonly EngineBuffer[], rate: number, detector: LoomParams["detector"]): LoomEnergy {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if (r && r.length !== l.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    const n = x.md_loom_bins(l.length, rate);
    const ep = x.md_alloc_f64(Math.max(1, n));
    const cp = x.md_alloc_f64(Math.max(1, n));
    try {
      if (x.md_loom_energy(l.ptr, r ? r.ptr : 0, l.length, rate, LOOM_DETECTORS.indexOf(detector), ep, cp) !== 1) throw new RangeError("The compressor reads loudness, RMS or peak.");
      return { detector, e: new Float64Array(x.memory.buffer, ep, n).slice(), c: new Float64Array(x.memory.buffer, cp, n).slice() };
    } finally {
      x.md_free_f64(ep, Math.max(1, n));
      x.md_free_f64(cp, Math.max(1, n));
    }
  }

  /** The artifact's render of the compressor's input at these settings, for its window: the
   *  levels in and out and the gain every millisecond, the waveform before and after, and the
   *  figures. `auto` matches the output's loudness to the input's within ±`matchMax` dB. */
  loomView(input: readonly EngineBuffer[], rate: number, p: LoomParams, energy: LoomEnergy, auto: boolean, matchMax: number): LoomView {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if (r && r.length !== l.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    const n = energy.e.length;
    const pp = x.md_alloc_f64(16);
    const ep = x.md_alloc_f64(Math.max(1, n));
    const cp = x.md_alloc_f64(Math.max(1, n));
    const op = x.md_alloc(7 * n + 1);
    const sp = x.md_alloc_f64(8);
    try {
      new Float64Array(x.memory.buffer, pp, 16).set(loomValues(p));
      new Float64Array(x.memory.buffer, ep, n).set(energy.e);
      new Float64Array(x.memory.buffer, cp, n).set(energy.c);
      if (energy.detector !== p.detector) throw new RangeError("The energies were measured for another detector.");
      if (x.md_loom_view(l.ptr, r ? r.ptr : 0, l.length, rate, pp, ep, cp, n, auto ? 1 : 0, matchMax, op, sp) !== 1) throw new RangeError("The compressor's settings are out of range.");
      const o = new Float32Array(x.memory.buffer, op, 7 * n + 1);
      const st = new Float64Array(x.memory.buffer, sp, 8);
      const part = (at: number, len: number) => o.slice(at, at + len);
      return {
        level: part(0, n), levelOut: part(n, n), gain: part(2 * n, n + 1),
        inLo: part(3 * n + 1, n), inHi: part(4 * n + 1, n), outLo: part(5 * n + 1, n), outHi: part(6 * n + 1, n),
        mean: st[0]!, deviation: st[1]!, meanOut: st[2]!, deviationOut: st[3]!, matchDb: st[4]!, reductionDb: st[5]!, peakDb: st[6]!, gainMax: st[7]!,
      };
    } finally {
      x.md_free_f64(pp, 16);
      x.md_free_f64(ep, Math.max(1, n));
      x.md_free_f64(cp, Math.max(1, n));
      x.md_free(op, 7 * n + 1);
      x.md_free_f64(sp, 8);
    }
  }

  /** Smart-rider's Leveler over a whole signal (owner's loudness leveler artifact, 2026-12-10). */
  leveler(input: readonly EngineBuffer[], rate: number, p: LevelerParams): LevelerView {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if (r && r.length !== l.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    const n = x.md_loom_bins(l.length, rate);
    const pp = x.md_alloc_f64(5);
    const op = x.md_alloc(7 * n + 1);
    const sp = x.md_alloc_f64(9);
    try {
      new Float64Array(x.memory.buffer, pp, 5).set([p.deviation, p.spacingMs, p.tension, p.lookaheadMs, p.windowMs]);
      if (x.md_leveler(l.ptr, r ? r.ptr : 0, l.length, rate, pp, n, op, sp) !== 1) throw new RangeError("The Leveler's settings are out of range.");
      const o = new Float32Array(x.memory.buffer, op, 7 * n + 1);
      const st = new Float64Array(x.memory.buffer, sp, 9);
      const part = (at: number, len: number) => o.slice(at, at + len);
      return {
        level: part(0, n), levelOut: part(n, n), gain: part(2 * n, n + 1),
        inLo: part(3 * n + 1, n), inHi: part(4 * n + 1, n), outLo: part(5 * n + 1, n), outHi: part(6 * n + 1, n),
        mean: st[0]!, deviation: st[1]!, meanOut: st[2]!, deviationOut: st[3]!, ratio: st[4]!, gainMin: st[5]!, gainMax: st[6]!,
        peakDb: st[7]!,
        passes: st[8]!,
      };
    } finally {
      x.md_free_f64(pp, 5);
      x.md_free(op, 7 * n + 1);
      x.md_free_f64(sp, 9);
    }
  }

  /** What a ride does to a channel, for Smart-rider's window: `input` before the ride and
   *  `ridden` with it (as the mix applies it), measured with a loudness window of `windowMs`. */
  rideView(input: readonly EngineBuffer[], ridden: readonly EngineBuffer[], rate: number, windowMs: number): RideMeasure {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const ol = ridden[0]!;
    const or = ridden[1] ?? null;
    if ([r, ol, or].some((b) => b && b.length !== l.length) || (r === null) !== (or === null)) throw new RangeError("The channel before and after the ride must have the same channels and length.");
    const n = x.md_loom_bins(l.length, rate);
    const op = x.md_alloc(Math.max(1, 6 * n));
    const sp = x.md_alloc_f64(6);
    try {
      if (x.md_ride_view(l.ptr, r ? r.ptr : 0, ol.ptr, or ? or.ptr : 0, l.length, rate, windowMs, n, op, sp) !== 1) throw new RangeError("The ride could not be measured.");
      const o = new Float32Array(x.memory.buffer, op, 6 * n);
      const st = new Float64Array(x.memory.buffer, sp, 6);
      const part = (i: number) => o.slice(i * n, (i + 1) * n);
      return { level: part(0), levelOut: part(1), inLo: part(2), inHi: part(3), outLo: part(4), outHi: part(5), mean: st[0]!, deviation: st[1]!, meanOut: st[2]!, deviationOut: st[3]!, ratio: st[4]!, peakDb: st[5]! };
    } finally {
      x.md_free(op, Math.max(1, 6 * n));
      x.md_free_f64(sp, 6);
    }
  }

  chainCompNode(c: ChainHandle, slot: number, k: number, count: number, inDb: number, outDb: number): void {
    this.#x.md_chain_set_comp_node(c, slot, k, count, inDb, outDb);
  }

  /** The compressor's last gain change in dB, for the strip's display. */
  chainCompGain(c: ChainHandle, slot: number): number {
    return this.#x.md_chain_comp_gain(c, slot);
  }

  /** Auto-gain after a slot (owner's notes, 2026-12-10): the module's output held as loud as its
   *  input, measured in momentary loudness blocks and matched as one gain over everything heard
   *  since its settings last changed. Off, the slot's output is not touched. */
  chainAutoGain(c: ChainHandle, slot: number, on: boolean): void {
    this.#x.md_chain_set_auto_gain(c, slot, on ? 1 : 0);
  }

  /** The module in a slot has new settings: its auto-gain matches again from here. */
  chainAutoGainRestart(c: ChainHandle, slot: number): void {
    this.#x.md_chain_restart_auto_gain(c, slot);
  }

  /** The gain for a slot's setting, in dB: the measured value (`fixed`), used as it is, or a
   *  starting point for the stand-in until it is measured. */
  chainAutoGainValue(c: ChainHandle, slot: number, db: number, fixed: boolean): void {
    this.#x.md_chain_set_auto_gain_value(c, slot, db, fixed ? 1 : 0);
  }

  /** What a slot's auto-gain measured since the chain's last reset, in dB: the one gain that
   *  holds the module's output as loud as its input over all of it (NaN when off or silent). */
  chainAutoGainMeasured(c: ChainHandle, slot: number): number {
    return this.#x.md_chain_auto_gain_measured(c, slot);
  }

  /** The gain auto-gain applies after a slot now, in dB (0 when off), for the module's window. */
  chainAutoGainDb(c: ChainHandle, slot: number): number {
    return this.#x.md_chain_auto_gain_db(c, slot);
  }

  /** Run the chain in place over `l`, and `r` when the channel is stereo. */
  chainProcess(c: ChainHandle, l: EngineBuffer, r: EngineBuffer | null): void {
    if (r && r.length !== l.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    this.#x.md_chain_process(c, l.ptr, r ? r.ptr : 0, l.length);
  }

  /** dB to a gain multiplier, in the engine's maths; −80 dB and below is off. */
  dbToGain(db: number): number {
    return this.#x.md_db_to_gain(db);
  }

  /** Apply a fader lane (points of time in samples and dB) to a block starting at `from`. */
  gainLane(l: EngineBuffer, r: EngineBuffer | null, from: number, points: readonly { readonly at: number; readonly db: number }[]): void {
    if (points.length === 0 || l.length === 0) return;
    if (r && r.length !== l.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    // Only the points this block reads: the one before its first sample, through the first at or
    // after its last (a Leveler's ride has one every millisecond of the song).
    const firstAtOrAfter = (t: number) => {
      let a = 0;
      let b = points.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (points[m]!.at < t) a = m + 1;
        else b = m;
      }
      return a;
    };
    const lo = Math.max(0, firstAtOrAfter(from) - 1);
    const hi = Math.min(points.length - 1, firstAtOrAfter(from + l.length - 1));
    const count = hi - lo + 1;
    const x = this.#x;
    const ptr = x.md_alloc_f64(count * 2);
    try {
      const v = new Float64Array(x.memory.buffer, ptr, count * 2);
      for (let i = 0; i < count; i++) {
        const p = points[lo + i]!;
        v[i * 2] = p.at;
        v[i * 2 + 1] = p.db;
      }
      x.md_gain_lane(l.ptr, r ? r.ptr : 0, l.length, from, ptr, count);
    } finally {
      x.md_free_f64(ptr, count * 2);
    }
  }

  /** Interleaved little-endian PCM (16 or 24 bit) with seeded TPDF dither; one channel when `r`
   *  is null. */
  pcm(l: EngineBuffer, r: EngineBuffer | null, bits: 16 | 24, seed: number): Uint8Array<ArrayBuffer> {
    if (r && l.length !== r.length) throw new RangeError(`Left and right must be the same length, got ${l.length} and ${r.length}.`);
    const x = this.#x;
    const len = l.length * (r ? 2 : 1) * (bits / 8);
    const ptr = x.md_alloc_bytes(len);
    try {
      if (x.md_pcm(l.ptr, r?.ptr ?? 0, l.length, bits, BigInt(seed), ptr, len) !== 0) throw new RangeError("The engine could not write that PCM.");
      return new Uint8Array(x.memory.buffer, ptr, len).slice();
    } finally {
      x.md_free_bytes(ptr, len);
    }
  }

  /** Gated integrated loudness of a stereo range in LUFS (−200 when silent or shorter than 400 ms). */
  /** Solve a channel's send compensation (pp. 69–71) from its dry contribution and its sends'
   *  return, all four as long. */
  sendCompSolve(dl: EngineBuffer, dr: EngineBuffer, rl: EngineBuffer, rr: EngineBuffer, rate: number, mode: "off" | "tone" | "level", strength: number): SendSolve {
    const x = this.#x;
    const n = Math.min(dl.length, dr.length, rl.length, rr.length);
    const out = x.md_alloc_f64(7);
    try {
      if (!x.md_send_comp_solve(dl.ptr, dr.ptr, rl.ptr, rr.ptr, n, rate, mode === "tone" ? 1 : mode === "level" ? 2 : 0, strength, out)) throw new RangeError("The compensation could not be solved at that rate.");
      const v = new Float64Array(x.memory.buffer, out, 7);
      return { gainsDb: [v[0]!, v[1]!, v[2]!], offsetDb: v[3]!, residualLu: v[4]!, toneResidualDb: v[5]!, limited: v[6] === 1 };
    } finally {
      x.md_free_f64(out, 7);
    }
  }

  /** The compensation EQ layer's response in dB at a frequency. */
  sendCompLayerDb(gainsDb: readonly [number, number, number], freq: number, rate: number): number {
    return this.#x.md_send_comp_layer_db(gainsDb[0], gainsDb[1], gainsDb[2], freq, rate);
  }

  /** With `r` null (or the same buffer as `l`) one channel is measured. */
  integratedLoudness(l: EngineBuffer, r: EngineBuffer | null, rate: number): number {
    if (!r || r === l) return this.#x.md_integrated_loudness(l.ptr, 0, l.length, rate);
    return this.#x.md_integrated_loudness(l.ptr, r.ptr, l.length < r.length ? l.length : r.length, rate);
  }

  /** ΣE: the K-weighted power of a whole signal, channel powers summed (`r` null for one
   *  channel). Auto-gain holds a result as loud as its input by sqrt(ΣE_in / ΣE_out), as the
   *  owner's LUFS compressor artifact does. */
  kEnergy(l: EngineBuffer, r: EngineBuffer | null, rate: number): number {
    if (!r || r === l) return this.#x.md_k_energy(l.ptr, 0, l.length, rate);
    return this.#x.md_k_energy(l.ptr, r.ptr, l.length < r.length ? l.length : r.length, rate);
  }

  /** The gain that holds a result as loud as its source, from their ΣE: sqrt(ΣE_in / ΣE_out),
   *  within ±24 dB, unity when either is silent. */
  matchGain(eIn: number, eOut: number): number {
    return this.#x.md_match_gain(eIn, eOut);
  }

  /** The Maximizer over a whole stereo mix, in place (pp. 75–76). */
  maximizerRender(l: EngineBuffer, r: EngineBuffer, rate: number, p: MaximizerArgs): MaximizerReport {
    const x = this.#x;
    if (l.length !== r.length) throw new RangeError("Both sides of the mix must be the same length.");
    const params = x.md_alloc_f64(15);
    const out = x.md_alloc_f64(7);
    try {
      const v = new Float64Array(x.memory.buffer, params, 15);
      v.set([p.liftOn ? 1 : 0, p.liftDb, p.liftAtDb, p.floorDb, p.squeezeOn ? 1 : 0, p.squeezeDb, p.squeezeAtDb, p.ratio, p.limitOn ? 1 : 0, p.pushDb, p.ceilingDb, p.softness, p.lookaheadMs, p.timing === "tight" ? 0 : p.timing === "slow" ? 2 : 1, 0]);
      const ok = x.md_maximizer_render(l.ptr, r.ptr, l.length, rate, params, out);
      if (ok === 2) throw new RangeError("The song is longer than the Maximizer takes (30 minutes), so the master plays without it.");
      if (ok !== 1) throw new RangeError("The Maximizer's settings are out of range.");
      const o = new Float64Array(x.memory.buffer, out, 7);
      return { inLufs: o[0]!, outLufs: o[1]!, inTp: o[2]!, outTp: o[3]!, limitMaxDb: o[4]!, limitAvgDb: o[5]!, passes: o[6]! };
    } finally {
      x.md_free_f64(params, 15);
      x.md_free_f64(out, 7);
    }
  }

  /** The Maximizer after the owner's Maximizer artifact over a whole mix, in place: in mono only
   *  `l` is read and both sides receive the result. */
  maxRender(l: EngineBuffer, r: EngineBuffer, rate: number, p: MaxArgs): MaxReport {
    const x = this.#x;
    if (l.length !== r.length) throw new RangeError("Both sides of the mix must be the same length.");
    const looped = p.looped ? 1 : 0;
    const dims = x.md_alloc_f64(2);
    let frames = 0;
    let segs = 0;
    try {
      if (x.md_max_dims(l.length, rate, looped, dims) !== 1) throw new RangeError("The Maximizer cannot work at this sample rate.");
      const d = new Float64Array(x.memory.buffer, dims, 2);
      frames = d[0]!;
      segs = d[1]!;
    } finally {
      x.md_free_f64(dims, 2);
    }
    const cells = 5 * frames + 4 * segs;
    const params = x.md_alloc_f64(14);
    const curves = x.md_alloc(cells || 1);
    const out = x.md_alloc_f64(16 + segs);
    try {
      const L = p.lift;
      const S = p.squeeze;
      const M = p.limit;
      new Float64Array(x.memory.buffer, params, 14).set([["tight", "natural", "slow"].indexOf(p.feel), L.on ? 1 : 0, L.amt, L.thr, L.floor, S.on ? 1 : 0, S.amt, S.thr, M.on ? 1 : 0, M.mode === "target" ? 1 : 0, M.push, M.target, M.ceil, M.soft]);
      const ok = x.md_max_render(l.ptr, r.ptr, l.length, rate, p.mono ? 1 : 0, looped, params, frames, segs, curves, out);
      if (ok === 2) throw new RangeError("The song is longer than the Maximizer takes (30 minutes), so the master plays without it.");
      if (ok === -3) throw new RangeError("The Maximizer needs more memory than there is for a song this long, so the master plays without it.");
      if (ok === -4) throw new RangeError("The mix going into the Maximizer holds samples that are not numbers, so the master plays without it.");
      if (ok !== 1) throw new RangeError("The Maximizer's settings are out of range.");
      const o = new Float64Array(x.memory.buffer, out, 16 + segs);
      const c = new Float32Array(x.memory.buffer, curves, cells);
      const part = (at: number, len: number) => c.slice(at, at + len);
      const s0 = 5 * frames;
      return {
        loudness: true,
        push: o[0]!,
        reached: o[1] === 1,
        inLufs: o[2]!,
        inLra: o[3]!,
        inTp: o[4]!,
        inPeakMax: o[5]!,
        outLufs: o[6]!,
        outLra: o[7]!,
        outTp: o[8]!,
        limitMaxDb: o[9]!,
        limitAvgDb: o[10]!,
        hop: o[11]!,
        seg: o[12]!,
        levIn: [part(0, frames), part(frames, frames), part(2 * frames, frames)],
        outLev: part(3 * frames, frames),
        glim: part(4 * frames, frames),
        pkIn: part(s0, segs),
        segOut: part(s0 + segs, segs),
        pkLimit: o[15] === 1 ? part(s0 + 2 * segs, segs) : null,
        pkOut: part(s0 + 3 * segs, segs),
        segIn: o.slice(16, 16 + segs),
      };
    } finally {
      x.md_free_f64(params, 14);
      x.md_free(curves, cells || 1);
      x.md_free_f64(out, 16 + segs);
    }
  }

  /** Master Metrics after the owner's artifact over a song (pp. 76–78): `l` and `r` (the same
   *  array for a mono bounce) and the vocal feed, or null for the draft's estimate (the mid
   *  channel in the vocal range). Read-only. */
  metricsSong(l: Float32Array, r: Float32Array, feed: { readonly l: Float32Array; readonly r: Float32Array } | null, rate: number): MetricsSong {
    const x = this.#x;
    const n = l.length;
    if (r.length !== n || (feed && (feed.l.length !== n || feed.r.length !== n))) throw new RangeError("The song and its vocal feed must be the same length.");
    if (n === 0) throw new RangeError("There is no audio to read.");
    // Refused before anything is copied in.
    if (n > 1800 * rate) throw new RangeError("The song is longer than Master Metrics takes (30 minutes).");
    const dims = x.md_alloc_f64(8);
    let d: number[];
    try {
      if (x.md_metrics_dims(n, rate, dims) !== 1) throw new RangeError("Master Metrics cannot read at this sample rate.");
      d = Array.from(new Float64Array(x.memory.buffer, dims, 8));
    } finally {
      x.md_free_f64(dims, 8);
    }
    const [seg, nseg, sn, hop, nfr, nb, group, nblk] = d as [number, number, number, number, number, number, number, number];
    const [nRows, nBands, nE, nSpec] = [14 * nseg, 40 * nseg, nfr * 31, nblk * nb];
    // Everything had is given back, however far it got.
    const held: EngineBuffer[] = [];
    const f64s: [number, number][] = [];
    const f32s: [number, number][] = [];
    const load = (a: Float32Array) => {
      const b = this.load(a);
      held.push(b);
      return b;
    };
    const f64 = (len: number) => {
      const ptr = x.md_alloc_f64(len);
      f64s.push([ptr, len]);
      return ptr;
    };
    const f32 = (len: number) => {
      const ptr = x.md_alloc(len);
      f32s.push([ptr, len]);
      return ptr;
    };
    try {
      const bl = load(l);
      const br = r === l ? bl : load(r);
      const fl = feed ? load(feed.l) : null;
      const fr = feed ? (feed.r === feed.l ? fl : load(feed.r)) : null;
      const pRows = f64(nRows);
      const pBands = f64(nBands);
      const pE = f32(nE);
      const pSpec = f32(nSpec);
      const out = f64(4);
      const ok = x.md_metrics_song(bl.ptr, br.ptr, fl?.ptr ?? 0, fr?.ptr ?? 0, n, rate, pRows, pBands, pE, pSpec, out);
      if (ok === 2) throw new RangeError("The song is longer than Master Metrics takes (30 minutes).");
      if (ok === -3) throw new RangeError("Reading this song needs more memory than there is.");
      if (ok !== 1) throw new RangeError("Master Metrics cannot read this audio.");
      const o = new Float64Array(x.memory.buffer, out, 4);
      return {
        rate, seg, nseg, sn, hop, nfr, nb, group, nblk,
        rows: new Float64Array(x.memory.buffer, pRows, nRows).slice(),
        bands: new Float64Array(x.memory.buffer, pBands, nBands).slice(),
        bandE: new Float32Array(x.memory.buffer, pE, nE).slice(),
        spec: new Float32Array(x.memory.buffer, pSpec, nSpec).slice(),
        clips: o[0]!, dc: [o[1]!, o[2]!], estimate: o[3] === 1,
      };
    } finally {
      for (const b of held) this.free(b);
      for (const [ptr, len] of f64s) x.md_free_f64(ptr, len);
      for (const [ptr, len] of f32s) x.md_free(ptr, len);
    }
  }

  /** Master Metrics' Vocal − rest rows for a vocal feed against the mix it is part of (p. 77):
   *  4 × segments (pV, pRest, pVb and pRb, the rows 7 to 10 of `metricsSong`), as `metricsSong`
   *  reads them with that feed. Read-only. */
  metricsVocal(feed: { readonly l: Float32Array; readonly r: Float32Array }, mix: { readonly l: Float32Array; readonly r: Float32Array }, rate: number): Float64Array {
    const x = this.#x;
    const n = mix.l.length;
    if (mix.r.length !== n || feed.l.length !== n || feed.r.length !== n) throw new RangeError("The song and its vocal feed must be the same length.");
    if (n === 0) throw new RangeError("There is no audio to read.");
    if (n > 1800 * rate) throw new RangeError("The song is longer than Master Metrics takes (30 minutes).");
    const dims = x.md_alloc_f64(8);
    let nseg: number;
    try {
      if (x.md_metrics_dims(n, rate, dims) !== 1) throw new RangeError("Master Metrics cannot read at this sample rate.");
      nseg = new Float64Array(x.memory.buffer, dims, 8)[1]!;
    } finally {
      x.md_free_f64(dims, 8);
    }
    const held: EngineBuffer[] = [];
    const load = (a: Float32Array) => {
      const b = this.load(a);
      held.push(b);
      return b;
    };
    let out = 0;
    try {
      const vl = load(feed.l);
      const vr = feed.r === feed.l ? vl : load(feed.r);
      const ml = load(mix.l);
      const mr = mix.r === mix.l ? ml : load(mix.r);
      out = x.md_alloc_f64(4 * nseg);
      const ok = x.md_metrics_vocal(vl.ptr, vr.ptr, ml.ptr, mr.ptr, n, rate, out);
      if (ok === 2) throw new RangeError("The song is longer than Master Metrics takes (30 minutes).");
      if (ok === -3) throw new RangeError("Reading this song needs more memory than there is.");
      if (ok !== 1) throw new RangeError("Master Metrics cannot read this audio.");
      return new Float64Array(x.memory.buffer, out, 4 * nseg).slice();
    } finally {
      for (const b of held) this.free(b);
      if (out) x.md_free_f64(out, 4 * nseg);
    }
  }

  /** The Master EQ over a whole stereo mix, in place (pp. 73–75). */
  masterEqRender(l: EngineBuffer, r: EngineBuffer, rate: number, bands: readonly MasterEqBandArgs[]): MasterEqReport {
    const x = this.#x;
    if (l.length !== r.length) throw new RangeError("Both sides of the mix must be the same length.");
    if (bands.length > 8) throw new RangeError("The Master EQ holds at most 8 bands.");
    const kinds = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"];
    const len = bands.length * 9 || 1;
    const params = x.md_alloc_f64(len);
    const out = x.md_alloc_f64(13);
    try {
      const v = new Float64Array(x.memory.buffer, params, len);
      bands.forEach((b, k) => {
        if (kinds.indexOf(b.kind) < 0) throw new RangeError(`"${b.kind}" is not a band shape.`);
        const d = b.dynamic;
        v.set([kinds.indexOf(b.kind), b.freq, b.q, b.gainDb, b.on ? 1 : 0, b.acts === "mid" ? 1 : b.acts === "side" ? 2 : 0, d ? (d.dir === "louder" ? 1 : 2) : 0, d ? d.thresholdDb : 0, d ? d.rangeDb : 0], k * 9);
      });
      const ok = x.md_master_eq_render(l.ptr, r.ptr, l.length, rate, params, bands.length, out);
      if (ok === 2) throw new RangeError("The song is longer than the Master EQ takes (30 minutes), so the master plays without it.");
      if (ok !== 1) throw new RangeError("The Master EQ's settings are out of range.");
      const o = new Float64Array(x.memory.buffer, out, 13);
      return { inLufs: o[0]!, outLufs: o[1]!, sideInDb: o[2]!, sideOutDb: o[3]!, outTp: o[4]!, active: Array.from(o.subarray(5, 5 + bands.length)) };
    } finally {
      x.md_free_f64(params, len);
      x.md_free_f64(out, 13);
    }
  }

  /** The Master EQ after the owner's Master EQ artifact over a whole mix, in place: zero-phase,
   *  analysed first so its dynamic bands can follow (and look ahead of) the music. In mono only
   *  `l` is read and both sides are written. `looped` renders the mix as the artifact's loop. */
  meqRender(l: EngineBuffer, r: EngineBuffer, rate: number, p: { readonly mono: boolean; readonly ms: boolean; readonly amount: number; readonly matched: boolean; readonly outDb: number; readonly nodes: readonly MeqNodeArgs[]; readonly looped?: boolean }): MeqReport {
    const x = this.#x;
    if (l.length !== r.length) throw new RangeError("Both sides of the mix must be the same length.");
    if (p.nodes.length > 8) throw new RangeError("The Master EQ holds at most 8 bands.");
    const kinds = ["peaking", "lowshelf", "highshelf", "highpass", "lowpass"];
    const looped = p.looped ? 1 : 0;
    const frames = x.md_meq_frames(l.length, rate, looped, 0);
    const cells = frames * MEQ_BANDS;
    const len = p.nodes.length * 11 || 1;
    const params = x.md_alloc_f64(len);
    const out = x.md_alloc_f64(16);
    const am = x.md_alloc(cells || 1);
    const as = x.md_alloc(cells || 1);
    try {
      const v = new Float64Array(x.memory.buffer, params, len);
      p.nodes.forEach((b, k) => {
        if (kinds.indexOf(b.kind) < 0) throw new RangeError(`"${b.kind}" is not a band shape.`);
        const d = b.dynamic;
        v.set([kinds.indexOf(b.kind), b.freq, b.gainDb, b.q, b.slope, b.acts === "mid" ? 1 : b.acts === "side" ? 2 : 0, b.on ? 1 : 0, d ? 1 : 0, d?.dir === "quieter" ? 1 : 0, d ? d.thresholdDb : -30, d ? d.rangeDb : 0], k * 11);
      });
      const ok = x.md_meq_render(l.ptr, r.ptr, l.length, rate, p.mono ? 1 : 0, p.ms ? 1 : 0, p.amount, p.matched ? 1 : 0, p.outDb, params, p.nodes.length, looped, am, p.mono ? 0 : as, frames, out);
      if (ok === -3) throw new RangeError("The Master EQ needs more memory than there is for a song this long, so the master plays without it.");
      if (ok !== 1) throw new RangeError("The Master EQ's settings are out of range.");
      const o = new Float64Array(x.memory.buffer, out, 16);
      const analysis: MeqAnalysis = { frames, hop: o[6]!, c0: o[7]!, m: new Float32Array(x.memory.buffer, am, cells).slice(), s: p.mono ? null : new Float32Array(x.memory.buffer, as, cells).slice() };
      return { linear: true, inLufs: o[0]!, outLufs: o[1]!, matchDb: o[2]!, outDb: p.outDb, outPeak: o[3]!, outTp: o[4]!, analysis, active: Array.from(o.subarray(8, 8 + p.nodes.length)) };
    } finally {
      x.md_free_f64(params, len);
      x.md_free_f64(out, 16);
      x.md_free(am, cells || 1);
      x.md_free(as, cells || 1);
    }
  }

  /** The Master EQ artifact's analysis of a signal (its reference tracks): Mid and Side with `r`,
   *  the signal alone without; as a loop, or as a track of at most `maxFrames` frames (0: every
   *  100 ms). A track under one window (about a third of a second) has no frames. */
  meqAnalyse(l: Float32Array, r: Float32Array | null, rate: number, o: { readonly looped: boolean; readonly maxFrames: number }): MeqAnalysis {
    const x = this.#x;
    if (r && r.length !== l.length) throw new RangeError("Both sides of a track must be the same length.");
    if (l.length === 0) throw new RangeError("There is no audio to analyse.");
    const looped = o.looped ? 1 : 0;
    const frames = x.md_meq_frames(l.length, rate, looped, o.maxFrames);
    const cells = frames * MEQ_BANDS;
    const bl = this.load(l);
    const br = r ? this.load(r) : null;
    const am = x.md_alloc(cells || 1);
    const as = x.md_alloc(cells || 1);
    const out = x.md_alloc_f64(3);
    try {
      const ok = x.md_meq_analyse(bl.ptr, br?.ptr ?? 0, l.length, rate, looped, o.maxFrames, am, br ? as : 0, frames, out);
      if (ok === -3) throw new RangeError("Analysing this track needs more memory than there is.");
      if (ok !== 1) throw new RangeError("The analysis needs audio at a usable rate.");
      const v = new Float64Array(x.memory.buffer, out, 3);
      return { frames, hop: v[1]!, c0: v[2]!, m: new Float32Array(x.memory.buffer, am, cells).slice(), s: br ? new Float32Array(x.memory.buffer, as, cells).slice() : null };
    } finally {
      this.free(bl);
      if (br) this.free(br);
      x.md_free(am, cells || 1);
      x.md_free(as, cells || 1);
      x.md_free_f64(out, 3);
    }
  }

  /** Sample peak of the mono sum in dBFS (−200 when silent); `r` null for one channel. */
  monoPeak(l: EngineBuffer, r: EngineBuffer | null): number {
    return this.#x.md_mono_peak(l.ptr, r && r !== l ? r.ptr : 0, r && r !== l ? Math.min(l.length, r.length) : l.length);
  }

  /** True peak of one channel in dBTP (−200 when silent). */
  truePeak(ch: EngineBuffer): number {
    return this.#x.md_true_peak(ch.ptr, ch.length);
  }

  /** The punch-in trigger (pp. 31–32) over a mono sum: the captured stretch, or null. */
  punchWindow(l: EngineBuffer, r: EngineBuffer | null, rate: number, preEnd: number): { start: number; end: number } | null {
    if (r && r.length !== l.length) throw new RangeError("The two channels of a take must be the same length.");
    const x = this.#x;
    const out = x.md_alloc_f64(2);
    try {
      if (!x.md_punch_window(l.ptr, r ? r.ptr : 0, l.length, rate, preEnd, out)) return null;
      const v = new Float64Array(x.memory.buffer, out, 2);
      return { start: v[0]!, end: v[1]! };
    } finally {
      x.md_free_f64(out, 2);
    }
  }

  /** A window [from, from + n) of a source's channels, as pointers the analysis reads. */
  #window(ch: readonly EngineBuffer[], from: number, n: number): { l: number; r: number; n: number } {
    const l = ch[0];
    if (!l) throw new RangeError("A source has at least one channel.");
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(n) || from < 0 || n < 0) throw new RangeError("An analysis window is whole samples, from zero.");
    const r = ch[1];
    // Both channels are read for the window, so it stops at the shorter one.
    const size = r ? Math.min(l.length, r.length) : l.length;
    const a = Math.min(from, size);
    const len = Math.max(0, Math.min(n, size - a));
    return { l: l.ptr + a * 4, r: r ? r.ptr + a * 4 : 0, n: len };
  }

  /** Onsets in a window of a source, on its mono sum (pp. 24–25), at sample indices relative
   *  to the window's start. `minRiseDb` is 12 for Snap, 8 for a Quantize hit, 7 for Follow. */
  onsets(ch: readonly EngineBuffer[], from: number, n: number, rate: number, minRiseDb: number): { at: number; rise: number }[] {
    const w = this.#window(ch, from, n);
    if (w.n === 0) return [];
    const x = this.#x;
    const count = x.md_onsets(w.l, w.r, w.n, rate, minRiseDb, 0, 0);
    if (count === 0) return [];
    const out = x.md_alloc_f64(2 * count);
    try {
      x.md_onsets(w.l, w.r, w.n, rate, minRiseDb, out, count);
      const v = new Float64Array(x.memory.buffer, out, 2 * count);
      return Array.from({ length: count }, (_, k) => ({ at: v[2 * k]!, rise: v[2 * k + 1]! }));
    } finally {
      x.md_free_f64(out, 2 * count);
    }
  }

  /** The gaps between notes in a window (Quantize, p. 26), relative to the window's start. */
  gaps(ch: readonly EngineBuffer[], from: number, n: number, rate: number): { start: number; end: number }[] {
    const w = this.#window(ch, from, n);
    if (w.n === 0) return [];
    const x = this.#x;
    const count = x.md_gaps(w.l, w.r, w.n, rate, 0, 0);
    if (count === 0) return [];
    const out = x.md_alloc_f64(2 * count);
    try {
      x.md_gaps(w.l, w.r, w.n, rate, out, count);
      const v = new Float64Array(x.memory.buffer, out, 2 * count);
      return Array.from({ length: count }, (_, k) => ({ start: v[2 * k]!, end: v[2 * k + 1]! }));
    } finally {
      x.md_free_f64(out, 2 * count);
    }
  }

  /** Where the sound in a window ends, relative to its start (Quantize, p. 26). */
  audibleEnd(ch: readonly EngineBuffer[], from: number, n: number, rate: number): number {
    const w = this.#window(ch, from, n);
    return w.n === 0 ? 0 : this.#x.md_audible_end(w.l, w.r, w.n, rate);
  }

  /** Follow the music (pp. 24–25) on a rendered channel's mono sum: the beats the band played,
   *  in whole samples from the window's start, the tracker's confidences, the doubtful beats
   *  and the swing. `hint` is the grid's current beat list when it already has a shape. Null
   *  when the channel has no hit to follow. */
  follow(ch: readonly EngineBuffer[], from: number, n: number, rate: number, bpm0: number, hint: readonly number[] | null): FollowResult | null {
    const w = this.#window(ch, from, n);
    if (w.n === 0 || !(bpm0 > 0) || !Number.isFinite(bpm0)) return null;
    const x = this.#x;
    const h = hint && hint.length > 0 ? x.md_alloc_f64(hint.length) : 0;
    // A first guess at the room needed: beats rarely come closer than half a starting period,
    // and there are at least 60. When more are found, the engine says how many; ask again.
    const per0 = (60 / bpm0) * rate;
    let cap = 5 + 4 * Math.max(60, Math.ceil((w.n + per0) / (0.5 * per0)) + 4);
    try {
      if (h) new Float64Array(x.memory.buffer, h, hint!.length).set(hint!);
      for (;;) {
        const size = cap;
        const out = x.md_alloc_f64(size);
        try {
          const used = x.md_follow(w.l, w.r, w.n, rate, bpm0, h, hint?.length ?? 0, out, size);
          if (used === 0) return null;
          if (used > size) {
            cap = used;
            continue;
          }
          const v = new Float64Array(x.memory.buffer, out, used);
          const nb = v[1]!, nc = v[2]!, nd = v[3]!;
          // Then the swing beat by beat (owner's notes, 2026-12-10), after its count.
          const at = 4 + nb + nc + nd;
          const ns = used > at ? v[at]! : 0;
          return {
            swing: v[0]!,
            beats: Array.from(v.subarray(4, 4 + nb)),
            conf: Array.from(v.subarray(4 + nb, 4 + nb + nc)),
            doubt: Array.from(v.subarray(4 + nb + nc, at)),
            swings: Array.from(v.subarray(at + 1, at + 1 + ns)),
          };
        } finally {
          x.md_free_f64(out, size);
        }
      }
    } finally {
      if (h) x.md_free_f64(h, hint!.length);
    }
  }

  /** Sync's refinement (p. 27): the band's and the part's rhythm over the same span compared
   *  at every lag within `range` samples of `around`; the shift (later when positive, sub-sample),
   *  its score and the best competing score more than 15 ms away. Null when there was nothing. */
  syncRefine(band: readonly EngineBuffer[], part: readonly EngineBuffer[], rate: number, around: number, range: number): { shift: number; score: number; second: number } | null {
    const bl = band[0];
    const pl = part[0];
    if (!bl || !pl) return null;
    const n = Math.min(...band.map((b) => b.length), ...part.map((b) => b.length));
    if (n === 0) return null;
    const x = this.#x;
    const out = x.md_alloc_f64(3);
    try {
      if (x.md_sync_refine(bl.ptr, band[1]?.ptr ?? 0, pl.ptr, part[1]?.ptr ?? 0, n, rate, around, range, out) === 0) return null;
      const v = new Float64Array(x.memory.buffer, out, 3);
      return { shift: v[0]!, score: v[1]!, second: v[2]! };
    } finally {
      x.md_free_f64(out, 3);
    }
  }

  /** The pointers for a source's channels, the shorter length for both. */
  #pair(ch: readonly EngineBuffer[]): { l: number; r: number; n: number } {
    const l = ch[0];
    if (!l) throw new RangeError("A source has at least one channel.");
    const r = ch[1];
    return { l: l.ptr, r: r ? r.ptr : 0, n: r ? Math.min(l.length, r.length) : l.length };
  }

  /** Magic crossfade analysis (pp. 28–29): each side's chord (around a source sample) and
   *  whether they share a note, with the detune in cents and the reference frequency. */
  mxfAnalyze(a: readonly EngineBuffer[], aCentre: number, b: readonly EngineBuffer[], bCentre: number, rate: number): MxfAnalysis | null {
    const x = this.#x;
    const pa = this.#pair(a);
    const pb = this.#pair(b);
    const cap = 5 + 4 * 6;
    const out = x.md_alloc_f64(cap);
    try {
      const used = x.md_mxf_analyze(pa.l, pa.r, pa.n, aCentre, pb.l, pb.r, pb.n, bCentre, rate, out, cap);
      if (used === 0) return null;
      const v = new Float64Array(x.memory.buffer, out, used);
      const na = v[3]!;
      const nb = v[4]!;
      const partials = (from: number, k: number) => Array.from({ length: k }, (_, i) => ({ f: v[from + 2 * i]!, mag: v[from + 2 * i + 1]! }));
      return { shared: v[0] === 1, cents: v[1]!, reference: v[2]!, a: partials(5, na), b: partials(5 + 2 * na, nb) };
    } finally {
      x.md_free_f64(out, cap);
    }
  }

  /** Magic crossfade render (the owner's MXF notes, 2026-12-18) into `out` (one or two buffers of
   *  the area's length): the lock region, the pitch paths, the slide, the fade and the re-measure.
   *  `locked` false: a note starts wherever the lock region could go, and nothing was rendered. */
  mxfRender(a: readonly EngineBuffer[], aAt: number, b: readonly EngineBuffer[], bAt: number, r: { detune: number; cap: number; steps: { pitch: boolean; phase: boolean; blend: boolean }; join: number; reference: number; rate: number; gainA: number; gainB: number }, out: readonly EngineBuffer[]): MxfRendered {
    const x = this.#x;
    const pa = this.#pair(a);
    const pb = this.#pair(b);
    const l = out[0]!;
    const n = out[1] ? Math.min(l.length, out[1].length) : l.length;
    const res = x.md_alloc_f64(9);
    try {
      const steps = (r.steps.pitch ? 1 : 0) | (r.steps.phase ? 2 : 0) | (r.steps.blend ? 4 : 0);
      if (x.md_mxf_render(pa.l, pa.r, pa.n, aAt, pb.l, pb.r, pb.n, bAt, r.detune, r.cap, steps, r.join, r.reference, r.rate, r.gainA, r.gainB, l.ptr, out[1]?.ptr ?? 0, n, res) === 0) throw new RangeError("The magic crossfade had nothing to render.");
      const v = new Float64Array(x.memory.buffer, res, 9);
      return { shift: v[0]!, coherence: v[1]!, l0: v[2]!, l1: v[3]!, detune: v[4]!, residualCents: v[5]!, phaseDeg: v[6]!, hitCap: v[7] === 1, locked: v[8] === 1 };
    } finally {
      x.md_free_f64(res, 9);
    }
  }

  /** The Noise editor (pp. 40–42; after the owner's Spectrogram Noise Editor artifact) over one
   *  or two channels; the outputs are the inputs' length. Areas are in samples of the input and
   *  hertz. With `rows`, the model comes back as that many display rows from `fmin` to `fmax`.
   *  Throws, in words, when the arguments are not usable or the memory cannot be had. */
  noiseRender(input: readonly EngineBuffer[], rate: number, areas: readonly NoiseArea[], p: NoiseParams, out: readonly EngineBuffer[], rows?: { readonly rows: number; readonly fmin: number; readonly fmax: number }): NoiseStats {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if ((r === null) !== (out[1] === undefined)) throw new RangeError("The Noise editor's output has as many channels as its input.");
    const count = areas.length;
    const nr = rows ? Math.max(0, Math.round(rows.rows)) : 0;
    const ap = x.md_alloc_f64(Math.max(1, count * 5));
    const st = x.md_alloc_f64(6);
    const rv = nr > 0 ? x.md_alloc(nr) : 0;
    const rm = nr > 0 ? x.md_alloc_bytes(nr) : 0;
    const rc = nr > 0 ? x.md_alloc_bytes(nr) : 0;
    try {
      const v = new Float64Array(x.memory.buffer, ap, Math.max(1, count * 5));
      areas.forEach((a, i) => v.set([a.noise ? 1 : 0, a.from, a.to, a.low, a.high], i * 5));
      const ok = x.md_noise_render(l.ptr, r ? r.ptr : 0, l.length, rate, ap, count, p.reductionDb, p.sensitivityDb, p.smoothingMs, p.linked ? 1 : 0, p.extend, p.edgeMs, p.edgeSt, out[0]!.ptr, out[1]?.ptr ?? 0, st, nr, rows?.fmin ?? 0, rows?.fmax ?? 0, rv, rm, rc);
      if (ok === -3) throw new RangeError(`The Noise editor needs more memory than there is for a ${(l.length / rate).toFixed(1)} s clip. Nothing was changed.`);
      if (ok !== 1) throw new RangeError("The Noise editor could not render with those settings.");
      const s = new Float64Array(x.memory.buffer, st, 6);
      const modelled = s[4] === 1;
      const model = nr > 0 && modelled ? { val: new Float32Array(x.memory.buffer, rv, nr).slice(), meas: new Uint8Array(x.memory.buffer, rm, nr).slice(), cover: new Uint8Array(x.memory.buffer, rc, nr).slice() } : null;
      return { noiseDb: Number.isNaN(s[0]!) ? null : s[0]!, cover: s[1]!, frames: s[2]!, levelDb: s[3]!, modelled, removedPeak: s[5]!, model };
    } finally {
      x.md_free_f64(ap, Math.max(1, count * 5));
      x.md_free_f64(st, 6);
      if (nr > 0) {
        x.md_free(rv, nr);
        x.md_free_bytes(rm, nr);
        x.md_free_bytes(rc, nr);
      }
    }
  }

  /** The Noise editor's three pictures of a render (the artifact's): the input, the output and
   *  what was taken out, each `cols × rows` bytes (row 0 lowest, `fmin` to `fmax` on a log axis),
   *  −120..0 dB as 0..255. One channel each for mono. Display only. */
  noisePictures(input: readonly EngineBuffer[], output: readonly EngineBuffer[], rate: number, cols: number, rows: number, fmin: number, fmax: number): { readonly x: Uint8Array<ArrayBuffer>; readonly y: Uint8Array<ArrayBuffer>; readonly r: Uint8Array<ArrayBuffer> } {
    const x = this.#x;
    const len = cols * rows;
    if (input.length !== output.length || input.some((b) => b.length !== input[0]!.length) || output.some((b) => b.length !== input[0]!.length)) throw new RangeError("The Noise editor's pictures need the input and the output alike.");
    const px = x.md_alloc_bytes(len);
    const py = x.md_alloc_bytes(len);
    const pr = x.md_alloc_bytes(len);
    try {
      const ok = x.md_noise_pictures(input[0]!.ptr, input[1]?.ptr ?? 0, output[0]!.ptr, output[1]?.ptr ?? 0, input[0]!.length, rate, cols, rows, fmin, fmax, px, py, pr);
      if (ok === -3) throw new RangeError("The Noise editor's pictures need more memory than there is.");
      if (ok !== 1) throw new RangeError("The Noise editor's pictures need audio and a size.");
      return { x: new Uint8Array(x.memory.buffer, px, len).slice(), y: new Uint8Array(x.memory.buffer, py, len).slice(), r: new Uint8Array(x.memory.buffer, pr, len).slice() };
    } finally {
      x.md_free_bytes(px, len);
      x.md_free_bytes(py, len);
      x.md_free_bytes(pr, len);
    }
  }

  /** The Pitch guide (owner's Pitch guide notes, 2026-12-19) over a whole clip, in place on one
   *  or two channels, against melody notes in samples of the input. */
  guideRender(io: readonly EngineBuffer[], rate: number, p: GuideParams, notes: readonly GuideNote[]): PitchStats {
    const x = this.#x;
    const l = io[0]!;
    const r = io[1] ?? null;
    const n = l.length;
    const nf = Math.max(1, x.md_guide_frames(n, rate));
    const cap = 512;
    const nn = notes.length;
    const pp = x.md_alloc_f64(11);
    const np = x.md_alloc_f64(Math.max(1, nn * 11));
    const fp = x.md_alloc_f64(nf * 6);
    const hp = x.md_alloc_f64(cap * 4);
    const sp = x.md_alloc_f64(6);
    const op = x.md_alloc_f64(Math.max(1, nn * 2));
    try {
      new Float64Array(x.memory.buffer, pp, 11).set([["dip", "wow", "pivot"].indexOf(p.mode), p.intensity, p.ignoreCents, p.fullCents, p.speed, p.pivotMs, p.maxShiftMs, p.pauseMs, p.leaveCents, p.maxCorrection, p.anyOctave ? 1 : 0]);
      const nv = new Float64Array(x.memory.buffer, np, Math.max(1, nn * 11));
      notes.forEach((q, i) => {
        const g = q.glide;
        nv.set([q.start, q.length, q.cents, g ? 1 : 0, g?.off ?? 0, g?.len ?? 0, g?.x1 ?? 0, g?.y1 ?? 0, g?.x2 ?? 1, g?.y2 ?? 1, q.trim], i * 11);
      });
      const ok = x.md_guide_render(l.ptr, r ? r.ptr : 0, n, rate, pp, np, nn, fp, hp, cap, sp, op);
      if (ok === -2) throw new RangeError("The Pitch guide takes clips up to seven minutes long.");
      if (ok === -3) throw new RangeError("The Pitch guide could not render: one of its settings is not a number.");
      if (ok === -4) throw new RangeError("The Pitch guide could not render: it works as Auto-Dip, Auto-Wow or Pivot.");
      if (ok === -5) throw new RangeError("The Pitch guide could not render: a melody note has no length or a value that is not a number.");
      if (ok !== 1) throw new RangeError("The Pitch guide could not render: the engine was given no audio or a sample rate outside 8 to 384 kHz.");
      const fv = new Float64Array(x.memory.buffer, fp, nf * 6);
      const col = (k: number) => {
        const a = new Float32Array(nf);
        for (let j = 0; j < nf; j++) a[j] = fv[j * 6 + k]!;
        return a;
      };
      const sv = new Float64Array(x.memory.buffer, sp, 6);
      const count = Math.min(cap, sv[5]!);
      const hv = new Float64Array(x.memory.buffer, hp, cap * 4);
      const phrases = Array.from({ length: count }, (_, k) => ({ start: hv[k * 4]!, end: hv[k * 4 + 1]!, wow: hv[k * 4 + 2] === 1, shift: hv[k * 4 + 3]! }));
      const ov = new Float64Array(x.memory.buffer, op, Math.max(1, nn * 2));
      return {
        kind: "pitch",
        hop: Math.max(1, x.md_guide_hop(rate)),
        origin: 0,
        sung: col(0),
        reference: col(1),
        weight: col(2),
        centre: col(3),
        correction: col(4),
        dip: col(5),
        phrases,
        maxShift: sv[0]!,
        heldBack: sv[1] === 1,
        unpaid: sv[2] === 1,
        dipped: sv[3]!,
        deepest: sv[4]!,
        before: Array.from({ length: nn }, (_, k) => ov[k * 2]!),
        after: Array.from({ length: nn }, (_, k) => ov[k * 2 + 1]!),
      };
    } finally {
      x.md_free_f64(pp, 11);
      x.md_free_f64(np, Math.max(1, nn * 11));
      x.md_free_f64(fp, nf * 6);
      x.md_free_f64(hp, cap * 4);
      x.md_free_f64(sp, 6);
      x.md_free_f64(op, Math.max(1, nn * 2));
    }
  }


  /** Where Bloom's pedal is down over `n` samples, as its render holds it. */
  bloomPedal(pedal: BloomParams["pedal"], chords: readonly BloomChord[], n: number, rate: number): { from: number; to: number }[] {
    const x = this.#x;
    const cn = Math.max(1, chords.length * 5);
    const cap = chords.length + 1;
    const cp = x.md_alloc_f64(cn);
    const op = x.md_alloc_f64(cap * 2);
    try {
      const cv = new Float64Array(x.memory.buffer, cp, cn);
      chords.forEach((c, i) => cv.set([c.from, c.to, c.root, c.tones, c.extensions], i * 5));
      const k = x.md_bloom_pedal(["follow", "always", "off"].indexOf(pedal), cp, chords.length, n, rate, op, cap);
      if (k < 0) throw new RangeError("Bloom's pedal could not be read from those chords.");
      const v = new Float64Array(x.memory.buffer, op, k * 2);
      return Array.from({ length: k }, (_, i) => ({ from: v[i * 2]!, to: v[i * 2 + 1]! }));
    } finally {
      x.md_free_f64(cp, cn);
      x.md_free_f64(op, cap * 2);
    }
  }

  /** Samples Bloom's ring adds after its input. */
  bloomTail(decayS: number, rate: number): number {
    return this.#x.md_bloom_tail(decayS, rate);
  }

  /** Bloom (pp. 56–61) over one or two channels: the outputs are the input's length plus
   *  `bloomTail`. Chords are in samples of the input, in time order. */
  bloomRender(input: readonly EngineBuffer[], rate: number, p: BloomParams, chords: readonly BloomChord[], out: readonly EngineBuffer[]): BloomStats {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if ((r === null) !== (out[1] === undefined)) throw new RangeError("Bloom's output has as many channels as its input.");
    const pp = x.md_alloc_f64(16);
    const cn = Math.max(1, chords.length * 5);
    const cp = x.md_alloc_f64(cn);
    const rp = x.md_alloc_f64(5);
    try {
      const idx = <T,>(xs: readonly T[], v: T) => xs.indexOf(v);
      new Float64Array(x.memory.buffer, pp, 16).set([
        p.partials, p.weight, p.q, p.decayS, p.a4, idx(["chord", "extended", "all"], p.strings), 0, idx(["melody", "root", "fixed"], p.zone),
        p.zoneKey, p.zoneOffset, idx(["follow", "always", "off"], p.pedal), 20, 80, 1, 1, p.mix,
      ]);
      const cv = new Float64Array(x.memory.buffer, cp, cn);
      chords.forEach((c, i) => cv.set([c.from, c.to, c.root, c.tones, c.extensions], i * 5));
      const ok = x.md_bloom_render(l.ptr, r ? r.ptr : 0, l.length, rate, pp, cp, chords.length, out[0]!.ptr, out[1]?.ptr ?? 0, rp);
      if (ok === -2) throw new RangeError("Bloom takes clips up to 28.8 million samples: ten minutes at 48 kHz.");
      if (ok !== 1) throw new RangeError("Bloom could not render with those settings.");
      const v = new Float64Array(x.memory.buffer, rp, 5);
      return { kind: "bloom", resonators: v[0]!, strings: v[1]!, partials: v[2]!, pedalDown: v[3]!, ringDb: v[4]! };
    } finally {
      x.md_free_f64(pp, 16);
      x.md_free_f64(cp, cn);
      x.md_free_f64(rp, 5);
    }
  }

  /** Bloom after Loom B: the knobs and lanes packed for the boundary. Call `done` after. */
  #bloomLoomArgs(p: BloomLoomParams): { pp: number; lp: number; ln: number; sp: number; done: () => void } {
    const x = this.#x;
    if (p.strings.length !== BLOOM_STRINGS || /[^01]/.test(p.strings)) throw new RangeError("Bloom's strings are 88 switches, A0 to C8.");
    const lanes = [p.lanes.dampers, p.lanes.bias, p.lanes.q, p.lanes.decay];
    const ln = 4 + lanes.reduce((n, l) => n + l.length * 2, 0);
    const pp = x.md_alloc_f64(7);
    const lp = x.md_alloc_f64(ln);
    const sp = x.md_alloc_bytes(BLOOM_STRINGS);
    new Float64Array(x.memory.buffer, pp, 7).set([p.harmonics, p.bias, p.q, p.decay, p.dampers ? 1 : 0, p.wet, p.gainDb]);
    const lv = new Float64Array(x.memory.buffer, lp, ln);
    lv.set(lanes.map((l) => l.length));
    let k = 4;
    for (const l of lanes) for (const q of l) {
      lv[k++] = q.at;
      lv[k++] = q.v;
    }
    new Uint8Array(x.memory.buffer, sp, BLOOM_STRINGS).set([...p.strings].map((c) => (c === "1" ? 1 : 0)));
    return { pp, lp, ln, sp, done: () => {
      x.md_free_f64(pp, 7);
      x.md_free_f64(lp, ln);
      x.md_free_bytes(sp, BLOOM_STRINGS);
    } };
  }

  /** Samples Bloom after Loom B rings on after its clip: the decay time where its lane ends. */
  bloomLoomTail(p: BloomLoomParams, rate: number): number {
    const a = this.#bloomLoomArgs(p);
    try {
      return this.#x.md_bloom_loom_tail(a.pp, a.lp, a.ln, rate);
    } finally {
      a.done();
    }
  }

  /** Bloom after the owner's Loom B artifact over one or two channels: `out` holds the clip and
   *  its resonance blended (the input's length plus `bloomLoomTail`), `wet` (when given, as long)
   *  the resonance alone at its gain. Lane points are in samples on the lanes' own axis, where the
   *  input's first sample sits at `origin`. */
  bloomLoomRender(input: readonly EngineBuffer[], rate: number, p: BloomLoomParams, out: readonly EngineBuffer[], wet?: EngineBuffer, origin = 0): BloomLoomStats {
    if (!Number.isSafeInteger(origin)) throw new RangeError("Bloom's lanes start at a whole sample.");
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if ((r === null) !== (out[1] === undefined)) throw new RangeError("Bloom's output has as many channels as its input.");
    const total = out[0]!.length;
    if (out.some((o) => o.length !== total) || (wet && wet.length !== total)) throw new RangeError("Bloom's outputs are all as long as the clip and its ring.");
    const a = this.#bloomLoomArgs(p);
    const rp = x.md_alloc_f64(2);
    // Follow chords: entries of a time (samples on the lanes' axis) and the 88 strings on from then.
    const fl = p.follow ? p.follow.length * (BLOOM_STRINGS + 1) : 0;
    const fp = p.follow ? x.md_alloc_f64(Math.max(1, fl)) : 0;
    try {
      if (p.follow) {
        const fv = new Float64Array(x.memory.buffer, fp, fl);
        p.follow.forEach((e, i) => {
          if (e.strings.length !== BLOOM_STRINGS || /[^01]/.test(e.strings)) throw new RangeError("Bloom's strings are 88 switches, A0 to C8.");
          fv[i * (BLOOM_STRINGS + 1)] = e.at;
          for (let k = 0; k < BLOOM_STRINGS; k++) fv[i * (BLOOM_STRINGS + 1) + 1 + k] = e.strings[k] === "1" ? 1 : 0;
        });
      }
      const ok = x.md_bloom_loom_render(l.ptr, r ? r.ptr : 0, l.length, rate, a.pp, a.sp, a.lp, a.ln, origin, out[0]!.ptr, out[1]?.ptr ?? 0, total, wet?.ptr ?? 0, rp, fp, fl);
      if (ok === -2) throw new RangeError("Bloom takes clips up to 28.8 million samples: ten minutes at 48 kHz.");
      if (ok !== 1) throw new RangeError("Bloom could not render with those settings.");
      const v = new Float64Array(x.memory.buffer, rp, 2);
      return { kind: "bloom-loom", resonators: v[0]!, strings: v[1]! };
    } finally {
      a.done();
      x.md_free_f64(rp, 2);
      if (fp) x.md_free_f64(fp, Math.max(1, fl));
    }
  }

  /** Spectral Attenuator (p. 47; after the owner's High-End Tamer artifact) over one or two
   *  channels; the outputs are as long as the input. `cols` sets the width of the pictures in
   *  the stats: the cut (tenths of a dB) and the input's and output's spectrum (0 to 255 over
   *  −120 to 0 dB), each `cols × SPECTRAL_ROWS` with row 0 at 1 kHz. */
  spectralRender(input: readonly EngineBuffer[], rate: number, p: SpectralParams, out: readonly EngineBuffer[], cols = 0): SpectralStats {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if ((r === null) !== (out[1] === undefined)) throw new RangeError("The Spectral Attenuator's output has as many channels as its input.");
    if ((r && r.length !== l.length) || out.some((o) => o.length !== l.length)) throw new RangeError("The Spectral Attenuator's buffers are all as long as its input.");
    const pp = x.md_alloc_f64(10);
    const rp = x.md_alloc_f64(13);
    const one = cols * SPECTRAL_ROWS;
    const cn = Math.max(1, 3 * one);
    const cp = x.md_alloc_bytes(cn);
    try {
      new Float64Array(x.memory.buffer, pp, 10).set([p.depth, p.thresholdDb, p.speed, p.sharpness, p.lo, p.hi, p.coupled ? 1 : 0, p.mix, p.trimDb, SPECTRAL_VERSIONS.indexOf(p.version)]);
      const ok = x.md_spectral_render(l.ptr, r ? r.ptr : 0, l.length, rate, pp, out[0]!.ptr, out[1]?.ptr ?? 0, rp, cp, cols);
      if (ok === -2) throw new RangeError("The Spectral Attenuator takes clips up to five minutes at 48 kHz.");
      if (ok === -3) throw new RangeError(`The Spectral Attenuator needs about ${Math.ceil(spectralTableBytes(l.length, rate, p, r !== null) / 1e6)} MB for this clip and the browser could not give it. Nothing was rendered: try a shorter clip, Linked stereo or a narrower range.`);
      if (ok !== 1) throw new RangeError("The Spectral Attenuator's settings are out of range.");
      const v = new Float64Array(x.memory.buffer, rp, 13);
      const marks: { hz: number; db: number }[] = [];
      for (let k = 0; k < v[2]!; k++) marks.push({ hz: v[3 + k * 2]!, db: v[4 + k * 2]! });
      const pic = (k: number) => (cols > 0 ? new Uint8Array(x.memory.buffer, cp + k * one, one).slice() : new Uint8Array(0));
      return { kind: "spectral", peakDb: v[0]!, meanDb: v[1]!, marks, levelDb: v[11]!, removedPeak: v[12]!, cols, cut: pic(0), specIn: pic(1), specOut: pic(2) };
    } finally {
      x.md_free_f64(pp, 10);
      x.md_free_f64(rp, 13);
      x.md_free_bytes(cp, cn);
    }
  }

  /** Samples Delay rings on after its input at these settings (each repeat down to −60 dB). */
  delayTail(rate: number, p: DelayParams): number {
    const x = this.#x;
    const pp = x.md_alloc_f64(7);
    try {
      new Float64Array(x.memory.buffer, pp, 7).set(delayValues(p));
      return x.md_delay_tail(pp, rate);
    } finally {
      x.md_free_f64(pp, 7);
    }
  }

  /** Delay over one or two channels. The outputs are stereo and `delayTail` longer than the input. */
  delayRender(input: readonly EngineBuffer[], rate: number, p: DelayParams, out: readonly [EngineBuffer, EngineBuffer]): void {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const total = l.length + this.delayTail(rate, p);
    if ((r && r.length !== l.length) || out[0].length !== total || out[1].length !== total) throw new RangeError("Delay's output is the input plus its tail, in stereo.");
    const pp = x.md_alloc_f64(7);
    try {
      new Float64Array(x.memory.buffer, pp, 7).set(delayValues(p));
      const ok = x.md_delay_render(l.ptr, r ? r.ptr : 0, l.length, rate, pp, out[0].ptr, out[1].ptr);
      if (ok === -2) throw new RangeError("Delay takes a clip and its echoes up to ten minutes at 48 kHz.");
      if (ok !== 1) throw new RangeError("Delay's settings are out of range.");
    } finally {
      x.md_free_f64(pp, 7);
    }
  }

  /** Tape start over the first `start` and tape stop over the last `stop` samples, in place. */
  tape(buf: EngineBuffer, start: number, stop: number): void {
    const tmp = this.alloc(buf.length);
    try {
      this.write(tmp, this.read(buf));
      if (this.#x.md_tape(tmp.ptr, buf.length, start, stop, buf.ptr) !== 1) throw new RangeError("Tape start and stop need audio.");
    } finally {
      this.free(tmp);
    }
  }

  /** Play the samples backwards, in place. */
  reverse(buf: EngineBuffer): void {
    this.#x.md_reverse(buf.ptr, buf.length);
  }

  /** Flip the sign of every sample, in place. */
  invert(buf: EngineBuffer): void {
    this.#x.md_invert(buf.ptr, buf.length);
  }

  /** Bounce to `bits` (8, 12, 16 or 24) with seeded TPDF dither, in place; `side` 0 or 1 gives
   *  each side its own noise from the one seed. */
  requantize(buf: EngineBuffer, bits: number, seed: number, side: 0 | 1 = 0): void {
    const ok = this.#x.md_requantize(buf.ptr, buf.length, bits, seed, side);
    if (ok === -1) throw new RangeError("Dither's seed is a whole number from 0 to 9 000 trillion.");
    if (ok !== 1) throw new RangeError("Dither bounces to 8, 12, 16 or 24 bits.");
  }

  /** The Noise editor's spectrogram: `cols × rows` bytes (row 0 lowest), −120..0 dB as 0..255. */
  noiseSpectrogram(input: readonly EngineBuffer[], rate: number, cols: number, rows: number, fmin: number, fmax: number): Uint8Array<ArrayBuffer> {
    const x = this.#x;
    const len = cols * rows;
    const ptr = x.md_alloc_bytes(len);
    try {
      const ok = x.md_noise_spectrogram(input[0]!.ptr, input[1]?.ptr ?? 0, input[0]!.length, rate, cols, rows, fmin, fmax, ptr);
      if (ok === -3) throw new RangeError("The Noise editor's spectrogram needs more memory than there is.");
      if (ok !== 1) throw new RangeError("The spectrogram needs audio and a size.");
      return new Uint8Array(x.memory.buffer, ptr, len).slice();
    } finally {
      x.md_free_bytes(ptr, len);
    }
  }

  /** Smart-rider (owner's description, 2026-12-23): read a channel once. Null when it is empty
   *  or nearly silent. Free it with `smartFree`. */
  smartPrepare(input: readonly EngineBuffer[], rate: number): SmartPrepared | null {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const ptr = x.md_smart_prepare(l.ptr, r ? r.ptr : 0, l.length, rate);
    if (ptr === 0) return null;
    const out = x.md_alloc_f64(4);
    try {
      x.md_smart_info(ptr, out);
      const [ticks, tick, average, peak] = new Float64Array(x.memory.buffer, out, 4);
      return { ptr, rate, ticks: ticks!, tick: tick!, average: average!, peak: peak! };
    } finally {
      x.md_free_f64(out, 4);
    }
  }

  smartFree(p: SmartPrepared): void {
    this.#x.md_smart_free(p.ptr);
  }

  /** Run Smart-rider's stages over the channel `p` was read from: with `written`, those curves
   *  (a value per tick each) in place of the detectors' and the ride's. */
  smartRun(p: SmartPrepared, input: readonly EngineBuffer[], params: readonly number[], written?: { readonly curves: readonly Float32Array[]; readonly matchDb: number }): SmartRun {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    if (params.length !== 47) throw new RangeError(`Smart-rider takes 47 settings, got ${params.length}.`);
    const pp = x.md_alloc_f64(47);
    const cp = written ? x.md_alloc(6 * p.ticks) : 0;
    let run = 0;
    try {
      new Float64Array(x.memory.buffer, pp, 47).set(params);
      if (written) {
        const c = new Float32Array(x.memory.buffer, cp, 6 * p.ticks);
        written.curves.forEach((v, i) => c.set(v.subarray(0, p.ticks), i * p.ticks));
        run = x.md_smart_replay(p.ptr, l.ptr, r ? r.ptr : 0, l.length, pp, cp, written.matchDb);
      } else run = x.md_smart_run(p.ptr, l.ptr, r ? r.ptr : 0, l.length, pp);
      if (run === 0) throw new RangeError("Smart-rider's settings are out of range.");
      const sp = x.md_alloc_f64(12);
      x.md_smart_run_stats(run, sp);
      const st = new Float64Array(x.memory.buffer, sp, 12).slice();
      x.md_free_f64(sp, 12);
      const [bins, pieces, total] = [st[9]!, st[10]!, st[11]!];
      const stereo = r !== null;
      const subLen = Math.max(1, total * (stereo ? 2 : 1));
      const a = x.md_alloc(6 * p.ticks);
      const b = x.md_alloc(4 * bins);
      const c = x.md_alloc_f64(Math.max(1, 2 * pieces));
      const d = x.md_alloc(subLen);
      x.md_smart_run_read(run, a, b, c, d, stereo ? 1 : 0);
      const curves = new Float32Array(x.memory.buffer, a, 6 * p.ticks);
      const part = (i: number) => curves.slice(i * p.ticks, (i + 1) * p.ticks);
      const sh = new Float32Array(x.memory.buffer, b, 4 * bins);
      const line = (i: number) => sh.slice(i * bins, (i + 1) * bins);
      const out: SmartRun = {
        rate: p.rate, tick: p.tick, average: p.average, peak: p.peak,
        ride: part(0), ess: part(1), breath: part(2), click: part(3), pop: part(4), net: part(5),
        inLo: line(0), inHi: line(1), outLo: line(2), outHi: line(3),
        subAt: new Float64Array(x.memory.buffer, c, 2 * pieces).slice(), sub: new Float32Array(x.memory.buffer, d, total * (stereo ? 2 : 1)).slice(), stereo,
        matchDb: st[0]!, peakOut: st[1]!, swing: st[2]!, swingOut: st[3]!, under: { any: st[4]!, ess: st[5]!, breath: st[6]!, click: st[7]!, pop: st[8]! },
      };
      x.md_free(a, 6 * p.ticks);
      x.md_free(b, 4 * bins);
      x.md_free_f64(c, Math.max(1, 2 * pieces));
      x.md_free(d, subLen);
      return out;
    } finally {
      if (run) x.md_smart_run_free(run);
      x.md_free_f64(pp, 47);
      if (cp) x.md_free(cp, 6 * p.ticks);
    }
  }

  /** The gains a chain plays for a run: `edit` (dB per tick) is what the net gain lane adds. */
  smartTable(run: SmartRun, focus: readonly [number, number, number], edit: Float32Array | null): SmartTable {
    const x = this.#x;
    const nt = run.ride.length;
    const pieces = run.subAt.length / 2;
    const a = x.md_alloc(5 * nt);
    const f = x.md_alloc_f64(3);
    const e = edit ? x.md_alloc(nt) : 0;
    const c = x.md_alloc_f64(Math.max(1, 2 * pieces));
    const d = x.md_alloc(Math.max(1, run.sub.length));
    try {
      const v = new Float32Array(x.memory.buffer, a, 5 * nt);
      [run.ride, run.ess, run.breath, run.click, run.pop].forEach((q, i) => v.set(q, i * nt));
      new Float64Array(x.memory.buffer, f, 3).set(focus);
      if (edit) new Float32Array(x.memory.buffer, e, nt).set(edit);
      new Float64Array(x.memory.buffer, c, 2 * pieces).set(run.subAt);
      new Float32Array(x.memory.buffer, d, run.sub.length).set(run.sub);
      return { ptr: x.md_smart_table(run.rate, a, nt, f, e, run.matchDb, c, pieces, d, run.stereo ? run.sub.length / 2 : run.sub.length, run.stereo ? 1 : 0) };
    } finally {
      x.md_free(a, 5 * nt);
      x.md_free_f64(f, 3);
      if (edit) x.md_free(e, nt);
      x.md_free_f64(c, Math.max(1, 2 * pieces));
      x.md_free(d, Math.max(1, run.sub.length));
    }
  }

  smartTableFree(t: SmartTable): void {
    this.#x.md_smart_table_free(t.ptr);
  }

  /** A curve as breakpoints, as [sample, hundredths of a dB, …]: a point stays where the curve
   *  leaves the line between its neighbours by more than `tol` dB, never closer than 1 ms. */
  smartThin(v: Float32Array, tick: number, tol: number): number[] {
    const x = this.#x;
    if (v.length === 0) return [];
    const a = x.md_alloc(v.length);
    const o = x.md_alloc_f64(v.length);
    try {
      new Float32Array(x.memory.buffer, a, v.length).set(v);
      const n = x.md_smart_thin(a, v.length, tol, 2, o, v.length);
      const out: number[] = [];
      for (const t of new Float64Array(x.memory.buffer, o, n)) out.push(t * tick + (tick >> 1), Math.round(v[t]! * 100));
      return out;
    } finally {
      x.md_free(a, v.length);
      x.md_free_f64(o, v.length);
    }
  }

  /** Smart-rider in a chain's slot, playing `t` (null: it passes its input on). */
  chainSmart(c: ChainHandle, slot: number, t: SmartTable | null): void {
    this.#x.md_chain_set_smart(c, slot, t ? t.ptr : 0);
  }

  /** The fitted Smart-rider: run the Leveler at `level` (0 to 1) over a channel, ready to be read
   *  window by window. Null for an empty one. Free it with `fitFree`. */
  fitNew(input: readonly EngineBuffer[], rate: number, level: number): FitHandle | null {
    const ptr = this.#x.md_fit_new(input[0]!.ptr, input[1]?.ptr ?? 0, input[0]!.length, rate, level);
    return ptr === 0 ? null : { ptr, level };
  }

  fitFree(f: FitHandle): void {
    this.#x.md_fit_free(f.ptr);
  }

  /** Look through the next window; false once there is none left. */
  fitStep(f: FitHandle): boolean {
    return this.#x.md_fit_step(f.ptr) !== 0;
  }

  #fitInfo(f: FitHandle): Float64Array {
    const x = this.#x;
    const out = x.md_alloc_f64(11);
    try {
      x.md_fit_info(f.ptr, out);
      return new Float64Array(x.memory.buffer, out, 11).slice();
    } finally {
      x.md_free_f64(out, 11);
    }
  }

  fitWindows(f: FitHandle): number {
    return this.#fitInfo(f)[3]!;
  }

  /** What the windows gave, copied out. */
  fitRead(f: FitHandle): FitRun {
    const x = this.#x;
    const i = this.#fitInfo(f);
    const [samples, frames, ticks] = [i[0]!, i[1]!, i[2]!];
    const bins = Math.ceil(samples / FIT_BIN);
    const a = x.md_alloc(frames);
    const b = x.md_alloc(ticks);
    // A whole 32-bit word holds a bin's two 16-bit values.
    const c = x.md_alloc(bins);
    try {
      x.md_fit_read(f.ptr, a, b, c);
      const m = x.memory.buffer;
      return {
        samples, frames, depth: new Float32Array(m, a, frames).slice(), loud: new Float32Array(m, b, ticks).slice(), shape: new Int16Array(m, c, 2 * bins).slice(),
        level: f.level, windows: i[3]!, skipped: i[4]!, average: i[5]!, inLufs: i[6]!, inGainDb: i[7]!, limited: i[8] !== 0, outLufs: i[9]!, offsetDb: i[10]!,
      };
    } finally {
      x.md_free(a, frames);
      x.md_free(b, ticks);
      x.md_free(c, bins);
    }
  }

  /** The Leveler's gain in dB, a value a tick (about half a millisecond); none at 0. */
  fitLevel(run: Pick<FitRun, "loud" | "average">, rate: number, level: number): Float32Array {
    const x = this.#x;
    const n = run.loud.length;
    if (n === 0 || !(level > 0)) return new Float32Array(0);
    const a = x.md_alloc(n);
    const b = x.md_alloc(n);
    try {
      new Float32Array(x.memory.buffer, a, n).set(run.loud);
      x.md_fit_level(a, n, run.average, rate, level, b);
      return new Float32Array(x.memory.buffer, b, n).slice();
    } finally {
      x.md_free(a, n);
      x.md_free(b, n);
    }
  }

  /** The channel's whole gain in dB on `fitGrid`'s places: the dips, the Leveler's gain, and the
   *  stretches set by hand (`net_gain`: first and last sample, how many points, each one's sample
   *  and dB, on the channel's own samples). */
  fitNet(grid: Float32Array, level: Float32Array, rate: number, hand: readonly number[]): Float32Array {
    const x = this.#x;
    const a = x.md_alloc(grid.length);
    const b = x.md_alloc(level.length);
    const c = x.md_alloc_f64(hand.length);
    const o = x.md_alloc(grid.length);
    try {
      new Float32Array(x.memory.buffer, a, grid.length).set(grid);
      new Float32Array(x.memory.buffer, b, level.length).set(level);
      new Float64Array(x.memory.buffer, c, hand.length).set(hand);
      x.md_fit_net(a, grid.length, b, level.length, rate, c, hand.length, o);
      return new Float32Array(x.memory.buffer, o, grid.length).slice();
    } finally {
      x.md_free(a, grid.length);
      x.md_free(b, level.length);
      x.md_free_f64(c, hand.length);
      x.md_free(o, grid.length);
    }
  }

  /** Where a curve bends: the places whose straight lines keep within `tol` dB of it, never closer
   *  than `gap` values. */
  fitThin(v: Float32Array, tol: number, gap: number): Float64Array {
    const x = this.#x;
    const a = x.md_alloc(v.length);
    const o = x.md_alloc_f64(v.length);
    try {
      new Float32Array(x.memory.buffer, a, v.length).set(v);
      const n = x.md_smart_thin(a, v.length, tol, gap, o, v.length);
      return new Float64Array(x.memory.buffer, o, n).slice();
    } finally {
      x.md_free(a, v.length);
      x.md_free_f64(o, v.length);
    }
  }

  /** The rider's gain in dB from the dips after the dials: a value every 8 samples at
   *  48 kHz, the first `FIT_GRID_LEAD` before the channel's first sample. */
  fitGrid(shape: Float32Array, samples: number): Float32Array {
    const x = this.#x;
    const n = x.md_fit_grid_len(samples);
    const a = x.md_alloc(shape.length);
    const b = x.md_alloc(n);
    try {
      new Float32Array(x.memory.buffer, a, shape.length).set(shape);
      x.md_fit_grid(a, shape.length, samples, b);
      return new Float32Array(x.memory.buffer, b, n).slice();
    } finally {
      x.md_free(a, shape.length);
      x.md_free(b, n);
    }
  }

  /** What a chain plays on a channel that starts at the song's sample `origin`: `fitNet`'s gain. */
  fitTable(rate: number, origin: number, net: Float32Array): FitTable {
    const x = this.#x;
    const a = x.md_alloc(net.length);
    try {
      new Float32Array(x.memory.buffer, a, net.length).set(net);
      return { fit: x.md_fit_table(rate, origin, a, net.length) };
    } finally {
      x.md_free(a, net.length);
    }
  }

  fitTableFree(t: FitTable): void {
    this.#x.md_fit_table_free(t.fit);
  }

  /** The fitted Smart-rider in a chain's slot, playing `t` (null: it passes its input on). */
  chainFit(c: ChainHandle, slot: number, t: FitTable | null): void {
    this.#x.md_chain_set_fit(c, slot, t ? t.fit : 0);
  }

  /** The song sample the chain's next input starts at. */
  chainAt(c: ChainHandle, at: number): void {
    this.#x.md_chain_at(c, at);
  }

  /** Smart-rider's analysis (pp. 67–69) over a mono sum of one or two channels: the events it
   *  would ride, each a trapezoid at unit strength in samples of the input. */
  riderAnalyse(input: readonly EngineBuffer[], rate: number, p: RiderDetectors): RiderEvent[] {
    const x = this.#x;
    const l = input[0]!;
    const r = input[1] ?? null;
    const pp = x.md_alloc_f64(8);
    let cap = 1024;
    try {
      new Float64Array(x.memory.buffer, pp, 8).set([p.transients.on ? 1 : 0, p.transients.sensitivity, p.nontonal.on ? 1 : 0, p.nontonal.sensitivity, p.tonal.on ? 1 : 0, p.tonal.sensitivity, p.relative ? 1 : 0, p.tails ? 1 : 0]);
      for (;;) {
        const out = x.md_alloc_f64(cap * 6);
        try {
          const count = x.md_rider_analyse(l.ptr, r ? r.ptr : 0, l.length, rate, pp, out, cap);
          if (count > cap) {
            cap = count;
            continue;
          }
          const v = new Float64Array(x.memory.buffer, out, count * 6);
          const kinds = ["pop", "click", "sibilant", "breath", "phrase", "tail"] as const;
          const list: RiderEvent[] = [];
          // Times are whole samples from the engine; rounded once here so nothing downstream sees a fraction.
          for (let i = 0; i < count; i++) list.push({ kind: kinds[v[i * 6]!]!, lead: Math.round(v[i * 6 + 1]!), start: Math.round(v[i * 6 + 2]!), end: Math.round(v[i * 6 + 3]!), tail: Math.round(v[i * 6 + 4]!), depthDb: v[i * 6 + 5]! });
          return list;
        } finally {
          x.md_free_f64(out, cap * 6);
        }
      }
    } finally {
      x.md_free_f64(pp, 8);
    }
  }

  /** PAN+'s binaural render after the owner's artifact (pp. 71–72): one input (a mono channel) or
   *  two (a stereo channel's sides, as two virtual speakers `spread` apart) along a path of places
   *  into the two ears. Each output holds the input's length plus `binauralReach`. */
  binauralRender(inputs: readonly EngineBuffer[], rate: number, params: BinauralParams, path: readonly { readonly at: number; readonly az: number; readonly el: number; readonly dist: number }[], outL: EngineBuffer, outR: EngineBuffer): void {
    const x = this.#x;
    const count = path.length;
    const [l, r] = inputs;
    if (!l || inputs.length > 2) throw new RangeError("A binaural render takes one or two inputs.");
    if (count === 0) throw new RangeError("A binaural render needs a place.");
    const n = r ? Math.min(l.length, r.length) : l.length;
    const pp = x.md_alloc_f64(count * 4);
    const pv = x.md_alloc_f64(BINAURAL_PARAMS);
    try {
      const v = new Float64Array(x.memory.buffer, pp, count * 4);
      path.forEach((q, i) => v.set([q.at, q.az, q.el, q.dist], i * 4));
      new Float64Array(x.memory.buffer, pv, BINAURAL_PARAMS).set(binauralValues(params));
      const code = x.md_binaural_render(l.ptr, r ? r.ptr : 0, n, rate, pv, pp, count, outL.ptr, outR.ptr, Math.min(outL.length, outR.length));
      if (code !== 0) throw new RangeError(BINAURAL_REFUSALS[code] ?? "The binaural render could not run.");
    } finally {
      x.md_free_f64(pp, count * 4);
      x.md_free_f64(pv, BINAURAL_PARAMS);
    }
  }

  /** How many samples a binaural render runs past its input (the room's tail). */
  binauralReach(rate: number, params: BinauralParams): number {
    const x = this.#x;
    const pv = x.md_alloc_f64(BINAURAL_PARAMS);
    try {
      new Float64Array(x.memory.buffer, pv, BINAURAL_PARAMS).set(binauralValues(params));
      const reach = x.md_binaural_reach(rate, pv);
      if (reach === 0) throw new RangeError("The binaural render cannot work out its room's tail at that rate with those settings.");
      return reach;
    } finally {
      x.md_free_f64(pv, BINAURAL_PARAMS);
    }
  }

  /** What PAN+'s window reads for a place (the artifact's `shapeMeta`): the interaural delay in
   *  µs, the front/back difference in dB, and the ears' level difference (left minus right) and
   *  mean in dB at the 48 frequencies of `binauralMetaFreqs`. */
  binauralMeta(rate: number, params: BinauralParams, place: { readonly az: number; readonly el: number; readonly dist: number }): BinauralMeta {
    const x = this.#x;
    const pv = x.md_alloc_f64(BINAURAL_PARAMS);
    const po = x.md_alloc_f64(98);
    try {
      new Float64Array(x.memory.buffer, pv, BINAURAL_PARAMS).set(binauralValues(params));
      if (!x.md_binaural_meta(rate, pv, place.az, place.el, place.dist, po)) throw new RangeError("PAN+ cannot read that place.");
      const o = new Float64Array(x.memory.buffer, po, 98);
      return { itdUs: o[0]!, fbc: o[1]!, ild: Array.from(o.subarray(2, 50)), col: Array.from(o.subarray(50, 98)) };
    } finally {
      x.md_free_f64(pv, BINAURAL_PARAMS);
      x.md_free_f64(po, 98);
    }
  }

  /** The 48 frequencies `binauralMeta` reads, 100 Hz to 16 kHz, even in pitch. */
  binauralMetaFreqs(): number[] {
    return Array.from({ length: 48 }, (_, i) => this.#x.md_binaural_meta_freq(i));
  }

  /** The interaural cross-correlation of two ears below about 6 kHz (the artifact's `iacc`): 1
   *  for one sound in both, towards 0 for unrelated ones. */
  iacc(l: EngineBuffer, r: EngineBuffer, rate: number): number {
    return this.#x.md_iacc(l.ptr, r.ptr, Math.min(l.length, r.length), rate);
  }

  /** The binaural stand-in's state for one channel (its delay line and head-shadow filters). */
  standinNew(rate: number): StandinHandle {
    return this.#x.md_standin_new(rate) as StandinHandle;
  }

  standinFree(s: StandinHandle): void {
    this.#x.md_standin_free(s);
  }

  standinReset(s: StandinHandle): void {
    this.#x.md_standin_reset(s);
  }

  /** Add a mono channel into the mix through the stand-in (time and level differences between
   *  the ears with head shadow, design chat p. 80), its place read from the path. */
  standinAdd(s: StandinHandle, mixL: EngineBuffer, mixR: EngineBuffer, x: EngineBuffer, gain: number, from: number, path: readonly { readonly at: number; readonly az: number; readonly el: number; readonly dist: number }[]): void {
    const e = this.#x;
    const n = Math.min(mixL.length, mixR.length, x.length);
    const count = path.length;
    const pp = count ? e.md_alloc_f64(count * 4) : 0;
    try {
      if (count) {
        const v = new Float64Array(e.memory.buffer, pp, count * 4);
        path.forEach((q, i) => v.set([q.at, q.az, q.el, q.dist], i * 4));
      }
      e.md_standin_add(s, mixL.ptr, mixR.ptr, x.ptr, n, gain, from, pp, count);
    } finally {
      if (count) e.md_free_f64(pp, count * 4);
    }
  }

  /** Pass a channel from one binaural rendering to another while it plays: `old`, which starts at
   *  project sample `from`, becomes `neu` over the switch time (20 ms) from project sample `at`. */
  switchFade(old: EngineBuffer, neu: EngineBuffer, from: number, at: number, rate: number): void {
    this.#x.md_switch_fade(old.ptr, neu.ptr, Math.min(old.length, neu.length), from, at, rate);
  }

  /** How many samples a binaural switch takes at a rate. */
  switchLength(rate: number): number {
    return this.#x.md_switch_len(rate);
  }

  /** How far a switch that began at sample `at` has gone at sample `t`, 0 to 1 on the curve
   *  `switchFade` uses. */
  switchWeight(t: number, at: number, rate: number): number {
    return this.#x.md_switch_weight(t, at, rate);
  }

  /** Fold a stereo pair to mono in place (the Mono format). */
  monoFold(l: EngineBuffer, r: EngineBuffer): void {
    this.#x.md_mono_fold(l.ptr, r.ptr, Math.min(l.length, r.length));
  }

  /** Add one channel into a bounce through PAN+'s panner after the owner's PAN+ artifact. `l` and
   *  `r` are the channel's sides (one buffer for a mono channel). A pan lane's points move its
   *  position sample by sample; `laneFold` ties the fold to the lane (null: the fold stays). */
  pannerAdd(mixL: EngineBuffer, mixR: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, stereo: boolean, bounce: "mono" | "stereo", s: PannerSettings, from: number, lane: readonly { readonly at: number; readonly db: number }[] = [], laneFold: number | null = null): void {
    if (mixL === mixR) throw new RangeError("The bounce needs two separate sides.");
    if (mixL === l || mixL === r || mixR === l || mixR === r) throw new RangeError("A channel cannot be added into its own audio.");
    const n = Math.min(mixL.length, mixR.length, l.length, r.length);
    const x = this.#x;
    const sp = x.md_alloc_f64(7);
    const lp = lane.length ? x.md_alloc_f64(lane.length * 2) : 0;
    try {
      new Float64Array(x.memory.buffer, sp, 7).set([s.pan, s.law, s.ms, s.gl, s.gr, s.fold, s.keep]);
      if (lp) {
        const v = new Float64Array(x.memory.buffer, lp, lane.length * 2);
        lane.forEach((q, i) => {
          v[i * 2] = q.at;
          v[i * 2 + 1] = q.db;
        });
      }
      x.md_panner_add(mixL.ptr, mixR.ptr, l.ptr, r.ptr, n, gain, stereo ? 1 : 0, bounce === "mono" ? 1 : 0, sp, from, lp, lane.length, laneFold ?? Number.NaN);
    } finally {
      x.md_free_f64(sp, 7);
      if (lp) x.md_free_f64(lp, lane.length * 2);
    }
  }

  /** The Stereo bounce's width in place: its side scaled by `w` (0 to 2). */
  width(l: EngineBuffer, r: EngineBuffer, w: number): void {
    if (l === r) throw new RangeError("Width needs two separate sides.");
    this.#x.md_width(l.ptr, r.ptr, Math.min(l.length, r.length), w);
  }

  /** What a stereo channel's fold keeps and loses over a stretch, to sum over the song. */
  foldEnergy(l: EngineBuffer, r: EngineBuffer, fold: number): [number, number] {
    const x = this.#x;
    const out = x.md_alloc_f64(2);
    try {
      x.md_fold_energy(l.ptr, r.ptr, Math.min(l.length, r.length), fold, out);
      const v = new Float64Array(x.memory.buffer, out, 2);
      return [v[0]!, v[1]!];
    } finally {
      x.md_free_f64(out, 2);
    }
  }

  /** Keep level's lift (1 to 2) from a song's fold energies. */
  keepGain(eT: number, eA: number): number {
    return this.#x.md_keep_gain(eT, eA);
  }

  /** The binaural angle a pan lane's value gives under Link: linked (1) or offset (2) from where
   *  the channel rests, within the pan range in degrees. */
  panPlusAz(p: number, mode: 1 | 2, range: number, restAz: number, restPan: number): number {
    return this.#x.md_panplus_az(p, mode, range, restAz, restPan);
  }

  /** The pan a binaural angle gives under Link, the way back from `panPlusAz`. */
  panPlusPan(az: number, mode: 1 | 2, range: number, restAz: number, restPan: number): number {
    return this.#x.md_panplus_pan(az, mode, range, restAz, restPan);
  }

  /** The Binaural format's weights for a channel: its fold's (with the √½ that reaches both ears),
   *  its stereo's and its render's. */
  binauralWeights(stereo: boolean, t: number, blend: { readonly m: number; readonly s: number; readonly b: number }): { fold: number; stereo: number; render: number } {
    const x = this.#x;
    const out = x.md_alloc_f64(3);
    try {
      x.md_bin_weights(stereo ? 1 : 0, t, blend.m, blend.s, blend.b, out);
      const v = new Float64Array(x.memory.buffer, out, 3);
      return { fold: v[0]!, stereo: v[1]!, render: v[2]! };
    } finally {
      x.md_free_f64(out, 3);
    }
  }

  /** Samples the Hall's tail adds after its input. */
  reverbTail(decayS: number, predelayMs: number, rate: number): number {
    return this.#x.md_reverb_tail(decayS, predelayMs, rate);
  }

  /** Render the Hall (rendered path) over a stereo input; the outputs are the input plus the tail long. */
  reverbRender(inL: EngineBuffer, inR: EngineBuffer, outL: EngineBuffer, outR: EngineBuffer, rate: number, r: { decayS: number; density: number; predelayMs: number; mix: number; seed: number }): void {
    if (!Number.isSafeInteger(r.seed) || r.seed < 0) throw new RangeError(`The seed must be a whole number from 0 to 2^53 − 1, got ${r.seed}.`);
    const status = this.#x.md_reverb_render(inL.ptr, inR.ptr, inL.length, outL.ptr, outR.ptr, outL.length, rate, r.decayS, r.density, r.predelayMs, r.mix, BigInt(r.seed));
    if (status !== 0) throw new RangeError("The reverb's output must be its input plus the tail long.");
  }

  /** Make Reverb's blended four-engine response from `QUAD_PARAMS` numbers (the order of
   *  `modules::quad::from_params`). Free it with `quadFree`. */
  quadPrepare(values: readonly number[], seed: number, rate: number): QuadHandle {
    if (values.length !== QUAD_PARAMS) throw new RangeError(`Reverb's engines take ${QUAD_PARAMS} numbers, got ${values.length}.`);
    if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError(`The seed must be a whole number from 0 to 2^53 − 1, got ${seed}.`);
    const x = this.#x;
    const pp = x.md_alloc_f64(QUAD_PARAMS);
    try {
      new Float64Array(x.memory.buffer, pp, QUAD_PARAMS).set(values);
      const h = x.md_quad_prepare(pp, QUAD_PARAMS, BigInt(seed), rate);
      if (h === 0) throw new RangeError("Reverb's engine settings do not read.");
      return h as QuadHandle;
    } finally {
      x.md_free_f64(pp, QUAD_PARAMS);
    }
  }

  /** Samples the prepared reverb adds after its input. */
  quadTail(h: QuadHandle): number {
    return this.#x.md_quad_tail(h);
  }

  /** Render through the prepared reverb; the outputs are the input plus the tail long. */
  quadRender(h: QuadHandle, inL: EngineBuffer, inR: EngineBuffer, outL: EngineBuffer, outR: EngineBuffer): void {
    if (this.#x.md_quad_render(h, inL.ptr, inR.ptr, inL.length, outL.ptr, outR.ptr, outL.length) !== 0) throw new RangeError("The reverb's output must be its input plus the tail long.");
  }

  quadFree(h: QuadHandle): void {
    this.#x.md_quad_free(h);
  }

  /** Run `f` with the Quad Reverb's settings in the engine's memory. */
  #withReverbQuad<T>(p: ReverbQuadParams, f: (pp: number) => T): T {
    const x = this.#x;
    const values = reverbQuadValues(p);
    const pp = x.md_alloc_f64(REVERB_Q_PARAMS);
    try {
      new Float64Array(x.memory.buffer, pp, REVERB_Q_PARAMS).set(values);
      return f(pp);
    } finally {
      x.md_free_f64(pp, REVERB_Q_PARAMS);
    }
  }

  /** One of the Quad Reverb's engines' responses (0 Room, 1 Hall, 2 Plate, 3 Space) at these
   *  settings. A Space made from a file takes the file's two sides, at the rate. Free it with
   *  `reverbQuadIrFree`. */
  reverbQuadIr(e: 0 | 1 | 2 | 3, p: ReverbQuadParams, rate: number, file?: readonly [EngineBuffer, EngineBuffer]): ReverbQuadIrHandle {
    if (file && file[0].length !== file[1].length) throw new RangeError("A file's two sides must be the same length.");
    const h = this.#withReverbQuad(p, (pp) => this.#x.md_reverb_quad_ir(e, pp, REVERB_Q_PARAMS, rate, file ? file[0].ptr : 0, file ? file[1].ptr : 0, file ? file[0].length : 0));
    if (h === 0) throw new RangeError(p.space.lib === REVERB_Q_FILE && e === 3 && !file ? "The Space is made from a file, and the file is not there." : "Reverb's settings are out of range.");
    return h as ReverbQuadIrHandle;
  }

  reverbQuadIrFree(h: ReverbQuadIrHandle): void {
    this.#x.md_reverb_quad_ir_free(h);
  }

  /** Negotiate the four engines' responses (Room, Hall, Plate, Space, each made at these settings
   *  and rate) and blend them. Free it with `reverbQuadFree`. */
  reverbQuadPrepare(irs: readonly [ReverbQuadIrHandle, ReverbQuadIrHandle, ReverbQuadIrHandle, ReverbQuadIrHandle], p: ReverbQuadParams, rate: number): ReverbQuadHandle {
    const h = this.#withReverbQuad(p, (pp) => this.#x.md_reverb_quad_prepare(irs[0], irs[1], irs[2], irs[3], pp, REVERB_Q_PARAMS, rate));
    if (h === 0) throw new RangeError("Those responses were not made from these settings.");
    return h as ReverbQuadHandle;
  }

  /** What the window draws from a prepared blend: how the engines agree, and each one's energy
   *  over age. */
  reverbQuadReport(h: ReverbQuadHandle): ReverbQuadReport {
    const x = this.#x;
    const op = x.md_alloc_f64(REVERB_Q_REPORT);
    try {
      if (x.md_reverb_quad_report(h, op) !== 0) throw new RangeError("That reverb is not prepared.");
      const v = Array.from(new Float64Array(x.memory.buffer, op, REVERB_Q_REPORT));
      const grid = (at: number) => [0, 1, 2, 3].map((a) => v.slice(at + 4 * a, at + 4 * a + 4));
      return { rho: grid(0), lag: grid(16), pol: grid(32), impulse: [0, 1, 2, 3].map((e) => v.slice(48 + REVERB_Q_AGE_BINS * e, 48 + REVERB_Q_AGE_BINS * (e + 1))) };
    } finally {
      x.md_free_f64(op, REVERB_Q_REPORT);
    }
  }

  /** Samples the prepared reverb adds after its input at these settings (the output stage may
   *  differ from the ones it was prepared with; nothing else may). */
  reverbQuadTail(h: ReverbQuadHandle, p: ReverbQuadParams): number {
    const n = this.#withReverbQuad(p, (pp) => this.#x.md_reverb_quad_tail(h, pp, REVERB_Q_PARAMS));
    if (n < 0) throw new RangeError("That reverb was prepared from other settings.");
    return n;
  }

  /** Render a stereo input through the prepared reverb: the outputs are the input plus
   *  `reverbQuadTail` long; `wet`, when given (as long), takes the reverb alone at its level in
   *  the mix. */
  reverbQuadRender(h: ReverbQuadHandle, p: ReverbQuadParams, inL: EngineBuffer, inR: EngineBuffer, outL: EngineBuffer, outR: EngineBuffer, wet?: readonly [EngineBuffer, EngineBuffer]): void {
    if (inR.length !== inL.length) throw new RangeError("Reverb's two input channels are as long as each other.");
    if (outR.length !== outL.length || (wet && (wet[0].length !== outL.length || wet[1].length !== outL.length))) throw new RangeError("Reverb's outputs are all as long as the input and its tail.");
    const st = this.#withReverbQuad(p, (pp) => this.#x.md_reverb_quad_render(h, pp, REVERB_Q_PARAMS, inL.ptr, inR.ptr, inL.length, outL.ptr, outR.ptr, outL.length, wet ? wet[0].ptr : 0, wet ? wet[1].ptr : 0));
    if (st === 1) throw new RangeError("That reverb was prepared from other settings.");
    if (st === 3) throw new RangeError("There is not enough memory to render this Reverb: its response is too long at this sample rate.");
    if (st !== 0) throw new RangeError("The reverb's outputs must be its input plus the tail long, apart from the input and each other.");
  }

  reverbQuadFree(h: ReverbQuadHandle): void {
    this.#x.md_reverb_quad_free(h);
  }

  /** The Reverb window's stage over `span` samples from the input's start (display only): the
   *  input's band powers, column by column, and each engine's reverb estimated from its
   *  response (`modules::reverb_quad::stage`), each `cols × REVERB_Q_STAGE_BANDS`, not weighed. */
  reverbQuadStage(h: ReverbQuadHandle, rate: number, inL: EngineBuffer, inR: EngineBuffer, span: number): ReverbQuadStage {
    if (inR.length !== inL.length || inL.length === 0) throw new RangeError("The stage reads two input channels as long as each other.");
    const x = this.#x;
    const cols = x.md_reverb_quad_stage_cols(span, rate);
    const step = x.md_reverb_quad_stage_step(span, rate);
    if (cols === 0 || step === 0) throw new RangeError("The stage is drawn at a project's rate.");
    const plane = cols * REVERB_Q_STAGE_BANDS;
    const out = this.alloc(5 * plane);
    try {
      const st = x.md_reverb_quad_stage(h, inL.ptr, inR.ptr, inL.length, span, out.ptr, out.length);
      if (st === 1) throw new RangeError("That reverb is not prepared.");
      if (st !== 0) throw new RangeError("The stage could not be drawn.");
      const all = this.read(out);
      return { cols, step, dry: all.slice(0, plane), stems: [1, 2, 3, 4].map((e) => all.slice(e * plane, (e + 1) * plane)) };
    } finally {
      this.free(out);
    }
  }

  /** The Space view's picture of its captured response: `REVERB_Q_SPACE_PEAKS` peaks (the
   *  loudest 1) and its length in seconds. A library space is 0 to 4, made at the rate; a file
   *  (`REVERB_Q_FILE`) gives its two sides at the rate. */
  reverbQuadSpacePeaks(lib: number, rate: number, file?: readonly [EngineBuffer, EngineBuffer]): { readonly peaks: Float64Array<ArrayBuffer>; readonly seconds: number } {
    const x = this.#x;
    const op = x.md_alloc_f64(REVERB_Q_SPACE_PEAKS);
    try {
      const n = file ? Math.min(file[0].length, file[1].length) : 0;
      const s = x.md_reverb_quad_space_peaks(lib, rate, file ? file[0].ptr : 0, file ? file[1].ptr : 0, n, op);
      if (s < 0) throw new RangeError(lib === REVERB_Q_FILE ? "The Space's impulse response is not there." : "That space is not in the library.");
      return { peaks: new Float64Array(x.memory.buffer, op, REVERB_Q_SPACE_PEAKS).slice(), seconds: s };
    } finally {
      x.md_free_f64(op, REVERB_Q_SPACE_PEAKS);
    }
  }

  /** Make `out` as loud as `input` (BS.1770): every short-term (3 s) window, or the whole clip
   *  as one gain. The right channels are both given or both null. */
  loudMatch(inL: EngineBuffer, inR: EngineBuffer | null, outL: EngineBuffer, outR: EngineBuffer | null, rate: number, over: "short-term" | "whole"): void {
    const n = Math.min(inL.length, outL.length, inR?.length ?? Infinity, outR?.length ?? Infinity);
    if (this.#x.md_loud_match(inL.ptr, inR?.ptr ?? 0, outL.ptr, outR?.ptr ?? 0, n, rate, over === "whole" ? 1 : 0) !== 0) throw new RangeError("Loudness matching needs both sides stereo or both mono, at a project's rate.");
  }

  /** The Saturator demo's loudness line: short-term loudness (3 s windows) per 100 ms block in
   *  LUFS (−200 for silence) and the gated integrated loudness (−200 when none), BS.1770 with
   *  the channels' powers summed (`r` null for one channel). */
  loudnessSeries(l: EngineBuffer, r: EngineBuffer | null, rate: number): { readonly st: Float32Array<ArrayBuffer>; readonly int: number; readonly block: number } {
    const x = this.#x;
    const n = r ? Math.min(l.length, r.length) : l.length;
    // The block comes from the engine, the one place it is worked out (rule 1).
    const block = x.md_loudness_block(rate);
    if (block === 0) throw new RangeError("The loudness is measured at a project's rate, 8 to 384 kHz.");
    const cap = Math.max(1, Math.floor(n / block));
    const st = this.alloc(cap);
    try {
      const ip = x.md_alloc_f64(1);
      try {
        const got = x.md_loudness_series(l.ptr, r ? r.ptr : 0, n, rate, st.ptr, cap, ip);
        // Shorter than one block is no blocks; anything else that comes back empty was refused.
        if (got === 0 && n >= block) throw new RangeError("The loudness could not be measured: the buffers overlap or do not fit.");
        const int = new Float64Array(x.memory.buffer, ip, 1)[0]!;
        return { st: this.read(st).slice(0, Math.min(got, cap)), int: got > 0 ? int : -200, block };
      } finally {
        x.md_free_f64(ip, 1);
      }
    } finally {
      this.free(st);
    }
  }

  sine(i: number, freq: number, rate: number): number {
    return this.#x.md_sine(i, freq, rate);
  }
}

/** A prepared four-engine Reverb response in the engine's memory. */
export type QuadHandle = number & { readonly __quad: unique symbol };
/** How many numbers Reverb's four engines take. */
export const QUAD_PARAMS = 36;

/** A Quad Reverb engine's response, and a prepared blend, in the engine's memory. */
export type ReverbQuadIrHandle = number & { readonly __rqir: unique symbol };
export type ReverbQuadHandle = number & { readonly __rq: unique symbol };
/** Numbers in the Quad Reverb's settings (`modules::reverb_quad::from_params`). */
export const REVERB_Q_PARAMS = 113;
/** The first numbers, which a blend depends on; the rest are the output stage. */
export const REVERB_Q_IR_PARAMS = 106;
/** Where each engine's own settings sit, and the macros every engine hears. */
export const REVERB_Q_ENGINE_AT: readonly (readonly [number, number])[] = [[0, 7], [7, 14], [14, 24], [24, 36]];
export const REVERB_Q_MACROS_AT: readonly [number, number] = [102, 104];
/** The Space's library index for a file. */
export const REVERB_Q_FILE = 5;
export const REVERB_Q_AGE_BINS = 110;
export const REVERB_Q_REPORT = 48 + 4 * REVERB_Q_AGE_BINS;
/** The stage's bands (40 Hz to 16 kHz) and the Space view's peaks (`modules::reverb_quad`). */
export const REVERB_Q_STAGE_BANDS = 64;
export const REVERB_Q_SPACE_PEAKS = 300;

/** The Reverb window's stage (display only): `cols` columns, `step` samples apart, column `c`
 *  centred on sample `c × step` of the input; the input's band powers and each engine's reverb
 *  (Room, Hall, Plate, Space, not weighed), each `cols × REVERB_Q_STAGE_BANDS`, band 0 lowest. */
export interface ReverbQuadStage {
  readonly cols: number;
  readonly step: number;
  readonly dry: Float32Array<ArrayBuffer>;
  readonly stems: readonly Float32Array<ArrayBuffer>[];
}

/** The Reverb after the owner's Quad Reverb artifact, in the artifact's ranges (see
 *  `modules::reverb_quad::from_params`). Shares are per node, in the engines' order Room, Hall,
 *  Plate, Space; `order` is the priority for Carve; `space.lib` is 0 to 4 in the library's order,
 *  5 a file. */
export interface ReverbQuadParams {
  readonly room: { readonly size: number; readonly absorb: number; readonly spread: number; readonly sx: number; readonly sy: number; readonly lx: number; readonly ly: number };
  readonly hall: { readonly decayS: number; readonly density: number; readonly motion: number; readonly low: number; readonly high: number; readonly buildMs: number; readonly seed: number };
  readonly plate: { readonly spring: boolean; readonly decayS: number; readonly tone: number; readonly splash: number; readonly colour: number; readonly dx: number; readonly dy: number; readonly px: number; readonly py: number; readonly seed: number };
  readonly space: { readonly lib: number; readonly trimStart: number; readonly trimEnd: number; readonly env: readonly number[]; readonly stretch: number; readonly pitch: number; readonly tone: number; readonly swell: number; readonly seed: number };
  readonly bal: { readonly x: number; readonly y: number };
  readonly trim: readonly number[];
  readonly mute: readonly boolean[];
  readonly solo: readonly boolean[];
  readonly order: readonly number[];
  readonly age: readonly (readonly number[])[];
  readonly freq: readonly (readonly number[])[];
  readonly size: number;
  readonly tone: number;
  readonly carve: number;
  readonly align: boolean;
  readonly clarity: number;
  readonly holdMs: number;
  readonly lowCut: number;
  readonly highCut: number;
  readonly width: number;
  readonly preMs: number;
  readonly mix: number;
}

/** How a prepared blend's engines agree (each 4×4, row by row: the strongest correlation over
 *  their first 0.4 s, 100–800 Hz, its lag in samples and its polarity), and each engine's energy
 *  over age (110 bins, 5 ms to 20 s). */
export interface ReverbQuadReport {
  readonly rho: readonly (readonly number[])[];
  readonly lag: readonly (readonly number[])[];
  readonly pol: readonly (readonly number[])[];
  readonly impulse: readonly (readonly number[])[];
}

/** The Quad Reverb's settings as the engine reads them, in `modules::reverb_quad::from_params`
 *  order. */
export function reverbQuadValues(p: ReverbQuadParams): number[] {
  const bit = (b: boolean) => (b ? 1 : 0);
  const { room: r, hall: h, plate: pl, space: sp } = p;
  const four = (a: readonly number[], what: string) => {
    if (a.length !== 4) throw new RangeError(`${what} has one number per engine.`);
    return a;
  };
  const nodes = (a: readonly (readonly number[])[], what: string) => {
    if (a.length !== 6) throw new RangeError(`${what} has six nodes.`);
    return a.flatMap((n) => four(n, what));
  };
  const v = [
    r.size, r.absorb, r.spread, r.sx, r.sy, r.lx, r.ly,
    h.decayS, h.density, h.motion, h.low, h.high, h.buildMs, h.seed,
    bit(pl.spring), pl.decayS, pl.tone, pl.splash, pl.colour, pl.dx, pl.dy, pl.px, pl.py, pl.seed,
    sp.lib, sp.trimStart, sp.trimEnd, ...four(sp.env, "The Space's envelope"), sp.stretch, sp.pitch, sp.tone, sp.swell, sp.seed,
    p.bal.x, p.bal.y,
    ...four(p.trim, "Trim"), ...four(p.mute.map(bit), "Mute"), ...four(p.solo.map(bit), "Solo"), ...four(p.order, "The priority order"),
    ...nodes(p.age, "The age territory"), ...nodes(p.freq, "The frequency territory"),
    p.size, p.tone,
    p.carve, bit(p.align), p.clarity, p.holdMs, p.lowCut, p.highCut, p.width, p.preMs, p.mix,
  ];
  if (v.length !== REVERB_Q_PARAMS) throw new RangeError("Reverb's settings did not pack.");
  return v;
}

/** A channel the fitted Smart-rider is reading, in the engine's memory. */
export interface FitHandle {
  readonly ptr: number;
  readonly level: number;
}

/** What a chain plays for the fitted Smart-rider, in the engine's memory. */
export interface FitTable {
  readonly fit: number;
}

/** Samples a waveform bin of the fitted Smart-rider's window holds, and how many values of the
 *  rider's gain (one every 8 samples at 48 kHz) lie before the channel's first sample. */
export const FIT_BIN = 16;
export const FIT_GRID_LEAD = 30;

/** What the fitted Smart-rider found on a channel: how far each 5 ms goes down before the dials,
 *  what the Leveler reads, and the figures. */
export interface FitRun {
  /** The Leveler's strength it was read with. */
  readonly level: number;
  /** Samples at 48 kHz, and frames. */
  readonly samples: number;
  readonly frames: number;
  readonly depth: Float32Array;
  /** Momentary loudness (LUFS) a tick, and the channel's average. */
  readonly loud: Float32Array;
  readonly average: number;
  /** The lowest and highest sample of each bin of the channel as it came in, as 16-bit fractions. */
  readonly shape: Int16Array;
  readonly windows: number;
  readonly skipped: number;
  /** What the rider was given, and how it was brought to -23 LUFS. */
  readonly inLufs: number;
  readonly inGainDb: number;
  readonly limited: boolean;
  readonly outLufs: number;
  readonly offsetDb: number;
}

/** A channel Smart-rider has read (owner's description, 2026-12-23), in the engine's memory. */
export interface SmartPrepared {
  readonly ptr: number;
  readonly rate: number;
  /** Ticks of about half a millisecond, and the samples in one. */
  readonly ticks: number;
  readonly tick: number;
  /** The channel's average loudness, LUFS, and its peak. */
  readonly average: number;
  readonly peak: number;
}

/** The gains a chain plays for Smart-rider, in the engine's memory. */
export interface SmartTable {
  readonly ptr: number;
}

/** What Smart-rider's settings made of a channel: each stage in dB per tick, the net gain, the
 *  waveforms (two ticks a bin) before and after, the sub band where a pop is, and the figures. */
export interface SmartRun {
  readonly rate: number;
  readonly tick: number;
  readonly average: number;
  readonly peak: number;
  readonly ride: Float32Array;
  readonly ess: Float32Array;
  readonly breath: Float32Array;
  readonly click: Float32Array;
  readonly pop: Float32Array;
  readonly net: Float32Array;
  readonly inLo: Float32Array;
  readonly inHi: Float32Array;
  readonly outLo: Float32Array;
  readonly outHi: Float32Array;
  readonly subAt: Float64Array;
  readonly sub: Float32Array;
  readonly stereo: boolean;
  readonly matchDb: number;
  readonly peakOut: number;
  readonly swing: number;
  readonly swingOut: number;
  /** Share of the time (0 to 1) under any dip of more than half a dB, and under each. */
  readonly under: { readonly any: number; readonly ess: number; readonly breath: number; readonly click: number; readonly pop: number };
}

/** Smart-rider's detector switches and Sensitivities (0 to 1). */
export interface RiderDetectors {
  readonly transients: { readonly on: boolean; readonly sensitivity: number };
  readonly nontonal: { readonly on: boolean; readonly sensitivity: number };
  readonly tonal: { readonly on: boolean; readonly sensitivity: number };
  /** Owner's list, 2026-12-20: sibilants and breaths reported with their level against the
   *  singing around them (dB), so their balance is set without analysing again. */
  readonly relative?: boolean;
  /** Owner's list, 2026-12-20: phrase tails reported (Tail-lift), with how far under the phrase. */
  readonly tails?: boolean;
}

/** One ride Smart-rider found: zero at `lead`, `depthDb` from `start` to `end`, zero at `tail`. */
/** A solved send compensation (pp. 69–71): the EQ layer's three broad bands (150 Hz, 800 Hz and
 *  4 kHz, Q 0.7), the fader offset, what is left over, and whether a cap or the return's level
 *  limited it. */
export interface SendSolve {
  readonly gainsDb: readonly [number, number, number];
  readonly offsetDb: number;
  readonly residualLu: number;
  readonly toneResidualDb: number;
  readonly limited: boolean;
}

/** The compensation layer's broad bands, as the engine solves them. */
export const SEND_COMP_BANDS = [{ freq: 150, q: 0.7 }, { freq: 800, q: 0.7 }, { freq: 4_000, q: 0.7 }] as const;

export interface RiderEvent {
  readonly kind: "pop" | "click" | "sibilant" | "breath" | "phrase" | "tail";
  readonly lead: number;
  readonly start: number;
  readonly end: number;
  readonly tail: number;
  readonly depthDb: number;
}

/** Bloom's settings as the engine takes them (Lead 20 ms, Lift 80 ms, re-pedal on a change and
 *  the reach to 8 partials on dominant chords are fixed for now). */
/** Samples between entries of the beats handed to `chorusRender`. */
export const CHORUS_BEAT_HOP = 64;

/** Chorus's settings (pp. 61–63), as the project holds them. */
export interface ChorusParams {
  readonly power: readonly boolean[];
  readonly blendX: number;
  readonly blendY: number;
  readonly mix: number;
  readonly doubler: { readonly delayMs: number; readonly wow: number; readonly wowRate: number; readonly flutter: number; readonly age: number; readonly pan: number; readonly seed: number };
  readonly choir: { readonly voices: number; readonly detune: number; readonly scatterMs: number; readonly vib: number; readonly vibRate: number; readonly width: number; readonly seed: number };
  readonly sweep: { readonly rateHz: number; readonly syncBeats: number; readonly depthMs: number; readonly delayMs: number; readonly voices: number; readonly stereo: number; readonly character: number; readonly feedback: number };
  readonly leslie: { readonly speed: "stop" | "slow" | "fast"; readonly balance: number; readonly drive: number; readonly crossoverHz: number };
}

/** What a Chorus render reports: each engine's mean delay and the wet's level against the dry. */
/** Delay's settings in engine units: each side's time in whole samples. */
export interface DelayParams {
  readonly mode: "mono" | "stereo" | "pingpong";
  readonly left: number;
  readonly right: number;
  readonly feedback: number;
  /** Hz; 0 is off. */
  readonly lowCutHz: number;
  readonly highCutHz: number;
  readonly mix: number;
}

function delayValues(p: DelayParams): number[] {
  return [["mono", "stereo", "pingpong"].indexOf(p.mode), p.left, p.right, p.feedback, p.lowCutHz, p.highCutHz, p.mix];
}

/** Rows of the Spectral Attenuator's pictures: log frequency, 1 to 20 kHz (the artifact's 240). */
export const SPECTRAL_ROWS = 240;

/** The Spectral Attenuator's renders: version one (projects before the artifact), and the
 *  High-End Tamer artifact's Print and Live windows. */
export const SPECTRAL_VERSIONS = ["one", "print", "live"] as const;

/** The window and hop of a Spectral render at `rate` (crates/modules/src/spectral.rs, `frames`):
 *  the artifact's 4096 (Print) or 2048 (Live) samples at 48 kHz with a 512-sample hop, rescaled to
 *  the nearest power of two; version one's Print window with a quarter hop. */
export function spectralFrames(rate: number, version: SpectralParams["version"]): { n: number; hop: number } {
  const target = (4096 * rate) / 48_000;
  let n = 256;
  while (n * Math.SQRT2 < target && n < 1 << 15) n *= 2;
  return version === "one" ? { n, hop: n / 4 } : version === "print" ? { n, hop: n / 8 } : { n: n / 2, hop: n / 8 };
}

/** About how many bytes a Spectral render's detector table takes (crates/modules/src/spectral.rs,
 *  `table_len`, f32 entries), for the words of a refusal. */
export function spectralTableBytes(length: number, rate: number, p: SpectralParams, stereo: boolean): number {
  const { n, hop } = spectralFrames(rate, p.version);
  const df = rate / n;
  const ka = Math.max(2, Math.floor(p.lo / 2 ** 0.9 / df));
  const kb = Math.min(n / 2, Math.ceil((p.hi * 2 ** 0.9) / df));
  if (length === 0 || kb <= ka) return 0;
  return (p.coupled || !stereo ? 1 : 2) * (Math.floor((n + length - 1) / hop) + 1) * (kb - ka + 1) * 4;
}

/** The Spectral Attenuator's settings in engine units (p. 47). */
export interface SpectralParams {
  /** 0 to 1. */
  readonly depth: number;
  /** dB a peak must stand above its neighbourhood. */
  readonly thresholdDb: number;
  /** 0 Smooth to 1 Quick. */
  readonly speed: number;
  /** Octaves, 1/16 to 1/2. */
  readonly sharpness: number;
  readonly lo: number;
  readonly hi: number;
  readonly coupled: boolean;
  readonly mix: number;
  readonly trimDb: number;
  /** Which render: version one's, or the artifact's Print or Live. */
  readonly version: (typeof SPECTRAL_VERSIONS)[number];
}

export interface SpectralStats {
  readonly kind: "spectral";
  readonly peakDb: number;
  readonly meanDb: number;
  readonly marks: readonly { readonly hz: number; readonly db: number }[];
  /** The output's energy against the input's, dB. */
  readonly levelDb: number;
  /** The largest sample of what was taken out (input less output), either side. */
  readonly removedPeak: number;
  readonly cols: number;
  /** `cols × SPECTRAL_ROWS` each: the cut in tenths of a dB, the input's and output's spectrum. */
  readonly cut: Uint8Array;
  readonly specIn: Uint8Array;
  readonly specOut: Uint8Array;
  /** How long the render took, ms, when its caller timed it (display only). */
  readonly ms?: number;
}

export interface ChorusStats {
  readonly kind: "chorus";
  readonly meanMs: readonly [number, number, number, number];
  readonly wetDb: number;
}

/** Values the engine reads for the Chorus after the Quad Chorus artifact. */
const CHORUS_Q_PARAMS = 90;
/** Floats of its report: 17, then 5 for each Choir voice. */
const CHORUS_Q_REPORT = 17 + 5 * 24;
/** Floats `md_chorus_quad_negotiate` writes: 4 offsets, 16 overlaps, 3 for each Chorus voice. */
const CHORUS_Q_NEGOTIATE = 20 + 3 * 4;
/** The Choir's most voices. */
export const CHORUS_Q_MAX_VOICES = 24;
/** Nodes of the frequency territory (20 Hz to 20 kHz). */
export const CHORUS_Q_NODES = 6;
/** Columns of the waveforms a Chorus render reports. */
export const CHORUS_Q_COLS = 1200;

/** The Chorus after the owner's Quad Chorus artifact in the engine's units: the project's
 *  settings with the Choir's take as its seed, the Chorus's tempo note resolved (`syncBeats`
 *  beats per cycle, 0 free) and the host's span: lanes and speed changes sit at 0 to 1 along it,
 *  and the buffer's first sample is `spanFrom` samples into it. */
export interface ChorusQuadParams {
  readonly pow: readonly boolean[];
  readonly mute: readonly boolean[];
  readonly solo: readonly boolean[];
  readonly feed: readonly boolean[];
  readonly trim: readonly number[];
  readonly bal: { readonly x: number; readonly y: number };
  readonly freq: readonly (readonly number[])[];
  readonly lanes: readonly (readonly { readonly u: number; readonly db: number }[])[];
  readonly neg: { readonly centre: boolean; readonly separate: boolean; readonly monoSafe: number; readonly hp: number; readonly lp: number; readonly width: number; readonly mix: number };
  readonly dbl: { readonly mode: "tape" | "natural"; readonly delay: number; readonly wow: number; readonly rate: number; readonly flutter: number; readonly age: number; readonly scatter: number; readonly slew: number; readonly pan: number; readonly seed: number };
  readonly cho: { readonly voices: number; readonly detune: number; readonly scatter: number; readonly vib: number; readonly vibRate: number; readonly formant: number; readonly width: number; readonly air: number; readonly seed: number };
  readonly chr: { readonly rate: number; readonly syncBeats: number; readonly depth: number; readonly delay: number; readonly voices: number; readonly stereo: number; readonly colour: number; readonly feedback: number };
  readonly les: { readonly segs: readonly { readonly u: number; readonly v: number }[]; readonly inertia: number; readonly balance: number; readonly drive: number; readonly xover: number; readonly mics: readonly { readonly x: number; readonly y: number }[] };
  readonly spanFrom: number;
  readonly spanLen: number;
}

/** What the Chorus window draws from the settings alone (`chorusQuadNegotiate`). */
export interface ChorusQuadNegotiation {
  /** Separate's offsets, ms. */
  readonly sepMs: readonly number[];
  /** How much each pair of modules' delays overlap, 0 to 1, row by row. */
  readonly overlap: readonly (readonly number[])[];
  /** The Chorus module's voices: cycles a second (a beat when synced), start phase (radians) and
   *  centre delay (ms, Separate's offset in). */
  readonly sweep: readonly { readonly f: number; readonly ph: number; readonly centreMs: number }[];
}

/** The mono fold-down's loss, dB: lows (under 300 Hz), mids, highs (over 3 kHz) and overall. */
export interface ChorusMono {
  readonly low: number;
  readonly mid: number;
  readonly high: number;
  readonly total: number;
}

/** What a render of the Chorus after the Quad Chorus artifact reports, for its window. */
export interface ChorusQuadStats {
  readonly kind: "chorus-quad";
  /** Each module's mean delay, ms (0 when off). */
  readonly meanMs: readonly [number, number, number, number];
  /** Separate's offsets, ms. */
  readonly sepMs: readonly [number, number, number, number];
  /** What the Chorus adds against the dry, dB. */
  readonly wetDb: number;
  /** The mono fold-down after Mono-safe, and before it. */
  readonly mono: ChorusMono;
  readonly monoPre: ChorusMono;
  /** The Choir's singers: pan, level, formant shift (−2 to 2), rank and base delay. */
  readonly voices: readonly { readonly pan: number; readonly level: number; readonly bin: number; readonly rank: number; readonly baseMs: number }[];
  /** Peaks of the clip and of each module's output, `CHORUS_Q_COLS` columns over the clip. */
  readonly peaksIn: Float32Array;
  readonly peaks: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
  /** The Doubler's delay (ms) and pitch (cents), 200 a second. */
  readonly dly: Float32Array;
  readonly pit: Float32Array;
  /** Each Choir voice's cents, 50 a second. */
  readonly cents: readonly Float32Array[];
  /** The Leslie's horn and drum angles (radians) and speeds (turns a second), 100 a second. */
  readonly angH: Float32Array;
  readonly angD: Float32Array;
  readonly rpsH: Float32Array;
  readonly rpsD: Float32Array;
}

const SAT_QUALITY = ["eco", "standard", "high", "max"] as const;

/** Saturation's settings (pp. 50–52), as the project holds them. */
export interface SatParams {
  readonly amount: number;
  readonly color: number;
  readonly balance: number;
  readonly mix: number;
  readonly outDb: number;
  readonly hardness: number;
  readonly quality: (typeof SAT_QUALITY)[number];
  readonly autoGain: boolean;
  readonly calibrationDb: number;
}

function satValues(p: SatParams): number[] {
  return [p.amount, p.color, p.balance, p.mix, p.outDb, p.hardness, SAT_QUALITY.indexOf(p.quality), p.autoGain ? 1 : 0, p.calibrationDb];
}

/** The Compressor after the owner's LUFS compressor and gate artifact (its controls, in its
 *  units: LUFS, or dBFS for RMS and peak; dB; ms; mix 0–1). */
export interface LoomParams {
  readonly threshold: number;
  readonly ratio: number;
  readonly knee: number;
  readonly kneeQ: number;
  readonly attackMs: number;
  readonly releaseMs: number;
  /** Whole milliseconds. */
  readonly lookaheadMs: number;
  readonly gate: { readonly threshold: number; readonly range: number; readonly knee: number; readonly attackMs: number; readonly releaseMs: number };
  /** Whole milliseconds. */
  readonly windowMs: number;
  readonly mix: number;
  readonly makeupDb: number;
  readonly detector: "loudness" | "rms" | "peak";
}

export const LOOM_DETECTORS = ["loudness", "rms", "peak"] as const;

function loomValues(p: LoomParams): number[] {
  const g = p.gate;
  return [p.threshold, p.ratio, p.knee, p.kneeQ, p.attackMs, p.releaseMs, p.lookaheadMs, g.threshold, g.range, g.knee, g.attackMs, g.releaseMs, p.windowMs, p.mix, p.makeupDb, LOOM_DETECTORS.indexOf(p.detector)];
}

/** The compressor's input measured every millisecond for one detector (`loomEnergy`). */
export interface LoomEnergy {
  readonly detector: LoomParams["detector"];
  readonly e: Float64Array;
  readonly c: Float64Array;
}

/** What the compressor's window shows (`loomView`): every millisecond, the input and output
 *  levels and the gain applied (one more), channel 1's lowest and highest sample before and
 *  after; then the figures under the lanes. */
export interface LoomView {
  readonly level: Float32Array;
  readonly levelOut: Float32Array;
  readonly gain: Float32Array;
  readonly inLo: Float32Array;
  readonly inHi: Float32Array;
  readonly outLo: Float32Array;
  readonly outHi: Float32Array;
  readonly mean: number;
  readonly deviation: number;
  readonly meanOut: number;
  readonly deviationOut: number;
  readonly matchDb: number;
  readonly reductionDb: number;
  readonly peakDb: number;
  readonly gainMax: number;
}

/** Smart-rider's Leveler settings (owner's loudness leveler artifact, 2026-12-10). */
export interface LevelerParams {
  /** Deviation reduced by: the average deviation from the mean ends up at one over this (1.5 to 8). */
  readonly deviation: number;
  /** Curve point spacing, whole milliseconds (2 to 60). */
  readonly spacingMs: number;
  /** Handle tension (0 to 1.5): 0 flat between points, 1 a classic smooth spline. */
  readonly tension: number;
  /** Look-ahead, whole milliseconds (0 to 50). */
  readonly lookaheadMs: number;
  /** Loudness window, whole milliseconds (100 to 400). */
  readonly windowMs: number;
}

/** What the Leveler made: per millisecond, the loudness before and after, the gain in dB (one
 *  more value) and the first channel's extremes before and after; and its figures. */
export interface LevelerView {
  readonly level: Float32Array;
  readonly levelOut: Float32Array;
  readonly gain: Float32Array;
  readonly inLo: Float32Array;
  readonly inHi: Float32Array;
  readonly outLo: Float32Array;
  readonly outHi: Float32Array;
  readonly mean: number;
  readonly deviation: number;
  readonly meanOut: number;
  readonly deviationOut: number;
  /** The deviation after over before (÷3 is a third). */
  readonly ratio: number;
  readonly gainMin: number;
  readonly gainMax: number;
  /** The output's largest sample, in dBFS (−120 for silence). */
  readonly peakDb: number;
  readonly passes: number;
}

/** What a ride does to a channel (`rideView`): every millisecond the loudness before and after
 *  and the first channel's extremes before and after; the mean and the average deviation from
 *  it before and after (over the milliseconds above −70 LUFS before), their ratio, and the
 *  output's largest sample in dBFS (−120 for silence). */
export interface RideMeasure {
  readonly level: Float32Array;
  readonly levelOut: Float32Array;
  readonly inLo: Float32Array;
  readonly inHi: Float32Array;
  readonly outLo: Float32Array;
  readonly outHi: Float32Array;
  readonly mean: number;
  readonly deviation: number;
  readonly meanOut: number;
  readonly deviationOut: number;
  readonly ratio: number;
  readonly peakDb: number;
}

/** Saturation's settings resolved, for its window. */
export interface SatView {
  readonly drive: number;
  readonly offset: number;
  /** Auto-gain's compensation as a gain (1 when off). */
  readonly comp: number;
  /** Distortion of the reference sine, as a ratio. */
  readonly thd: number;
  /** The even harmonics' share of what is added, 0 to 1. */
  readonly even: number;
  /** Harmonics 1 to 16 of the reference sine at the output, as amplitudes. */
  readonly harmonics: readonly number[];
  /** The static curve: outputs for inputs evenly from −1 to 1. */
  readonly curve: readonly number[];
}

export interface BloomParams {
  readonly mix: number;
  readonly partials: number;
  readonly weight: number;
  readonly q: number;
  readonly decayS: number;
  readonly a4: number;
  readonly strings: "chord" | "extended" | "all";
  readonly zone: "melody" | "root" | "fixed";
  readonly zoneKey: number;
  readonly zoneOffset: number;
  readonly pedal: "follow" | "always" | "off";
}

/** A chord in samples of Bloom's input: root and 12-bit masks (bit 0 = C). */
export interface BloomChord {
  readonly from: number;
  readonly to: number;
  readonly root: number;
  readonly tones: number;
  readonly extensions: number;
}

/** What Bloom's render reports. */
export interface BloomStats {
  readonly kind: "bloom";
  readonly resonators: number;
  readonly strings: number;
  readonly partials: number;
  /** The share of the clip with the pedal down, 0 to 1. */
  readonly pedalDown: number;
  /** The ring's level against the dry clip, dB. */
  readonly ringDb: number;
}

/** Bloom's strings: the piano's 88, A0 to C8. */
export const BLOOM_STRINGS = 88;

/** Bloom after the owner's Loom B artifact: the knobs as its sliders (Bias note, Q and Decay time
 *  0 to 100), the strings ("1" on, A0 first) and the four lanes (samples, value 0 to 1). */
export interface BloomLoomParams {
  readonly harmonics: number;
  readonly bias: number;
  readonly q: number;
  readonly decay: number;
  readonly dampers: boolean;
  /** Wet/dry, 0 to 1. */
  readonly wet: number;
  readonly gainDb: number;
  readonly strings: string;
  readonly lanes: { readonly dampers: readonly BloomLoomPoint[]; readonly bias: readonly BloomLoomPoint[]; readonly q: readonly BloomLoomPoint[]; readonly decay: readonly BloomLoomPoint[] };
  /** Follow chords (owner's list, 2026-12-20): the strings on from each time (samples on the
   *  lanes' axis), in order, in place of `strings`; before the first entry every string is off. */
  readonly follow?: readonly { readonly at: number; readonly strings: string }[];
}

export interface BloomLoomPoint {
  readonly at: number;
  readonly v: number;
}

/** What a Loom B render reports. */
export interface BloomLoomStats {
  readonly kind: "bloom-loom";
  readonly resonators: number;
  readonly strings: number;
}

export interface PitchParams {
  readonly strength: number;
  readonly natural: number;
  /** Automatic targets: none (only drawn curves), the nearest semitone, or the chord lane. */
  readonly auto: (typeof PITCH_AUTO)[number];
  readonly method: "harmonic" | "psola";
  /** 0 to 1: how far the formants follow the pitch. */
  readonly formant: number;
}

const PITCH_AUTO = ["none", "tet", "chords"] as const;

/** A node of a drawn pitch curve: a sample of the input and a MIDI note. */
export interface PitchNode {
  readonly at: number;
  readonly m: number;
}

/** A chord span in samples of the input; `mask` holds the twelve pitch classes (bit 0 = C). */
export interface PitchChord {
  readonly from: number;
  readonly to: number;
  readonly mask: number;
}

/** A manual target for the note sounding at `at`: an absolute pitch in cents, or null to leave it. */
export interface PitchTarget {
  readonly at: number;
  readonly cents: number | null;
}

const PITCH_SOURCES = ["tet", "chord", "manual", "left"] as const;

/** One detected note: samples of the input, pitches in cents (MIDI × 100). */
export interface PitchNote {
  readonly start: number;
  readonly end: number;
  readonly pitch: number;
  readonly target: number;
  readonly source: (typeof PITCH_SOURCES)[number];
}

/** The pitch trace (one value per hop, cents; 0 where unvoiced) and the notes. */
/** Pitch's graph (the pitch graph artifact's analysis, one frame per `hop` samples, 10 ms) and
 *  the automatic targets' notes. */
/** A melody note for the Pitch guide, in samples of its input: MIDI cents (key × 100 + fine), a
 *  glide to the next note (a cubic Bézier easing over `len` samples, starting `off` from the next
 *  note's start) and this clip's trim in cents (Tune by ear). */
export interface GuideNote {
  readonly start: number;
  readonly length: number;
  readonly cents: number;
  readonly glide?: { readonly off: number; readonly len: number; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number } | null;
  readonly trim: number;
}

/** The Pitch guide's settings (owner's Pitch guide notes, the settings table). */
export interface GuideParams {
  readonly mode: "dip" | "wow" | "pivot";
  readonly intensity: number;
  readonly ignoreCents: number;
  readonly fullCents: number;
  readonly speed: number;
  readonly pivotMs: number;
  readonly maxShiftMs: number;
  readonly pauseMs: number;
  readonly leaveCents: number;
  readonly maxCorrection: number;
  readonly anyOctave: boolean;
}

/** What the Pitch guide measured and did, a reading every 6 ms. */
export interface PitchStats {
  readonly kind: "pitch";
  readonly hop: number;
  /** The source sample that reading 0 stands for (set by the clip layer). */
  readonly origin: number;
  /** The sung pitch and the melody's, MIDI cents; NaN where none. */
  readonly sung: Float32Array;
  readonly reference: Float32Array;
  /** How far each reading can be trusted, 0 to 1 (0: skipped). */
  readonly weight: Float32Array;
  /** The centre of the note's gap, cents; NaN where none. */
  readonly centre: Float32Array;
  /** The correction applied (Auto-Wow, cents) and the dip (Auto-Dip, dB). */
  readonly correction: Float32Array;
  readonly dip: Float32Array;
  /** Phrases in samples of the input, with their method and largest timing shift (samples). */
  readonly phrases: readonly { readonly start: number; readonly end: number; readonly wow: boolean; readonly shift: number }[];
  readonly maxShift: number;
  readonly heldBack: boolean;
  readonly unpaid: boolean;
  readonly dipped: number;
  readonly deepest: number;
  /** Per melody note given: its gap's centre before and after, cents (NaN when not sung). */
  readonly before: readonly number[];
  readonly after: readonly number[];
  /** The melody notes it was given, in the order of `before` and `after` (set by the clip layer). */
  readonly given?: readonly GuideNote[];
}

/** A Noise editor area, in samples of its input and hertz. */
export interface NoiseArea {
  readonly noise: boolean;
  readonly from: number;
  readonly to: number;
  readonly low: number;
  readonly high: number;
}

export interface NoiseParams {
  readonly reductionDb: number;
  readonly sensitivityDb: number;
  readonly smoothingMs: number;
  readonly linked: boolean;
  readonly extend: number;
  readonly edgeMs: number;
  readonly edgeSt: number;
}

/** What a Noise editor render measured (the artifact's tiles). */
export interface NoiseStats {
  /** The noise inside the samples, after versus before, in dB (negative is quieter): where the
   *  samples meet the treat areas when there are any. Null when there is nothing to measure. */
  readonly noiseDb: number | null;
  /** The share of pitches the samples measured, 0 to 1. */
  readonly cover: number;
  /** Independent frames behind a typical measured pitch. */
  readonly frames: number;
  /** The overall level change, in dB. */
  readonly levelDb: number;
  readonly modelled: boolean;
  /** The largest sample of what was taken out (the make-up for "Removed noise"). */
  readonly removedPeak: number;
  /** The model as display rows (when asked for and learnt): dB re a full-scale sine at the
   *  display window, whether each row was measured, and whether the model reaches it. */
  readonly model: { readonly val: Float32Array<ArrayBuffer>; readonly meas: Uint8Array<ArrayBuffer>; readonly cover: Uint8Array<ArrayBuffer> } | null;
}

/** The recipe of the first golden (crates/modules Recipe::GOLDEN). */
export const GOLDEN_TEST_NODE: TestNodeRecipe = {
  kind: "test-node",
  seed: 42,
  rate: 48_000,
  length: 48_000,
  filter: { kind: "peaking", freq: 1_000, q: 0.707, gainDb: 6 },
  gainDb: -3,
};
