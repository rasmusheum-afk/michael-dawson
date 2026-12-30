// Standard MIDI Files, read with everything a part needs: velocity, drums and pitch bend, which
// Michael Dawson's chord import leaves out. Refuses in words when a file cannot be read.
import type { Kind } from "./model.ts";

export interface MidiNote {
  /** Seconds. */
  readonly on: number;
  readonly off: number;
  readonly key: number;
  readonly fine: number;
  readonly velocity: number;
  readonly channel: number;
}
export interface MidiTrack {
  readonly name: string;
  readonly notes: readonly MidiNote[];
  readonly drums: boolean;
}
export interface MidiFile {
  readonly tracks: readonly MidiTrack[];
  /** Every quarter note in seconds, a beat past the end. */
  readonly beats: readonly number[];
  readonly perBar: number;
  /** The first time signature, as written. */
  readonly meter: { readonly beats: number; readonly unit: number };
}

interface Event {
  readonly tick: number;
  readonly rank: number;
  readonly track: number;
  readonly status: number;
  readonly a: number;
  readonly b: number;
}

export function readMidi(bytes: Uint8Array): MidiFile | string {
  const bad = (why: string) => `This MIDI file cannot be read: ${why}`;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => (i + 4 <= bytes.length ? String.fromCharCode(...bytes.subarray(i, i + 4)) : "");
  if (tag(0) !== "MThd" || bytes.length < 14) return bad("it has no MIDI header.");
  if (v.getUint16(8) > 1) return bad("pattern files (format 2) are not read.");
  const division = v.getUint16(12);
  if (division === 0 || division & 0x8000) return bad("it counts video frames, not beats.");
  const events: Event[] = [];
  const names: string[] = [];
  let meter: { beats: number; unit: number } | null = null;
  let pos = 8 + v.getUint32(4);
  let track = 0;
  for (; tag(pos) !== "" && track < 4096; ) {
    const end = pos + 8 + v.getUint32(pos + 4);
    if (end > bytes.length) return bad(`track ${track + 1} runs past the end of the file.`);
    if (tag(pos) !== "MTrk") {
      pos = end;
      continue;
    }
    let i = pos + 8;
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let n = 0;
      for (let k = 0; k < 4 && i < end; k++) {
        const b = bytes[i++]!;
        n = n * 128 + (b & 127);
        if (b < 128) break;
      }
      return n;
    };
    while (i < end) {
      tick += vlq();
      const s = bytes[i] ?? 0;
      if (s >= 0x80) {
        status = s;
        i++;
      }
      if (status === 0) return bad(`track ${track + 1} is damaged.`);
      if (status === 0xff) {
        const type = bytes[i++] ?? 0;
        const n = vlq();
        if (i + n > end) return bad(`track ${track + 1} is cut short.`);
        if (type === 0x51 && n === 3) events.push({ tick, rank: 0, track, status: 0xff, a: (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!, b: 0 });
        if (type === 0x58 && n >= 2 && !meter && bytes[i]! > 0 && bytes[i + 1]! < 6) meter = { beats: bytes[i]!, unit: 2 ** bytes[i + 1]! };
        if (type === 0x03 && names[track] === undefined) names[track] = new TextDecoder().decode(bytes.subarray(i, i + n)).replace(/[\u0000-\u001f]/g, "").trim();
        i += n;
        status = 0;
        if (type === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        i += vlq();
        status = 0;
      } else {
        const hi = status & 0xf0;
        const a = bytes[i++] ?? 0;
        const b = hi === 0xc0 || hi === 0xd0 ? 0 : (bytes[i++] ?? 0);
        const off = hi === 0x80 || (hi === 0x90 && b === 0);
        if (off || hi === 0x90 || hi === 0xe0) events.push({ tick, rank: off ? 1 : hi === 0xe0 ? 2 : 3, track, status: off ? 0x80 | (status & 15) : status, a, b });
      }
    }
    pos = end;
    track++;
  }
  if (track === 0) return bad("it has no tracks.");
  events.sort((x, y) => x.tick - y.tick || x.rank - y.rank);
  // Ticks to seconds through the tempo changes.
  const tempos: { tick: number; sec: number; per: number }[] = [{ tick: 0, sec: 0, per: 0.5 / division }];
  const secs = (tick: number) => {
    let k = tempos.length - 1;
    while (k > 0 && tempos[k]!.tick > tick) k--;
    const t = tempos[k]!;
    return t.sec + (tick - t.tick) * t.per;
  };
  const lists = new Map<string, MidiNote[]>();
  const open = new Map<string, { on: number; velocity: number; fine: number }[]>();
  const bend = new Map<string, number>();
  const close = (track: number, channel: number, key: number, off: number) => {
    const o = open.get(`${track}:${channel}:${key}`)?.shift();
    if (!o || off <= o.on) return;
    // Drums sit on their own row even when a file mixes them with others.
    const at = `${track}:${channel === 9 ? 9 : 0}`;
    const list = lists.get(at) ?? [];
    list.push({ on: o.on, off, key, fine: o.fine, velocity: o.velocity, channel });
    lists.set(at, list);
  };
  let last = 0;
  for (const e of events) {
    last = Math.max(last, e.tick);
    if (e.status === 0xff) {
      if (e.a > 0) tempos.push({ tick: e.tick, sec: secs(e.tick), per: e.a / 1e6 / division });
      continue;
    }
    const ch = e.status & 15;
    const hi = e.status & 0xf0;
    if (hi === 0xe0) bend.set(`${e.track}:${ch}`, ((e.b * 128 + e.a - 8192) / 8192) * 200);
    else if (hi === 0x90) {
      const k = `${e.track}:${ch}:${e.a}`;
      open.set(k, [...(open.get(k) ?? []), { on: secs(e.tick), velocity: e.b / 127, fine: Math.round(bend.get(`${e.track}:${ch}`) ?? 0) }]);
    } else close(e.track, ch, e.a, secs(e.tick));
  }
  for (const [k, list] of open) for (const _ of [...list]) close(...(k.split(":").map(Number) as [number, number, number]), secs(last));
  const tracks: MidiTrack[] = [...lists]
    .map(([k, notes]) => {
      const [t, ch] = k.split(":").map(Number) as [number, number];
      const drums = ch === 9;
      return { t, name: names[t] || (drums ? "Drums" : `Track ${t + 1}`), drums, notes: notes.sort((a, b) => a.on - b.on || a.key - b.key) };
    })
    .sort((a, b) => a.t - b.t);
  if (tracks.length === 0) return bad("it has no notes.");
  const beats: number[] = [];
  for (let t = 0; t <= last + division && beats.length < 200_000; t += division) beats.push(secs(t));
  meter ??= { beats: 4, unit: 4 };
  return { tracks, beats, perBar: (meter.beats * 4) / meter.unit, meter };
}

/** What kind of part a track looks like: drums by its channel or name, a line when notes hardly
 *  overlap, chords when they start together, else polyphonic. */
export function guessKind(t: MidiTrack): Kind {
  if (t.drums || /drum|perc|tromme|trommel|batter|schlag|kick|snare|slagverk|trummor/i.test(t.name)) return "percussion";
  let over = 0;
  let together = 0;
  for (let i = 1; i < t.notes.length; i++) {
    const [a, b] = [t.notes[i - 1]!, t.notes[i]!];
    if (Math.abs(b.on - a.on) < 0.03) together++;
    if (a.off - b.on > 0.06) over++;
  }
  const n = Math.max(1, t.notes.length - 1);
  if (over / n < 0.06) return "mono";
  return together / n > 0.55 ? "chords" : "poly";
}

/** What a General MIDI drum key sounds like: 0 kick, 1 snare, 2 tom, 3 hat, 4 cymbal. */
export function drumClass(key: number): number {
  if (key === 35 || key === 36) return 0;
  if ([37, 38, 39, 40].includes(key)) return 1;
  if ([41, 43, 45, 47, 48, 50, 60, 61, 62, 63, 64, 65, 66].includes(key)) return 2;
  if ([42, 44, 46, 54, 69, 70].includes(key)) return 3;
  return 4;
}
export const DRUM_NAMES = ["Kick", "Snare", "Toms", "Hi-hat", "Cymbals"] as const;
