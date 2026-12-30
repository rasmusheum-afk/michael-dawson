// A song's own time: bars and beats, swing, tempo, key and chords (as on Michael Dawson's Deck),
// moving a MIDI file, and which of the places a recording fits are meant. Beats are quarter notes;
// a bar is `perBar` of them, a fraction in metres such as 7/8.
import { chordsOnGrid, parseChord } from "@md/project";
import { PER_NOTE, type Analysis } from "./sort.ts";
import { partStart, type CategorySet, type Chord, type Meter, type Part, type Session, type Song } from "./model.ts";
import { done, onPlaces, refuse, type Edit } from "./edit.ts";

/** The beat, with its fraction, at a sample; beats past the last go on at its pace. */
export function beatAt(song: Song, at: number): number {
  const b = song.beats;
  if (b.length < 2) return 0;
  let [lo, hi] = [0, b.length - 1];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (b[m]! <= at) lo = m;
    else hi = m;
  }
  return lo + (at - b[lo]!) / Math.max(1, b[hi]! - b[lo]!);
}
export function sampleAt(song: Song, beat: number): number {
  const b = song.beats;
  if (b.length < 2) return 0;
  const i = Math.min(b.length - 2, Math.max(0, Math.floor(beat)));
  return b[i]! + (beat - i) * (b[i + 1]! - b[i]!);
}

export const SWING_MOST = 0.75;
/** Where line `k` of `div` to the beat falls, in beats: the second half of each beat comes later as
 *  it swings. Triplets are left alone. */
export function lineAt(song: Song, k: number, div: number): number {
  const w = song.swing ?? 0.5;
  const beat = k / div;
  if (w === 0.5 || div % 2 !== 0 || div === 6) return beat;
  const i = Math.floor(beat);
  const f = beat - i;
  return i + (f < 0.5 ? 2 * f * w : w + (2 * f - 1) * (1 - w));
}
/** The nearest line of the grid, `div` to the beat (0: none). */
export function snap(song: Song, at: number, div: number): number {
  if (!div) return Math.max(0, Math.round(at));
  const k = Math.round(beatAt(song, at) * div);
  const near = [k - 1, k, k + 1].map((i) => sampleAt(song, lineAt(song, i, div))).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]!;
  return Math.max(0, Math.round(near));
}

export const meterOf = (song: Song): Meter => song.meter ?? { beats: song.perBar, unit: 4 };
/** How many of the signature's beats there are to a quarter: 2 in 7/8, so that bar lines are on it. */
export const pulse = (song: Song): number => meterOf(song).unit / 4;
/** The nearest beat of the signature, which every bar line is; and the one `by` beats from there. */
export const onBeat = (song: Song, at: number, by = 0): number => Math.max(0, Math.round(sampleAt(song, Math.max(0, Math.round(beatAt(song, at) * pulse(song)) + by) / pulse(song))));
/** Beats a minute: the mean, and whether they change. */
export function tempoOf(song: Song, rate: number): { readonly bpm: number; readonly steady: boolean } {
  const b = song.beats;
  if (b.length < 2) return { bpm: 120, steady: true };
  const mean = (b[b.length - 1]! - b[0]!) / (b.length - 1);
  return { bpm: (60 * rate) / mean, steady: b.every((x, i) => i === 0 || Math.abs(x - b[i - 1]! - mean) <= 2) };
}

const onSong = (s: Session, id: string, change: Partial<Song>, name: string): Edit => done({ ...s, songs: s.songs.map((x) => (x.id === id ? { ...x, ...change } : x)) }, name);

/** Change a song's listening mix or backing track. */
export const setSong = onSong;

/** Move everything a category holds in time: marks, and what was chosen between them. */
function onMarks(set: CategorySet, f: (at: number) => number): CategorySet {
  const keyed = <T,>(r: Readonly<Record<string, T>> | undefined) => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k === "0" ? k : String(f(Number(k))), v]));
  if (!set.marks && !set.takes && !set.gains) return set;
  return {
    ...set, ...(set.marks ? { marks: set.marks.map(f) } : {}), ...(set.takes ? { takes: keyed(set.takes)! } : {}),
    ...(set.gains ? { gains: keyed(set.gains)! } : {}), ...(set.fades ? { fades: keyed(set.fades)! } : {}),
  };
}
const inParts = (id: string, parts: ReadonlySet<string>) => parts.has(id.slice(0, id.indexOf("|")));

export function setTempo(s: Session, id: string, bpm: number): Edit {
  const song = s.songs.find((x) => x.id === id);
  if (!song || !(bpm >= 20 && bpm <= 400)) return refuse("A tempo lies between 20 and 400.");
  const by = tempoOf(song, s.rate).bpm / bpm;
  const at = (x: number) => Math.round(x * by);
  // Laid out anew, a steady song stays steady: rounding does not add up from one tempo to the next.
  const { steady } = tempoOf(song, s.rate);
  const beats = steady && song.beats.length > 1 ? song.beats.map((_, i) => Math.round(song.beats[0]! * by + (i * 60 * s.rate) / bpm)) : song.beats.map(at);
  const mine = new Set(s.parts.filter((p) => p.song === id).map((p) => p.id));
  // The notes keep their places in the bars, and everything set along the song goes with them.
  return done({
    ...s,
    rulings: onPlaces(s, mine, at),
    songs: s.songs.map((x) => (x.id === id ? { ...x, beats, ...(x.chords ? { chords: x.chords.map((c) => ({ ...c, start: at(c.start), length: Math.max(1, at(c.start + c.length) - at(c.start)) })) } : {}) } : x)),
    parts: s.parts.map((p) => (p.song !== id ? p : { ...p, notes: p.notes.map((n) => ({ ...n, start: at(n.start), length: Math.max(1, at(n.start + n.length) - at(n.start)), ...(n.glide ? { glide: { ...n.glide, offset: at(n.glide.offset), length: Math.max(1, at(n.glide.length)) } } : {}) })) })),
    categories: Object.fromEntries(Object.entries(s.categories).map(([k, c]) => [k, inParts(k, mine) ? onMarks(c, at) : c])),
  }, "Set tempo");
}
export function setMeter(s: Session, id: string, m: Meter): Edit {
  if (!Number.isInteger(m.beats) || m.beats < 1 || m.beats > 32 || ![2, 4, 8, 16].includes(m.unit)) return refuse("A time signature has 1 to 32 beats of a half, quarter, eighth or sixteenth.");
  return onSong(s, id, { meter: m, perBar: (m.beats * 4) / m.unit }, "Set time signature");
}
export function setSwing(s: Session, id: string, swing: number): Edit {
  return onSong(s, id, { swing: Math.min(SWING_MOST, Math.max(0.5, swing)) }, "Set swing");
}
export const setKey = (s: Session, id: string, key: string | null): Edit => onSong(s, id, { key }, "Set key");

// ---- Moving a MIDI file ----

/** The parts that came in one file with this one: they lie as it had them. */
export const together = (s: Session, part: string): readonly Part[] => {
  const p = s.parts.find((x) => x.id === part);
  return p ? s.parts.filter((x) => x.song === p.song && x.midi === p.midi) : [];
};

/** Moved by whole beats of the signature, a part keeps where it lies between them: how far, in samples. */
export function byBeats(song: Song, from: number, by: number, div = pulse(song)): number {
  const b = beatAt(song, from);
  const k = Math.round((beatAt(song, from + by) - b) * div) / div;
  return k === 0 ? 0 : Math.round(sampleAt(song, Math.max(0, b + k))) - from;
}

/** Move a part's MIDI file along the song, or (`alone`) only this part; never before its start. */
export function moveMidi(s: Session, part: string, by: number, alone = false): Edit {
  const list = alone ? s.parts.filter((p) => p.id === part) : together(s, part);
  if (!list.some((p) => p.notes.length)) return refuse("There are no notes to move.");
  const first = Math.min(...list.filter((p) => p.notes.length).map(partStart));
  const d = Math.max(-first, Math.round(by));
  if (d === 0) return by >= 0 || first > 0 ? done(s, "Move MIDI") : refuse(partStart(s.parts.find((p) => p.id === part)!) > 0 ? "Another part of its MIDI file starts at the beginning of the song already. ⇧ and a drag moves only this part." : "It starts at the beginning of the song already.");
  const ids = new Set(list.map((p) => p.id));
  return done({
    ...s,
    parts: s.parts.map((p) => (ids.has(p.id) ? { ...p, notes: p.notes.map((n) => ({ ...n, start: n.start + d })) } : p)),
    categories: Object.fromEntries(Object.entries(s.categories).map(([k, c]) => [k, inParts(k, ids) ? onMarks(c, (at) => Math.max(1, at + d)) : c])),
  }, alone || list.length === 1 ? `Move ${list[0]!.label}` : `Move ${list.length} parts`);
}

// ---- Chords ----

const BAD = (w: string) => `“${w}” is not a chord this lane reads. Type a root and a quality, such as Dm7, F♯maj9 or G7/B.`;
/** Lay chords on the lane: what they cover is cut back or taken away. */
function lay(s: Session, song: Song, add: readonly Omit<Chord, "id">[], without: number | null, name: string): Edit {
  let next = s.next;
  let out = (song.chords ?? []).filter((c) => c.id !== without);
  for (const [i, c] of add.entries()) {
    const n = { ...c, id: i === 0 && without !== null ? without : next++ };
    const end = n.start + n.length;
    out = [...out.flatMap((b): Chord[] => {
      const e = b.start + b.length;
      if (e <= n.start || b.start >= end) return [b];
      return [...(b.start < n.start ? [{ ...b, length: n.start - b.start }] : []), ...(e > end ? [{ ...b, id: b.start < n.start ? next++ : b.id, start: end, length: e - end }] : [])];
    }), n];
  }
  return onSong({ ...s, next }, song.id, { chords: out.sort((a, b) => a.start - b.start) }, name);
}
const barFrom = (song: Song, at: number): number => Math.floor(beatAt(song, at) / song.perBar + 1e-6) * song.perBar;

/** Type chords from the beat at `at`, split by spaces or bars ("C Am | F G7"): each lasts to the end
 *  of its bar, the next one a bar. They may stand `instead` of a chord there. */
export function typeChords(s: Session, id: string, at: number, text: string, instead: number | null = null): Edit {
  const song = s.songs.find((x) => x.id === id)!;
  const words = text.split(/[\s|]+/).filter(Boolean);
  if (!words.length) return refuse("Type one or more chords, such as C Am F G7.");
  const bad = words.find((w) => parseChord(w) === null);
  if (bad) return refuse(BAD(bad));
  let start = instead === null ? onBeat(song, at) : at;
  return lay(s, song, words.map((symbol) => {
    const end = Math.round(sampleAt(song, barFrom(song, start + 1) + song.perBar));
    const c = { start, length: Math.max(1, end - start), symbol };
    start = end;
    return c;
  }), instead, words.length === 1 ? `Add ${words[0]}` : "Add chords");
}
export function editChord(s: Session, id: string, chord: number, change: Partial<Omit<Chord, "id">>, name: string): Edit {
  const song = s.songs.find((x) => x.id === id)!;
  const c = song.chords?.find((x) => x.id === chord);
  if (!c) return refuse("That chord is no longer on the lane.");
  const n = { ...c, ...change, symbol: (change.symbol ?? c.symbol).trim() };
  if (parseChord(n.symbol) === null) return refuse(BAD(n.symbol));
  if (n.start < 0 || n.length < 1) return refuse("A chord lasts at least a beat.");
  return lay(s, song, [{ start: n.start, length: n.length, symbol: n.symbol }], chord, name);
}
export function removeChord(s: Session, id: string, chord: number): Edit {
  const song = s.songs.find((x) => x.id === id)!;
  return onSong(s, id, { chords: (song.chords ?? []).filter((c) => c.id !== chord) }, "Remove chord");
}
/** Fill the lane from the notes of these parts, as Michael Dawson reads chords from MIDI. */
export function chordsFrom(s: Session, id: string, parts: readonly Part[]): Edit {
  const song = s.songs.find((x) => x.id === id)!;
  const notes = parts.filter((p) => p.kind !== "percussion").flatMap((p) => p.notes.map((n) => ({ on: n.start / s.rate, off: (n.start + n.length) / s.rate, key: n.key })));
  const beats = song.beats.map((b) => b / s.rate);
  const found = notes.length ? chordsOnGrid(notes, { beats, perBar: song.perBar }, s.rate, () => song.key ?? null) : [];
  if (!found.length) return refuse("No chords can be read from these notes.");
  return lay(s, { ...song, chords: [] }, found, null, "Fill the chord lane");
}

// ---- Places ----

/** The places a recording fits, in samples from its part's first note, best first. Repeats of a
 *  passage lie whole bars apart: when some do, those between them are left out. */
export function placesOf(s: Session, a: Analysis): readonly number[] {
  const p = s.parts.find((x) => x.id === a.part);
  const song = p && s.songs.find((x) => x.id === p.song);
  if (!p || !song || !a.places?.length) return [];
  const first = partStart(p);
  const list = a.places.map((x) => x.at - (a.origin ?? 0));
  const bar = (x: number) => beatAt(song, first + Math.max(-first, x)) / song.perBar;
  const whole = list.filter((x) => {
    const d = bar(x) - bar(list[0]!);
    return Math.abs(d - Math.round(d)) * song.perBar < 0.12;
  });
  return whole.length > 1 ? whole : list;
}
/** As many of its places as leave no copy on top of another, from the best one outwards. */
export function apart(places: readonly number[], span: number): number[] {
  const out = places.slice(0, 1);
  for (const p of [...places].sort((a, b) => Math.abs(a - places[0]!) - Math.abs(b - places[0]!))) if (out.every((q) => Math.abs(p - q) >= 0.95 * span)) out.push(p);
  return out.sort((a, b) => a - b);
}
/** From the first note a recording plays to where its last one starts (drums) or ends. */
export function spanOf(p: Part, reads: Analysis["reads"]): number {
  const on = p.notes.filter((_, i) => reads[i * PER_NOTE + 1] === 1);
  return on.length ? Math.max(...on.map((n) => n.start + (p.kind === "percussion" ? 0 : n.length))) - on[0]!.start : 0;
}
