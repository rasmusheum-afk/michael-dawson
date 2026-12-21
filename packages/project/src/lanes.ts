// Ridden lanes (docs/spec/modules/automation.md; draft pp. 78–79): the fader, the pan and each
// send. Hold A and click the control to create and arm its lane; move the fader while playing to
// ride it; when you stop, the pass becomes points, Detail sets how many to keep, Return keeps it
// as one step on that channel and Esc discards it. Each kept pass is a take on the lane.
import { FADER_MAX_DB, FADER_MIN_DB, findStrip, gainToDb } from "./desk.ts";
import { bump, done, refuse, takeId, type Edit, type Lane, type LanePoint, type LaneTarget, type Module, type Project, type Track } from "./model.ts";
import { paramSpec, paramValue, ridable, type ParamSpec } from "./params.ts";
import { samples } from "./samples.ts";

/** Which control a lane drives: the target, and for a send its aux. */
export interface LaneRef {
  readonly target: LaneTarget;
  readonly aux?: string;
  /** A parameter lane's module id and parameter path. */
  readonly module?: string;
  readonly param?: string;
}

/** A module parameter's lane reference. */
export const paramRef = (module: string, param: string): LaneRef => ({ target: "param", module, param });

export const FADER: LaneRef = { target: "fader" };
export const PAN: LaneRef = { target: "pan" };

/** A lane's key among a strip's controls: the strip id for its fader (so arming a fader is as
 *  before), `id:pan` for its pan and `id:send:aux` for a send. */
export function laneKey(stripId: string, ref: LaneRef): string {
  if (ref.target === "param") return `${stripId}:param:${ref.module ?? ""}:${ref.param ?? ""}`;
  return ref.target === "fader" ? stripId : ref.target === "pan" ? `${stripId}:pan` : `${stripId}:send:${ref.aux ?? ""}`;
}

export function parseLaneKey(key: string): { strip: string; ref: LaneRef } {
  const [strip, kind, aux, param] = key.split(":");
  if (kind === "param") return { strip: strip!, ref: paramRef(aux ?? "", param ?? "") };
  if (kind === "pan") return { strip: strip!, ref: PAN };
  if (kind === "send") return { strip: strip!, ref: { target: "send", aux: aux ?? "" } };
  return { strip: strip!, ref: FADER };
}

const same = (l: Lane, ref: LaneRef) => l.target === ref.target && (ref.target !== "send" || l.aux === ref.aux) && (ref.target !== "param" || (l.module === ref.module && l.param === ref.param));

/** A parameter lane's module and its parameter, found on the strip (or anywhere in the project). */
export function laneParam(where: Track | Project, ref: LaneRef): { module: Module; spec: ParamSpec } | null {
  if (ref.target !== "param") return null;
  const strips = "tracks" in where ? [...where.tracks, ...where.auxes, ...(where.groups ?? [])] : [where];
  for (const t of strips) {
    const m = t.modules.find((x) => x.id === ref.module);
    if (m) {
      const spec = paramSpec(m, ref.param ?? "");
      return spec ? { module: m, spec } : null;
    }
  }
  return null;
}

export function laneOf(t: Track, ref: LaneRef): Lane | null {
  return t.lanes.find((l) => same(l, ref)) ?? null;
}

export function faderLane(t: Track): Lane | null {
  return laneOf(t, FADER);
}

/** The points of a lane that play: its active pass, or none. */
export function lanePoints(t: Track, ref: LaneRef): readonly LanePoint[] {
  const l = laneOf(t, ref);
  return l && l.active >= 0 ? (l.passes[l.active] ?? []) : [];
}

/** The fader lane's points that play. */
export function activePoints(t: Track): readonly LanePoint[] {
  return lanePoints(t, FADER);
}

/** A lane's range and unit. */
export function laneRange(ref: LaneRef, where?: Track | Project): { readonly min: number; readonly max: number } {
  if (ref.target === "param") {
    const f = where ? laneParam(where, ref) : null;
    return f ? { min: f.spec.min, max: f.spec.max } : { min: -1e9, max: 1e9 };
  }
  return ref.target === "pan" ? { min: -1, max: 1 } : { min: FADER_MIN_DB, max: FADER_MAX_DB };
}

/** The lane's name: Fader, Pan, Send to the aux's name, or the module and its parameter. */
export function laneName(p: Project, ref: LaneRef): string {
  if (ref.target === "fader") return "Fader";
  if (ref.target === "pan") return "Pan";
  if (ref.target === "param") {
    const f = laneParam(p, ref);
    return f ? `${MODULE_TITLE[f.module.kind] ?? f.module.kind} ${f.spec.name.toLowerCase() === "on" ? "on/off" : f.spec.name.toLowerCase()}` : "Parameter (its module is gone)";
  }
  return `Send to ${p.auxes.find((a) => a.id === ref.aux)?.name ?? "aux"}`;
}

/** The control's own value when no lane plays: fader dB, pan, or the send's dB. */
export function controlValue(t: Track, ref: LaneRef): number {
  if (ref.target === "param") {
    const f = laneParam(t, ref);
    return f ? (paramValue(f.module, f.spec.param) ?? 0) : 0;
  }
  if (ref.target === "fader") return gainToDb(t.gain);
  if (ref.target === "pan") return t.pan;
  return t.sends.find((s) => s.aux === ref.aux)?.db ?? FADER_MIN_DB;
}

function outOfRange(ref: LaneRef, v: number, where?: Track | Project): string | null {
  const r = laneRange(ref, where);
  if (v >= r.min && v <= r.max) return null;
  if (ref.target === "param") return `That value is outside the control's range (${r.min} to ${r.max}).`;
  return ref.target === "pan" ? "A pan point goes from full left (−100) to full right (+100)." : `A ${ref.target === "send" ? "send" : "fader"} point goes from −∞ to +${r.max} dB.`;
}

/** The lane's value at a time: straight lines in dB between points, flat beyond the ends.
 *  For drawing and for the knob only; the engine computes the sound. */
export function laneDbAt(points: readonly LanePoint[], at: number): number | null {
  if (points.length === 0) return null;
  if (at <= points[0]!.at) return points[0]!.db;
  // The first point at or after `at`, found by halving: a Smart-rider ride with the Leveler has a
  // point every millisecond of the song.
  let lo = 1;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at <= points[mid]!.at) hi = mid;
    else lo = mid + 1;
  }
  if (lo === points.length) return points[points.length - 1]!.db;
  const a = points[lo - 1]!;
  const b = points[lo]!;
  return b.at === a.at ? b.db : a.db + ((b.db - a.db) * (at - a.at)) / (b.at - a.at);
}

function replaceStripTrack(p: Project, next: Track): Project {
  const put = (t: Track) => (t.id === next.id ? next : t);
  return { ...p, tracks: p.tracks.map(put), auxes: p.auxes.map(put), ...(p.groups ? { groups: p.groups.map(put) } : {}) };
}

/** Create a control's lane (hold A and click the control). One step. */
export function addLane(p: Project, trackId: string, ref: LaneRef): Edit {
  const f = findStrip(p, trackId);
  if (!f) return refuse("That strip is no longer in the project.");
  if (ref.target === "send") {
    if (f.aux) return refuse("An aux has no sends to automate.");
    if (!f.strip.sends.some((s) => s.aux === ref.aux)) return refuse("This channel does not send to that aux. Add the send first.");
  }
  if (ref.target === "param") {
    const m = f.strip.modules.find((x) => x.id === ref.module);
    if (!m) return refuse("That module is no longer on this strip.");
    if (!ridable(m)) return refuse(`${MODULE_TITLE[m.kind] ?? "This module"} renders in the background with one setting for the whole song, so its controls cannot ride yet. Its on/off and its settings stay as you set them.`);
    if (!paramSpec(m, ref.param ?? "")) return refuse("That control cannot ride.");
  }
  if (laneOf(f.strip, ref)) return refuse(`This ${laneName(p, ref).toLowerCase()} already has a lane.`);
  const [id, q] = takeId(p, "l");
  const lane: Lane = ref.target === "send" ? { id, target: "send", aux: ref.aux!, passes: [], active: -1 } : ref.target === "param" ? { id, target: "param", module: ref.module!, param: ref.param!, passes: [], active: -1 } : { id, target: ref.target, passes: [], active: -1 };
  return done(bump(replaceStripTrack(q, { ...f.strip, lanes: [...f.strip.lanes, lane] })), id);
}

/** Create the strip's fader lane (hold A and click the fader). One step. */
export function addFaderLane(p: Project, trackId: string): Edit {
  return addLane(p, trackId, FADER);
}

/** One span of a ride: the points recorded while the hand was on the fader. */
export interface RideSpan {
  readonly points: readonly LanePoint[];
}

/** How many points Detail keeps: the largest error, in dB, a dropped point may leave. */
export const DETAIL_TOLERANCE_DB = { low: 1.5, medium: 0.5, high: 0.1 } as const;
/** The same for a pan lane, in pan units (−1 to +1): 1 dB of fader is taken as 1/30 of the pan's
 *  travel (docs/spec/gaps.md). */
export const DETAIL_TOLERANCE_PAN = { low: 0.05, medium: 0.0167, high: 0.0033 } as const;
export type Detail = keyof typeof DETAIL_TOLERANCE_DB;

/** Thin points by the largest-error rule (Ramer–Douglas–Peucker on dB over time). */
export function thin(points: readonly LanePoint[], toleranceDb: number): LanePoint[] {
  if (points.length <= 2) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const e = Math.abs(points[i]!.db - laneDbAt([points[a]!, points[b]!], points[i]!.at)!);
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (at >= 0 && worst > toleranceDb) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Module names for lane names, short. */
const MODULE_TITLE: Partial<Record<Module["kind"], string>> = { eq: "EQ", comp: "Compressor", sat: "Saturation", rider: "Smart-rider", reverb: "Reverb", chorus: "Chorus", delay: "Delay", bloom: "Bloom", spectral: "Spectral", noise: "Noise editor", pitch: "Pitch" };

/** The glide back after the hand lets go (p. 78): 100 ms to the value that was there before. */
export const GLIDE_MS = 100;

/** Keep a ride as a new pass on the fader lane: the earlier pass outside the ridden spans, the
 *  ridden points inside them. One step on that channel only. */
/** How a ride writes (owner's list for version 8, after Pro Tools): Touch returns to the lane when
 *  you let go, Latch holds the last value until Stop, Trim moves the lane up or down by as much as
 *  the hand moved from where it took hold, instead of replacing it. */
export type RideMode = "touch" | "latch" | "trim";
export const RIDE_MODES: readonly RideMode[] = ["touch", "latch", "trim"];

export function keepRide(p: Project, trackId: string, spans: readonly RideSpan[], detail: Detail = "medium", ref: LaneRef = FADER, mode: RideMode = "touch", stopAt?: number): Edit {
  const f = findStrip(p, trackId);
  if (!f) return refuse("That strip is no longer in the project.");
  const lane = laneOf(f.strip, ref);
  const what = laneName(p, ref).toLowerCase();
  if (!lane) return refuse(`Hold A and click the ${what} first, to give it a lane.`);
  if (ref.target === "send" && !f.strip.sends.some((s) => s.aux === ref.aux)) return refuse("That send is gone, so the ride has nowhere to go.");
  const ridden = spans.filter((s) => s.points.length > 0);
  if (ridden.length === 0) return refuse(`Nothing was ridden: move the armed ${what} while playing.`);
  for (const s of ridden) {
    for (const pt of s.points) {
      if (!Number.isSafeInteger(pt.at) || pt.at < 0) return refuse("A ridden point must sit at a whole sample from zero.");
      const why = outOfRange(ref, pt.db, f.strip);
      if (why) return refuse(why);
    }
  }
  const old = lanePoints(f.strip, ref);
  const base = (at: number) => laneDbAt(old, at) ?? controlValue(f.strip, ref);
  const span = laneRange(ref, f.strip);
  const tolerance = ref.target === "pan" ? DETAIL_TOLERANCE_PAN[detail] : ref.target === "param" ? (DETAIL_TOLERANCE_PAN[detail] / 2) * (span.max - span.min) : DETAIL_TOLERANCE_DB[detail];
  const glide = Math.round((GLIDE_MS / 1000) * p.rate);
  let sorted = [...ridden].sort((a, b) => a.points[0]!.at - b.points[0]!.at);
  const { min, max } = laneRange(ref, f.strip);
  if (mode === "trim") {
    // Each span moves the lane by the hand's travel from where it took hold.
    sorted = sorted.map((sp) => {
      const grip = sp.points[0]!.db;
      return { points: sp.points.map((q) => ({ at: q.at, db: Math.max(min, Math.min(max, base(q.at) + (q.db - grip))) })) };
    });
  } else if (mode === "latch") {
    // Each span holds its last value until the next span takes hold, the last one until Stop.
    sorted = sorted.map((sp, i) => {
      const last = sp.points[sp.points.length - 1]!;
      const until = i + 1 < sorted.length ? sorted[i + 1]!.points[0]!.at - 1 : stopAt ?? last.at;
      return until > last.at ? { points: [...sp.points, { at: samples(until), db: last.db }] } : sp;
    });
  }
  const out: LanePoint[] = [];
  const pushPt = (at: number, db: number) => {
    if (at < 0) return;
    const last = out[out.length - 1];
    if (last && at <= last.at) return;
    out.push({ at: samples(at), db });
  };
  let cursor = 0;
  for (const s of sorted) {
    const start = s.points[0]!.at;
    const end = s.points[s.points.length - 1]!.at;
    for (const pt of old) if (pt.at >= cursor && pt.at < start) pushPt(pt.at, pt.db);
    pushPt(start - 1, base(start - 1));
    for (const pt of thin(s.points, tolerance)) pushPt(pt.at, pt.db);
    pushPt(end + glide, base(end + glide));
    cursor = end + glide + 1;
  }
  for (const pt of old) if (pt.at >= cursor) pushPt(pt.at, pt.db);
  const next: Lane = { ...lane, passes: [...lane.passes, out], active: lane.passes.length };
  return done(bump(replaceStripTrack(p, { ...f.strip, lanes: f.strip.lanes.map((l) => (l.id === lane.id ? next : l)) })));
}

/** Replace the points of a lane's active pass (the Automation room's smart tool: add, move,
 *  copy, delete; pp. 78–79). A lane with no pass gets its first. Points are sorted by time;
 *  two at the same time keep the later-listed. One step. */
export function setLanePoints(p: Project, stripId: string, laneId: string, points: readonly LanePoint[]): Edit {
  const f = findStrip(p, stripId);
  if (!f) return refuse("That strip is no longer in the project.");
  const lane = f.strip.lanes.find((l) => l.id === laneId);
  if (!lane) return refuse("That lane is no longer on this strip.");
  for (const q of points) {
    if (!Number.isSafeInteger(q.at) || q.at < 0) return refuse("A point sits at a whole sample, at the start or later.");
    const why = outOfRange(lane, q.db, f.strip);
    if (why) return refuse(why);
  }
  const byTime = new Map<number, LanePoint>();
  for (const q of points) byTime.set(q.at, { at: samples(q.at), db: q.db });
  const sorted = [...byTime.values()].sort((a, b) => a.at - b.at);
  const active = lane.active >= 0 && lane.active < lane.passes.length ? lane.active : 0;
  const now = lane.passes[active] ?? [];
  if (now.length === sorted.length && now.every((q, i) => q.at === sorted[i]!.at && q.db === sorted[i]!.db)) return refuse("The lane already has those points.");
  const passes = lane.passes.length ? lane.passes.map((x, i) => (i === active ? sorted : x)) : [sorted];
  const next: Lane = { ...lane, passes, active };
  return done(bump(replaceStripTrack(p, { ...f.strip, lanes: f.strip.lanes.map((l) => (l.id === laneId ? next : l)) })));
}

/** Every lane on every strip, with its strip. */
function allLanes(p: Project): { strip: Track; lane: Lane }[] {
  return [...p.tracks, ...p.auxes, ...(p.groups ?? [])].flatMap((strip) => strip.lanes.map((lane) => ({ strip, lane })));
}

/** The lanes of set `n` (p. 79), in strip order. */
export function laneSet(p: Project, n: number): { strip: Track; lane: Lane }[] {
  return allLanes(p).filter((x) => x.lane.set === n);
}

/** Put lanes in set `n` (1 to 9), or take them out when they all are in it already (p. 79:
 *  select lanes and press a number). A lane belongs to one set at most. */
export function setLaneSet(p: Project, laneIds: readonly string[], n: number): Edit {
  if (!Number.isInteger(n) || n < 1 || n > 9) return refuse("Lane sets are numbered 1 to 9.");
  const ids = new Set(laneIds);
  if (ids.size === 0) return refuse("Select one or more lanes, then press a number.");
  const found = allLanes(p).filter((x) => ids.has(x.lane.id));
  if (found.length !== ids.size) return refuse("A selected lane is no longer in the project.");
  const out = found.every((x) => x.lane.set === n);
  const map = (t: Track): Track => (t.lanes.some((l) => ids.has(l.id)) ? { ...t, lanes: t.lanes.map((l) => {
    if (!ids.has(l.id)) return l;
    if (out) {
      const { set: _s, ...rest } = l;
      void _s;
      return rest;
    }
    return { ...l, set: n };
  }) } : t);
  return done(bump({ ...p, tracks: p.tracks.map(map), auxes: p.auxes.map(map), ...(p.groups ? { groups: p.groups.map(map) } : {}) }));
}

/** Move every point of set `n`'s lanes between `from` and `to` (samples, inclusive) by `dt`
 *  samples, together (p. 79: a marquee moves points across all of them in time). A point landing
 *  on another one's time replaces it. One step. */
export function moveLaneSetPoints(p: Project, n: number, from: number, to: number, dt: number): Edit {
  if (!Number.isSafeInteger(dt) || dt === 0) return refuse("The points did not move.");
  const lanes = laneSet(p, n);
  if (lanes.length === 0) return refuse(`There is no lane set ${n}.`);
  const inRange = (q: LanePoint) => q.at >= from && q.at <= to;
  if (!lanes.some((x) => (x.lane.passes[x.lane.active] ?? []).some(inRange))) return refuse("No points of the set lie in that stretch.");
  if (lanes.some((x) => (x.lane.passes[x.lane.active] ?? []).some((q) => inRange(q) && q.at + dt < 0))) return refuse("Points cannot move before the start.");
  let q = p;
  for (const { strip, lane } of lanes) {
    const pts = lane.passes[lane.active] ?? [];
    if (!pts.some(inRange)) continue;
    const moved = pts.filter(inRange).map((x) => ({ at: samples(x.at + dt), db: x.db }));
    const kept = pts.filter((x) => !inRange(x) && !moved.some((m) => m.at === x.at));
    const sorted = [...kept, ...moved].sort((a, b) => a.at - b.at);
    const f = findStrip(q, strip.id)!;
    const next: Lane = { ...lane, passes: lane.passes.map((x, i) => (i === lane.active ? sorted : x)) };
    q = replaceStripTrack(q, { ...f.strip, lanes: f.strip.lanes.map((l) => (l.id === lane.id ? next : l)) });
  }
  return done(bump(q));
}
