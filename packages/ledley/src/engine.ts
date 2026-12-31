// King Ledley's engine in WebAssembly, with plain calls over its boundary (crates/ledley-wasm). One
// instance belongs to one worker.
import type { Chain, Magic, Part, PitchMode } from "./model.ts";
import { drumClass } from "./midi.ts";
import { partValues } from "./plan.ts";
import type { Sound } from "./quality.ts";
import type { Voice } from "./sort.ts";

interface Exports {
  readonly memory: WebAssembly.Memory;
  ld_out(): number;
  ld_alloc(n: number): number;
  ld_free(p: number, n: number): void;
  ld_alloc_f64(n: number): number;
  ld_free_f64(p: number, n: number): void;
  ld_alloc_u8(n: number): number;
  ld_free_u8(p: number, n: number): void;
  ld_resampled(n: number, from: number, to: number): number;
  ld_resample(x: number, n: number, from: number, to: number, out: number): void;
  ld_parts_clear(): void;
  ld_part(v: number, n: number, rate: number): number;
  ld_hear(x: number, n: number, rate: number): number;
  ld_find(k: number, rate: number): number;
  ld_read(x: number, n: number, rate: number, k: number, offset: number, octave: number): number;
  ld_quality(x: number, n: number, rate: number): number;
  ld_clipped(x: number, n: number): number;
  ld_voice(x: number, n: number, rate: number): number;
  ld_first(x: number, n: number, rate: number, part: number, np: number, offset: number, octave: number, reads: number, nr: number, groove: number, ng: number, s: number, out: number, len: number): number;
  ld_lead(x: number, n: number, rate: number): void;
  ld_second(x: number, n: number, rate: number, part: number, np: number, s: number): number;
  ld_places(k: number, rate: number, offset: number, octave: number): number;
  ld_splice(out: number, x: number, n: number, from: number, to: number, gain: number, fadeIn: number, fadeOut: number, read: number): void;
  ld_gate(x: number, n: number, rate: number, part: number, np: number, octave: number, opens: number, shuts: number, rest: number): number;
  ld_carve(x: number, n: number, from: number, to: number, ramp: number): void;
  ld_join(a: number, b: number, n: number, rate: number, from: number, to: number, line: number, gainA: number, gainB: number, cap: number, steps: number, read: number, margin: number, out: number): number;
  ld_powers(x: number, n: number, rate: number): number;
  ld_match(p: number, n: number, from: number, to: number, rate: number): number;
  ld_add(out: number, x: number, n: number, gain: number): void;
  ld_pan(u: number, power: number): number;
  ld_limit(x: number, n: number, rate: number, ceiling: number): void;
  ld_low_cut(x: number, n: number, rate: number, hz: number): void;
  ld_finish(l: number, r: number, n: number, rate: number, target: number, ceiling: number): number;
  ld_pcm(l: number, r: number, n: number, bits: number, seed: number, out: number, bytes: number): number;
}

type Samples = Float32Array<ArrayBuffer>;
/** Audio held in the engine's memory. */
export interface Held {
  readonly ptr: number;
  readonly length: number;
}

export interface Fit {
  readonly part: number;
  readonly fit: number;
  readonly offset: number;
  readonly octave: number;
  readonly likeness: number;
  readonly heard: number;
  readonly explained: number;
  readonly rival: number;
}

export interface Measured {
  readonly offset: number;
  readonly level: number;
  readonly floor: number | null;
  readonly clean: boolean;
  readonly comb: number;
  readonly peak: number;
  readonly lufs: number;
  /** What is wrong with it, but for its flat tops: those are read in each channel (`clipped`). */
  readonly sound: Omit<Sound, "clip">;
  readonly reads: (number | null)[];
}

/** What steps one to six did; null where a step did not run or could not. */
export interface FirstReport {
  readonly noise: number | null;
  readonly before: number | null;
  readonly after: number | null;
  readonly shift: number | null;
  readonly dip: number | null;
  readonly moved: number | null;
  readonly furthest: number | null;
  readonly ride: number | null;
  readonly limited: number | null;
}
export interface SecondReport {
  readonly before: number | null;
  readonly after: number | null;
  readonly nudged: number | null;
  readonly bells: readonly { readonly hz: number; readonly q: number; readonly cut: number }[];
}

/** What a Magic crossfade came to. */
export type Joined =
  | { readonly ok: true; readonly x: Float32Array<ArrayBuffer>; /** How far the later take slid, in samples. */ readonly shift: number; /** 0 to 1. */ readonly alike: number; /** How far apart they were, and are after it, in cents. */ readonly cents: number; readonly left: number; /** Degrees. */ readonly phase: number; readonly capped: boolean }
  | { readonly ok: false; readonly reason: string };
const pitchName = (hz: number) => {
  const k = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"][((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}`;
};
/** The gate opens this long before a note (the owner's 20 ms). */
export const GATE_OPENS = 20;

const HEAD = 15;
const MODES: Record<PitchMode, number> = { dip: 0, wow: 1, pivot: 2 };
const orNull = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? null : v);

/** Where the automatic low cut lies, a semitone below the lowest note. For showing only: the engine
 *  works out its own. */
export function lowCutHz(p: Part): number {
  const c = p.notes.reduce((m, n) => Math.min(m, n.key * 100 + n.fine), Infinity);
  return p.kind === "percussion" || !Number.isFinite(c) ? 20 : 440 * 2 ** ((c - 7000) / 1200);
}

export class Engine {
  readonly #x: Exports;
  /** A module, or an instance of it: a page may not make one of a module this large at once. */
  constructor(from: WebAssembly.Module | WebAssembly.Instance) {
    this.#x = (from instanceof WebAssembly.Module ? new WebAssembly.Instance(from, {}) : from).exports as unknown as Exports;
  }

  #out(n: number): Float64Array<ArrayBuffer> {
    return new Float64Array(this.#x.memory.buffer as ArrayBuffer, this.#x.ld_out() >>> 0, n).slice();
  }
  /** Run `f` with lists of numbers in the engine's memory. */
  #with<T>(lists: readonly ArrayLike<number>[], f: (...at: number[]) => T): T {
    const at = lists.map((v) => this.#x.ld_alloc_f64(v.length) >>> 0);
    try {
      lists.forEach((v, i) => new Float64Array(this.#x.memory.buffer, at[i]!, v.length).set(v));
      return f(...at);
    } finally {
      lists.forEach((v, i) => this.#x.ld_free_f64(at[i]!, v.length));
    }
  }

  /** What the engine's memory has grown to; it never shrinks. */
  get bytes(): number {
    return this.#x.memory.buffer.byteLength;
  }
  hold(x: Samples | number): Held {
    const length = typeof x === "number" ? x : x.length;
    const ptr = this.#x.ld_alloc(length) >>> 0;
    if (typeof x !== "number") new Float32Array(this.#x.memory.buffer, ptr, length).set(x);
    return { ptr, length };
  }
  free(...h: (Held | null | undefined)[]): void {
    for (const x of h) if (x) this.#x.ld_free(x.ptr, x.length);
  }
  read(h: Held): Samples {
    return new Float32Array(this.#x.memory.buffer as ArrayBuffer, h.ptr, h.length).slice();
  }

  /** The mono sum of a recording at the session's rate, held. */
  take(channels: readonly Samples[], from: number, to: number): Held {
    const n = channels[0]!.length;
    const mono = channels.length === 1 ? channels[0]! : new Float32Array(n);
    if (channels.length > 1) for (const c of channels) for (let i = 0; i < n; i++) mono[i]! += c[i]! / channels.length;
    const x = this.hold(mono);
    if (from === to) return x;
    const y = this.hold(this.#x.ld_resampled(n, from, to));
    this.#x.ld_resample(x.ptr, n, from, to, y.ptr);
    this.free(x);
    return y;
  }

  /** How sure two networks are that a machine sings: above zero for yes, below for no. Null: nothing to hear. */
  voice(x: Held, rate: number): Voice | null {
    const v = this.#out(this.#x.ld_voice(x.ptr, x.length, rate));
    return v.length ? { nisqa: Math.round(v[0]! * 100) / 100, dnsmos: Math.round(v[1]! * 100) / 100 } : null;
  }

  setParts(parts: readonly Part[], rate: number): void {
    this.#x.ld_parts_clear();
    for (const p of parts) {
      const v = partValues(p, drumClass);
      if (this.#with([v], (at) => this.#x.ld_part(at, v.length, rate)) === 0) throw new Error(`The track ${p.label} could not be read.`);
    }
  }

  /** The recording against every part, best first. */
  find(x: Held, parts: number, rate: number): Fit[] {
    this.#x.ld_hear(x.ptr, x.length, rate);
    const out: Fit[] = [];
    for (let k = 0; k < parts; k++) {
      const n = this.#x.ld_find(k, rate);
      if (n === 0) continue;
      const v = this.#out(n);
      out.push({ part: k, fit: v[0]!, offset: v[1]!, octave: v[2]!, likeness: v[3]!, heard: v[4]!, explained: v[5]!, rival: v[6]! });
    }
    return out.sort((a, b) => b.fit - a.fit);
  }

  /** Every place on the part it fits about as well as the best one, best first. After `find`. */
  places(on: Fit, rate: number): { at: number; fit: number }[] {
    const v = this.#out(this.#x.ld_places(on.part, rate, on.offset, on.octave));
    return Array.from({ length: v.length / 2 }, (_, i) => ({ at: Math.round(v[2 * i]!), fit: Math.round(v[2 * i + 1]! * 1000) / 1000 }));
  }

  /** The recording read on part `k` note by note, or, with no part, only its quality. */
  measure(x: Held, rate: number, on: { readonly part: number; readonly offset: number; readonly octave: number } | null): Measured {
    const n = on ? this.#x.ld_read(x.ptr, x.length, rate, on.part, on.offset, on.octave) : this.#x.ld_quality(x.ptr, x.length, rate);
    const v = this.#out(n);
    // Kept as text beside the session, so nothing finer than it means.
    const reads = Array.from(v.subarray(HEAD), (q) => (Number.isFinite(q) ? Math.round(q * 10) / 10 : null));
    const tenth = (q: number | undefined) => (orNull(q) === null ? null : Math.round(q! * 10) / 10);
    const sound = { mid: tenth(v[7]), air: tenth(v[8]), top: tenth(v[9]), veiled: v[10] === 1, wall: orNull(v[11]) && Math.round(v[11]!), under: tenth(v[12]), crest: tenth(v[13]), breaks: tenth(v[14])! };
    return { offset: v[0]!, level: v[1]!, floor: orNull(v[2]), clean: v[3] === 1, comb: v[4]!, peak: v[5]!, lufs: v[6]!, sound, reads };
  }

  /** How flat the tops of a recording's waves are, 0 to 1: of its worst channel, as the file has it. */
  clipped(channels: readonly Samples[]): number {
    let most = 0;
    for (const c of channels) {
      const x = this.hold(c);
      most = Math.max(most, this.#x.ld_clipped(x.ptr, x.length));
      this.free(x);
    }
    return Math.round(most * 1000) / 1000;
  }

  /** Steps one to six into a file as long as the song. */
  first(x: Held, rate: number, part: Part, a: { readonly offset: number; readonly octave: number; readonly reads: readonly (number | null)[]; readonly wall?: number | null }, c: Chain, groove: Float64Array | null, length: number): { out: Held; report: FirstReport } {
    const s = new Float64Array(12).fill(NaN);
    if (c.cut.on) s[0] = c.cut.hz ?? -1;
    if (c.top.on && a.wall) s.set([a.wall, c.top.depth], 10);
    if (c.noise.on) s[1] = c.noise.reduction;
    if (c.pitch.on) s.set([MODES[c.pitch.mode], c.pitch.intensity, c.pitch.speed], 2);
    // No list at all: this file is the reference, and keeps its own time.
    if (c.time.on && groove) s.set([c.time.strength, c.time.most], 5);
    if (c.ride.on) s.set([c.ride.level, c.ride.depth, c.ride.threshold], 7);
    const reads = Float64Array.from(a.reads, (v) => v ?? NaN);
    const pv = partValues(part, drumClass);
    const g = groove ?? new Float64Array(0);
    const out = this.hold(length);
    const n = this.#with([pv, reads, g, s], (p, r, gr, st) => this.#x.ld_first(x.ptr, x.length, rate, p, pv.length, a.offset, a.octave, r, reads.length, gr, g.length, st, out.ptr, length));
    if (n === 0) {
      this.free(out);
      throw new Error("Its notes changed after this recording was read. Analyse it again.");
    }
    const v = this.#out(n);
    return { out, report: { noise: orNull(v[0]), before: orNull(v[1]), after: orNull(v[2]), shift: orNull(v[3]), dip: orNull(v[4]), moved: orNull(v[5]), furthest: orNull(v[6]), ride: orNull(v[7]), limited: orNull(v[8]) } };
  }

  lead(x: Held, rate: number): void {
    this.#x.ld_lead(x.ptr, x.length, rate);
  }

  /** Steps seven and eight in place, toward the lead given to `lead`. */
  second(x: Held, rate: number, part: Part, c: Chain): SecondReport {
    const pv = partValues(part, drumClass);
    const s = [c.shape.on ? c.shape.bells : NaN, c.shape.depth, c.shape.glide, c.phase.on ? c.phase.most : NaN];
    const n = this.#with([pv, s], (p, st) => this.#x.ld_second(x.ptr, x.length, rate, p, pv.length, st));
    if (n === 0) throw new Error("There is no lead to match it to.");
    const v = this.#out(n);
    const bells = [];
    for (let i = 3; i + 2 < v.length; i += 3) bells.push({ hz: v[i]!, q: v[i + 1]!, cut: v[i + 2]! });
    return { before: orNull(v[0]), after: orNull(v[1]), nudged: orNull(v[2]), bells };
  }

  /** Shut out what lies between the notes, in place, on a file lying on the song. */
  gate(x: Held, rate: number, part: Part, octave: number, c: Chain): void {
    const pv = partValues(part, drumClass);
    this.#with([pv], (p) => this.#x.ld_gate(x.ptr, x.length, rate, p, pv.length, octave, GATE_OPENS, c.gate.fall, c.gate.rest));
  }
  /** Silence between two samples, with a ramp of `ramp` samples centred on each. */
  carve(x: Held, from: number, to: number, ramp: number): void {
    this.#x.ld_carve(x.ptr, x.length, from, to, ramp);
  }

  /** One stretch into a lead: gain in dB, the crossfades at its ends in samples, and how much further
   *  into the take it is read. */
  splice(out: Held, x: Held, from: number, to: number, gain: number, fadeIn: number, fadeOut: number, read = 0): void {
    this.#x.ld_splice(out.ptr, x.ptr, Math.min(out.length, x.length), from, to, gain, fadeIn, fadeOut, read);
  }
  /** Two takes joined by a Magic crossfade between `from` and `to`, or why they cannot be. The sound
   *  has `margin` samples more at each end, where one take is alone. */
  join(a: Held, b: Held, rate: number, q: { readonly from: number; readonly to: number; readonly line: number; readonly gains: readonly [number, number]; readonly read: number; readonly margin: number }, m: Magic): Joined {
    const out = this.hold(q.to - q.from + 2 * q.margin);
    const n = this.#x.ld_join(a.ptr, b.ptr, Math.min(a.length, b.length), rate, q.from, q.to, q.line, q.gains[0], q.gains[1], Math.round((m.cap / 1000) * rate), (m.pitch ? 1 : 0) + (m.phase ? 2 : 0) + (m.blend ? 4 : 0), q.read, q.margin, out.ptr);
    const v = this.#out(n);
    const x = v[0] === 0 ? this.read(out) : null;
    this.free(out);
    if (x) return { ok: true, x, shift: v[1]!, alike: v[2]!, cents: v[3]!, left: v[4]!, phase: v[5]!, capped: v[6] === 1 };
    if (v[0] === 1) {
      const names = (f: Float64Array) => [...new Set([...f].slice(0, 3).map((hz) => pitchName(hz)))].join(", ") || "no steady note";
      return { ok: false, reason: `The two takes have no note in common here: ${names(v.subarray(2, 2 + v[1]!))} against ${names(v.subarray(2 + v[1]!))}. Move the line to a note both hold, or use a plain crossfade.` };
    }
    return { ok: false, reason: v[0] === 2 ? "There is no steady low note here to follow in both takes. Move the line to a held note, or use a plain crossfade." : "A note starts everywhere the two takes could be locked together. Move the line into a held note, or use a plain crossfade." };
  }
  /** The K-weighted power of every 100 ms, for `match`. */
  powers(x: Held, rate: number): Float64Array<ArrayBuffer> {
    return this.#out(this.#x.ld_powers(x.ptr, x.length, rate));
  }
  /** The gain, in dB, that brings a take between two samples to the loudness all stretches share. */
  match(powers: Float64Array, from: number, to: number, rate: number): number {
    return this.#with([powers], (p) => this.#x.ld_match(p, powers.length, from, to, rate));
  }
  add(out: Held, x: Held, gain = 1): void {
    this.#x.ld_add(out.ptr, x.ptr, Math.min(out.length, x.length), gain);
  }
  /** Hold what is held under `ceiling` dBFS. */
  limit(x: Held, rate: number, ceiling: number): void {
    this.#x.ld_limit(x.ptr, x.length, rate, ceiling);
  }
  pan(u: number, power: number): readonly [number, number] {
    const v = this.#out(this.#x.ld_pan(u, power));
    return [v[0]!, v[1]!];
  }
  lowCut(x: Held, rate: number, hz: number): void {
    this.#x.ld_low_cut(x.ptr, x.length, rate, hz);
  }
  finish(l: Held, r: Held | null, rate: number, target: number, ceiling: number): { lufs: number; peak: number; limited: number } {
    const v = this.#out(this.#x.ld_finish(l.ptr, r?.ptr ?? 0, l.length, rate, target, ceiling));
    return { lufs: v[0]!, peak: v[1]!, limited: v[2]! };
  }
  /** Dithered 16 or 24 bit samples, sides interleaved. */
  pcm(l: Held, r: Held | null, bits: 16 | 24, seed: number): Uint8Array<ArrayBuffer> {
    const bytes = l.length * (r ? 2 : 1) * (bits / 8);
    const p = this.#x.ld_alloc_u8(bytes) >>> 0;
    try {
      if (this.#x.ld_pcm(l.ptr, r?.ptr ?? 0, l.length, bits, seed, p, bytes) !== 1) throw new Error("The samples could not be written.");
      return new Uint8Array(this.#x.memory.buffer as ArrayBuffer, p, bytes).slice();
    } finally {
      this.#x.ld_free_u8(p, bytes);
    }
  }
}


/** Every file leaves the chain this loud (crates/ledley, `limit::WORKING_LUFS`). */
export const WORKING_LUFS = -23;
