// The song's groove: how early or late its lead tracks play, through the song. The grid, the MIDI
// and every recording go with it. It is worked out from what was read of the leads and never kept:
// the notes in the session stay where they were written, in "written" samples, and lie in the song
// that much later, in "played" ones.
import { PER_NOTE, type Analysis, type Category, type Sorted } from "./sort.ts";
import type { Part, Session, Song } from "./model.ts";
import type { Stretch } from "./plan.ts";
import { beatAt, fromPlayed, played, type Groove, type Timed } from "./timeline.ts";

/** The categories whose master leads set the groove, the first one first: the user's, else the
 *  largest percussion one that plays everything, else any percussion. None: the MIDI's own time. */
export function rhythmOf(s: Session, song: string, cats: Sorted["categories"]): readonly Category[] {
  const here = cats.filter((c) => c.song === song);
  const own = s.rhythm[song];
  if (own) {
    // Sorted anew a category may have another name: its part's largest one stands in for it.
    const leads = new Set<Category>();
    for (const id of own) {
      const c = here.find((c) => c.id === id) ?? here.filter((c) => c.part.id === id.slice(0, id.indexOf("|")) && !own.includes(c.id)).sort((a, b) => b.files.length - a.files.length)[0];
      if (c) leads.add(c);
    }
    if (leads.size || !own.length) return [...leads];
  }
  const drums = here.filter((c) => c.part.kind === "percussion");
  return drums.sort((a, b) => Number(b.id.includes("|all|")) - Number(a.id.includes("|all|")) || b.files.length - a.files.length).slice(0, 1);
}

type Point = { readonly at: number; readonly beat: number; readonly late: number };
const middle = (v: readonly number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;

/** Where one lead plays, note by note. A hit unlike the one a beat before and the one a beat after is
 *  wild and moves nothing; every second eighth coming late is swing, and stays. */
function pointsOf(song: Song, part: Part, pieces: readonly Pick<Stretch, "from" | "to" | "file">[], analyses: Pick<ReadonlyMap<string, Analysis>, "get">): Point[] {
  const pts: { at: number; beat: number; late: number }[] = [];
  part.notes.forEach((n, i) => {
    // Marks lie where the song is played, so a hit belongs to the take that plays it in its own stretch.
    const lateIn = (x: { readonly file: string }) => {
      const r = analyses.get(x.file)?.reads;
      return r?.[i * PER_NOTE + 1] === 1 ? r[i * PER_NOTE + 2] ?? null : null;
    };
    const near = pieces.filter((x) => n.start >= x.from - 4_800 && n.start < x.to + 4_800);
    const p = near.find((x) => {
      const at = n.start + (lateIn(x) ?? 0);
      return at >= x.from && at < x.to;
    }) ?? near.find((x) => n.start >= x.from && n.start < x.to);
    const late = p ? lateIn(p) : null;
    if (late === null) return;
    const last = pts[pts.length - 1];
    // Hits that start together count as one.
    if (last && n.start - last.at < 480) last.late = (last.late + late) / 2;
    else pts.push({ at: n.start, beat: beatAt(song, n.start), late });
  });
  let [a, b] = [0, 0];
  return pts.map((p, i) => {
    while (a < pts.length && pts[a]!.beat < p.beat - 1.1) a++;
    while (b < pts.length - 1 && pts[b]!.beat < p.beat + 0.9) b++;
    const [x, y] = [pts[a]!, pts[b]!];
    const [before, after] = [Math.abs(p.beat - 1 - x.beat) <= 0.1, Math.abs(p.beat + 1 - y.beat) <= 0.1];
    // At the ends, and beside a gap, a neighbour stands in for the one missing.
    const l = before ? x : pts[i - 1] ?? pts[i + 1];
    const r = after ? y : pts[i + 1] ?? pts[i - 1];
    return l && r && l !== r && ((before && after) || Math.abs(p.late - middle([l.late, p.late, r.late])) > 1_200) ? { ...p, late: middle([l.late, p.late, r.late]) } : p;
  });
}

const lateAt = (g: readonly Point[], beat: number): number => {
  const i = g.findIndex((p) => p.beat > beat);
  const [a, b] = [g[i < 0 ? g.length - 1 : i - 1], g[i]];
  return a && b ? a.late + ((b.late - a.late) * (beat - a.beat)) / (b.beat - a.beat) : (a ?? b)?.late ?? 0;
};
/** Where the leads so far are silent for more than a beat, the next one tells the time. It is first
 *  brought to their feel: as late in the middle as they are where both play. */
function fill(g: readonly Point[], next: readonly Point[]): Point[] {
  if (!g.length) return [...next];
  const free: Point[] = [];
  const by: number[] = [];
  let i = 0;
  for (const p of next) {
    while (i < g.length && g[i]!.beat <= p.beat) i++;
    const [a, b] = [g[i - 1], g[i]];
    const silent = (!a || !b || b.beat - a.beat > 1.01) && (!a || p.beat - a.beat > 0.45) && (!b || b.beat - p.beat > 0.45);
    if (silent) free.push(p);
    else by.push(p.late - lateAt(g, p.beat));
  }
  const d = by.length >= 3 ? middle(by) : 0;
  return [...g, ...free.map((p) => ({ ...p, late: p.late - d }))].sort((a, b) => a.at - b.at);
}

/** One lead track: its part, what its master lead is made of, and its recordings' readings. */
export interface LeadTrack {
  readonly part: Part;
  readonly pieces: readonly Pick<Stretch, "from" | "to" | "file">[];
}
/** Pairs of written sample and lateness, from the first lead and, where it is silent, the next. */
export function grooveOf(song: Song, leads: readonly LeadTrack[], analyses: Pick<ReadonlyMap<string, Analysis>, "get">): Groove {
  const g = leads.reduce<Point[]>((m, l) => fill(m, pointsOf(song, l.part, l.pieces, analyses)), []);
  const out: number[] = [];
  let [from, to] = [0, 0];
  for (const p of g) {
    // Time only goes forward: two notes never change places.
    const at = out.length ? Math.max(p.at + p.late, to + (p.at - from) / 4) : p.at + p.late;
    out.push(p.at, at - p.at);
    [from, to] = [p.at, at];
  }
  return new Float64Array(out);
}

/** A part's notes where they are played. */
export function playedPart(p: Part, groove: Groove): Part {
  if (!groove.length) return p;
  return { ...p, notes: p.notes.map((n) => {
    const start = Math.max(0, Math.round(played(groove, n.start)));
    return { ...n, start, length: Math.max(1, Math.round(played(groove, n.start + n.length)) - start) };
  }) };
}
/** Notes changed as they are played, back as they are written; those left alone are as they were. */
export function writtenNotes(p: Part, groove: Groove, list: Part["notes"]): Part["notes"] {
  if (!groove.length) return list;
  const [was, seen] = [new Map(p.notes.map((n) => [n.id, n])), new Map(playedPart(p, groove).notes.map((n) => [n.id, n]))];
  return list.map((n) => {
    const [w, v] = [was.get(n.id), seen.get(n.id)];
    // An end that was left alone stays as written, and a note only moved is as long as it was.
    const start = w && v?.start === n.start ? w.start : n.start <= 0 ? 0 : Math.max(0, Math.round(fromPlayed(groove, n.start)));
    if (w && v?.length === n.length) return { ...n, start, length: w.length };
    const end = w && v && v.start + v.length === n.start + n.length ? w.start + w.length : Math.round(fromPlayed(groove, n.start + n.length));
    return { ...n, start, length: Math.max(1, end - start) };
  });
}
/** A song whose grid lies where it is played. */
export const playedSong = (song: Song, groove: Groove): Timed => (groove.length ? { ...song, groove } : song);
