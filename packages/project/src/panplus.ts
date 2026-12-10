// PAN+'s position and the global format (docs/spec/modules/pan-plus.md; draft pp. 71–72; build
// prompt §7). A channel's binaural place is an angle, a height and a distance; linked (the
// default) its angle follows the pan, hard left to hard right spanning −90° to 90°. Motion records
// the place while playing and is thinned into breakpoints within an error bound, kept as a pass
// on the position lane; the active pass plays.
import { bump, done, refuse, type Edit, type OutFormat, type Place, type PlacePoint, type Position, type Project, type Track } from "./model.ts";
import { samples } from "./samples.ts";
import { lanePoints, PAN } from "./lanes.ts";

export const PLACE_RANGES = { az: [-180, 180], el: [-40, 90], dist: [0.3, 10] } as const;
/** The demo's default distance (p. 71). */
export const DEFAULT_DIST = 1.2;
/** The largest error a dropped point may leave when a recorded motion is thinned. */
export const MOTION_TOLERANCE = { az: 2, el: 2, dist: 0.05 } as const;

/** A stereo channel is placed as two virtual speakers (design chat, PAN+: "Binaural 360 (as two
 *  virtual speakers)"), its left side at the angle minus half the spread and its right side at the
 *  angle plus half. The spread is the PAN+ artifact's default, 60°, until the pair's handles exist. */
export const PAIR_SPREAD = 60;

/** A path turned by `deg` degrees: one side of a stereo pair. */
export function turnPath(path: readonly PlacePoint[], deg: number): PlacePoint[] {
  return path.map((q) => ({ ...q, az: q.az + deg }));
}

/** Letting go of the puck while recording: it glides back to the existing path over about half a
 *  second (p. 72). */
export const MOTION_GLIDE_MS = 500;

export function checkPlace(p: Place): string | null {
  if (!(p.az >= PLACE_RANGES.az[0] && p.az <= PLACE_RANGES.az[1])) return "The angle goes from −180° to 180°.";
  if (!(p.el >= PLACE_RANGES.el[0] && p.el <= PLACE_RANGES.el[1])) return "The height goes from −40° to 90°.";
  if (!(p.dist >= PLACE_RANGES.dist[0] && p.dist <= PLACE_RANGES.dist[1])) return "The distance goes from 0.3 to 10 m.";
  return null;
}

export const formatOf = (p: Project): OutFormat => p.outFormat ?? "stereo";

/** A channel's position, the default when it has none: linked to its pan. */
export function positionOf(t: Track): Position {
  return t.position ?? { linked: true, place: { az: t.pan * 90, el: 0, dist: DEFAULT_DIST }, passes: [], active: -1 };
}

/** The place a channel rests at (linked: its pan's angle). */
export function placeOf(t: Track): Place {
  const p = positionOf(t);
  return p.linked ? { ...p.place, az: t.pan * 90 } : p.place;
}

/** The path the binaural render follows: the active Motion pass; linked, the pan lane's angle
 *  (pan × 90°) when one plays (p. 72: with Link on, the position lane drives the binaural angle
 *  too); otherwise the resting place from the start. */
export function pathOf(t: Track): readonly PlacePoint[] {
  const p = positionOf(t);
  const pass = p.active >= 0 ? p.passes[p.active] : undefined;
  if (pass && pass.length) return pass;
  const rest = placeOf(t);
  if (p.linked) {
    const lane = lanePoints(t, PAN);
    if (lane.length) return lane.map((q) => ({ ...rest, az: q.db * 90, at: q.at }));
  }
  return [{ ...rest, at: samples(0) }];
}

function withPosition(p: Project, stripId: string, change: (pos: Position, t: Track) => Position | string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (!t) return refuse("PAN+ is on channels only, and that channel is no longer in the project.");
  const next = change(positionOf(t), t);
  if (typeof next === "string") return refuse(next);
  if (JSON.stringify(next) === JSON.stringify(positionOf(t))) return refuse("The position already is there.");
  return done(bump({ ...p, tracks: p.tracks.map((x) => (x.id === stripId ? { ...x, position: next } : x)) }));
}

/** Switch the global format (Mono, Stereo, Binaural). */
export function setFormat(p: Project, f: OutFormat): Edit {
  if (f !== "mono" && f !== "stereo" && f !== "binaural") return refuse("The format is Mono, Stereo or Binaural.");
  if (formatOf(p) === f) return refuse(`The format already is ${f}.`);
  return done(bump({ ...p, outFormat: f }));
}

/** Set where the channel rests. Moving the angle unlinks it from the pan. */
export function setPlace(p: Project, stripId: string, patch: Partial<Place>): Edit {
  return withPosition(p, stripId, (pos, t) => {
    const place = { ...placeOf(t), ...patch };
    const why = checkPlace(place);
    if (why) return why;
    return { ...pos, linked: pos.linked && patch.az === undefined, place };
  });
}

/** Link the angle back to the pan, or unlink it where it is. */
export function setPlaceLinked(p: Project, stripId: string, linked: boolean): Edit {
  return withPosition(p, stripId, (pos, t) => ({ ...pos, linked, place: placeOf(t) }));
}

/** Reset: linked to the pan again, at the default height and distance, no pass playing. The
 *  recorded passes stay on the lane. */
export function resetPosition(p: Project, stripId: string): Edit {
  return withPosition(p, stripId, (pos, t) => ({ ...pos, linked: true, place: { az: t.pan * 90, el: 0, dist: DEFAULT_DIST }, active: -1 }));
}

/** The error of a point against the line between two others, in tolerances (≤ 1 is within). */
function placeError(a: PlacePoint, b: PlacePoint, q: PlacePoint): number {
  const u = b.at > a.at ? (q.at - a.at) / (b.at - a.at) : 0;
  let d = b.az - a.az;
  d -= 360 * Math.round(d / 360);
  let daz = q.az - (a.az + d * u);
  daz -= 360 * Math.round(daz / 360);
  const del = q.el - (a.el + (b.el - a.el) * u);
  const dd = q.dist - (a.dist + (b.dist - a.dist) * u);
  return Math.max(Math.abs(daz) / MOTION_TOLERANCE.az, Math.abs(del) / MOTION_TOLERANCE.el, Math.abs(dd) / MOTION_TOLERANCE.dist);
}

/** Thin a recorded motion into breakpoints (Ramer–Douglas–Peucker over angle, height and
 *  distance): no dropped point lies further than MOTION_TOLERANCE from the line that replaces it. */
export function thinPath(points: readonly PlacePoint[]): PlacePoint[] {
  if (points.length <= 2) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const e = placeError(points[a]!, points[b]!, points[i]!);
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (at >= 0 && worst > 1) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** The place on a path at a time: straight lines between points, the angle the short way round. */
export function placeAt(path: readonly PlacePoint[], at: number): Place {
  if (path.length === 0) return { az: 0, el: 0, dist: DEFAULT_DIST };
  const first = path[0]!;
  if (at <= first.at) return { az: first.az, el: first.el, dist: first.dist };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    if (at > b.at) continue;
    if (b.at <= a.at) return { az: b.az, el: b.el, dist: b.dist };
    const u = (at - a.at) / (b.at - a.at);
    let d = b.az - a.az;
    d -= 360 * Math.round(d / 360);
    let az = a.az + d * u;
    az -= 360 * Math.round(az / 360);
    return { az, el: a.el + (b.el - a.el) * u, dist: a.dist + (b.dist - a.dist) * u };
  }
  const last = path[path.length - 1]!;
  return { az: last.az, el: last.el, dist: last.dist };
}

/** A recorded span written over an existing path: the old path up to the span, the span, a glide
 *  back to the old path `glide` samples after it, and the old path from there on. */
export function mergeMotion(old: readonly PlacePoint[], recorded: readonly PlacePoint[], glide: number): PlacePoint[] {
  if (recorded.length === 0) return old.slice();
  const rec = [...recorded].sort((a, b) => a.at - b.at);
  const start = rec[0]!.at;
  const end = rec[rec.length - 1]!.at;
  const back = end + Math.max(1, glide);
  const before = old.filter((q) => q.at < start);
  // Holding the old path's place right before the span keeps it from leaning into the take.
  const lead = start > 0 && old.length ? [{ ...placeAt(old, start - 1), at: samples(start - 1) }] : [];
  const after = old.filter((q) => q.at > back);
  return [...before, ...lead.filter((q) => !before.some((b) => b.at >= q.at)), ...rec, { ...placeAt(old, back), at: samples(back) }, ...after];
}

/** Keep a recorded motion as a new pass on the position lane, thinned. One step. */
export function keepMotion(p: Project, stripId: string, points: readonly PlacePoint[]): Edit {
  if (points.length === 0) return refuse("Nothing was recorded: drag the puck while playing with Motion on.");
  for (const q of points) {
    if (!Number.isSafeInteger(q.at) || q.at < 0) return refuse("A recorded point must sit at a whole sample from zero.");
    const why = checkPlace(q);
    if (why) return refuse(why);
  }
  const sorted = [...points].sort((a, b) => a.at - b.at).filter((q, i, a) => i === 0 || a[i - 1]!.at !== q.at);
  const pass = thinPath(sorted);
  return withPosition(p, stripId, (pos) => ({ ...pos, passes: [...pos.passes, pass], active: pos.passes.length }));
}

/** Choose which recorded pass plays (−1: none, the resting place). */
export function setMotionPass(p: Project, stripId: string, active: number): Edit {
  return withPosition(p, stripId, (pos) => (Number.isInteger(active) && active >= -1 && active < pos.passes.length ? { ...pos, active } : "That pass is not on the position lane."));
}
