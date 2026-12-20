// The shared chord lane (build prompt §11, §13, "Chord and MIDI input"; draft p. 55). One lane of
// chord blocks in project time that Pitch and Bloom read; no module keeps chords of its own.
// Chords come in typed as symbols or from a MIDI file. A symbol is read by stacking thirds up to
// the 13th (p. 55: Dm13 gives D E F G A B C). Every change is one named step; a symbol that does
// not read is refused in words and changes nothing.
import { barOfBeat, barStart, beatAt, beatTime, meterOfBar } from "./grid.ts";
import { bump, done, refuse, takeId, type ChordBlock, type Edit, type Project } from "./model.ts";

const LETTERS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;

/** A chord read from its symbol: the root and bass as pitch classes, the chord tones (root,
 *  third, fifth, seventh) and the extensions (9, 11, 13 and added tones), each a 12-bit mask with
 *  bit 0 = C. */
export interface ChordTones {
  readonly root: number;
  readonly bass: number;
  readonly tones: number;
  readonly extensions: number;
}

const bit = (root: number, iv: number) => 1 << (((root + iv) % 12) + 12) % 12;

/** Read a chord symbol: a root (C, F♯, Bb), a quality and extensions, and an optional slash bass.
 *  Null when it does not read. */
export function parseChord(symbol: string): ChordTones | null {
  const s = symbol.trim().replace(/♯/g, "#").replace(/♭/g, "b").replace(/−/g, "-").replace(/Δ/g, "maj").replace(/°/g, "dim").replace(/ø/g, "m7b5");
  const m = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(s);
  if (!m) return null;
  const root = (LETTERS[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? 11 : 0)) % 12;
  const bass = m[4] ? (LETTERS[m[4]]! + (m[5] === "#" ? 1 : m[5] === "b" ? 11 : 0)) % 12 : root;
  let q = m[3]!;
  // The triad.
  let third: number | null = 4;
  let fifth = 7;
  let seventh: number | null = null;
  let ext: number[] = [];
  const take = (re: RegExp) => {
    const x = re.exec(q);
    if (!x) return null;
    q = q.slice(x[0].length);
    return x;
  };
  let minor = false;
  let dim = false;
  if (take(/^(m7b5|min7b5|-7b5)/)) {
    third = 3;
    fifth = 6;
    seventh = 10;
  } else if (take(/^(dim|o)/)) {
    third = 3;
    fifth = 6;
    dim = true;
  } else if (take(/^(aug|\+)/)) {
    fifth = 8;
  } else if (take(/^(min|mi|m(?!aj)|-)/)) {
    third = 3;
    minor = true;
  }
  // A seventh, or a 9, 11 or 13 that stacks the thirds under it.
  const major7 = take(/^(maj|ma|M)/) !== null;
  const n = take(/^(13|11|9|7|6)/);
  if (n) {
    const k = Number(n[1]);
    if (k === 6) ext.push(9);
    else {
      if (seventh === null) seventh = major7 ? 11 : dim ? 9 : 10;
      if (k >= 9) ext.push(2);
      if (k >= 11) ext.push(5);
      if (k >= 13) ext.push(9);
    }
  } else if (major7) {
    if (q.length > 0 && !/^(add|sus|[#b(])/.test(q)) return null;
    seventh = 11;
  }
  if (minor && seventh === null && n && Number(n[1]) === 6) ext = [9];
  // Suspensions, additions and alterations, in any order.
  while (q.length > 0) {
    const add = take(/^add(9|11|13|2|4|6)/);
    if (add) {
      ext.push({ 2: 2, 9: 2, 4: 5, 11: 5, 6: 9, 13: 9 }[Number(add[1]) as 2]!);
    } else if (take(/^sus2/)) {
      third = null;
      ext.push(2);
    } else if (take(/^sus4?/)) {
      third = null;
      ext.push(5);
    } else if (take(/^\(/) || take(/^\)/) || take(/^,/)) continue;
    else {
      const x = take(/^([#b])(5|9|11|13)/);
      if (!x) return null;
      const up = x[1] === "#" ? 1 : -1;
      const deg = Number(x[2]);
      if (deg === 5) fifth = 7 + up;
      else {
        const base = { 9: 2, 11: 5, 13: 9 }[deg]!;
        ext = ext.filter((e) => e !== base);
        ext.push(base + up);
      }
    }
  }
  let tones = bit(root, 0) | bit(root, fifth);
  if (third !== null) tones |= bit(root, third);
  if (seventh !== null) tones |= bit(root, seventh);
  let extensions = 0;
  for (const e of ext) extensions |= bit(root, e);
  extensions &= ~tones;
  if (bass !== root) extensions |= 1 << bass;
  return { root, bass, tones, extensions };
}

/** The pitch class's name: C, C♯, D, E♭… */
export const pitchClassName = (pc: number) => NAMES[((pc % 12) + 12) % 12]!;

/** The chord's notes in words, for its block's name: "D F A C E G B". */
export function chordNotes(c: ChordTones): string {
  const out: string[] = [];
  for (let k = 0; k < 12; k++) {
    const pc = (c.root + k) % 12;
    if ((c.tones | c.extensions) & (1 << pc)) out.push(pitchClassName(pc));
  }
  return out.join(" ");
}

/** The project's chord blocks, in time order. */
export const chordsOf = (p: Project): readonly ChordBlock[] => p.chords ?? [];

/** Every chord block that overlaps [from, to), with its allowed pitch classes (tones and
 *  extensions), in project samples. */
export function chordSpans(p: Project, from: number, to: number): { from: number; to: number; mask: number }[] {
  const out: { from: number; to: number; mask: number }[] = [];
  for (const b of chordsOf(p)) {
    if (b.start + b.length <= from || b.start >= to) continue;
    const c = parseChord(b.symbol);
    if (!c) continue;
    out.push({ from: b.start, to: b.start + b.length, mask: c.tones | c.extensions });
  }
  return out;
}

/** Every chord block that overlaps [from, to), read: its span in project samples, root, tones
 *  and extensions. */
export function chordsIn(p: Project, from: number, to: number): { from: number; to: number; root: number; tones: number; extensions: number; bass: number }[] {
  const out: { from: number; to: number; root: number; tones: number; extensions: number; bass: number }[] = [];
  for (const b of chordsOf(p)) {
    if (b.start + b.length <= from || b.start >= to) continue;
    const c = parseChord(b.symbol);
    if (c) out.push({ from: b.start, to: b.start + b.length, root: c.root, tones: c.tones, extensions: c.extensions, bass: c.bass });
  }
  return out;
}

function check(blocks: readonly ChordBlock[]): string | null {
  for (const b of blocks) {
    if (!Number.isSafeInteger(b.start) || b.start < 0 || !Number.isSafeInteger(b.length) || b.length <= 0) return "A chord sits at a whole sample from the start and lasts at least one.";
    if (parseChord(b.symbol) === null) return `“${b.symbol}” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.`;
  }
  return null;
}

const sorted = (bs: readonly ChordBlock[]) => [...bs].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

/** Put blocks on the lane: anything they cover is cut back or taken away (the lane holds one chord
 *  at a time). */
function place(p: Project, add: readonly ChordBlock[]): readonly ChordBlock[] {
  let out = [...chordsOf(p)];
  for (const n of add) {
    const e = n.start + n.length;
    const next: ChordBlock[] = [];
    for (const b of out) {
      const be = b.start + b.length;
      if (be <= n.start || b.start >= e) next.push(b);
      else {
        if (b.start < n.start) next.push({ ...b, length: n.start - b.start });
        if (be > e) next.push({ ...b, id: b.start < n.start ? `${b.id}r` : b.id, start: e, length: be - e });
      }
    }
    out = [...next, n];
  }
  return sorted(out);
}

/** The bar that holds sample `t`, as the grid has it: its start and its length. Bars count from
 *  bar 1's beat, so the pre-roll's bars line up with it (owner's notes, 2026-12-09), each in the
 *  time signature the lane gives it (owner's notes, 2026-12-10). */
export function barAt(p: Project, t: number): { start: number; length: number } {
  const { bar } = barOfBeat(p, Math.floor(beatAt(p, t) + 1e-9));
  const b = barStart(p, bar);
  const start = Math.max(0, Math.round(beatTime(p, b)));
  return { start, length: Math.max(1, Math.round(beatTime(p, b + meterOfBar(p, bar).beats)) - start) };
}

/** Type chords from the bar that holds `at`: symbols split by spaces or bars ("C Am | F G7"), one
 *  bar each. One step. */
export function typeChords(p: Project, at: number, text: string, opts: { readonly fromBeat?: boolean } = {}): Edit {
  const words = text.split(/[\s|]+/).filter((w) => w.length > 0);
  if (words.length === 0) return refuse("Type one or more chords, such as C Am F G7.");
  for (const w of words) if (parseChord(w) === null) return refuse(`“${w}” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.`);
  let q = p;
  // From the bar that holds `at`; with `fromBeat` (a click on the lane, owner's list, 2026-12-20:
  // "snaps chords away from click"), from the beat nearest the click, the first chord running to
  // its bar's end or to the next chord on the lane, whichever is sooner, so it masks none.
  const t0 = opts.fromBeat ? Math.max(0, Math.round(beatTime(p, Math.round(beatAt(p, at))))) : barAt(p, at).start;
  const nextOld = chordsOf(p).filter((b) => b.start > t0).sort((a, b) => a.start - b.start)[0];
  let t = t0;
  const add: ChordBlock[] = [];
  for (const w of words) {
    const bar = barAt(p, t);
    const [id, r] = takeId(q, "ch");
    q = r;
    let end = bar.start + bar.length;
    if (add.length === 0 && opts.fromBeat && nextOld && nextOld.start < end) end = nextOld.start;
    add.push({ id, start: t, length: end - t, symbol: w.trim() });
    t = end;
  }
  return done(bump({ ...q, chords: place(q, add) }), add[0]!.id);
}

/** Put a chord on the lane from `at`, as the pitch graph's chord strip does (owner's notes,
 *  2026-12-10, after the pitch graph artifact: "Click the strip above the ruler to place the chosen
 *  chord on the nearest beat"): a chord lasts until the next one. So it runs to the next chord on
 *  the lane; with none after it, to `end` or to the end of the chord it lands in, whichever is
 *  later. A chord sounding at `at` stops there, and one starting at `at` is replaced. One step. */
export function placeChord(p: Project, at: number, symbol: string, end: number): Edit {
  if (parseChord(symbol) === null) return refuse(`“${symbol}” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.`);
  const start = Math.max(0, Math.round(at));
  const lane = chordsOf(p);
  const next = lane.filter((b) => b.start > start).sort((a, b) => a.start - b.start)[0];
  const under = lane.find((b) => b.start <= start && b.start + b.length > start);
  const stop = next ? next.start : Math.max(Math.round(end), under ? under.start + under.length : 0, start + 1);
  const [id, q] = takeId(p, "ch");
  const n: ChordBlock = { id, start, length: stop - start, symbol: symbol.trim() };
  const why = check([n]);
  if (why) return refuse(why);
  return done(bump({ ...q, chords: place(q, [n]) }), id);
}

/** Replace the lane with these blocks (a MIDI import, or a whole new lane). One step. */
export function setChords(p: Project, blocks: readonly Omit<ChordBlock, "id">[]): Edit {
  let q = p;
  const out: ChordBlock[] = [];
  for (const b of blocks) {
    const [id, r] = takeId(q, "ch");
    q = r;
    out.push({ id, ...b });
  }
  const why = check(out);
  if (why) return refuse(why);
  return done(bump({ ...q, chords: sorted(out) }));
}

/** Change one block's symbol, start or length. One step. */
export function editChord(p: Project, id: string, patch: Partial<Omit<ChordBlock, "id">>): Edit {
  const b = chordsOf(p).find((x) => x.id === id);
  if (!b) return refuse("That chord is no longer on the lane.");
  const n = { ...b, ...patch, symbol: (patch.symbol ?? b.symbol).trim() };
  const why = check([n]);
  if (why) return refuse(why);
  const rest = { ...p, chords: chordsOf(p).filter((x) => x.id !== id) };
  return done(bump({ ...p, chords: place(rest, [n]) }), id);
}

/** Take a block off the lane. One step. */
export function removeChord(p: Project, id: string): Edit {
  if (!chordsOf(p).some((x) => x.id === id)) return refuse("That chord is no longer on the lane.");
  return done(bump({ ...p, chords: chordsOf(p).filter((x) => x.id !== id) }));
}
