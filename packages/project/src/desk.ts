// Edits on the Desk (docs/spec/rooms/desk.md; draft pp. 12–13, 40, 42–50). Each is a pure
// function from a project to an Edit, so every change is one named undo step and a refusal says
// why and changes nothing. Ranges the draft leaves open are logged in docs/spec/gaps.md.
import { addTrack } from "./edits.ts";
import { balGains, isStereoChannel, movePosition } from "./panlink.ts";
import { CHANNEL_RENDERED, CLIP_EFFECTS, CLIP_TOOLS, effectSlot, hostOf, withHostModules, withHostOriginal } from "./effects.ts";
import { bump, done, refuse, replaceTrack, takeId, type BandKind, type CompCurve, type CompGate, type CompLoomModule, type ShaperModule, type ShaperPoint, type CompModule, type CompMeasure, type CurveNode, type Edit, type Send, type BandDynamic, type EqBand, type EqModule, type MasterModule, type Module, type NoiseArea, type NoiseModule, type PitchModule, type BloomModule, type Project, type ReverbModule, type ReverbQuad, type ReverbSpace, type RiderModule, type SatModule, type ChorusModule, type SpectralModule, type DelayModule, type TapeModule, type DitherModule, type Track } from "./model.ts";
import { LEVELER_DEFAULTS, LEVELER_NEW, LEVELER_RANGE_DB, RIDER_BALANCE_DB, RIDER_DEFAULTS, RIDER_DROP_MS, RIDER_TAIL_LIFT_DB } from "./rider.ts";
import { FIT_NEW } from "./fitted.ts";
import { BLOOM_LOOM_DEFAULTS, checkBloomLoom } from "./bloom.ts";
import { chorusQuadFor } from "./chorus.ts";
import { QUAD_REVERB_DEFAULTS } from "./reverb.ts";

/** The fader runs from off (−∞, shown at −80) to +6 dB (the Desk demo's taper). */
export const FADER_MIN_DB = -80;
export const FADER_MAX_DB = 6;
/** Utility's gain range is not in the draft (p. 40); ±24 dB is the smallest useful trim. */
export const UTILITY_MIN_DB = -24;
export const UTILITY_MAX_DB = 24;
/** The compressor graph's input range in LUFS; the end anchors sit at its edges (p. 49). */
export const CURVE_MIN = -60;
export const CURVE_MAX = 0;
/** The EQ axis starts at 10 Hz (p. 42); ±18 dB is its default range. */
export const EQ_MIN_HZ = 10;
export const EQ_MAX_HZ = 22_000;
/** A point's gain, ±24 dB (the Graph EQ artifact's Gain slider; owner's notes, 2026-12-10). */
export const EQ_MAX_DB = 24;
/** A channel EQ's points: 24 (the Graph EQ artifact sets no limit; owner's notes, 2026-12-10).
 *  The Master EQ keeps its eight bands (`MEQ_MAX_BANDS`). */
export const EQ_MAX_BANDS = 24;
export const CURVE_MAX_NODES = 8;

/** Below this a new EQ point is a low shelf, above `SHELF_HIGH_HZ` a high shelf, between them a
 *  bell (owner's notes, 2026-12-10). */
export const SHELF_LOW_HZ = 100;
export const SHELF_HIGH_HZ = 5_000;

/** The shape a new EQ point takes where it is put: a low shelf below 100 Hz, a high shelf above
 *  5 kHz, a bell between (owner's notes, 2026-12-10). A point is only shaped as it is added. */
export function newBandKind(freq: number): "lowshelf" | "highshelf" | "peaking" {
  return freq < SHELF_LOW_HZ ? "lowshelf" : freq > SHELF_HIGH_HZ ? "highshelf" : "peaking";
}

/** The width a new point starts at: Q 1 for a bell, 0.71 (no overshoot) for a shelf, as the
 *  Master EQ's shelves always started. */
export function newBandQ(kind: BandKind): number {
  return kind === "peaking" ? 1 : 0.71;
}

/** The drawn default order of added modules (the Desk demo's ORDER). */
const DEFAULT_ORDER: readonly Module["kind"][] = ["chorus", "delay", "bloom", "eq", "comp", "rider", "sat", "shaper", "reverb"];

export const MODULE_NAMES: Readonly<Record<Module["kind"], string>> = { eq: "EQ", comp: "Compressor", reverb: "Reverb", noise: "Noise editor", rider: "Smart-rider", pitch: "Pitch", bloom: "Bloom", sat: "Saturation", chorus: "Chorus", spectral: "Spectral Attenuator", delay: "Delay", tape: "Tape start/stop", polarity: "Polarity", reverse: "Reverse", dither: "Dither", shaper: "Volume shaper", gaincurve: "Clip gain" };

/** What the + slot offers (owner's list, 2026-12-19: "Make EQ, compression and saturation
 *  available on both strips, groups and auxiliaries"): EQ, Compressor and Saturation everywhere,
 *  Smart-rider on channels, Reverb on auxes. On an aux the Reverb renders first and the live
 *  modules follow it. Saturation's oversampling lateness on a group or an aux is not made up
 *  (a few samples at Eco; docs/spec/gaps.md, "Group buses"). */
export function modulesFor(aux: boolean, group = false): readonly Module["kind"][] {
  // Owner's list for version 8: EQ, Compression, Smart-ride, Saturation, Chorus and Delay on
  // channel strips; those plus Reverb and Bloom on group buses and auxes. Groups' rendered
  // modules and Smart-rider on a bus are not built yet (docs/spec/gaps.md, Revision 8).
  if (group) return ["eq", "comp", "sat"];
  return aux ? ["reverb", "eq", "comp", "sat", "chorus", "delay", "bloom"] : ["eq", "comp", "rider", "sat", "chorus", "delay", "shaper"];
}

/** An aux's drawn order: its rendered Reverb first, then the live modules that hear it. */
const AUX_ORDER: readonly Module["kind"][] = ["reverb", "chorus", "delay", "bloom", "eq", "comp", "rider", "sat"];

/** Modules that run on the rendered path (docs/decisions.md): the rest are live. */
export function isRendered(m: Module): boolean {
  // The owner's Smart-Rider (format 43) applies its gains in the chain; its analysis is made ahead.
  if (m.kind === "rider") return !m.smart && !m.fit;
  return m.kind === "reverb" || m.kind === "noise" || m.kind === "pitch" || m.kind === "bloom" || m.kind === "chorus" || m.kind === "spectral" || m.kind === "delay" || m.kind === "tape" || m.kind === "polarity" || m.kind === "reverse" || m.kind === "dither" || m.kind === "gaincurve";
}

export function dbToGain(db: number): number {
  return db <= FADER_MIN_DB ? 0 : 10 ** (db / 20);
}

export function gainToDb(g: number): number {
  return g <= 0 ? FADER_MIN_DB : Math.max(FADER_MIN_DB, 20 * Math.log10(g));
}

/** Find a strip among the channels, the auxes or the group buses. */
export function findStrip(p: Project, id: string): { strip: Track; aux: boolean; group?: boolean } | null {
  const t = p.tracks.find((x) => x.id === id);
  if (t) return { strip: t, aux: false };
  const a = p.auxes.find((x) => x.id === id);
  if (a) return { strip: a, aux: true };
  const g = groupsOf(p).find((x) => x.id === id);
  return g ? { strip: g, aux: false, group: true } : null;
}

/** The group buses, in Desk order. */
export function groupsOf(p: Project): readonly Track[] {
  return p.groups ?? [];
}

/** Every strip that has a chain and a fader: channels, auxes and group buses. */
export function allStrips(p: Project): readonly Track[] {
  return [...p.tracks, ...p.auxes, ...groupsOf(p)];
}

function replaceStrip(p: Project, next: Track): Project {
  const ti = p.tracks.findIndex((t) => t.id === next.id);
  if (ti >= 0) return replaceTrack(p, ti, next);
  if (groupsOf(p).some((g) => g.id === next.id)) return { ...p, groups: groupsOf(p).map((g) => (g.id === next.id ? next : g)) };
  return { ...p, auxes: p.auxes.map((a) => (a.id === next.id ? next : a)) };
}

function withTrack(p: Project, trackId: string, change: (t: Track, aux: boolean) => Track | string): Edit {
  const found = findStrip(p, trackId);
  if (!found) return refuse("That strip is no longer in the project.");
  const next = change(found.strip, found.aux);
  if (typeof next === "string") return refuse(next);
  if (next === found.strip) return refuse("Nothing changed.");
  return done(bump(replaceStrip(p, next)));
}

/** Change the effects of a clip or set (build prompt §13): the same module edits as a strip. */
/** The master's modules that share a channel module's recipe (the Master Compressor is the
 *  Compressor on the master, p. 72), edited through the same functions as a strip's. */
const MASTER_HOST = "master";
const MASTER_RANK: Readonly<Record<string, number>> = { meq: 0, comp: 1, maximizer: 2, metrics: 3 };

function withMasterHost(p: Project, change: (modules: readonly Module[]) => readonly Module[] | string): Edit {
  // The Compressor's edits see each module as the active format reads it, and an edit to a
  // module with Link off goes into that format's copy only.
  const m = p.master ?? { gain: 1, modules: [] };
  const f = p.outFormat ?? "stereo";
  const raw = m.modules.filter((x) => x.kind === "comp");
  const shared = raw.map((x) => (x.formats ? x.formats[f] : x)) as Extract<MasterModule, Module>[];
  const next = change(shared);
  if (typeof next === "string") return refuse(next);
  if (next === shared) return refuse("Nothing changed.");
  const back = (next as MasterModule[]).map((x) => {
    const was = raw.find((r) => r.id === x.id);
    return was?.formats ? ({ ...was, formats: { ...was.formats, [f]: x } } as MasterModule) : x;
  });
  const own = m.modules.filter((x) => x.kind !== "comp");
  const modules = [...back, ...own].sort((a, b) => MASTER_RANK[a.kind]! - MASTER_RANK[b.kind]!);
  return done(bump({ ...p, master: { ...m, modules } }));
}

function withHost(p: Project, hostId: string, change: (modules: readonly Module[]) => readonly Module[] | string): Edit {
  if (hostId === MASTER_HOST) return withMasterHost(p, change);
  const h = hostOf(p, hostId);
  if (!h) return refuse("That strip, clip or set is no longer in the project.");
  const next = change(h.modules);
  if (typeof next === "string") return refuse(next);
  if (next === h.modules) return refuse("Nothing changed.");
  // With its last effect gone a host has no processed take, so the original is simply what plays.
  const q = withHostModules(p, hostId, next);
  return done(bump(next.length === 0 && h.original ? withHostOriginal(q, hostId, false) : q));
}

export function withModule(p: Project, trackId: string, moduleId: string, change: (m: Module, t: Track) => Module | string): Edit {
  if (!findStrip(p, trackId)) {
    return withHost(p, trackId, (ms) => {
      const i = ms.findIndex((m) => m.id === moduleId);
      if (i < 0) return "That module is no longer there.";
      const next = change(ms[i]!, null as never);
      if (typeof next === "string") return next;
      if (next === ms[i]) return ms;
      const out = ms.slice();
      out[i] = next;
      return out;
    });
  }
  return withTrack(p, trackId, (t) => {
    const i = t.modules.findIndex((m) => m.id === moduleId);
    if (i < 0) return "That module is no longer on this strip.";
    const next = change(t.modules[i]!, t);
    if (typeof next === "string") return next;
    if (next === t.modules[i]) return t;
    const modules = t.modules.slice();
    modules[i] = next;
    return { ...t, modules };
  });
}

function finite(name: string, v: number): string | null {
  return Number.isFinite(v) ? null : `${name} must be a number.`;
}

/** Add an empty channel strip from the ghost (p. 12). */
export function addChannel(p: Project): Edit {
  return addTrack(p, `Channel ${p.tracks.length + 1}`);
}

/** Add an aux strip from the green + (p. 12). */
export function addAux(p: Project): Edit {
  const [id, q] = takeId(p, "a");
  const aux: Track = { id, name: `Aux ${p.auxes.length + 1}`, hue: 7, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], clips: [], family: null };
  return done(bump({ ...q, auxes: [...q.auxes, aux] }), id);
}

/** Add a group bus from the blue-teal + between the master and the auxes (owner's notes,
 *  2026-12-10; build prompt, The Desk). It starts empty: channels are sent to it one by one. */
export function addGroup(p: Project): Edit {
  const [id, q] = takeId(p, "g");
  const n = groupsOf(p).length + 1;
  const g: Track = { id, name: `Group ${n}`, hue: 2, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [], sends: [], lanes: [], clips: [], family: null };
  return done(bump({ ...q, groups: [...groupsOf(q), g] }), id);
}

/** Send a channel to a group bus, or back to the master (null). */
export function setOutput(p: Project, trackId: string, groupId: string | null): Edit {
  const t = p.tracks.find((x) => x.id === trackId);
  if (!t) return refuse(groupsOf(p).some((g) => g.id === trackId) ? "A group bus goes to the master." : "Only a channel feeds a group bus.");
  if (groupId !== null && !groupsOf(p).some((g) => g.id === groupId)) return refuse("That group bus is no longer in the project.");
  if ((t.out ?? null) === groupId) return refuse("Nothing changed.");
  const { out: _out, ...rest } = t;
  const next: Track = groupId === null ? rest : { ...rest, out: groupId };
  return done(bump({ ...p, tracks: p.tracks.map((x) => (x.id === trackId ? next : x)) }));
}

/** Remove a strip and its clips (the × on hover, p. 12). Removing an aux removes the sends to
 *  it; removing a group bus sends its channels to the master. Undo brings everything back. */
export function removeChannel(p: Project, trackId: string): Edit {
  if (p.tracks.some((t) => t.id === trackId)) return done(bump({ ...p, tracks: p.tracks.filter((t) => t.id !== trackId) }));
  if (groupsOf(p).some((g) => g.id === trackId)) {
    return done(bump({
      ...p,
      groups: groupsOf(p).filter((g) => g.id !== trackId),
      tracks: p.tracks.map((t) => {
        if (t.out !== trackId) return t;
        const { out: _out, ...rest } = t;
        return rest;
      }),
    }));
  }
  if (!p.auxes.some((a) => a.id === trackId)) return refuse("That strip is no longer in the project.");
  return done(bump({
    ...p,
    auxes: p.auxes.filter((a) => a.id !== trackId),
    // The sends to it go, and their lanes with them.
    tracks: p.tracks.map((t) => (t.sends.some((s) => s.aux === trackId) || t.lanes.some((l) => l.aux === trackId) ? { ...t, sends: t.sends.filter((s) => s.aux !== trackId), lanes: t.lanes.filter((l) => !(l.target === "send" && l.aux === trackId)) } : t)),
  }));
}

/** Set a channel's send to an aux; at −∞ (−80 dB) the send is removed, with its lane. */
/** A send's own settings (version 8), as its window sets them. */
export type SendShape = Pick<Send, "post" | "hpHz" | "lpHz" | "mono" | "ms" | "lr">;
export const SEND_HP_RANGE: readonly [number, number] = [20, 2000];
export const SEND_LP_RANGE: readonly [number, number] = [500, 20_000];

/** Why a send's settings cannot be kept, in words, or null. */
export function checkSendShape(s: SendShape): string | null {
  const within = (v: number | undefined, lo: number, hi: number) => v === undefined || (Number.isFinite(v) && v >= lo && v <= hi);
  if (!within(s.hpHz, SEND_HP_RANGE[0], SEND_HP_RANGE[1])) return `A send's high-pass goes from ${SEND_HP_RANGE[0]} Hz to ${SEND_HP_RANGE[1] / 1000} kHz.`;
  if (!within(s.lpHz, SEND_LP_RANGE[0], SEND_LP_RANGE[1])) return `A send's low-pass goes from ${SEND_LP_RANGE[0]} Hz to ${SEND_LP_RANGE[1] / 1000} kHz.`;
  if (s.hpHz !== undefined && s.lpHz !== undefined && s.hpHz >= s.lpHz) return "A send's high-pass sits below its low-pass.";
  if (!within(s.ms, -1, 1)) return "Mid-side balance goes from only the mid to only the side.";
  if (!within(s.lr, -1, 1)) return "Left-right balance goes from only the left to only the right.";
  return null;
}

/** Change a send's own settings (version 8): pre or post fader, its filters, mono or stereo and
 *  its balances. `undefined` in the patch takes a setting away (none, or the middle). */
export function setSendShape(p: Project, trackId: string, auxId: string, patch: Partial<Record<keyof SendShape, number | boolean | undefined>>): Edit {
  return withTrack(p, trackId, (t) => {
    const s = t.sends.find((x) => x.aux === auxId);
    if (!s) return "That channel does not send to that aux yet: raise its send first.";
    const next: Record<string, unknown> = { ...s };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === false || ((k === "ms" || k === "lr") && v === 0)) delete next[k];
      else next[k] = v;
    }
    const why = checkSendShape(next as SendShape);
    if (why) return why;
    return { ...t, sends: t.sends.map((x) => (x.aux === auxId ? (next as unknown as Send) : x)) };
  });
}

export function setSend(p: Project, trackId: string, auxId: string, db: number): Edit {
  const bad = finite("The send level", db);
  if (bad) return refuse(bad);
  if (db < FADER_MIN_DB || db > FADER_MAX_DB) return refuse(`A send goes from −∞ to +${FADER_MAX_DB} dB.`);
  if (!p.auxes.some((a) => a.id === auxId)) return refuse("That aux is no longer in the project.");
  return withTrack(p, trackId, (t, aux) => {
    if (aux) return "An aux has no Send; sends go from channels to auxes.";
    if (!p.tracks.some((x) => x.id === t.id)) return "In this version sends go from channels; a group bus sends nothing yet.";
    const i = t.sends.findIndex((s) => s.aux === auxId);
    // At −∞ the send goes, and its lane with it, so a send added later never meets an old lane.
    if (db <= FADER_MIN_DB) return i < 0 ? t : { ...t, sends: t.sends.filter((s) => s.aux !== auxId), lanes: t.lanes.filter((l) => !(l.target === "send" && l.aux === auxId)) };
    if (i >= 0 && t.sends[i]!.db === db) return t;
    const sends = i < 0 ? [...t.sends, { aux: auxId, db }] : t.sends.map((s) => (s.aux === auxId ? { ...s, db } : s));
    return { ...t, sends };
  });
}

export function renameChannel(p: Project, trackId: string, name: string): Edit {
  const n = name.trim();
  if (n === "") return refuse("A strip needs a name. Type at least one letter.");
  if (n.length > 40) return refuse("A strip's name can be at most 40 characters.");
  return withTrack(p, trackId, (t) => (t.name === n ? t : { ...t, name: n }));
}

/** The eight strip colours by name, so a colour is never the only cue (owner's list,
 *  2026-12-19: "ability to set color-codes on individual channels"). */
export const HUE_NAMES = ["Amber", "Blue", "Teal", "Violet", "Rose", "Sky", "Gold", "Green"] as const;

/** Move a strip to position `to` among its own kind: channels among channels (their rows on the
 *  Deck follow), group buses among groups, auxes among auxes (owner's list, 2026-12-19: drag and
 *  drop on the Desk). One step. */
export function moveStrip(p: Project, id: string, to: number): Edit {
  const lists: ["tracks" | "auxes" | "groups", readonly Track[]][] = [["tracks", p.tracks], ["auxes", p.auxes], ["groups", groupsOf(p)]];
  for (const [key, list] of lists) {
    const from = list.findIndex((t) => t.id === id);
    if (from < 0) continue;
    if (!Number.isInteger(to) || to < 0 || to >= list.length) return refuse(`That strip can go in positions 1 to ${list.length}.`);
    if (to === from) return refuse(`${list[from]!.name} is already there.`);
    const next = list.slice();
    const [t] = next.splice(from, 1);
    next.splice(to, 0, t!);
    return done(bump({ ...p, [key]: next }));
  }
  return refuse("That strip is no longer in the project.");
}

/** Give a channel, group bus or aux one of the eight colours. One step. */
export function setHue(p: Project, trackId: string, hue: number): Edit {
  if (!Number.isInteger(hue) || hue < 0 || hue >= HUE_NAMES.length) return refuse(`A strip's colour is one of ${HUE_NAMES.join(", ")}.`);
  return withTrack(p, trackId, (t) => (t.hue === hue ? `${t.name} is already ${HUE_NAMES[hue]}.` : { ...t, hue }));
}

export function setFaderDb(p: Project, trackId: string, db: number): Edit {
  const bad = finite("The fader level", db);
  if (bad) return refuse(bad);
  if (db < FADER_MIN_DB || db > FADER_MAX_DB) return refuse(`The fader goes from −∞ to +${FADER_MAX_DB} dB.`);
  const gain = dbToGain(db);
  return withTrack(p, trackId, (t) => (t.gain === gain ? t : { ...t, gain }));
}

/** Set a strip's pan. On a channel with PAN+ (format 30) the pan is its position: a stereo
 *  channel's balance, and Link moves the dials tied to it (its fold and its binaural angle). */
export function setPan(p: Project, trackId: string, pan: number, alone = false): Edit {
  const bad = finite("The pan", pan);
  if (bad) return refuse(bad);
  if (pan < -1 || pan > 1) return refuse("Pan goes from full left (−100) to full right (+100).");
  return withTrack(p, trackId, (t) => {
    if (t.pan === pan) return t;
    if (!t.panPlus) return { ...t, pan };
    const stereo = isStereoChannel(p, t);
    return movePosition(p, t, "pan", (s) => {
      if (stereo) s.settings = { ...s.settings, ...balGains(pan) };
      else s.pan = pan;
    }, alone);
  });
}

export function setUtility(p: Project, trackId: string, patch: { db?: number; bypass?: boolean }): Edit {
  if (patch.db !== undefined) {
    const bad = finite("Utility's gain", patch.db);
    if (bad) return refuse(bad);
    if (patch.db < UTILITY_MIN_DB || patch.db > UTILITY_MAX_DB) return refuse(`Utility's gain goes from ${UTILITY_MIN_DB} to +${UTILITY_MAX_DB} dB.`);
  }
  return withTrack(p, trackId, (t) => {
    const u = { db: patch.db ?? t.utility.db, bypass: patch.bypass ?? t.utility.bypass };
    return u.db === t.utility.db && u.bypass === t.utility.bypass ? t : { ...t, utility: u };
  });
}

export function freshModule(id: string, kind: Module["kind"], seed: number): Module {
  // A new Reverb is the owner's Quad Reverb (format 33), all reverb as an aux returns it; the
  // settings before it stay for older ones.
  if (kind === "reverb") return { id, kind, bypass: false, decayS: 2, density: 0.7, predelayMs: 20, mix: 1, seed, quadReverb: { ...QUAD_REVERB_DEFAULTS, neg: { ...QUAD_REVERB_DEFAULTS.neg, mix: 1 } } } satisfies ReverbModule;
  if (kind === "eq") return { id, kind, bypass: false, bands: [] } satisfies EqModule;
  if (kind === "noise") return { id, kind, bypass: false, areas: [], ...NOISE_DEFAULTS } satisfies NoiseModule;
  // Range at the Leveler's own limit, so by default the ride holds the artifact's whole curve.
  // Owner's list, 2026-12-20: leveling and ducking sibilance and breaths are its job, slower by
  // default, with Tail-lift; pops and clicks wait in Detail, off.
  if (kind === "rider") return { id, kind, bypass: false, ...RIDER_DEFAULTS, transients: { ...RIDER_DEFAULTS.transients, on: false }, rangeDb: LEVELER_RANGE_DB, pins: [], leveler: LEVELER_NEW, balanceDb: RIDER_BALANCE_DB, tailLiftDb: RIDER_TAIL_LIFT_DB, dropMs: RIDER_DROP_MS, fit: FIT_NEW } satisfies RiderModule;
  if (kind === "pitch") return { id, kind, bypass: false, ...PITCH_DEFAULTS, trims: [] } satisfies PitchModule;
  // A new Bloom is the owner's Loom B (format 29); the settings before it stay for older ones.
  if (kind === "bloom") return { id, kind, bypass: false, ...BLOOM_DEFAULTS, loom: BLOOM_LOOM_DEFAULTS } satisfies BloomModule;
  if (kind === "sat") return { id, kind, bypass: false, ...SAT_DEFAULTS } satisfies SatModule;
  if (kind === "tape") return { id, kind, bypass: false, startMs: 0, stopMs: 0 } satisfies TapeModule;
  if (kind === "polarity") return { id, kind, bypass: false };
  if (kind === "reverse") return { id, kind, bypass: false };
  // Clip gain starts flat: no points, 0 dB all along.
  if (kind === "gaincurve") return { id, kind, bypass: false, points: [] };
  if (kind === "dither") return { id, kind, bypass: false, bits: 16, seed: seed % 1_000_000 + 1 } satisfies DitherModule;
  if (kind === "delay") return { id, kind, bypass: false, ...DELAY_DEFAULTS } satisfies DelayModule;
  if (kind === "spectral") return { id, kind, bypass: false, ...SPECTRAL_DEFAULTS } satisfies SpectralModule;
  // A new Chorus is the owner's Quad Chorus (format 32); the settings before it stay for older ones.
  if (kind === "chorus") return { id, kind, bypass: false, ...CHORUS_DEFAULTS, doubler: { ...CHORUS_DEFAULTS.doubler, seed: seed % 1_000_000 + 1 }, choir: { ...CHORUS_DEFAULTS.choir, seed: seed % 1_000_000 + 1 }, quad: chorusQuadFor(seed) } satisfies ChorusModule;
  if (kind === "shaper") return { id, kind, bypass: false, ...SHAPER_DEFAULTS, sources: [] } satisfies ShaperModule;
  // A new Compressor is the LUFS compressor and gate (owner's artifact, 2026-12-10).
  return { id, kind: "comp", bypass: false, design: "loom", ...COMP_LOOM_DEFAULTS } satisfies CompLoomModule;
}

/** A new Volume shaper (version 8): a classic sidechain pump. Down 12 dB in 5 ms as the trigger
 *  hits, back over 200 ms, nothing held. */
export const SHAPER_DEFAULTS = { threshold: -24, depthDb: 12, attackMs: 5, decayMs: 0, sustain: 1, holdMs: 0, releaseMs: 200 } as const;
export const SHAPER_RANGES = { threshold: [-60, 0], depthDb: [0, 48], attackMs: [0, 200], decayMs: [0, 2000], sustain: [0, 1], holdMs: [0, 2000], releaseMs: [0, 4000] } as const;

/** Why a Volume shaper's settings cannot be kept, in words, or null. */
export function checkShaper(m: Omit<ShaperModule, "id" | "kind" | "bypass">): string | null {
  const within = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!within(m.threshold, SHAPER_RANGES.threshold)) return "The trigger threshold goes from −60 to 0 dBFS.";
  if (!within(m.depthDb, SHAPER_RANGES.depthDb)) return "Depth goes from 0 to 48 dB.";
  if (!within(m.attackMs, SHAPER_RANGES.attackMs)) return "Attack goes from 0 to 200 ms.";
  if (!within(m.decayMs, SHAPER_RANGES.decayMs)) return "Decay goes from 0 to 2000 ms.";
  if (!within(m.sustain, SHAPER_RANGES.sustain)) return "Sustain goes from 0 to 100 % of the depth.";
  if (!within(m.holdMs, SHAPER_RANGES.holdMs)) return "Hold goes from 0 to 2000 ms.";
  if (!within(m.releaseMs, SHAPER_RANGES.releaseMs)) return "Release goes from 0 to 4000 ms.";
  if (m.curve) {
    if (m.curve.length < 2 || m.curve.length > 32) return "A drawn envelope has 2 to 32 points.";
    let last = -1;
    for (const q of m.curve) {
      if (!(q.t > last) || q.t > 8000) return "A drawn envelope's points go left to right, within 8 seconds.";
      if (!(q.v >= 0 && q.v <= 1)) return "A drawn envelope's points go from none to the whole depth.";
      last = q.t;
    }
  }
  return null;
}

/** The Volume shaper's envelope as points: drawn, or made from its ADSR (0 at the trigger, the
 *  whole depth after Attack, Sustain after Decay, held, then back to 0 over Release). */
export function shaperShape(m: Omit<ShaperModule, "id" | "kind" | "bypass">): ShaperPoint[] {
  if (m.curve) return [...m.curve];
  const a = m.attackMs;
  const d = a + m.decayMs;
  const h = d + m.holdMs;
  const pts: ShaperPoint[] = [{ t: 0, v: 0 }, { t: Math.max(a, 0.001), v: 1 }];
  if (m.decayMs > 0) pts.push({ t: d, v: m.sustain });
  if (m.holdMs > 0) pts.push({ t: h, v: m.decayMs > 0 ? m.sustain : 1 });
  pts.push({ t: h + Math.max(m.releaseMs, 0.001) + (pts[pts.length - 1]!.t === h ? 0 : 0), v: 0 });
  return pts.filter((q, i) => i === 0 || q.t > pts[i - 1]!.t);
}

/** Change a Volume shaper's settings, one step. */
export type ShaperPatch = Partial<Omit<ShaperModule, "id" | "kind" | "bypass" | "curve">> & { readonly curve?: readonly ShaperPoint[] | undefined };
export function setShaper(p: Project, stripId: string, moduleId: string, patch: ShaperPatch): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "shaper") return "That module is not a Volume shaper.";
    const merged: Record<string, unknown> = { ...m, ...patch };
    if (patch.curve === undefined) delete merged.curve;
    if (patch.curve === undefined && !("curve" in patch) && m.curve) merged.curve = m.curve;
    const next = merged as unknown as ShaperModule;
    if (next.sources.some((s) => s === stripId)) return "A channel cannot trigger its own Volume shaper.";
    if (next.sources.some((s) => !p.tracks.some((t) => t.id === s))) return "A Volume shaper is triggered by channels only.";
    return checkShaper(next) ?? next;
  });
}

/** Set or clear a Compressor's external sidechain (p. 50; version 8: drag a channel onto its tile). */
export function setCompKey(p: Project, stripId: string, moduleId: string, key: string | null): Edit {
  if (key !== null && !p.tracks.some((t) => t.id === key)) return refuse("A sidechain comes from a channel.");
  if (key === stripId) return refuse("A channel cannot key its own Compressor: drag another channel onto it.");
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "comp" || m.design !== "loom") return "Only the Compressor takes a sidechain.";
    if ((m.key ?? null) === key) return m;
    const { key: _k, ...rest } = m;
    return key === null ? rest : { ...rest, key };
  });
}

/** Bloom's defaults (p. 58's dials and the Bloom demo). */
export const BLOOM_DEFAULTS = { mix: 0.5, partials: 6, weight: 1, q: 1.5, decayS: 1.5, zone: "melody", zoneKey: 60, zoneOffset: 0, pedal: "follow", strings: "chord", a4: 440 } as const;

type BloomSettings = Omit<BloomModule, "id" | "kind" | "bypass">;

/** Why Bloom's settings cannot be kept, or null (p. 58's ranges). */
export function checkBloom(m: BloomSettings): string | null {
  if (!(m.mix >= 0 && m.mix <= 1)) return "Mix goes from 0 to 100%.";
  if (!(Number.isInteger(m.partials) && m.partials >= 1 && m.partials <= 16)) return "Partials go from 1 to 16, in whole steps.";
  if (!(m.weight >= 0 && m.weight <= 1)) return "Weight goes from 0 to 100%.";
  if (!(m.q >= 0.5 && m.q <= 24)) return "Q goes from 0.5 to 24.";
  if (!(m.decayS >= 0.1 && m.decayS <= 8)) return "Decay goes from 0.1 to 8 seconds.";
  if (!["melody", "root", "fixed"].includes(m.zone)) return "The zone follows the melody or the chord root, or stays fixed.";
  if (!(m.zoneKey >= 21 && m.zoneKey <= 108)) return "The zone sits on the piano, from A0 to C8.";
  if (!(m.zoneOffset >= -60 && m.zoneOffset <= 60)) return "The zone's offset goes from −60 to +60 semitones.";
  if (!["follow", "always", "off"].includes(m.pedal)) return "The pedal follows the chords, stays down or stays up.";
  if (!["chord", "extended", "all"].includes(m.strings)) return "The strings are the chord's, the chord's with extensions, or all 88.";
  if (!(m.a4 >= 400 && m.a4 <= 480)) return "A4 tuning goes from 400 to 480 Hz.";
  return m.loom ? checkBloomLoom(m.loom) : null;
}

/** Change Bloom's settings: one step. */
export function setBloom(p: Project, hostId: string, moduleId: string, patch: Partial<BloomSettings>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "bloom") return "That module is not Bloom.";
    const next = { ...m, ...patch };
    return checkBloom(next) ?? next;
  });
}

/** Saturation's defaults (the saturator demo: Amount 35, auto-gain on, Mix 100%, loudness
 *  matched over 3 s windows; Standard quality and a −12 dBFS calibration, docs/spec/gaps.md). */
export const SAT_DEFAULTS = { amount: 35, color: 0, balance: 0, mix: 1, outDb: 0, hardness: 0, quality: "standard", autoGain: true, calibrationDb: -12, match: "short-term" } as const;

/** Saturation's qualities, with their oversampling factor. */
export const SAT_QUALITIES = [
  { id: "eco", name: "Eco", factor: 1 },
  { id: "standard", name: "Standard", factor: 2 },
  { id: "high", name: "High", factor: 4 },
  { id: "max", name: "Max", factor: 8 },
] as const;

type SatSettings = Omit<SatModule, "id" | "kind" | "bypass">;

/** Why Saturation's settings cannot be kept, or null (the demo's ranges). */
export function checkSat(m: SatSettings): string | null {
  if (!(m.amount >= 0 && m.amount <= 100)) return "Amount goes from 0 to 100%.";
  if (!(m.color >= -100 && m.color <= 100)) return "Color goes from Dark 100 to Bright 100.";
  if (!(m.balance >= -1 && m.balance <= 1)) return "Balance goes from all odd to all even.";
  if (!(m.mix >= 0 && m.mix <= 1)) return "Mix goes from 0 to 100%.";
  if (!(m.outDb >= -12 && m.outDb <= 12)) return "Output goes from −12 to +12 dB.";
  if (!(m.hardness >= 0 && m.hardness <= 1)) return "Hardness goes from 0 (soft) to 100% (a hard clip).";
  if (!SAT_QUALITIES.some((q) => q.id === m.quality)) return "Quality is Eco, Standard, High or Max.";
  if (typeof m.autoGain !== "boolean") return "Auto-gain is on or off.";
  if (!(m.calibrationDb >= -24 && m.calibrationDb <= 0)) return "The calibration level goes from −24 to 0 dBFS.";
  if (m.match !== undefined && m.match !== "short-term" && m.match !== "whole") return "Loudness is matched over each 3 s or over the whole clip.";
  return null;
}

/** Change Saturation's settings: one step. */
export function setSat(p: Project, hostId: string, moduleId: string, patch: Partial<SatSettings>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "sat") return "That module is not Saturation.";
    const next = { ...m, ...patch };
    return checkSat(next) ?? next;
  });
}

/** Chorus's defaults: the Quad Chorus demo's "Everything" (all four modules, gently). */
export const CHORUS_DEFAULTS = {
  power: [true, true, true, true] as const,
  blendX: 0.5,
  blendY: 0.5,
  mix: 0.45,
  doubler: { delayMs: 28, wow: 10, wowRate: 0.6, flutter: 2, age: 0.25, pan: 0.6, seed: 1 },
  choir: { voices: 8, detune: 12, scatterMs: 22, vib: 10, vibRate: 5.6, width: 0.8, seed: 1 },
  sweep: { rateHz: 0.7, syncBeats: 0, depthMs: 2.5, delayMs: 13, voices: 2, stereo: 1, character: 0.25, feedback: 0 },
  leslie: { speed: "slow", balance: 0, drive: 0.2, crossoverHz: 800 },
} as const;

/** The Chorus's tempo notes: beats per LFO cycle (the demo's, from 4 bars to an eighth). */
export const CHORUS_SYNC = [
  { name: "4 bars", beats: 16 },
  { name: "2 bars", beats: 8 },
  { name: "1 bar", beats: 4 },
  { name: "1/2", beats: 2 },
  { name: "1/4", beats: 1 },
  { name: "1/8", beats: 0.5 },
] as const;

type ChorusSettings = Omit<ChorusModule, "id" | "kind" | "bypass">;

/** Why Chorus's settings cannot be kept, or null (the demo's ranges). */
export function checkChorus(m: ChorusSettings): string | null {
  const within = (v: number, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
  const whole = (v: number, a: number, b: number) => Number.isInteger(v) && v >= a && v <= b;
  if (!Array.isArray(m.power) || m.power.length !== 4 || m.power.some((b) => typeof b !== "boolean")) return "Each engine is on or off.";
  if (!within(m.blendX, 0, 1) || !within(m.blendY, 0, 1)) return "The Blend puck stays inside its square.";
  if (!within(m.mix, 0, 1)) return "Mix goes from 0 to 100%.";
  const d = m.doubler;
  if (!within(d.delayMs, -20, 60)) return "The Doubler's delay goes from −20 ms (ahead of the lead) to 60 ms.";
  if (!within(d.wow, 0, 40)) return "Wow goes from 0 to 40 cents.";
  if (!within(d.wowRate, 0.1, 4)) return "Wow rate goes from 0.1 to 4 Hz.";
  if (!within(d.flutter, 0, 10)) return "Flutter goes from 0 to 10 cents.";
  if (!within(d.age, 0, 1)) return "Tape age goes from 0 to 100%.";
  if (!within(d.pan, -1, 1)) return "The Doubler's pan goes from full left to full right.";
  if (!whole(d.seed, 0, 4e9) || !whole(m.choir.seed, 0, 4e9)) return "A seed is a whole number.";
  const c = m.choir;
  if (!whole(c.voices, 2, 32)) return "The Choir has 2 to 32 voices.";
  if (!within(c.detune, 0, 40)) return "Detune goes from 0 to 40 cents.";
  if (!within(c.scatterMs, 0, 60)) return "Scatter goes from 0 to 60 ms.";
  if (!within(c.vib, 0, 40)) return "Vibrato goes from 0 to 40 cents.";
  if (!within(c.vibRate, 3, 8)) return "Vibrato rate goes from 3 to 8 Hz.";
  if (!within(c.width, 0, 1)) return "The Choir's width goes from 0 to 100%.";
  const s = m.sweep;
  if (!within(s.rateHz, 0.05, 10)) return "The Chorus's rate goes from 0.05 to 10 Hz.";
  if (s.syncBeats !== 0 && !CHORUS_SYNC.some((x) => x.beats === s.syncBeats)) return "The Chorus follows the tempo at 4 bars, 2 bars, 1 bar, 1/2, 1/4 or 1/8, or runs free.";
  if (!within(s.depthMs, 0, 10)) return "Depth goes from 0 to 10 ms.";
  if (!within(s.delayMs, 3, 40)) return "The Chorus's delay goes from 3 to 40 ms.";
  if (!whole(s.voices, 1, 4)) return "The Chorus has 1 to 4 voices.";
  if (!within(s.stereo, 0, 1)) return "Stereo phase goes from 0 to 100%.";
  if (!within(s.character, 0, 1)) return "Character goes from Clean (0) to BBD (100%).";
  if (!within(s.feedback, -0.9, 0.9)) return "Feedback goes from −90 to +90%.";
  const l = m.leslie;
  if (!["stop", "slow", "fast"].includes(l.speed)) return "The Leslie is stopped, slow or fast.";
  if (!within(l.balance, -1, 1)) return "Horn and drum balance goes from all drum to all horn.";
  if (!within(l.drive, 0, 1)) return "Drive goes from 0 to 100%.";
  if (!within(l.crossoverHz, 200, 3_000)) return "The crossover goes from 200 to 3 000 Hz.";
  return null;
}

/** Change Chorus's settings: one step. Engine settings merge into their engine. */
export function setChorus(p: Project, hostId: string, moduleId: string, patch: { readonly power?: ChorusSettings["power"]; readonly blendX?: number; readonly blendY?: number; readonly mix?: number; readonly doubler?: Partial<ChorusSettings["doubler"]>; readonly choir?: Partial<ChorusSettings["choir"]>; readonly sweep?: Partial<ChorusSettings["sweep"]>; readonly leslie?: Partial<ChorusSettings["leslie"]> }): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "chorus") return "That module is not Chorus.";
    const next: ChorusModule = {
      ...m,
      ...(patch.power ? { power: patch.power } : {}),
      ...(patch.blendX !== undefined ? { blendX: patch.blendX } : {}),
      ...(patch.blendY !== undefined ? { blendY: patch.blendY } : {}),
      ...(patch.mix !== undefined ? { mix: patch.mix } : {}),
      doubler: { ...m.doubler, ...patch.doubler },
      choir: { ...m.choir, ...patch.choir },
      sweep: { ...m.sweep, ...patch.sweep },
      leslie: { ...m.leslie, ...patch.leslie },
    };
    return checkChorus(next) ?? next;
  });
}

/** The Spectral Attenuator's defaults (the High-End Tamer artifact's: Depth 50, Medium, Speed
 *  50, a Medium eighth-octave width, 2.5 to 16 kHz, Coupled (its Linked), Print, Output trim
 *  0 dB). */
export const SPECTRAL_DEFAULTS = { depth: 0.5, sensitivity: "medium", speed: 0.5, sharpness: 0.125, lo: 2_500, hi: 16_000, stereo: "coupled", mix: 1, trimDb: 0, tamer: { mode: "print" } } as const;

/** Sensitivity's thresholds in dB: the artifact's (`tamerDb`, 8 · 0.25^s for s = 0, ½, 1) and
 *  version one's (p. 47: about 10 dB at Low to 4 dB at High). The recipe keeps the name, not the
 *  dB, so changing a value here changes renders: bump ENGINE_VERSION with it. */
export const SPECTRAL_SENSITIVITY = [
  { id: "low", name: "Low", db: 10, tamerDb: 8 },
  { id: "medium", name: "Medium", db: 6.3, tamerDb: 4 },
  { id: "high", name: "High", db: 4, tamerDb: 2 },
] as const;

/** The threshold a Spectral Attenuator renders with, dB. */
export function spectralThresholdDb(m: Pick<SpectralModule, "sensitivity" | "tamer">): number {
  const s = SPECTRAL_SENSITIVITY.find((x) => x.id === m.sensitivity)!;
  return m.tamer ? s.tamerDb : s.db;
}

/** Sharpness's widths (the demo's three). */
export const SPECTRAL_SHARPNESS = [
  { name: "Broad", octaves: 0.25, words: "a quarter octave" },
  { name: "Medium", octaves: 0.125, words: "an eighth of an octave" },
  { name: "Narrow", octaves: 1 / 12, words: "a twelfth of an octave" },
] as const;

/** The range's limits (the demo's): the low edge 1 to 12 kHz, the high edge 2 to 20 kHz, and the
 *  high edge at least half as high again as the low one. */
export const SPECTRAL_RANGE = { loMin: 1_000, loMax: 12_000, hiMin: 2_000, hiMax: 20_000, ratio: 1.5 } as const;

type SpectralSettings = Omit<SpectralModule, "id" | "kind" | "bypass">;

/** Why the Spectral Attenuator's settings cannot be kept, or null. */
export function checkSpectral(m: SpectralSettings): string | null {
  const within = (v: number, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
  const R = SPECTRAL_RANGE;
  if (!within(m.depth, 0, 1)) return "Depth goes from 0 to 100%.";
  if (!SPECTRAL_SENSITIVITY.some((x) => x.id === m.sensitivity)) return "Sensitivity is Low, Medium or High.";
  if (!within(m.speed, 0, 1)) return "Speed goes from Smooth (0) to Quick (100).";
  if (!SPECTRAL_SHARPNESS.some((x) => x.octaves === m.sharpness)) return "Sharpness is Broad, Medium or Narrow.";
  if (!within(m.lo, R.loMin, R.loMax)) return "The range's low edge goes from 1 to 12 kHz.";
  if (!within(m.hi, R.hiMin, R.hiMax)) return "The range's high edge goes from 2 to 20 kHz.";
  if (!(m.hi >= m.lo * R.ratio - 1e-9)) return "The range's high edge stays at least half as high again as its low edge.";
  if (m.stereo !== "coupled" && m.stereo !== "independent") return "Stereo is Coupled or Independent.";
  if (!within(m.mix, 0, 1)) return "Mix goes from 0 to 100%.";
  if (!within(m.trimDb, -6, 3)) return "Output trim goes from −6 to +3 dB.";
  if (m.tamer !== undefined && m.tamer.mode !== "print" && m.tamer.mode !== "live") return "Mode is Print or Live.";
  return null;
}

/** Change the Spectral Attenuator's settings: one step. */
export function setSpectral(p: Project, hostId: string, moduleId: string, patch: Partial<SpectralSettings>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "spectral") return "That module is not the Spectral Attenuator.";
    const next = { ...m, ...patch };
    return checkSpectral(next) ?? next;
  });
}

/** Delay's defaults (docs/spec/gaps.md: the sources give none): a quarter note each side, in
 *  stereo, 35% feedback cut below 150 Hz and above 6 kHz, Mix 30%. */
export const DELAY_DEFAULTS = {
  mode: "stereo",
  left: { ms: 500, beats: 1 },
  right: { ms: 500, beats: 1 },
  feedback: 0.35,
  lowCutHz: 150,
  highCutHz: 6_000,
  mix: 0.3,
} as const;

/** Delay's tempo notes, in beats. */
export const DELAY_NOTES = [
  { name: "1/16", beats: 0.25 },
  { name: "1/8 triplet", beats: 1 / 3 },
  { name: "1/8", beats: 0.5 },
  { name: "1/8 dotted", beats: 0.75 },
  { name: "1/4 triplet", beats: 2 / 3 },
  { name: "1/4", beats: 1 },
  { name: "1/4 dotted", beats: 1.5 },
  { name: "1/2", beats: 2 },
  { name: "1 bar", beats: 4 },
] as const;

/** Delay's longest time, ms (a tempo note longer than this at the clip's tempo is held to it). */
export const DELAY_MAX_MS = 2_000;

type DelaySettings = Omit<DelayModule, "id" | "kind" | "bypass">;

/** Why Delay's settings cannot be kept, or null. */
export function checkDelay(m: DelaySettings): string | null {
  const within = (v: number, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
  if (!["mono", "stereo", "pingpong"].includes(m.mode)) return "Delay is Mono, Stereo or Ping-pong.";
  for (const [side, t] of [["left", m.left], ["right", m.right]] as const) {
    if (!t || !within(t.ms, 1, DELAY_MAX_MS)) return `The ${side} time goes from 1 to 2 000 ms.`;
    if (t.beats !== 0 && !DELAY_NOTES.some((x) => x.beats === t.beats)) return `The ${side} time follows the tempo at a note from 1/16 to 1 bar, or is set in ms.`;
  }
  if (!within(m.feedback, 0, 0.9)) return "Feedback goes from 0 to 90%.";
  if (!(m.lowCutHz === 0 || within(m.lowCutHz, 20, 2_000))) return "The low cut goes from 20 to 2 000 Hz, or off.";
  if (!(m.highCutHz === 0 || within(m.highCutHz, 1_000, 20_000))) return "The high cut goes from 1 to 20 kHz, or off.";
  if (!within(m.mix, 0, 1)) return "Mix goes from 0 to 100%.";
  return null;
}

/** Change Delay's settings: one step. A side's time merges into that side. */
export function setDelay(p: Project, hostId: string, moduleId: string, patch: Partial<Omit<DelaySettings, "left" | "right">> & { readonly left?: Partial<DelayModule["left"]>; readonly right?: Partial<DelayModule["right"]> }): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "delay") return "That module is not Delay.";
    const next: DelayModule = { ...m, ...patch, left: { ...m.left, ...patch.left }, right: { ...m.right, ...patch.right } };
    return checkDelay(next) ?? next;
  });
}

/** How long a tape start or stop takes when its chip turns it on, ms. */
export const TAPE_DEFAULT_MS = 500;
/** A tape start or stop now runs over a whole selection (owner's notes, 2026-12-10), up to ten
 *  minutes. */
export const TAPE_MAX_MS = 600_000;
export const TAPE_RENDER_MAX_MS = TAPE_MAX_MS;

/** Why tape start and stop cannot be kept, or null. */
export function checkTape(m: { startMs: number; stopMs: number }): string | null {
  const ok = (v: number) => typeof v === "number" && v >= 0 && v <= TAPE_MAX_MS;
  if (!ok(m.startMs)) return "The tape start takes 0 (off) to 10 minutes.";
  if (!ok(m.stopMs)) return "The tape stop takes 0 (off) to 10 minutes.";
  return null;
}

/** Change tape start and stop: one step. */
export function setTape(p: Project, hostId: string, moduleId: string, patch: Partial<Pick<TapeModule, "startMs" | "stopMs">>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "tape") return "That module is not Tape stop and start.";
    const next = { ...m, ...patch };
    return checkTape(next) ?? next;
  });
}

/** The chip: a tape start or stop on (at `TAPE_DEFAULT_MS`) or off. One step; the tool comes and
 *  goes with its last edge. */
export function toggleTapeEdge(p: Project, hostId: string, edge: "start" | "stop"): Edit {
  const h = hostOf(p, hostId);
  if (!h) return refuse("That clip or set is no longer in the project.");
  const key = edge === "start" ? "startMs" : "stopMs";
  const m = h.modules.find((x): x is TapeModule => x.kind === "tape");
  if (!m) {
    const a = addEffect(p, hostId, "tape");
    return a.ok ? setTape(a.project, hostId, a.id!, { [key]: TAPE_DEFAULT_MS }) : a;
  }
  const next = { ...m, [key]: m[key] > 0 ? 0 : TAPE_DEFAULT_MS };
  if (next.startMs === 0 && next.stopMs === 0) return removeModule(p, hostId, m.id);
  return setTape(p, hostId, m.id, { [key]: next[key] });
}

/** Tape start/stop as one effect (owner's notes, 2026-12-09): added at the edge the user picks,
 *  at `TAPE_DEFAULT_MS`. One step. */
export function addTape(p: Project, hostId: string, edge: "start" | "stop"): Edit {
  const a = addEffect(p, hostId, "tape");
  if (!a.ok) return a;
  const e = setTape(a.project, hostId, a.id!, edge === "start" ? { startMs: TAPE_DEFAULT_MS, stopMs: 0 } : { startMs: 0, stopMs: TAPE_DEFAULT_MS });
  return e.ok ? { ...e, id: a.id! } : e;
}

/** Which edge a tape effect works on: the one with a length (start when both have one). */
export function tapeEdge(m: TapeModule): "start" | "stop" {
  return m.startMs > 0 || m.stopMs === 0 ? "start" : "stop";
}

/** Switch a tape effect between start and stop, keeping its length. One step. */
export function setTapeEdge(p: Project, hostId: string, moduleId: string, edge: "start" | "stop"): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "tape") return "That module is not Tape start/stop.";
    if (tapeEdge(m) === edge && (edge === "start" ? m.stopMs : m.startMs) === 0) return m;
    const len = Math.max(m.startMs, m.stopMs) || TAPE_DEFAULT_MS;
    return edge === "start" ? { ...m, startMs: len, stopMs: 0 } : { ...m, startMs: 0, stopMs: len };
  });
}

/** Choose the original take of a processed clip or set, or the processed one (owner's notes,
 *  2026-12-09). The effects stay in the recipe either way. One step. */
export function chooseOriginal(p: Project, hostId: string, original: boolean): Edit {
  const h = hostOf(p, hostId);
  if (!h) return refuse("That clip or set is no longer in the project.");
  if (h.modules.length === 0) return refuse(`${h.name} has no effects, so it has no processed take.`);
  if (h.original === original) return refuse(original ? `${h.name} already plays the original.` : `${h.name} already plays with its effects.`);
  return done(bump(withHostOriginal(p, hostId, original)));
}

/** The chip: the clip's polarity flipped, or flipped back. One step. */
export function togglePolarity(p: Project, hostId: string): Edit {
  const h = hostOf(p, hostId);
  if (!h) return refuse("That clip or set is no longer in the project.");
  const m = h.modules.find((x) => x.kind === "polarity");
  return m ? removeModule(p, hostId, m.id) : addEffect(p, hostId, "polarity");
}

/** Dither's depths. */
export const DITHER_BITS = [8, 12, 16, 24] as const;

/** Change Dither's depth: one step. */
export function setDither(p: Project, hostId: string, moduleId: string, bits: number): Edit {
  if (!DITHER_BITS.includes(bits as never)) return refuse("Dither bounces to 8, 12, 16 or 24 bits.");
  return withModule(p, hostId, moduleId, (m) => (m.kind !== "dither" ? "That module is not Dither." : m.bits === bits ? m : { ...m, bits: bits as DitherModule["bits"] }));
}

/** A new set of Choir singers: the next seed, the same each time from the same seed (p. 62). */
export function rerollSeed(seed: number): number {
  return ((seed * 1_103_515_245 + 12_345) % 2_147_483_647) % 4_000_000_000;
}

/** The Pitch guide's defaults (its settings table): Pivot, intensity 70 %, dips from 10 ¢ to full
 *  at 90 ¢, retune speed 70 %, Auto-Dip above 30 ms, phrases drift at most 50 ms, a 200 ms pause
 *  ends a phrase, 8 ¢ left alone, corrections up to 200 ¢, any octave in tune. */
export const PITCH_DEFAULTS = { mode: "pivot", intensity: 0.7, ignoreCents: 10, fullCents: 90, speed: 0.7, pivotMs: 30, maxShiftMs: 50, pauseMs: 200, leaveCents: 8, maxCorrection: 200, anyOctave: true } as const;

/** The settings' ranges, with their names for refusals. */
export const PITCH_RANGES = {
  intensity: [0, 1, "Intensity goes from 0 to 100 %."],
  ignoreCents: [0, 50, "Ignore gaps under goes from 0 to 50 ¢."],
  fullCents: [30, 300, "Full effect from goes from 30 to 300 ¢."],
  speed: [0, 1, "Retune speed goes from 0 to 100 %."],
  pivotMs: [10, 100, "Use Auto-Dip above goes from 10 to 100 ms."],
  maxShiftMs: [10, 150, "Largest timing shift goes from 10 to 150 ms."],
  pauseMs: [100, 600, "Pause that ends a phrase goes from 100 to 600 ms."],
  leaveCents: [0, 30, "Leave alone within goes from 0 to 30 ¢."],
  maxCorrection: [50, 600, "Largest correction goes from 50 to 600 ¢."],
} as const;

/** Why the Pitch guide's settings cannot be kept, or null. */
export function checkPitch(m: Omit<PitchModule, "id" | "kind" | "bypass">): string | null {
  if (m.mode !== "dip" && m.mode !== "wow" && m.mode !== "pivot") return "The Pitch guide works as Auto-Dip, Auto-Wow or Pivot.";
  for (const [k, [lo, hi, why]] of Object.entries(PITCH_RANGES) as [keyof typeof PITCH_RANGES, readonly [number, number, string]][]) {
    const v = m[k];
    if (!(typeof v === "number" && v >= lo && v <= hi)) return why;
  }
  if (m.fullCents < m.ignoreCents + 20) return "Full effect from stays at least 20 ¢ above Ignore gaps under.";
  if (typeof m.anyOctave !== "boolean") return "Any octave counts as in tune is on or off.";
  for (const t of m.trims) {
    if (!Number.isSafeInteger(t.at) || t.at < 0 || !Number.isInteger(t.key)) return "A trim belongs to a melody note.";
    if (!(t.cents >= -50 && t.cents <= 50)) return "Tune by ear goes from −50 to +50 ¢.";
  }
  return null;
}

/** Change the Pitch guide's settings or trims: one step. */
export function setPitch(p: Project, hostId: string, moduleId: string, patch: Partial<Omit<PitchModule, "id" | "kind" | "bypass">>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "pitch") return "That module is not Pitch.";
    const next = { ...m, ...patch };
    return checkPitch(next) ?? next;
  });
}

/** The Noise editor's defaults, the draft's tuned values (p. 41). */
export const NOISE_DEFAULTS = { reductionDb: 24, sensitivityDb: 0, smoothingMs: 150, linked: true, extend: 1, edgeMs: 40, edgeSt: 0.5 } as const;

/** The settings' ranges (the demo's sliders). */
export const NOISE_RANGES = {
  reductionDb: [6, 60, "Reduction", "dB"],
  sensitivityDb: [-6, 6, "Sensitivity", "dB"],
  smoothingMs: [20, 400, "Smoothing", "ms"],
  edgeMs: [5, 300, "Edge, time", "ms"],
  edgeSt: [0, 6, "Edge, pitch", "st"],
} as const;

type NoiseSettings = Pick<NoiseModule, "reductionDb" | "sensitivityDb" | "smoothingMs" | "linked" | "extend" | "edgeMs" | "edgeSt">;

/** Change the Noise editor's settings (p. 41). */
export function setNoise(p: Project, hostId: string, moduleId: string, patch: Partial<NoiseSettings>): Edit {
  for (const [k, [lo, hi, name, unit]] of Object.entries(NOISE_RANGES)) {
    const v = (patch as Record<string, number | undefined>)[k];
    if (v !== undefined && !(v >= lo && v <= hi)) return refuse(`${name} goes from ${lo} to ${hi} ${unit}.`);
  }
  if (patch.extend !== undefined && patch.extend !== 0 && patch.extend !== 1) return refuse("Beyond the sample is either Leave alone or Extend 1 octave.");
  return withModule(p, hostId, moduleId, (m) => (m.kind === "noise" ? { ...m, ...patch } : "That module is not the Noise editor."));
}

/** The most areas a Noise editor draws (the owner's spectrogram noise editor artifact's 12). */
export const NOISE_MAX_AREAS = 12;

/** Replace the Noise editor's areas (drawn, moved, resized, typed or deleted; p. 40). A thirteenth
 *  area is refused in words (the artifact ignores it); a project from before the cap keeps its
 *  areas and can still move, resize and delete them. */
export function setNoiseAreas(p: Project, hostId: string, moduleId: string, areas: readonly NoiseArea[]): Edit {
  for (const a of areas) {
    if (!Number.isSafeInteger(a.from) || !Number.isSafeInteger(a.to) || a.from < 0 || a.to <= a.from) return refuse("An area needs a start before its end, in whole samples.");
    if (!(a.low >= 10 && a.high <= 24_000 && a.high > a.low)) return refuse("An area's pitch range runs from a low edge up to a higher one, between 10 Hz and 24 kHz.");
  }
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "noise") return "That module is not the Noise editor.";
    if (areas.length > NOISE_MAX_AREAS && areas.length > m.areas.length) return `The Noise editor holds ${NOISE_MAX_AREAS} areas at most. Delete one to draw another.`;
    return { ...m, areas };
  });
}

/** A clip's or set's new reverb mix: 30 % wet. */
export const CLIP_REVERB_MIX = 0.3;

/** Whether a set's members are cut from one recording at one place on the timeline, so that a
 *  drawing in source time means the same stretch in each. True for anything but a set. */
function oneRecording(p: Project, hostId: string): boolean {
  const set = p.sets.find((x) => x.id === hostId);
  if (!set) return true;
  const all = p.tracks.flatMap((t) => t.clips);
  const ms = set.ids.map((id) => all.find((c) => c.id === id)).filter((c) => c !== undefined);
  const one = ms[0];
  return !one || ms.every((c) => c.source === one.source && c.start - c.sourceStart === one.start - one.sourceStart);
}

/** Add an effect to a clip, a take or a set (the Effects chip; build prompt §13), at its place in
 *  the fixed order. A set's effect is stored once and every member runs it. */
export function addEffect(p: Project, hostId: string, kind: Module["kind"]): Edit {
  if (!CLIP_EFFECTS.includes(kind) && !CLIP_TOOLS.includes(kind)) return refuse(`In this version a clip or set takes the ${CLIP_EFFECTS.map((k) => MODULE_NAMES[k]).slice(0, -1).join(", ")} or ${MODULE_NAMES[CLIP_EFFECTS[CLIP_EFFECTS.length - 1]!]}.`);
  const h = hostOf(p, hostId);
  if (!h) return refuse("That clip or set is no longer in the project.");
  if (h.kind === "clip") {
    const all = [...p.tracks.flatMap((t) => t.clips)];
    if (all.find((c) => c.id === hostId)?.magic) return refuse("A magic crossfade takes no effects. Put them on the clips either side, or on a set.");
  }
  // A set's Noise editor draws in timeline samples over the whole set (owner's notes, 2026-12-09),
  // so its clips may come from any recordings.
  const seed = p.nextId;
  const [id, q] = takeId(p, "m");
  const at = effectSlot(h.modules, kind);
  // On a clip the dry sound is not heard beside the reverb, as it is past an aux, so a clip's
  // reverb starts part wet (docs/spec/gaps.md).
  const fresh = freshModule(id, kind, seed);
  // Follow chords is Bloom's main way of choosing its strings (owner's list, 2026-12-20): a new
  // Bloom follows the chord lane when the lane holds chords, and keeps every string on when not.
  const m = fresh.kind === "reverb" ? { ...fresh, mix: CLIP_REVERB_MIX, ...(fresh.quadReverb ? { quadReverb: { ...fresh.quadReverb, neg: { ...fresh.quadReverb.neg, mix: CLIP_REVERB_MIX } } } : {}) } : fresh.kind === "bloom" && fresh.loom && (p.chords ?? []).length > 0 ? { ...fresh, loom: { ...fresh.loom, follow: true } } : fresh;
  const modules = [...h.modules.slice(0, at), m, ...h.modules.slice(at)];
  return done(bump(withHostModules(q, hostId, modules)), id);
}

/** Add a module at its drawn default position: after the modules that come before it in the default order. */
export function addModule(p: Project, trackId: string, kind: Module["kind"]): Edit {
  if (!DEFAULT_ORDER.includes(kind)) return refuse(`"${kind}" is not a module that can be added yet.`);
  const found = findStrip(p, trackId);
  if (!found) return refuse("That strip is no longer in the project.");
  if (!modulesFor(found.aux, found.group).includes(kind)) return refuse(found.group ? `A group bus holds EQ, Compressor and Saturation; ${MODULE_NAMES[kind]} goes on its channels.` : found.aux ? `An aux holds Reverb, EQ, Compressor and Saturation; ${MODULE_NAMES[kind]} goes on a channel.` : kind === "reverb" ? `In this version Reverb goes on an aux: add one with the green + and send to it.` : `${MODULE_NAMES[kind]} goes on a clip or a set, from its Effects chip.`);
  const seed = p.nextId;
  const [id, q] = takeId(p, "m");
  const track = found.strip;
  const order = found.aux ? AUX_ORDER : DEFAULT_ORDER;
  const rank = order.indexOf(kind);
  let at = 0;
  track.modules.forEach((m, i) => {
    if (order.indexOf(m.kind) <= rank) at = i + 1;
  });
  // A new EQ or Compressor on the Desk has auto-gain on (owner's notes, 2026-12-10).
  const fresh = freshModule(id, kind, seed);
  const m = fresh.kind === "eq" || fresh.kind === "comp" ? { ...fresh, autoGain: true } : fresh;
  const modules = [...track.modules.slice(0, at), m, ...track.modules.slice(at)];
  return done(bump(replaceStrip(q, { ...track, modules })), id);
}

/** What switching auto-gain on at the master says: its whole-song measure is of the channels,
 *  group buses and auxes, which the master comes after. */
export const MASTER_AUTO_GAIN_WHY = "On the master, auto gain-match has no whole-song measure yet: Manual makeup sets the Compressor's output level.";

/** Switch a Desk EQ's or Compressor's auto-gain on or off (owner's notes, 2026-12-10). The
 *  master's modules can only switch it off. */
export function setModuleAutoGain(p: Project, trackId: string, moduleId: string, on: boolean): Edit {
  return withModule(p, trackId, moduleId, (m) => {
    if (m.kind !== "eq" && m.kind !== "comp") return m;
    if (on && trackId === MASTER_HOST && m.autoGain !== true) return MASTER_AUTO_GAIN_WHY;
    if ((m.autoGain === true) === on) return m;
    const { autoGain: _a, ...rest } = m;
    return on ? { ...rest, autoGain: true } : rest;
  });
}

export function removeModule(p: Project, trackId: string, moduleId: string): Edit {
  if (!findStrip(p, trackId)) return withHost(p, trackId, (ms) => (ms.some((m) => m.id === moduleId) ? ms.filter((m) => m.id !== moduleId) : "That module is no longer there."));
  return withTrack(p, trackId, (t) => (t.modules.some((m) => m.id === moduleId) ? { ...t, modules: t.modules.filter((m) => m.id !== moduleId) } : "That module is no longer on this strip."));
}

export function setModuleBypass(p: Project, trackId: string, moduleId: string, bypass: boolean): Edit {
  return withModule(p, trackId, moduleId, (m) => (m.bypass === bypass ? m : { ...m, bypass }));
}

/** Move a module to position `to` among the added modules (owner's decision, 2026-12-06). */
export function moveModule(p: Project, trackId: string, moduleId: string, to: number): Edit {
  return withTrack(p, trackId, (t, aux) => {
    const from = t.modules.findIndex((m) => m.id === moduleId);
    if (from < 0) return "That module is no longer on this strip.";
    if (!Number.isInteger(to) || to < 0 || to >= t.modules.length) return `A module can go in positions 1 to ${t.modules.length}.`;
    if (to === from) return t;
    const modules = t.modules.slice();
    const [m] = modules.splice(from, 1);
    modules.splice(to, 0, m!);
    // What renders over the whole strip runs before the live modules, so it is drawn before them:
    // an aux's Reverb, Chorus, Delay and Bloom, a channel's Chorus and Delay. Every one of them
    // comes before every live module (a bug scan of revision 8 found only the first was checked).
    const first = (x: Module) => (aux ? isRendered(x) : CHANNEL_RENDERED.includes(x.kind));
    const live = modules.findIndex((x) => !first(x));
    if (live >= 0 && modules.slice(live).some(first)) return aux ? "On an aux, Reverb, Chorus, Delay and Bloom render first, over the whole song: EQ, Compressor and Saturation come after them." : "On a channel, Chorus and Delay render first, over all its clips: the other modules come after them.";
    return { ...t, modules };
  });
}

export function checkBand(b: EqBand): string | null {
  const kinds: readonly BandKind[] = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"];
  if (!kinds.includes(b.kind)) return `"${b.kind}" is not a band shape.`;
  if (!(b.freq >= EQ_MIN_HZ && b.freq <= EQ_MAX_HZ)) return `A band's frequency goes from ${EQ_MIN_HZ} Hz to ${EQ_MAX_HZ / 1000} kHz.`;
  if (!(b.q >= EQ_Q[0] && b.q <= EQ_Q[1])) return `A band's width (Q) goes from ${EQ_Q[0]} to ${EQ_Q[1]}.`;
  if (!(Math.abs(b.gainDb) <= EQ_MAX_DB)) return `A band's gain goes from −${EQ_MAX_DB} to +${EQ_MAX_DB} dB.`;
  if (b.place !== undefined && !["stereo", "mid", "side", "left", "right"].includes(b.place)) return "A point acts on Stereo, Mid, Side, Left or Right.";
  if (b.slope !== undefined) {
    if (b.kind !== "lowpass" && b.kind !== "highpass") return "Only a low or high cut has a slope.";
    if (b.slope !== 12 && b.slope !== 24 && b.slope !== 48) return "A cut's slope is 12, 24 or 48 dB per octave.";
  }
  const d = b.dynamic;
  if (d) {
    if (b.kind === "lowpass" || b.kind === "highpass") return "A cut has no gain to move, so it stays static.";
    if (d.dir !== "louder" && d.dir !== "quieter") return "A dynamic point moves while its band is louder or quieter than its threshold.";
    if (!(d.thresholdDb >= EQ_THRESHOLD[0] && d.thresholdDb <= EQ_THRESHOLD[1])) return `A threshold goes from ${EQ_THRESHOLD[0]} to ${EQ_THRESHOLD[1]} dB.`;
    if (!(Math.abs(d.rangeDb) <= EQ_RANGE_DB)) return `A range goes from −${EQ_RANGE_DB} to +${EQ_RANGE_DB} dB.`;
    if (d.ratio !== undefined && !(d.ratio >= EQ_DYN.ratio[0] && d.ratio <= EQ_DYN.ratio[1])) return `A ratio goes from ${EQ_DYN.ratio[0]}:1 to ${EQ_DYN.ratio[1]}:1.`;
    if (d.kneeDb !== undefined && !(d.kneeDb >= EQ_DYN.knee[0] && d.kneeDb <= EQ_DYN.knee[1])) return `A knee goes from ${EQ_DYN.knee[0]} to ${EQ_DYN.knee[1]} dB.`;
    if (d.attackMs !== undefined && !(d.attackMs >= EQ_DYN.attack[0] && d.attackMs <= EQ_DYN.attack[1])) return `Attack goes from ${EQ_DYN.attack[0]} to ${EQ_DYN.attack[1]} ms.`;
    if (d.releaseMs !== undefined && !(d.releaseMs >= EQ_DYN.release[0] && d.releaseMs <= EQ_DYN.release[1])) return `Release goes from ${EQ_DYN.release[0]} to ${EQ_DYN.release[1]} ms.`;
    if (d.detect !== undefined && d.detect !== "peak" && d.detect !== "rms") return "A dynamic point detects peak or RMS.";
    if (d.listenHz !== undefined && !(d.listenHz >= EQ_MIN_HZ && d.listenHz <= EQ_MAX_HZ)) return `A point listens to a frequency from ${EQ_MIN_HZ} Hz to ${EQ_MAX_HZ / 1000} kHz.`;
  }
  return null;
}

/** The Graph EQ artifact's dynamic settings: their ranges and a new dynamic point's values
 *  (ratio 3:1, knee 6 dB, attack 10 ms, release 120 ms, peak, Range −4 dB, threshold −40 dB until
 *  the automatic one arrives). */
export const EQ_DYN = { ratio: [1.5, 20], knee: [0, 24], attack: [0.1, 200], release: [5, 2_000] } as const;
/** A band's Q: wide enough for the artifact's widths, 0.05 to 6 octaves (Q 28.9 to 0.13). */
export const EQ_Q: readonly [number, number] = [0.1, 30];
export const EQ_DYN_DEFAULT: BandDynamic = { dir: "louder", thresholdDb: -40, rangeDb: -4, ratio: 3, kneeDb: 6, attackMs: 10, releaseMs: 120, detect: "peak" };

/** A dynamic point's threshold and range: the Graph EQ artifact's (−100 to 0 dB on its meter,
 *  an Amount of up to 24 dB). The Master EQ keeps its own (p. 75). */
export const EQ_THRESHOLD: readonly [number, number] = [-100, 0];
export const EQ_RANGE_DB = 24;

/** Replace the EQ's bands (add, move, widen or delete a point). */
export function setEqBands(p: Project, trackId: string, moduleId: string, bands: readonly EqBand[]): Edit {
  if (bands.length > EQ_MAX_BANDS) return refuse(`An EQ holds at most ${EQ_MAX_BANDS} points.`);
  for (const b of bands) {
    const bad = checkBand(b);
    if (bad) return refuse(bad);
  }
  return withModule(p, trackId, moduleId, (m) => (m.kind === "eq" ? { ...m, bands } : "That module is not an EQ."));
}

/** Replace the compressor's curve. The end anchors stay at the edges, and the curve stays a
 *  rising function of the input (p. 49, "Constraints"). */
export function setCurve(p: Project, trackId: string, moduleId: string, nodes: readonly CurveNode[]): Edit {
  if (nodes.length < 2) return refuse("The curve keeps its two end points.");
  if (nodes.length > CURVE_MAX_NODES) return refuse(`The curve holds at most ${CURVE_MAX_NODES} points.`);
  if (nodes[0]!.in !== CURVE_MIN || nodes[nodes.length - 1]!.in !== CURVE_MAX) return refuse("The end points stay at the left and right edges.");
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (!Number.isFinite(n.in) || !Number.isFinite(n.out) || n.out < CURVE_MIN - 30 || n.out > CURVE_MAX + 30) return refuse("A point must stay on the graph.");
    if (i > 0 && n.in <= nodes[i - 1]!.in) return refuse("Points cannot pass their neighbours.");
    if (i > 0 && n.out < nodes[i - 1]!.out) return refuse("The curve must keep rising, so louder input never comes out quieter.");
  }
  return withModule(p, trackId, moduleId, (m) => (m.kind !== "comp" ? "That module is not a compressor." : m.design === "loom" ? "This compressor has no curve of points: its threshold, ratio and knee shape it." : { ...m, nodes }));
}

export function setCompTiming(p: Project, trackId: string, moduleId: string, patch: Partial<Pick<CompCurve, "attackMs" | "releaseMs" | "outDb" | "measure">>): Edit {
  if (patch.attackMs !== undefined && !(patch.attackMs >= 0 && patch.attackMs <= 500)) return refuse("Attack goes from 0 to 500 ms.");
  if (patch.releaseMs !== undefined && !(patch.releaseMs >= 1 && patch.releaseMs <= 5000)) return refuse("Release goes from 1 to 5000 ms.");
  if (patch.outDb !== undefined && !(Math.abs(patch.outDb) <= 24)) return refuse("Output gain goes from −24 to +24 dB.");
  return withModule(p, trackId, moduleId, (m) => (m.kind !== "comp" ? "That module is not a compressor." : m.design === "loom" ? "That setting belongs to the older curve compressor." : { ...m, ...patch }));
}

/** The LUFS compressor and gate's settings (owner's artifact, 2026-12-10). */
export type CompLoomSettings = Omit<CompLoomModule, "id" | "kind" | "bypass" | "design" | "autoGain">;

/** The artifact's defaults. */
export const COMP_LOOM_DEFAULTS: CompLoomSettings = {
  threshold: -24, ratio: 3, knee: 8, kneeQ: 2, attackMs: 30, releaseMs: 250, lookaheadMs: 20,
  gate: { threshold: -50, range: 30, knee: 3, attackMs: 10, releaseMs: 300 },
  windowMs: 200, detector: "loudness", mix: 1, makeupDb: 0,
};

/** The lowest measuring window for a detector: the artifact's 50 ms for loudness, 1 ms for RMS
 *  and peak (owner's notes, 2026-12-09). */
export function compWindowMin(detector: CompLoomModule["detector"]): number {
  return detector === "loudness" ? 50 : 1;
}

/** Why the LUFS compressor's settings cannot be kept, or null (the artifact's ranges). */
export function checkCompLoom(m: CompLoomSettings): string | null {
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  if (!within(m.threshold, -60, 0)) return "The threshold goes from −60 to 0.";
  if (!within(m.ratio, 1, 20)) return "The ratio goes from 1:1 to 20:1.";
  if (!within(m.knee, 0, 24)) return "The knee goes from 0 to 24 LU.";
  if (!within(m.kneeQ, 1, 4)) return "Knee Q goes from 1 to 4.";
  if (!within(m.attackMs, 0, 300)) return "Attack goes from 0 to 300 ms.";
  if (!within(m.releaseMs, 5, 1500)) return "Release goes from 5 to 1500 ms.";
  if (!(Number.isInteger(m.lookaheadMs) && within(m.lookaheadMs, 0, 100))) return "Lookahead goes from 0 to 100 ms, in whole milliseconds.";
  if (!within(m.gate.threshold, -80, -20)) return "The gate's threshold goes from −80 to −20.";
  if (!within(m.gate.range, 0, 80)) return "The gate's range goes from 0 to 80 dB.";
  if (!within(m.gate.knee, 0, 12)) return "The gate's knee goes from 0 to 12 LU.";
  if (!within(m.gate.attackMs, 0, 200)) return "The gate opens in 0 to 200 ms.";
  if (!within(m.gate.releaseMs, 5, 2000)) return "The gate closes in 5 to 2000 ms.";
  if (!["loudness", "rms", "peak"].includes(m.detector)) return "The compressor reads loudness, RMS or peak.";
  const lo = compWindowMin(m.detector);
  if (!(Number.isInteger(m.windowMs) && within(m.windowMs, lo, 400))) return `The measuring window goes from ${lo} to 400 ms, in whole milliseconds.`;
  if (!within(m.mix, 0, 1)) return "Dry/wet goes from 0 to 100%.";
  if (!within(m.makeupDb, -12, 18)) return "Manual makeup goes from −12 to +18 dB.";
  return null;
}

/** Some of the LUFS compressor and gate's settings, the gate's among them. */
export type CompLoomPatch = Partial<Omit<CompLoomSettings, "gate">> & { readonly gate?: Partial<CompGate> };

/** Change the LUFS compressor and gate's settings: one step. A new detector keeps the measuring
 *  window where its range allows (loudness rounds it to the artifact's 50 ms steps). The Master
 *  Compressor reads loudness only. */
export function setCompLoom(p: Project, hostId: string, moduleId: string, patch: CompLoomPatch): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "comp") return "That module is not a compressor.";
    if (m.design !== "loom") return "This compressor is the older curve, from before format 27.";
    if (hostId === MASTER_HOST && patch.detector !== undefined && patch.detector !== "loudness") return "The Master Compressor reads loudness only: RMS and peak are for channels and group buses.";
    let next: CompLoomModule = { ...m, ...patch, gate: { ...m.gate, ...patch.gate } };
    if (patch.detector !== undefined && patch.detector !== m.detector && patch.windowMs === undefined) {
      const w = next.detector === "loudness" ? Math.min(400, Math.max(50, Math.round(next.windowMs / 50) * 50)) : next.windowMs;
      next = { ...next, windowMs: w };
    }
    return checkCompLoom(next) ?? next;
  });
}

export function setReverb(p: Project, trackId: string, moduleId: string, patch: Partial<Pick<ReverbModule, "decayS" | "density" | "predelayMs" | "mix">>): Edit {
  if (patch.decayS !== undefined && !(patch.decayS >= 0.3 && patch.decayS <= 20)) return refuse("Decay goes from 0.3 to 20 s.");
  if (patch.density !== undefined && !(patch.density >= 0 && patch.density <= 1)) return refuse("Density goes from 0 to 100 %.");
  if (patch.mix !== undefined && !(patch.mix >= 0 && patch.mix <= 1)) return refuse("Mix goes from 0 to 100 %.");
  return withModule(p, trackId, moduleId, (m) => {
    if (m.kind !== "reverb") return "That module is not a reverb.";
    const lo = m.quad ? QUAD_PREDELAY_MIN : 0;
    if (patch.predelayMs !== undefined && !(patch.predelayMs >= lo && patch.predelayMs <= 500)) return `Pre-delay goes from ${lo === 0 ? "0" : "−200"} to 500 ms.`;
    return { ...m, ...patch };
  });
}

/** A new Reverb's four engines: the demo's starting settings, the puck in the centre. */
export const QUAD_DEFAULT: ReverbQuad = {
  x: 0.5,
  y: 0.5,
  size: 0,
  tone: 0,
  mute: [false, false, false, false],
  solo: [false, false, false, false],
  room: { size: 0.5, absorb: 45, spread: 50, sx: 0.25, sy: 0.5, lx: 0.72, ly: 0.5 },
  plate: { spring: false, decayS: 1.7, tone: 0.2, splash: 0.3, colour: 0.4, dx: 0.3, dy: 0.35, px: 0.7, py: 0.65 },
  space: { lib: "church", stretch: 1, tone: 0, swell: 0 },
};
/** Reverb's engines, in the puck's corner order. */
export const QUAD_ENGINES = ["Room", "Hall", "Plate", "Space"] as const;
export const QUAD_SPACES: readonly ReverbSpace[] = ["stairwell", "church", "tunnel", "tiled", "cave"];
export const QUAD_PREDELAY_MIN = -200;

const inRange = (v: unknown, lo: number, hi: number): boolean => typeof v === "number" && v >= lo && v <= hi;

/** Why the four engines' settings cannot be held, or null. */
export function checkQuad(q: ReverbQuad): string | null {
  if (!inRange(q.x, 0, 1) || !inRange(q.y, 0, 1)) return "The puck stays inside its square.";
  if (!inRange(q.size, -1, 1)) return "Size goes from −100 to +100 %.";
  if (!inRange(q.tone, -1, 1)) return "Tone goes from −100 to +100 %.";
  if (q.mute.length !== 4 || q.solo.length !== 4 || ![...q.mute, ...q.solo].every((b) => typeof b === "boolean")) return "Each of the four engines has one mute and one solo.";
  const r = q.room;
  if (!inRange(r.size, 0, 1)) return "Room size goes from 0 to 100 %.";
  if (!inRange(r.absorb, 0, 100)) return "Absorb goes from 0 to 100 %.";
  if (!inRange(r.spread, 0, 100)) return "Spread goes from 0 to 100 %.";
  if (![r.sx, r.sy, r.lx, r.ly].every((v) => inRange(v, 0, 1))) return "The source and the listener stay inside the room.";
  const pl = q.plate;
  if (typeof pl.spring !== "boolean") return "The plate is a plate or a spring.";
  if (!inRange(pl.decayS, 0.3, 8)) return "Plate decay goes from 0.3 to 8 s.";
  if (!inRange(pl.tone, -1, 1)) return "Plate tone goes from −100 to +100 %.";
  if (!inRange(pl.splash, 0, 1) || !inRange(pl.colour, 0, 1)) return "Splash and Colour go from 0 to 100 %.";
  if (![pl.dx, pl.dy, pl.px, pl.py].every((v) => inRange(v, 0, 1))) return "The drive and the pickup stay on the plate.";
  const sp = q.space;
  if (!QUAD_SPACES.includes(sp.lib)) return "That captured space is not in the library.";
  if (!inRange(sp.stretch, 0.5, 2)) return "Stretch goes from 0.5 to 2 times.";
  if (!inRange(sp.tone, -1, 1)) return "Space tone goes from −100 to +100 %.";
  if (!inRange(sp.swell, 0, 1)) return "Swell goes from 0 to 100 %.";
  return null;
}

/** Change the four engines' settings: one undo step. Refused, and nothing changed, when a value
 *  is out of range or the module is the plain Hall. */
export function setReverbQuad(p: Project, trackId: string, moduleId: string, quad: ReverbQuad): Edit {
  const why = checkQuad(quad);
  if (why) return refuse(why);
  return withModule(p, trackId, moduleId, (m) => (m.kind !== "reverb" ? "That module is not a reverb." : !m.quad ? (m.quadReverb ? "This Reverb is the Quad Reverb, not the four engines with a puck." : "This reverb is the Hall alone, from an older project.") : { ...m, quad }));
}

/** The window length of the compressor's detector: loudness over 400 ms or 3 s (BS.1770), RMS
 *  or peak over the window its name gives. */
export function measureWindowMs(m: Pick<CompCurve, "measure">): number {
  if (m.measure === "momentary") return 400;
  if (m.measure === "short-term") return 3_000;
  return Number(m.measure.slice(m.measure.indexOf("-") + 1));
}

/** What the compressor's detector reads: loudness (LUFS), RMS or peak (dBFS). */
export function measureDetector(m: Pick<CompCurve, "measure">): "loudness" | "rms" | "peak" {
  return m.measure.startsWith("rms") ? "rms" : m.measure.startsWith("peak") ? "peak" : "loudness";
}

/** The detector's unit, for the curve's axes. */
export function compUnit(m: CompModule): "LUFS" | "dBFS" {
  if (m.design === "loom") return m.detector === "loudness" ? "LUFS" : "dBFS";
  return measureDetector(m) === "loudness" ? "LUFS" : "dBFS";
}

/** The detector in words, for the window's menu. */
export function measureName(x: CompMeasure): string {
  if (x === "momentary") return "Loudness, momentary (400 ms)";
  if (x === "short-term") return "Loudness, short-term (3 s)";
  const ms = measureWindowMs({ measure: x });
  return `${x.startsWith("rms") ? "RMS" : "Peak"} over ${ms} ms`;
}

/** What a tile holds when its settings are copied to another strip (owner's request, 2026-12-07;
 *  the grammar's "Option copies"). */
export type TileKey = "utility" | "pan" | { readonly module: string };

/** What a copy of a module takes along. Smart-rider's written gains belong to its own channel's
 *  audio, so a copy starts in Write and reads its new channel. */
function copied(m: Module): Module {
  if (m.kind !== "rider" || !m.smart) return m;
  const { written: _gone, ...smart } = m.smart;
  return { ...m, smart: { ...smart, mode: "write" } };
}

/**
 * Copy one tile's settings from a strip to another. Utility and Pan copy their values. A module
 * replaces the settings of the target's first module of the same kind, keeping that module's id
 * and place; without one, a copy is added at its default place. Returns the new or changed id.
 */
export function copyTile(p: Project, fromId: string, key: TileKey, toId: string): Edit {
  if (fromId === toId) return refuse("Drop it on another strip to copy it there.");
  const from = findStrip(p, fromId);
  const to = findStrip(p, toId);
  if (!from || !to) return refuse("That strip is no longer in the project.");
  if (key === "utility") return withTrack(p, toId, (t) => (t.utility.db === from.strip.utility.db && t.utility.bypass === from.strip.utility.bypass ? "That strip already has these Utility settings." : { ...t, utility: { ...from.strip.utility } }));
  if (key === "pan") return withTrack(p, toId, (t) => (t.pan === from.strip.pan ? "That strip is already panned the same." : { ...t, pan: from.strip.pan }));
  const m = from.strip.modules.find((x) => x.id === key.module);
  if (!m) return refuse("That module is no longer on its strip.");
  if (!modulesFor(to.aux, to.group).includes(m.kind)) return refuse(to.aux ? `An aux holds Reverb, EQ, Compressor and Saturation; ${MODULE_NAMES[m.kind]} goes on a channel.` : to.group ? `A group bus holds EQ, Compressor and Saturation; ${MODULE_NAMES[m.kind]} goes on its channels.` : "In this version Reverb goes on an aux, not on a channel.");
  const same = to.strip.modules.find((x) => x.kind === m.kind);
  if (same) {
    const { id: _id, ...settings } = copied(m);
    const next = { ...(m.kind === "rider" ? {} : same), ...settings, id: same.id } as Module;
    if (JSON.stringify(next) === JSON.stringify(same)) return refuse(`${to.strip.name}'s ${MODULE_NAMES[m.kind]} already has these settings.`);
    const r = withModule(p, toId, same.id, () => next);
    return r.ok ? done(r.project, same.id) : r;
  }
  const added = addModule(p, toId, m.kind);
  if (!added.ok) return added;
  const { id: _id, ...settings } = copied(m);
  const r = withModule(added.project, toId, added.id!, (x) => ({ ...(m.kind === "rider" ? {} : x), ...settings, id: x.id }) as Module);
  return r.ok ? done(r.project, added.id!) : r;
}

// ---- The EQ's Sweep (design chat p. 110, owner): move a narrow cut along the frequencies and
// hear what it would remove, without setting a point; then make it a static or dynamic cut. ----

/** The Graph EQ demo's sweep: width in octaves, depth in dB, and its starting place. */
export const SWEEP_WIDTH: readonly [number, number] = [0.06, 1];
export const SWEEP_DEPTH: readonly [number, number] = [2, 18];
export const SWEEP_DEFAULT = { freq: 2_500, widthOct: 0.15, depthDb: 9 } as const;

export interface EqSweep {
  readonly strip: string;
  readonly module: string;
  readonly freq: number;
  readonly widthOct: number;
  readonly depthDb: number;
  /** "difference": only what the cut removes; "cut": the sound with the cut. */
  readonly mode: "difference" | "cut";
}

/** A bandwidth in octaves as a bell's Q (the RBJ relation the demo uses). */
export function qOfOctaves(w: number): number {
  return 1 / (2 * Math.sinh((Math.LN2 / 2) * w));
}

/** The point a sweep stands for: a static cut, or a dynamic one that cuts by the depth only while
 *  its band is louder than the demo's starting threshold (−40 dB). */
export function sweepPoint(s: Pick<EqSweep, "freq" | "widthOct" | "depthDb">, kind: "static" | "dynamic", thresholdDb = -40): EqBand {
  const q = Math.round(Math.min(EQ_Q[1], Math.max(EQ_Q[0], qOfOctaves(s.widthOct))) * 100) / 100;
  const freq = Math.round(Math.min(EQ_MAX_HZ, Math.max(EQ_MIN_HZ, s.freq)));
  // The Graph EQ artifact's dynamic cut: RMS, 4 ms attack, 120 ms release, 3:1, a 6 dB knee, at
  // the automatic threshold when the window has one (−40 dB until then).
  return kind === "static"
    ? { kind: "peaking", freq, q, gainDb: -s.depthDb, on: true }
    : { kind: "peaking", freq, q, gainDb: 0, on: true, dynamic: { dir: "louder", thresholdDb, rangeDb: -s.depthDb, ratio: 3, kneeDb: 6, attackMs: 4, releaseMs: 120, detect: "rms" } };
}

/** The project as the sweep is heard: the swept EQ with the narrow cut added last (the engine
 *  keeps a ninth band for it). A bypassed EQ sweeps the original (the cut alone). Never kept. */
export function withSweep(p: Project, s: EqSweep): Project {
  const put = (t: Track): Track => ({
    ...t,
    modules: t.modules.map((m) => (m.id === s.module && m.kind === "eq" ? { ...m, bypass: false, bands: [...(m.bypass ? [] : m.bands), { kind: "peaking" as const, freq: s.freq, q: qOfOctaves(s.widthOct), gainDb: -s.depthDb, on: true }] } : m)),
  });
  const at = (t: Track) => (t.id === s.strip ? put(t) : t);
  return { ...p, tracks: p.tracks.map(at), auxes: p.auxes.map(at), ...(p.groups ? { groups: p.groups.map(at) } : {}) };
}

/** Add the swept cut to the EQ as a point (one step). */
export function commitSweep(p: Project, s: EqSweep, kind: "static" | "dynamic", thresholdDb?: number): Edit {
  const t = allStrips(p).find((x) => x.id === s.strip);
  const m = t?.modules.find((x) => x.id === s.module);
  if (!t || !m || m.kind !== "eq") return refuse("That EQ is no longer on this strip.");
  if (m.bands.length >= EQ_MAX_BANDS) return refuse(`An EQ holds at most ${EQ_MAX_BANDS} points, so the cut cannot be added. Remove a point first.`);
  return setEqBands(p, t.id, m.id, [...m.bands, sweepPoint(s, kind, thresholdDb)]);
}

/** Switch the EQ between its two settings (the Graph EQ artifact's A and B, X in its window):
 *  one step. Setting B starts as a copy of A the first time it is chosen. */
export function switchEqSetting(p: Project, trackId: string, moduleId: string): Edit {
  return withModule(p, trackId, moduleId, (m) => {
    if (m.kind !== "eq") return "That module is not an EQ.";
    const { other, setting, ...rest } = m;
    return { ...rest, bands: other ?? m.bands, other: m.bands, ...(setting ? {} : { setting: "B" as const }) };
  });
}

/** One of the Graph EQ artifact's presets: its name, what it does, and its points. A point whose
 *  threshold is "auto" takes the automatic one (the band's 75th percentile) when it is applied. */
export interface EqPreset {
  readonly id: string;
  readonly name: string;
  readonly tip: string;
  readonly points: readonly (Omit<EqBand, "dynamic"> & { readonly dynamic?: Omit<BandDynamic, "thresholdDb"> & { readonly thresholdDb: number | "auto" } })[];
}

const shelfQ = 0.71;
/** The Graph EQ artifact's seven presets, in its order, with its words and its points. */
export const EQ_PRESETS: readonly EqPreset[] = [
  { id: "warmer", name: "Warmer", tip: "More body and weight, a softer top", points: [
    { kind: "lowshelf", freq: 150, q: shelfQ, gainDb: 2.5, on: true },
    { kind: "peaking", freq: 3_500, q: qOfOctaves(1.5), gainDb: -1.5, on: true },
    { kind: "highshelf", freq: 10_000, q: shelfQ, gainDb: -2, on: true },
  ] },
  { id: "brighter", name: "Brighter", tip: "More air and clarity", points: [
    { kind: "highshelf", freq: 7_500, q: shelfQ, gainDb: 3, on: true },
    { kind: "peaking", freq: 3_000, q: qOfOctaves(1.5), gainDb: 1.5, on: true },
  ] },
  { id: "muddy", name: "Less muddy", tip: "Clears the low mids and the rumble underneath", points: [
    { kind: "peaking", freq: 250, q: qOfOctaves(1.3), gainDb: -4, on: true },
    { kind: "highpass", freq: 32, q: shelfQ, gainDb: 0, on: true, slope: 24 },
  ] },
  { id: "harsh", name: "Tame the harshness", tip: "Turns the 3 kHz area down only when it gets loud", points: [
    { kind: "peaking", freq: 3_300, q: qOfOctaves(0.6), gainDb: 0, on: true, dynamic: { ...EQ_DYN_DEFAULT, rangeDb: -6, thresholdDb: "auto", ratio: 4 } },
  ] },
  { id: "tight", name: "Tighten the low end", tip: "Makes everything below 100 Hz mono, so the bass stays solid in mono", points: [
    { kind: "highpass", freq: 100, q: shelfQ, gainDb: 0, on: true, slope: 24, place: "side" },
  ] },
  { id: "focus", name: "Centre the bass", tip: "A little more weight in the middle, a little less at the sides (Mid +2 dB, Side −2 dB)", points: [
    { kind: "lowshelf", freq: 160, q: shelfQ, gainDb: 2, on: true, place: "mid" },
  ] },
  { id: "open", name: "Open up the top", tip: "More width in the highs: a little less in the middle, a little more at the sides (Mid −2 dB, Side +2 dB)", points: [
    { kind: "highshelf", freq: 7_000, q: shelfQ, gainDb: -2, on: true, place: "mid" },
  ] },
];

/** A preset's points, each "auto" threshold given by `auto` (or −40 dB, the artifact's start). */
export function presetPoints(preset: EqPreset, auto?: (b: EqBand) => number | null): EqBand[] {
  return preset.points.map((x) => {
    if (!x.dynamic) return x as EqBand;
    const { thresholdDb, ...d } = x.dynamic;
    const b: EqBand = { ...x, dynamic: { ...d, thresholdDb: -40 } };
    const t = thresholdDb === "auto" ? (auto?.(b) ?? -40) : thresholdDb;
    return { ...b, dynamic: { ...b.dynamic!, thresholdDb: t } };
  });
}

/** "Tighten the low end": a Side low cut at 24 dB per octave whose frequency moves from 40 to
 *  300 Hz (the artifact's slider), 100 Hz to start. */
export const EQ_TIGHT: readonly [number, number] = [40, 300];
export const tightIndex = (bands: readonly EqBand[]): number => bands.findIndex((b) => b.kind === "highpass" && b.place === "side");

/** The artifact's automatic threshold: the band's level at its 75th percentile, to 0.5 dB. */
export function autoThreshold(levels: Float32Array): number | null {
  if (levels.length === 0) return null;
  const s = Float32Array.from(levels).sort();
  const v = s[Math.min(s.length - 1, Math.max(0, Math.floor(0.75 * s.length)))]!;
  return Math.min(EQ_THRESHOLD[1], Math.max(EQ_THRESHOLD[0], Math.round(v * 2) / 2));
}
