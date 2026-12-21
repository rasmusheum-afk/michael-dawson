// The master strip (build prompt, The Desk; draft pp. 12–13, 72–78): the final sum, its own module
// list in a fixed order (Master EQ, Master Compressor, Maximizer, Metering; provisional, build
// prompt §16), then the fader. Its modules render (rendered path) and never alter a channel.
import { checkBand, COMP_LOOM_DEFAULTS, dbToGain, type CompLoomSettings } from "./desk.ts";
import { formatOf } from "./panplus.ts";
import { bump, done, refuse, takeId, type Edit, type OutFormat, type Master, type MasterEqBand, type MasterEqLinear, type MasterEqModule, type MasterModule, type MaximizerModule, type MaxLoudness, type MaxTiming, type MetricsModule, type Project } from "./model.ts";

export const MASTER_ID = "master";
export const MASTER_DEFAULT: Master = { gain: 1, modules: [] };
export const masterOf = (p: Project): Master => p.master ?? MASTER_DEFAULT;

/** The order modules take on the master, whatever order they were added in. */
export const MASTER_ORDER: readonly MasterModule["kind"][] = ["meq", "comp", "maximizer", "metrics"];
export const MASTER_NAMES: Readonly<Record<MasterModule["kind"], string>> = { meq: "Master EQ", comp: "Master Compressor", maximizer: "Maximizer", metrics: "Master Metrics" };

/** The Master EQ's bands (pp. 73–75): at most eight, ±18 dB, Q 0.1 to 18, no slope (the
 *  channel EQ's wider limits are the Graph EQ artifact's). */
export const MEQ_MAX_BANDS = 8;
export const MEQ_MAX_DB = 18;
export const MEQ_Q: readonly [number, number] = [0.1, 18];
/** A dynamic band's threshold and range (p. 75). */
export const MEQ_THRESHOLD: readonly [number, number] = [-90, 0];
export const MEQ_RANGE_DB = 18;

/** The Master EQ after the owner's Master EQ artifact: its defaults (Left/Right, all of the curve,
 *  Match loudness on, Output 0 dB) and its ranges (its knobs: Frequency 20 Hz to 20 kHz, Q 0.2 to
 *  18, Threshold −100 to 0 dB, Range ±18 dB; Amount 0 to 200 %; Output ±12 dB). */
export const MEQ_LINEAR_DEFAULT: MasterEqLinear = { proc: "lr", amount: 1, match: true, outDb: 0 };
export const MEQ_HZ: readonly [number, number] = [20, 20_000];
export const MEQ_LINEAR_Q: readonly [number, number] = [0.2, 18];
export const MEQ_LINEAR_THRESHOLD: readonly [number, number] = [-100, 0];
export const MEQ_AMOUNT: readonly [number, number] = [0, 2];
export const MEQ_OUT_DB = 12;

/** Why the artifact's settings cannot be kept, or null. */
export function checkMeqLinear(l: MasterEqLinear): string | null {
  if (l.proc !== "lr" && l.proc !== "ms") return "The Master EQ processes Left/Right or Mid/Side.";
  if (!(l.amount >= MEQ_AMOUNT[0] && l.amount <= MEQ_AMOUNT[1])) return "Amount goes from 0 to 200%.";
  if (typeof l.match !== "boolean") return "Match loudness is on or off.";
  if (!(Math.abs(l.outDb) <= MEQ_OUT_DB)) return `Output goes from −${MEQ_OUT_DB} to +${MEQ_OUT_DB} dB.`;
  return null;
}

/** Why a band of the Master EQ after the artifact cannot be kept, or null. */
function checkLinearBand(b: MasterEqBand, rate: number): string | null {
  const top = Math.min(MEQ_HZ[1], rate / 2);
  if (!(b.freq >= MEQ_HZ[0] && b.freq <= top)) return `A band's frequency goes from ${MEQ_HZ[0]} Hz to ${top / 1000} kHz.`;
  if (!(Math.abs(b.gainDb) <= MEQ_MAX_DB)) return `A band's gain goes from −${MEQ_MAX_DB} to +${MEQ_MAX_DB} dB.`;
  if (!(b.q >= MEQ_LINEAR_Q[0] && b.q <= MEQ_LINEAR_Q[1])) return `A band's width (Q) goes from ${MEQ_LINEAR_Q[0]} to ${MEQ_LINEAR_Q[1]}.`;
  const d = b.dynamic;
  if (d) {
    if ((["ratio", "kneeDb", "attackMs", "releaseMs", "detect", "listenHz"] as const).some((k) => d[k] !== undefined)) return "A Master EQ band moves by its threshold and range only.";
    if (b.kind === "lowpass" || b.kind === "highpass") return "A cut has no gain to move, so it stays static.";
    if (!(d.thresholdDb >= MEQ_LINEAR_THRESHOLD[0] && d.thresholdDb <= MEQ_LINEAR_THRESHOLD[1])) return `A threshold goes from −${-MEQ_LINEAR_THRESHOLD[0]} to ${MEQ_LINEAR_THRESHOLD[1]} dB.`;
    if (!(Math.abs(d.rangeDb) <= MEQ_RANGE_DB)) return `A range goes from −${MEQ_RANGE_DB} to +${MEQ_RANGE_DB} dB.`;
  }
  if (b.place !== undefined) return "A Master EQ band acts on Both, Mid or Side.";
  const bad = checkBand(b);
  if (bad) return bad;
  if (!["both", "mid", "side"].includes(b.acts)) return "A band acts on Both, Mid or Side.";
  return null;
}

/** Why a Master EQ band set cannot be kept, or null: version one's limits, or with `linear` the
 *  artifact's (a cut's slope allowed). */
export function checkMasterEq(bands: readonly MasterEqBand[], rate: number, linear = false): string | null {
  if (bands.length > MEQ_MAX_BANDS) return `The Master EQ holds at most ${MEQ_MAX_BANDS} bands.`;
  if (linear) {
    for (const b of bands) {
      const why = checkLinearBand(b, rate);
      if (why) return why;
    }
    return null;
  }
  for (const b of bands) {
    // The Master EQ's own limits first, narrower than a channel EQ's, so a refusal names them.
    if (!(Math.abs(b.gainDb) <= MEQ_MAX_DB)) return `A band's gain goes from −${MEQ_MAX_DB} to +${MEQ_MAX_DB} dB.`;
    if (!(b.q >= MEQ_Q[0] && b.q <= MEQ_Q[1])) return `A band's width (Q) goes from ${MEQ_Q[0]} to ${MEQ_Q[1]}.`;
    if (b.slope !== undefined) return "A Master EQ band has no slope: its cuts are 12 dB per octave.";
    const d = b.dynamic;
    if (d) {
      if ((["ratio", "kneeDb", "attackMs", "releaseMs", "detect", "listenHz"] as const).some((k) => d[k] !== undefined)) return "A Master EQ band moves by its threshold and range only.";
      if (b.kind === "lowpass" || b.kind === "highpass") return "A cut has no gain to move, so it stays static.";
      if (!(d.thresholdDb >= MEQ_THRESHOLD[0] && d.thresholdDb <= MEQ_THRESHOLD[1])) return `A threshold goes from ${MEQ_THRESHOLD[0]} to ${MEQ_THRESHOLD[1]} dB.`;
      if (!(Math.abs(d.rangeDb) <= MEQ_RANGE_DB)) return `A range goes from −${MEQ_RANGE_DB} to +${MEQ_RANGE_DB} dB.`;
    }
    const bad = checkBand(b);
    if (bad) return bad;
    if (b.freq > 0.45 * rate) return `At ${rate / 1000} kHz a band goes up to ${Math.floor(0.45 * rate / 100) / 10} kHz.`;
    if (!["both", "mid", "side"].includes(b.acts)) return "A band acts on Both, Mid or Side.";
  }
  return null;
}

/** Replace the Master EQ's bands (add, move, delete, or change one). */
export function setMasterEqBands(p: Project, id: string, bands: readonly MasterEqBand[]): Edit {
  return setMasterEq(p, id, { bands });
}

/** Change the Master EQ's bands and the artifact's settings beside them, in one step. */
export function setMasterEq(p: Project, id: string, patch: { readonly bands?: readonly MasterEqBand[]; readonly linear?: Partial<MasterEqLinear> }): Edit {
  const cur = masterModulesFor(p).find((x): x is MasterEqModule => x.id === id && x.kind === "meq");
  if (!cur) return refuse("That Master EQ is no longer on the master.");
  if (patch.linear && !cur.linear) return refuse("This Master EQ is from before the Master EQ artifact: switch it to the linear-phase EQ first.");
  const linear = cur.linear && patch.linear ? { ...cur.linear, ...patch.linear } : cur.linear;
  const bands = patch.bands ?? cur.bands;
  const why = (linear ? checkMeqLinear(linear) : null) ?? checkMasterEq(bands, p.rate, !!linear);
  if (why) return refuse(why);
  return done(putMasterModule(p, { ...cur, bands, ...(linear ? { linear } : {}) }));
}

/** Bring a Master EQ from before the artifact over to it: the artifact's defaults, and each band
 *  inside the artifact's ranges. Its sound changes (zero-phase, the artifact's dynamics). */
export function useLinearMasterEq(p: Project, id: string): Edit {
  const cur = masterModulesFor(p).find((x): x is MasterEqModule => x.id === id && x.kind === "meq");
  if (!cur) return refuse("That Master EQ is no longer on the master.");
  if (cur.linear) return refuse("This Master EQ is already the linear-phase EQ.");
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const bands = cur.bands.map((b): MasterEqBand => ({
    ...b,
    freq: clamp(b.freq, MEQ_HZ[0], Math.min(MEQ_HZ[1], p.rate / 2)),
    q: clamp(b.q, MEQ_LINEAR_Q[0], MEQ_LINEAR_Q[1]),
    dynamic: b.dynamic ? { dir: b.dynamic.dir, thresholdDb: clamp(b.dynamic.thresholdDb, MEQ_LINEAR_THRESHOLD[0], MEQ_LINEAR_THRESHOLD[1]), rangeDb: b.dynamic.rangeDb } : null,
  }));
  const why = checkMasterEq(bands, p.rate, true);
  if (why) return refuse(why);
  return done(putMasterModule(p, { ...cur, bands, linear: MEQ_LINEAR_DEFAULT }));
}

/** The artifact's presets, by name: Flat, its "Fix the demo mix" (here "Fix the mix": a low cut,
 *  a cut in the mud, a dynamic dip where harshness sits and a little air) and "Wider and airier
 *  (Mid/Side)". */
export type MeqPresetName = "flat" | "fix" | "wide";
export const MEQ_PRESETS: readonly (readonly [MeqPresetName, string])[] = [["flat", "Flat"], ["fix", "Fix the mix"], ["wide", "Wider and airier (Mid/Side)"]];

/** A preset's bands and settings. `thr` is the dynamic band's threshold: the artifact sets it
 *  from the mix (the 55th percentile of the band's level), so the caller measures it. */
export function meqPreset(k: MeqPresetName, thr: number): { readonly bands: readonly MasterEqBand[]; readonly linear: Partial<MasterEqLinear> } {
  const node = (kind: MasterEqBand["kind"], freq: number, gainDb: number, o: Partial<MasterEqBand> = {}): MasterEqBand => ({
    kind, freq, gainDb, q: kind === "peaking" ? 1 : 0.71, on: true, acts: "both", dynamic: null,
    ...(kind === "lowpass" || kind === "highpass" ? { slope: 24 as const } : {}),
    ...o,
  });
  if (k === "fix") return { linear: { proc: "lr", amount: 1 }, bands: [node("highpass", 35, 0), node("peaking", 250, -3.5, { q: 1.1 }), node("peaking", 3300, 0, { q: 2.2, dynamic: { dir: "louder", thresholdDb: Math.round(Math.min(0, Math.max(-100, thr))), rangeDb: -7 } }), node("highshelf", 11000, 1.5, { q: 0.71 })] };
  if (k === "wide") return { linear: { proc: "ms", amount: 1 }, bands: [node("highpass", 120, 0, { slope: 12, acts: "side" }), node("peaking", 300, -2, { acts: "side" }), node("highshelf", 8000, 3, { q: 0.71, acts: "side" }), node("peaking", 2800, 1.5, { acts: "mid" })] };
  return { linear: { proc: "lr", amount: 1 }, bands: [] };
}

/** Master Metrics' vocal feed (p. 77: "a sidechain from the vocal bus or a stem tag from the
 *  DAW"): a channel or a group bus, read as solo plays it; null reads the estimate from the mid
 *  channel in the vocal range. Metrics never changes a sample, so this re-renders nothing. */
export function setMetricsVocal(p: Project, id: string, vocal: string | null): Edit {
  const cur = masterModulesFor(p).find((x): x is MasterModule & MetricsModule => x.id === id && x.kind === "metrics");
  if (!cur) return refuse("That Master Metrics is no longer on the master.");
  if (vocal !== null && !p.tracks.some((t) => t.id === vocal) && !(p.groups ?? []).some((g) => g.id === vocal)) return refuse("That strip is no longer in the project, so it cannot feed Master Metrics.");
  if ((cur.vocal ?? null) === vocal) return refuse(vocal === null ? "Master Metrics already reads the estimate." : "Master Metrics already reads that strip.");
  const { vocal: _v, ...own } = cur;
  void _v;
  return done(putMasterModule(p, vocal === null ? own : { ...own, vocal }));
}

/** The strip Master Metrics reads as its vocal feed, or null for the estimate (none set, or a strip
 *  no longer in the project). */
export function metricsVocalOf(p: Project, m: MetricsModule): string | null {
  const v = m.vocal;
  return v !== undefined && (p.tracks.some((t) => t.id === v) || (p.groups ?? []).some((g) => g.id === v)) ? v : null;
}

/** Switch a Master EQ or Maximizer in or out (the Master Compressor goes through the channel route). */
export function setMasterBypass(p: Project, id: string, bypass: boolean): Edit {
  const cur = masterModulesFor(p).find((x) => x.id === id);
  if (!cur) return refuse("That module is no longer on the master.");
  return done(putMasterModule(p, { ...cur, bypass }));
}

/** The Maximizer's defaults (p. 76): every stage neutral, so only the −1.0 dBTP ceiling is on. */
export const MAXIMIZER_DEFAULTS: Omit<MaximizerModule, "id"> = {
  kind: "maximizer", bypass: false,
  liftOn: true, liftDb: 0, liftAtDb: -40, floorDb: -60,
  squeezeOn: true, squeezeDb: 0, squeezeAtDb: -18, ratio: 2,
  limitOn: true, pushDb: 0, ceilingDb: -1, softness: 0.5, lookaheadMs: 1.5, timing: "natural",
};

/** Ranges for each number the Maximizer keeps, with its plain name (refusals name them). */
export const MAXIMIZER_RANGES = {
  liftDb: [0, 12, "Lift"], liftAtDb: [-60, -10, "Lift's point"], floorDb: [-90, -30, "The floor"],
  squeezeDb: [0, 12, "Squeeze"], squeezeAtDb: [-40, 0, "Squeeze's point"], ratio: [1, 10, "The ratio"],
  pushDb: [0, 24, "Push"], ceilingDb: [-12, 0, "The ceiling"], softness: [0, 1, "Softness"], lookaheadMs: [0.5, 10, "Lookahead"],
} as const satisfies Record<string, readonly [number, number, string]>;

export function checkMaximizer(m: MaximizerModule): string | null {
  for (const [k, [lo, hi, name]] of Object.entries(MAXIMIZER_RANGES)) {
    const v = m[k as keyof typeof MAXIMIZER_RANGES];
    if (!Number.isFinite(v) || v < lo || v > hi) return `${name} must be from ${lo} to ${hi}.`;
  }
  if (m.floorDb >= m.liftAtDb) return "The floor must be below Lift's point.";
  return null;
}

const withMaster = (p: Project, m: Master): Project => bump({ ...p, master: m });

export function setMasterGainDb(p: Project, db: number): Edit {
  if (!Number.isFinite(db) || db > 12) return refuse("The master fader goes up to +12 dB.");
  if (db > 0 && activeMaster(p).some((m) => m.kind === "maximizer")) return refuse("With the Maximizer on, the master fader stops at 0 dB, so the ceiling holds. Use Push to make it louder.");
  return done(withMaster(p, { ...masterOf(p), gain: dbToGain(db) }));
}

/** A new Master Compressor's settings (owner's list for version 8: "default settings subtle for
 *  mastering"): glue, not squash. A gentle 1.5 : 1 over a wide 10 LU knee from −18 LUFS momentary,
 *  slow enough (30 ms in, 300 ms out) to leave the drums' attacks alone, and no gate. */
export const MASTER_COMP_DEFAULTS: CompLoomSettings = {
  ...COMP_LOOM_DEFAULTS,
  threshold: -18, ratio: 1.5, knee: 10, attackMs: 30, releaseMs: 300,
  gate: { ...COMP_LOOM_DEFAULTS.gate, threshold: -80, range: 0 },
};

/** Add a master module in its place in the master order; one of each. */
export function addMasterModule(p: Project, kind: MasterModule["kind"]): Edit {
  const m = masterOf(p);
  if (m.modules.some((x) => x.kind === kind)) return refuse(`The master already has a ${MASTER_NAMES[kind]}.`);
  const [id, q] = takeId(p, "m");
  const meq: MasterEqModule = { id, kind: "meq", bypass: false, bands: [], linear: MEQ_LINEAR_DEFAULT };
  // A new Maximizer is the Maximizer artifact's, from its starting settings (its newSet); version
  // one's numbers stay beside them, unused, as in a Maximizer switched over.
  const mod: MasterModule = kind === "maximizer" ? { ...MAXIMIZER_DEFAULTS, id, loudness: MAX_LOUDNESS_DEFAULT } : kind === "meq" ? meq : kind === "metrics" ? { id, kind: "metrics", bypass: false } : ({ id, kind: "comp", bypass: false, design: "loom", ...MASTER_COMP_DEFAULTS } as MasterModule);
  const modules = [...m.modules, mod].sort((a, b) => MASTER_ORDER.indexOf(a.kind) - MASTER_ORDER.indexOf(b.kind));
  return done(withMaster(q, { ...m, modules }), id);
}

export function removeMasterModule(p: Project, id: string): Edit {
  const m = masterOf(p);
  if (!m.modules.some((x) => x.id === id)) return refuse("That module is no longer on the master.");
  return done(withMaster(p, { ...m, modules: m.modules.filter((x) => x.id !== id) }));
}

export function setMaximizer(p: Project, id: string, patch: Partial<Omit<MaximizerModule, "id" | "kind" | "loudness">>): Edit {
  const cur = masterModulesFor(p).find((x): x is MaximizerModule => x.id === id && x.kind === "maximizer");
  if (!cur) return refuse("That Maximizer is no longer on the master.");
  if (cur.loudness) return refuse("This Maximizer is the Maximizer artifact's: its settings are Feel, Lift, Squeeze and the limiter.");
  const next: MaximizerModule = { ...cur, ...patch };
  const why = checkMaximizer(next);
  if (why) return refuse(why);
  return done(putMasterModule(p, next));
}

/** The Maximizer after the owner's Maximizer artifact: its starting settings (its `newSet`:
 *  Natural; Lift by half under −26 LUFS, down to a −42 LUFS floor; Squeeze by half over −20 LUFS;
 *  the limiter reaching −14 LUFS under a −1 dBTP ceiling, 40 % soft, with a +6 dB push kept for
 *  Push). */
export const MAX_LOUDNESS_DEFAULT: MaxLoudness = {
  feel: "natural",
  lift: { on: true, amt: 0.5, thr: -26, floor: -42 },
  squeeze: { on: true, amt: 0.5, thr: -20 },
  limit: { on: true, mode: "target", push: 6, target: -14, ceil: -1, soft: 0.4 },
};

/** The artifact's ranges (its LIMITS): Lift's threshold, the floor and Squeeze's threshold in
 *  LUFS, Push in dB, the target in LUFS and the ceiling in dBTP. Amounts and softness go from 0
 *  to 1. */
export const MAX_LIMITS = {
  liftThr: [-60, -14], floor: [-72, -26], sqThr: [-40, -4], push: [-12, 24], target: [-30, -4], ceil: [-6, -0.1],
} as const satisfies Record<string, readonly [number, number]>;

/** The stage an edit comes from, as the artifact's fixSet takes it: an edit to Squeeze stops its
 *  threshold 6 dB over Lift's; any other stops Lift's threshold 6 dB under Squeeze's. */
export type MaxStage = "lift" | "squeeze" | "limit";

/** A change to some of the artifact's settings. */
export interface MaxLoudnessPatch {
  readonly feel?: MaxTiming;
  readonly lift?: Partial<MaxLoudness["lift"]>;
  readonly squeeze?: Partial<MaxLoudness["squeeze"]>;
  readonly limit?: Partial<MaxLoudness["limit"]>;
}

/** The artifact's own clamp. */
const clampTo = (v: number, [a, b]: readonly [number, number]) => (v < a ? a : v > b ? b : v);

/** The artifact's fixSet: thresholds and the floor in whole LUFS and inside their ranges, Squeeze's
 *  threshold at least 6 dB over Lift's and the floor at least 12 dB under it (the stage that moved
 *  stops; a Lift threshold that moves down takes the floor with it), the ceiling in tenths, and
 *  every other number inside its range. */
export function fixLoudness(s: MaxLoudness, who: MaxStage): MaxLoudness {
  let lthr = clampTo(Math.round(s.lift.thr), MAX_LIMITS.liftThr);
  let qthr = clampTo(Math.round(s.squeeze.thr), MAX_LIMITS.sqThr);
  let floor = clampTo(Math.round(s.lift.floor), MAX_LIMITS.floor);
  if (who === "squeeze") {
    qthr = Math.max(qthr, lthr + 6);
    if (qthr > MAX_LIMITS.sqThr[1]) {
      qthr = MAX_LIMITS.sqThr[1];
      lthr = qthr - 6;
    }
  } else {
    lthr = Math.min(lthr, qthr - 6);
    if (lthr < MAX_LIMITS.liftThr[0]) {
      lthr = MAX_LIMITS.liftThr[0];
      qthr = Math.max(qthr, lthr + 6);
    }
  }
  floor = Math.max(Math.min(floor, lthr - 12), MAX_LIMITS.floor[0]);
  const m = s.limit;
  return {
    feel: s.feel,
    lift: { on: s.lift.on, amt: clampTo(s.lift.amt, [0, 1]), thr: lthr, floor },
    squeeze: { on: s.squeeze.on, amt: clampTo(s.squeeze.amt, [0, 1]), thr: qthr },
    limit: { on: m.on, mode: m.mode, push: clampTo(m.push, MAX_LIMITS.push), target: clampTo(m.target, MAX_LIMITS.target), ceil: clampTo(Math.round(m.ceil * 10) / 10, MAX_LIMITS.ceil), soft: clampTo(m.soft, [0, 1]) },
  };
}

/** Why the artifact's settings are out of range, or null (whole numbers and order aside). */
function checkLoudnessRanges(s: MaxLoudness): string | null {
  const inside = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!(["tight", "natural", "slow"] as const).includes(s.feel)) return "Feel is Tight, Natural or Slow.";
  if (typeof s.lift.on !== "boolean" || typeof s.squeeze.on !== "boolean" || typeof s.limit.on !== "boolean") return "Lift, Squeeze and the limiter are each on or off.";
  if (s.limit.mode !== "push" && s.limit.mode !== "target") return "The limiter pushes by a gain or reaches a target.";
  if (!inside(s.lift.amt, [0, 1])) return "Lift's amount goes from 0 to 100%.";
  if (!inside(s.lift.thr, MAX_LIMITS.liftThr)) return "Lift's threshold goes from −60 to −14 LUFS.";
  if (!inside(s.lift.floor, MAX_LIMITS.floor)) return "The floor goes from −72 to −26 LUFS.";
  if (!inside(s.squeeze.amt, [0, 1])) return "Squeeze's amount goes from 0 to 100%.";
  if (!inside(s.squeeze.thr, MAX_LIMITS.sqThr)) return "Squeeze's threshold goes from −40 to −4 LUFS.";
  if (!inside(s.limit.push, MAX_LIMITS.push)) return "Push goes from −12 to +24 dB.";
  if (!inside(s.limit.target, MAX_LIMITS.target)) return "The target goes from −30 to −4 LUFS.";
  if (!inside(s.limit.ceil, MAX_LIMITS.ceil)) return "The ceiling goes from −6 to −0.1 dBTP.";
  if (!inside(s.limit.soft, [0, 1])) return "Softness goes from 0 to 100%.";
  return null;
}

/** Why the artifact's settings cannot be kept, or null: their ranges, whole LUFS for the
 *  thresholds and the floor, tenths for the ceiling, and the order the artifact keeps. */
export function checkLoudness(s: MaxLoudness): string | null {
  const why = checkLoudnessRanges(s);
  if (why) return why;
  if (![s.lift.thr, s.lift.floor, s.squeeze.thr].every(Number.isInteger)) return "The thresholds and the floor are whole numbers of LUFS.";
  if (Math.round(s.limit.ceil * 10) / 10 !== s.limit.ceil) return "The ceiling goes in tenths of a dB.";
  if (s.squeeze.thr < s.lift.thr + 6) return "Squeeze's threshold stays at least 6 dB over Lift's.";
  if (s.lift.floor > s.lift.thr - 12) return "The floor stays at least 12 dB under Lift's threshold.";
  return null;
}

/** Whether two sets of the artifact's settings are the same, field by field. */
export const sameMaxLoudness = (a: MaxLoudness, b: MaxLoudness) =>
  a.feel === b.feel &&
  (["on", "amt", "thr", "floor"] as const).every((k) => a.lift[k] === b.lift[k]) &&
  (["on", "amt", "thr"] as const).every((k) => a.squeeze[k] === b.squeeze[k]) &&
  (["on", "mode", "push", "target", "ceil", "soft"] as const).every((k) => a.limit[k] === b.limit[k]);

/** Change the artifact's settings, as its window does: a number outside its range is refused in
 *  words; the rest goes through the artifact's fixSet for the stage it came from. A change that
 *  fixSet takes back entirely is refused with the reason. One step. */
export function setMaximizerLoudness(p: Project, id: string, patch: MaxLoudnessPatch, who: MaxStage): Edit {
  const cur = masterModulesFor(p).find((x): x is MaximizerModule => x.id === id && x.kind === "maximizer");
  if (!cur) return refuse("That Maximizer is no longer on the master.");
  const was = cur.loudness;
  if (!was) return refuse("This Maximizer is from before the Maximizer artifact: switch it to the artifact's Maximizer first.");
  const merged: MaxLoudness = {
    feel: patch.feel ?? was.feel,
    lift: { ...was.lift, ...patch.lift },
    squeeze: { ...was.squeeze, ...patch.squeeze },
    limit: { ...was.limit, ...patch.limit },
  };
  const why = checkLoudnessRanges(merged);
  if (why) return refuse(why);
  const next = fixLoudness(merged, who);
  if (sameMaxLoudness(next, was)) {
    if (patch.squeeze?.thr !== undefined && Math.round(patch.squeeze.thr) !== next.squeeze.thr) return refuse("Squeeze's threshold stays at least 6 dB over Lift's.");
    if (patch.lift?.thr !== undefined && Math.round(patch.lift.thr) !== next.lift.thr) return refuse("Lift's threshold stays at least 6 dB under Squeeze's.");
    if (patch.lift?.floor !== undefined && Math.round(patch.lift.floor) !== next.lift.floor) return refuse("The floor stays at least 12 dB under Lift's threshold.");
    return refuse("The Maximizer already has that setting.");
  }
  return done(putMasterModule(p, { ...cur, loudness: next }));
}

/** The artifact's presets, by name, in its menu's order. */
export type MaxPresetName = "off" | "clean" | "glue" | "loud";
export const MAX_PRESETS: readonly (readonly [MaxPresetName, string])[] = [["off", "All stages off"], ["clean", "Clean"], ["glue", "Glue"], ["loud", "Loud"]];

/** A preset applied to the settings (the artifact's PRESETS and applyPresetTo): All stages off
 *  switches the three stages off and keeps the rest; Clean, Glue and Loud set every stage, their
 *  thresholds from where this mix sits, `q(p)` being its level (Natural) at the quantile p, the
 *  floor 3 dB under its quietest 3 %. Then the artifact's fixSet, as for an edit to Lift. */
export function maxPreset(k: MaxPresetName, cur: MaxLoudness, q: (p: number) => number): MaxLoudness {
  if (k === "off") return fixLoudness({ ...cur, lift: { ...cur.lift, on: false }, squeeze: { ...cur.squeeze, on: false }, limit: { ...cur.limit, on: false } }, "lift");
  const floor = Math.round(q(0.03)) - 3;
  const s: MaxLoudness =
    k === "clean"
      ? { feel: "natural", lift: { on: true, amt: 0.3, thr: Math.round(q(0.3)), floor }, squeeze: { on: true, amt: 0.25, thr: Math.round(q(0.8)) }, limit: { on: true, mode: "target", push: 6, target: -16, ceil: -1, soft: 0.6 } }
      : k === "glue"
        ? { feel: "natural", lift: { on: true, amt: 0.5, thr: Math.round(q(0.4)), floor }, squeeze: { on: true, amt: 0.5, thr: Math.round(q(0.7)) }, limit: { on: true, mode: "target", push: 8, target: -14, ceil: -1, soft: 0.5 } }
        : { feel: "tight", lift: { on: true, amt: 0.7, thr: Math.round(q(0.5)), floor }, squeeze: { on: true, amt: 0.7, thr: Math.round(q(0.62)) }, limit: { on: true, mode: "target", push: 12, target: -10, ceil: -1, soft: 0.3 } };
  return fixLoudness(s, "lift");
}

/** Bring a Maximizer from before the artifact over to it, with the artifact's starting settings.
 *  Its sound changes; one undo brings version one back. */
export function useLoudnessMaximizer(p: Project, id: string): Edit {
  const cur = masterModulesFor(p).find((x): x is MaximizerModule => x.id === id && x.kind === "maximizer");
  if (!cur) return refuse("That Maximizer is no longer on the master.");
  if (cur.loudness) return refuse("This Maximizer is already the artifact's Maximizer.");
  return done(putMasterModule(p, { ...cur, loudness: MAX_LOUDNESS_DEFAULT }));
}

/** The master modules as the given format (the active one by default) reads them: a module
 *  with Link off gives that format's own copy. */
export function masterModulesFor(p: Project, f: OutFormat = formatOf(p)): MasterModule[] {
  return masterOf(p).modules.map((m) => (m.formats ? m.formats[f] : m));
}

/** The master modules that change the sound in the active format: present and not bypassed. */
export function activeMaster(p: Project): MasterModule[] {
  return masterModulesFor(p).filter((m) => !m.bypass);
}

/** Put an edited module back: into the active format's copy when Link is off. */
export function putMasterModule(p: Project, next: MasterModule): Project {
  const m = masterOf(p);
  const f = formatOf(p);
  const { formats: _drop, ...own } = next;
  void _drop;
  return withMaster(p, { ...m, modules: m.modules.map((x) => (x.id !== next.id ? x : x.formats ? { ...x, formats: { ...x.formats, [f]: own as MasterModule } } : (own as MasterModule))) });
}

const FORMATS: readonly OutFormat[] = ["mono", "stereo", "binaural"];

/** Link on or off for one master module (pp. 72–76). Off copies its settings to each format, so
 *  each can change on its own; on keeps the active format's settings for all three. */
export function setMasterLink(p: Project, id: string, link: boolean): Edit {
  const m = masterOf(p);
  const cur = m.modules.find((x) => x.id === id);
  if (!cur) return refuse("That module is no longer on the master.");
  if (link === !cur.formats) return refuse(link ? "Link is already on." : "Link is already off.");
  const f = formatOf(p);
  const next: MasterModule = link ? cur.formats![f] : ({ ...cur, formats: Object.fromEntries(FORMATS.map((k) => [k, cur])) as Record<OutFormat, MasterModule> } as MasterModule);
  return done(withMaster(p, { ...m, modules: m.modules.map((x) => (x.id === id ? next : x)) }));
}
