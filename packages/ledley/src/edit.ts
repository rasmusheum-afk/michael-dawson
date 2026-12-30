// Edits to a session: each gives a new one, and the name its undo step carries. An edit that cannot
// be made says why and changes nothing.
import { guessKind, type MidiFile } from "./midi.ts";
import type { CategorySet, Chain, ChainSet, Kind, Note, Part, Ruling, Session, Step } from "./model.ts";

export type Edit = { readonly ok: true; readonly session: Session; readonly name: string } | { readonly ok: false; readonly reason: string };
const done = (session: Session, name: string): Edit => ({ ok: true, session, name });
const refuse = (reason: string): Edit => ({ ok: false, reason });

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
    if (typeof r.part !== "string" || !parts.has(r.part)) return [k, r];
    const { part: _, ...rest } = r;
    return [k, rest];
  }));
  return { ...s, rulings };
}

/** A MIDI file's tracks as parts of a song. The first file sets the song's bars. */
export function addMidi(s: Session, song: string, file: MidiFile, fileName: string): Edit {
  if (!s.songs.some((x) => x.id === song)) return refuse("Choose a song first.");
  let next = s.next;
  const at = (sec: number) => Math.round(sec * s.rate);
  const base = fileName.replace(/\.(mid|midi)$/i, "");
  const hues = s.parts.filter((p) => p.song === song).length;
  const parts = file.tracks.map((t, i): Part => ({
    id: `p${next++}`,
    song,
    // One track: the file's own name says more than "Track 1".
    label: file.tracks.length === 1 && /^(track \d+|untitled|midi.*|drums)$/i.test(t.name) ? base : t.name,
    kind: guessKind(t),
    hue: (hues + i) % 8,
    notes: t.notes.map((n) => ({ id: next++, start: at(n.on), length: Math.max(1, at(n.off) - at(n.on)), key: n.key, fine: n.fine, velocity: Math.round(n.velocity * 100) / 100 })),
  }));
  const first = !s.parts.some((p) => p.song === song);
  const end = Math.max(0, ...file.tracks.flatMap((t) => t.notes.map((n) => n.off)));
  const songs = s.songs.map((x) => (x.id === song && (first || (x.beats[x.beats.length - 1] ?? 0) < at(end)) ? { ...x, beats: file.beats.map(at), perBar: file.perBar } : x));
  return done({ ...s, next, songs, parts: [...s.parts, ...parts] }, `Add ${parts.length === 1 ? parts[0]!.label : `${parts.length} parts`}`);
}

export function changePart(s: Session, id: string, change: { readonly label?: string; readonly kind?: Kind; readonly notes?: readonly Note[] }, name: string): Edit {
  if (change.label !== undefined && !change.label.trim()) return refuse("A part needs a label.");
  const sorted = change.notes && [...change.notes].sort((a, b) => a.start - b.start || a.key - b.key);
  if (sorted?.some((n) => !(n.length >= 1) || n.start < 0 || !Number.isSafeInteger(n.start) || !Number.isSafeInteger(n.length) || n.key < 0 || n.key > 127)) return refuse("That note would fall outside the song or the keyboard.");
  return done({ ...s, parts: s.parts.map((p) => (p.id === id ? { ...p, ...change, ...(sorted ? { notes: sorted } : {}) } : p)) }, name);
}

export function removePart(s: Session, id: string): Edit {
  return done(clean({ ...s, parts: s.parts.filter((p) => p.id !== id) }, new Set([id])), `Remove ${s.parts.find((p) => p.id === id)?.label ?? "part"}`);
}

export function rule(s: Session, files: readonly string[], change: Ruling, name: string): Edit {
  if (files.length === 0) return refuse("Choose a recording first.");
  const rulings = { ...s.rulings };
  for (const f of files) rulings[f] = { ...rulings[f], ...change };
  return done({ ...s, rulings }, name);
}

/** Give a recording back to the matching. */
export function unrule(s: Session, files: readonly string[]): Edit {
  const rulings = { ...s.rulings };
  for (const f of files) {
    const { part: _, ...rest } = rulings[f] ?? {};
    rulings[f] = rest;
  }
  return done({ ...s, rulings }, "Match again");
}

export function setCategory(s: Session, id: string, change: CategorySet, name: string): Edit {
  return done({ ...s, categories: { ...s.categories, [id]: { ...s.categories[id], ...change } } }, name);
}

/** Set one value of a step, for one category or (null) for all that have not set their own. */
export function setChain<K extends Step>(s: Session, category: string | null, step: K, change: Partial<Chain[K]>, name: string): Edit {
  const put = (c: ChainSet | undefined): ChainSet => ({ ...c, [step]: { ...c?.[step], ...change } });
  return category === null ? done({ ...s, chain: put(s.chain) }, name) : setCategory(s, category, { chain: put(s.categories[category]?.chain) }, name);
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
  /** `same` joins edits of one drag or one dial into a single step. */
  push(next: Session, name: string, same = ""): void {
    const t = Date.now();
    if (!(same && same === this.#last && t - this.#at < 1200)) this.#past.push({ session: this.now, name });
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
