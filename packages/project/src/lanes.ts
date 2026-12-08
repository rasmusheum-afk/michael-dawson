// Ridden lanes (docs/spec/modules/automation.md; draft pp. 78–79). Phase 3 builds one: the
// fader. Hold A and click the fader to create and arm its lane; move the fader while playing to
// ride it; when you stop, the pass becomes points, Detail sets how many to keep, Return keeps it
// as one step on that channel and Esc discards it. Each kept pass is a take on the lane.
import { FADER_MAX_DB, FADER_MIN_DB, findStrip, gainToDb } from "./desk.ts";
import { bump, done, refuse, takeId, type Edit, type Lane, type LanePoint, type Project, type Track } from "./model.ts";
import { samples } from "./samples.ts";

export function faderLane(t: Track): Lane | null {
  return t.lanes.find((l) => l.target === "fader") ?? null;
}

/** The points that play: the active pass, or none. */
export function activePoints(t: Track): readonly LanePoint[] {
  const l = faderLane(t);
  return l && l.active >= 0 ? (l.passes[l.active] ?? []) : [];
}

/** The lane's value at a time: straight lines in dB between points, flat beyond the ends.
 *  For drawing and for the knob only; the engine computes the sound. */
export function laneDbAt(points: readonly LanePoint[], at: number): number | null {
  if (points.length === 0) return null;
  if (at <= points[0]!.at) return points[0]!.db;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (at <= b.at) return b.at === a.at ? b.db : a.db + ((b.db - a.db) * (at - a.at)) / (b.at - a.at);
  }
  return points[points.length - 1]!.db;
}

function replaceStripTrack(p: Project, next: Track): Project {
  return { ...p, tracks: p.tracks.map((t) => (t.id === next.id ? next : t)), auxes: p.auxes.map((a) => (a.id === next.id ? next : a)) };
}

/** Create the strip's fader lane (hold A and click the fader). One step. */
export function addFaderLane(p: Project, trackId: string): Edit {
  const f = findStrip(p, trackId);
  if (!f) return refuse("That strip is no longer in the project.");
  if (faderLane(f.strip)) return refuse("This fader already has a lane.");
  const [id, q] = takeId(p, "l");
  const lane: Lane = { id, target: "fader", passes: [], active: -1 };
  return done(bump(replaceStripTrack(q, { ...f.strip, lanes: [...f.strip.lanes, lane] })), id);
}

/** One span of a ride: the points recorded while the hand was on the fader. */
export interface RideSpan {
  readonly points: readonly LanePoint[];
}

/** How many points Detail keeps: the largest error, in dB, a dropped point may leave. */
export const DETAIL_TOLERANCE_DB = { low: 1.5, medium: 0.5, high: 0.1 } as const;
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

/** The glide back after the hand lets go (p. 78): 100 ms to the value that was there before. */
export const GLIDE_MS = 100;

/** Keep a ride as a new pass on the fader lane: the earlier pass outside the ridden spans, the
 *  ridden points inside them. One step on that channel only. */
export function keepRide(p: Project, trackId: string, spans: readonly RideSpan[], detail: Detail = "medium"): Edit {
  const f = findStrip(p, trackId);
  if (!f) return refuse("That strip is no longer in the project.");
  const lane = faderLane(f.strip);
  if (!lane) return refuse("Hold A and click the fader first, to give it a lane.");
  const ridden = spans.filter((s) => s.points.length > 0);
  if (ridden.length === 0) return refuse("Nothing was ridden: move the armed fader while playing.");
  for (const s of ridden) {
    for (const pt of s.points) {
      if (!Number.isSafeInteger(pt.at) || pt.at < 0) return refuse("A ridden point must sit at a whole sample from zero.");
      if (!(pt.db >= FADER_MIN_DB && pt.db <= FADER_MAX_DB)) return refuse(`A fader point goes from −∞ to +${FADER_MAX_DB} dB.`);
    }
  }
  const old = activePoints(f.strip);
  const base = (at: number) => laneDbAt(old, at) ?? gainToDb(f.strip.gain);
  const glide = Math.round((GLIDE_MS / 1000) * p.rate);
  const sorted = [...ridden].sort((a, b) => a.points[0]!.at - b.points[0]!.at);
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
    for (const pt of thin(s.points, DETAIL_TOLERANCE_DB[detail])) pushPt(pt.at, pt.db);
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
    if (!(q.db >= FADER_MIN_DB && q.db <= FADER_MAX_DB)) return refuse(`A fader point goes from ${FADER_MIN_DB} to +${FADER_MAX_DB} dB.`);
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
