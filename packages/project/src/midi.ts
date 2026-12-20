// MIDI file import into the chord lane (build prompt §13, "Chord and MIDI input"). A Standard
// MIDI File (format 0 or 1) is read with its own tempo changes; every channel's notes are pooled,
// cut where any note starts or stops, and each stretch where two or more pitch classes sound is
// named as the chord it fits best. Stretches with the same chord join; a stretch shorter than
// MIN_CHORD_S joins the one before it. The file's time 0 lands on the song's start.
import { parseChord } from "./chords.ts";
import type { ChordBlock } from "./model.ts";

/** A sounding note: seconds from the file's start, and its MIDI key. */
export interface MidiNote {
  readonly on: number;
  readonly off: number;
  readonly key: number;
}

/** A note of one track for a melody (the owner's Pitch guide, its MIDI import): seconds, the
 *  MIDI channel, and its pitch as a MIDI number with decimals, from the pitch bend at its start
 *  (a bend range of two semitones, the MIDI default). */
export interface MidiTrackNote {
  readonly on: number;
  readonly off: number;
  readonly key: number;
  readonly ch: number;
  readonly pitch: number;
}

/** A track that holds notes (drum-only tracks are left out), named as in the file. */
export interface MidiTrack {
  readonly index: number;
  readonly name: string;
  readonly notes: readonly MidiTrackNote[];
}

export type MidiRead = { readonly ok: true; readonly notes: readonly MidiNote[]; /** Drum notes (channel 10), left out. */ readonly drums: number; /** Each track with notes, for a melody. */ readonly tracks: readonly MidiTrack[] } | { readonly ok: false; readonly reason: string };

/** The shortest stretch that stands as a chord of its own. */
export const MIN_CHORD_S = 0.1;

/** Read a Standard MIDI File. Refuses in words when it is not one or is damaged. */
export function readMidi(bytes: Uint8Array): MidiRead {
  const bad = (why: string): MidiRead => ({ ok: false, reason: `This is not a MIDI file this app reads: ${why}` });
  const u32 = (i: number) => ((bytes[i]! << 24) >>> 0) + (bytes[i + 1]! << 16) + (bytes[i + 2]! << 8) + bytes[i + 3]!;
  const u16 = (i: number) => (bytes[i]! << 8) + bytes[i + 1]!;
  const tag = (i: number) => String.fromCharCode(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!, bytes[i + 3]!);
  if (bytes.length < 14 || tag(0) !== "MThd") return bad("it has no MIDI header.");
  const hlen = u32(4);
  const format = u16(8);
  const ntracks = u16(10);
  const division = u16(12);
  if (format > 1) return bad("pattern files (format 2) are not read.");
  if (division & 0x8000) return bad("frame-based (SMPTE) timing is not read.");
  if (division === 0) return bad("its timing is zero.");
  // Every event in ticks, from every track.
  type Ev = { tick: number; kind: "on" | "off" | "tempo" | "bend"; key: number; ch: number; tempo: number; order: number; tr: number; drum: boolean };
  const names: string[] = [];
  const evs: Ev[] = [];
  let pos = 8 + hlen;
  let order = 0;
  let drums = 0;
  for (let tr = 0; tr < ntracks; tr++) {
    if (pos + 8 > bytes.length || tag(pos) !== "MTrk") return bad(`track ${tr + 1} is missing.`);
    const len = u32(pos + 4);
    let i = pos + 8;
    const end = i + len;
    if (end > bytes.length) return bad(`track ${tr + 1} runs past the end of the file.`);
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let v = 0;
      for (let k = 0; k < 4; k++) {
        if (i >= end) throw new RangeError("cut short");
        const b = bytes[i++]!;
        v = (v << 7) | (b & 0x7f);
        if (!(b & 0x80)) return v;
      }
      throw new RangeError("a length is too long");
    };
    try {
      while (i < end) {
        tick += vlq();
        let s = bytes[i]!;
        if (s & 0x80) i++;
        else if (status) s = status;
        else return bad(`track ${tr + 1} has data without a status.`);
        if (s === 0xff) {
          const type = bytes[i++]!;
          const n = vlq();
          if (type === 0x51 && n === 3) evs.push({ tick, kind: "tempo", key: 0, ch: 0, tempo: (bytes[i]! << 16) + (bytes[i + 1]! << 8) + bytes[i + 2]!, order: order++, tr, drum: false });
          // The track's name, printable characters only.
          if (type === 0x03 && names[tr] === undefined && i + n <= end) names[tr] = String.fromCharCode(...bytes.subarray(i, i + n)).replace(/[^\x20-\x7e]/g, "").trim();
          i += n;
          if (type === 0x2f) break;
        } else if (s === 0xf0 || s === 0xf7) {
          i += vlq();
        } else {
          status = s;
          const hi = s & 0xf0;
          const ch = s & 0x0f;
          const a = bytes[i++]!;
          const b = hi === 0xc0 || hi === 0xd0 ? 0 : bytes[i++]!;
          // Channel 10 holds drums, which are not chords.
          if (ch === 9 && hi === 0x90 && b > 0) drums++;
          if (hi === 0x90 || hi === 0x80) evs.push({ tick, kind: hi === 0x90 && b > 0 ? "on" : "off", key: a, ch, tempo: 0, order: order++, tr, drum: ch === 9 });
          // Pitch bend: −8192 to +8191 about the centre.
          if (hi === 0xe0) evs.push({ tick, kind: "bend", key: (b << 7) + a - 8192, ch, tempo: 0, order: order++, tr, drum: false });
        }
      }
    } catch (e) {
      return bad(`track ${tr + 1} is ${e instanceof Error ? e.message : "damaged"}.`);
    }
    pos = end;
  }
  // Ticks to seconds through the tempo changes (120 bpm until the first).
  evs.sort((a, b) => a.tick - b.tick || (a.kind === "tempo" ? -1 : 0) - (b.kind === "tempo" ? -1 : 0) || a.order - b.order);
  let usPerBeat = 500_000;
  let lastTick = 0;
  let lastSec = 0;
  const open = new Map<string, { sec: number; bend: number }[]>();
  const bendNow = new Map<string, number>();
  const notes: MidiNote[] = [];
  const per = new Map<number, MidiTrackNote[]>();
  let endSec = 0;
  for (const e of evs) {
    const sec = lastSec + ((e.tick - lastTick) * usPerBeat) / division / 1e6;
    lastTick = e.tick;
    lastSec = sec;
    endSec = sec;
    if (e.kind === "tempo") {
      if (e.tempo > 0) usPerBeat = e.tempo;
      continue;
    }
    if (e.kind === "bend") {
      bendNow.set(`${e.tr}:${e.ch}`, e.key);
      continue;
    }
    const k = `${e.tr}:${e.ch}:${e.key}`;
    if (e.kind === "on") open.set(k, [...(open.get(k) ?? []), { sec, bend: bendNow.get(`${e.tr}:${e.ch}`) ?? 0 }]);
    else {
      const on = open.get(k)?.shift();
      if (on !== undefined && sec > on.sec) {
        if (!e.drum) notes.push({ on: on.sec, off: sec, key: e.key });
        const list = per.get(e.tr) ?? [];
        list.push({ on: on.sec, off: sec, key: e.key, ch: e.ch, pitch: e.key + (on.bend / 8192) * 2 });
        per.set(e.tr, list);
      }
    }
  }
  // A note never let go ends with the file (for a melody; the chord lane leaves it out, as before).
  for (const [k, list] of open) {
    const [tr, ch, key] = k.split(":").map(Number) as [number, number, number];
    for (const on of list) {
      if (endSec <= on.sec) continue;
      const l = per.get(tr) ?? [];
      l.push({ on: on.sec, off: endSec, key, ch, pitch: key + (on.bend / 8192) * 2 });
      per.set(tr, l);
    }
  }
  const tracks: MidiTrack[] = [...per.entries()]
    .filter(([, l]) => l.length > 0 && !l.every((n) => n.ch === 9))
    .sort((a, b) => a[0] - b[0])
    .map(([index, l]) => ({ index, name: names[index] || `Track ${index + 1}`, notes: l.sort((a, b) => a.on - b.on || b.pitch - a.pitch) }));
  notes.sort((a, b) => a.on - b.on || a.key - b.key);
  return { ok: true, notes, drums, tracks };
}

/** The chords tried when naming a stretch, as intervals from the root (most common first, which
 *  breaks ties). */
const SHAPES: readonly (readonly [string, readonly number[]])[] = [
  ["", [0, 4, 7]],
  ["m", [0, 3, 7]],
  ["7", [0, 4, 7, 10]],
  ["m7", [0, 3, 7, 10]],
  ["maj7", [0, 4, 7, 11]],
  ["sus4", [0, 5, 7]],
  ["sus2", [0, 2, 7]],
  ["dim", [0, 3, 6]],
  ["m7b5", [0, 3, 6, 10]],
  ["dim7", [0, 3, 6, 9]],
  ["aug", [0, 4, 8]],
  ["6", [0, 4, 7, 9]],
  ["m6", [0, 3, 7, 9]],
  ["9", [0, 4, 7, 10, 2]],
  ["maj9", [0, 4, 7, 11, 2]],
  ["m9", [0, 3, 7, 10, 2]],
];
const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;

/** Name the chord that fits these pitch classes best: tones present score, tones missing and
 *  notes left over cost; the bass as root wins a tie, then the earlier shape. A bass that is not
 *  the root is written after a slash. Null for fewer than two pitch classes. */
const FLAT_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A key's tonic, mode and spelling, read from a key lane name such as "E♭ major" or "F♯ minor". */
export function keyInfo(key: string | null | undefined): { readonly tonic: number; readonly minor: boolean; readonly flats: boolean; readonly scale: number } | null {
  const m = key ? /^([A-G])([♯#♭b]?)\s+(major|minor)$/.exec(key.trim()) : null;
  if (!m) return null;
  const acc = m[2] === "♯" || m[2] === "#" ? 1 : m[2] === "♭" || m[2] === "b" ? -1 : 0;
  const tonic = (LETTER_PC[m[1]!]! + acc + 12) % 12;
  const minor = m[3] === "minor";
  const major = minor ? (tonic + 3) % 12 : tonic; // the relative major spells the same
  const flats = acc < 0 || [5, 10, 3, 8, 1, 6].includes(major) && !(acc > 0);
  let scale = 0;
  for (const i of [0, 2, 4, 5, 7, 9, 11]) scale |= 1 << ((major + i) % 12);
  return { tonic, minor, flats, scale };
}

/** Name the chord as above, read in a key (owner's list, 2026-12-19: "Midi notes and key informs
 *  chord names"): a root in the key's scale wins a near tie (C6 against Am7 in A minor gives Am7),
 *  the tonic wins over other roots, and the key spells the roots, with flats in flat keys. */
export function nameChord(mask: number, bass: number, key?: string | null): string | null {
  const k = keyInfo(key);
  const roots = k?.flats ? FLAT_ROOTS : ROOTS;
  let count = 0;
  for (let k = 0; k < 12; k++) if (mask & (1 << k)) count++;
  if (count < 2) return null;
  let best: { score: number; name: string } | null = null;
  for (let r = 0; r < 12; r++) {
    if (!(mask & (1 << r))) continue;
    for (const [q, iv] of SHAPES) {
      let shape = 0;
      for (const i of iv) shape |= 1 << ((r + i) % 12);
      let hit = 0;
      let miss = 0;
      let extra = 0;
      for (let k = 0; k < 12; k++) {
        const inShape = (shape >> k) & 1;
        const inMask = (mask >> k) & 1;
        if (inShape && inMask) hit++;
        else if (inShape) miss++;
        else if (inMask) extra++;
      }
      // A missing fifth costs little; anything else missing or extra costs a whole tone.
      const fifthMissing = !(mask & (1 << ((r + 7) % 12))) && iv.includes(7) ? 1 : 0;
      const inKey = k ? ((k.scale >> r) & 1 ? 0.5 : 0) + (r === k.tonic ? 0.3 : 0) : 0;
      const score = hit * 2 - (miss - fifthMissing) * 2 - fifthMissing * 0.5 - extra * 2 + (r === bass ? 0.75 : 0) + inKey;
      if (!best || score > best.score) best = { score, name: `${roots[r]}${q}${r === bass ? "" : `/${roots[bass]}`}` };
    }
  }
  return best && parseChord(best.name) ? best.name : null;
}

/** The chord blocks a MIDI file's notes make, in samples at `rate` from the song's start. */
export function chordsFromNotes(notes: readonly MidiNote[], rate: number, keyAt?: (seconds: number) => string | null): Omit<ChordBlock, "id">[] {
  const cuts = [...new Set(notes.flatMap((n) => [n.on, n.off]))].sort((a, b) => a - b);
  const raw: { a: number; b: number; name: string | null }[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k]!;
    const b = cuts[k + 1]!;
    let mask = 0;
    let bass = 128;
    for (const n of notes) {
      if (n.on <= a && n.off >= b) {
        mask |= 1 << (n.key % 12);
        if (n.key < bass) bass = n.key;
      }
    }
    raw.push({ a, b, name: mask === 0 ? null : nameChord(mask, bass % 12, keyAt?.(a)) });
  }
  // Short stretches (a passing note) join the one before; equal neighbours join.
  const merged: { a: number; b: number; name: string | null }[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && (r.name === last.name || (r.b - r.a < MIN_CHORD_S && last.name !== null && r.name !== null)) && last.b === r.a) last.b = r.b;
    else merged.push({ ...r });
  }
  const out: Omit<ChordBlock, "id">[] = [];
  for (const m of merged) {
    if (m.name === null) continue;
    const start = Math.round(m.a * rate);
    const length = Math.round(m.b * rate) - start;
    if (length <= 0) continue;
    const prev = out[out.length - 1];
    if (prev && prev.symbol === m.name && prev.start + prev.length === start) out[out.length - 1] = { ...prev, length: prev.length + length };
    else out.push({ start, length, symbol: m.name });
  }
  return out;
}
