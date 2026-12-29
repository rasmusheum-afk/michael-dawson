// Project files (docs/spec/systems/project.md; build prompt §6; draft pp. 2–3, 9–11).
// A file holds the recipe, never audio. Anything read from disk is narrowed here into the
// model's types; an older format is brought forward by its migration; a file from a newer
// app is refused in plain words and nothing changes.
import { checkGainCurve } from "./gaincurve.ts";
import { History, type Entry } from "./history.ts";
import { GRID_BPM_MAX, GRID_BPM_MIN, KEY_NAMES, METER_BEATS_MAX, STRAIGHT_GRID, SWING_MAX, SWING_MIN, type Grid, type KeyChange, type Meter, type MeterChange, type SwingNode, type TempoNode } from "./grid.ts";
import { checkSendComp } from "./sendcomp.ts";
import { checkLoudness, checkMasterEq, checkMaximizer, checkMeqLinear } from "./master.ts";
import { checkRider } from "./rider.ts";
import { SMART_KEYS, SMART_SETTINGS } from "./smart.ts";
import { checkPanPlus, checkPanPlusMix, checkPlace } from "./panplus.ts";
import { COMP_DETECTORS, COMP_MEASURES, PROJECT_FORMAT, type BloomLoom, type BloomPoint, type ChorusQuad, type CompLoomModule, type BandKind, type ChordBlock, type Clip, type ClipSet, type CurveNode, type EqBand, type Lane, type LanePoint, type MagicRecipe, type MagicSide, type Master, type MasterEqBand, type MasterModule, type MaximizerModule, type MaxLoudness, type MelodyGlide, type MelodyLane, type Module, type NoiseArea, type PanPlus, type PanPlusMix, type Place, type Position, type Project, type QuadReverb, type ReverbImpulse, type ReverbModule, type ReverbQuad, type FitHand, type RiderFit, type RiderSmart, type SmartSettings, type SmartWritten, type Send, type SendComp, type ShaperModule, type Source, type Track } from "./model.ts";
import { bakeTakes } from "./bake.ts";
import { samples } from "./samples.ts";
import { checkChorusQuad } from "./chorus.ts";
import { checkQuadReverb } from "./reverb.ts";
import { checkBand, checkSendShape, checkShaper, EQ_MAX_BANDS, checkCompLoom, checkQuad, QUAD_SPACES, checkBloom, checkChorus, checkDelay, checkTape, DITHER_BITS, checkPitch, PITCH_DEFAULTS, checkSat, checkSpectral, NOISE_RANGES } from "./desk.ts";
import { parseChord } from "./chords.ts";

export const FILE_KIND = "michael-dawson-project";

/** What a saved version holds. */
export interface ProjectFile {
  readonly kind: typeof FILE_KIND;
  readonly name: string;
  /** Which version of the project this is (1, 2, …). */
  readonly number: number;
  readonly note: string;
  /** Milliseconds since 1970 when it was written (from the caller). */
  readonly saved: number;
  readonly project: Project;
}

export type Parsed<T> = { readonly ok: true; readonly value: T; readonly migrated: readonly number[] } | { readonly ok: false; readonly reason: string };

class Bad extends Error {}

type Obj = Record<string, unknown>;
const obj = (v: unknown, what: string): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Bad(`${what} is not an object.`);
  return v as Obj;
};
const arr = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v)) throw new Bad(`${what} is not a list.`);
  return v;
};
const str = (v: unknown, what: string): string => {
  if (typeof v !== "string") throw new Bad(`${what} is not text.`);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Bad(`${what} is not a number.`);
  return v;
};
const int = (v: unknown, what: string): number => {
  const n = num(v, what);
  if (!Number.isSafeInteger(n)) throw new Bad(`${what} is not a whole number.`);
  return n;
};
const bool = (v: unknown, what: string): boolean => {
  if (typeof v !== "boolean") throw new Bad(`${what} is not true or false.`);
  return v;
};
const pos = (v: unknown, what: string) => {
  const n = int(v, what);
  if (n < 0) throw new Bad(`${what} is below zero.`);
  return samples(n);
};
const oneOf = <T extends string>(v: unknown, options: readonly T[], what: string): T => {
  if (typeof v !== "string" || !(options as readonly string[]).includes(v)) throw new Bad(`${what} is not one of ${options.join(", ")}.`);
  return v as T;
};

const BANDS: readonly BandKind[] = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"];

function source(v: unknown, i: number): Source {
  const o = obj(v, `Source ${i + 1}`);
  const length = pos(o.length, "A source length");
  const hit = o.hit === undefined ? undefined : pos(o.hit, "A file's hit");
  if (hit !== undefined && hit >= length) throw new Bad("A file's hit is after its end.");
  return { id: str(o.id, "A source id"), name: str(o.name, "A source name"), fingerprint: str(o.fingerprint, "A fingerprint"), length, channels: int(o.channels, "A channel count"), family: o.family === null ? null : str(o.family, "A take family"), origin: int(o.origin, "A source's origin"), syncOffset: int(o.syncOffset, "A sync offset"), synced: bool(o.synced, "A synced flag"), ...(o.stampedBy === undefined ? {} : { stampedBy: str(o.stampedBy, "A time stamp's clip") }), ...(o.of === undefined ? {} : { of: str(o.of, "A render's file") }), ...(hit === undefined ? {} : { hit }) };
}

function clip(v: unknown): Clip {
  const o = obj(v, "A clip");
  const fade = (x: unknown, w: string) => (x === null ? null : pos(x, w));
  return {
    id: str(o.id, "A clip id"),
    name: str(o.name, "A clip name"),
    source: str(o.source, "A clip's source"),
    sourceStart: pos(o.sourceStart, "A clip's source start"),
    start: pos(o.start, "A clip's start"),
    length: pos(o.length, "A clip's length"),
    gain: num(o.gain, "A clip's gain"),
    fadeIn: fade(o.fadeIn, "A fade-in"),
    fadeOut: fade(o.fadeOut, "A fade-out"),
    fadeInOffset: pos(o.fadeInOffset, "A fade-in offset"),
    fadeOutOffset: pos(o.fadeOutOffset, "A fade-out offset"),
    anchor: o.anchor === null ? null : pos(o.anchor, "A clip's anchor"),
    joinNext: o.joinNext === null ? null : str(o.joinNext, "A clip's tie"),
    magic: o.magic === null ? null : magic(o.magic),
    effects: arr(o.effects, "A clip's effects").map(module),
    ...(o.original === true ? { original: true } : {}),
    ...(o.held !== undefined ? { held: held(o.held) } : {}),
    ...(o.autoGain === false ? { autoGain: false } : {}),
    ...(o.over === undefined ? {} : { over: pos(o.over, "A clip's layer") }),
  };
}

function held(v: unknown): NonNullable<Clip["held"]> {
  const o = obj(v, "A clip's held edges");
  return { ...(o.in !== undefined ? { in: pos(o.in, "A held fade-in edge") } : {}), ...(o.out !== undefined ? { out: pos(o.out, "A held fade-out edge") } : {}) };
}

function magicSide(v: unknown): MagicSide {
  const o = obj(v, "A magic crossfade's clip");
  return { id: str(o.id, "A clip id"), name: str(o.name, "A clip name"), source: str(o.source, "A clip's source"), sourceStart: pos(o.sourceStart, "A clip's source start"), start: pos(o.start, "A clip's start"), length: pos(o.length, "A clip's length"), gain: num(o.gain, "A clip's gain") };
}

function magic(v: unknown): MagicRecipe {
  const o = obj(v, "A magic crossfade");
  const st = obj(o.steps, "The steps");
  return {
    a: magicSide(o.a),
    b: magicSide(o.b),
    from: pos(o.from, "The area's start"),
    to: pos(o.to, "The area's end"),
    join: pos(o.join, "The join"),
    cents: num(o.cents, "The detune"),
    reference: num(o.reference, "The reference"),
    capMs: num(o.capMs, "The phase cap"),
    steps: { pitch: bool(st.pitch, "The pitch step"), phase: bool(st.phase, "The phase step"), blend: bool(st.blend, "The blend step") },
    shift: int(o.shift, "The phase shift"),
    coherence: num(o.coherence, "The coherence"),
    note: str(o.note, "The shared note"),
    notesA: str(o.notesA, "The first chord"),
    notesB: str(o.notesB, "The second chord"),
    ...(o.lock !== undefined ? { lock: (() => {
      const l = obj(o.lock, "The lock region");
      return { l0: int(l.l0, "The lock region's start"), l1: int(l.l1, "The lock region's end") };
    })() } : {}),
    ...(o.detuneUsed !== undefined ? { detuneUsed: num(o.detuneUsed, "The detune used") } : {}),
    ...(o.residualCents !== undefined ? { residualCents: num(o.residualCents, "The pitch left over") } : {}),
    ...(o.phaseDeg !== undefined ? { phaseDeg: num(o.phaseDeg, "The phase left over") } : {}),
    ...(o.hitCap !== undefined ? { hitCap: bool(o.hitCap, "Hit the cap") } : {}),
  };
}

function clipSet(v: unknown): ClipSet {
  const o = obj(v, "A set");
  const tier = int(o.tier, "A set tier");
  if (tier < 2 || tier > 9) throw new Bad(`A set tier must be 2 to 9, got ${tier}.`);
  return { id: str(o.id, "A set id"), tier, name: str(o.name, "A set name"), ids: arr(o.ids, "A set's clips").map((x) => str(x, "A set member")), effects: arr(o.effects, "A set's effects").map(module), ...(o.original === true ? { original: true } : {}), ...(o.autoGain === false ? { autoGain: false } : {}) };
}

function band(v: unknown): EqBand {
  const o = obj(v, "An EQ band");
  const b: EqBand = { kind: oneOf(o.kind, BANDS, "A band shape"), freq: num(o.freq, "A band frequency"), q: num(o.q, "A band Q"), gainDb: num(o.gainDb, "A band gain"), on: bool(o.on, "A band switch") };
  const place = o.place === undefined ? undefined : oneOf(o.place, ["stereo", "mid", "side", "left", "right"] as const, "Where a point acts");
  const d = o.dynamic === undefined || o.dynamic === null ? null : obj(o.dynamic, "A dynamic point");
  const sl = o.slope === undefined ? undefined : num(o.slope, "A cut's slope");
  if (sl !== undefined && sl !== 12 && sl !== 24 && sl !== 48) throw new Bad("A cut's slope is 12, 24 or 48 dB per octave.");
  const slope = sl as 12 | 24 | 48 | undefined;
  // The Graph EQ artifact's dynamics (format 31), each only where it was written.
  const more = (x: Obj) => ({
    ...(x.ratio === undefined ? {} : { ratio: num(x.ratio, "A point's ratio") }),
    ...(x.kneeDb === undefined ? {} : { kneeDb: num(x.kneeDb, "A point's knee") }),
    ...(x.attackMs === undefined ? {} : { attackMs: num(x.attackMs, "A point's attack") }),
    ...(x.releaseMs === undefined ? {} : { releaseMs: num(x.releaseMs, "A point's release") }),
    ...(x.detect === undefined ? {} : { detect: oneOf(x.detect, ["peak", "rms"] as const, "What a point detects") }),
    ...(x.listenHz === undefined ? {} : { listenHz: num(x.listenHz, "The frequency a point listens to") }),
  });
  return {
    ...b,
    ...(place && place !== "stereo" ? { place } : {}),
    ...(d ? { dynamic: { dir: oneOf(d.dir, ["louder", "quieter"] as const, "A dynamic point's direction"), thresholdDb: num(d.thresholdDb, "A point's threshold"), rangeDb: num(d.rangeDb, "A point's range"), ...more(d) } } : {}),
    ...(slope ? { slope } : {}),
  };
}

function node(v: unknown): CurveNode {
  const o = obj(v, "A curve node");
  return { in: num(o.in, "A curve node's input"), out: num(o.out, "A curve node's output") };
}

function module(v: unknown): Module {
  const o = obj(v, "A module");
  const id = str(o.id, "A module id");
  const bypass = bool(o.bypass, "A module's bypass");
  const kind = oneOf(o.kind, ["eq", "comp", "reverb", "noise", "rider", "pitch", "bloom", "sat", "chorus", "spectral", "delay", "tape", "polarity", "reverse", "dither", "shaper", "gaincurve"] as const, "A module kind");
  if (kind === "polarity") return { id, kind, bypass };
  if (kind === "reverse") return { id, kind, bypass };
  if (kind === "gaincurve") {
    const points = arr(o.points, "A clip gain's points").map((x) => {
      const q = obj(x, "A clip gain point");
      // A clip's points are samples of its recording (format 41): one brought over from before
      // can sit before the recording's start, where it still shapes the line into it.
      return { at: samples(int(q.at, "A clip gain point's time")), db: num(q.db, "A clip gain point's gain"), ...(q.bend !== undefined ? { bend: num(q.bend, "A clip gain point's bow") } : {}) };
    });
    const why = checkGainCurve(points);
    if (why) throw new Bad(why);
    return { id, kind, bypass, points };
  }
  if (kind === "tape") {
    const m = { id, kind, bypass, startMs: num(o.startMs, "The tape start"), stopMs: num(o.stopMs, "The tape stop") };
    const why = checkTape(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "shaper") {
    const m: ShaperModule = {
      id, kind, bypass, sources: arr(o.sources, "The Volume shaper's sidechain").map((x) => str(x, "A sidechain channel")),
      threshold: num(o.threshold, "The trigger threshold"), depthDb: num(o.depthDb, "Depth"), attackMs: num(o.attackMs, "Attack"), decayMs: num(o.decayMs, "Decay"), sustain: num(o.sustain, "Sustain"), holdMs: num(o.holdMs, "Hold"), releaseMs: num(o.releaseMs, "Release"),
      ...(o.curve !== undefined ? { curve: arr(o.curve, "The drawn envelope").map((q) => { const x = obj(q, "An envelope point"); return { t: num(x.t, "An envelope point's time"), v: num(x.v, "An envelope point's depth") }; }) } : {}),
    };
    const why = checkShaper(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "dither") {
    const bits = num(o.bits, "Dither's depth");
    if (!DITHER_BITS.includes(bits as never)) throw new Bad("Dither bounces to 8, 12, 16 or 24 bits.");
    const seed = num(o.seed, "Dither's seed");
    if (!(Number.isInteger(seed) && seed >= 0 && seed < 9e15)) throw new Bad("Dither's seed is a whole number.");
    return { id, kind, bypass, bits: bits as 8 | 12 | 16 | 24, seed };
  }
  if (kind === "delay") {
    const side = (v: unknown, what: string) => {
      const x = obj(v, what);
      return { ms: num(x.ms, `${what}'s time`), beats: num(x.beats, `${what}'s tempo note`) };
    };
    const m = {
      id, kind, bypass,
      mode: oneOf(o.mode, ["mono", "stereo", "pingpong"] as const, "Delay's mode"), left: side(o.left, "The left side"), right: side(o.right, "The right side"),
      feedback: num(o.feedback, "Feedback"), lowCutHz: num(o.lowCutHz, "The low cut"), highCutHz: num(o.highCutHz, "The high cut"), mix: num(o.mix, "Delay's mix"),
    };
    const why = checkDelay(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "spectral") {
    const m = {
      id, kind, bypass,
      depth: num(o.depth, "Depth"), sensitivity: oneOf(o.sensitivity, ["low", "medium", "high"] as const, "Sensitivity"), speed: num(o.speed, "Speed"), sharpness: num(o.sharpness, "Sharpness"),
      lo: num(o.lo, "The range's low edge"), hi: num(o.hi, "The range's high edge"), stereo: oneOf(o.stereo, ["coupled", "independent"] as const, "Stereo"), mix: num(o.mix, "The Spectral Attenuator's mix"), trimDb: num(o.trimDb, "Output trim"),
      ...(o.tamer === undefined ? {} : { tamer: { mode: oneOf(obj(o.tamer, "The Spectral Attenuator's mode").mode, ["print", "live"] as const, "The Spectral Attenuator's mode") } }),
    };
    const why = checkSpectral(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "chorus") {
    const pw = arr(o.power, "Chorus's engines").map((b) => bool(b, "An engine's power"));
    if (pw.length !== 4) throw new Bad("Chorus has four engines.");
    const d = obj(o.doubler, "The Doubler"), c = obj(o.choir, "The Choir"), s = obj(o.sweep, "The Chorus engine"), l = obj(o.leslie, "The Leslie");
    const m = {
      id, kind, bypass,
      power: [pw[0]!, pw[1]!, pw[2]!, pw[3]!] as const,
      blendX: num(o.blendX, "The Blend puck"), blendY: num(o.blendY, "The Blend puck"), mix: num(o.mix, "Chorus's mix"),
      doubler: { delayMs: num(d.delayMs, "The Doubler's delay"), wow: num(d.wow, "Wow"), wowRate: num(d.wowRate, "Wow rate"), flutter: num(d.flutter, "Flutter"), age: num(d.age, "Tape age"), pan: num(d.pan, "The Doubler's pan"), seed: num(d.seed, "The Doubler's seed") },
      choir: { voices: num(c.voices, "Voices"), detune: num(c.detune, "Detune"), scatterMs: num(c.scatterMs, "Scatter"), vib: num(c.vib, "Vibrato"), vibRate: num(c.vibRate, "Vibrato rate"), width: num(c.width, "Width"), seed: num(c.seed, "The Choir's seed") },
      sweep: { rateHz: num(s.rateHz, "Rate"), syncBeats: num(s.syncBeats, "The tempo note"), depthMs: num(s.depthMs, "Depth"), delayMs: num(s.delayMs, "The Chorus's delay"), voices: num(s.voices, "The Chorus's voices"), stereo: num(s.stereo, "Stereo phase"), character: num(s.character, "Character"), feedback: num(s.feedback, "Feedback") },
      leslie: { speed: oneOf(l.speed, ["stop", "slow", "fast"] as const, "The Leslie's speed"), balance: num(l.balance, "Horn and drum balance"), drive: num(l.drive, "Drive"), crossoverHz: num(l.crossoverHz, "Crossover") },
      // A Chorus from before format 32 has no Quad Chorus settings: it sounds as it did.
      ...(o.quad !== undefined ? { quad: chorusQuad(o.quad) } : {}),
    };
    const why = checkChorus(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "sat") {
    const m = {
      id, kind, bypass,
      amount: num(o.amount, "Amount"), color: num(o.color, "Color"), balance: num(o.balance, "Balance"), mix: num(o.mix, "Saturation's mix"), outDb: num(o.outDb, "Output"),
      hardness: num(o.hardness, "Hardness"), quality: oneOf(o.quality, ["eco", "standard", "high", "max"] as const, "Quality"), autoGain: bool(o.autoGain, "Auto-gain"), calibrationDb: num(o.calibrationDb, "The calibration level"),
      ...(o.match === undefined ? {} : { match: oneOf(o.match, ["short-term", "whole"] as const, "Match loudness over") }),
    };
    const why = checkSat(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "pitch") {
    // The Pitch guide (owner's notes, 2026-12-19) replaces the pitch graph. A Pitch saved before it
    // (it has `strength`) opens as a new Pitch guide with the defaults: its curves and targets
    // have no meaning there (docs/spec/gaps.md).
    if (o.mode === undefined) return { id, kind, bypass, ...PITCH_DEFAULTS, trims: [] };
    const trims = arr(o.trims ?? [], "Tune by ear").map((v) => {
      const x = obj(v, "A trim");
      return { at: pos(x.at, "A trim's note"), key: int(x.key, "A trim's key"), cents: num(x.cents, "A trim") };
    });
    const m = {
      id, kind, bypass,
      mode: oneOf(o.mode, ["dip", "wow", "pivot"] as const, "The Pitch guide's mode"),
      intensity: num(o.intensity, "Intensity"), ignoreCents: num(o.ignoreCents, "Ignore gaps under"), fullCents: num(o.fullCents, "Full effect from"),
      speed: num(o.speed, "Retune speed"), pivotMs: num(o.pivotMs, "Use Auto-Dip above"), maxShiftMs: num(o.maxShiftMs, "Largest timing shift"),
      pauseMs: num(o.pauseMs, "Pause that ends a phrase"), leaveCents: num(o.leaveCents, "Leave alone within"), maxCorrection: num(o.maxCorrection, "Largest correction"),
      anyOctave: bool(o.anyOctave, "Any octave counts as in tune"),
      ...(o.melody !== undefined ? { melody: str(o.melody, "The melody lane") } : {}),
      trims,
    };
    const why = checkPitch(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "bloom") {
    const m = {
      id, kind, bypass,
      mix: num(o.mix, "Bloom's mix"), partials: num(o.partials, "Partials"), weight: num(o.weight, "Weight"), q: num(o.q, "Q"), decayS: num(o.decayS, "Decay"),
      zone: oneOf(o.zone, ["melody", "root", "fixed"] as const, "What the zone follows"), zoneKey: num(o.zoneKey, "The zone"), zoneOffset: num(o.zoneOffset, "The zone's offset"),
      pedal: oneOf(o.pedal, ["follow", "always", "off"] as const, "The pedal"), strings: oneOf(o.strings, ["chord", "extended", "all"] as const, "The strings"), a4: num(o.a4, "A4 tuning"),
      // A Bloom from before format 29 has no Loom B settings: it rings as it did.
      ...(o.loom !== undefined ? { loom: bloomLoom(o.loom) } : {}),
    };
    const why = checkBloom(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "rider") {
    const det = (v: unknown, name: string) => {
      const d = obj(v, name);
      return { on: bool(d.on, `${name}'s switch`), sensitivity: num(d.sensitivity, `${name}'s Sensitivity`), trim: num(d.trim, `${name}'s trim`) };
    };
    const pin = (v: unknown) => {
      const x = obj(v, "A pinned region");
      return { from: pos(x.from, "A pinned region's start"), to: pos(x.to, "A pinned region's end"), points: arr(x.points, "A pinned region's points").map(point) };
    };
    const lev = (v: unknown) => {
      const x = obj(v, "The Leveler");
      return { deviation: num(x.deviation, "Leveling amount"), spacingMs: num(x.spacingMs, "Curve point spacing"), tension: num(x.tension, "Curve smoothness"), lookaheadMs: num(x.lookaheadMs, "Look-ahead"), windowMs: num(x.windowMs, "Loudness window") };
    };
    // A Smart-rider from before format 28 has no Leveler settings: it keeps the phrase Leveler.
    const m = { id, kind, bypass, intensity: num(o.intensity, "Intensity"), rangeDb: num(o.rangeDb, "Range"), transients: det(o.transients, "Transients"), nontonal: det(o.nontonal, "Non-tonal"), tonal: det(o.tonal, "Tonal leveling"), pins: arr(o.pins, "Pinned regions").map(pin), ...(o.leveler !== undefined ? { leveler: lev(o.leveler) } : {}), ...(o.balanceDb !== undefined ? { balanceDb: num(o.balanceDb, "Balance tonal and non-tonal") } : {}), ...(o.tailLiftDb !== undefined ? { tailLiftDb: num(o.tailLiftDb, "Tail-lift") } : {}), ...(o.dropMs !== undefined ? { dropMs: num(o.dropMs, "Sibilance and breaths' drop") } : {}), ...(o.smart !== undefined ? { smart: riderSmart(o.smart) } : {}), ...(o.fit !== undefined ? { fit: riderFit(o.fit) } : {}) } as const;
    const why = checkRider(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "noise") {
    const area = (v: unknown): NoiseArea => {
      const a = obj(v, "A Noise editor area");
      return { kind: oneOf(a.kind, ["noise", "treat"] as const, "An area kind"), from: pos(a.from, "An area's start"), to: pos(a.to, "An area's end"), low: num(a.low, "An area's low edge"), high: num(a.high, "An area's high edge") };
    };
    const m = { id, kind, bypass, areas: arr(o.areas, "Noise editor areas").map(area), reductionDb: num(o.reductionDb, "Reduction"), sensitivityDb: num(o.sensitivityDb, "Sensitivity"), smoothingMs: num(o.smoothingMs, "Smoothing"), linked: bool(o.linked, "Stereo linked"), extend: num(o.extend, "Beyond the sample"), edgeMs: num(o.edgeMs, "Edge, time"), edgeSt: num(o.edgeSt, "Edge, pitch") } as const;
    // The same checks as the window's: a file cannot hold what the window would refuse.
    for (const [k, [lo, hi, name, unit]] of Object.entries(NOISE_RANGES)) {
      const v = m[k as keyof typeof NOISE_RANGES];
      if (!(v >= lo && v <= hi)) throw new Bad(`${name} goes from ${lo} to ${hi} ${unit}.`);
    }
    if (m.extend !== 0 && m.extend !== 1) throw new Bad("Beyond the sample is either Leave alone or Extend 1 octave.");
    for (const a of m.areas) {
      if (a.to <= a.from) throw new Bad("A Noise editor area ends before it starts.");
      if (!(a.low >= 10 && a.high <= 24_000 && a.high > a.low)) throw new Bad("A Noise editor area's pitch range runs from a low edge up to a higher one, between 10 Hz and 24 kHz.");
    }
    return m;
  }
  if (kind === "eq") {
    const bands = arr(o.bands, "EQ bands").map(band);
    // The other of its two settings (format 31), and which one is in use.
    const other = o.other === undefined ? undefined : arr(o.other, "The EQ's other setting").map(band);
    const setting = o.setting === undefined ? undefined : oneOf(o.setting, ["B"] as const, "The EQ's setting in use");
    if (setting && !other) throw new Bad("An EQ on setting B keeps setting A beside it.");
    for (const b of [...bands, ...(other ?? [])]) {
      const why = checkBand(b);
      if (why) throw new Bad(why);
    }
    if (bands.length > EQ_MAX_BANDS || (other?.length ?? 0) > EQ_MAX_BANDS) throw new Bad(`An EQ holds at most ${EQ_MAX_BANDS} points.`);
    return { id, kind, bypass, bands, ...(o.autoGain === true ? { autoGain: true } : {}), ...(other ? { other } : {}), ...(setting ? { setting } : {}) };
  }
  if (kind === "comp" && o.design !== undefined) {
    oneOf(o.design, ["loom"] as const, "The compressor's design");
    const g = obj(o.gate, "The gate");
    const m: CompLoomModule = {
      id, kind, bypass, design: "loom",
      threshold: num(o.threshold, "The threshold"), ratio: num(o.ratio, "The ratio"), knee: num(o.knee, "The knee"), kneeQ: num(o.kneeQ, "Knee Q"),
      attackMs: num(o.attackMs, "Attack"), releaseMs: num(o.releaseMs, "Release"), lookaheadMs: num(o.lookaheadMs, "Lookahead"),
      gate: { threshold: num(g.threshold, "The gate's threshold"), range: num(g.range, "The gate's range"), knee: num(g.knee, "The gate's knee"), attackMs: num(g.attackMs, "The gate's attack"), releaseMs: num(g.releaseMs, "The gate's release") },
      windowMs: num(o.windowMs, "The measuring window"), detector: oneOf(o.detector, COMP_DETECTORS, "What the compressor reads"),
      mix: num(o.mix, "Dry/wet"), makeupDb: num(o.makeupDb, "Manual makeup"),
      ...(o.autoGain === true ? { autoGain: true } : {}),
      ...(o.key !== undefined ? { key: str(o.key, "The sidechain's channel") } : {}),
    };
    const why = checkCompLoom(m);
    if (why) throw new Bad(why);
    return m;
  }
  if (kind === "comp") {
    return { id, kind, bypass, nodes: arr(o.nodes, "Curve nodes").map(node), attackMs: num(o.attackMs, "Attack"), releaseMs: num(o.releaseMs, "Release"), outDb: num(o.outDb, "Output"), measure: oneOf(o.measure, COMP_MEASURES, "The measure"), ...(o.autoGain === true ? { autoGain: true } : {}) };
  }
  const reverb: ReverbModule = { id, kind, bypass, decayS: num(o.decayS, "Decay"), density: num(o.density, "Density"), predelayMs: num(o.predelayMs, "Pre-delay"), mix: num(o.mix, "Mix"), seed: int(o.seed, "The seed"), ...(o.quadReverb !== undefined ? { quadReverb: quadReverb(o.quadReverb) } : {}) };
  if (o.quad === undefined) return reverb;
  const q = obj(o.quad, "Reverb's engines");
  const flags = (v: unknown, what: string) => {
    const a = arr(v, what).map((b) => bool(b, what));
    if (a.length !== 4) throw new Bad("Each of the four engines has one mute and one solo.");
    return a as unknown as readonly [boolean, boolean, boolean, boolean];
  };
  const room = obj(q.room, "The Room engine");
  const plate = obj(q.plate, "The Plate engine");
  const space = obj(q.space, "The Space engine");
  const quad: ReverbQuad = {
    x: num(q.x, "The puck"), y: num(q.y, "The puck"), size: num(q.size, "Size"), tone: num(q.tone, "Tone"),
    mute: flags(q.mute, "Engine mutes"), solo: flags(q.solo, "Engine solos"),
    room: { size: num(room.size, "Room size"), absorb: num(room.absorb, "Absorb"), spread: num(room.spread, "Spread"), sx: num(room.sx, "The source"), sy: num(room.sy, "The source"), lx: num(room.lx, "The listener"), ly: num(room.ly, "The listener") },
    plate: { spring: bool(plate.spring, "Plate or spring"), decayS: num(plate.decayS, "Plate decay"), tone: num(plate.tone, "Plate tone"), splash: num(plate.splash, "Splash"), colour: num(plate.colour, "Colour"), dx: num(plate.dx, "The drive"), dy: num(plate.dy, "The drive"), px: num(plate.px, "The pickup"), py: num(plate.py, "The pickup") },
    space: { lib: oneOf(space.lib, QUAD_SPACES, "The captured space"), stretch: num(space.stretch, "Stretch"), tone: num(space.tone, "Space tone"), swell: num(space.swell, "Swell") },
  };
  const why = checkQuad(quad);
  if (why) throw new Bad(why);
  return { ...reverb, quad };
}

function place(v: unknown, what: string): Place {
  const o = obj(v, what);
  const p = { az: num(o.az, `${what}'s angle`), el: num(o.el, `${what}'s height`), dist: num(o.dist, `${what}'s distance`) };
  const why = checkPlace(p);
  if (why) throw new Bad(why);
  return p;
}

function position(v: unknown): Position {
  const o = obj(v, "A position");
  const passes = arr(o.passes, "Position passes").map((x) => arr(x, "A position pass").map((q) => ({ ...place(q, "A position point"), at: pos(obj(q, "A position point").at, "A position point's time") })));
  const active = int(o.active, "The active position pass");
  if (active < -1 || active >= passes.length) throw new Bad("The active position pass is not one of its passes.");
  return { linked: bool(o.linked, "Position link"), place: place(o.place, "A place"), passes, active };
}

/** One of a few numbers. */
function oneNum<T extends number>(v: unknown, allowed: readonly T[], what: string): T {
  const x = num(v, what);
  if (!(allowed as readonly number[]).includes(x)) throw new Bad(`${what} must be one of ${allowed.join(", ")}.`);
  return x as T;
}

/** PAN+ on a channel after the owner's PAN+ artifact (format 30), checked against its ranges. */
function panPlus(v: unknown): PanPlus {
  const o = obj(v, "PAN+");
  const blend = obj(o.blend, "PAN+'s blend");
  const link = obj(o.link, "PAN+'s link");
  const mode = (x: unknown, what: string) => oneNum(x, [0, 1, 2] as const, what);
  const x: PanPlus = {
    law: oneNum(o.law, [3, 4.5, 6] as const, "PAN+'s pan law"),
    fold: num(o.fold, "PAN+'s fold"),
    keep: bool(o.keep, "PAN+'s Keep level"),
    gl: num(o.gl, "PAN+'s left gain"),
    gr: num(o.gr, "PAN+'s right gain"),
    ms: num(o.ms, "PAN+'s mid/side"),
    t: num(o.t, "PAN+'s Binaural amount"),
    blend: { m: num(blend.m, "PAN+'s blend, mono"), s: num(blend.s, "PAN+'s blend, stereo"), b: num(blend.b, "PAN+'s blend, binaural") },
    spread: num(o.spread, "PAN+'s spread"),
    itd: num(o.itd, "PAN+'s time cue"),
    ild: num(o.ild, "PAN+'s level cue"),
    head: num(o.head, "PAN+'s head width"),
    pinna: num(o.pinna, "PAN+'s pinna size"),
    fb: num(o.fb, "PAN+'s front/back"),
    colour: num(o.colour, "PAN+'s colour"),
    room: num(o.room, "PAN+'s room"),
    roomSize: num(o.roomSize, "PAN+'s room size"),
    anchor: num(o.anchor, "PAN+'s bass anchor"),
    cues: bool(o.cues, "PAN+'s distance cues"),
    sphere: bool(o.sphere, "PAN+'s sphere head"),
    link: { pos: mode(link.pos, "PAN+'s position link"), wid: mode(link.wid, "PAN+'s width link") },
    ...(o.doppler !== undefined ? { doppler: bool(o.doppler, "PAN+'s Doppler") } : {}),
  };
  const why = checkPanPlus(x);
  if (why) throw new Bad(why);
  return x;
}

/** PAN+'s settings for the mix (format 30). */
function panPlusMix(v: unknown): PanPlusMix {
  const o = obj(v, "PAN+'s mix settings");
  const x: PanPlusMix = { link: bool(o.link, "PAN+'s Link"), range: oneNum(o.range, [30, 60, 90] as const, "PAN+'s pan range"), match: bool(o.match, "Match loudness"), width: num(o.width, "PAN+'s width") };
  const why = checkPanPlusMix(x);
  if (why) throw new Bad(why);
  return x;
}

function send(v: unknown): Send {
  const o = obj(v, "A send");
  const s: Send = { aux: str(o.aux, "A send's aux"), db: num(o.db, "A send level"), ...(o.post !== undefined ? { post: o.post === true } : {}), ...(o.hpHz !== undefined ? { hpHz: num(o.hpHz, "A send's high-pass") } : {}), ...(o.lpHz !== undefined ? { lpHz: num(o.lpHz, "A send's low-pass") } : {}), ...(o.mono !== undefined ? { mono: o.mono === true } : {}), ...(o.ms !== undefined ? { ms: num(o.ms, "A send's mid-side balance") } : {}), ...(o.lr !== undefined ? { lr: num(o.lr, "A send's left-right balance") } : {}) };
  const why = checkSendShape(s);
  if (why) throw new Bad(why);
  return s;
}

function point(v: unknown): LanePoint {
  const o = obj(v, "A lane point");
  return { at: pos(o.at, "A lane point's time"), db: num(o.db, "A lane point's level") };
}

function lane(v: unknown): Lane {
  const o = obj(v, "A lane");
  const target = oneOf(o.target, ["fader", "pan", "send", "param"] as const, "A lane target");
  const aux = target === "send" ? { aux: str(o.aux, "A send lane's aux") } : target === "param" ? { module: str(o.module, "A parameter lane's module"), param: str(o.param, "A parameter lane's parameter") } : {};
  const set = o.set === undefined ? {} : { set: int(o.set, "A lane set") };
  if (set.set !== undefined && (set.set < 1 || set.set > 9)) throw new Bad("A lane set is numbered 1 to 9.");
  const passes = arr(o.passes, "Lane passes").map((p) => arr(p, "A pass").map(point));
  // The app keeps a pass's points in time order, and playback reads them so.
  if (passes.some((pass) => pass.some((q, i) => i > 0 && q.at < pass[i - 1]!.at))) throw new Bad("A lane's points go forward in time.");
  return { id: str(o.id, "A lane id"), target, ...aux, passes, active: int(o.active, "The active pass"), ...set };
}

function sendComp(v: unknown): SendComp {
  const o = obj(v, "Send compensation");
  const locked = o.locked === null ? null : (() => {
    const l = obj(o.locked, "A locked compensation");
    const g = arr(l.gainsDb, "The compensation's bands").map((x) => num(x, "A band gain"));
    if (g.length !== 3) throw new Bad("A locked compensation has three bands.");
    return { gainsDb: [g[0]!, g[1]!, g[2]!] as const, offsetDb: num(l.offsetDb, "The offset"), residualLu: num(l.residualLu, "The residual"), toneResidualDb: num(l.toneResidualDb, "The tonal residual"), limited: l.limited === true };
  })();
  const c: SendComp = { mode: oneOf(o.mode, ["off", "tone", "level"] as const, "The compensation mode"), strength: num(o.strength, "The strength"), locked };
  const why = checkSendComp(c);
  if (why) throw new Bad(why);
  return c;
}

/** The Maximizer artifact's settings (format 36). */
function maxLoudness(v: unknown): MaxLoudness {
  const o = obj(v, "The Maximizer's settings");
  const l = obj(o.lift, "The Maximizer's Lift");
  const q = obj(o.squeeze, "The Maximizer's Squeeze");
  const m = obj(o.limit, "The Maximizer's limiter");
  return {
    feel: oneOf(o.feel, ["tight", "natural", "slow"] as const, "The Maximizer's Feel"),
    lift: { on: bool(l.on, "Lift's switch"), amt: num(l.amt, "Lift's amount"), thr: num(l.thr, "Lift's threshold"), floor: num(l.floor, "The floor") },
    squeeze: { on: bool(q.on, "Squeeze's switch"), amt: num(q.amt, "Squeeze's amount"), thr: num(q.thr, "Squeeze's threshold") },
    limit: { on: bool(m.on, "The limiter's switch"), mode: oneOf(m.mode, ["push", "target"] as const, "The limiter's mode"), push: num(m.push, "Push"), target: num(m.target, "The target"), ceil: num(m.ceil, "The ceiling"), soft: num(m.soft, "Softness") },
  };
}

function master(v: unknown, rate: number): Master {
  const o = obj(v, "The master");
  const one = (x: unknown): MasterModule => {
    const m = obj(x, "A master module");
    const kind = oneOf(m.kind, ["meq", "comp", "maximizer", "metrics"] as const, "A master module's kind");
    if (kind === "metrics") return { id: str(m.id, "A module id"), kind: "metrics", bypass: bool(m.bypass, "A module's bypass"), ...(m.vocal !== undefined ? { vocal: str(m.vocal, "Master Metrics' vocal feed") } : {}) };
    if (kind === "meq") {
      const bands = arr(m.bands, "The Master EQ's bands").map((y): MasterEqBand => {
        const o = obj(y, "A Master EQ band");
        const d = o.dynamic === null ? null : obj(o.dynamic, "A dynamic band");
        return {
          ...band(y),
          acts: oneOf(o.acts, ["both", "mid", "side"] as const, "Where a band acts"),
          dynamic: d ? { dir: oneOf(d.dir, ["louder", "quieter"] as const, "A dynamic band's direction"), thresholdDb: num(d.thresholdDb, "A band threshold"), rangeDb: num(d.rangeDb, "A band range") } : null,
        };
      });
      const lo = m.linear === undefined ? null : obj(m.linear, "The Master EQ's settings");
      const linear = lo ? { proc: oneOf(lo.proc, ["lr", "ms"] as const, "How the Master EQ processes"), amount: num(lo.amount, "The Master EQ's amount"), match: bool(lo.match, "Match loudness"), outDb: num(lo.outDb, "The Master EQ's output") } : null;
      const meq = { id: str(m.id, "A module id"), kind: "meq" as const, bypass: bool(m.bypass, "A module's bypass"), bands, ...(linear ? { linear } : {}) };
      const why = (linear ? checkMeqLinear(linear) : null) ?? checkMasterEq(meq.bands, rate, !!linear);
      if (why) throw new Bad(why);
      return meq;
    }
    if (kind === "comp") {
      const c = module(x);
      if (c.kind !== "comp") throw new Bad("A master module is not a compressor.");
      return c;
    }
    const b = (k: string) => {
      if (typeof m[k] !== "boolean") throw new Bad(`The Maximizer's ${k} is not on or off.`);
      return m[k] as boolean;
    };
    const loudness = m.loudness === undefined ? null : maxLoudness(m.loudness);
    const mx: MaximizerModule = {
      id: str(m.id, "A module id"), kind: "maximizer", bypass: b("bypass"),
      liftOn: b("liftOn"), liftDb: num(m.liftDb, "Lift"), liftAtDb: num(m.liftAtDb, "Lift's point"), floorDb: num(m.floorDb, "The floor"),
      squeezeOn: b("squeezeOn"), squeezeDb: num(m.squeezeDb, "Squeeze"), squeezeAtDb: num(m.squeezeAtDb, "Squeeze's point"), ratio: num(m.ratio, "The ratio"),
      limitOn: b("limitOn"), pushDb: num(m.pushDb, "Push"), ceilingDb: num(m.ceilingDb, "The ceiling"), softness: num(m.softness, "Softness"), lookaheadMs: num(m.lookaheadMs, "Lookahead"),
      timing: oneOf(m.timing, ["tight", "natural", "slow"] as const, "Timing"),
      ...(loudness ? { loudness } : {}),
    };
    const why = checkMaximizer(mx) ?? (loudness ? checkLoudness(loudness) : null);
    if (why) throw new Bad(why);
    return mx;
  };
  const modules = arr(o.modules, "The master's modules").map((x): MasterModule => {
    const top = one(x);
    const f = obj(x, "A master module").formats;
    if (f === undefined) return top;
    const fo = obj(f, "A module's formats");
    const each = (k: "mono" | "stereo" | "binaural") => {
      const c = one(fo[k]);
      if (c.id !== top.id || c.kind !== top.kind) throw new Bad("A module's format copy is not the same module.");
      return c;
    };
    return { ...top, formats: { mono: each("mono"), stereo: each("stereo"), binaural: each("binaural") } } as MasterModule;
  });
  return { gain: num(o.gain, "The master fader"), modules };
}

function track(v: unknown): Track {
  const o = obj(v, "A channel");
  const u = obj(o.utility, "Utility");
  return {
    id: str(o.id, "A channel id"),
    name: str(o.name, "A channel name"),
    hue: int(o.hue, "A channel colour"),
    gain: num(o.gain, "A channel gain"),
    pan: num(o.pan, "A pan"),
    mute: bool(o.mute, "Mute"),
    solo: bool(o.solo, "Solo"),
    utility: { db: num(u.db, "Utility gain"), bypass: bool(u.bypass, "Utility bypass") },
    modules: arr(o.modules, "Modules").map(module),
    sends: arr(o.sends, "Sends").map(send),
    lanes: arr(o.lanes, "Lanes").map(lane),
    clips: arr(o.clips, "Clips").map(clip),
    family: o.family === null ? null : str(o.family, "A take family"),
    ...(o.position === undefined ? {} : { position: position(o.position) }),
    ...(o.panPlus === undefined ? {} : { panPlus: panPlus(o.panPlus) }),
    ...(o.sendComp === undefined ? {} : { sendComp: sendComp(o.sendComp) }),
    ...(o.out === undefined ? {} : { out: str(o.out, "A channel's group bus") }),
  };
}

function grid(v: unknown): Grid {
  const o = obj(v, "The grid");
  const swing = num(o.swing, "The swing");
  if (swing < SWING_MIN || swing > SWING_MAX) throw new Bad(`The swing ${swing} is out of range.`);
  let beats: number[] | null = null;
  if (o.beats !== null) {
    beats = arr(o.beats, "Beats").map((b) => int(b, "A beat"));
    if (beats.length < 2 || beats.some((b, i) => i > 0 && b <= beats![i - 1]!)) throw new Bad("The beats are not a rising list of at least two.");
  }
  const indices = (x: unknown, what: string) => arr(x, what).map((i) => pos(i, what));
  return {
    beats,
    swing,
    conformed: bool(o.conformed, "Conformed"),
    follows: o.follows === null ? null : str(o.follows, "The followed channel"),
    doubt: indices(o.doubt, "Doubtful beats"),
    conf: arr(o.conf, "Confidences").map((c) => num(c, "A confidence")),
    pins: indices(o.pins, "Pinned beats"),
    ...(o.bpm === undefined ? {} : { bpm: checked(num(o.bpm, "The tempo"), (x) => x >= GRID_BPM_MIN && x <= GRID_BPM_MAX, `The tempo must be ${GRID_BPM_MIN} to ${GRID_BPM_MAX} bpm.`) }),
    ...(o.meter === undefined ? {} : { meter: meter(o.meter) }),
    ...(o.bar1 === undefined ? {} : { bar1: int(o.bar1, "Bar 1") }),
    ...(o.origin === undefined ? {} : { origin: int(o.origin, "The grid's origin") }),
    ...(o.key === undefined ? {} : { key: o.key === null ? null : str(o.key, "The key") }),
    ...(o.nodes === undefined ? {} : { nodes: tempoNodes(o.nodes) }),
    ...(o.meters === undefined ? {} : { meters: meterChanges(o.meters) }),
    ...(o.keys === undefined ? {} : { keys: keyChanges(o.keys) }),
    ...(o.swings === undefined ? {} : { swings: arr(o.swings, "The swing beat by beat").map((x) => checked(num(x, "A beat's swing"), (v) => v >= SWING_MIN && v <= SWING_MAX, "A beat's swing is out of range.")) }),
    ...(o.swingNodes === undefined ? {} : { swingNodes: swingNodes(o.swingNodes) }),
  };
}

/** Tempo nodes (format 38): rising positions on rising samples. */
function tempoNodes(v: unknown): TempoNode[] {
  const out = arr(v, "Tempo nodes").map((x) => {
    const n = obj(x, "A tempo node");
    return { pos: num(n.pos, "A tempo node's position"), at: int(n.at, "A tempo node's sample") };
  });
  for (let i = 1; i < out.length; i++) if (out[i]!.pos <= out[i - 1]!.pos || out[i]!.at <= out[i - 1]!.at) throw new Bad("The tempo nodes are not in order.");
  if (out.some((n) => n.at < 0)) throw new Bad("A tempo node sits before the song.");
  return out;
}

/** Time-signature changes (format 38): after bar 1, rising, each a metre the grid takes. */
function meterChanges(v: unknown): MeterChange[] {
  const out = arr(v, "Time signatures").map((x) => {
    const c = obj(x, "A time signature");
    const m = meter(c);
    return { bar: int(c.bar, "A time signature's bar"), beats: m.beats, unit: m.unit };
  });
  for (let i = 0; i < out.length; i++) if (out[i]!.bar < 2 || (i > 0 && out[i]!.bar <= out[i - 1]!.bar)) throw new Bad("The time signatures are not in order after bar 1.");
  return out;
}

/** Key changes (format 38): after the start, rising, each a key the lane names or none. */
function keyChanges(v: unknown): KeyChange[] {
  const out = arr(v, "Key changes").map((x) => {
    const c = obj(x, "A key change");
    const key = c.key === null ? null : str(c.key, "A key");
    if (key !== null && !KEY_NAMES.includes(key)) throw new Bad(`The key “${key}” is not one the lane names.`);
    return { at: int(c.at, "A key change's sample"), key };
  });
  for (let i = 0; i < out.length; i++) if (out[i]!.at <= 0 || (i > 0 && out[i]!.at <= out[i - 1]!.at)) throw new Bad("The key changes are not in order after the start.");
  return out;
}

/** Swing nodes (format 38): rising samples, each a swing the grid takes. */
function swingNodes(v: unknown): SwingNode[] {
  const out = arr(v, "Swing nodes").map((x) => {
    const n = obj(x, "A swing node");
    return { at: int(n.at, "A swing node's sample"), swing: checked(num(n.swing, "A swing node's swing"), (s) => s >= SWING_MIN && s <= SWING_MAX, "A swing node's swing is out of range.") };
  });
  for (let i = 0; i < out.length; i++) if (out[i]!.at < 0 || (i > 0 && out[i]!.at <= out[i - 1]!.at)) throw new Bad("The swing nodes are not in order.");
  return out;
}

/** A melody lane (format 38): a label and notes on whole samples. */
function melodyLane(v: unknown): MelodyLane {
  const o = obj(v, "A melody lane");
  const notes = arr(o.notes, "A melody lane's notes").map((x) => {
    const n = obj(x, "A note");
    const note = { key: int(n.key, "A note's key"), start: int(n.start, "A note's start"), length: int(n.length, "A note's length") };
    if (note.key < 0 || note.key > 127 || note.start < 0 || note.length <= 0) throw new Bad("A melody note is out of range.");
    // The Pitch guide's fine pitch and glides (owner's notes, 2026-12-19).
    const fine = n.fine === undefined ? undefined : num(n.fine, "A note's fine pitch");
    if (fine !== undefined && !(fine >= -50 && fine <= 50)) throw new Bad("A note's fine pitch goes from −50 to +50 ¢.");
    let glide: MelodyGlide | undefined;
    if (n.glide !== undefined) {
      const g = obj(n.glide, "A glide");
      glide = { offset: int(g.offset, "A glide's start"), length: int(g.length, "A glide's length"), x1: num(g.x1, "A glide's curve"), y1: num(g.y1, "A glide's curve"), x2: num(g.x2, "A glide's curve"), y2: num(g.y2, "A glide's curve") };
      if (glide.length <= 0 || !(glide.x1 >= 0 && glide.x1 <= 1 && glide.x2 >= 0 && glide.x2 <= 1)) throw new Bad("A glide is out of range.");
    }
    return { ...note, ...(fine !== undefined && fine !== 0 ? { fine } : {}), ...(glide ? { glide } : {}) };
  });
  const name = str(o.name, "A melody lane's label");
  if (name.trim() === "") throw new Bad("A melody lane has no label.");
  return { id: str(o.id, "A melody lane's id"), name, notes };
}

function checked(x: number, ok: (x: number) => boolean, why: string): number {
  if (!ok(x)) throw new Bad(why);
  return x;
}

function meter(v: unknown): Meter {
  const o = obj(v, "The metre");
  const beats = int(o.beats, "Beats in a bar");
  const unit = int(o.unit, "The beat's note");
  if (beats < 1 || beats > METER_BEATS_MAX || (unit !== 2 && unit !== 4 && unit !== 8)) throw new Bad(`The metre ${beats}/${unit} is not one the grid takes.`);
  return { beats, unit };
}

/** Format 1 → 2: strips gain Utility, modules, sends and lanes; the project gains auxes. */
function from1(o: Obj): Obj {
  const tracks = arr(o.tracks, "Channels").map((t) => ({ utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], ...obj(t, "A channel") }));
  return { ...o, format: 2, tracks, auxes: o.auxes ?? [] };
}

/** Format 2 → 3: clips gain fade offsets, 0 (the ramp on the clip's edge, as before). */
function from2(o: Obj): Obj {
  const withOffsets = (t: unknown) => {
    const x = obj(t, "A channel");
    return { ...x, clips: arr(x.clips, "Clips").map((c) => ({ fadeInOffset: 0, fadeOutOffset: 0, ...obj(c, "A clip") })) };
  };
  return { ...o, format: 3, tracks: arr(o.tracks, "Channels").map(withOffsets), auxes: arr(o.auxes, "Auxes").map(withOffsets) };
}

/** Format 3 → 4: take families and takes put in (p. 30), sets of clips (p. 33) and clip anchors
 *  for Snap (p. 25). Sources join no family, sit at time 0 and are not synced; channels use no
 *  family and hold no takes; there are no sets; anchors are automatic. Everything sounds as before. */
function from3(o: Obj): Obj {
  const withTakes = (t: unknown) => {
    const x = obj(t, "A channel");
    return { family: null, takes: [], ...x, clips: arr(x.clips, "Clips").map((c) => ({ anchor: null, ...obj(c, "A clip") })) };
  };
  const pool = arr(o.pool, "Sources").map((x) => ({ family: null, origin: 0, syncOffset: 0, synced: false, ...obj(x, "A source") }));
  return { sets: [], ...o, format: 4, pool, tracks: arr(o.tracks, "Channels").map(withTakes), auxes: arr(o.auxes, "Auxes").map(withTakes) };
}

/** Format 4 → 5: the grid that follows the music (pp. 24–25) and magic crossfades (pp. 28–30).
 *  The grid is the straight 100 bpm grid it always was; no clip is tied to another and none is a
 *  magic crossfade. Everything sounds as before. */
function from4(o: Obj): Obj {
  const withTies = (t: unknown) => {
    const x = obj(t, "A channel");
    const tie = (c: unknown) => ({ joinNext: null, magic: null, ...obj(c, "A clip") });
    return { ...x, clips: arr(x.clips, "Clips").map(tie), takes: arr(x.takes ?? [], "Takes").map(tie) };
  };
  return { grid: STRAIGHT_GRID, ...o, format: 5, tracks: arr(o.tracks, "Channels").map(withTies), auxes: arr(o.auxes, "Auxes").map(withTies) };
}

/** Format 5 → 6: effects on clips, takes and sets (build prompt §13). There are none yet, so
 *  everything sounds as before. */
function from5(o: Obj): Obj {
  const withFx = (t: unknown) => {
    const x = obj(t, "A channel");
    const fx = (c: unknown) => ({ effects: [], ...obj(c, "A clip") });
    return { ...x, clips: arr(x.clips, "Clips").map(fx), takes: arr(x.takes ?? [], "Takes").map(fx) };
  };
  return { ...o, format: 6, tracks: arr(o.tracks, "Channels").map(withFx), auxes: arr(o.auxes, "Auxes").map(withFx), sets: arr(o.sets, "Sets").map((x) => ({ effects: [], ...obj(x, "A set") })) };
}

/** Format 21 draws a set's Noise editor areas in timeline samples over the whole set (owner's
 *  notes, 2026-12-09). An older set's areas were in source time of clips cut from one recording
 *  at one place, so each moves by that one offset (its first clip's start less its source start). */
function from20(o: Obj): Obj {
  const clips = arr(o.tracks, "Channels").flatMap((t) => { const c = obj(t, "A channel"); return [...arr(c.clips, "Clips"), ...arr(c.takes ?? [], "Takes")].map((x) => obj(x, "A clip")); });
  const sets = arr(o.sets, "Sets").map((x) => {
    const set = obj(x, "A set");
    const first = clips.find((c) => arr(set.ids, "Set members").includes(c.id));
    const fx = arr(set.effects ?? [], "Effects");
    if (!first || !fx.some((m) => obj(m, "An effect").kind === "noise")) return set;
    const off = num(first.start, "A clip start") - num(first.sourceStart, "A source start");
    const effects = fx.map((m) => {
      const e = obj(m, "An effect");
      if (e.kind !== "noise") return e;
      return { ...e, areas: arr(e.areas, "Noise areas").map((a) => { const q = obj(a, "A noise area"); return { ...q, from: num(q.from, "An area start") + off, to: num(q.to, "An area end") + off }; }) };
    });
    return { ...set, effects };
  });
  return { ...o, format: 21, sets };
}

/** Format 20 lets the grid hold a typed tempo, a metre, where bar 1 starts and the key. An older
 *  grid keeps bar 1 at its first beat, as it was shown. */
function from19(o: Obj): Obj {
  return { ...o, format: 20 };
}

/** Format 19 adds Reverse on clips and sets; an older file has none. */
function from18(o: Obj): Obj {
  return { ...o, format: 19 };
}

/** Format 18 lets Saturation on a clip match the clip's loudness; an older one keeps the
 *  reference-tone auto-gain alone. */
function from17(o: Obj): Obj {
  return { ...o, format: 18 };
}

/** Format 17 lets a Reverb hold four engines and a puck; every older Reverb is the Hall alone. */
function from16(o: Obj): Obj {
  return { ...o, format: 17 };
}

/** Format 15 adds the chord lane; nothing older changes. */
/** Format 16 lets channel EQ points act as Mid/Side or Left/Right pairs and move dynamically;
 *  every older point is a stereo, static one. */
function from15(o: Obj): Obj {
  return { ...o, format: 16 };
}

function from14(o: Obj): Obj {
  return { ...o, format: 15 };
}

/** Format 14 adds lane sets; nothing older changes. */
function from13(o: Obj): Obj {
  return { ...o, format: 14 };
}

/** Format 13 adds Master Metrics and Link per master module; nothing older changes. */
function from12(o: Obj): Obj {
  return { ...o, format: 13 };
}

/** Format 12 adds the Master EQ; nothing older changes. */
function from11(o: Obj): Obj {
  return { ...o, format: 12 };
}

/** Format 11 adds the master strip; nothing older changes. */
function from10(o: Obj): Obj {
  return { ...o, format: 11 };
}

/** Format 10 adds send compensation; nothing older changes. */
function from9(o: Obj): Obj {
  return { ...o, format: 10 };
}

/** Format 9 adds pan and send lanes; nothing older changes. */
function from8(o: Obj): Obj {
  return { ...o, format: 9 };
}

/** Format 8 adds the global format and PAN+'s position; nothing older changes. */
function from7(o: Obj): Obj {
  return { ...o, format: 8 };
}

/** Format 7 adds Smart-rider; nothing older changes. */
function from6(o: Obj): Obj {
  return { ...o, format: 7 };
}

/** Format 22 lets the compressor read RMS or peak over a window as well as loudness (owner's
 *  notes, 2026-12-09). Older files hold only loudness measures, which read as before. */
function from21(o: Obj): Obj {
  return { ...o, format: 22 };
}

/** Format 23 adds group buses (owner's notes, 2026-12-10); older files have none. */
function from22(o: Obj): Obj {
  return { ...o, format: 23 };
}

/** Format 24 marks the edges where an FX render already holds its own fade (owner's notes,
 *  2026-12-10); older files have no renders, so every edge keeps its fade as before. */
function from23(o: Obj): Obj {
  return { ...o, format: 24 };
}

/** Format 25 adds auto-gain (owner's notes, 2026-12-10): on for a new EQ, Compressor or FX try,
 *  and switched off for a selection's effects with `autoGain: false`. An older file has none: its
 *  EQs and Compressors keep auto-gain off, and so do the clips, takes and sets that already carry
 *  effects, so a mix sounds as it did. */
function from24(o: Obj): Obj {
  const kept = (x: unknown) => {
    const c = obj(x, "A clip");
    return Array.isArray(c.effects) && c.effects.length > 0 ? { ...c, autoGain: false } : c;
  };
  const withKept = (t: unknown) => {
    const x = obj(t, "A channel");
    return { ...x, clips: arr(x.clips, "Clips").map(kept), takes: arr(x.takes ?? [], "Takes").map(kept) };
  };
  return { ...o, format: 25, tracks: arr(o.tracks, "Channels").map(withKept), sets: arr(o.sets, "Sets").map(kept) };
}

/** Format 26 adds Pitch's drawn curves, named stretches, grid, method and formants (owner's notes,
 *  2026-12-10); an older Pitch reads with none, on version one's engine (see the module parser). */
function from25(o: Obj): Obj {
  return { ...o, format: 26 };
}

/** Format 27 adds the Compressor after the owner's LUFS compressor and gate artifact
 *  (`design: "loom"`, owner's notes 2026-12-10). Compressors already in a project keep the curve,
 *  so they sound as they did. */
function from26(o: Obj): Obj {
  return { ...o, format: 27 };
}

/** Bloom after the owner's Loom B artifact, as a file holds it; checked with the rest of Bloom. */
function bloomLoom(v: unknown): BloomLoom {
  const o = obj(v, "Bloom's Loom B settings");
  const lanes = obj(o.lanes, "Bloom's lanes");
  const lane = (x: unknown, name: string): BloomPoint[] =>
    arr(x, `Bloom's ${name} lane`).map((q) => {
      const p = obj(q, `A point of Bloom's ${name} lane`);
      return { at: pos(p.at, `A point of Bloom's ${name} lane`), v: num(p.v, `A point of Bloom's ${name} lane`) };
    });
  return {
    wet: num(o.wet, "Bloom's Wet/dry"), gainDb: num(o.gainDb, "Bloom's Gain"), harmonics: num(o.harmonics, "Harmonics per string"),
    bias: num(o.bias, "Bloom's Bias note"), q: num(o.q, "Bloom's Q"), decay: num(o.decay, "Bloom's Decay time"), dampers: bool(o.dampers, "Bloom's dampers"),
    strings: str(o.strings, "Bloom's strings"),
    lanes: { dampers: lane(lanes.dampers, "Damper"), bias: lane(lanes.bias, "Bias note"), q: lane(lanes.q, "Q"), decay: lane(lanes.decay, "Decay time") },
  };
}

/** Chorus after the owner's Quad Chorus artifact, as a file holds it; checked as the window checks it. */
function chorusQuad(v: unknown): ChorusQuad {
  const o = obj(v, "The Quad Chorus settings");
  const four = <T>(x: unknown, what: string, each: (y: unknown, what: string) => T): readonly [T, T, T, T] => {
    const a = arr(x, what);
    if (a.length !== 4) throw new Bad(`${what} has one for each of the four modules.`);
    return [each(a[0], what), each(a[1], what), each(a[2], what), each(a[3], what)];
  };
  const bal = obj(o.bal, "The Blend puck");
  const neg = obj(o.neg, "The Negotiate settings");
  const d = obj(o.dbl, "The Doubler"), c = obj(o.cho, "The Choir"), s = obj(o.chr, "The Chorus module"), l = obj(o.les, "The Leslie");
  const lanes = arr(o.lanes, "The level lanes");
  if (lanes.length !== 4) throw new Bad("Each module has one level lane.");
  const lane = (x: unknown) => arr(x, "A level lane").map((y) => {
    const n = obj(y, "A level lane's node");
    return { u: num(n.u, "A lane node's place"), db: num(n.db, "A lane node's level") };
  });
  const mic = (x: unknown) => {
    const m = obj(x, "A microphone");
    return { x: num(m.x, "A microphone's place"), y: num(m.y, "A microphone's distance") };
  };
  const mics = arr(l.mics, "The Leslie's microphones");
  if (mics.length !== 2) throw new Bad("The Leslie has two microphones.");
  const speed = (x: unknown): 0 | 1 | 2 => {
    const n = num(x, "A speed");
    if (n !== 0 && n !== 1 && n !== 2) throw new Bad("A speed is Stop, Slow or Fast.");
    return n;
  };
  const q: ChorusQuad = {
    pow: four(o.pow, "The modules' power", bool),
    mute: four(o.mute, "The modules' mutes", bool),
    solo: four(o.solo, "The modules' solos", bool),
    feed: four(o.feed, "The modules' feeds", bool),
    trim: four(o.trim, "The modules' trims", num),
    bal: { x: num(bal.x, "The Blend puck"), y: num(bal.y, "The Blend puck") },
    freq: arr(o.freq, "The frequency territory").map((n) => four(n, "A territory node", num)),
    lanes: [lane(lanes[0]), lane(lanes[1]), lane(lanes[2]), lane(lanes[3])],
    neg: { centre: bool(neg.centre, "Centre"), separate: bool(neg.separate, "Separate"), monoSafe: num(neg.monoSafe, "Mono-safe"), hp: num(neg.hp, "Low cut"), lp: num(neg.lp, "High cut"), width: num(neg.width, "Width"), mix: num(neg.mix, "Chorus's mix") },
    dbl: {
      mode: oneOf(d.mode, ["tape", "natural"] as const, "The Doubler's mode"), delay: num(d.delay, "The Doubler's delay"), wow: num(d.wow, "Wow"), rate: num(d.rate, "Wow rate"), flutter: num(d.flutter, "Flutter"),
      age: num(d.age, "Age"), scatter: num(d.scatter, "The Doubler's scatter"), slew: num(d.slew, "Slew"), pan: num(d.pan, "The Doubler's pan"), seed: num(d.seed, "The Doubler's wobble"),
    },
    cho: {
      voices: num(c.voices, "The Choir's voices"), detune: num(c.detune, "Detune"), scatter: num(c.scatter, "The Choir's timing"), vib: num(c.vib, "Vibrato"), vibRate: num(c.vibRate, "Vibrato rate"),
      formant: num(c.formant, "Formant"), width: num(c.width, "The Choir's width"), air: num(c.air, "Air"), takes: arr(c.takes, "The Choir's takes").map((x) => num(x, "A take")), take: num(c.take, "The take heard"),
    },
    chr: {
      rate: num(s.rate, "The Chorus's rate"), sync: bool(s.sync, "Sync"), depth: num(s.depth, "Depth"), delay: num(s.delay, "The Chorus's delay"), voices: num(s.voices, "The Chorus's voices"),
      stereo: num(s.stereo, "Stereo"), colour: num(s.colour, "Colour"), feedback: num(s.feedback, "Feedback"),
    },
    les: {
      segs: arr(l.segs, "The Leslie's speed lane").map((x) => {
        const g = obj(x, "A speed change");
        return { u: num(g.u, "A speed change's place"), v: speed(g.v) };
      }),
      inertia: num(l.inertia, "Inertia"), balance: num(l.balance, "Horn and drum balance"), drive: num(l.drive, "Drive"), xover: num(l.xover, "Crossover"),
      mics: [mic(mics[0]), mic(mics[1])],
    },
  };
  const why = checkChorusQuad(q);
  if (why) throw new Bad(why);
  return q;
}

function impulse(v: unknown): ReverbImpulse {
  const o = obj(v, "The impulse response");
  return { name: str(o.name, "The impulse response's name"), fingerprint: str(o.fingerprint, "The impulse response's fingerprint") };
}

function quadReverb(v: unknown): QuadReverb {
  const o = obj(v, "The Quad Reverb settings");
  const four = <T>(x: unknown, what: string, each: (y: unknown, what: string) => T): readonly [T, T, T, T] => {
    const a = arr(x, what);
    if (a.length !== 4) throw new Bad(`${what} has one for each of the four engines.`);
    return [each(a[0], what), each(a[1], what), each(a[2], what), each(a[3], what)];
  };
  const r = obj(o.room, "The Room engine"), h = obj(o.hall, "The Hall engine"), pl = obj(o.plate, "The Plate engine"), sp = obj(o.space, "The Space engine");
  const bal = obj(o.bal, "The Blend puck");
  const neg = obj(o.neg, "The Negotiate settings");
  const q: QuadReverb = {
    room: { size: num(r.size, "Room size"), absorb: num(r.absorb, "Absorb"), spread: num(r.spread, "Spread"), sx: num(r.sx, "The source"), sy: num(r.sy, "The source"), lx: num(r.lx, "The listener"), ly: num(r.ly, "The listener") },
    hall: { decayS: num(h.decayS, "Hall decay"), density: num(h.density, "Density"), motion: num(h.motion, "Motion"), low: num(h.low, "Low decay"), high: num(h.high, "High decay"), buildMs: num(h.buildMs, "Build"), seed: num(h.seed, "The Hall's seed") },
    plate: {
      spring: bool(pl.spring, "Plate or spring"), decayS: num(pl.decayS, "Plate decay"), tone: num(pl.tone, "Plate tone"), splash: num(pl.splash, "Splash"), colour: num(pl.colour, "Colour"),
      dx: num(pl.dx, "The drive"), dy: num(pl.dy, "The drive"), px: num(pl.px, "The pickup"), py: num(pl.py, "The pickup"), seed: num(pl.seed, "The Plate's seed"),
    },
    space: {
      lib: oneOf(sp.lib, [...QUAD_SPACES, "file"] as const, "The Space"), ...(sp.file !== undefined ? { file: impulse(sp.file) } : {}),
      trimStart: num(sp.trimStart, "The trim start"), trimEnd: num(sp.trimEnd, "The trim end"), env: four(sp.env, "The Space's envelope", num),
      stretch: num(sp.stretch, "Stretch"), pitch: num(sp.pitch, "Pitch"), tone: num(sp.tone, "Space tone"), swell: num(sp.swell, "Swell"), seed: num(sp.seed, "The Space's seed"),
    },
    bal: { x: num(bal.x, "The Blend puck"), y: num(bal.y, "The Blend puck") },
    trim: four(o.trim, "The engines' trims", num),
    mute: four(o.mute, "The engines' mutes", bool),
    solo: four(o.solo, "The engines' solos", bool),
    order: four(o.order, "The priority order", num),
    age: arr(o.age, "The age territory").map((n) => four(n, "An age node", num)),
    freq: arr(o.freq, "The frequency territory").map((n) => four(n, "A frequency node", num)),
    size: num(o.size, "Size"),
    tone: num(o.tone, "Tone"),
    neg: {
      carve: num(neg.carve, "Carve"), align: bool(neg.align, "Align"), clarity: num(neg.clarity, "Clarity"), holdMs: num(neg.holdMs, "Hold"),
      hp: num(neg.hp, "Low cut"), lp: num(neg.lp, "High cut"), width: num(neg.width, "Width"), preMs: num(neg.preMs, "Pre-delay"), mix: num(neg.mix, "Reverb's mix"),
    },
  };
  const why = checkQuadReverb(q);
  if (why) throw new Bad(why);
  return q;
}

/** Format 29 adds Bloom after the owner's Loom B artifact (owner's notes, 2026-12-10). A Bloom
 *  already in a project keeps its settings and rings as it did. */
function from28(o: Obj): Obj {
  return { ...o, format: 29 };
}

/** Format 28 adds Smart-rider's Leveler after the owner's loudness leveler artifact (owner's notes,
 *  2026-12-10). A Smart-rider already in a project keeps the phrase Leveler, so it rides as it did. */
function from27(o: Obj): Obj {
  return { ...o, format: 28 };
}

/** Format 30 adds PAN+ after the owner's PAN+ artifact (owner's notes, 2026-12-10): new channels
 *  get its panner and new projects its mix settings. An older channel keeps the panner it was
 *  mixed with and an older project has no Match loudness, so both sound as they did. */
function from29(o: Obj): Obj {
  return { ...o, format: 30 };
}

/** Format 31 adds the EQ after the owner's Graph EQ artifact (owner's notes, 2026-12-10): a cut's
 *  slope and the artifact's dynamics (ratio, knee, attack, release, peak or RMS, another
 *  frequency). An older band has neither, so it plays as it did. */
function from30(o: Obj): Obj {
  return { ...o, format: 31 };
}

/** Format 32 adds Chorus after the owner's Quad Chorus artifact (owner's notes, 2026-12-10): a
 *  new Chorus gets its four modules, territory and output stage. A Chorus already in a project
 *  keeps its settings and sounds as it did. */
function from31(o: Obj): Obj {
  return { ...o, format: 32 };
}

/** Format 34 adds the Spectral Attenuator after the owner's High-End Tamer artifact (owner's
 *  notes, 2026-12-10): a new one gets the artifact's thresholds, its Print or Live window and its
 *  finer hop, with Output trim heard on top of Match level. A Spectral Attenuator already in a
 *  project keeps version one's render and sounds as it did. */
function from33(o: Obj): Obj {
  return { ...o, format: 34 };
}

/** Format 33 adds Reverb after the owner's Quad Reverb artifact (owner's notes, 2026-12-10): its
 *  four engines with their own seeds, the age and frequency territories, Carve, Align, Clarity
 *  and the output stage. A Reverb already in a project keeps its settings and sounds as it did. */
function from32(o: Obj): Obj {
  return { ...o, format: 33 };
}

/** Format 35 adds the Master EQ after the owner's Master EQ artifact (owner's notes, 2026-12-10):
 *  a new Master EQ is zero-phase, with the artifact's analysis-led dynamics, cut slopes, Process,
 *  Amount, Match loudness and Output. A Master EQ already in a project keeps version one's
 *  filters and sounds as it did. */
function from34(o: Obj): Obj {
  return { ...o, format: 35 };
}

/** Format 36 adds the Maximizer after the owner's Maximizer artifact (owner's notes,
 *  2026-12-10): Feel, Lift, Squeeze and a limiter that pushes or reaches a target loudness under a
 *  true-peak ceiling, each read from the whole song. A Maximizer already in a project keeps
 *  version one and sounds as it did. */
function from35(o: Obj): Obj {
  return { ...o, format: 36 };
}

/** Format 37 adds Master Metrics after the owner's Master Metrics artifact (owner's notes,
 *  2026-12-10): its vocal feed, the strip its Vocal − rest rows read. An older Metrics has none, so
 *  it reads the estimate; Metrics never changes a sample, so every project sounds as it did. */
function from36(o: Obj): Obj {
  return { ...o, format: 37 };
}

/** Format 38 adds the musical lanes above the Deck's channels (owner's notes, 2026-12-10): tempo
 *  nodes, time-signature and key changes, the swing beat by beat and swing nodes on the grid, and
 *  melody lanes. An older project has none of them, so its grid reads, and everything synced to it
 *  sounds, exactly as before. */
function from37(o: Obj): Obj {
  return { ...o, format: 38 };
}

/** Format 39 adds a file's timestamp, the hit the Library's sync window lines up with the song
 *  (owner's notes, 2026-12-10). An older project's files have none; where they sit is unchanged,
 *  so every take lines up and sounds as it did. */
function from38(o: Obj): Obj {
  return { ...o, format: 39 };
}

/** Format 40 (version 8): lanes may ride a module's parameter, and a Smart-rider may carry its own
 *  drop for sibilance and breaths (`dropMs`). Nothing older has either, so it plays as it did. */
function from39(o: Obj): Obj {
  return { ...o, format: 40 };
}

/** Format 41 (the bug scan of revision 8): a clip's or take's clip gain points are samples of its
 *  recording, so the line moves with the clip and stays on the same audio when it is trimmed;
 *  they were timeline samples, so the line stayed behind when the clip moved. Each is shifted by
 *  where the clip sits now, so it is heard exactly as before, to the sample: a point that lands
 *  before the recording's start is kept there. A set's stay on the timeline. */
function from40(o: Obj): Obj {
  const clip = (v: unknown): unknown => {
    const c = obj(v, "A clip");
    const effects = c.effects === undefined ? null : arr(c.effects, "A clip's effects");
    if (!effects?.some((m) => obj(m, "An effect").kind === "gaincurve")) return v;
    const origin = int(c.start, "A clip's start") - int(c.sourceStart, "A clip's source start");
    return {
      ...c,
      effects: effects.map((m) => {
        const e = obj(m, "An effect");
        if (e.kind !== "gaincurve") return m;
        const points = arr(e.points, "A clip gain's points").map((x) => {
          const q = obj(x, "A clip gain point");
          return { ...q, at: int(q.at, "A clip gain point's time") - origin };
        });
        return { ...e, points };
      }),
    };
  };
  const track = (v: unknown): unknown => {
    const t = obj(v, "A channel");
    return { ...t, clips: arr(t.clips, "A channel's clips").map(clip), ...(t.takes === undefined ? {} : { takes: arr(t.takes, "A channel's takes").map(clip) }) };
  };
  return { ...o, format: 41, tracks: arr(o.tracks, "Channels").map(track) };
}

/** Format 42 (owner's notes, 2026-12-21: takes "ARE clips"): what was put in over a channel as a
 *  take becomes an ordinary clip of the channel, and what it covered is trimmed to its edges, so
 *  the channel plays as it did (bake.ts). Auxes and groups hold no clips. */
function from41(o: Obj): Obj {
  const rate = int(o.rate, "The sample rate");
  // The files whose clip a take hid entirely: ↑ ↓ must still offer them, in time.
  const hidden = new Map<string, { zero: number; family: string | null }>();
  const born: [string, string][] = [];
  const bare = (v: unknown): Obj => {
    const { takes: _t, ...x } = obj(v, "A channel");
    return x;
  };
  const tracks = arr(o.tracks, "Channels").map((v) => {
    const t = obj(v, "A channel");
    const takes = arr(t.takes ?? [], "Takes");
    if (takes.length === 0) return bare(v);
    const before = arr(t.clips, "Clips").map(clip);
    const b = bakeTakes(before, takes.map(clip), rate);
    for (const c of before) {
      if (!b.clips.some((x) => x.source === c.source) && !hidden.has(c.source)) hidden.set(c.source, { zero: c.start - c.sourceStart, family: typeof t.family === "string" ? t.family : null });
    }
    born.push(...b.born);
    return { ...bare(v), clips: b.clips };
  });
  const sets = arr(o.sets, "Sets").map((v) => {
    const s = obj(v, "A set");
    const ids = [...arr(s.ids, "A set's clips")];
    for (const [old, id] of born) if (ids.includes(old)) ids.push(id);
    return { ...s, ids };
  });
  const played = new Set(tracks.flatMap((t) => arr(t.clips, "Clips").map((c) => str(obj(c, "A clip").source, "A clip's file"))));
  const pool = arr(o.pool, "Sources").map((v) => {
    const s = obj(v, "A source");
    const h = played.has(String(s.id)) ? undefined : hidden.get(String(s.id));
    if (!h) return s;
    return { ...s, origin: h.zero + int(s.syncOffset, "A sync offset"), synced: true, family: s.family ?? h.family };
  });
  return { ...o, format: 42, pool, tracks, sets, auxes: arr(o.auxes, "Auxes").map(bare), ...(o.groups === undefined ? {} : { groups: arr(o.groups, "Group buses").map(bare) }) };
}

const MIGRATIONS: Readonly<Record<number, (o: Obj) => Obj>> = { 1: from1, 2: from2, 3: from3, 4: from4, 5: from5, 6: from6, 7: from7, 8: from8, 9: from9, 10: from10, 11: from11, 12: from12, 13: from13, 14: from14, 15: from15, 16: from16, 17: from17, 18: from18, 19: from19, 20: from20, 21: from21, 22: from22, 23: from23, 24: from24, 25: from25, 26: from26, 27: from27, 28: from28, 29: from29, 30: from30, 31: from31, 32: from32, 33: from33, 34: from34, 35: from35, 36: from36, 37: from37, 38: from38, 39: from39, 40: from40, 41: from41, 42: from42, 43: from43, 44: from44 };

/** The owner's Smart-Rider on a Smart-rider (format 43). `checkRider` holds its ranges. */
function riderSmart(v: unknown): RiderSmart {
  const o = obj(v, "Smart-rider");
  const on = obj(o.on, "Smart-rider's switches");
  const d = obj(o.dials, "Smart-rider's dials");
  const st = obj(o.set, "Smart-rider's settings");
  const set = Object.fromEntries(SMART_KEYS.map((k) => [k, num(st[k], SMART_SETTINGS[k].label)])) as unknown as SmartSettings;
  const curve = (x: unknown, name: string) => arr(x, name).map((q) => int(q, name));
  const written = (x: unknown): SmartWritten => {
    const w = obj(x, "Smart-rider's written gains");
    return {
      input: str(w.input, "What the gains were written from"),
      params: arr(w.params, "The settings written with").map((q) => num(q, "A setting written with")),
      ride: curve(w.ride, "The written ride"), ess: curve(w.ess, "The written ess dip"), breath: curve(w.breath, "The written breath dip"), click: curve(w.click, "The written click dip"), pop: curve(w.pop, "The written pop dip"), net: curve(w.net, "The written net gain"), lane: curve(w.lane, "The net gain lane"),
      matchDb: num(w.matchDb, "Smart-rider's level match"),
      clips: arr(w.clips, "The clips the gains were written for").map((q) => {
        const c = obj(q, "A clip the gains were written for");
        return { id: str(c.id, "Its id"), source: str(c.source, "Its file"), start: int(c.start, "Its start"), length: int(c.length, "Its length"), from: int(c.from, "Its place in the file") };
      }),
    };
  };
  return {
    mode: oneOf(o.mode, ["write", "read"] as const, "Smart-rider's mode"),
    on: { ride: bool(on.ride, "Ride's switch"), ess: bool(on.ess, "Ess's switch"), breath: bool(on.breath, "Breath's switch"), click: bool(on.click, "Click's switch"), pop: bool(on.pop, "Pop's switch") },
    dials: { speed: num(d.speed, "Speed"), dips: num(d.dips, "Dips"), sens: num(d.sens, "Sensitivity") },
    set,
    ...(o.written !== undefined ? { written: written(o.written) } : {}),
  };
}

/** Format 43 (revision 10): a Smart-rider may be the owner's Smart-Rider (its plug-in description,
 *  2026-12-23). One from before has none and keeps writing the fader's ride, so nothing changes. */
function from42(o: Obj): Obj {
  return { ...o, format: 43 };
}

/** The fitted rider on a Smart-rider (format 45). `checkRider` holds its ranges. */
function riderFit(v: unknown): RiderFit {
  const o = obj(v, "Smart-rider");
  const hand = arr(o.hand, "Smart-rider's curve").map((q): FitHand => {
    const h = obj(q, "A stretch of Smart-rider's curve");
    return { source: str(h.source, "Its file"), from: int(h.from, "Its start"), to: int(h.to, "Its end"), points: arr(h.points, "Its points").map((x) => int(x, "A point")) };
  });
  const ends = new Map<string, number>();
  for (const h of hand) {
    if (h.from < (ends.get(h.source) ?? -Infinity)) throw new Bad("Two stretches of Smart-rider's curve lie over each other.");
    ends.set(h.source, h.to);
  }
  return { level: num(o.level, "Leveler"), depth: num(o.depth, "Depth"), threshold: num(o.threshold, "Threshold"), hand };
}

/** Format 44 (revision 11): a Smart-rider may be the fitted rider (the owner's Vocal-Rider page,
 *  2026-12-28). One from before has none and sounds as it did, so nothing changes. */
function from43(o: Obj): Obj {
  return { ...o, format: 44 };
}

/** Format 45 (revision 12): the fitted rider has the Leveler ahead of it and a curve set by hand,
 *  and no chains, flags or notes. One from revision 11 comes in with its Leveler at 0, so it sounds
 *  as it did unless it had a chain or a flag. */
function from44(o: Obj): Obj {
  const tracks = arr(o.tracks, "The tracks").map((t) => {
    const s = obj(t, "A track");
    if (!Array.isArray(s.modules)) return t;
    return { ...s, modules: s.modules.map((m) => {
      const x = obj(m, "A module");
      if (x.kind !== "rider" || x.fit === undefined) return m;
      const f = obj(x.fit, "Smart-rider");
      return { ...x, fit: { level: 0, depth: f.depth, threshold: f.threshold, hand: [] } };
    }) };
  });
  return { ...o, format: 45, tracks };
}

function chordBlock(v: unknown): ChordBlock {
  const o = obj(v, "A chord");
  const b = { id: str(o.id, "A chord's id"), start: int(o.start, "A chord's start"), length: int(o.length, "A chord's length"), symbol: str(o.symbol, "A chord's symbol") };
  if (b.start < 0 || b.length <= 0) throw new Bad("A chord has no length or starts before the song.");
  if (parseChord(b.symbol) === null) throw new Bad(`The chord “${b.symbol}” does not read.`);
  return b;
}

/** Narrow a project read from disk, migrating it to the current format first. */
export function parseProject(v: unknown): Parsed<Project> {
  try {
    let o = obj(v, "The project");
    let format = int(o.format, "The format");
    if (format > PROJECT_FORMAT) return { ok: false, reason: `This project was saved by a newer version of the app (format ${format}; this one reads up to ${PROJECT_FORMAT}). Nothing was opened.` };
    const migrated: number[] = [];
    while (format < PROJECT_FORMAT) {
      const step = MIGRATIONS[format];
      if (!step) return { ok: false, reason: `There is no way to bring format ${format} forward. Nothing was opened.` };
      o = step(o);
      migrated.push(format);
      format = int(o.format, "The format");
    }
    const rate = int(o.rate, "The sample rate");
    if (rate < 8_000 || rate > 384_000) throw new Bad(`The sample rate ${rate} Hz is out of range.`);
    const project: Project = {
      format,
      engine: int(o.engine, "The engine version"),
      rate,
      pool: arr(o.pool, "The pool").map(source),
      tracks: arr(o.tracks, "Channels").map(track),
      auxes: arr(o.auxes, "Auxes").map(track),
      ...(o.groups === undefined ? {} : { groups: arr(o.groups, "Group buses").map(track) }),
      sets: arr(o.sets, "Sets").map(clipSet),
      grid: grid(o.grid),
      ...(o.master === undefined ? {} : { master: master(o.master, rate) }),
      ...(o.outFormat === undefined ? {} : { outFormat: oneOf(o.outFormat, ["mono", "stereo", "binaural"] as const, "The format") }),
      ...(o.panPlus === undefined ? {} : { panPlus: panPlusMix(o.panPlus) }),
      ...(o.chords === undefined ? {} : { chords: arr(o.chords, "The chord lane").map(chordBlock) }),
      ...(o.melodies === undefined ? {} : { melodies: arr(o.melodies, "Melody lanes").map(melodyLane) }),
      ho: arr(o.ho, "Switched-off steps").map((x) => str(x, "A switched-off step")),
      version: int(o.version, "The version counter"),
      nextId: int(o.nextId, "The next id"),
    };
    // A channel feeds a group bus that is there.
    for (const t of project.tracks) if (t.out !== undefined && !(project.groups ?? []).some((g) => g.id === t.out)) throw new Bad(`${t.name} feeds a group bus that is not in the project.`);
    // A send lane belongs to a send that is there.
    for (const t of project.tracks) for (const l of t.lanes) if (l.target === "send" && !t.sends.some((x) => x.aux === l.aux)) throw new Bad("A send lane has no send to its aux.");
    return { ok: true, value: project, migrated };
  } catch (err) {
    if (err instanceof Bad) return { ok: false, reason: `The project file is damaged: ${err.message} Nothing was opened.` };
    throw err;
  }
}

export function projectFile(name: string, number: number, note: string, saved: number, project: Project): ProjectFile {
  return { kind: FILE_KIND, name, number, note, saved, project };
}

/** One module, checked as in a project file (presets read it). */
export function parseModule(v: unknown): Parsed<Module> {
  try {
    return { ok: true, value: module(v), migrated: [] };
  } catch (err) {
    if (err instanceof Bad) return { ok: false, reason: err.message };
    throw err;
  }
}

export function parseProjectFile(text: string): Parsed<ProjectFile> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The project file is not readable JSON. Nothing was opened." };
  }
  try {
    const o = obj(v, "The file");
    if (o.kind !== FILE_KIND) return { ok: false, reason: "That file is not a Michael Dawson project. Nothing was opened." };
    const p = parseProject(o.project);
    if (!p.ok) return p;
    return { ok: true, value: projectFile(str(o.name, "The project name"), int(o.number, "The version number"), str(o.note, "The note"), num(o.saved, "The save time"), p.value), migrated: p.migrated };
  } catch (err) {
    if (err instanceof Bad) return { ok: false, reason: `The project file is damaged: ${err.message} Nothing was opened.` };
    throw err;
  }
}

/** "Song A — v2.json", or "Song A — v2 (shorter intro).json" with a note. */
export function versionFileName(name: string, number: number, note: string): string {
  const clean = note.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return `${name} — v${number}${clean ? ` (${clean})` : ""}.json`;
}

/** The version number in a file name made by versionFileName, or null. */
export function versionOf(name: string, file: string): number | null {
  if (!file.startsWith(`${name} — v`) || !file.endsWith(".json")) return null;
  const m = /^(\d+)(?: \(.*\))?\.json$/.exec(file.slice(name.length + 4));
  return m ? Number(m[1]) : null;
}

/** A project name that can be a folder name. */
export function checkProjectName(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the project a name.";
  if (n.startsWith(".")) return "A project name cannot start with a dot.";
  if (/[\\/:*?"<>|]/.test(n)) return 'A project name cannot hold \\ / : * ? " < > |.';
  if (n.length > 80) return "Keep the name under 80 characters.";
  return null;
}

/** The history file (.history.json): every step with the project before it, so undo survives
 *  closing the project (p. 11). */
export interface HistoryFile {
  readonly kind: "michael-dawson-history";
  /** The project the history leads to; the history is used only with this exact project. */
  readonly present: Project;
  readonly count: number;
  readonly done: readonly Entry[];
  readonly undone: readonly { readonly entry: Entry; readonly after: Project }[];
}

export function parseHistory(text: string, present: Project): Parsed<History> {
  try {
    const o = obj(JSON.parse(text), "The history");
    if (o.kind !== "michael-dawson-history") throw new Bad("It is not a history file.");
    const migrated = new Set<number>();
    const proj = (v: unknown) => {
      const p = parseProject(v);
      if (!p.ok) throw new Bad(p.reason);
      for (const m of p.migrated) migrated.add(m);
      return p.value;
    };
    const entry = (v: unknown): Entry => {
      const e = obj(v, "A step");
      const label = str(e.label, "A step's label");
      return { id: str(e.id, "A step id"), label, category: oneOf(e.category, ["Edits", "Timing", "Takes", "Fades & level", "Crossfades", "Groups"] as const, "A step's category"), time: num(e.time, "A step's time"), before: proj(e.before), listed: bool(e.listed, "A step's listing"), channels: arr(e.channels, "A step's channels").map((c) => str(c, "A channel id")) };
    };
    if (JSON.stringify(proj(o.present)) !== JSON.stringify(present)) return { ok: false, reason: "The saved history belongs to another state of the project, so the project opened without it." };
    const done = arr(o.done, "Steps").map(entry);
    const undone = arr(o.undone, "Undone steps").map((u) => {
      const x = obj(u, "An undone step");
      return { entry: entry(x.entry), after: proj(x.after) };
    });
    return { ok: true, value: History.restore(present, { count: int(o.count, "The step count"), done, undone }), migrated: [...migrated] };
  } catch (err) {
    if (err instanceof SyntaxError) return { ok: false, reason: "The history file is not readable JSON; the project opened without its history." };
    if (err instanceof Bad) return { ok: false, reason: `The history file is damaged (${err.message}); the project opened without its history.` };
    throw err;
  }
}

export function historyFile(h: History): HistoryFile {
  return { kind: "michael-dawson-history", present: h.project, ...h.state() };
}
