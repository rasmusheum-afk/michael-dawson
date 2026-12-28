/// <reference lib="webworker" />
// The aux render worker (rendered path; docs/spec/modules/aux.md, reverb.md). It holds its own
// engine instance and its own copy of each source, and renders an aux over the whole song plus
// the tail, so playback on the page never waits for it. It also renders processed clips (the clip
// layer), whose renders can take seconds; renders run one at a time from a queue in which a newer
// request for the same clip or aux replaces an older one still waiting.
import { Engine } from "@md/engine-wasm";
import { satInputKey, renderSatInput, satLoudStart, satLoudStep, satLoudFinish, satLoudFree, type SatLoudData, type SatLoudIn, type SatLoudRun, type SatSettings, compInputKey, compSlot, compView, renderXPair, xMatchDb, type XPair, keyedGains, keyedKey, withKeyed, masterBeforeComp, masterCompInputKey, masterCompOf, renderCompInput, type CompInput, eqDetectorKey, eqInputKey, eqLevelsOf, eqReadoutOf, eqSpectrumOf, renderEqInput, type EqLevelsData, type EqReadoutData, type EqSpectrumData, autoGainKey, LiveChains, measureAutoGains, type AutoGainValue, applyMasterChain, masterKey, meqRefAnalyse, metricsFeed, metricsOnly, type MasterAudio, type AuxAudio, sendCompKey, solveSendComp, analyseRide, renderRideInput, rideInputKey, rideLanes, riderSlot, SmartRides, type SmartRun, FitRides, type FitJob, type FitRun, type RideInput, type RideLanes, binauralKey, renderBinaural, type BinauralAudio, formatsKey, measureFormats, measurePanPlus, panOverviewValues, type PanOverviewValues, NO_FORMAT_GAINS, type FormatGains, formatValues, type FormatValues, type ClipStats, type ReverbLook, clipFxKey, exportEnd, interleave, sameSides, stemFileNames, stemProject, stemTargets, renderAllAuxes, renderAux, renderClipFx, renderRange, rideKey, ridesOf, type SourceAudio, type RideAnalysis } from "@md/graph";
import type { LoomEnergy, LoomView, MasterEqReport, MeqAnalysis, MeqReport, MaximizerReport, MaxReport, MetricsSong, NoiseStats, SendSolve } from "@md/engine-wasm";
import { formatOf, fxSourceId, MASTER_ID, projectStart, rideCurve } from "@md/project";
import { wavFile } from "@md/audio";
import { encodeMp3 } from "./mp3.ts";
import { encodeOpus } from "./opus.ts";
import type { EqBand, LanePoint, OutFormat, Project, RideEvent } from "@md/project";

export type MixRequest =
  | { readonly type: "init"; readonly module: WebAssembly.Module }
  | { readonly type: "source"; readonly id: string; readonly channels: readonly Float32Array[] }
  /** A cache (a processed clip's) that no longer matches its recipe: forget it. */
  | { readonly type: "drop"; readonly id: string }
  /** Another project opened: forget every file and cache, as ids repeat from project to project. */
  | { readonly type: "forget" }
  | { readonly type: "render"; readonly id: number; readonly aux: string; readonly key: string; readonly project: Project }
  /** Render a processed clip's cache; the worker keeps it for its own aux renders and exports. */
  | { readonly type: "clipfx"; readonly id: number; readonly clip: string; readonly key: string; readonly project: Project }
  /** Run a strip's Smart-rider analysis on the signal at its slot (pp. 67–69). */
  | { readonly type: "ride"; readonly id: number; readonly strip: string; readonly key: string; readonly project: Project }
  /** The channel as the fitted Smart-rider hears it, levelled and through its chain, with the rider
   *  or before it: a mono 16-bit WAV at 48 kHz (the owner's Vocal-Rider page saves the same). */
  | { readonly type: "fitsave"; readonly id: number; readonly strip: string; readonly ridden: boolean; readonly project: Project }
  /** Smart-rider's gains at its dials' settings now, for "Write in selection" while it reads. */
  | { readonly type: "smartfresh"; readonly id: number; readonly strip: string; readonly key: string; readonly project: Project }
  /** The Compressor window's lanes and figures: the artifact's render of what the compressor
   *  hears at its settings (owner's LUFS compressor artifact, 2026-12-10). */
  | { readonly type: "compview"; readonly id: number; readonly strip: string; readonly module: string; readonly key: string; readonly gains: [string, AutoGainValue][]; readonly project: Project }
  /** Smart-rider window's lanes and figures: what the whole ride does to the channel, measured
   *  as the loudness leveler artifact measures its render (owner's notes, 2026-12-10). */
  | { readonly type: "rideview"; readonly id: number; readonly strip: string; readonly key: string; readonly project: Project }
  /** The EQ window's analyser (when `spectrum`) and the level series of `bands`, over what the EQ
   *  hears (the owner's Graph EQ artifact, 2026-12-10). `key` is the EQ's input key. */
  | { readonly type: "eqview"; readonly id: number; readonly strip: string; readonly module: string; readonly key: string; readonly spectrum: boolean; readonly bands: readonly EqBand[]; readonly gains: [string, AutoGainValue][]; readonly project: Project }
  /** The EQ window's stereo readouts over the 500 ms from `at` (the project as heard, Solo
   *  included). */
  | { readonly type: "eqreadout"; readonly id: number; readonly strip: string; readonly module: string; readonly key: string; readonly at: number; readonly gains: [string, AutoGainValue][]; readonly project: Project }
  | { readonly type: "satloud"; readonly id: number; readonly strip: string; readonly module: string; readonly key: string; readonly settings: SatSettings; readonly gains: [string, AutoGainValue][]; readonly project: Project }
  /** Bounce a channel for headphones in the Binaural format (PAN+; build prompt §7). */
  | { readonly type: "binaural"; readonly id: number; readonly strip: string; readonly key: string; readonly project: Project }
  /** Solve a channel's send compensation (pp. 69–71). */
  | { readonly type: "sendcomp"; readonly id: number; readonly strip: string; readonly key: string; readonly project: Project }
  /** Measure every auto-gained module's one gain over the whole song (owner's notes, 2026-12-10). */
  | { readonly type: "autogain"; readonly id: number; readonly key: string; readonly project: Project }
  /** Measure PAN+'s Keep level and Match loudness for the format over the whole song. */
  | { readonly type: "formats"; readonly id: number; readonly key: string; readonly project: Project }
  /** PAN+'s window: the format's gains, Hold for mono's, and the figures of every bounce. */
  | { readonly type: "panplus"; readonly id: number; readonly key: string; readonly project: Project }
  | { readonly type: "stems"; readonly id: number; readonly project: Project; readonly compensation?: readonly (readonly [string, SendSolve])[]; readonly from: number; readonly ids: readonly string[]; readonly bits: 16 | 24 | 32; readonly seed: number }
  | { readonly type: "export"; readonly id: number; readonly project: Project; readonly compensation?: readonly (readonly [string, SendSolve])[]; readonly from: number; readonly to: number | null; readonly bits: 16 | 24 | 32; readonly seed: number; readonly format?: "wav" | "mp3" | "opus" }
  /** Render the master chain over the whole song (rendered path). */
  | { readonly type: "master"; readonly id: number; readonly key: string; readonly format: OutFormat; readonly project: Project; readonly compensation?: readonly (readonly [string, SendSolve])[] }
  /** The Master EQ window's analysis of a reference track for each bounce, the format heard first
   *  (the owner's artifact): its channels at the project's rate, at most its first 5 minutes. */
  | { readonly type: "meqref"; readonly id: number; readonly ref: string; readonly rate: number; readonly channels: readonly Float32Array<ArrayBuffer>[]; readonly first: OutFormat }
  /** Master Metrics' window after the owner's Master Metrics artifact: its reading of the format's
   *  master render, from the song's first clip to its end, with the Vocal − rest rows of the
   *  vocal feed (`vocal`, a strip) read from the mix before the master. `key` is the page's. */
  | { readonly type: "metrics"; readonly id: number; readonly key: string; readonly format: OutFormat; readonly project: Project; readonly vocal: string | null; readonly compensation?: readonly (readonly [string, SendSolve])[] }
  /** Master Metrics' reference track, read as the mix is: its channels at the project's rate, folded
   *  to one for the Mono format. */
  | { readonly type: "keyed"; readonly id: number; readonly key: string; readonly project: Project }
  | { readonly type: "xmatch"; readonly id: number; readonly key: string; readonly project: Project; readonly strip: string; readonly bypass: readonly string[]; readonly gains: [string, AutoGainValue][]; readonly at: number }
  | { readonly type: "mixloud"; readonly id: number; readonly key: string; readonly project: Project; readonly ref: string; readonly channels: readonly Float32Array<ArrayBuffer>[] }
  | { readonly type: "metricsref"; readonly id: number; readonly ref: string; readonly rate: number; readonly channels: readonly Float32Array<ArrayBuffer>[]; readonly mono: boolean }
  | { readonly type: "cancel"; readonly id: number }
  /** How much the worker keeps: its engine's memory and the renders it holds. */
  | { readonly type: "stats"; readonly id: number }
  /** Forget every render (processed clips, master bounces, binaural bounces, analyses); the
   *  originals stay. The page asks for what it needs again. */
  | { readonly type: "clear" };

export interface ExportResult {
  readonly file: Uint8Array<ArrayBuffer>;
  readonly frames: number;
  /** 1 for the Mono format, 2 for Stereo and Binaural. */
  readonly channels: 1 | 2;
  readonly lufs: number;
  readonly truePeak: number;
  /** The engine's hash of the rendered master (interleaved 32-bit float). */
  readonly hash: string;
}

/** One stem written (version 8): the strip, its file and its readings. */
export interface StemFile {
  readonly id: string;
  readonly name: string;
  readonly file: Uint8Array<ArrayBuffer>;
  readonly frames: number;
  readonly channels: 1 | 2;
  readonly lufs: number;
  readonly truePeak: number;
  readonly hash: string;
}

export type MixReply =
  /** `looks`: what each Reverb after the Quad Reverb artifact on the aux draws in its window, by
   *  module id. */
  | { readonly type: "rendered"; readonly id: number; readonly aux: string; readonly key: string; readonly l: Float32Array<ArrayBuffer>; readonly r: Float32Array<ArrayBuffer>; readonly looks: readonly (readonly [string, ReverbLook])[] }
  | { readonly type: "failed"; readonly id: number; readonly aux: string; readonly key: string; readonly message: string }
  | { readonly type: "clipfx"; readonly clip: string; readonly key: string; readonly channels: Float32Array<ArrayBuffer>[] | null; readonly stats: [string, ClipStats][]; readonly energy?: { readonly dry: number; readonly wet: number }; readonly message?: string }
  | { readonly type: "ride"; readonly strip: string; readonly key: string; readonly events: readonly RideEvent[] | null; readonly level?: RideAnalysis["level"]; readonly smart?: SmartRun | null; readonly fit?: FitRun | null; readonly message?: string }
  | { readonly type: "fitsave"; readonly id: number; readonly file: Uint8Array<ArrayBuffer> | null; readonly message?: string }
  /** How many parts of Smart-rider's analysis are done: three, or the fitted one's windows. */
  | { readonly type: "ridepart"; readonly strip: string; readonly key: string; readonly done: number; readonly total?: number }
  | { readonly type: "smartfresh"; readonly strip: string; readonly key: string; readonly run: SmartRun | null; readonly message?: string }
  | { readonly type: "compview"; readonly strip: string; readonly module: string; readonly key: string; readonly from: number; readonly view: LoomView | null; readonly message?: string }
  | { readonly type: "rideview"; readonly strip: string; readonly key: string; readonly view: RideLanes | null; readonly message?: string }
  /** `spectrum` only when it was asked for; `levels` by each band's detector key. */
  | { readonly type: "eqview"; readonly strip: string; readonly module: string; readonly key: string; readonly spectrum?: EqSpectrumData | null; readonly levels: readonly (readonly [string, EqLevelsData | null])[]; readonly message?: string }
  | { readonly type: "eqreadout"; readonly strip: string; readonly module: string; readonly key: string; readonly readout: EqReadoutData | null; readonly message?: string }
  | { readonly type: "satloud"; readonly strip: string; readonly module: string; readonly key: string; readonly loud: SatLoudData | null; readonly message?: string }
  /** `recipe` is the binaural recipe the bounce was made from (what the page compares with the
   *  project it plays), `iacc` its ear correlation (the artifact's), measured here once per bounce. */
  | { readonly type: "binaural"; readonly strip: string; readonly key: string; readonly recipe: string | null; readonly iacc: number | null; readonly l: Float32Array<ArrayBuffer> | null; readonly r: Float32Array<ArrayBuffer> | null; readonly message?: string }
  | { readonly type: "sendcomp"; readonly strip: string; readonly key: string; readonly solve: SendSolve | null; readonly message?: string }
  | { readonly type: "autogain"; readonly key: string; readonly values: [string, AutoGainValue][] | null; readonly message?: string }
  | { readonly type: "formats"; readonly key: string; readonly values: FormatValues | null; readonly message?: string }
  | { readonly type: "panplus"; readonly key: string; readonly gains: FormatValues | null; readonly mono: FormatValues | null; readonly overview: PanOverviewValues | null; readonly message?: string }
  | { readonly type: "master"; readonly key: string; readonly format: OutFormat; readonly l: Float32Array<ArrayBuffer> | null; readonly r: Float32Array<ArrayBuffer> | null; readonly report: MaximizerReport | MaxReport | null; readonly eq?: MasterEqReport | MeqReport | null; readonly start?: number; readonly meqK?: number; readonly maxK?: number; readonly matchK?: number; readonly matchDb?: number; readonly message?: string }
  | { readonly type: "meqref"; readonly ref: string; readonly format: OutFormat; readonly analysis: MeqAnalysis | null; readonly message?: string }
  /** `start`: the project sample the reading's first segment begins at. */
  | { readonly type: "metrics"; readonly key: string; readonly format: OutFormat; readonly song: MetricsSong | null; readonly start: number; readonly message?: string }
  | { readonly type: "keyed"; readonly key: string; readonly gains: [string, LanePoint[]][]; readonly message?: string }
  | { readonly type: "xmatch"; readonly key: string; readonly at: number; readonly db: number | null; readonly message?: string }
  | { readonly type: "mixloud"; readonly key: string; readonly ref: string; readonly mix: number | null; readonly refLufs: number | null; readonly refPeak: number; readonly message?: string }
  | { readonly type: "metricsref"; readonly ref: string; readonly mono: boolean; readonly song: MetricsSong | null; readonly message?: string }
  | { readonly type: "progress"; readonly id: number; readonly done: number; readonly total: number }
  | { readonly type: "stats"; readonly id: number; readonly engineBytes: number; readonly cacheBytes: number }
  | { readonly type: "exported"; readonly id: number; readonly result: ExportResult | null; readonly message?: string }
  | { readonly type: "stems"; readonly id: number; readonly stems: readonly StemFile[] | null; readonly message?: string };

declare const self: DedicatedWorkerGlobalScope;
let engine: Engine | null = null;
const sources = new Map<string, SourceAudio>();
const cancelled = new Set<number>();

/** The recipe key each processed clip's cache was made from, so no render hears an old one. */
const fxKeys = new Map<string, string>();

function dropCache(e: Engine, sid: string): void {
  const old = sources.get(sid);
  if (old) for (const b of old.channels) e.free(b);
  sources.delete(sid);
}

/** Every processed clip of the project has a cache made from its current recipe, and no other
 *  clip has one: an aux render or an export never hears a stale, missing or refused cache. */
const clipStats = new Map<string, [string, ClipStats][]>();
const clipErrors = new Map<string, string>();

function ensureClips(e: Engine, p: Project, chains = true): void {
  const want = new Set<string>();
  for (const t of p.tracks) {
    for (const c of t.clips) {
      const key = clipFxKey(p, t, c, e.version);
      if (key === null || !sources.has(c.source)) continue;
      const sid = fxSourceId(c.id);
      want.add(sid);
      if (fxKeys.get(sid) === key && sources.has(sid)) continue;
      dropCache(e, sid);
      fxKeys.delete(sid);
      const st = new Map<string, ClipStats>();
      clipErrors.delete(c.id);
      try {
        const energy = { dry: 0, wet: 0 };
        // The page's clock times the Spectral Attenuator for its window (display only).
        const channels = renderClipFx(e, p, t, c, sources, st, energy, () => performance.now());
        if (channels) {
          sources.set(sid, { channels: channels.map((b) => e.load(b)), energy });
          fxKeys.set(sid, key);
        }
        clipStats.set(c.id, [...st]);
      } catch (err) {
        // This clip plays dry and says why; the others still render.
        clipErrors.set(c.id, err instanceof Error ? err.message : String(err));
      }
    }
  }
  for (const sid of [...fxKeys.keys()]) {
    if (want.has(sid)) continue;
    dropCache(e, sid);
    fxKeys.delete(sid);
  }
  // The owner's Smart-Rider plays in the chains, so every render that runs them needs its gains.
  if (chains) {
    smartOf(e).ensure(p, sources);
    fitOf(e).ensure(p, sources);
  }
}

let smartRides: SmartRides | null = null;
const smartOf = (e: Engine): SmartRides => (smartRides ??= new SmartRides(e));

/** What a run's reply carries: copies, as the worker keeps its own for its renders. */
function runCopy(r: SmartRun): { readonly run: SmartRun; readonly move: ArrayBuffer[] } {
  const c = { ...r, ride: r.ride.slice(), ess: r.ess.slice(), breath: r.breath.slice(), click: r.click.slice(), pop: r.pop.slice(), net: r.net.slice(), inLo: r.inLo.slice(), inHi: r.inHi.slice(), outLo: r.outLo.slice(), outHi: r.outHi.slice(), subAt: r.subAt.slice(), sub: r.sub.slice() };
  return { run: c, move: [c.ride, c.ess, c.breath, c.click, c.pop, c.net, c.inLo, c.inHi, c.outLo, c.outHi, c.subAt, c.sub].map((x) => x.buffer) };
}

let fitRides: FitRides | null = null;
const fitOf = (e: Engine): FitRides => (fitRides ??= new FitRides(e));
type RideRequest = Extract<MixRequest, { type: "ride" }>;
/** Channels the fitted Smart-rider has been asked to read and has not, the last asked for each. */
const fitWaiting = new Map<string, RideRequest>();
/** The one it is reading, a window of 3 s at a time, so that a render never waits behind it. */
let fitRun: { readonly m: RideRequest; readonly job: FitJob } | null = null;

function sendFit(m: RideRequest, run: FitRun | null): void {
  // A copy each: the worker keeps its own for the renders that play it.
  const c = run && { ...run, depth: run.depth.slice(), features: run.features.slice(), gain: run.gain.slice(), shape: run.shape.slice() };
  self.postMessage({ type: "ride", strip: m.strip, key: m.key, events: [], fit: c } satisfies MixReply, c ? [c.depth.buffer, c.features.buffer, c.gain.buffer, c.shape.buffer] : []);
}

function stepFit(e: Engine): void {
  const m = fitRun?.m ?? fitWaiting.values().next().value!;
  try {
    const f = fitOf(e);
    if (!fitRun) {
      fitWaiting.delete(m.strip);
      ensureClips(e, m.project, false);
      const t = m.project.tracks.find((x) => x.id === m.strip);
      const key = t ? rideKey(m.project, t, e.version) : null;
      if (!t || key === null) throw new Error("That channel has no Smart-rider any more.");
      const had = f.found(m.strip, key);
      const job = had === undefined ? f.begin(m.project, t, sources) : null;
      if (!job) return sendFit(m, had ?? null);
      fitRun = { m, job };
      self.postMessage({ type: "ridepart", strip: m.strip, key: m.key, done: 0, total: job.windows } satisfies MixReply);
      return;
    }
    const { job } = fitRun;
    // Asked again since, for other audio or another chain: this reading is let go.
    if (fitWaiting.has(m.strip) && fitWaiting.get(m.strip)!.key !== m.key) {
      f.drop();
      fitRun = null;
      return;
    }
    if (!f.step(job)) {
      self.postMessage({ type: "ridepart", strip: m.strip, key: m.key, done: job.done, total: job.windows } satisfies MixReply);
      return;
    }
    fitRun = null;
    const got = f.found(m.strip, job.key);
    if (got !== undefined) return sendFit(m, got);
    // A render read another channel meanwhile and took its place: from the start.
    if (!fitWaiting.has(m.strip)) fitWaiting.set(m.strip, m);
  } catch (err) {
    fitRun = null;
    self.postMessage({ type: "ride", strip: m.strip, key: m.key, events: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runFitSave(e: Engine, m: Extract<MixRequest, { type: "fitsave" }>): void {
  try {
    ensureClips(e, m.project, false);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const pcm = t ? fitOf(e).pcm(m.project, t, sources, m.ridden) : null;
    if (!pcm) throw new Error("the channel has no audio to save");
    const file = wavFile(48_000, 1, 16, pcm);
    self.postMessage({ type: "fitsave", id: m.id, file } satisfies MixReply, [file.buffer]);
  } catch (err) {
    self.postMessage({ type: "fitsave", id: m.id, file: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** Each strip's Smart-rider analysis (events and the Leveler's curve) and the key it was made with. */
const rideEvents = new Map<string, { readonly key: string; readonly found: RideAnalysis }>();

/** Every Smart-rider of the project has events found from its current input. */
function ensureRides(e: Engine, p: Project): void {
  for (const t of p.tracks) {
    const key = riderSlot(t)?.m.smart || riderSlot(t)?.m.fit ? null : rideKey(p, t, e.version);
    if (key === null) {
      rideEvents.delete(t.id);
      continue;
    }
    if (rideEvents.get(t.id)?.key === key) continue;
    rideEvents.set(t.id, { key, found: analyseRide(e, p, t, sources) });
  }
  for (const id of [...rideEvents.keys()]) if (!p.tracks.some((t) => t.id === id)) rideEvents.delete(id);
}

/** Each channel's binaural bounce and the key it was made with, with its ear correlation once
 *  the page has asked for the bounce. */
const bins = new Map<string, { readonly key: string; readonly audio: BinauralAudio; readonly iacc?: number }>();

/** Every channel of a Binaural project has a bounce made from its current recipe. */
function ensureBins(e: Engine, p: Project): Map<string, BinauralAudio> {
  const out = new Map<string, BinauralAudio>();
  for (const t of p.tracks) {
    const key = binauralKey(p, t, e.version);
    if (key === null) {
      bins.delete(t.id);
      continue;
    }
    let got = bins.get(t.id);
    if (got?.key !== key) {
      got = { key, audio: renderBinaural(e, p, t, sources) };
      bins.set(t.id, got);
    }
    out.set(t.id, got.audio);
  }
  for (const id of [...bins.keys()]) if (!p.tracks.some((t) => t.id === id)) bins.delete(id);
  return out;
}

/** Each channel's compensation solve and the key it was made with. */
const solves = new Map<string, { readonly key: string; readonly solve: SendSolve }>();

/** The compensation the mix applies: locked ones from the project, the rest solved now. */
function ensureSolves(e: Engine, p: Project): Map<string, SendSolve> {
  const out = new Map<string, SendSolve>();
  for (const t of p.tracks) {
    const locked = t.sendComp?.locked;
    if (locked && t.sendComp!.mode !== "off") {
      out.set(t.id, locked);
      continue;
    }
    const key = sendCompKey(p, t, e.version);
    if (key === null) continue;
    let got = solves.get(t.id);
    if (got?.key !== key) {
      got = { key, solve: solveSendComp(e, p, t, sources) };
      solves.set(t.id, got);
    }
    out.set(t.id, got.solve);
  }
  return out;
}

/** The last whole-song auto-gain measure and the key it was made from. Every render in this
 *  worker uses these values (`LiveChains.autoGains`), so an aux, a master render or an export
 *  sounds as playback does; an export or a master render measures first if they are out of date. */
let autoGainsAt: { readonly key: string; readonly values: ReadonlyMap<string, AutoGainValue> } | null = null;

function ensureAutoGains(e: Engine, p: Project, rides?: ReadonlyMap<string, readonly LanePoint[]>, compensation?: ReadonlyMap<string, SendSolve>): ReadonlyMap<string, AutoGainValue> {
  const key = autoGainKey(p, e.version);
  if (key === null) {
    LiveChains.autoGains = new Map();
    return LiveChains.autoGains;
  }
  if (autoGainsAt?.key !== key) {
    // The channels and groups first; the auxes they feed are rendered with those values, then
    // the auxes' own modules are measured on them.
    const opts = { ...(rides ? { rides } : {}), ...(compensation ? { compensation } : {}) };
    let values = measureAutoGains(e, p, sources, opts);
    LiveChains.autoGains = values;
    if (p.auxes.some((a) => a.modules.some((m) => (m.kind === "eq" || m.kind === "comp") && m.autoGain === true))) {
      values = measureAutoGains(e, p, sources, { ...opts, auxes: renderAllAuxes(e, p, sources) });
    }
    autoGainsAt = { key, values };
  }
  LiveChains.autoGains = autoGainsAt.values;
  return autoGainsAt.values;
}

/** PAN+'s last whole-song measure for the format and what it was made from (the project and the
 *  compensation it heard). A master render and an export are given it, so they sound as playback
 *  does; they measure first when it is out of date. */
let formatsAt: { readonly key: string; readonly values: FormatGains } | null = null;

async function ensureFormats(e: Engine, p: Project, auxes: ReadonlyMap<string, AuxAudio>, rides: ReadonlyMap<string, readonly LanePoint[]>, binaural: ReadonlyMap<string, BinauralAudio>, compensation: ReadonlyMap<string, SendSolve>): Promise<FormatGains> {
  const project = formatsKey(p, e.version);
  if (project === null) return NO_FORMAT_GAINS;
  const key = JSON.stringify([project, [...compensation].sort((a, b) => (a[0] < b[0] ? -1 : 1))]);
  if (formatsAt?.key !== key) formatsAt = { key, values: await measureFormats(e, p, sources, { auxes, rides, binaural, compensation }) };
  return formatsAt.values;
}

/** The master chain's last render per format (the three bounces), with the key it was made from. */
const masterCache = new Map<OutFormat, { key: string; audio: MasterAudio }>();

/** The master render for a project, made once per key; null when the master changes nothing. */
async function ensureMaster(e: Engine, p: Project, auxes: ReadonlyMap<string, AuxAudio>, rides: ReadonlyMap<string, readonly LanePoint[]>, binaural: ReadonlyMap<string, BinauralAudio>, compensation: ReadonlyMap<string, SendSolve>, formats: FormatGains): Promise<MasterAudio | null> {
  const key = masterKey(p, e.version, compensation);
  if (key === null) return null;
  const f = formatOf(p);
  const had = masterCache.get(f);
  if (had?.key === key) return had.audio;
  const end = exportEnd(p, auxes, sources, binaural);
  if (end <= 0) return null;
  // The chain runs over the song from its first clip, so the empty pre-roll before bar 1 does
  // not count in its readings (active %, loudness); the pre-roll stays silent.
  const start = Math.min(projectStart(p), end - 1);
  const pre = await renderRange(e, p, sources, auxes, start, end, undefined, rides, binaural, compensation, { premaster: true, formats });
  const song = applyMasterChain(e, p, pre!.l, pre!.r);
  const pad = (x: Float32Array<ArrayBuffer>) => {
    if (start === 0) return x;
    const out = new Float32Array(end);
    out.set(x, start);
    return out;
  };
  const audio = { ...song, l: pad(song.l), r: pad(song.r), start };
  masterCache.set(f, { key, audio });
  return audio;
}

async function runMaster(e: Engine, m: Extract<MixRequest, { type: "master" }>): Promise<void> {
  exporting++;
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const binaural = ensureBins(e, m.project);
    const compensation = m.compensation ? new Map(m.compensation) : ensureSolves(e, m.project);
    ensureAutoGains(e, m.project, rides, compensation);
    const auxes = renderAllAuxes(e, m.project, sources);
    const formats = await ensureFormats(e, m.project, auxes, rides, binaural, compensation);
    const got = await ensureMaster(e, m.project, auxes, rides, binaural, compensation, formats);
    if (!got) throw new Error("The master has nothing to render.");
    const l = got.l.slice();
    const r = got.r.slice();
    self.postMessage({ type: "master", key: m.key, format: m.format, l, r, report: got.report, eq: got.eq, start: got.start ?? 0, meqK: got.meqK ?? 1, maxK: got.maxK ?? 1, matchK: got.matchK ?? 1, matchDb: got.matchDb ?? 0 } satisfies MixReply, [l.buffer, r.buffer]);
  } catch (err) {
    self.postMessage({ type: "master", key: m.key, format: m.format, l: null, r: null, report: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

/** Master Metrics' reading of the format's master render (after the owner's Master Metrics
 *  artifact), from the song's first clip to its end. With a vocal feed, its Vocal − rest rows are
 *  the feed's as solo plays it against the mix before the master (where the feed is still a part of
 *  it), in place of the estimate. */
async function runMetrics(e: Engine, m: Extract<MixRequest, { type: "metrics" }>): Promise<void> {
  exporting++;
  let start = 0;
  try {
    const p = m.project;
    ensureClips(e, p);
    ensureRides(e, p);
    const rides = ridesAll(e, p);
    const binaural = ensureBins(e, p);
    const compensation = m.compensation ? new Map(m.compensation) : ensureSolves(e, p);
    ensureAutoGains(e, p, rides, compensation);
    const auxes = renderAllAuxes(e, p, sources);
    const formats = await ensureFormats(e, p, auxes, rides, binaural, compensation);
    const got = await ensureMaster(e, p, auxes, rides, binaural, compensation, formats);
    if (!got) throw new Error("The master has nothing to render.");
    start = got.start ?? 0;
    const end = got.l.length;
    if (end <= start) throw new Error("There is no audio to read.");
    const l = got.l.subarray(start, end);
    const r = got.r.subarray(start, end);
    let song = e.metricsSong(l, r, null, p.rate);
    if (m.vocal !== null) {
      const pre = metricsOnly(p) ? { l, r } : await renderRange(e, p, sources, auxes, start, end, undefined, rides, binaural, compensation, { premaster: true, formats });
      const fp = metricsFeed(p, m.vocal);
      const feed = fp ? await renderRange(e, fp, sources, auxes, start, end, undefined, rides, binaural, compensation, { premaster: true, formats }) : null;
      const zero = new Float32Array(end - start);
      const rows = e.metricsVocal(feed ? { l: feed.l, r: feed.r } : { l: zero, r: zero }, { l: pre!.l, r: pre!.r }, p.rate);
      song.rows.set(rows, 7 * song.nseg);
      song = { ...song, estimate: false };
    }
    self.postMessage({ type: "metrics", key: m.key, format: m.format, song, start } satisfies MixReply, [song.rows.buffer, song.bands.buffer, song.bandE.buffer, song.spec.buffer] as ArrayBuffer[]);
  } catch (err) {
    self.postMessage({ type: "metrics", key: m.key, format: m.format, song: null, start, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

/** Master Metrics' reference track read as the mix is: its sides, or for the Mono format their
 *  fold (the mix's own). */
function runMetricsRef(e: Engine, m: Extract<MixRequest, { type: "metricsref" }>): void {
  try {
    const [l, r] = m.channels;
    if (!l || l.length === 0) throw new Error("There is no audio to read.");
    let a: Float32Array = l;
    let b: Float32Array = r ?? l;
    if (m.mono && r) {
      const bl = e.load(l);
      const br = e.load(r);
      try {
        e.monoFold(bl, br);
        a = b = e.read(bl).slice();
      } finally {
        e.free(bl);
        e.free(br);
      }
    }
    const song = e.metricsSong(a, b, null, m.rate);
    self.postMessage({ type: "metricsref", ref: m.ref, mono: m.mono, song } satisfies MixReply, [song.rows.buffer, song.bands.buffer, song.bandE.buffer, song.spec.buffer] as ArrayBuffer[]);
  } catch (err) {
    self.postMessage({ type: "metricsref", ref: m.ref, mono: m.mono, song: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** The reference player's match (version 8, owner's list: "one hold switches the monitor from
 *  the mix to the reference, matched in loudness"): the gated integrated loudness of the mix as
 *  heard (after the master chain when it has one), from the song's first clip to its end, and
 *  of the reference, with the reference's largest sample. */
async function runMixLoud(e: Engine, m: Extract<MixRequest, { type: "mixloud" }>): Promise<void> {
  exporting++;
  const lufsOf = (l: Float32Array, r: Float32Array): number => {
    const bl = e.load(l);
    const br = e.load(r);
    try {
      return e.integratedLoudness(bl, br, m.project.rate);
    } finally {
      e.free(bl);
      e.free(br);
    }
  };
  try {
    const p = m.project;
    const [rl, rr] = m.channels;
    let refPeak = 0;
    for (const c of m.channels) for (let i = 0; i < c.length; i++) refPeak = Math.max(refPeak, Math.abs(c[i]!));
    const refLufs = rl ? lufsOf(rl, rr ?? rl) : null;
    ensureClips(e, p);
    ensureRides(e, p);
    const rides = ridesAll(e, p);
    const binaural = ensureBins(e, p);
    const compensation = ensureSolves(e, p);
    ensureAutoGains(e, p, rides, compensation);
    const auxes = renderAllAuxes(e, p, sources);
    const formats = await ensureFormats(e, p, auxes, rides, binaural, compensation);
    const master = await ensureMaster(e, p, auxes, rides, binaural, compensation, formats);
    let mix: number | null = null;
    if (master) mix = lufsOf(master.l.subarray(master.start ?? 0), master.r.subarray(master.start ?? 0));
    else {
      const end = exportEnd(p, auxes, sources, binaural);
      if (end > 0) {
        const start = Math.min(projectStart(p), end - 1);
        const pre = await renderRange(e, p, sources, auxes, start, end, undefined, rides, binaural, compensation, { premaster: true, formats });
        if (pre) mix = lufsOf(pre.l, pre.r);
      }
    }
    self.postMessage({ type: "mixloud", key: m.key, ref: m.ref, mix: mix !== null && mix > -199 ? mix : null, refLufs: refLufs !== null && refLufs > -199 ? refLufs : null, refPeak, ...(mix === null || mix <= -199 ? { message: "the mix is silent" } : {}) } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "mixloud", key: m.key, ref: m.ref, mix: null, refLufs: null, refPeak: 0, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

/** Loudness-matched X (version 8): the last pair of renders, by key, and the match at a time. */
let xPair: { readonly key: string; readonly pair: XPair } | null = null;

function runXMatch(e: Engine, m: Extract<MixRequest, { type: "xmatch" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    if (!t) throw new Error("That channel is gone.");
    if (xPair?.key !== m.key) {
      xPair = null;
      const pair = renderXPair(e, m.project, t, m.bypass, sources, m.gains);
      if (!pair) throw new Error("the channel has no audio yet");
      xPair = { key: m.key, pair };
    }
    const db = xMatchDb(e, xPair.pair, m.project.rate, m.at);
    self.postMessage({ type: "xmatch", key: m.key, at: m.at, db, ...(db === null ? { message: "the channel is silent there" } : {}) } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "xmatch", key: m.key, at: m.at, db: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** Smart-rider's rides with each channel's sidechain gain added (version 8: a keyed Compressor
 *  and the Volume shaper), worked out once per key. */
const keyedCache = new Map<string, { readonly key: string; readonly pts: LanePoint[] | null }>();
function keyedOf(e: Engine, p: Project): Map<string, LanePoint[]> {
  const out = new Map<string, LanePoint[]>();
  for (const t of p.tracks) {
    const key = keyedKey(p, t, e.version);
    if (key === null) {
      keyedCache.delete(t.id);
      continue;
    }
    let got = keyedCache.get(t.id);
    if (got?.key !== key) {
      got = { key, pts: keyedGains(e, p, t, sources) };
      keyedCache.set(t.id, got);
    }
    if (got.pts) out.set(t.id, got.pts);
  }
  return out;
}
function ridesAll(e: Engine, p: Project): Map<string, LanePoint[]> {
  return withKeyed(ridesOf(p, new Map([...rideEvents].map(([id, r]) => [id, r.found]))), keyedOf(e, p));
}

/** The sidechain gains for the page's playback (version 8), by channel, with their key. */
function runKeyed(e: Engine, m: Extract<MixRequest, { type: "keyed" }>): void {
  try {
    ensureClips(e, m.project);
    const k = keyedOf(e, m.project);
    self.postMessage({ type: "keyed", key: m.key, gains: [...k] } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "keyed", key: m.key, gains: [], message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** While an export runs nothing else touches the caches it reads; changes wait for its end. */
let exporting = 0;
const deferred: MixRequest[] = [];

async function exportMix(m: Extract<MixRequest, { type: "export" }>): Promise<void> {
  const e = engine!;
  const post = (r: MixReply, t: Transferable[] = []) => self.postMessage(r, t);
  exporting++;
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const binaural = ensureBins(e, m.project);
    // The compensation heard is the one exported, frozen solves included (p. 71).
    const compensation = m.compensation ? new Map(m.compensation) : ensureSolves(e, m.project);
    // The auto-gain heard is the one exported: measured over the whole song.
    ensureAutoGains(e, m.project, rides, compensation);
    const auxes = renderAllAuxes(e, m.project, sources);
    // PAN+'s Keep level and Match loudness heard are the ones exported: measured over the song.
    const formats = await ensureFormats(e, m.project, auxes, rides, binaural, compensation);
    const to = m.to ?? exportEnd(m.project, auxes, sources, binaural);
    const master = await ensureMaster(e, m.project, auxes, rides, binaural, compensation, formats);
    const out = await renderRange(e, m.project, sources, auxes, m.from, to, async (done, total) => {
      post({ type: "progress", id: m.id, done, total });
      await new Promise((r) => setTimeout(r, 0)); // let a cancel arrive
      return !cancelled.has(m.id);
    }, rides, binaural, compensation, master ? { master, formats } : { formats });
    if (!out) return post({ type: "exported", id: m.id, result: null });
    const l = e.load(out.l);
    const r = e.load(out.r);
    try {
      // The Mono format is one channel (the mix folds both sides into the left and the right
      // alike, so the left is the whole of it); Stereo and Binaural are two.
      const mono = formatOf(m.project) === "mono";
      const inter = mono ? out.l.slice() : interleave(out.l, out.r);
      const file = m.format === "mp3" ? await encodeMp3(out.l, mono ? null : out.r, m.project.rate) : m.format === "opus" ? await encodeOpus(out.l, mono ? out.l : out.r, m.project.rate) : wavFile(m.project.rate, mono ? 1 : 2, m.bits, m.bits === 32 ? new Uint8Array(inter.buffer) : e.pcm(l, mono ? null : r, m.bits, m.seed));
      const result: ExportResult = {
        file,
        frames: out.l.length,
        channels: mono ? 1 : 2,
        lufs: mono ? e.integratedLoudness(l, null, m.project.rate) : e.integratedLoudness(l, r, m.project.rate),
        truePeak: mono ? e.truePeak(l) : Math.max(e.truePeak(l), e.truePeak(r)),
        hash: e.hash(inter),
      };
      post({ type: "exported", id: m.id, result }, [result.file.buffer]);
    } finally {
      e.free(l);
      e.free(r);
    }
  } catch (err) {
    post({ type: "exported", id: m.id, result: null, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(m.id);
    exporting--;
    if (exporting === 0) {
      for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
      if ((queue.length || satRun || satWaiting.length || fitRun || fitWaiting.size) && !busy) {
        busy = true;
        setTimeout(drain, 0);
      }
    }
  }
}

/** Stems in one pass (version 8): every ticked strip from the same sample to the end of the
 *  longest tail, before the master; a stem whose sides are the same is one channel. */
async function exportStems(m: Extract<MixRequest, { type: "stems" }>): Promise<void> {
  const e = engine!;
  const post = (r: MixReply, t: Transferable[] = []) => self.postMessage(r, t);
  exporting++;
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const binaural = ensureBins(e, m.project);
    const compensation = m.compensation ? new Map(m.compensation) : ensureSolves(e, m.project);
    ensureAutoGains(e, m.project, rides, compensation);
    const auxes = renderAllAuxes(e, m.project, sources);
    const formats = await ensureFormats(e, m.project, auxes, rides, binaural, compensation);
    const to = exportEnd(m.project, auxes, sources, binaural);
    const targets = stemTargets(m.project).filter((t) => m.ids.includes(t.id));
    const names = stemFileNames(targets);
    const per = to - m.from;
    const total = per * targets.length;
    const out: StemFile[] = [];
    for (let k = 0; k < targets.length; k++) {
      const t = targets[k]!;
      const q = stemProject(m.project, t.id)!;
      const got = await renderRange(e, q, sources, auxes, m.from, to, async (done) => {
        post({ type: "progress", id: m.id, done: k * per + done, total });
        await new Promise((r) => setTimeout(r, 0)); // let a cancel arrive
        return !cancelled.has(m.id);
      }, rides, binaural, compensation, { formats, premaster: true });
      if (!got) return post({ type: "stems", id: m.id, stems: null });
      const mono = formatOf(m.project) === "mono" || sameSides(got.l, got.r);
      const l = e.load(got.l);
      const r = e.load(got.r);
      try {
        const inter = mono ? got.l.slice() : interleave(got.l, got.r);
        const file = wavFile(m.project.rate, mono ? 1 : 2, m.bits, m.bits === 32 ? new Uint8Array(inter.buffer) : e.pcm(l, mono ? null : r, m.bits, m.seed));
        out.push({ id: t.id, name: names.get(t.id)!, file, frames: got.l.length, channels: mono ? 1 : 2, lufs: mono ? e.integratedLoudness(l, null, m.project.rate) : e.integratedLoudness(l, r, m.project.rate), truePeak: mono ? e.truePeak(l) : Math.max(e.truePeak(l), e.truePeak(r)), hash: e.hash(inter) });
      } finally {
        e.free(l);
        e.free(r);
      }
    }
    post({ type: "stems", id: m.id, stems: out }, out.map((s) => s.file.buffer));
  } catch (err) {
    post({ type: "stems", id: m.id, stems: null, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(m.id);
    exporting--;
    if (exporting === 0) {
      for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
      if ((queue.length || satRun || satWaiting.length || fitRun || fitWaiting.size) && !busy) {
        busy = true;
        setTimeout(drain, 0);
      }
    }
  }
}

self.onmessage = (e: MessageEvent<MixRequest>) => {
  const m = e.data;
  if (m.type === "cancel") {
    cancelled.add(m.id);
    return;
  }
  if (m.type === "init") {
    engine = Engine.fromModule(m.module);
    return;
  }
  if (m.type === "stats" && !engine) {
    self.postMessage({ type: "stats", id: m.id, engineBytes: 0, cacheBytes: 0 } satisfies MixReply);
    return;
  }
  if (!engine) return;
  // While an export runs, changes to the caches wait for its end, and so does their measure.
  if (exporting && (m.type === "source" || m.type === "forget" || m.type === "drop" || m.type === "clear" || m.type === "stats")) {
    deferred.push(m);
    return;
  }
  if (m.type === "stats") {
    self.postMessage({ type: "stats", id: m.id, engineBytes: engine.memoryBytes, cacheBytes: workerCacheBytes() } satisfies MixReply);
    return;
  }
  if (m.type === "source") {
    // A cache made again (a magic crossfade or a processed clip) replaces the old one.
    const old = sources.get(m.id);
    if (old) for (const c of old.channels) engine!.free(c);
    sources.set(m.id, { channels: m.channels.map((c) => engine!.load(c)) });
    return;
  }
  if (m.type === "forget") {
    clearCaches(engine);
    for (const s of sources.values()) for (const c of s.channels) engine.free(c);
    sources.clear();
    return;
  }
  if (m.type === "drop") {
    dropCache(engine, m.id);
    fxKeys.delete(m.id);
    return;
  }
  if (m.type === "clear") {
    clearCaches(engine);
    return;
  }
  if (m.type === "export") {
    void exportMix(m);
    return;
  }
  if (m.type === "stems") {
    void exportStems(m);
    return;
  }
  // Saturation's loudness line is for the display only: it waits behind everything playback
  // needs and runs a slice at a time (see `stepSatLoud`); a newer one for the same module takes
  // its place.
  if (m.type === "satloud") {
    const at = satWaiting.findIndex((j) => j.module === m.module);
    if (at >= 0) satWaiting.splice(at, 1);
    satWaiting.push(m);
    if (!busy) {
      busy = true;
      setTimeout(drain, 0);
    }
    return;
  }
  // A render waits in the queue; a newer one for the same clip or aux takes its place.
  const tagOf = (j: Job) => (j.type === "meqref" ? `meqref:${j.ref}` : j.type === "metrics" ? `metrics:${j.format}` : j.type === "metricsref" ? `metricsref:${j.ref}:${j.mono}` : j.type === "mixloud" ? "mixloud" : j.type === "xmatch" ? "xmatch" : j.type === "keyed" ? "keyed" : j.type === "clipfx" ? `clip:${j.clip}` : j.type === "ride" ? `ride:${j.strip}` : j.type === "fitsave" ? `fs:${j.id}` : j.type === "smartfresh" ? `sf:${j.strip}` : j.type === "compview" ? `cv:${j.module}` : j.type === "rideview" ? `rv:${j.strip}` : j.type === "eqview" ? `ev:${j.module}` : j.type === "eqreadout" ? `er:${j.module}` : j.type === "binaural" ? `bin:${j.strip}` : j.type === "sendcomp" ? `sc:${j.strip}` : j.type === "master" ? `master:${j.format}` : j.type === "autogain" ? "autogain" : j.type === "formats" ? "formats" : j.type === "panplus" ? "panplus" : `aux:${j.aux}`);
  const tag = tagOf(m);
  const at = queue.findIndex((j) => tagOf(j) === tag);
  if (at >= 0) queue.splice(at, 1);
  queue.push(m);
  if (!busy) {
    busy = true;
    setTimeout(drain, 0);
  }
};

/** The bytes of every render the worker holds (the originals are not a cache). */
function workerCacheBytes(): number {
  let n = 0;
  for (const sid of fxKeys.keys()) for (const b of sources.get(sid)?.channels ?? []) n += b.length * 4;
  for (const { audio } of masterCache.values()) n += (audio.l.length + audio.r.length) * 4;
  for (const { audio } of bins.values()) n += (audio.l.length + audio.r.length) * 4;
  return n;
}

function clearCaches(e: Engine): void {
  for (const sid of [...fxKeys.keys()]) dropCache(e, sid);
  fxKeys.clear();
  clipStats.clear();
  clipErrors.clear();
  masterCache.clear();
  bins.clear();
  rideEvents.clear();
  smartRides?.clear();
  fitRides?.clear();
  fitRun = null;
  fitWaiting.clear();
  solves.clear();
  compInput = null;
  rideInput = null;
  eqInput = null;
  satInput = null;
  autoGainsAt = null;
  formatsAt = null;
  // Queued jobs stay: each carries its own project and key, and the page checks the key of
  // every reply.
}

type Job = Extract<MixRequest, { type: "fitsave" | "smartfresh" | "keyed" | "xmatch" | "mixloud" | "render" | "clipfx" | "ride" | "compview" | "rideview" | "eqview" | "eqreadout" | "binaural" | "sendcomp" | "master" | "autogain" | "formats" | "panplus" | "meqref" | "metrics" | "metricsref" }>;
const queue: Job[] = [];
let busy = false;

/** One job, then a pause so newer requests arrive before the next is picked. */
function drain(): void {
  if (exporting) {
    busy = false; // the export restarts the queue when it ends
    return;
  }
  const m = queue.shift();
  if (!m && engine && (fitRun || fitWaiting.size)) {
    stepFit(engine);
    setTimeout(drain, 0);
    return;
  }
  if (!m && engine && (satRun || satWaiting.length)) {
    stepSatLoud(engine);
    setTimeout(drain, 0);
    return;
  }
  if (!m || !engine) {
    busy = false;
    return;
  }
  if (m.type === "clipfx") runClip(engine, m);
  else if (m.type === "ride") runRide(engine, m);
  else if (m.type === "fitsave") runFitSave(engine, m);
  else if (m.type === "smartfresh") runSmartFresh(engine, m);
  else if (m.type === "compview" && m.strip === MASTER_ID) {
    // The master's Compressor reads the whole mix: the queue goes on when it is done (a bug scan
    // of revision 8 found the queue stopped behind it).
    void runMasterCompView(engine, m).then(() => setTimeout(drain, 0));
    return;
  } else if (m.type === "compview") runCompView(engine, m);
  else if (m.type === "rideview") runRideView(engine, m);
  else if (m.type === "eqview") runEqView(engine, m);
  else if (m.type === "eqreadout") runEqReadout(engine, m);
  else if (m.type === "binaural") runBin(engine, m);
  else if (m.type === "sendcomp") runSendComp(engine, m);
  else if (m.type === "autogain") runAutoGain(engine, m);
  else if (m.type === "meqref") runMeqRef(engine, m);
  else if (m.type === "metricsref") runMetricsRef(engine, m);
  else if (m.type === "mixloud") {
    // The reference's loudness match renders the mix: the queue goes on when it is done.
    void runMixLoud(engine, m).then(() => setTimeout(drain, 0));
    return;
  }
  else if (m.type === "xmatch") runXMatch(engine, m);
  else if (m.type === "keyed") runKeyed(engine, m);
  else if (m.type === "metrics") {
    // Metrics reads the whole song (and renders the vocal feed): the queue goes on after it.
    void runMetrics(engine, m).then(() => setTimeout(drain, 0));
    return;
  } else if (m.type === "master") {
    // The master renders the whole song: the queue goes on when it is done.
    void runMaster(engine, m).then(() => setTimeout(drain, 0));
    return;
  } else if (m.type === "formats") {
    // So does PAN+'s measure (twice over).
    void runFormats(engine, m).then(() => setTimeout(drain, 0));
    return;
  } else if (m.type === "panplus") {
    // And its window's figures (each bounce).
    void runPanPlus(engine, m).then(() => setTimeout(drain, 0));
    return;
  } else runAux(engine, m);
  setTimeout(drain, 0);
}

/** A reference track read for each bounce, the format heard first; each is said as it is done. */
function runMeqRef(e: Engine, m: Extract<MixRequest, { type: "meqref" }>): void {
  for (const f of [m.first, ...(["mono", "stereo", "binaural"] as const).filter((x) => x !== m.first)]) {
    try {
      const analysis = meqRefAnalyse(e, m.channels, m.rate, f);
      self.postMessage({ type: "meqref", ref: m.ref, format: f, analysis } satisfies MixReply, [analysis.m.buffer, ...(analysis.s ? [analysis.s.buffer] : [])]);
    } catch (err) {
      self.postMessage({ type: "meqref", ref: m.ref, format: f, analysis: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
    }
  }
}

async function runFormats(e: Engine, m: Extract<MixRequest, { type: "formats" }>): Promise<void> {
  exporting++;
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const binaural = ensureBins(e, m.project);
    const compensation = ensureSolves(e, m.project);
    ensureAutoGains(e, m.project, rides, compensation);
    const auxes = renderAllAuxes(e, m.project, sources);
    const values = await ensureFormats(e, m.project, auxes, rides, binaural, compensation);
    self.postMessage({ type: "formats", key: m.key, values: formatValues(values) } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "formats", key: m.key, values: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

async function runPanPlus(e: Engine, m: Extract<MixRequest, { type: "panplus" }>): Promise<void> {
  exporting++;
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const binaural = ensureBins(e, m.project);
    const compensation = ensureSolves(e, m.project);
    ensureAutoGains(e, m.project, rides, compensation);
    const auxes = renderAllAuxes(e, m.project, sources);
    const got = await measurePanPlus(e, m.project, sources, { auxes, rides, binaural, compensation }, true);
    // The format's gains are the same as its own measure's: kept for a master render or an export.
    const fk = formatsKey(m.project, e.version);
    if (fk !== null) formatsAt = { key: JSON.stringify([fk, [...compensation].sort((a, b) => (a[0] < b[0] ? -1 : 1))]), values: got.gains };
    self.postMessage({ type: "panplus", key: m.key, gains: formatValues(got.gains), mono: formatValues(got.mono), overview: got.overview ? panOverviewValues(got.overview) : null } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "panplus", key: m.key, gains: null, mono: null, overview: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

function runAutoGain(e: Engine, m: Extract<MixRequest, { type: "autogain" }>): void {
  try {
    ensureClips(e, m.project);
    ensureRides(e, m.project);
    const rides = ridesAll(e, m.project);
    const values = ensureAutoGains(e, m.project, rides, ensureSolves(e, m.project));
    self.postMessage({ type: "autogain", key: m.key, values: [...values] } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "autogain", key: m.key, values: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runAux(e: Engine, m: Extract<MixRequest, { type: "render" }>): void {
  try {
    ensureClips(e, m.project);
    const looks = new Map<string, ReverbLook>();
    const out = renderAux(e, m.project, m.aux, sources, looks);
    const reply: MixReply = { type: "rendered", id: m.id, aux: m.aux, key: m.key, l: out.l, r: out.r, looks: [...looks] };
    const stages = [...looks.values()].flatMap((x) => (x.stage ? [x.stage.dry.buffer, ...x.stage.stems.map((y) => y.buffer)] : []));
    self.postMessage(reply, [out.l.buffer, out.r.buffer, ...stages]);
  } catch (err) {
    const reply: MixReply = { type: "failed", id: m.id, aux: m.aux, key: m.key, message: err instanceof Error ? err.message : String(err) };
    self.postMessage(reply);
  }
}

function runClip(e: Engine, m: Extract<MixRequest, { type: "clipfx" }>): void {
  const sid = fxSourceId(m.clip);
  ensureClips(e, m.project, false);
  const why = clipErrors.get(m.clip);
  const b = sources.get(sid);
  const channels = !why && b && fxKeys.has(sid) ? b.channels.map((x) => e.read(x)) : null;
  const reply: MixReply = why
    ? { type: "clipfx", clip: m.clip, key: m.key, channels: null, stats: [], message: why }
    : { type: "clipfx", clip: m.clip, key: m.key, channels, stats: clipStats.get(m.clip) ?? [], ...(b?.energy ? { energy: b.energy } : {}) };
  self.postMessage(reply, channels ? channels.map((x) => x.buffer) : []);
}

function runSmartFresh(e: Engine, m: Extract<MixRequest, { type: "smartfresh" }>): void {
  try {
    ensureClips(e, m.project, false);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const got = t ? smartOf(e).find(m.project, t, sources) : null;
    if (!got) throw new Error("the channel has no audio to read");
    const { run, move } = runCopy(got);
    self.postMessage({ type: "smartfresh", strip: m.strip, key: m.key, run } satisfies MixReply, move);
  } catch (err) {
    self.postMessage({ type: "smartfresh", strip: m.strip, key: m.key, run: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runRide(e: Engine, m: Extract<MixRequest, { type: "ride" }>): void {
  const strip = m.project.tracks.find((x) => x.id === m.strip);
  if (strip && riderSlot(strip)?.m.fit) {
    // Read a window at a time once nothing else waits.
    fitWaiting.set(m.strip, m);
    return;
  }
  try {
    ensureClips(e, m.project, false);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const key = t ? rideKey(m.project, t, e.version) : null;
    if (!t || key === null) throw new Error("That channel has no Smart-rider any more.");
    if (riderSlot(t)?.m.smart) {
      const got = smartOf(e).find(m.project, t, sources, (done) => self.postMessage({ type: "ridepart", strip: m.strip, key: m.key, done } satisfies MixReply));
      const out = got && runCopy(got);
      self.postMessage({ type: "ride", strip: m.strip, key: m.key, events: [], smart: out ? out.run : null } satisfies MixReply, out ? out.move : []);
      return;
    }
    let got = rideEvents.get(t.id);
    if (got?.key !== key) {
      got = { key, found: analyseRide(e, m.project, t, sources) };
      rideEvents.set(t.id, got);
    }
    self.postMessage({ type: "ride", strip: m.strip, key: m.key, events: got.found.events, level: got.found.level } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "ride", strip: m.strip, key: m.key, events: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** The last compressor input rendered (one at a time: it is a whole channel), with its
 *  measures per detector. */
let compInput: { readonly key: string; readonly input: CompInput; readonly energy: Map<string, LoomEnergy> } | null = null;

/** The Master Compressor's lanes (version 8): what it hears is the whole mix before the master,
 *  from the song's first clip, through the master modules before it. Rendered once per key. */
async function runMasterCompView(e: Engine, m: Extract<MixRequest, { type: "compview" }>): Promise<void> {
  exporting++;
  try {
    const p = m.project;
    ensureClips(e, p);
    ensureRides(e, p);
    const comp = masterCompOf(p, m.module);
    const key = masterCompInputKey(p, m.module, e.version);
    const q = masterBeforeComp(p, m.module);
    if (!comp || key === null || !q) throw new Error("That compressor is no longer on the master.");
    if (compInput?.key !== key) {
      compInput = null;
      const rides = ridesAll(e, p);
      const binaural = ensureBins(e, p);
      const compensation = ensureSolves(e, p);
      ensureAutoGains(e, p, rides, compensation);
      const auxes = renderAllAuxes(e, p, sources);
      const formats = await ensureFormats(e, p, auxes, rides, binaural, compensation);
      const end = exportEnd(p, auxes, sources, binaural);
      if (end <= 0) throw new Error("The song has no audio to measure yet.");
      const start = Math.min(projectStart(p), end - 1);
      const pre = await renderRange(e, p, sources, auxes, start, end, undefined, rides, binaural, compensation, { premaster: true, formats });
      if (!pre) throw new Error("The song has no audio to measure yet.");
      const heard = applyMasterChain(e, q, pre.l, pre.r);
      compInput = { key, input: { from: start, l: heard.l, r: heard.r }, energy: new Map() };
    }
    const view = compView(e, compInput.input, p.rate, comp, compInput.energy);
    const bufs = [view.level, view.levelOut, view.gain, view.inLo, view.inHi, view.outLo, view.outHi].map((x) => x.buffer as ArrayBuffer);
    self.postMessage({ type: "compview", strip: m.strip, module: m.module, key: m.key, from: compInput.input.from, view } satisfies MixReply, bufs);
  } catch (err) {
    self.postMessage({ type: "compview", strip: m.strip, module: m.module, key: m.key, from: 0, view: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  } finally {
    exporting--;
    if (exporting === 0) for (const d of deferred.splice(0)) self.onmessage!(new MessageEvent("message", { data: d }));
  }
}

/** A channel's Compressor lanes (the master's are `runMasterCompView`, which `drain` waits for). */
function runCompView(e: Engine, m: Extract<MixRequest, { type: "compview" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const s = t ? compSlot(t, m.module) : null;
    // The page's measured auto-gains for the modules before it, as its playback uses them.
    const key = t ? compInputKey(m.project, t, m.module, e.version, m.gains) : null;
    if (!t || !s || key === null) throw new Error("That compressor is no longer on a channel.");
    if (compInput?.key !== key) {
      compInput = null;
      const input = renderCompInput(e, m.project, t, m.module, sources, m.gains);
      if (!input) throw new Error("The channel has no audio to measure yet.");
      compInput = { key, input, energy: new Map() };
    }
    const view = compView(e, compInput.input, m.project.rate, s.m, compInput.energy);
    const bufs = [view.level, view.levelOut, view.gain, view.inLo, view.inHi, view.outLo, view.outHi].map((x) => x.buffer as ArrayBuffer);
    self.postMessage({ type: "compview", strip: m.strip, module: m.module, key: m.key, from: compInput.input.from, view } satisfies MixReply, bufs);
  } catch (err) {
    self.postMessage({ type: "compview", strip: m.strip, module: m.module, key: m.key, from: 0, view: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** The last EQ input rendered (one at a time: it is a whole channel), with its key. */
let eqInput: { readonly key: string; readonly input: CompInput } | null = null;

function runEqView(e: Engine, m: Extract<MixRequest, { type: "eqview" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    // The page's measured auto-gains for the modules before it, as its playback uses them.
    const key = t ? eqInputKey(m.project, t, m.module, e.version, m.gains) : null;
    if (!t || key === null) throw new Error("That EQ is no longer on a channel.");
    if (eqInput?.key !== key) {
      eqInput = null;
      const input = renderEqInput(e, m.project, t, m.module, sources, m.gains);
      if (!input) throw new Error("The channel has no audio to measure yet.");
      eqInput = { key, input };
    }
    const spectrum = m.spectrum ? eqSpectrumOf(e, eqInput.input, m.project.rate) : undefined;
    const got = eqLevelsOf(e, eqInput.input, m.project.rate, m.bands);
    const levels = m.bands.map((b, i) => [eqDetectorKey(b), got[i] ?? null] as const);
    const bufs: ArrayBuffer[] = [];
    if (spectrum) bufs.push(spectrum.db.buffer, spectrum.mid.buffer, ...(spectrum.side ? [spectrum.side.buffer] : []));
    for (const x of got) if (x) bufs.push(x.levels.buffer);
    self.postMessage({ type: "eqview", strip: m.strip, module: m.module, key: m.key, ...(spectrum !== undefined ? { spectrum } : {}), levels } satisfies MixReply, bufs);
  } catch (err) {
    const levels = m.bands.map((b) => [eqDetectorKey(b), null] as const);
    self.postMessage({ type: "eqview", strip: m.strip, module: m.module, key: m.key, ...(m.spectrum ? { spectrum: null } : {}), levels, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runEqReadout(e: Engine, m: Extract<MixRequest, { type: "eqreadout" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    if (!t) throw new Error("That EQ is no longer on a channel.");
    const readout = eqReadoutOf(e, m.project, t, m.module, sources, m.at, m.gains);
    self.postMessage({ type: "eqreadout", strip: m.strip, module: m.module, key: m.key, readout } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "eqreadout", strip: m.strip, module: m.module, key: m.key, readout: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** The last Saturation input rendered (one at a time: it is a whole channel), with its key and
 *  its own loudness. */
let satInput: { readonly key: string; readonly input: CompInput; loudIn: SatLoudIn | null } | null = null;
/** Loudness lines asked for and not started, one per module, oldest first. */
const satWaiting: Extract<MixRequest, { type: "satloud" }>[] = [];
/** The one under way. */
let satRun: { readonly m: Extract<MixRequest, { type: "satloud" }>; readonly run: SatLoudRun } | null = null;
/** Seconds of the song a slice runs: a fraction of a second of work at Max, so a render that
 *  playback waits for never waits long behind it. */
const SAT_SLICE_S = 2;

/** Saturation's loudness line (the Saturator demo's): its input over the song and what it makes
 *  of it at the window's settings, measured in and out. One step: start the next one waiting,
 *  or run a slice of the one under way, or finish it and send it to the page. */
function stepSatLoud(e: Engine): void {
  if (!satRun) {
    const m = satWaiting.shift();
    if (!m) return;
    try {
      ensureClips(e, m.project);
      const t = m.project.tracks.find((x) => x.id === m.strip);
      // The page's measured auto-gains for the modules before it, as its playback uses them.
      const key = t ? satInputKey(m.project, t, m.module, e.version, m.gains) : null;
      if (!t || key === null) throw new Error("That Saturation is no longer on a channel.");
      if (satInput?.key !== key) {
        satInput = null;
        const input = renderSatInput(e, m.project, t, m.module, sources, m.gains);
        if (!input) throw new Error("The channel has no audio to measure yet.");
        satInput = { key, input, loudIn: null };
      }
      const run = satLoudStart(e, satInput.input, m.project.rate, m.settings, satInput.loudIn ?? undefined);
      satInput.loudIn = run.loudIn;
      satRun = { m, run };
    } catch (err) {
      self.postMessage({ type: "satloud", strip: m.strip, module: m.module, key: m.key, loud: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
    }
    return;
  }
  const { m, run } = satRun;
  try {
    if (!satLoudStep(e, run, Math.round(SAT_SLICE_S * run.rate))) return;
    satRun = null;
    const loud: SatLoudData = satLoudFinish(e, run);
    self.postMessage({ type: "satloud", strip: m.strip, module: m.module, key: m.key, loud } satisfies MixReply, [loud.stIn.buffer, loud.stOut.buffer]);
  } catch (err) {
    if (satRun) satLoudFree(e, run);
    satRun = null;
    self.postMessage({ type: "satloud", strip: m.strip, module: m.module, key: m.key, loud: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

/** The last Smart-rider input rendered (one at a time: it is a whole channel), with the key of
 *  what it is made of (a setting of Smart-rider's own keeps it). */
let rideInput: { readonly strip: string; readonly key: string; readonly input: RideInput } | null = null;

function runRideView(e: Engine, m: Extract<MixRequest, { type: "rideview" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const s = t ? riderSlot(t) : null;
    const key = t ? rideInputKey(m.project, t, e.version) : null;
    if (!t || !s || key === null) throw new Error("That channel has no Smart-rider any more.");
    // The ride is made from the analysis of this input, as the mix makes it.
    ensureRides(e, m.project);
    const found = rideEvents.get(t.id)?.found;
    if (!found) throw new Error("The analysis is not ready.");
    if (rideInput?.strip !== t.id || rideInput.key !== key) {
      rideInput = null;
      const input = renderRideInput(e, m.project, t, sources);
      if (!input) throw new Error("The channel has no audio to measure yet.");
      rideInput = { strip: t.id, key, input };
    }
    const rate = m.project.rate;
    const curve = rideCurve(s.m, found.events, rate, found.level ? { gain: found.level.gain, rate } : null);
    const view = rideLanes(e, rideInput.input, rate, curve, s.m);
    const bufs = [view.level, view.levelOut, view.gain, view.inLo, view.inHi, view.outLo, view.outHi].map((x) => x.buffer as ArrayBuffer);
    self.postMessage({ type: "rideview", strip: m.strip, key: m.key, view } satisfies MixReply, bufs);
  } catch (err) {
    self.postMessage({ type: "rideview", strip: m.strip, key: m.key, view: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runBin(e: Engine, m: Extract<MixRequest, { type: "binaural" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const key = t ? binauralKey(m.project, t, e.version) : null;
    if (!t || key === null) throw new Error("The project is not in the Binaural format any more.");
    let got = bins.get(t.id);
    if (got?.key !== key) {
      got = { key, audio: renderBinaural(e, m.project, t, sources) };
      bins.set(t.id, got);
    }
    if (got.iacc === undefined) {
      const bl = e.load(got.audio.l);
      const br = e.load(got.audio.r);
      try {
        got = { ...got, iacc: e.iacc(bl, br, m.project.rate) };
      } finally {
        e.free(bl);
        e.free(br);
      }
      bins.set(t.id, got);
    }
    // Copies go to the page; the worker keeps its own for exports.
    const l = got.audio.l.slice();
    const r = got.audio.r.slice();
    self.postMessage({ type: "binaural", strip: m.strip, key: m.key, recipe: key, iacc: got.iacc ?? null, l, r } satisfies MixReply, [l.buffer, r.buffer]);
  } catch (err) {
    self.postMessage({ type: "binaural", strip: m.strip, key: m.key, recipe: null, iacc: null, l: null, r: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}

function runSendComp(e: Engine, m: Extract<MixRequest, { type: "sendcomp" }>): void {
  try {
    ensureClips(e, m.project);
    const t = m.project.tracks.find((x) => x.id === m.strip);
    const key = t ? sendCompKey(m.project, t, e.version) : null;
    if (!t || key === null) throw new Error("That channel has no compensation to solve any more.");
    let got = solves.get(t.id);
    if (got?.key !== key) {
      got = { key, solve: solveSendComp(e, m.project, t, sources) };
      solves.set(t.id, got);
    }
    self.postMessage({ type: "sendcomp", strip: m.strip, key: m.key, solve: got.solve } satisfies MixReply);
  } catch (err) {
    self.postMessage({ type: "sendcomp", strip: m.strip, key: m.key, solve: null, message: err instanceof Error ? err.message : String(err) } satisfies MixReply);
  }
}
