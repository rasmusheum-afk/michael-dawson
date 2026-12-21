// The handoff MIDI file (owner's list for version 8, "A handoff bundle"): a Standard MIDI File,
// format 1, whose time 0 is bar 1. Its first track carries the tempo of every beat and each
// change of metre (and the key, when one is set); its second the chord lane, each chord as its
// bass and tones held for its length, with its symbol as a marker. It opens in any DAW, which then
// lines its bars up with stems that start on bar 1's sample.
import { barOfBeat, barOneTime, beatAt, beatTime, meterSegments } from "./grid.ts";
import { parseChord } from "./chords.ts";
import { projectLength } from "./resolve.ts";
import type { Project } from "./model.ts";

/** Ticks per quarter note. */
export const MIDI_PPQ = 480;

/** A variable-length quantity. */
function vlq(n: number): number[] {
  const out = [n & 0x7f];
  for (let v = n >>> 7; v > 0; v >>>= 7) out.unshift((v & 0x7f) | 0x80);
  return out;
}

const text = (s: string) => [...new TextEncoder().encode(s)];

interface Ev {
  readonly tick: number;
  readonly order: number;
  readonly bytes: readonly number[];
}

function track(events: Ev[]): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body: number[] = [];
  let at = 0;
  for (const e of sorted) {
    body.push(...vlq(e.tick - at), ...e.bytes);
    at = e.tick;
  }
  body.push(0, 0xff, 0x2f, 0);
  const n = body.length;
  return [0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, ...body];
}

/** The tick of a beat position (bar 1's beat is tick 0); each stretch of metre counts its beats
 *  as its own note (a beat of 6/8 is an eighth). */
export function tickOfBeat(p: Project, b: number): number {
  const segs = meterSegments(p);
  const first = segs[0]!;
  let tick = 0;
  let at = first.beat;
  let per = (MIDI_PPQ * 4) / first.unit;
  if (b <= at) return Math.round((b - at) * per);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    per = (MIDI_PPQ * 4) / s.unit;
    const end = segs[i + 1]?.beat ?? Number.POSITIVE_INFINITY;
    if (b < end) return Math.round(tick + (b - at) * per);
    tick += (end - at) * per;
    at = end;
  }
  return Math.round(tick);
}

/** The handoff MIDI file for a project. */
export function handoffMidi(p: Project, name: string): Uint8Array<ArrayBuffer> {
  const bar1 = p.grid.bar1 ?? 0;
  const end = Math.max(projectLength(p), barOneTime(p) + 1);
  const lastBeat = Math.ceil(beatAt(p, end)) + 1;
  const tempo: Ev[] = [{ tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(text(name).length), ...text(name)] }];
  // Each change of metre, at its bar.
  for (const s of meterSegments(p)) {
    const tick = tickOfBeat(p, s.beat);
    if (tick < 0) continue;
    tempo.push({ tick, order: 1, bytes: [0xff, 0x58, 4, s.beats, Math.round(Math.log2(s.unit)), 24, 8] });
  }
  // The tempo of every beat from bar 1, written when it changes (a microsecond per quarter note).
  let last = -1;
  for (let b = bar1; b < lastBeat; b++) {
    const unit = meterSegments(p).filter((s) => s.beat <= b).pop()?.unit ?? meterSegments(p)[0]!.unit;
    const secs = (beatTime(p, b + 1) - beatTime(p, b)) / p.rate;
    const usq = Math.round((secs * 1e6 * unit) / 4);
    if (usq <= 0 || usq > 0xffffff || usq === last) continue;
    last = usq;
    tempo.push({ tick: tickOfBeat(p, b), order: 2, bytes: [0xff, 0x51, 3, (usq >>> 16) & 0xff, (usq >>> 8) & 0xff, usq & 0xff] });
  }
  const chords: Ev[] = [{ tick: 0, order: 0, bytes: [0xff, 0x03, 6, ...text("Chords")] }];
  for (const c of [...(p.chords ?? [])].sort((a, b) => a.start - b.start)) {
    const t = parseChord(c.symbol);
    const from = tickOfBeat(p, beatAt(p, c.start));
    const to = tickOfBeat(p, beatAt(p, c.start + c.length));
    if (!t || to <= 0 || to <= from) continue;
    const on = Math.max(0, from);
    const sym = text(c.symbol);
    chords.push({ tick: on, order: 1, bytes: [0xff, 0x06, ...vlq(sym.length), ...sym] });
    const notes = [36 + t.bass];
    for (let k = 0; k < 12; k++) {
      const pc = (t.root + k) % 12;
      if (t.tones & (1 << pc)) notes.push(60 + t.root + k);
    }
    for (const n of notes) {
      chords.push({ tick: on, order: 3, bytes: [0x90, n, 80] });
      chords.push({ tick: to, order: 2, bytes: [0x80, n, 0] });
    }
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, (MIDI_PPQ >>> 8) & 0xff, MIDI_PPQ & 0xff];
  return new Uint8Array([...head, ...track(tempo), ...track(chords)]);
}

/** Where bar 1 is, in words, for the handoff's notes. */
export function barOneWords(p: Project): string {
  const t = barOneTime(p);
  const { bar } = barOfBeat(p, p.grid.bar1 ?? 0);
  return `Bar ${bar} starts at sample ${t} (${(t / p.rate).toFixed(3)} s at ${p.rate} Hz).`;
}
