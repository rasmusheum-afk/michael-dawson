// Which renders a set of stems needs, in which order, and under which names. A name is made from
// everything that decides the sound, so a render is never used after what it was made from changed.
import { chainOf, compOf, drumClass, grooveOf, keyOf, LEDLEY_WASM_BASE64, masterOf, PER_NOTE, partStart, partValues, rhythmOf, songLength, startOf, playedPart, type Analysis, type Category, type Groove, type Part, type Session, type Sorted, type Stem, type Stretch } from "@md/ledley";
import type { Piece, Render } from "./jobs.ts";

/** The engine itself: another build of it may sound different, so its renders are its own. */
const ENGINE = keyOf(LEDLEY_WASM_BASE64);

export interface FilePlan {
  readonly id: string;
  readonly job: Omit<Render, "source" | "have">;
  /** The file after step five, and the finished one. */
  readonly first: string;
  readonly out: string;
}
export interface CategoryPlan {
  readonly category: Category;
  readonly length: number;
  /** The files the master lead is made of, only as far as step five. */
  readonly leads: readonly FilePlan[];
  readonly comp: { readonly pieces: readonly Piece[]; readonly out: string } | null;
  /** The master lead's own render. */
  readonly lead: string;
  readonly files: readonly FilePlan[];
}

/** The stretches of a category's master lead: one file throughout, or the comp. */
export function piecesOf(s: Session, c: Category): Stretch[] {
  const m = masterOf(s, c);
  const length = songLength(s, c.song);
  return "comp" in m ? compOf(c, s.categories[c.id], length, s.rate) : [{ from: 0, to: length, file: m.file, gain: 0, fadeIn: 0, fadeOut: 0 }];
}

/** What was read of a recording steers its pitch and timing, so it is part of its render's name. */
const readKeys = new WeakMap<Analysis["reads"], string>();
const readKey = (r: Analysis["reads"]) => {
  let k = readKeys.get(r);
  if (!k) readKeys.set(r, (k = keyOf(r)));
  return k;
};
/** A part's notes in short, counted from `from`. */
export const notesKey = (p: Part, from: number) => keyOf(p.kind, p.notes.map((n) => [n.start - from, n.length, n.key, n.fine, n.glide ?? 0]));
const partKeys = new WeakMap<Part, string>();
/** Colour and label decide nothing that is read from a recording, nor does where the part lies. */
export function partKey(p: Part): string {
  let k = partKeys.get(p);
  if (!k) partKeys.set(p, (k = notesKey(p, partStart(p))));
  return k;
}

/** What was worked out for a session as it is, thrown away when a recording is read anew. */
const memo = new WeakMap<Session, { analyses: number; plans: Map<string, CategoryPlan>; grooves: Map<string, { readonly groove: Groove; readonly old: boolean }> }>();
const kept = (s: Session, version: number) => {
  let m = memo.get(s);
  if (!m || m.analyses !== version) memo.set(s, (m = { analyses: version, plans: new Map(), grooves: new Map() }));
  return m;
};

type Seen = { readonly parts: ReadonlyMap<string, Part>; readonly own: readonly string[] | undefined; readonly groove: Groove };
const seen = new Map<string, Seen>();
/** Few enough notes were moved that a groove read before still holds: a note edited by hand stays where
 *  it was dropped, while a part quantized anew has to be read again. */
const alike = (was: Part, now: Part | undefined): boolean => {
  if (!now) return false;
  const at = new Map(now.notes.map((n) => [n.id, n.start]));
  return was.notes.filter((n) => at.get(n.id) !== n.start).length <= was.notes.length / 4;
};
/** The groove of a song, from its lead tracks' master leads. `old`: some of them were read on other
 *  notes than there are now; the groove is then the last one seen, or what the others tell, and
 *  nothing is rendered to it. */
export function grooveFor(s: Session, sorted: Sorted, analyses: ReadonlyMap<string, Analysis>, version: number, song: string): { readonly groove: Groove; readonly old: boolean } {
  const { grooves } = kept(s, version);
  const had = grooves.get(song);
  if (had) return had;
  const x = s.songs.find((q) => q.id === song)!;
  const own = s.rhythm[song];
  const now = new Map(s.parts.map((p) => [p.id, p]));
  const fresh = (a: Analysis | undefined) => {
    const p = a && now.get(a.part ?? "");
    return !!p && a!.of === partKey(p) && a!.reads.length === p.notes.length * PER_NOTE;
  };
  const cats = rhythmOf(s, song, sorted.categories);
  // A category none of whose recordings are read on the notes as they are is not among the sorted.
  const parts = new Set([...cats.map((c) => c.part.id), ...(own ? own.map((id) => id.slice(0, id.indexOf("|"))) : s.parts.filter((p) => p.song === song && p.kind === "percussion").map((p) => p.id))]);
  const old = (!own || own.length > 0) && s.files.some((f) => {
    const a = analyses.get(f.id);
    return !!a && !s.rulings[f.id]?.out && now.has(a.part ?? "") && parts.has(a.part!) && !fresh(a);
  });
  const key = `${s.id} ${song}`;
  const last = seen.get(key);
  let groove: Groove;
  if (old && last && last.own === own && [...last.parts].every(([id, p]) => alike(p, now.get(id)))) groove = last.groove;
  else {
    groove = grooveOf(x, cats.map((c) => ({ part: c.part, pieces: piecesOf(s, c) })), { get: (id: string) => (fresh(analyses.get(id)) ? analyses.get(id) : undefined) });
    if (!old) seen.set(key, { parts: new Map(cats.map((c) => [c.part.id, c.part])), own, groove });
  }
  const out = { groove, old };
  grooves.set(song, out);
  return out;
}

export function planCategory(s: Session, sorted: Sorted, analyses: ReadonlyMap<string, Analysis>, version: number, c: Category): CategoryPlan {
  const m = kept(s, version);
  const had = m.plans.get(c.id);
  if (had) return had;
  const length = songLength(s, c.song);
  const chain = chainOf(s, c.id, c.part.kind);
  const pieces = piecesOf(s, c);
  const own = new Set(pieces.map((p) => p.file));
  const rhythm = rhythmOf(s, c.song, sorted.categories)[0];
  const { groove } = grooveFor(s, sorted, analyses, version, c.song);
  // The steps that come after a file was moved find its notes where they are played by then.
  const moved = chain.time.on ? playedPart(c.part, groove) : c.part;
  const grooveKey = keyOf([...groove]);
  const partKey = keyOf([...partValues(c.part, drumClass)], c.part.kind);
  const files = new Map(s.files.map((f) => [f.id, f]));
  const early = keyOf(chain.cut, chain.noise, chain.pitch, chain.time, chain.ride);
  const late = keyOf(chain.shape, chain.phase, chain.time.on ? grooveKey : "");
  const plan = (id: string, tier: number) => {
    const a = analyses.get(id)!;
    const f = files.get(id)!;
    const offset = startOf(a, c.part);
    // One recording that sets the groove keeps its own time; everything else follows it, and so does
    // each take of a comp, which sets it only in its own stretches.
    const free = rhythm?.id === c.id && own.size === 1 && own.has(id);
    const first = `a${keyOf(ENGINE, f.id, f.path, f.size, f.modified, s.rate, offset, a.octave, a.of, a.copies ?? 0, readKey(a.reads), partKey, early, chain.pitch.modes[tier - 1], free ? "own" : grooveKey, length)}`;
    const base = { do: "render", part: c.part, moved, at: { offset, octave: a.octave, reads: a.reads, copies: a.copies ?? [] }, tier, chain, groove: free ? null : groove, length } as const;
    return { id, first, base };
  };
  const all = c.files.map((f) => plan(f.id, f.tier));
  const name = new Map(all.map((p) => [p.id, p.first]));
  const leads = all.filter((p) => own.has(p.id)).map((p) => ({ id: p.id, first: p.first, out: p.first, job: { ...p.base, first: p.first, lead: null, out: null } }));
  const single = pieces.length === 1 && pieces[0]!.gain === 0;
  const cut = pieces.map(({ file, ...p }) => ({ ...p, name: name.get(file)! }));
  const comp = single ? null : { pieces: cut, out: `c${keyOf(ENGINE, cut, length)}` };
  const lead = comp?.out ?? name.get(pieces[0]!.file)!;
  const shaped = chain.shape.on || chain.phase.on;
  const out: CategoryPlan = {
    category: c, length, leads, comp, lead,
    files: all.map((p) => {
      // One file as the master lead is finished after step five: there is nothing to match it to.
      if ((single && own.has(p.id)) || !shaped) return { id: p.id, first: p.first, out: p.first, job: { ...p.base, first: p.first, lead: null, out: null } };
      const o = `f${keyOf(p.first, lead, late, partKey)}`;
      return { id: p.id, first: p.first, out: o, job: { ...p.base, first: own.has(p.id) ? p.first : null, lead, out: o } };
    }),
  };
  m.plans.set(c.id, out);
  return out;
}

export const looseName = (s: Session, id: string): string => {
  const f = s.files.find((x) => x.id === id)!;
  return `l${keyOf(ENGINE, f.id, f.path, f.size, f.modified, s.rate)}`;
};

/** The renders a stem is summed from, with where each file sits. */
export function itemsOf(s: Session, sorted: Sorted, analyses: ReadonlyMap<string, Analysis>, version: number, stem: Stem, pans: ReadonlyMap<string, number>): { items: { name: string; pan: number }[]; length: number } {
  if (stem.loose) return { items: stem.from[0]!.files.map((id) => ({ name: looseName(s, id), pan: 0 })), length: 0 };
  const length = songLength(s, stem.song);
  // A master lead that is one of the ticked files is not summed twice; it stays in the middle.
  const items = new Map<string, number>();
  const plan = (id: string) => planCategory(s, sorted, analyses, version, sorted.categories.find((x) => x.id === id)!);
  for (const f of stem.from) {
    const p = plan(f.category);
    const want = new Set(f.files);
    for (const x of p.files) if (want.has(x.id)) items.set(x.out, pans.get(x.id) ?? 0);
  }
  for (const id of stem.masters) items.set(plan(id).lead, 0);
  return { items: [...items].map(([name, pan]) => ({ name, pan })), length };
}
