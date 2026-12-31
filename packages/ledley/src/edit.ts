// Edits to a session: each gives a new one, and the name its undo step carries. An edit that cannot
// be made says why and changes nothing.
import { guessKind, type MidiFile } from "./midi.ts";
import { partStart, songLength, MAGIC, type CategorySet, type Chain, type ChainSet, type Kind, type Magic, type Note, type Part, type Role, type Ruling, type Session, type Step } from "./model.ts";

export type Edit = { readonly ok: true; readonly session: Session; readonly name: string } | { readonly ok: false; readonly reason: string };
export const done = (session: Session, name: string): Edit => ({ ok: true, session, name });
export const refuse = (reason: string): Edit => ({ ok: false, reason });

export function addSong(s: Session, name: string): Edit {
  const n = name.trim();
  if (!n) return refuse("Give the song a name first.");
  if (s.songs.some((x) => x.name.toLowerCase() === n.toLowerCase())) return refuse(`There is already a song called ${n}.`);
  const beat = Math.round(s.rate / 2);
  return done({ ...s, next: s.next + 1, songs: [...s.songs, { id: `s${s.next}`, name: n, beats: Array.from({ length: 65 }, (_, i) => i * beat), perBar: 4 }] }, `Add ${n}`);
}

export function renameSong(s: Session, id: string, name: string): Edit {
  if (!name.trim()) return refuse("A song needs a name.");
  return done({ ...s, songs: s.songs.map((x) => (x.id === id ? { ...x, name: name.trim() } : x)) }, "Rename song");
}

export function removeSong(s: Session, id: string): Edit {
  const parts = new Set(s.parts.filter((p) => p.song === id).map((p) => p.id));
  return done(clean({ ...s, songs: s.songs.filter((x) => x.id !== id), parts: s.parts.filter((p) => p.song !== id) }, parts), `Remove ${s.songs.find((x) => x.id === id)?.name ?? "song"}`);
}

/** A removed part takes the rulings that send recordings to it along. */
function clean(s: Session, parts: ReadonlySet<string>): Session {
  const rulings = Object.fromEntries(Object.entries(s.rulings).map(([k, r]) => {
    const of = r.part ?? r.on;
    if (typeof of !== "string" || !parts.has(of)) return [k, r];
    const { part: _, places: __, on: ___, ...rest } = r;
    return [k, rest];
  }));
  return { ...s, rulings };
}

/** The places chosen on these parts, each brought to where `f` says. */
export function onPlaces(s: Session, parts: ReadonlySet<string>, f: (at: number) => number): Session["rulings"] {
  return Object.fromEntries(Object.entries(s.rulings).map(([k, r]) => [k, r.places && parts.has(r.part ?? r.on ?? "") ? { ...r, places: r.places.map(f) } : r]));
}

/** A MIDI file's tracks as parts of a song. The first file sets the song's bars. */
export function addMidi(s: Session, song: string, file: MidiFile, fileName: string): Edit {
  if (!s.songs.some((x) => x.id === song)) return refuse("Choose a song first.");
  let next = s.next;
  const at = (sec: number) => Math.round(sec * s.rate);
  const base = fileName.replace(/\.(mid|midi)$/i, "");
  const hues = s.parts.filter((p) => p.song === song).length;
  const midi = `m${next++}`;
  const parts = file.tracks.map((t, i): Part => ({
    id: `p${next++}`,
    song,
    midi,
    // One track: the file's own name says more than "Track 1".
    label: file.tracks.length === 1 && /^(track \d+|untitled|midi.*|drums)$/i.test(t.name) ? base : t.name,
    kind: guessKind(t),
    hue: (hues + i) % 8,
    notes: t.notes.map((n) => ({ id: next++, start: at(n.on), length: Math.max(1, at(n.off) - at(n.on)), key: n.key, fine: n.fine, velocity: Math.round(n.velocity * 100) / 100 })),
  }));
  const first = !s.parts.some((p) => p.song === song);
  const end = Math.max(0, ...file.tracks.flatMap((t) => t.notes.map((n) => n.off)));
  const songs = s.songs.map((x) => (x.id === song && (first || (x.beats[x.beats.length - 1] ?? 0) < at(end)) ? { ...x, beats: file.beats.map(at), perBar: file.perBar, meter: file.meter } : x));
  return done({ ...s, next, songs, parts: [...s.parts, ...parts] }, `Add ${parts.length === 1 ? parts[0]!.label : `${parts.length} tracks`}`);
}

export function changePart(s: Session, id: string, change: { readonly label?: string; readonly kind?: Kind; readonly notes?: readonly Note[] }, name: string): Edit {
  if (change.label !== undefined && !change.label.trim()) return refuse("A track needs a label.");
  const sorted = change.notes && [...change.notes].sort((a, b) => a.start - b.start || a.key - b.key);
  if (sorted?.some((n) => !(n.length >= 1) || n.start < 0 || !Number.isSafeInteger(n.start) || !Number.isSafeInteger(n.length) || n.key < 0 || n.key > 127)) return refuse("That note would fall outside the song or the keyboard.");
  // Chosen places count from the first note: when only that one changes, they stay where they are.
  const old = s.parts.find((p) => p.id === id);
  const by = old && sorted?.length && old.notes.length ? partStart(old) - sorted[0]!.start : 0;
  const whole = by !== 0 && old!.notes.length === sorted!.length && old!.notes.every((n, i) => n.start - sorted![i]!.start === by);
  return done({ ...s, ...(by && !whole ? { rulings: onPlaces(s, new Set([id]), (at) => at + by) } : {}), parts: s.parts.map((p) => (p.id === id ? { ...p, ...change, ...(sorted ? { notes: sorted } : {}) } : p)) }, name);
}

export function removePart(s: Session, id: string): Edit {
  return done(clean({ ...s, parts: s.parts.filter((p) => p.id !== id) }, new Set([id])), `Remove ${s.parts.find((p) => p.id === id)?.label ?? "track"}`);
}

export function rule(s: Session, files: readonly string[], change: Ruling, name: string): Edit {
  if (files.length === 0) return refuse("Choose a recording first.");
  const rulings = { ...s.rulings };
  for (const f of files) {
    // Places belong to a part: another part, and they mean nothing.
    const { places, on, ...rest } = rulings[f] ?? {};
    rulings[f] = { ...rest, ...(places && change.part === undefined ? { places, ...(on ? { on } : {}) } : {}), ...change };
  }
  return done({ ...s, rulings }, name);
}

/** Give a recording back to the matching. */
export function unrule(s: Session, files: readonly string[]): Edit {
  const rulings = { ...s.rulings };
  for (const f of files) {
    const { part: _, places: __, on: ___, ...rest } = rulings[f] ?? {};
    rulings[f] = rest;
  }
  return done({ ...s, rulings }, "Match again");
}

/** Lay recordings at one or more places of their part, in samples from its first note. `on` says
 *  which part each lies on. */
export function setPlaces(s: Session, at: ReadonlyMap<string, readonly number[]>, name: string, on: ReadonlyMap<string, string> = new Map()): Edit {
  if (at.size === 0) return refuse("Choose a recording that fits several places first.");
  const rulings = { ...s.rulings };
  for (const [f, places] of at) {
    if (places.length === 0) return refuse("It has to lie somewhere. Leave it out instead if you do not want it.");
    rulings[f] = { ...rulings[f], places: [...places].sort((a, b) => a - b), ...(on.has(f) ? { on: on.get(f)! } : {}) };
  }
  return done({ ...s, rulings }, name);
}

export function setCategory(s: Session, id: string, change: CategorySet, name: string): Edit {
  return done({ ...s, categories: { ...s.categories, [id]: { ...s.categories[id], ...change } } }, name);
}

/** Set one value of a step of the parts' chains or of the leads', for one category or (null) for all
 *  that have not set their own. */
export function setChain<K extends Step>(s: Session, category: string | null, role: Role, step: K, change: Partial<Chain[K]>, name: string): Edit {
  const which = role === "lead" ? "leadChain" : "chain";
  const put = (c: ChainSet | undefined): ChainSet => ({ ...c, [step]: { ...c?.[step], ...change } });
  return category === null ? done({ ...s, [which]: put(s[which]) }, name) : setCategory(s, category, { [which]: put(s.categories[category]?.[which]) }, name);
}

/** Send a lead to a category's side-chain: the category's own (undefined), another's, or none. */
export function setKeyOf(s: Session, id: string, lead: string | null | undefined, name: string): Edit {
  const { key: _, ...rest } = s.categories[id] ?? {};
  return done({ ...s, categories: { ...s.categories, [id]: lead === undefined || lead === id ? rest : { ...rest, key: lead } } }, name);
}

// ---- Tuning ----

/** The five-limit ratios of just intonation from a tonic, in cents, by semitone. */
export const JUST: readonly number[] = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8].map((r) => 1200 * Math.log2(r));

/** Notes tuned to just intonation over a tonic (0 C to 11 B); null puts them back on the keys. */
export function tuned(notes: readonly Note[], tonic: number | null, pick: ReadonlySet<number>): Note[] {
  return notes.map((n) => {
    if (pick.size && !pick.has(n.id)) return n;
    if (tonic === null) return { ...n, fine: 0 };
    const k = (((n.key - tonic) % 12) + 12) % 12;
    return { ...n, fine: Math.round((JUST[k]! - k * 100) * 10) / 10 };
  });
}

/** The key of a note's next one in a single line, for a glide; null when there is none in reach. */
export function nextOf(notes: readonly Note[], id: number, rate: number): Note | null {
  const i = notes.findIndex((n) => n.id === id);
  const [a, b] = [notes[i], notes[i + 1]];
  return a && b && b.start - (a.start + a.length) < rate / 2 && b.start > a.start ? b : null;
}

/** Undo and redo: whole sessions, each with the name of what led to the next. */
export class History {
  #past: { session: Session; name: string }[] = [];
  #future: { session: Session; name: string }[] = [];
  #at = 0;
  #last = "";
  constructor(public now: Session) {}
  /** `same` joins edits of one drag or one dial into a single step: those soon after each other, or,
   *  while the pointer is `held`, however long it rests. */
  push(next: Session, name: string, same = "", held = false): void {
    const t = Date.now();
    if (!(same && same === this.#last && (held || t - this.#at < 1200))) this.#past.push({ session: this.now, name });
    if (this.#past.length > 200) this.#past.shift();
    this.#last = same;
    this.#at = t;
    this.#future = [];
    this.now = next;
  }
  undo(): string | null {
    const p = this.#past.pop();
    if (!p) return null;
    this.#future.push({ session: this.now, name: p.name });
    this.now = p.session;
    this.#last = "";
    return p.name;
  }
  redo(): string | null {
    const f = this.#future.pop();
    if (!f) return null;
    this.#past.push({ session: this.now, name: f.name });
    this.now = f.session;
    this.#last = "";
    return f.name;
  }
  get steps(): readonly string[] {
    return this.#past.map((p) => p.name);
  }
}

// ---- The lead comp ----

const lead = (s: Session, id: string) => ({ marks: s.categories[id]?.marks ?? [], takes: s.categories[id]?.takes ?? {}, gains: s.categories[id]?.gains ?? {}, fades: s.categories[id]?.fades ?? {}, magic: s.categories[id]?.magic ?? {} });
/** The mark a stretch starts at: 0 before the first. */
const startOf = (marks: readonly number[], at: number) => marks.reduce((m, x) => (x <= at && x > m ? x : m), 0);
const moved = <T,>(r: Readonly<Record<string, T>>, from: number, to: number | null): Record<string, T> => {
  const { [String(from)]: v, ...rest } = r;
  return to === null || v === undefined ? rest : { ...rest, [String(to)]: v };
};

/** Where the song a category belongs to ends. */
const endOf = (s: Session, id: string): number => {
  const p = s.parts.find((x) => x.id === id.slice(0, id.indexOf("|")));
  return (p && songLength(s, p.song)) || Infinity;
};
/** Marks closer than this (s) would leave no room for a join. */
const ROOM = 0.05;

export function addMark(s: Session, id: string, at: number): Edit {
  const { marks, takes, gains } = lead(s, id);
  const m = Math.round(at);
  if (m > endOf(s, id) - ROOM * s.rate) return refuse("The song ends here.");
  if (m < ROOM * s.rate || marks.some((x) => Math.abs(x - m) < ROOM * s.rate)) return refuse("There is a line here already.");
  // What played here goes on on both sides of the new mark.
  const from = String(startOf(marks, m));
  const both = <T,>(r: Readonly<Record<string, T>>) => (r[from] === undefined ? r : { ...r, [String(m)]: r[from]! });
  return setCategory(s, id, { marks: [...marks, m].sort((a, b) => a - b), takes: both(takes), gains: both(gains) }, "Add splice line");
}

export function moveMark(s: Session, id: string, from: number, to: number): Edit {
  const { marks, takes, gains, fades, magic } = lead(s, id);
  const m = Math.round(to);
  const others = marks.filter((x) => x !== from);
  const [before, after] = [Math.max(0, ...others.filter((x) => x < from)), Math.min(endOf(s, id), ...others.filter((x) => x > from))];
  if (m < before + ROOM * s.rate || m > after - ROOM * s.rate) return refuse("A splice line stays between its neighbours.");
  return setCategory(s, id, { marks: [...others, m].sort((a, b) => a - b), takes: moved(takes, from, m), gains: moved(gains, from, m), fades: moved(fades, from, m), magic: moved(magic, from, m) }, "Move splice line");
}

export function removeMark(s: Session, id: string, at: number): Edit {
  const { marks, takes, gains, fades, magic } = lead(s, id);
  if (!marks.includes(at)) return refuse("There is no splice line there.");
  return setCategory(s, id, { marks: marks.filter((x) => x !== at), takes: moved(takes, at, null), gains: moved(gains, at, null), fades: moved(fades, at, null), magic: moved(magic, at, null) }, "Remove splice line");
}

/** The take of the stretches holding these samples. */
export function setTake(s: Session, id: string, at: number | readonly number[], file: string, name: string): Edit {
  const { marks, takes } = lead(s, id);
  const now = { ...takes };
  for (const x of typeof at === "number" ? [at] : at) now[String(startOf(marks, x))] = file;
  return setCategory(s, id, { takes: now }, name);
}

/** The most and least a stretch is turned up or down by hand, in dB. */
export const GAIN: readonly [number, number] = [-24, 12];
/** Set the gain of stretches, by the sample each starts at. */
export function setGains(s: Session, id: string, by: ReadonlyMap<number, number>, name = "Set gain"): Edit {
  const now = { ...lead(s, id).gains };
  for (const [from, db] of by) now[String(from)] = Math.round(Math.min(GAIN[1], Math.max(GAIN[0], db)) * 100) / 100;
  return setCategory(s, id, { gains: now }, name);
}
export function setFade(s: Session, id: string, at: number, length: number): Edit {
  const { marks, fades } = lead(s, id);
  if (!marks.includes(at)) return refuse("There is no splice line there.");
  return setCategory(s, id, { fades: { ...fades, [String(at)]: Math.max(Math.round(s.rate / 500), Math.round(length)) } }, "Set crossfade");
}

/** Make the crossfade over a splice line a Magic one of `length` samples, change its steps, or (null)
 *  make it the plain short one again. */
export function setMagic(s: Session, id: string, at: number, change: Partial<Magic> | null, length = 0): Edit {
  const { marks, fades, magic } = lead(s, id);
  if (!marks.includes(at)) return refuse("There is no splice line there.");
  const k = String(at);
  if (!change) return setCategory(s, id, { magic: moved(magic, at, null), fades: moved(fades, at, null) }, "Plain crossfade");
  return setCategory(s, id, { magic: { ...magic, [k]: { ...(magic[k] ?? MAGIC), ...change } }, ...(length ? { fades: { ...fades, [k]: Math.round(length) } } : {}) }, magic[k] ? "Set Magic crossfade" : "Magic crossfade");
}

/** Give a step of one category back to the settings for all. */
export function followAll(s: Session, category: string, role: Role, step: Step): Edit {
  const which = role === "lead" ? "leadChain" : "chain";
  const { [step]: _, ...rest } = s.categories[category]?.[which] ?? {};
  return setCategory(s, category, { [which]: rest }, "Follow the settings for all");
}

// ---- Glides ----

/** A glide from a note into the next: `ms` long, its middle on the next note's start. */
export function withGlide(notes: readonly Note[], id: number, ms: number, rate: number): Note[] | string {
  const next = nextOf(notes, id, rate);
  const n = notes.find((x) => x.id === id);
  if (!n || !next) return "There is no next note close enough to glide to.";
  if (next.key === n.key && next.fine === n.fine) return "The next note has the same pitch.";
  const length = Math.round(Math.min((ms / 1000) * rate, n.length, next.length));
  const g = n.glide ?? { x1: 0.4, y1: 0, x2: 0.6, y2: 1 };
  return notes.map((x) => (x.id === id ? { ...x, glide: { x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2, length, offset: -Math.round(length / 2) } } : x));
}
