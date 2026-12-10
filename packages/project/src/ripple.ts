// ⇧⌘X ripple cut (draft p. 32; docs/spec/rooms/deck.md): the area is rounded to beat lines and
// must be at least a beat; the time is removed from every channel and everything later moves up;
// the grid loses those beats and closes with it (doubtful and pinned beats after the cut are
// renumbered). What else lives in project time (lanes, Smart-rider's pinned regions, PAN+'s
// recorded motion) moves with it, so the mix stays where the audio is (docs/spec/gaps.md).
import { removeArea } from "./edits.ts";
import { beatAt, beatTime, type Grid } from "./grid.ts";
import { bump, done, refuse, type Clip, type Edit, type LanePoint, type Module, type Project, type Take, type Track } from "./model.ts";
import { samples } from "./samples.ts";

/** The span a ripple cut of [from, to) removes: rounded to the nearest beat lines. */
export function rippleSpan(p: Project, from: number, to: number): { a: number; b: number; from: number; to: number } | string {
  const a = Math.round(beatAt(p, from));
  const b = Math.round(beatAt(p, to));
  if (b - a < 1) return "A ripple cut needs at least one beat: highlight a longer stretch.";
  const t0 = Math.max(0, Math.round(beatTime(p, a)));
  const t1 = Math.round(beatTime(p, b));
  if (t1 <= t0) return "A ripple cut needs at least one beat: highlight a longer stretch.";
  return { a, b, from: t0, to: t1 };
}

function shiftPoints<T extends { readonly at: number }>(pts: readonly T[], from: number, to: number): T[] {
  const d = to - from;
  return pts.filter((x) => x.at < from || x.at >= to).map((x) => (x.at >= to ? { ...x, at: samples(x.at - d) } : x));
}

function shiftModule(m: Module, from: number, to: number): Module {
  if (m.kind !== "rider") return m;
  const d = to - from;
  return { ...m, pins: m.pins.filter((x) => x.to <= from || x.from >= to).map((x) => (x.from >= to ? { ...x, from: samples(x.from - d), to: samples(x.to - d), points: shiftPoints<LanePoint>(x.points, from, to) } : x)) };
}

function shiftStrip(t: Track, from: number, to: number): Track {
  const d = to - from;
  const later = <C extends Clip>(c: C): C => (c.start >= to ? { ...c, start: samples(c.start - d) } : c);
  const fence = (k: Take): Take => {
    const f = (x: number) => (x >= to ? x - d : x > from ? from : x);
    return { ...k, fence: { from: samples(f(k.fence.from)), to: samples(f(k.fence.to)) } };
  };
  return {
    ...t,
    clips: t.clips.map(later),
    takes: t.takes.map(later).map(fence),
    lanes: t.lanes.map((l) => ({ ...l, passes: l.passes.map((ps) => shiftPoints(ps, from, to)) })),
    modules: t.modules.map((m) => shiftModule(m, from, to)),
    ...(t.position ? { position: { ...t.position, passes: t.position.passes.map((ps) => shiftPoints(ps, from, to)) } } : {}),
  };
}

function closeGrid(g: Grid, a: number, b: number): Grid | string {
  if (!g.beats) return g; // the straight grid is the same everywhere
  const n = b - a;
  const lo = Math.max(0, a);
  const hi = Math.min(g.beats.length, b);
  const d = (g.beats[hi] ?? g.beats[g.beats.length - 1]!) - (g.beats[lo] ?? 0);
  const beats = [...g.beats.slice(0, lo), ...g.beats.slice(hi).map((t) => t - (hi < g.beats!.length ? d : 0))];
  if (beats.length < 2) return "The cut would leave the grid with fewer than two beats. Reset the grid first.";
  const renumber = (xs: readonly number[]) => xs.filter((i) => i < a || i >= b).map((i) => (i >= b ? i - n : i));
  return { ...g, beats, conf: [...g.conf.slice(0, lo), ...g.conf.slice(hi)], doubt: renumber(g.doubt), pins: renumber(g.pins) };
}

/** Remove [from, to), rounded to beats, from every channel; later material and beats move up. */
export function rippleCut(p: Project, from: number, to: number): Edit & { readonly span?: { from: number; to: number } } {
  const span = rippleSpan(p, from, to);
  if (typeof span === "string") return refuse(span);
  const grid = closeGrid(p.grid, span.a, span.b);
  if (typeof grid === "string") return refuse(grid);
  // Cut every channel at the span's edges (an empty span is fine: the gap just closes).
  const cut = p.tracks.length ? removeArea(p, 0, p.tracks.length - 1, span.from, span.to) : refuse("");
  const q = cut.ok ? cut.project : p;
  const out: Project = {
    ...q,
    grid,
    tracks: q.tracks.map((t) => shiftStrip(t, span.from, span.to)),
    auxes: q.auxes.map((t) => shiftStrip(t, span.from, span.to)),
    ...(q.groups ? { groups: q.groups.map((t) => shiftStrip(t, span.from, span.to)) } : {}),
  };
  return { ...done(bump(out)), span: { from: span.from, to: span.to } };
}
