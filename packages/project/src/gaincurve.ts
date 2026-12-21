// Clip gain in FX (owner's list for version 8): a line over the clip, flat by default, shaped
// with points whose segments can bow (a Bézier-style handle), and rendered into the clip. The
// render applies it as a gain lane: straight segments in dB go to the engine as they are, and a
// bowed segment is laid out as points 2 ms apart, so the engine's own interpolation draws it.
import { done, findClip, refuse, type Edit, type GainCurveModule, type GainPoint, type Project } from "./model.ts";
import { CLIP_GAIN_MAX_DB, CLIP_GAIN_MIN_DB } from "./edits.ts";
import { hostOf, withHostModules } from "./effects.ts";
import { findTake } from "./comping.ts";

/** The timeline sample a host's gain points count from (format 41): a clip's or take's are samples
 *  of its recording, so they count from where its recording's first sample sits (its start less
 *  its source start) and move with it; a set's are timeline samples (0). A bug scan of revision 8
 *  found a clip's line stayed on the timeline when the clip moved. */
export function gainCurveOrigin(p: Project, hostId: string): number {
  const c = findClip(p, hostId)?.clip ?? findTake(p, hostId)?.take;
  return c ? c.start - c.sourceStart : 0;
}

/** A clip gain curve's points read in timeline samples for where `origin` sits, and back. */
export function gainPointsAt(points: readonly GainPoint[], origin: number): GainPoint[] {
  return points.map((x) => ({ ...x, at: (x.at + origin) as GainPoint["at"] }));
}

export const GAIN_CURVE_STEP_MS = 2;

/** The share of the way from one point to the next at u (0 to 1) along a segment bowed by `bend`:
 *  a quadratic Bézier whose middle handle sits `bend` / 2 off the straight line. */
export function bowed(u: number, bend: number): number {
  return u - bend * u * (1 - u);
}

/** Why a curve's points cannot be kept, or null. */
export function checkGainCurve(points: readonly GainPoint[]): string | null {
  for (let i = 0; i < points.length; i++) {
    const x = points[i]!;
    if (!Number.isInteger(x.at)) return "A gain point sits on a whole sample.";
    if (!Number.isFinite(x.db) || x.db < CLIP_GAIN_MIN_DB || x.db > CLIP_GAIN_MAX_DB) return `Clip gain goes from ${CLIP_GAIN_MIN_DB} to +${CLIP_GAIN_MAX_DB} dB.`;
    if (x.bend !== undefined && (!Number.isFinite(x.bend) || x.bend < -1 || x.bend > 1)) return "A segment bows from −1 to 1.";
    if (i > 0 && x.at <= points[i - 1]!.at) return "Two gain points cannot share a moment: each sits after the one before.";
  }
  return null;
}

/** The gain lane the engine applies: every point, and a bowed segment laid out in 2 ms steps. */
export function gainCurveLane(points: readonly GainPoint[], rate: number): { at: number; db: number }[] {
  const out: { at: number; db: number }[] = [];
  const step = Math.max(1, Math.round((GAIN_CURVE_STEP_MS * rate) / 1000));
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    out.push({ at: a.at, db: a.db });
    const b = points[i + 1];
    const bend = a.bend ?? 0;
    if (!b || bend === 0) continue;
    const span = b.at - a.at;
    for (let t = a.at + step; t < b.at; t += step) {
      const u = (t - a.at) / span;
      out.push({ at: t, db: a.db + (b.db - a.db) * bowed(u, bend) });
    }
  }
  return out;
}

/** The curve's gain in dB at sample t on its points' own axis (flat before the first point and
 *  after the last; 0 dB with no points). */
export function gainCurveAt(points: readonly GainPoint[], t: number): number {
  if (points.length === 0) return 0;
  if (t <= points[0]!.at) return points[0]!.db;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (t < b.at) return a.db + (b.db - a.db) * bowed((t - a.at) / (b.at - a.at), a.bend ?? 0);
  }
  return points[points.length - 1]!.db;
}

/** A clip's points brought into format 41 (the migration): from timeline samples to samples of
 *  its recording, where `origin` is where the recording's first sample sits. A point before the
 *  recording's start (only after a move in revision 8, and never heard) becomes the line's level
 *  there, at sample 0. */
export function gainPointsFromTimeline(points: readonly GainPoint[], origin: number): GainPoint[] {
  const moved = points.map((x) => ({ ...x, at: (x.at - origin) as GainPoint["at"] }));
  if (!moved.some((x) => x.at < 0)) return moved;
  const kept = moved.filter((x) => x.at >= 0);
  if (kept[0]?.at === 0) return kept;
  return [{ at: 0 as GainPoint["at"], db: Math.round(gainCurveAt(moved, 0) * 10) / 10 }, ...kept];
}

/** Replace a clip's or set's gain curve. One undo step at the caller. */
export function setGainCurve(p: Project, hostId: string, moduleId: string, points: readonly GainPoint[]): Edit {
  const h = hostOf(p, hostId);
  if (!h) return refuse("That clip or set is no longer in the project.");
  const m = h.modules.find((x): x is GainCurveModule => x.id === moduleId && x.kind === "gaincurve");
  if (!m) return refuse("That clip gain line is no longer on the selection.");
  const why = checkGainCurve(points);
  if (why) return refuse(why);
  const next: GainCurveModule = { ...m, points: points.map((x) => (x.bend ? { at: x.at, db: Math.round(x.db * 10) / 10, bend: Math.round(x.bend * 100) / 100 } : { at: x.at, db: Math.round(x.db * 10) / 10 })) };
  const q = withHostModules(p, hostId, h.modules.map((x) => (x.id === moduleId ? next : x)));
  return done({ ...q, version: q.version + 1 });
}
