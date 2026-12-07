// Edits on the Desk (docs/spec/rooms/desk.md; draft pp. 12–13, 40, 42–50). Each is a pure
// function from a project to an Edit, so every change is one named undo step and a refusal says
// why and changes nothing. Ranges the draft leaves open are logged in docs/spec/gaps.md.
import { addTrack } from "./edits.ts";
import { bump, done, refuse, replaceTrack, takeId, type BandKind, type CompModule, type CurveNode, type Edit, type EqBand, type EqModule, type Module, type Project, type Track } from "./model.ts";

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
export const EQ_MAX_DB = 18;
export const EQ_MAX_BANDS = 8;
export const CURVE_MAX_NODES = 8;

/** The drawn default order of added modules (the Desk demo's ORDER). */
const DEFAULT_ORDER: readonly Module["kind"][] = ["eq", "comp"];

export const MODULE_NAMES: Readonly<Record<Module["kind"], string>> = { eq: "EQ", comp: "Compressor" };

export function dbToGain(db: number): number {
  return db <= FADER_MIN_DB ? 0 : 10 ** (db / 20);
}

export function gainToDb(g: number): number {
  return g <= 0 ? FADER_MIN_DB : Math.max(FADER_MIN_DB, 20 * Math.log10(g));
}

function withTrack(p: Project, trackId: string, change: (t: Track) => Track | string): Edit {
  const ti = p.tracks.findIndex((t) => t.id === trackId);
  if (ti < 0) return refuse("That strip is no longer in the project.");
  const next = change(p.tracks[ti]!);
  if (typeof next === "string") return refuse(next);
  if (next === p.tracks[ti]) return refuse("Nothing changed.");
  return done(bump(replaceTrack(p, ti, next)));
}

function withModule(p: Project, trackId: string, moduleId: string, change: (m: Module, t: Track) => Module | string): Edit {
  return withTrack(p, trackId, (t) => {
    const i = t.modules.findIndex((m) => m.id === moduleId);
    if (i < 0) return "That module is no longer on this strip.";
    const next = change(t.modules[i]!, t);
    if (typeof next === "string") return next;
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

/** Remove a strip and its clips (the × on hover, p. 12). Undo brings both back. */
export function removeChannel(p: Project, trackId: string): Edit {
  if (!p.tracks.some((t) => t.id === trackId)) return refuse("That strip is no longer in the project.");
  return done(bump({ ...p, tracks: p.tracks.filter((t) => t.id !== trackId) }));
}

export function renameChannel(p: Project, trackId: string, name: string): Edit {
  const n = name.trim();
  if (n === "") return refuse("A strip needs a name. Type at least one letter.");
  if (n.length > 40) return refuse("A strip's name can be at most 40 characters.");
  return withTrack(p, trackId, (t) => (t.name === n ? t : { ...t, name: n }));
}

export function setFaderDb(p: Project, trackId: string, db: number): Edit {
  const bad = finite("The fader level", db);
  if (bad) return refuse(bad);
  if (db < FADER_MIN_DB || db > FADER_MAX_DB) return refuse(`The fader goes from −∞ to +${FADER_MAX_DB} dB.`);
  const gain = dbToGain(db);
  return withTrack(p, trackId, (t) => (t.gain === gain ? t : { ...t, gain }));
}

export function setPan(p: Project, trackId: string, pan: number): Edit {
  const bad = finite("The pan", pan);
  if (bad) return refuse(bad);
  if (pan < -1 || pan > 1) return refuse("Pan goes from full left (−100) to full right (+100).");
  return withTrack(p, trackId, (t) => (t.pan === pan ? t : { ...t, pan }));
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

function freshModule(id: string, kind: Module["kind"]): Module {
  if (kind === "eq") return { id, kind, bypass: false, bands: [] } satisfies EqModule;
  return { id, kind, bypass: false, nodes: [{ in: CURVE_MIN, out: CURVE_MIN }, { in: CURVE_MAX, out: CURVE_MAX }], attackMs: 10, releaseMs: 100, outDb: 0, measure: "momentary" } satisfies CompModule;
}

/** Add a module at its drawn default position: after the modules that come before it in the default order. */
export function addModule(p: Project, trackId: string, kind: Module["kind"]): Edit {
  if (!DEFAULT_ORDER.includes(kind)) return refuse(`"${kind}" is not a module that can be added yet.`);
  const ti = p.tracks.findIndex((t) => t.id === trackId);
  if (ti < 0) return refuse("That strip is no longer in the project.");
  const [id, q] = takeId(p, "m");
  const track = q.tracks[ti]!;
  const rank = DEFAULT_ORDER.indexOf(kind);
  let at = 0;
  track.modules.forEach((m, i) => {
    if (DEFAULT_ORDER.indexOf(m.kind) <= rank) at = i + 1;
  });
  const modules = [...track.modules.slice(0, at), freshModule(id, kind), ...track.modules.slice(at)];
  return done(bump(replaceTrack(q, ti, { ...track, modules })), id);
}

export function removeModule(p: Project, trackId: string, moduleId: string): Edit {
  return withTrack(p, trackId, (t) => (t.modules.some((m) => m.id === moduleId) ? { ...t, modules: t.modules.filter((m) => m.id !== moduleId) } : "That module is no longer on this strip."));
}

export function setModuleBypass(p: Project, trackId: string, moduleId: string, bypass: boolean): Edit {
  return withModule(p, trackId, moduleId, (m) => (m.bypass === bypass ? m : { ...m, bypass }));
}

/** Move a module to position `to` among the added modules (owner's decision, 2026-12-06). */
export function moveModule(p: Project, trackId: string, moduleId: string, to: number): Edit {
  return withTrack(p, trackId, (t) => {
    const from = t.modules.findIndex((m) => m.id === moduleId);
    if (from < 0) return "That module is no longer on this strip.";
    if (!Number.isInteger(to) || to < 0 || to >= t.modules.length) return `A module can go in positions 1 to ${t.modules.length}.`;
    if (to === from) return t;
    const modules = t.modules.slice();
    const [m] = modules.splice(from, 1);
    modules.splice(to, 0, m!);
    return { ...t, modules };
  });
}

function checkBand(b: EqBand): string | null {
  const kinds: readonly BandKind[] = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"];
  if (!kinds.includes(b.kind)) return `"${b.kind}" is not a band shape.`;
  if (!(b.freq >= EQ_MIN_HZ && b.freq <= EQ_MAX_HZ)) return `A band's frequency goes from ${EQ_MIN_HZ} Hz to ${EQ_MAX_HZ / 1000} kHz.`;
  if (!(b.q >= 0.1 && b.q <= 18)) return "A band's width (Q) goes from 0.1 to 18.";
  if (!(Math.abs(b.gainDb) <= EQ_MAX_DB)) return `A band's gain goes from −${EQ_MAX_DB} to +${EQ_MAX_DB} dB.`;
  return null;
}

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
  return withModule(p, trackId, moduleId, (m) => (m.kind === "comp" ? { ...m, nodes } : "That module is not a compressor."));
}

export function setCompTiming(p: Project, trackId: string, moduleId: string, patch: Partial<Pick<CompModule, "attackMs" | "releaseMs" | "outDb" | "measure">>): Edit {
  if (patch.attackMs !== undefined && !(patch.attackMs >= 0 && patch.attackMs <= 500)) return refuse("Attack goes from 0 to 500 ms.");
  if (patch.releaseMs !== undefined && !(patch.releaseMs >= 1 && patch.releaseMs <= 5000)) return refuse("Release goes from 1 to 5000 ms.");
  if (patch.outDb !== undefined && !(Math.abs(patch.outDb) <= 24)) return refuse("Output gain goes from −24 to +24 dB.");
  return withModule(p, trackId, moduleId, (m) => (m.kind === "comp" ? { ...m, ...patch } : "That module is not a compressor."));
}

/** The window length of the compressor's loudness input (BS.1770: 400 ms and 3 s). */
export function measureWindowMs(m: CompModule): number {
  return m.measure === "momentary" ? 400 : 3_000;
}
