// The shared musical lanes above the Deck's channels (owner's notes, 2026-12-10): tempo nodes set
// with K and ⌘K, time-signature changes, key changes, swing nodes and melody lanes. Every change
// is one named step; a refusal says why in plain words and changes nothing.
import { barName, barOfBeat, barStart, beatTime, GRID_BPM_MAX, GRID_BPM_MIN, KEY_NAMES, meterOfBar, METER_BEATS_MAX, SWING_MAX, SWING_MIN, type Grid, type KeyChange, type MeterChange, type SwingNode, type TempoNode, type Timed } from "./grid.ts";
import type { MidiNote, MidiTrack, MidiTrackNote } from "./midi.ts";
import { bump, done, refuse, takeId, type Edit, type MelodyGlide, type MelodyLane, type MelodyNote, type Project } from "./model.ts";

// ---------------------------------------------------------------------------------------------
// Positions: a grid position is counted in beats from bar 1's first beat (so it keeps its bar and
// beat when Grid to beat finds the beats again).

/** The beat index of a grid position. */
export const posBeat = (p: { readonly grid: Grid }, pos: number): number => (p.grid.bar1 ?? 0) + pos;

/** The grid position of the beat nearest a time. */
export function nearestPos(p: Timed, beat: number): number {
  return Math.round(beat) - (p.grid.bar1 ?? 0);
}

const FRACTIONS: readonly (readonly [number, number])[] = [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [1, 6], [5, 6], [1, 8], [3, 8], [5, 8], [7, 8], [1, 5], [2, 5], [3, 5], [4, 5], [1, 16], [3, 16], [5, 16], [7, 16], [9, 16], [11, 16], [13, 16], [15, 16], [1, 12], [5, 12], [7, 12], [11, 12]];

/** A grid position as a person reads it: "5.3" for bar 5's third beat, "5.3 + 1/2" past it. */
export function posName(p: { readonly grid: Grid }, pos: number): string {
  const whole = Math.floor(pos + 1e-9);
  const { bar, beat } = barOfBeat(p, posBeat(p, whole));
  const f = pos - whole;
  const head = `${barName(bar)}.${beat}`;
  if (f < 1e-9) return head;
  const near = FRACTIONS.find(([a, b]) => Math.abs(a / b - f) < 1e-6);
  return `${head} + ${near ? `${near[0]}/${near[1]}` : f.toFixed(3)}`;
}

/** The note values ⌘K offers, as the denominator of the note (4 a quarter, 8 an eighth…). */
export const NOTE_VALUES = [2, 4, 8, 16, 32] as const;
export type NoteValue = (typeof NOTE_VALUES)[number];
/** The tuplets ⌘K offers: n notes in the time of the largest power of two below n. */
export const TUPLETS = [3, 5, 6, 7] as const;

/** The notes a tuplet of n stands in for: 3 in the time of 2, 5, 6 and 7 in the time of 4. */
export function tupletNormal(n: number): number {
  let m = 1;
  while (m * 2 < n) m *= 2;
  return m;
}

/** What ⌘K was told (owner's notes, 2026-12-10): the bar, the kind of note counted (with a tuplet
 *  or not), and which such note from beat 1 the hit is. */
export interface CountedNote {
  readonly bar: number;
  readonly note: NoteValue;
  /** 0 or 1 for plain notes; 3, 5, 6 or 7 for a tuplet of that many. */
  readonly tuplet: number;
  /** Which note from beat 1, counting beat 1 itself as the first. */
  readonly which: number;
}

/** The grid position of a counted note, or why it does not fit its bar. */
export function countedPos(p: { readonly grid: Grid }, c: CountedNote): number | string {
  if (!Number.isInteger(c.bar)) return "Type the bar as a whole number.";
  if (!Number.isInteger(c.which) || c.which < 1) return "Count the notes from 1 (beat 1 itself is the first).";
  const m = meterOfBar(p, c.bar);
  if (c.note < m.unit) return `A ${noteWord(c.note)} is longer than this bar's beat (a ${noteWord(m.unit)}): pick ${noteWord(m.unit)}s or shorter.`;
  const tuplet = c.tuplet > 1 ? c.tuplet : 0;
  if (tuplet && !(TUPLETS as readonly number[]).includes(tuplet)) return "A tuplet takes 3, 5, 6 or 7 notes.";
  // In beats: the note's share of the bar's beat, squeezed by the tuplet.
  const len = (m.unit / c.note) * (tuplet ? tupletNormal(tuplet) / tuplet : 1);
  const off = (c.which - 1) * len;
  if (off > m.beats - 1e-9) {
    const count = Math.round(m.beats / len);
    return `Bar ${barName(c.bar)} holds ${count} ${tuplet ? `${tuplet}-tuplet ` : ""}${noteWord(c.note)}s: note ${c.which} is past its end.`;
  }
  return barStart(p, c.bar) - (p.grid.bar1 ?? 0) + off;
}

/** "eighth", "sixteenth"…, for messages. */
export function noteWord(n: number): string {
  return ({ 1: "whole note", 2: "half note", 4: "quarter note", 8: "eighth", 16: "sixteenth", 32: "thirty-second" } as Record<number, string>)[n] ?? `1/${n} note`;
}

// ---------------------------------------------------------------------------------------------
// Tempo nodes.

/** Nodes stay at least this far apart in time. */
export const NODE_MIN_GAP_MS = 60;

export const nodesOf = (p: { readonly grid: Grid }): readonly TempoNode[] => p.grid.nodes ?? [];

/** Why a set of nodes cannot stand, or null: later positions on later samples, apart, and the
 *  tempo they give everywhere near them inside 30 to 300 bpm. */
function checkNodes(p: Project, nodes: readonly TempoNode[]): string | null {
  const s = [...nodes].sort((a, b) => a.pos - b.pos);
  const gap = Math.round((NODE_MIN_GAP_MS / 1000) * p.rate);
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!;
    const b = s[i]!;
    if (b.at <= a.at) return `${posName(p, b.pos)} would come before ${posName(p, a.pos)}: a later beat falls on a later hit. Pick another beat with ← →.`;
    if (b.at - a.at < gap) return `${posName(p, a.pos)} and ${posName(p, b.pos)} would be ${Math.round(((b.at - a.at) / p.rate) * 1000)} ms apart; nodes stay at least ${NODE_MIN_GAP_MS} ms apart.`;
  }
  // The tempo the stretched grid would have, beat by beat, from a bar before the first node to a
  // bar after the last. A beat already outside the range before the change is left alone.
  const trial: Project = { ...p, grid: { ...p.grid, nodes: s } };
  const one = p.grid.bar1 ?? 0;
  const k0 = Math.floor(one + s[0]!.pos) - 4;
  const k1 = Math.ceil(one + s[s.length - 1]!.pos) + 4;
  const bpm = (q: Project, k: number) => (60 * q.rate) / (beatTime(q, k + 1) - beatTime(q, k));
  for (let k = k0; k < k1; k++) {
    const t = bpm(trial, k);
    if (t >= GRID_BPM_MIN && t <= GRID_BPM_MAX) continue;
    const was = bpm(p, k);
    if (was >= GRID_BPM_MIN && was <= GRID_BPM_MAX) {
      const where = barOfBeat(p, k);
      return `That would make the tempo ${Number.isFinite(t) && t > 0 ? Math.round(t) : "run backwards"}${Number.isFinite(t) && t > 0 ? " bpm" : ""} at ${barName(where.bar)}.${where.beat}; the grid takes ${GRID_BPM_MIN} to ${GRID_BPM_MAX} bpm. Pick another beat with ← →.`;
    }
  }
  return null;
}

/** Set a tempo node: grid position `pos` falls exactly at sample `at` (K, ⌘K). A node already at
 *  that position moves. One step. */
export function setTempoNode(p: Project, pos: number, at: number): Edit {
  if (!Number.isFinite(pos)) return refuse("That position is not on the grid.");
  if (!Number.isSafeInteger(at) || at < 0) return refuse("A node sits on a whole sample after the song's start.");
  const old = nodesOf(p).find((n) => Math.abs(n.pos - pos) < 1e-9);
  if (old && old.at === at) return refuse(`${posName(p, pos)} already falls on that hit.`);
  const nodes = [...nodesOf(p).filter((n) => n !== old), { pos, at }].sort((a, b) => a.pos - b.pos);
  const why = checkNodes(p, nodes);
  if (why) return refuse(why);
  // The beat a node holds is no longer in doubt.
  const k = posBeat(p, pos);
  return done(bump({ ...p, grid: { ...p.grid, nodes, doubt: p.grid.doubt.filter((i) => i !== k) } }));
}

/** Take a tempo node away: the grid between its neighbours stretches as the rest say. One step. */
export function removeTempoNode(p: Project, pos: number): Edit {
  const old = nodesOf(p).find((n) => Math.abs(n.pos - pos) < 1e-9);
  if (!old) return refuse("That node is no longer on the tempo lane.");
  const nodes = nodesOf(p).filter((n) => n !== old);
  const why = nodes.length > 0 ? checkNodes(p, nodes) : null;
  if (why) return refuse(why);
  const { nodes: _gone, ...rest } = p.grid;
  void _gone;
  return done(bump({ ...p, grid: nodes.length ? { ...rest, nodes } : rest }));
}

// ---------------------------------------------------------------------------------------------
// Time signatures.

export const metersOf = (p: { readonly grid: Grid }): readonly MeterChange[] => p.grid.meters ?? [];

/** The time-signature lane's blocks up to bar `lastBar`: each metre's first bar, its fraction and
 *  where it starts and ends in samples. The first block covers the pre-roll and bar 1. */
export function meterBlocks(p: Timed, end: number): { readonly bar: number; readonly beats: number; readonly unit: 2 | 4 | 8; readonly at: number; readonly end: number; readonly first: boolean }[] {
  const m = p.grid.meter ?? { beats: 4, unit: 4 as const };
  const starts = [{ bar: 1, beats: m.beats, unit: m.unit }, ...[...metersOf(p)].sort((a, b) => a.bar - b.bar)];
  const out: { bar: number; beats: number; unit: 2 | 4 | 8; at: number; end: number; first: boolean }[] = [];
  for (let i = 0; i < starts.length; i++) {
    const c = starts[i]!;
    const at = i === 0 ? 0 : Math.max(0, Math.round(beatTime(p, barStart(p, c.bar))));
    const to = i + 1 < starts.length ? Math.round(beatTime(p, barStart(p, starts[i + 1]!.bar))) : Math.max(end, at + 1);
    out.push({ bar: c.bar, beats: c.beats, unit: c.unit, at, end: Math.max(at + 1, to), first: i === 0 });
  }
  return out;
}

/** Type a time signature from bar `bar` on: bar 1 (or earlier) sets the grid's own metre; a later
 *  bar starts a block there, or retypes the block that starts there. A block that says what the
 *  one before it says is no change and goes. One step. */
export function setMeterFrom(p: Project, bar: number, beats: number, unit: number): Edit {
  if (!Number.isInteger(bar)) return refuse("A time signature starts on a bar.");
  if (!Number.isInteger(beats) || beats < 1 || beats > METER_BEATS_MAX) return refuse(`A bar takes 1 to ${METER_BEATS_MAX} beats.`);
  if (unit !== 2 && unit !== 4 && unit !== 8) return refuse("A beat is a half note (2), a quarter (4) or an eighth (8).");
  const u: 2 | 4 | 8 = unit;
  const g = p.grid;
  if (bar <= 1) {
    const m = g.meter ?? { beats: 4, unit: 4 };
    if (m.beats === beats && m.unit === unit) return refuse(`The time signature is already ${beats}/${unit}.`);
    return done(bump({ ...p, grid: tidyMeters({ ...g, meter: { beats, unit: u } }) }));
  }
  const prev = meterOfBar(p, bar - 1);
  const at = metersOf(p).find((c) => c.bar === bar);
  if (!at && prev.beats === beats && prev.unit === unit) return refuse(`Bar ${barName(bar)} is already in ${beats}/${unit}.`);
  if (at && at.beats === beats && at.unit === unit) return refuse(`Bar ${barName(bar)} is already in ${beats}/${unit}.`);
  const meters: MeterChange[] = [...metersOf(p).filter((c) => c.bar !== bar), { bar, beats, unit: u }].sort((a, b) => a.bar - b.bar);
  return done(bump({ ...p, grid: tidyMeters({ ...g, meters }) }));
}

/** Changes that repeat the metre before them say nothing and go. */
function tidyMeters(g: Grid): Grid {
  const m0 = g.meter ?? { beats: 4, unit: 4 };
  let prev: { beats: number; unit: number } = m0;
  const keep: MeterChange[] = [];
  for (const c of [...(g.meters ?? [])].sort((a, b) => a.bar - b.bar)) {
    if (c.bar <= 1) continue;
    if (c.beats === prev.beats && c.unit === prev.unit) continue;
    keep.push(c);
    prev = c;
  }
  const { meters: _old, ...rest } = g;
  void _old;
  return keep.length ? { ...rest, meters: keep } : rest;
}

/** Take a time-signature block away: its bars go back to the metre before it. One step. */
export function removeMeterFrom(p: Project, bar: number): Edit {
  if (!metersOf(p).some((c) => c.bar === bar)) return refuse(bar <= 1 ? "The first time signature stays: type another fraction to change it." : "That block is no longer on the lane.");
  return done(bump({ ...p, grid: tidyMeters({ ...p.grid, meters: metersOf(p).filter((c) => c.bar !== bar) }) }));
}

// ---------------------------------------------------------------------------------------------
// Keys.

export const keysOf = (p: { readonly grid: Grid }): readonly KeyChange[] => p.grid.keys ?? [];

/** Name the key from sample `at` on (0 is the key from the start), or null for no key. A change
 *  where one already starts retypes it; one that repeats the key before it goes. One step. */
export function setKeyFrom(p: Project, at: number, key: string | null): Edit {
  const k = key === null ? null : key.trim();
  if (k !== null && !KEY_NAMES.includes(k)) return refuse(`${k} is not a key the lane names. Pick one from the list, such as A minor or E♭ major.`);
  if (!Number.isSafeInteger(at) || at < 0) return refuse("A key starts on a whole sample after the song's start.");
  const g = p.grid;
  if (at === 0) {
    if ((g.key ?? null) === k) return refuse(k ? `The key is already ${k}.` : "No key is set.");
    return done(bump({ ...p, grid: tidyKeys({ ...g, key: k }) }));
  }
  const here = keysOf(p).find((c) => c.at === at);
  if (here && here.key === k) return refuse(k ? `The key is already ${k} there.` : "No key is set there.");
  const keys = [...keysOf(p).filter((c) => c.at !== at), { at, key: k }].sort((a, b) => a.at - b.at);
  const before = [{ at: 0, key: g.key ?? null }, ...keys].filter((c) => c.at < at).pop()!;
  if (!here && before.key === k) return refuse(k ? `The key is already ${k} there.` : "No key is set there.");
  return done(bump({ ...p, grid: tidyKeys({ ...g, keys }) }));
}

function tidyKeys(g: Grid): Grid {
  let prev = g.key ?? null;
  const keep: KeyChange[] = [];
  for (const c of [...(g.keys ?? [])].sort((a, b) => a.at - b.at)) {
    if (c.at <= 0 || c.key === prev) continue;
    keep.push(c);
    prev = c.key;
  }
  const { keys: _old, ...rest } = g;
  void _old;
  return keep.length ? { ...rest, keys: keep } : rest;
}

/** Take a key change away: the key before it carries on. One step. */
export function removeKeyFrom(p: Project, at: number): Edit {
  if (at === 0) {
    if ((p.grid.key ?? null) === null) return refuse("No key is set.");
    return done(bump({ ...p, grid: tidyKeys({ ...p.grid, key: null }) }));
  }
  if (!keysOf(p).some((c) => c.at === at)) return refuse("That key is no longer on the lane.");
  return done(bump({ ...p, grid: tidyKeys({ ...p.grid, keys: keysOf(p).filter((c) => c.at !== at) }) }));
}

// ---------------------------------------------------------------------------------------------
// Swing nodes.

export const swingNodesOf = (p: { readonly grid: Grid }): readonly SwingNode[] => [...(p.grid.swingNodes ?? [])].sort((a, b) => a.at - b.at);

/** Nodes on the swing lane stay this far apart. */
export const SWING_NODE_GAP_MS = 20;

/** Put a swing node at sample `at` with swing `swing` (0.5 to 0.75), or move node `index` there.
 *  One step. */
export function setSwingNode(p: Project, index: number | null, at: number, swing: number): Edit {
  if (!Number.isFinite(swing) || swing < SWING_MIN || swing > SWING_MAX) return refuse(`Swing takes ${SWING_MIN * 100} % (straight) to ${SWING_MAX * 100} %.`);
  if (!Number.isSafeInteger(at) || at < 0) return refuse("A swing node sits on a whole sample after the song's start.");
  const nodes = swingNodesOf(p);
  if (index !== null && !nodes[index]) return refuse("That node is no longer on the swing lane.");
  const s = Math.round(swing * 1000) / 1000;
  const rest = nodes.filter((_, i) => i !== index);
  const gap = Math.round((SWING_NODE_GAP_MS / 1000) * p.rate);
  if (rest.some((n) => Math.abs(n.at - at) < gap)) return refuse(`Swing nodes stay at least ${SWING_NODE_GAP_MS} ms apart: drag the one there instead.`);
  const old = index === null ? null : nodes[index]!;
  if (old && old.at === at && Math.abs(old.swing - s) < 1e-9) return refuse("The node is already there.");
  return done(bump({ ...p, grid: { ...p.grid, swingNodes: [...rest, { at, swing: s }].sort((a, b) => a.at - b.at) } }));
}

/** Take swing node `index` away. One step. */
export function removeSwingNode(p: Project, index: number): Edit {
  const nodes = swingNodesOf(p);
  if (!nodes[index]) return refuse("That node is no longer on the swing lane.");
  const left = nodes.filter((_, i) => i !== index);
  const { swingNodes: _old, ...rest } = p.grid;
  void _old;
  return done(bump({ ...p, grid: left.length ? { ...rest, swingNodes: left } : rest }));
}

// ---------------------------------------------------------------------------------------------
// Melody lanes (owner's notes, 2026-12-10: "melody, which it should be inputed by MIDI … The user
// should be able to add more melody-lanes and label them for clarity").

export const melodiesOf = (p: Project): readonly MelodyLane[] => p.melodies ?? [];

/** The longest label a melody lane takes. */
export const MELODY_NAME_MAX = 40;

function checkName(name: string): string | null {
  const n = name.trim();
  if (n === "") return "A melody lane needs a label.";
  if (n.length > MELODY_NAME_MAX) return `A label takes up to ${MELODY_NAME_MAX} characters.`;
  return null;
}

/** The next free "Melody N" label. */
export function nextMelodyName(p: Project): string {
  const used = new Set(melodiesOf(p).map((m) => m.name));
  let n = melodiesOf(p).length + 1;
  while (used.has(`Melody ${n}`)) n++;
  return `Melody ${n}`;
}

/** Add an empty melody lane under the others. One step; the edit carries its id. */
export function addMelodyLane(p: Project, name = nextMelodyName(p), notes: readonly MelodyNote[] = []): Edit {
  const why = checkName(name) ?? checkNotes(notes, p.rate);
  if (why) return refuse(why);
  const [id, q] = takeId(p, "ml");
  return done(bump({ ...q, melodies: [...melodiesOf(q), { id, name: name.trim(), notes: [...notes] }] }), id);
}

/** Relabel a melody lane. One step. */
export function renameMelodyLane(p: Project, id: string, name: string): Edit {
  const lane = melodiesOf(p).find((m) => m.id === id);
  if (!lane) return refuse("That melody lane is gone.");
  const why = checkName(name);
  if (why) return refuse(why);
  if (lane.name === name.trim()) return refuse(`The lane is already called ${lane.name}.`);
  return done(bump({ ...p, melodies: melodiesOf(p).map((m) => (m.id === id ? { ...m, name: name.trim() } : m)) }));
}

/** Take a melody lane away. One step. */
export function removeMelodyLane(p: Project, id: string): Edit {
  if (!melodiesOf(p).some((m) => m.id === id)) return refuse("That melody lane is gone.");
  return done(bump({ ...p, melodies: melodiesOf(p).filter((m) => m.id !== id) }));
}

/** Fine pitch goes from −50 to +50 cents (the Pitch guide's Fine pitch). */
export const FINE_MAX = 50;
/** A glide only joins neighbours less than 0.6 s apart and at least half a semitone apart, and
 *  keeps 20 ms inside both notes, at least 30 ms long (the Pitch guide's linksList and fixGlides). */
export const GLIDE_GAP_S = 0.6;
export const GLIDE_MIN_CENTS = 50;
export const GLIDE_EDGE_S = 0.02;
export const GLIDE_MIN_S = 0.03;
/** The guide's easing for a new glide. */
export const GLIDE_EASE = { x1: 0.45, y1: 0, x2: 0.55, y2: 1 } as const;

/** A note's pitch in cents (MIDI key × 100 plus its fine pitch). */
export const noteCents = (n: MelodyNote): number => n.key * 100 + (n.fine ?? 0);

/** Whether two neighbours can take a glide, and why not. */
export function glideWhyNot(a: MelodyNote, b: MelodyNote, rate: number): string | null {
  if (b.start - (a.start + a.length) > GLIDE_GAP_S * rate) return "A glide joins notes less than 0.6 s apart.";
  if (Math.abs(noteCents(b) - noteCents(a)) < GLIDE_MIN_CENTS) return "A glide joins notes at least half a semitone apart.";
  return null;
}

/** Where a glide may lie, in samples from the next note's start. */
export function glideBounds(a: MelodyNote, b: MelodyNote, rate: number): { lo: number; hi: number } {
  const edge = Math.round(GLIDE_EDGE_S * rate);
  return { lo: a.start + edge - b.start, hi: b.length - edge };
}

/** The glide the guide adds between two notes: centred on the gap, up to 0.2 s wide. */
export function newGlide(a: MelodyNote, b: MelodyNote, rate: number): MelodyGlide {
  const gap = Math.max(0, b.start - (a.start + a.length));
  const centre = (a.start + a.length + b.start) / 2 - b.start;
  const w = Math.min(0.2 * rate, 0.8 * ((a.length + b.length) / 2) + gap);
  const { lo, hi } = glideBounds(a, b, rate);
  const min = Math.round(0.06 * rate);
  const offset = Math.round(Math.min(Math.max(centre - w / 2, lo), hi - min));
  const end = Math.round(Math.min(Math.max(centre + w / 2, offset + min), hi));
  return { offset, length: end - offset, ...GLIDE_EASE };
}

/** The guide's fixGlides: each glide clamped back inside its two notes, and dropped where the
 *  notes no longer take one. Notes in time order. */
export function fixGlides(notes: readonly MelodyNote[], rate: number): MelodyNote[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.key - b.key);
  return sorted.map((n, i) => {
    if (!n.glide) return n;
    const b = sorted[i + 1];
    const { glide: _g, ...bare } = n;
    if (!b || glideWhyNot(n, b, rate)) return bare;
    const { lo, hi } = glideBounds(n, b, rate);
    const min = Math.round(GLIDE_MIN_S * rate);
    if (hi - lo < min) return bare;
    const offset = Math.min(Math.max(n.glide.offset, lo), hi - min);
    const length = Math.min(Math.max(n.glide.length, min), hi - offset);
    return { ...n, glide: { ...n.glide, offset, length } };
  });
}

/** Move some notes (by index into `notes`, in time order) by cents and samples, as the guide's
 *  keys do: the pitch carries over between key and fine pitch, and the time stops at the
 *  neighbours that are not moving. Returns the notes, or why they cannot move. */
export function moveMelodyNotes(notes: readonly MelodyNote[], pick: readonly number[], cents: number, samples: number, rate: number): { notes: MelodyNote[]; moved: number[] } | { why: string } {
  const set = new Set(pick);
  if (set.size === 0) return { why: "Select a note first: click it, or press , and . to step through." };
  let dt = samples;
  // How far the group may move before it runs into a note that stays.
  for (const i of set) {
    const n = notes[i]!;
    for (let j = 0; j < notes.length; j++) {
      if (set.has(j)) continue;
      const o = notes[j]!;
      if (o.start >= n.start + n.length && dt > 0) dt = Math.min(dt, o.start - (n.start + n.length));
      if (o.start + o.length <= n.start && dt < 0) dt = Math.max(dt, o.start + o.length - n.start);
    }
    if (dt < 0) dt = Math.max(dt, -n.start);
  }
  if (samples !== 0 && dt === 0) return { why: samples > 0 ? "The next note is in the way." : "The note before is in the way." };
  const out: { n: MelodyNote; moved: boolean }[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    if (!set.has(i)) {
      out.push({ n, moved: false });
      continue;
    }
    const c = noteCents(n) + cents;
    const key = Math.round(c / 100);
    if (key < 0 || key > 127) return { why: "A note's key is a MIDI key from 0 to 127." };
    const fine = Math.round(c - key * 100);
    const { fine: _f, ...rest } = n;
    out.push({ n: { ...rest, key, start: n.start + dt, ...(fine !== 0 ? { fine } : {}) }, moved: true });
  }
  out.sort((a, b) => a.n.start - b.n.start || a.n.key - b.n.key);
  return { notes: fixGlides(out.map((x) => x.n), rate), moved: out.flatMap((x, i) => (x.moved ? [i] : [])) };
}

const PITCH_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
/** "C4", or "C4 +20¢" with fine pitch. */
export function melodyNoteName(n: MelodyNote): string {
  const k = n.key;
  const name = `${PITCH_NAMES[k % 12]}${Math.floor(k / 12) - 1}`;
  const f = n.fine ?? 0;
  return f === 0 ? name : `${name} ${f > 0 ? "+" : "−"}${Math.abs(f)}¢`;
}

function checkNotes(notes: readonly MelodyNote[], rate: number): string | null {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.key - b.key);
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i]!;
    if (!Number.isInteger(n.key) || n.key < 0 || n.key > 127) return "A note's key is a MIDI key from 0 to 127.";
    if (!Number.isSafeInteger(n.start) || n.start < 0 || !Number.isSafeInteger(n.length) || n.length <= 0) return "A note sits at a whole sample from the start and lasts at least one.";
    if (n.fine !== undefined && !(Number.isFinite(n.fine) && Math.abs(n.fine) <= FINE_MAX)) return "Fine pitch goes from −50 to +50 cents. Past that, move the note a semitone.";
    const g = n.glide;
    if (g) {
      const b = sorted[i + 1];
      if (!b) return "A glide needs a next note to go to.";
      const why = glideWhyNot(n, b, rate);
      if (why) return why;
      const { lo, hi } = glideBounds(n, b, rate);
      if (!Number.isSafeInteger(g.offset) || !Number.isSafeInteger(g.length) || g.length < Math.round(GLIDE_MIN_S * rate)) return "A glide lasts at least 30 ms.";
      if (g.offset < lo || g.offset + g.length > hi) return "A glide stays 20 ms inside the two notes it joins.";
      if (!(g.x1 >= 0 && g.x1 <= 1 && g.x2 >= 0 && g.x2 <= 1 && Number.isFinite(g.y1) && Number.isFinite(g.y2))) return "A glide's curve keeps its handles inside its time.";
    }
  }
  return null;
}

/** Fill a melody lane with notes (a MIDI file, or an edit of its notes), in place of what it
 *  held. One step. */
export function setMelodyNotes(p: Project, id: string, notes: readonly MelodyNote[]): Edit {
  if (!melodiesOf(p).some((m) => m.id === id)) return refuse("That melody lane is gone.");
  const why = checkNotes(notes, p.rate);
  if (why) return refuse(why);
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.key - b.key);
  return done(bump({ ...p, melodies: melodiesOf(p).map((m) => (m.id === id ? { ...m, notes: sorted } : m)) }));
}

/** One melody line from a MIDI track (the owner's Pitch guide, midiToMelody): of notes starting
 *  within 30 ms of each other the highest stays; a note ends where the next begins; a note under
 *  40 ms is left out; the pitch bend at a note's start becomes its fine pitch (−50 to +50 ¢,
 *  past that the next key). Times from `from` (samples), every note editable on the lane. */
export function melodyLine(notes: readonly MidiTrackNote[], rate: number, from: number): MelodyNote[] {
  const s = notes.slice().sort((a, b) => a.on - b.on || b.pitch - a.pitch);
  const keep: { on: number; off: number; pitch: number }[] = [];
  for (const n of s) {
    const l = keep[keep.length - 1];
    if (l && n.on - l.on < 0.03) {
      if (n.pitch > l.pitch) keep[keep.length - 1] = { on: n.on, off: n.off, pitch: n.pitch };
      continue;
    }
    keep.push({ on: n.on, off: n.off, pitch: n.pitch });
  }
  for (let i = 0; i < keep.length - 1; i++) if (keep[i]!.off > keep[i + 1]!.on) keep[i]!.off = keep[i + 1]!.on;
  const out: MelodyNote[] = [];
  for (const n of keep) {
    if (n.off - n.on < 0.04) continue;
    const key = Math.min(120, Math.max(12, Math.round(n.pitch)));
    const fine = Math.min(50, Math.max(-50, Math.round((n.pitch - key) * 100)));
    const start = from + Math.round(n.on * rate);
    const end = from + Math.round(n.off * rate);
    if (end <= start || start < 0) continue;
    out.push(fine ? { key, start, length: end - start, fine } : { key, start, length: end - start });
  }
  return out;
}

/** The track most likely to carry the tune (the Pitch guide's pickTrack): one named for a voice
 *  or lead with two notes or more, else the one with the most single-line notes, weighted to
 *  the middle and upper register. −1 with no tracks. */
export function pickMelodyTrack(tracks: readonly MidiTrack[], rate = 48_000): number {
  if (tracks.length === 0) return -1;
  const count = tracks.map((t) => melodyLine(t.notes, rate, 0).length);
  const hint = tracks.findIndex((t, i) => /vocal|voice|melod|lead|sing|choir|solo/i.test(t.name) && count[i]! >= 2);
  if (hint >= 0) return hint;
  let best = 0;
  let bs = -1;
  tracks.forEach((t, i) => {
    const mono = count[i]! / Math.max(1, t.notes.length);
    const mean = t.notes.reduce((a, n) => a + n.pitch, 0) / Math.max(1, t.notes.length);
    const sc = count[i]! * (0.3 + mono) * Math.min(1.4, Math.max(0.3, (mean - 36) / 36));
    if (sc > bs) {
      bs = sc;
      best = i;
    }
  });
  return best;
}

/** A MIDI file's notes on a melody lane: seconds by the file's own tempo, from sample `from`. */
export function melodyFromMidi(notes: readonly MidiNote[], rate: number, from: number): MelodyNote[] {
  const out: MelodyNote[] = [];
  for (const n of notes) {
    const start = from + Math.round(n.on * rate);
    const end = from + Math.round(n.off * rate);
    if (end > start && start >= 0) out.push({ key: n.key, start, length: end - start });
  }
  return out.sort((a, b) => a.start - b.start || a.key - b.key);
}
