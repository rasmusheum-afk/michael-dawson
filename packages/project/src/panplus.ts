// PAN+'s position and the global format (docs/spec/modules/pan-plus.md; draft pp. 71–72; build
// prompt §7). A channel's binaural place is an angle, a height and a distance; linked (the
// default) its angle follows the pan, hard left to hard right spanning −90° to 90°. Motion records
// the place while playing and is thinned into breakpoints within an error bound, kept as a pass
// on the position lane; the active pass plays.
//
// Format 30 adds PAN+ after the owner's PAN+ artifact on every new channel (`Track.panPlus`) and
// its settings for the mix (`Project.panPlus`): the angle is then the channel's own and Link keeps
// it in step with the pan (panlink.ts); an older channel keeps the pan's angle × 90°.
import { bump, done, PANPLUS_DEFAULT, refuse, type Edit, type LinkMode, type OutFormat, type PanPlus, type PanPlusMix, type Place, type PlacePoint, type Position, type Project, type Track } from "./model.ts";
import { samples } from "./samples.ts";
import { lanePoints, PAN } from "./lanes.ts";
import { azOfP, balGains, balOf, isStereoChannel, linkMode, movePosition, moveWidth, panPlusMixOf, panPlusPosition, pOfAz, spreadOfMs, syncRange, type PositionDial } from "./panlink.ts";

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

/** A channel's position, the default when it has none: linked to its pan. A PAN+ channel keeps
 *  its own angle (Link moves it with the pan; `linked` is not read). */
export function positionOf(t: Track): Position {
  if (t.panPlus) return panPlusPosition(t);
  return t.position ?? { linked: true, place: { az: t.pan * 90, el: 0, dist: DEFAULT_DIST }, passes: [], active: -1 };
}

/** The place a channel rests at (an older channel, linked: its pan's angle). */
export function placeOf(t: Track): Place {
  const p = positionOf(t);
  return p.linked && !t.panPlus ? { ...p.place, az: t.pan * 90 } : p.place;
}

/** The path the binaural render follows: the active Motion pass; linked, the pan lane's angle when
 *  one plays (p. 72: with Link on, the position lane drives the binaural angle too): an older
 *  channel's pan × 90°, a PAN+ channel's angle within the pan range, linked or offset (given the
 *  project; the render maps it with the engine's maths); otherwise the resting place from the
 *  start. */
export function pathOf(t: Track, project?: Project): readonly PlacePoint[] {
  const p = positionOf(t);
  const pass = p.active >= 0 ? p.passes[p.active] : undefined;
  if (pass && pass.length) return pass;
  const rest = placeOf(t);
  const lane = lanePoints(t, PAN);
  if (t.panPlus) {
    const mode = project ? linkMode(project, t, "pos") : 0;
    if (project && mode !== 0 && lane.length) {
      const range = panPlusMixOf(project).range;
      return lane.map((q) => ({ ...rest, az: azOfP(mode === 2 ? pOfAz(rest.az, range) + (q.db - t.pan) : q.db, range, rest.az), at: q.at }));
    }
    return [{ ...rest, at: samples(0) }];
  }
  if (p.linked && lane.length) return lane.map((q) => ({ ...rest, az: q.db * 90, at: q.at }));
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

/** Set where the channel rests. Moving the angle unlinks an older channel from the pan; on a PAN+
 *  channel it moves the dials Link ties to it (unless `alone`). */
export function setPlace(p: Project, stripId: string, patch: Partial<Place>, alone = false): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (t?.panPlus) {
    const place = { ...placeOf(t), ...patch };
    const why = checkPlace(place);
    if (why) return refuse(why);
    return withPanPlus(p, stripId, (x) => movePosition(p, x, "az", (s) => (s.place = place), alone));
  }
  return withPosition(p, stripId, (pos, t) => {
    const place = { ...placeOf(t), ...patch };
    const why = checkPlace(place);
    if (why) return why;
    return { ...pos, linked: pos.linked && patch.az === undefined, place };
  });
}

/** Link the angle back to the pan, or unlink it where it is. On a PAN+ channel: its position link,
 *  linked or off (linking snaps the angle to the pan, as the artifact does). */
export function setPlaceLinked(p: Project, stripId: string, linked: boolean): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (t?.panPlus) return setPanPlusLink(p, stripId, "pos", linked ? 1 : 0);
  return withPosition(p, stripId, (pos, t) => ({ ...pos, linked, place: placeOf(t) }));
}

/** Reset: linked to the pan again, at the default height and distance, no pass playing. The
 *  recorded passes stay on the lane. */
export function resetPosition(p: Project, stripId: string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (t?.panPlus) {
    const pp = t.panPlus;
    const range = panPlusMixOf(p).range;
    const pos = isStereoChannel(p, t) ? balOf(pp) : t.pan;
    return withPanPlus(p, stripId, (x) => ({ ...x, panPlus: { ...pp, link: { ...pp.link, pos: 1 } }, position: { ...panPlusPosition(x), place: { az: azOfP(pos, range, 0), el: 0, dist: DEFAULT_DIST }, active: -1 } }));
  }
  return withPosition(p, stripId, (pos, t) => ({ ...pos, linked: true, place: { az: t.pan * 90, el: 0, dist: DEFAULT_DIST }, active: -1 }));
}

// ---- PAN+ after the owner's PAN+ artifact (format 30). ----

/** The artifact's ranges for a channel's settings; null when they hold. */
export function checkPanPlus(x: PanPlus): string | null {
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
  if (x.law !== 3 && x.law !== 4.5 && x.law !== 6) return "The pan law puts the centre 3, 4.5 or 6 dB down.";
  if (!within(x.fold, -1, 1)) return "The fold goes from the left alone to the right alone.";
  if (!within(x.gl, -24, 6) || !within(x.gr, -24, 6)) return "The left and right gains go from −24 to +6 dB.";
  if (!within(x.ms, -1, 1)) return "Mid / Side goes from the mid alone to the side alone.";
  if (!within(x.t, 0, 1)) return "The Binaural amount goes from 0 to 100 %.";
  if (!within(x.blend.m, 0, 1) || !within(x.blend.s, 0, 1) || !within(x.blend.b, 0, 1)) return "Each corner of the blend goes from 0 to 100 %.";
  if (!within(x.spread, 0, 120)) return "The spread goes from 0° to 120°.";
  if (!within(x.itd, 0, 1.5) || !within(x.ild, 0, 1.5)) return "The time and level cues go from ×0 to ×1.5.";
  if (!within(x.head, 0.8, 1.25) || !within(x.pinna, 0.8, 1.25)) return "Head width and pinna size go from ×0.8 to ×1.25.";
  if (!within(x.fb, 0, 2)) return "Front/back goes from ×0 to ×2.";
  if (!within(x.colour, 0, 1) || !within(x.room, 0, 1) || !within(x.roomSize, 0, 1)) return "Colour, room and room size go from 0 to 100 %.";
  if (!(x.anchor === 0 || within(x.anchor, 40, 400))) return "The bass anchor is off or 40 to 400 Hz.";
  if (![0, 1, 2].includes(x.link.pos) || ![0, 1, 2].includes(x.link.wid)) return "A link is off, linked or offset.";
  return null;
}

/** The artifact's ranges for the mix's settings; null when they hold. */
export function checkPanPlusMix(x: PanPlusMix): string | null {
  if (x.range !== 30 && x.range !== 60 && x.range !== 90) return "The pan range is ±30°, ±60° or ±90°.";
  if (!(Number.isFinite(x.width) && x.width >= 0 && x.width <= 2)) return "Width goes from 0 to 200 %.";
  return null;
}

function withPanPlus(p: Project, stripId: string, change: (t: Track) => Track | string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (!t) return refuse("PAN+ is on channels only, and that channel is no longer in the project.");
  if (!t.panPlus) return refuse(`${t.name} still has the older panner: use the artifact's panner on it first.`);
  const next = change(t);
  if (typeof next === "string") return refuse(next);
  const why = checkPanPlus(next.panPlus!) ?? (next.position ? checkPlace(next.position.place) : null);
  if (why) return refuse(why);
  if (next.pan < -1 || next.pan > 1) return refuse("Pan goes from full left (−100) to full right (+100).");
  if (JSON.stringify([next.pan, next.panPlus, next.position]) === JSON.stringify([t.pan, t.panPlus, t.position])) return refuse("PAN+ already is set that way.");
  return done(bump({ ...p, tracks: p.tracks.map((x) => (x.id === stripId ? next : x)) }));
}

/** The dials that set a channel's position: pan (a stereo channel's balance), balance, the left
 *  or right gain, the fold and the binaural angle. */
export type PanPlusPositionDial = PositionDial | "gl" | "gr";

/** Move one of a channel's position dials; the dials Link ties to it follow, unless `alone` (⌘). */
export function setPanPlusPosition(p: Project, stripId: string, dial: PanPlusPositionDial, value: number, alone = false): Edit {
  if (!Number.isFinite(value)) return refuse("The dial needs a number.");
  if (dial === "gl" || dial === "gr") {
    if (value < -24 || value > 6) return refuse("The left and right gains go from −24 to +6 dB.");
  } else if (dial === "az") {
    if (value < -180 || value > 180) return refuse("The angle goes from −180° to 180°.");
  } else if (value < -1 || value > 1) {
    return refuse(dial === "fold" ? "The fold goes from the left alone to the right alone." : "Pan goes from full left (−100) to full right (+100).");
  }
  return withPanPlus(p, stripId, (t) => {
    const stereo = isStereoChannel(p, t);
    const d: PositionDial = dial === "gl" || dial === "gr" ? "bal" : dial;
    return movePosition(p, t, d, (s) => {
      if (dial === "gl" || dial === "gr") s.settings = { ...s.settings, [dial]: value };
      else if (dial === "bal" || (dial === "pan" && stereo)) s.settings = { ...s.settings, ...balGains(value) };
      else if (dial === "pan") s.pan = value;
      else if (dial === "fold") s.settings = { ...s.settings, fold: value };
      else s.place = { ...s.place, az: value };
    }, alone);
  });
}

/** Move a stereo channel's mid/side or spread; the other follows when Link ties them, unless
 *  `alone` (⌘). */
export function setPanPlusWidth(p: Project, stripId: string, dial: "ms" | "spread", value: number, alone = false): Edit {
  if (!Number.isFinite(value)) return refuse("The dial needs a number.");
  if (dial === "ms" && (value < -1 || value > 1)) return refuse("Mid / Side goes from the mid alone to the side alone.");
  if (dial === "spread" && (value < 0 || value > 120)) return refuse("The spread goes from 0° to 120°.");
  return withPanPlus(p, stripId, (t) => moveWidth(p, t, dial, value, alone));
}

/** The settings that move nothing else: the pan law, Keep level, the Binaural amount and blend,
 *  and the ear, head and room settings. */
export type PanPlusSettings = Pick<PanPlus, "law" | "keep" | "t" | "blend" | "itd" | "ild" | "head" | "pinna" | "fb" | "colour" | "room" | "roomSize" | "anchor" | "cues" | "sphere" | "doppler">;

export function setPanPlus(p: Project, stripId: string, patch: Partial<PanPlusSettings>): Edit {
  return withPanPlus(p, stripId, (t) => ({ ...t, panPlus: { ...t.panPlus!, ...patch } }));
}

/** A channel's position or width link: off, linked or offset. Going from off to linked snaps the
 *  linked dials to the pan (and a stereo channel's spread to its mid/side), as the artifact does. */
export function setPanPlusLink(p: Project, stripId: string, which: "pos" | "wid", mode: LinkMode): Edit {
  if (mode !== 0 && mode !== 1 && mode !== 2) return refuse("A link is off, linked or offset.");
  return withPanPlus(p, stripId, (t) => {
    const pp = t.panPlus!;
    const prev = pp.link[which];
    let next: Track = { ...t, panPlus: { ...pp, link: { ...pp.link, [which]: mode } } };
    if (mode === 1 && prev === 0) {
      const range = panPlusMixOf(p).range;
      const stereo = isStereoChannel(p, t);
      const pos = stereo ? balOf(pp) : t.pan;
      const place = panPlusPosition(t).place;
      const c = next.panPlus!;
      next = { ...next, panPlus: stereo ? { ...c, fold: pos, spread: spreadOfMs(c.ms) } : c, position: { ...panPlusPosition(t), place: { ...place, az: azOfP(pos, range, place.az) } } };
    }
    return next;
  });
}

/** PAN+'s settings for the whole mix: Link, the pan range (a new range moves every linked angle to
 *  where its pan points, ahead), Match loudness and the Stereo bounce's width. */
export function setPanPlusMix(p: Project, patch: Partial<PanPlusMix>): Edit {
  const now = panPlusMixOf(p);
  const next = { ...now, ...patch };
  const why = checkPanPlusMix(next);
  if (why) return refuse(why);
  if (p.panPlus && JSON.stringify(next) === JSON.stringify(now)) return refuse("PAN+ already is set that way.");
  const q = next.range !== now.range ? syncRange(p, next.range) : p;
  return done(bump({ ...q, panPlus: next }));
}

/** Give a channel from an older project the artifact's panner: its pan stays (a stereo channel's
 *  as its balance), its angle stays where it was heard, its link follows whether it was linked. */
export function usePanPlus(p: Project, stripId: string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (!t) return refuse("PAN+ is on channels only, and that channel is no longer in the project.");
  if (t.panPlus) return refuse(`${t.name} already has the artifact's panner.`);
  const pos = positionOf(t);
  const stereo = isStereoChannel(p, t);
  const pp: PanPlus = { ...PANPLUS_DEFAULT, ...(stereo ? { ...balGains(t.pan), fold: pos.linked ? t.pan : 0 } : {}), link: { pos: pos.linked ? 1 : 0, wid: 1 } };
  const next: Track = { ...t, panPlus: pp, position: { ...pos, place: placeOf(t) } };
  return done(bump({ ...p, tracks: p.tracks.map((x) => (x.id === stripId ? next : x)) }));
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

/** Delete one recorded Motion pass (owner's list for version 8: "Passes in movement-automation in
 *  PAN+ Binaural should be deletable"). The passes after it move up one; the active pass stays the
 *  same pass, and deleting the active one leaves the pass before it playing (or none). */
export function deleteMotionPass(p: Project, stripId: string, index: number): Edit {
  return withPosition(p, stripId, (pos) => {
    if (!Number.isInteger(index) || index < 0 || index >= pos.passes.length) return "That pass is not on the position lane.";
    const passes = pos.passes.filter((_, i) => i !== index);
    const active = pos.active === index ? Math.min(index, passes.length) - 1 : pos.active > index ? pos.active - 1 : pos.active;
    return { ...pos, passes, active };
  });
}

// ---------------------------------------------------------------------------------------------
// Group pan over strip pan (owner's list, 2026-12-19: "If strip sent to group, and group is given
// panning or binaural settings, group pan or binaural overrides strip pan or binaural").

/** Whether a group bus has been given a place of its own: a pan off centre, a pan lane, or a
 *  binaural place or motion of its own. */
export function groupPanned(g: Track): boolean {
  if (g.pan !== 0) return true;
  if (lanePoints(g, PAN).length > 0) return true;
  const pos = g.position;
  return !!pos && (!pos.linked || pos.passes.length > 0) && (pos.place.az !== 0 || pos.place.el !== 0 || pos.passes.length > 0);
}

const heardMemo = new WeakMap<Project, Project>();

/** The project as it is heard: a channel that feeds a panned group bus is centred in Mono and
 *  Stereo (the group's pan places the whole bus), and in Binaural takes the group's place and
 *  motion (in Binaural a group adds no pan of its own). Everything else is the project itself. */
export function heardPans(p: Project): Project {
  const had = heardMemo.get(p);
  if (had) return had;
  const groups = new Map((p.groups ?? []).filter(groupPanned).map((g) => [g.id, g]));
  let out = p;
  if (groups.size > 0 && p.tracks.some((t) => t.out !== undefined && groups.has(t.out))) {
    out = {
      ...p,
      tracks: p.tracks.map((t) => {
        const g = t.out === undefined ? undefined : groups.get(t.out);
        if (!g) return t;
        const gp = positionOf(g);
        const position: Position = { linked: false, place: placeOf(g), passes: gp.passes, active: gp.active };
        return { ...t, pan: 0, lanes: t.lanes.filter((l) => l.target !== "pan"), position };
      }),
    };
  }
  heardMemo.set(p, out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The binaural position on the Automation page (owner's list, 2026-12-19: "Binaural automation
// must show on the Automation page"). The position lane's playing pass, its points edited there.

/** Give a channel a binaural position lane to draw in: a pass with one point at its resting
 *  place at the start, playing. One step. */
export function addMotionLane(p: Project, stripId: string): Edit {
  const t = p.tracks.find((x) => x.id === stripId);
  if (t && !t.panPlus) return refuse(`${t.name} still has the older panner: open its PAN+ first.`);
  return withPosition(p, stripId, (pos, tr) => (pos.passes.length > 0 ? `${tr.name} already has a binaural position lane.` : { ...pos, passes: [[{ ...placeOf(tr), at: samples(0) }]], active: 0 }));
}

/** Replace the points of the playing pass (with none playing, the newest pass plays). A lane
 *  keeps at least one point; points are sorted, one per sample. One step. */
export function setMotionPoints(p: Project, stripId: string, points: readonly PlacePoint[]): Edit {
  if (points.length === 0) return refuse("A binaural position lane keeps at least one point: choose None in PAN+'s Pass to rest in place.");
  for (const q of points) {
    if (!Number.isSafeInteger(q.at) || q.at < 0) return refuse("A point must sit at a whole sample from zero.");
    const why = checkPlace(q);
    if (why) return refuse(why);
  }
  const sorted = [...points].sort((a, b) => a.at - b.at).filter((q, i, a) => i === a.length - 1 || a[i + 1]!.at !== q.at);
  return withPosition(p, stripId, (pos) => {
    if (pos.passes.length === 0) return { ...pos, passes: [sorted], active: 0 };
    const i = pos.active >= 0 ? pos.active : pos.passes.length - 1;
    return { ...pos, passes: pos.passes.map((x, j) => (j === i ? sorted : x)), active: i };
  });
}
