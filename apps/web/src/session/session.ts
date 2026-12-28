// The session: the one store (docs/spec/systems/grammar.md; rules/ui.md). Project state lives in
// History and is what undo snapshots; view state (selection, zoom, heights, playhead) is kept
// beside it and never undone (p. 34). Every change notifies the interface once.
import { anchorOf, applyMagic, applyQuantize, applySync, magicKey, magicRead, magicSummary, MXF_NAME, planMagic, restyleMagic, magicCapRoom, type MxfEar, biggestMove, cannotFollow, fromTaps, judgeSync, NO_BEAT, REFINE_BEFORE_MS, REFINE_RANGE_MS, REFINE_SPAN_MS, phaseCentres, syncParts, syncsFile, syncTaps, syncTarget, syncWindow, type SyncScope, conformGrid, setTempo, setMeter, setKey, setSwing, setBarOne, FOLLOW_START_BPM, followChannel, followHint, hitIn, SNAP_RISE_DB, nextDoubt, planQuantize, planSnap, resetGrid, type Analysis, type FoundBeats } from "@md/features";
import { Player, wavFile, type MonitorSetup, halfSpeed } from "@md/audio";

/** The listening setups by name, for the status line. */
const MONITOR_WORDS: Record<MonitorSetup, string> = { flat: "Flat", cubes: "Mix Cubes", ns10: "NS10s", bedroom: "the Bedroom", kitchen: "the Kitchen", stairwell: "the Stairwell" };
import { computePeaks } from "@md/audio";
import { BINAURAL_DEFAULTS, Engine, compileEngine, REVERB_Q_FILE, type MasterEqReport, type MeqAnalysis, type MeqReport, type MaximizerReport, type MaxReport, type MetricsSong, type EngineBuffer, type NoiseStats, type PitchStats, type BloomStats, type ChorusStats, type SpectralStats, type SendSolve, type BinauralMeta } from "@md/engine-wasm";
import { fitTables, type FitRun, type FitTables, smartStale, smartTable, writtenOf, SMART_PARTS, type SmartRun, type SmartTable, chainBypassed, stemTargets, bloomLaneOrigin, bloomLoomParams, clipPieces, fxPieces, type ClipStats, compInputKey, compSettingsKey, inputKeyAt, keyedKey, withKeyed, shaperTriggers, masterCompInputKey, renderFxSelection, interleave, satScope, setAudio, setPieces, delaySamples, masterKey, type MasterAudio, MEQ_REF_MAX_S, meqRefMin, measureUnit, scNode, auxNode, binauralKey, binNode, type BinauralAudio, clipNode, freeTrack, LiveChains, ProjectGraph, renderMix, renderTrack, rideKey, rideNode, ridesOf, RideGlide, riderSlot, type AuxAudio, type RenderState, type SourceAudio, autoGainKey, autoGainSig, type AutoGainValue, formatsKey, formatGains, NO_FORMAT_GAINS, type FormatGains, panOverviewKey, panOverviewOf, type PanOverview, addPanned, binauralParams, type RideAnalysis, type RideLanes, eqDetectorKey, eqInputKey, eqReadoutStart, eqSlot, gainsBefore, compSlot, satInputKey, satLoudSettings, satSlot, type SatLoudData, chorusQuadParams, chorusSpan, fxGain, fxMatchGain, type ReverbLook } from "@md/graph";
import { addFitFlag, FIT_KINDS, fitOrigin, fitRefusal, fitShape, fittedOf, flagsFile, makeFlag, type FitFlagKind, type RiderFit, followClips, smartOf, smartParams, smartRead, spliceRefusal, spliceWritten, type RiderSmart, type SmartWritten, importChannels, handoffMidi, barOneWords, putMasterModule, type MasterModule, paramForControl, paramRef, paramValue, ridable, laneKey, type RideMode, activePoints, addAux, addChannel, addGroup, FADER_MAX_DB, FADER_MIN_DB, gainToDb, groupsOf, laneDbAt, setFaderDb, setMasterGainDb, withHostAutoGain, renderFxInto, setTape, TAPE_RENDER_MAX_MS, tapeEdge, allStrips, barAndBeat, barOneTime, barStart, tempoAround, withSweep, commitSweep, type EqSweep, applyPreset, checkPresetName, parsePreset, presetFile, presetFolder, PRESET_KINDS, chordsIn, chordsOf, chordsFromNotes, keyAt, readMidi, setChords, MASTER_ID, masterOf, masterModulesFor, metricsVocalOf, type MetricsModule, activeMaster, rippleCut, normalizeUnits, normalizeChange, applyNormalize, NORMALIZE_PEAK_DB, NORMALIZE_LUFS, NORMALIZE_ALREADY_DB, joinFamily, clipsExtent, copyArea, pasteAt, pastePoint, type Clipboard, anyClip, barBeat, barBeatAt, beatTime, eighthLine, clipEnd, done, moveClips, setAnchor, type LineChoice, MAX_TIER, breakSet, makeSet, renameSet, selectionSet, setFromArea, copyTile, type TileKey, checkProjectName, historyFile, parseHistory, parseProjectFile, projectFile, versionFileName, addFaderLane, addSource, addTrack, freeTrackName, findClip, replaceTrack, createProject, takeName, dbToGain, faderLane, findStrip, History, keepRide, addLane, laneName, laneOf, parseLaneKey, placeClip, projectLength, projectStart, STRAIGHT_GRID, magicSourceId, fxSourceId, addEffect, addTape, chooseOriginal, fxHostFromArea, splitClips, mergeClips, removeModule, togglePolarity, hostOf, samples, keepMotion, mergeMotion, MOTION_GLIDE_MS, pathOf, placeOf, formatOf, sendCompOf, type SendSolution, type Place, type PlacePoint, withHostModules, type MagicRecipe, MODULE_NAMES, libraryUses, countText, rideCurve, rideStats, type RideEvent, type LanePoint as RideLanePoint, type Module, type SatModule, type CompLoomModule, type RiderModule, setModuleBypass, checkSat, type Timed, type Clip, type ClipSet, type Detail, type Edit, type LanePoint, type OutFormat, type Project, type Track, isRendered, setCrossfade, trimEnd, trimStart, DEFAULT_FADE_MS, setEqBands, autoThreshold, sweepPoint, type EqBand, fxAutoGain, tempoAt, type ChorusQuad, beatAt, effectsOf, impulseSourceId, QUAD_SPACES, setQuadReverb, type QuadReverb, addMelodyLane, barOfBeat, countedPos, melodiesOf, melodyFromMidi, melodyLine, pickMelodyTrack, type MidiTrack, MELODY_NAME_MAX, meterOfBar, nearestPos, nextMelodyName, posBeat, posName, setMelodyNotes, setTempoNode, type CountedNote, type MelodyNote, alignSource, refuse, leaveFamily, moveToFamily, placeName, removeSource, setSourceHit, sourceZero, layOver, swapEntries, swapIn, coverWith, snapToNeighbour, tidyStamps, type SwapStrip, type SwapEntry, type Source } from "@md/project";
import { type FitView, type SmartView, BEATS_PER_BAR, beatSamples, EMPTY_VIEW, fillWith, fitPps, followPlayhead, viewLength, type Flash, type Seam, type DeckView, type DeskWindow, type NoiseAudition, type NoiseRequest, type NoiseView, type NoiseLook, type NoisePicture, type PanView, type PitchView, type BloomView, type SatView, type SatLoud, type ChorusView, type SpectralView, type DelayView, type BloomLoomView, type SendCompView, type RiderAudition, type RiderView, type RiderLanesView, type EqSpectrum, type EqListen, type EqSolo, type EqReadout, type EqLevels, type CompView, type CompAudition, type ChorusQuadView, type ReverbQuadView, type ReverbAudition, type NoiseStats as NoiseLookStats, meqBinColour, type MeqGenre, type MeqHear, type MeqRefAction, type MeqRefView, type MeqView, type MaxHear, metRefGainDb, type MetricsHear, type MetricsRefAction, type MetricsView, type TempoK, type ShaperView } from "@md/ui";

/** The Noise editor's spectrogram: its size in cells and its pitch range (pp. 40–41). */
/** A press of A shorter than this, with nothing clicked, is a tap: it goes to the Automation room. */
/** The three bounces the master renders (game plan, P7). */
const BOUNCES: readonly OutFormat[] = ["mono", "stereo", "binaural"];
const NOISE_VIEW = { cols: 560, rows: 160, fmin: 20, fmax: 22_000 } as const;
import { EngineClient } from "../spike/engine-client.ts";
import { inputChoices, RecorderClient, type InputChoice } from "../spike/recorder-client.ts";
import MixWorker from "../workers/mix.worker.ts?worker&inline";
import type { ExportResult, MixReply, MixRequest, StemFile } from "../workers/mix.worker.ts";
import { type SearchPlace } from "@md/ui";
import { failureText, rawOf, storageFailure, type FailureDetail, type FailureKind } from "./failures.ts";
import { appendNote, noteEntry, readNotes, type BankedNote } from "../notes/notes.ts";
import { deltaAdds, deltaOf, listenTo } from "./listen.ts";
import { refBlender, type RefPlay } from "./refblend.ts";

/** How many of PAN+'s whole-song measures the page keeps, by project. */
const FORMATS_KEPT = 8;

/** The Export dialog's state (docs/spec/panels/export.md). View state, never undone. */
export interface ExportState {
  readonly range: "whole" | "selection";
  readonly bits: 16 | 24 | 32;
  readonly format: "wav" | "mp3" | "opus";
  /** Which mixes to render: any of Mono, Stereo and Binaural (one file each). */
  readonly mixes: readonly OutFormat[];
  /** Rendering: which mix, how far, and when it started (for time left). */
  readonly job: { readonly id: number; readonly mix: OutFormat; readonly done: number; readonly total: number; readonly started: number; readonly queue: readonly OutFormat[] } | null;
  /** The renders, by mix, for the project version they were made from. */
  readonly results: Partial<Record<OutFormat, ExportResult & { readonly range: string }>>;
  readonly version: number;
  readonly note: string;
  readonly saving: boolean;
  /** Version 8: the Mix, or Stems (one file per channel, group bus and aux). */
  readonly what: "mix" | "stems" | "bundle";
  /** The strips left unticked for Stems: every strip is ticked unless the user unticks it. */
  readonly stemsOff: readonly string[];
  /** The stems rendered, for the project version they were made from. */
  readonly stems: readonly StemFile[] | null;
}

const MIX_NAMES: Readonly<Record<OutFormat, string>> = { mono: "Mono", stereo: "Stereo", binaural: "Binaural" };
import { decodeAt, DELETED, folderNameProblem, Workspace, type LibraryFile } from "../workspace/workspace.ts";
import { ProjectStore, type ProjectInfo } from "../workspace/projects.ts";
import { askPermission, hasPermission, rememberedFolder, rememberFolder } from "../workspace/remember.ts";

/** What Settings shows about memory and storage (spec: systems/engine.md, account-wide). */
export interface CacheReport {
  /** Renders held on the page: processed clips, auxes, binaural and master bounces. */
  readonly pageBytes: number;
  /** Renders held by the render worker. */
  readonly workerBytes: number;
  /** The two engines' memory; it grows and never shrinks, and freed blocks are reused. */
  readonly engineBytes: number;
  /** The browser's private storage for this page (imported audio and projects), when it says. */
  readonly storageBytes: number | null;
  readonly storageQuota: number | null;
}

/** What the Audio Library shows (owner's notes, 2026-12-10): a channel's folder, the files in no
 *  channel's folder, the folders on disk (`Session.libraryFolder` is the open one), or the files
 *  Delete put aside. */
export type LibraryPlace = { readonly kind: "channel"; readonly track: string } | { readonly kind: "loose" } | { readonly kind: "disk" } | { readonly kind: "deleted" };

/** The file the sync window has open (owner's notes, 2026-12-10). `id` is the source its audio
 *  plays under: the project's, or a stand-in until the first step adds the file to the project. */
export interface SyncFile {
  readonly path: string;
  readonly name: string;
  readonly fingerprint: string;
  readonly id: string;
  readonly frames: number;
  readonly channels: number;
}

export interface Status {
  readonly text: string;
  readonly refusal: boolean;
  /** Counts messages, so the same text twice still shows a new toast. */
  readonly n: number;
  /** How long the toast stays, when not the usual 4 s (p. 29: a magic crossfade's refusal, about 6 s). */
  readonly ms?: number;
}

export const PROJECT_RATE = 48_000;
/** A recording started without an area stops by itself after this long (docs/spec/gaps.md). */
export const CONTINUOUS_LIMIT_S = 3_600;

function now(): number {
  return Date.now();
}

/** What T or ⌥T works on (pp. 26–28). */
/** A reference track the Master EQ's window shows (the artifact's REFS entry for an upload). */
/** Master Metrics' reference track: its audio at the project's rate (for Hear) and its reading
 *  for the stereo bounces (false) and the Mono format (true, folded). */
interface MetRefState {
  readonly id: string;
  readonly label: string;
  readonly rate: number;
  audio: { readonly l: Float32Array<ArrayBuffer>; readonly r: Float32Array<ArrayBuffer> } | null;
  readonly songs: Map<boolean, MetricsSong>;
  readonly asked: Set<boolean>;
  err: string;
  note: string;
}

interface MeqRefState {
  /** The file's fingerprint. */
  readonly id: string;
  /** Its name inside the Library's References folder. */
  readonly name: string;
  /** Where in the Library it was read from (read again if the mix worker stops meanwhile). */
  readonly path: string;
  readonly label: string;
  on: boolean;
  readonly slot: number;
  /** Analyses still to come back from the mix worker (one per bounce), or 1 while it is read. */
  busy: number;
  err: string;
  note: string;
  /** Its spectrum read for each bounce, as the artifact reads an upload for each format. */
  readonly clouds: Map<OutFormat, MeqAnalysis>;
}

/** A stretch of the song, in samples. */
interface PlayRange {
  readonly from: number;
  readonly to: number;
}

/** The files a mix is saved as. */
const EXPORT_KINDS = {
  wav: { name: "WAV audio", mime: "audio/wav", ending: ".wav" },
  mp3: { name: "MP3 audio", mime: "audio/mpeg", ending: ".mp3" },
  opus: { name: "Opus audio", mime: "audio/ogg", ending: ".opus" },
} as const;

/** The shortest stretch that loops. */
const MIN_LOOP_S = 0.05;

interface SyncPlanned {
  readonly target: string;
  readonly scope: SyncScope;
  readonly parts: readonly Clip[];
  readonly label: string;
  readonly w: { readonly from: number; readonly to: number };
  readonly ti: number;
  /** Only the clip's own file moves: the channel plays others too. */
  readonly ownFile: boolean;
  readonly area: { readonly row: number; readonly from: number; readonly to: number } | null;
  readonly selected: readonly string[];
}

/** The goniometer's span around the playhead, in milliseconds (the artifact's 800 samples at
 *  48 kHz). */
const SCOPE_MS = (800 * 1000) / 48_000;

/** Whether two Keep level maps hold the same lift for every channel. */
function sameKeep(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/** A channel's binaural bounce as the page keeps it: the graph's node key, the binaural recipe it
 *  was made from, its ear correlation and its audio. */
interface Bounce {
  readonly key: string;
  readonly recipe: string;
  readonly iacc: number | null;
  readonly audio: BinauralAudio;
}

/** The Audio Library panel's width on the Deck, with its margin (desk.css, .md-library). */

/** How long a refusal stays on the status line, unless something else takes it down first. */
const REFUSAL_MS = 6_000;

/** The Pitch guide's reference tone (its refBuffer): the melody's pitch, glides included, from
 *  `from` to `end` (project samples) at the context's rate, a soft triangle-like wave with a 6 ms
 *  envelope. Listening only. */
function melodyToneSamples(notes: readonly MelodyNote[], rate: number, from: number, end: number, sr: number): Float32Array<ArrayBuffer> {
  const n = Math.ceil(((end - from) / rate) * sr);
  const y = new Float32Array(n);
  const at = (s: number): number | null => {
    for (let i = 0; i < notes.length; i++) {
      const a = notes[i]!;
      const b = notes[i + 1];
      if (a.glide && b) {
        const g0 = b.start + a.glide.offset;
        if (s >= g0 && s <= g0 + a.glide.length) {
          const u = (s - g0) / Math.max(1, a.glide.length);
          const ca = a.key + (a.fine ?? 0) / 100;
          const cb = b.key + (b.fine ?? 0) / 100;
          return ca + (cb - ca) * cubicEase(u, a.glide.x1, a.glide.y1, a.glide.x2, a.glide.y2);
        }
      }
      if (s >= a.start && s < a.start + a.length) return a.key + (a.fine ?? 0) / 100;
    }
    return null;
  };
  const blk = Math.max(1, Math.round(sr * 0.002));
  const ke = 1 - Math.exp(-1 / (sr * 0.006));
  let ph = 0;
  let env = 0;
  let prev: number | null = null;
  for (let i = 0; i < n; i += blk) {
    const s = from + (i / sr) * rate;
    const m = at(s);
    const nx = at(s + (blk / sr) * rate);
    const f0 = m === null ? (prev === null ? 0 : 440 * 2 ** ((prev - 69) / 12)) : 440 * 2 ** ((m - 69) / 12);
    const f1 = nx === null ? f0 : 440 * 2 ** ((nx - 69) / 12);
    const tgt = m === null ? 0 : 1;
    for (let j = 0; j < blk && i + j < n; j++) {
      const f = f0 + ((f1 - f0) * j) / blk;
      ph += f / sr;
      ph -= Math.floor(ph);
      env += (tgt - env) * ke;
      y[i + j] = (Math.sin(2 * Math.PI * ph) + 0.3 * Math.sin(4 * Math.PI * ph) + 0.12 * Math.sin(6 * Math.PI * ph)) * env * 0.16;
    }
    if (m !== null) prev = m;
  }
  return y;
}

/** A CSS-style cubic Bézier easing at x (the guide's bezEase). */
function cubicEase(x: number, x1: number, y1: number, x2: number, y2: number): number {
  const b = (a: number, c: number, t: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * c + t * t * t;
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 32; i++) {
    if (b(x1, x2, t) < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return b(y1, y2, t);
}

const MAGIC_NUDGE = "A magic crossfade keeps its place: it is made from the takes around it. Nudge the takes, then make it again.";

/** How a channel's clips lie from its first one on: the same after they all moved together. */
const fitLayout = (clips: Track["clips"]) => JSON.stringify(clips.map((c) => [c.source, c.sourceStart, c.length, c.start - fitOrigin(clips)]));
/** How many analyses of one channel are kept: its four chains. */
const FIT_KEPT = 4;
type FitDials = Partial<Pick<RiderFit, "depth" | "threshold">>;
/** A time as the owner's Vocal-Rider page writes it: 1:07.25. */
const fileClock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;

export class Session {
  /** The project a refusal was said against: a later step takes it down, its own step does not. */
  #refusedOn: unknown = null;
  readonly engine: Engine;
  readonly module: WebAssembly.Module;
  history: History;
  workspace: Workspace | null = null;
  view: DeckView = EMPTY_VIEW;
  status: Status = { text: "Import audio to begin: drop files on the timeline or press Import.", refusal: false, n: 0 };
  readonly peaks = new Map<string, Float32Array>();
  peaksVersion = 0;
  readonly audio = new Map<string, SourceAudio>();
  /** Library file name per source id, so a source can be found again. */
  readonly files = new Map<string, string>();
  playing = false;
  /** Which room is showing (view state, never undone). */
  room: "deck" | "desk" | "automation" = "deck";
  deskSelected: string | null = null;
  windows: readonly DeskWindow[] = [];
  /** Post-fader peaks per strip at the playhead. */
  meters: ReadonlyMap<string, readonly [number, number]> = new Map();
  #meterQueue: { at: number; peaks: Map<string, [number, number]> }[] = [];
  /** A drag in progress on the Desk: playback follows it until it is committed or let go. */
  #preview: Project | null = null;
  #chains: LiveChains | null = null;
  /** The render graph: which sends and auxes are out of date (rendered path). */
  graph: ProjectGraph;
  /** The latest finished render of each aux. Playback keeps using it until a new one lands. */
  readonly auxAudio = new Map<string, AuxAudio>();
  #worker: Worker;
  #renderTimer = 0;
  #job = 0;
  readonly #pendingAux = new Map<string, AuxAudio>();
  /** A is held: clicking a control arms its lane (pp. 78–79). View state. */
  aHeld = false;
  /** Armed lanes, by lane key (a strip id for its fader, id:pan, id:send:aux). View state. */
  armed: ReadonlySet<string> = new Set();
  /** How rides write: Touch, Latch or Trim (owner's list for version 8), chosen on the context
   *  strip while anything is armed. */
  rideMode: RideMode = "touch";
  /** The ride in progress: spans of points per strip, recorded while the hand is on the fader. */
  #ride = new Map<string, LanePoint[][]>();
  #hand: string | null = null;
  /** A finished ride waiting for Return (keep) or Esc (discard). */
  pendingRide: { readonly strip: string; readonly key: string; readonly spans: readonly (readonly LanePoint[])[]; readonly mode?: RideMode; readonly stopAt?: number } | null = null;
  detail: Detail = "medium";
  historyOpen = false;
  historyNote = "";
  #player: Player | null = null;
  #context: AudioContext | null = null;
  #playFrom = 0;
  /** Where the playhead was last set before playing: Space past the end goes back to it. */
  #cue = 0;
  #playAt = 0;
  #raf = 0;
  #listeners = new Set<() => void>();
  version = 0;
  width = 900;

  private constructor(engine: Engine, module: WebAssembly.Module, project: Project) {
    this.engine = engine;
    this.module = module;
    if (typeof document !== "undefined") document.documentElement.style.setProperty("--md-type", String(this.textSize));
    this.history = new History(project);
    // The playhead waits on bar 1, as the song starts there after the pre-roll.
    this.view = { ...EMPTY_VIEW, playhead: barOneTime(project) };
    this.graph = new ProjectGraph(engine.version);
    this.graph.sync(project);
    this.#worker = new MixWorker();
    this.#worker.postMessage({ type: "init", module } satisfies MixRequest);
    this.#worker.onmessage = (e: MessageEvent<MixReply>) => this.#onRendered(e.data);
    this.#worker.onerror = (e) => {
      e.preventDefault();
      this.#workerDied(e.message);
    };
  }

  /** The notes bank (owner, 2026-12-07): a window of its own over any room, listing every note
   *  written so far, newest first, with the line to write the next one. */
  notesOpen = false;
  notes: readonly BankedNote[] = [];

  toggleNotes(open = !this.notesOpen): void {
    this.notesOpen = open;
    this.#changed();
    if (open) void this.#loadNotes();
  }

  async #loadNotes(): Promise<void> {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      this.notes = await readNotes(w.root);
    } catch {
      this.notes = [];
    }
    this.#changed();
  }

  /** Append a usability note with where it was written (build prompt §13). */
  #noteQueue: Promise<unknown> = Promise.resolve();

  /** Notes are written one after another, so two quick ones never overwrite each other. */
  writeNote(text: string, pointer: string, build: string): Promise<boolean> {
    const run = this.#noteQueue.then(() => this.#writeNote(text, pointer, build));
    this.#noteQueue = run.catch(() => undefined);
    return run;
  }

  async #writeNote(text: string, pointer: string, build: string): Promise<boolean> {
    if (text.trim() === "") {
      this.say("Type a note first, then press Return.", true);
      return false;
    }
    const p = this.project;
    const strips = allStrips(p);
    const clipNames = this.view.selectedClips.map((id) => p.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.name ?? id);
    const a = this.view.area;
    const sec = (n: number) => (n / p.rate).toFixed(2);
    const selection = this.room === "desk"
      ? (this.deskSelected === MASTER_ID ? "strip Master" : strips.find((t) => t.id === this.deskSelected)?.name ? `strip ${strips.find((t) => t.id === this.deskSelected)!.name}` : "")
      : a ? `area ${sec(a.from)}–${sec(a.to)} s on channels ${a.first + 1}–${a.last + 1}` : clipNames.length ? `clips ${clipNames.join(", ")}` : "";
    const modules = this.windows.map((w) => {
      const t = strips.find((x) => x.id === w.strip);
      if (!t) return "";
      if (w.key === "utility") return `Utility on ${t.name}: ${JSON.stringify(t.utility)}`;
      if (w.key === "pan") return `Pan+ on ${t.name}: ${JSON.stringify(t.panPlus ? { pan: t.pan, panPlus: t.panPlus } : { pan: t.pan })}`;
      if (w.key === "send") return `Send on ${t.name}: ${JSON.stringify(t.sends)}`;
      const m = t.modules.find((x) => x.id === w.key);
      if (!m) return "";
      const { id: _id, ...settings } = m;
      return `${m.kind} on ${t.name}: ${JSON.stringify(settings)}`;
    }).filter(Boolean);
    const history = this.history.entries.slice(-5).map((e) => e.label);
    const entry = noteEntry(text, { room: this.room === "desk" ? "Desk" : this.room === "automation" ? "Automation" : "Deck", selection, modules, pointer, history, build, engine: this.engine.version }, new Date());
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const where = await appendNote(w.root, entry);
      this.notes = await readNotes(w.root);
      this.say(`Note saved to ${where} in ${w.name}.`);
      return true;
    } catch (err) {
      this.say(`The note could not be written (${err instanceof Error ? err.message : String(err)}). It is still in the line.`, true);
      return false;
    }
  }

  // ---- Presets: the Library's Presets/ role (build prompt §6, §12) ----

  #presetNames = new Map<Module["kind"], readonly string[]>();
  #presetAsked = new Set<Module["kind"]>();

  #moduleAt(hostId: string, moduleId: string): { module: Module; hostName: string } | null {
    const st = findStrip(this.project, hostId);
    const h = st ? { name: st.strip.name, modules: st.strip.modules } : hostOf(this.project, hostId);
    const m = h?.modules.find((x) => x.id === moduleId);
    return h && m ? { module: m, hostName: h.name } : null;
  }

  async #readPresetNames(kind: Module["kind"]): Promise<void> {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      this.#presetNames.set(kind, await w.presetNames(presetFolder(kind)));
    } catch {
      this.#presetNames.set(kind, []);
    }
    this.#changed();
  }

  readonly presets = {
    /** The presets saved for a module kind; null while the folder is being read. */
    names: (kind: Module["kind"]): readonly string[] | null => {
      if (!PRESET_KINDS.includes(kind)) return null;
      if (!this.#presetAsked.has(kind)) {
        this.#presetAsked.add(kind);
        void this.#readPresetNames(kind);
      }
      return this.#presetNames.get(kind) ?? null;
    },
    /** Save a module's settings as a new preset file. Never overwrites one; says where it went. */
    save: async (hostId: string, moduleId: string, name: string): Promise<boolean> => {
      const at = this.#moduleAt(hostId, moduleId);
      if (!at) return (this.say("That module is no longer there. Nothing was saved.", true), false);
      const why = checkPresetName(name);
      if (why) return (this.say(`${why} Nothing was saved.`, true), false);
      const n = name.trim();
      const folder = presetFolder(at.module.kind);
      try {
        const w = this.workspace ?? (this.workspace = await Workspace.private());
        const r = await w.writePreset(folder, n, JSON.stringify(presetFile(at.module, n), null, 2));
        if (r === "exists") return (this.say(`A ${MODULE_NAMES[at.module.kind]} preset named "${n}" already exists. Choose another name; nothing was overwritten.`, true), false);
        this.say(`Saved preset "${n}" to AudioLibrary/Presets/${folder} in ${w.name}.`);
        await this.#readPresetNames(at.module.kind);
        return true;
      } catch (err) {
        this.say(`The preset could not be written (${err instanceof Error ? err.message : String(err)}). Nothing was saved.`, true);
        return false;
      }
    },
    /** Load a preset into a module: one named step. */
    load: async (hostId: string, moduleId: string, name: string): Promise<void> => {
      const at = this.#moduleAt(hostId, moduleId);
      if (!at) return this.say("That module is no longer there. Nothing changed.", true);
      const kind = at.module.kind;
      let text: string;
      try {
        const w = this.workspace ?? (this.workspace = await Workspace.private());
        text = await w.readPreset(presetFolder(kind), name);
      } catch (err) {
        void this.#readPresetNames(kind);
        return this.say(`The preset "${name}" could not be read (${err instanceof Error ? err.message : String(err)}). Nothing changed.`, true);
      }
      const r = parsePreset(text, kind);
      if (!r.ok) return this.say(r.reason, true);
      this.edit(`Load preset ${name} · ${MODULE_NAMES[kind]} · ${at.hostName}`, (q) => applyPreset(q, hostId, moduleId, r.value));
    },
  };

  // ---- The Audio Library panel (draft pp. 10–12; docs/spec/panels/audio-library.md) ----
  libraryOpen = false;
  /** The library as it is on disk, read when the panel opens and after each change made here. */
  libraryTree: { folders: string[]; files: LibraryFile[] } | null = null;
  /** The folder open in the panel: imports go into it ("" is AudioLibrary/ itself). */
  libraryFolder = "";
  /** The file picked in the panel (its library path), or null. */
  libraryPick: string | null = null;
  /** What the panel shows: a channel's folder, the files in none, the disk or Deleted. */
  libraryPlace: LibraryPlace = { kind: "disk" };
  #libraryPlaced = false;
  /** The files in the Library's Deleted folder, read with the tree. */
  libraryDeleted: readonly LibraryFile[] = [];
  /** Files deleted with a step, so undo and redo put each back and take it away again:
   *  fingerprint → the step, the folder it came from and where it is now. */
  #trashed = new Map<string, { step: string; home: string; at: string }>();
  #trashBusy = false;

  toggleLibrary(open = !this.libraryOpen): void {
    if (!open) this.stopPreview();
    this.libraryOpen = open;
    if (open) {
      // One menu at a time (owner's notes, 2026-12-10).
      this.#closeMenus("library");
      this.#placeLibrary();
      void this.refreshLibrary();
    }
    this.#changed();
  }

  /** One menu at a time (owner's notes, 2026-12-10): opening the Library, History, the sync
   *  window or a module window closes the others. */
  #closeMenus(keep: "library" | "history" | "window" | "sync" | "export" | "settings" | "input" | "projects"): void {
    // One floating panel at a time too (Nielsen review of revision 4, H3: Record opened under
    // Export). An export that is rendering or saving stays open.
    if (keep !== "export" && this.exportOpen && !this.exportState.job && !this.exportState.saving) this.exportOpen = false;
    if (keep !== "settings") this.settingsOpen = false;
    if (keep !== "input") this.inputOpen = false;
    if (keep !== "projects") this.projectsOpen = false;
    if (keep !== "library") this.libraryOpen = false;
    if (keep !== "history") this.historyOpen = false;
    if (keep !== "window" && this.windows.length) this.setWindows([]);
    if (keep !== "sync" && this.syncing) this.#endSync(false);
  }

  /** The Library opens on a channel's folder (owner's notes, 2026-12-10: folders correspond to
   *  the channels): the selected channel's, else the first; with no channels, the files in none. */
  #placeLibrary(): void {
    const pl = this.libraryPlace;
    if (this.#libraryPlaced && (pl.kind !== "channel" || this.project.tracks.some((t) => t.id === pl.track))) return;
    this.#libraryPlaced = true;
    const t = this.project.tracks.find((x) => x.id === this.view.selectedTrack) ?? this.project.tracks[0];
    this.libraryPlace = t ? { kind: "channel", track: t.id } : { kind: "loose" };
  }

  async refreshLibrary(): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    this.libraryTree = await w.tree();
    this.libraryDeleted = await w.deleted();
    if (this.libraryFolder && !this.libraryTree.folders.includes(this.libraryFolder)) this.libraryFolder = "";
    if (this.libraryPick && !this.libraryTree.files.some((f) => f.name === this.libraryPick) && !this.libraryDeleted.some((f) => f.name === this.libraryPick)) this.libraryPick = null;
    this.#changed();
  }

  openLibraryFolder(folder: string): void {
    this.libraryFolder = folder;
    this.libraryPlace = { kind: "disk" };
    this.#libraryPlaced = true;
    this.#changed();
  }

  /** Open a channel's folder, the files in no channel's folder, or the Deleted folder. */
  openLibraryPlace(place: LibraryPlace): void {
    this.libraryPlace = place;
    this.#libraryPlaced = true;
    this.#changed();
  }

  pickLibraryFile(path: string | null): void {
    this.libraryPick = path;
    this.#changed();
    // Instant preview (version 8): a click plays the file at once, beside whatever plays.
    if (path) void this.previewLibraryFile(path);
  }

  /** Readable type (owner's list for version 8): one text size, apart from any zoom, kept in
   *  this browser (a preference, never part of a project). */
  textSize = (() => {
    const v = Number(typeof localStorage !== "undefined" ? localStorage.getItem("md-text-size") : NaN);
    return Number.isFinite(v) && v >= 1 && v <= 1.5 ? v : 1;
  })();
  setTextSize(v: number): void {
    this.textSize = v;
    localStorage.setItem("md-text-size", String(v));
    document.documentElement.style.setProperty("--md-type", String(v));
    this.say(`Text is ${Math.round(v * 100)} % of its usual size.`);
    this.#changed();
  }

  /** Never a dropout while working (owner's list for version 8): the underruns the player has
   *  counted since the app opened. Shown on the status line once there is one. */
  dropouts = 0;
  /** The player's own counts when last read (every 250 ms while playing): they run for the
   *  player's whole life (its ring is never cleared of them), so only their growth is a new
   *  dropout. A bug scan of revision 8 found each play added the whole count again, so one
   *  dropout was reported again on every play. */
  #dropSeen: { readonly player: Player; readonly underruns: number; readonly dropped: number } | null = null;
  #dropTimer = 0;
  #watchDropouts(): void {
    window.clearInterval(this.#dropTimer);
    this.#dropTimer = window.setInterval(() => {
      const p = this.#player;
      if (!p) return;
      void p.stats().then((st) => {
        // A new player counts from 0 again.
        const seen = this.#dropSeen?.player === p ? this.#dropSeen : { player: p, underruns: 0, dropped: 0 };
        // A dropout is a stretch in which the player ran dry, counted once however many blocks
        // of 128 frames it lasted (one 1.5 s stall used to read as hundreds of dropouts).
        const more = st.underruns > seen.underruns || st.dropped > seen.dropped ? 1 : 0;
        this.#dropSeen = { player: p, underruns: Math.max(seen.underruns, st.underruns), dropped: Math.max(seen.dropped, st.dropped) };
        if (more === 0) return;
        this.dropouts += more;
        this.say(`Playback dropped out (${this.dropouts} ${this.dropouts === 1 ? "time" : "times"} since the app opened): the computer could not render the mix in time. Nothing in the project changed. Closing other tabs or programs helps; so does Clear cache in Settings.`, true);
        this.#changed();
      });
      if (!this.playing) window.clearInterval(this.#dropTimer);
    }, 250);
  }

  /** The Library file being previewed, or null. */
  libPreview: string | null = null;
  #libNode: AudioBufferSourceNode | null = null;
  #libDecoded = new Map<string, AudioBuffer>();

  /** Stop the preview, if one plays. */
  stopPreview(): void {
    const n = this.#libNode;
    this.#libNode = null;
    if (n) {
      n.onended = null;
      try {
        n.stop();
      } catch {
        // already ended
      }
      n.disconnect();
    }
    if (this.libPreview !== null) {
      this.libPreview = null;
      this.#changed();
    }
  }

  /** Instant preview in the Library (owner's list for version 8): the file plays on click,
   *  without stopping playback; while the song plays it starts on the song's next beat, so it is
   *  in time with it. It plays beside the mix on its own source, never through the mix's render,
   *  so the song never drops out. A second click on the same file stops it. */
  async previewLibraryFile(path: string): Promise<void> {
    const again = this.libPreview === path;
    this.stopPreview();
    if (again) return;
    this.libPreview = path;
    this.#changed();
    let buf = this.#libDecoded.get(path);
    if (!buf) {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const d = await w.decode(path, this.project.rate);
      if (this.libPreview !== path) return;
      if (!d.ok) {
        this.libPreview = null;
        return this.say(`${path} could not be previewed: ${d.reason}`, true);
      }
      if (!this.#context) this.#context = this.recorder?.context ?? new AudioContext({ sampleRate: this.project.rate, latencyHint: "interactive" });
      buf = this.#context.createBuffer(Math.min(2, d.audio.channels.length), Math.max(1, d.audio.frames), this.project.rate);
      for (let c = 0; c < buf.numberOfChannels; c++) buf.copyToChannel(d.audio.channels[c]!, c);
      this.#libDecoded.set(path, buf);
      while (this.#libDecoded.size > 8) this.#libDecoded.delete(this.#libDecoded.keys().next().value!);
    }
    if (this.libPreview !== path) return;
    const ctx = this.#context!;
    await ctx.resume().catch(() => undefined);
    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(ctx.destination);
    let when = 0;
    if (this.playing) {
      // On the song's next beat: the time from now to it, as heard.
      const t = this.#heardAt();
      const next = beatTime(this.project, Math.ceil(beatAt(this.project, t) + 1e-6));
      when = ctx.currentTime + Math.max(0, next - t) / this.project.rate;
    }
    node.onended = () => {
      if (this.#libNode !== node) return;
      this.#libNode = null;
      this.libPreview = null;
      this.#changed();
    };
    node.start(when);
    this.#libNode = node;
    this.#changed();
  }

  /** Make a folder inside the open one. It is made on disk; nothing in the project changes. */
  async newLibraryFolder(name: string): Promise<boolean> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const r = await w.makeFolder(this.libraryFolder, name);
    if (!r.ok) {
      this.say(r.reason, true);
      return false;
    }
    this.libraryFolder = r.path;
    this.libraryPlace = { kind: "disk" };
    this.say(`Made the folder AudioLibrary/${r.path}. Imports go into it while it is open.`);
    await this.refreshLibrary();
    return true;
  }

  async renameLibraryFolder(path: string, name: string): Promise<boolean> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const r = await w.renameFolder(path, name);
    if (!r.ok) {
      this.say(r.reason, true);
      return false;
    }
    this.#relinkMoved(path, r.path);
    if (this.libraryFolder === path || this.libraryFolder.startsWith(`${path}/`)) this.libraryFolder = r.path + this.libraryFolder.slice(path.length);
    this.say(`Renamed the folder to AudioLibrary/${r.path}. Projects find its files by fingerprint, so nothing breaks.`);
    await this.refreshLibrary();
    return true;
  }

  /** Move a library file to another folder: the file moves on disk; the project's uses follow. */
  async moveLibraryFile(path: string, folder: string): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const at = path.lastIndexOf("/");
    if ((at < 0 ? "" : path.slice(0, at)) === folder) return this.say(`${path.split("/").pop()} is already in AudioLibrary/${folder}.`, true);
    const r = await w.moveFile(path, folder);
    if (!r.ok) return this.say(r.reason, true);
    this.#relinkMoved(path, r.path);
    if (this.libraryPick === path) this.libraryPick = r.path;
    this.say(`Moved ${path.split("/").pop()} to AudioLibrary/${folder || ""}. Projects find it by fingerprint, so nothing breaks.`);
    await this.refreshLibrary();
  }

  /** Where the session remembers a source's file, after a move or a folder rename. */
  #relinkMoved(from: string, to: string): void {
    for (const [id, f] of this.files) {
      if (f === from) this.files.set(id, to);
      else if (f.startsWith(`${from}/`)) this.files.set(id, to + f.slice(from.length));
    }
  }

  /** Read a library file into the session's audio, once per source. */
  async #libraryAudio(path: string): Promise<{ ok: true; frames: number; channels: readonly Float32Array[]; fingerprint: string } | { ok: false; reason: string }> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const f = (await w.files()).find((x) => x.name === path);
    if (!f) return { ok: false, reason: `${path} is no longer in the Audio Library.` };
    const dec = await w.decode(path, this.project.rate);
    if (!dec.ok) return dec;
    return { ok: true, frames: dec.audio.frames, channels: dec.audio.channels, fingerprint: f.fingerprint };
  }

  /** Which file's audio is loaded under each source id. An id names one file only within one
   *  project and one history; audio found under it for another file is replaced, never played
   *  (owner's list, 2026-12-19: a split clip with an effect showed an earlier clip, a take came from
   *  another session, an upload played a deleted file). */
  readonly #loadedFp = new Map<string, string>();

  #loadSource(id: string, path: string, channels: readonly Float32Array[], fingerprint?: string): void {
    const fp = fingerprint ?? this.project.pool.find((x) => x.id === id)?.fingerprint ?? "";
    if (this.audio.has(id) && this.#loadedFp.get(id) === fp) return;
    const old = this.audio.get(id);
    if (old) for (const b of old.channels) this.engine.free(b);
    this.#loadedFp.set(id, fp);
    this.audio.set(id, { channels: channels.map((c) => this.engine.load(c)) });
    this.#worker.postMessage({ type: "source", id, channels } satisfies MixRequest);
    this.peaks.set(id, computePeaks(channels));
    this.files.set(id, path);
    this.peaksVersion++;
  }

  /** Place a library file: one more use, never a copy (p. 12). On `trackId` at `at`, or on a new
   *  channel at the song's start when no channel is given. A file synced in the sync window lands
   *  where it was synced (owner's notes, 2026-12-10: after that it always lands in that position),
   *  unless `free` (⌘ while dropping: the magnet off) places it at `at`. One step. */
  async placeFromLibrary(path: string, trackId: string | null, at?: number, free = false): Promise<void> {
    const a = await this.#libraryAudio(path);
    if (!a.ok) return this.say(a.reason, true);
    const base = path.split("/").pop()!;
    const stem = base.replace(/\.[^.]+$/, "");
    const target = trackId ? this.project.tracks.find((t) => t.id === trackId) : null;
    if (trackId && !target) return this.say("That channel is no longer in the project.", true);
    const known = this.project.pool.find((x) => x.fingerprint === a.fingerprint);
    const synced = known?.synced && !free ? sourceZero(known) : null;
    let sourceId = "";
    let clipId = "";
    const r = this.history.apply(target ? `Place ${base} · ${target.name}` : `Place ${base}`, (p) => {
      const s = addSource(p, { name: stem, fingerprint: a.fingerprint, length: a.frames as never, channels: a.channels.length });
      if (!s.ok) return s;
      sourceId = s.id!;
      let q = s.project;
      let tid = target?.id ?? "";
      if (!target) {
        const t = addTrack(q, freeTrackName(q, stem));
        if (!t.ok) return t;
        q = t.project;
        tid = t.id!;
      }
      const anyClips = q.tracks.some((x) => x.clips.length > 0);
      // Synced before the song's start, its audio from zero on is placed.
      const c = synced !== null ? placeClip(q, tid, sourceId, Math.max(0, synced), Math.max(0, -synced)) : placeClip(q, tid, sourceId, Math.max(0, Math.round(at ?? (anyClips ? projectStart(q) : barOneTime(q)))));
      if (!c.ok) return c;
      clipId = c.id!;
      // It covers what lies beneath it, as every clip put in place does.
      return done(coverWith(c.project, c.project.tracks.findIndex((x) => x.id === tid), new Set([clipId])), clipId);
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#loadSource(sourceId, path, a.channels);
    this.view = { ...this.view, selectedClips: [clipId], area: null };
    const n = libraryUses(this.project, a.fingerprint).length;
    this.say(`Placed ${base}${synced !== null ? `, where it was synced (⌘ while dropping places it at the pointer)` : ""}: use ${n} of ${n}. ⌘Z undoes.`);
    if (this.view.pps === EMPTY_VIEW.pps) this.setView({ ...this.view, pps: -1 });
    this.#scheduleRenders();
    this.#changed();
  }

  /** File a library file under a channel (out of another channel's folder first), or with
   *  `trackId` null out of its channel's folder (owner's notes, 2026-12-10 and 2026-12-21): the
   *  arrow keys try a channel's own files first. Nothing moves on disk. One step. */
  async moveToChannel(path: string, trackId: string | null): Promise<void> {
    const base = path.split("/").pop()!;
    if (trackId === null) {
      const f = this.libraryTree?.files.find((x) => x.name === path);
      const src = f ? this.project.pool.find((x) => x.fingerprint === f.fingerprint) : undefined;
      const owner = src?.family ? this.project.tracks.find((t) => t.family === src.family) : undefined;
      if (!src || !owner) {
        const on = f ? libraryUses(this.project, f.fingerprint)[0] : undefined;
        return this.say(on ? `${base} plays on ${on.trackName}, so it stays in that channel's folder while a clip plays it.` : `${base} is not in a channel's folder.`, true);
      }
      const r = this.history.apply(`Out of ${owner.name}'s folder · ${base}`, (p) => leaveFamily(p, src.id), now());
      if (!r.ok) return this.say(r.reason, true);
      this.#prune();
      return this.say(`${base} left ${owner.name}'s folder: ↑ ↓ on that channel now try it after the channel's own files. ⌘Z undoes.`);
    }
    const a = await this.#libraryAudio(path);
    if (!a.ok) return this.say(a.reason, true);
    const target = this.project.tracks.find((t) => t.id === trackId);
    if (!target) return this.say("That channel is no longer in the project.", true);
    let sourceId = "";
    const r = this.history.apply(`File under ${target.name} · ${base}`, (p) => {
      const s = addSource(p, { name: base.replace(/\.[^.]+$/, ""), fingerprint: a.fingerprint, length: a.frames as never, channels: a.channels.length });
      if (!s.ok) return s;
      sourceId = s.id!;
      return moveToFamily(s.project, s.project.tracks.findIndex((t) => t.id === trackId), sourceId);
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#loadSource(sourceId, path, a.channels);
    const src = this.project.pool.find((x) => x.id === sourceId);
    this.say(`${base} is filed under ${target.name}${src?.synced ? ", in time where it was synced" : ""}: highlight a stretch there and press ↓ to swap it in. ⌘Z undoes.`);
    this.#changed();
  }

  /** Add files to the Library without making a channel or a clip (owner's notes, 2026-12-10).
   *  In a channel's folder they are filed under that channel, in one step; elsewhere they are only copied into
   *  the library (into the open folder on disk), which changes nothing in the project. */
  async addToLibrary(list: readonly File[]): Promise<void> {
    if (list.length === 0) return;
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const pl = this.libraryPlace;
    const target = pl.kind === "channel" ? this.project.tracks.find((t) => t.id === pl.track) ?? null : null;
    if (pl.kind === "deleted") return this.say("Files cannot be added to Deleted: open a channel's folder, or Not in a channel, first.", true);
    const folder = pl.kind === "disk" ? this.libraryFolder : "";
    const added: { name: string; fingerprint: string; reused: boolean }[] = [];
    for (const file of list) {
      const imp = await w.import(file, folder);
      if (!imp.ok) {
        this.say(imp.reason, true);
        continue;
      }
      added.push({ name: imp.file.name, fingerprint: imp.file.fingerprint, reused: imp.reused });
    }
    if (added.length === 0) return;
    const one = added.length === 1 ? added[0]!.name.split("/").pop()! : `${added.length} files`;
    if (!target) {
      await this.refreshLibrary();
      const again = added.filter((x) => x.reused).length;
      return this.say(`${again === added.length ? "Already in the Audio Library" : "Added to the Audio Library"}: ${one}, in no channel. Drag it onto the Deck to place it, or onto a channel's folder to have ↑ ↓ try it there first.`);
    }
    const audio: { name: string; fingerprint: string; frames: number; channels: readonly Float32Array[] }[] = [];
    for (const x of added) {
      const dec = await w.decode(x.name, this.project.rate);
      if (!dec.ok) this.say(dec.reason, true);
      else audio.push({ name: x.name, fingerprint: x.fingerprint, frames: dec.audio.frames, channels: dec.audio.channels });
    }
    const ids = new Map<string, string>();
    const why: string[] = [];
    const r = this.history.apply(`File under ${target.name} · ${one}`, (p) => {
      let q = p;
      for (const x of audio) {
        const base = x.name.split("/").pop()!;
        const s = addSource(q, { name: base.replace(/\.[^.]+$/, ""), fingerprint: x.fingerprint, length: x.frames as never, channels: x.channels.length });
        if (!s.ok) {
          why.push(s.reason);
          continue;
        }
        const j = moveToFamily(s.project, s.project.tracks.findIndex((t) => t.id === target.id), s.id!);
        if (!j.ok) {
          why.push(j.reason);
          continue;
        }
        q = j.project;
        ids.set(x.name, s.id!);
      }
      return ids.size ? done(q) : refuse(why[0] ?? "Nothing was added.");
    }, now());
    await this.refreshLibrary();
    if (!r.ok) return this.say(r.reason, true);
    for (const x of audio) {
      const id = ids.get(x.name);
      if (id) this.#loadSource(id, x.name, x.channels);
    }
    this.say(`Added ${ids.size === 1 ? [...ids.keys()][0]!.split("/").pop()! : `${ids.size} files`} to ${target.name}'s folder: highlight a stretch on the channel and press ↓ to swap in ${ids.size === 1 ? "it" : "them"}.${why.length ? ` ${why[0]}` : ""} ⌘Z undoes.`, why.length > 0);
  }

  /** Delete a file from the Library (owner's notes, 2026-12-10). Refused, changing nothing, while
   *  a clip plays it. A file the project holds (one filed under a channel, a synced file) leaves
   *  it in one step; the file itself moves to the Library's Deleted folder, never destroyed, and
   *  ⌘Z puts both back. */
  async deleteLibraryFile(path: string): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const base = path.split("/").pop()!;
    if (path.startsWith(`${DELETED}/`)) return this.say(`${base} is already in the Library's Deleted folder: Put back returns it.`, true);
    const f = this.libraryTree?.files.find((x) => x.name === path);
    if (!f) return this.say(`${path} is no longer in the Audio Library.`, true);
    const src = this.project.pool.find((x) => x.fingerprint === f.fingerprint);
    let step: string | null = null;
    if (src) {
      const r = this.history.apply(`Delete ${base}`, (p) => removeSource(p, src.id), now());
      if (!r.ok) return this.say(r.reason, true);
      step = this.history.latestId;
      this.#prune();
    }
    const moved = await w.trash(path);
    if (!moved.ok) return this.say(src ? `${base} left the project, but the file could not be moved: ${moved.reason}` : moved.reason, true);
    this.#relinkMoved(path, moved.path);
    if (step) this.#trashed.set(f.fingerprint, { step, home: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "", at: moved.path });
    if (this.libraryPick === path) this.libraryPick = null;
    await this.refreshLibrary();
    this.say(step ? `Deleted ${base}: it is in the Library's Deleted folder. ⌘Z puts it back.` : `Deleted ${base}: it is in the Library's Deleted folder, where Put back returns it.`);
  }

  /** Put back: a file in the Library's Deleted folder returns to where it was deleted from (or
   *  to AudioLibrary/ itself). Nothing in the project changes. */
  async restoreLibraryFile(path: string): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const f = this.libraryDeleted.find((x) => x.name === path);
    if (!f) return this.say("That file is no longer in the Library's Deleted folder.", true);
    const t = this.#trashed.get(f.fingerprint);
    const home = t && t.at === path ? t.home : "";
    const folders = this.libraryTree?.folders ?? [];
    const r = await w.moveFile(path, home && folders.includes(home) ? home : "");
    if (!r.ok) return this.say(r.reason, true);
    this.#trashed.delete(f.fingerprint);
    this.#relinkMoved(path, r.path);
    if (this.libraryPick === path) this.libraryPick = r.path;
    await this.refreshLibrary();
    this.say(`Put back ${path.split("/").pop()} in AudioLibrary/${r.path.includes("/") ? r.path.slice(0, r.path.lastIndexOf("/")) : ""}.`);
  }

  /** After undo, redo or a switched step: a file deleted with a step is in the Deleted folder
   *  exactly while that step is in effect. */
  async #reconcileTrash(): Promise<void> {
    const w = this.workspace;
    if (!w || this.#trashBusy || this.#trashed.size === 0) return;
    this.#trashBusy = true;
    let moved = false;
    try {
      const all = this.history.state();
      for (const [fp, e] of [...this.#trashed]) {
        const done = all.done.some((x) => x.id === e.step);
        const live = done && !this.history.isOff(e.step);
        // A step undone and then overwritten by a new one can never come back: forget it.
        if (!done && !all.undone.some((x) => x.entry.id === e.step)) this.#trashed.delete(fp);
        const away = e.at.startsWith(`${DELETED}/`);
        if (live === away) continue;
        const r = live ? await w.trash(e.at) : await w.moveFile(e.at, (this.libraryTree?.folders ?? []).includes(e.home) ? e.home : "");
        if (!r.ok) continue;
        this.#relinkMoved(e.at, r.path);
        if (this.#trashed.has(fp)) this.#trashed.set(fp, { ...e, at: r.path });
        moved = true;
      }
    } finally {
      this.#trashBusy = false;
    }
    if (moved && this.libraryOpen) await this.refreshLibrary();
  }


  /** Go →: the Deck scrolls and zooms to a use and selects it (p. 11). */
  goToUse(clipId: string): void {
    const t = this.project.tracks.find((x) => x.clips.some((c) => c.id === clipId));
    const c = t ? t.clips.find((x) => x.id === clipId) : undefined;
    if (!t || !c) return this.say("That use is no longer in the project.", true);
    if (this.room !== "deck") this.setRoom("deck");
    // The Library is a window that can be moved aside: the use fills the whole Deck behind it.
    this.setView({ ...fillWith(this.project, this.view, c.start, c.length, this.width), selectedClips: [clipId], selectedTrack: t.id, area: null, tier: 1 });
    this.say(`${t.name}: ${c.name} at bar ${barAndBeat(this.project, c.start).bar}, selected.`);
  }

  /** The library file behind a clip: its path, or null when it is not in the library. */
  fileOfClip(clipId: string): string | null {
    const c = findClip(this.project, clipId)?.clip;
    return c ? this.files.get(c.source) ?? null : null;
  }

  /** Hovering a clip: "kick.wav · use 2 of 3" (p. 11). */
  clipTitle(clipId: string): string | null {
    const path = this.fileOfClip(clipId);
    const c = findClip(this.project, clipId)?.clip;
    const src = c ? this.project.pool.find((x) => x.id === c.source) : undefined;
    if (!path || !src) return null;
    const uses = libraryUses(this.project, src.fingerprint);
    return `${path.split("/").pop()} · use ${uses.findIndex((u) => u.clip === clipId) + 1} of ${uses.length}`;
  }

  /** Show in library: opens the panel at the clip's file's folder with the file picked (p. 11). */
  showInLibrary(clipId?: string): void {
    const id = clipId ?? this.view.selectedClips[0];
    const path = id ? this.fileOfClip(id) : null;
    if (!path) return this.say(id ? "That clip's file is not in the Audio Library: it is a render or missing." : "Select a clip first: Show in library finds its file.", true);
    const at = path.lastIndexOf("/");
    this.libraryFolder = at < 0 ? "" : path.slice(0, at);
    this.libraryPick = path;
    // Its channel's folder (owner's notes, 2026-12-10).
    const t = this.project.tracks.find((x) => x.clips.some((c) => c.id === id));
    this.libraryPlace = t ? { kind: "channel", track: t.id } : { kind: "disk" };
    this.#libraryPlaced = true;
    this.toggleLibrary(true);
  }

  /** Select all uses: every clip that plays the same file (p. 11). */
  selectAllUses(clipId?: string): void {
    const id = clipId ?? this.view.selectedClips[0];
    const f = id ? findClip(this.project, id) : null;
    const c = f?.clip;
    const src = c ? this.project.pool.find((x) => x.id === c.source) : undefined;
    if (!src) return this.say("Select a clip first: Select all uses picks every clip of its file.", true);
    const uses = libraryUses(this.project, src.fingerprint);
    this.setView({ ...this.view, selectedClips: uses.map((u) => u.clip), area: null, tier: 1 });
    this.say(`${countText(uses.length, "use", "uses")} of ${src.name} selected.`);
  }

  // ---- The sync window (owner's notes, 2026-12-10) ----
  // A library file opened large: its timestamp set on a transient (found in a highlight) or by
  // hand, the place in the song it falls on typed or nudged while it plays over the mix. The file
  // keeps that place: whenever it is swapped in, it is already lined up.

  /** The file open in the sync window, or null. */
  syncing: SyncFile | null = null;
  /** How loud the mix plays under the file, in dB (the background, not a step). */
  syncMixDb = -6;
  #syncAudio: readonly Float32Array[] | null = null;
  #syncCue: number | null = null;
  /** Where the user clicked above the waveform: Space in the window plays from there. */
  syncMark: number | null = null;
  #nudgeRun: { id: string; total: number; after: Project } | null = null;

  /** The project's source for the open file, once a step has added it. */
  syncSource(p: Project = this.project): Source | null {
    const f = this.syncing;
    return f ? p.pool.find((x) => x.fingerprint === f.fingerprint) ?? null : null;
  }

  /** Where the open file's first sample sits in the song: where it was synced, else bar 1. */
  syncZero(p: Project = this.project): number {
    const src = this.syncSource(p);
    return src ? sourceZero(src) : barOneTime(p);
  }

  /** Open a library file in the sync window (the picked one by default). The Library closes
   *  (one menu at a time) and comes back with the window. */
  async openSync(path = this.libraryPick): Promise<void> {
    if (!path) return this.say("Pick a file first: Sync opens it large.", true);
    if (path.startsWith(`${DELETED}/`)) return this.say("Put the file back first: a deleted file cannot be synced.", true);
    const a = await this.#libraryAudio(path);
    if (!a.ok) return this.say(a.reason, true);
    const base = path.split("/").pop()!;
    const src = this.project.pool.find((x) => x.fingerprint === a.fingerprint);
    let id = src?.id ?? `sync:${a.fingerprint}`;
    if (src) this.#loadSource(src.id, path, a.channels, src.fingerprint);
    if (!src && !this.audio.has(id)) {
      this.audio.set(id, { channels: a.channels.map((c) => this.engine.load(c)) });
      this.peaks.set(id, computePeaks(a.channels));
      this.peaksVersion++;
    }
    if (src) id = src.id;
    this.#syncAudio = a.channels;
    this.#closeMenus("sync");
    this.libraryPick = path;
    this.syncing = { path, name: base, fingerprint: a.fingerprint, id, frames: a.frames, channels: a.channels.length };
    this.#nudgeRun = null;
    this.say(src?.hit !== undefined ? `Sync ${base}: Space plays it over the mix; ← → nudge it.` : `Sync ${base}: highlight its first clear hit on the waveform (or click exactly where it is), then type where it falls in the song.`);
  }

  /** Close the sync window; the Library opens again with the file picked. */
  closeSync(): void {
    if (!this.syncing) return;
    this.#endSync(true);
    this.#changed();
  }

  #endSync(back: boolean): void {
    const f = this.syncing;
    if (!f) return;
    if (this.#syncCue !== null && this.playing) this.stop();
    this.#syncCue = null;
    if (f.id.startsWith("sync:")) {
      for (const b of this.audio.get(f.id)?.channels ?? []) this.engine.free(b);
      this.audio.delete(f.id);
      this.peaks.delete(f.id);
    }
    this.syncing = null;
    this.syncMark = null;
    this.#syncAudio = null;
    if (back) {
      this.libraryOpen = true;
      void this.refreshLibrary();
    }
  }

  /** Run one sync step on the open file, adding it to the project first when it is not yet in it
   *  (sitting on bar 1, not synced). */
  #syncStep(label: string, edit: (p: Project, id: string) => Edit, runId: string | null = null): { ok: boolean; id?: string } {
    const f = this.syncing;
    if (!f) return { ok: false };
    let newId = "";
    const r = this.history.applyRun(label, (p) => {
      let q = p;
      let src = this.syncSource(q);
      if (!src) {
        const a = addSource(q, { name: f.name.replace(/\.[^.]+$/, ""), fingerprint: f.fingerprint, length: f.frames as never, channels: f.channels, origin: barOneTime(q) });
        if (!a.ok) return a;
        q = a.project;
        src = q.pool.find((x) => x.id === a.id)!;
        newId = src.id;
      }
      return edit(q, src.id);
    }, now(), runId);
    if (!r.ok) {
      this.say(r.reason, true);
      return { ok: false };
    }
    if (newId && f.id.startsWith("sync:") && this.#syncAudio) {
      // The stand-in's audio becomes the project's source.
      for (const b of this.audio.get(f.id)?.channels ?? []) this.engine.free(b);
      this.audio.delete(f.id);
      this.peaks.delete(f.id);
      this.#loadSource(newId, f.path, this.#syncAudio);
      this.syncing = { ...f, id: newId };
    }
    this.#prune();
    return r.id === undefined ? { ok: true } : { ok: true, id: r.id };
  }

  /** The file's timestamp, set by hand at a point in the file (a source sample). One step. */
  syncSetHit(hit: number, found = false): void {
    const f = this.syncing;
    if (!f) return;
    const at = Math.round(hit);
    const secs = (at / this.project.rate).toFixed(3);
    this.#nudgeRun = null;
    this.syncMark = null;
    const r = this.#syncStep(`Hit of ${f.name} · ${secs} s`, (p, id) => setSourceHit(p, id, at));
    if (!r.ok) return;
    this.say(`${found ? "The strongest transient in the highlight" : "The hit"} is at ${secs} s in ${f.name}: now type where it falls in the song, or nudge with ← → while it plays.`);
    if (this.syncPlaying) this.#syncRestart();
  }

  /** Highlighting part of the file: the strongest transient in it (10 ms of slack at each end)
   *  becomes its timestamp, as Snap's highlighted hit does (p. 25). */
  syncFindHit(from: number, to: number): void {
    const f = this.syncing;
    if (!f) return;
    const slack = Math.round(0.01 * this.project.rate);
    const a = Math.max(0, Math.min(from, to) - slack);
    const b = Math.min(f.frames, Math.max(from, to) + slack);
    const found = this.analysis.onsets(f.id, a, b - a, SNAP_RISE_DB);
    if (found.length === 0) return this.say(`There is no clear transient in that part of ${f.name}. Highlight a note's start, or click exactly where the hit is.`, true);
    let best = found[0]!;
    for (const o of found) if (o.rise > best.rise) best = o;
    this.syncSetHit(best.at, true);
  }

  /** Where the hit falls in the song: the file moves so its timestamp lands there, and keeps that
   *  place. One step. */
  syncFallsOn(t: number): void {
    const f = this.syncing;
    if (!f) return;
    const hit = this.syncSource()?.hit;
    if (hit === undefined) return this.say("Set the hit first: highlight a transient on the waveform, or click exactly where it is.", true);
    this.#nudgeRun = null;
    const r = this.#syncStep(`Sync ${f.name} · hit on ${placeName(this.project, t)}`, (p, id) => alignSource(p, id, Math.round(t) - hit));
    if (!r.ok) return;
    this.say(`${f.name}'s hit falls on ${placeName(this.project, t)} (${(t / this.project.rate).toFixed(3)} s). Swapped in, it sits there. ⌘Z undoes.`);
    if (this.syncPlaying) this.#syncRestart();
  }

  /** The file dragged along the song: its first sample sits at `zero` from now on. One step. */
  syncMoveTo(zero: number): void {
    const f = this.syncing;
    if (!f) return;
    this.#nudgeRun = null;
    const r = this.#syncStep(`Place ${f.name} · starts on ${placeName(this.project, zero)}`, (p, id) => alignSource(p, id, Math.round(zero)));
    if (!r.ok) return this.#changed();
    const hit = this.syncSource()?.hit;
    this.say(`${f.name} starts on ${placeName(this.project, zero)}${hit !== undefined ? `, and its hit falls on ${placeName(this.project, zero + hit)}` : ""}. Swapped in, it sits there. ⌘Z undoes.`);
    if (this.syncPlaying) this.#syncRestart();
  }

  /** A click above the waveform places the playhead; the audition goes on from there. */
  syncPlaceMark(t: number): void {
    if (!this.syncing) return;
    this.syncMark = Math.max(0, Math.round(t));
    if (this.syncPlaying) {
      this.#syncCue = this.syncMark;
      this.#syncRestart();
    }
    this.#changed();
  }

  /** ← →: the file sits `d` samples later; a run of nudges is one step. */
  syncNudge(d: number): void {
    const f = this.syncing;
    if (!f || d === 0) return;
    const run = this.#nudgeRun && this.#nudgeRun.after === this.project ? this.#nudgeRun : null;
    const total = (run?.total ?? 0) + d;
    const ms = (total / this.project.rate) * 1000;
    const label = `Nudge ${f.name} · ${ms >= 0 ? "+" : "−"}${Math.abs(ms).toFixed(ms % 1 === 0 ? 0 : 2)} ms`;
    const zero = this.syncZero();
    const r = this.#syncStep(label, (p, id) => alignSource(p, id, zero + d), run?.id ?? null);
    if (!r.ok) return;
    this.#nudgeRun = r.id ? { id: r.id, total, after: this.project } : null;
    this.say(`${label}. ⌘Z undoes the nudges.`);
    if (this.syncPlaying) this.#syncRestart();
  }

  setSyncMixDb(db: number): void {
    this.syncMixDb = Math.max(-40, Math.min(0, Math.round(db)));
    if (this.syncPlaying) this.#syncRestart();
    this.#changed();
  }

  /** What the window plays: the mix as it is heard, quieter by the Mix level and without the
   *  master's modules (whose render is of the mix alone), with the file on a channel of its own
   *  at its place. */
  #syncAudition(): Project | null {
    const f = this.syncing;
    if (!f) return null;
    const heard = this.#soloed(this.heard);
    const k = dbToGain(this.syncMixDb);
    let q: Project = { ...heard, tracks: heard.tracks.map((t) => ({ ...t, gain: t.gain * k })), auxes: heard.auxes.map((t) => ({ ...t, gain: t.gain * k })), master: { ...masterOf(heard), modules: [] } };
    const zero = this.syncZero(heard);
    if (!q.pool.some((x) => x.id === f.id)) q = { ...q, pool: [...q.pool, { id: f.id, name: f.name, fingerprint: f.fingerprint, length: f.frames as never, channels: f.channels, family: null, origin: zero, syncOffset: 0, synced: false }] };
    const t = addTrack(q, f.name);
    if (!t.ok) return null;
    const solo = heard.tracks.some((x) => x.solo);
    q = { ...t.project, tracks: t.project.tracks.map((x) => (x.id === t.id ? { ...x, solo } : x)) };
    const c = placeClip(q, t.id!, f.id, Math.max(0, zero), Math.max(0, -zero));
    return c.ok ? c.project : null;
  }

  /** Space in the window: the file over the mix from the last click above the waveform, else from
   *  two seconds before its hit (or from its start), and Space again stops. */
  syncPlay(): void {
    const f = this.syncing;
    if (!f) return;
    if (this.playing) {
      this.stop();
      this.#syncCue = null;
      return;
    }
    const hit = this.syncSource()?.hit;
    const zero = this.syncZero();
    this.#syncCue = this.syncMark ?? Math.max(0, hit !== undefined ? zero + hit - 2 * this.project.rate : zero - Math.round(0.5 * this.project.rate));
    this.#syncRestart();
  }

  #syncRestart(): void {
    const f = this.syncing;
    const mix = this.#syncAudition();
    if (!f || !mix || this.#syncCue === null) return;
    const from = this.#syncCue;
    const end = Math.max(projectLength(mix), this.syncZero() + f.frames);
    if (this.playing) this.stop();
    this.#syncCue = from;
    void this.#play(from, end, undefined, mix);
  }

  /** Whether the window's audition is playing. */
  get syncPlaying(): boolean {
    return this.playing && this.#syncCue !== null;
  }

  settingsOpen = false;
  cache: CacheReport | null = null;
  #statsAsk = 0;
  #statsWait = new Map<number, (r: { engineBytes: number; cacheBytes: number }) => void>();

  toggleSettings(open = !this.settingsOpen): void {
    this.settingsOpen = open;
    if (open) this.#closeMenus("settings");
    if (open) void this.refreshCache();
    this.#changed();
  }

  /** The bytes of every render the page holds. The originals and the magic crossfades, which
   *  play from the page at once, are not counted: they are not dropped by Clear cache. */
  #pageCacheBytes(): number {
    let n = 0;
    const f32 = (a: Float32Array) => a.length * 4;
    for (const sid of this.#fxKeys.keys()) for (const b of this.audio.get(sid)?.channels ?? []) n += b.length * 4;
    for (const m of [this.auxAudio, this.#pendingAux]) for (const a of m.values()) n += f32(a.l) + f32(a.r);
    for (const m of [this.#bins, this.#pendingBins]) for (const { audio } of m.values()) n += f32(audio.l) + f32(audio.r);
    for (const { audio } of this.#masters.values()) n += f32(audio.l) + f32(audio.r);
    return n;
  }

  /** Measure the caches and storage again for Settings. */
  async refreshCache(): Promise<CacheReport> {
    const id = ++this.#statsAsk;
    const w = await new Promise<{ engineBytes: number; cacheBytes: number }>((res) => {
      this.#statsWait.set(id, res);
      this.#worker.postMessage({ type: "stats", id } satisfies MixRequest);
    });
    let est: StorageEstimate | null = null;
    try {
      est = (await navigator.storage?.estimate?.()) ?? null;
    } catch {
      est = null;
    }
    this.cache = { pageBytes: this.#pageCacheBytes(), workerBytes: w.cacheBytes, engineBytes: this.engine.memoryBytes + w.engineBytes, storageBytes: est?.usage ?? null, storageQuota: est?.quota ?? null };
    this.#changed();
    return this.cache;
  }

  /** Clear cache: drop every render on the page and in the worker. Originals, the project and
   *  History stay; what the project needs is rendered again from its recipes, and until then it
   *  plays as it does while a render is out of date. One action, not an undo step: it changes
   *  no recipe. */
  /** Drop every render and ask for them again from the recipes (Clear cache, and a renderer
   *  that stopped). Originals, the project and History are untouched. */
  #resetRenders(): void {
    for (const sid of this.#fxKeys.keys()) {
      const old = this.audio.get(sid);
      if (old) for (const b of old.channels) this.engine.free(b);
      this.audio.delete(sid);
    }
    this.#fxKeys.clear();
    this.#fxFailed.clear();
    this.#fxFailWhy.clear();
    this.#auxFailed.clear();
    this.#reverbLooks.clear();
    this.#reverbFrom.clear();
    this.auxAudio.clear();
    this.#pendingAux.clear();
    this.#bins.clear();
    this.#pendingBins.clear();
    this.#binFailed.clear();
    this.#binsFor = null;
    this.#binVersion++;
    this.#masters.clear();
    this.#masterAsked.clear();
    this.#masterFailed.clear();
    this.#masterCheck = null;
    this.#masterForMemo = null;
    this.#metrics.clear();
    this.#metricsAsked.clear();
    this.#metricsFailed.clear();
    this.#metricsGen++;
    this.#rideFailed.clear();
    this.#solveFailed.clear();
    this.#worker.postMessage({ type: "clear" } satisfies MixRequest);
    this.graph = new ProjectGraph(this.engine.version);
    this.graph.sync(this.project);
    this.#scheduleRenders();
    this.#checkMaster();
  }

  /** The background renderer stopped (version 8: errors that say what to do): a new one takes
   *  its place, is given the audio again, and every render is asked for again. */
  #workerDied(raw?: string): void {
    if (this.#restarting) return;
    this.#restarting = true;
    try {
      this.#worker.terminate();
    } catch {
      // already gone
    }
    if (this.exportState.job) this.exportState = { ...this.exportState, job: null, note: "The export stopped with the renderer. Nothing was written. Press Render again." };
    this.#worker = new MixWorker();
    this.#worker.postMessage({ type: "init", module: this.module } satisfies MixRequest);
    this.#worker.onmessage = (e: MessageEvent<MixReply>) => this.#onRendered(e.data);
    this.#worker.onerror = (e) => {
      e.preventDefault();
      this.#workerDied(e.message);
    };
    // Everything the old worker held is given again: every file's audio (History's too, so an
    // undone import that comes back renders), the magic crossfades and the impulse responses. The
    // processed clips are renders, asked for again below; a file opened only in Sync never went.
    for (const [id, a] of this.audio) {
      if (this.#fxKeys.has(id) || id.startsWith("sync:")) continue;
      this.#worker.postMessage({ type: "source", id, channels: a.channels.map((b) => this.engine.read(b)) } satisfies MixRequest);
    }
    // What the old worker was still working on never comes back: it is asked for again (a bug
    // scan of revision 8 found every view and measure asked of it waited for ever).
    this.#mixLoudAsked = null;
    this.#autoGainAsked = null;
    this.#formatsAsked = null;
    this.#panAsked = null;
    this.#keyedAsked = null;
    this.#xAsked = null;
    this.#rideLanesAsked.clear();
    this.#smartAsked.clear();
    for (const [id, done] of this.#fitSaves) done({ type: "fitsave", id, file: null, message: "the audio engine was started again; try once more" });
    this.#fitSaves.clear();
    this.#compAsked.clear();
    this.#eqAsked.clear();
    this.#eqReadoutAsked.clear();
    this.#satLoudAsked.clear();
    this.#metricsMemo = [];
    const met = this.#metRef;
    if (met) for (const mono of [...met.asked]) if (!met.songs.has(mono)) met.asked.delete(mono);
    const reading = this.#meqRefs.filter((r) => r.busy > 0 && !r.err);
    if (reading.length) {
      this.#meqRefs = this.#meqRefs.filter((r) => !reading.includes(r));
      for (const r of reading) void this.#addReference(r.name, r.id, r.path);
    }
    for (const res of this.#statsWait.values()) res({ engineBytes: 0, cacheBytes: 0 });
    this.#statsWait.clear();
    this.#resetRenders();
    this.#restarting = false;
    this.fail("worker-died", raw ? { raw } : {});
  }
  #restarting = false;

  /** Say a failure in words: what happened, what MD kept, the one thing to try. */
  fail(kind: FailureKind, detail: FailureDetail = {}): void {
    this.lastFailure = kind;
    this.say(failureText(kind, detail), true);
    this.#changed();
  }
  lastFailure: FailureKind | null = null;

  /** For the failure-path test: walk one failure as it happens, through its real handler. */
  simulateFailure(kind: FailureKind): void {
    if (kind === "worker-died") return this.#workerDied("simulated");
    if (kind === "interface-unplugged" || kind === "audio-engine" || kind === "sample-rate") {
      if (this.playing) this.stop();
      return this.fail(kind, kind === "sample-rate" ? { was: this.project.rate, now: this.project.rate === 48_000 ? 44_100 : 48_000 } : {});
    }
    if (kind === "storage-full" || kind === "storage-refused") return this.fail(kind, { what: "the autosave" });
    this.fail(kind);
  }

  async clearCache(): Promise<void> {
    if (this.exportState.job) {
      this.say("The cache cannot be cleared while an export renders: the export reads it. Cancel the export or wait for it.", true);
      return;
    }
    if (this.#punch || [...this.#ride.values()].some((spans) => spans.some((x) => x.length))) {
      this.say("The cache cannot be cleared while a take or a ride records: stop first.", true);
      return;
    }
    const before = await this.refreshCache();
    const was = this.playing;
    if (was) this.stop();
    this.#resetRenders();
    const r = await this.refreshCache();
    const freed = Math.max(0, before.pageBytes + before.workerBytes - r.pageBytes - r.workerBytes);
    this.say(`${was ? "Playback stopped. " : ""}Cache cleared: ${(freed / 1048576).toFixed(1)} MB of renders freed. What the project uses is rendered again from its recipes; the originals and History are untouched.`);
  }

  exportOpen = false;
  exportState: ExportState = { range: "whole", bits: 24, format: "wav", mixes: ["stereo"], job: null, results: {}, version: -1, note: "", saving: false, what: "mix", stemsOff: [], stems: null };

  toggleExport(): void {
    this.exportOpen = !this.exportOpen;
    if (this.exportOpen) this.#closeMenus("export");
    if (!this.exportOpen) this.cancelExport();
    // Opening starts from the master's own format, ticked.
    else if (Object.keys(this.exportState.results).length === 0) this.exportState = { ...this.exportState, mixes: [formatOf(this.project)] };
    this.#changed();
  }

  setExport(patch: Partial<Pick<ExportState, "range" | "bits" | "format" | "mixes" | "what" | "stemsOff">>): void {
    // A new choice needs a new render: the old readings no longer apply.
    this.exportState = { ...this.exportState, ...patch, results: {}, stems: null, note: "" };
    this.#changed();
  }

  /** Renders made from an older project are not offered: they no longer say what the project is. */
  get exportResults(): ExportState["results"] {
    return this.exportState.version === this.project.version ? this.exportState.results : {};
  }

  /** The stems rendered, while they still match the project. */
  get exportStems(): readonly StemFile[] | null {
    return this.exportState.version === this.project.version ? this.exportState.stems : null;
  }

  /** Render the Mix offline in the worker, with progress; nothing is written yet. */
  renderExport(): void {
    const st = this.exportState;
    const a = this.view.area;
    if (st.range === "selection" && !a) {
      this.exportState = { ...st, note: "Highlight an area on the Deck first, or export the whole project." };
      return this.#changed();
    }
    if (projectLength(this.project) === 0) {
      this.exportState = { ...st, note: "There is nothing to export yet. Import audio first." };
      return this.#changed();
    }
    if (st.what === "stems" || st.what === "bundle") {
      // Stems in one pass (version 8): every ticked strip, from the song's first sample to the end
      // of its longest tail, in the format heard, before the master.
      // The handoff bundle's stems are every strip, from bar 1's sample (version 8).
      const ids = stemTargets(this.project).map((t) => t.id).filter((id) => st.what === "bundle" || !st.stemsOff.includes(id));
      if (ids.length === 0) {
        this.exportState = { ...st, note: "Tick at least one channel, group bus or aux to make its stem." };
        return this.#changed();
      }
      const id = ++this.#job;
      const fp = this.project;
      this.exportState = { ...st, results: {}, stems: null, version: this.project.version, note: "", job: { id, mix: formatOf(fp), done: 0, total: 1, started: performance.now(), queue: [] } };
      this.#worker.postMessage({ type: "stems", id, project: fp, compensation: [...this.compFor(fp)], from: st.what === "bundle" ? barOneTime(fp) : projectStart(fp), ids, bits: st.bits, seed: 1 } satisfies MixRequest);
      return this.#changed();
    }
    if (st.mixes.length === 0) {
      this.exportState = { ...st, note: "Tick Mono, Stereo or Binaural: at least one mix to render." };
      return this.#changed();
    }
    const order = (["mono", "stereo", "binaural"] as const).filter((f) => st.mixes.includes(f));
    this.exportState = { ...st, results: {}, version: this.project.version, note: "" };
    this.#exportNext(order);
  }

  /** Render the next mix of the queue: the project as it is, in that format. */
  #exportNext(queue: readonly OutFormat[]): void {
    const st = this.exportState;
    const [mix, ...rest] = queue;
    if (!mix) {
      this.exportState = { ...st, job: null };
      return this.#changed();
    }
    const a = this.view.area;
    const id = ++this.#job;
    this.exportState = { ...st, job: { id, mix, done: 0, total: 1, started: performance.now(), queue: rest } };
    // The whole project starts at its first clip: the empty pre-roll is not exported as silence.
    const from = st.range === "selection" && a ? a.from : projectStart(this.project);
    const to = st.range === "selection" && a ? a.to : null;
    const fp: Project = { ...this.project, outFormat: mix };
    this.#worker.postMessage({ type: "export", id, project: fp, compensation: [...this.compFor(fp)], from, to, bits: st.bits, seed: 1, format: st.format } satisfies MixRequest);
    this.#changed();
  }

  cancelExport(): void {
    const job = this.exportState.job;
    if (!job) return;
    this.#worker.postMessage({ type: "cancel", id: job.id } satisfies MixRequest);
    this.exportState = { ...this.exportState, job: null, note: "Export cancelled. Nothing was written." };
    this.#changed();
  }

  #onExport(m: Extract<MixReply, { type: "progress" | "exported" | "stems" }>): void {
    const st = this.exportState;
    if (!st.job || st.job.id !== m.id) return;
    if (m.type === "stems") {
      this.exportState = m.stems ? { ...st, job: null, stems: m.stems } : { ...st, job: null, note: m.message ? `The stems could not be rendered: ${m.message}` : "Export cancelled. Nothing was written." };
      return this.#changed();
    }
    if (m.type === "progress") {
      this.exportState = { ...st, job: { ...st.job, done: m.done, total: m.total } };
    } else if (!m.result) {
      this.exportState = { ...st, job: null, note: m.message ? `The ${MIX_NAMES[st.job.mix]} mix could not be rendered: ${m.message}` : "Export cancelled. Nothing was written." };
    } else {
      const range = st.range === "selection" ? "the highlighted area" : "the whole project";
      this.exportState = { ...st, results: { ...st.results, [st.job.mix]: { ...m.result, range } } };
      return this.#exportNext(st.job.queue);
    }
    this.#changed();
  }

  /** Ask where the file goes, then write it. Nothing is written without asking (p. 3). */
  async saveExport(mix: OutFormat): Promise<void> {
    const res = this.exportResults[mix];
    if (!res) return;
    const kind = EXPORT_KINDS[this.exportState.format];
    const name = this.exportState.format !== "wav" ? `Mix ${MIX_NAMES[mix]}${kind.ending}` : `Mix ${MIX_NAMES[mix]} ${this.exportState.bits === 32 ? "32f" : `${this.exportState.bits}-bit`}.wav`;
    const blob = new Blob([res.file], { type: kind.mime });
    const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
    this.exportState = { ...this.exportState, saving: true };
    this.#changed();
    try {
      if (!picker) {
        // Without a save dialog the browser's own download asks where, or uses its folder.
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        this.exportState = { ...this.exportState, saving: false, note: `Saved ${name} through the browser's downloads.` };
        return this.#changed();
      }
      let startIn: FileSystemDirectoryHandle | "music" = "music";
      if (this.workspace?.kind === "folder") startIn = await this.workspace.root.getDirectoryHandle("Renders", { create: true }).catch(() => "music" as const);
      const handle = await picker({ suggestedName: name, startIn, types: [{ description: kind.name, accept: { [kind.mime]: [kind.ending] } }] });
      const w = await handle.createWritable();
      try {
        await w.write(blob);
        await w.close();
      } catch (err) {
        await w.abort().catch(() => undefined);
        throw err;
      }
      const path = this.workspace?.kind === "folder" ? await this.workspace.root.resolve(handle) : null;
      const folder = path ? (path.length > 1 ? path.slice(0, -1).join("/") : this.workspace!.name) : "the folder you chose";
      this.exportState = { ...this.exportState, saving: false, note: `Saved ${handle.name} in ${folder}.` };
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      this.exportState = { ...this.exportState, saving: false, note: aborted ? "Not saved: no place was chosen." : `The browser refused to write the file (${err instanceof Error ? err.message : String(err)}). Press Save to choose another place.` };
    }
    this.#changed();
  }

  /** Save the stems: ask for a folder, then write one WAV per stem into it. A name already there
   *  gets a number, so nothing is overwritten. Without a folder picker, each goes through the
   *  browser's downloads. */
  async saveStems(): Promise<void> {
    const stems = this.exportStems;
    if (!stems || stems.length === 0) return;
    const bits = this.exportState.bits === 32 ? "32f" : `${this.exportState.bits}-bit`;
    const fileName = (s: StemFile) => `${s.name} ${bits}.wav`;
    const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    this.exportState = { ...this.exportState, saving: true };
    this.#changed();
    try {
      if (!picker) {
        for (const s of stems) {
          const url = URL.createObjectURL(new Blob([s.file], { type: "audio/wav" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = fileName(s);
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        }
        this.exportState = { ...this.exportState, saving: false, note: `Saved ${stems.length} stems through the browser's downloads.` };
        return this.#changed();
      }
      let startIn: FileSystemDirectoryHandle | "music" = "music";
      if (this.workspace?.kind === "folder") startIn = await this.workspace.root.getDirectoryHandle("Renders", { create: true }).catch(() => "music" as const);
      const dir = await picker({ id: "md-stems", mode: "readwrite", startIn });
      const written: string[] = [];
      for (const s of stems) {
        let name = fileName(s);
        for (let n = 2; await dir.getFileHandle(name).then(() => true, () => false); n++) name = `${s.name} ${bits} ${n}.wav`;
        const handle = await dir.getFileHandle(name, { create: true });
        const w = await handle.createWritable();
        try {
          await w.write(new Blob([s.file], { type: "audio/wav" }));
          await w.close();
        } catch (err) {
          await w.abort().catch(() => undefined);
          throw err;
        }
        written.push(name);
      }
      this.exportState = { ...this.exportState, saving: false, note: `Saved ${written.length} stems in ${dir.name}: ${written.join(", ")}.` };
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      this.exportState = { ...this.exportState, saving: false, note: aborted ? "Not saved: no folder was chosen." : `The browser refused to write the stems (${err instanceof Error ? err.message : String(err)}). Press Save to choose another folder.` };
    }
    this.#changed();
  }

  /** Save the handoff bundle (version 8): into a folder the user picks, a new folder named after
   *  the song holding the stems from bar 1's sample, a MIDI file with the tempo, metre and chord
   *  lanes, the notes as text, the project file and the original audio it uses. Never overwrites:
   *  the bundle's folder gets a number when the name is taken. */
  async saveBundle(): Promise<void> {
    const stems = this.exportStems;
    if (!stems || stems.length === 0) return;
    const picker = (window as unknown as { showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) {
      this.exportState = { ...this.exportState, note: "This browser cannot write a folder, so the bundle cannot be saved here. Export the stems one by one, or use Chrome or Edge." };
      return this.#changed();
    }
    const song = (this.projectName ?? "Untitled").replace(/[\\/:*?"<>|]/g, "-");
    const bits = this.exportState.bits === 32 ? "32f" : `${this.exportState.bits}-bit`;
    this.exportState = { ...this.exportState, saving: true };
    this.#changed();
    try {
      let startIn: FileSystemDirectoryHandle | "music" = "music";
      if (this.workspace?.kind === "folder") startIn = await this.workspace.root.getDirectoryHandle("Renders", { create: true }).catch(() => "music" as const);
      const parent = await picker({ id: "md-bundle", mode: "readwrite", startIn });
      let folder = `${song} handoff`;
      for (let n = 2; await parent.getDirectoryHandle(folder).then(() => true, () => false); n++) folder = `${song} handoff ${n}`;
      const dir = await parent.getDirectoryHandle(folder, { create: true });
      const write = async (d: FileSystemDirectoryHandle, name: string, data: Blob) => {
        const w = await (await d.getFileHandle(name, { create: true })).createWritable();
        try {
          await w.write(data);
          await w.close();
        } catch (err) {
          await w.abort().catch(() => undefined);
          throw err;
        }
      };
      // Two files of one name in a folder of the bundle are numbered, never written over each
      // other (a bug scan of revision 8: originals of one name from two Library folders, such as
      // Kick.wav and Drums/Kick.wav, left only the last).
      const named = new Map<FileSystemDirectoryHandle, Set<string>>();
      const unique = (d: FileSystemDirectoryHandle, name: string): string => {
        const used = named.get(d) ?? new Set<string>();
        named.set(d, used);
        const dot = name.lastIndexOf(".");
        const stem = dot > 0 ? name.slice(0, dot) : name;
        const ext = dot > 0 ? name.slice(dot) : "";
        let out = name;
        for (let n = 2; used.has(out.toLowerCase()); n++) out = `${stem} ${n}${ext}`;
        used.add(out.toLowerCase());
        return out;
      };
      const stemDir = await dir.getDirectoryHandle("Stems", { create: true });
      for (const s of stems) await write(stemDir, unique(stemDir, `${s.name} ${bits}.wav`), new Blob([s.file], { type: "audio/wav" }));
      const p = this.project;
      await write(dir, `${song}.mid`, new Blob([handoffMidi(p, song)], { type: "audio/midi" }));
      if (!this.notes.length) await this.#loadNotes();
      const notes = [`${song}`, "", barOneWords(p), `Stems: ${stems.length}, each starting on that sample, ${bits} WAV.`, `Tempo, metre and chords: ${song}.mid, from bar 1.`, "", "Notes", "", ...(this.notes.length ? this.notes.map((n) => `${n.when}\n${n.text}\n`) : ["(none written)"])].join("\n");
      await write(dir, "Notes.txt", new Blob([notes], { type: "text/plain" }));
      await write(dir, `${song}.json`, new Blob([JSON.stringify(projectFile(song, this.versionNumber, this.versionNote, now(), p))], { type: "application/json" }));
      // The original audio the project uses, as it is in the Library (never changed).
      let originals = 0;
      if (this.workspace) {
        const audioDir = await dir.getDirectoryHandle("Audio", { create: true });
        const seen = new Set<string>();
        for (const src of p.pool) {
          if (seen.has(src.fingerprint)) continue;
          seen.add(src.fingerprint);
          const f = await this.workspace.byFingerprint(src.fingerprint);
          const file = f ? await this.workspace.read(f.name) : null;
          if (!file) continue;
          await write(audioDir, unique(audioDir, f!.name.split("/").pop()!), file);
          originals++;
        }
      }
      this.exportState = { ...this.exportState, saving: false, note: `Saved the handoff bundle in ${parent.name}/${folder}: ${stems.length} stems from bar 1, ${song}.mid, Notes.txt, the project file and ${originals} original ${originals === 1 ? "file" : "files"}.` };
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      this.exportState = { ...this.exportState, saving: false, note: aborted ? "Not saved: no folder was chosen." : `The browser refused to write the bundle (${err instanceof Error ? err.message : String(err)}). Press Save to choose another folder.` };
    }
    this.#changed();
  }

  setAHeld(on: boolean): void {
    if (this.aHeld === on) return;
    this.aHeld = on;
    // A is only the hold that arms automation: tapping it no longer opens the Automation room,
    // since @ cycles the rooms (owner's list for version 8, replacing p. 78's tap).
    this.#changed();
  }
  #aUsed = false;

  /** Hold A and click a control (a fader, a pan, a send): create its lane if needed and arm it.
   *  `key` is its lane key; a fader's is the strip id. */
  armFader(key: string): void {
    this.#aUsed = true;
    const { strip: stripId, ref } = parseLaneKey(key);
    const f = findStrip(this.project, stripId);
    if (!f) return;
    const name = laneName(this.project, ref);
    if (!laneOf(f.strip, ref)) {
      this.edit(`Lane · ${name} · ${f.strip.name}`, (p) => addLane(p, stripId, ref));
      const now = findStrip(this.project, stripId);
      if (!now || !laneOf(now.strip, ref)) return; // refused, and said why
    }
    const next = new Set(this.armed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.armed = next;
    const late = ref.target === "send" ? " The aux keeps playing its last render while you ride; the ride is heard once it renders again after you stop." : "";
    const how = this.rideMode === "touch" ? "" : this.rideMode === "latch" ? " Latch: it holds where you leave it until Stop." : " Trim: it moves the lane by as much as you move it.";
    this.say(next.has(key) ? `${name} lane armed on ${f.strip.name}. Play and move the ${ref.target === "param" ? "control" : name.toLowerCase()} to ride it.${how}${late}` : `${name} lane disarmed on ${f.strip.name}.`);
  }

  /** Touch, Latch or Trim for the rides that follow (the context strip while armed). */
  setRideMode(mode: RideMode): void {
    this.rideMode = mode;
    this.say(mode === "touch" ? "Touch: a ride returns to the lane when you let go." : mode === "latch" ? "Latch: a ride holds its last value until Stop." : "Trim: a ride moves the lane up or down by as much as your hand moves, instead of replacing it.");
  }

  /** Hold A and click a module's control (its tile for on and off, or a control in its window):
   *  the control named `label` on the module, `point` being the EQ point the window has selected. */
  armParam(stripId: string, moduleId: string, label: string, point: number | null = null): void {
    this.#aUsed = true;
    const f = findStrip(this.project, stripId);
    const m = f?.strip.modules.find((x) => x.id === moduleId);
    if (!f || !m) return;
    if (!ridable(m)) return this.say(`${MODULE_NAMES[m.kind]} renders in the background with one setting for the whole song, so its controls cannot ride yet. Nothing was armed.`, true);
    const spec = paramForControl(m, label, point);
    if (!spec) return this.say(`“${label.replace(/\s+/g, " ").slice(0, 40)}” does not change the sound over time, so it has no lane. Hold A and click a dial, a point or the on/off switch.`, true);
    this.armFader(laneKey(stripId, paramRef(moduleId, spec.param)));
  }

  /** A change to a module while playing, with one of its parameters armed: the hand rides it.
   *  Returns whether it was taken as a ride (heard at once, recorded, and no step). */
  #paramRide(next: Project): boolean {
    if (!this.playing) return false;
    let took = false;
    for (const key of this.armed) {
      const { strip, ref } = parseLaneKey(key);
      if (ref.target !== "param") continue;
      const a = findStrip(this.project, strip)?.strip.modules.find((m) => m.id === ref.module);
      const b = findStrip(next, strip)?.strip.modules.find((m) => m.id === ref.module);
      if (!a || !b || a === b) continue;
      const va = paramValue(a, ref.param!);
      const vb = paramValue(b, ref.param!);
      if (vb === null || va === vb) continue;
      const spans = this.#ride.get(key) ?? [];
      if (this.#hand !== key) {
        spans.push([]);
        this.#hand = key;
      }
      this.#ride.set(key, spans);
      const span = spans[spans.length - 1]!;
      const at = this.#heardAt();
      if (span.length && at <= span[span.length - 1]!.at) span[span.length - 1] = { at: span[span.length - 1]!.at, db: vb } as LanePoint;
      else span.push({ at, db: vb } as LanePoint);
      took = true;
    }
    if (!took) return false;
    // Heard as the hand has it: the ridden lanes step aside while it moves.
    const ridingKeys = [...this.armed].filter((k) => this.#ride.has(k));
    const off = (t: Track): Track => {
      const mine = ridingKeys.map(parseLaneKey).filter((x) => x.strip === t.id && x.ref.target === "param");
      if (!mine.length) return t;
      return { ...t, lanes: t.lanes.map((l) => (l.target === "param" && mine.some((x) => x.ref.module === l.module && x.ref.param === l.param) ? { ...l, active: -1 } : l)) };
    };
    this.#preview = { ...next, tracks: next.tracks.map(off), auxes: next.auxes.map(off), ...(next.groups ? { groups: next.groups.map(off) } : {}) };
    this.#changed();
    return true;
  }

  /** A was held and used for something besides a lane (PAN+'s position automation, owner's list,
   *  2026-12-20), so letting go stays in the room. */
  useA(words: string): void {
    this.#aUsed = true;
    this.say(words);
  }

  /** Show or hide a channel's lanes beneath it on the Deck (hold A and click it; p. 79). View
   *  state, never a step. */
  toggleLanes(trackId: string): void {
    this.#aUsed = true;
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t) return;
    const shown = this.view.lanesShown ?? [];
    const on = !shown.includes(trackId);
    this.setView({ ...this.view, lanesShown: on ? [...shown, trackId] : shown.filter((x) => x !== trackId) });
    this.say(on ? `${t.name}'s lanes are shown beneath it${t.lanes.length ? "" : "; it has none yet"}. Edit them in the Automation room (@ cycles the rooms).` : `${t.name}'s lanes are hidden.`);
  }

  /** The playhead as heard: where the sound coming out now was in the song, shifted by the
   *  output latency so a move lands where it was heard (p. 78). */
  #heardAt(): number {
    const ctx = this.#context!;
    const lat = (ctx.outputLatency || ctx.baseLatency || 0) * this.project.rate;
    return this.#at(ctx.currentTime - lat / this.project.rate);
  }

  /** How fast playback runs: 1, or 0.5 at half speed. */
  #speed = 1;

  /** The song position playing at a time on the audio clock: around the loop when there is one. */
  #at(time: number): number {
    const t = this.#playFrom + Math.round((time - this.#playAt) * this.project.rate * this.#speed);
    const l = this.loopRange;
    return Math.max(0, l && t >= l.to ? l.from + ((t - l.from) % (l.to - l.from)) : t);
  }

  /** An armed control moved during playback (its value: fader or send dB, pan −1 to +1), or the
   *  hand let go (null). `key` is its lane key; a fader's is the strip id. */
  ride(key: string, db: number | null): void {
    if (!this.playing) return;
    if (db === null) {
      this.#hand = null;
      // Touch returns to the lane at once; Latch holds where the hand left it until Stop.
      if (this.rideMode !== "latch") this.#preview = null;
      return;
    }
    const spans = this.#ride.get(key) ?? [];
    if (this.#hand !== key) {
      spans.push([]);
      this.#hand = key;
    }
    this.#ride.set(key, spans);
    const span = spans[spans.length - 1]!;
    const at = this.#heardAt();
    if (span.length && at <= span[span.length - 1]!.at) span[span.length - 1] = { at: span[span.length - 1]!.at, db } as LanePoint;
    else span.push({ at, db } as LanePoint);
    // While the hand is on it, the control is heard live and its lane steps aside.
    const { strip, ref } = parseLaneKey(key);
    const off = (t: Track) => t.lanes.map((l) => (l.target === ref.target && (ref.target !== "send" || l.aux === ref.aux) ? { ...l, active: -1 } : l));
    const live = (t: Track): Track =>
      ref.target === "fader" ? { ...t, gain: dbToGain(db), lanes: off(t) }
      : ref.target === "pan" ? { ...t, pan: db, lanes: off(t) }
      : { ...t, sends: t.sends.map((x) => (x.aux === ref.aux ? { ...x, db } : x)), lanes: off(t) };
    const set = (list: readonly Track[]) => list.map((t) => (t.id === strip ? live(t) : t));
    this.#preview = { ...this.project, tracks: set(this.project.tracks), auxes: set(this.project.auxes), ...(this.project.groups ? { groups: set(this.project.groups) } : {}) };
  }

  setDetail(d: Detail): void {
    this.detail = d;
    this.#changed();
  }

  /** Return keeps the ride as a take on the lane: one step on that channel only. */
  keepRide(): void {
    const r = this.pendingRide;
    if (!r) return;
    this.pendingRide = null;
    const name = findStrip(this.project, r.strip)?.strip.name ?? "";
    const { ref } = parseLaneKey(r.key);
    const mode = r.mode ?? "touch";
    this.edit(`Ride${mode === "touch" ? "" : ` (${mode === "latch" ? "Latch" : "Trim"})`} · ${laneName(this.project, ref)} · ${name}`, (p) => keepRide(p, r.strip, r.spans.map((points) => ({ points })), this.detail, ref, mode, r.stopAt));
  }

  discardRide(): void {
    if (!this.pendingRide) return;
    this.pendingRide = null;
    this.say("Ride discarded. The lane is as it was.");
  }

  /** A rendered-path node's state, for hatched, progress and solid tiles. */
  renderState = (node: string): RenderState => {
    // A clip's or set's reverb window asks for its host's cache (the clip layer).
    if (node.startsWith("aux:") && this.fxState(node.slice(4))) return this.fxState(node.slice(4))!;
    return this.graph.state(node);
  };

  /** Processed clips whose cache is out of date, for the Deck's hatching. */
  get fxStale(): ReadonlySet<string> {
    const ids = this.graph.staleClips();
    if (ids.join() !== this.#fxStaleKey) {
      this.#fxStaleKey = ids.join();
      this.#fxStale = new Set(ids);
    }
    return this.#fxStale;
  }
  #fxStaleKey = "";
  #fxStale: ReadonlySet<string> = new Set();

  /** The Effects card's host: a clip, a take or a set (build prompt §13). View state. */
  fxHost: string | null = null;

  openFx(hostId: string | null): void {
    this.fxHost = hostId && hostOf(this.project, hostId) ? hostId : null;
    // The effect windows follow the selection (owner's notes, 2026-12-09): a clip's or set's
    // windows close when the FX card moves to other audio, so the Noise editor never shows a
    // clip that is no longer the one selected.
    if (this.fxHost) {
      const isClipHost = (id: string) => this.project.sets.some((x) => x.id === id) || this.project.tracks.some((t) => t.clips.some((c) => c.id === id));
      const next = this.windows.filter((w) => w.strip === this.fxHost || !isClipHost(w.strip));
      if (next.length !== this.windows.length) this.setWindows(next);
    }
    this.#changed();
  }

  /** The timeline span a clip or set host covers. */
  #hostSpan(hostId: string): { from: number; to: number } | null {
    const set = this.project.sets.find((x) => x.id === hostId);
    if (set) {
      const sp = setPieces(this.project, set);
      return sp ? { from: sp.from, to: sp.to } : null;
    }
    const c = this.#noiseClip(hostId);
    return c ? { from: c.start, to: c.start + c.length } : null;
  }

  /** A processed clip's cache state; for a set, the worst of its members'. Null for neither. */
  fxState(hostId: string): RenderState | null {
    const set = this.project.sets.find((x) => x.id === hostId);
    const ids = set ? set.ids : hostOf(this.project, hostId) ? [hostId] : [];
    if (ids.length === 0) return null;
    const states = ids.map((id) => (this.graph.has(clipNode(id)) ? this.graph.state(clipNode(id)) : null)).filter((x): x is RenderState => x !== null);
    if (states.length === 0) return "solid";
    for (const w of ["hatched", "progress", "outlined"] as const) if (states.includes(w)) return w;
    return "solid";
  }

  /** The Noise editor's spectrogram of a clip (a set shows its first member): the clip's span
   *  of its source, made once per clip span and kept until the span, the audio or the rate changes (the buffer's address marks a reload). */
  noiseView = (hostId: string, req?: NoiseRequest): NoiseView | null => {
    const set = this.project.sets.find((x) => x.id === hostId);
    if (set) return this.#setNoiseView(set, req);
    const c = this.#noiseClip(hostId);
    const a = c ? this.audio.get(c.source) : undefined;
    if (!c || !a || c.length <= 0) return null;
    const clipFrom = c.sourceStart;
    const clipTo = clipFrom + Math.min(c.length, a.channels[0]!.length - clipFrom);
    if (clipTo <= clipFrom) return null;
    const rate = this.project.rate;
    const top = rate / 2 < NOISE_VIEW.fmax ? rate / 2 : NOISE_VIEW.fmax;
    // A part of the clip (zoomed), or the whole of it at the default size.
    const from = req ? Math.max(clipFrom, Math.min(clipTo - 1, Math.round(req.from))) : clipFrom;
    const to = req ? Math.max(from + 1, Math.min(clipTo, Math.round(req.to))) : clipTo;
    const fmin = req ? Math.max(1, req.fmin) : NOISE_VIEW.fmin;
    const fmax = req ? Math.min(rate / 2, Math.max(fmin * 1.01, req.fmax)) : top;
    const cols = req ? Math.max(1, Math.min(4096, Math.round(req.cols))) : NOISE_VIEW.cols;
    const rows = req ? Math.max(1, Math.min(1024, Math.round(req.rows))) : NOISE_VIEW.rows;
    const key = `${c.source}:${a.channels[0]!.ptr}:${rate}:${from}:${to}:${fmin}:${fmax}:${cols}:${rows}`;
    const hit = this.#noiseViews.get(key);
    const at = c.start;
    if (hit) return hit.at === at && hit.clipFrom === clipFrom && hit.clipTo === clipTo ? hit : { ...hit, at, clipFrom, clipTo };
    const input = a.channels.slice(0, 2).map((b) => ({ ptr: b.ptr + from * 4, length: to - from }));
    const bytes = this.engine.noiseSpectrogram(input, rate, cols, rows, fmin, fmax);
    const view: NoiseView = { clipFrom, clipTo, at, bytes, cols, rows, from, to, fmin, fmax: req ? fmax : top, rate };
    if (this.#noiseViews.size > 24) this.#noiseViews.clear();
    this.#noiseViews.set(key, view);
    return view;
  };

  /** A set in the Noise editor (owner's notes, 2026-12-09): the whole set as it plays, in
   *  timeline samples from its first clip to its last, gaps silent. */
  #setNoiseView(set: ClipSet, req?: NoiseRequest): NoiseView | null {
    const sp = setPieces(this.project, set);
    if (!sp || sp.to <= sp.from) return null;
    const rate = this.project.rate;
    const top = rate / 2 < NOISE_VIEW.fmax ? rate / 2 : NOISE_VIEW.fmax;
    const clipFrom = sp.from;
    const clipTo = sp.to;
    const from = req ? Math.max(clipFrom, Math.min(clipTo - 1, Math.round(req.from))) : clipFrom;
    const to = req ? Math.max(from + 1, Math.min(clipTo, Math.round(req.to))) : clipTo;
    const fmin = req ? Math.max(1, req.fmin) : NOISE_VIEW.fmin;
    const fmax = req ? Math.min(rate / 2, Math.max(fmin * 1.01, req.fmax)) : top;
    const cols = req ? Math.max(1, Math.min(4096, Math.round(req.cols))) : NOISE_VIEW.cols;
    const rows = req ? Math.max(1, Math.min(1024, Math.round(req.rows))) : NOISE_VIEW.rows;
    const sig = sp.pieces.map((x) => `${x.source}:${this.audio.get(x.source)?.channels[0]?.ptr ?? 0}:${x.sourceStart}:${x.start}:${x.length}:${x.gain}`).join(",");
    const key = `set:${sig}:${rate}:${from}:${to}:${fmin}:${fmax}:${cols}:${rows}`;
    const hit = this.#noiseViews.get(key);
    if (hit) return hit;
    const bufs = setAudio(this.engine, this.project, set, this.audio, from, to - from);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = this.engine.noiseSpectrogram(bufs.slice(0, 2), rate, cols, rows, fmin, fmax);
    } finally {
      for (const b of bufs) this.engine.free(b);
    }
    const view: NoiseView = { clipFrom, clipTo, at: clipFrom, bytes, cols, rows, from, to, fmin, fmax: req ? fmax : top, rate };
    if (this.#noiseViews.size > 24) this.#noiseViews.clear();
    this.#noiseViews.set(key, view);
    return view;
  }

  /** The clip a Noise editor host shows: the clip, or a set's first member. */
  #noiseClip(hostId: string): Clip | undefined {
    const set = this.project.sets.find((x) => x.id === hostId);
    const id = set ? set.ids[0] : hostId;
    return this.project.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
  }

  /** The Noise editor's ruler: the playhead to a source sample of the clip; playing goes on from there. */
  onNoiseSeek = (hostId: string, sourceSample: number): void => {
    const c = this.#noiseClip(hostId);
    if (!c) return;
    // A set's editor is in timeline samples already.
    const inSet = this.project.sets.some((x) => x.id === hostId);
    const at = Math.max(0, inSet ? sourceSample : c.start + sourceSample - c.sourceStart);
    this.seek(at);
  };

  /** PAN+'s binaural bounces per channel, with the key each was made from. A stale bounce is never
   *  heard: until the new one arrives the channel plays the stand-in, and the status line says so.
   *  `key` is the graph's node key; `recipe` is the binaural recipe itself, which is what a played
   *  project is compared with (the two are different strings). */
  #bins = new Map<string, Bounce>();
  #binFailed = new Map<string, string>();
  #pendingBins = new Map<string, Bounce>();
  #binsFor: [Project, number, Map<string, BinauralAudio>] | null = null;
  #binVersion = 0;
  /** The channels heard on the stand-in in the last block, and the set last named. */
  #standins = new Set<string>();
  /** Blocks played since the status line last looked (a frame with none says nothing), and the
   *  channels last named this playback (null: none looked at yet). */
  #standinBlocks = 0;
  #standinsSaid: string | null = null;
  /** A Motion recording in progress: the channel and its timed places. */
  #motion: { strip: string; points: PlacePoint[] } | null = null;

  #onBin(m: Extract<MixReply, { type: "binaural" }>): void {
    if (!this.graph.has(binNode(m.strip)) || this.graph.key(binNode(m.strip)) !== m.key) return; // changed since
    if (!m.l || !m.r) {
      this.#binFailed.set(m.strip, m.key);
      this.graph.binState(m.strip, m.key, "hatched");
      this.say(`The binaural render failed, so this channel keeps its stand-in pan: ${m.message ?? "no reason given"}.`, true);
      return;
    }
    // Swapping from the stand-in mid-playback would jump in level and place, so a new render
    // waits for the next start, as an aux's does.
    const got: Bounce = { key: m.key, recipe: m.recipe ?? "", iacc: m.iacc, audio: { l: m.l, r: m.r } };
    if (this.playing) this.#pendingBins.set(m.strip, got);
    else {
      this.#bins.set(m.strip, got);
      this.#binVersion++;
    }
    this.graph.binState(m.strip, m.key, "solid");
    if (this.graph.staleBins().length === 0 && !this.project.tracks.some((t) => this.graph.state(binNode(t.id)) === "progress")) this.say(this.playing ? "Binaural render ready: it is heard from the next Play; the stand-in plays until then." : "Binaural render ready: every channel plays its final render.");
    this.#changed();
  }

  /** The master chain's three bounces (game plan, P7): one render of the whole song per format,
   *  each with its key. The active format renders first, the other two after it in the
   *  background, so the format switch plays a finished bounce at once. A stale render is never
   *  heard: the sum plays without the master's modules until the new one arrives (the
   *  stand-in). The render heard at Play stays until Stop. */
  #masters = new Map<OutFormat, { readonly key: string; readonly audio: MasterAudio }>();
  #masterFailed = new Map<OutFormat, string>();
  /** Why each format's last master render failed, and the key each format needs now. */
  #masterFailWhy = new Map<OutFormat, string>();
  #masterKeyNow = new Map<OutFormat, string | null>();
  #masterAsked = new Map<OutFormat, string>();
  #masterCheck: [Project, number] | null = null;
  #masterTimer = 0;
  /** What the master strip shows for the active format: none (no module that changes the
   *  sound), hatched, progress or solid. */
  masterState: "none" | "hatched" | "progress" | "solid" = "none";
  /** The same for each of the three bounces, for the format switch's dots. */
  bounceStates: Readonly<Record<OutFormat, "none" | "hatched" | "progress" | "solid">> = { mono: "none", stereo: "none", binaural: "none" };
  #masterSaid = false;
  /** The master render each format is heard with, chosen the first time it is heard after Play
   *  (null: none fitted then) and kept until Stop, so Hold for mono or a tab plays that format's
   *  own bounce and lets go of it again. */
  #masterHeard = new Map<OutFormat, MasterAudio | null>();

  /** The active format's readouts, from its last render. */
  get masterReport(): MaximizerReport | MaxReport | null {
    return this.#masters.get(formatOf(this.project))?.audio.report ?? null;
  }
  get masterEqReport(): MasterEqReport | MeqReport | null {
    return this.#masters.get(formatOf(this.project))?.audio.eq ?? null;
  }

  #bounceKey(p: Project, f: OutFormat): string | null {
    const q = formatOf(p) === f ? p : { ...p, outFormat: f };
    return masterKey(q, this.engine.version, this.compFor(q));
  }

  #checkMaster(): void {
    if (this.#masterCheck && this.#masterCheck[0] === this.project && this.#masterCheck[1] === this.#solveVersion) return;
    this.#masterCheck = [this.project, this.#solveVersion];
    const p = this.project;
    const active = formatOf(p);
    const states = {} as Record<OutFormat, "none" | "hatched" | "progress" | "solid">;
    const todo: OutFormat[] = [];
    for (const f of [active, ...BOUNCES.filter((x) => x !== active)]) {
      const key = this.#bounceKey(p, f);
      this.#masterKeyNow.set(f, key);
      if (key === null) states[f] = "none";
      else if (this.#masters.get(f)?.key === key) states[f] = "solid";
      else {
        states[f] = this.#masterAsked.get(f) === key ? "progress" : "hatched";
        if (this.#masterFailed.get(f) !== key && this.#masterAsked.get(f) !== key) todo.push(f);
      }
    }
    this.bounceStates = states;
    this.masterState = states[active];
    if (todo.length === 0) return;
    window.clearTimeout(this.#masterTimer);
    // A pause after the last change, so a drag does not start a whole-song render per step.
    this.#masterTimer = window.setTimeout(() => {
      const q = this.project;
      if (q.tracks.some((t) => t.clips.some((c) => !this.audio.has(c.source)))) return; // its audio is still loading
      // The active format first; the worker takes the others after it.
      for (const f of [formatOf(q), ...BOUNCES.filter((x) => x !== formatOf(q))]) {
        const k = this.#bounceKey(q, f);
        if (k === null || this.#masters.get(f)?.key === k || this.#masterAsked.get(f) === k || this.#masterFailed.get(f) === k) continue;
        this.#masterAsked.set(f, k);
        const fp = formatOf(q) === f ? q : { ...q, outFormat: f };
        this.#worker.postMessage({ type: "master", id: ++this.#job, key: k, format: f, project: fp, compensation: [...this.compFor(fp)] } satisfies MixRequest);
      }
      this.#masterCheck = null;
      this.#changed();
    }, 400);
  }

  #onMaster(m: Extract<MixReply, { type: "master" }>): void {
    const f = m.format;
    if (this.#masterAsked.get(f) === m.key) this.#masterAsked.delete(f);
    const active = f === formatOf(this.project);
    if (!m.l || !m.r) {
      this.#masterFailed.set(f, m.key);
      this.#masterFailWhy.set(f, m.message ?? "no reason given");
      // One full stop; with no audio to render yet it is no refusal (nothing was asked of it).
      const why = (m.message ?? "no reason given").replace(/\.$/, "");
      if (active) this.say(`The master could not be rendered, so it plays without its modules: ${why}.`, !why.endsWith("has nothing to render"));
    } else {
      this.#masters.set(f, { key: m.key, audio: { l: m.l, r: m.r, report: m.report, eq: m.eq ?? null, start: m.start ?? 0, meqK: m.meqK ?? 1, maxK: m.maxK ?? 1, matchK: m.matchK ?? 1, matchDb: m.matchDb ?? 0 } });
      const done = BOUNCES.every((x) => this.bounceStates[x] === "none" || x === f || this.bounceStates[x] === "solid");
      // While playing, the new render crossfades in at once (see `play`).
      if (active) this.say(this.playing ? "Master render ready: playback crossfades to it." : "Master render ready.");
      else if (done) this.say("All three bounces are ready: the format switch plays each at once.");
    }
    this.#masterCheck = null;
    this.#changed();
  }

  /** The master render that matches a project in its own format, if there is one. */
  masterFor(p: Project): MasterAudio | undefined {
    const m = this.#masters.get(formatOf(p));
    if (!m) return undefined;
    if (this.#masterForMemo?.[0] !== p || this.#masterForMemo[1] !== this.#solveVersion || this.#masterForMemo[2] !== m) {
      this.#masterForMemo = [p, this.#solveVersion, m, masterKey(p, this.engine.version, this.compFor(p)) === m.key ? m.audio : undefined];
    }
    return this.#masterForMemo[3];
  }
  #masterForMemo: [Project, number, unknown, MasterAudio | undefined] | null = null;

  /** The binaural bounces that match a project's channels (the one heard), whatever its format,
   *  so the Binaural format fading in or out of a switch (a tab, Hold for mono) plays them. */
  binsFor(p: Project): Map<string, BinauralAudio> {
    if (this.#binsFor && this.#binsFor[0] === p && this.#binsFor[1] === this.#binVersion) return this.#binsFor[2];
    const out = new Map<string, BinauralAudio>();
    const q = formatOf(p) === "binaural" ? p : { ...p, outFormat: "binaural" as const };
    for (const t of q.tracks) {
      const got = this.#bins.get(t.id);
      if (got && binauralKey(q, t, this.engine.version) === got.recipe) out.set(t.id, got.audio);
    }
    this.#binsFor = [p, this.#binVersion, out];
    return out;
  }

  /** The master render a format is heard with (see #masterHeard). */
  #heardMaster(p: Project): MasterAudio | undefined {
    const f = formatOf(p);
    if (!this.#masterHeard.has(f)) this.#masterHeard.set(f, this.masterFor(p) ?? null);
    return this.#masterHeard.get(f) ?? undefined;
  }

  // ---- The Master EQ's window after the owner's Master EQ artifact (view state) ----

  /** What the window lets you hear besides the EQ: the mix before the master, or only what it
   *  changes. Never an undo step; closing the window ends it. */
  meqAudition: MeqHear | undefined = undefined;
  onMeqAudition = (mode: MeqHear | null): void => {
    const next = mode ?? undefined;
    if (next === this.meqAudition) return;
    this.meqAudition = next;
    if (next === "original") this.#sayMasterMatch();
    this.#changed();
  };

  /** Say the master compare's loudness match (version 8): "compare matched by −2.4 LU". */
  #sayMasterMatch(): void {
    const db = this.#masters.get(formatOf(this.project))?.audio.matchDb;
    if (db === undefined) return;
    const v = Math.round(db * 10) / 10;
    this.say(`Compare matched by ${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(1)} LU: the mix before the master plays at the master's loudness.`);
  }

  // ---- The Maximizer's window after the owner's Maximizer artifact (view state) ----

  /** What the window lets you hear besides the maximized mix at its full level: the mix before
   *  the master, the maximized mix matched to the loudness going into it (the artifact's Match
   *  loudness when comparing), or only what the master changes. Never an undo step; closing the
   *  window ends it. */
  maxAudition: MaxHear | undefined = undefined;
  onMaxAudition = (h: MaxHear | null): void => {
    const was = this.maxAudition;
    if (h?.mode === was?.mode && h?.match === was?.match) return;
    this.maxAudition = h ?? undefined;
    if (h?.mode === "original" && !h.match) this.#sayMasterMatch();
    this.#changed();
  };

  // ---- Master Metrics' window after the owner's Master Metrics artifact (view state) ----

  /** Each format's last reading, with the key it was made from (the master's key and the vocal
   *  feed) and the project sample its first segment begins at. Only the format heard is read. */
  #metrics = new Map<OutFormat, { readonly key: string; readonly song: MetricsSong; readonly start: number }>();
  #metricsAsked = new Map<OutFormat, string>();
  #metricsFailed = new Map<OutFormat, { readonly key: string; readonly why: string }>();
  #metricsGen = 0;
  #metricsMemo: readonly unknown[] = [];
  /** The reference track (the artifact's Reference): one at a time, its audio kept for Hear. */
  #metRef: MetRefState | null = null;
  #metHear: MetricsHear = "mix";
  #metMessage: string | null = null;
  #metVer = 0;
  #metViewMemo: { readonly key: readonly unknown[]; readonly view: MetricsView } | null = null;

  #metricsOpen(windows: readonly DeskWindow[] = this.windows): boolean {
    const mods = masterOf(this.project).modules;
    return windows.some((w) => w.strip === MASTER_ID && mods.some((m) => m.id === w.key && m.kind === "metrics"));
  }

  /** The Metrics module the format heard reads with (its vocal feed), if it is on. */
  #metricsModule(p: Project): MetricsModule | null {
    const m = masterModulesFor(p).find((x): x is MetricsModule & { formats?: never } => x.kind === "metrics");
    return m && !m.bypass ? m : null;
  }

  /** The reading the format heard needs now: the master render it reads must be current. */
  #metricsKey(p: Project): string | null {
    const met = this.#metricsModule(p);
    const f = formatOf(p);
    const mk = this.#masterKeyNow.get(f) ?? null;
    if (!met || mk === null || this.#masters.get(f)?.key !== mk) return null;
    return JSON.stringify([mk, metricsVocalOf(p, met)]);
  }

  /** While its window is open, read the format heard once its master render is current, and its
   *  reference for that format (folded for Mono). */
  #checkMetrics(): void {
    const p = this.project;
    const f = formatOf(p);
    const memo = [p, this.windows, this.#masters.get(f), this.#metricsGen, this.#solveVersion];
    if (memo.length === this.#metricsMemo.length && memo.every((x, i) => x === this.#metricsMemo[i])) return;
    this.#metricsMemo = memo;
    if (!this.#metricsOpen()) return;
    const key = this.#metricsKey(p);
    if (key !== null && this.#metrics.get(f)?.key !== key && this.#metricsAsked.get(f) !== key && this.#metricsFailed.get(f)?.key !== key) {
      this.#metricsAsked.set(f, key);
      const met = this.#metricsModule(p)!;
      this.#worker.postMessage({ type: "metrics", id: ++this.#job, key, format: f, project: p, vocal: metricsVocalOf(p, met), compensation: [...this.compFor(p)] } satisfies MixRequest);
    }
    const r = this.#metRef;
    const mono = f === "mono";
    if (r && r.audio && !r.songs.has(mono) && !r.asked.has(mono) && !r.err) {
      r.asked.add(mono);
      const channels = [r.audio.l.slice(), r.audio.r.slice()];
      this.#worker.postMessage({ type: "metricsref", id: ++this.#job, ref: r.id, rate: r.rate, channels, mono } satisfies MixRequest, channels.map((c) => c.buffer));
    }
  }

  #onMetrics(m: Extract<MixReply, { type: "metrics" }>): void {
    if (this.#metricsAsked.get(m.format) === m.key) this.#metricsAsked.delete(m.format);
    if (m.song) {
      this.#metrics.set(m.format, { key: m.key, song: m.song, start: m.start });
      this.#metricsFailed.delete(m.format);
    } else {
      this.#metricsFailed.set(m.format, { key: m.key, why: m.message ?? "no reason given" });
      if (m.format === formatOf(this.project)) this.say(`Master Metrics could not read the master: ${m.message ?? "no reason given"}.`, true);
    }
    this.#metricsGen++;
    this.#changed();
  }

  #onMetricsRef(m: Extract<MixReply, { type: "metricsref" }>): void {
    const r = this.#metRef;
    if (!r || r.id !== m.ref) return;
    r.asked.delete(m.mono);
    if (m.song) r.songs.set(m.mono, m.song);
    else if (!r.err) {
      r.err = m.message ?? "it could not be read";
      this.#metMessage = `Could not read ${r.label}: ${r.err}`;
      this.#metHear = "mix";
    }
    this.#metVer++;
    this.#changed();
  }

  /** What Master Metrics' window shows besides its module. */
  get metricsView(): MetricsView {
    if (!this.#meqFilesRead) this.#meqFilesRead = this.#readReferences();
    const p = this.project;
    const f = formatOf(p);
    const got = this.#metrics.get(f) ?? null;
    const key = this.#metricsKey(p);
    const failedKey = this.#masterFailed.get(f);
    const failed = failedKey !== undefined && failedKey === this.#masterKeyNow.get(f) ? (this.#masterFailWhy.get(f) ?? null) : key !== null && this.#metricsFailed.get(f)?.key === key ? this.#metricsFailed.get(f)!.why : null;
    const audio = this.#masters.get(f)?.audio ?? null;
    const r = this.#metRef;
    const refSong = r?.songs.get(f === "mono") ?? null;
    const memoKey = [this.#metVer, this.#meqVer, f, got, key, failed, audio, refSong, r?.err, this.masterState, this.#metricsAsked.get(f)];
    const had = this.#metViewMemo;
    if (had && had.key.length === memoKey.length && had.key.every((x, i) => x === memoKey[i])) return had.view;
    const fresh = !!got && key !== null && got.key === key;
    const view: MetricsView = {
      song: got?.song ?? null,
      fresh,
      start: got?.start ?? 0,
      busy: !fresh && failed === null && this.#metricsModule(p) !== null,
      failed,
      audio: audio && got ? { l: audio.l.subarray(got.start), r: audio.r.subarray(got.start) } : null,
      files: this.#meqFiles.map((x) => ({ name: x.name, fingerprint: x.fingerprint })),
      ref: r ? { id: r.id, label: r.label, song: refSong, busy: !refSong && !r.err, err: r.err, note: r.note } : null,
      hear: this.#metHear,
      refGainDb: got && refSong ? this.#refGain(got.song, refSong) : null,
      message: this.#metMessage,
    };
    this.#metViewMemo = { key: memoKey, view };
    return view;
  }

  /** Pick a reference track from the Library's References folder, or none. */
  onMetricsRef = (a: MetricsRefAction): void => {
    this.#metMessage = null;
    if (a.k === "clear") {
      this.#metRef = null;
      this.#metHear = "mix";
    } else if (this.#metRef?.id !== a.fingerprint) void this.#loadMetRef(a.name, a.fingerprint);
    this.#metVer++;
    this.#changed();
  };

  /** Hear the mix or the reference in its place (X; hold B). It waits until the
   *  reference and the mix are read, as it is level-matched by them. */
  onMetricsHear = (h: MetricsHear): void => {
    if (h === this.#metHear) return;
    if (h === "ref" && this.metricsView.refGainDb === null) {
      // With no reference loaded there is nothing to switch to, and nothing to complain about
      // (owner's notes, 2026-12-21).
      if (this.#metRef) this.say("The reference plays level-matched to the mix, so it waits until both are read.");
      return;
    }
    this.#metHear = h;
    this.#metVer++;
    this.#changed();
  };

  /** Read a reference track at the project's rate (its first 5 minutes), keep its audio for Hear
   *  and have the mix worker read it as the mix is read. */
  async #loadMetRef(name: string, fingerprint: string, path = `References/${name}`): Promise<void> {
    const label = (name.split("/").pop() ?? name).replace(/\.[^.]+$/, "").slice(0, 28) || "Reference";
    const rate = this.project.rate;
    const r: MetRefState = { id: fingerprint, label, rate, audio: null, songs: new Map(), asked: new Set(), err: "", note: "" };
    this.#metRef = r;
    this.#metHear = "mix";
    this.#metVer++;
    this.#changed();
    let dec: Awaited<ReturnType<Workspace["decode"]>>;
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      dec = await w.decode(path, rate);
    } catch (err) {
      dec = { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    if (this.#metRef !== r) return; // another was picked meanwhile
    const fail = (why: string): void => {
      r.err = why;
      this.#metMessage = `Could not read ${label}: ${why}`;
      this.#metVer++;
      this.#changed();
    };
    if (!dec.ok) return fail(dec.reason.replace("the Audio Library", "the Library's References folder"));
    const ch = dec.audio.channels;
    const n = Math.min(ch[0]!.length, Math.round(MEQ_REF_MAX_S * rate));
    if (n < rate) return fail("That track is too short to read (it needs at least a second).");
    r.note = ch[0]!.length > n ? "first 5 min" : "";
    const l = ch[0]!.slice(0, n);
    r.audio = { l, r: ch[1] ? ch[1].slice(0, n) : l };
    this.#metricsGen++;
    this.#metVer++;
    this.#changed();
  }

  /** What Hear Reference plays now (null: the mix): the reference from the song's start, at its
   *  level-matched gain from the readings the window shows (the project's format), folded when
   *  the mix heard is folded (the Mono format or Hold for mono). A reference read at another rate
   *  is never played. */
  #refPlay(heard: Project): RefPlay | null {
    if (this.refHeld) return this.#refHoldPlay(heard);
    if (this.#metHear !== "ref" || !this.#metricsOpen()) return null;
    const r = this.#metRef;
    if (!r?.audio || r.rate !== heard.rate) return null;
    const f = formatOf(this.project);
    const got = this.#metrics.get(f);
    const song = r.songs.get(f === "mono");
    if (!got || !song) return null;
    return { l: r.audio.l, r: r.audio.r, start: got.start, gainDb: this.#refGain(got.song, song), mono: formatOf(heard) === "mono" };
  }

  // ---- The reference player (version 8, owner's list) ----
  // One reference at a time, the same one Master Metrics reads. Holding E plays it in the mix's
  // place, from the song's start, matched to the mix's integrated loudness and never through the
  // master chain. The match is measured in the mix worker; the last one is kept while the next is
  // made, so a hold after an edit is never silent.

  /** E is down: the monitor plays the reference (view state, never a step). */
  refHeld = false;

  /** Bypass a whole chain (owner's list for version 8): while B is held outside a module window,
   *  every module on the selected strip is bypassed; with ⇧, every module on every strip and the
   *  master, and the auxes' returns are left out, so the dry mix is one key away. Heard only:
   *  nothing in the project changes and no step is recorded. */
  chainHold: { readonly strips: readonly string[] | "all"; readonly name: string } | null = null;
  setChainHold = (on: boolean, all = false): void => {
    if (!on) {
      if (!this.chainHold) return;
      this.chainHold = null;
      this.say("The chain plays again.");
      return this.#changed();
    }
    if (this.chainHold) return;
    if (all) this.chainHold = { strips: "all", name: "every strip" };
    else {
      const id = this.deskSelected;
      const strip = id && id !== MASTER_ID ? allStrips(this.project).find((x) => x.id === id) : null;
      const ids = this.deskLinked.size > 1 ? [...this.deskLinked] : strip ? [strip.id] : [];
      if (ids.length === 0) return this.say(id === MASTER_ID ? "Hold B on a channel, group or aux strip; ⇧B bypasses every strip and the master." : "Select a strip on the Desk first, then hold B to hear it without its modules; ⇧B bypasses every strip.", true);
      const names = ids.map((x) => allStrips(this.project).find((t) => t.id === x)?.name ?? "").filter(Boolean);
      this.chainHold = { strips: ids, name: names.join(", ") };
    }
    this.say(`Hearing ${this.chainHold.name} without ${this.chainHold.strips === "all" ? "any modules or aux returns" : "its modules"} while B is held.`);
    this.#changed();
  };
  #mixLoud: { readonly key: string; readonly ref: string; readonly mix: number | null; readonly refLufs: number | null; readonly refPeak: number } | null = null;
  #mixLoudAsked: string | null = null;
  #mixLoudMemo: { readonly p: Project; readonly key: string } | null = null;

  #mixLoudKey(p: Project): string {
    if (this.#mixLoudMemo?.p === p) return this.#mixLoudMemo.key;
    const { version: _v, nextId: _n, ho: _h, ...rest } = p;
    const key = JSON.stringify([this.engine.version, rest, this.#metRef?.id ?? ""]);
    this.#mixLoudMemo = { p, key };
    return key;
  }

  /** Hold V: hear the reference, when there is one; measured first when needed. */
  setRefHeld = (on: boolean): void => {
    if (on === this.refHeld) return;
    if (on) {
      const r = this.#metRef;
      // Without a reference V does nothing, and says nothing (owner's notes, 2026-12-21).
      if (!r) return;
      if (r.err) return this.say(`The reference could not be read: ${r.err}`, true);
      if (!r.audio) return this.say("The reference is still being read.");
      this.#askMixLoud();
      if (this.#refHoldGain() === null) this.say("Measuring the mix's loudness to match the reference…");
    }
    this.refHeld = on;
    this.#changed();
  };

  #askMixLoud(): void {
    const r = this.#metRef;
    if (!r?.audio) return;
    const p = this.project;
    const key = this.#mixLoudKey(p);
    if (this.#mixLoud?.key === key || this.#mixLoudAsked === key) return;
    this.#mixLoudAsked = key;
    const channels = [r.audio.l.slice(), r.audio.r.slice()];
    this.#worker.postMessage({ type: "mixloud", id: ++this.#job, key, project: p, ref: r.id, channels } satisfies MixRequest, channels.map((c) => c.buffer));
  }

  #onMixLoud(m: Extract<MixReply, { type: "mixloud" }>): void {
    if (this.#mixLoudAsked === m.key) this.#mixLoudAsked = null;
    if (m.mix === null || m.refLufs === null) {
      if (this.refHeld) this.say(`The reference cannot be matched: ${m.message ?? (m.refLufs === null ? "the reference is silent" : "the mix is silent")}. Nothing changed.`, true);
      return;
    }
    this.#mixLoud = { key: m.key, ref: m.ref, mix: m.mix, refLufs: m.refLufs, refPeak: m.refPeak };
    const db = this.#refHoldGain() ?? 0;
    if (this.refHeld) this.say(`Reference: ${this.#metRef?.label ?? ""}, matched to the mix by ${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)} dB.`);
    this.#changed();
  }

  /** The reference's gain to the mix's loudness, held under 0.97 at its largest sample; null
   *  before a match for this reference. */
  #refHoldGain(): number | null {
    const m = this.#mixLoud;
    const r = this.#metRef;
    if (!m || !r || m.ref !== r.id || m.mix === null || m.refLufs === null) return null;
    const room = m.refPeak > 0 ? 20 * Math.log10(0.97 / m.refPeak) : 24;
    return Math.round(Math.min(m.mix - m.refLufs, room) * 10) / 10;
  }

  #refHoldPlay(heard: Project): RefPlay | null {
    const r = this.#metRef;
    const db = this.#refHoldGain();
    if (!r?.audio || r.rate !== heard.rate || db === null) return null;
    return { l: r.audio.l, r: r.audio.r, start: projectStart(this.project), gainDb: db, mono: formatOf(heard) === "mono" };
  }

  /** The top bar's Reference: its name, the match and the References folder's tracks. */
  get reference(): { readonly label: string | null; readonly busy: boolean; readonly err: string; readonly gainDb: number | null; readonly files: readonly { readonly name: string; readonly fingerprint: string }[] } {
    if (!this.#meqFilesRead) this.#meqFilesRead = this.#readReferences();
    const r = this.#metRef;
    return { label: r?.label ?? null, busy: !!r && !r.audio && !r.err, err: r?.err ?? "", gainDb: this.#refHoldGain(), files: this.#meqFiles.map((x) => ({ name: x.name, fingerprint: x.fingerprint })) };
  }

  /** Pick a reference from the References folder, or none. */
  pickReference = (name: string | null, fingerprint = ""): void => {
    this.onMetricsRef(name === null ? { k: "clear" } : { k: "pick", name, fingerprint });
    if (name !== null) this.say(`Reference: ${(name.split("/").pop() ?? name).replace(/\.[^.]+$/, "")}. Hold V to hear it in place of the mix.`);
  };

  /** Choose a file for the reference: copied into the References folder (or the same audio
   *  already in the Library reused), said so, and picked. */
  chooseReferenceFile = async (file: File): Promise<void> => {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const got = await w.import(file, "References");
      if (!got.ok) return this.say(got.reason, true);
      this.say(got.reused ? `${got.file.name} is already in the Library: it is the reference now. Hold V to hear it.` : `Copied ${file.name} into the Library's References folder: it is the reference now. Hold V to hear it.`);
      await this.#readReferences();
      this.#metMessage = null;
      void this.#loadMetRef(got.file.name.replace(/^References\//, ""), got.file.fingerprint, got.file.name);
      this.#metVer++;
      this.#changed();
    } catch (err) {
      this.say(`The file could not be copied into the References folder: ${err instanceof Error ? err.message : String(err)}. Nothing was written.`, true);
    }
  };

  /** The reference's level-matched gain for a pair of readings, kept while they stay (playback
   *  asks every block). */
  #refGainMemo: { readonly mix: MetricsSong; readonly ref: MetricsSong; readonly db: number } | null = null;
  #refGain(mix: MetricsSong, ref: MetricsSong): number {
    const m = this.#refGainMemo;
    if (m && m.mix === mix && m.ref === ref) return m.db;
    const db = metRefGainDb(mix, ref);
    this.#refGainMemo = { mix, ref, db };
    return db;
  }

  /** The gain a master render added after its EQ (Match loudness and Output), which What changed
   *  takes back out so that it plays the artifact's difference (its render before them, less the
   *  original); 1 when the Master Compressor or the Maximizer was in that render's chain, as the
   *  difference is then the whole master's. Read from the render heard, not from the project, so
   *  an edit waiting for its render never changes it early. */
  #meqGain(audio: MasterAudio): number {
    return audio.meqK ?? 1;
  }


  /** The reference spectra (the artifact's REFS): the genre average, and up to three tracks from
   *  the Library's References folder, each read for every bounce in the mix worker. */
  #meqGenre: MeqGenre = "pop";
  #meqGenreOn = true;
  #meqRefs: MeqRefState[] = [];
  #meqMessage: string | null = null;
  #meqFiles: readonly LibraryFile[] = [];
  #meqFilesRead: Promise<void> | null = null;
  #meqVer = 0;
  #binColour: { readonly rate: number; readonly col: Float32Array | null } | null = null;
  #meqViewMemo: { readonly key: readonly unknown[]; readonly view: MeqView } | null = null;

  /** What the Master EQ's window shows besides its module and report. */
  get meqView(): MeqView {
    if (!this.#meqFilesRead) this.#meqFilesRead = this.#readReferences();
    const f = formatOf(this.project);
    const m = this.#masters.get(f);
    const failedKey = this.#masterFailed.get(f);
    const failed = failedKey !== undefined && failedKey === this.#masterKeyNow.get(f) ? (this.#masterFailWhy.get(f) ?? null) : null;
    const binColour = this.#binColourFor(this.project.rate);
    const key = [this.#meqVer, f, m, failed, binColour];
    const had = this.#meqViewMemo;
    if (had && had.key.length === key.length && had.key.every((x, i) => x === key[i])) return had.view;
    const refs: MeqRefView[] = [
      { id: "genre", kind: "genre", label: "Genre average", on: this.#meqGenreOn, slot: 0, busy: false, err: "", note: "", cloud: null },
      ...this.#meqRefs.map((r): MeqRefView => ({ id: r.id, kind: "file", label: r.label, on: r.on, slot: r.slot, busy: r.busy > 0, err: r.err, note: r.note, cloud: r.clouds.get(f) ?? null })),
    ];
    const view: MeqView = {
      refs,
      files: this.#meqFiles.map((x) => ({ name: x.name, fingerprint: x.fingerprint })),
      genre: this.#meqGenre,
      binColour,
      span: m ? { start: m.audio.start ?? 0, end: m.audio.l.length } : null,
      failed,
      message: this.#meqMessage,
    };
    this.#meqViewMemo = { key, view };
    return view;
  }

  /** The head's colour at each analysis band for the Binaural genre average (the artifact's
   *  `binColour`): the mean of two speakers' at ±30°, as PAN+ renders them. */
  #binColourFor(rate: number): Float32Array | null {
    if (this.#binColour?.rate === rate) return this.#binColour.col;
    let col: Float32Array | null = null;
    try {
      const a = this.engine.binauralMeta(rate, BINAURAL_DEFAULTS, { az: -30, el: 0, dist: 1.2 }).col;
      const b = this.engine.binauralMeta(rate, BINAURAL_DEFAULTS, { az: 30, el: 0, dist: 1.2 }).col;
      col = meqBinColour(a, b);
    } catch {
      col = null;
    }
    this.#binColour = { rate, col };
    return col;
  }

  onMeqRef = (a: MeqRefAction): void => {
    this.#meqMessage = null;
    if (a.k === "toggle") {
      if (a.id === "genre") this.#meqGenreOn = !this.#meqGenreOn;
      else {
        const r = this.#meqRefs.find((x) => x.id === a.id);
        if (r) r.on = !r.on;
      }
    } else if (a.k === "genre") this.#meqGenre = a.genre;
    else if (a.k === "remove") this.#meqRefs = this.#meqRefs.filter((x) => x.id !== a.id);
    else if (a.k === "import") void this.#importReference(a.file);
    else void this.#addReference(a.name, a.fingerprint);
    this.#meqVer++;
    this.#changed();
  };

  /** "+ Add a track" → Choose a file… (version 8): copy the file into the Library's References
   *  folder (the same audio already in the Library is reused, never copied twice), say so, and
   *  add it. A file that is not audio is refused in words and nothing is written. */
  async #importReference(file: File): Promise<void> {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const got = await w.import(file, "References");
      if (!got.ok) {
        this.#meqMessage = got.reason;
        this.say(got.reason, true);
        this.#meqVer++;
        this.#changed();
        return;
      }
      this.say(got.reused ? `${got.file.name} is already in the Library: shown as a reference.` : `Copied ${file.name} into the Library's References folder and shown as a reference.`);
      await this.#readReferences();
      const inRefs = got.file.name.startsWith("References/");
      await this.#addReference(inRefs ? got.file.name.slice("References/".length) : got.file.name, got.file.fingerprint, got.file.name);
    } catch (err) {
      const why = `The file could not be copied into the References folder: ${err instanceof Error ? err.message : String(err)}. Nothing was written.`;
      this.#meqMessage = why;
      this.say(why, true);
      this.#meqVer++;
      this.#changed();
    }
  }

  /** List the Library's References folder for the window's "+ Add a track". */
  async #readReferences(): Promise<void> {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      this.#meqFiles = await w.references();
    } catch {
      this.#meqFiles = [];
    }
    this.#meqVer++;
    this.#changed();
  }

  /** Read a reference track from the Library's References folder at the project's rate (its first
   *  5 minutes) and have the mix worker analyse it for each bounce, the format heard first. A
   *  track that cannot be read says why on its chip and in the window's status, and is hidden. */
  async #addReference(name: string, fingerprint: string, path = `References/${name}`): Promise<void> {
    if (this.#meqRefs.some((r) => r.id === fingerprint)) return;
    if (this.#meqRefs.length >= 3) {
      this.#meqMessage = "Three tracks at most. Remove one first.";
      this.say("The Master EQ shows three reference tracks at most. Remove one first.", true);
      this.#meqVer++;
      this.#changed();
      return;
    }
    const used = new Set(this.#meqRefs.map((x) => x.slot));
    let slot = 1;
    while (used.has(slot)) slot++;
    const label = (name.split("/").pop() ?? name).replace(/\.[^.]+$/, "").slice(0, 28) || `Your track ${slot}`;
    const r: MeqRefState = { id: fingerprint, name, path, label, on: true, slot, busy: 1, err: "", note: "", clouds: new Map() };
    this.#meqRefs = [...this.#meqRefs, r];
    this.#meqVer++;
    this.#changed();
    const rate = this.project.rate;
    let dec: Awaited<ReturnType<Workspace["decode"]>>;
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      dec = await w.decode(path, rate);
    } catch (err) {
      dec = { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    if (!this.#meqRefs.includes(r)) return; // removed meanwhile
    const fail = (why: string): void => {
      r.err = why;
      r.on = false;
      r.busy = 0;
      this.#meqMessage = `Could not read ${label}: ${why}`;
      this.#meqVer++;
      this.#changed();
    };
    if (!dec.ok) return fail(dec.reason.replace("the Audio Library", "the Library's References folder"));
    const ch = dec.audio.channels;
    const n = Math.min(ch[0]!.length, Math.round(MEQ_REF_MAX_S * rate));
    if (n < meqRefMin(rate)) return fail("That track is too short to analyse (needs at least a second).");
    r.note = ch[0]!.length > n ? "first 5 min" : "";
    const channels = ch.slice(0, 2).map((c) => c.slice(0, n));
    r.busy = 3;
    this.#worker.postMessage({ type: "meqref", id: ++this.#job, ref: r.id, rate, channels, first: formatOf(this.project) } satisfies MixRequest, channels.map((c) => c.buffer));
    this.#meqVer++;
    this.#changed();
  }

  #onMeqRef(m: Extract<MixReply, { type: "meqref" }>): void {
    const r = this.#meqRefs.find((x) => x.id === m.ref);
    if (!r) return;
    r.busy = Math.max(0, r.busy - 1);
    if (m.analysis) r.clouds.set(m.format, m.analysis);
    else if (!r.err) r.err = m.message ?? "it could not be analysed";
    this.#meqVer++;
    this.#changed();
  }

  /** What the Pan+ window shows. */
  panView = (stripId: string): PanView | null => {
    const p = this.#preview ?? this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    if (!t) return null;
    const rec = this.#motion?.strip === stripId ? this.#motion.points : null;
    const o = this.#panOverview;
    return {
      format: formatOf(this.project),
      state: this.graph.has(binNode(stripId)) ? this.graph.state(binNode(stripId)) : null,
      path: pathOf(t, this.project),
      recording: rec,
      playing: this.playing,
      playhead: this.view.playhead,
      hold: this.#panHold,
      overview: o?.overview ?? null,
      fresh: !!o && o.key === panOverviewKey(this.project, this.engine.version),
      rate: this.project.rate,
      binState: (id: string) => (this.graph.has(binNode(id)) ? this.graph.state(binNode(id)) : null),
      meta: this.#panMeta(p, t),
      metaFreqs: this.#metaFreqs ??= this.engine.binauralMetaFreqs(),
      scope: this.#panScope(p, t),
      iacc: this.#panIacc(p, t),
      keep: this.#keepOf(t.id),
    };
  };

  /** Keep level's lift on a channel's fold as last measured: the format's, else the Mono
   *  bounce's (what Hold for mono plays). */
  #keepOf(id: string): number {
    const mono = formatsKey({ ...this.project, outFormat: "mono" }, this.engine.version);
    return this.#formats.keep.get(id) ?? (mono ? this.#formatsByKey.get(mono)?.keep.get(id) : undefined) ?? 1;
  }

  /** The ear curves for a channel's place and settings (the artifact's shapeMeta), kept for the
   *  last few. */
  #metaFreqs: readonly number[] | null = null;
  #metaCache = new Map<string, BinauralMeta>();
  #panMeta(p: Project, t: Track): BinauralMeta | null {
    const params = binauralParams(p, t);
    const place = placeOf(t);
    const key = JSON.stringify([params, place.az, place.el, place.dist, p.rate]);
    let got = this.#metaCache.get(key);
    if (!got) {
      try {
        got = this.engine.binauralMeta(p.rate, params, place);
      } catch {
        return null;
      }
      this.#metaCache.set(key, got);
      while (this.#metaCache.size > 16) this.#metaCache.delete(this.#metaCache.keys().next().value!);
    }
    return got;
  }

  /** The goniometer: a channel's Stereo panner's output over the 16.7 ms around the playhead
   *  (its clips as they play, before its modules, as the artifact draws its source). */
  #scopeLast: { readonly p: Project; readonly id: string; readonly from: number; readonly scope: { readonly l: Float32Array; readonly r: Float32Array } } | null = null;
  #panScope(p: Project, t: Track): { readonly l: Float32Array; readonly r: Float32Array } | null {
    if (t.clips.some((c) => !this.audio.has(c.source))) return null;
    // The artifact's 800 samples at 48 kHz (16.7 ms), at the project's rate.
    const n = Math.round((SCOPE_MS * p.rate) / 1000);
    const from = Math.max(0, this.view.playhead - Math.floor(n / 2));
    // The same project, channel and playhead give the same picture: the window redraws it only
    // when one of them changed.
    const last = this.#scopeLast;
    if (last && last.p === p && last.id === t.id && last.from === from) return last.scope;
    const tr = renderTrack(this.engine, p, t, this.audio, from, n);
    const l = this.engine.alloc(n);
    const r = this.engine.alloc(n);
    try {
      addPanned(this.engine, p, t, l, r, tr.l, tr.r, 1, tr.stereo, from, "stereo");
      const scope = { l: this.engine.read(l), r: this.engine.read(r) };
      this.#scopeLast = { p, id: t.id, from, scope };
      return scope;
    } finally {
      freeTrack(this.engine, tr);
      this.engine.free(l);
      this.engine.free(r);
    }
  }

  /** A channel's binaural render's ear correlation (the artifact's), measured by the worker once
   *  per render; none while the render heard is not the channel's current recipe. */
  #panIacc(p: Project, t: Track): number | null {
    const got = this.#bins.get(t.id);
    return got && binauralKey(p, t, this.engine.version) === got.recipe ? got.iacc : null;
  }

  /** Motion (p. 72): while playing, the puck's place is written at the playhead; letting go keeps
   *  the take as a pass on the position lane, gliding back to the existing path over half a second. */
  onMotion = (stripId: string, place: Place | null): void => {
    if (place) {
      if (!this.playing) return;
      if (this.#motion && this.#motion.strip !== stripId) this.#endMotion();
      this.#motion ??= { strip: stripId, points: [] };
      this.#motion.points.push({ ...place, at: samples(this.view.playhead) });
      this.#changed();
      return;
    }
    this.#endMotion();
  };

  #endMotion(): void {
    const m = this.#motion;
    this.#motion = null;
    this.#preview = null;
    if (!m || m.points.length === 0) return this.#changed();
    const t = this.project.tracks.find((x) => x.id === m.strip);
    if (!t) return this.say("The Motion take was not kept: its channel is no longer in the project.", true);
    const glide = Math.round(MOTION_GLIDE_MS * this.project.rate / 1000);
    this.edit(`Motion · Pan+ · ${t.name}`, (p) => keepMotion(p, m.strip, mergeMotion(pathOf(t, this.project), m.points, glide)));
  }

  /** Send compensation solves per channel (pp. 69–71). While a solve is out of date the last one
   *  stays applied, frozen, and shows as out of date (p. 71, "No silent changes"). */
  #solves = new Map<string, { readonly key: string; readonly solve: SendSolve }>();
  #solveFailed = new Map<string, string>();
  #compFor: [Project, number, Map<string, SendSolution>] | null = null;
  #solveVersion = 0;

  /** Auto-gain's whole-song measure (owner's notes, 2026-12-10): each auto-gained module's one
   *  gain, with the setting it was measured for. Kept while the next measure runs: a module
   *  whose setting has changed since runs its stand-in until then. */
  #autoGains: ReadonlyMap<string, AutoGainValue> = new Map();
  #autoGainAsked: string | null = null;

  /** PAN+'s whole-song measure for the format (Keep level, Match loudness): the one playback
   *  follows (the current project's, or the last heard while the next is measured), the last few
   *  by the key they were measured for (so a format round trip finds its values again), and the
   *  key last asked for. */
  #formats: FormatGains = NO_FORMAT_GAINS;
  #formatsByKey = new Map<string, FormatGains>();
  #formatsAsked: string | null = null;

  #onFormats(m: Extract<MixReply, { type: "formats" }>): void {
    if (!m.values) {
      // Said once: the same project is not measured again until it changes.
      if (m.key === this.#formatsAsked) this.say(`PAN+'s Keep level and Match loudness could not be measured: ${m.message ?? "no reason given"}.`, true);
      return;
    }
    const g = formatGains(m.values);
    this.#formatsByKey.delete(m.key);
    this.#formatsByKey.set(m.key, g);
    while (this.#formatsByKey.size > FORMATS_KEPT) this.#formatsByKey.delete(this.#formatsByKey.keys().next().value!);
    // A measure of a project that has since changed is kept for a return to it, not played.
    if (m.key !== formatsKey(this.project, this.engine.version)) return;
    this.#formats = g;
    this.#changed();
  }

  /** PAN+'s measure as the page uses it now (the window's readouts). */
  get formatGains(): FormatGains {
    return this.#formats;
  }

  /** PAN+'s window's figures for the whole mix (its timeline, bridge and readouts), the project
   *  they were measured for, the key last asked for and, by key asked, which format measures the
   *  reply also brings (the format's own and the Mono bounce's, for Hold for mono). */
  #panOverview: { readonly key: string; readonly overview: PanOverview } | null = null;
  #panAsked: string | null = null;
  #panKeys = new Map<string, { readonly format: string | null; readonly mono: string | null }>();
  /** Hold for mono is held: the Mono bounce plays, whatever the format (view state). */
  #panHold = false;
  #heldFor: readonly [Project, Project] | null = null;

  #onPanPlus(m: Extract<MixReply, { type: "panplus" }>): void {
    const keys = this.#panKeys.get(m.key);
    if (!m.gains || !m.mono) {
      if (m.key === this.#panAsked) this.say(`PAN+'s figures could not be measured: ${m.message ?? "no reason given"}.`, true);
      return;
    }
    const keepFormats = (k: string | null | undefined, g: FormatGains) => {
      if (!k) return;
      this.#formatsByKey.delete(k);
      this.#formatsByKey.set(k, g);
      while (this.#formatsByKey.size > FORMATS_KEPT) this.#formatsByKey.delete(this.#formatsByKey.keys().next().value!);
    };
    keepFormats(keys?.format, formatGains(m.gains));
    keepFormats(keys?.mono, formatGains(m.mono));
    if (m.overview) this.#panOverview = { key: m.key, overview: panOverviewOf(m.overview) };
    this.#followFormats();
    this.#changed();
  }

  /** Hold for mono (the artifact's M): while held the Mono bounce plays at its own Match gain. */
  panHold = (on: boolean): void => {
    if (this.#panHold === on) return;
    this.#panHold = on;
    this.#changed();
  };

  /** The format gains playback uses: Hold for mono's while held. One object for as long as
   *  nothing it depends on changes (it is asked for every block, and a new object would restart
   *  the chains' glide each time). */
  #playGains(): FormatGains {
    if (!this.#panHold || formatOf(this.project) === "mono") return this.#formats;
    const memo = this.#playMemo;
    if (memo && memo.project === this.project && memo.formats === this.#formats && memo.kept === this.#formatsByKey.size && memo.known === (memo.key !== null && this.#formatsByKey.has(memo.key))) return memo.gains;
    const key = formatsKey({ ...this.project, outFormat: "mono" }, this.engine.version);
    const known = key !== null && this.#formatsByKey.has(key);
    const gains = key === null ? { ...NO_FORMAT_GAINS, format: "mono" as const } : (this.#formatsByKey.get(key) ?? { ...NO_FORMAT_GAINS, keep: this.#formats.keep, format: "mono" as const });
    // A same-valued object again keeps the one already heard, so nothing glides for nothing.
    const same = memo && memo.gains.format === gains.format && memo.gains.matchDb === gains.matchDb && sameKeep(memo.gains.keep, gains.keep);
    this.#playMemo = { project: this.project, formats: this.#formats, kept: this.#formatsByKey.size, key, known, gains: same ? memo.gains : gains };
    return this.#playMemo.gains;
  }
  #playMemo: { readonly project: Project; readonly formats: FormatGains; readonly kept: number; readonly key: string | null; readonly known: boolean; readonly gains: FormatGains } | null = null;

  /** Whether a PAN+ window is open: its figures are measured while it is. */
  get #panOpen(): boolean {
    return this.windows.some((w) => w.key === "pan");
  }

  /** The key to ask PAN+'s figures for, or null when they are up to date or not wanted. */
  #panWanted(): string | null {
    if (!this.#panOpen) return null;
    const key = panOverviewKey(this.project, this.engine.version);
    return key === this.#panAsked || key === this.#panOverview?.key ? null : key;
  }

  /** Follow PAN+'s measure for the project as it now is: none when nothing needs measuring, a
   *  kept one at once. Returns the key to ask the worker for, or null when nothing is to ask. */
  #followFormats(): string | null {
    const key = formatsKey(this.project, this.engine.version);
    if (key === null) {
      this.#formats = NO_FORMAT_GAINS;
      this.#formatsAsked = null;
      return null;
    }
    const known = this.#formatsByKey.get(key);
    if (known) {
      this.#formats = known;
      return null;
    }
    return key === this.#formatsAsked ? null : key;
  }

  #onAutoGain(m: Extract<MixReply, { type: "autogain" }>): void {
    if (!m.values) {
      this.#autoGainAsked = null;
      this.say(`Auto-gain could not be measured: ${m.message ?? "no reason given"}.`, true);
      return;
    }
    this.#autoGains = new Map(m.values);
    this.#changed();
  }

  #onSendComp(m: Extract<MixReply, { type: "sendcomp" }>): void {
    if (!this.graph.has(scNode(m.strip)) || this.graph.key(scNode(m.strip)) !== m.key) return; // changed since
    if (!m.solve) {
      this.#solveFailed.set(m.strip, m.key);
      this.graph.scState(m.strip, m.key, "hatched");
      this.say(`The send compensation could not be solved: ${m.message ?? "no reason given"}.`, true);
      return;
    }
    this.#solves.set(m.strip, { key: m.key, solve: m.solve });
    this.#solveVersion++;
    this.graph.scState(m.strip, m.key, "solid");
    this.#changed();
  }

  /** The compensation the mix applies: a locked one as kept, else the last solve (frozen while
   *  out of date); none when off. */
  compFor(p: Project): Map<string, SendSolution> {
    if (this.#compFor && this.#compFor[0] === p && this.#compFor[1] === this.#solveVersion) return this.#compFor[2];
    const out = new Map<string, SendSolution>();
    for (const t of p.tracks) {
      const c = sendCompOf(t);
      if (c.mode === "off" || t.sends.length === 0) continue;
      const got = c.locked ?? this.#solves.get(t.id)?.solve;
      if (got) out.set(t.id, got);
    }
    this.#compFor = [p, this.#solveVersion, out];
    return out;
  }

  /** What the Send window's compensation card shows. */
  sendCompView = (stripId: string): SendCompView | null => {
    const t = this.project.tracks.find((x) => x.id === stripId);
    if (!t) return null;
    const c = sendCompOf(t);
    const solve = c.locked ?? this.#solves.get(stripId)?.solve ?? null;
    const state = c.locked ? "solid" : this.graph.has(scNode(stripId)) ? this.graph.state(scNode(stripId)) : null;
    // The readout names the layer's deepest move ("−2.6 dB @ 260 Hz").
    let peak: { db: number; hz: number } | null = null;
    if (solve) {
      for (let k = -16; k <= 13; k++) {
        const hz = 1000 * 2 ** (k / 3);
        const db = this.engine.sendCompLayerDb(solve.gainsDb, hz, this.project.rate);
        if (!peak || Math.abs(db) > Math.abs(peak.db)) peak = { db, hz };
      }
    }
    return { mode: c.mode, strength: c.strength, locked: c.locked !== null, solve, state, peak };
  };

  /** Smart-rider's events per strip, with the key they were found with. A stale analysis is
   *  never heard: until the new one arrives the channel plays unridden. */
  #rideEvents = new Map<string, { readonly key: string; readonly events: readonly RideEvent[]; readonly level: RideAnalysis["level"] }>();
  #rideFailed = new Map<string, string>();
  #ridesFor: [Project, number, Map<string, RideLanePoint[]>] | null = null;
  #rideVersion = 0;
  /** Each strip's ride, worked out again only when its module or what it found changes: with the
   *  Leveler it has a point every millisecond. The last two per strip are kept, so the window and
   *  the mix (which may hear a draft) never push each other out. */
  #riderCurve = new Map<string, { readonly m: RiderModule; readonly found: RideAnalysis; readonly rate: number; readonly curve: RideLanePoint[] }[]>();

  #curveOf(stripId: string, m: RiderModule, found: RideAnalysis, rate: number): RideLanePoint[] {
    const memo = this.#riderCurve.get(stripId) ?? [];
    const hit = memo.find((x) => x.m === m && x.found === found && x.rate === rate);
    if (hit) return hit.curve;
    const curve = rideCurve(m, found.events, rate, found.level ? { gain: found.level.gain, rate } : null);
    this.#riderCurve.set(stripId, [{ m, found, rate, curve }, ...memo].slice(0, 2));
    return curve;
  }

  // ---- The owner's Smart-Rider (docs/spec/modules/smart-rider.md; its description, 2026-12-23) ----

  /** What the engine last made of each strip's Smart-Rider, by strip: the last one plays on and
   *  stays in the window while the next is made. Null: the channel has nothing to read. */
  #smartRuns = new Map<string, { readonly key: string; readonly run: SmartRun | null }>();
  #smartParts = new Map<string, { readonly key: string; readonly done: number; readonly total: number }>();
  #smartTables = new Map<string, { readonly run: SmartRun; readonly smart: RiderSmart; readonly clips: Track["clips"]; readonly module: string; readonly table: SmartTable }>();
  #smartWritten = new Map<string, { readonly run: SmartRun; readonly key: string; readonly written: SmartWritten }>();
  #smartAsked = new Map<string, { readonly module: string; readonly written: SmartWritten; readonly from: number; readonly to: number; readonly project: Project }>();

  /** Give the chains each Smart-Rider's gains, again only when what it found, its lane or the
   *  channel's clips changed. */
  #syncSmart(): void {
    const seen = new Set<string>();
    for (const t of this.project.tracks) {
      const m = smartOf(t);
      const run = m && this.#smartRuns.get(t.id)?.run;
      if (!m || !run) continue;
      seen.add(t.id);
      const had = this.#smartTables.get(t.id);
      if (had && had.run === run && had.smart === m.smart && had.clips === t.clips && had.module === m.id) continue;
      // While a new analysis is on its way the gains made for the old settings play on.
      if (had && had.run === run && had.module === m.id && this.graph.has(rideNode(t.id)) && this.graph.key(rideNode(t.id)) !== this.#smartRuns.get(t.id)!.key) continue;
      const table = smartTable(this.engine, run, m.smart, t);
      LiveChains.smart.set(m.id, table);
      if (had) {
        if (had.module !== m.id) LiveChains.smart.delete(had.module);
        this.engine.smartTableFree(had.table);
      }
      this.#smartTables.set(t.id, { run, smart: m.smart, clips: t.clips, module: m.id, table });
    }
    for (const [id, had] of [...this.#smartTables]) {
      if (seen.has(id)) continue;
      LiveChains.smart.delete(had.module);
      this.engine.smartTableFree(had.table);
      this.#smartTables.delete(id);
      if (!this.project.tracks.some((t) => t.id === id && smartOf(t))) this.#smartRuns.delete(id);
    }
  }

  /** Write's gains as Read would play them (the points its lane shows), or why there are none. */
  smartWritten = (stripId: string): SmartWritten | string => {
    const t = this.project.tracks.find((x) => x.id === stripId);
    const m = t ? smartOf(t) : null;
    if (!t || !m) return "There is no Smart-rider on this channel.";
    if (m.smart.mode === "read" && m.smart.written) return this.#followed(t, m.smart.written);
    const got = this.#smartRuns.get(stripId);
    if (got && !got.run) return "The channel has no audio to read yet, so there are no gains to write.";
    if (!got?.run || this.graph.key(rideNode(stripId)) !== got.key) return "Smart-rider is still analysing the channel. Its lane can be read as soon as it is written.";
    const memo = this.#smartWritten.get(stripId);
    if (memo?.run === got.run && memo.key === got.key) return memo.written;
    const written = writtenOf(this.engine, this.project, t, got.run, smartParams(m.smart.set, m.smart.on));
    this.#smartWritten.set(stripId, { run: got.run, key: got.key, written });
    return written;
  };

  #smartStaleMemo = new Map<string, { readonly project: Project; readonly stale: boolean }>();
  #smartStale(p: Project, t: Track): boolean {
    const had = this.#smartStaleMemo.get(t.id);
    if (had?.project === p) return had.stale;
    const stale = smartStale(p, t, this.engine.version);
    this.#smartStaleMemo.set(t.id, { project: p, stale });
    return stale;
  }

  /** The written gains where the clips lie now, made again only when either changed. */
  #smartFollowed = new Map<string, { readonly from: SmartWritten; readonly clips: Track["clips"]; readonly at: SmartWritten }>();
  #followed(t: Track, from: SmartWritten): SmartWritten {
    const had = this.#smartFollowed.get(t.id);
    if (had?.from === from && had.clips === t.clips) return had.at;
    const at = followClips(from, t.clips);
    this.#smartFollowed.set(t.id, { from, clips: t.clips, at });
    return at;
  }

  smartView = (stripId: string): SmartView | null => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t ? smartOf(t) : null;
    if (!t || !m) return null;
    const got = this.#smartRuns.get(stripId);
    const key = this.graph.has(rideNode(stripId)) ? this.graph.key(rideNode(stripId)) : null;
    const from = projectStart(p);
    const at = { from, length: projectLength(p), rate: p.rate, stale: this.#smartStale(p, t) };
    if (t.clips.length === 0 || (got && !got.run && got.key === key)) return { ...at, state: "empty", message: t.clips.length ? "The channel is silent: there is nothing to ride." : "The channel has no audio yet. Put a clip on it on the Deck.", parts: null, run: null, written: null };
    if (key !== null && this.#rideFailed.get(stripId) === key) return { ...at, state: "failed", message: "Smart-rider could not read this channel.", parts: null, run: got?.run ?? null, written: null };
    const ready = got !== undefined && got.key === key;
    const part = this.#smartParts.get(stripId);
    const w = ready ? this.smartWritten(stripId) : m.smart.written ? this.#followed(t, m.smart.written) : null;
    return { ...at, state: ready ? "ready" : "analysing", message: null, parts: ready ? null : { done: part?.key === key ? part.done : 0, total: SMART_PARTS }, run: got?.run ?? null, written: typeof w === "string" ? null : w };
  };

  /** Re-analyse: read the channel again. In Read the written gains and the lane are replaced by
   *  fresh ones, as one step. */
  onSmartAgain = (stripId: string): void => {
    const t = this.project.tracks.find((x) => x.id === stripId);
    const m = t ? smartOf(t) : null;
    if (!t || !m) return;
    if (m.smart.mode === "read") return this.onSmartWriteIn(stripId, null);
    this.#rideFailed.delete(stripId);
    this.#smartRuns.delete(stripId);
    this.#smartWritten.delete(stripId);
    if (this.graph.has(rideNode(stripId))) this.graph.rideState(stripId, this.graph.key(rideNode(stripId)), "hatched");
    this.#scheduleRenders();
    this.say("Smart-rider reads the channel again.");
  };

  /** Write in selection: only this stretch of the lane is written again (null: all of it, still
   *  read afterwards). */
  onSmartWriteIn = (stripId: string, span: { readonly from: number; readonly to: number } | null): void => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t ? smartOf(t) : null;
    if (!t || !m) return;
    if (m.smart.mode !== "read" || !m.smart.written) return this.say("In Write the whole lane is kept up to date already.", true);
    if (this.#smartAsked.has(stripId)) return this.say("Smart-rider is already writing this channel.", true);
    if (t.clips.some((c) => !this.audio.has(c.source))) return this.say("The channel's audio is still loading. Try again in a moment.", true);
    const why = span ? spliceRefusal(m.smart.written, smartParams(m.smart.set, m.smart.on)) : null;
    if (why) return this.say(why, true);
    const { written: _w, ...rest } = m.smart;
    const fresh: Project = { ...p, tracks: p.tracks.map((x) => (x.id !== t.id ? x : { ...x, modules: x.modules.map((q) => (q.id === m.id ? { ...m, smart: { ...rest, mode: "write" as const } } : q)) })) };
    this.#smartAsked.set(stripId, { module: m.id, written: m.smart.written, from: span?.from ?? 0, to: span?.to ?? Number.MAX_SAFE_INTEGER, project: fresh });
    this.#worker.postMessage({ type: "smartfresh", id: ++this.#job, strip: stripId, key: m.id, project: fresh } satisfies MixRequest);
    this.say(span ? "Writing the selected stretch…" : "Writing the lane again…");
  };

  #onSmartFresh(r: Extract<MixReply, { type: "smartfresh" }>): void {
    const asked = this.#smartAsked.get(r.strip);
    this.#smartAsked.delete(r.strip);
    if (!asked) return;
    if (!r.run) return this.say(`Nothing was written: ${r.message ?? "the analysis failed"}.`, true);
    const t = this.project.tracks.find((x) => x.id === r.strip);
    const m = t ? smartOf(t) : null;
    const was = asked.project.tracks.find((x) => x.id === r.strip)!;
    if (!t || !m || m.smart.written !== asked.written || was.clips !== t.clips) return this.say("The channel changed while its lane was being written, so nothing was replaced. Try again.", true);
    const set = smartOf(was)!.smart;
    const fresh = writtenOf(this.engine, asked.project, was, r.run, smartParams(set.set, set.on));
    const whole = asked.to === Number.MAX_SAFE_INTEGER;
    const next = whole ? fresh : spliceWritten(followClips(asked.written, t.clips), fresh, asked.from, asked.to, Math.round(this.project.rate / 10));
    this.edit(whole ? "Re-analyse · Smart-rider" : "Write in selection · Smart-rider", (p) => smartRead(p, r.strip, m.id, next));
    this.say(whole ? "The lane is written again. Undo brings the earlier one back." : "The selected stretch is written again. Undo brings the earlier one back.");
  }

  // ---- The fitted Smart-rider (docs/spec/modules/smart-rider.md, "The fitted rider") ----

  /** What was found on each strip, by strip, the newest first: as on the owner's page, a chain
   *  tried before is there at once when it is chosen again. Null: nothing to read. */
  #fitRuns = new Map<string, readonly { readonly key: string; readonly run: FitRun | null }[]>();
  /** What the chains play for each strip, and what it was made from. */
  #fitMade = new Map<string, { readonly run: FitRun; readonly from: RiderFit; readonly dials: FitDials | null; readonly clips: Track["clips"]; readonly module: string; readonly shape: Float32Array; readonly grid: Float32Array; readonly tables: FitTables }>();
  /** Dials being turned: heard as they move, a step when they are let go. */
  #fitDials: { readonly strip: string; readonly dials: FitDials } | null = null;
  /** "1 Before" in the window: the channel through its chain without the rider. */
  #fitBefore: string | null = null;
  /** The strip compared this way since its window opened: both sides are heard on the mix itself,
   *  without the master's render or the channel's binaural one, which only exist with the rider. */
  #fitCompared: string | null = null;
  #fitSaving = false;
  #fitSaves = new Map<number, (r: Extract<MixReply, { type: "fitsave" }>) => void>();

  /** A strip's analysis: the one for its audio and chain now, or while that is made the last. */
  #fitRunOf(strip: string): { readonly run: FitRun | null; readonly now: boolean } | null {
    const all = this.#fitRuns.get(strip);
    const key = this.graph.has(rideNode(strip)) ? this.graph.key(rideNode(strip)) : null;
    const hit = all?.find((x) => x.key === key);
    if (hit) return { run: hit.run, now: true };
    return all?.[0] ? { run: all[0].run, now: false } : null;
  }

  #syncFit(): void {
    const seen = new Set<string>();
    for (const t of this.project.tracks) {
      const m = fittedOf(t);
      const got = m && this.#fitRunOf(t.id);
      if (!m || !got?.run || t.clips.length === 0) continue;
      const run = got.run;
      seen.add(t.id);
      const had = this.#fitMade.get(t.id);
      const dials = this.#fitDials?.strip === t.id ? this.#fitDials.dials : null;
      // While other audio is read, what was made for the old plays on where it lay.
      if (had && had.run === run && had.module === m.id && had.dials === dials && had.clips === t.clips && (had.from === m.fit || (had.from.flags === m.fit.flags && had.from.depth === m.fit.depth && had.from.threshold === m.fit.threshold && had.from.useFlags === m.fit.useFlags && had.from.strip === m.fit.strip))) continue;
      const clips = got.now || !had || fitLayout(had.clips) === fitLayout(t.clips) ? t.clips : had.clips;
      const shape = fitShape(run.depth, { ...m.fit, strip: run.strip as RiderFit["strip"], ...dials }, clips, this.project.rate);
      if (had && had.run === run && had.clips === clips && had.module === m.id && had.shape.every((x, i) => x === shape[i])) {
        this.#fitMade.set(t.id, { ...had, from: m.fit, dials });
        continue;
      }
      const grid = this.engine.fitGrid(shape, run.samples);
      const tables = fitTables(this.engine, run, grid, this.project.rate, fitOrigin(clips));
      LiveChains.fitted.set(m.id, tables);
      if (had) this.#fitFree(had, had.module !== m.id);
      this.#fitMade.set(t.id, { run, from: m.fit, dials, clips, module: m.id, shape, grid, tables });
    }
    for (const [id, had] of [...this.#fitMade]) {
      if (seen.has(id)) continue;
      this.#fitFree(had, true);
      this.#fitMade.delete(id);
    }
    for (const id of [...this.#fitRuns.keys()]) if (!this.project.tracks.some((t) => t.id === id && fittedOf(t))) this.#fitRuns.delete(id);
  }

  #fitFree(had: { readonly module: string; readonly tables: FitTables }, gone: boolean): void {
    if (gone && LiveChains.fitted.get(had.module) === had.tables) LiveChains.fitted.delete(had.module);
    this.engine.fitTableFree(had.tables.on);
    this.engine.fitTableFree(had.tables.before);
  }

  /** The project as "1 Before" plays it: that strip's rider at no depth, its chain kept. */
  #fitHeardMemo: { readonly from: Project; readonly strip: string; readonly to: Project } | null = null;
  #fitHeard(p: Project): Project {
    const strip = this.#fitBefore;
    if (!strip) return p;
    if (this.#fitHeardMemo?.from === p && this.#fitHeardMemo.strip === strip) return this.#fitHeardMemo.to;
    const to: Project = { ...p, tracks: p.tracks.map((t) => (t.id !== strip ? t : { ...t, modules: t.modules.map((m) => (m.kind === "rider" && m.fit ? { ...m, fit: { ...m.fit, depth: 0 } } : m)) })) };
    this.#fitHeardMemo = { from: p, strip, to };
    return to;
  }

  fitView = (stripId: string): FitView | null => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t ? fittedOf(t) : null;
    if (!t || !m) return null;
    const got = this.#fitRunOf(stripId);
    const made = this.#fitMade.get(stripId);
    const base = { before: this.#fitBefore === stripId, saving: this.#fitSaving, parts: null, run: got?.run ?? null, shape: made?.shape ?? null, grid: made?.grid ?? null, from: t.clips.length ? fitOrigin(made?.clips.length ? made.clips : t.clips) : 0, rate: p.rate };
    const none = fitRefusal(t.clips, p.rate);
    if (none || (got?.now && !got.run)) return { ...base, state: "empty", message: none ?? "The channel has no audio to read.", run: null, shape: null, grid: null };
    const key = this.graph.has(rideNode(stripId)) ? this.graph.key(rideNode(stripId)) : null;
    if (key !== null && this.#rideFailed.get(stripId) === key) return { ...base, state: "failed", message: "Smart-rider could not read this channel." };
    if (got?.now) return { ...base, state: "ready", message: null };
    const part = this.#smartParts.get(stripId);
    return { ...base, state: "working", message: null, parts: part?.key === key ? { done: part.done, total: part.total } : { done: 0, total: 0 } };
  };

  onFitDials = (stripId: string, dials: FitDials | null): void => {
    this.#fitDials = dials ? { strip: stripId, dials } : null;
    this.#syncFit();
    this.#changed();
  };

  onFitBefore = (stripId: string, before: boolean): void => {
    if ((this.#fitBefore === stripId) === before) return;
    this.#fitBefore = before ? stripId : null;
    if (before && this.#fitCompared !== stripId) {
      this.#fitCompared = stripId;
      if (activeMaster(this.project).length) this.say("Before and With rider are compared without the master's modules. They come back when this window closes.");
    }
    this.#changed();
  };

  /** A flag at the playhead: one step, heard at once, and kept with the features of its frames. */
  onFitFlag = (stripId: string, kind: FitFlagKind): void => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t ? fittedOf(t) : null;
    const made = this.#fitMade.get(stripId);
    const got = this.#fitRunOf(stripId);
    if (!t || !m) return;
    if (!made || !got?.now) return this.say("Smart-rider is still reading the channel. Its dips can be flagged as soon as it is ready.", true);
    const at = Math.round(this.view.playhead);
    const flag = makeFlag(p, t.clips, m.fit, made.shape, made.run.features, at, kind, Date.now());
    if (typeof flag === "string") return this.say(flag, true);
    const label = FIT_KINDS[kind];
    if (this.edit(`${label.step} · Smart-rider · ${t.name}`, (q) => addFitFlag(q, t.id, m.id, flag))) return;
    this.say(`${label.said} at ${fileClock(Math.max(0, at - fitOrigin(made.clips)) / p.rate)}.${m.fit.useFlags ? "" : " “hear my flags” is off, so it is not heard yet."}`);
  };

  /** Save the channel as the owner's page does: levelled to −23 LUFS, through its chain, with the
   *  rider or before it. The place is asked for first, then the file is made. */
  onFitSave = async (stripId: string, what: "rider" | "before" | "flags"): Promise<void> => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t ? fittedOf(t) : null;
    if (!t || !m) return;
    if (this.#fitSaving) return this.say("One save at a time: finish the open one, then try again.", true);
    if (what !== "flags" && t.clips.some((c) => !this.audio.has(c.source))) return this.say("The channel's audio is still loading. Try again in a moment.", true);
    if (what === "flags" && m.fit.flags.length === 0 && m.fit.notes.length === 0) return this.say("There are no flags or notes to save yet.", true);
    const files = new Set(t.clips.map((c) => c.source));
    const file = files.size === 1 ? p.pool.find((s) => s.id === t.clips[0]!.source)?.name : undefined;
    const short = (file ?? t.name).replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\\/:*?"<>|]/g, "_");
    const name = what === "flags" ? `${short}-flags.json` : `${short}-${what === "rider" ? "rider" : "before-rider"}.wav`;
    const [mime, ending] = what === "flags" ? ["application/json", ".json"] : ["audio/wav", ".wav"];
    this.#fitSaving = true;
    this.#changed();
    try {
      const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
      const handle = picker ? await picker({ suggestedName: name, startIn: "music", types: [{ description: what === "flags" ? "JSON" : "WAV audio", accept: { [mime!]: [ending] } }] }) : null;
      let blob: Blob;
      if (what === "flags") blob = new Blob([flagsFile(p, m.fit)], { type: mime! });
      else {
        const id = ++this.#job;
        const r = await new Promise<Extract<MixReply, { type: "fitsave" }>>((done) => {
          this.#fitSaves.set(id, done);
          this.#worker.postMessage({ type: "fitsave", id, strip: stripId, ridden: what === "rider", project: p } satisfies MixRequest);
        });
        if (!r.file) throw new Error(r.message ?? "the audio could not be made");
        blob = new Blob([r.file], { type: mime! });
      }
      if (handle) {
        const w = await handle.createWritable();
        try {
          await w.write(blob);
          await w.close();
        } catch (err) {
          await w.abort().catch(() => undefined);
          throw err;
        }
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      this.say(`Saved ${handle?.name ?? name}.`);
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      this.say(aborted ? "Not saved: no place was chosen." : `The file could not be saved (${err instanceof Error ? err.message : String(err)}).`, true);
    } finally {
      this.#fitSaving = false;
      this.#changed();
    }
  };

  #onRide(m: Extract<MixReply, { type: "ride" }>): void {
    if (!this.graph.has(rideNode(m.strip)) || this.graph.key(rideNode(m.strip)) !== m.key) return; // changed since
    if (!m.events) {
      this.#rideFailed.set(m.strip, m.key);
      this.graph.rideState(m.strip, m.key, "hatched");
      this.say(`Smart-rider could not read this channel: ${m.message ?? "the analysis failed"}.`, true);
      this.#changed();
      return;
    }
    if (m.fit !== undefined) {
      this.#fitRuns.set(m.strip, [{ key: m.key, run: m.fit }, ...(this.#fitRuns.get(m.strip) ?? []).filter((x) => x.key !== m.key)].slice(0, FIT_KEPT));
      this.#smartParts.delete(m.strip);
      this.graph.rideState(m.strip, m.key, "solid");
      this.#changed();
      return;
    }
    if (m.smart !== undefined) {
      this.#smartRuns.set(m.strip, { key: m.key, run: m.smart });
      this.#smartParts.delete(m.strip);
      this.graph.rideState(m.strip, m.key, "solid");
      this.#syncSmart();
      this.#changed();
      return;
    }
    this.#rideEvents.set(m.strip, { key: m.key, events: m.events, level: m.level ?? null });
    this.#rideVersion++;
    this.graph.rideState(m.strip, m.key, "solid");
    this.#changed();
  }

  /** The events of a strip's Smart-rider, if they match its present input. */
  rideEventsOf(stripId: string): readonly RideEvent[] | null {
    return this.#rideFound(stripId)?.events ?? null;
  }

  /** What a strip's Smart-rider found (its events and its Leveler's curve), if it matches its
   *  present input. */
  #rideFound(stripId: string): { readonly events: readonly RideEvent[]; readonly level: RideAnalysis["level"] } | null {
    const got = this.#rideEvents.get(stripId);
    return got && this.graph.has(rideNode(stripId)) && this.graph.key(rideNode(stripId)) === got.key ? got : null;
  }

  /** The rides the mix applies, for a project (the one heard). */
  ridesFor(p: Project): Map<string, RideLanePoint[]> {
    if (this.#ridesFor && this.#ridesFor[0] === p && this.#ridesFor[1] === this.#rideVersion) return this.#ridesFor[2];
    const ev = new Map<string, RideAnalysis>();
    for (const t of p.tracks) {
      const got = this.#rideEvents.get(t.id);
      // The analysis still fits if the strip's input is unchanged in this project (a drag in
      // progress included): a stale analysis is never heard.
      if (got && rideKey(p, t, this.engine.version) === got.key) ev.set(t.id, got);
    }
    const rides = ridesOf(p, ev, (id, m, a) => this.#curveOf(id, m, a, p.rate));
    // Version 8: each channel's sidechain gain (a keyed Compressor, the Volume shaper), made in
    // the mix worker; one only heard while it fits the project heard.
    const keyed = new Map<string, RideLanePoint[]>();
    const keys: [string, string][] = [];
    for (const t of p.tracks) {
      const k = keyedKey(p, t, this.engine.version);
      if (k === null) continue;
      keys.push([t.id, k]);
      const got = this.#keyed.get(t.id);
      if (got?.key === k && got.pts) keyed.set(t.id, got.pts);
    }
    const all = JSON.stringify(keys);
    if (keys.some(([id, k]) => this.#keyed.get(id)?.key !== k) && this.#keyedAsked !== all) {
      this.#keyedAsked = all;
      this.#keyedKeys = new Map(keys);
      this.#worker.postMessage({ type: "keyed", id: ++this.#job, key: all, project: p } satisfies MixRequest);
    }
    const out = keyed.size ? withKeyed(rides, keyed) : rides;
    this.#ridesFor = [p, this.#rideVersion, out];
    return out;
  }

  /** The Volume shaper's window (version 8): the last trigger at or before the playhead (within
   *  2 s), and the sidechain's and the channel's own sound from 10 ms before it, display only.
   *  Worked out again only when the project or the playhead's 50 ms moves. */
  #shaperMemo: { readonly k: string; readonly p: Project; readonly v: ShaperView } | null = null;
  shaperView = (stripId: string, moduleId: string): ShaperView | null => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const m = t?.modules.find((x) => x.id === moduleId);
    if (!t || !m || m.kind !== "shaper") return null;
    const rate = p.rate;
    const bucket = Math.floor(this.view.playhead / Math.round(rate / 20));
    // The page's audio counts too: a clip's processed render can land with the project unchanged.
    const k = `${stripId}|${moduleId}|${bucket}|${this.peaksVersion}`;
    if (this.#shaperMemo && this.#shaperMemo.k === k && this.#shaperMemo.p === p) return this.#shaperMemo.v;
    const none = (message: string): ShaperView => ({ at: null, side: null, chan: null, message });
    let v: ShaperView;
    if (m.sources.length === 0) v = none("no trigger channel yet");
    else {
      const span = 2 * rate;
      const from = Math.max(0, this.view.playhead + Math.round(0.01 * rate) - span);
      const len = span + Math.round(1.5 * rate);
      const read = (ids: readonly string[]): Float32Array => this.#shaperRead(p, ids, from, len);
      try {
        const side = read(m.sources);
        const trig = shaperTriggers(this.engine, { from, l: side.slice(0, span), r: null }, rate, m.threshold);
        const last = trig.length ? trig[trig.length - 1]! : null;
        if (last === null) v = none("no trigger in the last 2 s");
        else {
          const at = from + Math.round((last * rate) / 1000);
          const a = at - from - Math.round(0.01 * rate);
          const chan = read([stripId]);
          v = { at, side: side.slice(Math.max(0, a)), chan: chan.slice(Math.max(0, a)), message: null };
        }
      } catch (err) {
        v = none(err instanceof Error ? err.message : String(err));
      }
    }
    this.#shaperMemo = { k, p, v };
    return v;
  };

  /** The channels the Volume shaper's window reads around the playhead. While playing it asks 20
   *  times a second, so they are rendered 10 s ahead at a time and sliced: a bug scan of revision
   *  8 found 3.5 s of every channel it reads rendered on the page's thread every 50 ms, which
   *  competes with playback for the page. A new project, or new audio in the page (a processed
   *  clip's render landing, a file decoded), renders them again. */
  #shaperReads = new Map<string, { readonly p: Project; readonly pv: number; readonly from: number; readonly data: Float32Array }>();
  /** How many times the window's channels were rendered (read by the test of the above). */
  shaperRenders = 0;
  #shaperRead(p: Project, ids: readonly string[], from: number, len: number): Float32Array {
    const key = ids.join(",");
    const have = this.#shaperReads.get(key);
    const pv = this.peaksVersion;
    if (have && have.p === p && have.pv === pv && from >= have.from && from + len <= have.from + have.data.length) return have.data.slice(from - have.from, from - have.from + len);
    this.shaperRenders++;
    const n = len + Math.round(10 * p.rate);
    const out = new Float32Array(n);
    for (const id of ids) {
      const tr = p.tracks.find((x) => x.id === id);
      if (!tr) continue;
      const r = renderTrack(this.engine, p, tr, this.audio, from, n);
      try {
        const a = this.engine.read(r.l);
        for (let i = 0; i < n; i++) out[i] = out[i]! + a[i]!;
      } finally {
        freeTrack(this.engine, r);
      }
    }
    for (const [k, v] of this.#shaperReads) if (v.p !== p || v.pv !== pv) this.#shaperReads.delete(k);
    this.#shaperReads.set(key, { p, pv, from, data: out });
    return out.slice(0, len);
  }

  #keyed = new Map<string, { readonly key: string; readonly pts: RideLanePoint[] | null }>();
  #keyedAsked: string | null = null;
  #keyedKeys = new Map<string, string>();

  #onKeyed(m: Extract<MixReply, { type: "keyed" }>): void {
    if (this.#keyedAsked !== m.key) return;
    this.#keyedAsked = null;
    if (m.message) this.say(`A sidechain could not be worked out: ${m.message}. The channel plays without it.`, true);
    const got = new Map(m.gains);
    for (const [id, key] of this.#keyedKeys) this.#keyed.set(id, { key, pts: got.get(id) ?? null });
    this.#rideVersion++;
    this.#changed();
  }

  /** What the Smart-rider window shows (pp. 68–69). */
  riderView = (stripId: string): RiderView | null => {
    const t = this.project.tracks.find((x) => x.id === stripId);
    const s = t ? riderSlot(t) : null;
    if (!t || !s) return null;
    const found = this.#rideFound(stripId);
    const events = found?.events ?? null;
    const level = found?.level ?? null;
    const curve = found ? this.#curveOf(stripId, s.m, found, this.project.rate) : [];
    const length = projectLength(this.project);
    const before = t.modules.slice(0, s.at).filter((x) => x.kind !== "rider");
    return {
      state: this.graph.state(rideNode(stripId)),
      events,
      curve,
      level,
      stats: rideStats(curve, length),
      length,
      rate: this.project.rate,
      reads: before.length ? MODULE_NAMES[before[before.length - 1]!.kind] : "the clips",
    };
  };

  /** Smart-rider window's lanes and figures (owner's loudness leveler artifact, 2026-12-10): what
   *  the whole ride does to the channel, measured in the worker as the artifact measures its
   *  render. The last one stays on screen while the next is made. */
  #rideLanes = new Map<string, { readonly key: string; readonly view: RideLanes }>();
  #rideLanesAsked = new Map<string, string>();
  #rideLanesFailed = new Map<string, { readonly key: string; readonly message: string }>();

  riderLanes = (stripId: string): RiderLanesView => {
    const p = this.project;
    const rate = p.rate;
    const t = p.tracks.find((x) => x.id === stripId);
    const s = t ? riderSlot(t) : null;
    const from = projectStart(p);
    const empty = (message: string): RiderLanesView => ({ state: "empty", message, view: null, from, rate });
    if (!t || !s) return empty("Smart-rider's lanes are drawn on channels.");
    if (t.clips.length === 0) return empty("The channel has no audio yet: its loudness is drawn here once it has some.");
    const have = this.#rideLanes.get(stripId);
    // The ride is made from the analysis: until it is in, the last lanes stay.
    if (!this.#rideFound(stripId)) return { state: "measuring", message: null, view: have?.view ?? null, from, rate };
    // Its bypass changes what the mix plays, not what the ride is.
    const key = `${this.graph.key(rideNode(stripId))}|${JSON.stringify({ ...s.m, bypass: false })}`;
    const failed = this.#rideLanesFailed.get(stripId);
    if (failed?.key === key) return { state: "empty", message: `The ride could not be measured: ${failed.message}`, view: have?.view ?? null, from, rate };
    if (have?.key !== key && !this.#rideLanesAsked.has(stripId) && t.clips.every((c) => this.audio.has(c.source))) {
      this.#rideLanesAsked.set(stripId, key);
      this.#worker.postMessage({ type: "rideview", id: ++this.#job, strip: stripId, key, project: p } satisfies MixRequest);
    }
    return { state: have?.key === key ? "ready" : "measuring", message: null, view: have?.view ?? null, from, rate };
  };

  #onRideView(m: Extract<MixReply, { type: "rideview" }>): void {
    if (this.#rideLanesAsked.get(m.strip) === m.key) this.#rideLanesAsked.delete(m.strip);
    if (m.view) {
      this.#rideLanes.set(m.strip, { key: m.key, view: m.view });
      this.#rideLanesFailed.delete(m.strip);
    } else this.#rideLanesFailed.set(m.strip, { key: m.key, message: m.message ?? "the measure failed" });
    this.#changed();
  }

  /** The Compressor window's lanes and figures (owner's LUFS compressor artifact, 2026-12-10):
   *  the artifact's render of what the compressor hears, made in the worker for the settings
   *  shown (a drag's included). The last one stays on screen while the next is made. */
  #compViews = new Map<string, { readonly key: string; readonly from: number; readonly view: import("@md/engine-wasm").LoomView }>();
  #compAsked = new Map<string, string>();
  #compFailed = new Map<string, { readonly key: string; readonly message: string }>();

  compView = (stripId: string, m: CompLoomModule): CompView => {
    const p = this.project;
    const rate = p.rate;
    const t = p.tracks.find((x) => x.id === stripId);
    const empty = (message: string): CompView => ({ state: "empty", message, view: null, from: 0, rate });
    if (!t && stripId === MASTER_ID) return this.#masterCompView(m);
    if (!t) return empty("On a group bus the lanes are not drawn yet; the transfer curve and every control work.");
    if (t.clips.length === 0) return empty("The channel has no audio yet: its loudness is drawn here once it has some.");
    // What it hears depends on the measured auto-gains of the modules before it, as heard.
    const gains = gainsBefore(t, compSlot(t, m.id)?.at ?? 0, this.#autoGains);
    const inKey = compInputKey(p, t, m.id, this.engine.version, gains);
    if (inKey === null) return empty("That compressor is no longer on this channel.");
    const key = `${inKey}|${compSettingsKey(m)}`;
    const have = this.#compViews.get(m.id);
    const failed = this.#compFailed.get(m.id);
    if (failed?.key === key) return { state: "empty", message: `The loudness could not be measured: ${failed.message}`, view: have?.view ?? null, from: have?.from ?? 0, rate };
    if (have?.key !== key && !this.#compAsked.has(m.id) && t.clips.every((c) => this.audio.has(c.source))) {
      this.#compAsked.set(m.id, key);
      // The worker reads the settings shown, a drag's included.
      const q = { ...p, tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, modules: x.modules.map((y) => (y.id === m.id ? m : y)) } : x)) };
      this.#worker.postMessage({ type: "compview", id: ++this.#job, strip: stripId, module: m.id, key, gains, project: q } satisfies MixRequest);
    }
    return { state: have?.key === key ? "ready" : "measuring", message: null, view: have?.view ?? null, from: have?.from ?? 0, rate };
  };

  /** The Master Compressor's lanes (version 8): the whole mix through the master modules before
   *  it, rendered in the worker; the settings shown, a drag's included. */
  #masterCompView(m: CompLoomModule): CompView {
    const p = this.project;
    const rate = p.rate;
    const inKey = masterCompInputKey(p, m.id, this.engine.version);
    if (inKey === null) return { state: "empty", message: "That compressor is no longer on the master.", view: null, from: 0, rate };
    if (!p.tracks.some((t) => t.clips.length > 0)) return { state: "empty", message: "The song has no audio yet: its loudness is drawn here once it has some.", view: null, from: 0, rate };
    const key = `${inKey}|${compSettingsKey(m)}`;
    const have = this.#compViews.get(m.id);
    const failed = this.#compFailed.get(m.id);
    if (failed?.key === key) return { state: "empty", message: `The loudness could not be measured: ${failed.message}`, view: have?.view ?? null, from: have?.from ?? 0, rate };
    if (have?.key !== key && !this.#compAsked.has(m.id) && p.tracks.every((t) => t.clips.every((c) => this.audio.has(c.source)))) {
      this.#compAsked.set(m.id, key);
      const q = putMasterModule(p, m as MasterModule);
      this.#worker.postMessage({ type: "compview", id: ++this.#job, strip: MASTER_ID, module: m.id, key, gains: [], project: q } satisfies MixRequest);
    }
    return { state: have?.key === key ? "ready" : "measuring", message: null, view: have?.view ?? null, from: have?.from ?? 0, rate };
  }

  #onCompView(m: Extract<MixReply, { type: "compview" }>): void {
    if (this.#compAsked.get(m.module) === m.key) this.#compAsked.delete(m.module);
    if (m.view) {
      this.#compViews.set(m.module, { key: m.key, from: m.from, view: m.view });
      this.#compFailed.delete(m.module);
    } else this.#compFailed.set(m.module, { key: m.key, message: m.message ?? "the render failed" });
    this.#changed();
  }

  /** What the Compressor's window plays: the channel with that compressor bypassed (Original, or
   *  B held), or only what it changes (D held: the original minus the processed sound). View
   *  state, never an undo step. */
  compAudition: CompAudition | undefined = undefined;
  /** The chains the original side of the Compressor's difference runs through while D is held. */
  #compChains: LiveChains | null = null;
  onCompAudition = (strip: string, module: string, mode: CompAudition["mode"] | null): void => {
    const next = mode ? { strip, module, mode } : undefined;
    if (next?.strip === this.compAudition?.strip && next?.module === this.compAudition?.module && next?.mode === this.compAudition?.mode) return;
    this.compAudition = next;
    if (next?.mode === "original") this.#askXMatch(strip, [module]);
    else this.xMatch = null;
    this.#changed();
  };

  /** Loudness-matched X (version 8, the owner's list): while the original plays, it is brought to
   *  the processed sound's short-term loudness (3 s from where X was pressed), measured in the mix
   *  worker, and the offset is said ("compare matched by −2.4 LU"). Null before the measure. */
  xMatch: { readonly strip: string; readonly bypass: string; readonly db: number } | null = null;
  #xAsked: { readonly key: string; readonly strip: string; readonly bypass: string } | null = null;

  #askXMatch(stripId: string, bypass: readonly string[]): void {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    this.xMatch = null;
    if (!t) return;
    if (!t.clips.every((c) => this.audio.has(c.source))) return;
    const gains = gainsBefore(t, t.modules.length, this.#autoGains);
    const key = JSON.stringify([inputKeyAt(p, t, t.modules.length, this.engine.version, gains), bypass]);
    this.#xAsked = { key, strip: stripId, bypass: bypass.join() };
    this.#worker.postMessage({ type: "xmatch", id: ++this.#job, key, project: p, strip: stripId, bypass, gains, at: this.view.playhead } satisfies MixRequest);
  }

  #onXMatch(m: Extract<MixReply, { type: "xmatch" }>): void {
    const a = this.#xAsked;
    if (!a || a.key !== m.key) return;
    this.#xAsked = null;
    if (m.db === null) {
      this.say(`The compare is not loudness-matched: ${m.message ?? "it could not be measured"}.`);
      return;
    }
    this.xMatch = { strip: a.strip, bypass: a.bypass, db: m.db };
    const v = Math.round(m.db * 10) / 10;
    this.say(`Compare matched by ${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(1)} LU: the original plays at the processed sound's short-term loudness.`);
    this.#changed();
  }

  /** The original side of a compare with its matched gain on the strip's Utility. */
  #matched(p: Project, stripId: string, bypass: readonly string[]): Project {
    const x = this.xMatch;
    if (!x || x.strip !== stripId || x.bypass !== bypass.join() || x.db === 0) return p;
    const put = (t: Track): Track => (t.id !== stripId ? t : { ...t, utility: { db: (t.utility.bypass ? 0 : t.utility.db) + x.db, bypass: false } });
    return { ...p, tracks: p.tracks.map(put) };
  }

  /** The EQ window's measures (the Graph EQ artifact's; docs/spec/modules/eq.md), made in the mix
   *  worker, never here where playback is fed: the analyser over what the EQ hears (the channel's
   *  clips through Utility and the live modules before it) and its points' level series, by the
   *  EQ's input key; and the stereo readouts at the playhead. One request per EQ at a time; what
   *  is asked meanwhile goes with the next. Display only. */
  #eqViews = new Map<string, { key: string; spectrum: EqSpectrum | null | undefined; levels: Map<string, EqLevels | null>; message: string | null }>();
  #eqAsked = new Map<string, string>();
  #eqWant = new Map<string, Map<string, EqBand>>();
  /** The last analyser each EQ showed: it stays while the next is made. */
  #eqShown = new Map<string, EqSpectrum | null>();

  /** The channel an EQ is on and the key of what it hears (null when it hears nothing yet), worked
   *  out once per project: the window asks for every point's level as it draws. */
  #eqInputMemo = new Map<string, { p: Project; g: ReadonlyMap<string, AutoGainValue>; v: { t: Track; key: string; gains: [string, AutoGainValue][] } | null }>();
  #eqInputOf(stripId: string, moduleId: string): { t: Track; key: string; gains: [string, AutoGainValue][] } | null {
    const p = this.project;
    const g = this.#autoGains;
    const memo = this.#eqInputMemo.get(`${stripId}|${moduleId}`);
    if (memo?.p === p && memo.g === g) return memo.v;
    const t = p.tracks.find((x) => x.id === stripId);
    // What it hears depends on the measured auto-gains of the modules before it, as heard.
    const gains = t ? gainsBefore(t, eqSlot(t, moduleId)?.at ?? 0, g) : [];
    const key = t && t.clips.length > 0 ? eqInputKey(p, t, moduleId, this.engine.version, gains) : null;
    const v = t && key !== null ? { t, key, gains } : null;
    if (this.#eqInputMemo.size > 16) this.#eqInputMemo.clear();
    this.#eqInputMemo.set(`${stripId}|${moduleId}`, { p, g, v });
    return v;
  }

  /** Ask the worker for what the EQ's window lacks: its analyser and the wanted level series. */
  #askEqView(t: Track, moduleId: string, key: string, gains: [string, AutoGainValue][]): void {
    if (this.#eqAsked.has(moduleId)) return;
    if (!t.clips.every((c) => this.audio.has(c.source))) return;
    const have = this.#eqViews.get(moduleId);
    const same = have?.key === key;
    const spectrum = !same || have.spectrum === undefined;
    const want = this.#eqWant.get(moduleId);
    const bands = [...(want?.entries() ?? [])].filter(([dk]) => !(same && have.levels.has(dk))).map(([, b]) => b);
    this.#eqWant.delete(moduleId);
    if (!spectrum && bands.length === 0) return;
    this.#eqAsked.set(moduleId, key);
    this.#worker.postMessage({ type: "eqview", id: ++this.#job, strip: t.id, module: moduleId, key, spectrum, bands, gains, project: this.project } satisfies MixRequest);
  }

  #onEqView(m: Extract<MixReply, { type: "eqview" }>): void {
    if (this.#eqAsked.get(m.module) === m.key) this.#eqAsked.delete(m.module);
    const had = this.#eqViews.get(m.module);
    const v = had?.key === m.key ? had : { key: m.key, spectrum: undefined, levels: new Map<string, EqLevels | null>(), message: null };
    if (m.spectrum !== undefined) v.spectrum = m.spectrum;
    for (const [dk, lv] of m.levels) {
      v.levels.delete(dk);
      v.levels.set(dk, lv);
    }
    // The last 64 series stay (a drag measures a new one at each stop).
    while (v.levels.size > 64) v.levels.delete(v.levels.keys().next().value!);
    v.message = m.message ?? null;
    this.#eqViews.set(m.module, v);
    this.#changed();
  }

  /** The analyser over what an EQ hears: the last one stays while the next is made. */
  eqSpectrum = (stripId: string, moduleId: string): EqSpectrum | null => {
    const at = this.#eqInputOf(stripId, moduleId);
    if (!at) return null;
    const have = this.#eqViews.get(moduleId);
    if (have?.key === at.key && have.spectrum !== undefined) {
      this.#eqShown.set(moduleId, have.spectrum);
      this.#askEqView(at.t, moduleId, at.key, at.gains);
      return have.spectrum;
    }
    this.#askEqView(at.t, moduleId, at.key, at.gains);
    return this.#eqShown.get(moduleId) ?? null;
  };

  /** One EQ point's level over the song as its detector reads it, at the EQ's input (the Graph
   *  EQ artifact's level series): for its threshold meter and the automatic threshold. "measuring"
   *  while the worker makes it; null when there is nothing to measure. */
  eqLevels = (stripId: string, moduleId: string, band: EqBand): EqLevels | null | "measuring" => {
    const at = this.#eqInputOf(stripId, moduleId);
    if (!at) return null;
    const dk = eqDetectorKey(band);
    const have = this.#eqViews.get(moduleId);
    if (have?.key === at.key && have.levels.has(dk)) return have.levels.get(dk)!;
    if (have?.key === at.key && have.message !== null && have.spectrum === null) return null;
    let want = this.#eqWant.get(moduleId);
    if (!want) this.#eqWant.set(moduleId, (want = new Map()));
    want.set(dk, band);
    this.#askEqView(at.t, moduleId, at.key, at.gains);
    return "measuring";
  };

  /** The automatic threshold of a point (the artifact's: its level's 75th percentile). */
  #autoThreshold(stripId: string, moduleId: string, band: EqBand): number | null | "measuring" {
    const v = this.eqLevels(stripId, moduleId, band);
    return v === "measuring" ? v : v ? autoThreshold(v.levels) : null;
  }

  /** The EQ window's stereo readouts at the playhead (the Graph EQ artifact's): over the 500 ms
   *  around it, after the EQ and with the EQ bypassed, through the channel's live modules up to
   *  the EQ, the EQ's Solo heard. Made in the worker four times a second at most; the last one
   *  stays while the next is made. Display only. */
  #eqReadouts = new Map<string, { key: string; v: EqReadout | null }>();
  #eqReadoutAsked = new Map<string, string>();
  eqReadout = (stripId: string, moduleId: string): EqReadout | null => {
    const p = this.#soloed(this.heard);
    const t = p.tracks.find((x) => x.id === stripId);
    if (!t || t.clips.length === 0 || !eqSlot(t, moduleId)) return null;
    const at = eqReadoutStart(p, this.view.playhead);
    const upto = t.modules.slice(0, (eqSlot(t, moduleId)?.at ?? 0) + 1);
    // The measured auto-gains playback uses, the EQ's own included.
    const gains = gainsBefore(t, upto.length, this.#autoGains);
    const key = `${at}|${this.#clipsKey(t)}|${JSON.stringify(upto)}|${JSON.stringify(t.utility)}|${JSON.stringify(gains)}|${this.engine.version}`;
    const had = this.#eqReadouts.get(moduleId);
    if (had?.key !== key && !this.#eqReadoutAsked.has(moduleId) && t.clips.every((c) => this.audio.has(c.source))) {
      this.#eqReadoutAsked.set(moduleId, key);
      this.#worker.postMessage({ type: "eqreadout", id: ++this.#job, strip: stripId, module: moduleId, key, at, gains, project: p } satisfies MixRequest);
    }
    return had?.v ?? null;
  };

  #onEqReadout(m: Extract<MixReply, { type: "eqreadout" }>): void {
    if (this.#eqReadoutAsked.get(m.module) === m.key) this.#eqReadoutAsked.delete(m.module);
    this.#eqReadouts.set(m.module, { key: m.key, v: m.readout });
    // The window reads it at its next quarter second: nothing else waits for it.
  }

  /** What a channel's clips are, for what is measured from them. */
  #clipsKey(t: Track): string {
    return JSON.stringify(t.clips.map((c) => [c.id, c.source, c.start, c.length, c.sourceStart, c.gain, c.fadeIn, c.fadeOut, c.effects.length]));
  }

  /** The EQ window's Listen (the Graph EQ artifact): playback plays the output's Mid, Side, Left
   *  or Right alone, or a mono sum. View state, never an undo step. */
  eqListen: EqListen | undefined = undefined;
  onEqListen = (strip: string, module: string, mode: EqListen["mode"] | null): void => {
    const next = mode ? { strip, module, mode } : undefined;
    if (next?.mode === this.eqListen?.mode && next?.strip === this.eqListen?.strip && next?.module === this.eqListen?.module) return;
    this.eqListen = next;
    this.#changed();
  };

  /** The EQ points heard alone (the artifact's Solo): the EQ's other points are off in what
   *  plays. View state, never an undo step. */
  eqSolo: EqSolo | undefined = undefined;
  onEqSolo = (strip: string, module: string, bands: readonly number[]): void => {
    const next = bands.length ? { strip, module, bands: [...bands].sort((a, b) => a - b) } : undefined;
    const was = this.eqSolo;
    if (next?.strip === was?.strip && next?.module === was?.module && next?.bands.join() === was?.bands.join()) return;
    this.eqSolo = next;
    this.#changed();
  };
  #soloFor: [Project, EqSolo | undefined, Project, ReverbAudition | undefined, Session["chainHold"]] | null = null;
  /** The project as heard with the EQ's Solo: one object per project and Solo, so what is cached
   *  by project stays. */
  #soloed(p: Project): Project {
    const s = this.eqSolo;
    const a = this.reverbAudition;
    const b = this.chainHold;
    if (!s && !a && !b) return p;
    if (this.#soloFor && this.#soloFor[0] === p && this.#soloFor[1] === s && this.#soloFor[3] === a && this.#soloFor[4] === b) return this.#soloFor[2];
    let q = p;
    const m = s ? allStrips(p).find((x) => x.id === s.strip)?.modules.find((x) => x.id === s.module) : undefined;
    // A Solo naming a point that is gone (deleted, or undone away) is over, as the window shows it.
    if (s && m?.kind === "eq" && s.bands.every((i) => i < m.bands.length)) {
      const r = setEqBands(p, s.strip, s.module, m.bands.map((b, i) => (s.bands.includes(i) ? b : { ...b, on: false })));
      if (r.ok) q = r.project;
    }
    // A Reverb window's Original plays the mix without its aux; Reverb only, the aux alone.
    if (a && q.auxes.some((x) => x.id === a.aux)) q = { ...q, auxes: q.auxes.map((x) => (x.id !== a.aux ? x : a.mode === "original" ? { ...x, mute: true, solo: false } : { ...x, mute: false, solo: true })) };
    if (b) q = chainBypassed(q, b.strips);
    this.#soloFor = [p, s, q, a, b];
    return q;
  }

  /** Move the playhead (the Reading and the events list); playing goes on from there. */
  onSeek = (at: number): void => this.seek(at);

  /** A finished highlight: the playhead goes to where it starts, unless something plays. */
  highlighted(from: number): void {
    if (this.playing) return;
    this.seek(from);
  }

  /** Hold B (the ride bypassed) or hold D (only what the ride removed) in the Smart-rider window
   *  (p. 69). View state, never an undo step. */
  riderAudition: RiderAudition | undefined = undefined;
  onRiderAudition = (strip: string, mode: RiderAudition["mode"] | null): void => {
    const next = mode ? { strip, mode } : undefined;
    if (next?.mode === this.riderAudition?.mode && next?.strip === this.riderAudition?.strip) return;
    this.riderAudition = next;
    this.#changed();
  };

  /** The EQ's Sweep (design chat p. 110): while on, playback plays what a narrow cut at its
   *  frequency would remove (or the sound with the cut). View state, never an undo step. */
  eqSweep: EqSweep | undefined = undefined;
  onEqSweep = (s: EqSweep | null): void => {
    const was = this.eqSweep;
    this.eqSweep = s ?? undefined;
    if (!was && s) this.say(`Sweep on: playback plays ${s.mode === "difference" ? "only what a narrow cut would remove" : "the sound with a narrow cut"}. Nothing is added to the EQ.`);
    else if (was && !s) this.say("Sweep off: playback plays the mix again.");
    this.#changed();
  };

  /** Make the swept cut a point on its EQ (one step): the sweep heard, or the settings the
   *  window holds while it is off (the artifact's buttons work either way). The sweep stays as it
   *  is. A dynamic cut takes the automatic threshold (the artifact's) when the channel has audio. */
  commitEqSweep = (kind: "static" | "dynamic", given?: EqSweep): void => {
    const s = given ?? this.eqSweep;
    if (!s) return;
    const t = allStrips(this.project).find((x) => x.id === s.strip);
    const f = s.freq < 1000 ? `${Math.round(s.freq)} Hz` : `${(s.freq / 1000).toFixed(2)} kHz`;
    const thr = kind === "dynamic" ? this.#autoThreshold(s.strip, s.module, sweepPoint(s, "dynamic")) : null;
    if (thr === "measuring") return this.say(`The level at ${f} is still being measured for the automatic threshold: try again in a moment. Nothing was added.`, true);
    this.edit(`EQ ${kind} cut at ${f} · ${t?.name ?? "strip"}`, (p) => commitSweep(p, s, kind, thr ?? undefined));
  };

  #sweepIn(p: Project): EqSweep | undefined {
    const s = this.eqSweep;
    if (!s) return undefined;
    const t = allStrips(p).find((x) => x.id === s.strip);
    return t?.modules.some((m) => m.id === s.module && m.kind === "eq") ? s : undefined;
  }

  /** How far a dynamic EQ point has moved now, in dB (its live chain's reading). */
  eqMoved = (trackId: string, moduleId: string, band: number): number => this.#chains?.eqMoved(this.heard, trackId, moduleId, band) ?? 0;

  /** What playback lets you hear of a Noise editor (view state). */
  noiseAudition: NoiseAudition | undefined = undefined;
  onNoiseAudition = (host: string, module: string, mode: NoiseAudition["mode"]): void => {
    this.noiseAudition = mode === "processed" ? undefined : { host, module, mode };
    if (mode === "resonance") this.#resonance(this.heard, this.noiseAudition!);
    else this.#freeResonance();
    const kind = hostOf(this.project, host)?.modules.find((x) => x.id === module)?.kind;
    const up = Math.round(20 * Math.log10(this.#deltaGain(this.project, host, module)));
    this.say(mode === "processed" ? "Playback plays the clip processed." : mode === "original" ? "Playback plays the clip as it was, with its effects off." : mode === "resonance" ? (kind === "chorus" ? "Playback plays only the chorus, without the dry, at the mix's level." : kind === "reverb" ? "Playback plays only the reverb, without the dry, at the mix's level." : "Playback plays only Bloom's resonance, at its gain.") : kind === "spectral" ? `Playback plays only what the Spectral Attenuator takes out, ${up} dB louder.` : kind === "noise" ? `Playback plays only what the Noise editor takes out, ${up} dB louder.` : "Playback plays only what the clip's effects take out, 6 dB louder.");
    this.#changed();
  };

  /** Bloom's resonances loaded for "Resonance only", and Chorus's wet for "Chorus only", by clip
   *  and module, with the report each came from (a new render loads its own). */
  #wets = new Map<string, { readonly from: ClipStats; readonly bufs: readonly EngineBuffer[] }>();
  #freeResonance(): void {
    for (const w of this.#wets.values()) for (const b of w.bufs) this.engine.free(b);
    this.#wets.clear();
  }
  /** Bloom's "Resonance only" (the owner's Loom B artifact), and Chorus's "Chorus only" (the
   *  Quad Chorus artifact's D): the host's clips alone, each playing its module's wet where its
   *  processed audio would play, at the gain that audio plays at, through its channel. A clip
   *  whose module has not rendered yet is silent. */
  #resonance(heard: Project, a: NoiseAudition): { project: Project; audio: Map<string, SourceAudio> } {
    const set = heard.sets.find((x) => x.id === a.host);
    const ids = new Set(set ? set.ids : [a.host]);
    const audio = new Map(this.audio);
    const playing = new Set<string>();
    for (const id of ids) {
      const key = `${id}:${a.module}`;
      const st = this.#noiseStats.get(key);
      if (!st || !("kind" in st) || (st.kind !== "bloom-loom" && st.kind !== "chorus-quad" && st.kind !== "reverb-quad")) continue;
      let w = this.#wets.get(key);
      if (w?.from !== st) {
        if (w) for (const b of w.bufs) this.engine.free(b);
        w = { from: st, bufs: st.kind === "bloom-loom" ? [this.engine.load(st.wet)] : st.wet.map((x) => this.engine.load(x)) };
        this.#wets.set(key, w);
      }
      const energy = this.audio.get(fxSourceId(id))?.energy;
      audio.set(fxSourceId(id), { channels: w.bufs, ...(energy ? { energy } : {}) });
      playing.add(id);
    }
    const project = { ...heard, tracks: heard.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => playing.has(c.id)) })) };
    return { project, audio };
  }

  #noiseViews = new Map<string, NoiseView>();

  /** What the Noise editor measured on the host's last render (a set reports its first member). */
  noiseStats = (hostId: string, moduleId: string): NoiseLookStats | null => {
    const set = this.project.sets.find((x) => x.id === hostId);
    const id = set ? set.ids[0] : hostId;
    const st = this.#noiseStats.get(`${id}:${moduleId}`);
    return st && !("kind" in st) ? st : null;
  };
  /** The Noise editor's window after the owner's artifact: the host's (first) clip's measures and
   *  model, every member's pictures placed in the window's time (source samples for a clip,
   *  timeline samples for a set), the status, and how much louder "Removed noise" plays. */
  noiseLook = (hostId: string, moduleId: string): NoiseLook | null => {
    const p = this.project;
    const host = hostOf(p, hostId);
    const m = host?.modules.find((x) => x.id === moduleId);
    if (!m || m.kind !== "noise") return null;
    const set = p.sets.find((x) => x.id === hostId);
    // The span the window shows, as the spectrogram's (`noiseView`): nothing when there is no audio.
    let span: { clipFrom: number; clipTo: number; at: number } | null = null;
    if (set) {
      const sp = setPieces(p, set);
      if (sp && sp.to > sp.from) span = { clipFrom: sp.from, clipTo: sp.to, at: sp.from };
    } else {
      const c = this.#noiseClip(hostId);
      const a = c ? this.audio.get(c.source) : undefined;
      if (c && a && c.length > 0) {
        const clipTo = c.sourceStart + Math.min(c.length, a.channels[0]!.length - c.sourceStart);
        if (clipTo > c.sourceStart) span = { clipFrom: c.sourceStart, clipTo, at: c.start };
      }
    }
    if (!span) return null;
    const ids = set ? set.ids : [hostId];
    const pics: NoisePicture[] = [];
    let stereo = false;
    for (const id of ids) {
      const t = p.tracks.find((x) => x.clips.some((c) => c.id === id));
      const c = t ? t.clips.find((x) => x.id === id) : undefined;
      if (!t || !c) continue;
      const pieces = fxPieces(p, t, c.id);
      stereo ||= pieces.some((x) => (this.audio.get(x.source)?.channels.length ?? 1) > 1);
      const st = this.#noiseStats.get(`${id}:${moduleId}`);
      if (!st || "kind" in st || !st.pics) continue;
      // The render's buffer starts at the clip's first piece; a clip's window counts in source
      // samples, a set's in timeline samples.
      const at = pieces.length ? Math.min(...pieces.map((x) => x.start)) : c.start;
      const from = set ? at : at - c.start + c.sourceStart;
      const g = st.pics;
      pics.push({ from, to: from + g.length, cols: g.cols, rows: g.rows, fmin: g.fmin, fmax: g.fmax, x: g.x, y: g.y, r: g.r });
    }
    const first = this.#noiseStats.get(`${ids[0]}:${moduleId}`);
    const stats = first && !("kind" in first) ? first : null;
    const state = this.fxState(hostId) ?? "solid";
    const clipId = ids[0];
    const why = clipId ? this.#fxFailWhy.get(clipId) : undefined;
    const failed = why && clipId && this.graph.has(clipNode(clipId)) && this.#fxFailed.get(clipId) === this.graph.key(clipNode(clipId)) ? why : null;
    // The artifact's words: its draft render is not made here, so a render is its final one.
    // A render that stood without its pictures says so (the window then shows the input alone).
    const [status, kind]: [string, NoiseLook["state"]] = failed ? [`Render problem: ${failed}`, "err"] : state === "hatched" ? ["Updating…", "busy"] : state !== "solid" || !stats ? ["Final render…", "busy"] : stats.picsWhy ? [`Ready. ${stats.picsWhy} The spectrogram shows the input.`, "ok"] : ["Ready", "ok"];
    const fresh: NoiseLook["fresh"] = failed || !stats ? (state === "solid" || failed ? "none" : "busy") : state === "solid" ? "final" : state === "hatched" ? "stale" : "busy";
    return { stats, pics, status, state: kind, fresh, removedDb: 20 * Math.log10(this.#deltaGain(p, hostId, moduleId)), stereo, ...span, rate: p.rate };
  };
  /** The Pitch guide's window: the melody under the host and what its last render measured. */
  pitchView = (hostId: string, moduleId: string): PitchView | null => {
    const p = this.project;
    const c = this.#noiseClip(hostId);
    const m = hostOf(p, hostId)?.modules.find((x) => x.id === moduleId);
    if (!c || !m || m.kind !== "pitch") return null;
    const st = this.pitchStats(hostId, moduleId);
    const from = st ? st.origin : c.start;
    const to = st ? st.origin + st.sung.length * st.hop : c.start + c.length;
    const lanes = melodiesOf(p).map((l) => ({ id: l.id, name: l.name }));
    const lane = melodiesOf(p).find((l) => l.id === m.melody) ?? melodiesOf(p)[0];
    const all = lane?.notes ?? [];
    const notes = all.flatMap((n, i) => {
      if (n.start + n.length <= from || n.start >= to) return [];
      const next = all[i + 1];
      const g = n.glide && next ? { start: next.start + n.glide.offset, length: n.glide.length, x1: n.glide.x1, y1: n.glide.y1, x2: n.glide.x2, y2: n.glide.y2, to: next.key * 100 + (next.fine ?? 0) } : null;
      const cents = n.key * 100 + (n.fine ?? 0);
      // What the last render measured for it: the given note at its place and pitch.
      const k = st?.given ? st.given.findIndex((x) => x.start + from === n.start && x.cents === cents) : -1;
      const before = k >= 0 ? st!.before[k]! : NaN;
      const after = k >= 0 ? st!.after[k]! : NaN;
      return [{ at: n.start, key: n.key, start: n.start, length: n.length, cents, trim: m.trims.find((t) => t.at === n.start && t.key === n.key)?.cents ?? 0, glide: g, before, after }];
    });
    const mt = this.midiTracks && lane && this.midiTracks.lane === lane.id ? this.midiTracks : null;
    const midi = mt ? { file: mt.file, tracks: mt.tracks.map((x) => ({ name: x.name, count: melodyLine(x.notes, p.rate, 0).length })), sel: mt.sel } : null;
    const pk = this.peaks.get(c.source);
    const wave = pk ? { peaks: pk, zero: c.start - c.sourceStart, from: c.start, to: c.start + c.length } : null;
    return { from, to, rate: p.rate, lane: lane ? { id: lane.id, name: lane.name } : null, lanes, melody: all, midi, wave, tone: !!lane && this.melodyTone === lane.id, notes, stats: st };
  };
  /** What Pitch found on the host's last render: its trace and notes, in source samples. */
  pitchStats = (hostId: string, moduleId: string): PitchStats | null => {
    const set = this.project.sets.find((x) => x.id === hostId);
    const id = set ? set.ids[0] : hostId;
    const st = this.#noiseStats.get(`${id}:${moduleId}`);
    return st && "kind" in st && st.kind === "pitch" ? st : null;
  };
  /** Bloom's window: the chords under the host's (first) clip and its ring, and the pedal. */
  /** Saturation's curve, harmonics and latency at these settings, for its window. */
  satView = (m: Omit<SatModule, "id" | "kind" | "bypass">): SatView | null => {
    if (checkSat(m)) return null;
    const rate = this.project.rate;
    const v = this.engine.satView(m, rate, 129);
    return { comp: v.comp, thd: v.thd, even: v.even, harmonics: v.harmonics, curve: v.curve, latency: this.engine.satLatency(m.quality), rate };
  };

  /** Saturation's loudness line (the Saturator demo's): its input over the song and what it makes
   *  at the window's settings, measured in and out in the mix worker, one request per Saturation
   *  at a time (what is asked meanwhile goes next). The last one stays while the next is made.
   *  Display only; "empty" for a clip's or set's Saturation or a channel with no audio. */
  #satLouds = new Map<string, { readonly key: string; readonly loud: SatLoudData | null; readonly message: string | null }>();
  #satLoudAsked = new Map<string, string>();
  satLoud = (stripId: string, moduleId: string, m: Omit<SatModule, "id" | "kind" | "bypass">): SatLoud => {
    const p = this.project;
    const t = p.tracks.find((x) => x.id === stripId);
    const s = t ? satSlot(t, moduleId) : null;
    if (!t || !s || checkSat(m) || t.clips.length === 0) return { state: "empty", loud: null, message: null };
    // What it hears depends on the measured auto-gains of the modules before it, as heard.
    const gains = gainsBefore(t, s.at, this.#autoGains);
    const inKey = satInputKey(p, t, moduleId, this.engine.version, gains);
    if (inKey === null) return { state: "empty", loud: null, message: null };
    // Only the settings the measure depends on: bypassing the module on the Desk changes nothing
    // it measures (it always measures the Saturation on).
    const settings = satLoudSettings(m);
    const key = `${inKey}|${JSON.stringify(settings)}`;
    const have = this.#satLouds.get(moduleId);
    if (have?.key !== key && !this.#satLoudAsked.has(moduleId) && t.clips.every((c) => this.audio.has(c.source))) {
      this.#satLoudAsked.set(moduleId, key);
      this.#worker.postMessage({ type: "satloud", id: ++this.#job, strip: stripId, module: moduleId, key, settings, gains, project: p } satisfies MixRequest);
    }
    return { state: have?.key === key ? "ready" : "measuring", loud: have?.loud ?? null, message: have?.message ?? null };
  };

  #onSatLoud(m: Extract<MixReply, { type: "satloud" }>): void {
    if (this.#satLoudAsked.get(m.module) === m.key) this.#satLoudAsked.delete(m.module);
    this.#satLouds.set(m.module, { key: m.key, loud: m.loud, message: m.message ?? null });
    this.#changed();
  }

  /** Saturation's oscilloscope: the channel at the playhead into and out of the module, through
   *  the engine (the Saturator demo's Wave view). Null for a clip's or set's Saturation, or with
   *  no audio at the playhead. */
  satScope = (stripId: string, moduleId: string, m: Omit<SatModule, "id" | "kind" | "bypass">): { input: Float32Array; output: Float32Array } | null => {
    const t = this.project.tracks.find((x) => x.id === stripId);
    if (!t || checkSat(m) || t.clips.length === 0) return null;
    try {
      return satScope(this.engine, this.project, t, moduleId, m, this.audio, Math.max(0, this.view.playhead), 2_048);
    } catch {
      return null;
    }
  };

  bloomView = (hostId: string, moduleId: string): BloomView | null => {
    const c = this.#noiseClip(hostId);
    const h = hostOf(this.project, hostId);
    const m = h?.modules.find((x) => x.id === moduleId);
    if (!c || !m || m.kind !== "bloom") return null;
    const rate = this.project.rate;
    const tail = this.engine.bloomTail(m.decayS, rate);
    const lane = chordsOf(this.project).filter((b) => b.start < c.start + c.length + tail && b.start + b.length > c.start);
    const chords = lane.map((b) => ({ from: b.start - c.start, to: b.start + b.length - c.start, symbol: b.symbol }));
    const read = chordsIn(this.project, c.start, c.start + c.length + tail).map((x) => ({ ...x, from: Math.max(0, x.from - c.start), to: x.to - c.start }));
    const pedal = this.engine.bloomPedal(m.pedal, read, c.length + tail, rate);
    return { at: c.start, length: c.length, tail, rate, chords, pedal, stats: this.bloomStats(hostId, moduleId) };
  };
  /** Bloom after the owner's Loom B artifact: a clip's lanes run on its source samples from where
   *  its audio starts; a set's on the timeline over all its clips, each drawn where it sits. */
  bloomLoomView = (hostId: string, moduleId: string): BloomLoomView | null => {
    const m = hostOf(this.project, hostId)?.modules.find((x) => x.id === moduleId);
    if (!m || m.kind !== "bloom" || !m.loom) return null;
    const rate = this.project.rate;
    const tail = this.engine.bloomLoomTail(bloomLoomParams(m.loom), rate);
    const statsOf = (clipId: string) => {
      const st = this.#noiseStats.get(`${clipId}:${moduleId}`);
      return st && "kind" in st && st.kind === "bloom-loom" ? st : null;
    };
    const spanOf = (t: Track, c: Clip) => {
      const pieces = fxPieces(this.project, t, c.id);
      if (pieces.length === 0) return null;
      let from = pieces[0]!.start;
      let end = from;
      for (const x of pieces) {
        if (x.start < from) from = x.start;
        if (x.start + x.length > end) end = x.start + x.length;
      }
      return { from, end };
    };
    const set = this.project.sets.find((x) => x.id === hostId);
    if (set) {
      const sp = setPieces(this.project, set);
      if (!sp || sp.to <= sp.from) return null;
      const parts: { at: number; stats: ReturnType<typeof statsOf> }[] = [];
      for (const t of this.project.tracks) {
        for (const c of t.clips) {
          const s = set.ids.includes(c.id) ? spanOf(t, c) : null;
          if (s) parts.push({ at: s.from - sp.from, stats: statsOf(c.id) });
        }
      }
      parts.sort((a, b) => a.at - b.at);
      return { at: sp.from, length: sp.to - sp.from, origin: sp.from, tail, rate, stats: parts[0]?.stats ?? null, parts };
    }
    const c = this.#noiseClip(hostId);
    const t = c && this.project.tracks.find((x) => x.clips.includes(c));
    const s = c && t ? spanOf(t, c) : null;
    if (!c || !s) return null;
    const stats = statsOf(c.id);
    return { at: s.from, length: s.end - s.from, origin: bloomLaneOrigin(this.project, c, moduleId, s.from), tail, rate, stats, parts: [{ at: 0, stats }] };
  };
  /** What Bloom's last render on the host reported. */
  bloomStats = (hostId: string, moduleId: string): BloomStats | null => {
    const set = this.project.sets.find((x) => x.id === hostId);
    const id = set ? set.ids[0] : hostId;
    const st = this.#noiseStats.get(`${id}:${moduleId}`);
    return st && "kind" in st && st.kind === "bloom" ? st : null;
  };
  chorusView = (hostId: string, moduleId: string): ChorusView | null => ({ stats: this.chorusStats(hostId, moduleId) });
  /** Chorus after the owner's Quad Chorus artifact: a clip's lanes run along its audio; a set's
   *  along the set, over all its clips, each drawn where it sits. What the settings alone draw is
   *  worked out once per settings and span. */
  #chorusNeg: { readonly q: ChorusQuad; readonly from: number; readonly length: number; readonly bpm: number; readonly neg: ChorusQuadView["negotiation"] } | null = null;
  chorusQuadView = (hostId: string, moduleId: string, shown?: ChorusQuad): ChorusQuadView | null => {
    const p = this.project;
    const m = hostOf(p, hostId)?.modules.find((x) => x.id === moduleId);
    if (!m || m.kind !== "chorus" || !m.quad) return null;
    // The settings the window shows (a dial while it moves), for what they alone draw.
    const q = shown ?? m.quad;
    const rate = p.rate;
    const statsOf = (clipId: string) => {
      const st = this.#noiseStats.get(`${clipId}:${moduleId}`);
      return st && "kind" in st && st.kind === "chorus-quad" ? st : null;
    };
    const spanOf = (t: Track, c: Clip) => {
      const pieces = fxPieces(p, t, c.id);
      if (pieces.length === 0) return null;
      let from = pieces[0]!.start;
      let end = from;
      for (const x of pieces) {
        if (x.start < from) from = x.start;
        if (x.start + x.length > end) end = x.start + x.length;
      }
      return { from, end };
    };
    let span: { from: number; length: number } | null = null;
    let first: Clip | null = null;
    const parts: { at: number; stats: ReturnType<typeof statsOf> }[] = [];
    const set = p.sets.find((x) => x.id === hostId);
    if (set) {
      const sp = setPieces(p, set);
      if (!sp || sp.to <= sp.from) return null;
      span = chorusSpan(p, moduleId, sp.from, sp.to - sp.from);
      let firstAt = Infinity;
      for (const t of p.tracks) {
        for (const c of t.clips) {
          const s = set.ids.includes(c.id) ? spanOf(t, c) : null;
          if (!s) continue;
          parts.push({ at: s.from - span.from, stats: statsOf(c.id) });
          if (s.from < firstAt) {
            firstAt = s.from;
            first = c;
          }
        }
      }
      parts.sort((a, b) => a.at - b.at);
    } else {
      const c = this.#noiseClip(hostId);
      const t = c && p.tracks.find((x) => x.clips.includes(c));
      const s = c && t ? spanOf(t, c) : null;
      if (!c || !s) return null;
      span = chorusSpan(p, moduleId, s.from, s.end - s.from);
      first = c;
      parts.push({ at: s.from - span.from, stats: statsOf(c.id) });
    }
    const bpm = tempoAt(p, span.from);
    let neg = this.#chorusNeg;
    if (!neg || neg.q !== q || neg.from !== span.from || neg.length !== span.length || neg.bpm !== bpm) {
      let n: ChorusQuadView["negotiation"] = null;
      try {
        n = this.engine.chorusQuadNegotiate(chorusQuadParams(q, p, span, span.from));
      } catch {
        n = null;
      }
      neg = this.#chorusNeg = { q, from: span.from, length: span.length, bpm, neg: n };
    }
    const matchDb = first && fxAutoGain(p, first) ? 20 * Math.log10(fxMatchGain(this.engine, p, first, this.audio)) : null;
    return { at: span.from, length: span.length, rate, bpm, beat: beatAt(p, span.from), stats: parts[0]?.stats ?? null, parts, negotiation: neg.neg, matchDb };
  };
  /** What Chorus's last render on the host reported. */
  chorusStats = (hostId: string, moduleId: string): ChorusStats | null => {
    const set = this.project.sets.find((x) => x.id === hostId);
    const id = set ? set.ids[0] : hostId;
    const st = this.#noiseStats.get(`${id}:${moduleId}`);
    return st && "kind" in st && st.kind === "chorus" ? st : null;
  };
  // ---- Reverb after the owner's Quad Reverb artifact ----
  /** Each aux Reverb's look from its last render, with the settings it was made at. */
  #reverbLooks = new Map<string, { readonly look: ReverbLook; readonly q: QuadReverb }>();
  /** The settings a clip's Reverb look was made at, by clip and module. */
  #reverbFrom = new Map<string, QuadReverb>();
  /** The impulse responses in the Library's Impulses folder, read again when a window opens. */
  impulses: readonly LibraryFile[] = [];
  #impulsesRead: Promise<void> | null = null;
  /** Impulse responses being read, and those not found there, by fingerprint. */
  #impulseLoading = new Set<string>();
  #impulseMissing = new Set<string>();
  /** The Space's picture, by rate and space (display only). */
  #spacePeaks = new Map<string, { readonly peaks: Float64Array; readonly seconds: number } | { readonly peaks: null; readonly message: string }>();

  /** Reverb's window after the Quad Reverb artifact: an aux's Reverb hears the sends over the
   *  whole song; a clip's or set's its audio (a set shows its first clip's render). The engines
   *  spinning are those whose own settings (or the macros) differ from what the look on show was
   *  made at; the status follows the artifact's words. */
  reverbQuadView = (hostId: string, moduleId: string, shown?: QuadReverb): ReverbQuadView | null => {
    const p = this.project;
    const aux = p.auxes.find((a) => a.id === hostId);
    const host = aux ? null : hostOf(p, hostId);
    const m = (aux?.modules ?? host?.modules)?.find((x) => x.id === moduleId);
    if (!m || m.kind !== "reverb" || !m.quadReverb) return null;
    const q = shown ?? m.quadReverb;
    if (!this.#impulsesRead) this.#impulsesRead = this.#readImpulses();
    let look: ReverbLook | null = null;
    let from: QuadReverb | null = null;
    let at = 0;
    let state: RenderState;
    let failed: string | null = null;
    let matchDb: number | null = null;
    if (aux) {
      const got = this.#reverbLooks.get(moduleId);
      look = got?.look ?? null;
      from = got?.q ?? null;
      const node = auxNode(hostId);
      state = this.graph.has(node) ? this.graph.state(node) : "hatched";
      const f = this.#auxFailed.get(hostId);
      if (f && this.graph.has(node) && f.key === this.graph.key(node)) failed = f.message;
    } else {
      const set = p.sets.find((x) => x.id === hostId);
      const clipId = set ? set.ids[0] : hostId;
      const st = clipId ? this.#noiseStats.get(`${clipId}:${moduleId}`) : undefined;
      if (st && "kind" in st && st.kind === "reverb-quad") {
        look = st;
        from = this.#reverbFrom.get(`${clipId}:${moduleId}`) ?? null;
      }
      const t = clipId ? p.tracks.find((x) => x.clips.some((c) => c.id === clipId)) : undefined;
      const c = t && clipId ? t.clips.find((x) => x.id === clipId) : undefined;
      if (t && c) {
        const pieces = fxPieces(p, t, c.id);
        at = pieces.length ? Math.min(...pieces.map((x) => x.start)) : c.start;
        matchDb = fxAutoGain(p, c) ? 20 * Math.log10(fxMatchGain(this.engine, p, c, this.audio)) : null;
      }
      state = this.fxState(hostId) ?? "solid";
      const why = clipId ? this.#fxFailWhy.get(clipId) : undefined;
      if (why && clipId && this.graph.has(clipNode(clipId)) && this.#fxFailed.get(clipId) === this.graph.key(clipNode(clipId))) failed = why;
    }
    const own = (x: QuadReverb, e: number) => JSON.stringify([[x.room, x.hall, x.plate, x.space][e], x.size, x.tone]);
    const busy = [0, 1, 2, 3].map((e) => !failed && (from ? own(q, e) !== own(from, e) : state !== "solid"));
    const names = ["Room", "Hall", "Plate", "Space"].filter((_, e) => busy[e]);
    const pending = state !== "solid" || q !== m.quadReverb;
    const [status, kind]: [string, ReverbQuadView["state"]] = failed
      ? [`Render problem: ${failed}`, "err"]
      : names.length
        ? [`Rendering ${names.join(", ")}…`, "busy"]
        : pending
          ? ["Updating…", "busy"]
          : !look
            ? ["Rendering first mix…", "busy"]
            : ["Ready", "ok"];
    return { on: aux ? "aux" : "clip", rate: p.rate, look, at, busy, status, state: kind, space: this.#spaceOf(q), impulses: this.impulses, matchDb };
  };

  /** The Space's response as the artifact's quadrant draws it: 300 peaks of its captured
   *  response (a file's first 12 s), or why there are none yet. */
  #spaceOf(q: QuadReverb): ReverbQuadView["space"] {
    const rate = this.project.rate;
    const sp = q.space;
    let key: string;
    let file: readonly [EngineBuffer, EngineBuffer] | undefined;
    if (sp.lib === "file") {
      const f = sp.file;
      if (!f) return { peaks: null, message: "Choose an impulse response from the Library's Impulses folder." };
      const a = this.audio.get(impulseSourceId(f.fingerprint));
      if (!a) {
        if (this.#impulseMissing.has(f.fingerprint)) return { peaks: null, message: `${f.name} is not in the Library's Impulses folder.` };
        if (!this.#impulseLoading.has(f.fingerprint)) void this.#loadImpulses();
        return { peaks: null, message: "Loading impulse response…" };
      }
      key = `${rate}|file|${f.fingerprint}`;
      file = [a.channels[0]!, a.channels[1] ?? a.channels[0]!];
    } else key = `${rate}|${sp.lib}`;
    let got = this.#spacePeaks.get(key);
    if (!got) {
      try {
        got = this.engine.reverbQuadSpacePeaks(file ? REVERB_Q_FILE : QUAD_SPACES.indexOf(sp.lib as (typeof QUAD_SPACES)[number]), rate, file);
      } catch (e) {
        got = { peaks: null, message: e instanceof Error ? e.message : String(e) };
      }
      this.#spacePeaks.set(key, got);
    }
    return got;
  }

  /** List the Library's impulse responses for the Space's menu. */
  async #readImpulses(): Promise<void> {
    try {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      this.impulses = await w.impulses();
    } catch {
      this.impulses = [];
    }
    this.#changed();
  }

  /** The impulse responses the project's Reverbs use. */
  #wantedImpulses(p: Project): Map<string, string> {
    const want = new Map<string, string>();
    const add = (ms: readonly Module[]) => {
      for (const m of ms) if (m.kind === "reverb" && m.quadReverb?.space.lib === "file" && m.quadReverb.space.file) want.set(m.quadReverb.space.file.fingerprint, m.quadReverb.space.file.name);
    };
    for (const a of p.auxes) add(a.modules);
    for (const t of p.tracks) for (const c of t.clips) add(c.effects);
    for (const x of p.sets) add(x.effects);
    return want;
  }

  /** Whether a render of these modules waits for an impulse response being read (it is asked for
   *  again when the file is in). */
  #waitsForImpulse(ms: readonly Module[]): boolean {
    return ms.some((m) => m.kind === "reverb" && m.quadReverb?.space.lib === "file" && !!m.quadReverb.space.file && this.#impulseLoading.has(m.quadReverb.space.file.fingerprint));
  }

  /** Put an impulse response's first 12 s (all the Space reads) in the page and the mix worker. */
  #putImpulse(fp: string, channels: readonly Float32Array[]): void {
    const id = impulseSourceId(fp);
    if (this.audio.has(id)) return;
    const n = Math.min(channels[0]!.length, Math.round(12 * this.project.rate));
    const ch = channels.slice(0, 2).map((c) => c.slice(0, n));
    this.audio.set(id, { channels: ch.map((c) => this.engine.load(c)) });
    this.#worker.postMessage({ type: "source", id, channels: ch } satisfies MixRequest);
  }

  /** Read the impulse responses the project's Reverbs use from the Library's Impulses folder (by
   *  content: a renamed file is found), each once. What could not render without one is tried
   *  again when they are in. */
  async #loadImpulses(): Promise<void> {
    const todo = [...this.#wantedImpulses(this.project)].filter(([fp]) => !this.audio.has(impulseSourceId(fp)) && !this.#impulseLoading.has(fp) && !this.#impulseMissing.has(fp));
    if (!todo.length) return;
    for (const [fp] of todo) this.#impulseLoading.add(fp);
    this.#changed();
    let list: LibraryFile[] = [];
    let w: Workspace | null = null;
    try {
      w = this.workspace ?? (this.workspace = await Workspace.private());
      list = await w.impulses();
      this.impulses = list;
    } catch {
      list = [];
    }
    for (const [fp] of todo) {
      const f = list.find((x) => x.fingerprint === fp);
      const dec = f && w ? await w.decode(`Impulses/${f.name}`, this.project.rate) : null;
      this.#impulseLoading.delete(fp);
      if (!f || !dec || !dec.ok) {
        this.#impulseMissing.add(fp);
        continue;
      }
      this.#putImpulse(fp, dec.audio.channels);
    }
    this.#auxFailed.clear();
    this.#fxFailed.clear();
    this.#fxFailWhy.clear();
    this.#scheduleRenders();
    this.#changed();
  }

  /** The Space's menu: an impulse response from the Library's Impulses folder, read first (a file
   *  that cannot be read changes nothing), then chosen as one step, its trim whole. */
  onChooseImpulse = (hostId: string, moduleId: string, file: { readonly name: string; readonly fingerprint: string }): void => {
    void this.#chooseImpulse(hostId, moduleId, file);
  };
  async #chooseImpulse(hostId: string, moduleId: string, file: { readonly name: string; readonly fingerprint: string }): Promise<void> {
    const fp = file.fingerprint;
    if (!this.audio.has(impulseSourceId(fp))) {
      const w = this.workspace ?? (this.workspace = await Workspace.private());
      const dec = await w.decode(`Impulses/${file.name}`, this.project.rate);
      if (!dec.ok) return this.say(dec.reason.replace("the Audio Library", "the Library's Impulses folder"), true);
      this.#impulseMissing.delete(fp);
      this.#putImpulse(fp, dec.audio.channels);
    }
    const p = this.project;
    const name = p.auxes.find((a) => a.id === hostId)?.name ?? hostOf(p, hostId)?.name ?? "";
    this.edit(`Space ${file.name.split("/").pop()} · Reverb · ${name}`, (x) => setQuadReverb(x, hostId, moduleId, { space: { lib: "file", file: { name: file.name, fingerprint: fp }, trimStart: 0, trimEnd: 1 } }));
  }

  /** What playback lets you hear of an aux's Reverb from its window (view state). */
  reverbAudition: ReverbAudition | undefined = undefined;
  onReverbAudition = (aux: string, module: string, mode: ReverbAudition["mode"] | null): void => {
    const next = mode ? { aux, module, mode } : undefined;
    const was = this.reverbAudition;
    if (next?.mode === was?.mode && next?.aux === was?.aux && next?.module === was?.module) return;
    this.reverbAudition = next;
    this.say(!next ? "Playback plays the mix." : next.mode === "original" ? "Playback plays the mix without this aux." : "Playback plays this aux alone: its reverb.");
    this.#changed();
  };

  /** Delay's window: each side's wait as the host's (first) clip resolves it on the tempo map. */
  delayView = (hostId: string, moduleId: string): DelayView | null => {
    const c = this.#noiseClip(hostId);
    const h = hostOf(this.project, hostId);
    const m = h?.modules.find((x) => x.id === moduleId);
    if (!m || m.kind !== "delay") return null;
    const rate = this.project.rate;
    const at = c ? c.start : 0;
    return { rate, left: delaySamples(m.left, this.project, at, rate), right: delaySamples(m.right, this.project, at, rate) };
  };
  /** The Spectral Attenuator's window (after the High-End Tamer artifact): the host's (first)
   *  clip's last render, where its span sits, Match level, the Delta's make-up and the status. */
  spectralView = (hostId: string, moduleId: string): SpectralView | null => {
    const p = this.project;
    const host = hostOf(p, hostId);
    const m = host?.modules.find((x) => x.id === moduleId);
    if (!m || m.kind !== "spectral") return null;
    const set = p.sets.find((x) => x.id === hostId);
    const clipId = set ? set.ids[0] : hostId;
    const st = clipId ? this.#noiseStats.get(`${clipId}:${moduleId}`) : undefined;
    const stats = st && "kind" in st && st.kind === "spectral" ? st : null;
    let at = 0;
    let length = 0;
    let stereo = false;
    let matchDb: number | null = null;
    const t = clipId ? p.tracks.find((x) => x.clips.some((c) => c.id === clipId)) : undefined;
    const c = t && clipId ? t.clips.find((x) => x.id === clipId) : undefined;
    if (t && c) {
      const pieces = fxPieces(p, t, c.id);
      at = pieces.length ? Math.min(...pieces.map((x) => x.start)) : c.start;
      length = pieces.length ? Math.max(...pieces.map((x) => x.start + x.length)) - at : c.length;
      stereo = pieces.some((x) => (this.audio.get(x.source)?.channels.length ?? 1) > 1);
      matchDb = fxAutoGain(p, c) ? 20 * Math.log10(fxMatchGain(this.engine, p, c, this.audio)) : null;
    }
    const state = this.fxState(hostId) ?? "solid";
    const why = clipId ? this.#fxFailWhy.get(clipId) : undefined;
    const failed = why && clipId && this.graph.has(clipNode(clipId)) && this.#fxFailed.get(clipId) === this.graph.key(clipNode(clipId)) ? why : null;
    const [status, kind]: [string, SpectralView["state"]] = failed ? [`Render problem: ${failed}`, "err"] : state === "hatched" ? ["Updating…", "busy"] : state !== "solid" || !stats ? ["Rendering…", "busy"] : ["Ready", "ok"];
    const fresh: SpectralView["fresh"] = failed || !stats ? (state === "solid" || failed ? "none" : "busy") : state === "solid" ? "final" : state === "hatched" ? "stale" : "busy";
    return { stats, at, length, rate: p.rate, stereo, matchDb, deltaDb: 20 * Math.log10(this.#deltaGain(p, hostId, moduleId)), status, state: kind, fresh, tamer: m.tamer?.mode ?? null };
  };
  /** The Delta's make-up gain for a host's module: the High-End Tamer artifact's for a Spectral
   *  Attenuator (up to 12 dB, with what was taken out peaking at 0.9), the Spectrogram Noise
   *  Editor artifact's for the Noise editor (up to 18 dB, the same peak), 6 dB for the others. */
  #deltaGain(p: Project, hostId: string, moduleId: string): number {
    const m = hostOf(p, hostId)?.modules.find((x) => x.id === moduleId);
    if (m?.kind !== "spectral" && m?.kind !== "noise") return 2;
    const set = p.sets.find((x) => x.id === hostId);
    let pk = 0;
    for (const id of set ? set.ids : [hostId]) {
      const st = this.#noiseStats.get(`${id}:${moduleId}`);
      if (st && "kind" in st && st.kind === "spectral") pk = Math.max(pk, st.removedPeak);
      else if (st && !("kind" in st)) pk = Math.max(pk, st.removedPeak);
    }
    return Math.min(this.engine.dbToGain(m.kind === "noise" ? 18 : 12), 0.9 / Math.max(pk, 1e-4));
  }
  #noiseStats = new Map<string, ClipStats>();

  /** The host the context strip's chips act on: the selected set in this tier, or one clip. */
  #chipHost(): string | null {
    const sel = this.view.selectedClips;
    const set = this.project.sets.find((x) => x.tier === this.view.tier && sel.length > 0 && sel.every((id) => x.ids.includes(id)));
    return set ? set.id : sel.length === 1 ? sel[0]! : null;
  }

  /** F or the FX chip (owner's notes, 2026-12-09): the FX card for the selection. One clip, a
   *  take or a set in this tier opens its card; several clips, or a highlighted area, are made a
   *  set first (one step, "Make set"), so every effect works on exactly what is selected. F again
   *  closes the card. */
  fxKey(): void {
    const v = this.view;
    const host = v.area ? null : this.#chipHost();
    // F again on the same selection closes the card; F on a new selection moves the card to it.
    if (this.fxHost && (host === this.fxHost || (!v.area && v.selectedClips.length === 0))) return this.openFx(null);
    if (!v.area && v.selectedClips.length === 0) return this.say("Select clips, a set or an area first: FX works on the selection.", true);
    if (host) return this.openFx(host);
    if (v.area) {
      const a = v.area;
      // An area that exactly covers one clip needs no cut, and so no undo step.
      const probe = fxHostFromArea(this.project, a.first, a.last, a.from, a.to, v.tier);
      if (!probe.ok && probe.reason.startsWith("NOCUT:")) {
        const id = probe.reason.slice(6);
        this.view = { ...this.view, area: null, selectedClips: [id] };
        return this.openFx(id);
      }
      let id = "";
      let tier = v.tier;
      const r = this.history.apply("Cut for FX", (q) => {
        const e = fxHostFromArea(q, a.first, a.last, a.from, a.to, v.tier);
        if (e.ok) {
          id = e.id ?? "";
          tier = e.tier ?? v.tier;
        }
        return e;
      }, now());
      if (!r.ok) return this.say(r.reason, true);
      const set = this.project.sets.find((x) => x.id === id);
      this.view = { ...this.view, area: null, tier: set ? tier : this.view.tier, selectedClips: set ? set.ids : [id] };
      this.#prune();
      this.openFx(id);
      this.say(set ? `${set.name} holds the highlighted area: its FX run on exactly that. ⌘Z undoes the cut.` : "The highlighted part is its own clip now: its FX run on exactly that. ⌘Z undoes the cut.");
      return;
    }
    this.makeSet();
    this.namingSet = null;
    const made = this.#chipHost();
    if (made && this.project.sets.some((s) => s.id === made)) {
      this.openFx(made);
      this.say(`${hostOf(this.project, made)?.name ?? "The set"} holds the selection: its FX run on exactly that. ⌘Z undoes the set.`);
    }
  }

  /** + Tape start or + Tape stop on the FX card: one effect at the edge picked. One step. */
  addTapeFx(edge: "start" | "stop"): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    if (!h) return this.say("Select a clip or a set first.", true);
    if (h.modules.length > 0) return this.say(`Render or discard ${h.modules.map((m) => MODULE_NAMES[m.kind]).join(" + ")} first: one effect at a time is tried on the selection.`, true);
    let id = "";
    // A tape start or stop runs over the whole selection (owner's notes, 2026-12-10): from rest
    // at its start to full speed at its end, or from full speed to rest.
    const span = this.#hostSpan(h.id);
    const ms = span ? Math.max(1, Math.min(TAPE_RENDER_MAX_MS, Math.round(((span.to - span.from) * 1000) / this.project.rate))) : 500;
    const r = this.history.apply(`Add Tape ${edge} · ${h.name}`, (q) => {
      const e = addTape(q, h.id, edge);
      if (!e.ok) return e;
      id = e.id!;
      const t = setTape(e.project, h.id, id, edge === "start" ? { startMs: ms } : { stopMs: ms });
      return t.ok ? { ...t, id } : e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    this.openFxWindow(id);
    this.say(`Tape ${edge} on ${h.kind} ${h.name}: ${edge === "start" ? "speed and pitch rise from rest" : "speed and pitch fall to rest"} over the whole selection. Render puts it in.`);
  }

  /** The FX card's Reversed entry: plays the selection forwards again. One step. */
  removeReverse(): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    const m = h?.modules.find((x) => x.kind === "reverse");
    if (!h || !m) return;
    const r = this.history.apply(`Forwards again · ${h.name}`, (q) => removeModule(q, h.id, m.id), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    this.say(`${h.name} plays forwards again.`);
  }

  /** Choose the original take or the processed one for the FX card's host, or the selection's
   *  host (the context strip's Take chip toggles). One step. */
  chooseOriginal(original?: boolean): void {
    const v = this.view;
    const id = this.fxHost ?? this.#chipHost() ?? (v.selectedClips.length === 1 ? v.selectedClips[0]! : null);
    const h = id ? hostOf(this.project, id) : null;
    if (!h) return this.say("Select a processed clip or set first.", true);
    const want = original ?? !h.original;
    const r = this.history.apply(`${want ? "Original take" : "Take with FX"} · ${h.name}`, (q) => chooseOriginal(q, h.id, want), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    this.say(want ? `${h.name} plays the original; its effects are kept for when you switch back.` : `${h.name} plays with its effects again.`);
  }

  /** Auto-gain for the selection's effects (owner's notes, 2026-12-10): on unless switched off on
   *  the FX card, where it is one step. What is tried and what is rendered are matched alike. */
  setFxAutoGain(on: boolean): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    if (!h) return this.say("Select clips, a set or an area and press F first.", true);
    if (h.autoGain === on) return;
    const r = this.history.apply(`Auto-gain ${on ? "on" : "off"} · ${h.name}`, (q) => {
      const e = withHostAutoGain(q, h.id, on);
      return { ok: true, project: { ...e, version: e.version + 1 } };
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.say(on ? "Auto-gain on: the effect is matched to the selection's own loudness, so it never sounds better only for being louder." : "Auto-gain off: the effect keeps the level it gives.");
    this.#changed();
  }

  /** Render the FX card's draft into the channels (owner's notes, 2026-12-10): the processed
   *  selection is written to a new file in the channel's Library folder and put in over exactly
   *  the selection as a take; the original is the take underneath (↑ ↓). One step. */
  async renderFx(draft?: (q: Project) => Edit, hostId?: string): Promise<void> {
    const host = hostId ?? this.fxHost;
    if (!host) return this.say("Select clips, a set or an area and press F first.", true);
    // A tool with no settings (Reverse, Polarity) is added and rendered in the same step.
    const p = this.project;
    const d = draft ? draft(p) : null;
    if (d && !d.ok) return this.say(d.reason, true);
    const pd = d && d.ok ? d.project : p;
    const h = hostOf(pd, host);
    if (!h || h.modules.length === 0) return this.say("Pick an effect on the FX card first, then Render.", true);
    const fxName = h.modules.map((m) => (m.kind === "tape" ? `Tape ${tapeEdge(m)}` : MODULE_NAMES[m.kind])).join(" + ");
    this.say(`Rendering ${fxName}…`);
    let made: ReturnType<typeof renderFxSelection>;
    try {
      made = renderFxSelection(this.engine, pd, h.id, this.audio);
    } catch (e) {
      return this.say(`${fxName} could not be rendered: ${e instanceof Error ? e.message : String(e)} Nothing changed.`, true);
    }
    if (made.length === 0) return this.say("The selection holds no audio to render. Nothing changed.", true);
    const ws = this.workspace ?? (this.workspace = await Workspace.private());
    const files: { trackId: string; name: string; path: string; fingerprint: string; length: number; channels: number; origin: number; spans: { from: number; to: number }[]; audio: Float32Array<ArrayBuffer>[] }[] = [];
    for (const m of made) {
      const t = p.tracks.find((x) => x.id === m.trackId);
      if (!t) continue;
      const stem = `${t.name} · ${fxName}`.replace(/[\\/:*?"<>|]/g, "-");
      const folder = folderNameProblem(t.name) ? "" : t.name;
      const stereo = m.channels.length > 1;
      const inter = stereo ? interleave(m.channels[0]!, m.channels[1]!) : m.channels[0]!;
      const bytes = wavFile(p.rate, stereo ? 2 : 1, 32, new Uint8Array(inter.buffer, inter.byteOffset, inter.byteLength));
      const imp = await ws.import(new File([bytes], `${stem}.wav`, { type: "audio/wav" }), folder);
      if (!imp.ok) return this.say(`${imp.reason} Nothing changed.`, true);
      files.push({ trackId: t.id, name: stem, path: imp.file.name, fingerprint: imp.file.fingerprint, length: m.channels[0]!.length, channels: m.channels.length, origin: m.origin, spans: [...m.spans], audio: [...m.channels] });
    }
    if (this.project !== p) return this.say("The project changed while rendering, so nothing was put in. The file stays in the Library.", true);
    let ids: readonly string[] = [];
    const r = this.history.apply(`Render ${fxName} · ${h.name}`, (q) => {
      const withDraft = draft ? draft(q) : { ok: true as const, project: q };
      if (!withDraft.ok) return withDraft;
      const e = renderFxInto(withDraft.project, h.id, files);
      if (e.ok) ids = e.ids ?? [];
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    for (const f of files) {
      const src = this.project.pool.find((x) => x.fingerprint === f.fingerprint);
      if (src) this.#loadSource(src.id, f.path, f.audio, src.fingerprint);
    }
    // The effect windows go with the draft; the new takes are selected, ready for the next one.
    this.setWindows(this.windows.filter((w) => w.strip !== h.id));
    this.openFx(null);
    this.view = { ...this.view, area: null, selectedClips: [...ids] };
    const gain = made.flatMap((m) => m.gains).find((g) => g !== 1);
    const matched = gain !== undefined ? ` Auto-gain ${gain >= 1 ? "+" : "−"}${Math.abs(20 * Math.log10(gain)).toFixed(1)} dB.` : "";
    if (this.libraryOpen) void this.refreshLibrary();
    this.say(`Rendered ${fxName} into ${files.map((f) => f.path).join(", ")} and put it in over the selection.${matched} ↑ ↓ swaps the untreated audio back in. ⌘Z undoes.`);
    this.#changed();
  }

  /** The FX card's Discard: the draft effects come off the selection. One step. */
  discardFx(): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    if (!h || h.modules.length === 0) return;
    const r = this.history.apply(`Discard FX · ${h.name}`, (q) => {
      const e = withHostModules(q, h.id, []);
      return { ok: true, project: { ...e, version: e.version + 1 } };
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.setWindows(this.windows.filter((w) => w.strip !== h.id));
    this.say(`${h.name} plays as it was; nothing was rendered.`);
    this.#changed();
  }

  /** The Polarity chip: flipped, or flipped back. One step. */
  togglePolarity(hostId?: string): void {
    const id = hostId ?? this.#chipHost();
    const h = id ? hostOf(this.project, id) : null;
    if (!h) return this.say("Select one clip or a set first.", true);
    // Polarity is rendered into the selection's place, like every FX (owner's notes, 2026-12-10).
    if (!h.modules.some((m) => m.kind === "polarity")) return void this.renderFx((q) => togglePolarity(q, h.id), h.id);
    const was = h.modules.some((m) => m.kind === "polarity");
    const r = this.history.apply(`${was ? "Polarity back" : "Flip polarity"} · ${h.name}`, (q) => togglePolarity(q, h.id), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    this.say(was ? `${h.name} plays with its original polarity again.` : `${h.name} plays inverted: every sample is multiplied by −1.`);
  }

  /** + EQ or + Reverb on the Effects card: one step, and its window opens. */
  addFx(kind: Module["kind"]): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    if (!h) return this.say("Select a clip or a set first.", true);
    if (kind === "tape") return this.addTapeFx("start");
    if (kind === "reverse" || kind === "polarity") return void this.renderFx((q) => (kind === "polarity" ? togglePolarity(q, h.id) : addEffect(q, h.id, kind)));
    if (h.modules.length > 0) return this.say(`Render or discard ${h.modules.map((m) => MODULE_NAMES[m.kind]).join(" + ")} first: one effect at a time is tried on the selection.`, true);
    const name = MODULE_NAMES[kind];
    let id = "";
    const r = this.history.apply(`Add ${name} · ${h.name}`, (q) => {
      const e = addEffect(q, h.id, kind);
      if (e.ok) id = e.id!;
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    // Clip gain is drawn on the clip itself, not in a window (owner's list for version 8).
    if (kind === "gaincurve") return this.say(`A clip gain line is over ${h.name}, flat at 0 dB. Double-click it to add a point, drag a point to shape it, ⌥-drag a segment to bow it. Render puts it in; Discard takes it off.`);
    this.openFxWindow(id);
    this.say(`Trying ${name} on ${h.name.toLowerCase().startsWith(h.kind) ? "" : `${h.kind} `}${h.name}. Render puts it in; Discard takes it off.`);
  }

  /** Open an effect's window beside the Effects card. */
  openFxWindow(moduleId: string): void {
    const host = this.fxHost;
    if (!host) return;
    if (this.windows.some((w) => w.strip === host && w.key === moduleId)) return;
    const tall = hostOf(this.project, host)?.modules.find((m) => m.id === moduleId)?.kind === "noise";
    // One window at a time, large and centred (owner's notes, 2026-12-10).
    this.#closeMenus("window");
    this.setWindows([{ strip: host, key: moduleId }]);
    // The Noise editor plays the selected audio as it opens (owner's notes, 2026-12-09).
    const span = tall ? this.#hostSpan(host) : null;
    if (span && span.to > span.from) {
      if (this.playing) this.stop();
      this.setView({ ...this.view, playhead: span.from });
      // Where the playhead was last set, so Space after the end plays the span again.
      this.#cue = span.from;
      void this.#play(span.from, span.to);
    }
    this.#changed();
  }

  /** Render out-of-date auxes 250 ms after the last change (p. 67), in the worker. */
  #renderPending: Project | null = null;

  #scheduleRenders(): void {
    // Only an edit restarts the 250 ms wait. Redraws while playing (the playhead moving) used to
    // restart it on every frame, so nothing rendered until playback stopped and the Noise editor
    // looked stuck (owner's notes, 2026-12-09).
    if (this.#renderPending === this.project) return;
    this.#renderPending = this.project;
    window.clearTimeout(this.#renderTimer);
    this.#renderTimer = window.setTimeout(() => {
      this.#renderPending = null;
      // The impulse responses the Reverbs use are read first; what needs one waits for it.
      void this.#loadImpulses();
      // Processed clips first: the worker renders in order, so an aux that hears a clip's cache
      // renders after it.
      for (const id of this.graph.staleClips()) {
        const c = this.project.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
        if (!c || !this.audio.has(c.source)) continue; // its audio is still loading; tried again when it arrives
        const key = this.graph.key(clipNode(id));
        if (this.#fxFailed.get(id) === key) continue;
        if (this.#waitsForImpulse(effectsOf(this.project, c))) continue;
        this.graph.clipRendering(id, key);
        this.#worker.postMessage({ type: "clipfx", id: ++this.#job, clip: id, key, project: this.project } satisfies MixRequest);
      }
      // Auto-gain's whole-song measure, once every channel's audio is in, after the processed
      // clips it hears and before the auxes, which hear the channels with it.
      const agKey = autoGainKey(this.project, this.engine.version);
      if (agKey !== null && agKey !== this.#autoGainAsked && this.project.tracks.every((t) => t.clips.every((c) => this.audio.has(c.source)))) {
        this.#autoGainAsked = agKey;
        this.#worker.postMessage({ type: "autogain", id: ++this.#job, key: agKey, project: this.project } satisfies MixRequest);
      }
      // PAN+'s Keep level and Match loudness for Mono and Binaural, once every channel's audio is
      // in; the worker renders what it needs first (the binaural bounces among them).
      // PAN+'s window's figures while it is open: they bring the format's gains too, so the
      // format's own measure is not asked for as well.
      const loaded = this.project.tracks.every((t) => t.clips.every((c) => this.audio.has(c.source)));
      const panKey = this.#panWanted();
      if (panKey !== null && loaded) {
        const format = formatsKey(this.project, this.engine.version);
        const mono = formatsKey({ ...this.project, outFormat: "mono" }, this.engine.version);
        this.#panAsked = panKey;
        this.#panKeys.set(panKey, { format, mono });
        while (this.#panKeys.size > FORMATS_KEPT) this.#panKeys.delete(this.#panKeys.keys().next().value!);
        if (format !== null && !this.#formatsByKey.has(format)) this.#formatsAsked = format;
        this.#worker.postMessage({ type: "panplus", id: ++this.#job, key: panKey, project: this.project } satisfies MixRequest);
      }
      const fmKey = this.#followFormats();
      if (fmKey !== null && loaded) {
        this.#formatsAsked = fmKey;
        this.#worker.postMessage({ type: "formats", id: ++this.#job, key: fmKey, project: this.project } satisfies MixRequest);
      }
      // Smart-rider's analyses, once the channel's audio is in and its processed clips are made.
      for (const strip of this.graph.staleRides()) {
        const t = this.project.tracks.find((x) => x.id === strip);
        if (!t || t.clips.some((c) => !this.audio.has(c.source))) continue;
        const key = this.graph.key(rideNode(strip));
        // A chain or an arrangement read before is there already.
        if (this.#fitRuns.get(strip)?.some((x) => x.key === key)) {
          this.graph.rideState(strip, key, "solid");
          continue;
        }
        if (this.#rideFailed.get(strip) === key) continue;
        this.graph.rideState(strip, key, "progress");
        this.#worker.postMessage({ type: "ride", id: ++this.#job, strip, key, project: this.project } satisfies MixRequest);
      }
      // Send compensation solves, once the channel's audio is in.
      for (const strip of this.graph.staleSendComps()) {
        const t = this.project.tracks.find((x) => x.id === strip);
        if (!t || t.clips.some((c) => !this.audio.has(c.source))) continue;
        const key = this.graph.key(scNode(strip));
        if (this.#solveFailed.get(strip) === key) continue;
        this.graph.scState(strip, key, "progress");
        this.#worker.postMessage({ type: "sendcomp", id: ++this.#job, strip, key, project: this.project } satisfies MixRequest);
      }
      // PAN+'s binaural bounces, once the channel's audio is in.
      for (const strip of this.graph.staleBins()) {
        const t = this.project.tracks.find((x) => x.id === strip);
        if (!t || t.clips.some((c) => !this.audio.has(c.source))) continue;
        const key = this.graph.key(binNode(strip));
        // A render the page still holds for this very recipe (a format round trip) is used again.
        const recipe = binauralKey(this.project, t, this.engine.version);
        if ([this.#bins.get(strip), this.#pendingBins.get(strip)].some((b) => b !== undefined && b.recipe === recipe)) {
          this.graph.binState(strip, key, "solid");
          continue;
        }
        if (this.#binFailed.get(strip) === key) continue;
        this.graph.binState(strip, key, "progress");
        this.#worker.postMessage({ type: "binaural", id: ++this.#job, strip, key, project: this.project } satisfies MixRequest);
      }
      for (const aux of this.graph.staleAuxes()) {
        const key = this.graph.key(auxNode(aux));
        if (this.#auxFailed.get(aux)?.key === key) continue;
        if (this.#waitsForImpulse(this.project.auxes.find((a) => a.id === aux)?.modules ?? [])) continue;
        this.graph.rendering(aux, key);
        this.#worker.postMessage({ type: "render", id: ++this.#job, aux, key, project: this.project } satisfies MixRequest);
      }
      this.#changed();
    }, 250);
  }

  #cacheTimer = 0;

  #onRendered(m: MixReply): void {
    if (m.type === "stats") {
      this.#statsWait.get(m.id)?.(m);
      this.#statsWait.delete(m.id);
      return;
    }
    // With Settings open, its figures follow the renders as they arrive.
    if (this.settingsOpen && m.type !== "progress") {
      window.clearTimeout(this.#cacheTimer);
      this.#cacheTimer = window.setTimeout(() => void this.refreshCache(), 500);
    }
    if (m.type === "progress" || m.type === "exported" || m.type === "stems") return this.#onExport(m);
    if (m.type === "clipfx") return this.#onClipFx(m);
    if (m.type === "ride") return this.#onRide(m);
    if (m.type === "ridepart") {
      this.#smartParts.set(m.strip, { key: m.key, done: m.done, total: m.total ?? SMART_PARTS });
      this.#changed();
      return;
    }
    if (m.type === "fitsave") {
      this.#fitSaves.get(m.id)?.(m);
      this.#fitSaves.delete(m.id);
      return;
    }
    if (m.type === "smartfresh") return this.#onSmartFresh(m);
    if (m.type === "compview") return this.#onCompView(m);
    if (m.type === "rideview") return this.#onRideView(m);
    if (m.type === "eqview") return this.#onEqView(m);
    if (m.type === "eqreadout") return this.#onEqReadout(m);
    if (m.type === "satloud") return this.#onSatLoud(m);
    if (m.type === "binaural") return this.#onBin(m);
    if (m.type === "sendcomp") return this.#onSendComp(m);
    if (m.type === "autogain") return this.#onAutoGain(m);
    if (m.type === "formats") return this.#onFormats(m);
    if (m.type === "panplus") return this.#onPanPlus(m);
    if (m.type === "master") return this.#onMaster(m);
    if (m.type === "meqref") return this.#onMeqRef(m);
    if (m.type === "metrics") return this.#onMetrics(m);
    if (m.type === "metricsref") return this.#onMetricsRef(m);
    if (m.type === "mixloud") return this.#onMixLoud(m);
    if (m.type === "xmatch") return this.#onXMatch(m);
    if (m.type === "keyed") return this.#onKeyed(m);
    if (m.type === "failed") {
      // Not asked again at this recipe; its window says why.
      if (this.graph.has(auxNode(m.aux)) && this.graph.key(auxNode(m.aux)) === m.key) {
        this.#auxFailed.set(m.aux, { key: m.key, message: m.message });
        this.graph.auxFailed(m.aux, m.key);
      }
      this.say(`The aux could not be rendered: ${m.message}`, true);
      this.#changed();
      return;
    }
    if (this.graph.rendered(m.aux, m.key)) {
      // The Reverb window's look follows the render at once, even while the new audio waits.
      const aux = this.project.auxes.find((a) => a.id === m.aux);
      for (const [mid, look] of m.looks) {
        const rv = aux?.modules.find((x) => x.id === mid);
        if (rv?.kind === "reverb" && rv.quadReverb) this.#reverbLooks.set(mid, { look, q: rv.quadReverb });
      }
      for (const mid of this.#reverbLooks.keys()) if (!this.project.auxes.some((a) => a.modules.some((x) => x.id === mid))) this.#reverbLooks.delete(mid);
      // Swapping buffers mid-playback would click, so a new render waits for the next start
      // (the 40 ms crossfade, p. 67, is logged in docs/spec/gaps.md).
      if (this.playing) this.#pendingAux.set(m.aux, { l: m.l, r: m.r });
      else this.auxAudio.set(m.aux, { l: m.l, r: m.r });
      this.#changed();
    }
  }

  static async start(): Promise<Session> {
    const module = await compileEngine();
    const s = new Session(Engine.fromModule(module), module, createProject(PROJECT_RATE));
    await s.#boot();
    return s;
  }

  get project(): Project {
    return this.history.project;
  }

  /** What playback renders: the project, or the drag in progress. */
  get heard(): Project {
    const p = this.#preview ?? this.history.project;
    if (!this.#panHold || formatOf(p) === "mono") return p;
    // Hold for mono: the same project heard as its Mono bounce (one object while it holds, so
    // what is cached by project stays).
    if (this.#heldFor?.[0] !== p) this.#heldFor = [p, { ...p, outFormat: "mono" }];
    return this.#heldFor[1];
  }

  preview(p: Project | null): void {
    if (p && this.#paramRide(p)) return;
    if (!p && this.#hand?.includes(":param:")) {
      // The hand let go of a ridden control: Touch returns to the lane, Latch holds.
      this.#hand = null;
      if (this.rideMode !== "latch") this.#preview = null;
      return;
    }
    this.#preview = p && this.deskLinked.size > 1 ? this.#linkedChange(this.project, p) : p;
  }

  setRoom(room: "deck" | "desk" | "automation"): void {
    this.room = room;
    this.#changed();
  }

  /** Strips moving together (owner's list for version 8, linked faders for a selection, after
   *  Pro Tools): ⇧-click strips on the Desk to add them; a fader, mute or solo on one moves them
   *  all by the same amount in one step. A plain click on a strip ends the link. */
  deskLinked: ReadonlySet<string> = new Set();

  selectStrip(id: string | null, add = false): void {
    if (add && id && id !== MASTER_ID) {
      const next = new Set(this.deskLinked.size ? this.deskLinked : this.deskSelected && this.deskSelected !== MASTER_ID ? [this.deskSelected] : []);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      this.deskLinked = next.size > 1 ? next : new Set();
      if (this.deskLinked.size > 1) this.say(`${this.deskLinked.size} strips linked: a fader, mute or solo on one moves them all by the same amount. Click a strip without ⇧ to unlink.`);
    } else if (!add && this.deskLinked.size && id && !this.deskLinked.has(id)) this.deskLinked = new Set();
    this.deskSelected = id;
    this.#changed();
  }

  /** A change on one linked strip, given to all of them: the fader by the same dB, mute and solo
   *  to the same state. The project unchanged when no linked strip changed. */
  #linkedChange(before: Project, next: Project): Project {
    if (this.deskLinked.size < 2) return next;
    const all = (q: Project) => [...q.tracks, ...q.auxes, ...(q.groups ?? [])];
    const moved = all(next).find((t) => this.deskLinked.has(t.id) && all(before).some((b) => b.id === t.id && (b.gain !== t.gain || b.mute !== t.mute || b.solo !== t.solo)));
    if (!moved) return next;
    const was = all(before).find((b) => b.id === moved.id)!;
    const ddb = was.gain !== moved.gain ? gainToDb(moved.gain) - gainToDb(was.gain) : 0;
    const put = (t: Track): Track => {
      if (!this.deskLinked.has(t.id) || t.id === moved.id) return t;
      const old = all(before).find((b) => b.id === t.id) ?? t;
      const db = Math.min(FADER_MAX_DB, Math.max(FADER_MIN_DB, gainToDb(old.gain) + ddb));
      return { ...t, gain: ddb !== 0 ? dbToGain(db) : t.gain, mute: was.mute !== moved.mute ? moved.mute : t.mute, solo: was.solo !== moved.solo ? moved.solo : t.solo };
    };
    return { ...next, tracks: next.tracks.map(put), auxes: next.auxes.map(put), ...(next.groups ? { groups: next.groups.map(put) } : {}) };
  }

  /** Add a channel, group bus or aux on the Desk (its + or N), one step, and select the new strip
   *  (the Desk artifact's addStrip). Returns its id, or null when it was refused. */
  /** One search for everything (version 8): go where a search result points. A strip is
   *  selected on the Desk; a module's window opens; a lane opens in Automation; an action runs. */
  goTo(place: SearchPlace): void {
    if (place.kind === "action") {
      const a = place.action;
      if (a === "export") return this.exportOpen ? undefined : this.toggleExport();
      if (a === "save") return this.openSaveDialog();
      if (a === "projects") return void this.toggleProjects(true);
      if (a === "library") return this.toggleLibrary(true);
      if (a === "history") return this.toggleHistory();
      if (a === "settings") return this.toggleSettings(true);
      if (a === "faq") return this.toggleFaq(true, null);
      if (a === "new-channel" || a === "new-aux" || a === "new-group") {
        this.setRoom("desk");
        this.addStrip(a === "new-channel" ? "channel" : a === "new-aux" ? "aux" : "group");
        return;
      }
      if (a === "desk" || a === "deck" || a === "automation") return this.setRoom(a);
      return;
    }
    const strip = allStrips(this.project).find((t) => t.id === place.strip);
    if (!strip) return this.say("That is no longer in the project.", true);
    if (place.kind === "lane") {
      this.setRoom("automation");
      this.selectStrip(strip.id);
      if (this.project.tracks.some((t) => t.id === strip.id)) this.setView({ ...this.view, selectedTrack: strip.id });
      return this.say(`${strip.name}'s lanes, in Automation.`);
    }
    this.setRoom("desk");
    this.selectStrip(strip.id);
    if (place.kind === "module") {
      const m = strip.modules.find((x) => x.id === place.module);
      if (!m) return this.say("That module is no longer on the strip.", true);
      this.setWindows([{ strip: strip.id, key: m.id }]);
      return this.say(`${MODULE_NAMES[m.kind]} on ${strip.name}.`);
    }
    this.say(`${strip.name} is selected on the Desk.`);
  }

  addStrip(kind: "channel" | "group" | "aux"): string | null {
    const before = new Set(allStrips(this.project).map((t) => t.id));
    this.edit(kind === "channel" ? "Add channel" : kind === "group" ? "Add group bus" : "Add aux", (p) => (kind === "channel" ? addChannel(p) : kind === "group" ? addGroup(p) : addAux(p)));
    const id = allStrips(this.project).find((t) => !before.has(t.id))?.id ?? null;
    if (id) this.selectStrip(id);
    return id;
  }

  /** The Desk's strips in the order ← and → walk them (the Desk artifact): the channels, the
   *  master, the group buses, the auxes. */
  deskOrder(): readonly string[] {
    const p = this.project;
    return [...p.tracks.map((t) => t.id), MASTER_ID, ...groupsOf(p).map((t) => t.id), ...p.auxes.map((t) => t.id)];
  }

  /** ← or → on the Desk: select the strip before or after the selected one, or the first strip
   *  when none is selected. Returns the strip now selected. */
  stepStrip(dir: 1 | -1): string | null {
    const order = this.deskOrder();
    const i = this.deskSelected === null ? -1 : order.indexOf(this.deskSelected);
    const next = order[i < 0 ? 0 : Math.min(order.length - 1, Math.max(0, i + dir))] ?? null;
    if (next !== this.deskSelected) this.selectStrip(next);
    return next;
  }

  /** ↑, ↓ and 0 on the Desk (the Desk artifact): move the selected strip's fader by `by` dB, or set
   *  it to 0 dB when `by` is null. Each press is one step; at the end of its travel nothing moves. */
  deskFaderKey(by: number | null): void {
    const id = this.deskSelected;
    // On the faders' 0.1 dB grid, without the binary float's tail.
    const grid = (v: number) => Number((Math.round(v * 10) / 10).toFixed(10));
    if (id === MASTER_ID) {
      const now = grid(gainToDb(masterOf(this.project).gain));
      // The master fader goes to +12 dB (setMasterGainDb says why when it stops lower).
      const next = by === null ? 0 : Math.min(12, Math.max(FADER_MIN_DB, grid(now + by)));
      if (next !== now) this.edit("Fader · Master", (p) => setMasterGainDb(p, next));
      return;
    }
    const t = allStrips(this.project).find((x) => x.id === id);
    if (!t) return this.say("Select a strip first: click it, or press ← or →.", true);
    if (this.armed.has(t.id) && this.playing) return this.say(`The fader of ${t.name} is armed: while it plays, your hand rides it. Stop playback to set it with the keys.`, true);
    // An automated fader steps from where its lane has it now, as its own keys do.
    const now = grid(laneDbAt(activePoints(t), this.view.playhead) ?? gainToDb(t.gain));
    const next = by === null ? 0 : Math.min(FADER_MAX_DB, Math.max(FADER_MIN_DB, grid(now + by)));
    if (next !== now) this.edit(`Fader · ${t.name}`, (p) => setFaderDb(p, t.id, next));
  }

  setWindows(next: readonly DeskWindow[]): void {
    // One menu at a time (owner's notes, 2026-12-10): a window that opens closes the others, the
    // Library and History with them.
    const opened = next.filter((w) => !this.windows.some((o) => o.strip === w.strip && o.key === w.key));
    // A window that opens lists the Library's impulse responses afresh (Reverb's Space menu), and
    // its References folder (the Master EQ's "+ Add a track").
    if (opened.length) {
      this.#impulsesRead = null;
      this.#meqFilesRead = null;
    }
    if (opened.length) {
      next = [opened[opened.length - 1]!];
      this.libraryOpen = false;
      this.historyOpen = false;
    }
    this.windows = next;
    // Hold for mono belongs to PAN+'s window: closing the last one lets go of it.
    if (this.#panHold && !this.#panOpen) this.#panHold = false;
    // PAN+'s figures are measured while its window is open, so opening it asks for them.
    if (this.#panWanted() !== null) this.#scheduleRenders();
    // Closing the Noise editor's (or Bloom's) window ends its audition.
    const a = this.noiseAudition;
    if (a && !next.some((w) => w.strip === a.host && w.key === a.module)) {
      this.noiseAudition = undefined;
      this.#freeResonance();
    }
    // And closing a Compressor's window (or an EQ's, whose Bypass and Delta are the same) its
    // Original; closing the EQ's its Listen and its Solo.
    const ca = this.compAudition;
    if (ca && !next.some((w) => w.strip === ca.strip && w.key === ca.module)) this.compAudition = undefined;
    const el = this.eqListen;
    if (el && !next.some((w) => w.strip === el.strip && w.key === el.module)) this.eqListen = undefined;
    const es = this.eqSolo;
    if (es && !next.some((w) => w.strip === es.strip && w.key === es.module)) this.eqSolo = undefined;
    // Closing the Master EQ's window ends its Original and What changed; closing the Maximizer's
    // its Original, What changed and Match loudness when comparing.
    if (this.meqAudition && !next.some((w) => w.strip === MASTER_ID && masterOf(this.project).modules.some((m) => m.id === w.key && m.kind === "meq"))) this.meqAudition = undefined;
    if (this.maxAudition && !next.some((w) => w.strip === MASTER_ID && masterOf(this.project).modules.some((m) => m.id === w.key && m.kind === "maximizer"))) this.maxAudition = undefined;
    // And closing Master Metrics' its Reference: the mix plays again.
    if (this.#metHear === "ref" && !this.#metricsOpen(next)) {
      this.#metHear = "mix";
      this.#metVer++;
    }
    if (this.#loopSpan && !next.some((w) => w.strip === this.#loopSpan!.strip)) this.onLoopSpan(this.#loopSpan.strip, null);
    // Closing the fitted Smart-rider's window plays the rider again and lets its dials go.
    if (this.#fitCompared && !next.some((w) => w.strip === this.#fitCompared && this.project.tracks.find((t) => t.id === w.strip)?.modules.some((m) => m.id === w.key && m.kind === "rider"))) {
      this.#fitBefore = null;
      this.#fitCompared = null;
      this.#fitDials = null;
    }
    // So does closing Smart-rider's window its B or D.
    const ra = this.riderAudition;
    if (ra && !next.some((w) => w.strip === ra.strip && this.project.tracks.find((t) => t.id === ra.strip)?.modules.some((m) => m.id === w.key && m.kind === "rider"))) this.riderAudition = undefined;
    this.#changed();
  }

  /** The compressor's gain change at a module position on a strip, from the live chain. */
  compGain = (trackId: string, index: number): number => this.#chains?.compGain(trackId, index) ?? 0;

  /** The gain auto-gain applies after a live module now, in dB (owner's notes, 2026-12-10). */
  /** The auto-gain a module window shows: what is applied while playing, otherwise the value
   *  measured for its setting (owner's notes, 2026-12-10). */
  autoGainDb = (trackId: string, index: number): number => {
    if (this.playing && this.#chains) return this.#chains.autoGainDb(trackId, index);
    const t = [...this.project.tracks, ...this.project.auxes, ...(this.project.groups ?? [])].find((x) => x.id === trackId);
    const m = t?.modules.filter((x) => !isRendered(x))[index];
    const v = m ? this.#autoGains.get(m.id) : undefined;
    return m && v && v.sig === autoGainSig(m) ? v.db : (this.#chains?.autoGainDb(trackId, index) ?? 0);
  };

  subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  #changed(): void {
    this.#applyMonitor();
    this.#ensureMagic();
    const marked = this.graph.sync(this.project);
    this.#syncSmart();
    this.#syncFit();
    this.#ensureFx();
    if (marked.length) this.#scheduleRenders();
    this.#checkMaster();
    this.#checkMetrics();
    if (this.project !== this.#watched) {
      this.#watched = this.project;
      // K's marker belongs to the grid it was shown on (owner's list, 2026-12-19: "1.1 already
      // falls on that hit" stayed up after the timeline was reset). Any change to the project
      // takes it down, with its refusal.
      if (this.tempoK && this.#kProject !== this.project) {
        const why = this.tempoK.why;
        this.tempoK = null;
        if (why && this.status.refusal && this.status.text === why) this.status = { text: "", refusal: false, n: this.status.n + 1 };
      }
      // A step was taken: an earlier refusal no longer applies (one said with the step stays).
      if (this.status.refusal && this.#refusedOn !== this.project) this.status = { text: "", refusal: false, n: this.status.n + 1, ms: 1 };
      this.#scheduleAutosave();
      // A file deleted with a step follows the step through undo and redo.
      if (this.#trashed.size) void this.#reconcileTrash();
      // A live module's edit (a Compressor added or changed) marks nothing to render, but
      // auto-gain's whole-song measure follows it, so the window's number is the measured gain.
      // So does PAN+'s measure for the format (a format change marks nothing either); a measure
      // the page has kept plays at once.
      const fmAsk = this.#followFormats();
      if (!marked.length && (fmAsk !== null || this.#panWanted() !== null || autoGainKey(this.project, this.engine.version) !== this.#autoGainAsked)) this.#scheduleRenders();
    }
    this.version++;
    for (const fn of this.#listeners) fn();
  }

  say(text: string, refusal = false, ms?: number): void {
    this.status = { text, refusal, n: this.status.n + 1, ...(ms ? { ms } : {}) };
    this.#refusedOn = this.project;
    // A refusal stays up 6 s at most (Nielsen review of revision 4, H1: errors stayed up for
    // good); the next action, a new selection or Esc take it down sooner.
    if (refusal) {
      const n = this.status.n;
      setTimeout(() => this.status.n === n && this.clearRefusal(), REFUSAL_MS);
    }
    this.#changed();
  }

  /** Take a refusal off the status line (it has been read, or something else happened). */
  clearRefusal(): void {
    if (!this.status.refusal) return;
    this.status = { text: "", refusal: false, n: this.status.n + 1, ms: 1 };
    this.#changed();
  }

  setView(next: DeckView): void {
    const before = this.view;
    this.view = next.pps === -1 ? { ...next, pps: fitPps(this.project.rate, viewLength(this.project), this.width) } : next;
    if (before.selectedClips !== this.view.selectedClips || before.area !== this.view.area) {
      if (this.fxHost) this.#followFx();
      this.seam = null;
      if (this.status.refusal) this.status = { text: "", refusal: false, n: this.status.n + 1, ms: 1 };
    }
    // Picking another channel is a new selection too: an earlier refusal no longer applies.
    if (before.selectedTrack !== this.view.selectedTrack && this.status.refusal) this.status = { text: "", refusal: false, n: this.status.n + 1, ms: 1 };
    this.#changed();
  }

  /** The FX card follows the selection (owner's notes, 2026-12-10: Polarity went to the original
   *  clip rather than the selected copy): a newly selected clip, take or set takes the card over;
   *  an empty selection, an area or several loose clips close it (F makes them a set). While an
   *  effect is being tried, the card stays with it until Render or Discard. */
  #followFx(): void {
    const h = this.fxHost ? hostOf(this.project, this.fxHost) : null;
    if (h && h.modules.length > 0) return;
    const host = this.view.area ? null : this.#chipHost();
    if (host === this.fxHost) return;
    this.openFx(host && hostOf(this.project, host) ? host : null);
  }

  /** One named step. A refusal changes nothing and says why. */
  edit(label: string, edit: (p: Project) => Edit, select?: readonly string[]): string | null {
    // A change to an armed module parameter while playing is a ride, never a step.
    if (this.playing && [...this.armed].some((k) => k.includes(":param:"))) {
      const r = edit(this.project);
      if (r.ok && this.#paramRide(r.project)) {
        this.#hand = null;
        if (this.rideMode !== "latch") this.#preview = null;
        return null;
      }
    }
    this.#preview = null;
    const linked = this.deskLinked.size > 1;
    const r = this.history.apply(linked ? label.replace(/ · [^·]+$/, (x) => (/^(Fader|Mute|Unmute|Solo|Unsolo)\b/.test(label) ? ` · ${this.deskLinked.size} linked strips` : x)) : label, linked ? (p) => {
      const e = edit(p);
      return e.ok ? { ...e, project: this.#linkedChange(p, e.project) } : e;
    } : edit, now());
    if (!r.ok) {
      this.say(r.reason, true);
      return null; // already said
    }
    if (select) this.view = { ...this.view, selectedClips: select };
    this.#prune();
    this.say(`${label}. ⌘Z undoes.`);
    return null;
  }

  /** Drop selections that no longer exist (after undo, a delete or a switch). */
  #prune(): void {
    const ids = new Set(this.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    const sel = this.view.selectedClips.filter((id) => ids.has(id));
    const area = this.view.area && this.view.area.last < this.project.tracks.length ? this.view.area : null;
    if (sel.length !== this.view.selectedClips.length || area !== this.view.area) this.view = { ...this.view, selectedClips: sel, area };
    const all = allStrips(this.project);
    const strips = new Set(all.map((t) => t.id));
    const fxLive = (w: DeskWindow) => hostOf(this.project, w.strip)?.modules.some((m) => m.id === w.key) ?? false;
    const wins = this.windows.filter((w) => (w.strip === MASTER_ID && masterOf(this.project).modules.some((m) => m.id === w.key)) || fxLive(w) || (strips.has(w.strip) && (w.key === "utility" || w.key === "pan" || w.key === "send" || all.some((t) => t.id === w.strip && t.modules.some((m) => m.id === w.key)))));
    if (wins.length !== this.windows.length) this.windows = wins;
    if (this.fxHost && !hostOf(this.project, this.fxHost)) this.fxHost = null;
    if (this.deskSelected && this.deskSelected !== MASTER_ID && !strips.has(this.deskSelected)) this.deskSelected = null;
  }

  undo(): void {
    const r = this.history.undo();
    this.#prune();
    if (r.ok) this.say(`Undid ${r.label}.`);
    else this.say(r.reason, true);
  }

  redo(): void {
    const r = this.history.redo();
    this.#prune();
    if (r.ok) this.say(`Redid ${r.label}.`);
    else this.say(r.reason, true);
  }

  toggleHistory(): void {
    this.historyOpen = !this.historyOpen;
    if (this.historyOpen) this.#closeMenus("history");
    this.#changed();
  }

  /** Switch one edit off or on without undoing the ones after it (p. 35). */
  switchEntry(id: string, on: boolean): void {
    const r = this.history.switchEntry(id, on, now());
    this.#prune();
    if (!r.ok) return this.say(r.reason, true);
    if (!on) this.#markTour(14);
    this.historyNote = r.note ? `${r.label}. ${r.note}` : `${r.label}. Later edits kept their effect.`;
    this.say(`${r.label}. ⌘Z undoes.`);
  }

  switchMany(ids: readonly string[], on: boolean): void {
    let last = "";
    for (const id of ids) {
      if (this.history.isOff(id) === !on) continue;
      const r = this.history.switchEntry(id, on, now());
      if (r.ok) last = r.label;
      if (r.ok && !on) this.#markTour(14);
    }
    this.#prune();
    this.historyNote = last ? `Switched ${on ? "on" : "off"} ${ids.length} edits.` : "Nothing to switch.";
    this.say(this.historyNote);
  }

  backTo(id: string): void {
    const r = this.history.backTo(id);
    this.#prune();
    if (r.ok) this.say(`Went back to before ${r.label}. ⇧⌘Z steps forward again.`);
    else this.say(r.reason, true);
  }

  setTrack(trackId: string, patch: Partial<Pick<Track, "mute" | "solo">>): void {
    const t = allStrips(this.project).find((x) => x.id === trackId);
    if (!t) return;
    const label = patch.mute !== undefined ? `${patch.mute ? "Mute" : "Unmute"} · ${t.name}` : `${patch.solo ? "Solo" : "Unsolo"} · ${t.name}`;
    const set = (list: readonly Track[]) => list.map((x) => (x.id === trackId ? { ...x, ...patch } : x));
    this.edit(label, (p) => ({ ok: true, project: { ...p, version: p.version + 1, tracks: set(p.tracks), auxes: set(p.auxes), ...(p.groups ? { groups: set(p.groups) } : {}) } }));
  }

  async useWorkspace(w: Workspace): Promise<void> {
    this.workspace = w;
    this.pendingFolder = null;
    if (w.kind === "folder") await rememberFolder(w.root).catch(() => undefined);
    this.say(`Workspace: ${w.name}. Imports are copied into its AudioLibrary folder once.`);
  }

  // ---- Project files: versions, autosave, history (docs/spec/systems/project.md; pp. 2–3, 11) ----

  /** The open project's name, or null before it is first saved. */
  projectName: string | null = null;
  versionNumber = 0;
  versionFile: string | null = null;
  versionNote = "";
  #savedProject: Project | null = null;
  #watched: Project | null = null;
  #autosaved: Project | null = null;
  autosavedAt: number | null = null;
  #autosaveTimer = 0;
  saveDialog: "first" | "version" | null = null;
  projectsOpen = false;
  projectList: readonly ProjectInfo[] = [];

  /** Import from another project (version 8): the project read for its channels, and the ones
   *  ticked. It is only read; nothing in it changes. */
  importFrom: { readonly name: string; readonly file: string; readonly project: Project; readonly picked: readonly string[] } | null = null;

  async startImport(name: string | null): Promise<void> {
    if (name === null) {
      this.importFrom = null;
      return this.#changed();
    }
    if (name === this.projectName) return this.say("That is the project open now: pick another one to bring channels from.", true);
    const store = await this.#store();
    const info = this.projectList.find((x) => x.name === name);
    const v = info?.versions[info.versions.length - 1];
    if (!v) return this.say(`${name} has no saved version to bring channels from.`, true);
    const text = await store.read(name, v.file);
    const r = text === null ? null : parseProjectFile(text);
    if (!r || !r.ok) return this.say(r ? `${v.file} could not be read: ${r.reason}` : `${v.file} could not be read. Nothing was brought in.`, true);
    if (r.value.project.tracks.length === 0) return this.say(`${v.file} has no channels.`, true);
    this.importFrom = { name, file: v.file, project: r.value.project, picked: r.value.project.tracks.map((t) => t.id) };
    this.#changed();
  }

  pickImport(id: string, on: boolean): void {
    const f = this.importFrom;
    if (!f) return;
    this.importFrom = { ...f, picked: on ? [...f.picked.filter((x) => x !== id), id] : f.picked.filter((x) => x !== id) };
    this.#changed();
  }

  async finishImport(): Promise<void> {
    const f = this.importFrom;
    if (!f) return;
    const n = f.picked.length;
    const r = this.history.apply(`Import ${n} ${n === 1 ? "channel" : "channels"} from ${f.name}`, (q) => importChannels(q, f.project, f.project.tracks.map((t) => t.id).filter((id) => f.picked.includes(id)), f.name), now());
    if (!r.ok) return this.say(r.reason, true);
    this.importFrom = null;
    this.#changed();
    const missing = await this.#loadSources();
    this.say(`Brought in ${n} ${n === 1 ? "channel" : "channels"} from ${f.file}, with their clips, takes, modules, lanes and sends. ${f.name} is unchanged. ⌘Z undoes.${missing ? ` ${missing} audio file${missing > 1 ? "s are" : " is"} missing from the Audio Library; those clips stay silent.` : ""}`);
  }
  /** An autosave newer than the saved version, offered after a crash. */
  restoreOffer: { readonly name: string | null; readonly modified: number; readonly text: string } | null = null;
  /** A remembered workspace folder that needs one Allow click. */
  pendingFolder: FileSystemDirectoryHandle | null = null;

  static readonly AUTOSAVE_MS = 3_000;

  get saveState(): "saved" | "unsaved" | "autosaved" | "empty" {
    const p = this.project;
    if (p === this.#savedProject) return "saved";
    if (this.#savedProject === null && p.tracks.length === 0 && p.auxes.length === 0 && p.pool.length === 0) return "empty";
    return p === this.#autosaved ? "autosaved" : "unsaved";
  }

  async #store(): Promise<ProjectStore> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    return new ProjectStore(w);
  }

  #remember(): void {
    try {
      localStorage.setItem("md-last-session", JSON.stringify({ name: this.projectName, file: this.versionFile }));
    } catch {
      // Private storage refused: Reopen last session is not offered next time.
    }
  }

  static #lastSession(): { name: string | null; file: string | null } | null {
    try {
      const v = JSON.parse(localStorage.getItem("md-last-session") ?? "null") as { name?: unknown; file?: unknown } | null;
      if (!v) return null;
      return { name: typeof v.name === "string" ? v.name : null, file: typeof v.file === "string" ? v.file : null };
    } catch {
      return null;
    }
  }

  async #boot(): Promise<void> {
    const h = await rememberedFolder();
    if (h) {
      if (await hasPermission(h).catch(() => false)) this.workspace = Workspace.fromHandle(h);
      else this.pendingFolder = h;
    }
    if (!this.pendingFolder) await this.#offerRestore();
  }

  /** One click lets the remembered folder in again (Chrome may ask after a restart). */
  async allowFolder(): Promise<void> {
    const h = this.pendingFolder;
    if (!h) return;
    if (!(await askPermission(h).catch(() => false))) return this.say(`Access to ${h.name} was not allowed. Choose the folder again, or keep working in private storage.`, true);
    await this.useWorkspace(Workspace.fromHandle(h));
    await this.#offerRestore();
  }

  async #offerRestore(): Promise<void> {
    const last = Session.#lastSession();
    if (!last) return;
    const store = await this.#store();
    const a = await store.readAutosave(last.name).catch(() => null);
    if (a) {
      this.restoreOffer = { name: last.name, modified: a.modified, text: a.text };
      this.#changed();
    }
  }

  #scheduleAutosave(): void {
    clearTimeout(this.#autosaveTimer);
    if (this.saveState === "saved" || this.saveState === "empty") return;
    this.#autosaveTimer = window.setTimeout(() => void this.#autosave(), Session.AUTOSAVE_MS);
  }

  async #autosave(): Promise<void> {
    const p = this.project;
    if (p === this.#savedProject || p === this.#autosaved) return;
    try {
      const store = await this.#store();
      await store.writeAutosave(this.projectName, JSON.stringify(projectFile(this.projectName ?? "", this.versionNumber, this.versionNote, now(), p)));
      if (this.projectName) await store.writeHistory(this.projectName, JSON.stringify(historyFile(this.history)));
      this.#autosaved = p;
      this.autosavedAt = now();
      this.#remember();
      this.#changed();
    } catch (err) {
      this.fail(storageFailure(err), { what: "the autosave", raw: rawOf(err) });
    }
  }

  /** ⌘S: update the open version, or ask for a name the first time. An older version is never
   *  overwritten: saving over one makes a new version instead. */
  async save(): Promise<void> {
    if (this.projectName === null || this.versionFile === null) {
      this.saveDialog = "first";
      return this.#changed();
    }
    const store = await this.#store();
    const info = await store.info(this.projectName);
    const newest = info?.versions.at(-1)?.number ?? 0;
    if (this.versionNumber < newest) return this.saveVersion("", null, `v${this.versionNumber} is an older version, so this was saved as a new one. `);
    await store.updateVersion(this.projectName, this.versionFile, JSON.stringify(projectFile(this.projectName, this.versionNumber, this.versionNote, now(), this.project)));
    await this.#afterSave(store);
    this.say(`Saved ${this.versionFile}.`);
  }

  /** ⇧⌘S: a new version with an optional note. Versions are never overwritten. */
  async saveVersion(note: string, name: string | null = null, prefix = ""): Promise<void> {
    const store = await this.#store();
    const projectName = this.projectName ?? name?.trim() ?? "";
    if (this.projectName === null) {
      const bad = checkProjectName(projectName);
      if (bad) return this.say(bad, true);
      const info = await store.info(projectName);
      if (info && info.versions.length > 0) return this.say(`A project named ${projectName} already exists. Choose another name.`, true);
    }
    const info = await store.info(projectName);
    const number = (info?.versions.at(-1)?.number ?? 0) + 1;
    const file = versionFileName(projectName, number, note);
    const text = JSON.stringify(projectFile(projectName, number, note.trim(), now(), this.project));
    const refused = await store.writeNewVersion(projectName, file, text);
    if (refused) return this.say(refused, true);
    const wasUntitled = this.projectName === null;
    this.projectName = projectName;
    this.versionNumber = number;
    this.versionFile = file;
    this.versionNote = note.trim();
    this.saveDialog = null;
    if (wasUntitled) await store.deleteAutosave(null);
    await this.#afterSave(store);
    this.say(`${prefix}Saved ${file} as a new version. Older versions are kept.`);
  }

  async #afterSave(store: ProjectStore): Promise<void> {
    await store.writeHistory(this.projectName!, JSON.stringify(historyFile(this.history)));
    await store.deleteAutosave(this.projectName);
    clearTimeout(this.#autosaveTimer);
    this.#savedProject = this.project;
    this.#autosaved = null;
    this.autosavedAt = null;
    this.#remember();
  }

  closeSaveDialog(): void {
    this.saveDialog = null;
    this.#changed();
  }

  openSaveDialog(): void {
    this.saveDialog = this.projectName === null ? "first" : "version";
    this.#changed();
  }

  async toggleProjects(open = !this.projectsOpen): Promise<void> {
    this.projectsOpen = open;
    if (open) this.#closeMenus("projects");
    if (open) await this.#listProjects();
    this.#changed();
  }

  /** The deleted projects, newest first. */
  deletedProjects: readonly string[] = [];

  async #listProjects(): Promise<void> {
    const store = await this.#store();
    this.projectList = await store.list();
    this.deletedProjects = await store.deleted();
  }

  /** Delete a project (owner's notes, 2026-12-21): its folder, with every version, moves to
   *  Projects/.Deleted, where Put back returns it. The Library's audio stays. The project that is
   *  open closes first, and a new one takes its place. */
  async deleteProject(name: string): Promise<void> {
    // What was just edited is saved first, so Put back returns it too.
    if (this.projectName === name) await this.#saveBeforeSwitch();
    if (this.projectName === name) await this.#load(createProject(PROJECT_RATE), null, 0, null, "");
    const why = await (await this.#store()).trash(name);
    await this.#listProjects();
    this.say(why ?? `Deleted ${name}. Put back returns it, from Deleted at the end of the list.`, why !== null);
  }

  async restoreProject(kept: string): Promise<void> {
    const r = await (await this.#store()).restore(kept);
    await this.#listProjects();
    this.say(r.ok ? `Put back ${r.name}.` : r.reason, !r.ok);
  }

  /** Take the deleted projects off the disk. The one deletion nothing brings back. */
  async emptyDeletedProjects(): Promise<void> {
    const n = this.deletedProjects.length;
    const why = await (await this.#store()).emptyDeleted();
    await this.#listProjects();
    this.say(why ?? `${countText(n, "deleted project is", "deleted projects are")} gone for good. The Library's audio stays.`, why !== null);
  }

  /** Switching projects saves first, so there is no "save changes?" question (p. 11). */
  async #saveBeforeSwitch(): Promise<boolean> {
    const st = this.saveState;
    if (st === "saved" || st === "empty") return true;
    if (this.projectName !== null) {
      await this.save();
      return true;
    }
    await this.#autosave();
    return true;
  }

  async newProject(): Promise<void> {
    const had = this.project.tracks.length > 0 || this.history.entries.length > 1;
    await this.#saveBeforeSwitch();
    await this.#load(createProject(PROJECT_RATE), null, 0, null, "");
    // ⌘Z cannot bring the last project back, so say where it is (Nielsen review of revision 4, H3).
    this.say(had ? "New project. The last one was saved: Projects › Reopen last session brings it back. ⌘S names and saves this one." : "New project. ⌘S names and saves it.");
  }

  async openProject(name: string, file: string): Promise<void> {
    if (name === this.projectName && file === this.versionFile && this.saveState === "saved") return this.say(`${file} is already open.`);
    await this.#saveBeforeSwitch();
    const store = await this.#store();
    const text = await store.read(name, file);
    if (text === null) return this.say(`${file} could not be read. Nothing was opened.`, true);
    const r = parseProjectFile(text);
    if (!r.ok) return this.say(r.reason, true);
    await this.#load(r.value.project, name, r.value.number, file, r.value.note);
    const notes: string[] = [];
    const h = await store.readHistory(name);
    if (h) {
      const hr = parseHistory(h, this.project);
      if (hr.ok) this.history = hr.value;
    }
    if (r.migrated.length) notes.push(`Brought forward from format ${r.migrated[0]} to ${this.project.format}; the file on disk is unchanged until you save.`);
    const missing = await this.#loadSources();
    if (missing) notes.push(`${missing} audio file${missing > 1 ? "s are" : " is"} missing from the Audio Library; those clips stay silent.`);
    const info = await store.info(name);
    const auto = info?.autosave ?? null;
    const saved = info?.versions.find((v) => v.file === file)?.modified ?? 0;
    if (auto !== null && auto > saved) {
      const a = await store.readAutosave(name);
      if (a) this.restoreOffer = { name, modified: a.modified, text: a.text };
    }
    this.projectsOpen = false;
    this.#remember();
    this.say(`Opened ${file}.${notes.length ? ` ${notes.join(" ")}` : ""}`);
  }

  /** Restore the autosave offered after a crash, as one step on top of the saved version. */
  async restoreAutosave(): Promise<void> {
    const offer = this.restoreOffer;
    if (!offer) return;
    this.restoreOffer = null;
    const r = parseProjectFile(offer.text);
    if (!r.ok) return this.say(r.reason, true);
    if (offer.name !== null && (this.projectName !== offer.name || this.versionFile === null)) {
      const store = await this.#store();
      const info = await store.info(offer.name);
      const v = info?.versions.find((x) => x.number === r.value.number) ?? info?.versions.at(-1);
      if (v) await this.openProject(offer.name, v.file);
      this.restoreOffer = null;
    }
    const restored = r.value.project;
    if (offer.name === null || this.versionFile === null) {
      await this.#load(restored, null, 0, null, "");
      await this.#loadSources();
      this.say("Restored the autosave. ⌘S names and saves it.");
      return;
    }
    this.history.apply("Restore autosave", () => ({ ok: true, project: restored }), now());
    await this.#loadSources();
    this.say(`Restored the autosave of ${offer.name}. ⌘Z goes back to ${this.versionFile}.`);
  }

  async discardAutosave(): Promise<void> {
    const offer = this.restoreOffer;
    if (!offer) return;
    this.restoreOffer = null;
    const store = await this.#store();
    await store.deleteAutosave(offer.name);
    if (offer.name !== null && this.projectName !== offer.name) {
      const last = Session.#lastSession();
      const info = await store.info(offer.name);
      const v = info?.versions.find((x) => x.file === last?.file) ?? info?.versions.at(-1);
      if (v) return this.openProject(offer.name, v.file);
    }
    this.say("The autosave was discarded.");
  }

  /** Reopen last session: the version that was open last time. */
  async reopenLast(): Promise<void> {
    const last = Session.#lastSession();
    if (!last?.name || !last.file) return this.say("There is no earlier session to reopen.", true);
    await this.openProject(last.name, last.file);
  }

  /** Put a project in place of the current one: view, windows and audio start afresh. */
  async #load(p: Project, name: string | null, number: number, file: string | null, note: string): Promise<void> {
    if (this.playing) this.stop();
    clearTimeout(this.#autosaveTimer);
    for (const a of this.audio.values()) for (const b of a.channels) this.engine.free(b);
    this.audio.clear();
    this.#loadedFp.clear();
    // The worker forgets the other project's files too: ids repeat from project to project.
    this.#worker.postMessage({ type: "forget" } satisfies MixRequest);
    this.#impulseLoading.clear();
    this.#impulseMissing.clear();
    this.#fxFailed.clear();
    this.#fxFailWhy.clear();
    this.#auxFailed.clear();
    this.#reverbLooks.clear();
    this.#reverbFrom.clear();
    this.reverbAudition = undefined;
    // Master Metrics: its readings and its reference were the other project's.
    this.#metrics.clear();
    this.#metricsAsked.clear();
    this.#metricsFailed.clear();
    this.#metricsGen++;
    this.#metRef = null;
    this.#metHear = "mix";
    this.#metMessage = null;
    this.#metVer++;
    this.#magicKeys.clear();
    for (const sid of this.#fxKeys.keys()) this.#worker.postMessage({ type: "drop", id: sid } satisfies MixRequest);
    this.#fxKeys.clear();
    this.peaks.clear();
    this.files.clear();
    this.auxAudio.clear();
    this.#pendingAux.clear();
    this.peaksVersion++;
    this.#preview = null;
    this.history = new History(p);
    this.graph = new ProjectGraph(this.engine.version);
    this.graph.sync(p);
    this.projectName = name;
    this.versionNumber = number;
    this.versionFile = file;
    this.versionNote = note;
    this.#savedProject = file === null ? null : p;
    this.#autosaved = null;
    this.autosavedAt = null;
    this.#watched = p;
    this.view = { ...EMPTY_VIEW, playhead: barOneTime(p), pps: p.tracks.length || viewLength(p) > 0 ? fitPps(p.rate, viewLength(p), this.width) : EMPTY_VIEW.pps };
    this.windows = [];
    this.deskSelected = null;
    this.recArmed = null;
    this.pendingRide = null;
    this.armed = new Set();
    this.#scheduleRenders();
    this.#changed();
  }

  /** Find each source in the Audio Library by its fingerprint and decode it. Returns how many are missing. */
  async #loadSources(): Promise<number> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    let missing = 0;
    for (const s of this.project.pool) {
      if (this.audio.has(s.id) && this.#loadedFp.get(s.id) === s.fingerprint) continue;
      const f = await w.byFingerprint(s.fingerprint);
      const dec = f ? await w.decode(f.name, this.project.rate) : null;
      if (!f || !dec || !dec.ok) {
        missing++;
        continue;
      }
      this.#loadSource(s.id, f.name, dec.audio.channels, s.fingerprint);
    }
    this.peaksVersion++;
    this.#scheduleRenders();
    this.#changed();
    return missing;
  }

  /** Import files: each is copied into the Audio Library once and placed on a new channel, or,
   *  with `takesOf`, joins that channel's takes without being placed (↑ ↓ tries it). */
  /** A MIDI file fills the chord lane (build prompt §13): its chords from bar 1, with
   *  the file's own tempo. It replaces the lane in one step; the file is not kept. */
  async importChords(file: File): Promise<void> {
    const r = readMidi(new Uint8Array(await file.arrayBuffer()));
    if (!r.ok) return this.say(r.reason, true);
    // The song starts on bar 1, after the pre-roll (owner's notes, 2026-12-09).
    const one = barOneTime(this.project);
    // The key lane spells and settles the names (owner's list, 2026-12-19).
    const keyOf = (sec: number) => keyAt(this.project, one + Math.round(sec * this.project.rate));
    // Owner's list, 2026-12-20: chords from stacks and arpeggios on the file's own beats, gaps
    // where in doubt.
    const blocks = chordsFromNotes(r.notes, this.project.rate, keyOf, r.grid).map((b) => ({ ...b, start: b.start + one }));
    if (blocks.length === 0 && r.notes.length === 0 && r.drums > 0) return this.say(`${file.name} holds only drums (MIDI channel 10), which give no chords. Nothing changed.`, true);
    // A file of single notes is a melody: it gets a melody lane of its own (owner's notes,
    // 2026-12-10: melody "should be inputed by MIDI"). Arpeggios are read where notes overlap
    // somewhere in the file (a held or pedalled part); a line where no two notes ever sound
    // together stays a melody (docs/spec/gaps.md).
    const stacked = chordsFromNotes(r.notes, this.project.rate).length > 0;
    if (r.notes.length > 0 && (blocks.length === 0 || !stacked)) return this.#melodyTracks(null, file.name, r.tracks);
    if (blocks.length === 0) return this.say(`${file.name} has no chords: no stretch where two or more notes sound together. Nothing changed.`, true);
    const had = chordsOf(this.project).length;
    const e = this.history.apply(`Import chords · ${file.name}`, (p) => setChords(p, blocks), now());
    if (!e.ok) return this.say(e.reason, true);
    this.view = { ...this.view, lane: "chords" };
    this.say(`${blocks.length} chord${blocks.length === 1 ? "" : "s"} from ${file.name}${had > 0 ? `, in place of the ${had} on the lane` : ""}; stretches in doubt are left empty. ⌘Z undoes.`);
    this.#changed();
  }

  /** A MIDI file on a melody lane (owner's notes, 2026-12-10): its notes, by the file's own tempo,
   *  from bar 1. Fills lane `id`, or with null makes a new lane named after the file. One step. */
  async importMelody(id: string | null, file: File): Promise<void> {
    const r = readMidi(new Uint8Array(await file.arrayBuffer()));
    if (!r.ok) return this.say(r.reason, true);
    if (r.tracks.length === 0) return this.say(`${file.name} has no melody notes${r.drums > 0 ? ": drum tracks (MIDI channel 10) are skipped" : ""}. Nothing changed.`, true);
    this.#melodyTracks(id, file.name, r.tracks);
  }

  /** The MIDI file last put on a melody lane, with its tracks, so another track can be chosen
   *  (the owner's Pitch guide: its Track list). View state; the file is not kept. */
  midiTracks: { readonly lane: string; readonly file: string; readonly tracks: readonly MidiTrack[]; readonly sel: number } | null = null;

  /** A MIDI file as one melody line (the Pitch guide's MIDI import): the track most likely to
   *  carry the tune, the highest note of a chord, a note ending where the next begins, the pitch
   *  bend as fine pitch. Every note can then be moved, tuned in cents and given glides. */
  #melodyTracks(id: string | null, fileName: string, tracks: readonly MidiTrack[]): void {
    const sel = pickMelodyTrack(tracks, this.project.rate);
    const notes = melodyLine(tracks[sel]!.notes, this.project.rate, barOneTime(this.project));
    if (notes.length === 0) return this.say(`${fileName} has no notes long enough for a melody (40 ms or more). Nothing changed.`, true);
    const made = this.#melodyFrom(id, fileName, notes, tracks.length > 1 ? tracks[sel]!.name : null);
    if (made) this.midiTracks = { lane: made, file: fileName, tracks, sel };
    this.#changed();
  }

  /** Put another track of the last MIDI file on its melody lane, in place of its notes. One step. */
  useMidiTrack(i: number): void {
    const m = this.midiTracks;
    const tr = m?.tracks[i];
    if (!m || !tr) return this.say("Open the MIDI file again to choose another of its tracks.", true);
    if (!melodiesOf(this.project).some((l) => l.id === m.lane)) return this.say("That melody lane is no longer in the project.", true);
    const notes = melodyLine(tr.notes, this.project.rate, barOneTime(this.project));
    if (notes.length === 0) return this.say(`Track "${tr.name}" has no notes long enough for a melody. Nothing changed.`, true);
    const e = this.history.apply(`Import MIDI · ${m.file} – ${tr.name}`, (p) => setMelodyNotes(p, m.lane, notes), now());
    if (!e.ok) return this.say(e.reason, true);
    this.midiTracks = { ...m, sel: i };
    this.say(`${notes.length} note${notes.length === 1 ? "" : "s"} from track "${tr.name}" of ${m.file}. ⌘Z undoes.`);
    this.#changed();
  }

  #melodyFrom(id: string | null, fileName: string, notes: readonly MelodyNote[], track: string | null = null): string | null {
    const stem = fileName.replace(/\.[^.]+$/, "").trim().slice(0, MELODY_NAME_MAX);
    let made: string | null = null;
    const label = id ? `Import MIDI · ${fileName}` : `Melody lane · ${stem || nextMelodyName(this.project)}`;
    const e = this.history.apply(label, (p) => {
      if (id) return setMelodyNotes(p, id, notes);
      const a = addMelodyLane(p, stem || nextMelodyName(p), notes);
      if (a.ok && a.id) made = a.id;
      return a;
    }, now());
    if (!e.ok) {
      this.say(e.reason, true);
      return null;
    }
    const lane = id ?? made;
    const name = melodiesOf(this.project).find((m) => m.id === lane)?.name ?? stem;
    if (lane) this.view = { ...this.view, lane: `melody:${lane}` };
    // The first note comes into view; a session with nothing else yet fits the notes.
    const first = notes[0];
    if (first) {
      const pps = projectLength(this.project) === 0 ? fitPps(this.project.rate, viewLength(this.project), this.width) : this.view.pps;
      const span = (this.width / Math.max(1, pps)) * this.project.rate;
      const t0 = first.start < this.view.t0 || first.start > this.view.t0 + span * 0.9 ? Math.max(0, Math.round(first.start - span * 0.1)) : this.view.t0;
      this.view = { ...this.view, pps, t0 };
    }
    const fine = notes.filter((n) => n.fine).length;
    this.say(`${notes.length} note${notes.length === 1 ? "" : "s"} from ${track ? `track "${track}" of ` : ""}${fileName} on the melody lane ${name}${fine ? `, ${fine} with fine pitch from the bend` : ""}. Drag, tune and glide them on the lane or in the Pitch guide. ⌘Z undoes.`);
    this.#changed();
    return lane;
  }

  async importFiles(list: readonly File[], takesOf?: string): Promise<void> {
    const w = this.workspace ?? (this.workspace = await Workspace.private());
    const target = takesOf === undefined ? null : this.project.tracks.find((t) => t.id === takesOf);
    if (takesOf !== undefined && !target) {
      this.say("That channel is no longer in the project.", true);
      return;
    }
    // Every file is read first; then all of them come in as one step (Nielsen review of revision
    // 4, H1: three files made three steps and only the last was named).
    const ready: { readonly imp: Extract<Awaited<ReturnType<Workspace["import"]>>, { ok: true }>; readonly a: Extract<Awaited<ReturnType<Workspace["decode"]>>, { ok: true }>["audio"]; readonly stem: string }[] = [];
    const refused: string[] = [];
    for (const file of list) {
      if (/\.midi?$/i.test(file.name)) {
        await this.importChords(file);
        continue;
      }
      this.say(`Reading ${file.name}…`);
      const imp = await w.import(file, this.libraryFolder);
      if (!imp.ok) {
        refused.push(imp.reason);
        this.say(imp.reason, true);
        continue;
      }
      const dec = await w.decode(imp.file.name, this.project.rate);
      if (!dec.ok) {
        refused.push(dec.reason);
        this.say(dec.reason, true);
        continue;
      }
      // The channel is named after the file dropped, even when the same audio was already in the
      // Library under another name (version 8: "a channel named after the file").
      ready.push({ imp, a: dec.audio, stem: file.name.split("/").pop()!.replace(/\.[^.]+$/, "") });
    }
    if (ready.length > 0) {
      const ids: string[] = [];
      const one = ready.length === 1 ? ready[0]!.imp.file.name : `${ready.length} files`;
      const r = this.history.apply(target ? `Import into ${target.name}'s folder · ${one}` : `Import · ${one}`, (p0) => {
        let p = p0;
        ids.length = 0;
        for (const { imp, a, stem } of ready) {
          const s = addSource(p, { name: stem, fingerprint: imp.file.fingerprint, length: a.frames as never, channels: a.channels.length });
          if (!s.ok) return s;
          ids.push(s.id!);
          if (target) {
            const ti = s.project.tracks.findIndex((t) => t.id === target.id);
            const j = joinFamily(s.project, ti, s.id!);
            if (!j.ok) return j;
            p = j.project;
            continue;
          }
          const t = addTrack(s.project, freeTrackName(s.project, stem));
          if (!t.ok) return t;
          // A new channel's audio starts with the song's other audio, so stems bounced from one
          // session stay lined up; in an empty song it starts at bar 1, after the pre-roll.
          const anyClips = t.project.tracks.some((x) => x.clips.length > 0);
          const c = placeClip(t.project, t.id!, s.id!, anyClips ? projectStart(t.project) : barOneTime(t.project));
          if (!c.ok) return c;
          p = c.project;
        }
        return done(p);
      }, now());
      if (!r.ok) this.say(r.reason, true);
      else {
        ready.forEach(({ imp, a }, i) => this.#loadSource(ids[i]!, imp.file.name, a.channels));
        if (this.libraryOpen) void this.refreshLibrary();
        const converted = ready.filter((x) => x.a.rate !== this.project.rate).length;
        if (ready.length === 1) {
          const { imp } = ready[0]!;
          this.say(`${imp.reused ? "Already in the Audio Library" : "Copied into the Audio Library"}: ${imp.file.name}${converted ? `, converted to ${this.project.rate / 1000} kHz` : ""}${target ? `, filed under ${target.name}: highlight a stretch there and press ↓ to swap it in` : ""}. ⌘Z undoes.`);
        } else {
          const reused = ready.filter((x) => x.imp.reused).length;
          const where = target ? `into ${target.name}'s folder: highlight a stretch there and press ↓ to swap them in` : `onto ${ready.length} new channels`;
          this.say(`Imported ${ready.length} files ${where}${reused ? ` (${reused} already in the Audio Library)` : ""}${converted ? `, ${converted} converted to ${this.project.rate / 1000} kHz` : ""}${refused.length ? `. ${refused.length} could not be read: ${refused[0]}` : ""}. ⌘Z undoes.`, refused.length > 0);
        }
      }
    }
    if (this.view.pps === EMPTY_VIEW.pps) this.setView({ ...this.view, pps: -1 });
    this.#changed();
  }

  /** The rate the speakers run at now, or null before anything has played. */
  get outputRate(): number | null {
    return this.#context?.sampleRate ?? null;
  }

  /** An input opened for a project at another rate is closed (the next arm opens it at this
   *  one), and so is a playback context left at another project's rate: a bug scan of revision 8
   *  found a project opened at 44.1 kHz after one at 48 kHz played at the old rate, while every
   *  play said the device had changed and that playback had stopped. */
  #dropOtherRate(): void {
    const rate = this.project.rate;
    const r = this.recorder;
    if (r && r.context.sampleRate !== rate && !this.punching) {
      if (this.#context === r.context) {
        this.#player = null;
        this.#context = null;
      }
      this.recorder = null;
      this.recArmed = null;
      r.close();
    }
    const old = this.#context;
    if (old && old.sampleRate !== rate && old !== this.recorder?.context) {
      this.#player = null;
      this.#context = null;
      void old.close().catch(() => undefined);
    }
  }

  async #ensurePlayer(): Promise<Player | null> {
    this.#dropOtherRate();
    if (!this.#player) {
      // With an input armed, play on the recorder's context, so both count the same frames.
      this.#context = this.recorder?.context ?? new AudioContext({ sampleRate: this.project.rate, latencyHint: "interactive" });
      this.#player = await Player.create({ context: this.#context, workletUrl: EngineClient.workletUrl(), module: this.module, shared: self.crossOriginIsolated, channels: 2 });
      // Version 8: device and engine failures, said in words.
      this.#player.onError = (raw) => {
        if (this.playing) this.stop();
        this.#player = null;
        this.fail("audio-engine", { raw });
      };
      const ctx = this.#context;
      ctx.addEventListener("statechange", () => {
        // The output went away under a playing song (an interface unplugged, or the system took it).
        if (this.playing && (ctx.state as string) !== "running" && ctx.state !== "closed") {
          this.stop();
          this.fail("interface-unplugged");
        }
      });
    }
    this.#applyMonitor();
    await this.#context!.resume();
    // The device would not run at the project's rate: nothing plays, as the words say.
    if (this.#context!.sampleRate !== this.project.rate) {
      this.fail("sample-rate", { was: this.project.rate, now: this.#context!.sampleRate });
      return null;
    }
    return this.#player;
  }

  /** The Pitch guide's Melody tone: the melody lane it follows played as a soft tone under the
   *  audio while playing (the owner's Pitch guide). Listening only, never part of the mix or an
   *  export, not in the project; JS maths, like the monitoring. Null when off. */
  melodyTone: string | null = null;
  #tone: AudioBufferSourceNode | null = null;
  setMelodyTone(lane: string | null): void {
    this.melodyTone = lane;
    if (this.playing) {
      this.#stopTone();
      this.#startTone(this.#heardAt());
    }
    this.say(lane ? "Melody tone on: the melody plays as a soft tone under the audio." : "Melody tone off.");
    this.#changed();
  }
  #startTone(from: number): void {
    const ctx = this.#context;
    const lane = this.melodyTone ? melodiesOf(this.project).find((l) => l.id === this.melodyTone) : null;
    if (!ctx || !lane || lane.notes.length === 0) return;
    const rate = this.project.rate;
    const end = Math.max(...lane.notes.map((n) => n.start + n.length)) + Math.round(0.2 * rate);
    if (end <= from) return;
    const y = melodyToneSamples(lane.notes, rate, from, end, ctx.sampleRate);
    const buf = ctx.createBuffer(1, y.length, ctx.sampleRate);
    buf.copyToChannel(y, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = this.#speed;
    src.connect(ctx.destination);
    src.start(Math.max(ctx.currentTime, this.#playAt));
    this.#tone = src;
  }
  #stopTone(): void {
    try {
      this.#tone?.stop();
      this.#tone?.disconnect();
    } catch {
      /* already stopped */
    }
    this.#tone = null;
  }
  /** A short tone at a pitch (cents above MIDI 0), as the guide plays when a note is picked or a
   *  key on the roll's keyboard is pressed. Listening only. */
  blip(cents: number): void {
    void this.#ensurePlayer().then((player) => {
      if (!player) return;
      const a = this.#context!;
      const o = a.createOscillator();
      const g = a.createGain();
      const t = a.currentTime;
      o.type = "triangle";
      o.frequency.value = 440 * 2 ** ((cents / 100 - 69) / 12);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.35);
      o.connect(g).connect(a.destination);
      o.start(t);
      o.stop(t + 0.4);
    }).catch(() => undefined);
  }

  /** The listening setup (owner's list, 2026-12-19, and the owner's monitoring notes): Flat, Mix
   *  Cubes, NS10s, Bedroom, Kitchen or Stairwell. What you listen through, never part of the mix
   *  or an export, so it is not in the project and not an undo step. Kept in this browser. */
  monitor: MonitorSetup = (() => {
    try {
      const v = localStorage.getItem("md-monitor");
      return v === "cubes" || v === "ns10" || v === "bedroom" || v === "kitchen" || v === "stairwell" ? v : "flat";
    } catch {
      return "flat";
    }
  })();

  setMonitor(setup: MonitorSetup): void {
    if (setup === this.monitor) return;
    this.monitor = setup;
    try {
      localStorage.setItem("md-monitor", setup);
    } catch {
      /* the setting lasts for this visit */
    }
    this.#applyMonitor();
    this.say(setup === "flat" ? "Listening Flat: the mix as it is." : `Listening through ${MONITOR_WORDS[setup]}. Only what you hear changes: exports stay as the mix is.`);
    this.#changed();
  }

  #applyMonitor(): void {
    this.#player?.setMonitor(this.monitor, formatOf(this.project) === "stereo" && !this.#panHold);
  }

  /** Where the timeline was last clicked: ⌘Space and ⇧Space play from there. */
  #clickAt: number | null = null;
  /** How the last Play ran, so a click while playing goes on the same way from its new place. */
  #ran: { readonly end: number; readonly mix: Project | undefined; readonly loop: PlayRange | undefined; readonly half: boolean } | null = null;

  /** A click on any timeline puts the playhead there (owner's notes, 2026-12-21): the Deck, its
   *  ruler and lanes, and the timelines inside windows. While playing, playback goes on from
   *  there at once: around the loop when the place is inside it, else on through the song. */
  seek(t: number): void {
    const at = Math.max(0, Math.round(t));
    this.#clickAt = at;
    // A recording runs on: only the marker moves.
    if (this.punching) return this.#changed();
    const ran = this.playing ? this.#ran : null;
    if (this.playing) this.stop();
    this.setView({ ...this.view, playhead: at });
    if (!ran) return;
    // A highlight let go on the Deck takes its loop with it (owner's notes, 2026-12-23).
    // A clip highlighted while it plays starts to loop at once, as it would from Space. A window's
    // own playback (`mix`) keeps the loop it was started with.
    const span = this.room === "deck" ? this.#selectionSpan() : null;
    const wanted = this.room !== "deck" || (ran.mix && span) ? ran.loop : span && span.to - span.from >= Math.round(MIN_LOOP_S * this.project.rate) ? span : undefined;
    const loop = wanted && at >= wanted.from && at < wanted.to ? wanted : undefined;
    const end = loop ? loop.to : ran.mix && at < ran.end ? ran.end : this.#songEnd();
    if (at < end) void this.#play(at, end, undefined, ran.mix, loop, ran.half);
  }

  #songEnd(): number {
    let end = projectLength(this.project);
    for (const a of this.project.auxes) end = Math.max(end, this.auxAudio.get(a.id)?.l.length ?? 0);
    return end;
  }

  /**
   * Space (owner's notes, 2026-12-21). While playing it stops, whatever is held with it. Stopped:
   * - "resume" (Space): on from where the playhead is, which is where it was paused;
   * - "click" (⌘Space, ⇧Space): from where the timeline was last clicked;
   * - "half" (⌃Space): as Space, at half speed, an octave lower like a tape;
   * - "second" (⌥Space): one second from where the timeline was last clicked.
   * With clips or an area highlighted on the Deck, the first three play that and nothing else,
   * over and over, starting where they would start when that is inside it.
   */
  async togglePlay(how: "resume" | "click" | "half" | "second" = "resume"): Promise<void> {
    if (this.playing) return this.stop();
    // Armed, Space records (owner's list, 2026-12-20); a take needs no audio in the project.
    if (how === "resume" && this.recArmed && this.recorder && !this.punching) return this.punch();
    const end = this.#songEnd();
    if (end === 0) return this.say("There is nothing to play yet. Import audio first.", true);
    const clicked = how === "click" || how === "second";
    let from = clicked && this.#clickAt !== null ? this.#clickAt : this.view.playhead;
    if (how === "second") {
      if (from >= end) return this.say("The last click is past the end of the song: click where the second should start.", true);
      this.view = { ...this.view, playhead: from };
      this.#cue = from;
      return this.#play(from, Math.min(end, from + this.project.rate));
    }
    const held = this.#loopSpan;
    const span = this.room === "deck" ? this.#selectionSpan() : held && this.windows.some((w) => w.strip === held.strip) ? held : null;
    if (span && span.to - span.from >= Math.round(MIN_LOOP_S * this.project.rate)) return this.playLoop(span, from, how === "half");
    // Past the end, Space plays from where the playhead was last set (owner's notes, 2026-12-10).
    if (from >= end) from = this.#cue < end ? this.#cue : Math.min(barOneTime(this.project), projectStart(this.project));
    this.view = { ...this.view, playhead: from };
    this.#cue = from;
    await this.#play(from, end, undefined, undefined, undefined, how === "half");
  }

  /** The stretch selected in a Smart-rider window: Space plays it over and over while the window
   *  is open, and selecting one while the song plays goes over to it at once. View state. */
  #loopSpan: { readonly strip: string; readonly from: number; readonly to: number } | null = null;
  loopSpan = (strip: string): { readonly from: number; readonly to: number } | null => (this.#loopSpan?.strip === strip ? this.#loopSpan : null);
  onLoopSpan = (strip: string, span: { readonly from: number; readonly to: number } | null): void => {
    if (span && span.to - span.from < Math.round(MIN_LOOP_S * this.project.rate)) return this.say("That stretch is too short to loop: under 50 ms. Nothing changed.", true);
    const was = this.#loopSpan;
    this.#loopSpan = span ? { strip, from: Math.round(span.from), to: Math.round(span.to) } : null;
    const ran = this.playing && !this.punching ? this.#ran : null;
    if (ran && !ran.mix && (this.#loopSpan || (was && ran.loop && ran.loop.from === was.from && ran.loop.to === was.to))) {
      const at = this.view.playhead;
      this.stop();
      if (this.#loopSpan) void this.playLoop(this.#loopSpan, at, ran.half);
      else {
        this.view = { ...this.view, playhead: at };
        void this.#play(at, this.#songEnd(), undefined, undefined, undefined, ran.half);
      }
    }
    this.#changed();
  };

  /** The stretch playing in a loop, or null. */
  loopRange: PlayRange | null = null;

  /** Play in an effect's window (owner's list, 2026-12-20): only the audio the effect will
   *  process, the clip, set or highlighted part it holds, always in a loop. Rendering is
   *  unchanged: it still keeps every tail. Stops when playing. */
  async toggleFxPlay(how: "resume" | "click" | "half" | "second" = "resume"): Promise<void> {
    if (this.playing) return this.stop();
    const host = this.fxHost ?? this.windows.find((w) => hostOf(this.project, w.strip))?.strip ?? null;
    const r = host ? this.#hostSpan(host) : null;
    if (!r || how === "second") return this.togglePlay(how);
    await this.playLoop(r, how === "click" && this.#clickAt !== null ? this.#clickAt : this.view.playhead, how === "half");
  }

  /** The highlighted area, else the selected clips from the first start to the last end. */
  #selectionSpan(): { from: number; to: number } | null {
    const v = this.view;
    if (v.area && v.area.to > v.area.from) return { from: v.area.from, to: v.area.to };
    let from = Infinity;
    let to = -Infinity;
    for (const id of v.selectedClips) {
      const c = findClip(this.project, id)?.clip;
      if (!c) continue;
      from = Math.min(from, c.start);
      to = Math.max(to, c.start + c.length);
    }
    return to > from ? { from, to } : null;
  }

  /** Play [from, to) over and over until stopped, starting at `start` when that is inside it,
   *  else at its beginning. */
  async playLoop(r: PlayRange, start: number, half = false): Promise<void> {
    if (r.to - r.from < Math.round(MIN_LOOP_S * this.project.rate)) return this.say("That stretch is too short to loop: under 50 ms. Nothing changed.", true);
    const at = start >= r.from && start < r.to ? start : r.from;
    this.view = { ...this.view, playhead: at };
    this.#cue = at;
    await this.#play(at, r.to, undefined, undefined, r, half);
  }

  /** Play from `from` to `end` (samples); playback stops by itself at the end. With `loop`, it
   *  plays [loop.from, loop.to) over and over instead, from `start` inside it, until stopped. `half`
   *  plays at half speed. */
  async #play(start: number, end: number, before?: () => void, mix?: Project, loop?: PlayRange, half = false): Promise<void> {
    const player = await this.#ensurePlayer();
    if (!player) return;
    before?.();
    this.playing = true;
    this.#watchDropouts();
    this.loopRange = loop ?? null;
    this.#ran = { end, mix, loop, half };
    this.#speed = half ? 0.5 : 1;
    // Blocks are asked for from `from`: the start, or the beginning of the loop.
    const from = loop ? loop.from : start;
    this.#playFrom = start;
    this.#playAt = this.#context!.currentTime;
    this.#startTone(start);
    this.#chains?.dispose();
    // Every chain object playback uses follows PAN+'s measure for the format; a new one glides in.
    const fresh = () => {
      const c = new LiveChains(this.engine, this.project.rate);
      c.useFormats(this.#playGains());
      return c;
    };
    const chains = (this.#chains = fresh());
    // Each module starts at its measured auto-gain, so nothing jumps at Play. Both sides of a
    // difference (the Sweep's, the Noise editor's "removed") use the measured values as they
    // are, so the difference holds only what the cut or the effect took out.
    let agSeen: ReadonlyMap<string, AutoGainValue> | null = null;
    let agFixed = false;
    const agSync = (fixed: boolean, p: Project) => {
      if (agSeen === this.#autoGains && agFixed === fixed) return;
      agSeen = this.#autoGains;
      agFixed = fixed;
      chains.useAutoGains(agSeen, p, { fixedOnly: fixed });
      sweepChains?.useAutoGains(agSeen, p, { fixedOnly: true });
      dryChains?.useAutoGains(agSeen, p, { fixedOnly: true });
    };
    chains.useAutoGains(this.#autoGains, this.project);
    this.#meterQueue = [];
    // The Noise editor's audition: the clip as it was (its effects off), or only what they took
    // out (as it was minus processed, 6 dB louder), with its own live chains so neither disturbs
    // the other's state.
    let dryChains: LiveChains | null = fresh();
    dryChains.useAutoGains(this.#autoGains, this.project, { fixedOnly: true });
    // The EQ's Sweep, heard as the difference: the mix without the imagined cut runs through its
    // own live chains, so the two never share filter state.
    let sweepChains: LiveChains | null = null;
    let dryFor: [Project, NoiseAudition] | null = null;
    let dryProject: Project | null = null;
    const dry = (heard: Project, a: NoiseAudition): Project => {
      if (dryFor && dryFor[0] === heard && dryFor[1] === a && dryProject) return dryProject;
      // Every effect the clip runs is off: the host's, and for a set its members' own too, so no
      // processed cache is heard.
      const off = (q: Project, id: string) => {
        const h = hostOf(q, id);
        return h ? withHostModules(q, id, h.modules.map((m) => ({ ...m, bypass: true }))) : q;
      };
      const set = heard.sets.find((x) => x.id === a.host);
      dryProject = (set ? set.ids : []).reduce(off, off(heard, a.host));
      dryFor = [heard, a];
      return dryProject;
    };
    // The other side of the Delta ("removed"): the host's clips at the level their effects left
    // them, without auto-gain or a Spectral Attenuator's trim heard on top, so the difference
    // holds only what the effects took out.
    // Read each block: a render that arrives while playing brings its own peak, and the make-up
    // glides there over the block (`deltaWas` is the last block's), so it never steps.
    const deltaK = (heard: Project, a: NoiseAudition): number => this.#deltaGain(heard, a.host, a.module);
    let deltaWas: number | null = null;
    let flatFor: [Project, NoiseAudition] | null = null;
    let flatProject: Project | null = null;
    const flat = (heard: Project, a: NoiseAudition): Project => {
      if (flatFor && flatFor[0] === heard && flatFor[1] === a && flatProject) return flatProject;
      const set = heard.sets.find((x) => x.id === a.host);
      let q = heard;
      for (const id of set ? [a.host, ...set.ids] : [a.host]) {
        q = withHostAutoGain(q, id, false);
        const h = hostOf(q, id);
        if (h && h.modules.some((m) => m.kind === "spectral" && m.tamer && m.trimDb !== 0)) q = withHostModules(q, id, h.modules.map((m) => (m.kind === "spectral" && m.tamer ? { ...m, trimDb: 0 } : m)));
      }
      flatProject = q;
      flatFor = [heard, a];
      return q;
    };
    // The Compressor window's Original: the same project with that compressor bypassed, made
    // once per change so the chains are not pushed again every block.
    let origFor: [Project, CompAudition, Session["xMatch"]] | null = null;
    let origProject: Project | null = null;
    const original = (p: Project, a: CompAudition): Project => {
      if (origFor && origFor[0] === p && origFor[1] === a && origFor[2] === this.xMatch && origProject) return origProject;
      const r = setModuleBypass(p, a.strip, a.module, true);
      // Version 8: the original at the processed sound's loudness (not for D's difference).
      origProject = r.ok ? (a.mode === "original" ? this.#matched(r.project, a.strip, [a.module]) : r.project) : p;
      origFor = [p, a, this.xMatch];
      return origProject;
    };
    // Its difference (D held) runs the original through chains of its own, so the two sides never
    // share filter, envelope or delay state.
    this.#compChains?.dispose();
    this.#compChains = null;
    let compSeen: ReadonlyMap<string, AutoGainValue> | null = null;
    // Smart-rider's rides glide when they change while playing, never a step.
    const rideGlide = new RideGlide(this.engine.switchLength(this.project.rate));
    const glided = (rides: ReadonlyMap<string, readonly LanePoint[]>, at: number, n: number) => rideGlide.next(rides, at, n);
    // What each format last played in place of its sum (its master render, or null for none): a
    // format fading out of a switch plays on with it.
    const played = new Map<OutFormat, MasterAudio | null>();
    let playedNow: MasterAudio | null = null;
    // The master render heard: a new one that fits the project crossfades in over the switch
    // length as it arrives (the owner's Master EQ artifact swaps its new render in while playing),
    // and an edit that puts the heard render out of date keeps it until the new one is ready,
    // never the bare sum.
    const fadeLen = this.engine.switchLength(this.project.rate);
    let masterSwitch: { readonly f: OutFormat; readonly audio: MasterAudio | null; readonly since: number } | null = null;
    const masterNow = (heard: Project, at: number, bare: boolean): MasterAudio | undefined => {
      const f = formatOf(heard);
      const cur = this.#heardMaster(heard);
      const next = !bare && activeMaster(heard).length ? (this.masterFor(heard) ?? cur) : undefined;
      if ((next ?? null) !== (cur ?? null)) {
        masterSwitch = { f, audio: cur ?? null, since: at };
        this.#masterHeard.set(f, next ?? null);
      }
      return next;
    };
    // The Master EQ window's Original (the mix before the master) and What changed (its render
    // less that, Match and Output taken back out), gliding over the switch length.
    // Playback starts in the mode set before it, with nothing to fade from (as Listen does).
    let auNow: { readonly wet: number; readonly dry: number } | null = null;
    let auWas: { readonly wet: number; readonly dry: number; readonly since: number } | null = null;
    // What each format last played with: a format fading out of a switch keeps it.
    const playedAu = new Map<OutFormat, { readonly wet: number; readonly dry: number }>();
    // The Maximizer window's the same way: its Original, its maximized mix brought to the loudness
    // going into it (the artifact's matchDb, from the render heard) and What changed, that matched
    // render less the original (the artifact's delta).
    const auditionAt = (heard: Project, master: MasterAudio | undefined, at: number) => {
      const mode = mix ? undefined : this.meqAudition;
      const mx = mix ? undefined : this.maxAudition;
      const g = mx?.match && master ? (master.maxK ?? 1) : 1;
      // Version 8: the Original plays at the master render's loudness (loudness-matched X), unless
      // the Maximizer's own Match already brings its render down to the original's.
      const k = master?.matchK ?? 1;
      const t = mx
        ? mx.mode === "original" ? { wet: 0, dry: mx.match ? 1 : k } : mx.mode === "changed" ? (master ? { wet: g, dry: -1 } : { wet: 0, dry: 0 }) : { wet: g, dry: 0 }
        : mode === "original" ? { wet: 0, dry: k } : mode === "changed" ? (master ? { wet: 1 / this.#meqGain(master), dry: -1 } : { wet: 0, dry: 0 }) : { wet: 1, dry: 0 };
      if (auNow === null) auNow = t;
      else if (t.wet !== auNow.wet || t.dry !== auNow.dry) {
        auWas = { wet: auNow.wet, dry: auNow.dry, since: at };
        auNow = t;
      }
      if (auWas && at >= auWas.since + fadeLen) auWas = null;
      if (auNow.wet === 1 && auNow.dry === 0 && !auWas) return undefined;
      return auWas ? { wet: auNow.wet, dry: auNow.dry, was: auWas } : { wet: auNow.wet, dry: auNow.dry };
    };
    // Master Metrics' Hear Reference: the reference in the mix's place, level-matched, gliding and
    // crossfading over the switch length (refblend.ts).
    const refBlend = refBlender(this.engine, this.project.rate);
    const block = (at: number, n: number): Float32Array => {
      playedNow = null;
      // A new Delta starts at its own make-up.
      if (mix || this.noiseAudition?.mode !== "removed") deltaWas = null;
      // Hold for mono is the window's, not a played bounce's.
      const fg = mix ? this.#formats : this.#playGains();
      for (const c of [chains, dryChains, sweepChains, this.#compChains]) c?.useFormats(fg);
      const peaks = new Map<string, [number, number]>();
      const ca = mix ? undefined : this.compAudition;
      if (ca?.mode === "removed") {
        const heard = mix ?? this.#soloed(this.heard);
        if (!this.#compChains) {
          // Both sides start from silence at the same sample and use the measured auto-gains as
          // they are, so the difference holds only what the compressor changes.
          this.#compChains = fresh();
          compSeen = null;
          chains.reset();
        }
        agSync(true, heard);
        if (compSeen !== this.#autoGains) {
          compSeen = this.#autoGains;
          this.#compChains.useAutoGains(compSeen, heard, { fixedOnly: true });
        }
        const opts = { auxes: this.auxAudio, rides: glided(this.ridesFor(heard), from + at, n), binaural: this.binsFor(heard), compensation: this.compFor(heard) };
        const proc = renderMix(this.engine, heard, this.audio, from + at, n, { chains, peaks, ...opts });
        const orig = renderMix(this.engine, original(heard, ca), this.audio, from + at, n, { chains: this.#compChains, ...opts });
        this.#meterQueue.push({ at: from + at, peaks });
        // What the module takes out, or for Saturation what it adds (the Saturator demo's Delta:
        // the processed sound minus the original).
        return deltaOf(proc, orig, n, deltaAdds(findStrip(heard, ca.strip)?.strip.modules.find((x) => x.id === ca.module)?.kind));
      }
      if (this.#compChains) {
        this.#compChains.dispose();
        this.#compChains = null;
      }
      const heard = ca ? original(mix ?? this.#soloed(this.heard), ca) : (mix ?? this.#fitHeard(this.#soloed(this.heard)));
      const a = mix ? undefined : this.noiseAudition;
      // Smart-rider's rides; hold B in its window to hear the channel without its ride, hold D to
      // hear only what the ride removed (dry minus ridden, p. 69).
      const ra = mix ? undefined : this.riderAudition;
      const all = this.ridesFor(heard);
      let rides: ReadonlyMap<string, readonly LanePoint[]> = all;
      if (ra && all.has(ra.strip)) {
        if (ra.mode === "removed") {
          // One pass through the channel's chain, so chain state never leaks into the difference.
          const d = renderMix(this.engine, heard, this.audio, from + at, n, { chains, peaks, rides: glided(all, from + at, n), rideRemoved: ra.strip, compensation: this.compFor(heard) });
          const out = new Float32Array(n * 2);
          for (let i = 0; i < n; i++) {
            out[i * 2] = d.l[i]!;
            out[i * 2 + 1] = d.r[i]!;
          }
          this.#meterQueue.push({ at: from + at, peaks });
          return out;
        }
        const without = new Map(all);
        without.delete(ra.strip);
        rides = without;
      }
      rides = glided(rides, from + at, n);
      if (a?.mode === "resonance") {
        // Bloom's "Resonance only": its clips alone, through their channel's chain of their own
        // (so the mix's chains keep their state), without the auxes, the master render or the
        // click: the resonance is all that sounds.
        if (!dryChains) {
          dryChains = fresh();
          dryChains.useAutoGains(this.#autoGains, heard, { fixedOnly: true });
        }
        const res = this.#resonance(heard, a);
        const d = renderMix(this.engine, res.project, res.audio, from + at, n, { chains: dryChains, peaks, auxes: new Map(), rides, compensation: this.compFor(heard) });
        this.#meterQueue.push({ at: from + at, peaks });
        const out = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          out[i * 2] = d.l[i]!;
          out[i * 2 + 1] = d.r[i]!;
        }
        return out;
      }
      const compared = mix ? null : this.#fitCompared;
      let binaural = this.binsFor(heard);
      if (compared && binaural.has(compared)) {
        binaural = new Map(binaural);
        binaural.delete(compared);
      }
      const master = masterNow(heard, from + at, compared !== null);
      const ms0 = masterSwitch;
      const masterWas = ms0 && ms0.f === formatOf(heard) && from + at < ms0.since + fadeLen ? { audio: ms0.audio, since: ms0.since } : undefined;
      // Once its fade is over, the render it came from is let go.
      if (ms0 && !masterWas) masterSwitch = null;
      if (!master && !compared && activeMaster(heard).length && !this.#masterSaid && !this.chainHold) {
        this.#masterSaid = true;
        queueMicrotask(() => this.say("The master is rendering: until it is ready the mix plays without the master's modules."));
      }
      const sw = mix ? undefined : this.#sweepIn(heard);
      // A cut being swept is heard as a cut: its EQ keeps the gain measured without it.
      agSync(sw !== undefined || a?.mode === "removed", heard);
      if (sw) {
        // The master's render is of the mix without the cut, so the sweep is heard on the sum.
        const opts = { auxes: this.auxAudio, rides, binaural, compensation: this.compFor(heard) };
        const cut = renderMix(this.engine, withSweep(heard, sw), this.audio, from + at, n, { chains, peaks, ...opts });
        let l = cut.l;
        let r = cut.r;
        if (sw.mode === "difference") {
          if (!sweepChains) {
            // Both sides of the difference start from silence at the same sample, so it holds
            // only what the cut removes, never a mismatch of filter or envelope state.
            sweepChains = fresh();
            sweepChains.useAutoGains(this.#autoGains, heard, { fixedOnly: true });
            chains.reset();
          }
          const d = renderMix(this.engine, heard, this.audio, from + at, n, { chains: sweepChains, ...opts });
          l = new Float32Array(n);
          r = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            l[i] = d.l[i]! - cut.l[i]!;
            r[i] = d.r[i]! - cut.r[i]!;
          }
        } else if (sweepChains) {
          sweepChains.dispose();
          sweepChains = null;
        }
        this.#meterQueue.push({ at: from + at, peaks });
        const out = new Float32Array(n * 2);
        for (let i = 0; i < n; i++) {
          out[i * 2] = l[i]!;
          out[i * 2 + 1] = r[i]!;
        }
        return out;
      }
      if (sweepChains) {
        sweepChains.dispose();
        sweepChains = null;
      }
      const au = auditionAt(heard, master, from + at);
      const proc = a?.mode === "original" ? null : renderMix(this.engine, a?.mode === "removed" ? flat(heard, a) : heard, this.audio, from + at, n, { chains, peaks, auxes: this.auxAudio, rides, binaural, compensation: this.compFor(heard), standins: this.#standins, click: this.click && !mix && a?.mode !== "removed", ...(master ? { master } : {}), masters: played, ...(masterWas ? { masterWas } : {}), ...(au ? { audition: au } : {}), auditions: playedAu });
      playedNow = master ?? null;
      const fh = formatOf(heard);
      if (au) playedAu.set(fh, { wet: au.wet, dry: au.dry });
      else playedAu.delete(fh);
      let m = proc;
      if (a) {
        if (!dryChains) {
          dryChains = fresh();
          dryChains.useAutoGains(this.#autoGains, heard, { fixedOnly: true });
        }
        const d = renderMix(this.engine, dry(heard, a), this.audio, from + at, n, { chains: a.mode === "original" ? chains : dryChains, peaks: a.mode === "original" ? peaks : new Map(), auxes: this.auxAudio, rides, binaural, compensation: this.compFor(heard), click: this.click && a.mode === "original" });
        if (a.mode === "original") m = d;
        else if (proc) {
          const l = new Float32Array(n);
          const r = new Float32Array(n);
          // Louder by the module's make-up (the High-End Tamer artifact's for a Spectral
          // Attenuator, 6 dB for the others), gliding from the last block's.
          const k1 = deltaK(heard, a);
          const k0 = deltaWas ?? k1;
          deltaWas = k1;
          for (let i = 0; i < n; i++) {
            const k = k0 === k1 ? k1 : k0 + ((k1 - k0) * (i + 1)) / n;
            l[i] = (d.l[i]! - proc.l[i]!) * k;
            r[i] = (d.r[i]! - proc.r[i]!) * k;
          }
          m = { ...proc, l, r };
        }
      }
      this.#meterQueue.push({ at: from + at, peaks });
      const out = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        out[i * 2] = m!.l[i]!;
        out[i * 2 + 1] = m!.r[i]!;
      }
      return out;
    };
    // A switch of format while playing (a tab, Hold for mono) crossfades inside the mix
    // (renderMix), as the owner's artifact switches its three bounces by gain.
    this.#standins.clear();
    this.#standinBlocks = 0;
    this.#standinsSaid = null;
    // The EQ window's Listen plays the output's Mid, Side, Left, Right or a mono sum on both
    // speakers (the Graph EQ artifact's); a change crossfades over one block. Playback starts in
    // the mode set before it, with nothing to fade from.
    let listened: EqListen["mode"] | "out" = mix ? "out" : (this.eqListen?.mode ?? "out");
    const one = (at: number, n: number): Float32Array => {
      const out = block(at, n);
      if (!mix) refBlend(out, from + at, n, this.#refPlay(this.heard));
      played.set(formatOf(mix ?? this.heard), playedNow);
      this.#standinBlocks++;
      const now = mix ? "out" : (this.eqListen?.mode ?? "out");
      if (now !== "out" || listened !== "out") listenTo(out, n, listened, now);
      listened = now;
      return out;
    };
    // A loop plays its stretch again and again: each block is cut where the stretch ends and goes
    // on from its start, with a 3 ms fade either side of each return so the jump never clicks.
    const loopLen = loop ? loop.to - loop.from : 0;
    const declick = Math.round(0.003 * this.project.rate);
    const looped = (at: number, n: number): Float32Array => {
      const out = new Float32Array(n * 2);
      let done = 0;
      while (done < n) {
        const pos = (at + done + start - from) % loopLen;
        const take = Math.min(n - done, loopLen - pos);
        const part = one(pos, take);
        const k = Math.min(declick, Math.floor(take / 2));
        for (let i = 0; i < take; i++) {
          let g = 1;
          if (at + done > 0 && pos + i < k) g = (pos + i + 0.5) / k;
          if (loopLen - (pos + i) <= k) g = Math.min(g, (loopLen - (pos + i) - 0.5) / k);
          out[(done + i) * 2] = part[i * 2]! * g;
          out[(done + i) * 2 + 1] = part[i * 2 + 1]! * g;
        }
        done += take;
      }
      return out;
    };
    const read = loop ? looped : one;
    void player.stream(half ? halfSpeed(read) : read, loop ? Number.MAX_SAFE_INTEGER : (end - from) * (half ? 2 : 1));
    const tick = () => {
      if (!this.playing) return;
      const t = this.#at(this.#context!.currentTime);
      if (loop) {
        // The meters of a loop are those of the block last rendered.
        while (this.#meterQueue.length > 1) this.#meterQueue.shift();
      }
      if (!loop && t >= end) {
        this.stop();
        this.view = { ...this.view, playhead: end };
        return;
      }
      this.view = followPlayhead(this.project, { ...this.view, playhead: t }, this.width);
      const q = this.#meterQueue;
      while (q.length > 1 && q[1]!.at <= t) q.shift();
      if (q[0] && q[0].at <= t) this.meters = q[0].peaks;
      this.#sayStandins();
      this.#changed();
      this.#raf = requestAnimationFrame(tick);
    };
    this.#raf = requestAnimationFrame(tick);
    this.#changed();
  }

  /** Any stand-in heard is named in the status line (build prompt §7), once each time the set
   *  changes and again at each Play; a channel whose render came while playing is said to wait for
   *  the next Play, and a stand-in line left from before is put right when none plays. */
  #sayStandins(): void {
    if (this.#standinBlocks === 0) return;
    this.#standinBlocks = 0;
    const heard = this.project.tracks.filter((t) => this.#standins.has(t.id));
    this.#standins.clear();
    const said = heard.map((t) => t.id).join(",");
    if (said === this.#standinsSaid) return;
    this.#standinsSaid = said;
    if (!heard.length) {
      // Only a stand-in line still showing is put right; anything said since stays.
      if (this.status.text.startsWith("Stand-in:")) this.say("No stand-in plays now.");
      return;
    }
    const p = this.heard;
    const q = formatOf(p) === "binaural" ? p : { ...p, outFormat: "binaural" as const };
    const waits = (t: Track) => {
      const got = this.#pendingBins.get(t.id);
      return !!got && got.recipe === binauralKey(q, t, this.engine.version);
    };
    const line = (ts: readonly Track[], until: string) => `${ts.map((t) => t.name).join(", ")} ${ts.length === 1 ? "plays" : "play"} a head-shadow preview ${until}`;
    const later = heard.filter(waits);
    const parts = [
      ...(heard.length > later.length ? [line(heard.filter((t) => !waits(t)), "until the binaural render is ready")] : []),
      ...(later.length ? [line(later, `until the next Play: ${later.length === 1 ? "its" : "their"} binaural render is ready`)] : []),
    ];
    this.say(`Stand-in: ${parts.join("; ")}.`);
  }

  stop(): void {
    if (!this.playing) return;
    if (this.#motion) this.#endMotion();
    this.playing = false;
    this.loopRange = null;
    cancelAnimationFrame(this.#raf);
    this.#player?.stop();
    this.#stopTone();
    this.#hand = null;
    this.#preview = null;
    const ridden = [...this.#ride].find(([, spans]) => spans.some((x) => x.length));
    const stopAt = this.#context ? this.#heardAt() : undefined;
    this.#ride = new Map();
    if (ridden) {
      this.pendingRide = { strip: parseLaneKey(ridden[0]).strip, key: ridden[0], spans: ridden[1].filter((x) => x.length), mode: this.rideMode, ...(stopAt !== undefined ? { stopAt } : {}) };
      this.say("Ride recorded. Return keeps it as a take on the lane, Esc discards it.");
    }
    for (const [k, v] of this.#pendingAux) this.auxAudio.set(k, v);
    this.#masterSaid = false;
    this.#masterHeard.clear();
    if (this.#pendingBins.size) {
      for (const [k, v] of this.#pendingBins) this.#bins.set(k, v);
      this.#pendingBins.clear();
      this.#binVersion++;
    }
    this.#pendingAux.clear();
    this.meters = new Map();
    this.#meterQueue = [];
    if (this.#punch) void this.#finishPunch();
    this.#changed();
  }

  // ---- Copying a tile's settings to another strip (owner's request, 2026-12-07) ----

  tileClipboard: { readonly strip: string; readonly key: TileKey; readonly name: string } | null = null;

  /** Onsets per source and threshold, over the whole source: computed once and cached (p. 25). */
  #onsetCache = new Map<string, readonly { at: number; rise: number }[]>();

  /** The audio facts Snap and Quantize read, answered by the engine (WebAssembly). */
  readonly analysis: Analysis = {
    onsets: (source, from, n, minRiseDb) => {
      // Keyed by the file's fingerprint and the rate, so another project's "s1" never reads it.
      const fp = this.project.pool.find((x) => x.id === source)?.fingerprint ?? source;
      const key = `${fp}:${this.project.rate}:${minRiseDb}`;
      let all = this.#onsetCache.get(key);
      if (!all) {
        const a = this.audio.get(source);
        if (!a) return [];
        all = this.engine.onsets(a.channels, 0, a.channels[0]!.length, this.project.rate, minRiseDb);
        this.#onsetCache.set(key, all);
      }
      return all.filter((o) => o.at >= from && o.at < from + n);
    },
    gaps: (source, from, n) => {
      const a = this.audio.get(source);
      return a ? this.engine.gaps(a.channels, from, n, this.project.rate).map((g) => ({ start: g.start + from, end: g.end + from })) : [];
    },
    audibleEnd: (source, from, n) => {
      const a = this.audio.get(source);
      return a ? from + this.engine.audibleEnd(a.channels, from, n, this.project.rate) : from;
    },
  };

  #anchorsFor: { key: string; value: ReadonlyMap<string, { at: number; user: boolean }> } | null = null;

  /** The selected clips' anchors on the timeline, for the Deck's diamonds (p. 25). */
  get anchors(): ReadonlyMap<string, { at: number; user: boolean }> {
    const p = this.project;
    const key = `${p.version}:${this.view.selectedClips.join(",")}`;
    if (this.#anchorsFor?.key === key) return this.#anchorsFor.value;
    const out = new Map<string, { at: number; user: boolean }>();
    for (const id of this.view.selectedClips) {
      const c = findClip(p, id)?.clip;
      const an = c ? anchorOf(p, c, this.analysis) : null;
      if (c && an) out.set(id, { at: c.start + (an.at - c.sourceStart), user: an.user });
    }
    this.#anchorsFor = { key, value: out };
    return out;
  }

  /** While G is held: where the selection would land (p. 25). */
  snapGhost: { readonly ids: readonly string[]; readonly delta: number; readonly line: number; readonly hit: number; readonly anchor?: { readonly clip: string; readonly at: number } } | null = null;

  /** Hold G (⇧ earlier, ⌥ later): show where the selection would land; nothing changes yet. */
  snapHold(choice: LineChoice): void {
    const v = this.view;
    const area = v.area && v.area.first === v.area.last ? { row: v.area.first, from: v.area.from, to: v.area.to } : undefined;
    const plan = planSnap(this.project, v.selectedClips, choice, this.analysis, area);
    if (!plan.ok) {
      this.snapGhost = null;
      return this.say(plan.reason, !plan.onLine);
    }
    this.snapGhost = plan;
    const msMove = Math.round((plan.delta / this.project.rate) * 1000);
    this.say(`Snap ${choice === "nearest" ? "" : `${choice} `}to ${barBeatAt(this.project, plan.line)}: ${msMove >= 0 ? "+" : "−"}${Math.abs(msMove)} ms. Release G to apply, Esc cancels.`);
    this.#changed();
  }

  /** Release G: apply the Snap as one step and play the hit. */
  snapRelease(): void {
    const g = this.snapGhost;
    this.snapGhost = null;
    if (!g) return this.#changed();
    const p = this.project;
    const names = [...new Set(g.ids.map((id) => anyClip(p, id)?.name ?? "clip"))];
    const label = `Snap · ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;
    const r = this.history.apply(label, (q) => {
      let x = q;
      if (g.anchor) {
        const an = setAnchor(x, g.anchor.clip, g.anchor.at);
        if (!an.ok) return an;
        x = an.project;
      }
      return g.delta === 0 ? done(x) : moveClips(x, g.ids, g.delta, 0);
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.view = { ...this.view, selectedClips: g.ids, area: null };
    this.#prune();
    this.say(`${label}. ⌘Z undoes.`);
    // Keep the hit playing: from just before it, for two seconds.
    const rate = p.rate;
    const from = Math.max(0, g.line - Math.round(0.3 * rate));
    if (this.playing) this.stop();
    void this.#play(from, Math.min(projectLength(this.project), from + 2 * rate));
  }

  snapCancel(): void {
    if (!this.snapGhost) return;
    this.snapGhost = null;
    this.say("Snap cancelled. Nothing changed.");
  }

  /** Q (⇧Q halfway): quantize the selected clips without stretching, one step (p. 26). */
  quantize(strength: 1 | 0.5): void {
    const p = this.project;
    const ids = this.view.selectedClips.filter((id) => findClip(p, id));
    if (ids.length === 0) return this.say("Select a clip to quantize first.", true);
    const plans = new Map(ids.map((id) => [id, planQuantize(p, findClip(p, id)!.clip, strength, this.analysis)] as const));
    const first = findClip(p, ids[0]!)!.clip.name;
    const label = `${strength === 1 ? "Quantize" : "Quantize halfway"} · ${ids.length === 1 ? first : `${ids.length} clips`}`;
    let made = 0;
    let tiers: readonly number[] = [];
    const r = this.history.apply(label, (q) => {
      const e = applyQuantize(q, plans);
      if (e.ok) {
        made = e.pieces ?? 0;
        tiers = e.tiers ?? [];
      }
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    const set = tiers.length === 0 ? "" : tiers.length === 1 ? `, a set in tier ${tiers[0]}` : `, sets in tiers ${[...new Set(tiers)].join(", ")}`;
    const held = [...plans.values()].flat().filter((x) => x.collision).length;
    this.say(`${label}: ${made} ${made === 1 ? "piece" : "pieces"}${set}${held ? `; ${held} held back so a note's tail is not cut` : ""}. ⌘Z undoes.`);
    const big = biggestMove(plans);
    if (big) {
      const rate = p.rate;
      const from = Math.max(0, big.start - Math.round(0.5 * rate));
      if (this.playing) this.stop();
      void this.#play(from, Math.min(projectLength(this.project), from + 2 * rate));
    }
  }

  /** What T or ⌥T works on: the target, the parts that are its audio, the window and the channel. */
  #syncPlan(scope: SyncScope): SyncPlanned | string {
    const p = this.project;
    const v = this.view;
    const area = v.area && v.area.first === v.area.last ? { row: v.area.first, from: v.area.from, to: v.area.to } : null;
    let target = syncTarget(p, v.selectedClips);
    if (!target && area) target = p.tracks[area.row]?.clips.find((c) => clipEnd(c) > area.from && c.start < area.to)?.id ?? null;
    if (!target) return "Click the clip you want to line up, then press T. (Or highlight the part to listen to.)";
    const found = syncParts(p, target, scope, v.selectedClips);
    if ("reason" in found) return found.reason;
    const ti = findClip(p, target)!.ti;
    const w = syncWindow(p, anyClip(p, target)!, area && area.row === ti ? area : null);
    if ("reason" in w) return w.reason;
    return { target, scope, parts: found.parts, label: found.label, w, ti, ownFile: scope === "channel" && syncsFile(p, target), area: scope === "selection" ? area : null, selected: v.selectedClips };
  }

  /** The project as one sync pass hears it: the band (every other channel), or the part alone. */
  #syncMix(plan: SyncPlanned, which: "band" | "part", gain = 1): Project {
    const p = this.project;
    const own = p.tracks[plan.ti]!;
    if (which === "band") return { ...p, tracks: p.tracks.map((t, i) => (i === plan.ti ? { ...t, mute: true, solo: false } : t)) };
    const alone = { ...own, mute: false, solo: false, gain: own.gain * gain, clips: [...plan.parts] };
    return { ...p, tracks: p.tracks.map((t, i) => (i === plan.ti ? alone : { ...t, mute: true, solo: false })), auxes: [] };
  }

  /** The band's beats for the taps (p. 27): the grid once it follows the music, otherwise the
   *  beat tracker run on the band's mix around the window. */
  #bandBeats(plan: SyncPlanned): Timed {
    const p = this.project;
    if (p.grid.conformed) return p;
    const rate = p.rate;
    const from = Math.max(0, plan.w.from - rate);
    const n = plan.w.to + rate - from;
    const m = renderMix(this.engine, this.#syncMix(plan, "band"), this.audio, from, n);
    const l = this.engine.load(m.l);
    const r = this.engine.load(m.r);
    try {
      const f = this.engine.follow([l, r], 0, n, rate, FOLLOW_START_BPM, null);
      return f ? { rate, grid: { ...STRAIGHT_GRID, beats: f.beats.map((t) => t + from), conformed: true } } : p;
    } finally {
      this.engine.free(l);
      this.engine.free(r);
    }
  }

  /** Refine the taps' answer against the rhythm (p. 27, steps 5–7), with the refinement's score. */
  #syncJudge(plan: SyncPlanned, taps: NonNullable<ReturnType<typeof fromTaps>>, auto: boolean): { ans: ReturnType<typeof judgeSync>; score: number } {
    const p = this.project;
    const rate = p.rate;
    const from = Math.max(0, plan.w.from - Math.round((REFINE_BEFORE_MS / 1000) * rate));
    const n = Math.round((REFINE_SPAN_MS / 1000) * rate);
    const ctx = renderMix(this.engine, this.#syncMix(plan, "band"), this.audio, from, n);
    const own = this.#syncMix(plan, "part").tracks[plan.ti]!;
    const held: EngineBuffer[] = [];
    try {
      const bl = this.engine.load(ctx.l);
      held.push(bl);
      const br = this.engine.load(ctx.r);
      held.push(br);
      const part = renderTrack(this.engine, p, own, this.audio, from, n);
      held.push(part.l);
      if (part.stereo) held.push(part.r);
      const refined = this.engine.syncRefine([bl, br], part.stereo ? [part.l, part.r] : [part.l], rate, taps.shift, (REFINE_RANGE_MS / 1000) * rate);
      return { ans: judgeSync(rate, taps, refined, auto), score: refined?.score ?? 0 };
    } finally {
      for (const b of held) this.engine.free(b);
    }
  }

  /** The automatic listener (p. 27): taps for each phase the part's hits share, each refined;
   *  the best refined answer wins. Null when no beat could be heard. */
  #autoSync(plan: SyncPlanned): { taps: { band: readonly number[]; part: readonly number[] }; ans: ReturnType<typeof judgeSync> } | null {
    const beats = this.#bandBeats(plan);
    let best: { taps: { band: readonly number[]; part: readonly number[] }; ans: ReturnType<typeof judgeSync>; score: number } | null = null;
    for (const c of phaseCentres(this.project, plan.parts, plan.w, this.analysis, beats)) {
      const t = syncTaps(this.project, plan.parts, plan.w, this.analysis, beats, c);
      const est = fromTaps(t, plan.w.to - plan.w.from);
      if (!est) continue;
      const j = this.#syncJudge(plan, est, true);
      const score = j.ans.refined ? j.score : -1;
      if (!best || score > best.score) best = { taps: t, ans: j.ans, score };
    }
    return best;
  }

  /** Apply the answer as one step, say how far it moved and play the result (p. 27, step 8). */
  #syncApply(plan: SyncPlanned, ans: ReturnType<typeof judgeSync>): void {
    const rate = this.project.rate;
    if (ans.shift === 0) return this.say(`${plan.label} is already lined up with the band.`);
    const label = `Sync · ${plan.label}`;
    let moved = 0;
    const r = this.history.apply(label, (q) => {
      const e = applySync(q, plan.target, ans.shift, plan.scope, plan.selected, plan.area);
      if (e.ok) moved = e.moved ?? 0;
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    const own = this.project.tracks[plan.ti]!;
    const what = plan.ownFile ? " Its file now lines up wherever it is swapped in." : moved > 1 ? ` (${moved} clips on ${own.name})` : "";
    const msMove = (ans.shift / rate) * 1000;
    const amount = `${msMove >= 0 ? "+" : "−"}${Math.abs(msMove).toFixed(1)} ms`;
    if (ans.confidence === "low") this.say(`${label}: moved ${amount}${what}, but the beat was hard to hear (low confidence). ⌘Z undoes; press ⌥T to tap it in, or drag the audio into place.`, true);
    else this.say(`${label}: moved ${amount}${what}, ${ans.confidence} confidence. ⌘Z undoes.`);
    const start = Math.max(0, plan.w.from - Math.round(0.3 * rate));
    if (this.playing) this.stop();
    void this.#play(start, Math.min(projectLength(this.project), plan.w.to + Math.round(0.3 * rate)));
  }

  /** T (⇧T selection only): line the selected part up with the band (pp. 26–27), one step. */
  sync(scope: SyncScope): void {
    if (this.tapping) return;
    const plan = this.#syncPlan(scope);
    if (typeof plan === "string") return this.say(plan, true);
    const found = this.#autoSync(plan);
    if (!found) return this.say(NO_BEAT, true);
    this.#syncApply(plan, found.ans);
  }

  /** Sync by tapping (⌥T, p. 28): what the strip shows. */
  tapping: { readonly name: string; readonly pass: "band" | "part"; readonly round: number; readonly band: readonly number[]; readonly part: readonly number[] } | null = null;
  #tap: { plan: SyncPlanned; band: number[]; part: number[]; pass: "band" | "part"; round: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

  #showTap(): void {
    const t = this.#tap;
    this.tapping = t ? { name: t.plan.label, pass: t.pass, round: t.round, band: [...t.band], part: [...t.part] } : null;
    this.#changed();
  }

  /** ⌥T (⇧⌥T selection only): the band plays once over the window while Space taps each beat,
   *  then the part alone, 25 % louder, while Space taps the same beats (p. 28). */
  startTapping(scope: SyncScope): void {
    if (this.#tap) return;
    const plan = this.#syncPlan(scope);
    if (typeof plan === "string") return this.say(plan, true);
    this.#tap = { plan, band: [], part: [], pass: "band", round: 0, timer: null };
    this.say(`Tap Space on each beat: the band, then ${plan.label}. Esc cancels.`);
    this.#tapPass("band");
  }

  #tapPass(which: "band" | "part"): void {
    const t = this.#tap;
    if (!t) return;
    t.pass = which;
    const { w } = t.plan;
    if (this.playing) this.stop();
    void this.#play(w.from, w.to, undefined, this.#syncMix(t.plan, which, which === "part" ? 1.25 : 1));
    if (t.timer) clearTimeout(t.timer);
    t.timer = setTimeout(() => this.#tapPassEnd(which), ((w.to - w.from) / this.project.rate) * 1000 + 120);
    this.#showTap();
  }

  #tapPassEnd(which: "band" | "part"): void {
    const t = this.#tap;
    if (!t || t.pass !== which) return;
    if (which === "band") return this.#tapPass("part");
    t.round++;
    if (t.band.length >= 4 && t.part.length >= 4) return this.#tapFinish();
    if (t.round >= 3) return this.cancelTapping("Not enough taps to work from. Tap Space on every beat you feel, in both parts.");
    const missing = [t.band.length < 4 ? "the band" : "", t.part.length < 4 ? t.plan.label : ""].filter(Boolean).join(" and with ");
    this.say(`Again: tap along with ${missing}.`);
    this.#tapPass("band");
  }

  /** Space while tapping: one tap, where the sound was heard, inside the window. */
  tapSpace(): void {
    const t = this.#tap;
    if (!t || !this.playing) return;
    const at = this.#heardAt() - t.plan.w.from;
    if (at < 0 || at > t.plan.w.to - t.plan.w.from) return;
    (t.pass === "band" ? t.band : t.part).push(at);
    this.#showTap();
  }

  /** "Let a virtual listener tap": the taps the automatic listener would make. */
  virtualTaps(): void {
    const t = this.#tap;
    if (!t) return;
    const found = this.#autoSync(t.plan);
    if (!found) return this.cancelTapping(NO_BEAT);
    this.#endTap();
    this.#syncApply(t.plan, found.ans);
  }

  #tapFinish(auto = false): void {
    const t = this.#tap!;
    const W = t.plan.w.to - t.plan.w.from;
    const taps = fromTaps({ band: [...t.band].sort((a, b) => a - b), part: [...t.part].sort((a, b) => a - b) }, W);
    this.#endTap();
    if (!taps) return this.say("Not enough taps to work from. Tap Space on every beat you feel, in both parts.", true);
    this.#syncApply(t.plan, this.#syncJudge(t.plan, taps, auto).ans);
  }

  #endTap(): void {
    if (this.#tap?.timer) clearTimeout(this.#tap.timer);
    this.#tap = null;
    if (this.playing) this.stop();
    this.#showTap();
  }

  /** Esc while tapping: nothing changes. */
  cancelTapping(reason?: string): void {
    if (!this.#tap) return;
    this.#endTap();
    if (reason) this.say(reason, true);
    else this.say("Sync cancelled. Nothing changed.");
  }

  /** Magic crossfade audio by source id, with the key of the recipe it was made from. */
  #magicKeys = new Map<string, string>();

  /** Render a magic crossfade's recipe with the engine (p. 29). */
  #renderMagic(r: MagicRecipe): { channels: Float32Array<ArrayBuffer>[]; found: Pick<MagicRecipe, "shift" | "coherence" | "lock" | "detuneUsed" | "residualCents" | "phaseDeg" | "hitCap">; locked: boolean } | null {
    const a = this.audio.get(r.a.source);
    const b = this.audio.get(r.b.source);
    if (!a || !b) return null;
    const rd = magicRead(this.project.rate, r);
    const count = Math.max(a.channels.length, b.channels.length) > 1 ? 2 : 1;
    const out = Array.from({ length: count }, () => this.engine.alloc(rd.n));
    try {
      const got = this.engine.mxfRender(a.channels, rd.aAt, b.channels, rd.bAt, { detune: r.cents, cap: rd.cap, steps: r.steps, join: rd.join, reference: r.reference, rate: this.project.rate, gainA: r.a.gain, gainB: r.b.gain }, out);
      const found = { shift: got.shift, coherence: got.coherence, lock: { l0: got.l0, l1: got.l1 }, detuneUsed: got.detune, residualCents: got.residualCents, phaseDeg: got.phaseDeg, hitCap: got.hitCap };
      return { channels: out.map((o) => this.engine.read(o)), found, locked: got.locked };
    } finally {
      for (const o of out) this.engine.free(o);
    }
  }

  #storeMagic(clipId: string, r: MagicRecipe, channels: Float32Array[]): void {
    const sid = magicSourceId(clipId);
    const old = this.audio.get(sid);
    if (old) for (const c of old.channels) this.engine.free(c);
    this.audio.set(sid, { channels: channels.map((c) => this.engine.load(c)) });
    this.#worker.postMessage({ type: "source", id: sid, channels } satisfies MixRequest);
    this.peaks.set(sid, computePeaks(channels));
    this.#magicKeys.set(sid, magicKey(r));
    this.peaksVersion++;
  }

  /** The clip layer (build prompt §13): every processed clip whose cache is out of date is
   *  rendered again from its recipe, here, so playback and export hear it at once. Only the
   *  clips whose recipe changed are rendered. */
  #fxKeys = new Map<string, string>();

  #ensureFx(): void {
    // A cache that no longer matches its clip's recipe is forgotten first, so it is never heard:
    // until the new one is made the clip plays dry.
    for (const [sid, key] of this.#fxKeys) {
      const id = sid.slice(3);
      if (this.graph.has(clipNode(id)) && this.graph.key(clipNode(id)) === key) continue;
      const old = this.audio.get(sid);
      if (old) for (const b of old.channels) this.engine.free(b);
      this.audio.delete(sid);
      this.#fxKeys.delete(sid);
      // The worker forgets its copy too, so no out-of-date render stays in memory; it makes the
      // new one itself, by recipe key, when a render or export needs it.
      this.#worker.postMessage({ type: "drop", id: sid } satisfies MixRequest);
    }
    // Out-of-date clips render in the worker, 250 ms after the last change, so the page never
    // waits on a long clip. A clip whose audio is still loading waits for it to arrive.
    const ready = (id: string) => {
      const c = this.project.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
      return !!c && this.audio.has(c.source) && this.#fxFailed.get(id) !== this.graph.key(clipNode(id));
    };
    if (this.graph.staleClips().some(ready)) this.#scheduleRenders();
    // An audition whose Noise editor (or Bloom) is gone ends.
    const a = this.noiseAudition;
    if (a && !hostOf(this.project, a.host)?.modules.some((m) => m.id === a.module)) {
      this.noiseAudition = undefined;
      this.#freeResonance();
    }
  }
  #fxFailed = new Map<string, string>();
  /** Why a processed clip's render failed, by clip (its Reverb window says it). */
  #fxFailWhy = new Map<string, string>();
  /** Auxes whose render failed at this recipe, and why: not asked again until it changes. */
  #auxFailed = new Map<string, { readonly key: string; readonly message: string }>();

  /** A processed clip's render came back from the worker. */
  #onClipFx(m: Extract<MixReply, { type: "clipfx" }>): void {
    if (!this.graph.has(clipNode(m.clip)) || this.graph.key(clipNode(m.clip)) !== m.key) return; // changed since; a newer render follows
    const c = this.project.tracks.flatMap((t) => t.clips).find((x) => x.id === m.clip);
    if (m.message) {
      this.#fxFailed.set(m.clip, m.key);
      this.#fxFailWhy.set(m.clip, m.message);
      this.graph.clipFailed(m.clip, m.key);
      this.say(`${c?.name ?? "A clip"} plays without its effects: ${m.message}`, true);
      return;
    }
    for (const [mid, st] of m.stats) this.#noiseStats.set(`${m.clip}:${mid}`, st);
    // The settings a Reverb's look was made at (the render is of this recipe).
    if (c) {
      for (const [mid, st] of m.stats) {
        const rv = "kind" in st && st.kind === "reverb-quad" ? effectsOf(this.project, c).find((x) => x.id === mid) : undefined;
        if (rv?.kind === "reverb" && rv.quadReverb) this.#reverbFrom.set(`${m.clip}:${mid}`, rv.quadReverb);
      }
    }
    const sid = fxSourceId(m.clip);
    const old = this.audio.get(sid);
    if (old) for (const b of old.channels) this.engine.free(b);
    this.audio.delete(sid);
    if (m.channels) {
      this.audio.set(sid, { channels: m.channels.map((b) => this.engine.load(b)), ...(m.energy ? { energy: m.energy } : {}) });
      this.#fxKeys.set(sid, m.key);
      // The Deck draws the processed audio in the clip (owner's notes, 2026-12-09).
      this.peaks.set(sid, computePeaks(m.channels));
    } else this.peaks.delete(sid);
    this.peaksVersion++;
    this.graph.clipRendered(m.clip, m.key);
    this.#changed();
  }

  /** Every magic crossfade's audio matches its recipe (p. 30, ensureMagic): after an undo, a redo
   *  or a History switch the cache is made again from the recipe, so snapshots never hold audio. */
  #ensureMagic(): void {
    for (const t of this.project.tracks) {
      for (const c of t.clips) {
        if (!c.magic || this.#magicKeys.get(magicSourceId(c.id)) === magicKey(c.magic)) continue;
        const got = this.#renderMagic(c.magic);
        if (got) this.#storeMagic(c.id, c.magic, got.channels);
      }
    }
  }

  /** The engine's ear for the magic crossfade's analysis. */
  readonly #ear: MxfEar = {
    analyze: (a, b) => {
      const x = this.audio.get(a.source);
      const y = this.audio.get(b.source);
      return x && y ? this.engine.mxfAnalyze(x.channels, a.centre, y.channels, b.centre, this.project.rate) : null;
    },
  };

  /** The area a refusal shakes, for half a second from `at` on the page's clock (p. 29). */
  shake: Flash | null = null;
  /** A new magic crossfade's area, glittering for 1.5 s from `at` (p. 30). */
  sparkle: Flash | null = null;

  /** Show the shake or the sparkle for its length; a newer one is not cut short by an older timer. */
  #flash(kind: "shake" | "sparkle", f: Omit<Flash, "at" | "dur">, dur: number): void {
    const made: Flash = { ...f, at: performance.now(), dur };
    this[kind] = made;
    setTimeout(() => {
      if (this[kind] !== made) return;
      this[kind] = null;
      this.#changed();
    }, dur);
  }
  /** The last refusal, mentioned on the steps card while it is open (p. 29). */
  magicNote: string | null = null;

  /** ⌥X: join two takes over the highlighted area (pp. 28–30). With one clip selected and another
   *  after it, the area is the join and 0.35 s either side. */
  magicCrossfade(): void {
    const p = this.project;
    const v = this.view;
    let area = v.area && v.area.first === v.area.last ? v.area : null;
    // While the seam chip asks how two clips should meet, ⌥X is its ✦ Magic (Clip Desk artifact):
    // the overlap and 0.35 s either side.
    const seam = !area && this.seam?.project === p ? this.#seamArea(this.seam) : null;
    if (seam) {
      area = seam;
      this.seam = null;
      this.view = { ...this.view, selectedClips: [], area };
    }
    if (!area && v.selectedClips.length === 1) {
      const f = findClip(p, v.selectedClips[0]!);
      const next = f ? f.track.clips.filter((c) => c.id !== f.clip.id && c.start >= f.clip.start).sort((x, y) => x.start - y.start)[0] : undefined;
      if (f && next) {
        const j = Math.min(clipEnd(f.clip), next.start) === next.start ? next.start : clipEnd(f.clip);
        const pad = Math.round(0.35 * p.rate);
        area = { first: f.ti, last: f.ti, from: Math.max(0, j - pad), to: j + pad };
      }
    }
    const plan = planMagic(p, area, this.#ear);
    if (!plan.ok) {
      // Shaken side to side for half a second (held still under reduced motion): the area, or
      // with none the visible stretch of the selected channel, as in the Clip Desk artifact.
      const row = area ? area.first : Math.max(0, p.tracks.findIndex((t) => t.id === v.selectedTrack));
      if (p.tracks[row]) this.#flash("shake", area ? { row, from: area.from, to: area.to } : { row, from: v.t0, to: v.t0 + Math.round((this.width / v.pps) * p.rate) }, 500);
      if (this.magicCard) this.magicNote = plan.reason;
      return this.say(plan.reason, true, 6_000);
    }
    const got = this.#renderMagic(plan.recipe);
    if (!got) return this.say("The audio of these clips is not loaded yet. Try again in a moment.", true);
    if (!got.locked) {
      const why = "A note starts inside every stretch around the join where the two clips could share a pitch. Highlight a stretch where both clips hold a note.";
      if (area) this.#flash("shake", { row: area.first, from: area.from, to: area.to }, 500);
      return this.say(why, true, 6_000);
    }
    const recipe: MagicRecipe = { ...plan.recipe, ...got.found };
    let id = "";
    const r = this.history.apply(MXF_NAME, (q) => {
      const e = applyMagic(q, plan.row, recipe);
      if (e.ok) id = e.id!;
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#storeMagic(id, recipe, got.channels);
    this.magicNote = null;
    this.#flash("sparkle", { row: plan.row, from: recipe.from, to: recipe.to }, 1500);
    this.view = { ...this.view, selectedClips: [id], area: null, selectedTrack: p.tracks[plan.row]!.id };
    this.#prune();
    this.say(`${MXF_NAME} done on ${p.tracks[plan.row]!.name}: ${magicSummary(p.rate, recipe)}. ⌘Z undoes.`);
    this.#playJoin(recipe);
  }

  /** "How should they meet?" (Clip Desk artifact): offered after a crossfade is dragged at a seam;
   *  gone as soon as anything else changes. */
  seam: Seam | null = null;

  /** A crossfade drag was released between two clips. */
  offerSeam(left: string, right: string): void {
    const p = this.project;
    const f = findClip(p, left);
    const b = findClip(p, right);
    if (!f || !b || f.clip.magic || b.clip.magic || clipEnd(f.clip) <= b.clip.start) return;
    this.seam = { row: f.ti, left, right, project: p };
    this.#changed();
  }

  /** The seam chip's area for the magic crossfade: the overlap and 0.35 s either side. */
  #seamArea(sm: Seam): { first: number; last: number; from: number; to: number } | null {
    const p = this.project;
    const a = findClip(p, sm.left)?.clip;
    const b = findClip(p, sm.right)?.clip;
    if (!a || !b) return null;
    const pad = Math.round(0.35 * p.rate);
    return { first: sm.row, last: sm.row, from: Math.max(0, Math.min(b.start, clipEnd(a)) - pad), to: Math.max(b.start, clipEnd(a)) + pad };
  }

  /** Edge to edge (the seam chip): both clips meet at the middle of the overlap. One step. */
  seamEdgeToEdge(): void {
    const sm = this.seam;
    if (!sm || sm.project !== this.project) return;
    this.seam = null;
    const r = this.history.apply("Edge to edge", (q) => {
      const a = findClip(q, sm.left)?.clip;
      const b = findClip(q, sm.right)?.clip;
      if (!a || !b) return { ok: false, reason: "Those clips are no longer in the channel." };
      return setCrossfade(q, a.id, b.id, 0);
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    this.say("Edge to edge: the two clips just touch. ⌘Z undoes.");
  }

  /** Crossfade (the seam chip): kept as it is. */
  seamKeep(): void {
    if (!this.seam) return;
    this.seam = null;
    this.say("Crossfade kept. Drag either of its ends, or its middle, to change it.");
  }

  /** Play the join with 1.2 s either side (p. 30). */
  #playJoin(r: MagicRecipe): void {
    const rate = this.project.rate;
    const from = Math.max(0, r.from - Math.round(1.2 * rate));
    if (this.playing) this.stop();
    void this.#play(from, Math.min(projectLength(this.project), r.to + Math.round(1.2 * rate)));
  }

  /** The magic crossfade whose steps card is open (✦ How it worked). */
  magicCard: string | null = null;

  openMagicCard(id: string | null): void {
    // The chip reads Hide steps while its card is open (p. 22): pressing it again closes it.
    if (id && id === this.magicCard) id = null;
    this.magicCard = id && findClip(this.project, id)?.clip.magic ? id : null;
    this.magicNote = null;
    this.#changed();
  }

  /** A switch or the cap on the steps card: rendered again from the recipe, one step (p. 30). */
  magicStep(id: string, change: { readonly steps?: MagicRecipe["steps"]; readonly capMs?: number }): void {
    const c = findClip(this.project, id)?.clip;
    if (!c?.magic) return this.say("That magic crossfade is no longer in the channel.", true);
    const next: MagicRecipe = { ...c.magic, ...change };
    if (!(next.capMs >= 0 && next.capMs <= 20)) return this.say("The phase cap goes from 0 to 20 ms.", true);
    const room = change.capMs !== undefined ? magicCapRoom(this.project, id, next.capMs) : null;
    if (room) {
      this.magicNote = room;
      return this.say(room, true);
    }
    const got = this.#renderMagic(next);
    if (!got) return this.say("The audio of these clips is not loaded yet. Try again in a moment.", true);
    if (!got.locked) return this.say("A note starts inside every stretch around the join where the two clips could share a pitch. Nothing changed.", true);
    const made: MagicRecipe = { ...next, ...got.found };
    // The undo names of the owner's MXF notes: "Magic: pitch off", "Magic: phase cap".
    const what = change.capMs !== undefined ? "phase cap" : (["pitch", "phase", "blend"] as const).filter((k) => change.steps![k] !== c.magic!.steps[k]).map((k) => `${k === "blend" ? "fade" : k} ${change.steps![k] ? "on" : "off"}`).join(", ");
    const label = `Magic: ${what}`;
    const r = this.history.apply(label, (q) => restyleMagic(q, id, { steps: made.steps, capMs: made.capMs, ...got.found }), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#storeMagic(id, made, got.channels);
    this.say(`${label}: ${magicSummary(this.project.rate, made)}. ⌘Z undoes.`);
    this.#playJoin(made);
  }

  /** Click (p. 24): the metronome mixed into playback on the grid's beats. View state. */
  click = false;

  toggleClick(): void {
    this.click = !this.click;
    this.say(this.click ? "Click is on." : "Click is off.");
    if (this.playing) {
      const at = this.view.playhead;
      this.stop();
      void this.#play(at, projectLength(this.project));
    }
  }

  /** ⌥K: Grid to beat (pp. 24–25, "Follow the music"). Listens to the selected clips (a set
   *  comes with its clips), else the selected channel, else the first (owner's notes, 2026-12-10:
   *  ⌥K "should be applied when clicking on the audio clip or set or channel which is to determine
   *  how tempo and swing evolve"). The grid takes the beats and the swing found, beat by beat, in
   *  one step; the click comes on and six seconds from just before the playhead play. */
  followMusic(): void {
    const p = this.project;
    const v = this.view;
    const length = projectLength(p);
    const picked = v.selectedClips.map((id) => findClip(p, id)).filter((f): f is NonNullable<typeof f> => f !== null);
    let ti: number;
    let name: string;
    let parts: Track[];
    if (picked.length > 0) {
      const ids = new Set(picked.map((f) => f.clip.id));
      const rows = [...new Set(picked.map((f) => f.ti))].sort((a, b) => a - b);
      ti = rows[0]!;
      // Each channel heard with only the chosen clips in it.
      parts = rows.map((i) => {
        const t = p.tracks[i]!;
        return { ...t, clips: t.clips.filter((c) => ids.has(c.id)) };
      });
      const set = selectionSet(p, v.selectedClips, v.tier);
      name = set ? set.name : picked.length === 1 ? picked[0]!.clip.name : `${picked.length} clips`;
    } else {
      ti = followChannel(p, v.selectedTrack, true);
      const why = cannotFollow(p, ti);
      if (why) return this.say(why, true);
      parts = [p.tracks[ti]!];
      name = p.tracks[ti]!.name;
    }
    // Heard as it plays now: rendered through resolve, cuts, takes and gains included (step 1).
    let found: FoundBeats | null = null;
    if (parts.length === 1) {
      const t = renderTrack(this.engine, p, parts[0]!, this.audio, 0, length);
      try {
        found = this.engine.follow(t.stereo ? [t.l, t.r] : [t.l], 0, length, p.rate, FOLLOW_START_BPM, followHint(p));
      } finally {
        freeTrack(this.engine, t);
      }
    } else {
      // A set across channels: each channel's mono sum added into one buffer, for listening only.
      const sum = this.engine.alloc(length);
      try {
        for (const part of parts) {
          const t = renderTrack(this.engine, p, part, this.audio, 0, length);
          try {
            const args = { sourceStart: 0, start: 0, length, gain: t.stereo ? 0.5 : 1, fadeIn: 0, fadeOut: 0, rootFadeIn: false };
            this.engine.addPiece(sum, 0, t.l, args);
            if (t.stereo) this.engine.addPiece(sum, 0, t.r, args);
          } finally {
            freeTrack(this.engine, t);
          }
        }
        found = this.engine.follow([sum], 0, length, p.rate, FOLLOW_START_BPM, followHint(p));
      } finally {
        this.engine.free(sum);
      }
    }
    const label = `Grid to beat · ${name}`;
    const r = this.history.apply(label, (q) => conformGrid(q, ti, found, name), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#doubtAt = null;
    this.tempoK = null;
    this.click = true;
    const g = this.project.grid;
    const n = g.doubt.length;
    const a = tempoAround(this.project, g.beats![Math.min(g.beats!.length - 1, 4)]!);
    const b = tempoAround(this.project, g.beats![Math.max(0, Math.min(g.beats!.length - 1, Math.floor(length / (60 / a * p.rate)) - 5))]!);
    const drift = Math.abs(a - b) >= 0.5 ? `, moving from ${a.toFixed(1)} to ${b.toFixed(1)} bpm along the way` : ` at ${a.toFixed(1)} bpm`;
    this.say(`Grid to beat: the grid follows ${name}${drift}; bar 1 is its first hit. Click is on.${n ? ` ${n} ${n === 1 ? "beat is" : "beats are"} doubtful: press N to look at ${n === 1 ? "it" : "them"}.` : " ⌘Z undoes."}`);
    const from = Math.max(0, this.view.playhead - Math.round(0.1 * p.rate));
    if (this.playing) this.stop();
    void this.#play(from, Math.min(length, from + 6 * p.rate));
  }

  // -------------------------------------------------------------------------------------------
  // K and ⌘K: a tempo node on a highlighted hit (owner's notes, 2026-12-10).

  /** K's pending node: the hit, the grid position it will hold and ⌘K's counted note. View state
   *  until it is set; drawn as a marker on the ruler. */
  tempoK: TempoK | null = null;
  #kProject: Project | null = null;

  /** The hit K works on, as Snap finds it (p. 25): the strongest transient in a highlight on one
   *  clip, or the first selected clip's anchor. */
  #kHit(): { readonly hit: number } | { readonly reason: string } {
    const p = this.project;
    const v = this.view;
    if (v.area && v.area.first === v.area.last) {
      const h = hitIn(p, this.analysis, { row: v.area.first, from: v.area.from, to: v.area.to }, "choose the hit K pins a beat to");
      if (!h.ok) return { reason: h.reason };
      // The highlight shrinks to the audio inside it (owner's list, 2026-12-19).
      const from = Math.max(v.area.from, h.clip.start);
      const to = Math.min(v.area.to, h.clip.start + h.clip.length);
      if (from !== v.area.from || to !== v.area.to) this.view = { ...v, area: { ...v.area, from, to } };
      return { hit: h.hit };
    }
    const lead = v.selectedClips.map((id) => findClip(p, id)?.clip).filter((c): c is Clip => !!c).sort((a, b) => a.start - b.start)[0];
    if (!lead) return { reason: "Highlight a hit in a clip (a note's start), then press K to pin a beat of the grid to it." };
    const an = anchorOf(p, lead, this.analysis);
    if (!an) return { reason: `${lead.name} has no clear hit. Highlight a note's start inside it and press K again.` };
    return { hit: lead.start + (an.at - lead.sourceStart) };
  }

  /** ⌘K's first guess: the eighth of its bar nearest the hit. */
  #countedNear(hit: number): CountedNote {
    const p = this.project;
    const b = beatAt(p, hit);
    let { bar } = barOfBeat(p, Math.floor(b + 1e-9));
    const m = meterOfBar(p, bar);
    const len = m.unit / 8;
    let which = Math.round((b - barStart(p, bar)) / len) + 1;
    if (which > Math.round(m.beats / len)) {
      bar += 1;
      which = 1;
    }
    return { bar, note: 8, tuplet: 0, which: Math.max(1, which) };
  }

  /** Show K's marker for a position (or a counted note) on the hit, with why it cannot be set. */
  #showK(hit: number, counted: CountedNote | null, pos?: number): void {
    const p = this.project;
    let at = pos ?? this.tempoK?.pos ?? nearestPos(p, beatAt(p, hit));
    let why: string | null = null;
    if (counted) {
      const c = countedPos(p, counted);
      if (typeof c === "string") why = c;
      else at = c;
    }
    if (why === null) {
      const r = setTempoNode(p, at, hit);
      why = r.ok ? null : r.reason;
    }
    this.tempoK = { hit, pos: at, counted, why };
    this.#kProject = p;
    if (why) this.say(why, true);
    else {
      const ms = Math.round(((hit - beatTime(p, posBeat(p, at))) / p.rate) * 1000);
      this.say(`K: ${posName(p, at)} goes onto this hit, ${Math.abs(ms)} ms ${ms >= 0 ? "later" : "earlier"} than its line now. ← → ${counted ? "the next or previous note" : "another beat, ⌘K a subdivision"}; Enter or a click elsewhere sets it, Esc cancels.`);
    }
    this.#changed();
  }

  /** K (⌘K counts a subdivision): put the marker on the highlighted hit, on the nearest beat. */
  tempoKey(counted: boolean): void {
    const k = this.tempoK;
    if (k && counted && !k.counted) return this.#showK(k.hit, this.#countedNear(k.hit));
    const h = this.#kHit();
    if ("reason" in h) return this.say(h.reason, true);
    if (counted) return this.#showK(h.hit, this.#countedNear(h.hit));
    this.#showK(h.hit, null, nearestPos(this.project, beatAt(this.project, h.hit)));
  }

  /** ← →: another beat, or the next or previous counted note. */
  tempoKStep(dir: 1 | -1): void {
    const k = this.tempoK;
    if (!k) return;
    if (k.counted) return this.#showK(k.hit, { ...k.counted, which: Math.max(1, k.counted.which + dir) });
    this.#showK(k.hit, null, k.pos + dir);
  }

  /** ⌘K's card: the bar, the kind of note, the tuplet or which note changed. */
  tempoKCount(change: Partial<CountedNote>): void {
    const k = this.tempoK;
    if (!k?.counted) return;
    this.#showK(k.hit, { ...k.counted, ...change });
  }

  /** Enter or a click elsewhere: set the node, one step. When it cannot be set the marker stays,
   *  so another beat can be picked. */
  tempoKCommit(): void {
    const k = this.tempoK;
    if (!k) return;
    if (k.why) return this.say(k.why, true);
    const name = posName(this.project, k.pos);
    const r = this.history.apply(`Tempo node · ${name}`, (q) => setTempoNode(q, k.pos, k.hit), now());
    if (!r.ok) {
      this.tempoK = { ...k, why: r.reason };
      this.say(r.reason, true);
      return this.#changed();
    }
    this.tempoK = null;
    this.say(`Tempo node · ${name}: the grid now passes through this hit, and the beats around it follow. ⌘Z undoes.`);
    this.#changed();
  }

  /** Esc: no node. */
  tempoKCancel(): void {
    if (!this.tempoK) return;
    this.tempoK = null;
    this.say("No tempo node was set. Nothing changed.");
    this.#changed();
  }

  /** The grid's typed settings (owner's notes, 2026-12-09): tempo, metre, key, swing and bar 1.
   *  Each is one step. */
  gridEdit(change: { readonly bpm?: number; readonly meter?: { readonly beats: number; readonly unit: number }; readonly key?: string | null; readonly swing?: number; readonly barOne?: boolean }): void {
    const p = this.project;
    let label = "";
    let edit: (q: Project) => Edit;
    if (change.bpm !== undefined) {
      const v = change.bpm;
      label = `Tempo ${v} bpm`;
      edit = (q) => setTempo(q, v);
    } else if (change.meter) {
      const m = change.meter;
      label = `Metre ${m.beats}/${m.unit}`;
      edit = (q) => setMeter(q, m.beats, m.unit);
    } else if (change.key !== undefined) {
      const k = change.key;
      label = k ? `Key ${k}` : "No key";
      edit = (q) => setKey(q, k);
    } else if (change.swing !== undefined) {
      const w = change.swing;
      label = `Swing ${w} %`;
      edit = (q) => setSwing(q, w);
    } else if (change.barOne) {
      const at = this.view.playhead;
      label = "Bar 1 here";
      edit = (q) => setBarOne(q, at);
    } else return;
    const followed = p.grid.beats !== null;
    const r = this.history.apply(label, edit, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#changed();
    if (change.bpm !== undefined) this.say(`The grid is straight at ${change.bpm} bpm${followed ? "; the beats Grid to beat found are replaced (⌘Z brings them back)" : ""}. Bar 1 stays where it was.`);
    else if (change.barOne) this.say(`Bar 1 starts at ${(barOneTime(this.project) / p.rate).toFixed(2)} s; the bars before it are the pre-roll: 0, −1, −2…`);
    else this.say(`${label}. ⌘Z undoes.`);
  }

  /** Reset grid (p. 25): the straight 100 bpm grid, one step. */
  resetGrid(): void {
    const r = this.history.apply("Reset grid", resetGrid, now());
    if (!r.ok) return this.say(r.reason, true);
    this.#doubtAt = null;
    this.say("The grid is straight again: 100 bpm. ⌘Z undoes.");
  }

  #doubtAt: number | null = null;

  /** N: centre the view on the next doubtful beat (p. 25). */
  nextDoubt(): void {
    const p = this.project;
    const i = nextDoubt(p, this.#doubtAt);
    if (i === null) return this.say("No doubtful beats.");
    this.#doubtAt = i;
    const at = Math.round(beatTime(p, i));
    const span = (this.width / Math.max(1, this.view.pps)) * p.rate;
    this.view = { ...this.view, playhead: at, t0: Math.max(0, Math.round(at - span / 2)) };
    this.say(`Beat ${barBeat(p, at)} is doubtful: the drums thin out here. Listen with the click, and if the line is off, run Grid to beat again from another channel, or Reset grid.`);
    this.#changed();
  }

  /** The set whose name the context strip is asking for, right after ⌘G (p. 33). */
  namingSet: string | null = null;

  /** Switch the set tier (p. 33): the status lists the tier's sets. A selection that is exactly a
   *  set of the new tier stays selected. */
  setTier(n: number): void {
    if (!Number.isInteger(n) || n < 1 || n > MAX_TIER) return;
    const p = this.project;
    const sel = this.view.selectedClips;
    const same = selectionSet(p, sel, n);
    const keep = same !== null && same.tier === n;
    this.view = { ...this.view, tier: n, selectedClips: keep ? sel : n === 1 ? sel : [] };
    const sets = p.sets.filter((s) => s.tier === n);
    this.say(n === 1 ? "Tier 1: every clip on its own." : sets.length === 0 ? `Tier ${n} has no sets yet. Select two or more clips and press ⌘G.` : `Tier ${n}: ${sets.map((s) => `${s.name} (${s.ids.length} clips)`).join(", ")}.`);
  }

  /** L normalizes loudness to −23 LUFS, ⇧L peak to −3 dBFS, ⌥ every channel (p. 34). Gain only:
   *  one step, shown in the gain pill. */
  normalize(peak: boolean, everyChannel: boolean): void {
    const p = this.project;
    const units = normalizeUnits(p, this.view, everyChannel);
    if (typeof units === "string") return this.say(units, true);
    const target = peak ? NORMALIZE_PEAK_DB : NORMALIZE_LUFS;
    const changes: { ids: readonly string[]; changeDb: number; name: string; skipped: boolean; limited: boolean }[] = [];
    for (const u of units) {
      const m = measureUnit(this.engine, p, this.audio, u, peak ? "peak" : "loudness");
      const d = normalizeChange(m, target);
      changes.push({ ids: u.ids, changeDb: d ?? 0, name: u.name, skipped: d === null, limited: d !== null && d !== target - m });
    }
    const live = changes.filter((c) => !c.skipped);
    if (live.length === 0) return this.say(peak ? "Silent: nothing to normalize." : "Silent, or shorter than the 0.4 s loudness needs: nothing to normalize.", true);
    const moved = live.filter((c) => Math.abs(c.changeDb) >= NORMALIZE_ALREADY_DB);
    if (moved.length === 0) return this.say(`Already there: ${peak ? "−3 dBFS peak" : "−23 LUFS"}.`);
    const label = `Normalize ${peak ? "peak" : "loudness"}${everyChannel ? " (all channels)" : ""}`;
    const r = this.history.apply(label, (q) => applyNormalize(q, live), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    const now_ = peak ? "−3 dBFS peak" : "−23 LUFS";
    const one = moved[0]!;
    const fmt = (d: number) => `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} dB`;
    const skipped = changes.length - live.length;
    const limited = moved.filter((c) => c.limited).length;
    this.say(`${moved.length === 1 ? `${one.name}: ${fmt(one.changeDb)}` : `${moved.length} units, ${fmt(Math.min(...moved.map((c) => c.changeDb)))} to ${fmt(Math.max(...moved.map((c) => c.changeDb)))}`}, ${limited ? `${limited === moved.length ? "" : `${limited} `}limited to ±40 dB, short of ${now_}` : `now ${now_}`}${skipped ? `; ${skipped} silent left as ${skipped === 1 ? "it was" : "they were"}` : ""}. ⌘Z undoes.`);
  }

  /** ⇧⌘X: remove the highlighted time, rounded to beat lines, from every channel (p. 32). */
  rippleCut(): void {
    const a = this.view.area;
    if (!a) return this.say("Highlight the stretch to take out first.", true);
    let span: { from: number; to: number } | undefined;
    this.edit("Ripple cut", (p) => {
      const e = rippleCut(p, a.from, a.to);
      if (e.ok) span = e.span;
      return e;
    });
    if (!span) return;
    const p = this.project;
    this.setView({ ...this.view, area: null, selectedClips: [], playhead: span.from });
    this.say(`Ripple cut: took ${((span.to - span.from) / p.rate).toFixed(2)} s out at ${barBeat(p, span.from)} on every channel; everything after moved up and the grid closed. ⌘Z undoes.`);
  }

  /** The Deck's clipboard: view state, never in the project or an undo step (p. 32). */
  clipboard: Clipboard | null = null;

  /** What ⌘C, ⌘X and ⌘D work on: the highlighted area, or the extent of the selected clips. */
  #copySpan(): { first: number; last: number; from: number; to: number } | null {
    const v = this.view;
    if (v.area) return v.area;
    return v.selectedClips.length ? clipsExtent(this.project, v.selectedClips) : null;
  }

  /** ⌘C: copy the audio as it plays (p. 32). */
  copy(): boolean {
    const span = this.#copySpan();
    if (!span) {
      this.say("Highlight an area or select clips first.", true);
      return false;
    }
    const c = copyArea(this.project, span.first, span.last, span.from, span.to);
    if (!c.ok) {
      this.say(c.reason, true);
      return false;
    }
    this.clipboard = c.clipboard;
    const n = c.clipboard.rows.length;
    this.say(`Copied ${((span.to - span.from) / this.project.rate).toFixed(2)} s${n > 1 ? ` on ${n} channels` : ""}. ⌘V pastes at the playhead on the selected channel.`);
    return true;
  }

  /** ⌘V pastes by the playhead onto the selected channel, keeping where the copy sat against the
   *  grid (owner's notes, 2026-12-10); ⇧⌘V in place (same time, the selected channel). The pasted
   *  span stays highlighted (p. 32). */
  paste(inPlace: boolean): void {
    const cb = this.clipboard;
    if (!cb) return this.say("Nothing copied yet: highlight an area or select clips, then ⌘C.", true);
    const ti = this.project.tracks.findIndex((t) => t.id === this.view.selectedTrack);
    if (ti < 0) return this.say("Click a channel's name to choose where to paste.", true);
    const at = inPlace ? cb.from : pastePoint(this.project, cb, this.view.playhead);
    const before = this.history.latestId;
    this.#pasteAt(cb, ti, at, inPlace ? "Paste in place" : "Paste");
    if (inPlace || this.history.latestId === before) return;
    const off = Math.round((cb.offset / this.project.rate) * 1000);
    this.say(`Paste · ${this.project.tracks[ti]!.name} at ${barBeat(this.project, at)}: ${off === 0 ? "on an eighth of the grid, as the copy was" : `${Math.abs(off)} ms ${off > 0 ? "after" : "before"} an eighth of the grid, as the copy was`}. ⌘Z undoes.`);
  }

  /** ⌘D duplicates the area or clips immediately after themselves (p. 32). */
  duplicate(): void {
    const span = this.#copySpan();
    if (!span) return this.say("Highlight an area or select clips first.", true);
    const c = copyArea(this.project, span.first, span.last, span.from, span.to);
    if (!c.ok) return this.say(c.reason, true);
    this.#pasteAt(c.clipboard, span.first, span.to, "Duplicate");
  }

  #pasteAt(cb: Clipboard, ti: number, at: number, label: string): void {
    let area: { from: number; to: number; first: number; last: number } | undefined;
    const name = this.project.tracks[ti]?.name ?? "channel";
    const r = this.edit(`${label} · ${name}`, (p) => {
      const e = pasteAt(p, cb, ti, at);
      if (e.ok) area = e.area;
      return e;
    });
    void r;
    if (area) this.setView({ ...this.view, area, selectedClips: [], selectedTrack: this.project.tracks[ti]!.id });
  }

  /** ⌘G: make a set of the selected clips, or of the pieces of a highlighted area (pp. 33–34). A
   *  selection that already is a set switches to its tier instead. */
  /** The Split chip (owner's notes, 2026-12-09 and 2026-12-10): a highlighted area becomes a clip
   *  of its own, cut at the area's edges and selected; otherwise the selected clip, or the set's
   *  clips, are cut in two at the playhead. With nothing highlighted, the clip under the playhead on
   *  the selected channel is cut: a second click on a clip places the playhead and lets the
   *  highlight go (owner's notes, 2026-12-23). */
  split(): void {
    const v = this.view;
    const p = this.project;
    let ids = v.selectedClips.filter((id) => anyClip(p, id) !== null);
    if (ids.length === 0 && !v.area) {
      const under = p.tracks.find((t) => t.id === v.selectedTrack)?.clips.find((c) => v.playhead > c.start && v.playhead < clipEnd(c));
      if (under) ids = [under.id];
    }
    if (ids.length === 0 && !v.area) return this.say("Click a clip where the cut goes, or highlight an area, then press C.", true);
    const names = v.area ? "the highlighted area" : [...new Set(ids.map((id) => anyClip(p, id)!.name))].join(", ");
    let made: readonly string[] = [];
    const label = `Split · ${v.area ? "area" : names}`;
    const r = this.history.apply(label, (q) => {
      const e = splitClips(q, ids, v.playhead, v.area);
      if (e.ok) made = e.ids ?? [];
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    // An area's audio is now a clip of its own and stays selected. After a cut at the playhead one
    // clip leaves its second piece selected, so a drag, ↑ ↓ or Delete that follows takes that piece
    // alone; a set keeps all of its pieces.
    const after = v.area || ids.length !== 1 ? made : made.filter((id) => anyClip(this.project, id)!.start >= v.playhead);
    this.view = { ...this.view, selectedClips: [...(after.length ? after : made)], area: null };
    this.#prune();
    this.say(v.area ? `${label}: the highlighted audio is a clip of its own and plays exactly as before. ⌘J merges the pieces again; ⌘Z undoes.` : `${label}: it plays exactly as before. ⌘J merges the pieces again; ⌘Z undoes.`);
    this.#changed();
  }

  /** ⌘J merge: the selected clips on one channel become one clip. */
  merge(): void {
    const v = this.view;
    const first = anyClip(this.project, v.selectedClips[0] ?? "");
    const label = `Merge · ${first?.name ?? "clips"}`;
    let id = v.selectedClips[0] ?? "";
    const r = this.history.apply(label, (q) => {
      const e = mergeClips(q, v.selectedClips);
      if (e.ok && e.id) id = e.id;
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    this.view = { ...this.view, selectedClips: [id], area: null };
    this.#prune();
    this.say(`${label}: ${v.selectedClips.length} pieces are one clip again. ⌘Z undoes.`);
    this.#changed();
  }

  /** ⌥← ⌥→ nudge (the editing research, upgrade 9): the selected clips move by one grid step,
   *  so the first of them lands on the next eighth line that way; with ⌘ (magnet off) by 1 ms.
   *  Each press is one step and the status line says how far. */
  nudge(dir: 1 | -1, fine: boolean): void {
    const p = this.project;
    const clips = this.view.selectedClips.map((id) => anyClip(p, id)).filter((c): c is Clip => c !== null);
    if (clips.length === 0) return this.say("Select a clip first: ⌥← and ⌥→ nudge the selected clips by one grid step, ⌥⌘ by 1 ms.", true);
    if (clips.some((c) => c.magic)) return this.say(MAGIC_NUDGE, true);
    const first = Math.min(...clips.map((c) => c.start));
    const dt = fine ? dir * Math.max(1, Math.round(p.rate / 1000)) : eighthLine(p, first + dir, dir > 0 ? "later" : "earlier") - first;
    if (dt === 0 || first + dt < 0) return this.say("Nothing can start before zero: the clip is at the start already.", true);
    const names = [...new Set(clips.map((c) => c.name))];
    const label = `Nudge · ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;
    const r = this.history.apply(label, (q) => moveClips(q, clips.map((c) => c.id), dt, 0), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    const ms = (dt / p.rate) * 1000;
    const by = fine ? `${dir > 0 ? "+" : "−"}1 ms` : `to ${barBeatAt(this.project, first + dt)} (${ms >= 0 ? "+" : "−"}${Math.abs(ms).toFixed(0)} ms, one grid step)`;
    this.say(`${label}: ${by}. ⌥⌘ nudges 1 ms; ⌘Z undoes.`);
    this.#changed();
  }

  /** Trim start here, Trim end here (the editing research, upgrade 10): the selected clip's edge
   *  goes to the playhead; the audio stays in time. One step. */
  trimToPlayhead(side: "start" | "end"): void {
    const p = this.project;
    const at = this.view.playhead;
    const c = this.view.selectedClips.length === 1 ? anyClip(p, this.view.selectedClips[0]!) : null;
    if (!c) return this.say("Select one clip and put the playhead inside it, then Trim start here or Trim end here.", true);
    if (at <= c.start || at >= clipEnd(c)) return this.say(`The playhead is outside ${c.name}: put it inside the clip first.`, true);
    const label = `Trim ${side} · ${c.name}`;
    const r = this.history.apply(label, (q) => (side === "start" ? trimStart(q, c.id, at) : trimEnd(q, c.id, at)), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    this.say(`${label}: the ${side} is at the playhead (${barBeat(this.project, at)}); the audio stays in time. ⌘Z undoes.`);
    this.#changed();
  }

  /** Mark an area by ear (the editing research, upgrade 4): , puts the area's start at the
   *  playhead, . its end, while playing or not. The rows are the area's, else the selected
   *  channel's, else the selected clip's. Selecting is not a step. */
  #markIn: { readonly at: number; readonly row: number } | null = null;
  markByEar(edge: "start" | "end"): void {
    const p = this.project;
    const v = this.view;
    const at = this.playing && this.#context ? this.#heardAt() : v.playhead;
    const clipRow = v.selectedClips.length ? p.tracks.findIndex((t) => t.clips.some((c) => c.id === v.selectedClips[0])) : -1;
    const row = v.area ? v.area.first : v.selectedTrack ? p.tracks.findIndex((t) => t.id === v.selectedTrack) : clipRow;
    if (row < 0) return this.say("Click a channel's name first: , and . mark the area on the selected channel.", true);
    const last = v.area ? v.area.last : row;
    if (edge === "start") {
      if (v.area && v.area.to > at) {
        this.setView({ ...v, area: { ...v.area, from: at }, selectedClips: [] });
        this.#markIn = null;
      } else {
        this.#markIn = { at, row };
        this.#changed();
      }
      return this.say(`Area starts at ${barBeat(p, at)}. Press . where it ends.`);
    }
    const from = this.#markIn && this.#markIn.row === row ? this.#markIn.at : v.area ? v.area.from : null;
    if (from === null) return this.say("Press , where the area starts first, then . where it ends.", true);
    if (at <= from) return this.say(`The end must come after the start (${barBeat(p, from)}): press . later in the song.`, true);
    this.#markIn = null;
    this.setView({ ...v, area: { from, to: at, first: Math.min(row, last), last: Math.max(row, last) }, selectedClips: [] });
    this.say(`Area ${barBeat(p, from)} → ${barBeat(p, at)} (${((at - from) / p.rate).toFixed(2)} s) on ${p.tracks[row]!.name}${last !== row ? " and below" : ""}.`);
  }

  /** Where the area's start was marked with , before its end (drawn on the ruler). */
  get markIn(): number | null {
    return this.#markIn?.at ?? null;
  }

  /** Where ⌘Space will start, when that is not the playhead itself: the last click on a
   *  timeline. Drawn as a marker on the ruler. */
  get returnAt(): number | null {
    return this.#clickAt !== null && this.#clickAt !== this.view.playhead ? this.#clickAt : null;
  }

  /** [ and ]: the selected clips move until they meet the clip before or after them (owner's
   *  notes, 2026-12-21). One step. */
  meetNeighbour(dir: -1 | 1): void {
    const ids = this.view.selectedClips;
    const first = anyClip(this.project, ids[0] ?? "");
    if (!first) return this.say(`Select a clip first: ${dir < 0 ? "[ moves it to meet the clip before it" : "] moves it to meet the clip after it"}.`, true);
    const label = `Meet ${dir < 0 ? "previous" : "next"} · ${first.name}`;
    const r = this.history.apply(label, (q) => snapToNeighbour(q, ids, dir), now());
    if (!r.ok) return this.say(r.reason, true);
    this.#prune();
    this.say(`${label}: the two clips touch, with no gap and no overlap. ⌘Z undoes.`);
    this.#changed();
  }

  makeSet(): void {
    const v = this.view;
    const p = this.project;
    const existing = selectionSet(p, v.selectedClips, v.tier);
    if (existing && !v.area) {
      this.view = { ...v, tier: existing.tier };
      this.say(`${existing.name} is a set in tier ${existing.tier}.`);
      return;
    }
    let tier = 0;
    let id = "";
    const r = this.history.apply("Make set", (q) => {
      const e = v.area ? setFromArea(q, v.area.first, v.area.last, v.area.from, v.area.to, v.tier) : makeSet(q, v.selectedClips, v.tier);
      if (e.ok) {
        tier = e.tier ?? v.tier;
        id = e.id ?? "";
      }
      return e;
    }, now());
    if (!r.ok) return this.say(r.reason, true);
    const set = this.project.sets.find((x) => x.id === id)!;
    this.view = { ...this.view, tier, area: null, selectedClips: set.ids };
    this.namingSet = id;
    this.#madeSet = { set: id, entry: this.history.latestId };
    this.#prune();
    this.say(`${set.name}: ${set.ids.length} clips in tier ${tier}. Type a name, or carry on. ⌘Z undoes.`);
  }

  /** Name the set just made, or rename one. One undo step. */
  nameSet(setId: string, name: string): void {
    this.namingSet = null;
    const s = this.project.sets.find((x) => x.id === setId);
    if (s && s.name === name.trim()) return this.#changed();
    // Naming the set just made belongs to making it: one undo step, "Make set · Chorus".
    const made = this.#madeSet;
    this.#madeSet = null;
    if (made && made.set === setId && made.entry !== null && this.history.latestId === made.entry) {
      const r = this.history.applyRun(`Make set · ${name.trim()}`, (p) => renameSet(p, setId, name), now(), made.entry);
      if (!r.ok) return this.say(r.reason, true);
      this.say(`Make set · ${name.trim()}. ⌘Z undoes.`);
      return;
    }
    this.edit(`Rename set · ${name.trim()}`, (p) => renameSet(p, setId, name));
  }

  #madeSet: { readonly set: string; readonly entry: string | null } | null = null;

  /** The strip's pencil chip: ask for the selected set's name. */
  startNaming(): void {
    const set = selectionSet(this.project, this.view.selectedClips, this.view.tier);
    if (!set) return this.say("Select a set first: click one of its clips in its tier.", true);
    this.namingSet = set.id;
    this.#changed();
  }

  /** The strip's chip that jumps to the tier of the set the selection is. */
  jumpToSetTier(): void {
    const set = selectionSet(this.project, this.view.selectedClips, this.view.tier);
    if (set) this.setTier(set.tier);
  }

  stopNaming(): void {
    this.namingSet = null;
    this.#changed();
  }

  /** ⇧⌘G: break the selected set. The clips stay where they are (p. 33). */
  breakSet(): void {
    const s = selectionSet(this.project, this.view.selectedClips, this.view.tier);
    if (!s) return this.say("Select a set first: click one of its clips in its tier.", true);
    this.edit(`Break set · ${s.name}`, (p) => breakSet(p, s.id));
  }

  // ---- Swapping clips with ↑ ↓ (owner's notes, 2026-12-21) ----
  // A highlighted stretch, or one selected clip, is filled from another file at the same place on
  // the timeline: the channel's own files first, then the other channels', then the rest of the
  // Library. Each press starts again from what was there, so a run of presses is one step and the
  // first entry is exactly the audio the run began with.
  #swapRun: { readonly base: Project; readonly strip: SwapStrip; readonly list: readonly (SwapEntry | { readonly name: string; readonly path: string })[]; readonly tried: Map<string, Source>; readonly index: number; readonly id: string | null; readonly after: Project } | null = null;
  #swapping: Promise<void> = Promise.resolve();

  /** What ↑ ↓ swap: a stretch highlighted on one channel, or the one selected clip. Null with
   *  neither: the arrows then scroll. */
  swapStrip(): SwapStrip | null {
    const v = this.view;
    if (v.area) return v.area.first === v.area.last ? { ti: v.area.first, from: v.area.from, to: v.area.to } : null;
    const f = v.selectedClips.length === 1 ? findClip(this.project, v.selectedClips[0]!) : null;
    return f ? { ti: f.ti, from: f.clip.start, to: clipEnd(f.clip), clip: f.clip.id } : null;
  }

  /** ↓ (1) or ↑ (−1): swap in the next or previous file. Returns false when nothing is
   *  highlighted, so the arrows keep scrolling the page. */
  stepSwap(dir: 1 | -1): boolean {
    if (!this.swapStrip()) return false;
    this.#swapping = this.#swapping.then(() => this.#swap(dir)).catch((err: unknown) => this.say(`That file could not be swapped in (${err instanceof Error ? err.message : String(err)}). Nothing changed.`, true));
    return true;
  }

  async #swap(dir: 1 | -1): Promise<void> {
    const now0 = this.swapStrip();
    if (!now0) return;
    let run = this.#swapRun;
    const same = run && run.after === this.project && run.strip.ti === now0.ti && (run.strip.clip === undefined ? now0.clip === undefined && run.strip.from === now0.from && run.strip.to === now0.to : run.strip.clip === now0.clip);
    if (!run || !same) {
      if (now0.clip !== undefined && findClip(this.project, now0.clip)?.clip.magic) return this.say("A magic crossfade is made from the clips around it: swap one of those.", true);
      if (!this.libraryTree) await this.refreshLibrary();
      const base = this.project;
      const inPool = new Set(base.pool.map((x) => x.fingerprint));
      const rest = (this.libraryTree?.files ?? []).filter((x) => !inPool.has(x.fingerprint)).map((x) => ({ name: x.name.split("/").pop()!.replace(/\.[^.]+$/, ""), path: x.name }));
      run = { base, strip: now0, list: [...swapEntries(base, now0), ...rest], tried: new Map(), index: 0, id: null, after: base };
    }
    const { base, strip, list, tried } = run;
    const t = base.tracks[strip.ti]!;
    if (list.length === 0) return this.say(`No other file has audio for this stretch of ${t.name}. Add files in the Library (I), or set where a file sits in the song with Sync there.`, true);
    const index = (run.index + dir + list.length + 1) % (list.length + 1);
    const e = index === 0 ? null : list[index - 1]!;
    // A Library file the project does not hold yet is read first; its audio stays for the run.
    let read: { readonly frames: number; readonly channels: readonly Float32Array[]; readonly fingerprint: string } | null = null;
    if (e && "path" in e && !tried.has(e.path)) {
      this.say(`Reading ${e.name}…`);
      const got = await this.#libraryAudio(e.path);
      if (!got.ok) {
        // Left where it was, so the next press goes past the file that cannot be read.
        this.#swapRun = { ...run, index };
        return this.say(got.reason, true);
      }
      if (this.project !== run.after) return;
      read = got;
    }
    let made = "";
    const r = this.history.applyRun(e ? `Swap · ${e.name} on ${t.name}` : `Swap · ${t.name}`, (p) => {
      if (!e) return done(base);
      let q: Project = { ...base, nextId: p.nextId };
      let source = "source" in e ? e.source : "";
      let zero = "zero" in e ? e.zero : 0;
      if ("path" in e) {
        const had = tried.get(e.path);
        if (had) q = { ...q, pool: [...q.pool, had] };
        else {
          const s = addSource(q, { name: e.name, fingerprint: read!.fingerprint, length: read!.frames as never, channels: read!.channels.length });
          if (!s.ok) return s;
          q = s.project;
          tried.set(e.path, q.pool.find((x) => x.id === s.id)!);
        }
        source = tried.get(e.path)!.id;
        zero = swapEntries(q, strip).find((x) => x.source === source)?.zero ?? strip.from;
      }
      const put = swapIn(q, strip, source, zero);
      if (put.ok) made = put.id ?? "";
      return put;
    }, now(), run.id);
    this.#preview = null;
    if (!r.ok) {
      this.#swapRun = { ...run, index };
      return this.say(r.reason, true);
    }
    if (e && "path" in e && read) this.#loadSource(tried.get(e.path)!.id, e.path, read.channels);
    this.#swapRun = { base, strip, list, tried, index, id: r.id ?? null, after: this.project };
    this.view = { ...this.view, selectedTrack: t.id };
    this.#prune();
    this.#scheduleRenders();
    const c = made ? findClip(this.project, made)?.clip : undefined;
    const short = c && (c.start > strip.from || clipEnd(c) < strip.to) ? ", for the part of the stretch it has audio for" : "";
    this.say(e ? `${t.name}: ${e.name}${"channel" in e && e.channel && !e.own ? `, from ${e.channel}` : ""}${short}. ${index} of ${list.length}; ⌘Z undoes.` : `${t.name}: back to what was there.`);
    // While playing, the swap is heard where playback is. Stopped, the stretch is played from
    // 0.3 s before it, for at most 6 s.
    if (this.playing) return;
    const rate = this.project.rate;
    const from = Math.max(0, strip.from - Math.round(0.3 * rate));
    void this.#play(from, Math.min(strip.to, from + 6 * rate));
  }

  copyTileSettings(strip: string, key: TileKey, name: string): void {
    const t = allStrips(this.project).find((x) => x.id === strip);
    this.tileClipboard = { strip, key, name };
    this.say(`Copied ${name} from ${t?.name ?? "the strip"}. Select another strip and press ⌘V.`);
  }

  pasteTileSettings(): void {
    const c = this.tileClipboard;
    if (!c) return this.say("Copy a tile first: focus it and press ⌘C.", true);
    const all = allStrips(this.project);
    const from = all.find((x) => x.id === c.strip);
    const to = all.find((x) => x.id === this.deskSelected);
    if (!from) return this.say("The strip it was copied from is no longer in the project.", true);
    if (this.deskSelected === MASTER_ID) return this.say(`The master has its own modules and no ${c.name} tile: select a channel, group bus or aux to paste onto.`, true);
    if (!to) return this.say("Select the strip to paste onto first: click it.", true);
    this.edit(`Copy · ${c.name} · ${from.name} → ${to.name}`, (p) => copyTile(p, from.id, c.key, to.id));
  }

  // ---- The Guide (H), the shortcut sheet (?) and the tour (draft p. 37) ----

  guideOn = false;
  sheetOpen = false;
  tourOpen = false;
  tourStep = 13;
  /** Tour steps marked done by using their feature. Kept between visits. */
  tourDone: ReadonlySet<number> = Session.#loadTour();

  static #loadTour(): Set<number> {
    try {
      const v = JSON.parse(localStorage.getItem("md-tour-done") ?? "[]") as unknown;
      return new Set(Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
    } catch {
      return new Set();
    }
  }

  toggleGuide(on = !this.guideOn): void {
    this.guideOn = on;
    if (!on) this.tourOpen = false;
    this.#changed();
  }

  toggleSheet(open = !this.sheetOpen): void {
    this.sheetOpen = open;
    if (open) this.faqOpen = false;
    this.#changed();
  }

  /** Help and FAQ (⇧H; owner's notes, 2026-12-19), opened on an article or the first. View
   *  state, never a step. */
  faqOpen = false;
  faqStart: string | null = null;
  toggleFaq(open = !this.faqOpen, start: string | null = null): void {
    this.faqOpen = open;
    this.faqStart = start;
    if (open) this.sheetOpen = false;
    this.#changed();
  }

  toggleTour(open = !this.tourOpen): void {
    this.tourOpen = open;
    this.#changed();
  }

  setTourStep(n: number): void {
    this.tourStep = n;
    this.#changed();
  }

  /** The feature itself marks its step done, never a button. */
  #markTour(n: number): void {
    if (this.tourDone.has(n)) return;
    const next = new Set(this.tourDone).add(n);
    this.tourDone = next;
    try {
      localStorage.setItem("md-tour-done", JSON.stringify([...next].sort((a, b) => a - b)));
    } catch {
      // Private storage refused: the mark lasts for this visit.
    }
  }

  /** "Set it up" for a tour step: selects what the step needs. */
  async tourSetUp(n: number): Promise<void> {
    this.tourStep = n;
    if (n === 14) {
      this.historyOpen = true;
      this.#closeMenus("history");
      this.room = "deck";
      this.say(this.history.entries.length ? "History is open. Switch one step off with its switch; the steps after it keep their effect." : "History is open. Make an edit or two first, then switch one off.");
      return;
    }
    if (n === 13) {
      this.room = "deck";
      const p = this.project;
      const ti = Math.max(0, p.tracks.findIndex((t) => t.id === this.view.selectedTrack));
      const t = p.tracks[ti];
      if (!t) return this.say("Import audio first: the punch-in step needs a channel.", true);
      const b3 = Math.round(beatTime(p, barStart(p, 3)));
      const b5 = Math.round(beatTime(p, barStart(p, 5)));
      this.view = { ...this.view, selectedTrack: t.id, selectedClips: [], area: { from: b3, to: b5, first: ti, last: ti } };
      if (this.recArmed !== t.id) await this.armRecord(t.id);
      if (this.recArmed === t.id) this.say(`${t.name} is armed and bars 3–4 are highlighted. Press ⇧R to punch in.`);
      return;
    }
    this.say("That step arrives with its feature.", true);
  }

  // ---- Recording: arm a channel and punch in over the Deck area (draft pp. 31–32) ----

  /** The channel armed for recording. View state, never undone. */
  recArmed: string | null = null;
  recorder: RecorderClient | null = null;
  inputChoice: InputChoice = "1";
  /** The measured round trip in samples, stored per interface and rate. */
  roundTrip = 0;
  calibration = "not calibrated";
  inputOpen = false;
  inputLevels: readonly number[] = [];
  /** True while a punch is running or being placed. */
  punching = false;
  /** The take being recorded, as the Deck draws it live (owner's list, 2026-12-20). */
  liveTake: { readonly track: string; readonly from: number; readonly points: readonly { readonly at: number; readonly peak: number }[] } | null = null;
  #punch: { readonly name: string; readonly from: number; readonly areaFrom: number; readonly areaTo: number; readonly track: string; readonly bar: number; readonly beat: number; readonly continuous: boolean } | null = null;

  static readonly #rtKey = (label: string, rate: number) => `md-round-trip:${label}:${rate}`;

  toggleInput(open = !this.inputOpen): void {
    this.inputOpen = open;
    if (open) this.#closeMenus("input");
    this.#changed();
  }

  setInputChoice(c: InputChoice): void {
    this.inputChoice = c;
    this.#changed();
  }

  setRoundTrip(n: number): void {
    this.roundTrip = Math.max(0, Math.round(n) || 0);
    if (this.recorder) localStorage.setItem(Session.#rtKey(this.recorder.input.label, this.project.rate), String(this.roundTrip));
    this.calibration = `${this.roundTrip} samples, typed in`;
    this.#changed();
  }

  /** Arm a channel (or disarm it). The first arm opens the input with speech processing off. */
  async armRecord(trackId: string): Promise<void> {
    if (this.punching) return this.say("A take is being recorded. Press ⇧R to stop it first.", true);
    if (this.recArmed === trackId) {
      this.recArmed = null;
      this.say("Recording disarmed.");
      return;
    }
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t) return;
    this.#dropOtherRate();
    if (!this.recorder) {
      if (this.playing) this.stop();
      try {
        this.recorder = await RecorderClient.arm(null, {
          meter: (peaks) => {
            this.inputLevels = peaks;
            // While a take runs, its peaks are drawn on the Deck as they come in.
            if (this.liveTake && this.playing) {
              let m = 0;
              for (const x of peaks) m = Math.max(m, x);
              this.liveTake = { ...this.liveTake, points: [...this.liveTake.points, { at: this.view.playhead, peak: m }] };
              this.#changed();
            } else if (this.inputOpen) this.#changed();
          },
          lost: () => {
            const name = this.recorder?.input.label;
            this.fail("input-lost", name ? { what: name } : {});
            this.recorder = null;
            this.recArmed = null;
          },
        }, this.project.rate);
      } catch (err) {
        return this.say(`The input could not be opened (${err instanceof Error ? err.message : String(err)}). Nothing was armed.`, true);
      }
      // Playback moves to the recorder's context.
      const old = this.#context;
      this.#player = null;
      this.#context = null;
      if (old && old !== this.recorder.context) void old.close();
      const stored = Number(localStorage.getItem(Session.#rtKey(this.recorder.input.label, this.project.rate)) ?? NaN);
      this.roundTrip = Number.isFinite(stored) ? stored : 0;
      this.calibration = Number.isFinite(stored) ? `${stored} samples, stored from an earlier calibration` : "not calibrated";
      if (!inputChoices(this.recorder.inputCount).some((c) => c.value === this.inputChoice)) this.inputChoice = "1";
    }
    this.recArmed = trackId;
    this.say(`${t.name} is armed. Select an area on it and press ⇧R to punch in.${this.calibration === "not calibrated" ? " Calibrate the round trip in Record first." : ""}`);
  }

  /** R (owner's list, 2026-12-20: "R arms, Space records, simple"): arm the selected channel (or
   *  the first), or disarm the armed one. With no channel yet, one is added for the take, as its
   *  own step, so recording never waits for an import. */
  async armKey(): Promise<void> {
    if (this.recArmed) return this.armRecord(this.recArmed);
    let p = this.project;
    let t = p.tracks.find((x) => x.id === this.view.selectedTrack) ?? p.tracks[0];
    if (!t) {
      const name = `Audio ${p.tracks.length + 1}`;
      this.edit(`Add channel for recording · ${name}`, (q) => addTrack(q, name));
      p = this.project;
      t = p.tracks[p.tracks.length - 1];
      if (!t) return;
      this.view = { ...this.view, selectedTrack: t.id };
    }
    await this.armRecord(t.id);
    if (this.recArmed === t.id) this.say(`${t.name} is armed. Space records from the playhead (or over a highlighted area on it); Space again stops. R disarms.${this.calibration === "not calibrated" ? " For takes in time with playback, calibrate the round trip in Record." : ""}`);
  }

  /** Send a click through the interface and measure how late it comes back. */
  async calibrate(): Promise<void> {
    const r = this.recorder;
    if (!r) return this.say("Arm a channel first: the input opens when a channel is armed.", true);
    if (this.playing) return this.say("Stop playback first: the click needs silence.", true);
    this.say("Calibrating: connect the interface's output to input 1 with a cable.");
    const c = await r.calibrate(this.inputChoice);
    if (!c.ok) return this.say(c.reason, true);
    this.roundTrip = c.roundTrip;
    localStorage.setItem(Session.#rtKey(r.input.label, this.project.rate), String(c.roundTrip));
    this.calibration = `${c.roundTrip} samples, measured on input ${this.inputChoice === "2" ? 2 : 1}`;
    this.say(`Round trip measured: ${c.roundTrip} samples (${((c.roundTrip / this.project.rate) * 1000).toFixed(1)} ms). Stored for this interface and rate.`);
  }

  /** ⇧R: start a punch over the area on the armed channel, or stop the one running. */
  async punch(): Promise<void> {
    if (this.#punch) {
      if (this.playing) this.stop();
      return;
    }
    const p = this.project;
    const ti = p.tracks.findIndex((t) => t.id === this.recArmed);
    if (ti < 0 || !this.recorder) return this.say("Arm a channel first: press its R button.", true);
    const area = this.view.area;
    // With an area on the armed channel this is a punch-in over it; without one, recording runs
    // from the playhead until it is stopped (owner's request, 2026-12-07).
    const a = area && area.first <= ti && area.last >= ti ? area : null;
    if (this.playing) this.stop();
    const rate = p.rate;
    const at = a ? a.from : this.view.playhead;
    const from = a ? Math.max(0, a.from - 2 * rate) : at; // 2 s pre-roll for a punch
    const end = a ? a.to + rate : at + CONTINUOUS_LIMIT_S * rate; // 1 s post-roll for a punch
    const { bar, beat: beatInBar } = barAndBeat(p, at);
    const n = p.pool.filter((s) => /^Take \d+ \(punch /.test(s.name)).length + 1;
    const name = `${takeName(n, bar, beatInBar)}.wav`;
    let started: string;
    try {
      started = this.recorder.record(this.inputChoice, name);
    } catch (err) {
      return this.say(err instanceof Error ? err.message : String(err), true);
    }
    this.#punch = { name: started, from, areaFrom: at, areaTo: a ? a.to : end, track: p.tracks[ti]!.id, bar, beat: beatInBar, continuous: a === null };
    this.punching = true;
    this.liveTake = { track: p.tracks[ti]!.id, from: at, points: [] };
    this.say(a ? `Recording ${takeName(n, bar, beatInBar)} over the highlighted area. Space, ⇧R or Esc stops early.` : `Recording ${takeName(n, bar, beatInBar)} from the playhead. Space, ⇧R or Esc stops.`);
    await this.#play(from, end);
  }

  async #finishPunch(): Promise<void> {
    const job = this.#punch!;
    this.#punch = null;
    const r = this.recorder!;
    const rate = this.project.rate;
    try {
      const playStart = await this.#player!.startFrame();
      const take = await r.stop(this.roundTrip);
      const bytes = await r.read(take.name);
      const dec = await decodeAt(bytes.slice().buffer, take.name, rate);
      if (!dec.ok) return this.say(dec.reason, true);
      const ch = dec.audio.channels;
      if (take.startFrame < 0 || playStart < 0) return this.say("The take could not be lined up with playback: no audio was heard or recorded. Nothing was placed; the recording is kept in the Library.", true);
      if (take.lost > 0) return this.say(`${take.lost} frames were lost while recording, so the take would be out of time. Nothing was placed; the recording is kept in the Library.`, true);
      // Recorded sample k was played at project time base − round trip + k.
      const base = job.from + (take.startFrame - playStart);
      const zero = base - this.roundTrip;
      const preEnd = Math.max(0, job.areaFrom - zero);
      // The trigger reads the take's mono sum, in the engine.
      const bl = this.engine.load(ch[0]!);
      const br = ch[1] ? this.engine.load(ch[1]) : null;
      // A punch keeps what its level trigger caught; a continuous take keeps everything from the playhead.
      const w = job.continuous ? { start: preEnd, end: dec.audio.frames } : this.engine.punchWindow(bl, br, rate, preEnd);
      this.engine.free(bl);
      if (br) this.engine.free(br);
      if (!w) return this.say("Nothing came in louder than the pre-roll, so no take was placed. The recording is kept in the Library.", true);
      let s = w.start;
      if (zero + s < 0) s = -zero;
      const start = zero + s;
      const length = w.end - s;
      if (length <= 0) return this.say("The take was too short to place. The recording is kept in the Library.", true);
      const ws = this.workspace ?? (this.workspace = await Workspace.private());
      const imp = await ws.import(new File([bytes], take.name, { type: "audio/wav" }));
      if (!imp.ok) return this.say(imp.reason, true);
      const t = this.project.tracks.find((x) => x.id === job.track);
      if (!t) return this.say("The armed channel is no longer in the project. The recording is kept in the Library.", true);
      const stem = take.name.replace(/\.wav$/, "");
      let sourceId = "";
      let clipId = "";
      const res = this.history.apply("Record", (p) => {
        // The recording is filed under the channel, carries the time it was played at as its
        // time stamp, and goes in as a clip like any other (owner's notes, 2026-12-21).
        const ti0 = p.tracks.findIndex((x) => x.id === job.track);
        if (ti0 < 0) return { ok: false, reason: "The armed channel is no longer in the project." };
        const family = p.tracks[ti0]!.family ?? job.track;
        const withFamily = replaceTrack(p, ti0, { ...p.tracks[ti0]!, family });
        const src = addSource(withFamily, { name: stem, fingerprint: imp.file.fingerprint, length: dec.audio.frames as never, channels: ch.length, family, origin: zero, synced: true });
        if (!src.ok) return src;
        sourceId = src.id!;
        const put = layOver(src.project, ti0, start, start + length, sourceId, zero);
        if (put.ok) clipId = put.id!;
        return put;
      }, now());
      if (!res.ok) return this.say(`${res.reason} The recording is kept in the Library.`, true);
      this.#loadSource(sourceId, imp.file.name, ch);
      this.view = { ...this.view, selectedClips: [clipId], area: null };
      this.#markTour(13);
      this.say(`${stem} placed on ${t.name} at ${(start / rate).toFixed(3)} s, ${(length / rate).toFixed(2)} s long, ${this.roundTrip} samples earlier for the round trip. ⌘Z undoes.`);
    } catch (err) {
      this.say(`The take could not be placed (${err instanceof Error ? err.message : String(err)}).`, true);
    } finally {
      this.punching = false;
      this.liveTake = null;
      this.#prune();
      this.#changed();
    }
  }
}
