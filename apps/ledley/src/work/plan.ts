// Which renders a set of stems needs, in which order, and under which names. A name is made from
// everything that decides the sound, so a render is never used after what it was made from changed.
import { chainOf, compOf, drumClass, FADE, feedOf, GATE_OPENS, grooveOf, keyOf, LEDLEY_WASM_BASE64, masterOf, PER_NOTE, partStart, partValues, promotedOf, promotes, rhythmOf, SEAM, songLength, startOf, playedPart, wallOf, type Analysis, type Category, type Groove, type Part, type Session, type Sorted, type Stem, type Stretch } from "@md/ledley";
import type { Item, Piece, Render } from "./jobs.ts";

/** The engine itself: another build of it may sound different, so its renders are its own. */
const ENGINE = keyOf(LEDLEY_WASM_BASE64, GATE_OPENS, FADE, SEAM);

export interface FilePlan {
  readonly id: string;
  readonly job: Omit<Render, "source">;
  /** The render's name. */
  readonly out: string;
}
export interface CategoryPlan {
  readonly category: Category;
  readonly length: number;
  /** Every file as a lead: through the lead's own chain. The lead is made of those in `used`. */
  readonly takes: readonly FilePlan[];
  readonly leads: readonly FilePlan[];
  readonly comp: { readonly pieces: readonly Piece[]; readonly out: string } | null;
  /** The lead's own render. */
  readonly lead: string;
  /** Whose lead the files are matched to; null: nobody's. */
  readonly feed: Category | null;
  /** Every file as it is summed. */
  readonly files: readonly FilePlan[];
}

/** The stretches of a category's lead: one file throughout, or the comp. */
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
const memo = new WeakMap<Session, { analyses: number; plans: Map<string, CategoryPlan>; leads: Map<string, string>; grooves: Map<string, { readonly groove: Groove; readonly old: boolean }> }>();
const kept = (s: Session, version: number) => {
  let m = memo.get(s);
  if (!m || m.analyses !== version) memo.set(s, (m = { analyses: version, plans: new Map(), leads: new Map(), grooves: new Map() }));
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
/** The groove of a song, from its lead tracks' leads. `old`: some of them were read on other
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
  const [alone, summed] = [chainOf(s, c.id, c.part.kind, "lead"), chainOf(s, c.id, c.part.kind)];
  const pieces = piecesOf(s, c);
  const own = new Set(pieces.map((p) => p.file));
  const rhythm = rhythmOf(s, c.song, sorted.categories)[0];
  const { groove } = grooveFor(s, sorted, analyses, version, c.song);
  // The steps that come after a file was moved find its notes where they are played by then.
  const movedPart = playedPart(c.part, groove);
  const grooveKey = keyOf([...groove]);
  const partKey = keyOf([...partValues(c.part, drumClass)], c.part.kind);
  const files = new Map(s.files.map((f) => [f.id, f]));
  // The lead is sent to a side-chain: with none, or with both steps off, a file is matched to nothing.
  const matched = summed.shape.on || summed.phase.on;
  const feed = matched ? feedOf(s, c, sorted.categories) : null;
  // Waves line up only with another recording of the same notes: toward another part's lead, only
  // the spectrum is matched.
  const chain = feed && feed.id !== c.id ? { ...summed, phase: { ...summed.phase, on: false } } : summed;
  const plan = (id: string, x: typeof chain, lead: string | null, kind: string): FilePlan => {
    const a = analyses.get(id)!;
    const f = files.get(id)!;
    const offset = startOf(a, c.part);
    // One recording that sets the groove keeps its own time; everything else follows it, and so does
    // each take of a comp, which sets it only in its own stretches.
    const free = rhythm?.id === c.id && own.size === 1 && own.has(id);
    const late = lead ? [x.shape, x.phase] : null;
    const wall = x.top.on ? wallOf(a) : null;
    const out = `${kind}${keyOf(ENGINE, f.id, f.path, f.size, f.modified, s.rate, offset, a.octave, a.of, a.copies ?? 0, readKey(a.reads), partKey, x.cut, wall && [wall, x.top], x.noise, x.pitch, x.time, x.ride, x.gate, late, lead, free ? (x.time.on && kind === "f" ? `own ${grooveKey}` : "own") : grooveKey, length)}`;
    return { id, out, job: { do: "render", part: c.part, moved: x.time.on ? movedPart : c.part, at: { offset, octave: a.octave, reads: a.reads, copies: a.copies ?? [], wall }, chain: x, groove: free ? null : groove, length, lead, out } };
  };
  const takes = c.files.map((f) => plan(f.id, alone, null, "a"));
  const name = new Map(takes.map((p) => [p.id, p.out]));
  const single = pieces.length === 1 && pieces[0]!.gain === 0;
  const cut = pieces.map(({ file, ...p }) => ({ ...p, name: name.get(file)! }));
  const comp = single ? null : { pieces: cut, out: `c${keyOf(ENGINE, cut, length)}` };
  const lead = comp?.out ?? name.get(pieces[0]!.file)!;
  // A lead hangs on nobody's side-chain, so two parts may each be matched to the other's.
  m.leads.set(c.id, lead);
  const fed = feed && (feed.id === c.id ? lead : (m.leads.get(feed.id) ?? planCategory(s, sorted, analyses, version, feed).lead));
  const out: CategoryPlan = { category: c, length, takes, leads: takes.filter((p) => own.has(p.id)), comp, lead, feed, files: c.files.map((f) => plan(f.id, chain, fed, "f")) };
  m.plans.set(c.id, out);
  return out;
}

export const looseName = (s: Session, id: string): string => {
  const f = s.files.find((x) => x.id === id)!;
  return `l${keyOf(ENGINE, f.id, f.path, f.size, f.modified, s.rate)}`;
};

/** The renders a stem is summed from, with where each file sits and what a lead took out of it. */
export function itemsOf(s: Session, sorted: Sorted, analyses: ReadonlyMap<string, Analysis>, version: number, stem: Stem, pans: ReadonlyMap<string, number>): { items: Item[]; length: number } {
  if (stem.loose) return { items: stem.from[0]!.files.map((id) => ({ name: looseName(s, id), pan: 0, cuts: [] })), length: 0 };
  const length = songLength(s, stem.song);
  const items: Item[] = [];
  const plan = (id: string) => planCategory(s, sorted, analyses, version, sorted.categories.find((x) => x.id === id)!);
  for (const f of stem.from) {
    const p = plan(f.category);
    const want = new Set(f.files);
    const taken = promotes(s, p.category) ? promotedOf(piecesOf(s, p.category)) : null;
    for (const x of p.files) if (want.has(x.id)) {
      const cuts = taken?.get(x.id) ?? [];
      // All of it is in the lead: nothing is left to sum.
      if (cuts.some(([a, b]) => a <= 0 && b >= length)) continue;
      items.push({ name: x.out, pan: pans.get(x.id) ?? 0, cuts });
    }
  }
  // A lead stays in the middle.
  for (const id of stem.masters) items.push({ name: plan(id).lead, pan: 0, cuts: [] });
  return { items, length };
}
