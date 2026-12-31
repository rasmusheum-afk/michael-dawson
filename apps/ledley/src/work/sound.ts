// Listening: recordings laid on the song, and a plain synthesizer for the MIDI, so that edits to
// notes, tuning and glides can be heard. Nothing here is ever part of a stem.
import { drumClass, type Fader, type Note, type Part } from "@md/ledley";

export interface Heard {
  readonly x: Float32Array<ArrayBuffer>;
  /** Song sample of `x[0]`, and the stretch that is heard. */
  readonly from: number;
  readonly start: number;
  readonly end: number;
  /** In dB, and the crossfades at its ends in samples, each centred on that end. */
  readonly gain?: number;
  readonly fadeIn?: number;
  readonly fadeOut?: number;
}
export interface Backing {
  readonly buffer: AudioBuffer;
  /** Song sample it starts on. */
  readonly at: number;
}
export type Mix = Readonly<Record<"backing" | "lead", Fader>>;
interface What {
  readonly heard?: readonly Heard[];
  readonly parts?: readonly Part[];
  readonly backing?: Backing | null;
  /** Faders and EQ, for the splicer and the preview. */
  readonly mix?: Mix;
}
const times = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));

/** A fader with three bands, for listening. */
class Strip {
  readonly in: GainNode;
  readonly #low: BiquadFilterNode;
  readonly #mid: BiquadFilterNode;
  readonly #high: BiquadFilterNode;
  readonly #level: GainNode;
  constructor(readonly ctx: AudioContext, f: Fader) {
    const band = (type: BiquadFilterType, hz: number, q: number) => {
      const b = ctx.createBiquadFilter();
      [b.type, b.frequency.value, b.Q.value] = [type, hz, q];
      return b;
    };
    this.in = ctx.createGain();
    this.#low = band("lowshelf", 180, 0.7);
    this.#mid = band("peaking", 1_200, 0.7);
    this.#high = band("highshelf", 5_000, 0.7);
    this.#level = ctx.createGain();
    this.in.connect(this.#low).connect(this.#mid).connect(this.#high).connect(this.#level).connect(ctx.destination);
    this.set(f, true);
  }
  set(f: Fader, now = false): void {
    const put = (p: AudioParam, v: number) => (now ? (p.value = v) : p.setTargetAtTime(v, this.ctx.currentTime, 0.015));
    put(this.#low.gain, f.low);
    put(this.#mid.gain, f.mid);
    put(this.#high.gain, f.high);
    put(this.#level.gain, times(f.level));
  }
  off(): void {
    this.in.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
    setTimeout(() => this.#level.disconnect(), 120);
  }
}

const AHEAD = 0.4;
const FADE = 0.008;

export class Sound {
  #ctx: AudioContext | null = null;
  #out: GainNode | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;
  #zero = 0;
  #rate = 48_000;
  #end = 0;
  #heard: readonly Heard[] = [];
  #parts: readonly Part[] = [];
  #buffers = new WeakMap<Float32Array, AudioBuffer>();
  #done = 0;
  /** `from` and `full`: when each comes in, and is at its level. */
  #sources: { readonly s: AudioBufferSourceNode; readonly level: GainNode; readonly h: Heard; readonly from: number; readonly full: number }[] = [];
  /** Gone round between these samples, when set. */
  loop: readonly [number, number] | null = null;
  #backing: Backing | null = null;
  #mix: Mix | null = null;
  #strips: { readonly lead: Strip; readonly backing: Strip } | null = null;
  #noise: AudioBuffer | null = null;
  playing = false;
  /** Where the playhead stands, in song samples. */
  at = 0;
  #listeners = new Set<() => void>();
  subscribe = (f: () => void): (() => void) => {
    this.#listeners.add(f);
    return () => this.#listeners.delete(f);
  };
  snapshot = (): boolean => this.playing;
  #tell(): void {
    for (const f of this.#listeners) f();
  }

  /** Song sample heard now. */
  now(): number {
    if (!this.playing || !this.#ctx) return this.at;
    const late = this.#ctx.outputLatency || 0;
    return Math.min(this.#end, Math.max(this.at, (this.#ctx.currentTime - late - this.#zero) * this.#rate));
  }

  play(what: What, at: number, end: number, rate: number): void {
    this.stop();
    if (this.#ctx?.state === "closed") this.#ctx = null;
    const ctx = (this.#ctx ??= new AudioContext());
    void ctx.resume();
    this.#out = ctx.createGain();
    this.#mix = what.mix ?? null;
    this.#backing = what.backing ?? null;
    if (this.#mix) {
      this.#strips = { lead: new Strip(ctx, this.#mix.lead), backing: new Strip(ctx, this.#mix.backing) };
      this.#out.connect(this.#strips.lead.in);
    } else this.#out.connect(ctx.destination);
    this.#rate = rate;
    this.at = Math.max(0, at >= end - rate / 10 ? 0 : at);
    this.#end = end;
    this.#zero = ctx.currentTime + 0.06 - this.at / rate;
    this.#parts = what.parts ?? [];
    this.#done = this.at;
    this.playing = true;
    this.change(what.heard ?? []);
    this.#under();
    this.#tick();
    this.#timer = setInterval(() => this.#tick(), 100);
    this.#tell();
  }
  /** The backing track from where the playhead is. */
  #under(): void {
    const [ctx, b] = [this.#ctx, this.#backing];
    if (!ctx || !b || !this.#strips) return;
    const s = ctx.createBufferSource();
    s.buffer = b.buffer;
    const start = Math.max(this.#zero + b.at / this.#rate, ctx.currentTime + 0.02);
    const into = Math.max(0, start - this.#zero - b.at / this.#rate);
    if (into >= b.buffer.duration) return;
    const level = ctx.createGain();
    s.connect(level).connect(this.#strips.backing.in);
    level.gain.setValueAtTime(0, start);
    level.gain.linearRampToValueAtTime(1, start + FADE);
    s.start(start, into);
    this.#bed = { s, level };
  }
  #bed: { readonly s: AudioBufferSourceNode; readonly level: GainNode } | null = null;
  /** The backing track was chosen, moved or taken away: nothing else stops for it. */
  under(b: Backing | null): void {
    if (b?.buffer === this.#backing?.buffer && b?.at === this.#backing?.at) return;
    this.#backing = b;
    if (!this.playing || !this.#ctx) return;
    const t = this.#ctx.currentTime;
    this.#bed?.level.gain.cancelScheduledValues(0);
    this.#bed?.level.gain.setTargetAtTime(0, t, FADE / 3);
    this.#bed?.s.stop(t + 4 * FADE);
    this.#bed = null;
    this.#under();
  }
  /** The faders and their EQ, at once. */
  mix(m: Mix): void {
    this.#mix = m;
    this.#strips?.lead.set(m.lead);
    this.#strips?.backing.set(m.backing);
  }
  /** Other recordings from here on, without stopping: what ↑ and ↓ do while it plays. Only turned
   *  up or down, they play on. */
  change(heard: readonly Heard[]): void {
    const ctx = this.#ctx;
    if (!this.playing || !ctx || !this.#out) return;
    const alike = (a: Heard, b: Heard | undefined) => !!b && a.x === b.x && a.from === b.from && a.start === b.start && a.end === b.end && a.fadeIn === b.fadeIn && a.fadeOut === b.fadeOut;
    if (this.#heard.length === heard.length && this.#heard.every((h, i) => alike(h, heard[i]))) {
      for (const x of this.#sources) {
        const h = heard[this.#heard.indexOf(x.h)];
        if (!h || h.gain === x.h.gain) continue;
        const g = times(h.gain ?? 0);
        if (ctx.currentTime < x.from) {
          // Not begun yet: it comes in at the new gain.
          x.level.gain.cancelScheduledValues(0);
          x.level.gain.setValueAtTime(0, x.from);
          x.level.gain.linearRampToValueAtTime(g, x.full);
        } else x.level.gain.setTargetAtTime(g, Math.max(ctx.currentTime, x.full), 0.02);
      }
      this.#sources = this.#sources.map((x) => ({ ...x, h: heard[this.#heard.indexOf(x.h)]! }));
      this.#heard = heard;
      return;
    }
    this.#heard = heard;
    const t = ctx.currentTime + 0.02;
    for (const { s, level } of this.#sources) {
      level.gain.cancelScheduledValues(t);
      level.gain.setTargetAtTime(0, t, FADE / 3);
      try {
        s.stop(t + 2 * FADE);
      } catch {}
    }
    this.#sources = [];
    for (const h of this.#heard) {
      let b = this.#buffers.get(h.x);
      if (!b && h.x.length) {
        b = ctx.createBuffer(1, h.x.length, this.#rate);
        b.copyToChannel(h.x, 0);
        this.#buffers.set(h.x, b);
      }
      const at = (sample: number) => this.#zero + sample / this.#rate;
      const [lead, tail] = [(h.fadeIn ?? 0) / this.#rate, (h.fadeOut ?? 0) / this.#rate];
      const [up, down] = [at(h.start) - lead / 2, at(h.end) + tail / 2];
      const start = Math.max(up, at(h.from), t);
      const end = Math.min(down, at(h.from + h.x.length));
      if (!b || end <= start + 0.01) continue;
      const s = ctx.createBufferSource();
      const level = ctx.createGain();
      const cross = ctx.createGain();
      s.buffer = b;
      s.connect(level).connect(cross).connect(this.#out);
      const g = times(h.gain ?? 0);
      // In quickly where it is cut, and as long as set where it crosses over.
      const full = start + (lead && start === up ? 0.001 : FADE);
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(g, full);
      // The crossfades lie on their lines, wherever in them this starts or its recording ends.
      const out = tail || FADE;
      const is = (x: number) => Math.max(0, Math.min(1, lead ? (x - up) / lead : 1, (down - x) / out));
      cross.gain.setValueAtTime(is(start), start);
      if (lead && start < up + lead) cross.gain.linearRampToValueAtTime(is(up + lead), up + lead);
      const fall = Math.max(down - out, start, lead ? up + lead : 0);
      cross.gain.setValueAtTime(is(fall), fall);
      cross.gain.linearRampToValueAtTime(0, down);
      s.start(start, Math.max(0, start - at(h.from)));
      s.stop(end + 0.01);
      this.#sources.push({ s, level, h, from: start, full });
    }
  }
  setParts(parts: readonly Part[]): void {
    this.#parts = parts;
  }
  stop(): void {
    if (!this.playing) return;
    this.at = Math.round(this.now());
    this.playing = false;
    clearInterval(this.#timer);
    const [o, ctx] = [this.#out, this.#ctx];
    this.#strips?.lead.off();
    this.#strips?.backing.off();
    this.#strips = null;
    if (o && ctx) {
      o.gain.setTargetAtTime(0, ctx.currentTime, 0.01);
      setTimeout(() => o.disconnect(), 120);
    }
    this.#sources = [];
    this.#bed = null;
    this.#tell();
  }
  seek(at: number): void {
    if (this.playing) {
      const [heard, parts, end, backing, mix] = [this.#heard, this.#parts, this.#end, this.#backing, this.#mix];
      this.play({ heard, parts, backing, ...(mix ? { mix } : {}) }, at, end, this.#rate);
    } else {
      this.at = Math.max(0, Math.round(at));
      this.#tell();
    }
  }
  /** One note at once, as it is placed or moved. */
  try(p: Part, n: Note, rate: number): void {
    if (this.playing) return;
    const ctx = (this.#ctx ??= new AudioContext());
    void ctx.resume();
    const out = ctx.createGain();
    out.connect(ctx.destination);
    this.#note(ctx, out, p, n, null, ctx.currentTime + 0.01, Math.min(0.5, n.length / rate), rate);
    setTimeout(() => out.disconnect(), 1500);
  }

  #tick(): void {
    const ctx = this.#ctx;
    if (!ctx || !this.playing || !this.#out) return;
    if (this.now() >= this.#end) {
      if (this.loop) return this.seek(this.loop[0]);
      this.stop();
      this.at = 0;
      this.#tell();
      return;
    }
    const to = (ctx.currentTime + AHEAD - this.#zero) * this.#rate;
    for (const p of this.#parts) p.notes.forEach((n, i) => {
      // A note already sounding where playback starts is heard from there.
      const from = Math.max(n.start, this.at);
      if (from < this.#done || from >= to || n.start + n.length <= from + 200) return;
      if (from > n.start && this.#done > this.at) return;
      this.#note(ctx, this.#out!, p, n, p.notes[i + 1] ?? null, this.#zero + from / this.#rate, (n.start + n.length - from) / this.#rate, this.#rate);
    });
    this.#done = Math.max(this.#done, to);
  }

  #note(ctx: AudioContext, out: AudioNode, p: Part, n: Note, next: Note | null, at: number, secs: number, rate: number): void {
    const t = Math.max(at, ctx.currentTime);
    const g = ctx.createGain();
    g.connect(out);
    const v = 0.12;
    if (p.kind === "percussion") {
      const c = drumClass(n.key);
      const len = [0.22, 0.16, 0.25, 0.05, 0.7][c] ?? 0.1;
      g.gain.setValueAtTime(v * 1.6, t);
      g.gain.exponentialRampToValueAtTime(1e-4, t + len);
      if (c === 0 || c === 2) {
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(c === 0 ? 120 : 190, t);
        o.frequency.exponentialRampToValueAtTime(c === 0 ? 50 : 100, t + 0.06);
        o.connect(g);
        o.start(t);
        o.stop(t + len);
        return;
      }
      if (!this.#noise) {
        this.#noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = this.#noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const s = ctx.createBufferSource();
      const f = ctx.createBiquadFilter();
      s.buffer = this.#noise;
      s.loop = true;
      f.type = c === 1 ? "bandpass" : "highpass";
      f.frequency.value = c === 1 ? 1_500 : 7_000;
      s.connect(f).connect(g);
      s.start(t);
      s.stop(t + len);
      return;
    }
    const hz = (k: number, fine: number) => 440 * 2 ** ((k + fine / 100 - 69) / 12);
    const f0 = hz(n.key, n.fine);
    const end = t + Math.max(0.03, secs);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.008);
    g.gain.setTargetAtTime(v * 0.6, t + 0.008, 0.25);
    g.gain.setTargetAtTime(0, end - 0.01, 0.012);
    // Four soft partials: enough to judge tuning by, and no character of its own.
    for (const [h, a] of [[1, 1], [2, 0.35], [3, 0.18], [4, 0.08]] as const) {
      const o = ctx.createOscillator();
      const w = ctx.createGain();
      w.gain.value = a;
      o.frequency.setValueAtTime(f0 * h, t);
      if (n.glide && next) {
        const q = n.glide;
        const f1 = hz(next.key, next.fine);
        const a0 = this.#zero + (next.start + q.offset) / rate;
        const curve = new Float32Array(33);
        for (let i = 0; i <= 32; i++) curve[i] = h * f0 * (f1 / f0) ** ease(i / 32, q);
        if (a0 > t && q.length > 0) o.frequency.setValueCurveAtTime(curve, a0, q.length / rate);
      }
      o.connect(w).connect(g);
      o.start(t);
      o.stop(end + 0.08);
    }
  }
}

/** A cubic Bézier from 0,0 to 1,1 at `x`. */
export function ease(x: number, g: { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }): number {
  let [lo, hi] = [0, 1];
  const b = (t: number, p: number, q: number) => 3 * (1 - t) ** 2 * t * p + 3 * (1 - t) * t * t * q + t ** 3;
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2;
    if (b(t, g.x1, g.x2) < x) lo = t;
    else hi = t;
  }
  return b((lo + hi) / 2, g.y1, g.y2);
}
