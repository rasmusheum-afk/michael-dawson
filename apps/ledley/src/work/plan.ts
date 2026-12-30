// Which renders a set of stems needs, in which order, and under which names. A name is made from
// everything that decides the sound, so a render is never used after what it was made from changed.
import { chainOf, compOf, drumClass, grooveOf, keyOf, LEDLEY_WASM_BASE64, masterOf, partValues, rhythmOf, songLength, startOf, type Analysis, type Category, type Session, type Sorted, type Stem, type Stretch } from "@md/ledley";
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
const memo = new WeakMap<Session, { analyses: number; plans: Map<string, CategoryPlan> }>();

export function planCategory(s: Session, sorted: Sorted, analyses: ReadonlyMap<string, Analysis>, version: number, c: Category): CategoryPlan {
  let m = memo.get(s);
  if (!m || m.analyses !== version) memo.set(s, (m = { analyses: version, plans: new Map() }));
  const had = m.plans.get(c.id);
  if (had) return had;
  const length = songLength(s, c.song);
  const chain = chainOf(s, c.id, c.part.kind);
  const pieces = piecesOf(s, c);
  const own = new Set(pieces.map((p) => p.file));
  const rhythm = rhythmOf(s, c.song, sorted.categories);
  const groove = rhythm ? grooveOf(rhythm.part, piecesOf(s, rhythm), analyses) : new Float64Array(0);
  const grooveKey = keyOf([...groove]);
  const partKey = keyOf([...partValues(c.part, drumClass)], c.part.kind);
  const files = new Map(s.files.map((f) => [f.id, f]));
  const early = keyOf(chain.cut, chain.noise, chain.pitch, chain.time, chain.ride);
  const late = keyOf(chain.shape, chain.phase);
  const plan = (id: string, tier: number) => {
    const a = analyses.get(id)!;
    const f = files.get(id)!;
    const offset = startOf(a, c.part);
    // The reference keeps its own time; everything else follows it.
    const free = rhythm?.id === c.id && own.has(id);
    const first = `a${keyOf(ENGINE, f.id, f.path, f.size, f.modified, s.rate, offset, a.octave, a.of, a.copies ?? 0, readKey(a.reads), partKey, early, chain.pitch.modes[tier - 1], free ? "own" : grooveKey, length)}`;
    const base = { do: "render", part: c.part, at: { offset, octave: a.octave, reads: a.reads, copies: a.copies ?? [] }, tier, chain, groove: free ? null : groove, length } as const;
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
